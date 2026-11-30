import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { getFunctionName, type FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import type { api } from "@/convex/_generated/api"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import AiSettingsPage from "@/app/(core)/admin/(authenticated)/settings/ai/page"
import { ADMIN_AI_SETTINGS_SERVER_BINDING } from "@/components/admin/contributions/ai-settings.server"
import { assertOfferedLocalToolChoices, parseLocalToolChoiceChanges, builtInLocalToolModels, localToolMenus } from "@/scripts/lib/dev-ai-selection"
import { AiAddBlockEntry } from "./ai-add-block-entry"
import { SettingsAiScreen, type LocalToolsData, type LocalToolStatus } from "./ai-settings-screen"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { startLocalPageJob } from "@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions"
import { claudeMenuModels } from "@/scripts/lib/local-tool-models"

// Settings › AI local tools (AI-LOCAL-1): one test per approved prototype state.
// No real tool command and no real local file: both are replaced here.
const mocks = vi.hoisted(() => ({
  status: undefined as unknown, creator: undefined as unknown, observation: 0,
  validate: vi.fn(), checkLocal: vi.fn(), checkModels: vi.fn(), save: vi.fn(), saveCreator: vi.fn(), saveLocal: vi.fn(), success: vi.fn(), refresh: vi.fn(), error: vi.fn(),
  isLocalToolRequest: vi.fn(async () => false),
  inspectLocalTools: vi.fn(),
  readLocalToolChoices: vi.fn(() => ({})),
  readDevAiSelection: vi.fn((): unknown => null),
  peekLocalToolModels: vi.fn(),
  requireInstallationOwner: vi.fn(async () => ({ authId: "owner-auth" })),
  aiOutcome: "on" as string,
  fetchAuthQuery: vi.fn(),
  localProviderKeyPresenceNow: vi.fn(),
  spawn: vi.fn(),
  execFile: vi.fn(),
  readFileSync: vi.fn(),
  loadLocalToolModels: vi.fn(),
  urlListeners: new Set<() => void>(),
}))
// Generic fallback for the guards: any process start or file read that is not
// one of the named seams is recorded here.
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
  execFile: mocks.execFile,
}))
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  mocks.readFileSync.mockImplementation(actual.readFileSync as never)
  return { ...actual, readFileSync: mocks.readFileSync }
})
// The owner check and the AI module state that come before any local effect.
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: mocks.requireInstallationOwner }))
vi.mock("@/lib/auth/server", () => ({ fetchAuthQuery: mocks.fetchAuthQuery }))
vi.mock("./admin-module-state-provider", () => ({ useModuleGate: () => ({ state: mocks.aiOutcome }) }))
// `useSearchParams` follows `history.pushState`, as Next.js does (no server render).
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => { mocks.urlListeners.add(listener); return () => { mocks.urlListeners.delete(listener) } }
  return {
    useRouter: () => ({ replace: vi.fn(), refresh: mocks.refresh }),
    notFound: () => { throw new Error("NEXT_NOT_FOUND") },
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search, () => "")),
  }
})
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, info: vi.fn(), dismiss: vi.fn() } }))
vi.mock("@/lib/local-request", () => ({ isLocalToolRequest: mocks.isLocalToolRequest }))
// No test reads a real .env.local: the page's key reader finds no key.
vi.mock("@/lib/local-api-keys-file", () => ({
  localProviderKeyPresenceNow: mocks.localProviderKeyPresenceNow,
}))
vi.mock("@/scripts/lib/dev-ai-connections", () => ({ inspectLocalTools: mocks.inspectLocalTools }))
vi.mock("@/scripts/lib/dev-ai-selection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/scripts/lib/dev-ai-selection")>()),
  readLocalToolChoices: mocks.readLocalToolChoices,
  readDevAiSelection: mocks.readDevAiSelection,
}))
vi.mock("@/app/(core)/admin/(authenticated)/settings/ai/actions", () => ({ saveLocalToolChoices: mocks.saveLocal }))
// The model lists: never the installed Codex or the machine's `.formulacms/local/` mirror.
vi.mock("@/scripts/lib/local-tool-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/scripts/lib/local-tool-models")>()),
  loadLocalToolModels: mocks.loadLocalToolModels,
  peekLocalToolModels: mocks.peekLocalToolModels,
}))
vi.mock("./contributions/ai-settings.actions", () => ({
  checkLocalToolConnection: async (tool: "claude" | "codex") => stampFixtureObservation(await mocks.checkLocal(tool)),
  checkLocalToolModels: async (tool: "claude" | "codex") => {
    const result = await mocks.checkModels(tool)
    return result?.snapshot ? { ...result, snapshot: stampFixtureObservation(result.snapshot) } : result
  },
}))
/** Production producers stamp every observation. Preserve explicitly unversioned
 * counterexamples; ordinary old fixtures receive the real producer's metadata. */
function stampFixtureObservation<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.hasOwn(value, "revision")) return value
  return { ...value, revision: 0, observedAt: ++mocks.observation }
}
vi.mock("convex/react", () => ({
  useAction: (reference: Parameters<typeof getFunctionName>[0]) => {
    expect(getFunctionName(reference)).toBe("cms/aiConnections:validateProductionConnection")
    return mocks.validate
  },
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined
    const name = getFunctionName(reference)
    if (name === "cms/aiSettings:blockCreator") return args === "skip" ? undefined : mocks.creator
    if (name === "cms/aiSettings:providerModels") {
      const { provider } = args as { provider: keyof typeof choices }
      const profiles = [...(mocks.status as Status).assistants, { id: "blockCreator" as const, choices: (mocks.creator as Creator).choices }]
      const rows = [...new Map(profiles.flatMap((item) => item.choices[provider]).map((row) => [row.model, row])).values()]
      return rows.map((row) => ({ ...row, isNew: false, selectable: (row as { selectable?: boolean }).selectable !== false,
        assistantChoices: Object.fromEntries(profiles.flatMap((item) => {
          const choice = item.choices[provider].find((candidate) => candidate.model === row.model)
          return choice ? [[item.id, choice]] : []
        })),
      }))
    }
    expect(name).toBe("cms/aiSettings:status")
    return mocks.status
  },
  useMutation: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference)
    return name === "cms/aiSettings:setBlockCreator" ? mocks.saveCreator : name === "cms/aiSettings:setAssistant" ? mocks.save : vi.fn()
  },
}))

type Status = NonNullable<FunctionReturnType<typeof api.cms.aiSettings.status>>
type Creator = FunctionReturnType<typeof api.cms.aiSettings.blockCreator>
const anthropic = { mode: "catalog", provider: "anthropic", model: "claude-haiku-5-5", reasoning: { kind: "effort", effort: "low" } } as const
const openrouter = { mode: "catalog", provider: "openrouter", model: "or/default", reasoning: { kind: "effort", effort: "medium" } } as const
const openai = { mode: "catalog", provider: "openai", model: "gpt-6.1-luna", reasoning: { kind: "effort", effort: "low" } } as const
const choices = {
  anthropic: [{ model: anthropic.model, name: "Claude Haiku 5.5", effortsDeclared: true, efforts: ["low", "medium", "high"], providerDefault: "high" }],
  openrouter: [{ model: openrouter.model, name: "OR default", effortsDeclared: true, efforts: ["medium"], providerDefault: "medium" }],
  openai: [{ model: openai.model, name: "Luna", effortsDeclared: true, efforts: ["low"], providerDefault: "low" }],
} as const
function statusFixture(): Status {
  return {
    connections: [
      { provider: "anthropic", state: "connected", envVar: "ANTHROPIC_API_KEY" },
      { provider: "openrouter", state: "connected", envVar: "OPENROUTER_API_KEY" },
      { provider: "openai", state: "missing", envVar: "OPENAI_API_KEY" },
    ],
    card: { state: "active" },
    assistants: (["pageCreator", "translation", "help"] as const).map((id) => ({
      id, saved: true, available: true, provider: "anthropic", ready: true, effective: anthropic, tuple: anthropic,
      defaults: { anthropic, openrouter, openai }, choices,
    })),
  } as unknown as Status
}
function creatorFixture(): Creator {
  return { tuple: anthropic, choices, defaults: { anthropic, openrouter, openai }, newerModels: [{ for: { provider: "anthropic", model: "claude-haiku-5-5" }, provider: "anthropic", model: "claude-sonnet-5-5", name: "Sonnet 5.5" }] } as unknown as Creator
}
const noKeys = { anthropic: false, openrouter: false, openai: false }
function localTools(claude: LocalToolStatus, codex: LocalToolStatus, saved: LocalToolsData["choices"] = {}): LocalToolsData {
  return {
    tools: [{ tool: "claude", revision: 0, observedAt: ++mocks.observation, status: claude, modelsReady: claude === "plan" || claude === "api-key" }, { tool: "codex", revision: 0, observedAt: ++mocks.observation, status: codex, modelsReady: codex === "plan" || codex === "api-key" }],
    choices: saved,
    menus: localToolMenus() as LocalToolsData["menus"],
    save: mocks.saveLocal,
  }
}
/** Renders the route body with the given server props. */
async function mount(props: { isLocal: boolean; localKeys?: typeof noKeys; localTools?: LocalToolsData }, { locale = "en" as "en" | "fr" } = {}) {
  const page = await ADMIN_AI_SETTINGS_SERVER_BINDING!.renderSettingsPage(props)
  render(<NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}>{page}</NextIntlClientProvider>)
}
const local = (tools: LocalToolsData, keys = noKeys) => mount({ isLocal: true, localKeys: keys, localTools: tools })
const row = (id: string) => within(screen.getByTestId(`assistant-${id}`))
/** The card's provider field (a menu button that shows the name only). */
const provider = (id: string) => screen.getByTestId(`provider-${id}`)
/** Opens a card's provider menu and returns it. */
async function menu(id: string) {
  fireEvent.click(provider(id))
  return within(await screen.findByTestId(`provider-menu-${id}`))
}
async function choose(id: string, value: string) {
  fireEvent.click((await menu(id)).getByTestId(`option-${value}`))
  await waitFor(() => expect(screen.queryByTestId(`provider-menu-${id}`)).not.toBeInTheDocument())
}
/** The menu's options as shown, with whether each can be chosen; the menu closes again. */
async function selectNamedModel(id: string, name: string, effort?: string) {
  fireEvent.click(model(id))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }))
  await waitFor(() => expect(model(id)).toHaveTextContent(name))
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
  if (effort) {
    fireEvent.click(screen.getByTestId(`effort-${id}`))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${effort}`) }))
    await waitFor(() => expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(effort))
  }
}

async function options(id: string) {
  const shown = (await menu(id)).getAllByRole("menuitemradio").map((b) => [b.textContent, !(b as HTMLButtonElement).disabled] as const)
  fireEvent.click(provider(id))
  await waitFor(() => expect(screen.queryByTestId(`provider-menu-${id}`)).not.toBeInTheDocument())
  return shown
}
const model = (id: string) => row(id).getByRole("button", { name: / (Model|Modèle)(: |$)/ })
const openTab = (tab: string) => fireEvent.click(screen.getByTestId(`rail-${tab}`))
const anthropicKey = { ...noKeys, anthropic: true }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.observation = 0
  localStorage.clear()
  mocks.validate.mockResolvedValue({ state: "authenticated", method: "api-key" })
  mocks.checkLocal.mockImplementation(async (tool: "claude" | "codex") => ({ status: "signed-out", menu: localToolMenus()[tool] }))
  window.history.replaceState(null, "", "/admin/settings/ai")
  const push = History.prototype.pushState
  vi.spyOn(window.history, "pushState").mockImplementation(function (this: History, ...args: Parameters<History["pushState"]>) {
    push.apply(window.history, args)
    mocks.urlListeners.forEach((listener) => listener())
  })
  mocks.aiOutcome = "on"
  mocks.localProviderKeyPresenceNow.mockReturnValue(noKeys)
  mocks.loadLocalToolModels.mockImplementation(async () => builtInLocalToolModels())
  mocks.fetchAuthQuery.mockImplementation(async (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") return { authId: "owner-auth" }
    if (name === "cms/modules:effective") return { version: 1, modules: [{ id: "ai", outcome: mocks.aiOutcome }] }
    if (name === "cms/aiSettings:blockCreator") {
      if (mocks.aiOutcome === "off") throw new Error("AI_OFF")
      return { tuple: undefined }
    }
    throw new Error(`unexpected query ${name}`)
  })
  mocks.status = statusFixture()
  mocks.creator = creatorFixture()
  mocks.save.mockResolvedValue(null)
  mocks.saveCreator.mockResolvedValue(null)
  mocks.saveLocal.mockImplementation(async (changes: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== null)))
})

describe("Settings › AI local tools on localhost", () => {
  test.each((["en", "fr"] as const).flatMap((locale) =>
    (["missing", "unchecked"] as const).map((state) => ({ locale, state }))))
  ("$locale $state: all five providers stay selectable with state text and no option links", async ({ locale, state }) => {
    const status = statusFixture()
    status.connections = status.connections.map((entry) => ({ ...entry, state }))
    mocks.status = status
    const data = localTools(state === "missing" ? "signed-out" : "unchecked", state === "missing" ? "not-installed" : "unchecked")
    await mount({ isLocal: true, localKeys: state === "unchecked" ? { anthropic: true, openai: true, openrouter: true } : noKeys, localTools: data }, { locale })
    const messages = (locale === "en" ? en : fr).settings.aiScreen
    const providers = ["claude", "codex", "anthropic", "openai", "openrouter"] as const
    for (const id of ["pageCreator", "translation", "help", "blockCreator"] as const) {
      const shown = await menu(id)
      expect(shown.getAllByRole("menuitemradio")).toHaveLength(5)
      for (const value of providers) {
        const option = shown.getByTestId(`option-${value}`)
        expect(option).toBeEnabled()
        expect(option).not.toHaveAttribute("aria-disabled", "true")
        expect(option.querySelector("a")).toBeNull()
        const word = state === "unchecked" ? "notChecked" : value === "claude" ? "signedOut" : value === "codex" ? "notInstalled" : "notSetUp"
        expect(option).toHaveTextContent(messages.words[word])
      }
      expect(shown.queryAllByRole("link")).toHaveLength(0)
      fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    }
    // Actually choose every unavailable provider, rather than checking styling alone.
    for (const value of providers) {
      await choose("pageCreator", value)
      const label = messages.names[(value === "claude" ? "claude-code" : value === "codex" ? "codex" : `${value}-api`) as keyof typeof messages.names]
      expect(provider("pageCreator")).toHaveTextContent(label)
      // The provider's state is in its menu option; a disabled Model keeps its
      // line, which now holds only the one action (3u).
      const reason = screen.getByTestId("assistant-reason-pageCreator")
      expect(provider("pageCreator")).toHaveAttribute("aria-describedby", reason.id)
      const word = state === "unchecked" ? "notChecked" : value === "claude" ? "signedOut" : value === "codex" ? "notInstalled" : "notSetUp"
      expect(reason).not.toHaveTextContent(messages.words[word])
      const action = within(reason).getByRole("link")
      expect(action).toBeVisible()
      expect(within(reason).getAllByRole("link")).toHaveLength(1)
      const key = state === "unchecked" ? "check" : value === "claude" ? "signIn" : value === "codex" ? "install" : "addKey"
      expect(action).toHaveTextContent(messages.recovery[key].replaceAll("{provider}", label))
      expect(action).toHaveAttribute("href", `?tab=${value === "claude" ? "claude-code" : value === "codex" ? "codex" : `${value}-api`}`)
      expect(model("pageCreator")).toBeDisabled()
      expect(model("pageCreator")).toHaveAccessibleDescription(expect.stringContaining(action.textContent!))
    }
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  test.each((["en", "fr"] as const).flatMap((locale) =>
    (["anthropic", "openai", "openrouter", "claude", "codex"] as const).flatMap((provider) =>
      (["help", "blockCreator"] as const).map((id) => ({ locale, provider, id })))))
  ("$locale $provider $id re-picking the same model keeps chosen Effort Low; a different model keeps its default", async ({ locale, provider, id }) => {
    const isTool = provider === "claude" || provider === "codex"
    const currentModel = isTool ? "gpt-6.1-sol" : "current-model"
    const modelRows = [
      { model: currentModel, name: "Current model", effortsDeclared: true, efforts: ["low", "medium", "high"] as const, defaultEffort: "medium" as const },
      { model: "other-model", name: "Other model", effortsDeclared: true, efforts: ["medium", "high"] as const, defaultEffort: "medium" as const },
    ]
    const data = localTools("plan", "plan")
    if (isTool) {
      data.choices = { [id]: { engine: provider, model: currentModel, effort: "high" } }
      data.menus = { ...data.menus!, [provider]: { ...data.menus![provider], models: modelRows } }
    } else {
      const tuple = { mode: "catalog", provider, model: currentModel, reasoning: { kind: "effort", effort: "high" } } as const
      const apiChoices = modelRows.map((item) => ({ ...item, efforts: [...item.efforts], providerDefault: item.defaultEffort }))
      const status = statusFixture()
      status.connections = status.connections.map((item) => ({ ...item, state: "connected" }))
      status.assistants = status.assistants.map((item) => ({ ...item, ...(item.id === id ? { provider, effective: tuple, tuple } : {}), choices: { ...item.choices, [provider]: apiChoices } }))
      mocks.status = status
      mocks.creator = { ...creatorFixture(), tuple, choices: { ...choices, [provider]: apiChoices } }
    }
    await mount({ isLocal: true, localKeys: { anthropic: true, openai: true, openrouter: true }, localTools: data }, { locale })
    const messages = (locale === "en" ? en : fr).settings.aiScreen
    fireEvent.click(screen.getByTestId(`effort-${id}`))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: messages.checks.efforts.low }))
    await waitFor(() => expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(messages.checks.efforts.low))
    fireEvent.click(model(id))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Current model" }))
    await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(messages.checks.efforts.low))
    const save = screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" })
    fireEvent.click(save)
    if (isTool) {
      await waitFor(() => expect(mocks.saveLocal).toHaveBeenLastCalledWith({ [id]: { engine: provider, model: currentModel, effort: "low" } }))
    } else {
      const mutation = id === "blockCreator" ? mocks.saveCreator : mocks.save
      await waitFor(() => expect(mutation).toHaveBeenLastCalledWith({ ...(id === "help" ? { id } : {}), tuple: { mode: "catalog", provider, model: currentModel, reasoning: { kind: "effort", effort: "low" } } }))
    }
    await waitFor(() => expect(save).toBeDisabled())
    fireEvent.click(model(id))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Other model" }))
    await waitFor(() => {
      expect(model(id)).toHaveTextContent("Other model")
      expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(messages.checks.efforts.medium)
    })
    expect(save).toBeEnabled()
  })

  test.each((["en", "fr"] as const).flatMap((locale) =>
    ["claude-sonnet-5-5", "claude-sonnet-6-1"].flatMap((modelId) =>
      [undefined, []].flatMap((supportedEffortLevels) =>
        (["help", "blockCreator"] as const).map((id) => ({ locale, modelId, supportedEffortLevels, id }))))))
  ("$locale Claude $modelId without declared efforts ($supportedEffortLevels) selects, saves and reloads $id with Effort hidden", async ({ locale, modelId, supportedEffortLevels, id }) => {
    const models = { ...builtInLocalToolModels(), claude: { source: "installed" as const, models: claudeMenuModels([
      { value: "claude-haiku-5-5", supportedEffortLevels: ["low", "medium", "high"] },
      { value: modelId, supportedEffortLevels },
    ]) } }
    const selected = models.claude.models.find((item) => item.model === modelId)!
    expect(selected.effortsDeclared).toBe(false)
    const data = localTools("plan", "not-installed")
    data.menus = localToolMenus(models)
    mocks.saveLocal.mockImplementation(async (changes) => {
      const parsed = parseLocalToolChoiceChanges(changes)
      assertOfferedLocalToolChoices(parsed, models)
      return parsed
    })
    const renderLocal = (tools: LocalToolsData) => mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
    await renderLocal(data)
    await choose(id, "claude")
    fireEvent.click(model(id))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(selected.name) }))
    const messages = (locale === "en" ? en : fr).settings.aiScreen
    await waitFor(() => {
      expect(model(id)).toHaveTextContent(selected.name)
      expect(row(id).queryByText(messages.effort)).not.toBeInTheDocument()
      expect(screen.queryByTestId(`effort-${id}`)).not.toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" }))
    await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent(messages.saved))
    const saved = mocks.saveLocal.mock.calls[0]![0]
    expect(saved[id]).toMatchObject({ engine: "claude", model: modelId })
    expect(selected.efforts).toContain(saved[id].effort)
    if (id === "help") expect(saved[id].effort).toBe("medium")
    expect(mocks.error).not.toHaveBeenCalled()
    cleanup()
    await renderLocal({ ...data, choices: saved })
    expect(model(id)).toHaveTextContent(selected.name)
    expect(row(id).queryByText(messages.effort)).not.toBeInTheDocument()
    expect(screen.queryByTestId(`effort-${id}`)).not.toBeInTheDocument()
  })

  test.each(["claude", "codex"] as const)("fresh %s-only site configures Block creator without an API catalog", async (tool) => {
    mocks.creator = { choices: { anthropic: [], openai: [], openrouter: [] }, defaults: { anthropic: null, openai: null, openrouter: null } }
    const status = statusFixture()
    status.connections.forEach((connection) => { connection.state = "missing" })
    mocks.status = status
    const data = localTools(tool === "claude" ? "plan" : "not-installed", tool === "codex" ? "plan" : "not-installed")
    await local(data)
    expect(screen.getByTestId("assistant-blockCreator")).toBeInTheDocument()
    await choose("blockCreator", tool)
    await selectNamedModel("blockCreator", data.menus[tool].models.find(entry => entry.model === data.menus[tool].defaults.blockCreator.model)!.name)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent("Saved"))
    const saved = mocks.saveLocal.mock.calls[0]![0]
    expect(saved.blockCreator.engine).toBe(tool)
    cleanup()
    await local({ ...data, choices: saved })
    expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent("Active")
    fireEvent.change(row("blockCreator").getByRole("textbox"), { target: { value: "Keep my instructions" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({ instructions: "Keep my instructions" }))
  })

  test("key-mismatched catalog history stays visible with disabled interactions", async () => {
    const status = statusFixture()
    mocks.status = { ...status, catalogSync: { anthropic: { status: "failed", ready: false, lastSuccessAt: 1000, keyRefused: false, issue: "service-error", statusCode: 500 } } }
    await local(localTools("not-installed", "not-installed"))
    openTab("anthropic-api")
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Claude Haiku 5.5")
    expect(within(screen.getByTestId("provider-model-list")).getByRole("button")).toBeDisabled()
    expect(screen.getByRole("textbox", { name: /Search/ })).toBeDisabled()
    expect(screen.getByTestId("check-models")).toBeEnabled()
  })

  test("a repeated signed-out check announces completion in the same persistent status region", async () => {
    await local(localTools("signed-out", "not-installed"))
    openTab("claude-code")
    const region = screen.getByTestId("connection-check-result")
    expect(region).toHaveAttribute("role", "status")
    expect(region).toBeEmptyDOMElement()
    for (let check = 0; check < 2; check++) {
      let done!: (result: unknown) => void
      mocks.checkLocal.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
      const button = screen.getByTestId("check-again")
      button.focus()
      fireEvent.click(button)
      expect(region).toBeEmptyDOMElement()
      await act(async () => { done({ status: "signed-out", checkedAt: 1000 + check, menu: localToolMenus().claude }) })
      expect(screen.getByTestId("connection-check-result")).toBe(region)
      expect(region).toHaveTextContent("Checked")
      expect(region).toHaveTextContent("Signed out")
      expect(button).toHaveFocus()
    }
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).map((tool) => ({ locale, tool }))))
  ("$locale $tool first connection fills Models and its last-updated date immediately", async ({ locale, tool }) => {
    const at = Date.UTC(2026, 10, 26, 15)
    const models = [{ model: "fresh", name: "Fresh model", effortsDeclared: true, efforts: ["low", "high"] as const }]
    const menu = localToolMenus({ ...builtInLocalToolModels(), [tool]: { source: "installed", models } })[tool]
    let resolve!: (result: unknown) => void
    mocks.checkLocal.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("unchecked", "unchecked") }, { locale })
    openTab(tool === "claude" ? "claude-code" : "codex")
    expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Not verified" : "Non vérifié")
    expect(screen.queryByTestId("provider-models")).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId("check-again"))
    expect(screen.getByTestId("check-again")).toBeDisabled()
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "checking")
    await act(async () => { resolve({ status: "plan", checkedAt: at, everConnected: true, genuine: true, modelsReady: true, modelCheck: { result: "found", attemptedAt: at, lastSuccessAt: at }, menu }) })
    expect(mocks.checkLocal).toHaveBeenCalledWith(tool)
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "ready")
    expect(within(screen.getByTestId("provider-models")).getByText("Fresh model")).toBeInTheDocument()
    expect(screen.getByTestId("provider-models").querySelector("fieldset")).toBeEnabled()
    expect(screen.getByTestId("models-checked")).toHaveTextContent("2026")
    expect(screen.getByTestId("connection-checked")).toBeVisible()
    expect(mocks.checkModels).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })

  test("Used by follows saved routes and changes only after Save", async () => {
    await local(localTools("plan", "plan", { help: { engine: "claude", model: "claude-haiku-5-5", effort: "low" } }))
    await choose("help", "codex")
    openTab("claude-code")
    expect(screen.getByTestId("used-by")).toHaveTextContent("Help assistant")
    openTab("codex")
    expect(screen.queryByTestId("provider-used-by")).not.toBeInTheDocument()
    openTab("assistants")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled())
    openTab("codex")
    expect(screen.getByTestId("used-by")).toHaveTextContent("Help assistant")
    openTab("claude-code")
    expect(screen.queryByTestId("provider-used-by")).not.toBeInTheDocument()
  })

  test("connection status stays on providers and assistants with no global readiness badge", async () => {
    const status = statusFixture() as unknown as { connections: { state: string }[] }
    for (const connection of status.connections) connection.state = "missing"
    mocks.status = status
    const tools = localTools("plan", "plan")
    tools.choices = Object.fromEntries((["pageCreator", "translation", "help"] as const).map((id) => [id, { engine: "codex" as const, ...tools.menus.codex.defaults[id] }]))
    await local(tools)
    expect(screen.queryByTestId("ai-page-status")).not.toBeInTheDocument()
    expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent("Not set up")
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).flatMap((tool) => (["plan", "signed-out", "not-installed"] as const).map((state) => ({ locale, tool, state })))))
  ("$locale $tool $state: exact setup command, real recheck and disabled-field reason", async ({ locale, tool, state }) => {
    const tools = localTools(tool === "claude" ? state : "plan", tool === "codex" ? state : "plan")
    tools.choices = { help: { engine: tool, ...tools.menus[tool].defaults.help } }
    await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
    expect(screen.getByTestId("top-line-help")).toHaveTextContent(locale === "en" ? "current tool sign-in" : "connexion actuelle de l’outil")
    openTab(tool === "claude" ? "claude-code" : "codex")
    expect(screen.queryByTestId("steps-subscription-code") !== null).toBe(state !== "plan")
    if (state === "plan") {
      expect(screen.queryByTestId("steps-subscription")).not.toBeInTheDocument()
      expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Connected" : "Connecté")
      return
    }
    const command = state === "not-installed"
      ? tool === "claude" ? "curl -fsSL https://claude.ai/install.sh | bash" : "curl -fsSL https://chatgpt.com/codex/install.sh | sh"
      : tool === "claude" ? "claude" : "codex login"
    expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent(command)
    if (state === "signed-out" && tool === "claude") expect(screen.getByTestId("steps-subscription-after")).toHaveTextContent("/login")
    const after = document.getElementById("steps-subscription-after")!
    expect(after).toBeVisible()
    expect(screen.getByTestId("steps-subscription")).toHaveAttribute("aria-describedby", after.id)
    fireEvent.click(screen.getByTestId("check-again"))
    await waitFor(() => expect(mocks.checkLocal).toHaveBeenCalledWith(tool))
    openTab("assistants")
    expect(model("help")).toBeDisabled()
    expect(screen.getByTestId("effort-help")).toBeDisabled()
    expect(screen.getByTestId("assistant-reason-help")).toHaveTextContent(tool === "claude" ? "Claude Code" : "Codex")
    expect(model("help")).toHaveAccessibleDescription(new RegExp(tool === "claude" ? "Claude Code" : "Codex"))
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).flatMap((tool) => (["api-key", "unknown"] as const).map((state) => ({ locale, tool, state })))))
  ("$locale $tool $state: every assistant and provider description uses truthful current-sign-in copy", async ({ locale, tool, state }) => {
    const tools = { ...localTools(state, state), claudePlan: "max" as const }
    const ids = ["pageCreator", "translation", "help", "blockCreator"] as const
    tools.choices = Object.fromEntries(ids.map((id) => [id, { engine: tool, ...tools.menus[tool].defaults[id] }]))
    await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
    const messages = (locale === "en" ? en : fr).settings.aiScreen
    const label = locale === "en" ? "current tool sign-in" : "connexion actuelle de l’outil"
    const promises = locale === "en" ? /your Claude subscription|your ChatGPT subscription/ : /votre abonnement Claude|votre abonnement ChatGPT/
    for (const id of ids) {
      expect(screen.getByTestId(`top-line-${id}`)).toHaveTextContent(label)
      expect(screen.getByTestId(`top-line-${id}`)).not.toHaveTextContent(promises)
    }
    openTab(tool === "claude" ? "claude-code" : "codex")
    expect(screen.getByTestId("provider-status")).toHaveTextContent(messages.words[state === "unknown" ? "checkFailed" : "ready"])
    if (state === "unknown") expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent(tool === "claude" ? "claude auth status" : "codex login status")
    else expect(screen.queryByTestId("steps-subscription")).not.toBeInTheDocument()
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).map((tool) => ({ locale, tool }))))
  ("$locale $tool: no assistant recommends a model; explicit saved selections stay unchanged", async ({ locale, tool }) => {
    const models = tool === "claude"
      ? [{ model: "claude-sonnet-4-5", name: "Sonnet 4.5", effortsDeclared: true, efforts: ["low", "high"] }, { model: "claude-sonnet-5-5", name: "Sonnet 5.5", effortsDeclared: true, efforts: ["low", "high"] }]
      : [{ model: "gpt-5.6-luna", name: "GPT-5.6 Luna", effortsDeclared: true, efforts: ["low", "high"] }, { model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low", "high"] }]
    const ids = ["pageCreator", "translation", "help", "blockCreator"] as const
    const tools = { ...localTools("plan", "plan"), claudePlan: "max" as const,
      menus: localToolMenus({ ...builtInLocalToolModels(), [tool]: { source: "installed", models } }) as LocalToolsData["menus"] }
    tools.choices = Object.fromEntries(ids.map((id) => [id, { engine: tool, model: models[0].model, effort: "low" }]))
    await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
    expect(screen.queryAllByTestId("newer-model")).toHaveLength(0)
    for (const id of ids) {
      expect(model(id)).toHaveTextContent(models[0].name)
      expect(screen.getByTestId(`top-line-${id}`)).toHaveTextContent(models[0].name)
      expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(locale === "en" ? "Active" : "Actif")
    }
    expect(mocks.saveLocal).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  test("both tools signed in with a plan: Your AI providers and the local options for every assistant", async () => {
    await local({ ...localTools("plan", "plan"), claudePlan: "max" })
    expect([...screen.getByTestId("ai-rail").querySelectorAll("a")].map((a) => a.dataset.testid)).toEqual(["rail-assistants", "rail-claude-code", "rail-codex", "rail-anthropic-api", "rail-openai-api", "rail-openrouter-api"])
    for (const id of ["pageCreator", "translation", "help", "blockCreator"]) {
      const shown = await options(id)
      expect(shown.slice(0, 2)).toEqual([["Claude Code", true], ["Codex", true]])
    }
    openTab("claude-code")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Connected")
    expect(screen.queryByTestId("setup-claude")).not.toBeInTheDocument()
    expect(screen.getByTestId("provider-models")).toBeInTheDocument()
    openTab("codex")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Connected")
    expect(screen.queryByTestId("setup-codex")).not.toBeInTheDocument()
  })

  test("subscription only: Claude Code signed in and no API key is Ready, with no no-provider line", async () => {
    const status = statusFixture() as unknown as { connections: { state: string }[] }
    for (const connection of status.connections) connection.state = "missing"
    mocks.status = status
    await local(localTools("plan", "signed-out", { pageCreator: { engine: "claude", model: "claude-sonnet-5-5", effort: "medium" } }))
    expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
    expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent("Active")
    // Cards on a key that is not set up keep their own word and link.
    expect(screen.getByTestId("assistant-status-help")).toHaveTextContent("Not set up")
    expect(within(screen.getByTestId("assistant-reason-help")).getByRole("link")).toHaveTextContent("Anthropic API")
    openTab("claude-code")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Connected")
    expect(screen.queryByTestId("setup-claude")).not.toBeInTheDocument()
    openTab("codex")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Signed out")
    expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent(/^codex login$/)
    for (const tab of ["anthropic-api", "openai-api", "openrouter-api"]) {
      openTab(tab)
      expect(screen.getByTestId("provider-status")).toHaveTextContent("Not set up")
    }
  })

  test("no subscription signed in and no API key: each card exposes setup and its reason", async () => {
    const status = statusFixture() as unknown as { connections: { state: string }[] }
    for (const connection of status.connections) connection.state = "missing"
    mocks.status = status
    await local(localTools("signed-out", "not-installed"))
    expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
    expect(screen.getAllByTestId(/^assistant-status-/)).toHaveLength(4)
    expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent("Not set up")
    expect(within(screen.getByTestId("assistant-reason-pageCreator")).getByRole("link")).toBeVisible()
    // The menus stay usable, so the owner can pick what they will set up.
    expect(provider("pageCreator")).toBeEnabled()
  })

  test("Writing and Translation save the owner-selected local models and efforts", async () => {
    await local(localTools("plan", "plan"))
    await choose("pageCreator", "claude")
    await selectNamedModel("pageCreator", "Sonnet 5.5", "Medium")
    await choose("translation", "codex")
    await selectNamedModel("translation", "GPT-6.1 Terra", "Low")
    expect(provider("pageCreator")).toHaveTextContent("Claude Code")
    expect(model("pageCreator")).toHaveTextContent("Sonnet 5.5")
    expect(screen.getByTestId("effort-pageCreator")).toHaveTextContent("Medium")
    expect(model("translation")).toHaveTextContent("GPT-6.1 Terra")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(mocks.saveLocal).toHaveBeenCalledWith({
        pageCreator: { engine: "claude", model: "claude-sonnet-5-5", effort: "medium" },
        translation: { engine: "codex", model: "gpt-6.1-terra", effort: "low" },
      })
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })

  test("choosing a Claude model and effort for Help saves the local file only", async () => {
    await local(localTools("plan", "plan"))
    await choose("help", "claude")
    await selectNamedModel("help", "Haiku 5.5", "Low")
    expect(model("help")).toHaveTextContent("Haiku 5.5")
    expect(screen.getByTestId("effort-help")).toHaveTextContent("Low")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ help: { engine: "claude", model: "claude-haiku-5-5", effort: "low" } }))
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.saveCreator).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent("Saved"))
  })

  // B309: fails only on GitHub CI since b8f9669a (the switch never applies under CI=true); skipped there by owner order 2026-11-28; un-skip when fixed.
  test.skipIf(process.env.CI === "true")("Help saved on Claude Code: model list, and back to its API service", async () => {
    await local(localTools("plan", "plan", { help: { engine: "claude", model: "claude-sonnet-5-5", effort: "high" } }))
    expect(screen.getByTestId("assistant-status-help")).toHaveTextContent("Active")
    expect(provider("help")).toHaveTextContent("Claude Code")
    fireEvent.click(model("help"))
    expect(await screen.findByRole("menuitemradio", { name: /^Opus 5\.5/ })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await choose("help", "anthropic")
    await waitFor(() => expect(model("help")).toHaveTextContent("Claude Haiku 5.5"))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ help: null }))
    // Same API service as saved in Convex: nothing to change there.
    expect(mocks.save).not.toHaveBeenCalled()
  })

  // Work item 4 (walk1c3 4d): switching back never lands on the first row.
  test("switch back: Claude Code (saved Sonnet 5.5) → Anthropic API → Claude Code shows Sonnet 5.5", async () => {
    await local(localTools("plan", "plan", { help: { engine: "claude", model: "claude-sonnet-5-5", effort: "high" } }))
    await choose("help", "anthropic")
    await choose("help", "claude")
    await waitFor(() => expect(model("help")).toHaveTextContent("Sonnet 5.5"))
    await waitFor(() => expect(screen.getByTestId("effort-help")).toHaveTextContent("High"))
    // Back to the saved choice: nothing to save.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    // Batch 3x (owner, 2026-11-26): a tool with no saved choice fills this
    // card's tier from that tool's own list: Help on Codex is Luna, at Low.
    await choose("help", "codex")
    await waitFor(() => expect(model("help").querySelector("span")?.textContent).toBe("GPT-6 Luna"))
    await waitFor(() => expect(screen.getByTestId("effort-help")).toHaveTextContent("Low"))
    // The fill never replaces the saved choice: back to Claude Code restores it.
    await choose("help", "claude")
    await waitFor(() => expect(model("help")).toHaveTextContent("Sonnet 5.5"))
    await waitFor(() => expect(screen.getByTestId("effort-help")).toHaveTextContent("High"))
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  test("Help saved on a removed Codex model: keeps its saved model and effort, never replaced", async () => {
    await local(localTools("plan", "plan", { help: { engine: "codex", model: "gpt-5.6-luna", effort: "low" } }))
    expect(provider("help")).toHaveTextContent("Codex")
    expect(model("help")).toHaveTextContent(en.settings.aiScreen.recovery.modelUnavailable)
    expect(screen.getByTestId("effort-help")).toHaveTextContent("Low")
    expect(screen.getByTestId("effort-help")).toBeDisabled()
    fireEvent.click(model("help"))
    expect(await screen.findByRole("menuitemradio", { name: /^GPT-6 Luna/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^gpt-5\.6-luna/ })).not.toBeInTheDocument()
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  // r5.4: off-list selections stay empty in the field, with no automatic substitution.
  test.each(["sonnet", "fable"])("Help saved on the alias %s: keeps its saved model and effort, never replaced", async (alias) => {
    await local(localTools("plan", "plan", { help: { engine: "claude", model: alias, effort: "high" } }))
    expect(model("help")).toHaveTextContent(en.settings.aiScreen.recovery.modelUnavailable)
    expect(screen.getByTestId("effort-help")).toHaveTextContent("High")
    expect(screen.getByTestId("effort-help")).toBeDisabled()
    fireEvent.click(model("help"))
    expect(await screen.findByRole("menuitemradio", { name: /^Opus 5\.5/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: new RegExp(`^${alias}$`, "i") })).not.toBeInTheDocument()
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  // Approved prototype (picker.prototype.tsx at 72ba3f4c, owner 2026-11-15):
  // a Fable row without a Max or Ultra plan is listed, greyed, labelled and
  // cannot be chosen. A plan that is not detected says so.
  test.each([
    ["en", "pro", "Needs Max or Ultra"],
    ["fr", "pro", "Nécessite Max ou Ultra"],
    ["en", undefined, "Needs Max or Ultra · plan not detected"],
    ["fr", undefined, "Nécessite Max ou Ultra · forfait non détecté"],
  ] as const)("a greyed Fable row is labelled and cannot be chosen (%s, plan %s)", async (locale, plan, label) => {
    const tools = { ...localTools("plan", "plan", { help: { engine: "claude", model: "claude-opus-5-5", effort: "high" } }), ...(plan ? { claudePlan: plan } : {}) }
    await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
    fireEvent.click(model("help"))
    const fable = await screen.findByRole("menuitemradio", { name: /^Fable 5\.2/ })
    expect(fable).toHaveAttribute("aria-disabled", "true")
    expect(fable).toHaveTextContent(label)
    expect(fable.querySelector("svg")).toHaveClass("invisible")
    fireEvent.click(fable)
    // Still open, nothing chosen: the field keeps the saved model.
    expect(screen.getByRole("menuitemradio", { name: /^Fable 5\.2/ })).toBeInTheDocument()
    expect(screen.getByRole("menuitemradio", { name: /^Opus 5\.5/ })).not.toHaveAttribute("aria-disabled")
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  test("an unavailable saved Fable shows an saved Model field and the plan line", async () => {
    await local({ ...localTools("plan", "plan", { help: { engine: "claude", model: "claude-fable-5-2", effort: "low" } }), claudePlan: "pro" })
    expect(model("help")).toHaveTextContent("Fable 5.2")
    expect(row("help").getByTestId("fable-plan")).toHaveTextContent("Fable needs a Claude Max or Ultra plan.")
    expect(row("pageCreator").queryByTestId("fable-plan")).not.toBeInTheDocument()
    // Review 9 P2: the badge says why (warn); the line keeps only the one action.
    expect(screen.getByTestId("assistant-status-help")).toHaveTextContent(/^Needs Max or Ultra$/)
    expect(screen.getByTestId("assistant-status-help")).toHaveAttribute("data-tone", "warn")
    expect(screen.getByTestId("assistant-reason-help")).toHaveTextContent(/^Choose a model$/)
  })

  // r5.4: unavailable models have no Effort control; listed model efforts stay editable.
  test.each([
    ["a Codex model no longer listed", true, { engine: "codex", model: "gpt-5.6-luna", effort: "low" }],
    ["a greyed Fable (no Max or Ultra plan)", true, { engine: "claude", model: "claude-fable-5-2", effort: "low" }],
    ["a listed Claude model", false, { engine: "claude", model: "claude-opus-5-5", effort: "high" }],
  ] as const)("Effort for %s: unavailable %s", async (_label, locked, help) => {
    await local({ ...localTools("plan", "plan", { help }), claudePlan: "pro" })
    if (locked) {
      expect(screen.getByTestId("effort-help")).toBeDisabled()
      expect(screen.getByTestId("effort-help")).toHaveTextContent("Low")
      expect(model("help")).toHaveTextContent(help.engine === "codex" ? en.settings.aiScreen.recovery.modelUnavailable : "Fable 5.2")
    } else {
      expect(screen.getByTestId("effort-help")).toHaveTextContent("High")
      expect(screen.getByTestId("effort-help")).toBeEnabled()
    }
    expect(screen.getByTestId("effort-pageCreator")).toBeEnabled()
  })

  // SMALL-FIXES item 1 (img1, owner 2026-11-17): a set-up tool whose shown
  // model is not offered says "Choose a model", not "Connected".
  test("a set-up tool whose saved model it no longer lists: Choose a model, on an assistant and the Block creator", async () => {
    const luna = { engine: "codex", model: "gpt-5.6-luna", effort: "low" } as const
    await local(localTools("plan", "plan", { help: luna, blockCreator: luna }))
    // The badge says the model is gone (review 9); the line is the one action.
    for (const id of ["help", "blockCreator"]) expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(/^Model unavailable$/)
    expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent("Active")
    expect(screen.getByTestId("assistant-reason-help")).toHaveTextContent("Choose a model")
    expect(screen.getByTestId("assistant-reason-blockCreator")).toHaveTextContent("Choose a model")
  })

  test("a saved Fable on a Claude Pro plan: Choose a model, the picker stays usable, and an offered model waits for Save", async () => {
    await local({ ...localTools("plan", "plan", { help: { engine: "claude", model: "claude-fable-5-2", effort: "low" } }), claudePlan: "pro" })
    expect(screen.getByTestId("assistant-status-help")).toHaveTextContent("Needs Max or Ultra")
    expect(screen.getByTestId("assistant-reason-help")).toHaveTextContent("Choose a model")
    expect(model("help")).toBeEnabled()
    fireEvent.click(model("help"))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Opus 5\.5/ }))
    // Until Save the card says Unsaved (coordinator, 2026-11-26).
    expect(screen.getByTestId("assistant-status-help")).toHaveTextContent("Unsaved")
    expect(screen.getByTestId("ai-unsaved")).toHaveTextContent("Unsaved changes")
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  test("a removed Claude model shows Choose a model without a replacement", async () => {
    const claude = [{ model: "claude-sonnet-5-5", name: "Sonnet 5.5", effortsDeclared: true, efforts: ["low", "medium", "high"] }] as const
    await local({
      ...localTools("plan", "plan", { help: { engine: "claude", model: "claude-opus-5-5", effort: "high" } }),
      menus: localToolMenus({ ...builtInLocalToolModels(), claude: { source: "installed", models: claude } }) as LocalToolsData["menus"],
    })
    expect(model("help")).toHaveTextContent("Opus 5.5")
    expect(screen.getByTestId("effort-help")).toBeDisabled()
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  test("Help on a local tool with no API key: an API service stays selectable, and saving it clears the local choice", async () => {
    const status = statusFixture() as unknown as { connections: { state: string }[] }
    for (const connection of status.connections) connection.state = "missing"
    const fixture = status as unknown as Status
    fixture.assistants = fixture.assistants.map((item) => ({ ...item, choices: { anthropic: [], openai: [], openrouter: [] }, defaults: { anthropic: null, openai: null, openrouter: null } }))
    mocks.status = fixture
    await local(localTools("plan", "plan", { help: { engine: "claude", model: "sonnet", effort: "high" } }))
    expect(provider("help")).toBeEnabled()
    expect((await options("help")).slice(2)).toEqual([["Anthropic API · Not set up", true], ["OpenAI API · Not set up", true], ["OpenRouter API · Not set up", true]])
    await choose("help", "openai")
    expect(provider("help")).toHaveTextContent("OpenAI API")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ help: null }))
    expect(mocks.save).toHaveBeenCalledWith({ id: "help", provider: "openai" })
    // Help now shows its provider's word.
    await waitFor(() => expect(screen.getByTestId("assistant-status-help")).toHaveTextContent("Not set up"))
  })

  test("leaving a local tool: the owner-selected API tuple is saved before removing the local choice", async () => {
    await local(localTools("plan", "plan", { pageCreator: { engine: "claude", model: "claude-sonnet-5-5", effort: "medium" } }))
    await choose("pageCreator", "openrouter")
    expect(model("pageCreator").querySelector("span")?.textContent).toBe("")
    await selectNamedModel("pageCreator", "OR default", "Medium")
    expect(model("pageCreator")).toHaveTextContent("OR default")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ pageCreator: null }))
    expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: openrouter })
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(mocks.saveLocal.mock.invocationCallOrder[0]!)
  })

  // Guard for the defect class "metadata lost at an adapter": the Codex
  // default effort reaches the effort field when the owner switches model
  // (design §3); a model without one keeps today's rule.
  describe("switching the Codex model for Help", () => {
    const codexModels = [
      { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"] },
      { model: "gpt-6-luna", name: "GPT-6 Luna", effortsDeclared: true, efforts: ["low", "medium", "high"], defaultEffort: "low" },
      { model: "gpt-6.2-nova", name: "GPT-6.2-Nova", effortsDeclared: true, efforts: ["low", "medium", "high"] },
    ] as const
    const withCodexList = (effort: string): LocalToolsData => ({
      ...localTools("plan", "plan", { help: { engine: "codex", model: "gpt-6.1-sol", effort } }),
      menus: localToolMenus({ ...builtInLocalToolModels(), codex: { source: "installed", models: codexModels } }) as LocalToolsData["menus"],
    })
    test.each([
      ["xhigh", "GPT-6 Luna", "gpt-6-luna", "low"],
      ["high", "GPT-6 Luna", "gpt-6-luna", "low"],
      ["high", "GPT-6.2-Nova", "gpt-6.2-nova", "high"],
    ])("from %s to %s (%s): effort %s", async (from, name, id, effort) => {
      await local(withCodexList(from))
      fireEvent.click(model("help"))
      fireEvent.click(await screen.findByRole("menuitemradio", { name }))
      await waitFor(() => expect(screen.getByTestId("effort-help")).toHaveTextContent(en.settings.aiScreen.checks.efforts[effort as keyof typeof en.settings.aiScreen.checks.efforts]))
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ help: { engine: "codex", model: id, effort } }))
    })
  })

  // Batch 3x (owner, 2026-11-26): choosing Codex fills the Block creator's
  // middle tier at the lowest effort; a model the owner then picks still starts
  // at the effort Codex lists for it (work item 3).
  test("choosing Codex for the Block creator fills Sol at the lowest effort; a picked model starts at the effort Codex recommends", async () => {
    const codexModels = [
      { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
      { model: "gpt-6.2-nova", name: "GPT-6.2-Nova", effortsDeclared: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    ] as const
    await local({
      ...localTools("plan", "plan"),
      menus: localToolMenus({ ...builtInLocalToolModels(), codex: { source: "installed", models: codexModels } }) as LocalToolsData["menus"],
    })
    await choose("blockCreator", "codex")
    await waitFor(() => expect(model("blockCreator")).toHaveTextContent("GPT-6.1 Sol"))
    await waitFor(() => expect(screen.getByTestId("effort-blockCreator")).toHaveTextContent("Low"))
    await selectNamedModel("blockCreator", "GPT-6.2-Nova")
    expect(model("blockCreator")).toHaveTextContent("GPT-6.2-Nova")
    expect(screen.getByTestId("effort-blockCreator")).toHaveTextContent("High")
  })

  test("API-key sign-in is connected; an unknown local sign-in needs a real check", async () => {
    await local({ ...localTools("api-key", "unknown"), claudePlan: "max" })
    openTab("claude-code")
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "ready")
    expect(screen.queryByTestId("setup-claude")).not.toBeInTheDocument()
    expect(screen.getByTestId("provider-status")).not.toHaveTextContent("Max")
    openTab("codex")
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "checkFailed")
    expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent("codex login status")
  })

  test("a missing program is Not installed, while an installed program needing login is Signed out", async () => {
    await local(localTools("signed-out", "not-installed"))
    openTab("claude-code")
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "signedOut")
    expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent(/^claude$/)
    openTab("codex")
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "notInstalled")
    expect(screen.getByTestId("steps-subscription-code")).toHaveTextContent("curl -fsSL https://chatgpt.com/codex/install.sh | sh")
    openTab("assistants")
    expect((await options("help")).slice(0, 2)).toEqual([["Claude Code · Signed out", true], ["Codex · Not installed", true]])
    expect((await options("blockCreator")).slice(0, 2)).toEqual([["Claude Code · Signed out", true], ["Codex · Not installed", true]])
  })

  test("Block creator on Codex: Ready, no key lines, and both saves", async () => {
    await local(localTools("plan", "plan", { blockCreator: { engine: "codex", model: "gpt-6.1-sol", effort: "high" } }))
    expect(provider("blockCreator")).toHaveTextContent("Codex")
    expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent("Active")
    // Instructions still go to Convex with the saved API service.
    fireEvent.change(row("blockCreator").getByRole("textbox"), { target: { value: "Block rules" } })
    expect(row("blockCreator").queryByTestId("steps-creator-local")).not.toBeInTheDocument()
    await choose("blockCreator", "anthropic")
    expect(row("blockCreator").getByTestId("steps-creator-local")).toHaveTextContent(".env.local")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ blockCreator: null }))
    expect(mocks.saveCreator).toHaveBeenCalledWith({ tuple: anthropic, instructions: "Block rules" })
  })

  test("Save runs one at a time: each assistant, then the Block creator, then the local file", async () => {
    await local(localTools("plan", "plan"), anthropicKey)
    fireEvent.change(row("translation").getByRole("textbox"), { target: { value: "Translate words" } })
    fireEvent.change(row("pageCreator").getByRole("textbox"), { target: { value: "Write words" } })
    fireEvent.change(row("blockCreator").getByRole("textbox"), { target: { value: "Block words" } })
    await choose("help", "claude")
    await selectNamedModel("help", "Haiku 5.5", "Low")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent("Saved"))
    const order = [
      ...mocks.save.mock.invocationCallOrder.map((at, i) => [at, `setAssistant:${(mocks.save.mock.calls[i]![0] as { id: string }).id}`] as const),
      ...mocks.saveCreator.mock.invocationCallOrder.map((at) => [at, "setBlockCreator"] as const),
      ...mocks.saveLocal.mock.invocationCallOrder.map((at) => [at, "localFile"] as const),
    ].sort((a, b) => a[0] - b[0]).map(([, name]) => name)
    expect(order).toEqual(["setAssistant:translation", "setAssistant:pageCreator", "setBlockCreator", "localFile"])
    expect(mocks.saveLocal).toHaveBeenCalledWith({ help: { engine: "claude", model: "claude-haiku-5-5", effort: "low" } })
  })

  test("FR: the restored provider rail, plan, sign-out and setup copy", async () => {
    await mount({ isLocal: true, localKeys: noKeys, localTools: { ...localTools("plan", "signed-out"), claudePlan: "max" } }, { locale: "fr" })
    expect(screen.getByTestId("ai-rail")).toHaveTextContent("Cet ordinateur uniquement")
    const help = await menu("help")
    expect(help.getByRole("group", { name: "Abonnements" })).toHaveTextContent("Claude CodeCodex · Déconnecté")
    fireEvent.click(provider("help"))
    openTab("claude-code")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Connecté")
    expect(screen.queryByTestId("setup-claude")).not.toBeInTheDocument()
    openTab("codex")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Déconnecté")
    expect(screen.getByTestId("check-again")).toHaveTextContent("Vérifier la connexion")
    openTab("openai-api")
    expect(screen.getByTestId("provider-status")).toHaveTextContent("Non configuré")
    expect(screen.getByTestId("steps-local")).toHaveTextContent("rechargez cette page")
  })
})

test("setup commands and key variables preserve whole tokens across all shared setup consumers", async () => {
  await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("not-installed", "signed-out") })
  const command = (id: string) => {
    const code = screen.getByTestId(id)
    expect(code).toHaveClass("whitespace-pre", "overflow-x-auto", "basis-full")
    expect(code).not.toHaveClass("break-all")
    expect(code.parentElement).toHaveClass("@container/step")
  }
  openTab("claude-code")
  command("steps-subscription-code") // Install.
  openTab("codex")
  command("steps-subscription-code") // Sign in.
  openTab("openai-api")
  command("steps-deployment-code")
  command("steps-local-code")
  for (const id of ["key-deployment-variable", "key-local-variable"]) {
    expect(screen.getByTestId(id)).toHaveClass("basis-full", "whitespace-pre", "overflow-x-auto")
    expect(screen.getByTestId(id)).not.toHaveClass("break-all")
  }
})

describe("off localhost", () => {
  test("the live site shows no local tools and no local choice", async () => {
    await mount({ isLocal: false })
    openTab("anthropic-api")
    expect(screen.queryByTestId("group-subscriptions")).not.toBeInTheDocument()
    openTab("assistants")
    expect(await options("help")).toEqual([["Anthropic API", true], ["OpenAI API · Not set up", true], ["OpenRouter API", true]])
  })

  test("another device in local development: no Subscriptions group and no local tool option", async () => {
    window.history.replaceState(null, "", "/admin/settings/ai?tab=providers")
    await mount({ isLocal: true, localKeys: noKeys })
    expect(screen.queryByTestId("group-subscriptions")).not.toBeInTheDocument()
    expect(screen.getByTestId("provider-panel")).toHaveAttribute("data-provider", "anthropic-api")
    openTab("assistants")
    // The Block creator's words follow its .env.local keys, and this computer has none.
    expect((await options("blockCreator")).map(([label]) => label)).toEqual(["Anthropic API · Not set up", "OpenAI API · Not set up", "OpenRouter API · Not set up"])
    expect((await options("help")).map(([label]) => label)).toEqual(["Anthropic API", "OpenAI API · Not set up", "OpenRouter API"])
  })

  test("guard: a request from another device gets no local tools; no status command runs and the file is not read", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(false)
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()).resolves.toBeUndefined()
    const element = await AiSettingsPage()
    expect((element as { props: Record<string, unknown> }).props).not.toHaveProperty("localTools")
    expect(mocks.inspectLocalTools).not.toHaveBeenCalled()
    expect(mocks.readLocalToolChoices).not.toHaveBeenCalled()
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  test.each([
    ["anyone but the owner", () => { mocks.requireInstallationOwner.mockRejectedValueOnce(new Error("owner only")) }],
    ["the AI module off", () => { mocks.aiOutcome = "off" }],
    ["the module state unreadable", () => { mocks.aiOutcome = "error" }],
  ])("guard: %s on this computer gets no local tools; no status command runs and the file is not read", async (_label, arrange) => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    arrange()
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()).resolves.toBeUndefined()
    expect(mocks.inspectLocalTools).not.toHaveBeenCalled()
    expect(mocks.readLocalToolChoices).not.toHaveBeenCalled()
    expect(mocks.isLocalToolRequest).not.toHaveBeenCalled()
    expect(mocks.readFileSync).not.toHaveBeenCalled()
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  test.each([
    ["anyone but the owner", () => { mocks.fetchAuthQuery.mockResolvedValueOnce(null) }],
    ["the AI module off", () => { mocks.aiOutcome = "off" }],
  ])("guard: the Block creator readiness for %s is not ready and reads no local file", async (_label, arrange) => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    arrange()
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(mocks.readFileSync).not.toHaveBeenCalled()
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  test("the AI module needing setup still shows the local tools (the screen renders then)", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.aiOutcome = "needs_setup"
    mocks.inspectLocalTools.mockResolvedValue({ claude: "plan", codex: "plan" })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()).resolves.toMatchObject({ choices: {} })
    expect(mocks.inspectLocalTools).toHaveBeenCalledOnce()
  })

  test("server reload hydrates private connection/result/date facts and masks legacy bundled rows", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    const claudeSignIn = { status: "plan", loggedIn: true, authMethod: "claude.ai", envKey: false }
    mocks.inspectLocalTools.mockResolvedValue({ claude: "plan", codex: "plan", claudeSignIn })
    const checks = { genuine: true, everConnected: true, connection: { status: "plan", checkedAt: 1234, everConnected: true }, modelCheck: { result: "found", attemptedAt: 2345, lastSuccessAt: 2345, nextRefreshAt: 3602345 } }
    const builtIn = builtInLocalToolModels()
    mocks.loadLocalToolModels.mockResolvedValue({ ...builtIn, claude: { ...builtIn.claude, checks } })
    for (let reload = 0; reload < 2; reload++) {
      const data = await ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()
      expect(data?.tools[0]).toMatchObject({ status: "plan", checkedAt: 1234, everConnected: true, modelCheck: { result: "found", lastSuccessAt: 2345, nextRefreshAt: 3602345 } })
      expect(data?.tools[1].status).toBe("unchecked")
      expect(data?.tools[1].checkedAt).toBeUndefined()
      expect(data?.menus.claude.models).toEqual(builtIn.claude.models)
      expect(data?.menus.codex.models).toEqual([])
    }
    expect(mocks.loadLocalToolModels).toHaveBeenCalledWith({ codex: "plan", claude: claudeSignIn }, { observe: true })
  })

  test("a request from this computer gets the method only and the saved choices", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    const claudeSignIn = { status: "plan", loggedIn: true, authMethod: "oauth_token", envKey: false }
    mocks.inspectLocalTools.mockResolvedValue({ claude: "plan", codex: "unknown", claudeSignIn })
    mocks.readLocalToolChoices.mockReturnValue({ help: { engine: "codex", model: "gpt-6-luna", effort: "low" } })
    const nova = { model: "gpt-6.2-nova", name: "GPT-6.2-Nova", effortsDeclared: true, efforts: ["high"] }
    const builtIn = builtInLocalToolModels()
    mocks.loadLocalToolModels.mockResolvedValueOnce({ ...builtIn, codex: { source: "installed", models: [nova], checks: { genuine: true } } })
    const tools = await ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()
    expect(tools).toMatchObject({
      tools: [{ tool: "claude", status: "unchecked" }, { tool: "codex", status: "unchecked" }],
      choices: { help: { engine: "codex", model: "gpt-6-luna", effort: "low" } },
      save: mocks.saveLocal,
    })
    // The menus come from the installed tools' lists, read for their status.
    expect(mocks.loadLocalToolModels).toHaveBeenCalledWith({ codex: "unknown", claude: claudeSignIn }, { observe: true })
    expect(tools?.menus.codex.models).toEqual([nova])
    expect(tools).not.toHaveProperty("claudePlan")
    // The plan's closed name comes with the list read, never the raw string.
    mocks.loadLocalToolModels.mockResolvedValueOnce({ ...builtIn, claude: { ...builtIn.claude, plan: "max" } })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()).resolves.toMatchObject({ claudePlan: "max" })
    mocks.readLocalToolChoices.mockImplementation(() => { throw new Error("Invalid dev AI selection") })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.loadLocalTools()).resolves.toMatchObject({ choices: {} })
  })
})

describe("local Models controls use server check snapshots", () => {
  const at = Date.UTC(2026, 10, 24, 10)
  const rows = [{ model: "claude-sonnet-5-5", name: "Sonnet 5.5", effortsDeclared: true, efforts: ["low", "high"], defaultEffort: "high" }]
  const snapshot = (tool: "claude" | "codex", result: "found" | "upToDate" | "failed" = "found") => ({
    status: "plan" as const, checkedAt: at, everConnected: true, genuine: true, modelsReady: true,
    modelCheck: { result, attemptedAt: at, lastSuccessAt: at },
    menu: { ...localToolMenus()[tool], models: rows },
  })
  const offered = (tool: "claude" | "codex", result: "found" | "upToDate" | "failed" = "found") => {
    const local = localTools("plan", "plan", { help: { engine: tool, model: rows[0].model, effort: "high" } })
    const read = snapshot(tool, result)
    return { ...local, tools: local.tools.map((entry) => entry.tool === tool ? { ...entry, ...read } : entry), menus: { ...local.menus, [tool]: read.menu } }
  }

  test.each(["claude", "codex"] as const)("%s hydrates server result and dates and updates Models and assistant menus", async (tool) => {
    await local(offered(tool))
    openTab(tool === "claude" ? "claude-code" : "codex")
    expect(screen.getByTestId("connection-checked")).toHaveTextContent("Checked")
    expect(screen.getByTestId("models-checked")).toHaveTextContent("Last updated")
    expect(screen.getByTestId("model-list-result")).toHaveTextContent("Updated")
    const next = { ...snapshot(tool, "upToDate"), menu: { ...localToolMenus()[tool], models: [{ model: "fresh", name: "Fresh model", effortsDeclared: true, efforts: ["high"] }] } }
    mocks.checkModels.mockResolvedValueOnce({ outcome: "upToDate", models: next.menu.models, snapshot: next })
    fireEvent.click(screen.getByTestId("check-models"))
    await waitFor(() => expect(mocks.checkModels).toHaveBeenCalledWith(tool))
    await waitFor(() => expect(screen.getByTestId("model-list-result")).toHaveTextContent("Up to date"))
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Fresh model")
    expect(screen.getByTestId("provider-model-list")).not.toHaveTextContent("Sonnet 5.5")
    openTab("assistants")
    // The saved row vanished: do not silently select the new one.
    expect(model("help")).toHaveTextContent("Sonnet 5.5")
    fireEvent.click(model("help"))
    expect(within(await screen.findByTestId("model-list")).getByRole("menuitemradio", { name: "Fresh model" })).toBeInTheDocument()
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })

  // Review 8 P3 #1: the model check's status probe gave no answer. Nothing is
  // recorded, the last explicit result stays, and a toast names the check to run.
  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).map((tool) => ({ locale, tool }))))
  ("$locale $tool model check with no status answer keeps Connected and says to check the connection", async ({ locale, tool }) => {
    const messages = (locale === "en" ? en : fr).settings.aiScreen
    const kept = snapshot(tool, "upToDate")
    mocks.checkModels.mockResolvedValueOnce({ outcome: "unavailable", models: [], snapshot: kept })
    await mount({ isLocal: true, localKeys: noKeys, localTools: offered(tool, "upToDate") }, { locale })
    openTab(tool === "claude" ? "claude-code" : "codex")
    fireEvent.click(screen.getByTestId("check-models"))
    const name = tool === "claude" ? "Claude Code" : "Codex"
    await waitFor(() => expect(mocks.error).toHaveBeenCalledExactlyOnceWith(messages.recovery.check.replace("{provider}", name)))
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "ready")
    expect(screen.getByTestId("provider-status")).not.toHaveTextContent(messages.words.identityChanged)
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Sonnet 5.5")
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).map((tool) => ({ locale, tool }))))
  ("$locale $tool a later connection check retains the Models list and its successful date", async ({ locale, tool }) => {
    const data = offered(tool)
    const next = { ...snapshot(tool), checkedAt: at + 3_600_000 }
    mocks.checkLocal.mockResolvedValueOnce(next)
    await mount({ isLocal: true, localKeys: noKeys, localTools: data }, { locale })
    openTab(tool === "claude" ? "claude-code" : "codex")
    const modelsDate = screen.getByTestId("models-checked").textContent
    const connectionDate = screen.getByTestId("connection-checked").textContent
    fireEvent.click(screen.getByTestId("check-again"))
    await waitFor(() => expect(mocks.checkLocal).toHaveBeenCalledExactlyOnceWith(tool))
    await waitFor(() => expect(screen.getByTestId("check-again")).toBeEnabled())
    expect(screen.getByTestId("connection-checked").textContent).not.toBe(connectionDate)
    expect(screen.getByTestId("models-checked").textContent).toBe(modelsDate)
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Sonnet 5.5")
    expect(mocks.checkModels).not.toHaveBeenCalled()
  })

  test("a superseded check without an accepted result never claims Up to date", async () => {
    mocks.checkLocal.mockResolvedValueOnce({ status: "plan", checkedAt: at, everConnected: true, genuine: false, modelsReady: false, menu: { ...localToolMenus().claude, models: [] }, modelOutcome: "failed" })
    await local(localTools("unchecked", "unchecked"))
    openTab("claude-code")
    fireEvent.click(screen.getByTestId("check-again"))
    await waitFor(() => expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "ready"))
    expect(screen.queryByTestId("model-list-result")).not.toBeInTheDocument()
    expect(screen.queryByTestId("models-checked")).not.toBeInTheDocument()
    expect(screen.getByTestId("check-models")).toBeEnabled()
  })

  test("a local model check pending state blocks duplicate checks without a synthetic timestamp", async () => {
    let resolve!: (value: unknown) => void
    mocks.checkModels.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    await local(offered("claude"))
    openTab("claude-code")
    fireEvent.click(screen.getByTestId("check-models"))
    fireEvent.click(screen.getByTestId("check-models"))
    expect(screen.getByTestId("check-models")).toBeDisabled()
    expect(screen.getByTestId("check-again")).toBeDisabled()
    expect(screen.getByTestId("check-models")).toHaveTextContent("Checking")
    expect(mocks.checkModels).toHaveBeenCalledTimes(1)
    await act(async () => { resolve({ outcome: "failed", models: [], snapshot: snapshot("claude", "failed") }) })
    expect(screen.getByTestId("model-list-result")).toHaveTextContent("Update failed")
    expect(screen.getByTestId("check-models")).toBeEnabled()
    expect(screen.getByTestId("models-checked")).toHaveTextContent("Last updated")
  })

  test("all 400 supported local models can remain favourites and be searched", async () => {
    const models = Array.from({ length: 400 }, (_, index) => ({ model: `local-${index}`, name: `Local model ${index}`, effortsDeclared: true, efforts: ["high"] }))
    localStorage.setItem("formulacms.ai.model-favourites.v1", JSON.stringify({ codex: models.map((model) => model.model) }))
    const data = offered("codex")
    data.menus.codex = { ...data.menus.codex, models }
    await local(data)
    openTab("codex")
    expect(within(screen.getByTestId("provider-model-list")).getAllByRole("button", { pressed: true })).toHaveLength(400)
    fireEvent.change(screen.getByRole("textbox", { name: /400/ }), { target: { value: "local-399" } })
    expect(screen.getByTestId("provider-model-list").querySelectorAll("li")).toHaveLength(1)
    const star = within(screen.getByTestId("provider-model-list")).getByRole("button", { pressed: true })
    fireEvent.click(star)
    expect(star).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(star)
    expect(star).toHaveAttribute("aria-pressed", "true")
  })

  test("auth success plus model failure shows retry without certifying fallback or a timestamp", async () => {
    const menu = { ...localToolMenus().claude, models: [] }
    mocks.checkLocal.mockResolvedValueOnce({ status: "plan", checkedAt: at, everConnected: true, genuine: false, modelsReady: false, menu, modelCheck: { result: "failed", attemptedAt: at }, modelOutcome: "failed" })
    await local(localTools("unchecked", "unchecked"))
    openTab("claude-code")
    fireEvent.click(screen.getByTestId("check-again"))
    await waitFor(() => expect(screen.getByTestId("model-list-result")).toHaveTextContent("Update failed"))
    expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "ready")
    expect(screen.getByTestId("check-models")).toBeEnabled()
    // No rows and no search: no "No models match" line (owner watched run, 2026-11-26).
    expect(screen.getByTestId("provider-model-list").querySelectorAll("li")).toHaveLength(0)
    expect(screen.queryByTestId("models-checked")).not.toBeInTheDocument()
    expect(screen.getByTestId("local-model-error")).toHaveTextContent("Could not load models from Claude Code.")
    expect(screen.getByTestId("local-model-error")).not.toHaveTextContent(/\b[45]\d\d\b/)
    openTab("assistants")
    await choose("help", "claude")
    expect(model("help")).toBeDisabled()
  })

  test("a retained genuine list is disabled after a failed connection and keeps its date", async () => {
    const data = offered("claude")
    data.tools[0] = { ...data.tools[0], status: "check-failed", everConnected: true }
    await local(data)
    openTab("claude-code")
    expect(screen.getByTestId("check-models")).toBeDisabled()
    expect(screen.getByTestId("models-checked")).toHaveTextContent("Last updated")
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Sonnet 5.5")
    expect(within(screen.getByTestId("provider-model-list")).getByRole("button")).toBeDisabled()
  })

  test.each((["en", "fr"] as const).flatMap((locale) => (["claude", "codex"] as const).map((tool) => ({ locale, tool }))))
  ("$locale $tool successful refresh counts down and enables itself", async ({ locale, tool }) => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-11-26T15:00:00Z"))
      const data = offered(tool)
      data.tools = data.tools.map((entry) => entry.tool === tool ? { ...entry, modelCheck: { result: "upToDate", attemptedAt: at, lastSuccessAt: at, nextRefreshAt: Date.now() + 120_000 } } : entry)
      await mount({ isLocal: true, localKeys: noKeys, localTools: data }, { locale })
      openTab(tool === "claude" ? "claude-code" : "codex")
      const button = screen.getByTestId("check-models")
      const expected = (minutes: number) => locale === "en" ? `Available in ${minutes} min` : `Disponible dans ${minutes} min`
      expect(button).toBeDisabled()
      expect(button).toHaveAccessibleDescription(expected(2))
      expect(screen.getByText(expected(2))).toBeVisible()
      await act(async () => { vi.advanceTimersByTime(60_000) })
      expect(button).toHaveAccessibleDescription(expected(1))
      await act(async () => { vi.advanceTimersByTime(60_000) })
      expect(button).toBeEnabled()
      expect(document.getElementById("models-next-check")).toBeNull()
      expect(mocks.checkModels).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  test.each((["en", "fr"] as const).flatMap((locale) =>
    (["claude", "codex"] as const).flatMap((tool) =>
      (["signed-out", "not-installed", "check-failed", "identity-changed"] as const).map((state) => ({ locale, tool, state })))))
  ("$locale $tool $state retains the last list and date but disables its controls", async ({ locale, tool, state }) => {
    const data = offered(tool)
    data.tools = data.tools.map((entry) => entry.tool === tool ? { ...entry, status: state, modelsReady: false } : entry)
    await mount({ isLocal: true, localKeys: noKeys, localTools: data }, { locale })
    openTab(tool === "claude" ? "claude-code" : "codex")
    const word = state === "signed-out" ? "signedOut" : state === "not-installed" ? "notInstalled" : state === "identity-changed" ? "identityChanged" : "checkFailed"
    expect(screen.getByTestId("provider-status")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.words[word])
    expect(screen.getByTestId("provider-model-list")).toHaveTextContent("Sonnet 5.5")
    expect(screen.getByTestId("models-checked")).toBeVisible()
    expect(screen.getByTestId("check-models")).toBeDisabled()
    expect(within(screen.getByTestId("provider-model-list")).getByRole("button")).toBeDisabled()
    openTab("assistants")
    expect(model("help")).toBeDisabled()
    expect(provider("help")).toBeEnabled()
    expect(within(screen.getByTestId("assistant-reason-help")).getAllByRole("link")).toHaveLength(1)
  })

  test("an accepted Claude snapshot clears an older plan name and missing Effort", async () => {
    const data = { ...offered("claude"), claudePlan: "max" as const }
    const next = { ...snapshot("claude", "upToDate"), claudePlan: undefined, menu: { ...localToolMenus().claude, models: [{ ...rows[0], effortsDeclared: true, efforts: [], defaultEffort: undefined }, { model: "claude-fable-5-2", name: "Fable 5.2", effortsDeclared: true, efforts: ["high"], unavailable: "needsMaxOrUltra" as const }] } }
    mocks.checkModels.mockResolvedValueOnce({ outcome: "upToDate", models: next.menu.models, snapshot: next })
    await local(data)
    openTab("claude-code")
    fireEvent.click(screen.getByTestId("check-models"))
    await waitFor(() => expect(screen.getByTestId("model-list-result")).toHaveTextContent("Up to date"))
    openTab("assistants")
    expect(row("help").getByTestId("effort-help")).toBeDisabled()
    expect(row("help").getByTestId("effort-help")).toHaveTextContent("High")
    fireEvent.click(model("help"))
    expect(await screen.findByTestId("model-list")).toHaveTextContent("plan not detected")
    expect(mocks.saveLocal).not.toHaveBeenCalled()
  })
})

test.each([
  ["en", "connection", 2], ["fr", "connection", undefined], ["en", "models", 2], ["fr", "models", undefined],
] as const)("%s action snapshots keep the newest revision across callbacks and stale props (%s, %s)", async (locale, late, revision) => {
  let done!: (value: unknown) => void
  const pending = new Promise(resolve => { done = resolve })
  if (late === "connection") mocks.checkLocal.mockReturnValueOnce(pending)
  else mocks.checkModels.mockReturnValueOnce(pending)
  const props = localTools("plan", "plan", { help: { engine: "codex", model: "gpt-6.1-sol", effort: "high" } })
  props.tools = props.tools.map(entry => ({ ...entry, revision: 1 }))
  const page = (data: LocalToolsData) => <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal localTools={data} localKeys={noKeys} siteFolder="fixture" /></NextIntlClientProvider>
  const view = render(page(props))
  openTab("codex")
  fireEvent.click(screen.getByTestId(late === "connection" ? "check-again" : "check-models"))
  openTab("assistants")
  openTab("codex")
  const signedOut = { revision: 3, status: "signed-out" as const, modelsReady: false, checkedAt: 20, everConnected: true, genuine: true, menu: props.menus.codex }
  if (late === "connection") {
    mocks.checkModels.mockResolvedValueOnce({ outcome: "failed", models: [], snapshot: signedOut })
    fireEvent.click(screen.getByTestId("check-models"))
  } else {
    view.rerender(page({ ...props, tools: props.tools.map(entry => entry.tool === "codex" ? { ...entry, ...signedOut } : entry) }))
  }
  await waitFor(() => expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Signed out" : "Déconnecté"))
  view.rerender(page({ ...props }))
  const older = { revision, status: "plan", modelsReady: true, checkedAt: 10, everConnected: true, genuine: true, menu: props.menus.codex, modelOutcome: "success" }
  await act(async () => { done(late === "connection" ? older : { outcome: "found", models: older.menu.models, snapshot: older }) })
  expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Signed out" : "Déconnecté")
  openTab("assistants")
  expect(model("help")).toBeDisabled()
})

test("a late local connection result never masks a newer observed sign-out", async () => {
  let done!: (value: unknown) => void
  mocks.checkLocal.mockReturnValueOnce(new Promise(resolve => { done = resolve }))
  const props = localTools("plan", "unchecked", { help: { engine: "codex", model: "gpt-6.1-sol", effort: "high" } })
  props.tools = props.tools.map(entry => ({ ...entry, revision: 1 }))
  const page = (data: LocalToolsData) => <NextIntlClientProvider locale="en" messages={en}><SettingsAiScreen isLocal localTools={data} localKeys={noKeys} siteFolder="fixture" /></NextIntlClientProvider>
  const view = render(page(props))
  openTab("codex")
  fireEvent.click(screen.getByTestId("check-again"))
  const newer = { ...props, tools: props.tools.map(entry => entry.tool === "codex" ? { ...entry, revision: 3, status: "signed-out" as const, modelsReady: false } : entry) }
  view.rerender(page(newer))
  await act(async () => { done({ revision: 2, status: "plan", modelsReady: true, checkedAt: 10, everConnected: true, genuine: true, menu: props.menus.codex, modelOutcome: "success" }) })
  expect(screen.getByTestId("provider-status")).toHaveTextContent("Signed out")
  openTab("assistants")
  expect(model("help")).toBeDisabled()
})

// Batch 3o: equal identity revisions can contain newer plan facts.
test.each(["en", "fr"] as const)("%s equal-revision observations reject stale callbacks and props, and accept newer facts", async locale => {
  let done!: (value: unknown) => void
  mocks.checkLocal.mockReturnValueOnce(new Promise(resolve => { done = resolve }))
  const props = localTools("plan", "plan", { help: { engine: "claude", model: "claude-fable-5-2", effort: "high" } })
  props.claudePlan = "max"
  props.menus.claude = { ...props.menus.claude, models: [{ model: "claude-fable-5-2", name: "Fable 5.2", effortsDeclared: true, efforts: ["high"] }] }
  props.tools = props.tools.map(entry => ({ ...entry, revision: 4, observedAt: 100 }))
  const page = (data: LocalToolsData) => <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal localTools={data} localKeys={noKeys} siteFolder="fixture" /></NextIntlClientProvider>
  const view = render(page(props))
  openTab("claude-code")
  fireEvent.click(screen.getByTestId("check-again"))
  const clearedMenu = { ...props.menus.claude, models: props.menus.claude.models.map(entry => ({ ...entry, unavailable: "needsMaxOrUltra" as const })) }
  const newer = { ...props, claudePlan: undefined, menus: { ...props.menus, claude: clearedMenu }, tools: props.tools.map(entry => ({ ...entry, observedAt: 300 })) }
  view.rerender(page(newer))
  await act(async () => { done({ revision: 4, observedAt: 200, status: "plan", modelsReady: true, checkedAt: 200, genuine: true, menu: props.menus.claude, claudePlan: "max" }) })
  view.rerender(page({ ...props }))
  openTab("assistants")
  expect(screen.getByTestId("effort-help")).toBeDisabled()
  // Newer equal-revision props restore eligibility; an exact duplicate cannot undo it.
  view.rerender(page({ ...props, tools: props.tools.map(entry => ({ ...entry, observedAt: 400 })) }))
  expect(screen.getByTestId("effort-help")).not.toBeDisabled()
  view.rerender(page({ ...newer, tools: newer.tools.map(entry => ({ ...entry, observedAt: 400 })) }))
  expect(screen.getByTestId("effort-help")).not.toBeDisabled()
  // Revision dominates time.
  view.rerender(page({ ...newer, tools: newer.tools.map(entry => ({ ...entry, revision: 3, observedAt: 500 })) }))
  expect(screen.getByTestId("effort-help")).not.toBeDisabled()
})

test.each(["en", "fr"] as const)("%s saved undeclared effort stays visible while its provider is not ready", async locale => {
  const data = localTools("signed-out", "plan", { help: { engine: "claude", model: "claude-sonnet-5-5", effort: "medium" } })
  data.menus.claude = { ...data.menus.claude, models: data.menus.claude.models.map(entry => ({ ...entry, effortsDeclared: false })) }
  await mount({ isLocal: true, localKeys: noKeys, localTools: data }, { locale })
  expect(model("help")).toHaveTextContent("Sonnet 5.5")
  expect(model("help")).toBeDisabled()
  const picker = screen.getByTestId("effort-help")
  expect(picker).toBeDisabled()
  expect(picker).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.efforts.medium)
  expect(picker.getAttribute("aria-describedby")?.split(" ")).toContain(screen.getByTestId("assistant-reason-help").id)
})

// Batch3p: Save uses the real admission parser; a reload retains incomplete intent.
test.each((["en", "fr"] as const).flatMap(locale => (["claude", "codex"] as const).map(engine => ({ locale, engine }))))("$locale unavailable $engine provider-only Save succeeds and reload keeps empty fields", async ({ locale, engine }) => {
  const tools = localTools("not-installed", "not-installed")
  mocks.saveLocal.mockImplementation(async raw => {
    const changes = parseLocalToolChoiceChanges(raw)
    assertOfferedLocalToolChoices(changes, builtInLocalToolModels())
    return changes
  })
  await mount({ isLocal: true, localTools: tools }, { locale })
  await choose("pageCreator", engine)
  const words = (locale === "en" ? en : fr).settings.aiScreen
  const action = words.recovery.install.replaceAll("{provider}", engine === "claude" ? "Claude Code" : "Codex")
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(words.unsavedBadge)
  fireEvent.click(screen.getByRole("button", { name: words.save }))
  await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent(words.saved))
  expect(mocks.error).not.toHaveBeenCalled()
  const saved = await mocks.saveLocal.mock.results[0]!.value
  mocks.isLocalToolRequest.mockResolvedValue(true)
  mocks.readDevAiSelection.mockReturnValue({ version: 3, engine, model: engine === "claude" ? "claude-sonnet-5-5" : "gpt-6.1-sol", effort: "high", tasks: { "page-creation": { engine }, "structured-outline-meta": { engine } } })
  mocks.peekLocalToolModels.mockReturnValue({ ...builtInLocalToolModels(), [engine]: { models: [], checks: { connection: { status: "not-installed", checkedAt: 1, everConnected: false } } } })
  const refusal = await startLocalPageJob({ kind: "write" } as never)
  expect(refusal).toMatchObject({ ok: false, refusal: "AI_ASSISTANT_SETUP_REQUIRED", recovery: { action: "install", provider: engine } })
  const Refusal = () => { const display = useCaughtError(); return <p data-testid="provider-only-run-refusal">{display(refusal, "failed")}</p> }
  render(<NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}><Refusal /></NextIntlClientProvider>)
  expect(screen.getByTestId("provider-only-run-refusal")).toHaveTextContent(action)
  expect(mocks.spawn).not.toHaveBeenCalled()
  cleanup()
  await mount({ isLocal: true, localTools: { ...tools, choices: saved } }, { locale })
  expect(provider("pageCreator")).toHaveTextContent(engine === "claude" ? "Claude Code" : "Codex")
  expect(model("pageCreator")).toBeDisabled()
  expect(model("pageCreator").querySelector("span")?.textContent).toBe("")
  const effort = screen.getByTestId("effort-pageCreator")
  expect(effort).toBeDisabled()
  expect(effort.querySelector("span")?.textContent).toBe("")
  expect(within(screen.getByTestId("assistant-reason-pageCreator")).getByRole("link", { name: action })).toBeInTheDocument()
})

// Review 9 P2: an unsaved draft to a Ready tool whose list is still loading
// keeps its line, because the Model field is disabled and must show why.
test.each(["en", "fr"] as const)("%s draft to a Ready tool whose models are loading: Unsaved, Model disabled, the line names one action", async (locale) => {
  const tools = localTools("plan", "plan")
  tools.tools = tools.tools.map((entry) => entry.tool === "codex" ? { ...entry, modelsReady: false } : entry)
  await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
  await choose("pageCreator", "codex")
  const words = (locale === "en" ? en : fr).settings.aiScreen
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(words.unsavedBadge)
  expect(model("pageCreator")).toBeDisabled()
  const line = screen.getByTestId("assistant-reason-pageCreator")
  expect(line).toBeVisible()
  expect([...within(line).queryAllByRole("link"), ...within(line).queryAllByRole("button")]).toHaveLength(1)
})

// Batch 3x (owner, 2026-11-26): choosing a provider fills THAT card's Model and
// Effort from the tool's live list: Writing and the Block creator the middle
// tier (Sonnet, Sol), Translation and Help the cheapest (Haiku, Luna), newest
// version, lowest effort. They are normal unsaved values; Save keeps them.
test.each(["en", "fr"] as const)("%s choosing a tool fills that card's Model and Effort with its tier's newest model at the lowest effort; Save keeps them", async (locale) => {
  await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("plan", "plan") }, { locale })
  const words = (locale === "en" ? en : fr).settings.aiScreen
  const picks = [["pageCreator", "codex", "GPT-6.1 Sol", "gpt-6.1-sol"], ["translation", "codex", "GPT-6 Luna", "gpt-6-luna"], ["help", "claude", "Haiku 5.5", "claude-haiku-5-5"], ["blockCreator", "claude", "Sonnet 5.5", "claude-sonnet-5-5"]] as const
  for (const [id, tool, name] of picks) {
    await choose(id, tool)
    await waitFor(() => expect(model(id)).toHaveTextContent(name))
    await waitFor(() => expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(words.checks.efforts.low))
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(words.unsavedBadge)
  }
  fireEvent.click(screen.getByRole("button", { name: words.save }))
  await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledOnce())
  expect(mocks.saveLocal.mock.calls[0]![0]).toEqual(Object.fromEntries(picks.map(([id, engine, , model]) => [id, { engine, model, effort: "low" }])))
  await waitFor(() => expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(words.assistantActive))
})

test.each(["en", "fr"] as const)("%s never Fable as a first model, and a tool that is not Ready fills nothing", async (locale) => {
  const tools = { ...localTools("plan", "not-installed"), claudePlan: "max" as const }
  await mount({ isLocal: true, localKeys: noKeys, localTools: tools }, { locale })
  await choose("pageCreator", "claude")
  await waitFor(() => expect(model("pageCreator")).toHaveTextContent("Sonnet 5.5"))
  expect(model("pageCreator")).not.toHaveTextContent(/Fable/)
  await choose("help", "codex")
  expect(model("help")).toBeDisabled()
  expect(model("help")).not.toHaveTextContent(/Luna|Sol/)
})

// Batch 3x item 3: assistants are independent. The owner's screenshot
// (2026-11-26 ~22:33Z) showed Translation on Codex with no model after
// Writing was set to Codex.
test.each(["en", "fr"] as const)("%s a provider change on one card never changes another card, before or after Save", async (locale) => {
  await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("plan", "plan") }, { locale })
  const others = ["translation", "help", "blockCreator"] as const
  const snapshot = () => others.map((id) => [provider(id).textContent, model(id).textContent, screen.queryByTestId(`effort-${id}`)?.textContent, screen.getByTestId(`assistant-status-${id}`).textContent])
  const before = snapshot()
  await choose("pageCreator", "codex")
  await waitFor(() => expect(model("pageCreator")).toHaveTextContent("GPT-6.1 Sol"))
  expect(snapshot()).toEqual(before)
  fireEvent.click(screen.getByRole("button", { name: (locale === "en" ? en : fr).settings.aiScreen.save }))
  await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledOnce())
  expect(Object.keys(mocks.saveLocal.mock.calls[0]![0])).toEqual(["pageCreator"])
  await waitFor(() => expect(snapshot()).toEqual(before))
})

// Batch 3x item 2: the badge is the assistant's state. A saved tool without a
// model (the owner's Translation card) is never Connected.
test.each(["en", "fr"] as const)("%s a tool saved without a model: the badge says No model chosen (warn), the line Choose a model", async (locale) => {
  await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("plan", "plan", { translation: { engine: "codex", model: "", effort: "" } }) }, { locale })
  const words = (locale === "en" ? en : fr).settings.aiScreen
  const badge = screen.getByTestId("assistant-status-translation")
  expect(badge).toHaveTextContent(new RegExp(`^${words.noModelBadge}$`))
  expect(badge).toHaveAttribute("data-tone", "warn")
  expect(screen.getByTestId("assistant-reason-translation")).toHaveTextContent(new RegExp(`^${words.recovery.chooseModelShort}$`))
})

// Review 10: a saved tool without a model is not a choice. Coming back to it
// fills the card like a tool it has not saved.
test.each(["en", "fr"] as const)("%s coming back to a saved tool that has no model fills its tier model", async (locale) => {
  await mount({ isLocal: true, localKeys: noKeys, localTools: localTools("plan", "plan", { translation: { engine: "codex", model: "", effort: "" } }) }, { locale })
  const words = (locale === "en" ? en : fr).settings.aiScreen
  await choose("translation", "claude")
  await choose("translation", "codex")
  await waitFor(() => expect(model("translation")).toHaveTextContent("GPT-6 Luna"))
  await waitFor(() => expect(screen.getByTestId("effort-translation")).toHaveTextContent(words.checks.efforts.low))
  fireEvent.click(screen.getByRole("button", { name: words.save }))
  await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ translation: { engine: "codex", model: "gpt-6-luna", effort: "low" } }))
})

// Review 11: use the accepted, revision-fenced menu after a check, never the
// previous menu. A pending default is UI state and must never reach the file.
test.each((['en', 'fr'] as const).flatMap(locale =>
  (['claude', 'codex'] as const).flatMap(tool =>
    (['action', 'observation'] as const).flatMap(refresh =>
      (['pageCreator', 'translation', 'help', 'blockCreator'] as const).map(id => ({ locale, tool, refresh, id }))))))
('review 11 $locale $tool $id waits for $refresh refresh before filling and saving', async ({ locale, tool, refresh, id }) => {
  const words = (locale === 'en' ? en : fr).settings.aiScreen
  let finish!: (value: unknown) => void
  if (refresh === "action") mocks.checkModels.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const data = localTools('plan', 'plan')
  if (refresh === 'observation') data.tools = data.tools.map(entry => entry.tool === tool ? { ...entry, running: true } : entry)
  const client = (tools: LocalToolsData) => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : fr}><SettingsAiScreen isLocal localTools={tools} localKeys={noKeys} siteFolder="/site" /></NextIntlClientProvider>
  const view = render(client(data))
  if (refresh === 'action') {
    openTab(tool === 'claude' ? 'claude-code' : 'codex')
    fireEvent.click(screen.getByTestId('check-models'))
    await waitFor(() => expect(mocks.checkModels).toHaveBeenCalledWith(tool))
    openTab('assistants')
  }
  await choose(id, tool)
  expect(model(id)).toBeDisabled()
  expect(model(id)).not.toHaveTextContent(/Sol|Luna|Sonnet|Haiku/)
  expect(document.getElementById(`assistant-model-pending-${id}`)).toHaveTextContent(words.checks.checking)
  const save = screen.getByRole('button', { name: words.save })
  expect(save).toBeDisabled()
  fireEvent.click(save)
  expect(mocks.saveLocal).not.toHaveBeenCalled()
  const nextModels = tool === 'claude'
    ? [{ model: 'claude-sonnet-6-0', name: 'Sonnet 6.0', efforts: ['low', 'medium'], effortsDeclared: true }, { model: 'claude-haiku-6-0', name: 'Haiku 6.0', efforts: ['low', 'high'], effortsDeclared: true }]
    : [{ model: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', efforts: ['low', 'medium'], effortsDeclared: true }, { model: 'gpt-6.1-luna', name: 'GPT-6.1 Luna', efforts: ['low', 'high'], effortsDeclared: true }]
  const menu = { ...data.menus[tool], models: nextModels }
  const snapshot = { revision: 1, observedAt: 10_000, status: 'plan' as const, modelsReady: true, running: false, menu }
  if (refresh === 'action') await act(async () => { finish({ outcome: 'found', models: nextModels, snapshot }) })
  else view.rerender(client({ ...data, tools: data.tools.map(entry => entry.tool === tool ? { ...entry, ...snapshot } : entry), menus: { ...data.menus, [tool]: menu } }))
  const expected = nextModels[id === 'pageCreator' || id === 'blockCreator' ? 0 : 1]!
  expect(model(id)).toBeEnabled()
  expect(model(id)).toHaveTextContent(expected.name)
  expect(screen.getByTestId(`effort-${id}`)).toHaveTextContent(words.checks.efforts.low)
  expect(save).toBeEnabled()
  fireEvent.click(save)
  await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ [id]: { engine: tool, model: expected.model, effort: 'low' } }))
  await waitFor(() => expect(save).toBeDisabled())
  mocks.saveLocal.mockClear()
  // Choosing another model explicitly consumes any fill intent; a subsequent
  // observation must not replace that choice.
  const picked = nextModels[expected === nextModels[0] ? 1 : 0]!
  await selectNamedModel(id, picked.name)
  const newer = { ...nextModels[0]!, model: 'future', name: tool === 'claude' ? 'Sonnet 7.0' : 'GPT-6.3 Sol' }
  view.rerender(client({ ...data, tools: data.tools.map(entry => entry.tool === tool ? { ...entry, revision: 2, observedAt: 20_000, running: false } : entry), menus: { ...data.menus, [tool]: { ...menu, models: [...nextModels, newer] } } }))
  expect(model(id)).toHaveTextContent(picked.name)
  fireEvent.click(save)
  await waitFor(() => expect(mocks.saveLocal).toHaveBeenCalledWith({ [id]: { engine: tool, model: picked.model, effort: 'low' } }))
  expect(mocks.save).not.toHaveBeenCalled()
  expect(mocks.saveCreator).not.toHaveBeenCalled()
})

test.each((['en', 'fr'] as const).flatMap(locale => (['pageCreator', 'blockCreator'] as const).map(id => ({ locale, id }))))
('review 11 $locale $id switching away cancels abandoned fills and preserves instructions', async ({ locale, id }) => {
  const words = (locale === 'en' ? en : fr).settings.aiScreen
  const data = localTools('plan', 'plan')
  data.tools = data.tools.map(entry => entry.tool === 'codex' ? { ...entry, running: true } : entry)
  // OpenAI is Ready, but its catalog is still refreshing.
  const status = statusFixture()
  status.connections = status.connections.map(entry => ({ ...entry, state: 'connected' }))
  status.catalogSync = Object.fromEntries(['anthropic', 'openai', 'openrouter'].map(provider => [provider, { status: provider === 'openai' ? 'running' : 'success', ready: true }])) as Status['catalogSync']
  mocks.status = status
  const client = () => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : fr}><SettingsAiScreen isLocal localTools={data} localKeys={{ anthropic: true, openai: true, openrouter: false }} siteFolder="/site" /></NextIntlClientProvider>
  render(client())
  fireEvent.change(screen.getByLabelText(words.instructions, { selector: `#prompt-${id}` }), { target: { value: 'Keep these instructions' } })
  await choose(id, 'openai')
  expect(screen.getByRole('button', { name: words.save })).toBeDisabled()
  await choose(id, 'claude')
  await waitFor(() => expect(model(id)).toHaveTextContent('Sonnet 5.5'))
  expect(screen.getByRole('button', { name: words.save })).toBeEnabled()
  await choose(id, 'codex')
  expect(model(id)).toBeDisabled()
  expect(screen.getByRole('button', { name: words.save })).toBeDisabled()
  await choose(id, 'anthropic')
  expect(model(id)).toBeEnabled()
  expect(screen.getByRole('button', { name: words.save })).toBeEnabled()
  expect(screen.getByLabelText(words.instructions, { selector: `#prompt-${id}` })).toHaveValue('Keep these instructions')
  fireEvent.click(screen.getByRole('button', { name: words.save }))
  const mutation = id === 'blockCreator' ? mocks.saveCreator : mocks.save
  await waitFor(() => expect(mutation).toHaveBeenCalledWith(expect.objectContaining({ instructions: 'Keep these instructions' })))
  expect(mocks.saveLocal).not.toHaveBeenCalled()
})

test.each((['en', 'fr'] as const).flatMap(locale => (['claude', 'codex'] as const).map(tool => ({ locale, tool }))))
('review 11 $locale $tool restores a nonempty saved choice during refresh', async ({ locale, tool }) => {
  const saved = { engine: tool, model: tool === 'claude' ? 'claude-sonnet-5-5' : 'gpt-6.1-sol', effort: 'high' }
  const data = localTools('plan', 'plan', { pageCreator: saved })
  data.tools = data.tools.map(entry => entry.tool === tool ? { ...entry, running: true } : entry)
  await mount({ isLocal: true, localTools: data, localKeys: noKeys }, { locale })
  const words = (locale === 'en' ? en : fr).settings.aiScreen
  await choose('pageCreator', tool === 'claude' ? 'codex' : 'claude')
  await choose('pageCreator', tool)
  await waitFor(() => expect(model('pageCreator')).toHaveTextContent(tool === 'claude' ? 'Sonnet 5.5' : 'GPT-6.1 Sol'))
  await waitFor(() => expect(screen.getByTestId('effort-pageCreator')).toHaveTextContent(words.checks.efforts.high))
  expect(screen.getByRole('button', { name: words.save })).toBeDisabled()
  expect(mocks.saveLocal).not.toHaveBeenCalled()
})


describe("silver walk: Block creator server readiness", () => {
  function connectedModels() {
    const builtIn = builtInLocalToolModels()
    const checks = {
      genuine: true, connection: { status: "plan" as const, checkedAt: 1234, everConnected: true },
      modelCheck: { result: "found" as const, attemptedAt: 2345, lastSuccessAt: 2345 },
    }
    return { claude: { ...builtIn.claude, checks }, codex: { ...builtIn.codex, checks } }
  }
  function chooseCreator(engine: "claude" | "codex", model = engine === "claude" ? "claude-sonnet-5-5" : "gpt-6.1-sol") {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.aiOutcome = "needs_setup"
    const choice = { engine, model, effort: "high" }
    mocks.readDevAiSelection.mockReturnValue({ version: 3, engine: "openrouter", tasks: { "vision-spec": choice, "renderer-jsx": choice } })
  }
  beforeEach(() => {
    mocks.readDevAiSelection.mockReturnValue(null)
    mocks.inspectLocalTools.mockResolvedValue({ claude: "plan", codex: "plan", claudeSignIn: { status: "plan", loggedIn: true, authMethod: "claude.ai", envKey: false } })
    mocks.loadLocalToolModels.mockResolvedValue(connectedModels())
  })
  afterEach(() => vi.restoreAllMocks())
  test.each(["claude", "codex"] as const)("the saved %s Block creator choice resolves ready without a key", async (engine) => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.aiOutcome = "needs_setup"
    const choice = { engine, model: engine === "claude" ? "claude-sonnet-5-5" : "gpt-6.1-sol", effort: "high" }
    mocks.readDevAiSelection.mockReturnValue({ version: 3, engine: "openrouter", tasks: { "vision-spec": choice, "renderer-jsx": choice } })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(true)
    expect(mocks.readDevAiSelection).toHaveBeenCalledOnce()
    expect(mocks.localProviderKeyPresenceNow).not.toHaveBeenCalled()
  })
  test.each([
    ["claude", { observed: { status: "signed-out", recheck: false } }],
    ["codex", { observed: { status: "not-installed", recheck: false } }],
    ["claude", { observed: { status: "plan", recheck: true } }],
    ["codex", { running: true }],
    ["codex", { listCurrent: false }],
    ["claude", { genuine: false }],
  ] as const)("a retained %s choice is not ready with revoked or unready facts %j", async (engine, changed) => {
    chooseCreator(engine)
    const observed = "observed" in changed ? changed.observed.status : "plan"
    const claudeSignIn = { status: engine === "claude" ? observed : "plan", loggedIn: observed !== "signed-out", authMethod: "claude.ai", envKey: false }
    const codex = engine === "codex" ? observed : "plan"
    mocks.inspectLocalTools.mockResolvedValue({ claude: claudeSignIn.status, codex, claudeSignIn })
    const models = connectedModels()
    mocks.loadLocalToolModels.mockResolvedValue({ ...models, [engine]: { ...models[engine], checks: { ...models[engine].checks, ...changed } } })
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.inspectLocalTools).toHaveBeenCalledOnce()
    expect(mocks.loadLocalToolModels).toHaveBeenCalledWith({ codex, claude: claudeSignIn }, { observe: true })
    expect(mocks.localProviderKeyPresenceNow).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
  test.each(["off-list", "effort", "plan"] as const)("a connected tool's retained choice must still be admitted (%s)", async (refusal) => {
    const engine = refusal === "plan" ? "claude" : "codex"
    chooseCreator(engine, refusal === "plan" ? "claude-fable-5-2" : undefined)
    const models = connectedModels()
    models[engine].models = refusal === "off-list" ? [] : models[engine].models.map(row => ({
      ...row, ...(refusal === "effort" ? { efforts: ["low" as const] } : row.model === "claude-fable-5-2" ? { unavailable: "needsMaxOrUltra" as const } : {}),
    }))
    mocks.loadLocalToolModels.mockResolvedValue(models)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.localProviderKeyPresenceNow).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
  test.each(["en", "fr"] as const)("%s: a signed-out Claude choice disables the Blocks Add block entry with Finish setup", async (locale) => {
    chooseCreator("claude")
    const models = connectedModels()
    mocks.inspectLocalTools.mockResolvedValue({ claude: "signed-out", codex: "plan", claudeSignIn: { status: "signed-out", loggedIn: false, envKey: false } })
    mocks.loadLocalToolModels.mockResolvedValue({ ...models, claude: { ...models.claude, checks: { ...models.claude.checks, observed: { status: "signed-out", recheck: false } } } })
    const ready = await ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()
    render(<NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}><AiAddBlockEntry ready={ready} /></NextIntlClientProvider>)
    const words = (locale === "fr" ? fr : en).blocks.catalog
    expect(ready).toBe(false)
    expect(screen.getByRole("button", { name: words.addBlock })).toBeDisabled()
    expect(screen.queryByRole("link", { name: words.addBlock })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: words.finishSetup })).toHaveAttribute("href", "/admin/settings/ai")
  })
  test.each(["anthropic", "openai", "openrouter"] as const)("the saved %s tuple requires its own local key", async (provider) => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.aiOutcome = "needs_setup"
    mocks.fetchAuthQuery.mockImplementation(async (reference: unknown) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/owner:getOwnerSession") return { authId: "owner-auth" }
      if (name === "cms/modules:effective") return { version: 1, modules: [{ id: "ai", outcome: "needs_setup" }] }
      if (name === "cms/aiSettings:status") return { connections: [{ provider, state: "connected" }] }
      return { provider, tuple: { mode: "catalog", provider, model: "selected-model" }, choices: { [provider]: [{ model: "selected-model", efforts: [] }] } }
    })
    mocks.localProviderKeyPresenceNow.mockReturnValue({ ...noKeys, [provider]: true })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(true)
    mocks.localProviderKeyPresenceNow.mockReturnValue(Object.fromEntries(Object.keys(noKeys).map((key) => [key, key !== provider])))
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.inspectLocalTools).not.toHaveBeenCalled()
    expect(mocks.loadLocalToolModels).not.toHaveBeenCalled()
  })
  test("AI off skips the AI-only query without any error log", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.aiOutcome = "off"
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.fetchAuthQuery.mock.calls.map(([ref]) => getFunctionName(ref))).toEqual(["cms/owner:getOwnerSession", "cms/modules:effective"])
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(mocks.localProviderKeyPresenceNow).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
  test("another device skips both AI settings and local files without logging a refusal", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(false)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.fetchAuthQuery.mock.calls.map(([ref]) => getFunctionName(ref))).not.toContain("cms/aiSettings:blockCreator")
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(mocks.localProviderKeyPresenceNow).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
  test("the owner denial and a module-disable race are quiet expected states", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.fetchAuthQuery.mockResolvedValueOnce(null)
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.fetchAuthQuery.mock.calls.map(([ref]) => getFunctionName(ref))).toEqual(["cms/owner:getOwnerSession"])
    mocks.fetchAuthQuery.mockImplementation(async (reference: unknown) => {
      if (getFunctionName(reference as never) === "cms/owner:getOwnerSession") return { authId: "owner-auth" }
      if (getFunctionName(reference as never) === "cms/modules:effective") return { version: 1, modules: [{ id: "ai", outcome: "on" }] }
      throw new ConvexError("CMS_MODULE_DISABLED")
    })
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(mocks.readDevAiSelection).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
  test("an unexpected failure logs its safe code once, without private error text", async () => {
    mocks.isLocalToolRequest.mockResolvedValue(true)
    mocks.fetchAuthQuery.mockRejectedValueOnce(Object.assign(new Error("private transport details"), { code: "ECONNRESET" }))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()).resolves.toBe(false)
    expect(log).toHaveBeenCalledExactlyOnceWith("[AI_BLOCK_CREATOR_READINESS_FAILED]", { code: "ECONNRESET" })
    expect(JSON.stringify(log.mock.calls)).not.toContain("private transport details")
  })
})

// Review r227: local key presence alone never certifies API admission.
test.each((["en", "fr"] as const).flatMap(locale => (["refused", "removed", "effort-drift", "effortless", "healthy"] as const).map(state => ({ locale, state }))))("r227 $locale API Block creator $state controls Add block", async ({ locale, state }) => {
  mocks.isLocalToolRequest.mockResolvedValue(true)
  const base = creatorFixture()
  const saved = { ...base, choices: { ...base.choices } }
  if (state === "effort-drift") saved.tuple = { mode: "catalog", provider: "anthropic", model: "saved/model", reasoning: { kind: "effort", effort: "high" } }
  if (state === "effortless") saved.tuple = { mode: "catalog", provider: "anthropic", model: "saved/model" }
  const tuple = saved.tuple!
  if (state === "effort-drift" || state === "effortless") saved.choices[tuple.provider] = [{ model: tuple.model, name: "Saved model", efforts: state === "effort-drift" ? ["low"] : [], providerDefault: state === "effort-drift" ? "low" : null }]
  if (state === "removed") saved.choices[tuple.provider] = []
  mocks.localProviderKeyPresenceNow.mockReturnValue({ ...noKeys, [tuple.provider]: true })
  mocks.readDevAiSelection.mockReturnValue(null)
  mocks.fetchAuthQuery.mockImplementation(async (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") return { authId: "owner-auth" }
    if (name === "cms/modules:effective") return { version: 1, modules: [{ id: "ai", outcome: "on" }] }
    if (name === "cms/aiSettings:blockCreator") return saved
    if (name === "cms/aiSettings:status") return { connections: [{ provider: tuple.provider, state: state === "refused" ? "refused" : "connected" }] }
    throw new Error(`unexpected query ${name}`)
  })
  const ready = await ADMIN_AI_SETTINGS_SERVER_BINDING!.resolveBlockCreatorReady()
  render(<NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}><AiAddBlockEntry ready={ready} /></NextIntlClientProvider>)
  const words = (locale === "fr" ? fr : en).blocks.catalog
  expect(ready).toBe(state === "healthy" || state === "effortless")
  if (state === "healthy" || state === "effortless") expect(screen.getByRole("link", { name: words.addBlock })).toHaveAttribute("href", "/admin/blocks/create")
  else {
    expect(screen.getByRole("button", { name: words.addBlock })).toBeDisabled()
    expect(screen.getByRole("link", { name: words.finishSetup })).toHaveAttribute("href", "/admin/settings/ai")
  }
})
