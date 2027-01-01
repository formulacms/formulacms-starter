/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import type { FunctionArgs } from "convex/server"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import actionRetrierTest from "@convex-dev/action-retrier/test"
import type { RunId } from "@convex-dev/action-retrier"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import type { ContactEntry } from "./lib/formPayloads"
import { rateLimiter } from "./lib/rateLimits"
import { CONTACT_UNVERIFIED_ADDRESS, signContactIpHash } from "./lib/contactIpProof"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

const modules = import.meta.glob("./**/*.ts")
const contact = { form: "contact" as const, name: "Ada", email: "ADA@example.test", message: "Please send me more details." }
const owner = { subject: "contact-owner", tokenIdentifier: "contact-owner" }

async function fixture(enabled = true) {
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  actionRetrierTest.register(t)
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsOwner", { key: "owner", authId: owner.subject, tokenIdentifier: owner.tokenIdentifier, notificationEmail: "owner@example.test", establishedAt: 1, updatedAt: 1 })
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: enabled ? [{ moduleId: "email", configVersion: 1, enabledAt: 1 }, { moduleId: "resend", configVersion: 1, enabledAt: 1 }, { moduleId: "inbox", configVersion: 1 }, { moduleId: "form", configVersion: 1 }] : [] })
    await ctx.db.insert("emailProviderState", { key: "owner", provider: { kind: "active", providerId: "resend", configuration: {} }, sender: { address: "site@example.test", name: "Site" }, configurationVersion: 1, lastTest: {providerId: "resend", configurationVersion: 1, state: "provider_accepted", startedAt: 2, updatedAt: 2}, updatedAt: 1 })
  })
  return t
}
async function effects(t: Awaited<ReturnType<typeof fixture>>) {
  return t.run(async (ctx) => ({
    rows: await ctx.db.query("formSubmissions").collect() as ContactEntry[],
    emails: await ctx.db.query("emailDeliveryEvents").collect(),
    webhooks: await ctx.db.query("webhookDeliveries").collect(),
  }))
}

async function signedContact(ipHash = CONTACT_UNVERIFIED_ADDRESS) {
  const proof = (await signContactIpHash(ipHash))!
  return { ...contact, ipHash: proof.ipHash, ipHashExpiresAt: proof.expiresAt, ipHashSignature: proof.signature }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
  vi.stubEnv("CONTACT_IP_PROOF_SECRET", "contact-proof-test-fixture")
  vi.stubEnv("RESEND_API_KEY", "contact-provider-test-fixture")
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs() })

describe("contact acceptance and personal data", () => {
  test.each([true, false])("the guard of a block that needs Forms follows the module (%s)", async (enabled) => {
    const t = await fixture(enabled)
    expect(await t.query(api.cms.modules.publicBlockAvailability, {})).toEqual({ form: enabled })
  })
  test.each(["honeypot", "form-off", "unknown-form"])("%s stores and sends nothing", async (scenario) => {
    const t = await fixture(scenario !== "form-off")
    const args = { ...await signedContact(), ...(scenario === "honeypot" ? { x_f7k2: "bot" } : {}) }
    if (scenario === "unknown-form") {
      await expect(t.mutation(api.cms.formSubmissions.submitContact, { ...args, form: "unknown" as "contact" })).rejects.toThrow()
    } else {
      const result = await t.mutation(api.cms.formSubmissions.submitContact, args)
      expect(result.ok).toBe(scenario === "honeypot")
      if (scenario === "form-off") expect(result.kind).toBe("unavailable")
    }
    expect(await effects(t)).toEqual({ rows: [], emails: [], webhooks: [] })
  })

  test.each(["ip", "global"])("%s throttle returns the real wait with zero personal-data or outbound writes", async (kind) => {
    const t = await fixture()
    const ipHash = "a".repeat(64)
    const proof = await signContactIpHash(ipHash)
    await t.run((ctx) => kind === "ip"
      ? rateLimiter.limit(ctx, "contactPerIp", { key: ipHash, count: 5 })
      : rateLimiter.limit(ctx, "contactGlobal", { key: "global", count: 200 }))
    const expected = await t.run((ctx) => kind === "ip"
      ? rateLimiter.check(ctx, "contactPerIp", { key: ipHash })
      : rateLimiter.check(ctx, "contactGlobal", { key: "global" }))
    const result = await t.mutation(api.cms.formSubmissions.submitContact, { ...contact, ipHash, ipHashExpiresAt: proof!.expiresAt, ipHashSignature: proof!.signature })
    expect(result).toMatchObject({ ok: false, throttled: true, kind: "throttled" })
    expect(result.retryAfter).toBeGreaterThan(0)
    expect(Math.abs(result.retryAfter! - expected.retryAfter!)).toBeLessThan(2_000)
    expect(await effects(t)).toEqual({ rows: [], emails: [], webhooks: [] })
  })

  test.each(["absent", "invalid", "expired", "wrong-version", "missing-secret"])("%s proof refuses generically without effects or consuming budgets", async (kind) => {
    const t = await fixture()
    const args: FunctionArgs<typeof api.cms.formSubmissions.submitContact> = kind === "absent" ? contact : await signedContact()
    if ("ipHashSignature" in args) {
      if (kind === "invalid") args.ipHashSignature = "a".repeat(64)
      if (kind === "expired") args.ipHashExpiresAt = Date.now() - 1
      if (kind === "wrong-version") {
        const crypto = await import("node:crypto")
        args.ipHashSignature = crypto.createHmac("sha256", "contact-proof-test-fixture").update(`v2:${args.ipHashExpiresAt}:${args.ipHash}`).digest("hex")
      }
    }
    if (kind === "missing-secret") vi.stubEnv("CONTACT_IP_PROOF_SECRET", "")
    expect(await t.mutation(api.cms.formSubmissions.submitContact, args)).toEqual({ ok: false, throttled: false, kind: "unavailable" })
    expect(await effects(t)).toEqual({ rows: [], emails: [], webhooks: [] })
    expect(await t.run((ctx) => rateLimiter.check(ctx, "contactGlobal", { key: "global", count: 200 }))).toMatchObject({ ok: true })
  })

  test("signed unverified callers share 20/hour; a verified visitor retains its own budget", async () => {
    const t = await fixture()
    const args = await signedContact()
    for (let i = 0; i < 20; i++) expect((await t.mutation(api.cms.formSubmissions.submitContact, { ...args, message: `Message number ${i}` })).ok).toBe(true)
    const before = await effects(t)
    expect(before.rows).toHaveLength(20)
    expect(before.rows.every((row) => row.ipHash === undefined)).toBe(true)
    expect(await t.mutation(api.cms.formSubmissions.submitContact, args)).toMatchObject({ ok: false, kind: "throttled" })
    expect(await effects(t)).toEqual(before)
    // A refusal consumes neither budget: 180 global tokens remain.
    expect(await t.run((ctx) => rateLimiter.check(ctx, "contactGlobal", { key: "global", count: 180 }))).toMatchObject({ ok: true })
    const verified = await signedContact("b".repeat(64))
    for (let i = 0; i < 5; i++) expect((await t.mutation(api.cms.formSubmissions.submitContact, { ...verified, message: `Verified message ${i}` })).ok).toBe(true)
    expect(await t.mutation(api.cms.formSubmissions.submitContact, verified)).toMatchObject({ ok: false, kind: "throttled" })
    expect((await effects(t)).rows).toHaveLength(25)
  })

  test("setup status requires owner plus Inbox and clears when the secret is set", async () => {
    const t = await fixture()
    await expect(t.query(api.cms.formSubmissions.getContactSetupForAdmin, {})).rejects.toThrow()
    await expect(t.withIdentity({ subject: "other", tokenIdentifier: "other" }).query(api.cms.formSubmissions.getContactSetupForAdmin, {})).rejects.toThrow("CMS_OWNER_REQUIRED")
    const admin = t.withIdentity(owner)
    expect(await admin.query(api.cms.formSubmissions.getContactSetupForAdmin, {})).toEqual({ secretMissing: false })
    vi.stubEnv("CONTACT_IP_PROOF_SECRET", "")
    expect(await admin.query(api.cms.formSubmissions.getContactSetupForAdmin, {})).toEqual({ secretMissing: true })
    const disabled = await fixture(false)
    await expect(disabled.withIdentity(owner).query(api.cms.formSubmissions.getContactSetupForAdmin, {})).rejects.toThrow("CMS_MODULE_DISABLED")
  })

  test("a new contact without a selected provider stays failed/email_not_configured", async () => {
    const t = await fixture()
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("emailProviderState").unique())!
      await ctx.db.patch("emailProviderState", state._id, {provider: {kind: "fallback"}, lastTest: undefined})
    })
    expect(await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())).toMatchObject({ok: true})
    const accepted = await effects(t)
    expect(accepted.rows).toHaveLength(1)
    expect(accepted.rows[0]).toMatchObject({notifyStatus: "failed", notifyError: "email_not_configured"})
    expect(accepted.emails).toHaveLength(0)
  })

  test("accepted posts freeze the contact payload and write exactly one row and queued email", async () => {
    const t = await fixture()
    const result = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
    const accepted = await effects(t)
    expect(result.ok).toBe(true)
    expect(accepted.rows).toHaveLength(1)
    expect(accepted.emails).toHaveLength(1)
    const [row] = accepted.rows
    expect(row).toMatchObject({ form: "contact", senderEmail: "ada@example.test", senderName: "Ada", payload: { name: "Ada", email: "ADA@example.test", message: contact.message } })
    expect(Object.keys(row!.payload).sort()).toEqual(["email", "message", "name"])
    expect(accepted.emails[0]!.consumer).toEqual({ kind: "contact", submissionId: result.submissionId })
    const indexed = await t.run((ctx) => ctx.db.query("formSubmissions").withIndex("by_senderEmail", (q) => q.eq("senderEmail", "ada@example.test")).collect())
    expect(indexed).toHaveLength(1)
  })

  test("queues plain text with visitor Reply-To and strips CR/LF from the subject", async () => {
    const t = await fixture()
    await t.mutation(api.cms.formSubmissions.submitContact, { ...await signedContact(), name: "Ada\r\nBcc: other@example.test" })
    const event = (await effects(t)).emails[0]!
    expect(event.message).toMatchObject({ replyTo: contact.email, to: "owner@example.test" })
    expect(event.message?.subject).not.toMatch(/[\r\n]/)
    expect(event.message).not.toHaveProperty("html")
    expect(event.message?.text).toContain(contact.message)
  })

  test.each([
    ["/en/contact", "en", "en", "/contact"],
    ["/fr/contact", "fr", "en", "/fr/contact"],
    ["/fr/contact", "fr", "fr", "/contact"],
    ["/contact", "en", "en", "/contact"],
    ["/contact", "en", "fr", "/contact"],
  ])("notification uses the acceptance-time default for %s (%s, default %s)", async (sourcePath, sourceLocale, defaultLocale, expected) => {
    const t = await fixture()
    const settingsId = await t.run((ctx) => ctx.db.insert("siteSettings", {
      siteName: "Site", siteUrl: "", defaultLocale, enabledLocales: ["en", "fr"], updatedAt: 1,
    }))
    const result = await t.mutation(api.cms.formSubmissions.submitContact, { ...await signedContact(), sourcePath, sourceLocale })
    expect(result.ok).toBe(true)
    const accepted = await effects(t)
    expect(accepted.rows).toHaveLength(1)
    expect(accepted.rows[0]).toMatchObject({ sourcePath, sourceLocale })
    expect(accepted.emails).toHaveLength(1)
    expect(accepted.emails[0]!.message!.text.split("\n")).toContain(`${defaultLocale === "fr" ? "Page :" : "Page:"} ${expected}`)
    await t.run((ctx) => ctx.db.patch("siteSettings", settingsId, { defaultLocale: defaultLocale === "en" ? "fr" : "en" }))
    expect((await effects(t)).emails[0]!.message!.text).toBe(accepted.emails[0]!.message!.text)
  })

  test.each([true, false])("a 200-day-old message is never deleted (modules on: %s)", async (enabled) => {
    const t = await fixture()
    const id = await failedContact(t)
    const createdAt = Date.now() - 200 * 86_400_000
    const moduleState = await t.run(async (ctx) => {
      await ctx.db.patch("formSubmissions", id, { createdAt })
      const state = (await ctx.db.query("cmsModuleState").unique())!
      if (!enabled) await ctx.db.patch("cmsModuleState", state._id, { enabledModules: [] })
      return state
    })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect((await effects(t)).rows).toEqual([expect.objectContaining({ _id: id, createdAt })])
    const admin = t.withIdentity(owner)
    if (!enabled) {
      await expect(admin.query(api.cms.formSubmissions.getForAdmin, { id })).rejects.toThrow("CMS_MODULE_DISABLED")
      // Restore the fixture's modules so the owner can read the retained row.
      await t.run((ctx) => ctx.db.patch("cmsModuleState", moduleState._id, { enabledModules: moduleState.enabledModules }))
    }
    expect(await admin.query(api.cms.formSubmissions.getForAdmin, { id })).toMatchObject({
      _id: id, createdAt, lines: [{ value: contact.name }, { value: contact.email }, { value: contact.message }],
    })
  })

  test("Inbox-off refuses every admin entry; Form and Inbox dependency transitions reuse public revalidation", async () => {
    const t = await fixture(false)
    const admin = t.withIdentity(owner)
    await expect(admin.query(api.cms.formSubmissions.listForAdmin, {})).rejects.toThrow("CMS_MODULE_DISABLED")
    await expect(admin.query(api.cms.formSubmissions.listForAdminPaginated, { paginationOpts: { numItems: 10, cursor: null } })).rejects.toThrow("CMS_MODULE_DISABLED")
    await expect(admin.query(api.cms.formSubmissions.getCounts, {})).rejects.toThrow("CMS_MODULE_DISABLED")
    const id = await t.run((ctx) => ctx.db.insert("formSubmissions", { form: "contact", payload: { name: contact.name, email: contact.email, message: contact.message }, notifyStatus: "failed", notifyAttempts: 0, schemaVersion: 7, createdAt: 1 }))
    await expect(admin.query(api.cms.formSubmissions.getForAdmin, { id })).rejects.toThrow("CMS_MODULE_DISABLED")
    await expect(admin.mutation(api.cms.formSubmissions.markRead, { id, read: true })).rejects.toThrow("CMS_MODULE_DISABLED")
    await admin.mutation(api.cms.modules.commit, { expectedConfigurationVersion: 1, changes: [{ moduleId: "email", enabled: true }, { moduleId: "inbox", enabled: true }, { moduleId: "form", enabled: true }] })
    expect(await t.query(api.cms.formSubmissions.isAvailable, {})).toBe(true)
    expect(await t.run((ctx) => ctx.db.query("siteLanguageLifecycleIntents").collect())).toEqual(expect.arrayContaining([expect.objectContaining({ operationKind: "module_toggle" })]))
  })
})

async function failedContact(t: Awaited<ReturnType<typeof fixture>>) {
  const submitted = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
  const event = (await effects(t)).emails[0]!
  await t.mutation(internal.email._recordDeliveryResult, {
    runId: event.runId! as RunId, result: { type: "success", returnValue: { state: "failed", providerId: "resend", reason: "provider_rejected" } },
  })
  return submitted.submissionId!
}

describe("a visitor sends the same message again", () => {
  const start = async () => {
    const t = await fixture()
    const send = async (message = contact.message) => t.mutation(api.cms.formSubmissions.submitContact, { ...await signedContact(), message })
    const counts = async () => { const { rows, emails } = await effects(t); return [rows.length, emails.length] }
    return { t, send, counts, first: await send() }
  }

  test("after a lost answer: one entry and one email, and both answers say sent", async () => {
    const { send, counts, first } = await start()
    expect(first).toMatchObject({ ok: true, throttled: false })
    expect(await send()).toEqual(first)
    expect(await counts()).toEqual([1, 1])
  })

  test("with another text: two entries", async () => {
    const { send, counts, first } = await start()
    expect((await send(`${contact.message}!`)).submissionId).not.toBe(first.submissionId)
    expect(await counts()).toEqual([2, 2])
  })

  test("at the rate limit an exact copy gets the same answer as another text", async () => {
    const { t, send, counts } = await start()
    await t.run((ctx) => rateLimiter.limit(ctx, "contactGlobal", { key: "global", count: 199 }))
    const copy = await send()
    expect(copy).toMatchObject({ ok: false, throttled: true, kind: "throttled" })
    expect(await send("Another text of a stranger.")).toEqual(copy)
    expect(await counts()).toEqual([1, 1])
  })

  test.each(["more than an hour later", "after the owner deleted the first one"])("%s: it is stored", async (when) => {
    const { t, send, first } = await start()
    if (when.startsWith("more")) vi.setSystemTime(Date.now() + 61 * 60_000)
    else await t.withIdentity(owner).mutation(api.cms.formSubmissions.remove, { id: first.submissionId! })
    const second = await send()
    expect(second.ok).toBe(true)
    expect((await effects(t)).rows.at(-1)!._id).toBe(second.submissionId)
    expect(second.submissionId).not.toBe(first.submissionId)
  })
})

describe("owner sends a contact notification again", () => {
  test.each(["provider_rejected", "delivery_unknown"] as const)("a fast %s completion refuses a refreshed generation during the owner queue window without writes", async (reason) => {
    const now = Date.UTC(2026, 10, 27, 12)
    vi.setSystemTime(now)
    const t = await fixture()
    const id = await failedContact(t)
    const admin = t.withIdentity(owner)
    const payload = (await effects(t)).rows[0]!.payload
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toEqual({ status: "queued" })
    const event = (await effects(t)).emails.find((e) => e.idempotencyKey === `contact:${id}:again:1`)!
    vi.setSystemTime(event.createdAt + 1_000)
    await t.mutation(internal.email._recordDeliveryResult, { runId: event.runId! as RunId, result: { type: "success", returnValue: { state: "failed", reason, providerId: "resend" } } })
    // Completion updatedAt is not the queue time; it must not restart the window.
    vi.setSystemTime(event.createdAt + 2_999)
    const before = await effects(t)
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 1 })).toEqual({ status: "blocked", reason: "resend_too_soon" })
    expect(await effects(t)).toEqual(before)
    vi.setSystemTime(event.createdAt + 3_000)
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 1 })).toEqual({ status: "queued" })
    const after = await effects(t)
    expect(after.emails).toHaveLength(3)
    expect(after.rows[0]).toMatchObject({ notifyResendCount: 2, notifyStatus: "pending", payload })
  })
  test("rebuilds cleared text, increments the key once, and refuses both immediate and late double clicks", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    const admin = t.withIdentity(owner)
    const before = (await effects(t)).rows[0]!
    expect((await effects(t)).emails[0]?.message).toBeUndefined()
    const result = await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })
    expect(result).toEqual({ status: "queued" })
    const queued = await effects(t)
    expect(queued.emails).toHaveLength(2)
    const latest = queued.emails.find((e) => e.idempotencyKey === `contact:${id}:again:1`)!
    expect(latest.message).toMatchObject({ replyTo: before.payload.email, to: "owner@example.test", text: expect.stringContaining(before.payload.message) })
    expect(latest.message).not.toHaveProperty("html")
    expect(queued.rows[0]).toMatchObject({ notifyStatus: "pending", notifyResendCount: 1, notifyRunId: latest.runId, payload: before.payload })
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toMatchObject({ status: "blocked" })
    await t.mutation(internal.email._recordDeliveryResult, { runId: latest.runId! as RunId, result: { type: "success", returnValue: { state: "failed", reason: "provider_rejected", providerId: "resend" } } })
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toEqual({ status: "blocked", reason: "stale" })
    expect((await effects(t)).emails).toHaveLength(2)
    vi.setSystemTime(latest.createdAt + 3_000)
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 1 })).toEqual({ status: "queued" })
    expect((await effects(t)).emails.map((e) => e.idempotencyKey)).toContain(`contact:${id}:again:2`)
  })

  test("two racing owner sends queue only one new generation", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    const admin = t.withIdentity(owner)
    const results = await Promise.all([
      admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 }),
      admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 }),
    ])
    expect(results.filter((result) => result.status === "queued")).toHaveLength(1)
    expect((await effects(t)).emails).toHaveLength(2)
    expect((await effects(t)).rows[0]?.notifyResendCount).toBe(1)
  })

  test("a queued run refuses a resend even before its status projection catches up", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    await t.run(async (ctx) => {
      const event = (await ctx.db.query("emailDeliveryEvents").collect())[0]!
      await ctx.db.patch("emailDeliveryEvents", event._id, { state: "queued" })
    })
    const before = await effects(t)
    expect(await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toEqual({ status: "blocked", reason: "pending" })
    expect(await effects(t)).toEqual(before)
  })

  test.each(["pending", "sent"] as const)("refuses a %s submission without a new send", async (notifyStatus) => {
    const t = await fixture()
    const id = await failedContact(t)
    await t.run((ctx) => ctx.db.patch("formSubmissions", id, { notifyStatus }))
    const before = await effects(t)
    expect(await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toMatchObject({ status: "blocked" })
    expect(await effects(t)).toEqual(before)
  })

  test.each(["email_off", "provider_off", "not_configured", "owner_email_unavailable"] as const)("returns %s and changes nothing", async (reason) => {
    const t = await fixture()
    const id = await failedContact(t)
    await t.run(async (ctx) => {
      if (reason === "email_off" || reason === "provider_off") {
        const row = (await ctx.db.query("cmsModuleState").unique())!
        await ctx.db.patch("cmsModuleState", row._id, { enabledModules: row.enabledModules.filter((entry) => entry.moduleId !== (reason === "email_off" ? "email" : "resend")) })
      } else if (reason === "not_configured") {
        const row = (await ctx.db.query("emailProviderState").unique())!
        await ctx.db.patch("emailProviderState", row._id, { provider: { kind: "fallback" }, lastTest: undefined })
      } else {
        const row = (await ctx.db.query("cmsOwner").unique())!
        await ctx.db.patch("cmsOwner", row._id, { notificationEmail: undefined })
      }
    })
    const before = await effects(t)
    expect(await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toEqual({ status: "blocked", reason })
    expect(await effects(t)).toEqual(before)
  })

  test("unknown delivery permits an explicit resend, and so does a message that the rules of today would refuse", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    await t.run((ctx) => ctx.db.patch("formSubmissions", id, { notifyError: "delivery_unknown" }))
    expect(await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).toEqual({ status: "queued" })
    const old = await t.run((ctx) => ctx.db.insert("formSubmissions", { form: "contact", payload: { name: "Ada", email: "not an email", message: "Stored old plain text" }, notifyStatus: "failed", notifyAttempts: 0, schemaVersion: 1, createdAt: 1 }))
    expect(await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id: old, expectedResendCount: 0 })).toEqual({ status: "queued" })
    expect((await effects(t)).emails.at(-1)?.message).toMatchObject({ replyTo: "not an email", text: expect.stringContaining("Stored old plain text") })
  })

  test("requires the owner and an enabled Inbox", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    await expect(t.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).rejects.toThrow("UNAUTHENTICATED")
    await expect(t.withIdentity({ subject: "stranger", tokenIdentifier: "stranger" }).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).rejects.toThrow("CMS_OWNER_REQUIRED")
    await t.run(async (ctx) => { const state = (await ctx.db.query("cmsModuleState").unique())!; await ctx.db.patch("cmsModuleState", state._id, { enabledModules: state.enabledModules.filter((e) => e.moduleId !== "inbox" && e.moduleId !== "form") }) })
    await expect(t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })).rejects.toThrow("CMS_MODULE_DISABLED")
  })
})

describe("owner deletes one Inbox message", () => {
  test("deletes the row and its queued envelope, updates counts and leaves a sibling alone", async () => {
    const t = await fixture()
    const submitted = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
    const event = (await effects(t)).emails[0]!
    const sibling = await t.run((ctx) => ctx.db.insert("formSubmissions", {
      form: "contact", payload: { name: "Other visitor", email: contact.email, message: contact.message },
      notifyStatus: "failed", notifyAttempts: 0, schemaVersion: 1, createdAt: Date.now(),
    }))
    const admin = t.withIdentity(owner)
    expect(await admin.query(api.cms.formSubmissions.getCounts, {})).toMatchObject({ total: 2, unread: 2 })
    await expect(admin.mutation(api.cms.formSubmissions.remove, { id: submitted.submissionId! })).resolves.toBeNull()
    expect(await admin.query(api.cms.formSubmissions.getForAdmin, { id: submitted.submissionId! })).toBeNull()
    expect(await admin.query(api.cms.formSubmissions.getCounts, {})).toMatchObject({ total: 1, unread: 1 })
    expect((await effects(t)).rows.map((r) => r._id)).toEqual([sibling])
    expect((await effects(t)).emails).toEqual([])
    expect(await t.action(internal.emailNode.sendEmail, { eventId: event._id })).toEqual({ state: "failed", reason: "expired" })
    await t.mutation(internal.email._recordDeliveryResult, { runId: event.runId! as RunId, result: { type: "success", returnValue: { state: "provider_accepted", providerId: "resend" } } })
    expect((await effects(t)).rows.map((r) => r._id)).toEqual([sibling])
  })

  test("erases every retained generation and refuses Send again after deletion", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    const admin = t.withIdentity(owner)
    await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })
    const before = await effects(t)
    const current = before.emails.find((e) => e.message)!
    // Recovery can leave an older envelope. Deletion erases it too, not just notifyRunId.
    await t.run((ctx) => ctx.db.patch("emailDeliveryEvents", before.emails[0]!._id, { message: current.message }))
    const prepared = await t.mutation(internal.email.prepareDeliveryAttempt, { eventId: current._id })
    expect(prepared.kind).toBe("ready")
    await admin.mutation(api.cms.formSubmissions.remove, { id })
    expect(await effects(t)).toMatchObject({ rows: [], emails: [] })
    expect(await admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 1 })).toEqual({ status: "blocked", reason: "not_found" })
    expect(await t.mutation(internal.email.prepareDeliveryAttempt, { eventId: current._id })).toEqual({ kind: "terminal", result: { state: "failed", reason: "expired" } })
    // Deletion cannot recall a payload already in an executing action's memory.
    expect(prepared).toMatchObject({ kind: "ready", message: { text: expect.stringContaining(contact.message) } })
  })

  test("requires the owner, is idempotent, and refuses when Inbox is off", async () => {
    const t = await fixture()
    const id = await failedContact(t)
    const before = await effects(t)
    await expect(t.mutation(api.cms.formSubmissions.remove, { id })).rejects.toThrow("UNAUTHENTICATED")
    await expect(t.withIdentity({ subject: "stranger", tokenIdentifier: "stranger" }).mutation(api.cms.formSubmissions.remove, { id })).rejects.toThrow("CMS_OWNER_REQUIRED")
    expect(await effects(t)).toEqual(before)
    const admin = t.withIdentity(owner)
    await admin.mutation(api.cms.formSubmissions.remove, { id })
    await expect(admin.mutation(api.cms.formSubmissions.remove, { id })).resolves.toBeNull()
    await t.run(async (ctx) => { const state = (await ctx.db.query("cmsModuleState").unique())!; await ctx.db.patch("cmsModuleState", state._id, { enabledModules: [] }) })
    await expect(admin.mutation(api.cms.formSubmissions.remove, { id })).rejects.toThrow("CMS_MODULE_DISABLED")
  })

  test.each(["send-first", "delete-first"] as const)("a delete racing Send again leaves no message data (%s)", async (order) => {
    const t = await fixture()
    const id = await failedContact(t)
    const admin = t.withIdentity(owner)
    const send = () => admin.mutation(api.cms.formSubmissions.sendAgain, { id, expectedResendCount: 0 })
    const remove = () => admin.mutation(api.cms.formSubmissions.remove, { id })
    await Promise.all(order === "send-first" ? [send(), remove()] : [remove(), send()])
    expect(await effects(t)).toMatchObject({ rows: [], emails: [] })
  })

  test.each(["missing", "superseded"] as const)("a %s submission cannot dispatch a retained envelope", async (kind) => {
    const t = await fixture()
    const result = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
    const event = (await effects(t)).emails[0]!
    await t.run(async (ctx) => {
      if (kind === "missing") await ctx.db.delete("formSubmissions", result.submissionId!)
      else await ctx.db.patch("formSubmissions", result.submissionId!, { notifyRunId: "newer-run" })
    })
    expect(await t.mutation(internal.email.prepareDeliveryAttempt, { eventId: event._id })).toEqual({ kind: "terminal", result: { state: "failed", reason: "canceled" } })
    expect((await effects(t)).emails[0]?.message).toBeUndefined()
    if (kind === "superseded") expect((await effects(t)).rows[0]).toMatchObject({ notifyRunId: "newer-run", notifyStatus: "pending" })
  })

  test("inconsistent generation counts refuse deletion before any erasure", async () => {
    const t = await fixture()
    const result = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
    const event = (await effects(t)).emails[0]!
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...copy } = event
      void _id; void _creationTime
      await ctx.db.insert("emailDeliveryEvents", { ...copy, idempotencyKey: "contact:unexpected-event", runId: "unexpected-run" })
    })
    const before = await effects(t)
    await expect(t.withIdentity(owner).mutation(api.cms.formSubmissions.remove, { id: result.submissionId! })).rejects.toThrow("CMS_EMAIL_DELIVERY_STATE_INVALID")
    expect(await effects(t)).toEqual(before)
  })

})

describe("owner notification language", () => {
  test.each([
    ["en", "fr", "New contact submission from Ada", "From: Ada", "At:", "Locale:", "Submission ID:"],
    ["fr", "en", "Nouveau message de Ada", "De : Ada", "Reçu le :", "Langue :", "ID du message :"],
    ["pt-br", "en", "New contact submission from Ada", "From: Ada", "At:", "Locale:", "Submission ID:"],
    ["es", "fr", "New contact submission from Ada", "From: Ada", "At:", "Locale:", "Submission ID:"],
  ])("uses site default %s rather than visitor language %s", async (defaultLocale, sourceLocale, subject, from, at, language, idLabel) => {
    const t = await fixture()
    const settingsId = await t.run((ctx) => ctx.db.insert("siteSettings", {
      siteName: "A site", siteUrl: "https://example.test", defaultLocale,
      enabledLocales: [...new Set([defaultLocale, sourceLocale])], updatedAt: 1,
    }))
    const literal = '{"link":"https://example.test"}\n<p>Keep **this** as plain text.</p>'
    const submitted = await t.mutation(api.cms.formSubmissions.submitContact, { ...await signedContact(), sourceLocale, message: literal })
    const saved = await effects(t)
    const original = saved.emails[0]!
    expect(original.message?.subject).toBe(subject)
    for (const label of [from, at, language, idLabel, literal]) expect(original.message?.text).toContain(label)
    expect(original.message).not.toHaveProperty("html")
    expect(saved.rows[0]?.payload.message).toBe(literal)
    // A retry keeps its frozen language; a new manual send uses today's site default.
    await t.run((ctx) => ctx.db.patch("siteSettings", settingsId, { defaultLocale: "fr", enabledLocales: [...new Set([defaultLocale, sourceLocale, "fr"])] }))
    expect((await effects(t)).emails[0]?.message).toEqual(original.message)
    await t.mutation(internal.email._recordDeliveryResult, { runId: original.runId! as RunId, result: { type: "success", returnValue: { state: "failed", reason: "provider_rejected" } } })
    await t.withIdentity(owner).mutation(api.cms.formSubmissions.sendAgain, { id: submitted.submissionId!, expectedResendCount: 0 })
    const latest = (await effects(t)).emails.find((e) => e.message)!
    expect(latest.message?.subject).toBe("Nouveau message de Ada")
    expect(latest.message?.text).toContain(literal)
    expect((await effects(t)).rows[0]?.payload).toEqual(saved.rows[0]?.payload)
  })
})

test.each([
  ["America/Montreal", "en", "At: February 7, 2027 at 19:30"],
  ["America/Montreal", "fr", "Reçu le : 7 février 2027 à 19:30"],
  [undefined, "en", "At: February 8, 2027 at 00:30"],
])("the notification shows the time of receipt in the zone %s (%s)", async (timezone, defaultLocale, line) => {
  const t = await fixture()
  vi.setSystemTime(new Date("2027-02-08T00:30:00Z"))
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "A site", siteUrl: "https://example.test", defaultLocale, enabledLocales: [defaultLocale], timezone, updatedAt: 1,
  }))
  await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
  expect((await effects(t)).emails[0]!.message?.text.split("\n")).toContain(line)
})

describe("truthful contact email stops", () => {
  test.each(["provider_off", "needs_setup"] as const)("a new contact records the specific %s reason without a send", async (reason) => {
    const t = await fixture()
    if (reason === "needs_setup") vi.stubEnv("RESEND_API_KEY", undefined)
    else await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").unique())!
      await ctx.db.patch("cmsModuleState", state._id, { enabledModules: state.enabledModules.filter((entry) => entry.moduleId !== "resend") })
    })
    const result = await t.mutation(api.cms.formSubmissions.submitContact, await signedContact())
    expect(result.ok).toBe(true)
    const saved = await effects(t)
    expect(saved.rows[0]).toMatchObject({ notifyStatus: "failed", notifyError: reason })
    expect(saved.emails).toEqual([])
  })
})


test.each(["email", "smtp", "resend", "inbox", "form"] as const)("contact and stored rows across %s off/on", async (moduleId) => {
  const t = await fixture()
  const signedIn = t.withIdentity(owner)
  if (moduleId === "smtp") await t.run(async (ctx) => {
    const row = (await ctx.db.query("cmsModuleState").unique())!
    await ctx.db.patch("cmsModuleState", row._id, { enabledModules: row.enabledModules.map((m) => m.moduleId === "resend" ? { ...m, moduleId: "smtp" } : m) })
    const provider = (await ctx.db.query("emailProviderState").unique())!
    await ctx.db.patch("emailProviderState", provider._id, { provider: { kind: "active", providerId: "smtp", configuration: {} }, lastTest: { ...provider.lastTest!, providerId: "smtp" } })
  })
  const submit = (message = contact.message) => signedContact().then((args) => t.mutation(api.cms.formSubmissions.submitContact, { ...args, message }))
  expect((await submit()).ok).toBe(true)
  const rows = () => t.run(async (ctx) => ({ submissions: await ctx.db.query("formSubmissions").collect(), provider: await ctx.db.query("emailProviderState").collect() }))
  const before = await rows()
  const toggle = async (enabled: boolean) => {
    const changes = [{ moduleId, enabled }]
    const preview = await signedIn.query(api.cms.modules.preview, { changes })
    return signedIn.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  }
  await toggle(false)
  expect(await rows()).toEqual(before)
  const submitted = await submit("Another message, while the module is off.")
  if (moduleId === "smtp" || moduleId === "resend") {
    expect(submitted.ok).toBe(true)
    expect(await signedIn.query(api.cms.formSubmissions.listForAdmin, {})).toHaveLength(2)
  } else {
    expect(submitted).toEqual({ ok: false, throttled: false, kind: "unavailable" })
    expect(await rows()).toEqual(before)
  }
  const whileOff = await rows()
  await toggle(true)
  expect(await rows()).toEqual(whileOff)
  const state = await t.run((ctx) => ctx.db.query("cmsModuleState").unique())
  const enabled = state!.enabledModules.map((m) => m.moduleId)
  if (moduleId === "email") expect(enabled).toEqual(["email"])
  if (moduleId === "inbox") { expect(enabled).toContain("email"); expect(enabled).not.toContain("form") }
  if (moduleId === "form") expect(enabled).toEqual(expect.arrayContaining(["email", "inbox", "form", "resend"]))
  if (moduleId === "email") {
    const restore = [{ moduleId: "inbox", enabled: true }, { moduleId: "form", enabled: true }]
    await signedIn.mutation(api.cms.modules.commit, { changes: restore, expectedConfigurationVersion: state!.configurationVersion })
  }
  if (moduleId === "inbox") {
    await signedIn.mutation(api.cms.modules.commit, { changes: [{ moduleId: "form", enabled: true }], expectedConfigurationVersion: state!.configurationVersion })
  }
  const listed = await signedIn.query(api.cms.formSubmissions.listForAdmin, {})
  expect(listed.map((row) => row._id).sort()).toEqual(whileOff.submissions.map((row) => row._id).sort())
  expect((await submit()).ok).toBe(true)
})
