/** Minimum interval between deliberate owner notification resends. */
export const CONTACT_RESEND_COOLDOWN_MS = 3_000

/**
 * One map from each stored "email not sent" code to its plain owner line
 * (message key under `submissionsRoute.reason`). The codes come from
 * convex/cms/formSubmissions.ts (before queueing) and convex/email.ts (the
 * delivery result). An unknown code reads as the general line.
 */
export const NOT_SENT_REASON = {
  email_not_configured: "emailNotConfigured",
  not_configured: "emailNotConfigured",
  needs_setup: "needsSetup",
  provider_off: "providerOff",
  email_off: "emailOff",
  owner_email_unavailable: "ownerEmailMissing",
  owner_email_missing: "ownerEmailMissing",
  provider_rejected: "providerRejected",
  retry_exhausted: "providerRejected",
  delivery_unknown: "deliveryUnknown",
  resend_too_soon: "resendTooSoon",
  rate_limited: "tooManyEmails",
  invalid_input: "invalidInput",
  canceled: "other",
  expired: "other",
  internal_error: "other",
} as const

export type NotSentReasonKey = (typeof NOT_SENT_REASON)[keyof typeof NOT_SENT_REASON]

/**
 * A terminal unknown result is not proof that the provider sent nothing.
 * An entry without a status was stored before its form could send email.
 */
export function notificationStatusKey(submission: {
  notifyStatus?: "pending" | "sent" | "failed" | "rate_limited"
  notifyError?: string
}): "pending" | "sent" | "failed" | "rate_limited" | "unknown" {
  return submission.notifyStatus === "failed" && submission.notifyError === "delivery_unknown"
    ? "unknown" : submission.notifyStatus ?? "failed"
}

/** The reason line for a message whose email was not sent, or null when it was sent or is still sending. */
export function notSentReasonKey(submission: {
  notifyStatus?: "pending" | "sent" | "failed" | "rate_limited"
  notifyError?: string
}): NotSentReasonKey | null {
  if (submission.notifyStatus === "rate_limited") return "tooManyEmails"
  if (submission.notifyStatus !== "failed") return null
  const code = submission.notifyError
  return code && Object.hasOwn(NOT_SENT_REASON, code)
    ? NOT_SENT_REASON[code as keyof typeof NOT_SENT_REASON]
    : "other"
}
