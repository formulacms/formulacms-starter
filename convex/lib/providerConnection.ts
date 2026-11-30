import { env, type MutationCtx, type QueryCtx } from "../_generated/server"
import type { ApiProvider } from "../../lib/ai/execution-contract"
import type { ApiConnectionCheck } from "../../lib/ai/connection-validation"
import { hashOwnerClaim } from "./ownerClaim"
import type { AiSettingsStatus } from "./aiConfig"

export const AI_PROVIDER_ENV = {
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  openai: "OPENAI_API_KEY",
} as const

export function runtimeProviderKey(provider: ApiProvider): string | undefined {
  return env[AI_PROVIDER_ENV[provider]]?.trim() || undefined
}

/** The coordinator declares this optional field in convex.config.ts. Keeping
 * the explicit value here also supports generated types from the base commit. */
export function providerUrlOverride(): string | undefined {
  return (env as typeof env & { AI_PROVIDER_BASE_URL_OVERRIDE?: string }).AI_PROVIDER_BASE_URL_OVERRIDE
}

export async function readProviderHealth(ctx: QueryCtx | MutationCtx, provider: ApiProvider) {
  return ctx.db.query("aiProviderHealth")
    .withIndex("by_provider", (q) => q.eq("provider", provider)).unique()
}

export const CONNECTION_CHECK_LEASE_MS = 60_000

export async function readRuntimeProviderConnection(
  ctx: QueryCtx | MutationCtx,
  provider: ApiProvider
): Promise<AiSettingsStatus["connections"][number]> {
  const key = runtimeProviderKey(provider)
  const health = await readProviderHealth(ctx, provider)
  const everConnected = health?.everConnected === true || health?.state === "ok"
  const base = { provider, envVar: AI_PROVIDER_ENV[provider], everConnected }
  if (!key) return { ...base, state: "missing" }
  if (!health || health.keyFingerprint !== await hashOwnerClaim(key)) {
    return { ...base, state: "unchecked" }
  }
  return {
    ...base,
    state: health.state === "ok" ? "connected" : health.state,
    observedAt: health.observedAt,
    ...(health.issue ? { issue: health.issue } : {}),
    ...(health.statusCode === undefined ? {} : { statusCode: health.statusCode }),
  }
}

export async function beginProviderCheck(ctx: MutationCtx, provider: ApiProvider): Promise<{
  token: string; keyFingerprint: string
} | null> {
  const key = runtimeProviderKey(provider)
  const previous = await readProviderHealth(ctx, provider)
  const keyFingerprint = key ? await hashOwnerClaim(key) : ""
  const now = Date.now()
  if (key && previous?.keyFingerprint === keyFingerprint && previous.state === "checking" &&
      now - previous.observedAt < CONNECTION_CHECK_LEASE_MS) return null
  const token = `check:${crypto.randomUUID()}`
  const next = {
    provider, keyFingerprint, sourceAttemptKey: token,
    state: key ? "checking" as const : "missing" as const,
    observedAt: now, connectionCheckAt: now,
    everConnected: previous?.everConnected === true || previous?.state === "ok",
  }
  if (previous) await ctx.db.replace("aiProviderHealth", previous._id, next)
  else await ctx.db.insert("aiProviderHealth", next)
  return { token, keyFingerprint }
}

export async function finishProviderCheck(
  ctx: MutationCtx,
  args: { provider: ApiProvider; keyFingerprint: string; token: string; check: ApiConnectionCheck }
): Promise<boolean> {
  const key = runtimeProviderKey(args.provider)
  if ((key ? await hashOwnerClaim(key) : "") !== args.keyFingerprint) return false
  const previous = await readProviderHealth(ctx, args.provider)
  if (!previous || previous.sourceAttemptKey !== args.token) return false
  const check = args.check
  const next = {
    provider: args.provider, keyFingerprint: args.keyFingerprint,
    sourceAttemptKey: args.token, observedAt: Date.now(), connectionCheckAt: Date.now(),
    everConnected: previous.everConnected === true || check.state === "authenticated",
    state: check.state === "authenticated" ? "ok" as const
      : check.state === "not-configured" ? "missing" as const
      : check.state === "invalid" ? "refused" as const : "unreachable" as const,
    ...("issue" in check ? { issue: check.issue } : {}),
    ...(check.statusCode === undefined ? {} : { statusCode: check.statusCode }),
  }
  await ctx.db.replace("aiProviderHealth", previous._id, next)
  return true
}
