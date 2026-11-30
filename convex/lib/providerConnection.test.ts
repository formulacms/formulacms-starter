/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { convexTestWithAuth as convexTest, prepareAuthSessions } from "../../test-utils/convexAuthFixtures"
import { api, internal } from "../_generated/api"
import schema from "../schema"
import { beginProviderCheck, finishProviderCheck, readRuntimeProviderConnection } from "./providerConnection"
import { currentCatalogAttempt, markCatalogFailure, markCatalogSuccess, readSyncState, startCatalogRefresh, CATALOG_REFRESH_LEASE_MS } from "./catalogRefresh"
import { loadCatalogModels, loadProviderCatalog } from "./aiCatalog"
import { recordProviderObservation } from "../cms/ai"
import { parseOpenRouterRows } from "../../lib/ai/openrouter-catalog"
import { refusal, parseAnthropicModels, parseOpenAiModels } from "../../lib/ai/model-catalog"

const modules = import.meta.glob("../**/*.ts")
const NOW = Date.UTC(2026, 10, 25)
const HOUR = 60 * 60 * 1000
const KEY = "unit-test-key"

function app() {
  const t = convexTest(schema, modules)
  rateLimiterTest.register(t)
  return t
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  for (const name of ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_PROVIDER_BASE_URL_OVERRIDE"]) vi.stubEnv(name, "")
})
afterEach(() => { vi.clearAllTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function connect(t: ReturnType<typeof app>, provider: "openrouter" | "openai" | "anthropic" = "openrouter") {
  return t.run(async (ctx) => {
    const started = await beginProviderCheck(ctx, provider)
    if (!started) throw new Error("check already running")
    await finishProviderCheck(ctx, { provider, ...started, check: { state: "authenticated", method: "api-key" } })
    return started.keyFingerprint
  })
}

async function start(t: ReturnType<typeof app>, provider: "openrouter" | "openai" | "anthropic" = "openrouter") {
  return t.run(async (ctx) => {
    const result = await startCatalogRefresh(ctx, provider, async () => "test-run")
    return { result, state: await readSyncState(ctx, provider) }
  })
}

describe("explicit connection initializes models once per key", () => {
  async function check(t: ReturnType<typeof app>, provider: "openrouter" | "openai" | "anthropic") {
    const started = await t.run((ctx) => beginProviderCheck(ctx, provider))
    expect(started).not.toBeNull()
    expect(await t.mutation(internal.cms.aiConnections.finishCheck, {
      provider, ...started!, check: { state: "authenticated", method: "api-key" }, fetchFirstCatalog: true,
    })).toBe(true)
    return t.run((ctx) => readSyncState(ctx, provider))
  }

  test.each(["openrouter", "openai", "anthropic"] as const)("%s later connection checks retain successful list state beyond an hour; changed keys initialize", async (provider) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    const t = app()
    const env = { openrouter: "OPENROUTER_API_KEY", openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" }[provider]
    vi.stubEnv(env, KEY)
    const first = await check(t, provider)
    expect(first).toMatchObject({ status: "running" })
    expect(first?.lastSuccessAt).toBeUndefined()
    // First publication is metadata only; no provider or AI requests run.
    await t.run((ctx) => markCatalogSuccess(ctx, first!, first!.attemptKeyFingerprint!, 1, NOW))
    const success = await t.run((ctx) => readSyncState(ctx, provider))
    vi.setSystemTime(NOW + 2 * HOUR)
    expect(await check(t, provider)).toEqual(success)
    vi.stubEnv(env, "changed-test-key")
    const changed = await check(t, provider)
    expect(changed).toMatchObject({ status: "running", lastSuccessAt: NOW })
    expect(changed?.attemptKeyFingerprint).not.toBe(first?.attemptKeyFingerprint)
    expect(await check(t, provider)).toEqual(changed)
  })

  test("failed initialization waits for an explicit model check, which can retry immediately", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const first = await check(t, "openrouter")
    await t.run((ctx) => markCatalogFailure(ctx, first!, { state: "unreachable", issue: "timeout" }))
    const failed = await t.run((ctx) => readSyncState(ctx, "openrouter"))
    expect(await check(t, "openrouter")).toEqual(failed)
    expect((await start(t)).result.outcome).toBe("scheduled")
  })

  test.each(["invalid", "unreachable"] as const)("%s connection never initializes models", async (state) => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const started = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    await t.mutation(internal.cms.aiConnections.finishCheck, {
      provider: "openrouter", ...started!, fetchFirstCatalog: true,
      check: state === "invalid" ? { state, issue: "credentials-rejected" } : { state, issue: "timeout" },
    })
    expect(await t.run((ctx) => readSyncState(ctx, "openrouter"))).toBeNull()
  })
})

function feedRow(id: string, created = NOW / 1000) {
  return { id, name: id, created, architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    pricing: { prompt: "0.000001", completion: "0.000002" }, supported_parameters: ["structured_outputs"],
    reasoning: { supported_efforts: ["max", "low"], default_effort: "max" },
  }
}

async function publish(t: ReturnType<typeof app>, fingerprint: string, ids: string[]) {
  const attempt = await start(t)
  if (!attempt.state) throw new Error("missing lease")
  return t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
    models: parseOpenRouterRows({ data: ids.map((id) => feedRow(id)) }, { includeAll: true }),
    syncedAt: Date.now(), keyFingerprint: fingerprint, attemptAt: attempt.state.lastAttemptAt,
  })
}

describe("persisted provider checks", () => {
  test("missing and untested keys never claim a connection", async () => {
    const t = app()
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "missing", everConnected: false })
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "unchecked", everConnected: false })
    expect(await t.run((ctx) => loadProviderCatalog(ctx, "openrouter"))).toEqual([])
    expect(await t.run((ctx) => loadProviderCatalog(ctx, "openai"))).toEqual([])
  })

  test("single flight, safe failure details, explicit recovery and historical success", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fingerprint = await connect(t)
    const next = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    expect(next).not.toBeNull()
    expect(await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))).toBeNull()
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "checking", everConnected: true })
    await t.run((ctx) => finishProviderCheck(ctx, { provider: "openrouter", ...next!, check: { state: "invalid", issue: "access-refused", statusCode: 403 } }))
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "refused", issue: "access-refused", statusCode: 403, everConnected: true, observedAt: expect.any(Number) })
    expect(await connect(t)).toBe(fingerprint)
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "connected", everConnected: true })
    vi.stubEnv("OPENROUTER_API_KEY", "")
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "missing", everConnected: true })
  })

  test("a lost check expires without inventing an HTTP code or touching a newer check", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const pending = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    await t.mutation(internal.cms.aiConnections.expireCheck, { provider: "openrouter", ...pending! })
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "checking" })
    vi.setSystemTime(NOW + 61_000)
    await t.mutation(internal.cms.aiConnections.expireCheck, { provider: "openrouter", ...pending! })
    const expired = await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))
    expect(expired).toMatchObject({ state: "unreachable", issue: "timeout" })
    expect(expired).not.toHaveProperty("statusCode")
    await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    await t.mutation(internal.cms.aiConnections.expireCheck, { provider: "openrouter", ...pending! })
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "checking" })
  })

  test("an older generation result cannot replace a newer explicit connection check", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fingerprint = await connect(t)
    vi.setSystemTime(NOW + 100)
    await connect(t)
    vi.setSystemTime(NOW + 200)
    await t.run((ctx) => recordProviderObservation(ctx, {
      provider: "openrouter", keyFingerprint: fingerprint, state: "refused", issue: "access-refused", statusCode: 403,
      startedAt: NOW, observedAt: NOW + 200,
    }, "old-generation"))
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "connected", observedAt: NOW + 100 })
  })

  test.each([401, 403])("generation A's later HTTP %s survives generation B's earlier success", async (statusCode) => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fingerprint = await connect(t)
    await t.run((ctx) => recordProviderObservation(ctx, {
      provider: "openrouter", keyFingerprint: fingerprint, state: "ok", startedAt: NOW + 20, observedAt: NOW + 100,
    }, "generation-B"))
    await t.run((ctx) => recordProviderObservation(ctx, {
      provider: "openrouter", keyFingerprint: fingerprint, state: "refused", startedAt: NOW + 10, observedAt: NOW + 200,
      issue: statusCode === 401 ? "credentials-rejected" : "access-refused", statusCode,
    }, "generation-A"))
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "refused", statusCode })
  })

  test("the explicit-check fence survives a newer generation replacement", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fingerprint = await connect(t)
    vi.setSystemTime(NOW + 100)
    await connect(t)
    await t.run((ctx) => recordProviderObservation(ctx, {
      provider: "openrouter", keyFingerprint: fingerprint, state: "ok", startedAt: NOW + 150, observedAt: NOW + 200,
    }, "new-generation"))
    await t.run((ctx) => recordProviderObservation(ctx, {
      provider: "openrouter", keyFingerprint: fingerprint, state: "refused", startedAt: NOW + 50, observedAt: NOW + 300,
      issue: "credentials-rejected", statusCode: 401,
    }, "before-check"))
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "connected", observedAt: NOW + 200 })
  })

  test("stale checks cannot certify changed keys or replace newer checks", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const old = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    vi.stubEnv("OPENROUTER_API_KEY", "new-test-key")
    expect(await t.run((ctx) => finishProviderCheck(ctx, { provider: "openrouter", ...old!, check: { state: "authenticated", method: "api-key" } }))).toBe(false)
    const current = await t.run((ctx) => beginProviderCheck(ctx, "openrouter"))
    expect(current?.token).not.toBe(old?.token)
    expect(await t.run((ctx) => finishProviderCheck(ctx, { provider: "openrouter", ...old!, check: { state: "invalid", issue: "credentials-rejected", statusCode: 401 } }))).toBe(false)
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))).toMatchObject({ state: "checking" })
  })
})

describe("success-only per-provider catalog cooldown and fenced lease", () => {
  test("single flight and cooldown are independent for each provider", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    vi.stubEnv("OPENAI_API_KEY", "other-test-key")
    const first = await start(t)
    expect(first.result.outcome).toBe("scheduled")
    expect((await start(t)).result.outcome).toBe("running")
    expect((await start(t, "openai")).result.outcome).toBe("scheduled")
    await t.run((ctx) => markCatalogSuccess(ctx, first.state!, first.state!.attemptKeyFingerprint!, 1, NOW))
    expect((await start(t)).result).toMatchObject({ outcome: "tooRecent", nextRefreshAt: NOW + HOUR })
    vi.setSystemTime(NOW + HOUR)
    expect((await start(t)).result.outcome).toBe("scheduled")
  })

  test("failure after an older success allows an immediate retry", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const first = await start(t)
    await t.run((ctx) => markCatalogSuccess(ctx, first.state!, first.state!.attemptKeyFingerprint!, 1, NOW))
    // A forced daily check or an expired lease may fail while retaining history.
    const failed = await t.run(async (ctx) => {
      await startCatalogRefresh(ctx, "openrouter", async () => "daily-run", { force: true })
      const state = await readSyncState(ctx, "openrouter")
      await markCatalogFailure(ctx, state!, { state: "unreachable", issue: "busy", statusCode: 503 })
      return state!
    })
    const retry = await start(t)
    expect(retry.result.outcome).toBe("scheduled")
    expect(retry.state?.lastSuccessAt).toBe(NOW)
    expect(retry.state!.lastAttemptAt).toBeGreaterThan(failed.lastAttemptAt)
  })

  test.each(["unchanged", "rotated", "removed"])("an abandoned refresh expires with a %s key and cannot publish late", async (keyState) => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const first = await start(t)
    await t.run((ctx) => markCatalogSuccess(ctx, first.state!, first.state!.attemptKeyFingerprint!, 1, NOW))
    await t.run((ctx) => startCatalogRefresh(ctx, "openrouter", async () => "abandoned", { force: true }))
    const state = (await t.run((ctx) => readSyncState(ctx, "openrouter")))!
    const args = { provider: "openrouter" as const, attemptAt: state.lastAttemptAt, keyFingerprint: state.attemptKeyFingerprint! }
    await t.mutation(internal.cms.vendorModelCatalog.expireRefresh, args)
    expect((await t.run((ctx) => readSyncState(ctx, "openrouter")))?.status).toBe("running")
    if (keyState !== "unchanged") vi.stubEnv("OPENROUTER_API_KEY", keyState === "rotated" ? "new-key" : "")
    vi.setSystemTime(state.lastAttemptAt + CATALOG_REFRESH_LEASE_MS)
    await t.mutation(internal.cms.vendorModelCatalog.expireRefresh, args)
    expect(await t.run((ctx) => readSyncState(ctx, "openrouter"))).toMatchObject({ status: "failed", issue: "timeout", lastSuccessAt: NOW })
    expect(await t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
      models: [], syncedAt: Date.now(), keyFingerprint: args.keyFingerprint, attemptAt: args.attemptAt,
    })).toBeNull()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const retry = await start(t)
    expect(retry.result.outcome).toBe("scheduled")
    await t.mutation(internal.cms.vendorModelCatalog.expireRefresh, args)
    expect((await t.run((ctx) => readSyncState(ctx, "openrouter")))?.lastAttemptAt).toBe(retry.state!.lastAttemptAt)
    expect((await t.run((ctx) => readSyncState(ctx, "openrouter")))?.status).toBe("running")
  })

  test("failed first fetch retries now; a rotated key fences old publications", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const first = await start(t)
    await t.run((ctx) => markCatalogFailure(ctx, first.state!, { state: "unreachable", issue: "network" }))
    expect((await start(t)).result.outcome).toBe("scheduled")
    vi.stubEnv("OPENROUTER_API_KEY", "rotated-test-key")
    const current = await start(t)
    expect(current.result.outcome).toBe("scheduled")
    expect(await t.run((ctx) => currentCatalogAttempt(ctx, "openrouter", first.state!.lastAttemptAt, first.state!.attemptKeyFingerprint!))).toBeNull()
    expect(await t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
      models: parseOpenRouterRows({ data: [feedRow("vendor/stale")] }), syncedAt: NOW,
      keyFingerprint: first.state!.attemptKeyFingerprint!, attemptAt: first.state!.lastAttemptAt,
    })).toBeNull()
  })
})

describe("provider list authority", () => {
  test("only a connected key's published live response is offered; removal never substitutes the saved model", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fingerprint = await connect(t)
    await publish(t, fingerprint, ["vendor/first", "vendor/second"])
    expect((await t.run((ctx) => loadProviderCatalog(ctx, "openrouter"))).map((m) => m.model)).toEqual(["vendor/first", "vendor/second"])
    vi.setSystemTime(Date.now() + HOUR)
    await publish(t, fingerprint, ["vendor/second"])
    const [saved] = await t.run((ctx) => loadCatalogModels(ctx, [{ provider: "openrouter", model: "vendor/first" }]))
    expect(saved?.model).toBe("vendor/first")
    expect(refusal(saved, { reasoning: { effort: "max" } }, NOW + HOUR)).toBe("not-listed")
    vi.setSystemTime(Date.now() + HOUR)
    await publish(t, fingerprint, [])
    expect(await t.run((ctx) => loadProviderCatalog(ctx, "openrouter"))).toEqual([])
    vi.stubEnv("OPENROUTER_API_KEY", "rotated-test-key")
    expect(await t.run((ctx) => loadProviderCatalog(ctx, "openrouter"))).toEqual([])
  })

  test.each(["anthropic", "openai", "openrouter"] as const)("%s key B cannot enable key A's history before B publishes", async (provider) => {
    const t = app()
    const envName = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY" }[provider]
    vi.stubEnv(envName, KEY)
    await t.run(async (ctx) => {
      await ctx.db.insert("cmsOwner", { key: "owner", authId: "admin-1", tokenIdentifier: "admin-1", establishedAt: 1, updatedAt: 1 })
      await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "ai", configVersion: 1 }] })
    })
    await prepareAuthSessions(t, "admin-1")
    const owner = t.withIdentity({ subject: "admin-1" })
    const publishList = async () => {
      const lease = (await start(t, provider)).state!
      const keyFingerprint = lease.attemptKeyFingerprint!
      if (provider === "openrouter") return t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
        models: parseOpenRouterRows({ data: [feedRow("vendor/history")] }), syncedAt: Date.now(), keyFingerprint, attemptAt: lease.lastAttemptAt,
      })
      return t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
        provider, models: provider === "anthropic" ? parseAnthropicModels({ data: [{ id: "claude-haiku-5-5" }] }) : parseOpenAiModels({ data: [{ id: "gpt-6.1-sol" }] }, { includeAll: true }),
        syncedAt: Date.now(), keyFingerprint, attemptAt: lease.lastAttemptAt,
      })
    }
    await connect(t, provider)
    await publishList()
    vi.stubEnv(envName, "key-B")
    await connect(t, provider)
    const lease = (await start(t, provider)).state!
    await t.mutation(internal.cms.vendorModelCatalog.recordFetchFailure, {
      provider, attemptAt: lease.lastAttemptAt, keyFingerprint: lease.attemptKeyFingerprint!, failure: { state: "unreachable", issue: "service-error", statusCode: 500 },
    })
    const status = (await owner.query(api.cms.aiSettings.status, { now: NOW }))!
    expect(status.catalogSync?.[provider].ready).toBe(false)
    expect(status.assistants.every((assistant) => assistant.choices[provider].length === 0 && assistant.defaults[provider] === null)).toBe(true)
    const history = await owner.query(api.cms.aiSettings.providerModels, { provider, now: NOW })
    expect(history).toHaveLength(1)
    expect(history[0]!.selectable).toBe(false)
    expect(await t.run((ctx) => loadProviderCatalog(ctx, provider))).toEqual([])
    await publishList()
    expect((await owner.query(api.cms.aiSettings.status, { now: NOW }))!.catalogSync?.[provider].ready).toBe(true)
    // A failure for the same key keeps its successful snapshot eligible.
    await t.run((ctx) => startCatalogRefresh(ctx, provider, async () => "failed-later", { force: true }))
    const sameKey = (await t.run((ctx) => readSyncState(ctx, provider)))!
    await t.run((ctx) => markCatalogFailure(ctx, sameKey, { state: "unreachable", issue: "service-error", statusCode: 500 }))
    expect((await owner.query(api.cms.aiSettings.status, { now: NOW }))!.catalogSync?.[provider].ready).toBe(true)
  })

  test("public list preserves non-assistant rows, retirement and 14-day New semantics", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    await t.run(async (ctx) => {
      await ctx.db.insert("cmsOwner", { key: "owner", authId: "admin-1", tokenIdentifier: "admin-1", establishedAt: 1, updatedAt: 1 })
      await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "ai", configVersion: 1 }] })
    })
    await prepareAuthSessions(t, "admin-1")
    const fingerprint = await connect(t)
    const attempt = await start(t)
    await t.mutation(internal.cms.openRouterCatalog.publishCatalog, {
      models: parseOpenRouterRows({ data: [
        { ...feedRow("vendor/new"), expiration_date: "2026-12-01" },
        feedRow("vendor/old", (NOW - 14 * 24 * HOUR) / 1000),
        { ...feedRow("vendor/image"), architecture: { output_modalities: ["image"] } },
      ] }, { includeAll: true }),
      syncedAt: NOW, keyFingerprint: fingerprint, attemptAt: attempt.state!.lastAttemptAt,
    })
    const owner = t.withIdentity({ subject: "admin-1" })
    const rows = await owner.query(api.cms.aiSettings.providerModels, { provider: "openrouter", now: NOW })
    expect(rows).toHaveLength(3)
    expect(rows.find((r) => r.model === "vendor/new")).toMatchObject({ isNew: true, retiresAt: Date.UTC(2026, 11, 1), efforts: ["low", "max"], providerDefault: "max" })
    expect(rows.find((r) => r.model === "vendor/old")?.isNew).toBe(false)
    expect(rows.find((r) => r.model === "vendor/image")?.selectable).toBe(false)
    await expect(t.query(api.cms.aiSettings.providerModels, { provider: "openrouter" })).rejects.toThrow()
  })
})


describe("catalog action HTTP seams", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
    vi.setSystemTime(NOW)
  })

  test.each(["anthropic", "openai"] as const)("%s key checks and complete model lists use the same explicit origin", async (provider) => {
    const t = app()
    vi.stubEnv(provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY", KEY)
    vi.stubEnv("AI_PROVIDER_BASE_URL_OVERRIDE", JSON.stringify({ [provider]: "http://localhost:3912" }))
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      urls.push(String(input))
      return Response.json({ data: [{ id: provider === "anthropic" ? "claude-model" : "gpt-model", created: NOW / 1000 }] })
    }))
    const attempt = await start(t, provider)
    expect(await t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider, attemptAt: attempt.state!.lastAttemptAt }))
      .toMatchObject({ status: "published", count: 1 })
    expect(urls).toHaveLength(2)
    expect(urls.every((url) => url.startsWith("http://localhost:3912/v1/models"))).toBe(true)
    expect(await t.run((ctx) => readRuntimeProviderConnection(ctx, provider))).toMatchObject({ state: "connected" })
    expect(await t.run((ctx) => loadProviderCatalog(ctx, provider))).toHaveLength(1)
  })

  test("uses the keyed loopback list and exposes a manual list failure immediately", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    vi.stubEnv("AI_PROVIDER_BASE_URL_OVERRIDE", '{"openrouter":"http://127.0.0.1:3912"}')
    const calls: { url: string; authorization: string | null }[] = []
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      calls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") })
      return String(input).endsWith("/key") ? Response.json({ data: {} })
        : Response.json({ error: { message: "private-provider-body" } }, { status: 403 })
    }))
    const attempt = await start(t)
    await t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider: "openrouter", attemptAt: attempt.state!.lastAttemptAt })
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:3912/api/v1/key", "http://127.0.0.1:3912/api/v1/models/user?output_modalities=all",
    ])
    expect(calls.every((call) => call.authorization === `Bearer ${KEY}`)).toBe(true)
    expect(await t.run((ctx) => readSyncState(ctx, "openrouter"))).toMatchObject({ status: "failed", issue: "access-refused", statusCode: 403 })
    const status = await t.run((ctx) => readRuntimeProviderConnection(ctx, "openrouter"))
    expect(status).toMatchObject({ state: "refused", issue: "access-refused", statusCode: 403 })
    expect(JSON.stringify(status)).not.toContain("private-provider-body")
    expect((await start(t)).result.outcome).toBe("scheduled")
  })

  test("a failed key check never fetches models or publishes bundled data", async () => {
    const t = app()
    vi.stubEnv("OPENROUTER_API_KEY", KEY)
    const fetch = vi.fn(async () => Response.json({ error: { message: "rejected" } }, { status: 401 }))
    vi.stubGlobal("fetch", fetch)
    const attempt = await start(t)
    await t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider: "openrouter", attemptAt: attempt.state!.lastAttemptAt })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await t.run((ctx) => loadProviderCatalog(ctx, "openrouter"))).toEqual([])
    expect(await t.run((ctx) => readSyncState(ctx, "openrouter"))).toMatchObject({ status: "failed", statusCode: 401 })
  })
})
