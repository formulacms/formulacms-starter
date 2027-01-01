/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import { convexTest } from "convex-test"
import { ConvexError } from "convex/values"
import { getFunctionName, type FunctionArgs } from "convex/server"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import actionRetrierTest from "@convex-dev/action-retrier/test"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { api, internal } from "@/convex/_generated/api"
import schema from "@/convex/schema"
import { rateLimiter } from "@/convex/lib/rateLimits"
import { freshEmailProviderState } from "@/convex/lib/email/providerState"
import { registerAuthComponents } from "@/test-utils/convexAuthFixtures"
import { contactFormSchema } from "@/lib/forms/contact"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { submitContactAction, type ContactFormState } from "./contact"

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  fetchMutation: vi.fn(),
}))

vi.mock("next/headers", () => ({ headers: mocks.headers }))
vi.mock("convex/nextjs", () => ({ fetchMutation: mocks.fetchMutation }))

// Only the transport is replaced: actual registered functions/schema still run.
const modules = import.meta.glob("../../../../convex/**/*.ts")
type ContactArgs = FunctionArgs<typeof api.cms.formSubmissions.submitContact>
const INITIAL_STATE: ContactFormState = { status: "idle" }
const IP = "203.0.113.10"
const IP_HASH = createHash("sha256").update(IP).digest("hex")
const unexpectedFetch = vi.fn<typeof fetch>(async () => {
  throw new Error("Unexpected network fetch in local contact proof")
})

function makeTest() {
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  actionRetrierTest.register(t)
  registerAuthComponents(t)
  return t
}

let t: ReturnType<typeof makeTest> | undefined

function backend() {
  if (!t) throw new Error("Contact test backend was not initialized")
  return t
}

function contactData(overrides: Record<string, string> = {}): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    form: "contact",
    name: "  Ada Lovelace  ",
    email: "  ADA@EXAMPLE.COM  ",
    message: "  Please tell me more about formulacms.  ",
    x_f7k2: "",
    sourcePath: " /en/contact ",
    sourceLocale: " en ",
    ...overrides,
  })) {
    data.set(key, value)
  }
  return data
}

describe("contact Server Action and registered backend composition", () => {
  beforeEach(async () => {
    t = undefined
    // Pause scheduled callbacks without faking Date/WebCrypto's proof clock.
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    })
    vi.stubEnv("CONTACT_IP_PROOF_SECRET", "i01-local-proof-fixture")
    vi.stubEnv("VERCEL", "1")
    vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", undefined)
    vi.stubEnv("ACTION_RETRIER_LOG_LEVEL", "ERROR")
    vi.stubEnv("RESEND_API_KEY", undefined)
    unexpectedFetch.mockClear()
    vi.stubGlobal("fetch", unexpectedFetch)
    mocks.headers.mockReset()
    mocks.fetchMutation.mockReset()
    mocks.headers.mockResolvedValue(
      new Headers({
        origin: "https://contact.example.test",
        host: "contact.example.test",
        "x-forwarded-proto": "https",
        "x-forwarded-for": "198.51.100.99",
        "x-vercel-forwarded-for": IP,
        "user-agent": "u".repeat(600),
      })
    )
    t = makeTest()
    await backend().run((ctx) => ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "email", configVersion: 1, enabledAt: 1 }, { moduleId: "inbox", configVersion: 1 }, { moduleId: "form", configVersion: 1 }] }))
    await backend().run((ctx) =>
      ctx.db.insert("emailProviderState", freshEmailProviderState())
    )
    expect(
      await backend().query(internal.email.getResolvedSettings, {})
    ).toEqual({ provider: "console" })
    mocks.fetchMutation.mockImplementation(
      (reference: typeof api.cms.formSubmissions.submitContact, args: ContactArgs) => {
        expect(getFunctionName(reference)).toBe("cms/formSubmissions:submitContact")
        return backend().mutation(reference, args)
      }
    )
  })

  afterEach(async () => {
    try {
      expect(unexpectedFetch).not.toHaveBeenCalled()
      if (t) {
        const effects = await t.run(async (ctx) => ({
          endpoints: await ctx.db.query("webhookEndpoints").collect(),
          webhookDeliveries: await ctx.db.query("webhookDeliveries").collect(),
          emailEvents: await ctx.db.query("emailDeliveryEvents").collect(),
          scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
        }))
        expect(effects).toEqual({
          endpoints: [],
          webhookDeliveries: [],
          emailEvents: [],
          scheduled: [],
        })
      }
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      // An unexpected queued job is a failure, never permission to drain it.
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      t = undefined
    }
  })

  test("persists normalized data through the real action and backend", async () => {
    await expect(
      submitContactAction(INITIAL_STATE, contactData())
    ).resolves.toEqual({ status: "success" })
    expect(mocks.fetchMutation).toHaveBeenCalledOnce()
    expect(mocks.fetchMutation.mock.calls[0]?.[1]).toMatchObject({
      ipHash: IP_HASH,
      ipHashSignature: expect.stringMatching(/^[a-f0-9]{64}$/),
      ipHashExpiresAt: expect.any(Number),
    })
    const submissions = await backend().run((ctx) =>
      ctx.db.query("formSubmissions").collect()
    )
    expect(submissions).toHaveLength(1)
    const [submission] = submissions
    expect(submission).toMatchObject({
      form: "contact",
      payload: {
        name: "Ada Lovelace",
        email: "ADA@EXAMPLE.COM",
        message: "Please tell me more about formulacms.",
      },
      sourcePath: "/en/contact",
      sourceLocale: "en",
      ipHash: IP_HASH,
      userAgent: "u".repeat(500),
      notifyStatus: "failed",
      notifyError: "email_not_configured",
      notifyAttempts: 0,
    })
    expect(submission && "payload" in submission && submission.payload).toEqual({
      name: "Ada Lovelace",
      email: "ADA@EXAMPLE.COM",
      message: "Please tell me more about formulacms.",
    })
    expect(submission).not.toHaveProperty("ipHashSignature")
    expect(submission).not.toHaveProperty("ipHashExpiresAt")
    expect(JSON.stringify(submission)).not.toContain("x_f7k2")
    expect(JSON.stringify(submission)).not.toContain(IP)
  })

  test.each(["en", "fr"])("one stable %s POST stores one row across both defaults and after M05 is off", async (locale) => {
    const authorityId = await backend().run((ctx) => ctx.db.insert("siteLanguageAuthority", {
      key: "site-language-v1", version: 1, currentLocale: "fr", mode: "multilingual", enabledLocales: ["en", "fr"], updatedAt: Date.now(),
    }))
    // Each independent submission carries the same post-fix stale/open-tab URL.
    for (const [index, currentLocale] of ["fr", "en", "en"].entries()) {
      const disabled = index === 2
      await backend().run((ctx) => ctx.db.patch(authorityId, { version: index + 2, currentLocale, mode: disabled ? "single" : "multilingual", enabledLocales: disabled ? ["en"] : ["en", "fr"] }))
      const before = await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
      const refused = await submitContactAction(INITIAL_STATE, contactData({ sourcePath: `/${locale}/contact`, sourceLocale: locale, email: "a@b" }))
      expect(refused).toMatchObject({ status: "error", kind: "validation", fields: ["email"], message: getPublicMessages(locale).contactForm.formError })
      expect(await backend().run((ctx) => ctx.db.query("formSubmissions").collect())).toEqual(before)
      await expect(submitContactAction(INITIAL_STATE, contactData({ sourcePath: `/${locale}/contact`, sourceLocale: locale, message: `Independent message ${index}` }))).resolves.toEqual({ status: "success" })
      const after = await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
      expect(after).toHaveLength(before.length + 1)
      expect(after.at(-1)).toMatchObject({ sourcePath: `/${locale}/contact`, sourceLocale: locale })
    }
    expect(mocks.fetchMutation).toHaveBeenCalledTimes(3)
  })

  test.each(["fr", "es"])("validation refusal uses %s page language", async (locale) => {
    const result = await submitContactAction(INITIAL_STATE, contactData({ sourceLocale: locale, name: "" }))
    expect(result).toMatchObject({ status: "error", kind: "validation", fields: ["name"], message: getPublicMessages(locale).contactForm.formError })
  })

  test("untrusted forwarded headers sign the no-verified-address marker", async () => {
    vi.stubEnv("VERCEL", undefined)
    await backend().run((ctx) => rateLimiter.limit(ctx, "contactPerIp", { key: "unverified-ip", count: 5 }))
    await expect(submitContactAction(INITIAL_STATE, contactData())).resolves.toEqual({ status: "success" })
    const args = mocks.fetchMutation.mock.calls[0]?.[1]
    expect(args.ipHash).toBe("unverified")
    expect(args.ipHashSignature).toMatch(/^[a-f0-9]{64}$/)
    expect(args.ipHashExpiresAt).toBeGreaterThan(Date.now())
    const rows = await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
    expect(rows).toHaveLength(1)
    expect(rows[0]).not.toHaveProperty("ipHash")
  })

  test("site-wide refusal of an untrusted IP stores nothing and queues nothing", async () => {
    vi.stubEnv("VERCEL", undefined)
    await backend().run((ctx) => rateLimiter.limit(ctx, "contactGlobal", { key: "global", count: 200 }))
    const result = await submitContactAction(INITIAL_STATE, contactData())
    expect(result).toMatchObject({ status: "error", kind: "throttled", values: { name: "  Ada Lovelace  " } })
    expect(await backend().run((ctx) => ctx.db.query("formSubmissions").collect())).toEqual([])
    expect(await backend().run((ctx) => ctx.db.query("emailDeliveryEvents").collect())).toEqual([])
  })

  test("self-hosted configured hop selects the trusted right-hand address", async () => {
    vi.stubEnv("VERCEL", undefined)
    vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", "2")
    mocks.headers.mockResolvedValue(new Headers({ "x-forwarded-for": `198.51.100.99, ${IP}, 192.0.2.20` }))
    await expect(submitContactAction(INITIAL_STATE, contactData())).resolves.toEqual({ status: "success" })
    expect(mocks.fetchMutation.mock.calls[0]?.[1]).toMatchObject({ ipHash: IP_HASH, ipHashSignature: expect.stringMatching(/^[a-f0-9]{64}$/) })
  })

  test("returns a specific validation refusal and succeeds on retry", async () => {
    const failed = await submitContactAction(
      INITIAL_STATE,
      contactData({ message: "short" })
    )
    expect(failed).toEqual({
      status: "error",
      kind: "validation",
      fields: ["message"],
      values: { name: "  Ada Lovelace  ", email: "  ADA@EXAMPLE.COM  ", message: "short" },
      message: "Check your name, email address and message (at least 10 characters).",
    })
    expect(mocks.fetchMutation).not.toHaveBeenCalled()
    expect(
      await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
    ).toEqual([])

    await expect(
      submitContactAction(failed, contactData())
    ).resolves.toEqual({ status: "success" })
    expect(mocks.fetchMutation).toHaveBeenCalledOnce()
    expect(
      await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
    ).toHaveLength(1)
  })

  test("accepts a valid honeypot silently without persisting a submission", async () => {
    await expect(
      submitContactAction(
        INITIAL_STATE,
        contactData({ x_f7k2: "https://bot.example.test" })
      )
    ).resolves.toEqual({ status: "success" })
    expect(mocks.fetchMutation).toHaveBeenCalledOnce()
    expect(
      await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
    ).toEqual([])
  })

  test("rejects a foreign origin before backend dispatch", async () => {
    mocks.headers.mockResolvedValue(
      new Headers({
        origin: "https://foreign.example.test",
        host: "contact.example.test",
        "x-forwarded-proto": "https",
      })
    )
    await expect(
      submitContactAction(INITIAL_STATE, contactData())
    ).resolves.toEqual({
      status: "error",
      kind: "unavailable",
      values: { name: "  Ada Lovelace  ", email: "  ADA@EXAMPLE.COM  ", message: "  Please tell me more about formulacms.  " },
      message: "The form is not available right now.",
    })
    expect(mocks.fetchMutation).not.toHaveBeenCalled()
    expect(
      await backend().run((ctx) => ctx.db.query("formSubmissions").collect())
    ).toEqual([])
  })
})

// Calls the real action as an HTML POST would; no React/client validation runs.
// The seat separately proves browser JS-disabled navigation on the approved app.
describe.each(["en", "fr"])("native POST action-state round trip (%s)", (locale) => {
  beforeEach(() => vi.stubEnv("CONTACT_IP_PROOF_SECRET", "contact-postback-fixture"))
  afterEach(() => vi.unstubAllEnvs())
  test("returns submitted values with localized refusal and succeeds on correction", async () => {
    mocks.headers.mockResolvedValue(new Headers({ host: "contact.example.test" }))
    mocks.fetchMutation.mockResolvedValue({ ok: true })
    const values = { name: "  Ada  ", email: "ada@example.test", message: "short" }
    const failed = await submitContactAction(INITIAL_STATE, contactData({ ...values, sourceLocale: locale }))
    expect(failed).toMatchObject({ status: "error", kind: "validation", values })
    if (failed.status !== "error") throw new Error("Expected refusal")
    expect(failed.message).toBe(locale === "fr" ? "Vérifiez votre nom, votre adresse e-mail et votre message (au moins 10 caractères)." : "Check your name, email address and message (at least 10 characters).")
    const corrected = await submitContactAction(failed, contactData({ ...failed.values, message: "Please send me more details.", sourceLocale: locale }))
    expect(corrected).toEqual({ status: "success" })
  })

  test("lists the refused fields by name only, in form order, never the honeypot or Zod text", async () => {
    // "a@b" passes the browser's type=email check; Zod's z.email() refuses it.
    const input = { name: "Ada", email: "a@b", message: "short", x_f7k2: "x".repeat(501) }
    const failed = await submitContactAction(INITIAL_STATE, contactData({ ...input, sourceLocale: locale }))
    expect(failed).toMatchObject({ status: "error", kind: "validation", fields: ["email", "message"] })
    if (failed.status !== "error") throw new Error("Expected refusal")
    expect(failed.message).toBe(locale === "fr" ? "Vérifiez votre nom, votre adresse e-mail et votre message (au moins 10 caractères)." : "Check your name, email address and message (at least 10 characters).")
    const zod = contactFormSchema.safeParse(input)
    if (zod.success) throw new Error("Expected Zod to refuse the input")
    expect(zod.error.issues.map((issue) => issue.path[0])).toContain("x_f7k2")
    const serialized = JSON.stringify(failed)
    for (const issue of zod.error.issues) expect(serialized).not.toContain(issue.message)
    expect(serialized).not.toContain("x_f7k2")
  })
})

test.each([
  { error: new ConvexError({ code: "SITE_PAUSED" }), kind: "unavailable" },
  { error: new ConvexError({ code: "OTHER" }), kind: "network" },
])("a send that the backend refuses ($error.data.code) keeps the text and says $kind", async ({ error, kind }) => {
  vi.stubEnv("CONTACT_IP_PROOF_SECRET", "contact-postback-fixture")
  mocks.headers.mockResolvedValue(new Headers({ host: "contact.example.test" }))
  mocks.fetchMutation.mockRejectedValue(error)
  const values = { name: "Ada", email: "ada@example.test", message: "Please send me more details." }
  expect(await submitContactAction(INITIAL_STATE, contactData({ ...values, sourceLocale: "en" }))).toMatchObject({ status: "error", kind, values })
  vi.unstubAllEnvs()
})
