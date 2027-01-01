import { v } from "convex/values"
import type { Doc, Id } from "../_generated/dataModel"
import type { MutationCtx } from "../_generated/server"
import type { TerminalEmailDeliveryResult } from "./email/delivery"
// Stable storage is an explicit arm of the engine definition, independent of
// submit validation. Keep existing required name/email/message strings intact.
export { contactStorageValidator as contactPayloadValidator } from "../../lib/forms/contact"

/** A message of the contact form. An entry of a form with its own inputs has `lines` in place of `payload`. */
export type ContactEntry = Extract<Doc<"formSubmissions">, { payload: unknown }>
export type FormEntry = Extract<Doc<"formSubmissions">, { lines: unknown }>

export const submissionNotifyStatusValidator = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("rate_limited")
)

// Only the Inbox writes its entries (ADR-0059, table ownership). Email calls these two in its own transaction.

/** The run that tells how the email of this entry ended. */
export async function setNotificationRun(ctx: MutationCtx, submissionId: Id<"formSubmissions">, runId: string): Promise<void> {
  await ctx.db.patch("formSubmissions", submissionId, { notifyRunId: runId })
}

/** How the email ended. The result of an older run is left out: a newer email of the same entry is on its way or done. */
export async function recordNotificationResult(
  ctx: MutationCtx,
  submissionId: Id<"formSubmissions">,
  { runId, attempts }: Pick<Doc<"emailDeliveryEvents">, "runId" | "attempts">,
  terminal: TerminalEmailDeliveryResult
): Promise<void> {
  const submission = await ctx.db.get("formSubmissions", submissionId)
  if (!submission || runId !== submission.notifyRunId) return
  const isSent = terminal.state === "provider_accepted"
  await ctx.db.patch("formSubmissions", submission._id, {
    notifyStatus: isSent ? "sent" : "failed",
    notifyError: isSent ? undefined : terminal.state === "unknown" ? "delivery_unknown" : terminal.reason,
    notifiedAt: isSent ? Date.now() : undefined,
    notifyAttempts: attempts,
  })
}
