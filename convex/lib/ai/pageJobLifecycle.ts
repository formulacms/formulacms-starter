/**
 * How an AI page job ends: stop, finish without a result, expire. These read
 * and write only the job, its units, its spending reservation and its month,
 * so `disableBlocker` (the AI module's seam that `cms/modules` imports) can use
 * them without the job code of `cms/aiJobs`. This file imports nothing from
 * `convex/cms`. Assembling a finished translation stays in `cms/aiJobs`.
 */
import { Workpool, type WorkId } from "@convex-dev/workpool"
import { components } from "../../_generated/api"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { moneyInteger } from "../../../lib/ai/price-quote"

type Job = Doc<"aiJobs">
type Ctx = QueryCtx | MutationCtx

export const pageJobPool = new Workpool(components.aiPageJobs, {
  maxParallelism: 6,
  retryActionsByDefault: false,
})
export const unitsFor = (ctx: Ctx, jobId: Id<"aiJobs">) =>
  ctx.db
    .query("aiJobUnits")
    .withIndex("by_jobId_and_index", (q) => q.eq("jobId", jobId))
    .take(61)
export async function cancelLeaseCheck(ctx: MutationCtx, job: Job): Promise<void> {
  if (job.runner?.checkId) await ctx.scheduler.cancel(job.runner.checkId)
}
export async function releasePageJobReservation(
  ctx: MutationCtx,
  key: string | undefined
): Promise<void> {
  if (!key) return
  const row = await ctx.db
    .query("aiSpendingJobReservations")
    .withIndex("by_reservationKey", (q) => q.eq("reservationKey", key))
    .unique()
  if (!row || row.state !== "open") return
  const month = await ctx.db.get("aiSpendingMonths", row.monthId)
  if (!month) throw new Error("AI spending month is missing.")
  await ctx.db.patch("aiSpendingMonths", month._id, {
    reservedMicros: moneyInteger(month.reservedMicros - row.remainingMicros),
  })
  await ctx.db.patch("aiSpendingJobReservations", row._id, {
    remainingMicros: 0,
    state: "released",
    releasedAt: Date.now(),
  })
}
/**
 * The write half of `finish`: release the reservation, cancel the lease check
 * and patch the job once. `extra` are the fields only a finished result clears
 * or sets; `finish` assembles it before any write.
 */
export async function endJob(
  ctx: MutationCtx,
  job: Job,
  state: "done" | "canceled" | "failed" | "capped",
  extra: Partial<Omit<Job, "_id" | "_creationTime">> = {}
): Promise<void> {
  // A local job has no reservation (undefined returns at once) and no pending
  // lease check once it ends.
  await releasePageJobReservation(ctx, job.reservationKey)
  await cancelLeaseCheck(ctx, job)
  await ctx.db.patch("aiJobs", job._id, {
    state,
    stopReason: undefined,
    // The canceled check's id is dropped, so Expire, erasure and Resume never
    // cancel it a second time.
    ...(job.runner ? { runner: { ...job.runner, checkId: undefined } } : {}),
    ...extra,
  })
}
export async function stop(
  ctx: MutationCtx,
  job: Job,
  reason: "canceled" | "failed" | "capped"
): Promise<void> {
  await ctx.db.patch("aiJobs", job._id, {
    state: "canceling",
    stopReason: reason,
  })
  // Only an API unit has Workpool work. A canceling local job keeps its lease
  // check, which ends the job if its runner never releases its units.
  for (const unit of await unitsFor(ctx, job._id))
    if (unit.workId) await pageJobPool.cancel(ctx, unit.workId as WorkId)
}
export async function expire(ctx: MutationCtx, job: Job): Promise<void> {
  if (job.state === "expired") return
  await cancelLeaseCheck(ctx, job)
  for (const unit of await unitsFor(ctx, job._id)) {
    if (unit.workId) await pageJobPool.cancel(ctx, unit.workId as WorkId)
    await ctx.db.patch("aiJobUnits", unit._id, {
      input: undefined,
      output: undefined,
      purpose: undefined,
      workId: undefined,
      claimToken: undefined,
    })
  }
  await releasePageJobReservation(ctx, job.reservationKey)
  await ctx.db.patch("aiJobs", job._id, {
    state: "expired",
    brief: undefined,
    sourcePage: undefined,
    suggestion: undefined,
    systemPrompt: undefined,
    assistantInstructions: undefined,
    userPromptTemplate: undefined,
    brandVoice: undefined,
    siteFacts: undefined,
    stopReason: undefined,
    // The runner credential ends with the job.
    runner: undefined,
  })
}
