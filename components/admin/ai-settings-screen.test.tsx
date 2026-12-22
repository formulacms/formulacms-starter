import { createFormatter } from "next-intl"
import { adminDateTimeFormats } from "@/lib/i18n/time-preferences"
import { formatRetirementDate } from "@/lib/i18n/local-date-format"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { getFunctionName, type FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { beforeEach, expect, test, vi } from "vitest"
import { LOCAL_API_KEY_NAMES } from "@/lib/local-api-keys"
import { api } from "@/convex/_generated/api"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import AiSettingsPage from "@/app/(core)/admin/(authenticated)/settings/ai/page"
import { ADMIN_AI_SETTINGS_SERVER_BINDING } from "@/components/admin/contributions/ai-settings.server"
import { SettingsAiScreen, statusWord, type LocalToolStatus } from "./ai-settings-screen"

const mocks = vi.hoisted(() => ({
  gate: "on", status: undefined as unknown, creator: undefined as unknown, save: vi.fn(), saveCreator: vi.fn(), refreshLists: vi.fn(), validate: vi.fn(), checkLocal: vi.fn(), models: undefined as unknown, success: vi.fn(), refresh: vi.fn(), error: vi.fn(), info: vi.fn(), replace: vi.fn(), failStatus: false, failModels: false, failCreator: false, pendingStatus: false, pendingCreator: false,
  queries: [] as [string, unknown][],
  urlListeners: new Set<() => void>(),
}))
vi.mock("./admin-module-state-provider", () => ({ useModuleGate: () => ({ state: mocks.gate }) }))
// The page reads .env.local at each call; here the reader maps the stubbed
// environment (`setLocalKeys`) instead, so no test reads a real .env.local.
vi.mock("@/lib/local-api-keys-file", async () => {
  const { localProviderKeyPresence } = await import("@/lib/local-api-keys")
  return { localProviderKeyPresenceNow: () => localProviderKeyPresence(process.env) }
})
// `useSearchParams` follows `history.pushState`, as Next.js does (no server render).
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react")
  const subscribe = (listener: () => void) => { mocks.urlListeners.add(listener); return () => { mocks.urlListeners.delete(listener) } }
  return {
    useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }),
    notFound: () => { throw new Error("NEXT_NOT_FOUND") },
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search, () => "")),
  }
})
vi.mock("./contributions/ai-settings.actions", () => ({ checkLocalToolConnection: mocks.checkLocal }))
vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: (reference: Parameters<typeof getFunctionName>[0]) => {
    expect(getFunctionName(reference)).toBe("cms/aiConnections:validateProductionConnection")
    return mocks.validate
  },
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined
    const name = getFunctionName(reference)
    mocks.queries.push([name, args])
    if (name === "cms/aiSettings:blockCreator") {
      if (mocks.failCreator) throw new Error("Block creator unavailable")
      return args === "skip" || mocks.pendingCreator ? undefined : mocks.creator
    }
    if (name === "cms/aiSettings:providerModels") {
      const { provider } = args as { provider: Assistant["provider"] }
      if (mocks.failModels) throw new Error("Model list unavailable")
      if ((mocks.models as unknown) === "loading") return undefined
      return providerModelRows(provider)
    }
    expect(name).toBe("cms/aiSettings:status")
    if (mocks.failStatus) throw new Error("Status unavailable")
    return mocks.pendingStatus ? undefined : mocks.status
  },
  useMutation: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference)
    if (name === "cms/aiSettings:setBlockCreator") return mocks.saveCreator
    if (name === "cms/vendorModelCatalog:refreshModelCatalogs") return mocks.refreshLists
    expect(name).toBe("cms/aiSettings:setAssistant")
    return mocks.save
  },
}))
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, info: mocks.info, dismiss: vi.fn() } }))

const PAGE_CREATOR_OFFERS = {
  "en": "You write clear, friendly web pages. Use short sentences and plain words. Follow the brand voice. Never invent prices, dates, people, quotes or facts. If the brief does not give a fact (an address, a time, a price, a name), leave it out of the text rather than guess it; never write a placeholder or token for it.",
  "fr": "Vous écrivez des pages web claires et chaleureuses. Phrases courtes, mots simples. Suivez le ton de la marque. N’inventez jamais de prix, de dates, de personnes, de citations ni de faits. Si le brief ne donne pas un fait (une adresse, une heure, un prix, un nom), omettez-le du texte plutôt que de le deviner ; n’écrivez jamais de texte de remplacement ni de jeton à sa place."
} as const

type Status = NonNullable<FunctionReturnType<typeof api.cms.aiSettings.status>>
type Assistant = Status["assistants"][number]
type Choice = Assistant["choices"]["anthropic"][number]
/** Match providerModels: provider rows carry independent choices for each profile. */
function providerModelRows(provider: Assistant["provider"]): FunctionReturnType<typeof api.cms.aiSettings.providerModels> {
  const profiles = [
    ...((mocks.status as Status | undefined)?.assistants ?? []),
    { id: "blockCreator" as const, choices: (mocks.creator as Creator | undefined)?.choices },
  ]
  const rows = (mocks.models as Partial<Record<Assistant["provider"], Choice[]>> | undefined)?.[provider]
    ?? [...new Map(profiles.flatMap((item) => item.choices?.[provider] ?? []).map((row) => [row.model, row])).values()]
  // A row may bring its own `assistantChoices` (a live row no status list has).
  return rows.map((row) => ({
    ...row, isNew: false, selectable: (row as { selectable?: boolean }).selectable !== false, textAndImage: row.textAndImage !== false,
    assistantChoices: (row as { assistantChoices?: Record<string, Choice> }).assistantChoices ?? Object.fromEntries(profiles.flatMap((item) => {
      const choice = item.choices?.[provider].find((candidate) => candidate.model === row.model)
      return choice ? [[item.id, choice]] : []
    })),
  }))
}
function fixture(): Status {
  const anthropic = { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "high" } } as const
  const openai = { mode: "catalog", provider: "openai", model: "gpt-6.1-terra", reasoning: { kind: "effort", effort: "low" } } as const
  const openrouter = { mode: "catalog", provider: "openrouter", model: "new/provider-default", reasoning: { kind: "effort", effort: "medium" } } as const
  return {
    connections: [
      { provider: "anthropic", state: "connected", envVar: "ANTHROPIC_API_KEY" },
      { provider: "openrouter", state: "connected", envVar: "OPENROUTER_API_KEY" },
      { provider: "openai", state: "connected", envVar: "OPENAI_API_KEY" },
    ],
    card: { state: "active" },
    catalogSync: {
      anthropic: { status: "success", lastSuccessAt: 1, keyRefused: false },
      openrouter: { status: "success", lastSuccessAt: 1, keyRefused: false },
      openai: { status: "success", lastSuccessAt: 1, keyRefused: false },
    },
    assistants: (["pageCreator", "translation", "help"] as const).map((id) => ({
      id, saved: true, available: true, provider: "anthropic", ready: true, effective: anthropic, tuple: anthropic,
      defaults: { anthropic, openrouter: id === "translation" ? { ...openrouter, reasoning: { kind: "effort", effort: "high" } } : openrouter, openai },
      choices: {
        anthropic: [
          { model: anthropic.model, name: "Sonnet", efforts: ["low", "medium", "high"], providerDefault: "high" },
          { model: "new/medium", name: "Medium only", efforts: ["medium"], providerDefault: "medium" },
          { model: "new/low", name: "Low only", efforts: ["low"], providerDefault: "low" },
          { model: "new/no-effort", name: "Effortless", efforts: [], providerDefault: null },
        ],
        openrouter: [{ model: openrouter.model, name: "Provider default", efforts: ["high", "medium", "low"], providerDefault: "medium" }],
        openai: [{ model: openai.model, name: "Terra", efforts: ["low", "high"], providerDefault: "low" }],
      },
    })),
  }
}
type Creator = FunctionReturnType<typeof api.cms.aiSettings.blockCreator>
function creatorFixture(): Creator {
  const anthropic = { mode: "catalog", provider: "anthropic", model: "claude-opus-5-5", reasoning: { kind: "effort", effort: "high" } } as const
  const openrouter = { mode: "catalog", provider: "openrouter", model: "creator/default", reasoning: { kind: "effort", effort: "medium" } } as const
  const openai = { mode: "catalog", provider: "openai", model: "gpt-6.1-sol", reasoning: { kind: "effort", effort: "high" } } as const
  return {
    saved: true,
    tuple: anthropic,
    choices: {
      anthropic: [
        { model: anthropic.model, name: "Claude Opus 5.5", efforts: ["low", "medium", "high"], providerDefault: "high" },
        { model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", efforts: ["low", "medium", "high"], providerDefault: "high" },
      ],
      openrouter: [{ model: openrouter.model, name: "Creator default", efforts: ["medium"], providerDefault: "medium" }],
      openai: [{ model: openai.model, name: "Sol", efforts: ["high"], providerDefault: "high" }],
    },
    defaults: { anthropic, openrouter, openai },
    catalog: [],
    newerModels: [],
  }
}
function setLocalKeys(present: Partial<Record<keyof typeof LOCAL_API_KEY_NAMES, boolean>>) {
  for (const [provider, names] of Object.entries(LOCAL_API_KEY_NAMES) as [keyof typeof LOCAL_API_KEY_NAMES, readonly string[]][]) {
    for (const name of names) vi.stubEnv(name, "")
    if (present[provider]) vi.stubEnv(names[0], "test-key")
  }
}
function status() { return mocks.status as Status }
function assistant(id: Assistant["id"] = "pageCreator") { return status().assistants.find((a) => a.id === id)! }
/** Renders the page; `local: false` renders the production body. */
async function mount(locale: "en" | "fr" = "en", { local = true } = {}) {
  const page = local ? await AiSettingsPage() : await ADMIN_AI_SETTINGS_SERVER_BINDING!.renderSettingsPage({ isLocal: false })
  return render(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}>{page}</NextIntlClientProvider>)
}
/** Opens a tab from the AI rail, in the browser only. */
function openTab(tab: string) {
  fireEvent.click(screen.getByTestId(`rail-${tab}`))
}
function writing() { return within(screen.getByTestId("assistant-pageCreator")) }
function effort(id = "pageCreator") { return screen.getByTestId(`effort-${id}`) }
/** Opens a card's provider menu and returns it. */
async function providerMenu(id = "pageCreator") {
  fireEvent.click(screen.getByTestId(`provider-${id}`))
  return within(await screen.findByTestId(`provider-menu-${id}`))
}
async function chooseProvider(provider: string, id = "pageCreator") {
  fireEvent.click((await providerMenu(id)).getByTestId(`option-${provider}`))
  await waitFor(() => expect(screen.queryByTestId(`provider-menu-${id}`)).not.toBeInTheDocument())
}
async function chooseModel(name: string) {
  fireEvent.click(writing().getByRole("button", { name: /^Page creator Model(: |$)/ }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name }))
  await waitFor(() => expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toHaveTextContent(name))
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.models = undefined
  mocks.validate.mockResolvedValue({ state: "authenticated", method: "api-key" })
  window.history.replaceState(null, "", "/admin/settings/ai")
  const push = History.prototype.pushState
  vi.spyOn(window.history, "pushState").mockImplementation(function (this: History, ...args: Parameters<History["pushState"]>) {
    push.apply(window.history, args)
    mocks.urlListeners.forEach((listener) => listener())
  })
  vi.unstubAllEnvs()
  setLocalKeys({ anthropic: true })
  mocks.gate = "on"
  mocks.failStatus = false
  mocks.failModels = false
  mocks.failCreator = false
  mocks.pendingStatus = false
  mocks.pendingCreator = false
  mocks.status = fixture()
  mocks.creator = creatorFixture()
  mocks.queries = []
  mocks.save.mockResolvedValue(null)
  mocks.saveCreator.mockResolvedValue(null)
  mocks.refreshLists.mockResolvedValue(null)
})

test.each(["en", "fr"] as const)("Q screen %s shows effective settings, the rail and the Assistants tab", async (locale) => {
  await mount(locale, { local: false })
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(locale === "en" ? "AI" : "IA")
  expect(screen.queryByTestId("ai-page-status")).not.toBeInTheDocument()
  expect(document.getElementById("ai-description")).toHaveClass("sr-only")
  expect(screen.getByTestId("assistants")).toBeInTheDocument()
  expect([...screen.getByTestId("ai-rail").querySelectorAll("a")].map((a) => a.textContent))
    .toEqual(locale === "en" ? ["Assistants", "Anthropic APIConnected", "OpenAI APIConnected", "OpenRouter APIConnected"] : ["Assistants", "API AnthropicConnecté", "API OpenAIConnecté", "API OpenRouterConnecté"])
  expect(screen.getByTestId("rail-assistants")).toHaveAttribute("aria-current", "page")
  // No Block creator or subscription off localhost, and no billing words.
  expect(screen.queryByTestId("assistant-blockCreator")).not.toBeInTheDocument()
  expect(screen.queryByTestId("group-subscriptions")).not.toBeInTheDocument()
  expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
  expect(effort()).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.efforts.high)
  expect(screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" })).toBeDisabled()
})

test("choosing a provider stays empty until the owner chooses a model; Save sends that tuple", async () => {
  await mount()
  await chooseProvider("openrouter")
  expect(screen.getByTestId("provider-pageCreator")).toHaveTextContent("OpenRouter API")
  // An empty field's name is the field alone; its reason is the description.
  expect(writing().getByRole("button", { name: "Page creator Model" })).toHaveTextContent("")
  expect(effort()).toBeDisabled()
  await chooseModel("Provider default")
  expect(effort()).toHaveTextContent("Medium")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: assistant().defaults.openrouter }))
  expect(mocks.save).toHaveBeenCalledTimes(1)
  expect(mocks.saveCreator).not.toHaveBeenCalled()
  // "Saved" beside Save, never a toast over a card's badge or a link (owner run, 2026-11-26).
  await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent("Saved"))
  expect(mocks.success).not.toHaveBeenCalled()
})

test.each([
  {
    locale: "en" as const,
    writingSummary: "Creates a draft page from a short brief. You review it before it is saved.",
    translationSummary: "Translates a whole page into a language that is still empty. You review it before saving.",
  },
  {
    locale: "fr" as const,
    writingSummary: "Crée un brouillon de page à partir d’un court brief. Vous le relisez avant de l’enregistrer.",
    translationSummary: "Traduit une page entière dans une langue encore vide. Vous la relisez avant d’enregistrer.",
  },
])("AI Settings describes only whole-page writing and translation in $locale", async ({ locale, writingSummary, translationSummary }) => {
  await mount(locale)

  expect(screen.getByTestId("assistant-pageCreator")).toHaveAccessibleDescription(writingSummary)
  expect(screen.getByTestId("assistant-pageCreator")).toHaveAccessibleName(locale === "fr" ? "Créateur de pages" : "Page creator")
  expect(screen.queryByTestId("assistant-writing")).not.toBeInTheDocument()
  expect(screen.getByTestId("assistant-translation")).toHaveAccessibleDescription(translationSummary)
  expect(screen.getByTestId("assistant-pageCreator")).toHaveAttribute("aria-describedby", "assistant-summary-pageCreator")
  expect(document.getElementById("assistant-presets")).toBeNull()
})

test("a removed saved model keeps its model and effort without selecting a replacement", async () => {
  assistant().effectiveName = "Saved removed model"
  assistant().effective = { mode: "catalog", provider: "openrouter", model: "saved/removed", reasoning: { kind: "effort", effort: "high" } }
  await mount()
  expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toHaveTextContent("Saved removed model")
  expect(effort()).toHaveTextContent("High")
  expect(effort()).toBeDisabled()
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  expect(mocks.save).not.toHaveBeenCalled()
})

test.each((["en", "fr"] as const).flatMap(locale =>
  (["pageCreator", "translation", "help", "blockCreator"] as const).flatMap(id =>
    (["effort-drift", "effortless"] as const).map(state => ({ locale, id, state }))
  )
))("r227 $locale $id badge admits the whole saved API tuple ($state)", async ({ locale, id, state }) => {
  const saved = id === "blockCreator" ? mocks.creator as Creator : assistant(id)
  const tuple = { mode: "catalog", provider: "anthropic", model: "saved/model",
    ...(state === "effort-drift" ? { reasoning: { kind: "effort", effort: "high" } as const } : {}),
  } as const
  saved.tuple = tuple
  if ("effective" in saved) saved.effective = tuple
  saved.choices.anthropic = [{ model: tuple.model, name: "Saved model",
    efforts: state === "effort-drift" ? ["low"] : [], providerDefault: state === "effort-drift" ? "low" : null }]
  setLocalKeys({ anthropic: true })
  await mount(locale)
  const words = (locale === "en" ? en : fr).settings.aiScreen
  const badge = screen.getByTestId(`assistant-status-${id}`)
  if (state === "effortless") expect(badge).toHaveTextContent(words.assistantActive)
  else {
    expect(badge).not.toHaveTextContent(words.assistantActive)
    expect(badge).toHaveTextContent(words.modelUnavailableBadge)
  }
})

test.each(["pageCreator", "translation", "help"] as const)("saved %s choice survives refused, removed, unloaded, missing and restored model lists", async (id) => {
  const tuple = { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview", reasoning: { kind: "effort", effort: "medium" } } as const
  const saved = assistant(id)
  saved.effective = tuple
  saved.tuple = tuple
  const choice = { model: tuple.model, name: "Gemini 3 Flash Preview", efforts: ["low", "medium", "high"] as Assistant["choices"]["openrouter"][number]["efforts"], providerDefault: "medium" as const }
  saved.choices.openrouter = [choice]
  saved.effectiveName = choice.name
  const page = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}><SettingsAiScreen isLocal={false} siteFolder="test-site" /></NextIntlClientProvider>
  const view = render(page())
  // Instructions are the only edit. A catalog transition must not freeze or
  // submit an app-selected default along with them.
  fireEvent.change(within(screen.getByTestId(`assistant-${id}`)).getByRole("textbox"), { target: { value: "Keep this route" } })
  for (const state of ["refused", "missing", "unloaded", "absent", "restored"] as const) {
    status().connections.find((c) => c.provider === "openrouter")!.state = state === "refused" ? "refused" : state === "missing" ? "missing" : "connected"
    saved.choices.openrouter = state === "restored" ? [choice] : state === "absent" ? [{ model: "google/gemini-2.5-flash-lite", name: "Flash Lite", efforts: [], providerDefault: null }] : []
    view.rerender(page())
    const card = within(screen.getByTestId(`assistant-${id}`))
    expect(screen.getByTestId(`provider-${id}`)).toHaveTextContent("OpenRouter API")
    expect(card.getByRole("button", { name: /Model:/ })).toHaveTextContent(choice.name)
    expect(effort(id)).toHaveTextContent("Medium")
    // The badge is the state: the provider's problem first, then a model the list lost (review 9); the line is the action.
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(state === "refused" ? "Key refused" : state === "missing" ? "Not set up" : state === "restored" ? "Active" : "Model unavailable")
    if (state === "unloaded" || state === "absent") expect(screen.getByTestId(`assistant-reason-${id}`)).toHaveTextContent("Choose a model")
    expect(mocks.save).not.toHaveBeenCalled()
  }
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ id, instructions: "Keep this route" }))
})

test("legacy off-list selection stays empty until choosing an explicit tuple", async () => {
  assistant().effective = { mode: "legacy", provider: "openrouter", model: "legacy/first" }
  await mount()
  expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toHaveTextContent("Choose a model")
  await chooseModel("Provider default")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: assistant().defaults.openrouter }))
})

test("search filters names and IDs, reports no match, and has no price/default row", async () => {
  await mount()
  fireEvent.click(writing().getByRole("button", { name: /^Page creator Model(: |$)/ }))
  const search = await screen.findByRole("textbox", { name: "Search 4 models…" })
  expect(search).toHaveFocus()
  fireEvent.change(search, { target: { value: "NO-EFFORT" } })
  expect(screen.getByRole("menuitemradio", { name: "Effortless" })).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Sonnet" })).not.toBeInTheDocument()
  fireEvent.change(search, { target: { value: "not-a-model" } })
  expect(screen.getByText('No models match “not-a-model”')).toBeInTheDocument()
  expect(screen.queryByText(/USD|\/ 1M|Default →/)).not.toBeInTheDocument()
})

test("model effort retains a supported value, else medium, else providerDefault; effortless saves no reasoning", async () => {
  await mount()
  await chooseModel("Sonnet")
  expect(effort()).toHaveTextContent("High")
  await chooseModel("Medium only")
  expect(effort()).toHaveTextContent("Medium")
  await chooseModel("Low only")
  expect(effort()).toHaveTextContent("Low")
  await chooseModel("Effortless")
  expect(screen.queryByTestId("effort-pageCreator")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: { mode: "catalog", provider: "anthropic", model: "new/no-effort" } }))
})

test("Translation offers model effort and unavailable Translation is hidden", async () => {
  const mounted = await mount()
  expect(effort("translation")).toBeEnabled()
  expect(effort("translation")).toHaveTextContent("High")
  assistant("translation").available = false
  mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await AiSettingsPage()}</NextIntlClientProvider>)
  expect(screen.queryByTestId("assistant-translation")).not.toBeInTheDocument()
})

test.each(["en", "fr"] as const)("provider tabs in %s restore status, exact setup commands, models and Used by", async (locale) => {
  status().connections[0].state = "refused"
  status().connections[0].observedAt = Date.now()
  status().connections[1].state = "unreachable"
  status().connections[1].observedAt = Date.now()
  status().connections[2].state = "missing"
  await mount(locale, { local: false })
  openTab("anthropic-api")
  expect(screen.getByTestId("rail-anthropic-api")).toHaveAttribute("aria-current", "page")
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "invalidKey")
  expect(screen.getByTestId("provider-error")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.failure.key.replace("{provider}", "Anthropic"))
  expect(screen.queryByTestId("steps-deployment-code")).not.toBeInTheDocument()
  expect(screen.getByTestId("provider-error").querySelector("a")).toHaveAttribute("href", "https://platform.claude.com/settings/keys")
  expect(screen.getByTestId("provider-models").querySelector("fieldset")).toBeDisabled()
  expect(screen.getByTestId("used-by")).toHaveTextContent(locale === "en" ? "Page creator" : "Créateur de pages")
  expect(screen.queryByTestId("key-local")).not.toBeInTheDocument()
  openTab("openai-api")
  expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Not set up" : "Non configuré")
  expect(screen.getByTestId("steps-deployment-code")).toHaveTextContent("npx convex env set OPENAI_API_KEY")
  openTab("openrouter-api")
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "other")
  expect(screen.getByTestId("provider-error")).toBeInTheDocument()
  expect(screen.getByTestId("provider-models").querySelector("fieldset")).toBeDisabled()
})

test.each(["en", "fr"] as const)("a missing local Block creator key in %s names the actual file and reload step", async (locale) => {
  setLocalKeys({})
  await mount(locale)
  openTab("anthropic-api")
  expect(screen.getByTestId("steps-local")).toHaveTextContent(".env.local")
  expect(screen.getByTestId("steps-local")).toHaveTextContent(locale === "en" ? "reload this page" : "rechargez cette page")
  expect(screen.getByTestId("steps-local-code")).toHaveTextContent("FORMULACMS_DEV_ANTHROPIC_API_KEY=sk-ant-...")
  expect(screen.queryByTestId("setup-anthropic")).not.toBeInTheDocument()
  openTab("assistants")
  const creatorSteps = screen.getByTestId("steps-creator-local")
  expect(creatorSteps).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.blockCreatorKeyInProject)
  expect(creatorSteps.textContent?.match(locale === "en" ? /reload this page/gi : /rechargez cette page/gi)).toHaveLength(1)
})

test("failed connections disable their assistants while Provider remains available", async () => {
  status().connections[0].state = "refused"
  status().connections[1].state = "unreachable"
  assistant("help").effective = assistant("help").defaults.openrouter!
  await mount()
  expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toBeDisabled()
  expect(effort()).toBeDisabled()
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(en.settings.aiScreen.words.invalidKey)
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-tone", "warn")
  expect(screen.getByTestId("assistant-status-help")).toHaveTextContent(en.settings.aiScreen.words.other)
  expect(within(screen.getByTestId("assistant-help")).getByRole("button", { name: /^Help assistant Model:/ })).toBeDisabled()
  expect(screen.getByTestId("provider-pageCreator")).toBeEnabled()
  // The selected provider exposes one exact recovery action below its field.
  fireEvent.click(within(screen.getByTestId("assistant-reason-pageCreator")).getByRole("link"))
  expect(window.location.search).toBe("?tab=anthropic-api")
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "invalidKey")
})

test("the provider menu groups API keys and shows a word only for a problem", async () => {
  status().connections[2].state = "refused"
  status().connections[1].state = "missing"
  await mount()
  const menu = await providerMenu()
  const group = menu.getByRole("group", { name: "API keys" })
  expect(within(group).getAllByRole("menuitemradio").map((option) => option.textContent))
    .toEqual(["Anthropic API", "OpenAI API · Key refused", "OpenRouter API · Not set up"])
  expect(screen.getByTestId("provider-pageCreator")).toHaveTextContent(/^Anthropic API$/)
})

test.each(["en", "fr"] as const)("a saved model the list no longer offers keeps its warning in %s, unless the key has a problem", async (locale) => {
  assistant("pageCreator").effective = { ...assistant("pageCreator").effective, model: "gone/model" }
  status().connections[1].state = "refused"
  assistant("help").effective = { ...assistant("help").defaults.openrouter!, model: "gone/model" }
  await mount(locale)
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  // Review 9 P2: the badge carries the model's state (warn); the line keeps only the one action.
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(new RegExp(`^${messages.modelUnavailableBadge}$`))
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-tone", "warn")
  expect(screen.getByTestId("assistant-reason-pageCreator")).toHaveTextContent(new RegExp(`^${messages.recovery.chooseModelShort}$`))
  // This page is Settings › AI › Assistants: the action names no page and focuses the card's Model field.
  const reason = within(screen.getByTestId("assistant-reason-pageCreator"))
  expect(reason.queryByRole("link")).not.toBeInTheDocument()
  expect(screen.getByTestId("assistant-reason-pageCreator")).not.toHaveTextContent(messages.recovery.chooseModel)
  const action = reason.getByRole("button", { name: messages.recovery.chooseModelShort })
  const model = writing().getByRole("button", { name: new RegExp(`${messages.model}:`) })
  expect(model).toBeEnabled()
  fireEvent.click(action)
  expect(model).toHaveFocus()
  // A provider with a problem keeps its own word first.
  expect(screen.getByTestId("assistant-status-help")).toHaveTextContent(messages.words.invalidKey)
  expect(screen.getByTestId("assistant-status-translation")).toHaveTextContent(messages.assistantActive)
})

test.each(["en", "fr"] as const)("no provider set up in %s: each disabled card links directly to its setup", async (locale) => {
  status().connections.forEach((connection) => { connection.state = "missing" })
  setLocalKeys({})
  await mount(locale)
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
  expect(screen.getAllByTestId(/^assistant-status-/)).toHaveLength(4)
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(messages.words.notSetUp)
  expect(screen.getByTestId("assistant-reason-pageCreator")).not.toHaveTextContent(messages.words.notSetUp)
  expect(writing().getByRole("button", { name: new RegExp(`${messages.model}:`) })).toBeDisabled()
  expect(effort()).toBeDisabled()
  expect(within(screen.getByTestId("assistant-blockCreator")).getByRole("button", { name: new RegExp(`${messages.model}:`) })).toBeDisabled()
  fireEvent.click(within(screen.getByTestId("assistant-reason-pageCreator")).getByRole("link"))
  expect(screen.getByTestId("provider-status")).toHaveTextContent(messages.words.notSetUp)
})

test.each(["en", "fr"] as const)("only a Block creator file key in %s: a local file key never certifies the server connection", async (locale) => {
  status().connections.forEach((connection) => { connection.state = "missing" })
  setLocalKeys({ anthropic: true })
  await mount(locale)
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
  for (const id of ["pageCreator", "translation", "help"]) {
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(messages.words.notSetUp)
    expect(within(screen.getByTestId(`assistant-reason-${id}`)).getByRole("link")).toHaveTextContent(messages.names["anthropic-api"])
  }
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent(messages.words.notSetUp)
})

test("live site with no key: Provider stays available while Model is disabled", async () => {
  status().connections.forEach((connection) => { connection.state = "missing" })
  await mount("en", { local: false })
  expect(screen.getByTestId("provider-pageCreator")).toBeEnabled()
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent("Not set up")
  expect(within(screen.getByTestId("assistant-reason-pageCreator")).getByRole("link")).toHaveAttribute("href", "?tab=anthropic-api")
})

test("Reset fills current mother instructions and saves only on Save", async () => {
  assistant().instructions = "Custom directions"
  await mount()
  expect(writing().getByLabelText("Instructions")).toHaveValue("Custom directions")
  fireEvent.click(writing().getByRole("button", { name: "Reset to default" }))
  expect(writing().getByRole("textbox")).toHaveValue(PAGE_CREATOR_OFFERS.en)
  expect(writing().queryByRole("button", { name: "Reset to default" })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", instructions: PAGE_CREATOR_OFFERS.en }))
})

// B162 review 1, P3 and the guard over the AI readers: a read that fails
// after a success keeps the screen and the owner's unsaved instructions, and
// shows the local error with Try again.
test.each(["failStatus", "failModels", "failCreator"] as const)("B162 %s after a success keeps the unsaved instructions and offers Try again", async (flag) => {
  await mount()
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Unsaved instructions" } })
  expect(screen.queryByText(en.inventory.adminError.partFailed)).not.toBeInTheDocument()
  mocks[flag] = true
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Unsaved instructions, still typing" } })
  expect(writing().getByRole("textbox")).toHaveValue("Unsaved instructions, still typing")
  expect(screen.getByText(en.inventory.adminError.partFailed).closest("[role=alert]")).not.toBeNull()
  expect(screen.getByText(en.inventory.adminError.changesSafe)).toBeInTheDocument()
  expect(screen.getByRole("button", { name: en.inventory.adminError.retry })).toBeInTheDocument()
})

// B162 fix round 2 (F2): a status read that fails at first load keeps the
// screen's heading and subtitle, as Settings › General does.
test.each(["en", "fr"] as const)("B162 %s: a failed first status read keeps the AI heading above the local error", async (locale) => {
  const messages = locale === "en" ? en : fr
  mocks.failStatus = true
  await mount(locale)
  expect(screen.getByRole("heading", { level: 1, name: messages.settings.aiScreen.title })).toBeInTheDocument()
  expect(screen.getByText(messages.settings.aiScreen.description)).toBeInTheDocument()
  expect(screen.getByText(messages.inventory.adminError.partFailed).closest("[role=alert]")).not.toBeNull()
  expect(screen.getByRole("button", { name: messages.inventory.adminError.retry })).toBeInTheDocument()
})

// B162 fix round 2 (F9): the whole error layout leaves while the status read
// runs again; focus stays in the page and lands on the recovered screen.
test("B162 Try again on a failed first status read keeps focus out of <body>", async () => {
  mocks.failStatus = true
  await mount()
  const retry = screen.getByRole("button", { name: en.inventory.adminError.retry })
  retry.focus()
  mocks.failStatus = false
  await act(async () => {
    fireEvent.click(retry)
  })
  const heading = await screen.findByRole("heading", { level: 1, name: en.settings.aiScreen.title })
  expect(screen.queryByText(en.inventory.adminError.partFailed)).not.toBeInTheDocument()
  expect(document.activeElement).not.toBe(document.body)
  expect(document.activeElement).toContainElement(heading)
})

// B162 fix round 3 (F10, WCAG 2.2 SC 2.4.3): Try again from the keyboard on a
// status read that never succeeded. While the read runs again (one render
// with "skip", then pending) the heading and the error frame stay; when it
// fails again, the same Try again keeps focus (round 5), so the next Enter works.
test.each(["en", "fr"] as const)("B162 %s: a failed Try again from the keyboard keeps the same Try again focused and the heading", async (locale) => {
  const messages = locale === "en" ? en : fr
  const heading = () => screen.getByRole("heading", { level: 1, name: messages.settings.aiScreen.title })
  const retry = () => screen.getByRole("button", { name: messages.inventory.adminError.retry })
  mocks.failStatus = true
  await mount(locale)
  const button = retry()
  button.focus()
  expect(document.activeElement).toBe(button)
  mocks.failStatus = false
  mocks.pendingStatus = true
  // A keyboard press on a button: keydown, then the click it activates.
  await act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: "Enter" })
    fireEvent.click(document.activeElement!)
  })
  expect(heading()).toBeInTheDocument()
  expect(retry()).toBe(button)
  expect(document.activeElement).toBe(button)
  // The read fails again; the Convex client renders the screen again.
  mocks.pendingStatus = false
  mocks.failStatus = true
  await act(async () => {
    window.history.pushState(null, "", "/admin/settings/ai?read=again")
  })
  expect(heading()).toBeInTheDocument()
  expect(retry()).toBe(button)
  expect(document.activeElement).toBe(button)
})

// The same, when the read fails again at once (as on a live deployment, in
// the same task as the press), for the status and the Block creator reads.
test.each(["failStatus", "failCreator"] as const)("B162 %s: a Try again from the keyboard that fails again at once keeps the same Try again focused", async (flag) => {
  const retry = () => screen.getByRole("button", { name: en.inventory.adminError.retry })
  mocks[flag] = true
  await mount()
  const button = retry()
  button.focus()
  expect(document.activeElement).toBe(button)
  fireEvent.keyDown(document.activeElement!, { key: "Enter" })
  fireEvent.click(document.activeElement!)
  await act(async () => {})
  expect(screen.getByRole("heading", { level: 1, name: en.settings.aiScreen.title })).toBeInTheDocument()
  expect(retry()).toBe(button)
  expect(document.activeElement).toBe(button)
})

// The same class for a Block creator read that failed at first load: while
// Try again runs, the screen and its cards stay.
test("B162 a Block creator Try again keeps the screen and the same focused Try again while it runs", async () => {
  const retry = () => screen.getByRole("button", { name: en.inventory.adminError.retry })
  mocks.failCreator = true
  await mount()
  const button = retry()
  button.focus()
  mocks.failCreator = false
  mocks.pendingCreator = true
  await act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: "Enter" })
    fireEvent.click(document.activeElement!)
  })
  expect(screen.getByRole("heading", { level: 1, name: en.settings.aiScreen.title })).toBeInTheDocument()
  expect(writing().getByRole("textbox")).toBeInTheDocument()
  expect(retry()).toBe(button)
  mocks.pendingCreator = false
  mocks.failCreator = true
  await act(async () => {
    window.history.pushState(null, "", "/admin/settings/ai?read=again")
  })
  expect(retry()).toBe(button)
  expect(document.activeElement).toBe(button)
})

// B162: a Block creator or model list read that fails at first load shows
// the screen with the local error; Save never writes a Block creator choice
// it could not read.
test.each(["failModels", "failCreator"] as const)("B162 %s at first load shows the screen and the local error; Save writes no Block creator", async (flag) => {
  mocks[flag] = true
  await mount()
  expect(writing().getByRole("textbox")).toBeInTheDocument()
  expect(screen.getByText(en.inventory.adminError.partFailed).closest("[role=alert]")).not.toBeNull()
  expect(screen.getByRole("button", { name: en.inventory.adminError.retry })).toBeInTheDocument()
  if (flag === "failCreator") expect(screen.queryByTestId("assistant-blockCreator")).not.toBeInTheDocument()
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Unsaved instructions" } })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  expect(mocks.saveCreator).not.toHaveBeenCalled()
})

test("save refusal names the exact Save action and preserves edits", async () => {
  mocks.save.mockRejectedValueOnce(new Error("INVALID_AI_ASSISTANT_SELECTION"))
  await mount()
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Unsaved instructions" } })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(en.settings.aiScreen.saveFailed))
  expect(writing().getByRole("textbox")).toHaveValue("Unsaved instructions")
  expect(mocks.success).not.toHaveBeenCalled()
})

test.each(["en", "fr"] as const)("AI off in %s: only the off line with its Modules link, and no AI read", async (locale) => {
  const mounted = await mount(locale)
  expect(screen.getByTestId("assistants")).toBeInTheDocument()
  mocks.gate = "off"
  mocks.queries = []
  mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}>{await AiSettingsPage()}</NextIntlClientProvider>)
  expect(screen.getByTestId("ai-off")).toHaveTextContent(locale === "en" ? "AI is off. Turn it on in Modules." : "L’IA est désactivée. Activez-la dans Modules.")
  expect(screen.getByRole("link", { name: "Modules" })).toHaveAttribute("href", "/admin/settings/modules")
  expect(screen.queryByTestId("assistants")).not.toBeInTheDocument()
  expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  expect(mocks.queries).toEqual([])
  expect(mocks.replace).not.toHaveBeenCalled()
})

test("needs_setup renders the screen; gate loading and error hide it", async () => {
  mocks.gate = "needs_setup"
  const mounted = await mount()
  expect(screen.getByTestId("assistants")).toBeInTheDocument()
  mocks.gate = "loading"
  mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await AiSettingsPage()}</NextIntlClientProvider>)
  expect(screen.queryByTestId("assistants")).not.toBeInTheDocument()
  mocks.gate = "error"
  const report = vi.spyOn(console, "error").mockImplementation(() => {})
  mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await AiSettingsPage()}</NextIntlClientProvider>)
  expect(screen.getByRole("alert")).toHaveTextContent("AI settings couldn't load")
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
  report.mockRestore()
})

test("S3 catalog drift: choosing a model always selects one of its offered efforts", async () => {
  assistant().effective = { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview", reasoning: { kind: "effort", effort: "medium" } }
  assistant().choices.openrouter = [
    { model: "google/gemini-3-flash-preview", name: "Primary", efforts: ["medium"], providerDefault: "medium" },
    { model: "new/reasoning", name: "New reasoning model", efforts: ["low", "high"], providerDefault: "medium" },
  ]
  await mount()
  await chooseModel("New reasoning model")
  const offered = assistant().choices.openrouter[1].efforts
  expect(effort()).toHaveTextContent("Low")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalled())
  const saved = mocks.save.mock.calls[0][0]
  expect(offered).toContain(saved.tuple.reasoning.effort)
})

test("S3 model change uses an offered providerDefault before the first effort when medium is absent", async () => {
  assistant().effective = { mode: "catalog", provider: "openrouter", model: "current", reasoning: { kind: "effort", effort: "medium" } }
  assistant().choices.openrouter = [
    { model: "current", name: "Current", efforts: ["medium"], providerDefault: "medium" },
    { model: "new/default-high", name: "Default high", efforts: ["low", "high"], providerDefault: "high" },
  ]
  await mount()
  await chooseModel("Default high")
  expect(effort()).toHaveTextContent("High")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: {
    mode: "catalog", provider: "openrouter", model: "new/default-high", reasoning: { kind: "effort", effort: "high" },
  } }))
})

test.each([{ efforts: ["low", "high"] }, { efforts: [] }] as const)("S3 unsupported saved effort is not offered and saving instructions preserves the exact tuple ($efforts)", async ({ efforts }) => {
  assistant().effective = { mode: "catalog", provider: "openrouter", model: "saved/refused", reasoning: { kind: "effort", effort: "medium" } }
  assistant().choices.openrouter = [{ model: "saved/refused", name: "Saved refused", efforts: [...efforts], providerDefault: "high" }]
  await mount()
  expect(effort()).toHaveTextContent("Medium")
  if (efforts.length) expect(effort()).toBeEnabled()
  else expect(effort()).toBeDisabled()
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Keep refused tuple" } })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", instructions: "Keep refused tuple" }))
})

test.each([
  { id: "pageCreator", nextEffort: undefined },
  { id: "pageCreator", nextEffort: "medium" },
  { id: "help", nextEffort: undefined },
  { id: "help", nextEffort: "medium" },
] as const)("S3 saved absent reasoning shows Not set for $id before choosing $nextEffort", async ({ id, nextEffort }) => {
  const saved = assistant(id)
  saved.effective = { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview" }
  saved.tuple = saved.effective
  saved.choices.openrouter = [{ model: saved.effective.model, name: "Gemini", efforts: ["high", "medium", "low"], providerDefault: "medium" }]
  await mount()
  const task = within(screen.getByTestId(`assistant-${id}`))
  const picker = screen.getByTestId(`effort-${id}`)
  expect(picker).toBeEnabled()
  expect(picker).toHaveTextContent("Not set")
  fireEvent.click(picker)
  const list = await screen.findByRole("menuitemradio", { name: "Medium (default)" })
  expect(list.closest("ul")?.textContent).toBe("HighMedium (default)Low")
  if (nextEffort) {
    fireEvent.click(list)
    expect(picker).toHaveTextContent("Medium")
  } else fireEvent.keyDown(document.activeElement!, { key: "Escape" })
  fireEvent.change(task.getByRole("textbox"), { target: { value: "Keep saved choice" } })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({
    id,
    ...(nextEffort ? { tuple: { ...saved.effective, reasoning: { kind: "effort", effort: "medium" } } } : {}),
    instructions: "Keep saved choice",
  }))
  expect(mocks.save).toHaveBeenCalledTimes(1)
})

test.each(["en", "fr"] as const)("S3 saved absent reasoning shows editable Translation Not set in %s", async (locale) => {
  const saved = assistant("translation")
  saved.effective = { mode: "catalog", provider: "openrouter", model: "google/gemini-3-flash-preview" }
  saved.tuple = saved.effective
  saved.choices.openrouter = [{ model: saved.effective.model, name: "Gemini", efforts: ["high", "medium", "low"], providerDefault: "medium" }]
  await mount(locale)
  const picker = effort("translation")
  expect(picker).toBeEnabled()
  expect(document.getElementById("effort-description-translation")).toHaveClass("sr-only")
  expect(picker).toHaveAttribute("aria-describedby", "effort-description-translation assistant-provider-state-translation")
  expect(picker).toHaveTextContent(locale === "en" ? "Not set" : "Non défini")
})

test.each((["en", "fr"] as const).flatMap((locale) => (["anthropic", "openai", "openrouter"] as const).map((provider) => ({ locale, provider }))))
("$locale $provider: cards keep billing and hidden descriptions without model recommendation actions", async ({ locale, provider }) => {
  for (const item of status().assistants) {
    item.effective = item.defaults[provider]!
    item.newerModel = { provider, model: item.effective.model, name: "Suggested model" }
  }
  const creator = creatorFixture()
  const tuple = creator.defaults[provider]!
  mocks.creator = { ...creator, tuple, newerModels: [{ for: { provider, model: tuple.model }, provider, model: tuple.model, name: "Suggested model" }] }
  setLocalKeys({ [provider]: true })
  await mount(locale)
  for (const id of ["pageCreator", "translation", "help", "blockCreator"]) {
    const card = within(screen.getByTestId(`assistant-${id}`))
    expect(card.getByLabelText("Instructions")).toBeInTheDocument()
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent(locale === "en" ? "Active" : "Actif")
    expect(screen.getByTestId(`top-line-${id}`)).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.redesign.billing.api)
  }
  expect(screen.queryAllByTestId("newer-model")).toHaveLength(0)
  expect(screen.queryByRole("button", { name: /^(Use|Utiliser) Suggested model$/ })).not.toBeInTheDocument()
  expect(document.getElementById("effort-description-translation")).toHaveClass("sr-only")
  expect(effort("translation")).toHaveAttribute("aria-describedby", "effort-description-translation assistant-provider-state-translation")
  expect(document.getElementById("assistant-summary-pageCreator")).toHaveClass("sr-only")
  expect(screen.getByTestId("top-line-pageCreator")).toHaveClass("sr-only")
  expect(document.querySelector('[data-slot="accordion-trigger"]')).toBeNull()
})

test.each((["en", "fr"] as const).flatMap((locale) => (["anthropic", "openai", "openrouter"] as const).map((provider) => ({ locale, provider }))))
("$locale $provider: one delivered key-status update unlocks all API assistants without a page reload", async ({ locale, provider }) => {
  for (const item of status().assistants) {
    item.effective = item.defaults[provider]!
    item.ready = false // Old per-assistant metadata must never override the shared connection.
  }
  status().connections.find((connection) => connection.provider === provider)!.state = "missing"
  const localKeys = { anthropic: false, openai: false, openrouter: false }
  // Render the same client tree again to deliver the next useQuery result.
  // Never call the server page/loader, refresh the router or remount the screen.
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal localKeys={localKeys} siteFolder="/site" /></NextIntlClientProvider>
  const mounted = render(client())
  for (const id of ["pageCreator", "translation", "help"]) expect(screen.getByTestId(`assistant-status-${id}`)).toHaveAttribute("data-word", "notSetUp")
  const draft = within(screen.getByTestId("assistant-pageCreator")).getByRole("textbox")
  fireEvent.change(draft, { target: { value: "Keep this unsaved instruction" } })
  const next = structuredClone(status())
  next.connections.find((connection) => connection.provider === provider)!.state = "connected"
  mocks.status = next
  mounted.rerender(client())
  expect(screen.getByTestId(`rail-${provider}-api`)).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.words.ready)
  expect(screen.queryByTestId("ai-page-status")).not.toBeInTheDocument()
  for (const id of ["pageCreator", "translation", "help"]) {
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveAttribute("data-word", "ready")
    // Review 9 P3: a healthy card (Connected, model offered) needs no action, so no line.
    expect(screen.queryByTestId(`assistant-reason-${id}`)).not.toBeInTheDocument()
    expect(within(screen.getByTestId(`assistant-${id}`)).getByRole("button", { name: / (Model|Modèle)(: |$)/ })).toBeEnabled()
  }
  expect(effort("pageCreator")).toBeEnabled()
  expect(effort("translation")).toBeEnabled()
  expect(draft).toHaveValue("Keep this unsaved instruction")
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveAttribute("data-word", "notSetUp")
  const options = await providerMenu()
  expect(options.getByTestId(`option-${provider}`)).not.toHaveTextContent(locale === "en" ? "Not set up" : "Non configuré")
  fireEvent.keyDown(document.activeElement!, { key: "Escape" })
  openTab(`${provider}-api`)
  expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Connected" : "Connecté")
  expect(mocks.refresh).not.toHaveBeenCalled()
  expect(mocks.save).not.toHaveBeenCalled()
})

// Owner wording 2026-11-27: a ready assistant card says Active; the provider status still says Connected.
test.each(["en", "fr"] as const)("%s: every ready assistant card says Active while its provider still says Connected", async (locale) => {
  for (const item of status().assistants) item.effective = item.defaults.anthropic!
  setLocalKeys({ anthropic: true })
  await mount(locale)
  for (const id of ["pageCreator", "translation", "help", "blockCreator"]) {
    const badge = screen.getByTestId(`assistant-status-${id}`)
    expect(badge).toHaveAttribute("data-word", "ready")
    expect(badge).toHaveTextContent(locale === "en" ? /^Active$/ : /^Actif$/)
  }
  openTab("anthropic-api")
  expect(screen.getByTestId("provider-status")).toHaveTextContent(locale === "en" ? "Connected" : "Connecté")
})

test.each(["en", "fr"] as const)("%s: a connected OpenRouter key with no catalog never asks for key setup", async (locale) => {
  for (const item of status().assistants) {
    item.effective = item.defaults.openrouter!
    item.choices.openrouter = []
    item.defaults.openrouter = null
  }
  status().connections.find((connection) => connection.provider === "openrouter")!.state = "missing"
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal={false} siteFolder="/site" /></NextIntlClientProvider>
  const mounted = render(client())
  for (const id of ["pageCreator", "translation", "help"]) expect(screen.getByTestId(`assistant-status-${id}`)).toHaveAttribute("data-word", "notSetUp")
  const connected = structuredClone(status())
  connected.connections.find((connection) => connection.provider === "openrouter")!.state = "connected"
  mocks.status = connected
  mounted.rerender(client())
  expect(screen.getByTestId("rail-openrouter-api")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.words.ready)
  for (const id of ["pageCreator", "translation", "help"]) {
    // No catalog yet: the saved model is not offered, so the badge says so (review 9).
    expect(screen.getByTestId(`assistant-status-${id}`)).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.modelUnavailableBadge)
    const reason = within(screen.getByTestId(`assistant-reason-${id}`))
    // On this page the action focuses the card's own Model field.
    expect(reason.queryByRole("link")).not.toBeInTheDocument()
    expect(reason.getByRole("button")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.recovery.chooseModelShort)
  }
  // A later catalog delivery makes the saved selections offered, on this same tree.
  const offered = fixture()
  const catalog = structuredClone(status())
  for (const item of catalog.assistants) {
    const entry = offered.assistants.find((candidate) => candidate.id === item.id)!
    item.choices.openrouter = entry.choices.openrouter
    item.defaults.openrouter = entry.defaults.openrouter
  }
  mocks.status = catalog
  mounted.rerender(client())
  for (const id of ["pageCreator", "translation", "help"]) expect(screen.getByTestId(`assistant-status-${id}`)).toHaveAttribute("data-word", "ready")
  expect(mocks.refresh).not.toHaveBeenCalled()
  expect(mocks.refreshLists).not.toHaveBeenCalled()
})

test("an unknown or old provider tab shows Assistants", async () => {
  for (const tab of ["nope", "claude-code", "constructor"]) {
    window.history.replaceState(null, "", `/admin/settings/ai?tab=${tab}`)
    const mounted = await mount()
    expect(screen.getByTestId("assistants")).toBeInTheDocument()
    mounted.unmount()
  }
})

test("a tab change stays in the browser and keeps unsaved edits; Save sends them", async () => {
  await mount()
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Kept across tabs" } })
  openTab("anthropic-api")
  expect(window.location.search).toBe("?tab=anthropic-api")
  expect(screen.queryByTestId("assistants")).not.toBeInTheDocument()
  openTab("assistants")
  expect(window.location.search).toBe("?tab=assistants")
  expect(writing().getByRole("textbox")).toHaveValue("Kept across tabs")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", instructions: "Kept across tabs" }))
})

test("model picker Refresh targets its provider and acknowledges a successful list read", async () => {
  status().catalogSync = {
    anthropic: { status: "success", lastSuccessAt: new Date("2020-01-02T12:30:00Z").getTime(), keyRefused: false },
    openrouter: { status: "never", keyRefused: false },
    openai: { status: "success", lastSuccessAt: Date.now() - 60_000, keyRefused: false },
  }
  const mounted = await mount()
  const rerender = async () => mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await AiSettingsPage()}</NextIntlClientProvider>)
  fireEvent.click(writing().getByRole("button", { name: /^Page creator Model(: |$)/ }))
  expect(await screen.findByTestId("lists-updated")).toHaveTextContent(/Lists updated .*2020.* · Refresh/)
  mocks.refreshLists.mockRejectedValueOnce(new ConvexError({ kind: "RateLimited", name: "modelCatalogRefresh", retryAfter: 1000 }))
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await waitFor(() => expect(mocks.refreshLists).toHaveBeenCalledTimes(1))
  expect(mocks.error).not.toHaveBeenCalled()
  mocks.refreshLists.mockResolvedValueOnce(null)
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await waitFor(() => expect(mocks.refreshLists).toHaveBeenCalledTimes(2))
  status().catalogSync = { ...status().catalogSync!, anthropic: { status: "success", lastSuccessAt: new Date("2020-01-02T12:31:00Z").getTime(), keyRefused: false } }
  await rerender()
  expect(mocks.refreshLists).toHaveBeenLastCalledWith({ provider: "anthropic" })
  expect(screen.getByTestId("lists-updated")).toHaveTextContent(/Lists updated/)
})

test("switching Provider back restores the saved API choice, not the first row", async () => {
  assistant().effective = { mode: "catalog", provider: "anthropic", model: "new/low", reasoning: { kind: "effort", effort: "low" } }
  await mount()
  await chooseProvider("openai")
  expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toHaveTextContent("")
  await chooseProvider("anthropic")
  await waitFor(() => expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toHaveTextContent("Low only"))
  await waitFor(() => expect(effort()).toHaveTextContent("Low"))
})

function creator() { return within(screen.getByTestId("assistant-blockCreator")) }

test("Block creator is absent and its query skipped outside local development", async () => {
  await mount("en", { local: false })
  expect(screen.queryByTestId("assistant-blockCreator")).not.toBeInTheDocument()
  expect(mocks.queries.filter(([name]) => name === "cms/aiSettings:blockCreator").every(([, args]) => args === "skip")).toBe(true)
})

test("Block creator is absent when the page passes no local keys", async () => {
  render(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await ADMIN_AI_SETTINGS_SERVER_BINDING!.renderSettingsPage({ isLocal: true })}</NextIntlClientProvider>)
  expect(screen.getByTestId("assistants")).toBeInTheDocument()
  expect(screen.queryByTestId("assistant-blockCreator")).not.toBeInTheDocument()
  expect(mocks.queries.filter(([name]) => name === "cms/aiSettings:blockCreator").every(([, args]) => args === "skip")).toBe(true)
})

test("Block creator with its local key: Ready, after Help", async () => {
  await mount()
  const rows = [...screen.getByTestId("assistants").querySelectorAll('[role="region"][data-testid^=assistant-]')].map((row) => row.getAttribute("data-testid"))
  expect(rows.filter((id) => !id!.startsWith("assistant-status"))).toEqual(["assistant-pageCreator", "assistant-translation", "assistant-help", "assistant-blockCreator"])
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent("Active")
  expect(screen.getByTestId("provider-blockCreator")).toHaveTextContent("Anthropic API")
  expect(creator().getByRole("button", { name: /^Block creator Model:/ })).toHaveTextContent("Claude Opus 5.5")
})

test("Block creator with nothing saved has no preset even with a local key", async () => {
  mocks.creator = { ...creatorFixture(), tuple: undefined, saved: false }
  setLocalKeys({ openai: true })
  await mount()
  expect(screen.getByTestId("provider-blockCreator")).toHaveTextContent("Choose a provider")
  expect(effort("blockCreator")).toBeDisabled()
})

// The Block creator runs on its .env.local key; the assistants and the provider rows read the Convex key.
test.each([
  { file: true, convex: false, creatorWord: "notSetUp", rowWord: "notSetUp" },
  { file: false, convex: true, creatorWord: "notSetUp", rowWord: "ready" },
  { file: true, convex: true, creatorWord: "ready", rowWord: "ready" },
  { file: false, convex: false, creatorWord: "notSetUp", rowWord: "notSetUp" },
] as const)("Block creator requires its local key and an evidenced provider connection: file $file, Convex $convex", async ({ file, convex, creatorWord, rowWord }) => {
  setLocalKeys({ anthropic: file })
  // OpenRouter API and OpenAI API stay set up on Convex, so the no-provider line never hides the badges.
  status().connections[0].state = convex ? "connected" : "missing"
  await mount()
  expect(screen.getByTestId("provider-blockCreator")).toHaveTextContent(/^Anthropic API$/)
  const badge = screen.getByTestId("assistant-status-blockCreator")
  expect(badge).toHaveAttribute("data-word", creatorWord)
  expect(badge).toHaveTextContent(!file && convex ? "Finish setup" : creatorWord === "ready" ? "Active" : "Not set up")
  expect(badge).toHaveAttribute("data-tone", creatorWord === "ready" ? "ok" : "warn")
  const model = creator().getByRole("button", { name: /^Block creator Model:/ })
  if (creatorWord === "ready") {
    // Healthy: no action, so no line (review 9).
    expect(screen.queryByTestId("assistant-reason-blockCreator")).not.toBeInTheDocument()
    expect(model).toBeEnabled()
  } else {
    expect(within(screen.getByTestId("assistant-reason-blockCreator")).getByRole("link")).toHaveTextContent("Anthropic API")
    expect(model).toBeDisabled()
  }
  // Writing, on Anthropic API too, keeps the Convex word.
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-word", rowWord)
  openTab("anthropic-api")
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", rowWord)
})

test("Block creator with two local keys keeps its selected provider and waits for its real connection", async () => {
  mocks.creator = { ...creatorFixture(), tuple: { mode: "catalog", provider: "openrouter", model: "creator/default", reasoning: { kind: "effort", effort: "medium" } } }
  setLocalKeys({ openai: true, openrouter: true })
  status().connections[1].state = "missing"
  await mount()
  expect(screen.getByTestId("provider-blockCreator")).toHaveTextContent(/^OpenRouter API$/)
  expect(creator().getByRole("button", { name: /^Block creator Model:/ })).toHaveTextContent("Creator default")
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveAttribute("data-word", "notSetUp")
})

test("Block creator on a provider with a problem: its word, no key lines, and model and effort wait", async () => {
  mocks.creator = { ...creatorFixture(), tuple: { mode: "catalog", provider: "openrouter", model: "creator/default", reasoning: { kind: "effort", effort: "medium" } } }
  status().connections[1].state = "missing"
  await mount()
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent("Not set up")
  expect(creator().queryByText(/API_KEY|\.env\.local|restart/)).not.toBeInTheDocument()
  expect(creator().getByRole("button", { name: /^Block creator Model:/ })).toBeDisabled()
  expect(effort("blockCreator")).toBeDisabled()
  // As on main: the Block creator's API services stay selectable.
  expect((await providerMenu("blockCreator")).getByTestId("option-anthropic")).toBeEnabled()
})

test("Block creator Save sends its tuple and instructions together, once, and never setAssistant", async () => {
  await mount()
  // Nothing saved: an empty, enabled field in normal text, no greyed sentence.
  expect(creator().getByRole("textbox")).toHaveValue("")
  expect(creator().getByRole("textbox")).toBeEnabled()
  expect(creator().getByRole("textbox")).not.toHaveAttribute("placeholder")
  fireEvent.click(creator().getByRole("button", { name: /^Block creator Model:/ }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Claude Sonnet 5.5" }))
  fireEvent.change(creator().getByRole("textbox"), { target: { value: "Prefer simple fields." } })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({
    tuple: { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "high" } },
    instructions: "Prefer simple fields.",
  }))
  expect(mocks.saveCreator).toHaveBeenCalledTimes(1)
  expect(mocks.save).not.toHaveBeenCalled()
})

test("Block creator keeps a saved choice and Reset clears saved instructions", async () => {
  mocks.creator = { ...creatorFixture(), tuple: { mode: "catalog", provider: "openrouter", model: "creator/default", reasoning: { kind: "effort", effort: "medium" } }, instructions: "Saved words" }
  await mount()
  expect(screen.getByTestId("provider-blockCreator")).toHaveTextContent("OpenRouter API")
  expect(creator().getByRole("textbox")).toHaveValue("Saved words")
  fireEvent.click(creator().getByRole("button", { name: "Reset to default" }))
  expect(creator().getByRole("textbox")).toHaveValue("")
  // Empty means no instructions: no greyed sentence that is never sent.
  expect(creator().getByRole("textbox")).not.toHaveAttribute("placeholder")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({ instructions: "" }))
})

// L3a: the writer replaces the assistant object, so omitted notes are not a patch.
test.each((["en", "fr"] as const).flatMap(locale =>
  (["model", "effort"] as const).flatMap(edit =>
    [undefined, "", "Keep owner notes"].map(instructions => ({ locale, edit, instructions })))))
("creator draft presence $locale $edit keeps saved instructions ($instructions)", async ({ locale, edit, instructions }) => {
  const data = { ...creatorFixture(), instructions }
  mocks.creator = data
  mocks.saveCreator.mockImplementation(async (args: { tuple?: Creator["tuple"]; instructions?: string }) => {
    mocks.creator = { ...data, tuple: args.tuple ?? data.tuple, instructions: args.instructions }
  })
  await mount(locale)
  const words = (locale === "fr" ? fr : en).settings.aiScreen
  if (edit === "model") {
    fireEvent.click(creator().getByRole("button", { name: new RegExp(`^${words.blockCreator.title} ${words.model}:`) }))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Claude Sonnet 5.5" }))
  } else {
    fireEvent.click(effort("blockCreator"))
    fireEvent.click(await screen.findByRole("menuitemradio", { name: words.checks.efforts.low }))
  }
  fireEvent.click(screen.getByRole("button", { name: words.save }))
  const tuple = { mode: "catalog", provider: "anthropic", model: edit === "model" ? "claude-sonnet-5-5" : "claude-opus-5-5", reasoning: { kind: "effort", effort: edit === "model" ? "high" : "low" } }
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({ tuple, ...(instructions !== undefined ? { instructions } : {}) }))
  expect((mocks.creator as Creator).instructions).toBe(instructions)
  expect(mocks.save).not.toHaveBeenCalled()
})

test.each(["en", "fr"] as const)("creator draft presence %s typing then clearing missing instructions saves empty", async (locale) => {
  await mount(locale)
  const input = creator().getByRole("textbox")
  fireEvent.change(input, { target: { value: "Temporary notes" } })
  fireEvent.change(input, { target: { value: "" } })
  fireEvent.click(screen.getByRole("button", { name: (locale === "fr" ? fr : en).settings.aiScreen.save }))
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({ instructions: "" }))
})

test("the assistant badges are the same with and without the Block creator", async () => {
  const badges = () => ["assistant-status-pageCreator", "assistant-status-translation", "assistant-status-help"].map((id) => screen.getByTestId(id).textContent)
  status().connections[1].state = "missing"
  const live = await mount("en", { local: false })
  const without = badges()
  live.unmount()
  setLocalKeys({})
  await mount()
  expect(screen.getByTestId("assistant-blockCreator")).toBeInTheDocument()
  expect(badges()).toEqual(without)
})

test("the word map keeps missing tools distinct from signed-out tools", () => {
  const connections = (state: "missing" | "refused" | "connected" | "unreachable") =>
    (["anthropic", "openrouter", "openai"] as const).map((provider) => ({ provider, state, envVar: "X" }))
  expect((["missing", "refused", "connected", "unreachable"] as const).map((state) => statusWord("openai", connections(state), undefined)))
    .toEqual(["notSetUp", "invalidKey", "ready", "other"])
  const tools = (status: LocalToolStatus) => ({ tools: [{ tool: "claude" as const, status }, { tool: "codex" as const, status: "signed-out" as const }] })
  expect((["plan", "api-key", "unknown", "signed-out", "not-installed", "unchecked", "check-failed"] as const).map((status) => statusWord("claude", [], tools(status))))
    .toEqual(["ready", "ready", "checkFailed", "signedOut", "notInstalled", "notChecked", "checkFailed"])
  expect(statusWord("codex", [], undefined)).toBe("notChecked")
})

test.each(["en", "fr"] as const)("API setup links in %s follow the actual connection state for every provider", async (locale) => {
  await mount(locale)
  for (const provider of ["anthropic", "openai", "openrouter"] as const) {
    const tab = `${provider}-api`
    for (const state of ["connected", "missing", "refused"] as const) {
      status().connections.find((connection) => connection.provider === provider)!.state = state
      openTab(tab)
      // Tab navigation re-renders with the latest query snapshot.
      expect(screen.queryByTestId("steps-deployment-code") !== null).toBe(state === "missing")
      if (state === "missing") {
        const command = screen.getByTestId("steps-deployment-code")
        expect(command.textContent).toBe(`npx convex env set ${provider.toUpperCase()}_API_KEY`)
        expect(command.closest('[role="group"]')).toHaveTextContent(locale === "en" ? "The command asks for the value" : "La commande demande la valeur")
        expect(command.closest('[role="group"]')).toHaveTextContent(locale === "en"
          ? "This sets it for your development site. For your live site, add --prod."
          : "Cela configure votre site de développement. Pour votre site en ligne, ajoutez --prod.")
      }
      if (state === "refused") expect(screen.getByTestId("provider-error").querySelector("a")).toHaveAttribute("href", provider === "anthropic" ? "https://platform.claude.com/settings/keys" : provider === "openai" ? "https://platform.openai.com/api-keys" : "https://openrouter.ai/settings/keys")
      openTab("assistants")
    }
  }
})

test("Copy copies only the exact displayed command or local line and reports success and failure", async () => {
  setLocalKeys({})
  const writeText = vi.fn().mockResolvedValue(undefined)
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  try {
    status().connections[0].state = "missing"
    await mount()
    openTab("anthropic-api")
    fireEvent.click(screen.getByTestId("steps-deployment-copy"))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("npx convex env set ANTHROPIC_API_KEY"))
    expect(screen.getByTestId("steps-deployment-copy")).toHaveAttribute("data-copy-state", "copied")
    fireEvent.click(screen.getByTestId("steps-local-copy"))
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("FORMULACMS_DEV_ANTHROPIC_API_KEY=sk-ant-..."))
    writeText.mockRejectedValueOnce(new Error("Denied"))
    fireEvent.click(screen.getByTestId("steps-local-copy"))
    await waitFor(() => expect(screen.getByTestId("steps-local-copy")).toHaveAttribute("data-copy-state", "failed"))
    expect(screen.getByText("Could not copy. Select the text and copy it.")).toBeInTheDocument()
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original)
    else Reflect.deleteProperty(navigator, "clipboard")
  }
})

test.each(["en", "fr"] as const)("restored descriptions in %s are hidden, unique and associated with real owners", async (locale) => {
  await mount(locale)
  const check = () => {
    const owners = [...document.querySelectorAll("[aria-describedby]")]
    for (const helper of document.querySelectorAll<HTMLElement>("[data-helper-copy]")) {
      expect(helper).toHaveClass("sr-only")
      expect(helper.id).not.toBe("")
      expect(document.querySelectorAll(`[id="${helper.id}"]`)).toHaveLength(1)
      expect(owners.some((owner) => owner.getAttribute("aria-describedby")!.split(/\s+/).includes(helper.id))).toBe(true)
      expect(helper.closest("[aria-hidden=true], [hidden]")).toBeNull()
    }
    for (const li of document.querySelectorAll("ul > li")) expect(li.getAttribute("role")).toBeNull()
  }
  check()
  for (const tab of ["anthropic-api", "openai-api", "openrouter-api"]) { openTab(tab); check() }
})

test("provider model checks retain real provider timestamps on rate limiting and show newly offered rows after a successful read", async () => {
  const at = new Date("2026-11-22T12:30:00Z").getTime()
  status().catalogSync = {
    anthropic: { status: "success", lastSuccessAt: at, keyRefused: false },
    openrouter: { status: "never", keyRefused: false },
    openai: { status: "success", lastSuccessAt: at - 60_000, keyRefused: false },
  }
  const mounted = await mount()
  openTab("anthropic-api")
  const checked = screen.getByTestId("models-checked").textContent
  expect(screen.getAllByTestId("check-models")).toHaveLength(1)
  mocks.refreshLists.mockRejectedValueOnce(new ConvexError({ kind: "RateLimited", name: "modelCatalogRefresh", retryAfter: 1000 }))
  fireEvent.click(screen.getByTestId("check-models"))
  await waitFor(() => expect(screen.getByTestId("check-models")).toBeEnabled())
  expect(mocks.error).not.toHaveBeenCalled()
  expect(screen.getByTestId("models-checked").textContent).toBe(checked)
  fireEvent.click(screen.getByTestId("check-models"))
  await waitFor(() => expect(mocks.refreshLists).toHaveBeenCalledTimes(2))
  expect(screen.getByTestId("models-checked").textContent).toBe(checked)
  const newer = { model: "new/discovered", name: "Newly offered", releasedAt: Date.now() - 60_000, efforts: ["high"] as const, providerDefault: "high" as const }
  assistant().choices.anthropic.push({ ...newer, efforts: [...newer.efforts] })
  status().catalogSync!.anthropic.lastSuccessAt = at + 60_000
  mounted.rerender(<NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}>{await AiSettingsPage()}</NextIntlClientProvider>)
  expect(within(screen.getByTestId("provider-models")).getByText("Newly offered").closest("li")).toHaveTextContent("New")
  expect(screen.getByTestId("models-checked").textContent).not.toBe(checked)
  openTab("openai-api")
  expect(within(screen.getByTestId("provider-models")).queryByText("Newly offered")).not.toBeInTheDocument()
})

test("connection check uses its provider action and exposes Checking until the request completes", async () => {
  status().connections[0].state = "missing"
  let resolve!: () => void
  mocks.validate.mockReturnValueOnce(new Promise<void>((done) => { resolve = done }))
  await mount("en", { local: false })
  openTab("anthropic-api")
  fireEvent.click(screen.getByTestId("check-again"))
  expect(screen.getByTestId("check-again")).toBeDisabled()
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "checking")
  await act(async () => { resolve() })
  expect(mocks.validate).toHaveBeenCalledExactlyOnceWith({ provider: "anthropic" })
  expect(screen.getByTestId("check-again")).toBeEnabled()
  // Readiness still comes from the delivered query, never just a resolved action.
  expect(screen.getByTestId("provider-status")).toHaveAttribute("data-word", "notSetUp")
})

test("an unchecked configured key waits for an explicit connection check", async () => {
  status().connections[0].state = "unchecked"
  await mount("en", { local: false })
  expect(mocks.validate).not.toHaveBeenCalled()
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-word", "notChecked")
  expect(writing().getByRole("button", { name: /^Page creator Model(: |$)/ })).toBeDisabled()
  openTab("anthropic-api")
  fireEvent.click(screen.getByTestId("check-again"))
  await waitFor(() => expect(mocks.validate).toHaveBeenCalledWith({ provider: "anthropic" }))
})

test("Models waits for the first successful connection, uses the whole provider list and stays disabled on failure", async () => {
  status().connections[0].state = "unchecked"
  status().catalogSync!.anthropic = { status: "never", keyRefused: false }
  const models = Array.from({ length: 400 }, (_, i) => ({ model: `provider/${i}`, name: `Provider model ${i}`, efforts: [] as [], providerDefault: null }))
  mocks.models = { anthropic: models }
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}><SettingsAiScreen isLocal={false} siteFolder="/site" /></NextIntlClientProvider>
  const mounted = render(client())
  openTab("anthropic-api")
  expect(screen.queryByTestId("provider-models")).not.toBeInTheDocument()
  status().connections[0].state = "connected"
  status().connections[0].everConnected = true
  mounted.rerender(client())
  expect(screen.getByTestId("provider-models")).toBeInTheDocument()
  status().catalogSync!.anthropic = { status: "success", lastSuccessAt: Date.now(), keyRefused: false }
  mounted.rerender(client())
  // The whole list is searchable; 50 rows render at once (3u).
  expect(screen.getByTestId("provider-model-list").children).toHaveLength(50)
  expect(screen.getByTestId("provider-model-cap")).toHaveTextContent("Showing 50 of 400 · search for more")
  const search = screen.getByRole("textbox", { name: "Search 400 models…" })
  fireEvent.change(search, { target: { value: "provider/399" } })
  expect(within(screen.getByTestId("provider-model-list")).getByText("Provider model 399")).toBeInTheDocument()
  expect(screen.getByTestId("provider-model-list").children).toHaveLength(1)
  const failure = { ...status().connections[0], state: "unreachable" as const, issue: "network" as const, everConnected: true }
  status().connections[0] = failure
  mounted.rerender(client())
  expect(screen.getByTestId("provider-models")).toBeInTheDocument()
  expect(search).toBeDisabled()
  expect(screen.getByRole("button", { name: "Add Provider model 399 to favourites" })).toBeDisabled()
  expect(screen.getByTestId("check-models")).toBeDisabled()
  expect(document.getElementById("models-disabled-reason")).toHaveTextContent(/Anthropic/)
})

test("native, named star buttons accept keyboard-origin activation and favourites sort first in the assistant menu", async () => {
  await mount("en", { local: false })
  openTab("anthropic-api")
  const star = screen.getByRole("button", { name: "Add Effortless to favourites" })
  expect(star.tagName).toBe("BUTTON")
  expect(star).toHaveAttribute("type", "button")
  star.focus()
  expect(star).toHaveFocus()
  // Native buttons deliver click with detail=0 for keyboard activation.
  // Enter/Space default dispatch itself belongs to the real-browser gate.
  fireEvent.click(star, { detail: 0 })
  expect(screen.getByRole("button", { name: "Remove Effortless from favourites" })).toHaveAttribute("aria-pressed", "true")
  openTab("assistants")
  fireEvent.click(writing().getByRole("button", { name: /^Page creator Model(: |$)/ }))
  const list = await screen.findByTestId("model-list")
  expect(within(list).getAllByRole("menuitemradio")[0]).toHaveTextContent("Effortless")
  const search = screen.getByRole("textbox", { name: "Search 4 models…" })
  fireEvent.change(search, { target: { value: "effort" } })
  expect(within(list).getAllByRole("menuitemradio")).toHaveLength(1)
  fireEvent.change(search, { target: { value: "new/low" } })
  expect(within(list).getByRole("menuitemradio", { name: "Low only" })).toBeInTheDocument()
  fireEvent.change(search, { target: { value: "no match" } })
  expect(list).toHaveTextContent('No models match “no match”')
  expect(screen.queryByRole("heading", { name: "All models" })).not.toBeInTheDocument()
  expect(mocks.save).not.toHaveBeenCalled()
})

test.each(["pageCreator", "translation"] as const)("%s Effort offers only the chosen model's levels and marks its default only in the menu", async (id) => {
  await mount()
  const picker = effort(id)
  expect(picker).toHaveTextContent("High")
  expect(picker).not.toHaveTextContent(/default/i)
  expect(document.getElementById(`effort-description-${id}`)).toHaveClass("sr-only")
  fireEvent.click(picker)
  const high = await screen.findByRole("menuitemradio", { name: "High (default)" })
  const menu = high.closest("ul")!
  expect(within(menu).getAllByRole("menuitemradio").map((button) => button.textContent)).toEqual(["Low", "Medium", "High (default)"])
  fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Low" }))
  await waitFor(() => expect(picker).toHaveTextContent("Low"))
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id, tuple: { ...assistant(id).effective, reasoning: { kind: "effort", effort: "low" } } }))
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled())
  fireEvent.click(within(screen.getByTestId(`assistant-${id}`)).getByRole("button", { name: / Model:/ }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Effortless" }))
  await waitFor(() => {
    expect(within(screen.getByTestId(`assistant-${id}`)).getByRole("button", { name: / Model:/ })).toHaveTextContent("Effortless")
    expect(screen.queryByTestId(`effort-${id}`)).not.toBeInTheDocument()
  })
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith({ id, tuple: { mode: "catalog", provider: "anthropic", model: "new/no-effort" } }))
})

test.each([false, true])("Used by requires a successful Save (save fails: %s)", async (fails) => {
  for (const item of status().assistants) (item as Assistant & { saved: boolean }).saved = false
  if (fails) mocks.save.mockRejectedValueOnce(new Error("Save failed"))
  await mount("en", { local: false })
  openTab("anthropic-api")
  expect(screen.queryByTestId("provider-used-by")).not.toBeInTheDocument()
  openTab("assistants")
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Persist this instruction" } })
  openTab("anthropic-api")
  expect(screen.queryByTestId("provider-used-by")).not.toBeInTheDocument()
  openTab("assistants")
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => fails ? expect(mocks.error).toHaveBeenCalled() : expect(screen.getByTestId("ai-saved")).toHaveTextContent("Saved"))
  openTab("anthropic-api")
  if (fails) expect(screen.queryByTestId("provider-used-by")).not.toBeInTheDocument()
  else expect(screen.getByTestId("used-by")).toHaveTextContent("Page creator")
})

test.each([
  ["busy", 503, "https://status.openrouter.ai/"],
  ["no-credit", 402, "https://openrouter.ai/settings/credits"],
  ["spending-cap", 429, "https://openrouter.ai/settings/keys"],
  ["access-refused", 403, "https://openrouter.ai/settings/keys"],
  ["resource-missing", 404, "https://github.com/formulacms/formulacms-starter/issues/new"],
] as const)("%s uses the same code, reason and action for connection and Models failures", async (issue, statusCode, href) => {
  const connection = status().connections.find((entry) => entry.provider === "openrouter")!
  Object.assign(connection, { state: "unreachable", issue, statusCode })
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}><SettingsAiScreen isLocal={false} siteFolder="/site" /></NextIntlClientProvider>
  const mounted = render(client())
  openTab("openrouter-api")
  const reason = screen.getByTestId("provider-error").textContent
  expect(screen.getByTestId("provider-error")).toHaveTextContent(`Error ${statusCode}`)
  expect(screen.getByTestId("provider-error").querySelector("a")).toHaveAttribute("href", href)
  expect(screen.queryByTestId("steps-deployment-code")).not.toBeInTheDocument()
  connection.state = "connected"
  status().catalogSync!.openrouter = { ...status().catalogSync!.openrouter, status: "failed", issue, statusCode }
  mounted.rerender(client())
  expect(screen.getByTestId("provider-error").textContent).toBe(reason)
  expect(screen.getByTestId("model-list-result")).toHaveTextContent("Update failed")
  expect(screen.getByTestId("check-models")).toBeEnabled()
})

test("a successful model check waits one hour for its provider; another provider and failed reads remain retryable", async () => {
  status().catalogSync!.anthropic.nextRefreshAt = Date.now() + 3_600_000
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale="en" messages={en}><SettingsAiScreen isLocal={false} siteFolder="/site" /></NextIntlClientProvider>
  const mounted = render(client())
  openTab("anthropic-api")
  expect(screen.getByTestId("check-models")).toBeDisabled()
  expect(screen.getByTestId("check-models")).toHaveAttribute("aria-describedby", "models-next-check")
  expect(document.getElementById("models-next-check")).toHaveTextContent("Available in 60 min")
  openTab("openai-api")
  expect(screen.getByTestId("check-models")).toBeEnabled()
  status().catalogSync!.anthropic = { status: "failed", issue: "busy", statusCode: 503, lastSuccessAt: 1, keyRefused: false }
  mounted.rerender(client())
  openTab("anthropic-api")
  expect(screen.getByTestId("check-models")).toBeEnabled()
  expect(document.getElementById("models-next-check")).toBeNull()
  fireEvent.click(screen.getByTestId("check-models"))
  await waitFor(() => expect(mocks.refreshLists).toHaveBeenCalledWith({ provider: "anthropic" }))
})

test.each(["en", "fr"] as const)("%s Block creator names its missing local key without claiming the connected provider failed", async (locale) => {
  setLocalKeys({})
  await mount(locale)
  expect(screen.getByTestId("assistant-status-blockCreator")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.finishSetup)
  expect(within(screen.getByTestId("assistant-blockCreator")).getByText(locale === "en"
    ? "The Anthropic API key is missing from this project's .env.local file."
    : "La clé API Anthropic manque dans le fichier .env.local de ce projet.")).toBeVisible()
  expect(screen.getByTestId("steps-creator-local")).toHaveTextContent(".env.local")
  const localReason = within(screen.getByTestId("assistant-reason-blockCreator"))
  expect(localReason.getByRole("link")).toHaveAttribute("href", "#steps-creator-local")
  expect(localReason.getByRole("link")).toHaveTextContent(".env.local")
  expect(localReason.getByRole("link")).not.toHaveTextContent("Settings")
  expect(screen.getByTestId("steps-creator-local")).toHaveAttribute("id", "steps-creator-local")
  expect(screen.getByTestId("steps-creator-local-code")).toHaveTextContent(`${LOCAL_API_KEY_NAMES.anthropic[0]}=sk-ant-...`)
  expect(screen.getByTestId("steps-creator-local-copy")).toBeEnabled()
  expect(screen.getByTestId("steps-creator-local-after")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.checks.localKeyAfter)
  expect(within(screen.getByTestId("steps-creator-local-after")).getByRole("link")).toHaveAttribute("href", "?tab=anthropic-api")
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-word", "ready")
})

test.each(["invalid-key", "busy", "network", "no-credit", "access-refused", "spending-cap"])("%s hides a retained successful model-check cooldown", async (issue) => {
  status().catalogSync!.anthropic.nextRefreshAt = Date.now() + 3_600_000
  Object.assign(status().connections[0], { state: "unreachable", issue })
  await mount()
  openTab("anthropic-api")
  expect(screen.getByTestId("check-models")).toBeDisabled()
  expect(document.getElementById("models-next-check")).toBeNull()
  expect(screen.getByTestId("check-models")).not.toHaveAttribute("aria-describedby")
})

test.each(["en", "fr"] as const)("%s timestamps use the request zone, style and 24-hour clock consistently", async (locale) => {
  const now = Date.now()
  status().connections[0].observedAt = now
  status().catalogSync!.anthropic.lastSuccessAt = now
  status().catalogSync!.anthropic.nextRefreshAt = now + 3_600_000
  await mount(locale)
  openTab("anthropic-api")
  const expected = new Intl.DateTimeFormat(locale, { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(now)
  for (const id of ["connection-checked", "models-checked"]) expect(screen.getByTestId(id)).toHaveTextContent(expected)
  expect(document.getElementById("models-next-check")).toHaveTextContent(locale === "en" ? "Available in 60 min" : "Disponible dans 60 min")
})

test("API check time stays authoritative from the persisted server observation", async () => {
  status().connections[0].observedAt = Date.UTC(2025, 0, 1)
  await mount()
  openTab("anthropic-api")
  const before = screen.getByTestId("connection-checked").textContent
  fireEvent.click(screen.getByTestId("check-again"))
  await waitFor(() => expect(screen.getByTestId("check-again")).toBeEnabled())
  expect(mocks.validate).toHaveBeenCalledWith({ provider: "anthropic" })
  expect(screen.getByTestId("connection-checked").textContent).toBe(before)
})

// One guard for the selection-control class, exercised at the public callsites.
test.each(["en", "fr"] as const)("%s picker names, checked state, keyboard and heading relationships", async (locale) => {
  await mount(locale)
  const card = screen.getByTestId("assistant-pageCreator")
  expect(within(card).getByRole("heading", { level: 2 })).toBeInTheDocument()
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const model = within(card).getByRole("button", { name: new RegExp(`${messages.model}:`) })
  for (const trigger of [screen.getByTestId("provider-pageCreator"), model, effort()]) {
    expect(trigger.getAttribute("aria-label")).toContain(trigger.textContent!.trim())
    fireEvent.click(trigger)
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveAccessibleName()
    const menu = within(dialog).getByRole("menu")
    const checked = within(menu).getByRole("menuitemradio", { checked: true })
    checked.focus()
    const options = within(menu).getAllByRole("menuitemradio").filter((item) => !(item as HTMLButtonElement).disabled)
    fireEvent.keyDown(checked, { key: "End" })
    const items = within(menu).queryAllByRole("menuitemcheckbox")
    expect(document.activeElement).toBe(items.at(-1) ?? options.at(-1))
    fireEvent.keyDown(document.activeElement!, { key: "Home" })
    expect(document.activeElement).toBe(options[0])
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" })
    expect(document.activeElement).not.toBe(options[0])
    expect(checked).toHaveAttribute("aria-checked", "true")
    expect(mocks.save).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  }
})

// Retirement badges use the same regional date conventions as the screen.
test.each([["en", "Dec 16, 2026"], ["fr", "16 déc. 2026"]])("retirement date uses the %s screen locale", async (locale, expected) => {
  const format = createFormatter({ locale, timeZone: "America/Toronto", formats: adminDateTimeFormats({ clock: "h23", dateStyle: "medium" }) })
  expect(formatRetirementDate(format, Date.UTC(2026, 11, 16))).toBe(expected)
})

// Batch 3n: observable owner requirements, independent of readiness defaults.
test.each(["en", "fr"] as const)("%s Save stays in the title header outside the scrolling cards", async (locale) => {
  await mount(locale)
  const header = screen.getByTestId("ai-header")
  const scroller = screen.getByTestId("ai-scroller")
  const save = screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" })
  expect(header).toContainElement(screen.getByRole("heading", { level: 1 }))
  expect(header).toContainElement(save)
  expect(scroller).not.toContainElement(save)
  expect(header.parentElement).toBe(scroller.parentElement)
  fireEvent.change(writing().getByRole("textbox"), { target: { value: "Keep Save reachable" } })
  fireEvent.scroll(scroller, { target: { scrollTop: 1500 } })
  expect(header).toContainElement(save)
  expect(save).toBeEnabled()
  save.focus()
  expect(save).toHaveFocus()
  // Viewport geometry and Help overlap belong to the coordinator's browser gate.
})

test.each((["en", "fr"] as const).flatMap((locale) =>
  (["anthropic", "openai", "openrouter"] as const).flatMap((provider) =>
    (["missing", "unchecked"] as const).map((state) => ({ locale, provider, state })))))
("$locale $provider $state saves only the chosen provider and keeps it after delivery", async ({ locale, provider, state }) => {
  const initial = provider === "anthropic" ? "openai" : "anthropic"
  const writingAssistant = assistant()
  writingAssistant.provider = initial
  writingAssistant.effective = writingAssistant.defaults[initial]!
  writingAssistant.tuple = writingAssistant.effective
  status().connections.find((entry) => entry.provider === provider)!.state = state
  // No eligible menu for this key; retained provider rows must not invent a tuple.
  for (const item of status().assistants) {
    item.choices[provider] = []
    item.defaults[provider] = null
  }
  const page = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal={false} siteFolder="test-site" /></NextIntlClientProvider>
  const view = render(page())
  await chooseProvider(provider)
  const brand = provider === "anthropic" ? "Anthropic" : provider === "openai" ? "OpenAI" : "OpenRouter"
  const label = locale === "fr" ? `API ${brand}` : `${brand} API`
  // A draft says Unsaved; its disabled Model keeps the line with the provider's one action (3u).
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent((locale === "en" ? en : fr).settings.aiScreen.unsavedBadge)
  expect(within(screen.getByTestId("assistant-reason-pageCreator")).getAllByRole("link")).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ id: "pageCreator", provider }))
  writingAssistant.provider = provider
  writingAssistant.effective = { mode: "catalog", provider, model: "" }
  writingAssistant.tuple = undefined
  writingAssistant.ready = false
  view.rerender(page())
  // Saved: the badge is the provider's state, the line its one action.
  const reason = screen.getByTestId("assistant-reason-pageCreator")
  expect(screen.getByTestId("provider-pageCreator")).toHaveAttribute("aria-describedby", reason.id)
  const action = within(reason).getByRole("link")
  expect(within(reason).getAllByRole("link")).toHaveLength(1)
  expect(action).toHaveTextContent(state === "unchecked"
    ? `${locale === "en" ? "Check connection" : "Vérifier la connexion"} · ${label}`
    : locale === "en" ? `Add the ${label} key in Settings › AI › ${label}` : `Ajouter la clé ${label} dans Paramètres › IA › ${label}`)
  expect(action).toHaveAttribute("href", `?tab=${provider}-api`)
  expect(screen.getByTestId("provider-pageCreator")).toHaveTextContent(label)
  expect(writing().getByRole("button", { name: / (Model|Modèle)(: |$)/ })).toBeDisabled()
  expect(screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" })).toBeDisabled()
})

test.each(["en", "fr"] as const)("%s provider rows keep model eligibility and efforts separate for every assistant", async (locale) => {
  const ids = ["pageCreator", "translation", "help", "blockCreator"] as const
  const efforts = ["low", "medium", "high", "max"] as const
  for (const [index, id] of ids.entries()) {
    const choice: Choice = { model: "shared/model", name: "Shared model", efforts: [efforts[index]!], providerDefault: efforts[index]! }
    const exclusive: Choice = { model: `only/${id}`, name: `Only ${id}`, efforts: [], providerDefault: null }
    const tuple = { mode: "catalog", provider: "anthropic", model: choice.model, reasoning: { kind: "effort", effort: efforts[index]! } } as const
    if (id === "blockCreator") {
      const creator = mocks.creator as Creator
      creator.choices.anthropic = [choice, exclusive]
      creator.tuple = tuple
    } else {
      const item = assistant(id)
      item.choices.anthropic = [choice, exclusive]
      item.effective = tuple
      item.tuple = tuple
    }
  }
  await mount(locale)
  for (const [index, id] of ids.entries()) {
    const card = within(screen.getByTestId(`assistant-${id}`))
    fireEvent.click(card.getByRole("button", { name: / (Model|Modèle)(: |$)/ }))
    const list = within(await screen.findByTestId("model-list"))
    expect(list.getByRole("menuitemradio", { name: "Shared model" })).toBeInTheDocument()
    expect(list.getByRole("menuitemradio", { name: `Only ${id}` })).toBeInTheDocument()
    for (const other of ids.filter((other) => other !== id)) expect(list.queryByRole("menuitemradio", { name: `Only ${other}` })).not.toBeInTheDocument()
    fireEvent.click(list.getByRole("menuitemradio", { name: "Shared model" }))
    fireEvent.click(screen.getByTestId(`effort-${id}`))
    expect(screen.getAllByRole("menuitemradio").map((option) => option.textContent))
      .toEqual([expect.stringContaining((locale === "en" ? en : fr).settings.aiScreen.checks.efforts[efforts[index]!])])
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
  }
})

test.each(["en", "fr"] as const)("%s API model cooldown counts down and enables itself without another snapshot", async (locale) => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date("2026-11-26T15:00:00Z"))
    status().catalogSync!.anthropic.nextRefreshAt = Date.now() + 120_000
    await mount(locale)
    openTab("anthropic-api")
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
    expect(mocks.refreshLists).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

test.each(["en", "fr"] as const)("%s OpenRouter Luna offers exactly its declared efforts, including None", async (locale) => {
  const declared = ["none", "low", "medium", "high", "xhigh", "max"] as const
  const tuple = { mode: "catalog", provider: "openrouter", model: "openai/gpt-6-luna", reasoning: { kind: "effort", effort: "high" } } as const
  assistant().provider = "openrouter"
  assistant().effective = tuple
  assistant().tuple = tuple
  assistant().choices.openrouter = [{ model: tuple.model, name: "GPT-6 Luna", efforts: [...declared], providerDefault: null }]
  await mount(locale, { local: false })
  fireEvent.click(effort())
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  expect(screen.getAllByRole("menuitemradio").map((option) => option.textContent)).toEqual(declared.map((level) => messages.checks.efforts[level]))
  fireEvent.click(screen.getByRole("menuitemradio", { name: messages.checks.efforts.none }))
  fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ id: "pageCreator", tuple: { ...tuple, reasoning: { kind: "effort", effort: "none" } } }))
})

test("provider menu reads follow the visible pane instead of subscribing to every API provider", async () => {
  await mount("en", { local: false })
  const providersRead = () => [...new Set(mocks.queries.filter(([name]) => name === "cms/aiSettings:providerModels").map(([, args]) => (args as { provider: string }).provider))]
  expect(providersRead()).toEqual(["anthropic"])
  mocks.queries = []
  openTab("openai-api")
  expect(providersRead()).toEqual(["openai"])
  mocks.queries = []
  openTab("assistants")
  expect(providersRead()).toEqual(["anthropic"])
  expect(mocks.refreshLists).not.toHaveBeenCalled()
})

test.each(["pageCreator", "blockCreator"] as const)("%s switching back to its saved provider reads that provider's menu", async (id) => {
  await mount()
  await chooseProvider("openai", id)
  await chooseProvider("anthropic", id)
  mocks.queries = []
  const card = id === "pageCreator" ? writing() : creator()
  fireEvent.change(card.getByRole("textbox"), { target: { value: "Keep the restored provider" } })
  const read = [...new Set(mocks.queries.filter(([name]) => name === "cms/aiSettings:providerModels").map(([, args]) => (args as { provider: string }).provider))]
  expect(read).toEqual(["anthropic"])
  expect(screen.getByTestId(`provider-${id}`)).toHaveTextContent("Anthropic API")
  expect(mocks.save).not.toHaveBeenCalled()
  expect(mocks.saveCreator).not.toHaveBeenCalled()
})

test.each(["en", "fr"] as const)("%s first-run assistants have one full-width action and empty disabled dependent fields", async locale => {
  status().connections = status().connections.map(entry => ({ ...entry, state: "missing" }))
  mocks.creator = { ...creatorFixture(), tuple: undefined, saved: false }
  status().assistants = status().assistants.map(entry => ({ ...entry, providerRequired: true, saved: false, ready: false, tuple: undefined, effective: { mode: "catalog", provider: entry.provider, model: "" } }))
  // Owner run 2026-11-26: the lists were still loading when AI was turned on.
  status().catalogSync!.anthropic = { ...status().catalogSync!.anthropic, status: "running" }
  await mount(locale)
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  expect(screen.queryByTestId("no-provider-connected")).not.toBeInTheDocument()
  const placeholder = locale === "en" ? "Choose a provider" : "Choisir un fournisseur"
  for (const id of ["pageCreator", "translation", "help", "blockCreator"]) {
    const card = screen.getByTestId(`assistant-${id}`)
    const reason = within(card).getByTestId(`assistant-reason-${id}`)
    expect(reason.closest('[data-slot="card-header"]')).not.toBeNull()
    expect(within(card).getByTestId(`assistant-status-${id}`)).toHaveTextContent(locale === "en" ? "Not set up" : "Non configuré")
    expect(within(reason).queryByRole("button")).not.toBeInTheDocument()
    expect(within(reason).queryByRole("link")).not.toBeInTheDocument()
    const provider = within(card).getByTestId(`provider-${id}`)
    expect(provider).toHaveTextContent(placeholder)
    expect(within(card).getAllByRole("button", { name: new RegExp(placeholder) })).toEqual([provider])
    const title = id === "blockCreator" ? messages.blockCreator.title : messages.tasks[id as "pageCreator"].title
    // The name is the field alone; the reason is its description, with no loading word.
    const model = within(card).getByRole("button", { name: `${title} ${messages.model}` })
    expect(model).toHaveAccessibleDescription(messages.chooseProvider)
    expect(within(card).queryByText(messages.checks.checking)).not.toBeInTheDocument()
    const effort = within(card).getByTestId(`effort-${id}`)
    for (const field of [model, effort]) { expect(field).toBeDisabled(); expect(field.querySelector("span")?.textContent).toBe("") }
    for (const field of [provider, model, effort]) expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(reason.id)
    // This page is Settings › AI › Assistants: the reason names no page.
    expect(reason).toHaveTextContent(new RegExp(`^${messages.chooseProvider}$`))
  }
})

// Owner watched run 2026-11-26 (h): for about 5 s after Connected, the first list read showed a failure.
test.each(["en", "fr"] as const)("%s first OpenRouter list read shows Loading models, never Update failed or an empty search", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  Object.assign(status().connections.find((entry) => entry.provider === "openrouter")!, { everConnected: true })
  status().catalogSync!.openrouter = { status: "running", ready: false, keyRefused: false }
  mocks.models = { openrouter: [] }
  await mount(locale)
  openTab("openrouter-api")
  const models = within(screen.getByTestId("provider-models"))
  expect(models.getByTestId("models-loading")).toHaveTextContent(messages.checks.loadingModels)
  expect(screen.getByTestId("provider-models")).not.toHaveTextContent(messages.checks.updateFailed)
  expect(screen.getByTestId("provider-models")).not.toHaveTextContent(messages.checks.checkModels)
  expect(models.queryByRole("textbox")).not.toBeInTheDocument()
  expect(screen.getByTestId("provider-models")).not.toHaveTextContent(messages.picker.noneMatch.replace("{query}", ""))
  // A finished read that left no usable list is still a failure, with its action.
  status().catalogSync!.openrouter = { status: "success", ready: false, keyRefused: false, lastSuccessAt: 2 }
  cleanup()
  await mount(locale)
  openTab("openrouter-api")
  expect(screen.getByTestId("provider-models")).toHaveTextContent(messages.checks.updateFailed)
})

// Owner watched run 2026-11-26 (i): the Writing menu offered 313 OpenRouter models, the pane said 695.
// Owner decision, 2026-11-26: "yes filter by text +image only".
test.each(["en", "fr"] as const)("%s menus and the provider pane offer text and image models with the same count; a saved text-only model stays", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const textOnly = new Set(["new/low"])
  for (const entry of status().assistants) entry.choices.anthropic = entry.choices.anthropic.map((choice) => ({ ...choice, textAndImage: !textOnly.has(choice.model) }))
  assistant("help").effective = { mode: "catalog", provider: "anthropic", model: "new/low", reasoning: { kind: "effort", effort: "low" } }
  mocks.models = { anthropic: [...assistant().choices.anthropic, { model: "plain/text", name: "Plain text", efforts: ["low"], providerDefault: "low", textAndImage: false }] }
  await mount(locale)
  const count = messages.picker.textAndImageCount.replace("{count}", "3").replace("{total}", "5")
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  // Writing also needs structured output: its line names that rule and counts against the pane's N (3u).
  await waitFor(() => expect(screen.getByTestId("model-count")).toHaveTextContent(messages.picker.writePagesCount.replace("{count}", "3").replace("{total}", "3")))
  expect(within(screen.getByTestId("model-list")).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Sonnet", "Medium only", "Effortless"])
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
  // Help saved a text-only model: never replaced, still listed and checked, tagged, still Connected.
  const help = within(screen.getByTestId("assistant-help"))
  expect(help.getByRole("button", { name: new RegExp(`${messages.model}: Low only$`) })).toBeInTheDocument()
  expect(screen.getByTestId("assistant-status-help")).toHaveTextContent(messages.assistantActive)
  fireEvent.click(help.getByRole("button", { name: new RegExp(`${messages.model}: Low only$`) }))
  const saved = await screen.findByRole("menuitemradio", { name: new RegExp(`^Low only${messages.picker.textOnly}`) })
  expect(saved).toHaveAttribute("aria-checked", "true")
  await waitFor(() => expect(screen.getByTestId("model-count")).toHaveTextContent(count))
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
  openTab("anthropic-api")
  await waitFor(() => expect(screen.getByTestId("provider-model-count")).toHaveTextContent(messages.picker.paneCount.replace("{count}", "3").replace("{total}", "5")))
  expect(screen.getByTestId("provider-model-list")).not.toHaveTextContent("Plain text")
  expect(mocks.save).not.toHaveBeenCalled()
})

// Owner watched run 2026-11-26 (l): the French screen-reader summary ended in "· none".
test.each(["en", "fr"] as const)("%s the assistant summary names the effort in the screen's language", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  assistant().effective = { ...assistant().effective, reasoning: { kind: "effort", effort: "none" } } as Assistant["effective"]
  assistant("help").effective = { ...assistant("help").effective, reasoning: { kind: "effort", effort: "xhigh" } } as Assistant["effective"]
  await mount(locale)
  expect(screen.getByTestId("top-line-pageCreator").textContent).toMatch(new RegExp(` · ${messages.checks.efforts.none}$`))
  expect(screen.getByTestId("top-line-help").textContent).toMatch(new RegExp(` · ${messages.checks.efforts.xhigh}$`))
  expect(screen.getByTestId("top-line-pageCreator")).toHaveClass("sr-only")
})

// Owner watched run 2026-11-26 (k): French action links said « Réglages » beside « Paramètres ».
test("every French AI action names Paramètres, as the sidebar and page title do", () => {
  const strings: string[] = []
  const walk = (value: unknown) => { if (typeof value === "string") strings.push(value); else if (value && typeof value === "object") Object.values(value).forEach(walk) }
  walk(fr)
  expect(fr.sidebar.nav.settings).toBe("Paramètres")
  expect(strings.filter((text) => /Réglages\s*›/.test(text))).toEqual([])
  expect(strings.filter((text) => /Paramètres › IA/.test(text)).length).toBeGreaterThan(10)
})

// Owner watched run 2026-11-26 (j): the menu footer said "15:04" beside "3:04 PM" elsewhere.
test.each(["en", "fr"] as const)("%s the Model menu footer uses the screen's time format", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const today = new Date()
  today.setHours(15, 4, 0, 0)
  status().catalogSync!.anthropic = { ...status().catalogSync!.anthropic, lastSuccessAt: today.getTime() }
  await mount(locale)
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  const footer = await screen.findByTestId("lists-updated")
  expect(footer).toHaveTextContent(new Intl.DateTimeFormat(locale, { timeZone: "America/Toronto", timeStyle: "short", hourCycle: "h23" }).format(today))
})

// Owner, 2026-11-26: "also filter by model age descending.. we need to scroll in the list to see all claude models".
test.each(["en", "fr"] as const)("%s Model menu lists favourites first, each group newest first by the provider's date", async (locale) => {
  const day = 86_400_000
  const row = (model: string, name: string, releasedAt?: number) => ({ model, name, efforts: ["low", "medium", "high"] as Choice["efforts"], providerDefault: "high" as const, ...(releasedAt === undefined ? {} : { releasedAt }) })
  for (const entry of status().assistants) entry.choices.anthropic = [
    row("claude-haiku-4-5", "Claude Haiku 4.5", 100 * day),
    row("claude-undated", "Claude Undated"),
    row("claude-opus-5-5", "Claude Opus 5.5", 300 * day),
    row("claude-sonnet-5-5", "Claude Sonnet 5.5", 290 * day),
    row("claude-opus-4-8", "Claude Opus 4.8", 200 * day),
  ]
  assistant().effective = { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "high" } }
  localStorage.setItem("formulacms.ai.model-favourites.v1", JSON.stringify({ anthropic: ["claude-haiku-4-5", "claude-opus-4-8"] }))
  await mount(locale)
  fireEvent.click(writing().getByRole("button", { name: /Claude Sonnet 5\.5$/ }))
  const menu = within(await screen.findByTestId("model-list"))
  expect(menu.getAllByRole("menuitemradio").map((item) => item.textContent))
    .toEqual(["Claude Opus 4.8", "Claude Haiku 4.5", "Claude Opus 5.5", "Claude Sonnet 5.5", "Claude Undated"])
})

// Owner run 2026-11-26: the badge said Connected before Save.
test.each(["en", "fr"] as const)("%s badge follows the saved choice; Unsaved changes sits beside Save until it is saved", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const first = assistant()
  first.providerRequired = true
  first.saved = false
  first.effective = { mode: "catalog", provider: "anthropic", model: "" }
  await mount(locale)
  const badge = () => screen.getByTestId("assistant-status-pageCreator")
  const save = () => screen.getByRole("button", { name: messages.save })
  expect(badge()).toHaveTextContent(messages.words.notSetUp)
  expect(screen.queryByTestId("ai-unsaved")).not.toBeInTheDocument()
  await chooseProvider("anthropic")
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Sonnet" }))
  // The draft is complete, but nothing is saved yet: the card says Unsaved (3u).
  expect(badge()).toHaveTextContent(messages.unsavedBadge)
  expect(screen.getByTestId("ai-unsaved")).toHaveTextContent(messages.unsavedChanges)
  expect(save()).toHaveAccessibleDescription(messages.unsavedChanges)
  mocks.save.mockImplementation(async ({ tuple }) => { Object.assign(first, { providerRequired: false, saved: true, effective: tuple, tuple }) })
  fireEvent.click(save())
  await waitFor(() => expect(screen.queryByTestId("ai-unsaved")).not.toBeInTheDocument())
  expect(badge()).toHaveTextContent(messages.assistantActive)
  await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent(messages.saved))
})

test.each(["en", "fr"] as const)("%s refused saved provider keeps readable saved model and effort in aligned fields", async locale => {
  const saved = assistant()
  saved.effective = { mode: "catalog", provider: "openai", model: "gpt-6.1-sol", reasoning: { kind: "effort", effort: "high" } }
  saved.provider = "openai"
  saved.saved = true
  status().connections.find(entry => entry.provider === "openai")!.state = "missing"
  saved.choices.openai = []
  await mount(locale)
  const card = screen.getByTestId("assistant-pageCreator")
  expect(within(card).getByTestId("provider-pageCreator")).toHaveTextContent(locale === "en" ? "OpenAI API" : "API OpenAI")
  expect(within(card).getByRole("button", { name: /Model: GPT-6.1 Sol|Modèle: GPT-6.1 Sol/ })).toBeDisabled()
  expect(within(card).getByTestId("effort-pageCreator")).toBeDisabled()
  expect(within(card).getByTestId("effort-pageCreator")).toHaveTextContent(locale === "en" ? "High" : "Élevé")
  expect(within(card).getByTestId("assistant-reason-pageCreator")).toHaveTextContent(locale === "en" ? "Add the OpenAI API key in Settings › AI › OpenAI API" : "Ajouter la clé API OpenAI dans Paramètres › IA › API OpenAI")
})

// Batch 3u (perf): a long list shows favourites plus the first 50 matches, and
// says so; the pane and the menu give the same N for the same filter.
test.each(["en", "fr"] as const)("%s long lists show favourites plus the first 50 matches with an honest cap line; search reaches every row", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const rows = Array.from({ length: 119 }, (_, index) => ({ model: `bulk/m${index}`, name: `Bulk ${index}`, efforts: ["low"], providerDefault: "low", releasedAt: 1_000_000 - index }))
  for (const entry of status().assistants) entry.choices.anthropic = [...entry.choices.anthropic.slice(0, 1).map((choice) => ({ ...choice, releasedAt: 1 })), ...rows] as Choice[]
  mocks.models = { anthropic: assistant("help").choices.anthropic }
  localStorage.setItem("formulacms.ai.model-favourites.v1", JSON.stringify({ anthropic: ["bulk/m118"] }))
  await mount(locale)
  const cap = (shown: number, count: number) => messages.picker.capped.replace("{shown}", String(shown)).replace("{count}", String(count))
  fireEvent.click(within(screen.getByTestId("assistant-help")).getByRole("button", { name: new RegExp(`^${messages.tasks.help.title} ${messages.model}`) }))
  const menu = within(await screen.findByTestId("model-list"))
  const names = menu.getAllByRole("menuitemradio").map((item) => item.textContent)
  // 50 rows in all: the favourite first, then the newest; the saved Sonnet (oldest) stays visible.
  expect(names).toHaveLength(51)
  expect(names[0]).toMatch(/^Bulk 118/)
  expect(names.slice(1, 3)).toEqual(["Bulk 0", "Bulk 1"])
  expect(names.at(-1)).toMatch(/^Sonnet/)
  expect(screen.getByTestId("model-cap")).toHaveTextContent(cap(51, 120))
  fireEvent.change(screen.getByRole("textbox", { name: messages.picker.searchPlaceholder.replace("{count}", "120") }), { target: { value: "Bulk 117" } })
  expect(menu.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Bulk 117"])
  expect(screen.queryByTestId("model-cap")).not.toBeInTheDocument()
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  openTab("anthropic-api")
  expect(within(screen.getByTestId("provider-model-list")).getAllByRole("listitem")).toHaveLength(50)
  expect(screen.getByTestId("provider-model-cap")).toHaveTextContent(cap(50, 120))
})

test.each(["en", "fr"] as const)("%s count chain: the pane says N models and how many accept text and images; Translation counts against N; Writing counts against the pane's text and image count", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  for (const entry of status().assistants) entry.choices.anthropic = entry.choices.anthropic.map((choice) => ({ ...choice, textAndImage: choice.model !== "new/low" }))
  // Translation offers one more text and image model than Writing (Writing needs structured output).
  assistant("translation").choices.anthropic = [...assistant("translation").choices.anthropic, { model: "plain/translator", name: "Translator", efforts: ["low"], providerDefault: "low", textAndImage: true }] as Choice[]
  mocks.models = { anthropic: assistant("translation").choices.anthropic }
  await mount(locale)
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  await waitFor(() => expect(screen.getByTestId("model-count")).toHaveTextContent(messages.picker.writePagesCount.replace("{count}", "3").replace("{total}", "4")))
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
  fireEvent.click(within(screen.getByTestId("assistant-translation")).getByRole("button", { name: new RegExp(`^${messages.tasks.translation.title} ${messages.model}`) }))
  await waitFor(() => expect(screen.getByTestId("model-count")).toHaveTextContent(messages.picker.textAndImageCount.replace("{count}", "4").replace("{total}", "5")))
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  await waitFor(() => expect(screen.queryByTestId("model-list")).not.toBeInTheDocument())
  openTab("anthropic-api")
  await waitFor(() => expect(screen.getByTestId("provider-model-count")).toHaveTextContent(messages.picker.paneCount.replace("{count}", "4").replace("{total}", "5")))
  // Plain words only: the technical rule is never visible (3v).
  expect(document.body.textContent).not.toMatch(/structured|structurée/i)
})

test("a provider that is not Ready is not read for the Assistants cards; its card keeps the saved model's name", async () => {
  status().connections = status().connections.map((connection) => connection.provider === "openrouter" ? { ...connection, state: "missing" } : connection)
  const saved = { mode: "catalog", provider: "openrouter", model: "new/provider-default", reasoning: { kind: "effort", effort: "medium" } } as const
  Object.assign(assistant("translation"), { provider: "openrouter", effective: saved, tuple: saved, effectiveName: "Provider default" })
  await mount()
  const read = (provider: string) => mocks.queries.some(([name, args]) => name === "cms/aiSettings:providerModels" && (args as { provider: string }).provider === provider)
  expect(read("anthropic")).toBe(true)
  expect(read("openrouter")).toBe(false)
  expect(within(screen.getByTestId("assistant-translation")).getByRole("button", { name: /Model: Provider default$/ })).toBeInTheDocument()
})

// Coordinator, 2026-11-26: one state and one action per card.
test.each(["en", "fr"] as const)("%s a card with unsaved changes says Unsaved and hides its line until Save; after Save its badge is the state and its line the one action", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const next = { mode: "catalog", provider: "anthropic", model: "new/medium", reasoning: { kind: "effort", effort: "medium" } } as const
  mocks.save.mockImplementation(async () => { Object.assign(assistant(), { effective: next, tuple: next }) })
  await mount(locale)
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(messages.assistantActive)
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Medium only/ }))
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(messages.unsavedBadge)
  expect(screen.getByTestId("assistant-status-pageCreator")).toHaveAttribute("data-tone", "off")
  expect(screen.queryByTestId("assistant-reason-pageCreator")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: messages.save }))
  await waitFor(() => expect(screen.getByTestId("assistant-status-pageCreator")).toHaveTextContent(messages.assistantActive))
  // Saved and healthy: no action is needed, so no line (review 9).
  expect(screen.queryByTestId("assistant-reason-pageCreator")).not.toBeInTheDocument()
})

test.each(["en", "fr"] as const)("%s a saved provider without a model: the badge is the state, the line the action, never the same words", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const empty = { mode: "catalog", provider: "anthropic", model: "" } as const
  Object.assign(assistant("translation"), { effective: empty, tuple: empty })
  await mount(locale)
  // Batch 3x: the badge is the assistant's state, never Connected without a saved model.
  expect(screen.getByTestId("assistant-status-translation")).toHaveTextContent(new RegExp(`^${messages.noModelBadge}$`))
  expect(screen.getByTestId("assistant-status-translation")).toHaveAttribute("data-tone", "warn")
  const line = screen.getByTestId("assistant-reason-translation")
  expect(line.textContent).toBe(messages.recovery.chooseModelShort)
  for (const id of ["pageCreator", "translation", "help", "blockCreator"]) {
    const badge = screen.queryByTestId(`assistant-status-${id}`)?.textContent ?? ""
    const reason = screen.queryByTestId(`assistant-reason-${id}`)
    if (badge && reason && !reason.classList.contains("sr-only")) expect(reason.textContent, id).not.toContain(badge)
  }
})

// Review 9 P3: the saved row inside the first 50 takes a slot, so the menu and
// the pane say the same "Showing 50 of N".
test.each(["en", "fr"] as const)("%s a saved model inside the first 50: the menu shows 50 rows and the pane's N", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const rows = Array.from({ length: 120 }, (_, index) => ({ model: `bulk/m${index}`, name: `Bulk ${index}`, efforts: ["low"], providerDefault: "low", releasedAt: 1_000_000 - index }))
  for (const entry of status().assistants) entry.choices.anthropic = rows as Choice[]
  assistant("help").effective = { mode: "catalog", provider: "anthropic", model: "bulk/m3", reasoning: { kind: "effort", effort: "low" } }
  mocks.models = { anthropic: assistant("help").choices.anthropic }
  await mount(locale)
  const cap = messages.picker.capped.replace("{shown}", "50").replace("{count}", "120")
  fireEvent.click(within(screen.getByTestId("assistant-help")).getByRole("button", { name: new RegExp(`^${messages.tasks.help.title} ${messages.model}`) }))
  const menu = within(await screen.findByTestId("model-list"))
  expect(menu.getAllByRole("menuitemradio")).toHaveLength(50)
  expect(screen.getByTestId("model-cap")).toHaveTextContent(cap)
  fireEvent.keyDown(screen.getByTestId("model-list"), { key: "Escape" })
  openTab("anthropic-api")
  expect(screen.getByTestId("provider-model-cap")).toHaveTextContent(cap)
})

// Review 9 P3: while the whole list is still loading, an API menu already
// offers only text and image models, and says no count until it knows one.
test.each(["en", "fr"] as const)("%s an API menu filters text-only models while the list is loading", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  for (const entry of status().assistants) entry.choices.anthropic = [...entry.choices.anthropic, { ...entry.choices.anthropic[0]!, model: "plain/text", name: "Plain text", textAndImage: false }]
  mocks.models = "loading" as never
  await mount(locale)
  fireEvent.click(within(screen.getByTestId("assistant-translation")).getByRole("button", { name: new RegExp(`^${messages.tasks.translation.title} ${messages.model}`) }))
  const menu = within(await screen.findByTestId("model-list"))
  expect(menu.getAllByRole("menuitemradio").map((item) => item.textContent)).not.toContainEqual(expect.stringContaining("Plain text"))
  expect(screen.queryByTestId("model-count")).not.toBeInTheDocument()
})

// Batch 3x (owner, 2026-11-26): choosing an API provider fills that card's
// Model and Effort: Sol or Luna by name, newest version; OpenRouter by price
// (lib/ai/default-model.ts); the lowest effort. Save keeps them.
test.each(["en", "fr"] as const)("%s choosing an API provider fills that card's tier model at the lowest effort; OpenRouter ranks by price", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const openai = [
    { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: ["low", "high"], providerDefault: "low" },
    { model: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], providerDefault: "medium" },
    { model: "gpt-6-luna", name: "GPT-6 Luna", efforts: ["low", "high"], providerDefault: "high" },
  ]
  const openrouter = [
    { model: "or/a", name: "Router A", efforts: ["medium", "high"], providerDefault: "high", costPerM: 10 },
    { model: "or/b", name: "Router B", efforts: ["low"], providerDefault: "low", costPerM: 1 },
    { model: "or/c", name: "Router C", efforts: ["low", "high"], providerDefault: "high", costPerM: 5 },
  ]
  for (const entry of status().assistants) Object.assign(entry.choices, { openai, openrouter })
  status().connections.forEach((connection) => { connection.state = "connected" })
  await mount(locale)
  const shown = (id: string) => within(screen.getByTestId(`assistant-${id}`)).getByRole("button", { name: new RegExp(`^${messages.tasks[id as "pageCreator"].title} ${messages.model}`) })
  await chooseProvider("openai", "pageCreator")
  await waitFor(() => {
    expect(shown("pageCreator")).toHaveTextContent("GPT-6.2 Sol")
    expect(effort("pageCreator")).toHaveTextContent(messages.checks.efforts.low)
  })
  await chooseProvider("openai", "help")
  await waitFor(() => {
    expect(shown("help")).toHaveTextContent("GPT-6 Luna")
    expect(effort("help")).toHaveTextContent(messages.checks.efforts.low)
  })
  await chooseProvider("openrouter", "pageCreator")
  await waitFor(() => expect(shown("pageCreator")).toHaveTextContent("Router C"))
  await chooseProvider("openrouter", "translation")
  await waitFor(() => expect(shown("translation")).toHaveTextContent("Router B"))
  await waitFor(() => expect(screen.getByRole("button", { name: messages.save })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: messages.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: { mode: "catalog", provider: "openrouter", model: "or/c", reasoning: { kind: "effort", effort: "low" } } }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "help", tuple: { mode: "catalog", provider: "openai", model: "gpt-6-luna", reasoning: { kind: "effort", effort: "low" } } }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "translation", tuple: { mode: "catalog", provider: "openrouter", model: "or/b", reasoning: { kind: "effort", effort: "low" } } }))
})

// Batch 3x item 4: a new site presets nothing; a provider without a key fills nothing.
test.each(["en", "fr"] as const)("%s a provider that is not set up fills no model", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  status().connections.find((connection) => connection.provider === "openai")!.state = "missing"
  for (const entry of status().assistants) entry.choices.openai = [{ model: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low"], providerDefault: "low" }]
  await mount(locale)
  await chooseProvider("openai", "pageCreator")
  const button = writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) })
  expect(button).toBeDisabled()
  expect(button).not.toHaveTextContent("GPT-6.2 Sol")
})

// Owner, 2026-11-26: "leave free in openrouter models, owner can use them free
// of cost". A free model stays in the menu and the pane, labelled Free; its
// limits are only in the hidden description; choosing it saves like any
// other; the first model filled in is never free (lib/ai/default-model.test.ts).
test.each(["en", "fr"] as const)("%s a free OpenRouter model stays in the menu and the pane with its Free label and hidden limits, and saves like any other", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const openrouter = [
    { model: "or/paid", name: "Router paid", efforts: ["low", "high"], providerDefault: "high", costPerM: 5 },
    { model: "or/gift:free", name: "Router gift", efforts: ["low", "high"], providerDefault: "high", costPerM: 0 },
  ]
  for (const entry of status().assistants) entry.choices.openrouter = openrouter as never
  await mount(locale)
  await chooseProvider("openrouter", "pageCreator")
  // The first model filled in skips the free one.
  await waitFor(() => expect(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) })).toHaveTextContent("Router paid"))
  fireEvent.click(writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) }))
  const free = await screen.findByRole("menuitemradio", { name: new RegExp(`^Router gift.*${messages.picker.free}`) })
  expect(free).toHaveAccessibleDescription(messages.picker.freeLimits)
  expect(free).not.toHaveTextContent(messages.picker.freeLimits)
  expect(screen.getByRole("menuitemradio", { name: /^Router paid/ })).not.toHaveTextContent(messages.picker.free)
  fireEvent.click(free)
  fireEvent.click(screen.getByRole("button", { name: messages.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", tuple: { mode: "catalog", provider: "openrouter", model: "or/gift:free", reasoning: { kind: "effort", effort: "high" } } }))
  openTab("openrouter-api")
  const pane = screen.getByTestId("provider-model-list")
  expect(within(pane).getByText("Router gift").closest("li")).toHaveTextContent(messages.picker.free)
})

// Review 10 (both reviewers): the first model comes from the provider's live
// list, read once the provider is chosen, never from the status read's short
// list; it waits while that list loads or refreshes.
test.each(["en", "fr"] as const)("%s choosing a provider waits for its live list, then fills from it; a model the owner picked is never replaced", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const short = [{ model: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: ["low", "high"], providerDefault: "low" }] as Choice[]
  for (const entry of status().assistants) entry.choices.openai = short
  ;(mocks.creator as Creator).choices.openai = short
  // Live rows no status list has: every card's choice.
  const everyCard = (choice: object) => ({ ...choice, assistantChoices: Object.fromEntries(["pageCreator", "translation", "help", "blockCreator"].map((id) => [id, choice])) })
  const live = (extra: object[] = []) => ({ openai: [
    { model: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low", "medium", "high"], providerDefault: "medium", releasedAt: 2 },
    { model: "gpt-6-luna", name: "GPT-6 Luna", efforts: ["low", "high"], providerDefault: "low", releasedAt: 1 },
    ...extra,
  ].map(everyCard) })
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === "en" ? en : fr}><SettingsAiScreen isLocal localKeys={{ anthropic: true, openai: true, openrouter: false }} siteFolder="/site" /></NextIntlClientProvider>
  const titles = { help: messages.tasks.help.title, pageCreator: messages.tasks.pageCreator.title, blockCreator: messages.blockCreator.title }
  const field = (id: keyof typeof titles) => within(screen.getByTestId(`assistant-${id}`)).getByRole("button", { name: new RegExp(`^${titles[id]} ${messages.model}`) })
  mocks.models = "loading"
  const view = render(client())
  await chooseProvider("openai", "help")
  await chooseProvider("openai", "blockCreator")
  // Writing goes to OpenAI and back to its saved Anthropic choice before the list arrives.
  await chooseProvider("openai", "pageCreator")
  await chooseProvider("anthropic", "pageCreator")
  for (const id of ["help", "blockCreator"] as const) {
    expect(field(id)).toBeDisabled()
    expect(field(id)).not.toHaveTextContent(/Sol|Luna/)
    expect(document.getElementById(`assistant-model-pending-${id}`)).toHaveTextContent(messages.checks.checking)
  }
  // The list arrives while it is still being refreshed: still waiting.
  status().catalogSync!.openai = { ...status().catalogSync!.openai, status: "running" }
  mocks.models = live()
  view.rerender(client())
  expect(field("help")).not.toHaveTextContent(/Sol|Luna/)
  status().catalogSync!.openai = { ...status().catalogSync!.openai, status: "success" }
  view.rerender(client())
  expect(field("help")).toHaveTextContent("GPT-6 Luna")
  expect(effort("help")).toHaveTextContent(messages.checks.efforts.low)
  expect(field("blockCreator")).toHaveTextContent("GPT-6.2 Sol")
  expect(effort("blockCreator")).toHaveTextContent(messages.checks.efforts.low)
  expect(field("pageCreator")).toHaveTextContent("Sonnet")
  // The owner picks a model; a later list never replaces it.
  fireEvent.click(field("help"))
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /^GPT-6\.2 Sol/ }))
  await waitFor(() => expect(field("help")).toHaveTextContent("GPT-6.2 Sol"))
  mocks.models = live([{ model: "gpt-6.1-luna", name: "GPT-6.1 Luna", efforts: ["low"], providerDefault: "low", releasedAt: 3 }])
  view.rerender(client())
  expect(field("help")).toHaveTextContent("GPT-6.2 Sol")
  expect(field("blockCreator")).toHaveTextContent("GPT-6.2 Sol")
  expect(field("pageCreator")).toHaveTextContent("Sonnet")
  fireEvent.click(screen.getByRole("button", { name: messages.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "help", tuple: { mode: "catalog", provider: "openai", model: "gpt-6.2-sol", reasoning: { kind: "effort", effort: "medium" } } }))
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith(expect.objectContaining({ tuple: { mode: "catalog", provider: "openai", model: "gpt-6.2-sol", reasoning: { kind: "effort", effort: "low" } } })))
})

// Review 10: a saved provider without a model is not a choice. Coming back to
// it fills the card like a provider it has not saved.
test.each(["en", "fr"] as const)("%s coming back to a saved provider that has no model fills its tier model", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const empty = { mode: "catalog", provider: "anthropic", model: "" } as const
  Object.assign(assistant("translation"), { effective: empty, tuple: empty })
  assistant("translation").choices.anthropic = [...assistant("translation").choices.anthropic, { model: "claude-haiku-5-5", name: "Claude Haiku 5.5", efforts: ["low", "high"], providerDefault: "high" }] as Choice[]
  await mount(locale)
  await chooseProvider("openai", "translation")
  await chooseProvider("anthropic", "translation")
  await waitFor(() => expect(within(screen.getByTestId("assistant-translation")).getByRole("button", { name: new RegExp(`^${messages.tasks.translation.title} ${messages.model}`) })).toHaveTextContent("Claude Haiku 5.5"))
  await waitFor(() => expect(effort("translation")).toHaveTextContent(messages.checks.efforts.low))
  fireEvent.click(screen.getByRole("button", { name: messages.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "translation", tuple: { mode: "catalog", provider: "anthropic", model: "claude-haiku-5-5", reasoning: { kind: "effort", effort: "low" } } }))
})

// Review 10: when no model fits (only free ones), Model stays empty and the
// card's line is the one action, Choose a model.
test.each(["en", "fr"] as const)("%s when no model fits, Model stays empty and the line says Choose a model", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  for (const entry of status().assistants) entry.choices.openrouter = [{ model: "or/gift:free", name: "Router gift", efforts: ["low"], providerDefault: "low", costPerM: 0 }] as never
  await mount(locale)
  await chooseProvider("openrouter", "pageCreator")
  const field = writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}`) })
  expect(field).toBeEnabled()
  expect(field.querySelector("span")?.textContent).toBe("")
  expect(screen.getByTestId("assistant-reason-pageCreator")).toHaveTextContent(new RegExp(`^${messages.recovery.chooseModelShort}$`))
})

// Review 10: a saved text-only row is listed but counted on neither side of
// the cap line, like the pane.
test.each(["en", "fr"] as const)("%s a saved text-only model outside the first 50: the cap line counts only text and image rows", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const rows = Array.from({ length: 120 }, (_, index) => ({ model: `bulk/m${index}`, name: `Bulk ${index}`, efforts: ["low"], providerDefault: "low", releasedAt: 1_000_000 - index }))
  const plain = { model: "bulk/plain", name: "Plain text", efforts: ["low"], providerDefault: "low", releasedAt: 1, textAndImage: false }
  for (const entry of status().assistants) entry.choices.anthropic = [...rows, plain] as Choice[]
  assistant("help").effective = { mode: "catalog", provider: "anthropic", model: "bulk/plain", reasoning: { kind: "effort", effort: "low" } }
  mocks.models = { anthropic: assistant("help").choices.anthropic }
  await mount(locale)
  fireEvent.click(within(screen.getByTestId("assistant-help")).getByRole("button", { name: new RegExp(`^${messages.tasks.help.title} ${messages.model}`) }))
  const menu = within(await screen.findByTestId("model-list"))
  expect(menu.getAllByRole("menuitemradio")).toHaveLength(51)
  expect(menu.getAllByRole("menuitemradio").at(-1)).toHaveTextContent(/^Plain text/)
  expect(screen.getByTestId("model-cap")).toHaveTextContent(messages.picker.capped.replace("{shown}", "50").replace("{count}", "120"))
})

// Review 10: a saved free model says Free on the closed Model field too, with
// its limits for screen readers, as in the menu row.
test.each(["en", "fr"] as const)("%s a saved free model shows its Free label on the closed Model field", async (locale) => {
  const messages = (locale === "en" ? en : fr).settings.aiScreen
  const openrouter = [
    { model: "or/paid", name: "Router paid", efforts: ["low", "high"], providerDefault: "high", costPerM: 5 },
    { model: "or/gift:free", name: "Router gift", efforts: ["low", "high"], providerDefault: "high", costPerM: 0 },
  ]
  for (const entry of status().assistants) entry.choices.openrouter = openrouter as never
  const saved = { mode: "catalog", provider: "openrouter", model: "or/gift:free", reasoning: { kind: "effort", effort: "high" } } as const
  Object.assign(assistant("pageCreator"), { provider: "openrouter", effective: saved, tuple: saved })
  await mount(locale)
  const field = writing().getByRole("button", { name: new RegExp(`^${messages.tasks.pageCreator.title} ${messages.model}: Router gift ${messages.picker.free}$`) })
  expect(field).toHaveTextContent(messages.picker.free)
  expect(field).toHaveAccessibleDescription(expect.stringContaining(messages.picker.freeLimits))
  expect(within(screen.getByTestId("assistant-help")).getByRole("button", { name: new RegExp(`^${messages.tasks.help.title} ${messages.model}`) })).not.toHaveTextContent(messages.picker.free)
})

// Review 11: every card keeps its whole provider-selection draft until the
// live list can fill it. Save cannot discard the intent during loading/sync.
test.each((['en', 'fr'] as const).flatMap(locale =>
  (['loading', 'syncing'] as const).flatMap(state =>
    (['pageCreator', 'translation', 'help', 'blockCreator'] as const).map(id => ({ locale, state, id })))))
('review 11 $locale $id blocks Save while $state, then saves the filled tuple', async ({ locale, state, id }) => {
  const words = (locale === 'en' ? en : fr).settings.aiScreen
  const client = () => <NextIntlClientProvider timeZone="America/Toronto" formats={adminDateTimeFormats({ clock: "h23", dateStyle: "medium" })} locale={locale} messages={locale === 'en' ? en : fr}><SettingsAiScreen isLocal localKeys={{ anthropic: true, openai: true, openrouter: false }} siteFolder="/site" /></NextIntlClientProvider>
  const everyCard = (choice: object) => ({ ...choice, assistantChoices: Object.fromEntries(['pageCreator', 'translation', 'help', 'blockCreator'].map(card => [card, choice])) })
  const live = { openai: [
    { model: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', efforts: ['low', 'medium'], providerDefault: 'medium', releasedAt: 2 },
    { model: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['low', 'high'], providerDefault: 'high', releasedAt: 1 },
  ].map(everyCard) }
  mocks.models = state === 'loading' ? 'loading' : live
  if (state === 'syncing') status().catalogSync!.openai = { ...status().catalogSync!.openai, status: 'running' }
  const view = render(client())
  await chooseProvider('openai', id)
  const model = () => within(screen.getByTestId(`assistant-${id}`)).getByRole('button', { name: / (Model|Modèle)(: |$)/ })
  const save = screen.getByRole('button', { name: words.save })
  expect(model()).toBeDisabled()
  expect(model()).not.toHaveTextContent(/Sol|Luna/)
  expect(document.getElementById(`assistant-model-pending-${id}`)).toHaveTextContent(words.checks.checking)
  expect(save).toBeDisabled()
  fireEvent.click(save)
  expect(mocks.save).not.toHaveBeenCalled()
  expect(mocks.saveCreator).not.toHaveBeenCalled()
  mocks.models = live
  status().catalogSync!.openai = { ...status().catalogSync!.openai, status: 'success' }
  view.rerender(client())
  const middle = id === 'pageCreator' || id === 'blockCreator'
  expect(model()).toBeEnabled()
  expect(model()).toHaveTextContent(middle ? 'GPT-6.2 Sol' : 'GPT-6 Luna')
  expect(effort(id)).toHaveTextContent(words.checks.efforts.low)
  expect(save).toBeEnabled()
  fireEvent.click(save)
  const tuple = { mode: 'catalog', provider: 'openai', model: middle ? 'gpt-6.2-sol' : 'gpt-6-luna', reasoning: { kind: 'effort', effort: 'low' } }
  if (id === 'blockCreator') {
    await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith({ tuple }))
    expect(mocks.save).not.toHaveBeenCalled()
  } else {
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id, tuple }))
    expect(mocks.saveCreator).not.toHaveBeenCalled()
  }
  await waitFor(() => expect(save).toBeDisabled())
})

// Review r227: editing instructions must not re-admit an unchanged saved model.
test.each((["en", "fr"] as const).flatMap(locale => ([false, true] as const).map(reset => ({ locale, reset }))))("r227 $locale Block creator instructions-only reset=$reset keeps an unavailable tuple", async ({ locale, reset }) => {
  const data = { ...creatorFixture(), instructions: "Saved words" }
  data.choices.anthropic = []
  mocks.creator = data
  mocks.saveCreator.mockImplementation(async (args: { tuple?: unknown; instructions?: string }) => {
    if (args.tuple) throw new ConvexError("AI_MODEL_UNAVAILABLE")
    mocks.creator = { ...data, instructions: args.instructions }
  })
  await mount(locale)
  const words = (locale === "en" ? en : fr).settings.aiScreen
  if (reset) fireEvent.click(creator().getByRole("button", { name: words.reset }))
  else fireEvent.change(creator().getByRole("textbox"), { target: { value: "Keep instructions independent" } })
  fireEvent.click(screen.getByRole("button", { name: words.save }))
  await waitFor(() => expect(mocks.saveCreator).toHaveBeenCalledWith(reset ? { instructions: "" } : { instructions: "Keep instructions independent" }))
  await waitFor(() => expect(screen.getByTestId("ai-saved")).toHaveTextContent(words.saved))
  expect(mocks.success).not.toHaveBeenCalled()
  expect((mocks.creator as Creator).tuple).toEqual(data.tuple)
  expect((mocks.creator as Creator).instructions).toBe(reset ? "" : "Keep instructions independent")
  expect(mocks.error).not.toHaveBeenCalled()
})

// L3a: changing the admin language changes only Reset's unsaved offer.
test.each((["en", "fr"] as const).flatMap(locale => [undefined, "", "Saved owner words"].map(saved => ({ locale, saved }))))("L3a $locale displays only saved instructions ($saved) and Reset stays unsaved", async ({ locale, saved }) => {
  assistant().instructions = saved
  await mount(locale)
  const input = writing().getByRole("textbox")
  expect(input).toHaveValue(saved ?? "")
  fireEvent.click(writing().getByRole("button", { name: locale === "fr" ? fr.settings.aiScreen.reset : en.settings.aiScreen.reset }))
  expect(input).toHaveValue(PAGE_CREATOR_OFFERS[locale])
  expect(mocks.save).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "" } })
  fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? fr.settings.aiScreen.save : en.settings.aiScreen.save }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ id: "pageCreator", instructions: "" }))
})
