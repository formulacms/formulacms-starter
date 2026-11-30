import { runIdValidator, runResultValidator } from "@convex-dev/action-retrier"
import { v } from "convex/values"
import { internal } from "../_generated/api"
import { internalAction, internalMutation, type MutationCtx } from "../_generated/server"
import { OPENROUTER_CATALOG_MAX_MODELS } from "../../lib/ai/openrouter-catalog"
import { currentCatalogAttempt, markCatalogFailure, markCatalogSuccess, readSyncState, startCatalogRefresh } from "../lib/catalogRefresh"
import { reasoningEffortValidator } from "../lib/aiValidators"

const inputModalityValidator = v.union(
  v.literal("text"),
  v.literal("image"),
  v.literal("file"),
  v.literal("audio"),
  v.literal("video")
)

export const catalogModelValidator = v.object({
  modelId: v.string(),
  name: v.string(),
  inputModalities: v.array(inputModalityValidator),
  structuredOutput: v.boolean(),
  reasoningEfforts: v.array(reasoningEffortValidator),
  inputPerM: v.optional(v.number()),
  outputPerM: v.optional(v.number()),
  ceilingInputPerM: v.optional(v.number()),
  ceilingOutputPerM: v.optional(v.number()),
  releasedAt: v.optional(v.number()),
  expiresAt: v.optional(v.number()),
  vendorEfforts: v.optional(v.array(reasoningEffortValidator)),
  defaultEffort: v.optional(reasoningEffortValidator),
  reasoningMandatory: v.optional(v.boolean()),
  hasReasoning: v.optional(v.boolean()),
  contextLength: v.optional(v.number()),
  maxOutputTokens: v.optional(v.number()),
  textOutput: v.optional(v.boolean()),
  aliasOrBatch: v.optional(v.boolean()),
})

/** The same keyed lease and action as direct-provider refreshes. */
export async function startOpenRouterRefresh(ctx: MutationCtx, force = false): Promise<null> {
  await startCatalogRefresh(ctx, "openrouter", async (attemptAt) =>
    String(await ctx.scheduler.runAfter(0, internal.cms.vendorModelCatalog.fetchAndPublish, {
      provider: "openrouter", attemptAt,
    })), { force })
  return null
}

export const enqueueWeeklyRefresh = internalMutation({
  args: {}, returns: v.null(),
  handler: async (): Promise<null> => null,
})

/** Compatibility no-op: initial lists require an explicit connection check. */
export const ensureFirstRefresh = internalMutation({
  args: {}, returns: v.null(),
  handler: async (): Promise<null> => null,
})

/** Compatibility no-op for previously queued automatic fetches. */
export const fetchAndPublish = internalAction({
  args: {}, returns: v.number(),
  handler: async (): Promise<number> => 0,
})

const MODEL_FIELDS = Object.keys(catalogModelValidator.fields) as Array<
  keyof typeof catalogModelValidator.fields
>

/** Whether a stored row already holds every field of the incoming row. */
function sameModel(
  current: Record<string, unknown>,
  next: Record<string, unknown>
): boolean {
  return MODEL_FIELDS.every(
    (field) => JSON.stringify(current[field]) === JSON.stringify(next[field])
  )
}

/** Replace the active snapshot in one bounded, atomic transaction. */
export const publishCatalog = internalMutation({
  args: {
    models: v.array(catalogModelValidator),
    syncedAt: v.number(),
    keyFingerprint: v.string(),
    attemptAt: v.number(),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { models, syncedAt, keyFingerprint, attemptAt }) => {
    const state = await currentCatalogAttempt(ctx, "openrouter", attemptAt, keyFingerprint)
    if (!state) return null
    if (models.length > OPENROUTER_CATALOG_MAX_MODELS) {
      throw new Error("Refusing to publish an invalid OpenRouter catalog size.")
    }
    const current = await ctx.db
      .query("openRouterCatalogModels")
      .take(OPENROUTER_CATALOG_MAX_MODELS + 1)
    if (current.length > OPENROUTER_CATALOG_MAX_MODELS) {
      throw new Error("Stored OpenRouter catalog exceeds its safety bound.")
    }
    const desired = new Map(models.map((model) => [model.modelId, model]))

    await Promise.all(
      current.map((row) => {
        const next = desired.get(row.modelId)
        if (!next) {
          return ctx.db.delete("openRouterCatalogModels", row._id)
        }
        desired.delete(row.modelId)
        if (!sameModel(row, next)) {
          return ctx.db.replace("openRouterCatalogModels", row._id, {
            ...next,
            syncedAt,
          })
        }
        return undefined
      })
    )
    await Promise.all(
      Array.from(desired.values()).map((model) =>
        ctx.db.insert("openRouterCatalogModels", {
          ...model,
          syncedAt,
        })
      )
    )

    await markCatalogSuccess(ctx, state, keyFingerprint, models.length, syncedAt)
    return models.length
  },
})

/** Exactly-once completion callback for exhausted retries or cancellation. */
export const recordRefreshResult = internalMutation({
  args: { runId: runIdValidator, result: runResultValidator },
  returns: v.null(),
  handler: async (ctx, { runId, result }) => {
    const state = await readSyncState(ctx, "openrouter")
    if (!state || state.status !== "running" || state.runId !== runId) return null
    if (result.type === "success") return null

    await markCatalogFailure(ctx, state, { state: "unreachable", issue: "service-error" })
    return null
  },
})
