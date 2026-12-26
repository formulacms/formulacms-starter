import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest"

// The local job server actions are fakes: the screens decide the route.
/** Page stands in for a type without AI page creation for one test. */
function withoutAiPageCreation(withoutAi: boolean, run: () => void) {
  if (withoutAi) {
    const capabilities = contentTypeDefs.page.capabilities as { aiPageCreation: boolean }
    capabilities.aiPageCreation = false
    onTestFinished(() => {
      capabilities.aiPageCreation = true
    })
  }
  run()
}

vi.mock("@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions", () => ({
  startLocalPageJob: vi.fn(),
  resumeLocalPageJob: vi.fn(),
  generatePageOutlineLocal: vi.fn(),
}))
import en from "../../../messages/admin/en.json"
import fr from "../../../messages/admin/fr.json"
import { startLocalPageJob, resumeLocalPageJob, generatePageOutlineLocal } from "@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions"
import { CONTENT_TYPES, contentTypeDefs, type ContentType } from "@/convex/lib/contentTypes"
import type { AdminAiWritingNewPageHostResult } from "../contributions/ai-writing"
import type { ModuleGate } from "../module-gate"
import { NewPageWritingSlot } from "./new-page-participant"

const mocks = vi.hoisted(() => ({
  gate: { state: "on" } as ModuleGate,
  data: {} as Record<string, unknown>,
  queryNames: [] as string[],
  calls: {} as Record<string, ReturnType<typeof vi.fn>>,
  results: [] as unknown[],
  push: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  confirm: vi.fn(),
}))

vi.mock("convex/react", async () => {
  const { withQueryExperimental } = await import("@/test-utils/convex-query-experimental")
  const callable = (reference: unknown) => {
    const name = getFunctionName(reference as never)
    return (mocks.calls[name] ??= vi.fn())
  }
  return withQueryExperimental({
    useQueries: (request: Record<string, { query: unknown }>) =>
      Object.fromEntries(
        Object.entries(request).map(([key, { query }]) => {
          const name = getFunctionName(query as never)
          mocks.queryNames.push(name)
          return [key, mocks.data[name]]
        })
      ),
    useQuery: (reference: unknown, args: unknown) => {
      if (args === "skip") return undefined
      const name = getFunctionName(reference as never)
      mocks.queryNames.push(name)
      return mocks.data[name]
    },
    useMutation: callable,
    useAction: callable,
  })
})
vi.mock("../admin-module-state-provider", () => ({
  useModuleGate: () => mocks.gate,
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
}))

const AI_QUERY = /^cms\/(ai|agents)|^agents\//
const status = (
  ready: boolean,
  state: "missing" | "refused" | "connected" = ready ? "connected" : "missing"
) => ({
  connections: [
    {
      provider: "openrouter",
      envVar: "OPENROUTER_API_KEY",
      state: "connected",
    },
    { provider: "anthropic", envVar: "ANTHROPIC_API_KEY", state },
  ],
  assistants: [
    { id: "translation", provider: "openrouter", ready: true, available: true },
    { id: "pageCreator", apiTupleOffered: true, provider: "anthropic", ready, available: true, choices: { anthropic: [{ model: "claude-sonnet-5-5", name: "Sonnet", efforts: ["high"], providerDefault: "high" }] }, effective: { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "high" } } },
  ],
  card: { state: ready ? "active" : "missing" },
})
const job = (jobId: string, over: Record<string, unknown> = {}) => ({
  jobId,
  kind: "write",
  title: `Page ${jobId}`,
  locale: "en",
  state: "done",
  pageId: "page-1",
  estimateMicros: 0,
  costMicros: 0,
  createdAt: 0,
  expiresAt: 0,
  reusedCount: 0,
  canResume: false,
  resumeEstimateMicros: 0,
  dismissMovesPageToTrash: true,
  month: { spentMicros: 0, reservedMicros: 0, capMicros: 0, status: "below" },
  units: [
    {
      index: 0,
      kind: "write",
      purpose: "Intro",
      state: "saved",
      reused: false,
      costMicros: 0,
    },
  ],
  ...over,
})

type SlotOptions = {
  title?: string
  pageType?: ContentType
  locale?: string
  isCreating?: boolean
  canCreateSelected?: boolean
  language?: "en" | "fr"
  /** Writing's route data: `{ engine }` on this computer, null elsewhere. */
  route?: { engine: "claude" | "codex" | null; ready?: boolean; status?: string; modelsReady?: boolean; modelRequired?: boolean } | null
}

function slot(options: SlotOptions = {}) {
  const language = options.language ?? "en"
  return (
    <NextIntlClientProvider
      locale={language}
      messages={language === "fr" ? fr : en}
    >
      <NewPageWritingSlot
        routeData={{
          pageCreation: options.route ?? null,
          editorialCopy: null,
          structuredOutlineMeta: options.route ?? null,
        }}
        title={options.title ?? ""}
        locale={options.locale ?? "en"}
        pageType={options.pageType ?? "page"}
        canSubmit={false}
        canCreateSelected={options.canCreateSelected ?? true}
        isCreating={options.isCreating ?? false}
        createShellPage={async () => undefined}
      >
        {(result: AdminAiWritingNewPageHostResult) => {
          mocks.results.push(result)
          return (
            <form aria-label="New page">
              <div data-testid="button-row">
                <button type="submit">Create page</button>
                {result.pageWizardControl}
                <button type="button">Import .md</button>
              </div>
            </form>
          )
        }}
      </NewPageWritingSlot>
    </NextIntlClientProvider>
  )
}

const renderSlot = (options?: SlotOptions) => render(slot(options))
const writeButton = () =>
  screen.queryByRole("button", { name: /^Create with Page creator|^Créer avec le Créateur de pages/ })

/** Shared guard for every unavailable dependency; a disabled entry never starts AI. */
function expectDisabledWriting(reason: string, href: string) {
  const button = writeButton()!
  expect(button).toBeDisabled()
  expect(button).toHaveAccessibleDescription(reason)
  // F6: the name is the visible text only; the reason is its description.
  expect(button.textContent).toMatch(/^(Create with Page creator|Créer avec le Créateur de pages)$/)
  expect(button).toHaveAccessibleName(button.textContent!)
  const action = screen.getByRole("link", { name: reason })
  expect(action).toBeVisible()
  expect(action).toHaveAttribute("href", href)
  expect(screen.getByTestId("button-row")).toContainElement(button)
  expect(screen.getByTestId("button-row")).toContainElement(action)
  expect(screen.queryByTestId("api-key-notice")).not.toBeInTheDocument()
  fireEvent.click(button)
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  for (const call of Object.values(mocks.calls)) expect(call).not.toHaveBeenCalled()
  expect(startLocalPageJob).not.toHaveBeenCalled()
  expect(resumeLocalPageJob).not.toHaveBeenCalled()
  expect(generatePageOutlineLocal).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.gate = { state: "on" }
  mocks.queryNames.length = 0
  mocks.results.length = 0
  mocks.calls = {}
  mocks.data = {
    "cms/aiSettings:status": status(true),
    "cms/aiJobs:pageJobProgress": [],
    "cms/settings:getSiteConfig": {
      enabledLocales: ["en", "fr"],
      defaultLocale: "en",
    },
    "cms/agents:getContentPresets": {
      writeBriefs: [],
      refinePresets: [],
      pageBriefs: [],
    },
    "cms/settings:getSettings": { brandVoice: "" },
  }
  Element.prototype.scrollIntoView = vi.fn()
})

describe("module off", () => {
  test.each((["en", "fr"] as const).flatMap((language) =>
    ([{ state: "off" }, { state: "loading" }, { state: "error" }] as ModuleGate[]).map((gate) => ({ language, gate }))))
  ("$language $gate.state: disabled Write stays in the form without AI reads", ({ language, gate }) => {
    mocks.gate = gate
    mocks.data["cms/aiJobs:pageJobProgress"] = [job("job-1")]
    renderSlot({ language })
    expect(screen.getByRole("button", { name: "Create page" })).toBeEnabled()
    expect(mocks.results.at(-1)).toMatchObject({ busy: false, starterHeroControl: null })
    expectDisabledWriting(language === "en" ? "Turn on AI" : "Activer l’IA", "/admin/settings/modules")
    expect(screen.queryByTestId("job-progress")).not.toBeInTheDocument()
    expect(mocks.queryNames.filter((name) => AI_QUERY.test(name))).toEqual([])
  })
})

describe("descriptor-owned Page creator entry", () => {
  test.each(CONTENT_TYPES.flatMap((pageType) =>
    (["en", "fr"] as const).flatMap((language) =>
      (["on", "off"] as const).map((state) => ({ pageType, language, state })))))
  ("$language $state $pageType follows its capability", ({ pageType, language, state }) => {
    mocks.gate = { state }
    renderSlot({ pageType, language })
    if (!contentTypeDefs[pageType].capabilities.aiPageCreation) {
      expect(writeButton()).not.toBeInTheDocument()
    } else if (state === "off") {
      expectDisabledWriting(language === "en" ? "Turn on AI" : "Activer l’IA", "/admin/settings/modules")
    } else {
      expect(writeButton()).toBeEnabled()
      fireEvent.click(writeButton()!)
      const messages = language === "en" ? en : fr
      const label = Object.entries(messages.sidebar.contentType).find(([type]) => type === pageType)?.[1].singular ?? contentTypeDefs[pageType].label.singular
      expect(screen.getByRole("dialog")).toHaveAccessibleName(
        messages.pages.aiWrite.wizard.title.replace("{type}", label.toLowerCase())
      )
    }
    if (state === "off") expect(mocks.queryNames.filter((name) => AI_QUERY.test(name))).toEqual([])
  })

  test.each(["en", "fr"] as const)("%s Page names the Assistants pane when its provider is missing", (language) => {
    const data = status(false)
    mocks.data["cms/aiSettings:status"] = { ...data, assistants: data.assistants.map((entry) => entry.id === "pageCreator" ? { ...entry, providerRequired: true } : entry) }
    renderSlot({ pageType: "page", language })
    expectDisabledWriting(language === "en" ? "Page creator: choose a provider in Settings › AI › Assistants" : "Créateur de pages : choisissez un fournisseur dans Paramètres › IA › Assistants", "/admin/settings/ai?tab=assistants#assistant-title-pageCreator")
  })
})

describe("module on, Writing not ready", () => {
  test.each((["en", "fr"] as const).flatMap((language) =>
    (["anthropic", "openai", "openrouter"] as const).flatMap((provider) =>
      (["missing", "refused"] as const).map((state) => ({ language, provider, state })))))
  ("$language $provider $state: disabled Write names one exact key action", ({ language, provider, state }) => {
    const data = status(false, state)
    data.connections = [{ provider, envVar: `${provider.toUpperCase()}_API_KEY`, state }]
    data.assistants[1] = { ...data.assistants[1]!, provider }
    mocks.data["cms/aiSettings:status"] = data
    renderSlot({ language })
    const brand = provider === "anthropic" ? "Anthropic" : provider === "openai" ? "OpenAI" : "OpenRouter"
    const label = language === "fr" ? `API ${brand}` : `${brand} API`
    const reason = language === "en"
      ? `${state === "missing" ? "Add" : "Replace"} the ${label} key in Settings › AI › ${label}`
      : `${state === "missing" ? "Ajouter" : "Remplacer"} la clé ${label} dans Paramètres › IA › ${label}`
    expectDisabledWriting(reason, `/admin/settings/ai?tab=${provider}-api`)
  })

  test("a missing key keeps existing jobs and the disabled entry in the normal button row", () => {
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/aiJobs:pageJobProgress"] = [job("job-1")]
    renderSlot()
    expectDisabledWriting("Add the Anthropic API key in Settings › AI › Anthropic API", "/admin/settings/ai?tab=anthropic-api")
    expect([...screen.getByTestId("button-row").querySelectorAll("button")].map((button) => button === writeButton() ? "Create with Page creator" : button.textContent))
      .toEqual(["Create page", "Create with Page creator", "Import .md"])
    expect(screen.getByTestId("job-progress")).toBeInTheDocument()
    expect(mocks.queryNames).toContain("cms/aiJobs:pageJobProgress")
  })

  test("a refused jobs read leaves the disabled entry and the form usable", () => {
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/aiJobs:pageJobProgress"] = new Error("CMS_MODULE_NOT_READY")
    renderSlot({ route: { engine: null } })
    expect(screen.queryByTestId("job-progress")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expectDisabledWriting("Add the Anthropic API key in Settings › AI › Anthropic API", "/admin/settings/ai?tab=anthropic-api")
  })

  test.each(["en", "fr"] as const)("%s no saved model names the Assistants pane", (language) => {
    const data = status(false, "connected")
    mocks.data["cms/aiSettings:status"] = { ...data, assistants: data.assistants.map((item) => item.id === "pageCreator" ? { ...item, tuple: undefined, modelRequired: true } : item) }
    renderSlot({ language })
    expectDisabledWriting(language === "en" ? "Choose a model in Settings › AI › Assistants" : "Choisir un modèle dans Paramètres › IA › Assistants", "/admin/settings/ai?tab=assistants")
  })

  test.each([
    ["a page type without AI page creation", true, ["en", "fr"]],
    ["no English or French site language", false, ["de"]],
  ])("no Writing entry for unsupported %s", (_case, withoutAi, locales) => {
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/settings:getSiteConfig"] = { enabledLocales: locales, defaultLocale: locales[0] }
    withoutAiPageCreation(withoutAi, () => renderSlot())
    expect(screen.queryByTestId("api-key-notice")).not.toBeInTheDocument()
    expect(writeButton()).not.toBeInTheDocument()
  })

  test("the status read is still loading: Write remains disabled", () => {
    mocks.data["cms/aiSettings:status"] = undefined
    renderSlot()
    expect(writeButton()).toBeDisabled()
    expect(screen.queryByTestId("api-key-notice")).not.toBeInTheDocument()
  })
})

describe("module on, Writing ready", () => {
  test("the button shows in the form's row for a Page", () => {
    renderSlot()
    const row = screen.getByTestId("button-row")
    expect(
      [...row.querySelectorAll("button")].map((button) => button.textContent)
    ).toEqual(["Create page", "Create with Page creator", "Import .md"])
    expect(writeButton()).toBeEnabled()
  })

  test("French button", () => {
    renderSlot({ language: "fr" })
    expect(
      screen.getByRole("button", { name: "Créer avec le Créateur de pages" })
    ).toBeInTheDocument()
  })

  test.each([
    ["a page type without AI page creation", true, ["en", "fr"]],
    ["no English or French site language", false, ["de", "es"]],
  ])("no button for %s", (_case, withoutAi, locales) => {
    mocks.data["cms/settings:getSiteConfig"] = {
      enabledLocales: locales,
      defaultLocale: locales[0],
    }
    withoutAiPageCreation(withoutAi, () => renderSlot())
    expect(writeButton()).not.toBeInTheDocument()
  })

  test.each([{ isCreating: true }, { canCreateSelected: false }])(
    "the button is disabled for %o",
    (options) => {
      renderSlot(options)
      expect(writeButton()).toBeDisabled()
    }
  )

  test("a click opens a fresh wizard in the form's language", () => {
    renderSlot({ locale: "fr" })
    fireEvent.click(writeButton()!)
    expect(
      screen.getByRole("dialog", { name: "Create a page with Page creator" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Language")).toHaveValue("fr")
    fireEvent.change(screen.getByLabelText("Brief"), {
      target: { value: "Draft" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.click(writeButton()!)
    expect(screen.getByLabelText("Brief")).toHaveValue("")
  })

  test("the wizard closes when Writing stops being ready", async () => {
    const view = renderSlot()
    fireEvent.click(writeButton()!)
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    mocks.data["cms/aiSettings:status"] = status(false)
    view.rerender(slot())
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expectDisabledWriting("Add the Anthropic API key in Settings › AI › Anthropic API", "/admin/settings/ai?tab=anthropic-api")
  })

  test("Write job cards show above the form, in order; translation jobs do not", () => {
    mocks.data["cms/aiJobs:pageJobProgress"] = [
      job("job-2"),
      job("job-t", { kind: "translation" }),
      job("job-1", { state: "failed" }),
    ]
    renderSlot()
    const cards = screen.getAllByTestId("job-progress")
    expect(cards.map((card) => card.getAttribute("data-job-id"))).toEqual([
      "job-2",
      "job-1",
    ])
    const form = screen.getByRole("form", { name: "New page" })
    expect(
      cards[1]!.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  test("a running job blocks the wizard; the notice sits under the form and leads to the card", () => {
    mocks.data["cms/aiJobs:pageJobProgress"] = [
      job("job-3", { state: "canceling" }),
    ]
    renderSlot()
    fireEvent.click(writeButton()!)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    const notice = screen.getByTestId("one-job")
    expect(notice).toHaveTextContent("A page job is already running.")
    expect(screen.getByTestId("button-row")).not.toContainElement(notice)
    const form = screen.getByRole("form", { name: "New page" })
    expect(
      form.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    fireEvent.click(
      screen.getByRole("button", { name: "Open the running job" })
    )
    const card = screen.getByTestId("job-progress")
    expect(card).toHaveFocus()
    expect(card.scrollIntoView).toHaveBeenCalled()
    expect(screen.queryByTestId("one-job")).not.toBeInTheDocument()
  })

  test("a running translation job also blocks the wizard", () => {
    mocks.data["cms/aiJobs:pageJobProgress"] = [
      job("job-t", { kind: "translation", state: "running" }),
    ]
    renderSlot()
    fireEvent.click(writeButton()!)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByTestId("one-job")).toHaveTextContent(
      "A page job is already running."
    )
  })

  test("Resume is disabled on a stopped card while another job runs", () => {
    mocks.data["cms/aiJobs:pageJobProgress"] = [
      job("job-2", { state: "running" }),
      job("job-1", { state: "failed" }),
    ]
    renderSlot()
    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled()
  })

  test("a failing job read leaves the form usable", () => {
    const signal = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.data["cms/aiJobs:pageJobProgress"] = new Error("Server Error")
    renderSlot()
    expect(screen.getByRole("button", { name: "Create page" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Import .md" })).toBeEnabled()
    expect(writeButton()).toBeEnabled()
    expect(screen.queryByTestId("job-progress")).not.toBeInTheDocument()
    signal.mockRestore()
  })

  test("a failing status read leaves the form usable", () => {
    const signal = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.data["cms/aiSettings:status"] = new Error("Server Error")
    renderSlot()
    expect(screen.getByRole("button", { name: "Create page" })).toBeEnabled()
    expect(writeButton()).toBeDisabled()
    signal.mockRestore()
  })
})

// Approved image 4(a) and ADR-0057 readiness (owner, 2026-11-16).
describe("Writing on a local tool", () => {
  const marked = { brandVoice: "", aiRuntime: { assistants: { pageCreator: { localTool: true } } } }

  test("on this computer with no API connection: the button shows, with no notice", () => {
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/settings:getSettings"] = marked
    renderSlot({ route: { engine: "claude", ready: true } })
    expect(writeButton()).toBeInTheDocument()
    expect(screen.queryByTestId("api-key-notice")).not.toBeInTheDocument()
    expect(screen.queryByTestId("local-tool-elsewhere")).not.toBeInTheDocument()
  })

  test.each(["en", "fr"] as const)("another device (%s): disabled Write names the exact computer and pane", (language) => {
    mocks.data["cms/settings:getSettings"] = marked
    renderSlot({ language })
    expectDisabledWriting(language === "en" ? "Open Settings › AI › Assistants on this site’s computer" : "Ouvrir Paramètres › IA › Assistants sur l’ordinateur de ce site", "/admin/settings/ai?tab=assistants")
    expect(screen.queryByTestId("local-tool-elsewhere")).not.toBeInTheDocument()
  })

  test.each((["en", "fr"] as const).flatMap((language) =>
    (["claude", "codex"] as const).flatMap((engine) =>
      (["signed-out", "not-installed", "unchecked"] as const).map((state) => ({ language, engine, state })))))
  ("$language $engine $state: disabled Write offers one tool action without key wording", ({ language, engine, state }) => {
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/settings:getSettings"] = marked
    renderSlot({ language, route: { engine, ready: false, status: state, modelsReady: false } })
    const provider = engine === "claude" ? "Claude Code" : "Codex"
    const reason = state === "unchecked"
      ? `${language === "en" ? "Check connection" : "Vérifier la connexion"} · ${provider}`
      : language === "en"
        ? `${state === "signed-out" ? "Sign in to" : "Install"} ${provider} in Settings › AI › ${provider}`
        : `${state === "signed-out" ? "Se connecter à" : "Installer"} ${provider} dans Paramètres › IA › ${provider}`
    expectDisabledWriting(reason, `/admin/settings/ai?tab=${engine === "claude" ? "claude-code" : "codex"}`)
    expect(screen.getByTestId("button-row")).not.toHaveTextContent(/API key|clé API|ANTHROPIC_API_KEY/)
  })

  test("another device: the local job's card still shows", () => {
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/settings:getSettings"] = marked
    mocks.data["cms/aiJobs:pageJobProgress"] = [job("job-1", { state: "running", localTool: { engine: "codex" } })]
    renderSlot()
    expect(screen.getByTestId("job-progress")).toBeInTheDocument()
  })

  test.each([
    ["canceled", "resume-job"],
    ["done", "review-sections"],
  ] as const)("guard: back on an API service with no key, a %s local job keeps its card and controls", (state, control) => {
    // This computer, Writing's local choice removed, no key and no marker.
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = status(false)
    mocks.data["cms/aiJobs:pageJobProgress"] = [
      job("job-1", { state, canResume: state === "canceled", localTool: { engine: "claude" } }),
    ]
    renderSlot({ route: { engine: null } })
    expect(screen.getByTestId("job-progress")).toBeInTheDocument()
    expect(screen.getByTestId(control)).toBeInTheDocument()
    if (state === "canceled") expect(screen.getByTestId("dismiss-job")).toBeInTheDocument()
    // Starting a new job still needs a ready service.
    expect(writeButton()).toBeDisabled()
    expectDisabledWriting("Add the Anthropic API key in Settings › AI › Anthropic API", "/admin/settings/ai?tab=anthropic-api")
  })

  test("no marker: no local message on any device", () => {
    renderSlot()
    expect(writeButton()).toBeInTheDocument()
    expect(screen.queryByTestId("local-tool-elsewhere")).not.toBeInTheDocument()
  })
})

test.each(["en", "fr"] as const)("%s first-run Write has exactly the choose-provider action", language => {
  const value = status(false, "connected")
  value.assistants = value.assistants.map(entry => ({ ...entry, providerRequired: true }))
  mocks.data["cms/aiSettings:status"] = value
  renderSlot({ language })
  expectDisabledWriting(language === "en" ? "Page creator: choose a provider in Settings › AI › Assistants" : "Créateur de pages : choisissez un fournisseur dans Paramètres › IA › Assistants", "/admin/settings/ai?tab=assistants#assistant-title-pageCreator")
})

test.each((["en", "fr"] as const).flatMap(language => (["claude", "codex"] as const).map(engine => ({ language, engine }))))("$language connected provider-only $engine Writing keeps the disabled choose-model action", ({ language, engine }) => {
  mocks.data["cms/aiSettings:status"] = status(false)
  renderSlot({ language, route: { engine, ready: false, status: "plan", modelsReady: true, modelRequired: true } })
  expectDisabledWriting((language === "en" ? en : fr).settings.aiScreen.recovery.chooseModel, "/admin/settings/ai?tab=assistants")
})


test.each(["en", "fr"] as const)("silver walk %s: the New page title reaches the real Writing wizard", async (language) => {
  const words = (language === "fr" ? fr : en).pages.aiWrite
  const title = language === "fr" ? "Ma boulangerie" : "My bakery"
  const outline = { title: "AI replacement", slug: "ai-replacement", metaTitle: "AI replacement", metaDescription: "A bakery", outline: [{ type: "hero", purpose: "Welcome" }] }
  mocks.calls["agents/contentWriter:generatePageOutline"] = vi.fn().mockResolvedValue(outline)
  // The wizard's block menu comes from the server; Plan waits for it.
  mocks.data["agents/contentWriter:pageCreatorOfferedBlockTypes"] = ["hero"]
  renderSlot({ language, locale: language, title })
  fireEvent.click(screen.getByRole("button", { name: words.button }))
  fireEvent.change(screen.getByLabelText(words.wizard.brief), { target: { value: "Bakery page" } })
  fireEvent.click(screen.getByRole("button", { name: words.wizard.plan }))
  expect(await screen.findByLabelText((language === "fr" ? fr : en).pages.newForm.nameLabel)).toHaveValue(title)
})
// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
