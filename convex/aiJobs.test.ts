import { currentContent } from "./lib/blocks/current"
import { archiveBlockTypes } from "@/test-utils/archived-blocks"
import { ALL_FIXTURE_BLOCK_DEFS, asFixtureCards, asFixtureHero, asFixtureOffer, fixtureAsBlock, fixtureCardsType, fixtureCardsDef, fixtureFormType, fixtureHeroType, fixtureOfferType, fixtureProseType } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal(), { definitions: fixtures.ALL_FIXTURE_BLOCK_DEFS, hero: true })
})
// @vitest-environment node
/// <reference types="vite/client" />
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { ConvexError, type Value } from "convex/values"
import { convexTest, seedCommunityOwner } from "../convexTestWithExplicitAdmin"
import { buildPMDocForContract } from "./lib/richtext/build"
import schema, { aiJobRepairValidator } from "./schema"
import { currentMonth } from "./cms/ai"
import { jobReviewableNow } from "./lib/ai/pageJobReview"
import { api, internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { executeGeneration } from "../lib/ai/execute-generation"
import { resolveRuntimeSelection, resolveRuntimeTuple } from "./lib/aiConfig"
import type {
  ApiGenerationAdapter,
  GenerationRequest,
} from "../lib/ai/execution-contract"
import {
  runtimeProviderAvailability,
  type RuntimeGenerationOptions,
} from "./lib/ai"
import type {
  GenerationAccounting,
  AttemptAdmissionRequest,
} from "../lib/ai/accounting-contract"
import { hashOwnerClaim } from "./lib/ownerClaim"
import { taskProfileTuple } from "../lib/ai/task-profiles"
import { estimateMicros, quote } from "../lib/ai/price-quote"
import { BUNDLED_MODEL_CATALOG } from "../lib/ai/model-catalog"
import { translatePageContent } from "./lib/agents/translationWorkflow"
import workpoolTest from "@convex-dev/workpool/test"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import type { WorkId } from "@convex-dev/workpool"
import { installedBlockDefs, installedBlockValidator, type Primitive, type InstalledBlock } from "./lib/blocks"
import { validate as validateValue } from "convex-helpers/validators"
import { contentTypeDefs } from "./lib/contentTypes"
import { writeBlockFields } from "./lib/richtext/write"
import { readPageHeading } from "./lib/contentTypes/pageHeading"

const fake = vi.hoisted(() => ({
  beforeAdmission: vi.fn(),
  openai: true,
  openrouter: false,
  enforceCap: false,
  text: "",
  generate: vi.fn<ApiGenerationAdapter["generate"]>(),
}))
// Retain parked enforcement tests through the pure helper's explicit test input.
vi.mock("../lib/ai/price-quote", async (original) => {
  const actual = await original<typeof import("../lib/ai/price-quote")>()
  return {
    ...actual,
    effectiveMonthlyCapMicros: (stored: number | undefined) =>
      actual.effectiveMonthlyCapMicros(stored, fake.enforceCap),
  }
})
vi.mock("./lib/ai", async (original) => {
  const actual = await original<typeof import("./lib/ai")>()
  return {
    ...actual,
    createRuntimeAccounting: (...args: Parameters<typeof actual.createRuntimeAccounting>) => {
      const accounting = actual.createRuntimeAccounting(...args)
      const admit = accounting.admit
      accounting.admit = async (request) => {
        await fake.beforeAdmission(request)
        return admit(request)
      }
      return accounting
    },
    runtimeProviderAvailability: () => ({
      openai: fake.openai,
      openrouter: fake.openrouter,
      anthropic: false,
    }),
    generateRuntimeText: async (
      legacyModelId: string | undefined,
      options: RuntimeGenerationOptions,
      accounting: GenerationAccounting
    ) => {
      const selection = resolveRuntimeSelection(
        options.selectedProvider,
        runtimeProviderAvailability()
      )
      const tuple = options.assistant
        ? actual.resolveAssistantRuntimeTuple(options.assistant, {
            ...options,
            legacyModelId,
          })
        : resolveRuntimeTuple({
            selection,
            profile: options.profile,
            legacyModelId,
            providerDefaults: options.providerDefaults,
            taskDefaults: options.taskDefaults,
            modelOverrides: options.modelOverrides,
            catalog: options.catalog,
          }).tuple
      const request = {
        target: { lane: "runtime", provider: tuple.provider },
        tuple,
        profile: options.profile,
        phase: options.phase,
        instructions:
          options.instructions === undefined
            ? undefined
            : (
                await import("../lib/ai/task-profiles")
              ).assistantInstructionsForProfile(
                options.profile,
                options.assistant?.instructions,
                options.instructions
              ),
        system:
          options.system === undefined
            ? undefined
            : (
                await import("../lib/ai/task-profiles")
              ).assistantInstructionsForProfile(
                options.profile,
                options.assistant?.instructions,
                options.system
              ),
        input:
          options.prompt !== undefined
            ? { prompt: options.prompt }
            : { messages: options.messages! },
        requirements: { inputModalities: ["text"], structuredOutput: false },
        output: { kind: "text" },
        ...(tuple.mode === "catalog"
          ? { catalogEntry: options.catalog.get(tuple.provider, tuple.model) }
          : {}),
      } as GenerationRequest<string>
      return executeGeneration(
        request,
        { provider: tuple.provider, generate: fake.generate },
        accounting
      )
    },
  }
})
import { OPENROUTER_API_CATALOG } from "../lib/ai/capabilities/openrouter-api"
import { BUNDLED_CATALOG_ENTRIES } from "../lib/ai/model-catalog"
import { beginProviderCheck, finishProviderCheck, runtimeProviderKey } from "./lib/providerConnection"
/** A configured fixture records the owner's choices; a checked key alone is insufficient. */
const savedFixtureAssistants = (provider: "openai" | "anthropic" | "openrouter") => ({
  pageCreator: { tuple: taskProfileTuple(provider, "page-creation") },
  translation: { tuple: taskProfileTuple(provider, "mechanical-translation") },
  help: { tuple: taskProfileTuple(provider, "grounded-help") },
})

const modules = import.meta.glob("./**/*.ts")

/** A normally configured fixture: a checked key and its successful live list.
 * This is opt-in setup, never a substitute for unchecked/refused-key cases. */
async function seedConnectedCatalogs(
  t: ReturnType<typeof convexTest>,
  providers: readonly ("openrouter" | "anthropic" | "openai")[]
) {
  await t.run(async (ctx) => {
    for (const provider of providers) {
      const started = await beginProviderCheck(ctx, provider)
      if (!started?.keyFingerprint) throw new Error(`Missing fixture key: ${provider}`)
      await finishProviderCheck(ctx, { provider, ...started, check: { state: "authenticated", method: "api-key" } })
      const now = Date.now()
      const previousSync = await ctx.db.query("openRouterCatalogSync").withIndex("by_key", (q) => q.eq("key", provider)).unique()
      if (previousSync) await ctx.db.delete("openRouterCatalogSync", previousSync._id)
      if (provider === "openrouter") {
        for (const row of await ctx.db.query("openRouterCatalogModels").take(1000)) await ctx.db.delete("openRouterCatalogModels", row._id)
      } else {
        for (const row of await ctx.db.query("aiVendorModels").withIndex("by_provider_and_modelId", (q) => q.eq("provider", provider)).take(1000)) await ctx.db.delete("aiVendorModels", row._id)
      }
      await ctx.db.insert("openRouterCatalogSync", {
        key: provider, status: "success", runId: "fixture-connected", lastAttemptAt: now, lastSuccessAt: now,
        keyFingerprint: started.keyFingerprint,
      })
      for (const entry of BUNDLED_CATALOG_ENTRIES.filter((entry) => entry.provider === provider && entry.capability)) {
        const cap = entry.capability!
        const reasoning = provider === "openrouter" ? OPENROUTER_API_CATALOG[entry.model].reasoning : cap.reasoning
        if (provider === "openrouter") {
          await ctx.db.insert("openRouterCatalogModels", {
            modelId: entry.model, name: entry.name, inputModalities: [...cap.inputModalities],
            structuredOutput: cap.structuredOutput,
            reasoningEfforts: reasoning.kind === "effort" ? [...reasoning.supportedEfforts] : [],
            ...(reasoning.kind === "effort" ? { vendorEfforts: [...reasoning.supportedEfforts], defaultEffort: reasoning.providerDefault, hasReasoning: true } : {}),
            ...(entry.price ? { inputPerM: entry.price.inputPerM / 1_000_000, outputPerM: entry.price.outputPerM / 1_000_000,
              ceilingInputPerM: entry.price.inputPerM / 1_000_000, ceilingOutputPerM: entry.price.outputPerM / 1_000_000 } : {}),
            syncedAt: now,
          })
        } else {
          await ctx.db.insert("aiVendorModels", {
            provider, modelId: entry.model, name: entry.name, lifecycle: "active",
            inputModalities: [...cap.inputModalities], structuredOutput: cap.structuredOutput,
            effortControl: reasoning.kind === "effort" ? "effort" : "none",
            ...(reasoning.kind === "effort" ? { efforts: [...reasoning.supportedEfforts] } : {}),
            syncedAt: now,
          })
        }
      }
    }
  })
}

const OWNER = {
  subject: "page-job-owner",
  tokenIdentifier: "page-job-owner",
}
const writeInput = (count = 2) => ({
  kind: "write" as const,
  pageType: "page" as const,
  brief: "Explain the service",
  locale: "en" as const,
  meta: {
    title: "A service",
    slug: "service",
    metaTitle: "Service",
    metaDescription: "About the service",
  },
  rows: Array.from({ length: count }, (_, index) => ({
    blockType: fixtureFormType,
    purpose: `Section ${index + 1}`,
  })),
})
type App = ReturnType<typeof convexTest>
/** The Forms module and its requirements (the default fixture block needs it). */
const FORM_MODULES = ["email", "inbox", "form"]
async function setup(
  opts: { legacy?: boolean; multilingual?: boolean; timezone?: string; form?: boolean } = {}
) {
  const t = convexTest({ schema, modules, publicationAuthority: "missing" })
  workpoolTest.register(t, "aiPageJobs")
  rateLimiterTest.register(t)
  await seedConnectedCatalogs(t, (["openai", "openrouter"] as const).filter((provider) => runtimeProviderKey(provider) !== undefined))
  await seedCommunityOwner(t, OWNER)
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsModuleState", {
      key: "owner",
      configurationVersion: 1,
      enabledModules: [
        "ai",
        ...(opts.form === false ? [] : FORM_MODULES),
        ...(opts.multilingual ? ["multilingual"] : []),
      ].map((moduleId) => ({ moduleId, configVersion: 1 })),
    })
    await ctx.db.insert("siteSettings", {
      siteName: "Jobs",
      siteUrl: "https://example.test",
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
      timezone: opts.timezone ?? "UTC",
      // This is a configured fixture: the owner already saved a spending cap.
      aiMonthlyCapMicros: 5_000_000,
      updatedAt: 1,
      ...(opts.legacy
        ? { aiDefaultModel: "google/gemini-2.5-flash" }
        : { aiRuntime: { selectedProvider: "openai" as const, assistants: savedFixtureAssistants("openai") } }),
    })
    await ctx.db.insert("agentConfigs", {
      agent: "page-creator", userPromptTemplate: "Brief: {brief}", updatedAt: 1,
    })
    await ctx.db.insert("agentConfigs", {
      agent: "translation", userPromptTemplate: "{text}", updatedAt: 1,
    })
    if (opts.legacy)
      await ctx.db.insert("openRouterCatalogModels", {
        modelId: "google/gemini-2.5-flash",
        name: "Legacy model",
        inputModalities: ["text"],
        structuredOutput: false,
        reasoningEfforts: [],
        ceilingInputPerM: 0.3,
        ceilingOutputPerM: 2.5,
        syncedAt: Date.now(),
      })
  })
  return { t, owner }
}
const job = (t: App, id: Id<"aiJobs">) =>
  t.run((ctx) => ctx.db.get("aiJobs", id))
const units = (t: App, id: Id<"aiJobs">) =>
  t.run((ctx) =>
    ctx.db
      .query("aiJobUnits")
      .withIndex("by_jobId_and_index", (q) => q.eq("jobId", id))
      .collect()
  )
const status = (t: App) =>
  t.run(async (ctx) => {
    const month = await currentMonth(ctx, Date.now())
    const spentMicros = month.row?.spentMicros ?? 0
    const reservedMicros = month.row?.reservedMicros ?? 0
    const total = BigInt(spentMicros) + BigInt(reservedMicros)
    const cap = BigInt(month.capMicros)
    return {
      monthKey: month.monthKey, spentMicros, reservedMicros, capMicros: month.capMicros,
      status: total >= cap ? "reached" : total * 5n >= cap * 4n ? "warn80" : "below",
    }
  })
const start = (owner: ReturnType<App["withIdentity"]>, count = 2) =>
  owner.mutation(api.cms.aiJobs.startPageJob, { input: writeInput(count) })
async function callback(
  t: App,
  row: Doc<"aiJobUnits">,
  kind: "success" | "failed" | "canceled" = "success",
  errorData?: Value
) {
  await t.mutation(internal.cms.aiJobs.onComplete, {
    workId: row.workId! as WorkId,
    context: { jobId: row.jobId, unitId: row._id },
    result:
      kind === "success"
        ? { kind, returnValue: null }
        : kind === "failed"
          ? { kind, error: "FAKE_FAILURE", ...(errorData === undefined ? {} : { errorData }) }
          : { kind },
  })
}
async function admissionRefusal(t: App, row: Doc<"aiJobUnits">, code: string) {
  const error: unknown = await t.action(internal.agents.pageJobWorker.runUnit, {
    jobId: row.jobId, unitId: row._id,
  }).catch((error: unknown) => error)
  expect(error).toBeInstanceOf(ConvexError)
  if (!(error instanceof ConvexError)) throw new Error("Expected an admission ConvexError")
  expect(error.data).toBe(code)
  return error.data as Value
}
async function run(
  t: App,
  id: Id<"aiJobs">,
  index = 0,
  outcome: "success" | "failed" = "success"
) {
  const row = (await units(t, id))[index]!
  await t.action(internal.agents.pageJobWorker.runUnit, {
    jobId: id,
    unitId: row._id,
  })
  await callback(t, row, outcome)
}
async function finish(t: App, id: Id<"aiJobs">) {
  for (let i = 0; i < 65; i++) {
    const rows = await units(t, id)
    const row = rows.find((row) => row.workId)
    if (!row) break
    await run(t, id, row.index)
  }
  expect((await job(t, id))?.state).toBe("done")
}
async function cancelQueued(
  t: App,
  owner: ReturnType<App["withIdentity"]>,
  id: Id<"aiJobs">
) {
  await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
  for (const row of await units(t, id))
    if (row.workId && row.state !== "inProgress")
      await callback(t, row, "canceled")
}
/** An English page. Start refuses a target that has content, so French is opt-in. */
async function source(
  t: App,
  owner: ReturnType<App["withIdentity"]>,
  title = "Source",
  opts: { withFrench?: boolean } = {}
) {
  return owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    title,
    slug: "source",
    content: {
      en: {
        title,
        metaTitle: "Meta",
        metaDescription: "Description",
        blocks: [],
      },
      ...(opts.withFrench
        ? { fr: { title: "Original français", blocks: [] } }
        : {}),
    },
  })
}
async function translate(
  owner: ReturnType<App["withIdentity"]>,
  pageId: Id<"pages">
) {
  return owner.mutation(api.cms.aiJobs.startPageJob, {
    input: {
      kind: "translation",
      pageId,
      sourceLocale: "en",
      targetLocale: "fr",
    },
  })
}
async function claim(t: App, id: Id<"aiJobs">, index = 0) {
  const row = (await units(t, id))[index]!
  return t.mutation(internal.cms.aiJobs.claimUnit, {
    jobId: id,
    unitId: row._id,
  })
}
async function admit(
  t: App,
  id: Id<"aiJobs">,
  index = 0,
  key = "manual-attempt",
  extra: Partial<AttemptAdmissionRequest> = {}
) {
  const j = (await job(t, id))!,
    row = (await units(t, id))[index]!
  return t.mutation(internal.cms.ai.admitRuntimeAttempt, {
    authId: OWNER.subject,
    request: {
      attemptKey: key,
      anchorAttemptKey: j.reservationKey!,
      runId: id,
      unitId: row._id,
      provider: "openai",
      modelId: "gpt-5.6-terra",
      lane: "runtime",
      profile: "page-creation",
      phase: "page-fill",
      inputTokens: 100,
      imageTokens: 0,
      maxOutputTokens: 100,
      ...extra,
    },
  })
}
const settle = (t: App, attemptKey: string) =>
  t.mutation(internal.cms.ai.settleRuntimeAttempt, {
    attemptKey,
    outcome: "completed",
    usage: {
      inputTokens: 10,
      noCacheInputTokens: 10,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 2,
    },
  })
async function setCap(t: App, cap: number) {
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, {
      aiMonthlyCapMicros: cap,
    })
  })
}
const FORM_REQUIRED_COPY = "\n[primary.note]Thank you[/primary.note]"
beforeEach(() => {
  fake.beforeAdmission.mockReset()
  vi.stubEnv("OPENAI_API_KEY", "jobs-fake-key")
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-11-07T12:00:00Z"))
  fake.openai = true
  fake.openrouter = false
  fake.enforceCap = false
  vi.stubEnv("OPENROUTER_API_KEY", "")
  vi.stubEnv("ANTHROPIC_API_KEY", "")
  fake.generate.mockReset()
  fake.text = "[primary.heading]A generated title[/primary.heading]" + FORM_REQUIRED_COPY
  fake.generate.mockImplementation(async (request) => ({
    text: fake.text,
    finishReason: "stop",
    actualModel: request.tuple.model,
    usage: {
      inputTokens: 10,
      noCacheInputTokens: 10,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 3,
    },
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllTimers()
  vi.useRealTimers()
})

/** A sample that the installed validator admits. */
function formSample(): InstalledBlock {
  const sample: unknown = createSampleBlock(fixtureFormType)
  if (!validateValue(installedBlockValidator, sample)) throw new Error("The form sample is not an installed block")
  return sample
}

describe("AI1 U1b registered job path and spending", () => {
  test("test catalog vi.mock reaches glob-loaded registered functions; write runs sequentially and leaves suggestions off the Page", async () => {
    const { t, owner } = await setup()
    const id = await start(owner)
    const estimate = (await job(t, id))!.estimateMicros
    expect((await status(t)).reservedMicros).toBe(estimate)
    expect((await units(t, id)).filter((row) => row.workId)).toHaveLength(1)
    await finish(t, id)
    const j = (await job(t, id))!
    expect(j.brief).toBeUndefined()
    expect(j.costMicros).toBeGreaterThan(0)
    const page = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    expect((page!.page.content!.en as { blocks: unknown[] }).blocks).toEqual([])
    expect(
      (await units(t, id)).every((row) => row.state === "saved" && row.output)
    ).toBe(true)
    expect((await status(t)).reservedMicros).toBe(0)
    // R1-9: successful AI jobs leave the button label for the owner.
    for (const output of await unitOutputs(t, id)) {
      expect(output).toHaveProperty("primary.actionLabel", "")
    }
    expect(fake.generate).toHaveBeenCalledTimes(2)
    const progress = await owner.query(api.cms.aiJobs.pageJobProgress, {})
    expect(progress[0]).toMatchObject({
      jobId: id,
      state: "done",
      costMicros: j.costMicros,
    })
    expect(
      progress[0]!.units.every((row) => !("output" in row) && !("input" in row))
    ).toBe(true)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    expect(await owner.query(api.cms.aiJobs.pageJobProgress, {})).toEqual([])
  })
  test("legacy settings alone cannot start a job; the owner-selected model is then pinned", async () => {
    fake.openai = false
    fake.openrouter = true
    vi.stubEnv("OPENROUTER_API_KEY", "fake-legacy-key")
    vi.stubEnv("OPENAI_API_KEY", "")
    const { t, owner } = await setup({ legacy: true })
    await expect(start(owner, 1)).rejects.toThrow("CMS_MODULE_NOT_READY")
    expect(fake.generate).not.toHaveBeenCalled()
    const tuple = taskProfileTuple("openrouter", "page-creation")
    await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })
    const id = await start(owner, 1)
    expect((await job(t, id))!.tuple).toEqual(tuple)
    await finish(t, id)
    expect(fake.generate.mock.calls[0]![0].tuple).toEqual(
      (await job(t, id))!.tuple
    )
    expect((await status(t)).spentMicros).toBeGreaterThan(0)
  })
  test("Start at exactly the cap admits; one micro over refuses atomically", async () => {
    fake.enforceCap = true
    const { t, owner } = await setup()
    const { t: probe, owner: probeOwner } = await setup()
    const probeId = await start(probeOwner, 1)
    const estimate = (await job(probe, probeId))!.estimateMicros
    await setCap(t, estimate - 1)
    await expect(start(owner, 1)).rejects.toThrow("cap")
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
    await setCap(t, estimate)
    const id = await start(owner, 1)
    expect((await status(t)).reservedMicros).toBe(estimate)
    expect((await job(t, id))!.state).toBe("running")
  })
  test("two Starts race and only one reserves and creates a shell", async () => {
    const { t, owner } = await setup()
    const results = await Promise.allSettled([start(owner), start(owner)])
    expect(
      results.filter((result) => result.status === "fulfilled")
    ).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toHaveLength(
      1
    )
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toHaveLength(
      1
    )
  })
  test("duplicate workers claim once; stale-token and unsettled-output saves refuse", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await t.action(internal.agents.pageJobWorker.runUnit, {
      jobId: id,
      unitId: c.unit._id,
    })
    expect(fake.generate).not.toHaveBeenCalled()
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: "not a typed write block",
      })
    ).toBe(false)
    await admit(t, id)
    const sample = formSample()
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: sample,
      })
    ).toBe(false)
    await settle(t, "manual-attempt")
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: "stale",
        output: sample,
      })
    ).toBe(false)
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: sample,
      })
    ).toBe(true)
  })
  test("failed onComplete after saved output still completes the job and releases exactly once", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const row = (await units(t, id))[0]!
    await run(t, id, 0, "failed")
    const before = await status(t)
    await callback(t, row, "failed")
    expect((await job(t, id))!.state).toBe("done")
    expect(await status(t)).toEqual(before)
  })
  test("Cancel during last unit allows its saved output and ends done", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await admit(t, id)
    await settle(t, "manual-attempt")
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    const sample = formSample()
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: sample,
      })
    ).toBe(true)
    await callback(t, c.unit)
    expect((await job(t, id))!.state).toBe("done")
    expect((await status(t)).reservedMicros).toBe(0)
  })
})

describe("AI1 U1b recovery and counterexamples", () => {
  test.each(["write", "translation"] as const)(
    "Resume waits for open attempts before replacing failed %s work",
   
    async (kind) => {
      const { t, owner } = await setup({ multilingual: kind === "translation" })
      await setCap(t, 10_000_000)
      const id =
        kind === "write"
          ? await start(owner, 1)
          : await translate(
              owner,
              await owner.mutation(api.cms.pages.create, {
                pageType: "page",
                status: "draft",
                title: "Source",
                slug: "settling-source",
                content: {
                  en: {
                    title: "Source",
                    metaTitle: "",
                    metaDescription: "",
                    blocks: [],
                  },
                },
              })
            )
      expect(await units(t, id)).toHaveLength(1)
      const first = (await claim(t, id))!
      const oldKey = `settling-old-${kind}`
      const admission = await admit(t, id, 0, oldKey)
      await callback(t, first.unit, "failed")
      expect((await job(t, id))!.state).toBe("failed")
      const failedUnits = await units(t, id)
      expect(failedUnits).toHaveLength(1)
      expect(failedUnits[0]).toMatchObject({
        state: "failed",
        attemptKeys: [oldKey],
      })
      expect(failedUnits[0]!.workId).toBeUndefined()
      const openAttempt = await t.run((ctx) =>
        ctx.db
          .query("aiSpendingAttempts")
          .withIndex("by_attemptKey", (q) => q.eq("attemptKey", oldKey))
          .unique()
      )
      expect(openAttempt!.state).toBe("open")
      expect(openAttempt!.chargedMicros).toBeUndefined()
      expect(
        (await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]!.canResume
      ).toBe(false)
      await expect(
        owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
      ).rejects.toThrow("AI_JOB_STILL_SETTLING")
      await t.mutation(internal.cms.ai.settleAttemptAtDeadline, {
        attemptKey: oldKey,
      })
      expect(
        (await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]!.canResume
      ).toBe(true)
      await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
      const replacement = (await claim(t, id))!
      const newKey = `settling-new-${kind}`
      await admit(t, id, 0, newKey)
      const newCharge = (await settle(t, newKey))!.chargedMicros
      const output =
        kind === "write"
          ? formSample()
          : "Texte traduit"
      expect(
        await t.mutation(internal.cms.aiJobs.saveUnit, {
          jobId: id,
          unitId: replacement.unit._id,
          claimToken: replacement.claimToken,
          output,
        })
      ).toBe(true)
      await callback(t, replacement.unit)
      expect((await job(t, id))!.state).toBe("done")
      const total = admission.estimateMicros + newCharge
      expect((await job(t, id))!.costMicros).toBe(total)
      expect(await status(t)).toMatchObject({
        spentMicros: total,
        reservedMicros: 0,
      })
    }
  )
  test("Resume after failure reuses saved units, preserves cost and two Resumes race once", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 3)
    await run(t, id, 0)
    const row = (await units(t, id))[1]!
    await callback(t, row, "failed")
    expect((await job(t, id))!.state).toBe("failed")
    const priorCost = (await job(t, id))!.costMicros
    const estimates = await owner.query(api.cms.aiJobs.pageJobProgress, {})
    expect(estimates[0]!.canResume).toBe(true)
    const result = await Promise.allSettled([
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id }),
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id }),
    ])
    expect(result.filter((row) => row.status === "fulfilled")).toHaveLength(1)
    expect((await units(t, id))[0]!.reused).toBe(true)
    expect((await job(t, id))!.costMicros).toBe(priorCost)
    await finish(t, id)
    expect(fake.generate).toHaveBeenCalledTimes(3)
    expect(
      (await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]!.reusedCount
    ).toBe(1)
  })
  test("job attempts draw from remainder, admit a shortfall, and refuse one micro beyond the cap", async () => {
    fake.enforceCap = true
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    const amount = estimateMicros(
      quote(BUNDLED_MODEL_CATALOG.get("openai", "gpt-5.6-terra"), { inputTokens: 100 }),
      100,
      100
    )
    await t.run(async (ctx) => {
      const j = (await ctx.db.get("aiJobs", id))!
      const reservation = (await ctx.db
        .query("aiSpendingJobReservations")
        .withIndex("by_reservationKey", (q) =>
          q.eq("reservationKey", j.reservationKey!)
        )
        .unique())!
      await ctx.db.patch("aiSpendingJobReservations", reservation._id, {
        remainingMicros: amount - 1,
      })
      await ctx.db.patch("aiSpendingMonths", reservation.monthId, {
        reservedMicros: amount - 1,
      })
    })
    await setCap(t, amount)
    await claim(t, id, 0)
    await admit(t, id, 0, "shortfall-admitted")
    expect((await status(t)).reservedMicros).toBe(amount)
    const reservation = await t.run((ctx) =>
      ctx.db.query("aiSpendingJobReservations").first()
    )
    expect(reservation!.remainingMicros).toBe(0)
    await claim(t, id, 1)
    await expect(admit(t, id, 1, "shortfall-refused")).rejects.toThrow("cap")
    expect((await status(t)).reservedMicros).toBe(amount)
  })
  test("D4 overrun stops remaining units while an admitted in-flight result still saves", async () => {
    fake.enforceCap = true
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    const id = await translate(owner, pageId)
    const c0 = (await claim(t, id, 0))!,
      c1 = (await claim(t, id, 1))!
    await admit(t, id, 0, "overrun-0")
    await admit(t, id, 1, "overrun-1")
    const total = (await status(t)).reservedMicros
    await setCap(t, total)
    await t.mutation(internal.cms.ai.settleRuntimeAttempt, {
      attemptKey: "overrun-0",
      outcome: "completed",
      usage: {
        inputTokens: 10,
        noCacheInputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 1,
        providerCostUsd: 1,
      },
    })
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c0.unit._id,
        claimToken: c0.claimToken,
        output: "Premier",
      })
    ).toBe(true)
    await callback(t, c0.unit)
    expect((await job(t, id))!.stopReason).toBe("capped")
    await settle(t, "overrun-1")
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c1.unit._id,
        claimToken: c1.claimToken,
        output: "Deuxième",
      })
    ).toBe(true)
    await callback(t, c1.unit)
    for (const row of await units(t, id))
      if (row.workId) await callback(t, row, "canceled")
    expect((await job(t, id))!.state).toBe("capped")
    expect(
      (await units(t, id)).filter((row) => row.state === "saved")
    ).toHaveLength(2)
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("D4 overrun stays capped when refused work completes first", async () => {
    fake.enforceCap = true
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      title: "Source",
      slug: "overrun-source",
      content: {
        en: {
          title: "Source",
          metaTitle: "Meta",
          metaDescription: "",
          blocks: [],
        },
      },
    })
    const id = await translate(owner, pageId)
    expect(await units(t, id)).toHaveLength(2)
    const cap = (await status(t)).reservedMicros
    await setCap(t, cap)
    const first = (await claim(t, id, 0))!
    const refused = (await claim(t, id, 1))!
    await admit(t, id, 0, "overrun-first")
    await t.mutation(internal.cms.ai.settleRuntimeAttempt, {
      attemptKey: "overrun-first",
      outcome: "completed",
      usage: {
        inputTokens: 10,
        noCacheInputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 1,
        providerCostUsd: 1,
      },
    })
    expect((await status(t)).spentMicros).toBeGreaterThan(cap)
    await expect(admit(t, id, 1, "overrun-refused")).rejects.toThrow("cap")
    await callback(t, refused.unit, "failed")
    expect((await job(t, id))!.stopReason).toBe("capped")
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: first.unit._id,
        claimToken: first.claimToken,
        output: "Premier",
      })
    ).toBe(true)
    await callback(t, first.unit)
    expect((await job(t, id))!.state).toBe("capped")
    expect((await units(t, id))[0]).toMatchObject({
      state: "saved",
      output: "Premier",
    })
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await status(t)).spentMicros).toBeGreaterThan(cap)
  })
  test("Resume refuses when another job is reserved and the display counts that reservation", async () => {
    const { t, owner } = await setup()
    const id = await start(owner)
    await cancelQueued(t, owner, id)
    const other = await start(owner)
    const before = await status(t)
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("ALREADY_ACTIVE")
    expect(
      (await owner.query(api.cms.aiJobs.pageJobProgress, {})).find(
        (row) => row.jobId === id
      )!.canResume
    ).toBe(false)
    expect(await status(t)).toEqual(before)
    expect((await job(t, other))!.state).toBe("running")
  })
  test.each(["ai", "key", "multilingual"] as const)(
    "%s readiness loss at claim cancels without a provider call; saved units remain",
    async (loss) => {
      const { t, owner } = await setup({ multilingual: true })
      const pageId = await source(t, owner)
      const id = await translate(owner, pageId)
      await run(t, id, 0)
      if (loss === "key") {
        fake.openai = false
        vi.stubEnv("OPENAI_API_KEY", "")
      } else
        await t.run(async (ctx) => {
          const state = (await ctx.db.query("cmsModuleState").first())!
          const off = loss === "ai" ? "ai" : "multilingual"
          await ctx.db.patch("cmsModuleState", state._id, {
            enabledModules: state.enabledModules.filter(
              (entry) => entry.moduleId !== off
            ),
          })
        })
      expect(await claim(t, id, 1)).toBeNull()
      for (const row of await units(t, id))
        if (row.workId) await callback(t, row, "canceled")
      expect((await job(t, id))!.state).toBe("canceled")
      expect((await units(t, id))[0]!.state).toBe("saved")
      expect(fake.generate).toHaveBeenCalledTimes(1)
      expect((await status(t)).reservedMicros).toBe(0)
    }
  )
  test("a worker dying after admit has a scheduled deadline settle at its estimate", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await claim(t, id)
    const receipt = await admit(t, id)
    const scheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    )
    const deadline = scheduled.find(
      (row) => row.name === "cms/ai:settleAttemptAtDeadline"
    )
    expect(deadline).toBeDefined()
    // convex-test advances its transaction timestamp by 1ms with a frozen clock.
    expect(deadline!.scheduledTime).toBeCloseTo(Date.now() + 150000, -1)
    await t.mutation(internal.cms.ai.settleAttemptAtDeadline, {
      attemptKey: "manual-attempt",
    })
    expect((await status(t)).spentMicros).toBe(receipt.estimateMicros)
    await callback(t, (await units(t, id))[0]!, "failed")
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await job(t, id))!.costMicros).toBe(receipt.estimateMicros)
    expect(fake.generate).not.toHaveBeenCalled()
    expect(
      (await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]!.canResume
    ).toBe(true)
    await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("running")
  })
  test("expiry is an immediate access boundary; Resume and late saves cannot extend it", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await admit(t, id)
    await settle(t, "manual-attempt")
    const expiresAt = (await job(t, id))!.expiresAt
    vi.setSystemTime(expiresAt)
    const sample = (await import("./lib/blocks/sample")).createSampleBlock(fixtureHeroType)
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: sample,
      })
    ).toBe(false)
    expect(
      (await owner.query(api.cms.aiJobs.pageJobProgress, {}))[0]
    ).toMatchObject({ state: "expired", canResume: false, units: [] })
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("NOT_RESUMABLE")
    await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
    const j = (await job(t, id))!
    expect(j.expiresAt).toBe(expiresAt)
    expect(j.brief).toBeUndefined()
    expect((await units(t, id))[0]!.output).toBeUndefined()
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("expiry of a done unreviewed write removes temporary output and keeps the Page shell", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await finish(t, id)
    const before = (await job(t, id))!
    vi.setSystemTime(before.expiresAt)
    await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("expired")
    expect((await units(t, id))[0]!.output).toBeUndefined()
    expect(
      await t.run((ctx) => ctx.db.get("pages", before.pageId))
    ).not.toBeNull()
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    expect(await owner.query(api.cms.aiJobs.pageJobProgress, {})).toEqual([])
  })
  test("erasure settles an open attempt, releases the open reservation, cancels queued units and fences late writes while keeping Page", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    const c = (await claim(t, id))!,
      admitted = await admit(t, id)
    const before = (await job(t, id))!
    await owner.mutation(api.cms.aiAuditLog.deleteAuditLogForUser, {
      authId: OWNER.subject,
    })
    expect(await job(t, id)).toBeNull()
    expect(await units(t, id)).toEqual([])
    expect(
      await t.run((ctx) => ctx.db.query("aiSpendingJobReservations").collect())
    ).toEqual([])
    expect(
      await t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())
    ).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("aiAuditLog").collect())).toEqual(
      []
    )
    expect((await status(t)).spentMicros).toBe(admitted.estimateMicros)
    expect((await status(t)).reservedMicros).toBe(0)
    expect(
      await t.mutation(internal.cms.aiJobs.claimUnit, {
        jobId: id,
        unitId: c.unit._id,
      })
    ).toBeNull()
    const sample = (await import("./lib/blocks/sample")).createSampleBlock(fixtureHeroType)
    expect(
      await t.mutation(internal.cms.aiJobs.saveUnit, {
        jobId: id,
        unitId: c.unit._id,
        claimToken: c.claimToken,
        output: sample,
      })
    ).toBe(false)
    await callback(t, c.unit, "failed")
    expect(await settle(t, "manual-attempt")).toBeNull()
    expect(
      await t.run((ctx) => ctx.db.get("pages", before.pageId))
    ).not.toBeNull()
    expect(fake.generate).not.toHaveBeenCalled()
  })
  test("reservation month is fixed across November 30 at 23:30 Toronto and late attempts remain in November", async () => {
    vi.setSystemTime(new Date("2026-12-01T04:30:00Z"))
    const { t, owner } = await setup({ timezone: "America/Toronto" })
    const id = await start(owner, 2)
    vi.setSystemTime(new Date("2026-12-01T05:01:00Z"))
    await finish(t, id)
    const months = await t.run((ctx) =>
      ctx.db.query("aiSpendingMonths").collect()
    )
    expect(months).toHaveLength(1)
    expect(months[0]!.monthKey).toBe("2026-11")
    expect(months[0]!.spentMicros).toBe((await job(t, id))!.costMicros)
    expect(months[0]!.reservedMicros).toBe(0)
  })
  test("legacy U1a attempts without job anchors still reserve and settle independently", async () => {
    const { t } = await setup()
    const request: AttemptAdmissionRequest = {
      attemptKey: "old-u1a",
      provider: "openai",
      modelId: "gpt-5.6-terra",
      lane: "runtime",
      phase: "content-generation",
      profile: "page-creation",
      inputTokens: 100,
      imageTokens: 0,
      maxOutputTokens: 100,
    }
    const admission = await t.mutation(internal.cms.ai.admitRuntimeAttempt, {
      authId: OWNER.subject,
      request,
    })
    expect((await status(t)).reservedMicros).toBe(admission.estimateMicros)
    const receipt = await settle(t, request.attemptKey)
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await status(t)).spentMicros).toBe(receipt!.chargedMicros)
  })
  test("translation pins source, queues at most six, assembles exactly the instant traversal and never changes live drafts", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner, "Pinned source")
    const id = await translate(owner, pageId)
    const initial = (await job(t, id))!
    const pinned = initial.sourcePage!
    expect(
      (await units(t, id)).filter((row) => row.workId).length
    ).toBeLessThanOrEqual(6)
    // Simulate a later draft edit: the pinned unit inputs must be independent of the live source.
    await t.run(async (ctx) => {
      const draft = (await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", "en")
        )
        .unique())!
      if (draft.pageType !== "page") throw new Error("Expected Page fixture")
      await ctx.db.patch("pageLocaleDrafts", draft._id, {
        content: { ...draft.content, title: "Changed after Start" },
      })
    })
    await finish(t, id)
    const expected = await translatePageContent(currentContent(pinned, "en"), {
      translateText: async () => "Traduit",
    })
    const { draft, ...suggestion } = (await job(t, id))!.suggestion!
    expect(suggestion).toEqual(expected)
    // The stored draft is the pinned source draft with the translation applied.
    expect(draft).toMatchObject({
      pageType: "page",
      localized: { title: "Traduit" },
    })
    expect((await job(t, id))!.sourcePage).toBeUndefined()
    expect((await units(t, id)).every((row) => row.input === undefined)).toBe(
      true
    )
    const page = await owner.query(api.cms.pages.getForEdit, { id: pageId })
    expect(page!.page.content!.en!.title).toBe("Changed after Start")
    expect(page!.page.content!.fr).toBeUndefined()
  })
  // ADR-0037 amendment (2026-11-17): the social text and card excerpt are
  // each language's own text, so translation covers them.
  test("translation covers the social text and card excerpt, keeps noindex, and never translates structured data", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      title: "News",
      slug: "news",
      cardExcerpt: "Excerpt",
      seo: {
        noIndex: true,
        ogTitle: "Social title",
        ogDescription: "Social description",
        structuredData: '{"@type":"Article"}',
        keywords: ["news"],
      },
      content: { en: { title: "News", blocks: [] } },
    })
    const id = await translate(owner, pageId)
    // The pinned source carries the per-language text; not structured data.
    const pinned = (await job(t, id))!.sourcePage!
    expect(pinned).toMatchObject({
      ogTitle: "Social title",
      ogDescription: "Social description",
      cardExcerpt: "Excerpt",
    })
    await finish(t, id)
    const { draft } = (await job(t, id))!.suggestion!
    expect(draft).toMatchObject({
      pageType: "page",
      localized: { title: "Traduit" },
      seo: {
        noIndex: true,
        ogTitle: "Traduit",
        ogDescription: "Traduit",
      },
      cardExcerpt: "Traduit",
    })
    expect(draft!.seo).not.toHaveProperty("structuredData")
    expect(draft!.seo).not.toHaveProperty("keywords")
  })
  test("real registered workpool and nested batchWorker deliver the identity-free action and completion", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    // Advance only the immediate queue; do not run the seven-day expiry timer.
    for (let i = 0; i < 40 && (await job(t, id))!.state !== "done"; i++) {
      await vi.advanceTimersByTimeAsync(250)
      await t.finishInProgressScheduledFunctions()
    }
    expect((await job(t, id))!.state).toBe("done")
    expect(fake.generate).toHaveBeenCalledTimes(1)
    expect((await status(t)).reservedMicros).toBe(0)
  })
})

describe("AI1 U1b boundaries and six-unit window", () => {
  test("translation keeps six work items in the window and releases one slot per completion", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    const sample = asFixtureHero(createSampleBlock(fixtureHeroType))
    const description = JSON.stringify({
      type: "doc",
      content: Array.from({ length: 10 }, (_, index) => ({
        type: "paragraph",
        content: [{ type: "text", text: `Paragraph ${index}` }],
      })),
    })
    await t.run(async (ctx) => {
      const draft = (await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", "en")
        )
        .unique())!
      if (draft.pageType !== "page") throw new Error("Expected Page fixture")
      await ctx.db.patch("pageLocaleDrafts", draft._id, {
        content: {
          ...draft.content,
          blocks: [fixtureAsBlock({ ...sample, primary: { ...sample.primary, description } })],
        },
      })
    })
    const id = await translate(owner, pageId)
    const rows = await units(t, id)
    expect(rows.length).toBeGreaterThan(6)
    expect(rows.filter((row) => row.workId)).toHaveLength(6)
    await run(t, id, 0)
    const after = await units(t, id)
    expect(after.filter((row) => row.workId)).toHaveLength(6)
    expect(after[6]!.workId).toBeDefined()
    await finish(t, id)
  })
  test("owner-only inputs and supported write limits refuse before persistence", async () => {
    const { t, owner } = await setup()
    const stranger = t.withIdentity({
      subject: "stranger",
      tokenIdentifier: "stranger",
    })
    await expect(start(stranger)).rejects.toThrow()
    await expect(
      owner.mutation(api.cms.aiJobs.startPageJob, { input: writeInput(9) })
    ).rejects.toThrow("INPUT_INVALID")
    await expect(
      owner.mutation(api.cms.aiJobs.startPageJob, {
        input: { ...writeInput(), brief: "b".repeat(2001) },
      })
    ).rejects.toThrow("INPUT_INVALID")
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    const id = await start(owner, 1)
    await expect(
      stranger.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    ).rejects.toThrow()
    expect(fake.generate).not.toHaveBeenCalled()
  })
  // Batch 3t: Start is the server authority for the hand editor's active list.
  test("Start refuses an archived block type with its recovery, before any page, job or paid run", async () => {
    const { t, owner } = await setup()
    archiveBlockTypes(writeInput(1).rows[0]!.blockType)
    const refusal = await start(owner, 1).catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(ConvexError)
    expect((refusal as ConvexError<string>).data).toBe("BLOCK_TYPE_ARCHIVED")
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
  })
  // fix5 A4: a block the writer cannot complete is not offered, and Start refuses a stale row naming it.
  test("Start refuses an active block type the Page creator cannot complete, before any page, job or paid run", async () => {
    const { t, owner } = await setup()
    const { group, relation, richText } = await import("./lib/blocks/primitives")
    const previous = installedBlockDefs[fixtureProseType]
    Reflect.set(installedBlockDefs, fixtureProseType, {
      ...previous,
      primary: group({ body: richText({ contract: "inline" }), page: relation({ pageTypes: ["page"] }) }),
    })
    try {
      const input = { ...writeInput(1), rows: [{ blockType: fixtureProseType, purpose: "Body" }] }
      await expect(owner.mutation(api.cms.aiJobs.startPageJob, { input })).rejects.toThrow("AI_JOB_INPUT_INVALID")
    } finally {
      Reflect.set(installedBlockDefs, fixtureProseType, previous)
    }
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
    // The same row is admitted once the definition is completable again.
    await expect(owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: fixtureProseType, purpose: "Body" }] } })).resolves.toBeDefined()
  })
  test("a retryable provider error buys one attempt only; Resume is the owner's explicit retry", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const row = (await units(t, id))[0]!
    fake.generate.mockRejectedValue(
      Object.assign(new Error("Rate limited"), {
        statusCode: 429,
        retryAfterMs: 0,
      })
    )
    await expect(
      t.action(internal.agents.pageJobWorker.runUnit, {
        jobId: id,
        unitId: row._id,
      })
    ).rejects.toThrow()
    expect(fake.generate).toHaveBeenCalledTimes(1)
    expect((await units(t, id))[0]!.attemptKeys).toHaveLength(1)
    await callback(t, row, "failed")
    expect((await job(t, id))!.state).toBe("failed")
    const attempts = await t.run((ctx) =>
      ctx.db.query("aiSpendingAttempts").collect()
    )
    expect(attempts).toHaveLength(1)
    expect(attempts[0]!.chargedMicros).toBe(attempts[0]!.estimateMicros)
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("reservation conservation includes open attempts plus open job remainders", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    const check = async () => {
      const [attempts, reservations, month] = await Promise.all([
        t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect()),
        t.run((ctx) => ctx.db.query("aiSpendingJobReservations").collect()),
        status(t),
      ])
      const held =
        attempts.reduce((sum, row) => sum + row.reservedMicros, 0) +
        reservations
          .filter((row) => row.state === "open")
          .reduce((sum, row) => sum + row.remainingMicros, 0)
      expect(month.reservedMicros).toBe(held)
    }
    await check()
    await claim(t, id)
    await admit(t, id)
    await check()
    await settle(t, "manual-attempt")
    await check()
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    await callback(t, (await units(t, id))[0]!, "failed")
    await check()
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("job runtime validator admits legacy tuples while persisted-setting validators still refuse them", async () => {
    const { validate } = await import("convex-helpers/validators")
    const { runtimeModelTupleValidator, apiModelTupleValidator } =
      await import("./lib/aiValidators")
    const legacy = {
      mode: "legacy",
      provider: "openrouter",
      model: "google/gemini-2.5-flash",
    }
    expect(validate(runtimeModelTupleValidator, legacy)).toBe(true)
    expect(validate(apiModelTupleValidator, legacy)).toBe(false)
  })
})

describe("whole-job reservation retention", () => {
  test("the job reservation has no 150-second deadline", async () => {
    fake.enforceCap = true
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const scheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    )
    expect(
      scheduled.some((row) => row.name.includes("settleAttemptAtDeadline"))
    ).toBe(false)
    expect(
      scheduled.find((row) => row.name === "cms/aiJobs:expireJob")!
        .scheduledTime
    ).toBeCloseTo((await job(t, id))!.expiresAt, -1)
  })
  test("erasure drains old Resume reservation metadata past the first reservation batch", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const reservation = (await t.run((ctx) =>
      ctx.db.query("aiSpendingJobReservations").first()
    ))!
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++)
        await ctx.db.insert("aiSpendingJobReservations", {
          reservationKey: `old-resume-${i}`,
          authId: OWNER.subject,
          jobId: id,
          monthId: reservation.monthId,
          monthKey: reservation.monthKey,
          estimateMicros: 0,
          remainingMicros: 0,
          state: "released",
          createdAt: Date.now(),
          releasedAt: Date.now(),
        })
    })
    await owner.mutation(api.cms.aiAuditLog.deleteAuditLogForUser, {
      authId: OWNER.subject,
    })
    expect(
      await t.run((ctx) => ctx.db.query("aiSpendingJobReservations").collect())
    ).toEqual([])
    expect(await job(t, id)).toBeNull()
    expect((await status(t)).reservedMicros).toBe(0)
  })
})

test("erasure stops a translation window with both an open attempt and queued work IDs", async () => {
  const { t, owner } = await setup({ multilingual: true })
  const pageId = await source(t, owner)
  const id = await translate(owner, pageId)
  const before = await units(t, id)
  expect(before[1]!.workId).toBeDefined()
  expect(before[1]!.state).toBe("waiting")
  const c = (await claim(t, id, 0))!
  const receipt = await admit(t, id, 0, "erased-translation-attempt")
  await owner.mutation(api.cms.aiAuditLog.deleteAuditLogForUser, {
    authId: OWNER.subject,
  })
  expect(
    await t.mutation(internal.cms.aiJobs.claimUnit, {
      jobId: id,
      unitId: before[1]!._id,
    })
  ).toBeNull()
  expect(
    await t.mutation(internal.cms.aiJobs.saveUnit, {
      jobId: id,
      unitId: c.unit._id,
      claimToken: c.claimToken,
      output: "Late translated text",
    })
  ).toBe(false)
  await callback(t, before[1]!, "canceled")
  expect(await t.run((ctx) => ctx.db.query("aiJobUnits").collect())).toEqual([])
  expect((await status(t)).spentMicros).toBe(receipt.estimateMicros)
  expect((await status(t)).reservedMicros).toBe(0)
  expect(fake.generate).not.toHaveBeenCalled()
})

test("S2b jobs freeze tuple and instructions before later assistant edits", async () => {
  const { t, owner } = await setup()
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, {
      aiRuntime: {
        selectedProvider: "openai",
        assistants: {
          pageCreator: {
            tuple: (await import("../lib/ai/task-profiles")).taskProfileTuple(
              "openai",
              "page-creation"
            ),
            instructions: "Frozen voice.",
          },
        },
      },
    })
  })
  const id = await start(owner, 1)
  const frozen = (await job(t, id))!
  expect(frozen.assistantInstructions).toBe("Frozen voice.")
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, {
      aiRuntime: {
        selectedProvider: "openai",
        assistants: {
          pageCreator: {
            tuple: {
              mode: "catalog",
              provider: "openai",
              model: "gpt-5.6-sol",
              reasoning: { kind: "effort", effort: "high" },
            },
            instructions: "Later voice.",
          },
        },
      },
    })
  })
  await finish(t, id)
  const request = fake.generate.mock.calls[0]![0]
  expect(request.tuple).toEqual(frozen.tuple)
  expect(request.instructions).toContain("Owner instructions (the rules above always win):\nFrozen voice.")
  expect(request.instructions).not.toContain("Later voice.")
})

const setAbout = (t: App, aboutSite: string) =>
  t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aboutSite })
  })

test("ADR-0015 B3: a canceled job keeps the site facts of its Start for Resume, the worker sends them, and Dismiss deletes them", async () => {
  const { t, owner } = await setup()
  await setAbout(t, "Ten lessons cost 340 €.")
  const id = await start(owner, 2)
  await cancelQueued(t, owner, id)
  expect(await job(t, id)).toMatchObject({ state: "canceled", siteFacts: "Site name: Jobs\nAbout the site:\nTen lessons cost 340 €." })
  await setAbout(t, "Ten lessons cost 500 €.")
  await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
  await run(t, id)
  const request = fake.generate.mock.calls[0]![0]
  expect(request.input.prompt).toMatch(/^<site>\nSite name: Jobs\nAbout the site:\nTen lessons cost 340 €\.\n<\/site>\n\n/)
  expect(request.instructions).toContain("<site> in the request says for which site you write.")
  expect(JSON.stringify(request)).not.toContain("500 €")
  expect(request.instructions).not.toContain("340 €")
  await cancelQueued(t, owner, id)
  expect((await job(t, id))!.siteFacts).toBeDefined()
  await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
  expect((await job(t, id))!.siteFacts).toBeUndefined()
})

test("ADR-0015 B3: a finished job and an expired job keep no site facts", async () => {
  const { t, owner } = await setup()
  const done = await start(owner, 1)
  expect((await job(t, done))!.siteFacts).toBe("Site name: Jobs")
  await finish(t, done)
  expect((await job(t, done))!.siteFacts).toBeUndefined()
  await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: done })
  const { t: other, owner: otherOwner } = await setup()
  const late = await start(otherOwner, 1)
  vi.setSystemTime((await job(other, late))!.expiresAt)
  await other.mutation(internal.cms.aiJobs.expireJob, { jobId: late })
  expect(await job(other, late)).toMatchObject({ state: "expired" })
  expect((await job(other, late))!.siteFacts).toBeUndefined()
})

test("S2b claim rethrows invalid module state without canceling the job", async () => {
  const { t, owner } = await setup()
  const id = await start(owner, 1)
  await t.run(async (ctx) => {
    const state = (await ctx.db.query("cmsModuleState").first())!
    await ctx.db.patch("cmsModuleState", state._id, {
      enabledModules: [{ moduleId: "unknown-module", configVersion: 1 }],
    })
  })
  await expect(claim(t, id)).rejects.toThrow("CMS_MODULE_STATE_INVALID")
  expect((await job(t, id))!.state).toBe("running")
  expect(fake.generate).not.toHaveBeenCalled()
})

async function repairJob(kind: "write" | "translation") {
  const f = await setup({ multilingual: kind === "translation" })
  await f.t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aiRuntime: {
      selectedProvider: "openai",
      assistants: { [kind === "write" ? "pageCreator" : "translation"]: {
        tuple: taskProfileTuple("openai", kind === "write" ? "page-creation" : "brand-translation"),
        instructions: "Frozen repair voice.",
      } },
    } })
  })
  const id = kind === "write" ? await start(f.owner, 1) : await translate(f.owner, await source(f.t, f.owner))
  return { ...f, id }
}
async function moveRepairSettings(t: App) {
  // Aggregate readiness remains healthy; the job keeps its frozen OpenAI tuple.
  vi.stubEnv("ANTHROPIC_API_KEY", "repair-healthy-anthropic")
  await seedConnectedCatalogs(t, ["anthropic"])
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aiRuntime: {
      selectedProvider: "anthropic", assistants: {
        pageCreator: { tuple: taskProfileTuple("anthropic", "page-creation"), instructions: "New voice." },
        help: { tuple: taskProfileTuple("anthropic", "grounded-help") },
        translation: { tuple: taskProfileTuple("anthropic", "brand-translation"), instructions: "New voice." },
      },
    } })
  })
}
async function repairHealth(t: App, state: "refused" | "unreachable") {
  await t.run(async (ctx) => {
    const previous = await ctx.db.query("aiProviderHealth").withIndex("by_provider", (q) => q.eq("provider", "openai")).unique()
    if (previous) await ctx.db.delete("aiProviderHealth", previous._id)
    return ctx.db.insert("aiProviderHealth", {
    provider: "openai", keyFingerprint: await hashOwnerClaim("jobs-fake-key"),
    state, observedAt: Date.now(), sourceAttemptKey: "repair-after-claim",
  })
  })
}
async function drainRepairCallbacks(t: App, id: Id<"aiJobs">) {
  for (const row of await units(t, id))
    if (row.workId) await callback(t, row, "canceled")
}
for (const kind of ["write", "translation"] as const) {
  test.each(["refused", "unreachable"] as const)(
    `R2 page worker ${kind}: %s after claim checks frozen provider at admission`,
    async (state) => {
      const { t, owner, id } = await repairJob(kind)
      await moveRepairSettings(t)
      let healthBefore: unknown
      fake.beforeAdmission.mockImplementationOnce(async (request) => {
        expect((await units(t, id))[0]!.state).toBe("inProgress")
        expect(request.provider).toBe("openai")
        expect(request.modelId).toBe((await job(t, id))!.tuple!.model)
        expect(request.phase).toBe(kind === "write" ? "page-fill" : "translation")
        await repairHealth(t, state)
        healthBefore = await t.run((ctx) => ctx.db.query("aiProviderHealth").collect())
      })
      const requestReservationKey = (await job(t, id))!.reservationKey!
      const row = (await units(t, id))[0]!
      const work = t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: row._id })
      if (state === "refused") {
        await expect(work).rejects.toMatchObject({ data: expect.objectContaining({
          category: "AUTH_REQUIRED", attempts: 0, retryable: false, nextAction: "authenticate-provider",
          selected: expect.objectContaining({ lane: "runtime", provider: "openai", model: (await job(t, id))!.tuple!.model }),
        }) })
        expect(fake.generate).not.toHaveBeenCalled()
        expect(await t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())).toEqual([])
        expect(await t.run((ctx) => ctx.db.query("aiProviderHealth").collect())).toEqual(healthBefore)
        await callback(t, row, "failed")
        await drainRepairCallbacks(t, id)
        expect((await job(t, id))!.state).toBe("failed")
        expect((await status(t)).reservedMicros).toBe(0)
        const reservation = await t.run((ctx) => ctx.db.query("aiSpendingJobReservations")
          .withIndex("by_reservationKey", (q) => q.eq("reservationKey", (requestReservationKey))).unique())
        expect(reservation).toMatchObject({ state: "released", remainingMicros: 0 })
        expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
        expect((await units(t, id)).every((unit) => !unit.workId)).toBe(true)
        await t.run(async (ctx) => {
          const check = (await beginProviderCheck(ctx, "openai"))!
          await finishProviderCheck(ctx, { provider: "openai", ...check, check: { state: "authenticated", method: "api-key" } })
        })
        await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
        expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      } else {
        await expect(work).rejects.toMatchObject({ data: { category: "CONFIG_MISSING", attempts: 0 } })
        expect(fake.generate).not.toHaveBeenCalled()
        expect(await t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())).toEqual([])
      }
    }
  )
  test(`R2 control: ${kind} refusal before claim cancels without provider work`, async () => {
    const { t, id } = await repairJob(kind)
    await moveRepairSettings(t)
    await repairHealth(t, "refused")
    expect(await claim(t, id)).toBeNull()
    await drainRepairCallbacks(t, id)
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
    expect(fake.generate).not.toHaveBeenCalled()
  })
  test.each(["done", "expired", "erased"] as const)(
    `R2 ${kind}: frozen instructions removed when %s`, async (state) => {
      const { t, owner, id } = await repairJob(kind)
      await moveRepairSettings(t)
      expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      if (state === "done") {
        await finish(t, id)
        expect(fake.generate.mock.calls[0]![0].instructions).toContain("Frozen repair voice.")
      } else if (state === "expired") {
        vi.setSystemTime((await job(t, id))!.expiresAt + 1)
        await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
      } else {
        await owner.mutation(api.cms.aiAuditLog.deleteAuditLogForUser, { authId: OWNER.subject })
        expect(await job(t, id)).toBeNull()
        return
      }
      expect((await job(t, id))!.state).toBe(state)
      expect((await job(t, id))!.assistantInstructions).toBeUndefined()
    }
  )
  test.each(["canceled", "failed", "capped"] as const)(
    `R2 control: ${kind} instructions survive %s and actual Resume`, async (state) => {
      const { t, owner, id } = await repairJob(kind)
      await moveRepairSettings(t)
      expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      if (state === "canceled") {
        await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
        expect((await job(t, id))!.state).toBe("canceling")
      } else if (state === "failed") {
        const claimed = (await claim(t, id))!
        await callback(t, claimed.unit, "failed")
      } else {
        fake.enforceCap = true
        await setCap(t, 0)
        expect(await claim(t, id)).toBeNull()
      }
      expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      await drainRepairCallbacks(t, id)
      expect((await job(t, id))!.state).toBe(state)
      expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      fake.enforceCap = false
      await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
      expect((await job(t, id))!.state).toBe("running")
      expect((await job(t, id))!.assistantInstructions).toBe("Frozen repair voice.")
      await run(t, id)
      expect(fake.generate.mock.calls[0]![0].instructions).toContain("Frozen repair voice.")
    }
  )
  test.each(["refused", "missing", "unreachable"] as const)(
    `R2 Resume projection ${kind}: %s matches frozen-provider enforcement`, async (state) => {
      const { t, owner, id } = await repairJob(kind)
      await cancelQueued(t, owner, id)
      await moveRepairSettings(t)
      if (state === "missing") {
        vi.stubEnv("OPENAI_API_KEY", "")
        fake.openai = false
      } else await repairHealth(t, state)
      const progress = (await owner.query(api.cms.aiJobs.pageJobProgress, {})).find((entry) => entry.jobId === id)!
      expect(progress.canResume).toBe(false)
      const resume = owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
      await expect(resume).rejects.toThrow(state === "unreachable" ? "The provider model list is not ready." : "AI_JOB_PROVIDER_UNAVAILABLE")
    }
  )
}

test.each(["anthropic", "openrouter", "openai"] as const)(
  "S3 seam a page translation %s freezes the assistant primary default",
  async (provider) => {
    const { t, owner } = await setup({ multilingual: true })
    vi.stubEnv("ANTHROPIC_API_KEY", provider === "anthropic" ? "fake-anthropic" : "")
    vi.stubEnv("OPENROUTER_API_KEY", provider === "openrouter" ? "fake-openrouter" : "")
    vi.stubEnv("OPENAI_API_KEY", provider === "openai" ? "fake-openai" : "")
    await seedConnectedCatalogs(t, [provider])
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { aiRuntime: { selectedProvider: provider, assistants: savedFixtureAssistants(provider) } })
    })
    const id = await translate(owner, await source(t, owner))
    const frozen = (await job(t, id))!
    // This assertion must fail on the old brand-translation catalog fallback.
    expect(frozen.tuple).toMatchObject({ provider, model: taskProfileTuple(provider, "mechanical-translation").model })
    expect(frozen.tuple).toEqual(savedFixtureAssistants(provider).translation.tuple)
    const settings = (await owner.query(api.cms.aiSettings.status, {}))!
    expect(frozen.tuple).toEqual(settings.assistants.find((a) => a.id === "translation")!.effective)
    await cancelQueued(t, owner, id)
    const writeId = await start(owner, 1)
    expect((await job(t, writeId))!.tuple).toEqual(
      settings.assistants.find((a) => a.id === "pageCreator")!.effective
    )
    expect(fake.generate).not.toHaveBeenCalled()
  }
)

// ---- Write page with AI: review, accept and dismiss (server half) ----------
type Owner = ReturnType<App["withIdentity"]>
const SLUG_ONE = "service"
async function pageRows(t: App, pageId: Id<"pages">, locale = "en") {
  return t.run(async (ctx) => ({
    life: (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!,
    shared: (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!,
    states: await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .collect(),
    draft: await ctx.db
      .query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .unique(),
  }))
}
const draftBlocks = async (t: App, pageId: Id<"pages">, locale = "en") =>
  ((
    (await pageRows(t, pageId, locale)).draft?.content as
      { blocks?: { id: string }[] } | undefined
  )?.blocks ?? []) as { id: string }[]
/** The owner saves through the real editor mutation, like a second tab would. */
async function ownerSave(
  t: App,
  owner: Owner,
  pageId: Id<"pages">,
  edit: { locale?: string; blocks?: unknown[]; title?: string } = {}
) {
  const locale = edit.locale ?? "en"
  const rows = await pageRows(t, pageId, locale)
  const { blocks: current = [], ...fields } = (rows.draft?.content ?? {
    title: edit.title ?? "Titre",
  }) as { blocks?: unknown[]; [key: string]: unknown }
  return owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId,
    expectedLifecycleGeneration: rows.life.lifecycleGeneration,
    localized: {
      locale,
      slug: rows.draft?.slug ?? "a-propos",
      addressIntent: "typed",
      draft: {
        pageType: "page",
        localized: { ...fields, ...(edit.title !== undefined ? { title: edit.title } : {}) },
        blocks: edit.blocks ?? current,
      } as never,
      expectedGeneration:
        rows.states.find((state) => state.locale === locale)?.draftGeneration ??
        0,
    },
  })
}
async function doneWrite(count = 2, opts: Parameters<typeof setup>[0] = {}) {
  const { t, owner } = await setup(opts)
  const id = await start(owner, count)
  await finish(t, id)
  return { t, owner, id, j: (await job(t, id))! }
}
const unitOutputs = async (t: App, id: Id<"aiJobs">) =>
  (await units(t, id)).map((row) => row.output as { id: string })
const progress = (owner: Owner) =>
  owner.query(api.cms.aiJobs.pageJobProgress, {})
const setModules = (t: App, enabled: string[]) =>
  t.run(async (ctx) => {
    const row = (await ctx.db.query("cmsModuleState").first())!
    await ctx.db.patch("cmsModuleState", row._id, {
      enabledModules: enabled.map((moduleId) => ({
        moduleId,
        configVersion: 1,
      })),
    })
  })
/** A unit fails (as the worker's completion callback reports it): job `failed`. */
async function failJob(t: App, id: Id<"aiJobs">) {
  const claimed = (await claim(t, id))!
  await callback(t, claimed.unit, "failed")
  expect((await job(t, id))!.state).toBe("failed")
}
const trash = async (t: App, owner: Owner, pageId: Id<"pages">) =>
  owner.mutation(api.cms.publication.softDeletePage, {
    pageId,
    expectedLifecycleGeneration: (await pageRows(t, pageId)).life
      .lifecycleGeneration,
  })

describe("Write page with AI: job list gap", () => {
  test("a translation job whose Multilingual gate is not ready is omitted from the list; the other jobs stay; refusals still fail", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const writeId = await start(owner, 1)
    await finish(t, writeId)
    const translationId = await translate(owner, await source(t, owner))
    await setModules(t, ["ai"])
    const list = await progress(owner)
    expect(list.map((row) => row.jobId)).toEqual([writeId])
    // The cancel and dismiss paths call no provider: no Multilingual gate.
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: translationId })
    for (const row of await units(t, translationId))
      if (row.workId && row.state !== "inProgress")
        await callback(t, row, "canceled")
    expect((await job(t, translationId))!.state).toBe("canceled")
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: translationId })
    ).rejects.toThrow("CMS_MODULE_NOT_READY")
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: translationId })
    ).resolves.toEqual({ pageMovedToTrash: false })
    expect((await job(t, translationId))!.reviewedAt).toBeDefined()
    await setModules(t, [])
    await expect(progress(owner)).resolves.toEqual([])
    await setModules(t, ["ai"])
    await expect(
      t
        .withIdentity({
          subject: "someone-else",
          tokenIdentifier: "someone-else",
        })
        .query(api.cms.aiJobs.pageJobProgress, {})
    ).rejects.toThrow()
  })
})

describe("Page jobs while the AI key is gone (AI module on, not ready)", () => {
  /** Removes the only API connection; the AI module stays on. */
  const removeKey = async (owner: Owner) => {
    fake.openai = false
    vi.stubEnv("OPENAI_API_KEY", "")
    await expect(start(owner, 1)).rejects.toThrow("CMS_MODULE_NOT_READY")
  }
  test("a job waiting for review stays listed and acceptable while the AI key is gone", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    const outputs = await unitOutputs(t, id)
    await removeKey(owner)
    const row = (await progress(owner)).find((entry) => entry.jobId === id)
    expect(row).toMatchObject({ state: "done", canResume: false })
    expect(row).not.toHaveProperty("resumeBlockedBy")
    const result = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
    expect(result.sections.map((section) => section.index)).toEqual([0, 1])
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0, 1] })
    ).resolves.toMatchObject({ pageId: j.pageId, saved: 2 })
    expect((await draftBlocks(t, j.pageId)).map((s) => s.id)).toEqual(
      outputs.map((o) => o.id)
    )
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    expect((await units(t, id)).every((u) => u.output === undefined)).toBe(true)
    expect(await progress(owner)).toEqual([])
  })
  test("Cancel and Dismiss work while the AI key is gone; Start and Resume still refuse", async () => {
    const done = await doneWrite(1)
    const { t, owner } = done
    const running = await start(owner, 1)
    const calls = fake.generate.mock.calls.length
    await removeKey(owner)
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: running })
    for (const row of await units(t, running))
      if (row.workId && row.state !== "inProgress")
        await callback(t, row, "canceled")
    expect((await job(t, running))!.state).toBe("canceled")
    expect((await status(t)).reservedMicros).toBe(0)
    const listed = (await progress(owner)).find((entry) => entry.jobId === running)
    expect(listed).toMatchObject({
      state: "canceled",
      canResume: false,
      resumeBlockedBy: "ai_not_ready",
    })
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: running })
    ).rejects.toThrow("CMS_MODULE_NOT_READY")
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: done.id })
    ).resolves.toEqual({ pageMovedToTrash: expect.any(Boolean) })
    expect((await job(t, done.id))!.reviewedAt).toBeDefined()
    await expect(start(owner, 1)).rejects.toThrow("CMS_MODULE_NOT_READY")
    expect(fake.generate).toHaveBeenCalledTimes(calls)
  })
  test("the list never offers Resume while the module is not ready, even when the job's own key is still there", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await cancelQueued(t, owner, id)
    const ready = (await progress(owner)).find((entry) => entry.jobId === id)!
    expect(ready.canResume).toBe(true)
    expect(ready).not.toHaveProperty("resumeBlockedBy")
    // No assistant is set up any more; the job's frozen OpenAI key stays.
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        aiRuntime: { selectedProvider: "openai", assistants: {} },
      })
    })
    await expect(start(owner, 1)).rejects.toThrow("CMS_MODULE_NOT_READY")
    const listed = (await progress(owner)).find((entry) => entry.jobId === id)
    expect(listed).toMatchObject({
      state: "canceled",
      canResume: false,
      resumeBlockedBy: "ai_not_ready",
    })
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("CMS_MODULE_NOT_READY")
    // A local job needs no API connection: the same job on a local tool
    // gets no API-key reason.
    await t.run((ctx) =>
      ctx.db.patch("aiJobs", id, {
        localRoute: { engine: "claude", model: "claude-opus-4-8", effort: "low" },
      })
    )
    expect(
      (await progress(owner)).find((entry) => entry.jobId === id)
    ).not.toHaveProperty("resumeBlockedBy")
  })
  test("a translation job is reviewed and accepted while the AI key is gone", async () => {
    const { t, owner, pageId, id } = await doneTranslation(2)
    await removeKey(owner)
    expect((await progress(owner)).map((entry) => entry.jobId)).toEqual([id])
    const result = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
    expect(result.kind).toBe("translation")
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).resolves.toMatchObject({ pageId, saved: 1 })
    expect((await pageRows(t, pageId, "fr")).draft).not.toBeNull()
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    expect((await units(t, id)).every((u) => u.output === undefined)).toBe(true)
  })
})

describe("Write page with AI: the review view shows only readable text", () => {
  const sentinels = { text: [] as string[], other: [] as string[], words: [] as string[] }
  const pmDoc = (...texts: string[]) =>
    JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: texts[0] }] },
        // Text deeper than the first level must be read as well.
        {
          type: "bulletList",
          content: texts.slice(1).map((text) => ({
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text }] },
            ],
          })),
        },
      ],
    })
  /** A valid value for a primitive with a distinctive sentinel in every leaf. */
  function build(def: Primitive, path: string): unknown {
    const n = () => sentinels.text.length + sentinels.other.length
    switch (def.kind) {
      case "text": {
        const editorial =
          (def.config as { editorial?: boolean }).editorial !== false
        const value = `${editorial ? "readable" : "internalid"}-${n()}-${path}`
        ;(editorial ? sentinels.text : sentinels.other).push(value)
        return value
      }
      case "richText": {
        const a = `readable-${n()}-${path}`
        sentinels.text.push(a)
        const b = `readable-${n()}-nested`
        sentinels.text.push(b)
        return pmDoc(a, b)
      }
      case "group": {
        const fields = def.config.fields as Record<string, Primitive>
        return Object.fromEntries(
          Object.entries(fields).map(([key, child]) => [
            key,
            build(child, `${path}.${key}`),
          ])
        )
      }
      case "list": {
        const max = (def.config as { max?: number }).max ?? 2
        return Array.from({ length: Math.min(2, max) }, (_, i) =>
          build(def.config.item as Primitive, `${path}[${i}]`)
        )
      }
      case "image": {
        const url = `/sentinel/image-${n()}.png`
        sentinels.other.push(url)
        const alt = `internalalt-${n()}`
        sentinels.other.push(alt)
        return { url, alt, width: 10, height: 10 }
      }
      case "link": {
        const url = `https://sentinel.example/link-${n()}`
        sentinels.other.push(url)
        return { type: "external", url }
      }
      case "select": {
        const options = def.config.options as string[]
        const value = options[options.length - 1]!
        sentinels.words.push(value)
        return value
      }
      default:
        return def.default
    }
  }
  const hasNonText = (def: Primitive): boolean =>
    def.kind === "group"
      ? Object.values(def.config.fields as Record<string, Primitive>).some(
          hasNonText
        )
      : def.kind === "list"
        ? true
        : def.kind !== "text" && def.kind !== "richText"
  const types = Object.entries(installedBlockDefs).filter(
    ([, def]) =>
      hasNonText(def.primary) ||
      ("items" in def && def.items !== undefined && hasNonText(def.items))
  )
  test("the guard covers every test block that has a list or a non-text field, and no text-only one", () => {
    expect(types.map(([type]) => type).filter((type) => type in ALL_FIXTURE_BLOCK_DEFS).sort())
      .toEqual(["fixture-buttons", "fixture-cards", "fixture-hero", "fixture-offer"])
  })
  test.each(types.map(([type]) => type))(
    "%s: every text value is shown and no id, variant, image path or link target",
    async (type) => {
      sentinels.text = []
      sentinels.other = []
      sentinels.words = []
      const def = installedBlockDefs[type as keyof typeof installedBlockDefs]
      const block = {
        id: `block-${type}`,
        type,
        enabled: true,
        primary: build(def.primary, "primary"),
        ...("items" in def && def.items !== undefined
          ? { items: build(def.items, "items") }
          : {}),
      }
      const { t, owner, id } = await doneWrite(1)
      const row = (await units(t, id))[0]!
      await t.run((ctx) =>
        ctx.db.patch("aiJobUnits", row._id, {
          blockType: type,
          output: block,
        } as never)
      )
      const result = await owner.query(api.cms.aiJobs.pageJobResult, {
        jobId: id,
      })
      const shown = result.sections[0]!.fields.map((field) => field.text)
      const all = shown.join("\n")
      for (const text of sentinels.text) expect(all).toContain(text)
      for (const other of sentinels.other) expect(all).not.toContain(other)
      for (const word of sentinels.words)
        expect(all).not.toMatch(new RegExp(`\\b${word}\\b`))
      expect(all).not.toContain("sentinel")
      expect(all).not.toContain('"type"')
      expect(all).not.toContain("/block-placeholders/")
    }
  )
  test("a section with buttons: they show their labels, not ids, variants, link kinds or image paths", async () => {
    const { t, owner, id } = await doneWrite(1)
    const row = (await units(t, id))[0]!
    const button = (label: string, uuid: string, variant: string) => ({
      id: uuid,
      label,
      link: { type: "none" },
      variant,
      withIcon: false,
      icon: { url: "/block-placeholders/placeholder.png", width: 1, height: 1 },
      enabled: true,
    })
    await t.run((ctx) =>
      ctx.db.patch("aiJobUnits", row._id, {
        blockType: fixtureHeroType,
        output: {
          id: "hero-1",
          type: fixtureHeroType,
          enabled: true,
          primary: {
            heading: "",
            eyebrow: "MONTRÉAL",
            description: pmDoc("Web design and development."),
            image: { url: "/block-placeholders/placeholder.png", width: 1, height: 1, alt: "" },
          },
          items: [
            button("Let's Talk", "42ad13b8-e18d-404d-bfaf-8ab892caeec8", "primary"),
            button("View Work", "80b515d9-1111-4222-8333-944444444444", "outline"),
          ],
        },
      } as never)
    )
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    const items = result.sections[0]!.fields.find((f) => f.label === "Items")!
    expect(items.text).toBe("Let's Talk\nView Work")
    const all = result.sections[0]!.fields.map((f) => f.text).join("\n")
    expect(all).not.toMatch(/42ad13b8|80b515d9|outline|placeholder\.png|none/)
  })
})

describe("Write page with AI: pageJobResult", () => {
  test("returns every saved section in order with its full text, uncut", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    const long = "word ".repeat(80).trim()
    const rows = await units(t, id)
    await t.run(async (ctx) => {
      const output = rows[0]!.output as { primary: Record<string, unknown> }
      await ctx.db.patch("aiJobUnits", rows[0]!._id, {
        output: { ...output, primary: { ...output.primary, note: long } },
      } as never)
    })
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    expect(result).toMatchObject({
      jobId: id,
      pageId: j.pageId,
      title: "A service",
      locale: "en",
      pageAvailable: true,
    })
    expect(result.sections.map((s) => s.index)).toEqual([0, 1])
    expect(result.sections[0]).toMatchObject({
      blockType: fixtureFormType,
      purpose: "Section 1",
    })
    const eyebrow = result.sections[0]!.fields.find((f) => f.text === long)
    expect(eyebrow).toBeDefined()
    expect(long.length).toBeGreaterThan(240)
    expect(
      result.sections.every((s) =>
        s.fields.every((f) => f.label && f.text.length > 0)
      )
    ).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/costMicros|estimateMicros/)
  })
  test("refuses unreviewable output and returns a closed result for a reviewed write", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const running = await start(owner, 1)
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: running })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await failJob(t, running)
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: running })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: running })
    const translation = await translate(owner, await source(t, owner))
    await t.run((ctx) => ctx.db.patch("aiJobs", translation, { state: "done" }))
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: translation })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: translation })

    const done = await doneWrite(1)
    vi.setSystemTime((await job(done.t, done.id))!.expiresAt)
    await expect(
      done.owner.query(api.cms.aiJobs.pageJobResult, { jobId: done.id })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    const reviewed = await doneWrite(1)
    await reviewed.owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: reviewed.id,
      chosen: [0],
    })
    await expect(
      reviewed.owner.query(api.cms.aiJobs.pageJobResult, { jobId: reviewed.id })
    ).resolves.toEqual({ jobId: reviewed.id, kind: "write", pageId: reviewed.j.pageId, title: reviewed.j.title, locale: reviewed.j.locale, pageAvailable: true, closed: true, sections: [] })
  })
  test("pageAvailable is false once the page is in Trash", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    await trash(t, owner, j.pageId)
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    expect(result.pageAvailable).toBe(false)
    expect(result.sections).toHaveLength(1)
  })
})

describe("Write page with AI: acceptPageJob", () => {
  test("ADR-0015 B3: Accept clears the job's copies after the save succeeds, and a refused Accept keeps them", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    const rows = await pageRows(t, j.pageId)
    // A refused Accept (the page has no draft row and no base) keeps the copies.
    await owner.mutation(api.cms.publication.discardLocaleDraft, {
      pageId: j.pageId,
      locale: "en",
      expectedDraftGeneration: rows.states[0]!.draftGeneration,
      expectedLifecycleGeneration: rows.life.lifecycleGeneration,
    })
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_SOURCE_UNAVAILABLE")
    expect((await units(t, id)).every((u) => u.output !== undefined)).toBe(true)
    // An Accept that saves clears every unit copy.
    const fresh = await doneWrite(2)
    await fresh.owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: fresh.id,
      chosen: [0, 1],
    })
    const after = await units(fresh.t, fresh.id)
    expect(after).toHaveLength(2)
    expect(after.every((u) => u.output === undefined)).toBe(true)
  })
  test("all chosen: the draft holds exactly those sections in outline order, title and meta unchanged, nothing published, job reviewed", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    const before = (await pageRows(t, j.pageId)).draft!
    const outputs = await unitOutputs(t, id)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [1, 0],
      })
    ).resolves.toMatchObject({ pageId: j.pageId, saved: 2 })
    const after = await pageRows(t, j.pageId)
    const content = after.draft!.content as Record<string, unknown>
    const beforeContent = before.content as Record<string, unknown>
    expect((content.blocks as { id: string }[]).map((s) => s.id)).toEqual(
      outputs.map((o) => o.id)
    )
    expect(content.title).toBe(beforeContent.title)
    expect(content.metaTitle).toBe(beforeContent.metaTitle)
    expect(content.metaDescription).toBe(beforeContent.metaDescription)
    expect(after.draft!.slug).toBe(before.slug)
    expect(after.states).toHaveLength(1)
    expect(after.states[0]).toMatchObject({
      draftGeneration: j.draftGeneration + 1,
      publicGeneration: 0,
      hasCurrentSnapshot: false,
    })
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    expect(await progress(owner)).toEqual([])
  })
  test("a subset keeps only the chosen sections", async () => {
    const { t, owner, id, j } = await doneWrite(3)
    const outputs = await unitOutputs(t, id)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [2, 0],
      })
    ).resolves.toMatchObject({ saved: 2 })
    expect((await draftBlocks(t, j.pageId)).map((s) => s.id)).toEqual([
      outputs[0]!.id,
      outputs[2]!.id,
    ])
  })
  test("sections the owner saved while the job ran stay first; the chosen ones are appended", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    const outputs = await unitOutputs(t, id)
    const own = { ...outputs[0]!, id: "owner-written-section" }
    await ownerSave(t, owner, j.pageId, { blocks: [own] })
    await owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: id,
      chosen: [0, 1],
    })
    expect((await draftBlocks(t, j.pageId)).map((s) => s.id)).toEqual([
      "owner-written-section",
      outputs[0]!.id,
      outputs[1]!.id,
    ])
  })
  test("a second call returns saved 0 and changes nothing", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    await owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: id,
      chosen: [0],
    })
    const once = await pageRows(t, j.pageId)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [1] })
    ).resolves.toEqual({ pageId: j.pageId, saved: 0 })
    expect(await pageRows(t, j.pageId)).toEqual(once)
  })
  test("an expired job is refused with AI_JOB_EXPIRED and writes no section", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    vi.setSystemTime(j.expiresAt)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_EXPIRED")
    expect(await draftBlocks(t, j.pageId)).toEqual([])
  })
  test("a running or failed job is not reviewable", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await failJob(t, id)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
  })
  test("a trashed or archived page refuses through the save and the job stays reviewable", async () => {
    for (const how of ["trash", "archive"] as const) {
      const { t, owner, id, j } = await doneWrite(1)
      const generation = (await pageRows(t, j.pageId)).life.lifecycleGeneration
      if (how === "trash") await trash(t, owner, j.pageId)
      else
        await owner.mutation(api.cms.publication.archivePage, {
          pageId: j.pageId,
          expectedLifecycleGeneration: generation,
        })
      await expect(
        owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
      ).rejects.toThrow("PAGE_PUBLICATION_LIFECYCLE_STALE")
      expect((await job(t, id))!.reviewedAt).toBeUndefined()
      expect(await draftBlocks(t, j.pageId)).toEqual([])
    }
  })
  test("empty, duplicate and unknown choices are refused", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    for (const chosen of [[], [0, 0], [5], [-1], [0, 1, 2, 3, 4, 5, 6, 7, 8]])
      await expect(
        owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen })
      ).rejects.toThrow("AI_JOB_INPUT_INVALID")
    expect((await job(t, id))!.reviewedAt).toBeUndefined()
    expect(await draftBlocks(t, j.pageId)).toEqual([])
  })
  test("an archived block type refuses through the save; nothing is written and the job stays reviewable", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    archiveBlockTypes(fixtureFormType)
    const before = await pageRows(t, j.pageId)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("Archived Block Type")
    expect(await pageRows(t, j.pageId)).toEqual(before)
    expect((await job(t, id))!.reviewedAt).toBeUndefined()
  })
  test("an archived block written for an empty French version is refused although the English version holds it", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), locale: "fr" } })
    await finish(t, id)
    const { pageId } = (await job(t, id))!
    await ownerSave(t, owner, pageId, { title: "English", blocks: [createSampleBlock(fixtureFormType)] })
    archiveBlockTypes(fixtureFormType)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("Archived Block Type")
    expect(await draftBlocks(t, pageId, "fr")).toEqual([])
    expect((await job(t, id))!.reviewedAt).toBeUndefined()
  })
  test("another language's draft and state are unchanged; load, accept, load round trip validates", async () => {
    const { t, owner, id, j } = await doneWrite(2)
    await ownerSave(t, owner, j.pageId, { locale: "fr", title: "Titre fr" })
    const fr = (await pageRows(t, j.pageId, "fr")).draft
    const frState = (await pageRows(t, j.pageId)).states.find(
      (state) => state.locale === "fr"
    )
    const loaded = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    expect((loaded!.page.content!.en as { blocks: unknown[] }).blocks).toEqual(
      []
    )
    await owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: id,
      chosen: [0, 1],
    })
    expect((await pageRows(t, j.pageId, "fr")).draft).toEqual(fr)
    expect(
      (await pageRows(t, j.pageId)).states.find((s) => s.locale === "fr")
    ).toEqual(frState)
    const reloaded = await owner.query(api.cms.pages.getForEdit, {
      id: j.pageId,
    })
    expect(
      (reloaded!.page.content!.en as { blocks: unknown[] }).blocks
    ).toHaveLength(2)
    // The editor can save what it loaded: the accepted draft validates.
    await ownerSave(t, owner, j.pageId, { title: "Edited after accept" })
  })
})

/** Publish the job's page in English (it is made the home page first). */
async function publishJobPage(t: App, owner: Owner, pageId: Id<"pages">) {
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { homePageId: pageId })
  })
  const rows = await pageRows(t, pageId)
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId,
    locale: "en",
    expectedDraftGeneration: rows.states[0]!.draftGeneration,
    expectedSharedDraftGeneration: rows.shared.generation,
    expectedPublicGeneration: 0,
    expectedLifecycleGeneration: rows.life.lifecycleGeneration,
    expectedReleaseGeneration: 0,
  })
}

function ownerWrittenSection(output: { id: string }) {
  const block = output as { id: string; primary: Record<string, unknown> }
  return {
    ...block,
    id: "owner-written-section",
    primary: {
      ...block.primary,
      actionLabel: "Send",
      heading: JSON.stringify(buildPMDocForContract("Owner section", {
        contract: "title", heading: { role: "blockTitle" },
      })),
    },
  }
}

describe("Write page with AI: accept works whether or not the working draft row exists", () => {
  const cases: [
    string,
    (c: { t: App; owner: Owner; pageId: Id<"pages"> }) => Promise<void>,
  ][] = [
    ["owner save, then publish", async (c) => publishJobPage(c.t, c.owner, c.pageId)],
    [
      "publish, then a shared-only save",
      async (c) => {
        await publishJobPage(c.t, c.owner, c.pageId)
        const rows = await pageRows(c.t, c.pageId)
        expect(rows.draft).toBeNull()
        await c.owner.mutation(api.cms.publication.saveEditorDraft, {
          pageId: c.pageId,
          expectedLifecycleGeneration: rows.life.lifecycleGeneration,
          shared: {
            expectedGeneration: rows.shared.generation,
            seo: { noIndex: true } as never,
          },
        })
      },
    ],
    [
      "publish, then withdraw",
      async (c) => {
        await publishJobPage(c.t, c.owner, c.pageId)
        // Historical private Home: ordinary Home withdrawal is now refused.
        await c.t.run(async (ctx) => {
          const state = (await ctx.db.query("pageLocalePublicationStates")
            .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", c.pageId).eq("locale", "en")).unique())!
          await ctx.db.patch("pageLocalePublicationStates", state._id, {
            publicGeneration: state.publicGeneration + 1,
            hasCurrentSnapshot: false, currentSnapshotId: undefined,
            currentReleaseId: undefined, currentPath: undefined,
            currentPublishedAt: undefined, pageType: undefined, publicSince: undefined,
          })
        })
      },
    ],
    ["no publication: the draft row is there (control)", async () => {}],
  ]
  test.each(cases)("%s", async (name, between) => {
    const { t, owner, id, j } = await doneWrite(2)
    const outputs = await unitOutputs(t, id)
    const own = ownerWrittenSection(outputs[0]!)
    await ownerSave(t, owner, j.pageId, { blocks: [own], title: "Owner title" })
    const pre = (await pageRows(t, j.pageId)).draft!
    await between({ t, owner, pageId: j.pageId })
    const hasRow = (await pageRows(t, j.pageId)).draft !== null
    expect(hasRow).toBe(name.startsWith("no publication"))
    const before = (await pageRows(t, j.pageId)).states[0]!
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [1, 0],
      })
    ).resolves.toMatchObject({ pageId: j.pageId, saved: 2 })
    const after = await pageRows(t, j.pageId)
    const content = after.draft!.content as Record<string, unknown>
    const preContent = pre.content as Record<string, unknown>
    expect((content.blocks as { id: string }[]).map((s) => s.id)).toEqual([
      "owner-written-section",
      outputs[0]!.id,
      outputs[1]!.id,
    ])
    expect((content.blocks as unknown[])[0]).toEqual(
      (preContent.blocks as unknown[])[0]
    )
    expect(content.title).toBe("Owner title")
    expect(content.metaTitle).toBe(preContent.metaTitle)
    expect(content.metaDescription).toBe(preContent.metaDescription)
    // Address untouched; Accept never publishes.
    expect(after.draft!.slug).toBe(pre.slug)
    expect(after.draft!.addressAllocation).toEqual(pre.addressAllocation)
    const publication = (state: typeof before) => ({
      publicGeneration: state.publicGeneration,
      currentSnapshotId: state.currentSnapshotId,
      hasCurrentSnapshot: state.hasCurrentSnapshot,
      currentPath: state.currentPath,
    })
    expect(publication(after.states[0]!)).toEqual(publication(before))
    expect((await job(t, id))!.reviewedAt).toBeDefined()
  })
  test("neither a draft row nor a base: refused, nothing written, the job stays reviewable", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    const rows = await pageRows(t, j.pageId)
    await owner.mutation(api.cms.publication.discardLocaleDraft, {
      pageId: j.pageId,
      locale: "en",
      expectedDraftGeneration: rows.states[0]!.draftGeneration,
      expectedLifecycleGeneration: rows.life.lifecycleGeneration,
    })
    const before = await pageRows(t, j.pageId)
    expect(before.draft).toBeNull()
    expect(before.states[0]!.draftBaseSnapshotId).toBeUndefined()
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_SOURCE_UNAVAILABLE")
    expect(await pageRows(t, j.pageId)).toEqual(before)
    expect((await job(t, id))!.reviewedAt).toBeUndefined()
  })
})

describe("Write page with AI: the Dismiss preview equals what Dismiss does", () => {
  type Ctx = { t: App; owner: Owner; pageId: Id<"pages"> }
  const jobStates: [
    string,
    () => Promise<{ t: App; owner: Owner; id: Id<"aiJobs"> }>,
  ][] = [
    [
      "done",
      async () => {
        const { t, owner, id } = await doneWrite(1)
        return { t, owner, id }
      },
    ],
    [
      "expired",
      async () => {
        const { t, owner, id } = await doneWrite(1)
        return { t, owner, id }
      },
    ],
  ]
  const menuNav = (pageId: Id<"pages">) => [
    {
      id: "job-page-link",
      label: { en: "Job page" },
      target: { type: "internal" as const, pageId },
    },
  ]
  // [name, apply, Trash expected]
  const situations: [string, (c: Ctx) => Promise<void>, boolean][] = [
    ["untouched", async () => {}, true],
    [
      "linked in a live menu",
      async (c) => {
        await c.owner.mutation(api.cms.menus.saveCanonical, {
          slug: "primary",
          locale: "en",
          nav: menuNav(c.pageId) as never,
        })
      },
      false,
    ],
    [
      "linked only in a menu that was deleted",
      async (c) => {
        const saved = await c.owner.mutation(api.cms.menus.saveCanonical, {
          slug: "primary",
          locale: "en",
          nav: menuNav(c.pageId) as never,
        })
        await c.owner.mutation(api.cms.menus.softDelete, { id: saved.id })
      },
      true,
    ],
    [
      "set as the home page",
      async (c) => {
        // No public mutation names an arbitrary page as home; set the raw setting.
        await c.t.run(async (ctx) => {
          const settings = (await ctx.db.query("siteSettings").first())!
          await ctx.db.patch("siteSettings", settings._id, {
            homePageId: c.pageId,
          })
        })
      },
      false,
    ],
    [
      "named as the parent of another page",
      async (c) => {
        await c.owner.mutation(api.cms.pages.create, {
          pageType: "page",
          status: "draft",
          slug: "child",
          title: "Child",
          parentId: c.pageId,
          content: { en: { title: "Child", blocks: [] } },
        })
      },
      true,
    ],
    [
      "the target of a redirect",
      async (c) => {
        await setModules(c.t, ["ai", "redirects"])
        // An existing redirect may outlive publication; admission no longer
        // permits owners to create one pointing at this unpublished job page.
        await c.t.run((ctx) => ctx.db.insert("redirects", {
          locale: "en", fromPath: "/old-address", toPageId: c.pageId,
          statusCode: 301, origin: "manual", createdAt: 1, updatedAt: 1,
        }))
      },
      true,
    ],
    [
      "the owner saved a draft",
      async (c) => {
        await ownerSave(c.t, c.owner, c.pageId, { title: "Owner changed" })
      },
      false,
    ],
    [
      "published",
      async (c) => {
        await publishJobPage(c.t, c.owner, c.pageId)
      },
      false,
    ],
  ]
  describe.each(jobStates)("%s job", (state, make) => {
    test.each(situations)(
      "%s",
      async (_name, apply, expectTrash) => {
        const { t, owner, id } = await make()
        const pageId = (await job(t, id))!.pageId
        await apply({ t, owner, pageId })
        // The deadline passes after the page situation was set up.
        if (state === "expired")
          vi.setSystemTime((await job(t, id))!.expiresAt)
        // The job list never fails, whatever the page situation.
        const row = (await progress(owner)).find((r) => r.jobId === id)!
        const result = await owner.mutation(api.cms.aiJobs.dismissPageJob, {
          jobId: id,
        })
        expect(row.dismissMovesPageToTrash).toBe(result.pageMovedToTrash)
        expect(result.pageMovedToTrash).toBe(expectTrash)
        expect((await pageRows(t, pageId)).life.lifecycleState).toBe(
          result.pageMovedToTrash ? "trashed" : "active"
        )
        expect((await job(t, id))!.reviewedAt).toBeDefined()
        expect(await progress(owner)).toEqual([])
      }
    )
  })
  test("running and canceling jobs report false and Dismiss refuses", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    expect((await progress(owner))[0]!.dismissMovesPageToTrash).toBe(false)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await claim(t, id)
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("canceling")
    expect((await progress(owner))[0]!.dismissMovesPageToTrash).toBe(false)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
  })
})

describe("Write page with AI: dismissPageJob", () => {
  test("ADR-0015 B3: Dismiss clears a write job's unit copies (every job kind)", async () => {
    const { t, owner, id } = await doneWrite(2)
    expect((await units(t, id)).every((u) => u.output !== undefined)).toBe(true)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    const rows = await units(t, id)
    expect(rows).toHaveLength(2)
    expect(rows.every((u) => u.output === undefined && u.input === undefined)).toBe(
      true
    )
    expect((await job(t, id))!.reviewedAt).toBeDefined()
  })
  test("ADR-0015 B3: Dismiss of a failed write job leaves no brief or prompt fields", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    await failJob(t, id)
    const before = (await job(t, id))!
    expect(before.brief).toBeDefined()
    expect(before.systemPrompt).toBeDefined()
    expect((await units(t, id)).some((u) => u.purpose !== undefined)).toBe(true)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    const after = (await job(t, id))!
    expect(after.state).toBe("failed")
    for (const field of [
      "brief",
      "sourcePage",
      "suggestion",
      "systemPrompt",
      "assistantInstructions",
      "userPromptTemplate",
      "brandVoice",
      "siteFacts",
    ] as const)
      expect(after[field]).toBeUndefined()
    for (const unit of await units(t, id)) {
      expect(unit.input).toBeUndefined()
      expect(unit.output).toBeUndefined()
      expect(unit.purpose).toBeUndefined()
    }
  })
  test("an untouched page goes to Trash, the job is cleared", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: true })
    expect((await pageRows(t, j.pageId)).life.lifecycleState).toBe("trashed")
    expect(await progress(owner)).toEqual([])
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: false })
  })
  const touches: [
    string,
    (c: Awaited<ReturnType<typeof doneWrite>>) => Promise<void>,
  ][] = [
    [
      "the owner's draft save",
      async ({ t, owner, j }) => {
        await ownerSave(t, owner, j.pageId, { title: "Owner changed" })
      },
    ],
    [
      "a shared-draft save",
      async ({ t, owner, j }) => {
        const rows = await pageRows(t, j.pageId)
        await owner.mutation(api.cms.publication.saveEditorDraft, {
          pageId: j.pageId,
          expectedLifecycleGeneration: rows.life.lifecycleGeneration,
          shared: {
            expectedGeneration: rows.shared.generation,
            seo: { noIndex: true } as never,
          },
        })
      },
    ],
    [
      "a second language's draft",
      async ({ t, owner, j }) => {
        await ownerSave(t, owner, j.pageId, { locale: "fr", title: "Titre" })
      },
    ],
    [
      "publish",
      async ({ t, owner, j }) => {
        await t.run(async (ctx) => {
          const settings = (await ctx.db.query("siteSettings").first())!
          await ctx.db.patch("siteSettings", settings._id, {
            homePageId: j.pageId,
          })
        })
        const rows = await pageRows(t, j.pageId)
        await owner.mutation(api.cms.publication.publishLocale, {
          pageId: j.pageId,
          locale: "en",
          expectedDraftGeneration: rows.states[0]!.draftGeneration,
          expectedSharedDraftGeneration: rows.shared.generation,
          expectedPublicGeneration: 0,
          expectedLifecycleGeneration: rows.life.lifecycleGeneration,
          expectedReleaseGeneration: 0,
        })
      },
    ],
    [
      "archive then restore",
      async ({ t, owner, j }) => {
        await owner.mutation(api.cms.publication.archivePage, {
          pageId: j.pageId,
          expectedLifecycleGeneration: (await pageRows(t, j.pageId)).life
            .lifecycleGeneration,
        })
        await owner.mutation(api.cms.publication.restorePage, {
          pageId: j.pageId,
          expectedLifecycleGeneration: (await pageRows(t, j.pageId)).life
            .lifecycleGeneration,
        })
      },
    ],
    [
      "a job row without the two Start fields",
      async ({ t, id }) => {
        await t.run((ctx) =>
          ctx.db.patch("aiJobs", id, {
            startLifecycleGeneration: undefined,
            startSharedDraftGeneration: undefined,
          })
        )
      },
    ],
  ]
  test.each(touches)("the page stays after %s", async (_name, touch) => {
    const context = await doneWrite(1)
    await touch(context)
    expect((await progress(context.owner))[0]!.dismissMovesPageToTrash).toBe(
      false
    )
    await expect(
      context.owner.mutation(api.cms.aiJobs.dismissPageJob, {
        jobId: context.id,
      })
    ).resolves.toEqual({ pageMovedToTrash: false })
    expect(
      (await pageRows(context.t, context.j.pageId)).life.lifecycleState
    ).toBe("active")
    expect(await progress(context.owner)).toEqual([])
  })
  test("a translation job's progress row never says Trash", async () => {
    const { t, owner } = await setup({ multilingual: true })
    await translate(owner, await source(t, owner))
    expect((await progress(owner))[0]).toMatchObject({
      kind: "translation",
      dismissMovesPageToTrash: false,
    })
  })
  test("a page already in Trash: the job is cleared, false, no throw", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    await trash(t, owner, j.pageId)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: false })
    expect((await job(t, id))!.reviewedAt).toBeDefined()
  })
  test("canceled and failed jobs can be dismissed; a running one cannot", async () => {
    const { t, owner } = await setup()
    const running = await start(owner, 2)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: running })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await cancelQueued(t, owner, running)
    expect((await job(t, running))!.state).toBe("canceled")
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: running })
    ).resolves.toEqual({ pageMovedToTrash: true })
    const failing = await start(owner, 1)
    await failJob(t, failing)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: failing })
    ).resolves.toMatchObject({ pageMovedToTrash: true })
  })
  test("a translation job never trashes its page", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    const id = await translate(owner, pageId)
    await cancelQueued(t, owner, id)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: false })
    expect((await pageRows(t, pageId)).life.lifecycleState).toBe("active")
  })
  test("a dismissed job cannot be resumed", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    await cancelQueued(t, owner, id)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("AI_JOB_NOT_RESUMABLE")
  })
  test("the address of a dismissed job page can be used by a new job (record the outcome)", async () => {
    const { t, owner } = await setup()
    const first = await start(owner, 1)
    await cancelQueued(t, owner, first)
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: first })
    ).resolves.toEqual({ pageMovedToTrash: true })
    const again = await owner.mutation(api.cms.aiJobs.startPageJob, {
      input: writeInput(1),
    })
    const page = await t.run((ctx) =>
      ctx.db
        .get("aiJobs", again)
        .then((row) => ctx.db.get("pages", row!.pageId))
    )
    // Address reuse result: Start accepted the same address after Trash.
    expect(page!.slug).toBe(SLUG_ONE)
  })
})

describe("Write page with AI: async orders", () => {
  test("Cancel, then the worker's late completion, then dismiss: one consistent state, reservation released once", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    const claimed = (await claim(t, id))!
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("canceling")
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await callback(t, claimed.unit, "failed")
    expect((await job(t, id))!.state).toBe("canceled")
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: true })
    // A repeated late callback changes nothing.
    await callback(t, claimed.unit, "failed")
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await job(t, id))!.state).toBe("canceled")
    const reservations = await t.run((ctx) =>
      ctx.db.query("aiSpendingJobReservations").collect()
    )
    expect(reservations.map((r) => r.state)).toEqual(["released"])
  })
  test("accept racing the 7-day expiry ends in one state: either saved, or expired with nothing written", async () => {
    const { t, owner, id, j } = await doneWrite(1)
    vi.setSystemTime(j.expiresAt - 1)
    await owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: id,
      chosen: [0],
    })
    // The deadline passes after Accept: the expiry really runs and the
    // sections Accept saved stay in the draft.
    vi.setSystemTime(j.expiresAt)
    await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("expired")
    expect((await draftBlocks(t, j.pageId)).length).toBe(1)
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    expect((await status(t)).reservedMicros).toBe(0)

    const late = await doneWrite(1)
    vi.setSystemTime(late.j.expiresAt)
    await late.t.mutation(internal.cms.aiJobs.expireJob, { jobId: late.id })
    await expect(
      late.owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: late.id,
        chosen: [0],
      })
    ).rejects.toThrow("AI_JOB_EXPIRED")
    expect(await draftBlocks(late.t, late.j.pageId)).toEqual([])
    expect((await status(late.t)).reservedMicros).toBe(0)
  })
})

// ---- Translate page with AI: server side (start, review, accept, dismiss) ----
const translationInput = (
  pageId: Id<"pages">,
  sourceLocale = "en",
  targetLocale = "fr"
) => ({ kind: "translation" as const, pageId, sourceLocale, targetLocale })
const startTranslation = (owner: Owner, pageId: Id<"pages">, target = "fr") =>
  owner.mutation(api.cms.aiJobs.startPageJob, {
    input: translationInput(pageId, "en", target),
  })
/** Puts a section with `paragraphs` rich-text paragraphs on the English draft. */
async function giveSource(t: App, pageId: Id<"pages">, paragraphs = 1) {
  const sample = asFixtureHero(createSampleBlock(fixtureHeroType))
  const description = JSON.stringify({
    type: "doc",
    content: Array.from({ length: paragraphs }, (_, index) => ({
      type: "paragraph",
      content: [{ type: "text", text: `Paragraph ${index}` }],
    })),
  })
  await t.run(async (ctx) => {
    const draft = (await ctx.db
      .query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", "en")
      )
      .unique())!
    if (draft.pageType !== "page") throw new Error("Expected Page fixture")
    await ctx.db.patch("pageLocaleDrafts", draft._id, {
      content: {
        ...draft.content,
        blocks: [fixtureAsBlock({ ...sample, primary: { ...sample.primary, description } })],
      },
    })
  })
}
async function doneTranslation(paragraphs = 1) {
  fake.text = "Traduit"
  const { t, owner } = await setup({ multilingual: true })
  const pageId = await source(t, owner, "Source title")
  if (paragraphs > 0) await giveSource(t, pageId, paragraphs)
  const id = await startTranslation(owner, pageId)
  await finish(t, id)
  return { t, owner, pageId, id, j: (await job(t, id))! }
}
/** Gives every section of a done job's suggestion (and its stored draft) a presentation choice. */
const chooseInSuggestion = (t: App, id: Id<"aiJobs">, choice: unknown) =>
  t.run(async (ctx) => {
    const j = (await ctx.db.get("aiJobs", id))!
    const mark = (blocks: object[]) =>
      blocks.map((block) => ({ ...block, presentationIdV1: choice }))
    const draft = j.suggestion!.draft as { blocks: object[] }
    await ctx.db.patch("aiJobs", id, {
      suggestion: {
        ...j.suggestion!,
        blocks: mark(j.suggestion!.blocks),
        draft: { ...draft, blocks: mark(draft.blocks) },
      },
    } as never)
  })
const jobCount = (t: App) =>
  t.run(async (ctx) => (await ctx.db.query("aiJobs").collect()).length)

describe("Translate page with AI: Start", () => {
  test("any language of this site works; a language the site does not have is refused; same language is refused", async () => {
    const { t, owner } = await setup({ multilingual: true })
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        enabledLocales: ["en", "fr", "de"],
      })
    })
    const pageId = await source(t, owner)
    const id = await startTranslation(owner, pageId, "de")
    expect((await job(t, id))!).toMatchObject({
      sourceLocale: "en",
      targetLocale: "de",
      locale: "de",
      targetDraftGeneration: 0,
    })
    await cancelQueued(t, owner, id)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    await expect(startTranslation(owner, pageId, "es")).rejects.toThrow(
      "LOCALE_NOT_ENABLED"
    )
    await expect(
      owner.mutation(api.cms.aiJobs.startPageJob, {
        input: translationInput(pageId, "zz", "fr"),
      })
    ).rejects.toThrow("LOCALE_NOT_ENABLED")
    await expect(
      owner.mutation(api.cms.aiJobs.startPageJob, {
        input: translationInput(pageId, "en", "en"),
      })
    ).rejects.toThrow("AI_JOB_INPUT_INVALID")
    expect(await jobCount(t)).toBe(1)
  })
  test("a language where the content type is switched to one language is refused by Start; no job", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })
    await expect(startTranslation(owner, pageId)).rejects.toThrow(
      "CONTENT_TYPE_TRANSLATION_OFF"
    )
    expect(await jobCount(t)).toBe(0)
  })
  test("a target language that already has content is refused by Start; no job, no reservation", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner, "Source", { withFrench: true })
    await giveSource(t, pageId, 1)
    await ownerSave(t, owner, pageId, { locale: "fr", blocks: await draftBlocks(t, pageId, "en") })
    await expect(startTranslation(owner, pageId)).rejects.toThrow(
      "AI_JOB_TARGET_HAS_CONTENT"
    )
    expect(await jobCount(t)).toBe(0)
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("a language with a state row but no draft and no snapshot is still Not translated", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    await t.run((ctx) =>
      ctx.db.insert("pageLocalePublicationStates", {
        pageId,
        locale: "fr",
        draftGeneration: 3,
        publicGeneration: 0,
        releaseGeneration: 0,
        hasCurrentSnapshot: false,
        updatedAt: 1,
      })
    )
    const id = await startTranslation(owner, pageId)
    expect((await job(t, id))!.targetDraftGeneration).toBe(3)
  })
  test("a source with no content is refused; a source over 60 segments is refused before any reservation", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const frenchOnly = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      title: "Seulement",
      slug: "seulement",
      content: { fr: { title: "Seulement", blocks: [] } },
    })
    await expect(startTranslation(owner, frenchOnly)).rejects.toThrow(
      "AI_JOB_SOURCE_UNAVAILABLE"
    )
    const big = await source(t, owner, "Big")
    await giveSource(t, big, 70)
    await expect(startTranslation(owner, big)).rejects.toThrow(
      "AI_JOB_SOURCE_TOO_LARGE"
    )
    expect(await jobCount(t)).toBe(0)
    expect((await status(t)).reservedMicros).toBe(0)
  })
})

describe("Translate page with AI: the picture's alt text", () => {
  const ALT_ADDRESS = "blocks[0].primary.image.alt"
  const SOURCE_ALT = "Person standing in a creative studio"
  type HeroImage = Record<string, unknown> & { alt?: string }
  type HeroRow = { id: string; primary: { image: HeroImage } }
  /** Sets the alt text of the English Hero picture that `giveSource` added. */
  const setSourceAlt = (t: App, pageId: Id<"pages">, alt: string) =>
    t.run(async (ctx) => {
      const draft = (await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", "en")
        )
        .unique())!
      if (draft.pageType !== "page") throw new Error("Expected Page fixture")
      const [hero] = draft.content.blocks as unknown as HeroRow[]
      await ctx.db.patch("pageLocaleDrafts", draft._id, {
        content: {
          ...draft.content,
          blocks: [
            { ...hero!, primary: { ...hero!.primary, image: { ...hero!.primary.image, alt } } },
          ] as never,
        },
      })
    })
  /** A fresh site whose English Hero has `paragraphs` paragraphs and this alt text. */
  const englishHero = async (alt: string, paragraphs = 1) => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner, "Source title")
    await giveSource(t, pageId, paragraphs)
    await setSourceAlt(t, pageId, alt)
    return { t, owner, pageId }
  }
  const pictureWithoutAlt = (image: HeroImage) =>
    Object.fromEntries(Object.entries(image).filter(([key]) => key !== "alt"))
  const heroImage = async (t: App, pageId: Id<"pages">, locale: string) =>
    ((await draftBlocks(t, pageId, locale)) as unknown as HeroRow[])[0]!.primary
      .image

  test("Start: a filled alt is one unit with that alt as input and raises the estimate and reservation", async () => {
    const startWith = async (alt: string) => {
      const { t, owner, pageId } = await englishHero(alt)
      const id = await startTranslation(owner, pageId)
      return {
        j: (await job(t, id))!,
        rows: await units(t, id),
        reserved: (await status(t)).reservedMicros,
      }
    }
    const filled = await startWith(SOURCE_ALT)
    const empty = await startWith("")
    expect(
      filled.rows
        .filter((row) => row.address === ALT_ADDRESS)
        .map(({ segmentKind, input }) => ({ segmentKind, input }))
    ).toEqual([{ segmentKind: "text", input: SOURCE_ALT }])
    expect(empty.rows.some((row) => row.address?.endsWith(".image.alt"))).toBe(
      false
    )
    expect(filled.rows).toHaveLength(empty.rows.length + 1)
    expect(filled.j.estimateMicros).toBeGreaterThan(empty.j.estimateMicros)
    expect(filled.reserved).toBe(filled.j.estimateMicros)
    expect(empty.reserved).toBe(empty.j.estimateMicros)
  })

  test("Start: an alt of 5,000 UTF-16 code units starts; 5,001 is refused with no job and no reservation", async () => {
    const atLimit = "😀".repeat(2_500)
    expect(atLimit.length).toBe(5_000)
    const ok = await englishHero(atLimit)
    const id = await startTranslation(ok.owner, ok.pageId)
    expect(
      (await units(ok.t, id)).find((row) => row.address === ALT_ADDRESS)?.input
    ).toBe(atLimit)
    const over = await englishHero(`${atLimit}a`)
    await expect(startTranslation(over.owner, over.pageId)).rejects.toThrow(
      "AI_JOB_SOURCE_TOO_LARGE"
    )
    expect(await jobCount(over.t)).toBe(0)
    expect((await status(over.t)).reservedMicros).toBe(0)
  })

  test("Start: a filled alt counts toward the 60-segment limit; 60 starts and 61 is refused with no job and no reservation", async () => {
    // Count the page's segments without the alt text at one paragraph.
    const probe = await englishHero("", 1)
    const probeId = await startTranslation(probe.owner, probe.pageId)
    const base = (await units(probe.t, probeId)).length
    const paragraphs = 60 - base + 1
    const sixty = await englishHero("", paragraphs)
    const sixtyId = await startTranslation(sixty.owner, sixty.pageId)
    expect(await units(sixty.t, sixtyId)).toHaveLength(60)
    const sixtyOne = await englishHero(SOURCE_ALT, paragraphs)
    await expect(
      startTranslation(sixtyOne.owner, sixtyOne.pageId)
    ).rejects.toThrow("AI_JOB_SOURCE_TOO_LARGE")
    expect(await jobCount(sixtyOne.t)).toBe(0)
    expect((await status(sixtyOne.t)).reservedMicros).toBe(0)
  })

  test("Finish, Accept and publish French: the public French page shows the translated alt with the same picture; English is unchanged", async () => {
    const { t, owner, pageId } = await englishHero(SOURCE_ALT)
    const englishBefore = await pageRows(t, pageId, "en")
    const sourceImage = await heroImage(t, pageId, "en")
    const id = await startTranslation(owner, pageId)
    await finish(t, id)
    await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    const frenchDraftImage = await heroImage(t, pageId, "fr")
    expect(frenchDraftImage.alt).toBe("Traduit")
    expect(pictureWithoutAlt(frenchDraftImage)).toEqual(
      pictureWithoutAlt(sourceImage)
    )
    expect((await pageRows(t, pageId, "en")).draft).toEqual(englishBefore.draft)

    await publishJobPage(t, owner, pageId)
    const fr = await pageRows(t, pageId, "fr")
    const frState = fr.states.find((state) => state.locale === "fr")!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId,
      locale: "fr",
      expectedDraftGeneration: frState.draftGeneration,
      expectedSharedDraftGeneration: fr.shared.generation,
      expectedPublicGeneration: frState.publicGeneration,
      expectedLifecycleGeneration: fr.life.lifecycleGeneration,
      expectedReleaseGeneration: frState.releaseGeneration,
    })
    const languageVersion = (
      await t.query(api.cms.settings.getSiteConfig, {})
    ).languageVersion
    const publicImage = async (locale: string) => {
      const page = await t.query(api.cms.pages.getPublicPageById, {
        id: pageId,
        locale,
        languageVersion,
      })
      const content = page!.content as unknown as Record<
        string,
        { blocks: HeroRow[] }
      >
      return content[locale]!.blocks[0]!.primary.image
    }
    const frenchPublic = await publicImage("fr")
    expect(frenchPublic.alt).toBe("Traduit")
    expect(pictureWithoutAlt(frenchPublic)).toEqual(
      pictureWithoutAlt(sourceImage)
    )
    expect(await publicImage("en")).toEqual(sourceImage)
  })

  test("a job whose units have no alt unit (started before this change) finishes, and Accept keeps the source alt", async () => {
    const { t, owner, pageId } = await englishHero("")
    const id = await startTranslation(owner, pageId)
    const unitsAtStart = await units(t, id)
    expect(unitsAtStart.some((row) => row.address === ALT_ADDRESS)).toBe(false)
    // Restore a filled alt in both pinned block copies, as such a job holds it.
    await t.run(async (ctx) => {
      const j = (await ctx.db.get("aiJobs", id))!
      const withAlt = (blocks: unknown) =>
        (blocks as HeroRow[]).map((block) => ({
          ...block,
          primary: {
            ...block.primary,
            image: { ...block.primary.image, alt: SOURCE_ALT },
          },
        }))
      const pinned = j.sourcePage!
      const draft = pinned.draft as { blocks: unknown }
      await ctx.db.patch("aiJobs", id, {
        sourcePage: {
          ...pinned,
          blocks: withAlt(pinned.blocks),
          draft: { ...draft, blocks: withAlt(draft.blocks) },
        },
      } as never)
    })
    // The units are left exactly as Start made them.
    expect(await units(t, id)).toEqual(unitsAtStart)
    await finish(t, id)
    await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    expect((await heroImage(t, pageId, "fr")).alt).toBe(SOURCE_ALT)
  })
})

describe("Translate page with AI: pageJobResult", () => {
  test("serves readable text only: Title and Meta rows, then one entry per section; never raw values", async () => {
    const { owner, id, j } = await doneTranslation(2)
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    expect(result).toMatchObject({
      jobId: id,
      kind: "translation",
      pageId: j.pageId,
      locale: "fr",
      sourceLocale: "en",
      targetLocale: "fr",
      sourceChanged: false,
      pageAvailable: true,
    })
    expect(result.pageFields).toEqual([
      { label: "Title", text: "Traduit" },
      { label: "Meta title", text: "Traduit" },
      { label: "Meta description", text: "Traduit" },
    ])
    expect(result.sections).toHaveLength(1)
    expect(result.sections![0]).toMatchObject({
      index: 0,
      blockType: fixtureHeroType,
    })
    const text = result.sections![0]!.fields.map((f) => f.text).join("\n")
    expect(text).toContain("Traduit")
    expect(JSON.stringify(result)).not.toMatch(
      /"type":"doc"|\\"type\\":\\"doc\\"|costMicros|estimateMicros/
    )
  })
  test("sourceChanged turns true once the source language's draft moves on", async () => {
    const { t, owner, pageId, id } = await doneTranslation(0)
    await ownerSave(t, owner, pageId, { title: "Edited after Start" })
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    expect(result.sourceChanged).toBe(true)
  })
  test("running and missing suggestions refuse; a dismissed translation returns closed", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const running = await startTranslation(owner, await source(t, owner))
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: running })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    await t.run((ctx) => ctx.db.patch("aiJobs", running, { state: "done" }))
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: running })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    const done = await doneTranslation()
    await done.owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: done.id })
    await expect(
      done.owner.query(api.cms.aiJobs.pageJobResult, { jobId: done.id })
    ).resolves.toEqual({ jobId: done.id, kind: "translation", pageId: done.j.pageId, title: done.j.title, locale: done.j.locale, pageAvailable: true, closed: true, sections: [] })
  })
})

describe("Translate page with AI: acceptPageJob", () => {
  test("a saved title-only target can start Translation and Accept keeps its title and address with the translated blocks", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner, "Source title")
    await giveSource(t, pageId, 1)
    await ownerSave(t, owner, pageId, { locale: "fr", title: "Mon titre" })
    const before = await pageRows(t, pageId, "fr")
    await owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: before.life.lifecycleGeneration,
      localized: {
        locale: "fr", slug: "mon-adresse", addressIntent: "typed", expectedGeneration: 1,
        draft: { pageType: "page", localized: { title: "Mon titre", metaTitle: "Mon titre de recherche" }, blocks: [], seo: { ogTitle: "Mon partage", noIndex: true }, cardExcerpt: "Mon résumé" },
      },
    })
    const id = await startTranslation(owner, pageId)
    await finish(t, id)
    const result = await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    expect(result).toMatchObject({ saved: 1, draftGeneration: 3 })
    const fr = await pageRows(t, pageId, "fr")
    expect(fr.draft!.content).toMatchObject({ title: "Mon titre", metaTitle: "Mon titre de recherche", seo: { ogTitle: "Mon partage", noIndex: true }, cardExcerpt: "Mon résumé" })
    expect(fr.draft!.slug).toBe("mon-adresse")
    expect(await draftBlocks(t, pageId, "fr")).toHaveLength(1)
  })
  test("one Accept saves the whole page as the French draft: nothing published, source untouched, copies deleted", async () => {
    const { t, owner, pageId, id } = await doneTranslation(2)
    const before = await pageRows(t, pageId, "en")
    expect(before.states.map((s) => s.locale)).toEqual(["en"])
    const sourceBlocks = await draftBlocks(t, pageId, "en")
    const result = await owner.mutation(api.cms.aiJobs.acceptPageJob, {
      jobId: id,
      chosen: [],
    })
    // The target language's draft generation after the save, for the editor.
    expect(result).toEqual({ pageId, saved: 1, draftGeneration: 1 })
    const fr = await pageRows(t, pageId, "fr")
    const frState = fr.states.find((s) => s.locale === "fr")!
    expect(frState).toMatchObject({
      draftGeneration: 1,
      publicGeneration: 0,
      hasCurrentSnapshot: false,
    })
    expect(fr.draft).toMatchObject({
      slug: "traduit",
      content: { title: "Traduit", metaTitle: "Traduit" },
    })
    const frBlocks = await draftBlocks(t, pageId, "fr")
    expect(frBlocks).toHaveLength(1)
    // The section has its own id in the new language.
    expect(frBlocks[0]!.id).not.toBe(sourceBlocks[0]!.id)
    // English is exactly as it was.
    const after = await pageRows(t, pageId, "en")
    expect(after.draft).toEqual(before.draft)
    expect(after.states.find((s) => s.locale === "en")).toEqual(
      before.states.find((s) => s.locale === "en")
    )
    // B3: the suggestion and the unit text are gone; the job is reviewed.
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeDefined()
    expect(j.suggestion).toBeUndefined()
    expect(j.sourcePage).toBeUndefined()
    expect(
      (await units(t, id)).every(
        (u) => u.output === undefined && u.input === undefined
      )
    ).toBe(true)
    // A second call changes nothing.
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).resolves.toEqual({ pageId, saved: 0 })
    expect((await pageRows(t, pageId, "fr")).draft!.generation).toBe(1)
    await expect(
      owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
    ).resolves.toEqual({ jobId: id, kind: "translation", pageId, title: j.title, locale: j.locale, pageAvailable: true, closed: true, sections: [] })
  })
  test.each([
    { choice: undefined },
    { choice: "default" },
    { choice: "centered" },
  ])(
    "a source section with presentation $choice is saved with a fresh id and only available choices kept",
    async ({ choice }) => {
      const { t, owner, pageId, id } = await doneTranslation()
      if (choice !== undefined)
        await t.run(async (ctx) => {
          const draft = (await ctx.db
            .query("pageLocaleDrafts")
            .withIndex("by_pageId_and_locale", (q) =>
              q.eq("pageId", pageId).eq("locale", "en")
            )
            .unique())!
          const content = draft.content as { blocks: object[] }
          await ctx.db.patch("pageLocaleDrafts", draft._id, {
            content: {
              ...content,
              blocks: content.blocks.map((block) => ({
                ...block,
                presentationIdV1: choice,
              })),
            },
          } as never)
        })
      // The job pinned its suggestion at Start, so give it the choice too.
      if (choice !== undefined) await chooseInSuggestion(t, id, choice)
      const sourceBefore = (await pageRows(t, pageId, "en")).draft
      const sourceBlock = (await draftBlocks(t, pageId, "en"))[0]!
      const result = await owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [],
      })
      expect(result).toMatchObject({ pageId, saved: 1, draftGeneration: 1 })
      const [saved] = (await draftBlocks(t, pageId, "fr")) as {
        id: string
        presentationIdV1?: string
      }[]
      expect(saved!.presentationIdV1).toBe(choice === "centered" ? undefined : choice)
      expect(saved!.id).not.toBe(sourceBlock.id)
      expect((await pageRows(t, pageId, "en")).draft).toEqual(sourceBefore)
    }
  )
  test("a presentation archived since Start is refused through the save; the job keeps its suggestion and no French draft exists", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await chooseInSuggestion(t, id, "default")
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        archivedBlockPresentationsV1: [
          { type: fixtureHeroType, presentationId: "default" },
        ],
      })
    })
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow("presentation-archived")
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeUndefined()
    expect(j.suggestion).toBeDefined()
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
  })
  test.each(["", 42])("malformed copied presentation %j is refused at storage or accept without source changes", async (choice) => {
    const { t, owner, pageId, id } = await doneTranslation()
    const before = await pageRows(t, pageId, "en")
    const beforeJob = await job(t, id)
    if (typeof choice !== "string") {
      // The native schema refuses numeric IDs before an invalid copy is stored.
      await expect(chooseInSuggestion(t, id, choice)).rejects.toThrow("Validator error")
      expect(await pageRows(t, pageId, "en")).toEqual(before)
      expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
      expect(await job(t, id)).toEqual(beforeJob)
      return
    }
    await chooseInSuggestion(t, id, choice)
    await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })).rejects.toThrow()
    expect(await pageRows(t, pageId, "en")).toEqual(before)
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
    expect((await job(t, id))!.suggestion).toBeDefined()
  })
  test("a translation with an archived block is accepted, also after the block left the English page, and publishes", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    archiveBlockTypes(fixtureHeroType)
    await ownerSave(t, owner, pageId, { blocks: [] })
    await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    expect(await draftBlocks(t, pageId, "fr")).toEqual([expect.objectContaining({ type: fixtureHeroType })])
    await publishJobPage(t, owner, pageId)
    const { life, shared, states } = await pageRows(t, pageId, "fr")
    const fr = states.find((state) => state.locale === "fr")!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "fr",
      expectedDraftGeneration: fr.draftGeneration,
      expectedSharedDraftGeneration: shared.generation,
      expectedPublicGeneration: fr.publicGeneration,
      expectedLifecycleGeneration: life.lifecycleGeneration,
      expectedReleaseGeneration: fr.releaseGeneration,
    })
  })
  test("a list of section choices is refused: the whole page is saved or nothing", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })
    ).rejects.toThrow("AI_JOB_INPUT_INVALID")
    expect((await pageRows(t, pageId, "fr")).states.map((s) => s.locale)).toEqual(
      ["en"]
    )
    expect((await job(t, id))!.suggestion).toBeDefined()
  })
  test("the French draft changed since Start: refused with AI_JOB_TARGET_CHANGED; the job keeps its suggestion and nothing is overwritten", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await ownerSave(t, owner, pageId, { locale: "fr", title: "Écrit à la main" })
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow("AI_JOB_TARGET_CHANGED")
    const fr = await pageRows(t, pageId, "fr")
    expect(fr.draft!.content).toMatchObject({ title: "Écrit à la main" })
    expect(fr.draft!.generation).toBe(1)
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeUndefined()
    expect(j.suggestion).toBeDefined()
    expect((await units(t, id)).some((u) => u.output !== undefined)).toBe(true)
  })
  test("a trashed page refuses through the save; the job stays reviewable", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await trash(t, owner, pageId)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow()
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeUndefined()
    expect(j.suggestion).toBeDefined()
  })
  test("a language removed from the site since Start: refused by the save; the job keeps its suggestion", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        enabledLocales: ["en"],
      })
    })
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow()
    expect((await job(t, id))!.suggestion).toBeDefined()
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
  })
  test("an expired job is refused with AI_JOB_EXPIRED and writes nothing", async () => {
    const { t, owner, pageId, id, j } = await doneTranslation()
    vi.setSystemTime(j.expiresAt)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow("AI_JOB_EXPIRED")
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
  })
})

describe("Translate page with AI: Accept builds only from the draft pinned at Start", () => {
  // An optional language field (the search title) absent or empty at Start.
  const optionalFieldJob = async (metaTitle: "absent" | "empty") => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      title: "Ada",
      content: {
        en: {
          title: "Ada",
          ...(metaTitle === "empty" ? { metaTitle: "" } : {}),
          blocks: [],
        },
      },
    })
    const id = await startTranslation(owner, pageId)
    await finish(t, id)
    return { t, owner, pageId, id }
  }
  const saveSource = async (
    t: App,
    owner: Owner,
    pageId: Id<"pages">,
    publish: boolean
  ) => {
    const rows = await pageRows(t, pageId, "en")
    await owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: rows.life.lifecycleGeneration,
      localized: {
        locale: "en",
        slug: rows.draft!.slug,
        addressIntent: "typed",
        draft: {
          pageType: "page",
          localized: { title: "Ada", metaTitle: "Product designer" },
          blocks: [],
        } as never,
        expectedGeneration: rows.states[0]!.draftGeneration,
      },
    })
    if (publish) {
      await t.run(async (ctx) => {
        const settings = (await ctx.db.query("siteSettings").first())!
        await ctx.db.patch("siteSettings", settings._id, { homePageId: pageId })
      })
      const after = await pageRows(t, pageId, "en")
      await owner.mutation(api.cms.publication.publishLocale, {
        pageId,
        locale: "en",
        expectedDraftGeneration: after.states[0]!.draftGeneration,
        expectedSharedDraftGeneration: after.shared.generation,
        expectedPublicGeneration: 0,
        expectedLifecycleGeneration: after.life.lifecycleGeneration,
        expectedReleaseGeneration: 0,
      })
    }
  }
  test.each([
    { metaTitle: "absent" as const, publish: false },
    { metaTitle: "absent" as const, publish: true },
    { metaTitle: "empty" as const, publish: false },
    { metaTitle: "empty" as const, publish: true },
  ])(
    "metaTitle $metaTitle at Start, source saved (published: $publish) after Start: Accept saves exactly the pinned translation",
    async ({ metaTitle, publish }) => {
      const { t, owner, pageId, id } = await optionalFieldJob(metaTitle)
      // What the English draft held at Start (the save may normalise "").
      const atStart = (
        (await pageRows(t, pageId, "en")).draft!.content as {
          metaTitle?: string
        }
      ).metaTitle
      await saveSource(t, owner, pageId, publish)
      await owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [],
      })
      const content = (await pageRows(t, pageId, "fr")).draft!.content as Record<
        string,
        unknown
      >
      // The pinned title translated, metaTitle as it was at Start, and no
      // metadata keys that the source never had.
      expect(content.title).toBe("Traduit")
      expect(content.metaTitle).toBe(atStart)
      expect(content).not.toHaveProperty("metaDescription")
      expect(content.metaTitle).not.toBe("Product designer")
    }
  )
  test("a job row without the stored draft refuses Accept, keeps its suggestion, and can be dismissed", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await t.run(async (ctx) => {
      const j = (await ctx.db.get("aiJobs", id))!
      await ctx.db.patch("aiJobs", id, {
        suggestion: { ...j.suggestion!, draft: undefined },
      })
    })
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeUndefined()
    expect(j.suggestion).toBeDefined()
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: false })
  })
  test("the pinned draft keeps absent metadata absent and replays addressed leaves onto the pinned rows only", async () => {
    const { translatedDraft } = await import("./cms/aiJobs")
    const pinned = {
      pageType: "page",
      localized: {
        title: "Hello",
        items: [
          { label: "One", url: "/one", nested: { note: "n1" } },
          { label: "Two", url: "/two", nested: { note: "n2" } },
        ],
      },
      blocks: [],
    } as never
    const result = translatedDraft(pinned, {
      title: "Bonjour",
      blocks: [],
      translatables: [
        { path: "items[0].label", kind: "text", value: "Un" },
        { path: "items[1].nested.note", kind: "text", value: "n2-fr" },
      ],
    })
    // No metaTitle or metaDescription key appears; non-text siblings and row
    // order are the pinned ones, whatever the live source does later.
    expect(result).toEqual({
      pageType: "page",
      localized: {
        title: "Bonjour",
        items: [
          { label: "Un", url: "/one", nested: { note: "n1" } },
          { label: "Two", url: "/two", nested: { note: "n2-fr" } },
        ],
      },
      blocks: [],
    })
    expect(Object.hasOwn(result.localized, "metaTitle")).toBe(false)
    // A draft with no block body (a pure-form type) stays without a blocks key.
    expect(
      Object.hasOwn(
        translatedDraft(
          { pageType: "page", localized: { title: "T" } } as never,
          { title: "T2", blocks: [], translatables: [] }
        ),
        "blocks"
      )
    ).toBe(false)
  })
})

describe("Translate page with AI: dismissPageJob", () => {
  test("Dismiss deletes the suggestion and the unit text and saves nothing", async () => {
    const { t, owner, pageId, id } = await doneTranslation()
    await expect(
      owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    ).resolves.toEqual({ pageMovedToTrash: false })
    const j = (await job(t, id))!
    expect(j.reviewedAt).toBeDefined()
    expect(j.suggestion).toBeUndefined()
    expect(j.sourcePage).toBeUndefined()
    expect(
      (await units(t, id)).every(
        (u) => u.output === undefined && u.input === undefined
      )
    ).toBe(true)
    expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
    // Another translation can start on the same page afterwards.
    const again = await startTranslation(owner, pageId)
    expect((await job(t, again))!.state).toBe("running")
  })
  test("Dismiss of a canceled job deletes its partial text", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    await giveSource(t, pageId, 8)
    const id = await startTranslation(owner, pageId)
    await run(t, id, 0)
    expect((await units(t, id))[0]!.output).toBe("Traduit")
    await cancelQueued(t, owner, id)
    expect((await job(t, id))!.state).toBe("canceled")
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    expect(
      (await units(t, id)).every(
        (u) => u.output === undefined && u.input === undefined
      )
    ).toBe(true)
    expect((await job(t, id))!.sourcePage).toBeUndefined()
  })
})

describe("Translate page with AI: identifiers are not translated, claims stay cheap", () => {
  test("a features grid keeps its icon names byte for byte, in the draft and out of the review text; titles change", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await source(t, owner)
    const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
    await t.run(async (ctx) => {
      const draft = (await ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", "en")
        )
        .unique())!
      if (draft.pageType !== "page") throw new Error("Expected Page fixture")
      const values = ["Zap", "Compass"]
      await ctx.db.patch("pageLocaleDrafts", draft._id, {
        content: {
          ...draft.content,
          blocks: [
            {
              ...sample,
              items: sample.items
                .slice(0, 2)
                .map((item, index) => ({ ...item, icon: values[index] })),
            },
          ],
        },
      } as never)
    })
    const id = await startTranslation(owner, pageId)
    // No unit is made for a non-translatable value field.
    expect(
      (await units(t, id)).filter((u) => u.input === "Zap" || u.input === "Compass")
    ).toEqual([])
    await finish(t, id)
    const draft = (await job(t, id))!.suggestion!.draft as unknown as {
      blocks: { items: { icon: string; title: string }[] }[]
    }
    expect(draft.blocks[0]!.items.map((item) => item.icon)).toEqual([
      "Zap",
      "Compass",
    ])
    expect(draft.blocks[0]!.items[0]!.title).toContain("Traduit")
    const result = await owner.query(api.cms.aiJobs.pageJobResult, {
      jobId: id,
    })
    const text = result.sections[0]!.fields.map((f) => f.text).join("\n")
    expect(text).toContain("Traduit")
    expect(text).not.toMatch(/Zap|Compass/)
  })
  test("an icon is still editorial text, so the Write page writer fills and validates it", async () => {
    const { isEditorialTextPrimitive, isTranslatableTextPrimitive } =
      await import("./lib/blocks/primitives")
    const items = fixtureCardsDef.items
    const item = items.config.item as { config: { fields: Record<string, Primitive> } }
    const value = item.config.fields.icon!
    expect(isEditorialTextPrimitive(value)).toBe(true)
    expect(isTranslatableTextPrimitive(value)).toBe(false)
    // A rich text title is not a plain text primitive.
    expect(isTranslatableTextPrimitive(item.config.fields.title!)).toBe(false)
  })
  test("a translation claim reads no sibling rows; a write claim still returns its saved siblings", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const translation = await startTranslation(owner, await source(t, owner))
    expect((await claim(t, translation, 0))!.units).toEqual([])
    const second = await setup()
    const write = await start(second.owner, 2)
    await run(second.t, write, 0)
    const claimed = (await claim(second.t, write, 1))!
    expect(claimed.units.map((u) => u.index)).toEqual([0, 1])
    expect(claimed.units[0]!.state).toBe("saved")
  })
})

// Review 1b follow-up: an inherited saved selection whose catalog row was
// removed. The estimate and Start refuse it with the plain structured refusal
// a saved assistant model gets (never a bare server error); no job starts.
describe("Review 1b: removed inherited selection", () => {
  test.each(["task", "site", "agent"] as const)(
    "a removed %s default: Start refuses it plainly; no job, no reservation",
    async (source) => {
      const { t, owner } = await setup()
      const removed = {
        mode: "catalog", provider: "openai", model: "gpt-removed-model",
        reasoning: { kind: "effort", effort: "medium" },
      } as const
      await t.run(async (ctx) => {
        const settings = (await ctx.db.query("siteSettings").first())!
        await ctx.db.patch("siteSettings", settings._id, {
          aiRuntime: {
            selectedProvider: "openai",
            assistants: { ...savedFixtureAssistants("openai"), pageCreator: { tuple: removed } },
            ...(source === "task" ? { taskDefaults: { "page-creation": removed } } : {}),
            ...(source === "site" ? { providerDefaults: { openai: removed } } : {}),
          },
        })
        if (source === "agent") {
          const agent = (await ctx.db.query("agentConfigs").withIndex("by_agent", (q) => q.eq("agent", "page-creator")).unique())!
          await ctx.db.patch("agentConfigs", agent._id, { modelOverrides: { openai: removed } })
        }
      })
      const refusal = {
        data: {
          category: "MODEL_UNAVAILABLE",
          selected: { lane: "runtime", provider: "openai", model: "gpt-removed-model" },
        },
      }
      await expect(start(owner)).rejects.toMatchObject(refusal)
      expect(await jobCount(t)).toBe(0)
      expect((await status(t)).reservedMicros).toBe(0)
    }
  )
})

// ---- ADR-0037 amendment (2026-11-17), round 1: per-language fields in AI jobs ----

/** Gives the English draft its own social text, robots choice and card excerpt. */
async function saveLanguageValues(
  t: App,
  owner: Owner,
  pageId: Id<"pages">,
  blocks: unknown[]
) {
  const rows = await pageRows(t, pageId)
  const content = rows.draft!.content as Record<string, unknown>
  const localized = Object.fromEntries(
    ["title", "metaTitle", "metaDescription"]
      .filter((key) => content[key] !== undefined)
      .map((key) => [key, content[key]])
  )
  return owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId,
    expectedLifecycleGeneration: rows.life.lifecycleGeneration,
    localized: {
      locale: "en",
      slug: rows.draft!.slug,
      addressIntent: "typed",
      draft: {
        pageType: "page",
        localized,
        blocks,
        seo: {
          ogTitle: "Saved social title",
          noIndex: true,
          keywords: ["saved"],
          structuredData: '{"saved":true}',
        },
        cardExcerpt: "Saved excerpt",
      } as never,
      expectedGeneration: rows.states.find((s) => s.locale === "en")!
        .draftGeneration,
    },
  })
}

describe("Write page with AI: Accept keeps the saved per-language fields", () => {
  test.each([
    ["an existing Working Draft", false],
    ["a frozen base with no draft row", true],
  ])("%s", async (_name, publishFirst) => {
    const { t, owner, id, j } = await doneWrite(2)
    const outputs = await unitOutputs(t, id)
    const own = ownerWrittenSection(outputs[0]!)
    await saveLanguageValues(t, owner, j.pageId, [own])
    if (publishFirst) {
      await publishJobPage(t, owner, j.pageId)
      expect((await pageRows(t, j.pageId)).draft).toBeNull()
    }
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, {
        jobId: id,
        chosen: [1, 0],
      })
    ).resolves.toMatchObject({ pageId: j.pageId, saved: 2 })
    const content = (await pageRows(t, j.pageId)).draft!.content as Record<
      string,
      unknown
    >
    // The sections are appended and the saved metadata is still there.
    expect((content.blocks as { id: string }[]).map((s) => s.id)).toEqual([
      "owner-written-section",
      outputs[0]!.id,
      outputs[1]!.id,
    ])
    expect(content.seo).toEqual({
      ogTitle: "Saved social title",
      noIndex: true,
      keywords: ["saved"],
      structuredData: '{"saved":true}',
    })
    expect(content.cardExcerpt).toBe("Saved excerpt")
  })
})

describe("Translate page with AI: Accept persists the per-language fields", () => {
  // The AI-translated subset is a separate list from what a draft can carry:
  // social text and card excerpt are translated; the robots choices are
  // copied; structured data, keywords and focus keyword are neither.
  test("the French draft holds the translated and the copied fields, nothing else of the seo block", async () => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      title: "News",
      slug: "news",
      cardExcerpt: "Excerpt",
      seo: {
        noIndex: true,
        noFollow: true,
        ogTitle: "Social title",
        ogDescription: "Social description",
        structuredData: '{"@type":"Article"}',
        keywords: ["news"],
        focusKeyword: "news",
      },
      content: { en: { title: "News", blocks: [] } },
    })
    const id = await translate(owner, pageId)
    await finish(t, id)
    await expect(
      owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })
    ).resolves.toMatchObject({ pageId })
    const fr = (await pageRows(t, pageId, "fr")).draft!
    const content = fr.content as Record<string, unknown>
    const table: Array<[string, unknown, unknown]> = [
      // [field, expected in French, source value]
      ["seo.ogTitle", "Traduit", "Social title"],
      ["seo.ogDescription", "Traduit", "Social description"],
      ["cardExcerpt", "Traduit", "Excerpt"],
      ["seo.noIndex", true, true],
      ["seo.noFollow", true, true],
      ["seo.structuredData", undefined, '{"@type":"Article"}'],
      ["seo.keywords", undefined, ["news"]],
      ["seo.focusKeyword", undefined, "news"],
    ]
    for (const [field, expected] of table) {
      const value = field.startsWith("seo.")
        ? (content.seo as Record<string, unknown> | undefined)?.[field.slice(4)]
        : content[field]
      expect(value, field).toEqual(expected)
    }
    // The English draft keeps everything.
    const en = (await pageRows(t, pageId, "en")).draft!.content as Record<
      string,
      unknown
    >
    expect((en.seo as Record<string, unknown>).keywords).toEqual(["news"])
    expect(en.cardExcerpt).toBe("Excerpt")
  })
})

describe("Translate page with AI: a content type switched to one language after Start", () => {
  const switchOffFrench = (t: App) =>
    t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })

  test("a Workpool claim after the switch stops the job without a provider call", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await translate(owner, await source(t, owner))
    await switchOffFrench(t)
    expect(await claim(t, id, 0)).toBeNull()
    expect((await job(t, id))!.state).toBe("canceling")
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("Resume refuses before any reservation, and the list says it is not resumable", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await translate(owner, await source(t, owner))
    await cancelQueued(t, owner, id)
    expect((await progress(owner)).find((row) => row.jobId === id)!.canResume).toBe(
      true
    )
    await switchOffFrench(t)
    expect((await progress(owner)).find((row) => row.jobId === id)!.canResume).toBe(
      false
    )
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("CONTENT_TYPE_TRANSLATION_OFF")
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await status(t)).reservedMicros).toBe(0)
  })

  test("a paid attempt after the claim is refused; an attempt admitted earlier settles once", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await translate(owner, await source(t, owner))
    await claim(t, id, 0)
    await claim(t, id, 1)
    await admit(t, id, 0, "before-switch")
    const reservedAfterFirst = (await status(t)).reservedMicros
    await switchOffFrench(t)
    await expect(admit(t, id, 1, "after-switch")).rejects.toThrow(
      "CONTENT_TYPE_TRANSLATION_OFF"
    )
    // The refused call bought nothing.
    expect((await status(t)).reservedMicros).toBe(reservedAfterFirst)
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("aiSpendingAttempts")
          .withIndex("by_attemptKey", (q) => q.eq("attemptKey", "after-switch"))
          .unique()
      )
    ).toBeNull()
    // The admitted attempt still settles, and a second settle charges nothing.
    await settle(t, "before-switch")
    const spent = (await status(t)).spentMicros
    expect(spent).toBeGreaterThan(0)
    await settle(t, "before-switch")
    expect((await status(t)).spentMicros).toBe(spent)
    // Cancel releases the job's remainder exactly once.
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    for (const row of await units(t, id))
      if (row.workId) await callback(t, row, "canceled")
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await status(t)).spentMicros).toBe(spent)
  })

  test("through the real worker: Claim, then Off, then the attempt is refused; no provider call, the job fails and the reservation is released once", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await translate(owner, await source(t, owner))
    const reservationKey = (await job(t, id))!.reservationKey!
    fake.beforeAdmission.mockImplementationOnce(async () => {
      // The unit is claimed; the switch turns off before the attempt is bought.
      expect((await units(t, id))[0]!.state).toBe("inProgress")
      await switchOffFrench(t)
    })
    const row = (await units(t, id))[0]!
    await expect(
      t.action(internal.agents.pageJobWorker.runUnit, {
        jobId: id,
        unitId: row._id,
      })
    ).rejects.toMatchObject({ data: "CONTENT_TYPE_TRANSLATION_OFF" })
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())).toEqual([])
    await callback(t, row, "failed")
    for (const other of await units(t, id))
      if (other.workId) await callback(t, other, "canceled")
    expect((await job(t, id))!.state).toBe("failed")
    expect((await status(t)).reservedMicros).toBe(0)
    const reservation = await t.run((ctx) =>
      ctx.db
        .query("aiSpendingJobReservations")
        .withIndex("by_reservationKey", (q) =>
          q.eq("reservationKey", reservationKey)
        )
        .unique()
    )
    expect(reservation).toMatchObject({ state: "released", remainingMicros: 0 })
    // Resume stays refused.
    await expect(
      owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    ).rejects.toThrow("CONTENT_TYPE_TRANSLATION_OFF")
  })
})

// Transaction-time guards, through the registered worker and accounting.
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
async function purgeJobPage(t: App, owner: Owner, pageId: Id<"pages">, complete: boolean) {
  await trash(t, owner, pageId)
  // The revalidation cron is outside convex-test; settle its real intents.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("pagePublicationRevalidationIntents").collect())
      if (row.pageId === pageId)
        await ctx.db.patch("pagePublicationRevalidationIntents", row._id, { status: "complete", phase: "complete" })
  })
  expect(await owner.mutation(api.cms.publication.purgeTrashedPages, {
    items: [{ pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration }],
  })).toEqual([{ pageId, status: "started" }])
  expect(await t.run((ctx) => ctx.db.query("pagePurges").first())).not.toBeNull()
  if (!complete) return
  await t.mutation(internal.cms.publication.startQueuedPagePurges, {})
  for (let step = 0; step < 100 && await t.run((ctx) => ctx.db.get("pages", pageId)); step++)
    await t.mutation(internal.cms.publication.runPagePurgeStep, {})
  expect(await t.run((ctx) => ctx.db.get("pages", pageId))).toBeNull()
  expect(await t.run((ctx) => ctx.db.query("pagePurges").first())).toBeNull()
}
const spendingAttempts = (t: App) => t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())
const jobReservation = (t: App, key: string) => t.run((ctx) => ctx.db.query("aiSpendingJobReservations")
  .withIndex("by_reservationKey", (q) => q.eq("reservationKey", key)).unique())

describe("AI page-job target eligibility", () => {
  const boundaries = ["queued", "between units", "claimed before admission", "stopped Resume"] as const
  for (const trigger of ["archive", "purge complete", "removed target language"] as const) {
    test.each(boundaries)(`${trigger} after Start buys no next attempt: %s`, async (boundary) => {
      const removed = trigger === "removed target language"
      const { t, owner } = await setup({ multilingual: removed })
      if (removed) await adoptJobLanguages(t, owner)
      const id = removed ? await translate(owner, await source(t, owner)) : await start(owner, 3)
      const j = (await job(t, id))!
      const reservationKey = j.reservationKey!
      const invalidate = async () => {
        if (removed) await removeJobLanguage(t, owner, "fr")
        else if (trigger.startsWith("purge")) await purgeJobPage(t, owner, j.pageId, trigger === "purge complete")
        else await owner.mutation(api.cms.publication.archivePage, {
          pageId: j.pageId, expectedLifecycleGeneration: (await pageRows(t, j.pageId)).life.lifecycleGeneration,
        })
      }
      // Save one real provider result in every non-queued case. For the
      // between-unit boundary its callback is held until after the trigger.
      if (boundary === "between units") {
        const first = (await units(t, id))[0]!
        await t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: first._id })
      } else if (boundary !== "queued") await run(t, id)
      if (boundary === "stopped Resume") await cancelQueued(t, owner, id)
      const saved = (await units(t, id)).filter((u) => u.state === "saved").map((u) => ({ id: u._id, output: u.output }))
      const calls = fake.generate.mock.calls.length
      const attempts = await spendingAttempts(t)
      const auditBefore = await t.run((ctx) => ctx.db.query("aiAuditLog").collect())
      const errorCode = removed ? "LOCALE_NOT_ENABLED" : "AI_JOB_SOURCE_UNAVAILABLE"
      if (boundary === "claimed before admission") {
        const next = (await units(t, id)).find((u) => u.state === "waiting" && u.workId)!
        fake.beforeAdmission.mockImplementationOnce(async () => {
          expect((await units(t, id)).find((u) => u._id === next._id)!.state).toBe("inProgress")
          await invalidate()
        })
        const errorData = await admissionRefusal(t, next, errorCode)
        // A refusal rolls back admission only; completion owns cancellation.
        expect((await job(t, id))!.state).toBe("running")
        await callback(t, next, "failed", errorData)
      } else {
        await invalidate()
        if (boundary === "between units") {
          await callback(t, (await units(t, id))[0]!)
          expect((await job(t, id))!.state).toMatch(/cancel/)
          // A write's next unit was never enqueued by advance.
          if (!removed) expect((await units(t, id))[1]!.workId).toBeUndefined()
        } else if (boundary === "queued") {
          const first = (await units(t, id))[0]!
          await t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: first._id })
          expect((await job(t, id))!.state).toBe("canceling")
        }
      }
      // Drain only existing callbacks, without launching another worker.
      for (const row of await units(t, id)) if (row.workId) await callback(t, row, "canceled")
      expect((await job(t, id))!.state).toBe("canceled")
      expect(fake.generate).toHaveBeenCalledTimes(calls)
      expect(await spendingAttempts(t)).toEqual(attempts)
      expect(await t.run((ctx) => ctx.db.query("aiAuditLog").collect())).toEqual(auditBefore)
      expect((await units(t, id)).filter((u) => u.state === "saved").map((u) => ({ id: u._id, output: u.output }))).toEqual(saved)
      expect((await status(t)).reservedMicros).toBe(0)
      const released = await jobReservation(t, reservationKey)
      expect(released).toMatchObject({ state: "released", remainingMicros: 0 })
      const stopped = await job(t, id), stoppedUnits = await units(t, id)
      expect((await progress(owner)).find((row) => row.jobId === id)!.canResume).toBe(false)
      await expect(owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })).rejects.toThrow(errorCode)
      expect(await job(t, id)).toEqual(stopped)
      expect(await units(t, id)).toEqual(stoppedUnits)
      await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
      expect(await jobReservation(t, reservationKey)).toEqual(released)
      expect((await status(t)).reservedMicros).toBe(0)
      expect(await spendingAttempts(t)).toEqual(attempts)
    })
  }
  test.each(["saved first", "refused first"])("saved and refused translation siblings end canceled: %s", async (order) => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await translate(owner, await source(t, owner))
    const { pageId, reservationKey } = (await job(t, id))!
    const [saved, refused] = await units(t, id)
    await t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: saved!._id })
    const output = (await units(t, id))[0]!.output
    const attempts = await spendingAttempts(t)
    fake.beforeAdmission.mockImplementationOnce(async () => owner.mutation(api.cms.publication.archivePage, {
      pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
    }))
    const errorData = await admissionRefusal(t, refused!, "AI_JOB_SOURCE_UNAVAILABLE")
    if (order === "saved first") await callback(t, saved!)
    await callback(t, refused!, "failed", errorData)
    if (order === "refused first") await callback(t, saved!)
    for (const row of await units(t, id)) if (row.workId) await callback(t, row, "canceled")
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await units(t, id))[0]).toMatchObject({ state: "saved", output })
    expect(fake.generate).toHaveBeenCalledTimes(1)
    expect(await spendingAttempts(t)).toEqual(attempts)
    expect((await status(t)).reservedMicros).toBe(0)
    const released = await jobReservation(t, reservationKey!)
    expect(released).toMatchObject({ state: "released", remainingMicros: 0 })
    await callback(t, refused!, "failed", errorData)
    await callback(t, saved!)
    expect(await jobReservation(t, reservationKey!)).toEqual(released)
  })
  test("an original admission refusal stays canceled after restore before callback", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const { pageId } = (await job(t, id))!
    const row = (await units(t, id))[0]!
    fake.beforeAdmission.mockImplementationOnce(async () => owner.mutation(api.cms.publication.archivePage, {
      pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
    }))
    const errorData = await admissionRefusal(t, row, "AI_JOB_SOURCE_UNAVAILABLE")
    await owner.mutation(api.cms.publication.restorePage, {
      pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
    })
    await callback(t, row, "failed", errorData)
    expect((await job(t, id))!.state).toBe("canceled")
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await spendingAttempts(t)).toEqual([])
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("an unrelated provider failure on an archived page stays failed", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const { pageId } = (await job(t, id))!
    const row = (await units(t, id))[0]!
    fake.generate.mockImplementationOnce(async () => {
      await owner.mutation(api.cms.publication.archivePage, {
        pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
      })
      throw new Error("Unrelated provider failure")
    })
    await expect(t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: row._id })).rejects.toThrow()
    await callback(t, row, "failed")
    expect((await job(t, id))!.state).toBe("failed")
    expect(fake.generate).toHaveBeenCalledTimes(1)
    expect(await spendingAttempts(t)).toHaveLength(1)
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test.each([
    "CMS_MODULE_DISABLED", "AI_JOB_SOURCE_UNAVAILABLE", "PAGE_PURGE_IN_PROGRESS", "LOCALE_NOT_ENABLED",
  ])("original %s refusal wins over a newly reached cap", async (errorData) => {
    fake.enforceCap = true
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await claim(t, id)
    await setCap(t, 0)
    const row = (await units(t, id))[0]!
    await callback(t, row, "failed", errorData)
    expect((await job(t, id))!.state).toBe("canceled")
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await spendingAttempts(t)).toEqual([])
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test.each([
    undefined, null, "CONTENT_TYPE_TRANSLATION_OFF",
    "SITE_LANGUAGE_AUTHORITY_INVALID", { code: "AI_JOB_SOURCE_UNAVAILABLE" },
    "AI_JOB_SOURCE_UNAVAILABLE: wrapped",
  ])("completion only recognizes exact refusal data: %j", async (errorData) => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await claim(t, id)
    const row = (await units(t, id))[0]!
    await callback(t, row, "failed", errorData)
    expect((await job(t, id))!.state).toBe("failed")
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test.each(["canceled", "capped"] as const)("refusal preserves an established %s stop reason", async (reason) => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await claim(t, id)
    const row = (await units(t, id))[0]!
    if (reason === "canceled") await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    else await t.run((ctx) => ctx.db.patch("aiJobs", id, { state: "canceling", stopReason: reason }))
    await callback(t, row, "failed", "LOCALE_NOT_ENABLED")
    expect((await job(t, id))!.state).toBe(reason)
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("registered Workpool delivers the original admission refusal and ends canceled", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const { pageId, reservationKey } = (await job(t, id))!
    fake.beforeAdmission.mockImplementationOnce(async () => {
      expect((await units(t, id))[0]!.state).toBe("inProgress")
      await owner.mutation(api.cms.publication.archivePage, {
        pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
      })
    })
    // Use the existing registered pool + batchWorker seam, without synthesizing
    // a callback or advancing as far as the job expiry timer.
    for (let i = 0; i < 40 && (await job(t, id))!.state !== "canceled"; i++) {
      await vi.advanceTimersByTimeAsync(250)
      await t.finishInProgressScheduledFunctions()
    }
    expect((await job(t, id))!.state).toBe("canceled")
    expect(fake.beforeAdmission).toHaveBeenCalledTimes(1)
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await spendingAttempts(t)).toEqual([])
    expect((await status(t)).reservedMicros).toBe(0)
    const released = await jobReservation(t, reservationKey!)
    expect(released).toMatchObject({ state: "released", remainingMicros: 0 })
    await owner.mutation(api.cms.aiJobs.cancelPageJob, { jobId: id })
    expect(await jobReservation(t, reservationKey!)).toEqual(released)
  })
  test("AI Off before paid admission still refuses with CMS_MODULE_DISABLED", async () => {
    const { t, owner } = await setup()
    const id = await start(owner)
    fake.beforeAdmission.mockImplementationOnce(() => setModules(t, []))
    const row = (await units(t, id))[0]!
    await expect(t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: row._id }))
      .rejects.toMatchObject({ data: "CMS_MODULE_DISABLED" })
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await spendingAttempts(t)).toEqual([])
    await callback(t, row, "failed")
    expect((await job(t, id))!.state).toBe("failed")
    expect((await status(t)).reservedMicros).toBe(0)
  })
  test("F09 single-language write and a home-page job remain eligible", async () => {
    const { t, owner } = await setup()
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
      await ctx.db.insert("siteLanguageAuthority", { key: "site-language-v1", mode: "single", currentLocale: "en", version: 1, updatedAt: Date.now() })
    })
    const id = await start(owner)
    const j = (await job(t, id))!
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { homePageId: j.pageId })
    })
    await finish(t, id)
    expect(fake.generate).toHaveBeenCalledTimes(2)
  })
  test("removing an unrelated language keeps the target eligible", async () => {
    const { t, owner } = await setup({ multilingual: true })
    await adoptJobLanguages(t, owner, ["en", "fr", "nl"])
    const id = await translate(owner, await source(t, owner))
    await removeJobLanguage(t, owner, "nl")
    await finish(t, id)
    expect(fake.generate).toHaveBeenCalled()
  })
  test.each(["archive", "trash"])("restore after %s allows explicit Resume with saved output", async (trigger) => {
    const { t, owner } = await setup()
    const id = await start(owner, 3)
    await run(t, id)
    const pageId = (await job(t, id))!.pageId
    const saved = (await units(t, id))[0]!.output
    if (trigger === "archive") await owner.mutation(api.cms.publication.archivePage, {
      pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration,
    })
    else await trash(t, owner, pageId)
    await run(t, id, 1)
    expect((await job(t, id))!.state).toBe("canceled")
    const restore = trigger === "archive" ? api.cms.publication.restorePage : api.cms.publication.restoreSoftDeletedPage
    await owner.mutation(restore, { pageId, expectedLifecycleGeneration: (await pageRows(t, pageId)).life.lifecycleGeneration })
    expect((await progress(owner)).find((row) => row.jobId === id)!.canResume).toBe(true)
    await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    await finish(t, id)
    expect((await units(t, id))[0]).toMatchObject({ output: saved, reused: true })
    expect(fake.generate).toHaveBeenCalledTimes(3)
  })
})


describe("silver walk: terminal review subscriptions", () => {
  test("a dismissed failed write also closes its subscribed review without weakening owner access", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await failJob(t, id)
    await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
    const closed = (await job(t, id))!
    await expect(owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })).resolves.toEqual({ jobId: id, kind: "write", pageId: closed.pageId, title: closed.title, locale: closed.locale, pageAvailable: false, closed: true, sections: [] })
    await expect(t.query(api.cms.aiJobs.pageJobResult, { jobId: id })).rejects.toThrow("UNAUTHENTICATED")
  })
})

// Stored review results are consequences, and survive an off/on cycle.
describe("Turning AI off while a job waits for review", () => {
  type AiConsequence = {
    code: "AI_JOBS_AWAITING_REVIEW"
    moduleId: "ai"
    jobCount: number
    moreJobs: boolean
    jobs: {
      jobId: Id<"aiJobs">
      kind: "write" | "translation"
      pageId: Id<"pages">
      title: string
      locale: string
      targetLocale?: string
      expiresAt: number
    }[]
  }
  const AI_OFF = [{ moduleId: "ai", enabled: false }]
  const offPreview = (owner: Owner, changes = AI_OFF) =>
    owner.query(api.cms.modules.preview, { changes })
  const aiConsequences = async (owner: Owner, changes = AI_OFF) =>
    ((await offPreview(owner, changes)).consequences as { code: string }[]).filter(
      (blocker): blocker is AiConsequence =>
        blocker.code === "AI_JOBS_AWAITING_REVIEW"
    )
  const commitOff = async (owner: Owner, changes = AI_OFF) =>
    owner.mutation(api.cms.modules.commit, {
      expectedConfigurationVersion: (await offPreview(owner, changes))
        .configurationVersion,
      changes,
    })

  test.each(["accept", "dismiss"] as const)(
    "a done write job is listed, retained off/on, and can then %s",
    async (action) => {
      const { t, owner, id, j } = await doneWrite(1)
      expect(await aiConsequences(owner)).toEqual([
        {
          code: "AI_JOBS_AWAITING_REVIEW",
          moduleId: "ai",
          jobCount: 1,
          moreJobs: false,
          jobs: [
            {
              jobId: id,
              kind: "write",
              pageId: j.pageId,
              title: j.title,
              locale: "en",
              expiresAt: j.expiresAt,
            },
          ],
        },
      ])
      const before = await job(t, id)
      await expect(commitOff(owner)).resolves.toMatchObject({ committed: true })
      expect(await job(t, id)).toEqual(before)
      const on = [{ moduleId: "ai", enabled: true }]
      await owner.mutation(api.cms.modules.commit, {
        expectedConfigurationVersion: (await offPreview(owner, on)).configurationVersion,
        changes: on,
      })
      expect(await job(t, id)).toEqual(before)
      if (action === "accept")
        await owner.mutation(api.cms.aiJobs.acceptPageJob, {
          jobId: id,
          chosen: [0],
        })
      else await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
      expect(await aiConsequences(owner)).toEqual([])
      await expect(commitOff(owner)).resolves.toMatchObject({ committed: true })
      expect(
        await t.run((ctx) => ctx.db.query("cmsModuleState").first())
      ).toMatchObject({ enabledModules: FORM_MODULES.map((moduleId) => ({ moduleId, configVersion: 1 })) })
    }
  )

  const notBlocking: [string, (t: App, owner: Owner) => Promise<void>][] = [
    [
      "a canceled job",
      async (t, owner) => cancelQueued(t, owner, await start(owner, 1)),
    ],
    ["a failed job", async (t, owner) => failJob(t, await start(owner, 1))],
    [
      "a capped job",
      async (t, owner) => {
        const id = await start(owner, 1)
        await cancelQueued(t, owner, id)
        await t.run((ctx) => ctx.db.patch("aiJobs", id, { state: "capped" }))
      },
    ],
    [
      "an expired job",
      async (t, owner) => {
        const id = await start(owner, 1)
        await finish(t, id)
        vi.setSystemTime((await job(t, id))!.expiresAt)
      },
    ],
    [
      "a reviewed job",
      async (t, owner) => {
        const id = await start(owner, 1)
        await finish(t, id)
        await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
      },
    ],
    [
      "a done job whose page is in Trash",
      async (t, owner) => {
        const id = await start(owner, 1)
        await finish(t, id)
        await trash(t, owner, (await job(t, id))!.pageId)
      },
    ],
    [
      "a translation job hidden because Multilingual is not ready",
      async (t, owner) => {
        fake.text = "Traduit"
        const pageId = await source(t, owner, "Source title")
        await giveSource(t, pageId, 1)
        const id = await startTranslation(owner, pageId)
        await finish(t, id)
        await setModules(t, ["ai"])
        expect(await progress(owner)).toEqual([])
      },
    ],
  ]
  // Changed by fix round 2: the commit itself now stops a running job, so this
  // case no longer expects the job rows to stay as they were until a later poll.
  test("a running job does not block AI off; the commit stops it, and AI on keeps that", async () => {
    const { t, owner } = await setup({ multilingual: true })
    const id = await start(owner, 1)
    expect(await aiConsequences(owner)).toEqual([])
    expect((await offPreview(owner)).blockers).toEqual([])
    await expect(commitOff(owner)).resolves.toMatchObject({ committed: true })
    const stopped = await job(t, id)
    expect(stopped).toMatchObject({ state: "canceling", stopReason: "canceled" })
    const changes = [{ moduleId: "ai", enabled: true }]
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: (await offPreview(owner, changes)).configurationVersion })
    expect(await job(t, id)).toEqual(stopped)
  })
  test.each(notBlocking)("%s does not block AI off", async (_name, arrange) => {
    const { t, owner } = await setup({ multilingual: true })
    await arrange(t, owner)
    const before = await t.run((ctx) => ctx.db.query("aiJobs").collect())
    const expected = before.filter((row) => row.state === "done" && row.reviewedAt === undefined && (row.kind !== "translation" || row.suggestion))
    const consequences = await aiConsequences(owner)
    expect(consequences.flatMap((entry) => entry.jobs).map((row) => row.jobId).sort()).toEqual(expected.map((row) => row._id).sort())
    expect((await offPreview(owner)).blockers).toEqual([])
    await expect(commitOff(owner)).resolves.toMatchObject({ committed: true })
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual(before)
    const changes = [{ moduleId: "ai", enabled: true }]
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: (await offPreview(owner, changes)).configurationVersion })
    expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual(before)
  })

  test.each(["accept", "dismiss"] as const)(
    "every named job passes the shared rule, is listed with the same expiry, and %s clears it",
    async (action) => {
      const { t, owner } = await setup({ multilingual: true })
      const writeId = await start(owner, 1)
      await finish(t, writeId)
      fake.text = "Traduit"
      const pageId = await source(t, owner, "Source title")
      await giveSource(t, pageId, 1)
      const translationId = await startTranslation(owner, pageId)
      await finish(t, translationId)
      const [blocker] = await aiConsequences(owner)
      expect(blocker!.jobs.map((named) => named.jobId)).toEqual([
        translationId,
        writeId,
      ])
      expect(blocker!.jobs[0]).toMatchObject({
        kind: "translation",
        pageId,
        locale: "fr",
        targetLocale: "fr",
      })
      const listed = await progress(owner)
      for (const named of blocker!.jobs) {
        const row = (await job(t, named.jobId))!
        expect(await t.run((ctx) => jobReviewableNow(ctx, row))).toBe(true)
        expect(
          listed.find((entry) => entry.jobId === named.jobId)
        ).toMatchObject({ state: "done", expiresAt: named.expiresAt })
        await owner.query(api.cms.aiJobs.pageJobResult, { jobId: named.jobId })
        if (action === "accept")
          await owner.mutation(api.cms.aiJobs.acceptPageJob, {
            jobId: named.jobId,
            chosen: named.kind === "write" ? [0] : [],
          })
        else
          await owner.mutation(api.cms.aiJobs.dismissPageJob, {
            jobId: named.jobId,
          })
        expect((await job(t, named.jobId))!.reviewedAt).toBeDefined()
      }
      await expect(commitOff(owner)).resolves.toMatchObject({ committed: true })
    }
  )

  test("turning another module off ignores a job waiting for review", async () => {
    const { t, owner } = await doneWrite(1)
    await setModules(t, ["ai", "redirects"])
    const changes = [{ moduleId: "redirects", enabled: false }]
    expect(await aiConsequences(owner, changes)).toEqual([])
    await expect(commitOff(owner, changes)).resolves.toMatchObject({
      committed: true,
    })
    expect(await aiConsequences(owner)).toHaveLength(1)
  })
})

describe("Page creator P2 API job contract", () => {
  test.each(["page"] as const)("creates the chosen %s draft without publishing", async (pageType) => {
    const { t, owner } = await setup()
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), pageType } })
    const j = (await job(t, id))!
    const page = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    expect(page!.page.pageType).toBe(pageType)
    expect(page!.page.status).toBe("draft")
    expect((page!.page.content!.en as { title: string }).title).toBe("A service")
    expect(j.systemPrompt).toMatch(/^You are the Page creator/)
    expect(j.outputContract).toBe("page-creator")
  })

  test("unsupported content types are refused before pricing/reservation or page creation", async () => {
    const { t, owner } = await setup()
    const before = await t.run((ctx) => ctx.db.query("pages").collect())
    // A type without AI page creation; Page stands in for it here.
    const capabilities = contentTypeDefs.page.capabilities as { aiPageCreation: boolean }
    capabilities.aiPageCreation = false
    try {
      await expect(owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), pageType: "page" } })).rejects.toMatchObject({ data: { code: "AI_PAGE_TYPE_UNSUPPORTED", pageType: "page" } })
    } finally {
      capabilities.aiPageCreation = true
    }
    expect(await jobCount(t)).toBe(0)
    expect((await status(t)).reservedMicros).toBe(0)
    expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual(before)
    expect(fake.generate).not.toHaveBeenCalled()
  })

  // M-G5: a stale wizard tab starts in a language the site no longer has.
  test.each(["enabled languages", "single language", "Multilingual"] as const)(
    "Start in a language that is not enabled is refused before a page, job or reservation (%s)",
    async (mode) => {
      const { t, owner } = await setup({ multilingual: mode === "Multilingual" })
      if (mode === "Multilingual") {
        await adoptJobLanguages(t, owner)
        await removeJobLanguage(t, owner, "fr")
      } else
        await t.run(async (ctx) => {
          const settings = (await ctx.db.query("siteSettings").first())!
          await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
          if (mode === "single language")
            await ctx.db.insert("siteLanguageAuthority", { key: "site-language-v1", mode: "single", currentLocale: "en", version: 1, updatedAt: Date.now() })
        })
      const before = await t.run((ctx) => ctx.db.query("pages").collect())
      await expect(owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), locale: "fr" } }))
        .rejects.toMatchObject({ data: "LOCALE_NOT_ENABLED" })
      expect(await t.run((ctx) => ctx.db.query("pages").collect())).toEqual(before)
      expect(await jobCount(t)).toBe(0)
      expect(await t.run((ctx) => ctx.db.query("aiJobUnits").collect())).toEqual([])
      expect(await t.run((ctx) => ctx.db.query("aiSpendingJobReservations").collect())).toEqual([])
      expect((await status(t)).reservedMicros).toBe(0)
      expect(fake.generate).not.toHaveBeenCalled()
      // Control: the same input in an enabled language still starts.
      expect((await job(t, await start(owner, 1)))!.locale).toBe("en")
    }
  )

  test("missing active-row tags requeue with a fresh claim exactly once; a second gap is saved and reviewable", async () => {
    const { t, owner } = await setup()
    fake.text = '[primary.heading]Only a heading[/primary.heading]\n[items[].title]["An active row"][/items[].title]'
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: "fixture-cards", purpose: "Details" }] } })
    const first = (await units(t, id))[0]!
    await run(t, id)
    const repair = (await units(t, id))[0]!
    expect(repair.state).toBe("waiting")
    expect(repair.claimToken).toBeUndefined()
    expect(repair.workId).toBeTruthy()
    expect(repair.workId).not.toBe(first.workId)
    expect(repair.repair).toMatchObject({ attempt: 1, gaps: expect.arrayContaining([{ code: "parse_gap", field: "items[].body" }]) })
    // A delayed duplicate callback cannot clear the repair's newer work id.
    await callback(t, first)
    expect((await units(t, id))[0]!.workId).toBe(repair.workId)
    await run(t, id)
    const saved = (await units(t, id))[0]!
    expect(saved.state).toBe("saved")
    expect(saved.workId).toBeUndefined()
    expect(saved.repair?.attempt).toBe(1)
    expect(saved.repair?.gaps.length).toBeGreaterThan(0)
    expect((await job(t, id))!.state).toBe("done")
    expect(fake.generate).toHaveBeenCalledTimes(2)
    expect(fake.generate.mock.calls[1]![0].input.prompt).toMatch(/Missing or invalid fields: .*items\[\]\.body/)
    const review = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
    expect(review.sections[0]).toMatchObject({ repair: saved.repair })
    expect((await status(t)).reservedMicros).toBe(0)
  })

  test("required writable emptiness repairs too, and succeeds on its one repair", async () => {
    const { t, owner } = await setup()
    fake.text = "[primary.heading] [/primary.heading]"
    const id = await start(owner, 1)
    await run(t, id)
    const gaps = (await units(t, id))[0]!.repair?.gaps
    expect(gaps).toContainEqual({ code: "required_empty", field: "primary.note" })
    expect(gaps).not.toContainEqual({ code: "required_empty", field: "primary.heading" })
    fake.text = "[primary.heading]A complete heading[/primary.heading]" + FORM_REQUIRED_COPY
    await run(t, id)
    expect((await units(t, id))[0]!.repair).toEqual({ attempt: 1, gaps: [] })
    expect((await job(t, id))!.state).toBe("done")
  })

  test.each([
    ["Latest news", 2, { attempt: 1, gaps: [] }],
    ["[primary.heading][/primary.heading]", 1, undefined],
  ] as const)("a heading-only section that AI answers with %j takes %i call(s)", async (answer, calls, repair) => {
    const { t, owner } = await setup()
    fake.text = answer
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: "fixture-heading", purpose: "News" }] } })
    await run(t, id)
    if (calls === 2) {
      expect((await units(t, id))[0]).toMatchObject({ state: "waiting", repair: { attempt: 1, gaps: [{ code: "parse_gap", field: "primary.heading" }] } })
      fake.text = "[primary.heading]Latest news[/primary.heading]"
      await run(t, id)
    }
    const [unit] = await units(t, id)
    expect(unit!.state).toBe("saved")
    expect(unit!.repair).toEqual(repair)
    expect(JSON.stringify(unit!.output).includes("Latest news")).toBe(calls === 2)
    expect(fake.generate).toHaveBeenCalledTimes(calls)
    expect((await job(t, id))!.state).toBe("done")
  })

  test("owner 2026-12-23: an answer whose only gap is an empty heading is saved without a second call or a repair note", async () => {
    const { t, owner } = await setup()
    fake.text = "[primary.heading] [/primary.heading]" + FORM_REQUIRED_COPY
    const id = await start(owner, 1)
    await run(t, id)
    const [unit] = await units(t, id)
    expect(unit!.state).toBe("saved")
    expect(unit!.repair).toBeUndefined()
    expect(fake.generate).toHaveBeenCalledTimes(1)
    expect((await job(t, id))!.state).toBe("done")
  })

  test.each([0, 1])("Owner 2026-11-28: Accept saves incomplete old drafts, Publish checks only chosen unit %i", async (index) => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    await finish(t, id)
    const j = (await job(t, id))!
    const before = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    const all = await units(t, id)
    const empty = (await import("./lib/blocks")).createDefaultBlock(fixtureHeroType)
    await t.run(async (ctx) => {
      await ctx.db.patch("aiJobUnits", all[0]!._id, { output: empty, repair: undefined })
      await ctx.db.patch("aiJobUnits", all[1]!._id, { repair: undefined })
    })
    // Pre-change rows have no repair property and still validate.
    const { validate } = await import("convex-helpers/validators")
    expect(validate(schema.doc("aiJobUnits"), (await units(t, id))[0]!)).toBe(true)
    expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [index] })).toMatchObject({ saved: 1 })
    expect(await owner.query(api.cms.pages.getForEdit, { id: j.pageId })).not.toEqual(before)
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    const checklist = await owner.query(api.cms.pages.getPrePublishChecklist, { pageId: j.pageId })
    const missing = checklist.blockers.filter(item => item.params?.blockId === empty.id)
    expect(missing.map(item => item.field).sort()).toEqual(index === 0
      ? ["items", "primary.description"].map(field => `content.en.blocks.${empty.type}.${field}`)
      : [])
    for (const item of missing) expect(item).toMatchObject({ code: "missing_required_block_field", locales: ["en"] })
  })

  test("A2 walk J7: Start refuses a block whose module is off before any job; Accept refuses it after the module went off", async () => {
    const { t, owner } = await setup({ form: false })
    const rows = () => t.run(async (ctx) => [
      (await ctx.db.query("aiJobs").collect()).length,
      (await ctx.db.query("pages").collect()).length,
    ])
    await expect(start(owner, 1)).rejects.toThrow("AI_JOB_BLOCK_MODULE_OFF")
    expect(await rows()).toEqual([0, 0])
    await setModules(t, ["ai", ...FORM_MODULES])
    const id = await start(owner, 1)
    await finish(t, id)
    const j = (await job(t, id))!
    const before = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    await setModules(t, ["ai"])
    await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).rejects.toThrow("AI_JOB_BLOCK_MODULE_OFF")
    expect(await owner.query(api.cms.pages.getForEdit, { id: j.pageId })).toEqual(before)
    expect((await job(t, id))!.reviewedAt).toBeUndefined()
  })

  test("a placeholder image alone passes Accept in French", async () => {
    const { t, owner } = await setup()
    fake.text = "[primary.description]Une description complète.[/primary.description]"
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), locale: "fr", rows: [{ blockType: fixtureHeroType, purpose: "Présentation" }] } })
    await finish(t, id)
    await t.run(async ctx => {
      const unit = (await ctx.db.query("aiJobUnits").withIndex("by_jobId_and_index", q => q.eq("jobId", id)).unique())!
      const complete = asFixtureHero(createSampleBlock(fixtureHeroType)); complete.primary.image = { url: "/block-placeholders/placeholder.png" }
      await ctx.db.patch("aiJobUnits", unit._id, { output: fixtureAsBlock(complete) as InstalledBlock, repair: undefined })
    })
    expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).toMatchObject({ saved: 1 })
    const page = await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })
    expect((page!.page.content!.fr as { blocks: unknown[] }).blocks).toHaveLength(1)
  })
})

test("P2 completion class guard: repair enqueue failure stops durably without throwing and Resume keeps the repair budget", async () => {
  const { t, owner } = await setup()
  fake.text = "[primary.heading] [/primary.heading]"
  const id = await start(owner, 1)
  const first = (await units(t, id))[0]!
  await t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: first._id })
  expect((await units(t, id))[0]!.repair?.attempt).toBe(1)
  const { pageJobPool } = await import("./lib/ai/pageJobLifecycle")
  const enqueue = vi.spyOn(pageJobPool, "enqueueAction").mockRejectedValueOnce(new Error("P2_QUEUE_UNAVAILABLE"))
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    await expect(callback(t, first)).resolves.toBeUndefined()
    expect(logged).toHaveBeenCalledWith("AI_PAGE_JOB_COMPLETION_FAILED")
    expect((await job(t, id))!.state).toBe("failed")
    expect((await units(t, id))[0]).toMatchObject({ state: "failed", repair: { attempt: 1 } })
    expect((await units(t, id))[0]!.workId).toBeUndefined()
    expect((await status(t)).reservedMicros).toBe(0)
    await callback(t, first)
    expect((await job(t, id))!.state).toBe("failed")
    await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    expect((await units(t, id))[0]!.repair?.attempt).toBe(1)
    fake.text = "[primary.heading]Complete heading[/primary.heading]" + FORM_REQUIRED_COPY
    await run(t, id)
    expect((await job(t, id))!.state).toBe("done")
    expect((await units(t, id))[0]!.repair).toEqual({ attempt: 1, gaps: [] })
    expect(fake.generate).toHaveBeenCalledTimes(2)
  } finally {
    enqueue.mockRestore()
    logged.mockRestore()
  }
})


describe("output contract compatibility through API Resume", () => {
  async function admissionSnapshot(t: App, id: Id<"aiJobs">) {
    return {
      job: await job(t, id),
      units: await units(t, id),
      spending: await t.run(async (ctx) => ({
        attempts: await ctx.db.query("aiSpendingAttempts").collect(),
        reservations: await ctx.db.query("aiSpendingJobReservations").collect(),
        months: await ctx.db.query("aiSpendingMonths").collect(),
        audit: await ctx.db.query("aiAuditLog").collect(),
      })),
    }
  }

  test("unmarked paused write Resume refuses without changes or spending and Dismiss still works", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await cancelQueued(t, owner, id)
    await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    const before = await admissionSnapshot(t, id)
    await expect(owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    expect(await admissionSnapshot(t, id)).toEqual(before)
    expect(fake.beforeAdmission).not.toHaveBeenCalled()
    expect(fake.generate).not.toHaveBeenCalled()
    await expect(owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })).resolves.toEqual({ pageMovedToTrash: true })
    expect((await job(t, id))!.reviewedAt).toBeDefined()
    expect((await units(t, id))[0]!.output).toBeUndefined()
  })

  test("unmarked queued write refuses cloud claim and scheduled worker before changes or spending", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    const before = await admissionSnapshot(t, id)
    expect(await claim(t, id)).toBeNull()
    await expect(t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: before.units[0]!._id })).resolves.toBeNull()
    expect(await admissionSnapshot(t, id)).toEqual(before)
    expect(fake.beforeAdmission).not.toHaveBeenCalled()
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("unmarked write claimed before upgrade refuses final provider admission without spending", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    fake.beforeAdmission.mockImplementationOnce(async () => {
      expect((await units(t, id))[0]!.state).toBe("inProgress")
      await t.run((ctx) => ctx.db.patch("aiJobs", id, { outputContract: undefined }))
    })
    const beforeSpending = (await admissionSnapshot(t, id)).spending
    await expect(t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: (await units(t, id))[0]!._id })).rejects.toThrow("AI_JOB_NOT_REVIEWABLE")
    expect((await admissionSnapshot(t, id)).spending).toEqual(beforeSpending)
    expect((await units(t, id))[0]!.attemptKeys).toEqual([])
    expect(fake.generate).not.toHaveBeenCalled()
  })

  test("unmarked write completion does not enqueue the next unit", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    const [first, next] = await units(t, id)
    await t.run(async (ctx) => {
      await ctx.db.patch("aiJobs", id, { outputContract: undefined })
      await ctx.db.patch("aiJobUnits", first!._id, {
        state: "saved",
        output: createSampleBlock(fixtureHeroType),
      })
    })
    const { pageJobPool } = await import("./lib/ai/pageJobLifecycle")
    const enqueue = vi.spyOn(pageJobPool, "enqueueAction")
    try {
      const beforeSpending = (await admissionSnapshot(t, id)).spending
      await callback(t, first!)
      expect(enqueue.mock.calls.length).toBe(0)
      expect((await units(t, id))[1]).toEqual(next)
      expect((await units(t, id))[0]!.workId).toBeUndefined()
      expect((await admissionSnapshot(t, id)).spending).toEqual(beforeSpending)
      expect(fake.generate).not.toHaveBeenCalled()
      await cancelQueued(t, owner, id)
      await expect(owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })).resolves.toEqual({ pageMovedToTrash: true })
    } finally {
      enqueue.mockRestore()
    }
  })

  test("marked Resume retains prompt/parser/profile/pricing/repair contract", async () => {
    const { t, owner } = await setup()
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: fixtureHeroType, purpose: "Open" }] } })
    expect((await job(t, id))!.outputContract).toBe("page-creator")
    const initialEstimate = (await job(t, id))!.estimateMicros
    await cancelQueued(t, owner, id)
    await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    expect((await job(t, id))!.outputContract).toBe("page-creator")
    expect((await job(t, id))!.estimateMicros).toBe(initialEstimate)
    fake.text = "[description]Old output[/description]\n[buttons]\n- Read more\n[/buttons]"
    await run(t, id)
    const request = fake.generate.mock.calls[0]![0]
    expect(fake.beforeAdmission.mock.calls.at(-1)![0].profile).toBe("page-creation")
    expect("prompt" in request.input ? request.input.prompt : "").toContain("[primary.description]")
    expect((await units(t, id))[0]!).toMatchObject({ state: "waiting", repair: { attempt: 1 } })
  })

  test.each([false, true].flatMap((marked) => ["accept", "dismiss"].map((action) => ({ marked, action }))))("mark=$marked persisted old label-only CTA $action", async ({ marked, action }) => {
    const oldOutput = asFixtureHero(createSampleBlock(fixtureHeroType))
    const { t, owner } = await setup()
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: fixtureHeroType, purpose: "Open" }] } })
    await t.run(async (ctx) => {
      const unit = (await ctx.db.query("aiJobUnits").withIndex("by_jobId_and_index", (q) => q.eq("jobId", id)).unique())!
      await ctx.db.patch("aiJobs", id, { outputContract: marked ? "page-creator" : undefined, state: "done" })
      const output = fixtureAsBlock({ ...structuredClone(oldOutput), items: [{ label: "Read more", link: { type: "none" as const }, withIcon: false, enabled: true }] }) as InstalledBlock
      await ctx.db.patch("aiJobUnits", unit._id, { state: "saved", output, workId: undefined })
    })
    const before = await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })
    const beforeJob = await job(t, id)
    const beforeUnits = await units(t, id)
    if (action === "dismiss") {
      await owner.mutation(api.cms.aiJobs.dismissPageJob, { jobId: id })
      expect((await job(t, id))!.reviewedAt).toBeDefined()
      expect(await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })).toBeNull()
    } else if (marked) {
      // Owner 2026-12-06: Save accepts unresolved links, Publish waits.
      const pageId = beforeJob!.pageId
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).resolves.toMatchObject({ saved: 1 })
      expect((await job(t, id))!.reviewedAt).toBeDefined()
      expect((await units(t, id))[0].output).toBeUndefined()
      expect(await owner.query(api.cms.pages.getForEdit, { id: pageId })).not.toEqual(before)
      const checklist = await owner.query(api.cms.pages.getPrePublishChecklist, { pageId })
      expect(checklist.blockers).toContainEqual(expect.objectContaining({
        code: "missing_required_block_field", params: expect.objectContaining({ variant: "link_pair" }),
      }))
    } else {
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).rejects.toMatchObject({
        data: "AI_JOB_NOT_REVIEWABLE",
      })
      expect(await job(t, id)).toEqual(beforeJob)
      expect(await units(t, id)).toEqual(beforeUnits)
      expect(await owner.query(api.cms.pages.getForEdit, { id: (await job(t, id))!.pageId })).toEqual(before)
    }
  })
})


describe("R3 queued repair completion class guard", () => {
  test.each(["failed", "canceled"] as const)("pre-claim %s stops without re-enqueue; Resume retains only the remaining repair", async (kind) => {
    const { t, owner } = await setup()
    fake.text = "[primary.heading] [/primary.heading]"
    const id = await start(owner, 1)
    const initialEstimate = (await job(t, id))!.estimateMicros
    await run(t, id)
    const queued = (await units(t, id))[0]!
    expect(queued).toMatchObject({ state: "waiting", repair: { attempt: 1 } })
    const evidence = queued.output
    const { pageJobPool } = await import("./lib/ai/pageJobLifecycle")
    const enqueue = vi.spyOn(pageJobPool, "enqueueAction")
    try {
      await expect(callback(t, queued, kind)).resolves.toBeUndefined()
      expect(enqueue.mock.calls.length).toBe(0)
      expect((await job(t, id))!.state).toBe("failed")
      expect((await units(t, id))[0]).toMatchObject({ state: "failed", output: evidence, repair: queued.repair })
      expect((await units(t, id))[0]!.workId).toBeUndefined()
      expect((await status(t)).reservedMicros).toBe(0)
      await callback(t, queued, kind)
      expect(enqueue.mock.calls.length).toBe(0)
      await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect((await job(t, id))!.estimateMicros).toBe(initialEstimate / 2)
      expect((await units(t, id))[0]!.repair?.attempt).toBe(1)
      await callback(t, queued) // stale success cannot clear resumed work
      expect((await units(t, id))[0]!.workId).toBeTruthy()
      fake.text = "[primary.heading]Complete heading[/primary.heading]" + FORM_REQUIRED_COPY
      await run(t, id)
      expect((await units(t, id))[0]!.repair).toEqual({ attempt: 1, gaps: [] })
      expect((await job(t, id))!.state).toBe("done")
      expect(fake.generate).toHaveBeenCalledTimes(2)
    } finally { enqueue.mockRestore() }
  })
})


describe("R3 API overflow admission class guard", () => {
  test.each([false, true])("real worker/save/Accept repaired=%s", async (repaired) => {
    const { t, owner } = await setup()
    const raw = (count: number) => ["[primary.heading]A complete heading[/primary.heading]", "[primary.intro]Details[/primary.intro]",
      `[items[].icon]${JSON.stringify(Array.from({ length: count }, () => "Zap"))}[/items[].icon]`,
      `[items[].title]${JSON.stringify(Array.from({ length: count }, (_, i) => `Feature ${i}`))}[/items[].title]`,
      `[items[].body]${JSON.stringify(Array.from({ length: count }, () => "Details"))}[/items[].body]`,
    ].join("\n")
    fake.text = raw(7)
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(repaired ? 1 : 2), rows: Array.from({length: repaired ? 1 : 2}, () => ({ blockType: "fixture-cards", purpose: "Details" })) } })
    const j = (await job(t, id))!
    const before = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
    await run(t, id)
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting", repair: { attempt: 1, gaps: expect.arrayContaining([{ code: "list_overflow", field: "items" }]) } })
    expect(fake.generate.mock.calls[0]![0].input.prompt).toContain("items: 1–6 rows (maximum 6)")
    fake.text = raw(repaired ? 2 : 7)
    await run(t, id)
    const saved = (await units(t, id))[0]!
    expect(saved.state).toBe("saved")
    expect(fake.generate).toHaveBeenCalledTimes(2)
    if (!repaired) {
      fake.text = raw(2)
      await run(t, id, 1)
    }
    expect((await job(t, id))!.state).toBe("done")
    expect((await status(t)).reservedMicros).toBe(0)
    if (repaired) {
      expect(saved.repair).toEqual({ attempt: 1, gaps: [] })
      expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).toMatchObject({ saved: 1 })
    } else {
      const evidence = await units(t, id)
      await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [0] })).rejects.toMatchObject({ data: { code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps: expect.arrayContaining([expect.objectContaining({ code: "list_overflow", path: "items", field: "content.en.blocks.fixture-cards.items" })]) } })
      expect(await owner.query(api.cms.pages.getForEdit, { id: j.pageId })).toEqual(before)
      expect((await job(t, id))!.reviewedAt).toBeUndefined()
      expect(await units(t, id)).toEqual(evidence)
      // Unticking the overflowing block admits only the complete sibling.
      expect(await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [1] })).toMatchObject({ saved: 1 })
    }
  })
  test("omitted zero-min rows require one repair under R1", async () => {
    const { t, owner } = await setup()
    fake.text = "[primary.heading]Heading only[/primary.heading]\n[primary.intro]Intro[/primary.intro]"
    const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(1), rows: [{ blockType: "fixture-cards", purpose: "Details" }] } })
    await run(t, id)
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting" })
    expect((await units(t, id))[0]!.repair).toMatchObject({ attempt: 1, gaps: expect.arrayContaining([{ code: "required_empty", field: "items" }]) })
    expect(fake.generate).toHaveBeenCalledTimes(1)
  })
})


test("A2 walk J7: one-shot generatePageBlock refuses a block whose module is off before any model call", async () => {
  const { owner } = await setup({ form: false })
  fake.generate.mockClear()
  await expect(owner.action(api.agents.contentWriter.generatePageBlock, { blockType: fixtureFormType, pageBrief: "Service", purpose: "Details", locale: "en" })).rejects.toThrow("AI_JOB_BLOCK_MODULE_OFF")
  expect(fake.generate).not.toHaveBeenCalled()
})

test.each(["missing", "overflow"])("R3 one-shot API %s refuses unusable output", async (kind) => {
  const { owner } = await setup()
  fake.text = kind === "missing" ? "No tagged fields." : ["[primary.heading]Heading[/primary.heading]",
    `[items[].label]${JSON.stringify(Array(7).fill("Feature"))}[/items[].label]`,
    `[items[].value]${JSON.stringify(Array(7).fill("Details"))}[/items[].value]`,
  ].join("\n")
  await expect(owner.action(api.agents.contentWriter.generatePageBlock, { blockType: fixtureFormType, pageBrief: "Service", purpose: "Details", locale: "en" })).rejects.toThrow("INVALID_OUTPUT")
  expect(fake.generate).toHaveBeenCalledTimes(1)
})


test.each(["required_empty", "parse_gap", "list_overflow"] as const)("R3 widen-only repair validator admits %s without changing old shapes", async (code) => {
  const { validate } = await import("convex-helpers/validators")
  expect(validate(aiJobRepairValidator, { attempt: 1, gaps: [{ code, field: "items" }] })).toBe(true)
  expect(validate(aiJobRepairValidator, { attempt: 0, gaps: [] })).toBe(true)
  expect(schema.tables.aiJobUnits.validator.fields.repair.isOptional).toBe("optional")
})

// P5 exposes only the saved write block on the existing guarded review query.
test("P5 saved blocks retain owner and per-job access guards", async () => {
  const { t, owner, id } = await doneWrite(2)
  const saved = (await units(t, id)).map((unit) => unit.output)
  const before = await job(t, id)
  const accounting = await status(t)
  const result = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
  expect(result.sections.map((section) => "block" in section ? section.block : undefined)).toEqual(saved)
  expect(await job(t, id)).toEqual(before)
  expect(await status(t)).toEqual(accounting)
  await expect(t.query(api.cms.aiJobs.pageJobResult, { jobId: id })).rejects.toThrow("UNAUTHENTICATED")
  await expect(t.withIdentity({ subject: "other-owner", tokenIdentifier: "other-owner" }).query(api.cms.aiJobs.pageJobResult, { jobId: id })).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch("aiJobs", id, { authId: "another-job-owner" }))
  const foreign = await job(t, id)
  await expect(owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })).rejects.toThrow("AI_JOB_NOT_FOUND")
  expect(await job(t, id)).toEqual(foreign)
})

test("P5 translation review sections retain their text-only shape", async () => {
  const { t, owner, id, j } = await doneTranslation(1)
  const result = await owner.query(api.cms.aiJobs.pageJobResult, { jobId: id })
  expect(result.kind).toBe("translation")
  expect(result.sections).toHaveLength(j.suggestion!.blocks.length)
  for (const [index, section] of result.sections.entries()) {
    expect(Object.keys(section).sort()).toEqual(["blockType", "fields", "index", "purpose"])
    expect(section).toMatchObject({ index, blockType: j.suggestion!.blocks[index]!.type, purpose: "" })
    expect(section.fields.length).toBeGreaterThan(0)
    for (const field of section.fields) {
      expect(Object.keys(field).sort()).toEqual(["label", "text"])
      expect(field.text).toContain("Traduit")
    }
  }
  expect(await job(t, id)).toEqual(j)
})

test.each(["en", "fr"] as const)("Fix4 Accept/checklist exact addresses and stored repair preservation %s", async (locale) => {
  const { t, owner } = await setup()
  const type = fixtureOfferType
  const id = await owner.mutation(api.cms.aiJobs.startPageJob, { input: { ...writeInput(3), locale, rows: [0, 1, 2].map((index) => ({ blockType: type, purpose: `Section ${index}` })) } })
  await finish(t, id)
  const j = (await job(t, id))!
  const all = await units(t, id)
  const registry = await import("./lib/blocks")
  const { EMPTY_PM_DOC } = await import("./lib/blocks/primitives")
  const { blockFieldGaps } = await import("./lib/blocks/requiredFields")
  const { buildPrePublishChecklistWithReferences } = await import("./lib/publishing/checklist")
  const { validate } = await import("convex-helpers/validators")
  // Test sections cross the generated union only after runtime validation below.
  const sample = asFixtureOffer(createSampleBlock(type))
  const section = (id: string, link: typeof sample.primary.link, primary: Partial<typeof sample.primary>) => fixtureAsBlock({
    ...sample, id, primary: { ...sample.primary, linkLabel: "Meet the product", link, ...primary },
    items: ["Demo", "Sign up"].map((label) => ({ id: label, label, link, variant: "primary" as const, withIcon: false, enabled: true })),
  }) as InstalledBlock
  const complete = section((all[0].output as { id: string }).id, { type: "external", url: "https://example.com/careers" }, { image: { url: "/block-samples/offer.webp", width: 1500, height: 1201, alt: "A studio" } })
  const empty = section((all[2].output as { id: string }).id, { type: "none" }, { text: EMPTY_PM_DOC, image: { url: "/block-placeholders/placeholder.png", width: 1200, height: 800, alt: "" } })
  expect(validate(registry.installedBlockValidator, complete, { throw: true })).toBe(true)
  expect(validate(registry.installedBlockValidator, empty, { throw: true })).toBe(true)
  const definition = registry.readBlockDefinition(type)!
  expect(blockFieldGaps(definition, complete).filter(({ code }) => code !== "placeholder_image")).toEqual([])
  const repair = { attempt: 1, gaps: [{ code: "list_overflow" as const, field: "items" }, { code: "parse_gap" as const, field: "items.0.label" }] }
  await t.run(async (ctx) => {
    await ctx.db.patch("aiJobUnits", all[0]._id, { output: complete, repair: undefined })
    await ctx.db.patch("aiJobUnits", all[2]._id, { output: empty, repair })
  })
  const beforeUnits = await units(t, id)
  expect(validate(schema.doc("aiJobUnits"), beforeUnits[2], { throw: true })).toBe(true)
  const beforeJob = await job(t, id)
  const beforePage = await owner.query(api.cms.pages.getForEdit, { id: j.pageId })
  const beforeAccounting = await status(t)
  const failure = await owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [2, 0] }).catch((error: unknown) => error)
  expect(failure).toMatchObject({ data: { code: "AI_JOB_REQUIRED_FIELDS_MISSING" } })
  const refusal = (failure as { data: { gaps: { code?: string; path?: string; field: string; blockIndex: number; blockId: string; blockType: string; locale: string }[] } }).data
  // Owner 2026-11-28: only overflow blocks Save. Publish checks content.
  expect(refusal.gaps).toHaveLength(1)
  for (const gap of refusal.gaps) expect(gap).toMatchObject({ blockIndex: 1, blockId: empty.id, blockType: type, locale })
  const common = blockFieldGaps(definition, empty).filter(gap => gap.code !== "placeholder_image").map(gap => `content.${locale}.blocks.${type}.${gap.path.replace(/\.(\d+)/g, "[$1]")}`).sort()
  expect(common).toEqual(["primary.text", "primary.link", "items[0].link", "items[1].link"].map((path) => `content.${locale}.blocks.${type}.${path}`).sort())
  expect(refusal.gaps.filter(({ code }) => code === "list_overflow")).toEqual([{
    locale, blockIndex: 1, blockType: type, blockId: empty.id, code: "list_overflow", path: "items", field: `content.${locale}.blocks.${type}.items`,
  }])
  const stored = await t.run((ctx) => ctx.db.get("pages", j.pageId))
  if (!stored) throw new Error("Missing test page")
  const page = { ...stored, content: { [locale]: { title: "Page", blocks: [empty] } } } as unknown as Doc<"pages">
  const checklist = await t.run((ctx) => buildPrePublishChecklistWithReferences(ctx, page, { defaultLocale: locale, enabledLocales: [locale] }))
  const required = checklist.blockers.filter(({ code }) => code === "missing_required_block_field")
  expect(required.filter(({ params }) => params?.variant !== "image").map(({ field }) => field).sort()).toEqual(common)
  // The grey placeholder image is a Publish warning, not a blocker (required-fields unit).
  expect(required.filter(({ params }) => params?.variant === "image")).toEqual([])
  expect(checklist.warnings.filter(({ code }) => code === "placeholder_image").map(({ field }) => field)).toEqual([`content.${locale}.blocks.${type}.primary.image`])
  expect(blockFieldGaps(definition, empty).map(({ path }) => path).sort()).toEqual(["primary.link", "primary.text", "primary.image", "items.0.link", "items.1.link"].sort())
  expect(await units(t, id)).toEqual(beforeUnits)
  expect((await units(t, id))[2].repair).toEqual(repair)
  expect(await job(t, id)).toEqual(beforeJob)
  expect(await owner.query(api.cms.pages.getForEdit, { id: j.pageId })).toEqual(beforePage)
  expect(await status(t)).toEqual(beforeAccounting)
})


test.each(["expiry", "page", "language"] as const)("AI off/on preserves results while %s changes, and acceptance remains guarded", async (trigger) => {
  const base = trigger === "language" ? await setup({ multilingual: true }) : await setup()
  const { t, owner } = base
  if (trigger === "language") await adoptJobLanguages(t, owner)
  const id = trigger === "language" ? await translate(owner, await source(t, owner)) : await start(owner, 1)
  await finish(t, id)
  const before = (await job(t, id))!
  const toggleAi = async (enabled: boolean) => {
    const changes = [{ moduleId: "ai", enabled }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    return owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  }
  await toggleAi(false)
  expect(await job(t, id)).toEqual(before)
  if (trigger === "expiry") {
    vi.setSystemTime(before.expiresAt)
    await t.mutation(internal.cms.aiJobs.expireJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("expired")
  } else if (trigger === "page") await purgeJobPage(t, owner, before.pageId, true)
  else await removeJobLanguage(t, owner, "fr")
  const afterTrigger = await job(t, id)
  await toggleAi(true)
  expect(await job(t, id)).toEqual(afterTrigger)
  await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: trigger === "language" ? [] : [0] }))
    .rejects.toThrow(trigger === "expiry" ? "AI_JOB_EXPIRED" : trigger === "page" ? "AI_JOB_SOURCE_UNAVAILABLE" : "LOCALE_NOT_ENABLED")
})


test("AI consequences list the newest 20 stored results with the exact bounded count and stored expiry", async () => {
  const { t, owner, id } = await doneWrite(1)
  const template = (await job(t, id))!
  await t.run(async (ctx) => {
    const { _id, _creationTime, ...fields } = template
    void _id; void _creationTime
    for (let index = 1; index < 100; index++) await ctx.db.insert("aiJobs", { ...fields, title: `Result ${index}` })
  })
  const before = await t.run((ctx) => ctx.db.query("aiJobs").collect())
  const changes = [{ moduleId: "ai", enabled: false }]
  const preview = await owner.query(api.cms.modules.preview, { changes })
  const consequence = preview.consequences.find((entry) => entry.code === "AI_JOBS_AWAITING_REVIEW")!
  expect(consequence).toMatchObject({ jobCount: 100, moreJobs: false })
  if (consequence.code !== "AI_JOBS_AWAITING_REVIEW") throw new Error("missing AI consequence")
  expect(consequence.jobs).toHaveLength(20)
  expect(consequence.jobs.map((row) => row.jobId)).toEqual(before.slice(-20).reverse().map((row) => row._id))
  expect(consequence.jobs.every((row) => row.expiresAt === template.expiresAt)).toBe(true)
  await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual(before)
  const on = [{ moduleId: "ai", enabled: true }]
  await owner.mutation(api.cms.modules.commit, { changes: on, expectedConfigurationVersion: preview.configurationVersion + 1 })
  expect(await t.run((ctx) => ctx.db.query("aiJobs").collect())).toEqual(before)
})

// Fix round 2 (module switch-off): switching AI off ends active AI work in the
// commit itself. A late save or a new attempt with an old claim is refused,
// also after a quick off and on, and the warning counts only finished results.
describe("Switching AI off ends active AI work in the same commit", () => {
  const toggleAi = async (owner: Owner, enabled: boolean) => {
    const changes = [{ moduleId: "ai", enabled }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    return owner.mutation(api.cms.modules.commit, {
      changes,
      expectedConfigurationVersion: preview.configurationVersion,
    })
  }
  /** Off, a moment later on again: the stamp of AI moves forward. */
  const quickOffOn = async (owner: Owner) => {
    await toggleAi(owner, false)
    vi.setSystemTime(Date.now() + 1000)
    await toggleAi(owner, true)
  }
  type Claim = NonNullable<Awaited<ReturnType<typeof claim>>>
  const lateSave = (t: App, id: Id<"aiJobs">, c: Claim) =>
    t.mutation(internal.cms.aiJobs.saveUnit, {
      jobId: id,
      unitId: c.unit._id,
      claimToken: c.claimToken,
      output: formSample(),
    })
  /** The last unit is claimed and its attempt is settled: only the save is left. */
  async function lastUnitClaimed() {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await admit(t, id)
    await settle(t, "manual-attempt")
    return { t, owner, id, c }
  }
  const attempts = (t: App) => t.run((ctx) => ctx.db.query("aiSpendingAttempts").collect())

  test.each(["off", "off then on"] as const)(
    "AI %s: the late save of the last unit is refused and the job ends canceled",
   
    async (how) => {
      const { t, owner, id, c } = await lastUnitClaimed()
      if (how === "off") await toggleAi(owner, false)
      else await quickOffOn(owner)
      expect(await lateSave(t, id, c)).toBe(false)
      const [unit] = await units(t, id)
      expect(unit!.state).toBe("waiting")
      expect(unit!.output).toBeUndefined()
      expect(unit!.claimToken).toBeUndefined()
      await callback(t, c.unit)
      expect((await job(t, id))!.state).toBe("canceled")
      expect((await units(t, id))[0]!.output).toBeUndefined()
      expect((await status(t)).reservedMicros).toBe(0)
    }
  )

  test("AI off then on: the old claim admits no new provider attempt", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    await claim(t, id)
    await quickOffOn(owner)
    await expect(admit(t, id)).rejects.toThrow("no longer available")
    expect(await attempts(t)).toEqual([])
    expect((await job(t, id))!.state).toBe("canceling")
  })

  test("AI off then on: a queued unit starts no provider request and the job ends canceled", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const row = (await units(t, id))[0]!
    await quickOffOn(owner)
    await t.action(internal.agents.pageJobWorker.runUnit, { jobId: id, unitId: row._id })
    expect(fake.generate).not.toHaveBeenCalled()
    expect(await attempts(t)).toEqual([])
    await callback(t, row, "canceled")
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await status(t)).reservedMicros).toBe(0)
  })

  test("an open attempt still settles its real cost after the switch-off", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await admit(t, id)
    await toggleAi(owner, false)
    await settle(t, "manual-attempt")
    expect((await status(t)).spentMicros).toBeGreaterThan(0)
    await callback(t, c.unit, "failed")
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await status(t)).reservedMicros).toBe(0)
    expect((await units(t, id))[0]!.costMicros).toBeGreaterThan(0)
  })

  test("the last save commits just before the switch-off: the result stays for review", async () => {
    const { t, owner, id, c } = await lastUnitClaimed()
    expect(await lateSave(t, id, c)).toBe(true)
    await toggleAi(owner, false)
    // The completion callback is still pending: a job with every unit saved is
    // a complete result and ends done, not canceled.
    expect((await job(t, id))!.state).toBe("canceling")
    await callback(t, c.unit)
    expect((await job(t, id))!.state).toBe("done")
    expect((await units(t, id))[0]!.state).toBe("saved")
    expect((await units(t, id))[0]!.output).toBeDefined()
    await toggleAi(owner, true)
    const kept = (await job(t, id))!
    expect(await t.run((ctx) => jobReviewableNow(ctx, kept))).toBe(true)
  })

  test.each(["write", "translation"] as const)("a %s job ends canceled", async (kind) => {
    fake.text = "Traduit"
    const { t, owner } = await setup({ multilingual: true })
    let id: Id<"aiJobs">
    if (kind === "write") id = await start(owner, 2)
    else {
      const pageId = await source(t, owner, "Source title")
      await giveSource(t, pageId, 2)
      id = await startTranslation(owner, pageId)
    }
    await toggleAi(owner, false)
    expect((await job(t, id))!.state).toBe("canceling")
    expect((await job(t, id))!.stopReason).toBe("canceled")
    for (const row of await units(t, id)) if (row.workId) await callback(t, row, "canceled")
    expect((await job(t, id))!.state).toBe("canceled")
    expect((await status(t)).reservedMicros).toBe(0)
  })

  test.each(["success", "failed", "canceled"] as const)(
    "a withdrawn unit with a repair request ends the job canceled when the worker reports %s",
    async (outcome) => {
      const { t, owner } = await setup()
      const id = await start(owner, 1)
      const c = (await claim(t, id))!
      await t.run((ctx) => ctx.db.patch("aiJobUnits", c.unit._id, {
        repair: { gaps: [{ code: "required_empty", field: "primary.heading" }], attempt: 1 },
      }))
      await toggleAi(owner, false)
      await callback(t, c.unit, outcome)
      expect((await job(t, id))!.state).toBe("canceled")
      const [unit] = await units(t, id)
      expect(unit).toMatchObject({ state: "waiting", repair: { attempt: 1 } })
      expect(unit!.workId).toBeUndefined()
      expect(unit!.claimToken).toBeUndefined()
      expect((await status(t)).reservedMicros).toBe(0)
    }
  )

  test("turning another module off leaves a running job alone", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 2)
    await setModules(t, ["ai", ...FORM_MODULES, "redirects"])
    const before = { job: await job(t, id), units: await units(t, id) }
    const changes = [{ moduleId: "redirects", enabled: false }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
    expect(await job(t, id)).toEqual(before.job)
    expect(await units(t, id)).toEqual(before.units)
  })

  test("a canceling job keeps its own stop reason through the switch-off", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await t.run(async (ctx) => {
      await ctx.db.patch("aiJobs", id, { state: "canceling", stopReason: "capped" })
    })
    await toggleAi(owner, false)
    expect(await job(t, id)).toMatchObject({ state: "canceling", stopReason: "capped" })
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting" })
    expect((await units(t, id))[0]!.claimToken).toBeUndefined()
    await callback(t, c.unit, "canceled")
    expect(await job(t, id)).toMatchObject({ state: "capped" })
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting" })
  })

  test("Resume after AI is on again waits for the open work, then runs", async () => {
    const { t, owner } = await setup()
    const id = await start(owner, 1)
    const c = (await claim(t, id))!
    await admit(t, id)
    await quickOffOn(owner)
    await expect(owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })).rejects.toThrow("AI_JOB_NOT_RESUMABLE")
    await callback(t, c.unit, "canceled")
    expect((await job(t, id))!.state).toBe("canceled")
    // The attempt admitted before the switch-off is still open: Resume waits.
    await expect(owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })).rejects.toThrow("AI_JOB_STILL_SETTLING")
    await settle(t, "manual-attempt")
    await owner.mutation(api.cms.aiJobs.resumePageJob, { jobId: id })
    expect((await job(t, id))!.state).toBe("running")
    expect((await units(t, id))[0]).toMatchObject({ state: "waiting" })
  })

  describe("the AI warning counts finished results only", () => {
    const warning = async (owner: Owner) => {
      const changes = [{ moduleId: "ai", enabled: false }]
      const preview = await owner.query(api.cms.modules.preview, { changes })
      return preview.consequences.find((entry) => entry.code === "AI_JOBS_AWAITING_REVIEW")
    }
    const insertCopies = (t: App, template: Doc<"aiJobs">, state: Doc<"aiJobs">["state"], count: number) =>
      t.run(async (ctx) => {
        const { _id, _creationTime, ...fields } = template
        void _id; void _creationTime
        for (let index = 0; index < count; index++)
          await ctx.db.insert("aiJobs", { ...fields, state, title: `${state} ${index}` })
      })

    test("one finished result under 101 newer failed and canceled jobs is counted and listed", async () => {
      const { t, owner, id, j } = await doneWrite(1)
      await insertCopies(t, j, "failed", 51)
      await insertCopies(t, j, "canceled", 50)
      const consequence = await warning(owner)
      expect(consequence).toMatchObject({ jobCount: 1, moreJobs: false })
      expect(consequence!.code === "AI_JOBS_AWAITING_REVIEW" && consequence!.jobs.map((row) => row.jobId)).toEqual([id])
    })

    test("no finished result gives no warning although 101 other jobs wait", async () => {
      const { t, owner } = await setup()
      const id = await start(owner, 1)
      await cancelQueued(t, owner, id)
      await insertCopies(t, (await job(t, id))!, "failed", 101)
      expect(await warning(owner)).toBeUndefined()
    })

    test("101 finished results set moreJobs, count 100 and list the newest 20", async () => {
      const { t, owner, j } = await doneWrite(1)
      await insertCopies(t, j, "done", 100)
      const consequence = await warning(owner)
      expect(consequence).toMatchObject({ jobCount: 100, moreJobs: true })
      if (consequence?.code !== "AI_JOBS_AWAITING_REVIEW") throw new Error("missing AI consequence")
      expect(consequence.jobs).toHaveLength(20)
      const newest = (await t.run((ctx) => ctx.db.query("aiJobs").collect())).slice(-20).reverse()
      expect(consequence.jobs.map((row) => row.jobId)).toEqual(newest.map((row) => row._id))
    })

    test("100 finished results under 5 newer failed jobs: count 100, no more", async () => {
      const { t, owner, j } = await doneWrite(1)
      await insertCopies(t, j, "done", 99)
      await insertCopies(t, j, "failed", 5)
      expect(await warning(owner)).toMatchObject({ jobCount: 100, moreJobs: false })
    })
  })

  describe("a request that started before AI was switched on again", () => {
    const request = (attemptKey: string, anchorAttemptKey?: string) => ({
      attemptKey,
      ...(anchorAttemptKey ? { anchorAttemptKey } : {}),
      provider: "openai" as const,
      modelId: "gpt-5.6-terra",
      lane: "runtime" as const,
      profile: "page-creation" as const,
      phase: "page-fill" as const,
      inputTokens: 100,
      imageTokens: 0,
      maxOutputTokens: 100,
    })
    const admitRequest = (t: App, attemptKey: string, anchor?: string) =>
      t.mutation(internal.cms.ai.admitRuntimeAttempt, {
        authId: OWNER.subject,
        request: request(attemptKey, anchor),
      })

    test("a later request of the same operation is admitted while AI stays on", async () => {
      const { t } = await setup()
      await admitRequest(t, "root")
      await expect(admitRequest(t, "second", "root")).resolves.toMatchObject({ admitted: true })
    })

    test("a later request is refused after AI went off and on again", async () => {
      const { t, owner } = await setup()
      await admitRequest(t, "root")
      vi.setSystemTime(Date.now() + 1000)
      await quickOffOn(owner)
      await expect(admitRequest(t, "second", "root")).rejects.toThrow("no longer available")
      // A new operation after the switch-on starts a fresh root and goes on.
      vi.setSystemTime(Date.now() + 1000)
      await admitRequest(t, "fresh-root")
      await expect(admitRequest(t, "fresh-second", "fresh-root")).resolves.toMatchObject({ admitted: true })
    })
  })
})


test.each(["acceptPageJob", "locale copy"])("%s retains legacy button icons in an empty destination locale", async (route) => {
  fake.text = "Traduit"
  const { t, owner } = await setup({ multilingual: true })
  const pageId = await source(t, owner)
  await giveSource(t, pageId)
  const icons = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["old image"], { type: "image/png" }))
    const url = (await ctx.storage.getUrl(storageId))!
    await ctx.db.insert("media", { storageId, url, kind: "image", filename: "old.png", mimeType: "image/png", size: 9, uploadedAt: 1 })
    const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())!
    if (draft.pageType !== "page") throw new Error("Expected page")
    const block = asFixtureHero(draft.content.blocks![0])
    const icons = [{ storageId, url }, { url: "https://example.com/old.svg" }]
    block.items = icons.map((icon, i) => ({ label: `Old ${i}`, link: { type: "external", url: "https://example.com/old" }, withIcon: true, icon, enabled: true }))
    await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [fixtureAsBlock(block)] } })
    return icons
  })
  expect((await pageRows(t, pageId, "fr")).draft).toBeNull()
  const original = await draftBlocks(t, pageId, "en")
  if (route === "acceptPageJob") {
    const id = await startTranslation(owner, pageId)
    await finish(t, id)
    await expect(owner.mutation(api.cms.aiJobs.acceptPageJob, { jobId: id, chosen: [] })).resolves.toMatchObject({ saved: 1 })
  } else {
    // Exact handleCopyFrom assembly (page-editor.tsx): clone, regenerate rows, then block ID.
    const cloned = original.map(s => Object.assign({}, structuredClone(s),
      writeBlockFields(s as never, "en", { duplicate: true, identitiesOnly: true }).value,
      { id: crypto.randomUUID() }))
    await expect(ownerSave(t, owner, pageId, { locale: "fr", blocks: cloned })).resolves.toBeDefined()
  }
  const saved = asFixtureHero((await draftBlocks(t, pageId, "fr"))[0])
  expect(saved.id).not.toBe(original[0]!.id)
  expect(saved.items.map(row => JSON.stringify(row.icon))).toEqual(icons.map(icon => JSON.stringify(icon)))
})

test("the shapes of the functions are not too deep for Convex: site:prod reads them with function-spec", async () => {
  const depth = (value: unknown): number => value && typeof value === "object" ? 1 + Math.max(0, ...Object.values(value).map(depth)) : 0
  const [pages, jobs] = await Promise.all([import("./cms/pages"), import("./cms/aiJobs")])
  for (const read of [pages.getForEdit, pages.getPublicPageById, jobs.claimUnit])
    // Convex allows 64, and its own answer around a shape needs a few.
    expect(depth(JSON.parse((read as unknown as { exportReturns: () => string }).exportReturns()))).toBeLessThan(60)
})
