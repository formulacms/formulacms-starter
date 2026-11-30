// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, test, vi } from "vitest"
import { assertOfferedLocalToolChoices, builtInLocalToolModels, localToolProviderView } from "./dev-ai-selection"
import { claudePlanName, claudePlanState, type ClaudeCodeHandshake, type ClaudePlanState } from "./claude-cli-discovery"
import {
  claudeMenuModels,
  claudeOfferedFromHandshake,
  codexMenuModels,
  createLocalToolModelsLoader,
  isClaudeFableAllowed,
  LOCAL_TOOL_MODELS_RELATIVE_PATH,
  type ClaudeAuthRecord,
} from "./local-tool-models"
import type { ClaudeSignIn } from "./dev-ai-connections"
import { isAdmittedClaudeCliTuple, type ObservedCodexCatalog } from "./subscription-cli-capabilities"

// Legacy discovery/coherence cases now request models explicitly. Normal loads never discover.
async function explicitModels(loader: ReturnType<typeof createLocalToolModelsLoader>, status: Parameters<typeof loader.load>[0]) {
  await Promise.all((["claude", "codex"] as const).filter((tool) => status[tool] !== undefined)
    .map((tool) => loader.load(status, { force: tool })))
  return loader.peek()
}

function withoutObservation<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, entry) => key === "observedAt" ? undefined : entry)) as T
}

const efforts = (...values: string[]) => values.map((reasoningEffort) => ({ reasoningEffort })) as ObservedCodexCatalog["data"][number]["supportedReasoningEfforts"]
const row = (model: string, extra: Partial<ObservedCodexCatalog["data"][number]> = {}) => ({
  model,
  supportedReasoningEfforts: efforts("low", "medium", "high", "xhigh"),
  inputModalities: ["text", "image"] as const,
  ...extra,
})

// The shape `model/list` returns once parsed (efforts already within the ceiling).
const CATALOG: ObservedCodexCatalog = {
  data: [
    row("gpt-6.2-nova", { displayName: "GPT-6.2-Nova", defaultReasoningEffort: "medium" }),
    row("gpt-6-luna", { displayName: "GPT-6-Luna", defaultReasoningEffort: "medium" }),
    row("gpt-6.1-sol", { displayName: "GPT-6.1-Sol", hidden: false }),
    row("gpt-6-sol", { displayName: "GPT-6-Sol" }),
    row("gpt-daybreak-blue-latest", { displayName: "Daybreak Blue", hidden: true }),
    row("gpt-5.6-sol", { displayName: "GPT-5.6-Sol", upgrade: "gpt-6-sol" }),
    row("gpt-6-astra", { upgrade: "gpt-6-sol" }),
    row("gpt-6.1-terra", { upgrade: "gpt-6.2-nova" }),
    row("gpt-only-max", { supportedReasoningEfforts: [] }),
  ],
}

// Hermetic: no test reads the installed tools; an unknown identity keeps today's behaviour.
const noTool = () => undefined

test.each(["claude-sonnet-5-5", "claude-sonnet-6-1"].flatMap((model) => [undefined, []].map((supportedEffortLevels) => ({ model, supportedEffortLevels }))))("undeclared $model efforts ($supportedEffortLevels) agree at menu, Save and fresh runtime admission", ({ model, supportedEffortLevels }) => {
  const handshake = [{ value: model, supportedEffortLevels }]
  const rows = claudeMenuModels(handshake)
  expect(rows).toEqual([expect.objectContaining({ model, efforts: expect.arrayContaining(["high"]), effortsDeclared: false })])
  const models = { ...builtInLocalToolModels(), claude: { source: "installed" as const, models: rows } }
  expect(() => assertOfferedLocalToolChoices({ help: { engine: "claude", model, effort: "high" } }, models)).not.toThrow()
  const fresh = claudeOfferedFromHandshake(handshake)
  expect(fresh.models[0]!.efforts).toContain("high")
  expect(isAdmittedClaudeCliTuple(model, "high", fresh)).toBe(true)
  const unsupported = [{ value: model, supportedEffortLevels: ["ultra"] }]
  expect(isAdmittedClaudeCliTuple(model, "high", claudeOfferedFromHandshake(unsupported))).toBe(false)
  const restricted = { ...models, claude: { ...models.claude, models: [{ ...rows[0]!, efforts: ["low"] as const }] } }
  expect(() => assertOfferedLocalToolChoices({ help: { engine: "claude", model, effort: "high" } }, restricted)).toThrow(/not available/)
})

test("legacy empty effort rows normalize on the server while explicit empty restrictions stay empty", () => {
  const root = mkdtempSync(join(tmpdir(), "local-effort-mirror-"))
  try {
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ version: 1, claude: { fetchedAt: 1_000_000, models: [
      { model: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: [] },
      { model: "claude-sonnet-6-1", name: "Sonnet 6.1", efforts: [], effortsDeclared: true },
    ] } }))
    const loader = createLocalToolModelsLoader({ root: () => root, now: () => 1_000_000, readCodex: async () => CATALOG, identity: noTool })
    const models = loader.peek()
    expect(models.claude.models[0]).toMatchObject({ efforts: expect.arrayContaining(["high"]), effortsDeclared: false })
    expect(models.claude.models[1]).toMatchObject({ efforts: [], effortsDeclared: true })
    expect(loader.peekClaude().models[1]!.efforts).toEqual([])
    expect(() => assertOfferedLocalToolChoices({ help: { engine: "claude", model: "claude-sonnet-5-5", effort: "high" } }, models)).not.toThrow()
    expect(() => assertOfferedLocalToolChoices({ help: { engine: "claude", model: "claude-sonnet-6-1", effort: "high" } }, models)).toThrow(/not available/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe("codexMenuModels", () => {
  // `model/list` rows carry no date (owner, 2026-11-26: newest first, else the tool's own order).
  test("drops hidden, never-offered, retired and effortless models; keeps versioned names in the tool's own order", () => {
    expect(codexMenuModels(CATALOG)).toEqual([
      // A model the committed list does not know: the tool's own name, where the tool lists it.
      { model: "gpt-6.2-nova", name: "GPT-6.2 Nova", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
      { model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
      { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"] },
      // An upgrade to gpt-6-sol (never offered) is dropped.
      { model: "gpt-6-astra", name: "GPT-6 Astra", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"] },
      { model: "gpt-6.1-terra", name: "GPT-6.1 Terra", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"], upgrade: "gpt-6.2-nova" },
    ])
  })

  test("an unknown Codex name with a hyphen before its family shows a space; the id stays", () => {
    expect(codexMenuModels({ data: [row("gpt-6.2-sol", { displayName: "GPT-6.2-Sol" })] })).toEqual([
      { model: "gpt-6.2-sol", name: "GPT-6.2 Sol", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"] },
    ])
  })
})

describe("createLocalToolModelsLoader", () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const setup = (readCodex: () => Promise<ObservedCodexCatalog>) => {
    const root = mkdtempSync(join(tmpdir(), "formulacms-local-models-"))
    roots.push(root)
    let clock = 1_000_000
    const loader = createLocalToolModelsLoader({ readCodex, now: () => clock, root: () => root, identity: noTool })
    return { root, loader, tick: (ms: number) => (clock += ms) }
  }
  const signedIn = { codex: "plan" } as const
  const codexIds = (models: ReturnType<typeof builtInLocalToolModels>) => models.codex.models.map((m) => m.model)

  test("with no list yet and a failed read, the committed lists apply", async () => {
    const { loader } = setup(async () => Promise.reject(new Error("no codex")))
    await expect(explicitModels(loader, signedIn)).resolves.toMatchObject(builtInLocalToolModels())
    expect(loader.peek()).toMatchObject(builtInLocalToolModels())
  })

  test("unchanged Settings observations preserve the mirror inode and mtime", async () => {
    const { loader, root } = setup(async () => CATALOG)
    await explicitModels(loader, signedIn)
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    const before = statSync(path)
    const text = readFileSync(path, "utf8")
    await explicitModels(loader, signedIn)
    await loader.load(signedIn, { observe: true })
    expect(readFileSync(path, "utf8")).toBe(text)
    expect(statSync(path).ino).toBe(before.ino)
    expect(statSync(path).mtimeMs).toBe(before.mtimeMs)
    // A real status change must still publish, retaining revision fencing.
    await loader.load({ codex: "signed-out" }, { observe: true })
    expect(readFileSync(path, "utf8")).not.toBe(text)
  })

  test("explicit model checks reuse a fresh list for 1 hour, then read again", async () => {
    const readCodex = vi.fn(async () => CATALOG)
    const { loader, tick } = setup(readCodex)
    const first = await explicitModels(loader, signedIn)
    expect(first.codex.source).toBe("installed")
    expect(codexIds(first)).toContain("gpt-6.2-nova")
    tick(59 * 60_000)
    await explicitModels(loader, signedIn)
    expect(readCodex).toHaveBeenCalledTimes(1)
    tick(2 * 60_000)
    await explicitModels(loader, signedIn)
    expect(readCodex).toHaveBeenCalledTimes(2)
  })

  test("a failed refresh keeps the stale list", async () => {
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValueOnce(CATALOG).mockRejectedValue(new Error("timeout"))
    const { loader, tick } = setup(readCodex)
    const first = await explicitModels(loader, signedIn)
    tick(2 * 60 * 60_000)
    const failed = await explicitModels(loader, signedIn)
    expect(failed.codex.models).toEqual(first.codex.models)
    expect(failed.codex.checks?.modelCheck).toMatchObject({ result: "failed", lastSuccessAt: first.codex.checks?.modelCheck?.lastSuccessAt })
    expect(readCodex).toHaveBeenCalledTimes(2)
  })

  test("explicit checks respect the warm success hour without reading either tool", async () => {
    const { root } = setup(async () => CATALOG)
    const readCodex = vi.fn(async () => CATALOG)
    const readClaude = vi.fn(async () => ({ models: [{ value: "claude-sonnet-5-5" }], subscriptionType: "Claude Max" }))
    const loader = createLocalToolModelsLoader({ readCodex, readClaude, root: () => root, now: () => 1_000_000, identity: noTool })
    const status = { codex: "plan", claude: PLAN } as const
    await explicitModels(loader, status)
    await expect(loader.load(status, { force: "codex" })).resolves.toMatchObject({ outcome: "success" })
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(readClaude).toHaveBeenCalledTimes(1)
    await expect(loader.load(status, { force: "claude" })).resolves.toMatchObject({ outcome: "success" })
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(readClaude).toHaveBeenCalledTimes(1)
  })

  test("force failure reports failed with no cached or built-in models", async () => {
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>()
      .mockResolvedValueOnce(CATALOG).mockRejectedValue(new Error("timeout"))
    const { loader, tick } = setup(readCodex)
    const cached = await explicitModels(loader, signedIn)
    tick(60 * 60_000)
    await expect(loader.load(signedIn, { force: "codex" })).resolves.toMatchObject({ outcome: "failed", models: [] })
    expect(loader.peek().codex.models).toEqual(cached.codex.models)
    expect(loader.peek().claude.models).toEqual(cached.claude.models)
    const { loader: empty } = setup(async () => { throw new Error("timeout") })
    await expect(empty.load(signedIn, { force: "codex" })).resolves.toMatchObject({ outcome: "failed", models: [] })
  })

  test("an empty forced Claude read cannot pass with the committed list", async () => {
    const { root } = setup(async () => CATALOG)
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>()
      .mockResolvedValueOnce({ models: [{ value: "claude-sonnet-5-5" }], subscriptionType: "Claude Max" })
      .mockResolvedValue({ models: [], subscriptionType: "Claude Max" })
    const readCodex = vi.fn(async () => CATALOG)
    const loader = createLocalToolModelsLoader({ readCodex, readClaude, root: () => root, identity: noTool })
    const cached = await explicitModels(loader, { claude: PLAN })
    // A sign-in revision invalidates the prior success admission without waiting.
    await loader.load({ claude: { ...PLAN, authMethod: "oauth_token" } }, { observe: true })
    await expect(loader.load({ claude: { ...PLAN, authMethod: "oauth_token" } }, { force: "claude" })).resolves.toMatchObject({ outcome: "failed", models: [] })
    expect(loader.peek().codex.models).toEqual(cached.codex.models)
    expect(loader.peek().claude.models).toEqual(cached.claude.models)
    expect(readCodex).not.toHaveBeenCalled()
  })

  test("a missing or signed-out named tool is unavailable without a model read", async () => {
    const readCodex = vi.fn(async () => CATALOG)
    const { loader } = setup(readCodex)
    for (const codex of ["not-installed", "signed-out", undefined] as const)
      await expect(loader.load({ codex }, { force: "codex" })).resolves.toMatchObject({ outcome: "unavailable", models: [] })
    expect(readCodex).not.toHaveBeenCalled()
  })

  test("a forced check still revokes the cached Claude plan after sign-out", async () => {
    const { root } = setup(async () => CATALOG)
    const readClaude = vi.fn(async () => ({ models: [{ value: "claude-fable-5-2" }], subscriptionType: "Claude Max" }))
    const loader = createLocalToolModelsLoader({ readCodex: async () => CATALOG, readClaude, root: () => root, identity: noTool })
    await explicitModels(loader, { claude: PLAN })
    expect(loader.peek().claude.plan).toBe("max")
    await expect(loader.load({ claude: SIGNED_OUT }, { force: "claude" })).resolves.toMatchObject({ outcome: "unavailable", models: [] })
    expect(loader.peek().claude.plan).toBeUndefined()
    expect(loader.peek().claude.models[0].unavailable).toBe("needsMaxOrUltra")
    expect(readClaude).toHaveBeenCalledTimes(1)
  })

  test("overlapping explicit model checks share the same in-flight discovery", async () => {
    let finish!: (catalog: ObservedCodexCatalog) => void
    const readCodex = vi.fn(() => new Promise<ObservedCodexCatalog>((resolve) => { finish = resolve }))
    const { loader } = setup(readCodex)
    const ordinary = explicitModels(loader, signedIn)
    const explicit = loader.load(signedIn, { force: "codex" })
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(loader.peek().codex.checks?.running).toBe(true)
    finish(CATALOG)
    await ordinary
    await expect(explicit).resolves.toMatchObject({ outcome: "success", snapshot: { checks: { modelCheck: { result: "found" } } } })
    expect(loader.peek().codex.checks?.running).toBe(false)
  })

  test("loads that run at the same time share one read", async () => {
    let finish!: (catalog: ObservedCodexCatalog) => void
    const readCodex = vi.fn(() => new Promise<ObservedCodexCatalog>((resolve) => (finish = resolve)))
    const { loader } = setup(readCodex)
    const both = Promise.all([explicitModels(loader, signedIn), explicitModels(loader, signedIn)])
    finish(CATALOG)
    const [a, b] = await both
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(a.claude.models).toEqual(b.claude.models)
    expect(a.codex.models).toEqual(b.codex.models)
    expect(a.codex.checks?.revision).toEqual(b.codex.checks?.revision)
    expect(a.codex.checks?.observedAt).not.toEqual(b.codex.checks?.observedAt)
  })

  test("a tool the owner cannot use is not started", async () => {
    const readCodex = vi.fn(async () => CATALOG)
    const { loader } = setup(readCodex)
    for (const codex of ["not-installed", "signed-out", undefined] as const)
      await expect(explicitModels(loader, { codex })).resolves.toMatchObject(builtInLocalToolModels())
    expect(readCodex).not.toHaveBeenCalled()
  })

  test("the mirror file serves another process without starting the tool", async () => {
    const { root, loader } = setup(async () => CATALOG)
    const loaded = await explicitModels(loader, signedIn)
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ version: 1, fetchedAt: 1_000_000 })
    const readCodex = vi.fn(async () => CATALOG)
    const other = createLocalToolModelsLoader({ readCodex, now: () => 1_000_000, root: () => root, identity: noTool })
    expect(withoutObservation(other.peek())).toEqual(withoutObservation(loaded))
    expect(withoutObservation(await explicitModels(other, signedIn))).toEqual(withoutObservation(loaded))
    expect(readCodex).not.toHaveBeenCalled()
  })

  test("a malformed mirror counts as absent; a mirror row now never offered is dropped", () => {
    const { root, loader } = setup(async () => CATALOG)
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, "{ not json", "utf8")
    expect(loader.peek()).toMatchObject(builtInLocalToolModels())
    const rows = [
      { model: "gpt-6-sol", name: "GPT-6 Sol", effortsDeclared: true, efforts: ["high"] },
      { model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low"], upgrade: "gpt-6-sol" },
    ]
    writeFileSync(path, JSON.stringify({ version: 1, fetchedAt: 1, codex: rows }), "utf8")
    const fresh = createLocalToolModelsLoader({ readCodex: async () => CATALOG, root: () => root, identity: noTool })
    expect(fresh.peek().codex.models).toEqual([{ model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low"] }])
  })

  test("retained Codex names are readable after restart without changing ids or discovery time", () => {
    const { root } = setup(async () => CATALOG)
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    mkdirSync(dirname(path), { recursive: true })
    const retained = { version: 1, fetchedAt: 1234, codex: [{ model: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["high"] }] }
    writeFileSync(path, JSON.stringify(retained), "utf8")
    const readCodex = vi.fn(async () => CATALOG)
    const restarted = createLocalToolModelsLoader({ readCodex, root: () => root, identity: noTool })
    expect(restarted.peek().codex.models).toEqual([{ model: "gpt-6.2-sol", name: "GPT-6.2 Sol", effortsDeclared: true, efforts: ["high"] }])
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(retained)
    expect(readCodex).not.toHaveBeenCalled()
  })
})

// Guard for the defect class "cache coherence across loader instances": the
// page render and Save each hold a loader; both follow the list last
// published to the shared mirror, whatever its timestamp.
describe("two loaders sharing one mirror", () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const LIST_1: ObservedCodexCatalog = { data: [row("gpt-6-luna"), row("gpt-6.1-sol")] }
  const LIST_2: ObservedCodexCatalog = { data: [row("gpt-6.1-sol"), row("gpt-6.2-nova", { displayName: "GPT-6.2-Nova" })] }
  const signedIn = { codex: "plan" } as const
  const setup = (ttlMs?: number) => {
    const root = mkdtempSync(join(tmpdir(), "formulacms-local-models-"))
    roots.push(root)
    let clock = 1_000_000
    const make = (readCodex: () => Promise<ObservedCodexCatalog>) =>
      createLocalToolModelsLoader({ readCodex, now: () => clock, root: () => root, ttlMs, identity: noTool })
    return { make, tick: (ms: number) => (clock += ms) }
  }
  const ids = (models: ReturnType<typeof builtInLocalToolModels>) => models.codex.models.map((m) => m.model)
  const save = (model: string, models: ReturnType<typeof builtInLocalToolModels>) => () =>
    assertOfferedLocalToolChoices({ help: { engine: "codex", model, effort: "low" } }, models)

  test("a warm reader sees a model the other added and loses one it removed; Save follows", async () => {
    const { make, tick } = setup()
    const page = make(vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValueOnce(LIST_1).mockResolvedValueOnce(LIST_2))
    const saveReadCodex = vi.fn(async () => LIST_1)
    const saver = make(saveReadCodex)
    await explicitModels(page, signedIn)
    await explicitModels(saver, signedIn)
    expect(ids(saver.peek())).toEqual(["gpt-6-luna", "gpt-6.1-sol"])
    tick(2 * 60 * 60_000)
    expect(ids(await explicitModels(page, signedIn))).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(save("gpt-6.2-nova", saver.peek())).not.toThrow()
    expect(save("gpt-6-luna", saver.peek())).toThrow(/not offered/)
    // The saver's own load uses the fresh published list without starting the tool.
    expect(ids(await explicitModels(saver, signedIn))).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(saveReadCodex).not.toHaveBeenCalled()
  })

  test("a list published with the same timestamp still replaces the reader's", async () => {
    const { make } = setup(0) // Every explicit model check reads the tool; the clock never moves.
    const page = make(vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValueOnce(LIST_1).mockResolvedValueOnce(LIST_2))
    const saver = make(async () => LIST_1)
    await explicitModels(page, signedIn)
    expect(ids(saver.peek())).toEqual(["gpt-6-luna", "gpt-6.1-sol"])
    await explicitModels(page, signedIn)
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(save("gpt-6-luna", saver.peek())).toThrow(/not offered/)
  })

  test("a failed refresh returns the list another loader published meanwhile", async () => {
    const { make, tick } = setup()
    let fail!: (error: Error) => void
    const saver = make(
      vi.fn<() => Promise<ObservedCodexCatalog>>()
        .mockResolvedValueOnce(LIST_1)
        .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    )
    const page = make(async () => LIST_2)
    await explicitModels(saver, signedIn)
    tick(2 * 60 * 60_000)
    const refreshing = explicitModels(saver, signedIn)
    await explicitModels(page, signedIn)
    fail(new Error("timeout"))
    expect(ids(await refreshing)).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
  })

  test("a mirror that disappears or turns malformed keeps the last good list", async () => {
    const { make } = setup()
    const page = make(async () => LIST_2)
    await explicitModels(page, signedIn)
    const saver = make(async () => LIST_1)
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    const path = join(roots[0]!, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    writeFileSync(path, "{ not json", "utf8")
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    rmSync(path)
    expect(ids(saver.peek())).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
  })
})

// ─── Claude Code (AI-MODELS-1c step 3) ──────────────────────────────────────

// The model rows of walk (a), 2026-11-15: Claude Code 2.1.325, SDK 0.3.325.
const E5 = ["low", "medium", "high", "xhigh", "max"]
const WALK_ROWS = [
  { value: "default", resolvedModel: "claude-fable-5-2", displayName: "Default (recommended)", supportedEffortLevels: E5 },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: E5 },
  { value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", supportedEffortLevels: E5 },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", supportedEffortLevels: E5 },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", supportedEffortLevels: E5 },
  { value: "claude-fable-5-1", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1", supportedEffortLevels: E5 },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" },
  { value: "claude-sonnet-5", resolvedModel: "claude-sonnet-5", displayName: "Sonnet 5", supportedEffortLevels: E5 },
  { value: "claude-opus-5", resolvedModel: "claude-opus-5", displayName: "Opus 5", supportedEffortLevels: E5 },
  { value: "claude-fable-5", resolvedModel: "claude-fable-5", displayName: "Fable 5", supportedEffortLevels: E5 },
  { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", displayName: "Opus 4.8", supportedEffortLevels: E5 },
  { value: "claude-opus-4-7", resolvedModel: "claude-opus-4-7", displayName: "Opus 4.7", supportedEffortLevels: E5 },
  { value: "claude-opus-4-6", resolvedModel: "claude-opus-4-6", displayName: "Opus 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
  { value: "claude-sonnet-4-6", resolvedModel: "claude-sonnet-4-6", displayName: "Sonnet 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
]
const UP_TO_XHIGH = ["low", "medium", "high", "xhigh"]

describe("claudeMenuModels", () => {
  // Owner, 2026-11-15: "all rows".
  // The Agent SDK's model rows carry no date (owner, 2026-11-26: newest
  // first, else the tool's own order): the newest of each family first,
  // through the aliases, then the older versions as Claude Code lists them.
  test("lists every versioned model once, in Claude Code's own order", () => {
    expect(claudeMenuModels(WALK_ROWS)).toEqual([
      { model: "claude-opus-5-5", name: "Opus 5.5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-fable-5-2", name: "Fable 5.2", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-sonnet-5-5", name: "Sonnet 5.5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-haiku-5-5", name: "Haiku 5.5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-fable-5-1", name: "Fable 5.1", effortsDeclared: true, efforts: UP_TO_XHIGH },
      // Runtime defaults are ready on the server; the picker stays hidden.
      { model: "claude-haiku-4-5-20251001", name: "Haiku 4.5", efforts: ["low", "medium", "high"], effortsDeclared: false },
      { model: "claude-sonnet-5", name: "Sonnet 5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-opus-5", name: "Opus 5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-fable-5", name: "Fable 5", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-opus-4-8", name: "Opus 4.8", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-opus-4-7", name: "Opus 4.7", effortsDeclared: true, efforts: UP_TO_XHIGH },
      { model: "claude-opus-4-6", name: "Opus 4.6", effortsDeclared: true, efforts: ["low", "medium", "high"] },
      { model: "claude-sonnet-4-6", name: "Sonnet 4.6", effortsDeclared: true, efforts: ["low", "medium", "high"] },
    ])
  })

  test("skips default, opusplan, [1m] variants, unversioned and duplicate rows; another family keeps its place", () => {
    expect(
      claudeMenuModels([
        { value: "default", resolvedModel: "claude-opus-5-5[1m]" },
        { value: "opus", resolvedModel: "claude-opus-5-5[1M]" },
        { value: "claude-opus-5-5[1m]" },
        { value: "opusplan", resolvedModel: "claude-opus-5-5" },
        { value: "claude-mythos-1" },
        { value: "sonnet", resolvedModel: "claude-sonnet-5-5" },
        { value: "claude-sonnet-5-5", resolvedModel: "claude-sonnet-5-5" },
        { value: "haiku" },
        { value: "claude-only-max-1", supportedEffortLevels: ["max"] },
        "not a row",
        null,
      ]).map((m) => m.model)
    ).toEqual(["claude-mythos-1", "claude-sonnet-5-5"])
  })

  test("versioned rows without aliases are listed as they are; with none, the committed list applies", () => {
    expect(claudeMenuModels([{ value: "claude-opus-4-8" }]).map((m) => m.model)).toEqual(["claude-opus-4-8"])
    expect(claudeMenuModels([{ value: "sonnet" }]).map((m) => m.model)).toEqual([
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-fable-5-2",
    ])
  })
})

// A run's fresh read (2026-11-16): only the tool's own rows count
// as observed; the committed fallback never does.
describe("claudeOfferedFromHandshake", () => {
  test("versioned rows from the tool: observed, membership only", () => {
    expect(
      claudeOfferedFromHandshake([
        { value: "sonnet", resolvedModel: "claude-sonnet-5-5", supportedEffortLevels: ["low", "high", "max"] },
        { value: "claude-opus-4-8" },
      ])
    ).toEqual({
      observed: true,
      models: [
        { model: "claude-sonnet-5-5", efforts: ["low", "high"] },
        { model: "claude-opus-4-8", efforts: ["low", "medium", "high"] },
      ],
    })
  })

  test("a listed model whose efforts are all above the ceiling stays, with no efforts", () => {
    expect(
      claudeOfferedFromHandshake([{ value: "claude-sonnet-5-5", supportedEffortLevels: ["max"] }])
    ).toEqual({ observed: true, models: [{ model: "claude-sonnet-5-5", efforts: [] }] })
  })

  test("no versioned row (an older Claude Code): the committed list, not observed", () => {
    const offered = claudeOfferedFromHandshake([{ value: "sonnet" }, { value: "default" }])
    expect(offered.observed).toBe(false)
    expect(offered.models.map((m) => m.model)).toEqual([
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-fable-5-2",
    ])
  })
})

const signIn = (status: ClaudeSignIn["status"], authMethod: string | null = "claude.ai", extra: Partial<ClaudeSignIn> = {}): ClaudeSignIn => ({
  status,
  loggedIn: status === "signed-out" ? false : authMethod === null ? null : true,
  authMethod,
  envKey: false,
  ...extra,
})
const PLAN = signIn("plan")
const SIGNED_OUT = signIn("signed-out", "none")

describe("the Fable rule", () => {
  test.each([
    ["Claude Max", "eligible"],
    ["Claude Ultra", "eligible"],
    ["max", "eligible"],
    ["ULTRA", "eligible"],
    [" claude ultra ", "eligible"],
    ["Claude Pro", "insufficient"],
    ["pro", "insufficient"],
    ["team", "insufficient"],
    ["Claude Team", "insufficient"],
    [null, "unknown"],
    [undefined, "unknown"],
    ["", "unknown"],
    [42, "unknown"],
  ])("subscriptionType %j is %s", (value, state) => {
    expect(claudePlanState(value)).toBe(state)
  })

  // Settings › AI names the plan from a closed list only, never the raw string.
  test.each([
    ["Claude Max", "max"], [" claude ultra ", "ultra"], ["Claude Pro", "pro"], ["TEAM", "team"], ["Claude Enterprise", "enterprise"],
    ["Claude Free", undefined], ["<b>max</b>", undefined], ["", undefined], [null, undefined], [42, undefined],
  ])("subscriptionType %j is named %s", (value, name) => {
    expect(claudePlanName(value)).toBe(name)
  })

  const NOW = 10_000_000
  const auth = (state: ClaudePlanState, ageMs: number, who: ClaudeSignIn = PLAN, planRevision = 2): ClaudeAuthRecord => ({
    revision: 2,
    signIn: who,
    plan: { state, fetchedAt: NOW - ageMs, revision: planRevision },
  })
  test.each([
    ["a fresh Max or Ultra plan", auth("eligible", 0), true],
    ["a Max plan read 59 minutes ago", auth("eligible", 59 * 60_000), true],
    ["Claude Code using an API key (API rates, no plan applies)", auth("unknown", 0, signIn("api-key", null, { envKey: true })), true],
    ["Pro", auth("insufficient", 0), false],
    ["an unknown plan (null on Max: claude-code#105649)", auth("unknown", 0), false],
    ["a Max plan read 1 hour ago", auth("eligible", 60 * 60_000), false],
    ["a Max plan read in the future", auth("eligible", -1), false],
    ["a Max plan of an earlier revision", auth("eligible", 0, PLAN, 1), false],
    ["an invalid timestamp", { ...auth("eligible", 0), plan: { state: "eligible" as const, fetchedAt: Number.NaN, revision: 2 } }, false],
    ["no plan", { revision: 2, signIn: PLAN }, false],
    ["no record", undefined, false],
  ])("%s: %s", (_label, record, allowed) => {
    expect(isClaudeFableAllowed(record, NOW)).toBe(allowed)
  })
})

// Guards for three defect classes (review 1c3 round 1): an obsolete read
// restoring a revoked plan; lost updates between two loaders on one mirror;
// a lossy sign-in comparison. Real loaders, fake clock, fake reads, temp dir.
describe("the Claude Code list in the loader", () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const handshake = (subscriptionType: unknown): ClaudeCodeHandshake => ({ models: WALK_ROWS, subscriptionType })
  /** A read the test finishes by hand. */
  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: Error) => void
    const promise = new Promise<T>((ok, fail) => ((resolve = ok), (reject = fail)))
    return { promise, resolve, reject }
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "formulacms-local-models-"))
    roots.push(root)
    let clock = 1_000_000
    const make = (
      readClaude: () => Promise<ClaudeCodeHandshake> = async () => handshake("Claude Ultra"),
      readCodex: () => Promise<ObservedCodexCatalog> = async () => CATALOG
    ) => createLocalToolModelsLoader({ readCodex, readClaude, now: () => clock, root: () => root, identity: noTool })
    return { root, make, tick: (ms: number) => (clock += ms) }
  }
  const fable = (models: ReturnType<typeof builtInLocalToolModels>) =>
    models.claude.models.filter((m) => m.model.startsWith("claude-fable-"))
  const greyed = (models: ReturnType<typeof builtInLocalToolModels>) =>
    fable(models).length > 0 && fable(models).every((m) => m.unavailable === "needsMaxOrUltra")
  const selectable = (models: ReturnType<typeof builtInLocalToolModels>) =>
    fable(models).length > 0 && fable(models).every((m) => m.unavailable === undefined)

  test("the committed list greys Fable: no plan is known", () => {
    expect(fable(builtInLocalToolModels()).map((m) => m.model)).toEqual(["claude-fable-5-2"])
    expect(greyed(builtInLocalToolModels())).toBe(true)
  })

  test.each([
    ["Claude Ultra", PLAN, true],
    ["Claude Max", PLAN, true],
    ["Claude Pro", PLAN, false],
    [null, PLAN, false],
    [undefined, signIn("plan", "other"), false],
    [null, signIn("api-key", "api_key"), true],
    [null, signIn("api-key", null, { envKey: true }), true],
  ] as const)("plan %j with sign-in %j: Fable selectable %s, in the menu and on Save", async (type, who, allowed) => {
    const { make } = setup()
    const loader = make(async () => handshake(type))
    const models = await explicitModels(loader, { claude: who })
    expect(models.claude.source).toBe("installed")
    expect(models.claude.models).toHaveLength(13)
    expect(fable(models).map((m) => m.model)).toEqual(["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5"])
    expect(allowed ? selectable(models) : greyed(models)).toBe(true)
    expect(selectable(make().peek())).toBe(allowed)
    const save = () => assertOfferedLocalToolChoices({ help: { engine: "claude", model: "claude-fable-5-2", effort: "high" } }, loader.peek())
    if (allowed) expect(save).not.toThrow()
    else expect(save).toThrow(/needs a Max or Ultra plan/)
  })

  test("a stale plan greys Fable; a failed refresh keeps the original timestamp; no identity is stored", async () => {
    const { make, root, tick } = setup()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValueOnce(handshake("Claude Max")).mockRejectedValue(new Error("timeout"))
    const loader = make(readClaude)
    expect(selectable(await explicitModels(loader, { claude: PLAN }))).toBe(true)
    tick(61 * 60_000)
    const stale = await explicitModels(loader, { claude: PLAN })
    expect(readClaude).toHaveBeenCalledTimes(2)
    expect(stale.claude.source).toBe("installed") // The stale list still shows…
    expect(greyed(stale)).toBe(true) // …but its plan no longer allows Fable.
    const mirror = JSON.parse(readFileSync(join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH), "utf8"))
    expect(mirror.claudeAuth).toEqual({ revision: 3, signIn: PLAN, plan: { state: "eligible", name: "max", fetchedAt: 1_000_000, revision: 2 } })
    expect(JSON.stringify(mirror)).not.toMatch(/email|organization|configDirectory/u)
  })

  test("the plan's name comes with a current plan only: fresh, then stale, then unknown", async () => {
    const { make, tick } = setup()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValueOnce(handshake("Claude Pro")).mockRejectedValue(new Error("timeout"))
    const loader = make(readClaude)
    expect((await explicitModels(loader, { claude: PLAN })).claude.plan).toBe("pro")
    expect(make().peek().claude.plan).toBe("pro") // Read back from the mirror.
    tick(61 * 60_000)
    expect((await explicitModels(loader, { claude: PLAN })).claude).not.toHaveProperty("plan")
    const unnamed = setup().make(async () => handshake(null))
    expect((await explicitModels(unnamed, { claude: PLAN })).claude).not.toHaveProperty("plan")
  })

  test("P2: a raw sign-in change the displayed status hides (oauth_token → claude.ai) drops the plan; the same values keep it", async () => {
    const { make } = setup()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValueOnce(handshake("Claude Ultra")).mockRejectedValue(new Error("timeout"))
    const loader = make(readClaude)
    await explicitModels(loader, { claude: signIn("plan", "oauth_token") })
    await explicitModels(loader, { claude: signIn("plan", "oauth_token") })
    expect(readClaude).toHaveBeenCalledTimes(1)
    expect(selectable(make().peek())).toBe(true)
    expect(greyed(await explicitModels(loader, { claude: signIn("plan", "claude.ai") }))).toBe(true)
    expect(selectable(make().peek())).toBe(false)
  })

  test("P1: a read that started before a sign-out never restores the plan (warm cache)", async () => {
    const { make, tick } = setup()
    const late = deferred<ClaudeCodeHandshake>()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValueOnce(handshake("Claude Ultra")).mockReturnValueOnce(late.promise)
    const loader = make(readClaude)
    await explicitModels(loader, { claude: PLAN })
    tick(61 * 60_000) // The plan needs a new read; it starts, then the owner signs out.
    const refreshing = explicitModels(loader, { claude: PLAN })
    await flush()
    await explicitModels(loader, { claude: SIGNED_OUT })
    late.resolve(handshake("Claude Ultra"))
    await refreshing
    expect(readClaude).toHaveBeenCalledTimes(2)
    expect(selectable(make().peek())).toBe(false)
    expect(selectable(loader.peek())).toBe(false)
  })

  test("P1: cold cache, and plan → signed-out → plan: the first read is discarded; a fresh read recovers", async () => {
    const { make } = setup()
    const first = deferred<ClaudeCodeHandshake>()
    const second = deferred<ClaudeCodeHandshake>()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const a = make(readClaude)
    const b = make(vi.fn())
    const loadA = explicitModels(a, { claude: PLAN })
    await flush()
    await explicitModels(b, { claude: SIGNED_OUT }) // Another loader observes the sign-out.
    const loadA2 = explicitModels(a, { claude: PLAN }) // Back to the same sign-in: a new revision, a new read.
    await flush()
    first.resolve(handshake("Claude Ultra"))
    await loadA
    expect(selectable(make().peek())).toBe(false)
    second.resolve(handshake("Claude Ultra"))
    await loadA2
    expect(readClaude).toHaveBeenCalledTimes(2)
    expect(selectable(make().peek())).toBe(true)
  })

  test("P1: a Codex refresh in one loader keeps another loader's Claude revocation", async () => {
    const { make, tick } = setup()
    const codex = deferred<ObservedCodexCatalog>()
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValueOnce(CATALOG).mockReturnValueOnce(codex.promise)
    const a = make(async () => handshake("Claude Ultra"), readCodex)
    await explicitModels(a, { codex: "plan" })
    tick(61 * 60_000) // The Codex list is now stale; the Claude plan is read fresh.
    await explicitModels(a, { claude: PLAN })
    expect(selectable(a.peek())).toBe(true)
    const codexRefresh = explicitModels(a, { codex: "plan" })
    await flush()
    const b = make(vi.fn())
    await explicitModels(b, { claude: SIGNED_OUT })
    codex.resolve({ data: [row("gpt-6.1-sol")] })
    await codexRefresh
    for (const loader of [a, b, make()]) expect(selectable(loader.peek())).toBe(false)
    expect(make().peek().codex.models.map((m) => m.model)).toEqual(["gpt-6.1-sol"])
  })

  test("overlapping reads of one tool in two loaders: the older result never overwrites the newer", async () => {
    const { make } = setup()
    const slowClaude = deferred<ClaudeCodeHandshake>()
    const slowCodex = deferred<ObservedCodexCatalog>()
    const a = make(() => slowClaude.promise, () => slowCodex.promise)
    const b = make(async () => handshake("Claude Pro"), async () => ({ data: [row("gpt-6-luna")] }))
    const loadA = explicitModels(a, { claude: PLAN, codex: "plan" })
    await flush()
    await explicitModels(b, { claude: PLAN, codex: "plan" })
    slowClaude.resolve(handshake("Claude Ultra"))
    slowCodex.resolve({ data: [row("gpt-6.1-sol")] })
    await loadA
    const reader = make()
    expect(selectable(reader.peek())).toBe(false) // B's Pro stands.
    expect(reader.peek().codex.models.map((m) => m.model)).toEqual(["gpt-6-luna"])
  })

  // Class guard: every order of three events across two loaders. After the
  // latest observed revocation, no loader's menu offers Fable.
  const EVENTS = ["claude read ends", "sign-out observed", "other loader's Codex read ends"] as const
  const orders = (items: readonly string[]): string[][] =>
    items.length <= 1 ? [[...items]] : items.flatMap((item, i) => orders(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]))
  test.each(orders(EVENTS).map((order) => [order.join(" → "), order] as const))("%s: Fable stays refused", async (_label, order) => {
    const { make } = setup()
    const claude = deferred<ClaudeCodeHandshake>()
    const codex = deferred<ObservedCodexCatalog>()
    const a = make(() => claude.promise)
    const b = make(vi.fn(), () => codex.promise)
    const pending = [explicitModels(a, { claude: PLAN }), explicitModels(b, { codex: "plan" })]
    await flush()
    for (const event of order) {
      if (event === "claude read ends") claude.resolve(handshake("Claude Ultra"))
      else if (event === "sign-out observed") pending.push(explicitModels(b, { claude: SIGNED_OUT }))
      else codex.resolve(CATALOG)
      await flush()
    }
    await Promise.all(pending)
    for (const loader of [a, b, make()]) {
      expect(selectable(loader.peek())).toBe(false)
      expect(greyed(loader.peek())).toBe(true)
    }
  })

  test("an old plan record (a sign-in string, no revision) and a future plan time count as unknown", () => {
    const { root, make } = setup()
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    mkdirSync(dirname(path), { recursive: true })
    const claude = { fetchedAt: 1_000_000, models: [{ model: "claude-fable-5-2", name: "Fable 5.2", effortsDeclared: true, efforts: ["high"] }] }
    const write = (body: object) => writeFileSync(path, JSON.stringify({ version: 1, claude, ...body }), "utf8")
    write({ claude: { ...claude, plan: { state: "eligible", fetchedAt: 1_000_000, signIn: "plan" } } })
    expect(selectable(make().peek())).toBe(false)
    write({ claudeAuth: { revision: 1, signIn: PLAN, plan: { state: "eligible", fetchedAt: 1_000_001, revision: 1 } } })
    expect(selectable(make().peek())).toBe(false)
    write({ claudeAuth: { revision: 1, signIn: { ...PLAN, email: "x" }, plan: { state: "eligible", fetchedAt: 1_000_000, revision: 1 } } })
    expect(selectable(make().peek())).toBe(true) // Extra keys are dropped, not stored.
    write({ claudeAuth: { revision: 1, signIn: "plan", plan: { state: "eligible", fetchedAt: 1_000_000, revision: 1 } } })
    expect(selectable(make().peek())).toBe(false)
    write({ claudeAuth: { revision: 1, signIn: PLAN, plan: { state: "eligible", fetchedAt: 1_000_000, revision: 1 } } })
    expect(selectable(make().peek())).toBe(true)
  })

  test("a run's list is membership only: no plan and no greyed mark, whatever the cached plan says", async () => {
    for (const type of ["Claude Ultra", "Claude Pro"]) {
      const { make } = setup()
      await explicitModels(make(async () => handshake(type)), { claude: PLAN })
      const offered = make().peekClaude()
      expect(Object.keys(offered)).toEqual(["authoritative", "models"])
      expect(offered.models.map((m) => m.model)).toContain("claude-fable-5-2")
      for (const row of offered.models) expect(Object.keys(row)).toEqual(["model", "efforts"])
    }
  })

  test("loads that run at the same time share one Claude read; a Claude read keeps the Codex list", async () => {
    const { make } = setup()
    const read = deferred<ClaudeCodeHandshake>()
    const readClaude = vi.fn(() => read.promise)
    const readCodex = vi.fn(async () => CATALOG)
    const loader = make(readClaude, readCodex)
    await explicitModels(loader, { codex: "plan" })
    const both = Promise.all([explicitModels(loader, { claude: PLAN }), explicitModels(loader, { claude: PLAN })])
    await flush()
    read.resolve(handshake("Claude Ultra"))
    const [x, y] = await both
    expect(readClaude).toHaveBeenCalledTimes(1)
    expect(withoutObservation(x)).toEqual(withoutObservation(y))
    expect(make().peek().codex.source).toBe("installed")
    expect(readCodex).toHaveBeenCalledTimes(1)
  })

  test("an older read that ends never clears the newer one: a load during the newer read shares it", async () => {
    const { make } = setup()
    const older = deferred<ClaudeCodeHandshake>()
    const newer = deferred<ClaudeCodeHandshake>()
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise).mockResolvedValue(handshake("Claude Pro"))
    const loader = make(readClaude)
    const first = explicitModels(loader, { claude: PLAN })
    await flush()
    const OTHER = signIn("plan", "oauth_token")
    const second = explicitModels(loader, { claude: OTHER }) // A sign-in change: a new revision, a new read.
    await flush()
    older.resolve(handshake("Claude Pro"))
    await first
    const third = explicitModels(loader, { claude: OTHER }) // Same revision as the newer read: it shares it.
    await flush()
    expect(readClaude).toHaveBeenCalledTimes(2)
    newer.resolve(handshake("Claude Ultra"))
    await Promise.all([second, third])
    expect(selectable(make().peek())).toBe(true)
  })
})

// Item 11 (AI-SETTINGS-BUGS): an upgraded or newly installed tool shows its own
// list on the next page load. Fake identities, fake reads, fake clock, temp dir.
describe("a changed installed tool", () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const OLD: ObservedCodexCatalog = { data: [row("gpt-6-luna"), row("gpt-6.1-sol")] }
  const NEW: ObservedCodexCatalog = { data: [row("gpt-6.1-sol"), row("gpt-6.2-nova", { displayName: "GPT-6.2-Nova" })] }
  const handshake = (subscriptionType: unknown, rows: ClaudeCodeHandshake["models"] = WALK_ROWS): ClaudeCodeHandshake => ({ models: rows, subscriptionType })
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "formulacms-local-models-"))
    roots.push(root)
    let clock = 1_000_000
    const tools: { claude?: string; codex?: string } = { claude: "claude-1", codex: "codex-1" }
    const identity = vi.fn((tool: "claude" | "codex") => tools[tool])
    const make = (
      readCodex: () => Promise<ObservedCodexCatalog> = async () => OLD,
      readClaude: () => Promise<ClaudeCodeHandshake> = async () => handshake("Claude Max")
    ) => createLocalToolModelsLoader({ readCodex, readClaude, now: () => clock, root: () => root, identity })
    const mirror = () => JSON.parse(readFileSync(join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH), "utf8"))
    return { root, tools, identity, make, mirror, tick: (ms: number) => (clock += ms), now: () => clock }
  }
  const ids = (models: ReturnType<typeof builtInLocalToolModels>) => models.codex.models.map((m) => m.model)
  const both = { codex: "plan", claude: PLAN } as const
  const fableSelectable = (models: ReturnType<typeof builtInLocalToolModels>) =>
    models.claude.models.filter((m) => m.model.startsWith("claude-fable-")).every((m) => m.unavailable === undefined)

  test("a fresh list from the same installed tool is not read again", async () => {
    const readCodex = vi.fn(async () => OLD)
    const readClaude = vi.fn(async () => handshake("Claude Max"))
    const { make, tick } = setup()
    const loader = make(readCodex, readClaude)
    await explicitModels(loader, both)
    tick(30 * 60_000)
    await explicitModels(loader, both)
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(readClaude).toHaveBeenCalledTimes(1)
  })

  test("an explicit model check after an executable change bypasses the old identity cooldown", async () => {
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValueOnce(OLD).mockResolvedValue(NEW)
    const fewer = WALK_ROWS.filter((r) => r.resolvedModel !== "claude-opus-4-6")
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValueOnce(handshake("Claude Pro")).mockResolvedValue(handshake("Claude Max", fewer))
    const { make, tools, tick, mirror } = setup()
    const loader = make(readCodex, readClaude)
    const before = await explicitModels(loader, both)
    expect(ids(before)).toEqual(["gpt-6-luna", "gpt-6.1-sol"])
    expect(fableSelectable(before)).toBe(false)
    tick(60_000)
    tools.codex = "codex-2"
    tools.claude = "claude-2"
    const after = await explicitModels(loader, both)
    expect(readCodex).toHaveBeenCalledTimes(2)
    expect(readClaude).toHaveBeenCalledTimes(2)
    expect(ids(after)).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(after.claude.models.map((m) => m.model)).not.toContain("claude-opus-4-6")
    // The re-read refreshes the plan as an expired-list re-read does.
    expect(fableSelectable(after)).toBe(true)
    expect(mirror()).toMatchObject({ codexTool: "codex-2", claude: { tool: "claude-2" } })
  })

  test("an installed tool that cannot be read now (undefined) keeps a fresh list", async () => {
    const readCodex = vi.fn(async () => OLD)
    const readClaude = vi.fn(async () => handshake("Claude Max"))
    const { make, tools } = setup()
    const loader = make(readCodex, readClaude)
    await explicitModels(loader, both)
    delete tools.codex
    delete tools.claude
    await explicitModels(loader, both)
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(readClaude).toHaveBeenCalledTimes(1)
  })

  test("a legacy mirror without genuine discovery metadata cannot establish hourly admission", async () => {
    const { root, make, tick, now } = setup()
    const path = join(root, LOCAL_TOOL_MODELS_RELATIVE_PATH)
    mkdirSync(dirname(path), { recursive: true })
    const rows = [{ model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low"] }]
    // An invalid identity value counts as absent too.
    writeFileSync(path, JSON.stringify({ version: 1, fetchedAt: now(), codex: rows, codexTool: 42 }), "utf8")
    const readCodex = vi.fn(async () => NEW)
    const loader = make(readCodex)
    expect(ids(loader.peek())).toEqual(["gpt-6-luna"])
    expect(loader.peek().codex.checks?.genuine).toBe(false)
    expect(ids(await explicitModels(loader, { codex: "plan" }))).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(readCodex).toHaveBeenCalledTimes(1)
    tick(61 * 60_000)
    expect(ids(await explicitModels(loader, { codex: "plan" }))).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(readCodex).toHaveBeenCalledTimes(2)
  })

  test("the list keeps the identity read when its read started, so a change during the read is caught next time", async () => {
    let finish!: (catalog: ObservedCodexCatalog) => void
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>()
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockResolvedValue(NEW)
    const { make, tools, mirror } = setup()
    const loader = make(readCodex)
    const first = explicitModels(loader, { codex: "plan" })
    await flush()
    tools.codex = "codex-2" // The tool is upgraded while the old one answers.
    finish(OLD)
    await first
    expect(mirror().codexTool).toBeUndefined()
    expect(ids(await explicitModels(loader, { codex: "plan" }))).toEqual(["gpt-6.1-sol", "gpt-6.2-nova"])
    expect(readCodex).toHaveBeenCalledTimes(2)
    expect(mirror().codexTool).toBe("codex-2")
  })

  test("the mirror keeps codexTool and claude.tool; another loader reads them back", async () => {
    const { make, mirror, tools } = setup()
    const loaded = await explicitModels(make(), both)
    expect(mirror()).toMatchObject({ version: 1, codexTool: "codex-1", claude: { tool: "claude-1" } })
    const readCodex = vi.fn(async () => NEW)
    const readClaude = vi.fn(async () => handshake("Claude Max"))
    const other = make(readCodex, readClaude)
    expect(withoutObservation(await explicitModels(other, both))).toEqual(withoutObservation(loaded))
    expect(readCodex).not.toHaveBeenCalled()
    expect(readClaude).not.toHaveBeenCalled()
    tools.codex = "codex-2"
    await explicitModels(other, both)
    expect(readCodex).toHaveBeenCalledTimes(1)
    expect(readClaude).not.toHaveBeenCalled()
  })

  test("a peek never reads the installed tool's identity", async () => {
    const { make, identity } = setup()
    await explicitModels(make(), both)
    identity.mockClear()
    const reader = make()
    reader.peek()
    reader.peekClaude()
    expect(identity).not.toHaveBeenCalled()
  })
})

// Batch3: the private mirror owns connection facts and genuine discovery time.
describe("local Settings check snapshots", () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "formulacms-model-checks-"))
    roots.push(root)
    let clock = 10_000_000
    let executable = "v1"
    const readCodex = vi.fn<() => Promise<ObservedCodexCatalog>>().mockResolvedValue(CATALOG)
    const readClaude = vi.fn<() => Promise<ClaudeCodeHandshake>>().mockResolvedValue({ models: [{ value: "claude-sonnet-5-5", supportedEffortLevels: ["low", "high"] }], subscriptionType: "Claude Max" })
    const make = () => createLocalToolModelsLoader({ root: () => root, now: () => clock, identity: () => executable, readCodex, readClaude })
    return { root, make, readCodex, readClaude, tick: (ms: number) => { clock += ms }, identity: (value: string) => { executable = value } }
  }
  const status = { codex: "plan", claude: PLAN } as const

  test.each(["claude", "codex"] as const)("%s shared provider view retains history and disables stale discoveries for every observed failure", async (tool) => {
    const f = setup()
    const initial = await f.make().load(status, { observe: true })
    expect(localToolProviderView(initial[tool].checks)).toMatchObject({ status: "unchecked", modelsReady: false, everConnected: false })
    const success = await f.make().load(status, { force: tool, connection: true })
    const checkedAt = success.snapshot.checks!.connection!.checkedAt
    expect(localToolProviderView(success.snapshot.checks)).toMatchObject({ status: "plan", modelsReady: true, everConnected: true })
    expect(localToolProviderView((await f.make().load(status, { observe: true }))[tool].checks)).toMatchObject({ status: "plan", checkedAt, modelsReady: true })
    // A passive "unknown" is no failure (see the timed-out probe test below).
    for (const failed of ["signed-out", "not-installed"] as const) {
      const observed = await f.make().load(tool === "codex" ? { codex: failed } : { claude: signIn(failed, "none") }, { observe: true })
      expect(localToolProviderView(observed[tool].checks)).toMatchObject({ status: failed, checkedAt, everConnected: true, modelsReady: false })
      expect(observed[tool].models).toEqual(success.snapshot.models)
      await f.make().load(status, { force: tool, connection: true })
    }
    f.identity("v2")
    const changed = await f.make().load(status, { observe: true })
    expect(localToolProviderView(changed[tool].checks)).toMatchObject({ status: "identity-changed", checkedAt, modelsReady: false })
    // Login succeeds, discovery fails: retain connection fact, refuse model controls.
    const read = tool === "codex" ? f.readCodex : f.readClaude
    read.mockRejectedValueOnce(new Error("offline"))
    const failed = await f.make().load(status, { force: tool, connection: true })
    expect(localToolProviderView(failed.snapshot.checks)).toMatchObject({ status: "plan", modelsReady: false })
    expect(failed.snapshot.models).toEqual(success.snapshot.models)
    const restored = await f.make().load(status, { force: tool })
    expect(localToolProviderView(restored.snapshot.checks)).toMatchObject({ status: "plan", modelsReady: true })
    expect(restored.snapshot.models).toEqual(success.snapshot.models)
    expect(localToolProviderView({ genuine: true, lastSuccessAt: 1 })).toMatchObject({ status: "unchecked", modelsReady: false, everConnected: false })
  })

  test("observation starts unchecked without model discovery or a success timestamp", async () => {
    const { make, readCodex, readClaude } = setup()
    const page = await make().load(status, { observe: true })
    for (const tool of ["claude", "codex"] as const) {
      expect(page[tool].checks).toMatchObject({ genuine: false, everConnected: false, running: false })
      expect(page[tool].checks?.connection).toBeUndefined()
      expect(page[tool].checks?.modelCheck).toBeUndefined()
    }
    expect(readCodex).not.toHaveBeenCalled()
    expect(readClaude).not.toHaveBeenCalled()
  })

  test.each(["claude", "codex"] as const)("%s normal loads never discover missing, expired or changed-executable lists", async (tool) => {
    const f = setup()
    const read = tool === "codex" ? f.readCodex : f.readClaude
    const loader = f.make()
    await loader.load(status)
    expect(read).not.toHaveBeenCalled()
    const first = await loader.load(status, { force: tool, connection: true })
    f.tick(2 * 3_600_000)
    const stale = await f.make().load(status)
    expect(stale[tool].models).toEqual(first.snapshot.models)
    expect(stale[tool].checks?.lastSuccessAt).toBe(first.snapshot.checks?.lastSuccessAt)
    f.identity("v2")
    const changed = await f.make().load(status)
    expect(localToolProviderView(changed[tool].checks)).toMatchObject({ status: "identity-changed", modelsReady: false })
    expect(changed[tool].models).toEqual(first.snapshot.models)
    expect(read).toHaveBeenCalledTimes(1)
  })

  test.each(["claude", "codex"] as const)("%s failed initialization is not retried by connection checks; explicit models recover immediately", async (tool) => {
    const f = setup()
    const read = tool === "codex" ? f.readCodex : f.readClaude
    read.mockRejectedValueOnce(new Error("offline"))
    const failed = await f.make().load(status, { force: tool, connection: true })
    expect(failed.outcome).toBe("failed")
    f.tick(3_600_001)
    const connection = await f.make().load(status, { force: tool, connection: true })
    expect(localToolProviderView(connection.snapshot.checks)).toMatchObject({ status: "plan", modelsReady: false })
    expect(read).toHaveBeenCalledTimes(1)
    const recovered = await f.make().load(status, { force: tool })
    expect(localToolProviderView(recovered.snapshot.checks)).toMatchObject({ status: "plan", modelsReady: true })
    expect(read).toHaveBeenCalledTimes(2)
  })

  // Oracle clean rehearsal 2026-11-26: after an in-place source refresh the
  // first Settings render recompiled for 21 s, the 3 s status probes timed
  // out, and both tools showed "Check failed" although nobody checked them.
  test.each(["claude", "codex"] as const)("%s passive observation never turns a status probe that timed out into a failed check", async (tool) => {
    const f = setup()
    const timedOut = tool === "codex" ? { codex: "unknown" as const } : { claude: signIn("unknown", null) }
    const first = await f.make().load(status, { observe: true })
    const revision = first[tool].checks?.revision
    for (const observed of [await f.make().load(timedOut, { observe: true }), await f.make().load(timedOut)]) {
      expect(localToolProviderView(observed[tool].checks)).toMatchObject({ status: "unchecked", modelsReady: false })
      expect(observed[tool].checks?.revision).toBe(revision)
    }
    // Back to the real answer: no invalidation was recorded for the timeout.
    expect((await f.make().load(status, { observe: true }))[tool].checks?.revision).toBe(revision)
    // After an explicit success, a timed-out probe keeps that last explicit result.
    const success = await f.make().load(status, { force: tool, connection: true })
    const checkedAt = success.snapshot.checks!.connection!.checkedAt
    const kept = await f.make().load(timedOut, { observe: true })
    expect(localToolProviderView(kept[tool].checks)).toMatchObject({ status: "plan", checkedAt, modelsReady: true })
    expect(kept[tool].checks?.revision).toBe(success.snapshot.checks?.revision)
    // Only an explicit Check connection records the failure.
    const explicit = await f.make().load(timedOut, { force: tool, connection: true })
    expect(localToolProviderView(explicit.snapshot.checks)).toMatchObject({ status: "check-failed", modelsReady: false })
  })

  // Review 8 P3 #1: "Check for new models" runs the status probe too; a probe
  // that gave no answer records nothing and the screen says which check to run.
  test.each(["claude", "codex"] as const)("%s model check whose status probe timed out keeps the last explicit result", async (tool) => {
    const f = setup()
    const timedOut = tool === "codex" ? { codex: "unknown" as const } : { claude: signIn("unknown", null) }
    const success = await f.make().load(status, { force: tool, connection: true })
    const read = tool === "codex" ? f.readCodex : f.readClaude
    const reads = read.mock.calls.length
    const check = await f.make().load(timedOut, { force: tool })
    expect(check.outcome).toBe("unavailable")
    expect(check.snapshot.checks?.revision).toBe(success.snapshot.checks?.revision)
    expect(localToolProviderView(check.snapshot.checks)).toMatchObject({ status: "plan", checkedAt: success.snapshot.checks!.connection!.checkedAt, modelsReady: true })
    expect(check.snapshot.models).toEqual(success.snapshot.models)
    expect(read).toHaveBeenCalledTimes(reads)
    // A real answer still counts during a model check.
    const signedOut = await f.make().load(tool === "codex" ? { codex: "signed-out" } : { claude: signIn("signed-out", "none") }, { force: tool })
    expect(localToolProviderView(signedOut.snapshot.checks)).toMatchObject({ status: "signed-out", modelsReady: false })
  })

  test("a parsed Claude sign-in with an unknown method is a real change, never a passive failed check", async () => {
    const f = setup()
    await f.make().load(status, { force: "claude", connection: true })
    const changed = await f.make().load({ claude: signIn("unknown", "other") }, { observe: true })
    expect(localToolProviderView(changed.claude.checks)).toMatchObject({ status: "identity-changed", modelsReady: false })
    const never = await setup().make().load({ claude: signIn("unknown", "other") }, { observe: true })
    expect(localToolProviderView(never.claude.checks)).toMatchObject({ status: "unchecked" })
  })

  test("unknown observations never start discovery or certify a connection from genuine rows", async () => {
    const f = setup()
    const first = await f.make().load(status, { force: "codex", connection: true })
    const unknown = await f.make().load({ codex: "unknown" }, { force: "codex", connection: true })
    expect(unknown.outcome).toBe("unavailable")
    expect(unknown.snapshot.models).toEqual(first.snapshot.models)
    expect(localToolProviderView(unknown.snapshot.checks)).toMatchObject({ status: "check-failed", modelsReady: false, everConnected: true })
    expect(f.readCodex).toHaveBeenCalledTimes(1)
  })

  test("only an explicit model check changes an initialized list and its timestamp", async () => {
    const f = setup()
    const first = await f.make().load(status, { force: "codex", connection: true })
    f.readCodex.mockResolvedValue({ data: [row("gpt-6.2-nova")] })
    f.tick(3_600_001)
    const connection = await f.make().load(status, { force: "codex", connection: true })
    expect(connection.snapshot.models).toEqual(first.snapshot.models)
    expect(connection.snapshot.checks?.lastSuccessAt).toBe(10_000_000)
    const updated = await f.make().load(status, { force: "codex" })
    expect(updated.snapshot.models.map((m) => m.model)).toEqual(["gpt-6.2-nova"])
    expect(updated.snapshot.checks?.lastSuccessAt).toBe(13_600_001)
  })

  test.each(["claude", "codex"] as const)("%s connection time and success admission survive reload through the exact hour", async (tool) => {
    const { make, tick, readCodex, readClaude } = setup()
    const first = await make().load(status, { force: tool, connection: true })
    expect(first.snapshot.checks).toMatchObject({ connection: { status: "plan", checkedAt: 10_000_000, everConnected: true }, genuine: true, modelCheck: { result: "found", attemptedAt: 10_000_000, lastSuccessAt: 10_000_000, nextRefreshAt: 13_600_000 } })
    tick(3_599_999)
    const reloaded = make()
    expect(reloaded.peek()[tool].checks).toEqual({ ...first.snapshot.checks, observedAt: expect.any(Number) })
    const blocked = await reloaded.load(status, { force: tool })
    expect(blocked.snapshot.checks).toEqual({ ...first.snapshot.checks, observedAt: expect.any(Number) })
    const read = tool === "claude" ? readClaude : readCodex
    expect(read).toHaveBeenCalledTimes(1)
    tick(1)
    const eligible = await reloaded.load(status, { force: tool })
    expect(read).toHaveBeenCalledTimes(2)
    expect(eligible.snapshot.checks?.modelCheck).toMatchObject({ result: "upToDate", lastSuccessAt: 13_600_000, nextRefreshAt: 17_200_000 })
    expect(eligible.snapshot.checks?.connection?.checkedAt).toBe(10_000_000)
  })

  test.each(["claude", "codex"] as const)("%s failure retains the genuine list/date and retries immediately after reload", async (tool) => {
    const { make, tick, readCodex, readClaude } = setup()
    const first = await make().load(status, { force: tool, connection: true })
    tick(3_600_000)
    const read = tool === "claude" ? readClaude : readCodex
    read.mockRejectedValueOnce(new Error("no response"))
    const failed = await make().load(status, { force: tool })
    expect(failed).toMatchObject({ outcome: "failed", models: [], snapshot: { models: first.models, checks: { modelCheck: { result: "failed", lastSuccessAt: 10_000_000 } } } })
    expect(failed.snapshot.checks?.modelCheck?.nextRefreshAt).toBeUndefined()
    const recovered = await make().load(status, { force: tool })
    expect(recovered.outcome).toBe("success")
    expect(read).toHaveBeenCalledTimes(3)
  })

  test("Claude auth success and empty discovery is a persisted failure, never installed fallback", async () => {
    const { make, readClaude } = setup()
    readClaude.mockResolvedValue({ models: [], subscriptionType: "Claude Max" })
    const read = await make().load(status, { force: "claude", connection: true })
    expect(read).toMatchObject({ outcome: "failed", models: [], snapshot: { source: "built-in", checks: { genuine: false, everConnected: true, connection: { status: "plan", checkedAt: 10_000_000 }, modelCheck: { result: "failed" } } } })
    const saved = make().peek().claude.checks
    expect(saved?.modelCheck?.lastSuccessAt).toBeUndefined()
    expect(saved?.modelCheck?.nextRefreshAt).toBeUndefined()
    expect(saved?.everConnected).toBe(true)
  })

  test("a repeated connection check after the success hour changes only the connection clock", async () => {
    const { make, tick, readCodex } = setup()
    const first = await make().load(status, { force: "codex", connection: true })
    tick(3_600_001)
    const again = await make().load(status, { force: "codex", connection: true })
    expect(again.snapshot.checks?.connection?.checkedAt).toBe(13_600_001)
    expect(again.snapshot.checks?.modelCheck).toEqual(first.snapshot.checks?.modelCheck)
    expect(readCodex).toHaveBeenCalledTimes(1)
  })

  test("connection history survives observation invalidation even without a genuine list", async () => {
    const { make, readClaude } = setup()
    readClaude.mockResolvedValue({ models: [], subscriptionType: "Claude Max" })
    await make().load(status, { force: "claude", connection: true })
    await make().load({ claude: SIGNED_OUT }, { observe: true })
    const signedOut = await make().load({ claude: SIGNED_OUT }, { force: "claude", connection: true })
    expect(signedOut.snapshot.checks).toMatchObject({ everConnected: true, connection: { status: "signed-out", everConnected: true } })
  })

  test("initial discovered IDs matching bundled rows still count as found", async () => {
    const { make, readCodex } = setup()
    readCodex.mockResolvedValue({ data: builtInLocalToolModels().codex.models.map((model) => row(model.model)) })
    const result = await make().load(status, { force: "codex" })
    expect(result.snapshot.checks?.modelCheck?.result).toBe("found")
  })

  test.each(["success", "failure"] as const)("a stale %s cannot overwrite a newer executable's result", async (outcome) => {
    const { make, readCodex, identity } = setup()
    let resolve!: (value: ObservedCodexCatalog) => void
    let reject!: (reason: Error) => void
    readCodex.mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no }))
    const loader = make()
    const old = loader.load(status, { force: "codex" })
    identity("v2")
    const latest = await loader.load(status, { force: "codex" })
    if (outcome === "success") resolve({ data: [row("gpt-6-luna")] })
    else reject(new Error("stale timeout"))
    expect((await old).outcome).toBe("failed")
    expect(withoutObservation(loader.peek().codex)).toEqual(withoutObservation(latest.snapshot))
    expect(withoutObservation(make().peek().codex)).toEqual(withoutObservation(latest.snapshot))
  })

  test.each(["success", "failure"] as const)("a stale Claude %s cannot undo sign-out, and re-sign-in can retry", async (outcome) => {
    const { make, readClaude } = setup()
    let resolve!: (value: ClaudeCodeHandshake) => void
    let reject!: (reason: Error) => void
    readClaude.mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no }))
    const loader = make()
    const old = loader.load(status, { force: "claude", connection: true })
    await loader.load({ claude: SIGNED_OUT }, { force: "claude", connection: true })
    if (outcome === "success") resolve({ models: [{ value: "claude-fable-5-2" }], subscriptionType: "Claude Max" })
    else reject(new Error("stale timeout"))
    await old
    const revoked = make().peek().claude
    expect(revoked.plan).toBeUndefined()
    expect(revoked.checks?.connection?.status).toBe("signed-out")
    expect(revoked.checks?.everConnected).toBe(true)
    expect(revoked.checks?.modelCheck).toBeUndefined()
    expect((await loader.load(status, { force: "claude", connection: true })).outcome).toBe("success")
  })

  test("missing Claude efforts survive the mirror while no previous plan name leaks", async () => {
    const { make, tick, readClaude } = setup()
    await make().load(status, { force: "claude" })
    tick(3_600_000)
    readClaude.mockResolvedValue({ models: [{ value: "claude-sonnet-5-5" }], subscriptionType: null })
    const read = await make().load(status, { force: "claude" })
    expect(read.snapshot.plan).toBeUndefined()
    expect(read.models[0]).toMatchObject({ efforts: expect.arrayContaining(["high"]), effortsDeclared: false })
    expect(make().peek().claude.models[0]).toEqual(read.models[0])
  })

  test.each([
    { value: "claude-sonnet-5-5" },
    { value: "fable", resolvedModel: "claude-fable-5-2" },
    { value: "claude-sonnet-9-0" },
    { value: "claude-sonnet-5-5", supportedEffortLevels: [] },
    { value: "claude-sonnet-5-5", supportedEffortLevels: ["low"] },
    { value: "claude-fable-5-2", supportedEffortLevels: ["high", "max"] },
  ])("server rows and mirror retain runtime efforts and declaration status for $value", async (row) => {
    const { make, readClaude } = setup()
    readClaude.mockResolvedValue({ models: [row], subscriptionType: "Claude Ultra" })
    const result = await make().load(status, { force: "claude" })
    const runtime = make().peekClaude()
    expect(runtime.models).toEqual(claudeOfferedFromHandshake([row]).models)
    expect(runtime.models[0].efforts.length).toBeGreaterThan(0)
    const effortsDeclared = (row.supportedEffortLevels?.length ?? 0) > 0
    expect(result.models[0]).toMatchObject({ efforts: runtime.models[0].efforts, effortsDeclared })
    expect(make().peek().claude.models[0]).toEqual(result.models[0])
    expect(readClaude).toHaveBeenCalledTimes(1)
  })
})

test("observation keys increase across loader instances at equal and backwards server times without altering discovery", () => {
  let at = 1_000_000
  const options = { root: () => undefined as unknown as string, now: () => at, readCodex: async () => CATALOG, identity: noTool }
  // No real mirror: isolated temporary directory.
  const root = mkdtempSync(join(tmpdir(), "observation-clock-"))
  try {
    const first = createLocalToolModelsLoader({ ...options, root: () => root })
    const second = createLocalToolModelsLoader({ ...options, root: () => root })
    const a = first.peek().claude.checks!
    const b = second.peek().claude.checks!
    at -= 100
    const c = first.peek().claude.checks!
    expect(b.observedAt).toBeGreaterThan(a.observedAt!)
    expect(c.observedAt).toBeGreaterThan(b.observedAt!)
    expect([a.revision, b.revision, c.revision]).toEqual([0, 0, 0])
    expect(c.connection).toBeUndefined()
    expect(c.modelCheck).toBeUndefined()
  } finally { rmSync(root, { recursive: true, force: true }) }
})
