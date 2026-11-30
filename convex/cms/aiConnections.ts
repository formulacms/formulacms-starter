import { v } from "convex/values"
import { action, internalMutation, internalQuery, type ActionCtx } from "../_generated/server"
import { internal } from "../_generated/api"
import { validateApiConnection, type ApiConnectionCheck } from "../../lib/ai/connection-validation"
import { requireOwnerAndOptionalModule } from "../lib/modules/state"
import { providerIssueValidator, runtimeApiProviderValidator } from "../lib/aiValidators"
import { beginProviderCheck, finishProviderCheck, readProviderHealth, providerUrlOverride, runtimeProviderKey, CONNECTION_CHECK_LEASE_MS } from "../lib/providerConnection"
import { hashOwnerClaim } from "../lib/ownerClaim"
import { keyIdentity, readSyncState, startCatalogRefresh } from "../lib/catalogRefresh"
import type { ApiProvider } from "../../lib/ai/execution-contract"

export const connectionCheckValidator = v.union(
  v.object({ state: v.literal("authenticated"), method: v.literal("api-key"), statusCode: v.optional(v.number()) }),
  v.object({ state: v.literal("not-configured"), issue: providerIssueValidator, statusCode: v.optional(v.number()) }),
  v.object({ state: v.literal("invalid"), issue: providerIssueValidator, statusCode: v.optional(v.number()) }),
  v.object({ state: v.literal("unreachable"), issue: providerIssueValidator, statusCode: v.optional(v.number()) })
)
const checkingValidator = v.object({ state: v.literal("checking") })

export const assertCanValidate = internalQuery({
  args: {}, returns: v.boolean(),
  handler: async (ctx) => {
    await requireOwnerAndOptionalModule(ctx, "ai", { requireReady: false })
    return true
  },
})

export const beginCheck = internalMutation({
  args: { provider: runtimeApiProviderValidator },
  returns: v.union(v.object({ token: v.string(), keyFingerprint: v.string() }), v.null()),
  handler: async (ctx, { provider }): Promise<{ token: string; keyFingerprint: string } | null> => {
    const started = await beginProviderCheck(ctx, provider)
    if (started?.keyFingerprint) {
      await ctx.scheduler.runAfter(CONNECTION_CHECK_LEASE_MS, internal.cms.aiConnections.expireCheck, { provider, ...started })
    }
    return started
  },
})

/** A terminated action must not leave Settings permanently in Checking. */
export const expireCheck = internalMutation({
  args: { provider: runtimeApiProviderValidator, token: v.string(), keyFingerprint: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const health = await readProviderHealth(ctx, args.provider)
    if (health?.state === "checking" && health.sourceAttemptKey === args.token &&
        Date.now() >= health.observedAt + CONNECTION_CHECK_LEASE_MS) {
      await finishProviderCheck(ctx, { ...args, check: { state: "unreachable", issue: "timeout" } })
    }
    return null
  },
})

export const finishCheck = internalMutation({
  args: {
    provider: runtimeApiProviderValidator, token: v.string(), keyFingerprint: v.string(),
    check: connectionCheckValidator, fetchFirstCatalog: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const accepted = await finishProviderCheck(ctx, args)
    if (accepted && args.check.state === "authenticated" && args.fetchFirstCatalog) {
      const state = await readSyncState(ctx, args.provider)
      // Initialization is once per key, including a failed first attempt. Only
      // the owner's model check retries it; connection checks retain the list.
      if (state?.attemptKeyFingerprint !== args.keyFingerprint &&
          !(keyIdentity(state).snapshot === args.keyFingerprint && state?.lastSuccessAt !== undefined)) {
        await startCatalogRefresh(ctx, args.provider, async (attemptAt) =>
          String(await ctx.scheduler.runAfter(0, internal.cms.vendorModelCatalog.fetchAndPublish, {
            provider: args.provider, attemptAt,
          })))
      }
    }
    return accepted
  },
})

/** A single free check, also used by explicitly requested catalog refreshes. */
export async function performProviderCheck(ctx: ActionCtx, provider: ApiProvider, fetchFirstCatalog = false): Promise<{
  check: ApiConnectionCheck | { state: "checking" }; token?: string; keyFingerprint?: string
}> {
  const started: { token: string; keyFingerprint: string } | null = await ctx.runMutation(
    internal.cms.aiConnections.beginCheck, { provider })
  if (!started) return { check: { state: "checking" } }
  const apiKey = runtimeProviderKey(provider)
  if ((apiKey ? await hashOwnerClaim(apiKey) : "") !== started.keyFingerprint) {
    return { check: { state: "checking" } }
  }
  const check = await validateApiConnection(provider, apiKey, { overrideJson: providerUrlOverride() })
  const accepted: boolean = await ctx.runMutation(internal.cms.aiConnections.finishCheck, {
    provider, ...started, check, fetchFirstCatalog,
  })
  return accepted ? { check, ...started } : { check: { state: "checking" } }
}

/** Owner-only. No key, provider body or raw error crosses this boundary. */
export const validateProductionConnection = action({
  args: { provider: runtimeApiProviderValidator },
  returns: v.union(connectionCheckValidator, checkingValidator),
  handler: async (ctx, { provider }): Promise<ApiConnectionCheck | { state: "checking" }> => {
    await ctx.runQuery(internal.cms.aiConnections.assertCanValidate, {})
    // Free metadata read, bounded by the provider-local single-flight lease.
    return (await performProviderCheck(ctx, provider, true)).check
  },
})
