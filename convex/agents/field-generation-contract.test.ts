/// <reference types="vite/client" />
import { taskProfileTuple } from "../../lib/ai/task-profiles"
import { BUNDLED_CATALOG_ENTRIES } from "../../lib/ai/model-catalog"
import { beginProviderCheck, finishProviderCheck } from "../lib/providerConnection"
import { readSyncState, startCatalogRefresh } from "../lib/catalogRefresh"

import { createTestAccounting } from "@/lib/ai/accounting.testFixtures"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "../_generated/api"
import { validateStrict } from "../lib/richtext/strict"
import {
  makeSite,
  OWNER,
  seedReplacedOwner,
} from "../../test-utils/authorization-matrix/harness"

const mocks = vi.hoisted(() => ({
  enforceAiRateLimit: vi.fn(async () => undefined),
  generateRuntimeText: vi.fn(),
}))

vi.mock("../lib/ai", async (original) => ({
  ...(await original<typeof import("../lib/ai")>()),
  generateRuntimeText: mocks.generateRuntimeText,
  createRuntimeAccounting: () => createTestAccounting(),
}))
vi.mock("../lib/aiRateLimit", async (original) => ({
  ...(await original<typeof import("../lib/aiRateLimit")>()),
  enforceAiRateLimit: mocks.enforceAiRateLimit,
}))

afterEach(() => vi.unstubAllEnvs())

/** A checked key and its matching successful vendor-list attempt. */
async function seedConnectedOpenAI(t: ReturnType<typeof makeSite>) {
  const attempt = await t.run(async (ctx) => {
    const check = await beginProviderCheck(ctx, "openai")
    if (!check?.keyFingerprint) throw new Error("Missing OpenAI fixture key")
    expect(await finishProviderCheck(ctx, {
      provider: "openai", ...check,
      check: { state: "authenticated", method: "api-key" },
    })).toBe(true)
    expect((await startCatalogRefresh(ctx, "openai", async () => "fixture-catalog")).outcome).toBe("scheduled")
    const state = await readSyncState(ctx, "openai")
    if (!state) throw new Error("Missing fixture catalog attempt")
    return { keyFingerprint: check.keyFingerprint, attemptAt: state.lastAttemptAt }
  })
  expect(await t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
    provider: "openai", ...attempt, syncedAt: Date.now(),
    models: BUNDLED_CATALOG_ENTRIES.filter((entry) => entry.provider === "openai" && entry.capability).map((entry) => ({
      provider: "openai" as const, modelId: entry.model, name: entry.name,
      inputModalities: [...entry.capability!.inputModalities],
      structuredOutput: entry.capability!.structuredOutput,
      effortControl: entry.capability!.reasoning.kind === "effort" ? "effort" as const : "none" as const,
      ...(entry.capability!.reasoning.kind === "effort" ? { efforts: [...entry.capability!.reasoning.supportedEfforts] } : {}),
      lifecycle: "active" as const,
    })),
  })).toBeGreaterThan(0)
}

/** A configured fixture records the owner's choices; a checked key alone is insufficient. */
const savedFixtureAssistants = (provider: "openai" | "anthropic" | "openrouter") => ({
  writing: { tuple: taskProfileTuple(provider, "editorial-copy") },
  translation: { tuple: taskProfileTuple(provider, "mechanical-translation") },
  help: { tuple: taskProfileTuple(provider, "grounded-help") },
})

const modules = import.meta.glob("../**/*.ts", { base: "../" })

function generation(text: string) {
  return {
    text,
    output: text,
    selected: {
      lane: "local-build" as const,
      provider: "openai" as const,
      engine: "openai-api" as const,
      model: "test-model",
      effort: "medium" as const,
    },
    actual: {
      provider: "openai" as const,
      engine: "openai-api" as const,
      model: "test-model",
      effort: "medium" as const,
    },
    attempts: 1 as const,
    usage: { inputTokens: 5, outputTokens: 4, totalTokens: 9 },
    finishReason: "stop",
  }
}

async function site() {
  const t = makeSite(modules)
  await seedReplacedOwner(t)
  await seedConnectedOpenAI(t)
  await t.run((ctx) =>
    ctx.db.insert("cmsModuleState", {
      key: "owner",
      configurationVersion: 1,
      enabledModules: [{ moduleId: "ai", configVersion: 1 }],
    })
  )
  await t.run(async ctx => {
    const settings = await ctx.db.query("siteSettings").first()
    const aiRuntime = { assistants: savedFixtureAssistants("openai") }
    if (settings) await ctx.db.patch("siteSettings", settings._id, { aiRuntime })
    else await ctx.db.insert("siteSettings", { siteName: "AI fixture", siteUrl: "", defaultLocale: "en", enabledLocales: ["en"], updatedAt: 1, aiRuntime })
  })
  return t.withIdentity(OWNER)
}

describe("runtime field-generation contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("OPENAI_API_KEY", "fake-field-key")
  })

  test.each([
    ["blockTitle", 2],
    ["itemTitle", 3],
  ] as const)(
    "accepts canonical %s output at heading level %i",
    async (headingRole, level) => {
      mocks.generateRuntimeText.mockResolvedValueOnce(
        generation("A concise title")
      )
      const actor = await site()
      const result = await actor.action(
        api.agents.contentWriter.generateRichText,
        {
          brief: "Write a title",
          locale: "English",
          fieldLabel: "question",
          profile: "basic",
          contract: "title",
          headingRole,
        }
      )

      expect(validateStrict("title", result)).toEqual({ ok: true })
      expect(JSON.parse(result).content[0].attrs.level).toBe(level)
    }
  )

  test.each(["inline", "basic", "full"] as const)(
    "keeps the legacy %s profile call canonical",
    async (profile) => {
      mocks.generateRuntimeText.mockResolvedValueOnce(generation("Legacy copy"))
      const actor = await site()
      const result = await actor.action(
        api.agents.contentWriter.generateRichText,
        {
          brief: "Write field copy",
          locale: "English",
          fieldLabel: "body",
          profile,
        }
      )
      expect(validateStrict(profile, result)).toEqual({ ok: true })
    }
  )

  test("refuses invalid contracts and heading roles before generation", async () => {
    const actor = await site()
    await expect(
      actor.action(api.agents.contentWriter.generateRichText, {
        brief: "Write a title",
        locale: "English",
        fieldLabel: "question",
        profile: "basic",
        contract: "invalid" as never,
      })
    ).rejects.toThrow()

    await expect(
      actor.action(api.agents.contentWriter.generateRichText, {
        brief: "Write a title",
        locale: "English",
        fieldLabel: "question",
        profile: "basic",
        headingRole: "itemTitle",
      })
    ).rejects.toThrow(/only valid for title/i)

    expect(mocks.generateRuntimeText).not.toHaveBeenCalled()
    expect(mocks.enforceAiRateLimit).not.toHaveBeenCalled()
  })
})
