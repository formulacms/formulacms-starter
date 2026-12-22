/// <reference types="vite/client" />
import { prepareAuthSessions } from "../test-utils/convexAuthFixtures"
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { ConvexError } from "convex/values"
import { afterEach, describe, expect, test, vi } from "vitest"
import { BUNDLED_MODEL_CATALOG, catalogFromEntries, isNotOffered } from "../lib/ai/model-catalog"
import { DIRECT_PRICES } from "../lib/ai/price-quote"
import { api, internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import type { MutationCtx } from "./_generated/server"
import type { RuntimeSelectedProvider } from "./lib/aiConfig"
import { startCatalogRefresh, readSyncState } from "./lib/catalogRefresh"
import { API_PROVIDERS } from "../lib/ai/execution-contract"
import {
  ASSISTANT_PROFILES,
  RUNTIME_TASK_PROFILES,
  BLOCK_CREATOR_PROFILES,
  taskProfileTuple,
  defaultTupleFor,
  validateApiModelTuple,
  validateTupleForProfiles,
} from "../lib/ai/task-profiles"
import { ANTHROPIC_API_CATALOG } from "../lib/ai/capabilities/anthropic-api"
import { OPENAI_API_CATALOG } from "../lib/ai/capabilities/openai-api"
import { OPENROUTER_API_CATALOG } from "../lib/ai/capabilities/openrouter-api"
import { OPENROUTER_PORTABLE_EFFORTS } from "../lib/ai/openrouter-catalog"
import * as aiRuntime from "./lib/ai"
import type { ApiModelCapability, ApiModelTuple } from "../lib/ai/execution-contract"
import schema from "./schema"
import * as settingsQueries from "./cms/aiSettings"
import { loadProviderCatalog } from "./lib/aiCatalog"
import { resolveLocalApiTuple } from "../scripts/lib/ai-api-engine"
import rateLimiterTest from "@convex-dev/rate-limiter/test"

import { BUNDLED_CATALOG_ENTRIES } from "../lib/ai/model-catalog"
import { beginProviderCheck, finishProviderCheck, runtimeProviderKey } from "./lib/providerConnection"
import { seedAiDefaults } from "./lib/ai/seedDefaults"
const modules = import.meta.glob("./**/*.ts")

/** A normally configured fixture: a checked key and its successful live list.
 * This is opt-in setup, never a substitute for unchecked/refused-key cases. */
async function seedConnectedCatalogs(
  t: ReturnType<typeof convexTest>,
  providers: readonly ("openrouter" | "anthropic" | "openai")[]
) {
  await t.run(async (context) => {
    const ctx: MutationCtx = context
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

/** Initial defaults follow the model declaration in these live fixtures.
 * Saved tuples are asserted verbatim; this helper is only for unsaved defaults. */
function fixtureDefault(provider: (typeof API_PROVIDERS)[number], profile: (typeof RUNTIME_TASK_PROFILES)[number] | (typeof BLOCK_CREATOR_PROFILES)[number]) {
  const primary = taskProfileTuple(provider, profile)
  const capability = provider === "openrouter" ? OPENROUTER_API_CATALOG[primary.model] : BUNDLED_MODEL_CATALOG.get(provider, primary.model)!.capability!
  return { mode: "catalog", provider, model: primary.model,
    ...(capability.reasoning.kind === "effort" ? { reasoning: { kind: "effort", effort: capability.reasoning.providerDefault } } : {}),
  }
}

/** The shared catalog the Settings query reads, for direct resolver checks. */
async function liveCatalog(t: ReturnType<typeof convexTest>) {
  return catalogFromEntries(await t.run(async (ctx) =>
    (await Promise.all(API_PROVIDERS.map((provider) => loadProviderCatalog(ctx, provider)))).flat()
  ))
}

/** A synchronized OpenRouter row as the refresh stores it: priced, with a
 *  successful sync recorded, so the shared catalog reads the live list. */
async function insertSyncedOpenRouterRow(
  ctx: MutationCtx,
  row: Omit<Doc<"openRouterCatalogModels">, "_id" | "_creationTime">
) {
  const sync = await ctx.db.query("openRouterCatalogSync")
    .withIndex("by_key", (q) => q.eq("key", "openrouter")).unique()
  if (sync?.runId === "fixture-connected") {
    for (const previous of await ctx.db.query("openRouterCatalogModels").take(1000)) await ctx.db.delete("openRouterCatalogModels", previous._id)
    await ctx.db.patch("openRouterCatalogSync", sync._id, { runId: "fixture-snapshot" })
  }
  await ctx.db.insert("openRouterCatalogModels", {
    ceilingInputPerM: 1, ceilingOutputPerM: 2,
    vendorEfforts: row.reasoningEfforts, hasReasoning: row.reasoningEfforts.length > 0,
    ...(row.reasoningEfforts.length ? { defaultEffort: row.reasoningEfforts.includes("medium") ? "medium" as const : row.reasoningEfforts[0] } : {}),
    ...row,
  })
  if (!sync) throw new Error("A synchronized fixture needs its checked provider snapshot")
}

const SECRET_VALUES = {
  openrouter: "openrouter-secret-sentinel",
  anthropic: "anthropic-secret-sentinel",
  openai: "openai-secret-sentinel",
} as const

type Availability = Record<(typeof API_PROVIDERS)[number], boolean>

const PROVIDER_DEFAULTS = {
  openrouter: {
    mode: "catalog",
    provider: "openrouter",
    model: "google/gemini-3.5-flash",
    reasoning: { kind: "effort", effort: "high" },
  },
  anthropic: {
    mode: "catalog",
    provider: "anthropic",
    model: "claude-sonnet-5",
    reasoning: { kind: "effort", effort: "high" },
  },
  openai: {
    mode: "catalog",
    provider: "openai",
    model: "gpt-5.6-sol",
    reasoning: { kind: "effort", effort: "high" },
  },
} as const

/** Pins only `Date` to a day before the bundled `gpt-5.6-sol` price ends
 *  (2026-12-01), so these tests prove settings behavior on any later date.
 *  The suite's afterEach restores real timers. */
function pinClockBeforePriceEnd() {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(Date.UTC(2026, 10, 25))
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

function setAvailability(availability: Availability) {
  vi.stubEnv(
    "OPENROUTER_API_KEY",
    availability.openrouter ? SECRET_VALUES.openrouter : ""
  )
  vi.stubEnv(
    "ANTHROPIC_API_KEY",
    availability.anthropic ? SECRET_VALUES.anthropic : ""
  )
  vi.stubEnv("OPENAI_API_KEY", availability.openai ? SECRET_VALUES.openai : "")
}

async function seed(
  t: ReturnType<typeof convexTest>,
  selectedProvider?: RuntimeSelectedProvider
) {
  await seedConnectedCatalogs(t, API_PROVIDERS.filter((provider) => runtimeProviderKey(provider) !== undefined))
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsModuleState", {
      key: "owner",
      configurationVersion: 1,
      enabledModules: [{ moduleId: "ai", configVersion: 1 }],
    })
    await ctx.db.insert("cmsOwner", {
      key: "owner",
      authId: "admin-1",
      tokenIdentifier: "admin-1",
      establishedAt: 1,
      updatedAt: 1,
    })
    await ctx.db.insert("siteSettings", {
      siteName: "Test site",
      siteUrl: "https://example.test",
      defaultLocale: "en",
      enabledLocales: ["en"],
      aiProvider: "legacy-provider",
      aiDefaultModel: "legacy-model",
      ...(selectedProvider === undefined
        ? {}
        : { aiRuntime: { selectedProvider } }),
      updatedAt: 1,
    })
  })
}

function identity(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({ subject, email: `${subject}@example.test` })
}

function assertNoRuntimeSecretsOrLocalState(value: unknown) {
  const serialized = JSON.stringify(value)
  for (const secret of Object.values(SECRET_VALUES)) {
    expect(serialized).not.toContain(secret)
  }
  for (const forbidden of [
    "API_KEY",
    "NEXTCMS_DEV",
    "credentialPath",
    "subscriptionState",
    "localEngine",
    "claude-cli",
    "codex-cli",
  ]) {
    expect(serialized).not.toContain(forbidden)
  }
}

const productionAiStatusCases = (
  [undefined, "off", "openrouter", "anthropic", "openai"] as const
).flatMap((selected) =>
  Array.from({ length: 8 }, (_, mask) => ({
    label: selected ?? "legacy",
    selected,
    mask,
    availability: {
      openrouter: Boolean(mask & 1),
      anthropic: Boolean(mask & 2),
      openai: Boolean(mask & 4),
    } satisfies Availability,
  }))
)

describe("cms.ai Production AI status", () => {
  test("keeps the committed catalog and readiness owner-gated", async () => {
    setAvailability({ openrouter: true, anthropic: false, openai: false })
    const t = convexTest(schema, modules)
    await seed(t)

    await expect(t.query(api.cms.ai.getModelsSettings, {})).rejects.toThrow(
      /UNAUTHENTICATED/
    )
    // Community operation access is owner-bound. The inherited editor role is
    // retained as Team evidence and does not grant Community access.
    await expect(
      identity(t, "editor-1").query(api.cms.ai.getModelsSettings, {})
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)
    await expect(
      identity(t, "viewer-1").query(api.cms.ai.getModelsSettings, {})
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)

    await expect(t.query(api.cms.ai.isConfigured, {})).rejects.toThrow(
      /UNAUTHENTICATED/
    )
    await expect(
      identity(t, "admin-1").query(api.cms.ai.isConfigured, {})
    ).resolves.toBe(false)
    await expect(
      identity(t, "editor-1").query(api.cms.ai.isConfigured, {})
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)
  })

  test.each(productionAiStatusCases)(
    "projects $label selection with key-availability mask $mask without secrets",
    async ({ selected, availability }) => {
      setAvailability(availability)
      const t = convexTest(schema, modules)
      await seed(t, selected)
      const result = await identity(t, "admin-1").query(
        api.cms.ai.getModelsSettings,
        {}
      )

      const expected =
        selected === undefined
          ? availability.openrouter
            ? { selectedProvider: "openrouter", status: "legacy-openrouter" }
            : { selectedProvider: "off", status: "off" }
          : selected === "off"
            ? { selectedProvider: "off", status: "off" }
            : {
                selectedProvider: selected,
                status: availability[selected]
                  ? "ready"
                  : "selected-unavailable",
              }

      expect(result.runtime).toEqual({ ...expected, availability })
      await expect(
        identity(t, "admin-1").query(api.cms.ai.isConfigured, {})
      ).resolves.toBe(false)
      expect(result.providers.map((provider) => provider.id)).toEqual(
        API_PROVIDERS
      )
      for (const provider of result.providers) {
        expect(provider.available).toBe(availability[provider.id])
        expect(provider.profiles.map((profile) => profile.profile)).toEqual(
          RUNTIME_TASK_PROFILES
        )
        expect(provider.selections.length > 0).toBe(availability[provider.id])
      }
      expect(result.providerDefaults).toEqual({})
      expect(result.taskDefaults).toEqual({})
      assertNoRuntimeSecretsOrLocalState(result)
    }
  )

  test("treats whitespace-only deployment credentials as unavailable", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "   ")
    vi.stubEnv("ANTHROPIC_API_KEY", "\n")
    vi.stubEnv("OPENAI_API_KEY", "\t")
    const t = convexTest(schema, modules)
    await seed(t)

    const result = await identity(t, "admin-1").query(
      api.cms.ai.getModelsSettings,
      {}
    )
    expect(result.runtime).toMatchObject({
      selectedProvider: "off",
      status: "off",
      availability: { openrouter: false, anthropic: false, openai: false },
    })
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        { selectedProvider: "anthropic", providerDefaults: PROVIDER_DEFAULTS }
      )
    ).rejects.toThrow(/PROVIDER_UNAVAILABLE/)
  })

  test("projects the synchronized OpenRouter catalog with names and pricing", async () => {
    setAvailability({ openrouter: true, anthropic: false, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    rateLimiterTest.register(t)
    const lease = await t.run(async (ctx) => {
      await startCatalogRefresh(ctx, "openrouter", async () => "fixture-refresh", { force: true })
      const state = await readSyncState(ctx, "openrouter")
      return { attemptAt: state!.lastAttemptAt, keyFingerprint: state!.attemptKeyFingerprint! }
    })
    await t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
      ...lease,
      syncedAt: 1_752_560_000_000,
      models: [
        {
          modelId: "example/new-model",
          name: "Example New Model",
          inputModalities: ["text", "image"],
          structuredOutput: true,
          reasoningEfforts: ["high", "medium", "low"], vendorEfforts: ["high", "medium", "low"], hasReasoning: true, defaultEffort: "medium",
          inputPerM: 0.25,
          outputPerM: 1.5,
          ceilingInputPerM: 0.25,
          ceilingOutputPerM: 1.5,
        },
      ],
    })

    const result = await identity(t, "admin-1").query(
      api.cms.ai.getModelsSettings,
      {}
    )
    expect(result.openRouterCatalog).toEqual({
      source: "synced",
      refreshStatus: "success",
      modelCount: 1,
      updatedAt: 1_752_560_000_000,
    })
    const openRouter = result.providers.find(
      (provider) => provider.id === "openrouter"
    )
    expect(openRouter?.selections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          model: "example/new-model",
          name: "Example New Model",
          reasoning: "high",
          pricePerM: { inputPerM: 0.25, outputPerM: 1.5 },
          siteDefaultEligible: true,
        }),
      ])
    )
    expect(
      openRouter?.selections.every(
        (selection) => selection.model === "example/new-model"
      )
    ).toBe(true)
  })
})

describe("cms.aiConnections validation", () => {
  test("checks permission and reports a missing deployment credential safely", async () => {
    setAvailability({ openrouter: false, anthropic: false, openai: false })
    const t = convexTest(schema, modules)
    // `validateProductionConnection` charges the rate limiter after its
    // permission gate; the connection check itself uses a free endpoint.
    rateLimiterTest.register(t)
    await seed(t)

    await expect(
      t.action(api.cms.aiConnections.validateProductionConnection, {
        provider: "openrouter",
      })
    ).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(
      identity(t, "viewer-1").action(
        api.cms.aiConnections.validateProductionConnection,
        { provider: "openrouter" }
      )
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)

    const result = await identity(t, "admin-1").action(
      api.cms.aiConnections.validateProductionConnection,
      { provider: "openrouter" }
    )
    expect(result).toEqual({ state: "not-configured", issue: "missing-key" })
    assertNoRuntimeSecretsOrLocalState(result)
  })
})

describe("aiSettings.setProductionAiConfiguration", () => {
  test("requires settings:update", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)

    await expect(
      t.mutation(api.cms.aiSettings.setProductionAiConfiguration, {
        selectedProvider: "openrouter",
        providerDefaults: PROVIDER_DEFAULTS,
      })
    ).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(
      identity(t, "editor-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        { selectedProvider: "openrouter", providerDefaults: PROVIDER_DEFAULTS }
      )
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)
  })

  test("rejects a newly unavailable provider but preserves an unchanged active selection", async () => {
    setAvailability({ openrouter: false, anthropic: false, openai: false })

    const fresh = convexTest(schema, modules)
    await seed(fresh)
    await expect(
      identity(fresh, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        { selectedProvider: "anthropic", providerDefaults: {} }
      )
    ).rejects.toThrow(/PROVIDER_UNAVAILABLE/)

    const active = convexTest(schema, modules)
    await seed(active, "anthropic")
    await expect(
      identity(active, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        { selectedProvider: "anthropic", providerDefaults: {} }
      )
    ).resolves.toBeNull()
    const row = await active.run((ctx) => ctx.db.query("siteSettings").first())
    expect(row?.aiRuntime).toEqual({
      selectedProvider: "anthropic",
    })
    expect(row?.updatedAt).toBe(1)
  })

  test("persists only the selected provider and never rewrites legacy fields", async () => {
    pinClockBeforePriceEnd()
    for (const selectedProvider of [
      "openrouter",
      "anthropic",
      "openai",
      "off",
    ] as const) {
      setAvailability({
        openrouter: selectedProvider === "openrouter",
        anthropic: selectedProvider === "anthropic",
        openai: selectedProvider === "openai",
      })
      const t = convexTest(schema, modules)
      await seed(t)
      const providerDefaults = selectedProvider === "off" ? {} : { [selectedProvider]: PROVIDER_DEFAULTS[selectedProvider] }
      await identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        { selectedProvider, providerDefaults }
      )
      const row = await t.run((ctx) => ctx.db.query("siteSettings").first())
      expect(row?.aiRuntime).toEqual({
        selectedProvider,
        providerDefaults,
      })
      expect(row?.aiProvider).toBe("legacy-provider")
      expect(row?.aiDefaultModel).toBe("legacy-model")
      expect(row?.updatedAt).toBeGreaterThan(1)
      assertNoRuntimeSecretsOrLocalState(row)
    }
  })

  test("rejects values outside the closed provider union", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "claude" as "openrouter",
          providerDefaults: PROVIDER_DEFAULTS,
        }
      )
    ).rejects.toThrow(/ArgumentValidationError|Validator error/)
  })

  test("stored runtime settings contain no secret or local execution fields", async () => {
    pinClockBeforePriceEnd()
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    await identity(t, "admin-1").mutation(
      api.cms.aiSettings.setProductionAiConfiguration,
      { selectedProvider: "openai", providerDefaults: PROVIDER_DEFAULTS }
    )
    const row = (await t.run((ctx) =>
      ctx.db.query("siteSettings").first()
    )) as Doc<"siteSettings"> | null
    expect(Object.keys(row?.aiRuntime ?? {}).sort()).toEqual([
      "providerDefaults",
      "selectedProvider",
    ])
    assertNoRuntimeSecretsOrLocalState(row?.aiRuntime)
  })

  test("rejects a non-universal default atomically", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    const before = await t.run((ctx) => ctx.db.query("siteSettings").first())

    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openai",
          providerDefaults: {
            openai: {
              mode: "catalog",
              provider: "openai",
              model: "gpt-6.1-sol",
              reasoning: { kind: "effort", effort: "minimal" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION/)

    const after = await t.run((ctx) => ctx.db.query("siteSettings").first())
    expect(after).toEqual(before)
  })

  test("persists per-task defaults and surfaces them through getModelsSettings", async () => {
    pinClockBeforePriceEnd()
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    // A per-profile tuple retains its exact declared low effort.
    const taskDefaults = {
      "page-creation": {
        mode: "catalog",
        provider: "openai",
        model: "gpt-5.6-terra",
        reasoning: { kind: "effort", effort: "low" },
      },
    } as const
    await identity(t, "admin-1").mutation(
      api.cms.aiSettings.setProductionAiConfiguration,
      {
        selectedProvider: "openai",
        providerDefaults: PROVIDER_DEFAULTS,
        taskDefaults,
      }
    )
    const row = await t.run((ctx) => ctx.db.query("siteSettings").first())
    expect(row?.aiRuntime).toEqual({
      selectedProvider: "openai",
      providerDefaults: PROVIDER_DEFAULTS,
      taskDefaults,
    })
    const projected = await identity(t, "admin-1").query(
      api.cms.ai.getModelsSettings,
      {}
    )
    expect(projected.taskDefaults).toEqual(taskDefaults)
  })

  test("validates newly synchronized OpenRouter models against active capabilities", async () => {
    setAvailability({ openrouter: true, anthropic: false, openai: false })
    const t = convexTest(schema, modules)
    await seed(t)
    rateLimiterTest.register(t)
    const lease = await t.run(async (ctx) => {
      await startCatalogRefresh(ctx, "openrouter", async () => "fixture-refresh", { force: true })
      const state = await readSyncState(ctx, "openrouter")
      return { attemptAt: state!.lastAttemptAt, keyFingerprint: state!.attemptKeyFingerprint! }
    })
    await t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
      ...lease,
      syncedAt: 1_752_560_000_000,
      models: [
        {
          modelId: "example/universal-model",
          name: "Universal Model",
          inputModalities: ["text", "image"],
          structuredOutput: true,
          reasoningEfforts: ["high", "medium", "low"], vendorEfforts: ["high", "medium", "low"], hasReasoning: true, defaultEffort: "medium",
          inputPerM: 0.25,
          outputPerM: 1.5,
          ceilingInputPerM: 0.25,
          ceilingOutputPerM: 1.5,
        },
        {
          modelId: "example/image-only-model",
          name: "Image-only Model",
          inputModalities: ["image"],
          structuredOutput: false,
          reasoningEfforts: ["high"], vendorEfforts: ["high"], hasReasoning: true, defaultEffort: "high",
        },
      ],
    })

    const universal = {
      mode: "catalog",
      provider: "openrouter",
      model: "example/universal-model",
      reasoning: { kind: "effort", effort: "high" },
    } as const
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openrouter",
          providerDefaults: { openrouter: universal },
        }
      )
    ).resolves.toBeNull()

    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openrouter",
          providerDefaults: { openrouter: universal },
          taskDefaults: {
            "page-creation": {
              mode: "catalog",
              provider: "openrouter",
              model: "example/image-only-model",
              reasoning: { kind: "effort", effort: "high" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION/)
  })

  test("rejects a task default whose provider does not match the selection", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openai",
          providerDefaults: PROVIDER_DEFAULTS,
          taskDefaults: {
            "page-creation": {
              mode: "catalog",
              provider: "anthropic",
              model: "claude-sonnet-5",
              reasoning: { kind: "effort", effort: "medium" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION/)
  })

  test("rejects task defaults when the lane is off", async () => {
    setAvailability({ openrouter: false, anthropic: false, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "off")
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "off",
          providerDefaults: {},
          taskDefaults: {
            "page-creation": {
              mode: "catalog",
              provider: "openai",
              model: "gpt-5.6-terra",
              reasoning: { kind: "effort", effort: "medium" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION/)
  })

  test("rejects a task default that does not support its own workflow", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    // A genuinely undeclared model effort is refused; translation has no floor.
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openai",
          providerDefaults: PROVIDER_DEFAULTS,
          taskDefaults: {
            "mechanical-translation": {
              mode: "catalog",
              provider: "openai",
              model: "gpt-6.1-sol",
              reasoning: { kind: "effort", effort: "minimal" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION/)
  })

  test("rejects an unknown task profile key in the mutation handler", async () => {
    pinClockBeforePriceEnd()
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    // The taskDefaults validator uses v.record(v.string(), …) because
    // v.object with hyphenated keys crashes Convex's function-export codepath
    // ("Identifier brand-translation has invalid character '-'"). Key
    // narrowing therefore happens in the handler, not the validator.
    await expect(
      identity(t, "admin-1").mutation(
        api.cms.aiSettings.setProductionAiConfiguration,
        {
          selectedProvider: "openai",
          providerDefaults: PROVIDER_DEFAULTS,
          taskDefaults: {
            "judgment-transform": {
              mode: "catalog",
              provider: "openai",
              model: "gpt-5.6-sol",
              reasoning: { kind: "effort", effort: "high" },
            },
          },
        }
      )
    ).rejects.toThrow(/INVALID_AI_SELECTION: Unknown task profile/)
  })

  test("updates updatedAt when only task defaults change (no short-circuit)", async () => {
    pinClockBeforePriceEnd()
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t, "openai")
    // Mint the fixture session on the real clock; its token is signed with it.
    await prepareAuthSessions(t, "admin-1")

    // Baseline save with no task defaults.
    await identity(t, "admin-1").mutation(
      api.cms.aiSettings.setProductionAiConfiguration,
      { selectedProvider: "openai", providerDefaults: PROVIDER_DEFAULTS }
    )
    const first = await t.run((ctx) => ctx.db.query("siteSettings").first())
    expect(first?.aiRuntime?.taskDefaults).toBeUndefined()
    // Convex does not promise that two mutations see different `Date.now()`
    // values, so do not compare two clock readings. Reset the stored stamp to a
    // sentinel that no clock reading can equal; only a second write replaces it.
    await t.run((ctx) =>
      ctx.db.patch("siteSettings", first!._id, { updatedAt: 1 })
    )

    // Task-only edit must NOT be short-circuited as "unchanged".
    await identity(t, "admin-1").mutation(
      api.cms.aiSettings.setProductionAiConfiguration,
      {
        selectedProvider: "openai",
        providerDefaults: PROVIDER_DEFAULTS,
        taskDefaults: {
          "page-creation": {
            mode: "catalog",
            provider: "openai",
            model: "gpt-5.6-terra",
            reasoning: { kind: "effort", effort: "medium" },
          },
        },
      }
    )
    const second = await t.run((ctx) => ctx.db.query("siteSettings").first())
    expect(second?.updatedAt).toBeGreaterThan(1)
    expect(second?.aiRuntime?.taskDefaults).toBeDefined()
  })
})

test("every direct catalog model persists through assistant settings and status", async () => {
  setAvailability({ openrouter: true, anthropic: true, openai: true })
  const t = convexTest(schema, modules)
  await seed(t)
  const owner = identity(t, "admin-1")
  const initial = (await settingsView(owner))!
  for (const assistant of initial.assistants) {
    for (const provider of API_PROVIDERS) {
      const tuple = assistant.defaults[provider]
      expect(tuple).not.toBeNull()
      expect(tuple).toEqual(fixtureDefault(provider, ASSISTANT_PROFILES[assistant.id][0]))
      if (!tuple) throw new Error("Expected a bundled default")
      const choice = assistant.choices[provider].find((choice) => choice.model === tuple.model)!
      expect(choice).toBeDefined()
      if ("reasoning" in tuple && tuple.reasoning) expect(choice.efforts).toContain(tuple.reasoning.effort)
      else expect(choice.efforts).toEqual([])
      await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: assistant.id, tuple })).resolves.toBeNull()
      const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
      expect(stored!.aiRuntime!.assistants![assistant.id]!.tuple).toEqual(tuple)
      for (const profile of ASSISTANT_PROFILES[assistant.id]) {
        expect(aiRuntime.resolveAssistantRuntimeTuple({
          provider, tuple: stored!.aiRuntime!.assistants![assistant.id]!.tuple!, legacy: false, instructions: "",
        }, { catalog: await liveCatalog(t), profile, phase: "content-generation" })).toEqual(tuple)
      }
    }
  }
  for (const [provider, catalog] of [
    ["anthropic", ANTHROPIC_API_CATALOG], ["openai", OPENAI_API_CATALOG],
  ] as const) {
    for (const [model, cap] of Object.entries(catalog) as [string, ApiModelCapability][]) {
      const tuple = validateApiModelTuple({
        mode: "catalog", provider, model,
        ...(cap.reasoning.kind === "effort" ? { reasoning: { kind: "effort", effort: cap.reasoning.providerDefault } } : {}),
      }, BUNDLED_MODEL_CATALOG)
      if (tuple.mode !== "catalog") throw new Error("Expected a catalog tuple")
      // Owner 2026-11-15: a not-offered model is refused at save (it still
      // shows when already saved). A model whose price ends saves only until
      // that date, so it is left to the clock-free price tests.
      if (isNotOffered(provider, model)) {
        await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple }))
          .rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
        continue
      }
      if (DIRECT_PRICES[`${provider}:${model}`]?.endsAt != null) continue
      await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })
      const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
      expect(stored?.aiRuntime?.assistants?.pageCreator?.tuple).toEqual(tuple)
      const status = (await settingsView(owner))!
      expect(status.assistants.find((a) => a.id === "pageCreator")?.tuple).toEqual(tuple)
    }
  }
})

test("a direct model whose price ends is no longer offered; OpenRouter keeps its id", async () => {
  setAvailability({ openrouter: true, anthropic: true, openai: true })
  const t = convexTest(schema, modules)
  await seed(t)
  const owner = identity(t, "admin-1")
  const status = (await settingsView(owner))!
  const creator = await creatorView(owner)
  for (const choices of [...status.assistants.map((a) => a.choices), creator.choices]) {
    expect(choices.openai.length).toBeGreaterThan(0)
    expect(choices.openai.map((choice) => choice.model)).not.toContain("gpt-5.6-sol")
  }
  expect(creator.choices.openrouter.map((choice) => choice.model)).toContain("openai/gpt-5.6-sol")
})

test.each(["bootstrap", "synchronized", "reasoning-lost", "reasoning-gained", "non-portable"] as const)(
  "S3 seam c: every offered %s choice and effort passes setAssistant and runtime profiles",
  async (catalog) => {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    if (catalog === "bootstrap") {
      await t.run(async (ctx) => {
        await ctx.db.insert("cmsOwner", { key: "owner", authId: "admin-1", tokenIdentifier: "admin-1", establishedAt: 1, updatedAt: 1 })
        await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "ai", configVersion: 1 }] })
      })
      const status = (await settingsView(identity(t, "admin-1")))!
      for (const assistant of status.assistants) {
        expect(assistant.ready).toBe(false)
        for (const provider of API_PROVIDERS) expect(assistant.choices[provider]).toEqual([])
      }
      return
    }
    await seed(t, "off")
    {
      expect(OPENROUTER_API_CATALOG["google/gemini-3-flash-preview"].reasoning.kind).toBe("effort")
      expect(OPENROUTER_API_CATALOG["cohere/command-a"].reasoning.kind).toBe("unsupported")
      expect(OPENROUTER_API_CATALOG["new/non-portable"]).toBeUndefined()
      expect(OPENROUTER_PORTABLE_EFFORTS).not.toContain("xhigh")
      await t.run(async (ctx) => {
        for (const row of [
          { modelId: "new/reasoning", name: "New reasoning model", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: ["low", "high"] as const },
          ...(catalog === "synchronized" ? [
            { modelId: "new/effortless", name: "New effortless model", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: [] },
            { modelId: "google/gemini-3-flash-preview", name: "Updated bundled model", inputModalities: ["text"] as const, structuredOutput: false, reasoningEfforts: ["high"] as const },
            { modelId: "amazon/nova-2-lite-v1", name: "Drifted structured capability", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: ["high", "medium", "low"] as const },
            { modelId: "new/image-only", name: "Not for assistants", inputModalities: ["image"] as const, structuredOutput: true, reasoningEfforts: ["high"] as const },
          ] : catalog === "reasoning-lost" ? [
            { modelId: "google/gemini-3-flash-preview", name: "Lost synchronized reasoning", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: [] },
          ] : catalog === "reasoning-gained" ? [
            { modelId: "cohere/command-a", name: "Gained synchronized reasoning", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: ["high", "medium", "low"] as const },
          ] : [
            { modelId: "new/non-portable", name: "New model with non-portable effort", inputModalities: ["text"] as const, structuredOutput: true, reasoningEfforts: ["xhigh", "low", "high"] as const },
          ]),
        ]) {
          await insertSyncedOpenRouterRow(ctx, { ...row, inputModalities: [...row.inputModalities], reasoningEfforts: [...row.reasoningEfforts], syncedAt: 1 })
        }
      })
    }
    const owner = identity(t, "admin-1")
    const status = (await settingsView(owner))!
    const live = await liveCatalog(t)
    let offeredTuples = 0
    for (const assistant of status.assistants) {
      // Missing credentials and unavailable Multilingual do not suppress the projection.
      expect(assistant.ready).toBe(false)
      expect(assistant.providerRequired).toBe(true)
      expect(assistant.effective).toBeDefined()
      // One shared catalog (AI-MODELS-1b): a synchronized row is the whole
      // truth for its model; the bundled capability no longer narrows it.
      if (catalog === "reasoning-lost") {
        expect(assistant.choices.openrouter.map((choice) => choice.model)).toEqual(
          ["new/reasoning", "google/gemini-3-flash-preview"]
        )
      } else if (catalog === "reasoning-gained") {
        expect(assistant.choices.openrouter.map((choice) => choice.model)).toEqual(["new/reasoning", "cohere/command-a"])
      } else if (catalog === "non-portable") {
        const choice = assistant.choices.openrouter.find((choice) => choice.model === "new/non-portable")!
        expect(choice.efforts).toContain("xhigh")
        expect(choice.efforts).toEqual(["xhigh", "low", "high"])
      }
      for (const provider of API_PROVIDERS) {
        const choices = assistant.choices[provider]
        expect(choices.length > 0).toBe(provider === "openrouter")
        for (const choice of choices) {
          expect(choice.name).not.toBe("")
          if (assistant.id === "translation") { const reasoning = live.get(provider, choice.model)?.capability?.reasoning; expect(choice.efforts).toEqual(reasoning?.kind === "effort" ? reasoning.supportedEfforts : []) }
          for (const effort of choice.efforts.length ? choice.efforts : [null]) {
            const tuple = { mode: "catalog", provider, model: choice.model,
              ...(effort === null ? {} : { reasoning: { kind: "effort", effort } }),
            } as Exclude<ApiModelTuple, { mode: "legacy" }>
            await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: assistant.id, tuple })).resolves.toBeNull()
            const saved = await t.run((ctx) => ctx.db.query("siteSettings").first())
            const savedTuple = saved!.aiRuntime!.assistants![assistant.id]!.tuple!
            expect(savedTuple).toEqual(tuple)
            for (const profile of ASSISTANT_PROFILES[assistant.id]) {
              expect(aiRuntime.resolveAssistantRuntimeTuple({
                provider, tuple: savedTuple, legacy: false, instructions: "",
              }, { catalog: live, profile, phase: "content-generation" })).toEqual(savedTuple)
            }
            offeredTuples++
          }
        }
      }
      if (catalog === "synchronized") {
        expect(assistant.choices.openrouter.map((choice) => choice.model)).toEqual(
          assistant.id === "pageCreator" ? ["new/reasoning", "new/effortless", "amazon/nova-2-lite-v1"]
            : ["new/reasoning", "new/effortless", "google/gemini-3-flash-preview", "amazon/nova-2-lite-v1"]
        )
        const noEffort = assistant.choices.openrouter.find((choice) => choice.model === "new/effortless")
        // costPerM: the fixture ceilings, 1 + 2 USD per million tokens, in micro-USD.
        if (noEffort) expect(noEffort).toEqual({ model: "new/effortless", name: "New effortless model", efforts: [], providerDefault: null, family: "New effortless model", priceSource: "openrouter", costPerM: 3_000_000, textAndImage: false })
        const reasoning = assistant.choices.openrouter.find((choice) => choice.model === "new/reasoning")!
        expect(reasoning.providerDefault).toBe("low")
      }
    }
    expect(offeredTuples).toBeGreaterThan(0)
    const serialized = JSON.stringify(status)
    for (const secret of Object.values(SECRET_VALUES)) expect(serialized).not.toContain(secret)
    expect(serialized).not.toContain("Fingerprint")
  },
  30_000
)

test("S3 r2 status retains a saved invalid reasoning shape while the real prepare path still refuses", async () => {
  setAvailability({ anthropic: false, openrouter: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t, "openrouter")
  const owner = identity(t, "admin-1")
  const tuple = {
    mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview",
  } as const
  await t.run((ctx) => insertSyncedOpenRouterRow(ctx, {
    modelId: tuple.model, name: "Lost synchronized reasoning", inputModalities: ["text"],
    structuredOutput: true, reasoningEfforts: [], syncedAt: 1,
  }))
  await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })).resolves.toBeNull()
  const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
  expect(stored!.aiRuntime!.assistants!.pageCreator!.tuple).toEqual(tuple)
  // The next list gives the model effort control: the saved effortless shape
  // is now invalid against the shared catalog, and is never rewritten.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("openRouterCatalogModels")
      .withIndex("by_modelId", (q) => q.eq("modelId", tuple.model)).unique())!
    await ctx.db.patch("openRouterCatalogModels", row._id, { reasoningEfforts: ["high", "medium", "low"], vendorEfforts: ["high", "medium", "low"], hasReasoning: true })
  })
  const live = await liveCatalog(t)
  expect(() => validateApiModelTuple(tuple, live)).toThrow()
  const resolver = vi.spyOn(aiRuntime, "resolveAssistantRuntimeTuple")
  try {
    const status = (await settingsView(owner))!
    expect(status.assistants.find((assistant) => assistant.id === "pageCreator")!.effective).toEqual(tuple)
    expect(resolver.mock.calls.some(([assistant]) => assistant.tuple?.model === tuple.model)).toBe(false)
  } finally {
    resolver.mockRestore()
  }
  const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
  expect(prepared.assistant.tuple).toEqual(tuple)
  expect(() => aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, { catalog: catalogFromEntries(prepared.catalog),
    profile: "page-creation", phase: "content-generation",
    legacyModelId: prepared.modelId ?? undefined,
    providerDefaults: prepared.providerDefaults ?? undefined,
    taskDefaults: prepared.taskDefaults ?? undefined,
    modelOverrides: prepared.modelOverrides ?? undefined,
  })).toThrow(/UNSUPPORTED_CAPABILITY/)
})

// AI-MODELS-1b: the synchronized row is the one source, so a model whose live
// row adds structured output is offered to Writing too (the bundled flag no
// longer narrows it).
test("S3 r1 drift: the synchronized capability decides every assistant's choices", async () => {
  setAvailability({ anthropic: false, openrouter: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t, "openrouter")
  const model = "amazon/nova-2-lite-v1"
  expect(OPENROUTER_API_CATALOG[model].structuredOutput).toBe(false)
  await t.run((ctx) => insertSyncedOpenRouterRow(ctx, {
    modelId: model, name: "Drifted structured capability", inputModalities: ["text"],
    structuredOutput: true, reasoningEfforts: ["high", "medium", "low"], vendorEfforts: ["high", "medium", "low"], hasReasoning: true, defaultEffort: "medium", syncedAt: 1,
  }))
  const status = (await settingsView(identity(t, "admin-1")))!
  for (const assistant of status.assistants) {
    const offered = assistant.choices.openrouter.map((choice) => choice.model)
    expect(offered).toContain(model)
  }
})

test("S3 r1 status retains the saved tuple on a capability refusal and prepare still refuses", async () => {
  setAvailability({ anthropic: false, openrouter: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t, "openrouter")
  const owner = identity(t, "admin-1")
  const tuple = {
    mode: "catalog", provider: "openrouter", model: "amazon/nova-2-lite-v1",
    reasoning: { kind: "effort", effort: "high" },
  } as const
  await t.run((ctx) => insertSyncedOpenRouterRow(ctx, {
    modelId: tuple.model, name: "Drifted structured capability", inputModalities: ["text"],
    structuredOutput: true, reasoningEfforts: ["high", "medium", "low"], vendorEfforts: ["high", "medium", "low"], hasReasoning: true, defaultEffort: "medium", syncedAt: 1,
  }))
  await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })).resolves.toBeNull()
  // The next list drops structured output: the saved choice stays as saved.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("openRouterCatalogModels")
      .withIndex("by_modelId", (q) => q.eq("modelId", tuple.model)).unique())!
    await ctx.db.patch("openRouterCatalogModels", row._id, { structuredOutput: false })
  })
  const status = (await settingsView(owner))!
  expect(status.assistants.find((assistant) => assistant.id === "pageCreator")!.effective).toEqual(tuple)
  const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
  let refusal: unknown
  try {
    aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, { catalog: catalogFromEntries(prepared.catalog),
      profile: "page-creation", phase: "page-fill",
      legacyModelId: prepared.modelId ?? undefined,
      providerDefaults: prepared.providerDefaults ?? undefined,
      taskDefaults: prepared.taskDefaults ?? undefined,
      modelOverrides: prepared.modelOverrides ?? undefined,
    })
  } catch (error) {
    refusal = error
  }
  expect(refusal).toMatchObject({ data: { category: "UNSUPPORTED_CAPABILITY" } })
  // Page creator requires structured output on its own profile. Restore that
  // capability to exercise the resolver catch and arbitrary-error propagation.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("openRouterCatalogModels")
      .withIndex("by_modelId", (q) => q.eq("modelId", tuple.model)).unique())!
    await ctx.db.patch("openRouterCatalogModels", row._id, { structuredOutput: true })
  })
  const resolver = vi.spyOn(aiRuntime, "resolveAssistantRuntimeTuple")
    .mockImplementationOnce(() => { throw refusal })
  try {
    const refusedStatus = (await settingsView(owner))!
    expect(refusedStatus.assistants.find((assistant) => assistant.id === "pageCreator")!.effective).toEqual(tuple)
    for (const other of [
      new Error("Persisted AI model selection is incompatible with this task profile. Unexpected failure."),
      new ConvexError({ category: "CONFIG_MISSING" }),
    ]) {
      resolver.mockImplementationOnce(() => { throw other })
      await expect(settingsView(owner)).rejects.toThrow(other.message)
    }
  } finally {
    resolver.mockRestore()
  }
})

// Review 1b finding 2: Settings shows the saved selection a run would use,
// even when a catalog rejects its stored effort; no default replaces it.
test("owner A ignores an inherited provider default until the assistant has its own choice", async () => {
  setAvailability({ anthropic: false, openrouter: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t, "openrouter")
  // Legacy D3 can retain an effort a later model declaration no longer accepts.
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, {
      aiRuntime: { selectedProvider: "openrouter", providerDefaults: {
        openrouter: { mode: "catalog", provider: "openrouter", model: "openai/gpt-4.1",
          reasoning: { kind: "effort", effort: "medium" } },
      } },
    })
  })
  const owner = identity(t, "admin-1")
  const status = (await settingsView(owner))!
  const translation = status.assistants.find((assistant) => assistant.id === "translation")!
  const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
  expect(stored!.aiRuntime!.assistants?.translation?.tuple).toBeUndefined()
  expect(translation).toMatchObject({ providerRequired: true, ready: false, effective: { model: "" } })
  expect(() => aiRuntime.resolveAssistantRuntimeTuple({
    provider: "openrouter", tuple: null, legacy: false, instructions: "",
  }, { catalog: BUNDLED_MODEL_CATALOG, profile: ASSISTANT_PROFILES.translation[0], phase: "translation",
    providerDefaults: { openrouter: { mode: "catalog", provider: "openrouter", model: "openai/gpt-4.1",
      reasoning: { kind: "effort", effort: "medium" } } },
  })).toThrow(/does not accept a reasoning effort/)
  const saved = taskProfileTuple("openrouter", "mechanical-translation")
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "translation", tuple: saved })
  const updated = (await settingsView(owner))!
  expect(updated.assistants.find((assistant) => assistant.id === "translation")!.effective).toEqual(saved)
  expect(aiRuntime.resolveAssistantRuntimeTuple({
    provider: "openrouter", tuple: saved, legacy: false, instructions: "",
  }, { catalog: await liveCatalog(t), profile: "mechanical-translation", phase: "translation" })).toEqual(saved)
})

test.each(["reasoning-lost", "primary-removed"] as const)(
  "S3 defaults drift: %s uses the first offered OpenRouter tuple through Save and every Writing profile",
  async (drift) => {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    await t.run(async (ctx) => {
      if (drift === "reasoning-lost") {
        await insertSyncedOpenRouterRow(ctx, {
          modelId: "google/gemini-3-flash-preview", name: "Reasoning lost",
          inputModalities: ["text"], structuredOutput: true, reasoningEfforts: [], syncedAt: 1,
        })
      }
      await insertSyncedOpenRouterRow(ctx, {
        modelId: "new/default", name: "First offered replacement", inputModalities: ["text"],
        structuredOutput: true, reasoningEfforts: ["low", "high"], syncedAt: 1,
      })
    })
    const owner = identity(t, "admin-1")
    const status = (await settingsView(owner))!
    const pageCreator = status.assistants.find((assistant) => assistant.id === "pageCreator")!
    // reasoning-lost: the live row offers the primary model without effort
    // control, so the primary tuple (with effort) is not offered.
    const first = drift === "reasoning-lost"
      ? { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview" }
      : { mode: "catalog", provider: "openrouter", model: "new/default", reasoning: { kind: "effort", effort: "low" } }
    expect(pageCreator.choices.openrouter.map((choice) => choice.model)).toEqual(
      drift === "reasoning-lost" ? ["google/gemini-3-flash-preview", "new/default"] : ["new/default"]
    )
    expect(pageCreator.defaults.openrouter).toEqual(first)
    const tuple = pageCreator.defaults.openrouter!
    await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })).resolves.toBeNull()
    const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
    expect(stored!.aiRuntime!.assistants!.pageCreator!.tuple).toEqual(tuple)
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    for (const profile of ASSISTANT_PROFILES.pageCreator) {
      expect(aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, { catalog: catalogFromEntries(prepared.catalog),
        profile, phase: "content-generation", legacyModelId: prepared.modelId ?? undefined,
        providerDefaults: prepared.providerDefaults ?? undefined, taskDefaults: prepared.taskDefaults ?? undefined,
        modelOverrides: prepared.modelOverrides ?? undefined,
      })).toEqual(tuple)
    }
  }
)

async function chooseSuggestedModel(owner: ReturnType<typeof identity>, id: keyof typeof ASSISTANT_PROFILES) {
  const entry = (await settingsView(owner))!.assistants.find(entry => entry.id === id)!
  expect(entry).toMatchObject({ providerRequired: true, ready: false, effective: { model: "" } })
  const tuple = entry.defaults.openrouter
  if (!tuple) throw new Error("Fixture has no suggested model")
  await owner.mutation(api.cms.aiSettings.setAssistant, { id, tuple })
}

describe("an owner-selected suggested model agrees between Settings and runs", () => {
  async function app(withReplacement: boolean) {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    if (withReplacement) {
      await t.run(async (ctx) => {
        await insertSyncedOpenRouterRow(ctx, {
          modelId: "new/default", name: "First offered replacement", inputModalities: ["text"],
          structuredOutput: true, reasoningEfforts: ["low", "high"], syncedAt: 1,
        })
      })
    }
    return { t, owner: identity(t, "admin-1") }
  }

  test("committed default missing from the live list: a run uses the tuple Settings shows", async () => {
    const { owner } = await app(true)
    await chooseSuggestedModel(owner, "pageCreator")
    const status = (await settingsView(owner))!
    const pageCreator = status.assistants.find((assistant) => assistant.id === "pageCreator")!
    const shown = pageCreator.defaults.openrouter!
    expect(shown).toMatchObject({ provider: "openrouter", model: "new/default" })
    expect(pageCreator.effective).toEqual(shown)
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    expect(prepared.assistant.tuple).toEqual(shown)
    const catalog = catalogFromEntries(prepared.catalog)
    for (const profile of ASSISTANT_PROFILES.pageCreator) {
      const tuple = aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, {
        catalog, profile, phase: "content-generation", legacyModelId: prepared.modelId ?? undefined,
        providerDefaults: prepared.providerDefaults ?? undefined, taskDefaults: prepared.taskDefaults ?? undefined,
        modelOverrides: prepared.modelOverrides ?? undefined,
      })
      expect(tuple).toEqual(shown)
      // The run is admitted: the shared catalog accepts the tuple for this profile.
      expect(() => validateTupleForProfiles(tuple, [profile], catalog)).not.toThrow()
    }
  })

  test("committed default offered: unchanged, Settings and runs both use it", async () => {
    const { owner } = await app(false)
    await chooseSuggestedModel(owner, "pageCreator")
    const status = (await settingsView(owner))!
    const pageCreator = status.assistants.find((assistant) => assistant.id === "pageCreator")!
    expect(pageCreator.defaults.openrouter).toEqual(fixtureDefault("openrouter", "page-creation"))
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    expect(aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, {
      catalog: catalogFromEntries(prepared.catalog), profile: "page-creation", phase: "content-generation",
    })).toEqual(fixtureDefault("openrouter", "page-creation"))
  })
})

// Review 1b round 2: with nothing saved and the committed tuple not offered,
// a prepared run decides from the same whole, ordered list Settings shows.
describe("review 1b round 2: explicit choices use the model Settings shows", () => {
  const pageCreatorRun = (prepared: {
    assistant: Parameters<typeof aiRuntime.resolveAssistantRuntimeTuple>[0]
    catalog: Parameters<typeof catalogFromEntries>[0]
    modelId: string | null
    providerDefaults: Parameters<typeof aiRuntime.resolveAssistantRuntimeTuple>[1]["providerDefaults"] | null
    taskDefaults: Parameters<typeof aiRuntime.resolveAssistantRuntimeTuple>[1]["taskDefaults"] | null
    modelOverrides: Parameters<typeof aiRuntime.resolveAssistantRuntimeTuple>[1]["modelOverrides"] | null
  }, profile: Parameters<typeof aiRuntime.resolveAssistantRuntimeTuple>[1]["profile"], phase: "content-generation" | "translation") =>
    aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, {
      catalog: catalogFromEntries(prepared.catalog), profile, phase,
      legacyModelId: prepared.modelId ?? undefined,
      providerDefaults: prepared.providerDefaults ?? undefined,
      taskDefaults: prepared.taskDefaults ?? undefined,
      modelOverrides: prepared.modelOverrides ?? undefined,
    })
  const row = (modelId: string, extra: Partial<Omit<Doc<"openRouterCatalogModels">, "_id" | "_creationTime">> = {}) => ({
    modelId, name: modelId, inputModalities: ["text" as const], structuredOutput: true,
    reasoningEfforts: ["low" as const, "medium" as const, "high" as const], syncedAt: 1, ...extra,
  })
  async function pageCreatorApp(rows: ReturnType<typeof row>[]) {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    await t.run(async (ctx) => {
      for (const r of rows) await insertSyncedOpenRouterRow(ctx, r)
    })
    return { t, owner: identity(t, "admin-1") }
  }
  const pageCreatorStatus = async (owner: ReturnType<typeof identity>) =>
    ((await settingsView(owner))!).assistants.find((a) => a.id === "pageCreator")!

  test("counterexample (a): the committed model lost effort control and a newer dated model is offered", async () => {
    const { owner } = await pageCreatorApp([
      row("google/gemini-3-flash-preview", { reasoningEfforts: [], releasedAt: 1_700_000_000_000 }),
      row("new/dated", { releasedAt: 1_790_000_000_000 }),
    ])
    await chooseSuggestedModel(owner, "pageCreator")
    const pageCreator = await pageCreatorStatus(owner)
    const shown = pageCreator.defaults.openrouter!
    expect(shown).toEqual({ mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview" })
    expect(pageCreator.effective).toEqual(shown)
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    for (const profile of ASSISTANT_PROFILES.pageCreator) {
      const tuple = pageCreatorRun(prepared, profile, "content-generation")
      expect(tuple).toEqual(shown)
      expect(() => validateTupleForProfiles(tuple, [profile], catalogFromEntries(prepared.catalog))).not.toThrow()
    }
  })

  test("counterexample (b): undated legacy rows with Translation's primary absent", async () => {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, {
        enabledModules: [{ moduleId: "ai", configVersion: 1 }, { moduleId: "multilingual", configVersion: 1 }],
      })
      // No release dates: the order is the stored order, as Settings reads it.
      await insertSyncedOpenRouterRow(ctx, row("aion-labs/aion-2.0"))
      await insertSyncedOpenRouterRow(ctx, row("google/gemini-3-flash-preview"))
    })
    const owner = identity(t, "admin-1")
    await chooseSuggestedModel(owner, "translation")
    const translation = ((await settingsView(owner))!).assistants.find((a) => a.id === "translation")!
    const shown = translation.defaults.openrouter!
    expect(shown).toEqual({ mode: "catalog", provider: "openrouter", model: "aion-labs/aion-2.0", reasoning: { kind: "effort", effort: "medium" } })
    const prepared = await owner.query(internal.agents.localizer.prepareTranslation, {})
    for (const profile of ASSISTANT_PROFILES.translation) {
      expect(pageCreatorRun(prepared, profile, "translation")).toEqual(shown)
    }
  })

  test("committed tuple offered: unchanged, and the whole list is not read", async () => {
    const { owner } = await pageCreatorApp([
      row("google/gemini-3-flash-preview"),
      ...Array.from({ length: 30 }, (_, i) => row(`other/model-${i}`)),
    ])
    const pageCreator = await pageCreatorStatus(owner)
    expect(pageCreator.defaults.openrouter).toEqual(fixtureDefault("openrouter", "page-creation"))
    await chooseSuggestedModel(owner, "pageCreator")
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    expect(prepared.catalog.length).toBeLessThan(10)
    for (const profile of ASSISTANT_PROFILES.pageCreator) {
      expect(pageCreatorRun(prepared, profile, "content-generation")).toEqual(fixtureDefault("openrouter", "page-creation"))
    }
  })

  test.each(["offered", "removed"] as const)(
    "a saved assistant choice (%s) keeps precedence while suggestions change",
    async (state) => {
      const { t, owner } = await pageCreatorApp([
        row("google/gemini-3-flash-preview", { reasoningEfforts: [], releasedAt: 1_700_000_000_000 }),
        row("new/dated", { releasedAt: 1_790_000_000_000 }),
        row("saved/choice", { releasedAt: 1_600_000_000_000 }),
      ])
      const saved = { mode: "catalog", provider: "openrouter", model: "saved/choice", reasoning: { kind: "effort", effort: "medium" } } as const
      await t.run(async (ctx) => {
        const settings = (await ctx.db.query("siteSettings").first())!
        await ctx.db.patch("siteSettings", settings._id, {
          aiRuntime: { selectedProvider: "openrouter", providerDefaults: { openrouter: saved }, assistants: { pageCreator: { tuple: saved } } },
        })
        if (state === "removed") {
          const stored = await ctx.db.query("openRouterCatalogModels")
            .withIndex("by_modelId", (q) => q.eq("modelId", "saved/choice")).unique()
          await ctx.db.delete("openRouterCatalogModels", stored!._id)
        }
      })
      const pageCreator = await pageCreatorStatus(owner)
      expect(pageCreator.defaults.openrouter).toEqual({ mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview" })
      expect(pageCreator.effective).toEqual(saved)
      const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
      for (const profile of ASSISTANT_PROFILES.pageCreator) {
        if (state === "offered") expect(pageCreatorRun(prepared, profile, "content-generation")).toEqual(saved)
        else expect(() => pageCreatorRun(prepared, profile, "content-generation")).toThrow()
      }
    }
  )

  test("no offered choice: Settings shows no default and every run refuses", async () => {
    // The only row lacks structured output, which Writing's second profile needs.
    const { owner } = await pageCreatorApp([row("text/only", { structuredOutput: false, reasoningEfforts: [] })])
    const pageCreator = await pageCreatorStatus(owner)
    expect(pageCreator.choices.openrouter).toEqual([])
    expect(pageCreator.defaults.openrouter).toBeNull()
    expect(pageCreator).toMatchObject({ providerRequired: true, ready: false, effective: { model: "" } })
    await expect(owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })).rejects.toThrow(/CMS_MODULE_NOT_READY/)

  })

  test("Block creator: every provider's prepared catalog gives the default Settings shows", async () => {
    setAvailability({ anthropic: true, openrouter: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    // OpenRouter is live without its committed tuple offered; the direct
    // providers have successful live lists enriched with committed facts.
    await t.run(async (ctx) => {
      for (const id of ["vision/a", "vision/b"])
        await insertSyncedOpenRouterRow(ctx, row(id, { inputModalities: ["text", "image"] }))
      // A saved Block creator model is a candidate entry: a partial list would
      // put it ahead of Settings' first choice (vision/a).
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        aiRuntime: {
          ...settings.aiRuntime,
          assistants: { blockCreator: { tuple: { mode: "catalog", provider: "openrouter", model: "vision/b", reasoning: { kind: "effort", effort: "high" } } } },
        },
      })
    })
    const owner = identity(t, "admin-1")
    const creator = await creatorView(owner)
    expect(creator.defaults.openrouter).toEqual({ mode: "catalog", provider: "openrouter", model: "vision/a", reasoning: { kind: "effort", effort: "medium" } })
    expect(creator.defaults.anthropic).toEqual(fixtureDefault("anthropic", "vision-spec"))
    const catalog = catalogFromEntries(creator.catalog)
    for (const provider of API_PROVIDERS) {
      const shown = creator.defaults[provider]
      expect(shown).not.toBeNull()
      for (const profile of BLOCK_CREATOR_PROFILES) {
        expect(resolveLocalApiTuple(provider, profile, {}, catalog), `${provider}/${profile}`).toEqual(shown)
      }
    }
  })

  test("P3: the legacy models projection lists only offered models", async () => {
    setAvailability({ anthropic: false, openrouter: false, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    const owner = identity(t, "admin-1")
    const settings = await owner.query(api.cms.ai.getModelsSettings, {})
    for (const provider of settings.providers) {
      const offered = await t.run(async (ctx) =>
        catalogFromEntries(await loadProviderCatalog(ctx, provider.id)).list(provider.id, Date.now()).map((e) => e.model)
      )
      for (const selection of provider.selections) expect(offered).toContain(selection.model)
    }
    const openai = settings.providers.find((p) => p.id === "openai")!
    expect(openai.selections.length).toBeGreaterThan(0)
    expect(openai.selections.map((selection) => selection.model)).not.toContain("gpt-6-sol")
  })
})

describe("status while the AI module is off", () => {
  test("returns null for the owner and still refuses everyone else", async () => {
    setAvailability({ anthropic: false, openrouter: false, openai: false })
    const t = convexTest(schema, modules)
    await seed(t)
    const owner = identity(t, "admin-1")
    expect(await settingsView(owner)).not.toBeNull()
    await t.run(async (ctx) => {
      const state = await ctx.db.query("cmsModuleState").first()
      await ctx.db.patch("cmsModuleState", state!._id, { enabledModules: [] })
    })
    expect(await settingsView(owner)).toBeNull()
    await expect(t.query(api.cms.aiSettings.status, {})).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(identity(t, "viewer-1").query(api.cms.aiSettings.status, {}))
      .rejects.toThrow(/CMS_OWNER_REQUIRED/)
  })
})

describe("Block creator settings (fourth assistant, local-only)", () => {
  async function blockApp() {
    setAvailability({ anthropic: true, openrouter: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    return { t, owner: identity(t, "admin-1") }
  }
  const storedAssistants = (t: ReturnType<typeof convexTest>) =>
    t.run(async (ctx) => (await ctx.db.query("siteSettings").first())?.aiRuntime?.assistants ?? {})
  const valid = taskProfileTuple("anthropic", "vision-spec")

  test("read: owner-only, module-gated, empty by default, returns the saved entry", async () => {
    const { t, owner } = await blockApp()
    await expect(t.query(api.cms.aiSettings.blockCreator, {})).rejects.toThrow(/UNAUTHENTICATED/)
    for (const subject of ["editor-1", "viewer-1"]) {
      await expect(identity(t, subject).query(api.cms.aiSettings.blockCreator, {}))
        .rejects.toThrow(/CMS_OWNER_REQUIRED/)
    }
    const empty = await creatorView(owner)
    expect(empty).not.toHaveProperty("tuple")
    expect(empty).not.toHaveProperty("instructions")
    await owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid, instructions: "Plain words." })
    const saved = await creatorView(owner)
    expect(saved).toMatchObject({ tuple: valid, instructions: "Plain words." })
    assertNoRuntimeSecretsOrLocalState(saved)
    expect(Object.keys(saved).sort()).toEqual(["catalog", "choices", "defaults", "instructions", "newerModels", "saved", "tuple"])

    await t.run(async (ctx) => {
      const state = await ctx.db.query("cmsModuleState").first()
      await ctx.db.patch("cmsModuleState", state!._id, { enabledModules: [] })
    })
    await expect(creatorView(owner)).rejects.toThrow(/CMS_MODULE_DISABLED/)
  })

  test("every offered choice and effort passes both Block creator profiles; defaults hold a tuple or null", async () => {
    const { t, owner } = await blockApp()
    const live = await liveCatalog(t)
    const { choices, defaults } = await creatorView(owner)
    let offered = 0
    for (const provider of API_PROVIDERS) {
      for (const choice of choices[provider]) {
        for (const effort of choice.efforts.length ? choice.efforts : [null]) {
          const tuple = { mode: "catalog", provider, model: choice.model, ...(effort === null ? {} : { reasoning: { kind: "effort", effort } }) }
          for (const profile of BLOCK_CREATOR_PROFILES) {
            expect(() => validateTupleForProfiles(tuple, [profile], live), `${provider}/${choice.model}/${effort}/${profile}`).not.toThrow()
          }
          offered += 1
        }
      }
      const tuple = defaults[provider]
      if (tuple !== null) {
        expect(() => validateTupleForProfiles(tuple, ["vision-spec"], live)).not.toThrow()
        expect(() => validateTupleForProfiles(tuple, ["renderer-jsx"], live)).not.toThrow()
      }
    }
    expect(offered).toBeGreaterThan(0)
    expect(defaults.anthropic).toEqual(fixtureDefault("anthropic", "vision-spec"))
  })

  test("save: owner-only, module-gated, bounded, validated, partial saves keep the chosen model", async () => {
    const { t, owner } = await blockApp()
    await expect(t.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(identity(t, "editor-1").mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid }))
      .rejects.toThrow(/CMS_OWNER_REQUIRED/)
    await expect(storedAssistants(t)).resolves.toEqual({})

    await expect(owner.mutation(api.cms.aiSettings.setBlockCreator, { instructions: "x".repeat(4_001) }))
      .rejects.toThrow("AI_ASSISTANT_INSTRUCTIONS_TOO_LONG")
    const unsupported = { ...valid, reasoning: { kind: "effort", effort: "minimal" } } as Exclude<ApiModelTuple, { mode: "legacy" }>
    await expect(owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: unsupported }))
      .rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
    const unknown = { mode: "catalog", provider: "anthropic", model: "no-such-model",
      reasoning: { kind: "effort", effort: "high" } } as unknown as Exclude<ApiModelTuple, { mode: "legacy" }>
    await expect(owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: unknown }))
      .rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
    await expect(storedAssistants(t)).resolves.toEqual({})

    await owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid, instructions: "x".repeat(4_000) })
    expect((await storedAssistants(t))?.blockCreator).toEqual({ tuple: valid, instructions: "x".repeat(4_000) })
    await owner.mutation(api.cms.aiSettings.setBlockCreator, { instructions: "Only words." })
    expect((await storedAssistants(t))?.blockCreator).toEqual({ tuple: valid, instructions: "Only words." })
    expect(await creatorView(owner)).toHaveProperty("tuple", valid)

    await t.run(async (ctx) => {
      const state = await ctx.db.query("cmsModuleState").first()
      await ctx.db.patch("cmsModuleState", state!._id, { enabledModules: [] })
    })
    await expect(owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid }))
      .rejects.toThrow(/CMS_MODULE_DISABLED/)
  })

  test("neighbours keep each other's entries", async () => {
    const { t, owner } = await blockApp()
    await owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid, instructions: "Keep me." })
    await owner.mutation(api.cms.aiSettings.setAssistant, {
      id: "pageCreator", tuple: taskProfileTuple("anthropic", "page-creation"),
    })
    await owner.mutation(api.cms.aiSettings.setProductionAiConfiguration, {
      selectedProvider: "off", providerDefaults: {},
    })
    const afterNeighbours = await storedAssistants(t)
    expect(afterNeighbours?.blockCreator).toEqual({ tuple: valid, instructions: "Keep me." })
    expect(afterNeighbours?.pageCreator?.tuple).toEqual(taskProfileTuple("anthropic", "page-creation"))

    await owner.mutation(api.cms.aiSettings.setAssistant, { id: "help", instructions: "Be brief." })
    const three = { ...(await storedAssistants(t))! }
    delete three.blockCreator
    await owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: valid })
    const { blockCreator: replaced, ...threeAfter } = (await storedAssistants(t))!
    expect(threeAfter).toEqual(three)
    expect(replaced).toEqual({ tuple: valid, instructions: "Keep me." })
  })
})

describe("assistant settings preserve omitted owner instructions", () => {
  test.each(
    (["pageCreator", "writing", "translation", "help", "blockCreator"] as const)
      .flatMap((id) => ["seeded", "empty", "missing"].map((state) => ({ id, state })))
  )("$id keeps $state instructions through routing-only and unchanged saves", async ({ id, state }) => {
    setAvailability({ anthropic: true, openrouter: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    await t.run((ctx) => seedAiDefaults(ctx, "en"))
    const owner = identity(t, "admin-1")
    const save = (change: {
      tuple?: Exclude<ApiModelTuple, { mode: "legacy" }>
      provider?: (typeof API_PROVIDERS)[number]
      instructions?: string
    }) => id === "blockCreator"
      ? owner.mutation(api.cms.aiSettings.setBlockCreator, change)
      : owner.mutation(api.cms.aiSettings.setAssistant, { id, ...change })
    const stored = () => t.run(async (ctx) => (await ctx.db.query("siteSettings").first())!)
    if (id === "blockCreator") await save({ instructions: "  Gardez nos mots.\n[first](https://example.test)  " })
    if (state === "empty") await save({ instructions: "" })
    if (state === "missing") await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      const assistants = { ...settings.aiRuntime?.assistants }
      const current: { instructions?: string } = { ...assistants[id] }
      delete current.instructions
      await ctx.db.patch("siteSettings", settings._id, {
        aiRuntime: { ...settings.aiRuntime, assistants: { ...assistants, [id]: current } },
      })
    })
    if (id === "pageCreator" || id === "writing" || id === "translation") {
      await owner.mutation(api.cms.aiSettings.setAssistantLocalTool, { assistant: id, on: true })
    }
    const before = (await stored()).aiRuntime!.assistants!
    const tuple = taskProfileTuple("anthropic", id === "blockCreator" ? "vision-spec" : ASSISTANT_PROFILES[id][0])
    await save({ tuple })
    expect((await stored()).aiRuntime?.assistants).toEqual({ ...before, [id]: { ...before[id], tuple } })
    await save({ provider: "openai" })
    const afterProvider = { ...before, [id]: { ...before[id], provider: "openai" } }
    expect((await stored()).aiRuntime?.assistants).toEqual(afterProvider)
    await save({})
    expect((await stored()).aiRuntime?.assistants).toEqual(afterProvider)
    const shown = id === "writing"
      ? (await stored()).aiRuntime?.assistants?.writing
      : id === "blockCreator"
        ? await owner.query(api.cms.aiSettings.blockCreator, {})
        : (await owner.query(api.cms.aiSettings.status, {}))?.assistants.find((assistant) => assistant.id === id)
    expect(shown).toBeDefined()
    expect(shown?.instructions).toBe(before[id]?.instructions)
    if (state === "missing") expect(shown).not.toHaveProperty("instructions")

    const beforeRefusal = await stored()
    await expect(save({ instructions: "x".repeat(4_001) })).rejects.toThrow("AI_ASSISTANT_INSTRUCTIONS_TOO_LONG")
    expect(await stored()).toEqual(beforeRefusal)
    await expect(save({ tuple, provider: "openai" })).rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
    expect(await stored()).toEqual(beforeRefusal)
  })
})

describe("saved assistant routes survive connection and catalog changes", () => {
  test.each(["pageCreator", "translation", "help"] as const)("%s keeps the exact saved route through refused, removed, unloaded, missing and restored catalogs", async (id) => {
    setAvailability({ anthropic: false, openrouter: true, openai: false })
    const t = convexTest(schema, modules)
    await seed(t, "openrouter")
    await t.run(async (ctx) => {
      const moduleState = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", moduleState._id, { enabledModules: [{ moduleId: "ai", configVersion: 1 }, { moduleId: "multilingual", configVersion: 1 }] })
    })
    const owner = identity(t, "admin-1")
    const tuple = { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview", reasoning: { kind: "effort", effort: "medium" } } as const
    await owner.mutation(api.cms.aiSettings.setAssistant, { id, tuple, instructions: "Keep the route" })
    const stored = () => t.run(async (ctx) => (await ctx.db.query("siteSettings").first())!.aiRuntime!.assistants![id])
    for (const state of ["refused", "removed", "unloaded", "absent", "restored"] as const) {
      if (state === "refused") {
        const started = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
        await t.run((ctx) => finishProviderCheck(ctx, { provider: "openrouter", ...started!, check: { state: "invalid", issue: "credentials-rejected", statusCode: 401 } }))
      } else if (state === "removed") {
        setAvailability({ anthropic: false, openrouter: false, openai: false })
      } else {
        setAvailability({ anthropic: false, openrouter: true, openai: false })
        vi.stubEnv("OPENROUTER_API_KEY", "batch3m-replacement-fixture")
        await seedConnectedCatalogs(t, ["openrouter"])
        await t.run(async (ctx) => {
          if (state === "unloaded") {
            const sync = (await ctx.db.query("openRouterCatalogSync").withIndex("by_key", (q) => q.eq("key", "openrouter")).unique())!
            await ctx.db.delete("openRouterCatalogSync", sync._id)
          } else if (state === "absent") {
            const model = (await ctx.db.query("openRouterCatalogModels").withIndex("by_modelId", (q) => q.eq("modelId", tuple.model)).unique())!
            await ctx.db.delete("openRouterCatalogModels", model._id)
          }
        })
      }
      const shown = (await settingsView(owner))!.assistants.find((a) => a.id === id)!
      expect(shown.effective).toEqual(tuple)
      expect(shown.tuple).toEqual(tuple)
      expect((await stored())?.tuple).toEqual(tuple)
      expect(shown.choices.openrouter.some((model) => model.model === tuple.model)).toBe(state === "restored")
      // A partial save is not permission to remove the owner's chosen route.
      await owner.mutation(api.cms.aiSettings.setAssistant, { id, instructions: `Edited while ${state}` })
      expect((await stored())?.tuple).toEqual(tuple)
    }
    // Resetting only Instructions also leaves the owner's route unchanged.
    await owner.mutation(api.cms.aiSettings.setAssistant, { id, instructions: "" })
    expect(await stored()).toEqual({ tuple, instructions: "" })
    const prepared = id === "pageCreator" ? await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
      : id === "translation" ? await owner.query(internal.agents.localizer.prepareTranslation, {})
      : await owner.query(internal.agents.helpAssistant.prepareHelp, {})
    expect(prepared.assistant.tuple).toEqual(tuple)
    const selected = aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, {
      profile: ASSISTANT_PROFILES[id][0], phase: id === "translation" ? "translation" : id === "help" ? "help-answer" : "content-generation", catalog: catalogFromEntries(prepared.catalog),
    })
    expect(selected).toEqual(tuple)
  })
})

describe("widened direct tuple storage (AI-MODELS-1 step A)", () => {
  // Every shape stored today, a direct id the committed lists do not know, and
  // Haiku 4.5 with no effort must pass the real table validators.
  const directShapes = (["anthropic", "openai"] as const).flatMap((provider) =>
    Object.entries(provider === "anthropic" ? ANTHROPIC_API_CATALOG : OPENAI_API_CATALOG)
      .flatMap(([model, cap]: [string, ApiModelCapability]) =>
        cap.reasoning.kind === "effort"
          ? cap.reasoning.supportedEfforts.map((effort) =>
            ({ mode: "catalog", provider, model, reasoning: { kind: "effort", effort } }))
          : [{ mode: "catalog", provider, model }]))
  const committedShapes = [
    ...directShapes,
    ...API_PROVIDERS.flatMap((provider) => RUNTIME_TASK_PROFILES.map((profile) => taskProfileTuple(provider, profile))),
    { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview", reasoning: { kind: "effort", effort: "medium" } },
    { mode: "catalog", provider: "openrouter", model: "example/no-reasoning" },
  ]
  const newShapes = [
    { mode: "catalog", provider: "anthropic", model: "claude-opus-9-9", reasoning: { kind: "effort", effort: "high" } },
    { mode: "catalog", provider: "anthropic", model: "claude-opus-9-9" },
    { mode: "catalog", provider: "openai", model: "gpt-9-sol", reasoning: { kind: "effort", effort: "minimal" } },
    { mode: "catalog", provider: "anthropic", model: "claude-haiku-4-5-20251001" },
  ]
  const invalid = [
    { mode: "catalog", provider: "anthropic", model: "claude-opus-5-5", reasoning: { kind: "effort", effort: "ultra" } },
    { mode: "catalog", provider: "openai", model: "gpt-6.1-sol", reasoning: { kind: "effort", effort: "high" }, credential: "x" },
    { mode: "catalog", provider: "openai", model: 7 },
  ]
  const tables = schema.tables

  test("siteSettings.aiRuntime, agentConfigs.modelOverrides and aiJobs.tuple accept every stored and new shape", async () => {
    const { validate } = await import("convex-helpers/validators")
    const aiRuntime = tables.siteSettings.validator.fields.aiRuntime
    const modelOverrides = tables.agentConfigs.validator.fields.modelOverrides
    const jobTuple = tables.aiJobs.validator.fields.tuple
    expect(directShapes.length).toBeGreaterThan(30)
    for (const tuple of [...committedShapes, ...newShapes]) {
      const provider = tuple.provider
      expect(validate(aiRuntime, {
        selectedProvider: provider,
        providerDefaults: { [provider]: tuple },
        taskDefaults: { "page-creation": tuple },
        assistants: { pageCreator: { tuple }, translation: { tuple }, help: { tuple }, blockCreator: { tuple } },
      }), JSON.stringify(tuple)).toBe(true)
      expect(validate(modelOverrides, { [provider]: tuple }), JSON.stringify(tuple)).toBe(true)
      expect(validate(jobTuple, tuple), JSON.stringify(tuple)).toBe(true)
    }
    expect(validate(jobTuple, { mode: "legacy", provider: "openrouter", model: "google/gemini-2.5-flash" })).toBe(true)
    for (const tuple of invalid) {
      expect(validate(jobTuple, tuple), JSON.stringify(tuple)).toBe(false)
      expect(validate(aiRuntime, { assistants: { pageCreator: { tuple } } }), JSON.stringify(tuple)).toBe(false)
    }
    // A provider key holding another provider's tuple stays refused.
    expect(validate(modelOverrides, { openai: newShapes[0] })).toBe(false)
  })

  test("a new direct id stores through the schema and is still refused at Settings save", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    const t = convexTest(schema, modules)
    await seed(t)
    const unknown = newShapes[0] as Exclude<ApiModelTuple, { mode: "legacy" }>
    await t.run(async (ctx) => {
      const settings = await ctx.db.query("siteSettings").first()
      await ctx.db.patch("siteSettings", settings!._id, {
        aiRuntime: { ...settings!.aiRuntime, assistants: { pageCreator: { tuple: unknown } } },
      })
    })
    const owner = identity(t, "admin-1")
    await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: unknown }))
      .rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
    for (const tuple of [unknown, { mode: "catalog", provider: "openai", model: "gpt-9-sol",
      reasoning: { kind: "effort", effort: "high" } } as const]) {
      await expect(owner.mutation(api.cms.aiSettings.setProductionAiConfiguration, {
        selectedProvider: tuple.provider, providerDefaults: { [tuple.provider]: tuple },
      })).rejects.toThrow(/INVALID_AI_SELECTION: A site default/)
    }
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    expect(prepared.assistant.tuple).toEqual(unknown)
    expect(() => aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, { catalog: catalogFromEntries(prepared.catalog),
      profile: "page-creation", phase: "content-generation",
    })).toThrow(/MODEL_UNAVAILABLE/)
  })
})

describe("an OpenRouter key alone no longer selects the legacy model", () => {
  async function freshInstall(
    setup: { siteModel?: boolean; agentModel?: boolean; savedWriting?: boolean } = {}
  ) {
    const t = convexTest(schema, modules)
    await seed(t)
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        aiDefaultModel: setup.siteModel ? "site/model" : undefined,
        ...(setup.savedWriting
          ? { aiRuntime: { assistants: { pageCreator: { tuple: PROVIDER_DEFAULTS.openai } } } }
          : {}),
      })
      if (setup.agentModel) {
        await ctx.db.insert("agentConfigs", {
          agent: "page-creator", model: "agent/model", updatedAt: 1,
        } as never)
      }
    })
    return { t, owner: identity(t, "admin-1") }
  }
  async function effectiveAndPrepared(owner: ReturnType<typeof identity>) {
    const status = (await settingsView(owner))!
    const pageCreator = status.assistants.find((a) => a.id === "pageCreator")!
    const help = status.assistants.find((a) => a.id === "help")!
    const writer = pageCreator.ready ? await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true }) : undefined
    const helper = help.ready ? await owner.query(internal.agents.helpAssistant.prepareHelp, {}) : undefined
    const resolve = (
      prepared: NonNullable<typeof writer>, profile: "page-creation" | "grounded-help"
    ) => aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, { catalog: catalogFromEntries(prepared.catalog),
      profile,
      phase: profile === "grounded-help" ? "help-answer" : "content-generation",
      legacyModelId: prepared.modelId ?? undefined,
      providerDefaults: prepared.providerDefaults ?? undefined,
      taskDefaults: prepared.taskDefaults ?? undefined,
      modelOverrides: prepared.modelOverrides ?? undefined,
    })
    return {
      pageCreator, help,
      pageCreatorRun: writer ? resolve(writer, "page-creation") : undefined,
      helpRun: helper ? resolve(helper as unknown as NonNullable<typeof writer>, "grounded-help") : undefined,
    }
  }

  test("only an OpenRouter key: no assistant choice or admission", async () => {
    setAvailability({ openrouter: true, anthropic: false, openai: false })
    const { owner } = await freshInstall()
    const r = await effectiveAndPrepared(owner)
    expect(r.pageCreator).toMatchObject({ ready: false, providerRequired: true, effective: { model: "" } })
    expect(r.help).toMatchObject({ ready: false, providerRequired: true, effective: { model: "" } })
    expect(r.pageCreatorRun).toBeUndefined()
    expect(r.helpRun).toBeUndefined()
  })

  test("Anthropic and OpenRouter keys: no automatic Writing choice", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: false })
    const { owner } = await freshInstall()
    const r = await effectiveAndPrepared(owner)
    expect(r.pageCreator.effective.model).toBe("")
    expect(r.pageCreatorRun).toBeUndefined()
  })

  test.each([
    ["CMS_AI_MODEL", "env", "env/model"],
    ["site default model", "site", "site/model"],
    ["agent model", "agent", "agent/model"],
  ])("%s set: no implicit assistant selection", async (_label, kind, model) => {
    setAvailability({ openrouter: true, anthropic: false, openai: false })
    if (kind === "env") vi.stubEnv("CMS_AI_MODEL", model)
    const { owner } = await freshInstall({
      siteModel: kind === "site", agentModel: kind === "agent",
    })
    const r = await effectiveAndPrepared(owner)
    expect(r.pageCreator.effective.model).toBe("")
    expect(r.pageCreator.providerRequired).toBe(true)
    expect(r.pageCreatorRun).toBeUndefined()
  })

  test("a saved assistant tuple wins whether or not a legacy model is set", async () => {
    setAvailability({ openrouter: true, anthropic: true, openai: true })
    for (const legacy of [false, true]) {
      vi.stubEnv("CMS_AI_MODEL", legacy ? "env/model" : "")
      const { owner } = await freshInstall({ savedWriting: true })
      const r = await effectiveAndPrepared(owner)
      expect(r.pageCreator.effective).toEqual(PROVIDER_DEFAULTS.openai)
      expect(r.pageCreatorRun).toEqual(PROVIDER_DEFAULTS.openai)
    }
  })
})

/** Settings consumes compact facts plus the visible providers' shared menu query. */
async function settingsView(owner: ReturnType<typeof identity>) {
  const facts = await owner.query(api.cms.aiSettings.status, {})
  if (!facts) return facts
  const menus = await Promise.all(API_PROVIDERS.map((provider) => owner.query(api.cms.aiSettings.providerModels, { provider })))
  return { ...facts, assistants: facts.assistants.map((assistant) => {
    const choices = Object.fromEntries(API_PROVIDERS.map((provider, i) => [provider, menus[i].flatMap((row) => row.assistantChoices[assistant.id] ? [row.assistantChoices[assistant.id]!] : [])])) as typeof assistant.choices
    const defaults = Object.fromEntries(API_PROVIDERS.map((provider) => [provider, defaultTupleFor(provider, ASSISTANT_PROFILES[assistant.id][0], choices[provider])])) as typeof assistant.defaults
    return { ...assistant, choices, defaults, effective: assistant.usesDefault ? defaults[assistant.provider] ?? assistant.effective : assistant.effective }
  }) }
}
async function creatorView(owner: ReturnType<typeof identity>) {
  const facts = await owner.query(api.cms.aiSettings.blockCreator, { runtime: true })
  const menus = await Promise.all(API_PROVIDERS.map((provider) => owner.query(api.cms.aiSettings.providerModels, { provider })))
  const choices = Object.fromEntries(API_PROVIDERS.map((provider, i) => [provider, menus[i].flatMap((row) => row.assistantChoices.blockCreator ? [row.assistantChoices.blockCreator] : [])])) as typeof facts.choices
  const defaults = Object.fromEntries(API_PROVIDERS.map((provider) => [provider, defaultTupleFor(provider, BLOCK_CREATOR_PROFILES[0], choices[provider])])) as typeof facts.defaults
  return { ...facts, choices, defaults }
}

// A DB boundary probe, not elapsed-time speculation: count catalog rows returned
// and every collection read. This fails on the pre-3n status implementation.
test("700-row status never enumerates a provider catalog; menus preserve capabilities, saved facts and exact efforts", async () => {
  setAvailability({ openrouter: true, anthropic: false, openai: false })
  const t = convexTest(schema, modules)
  await seed(t)
  const owner = identity(t, "admin-1")
  await t.run(async (ctx) => {
    const existing = await ctx.db.query("openRouterCatalogModels").collect()
    for (let i = 0; i < 700 - existing.length; i++) await ctx.db.insert("openRouterCatalogModels", {
      modelId: `fixture/model-${i}`, name: `Fixture ${i}`, inputModalities: i === 0 ? ["image"] : ["text", "image"],
      structuredOutput: i !== 1, reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"],
      vendorEfforts: ["none", "low", "medium", "high", "xhigh", "max"], hasReasoning: true, defaultEffort: "medium",
      inputPerM: 0.000001, outputPerM: 0.000002, ceilingInputPerM: 0.000001, ceilingOutputPerM: 0.000002, syncedAt: 1,
    })
    const lunaRow = (await ctx.db.query("openRouterCatalogModels").withIndex("by_modelId", (q) => q.eq("modelId", "openai/gpt-6-luna")).unique())!
    await ctx.db.patch("openRouterCatalogModels", lunaRow._id, { reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"], vendorEfforts: ["none", "low", "medium", "high", "xhigh", "max"] })
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aiDefaultModel: undefined, aiRuntime: { assistants: {
      pageCreator: { tuple: { mode: "catalog", provider: "openrouter", model: "fixture/model-2", reasoning: { kind: "effort", effort: "max" } } },
      translation: { tuple: { mode: "catalog", provider: "openrouter", model: "gone/model", reasoning: { kind: "effort", effort: "minimal" } } },
    } } })
  })
  const probe = async (registered: object) => owner.run(async (ctx) => {
    let rows = 0, enumerations = 0
    const query = ctx.db.query.bind(ctx.db)
    const wrap = (chain: object): object => new Proxy(chain, { get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver)
      if (typeof value !== "function") return value
      return (...args: unknown[]) => {
        const result = Reflect.apply(value, target, args)
        if (["take", "collect", "first", "unique"].includes(String(key))) {
          if (key === "take" || key === "collect") enumerations++
          return Promise.resolve(result).then((data: unknown) => { rows += Array.isArray(data) ? data.length : data ? 1 : 0; return data })
        }
        if (result && typeof result === "object") return wrap(result)
        return result
      }
    } })
    const db = new Proxy(ctx.db, { get(target, key) {
      if (key === "query") return (table: Parameters<typeof query>[0]) => {
        const chain = query(table)
        return table === "openRouterCatalogModels" || table === "aiVendorModels" ? wrap(chain) : chain
      }
      const value = Reflect.get(target, key)
      return typeof value === "function" ? value.bind(target) : value
    } })
    const handler = (registered as { _handler: (context: import("./_generated/server").QueryCtx, args: { now?: number }) => Promise<unknown> })._handler
    const result = await handler({ ...ctx, db }, {})
    return { rows, enumerations, result }
  })
  const work = await probe(settingsQueries.status)
  console.info("BATCH3N_STATUS_WORK", JSON.stringify({ rows: work.rows, enumerations: work.enumerations }))
  expect(work.enumerations).toBe(0)
  expect(work.rows).toBeLessThan(50)
  const facts = work.result as NonNullable<import("convex/server").FunctionReturnType<typeof api.cms.aiSettings.status>>
  expect(facts.assistants.find((a) => a.id === "pageCreator")?.effective).toMatchObject({ model: "fixture/model-2", reasoning: { effort: "max" } })
  expect(facts.assistants.find((a) => a.id === "translation")?.effective).toMatchObject({ model: "gone/model", reasoning: { effort: "minimal" } })
  expect(facts.assistants.every((a) => a.choices.openrouter.length < 20)).toBe(true)
  expect((await probe(settingsQueries.blockCreator)).enumerations).toBe(0)
  const menu = await owner.query(api.cms.aiSettings.providerModels, { provider: "openrouter" })
  expect(menu).toHaveLength(700)
  const fixture = menu.find((row) => row.model === "fixture/model-2")!
  expect(fixture.efforts).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
  expect(fixture.assistantChoices.pageCreator?.efforts).toEqual(fixture.efforts)
  expect(menu.find((row) => row.model === "fixture/model-0")?.assistantChoices.pageCreator).toBeUndefined()
  expect(menu.find((row) => row.model === "fixture/model-1")?.assistantChoices.pageCreator).toBeUndefined()
  const luna = menu.find((row) => row.model === "openai/gpt-6-luna")!
  expect(luna.efforts).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
  expect(luna.efforts).not.toContain("minimal")
})

test.each(["site", "task", "agent"] as const)("provider-only selection requires its own model despite an inherited %s default", async (source) => {
  setAvailability({ openrouter: false, anthropic: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t)
  const tuple = taskProfileTuple("openai", ASSISTANT_PROFILES.pageCreator[0]) as Extract<ApiModelTuple, { provider: "openai" }>
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aiRuntime: {
      selectedProvider: "openai",
      ...(source === "site" ? { providerDefaults: { openai: tuple } } : {}),
      ...(source === "task" ? { taskDefaults: { [ASSISTANT_PROFILES.pageCreator[0]]: tuple } } : {}),
    } })
    if (source === "agent") await ctx.db.insert("agentConfigs", { agent: "page-creator", modelOverrides: { openai: tuple }, updatedAt: 1 })
  })
  const owner = identity(t, "admin-1")
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", provider: "openai" })
  const read = async () => (await owner.query(api.cms.aiSettings.status, {}))!.assistants.find((a) => a.id === "pageCreator")!
  expect(await read()).toMatchObject({ ready: false, modelRequired: true, effective: { provider: "openai", model: "" } })
  setAvailability({ openrouter: false, anthropic: true, openai: true })
  await seedConnectedCatalogs(t, ["openai"])
  expect(await read()).toMatchObject({ ready: false, modelRequired: true, effective: { provider: "openai", model: "" } })
  await expect(owner.run(ctx => aiRuntime.resolveRuntimeAssistant(ctx, "page-creation", "content-generation"))).rejects.toMatchObject({ data: {
    category: "CONFIG_MISSING", attempts: 0, recovery: { action: "chooseModel", provider: "openai", href: "/admin/settings/ai?tab=assistants" },
  } })
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })
  expect(await read()).toMatchObject({ ready: true, modelRequired: false, effective: tuple })
})

test("an explicit not-ready provider persists without admitting an invalid model, until the owner changes it", async () => {
  setAvailability({ openrouter: false, anthropic: true, openai: false })
  const t = convexTest(schema, modules)
  await seed(t)
  const owner = identity(t, "admin-1")
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", provider: "openrouter" })
  const read = async () => (await owner.query(api.cms.aiSettings.status, {}))!.assistants.find((a) => a.id === "pageCreator")!
  expect(await read()).toMatchObject({ provider: "openrouter", ready: false, saved: true })
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", instructions: "Keep this choice" })
  expect(await read()).toMatchObject({ provider: "openrouter", ready: false })
  await expect(owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: { mode: "catalog", provider: "openrouter", model: "made-up" } })).rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
  setAvailability({ openrouter: true, anthropic: true, openai: false })
  await seedConnectedCatalogs(t, ["openrouter"])
  expect(await read()).toMatchObject({ provider: "openrouter", ready: false })
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: fixtureDefault("openrouter", ASSISTANT_PROFILES.pageCreator[0]) as Exclude<ApiModelTuple, {mode:"legacy"}> })
  expect(await read()).toMatchObject({ provider: "openrouter", ready: true })
})

// No generation: use each real prepare query and its authoritative catalog.
test.each(["pageCreator", "translation", "help"] as const)("removed saved %s model is refused without rewriting the selection", async (id) => {
  setAvailability({ openrouter: true, anthropic: false, openai: false })
  const t = convexTest(schema, modules)
  await seed(t)
  await t.run(async (ctx) => {
    const state = (await ctx.db.query("cmsModuleState").first())!
    await ctx.db.patch("cmsModuleState", state._id, { enabledModules: [{ moduleId: "ai", configVersion: 1 }, { moduleId: "multilingual", configVersion: 1 }] })
  })
  const owner = identity(t, "admin-1")
  const tuple = fixtureDefault("openrouter", ASSISTANT_PROFILES[id][0]) as Exclude<ApiModelTuple, { mode: "legacy" }>
  await owner.mutation(api.cms.aiSettings.setAssistant, { id, tuple })
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("openRouterCatalogModels").withIndex("by_modelId", q => q.eq("modelId", tuple.model)).unique())!
    await ctx.db.delete("openRouterCatalogModels", row._id)
  })
  const prepared = id === "pageCreator" ? await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    : id === "translation" ? await owner.query(internal.agents.localizer.prepareTranslation, {})
    : await owner.query(internal.agents.helpAssistant.prepareHelp, {})
  expect(() => aiRuntime.resolveAssistantRuntimeTuple(prepared.assistant, {
    profile: ASSISTANT_PROFILES[id][0], phase: id === "translation" ? "translation" : id === "help" ? "help-answer" : "content-generation", catalog: catalogFromEntries(prepared.catalog),
  })).toThrow(/MODEL_UNAVAILABLE/)
  const settings = await t.run(ctx => ctx.db.query("siteSettings").first())
  expect(settings?.aiRuntime?.assistants?.[id]?.tuple).toEqual(tuple)
})

test("owner A: first-run status has no preset or runtime admission, even with connected catalogs", async () => {
  setAvailability({ anthropic: true, openrouter: true, openai: true })
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  await prepareAuthSessions(t)
  await seed(t)
  await t.run(async ctx => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { aiDefaultModel: undefined, aiRuntime: undefined })
  })
  const owner = identity(t, "admin-1")
  const view = (await owner.query(api.cms.aiSettings.status, {}))!
  for (const entry of view.assistants) {
    expect(entry).toMatchObject({ ready: false, saved: false, providerRequired: true, effective: { model: "" } })
    expect(entry.effective).not.toHaveProperty("reasoning")
    expect(entry.tuple).toBeUndefined()
  }
  await expect(owner.run(ctx => aiRuntime.resolveRuntimeAssistant(ctx, "page-creation", "content-generation"))).rejects.toMatchObject({ data: { category: "CONFIG_MISSING", attempts: 0 } })
})

test("Page creator choices and shown status leave stored Writing choices untouched", async () => {
  setAvailability({ openai: true, anthropic: false, openrouter: false })
  const t = convexTest(schema, modules)
  await seed(t, "openai")
  const owner = identity(t, "admin-1")
  const writing = { tuple: taskProfileTuple("openai", "editorial-copy"), instructions: "Existing Writing voice.", localTool: true as const }
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", row._id, { aiRuntime: { ...row.aiRuntime, assistants: { writing } } })
  })
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: taskProfileTuple("openai", "page-creation"), instructions: "Page tone." })
  await owner.mutation(api.cms.aiSettings.setAssistantLocalTool, { assistant: "pageCreator", on: true })
  const stored = await t.run((ctx) => ctx.db.query("siteSettings").first())
  expect(stored!.aiRuntime!.assistants!.writing).toEqual(writing)
  const view = (await settingsView(owner))!
  expect(view.assistants.map((assistant) => assistant.id)).toEqual(["pageCreator", "translation", "help"])
  const { validate } = await import("convex-helpers/validators")
  expect(validate(schema.tables.siteSettings.validator.fields.aiRuntime, { assistants: { writing } })).toBe(true)
})

// Move the existing browser tuple check across the status seam, without changing
// readiness or any saved selection. These are the real producer and validator.
test.each(["removed", "unsupported-saved-effort"] as const)("Page creator status reports a saved tuple no longer offered: %s", async (drift) => {
  setAvailability({ openai: true, anthropic: false, openrouter: false })
  const t = convexTest(schema, modules)
  await seed(t, "openai")
  const owner = identity(t, "admin-1")
  const tuple = fixtureDefault("openai", "page-creation") as Exclude<ApiModelTuple, { mode: "legacy" }>
  await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple })
  const read = async () => (await owner.query(api.cms.aiSettings.status, {}))!
  const before = await read()
  expect(before.assistants.find(({ id }) => id === "pageCreator")).toMatchObject({ ready: true, apiTupleOffered: true, effective: tuple })
  expect(before.assistants.find(({ id }) => id === "translation")).not.toHaveProperty("apiTupleOffered")
  const savedTuple = drift === "removed" ? tuple : { ...tuple, reasoning: { kind: "effort" as const, effort: "minimal" as const } }
  await t.run(async (ctx) => {
    if (drift === "removed") {
      const row = (await ctx.db.query("aiVendorModels").withIndex("by_provider_and_modelId", q => q.eq("provider", "openai").eq("modelId", tuple.model)).unique())!
      await ctx.db.delete("aiVendorModels", row._id)
    } else {
      // A stale persisted tuple, as after a capability change. Direct vendors'
      // effort support comes from the committed table, not synced row metadata.
      const settings = (await ctx.db.query("siteSettings").first())!
      const runtime = settings.aiRuntime!
      await ctx.db.patch("siteSettings", settings._id, { aiRuntime: {
        ...runtime, assistants: { ...runtime.assistants, pageCreator: { ...runtime.assistants?.pageCreator, tuple: savedTuple } },
      } })
    }
  })
  const after = await read()
  expect(after.assistants.find(({ id }) => id === "pageCreator")).toMatchObject({ ready: true, apiTupleOffered: false, effective: savedTuple })
  const settings = await t.run(ctx => ctx.db.query("siteSettings").first())
  expect(settings?.aiRuntime?.assistants?.pageCreator?.tuple).toEqual(savedTuple)
})
