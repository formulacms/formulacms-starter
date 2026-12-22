/// <reference types="vite/client" />
import { describe, expect, test, vi } from "vitest"
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { api } from "./_generated/api"
import schema from "./schema"
import { seedAiDefaults } from "./lib/ai/seedDefaults"
import { ASSISTANT_IDS, resolveAssistantInstructions, prependAssistantInstructions } from "../lib/ai/task-profiles"
import { effectiveMonthlyCapMicros } from "../lib/ai/price-quote"

const modules = import.meta.glob("./**/*.ts")
const NO_GUESS = "If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it."

async function fixture(locale = "en", adminLocale?: string) {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsOwner", {
      key: "owner", authId: "defaults-owner", tokenIdentifier: "defaults-owner", establishedAt: 1, updatedAt: 1,
    })
    await ctx.db.insert("siteSettings", {
      siteName: "Owner site", siteUrl: "https://example.test", defaultLocale: locale, enabledLocales: [locale], updatedAt: 1,
    })
    if (adminLocale !== undefined) await ctx.db.insert("userPreferences", { authId: "defaults-owner", adminLocale })
  })
  const owner = t.withIdentity({ subject: "defaults-owner" })
  async function toggle(enabled: boolean) {
    const version = await t.run(async (ctx) => (await ctx.db.query("cmsModuleState").first())?.configurationVersion ?? 0)
    return owner.mutation(api.cms.modules.commit, { expectedConfigurationVersion: version, changes: [{ moduleId: "ai", enabled }] })
  }
  return { t, owner, toggle }
}

async function saved(t: Awaited<ReturnType<typeof fixture>>["t"]) {
  return t.run(async (ctx) => ({
    settings: await ctx.db.query("siteSettings").first(),
    agents: await ctx.db.query("agentConfigs").collect(),
  }))
}

describe("L3a owner AI defaults", () => {
  test("a fresh installation has no AI choice or saved defaults; switch-on fills all offers without choosing a provider", async () => {
    const { t, owner, toggle } = await fixture()
    const before = await saved(t)
    expect(before.settings?.aiRuntime).toBeUndefined()
    expect(before.settings?.aiMonthlyCapMicros).toBeUndefined()
    expect(before.agents).toEqual([])
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toBeNull()
    await toggle(true)
    const after = await saved(t)
    expect(after.settings?.aiRuntime?.selectedProvider).toBeUndefined()
    expect(after.settings?.aiRuntime?.providerDefaults).toBeUndefined()
    expect(after.settings?.aiRuntime?.taskDefaults).toBeUndefined()
    expect(after.settings?.aiProvider).toBeUndefined()
    expect(after.settings?.aiDefaultModel).toBeUndefined()
    for (const id of ASSISTANT_IDS) {
      const assistant = after.settings?.aiRuntime?.assistants?.[id]
      expect(assistant?.instructions?.length).toBeGreaterThan(0)
      expect(assistant?.tuple).toBeUndefined()
      expect(assistant?.provider).toBeUndefined()
    }
    expect(after.settings?.aiRuntime?.assistants?.blockCreator).toBeUndefined()
    expect(after.settings?.aiMonthlyCapMicros).toBe(5_000_000)
    expect(after.agents).toHaveLength(4)
    for (const agent of after.agents) {
      expect(agent.userPromptTemplate?.length).toBeGreaterThan(0)
      expect(agent.model).toBeUndefined()
      expect(agent.modelOverrides).toBeUndefined()
    }
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toMatchObject({
      writeBriefs: expect.any(Array), refinePresets: expect.any(Array), pageBriefs: expect.any(Array),
    })
    const content = after.agents.find((agent) => agent.agent === "content")!
    expect(content.writeBriefs).toHaveLength(6)
    expect(content.refinePresets).toHaveLength(6)
    expect(content.pageBriefs).toHaveLength(8)
    const listed = await owner.query(api.cms.agents.listAgents, {})
    expect(listed.find((agent) => agent.id === "content")?.userPromptTemplate).toBe(content.userPromptTemplate)
    // Idempotence means no write calls, not just an equal-looking result.
    await t.run(async (ctx) => {
      const patch = vi.spyOn(ctx.db, "patch")
      const insert = vi.spyOn(ctx.db, "insert")
      await seedAiDefaults(ctx, "fr")
      expect(patch).not.toHaveBeenCalled()
      expect(insert).not.toHaveBeenCalled()
      patch.mockRestore()
      insert.mockRestore()
    })
    expect(await saved(t)).toEqual(after)
  })

  test.each([
    { site: "en", admin: "fr", french: true },
    { site: "fr", admin: "en", french: false },
    { site: "fr", admin: undefined, french: true },
    { site: "fr", admin: "de", french: false },
  ])("switching admin $admin (site $site) seeds the right language", async ({ site, admin, french }) => {
    const { t, toggle } = await fixture(site, admin)
    await toggle(true)
    const { settings, agents } = await saved(t)
    for (const id of ["pageCreator", "writing"] as const) {
      const text = settings?.aiRuntime?.assistants?.[id]?.instructions
      expect(text).toContain(french ? "N’inventez jamais de prix, de dates, de personnes, de citations ni de faits." : "Never invent prices, dates, people, quotes or facts.")
      expect(text).toContain(french ? "omettez-le du texte plutôt que de le deviner ; n’écrivez jamais de texte de remplacement ni de jeton à sa place." : NO_GUESS)
      expect(text?.length).toBeLessThanOrEqual(4_000)
    }
    const content = agents.find((agent) => agent.agent === "content")!
    expect(content.userPromptTemplate).toBe(french ? "Brief : {brief}" : "Brief: {brief}")
    expect(content.refinePresets?.[0]?.label).toBe(french ? "Raccourcir" : "Tighten")
  })

  test("off/on preserves emptied and custom settings, sibling routing and partially configured rows", async () => {
    const { t, owner, toggle } = await fixture()
    const tuple = { mode: "catalog", provider: "openai", model: "owner-model", reasoning: { kind: "effort", effort: "high" } } as const
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        aiMonthlyCapMicros: 0,
        aiRuntime: { selectedProvider: "openai", assistants: { writing: { tuple, instructions: "Custom \n\n<p>{text}</p> [link](https://example.test)" }, translation: { instructions: "" } } },
      })
      await ctx.db.insert("agentConfigs", { agent: "translation", model: "owner-model", modelOverrides: { openai: tuple }, updatedAt: 1 })
      await ctx.db.insert("agentConfigs", { agent: "content", userPromptTemplate: "", writeBriefs: [], refinePresets: [], pageBriefs: [], updatedAt: 1 })
    })
    await toggle(true)
    let data = await saved(t)
    expect(data.agents.find((row) => row.agent === "translation")).toMatchObject({ model: "owner-model", modelOverrides: { openai: tuple }, userPromptTemplate: "{text}" })
    expect(data.settings?.aiRuntime?.selectedProvider).toBe("openai")
    expect(data.settings?.aiRuntime?.assistants?.writing?.tuple).toEqual(tuple)
    expect(data.settings?.aiRuntime?.assistants?.writing?.instructions).toBe("Custom \n\n<p>{text}</p> [link](https://example.test)")
    await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", instructions: "" })
    await owner.mutation(api.cms.agents.updateAgent, { agent: "content", writeBriefs: [], refinePresets: [] })
    data = await saved(t)
    await toggle(false)
    await toggle(true)
    expect(await saved(t)).toEqual(data)
    expect(await owner.query(api.cms.agents.getContentPresets, {})).toEqual({ writeBriefs: [], refinePresets: [], pageBriefs: [] })
    const content = (await owner.query(api.cms.agents.listAgents, {})).find((row) => row.id === "content")!
    expect(content.userPromptTemplate).toBe("")
    for (const id of ["pageCreator", "translation"] as const) {
      const instructions = resolveAssistantInstructions(id, data.settings?.aiRuntime?.assistants?.[id]?.instructions)
      expect(instructions).toBe("")
      expect(prependAssistantInstructions(instructions, "fixed contract")).toBe("fixed contract")
    }
    expect(effectiveMonthlyCapMicros(data.settings?.aiMonthlyCapMicros, true)).toBe(0)
  })

  test.each(["", " \n\t "])("blank template %j refuses and leaves the entire saved row unchanged", async (blank) => {
    const { t, owner, toggle } = await fixture()
    await toggle(true)
    await owner.mutation(api.cms.agents.updateAgent, { agent: "content", userPromptTemplate: "Owner brief: {brief}" })
    const before = await saved(t)
    await expect(owner.mutation(api.cms.agents.updateAgent, { agent: "content", userPromptTemplate: blank, writeBriefs: [] })).rejects.toThrow("INVALID_AGENT_TEMPLATE")
    expect(await saved(t)).toEqual(before)
  })

  test("without a settings row, switch-on refuses before any settings, agent or module write", async () => {
    const { t, toggle } = await fixture()
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("siteSettings").first())!
      await ctx.db.delete("siteSettings", row._id)
    })
    await expect(toggle(true)).rejects.toThrow("AI_SETTINGS_NOT_INITIALIZED")
    expect(await saved(t)).toEqual({ settings: null, agents: [] })
    expect(await t.run((ctx) => ctx.db.query("cmsModuleState").first())).toBeNull()
  })
})
