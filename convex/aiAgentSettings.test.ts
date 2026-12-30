/// <reference types="vite/client" />
import { archiveBlockTypes } from "@/test-utils/archived-blocks"
import { withoutOwnerBlocks } from "@/test-utils/block-profile"
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
import { resolveOptionalModuleGuardState } from "./lib/modules/state"
import { INSTALLED_BLOCK_TYPES, readBlockDefinition } from "./lib/blocks"
import { pageCreatorBlockTypes } from "./lib/agents/contentWriterContract"

import { BUNDLED_CATALOG_ENTRIES } from "../lib/ai/model-catalog"
import type { MutationCtx } from "./_generated/server"
import { beginProviderCheck, finishProviderCheck } from "./lib/providerConnection"
const modules = import.meta.glob("./**/*.ts")

/** Pins only `Date` to a day before the bundled `gpt-5.6-sol` price ends
 *  (2026-12-01), so these tests prove settings behavior on any later date.
 *  The suite restores real timers after each test. */
function pinClockBeforePriceEnd() {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(Date.UTC(2026, 10, 25))
}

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

async function seed(t: ReturnType<typeof convexTest>) {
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
  })
}

function identity(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({ subject, email: `${subject}@example.test` })
}

const translationOverride = {
  openai: {
    mode: "catalog",
    provider: "openai",
    model: "gpt-5.6-sol",
    reasoning: { kind: "effort", effort: "high" },
  },
} as const

describe("content presets", () => {
  beforeEach(() => {
    for (const key of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY"]) {
      vi.stubEnv(key, "")
    }
  })
  afterEach(() => vi.unstubAllEnvs())

  test("returns null with AI off, including after an enabled read", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    const owner = identity(t, "admin-1")
    expect(await owner.query(api.cms.agents.getContentPresets, {})).not.toBeNull()
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, {
        configurationVersion: state.configurationVersion + 1,
        enabledModules: [],
      })
    })
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toBeNull()
  })

  test("returns empty or saved presets with AI on and no ready provider", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    // No settings or provider credentials; prove the fixture is not ready.
    expect(
      await t.run((ctx) => resolveOptionalModuleGuardState(ctx, "ai"))
    ).toMatchObject({ effective: true, readiness: "needs_setup" })
    const owner = identity(t, "admin-1")
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toEqual({
      writeBriefs: [],
      refinePresets: [],
      pageBriefs: [],
    })
    const writeBriefs = [{ label: "Our service", body: "Describe our service." }]
    const refinePresets = [{ label: "Shorter", body: "Keep the key facts." }]
    await t.run((ctx) =>
      ctx.db.insert("agentConfigs", {
        agent: "content",
        writeBriefs,
        refinePresets,
        updatedAt: 1,
      })
    )
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toEqual({
      writeBriefs,
      refinePresets,
      pageBriefs: [],
    })
  })

  test.each([false, true])(
    "refuses non-owners before checking AI (enabled: %s)",
    async (enabled) => {
      const t = convexTest(schema, modules)
      await seed(t)
      if (!enabled) {
        await t.run(async (ctx) => {
          const state = (await ctx.db.query("cmsModuleState").first())!
          await ctx.db.patch("cmsModuleState", state._id, { enabledModules: [] })
        })
      }
      await expect(
        t.query(api.cms.agents.getContentPresets, {})
      ).rejects.toThrow("UNAUTHENTICATED")
      await expect(
        identity(t, "editor-1").query(api.cms.agents.getContentPresets, {})
      ).rejects.toThrow("CMS_OWNER_REQUIRED")
    }
  )
})

// fix6: the wizard's block menu is the server's Page creator list.
describe("Page creator block menu", () => {
  beforeEach(() => {
    for (const key of ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY"]) {
      vi.stubEnv(key, "")
    }
  })
  afterEach(() => vi.unstubAllEnvs())

  test("returns the offered list with AI on and no API connection, leaves archived blocks out, and null with AI off", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    expect(
      await t.run((ctx) => resolveOptionalModuleGuardState(ctx, "ai"))
    ).toMatchObject({ effective: true, readiness: "needs_setup" })
    const owner = identity(t, "admin-1")
    const menu = api.agents.contentWriter.pageCreatorOfferedBlockTypes
    // A2 walk J7: with Form off (the default), its block is never offered.
    const ours = withoutOwnerBlocks(INSTALLED_BLOCK_TYPES)
    const offered = async () => withoutOwnerBlocks((await owner.query(menu, {}))!)
    const moduleFree = ours.filter((type) => !readBlockDefinition(type).requiresModule)
    expect(await owner.query(menu, {})).toEqual(pageCreatorBlockTypes([], {}))
    expect(await offered()).toEqual(moduleFree)
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, {
        configurationVersion: state.configurationVersion + 1,
        enabledModules: ["ai", "email", "inbox", "form"].map((moduleId) => ({ moduleId, configVersion: 1 })),
      })
    })
    expect(await offered()).toEqual(ours)
    const archived = INSTALLED_BLOCK_TYPES[0]!
    archiveBlockTypes(archived)
    expect(await owner.query(menu, {})).not.toContain(archived)
    expect(await offered()).toEqual(ours.filter((type) => type !== archived))
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, {
        configurationVersion: state.configurationVersion + 1,
        enabledModules: [],
      })
    })
    expect(await owner.query(menu, {})).toBeNull()
    await expect(t.query(menu, {})).rejects.toThrow("UNAUTHENTICATED")
    await expect(identity(t, "editor-1").query(menu, {})).rejects.toThrow("CMS_OWNER_REQUIRED")
  })
})

describe("typed agent model overrides", () => {
  afterEach(() => vi.useRealTimers())

  test("writes require settings:update and round-trip a valid atomic override", async () => {
    pinClockBeforePriceEnd()
    const t = convexTest(schema, modules)
    await seed(t)
    vi.stubEnv("OPENAI_API_KEY", "fake-agent-key")
    await seedConnectedOpenAiCatalog(t)
    await expect(
      t.mutation(api.cms.agents.updateAgent, {
        agent: "translation",
        modelOverrides: translationOverride,
      })
    ).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(
      identity(t, "editor-1").mutation(api.cms.agents.updateAgent, {
        agent: "translation",
        modelOverrides: translationOverride,
      })
    ).rejects.toThrow(/CMS_OWNER_REQUIRED/)

    await identity(t, "admin-1").mutation(api.cms.agents.updateAgent, {
      agent: "translation",
      modelOverrides: translationOverride,
      userPromptTemplate: "Translate faithfully:\n{text}",
    })
    const agents = await identity(t, "admin-1").query(
      api.cms.agents.listAgents,
      {}
    )
    const translation = agents.find((agent) => agent.id === "translation")!
    expect(translation.modelOverrides).toEqual(translationOverride)
    expect(translation.profiles).toEqual([
      "mechanical-translation",
      "brand-translation",
    ])
    expect(translation.userPromptTemplate).toBe("Translate faithfully:\n{text}")
  })

  test("rejects an invalid multi-profile override without partial writes", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    vi.stubEnv("OPENAI_API_KEY", "fake-agent-key")
    await seedConnectedOpenAiCatalog(t)
    await expect(
      identity(t, "admin-1").mutation(api.cms.agents.updateAgent, {
        agent: "translation",
        userPromptTemplate: "Must not persist: {text}",
        modelOverrides: {
          openai: {
            mode: "catalog",
            provider: "openai",
            model: "gpt-5.6-luna",
            reasoning: { kind: "effort", effort: "minimal" },
          },
        },
      })
    ).rejects.toThrow(/INVALID_AI_SELECTION/)
    expect(
      await t.run((ctx) => ctx.db.query("agentConfigs").first())
    ).toBeNull()
  })

  test("refuses a direct model id outside the committed lists at save", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    vi.stubEnv("OPENAI_API_KEY", "fake-agent-key")
    await seedConnectedOpenAiCatalog(t)
    for (const [provider, model] of [["anthropic", "claude-opus-9-9"], ["openai", "gpt-9-sol"]] as const) {
      await expect(
        identity(t, "admin-1").mutation(api.cms.agents.updateAgent, {
          agent: "content",
          modelOverrides: {
            [provider]: { mode: "catalog", provider, model, reasoning: { kind: "effort", effort: "high" } },
          },
        })
      ).rejects.toThrow(/INVALID_AI_SELECTION: The override does not support/)
    }
    expect(await t.run((ctx) => ctx.db.query("agentConfigs").first())).toBeNull()
  })

  test("rejects a user template that drops a required placeholder", async () => {
    const t = convexTest(schema, modules)
    await seed(t)
    // `renderTemplate` leaves unknown tokens intact, so a translation template
    // without {text} hands the model no input at all — and nothing downstream
    // errors. The write is the only place this can be caught.
    await expect(
      identity(t, "admin-1").mutation(api.cms.agents.updateAgent, {
        agent: "translation",
        userPromptTemplate: "Translate this nicely.",
      })
    ).rejects.toThrow(/INVALID_AGENT_TEMPLATE[\s\S]*\{text\}/)
    expect(
      await t.run((ctx) => ctx.db.query("agentConfigs").first())
    ).toBeNull()

    // A blank template refuses before writing anything.
    await expect(identity(t, "admin-1").mutation(api.cms.agents.updateAgent, {
      agent: "translation",
      userPromptTemplate: "",
    })).rejects.toThrow("INVALID_AGENT_TEMPLATE")
    const row = await t.run((ctx) => ctx.db.query("agentConfigs").first())
    expect(row?.userPromptTemplate).toBeUndefined()
  })

  test("clears typed overrides with an empty map while preserving the template", async () => {
    pinClockBeforePriceEnd()
    const t = convexTest(schema, modules)
    await seed(t)
    vi.stubEnv("OPENAI_API_KEY", "fake-agent-key")
    await seedConnectedOpenAiCatalog(t)
    const admin = identity(t, "admin-1")
    await admin.mutation(api.cms.agents.updateAgent, {
      agent: "translation",
      modelOverrides: translationOverride,
      userPromptTemplate: "Keep me: {text}",
    })
    await admin.mutation(api.cms.agents.updateAgent, {
      agent: "translation",
      modelOverrides: {},
    })
    const row = await t.run((ctx) => ctx.db.query("agentConfigs").first())
    expect(row?.modelOverrides).toBeUndefined()
    expect(row?.userPromptTemplate).toBe("Keep me: {text}")
  })
})
