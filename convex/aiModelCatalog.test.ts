/// <reference types="vite/client" />
import actionRetrierTest from "@convex-dev/action-retrier/test"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import {
  convexTestWithAuth as convexTest,
  prepareAuthSessions,
} from "../test-utils/convexAuthFixtures"
import { DIRECT_PRICES } from "../lib/ai/price-quote"
import { api, internal } from "./_generated/api"
import { loadCatalogModels, loadProviderCatalog } from "./lib/aiCatalog"
import { hashOwnerClaim } from "./lib/ownerClaim"
import schema from "./schema"
import crons from "./crons"
import { createTestAccounting } from "@/lib/ai/accounting.testFixtures"
import { executeGeneration } from "../lib/ai/execute-generation"
import { catalogFromEntries } from "../lib/ai/model-catalog"
import { taskProfileTuple, defaultTupleFor, ASSISTANT_PROFILES } from "../lib/ai/task-profiles"
import type { ApiModelTuple } from "../lib/ai/execution-contract"
import { resolveAssistantRuntimeTuple } from "./lib/ai"
import type { RunId } from "@convex-dev/action-retrier"
import { refusal } from "../lib/ai/model-catalog"
import { BLOCK_CREATOR_PROFILES, TASK_PROFILE_REQUIREMENTS } from "../lib/ai/task-profiles"
import { resolveBlockCreatorSelection } from "../lib/blocks/authoring/creator-selection"
import { resolveLocalApiTuple } from "../scripts/lib/ai-api-engine"
import { refreshDue } from "./cms/vendorModelCatalog"
import { KEY_REFUSED_MESSAGE, startCatalogRefresh, readSyncState } from "./lib/catalogRefresh"
import { beginProviderCheck, finishProviderCheck } from "./lib/providerConnection"

/** A configured fixture records the owner's choices; a checked key alone is insufficient. */
const savedFixtureAssistants = (provider: "openai" | "anthropic" | "openrouter") => ({
  writing: { tuple: taskProfileTuple(provider, "editorial-copy") },
  pageCreator: { tuple: taskProfileTuple(provider, "page-creation") },
  translation: { tuple: taskProfileTuple(provider, "mechanical-translation") },
  help: { tuple: taskProfileTuple(provider, "grounded-help") },
})

const modules = import.meta.glob("./**/*.ts")

const ANTHROPIC_URL = "https://api.anthropic.com/v1/models"
const OPENAI_URL = "https://api.openai.com/v1/models"
const OPENROUTER_URL = "https://openrouter.ai/api/v1/models/user?output_modalities=all"
const ANTHROPIC_KEY = "anthropic-key-sentinel"
const OPENAI_KEY = "openai-key-sentinel"
const NOW = 1_800_000_000_000
const DAY = 24 * 60 * 60 * 1_000

test("no cron refreshes AI model lists or detects provider key changes", () => {
  const registered = (crons as unknown as { crons: Record<string, { name: string }> }).crons
  expect(Object.values(registered).filter(({ name }) =>
    name.startsWith("cms/vendorModelCatalog:") || name.startsWith("cms/openRouterCatalog:"))).toEqual([])
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  vi.stubEnv("ANTHROPIC_API_KEY", "")
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.stubEnv("OPENROUTER_API_KEY", "")
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; init?: RequestInit }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      return url === "https://openrouter.ai/api/v1/key" ? json({ data: {} }) : handler(url, init)
    })
  )
  return calls
}

function anthropicRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    display_name: `Name ${id}`,
    line: "opus",
    created_at: "2026-10-01T00:00:00Z",
    max_input_tokens: 200_000,
    max_tokens: 64_000,
    lifecycle: "active",
    capabilities: {
      image_input: { supported: true },
      pdf_input: { supported: true },
      structured_outputs: { supported: true },
      effort: {
        supported: true,
        low: { supported: true },
        medium: { supported: true },
        high: { supported: true },
      },
    },
    ...extra,
  }
}

function openAiRow(id: string, extra: Record<string, unknown> = {}) {
  return { id, object: "model", created: 1_790_000_000, owned_by: "openai", ...extra }
}

function openRouterFeedRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    created: 1_790_000_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    reasoning: { supported_efforts: ["low", "medium", "high"], default_effort: "medium" },
    supported_parameters: ["reasoning", "structured_outputs"],
    pricing: { prompt: "0.000002", completion: "0.00001" },
    ...extra,
  }
}

async function seedOwner(t: ReturnType<typeof convexTest>) {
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

function app() {
  const t = convexTest(schema, modules)
  actionRetrierTest.register(t)
  rateLimiterTest.register(t)
  return t
}

async function vendorRows(t: ReturnType<typeof app>, provider: string) {
  return t.run(async (ctx) =>
    (await ctx.db.query("aiVendorModels").take(1000)).filter(
      (row) => row.provider === provider
    )
  )
}

async function syncRow(t: ReturnType<typeof app>, key: string) {
  return t.run(async (ctx) =>
    (await ctx.db.query("openRouterCatalogSync").take(10)).find(
      (row) => row.key === key
    )
  )
}

/** Start a real key-fenced lease. The caller owns the fixture key. */
async function startAttempt(t: ReturnType<typeof app>, provider: "anthropic" | "openai" | "openrouter", attemptAt: number) {
  vi.setSystemTime(attemptAt)
  return t.run(async (ctx) => {
    const result = await startCatalogRefresh(ctx, provider, async () => "fixture-refresh", { force: true })
    if (result.outcome !== "scheduled") throw new Error(`Fixture refresh: ${result.outcome}`)
    return (await readSyncState(ctx, provider))!.lastAttemptAt
  })
}
async function checkConnected(t: ReturnType<typeof app>, provider: "anthropic" | "openai" | "openrouter") {
  await t.run(async (ctx) => {
    const started = await beginProviderCheck(ctx, provider)
    if (!started?.keyFingerprint) throw new Error("Missing fixture key")
    await finishProviderCheck(ctx, { provider, ...started, check: { state: "authenticated", method: "api-key" } })
  })
}
async function fetchVendor(t: ReturnType<typeof app>, provider: "anthropic" | "openai" | "openrouter", attemptAt = NOW) {
  const actualAttemptAt = await startAttempt(t, provider, attemptAt)
  return t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider, attemptAt: actualAttemptAt })
}
async function publishVendor(
  t: ReturnType<typeof app>,
  args: { provider: "anthropic" | "openai"; models: { provider: "anthropic" | "openai"; modelId: string }[]; syncedAt: number; keyFingerprint: string }
) {
  const attemptAt = await startAttempt(t, args.provider, args.syncedAt)
  return t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, { ...args, attemptAt })
}

describe("Anthropic list", () => {
  test("B623: Anthropic model list sends lifecycle[] and follows after_id across two pages", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_KEY)
    const calls = stubFetch((url) => {
      if (url.includes("after_id=a2"))
        return json({ data: [anthropicRow("c3")], has_more: false, last_id: "c3" })
      return json({
        data: [anthropicRow("a1"), anthropicRow("a2")],
        has_more: true,
        last_id: "a2",
      })
    })
    const t = app()
    const result = await fetchVendor(t, "anthropic")
    expect(result).toEqual({ status: "published", count: 3 })
    expect(calls).toHaveLength(3)
    const first = new URL(calls[1]!.url)
    expect(first.origin + first.pathname).toBe(ANTHROPIC_URL)
    expect(first.searchParams.get("limit")).toBe("1000")
    expect(first.searchParams.getAll("lifecycle[]")).toEqual([
      "active",
      "deprecated",
      "retired",
    ])
    const headers = calls[1]!.init?.headers as Record<string, string>
    expect(headers["x-api-key"]).toBe(ANTHROPIC_KEY)
    expect(headers["anthropic-version"]).toBe("2026-10-21")
    const rows = await vendorRows(t, "anthropic")
    expect(rows.map((row) => row.modelId).sort()).toEqual(["a1", "a2", "c3"])
    expect(rows[0]!.efforts).toEqual(["low", "medium", "high"])
    // Only a fingerprint is stored, never the key.
    const sync = await syncRow(t, "anthropic")
    expect(sync?.keyFingerprint).toBe(await hashOwnerClaim(ANTHROPIC_KEY))
    expect(JSON.stringify(sync)).not.toContain(ANTHROPIC_KEY)
    expect(sync?.status).toBe("success")
  })

  test("records a safe failure for a list needing more than three pages", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_KEY)
    let n = 0
    stubFetch(() => {
      n += 1
      return json({ data: [anthropicRow(`m${n}`)], has_more: true, last_id: `m${n}` })
    })
    const t = app()
    await expect(
      fetchVendor(t, "anthropic")
     ).resolves.toEqual({ status: "failed" })
    expect(n).toBe(4)
    expect(await vendorRows(t, "anthropic")).toHaveLength(0)
  })
})

describe("OpenAI list", () => {
  test("retains all vendor rows for display and keeps lifecycle facts", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const calls = stubFetch(() =>
      json({
        data: [
          openAiRow("gpt-7-sol"),
          openAiRow("gpt-6-sol-pro"),
          openAiRow("gpt-7-realtime"),
          openAiRow("ft:gpt-7-sol:acme"),
          openAiRow("text-embedding-9"),
          openAiRow("gpt-5-old", { shutdown_date: "2020-01-01" }),
          openAiRow("gpt-7-third", { owned_by: "someone-else" }),
        ],
      })
    )
    const t = app()
    const result = await fetchVendor(t, "openai")
    expect(result).toEqual({ status: "published", count: 7 })
    expect(calls[0]!.url).toBe(OPENAI_URL)
    expect(new Headers(calls[0]!.init?.headers).get("authorization")).toBe(
      `Bearer ${OPENAI_KEY}`
    )
    const rows = await vendorRows(t, "openai")
    expect(rows.map((row) => row.modelId).sort()).toEqual(["ft:gpt-7-sol:acme", "gpt-5-old", "gpt-6-sol-pro", "gpt-7-realtime", "gpt-7-sol", "gpt-7-third", "text-embedding-9"])
    expect(rows.find((row) => row.modelId === "gpt-5-old")?.lifecycle).toBe("retired")
    expect(rows.find((row) => row.modelId === "gpt-7-sol")?.lifecycle).toBe("active")
  })
})

describe("failures keep the last good snapshot", () => {
  test("401 records 'key refused', publishes nothing and does not throw", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    stubFetch(() => json({ error: { message: OPENAI_KEY } }, 401))
    const t = app()
    const result = await fetchVendor(t, "openai")
    expect(result).toEqual({ status: "refused" })
    const sync = await syncRow(t, "openai")
    expect(sync?.status).toBe("failed")
    expect(sync?.error).toBe("key refused")
    expect(await vendorRows(t, "openai")).toHaveLength(0)
  })

  test("500 records a safe busy failure and retains rows", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    await publishVendor(t, {
      provider: "openai",
      models: [{ provider: "openai", modelId: "gpt-7-sol" }],
      syncedAt: NOW,
      keyFingerprint: await hashOwnerClaim(OPENAI_KEY),
    })
    stubFetch(() => json({ detail: `secret ${OPENAI_KEY}` }, 500))
    const error = await fetchVendor(t, "openai", NOW + 1).catch((e: Error) => e)
    expect(error).toEqual({ status: "failed" })
    expect(await syncRow(t, "openai")).toMatchObject({ status: "failed", issue: "busy", statusCode: 500 })
    expect(String(error)).not.toContain(OPENAI_KEY)
    expect(String(error)).not.toContain("secret")
    const rows = await vendorRows(t, "openai")
    expect(rows.map((row) => row.modelId)).toEqual(["gpt-7-sol"])
    expect(rows[0]!.absentSince).toBeUndefined()
  })

  test("no key: nothing is fetched and nothing fails", async () => {
    const calls = stubFetch(() => json({ data: [] }))
    const t = app()
    for (const provider of ["anthropic", "openai"] as const) {
      await expect(
        t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider, attemptAt: NOW })
      ).resolves.toEqual({ status: "stale" })
    }
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    await t.action(internal.cms.vendorModelCatalog.enqueueDailyRefresh, {})
    expect(calls).toHaveLength(0)
    expect(await syncRow(t, "anthropic")).toBeFalsy()
    expect(await syncRow(t, "openai")).toBeFalsy()
  })

  test("background entry points never initialize or retry lists even with a configured or changed key", async () => {
    const calls = stubFetch(() => json({ data: [] }))
    const t = app()
    for (const key of [OPENAI_KEY, "changed-test-key"]) {
      vi.stubEnv("OPENAI_API_KEY", key)
      await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
      await t.action(internal.cms.vendorModelCatalog.enqueueDailyRefresh, {})
      for (const trigger of ["hourly", "daily"] as const) {
        await t.mutation(internal.cms.vendorModelCatalog.startVendorRefreshes, {
          trigger, keys: [{ provider: "openai", keyFingerprint: await hashOwnerClaim(key) }],
        })
      }
      expect(await syncRow(t, "openai")).toBeNull()
    }
    expect(calls).toHaveLength(0)
  })

  test("a legitimate empty list replaces the snapshot", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    await expect(
      publishVendor(t, {
        provider: "openai",
        models: [],
        syncedAt: NOW,
        keyFingerprint: await hashOwnerClaim(OPENAI_KEY),
      })
    ).resolves.toBe(0)
  })
})

describe("publishing rules", () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      provider: "openai" as const,
      modelId: `gpt-7-m${i}`,
    }))

  test("complete small lists replace large snapshots under the current key", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    const fingerprint = await hashOwnerClaim(OPENAI_KEY)
    const publish = (count: number, syncedAt: number) => publishVendor(t, {
      provider: "openai", models: ids(count), syncedAt, keyFingerprint: fingerprint,
    })
    await publish(10, NOW)
    await expect(publish(4, NOW + DAY)).resolves.toBe(4)
    const rows = await vendorRows(t, "openai")
    expect(rows.filter((row) => row.absentSince === undefined)).toHaveLength(4)
    expect(rows.filter((row) => row.absentSince === NOW + DAY)).toHaveLength(6)
    await expect(publish(0, NOW + 2 * DAY)).resolves.toBe(0)
    expect((await vendorRows(t, "openai")).every((row) => row.absentSince !== undefined)).toBe(true)
  })

  test("missing rows get absentSince, reappear cleared, old tombstones are deleted", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const fingerprint = await hashOwnerClaim(OPENAI_KEY)
    const t = app()
    const publish = (modelIds: string[], syncedAt: number) =>
      publishVendor(t, {
        provider: "openai",
        models: modelIds.map((modelId) => ({ provider: "openai" as const, modelId })),
        syncedAt,
        keyFingerprint: fingerprint,
      })
    await publish(["gpt-7-a", "gpt-7-b"], NOW)
    await publish(["gpt-7-a"], NOW + DAY)
    let rows = await vendorRows(t, "openai")
    expect(rows.find((row) => row.modelId === "gpt-7-b")?.absentSince).toBe(NOW + DAY)
    expect(rows.find((row) => row.modelId === "gpt-7-a")?.absentSince).toBeUndefined()

    await publish(["gpt-7-a", "gpt-7-b"], NOW + 2 * DAY)
    rows = await vendorRows(t, "openai")
    expect(rows.find((row) => row.modelId === "gpt-7-b")?.absentSince).toBeUndefined()

    await publish(["gpt-7-a"], NOW + 3 * DAY)
    // Still a tombstone just inside 180 days, deleted just beyond.
    await publish(["gpt-7-a"], NOW + 3 * DAY + 179 * DAY)
    expect(await vendorRows(t, "openai")).toHaveLength(2)
    await publish(["gpt-7-a"], NOW + 3 * DAY + 181 * DAY)
    expect((await vendorRows(t, "openai")).map((row) => row.modelId)).toEqual([
      "gpt-7-a",
    ])
  })

  test("only an explicit model check starts a refresh after key changes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    stubFetch(() => json({ data: [] }, 500))
    const t = app()
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    expect(await syncRow(t, "openai")).toBeNull()
    await t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {})
    const first = await syncRow(t, "openai")
    expect(first?.status).toBe("running")
    // Lock holds: a second tick starts nothing.
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    expect((await syncRow(t, "openai"))?.runId).toBe(first?.runId)

    // After a success with this key, the hourly tick does nothing.
    await t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
      provider: "openai",
      models: ids(1),
      syncedAt: NOW,
      keyFingerprint: await hashOwnerClaim(OPENAI_KEY),
      attemptAt: first!.lastAttemptAt,
    })
    const done = await syncRow(t, "openai")
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    expect((await syncRow(t, "openai"))?.runId).toBe(done?.runId)
    expect((await syncRow(t, "openai"))?.status).toBe("success")

    // A new key changes the fingerprint.
    vi.stubEnv("OPENAI_API_KEY", "another-key")
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    expect(await syncRow(t, "openai")).toEqual(done)
    await t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {})
    const after = await syncRow(t, "openai")
    expect(after?.status).toBe("running")
    expect(after?.runId).not.toBe(done?.runId)
  })
})

// Round-1 review guards for the vendor lists (AI-MODELS-1b fix F).
describe("review 1b guards: vendor list storage and refresh", () => {
  const ids = (n: number, prefix = "gpt-7-m") =>
    Array.from({ length: n }, (_, i) => ({ provider: "openai" as const, modelId: `${prefix}${i}` }))

  test("#5 repeated turnover at the cap keeps refreshing; listed rows stay readable", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const fingerprint = await hashOwnerClaim(OPENAI_KEY)
    const t = app()
    await checkConnected(t, "openai")
    for (let n = 0; n < 4; n += 1) {
      await expect(
        publishVendor(t, { provider: "openai", models: ids(500, `gpt-7-t${n}-`), syncedAt: NOW + n * DAY, keyFingerprint: fingerprint })
      ).resolves.toBe(500)
      const rows = await vendorRows(t, "openai")
      expect(rows.length).toBeLessThanOrEqual(1000)
      expect(rows.filter((row) => row.absentSince === undefined).every((row) => row.modelId.startsWith(`gpt-7-t${n}-`))).toBe(true)
    }
    // The newest turnover is kept; older tombstones went first, before 180 days.
    const tombstones = (await vendorRows(t, "openai")).filter((row) => row.absentSince !== undefined)
    expect(tombstones).toHaveLength(500)
    expect(tombstones.every((row) => row.modelId.startsWith("gpt-7-t2-"))).toBe(true)
    // An overflow left by older code (more than 2 x 500 stored) also recovers.
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i += 1) {
        await ctx.db.insert("aiVendorModels", { provider: "openai", modelId: `gpt-7-old${i}`, lifecycle: "active", absentSince: NOW - DAY, syncedAt: NOW - DAY })
      }
    })
    await expect(
      publishVendor(t, { provider: "openai", models: ids(500, "gpt-7-t4-"), syncedAt: NOW + 4 * DAY, keyFingerprint: fingerprint })
    ).resolves.toBe(500)
    expect((await vendorRows(t, "openai")).length).toBeLessThanOrEqual(1000)
    const listed = (await t.run((ctx) => loadProviderCatalog(ctx, "openai"))).filter((entry) => entry.listed === "live")
    expect(listed).toHaveLength(500)
  })

  test("#6 K1 lists 20, K2 is refused, then K2 lists 5: published, not a same-key shrink", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    stubFetch(() => json({}, 500))
    vi.stubEnv("OPENAI_API_KEY", "catalog-k1")
    const k1 = await hashOwnerClaim("catalog-k1"), k2 = await hashOwnerClaim("catalog-k2")
    const t = app()
    await publishVendor(t, { provider: "openai", models: ids(20), syncedAt: NOW, keyFingerprint: k1 })
    vi.stubEnv("OPENAI_API_KEY", "catalog-k2")
    await startAttempt(t, "openai", NOW + DAY)
    await expect(
      t.mutation(internal.cms.vendorModelCatalog.recordKeyRefused, { provider: "openai", keyFingerprint: k2, attemptAt: NOW + DAY })
    ).resolves.toBe(true)
    const refused = (await syncRow(t, "openai"))!
    expect(refused).toMatchObject({ status: "failed", error: "key refused", keyFingerprint: k1, refusedKeyFingerprint: k2 })
    // Background refreshes are inert; the owner's button retries a refused key.
    expect(refreshDue(refused, k2, "hourly")).toBe(false)
    expect(refreshDue(refused, k2, "daily")).toBe(false)
    expect(refreshDue(refused, k2, "owner")).toBe(true)
    expect(refreshDue(refused, "k3", "hourly")).toBe(false)
    await t.mutation(internal.cms.vendorModelCatalog.startVendorRefreshes, {
      trigger: "owner",
      keys: [{ provider: "openai", keyFingerprint: k2 }],
    })
    const running = (await syncRow(t, "openai"))!
    // The lock's whole-row replace keeps both fingerprints.
    expect(running).toMatchObject({ status: "running", keyFingerprint: k1, refusedKeyFingerprint: k2 })
    vi.setSystemTime(NOW + 2 * DAY)
    await expect(
      t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
        provider: "openai", models: ids(5), syncedAt: NOW + 2 * DAY, keyFingerprint: k2, attemptAt: running.lastAttemptAt,
      })
    ).resolves.toBe(5)
    const after = (await syncRow(t, "openai"))!
    expect(after).toMatchObject({ status: "success", keyFingerprint: k2 })
    expect(after.refusedKeyFingerprint).toBeUndefined()
  })

  test("#6 a legacy refused row (refused key in keyFingerprint) is read as refused, with no list key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "catalog-k1")
    const k1 = await hashOwnerClaim("catalog-k1"), k2 = await hashOwnerClaim("catalog-k2")
    const t = app()
    await publishVendor(t, { provider: "openai", models: ids(20), syncedAt: NOW, keyFingerprint: k1 })
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("openRouterCatalogSync").withIndex("by_key", (q) => q.eq("key", "openai")).unique())!
      await ctx.db.patch("openRouterCatalogSync", row._id, { status: "failed", error: "key refused", keyFingerprint: k2 })
    })
    const legacy = (await syncRow(t, "openai"))!
    expect(refreshDue(legacy, k2, "hourly")).toBe(false)
    expect(refreshDue(legacy, k2, "daily")).toBe(false)
    vi.stubEnv("OPENAI_API_KEY", "catalog-k2")
    await expect(
      publishVendor(t, { provider: "openai", models: ids(5), syncedAt: NOW + DAY, keyFingerprint: k2 })
    ).resolves.toBe(5)
  })

  test("#8 a mismatched publish fingerprint leaves the current lease and rows unchanged", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    const attemptAt = await startAttempt(t, "openai", NOW)
    const before = await syncRow(t, "openai")
    expect(await t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
      provider: "openai", models: ids(1), attemptAt, syncedAt: NOW, keyFingerprint: "wrong-fingerprint",
    })).toBeNull()
    expect(await syncRow(t, "openai")).toEqual(before)
    expect(await vendorRows(t, "openai")).toEqual([])
  })

  test("#8 retired background entry points stay inert alongside an explicit owner run", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    stubFetch(() => json({}, 500))
    const t = app()
    await Promise.all([
      t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {}),
      t.action(internal.cms.vendorModelCatalog.enqueueDailyRefresh, {}),
      t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {}),
    ])
    const first = (await syncRow(t, "openai"))!
    expect(first.status).toBe("running")
    for (const entry of [
      internal.cms.vendorModelCatalog.ensureVendorRefresh,
      internal.cms.vendorModelCatalog.enqueueDailyRefresh,
      internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner,
    ]) {
      await t.action(entry, {})
      expect((await syncRow(t, "openai"))!.runId).toBe(first.runId)
    }
    expect(await syncRow(t, "anthropic")).toBeFalsy()
  })

  test("#8 key rotation between detection and fetch refuses the stale attempt", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    stubFetch(() => json({ data: [openAiRow("gpt-7-sol")] }))
    const t = app()
    await t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {})
    const started = (await syncRow(t, "openai"))!
    vi.stubEnv("OPENAI_API_KEY", "a-newer-key")
    await expect(
      t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider: "openai", attemptAt: started.lastAttemptAt })
    ).resolves.toEqual({ status: "stale" })
    expect(await vendorRows(t, "openai")).toEqual([])
    await t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {})
    const current = (await syncRow(t, "openai"))!
    await expect(t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider: "openai", attemptAt: current.lastAttemptAt })).resolves.toEqual({ status: "published", count: 1 })
    expect((await syncRow(t, "openai"))!.keyFingerprint).toBe(await hashOwnerClaim("a-newer-key"))
  })

  test("#8 a stale run writes nothing after a newer publish: refusal, publish and completion", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    const stale = NOW
    const newer = NOW + 2 * 60 * 60 * 1_000
    await startAttempt(t, "openai", stale)
    // The lock expired and a newer run started and published.
    await publishVendor(t, { provider: "openai", models: ids(3), syncedAt: newer, keyFingerprint: await hashOwnerClaim(OPENAI_KEY) })
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("openRouterCatalogSync").withIndex("by_key", (q) => q.eq("key", "openai")).unique())!
      await ctx.db.patch("openRouterCatalogSync", row._id, { runId: "run-new" })
    })
    const before = (await syncRow(t, "openai"))!
    stubFetch(() => json({}, 401))
    await expect(
      t.action(internal.cms.vendorModelCatalog.fetchAndPublish, { provider: "openai", attemptAt: stale })
    ).resolves.toEqual({ status: "stale" })
    await expect(
      t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
        provider: "openai", models: ids(1, "gpt-7-stale"), syncedAt: newer + 1, keyFingerprint: "k-old", attemptAt: stale,
      })
    ).resolves.toBeNull()
    await t.mutation(internal.cms.vendorModelCatalog.recordRefreshResult, {
      runId: "run-old" as RunId,
      result: { type: "failed", error: "old run failed" },
    })
    expect(await syncRow(t, "openai")).toEqual(before)
    expect((await vendorRows(t, "openai")).map((row) => row.modelId).sort()).toEqual(["gpt-7-m0", "gpt-7-m1", "gpt-7-m2"])
  })

  test("#8 a refused key: hourly and daily skip it, the owner's button retries it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval", "setImmediate"] })
    vi.setSystemTime(NOW)
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    stubFetch(() => json({}, 500))
    const t = app()
    await t.run(async (ctx) => {
      await ctx.db.insert("openRouterCatalogSync", {
        key: "openai", status: "failed", lastAttemptAt: NOW, lastFailureAt: NOW,
        error: "key refused", refusedKeyFingerprint: await hashOwnerClaim(OPENAI_KEY),
      })
    })
    await t.action(internal.cms.vendorModelCatalog.ensureVendorRefresh, {})
    expect((await syncRow(t, "openai"))!.status).toBe("failed")
    await t.action(internal.cms.vendorModelCatalog.enqueueDailyRefresh, {})
    expect((await syncRow(t, "openai"))!.status).toBe("failed")
    await t.action(internal.cms.vendorModelCatalog.refreshVendorCatalogsForOwner, {})
    expect((await syncRow(t, "openai"))!.status).toBe("running")
  })
})

describe("OpenRouter refresh", () => {
  test("retains :batch and aliases as unselectable rows with feed facts", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "catalog-router-key")
    stubFetch((url) => {
      expect(url).toBe(OPENROUTER_URL)
      return json({
        data: [
          openRouterFeedRow("openai/gpt-7-sol", {
            expiration_date: "2027-01-31",
            context_length: 400_000,
            top_provider: { max_completion_tokens: 128_000 },
            reasoning: {
              supported_efforts: ["low", "medium", "high", "minimal-ish"],
              default_effort: "high",
              mandatory: false,
            },
          }),
          openRouterFeedRow("openai/gpt-7-sol:batch"),
          openRouterFeedRow("~openai/gpt-latest"),
          openRouterFeedRow("openai/gpt-chat-latest"),
          openRouterFeedRow("acme/aliased", { alias_target: "acme/real" }),
        ],
      })
    })
    const t = app()
    const result = await fetchVendor(t, "openrouter")
    expect(result).toEqual({ status: "published", count: 5 })
    const rows = await t.run((ctx) => ctx.db.query("openRouterCatalogModels").take(10))
    expect(rows.map((row) => row.modelId)).toContain("openai/gpt-7-sol")
    expect(rows.filter((row) => row.aliasOrBatch)).toHaveLength(4)
    expect(rows.find((row) => row.modelId === "openai/gpt-7-sol")).toMatchObject({
      releasedAt: 1_790_000_000_000,
      expiresAt: Date.parse("2027-01-31T00:00:00Z"),
      vendorEfforts: ["low", "medium", "high"],
      defaultEffort: "high",
      reasoningMandatory: false,
      hasReasoning: true,
      contextLength: 400_000,
      maxOutputTokens: 128_000,
      ceilingInputPerM: 2,
      ceilingOutputPerM: 10,
    })
  })

  test("a row stored before the new fields existed still validates", async () => {
    const t = app()
    await t.run(async (ctx) => {
      await ctx.db.insert("openRouterCatalogModels", {
        modelId: "old/model",
        name: "Old",
        inputModalities: ["text"],
        structuredOutput: false,
        reasoningEfforts: [],
        syncedAt: 1,
      })
      await ctx.db.insert("openRouterCatalogSync", {
        key: "openrouter",
        status: "success",
        lastAttemptAt: 1,
      })
    })
    expect(await t.run((ctx) => ctx.db.query("openRouterCatalogModels").take(2))).toHaveLength(1)
  })
})

describe("refreshModelCatalogs", () => {
  test("is owner-only, module-gated, single-flight and cools down from success for one hour", async () => {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    const t = app()
    await seedOwner(t)
    await prepareAuthSessions(t, "admin-1")
    const as = (subject: string) => t.withIdentity({ subject, email: `${subject}@example.test` })
    await expect(t.mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, {})).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(as("editor-1").mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, {})).rejects.toThrow(/CMS_OWNER_REQUIRED/)
    expect(await as("admin-1").mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, {})).toEqual({
      outcome: "scheduled", providers: [
        { provider: "anthropic", outcome: "missing" }, { provider: "openrouter", outcome: "missing" }, { provider: "openai", outcome: "scheduled" },
      ],
    })
    expect(await as("admin-1").mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, { provider: "openai" })).toMatchObject({ outcome: "running" })
    const started = (await syncRow(t, "openai"))!
    await t.mutation(internal.cms.vendorModelCatalog.publishVendorCatalog, {
      provider: "openai", models: [{ provider: "openai", modelId: "gpt-7-sol" }],
      syncedAt: NOW, attemptAt: started.lastAttemptAt, keyFingerprint: await hashOwnerClaim(OPENAI_KEY),
    })
    expect(await as("admin-1").mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, { provider: "openai" })).toEqual({
      outcome: "tooRecent", providers: [{ provider: "openai", outcome: "tooRecent", nextRefreshAt: NOW + 3_600_000 }],
    })
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, { enabledModules: [] })
    })
    await expect(as("admin-1").mutation(api.cms.vendorModelCatalog.refreshModelCatalogs, {})).rejects.toThrow(/CMS_MODULE_DISABLED/)
  })
  test("status exposes each provider's last failure without changing key refusal", async () => {
    const t = app()
    await seedOwner(t)
    await prepareAuthSessions(t, "admin-1")
    await t.run(async (ctx) => {
      await ctx.db.insert("openRouterCatalogSync", {
        key: "anthropic", status: "failed", lastAttemptAt: NOW,
        lastFailureAt: NOW, error: KEY_REFUSED_MESSAGE,
      })
      await ctx.db.insert("openRouterCatalogSync", {
        key: "openai", status: "success", lastAttemptAt: NOW,
        lastSuccessAt: NOW, lastFailureAt: NOW - DAY,
      })
    })
    const owner = t.withIdentity({ subject: "admin-1", email: "admin-1@example.test" })
    const status = (await owner.query(api.cms.aiSettings.status, { now: NOW }))!
    const catalogSync = status.catalogSync!
    expect(catalogSync.anthropic).toMatchObject({ lastFailureAt: NOW, keyRefused: true })
    expect(catalogSync.openai).toMatchObject({
      lastFailureAt: NOW - DAY, lastSuccessAt: NOW, keyRefused: false,
    })
    expect(catalogSync.openrouter).not.toHaveProperty("lastFailureAt")
  })
})

describe("loaders", () => {
  async function seedLists(t: ReturnType<typeof app>) {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    vi.stubEnv("OPENROUTER_API_KEY", "catalog-router-key")
    await checkConnected(t, "openai")
    await checkConnected(t, "openrouter")
    await t.run(async (ctx) => {
      for (const key of ["openai", "openrouter"] as const) {
        await ctx.db.insert("openRouterCatalogSync", {
          key, keyFingerprint: await hashOwnerClaim(key === "openai" ? OPENAI_KEY : "catalog-router-key"),
          status: "success",
          lastAttemptAt: NOW,
          lastSuccessAt: NOW,
        })
      }
      for (const modelId of ["gpt-5.6-sol", "gpt-7-sol", "gpt-7-bare"]) {
        await ctx.db.insert("aiVendorModels", {
          provider: "openai",
          modelId,
          lifecycle: "active",
          releasedAt: NOW - DAY,
          syncedAt: NOW,
        })
      }
      const row = {
        name: "OpenAI: Test",
        inputModalities: ["text" as const],
        structuredOutput: true,
        reasoningEfforts: ["high" as const, "medium" as const, "low" as const],
        hasReasoning: true,
        vendorEfforts: ["low" as const, "medium" as const, "high" as const],
        defaultEffort: "medium" as const,
        ceilingInputPerM: 3,
        ceilingOutputPerM: 12,
        syncedAt: NOW,
      }
      await ctx.db.insert("openRouterCatalogModels", { ...row, modelId: "openai/gpt-7-sol" })
      // OpenRouter shows a different (higher) price for a committed model.
      await ctx.db.insert("openRouterCatalogModels", {
        ...row,
        modelId: "openai/gpt-5.6-sol",
        ceilingInputPerM: 4.4,
        ceilingOutputPerM: 22,
      })
    })
  }

  test("committed price wins; a new OpenAI model gets the OpenRouter ceiling", async () => {
    const t = app()
    await seedLists(t)
    const entries = await t.run((ctx) =>
      loadCatalogModels(ctx, [
        { provider: "openai", model: "gpt-5.6-sol" },
        { provider: "openai", model: "gpt-7-sol" },
        { provider: "openai", model: "gpt-7-bare" },
        { provider: "openai", model: "gpt-7-sol" },
      ])
    )
    expect(entries).toHaveLength(3)
    const [committed, fresh, bare] = entries
    expect(committed).toMatchObject({ priceSource: "committed", listed: "live" })
    expect(committed!.price).toEqual(DIRECT_PRICES["openai:gpt-5.6-sol"])
    expect(fresh).toMatchObject({
      priceSource: "openrouter",
      capabilitySource: "openrouter",
      listed: "live",
    })
    expect(fresh!.price?.outputPerM).toBe(12_000_000)
    expect(fresh!.price?.revision).toBe(`openrouter-${NOW}`)
    // Listed by OpenAI but unknown to OpenRouter: no capability, no price.
    expect(bare).toMatchObject({ capabilitySource: "none", listed: "live" })
    expect(bare!.price).toBeUndefined()

    const all = await t.run((ctx) => loadProviderCatalog(ctx, "openai"))
    expect(all.map((entry) => entry.model)).toEqual(
      expect.arrayContaining(["gpt-7-sol", "gpt-5.6-sol", "gpt-7-bare"])
    )
    // Committed models the live list no longer carries are marked absent.
    expect(all.map((entry) => entry.model).sort()).toEqual(["gpt-5.6-sol", "gpt-7-bare", "gpt-7-sol"])
  })

  test("without a successful keyed snapshot no provider offers bundled choices", async () => {
    const t = app()
    for (const provider of ["openai", "anthropic", "openrouter"] as const) {
      expect(await t.run((ctx) => loadProviderCatalog(ctx, provider))).toEqual([])
      vi.stubEnv(`${provider.toUpperCase()}_API_KEY`, "unchecked-catalog-key")
      expect(await t.run((ctx) => loadProviderCatalog(ctx, provider))).toEqual([])
    }
  })
})

// AI-MODELS-1b step D: Settings, saves, admission and preflight read one
// shared catalog. Fixed `now` for Settings; retirement dates sit far from
// any real clock (2023) so no result depends on when the test runs.
describe("one shared catalog for Settings, saves and runs", () => {
  const OPENROUTER_KEY = "openrouter-key-sentinel"
  const lists: { openai: unknown[]; anthropic: unknown[]; openrouter: unknown[] } = {
    openai: [],
    anthropic: [],
    openrouter: [],
  }
  const caps = {
    image_input: { supported: true },
    pdf_input: { supported: true },
    structured_outputs: { supported: true },
    effort: {
      supported: true,
      low: { supported: true },
      medium: { supported: true },
      high: { supported: true },
    },
  }
  const reasoning = {
    reasoning: { supported_efforts: ["low", "medium", "high"], default_effort: "medium" },
  }

  function defaultLists() {
    lists.openai = [
      openAiRow("gpt-6.1-terra"),
      openAiRow("gpt-6.1-sol"),
      openAiRow("gpt-6-sol"),
      openAiRow("gpt-6-luna", { shutdown_date: "2023-01-01" }),
      openAiRow("gpt-7-sol", { created: 1_795_000_000 }),
      openAiRow("gpt-7-luna", { created: 1_795_000_000 }),
    ]
    lists.anthropic = [
      anthropicRow("claude-opus-5-5", {
        display_name: "Claude Opus 5.5",
        created_at: "2026-09-01T00:00:00Z",
      }),
      anthropicRow("claude-opus-6", {
        display_name: "Claude Opus 6",
        created_at: "2026-11-01T00:00:00Z",
        capabilities: caps,
      }),
      anthropicRow("claude-sonnet-6", {
        display_name: "Claude Sonnet 6",
        line: "sonnet",
        capabilities: caps,
      }),
      anthropicRow("claude-opus-4-8", {
        display_name: "Claude Opus 4.8",
        lifecycle: "retired",
      }),
    ]
    lists.openrouter = [
      openRouterFeedRow("openai/gpt-7-sol", { name: "OpenAI: GPT-7 Sol", ...reasoning }),
      openRouterFeedRow("anthropic/claude-opus-6", {
        name: "Anthropic: Claude Opus 6",
        architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
        ...reasoning,
      }),
      openRouterFeedRow("anthropic/claude-opus-4.8", {
        name: "Anthropic: Claude Opus 4.8",
        ...reasoning,
      }),
    ]
  }

  async function refresh(t: ReturnType<typeof app>) {
    for (const provider of ["openai", "anthropic"] as const) {
      await fetchVendor(t, provider)
    }
    await fetchVendor(t, "openrouter")
  }

  async function liveApp() {
    vi.stubEnv("OPENAI_API_KEY", OPENAI_KEY)
    vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_KEY)
    vi.stubEnv("OPENROUTER_API_KEY", OPENROUTER_KEY)
    defaultLists()
    stubFetch((url) =>
      url.startsWith(OPENAI_URL)
        ? json({ data: lists.openai })
        : url.startsWith(ANTHROPIC_URL)
          ? json({ data: lists.anthropic, has_more: false })
          : json({ data: lists.openrouter })
    )
    const t = app()
    await seedOwner(t)
    await prepareAuthSessions(t, "admin-1")
    await t.run(async (ctx) => {
      await ctx.db.insert("siteSettings", {
        siteName: "Test site",
        timezone: "America/Toronto",
        aiRuntime: { assistants: savedFixtureAssistants("openai") },
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        updatedAt: 1,
      })
    })
    await refresh(t)
    const owner = t.withIdentity({ subject: "admin-1", email: "admin-1@example.test" })
    return { t, owner }
  }

  const tuple = (
    provider: "openai" | "anthropic",
    model: string,
    effort: "none" | "low" | "medium" | "high"
  ): Extract<ApiModelTuple, { mode: "catalog"; provider: "openai" | "anthropic" }> =>
    ({ mode: "catalog", provider, model, reasoning: { kind: "effort", effort } }) as Extract<
      ApiModelTuple,
      { mode: "catalog"; provider: "openai" | "anthropic" }
    >

  const admit = (
    t: ReturnType<typeof app>,
    key: string,
    provider: "openai" | "anthropic" | "openrouter",
    modelId: string
  ) =>
    t.mutation(internal.cms.ai.admitRuntimeAttempt, {
      authId: "admin-1",
      request: {
        attemptKey: key,
        provider,
        modelId,
        lane: "runtime",
        phase: "content-generation",
        profile: "page-creation",
        inputTokens: 100,
        imageTokens: 0,
        maxOutputTokens: 1_000,
      },
    })

  const syncedAt = (t: ReturnType<typeof app>, modelId: string) =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query("openRouterCatalogModels")
          .withIndex("by_modelId", (q) => q.eq("modelId", modelId))
          .unique()
      )!.syncedAt
    )

  // The screen joins cheap facts to the visible provider menu. Keep this same seam.
  async function settingsView(owner: Awaited<ReturnType<typeof liveApp>>["owner"]) {
    const facts = (await owner.query(api.cms.aiSettings.status, { now: NOW }))!
    const providers = ["anthropic", "openrouter", "openai"] as const
    const menus = await Promise.all(providers.map(provider => owner.query(api.cms.aiSettings.providerModels, { provider, now: NOW })))
    return { ...facts, assistants: facts.assistants.map(assistant => {
      const choices = Object.fromEntries(providers.map((provider, i) => [provider, menus[i].flatMap(row => row.assistantChoices[assistant.id] ? [row.assistantChoices[assistant.id]!] : [])])) as typeof assistant.choices
      const defaults = Object.fromEntries(providers.map(provider => [provider, defaultTupleFor(provider, ASSISTANT_PROFILES[assistant.id][0], choices[provider])])) as typeof assistant.defaults
      return { ...assistant, choices, defaults, effective: assistant.usesDefault ? defaults[assistant.provider] ?? assistant.effective : assistant.effective }
    }) }
  }
  async function creatorView(owner: Awaited<ReturnType<typeof liveApp>>["owner"]) {
    const facts = await owner.query(api.cms.aiSettings.blockCreator, { now: NOW, runtime: true })
    const providers = ["anthropic", "openrouter", "openai"] as const
    const menus = await Promise.all(providers.map(provider => owner.query(api.cms.aiSettings.providerModels, { provider, now: NOW })))
    const choices = Object.fromEntries(providers.map((provider, i) => [provider, menus[i].flatMap(row => row.assistantChoices.blockCreator ? [row.assistantChoices.blockCreator] : [])])) as typeof facts.choices
    const defaults = Object.fromEntries(providers.map(provider => [provider, defaultTupleFor(provider, BLOCK_CREATOR_PROFILES[0], choices[provider])])) as typeof facts.defaults
    return { ...facts, choices, defaults }
  }
  const pageCreator = async (owner: Awaited<ReturnType<typeof liveApp>>["owner"]) =>
    ((await settingsView(owner))!).assistants.find(
      (assistant) => assistant.id === "pageCreator"
    )!

  test("tracer: a model added after release is offered, saved, admitted and passes preflight", async () => {
    const { t, owner } = await liveApp()
    const status = (await settingsView(owner))!
    const choices = status.assistants.find((a) => a.id === "pageCreator")!.choices
    expect(choices.openai.find((c) => c.model === "gpt-7-sol")).toMatchObject({
      priceSource: "openrouter",
      efforts: ["low", "medium", "high"],
    })
    expect(choices.anthropic.find((c) => c.model === "claude-opus-6")).toMatchObject({
      name: "Claude Opus 6",
      family: "Opus",
      priceSource: "openrouter",
    })
    expect(status.catalogSync).toMatchObject({
      openai: { status: "success", keyRefused: false },
      anthropic: { status: "success" },
      openrouter: { status: "success" },
    })

    for (const [provider, model, mapped] of [
      ["openai", "gpt-7-sol", "openai/gpt-7-sol"],
      ["anthropic", "claude-opus-6", "anthropic/claude-opus-6"],
    ] as const) {
      const saved = tuple(provider, model, "high")
      await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: saved })
      expect((await pageCreator(owner)).effective).toEqual(saved)
      const admission = await admit(t, `tracer-${provider}`, provider, model)
      expect(admission.estimateMicros).toBeGreaterThan(0)
      expect(admission.priceRevision).toBe(`openrouter-${await syncedAt(t, mapped)}`)

      // The real prepare query hands the action its entries; preflight
      // accepts the tuple with them and a fake adapter answers.
      const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
      const catalog = catalogFromEntries(prepared.catalog)
      const resolved = resolveAssistantRuntimeTuple(prepared.assistant, {
        profile: "page-creation",
        phase: "content-generation",
        catalog,
      })
      expect(resolved).toEqual(saved)
      const generate = vi.fn(async () => ({
        text: "Fake answer",
        finishReason: "stop",
        actualModel: model,
        usage: { inputTokens: 1, outputTokens: 1 },
      }))
      await expect(
        executeGeneration(
          {
            target: { lane: "runtime", provider },
            tuple: resolved,
            catalogEntry: catalog.get(provider, model),
            profile: "page-creation",
            phase: "content-generation",
            input: { prompt: "Write one line." },
            requirements: { inputModalities: ["text"], structuredOutput: false },
            output: { kind: "text" },
          },
          { provider, generate },
          createTestAccounting()
        )
      ).resolves.toMatchObject({ text: "Fake answer" })
      expect(generate).toHaveBeenCalledOnce()
    }
  })

  test("refusals: unpriced, capability-unknown, retired, not offered and unknown effort", async () => {
    const { t, owner } = await liveApp()
    const { choices } = await pageCreator(owner)
    const offered = [...choices.openai, ...choices.anthropic].map((c) => c.model)
    // Not offered: no capabilities (gpt-7-luna), no price (claude-sonnet-6),
    // retired (claude-opus-4-8 by lifecycle, gpt-6-luna by shutdown date),
    // and the owner's not-offered gpt-6-sol.
    for (const model of ["gpt-7-luna", "claude-sonnet-6", "claude-opus-4-8", "gpt-6-luna", "gpt-6-sol"])
      expect(offered).not.toContain(model)
    for (const saved of [
      tuple("openai", "gpt-7-luna", "high"),
      tuple("anthropic", "claude-sonnet-6", "high"),
      tuple("anthropic", "claude-opus-4-8", "high"),
      tuple("openai", "gpt-6-sol", "high"),
      tuple("openai", "gpt-6.1-sol", "none"),
    ]) {
      await expect(
        owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: saved })
      ).rejects.toThrow("INVALID_AI_ASSISTANT_SELECTION")
    }
    await expect(admit(t, "unpriced", "anthropic", "claude-sonnet-6")).rejects.toThrow(
      "no complete price"
    )
    await expect(admit(t, "retired", "anthropic", "claude-opus-4-8")).rejects.toThrow(/retired/)
    await expect(admit(t, "shutdown", "openai", "gpt-6-luna")).rejects.toThrow(/retired/)

    // A saved not-offered model still shows as saved and is refused at run.
    const notOffered = tuple("openai", "gpt-6-sol", "high")
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, {
        aiRuntime: { assistants: { pageCreator: { tuple: notOffered } } },
      })
    })
    expect((await pageCreator(owner)).effective).toEqual(notOffered)
    await expect(admit(t, "not-offered", "openai", "gpt-6-sol")).rejects.toThrow(/not-offered/)
    const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
    const catalog = catalogFromEntries(prepared.catalog)
    const generate = vi.fn()
    await expect(
      executeGeneration(
        {
          target: { lane: "runtime", provider: "openai" },
          tuple: Object.freeze({ ...notOffered, reasoning: Object.freeze({ ...notOffered.reasoning! }) }),
          catalogEntry: catalog.get("openai", "gpt-6-sol"),
          profile: "page-creation",
          phase: "content-generation",
          input: { prompt: "Write one line." },
          requirements: { inputModalities: ["text"], structuredOutput: false },
          output: { kind: "text" },
        },
        { provider: "openai", generate },
        createTestAccounting()
      )
    ).rejects.toMatchObject({ category: "UNSUPPORTED_CAPABILITY", attempts: 0 })
    expect(generate).not.toHaveBeenCalled()
  })

  test("guards: a saved choice survives leaving the list, defaults stay committed, a newer model is named", async () => {
    const { t, owner } = await liveApp()
    // The committed default stays the default when a newer model appears.
    expect((await pageCreator(owner)).defaults.openai).toEqual(
      { ...taskProfileTuple("openai", "page-creation"), reasoning: { kind: "effort", effort: "medium" } }
    )

    // Saved Opus 5.5 with Opus 6 listed and newer: Settings names Opus 6.
    const opus = tuple("anthropic", "claude-opus-5-5", "high")
    await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: opus })
    expect((await pageCreator(owner)).choices.anthropic).toContainEqual(expect.objectContaining({ model: "claude-opus-6", name: "Claude Opus 6" }))

    // gpt-7-sol leaves the OpenAI list: the saved choice is kept unchanged,
    // no longer offered, and refused at admission as not listed.
    const sol = tuple("openai", "gpt-7-sol", "high")
    await owner.mutation(api.cms.aiSettings.setAssistant, { id: "pageCreator", tuple: sol })
    lists.openai = lists.openai.filter((row) => (row as { id: string }).id !== "gpt-7-sol")
    await refresh(t)
    const after = await pageCreator(owner)
    expect(after.tuple).toEqual(sol)
    expect(after.effective).toEqual(sol)
    expect(after.choices.openai.map((c) => c.model)).not.toContain("gpt-7-sol")
    expect(after.defaults.openai).toEqual({ ...taskProfileTuple("openai", "page-creation"), reasoning: { kind: "effort", effort: "medium" } })
    expect((await vendorRows(t, "openai")).find((r) => r.modelId === "gpt-7-sol")?.absentSince)
      .toEqual(expect.any(Number))
    await expect(admit(t, "absent", "openai", "gpt-7-sol")).rejects.toThrow(/not-listed/)
  })

  test("Block creator menu supplies newer versions while compact facts retain the saved model", async () => {
    const { owner } = await liveApp()
    const opus = tuple("anthropic", "claude-opus-5-5", "high")
    await owner.mutation(api.cms.aiSettings.setBlockCreator, { tuple: opus })
    const facts = await owner.query(api.cms.aiSettings.blockCreator, { now: NOW })
    expect(facts.tuple).toEqual(opus)
    expect(facts.catalog.length).toBeLessThan(30)
    const menu = await owner.query(api.cms.aiSettings.providerModels, { provider: "anthropic", now: NOW })
    expect(menu.find(row => row.model === "claude-opus-6")?.assistantChoices.blockCreator).toMatchObject({ model: "claude-opus-6" })
  })

  test("#1 unsaved Block creator, committed default removed: the run uses the Settings default and passes preflight", async () => {
    const { t, owner } = await liveApp()
    lists.openai = lists.openai.filter((row) => (row as { id: string }).id !== "gpt-6.1-sol")
    await refresh(t)
    const creator = await creatorView(owner)
    expect(creator.tuple).toBeUndefined()
    const shown = creator.defaults.openai
    expect(shown).not.toBeNull()
    expect(shown).not.toEqual(taskProfileTuple("openai", "vision-spec"))
    // The action's own choice with nothing saved: the first provider with a key, no model.
    const selection = resolveBlockCreatorSelection(creator.tuple, { anthropic: false, openrouter: false, openai: true })
    expect(selection).toEqual({ provider: null, keyPresent: false })
    const catalog = catalogFromEntries(creator.catalog)
    for (const profile of BLOCK_CREATOR_PROFILES) {
      const resolved = resolveLocalApiTuple("openai", profile, {}, catalog, NOW)
      expect(resolved).toEqual(shown)
      const entry = catalog.get("openai", resolved.model)
      expect(refusal(entry, resolved as { reasoning?: { effort: "high" } }, NOW)).toBeNull()
      const generate = vi.fn(async () => ({
        text: "Fake answer", finishReason: "stop", actualModel: resolved.model, usage: { inputTokens: 1, outputTokens: 1 },
      }))
      await expect(
        executeGeneration(
          {
            target: { lane: "local-build", provider: "openai", engine: "openai-api" },
            tuple: resolved,
            catalogEntry: entry,
            profile,
            phase: profile === "vision-spec" ? "block-spec" : "renderer-jsx",
            input: { prompt: "Make a block." },
            requirements: { inputModalities: ["text"], structuredOutput: TASK_PROFILE_REQUIREMENTS[profile].structuredOutput },
            output: { kind: "text" },
          },
          { provider: "openai", generate },
          createTestAccounting()
        )
      ).resolves.toMatchObject({ text: "Fake answer" })
    }
  })

  test.each(["task", "site", "agent"] as const)(
    "#2 a saved %s default whose model row was removed: Settings loads and shows it; a run refuses it",
    async (source) => {
      const { t, owner } = await liveApp()
      const saved = {
        mode: "catalog", provider: "openrouter", model: "openai/gpt-7-sol",
        reasoning: { kind: "effort", effort: "high" },
      } as const
      await t.run(async (ctx) => {
        const settings = (await ctx.db.query("siteSettings").first())!
        await ctx.db.patch("siteSettings", settings._id, {
          aiRuntime: {
            selectedProvider: "openrouter",
            assistants: { pageCreator: { tuple: saved } },
            ...(source === "task" ? { taskDefaults: { "page-creation": saved } } : {}),
            ...(source === "site" ? { providerDefaults: { openrouter: saved } } : {}),
          },
        })
        if (source === "agent") {
          await ctx.db.insert("agentConfigs", { agent: "page-creator", modelOverrides: { openrouter: saved }, updatedAt: 1 })
        }
        const row = await ctx.db.query("openRouterCatalogModels")
          .withIndex("by_modelId", (q) => q.eq("modelId", saved.model)).unique()
        await ctx.db.delete("openRouterCatalogModels", row!._id)
      })
      const shown = await pageCreator(owner)
      expect(shown.provider).toBe("openrouter")
      expect(shown.effective).toEqual(saved)
      const prepared = await owner.query(internal.agents.contentWriter.prepareGeneration, { pageCreator: true })
      expect(() => resolveAssistantRuntimeTuple(prepared.assistant, {
        profile: "page-creation",
        phase: "content-generation",
        providerDefaults: prepared.providerDefaults ?? undefined,
        taskDefaults: prepared.taskDefaults ?? undefined,
        modelOverrides: prepared.modelOverrides ?? undefined,
        catalog: catalogFromEntries(prepared.catalog),
      })).toThrow(/MODEL_UNAVAILABLE/)
    }
  )

  test.each(["~openai/gpt-latest", "openai/gpt-chat-latest", "openai/gpt-7-sol:batch"])(
    "#3 a stored %s row from before the feed filter: not offered, refused at admission",
    async (model) => {
      const { t, owner } = await liveApp()
      // The live snapshot (lastSuccessAt set) is read, not the bundle.
      expect((await syncRow(t, "openrouter"))?.lastSuccessAt).toEqual(expect.any(Number))
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("openRouterCatalogModels")
          .withIndex("by_modelId", (q) => q.eq("modelId", "openai/gpt-7-sol")).unique())!
        const { _id, _creationTime, ...fields } = row
        void _id
        void _creationTime
        await ctx.db.insert("openRouterCatalogModels", { ...fields, modelId: model })
      })
      const status = (await settingsView(owner))!
      for (const assistant of status.assistants)
        expect(assistant.choices.openrouter.map((choice) => choice.model)).not.toContain(model)
      const [entry] = await t.run((ctx) => loadCatalogModels(ctx, [{ provider: "openrouter", model }]))
      expect(entry!.price).toBeDefined()
      expect(refusal(entry, { reasoning: { effort: "high" } }, NOW)).toBe("not-offered")
      await expect(admit(t, `alias-${model}`, "openrouter", model)).rejects.toThrow(/not-offered/)
    }
  )
})
