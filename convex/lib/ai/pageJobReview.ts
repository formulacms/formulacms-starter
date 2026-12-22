import { ConvexError } from "convex/values"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { requireAiTranslationModule } from "../ai"

// The one rule "the owner can accept this job now" and the reads it needs.
// The job list and review view (cms/aiJobs) use it. Module consequences
// instead report stored status and expiry without reading the clock.

type Ctx = QueryCtx | MutationCtx
type Job = Doc<"aiJobs">

export const expired = (job: Job) =>
  Date.now() >= job.expiresAt || job.state === "expired"

export const lifecycleFor = async (ctx: Ctx, pageId: Id<"pages">) => {
  const rows = await ctx.db
    .query("pagePublicationPageStates")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
    .take(2)
  return rows.length === 1 ? rows[0]! : null
}
/** Not in Trash and not purged (a purged page has no lifecycle row). */
export const pageActive = async (ctx: Ctx, pageId: Id<"pages">) =>
  (await lifecycleFor(ctx, pageId))?.lifecycleState === "active"
/** The job's own result is there to review: done, not expired, a translation with its suggestion. */
export const resultReviewable = (job: Job) =>
  job.state === "done" &&
  !expired(job) &&
  (job.kind !== "translation" || Boolean(job.suggestion))
/**
 * The job list shows the job. A translation job is hidden, not an error,
 * while its Multilingual gate is not ready.
 */
export async function jobListed(ctx: Ctx, job: Job): Promise<boolean> {
  if (job.kind !== "translation") return true
  try {
    await requireAiTranslationModule(ctx)
    return true
  } catch (error) {
    if (error instanceof ConvexError && error.data === "CMS_MODULE_NOT_READY")
      return false
    throw error
  }
}
/**
 * The one rule "the owner can accept this job now": unreviewed, its result
 * reviewable, shown in the job list, and its page active.
 * Canceled, failed and capped jobs never pass: their way out is Dismiss or a
 * paid Resume.
 */
export async function jobReviewableNow(ctx: Ctx, job: Job): Promise<boolean> {
  return (
    job.reviewedAt === undefined &&
    resultReviewable(job) &&
    (await jobListed(ctx, job)) &&
    (await pageActive(ctx, job.pageId))
  )
}
/** Maximum jobs the job list shows. */
export const PAGE_JOB_LIST_LIMIT = 100
/** The owner's unreviewed jobs, newest first: the job list's read window. */
export const unreviewedJobs = (ctx: Ctx, authId: string, limit: number) =>
  ctx.db
    .query("aiJobs")
    .withIndex("by_authId_and_reviewedAt", (q) =>
      q.eq("authId", authId).eq("reviewedAt", undefined)
    )
    .order("desc")
    .take(limit)
