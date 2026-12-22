import { nextUpdatedAt } from "../lib/versions"
import { hasAiValue, readAiValue } from "../../lib/ai/saved-values"
import { ConvexError, v } from "convex/values"
import { recordPublicChange } from "../lib/language/freshness"
import { env, mutation, query } from "../_generated/server"
import { requireOwnerAndOptionalModule, resolveOptionalModuleGuardState, readModuleState } from "../lib/modules/state"
import { requireOperationAccess } from "../lib/access/policy"
import {
  composeRuntimeAssistant,
  resolveAiSettingsStatus,
  resolveAssistantRuntimeTuple,
  runtimeProviderKey,
} from "../lib/ai"
import {
  hasLegacyModelConfigured,
  savedRuntimeSelection,
  type AiSettingsStatus,
} from "../lib/aiConfig"
import {
  assertTupleSelectable,
  catalogModelEntryValidator,
  loadProviderCatalog,
  loadCatalogModels,
  hasEligibleProviderCatalog,
  loadRuntimeCatalogEntries,
} from "../lib/aiCatalog"
import { nextCatalogRefreshAt, readSyncState } from "../lib/catalogRefresh"
import { KEY_REFUSED_MESSAGE } from "./vendorModelCatalog"
import type { Doc } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"
import {
  providerModelSelectionsValidator,
  runtimeSelectedProviderValidator,
  taskDefaultsValidator,
  assistantIdValidator,
  assistantSettingsValidator,
  aiSettingsStatusValidator,
  runtimeApiProviderValidator,
  reasoningEffortValidator,
} from "../lib/aiValidators"
import {
  RUNTIME_TASK_PROFILES,
  ASSISTANT_PROFILES,
  ASSISTANT_AGENT,
  SHOWN_ASSISTANT_IDS,
  acceptsTextAndImage,
  assistantModelChoices,
  defaultTupleFor,
  BLOCK_CREATOR_PROFILES,
  taskProfileTuple,
  tupleSupportsTaskProfile,
  validateApiModelTuple,
  isApiTupleOffered,
} from "../../lib/ai/task-profiles"
import {
  catalogFromEntries,
  menuOrder,
  modelRefusal,
  newerModelFor,
  type ModelCatalog,
} from "../../lib/ai/model-catalog"
import {
  API_PROVIDERS,
  type ApiModelTuple,
  type TaskProfile,
} from "../../lib/ai/execution-contract"
import { getSingleSettings } from "./settings"

/** The time a Settings read checks retirement and price end dates against.
 * The screen passes none; tests pass a fixed value. */
function settingsNow(now: number | undefined): number {
  return now ?? Date.now()
}

/** Compact facts only. Menus own bounded provider enumeration. */
async function loadSettingsFacts(ctx: QueryCtx, settings: Doc<"siteSettings"> | null) {
  const tuples = [
    ...Object.values(settings?.aiRuntime?.assistants ?? {}).map((entry) => entry?.tuple),
    ...Object.values(settings?.aiRuntime?.providerDefaults ?? {}),
    ...Object.values(settings?.aiRuntime?.taskDefaults ?? {}),
    ...API_PROVIDERS.flatMap((provider) => [...RUNTIME_TASK_PROFILES, ...BLOCK_CREATOR_PROFILES].map((profile) => taskProfileTuple(provider, profile))),
  ]
  for (const agent of ["content", "page-creator", "translation", "help-assistant"] as const) {
    const config = await ctx.db.query("agentConfigs").withIndex("by_agent", (q) => q.eq("agent", agent)).unique()
    tuples.push(...Object.values(config?.modelOverrides ?? {}))
  }
  return catalogFromEntries(await loadCatalogModels(ctx, tuples.flatMap((tuple) => tuple?.mode === "catalog" ? [{ provider: tuple.provider, model: tuple.model }] : [])))
}

async function readCatalogSync(ctx: QueryCtx) {
  const status = async (provider: (typeof API_PROVIDERS)[number]) => {
    const state = await readSyncState(ctx, provider)
    return {
      status: state?.status ?? ("never" as const),
      ready: await hasEligibleProviderCatalog(ctx, provider),
      ...(state?.lastSuccessAt === undefined ? {} : { lastSuccessAt: state.lastSuccessAt }),
      ...(state?.lastFailureAt === undefined ? {} : { lastFailureAt: state.lastFailureAt }),
      keyRefused: state?.error === KEY_REFUSED_MESSAGE,
      ...(nextCatalogRefreshAt(state) === undefined ? {} : { nextRefreshAt: nextCatalogRefreshAt(state) }),
      ...(state?.issue ? { issue: state.issue } : {}),
      ...(state?.statusCode === undefined ? {} : { statusCode: state.statusCode }),
    }
  }
  return {
    anthropic: await status("anthropic"),
    openrouter: await status("openrouter"),
    openai: await status("openai"),
  }
}

export const status = query({
  args: { now: v.optional(v.number()) },
  returns: v.union(aiSettingsStatusValidator, v.null()),
  handler: async (ctx, args): Promise<AiSettingsStatus | null> => {
    // Owner first, as every AI entry point. While the AI module is off this
    // returns null instead of throwing: Convex re-runs open subscriptions in
    // the same transition that turns AI off, before the client learns it.
    await requireOperationAccess(ctx)
    const guard = await resolveOptionalModuleGuardState(ctx, "ai")
    if (!guard.effective) return null
    const now = settingsNow(args.now)
    const { enabledModuleIds } = await readModuleState(ctx)
    const configuration = await resolveAiSettingsStatus(ctx, enabledModuleIds)
    const settings = await getSingleSettings(ctx)
    const catalog = await loadSettingsFacts(ctx, settings)
    const assistants = await Promise.all(configuration.assistants.filter((entry) => (SHOWN_ASSISTANT_IDS as readonly string[]).includes(entry.id)).map(async (assistant) => {
      const agent = ASSISTANT_AGENT[assistant.id]
      const agentConfig = await ctx.db.query("agentConfigs")
        .withIndex("by_agent", (q) => q.eq("agent", agent)).unique()
      const profile = ASSISTANT_PROFILES[assistant.id][0]
      const runtimeAssistant = composeRuntimeAssistant(
        settings?.aiRuntime,
        assistant,
        Boolean(runtimeProviderKey("openrouter")),
        hasLegacyModelConfigured(agentConfig?.model, settings?.aiDefaultModel)
      )
      const ownSelection = settings?.aiRuntime?.assistants?.[assistant.id]
      // Explicit provider-only saves require the assistant's own model, even
      // when a site, task or agent default happens to name one for that provider.
      const modelRequired = Boolean(ownSelection?.provider && !ownSelection.tuple)
      // The saved selection a run uses, found once with the run's precedence:
      // the assistant's own tuple, else (off the legacy branch) the agent
      // override, the task default or the site default.
      const persisted = ownSelection?.tuple ??
        (modelRequired || runtimeAssistant.legacy ? undefined : savedRuntimeSelection({
          provider: assistant.provider,
          profile,
          providerDefaults: settings?.aiRuntime?.providerDefaults,
          taskDefaults: settings?.aiRuntime?.taskDefaults,
          modelOverrides: agentConfig?.modelOverrides,
        })?.tuple)
      let effective: Readonly<ApiModelTuple>
      if (assistant.providerRequired || modelRequired) {
        effective = { mode: "catalog", provider: assistant.provider, model: "" }
      } else try {
        // A saved selection the catalog no longer accepts for this task
        // (removed, unknown capabilities, wrong effort) is shown as saved and
        // not offered; a run refuses it. Retired or unpriced ones pass this
        // check, show the same way, and are refused at admission.
        effective = persisted && !servesProfile(persisted, profile, catalog)
          ? persisted
          : resolveAssistantRuntimeTuple(runtimeAssistant, {
              profile,
              phase: assistant.id === "translation" ? "translation"
                : assistant.id === "help" ? "help-answer" : "content-generation",
              legacyModelId: agentConfig?.model ?? settings?.aiDefaultModel ?? undefined,
              providerDefaults: settings?.aiRuntime?.providerDefaults,
              taskDefaults: settings?.aiRuntime?.taskDefaults,
              modelOverrides: agentConfig?.modelOverrides,
              catalog,
              now,
            })
      } catch (error) {
        const capabilityRefusal = error instanceof ConvexError &&
          typeof error.data === "object" && error.data !== null &&
          "category" in error.data && (error.data.category === "UNSUPPORTED_CAPABILITY" || error.data.category === "MODEL_UNAVAILABLE")
        const persistedRefusal = error instanceof Error && !(error instanceof ConvexError) &&
          error.message === "Persisted AI model selection is incompatible with this task profile."
        if (!capabilityRefusal && !persistedRefusal) throw error
        effective = persisted ?? taskProfileTuple(assistant.provider, profile)
      }
      const choices = assistantModelChoices(ASSISTANT_PROFILES[assistant.id], catalog, now)
      for (const provider of API_PROVIDERS) if (!(await hasEligibleProviderCatalog(ctx, provider))) choices[provider] = []
      const defaults = assistantModelDefaults(choices, profile)
      const effectiveName = effective.model ? catalog.get(effective.provider, effective.model)?.name : undefined
      return {
        ...assistant,
        saved: Boolean(settings?.aiRuntime?.assistants?.[assistant.id]?.tuple || settings?.aiRuntime?.assistants?.[assistant.id]?.provider),
        usesDefault: !assistant.providerRequired && !persisted && !runtimeAssistant.legacy && !settings?.aiRuntime?.assistants?.[assistant.id]?.provider,
        modelRequired,
        effective,
        ...(effectiveName ? { effectiveName } : {}),
        choices,
        // The module-on status seam owns the model/effort check so core page
        // participants consume a reactive fact without loading AI helpers.
        ...(assistant.id === "pageCreator"
          ? { apiTupleOffered: isApiTupleOffered(effective, choices[assistant.provider]) }
          : {}),
        defaults,
      }
    }))
    return { ...configuration, assistants, catalogSync: await readCatalogSync(ctx) }
  },
})

const assistantStatusFields = aiSettingsStatusValidator.fields.assistants.element.fields

/** Whole connected provider list. Assistant capability and price restrictions
 * remain at the save/admission seams rather than hiding provider rows. */
export const providerModels = query({
  args: { provider: runtimeApiProviderValidator, now: v.optional(v.number()) },
  returns: v.array(v.object({
    model: v.string(), name: v.string(), efforts: v.array(reasoningEffortValidator),
    providerDefault: v.union(reasoningEffortValidator, v.null()),
    releasedAt: v.optional(v.number()), retiresAt: v.optional(v.number()),
    // Input plus output price per million tokens: 0 shows the Free label.
    costPerM: v.optional(v.number()),
    isNew: v.boolean(), selectable: v.boolean(), textAndImage: v.boolean(),
    assistantChoices: v.object({
      pageCreator: v.optional(assistantStatusFields.choices.fields.anthropic.element),
      writing: v.optional(assistantStatusFields.choices.fields.anthropic.element),
      translation: v.optional(assistantStatusFields.choices.fields.anthropic.element),
      help: v.optional(assistantStatusFields.choices.fields.anthropic.element),
      blockCreator: v.optional(assistantStatusFields.choices.fields.anthropic.element),
    }),
  })),
  handler: async (ctx, { provider, now: at }) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    const now = settingsNow(at)
    const eligible = await hasEligibleProviderCatalog(ctx, provider)
    const entries = await loadProviderCatalog(ctx, provider, { retained: true })
    const catalog = catalogFromEntries(entries)
    const choices = Object.fromEntries(Object.entries({ ...Object.fromEntries(SHOWN_ASSISTANT_IDS.map((id) => [id, ASSISTANT_PROFILES[id]])), blockCreator: BLOCK_CREATOR_PROFILES }).map(([id, profiles]) => [id, new Map(assistantModelChoices(profiles, catalog, now)[provider].map((choice) => [choice.model, choice]))]))
    return menuOrder(entries.filter((entry) => entry.listed === "live")).map((entry) => ({
      assistantChoices: Object.fromEntries(Object.entries(choices).flatMap(([id, models]) => eligible && models.has(entry.model) ? [[id, models.get(entry.model)!]] : [])),
      model: entry.model, name: entry.name,
      efforts: entry.capability?.reasoning.kind === "effort" ? [...entry.capability.reasoning.supportedEfforts] : [],
      providerDefault: entry.defaultEffort,
      ...(entry.releasedAt === undefined ? {} : { releasedAt: entry.releasedAt }),
      ...(entry.retiresAt === undefined ? {} : { retiresAt: entry.retiresAt }),
      ...(entry.price ? { costPerM: entry.price.inputPerM + entry.price.outputPerM } : {}),
      isNew: entry.releasedAt !== undefined && entry.releasedAt <= now && now - entry.releasedAt < 14 * 24 * 60 * 60 * 1000,
      selectable: eligible && modelRefusal(entry, now) === null,
      textAndImage: acceptsTextAndImage(entry),
    }))
  },
})

/** Whether a saved tuple is a valid catalog tuple that serves `profile`. */
function servesProfile(
  tuple: Readonly<ApiModelTuple>,
  profile: TaskProfile,
  catalog: ModelCatalog
): boolean {
  try {
    return tupleSupportsTaskProfile(validateApiModelTuple(tuple, catalog), profile, catalog)
  } catch {
    return false
  }
}

/** Per-provider default tuple: the one rule shared with every run. */
function assistantModelDefaults(
  choices: AiSettingsStatus["assistants"][number]["choices"],
  profile: TaskProfile
): AiSettingsStatus["assistants"][number]["defaults"] {
  return {
    anthropic: defaultTupleFor("anthropic", profile, choices.anthropic.filter((choice) => choice.model === taskProfileTuple("anthropic", profile).model)),
    openrouter: defaultTupleFor("openrouter", profile, choices.openrouter.filter((choice) => choice.model === taskProfileTuple("openrouter", profile).model)),
    openai: defaultTupleFor("openai", profile, choices.openai.filter((choice) => choice.model === taskProfileTuple("openai", profile).model)),
  }
}


/** The local-only Block creator's saved model and instructions, with what it may offer.
 *  Owner-only. It returns no key, no connection state and no readiness. */
export const blockCreator = query({
  args: { now: v.optional(v.number()), runtime: v.optional(v.boolean()) },
  returns: assistantSettingsValidator.extend({
    saved: v.optional(v.boolean()),
    choices: assistantStatusFields.choices,
    defaults: assistantStatusFields.defaults,
    /** Entries for the saved tuple and each provider's committed defaults:
     *  the local run checks its tuple against these (lane picks the provider). */
    catalog: v.array(catalogModelEntryValidator),
    /** For the saved tuple and each provider's default: its newer catalog model.
     *  The card shows the one for the tuple it shows. */
    newerModels: v.array(v.object({
      for: v.object({ provider: v.string(), model: v.string() }),
      provider: v.string(),
      model: v.string(),
      name: v.string(),
    })),
  }),
  handler: async (ctx, args) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    const settings = await getSingleSettings(ctx)
    const now = settingsNow(args.now)
    const modelCatalog = await loadSettingsFacts(ctx, settings)
    const choices = assistantModelChoices(BLOCK_CREATOR_PROFILES, modelCatalog, now)
    for (const provider of API_PROVIDERS) if (!(await hasEligibleProviderCatalog(ctx, provider))) choices[provider] = []
    const saved = settings?.aiRuntime?.assistants?.blockCreator
    const defaults = assistantModelDefaults(choices, BLOCK_CREATOR_PROFILES[0])
    const newerModels: Array<{
      for: { provider: string; model: string }
      provider: string
      model: string
      name: string
    }> = []
    for (const tuple of [saved?.tuple, ...API_PROVIDERS.map((provider) => defaults[provider])]) {
      if (tuple?.mode !== "catalog") continue
      if (newerModels.some((entry) => entry.for.provider === tuple.provider && entry.for.model === tuple.model)) continue
      const entry = modelCatalog.get(tuple.provider, tuple.model)
      const newer = entry && newerModelFor(entry, modelCatalog, now)
      if (newer) newerModels.push({ for: { provider: tuple.provider, model: tuple.model }, provider: newer.provider, model: newer.model, name: newer.name })
    }
    return {
      saved: Boolean(saved?.tuple || saved?.provider),
      ...(saved?.provider ? { provider: saved.provider } : {}),
      ...(saved?.tuple ? { tuple: saved.tuple } : {}),
      ...(saved?.instructions !== undefined ? { instructions: saved.instructions } : {}),
      choices,
      defaults,
      catalog: args.runtime ? await loadRuntimeCatalogEntries(ctx, {
        providers: API_PROVIDERS,
        profiles: BLOCK_CREATOR_PROFILES,
        tuples: [saved?.tuple],
        now,
      }) : await loadCatalogModels(ctx, [saved?.tuple, ...API_PROVIDERS.flatMap((provider) => BLOCK_CREATOR_PROFILES.map((profile) => taskProfileTuple(provider, profile)))].flatMap((tuple) => tuple?.mode === "catalog" ? [{ provider: tuple.provider, model: tuple.model }] : [])),
      newerModels,
    }
  },
})

export const setAssistant = mutation({
  args: { id: assistantIdValidator, ...assistantSettingsValidator.fields },
  returns: v.null(),
  handler: async (ctx, { id, tuple, provider, instructions }) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    await saveAssistantSettings(ctx, id, ASSISTANT_PROFILES[id], { tuple, provider, instructions })
    await recordPublicChange(ctx, { scopes: [] })
    return null
  },
})

/**
 * Owner-only: marks Writing or Translation as run on the owner's local tool, or
 * clears the mark. While marked, Convex refuses every API-key run of that
 * assistant (`AI_ASSISTANT_RUNS_ON_LOCAL_TOOL`). The saved model and
 * Instructions stay untouched.
 */
export const setAssistantLocalTool = mutation({
  args: {
    assistant: v.union(v.literal("pageCreator"), v.literal("writing"), v.literal("translation")),
    on: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { assistant, on }) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    const settings = await getSingleSettings(ctx)
    if (!settings) throw new ConvexError("AI_SETTINGS_NOT_INITIALIZED")
    const current = settings.aiRuntime?.assistants?.[assistant]
    await ctx.db.patch("siteSettings", settings._id, {
      aiRuntime: {
        ...settings.aiRuntime,
        assistants: {
          ...settings.aiRuntime?.assistants,
          [assistant]: {
            ...(current?.tuple ? { tuple: current.tuple } : {}),
            ...(current?.provider ? { provider: current.provider } : {}),
            ...(current?.instructions !== undefined
              ? { instructions: current.instructions }
              : {}),
            ...(on ? { localTool: true as const } : {}),
          },
        },
      },
      updatedAt: nextUpdatedAt(settings.updatedAt, Date.now()),
    })
    await recordPublicChange(ctx, { scopes: [] })
    return null
  },
})

/** Owner-only save for the Block creator; the other assistants' entries stay untouched. */
export const setBlockCreator = mutation({
  args: { ...assistantSettingsValidator.fields },
  returns: v.null(),
  handler: async (ctx, { tuple, provider, instructions }) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    await saveAssistantSettings(ctx, "blockCreator", BLOCK_CREATOR_PROFILES, { tuple, provider, instructions })
    await recordPublicChange(ctx, { scopes: [] })
    return null
  },
})

/** Validates an explicit model change; other saves keep the owner's model. */
async function saveAssistantSettings(
  ctx: MutationCtx,
  key: keyof NonNullable<NonNullable<Doc<"siteSettings">["aiRuntime"]>["assistants"]>,
  profiles: readonly TaskProfile[],
  { tuple, provider, instructions }: { tuple?: Readonly<ApiModelTuple>; provider?: (typeof API_PROVIDERS)[number]; instructions?: string }
): Promise<void> {
  if (instructions !== undefined && instructions.length > 4_000) {
    throw new ConvexError("AI_ASSISTANT_INSTRUCTIONS_TOO_LONG")
  }
  if (tuple) {
    try {
      await validateTupleForActiveCatalog(ctx, tuple, profiles)
    } catch {
      throw new ConvexError("INVALID_AI_ASSISTANT_SELECTION")
    }
  }
  const settings = await getSingleSettings(ctx)
  if (!settings) throw new ConvexError("AI_SETTINGS_NOT_INITIALIZED")
  const previous = settings.aiRuntime?.assistants?.[key]
  const savedInstructions = readAiValue(instructions, previous?.instructions)
  if (tuple && provider && tuple.provider !== provider) throw new ConvexError("INVALID_AI_ASSISTANT_SELECTION")
  const savedTuple = tuple ?? (provider && provider !== (previous?.provider ?? previous?.tuple?.provider) ? undefined : previous?.tuple)
  const savedProvider = provider ?? (tuple ? undefined : previous?.provider)
  await ctx.db.patch("siteSettings", settings._id, {
    aiRuntime: {
      ...settings.aiRuntime,
      assistants: {
        ...settings.aiRuntime?.assistants,
        // A model or Instructions save keeps the owner's local tool marker.
        [key]: {
          ...(savedTuple ? { tuple: savedTuple } : {}),
          ...(savedProvider ? { provider: savedProvider } : {}),
          ...(hasAiValue(savedInstructions) ? { instructions: savedInstructions } : {}),
          ...(settings.aiRuntime?.assistants?.[key as "writing"]?.localTool === true
            ? { localTool: true as const }
            : {}),
        },
      },
    },
    updatedAt: nextUpdatedAt(settings.updatedAt, Date.now()),
  })
}

async function validateTupleForActiveCatalog(
  ctx: MutationCtx,
  tuple: Readonly<ApiModelTuple>,
  profiles: readonly TaskProfile[]
): Promise<void> {
  await assertTupleSelectable(ctx, tuple, profiles, Date.now())
}

export const setProductionAiConfiguration = mutation({
  args: {
    selectedProvider: runtimeSelectedProviderValidator,
    providerDefaults: providerModelSelectionsValidator,
    taskDefaults: v.optional(taskDefaultsValidator),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { selectedProvider, providerDefaults, taskDefaults }
  ) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    await requireOperationAccess(ctx)
    const existing = await getSingleSettings(ctx)
    if (!existing) {
      throw new ConvexError("Site settings not initialized yet.")
    }

    const available =
      selectedProvider === "off" ||
      (selectedProvider === "openrouter" &&
        Boolean(env.OPENROUTER_API_KEY?.trim())) ||
      (selectedProvider === "anthropic" &&
        Boolean(env.ANTHROPIC_API_KEY?.trim())) ||
      (selectedProvider === "openai" && Boolean(env.OPENAI_API_KEY?.trim()))
    const unchanged = existing.aiRuntime?.selectedProvider === selectedProvider
    if (!available && !unchanged) {
      throw new ConvexError(
        "PROVIDER_UNAVAILABLE: Configure the selected Production AI provider before activating it."
      )
    }

    await Promise.all(
      Object.entries(providerDefaults).map(async ([provider, tuple]) => {
        if (!tuple) return
        if (tuple.provider !== provider) {
          throw new ConvexError(
            "INVALID_AI_SELECTION: Provider tuple mismatch."
          )
        }
        try {
          await validateTupleForActiveCatalog(ctx, tuple, RUNTIME_TASK_PROFILES)
        } catch {
          throw new ConvexError(
            "INVALID_AI_SELECTION: A site default must support every Production AI workflow."
          )
        }
      })
    )

    // Task defaults are per-profile: each tuple must belong to the selected
    // provider AND support that one profile. AI off => no task defaults can
    // stand (nothing to route). Empty/missing is fine — it means "no per-task
    // overrides" and skips validation entirely.
    const hasTaskDefaults =
      taskDefaults !== undefined &&
      Object.values(taskDefaults).some((tuple) => tuple !== undefined)
    if (hasTaskDefaults && selectedProvider === "off") {
      throw new ConvexError(
        "INVALID_AI_SELECTION: Task defaults require an active provider."
      )
    }
    if (hasTaskDefaults && taskDefaults) {
      const runtimeProfiles = new Set<string>(RUNTIME_TASK_PROFILES)
      await Promise.all(
        Object.entries(taskDefaults).map(async ([profile, tuple]) => {
          if (!tuple) return
          // The validator accepts any string key (v.record's identifier-export
          // limitation forces us wide); reject unknown profiles here.
          if (!runtimeProfiles.has(profile)) {
            throw new ConvexError(
              "INVALID_AI_SELECTION: Unknown task profile in task defaults."
            )
          }
          if (tuple.provider !== selectedProvider) {
            throw new ConvexError(
              "INVALID_AI_SELECTION: A task default must use the selected provider."
            )
          }
          try {
            await validateTupleForActiveCatalog(ctx, tuple, [
              profile as TaskProfile,
            ])
          } catch {
            throw new ConvexError(
              "INVALID_AI_SELECTION: A task default must support its own workflow."
            )
          }
        })
      )
    }

    const nextTaskDefaults = hasTaskDefaults ? taskDefaults : undefined
    const configurationUnchanged =
      unchanged &&
      JSON.stringify(existing.aiRuntime?.providerDefaults ?? {}) ===
        JSON.stringify(providerDefaults) &&
      JSON.stringify(existing.aiRuntime?.taskDefaults ?? {}) ===
        JSON.stringify(nextTaskDefaults ?? {})
    if (!configurationUnchanged) {
      await ctx.db.patch("siteSettings", existing._id, {
        aiRuntime: {
          ...(existing.aiRuntime?.assistants ? { assistants: existing.aiRuntime.assistants } : {}),
          selectedProvider,
          providerDefaults,
          ...(nextTaskDefaults ? { taskDefaults: nextTaskDefaults } : {}),
        },
        updatedAt: nextUpdatedAt(existing.updatedAt, Date.now()),
      })
      // F09 invariant 6: every siteSettings write, public or not.
      await recordPublicChange(ctx, { scopes: [] })
    }
    return null
  },
})
