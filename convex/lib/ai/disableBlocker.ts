/**
 * The AI module's switch-off seam that `cms/modules` imports: the advisory
 * consequences of turning AI off (never a blocker or a clock read) and the
 * step that ends active AI jobs in the commit transaction.
 */
import { ConvexError } from "convex/values"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { readOwnerState } from "../access/owner"
import { endJob, expire, stop, unitsFor } from "./pageJobLifecycle"
import { PAGE_JOB_LIST_LIMIT, expired } from "./pageJobReview"

type Job = Doc<"aiJobs">

export type AiJobAwaitingReview = Readonly<{
  jobId: Id<"aiJobs">
  kind: Job["kind"]
  pageId: Id<"pages">
  title: string
  locale: string
  targetLocale?: string
  expiresAt: number
}>

export type AiJobsAwaitingReviewConsequence = Readonly<{
  code: "AI_JOBS_AWAITING_REVIEW"
  moduleId: "ai"
  jobCount: number
  moreJobs: boolean
  jobs: readonly AiJobAwaitingReview[]
}>

/** The screen compares stored expiresAt with its clock; expiry workers still run while off. */
export async function readAiSwitchOffConsequences(
  ctx: QueryCtx | MutationCtx
): Promise<AiJobsAwaitingReviewConsequence[]> {
  const owner = await readOwnerState(ctx)
  if (owner.status === "missing") return []
  if (owner.status === "invalid") throw new ConvexError("CMS_OWNER_STATE_INVALID")
  // Only finished results count: failed and canceled jobs never wait for
  // review, so they must not use up the read window. Jobs hold whole results,
  // so this reads no more than the job list does.
  const rows = await ctx.db
    .query("aiJobs")
    .withIndex("by_authId_and_state_and_reviewedAt", (q) =>
      q.eq("authId", owner.owner.authId).eq("state", "done").eq("reviewedAt", undefined)
    )
    .order("desc")
    .take(PAGE_JOB_LIST_LIMIT + 1)
  const waiting = rows.filter((job) => job.kind !== "translation" || Boolean(job.suggestion))
  if (!waiting.length) return []
  return [{
    code: "AI_JOBS_AWAITING_REVIEW", moduleId: "ai",
    jobCount: Math.min(waiting.length, PAGE_JOB_LIST_LIMIT),
    moreJobs: rows.length > PAGE_JOB_LIST_LIMIT,
    jobs: waiting.slice(0, 20).map((job) => ({
      jobId: job._id, kind: job.kind, pageId: job.pageId, title: job.title,
      locale: job.locale, ...(job.targetLocale ? { targetLocale: job.targetLocale } : {}),
      expiresAt: job.expiresAt,
    })),
  }]
}

/**
 * Most jobs of one state that the switch-off step ends. A job is one per
 * account (`noOtherActive`), so this bounds a site with many accounts and is
 * not a limit a site meets. A job past it still stops through the existing polls.
 */
const SWITCH_OFF_JOB_LIMIT = 20
/**
 * The switch-off step of the AI module (`MODULE_SWITCH_OFF_STEPS`, cms/modules):
 * it runs in the transaction of the commit that switches AI off, so no job
 * waits for a later poll. It stops every account's `running` job as canceled;
 * a `canceling` job keeps its own reason. Every unit in progress goes back to
 * waiting and loses its claim, so a late `saveUnit`, `localSaveUnit` or
 * provider attempt with that claim is refused, also after AI is on again. The
 * Workpool work id, the attempt keys and the costs stay: an open attempt still
 * settles its real cost, and the completion callback ends a job that still has
 * pool work. A job without pool work ends here. It never calls `advance`:
 * its done path can throw on translation assembly, and a switch-off must not
 * be refused. A job whose units were all saved before the switch-off is a
 * complete result: it is left to its completion callback, which ends it as
 * `done`.
 * Bound: at most 2 x 20 jobs (normally one) and per job at most 2 x 61 unit
 * reads; per job at most 60 unit writes, the job, its reservation and month.
 */
export async function cancelActiveJobsForSwitchOff(
  ctx: MutationCtx
): Promise<void> {
  // Both states are read before any write: stopping moves a job between them.
  const jobs = [
    ...(await ctx.db
      .query("aiJobs")
      .withIndex("by_state_and_reviewedAt", (q) => q.eq("state", "running"))
      .take(SWITCH_OFF_JOB_LIMIT)),
    ...(await ctx.db
      .query("aiJobs")
      .withIndex("by_state_and_reviewedAt", (q) => q.eq("state", "canceling"))
      .take(SWITCH_OFF_JOB_LIMIT)),
  ]
  for (const job of jobs) {
    if (expired(job)) {
      await expire(ctx, job)
      continue
    }
    const reason =
      job.state === "running" ? "canceled" : (job.stopReason ?? "canceled")
    if (job.state === "running") await stop(ctx, job, "canceled")
    const units = await unitsFor(ctx, job._id)
    for (const unit of units)
      if (unit.state === "inProgress")
        await ctx.db.patch("aiJobUnits", unit._id, {
          state: "waiting",
          claimToken: undefined,
        })
    if (units.some((unit) => unit.workId)) continue
    // Every unit saved and no pool work left cannot happen: a save ends in
    // `advance` (local) or in the completion callback (API).
    if (units.every((unit) => unit.state === "saved")) continue
    await endJob(ctx, job, reason)
  }
}
