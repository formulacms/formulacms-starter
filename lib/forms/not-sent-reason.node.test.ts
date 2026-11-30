import { describe, expect, test } from "vitest"
import { emailDeliveryFailureReasonValidator } from "@/convex/lib/email/delivery"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { NOT_SENT_REASON, notificationStatusKey, notSentReasonKey } from "./not-sent-reason"

// Derive coverage from the stored delivery contract so a new reason cannot
// silently fall through to the generic Send test instruction in either locale.
const deliveryReasons = emailDeliveryFailureReasonValidator.members.map(
  (member) => member.value
)

describe.each([["en", en], ["fr", fr]] as const)("Inbox stop reasons (%s)", (locale, messages) => {
  test.each(deliveryReasons)("maps stored delivery reason %s to a translated message", (reason) => {
    expect(NOT_SENT_REASON).toHaveProperty(reason)
    const key = notSentReasonKey({ notifyStatus: "failed", notifyError: reason })
    expect(key).not.toBeNull()
    expect(messages.submissionsRoute.reason[key!]).toEqual(expect.any(String))
    expect(messages.submissionsRoute.reason[key!].trim()).not.toBe("")
  })

  test.each(["provider_off", "email_off"])("names the recovery settings for %s", (reason) => {
    const key = notSentReasonKey({ notifyStatus: "failed", notifyError: reason })!
    const message = messages.submissionsRoute.reason[key]
    expect(message).toContain(locale === "en" ? "Settings › Modules" : "Paramètres › Modules")
    expect(message).toContain(locale === "en" ? "Settings › Email" : "Paramètres › E-mail")
    if (reason === "provider_off") {
      expect(message).toContain("SMTP")
      expect(message).toContain("Resend")
    }
    expect(message).not.toContain(messages.settings.email.test.send)
  })
})


test("only a terminal unknown delivery changes the Inbox badge", () => {
  expect(notificationStatusKey({ notifyStatus: "failed", notifyError: "delivery_unknown" })).toBe("unknown")
  for (const status of ["pending", "sent", "rate_limited"] as const) expect(notificationStatusKey({ notifyStatus: status, notifyError: "delivery_unknown" })).toBe(status)
  expect(notificationStatusKey({ notifyStatus: "failed", notifyError: "provider_rejected" })).toBe("failed")
})


test.each([["en", en], ["fr", fr]] as const)("recent owner resend has a plain %s wait message", (locale, messages) => {
  const key = notSentReasonKey({ notifyStatus: "failed", notifyError: "resend_too_soon" })
  expect(key).toBe("resendTooSoon")
  expect(messages.submissionsRoute.reason[key!]).toContain(locale === "en" ? "Wait a few seconds" : "Patientez quelques secondes")
})
