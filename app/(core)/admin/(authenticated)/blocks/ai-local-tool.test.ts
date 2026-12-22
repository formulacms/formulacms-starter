// @vitest-environment node
// The Block creator on the local tool chosen in Settings › AI (ADR-0057).
// The engine factory is replaced, so no `claude` or `codex` command runs.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { builtInLocalToolModels, type LocalToolModels } from "@/scripts/lib/dev-ai-selection"
import { ADMIN_AI_SETTINGS_SERVER_BINDING } from "@/components/admin/contributions/ai-settings.server"

const mocks = vi.hoisted(() => ({
  createEngine: vi.fn(),
  generate: vi.fn(),
  generateWithLocalApi: vi.fn(),
  createLocalAccounting: vi.fn(),
  fetchAuthQuery: vi.fn(),
  fetchAuthMutation: vi.fn(),
  isLocalToolRequest: vi.fn(),
  readDevAiSelection: vi.fn(),
  keyPresence: vi.fn(),
  requireInstallationOwner: vi.fn(),
  locale: "en" as "en" | "fr",
  localChecks: undefined as object | undefined,
  inspectLocalTools: vi.fn(),
  loadLocalToolModels: vi.fn(),
}))

vi.mock("server-only", () => ({}))
vi.mock("@/components/admin/ai-settings-screen", () => ({ AiSettingsRoute: () => null }))
vi.mock("@/scripts/lib/dev-ai-connections", () => ({ inspectLocalTools: mocks.inspectLocalTools }))
// The owner's admin language, with the real dictionaries.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl")
  const messages = { en: (await import("@/messages/admin/en.json")).default, fr: (await import("@/messages/admin/fr.json")).default }
  return {
    getTranslations: async (namespace: string) =>
      createTranslator({ locale: mocks.locale, messages: messages[mocks.locale], namespace: namespace as never }),
  }
})
vi.mock("@/lib/assert-local-dev", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/assert-local-dev")>()),
  assertLocalDevelopment: vi.fn(),
  isLocalDevelopment: () => true,
}))
vi.mock("@/lib/local-request", () => ({
  isLocalToolRequest: mocks.isLocalToolRequest,
}))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: mocks.fetchAuthQuery,
  fetchAuthMutation: mocks.fetchAuthMutation,
}))
vi.mock("@/lib/owner-server", () => ({
  requireInstallationOwner: mocks.requireInstallationOwner,
}))
vi.mock("@/lib/local-api-keys-file", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/local-api-keys-file")>()),
  localProviderKeyPresenceNow: mocks.keyPresence,
}))
vi.mock("@/scripts/lib/dev-ai-selection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/scripts/lib/dev-ai-selection")>()),
  readDevAiSelection: mocks.readDevAiSelection,
}))
// The same fixed model snapshots reach readiness and preparation. No status
// command, discovery or private local mirror is used by these tests.
vi.mock("@/scripts/lib/local-tool-models", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/scripts/lib/local-tool-models")>()
  return {
    ...original,
    loadLocalToolModels: mocks.loadLocalToolModels,
    peekLocalToolModels: () => {
      const models = connectedModels()
      return mocks.localChecks ? { ...models, codex: { ...models.codex, checks: mocks.localChecks } } : models
    },
  }
})
vi.mock("@/scripts/lib/ai-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/scripts/lib/ai-engine")>()),
  createEngine: mocks.createEngine,
}))
vi.mock("@/scripts/lib/ai-api-engine", () => ({
  generateWithLocalApi: mocks.generateWithLocalApi,
}))
vi.mock("@/lib/ai/local-accounting", () => ({
  createLocalAccounting: mocks.createLocalAccounting,
}))
// The funding lookup runs the tool's status command; never here.
vi.mock("@/lib/ai/local-tool-funding", () => ({
  fundingForAuditEngine: async (engine: string) =>
    engine === "claude-cli" || engine === "codex-cli" ? "plan" : undefined,
}))
vi.mock("@/convex/lib/localAiAuditProof", () => ({
  signLocalAiAudit: async (event: object) => event,
}))
vi.mock("@/convex/lib/blocks/presentations", () => ({
  readBlockPresentationCatalog: async () => ({
    installedTypes: [],
    contractDigests: {},
  }),
}))

import { getFunctionName } from "convex/server"
import {
  createBlockRendererProposalDev,
  createTextBlockProposalDev,
} from "./ai-actions"
import { LOCAL_TOOL_REFUSED_MESSAGE } from "../pages/local-ai-routing"

const CODEX = { engine: "codex", model: "gpt-6.1-sol", effort: "high" } as const
const SAVED = { choices: { anthropic: [], openrouter: [], openai: [{ model: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: ["high"], providerDefault: "high" }] }, defaults: {}, catalog: [], instructions: "Keep it short.", tuple: { mode: "catalog", provider: "openai", model: "gpt-6.1-sol", reasoning: { kind: "effort", effort: "high" } } }

function blockCreatorOn(choice: object | null) {
  mocks.readDevAiSelection.mockReturnValue({
    version: 3,
    engine: "openrouter",
    ...(choice ? { tasks: { "vision-spec": choice, "renderer-jsx": choice } } : {}),
  })
}

const auditRows = () =>
  mocks.fetchAuthMutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === "agents/localGeneration:recordAudit")
    .map(([, row]) => row)

function connectedModels(): Record<"claude" | "codex", LocalToolModels["claude"]> {
  const builtIn = builtInLocalToolModels()
  const checks = {
    genuine: true, connection: { status: "plan" as const, checkedAt: 1234, everConnected: true },
    modelCheck: { result: "found" as const, attemptedAt: 2345, lastSuccessAt: 2345 },
  }
  return { claude: { ...builtIn.claude, checks }, codex: { ...builtIn.codex, checks } }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.locale = "en"
  mocks.localChecks = undefined
  mocks.inspectLocalTools.mockResolvedValue({ codex: "plan", claudeSignIn: { status: "plan", loggedIn: true, authMethod: "claude.ai", envKey: false } })
  mocks.loadLocalToolModels.mockResolvedValue(connectedModels())
  mocks.requireInstallationOwner.mockResolvedValue({ authId: "owner-auth" })
  mocks.isLocalToolRequest.mockResolvedValue(true)
  mocks.fetchAuthQuery.mockImplementation(async (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference)
    if (name === "cms/owner:getOwnerSession") return { authId: "owner-auth" }
    if (name === "cms/modules:effective") return { modules: [{ id: "ai", outcome: "on" }] }
    return SAVED
  })
  mocks.keyPresence.mockReturnValue({ anthropic: false, openrouter: false, openai: false })
  blockCreatorOn(CODEX)
  mocks.generate.mockResolvedValue({
    text: "The proposal",
    output: "",
    selected: { lane: "local-build", engine: "codex-cli", model: "gpt-6.1-sol", effort: "high" },
    identityEvidence: "selected-only",
    attempts: 1,
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    finishReason: "stop",
  })
  mocks.createEngine.mockReturnValue({ id: "codex", generate: mocks.generate })
})

describe("Block creator on a local tool", () => {
  test("runs the tool with the saved model and effort; no API engine, no accounting", async () => {
    await expect(
      createTextBlockProposalDev({ brief: "A pricing table" })
    ).resolves.toEqual({
      proposal: "The proposal",
      specJson: null,
      decomposition: null,
      modelId: "gpt-6.1-sol",
    })
    expect(mocks.createEngine).toHaveBeenCalledWith("codex", {
      engineModel: "gpt-6.1-sol",
      engineEffort: "high",
    })
    const request = mocks.generate.mock.calls[0]![0]
    expect(request).toMatchObject({ profile: "vision-spec", phase: "block-spec", images: [] })
    expect(request.instructions.startsWith("Keep it short.\n\n")).toBe(true)
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
    expect(mocks.createLocalAccounting).not.toHaveBeenCalled()
  })

  test("writes the audit row with the step kind and how the run was funded", async () => {
    await createBlockRendererProposalDev({ specJson: '{"type":"x"}' })
    expect(auditRows()).toEqual([
      expect.objectContaining({
        kind: "block-renderer",
        selectedEngine: "codex-cli",
        selectedModel: "gpt-6.1-sol",
        selectedReasoning: "high",
        identityEvidence: "selected-only",
        funding: "plan",
        attempts: 1,
        success: true,
      }),
    ])
    expect(mocks.generate.mock.calls[0]![0]).toMatchObject({
      profile: "renderer-jsx",
      phase: "renderer-jsx",
    })
  })

  test("a failed run is audited and its error reaches the caller", async () => {
    const failure = Object.assign(new Error("signed out"), {
      category: "AUTH_REQUIRED",
      attempts: 1,
    })
    mocks.generate.mockRejectedValue(failure)
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toBe(failure)
    expect(auditRows()).toEqual([
      expect.objectContaining({
        kind: "block-spec",
        selectedEngine: "codex-cli",
        success: false,
        errorCode: "AUTH_REQUIRED",
        funding: "plan",
      }),
    ])
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
  })

  test("another device is refused: no tool, no API engine", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(false)
    mocks.keyPresence.mockReturnValue({ anthropic: true, openrouter: true, openai: true })
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toThrow(
      LOCAL_TOOL_REFUSED_MESSAGE
    )
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(mocks.createEngine).not.toHaveBeenCalled()
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
  })

  // Review 7 P3: a stale Create after the Block creator was saved with a
  // local provider and no model showed the refusal's raw JSON.
  test.each([
    ["en", "Choose a model in Settings › AI › Assistants", "Check connection · Codex"],
    ["fr", "Choisir un modèle dans Paramètres › IA › Assistants", "Vérifier la connexion · Codex"],
  ] as const)("a provider-only Block creator refuses with the exact %s recovery text, before any run", async (locale, text, check) => {
    mocks.locale = locale
    blockCreatorOn({ engine: "codex" })
    // Codex connected with a current list: the one action is choosing a model.
    mocks.localChecks = { connection: { status: "plan", checkedAt: 1, everConnected: true }, genuine: true, listCurrent: true, modelCheck: { result: "found", attemptedAt: 1, lastSuccessAt: 1 } }
    const refusal = createTextBlockProposalDev({ brief: "A hero" })
    await expect(refusal).rejects.toThrow(text)
    await expect(refusal).rejects.not.toThrow("AI_ASSISTANT_SETUP_REQUIRED")
    // Codex never checked: the one action is checking its connection.
    mocks.localChecks = {}
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toThrow(check)
    mocks.localChecks = undefined
    // The API route of a provider saved without a model says the same.
    blockCreatorOn(null)
    mocks.fetchAuthQuery.mockResolvedValue({ ...SAVED, provider: "openai", tuple: undefined })
    mocks.keyPresence.mockReturnValue({ anthropic: false, openrouter: false, openai: true })
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toThrow(text)
    expect(mocks.createEngine).not.toHaveBeenCalled()
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
    mocks.locale = "en"
  })

  test("anyone but the owner: no local read, no tool, no Convex AI call", async () => {
    mocks.requireInstallationOwner.mockRejectedValue(new Error("owner only"))
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toThrow("owner only")
    expect(mocks.isLocalToolRequest).not.toHaveBeenCalled()
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(mocks.createEngine).not.toHaveBeenCalled()
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
    expect(mocks.fetchAuthQuery).not.toHaveBeenCalled()
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled()
  })

  test("without a choice the API route runs as before; the tool never does", async () => {
    blockCreatorOn(null)
    mocks.keyPresence.mockReturnValue({ anthropic: false, openrouter: false, openai: true })
    mocks.generateWithLocalApi.mockResolvedValue({
      text: "API proposal",
      selected: { model: "gpt-x" },
    })
    await expect(
      createTextBlockProposalDev({ brief: "A hero" })
    ).resolves.toMatchObject({ proposal: "API proposal", modelId: "gpt-x" })
    expect(mocks.generateWithLocalApi.mock.calls[0]![0]).toMatchObject({
      provider: "openai",
      profile: "vision-spec",
    })
    expect(mocks.createLocalAccounting).toHaveBeenCalledOnce()
    expect(mocks.createEngine).not.toHaveBeenCalled()
    expect(auditRows()).toEqual([])
  })
})

// Guard (d): a tool run can outlive the 60-second access token. The owner is
// authorized when the step starts; the audit after the run is signed with
// that owner, that start time and the step's own attempt identifier, and no
// owner check runs after the run (it would fail on the expired token).
describe("audit after the session token expired during the run", () => {
  const START = Date.UTC(2026, 10, 15, 12, 0, 0)

  beforeEach(() => {
    vi.useFakeTimers({ now: START, toFake: ["Date"] })
    mocks.generate.mockImplementation(async () => {
      vi.setSystemTime(START + 4 * 60_000)
      // From now on the token is expired: an owner check would fail.
      mocks.requireInstallationOwner.mockRejectedValue(new Error("expired"))
      return {
        text: "The proposal",
        output: "",
        selected: { lane: "local-build", engine: "codex-cli", model: "gpt-6.1-sol", effort: "high" },
        identityEvidence: "selected-only",
        attempts: 1,
        usage: {},
        finishReason: "stop",
      }
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test.each([
    ["the spec step", () => createTextBlockProposalDev({ brief: "A hero" })],
    ["the renderer step", () => createBlockRendererProposalDev({ specJson: '{"type":"x"}' })],
  ])("%s still records its audit with the start-time authorization", async (_label, run) => {
    await expect(run()).resolves.toMatchObject({ proposal: "The proposal" })
    const rows = auditRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      authId: "owner-auth",
      authorizedAt: START,
      attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      success: true,
    })
  })

  test("a failed long run is audited the same way", async () => {
    mocks.generate.mockImplementation(async () => {
      vi.setSystemTime(START + 4 * 60_000)
      mocks.requireInstallationOwner.mockRejectedValue(new Error("expired"))
      throw Object.assign(new Error("timeout"), { category: "TIMEOUT", attempts: 1 })
    })
    await expect(createTextBlockProposalDev({ brief: "A hero" })).rejects.toThrow("timeout")
    expect(auditRows()).toEqual([
      expect.objectContaining({
        authId: "owner-auth",
        authorizedAt: START,
        attemptId: expect.any(String),
        success: false,
        errorCode: "TIMEOUT",
      }),
    ])
  })

  test("each step signs its own attempt identifier", async () => {
    mocks.requireInstallationOwner.mockResolvedValue({ authId: "owner-auth" })
    mocks.generate.mockResolvedValue({
      text: "The proposal",
      output: "",
      selected: { lane: "local-build", engine: "codex-cli", model: "gpt-6.1-sol", effort: "high" },
      identityEvidence: "selected-only",
      attempts: 1,
      usage: {},
      finishReason: "stop",
    })
    await createTextBlockProposalDev({ brief: "A hero" })
    await createBlockRendererProposalDev({ specJson: '{"type":"x"}' })
    const [first, second] = auditRows() as { attemptId: string }[]
    expect(first!.attemptId).not.toBe(second!.attemptId)
  })
})

// Review 12b: readiness and preparation must admit the same snapshot. Exercise
// the private prepareBlockCreatorRun through both public step profiles; keep the
// real route resolver and shared admission logic, replacing only local I/O.
const ADMISSION_CASES = [
  { state: "connected and offered", ready: true, recovery: undefined },
  { state: "signed out", ready: false, recovery: "signIn" },
  { state: "not installed", ready: false, recovery: "install" },
  { state: "failed model check with retained list", ready: false, recovery: "checkModels" },
  { state: "model no longer offered", ready: false, recovery: "chooseModel" },
  { state: "effort no longer offered", ready: false, recovery: "chooseModel" },
] as const

const admissionTable = (["claude", "codex"] as const).flatMap(engine =>
  (["en", "fr"] as const).flatMap(locale =>
    (["vision-spec", "renderer-jsx"] as const).flatMap(profile =>
      ADMISSION_CASES.map(snapshot => ({ engine, locale, profile, ...snapshot }))
    )
  )
)

test.each(admissionTable)("readiness/run agreement: $engine $locale $profile — $state", async ({ engine, locale, profile, state, ready, recovery }) => {
  mocks.locale = locale
  const choice = { engine, model: engine === "claude" ? "claude-sonnet-5-5" : "gpt-6.1-sol", effort: "high" as const }
  blockCreatorOn(choice)
  const models = connectedModels()
  const tool = models[engine]
  const checks = tool.checks!
  if (state === "signed out" || state === "not installed") {
    const status = state === "signed out" ? "signed-out" : "not-installed"
    models[engine] = { ...tool, checks: { ...checks, observed: { status, recheck: false } } }
    mocks.inspectLocalTools.mockResolvedValue({
      codex: engine === "codex" ? status : "plan",
      claudeSignIn: { status: engine === "claude" ? status : "plan", loggedIn: engine !== "claude", envKey: false },
    })
  } else if (state === "failed model check with retained list") {
    models[engine] = { ...tool, checks: { ...checks, modelCheck: { result: "failed", attemptedAt: 3000, lastSuccessAt: 2345 } } }
    expect(models[engine].models.length).toBeGreaterThan(0)
  } else if (state === "model no longer offered") {
    models[engine] = { ...tool, models: tool.models.filter(row => row.model !== choice.model) }
  } else if (state === "effort no longer offered") {
    models[engine] = { ...tool, models: tool.models.map(row => row.model === choice.model ? { ...row, efforts: ["low"] } : row) }
  }
  mocks.loadLocalToolModels.mockResolvedValue(models)
  mocks.generate.mockResolvedValue({
    text: "The proposal", output: "", selected: { lane: "local-build", engine: engine === "claude" ? "claude-cli" : "codex-cli", model: choice.model, effort: choice.effort },
    identityEvidence: "selected-only", attempts: 1, usage: {}, finishReason: "stop",
  })
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(ready)
    expect(mocks.generate).not.toHaveBeenCalled()
    const run = profile === "vision-spec"
      ? createTextBlockProposalDev({ brief: "A pricing table" })
      : createBlockRendererProposalDev({ specJson: '{"type":"x"}' })
    if (ready) {
      await expect(run).resolves.toMatchObject({ proposal: "The proposal", modelId: choice.model })
      expect(mocks.createEngine).toHaveBeenCalledWith(engine, { engineModel: choice.model, engineEffort: choice.effort })
      expect(mocks.generate).toHaveBeenCalledOnce()
    } else {
      const words = (locale === "fr" ? fr : en).settings.aiScreen
      const provider = words.names[engine === "claude" ? "claude-code" : "codex"]
      const expected = words.recovery[recovery!].replaceAll("{provider}", provider)
      const error = await run.catch((failure: unknown) => failure)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toBe(expected)
      expect(mocks.createEngine).not.toHaveBeenCalled()
      expect(mocks.generate).not.toHaveBeenCalled()
      expect(mocks.fetchAuthMutation).not.toHaveBeenCalled()
    }
    expect(mocks.inspectLocalTools).toHaveBeenCalledTimes(2)
    expect(mocks.loadLocalToolModels).toHaveBeenCalledTimes(2)
    for (const call of mocks.loadLocalToolModels.mock.calls) expect(call[1]).toEqual({ observe: true })
    expect(mocks.generateWithLocalApi).not.toHaveBeenCalled()
    expect(mocks.createLocalAccounting).not.toHaveBeenCalled()
    expect(mocks.keyPresence).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
  }
})
