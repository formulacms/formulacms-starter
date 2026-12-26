
import { asFixtureOffer, fixtureAsBlock, fixtureFormType, fixtureOfferType, fixtureProseType } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})
// @vitest-environment node
/// <reference types="vite/client" />
// AI-LOCAL-2 backend (ADR-0057 decision 2): whole-page jobs run by the owner's
// local tool. These tests cover formulacms code only: the start helper, the
// runner mutations and their secret, the lease check, Resume, the audit row and
// the marker that refuses API runs. They never test Convex or the scheduler.
import { taskProfileTuple } from "../lib/ai/task-profiles"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { randomBytes } from "node:crypto"
import { convexTest, seedCommunityOwner } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { hashOwnerClaim } from "./lib/ownerClaim"
import { apiTupleOf, erasePageJobsForUser } from "./cms/aiJobs"
import { pageJobPool } from "./lib/ai/pageJobLifecycle"
import workpoolTest from "@convex-dev/workpool/test"
import rateLimiterTest from "@convex-dev/rate-limiter/test"

const fake = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock("ai", () => ({ generateText: fake.generate }))

import { BUNDLED_CATALOG_ENTRIES } from "../lib/ai/model-catalog"
import type { MutationCtx } from "./_generated/server"
import { beginProviderCheck, finishProviderCheck } from "./lib/providerConnection"
import { contentTypeDefs } from "./lib/contentTypes"
/** A configured fixture records the owner's choices; a checked key alone is insufficient. */
const savedFixtureAssistants = (provider: "openai" | "anthropic" | "openrouter") => ({
  pageCreator: { tuple: taskProfileTuple(provider, "page-creation") },
  writing: { tuple: taskProfileTuple(provider, "editorial-copy") },
  translation: { tuple: taskProfileTuple(provider, "mechanical-translation") },
  help: { tuple: taskProfileTuple(provider, "grounded-help") },
})

const modules = import.meta.glob("./**/*.ts")
/** Explicit API fixture; local subscription-tool tests never call it. */
async function seedConnectedOpenAiCatalog(t: ReturnType<typeof convexTest>) {
  await t.run(async (context) => {
    const ctx: MutationCtx = context
    const provider = "openai" as const
    const check = await beginProviderCheck(ctx, provider)
    if (!check?.keyFingerprint) throw new Error("Missing fixture OpenAI key")
    await finishProviderCheck(ctx, { provider, ...check, check: { state: "authenticated", method: "api-key" } })
    const now = Date.now()
    await ctx.db.insert("openRouterCatalogSync", {
      key: provider, status: "success", lastAttemptAt: now, lastSuccessAt: now, keyFingerprint: check.keyFingerprint,
    })
    for (const entry of BUNDLED_CATALOG_ENTRIES.filter((entry) => entry.provider === provider && entry.capability)) {
      await ctx.db.insert("aiVendorModels", { provider, modelId: entry.model, name: entry.name, lifecycle: "active", syncedAt: now })
    }
  })
}

const OWNER = { subject: "local-job-owner", tokenIdentifier: "local-job-owner" }
const ROUTE = { engine: "claude" as const, model: "claude-sonnet-5-5", effort: "high" as const }
const CODEX_ROUTE = { engine: "codex" as const, model: "gpt-6.1-sol", effort: "medium" as const }

const writeInput = (count = 2) => ({
  kind: "write" as const,
  pageType: "page" as const,
  brief: "Explain the service",
  locale: "en" as const,
  meta: { title: "A service", slug: "service" },
  rows: Array.from({ length: count }, (_, index) => ({
    blockType: fixtureOfferType,
    purpose: `Section ${index + 1}`,
  })),
})
// Owner-only button labels are never emitted by the local AI runner.
const GOOD_TEXT = "[primary.text]\nA clear description\n[/primary.text]"

type App = ReturnType<typeof convexTest>
type Owner = ReturnType<App["withIdentity"]>

/** An owner with no API key at all: the case a local job exists for. */
async function setup(
  opts: { api?: boolean; multilingual?: boolean; form?: boolean } = {}
) {
  const t = convexTest({ schema, modules, publicationAuthority: "missing" })
  workpoolTest.register(t, "aiPageJobs")
  rateLimiterTest.register(t)
  if (opts.api) await seedConnectedOpenAiCatalog(t)
  await seedCommunityOwner(t, OWNER)
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsModuleState", {
      key: "owner",
      configurationVersion: 1,
      enabledModules: [
        "ai",
        // The Forms module and its requirements.
        ...(opts.form ? ["email", "inbox", "form"] : []),
        ...(opts.multilingual ? ["multilingual"] : []),
      ].map((moduleId) => ({ moduleId, configVersion: 1 })),
    })
    await ctx.db.insert("siteSettings", {
      siteName: "Jobs",
      siteUrl: "https://example.test",
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
      timezone: "UTC",
      updatedAt: 1,
      ...(opts.api ? { aiRuntime: { selectedProvider: "openai" as const, assistants: savedFixtureAssistants("openai") } } : {}),
    })
    await ctx.db.insert("agentConfigs", {
      agent: "page-creator", userPromptTemplate: "Brief: {brief}", updatedAt: 1,
    })
    await ctx.db.insert("agentConfigs", {
      agent: "translation", userPromptTemplate: "{text}", updatedAt: 1,
    })
  })
  return { t, owner }
}
const newSecret = () => randomBytes(32).toString("base64url")
/** A runner secret and the hash the owner's server sends at Start. */
async function runner() {
  const secret = newSecret()
  return { secret, hash: await hashOwnerClaim(secret) }
}
async function startLocal(
  owner: Owner,
  opts: { count?: number; hash?: string; route?: typeof ROUTE | typeof CODEX_ROUTE } = {}
) {
  const r = await runner()
  const id = await owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
    input: writeInput(opts.count ?? 2),
    localRoute: opts.route ?? ROUTE,
    runnerSecretHash: opts.hash ?? r.hash,
  })
  return { id, secret: r.secret, hash: r.hash }
}
async function source(owner: Owner) {
  return owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    title: "Source",
    slug: "source",
    content: {
      en: {
        title: "Source",
        metaTitle: "Meta",
        metaDescription: "Description",
        blocks: [],
      },
    },
  })
}
async function startLocalTranslation(t: App, owner: Owner) {
  const r = await runner()
  const pageId = await source(owner)
  const id = await owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
    input: { kind: "translation", pageId, sourceLocale: "en", targetLocale: "fr" },
    localRoute: CODEX_ROUTE,
    runnerSecretHash: r.hash,
  })
  void t
  return { id, secret: r.secret, hash: r.hash }
}
const job = (t: App, id: Id<"aiJobs">) => t.run((ctx) => ctx.db.get("aiJobs", id))
const units = (t: App, id: Id<"aiJobs">) =>
  t.run((ctx) =>
    ctx.db
      .query("aiJobUnits")
      .withIndex("by_jobId_and_index", (q) => q.eq("jobId", id))
      .collect()
  )
const rows = (t: App, table: "aiAuditLog" | "aiSpendingAttempts" | "aiSpendingJobReservations" | "aiSpendingMonths") =>
  t.run((ctx) => ctx.db.query(table).collect())
const scheduled = (t: App) => t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
const claim = (owner: App | Owner, id: Id<"aiJobs">, secret: string) =>
  owner.mutation(api.cms.aiLocalJobs.localClaimUnit, { jobId: id, runnerSecret: secret })
const audit = { funding: "plan" as const, durationMs: 1200 }
const save = (
  t: App | Owner,
  id: Id<"aiJobs">,
  secret: string,
  c: { unitId: Id<"aiJobUnits">; claimToken: string },
  text = GOOD_TEXT
) =>
  t.mutation(api.cms.aiLocalJobs.localSaveUnit, {
    jobId: id,
    runnerSecret: secret,
    unitId: c.unitId,
    claimToken: c.claimToken,
    text,
    audit,
  })
async function claimed(t: App, id: Id<"aiJobs">, secret: string) {
  const result = await claim(t, id, secret)
  if (result.kind !== "unit") throw new Error(`expected a unit, got ${result.kind}`)
  return result
}
const setModules = (t: App, enabled: string[]) =>
  t.run(async (ctx) => {
    const row = (await ctx.db.query("cmsModuleState").first())!
    await ctx.db.patch("cmsModuleState", row._id, {
      enabledModules: enabled.map((moduleId) => ({ moduleId, configVersion: 1 })),
    })
  })

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.stubEnv("OPENROUTER_API_KEY", "")
  vi.stubEnv("ANTHROPIC_API_KEY", "")
  vi.stubEnv("CMS_AI_MODEL", "")
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-16T12:00:00Z"))
  fake.generate.mockReset().mockResolvedValue({
    text: "Clear text",
    finishReason: "stop",
    usage: { raw: { reported: true }, inputTokens: 1, outputTokens: 1 },
    finalStep: { response: { modelId: "gpt-5.6-terra" } },
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe("local job start", () => {
  test("starts with no API key, no price, no reservation and no Workpool work", async () => {
    const enqueue = vi.spyOn(pageJobPool, "enqueueAction")
    const { t, owner } = await setup()
    const { id, hash } = await startLocal(owner)
    const j = (await job(t, id))!
    expect(j.state).toBe("running")
    expect(j.tuple).toBeUndefined()
    expect(j.localRoute).toEqual(ROUTE)
    expect(j.estimateMicros).toBe(0)
    expect(j.reservationKey).toBeUndefined()
    expect(j.runner).toMatchObject({ secretHash: hash })
    expect(j.runner!.leaseExpiresAt).toBeGreaterThanOrEqual(Date.now() + 90_000)
    expect(j.runner!.leaseExpiresAt).toBeLessThan(Date.now() + 91_000)
    expect((await units(t, id)).map((u) => [u.state, u.workId])).toEqual([
      ["waiting", undefined],
      ["waiting", undefined],
    ])
    expect(await rows(t, "aiSpendingJobReservations")).toEqual([])
    expect(await rows(t, "aiSpendingMonths")).toEqual([])
    expect(enqueue).not.toHaveBeenCalled()
    const check = (await scheduled(t)).find((s) => s._id === j.runner!.checkId)!
    expect(check.name).toContain("checkLocalRunner")
    expect(check.state.kind).toBe("pending")
  })

  test("the owner's session is required", async () => {
    const { t } = await setup()
    const stranger = t.withIdentity({ subject: "other", tokenIdentifier: "other" })
    const r = await runner()
    for (const caller of [t, stranger])
      await expect(
        caller.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
          input: writeInput(),
          localRoute: ROUTE,
          runnerSecretHash: r.hash,
        })
      ).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
  })

  test("only one job is active, and the rate limit applies", async () => {
    const { owner } = await setup()
    await startLocal(owner)
    await expect(startLocal(owner)).rejects.toThrow("AI_JOB_ALREADY_ACTIVE")
    // The shared limit (10 calls in a burst) also covers a local start.
    const second = await setup()
    let refused: unknown
    for (let i = 0; i < 14 && !refused; i++) {
      try {
        const started = await startLocal(second.owner, { count: 1 })
        await second.owner.mutation(api.cms.aiJobs.cancelPageJob, {
          jobId: started.id,
        })
      } catch (error) {
        refused = error
      }
    }
    expect(String(JSON.stringify((refused as { data?: unknown })?.data))).toMatch(
      /rate/i
    )
  })

  test("a malformed hash or an unsafe model name is refused", async () => {
    const { owner } = await setup()
    await expect(startLocal(owner, { hash: "not-a-hash" })).rejects.toThrow(
      "AI_JOB_INPUT_INVALID"
    )
    const r = await runner()
    await expect(
      owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
        input: writeInput(),
        localRoute: { ...ROUTE, model: "bad model; rm -rf" },
        runnerSecretHash: r.hash,
      })
    ).rejects.toThrow("AI_JOB_INPUT_INVALID")
  })

  test("apiTupleOf refuses a local job", async () => {
    const { t, owner } = await setup()
    const { id } = await startLocal(owner)
    const j = (await job(t, id))!
    expect(() => apiTupleOf(j)).toThrow("AI_JOB_IS_LOCAL")
  })
})

describe("the local tool marker", () => {
  test("setAssistantLocalTool is owner-only", async () => {
    const { t } = await setup()
    const stranger = t.withIdentity({ subject: "other", tokenIdentifier: "other" })
    await expect(
      stranger.mutation(api.cms.aiSettings.setAssistantLocalTool, {
        assistant: "pageCreator",
        on: true,
      })
    ).rejects.toThrow()
    await expect(
      t.mutation(api.cms.aiSettings.setAssistantLocalTool, {
        assistant: "pageCreator",
        on: true,
      })
    ).rejects.toThrow()
  })

  test("with the marker on, API start and instant actions refuse; off, instant actions work", async () => {
    vi.stubEnv("OPENAI_API_KEY", "fake-openai")
    const { t, owner } = await setup({ api: true, multilingual: true })
    const set = (assistant: "writing" | "pageCreator" | "translation", on: boolean) =>
      owner.mutation(api.cms.aiSettings.setAssistantLocalTool, { assistant, on })
    const field = {
      blockType: fixtureOfferType,
      fieldLabel: "Title",
      locale: "en",
      brief: "Describe our service",
    }
    const translateField = {
      text: "Hello",
      sourceLocale: "en",
      targetLocale: "fr",
    }
    const refusal = "AI_ASSISTANT_RUNS_ON_LOCAL_TOOL"

    await set("writing", true)
    await set("pageCreator", true)
    await set("translation", true)
    await expect(
      owner.mutation(api.cms.aiJobs.startPageJob, { input: writeInput() })
    ).rejects.toThrow(refusal)
    await expect(
      owner.action(api.agents.contentWriter.generateField, field)
    ).rejects.toThrow(refusal)
    await expect(
      owner.action(api.agents.localizer.translateField, translateField)
    ).rejects.toThrow(refusal)
    expect(fake.generate).not.toHaveBeenCalled()
    // A local job is exactly what a marked assistant does.
    await expect(startLocal(owner)).resolves.toMatchObject({ id: expect.anything() })
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])

    // Off: both assistants take API runs again.
    await set("writing", false)
    await set("pageCreator", false)
    await set("translation", false)
    await owner.action(api.agents.contentWriter.generateField, field)
    await owner.action(api.agents.localizer.translateField, translateField)
    expect(fake.generate).toHaveBeenCalledTimes(2)
  })

  test("the marker is per assistant, and model or Instructions saves keep it", async () => {
    vi.stubEnv("OPENAI_API_KEY", "fake-openai")
    const { t, owner } = await setup({ api: true, multilingual: true })
    await owner.mutation(api.cms.aiSettings.setAssistantLocalTool, {
      assistant: "pageCreator",
      on: true,
    })
    // Translation is not marked: its API Start is not refused for the marker.
    const pageId = await source(owner)
    await owner.mutation(api.cms.aiJobs.startPageJob, {
      input: { kind: "translation", pageId, sourceLocale: "en", targetLocale: "fr" },
    })
    // Saving Instructions for Writing keeps the marker.
    await owner.mutation(api.cms.aiSettings.setAssistant, {
      id: "pageCreator",
      instructions: "Be brief.",
    })
    const settings = async () =>
      (await t.run((ctx) => ctx.db.query("siteSettings").first()))!.aiRuntime!
        .assistants!
    expect((await settings()).pageCreator).toEqual({
      instructions: "Be brief.",
      tuple: taskProfileTuple("openai", "page-creation"),
      localTool: true,
    })
    // Clearing the marker keeps the Instructions.
    await owner.mutation(api.cms.aiSettings.setAssistantLocalTool, {
      assistant: "pageCreator",
      on: false,
    })
    expect((await settings()).pageCreator).toEqual({ instructions: "Be brief.", tuple: taskProfileTuple("openai", "page-creation") })
  })
})

describe("the runner", () => {
  test("every runner call refuses a wrong secret and a malformed one", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    const wrong = newSecret()
    for (const bad of [wrong, "short", "", secret + "x"]) {
      expect(await claim(t, id, bad)).toEqual({ kind: "refused" })
      expect(
        await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: bad })
      ).toEqual({ keepGoing: false })
      expect(await save(t, id, bad, c)).toEqual({ kind: "refused" })
      expect(
        await t.mutation(api.cms.aiLocalJobs.localFailUnit, {
          jobId: id, runnerSecret: bad, unitId: c.unitId, claimToken: c.claimToken,
          errorCategory: "LOCAL_PROCESS_FAILED", audit,
        })
      ).toEqual({ kind: "refused" })
      expect(
        await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, {
          jobId: id, runnerSecret: bad, unitId: c.unitId, claimToken: c.claimToken,
        })
      ).toEqual({ kind: "refused" })
    }
    // Nothing moved.
    expect((await units(t, id))[0]!.state).toBe("inProgress")
    expect((await job(t, id))!.state).toBe("running")
    expect(await rows(t, "aiAuditLog")).toEqual([])
  })

  test("a write job sends the site facts of its Start, a translation has none", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocal(owner, { count: 1 })
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { siteName: "Renamed" })
    })
    const c = await claimed(t, id, secret)
    expect(c.prompt).toMatch(/^<site>\nSite name: Jobs\n<\/site>\n\n/)
    expect(c.instructions).toContain("<site> in the request says for which site you write.")
    await save(t, id, secret, c)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    const translation = await startLocalTranslation(t, owner)
    expect((await job(t, translation.id))!.siteFacts).toBeUndefined()
    expect((await claimed(t, translation.id, translation.secret)).prompt).not.toContain("<site>")
  })

  test("a write job claims one unit at a time with the finished prompt", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 2 })
    const first = await claimed(t, id, secret)
    expect(first).toMatchObject({
      jobKind: "write",
      blockType: fixtureOfferType,
      localRoute: ROUTE,
    })
    expect(first.prompt).toContain("Explain the service")
    expect(first.prompt).toContain("Section 1")
    expect(first.instructions.length).toBeGreaterThan(0)
    expect(await claim(t, id, secret)).toEqual({ kind: "wait" })
    expect(await save(t, id, secret, first)).toEqual({ kind: "saved" })
    const second = await claimed(t, id, secret)
    // The second section reads the first one as context.
    expect(second.prompt).toContain("Section 2")
    expect(second.instructions).toContain("A clear description")
  })

  test("saved text is assembled into the block; all saved finishes the job", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 2 })
    for (let i = 0; i < 2; i++)
      expect(await save(t, id, secret, await claimed(t, id, secret))).toEqual({ kind: "saved" })
    const j = (await job(t, id))!
    expect(j.state).toBe("done")
    expect(j.brief).toBeUndefined()
    const outputs = (await units(t, id)).map((u) => u.output as { type: string })
    expect(outputs.map((o) => o.type)).toEqual([fixtureOfferType, fixtureOfferType])
    expect(JSON.stringify(outputs[0])).toContain("A clear description")
    // The job card and result work for an owner with no API key.
    const progress = await owner.query(api.cms.aiJobs.pageJobProgress, {})
    expect(progress[0]).toMatchObject({
      jobId: id, state: "done", localTool: { engine: "claude" }, costMicros: 0,
    })
    const result = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
    expect(result.sections).toHaveLength(2)
    // The finish cancels the lease check and drops its id, so a later Expire,
    // erasure or Resume never cancels it again.
    expect(j.runner!.checkId).toBeUndefined()
    const checks = (await scheduled(t)).filter((s) => s.name.includes("checkLocalRunner"))
    expect(checks.every((s) => s.state.kind === "canceled")).toBe(true)
    // Expire of the finished job (day 7) works.
    vi.setSystemTime(j.expiresAt + 1)
    await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("expired")
    expect((await job(t, id))!.runner).toBeUndefined()
  })

  test("guard: a local job run end to end touches no spending and no Workpool", async () => {
    const enqueue = vi.spyOn(pageJobPool, "enqueueAction")
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3 })
    for (let i = 0; i < 3; i++) await save(t, id, secret, await claimed(t, id, secret))
    expect((await job(t, id))!.state).toBe("done")
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(await rows(t, "aiSpendingJobReservations")).toEqual([])
    expect(await rows(t, "aiSpendingMonths")).toEqual([])
    expect(enqueue).not.toHaveBeenCalled()
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("text that cannot be saved fails the unit and the job", async () => {
    const { t, owner } = await setup()
    // Empty text, over-limit text, and a block type that does not assemble.
    for (const bad of ["x".repeat(200_001), "unknown"]) {
      const { id, secret } = await startLocal(owner, { count: 2 })
      const c = await claimed(t, id, secret)
      if (bad === "unknown")
        await t.run((ctx) => ctx.db.patch("aiJobUnits", c.unitId, { blockType: "no-such-block" }))
      expect(await save(t, id, secret, c, bad === "unknown" ? GOOD_TEXT : bad)).toEqual({
        kind: "unit-failed",
      })
      const j = (await job(t, id))!
      expect(j.state).toBe("failed")
      expect((await units(t, id)).map((u) => u.state)).toEqual(["failed", "waiting"])
      expect(await rows(t, "aiAuditLog")).toHaveLength(1)
      await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query("aiAuditLog").collect()) await ctx.db.delete("aiAuditLog", row._id)
      })
    }
  })

  test("a translation runs at most two units at once and stores the text as is", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    const all = await units(t, id)
    expect(all.length).toBeGreaterThanOrEqual(3)
    const a = await claimed(t, id, secret)
    const b = await claimed(t, id, secret)
    expect(a.unitId).not.toBe(b.unitId)
    expect(a.jobKind).toBe("translation")
    expect(await claim(t, id, secret)).toEqual({ kind: "wait" })
    expect((await units(t, id)).filter((u) => u.state === "inProgress")).toHaveLength(2)
    expect(await save(t, id, secret, a, "Titre")).toEqual({ kind: "saved" })
    // One finished: the next unit may start.
    const c = await claimed(t, id, secret)
    expect(c.unitId).not.toBe(a.unitId)
    await save(t, id, secret, b, "Méta")
    await save(t, id, secret, c, "Description FR")
    for (;;) {
      const next = await claim(t, id, secret)
      if (next.kind !== "unit") break
      await save(t, id, secret, next, "Texte")
    }
    const j = (await job(t, id))!
    expect(j.state).toBe("done")
    expect(j.suggestion?.title).toBeTruthy()
    expect(j.reservationKey).toBeUndefined()
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
  })

  test("a negative or fractional duration is refused", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    for (const durationMs of [-1, 1.5])
      expect(
        await t.mutation(api.cms.aiLocalJobs.localSaveUnit, {
          jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
          text: GOOD_TEXT, audit: { funding: "plan", durationMs },
        })
      ).toEqual({ kind: "refused" })
    expect((await units(t, id))[0]!.state).toBe("inProgress")
  })

  test("a failed unit stops the job failed; a second report is refused", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    const fail = () =>
      t.mutation(api.cms.aiLocalJobs.localFailUnit, {
        jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
        errorCategory: "LOCAL_PROCESS_FAILED", audit,
      })
    expect(await fail()).toEqual({ kind: "recorded" })
    expect(await fail()).toEqual({ kind: "refused" })
    expect((await job(t, id))!.state).toBe("failed")
    expect((await units(t, id))[0]!.state).toBe("failed")
    expect(await claim(t, id, secret)).toEqual({ kind: "stop" })
  })

  test("after Cancel the heartbeat says stop; releasing the unit ends the job canceled", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    const beat = () =>
      t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })
    expect(await beat()).toEqual({ keepGoing: true })
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    // The tool is still running: the job waits for the runner.
    expect((await job(t, id))!.state).toBe("canceling")
    expect(await beat()).toEqual({ keepGoing: false })
    expect(await claim(t, id, secret)).toEqual({ kind: "stop" })
    expect(
      await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, {
        jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
      })
    ).toEqual({ kind: "released" })
    expect((await job(t, id))!.state).toBe("canceled")
    const [released] = await units(t, id)
    expect(released!.state).toBe("waiting")
    expect(released!.claimToken).toBeUndefined()
    expect(await beat()).toEqual({ keepGoing: false })
    // Cancel with nothing in progress ends at once.
    const again = await startLocal(owner)
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: again.id })
    expect((await job(t, again.id))!.state).toBe("canceled")
  })

  test("localJobState answers like the heartbeat, writes nothing and keeps the lease", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    const state = (runnerSecret = secret) =>
      t.query(api.cms.aiLocalJobs.localJobState, { jobId: id, runnerSecret })
    const before = (await job(t, id))!
    const beforeScheduled = (await scheduled(t)).length
    expect(await state()).toEqual({ keepGoing: true })
    for (const bad of ["w".repeat(43), "short", ""])
      expect(await state(bad)).toEqual({ keepGoing: false })
    // No lease move, no new runner check, no row change.
    expect((await job(t, id))!).toEqual(before)
    expect((await scheduled(t)).length).toBe(beforeScheduled)
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("canceling")
    expect(await state()).toEqual({ keepGoing: false })
    await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, {
      jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
    })
    expect((await job(t, id))!.state).toBe("canceled")
    expect(await state()).toEqual({ keepGoing: false })
  })

  test("a stale claim cannot save, and a module change stops the job", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    expect(await save(t, id, secret, { ...c, claimToken: "other-claim" })).toEqual({ kind: "refused" })
    await setModules(t, [])
    expect(await claim(t, id, secret)).toEqual({ kind: "stop" })
    // The unit still in progress holds the job in canceling until released.
    expect((await job(t, id))!.state).toBe("canceling")
  })
})

describe("the lease", () => {
  test.each([false, true])(
    "an expired job finishes its scheduled check when the lease is live=%s",
    async (leaseStillLive) => {
      const { t, owner } = await setup()
      const { id } = await startLocal(owner)
      const lease = (await job(t, id))!.runner!
      await t.run(async (ctx) => {
        await ctx.db.patch("aiJobs", id, {
          expiresAt: lease.leaseExpiresAt - 1_000,
          runner: {
            ...lease,
            leaseExpiresAt: lease.leaseExpiresAt + (leaseStillLive ? 5_000 : 0),
          },
        })
      })
      vi.advanceTimersByTime(lease.leaseExpiresAt - Date.now() + 1)
      await t.finishInProgressScheduledFunctions()
      expect((await job(t, id))!).toMatchObject({ state: "expired" })
      expect((await job(t, id))!.runner).toBeUndefined()
      expect((await scheduled(t)).find((s) => s._id === lease.checkId)!.state.kind).toBe("success")
    }
  )

  test("a silent runner: units wait again, the job fails with the local-app-stopped detail", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await claimed(t, id, secret)
    vi.setSystemTime(Date.now() + 91_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    const j = (await job(t, id))!
    expect(j).toMatchObject({ state: "failed", stopDetail: "local-app-stopped" })
    for (const unit of await units(t, id)) {
      expect(unit.state).toBe("waiting")
      expect(unit.claimToken).toBeUndefined()
    }
    const progress = await owner.query(api.cms.aiJobs.pageJobProgress, {})
    expect(progress[0]).toMatchObject({
      state: "failed", stopDetail: "local-app-stopped", canResume: true,
    })
    // The silent runner cannot claim any more: its lease ran out.
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
  })

  test("guard: after the lease runs out, every runner call is refused before the check runs", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 2 })
    const c = await claimed(t, id, secret)
    const lease = (await job(t, id))!.runner!
    // Exactly the deadline: the lease is over.
    vi.setSystemTime(lease.leaseExpiresAt)
    const snapshot = async () => ({
      job: await job(t, id),
      units: await units(t, id),
      audit: await rows(t, "aiAuditLog"),
      scheduled: await scheduled(t),
    })
    const before = await snapshot()
    const unit = { jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken }
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
    expect(
      await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })
    ).toEqual({ keepGoing: false })
    expect(await save(t, id, secret, c)).toEqual({ kind: "refused" })
    expect(
      await t.mutation(api.cms.aiLocalJobs.localFailUnit, {
        ...unit, errorCategory: "LOCAL_PROCESS_FAILED", audit,
      })
    ).toEqual({ kind: "refused" })
    expect(await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, unit)).toEqual({ kind: "refused" })
    // Nothing moved: no lease renewal, and the scheduled check is still pending.
    expect(await snapshot()).toEqual(before)
    expect(before.scheduled.find((s) => s._id === lease.checkId)!.state.kind).toBe("pending")
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!).toMatchObject({ state: "failed", stopDetail: "local-app-stopped" })
  })

  test("a heartbeat in time keeps the job running and moves the check", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const before = (await job(t, id))!.runner!
    vi.setSystemTime(Date.now() + 60_000)
    await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })
    const after = (await job(t, id))!.runner!
    expect(after.leaseExpiresAt - before.leaseExpiresAt).toBeGreaterThanOrEqual(59_000)
    expect(after.leaseExpiresAt - before.leaseExpiresAt).toBeLessThan(61_000)
    expect(after.checkId).not.toBe(before.checkId)
    const all = await scheduled(t)
    expect(all.find((s) => s._id === before.checkId)!.state.kind).toBe("canceled")
    expect(all.find((s) => s._id === after.checkId)!.state.kind).toBe("pending")
    // The first check would have fired here; the lease is still fresh.
    vi.setSystemTime(Date.now() + 40_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("running")
    vi.setSystemTime(Date.now() + 60_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("failed")
  })

  test("Cancel with a dead runner ends after the lease", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await claimed(t, id, secret)
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("canceling")
    vi.setSystemTime(Date.now() + 91_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    const j = (await job(t, id))!
    expect(j.state).toBe("canceled")
    expect(j.stopDetail).toBeUndefined()
    expect((await units(t, id))[0]!.state).toBe("waiting")
  })

  test("the check does nothing for a finished job", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    await save(t, id, secret, await claimed(t, id, secret))
    vi.setSystemTime(Date.now() + 120_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("done")
  })
})

describe("Resume", () => {
  test("the local twin rotates the secret and keeps saved units; the API Resume refuses", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3 })
    await save(t, id, secret, await claimed(t, id, secret))
    await claimed(t, id, secret)
    vi.setSystemTime(Date.now() + 91_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("failed")
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("AI_JOB_RESUME_LOCAL")
    const next = await runner()
    // The job kind must be the job's own.
    await expect(
      owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
        jobId: id, kind: "translation", runnerSecretHash: next.hash,
      })
    ).rejects.toThrow("AI_JOB_NOT_RESUMABLE")
    expect((await job(t, id))!.state).toBe("failed")
    await owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
      jobId: id, kind: "write", runnerSecretHash: next.hash,
    })
    const j = (await job(t, id))!
    expect(j.state).toBe("running")
    expect(j.stopDetail).toBeUndefined()
    expect(j.runner!.secretHash).toBe(next.hash)
    expect((await units(t, id)).map((u) => [u.state, u.reused])).toEqual([
      ["saved", true], ["waiting", false], ["waiting", false],
    ])
    // The old runner is locked out; the new one works.
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
    const c = await claimed(t, id, next.secret)
    // The claim carries the frozen route, so a restarted runner needs no memory.
    expect(c.localRoute).toEqual(ROUTE)
    expect(c.prompt).toContain("Section 2")
    expect(await save(t, id, next.secret, c)).toEqual({ kind: "saved" })
  })

  test("a running local job is not resumable, and an API job is not local", async () => {
    vi.stubEnv("OPENAI_API_KEY", "fake-openai")
    const { t, owner } = await setup({ api: true })
    const { id } = await startLocal(owner)
    const r = await runner()
    await expect(
      owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: id, kind: "write", runnerSecretHash: r.hash })
    ).rejects.toThrow("AI_JOB_NOT_RESUMABLE")
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    const apiId = await owner.mutation(api.cms.aiJobs.startPageJob, { input: writeInput(1) })
    await expect(
      owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: apiId, kind: "write", runnerSecretHash: r.hash })
    ).rejects.toThrow("AI_JOB_NOT_LOCAL")
    void t
  })
})

describe("the audit row", () => {
  test("one metadata-only row per saved or failed unit; a second save is refused", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 2, route: CODEX_ROUTE })
    const first = await claimed(t, id, secret)
    expect(await save(t, id, secret, first, GOOD_TEXT)).toEqual({ kind: "saved" })
    expect(await save(t, id, secret, first, GOOD_TEXT)).toEqual({ kind: "refused" })
    let log = await rows(t, "aiAuditLog")
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      kind: "page-generate-fill",
      authId: expect.any(String),
      success: true,
      funding: "plan",
      selectedLane: "local-build",
      selectedEngine: "codex-cli",
      selectedModel: "gpt-6.1-sol",
      selectedReasoning: "medium",
      phase: "page-fill",
      attempts: 1,
      attemptId: first.claimToken,
      runId: id,
      unitId: first.unitId,
      tokenUsage: {},
    })
    // No prompt and no output in the row.
    expect(JSON.stringify(log[0])).not.toContain("clear headline")
    expect(JSON.stringify(log[0])).not.toContain("Explain the service")
    const second = await claimed(t, id, secret)
    await t.mutation(api.cms.aiLocalJobs.localFailUnit, {
      jobId: id, runnerSecret: secret, unitId: second.unitId, claimToken: second.claimToken,
      errorCategory: "TIMEOUT", audit: { funding: "api-key" },
    })
    log = await rows(t, "aiAuditLog")
    expect(log).toHaveLength(2)
    expect(log[1]).toMatchObject({
      success: false, errorCode: "TIMEOUT", funding: "api-key", attemptId: second.claimToken,
    })
  })

  test("a translation unit is stored as a page translation row", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    await save(t, id, secret, await claimed(t, id, secret), "Titre")
    const log = await rows(t, "aiAuditLog")
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      kind: "page-translate", profile: "brand-translation", phase: "translation",
      selectedEngine: "codex-cli", success: true,
    })
  })
})

describe("API jobs and local mutations", () => {
  test("an API job never reaches the local mutations", async () => {
    vi.stubEnv("OPENAI_API_KEY", "fake-openai")
    const { t, owner } = await setup({ api: true })
    const apiId = await owner.mutation(api.cms.aiJobs.startPageJob, { input: writeInput(1) })
    const apiJob = (await job(t, apiId))!
    expect(apiJob.localRoute).toBeUndefined()
    expect(apiJob.tuple).toBeDefined()
    expect(apiJob.reservationKey).toBeDefined()
    const s = newSecret()
    expect(await claim(t, apiId, s)).toEqual({ kind: "refused" })
    expect(
      await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: apiId, runnerSecret: s })
    ).toEqual({ keepGoing: false })
  })

  test("the Workpool claim and save never take a local job", async () => {
    const { t, owner } = await setup()
    const { id } = await startLocal(owner)
    const [unit] = await units(t, id)
    expect(
      await t.mutation(internal.cms.aiJobs.claimUnit, { jobId: id, unitId: unit!._id })
    ).toBeNull()
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id, unitId: unit!._id, claimToken: "x", output: "text",
      })
    ).toBe(false)
    expect((await units(t, id))[0]!.state).toBe("waiting")
  })

  test("erasing the owner's jobs removes a local job and its lease check", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const { authId, runner: lease } = (await job(t, id))!
    const checkId = lease!.checkId!
    await t.run((ctx) => erasePageJobsForUser(ctx, authId))
    expect(await job(t, id)).toBeNull()
    expect((await scheduled(t)).find((s) => s._id === checkId)!.state.kind).toBe("canceled")
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
  })
})

describe("a tool that is too old", () => {
  const fail = (
    t: App,
    id: Id<"aiJobs">,
    secret: string,
    c: { unitId: Id<"aiJobUnits">; claimToken: string },
    stopDetail?: "local-tool-outdated"
  ) =>
    t.mutation(api.cms.aiLocalJobs.localFailUnit, {
      jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
      errorCategory: "LOCAL_PROCESS_FAILED", audit,
      ...(stopDetail ? { stopDetail } : {}),
    })

  test("the detail is recorded, the job can resume, the audit row is unchanged, and Resume clears it", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    const c = await claimed(t, id, secret)
    expect(await fail(t, id, secret, c, "local-tool-outdated")).toEqual({ kind: "recorded" })
    expect((await job(t, id))!).toMatchObject({ state: "failed", stopDetail: "local-tool-outdated" })
    expect((await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]).toMatchObject({
      state: "failed", stopDetail: "local-tool-outdated", canResume: true,
    })
    const log = await rows(t, "aiAuditLog")
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ success: false, errorCode: "LOCAL_PROCESS_FAILED" })
    const next = await runner()
    await owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
      jobId: id, kind: "write", runnerSecretHash: next.hash,
    })
    expect((await job(t, id))!.stopDetail).toBeUndefined()
  })

  test("a failure without the detail leaves none", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await fail(t, id, secret, await claimed(t, id, secret))
    expect((await job(t, id))!.stopDetail).toBeUndefined()
  })

  test("only the unit that stops the job writes the detail (two translation units)", async () => {
    for (const order of [
      { first: "local-tool-outdated", second: undefined, expected: "local-tool-outdated" },
      { first: undefined, second: "local-tool-outdated", expected: undefined },
    ] as const) {
      const { t, owner } = await setup({ multilingual: true })
      const { id, secret } = await startLocalTranslation(t, owner)
      const a = await claimed(t, id, secret)
      const b = await claimed(t, id, secret)
      await fail(t, id, secret, a, order.first)
      // The first failure stops the job; the second unit is still in progress.
      expect((await job(t, id))!.state).toBe("canceling")
      await fail(t, id, secret, b, order.second)
      const j = (await job(t, id))!
      expect(j.state).toBe("failed")
      expect(j.stopDetail).toBe(order.expected)
    }
  })

  test("the progress list does not fail and keeps an API job while the AI module is not ready", async () => {
    const { t, owner } = await setup()
    const { id } = await startLocal(owner)
    const apiId = await t.run(async (ctx) => {
      const { _id, _creationTime, localRoute, runner, ...rest } = (await ctx.db.get("aiJobs", id))!
      void _id
      void _creationTime
      void localRoute
      void runner
      return ctx.db.insert("aiJobs", rest)
    })
    const list = await owner.query(api.cms.aiJobs.pageJobProgress, {})
    expect(list.map((row) => row.jobId)).toEqual([apiId, id])
  })
})

describe("a content type switched to one language after Start (ADR-0037 amendment)", () => {
  const switchOffFrench = (t: App) =>
    t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })

  test("a runner claim after the switch stops the job", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    await switchOffFrench(t)
    expect(await claim(owner, id, secret)).toEqual({ kind: "stop" })
    expect((await job(t, id))!.state).toBe("canceled")
  })

  test("local Resume refuses, and the list says the job is not resumable", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    await claimed(t, id, secret)
    vi.setSystemTime(Date.now() + 91_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("failed")
    const row = async () =>
      (await owner.query(api.cms.aiJobs.pageJobProgress, {})).find(
        (entry) => entry.jobId === id
      )!
    expect((await row()).canResume).toBe(true)
    await switchOffFrench(t)
    expect((await row()).canResume).toBe(false)
    const next = await runner()
    await expect(
      owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
        jobId: id,
        kind: "translation",
        runnerSecretHash: next.hash,
      })
    ).rejects.toThrow("CONTENT_TYPE_TRANSLATION_OFF")
    expect((await job(t, id))!.state).toBe("failed")
  })
})

// B17: real multilingual adoption, preview, review and removal.
async function adoptJobLanguages(t: App, owner: Owner, locales = ["en", "fr"]) {
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { enabledLocales: locales })
  })
  const preview = await owner.query(api.cms.multilingual.previewAdoption, {})
  if (!preview.canAdopt) throw new Error(preview.blockerCode)
  const { canAdopt, defaultLocale, enabledLocales, ...tokens } = preview
  void canAdopt; void defaultLocale; void enabledLocales
  await owner.mutation(api.cms.multilingual.adoptMultilingualAuthority, tokens)
}
async function removeJobLanguage(t: App, owner: Owner, locale: string) {
  const { previewId } = await owner.mutation(api.cms.multilingual.startLanguageImpactPreview, { kind: "remove", locale })
  let preview = (await t.run((ctx) => ctx.db.get("siteLanguageImpactPreviews", previewId)))!
  for (let step = 0; preview.phase === "scanning" && step < 100; step++) {
    await t.mutation(internal.cms.multilingual.stepLanguageImpactPreview, { previewId, generation: preview.generation })
    preview = (await t.run((ctx) => ctx.db.get("siteLanguageImpactPreviews", previewId)))!
  }
  expect(preview.phase).toBe("complete")
  for (let ordinal = 0; ordinal < preview.pageCount; ordinal++) {
    const page = await owner.query(api.cms.multilingual.listLanguageImpact, { previewId, ordinal })
    if (page.stale) throw new Error("stale language review")
    await owner.mutation(api.cms.multilingual.recordLanguageImpactReview, { previewId, ordinal, pageDigest: page.digest })
  }
  await owner.mutation(api.cms.multilingual.removeLanguage, { previewId, expectedDigest: preview.digest, expectedCount: preview.count })
}

async function localPageLife(t: App, pageId: Id<"pages">) {
  return (await t.run((ctx) => ctx.db.query("pagePublicationPageStates")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique()))!
}
async function invalidateLocalTarget(t: App, owner: Owner, id: Id<"aiJobs">, trigger: string) {
  const pageId = (await job(t, id))!.pageId
  if (trigger === "removed target language") return removeJobLanguage(t, owner, "fr")
  const expectedLifecycleGeneration = (await localPageLife(t, pageId)).lifecycleGeneration
  if (trigger === "archive") {
    await owner.mutation(api.cms.publication.archivePage, { pageId, expectedLifecycleGeneration })
    return
  }
  await owner.mutation(api.cms.publication.softDeletePage, { pageId, expectedLifecycleGeneration })
  if (!trigger.startsWith("purge")) return
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("pagePublicationRevalidationIntents").collect())
      if (row.pageId === pageId)
        await ctx.db.patch("pagePublicationRevalidationIntents", row._id, { status: "complete", phase: "complete" })
  })
  expect(await owner.mutation(api.cms.publication.purgeTrashedPages, {
    items: [{ pageId, expectedLifecycleGeneration: (await localPageLife(t, pageId)).lifecycleGeneration }],
  })).toEqual([{ pageId, status: "started" }])
  expect(await t.run((ctx) => ctx.db.query("pagePurges").first())).not.toBeNull()
  if (trigger !== "purge complete") return
  await t.mutation(internal.cms.publication.startQueuedPagePurges, {})
  for (let step = 0; step < 100 && await t.run((ctx) => ctx.db.get("pages", pageId)); step++)
    await t.mutation(internal.cms.publication.runPagePurgeStep, {})
  expect(await t.run((ctx) => ctx.db.get("pages", pageId))).toBeNull()
  expect(await t.run((ctx) => ctx.db.query("pagePurges").first())).toBeNull()
}

describe("B17 local page-job target eligibility", () => {
  for (const trigger of ["archive", "trash", "purge marker", "purge complete", "removed target language"] as const) {
    test.each(["queued", "between units", "claimed state", "claimed heartbeat", "stopped Resume"])(`${trigger} stops local work: %s`, async (boundary) => {
      const removed = trigger === "removed target language"
      const { t, owner } = await setup({ multilingual: removed })
      if (removed) await adoptJobLanguages(t, owner)
      const { id, secret } = removed ? await startLocalTranslation(t, owner) : await startLocal(owner, { count: 3 })
      if (boundary !== "queued") {
        const first = await claimed(t, id, secret)
        expect(await save(t, id, secret, first, removed ? "Traduit" : GOOD_TEXT)).toEqual({ kind: "saved" })
      }
      const current = boundary.startsWith("claimed") ? await claimed(t, id, secret) : null
      if (boundary === "stopped Resume") await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
      const saved = (await units(t, id)).filter((u) => u.state === "saved").map((u) => ({ id: u._id, output: u.output }))
      const auditBefore = await rows(t, "aiAuditLog")
      const lease = (await job(t, id))!.runner!
      await invalidateLocalTarget(t, owner, id, trigger)
      const runnerArgs = { jobId: id, runnerSecret: secret }
      if (current) {
        const beforeQuery = await job(t, id), beforeScheduled = await scheduled(t)
        expect(await t.query(api.cms.aiLocalJobs.localJobState, runnerArgs)).toEqual({ keepGoing: false })
        expect(await job(t, id)).toEqual(beforeQuery)
        expect(await scheduled(t)).toEqual(beforeScheduled)
        if (boundary === "claimed heartbeat") {
          expect(await t.mutation(api.cms.aiLocalJobs.localHeartbeat, runnerArgs)).toEqual({ keepGoing: false })
          expect((await job(t, id))!.state).toBe("canceling")
          expect((await job(t, id))!.runner).toEqual(lease)
          expect(await t.run((ctx) => ctx.db.system.get("_scheduled_functions", lease.checkId!))).toMatchObject({ state: { kind: "pending" } })
        }
        // State-query refusal drains through release -> advance as well.
        await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, { ...runnerArgs, unitId: current.unitId, claimToken: current.claimToken })
      } else if (boundary !== "stopped Resume") {
        expect(await claim(t, id, secret)).toEqual({ kind: "stop" })
      }
      expect((await job(t, id))!.state).toBe("canceled")
      expect((await job(t, id))!.runner!.secretHash).toBe(lease.secretHash)
      expect((await job(t, id))!.runner!.checkId).toBeUndefined()
      expect((await units(t, id)).filter((u) => u.state === "saved").map((u) => ({ id: u._id, output: u.output }))).toEqual(saved)
      expect(await rows(t, "aiAuditLog")).toEqual(auditBefore)
      const stopped = await job(t, id), stoppedUnits = await units(t, id), stoppedScheduled = await scheduled(t)
      const renewed = await runner()
      expect((await owner.query(api.cms.aiJobs.pageJobProgress, {})).find((row) => row.jobId === id)!.canResume).toBe(false)
      await expect(owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
        jobId: id, kind: removed ? "translation" : "write", runnerSecretHash: renewed.hash,
      })).rejects.toThrow(removed ? "LOCALE_NOT_ENABLED" : "AI_JOB_SOURCE_UNAVAILABLE")
      expect(await job(t, id)).toEqual(stopped)
      expect(await units(t, id)).toEqual(stoppedUnits)
      expect(await scheduled(t)).toEqual(stoppedScheduled)
      expect(await rows(t, "aiSpendingAttempts")).toEqual([])
      expect(await rows(t, "aiSpendingJobReservations")).toEqual([])
      expect(await rows(t, "aiSpendingMonths")).toEqual([])
      expect(fake.generate).not.toHaveBeenCalled()
    })
  }
  test("invalid language authority throws rather than becoming a normal target stop", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: [] })
    })
    await expect(claim(t, id, secret)).rejects.toThrow("SITE_LANGUAGE_AUTHORITY_INVALID")
    await expect(t.query(api.cms.aiLocalJobs.localJobState, { jobId: id, runnerSecret: secret })).rejects.toThrow("SITE_LANGUAGE_AUTHORITY_INVALID")
    await expect(t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })).rejects.toThrow("SITE_LANGUAGE_AUTHORITY_INVALID")
    expect((await job(t, id))!.state).toBe("running")
  })
})

test("frozen local Resume route read is owner/kind guarded and leaves the lease untouched", async () => {
  const { t, owner } = await setup()
  const { id } = await startLocal(owner)
  const before = await job(t, id)
  await expect(owner.query(api.cms.aiLocalJobs.localPageJobRoute, { jobId: id, kind: "write" })).resolves.toEqual({ ...ROUTE, outputContract: "page-creator" })
  await expect(owner.query(api.cms.aiLocalJobs.localPageJobRoute, { jobId: id, kind: "translation" })).rejects.toThrow("AI_JOB_NOT_RESUMABLE")
  await expect(t.query(api.cms.aiLocalJobs.localPageJobRoute, { jobId: id, kind: "write" })).rejects.toThrow()
  expect(await job(t, id)).toEqual(before)
})

describe("Page creator P2 local repair", () => {
  test.each(["", "[primary.text] [/primary.text]"])("repairs %j through localSaveUnit once, then saves the remaining gaps", async (text) => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    const first = await claimed(t, id, secret)
    expect(first.instructions).toMatch(/^You are the Page creator/)
    expect(await save(t, id, secret, first, text)).toEqual({ kind: "saved" })
    const waiting = (await units(t, id))[0]!
    expect(waiting.state).toBe("waiting")
    expect(waiting.claimToken).toBeUndefined()
    expect(waiting.repair?.attempt).toBe(1)
    expect(await save(t, id, secret, first, GOOD_TEXT)).toEqual({ kind: "refused" })
    const second = await claimed(t, id, secret)
    expect(second.claimToken).not.toBe(first.claimToken)
    expect(second.prompt).toContain("primary.text")
    await save(t, id, secret, second, text)
    expect((await units(t, id))[0]).toMatchObject({ state: "saved", repair: { attempt: 1 } })
    expect((await units(t, id))[0]!.repair!.gaps.length).toBeGreaterThan(0)
    expect((await job(t, id))!.state).toBe("done")
    expect(await claim(t, id, secret)).not.toMatchObject({ kind: "unit" })
    expect(await rows(t, "aiAuditLog")).toHaveLength(2)
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("2026-12-14: repair completes and AI Accept saves unresolved links for later publication", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    await save(t, id, secret, await claimed(t, id, secret), "Missing tags")
    await save(t, id, secret, await claimed(t, id, secret))
    expect((await units(t, id))[0]!.repair).toEqual({ attempt: 1, gaps: [] })
    expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).toMatchObject({ saved: 1 })
  })

  test("local Start refuses an active block type the Page creator cannot complete (fix5 A4)", async () => {
    const { t, owner } = await setup()
    const { installedBlockDefs } = await import("./lib/blocks")
    const { group, link, richText } = await import("./lib/blocks/primitives")
    const previous = installedBlockDefs[fixtureProseType]
    Reflect.set(installedBlockDefs, fixtureProseType, { ...previous, primary: group({ body: richText({ contract: "inline" }), destination: link() }) })
    const r = await runner()
    try {
      await expect(owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, { input: { ...writeInput(1), rows: [{ blockType: fixtureProseType, purpose: "Body" }] }, localRoute: ROUTE, runnerSecretHash: r.hash })).rejects.toThrow("AI_JOB_INPUT_INVALID")
    } finally {
      Reflect.set(installedBlockDefs, fixtureProseType, previous)
    }
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
  })

  // fix5 item 3: only Page creator jobs may save empty text (it becomes a named repair).
  test.each([false, true])("empty local text, mark=%s: an old unmarked write job fails the unit; a Page creator job repairs", async (marked) => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    const c = await claimed(t, id, secret)
    if (!marked) await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    const result = await save(t, id, secret, c, "  ")
    const row = (await units(t, id))[0]!
    if (marked) {
      expect(result).toEqual({ kind: "saved" })
      expect(row).toMatchObject({ state: "waiting", repair: { attempt: 1 } })
    } else {
      expect(result).toEqual({ kind: "unit-failed" })
      expect(row.state).toBe("failed")
      expect(await rows(t, "aiAuditLog")).toEqual([expect.objectContaining({ success: false, errorCode: "INVALID_OUTPUT" })])
    }
  })
  test("unsupported local type is refused before a page or job is written", async () => {
    const { t, owner } = await setup()
    const r = await runner()
    // A type without AI page creation; Page stands in for it here.
    const capabilities = contentTypeDefs.page.capabilities as { aiPageCreation: boolean }
    capabilities.aiPageCreation = false
    try {
      await expect(owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, { input: { ...writeInput(1), pageType: "page" }, localRoute: ROUTE, runnerSecretHash: r.hash })).rejects.toMatchObject({ data: { code: "AI_PAGE_TYPE_UNSUPPORTED", pageType: "page" } })
    } finally {
      capabilities.aiPageCreation = true
    }
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
  })
  // M-G5: the local Start shares the API Start's language refusal.
  test("Start in a language that is not enabled is refused before a page or job is written", async () => {
    const { t, owner } = await setup()
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
    })
    const r = await runner()
    await expect(owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, { input: { ...writeInput(1), locale: "fr" }, localRoute: ROUTE, runnerSecretHash: r.hash })).rejects.toMatchObject({ data: "LOCALE_NOT_ENABLED" })
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("aiJobUnits").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
  })
})


describe("output contract compatibility through local Resume", () => {
  test.each(["route", "resume", "claim"] as const)("unmarked paused write refuses local %s without changes and remains dismissible", async (path) => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    const beforeJob = await job(t, id)
    const beforeUnits = await units(t, id)
    const beforeScheduled = await scheduled(t)
    if (path === "route")
      await expect(owner.query(api.cms.aiLocalJobs.localPageJobRoute, { jobId: id, kind: "write" })).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    else if (path === "resume")
      await expect(owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: id, kind: "write", runnerSecretHash: (await runner()).hash })).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    else expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
    expect(await job(t, id)).toEqual(beforeJob)
    expect(await units(t, id)).toEqual(beforeUnits)
    expect(await scheduled(t)).toEqual(beforeScheduled)
    for (const table of ["aiAuditLog", "aiSpendingAttempts", "aiSpendingJobReservations", "aiSpendingMonths"] as const)
      expect(await rows(t, table)).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
    await expect(owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })).resolves.toEqual({ pageMovedToTrash: true })
    expect((await job(t, id))!.reviewedAt).toBeDefined()
  })

  test("unmarked running write refuses the next local claim and pre-launch checks without changes", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    const beforeJob = await job(t, id)
    const beforeUnits = await units(t, id)
    const beforeScheduled = await scheduled(t)
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
    expect(await t.query(api.cms.aiLocalJobs.localJobState, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
    expect(await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
    expect(await job(t, id)).toEqual(beforeJob)
    expect(await units(t, id)).toEqual(beforeUnits)
    expect(await scheduled(t)).toEqual(beforeScheduled)
    expect(await rows(t, "aiAuditLog")).toEqual([])
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("marked local Resume keeps its profile and repairs old output", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1 })
    expect((await job(t, id))!.outputContract).toBe("page-creator")
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    const next = await runner()
    await owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: id, kind: "write", runnerSecretHash: next.hash })
    expect((await job(t, id))!.outputContract).toBe("page-creator")
    const c = await claimed(t, id, next.secret)
    expect(c.profile).toBe("page-creation")
    expect(c.prompt).toContain("[primary.text]")
    expect(await claim(t, id, secret)).toEqual({ kind: "refused" })
    const result = await save(t, id, next.secret, c, "[description]Old output[/description]\n[buttons]\n- Read more\n[/buttons]")
    expect(result).toEqual({ kind: "saved" })
    expect((await units(t, id))[0]!).toMatchObject({ state: "waiting", repair: { attempt: 1 } })
  })

  test.each([false, true].flatMap((marked) => ["accept", "dismiss"].map((action) => ({ marked, action }))))("2026-11-28: marked draft with incomplete CTA $action, mark=$marked", async ({ marked, action }) => {
    const { assemblePageCreatorBlock } = await import("./lib/agents/contentWriterContract")
    // Seed legacy output without using today's stricter complete-output assembler.
    const oldOutput = asFixtureOffer(assemblePageCreatorBlock(fixtureOfferType, "[primary.text]Old copy[/primary.text]").block)
    const { t, owner } = await setup()
    const { id } = await startLocal(owner, { count: 1 })
    // Seed a pre-upgrade saved row: the current parser already refuses old tags.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("aiJobUnits").withIndex("by_jobId_and_index", (q) => q.eq("jobId", id)).unique())!
      await ctx.db.patch("aiJobs", id, { outputContract: marked ? "page-creator" : undefined, state: "done" })
      await ctx.db.patch("aiJobUnits", row._id, {
        state: "saved",
        output: fixtureAsBlock({ ...oldOutput, items: [{ label: "Read more", link: { type: "none" as const }, withIcon: false, enabled: true }] }),
      })
    })
    const before = await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })
    const beforeJob = await job(t, id)
    const beforeUnits = await units(t, id)
    if (action === "dismiss") {
      await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
      expect((await job(t, id))!.reviewedAt).toBeDefined()
      expect(await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })).toBeNull()
    } else if (marked) {
      // 2026-11-28 and 2026-12-06: AI acceptance saves a draft with unresolved links.
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).resolves.toMatchObject({ saved: 1 })
      const pageId = (await job(t, id))!.pageId
      const checklist = await owner.query(api.cms.pages.getPrePublishChecklist, { pageId, locale: "en" })
      expect(checklist.blockers).toContainEqual(expect.objectContaining({ code: "missing_required_block_field" }))
    } else {
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).rejects.toMatchObject({
        data: "AI_JOB_NOT_REVIEWABLE",
      })
      expect(await job(t, id)).toEqual(beforeJob)
      expect(await units(t, id)).toEqual(beforeUnits)
      expect(await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })).toEqual(before)
    }
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(await rows(t, "aiSpendingJobReservations")).toEqual([])
  })
})


describe("R3 local overflow admission class guard", () => {
  test.each((["en", "fr"] as const).flatMap((locale) => [false, true].map((repaired) => ({ locale, repaired }))))("$locale repaired=$repaired", async ({ locale, repaired }) => {
    const { t, owner } = await setup({ form: true })
    const r = await runner()
    const id = await owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
      input: { ...writeInput(1), locale, rows: [{ blockType: "fixture-cards", purpose: "Details" }] },
      localRoute: ROUTE, runnerSecretHash: r.hash,
    })
    // 2026-12-06: all content fields need copy, and lists need at least one row.
    const raw = (count: number) => ["[primary.heading]Détails[/primary.heading]",
      "[primary.intro]Introduction[/primary.intro]",
      `[items[].icon]${JSON.stringify(Array.from({ length: count }, () => "Zap"))}[/items[].icon]`,
      `[items[].title]${JSON.stringify(Array.from({ length: count }, (_, i) => `Fonction ${i}`))}[/items[].title]`,
      `[items[].body]${JSON.stringify(Array.from({ length: count }, () => "Description"))}[/items[].body]`,
    ].join("\n")
    const j = (await job(t, id))!
    const before = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    const first = await claimed(t, id, r.secret)
    expect(first.prompt).toContain("items: 1–6 rows (maximum 6)")
    await save(t, id, r.secret, first, raw(7))
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting", repair: { attempt: 1, gaps: expect.arrayContaining([{ code: "list_overflow", field: "items" }]) } })
    const second = await claimed(t, id, r.secret)
    expect(second.prompt).toContain("Missing or invalid fields: items")
    await save(t, id, r.secret, second, raw(repaired ? 2 : 7))
    const saved = (await units(t, id))[0]!
    expect(saved.state).toBe("saved")
    expect((await job(t, id))!.state).toBe("done")
    expect(await claim(t, id, r.secret)).not.toMatchObject({ kind: "unit" })
    expect(await rows(t, "aiAuditLog")).toHaveLength(2)
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(await rows(t, "aiSpendingJobReservations")).toEqual([])
    if (repaired) {
      expect(saved.repair).toEqual({ attempt: 1, gaps: [] })
      expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).toMatchObject({ saved: 1 })
    } else {
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).rejects.toMatchObject({ data: { code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps: expect.arrayContaining([expect.objectContaining({ code: "list_overflow", path: "items", field: `content.${locale}.blocks.fixture-cards.items` })]) } })
      expect(await owner.query(api.cms.pages.getForEdit, { id: j.pageId })).toEqual(before)
      expect((await job(t, id))!.reviewedAt).toBeUndefined()
      expect(await units(t, id)).toEqual([saved])
    }
  })
})


test("a running local job stops at its quick check when AI switches off", async () => {
  const { t, owner } = await setup()
  const { id, secret } = await startLocal(owner)
  await claimed(t, id, secret)
  const before = await units(t, id)
  const changes = [{ moduleId: "ai", enabled: false }]
  const preview = await owner.query(api.cms.modules.preview, { changes })
  await owner.mutation(api.cms.modules.commit, { expectedConfigurationVersion: preview.configurationVersion, changes })
  // Changed by fix round 2: the commit itself now withdraws the claim of every
  // unit in progress and ends the job, so the claimed unit waits again at once
  // (it used to stay claimed until the runner's next poll). Nothing else moves.
  expect(await units(t, id)).toEqual(before.map((unit) => {
    if (unit.state !== "inProgress") return unit
    const { claimToken, ...withdrawn } = unit
    void claimToken
    return { ...withdrawn, state: "waiting" as const }
  }))
  expect((await job(t, id))!.state).toBe("canceled")
  expect(await t.query(api.cms.aiLocalJobs.localJobState, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
  expect(await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
  expect((await job(t, id))!.stopReason ?? (await job(t, id))!.state).toBe("canceled")
  const stopped = await units(t, id)
  await owner.mutation(api.cms.modules.commit, { expectedConfigurationVersion: preview.configurationVersion + 1, changes: [{ moduleId: "ai", enabled: true }] })
  expect(await units(t, id)).toEqual(stopped)
  expect((await job(t, id))!.stopReason ?? (await job(t, id))!.state).toBe("canceled")
})

describe("module stop after the runner's read-only poll", () => {
  // Changed by fix round 2: the module commit now ends AI jobs itself (see the
  // next describe). These tests keep covering the poll-based fallbacks (the
  // release and the lease check), which still stop a job when a module becomes
  // unavailable without that commit, so they write the module state directly.
  // Every assertion below is unchanged, including "units unchanged".
  async function toggleAi(t: App, id: Id<"aiJobs">, enabled: boolean) {
    const before = await units(t, id)
    const row = (await t.run((ctx) => ctx.db.query("cmsModuleState").first()))!
    const others = row.enabledModules.map((entry) => entry.moduleId).filter((moduleId) => moduleId !== "ai")
    await setModules(t, enabled ? ["ai", ...others] : others)
    expect(await units(t, id)).toEqual(before)
  }

  test("release cancels at once, retains saved units and survives AI on and the lease check", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3, route: CODEX_ROUTE })
    await save(t, id, secret, await claimed(t, id, secret))
    const saved = (await units(t, id))[0]!
    const current = await claimed(t, id, secret)
    const lease = (await job(t, id))!.runner!
    await toggleAi(t, id, false)
    expect(await t.query(api.cms.aiLocalJobs.localJobState, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
    expect(await t.mutation(api.cms.aiLocalJobs.localReleaseUnit, {
      jobId: id, runnerSecret: secret, unitId: current.unitId, claimToken: current.claimToken,
    })).toEqual({ kind: "released" })
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await job(t, id))!.stopDetail).toBeUndefined()
    const stopped = await units(t, id)
    expect(stopped[0]).toEqual(saved)
    expect(stopped[1]).toMatchObject({ state: "waiting" })
    await toggleAi(t, id, true)
    const canceled = await job(t, id)
    vi.setSystemTime(lease.leaseExpiresAt + 1)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect(await job(t, id)).toEqual(canceled)
    expect(await units(t, id)).toEqual(stopped)
  })

  test("an unreleased claim ends canceled at the lease check while AI is off", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3, route: CODEX_ROUTE })
    await save(t, id, secret, await claimed(t, id, secret))
    const saved = (await units(t, id))[0]!
    await claimed(t, id, secret)
    const lease = (await job(t, id))!.runner!
    await toggleAi(t, id, false)
    vi.setSystemTime(lease.leaseExpiresAt)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await job(t, id))!.stopDetail).toBeUndefined()
    const stopped = await units(t, id)
    expect(stopped[0]).toEqual(saved)
    expect(stopped[1]).toMatchObject({ state: "waiting" })
    await toggleAi(t, id, true)
    const canceled = await job(t, id)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect(await job(t, id)).toEqual(canceled)
    expect(await units(t, id)).toEqual(stopped)
  })

  test("two claimed units drain to one canceled end state after both releases", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    const first = await claimed(t, id, secret)
    const second = await claimed(t, id, secret)
    const before = await units(t, id)
    const lease = (await job(t, id))!.runner!
    await toggleAi(t, id, false)
    const release = (c: typeof first) => t.mutation(api.cms.aiLocalJobs.localReleaseUnit, {
      jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken,
    })
    expect(await release(first)).toEqual({ kind: "released" })
    expect(await job(t, id)).toMatchObject({ state: "canceling", stopReason: "canceled" })
    expect(await release(second)).toEqual({ kind: "released" })
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await job(t, id))!.runner!.checkId).toBeUndefined()
    expect((await job(t, id))!.stopDetail).toBeUndefined()
    const stopped = await units(t, id)
    expect(stopped).toEqual(before.map((unit) => {
      const released = { ...unit, state: "waiting" }
      delete released.claimToken
      return released
    }))
    await toggleAi(t, id, true)
    const canceled = await job(t, id)
    vi.setSystemTime(lease.leaseExpiresAt + 1)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect(await job(t, id)).toEqual(canceled)
    expect(await units(t, id)).toEqual(stopped)
  })

  test("AI on with a silent runner still fails with local-app-stopped and keeps saved units", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3, route: CODEX_ROUTE })
    await save(t, id, secret, await claimed(t, id, secret))
    const saved = (await units(t, id))[0]!
    await claimed(t, id, secret)
    const lease = (await job(t, id))!.runner!
    vi.setSystemTime(lease.leaseExpiresAt)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect(await job(t, id)).toMatchObject({ state: "failed", stopDetail: "local-app-stopped" })
    expect((await units(t, id))[0]).toEqual(saved)
    expect((await units(t, id))[1]).toMatchObject({ state: "waiting" })
  })
})

// Fix round 2 (module switch-off): the commit that switches AI off ends an
// active local job in the same transaction. No later poll is needed.
describe("switching AI off in the module commit ends local jobs at once", () => {
  const toggleAi = async (owner: Owner, enabled: boolean) => {
    const changes = [{ moduleId: "ai", enabled }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  }
  const quickOffOn = async (owner: Owner) => {
    await toggleAi(owner, false)
    vi.setSystemTime(Date.now() + 1000)
    await toggleAi(owner, true)
  }
  const release = (t: App, id: Id<"aiJobs">, secret: string, c: { unitId: Id<"aiJobUnits">; claimToken: string }) =>
    t.mutation(api.cms.aiLocalJobs.localReleaseUnit, { jobId: id, runnerSecret: secret, unitId: c.unitId, claimToken: c.claimToken })

  test.each(["off", "off then on"] as const)(
    "AI %s: a late save is refused, the job is canceled at once and saved units stay",
    async (how) => {
      const { t, owner } = await setup()
      const { id, secret } = await startLocal(owner, { count: 3, route: CODEX_ROUTE })
      await save(t, id, secret, await claimed(t, id, secret))
      const saved = (await units(t, id))[0]!
      const last = await claimed(t, id, secret)
      const lease = (await job(t, id))!.runner!
      const auditRows = (await rows(t, "aiAuditLog")).length
      if (how === "off") await toggleAi(owner, false)
      else await quickOffOn(owner)
      expect(await job(t, id)).toMatchObject({ state: "canceled" })
      expect((await job(t, id))!.stopDetail).toBeUndefined()
      expect((await job(t, id))!.runner!.checkId).toBeUndefined()
      expect(await save(t, id, secret, last)).toEqual({ kind: "refused" })
      expect(await release(t, id, secret, last)).toEqual({ kind: "refused" })
      const stopped = await units(t, id)
      expect(stopped[0]).toEqual(saved)
      expect(stopped[1]).toMatchObject({ state: "waiting" })
      expect(stopped[1]!.output).toBeUndefined()
      expect(stopped[1]!.claimToken).toBeUndefined()
      expect((await rows(t, "aiAuditLog")).length).toBe(auditRows)
      expect(await t.mutation(api.cms.aiLocalJobs.localHeartbeat, { jobId: id, runnerSecret: secret })).toEqual({ keepGoing: false })
      const canceled = await job(t, id)
      vi.setSystemTime(lease.leaseExpiresAt + 1)
      await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
      expect(await job(t, id)).toEqual(canceled)
      expect(await units(t, id)).toEqual(stopped)
    }
  )

  test("a translation job with two claims in flight ends canceled at once", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const { id, secret } = await startLocalTranslation(t, owner)
    const first = await claimed(t, id, secret)
    const second = await claimed(t, id, secret)
    await quickOffOn(owner)
    expect((await job(t, id))!.state).toBe("canceled")
    expect(await save(t, id, secret, first, "Texte")).toEqual({ kind: "refused" })
    expect(await save(t, id, secret, second, "Texte")).toEqual({ kind: "refused" })
    expect((await units(t, id)).every((unit) => unit.state === "waiting" && unit.output === undefined)).toBe(true)
  })

  test("the last save commits just before the switch-off: the result stays for review", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 1, route: CODEX_ROUTE })
    expect(await save(t, id, secret, await claimed(t, id, secret))).toEqual({ kind: "saved" })
    expect((await job(t, id))!.state).toBe("done")
    const done = await job(t, id)
    const savedUnits = await units(t, id)
    await toggleAi(owner, false)
    expect(await job(t, id)).toEqual(done)
    expect(await units(t, id)).toEqual(savedUnits)
  })

  test("two accounts with one active job each: both end canceled in the one commit", async () => {
    const { t, owner } = await setup()
    const { id } = await startLocal(owner, { count: 2, route: CODEX_ROUTE })
    const second = await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get("aiJobs", id))!
      void _id; void _creationTime
      const copy = await ctx.db.insert("aiJobs", {
        ...fields,
        authId: "second-owner",
        runner: { ...fields.runner!, checkId: undefined },
      })
      for (const unit of await ctx.db.query("aiJobUnits").withIndex("by_jobId_and_index", (q) => q.eq("jobId", id)).collect()) {
        const { _id: unitId, _creationTime: created, ...unitFields } = unit
        void unitId; void created
        await ctx.db.insert("aiJobUnits", { ...unitFields, jobId: copy, authId: "second-owner", state: "inProgress", claimToken: "other-claim" })
      }
      return copy
    })
    await toggleAi(owner, false)
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await job(t, second))!.state).toBe("canceled")
    expect((await units(t, second)).every((unit) => unit.state === "waiting" && unit.claimToken === undefined)).toBe(true)
  })

  test.each(["en", "fr"] as const)("owner-only labels stay blank through the resume of a job with a Forms section and completion in %s", async (locale) => {
    const { fullSentinelOutput } = await import("./lib/agents/contentWriterContract")
    const { installedBlockValidator } = await import("./lib/blocks")
    const { validate } = await import("convex-helpers/validators")
    const { t, owner } = await setup({ form: true, multilingual: true })
    const initial = await runner()
    const id = await owner.mutation(api.cms.aiLocalJobs.startLocalPageJob, {
      input: { ...writeInput(), locale, rows: [
        { blockType: fixtureOfferType, purpose: "Introduction" },
        { blockType: fixtureFormType, purpose: "Contact" },
      ] },
      localRoute: CODEX_ROUTE, runnerSecretHash: initial.hash,
    })
    const offer = await claimed(t, id, initial.secret)
    expect(offer.blockType).toBe(fixtureOfferType)
    expect(offer.instructions).not.toMatch(/\[(?:items\[\]\.label|primary\.linkLabel)\]/)
    expect(await claim(t, id, initial.secret)).toEqual({ kind: "wait" })
    expect(await save(t, id, initial.secret, offer, fullSentinelOutput(fixtureOfferType))).toEqual({ kind: "saved" })
    const savedOffer = (await units(t, id))[0]!.output
    await claimed(t, id, initial.secret)
    await quickOffOn(owner)
    expect((await job(t, id))!.state).toBe("canceled")
    const again = await runner()
    await owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: id, kind: "write", runnerSecretHash: again.hash })
    expect((await units(t, id))[0]).toMatchObject({ state: "saved", reused: true, output: savedOffer })
    const contact = await claimed(t, id, again.secret)
    expect(contact.blockType).toBe(fixtureFormType)
    expect(contact.instructions).not.toContain("[primary.actionLabel]")
    expect(await save(t, id, again.secret, contact, fullSentinelOutput(fixtureFormType))).toEqual({ kind: "saved" })
    expect((await job(t, id))!.state).toBe("done")
    const outputs = (await units(t, id)).map(unit => unit.output)
    for (const output of outputs) expect(validate(installedBlockValidator, output)).toBe(true)
    expect(outputs[0]).toMatchObject({ type: fixtureOfferType, items: [], primary: { linkLabel: "" } })
    expect(outputs[1]).toMatchObject({ type: fixtureFormType, primary: { actionLabel: "" } })
    expect(await rows(t, "aiSpendingAttempts")).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("Resume works after AI is on again and the saved units are reused", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner, { count: 3, route: CODEX_ROUTE })
    await save(t, id, secret, await claimed(t, id, secret))
    await claimed(t, id, secret)
    await quickOffOn(owner)
    expect((await job(t, id))!.state).toBe("canceled")
    const again = await runner()
    await owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, { jobId: id, kind: "write", runnerSecretHash: again.hash })
    expect((await job(t, id))!.state).toBe("running")
    expect((await units(t, id)).map((unit) => unit.state)).toEqual(["saved", "waiting", "waiting"])
    expect((await claim(t, id, again.secret)).kind).toBe("unit")
  })
})

// Round B repair 1, finding 5: a stopped local job stayed resumable after its
// block type got a third list level, and the next prompt was still issued.
describe("a block type edited deeper than the writer's list levels", () => {
  const deepen = async <T>(run: () => Promise<T>): Promise<T> => {
    const blocks = await import("@/convex/lib/blocks")
    const previous = [blocks.installedBlockDefs[fixtureOfferType], blocks.blockDefs[fixtureOfferType]] as const
    const { group, list, text } = blocks
    const deep = group({ title: text(), sections: list(group({ title: text(), groups: list(group({ title: text(),
      links: list(group({ label: text() }), { min: 1, max: 8 }) }), { min: 1, max: 4 }) }), { min: 1, max: 4 }) })
    Reflect.set(blocks.installedBlockDefs, fixtureOfferType, { ...previous[0], primary: deep })
    Reflect.set(blocks.blockDefs, fixtureOfferType, { ...previous[1], primary: deep })
    try { return await run() } finally {
      Reflect.set(blocks.installedBlockDefs, fixtureOfferType, previous[0])
      Reflect.set(blocks.blockDefs, fixtureOfferType, previous[1])
    }
  }

  test("is not offered for Resume, and Resume refuses before any unit reset", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await claimed(t, id, secret)
    vi.setSystemTime(Date.now() + 91_000)
    await t.mutation(internal.cms.aiLocalJobs.checkLocalRunner, { jobId: id })
    expect((await job(t, id))!.state).toBe("failed")
    const row = async () =>
      (await owner.query(api.cms.aiJobs.pageJobProgress, {})).find((entry) => entry.jobId === id)!
    expect((await row()).canResume).toBe(true)
    const unitStates = () => t.run(async (ctx) => (await ctx.db.query("aiJobUnits").collect())
      .filter((unit) => unit.jobId === id).map((unit) => unit.state))
    const before = await unitStates()
    await deepen(async () => {
      expect((await row()).canResume).toBe(false)
      const next = await runner()
      await expect(owner.mutation(api.cms.aiLocalJobs.resumeLocalPageJob, {
        jobId: id, kind: "write", runnerSecretHash: next.hash,
      })).rejects.toThrow("AI_JOB_INPUT_INVALID")
    })
    expect((await job(t, id))!.state).toBe("failed")
    expect(await unitStates()).toEqual(before)
  })

  test("a running job issues no further prompt and stops", async () => {
    const { t, owner } = await setup()
    const { id, secret } = await startLocal(owner)
    await deepen(async () => {
      expect(await claim(owner, id, secret)).toEqual({ kind: "stop" })
    })
    expect(["canceling", "failed"]).toContain((await job(t, id))!.state)
  })
})
