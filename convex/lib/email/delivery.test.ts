import { describe, expect, test } from "vitest"
import {
  assertEmailDeliveryRequest,
  emailDeliveryExpiresAt,
  emailMessageFingerprint,
  parseTerminalEmailDeliveryResult,
} from "./delivery"

const message = {
  to: "owner@example.test",
  subject: "Delivery request",
  text: "Bounded private payload",
}

describe("E04 delivery envelope", () => {
  test("accepts bounded event keys and fingerprints message content", async () => {
    expect(() =>
      assertEmailDeliveryRequest({
        idempotencyKey: "contact:event_123",
        message,
      })
    ).not.toThrow()
    await expect(emailMessageFingerprint(message)).resolves.toMatch(
      /^[0-9a-f]{64}$/
    )
  })

  test("rejects unbounded or unsafe delivery input", () => {
    expect(() =>
      assertEmailDeliveryRequest({ idempotencyKey: "bad key", message })
    ).toThrow("CMS_EMAIL_DELIVERY_REQUEST_INVALID")
    expect(() =>
      assertEmailDeliveryRequest({
        idempotencyKey: "contact:event_123",
        message: { ...message, text: "" },
      })
    ).toThrow("CMS_EMAIL_DELIVERY_REQUEST_INVALID")
  })

  test("includes Reply-To in the fingerprint and rejects header line breaks", async () => {
    const original = await emailMessageFingerprint(message)
    expect(await emailMessageFingerprint({ ...message, replyTo: "visitor@example.test" })).not.toBe(original)
    expect(await emailMessageFingerprint({ ...message, replyTo: "other@example.test" })).not.toBe(
      await emailMessageFingerprint({ ...message, replyTo: "visitor@example.test" })
    )
    expect(() => assertEmailDeliveryRequest({ idempotencyKey: "contact:reply", message: { ...message, replyTo: "visitor@example.test\r\nBcc: x@example.test" } })).toThrow("CMS_EMAIL_DELIVERY_REQUEST_INVALID")
  })

  test("bounds retention by consumer link lifetime", () => {
    const now = 1_000
    expect(emailDeliveryExpiresAt("password_recovery", now)).toBe(
      now + 60 * 60 * 1000
    )
    expect(emailDeliveryExpiresAt("owner_test", now)).toBe(now + 60 * 60 * 1000)
    expect(emailDeliveryExpiresAt("contact", now)).toBe(
      now + 24 * 60 * 60 * 1000
    )
  })

  test("keeps a valid failure category and drops an unknown one", () => {
    expect(
      parseTerminalEmailDeliveryResult({
        state: "failed",
        providerId: "smtp",
        reason: "provider_rejected",
        category: "sign_in_refused",
      })
    ).toEqual({
      state: "failed",
      providerId: "smtp",
      reason: "provider_rejected",
      category: "sign_in_refused",
    })
    expect(
      parseTerminalEmailDeliveryResult({
        state: "failed",
        providerId: "smtp",
        reason: "provider_rejected",
        category: "535 5.7.8 raw server text",
      })
    ).toEqual({
      state: "failed",
      providerId: "smtp",
      reason: "provider_rejected",
    })
  })

  test.each(["provider_off", "email_off"] as const)("preserves terminal module stop reason %s", (reason) => {
    expect(parseTerminalEmailDeliveryResult({state: "failed", reason})).toEqual({state: "failed", reason})
  })

  test("accepts only normalized terminal results", () => {
    expect(
      parseTerminalEmailDeliveryResult({
        state: "unknown",
        providerId: "resend",
        reason: "delivery_unknown",
        rawError: "must-not-cross-boundary",
      })
    ).toEqual({
      state: "unknown",
      providerId: "resend",
      reason: "delivery_unknown",
    })
    expect(
      parseTerminalEmailDeliveryResult({
        state: "failed",
        reason: "raw-provider-error",
      })
    ).toBeNull()
  })
})
