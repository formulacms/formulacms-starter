import { providerFetch } from "../../lib/ai/provider-fetch"
// Keyed provider model lists. Each refresh makes one free connection check,
// fetches once, and publishes under the existing fingerprint-fenced lease.
// Manual failures are visible immediately; only successful publishes cool down.
import { runIdValidator, runResultValidator } from "@convex-dev/action-retrier"
import { v } from "convex/values"
import { internal } from "../_generated/api"
import type { Doc } from "../_generated/dataModel"
import {
  internalAction,
  internalMutation,
  mutation,
  type ActionCtx,
  type MutationCtx,
} from "../_generated/server"
import {
  VENDOR_CATALOG_MAX_MODELS,
  anthropicNextPage,
  parseAnthropicModels,
  parseOpenAiModels,
  type VendorModel,
} from "../../lib/ai/model-catalog"
import { providerBaseUrl } from "../../lib/ai/provider-url"
import { providerFailure, responseFailure, ProviderRequestError, type ProviderFailure } from "../../lib/ai/provider-errors"
import { runtimeProviderKey, providerUrlOverride, readProviderHealth } from "../lib/providerConnection"
import { performProviderCheck } from "./aiConnections"
import { runtimeApiProviderValidator, providerIssueValidator } from "../lib/aiValidators"
import { parseOpenRouterRows } from "../../lib/ai/openrouter-catalog"
import { reasoningEffortValidator } from "../lib/aiValidators"
import {
  KEY_REFUSED_MESSAGE,
  CATALOG_REFRESH_LEASE_MS, isCurrentAttempt,
  readSyncState,
  startCatalogRefresh,
  currentCatalogAttempt, markCatalogSuccess, markCatalogFailure,
  type RefreshOutcome,
} from "../lib/catalogRefresh"
import { requireOwnerAndOptionalModule } from "../lib/modules/state"
import { hashOwnerClaim } from "../lib/ownerClaim"

const FETCH_TIMEOUT_MS = 15_000
const ANTHROPIC_MAX_PAGES = 3
const TOMBSTONE_MS = 180 * 24 * 60 * 60 * 1_000
/** Sent on the models call only; Messages calls are untouched. */
const ANTHROPIC_MODELS_VERSION = "2026-10-21"

export { KEY_REFUSED_MESSAGE }

const directProviderValidator = v.union(
  v.literal("anthropic"),
  v.literal("openai")
)
type DirectProvider = "anthropic" | "openai"
const DIRECT_PROVIDERS: readonly DirectProvider[] = ["anthropic", "openai"]

async function startVendorRefresh(ctx: MutationCtx, provider: DirectProvider): Promise<null> {
  await startCatalogRefresh(ctx, provider, async (attemptAt) =>
    String(await ctx.scheduler.runAfter(0, internal.cms.vendorModelCatalog.fetchAndPublish, { provider, attemptAt })))
  return null
}

/** Legacy trigger values remain readable; only an owner request may refresh. */
type RefreshTrigger = "hourly" | "daily" | "owner"
const refreshTriggerValidator = v.union(
  v.literal("hourly"),
  v.literal("daily"),
  v.literal("owner")
)

/**
 * Background entry points are inert, including on a new or changed key.
 */
export function refreshDue(
  _state: Doc<"openRouterCatalogSync"> | null,
  _keyFingerprint: string,
  trigger: RefreshTrigger
): boolean {
  return trigger === "owner"
}

/**
 * Starts the due refreshes in one transaction: it reads the current state,
 * applies `refreshDue`, takes the lock and enqueues the run. The calling
 * action supplies only which keys are set and their fingerprints.
 */
export const startVendorRefreshes = internalMutation({
  args: {
    trigger: refreshTriggerValidator,
    keys: v.array(
      v.object({ provider: directProviderValidator, keyFingerprint: v.string() })
    ),
  },
  returns: v.null(),
  handler: async (ctx, { trigger, keys }): Promise<null> => {
    if (trigger !== "owner") return null
    for (const { provider, keyFingerprint } of keys) {
      const state = await readSyncState(ctx, provider)
      if (refreshDue(state, keyFingerprint, trigger)) {
        await startVendorRefresh(ctx, provider)
      }
    }
    return null
  },
})

/** Key presence and fingerprints, read here in an action, then one mutation. */
async function detectKeysAndStart(
  ctx: ActionCtx,
  trigger: RefreshTrigger
): Promise<null> {
  const keys: { provider: DirectProvider; keyFingerprint: string }[] = []
  for (const provider of DIRECT_PROVIDERS) {
    const key = runtimeProviderKey(provider)
    if (key) keys.push({ provider, keyFingerprint: await hashOwnerClaim(key) })
  }
  if (keys.length === 0) return null
  await ctx.runMutation(internal.cms.vendorModelCatalog.startVendorRefreshes, {
    trigger,
    keys,
  })
  return null
}

/** Compatibility no-op: model lists never refresh in the background. */
export const enqueueDailyRefresh = internalAction({
  args: {},
  returns: v.null(),
  handler: async (): Promise<null> => null,
})

/** Compatibility no-op for the retired automatic key check. */
export const ensureVendorRefresh = internalAction({
  args: {},
  returns: v.null(),
  handler: async (): Promise<null> => null,
})

/** Scheduled by the owner's Refresh button. */
export const refreshVendorCatalogsForOwner = internalAction({
  args: {},
  returns: v.null(),
  handler: (ctx): Promise<null> => detectKeysAndStart(ctx, "owner"),
})

const refreshOutcomeValidator = v.object({
  provider: runtimeApiProviderValidator,
  outcome: v.union(v.literal("scheduled"), v.literal("tooRecent"), v.literal("running"), v.literal("missing")),
  nextRefreshAt: v.optional(v.number()),
})

/** Per-provider single flight; the cooldown begins only at successful publish. */
export const refreshModelCatalogs = mutation({
  args: { provider: v.optional(runtimeApiProviderValidator) },
  returns: v.object({
    outcome: refreshOutcomeValidator.fields.outcome,
    providers: v.array(refreshOutcomeValidator),
  }),
  handler: async (ctx, { provider }) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    const providers: RefreshOutcome[] = []
    for (const source of provider ? [provider] : ["anthropic", "openrouter", "openai"] as const) {
      providers.push(await startCatalogRefresh(ctx, source, async (attemptAt) =>
        String(await ctx.scheduler.runAfter(0, internal.cms.vendorModelCatalog.fetchAndPublish, { provider: source, attemptAt }))))
    }
    const outcome = providers.some((r) => r.outcome === "scheduled") ? "scheduled" as const
      : providers.some((r) => r.outcome === "running") ? "running" as const
      : providers.some((r) => r.outcome === "tooRecent") ? "tooRecent" as const : "missing" as const
    return { outcome, providers }
  },
})

class VendorRequestError extends Error {}

async function getJson(url: string, headers: Record<string, string>, provider: "anthropic" | "openai" | "openrouter"): Promise<unknown> {
  try {
    const response = await providerFetch(url, {
      headers: { accept: "application/json", ...headers },
      cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) throw new ProviderRequestError(await responseFailure(response, provider))
    try { return await response.json() } catch {
      throw new ProviderRequestError({ state: "unreachable", issue: "service-error", statusCode: response.status })
    }
  } catch (error) {
    if (error instanceof ProviderRequestError) throw error
    throw new ProviderRequestError(providerFailure(error, provider))
  }
}

async function fetchAnthropic(key: string): Promise<VendorModel[]> {
  const headers = {
    "x-api-key": key,
    "anthropic-version": ANTHROPIC_MODELS_VERSION,
  }
  const models: VendorModel[] = []
  let afterId: string | undefined
  for (let page = 0; page < ANTHROPIC_MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ limit: "1000" })
    for (const lifecycle of ["active", "deprecated", "retired"]) {
      params.append("lifecycle[]", lifecycle)
    }
    if (afterId) params.set("after_id", afterId)
    const body = await getJson(
      `${providerBaseUrl("anthropic", providerUrlOverride())}/models?${params.toString()}`,
      headers, "anthropic"
    )
    models.push(...parseAnthropicModels(body))
    if (models.length > VENDOR_CATALOG_MAX_MODELS) {
      throw new VendorRequestError(
        "Anthropic returned more models than the supported limit."
      )
    }
    afterId = anthropicNextPage(body)
    if (!afterId) return models
  }
  // Still more pages after the page limit: the list is beyond what we support.
  throw new VendorRequestError(
    "Anthropic returned more pages than the supported limit."
  )
}

async function fetchOpenAi(key: string): Promise<VendorModel[]> {
  const body = await getJson(
    `${providerBaseUrl("openai", providerUrlOverride())}/models`,
    { authorization: `Bearer ${key}` }, "openai"
  )
  return parseOpenAiModels(body, { includeAll: true })
}

const publishResultValidator = v.union(
  v.object({ status: v.literal("published"), count: v.number() }),
  v.object({ status: v.literal("refused") }),
  v.object({ status: v.literal("no-key") }),
  v.object({ status: v.literal("failed") }),
  // A newer run started meanwhile; this run wrote nothing.
  v.object({ status: v.literal("stale") })
)

/** No raw key is stored or logged. Every result is fenced by the current
 * key and attempt; retries are explicit rather than hidden by a retrier. */
export const fetchAndPublish = internalAction({
  args: { provider: runtimeApiProviderValidator, attemptAt: v.number() },
  returns: publishResultValidator,
  handler: async (ctx, { provider, attemptAt }): Promise<
    { status: "published"; count: number } | { status: "refused" } | { status: "no-key" } | { status: "stale" } | { status: "failed" }
  > => {
    const key = runtimeProviderKey(provider)
    const keyFingerprint = key ? await hashOwnerClaim(key) : ""
    const lease: boolean = await ctx.runMutation(internal.cms.vendorModelCatalog.assertCurrentAttempt, { provider, attemptAt, keyFingerprint })
    if (!lease) return { status: "stale" }
    let healthToken: string | undefined
    try {
      const checked = await performProviderCheck(ctx, provider)
      healthToken = checked.token
      if (checked.check.state === "checking") {
        await ctx.runMutation(internal.cms.vendorModelCatalog.recordFetchFailure, {
          provider, attemptAt, keyFingerprint,
          failure: { state: "unreachable", issue: "busy" },
        })
        return { status: "failed" }
      }
      if (checked.check.state !== "authenticated") {
        await ctx.runMutation(internal.cms.vendorModelCatalog.recordFetchFailure, {
          provider, attemptAt, keyFingerprint,
          failure: {
            state: checked.check.state === "invalid" ? "refused" : "unreachable",
            issue: checked.check.issue,
            ...(checked.check.statusCode === undefined ? {} : { statusCode: checked.check.statusCode }),
          },
        })
        return { status: checked.check.state === "not-configured" ? "no-key" : checked.check.state === "invalid" ? "refused" : "failed" }
      }
      if (checked.keyFingerprint !== keyFingerprint) return { status: "stale" }
      let count: number | null
      if (provider === "openrouter") {
        const body = await getJson(`${providerBaseUrl(provider, providerUrlOverride())}/models/user?output_modalities=all`, { authorization: `Bearer ${key}` }, "openrouter")
        const models = parseOpenRouterRows(body, { includeAll: true })
        count = await ctx.runMutation(internal.cms.openRouterCatalog.publishCatalog, {
          models, syncedAt: Date.now(), keyFingerprint, attemptAt,
        })
      } else {
        const models = provider === "anthropic" ? await fetchAnthropic(key!) : await fetchOpenAi(key!)
        count = await ctx.runMutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
          provider, models, syncedAt: Date.now(), keyFingerprint, attemptAt,
        })
      }
      return count === null ? { status: "stale" } : { status: "published", count }
    } catch (error) {
      const failure: ProviderFailure = error instanceof ProviderRequestError ? error.failure
        : { state: "unreachable", issue: "service-error" }
      await ctx.runMutation(internal.cms.vendorModelCatalog.recordFetchFailure, {
        provider, attemptAt, keyFingerprint, failure, ...(healthToken ? { healthToken } : {}),
      })
      return { status: failure.state === "refused" ? "refused" : "failed" }
    }
  },
})

/** A scheduled action can terminate before it records an outcome. This
 * timeout only owns its stored attempt, even after key removal or rotation. */
export const expireRefresh = internalMutation({
  args: { provider: runtimeApiProviderValidator, attemptAt: v.number(), keyFingerprint: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const state = await readSyncState(ctx, args.provider)
    if (isCurrentAttempt(state, args.attemptAt) && state.attemptKeyFingerprint === args.keyFingerprint &&
        Date.now() >= state.lastAttemptAt + CATALOG_REFRESH_LEASE_MS) {
      await markCatalogFailure(ctx, state, { state: "unreachable", issue: "timeout" })
    }
    return null
  },
})

export const assertCurrentAttempt = internalMutation({
  args: { provider: runtimeApiProviderValidator, attemptAt: v.number(), keyFingerprint: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => Boolean(await currentCatalogAttempt(ctx, args.provider, args.attemptAt, args.keyFingerprint)),
})

export const recordFetchFailure = internalMutation({
  args: {
    provider: runtimeApiProviderValidator, attemptAt: v.number(), keyFingerprint: v.string(),
    failure: v.object({ state: v.union(v.literal("refused"), v.literal("unreachable")), issue: providerIssueValidator, statusCode: v.optional(v.number()) }),
    healthToken: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const state = await currentCatalogAttempt(ctx, args.provider, args.attemptAt, args.keyFingerprint)
    if (!state) return false
    // The stored enum is a superset for missing/wrong-key check metadata.
    await markCatalogFailure(ctx, state, args.failure)
    const health = await readProviderHealth(ctx, args.provider)
    const rejectsCredential = args.failure.statusCode === 401 || args.failure.statusCode === 403
    if (rejectsCredential && args.healthToken && health?.sourceAttemptKey === args.healthToken && health.keyFingerprint === args.keyFingerprint) {
      await ctx.db.patch("aiProviderHealth", health._id, {
        state: args.failure.state, issue: args.failure.issue,
        statusCode: args.failure.statusCode, observedAt: Date.now(),
      })
    }
    return true
  },
})

const vendorModelValidator = v.object({
  provider: directProviderValidator,
  modelId: v.string(),
  name: v.optional(v.string()),
  line: v.optional(v.string()),
  releasedAt: v.optional(v.number()),
  inputModalities: v.optional(
    v.array(
      v.union(
        v.literal("text"),
        v.literal("image"),
        v.literal("file"),
        v.literal("audio"),
        v.literal("video")
      )
    )
  ),
  structuredOutput: v.optional(v.boolean()),
  effortControl: v.optional(
    v.union(v.literal("effort"), v.literal("none"), v.literal("unknown"))
  ),
  efforts: v.optional(v.array(reasoningEffortValidator)),
  maxInputTokens: v.optional(v.number()),
  maxOutputTokens: v.optional(v.number()),
  lifecycle: v.optional(
    v.union(
      v.literal("active"),
      v.literal("deprecated"),
      v.literal("retired")
    )
  ),
  deprecatedAt: v.optional(v.number()),
  retiresAt: v.optional(v.number()),
})

type VendorRow = Omit<Doc<"aiVendorModels">, "_id" | "_creationTime">

const ROW_FIELDS = [
  "name",
  "line",
  "releasedAt",
  "inputModalities",
  "structuredOutput",
  "effortControl",
  "efforts",
  "maxInputTokens",
  "maxOutputTokens",
  "lifecycle",
  "deprecatedAt",
  "retiresAt",
] as const

/** Anthropic reports its lifecycle; OpenAI's is derived from `shutdown_date`. */
function lifecycleOf(
  provider: DirectProvider,
  model: VendorModel,
  now: number
): VendorRow["lifecycle"] {
  if (provider === "anthropic") return model.lifecycle ?? "active"
  if (model.retiresAt === undefined) return "active"
  return model.retiresAt <= now ? "retired" : "deprecated"
}

function sameRow(current: Doc<"aiVendorModels">, next: VendorRow): boolean {
  return (
    current.absentSince === undefined &&
    ROW_FIELDS.every(
      (field) =>
        JSON.stringify(current[field]) === JSON.stringify(next[field])
    )
  )
}

/** A provider keeps at most this many rows: the listed ones plus tombstones. */
const STORED_ROWS_BOUND = VENDOR_CATALOG_MAX_MODELS * 2
/** Tombstones read per publish for cleanup; more than any bounded state holds,
 * and a larger overflow left by older code shrinks on each later publish. */
const TOMBSTONE_SCAN = VENDOR_CATALOG_MAX_MODELS * 4

/**
 * Atomic publish: upsert, tombstone the missing, then trim the retained
 * history. Listed rows are read apart from tombstones, so old tombstones never
 * block a publish. Afterwards tombstones older than 180 days are deleted and,
 * when turnover fills the bound, the oldest ones first (the only exception to
 * the 180-day retention). Returns null and writes nothing when a newer run
 * started after this one (`attemptAt`).
 */
export const publishVendorCatalog = internalMutation({
  args: {
    provider: directProviderValidator,
    models: v.array(vendorModelValidator),
    syncedAt: v.number(),
    keyFingerprint: v.string(),
    attemptAt: v.number(),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (
    ctx,
    { provider, models, syncedAt, keyFingerprint, attemptAt }
  ) => {
    if (models.length > VENDOR_CATALOG_MAX_MODELS) {
      throw new Error("Refusing to publish an invalid model list size.")
    }
    const state = await currentCatalogAttempt(ctx, provider, attemptAt, keyFingerprint)
    if (!state) return null
    // Every publish tombstones what it did not list, so at most one list's
    // worth of rows is listed at any time.
    const present = await ctx.db
      .query("aiVendorModels")
      .withIndex("by_provider_and_absentSince", (q) =>
        q.eq("provider", provider).eq("absentSince", undefined)
      )
      .take(VENDOR_CATALOG_MAX_MODELS + 1)
    if (present.length > VENDOR_CATALOG_MAX_MODELS) {
      throw new Error("Stored model list exceeds its safety bound.")
    }

    const byId = new Map(present.map((row) => [row.modelId, row]))
    const listed = new Set<string>()
    for (const model of models) {
      if (listed.has(model.modelId)) continue
      listed.add(model.modelId)
      const next: VendorRow = {
        provider,
        modelId: model.modelId,
        ...Object.fromEntries(
          ROW_FIELDS.filter(
            (field) => field !== "lifecycle" && model[field] !== undefined
          ).map((field) => [field, model[field]])
        ),
        lifecycle: lifecycleOf(provider, model, syncedAt),
        syncedAt,
      }
      // A listed row, else a tombstone of a model that came back.
      const current =
        byId.get(model.modelId) ??
        (await ctx.db
          .query("aiVendorModels")
          .withIndex("by_provider_and_modelId", (q) =>
            q.eq("provider", provider).eq("modelId", model.modelId)
          )
          .first())
      if (!current) {
        await ctx.db.insert("aiVendorModels", next)
      } else if (!sameRow(current, next)) {
        await ctx.db.replace("aiVendorModels", current._id, next)
      }
    }
    for (const row of present) {
      if (!listed.has(row.modelId)) {
        await ctx.db.patch("aiVendorModels", row._id, { absentSince: syncedAt })
      }
    }

    // Retained history, oldest first: this transaction's writes included.
    const tombstones = await ctx.db
      .query("aiVendorModels")
      .withIndex("by_provider_and_absentSince", (q) =>
        q.eq("provider", provider).gt("absentSince", 0)
      )
      .take(TOMBSTONE_SCAN)
    const overBound = tombstones.length - (STORED_ROWS_BOUND - listed.size)
    for (const [index, row] of tombstones.entries()) {
      const expired = row.absentSince! < syncedAt - TOMBSTONE_MS
      if (!expired && index >= overBound) break
      await ctx.db.delete("aiVendorModels", row._id)
    }

    await markCatalogSuccess(ctx, state, keyFingerprint, listed.size, syncedAt)
    return listed.size
  },
})

/**
 * 401/403: report it, keep the last good list and its key fingerprint, and
 * do not retry. The refused key is kept apart, so a later list from that key
 * is not compared with another key's list. False when a newer run started.
 */
export const recordKeyRefused = internalMutation({
  args: {
    provider: directProviderValidator,
    keyFingerprint: v.string(),
    attemptAt: v.number(),
    statusCode: v.optional(v.union(v.literal(401), v.literal(403))),
  },
  returns: v.boolean(),
  handler: async (ctx, { provider, keyFingerprint, attemptAt, statusCode }) => {
    const state = await currentCatalogAttempt(ctx, provider, attemptAt, keyFingerprint)
    if (!state) return false
    await markCatalogFailure(ctx, { ...state, attemptKeyFingerprint: keyFingerprint }, {
      state: "refused", issue: statusCode === 403 ? "access-refused" : "credentials-rejected",
      ...(statusCode === undefined ? {} : { statusCode }),
    })
    return true
  },
})

/** Exactly-once completion callback for exhausted retries or cancellation. */
export const recordRefreshResult = internalMutation({
  args: { runId: runIdValidator, result: runResultValidator },
  returns: v.null(),
  handler: async (ctx, { runId }) => {
    let state: Doc<"openRouterCatalogSync"> | null = null
    for (const provider of DIRECT_PROVIDERS) {
      const candidate = await readSyncState(ctx, provider)
      if (candidate?.runId === runId) state = candidate
    }
    if (!state || state.status !== "running") return null
    // Success without a published snapshot is not a successful model refresh.
    await markCatalogFailure(ctx, state, { state: "unreachable", issue: "service-error" })
    return null
  },
})
