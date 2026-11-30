// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from "vitest"
import { builtInLocalToolModels } from "@/scripts/lib/dev-ai-selection"
import { checkLocalToolConnection, checkLocalToolModels } from "./contributions/ai-settings.actions"

const mocks = vi.hoisted(() => ({
  local: true,
  owner: vi.fn(),
  modules: vi.fn(),
  request: vi.fn(),
  inspect: vi.fn(),
  load: vi.fn(),
  peek: vi.fn(),
}))

vi.mock("./ai-settings-screen", () => ({ AiSettingsRoute: () => null }))
vi.mock("@/lib/assert-local-dev", () => ({ isLocalDevelopment: () => mocks.local }))
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: mocks.owner }))
vi.mock("@/lib/auth/server", () => ({ fetchAuthQuery: mocks.modules }))
vi.mock("@/lib/local-request", () => ({ isLocalToolRequest: mocks.request }))
vi.mock("@/lib/local-api-keys-file", () => ({ localProviderKeyPresenceNow: vi.fn() }))
vi.mock("@/scripts/lib/dev-ai-connections", () => ({ inspectLocalTools: mocks.inspect }))
vi.mock("@/scripts/lib/local-tool-models", () => ({ loadLocalToolModels: mocks.load, peekLocalToolModels: mocks.peek }))

const signIn = { status: "plan", loggedIn: true, authMethod: "claude.ai", envKey: false }
const cached = () => builtInLocalToolModels()
const observed = (tool: "claude" | "codex", outcome = "success", result = "upToDate", models = cached()[tool].models) => ({
  outcome, models: outcome === "success" ? models : [],
  snapshot: { ...cached()[tool], models, checks: { genuine: true, connection: { status: "plan", checkedAt: 1234, everConnected: true }, modelCheck: { result, attemptedAt: 2345, lastSuccessAt: 2345, nextRefreshAt: 3602345 } } },
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.local = true
  mocks.owner.mockResolvedValue({ authId: "owner" })
  mocks.modules.mockResolvedValue({ modules: [{ id: "ai", outcome: "on" }] })
  mocks.request.mockResolvedValue(true)
  mocks.inspect.mockResolvedValue({ claude: "plan", codex: "plan", claudeSignIn: signIn })
  mocks.peek.mockImplementation(cached)
})

describe("checkLocalToolModels", () => {
  test.each(["claude", "codex"] as const)("uses the accepted %s loader result rather than comparing fallback IDs", async (tool) => {
    const models = cached()[tool].models
    mocks.load.mockResolvedValue(observed(tool))
    await expect(checkLocalToolModels(tool)).resolves.toMatchObject({ outcome: "upToDate", models, snapshot: { checkedAt: 1234, modelCheck: { lastSuccessAt: 2345 } } })
    expect(mocks.load).toHaveBeenCalledWith(
      tool === "claude" ? { claude: signIn } : { codex: "plan" },
      { force: tool }
    )
    expect(mocks.peek).not.toHaveBeenCalled()
  })

  test("reports additions only from a successful fresh read", async () => {
    const models = [...cached().codex.models, { model: "gpt-new", name: "New", effortsDeclared: true, efforts: ["high"] as const }]
    mocks.load.mockResolvedValue(observed("codex", "success", "found", models))
    await expect(checkLocalToolModels("codex")).resolves.toMatchObject({ outcome: "found", models })
  })

  test.each(["failed", "unavailable"])("preserves %s without returning cached models", async (outcome) => {
    mocks.load.mockResolvedValue(observed("codex", outcome, "failed"))
    await expect(checkLocalToolModels("codex")).resolves.toMatchObject({ outcome, models: [] })
  })

  test("turns a failed local status read into failed without trying a model read", async () => {
    mocks.inspect.mockRejectedValue(new Error("command failed"))
    await expect(checkLocalToolModels("claude")).resolves.toEqual({ outcome: "failed", models: [] })
    expect(mocks.load).not.toHaveBeenCalled()
  })

  test("a thrown model read cannot report up to date from the cached list", async () => {
    mocks.load.mockRejectedValue(new Error("read failed"))
    await expect(checkLocalToolModels("codex")).resolves.toEqual({ outcome: "failed", models: [] })
  })

  test.each(["non-owner", "non-local deployment", "another device", "AI off", "module read failed", "invalid tool"])(
    "refuses %s before a local command or cache read",
    async (scenario) => {
      if (scenario === "non-owner") mocks.owner.mockRejectedValue(new Error("owner only"))
      if (scenario === "non-local deployment") mocks.local = false
      if (scenario === "another device") mocks.request.mockResolvedValue(false)
      if (scenario === "AI off") mocks.modules.mockResolvedValue({ modules: [{ id: "ai", outcome: "off" }] })
      if (scenario === "module read failed") mocks.modules.mockRejectedValue(new Error("unreadable"))
      const tool = scenario === "invalid tool" ? "other" as never : "codex"
      await expect(checkLocalToolModels(tool)).resolves.toEqual({ outcome: "unavailable", models: [] })
      expect(mocks.inspect).not.toHaveBeenCalled()
      expect(mocks.peek).not.toHaveBeenCalled()
      expect(mocks.load).not.toHaveBeenCalled()
    }
  )
})

describe("checkLocalToolConnection", () => {
  test("auth success plus discovery failure keeps ready separate and offers no bundled rows", async () => {
    mocks.load.mockResolvedValue({ outcome: "failed", models: [], snapshot: { ...cached().claude, checks: { genuine: false, connection: { status: "plan", checkedAt: 1234, everConnected: true }, modelCheck: { result: "failed", attemptedAt: 1235 } } } })
    const result = await checkLocalToolConnection("claude")
    expect(result).toMatchObject({ status: "plan", checkedAt: 1234, everConnected: true, modelOutcome: "failed", menu: { models: [] }, modelCheck: { result: "failed", attemptedAt: 1235 } })
    expect(result).not.toHaveProperty("statusCode")
    expect(result.modelCheck).not.toHaveProperty("lastSuccessAt")
    expect(result).toHaveProperty("claudePlan", undefined)
  })

  test.each(["claude", "codex"] as const)("returns real %s status and its menu, without a synthetic HTTP code", async (tool) => {
    const models = cached()
    mocks.load.mockResolvedValue(observed(tool))
    const result = await checkLocalToolConnection(tool)
    expect(result.status).toBe("plan")
    expect(result.menu.models).toEqual(models[tool].models)
    expect(result).not.toHaveProperty("statusCode")
    expect(mocks.inspect).toHaveBeenCalledOnce()
    expect(mocks.load).toHaveBeenCalledWith(tool === "claude" ? { claude: signIn } : { codex: "plan" }, { force: tool, connection: true })
  })

  test.each(["signed-out", "not-installed", "unknown"] as const)("preserves %s as a truthful local result", async (status) => {
    mocks.inspect.mockResolvedValue({ claude: status, codex: status, claudeSignIn: { ...signIn, status } })
    mocks.load.mockResolvedValue({ ...observed("claude", "unavailable"), snapshot: { ...cached().claude, checks: { connection: { status: status === "unknown" ? "check-failed" : status, checkedAt: 1234, everConnected: false } } } })
    const result = await checkLocalToolConnection("claude")
    expect(result.status).toBe(status === "unknown" ? "check-failed" : status)
    expect(result).not.toHaveProperty("statusCode")
  })

  test("returns the plan with the actual menu and propagates a failed inspection", async () => {
    mocks.load.mockResolvedValue({ ...observed("claude"), snapshot: { ...observed("claude").snapshot, plan: "max" } })
    await expect(checkLocalToolConnection("claude")).resolves.toMatchObject({ claudePlan: "max" })
    mocks.inspect.mockRejectedValueOnce(new Error("Status failed"))
    mocks.load.mockClear()
    await expect(checkLocalToolConnection("claude")).rejects.toThrow("Status failed")
    expect(mocks.load).not.toHaveBeenCalled()
  })

  test.each(["non-owner", "non-local deployment", "another device", "AI off", "module read failed", "invalid tool"])(
    "refuses %s before inspecting a tool or reading its model cache",
    async (scenario) => {
      if (scenario === "non-owner") mocks.owner.mockRejectedValue(new Error("owner only"))
      if (scenario === "non-local deployment") mocks.local = false
      if (scenario === "another device") mocks.request.mockResolvedValue(false)
      if (scenario === "AI off") mocks.modules.mockResolvedValue({ modules: [{ id: "ai", outcome: "off" }] })
      if (scenario === "module read failed") mocks.modules.mockRejectedValue(new Error("unreadable"))
      await expect(checkLocalToolConnection(scenario === "invalid tool" ? "other" as never : "codex")).rejects.toThrow("unavailable")
      expect(mocks.inspect).not.toHaveBeenCalled()
      expect(mocks.peek).not.toHaveBeenCalled()
      expect(mocks.load).not.toHaveBeenCalled()
    }
  )
})
