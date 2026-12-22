import { ConvexError } from "convex/values"
import type { MutationCtx } from "../../_generated/server"
import type { Doc } from "../../_generated/dataModel"
import { aiDefaultOffers } from "../../../lib/ai/default-offers"
import { ASSISTANT_IDS } from "../../../lib/ai/task-profiles"
import { hasAiValue } from "../../../lib/ai/saved-values"
import { getActor } from "../access/actor"
import { nextUpdatedAt } from "../versions"
import type { AgentId } from "../agents/registry"

/** Called only by an authorized AI switch-on, inside its mutation transaction.
 * Never overwrite a saved value, including deliberate empty strings/lists/zero.
 * No provider, model or effort is offered or written here. */
export async function seedAiDefaults(
  ctx: MutationCtx,
  adminLocale?: string
): Promise<void> {
  const settings = await ctx.db.query("siteSettings").first()
  // Bootstrap owns required site identity/language fields. Refuse atomically
  // instead of inventing them when the installation has not been initialized.
  if (!settings) throw new ConvexError("AI_SETTINGS_NOT_INITIALIZED")
  if (adminLocale === undefined) {
    const actor = await getActor(ctx)
    const preferences = actor
      ? await ctx.db.query("userPreferences")
        .withIndex("by_authId", (q) => q.eq("authId", actor.userId)).unique()
      : null
    adminLocale = preferences?.adminLocale ?? settings.defaultLocale
  }
  const offers = aiDefaultOffers(adminLocale)
  const assistants = { ...settings.aiRuntime?.assistants }
  let instructionsChanged = false
  for (const id of ASSISTANT_IDS) {
    if (!hasAiValue(assistants[id]?.instructions)) {
      assistants[id] = { ...assistants[id], instructions: offers.instructions[id] }
      instructionsChanged = true
    }
  }
  const settingsPatch: Partial<Doc<"siteSettings">> = {}
  if (instructionsChanged) {
    settingsPatch.aiRuntime = { ...settings.aiRuntime, assistants }
  }
  if (!hasAiValue(settings.aiMonthlyCapMicros)) {
    settingsPatch.aiMonthlyCapMicros = offers.monthlyCapMicros
  }
  if (Object.keys(settingsPatch).length > 0) {
    await ctx.db.patch("siteSettings", settings._id, {
      ...settingsPatch,
      updatedAt: nextUpdatedAt(settings.updatedAt, Date.now()),
    })
  }
  for (const agent of Object.keys(offers.agents) as AgentId[]) {
    const existing = await ctx.db.query("agentConfigs")
      .withIndex("by_agent", (q) => q.eq("agent", agent)).unique()
    const patch: Partial<Doc<"agentConfigs">> = {}
    const offer = offers.agents[agent]
    for (const key of ["userPromptTemplate", "writeBriefs", "refinePresets", "pageBriefs"] as const) {
      // Handle string and list fields separately so assignments stay typed.
      if (key === "userPromptTemplate") {
        if (!hasAiValue(existing?.[key])) patch[key] = offer[key]
      } else if (!hasAiValue(existing?.[key]) && hasAiValue(offer[key])) {
        patch[key] = offer[key]
      }
    }
    if (Object.keys(patch).length === 0) continue
    if (existing) {
      await ctx.db.patch("agentConfigs", existing._id, { ...patch, updatedAt: Date.now() })
    } else {
      await ctx.db.insert("agentConfigs", {
        agent,
        userPromptTemplate: offer.userPromptTemplate,
        ...patch,
        updatedAt: Date.now(),
      })
    }
  }
}
