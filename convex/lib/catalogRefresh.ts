// Transactional, fingerprint-fenced catalog leases and success-only cooldowns.
import { internal } from "../_generated/api"
import type { Doc } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"
import { aiRateLimiter, modelCatalogLimiterAt } from "./aiRateLimit"
import { runtimeProviderKey } from "./providerConnection"
import { hashOwnerClaim } from "./ownerClaim"

// Check (5s) plus up to three 15s pages, with scheduling margin.
export const CATALOG_REFRESH_LEASE_MS = 120_000
export const REFRESH_LOCK_MS = 60 * 60 * 1_000
export const KEY_REFUSED_MESSAGE = "key refused"
type SyncKey = Doc<"openRouterCatalogSync">["key"]
type SyncState = Doc<"openRouterCatalogSync"> | null
export type RefreshOutcome = { provider: SyncKey; outcome: "scheduled" | "tooRecent" | "running" | "missing"; nextRefreshAt?: number }

export async function readSyncState(ctx: QueryCtx | MutationCtx, key: SyncKey): Promise<SyncState> {
  return ctx.db.query("openRouterCatalogSync").withIndex("by_key", (q) => q.eq("key", key)).unique()
}

export function keyIdentity(state: SyncState): { snapshot?: string; refused?: string } {
  if (!state) return {}
  if (state.refusedKeyFingerprint === undefined && state.error === KEY_REFUSED_MESSAGE) {
    return state.keyFingerprint === undefined ? {} : { refused: state.keyFingerprint }
  }
  return {
    ...(state.keyFingerprint === undefined ? {} : { snapshot: state.keyFingerprint }),
    ...(state.refusedKeyFingerprint === undefined ? {} : { refused: state.refusedKeyFingerprint }),
  }
}

export function nextCatalogRefreshAt(state: SyncState): number | undefined {
  if (!state || state.status === "failed" || state.lastSuccessAt === undefined) return undefined
  return state.lastSuccessAt + REFRESH_LOCK_MS
}

export async function startCatalogRefresh(
  ctx: MutationCtx,
  key: SyncKey,
  start: (attemptAt: number) => Promise<string>,
  options: { force?: boolean } = {}
): Promise<RefreshOutcome> {
  const credential = runtimeProviderKey(key)
  if (!credential) return { provider: key, outcome: "missing" }
  const fingerprint = await hashOwnerClaim(credential)
  const now = Date.now()
  let state = await readSyncState(ctx, key)
  if (state?.status === "running" && now >= state.lastAttemptAt + CATALOG_REFRESH_LEASE_MS) {
    await markCatalogFailure(ctx, state, { state: "unreachable", issue: "timeout" })
    state = await readSyncState(ctx, key)
  }
  if (state?.status === "running" && now - state.lastAttemptAt < CATALOG_REFRESH_LEASE_MS &&
      (state.attemptKeyFingerprint === undefined || state.attemptKeyFingerprint === fingerprint)) {
    return { provider: key, outcome: "running" }
  }
  const sameKey = keyIdentity(state).snapshot === fingerprint
  const nextRefreshAt = sameKey ? nextCatalogRefreshAt(state) : undefined
  // The materialized success time and the installed limiter share one policy.
  // Failure (even after an older success) releases the success-only bucket.
  if (!options.force && sameKey && state?.status !== "failed") {
    const limit = await aiRateLimiter.check(ctx, "modelCatalogRefresh", { key })
    if ((nextRefreshAt !== undefined && now < nextRefreshAt) || !limit.ok) {
      return { provider: key, outcome: "tooRecent", nextRefreshAt: nextRefreshAt ?? now + (limit.retryAfter ?? 0) }
    }
  } else {
    await aiRateLimiter.reset(ctx, "modelCatalogRefresh", { key })
  }
  // Millisecond timestamps remain unique even for immediate failed retries.
  const attemptAt = Math.max(now, (state?.lastAttemptAt ?? 0) + 1)
  const runId = await start(attemptAt)
  await ctx.scheduler.runAfter(attemptAt + CATALOG_REFRESH_LEASE_MS - now, internal.cms.vendorModelCatalog.expireRefresh, {
    provider: key, attemptAt, keyFingerprint: fingerprint,
  })
  const update = {
    key, status: "running" as const, runId, lastAttemptAt: attemptAt,
    attemptKeyFingerprint: fingerprint,
    ...(state?.lastSuccessAt === undefined ? {} : { lastSuccessAt: state.lastSuccessAt }),
    ...(state?.lastFailureAt === undefined ? {} : { lastFailureAt: state.lastFailureAt }),
    ...(state?.modelCount === undefined ? {} : { modelCount: state.modelCount }),
    ...(keyIdentity(state).snapshot === undefined ? {} : { keyFingerprint: keyIdentity(state).snapshot }),
    ...(keyIdentity(state).refused === undefined ? {} : { refusedKeyFingerprint: keyIdentity(state).refused }),
  }
  if (state) await ctx.db.replace("openRouterCatalogSync", state._id, update)
  else await ctx.db.insert("openRouterCatalogSync", update)
  return { provider: key, outcome: "scheduled" }
}

export function isCurrentAttempt(state: SyncState, attemptAt: number): state is Doc<"openRouterCatalogSync"> {
  return state !== null && state.status === "running" && state.lastAttemptAt === attemptAt
}

export async function currentCatalogAttempt(ctx: MutationCtx, provider: SyncKey, attemptAt: number, fingerprint: string) {
  const state = await readSyncState(ctx, provider)
  const key = runtimeProviderKey(provider)
  if (!isCurrentAttempt(state, attemptAt) || !key || await hashOwnerClaim(key) !== fingerprint ||
      (state.attemptKeyFingerprint !== undefined && state.attemptKeyFingerprint !== fingerprint)) return null
  return state
}

export async function markCatalogSuccess(ctx: MutationCtx, state: NonNullable<SyncState>, fingerprint: string, count: number, now: number) {
  await aiRateLimiter.reset(ctx, "modelCatalogRefresh", { key: state.key })
  await modelCatalogLimiterAt(now).limit(ctx, "modelCatalogRefresh", { key: state.key, throws: true })
  await ctx.db.replace("openRouterCatalogSync", state._id, {
    key: state.key, status: "success", runId: state.runId,
    lastAttemptAt: state.lastAttemptAt, lastSuccessAt: now, modelCount: count,
    keyFingerprint: fingerprint, attemptKeyFingerprint: fingerprint,
    ...(state.lastFailureAt === undefined ? {} : { lastFailureAt: state.lastFailureAt }),
  })
}

export async function markCatalogFailure(ctx: MutationCtx, state: NonNullable<SyncState>, failure: { state: "refused" | "unreachable"; issue: NonNullable<Doc<"openRouterCatalogSync">["issue"]>; statusCode?: number }) {
  await aiRateLimiter.reset(ctx, "modelCatalogRefresh", { key: state.key })
  await ctx.db.patch("openRouterCatalogSync", state._id, {
    status: "failed", lastFailureAt: Date.now(), issue: failure.issue,
    statusCode: failure.statusCode,
    error: failure.issue === "credentials-rejected" || failure.issue === "access-refused" ? KEY_REFUSED_MESSAGE : failure.issue,
    ...(failure.state === "refused" ? { refusedKeyFingerprint: state.attemptKeyFingerprint } : {}),
  })
}
