import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { readFileSync } from "node:fs"
import { INSTALLED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { ConvexError } from "convex/values"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"

// The local job server actions are fakes: the screens decide the route.
vi.mock("@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions", () => ({
  startLocalPageJob: vi.fn(),
  resumeLocalPageJob: vi.fn(),
  generatePageOutlineLocal: vi.fn(),
}))
import {
  generatePageOutlineLocal,
  startLocalPageJob,
} from "@/app/(core)/admin/(authenticated)/pages/local-ai-job-actions"
import en from "../../../messages/admin/en.json"
import fr from "../../../messages/admin/fr.json"
import type { ModuleGate } from "../module-gate"
import { LocalRouteProvider } from "./page-jobs"
import { PageWizard, type WriteLocale } from "./page-wizard"

const mocks = vi.hoisted(() => ({
  gate: { state: "on" } as ModuleGate,
  data: {} as Record<string, unknown>,
  calls: {} as Record<string, ReturnType<typeof vi.fn>>,
  push: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  confirm: vi.fn(),
  requests: vi.fn(),
  query: vi.fn(),
}))
const OFFERED = "agents/contentWriter:pageCreatorOfferedBlockTypes"

const fn = (name: string) => (mocks.calls[name] ??= vi.fn())

vi.mock("convex/react", async () => {
  const { withQueryExperimental } = await import("@/test-utils/convex-query-experimental")
  const callable = (reference: unknown) => {
    const name = getFunctionName(reference as never)
    return (mocks.calls[name] ??= vi.fn())
  }
  return withQueryExperimental({
    useQueries: (request: Record<string, { query: unknown }>) => {
      mocks.requests(request)
      return Object.fromEntries(
        Object.entries(request).map(([key, { query }]) => [
          key,
          mocks.data[getFunctionName(query as never)],
        ])
      )
    },
    useQuery: (reference: unknown, args?: unknown) => {
      mocks.query(getFunctionName(reference as never), args)
      return args === "skip" ? undefined : mocks.data[getFunctionName(reference as never)]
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

const READY_STATUS = {
  connections: [
    { provider: "anthropic", envVar: "ANTHROPIC_API_KEY", state: "connected" },
  ],
  assistants: [
    { id: "pageCreator", apiTupleOffered: true, provider: "anthropic", ready: true, available: true, effective: { mode: "catalog", provider: "anthropic", model: "claude-sonnet-5-5", reasoning: { kind: "effort", effort: "high" } }, choices: { anthropic: [{ model: "claude-sonnet-5-5", name: "Sonnet", efforts: ["high"], providerDefault: "high" }] } },
  ],
  card: { state: "active" },
}
const OUTLINE = {
  title: "About us",
  slug: "about-us",
  metaTitle: "About Northwind Studio",
  metaDescription: "Who we are.",
  outline: [
    { type: bannerType, purpose: "Open with who we are" },
    { type: articleType, purpose: "Answer common questions" },
  ],
}
const runningJob = (jobId: string) => ({
  jobId,
  kind: "write",
  title: "About us",
  locale: "en",
  state: "running",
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
      purpose: "Open with who we are",
      state: "inProgress",
      reused: false,
      costMicros: 0,
    },
    {
      index: 1,
      kind: "write",
      purpose: "Answer common questions",
      state: "waiting",
      reused: false,
      costMicros: 0,
    },
  ],
})

function renderWizard(
  options: {
    locale?: "en" | "fr"
    initialTitle?: string
    pageType?: import("@/convex/lib/contentTypes").ContentType
    languages?: WriteLocale[]
    initialLocale?: WriteLocale
    onOpenChange?: (open: boolean) => void
    open?: boolean
    /** The Writing slot's observed route readiness on this computer. */
    route?: { engine: "claude" | "codex" | null; ready?: boolean } | null
  } = {}
) {
  const locale = options.locale ?? "en"
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <LocalRouteProvider assistant="pageCreator" routeData={options.route ?? null}>
        <PageWizard
          open={options.open ?? true}
          onOpenChange={options.onOpenChange ?? vi.fn()}
          languages={options.languages ?? ["en", "fr"]}
          initialLocale={options.initialLocale ?? "en"}
          defaultLocale="en"
          initialTitle={options.initialTitle}
          pageType={options.pageType ?? "page"}
        />
      </LocalRouteProvider>
    </NextIntlClientProvider>
  )
}

async function planPage(brief = "  A page about the studio.  ") {
  fireEvent.change(screen.getByLabelText("Brief"), { target: { value: brief } })
  fireEvent.click(screen.getByRole("button", { name: "Plan the page" }))
  await screen.findByLabelText("Page name")
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.gate = { state: "on" }
  mocks.calls = {}
  mocks.data = {
    "cms/aiSettings:status": READY_STATUS,
    "cms/aiJobs:pageJobProgress": [],
    "cms/agents:getContentPresets": {
      writeBriefs: [],
      refinePresets: [],
      pageBriefs: [],
    },
    "cms/settings:getSettings": { brandVoice: "Warm and direct." },
    [OFFERED]: INSTALLED_BLOCK_TYPES,
  }
  fn("agents/contentWriter:generatePageOutline").mockResolvedValue(OUTLINE)
})

describe("brief step", () => {
  const presetsRequested = () => mocks.requests.mock.calls.some(([request]) =>
    Object.values(request as Record<string, { query: never }>).some(
      ({ query }) => getFunctionName(query) === "cms/agents:getContentPresets"
    )
  )

  test("does not subscribe to presets while the planner is closed", () => {
    renderWizard({ open: false })
    expect(presetsRequested()).toBe(false)
  })

  test("waits for Writing readiness before subscribing to presets", () => {
    mocks.data["cms/aiSettings:status"] = {
      ...READY_STATUS,
      assistants: [{ id: "pageCreator", provider: "anthropic", ready: false, available: false }],
    }
    const view = renderWizard()
    expect(presetsRequested()).toBe(false)
    mocks.data["cms/aiSettings:status"] = READY_STATUS
    view.rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <LocalRouteProvider assistant="pageCreator" routeData={null}>
          <PageWizard pageType="page" open onOpenChange={vi.fn()} languages={["en"]} initialLocale="en" defaultLocale="en" />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    expect(presetsRequested()).toBe(true)
  })

  test.each([
    { ready: undefined, subscribed: false },
    { ready: false, subscribed: false },
    { ready: true, subscribed: true },
  ])("local Writing readiness $ready controls presets without an API key", ({ ready, subscribed }) => {
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = {
      ...READY_STATUS, connections: [],
      assistants: [{ id: "pageCreator", provider: "anthropic", ready: false, available: false }],
    }
    renderWizard({ route: { engine: "claude", ready } })
    expect(presetsRequested()).toBe(subscribed)
  })

  test("skips presets when AI is off, even with a local route and an open planner", () => {
    mocks.data["cms/aiSettings:status"] = null
    renderWizard({ route: { engine: "claude", ready: true } })
    expect(presetsRequested()).toBe(false)
  })

  test("shows the prototype's brief step with the job's languages", () => {
    renderWizard({ initialLocale: "fr" })
    const dialog = screen.getByRole("dialog", { name: "Create a page with Page creator" })
    expect(dialog).toHaveAccessibleDescription(
      "Describe the page; the agent will plan a structure and write a draft you can edit before saving."
    )
    expect(screen.getByLabelText("Brief")).toHaveAttribute(
      "placeholder",
      "What’s this page about? Who’s it for? What’s the action you want a visitor to take?"
    )
    expect(
      screen.getByText(
        "One to three sentences works best. The model will propose a structure you can edit before any copy is written."
      )
    ).toBeInTheDocument()
    const language = screen.getByLabelText("Language")
    expect(language).toHaveValue("fr")
    expect(
      within(language)
        .getAllByRole("option")
        .map((option) => option.textContent)
      // A7 (F15): language names as the rest of the admin shows them.
    ).toEqual(["English (default)", "Français"])
    expect(screen.getByText("Warm and direct.")).toBeInTheDocument()
    expect(screen.queryByTestId("starting-brief")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Plan the page" })).toBeDisabled()
  })

  test("offers starting briefs only when presets exist, and the empty brand voice text", () => {
    mocks.data["cms/agents:getContentPresets"] = {
      writeBriefs: [],
      refinePresets: [],
      pageBriefs: [{ label: "Services", body: "A page about our services." }],
    }
    mocks.data["cms/settings:getSettings"] = { brandVoice: "" }
    renderWizard()
    expect(
      screen.getByRole("button", { name: "Use a starting brief…" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "No brand voice configured. The agent will default to a neutral, professional tone."
      )
    ).toBeInTheDocument()
  })

  test("a refused presets read only hides the picker", () => {
    mocks.data["cms/agents:getContentPresets"] = new Error(
      "CMS_MODULE_NOT_READY"
    )
    renderWizard()
    expect(screen.queryByTestId("starting-brief")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Brief")).toBeInTheDocument()
  })

  test.each([
    ["null", null],
    ["empty lists", { writeBriefs: [], refinePresets: [], pageBriefs: [] }],
  ])(
    "%s presets leave planning usable without an error state",
    async (_, presets) => {
      mocks.data["cms/agents:getContentPresets"] = presets
      renderWizard()
      expect(screen.queryByTestId("starting-brief")).not.toBeInTheDocument()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      await planPage()
      expect(screen.getByLabelText("Page name")).toHaveValue("About us")
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    }
  )

  test("plans with the trimmed brief and the chosen language", async () => {
    renderWizard()
    fireEvent.change(screen.getByLabelText("Language"), {
      target: { value: "fr" },
    })
    await planPage()
    expect(fn("agents/contentWriter:generatePageOutline")).toHaveBeenCalledWith(
      {
        pageType: "page",
        brief: "A page about the studio.",
        locale: "fr",
      }
    )
    expect(screen.getByLabelText("Page name")).toHaveValue("About us")
    expect(screen.getByLabelText("URL identifier")).toHaveValue("about-us")
    expect(screen.getByLabelText("Meta title")).toHaveValue(
      "About Northwind Studio"
    )
    expect(screen.getByLabelText("Meta description")).toHaveValue("Who we are.")
    expect(
      screen
        .getAllByRole("textbox", { name: /^Purpose of section \d$/ })
        .map((box) => (box as HTMLTextAreaElement).value)
    ).toEqual(["Open with who we are", "Answer common questions"])
  })

  test("a failed plan shows the translated fallback, never the server message", async () => {
    fn("agents/contentWriter:generatePageOutline").mockRejectedValue(
      new Error("Anthropic said: overloaded")
    )
    renderWizard()
    fireEvent.change(screen.getByLabelText("Brief"), {
      target: { value: "About" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Plan the page" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Planning failed"
    )
    expect(screen.queryByText(/overloaded/)).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try planning again" })
    ).toBeEnabled()
  })

  test("Cancel closes the dialog", () => {
    const onOpenChange = vi.fn()
    renderWizard({ onOpenChange })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe("outline step", () => {
  test("Start sends the exact input shape", async () => {
    fn("cms/aiJobs:startPageJob").mockResolvedValue("job-7")
    renderWizard()
    await planPage()
    fireEvent.change(screen.getByLabelText("URL identifier"), {
      target: { value: "studio" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    await waitFor(() =>
      expect(fn("cms/aiJobs:startPageJob")).toHaveBeenCalledTimes(1)
    )
    expect(fn("cms/aiJobs:startPageJob")).toHaveBeenCalledWith({
      input: {
        kind: "write",
        pageType: "page",
        brief: "A page about the studio.",
        locale: "en",
        meta: {
          title: "About us",
          slug: "studio",
          metaTitle: "About Northwind Studio",
          metaDescription: "Who we are.",
        },
        rows: [
          { blockType: bannerType, purpose: "Open with who we are" },
          { blockType: articleType, purpose: "Answer common questions" },
        ],
      },
    })
  })

  test("after Start the running view shows that job's card; closing cancels nothing", async () => {
    fn("cms/aiJobs:startPageJob").mockResolvedValue("job-7")
    const onOpenChange = vi.fn()
    renderWizard({ onOpenChange })
    await planPage()
    mocks.data["cms/aiJobs:pageJobProgress"] = [runningJob("job-7")]
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    const card = await screen.findByTestId("job-progress")
    expect(card).toHaveAttribute("data-job-id", "job-7")
    expect(within(card).getByRole("status")).toHaveTextContent("Running")
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(fn("cms/aiJobs:cancelPageJob")).not.toHaveBeenCalled()
    expect(fn("cms/aiJobs:dismissPageJob")).not.toHaveBeenCalled()
  })

  test("the review's Accept chosen row and its error stay in the fixed footer while the blocks scroll", async () => {
    fn("cms/aiJobs:startPageJob").mockResolvedValue("job-7")
    fn("cms/aiJobs:acceptPageJob").mockRejectedValue(new Error("Server Error"))
    renderWizard()
    await planPage()
    const done = runningJob("job-7")
    mocks.data["cms/aiJobs:pageJobProgress"] = [{
      ...done,
      state: "done",
      units: [0, 1, 2].map((index) => ({ ...done.units[0], index, purpose: `Section ${index + 1}`, state: "saved" })),
    }]
    mocks.data["cms/aiJobs:pageJobResult"] = {
      jobId: "job-7",
      pageId: "page-1",
      title: "About us",
      locale: "en",
      pageAvailable: true,
      sections: [bannerType, articleType, articleType].map((blockType, index) => ({
        index,
        blockType,
        purpose: `Section ${index + 1}`,
        fields: [{ label: "Body", text: `Text ${index + 1}` }],
      })),
    }
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    fireEvent.click(await screen.findByRole("button", { name: "Review blocks" }))
    const accept = await screen.findByTestId("accept-chosen")
    const dismissAll = screen.getByTestId("dismiss-all")
    const dialog = screen.getByRole("dialog")
    const body = screen.getByTestId("job-progress").closest(".overflow-y-auto")
    expect(body).not.toBeNull()
    expect(body).toContainElement(screen.getByTestId("review-list"))
    expect(screen.getAllByTestId("review-row")).toHaveLength(3)
    expect(body).not.toContainElement(accept)
    expect(body).not.toContainElement(dismissAll)
    // The footer is a fixed child of the dialog, right after the scrolling body.
    const footer = Array.from(dialog.children).find((child) => child.contains(accept))
    expect(footer).toHaveClass("shrink-0")
    expect(body?.nextElementSibling).toBe(footer)
    expect(footer).toContainElement(dismissAll)
    // A refused Accept says why next to the buttons, not below the fold.
    fireEvent.click(accept)
    const error = await screen.findByTestId("save-error")
    expect(body).not.toContainElement(error)
    expect(footer).toContainElement(error)
  })

  test("AI_JOB_ALREADY_ACTIVE shows the running-job notice and keeps the outline", async () => {
    fn("cms/aiJobs:startPageJob").mockRejectedValue(
      new ConvexError("AI_JOB_ALREADY_ACTIVE")
    )
    renderWizard()
    await planPage()
    mocks.data["cms/aiJobs:pageJobProgress"] = [runningJob("job-1")]
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    expect(
      await screen.findByText("A page job is already running.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open the running job" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Page name")).toHaveValue("About us")
  })

  test("another start failure keeps the outline and shows the translated line", async () => {
    fn("cms/aiJobs:startPageJob").mockRejectedValue(new Error("Server Error"))
    renderWizard()
    await planPage()
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The job could not start. Try again."
    )
    expect(screen.getByLabelText("Page name")).toHaveValue("About us")
    expect(
      screen.getAllByRole("textbox", { name: /^Purpose of section \d$/ })
    ).toHaveLength(2)
  })

  test("a mapped error keeps its existing copy", async () => {
    fn("cms/aiJobs:startPageJob").mockRejectedValue(
      new ConvexError("SLUG_TAKEN")
    )
    renderWizard()
    await planPage()
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This address is already used. Choose another."
    )
  })

  // fix6: the menu is the server's Page creator list; the wizard runs no rule.
  test("the block menu and Add block list exactly the server's offered blocks", async () => {
    const offeredList = [articleType, formType, bannerType]
    mocks.data[OFFERED] = offeredList
    renderWizard()
    await planPage()
    fireEvent.click(screen.getByRole("button", { name: "Add block" }))
    const offered = (menu: HTMLElement) => [...(menu as HTMLSelectElement).options].map((option) => option.value)
    const menus = screen.getAllByRole("combobox").filter((menu) => offered(menu).includes(formType))
    expect(menus).toHaveLength(3)
    for (const menu of menus) expect(offered(menu)).toEqual(offeredList)
    expect((menus.at(-1) as HTMLSelectElement).value).toBe(articleType)
  })

  test("reads the list only while open, and Plan waits until it has loaded", () => {
    renderWizard({ open: false }).unmount()
    expect(mocks.query).not.toHaveBeenCalledWith(OFFERED, {})
    mocks.query.mockClear()
    mocks.data[OFFERED] = undefined
    const view = renderWizard()
    expect(mocks.query).toHaveBeenCalledWith(OFFERED, {})
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "A page." } })
    expect(screen.getByRole("button", { name: "Plan the page" })).toBeDisabled()
    mocks.data[OFFERED] = [bannerType]
    view.rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <LocalRouteProvider assistant="pageCreator" routeData={null}>
          <PageWizard pageType="page" open onOpenChange={vi.fn()} languages={["en"]} initialLocale="en" defaultLocale="en" />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    expect(screen.getByRole("button", { name: "Plan the page" })).toBeEnabled()
  })

  test("the outline menus keep their choices when Writing stops being ready", async () => {
    const view = renderWizard()
    await planPage()
    mocks.data["cms/aiSettings:status"] = {
      ...READY_STATUS,
      assistants: [{ id: "pageCreator", provider: "anthropic", ready: false, available: false }],
    }
    view.rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <LocalRouteProvider assistant="pageCreator" routeData={null}>
          <PageWizard pageType="page" open onOpenChange={vi.fn()} languages={["en", "fr"]} initialLocale="en" defaultLocale="en" />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    const menus = screen.getAllByRole("combobox").filter((menu) => [...(menu as HTMLSelectElement).options].some((option) => option.value === articleType))
    expect(menus).toHaveLength(2)
    for (const menu of menus) expect((menu as HTMLSelectElement).options.length).toBe(INSTALLED_BLOCK_TYPES.length)
  })

  test("the wizard imports no Page creator rule; it reads the server query", () => {
    const source = readFileSync("components/admin/ai-writing/page-wizard.tsx", "utf8")
    expect(source).not.toMatch(/@\/convex\/lib\/agents|requiredFields/)
    expect(source).toContain("api.agents.contentWriter.pageCreatorOfferedBlockTypes")
  })

  test.each([
    ["en", "A section uses an archived block. Choose another block for that section, or restore the block in Blocks."],
    ["fr", "Une section utilise un bloc archivé. Choisissez un autre bloc pour cette section, ou restaurez le bloc dans Blocs."],
  ] as const)("%s Start refused for an archived block names the recovery", async (locale, message) => {
    fn("cms/aiJobs:startPageJob").mockRejectedValue(new ConvexError("BLOCK_TYPE_ARCHIVED"))
    renderWizard({ locale })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Planifier la page" : "Plan the page" }))
    await screen.findByLabelText(locale === "fr" ? "Nom de la page" : "Page name")
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Démarrer" : "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
  })

  // A2 walk 3, fix 1: a tab opened before the Form module was turned off.
  test.each([
    ["en", "Plan the page", "Page name", "Start", "Section 3 uses the Form block, whose module is off. Remove that block, or turn its module on in Settings › Modules."],
    ["fr", "Planifier la page", "Nom de la page", "Démarrer", "La section 3 utilise le bloc Formulaire, dont le module est désactivé. Supprimez ce bloc, ou activez son module dans Paramètres › Modules."],
  ] as const)("%s Start refused for a block whose module is off names the section, the block and the fix", blockProfile([]), async (locale, plan, title, start, message) => {
    fn("agents/contentWriter:generatePageOutline").mockResolvedValue({
      ...OUTLINE,
      outline: [...OUTLINE.outline, { type: formType, purpose: "Let visitors write to us" }],
    })
    fn("cms/aiJobs:startPageJob").mockRejectedValue(new ConvexError("AI_JOB_BLOCK_MODULE_OFF"))
    renderWizard({ locale })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: plan }))
    await screen.findByLabelText(title)
    // The live list drops the block once its module is off (the next render reads it).
    mocks.data[OFFERED] = INSTALLED_BLOCK_TYPES.filter((type: string) => type !== formType)
    fireEvent.change(screen.getByLabelText(title), { target: { value: "About the studio" } })
    fireEvent.click(screen.getByRole("button", { name: start }))
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
  })

  test("Start refused for a module that is off before the list updates keeps the fix", async () => {
    fn("cms/aiJobs:startPageJob").mockRejectedValue(new ConvexError("AI_JOB_BLOCK_MODULE_OFF"))
    renderWizard()
    await planPage()
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A block in this list belongs to a module that is off. Remove that block, or turn its module on in Settings › Modules."
    )
  })

  test("Start needs a row and no blank purpose; Add block stops at 8", async () => {
    renderWizard()
    await planPage()
    const start = screen.getByRole("button", { name: "Start" })
    expect(start).toBeEnabled()
    fireEvent.change(
      screen.getByRole("textbox", { name: "Purpose of section 2" }),
      {
        target: { value: "   " },
      }
    )
    expect(start).toBeDisabled()
    for (const remove of screen.getAllByRole("button", {
      name: "Remove block",
    }))
      fireEvent.click(remove)
    expect(
      screen.getByText("No blocks — add one below to write something.")
    ).toBeInTheDocument()
    expect(start).toBeDisabled()
    const add = screen.getByRole("button", { name: "Add block" })
    for (let i = 0; i < 8; i++) fireEvent.click(add)
    expect(
      screen.getAllByRole("textbox", { name: /^Purpose of section \d$/ }).map((box) => box.getAttribute("aria-label"))
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((index) => `Purpose of section ${index}`))
    expect(add).toBeDisabled()
  })

  test("Start waits for a page title; the brief and purposes keep the server limits", async () => {
    fn("agents/contentWriter:generatePageOutline").mockResolvedValue({
      ...OUTLINE,
      outline: [{ type: bannerType, purpose: "x".repeat(600) }],
    })
    renderWizard()
    expect(screen.getByLabelText("Brief")).toHaveAttribute("maxLength", "2000")
    await planPage()
    const purpose = screen.getByRole("textbox", { name: "Purpose of section 1" })
    expect(purpose).toHaveValue("x".repeat(500))
    expect(purpose).toHaveAttribute("maxLength", "500")
    const start = screen.getByRole("button", { name: "Start" })
    expect(start).toBeEnabled()
    fireEvent.change(screen.getByLabelText("Page name"), { target: { value: "  " } })
    expect(start).toBeDisabled()
  })

  test("Back returns to the brief with the brief kept", async () => {
    renderWizard()
    await planPage("Studio page")
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(screen.getByLabelText("Brief")).toHaveValue("Studio page")
  })
})

describe("languages and copy", () => {
  test("French wizard uses the prototype's texts", async () => {
    renderWizard({ locale: "fr" })
    expect(
      screen.getByRole("dialog", { name: "Créer une page avec le Créateur de pages" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Langue")).toBeInTheDocument()
    expect(
      screen.getByText("Voix de marque (définie dans Paramètres › Général)")
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Brief"), {
      target: { value: "Studio" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Planifier la page" }))
    expect(await screen.findByLabelText("Identifiant d’URL")).toHaveValue(
      "about-us"
    )
    expect(
      screen.getByLabelText("Titre pour les moteurs de recherche")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Ajouter un bloc" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Démarrer" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Retour" })).toBeInTheDocument()
  })

  // walk3 note b: the outline block menu uses the same translated names as the review rows.
  test("the French outline block menu shows French block names", blockProfile([]), async () => {
    mocks.data[OFFERED] = [articleType, bannerType]
    renderWizard({ locale: "fr" })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: "Planifier la page" }))
    await screen.findByLabelText("Nom de la page")
    const menus = screen.getAllByRole("combobox").filter((menu) => [...(menu as HTMLSelectElement).options].some((option) => option.value === articleType))
    expect(menus.length).toBeGreaterThan(0)
    for (const menu of menus)
      expect([...(menu as HTMLSelectElement).options].map((option) => option.text)).toEqual(["Article", "Bandeau"])
  })

  // Each section's block menu has an accessible name (owner rule: accessibility).
  test.each([
    ["en", "Plan the page", "Block for section"],
    ["fr", "Planifier la page", "Bloc de la section"],
  ] as const)("%s names each section's block menu", blockProfile([]), async (locale, plan, name) => {
    mocks.data[OFFERED] = [articleType, bannerType]
    renderWizard({ locale })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: plan }))
    expect(await screen.findByRole("combobox", { name: `${name} 1` })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: `${name} 2` })).toBeInTheDocument()
  })

  // fix10: each section's purpose field has its own name, even for one block type twice.
  test.each([
    ["en", "Plan the page", "Page name", "Purpose of section"],
    ["fr", "Planifier la page", "Nom de la page", "Objectif de la section"],
  ] as const)("%s names each section's purpose field", async (locale, plan, title, name) => {
    const type = OUTLINE.outline[0]!.type
    fn("agents/contentWriter:generatePageOutline").mockResolvedValue({
      ...OUTLINE,
      outline: [{ type, purpose: "First" }, { type, purpose: "Second" }],
    })
    renderWizard({ locale })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: plan }))
    await screen.findByLabelText(title)
    expect(screen.getByRole("textbox", { name: `${name} 1` })).toHaveValue("First")
    expect(screen.getByRole("textbox", { name: `${name} 2` })).toHaveValue("Second")
  })

  test.each(["en", "fr"] as const)(
    "shows no cost word in %s",
    async (locale) => {
      renderWizard({ locale })
      const scan = () =>
        expect(document.body.textContent).not.toMatch(
          /\$|estimat|\bcap\b|reserved|r[ée]serv[ée]|co[uû]t|limite|cost|charge|frais/i
        )
      scan()
      fireEvent.change(screen.getByLabelText("Brief"), {
        target: { value: "Studio" },
      })
      fireEvent.click(
        screen.getByRole("button", {
          name: locale === "fr" ? "Planifier la page" : "Plan the page",
        })
      )
      await screen.findByLabelText(
        locale === "fr" ? "Nom de la page" : "Page name"
      )
      scan()
    }
  )
})

describe("chosen content type on both execution routes", () => {
  test.each((["en", "fr"] as const).flatMap((locale) =>
    ([false, true] as const).map((local) => ({ locale, local }))))
  ("$locale local=$local keeps Page through outline and Start", async ({ locale, local }) => {
    vi.mocked(generatePageOutlineLocal).mockResolvedValue({ ok: true, value: OUTLINE } as never)
    vi.mocked(startLocalPageJob).mockResolvedValue({ ok: true, value: "job-9" } as never)
    fn("cms/aiJobs:startPageJob").mockResolvedValue("job-9")
    renderWizard({ locale, initialLocale: locale, pageType: "page", route: local ? { engine: "claude", ready: true } : null })
    const messages = locale === "fr" ? fr : en
    expect(screen.getByRole("dialog")).toHaveAccessibleName(
      locale === "fr" ? "Créer une page avec le Créateur de pages" : "Create a page with Page creator"
    )
    fireEvent.change(screen.getByLabelText(messages.pages.aiWrite.wizard.brief), { target: { value: "A launch page" } })
    fireEvent.click(screen.getByRole("button", { name: messages.pages.aiWrite.wizard.plan }))
    await screen.findByLabelText(messages.pages.newForm.nameLabel)
    expect(local ? generatePageOutlineLocal : fn("agents/contentWriter:generatePageOutline"))
      .toHaveBeenCalledWith({ pageType: "page", brief: "A launch page", locale })
    fireEvent.click(screen.getByRole("button", { name: messages.pages.aiWrite.wizard.start }))
    await waitFor(() => expect(local ? startLocalPageJob : fn("cms/aiJobs:startPageJob")).toHaveBeenCalledOnce())
    const input = local ? vi.mocked(startLocalPageJob).mock.calls[0]![0] : fn("cms/aiJobs:startPageJob").mock.calls[0]![0].input
    expect(input).toMatchObject({ pageType: "page", kind: "write", locale, brief: "A launch page" })
    expect(local ? fn("cms/aiJobs:startPageJob") : startLocalPageJob).not.toHaveBeenCalled()
  })
})

describe("Writing on a local tool", () => {
  test("on this computer without an API connection: plans and starts through the local actions", async () => {
    mocks.gate = { state: "needs_setup", setup: ["required"] }
    mocks.data["cms/aiSettings:status"] = { ...READY_STATUS, assistants: [{ ...READY_STATUS.assistants[0], ready: false }] }
    vi.mocked(generatePageOutlineLocal).mockResolvedValue({ ok: true, value: OUTLINE } as never)
    vi.mocked(startLocalPageJob).mockResolvedValue({ ok: true, value: "job-9" } as never)
    renderWizard({ route: { engine: "claude", ready: true } })
    await planPage()
    expect(generatePageOutlineLocal).toHaveBeenCalledWith({ pageType: "page", brief: "A page about the studio.", locale: "en" })
    fireEvent.click(screen.getByRole("button", { name: "Start" }))
    await waitFor(() => expect(startLocalPageJob).toHaveBeenCalledOnce())
    expect(vi.mocked(startLocalPageJob).mock.calls[0]![0]).toMatchObject({ kind: "write", locale: "en" })
    // The API route is never taken.
    expect(fn("agents/contentWriter:generatePageOutline")).not.toHaveBeenCalled()
    expect(fn("cms/aiJobs:startPageJob")).not.toHaveBeenCalled()
  })

  // Review 9 P2: the local route shows the same archived-block recovery as the API route.
  test.each([
    ["en", "A section uses an archived block. Choose another block for that section, or restore the block in Blocks."],
    ["fr", "Une section utilise un bloc archivé. Choisissez un autre bloc pour cette section, ou restaurez le bloc dans Blocs."],
  ] as const)("%s on a local tool, Start refused for an archived block names the recovery", async (locale, message) => {
    vi.mocked(generatePageOutlineLocal).mockResolvedValue({ ok: true, value: OUTLINE } as never)
    vi.mocked(startLocalPageJob).mockResolvedValue({ ok: false, refusal: "BLOCK_TYPE_ARCHIVED" } as never)
    renderWizard({ locale, route: { engine: "codex", ready: true } })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Planifier la page" : "Plan the page" }))
    await screen.findByLabelText(locale === "fr" ? "Nom de la page" : "Page name")
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Démarrer" : "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(fn("cms/aiJobs:startPageJob")).not.toHaveBeenCalled()
  })

  // M-G5: a language removed in another tab names its fix, never "Try again".
  test.each([
    ["en", "This content language is no longer enabled. Refresh and choose an enabled language with saved content. (LOCALE_NOT_ENABLED)"],
    ["fr", "Cette langue de contenu n’est plus activée. Actualisez et choisissez une langue activée dont le contenu est enregistré. (LOCALE_NOT_ENABLED)"],
  ] as const)("%s on a local tool, Start refused for a language that is not enabled names the fix", async (locale, message) => {
    vi.mocked(generatePageOutlineLocal).mockResolvedValue({ ok: true, value: OUTLINE } as never)
    vi.mocked(startLocalPageJob).mockResolvedValue({ ok: false, refusal: "LOCALE_NOT_ENABLED" } as never)
    renderWizard({ locale, route: { engine: "codex", ready: true } })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "Studio" } })
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Planifier la page" : "Plan the page" }))
    await screen.findByLabelText(locale === "fr" ? "Nom de la page" : "Page name")
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Démarrer" : "Start" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(fn("cms/aiJobs:startPageJob")).not.toHaveBeenCalled()
  })

  test("on an API service the wizard keeps its Convex calls", async () => {
    renderWizard({ route: { engine: null } })
    await planPage()
    expect(fn("agents/contentWriter:generatePageOutline")).toHaveBeenCalledOnce()
    expect(generatePageOutlineLocal).not.toHaveBeenCalled()
  })

  test.each([
    ["en", "Page creator runs with a local tool. Open the admin on the computer that runs formulacms, or choose an API connection in Settings › AI.", "Settings › AI"],
    ["fr", "Le Créateur de pages utilise un outil local. Ouvrez l'administration sur l'ordinateur qui exécute formulacms, ou choisissez une connexion API dans Paramètres › IA.", "Paramètres › IA"],
  ] as const)("a stale tab (%s): Convex refuses the API run and the wizard says why, with a link", async (locale, text, link) => {
    fn("agents/contentWriter:generatePageOutline").mockRejectedValue(new ConvexError("AI_ASSISTANT_RUNS_ON_LOCAL_TOOL"))
    renderWizard({ locale })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "About" } })
    fireEvent.click(screen.getByRole("button", { name: locale === "fr" ? "Planifier la page" : "Plan the page" }))
    expect(await screen.findByTestId("local-tool-elsewhere")).toHaveTextContent(text)
    expect(screen.getByRole("link", { name: link })).toHaveAttribute("href", "/admin/settings/ai")
  })

  test("a local action's other-device refusal shows the same message", async () => {
    vi.mocked(generatePageOutlineLocal).mockResolvedValue({ ok: false, refusal: "LOCAL_TOOL_OTHER_DEVICE" } as never)
    renderWizard({ route: { engine: "codex", ready: true } })
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "About" } })
    fireEvent.click(screen.getByRole("button", { name: "Plan the page" }))
    expect(await screen.findByTestId("local-tool-elsewhere")).toBeInTheDocument()
  })
})


test.each([
  { locale: "en" as const, title: "AI walk EN 0044", slug: "ai-walk-en-0044" },
  { locale: "fr" as const, title: "Ma boulangerie à Montréal", slug: "ma-boulangerie-a-montreal" },
])("silver walk $locale: the entered title wins over the plan and keeps editable metadata", async ({ locale, title, slug }) => {
  const words = (locale === "fr" ? fr : en).pages.aiWrite.wizard
  const { nameLabel } = (locale === "fr" ? fr : en).pages.newForm
  const settings = (locale === "fr" ? fr : en).editor.settings
  const id = "typed-title-job"
  fn("cms/aiJobs:startPageJob").mockResolvedValue(id)
  renderWizard({ locale, initialLocale: locale, initialTitle: `  ${title}  ` })
  fireEvent.change(screen.getByLabelText(words.brief), { target: { value: "A bakery page" } })
  fireEvent.click(screen.getByRole("button", { name: words.plan }))
  await screen.findByLabelText(nameLabel)
  expect(screen.getByLabelText(nameLabel)).toHaveValue(title)
  expect(screen.getByLabelText(settings.slug)).toHaveValue(slug)
  expect(screen.getByLabelText(words.metaTitle)).toHaveValue(title)
  expect(screen.getByLabelText(words.metaDescription)).toHaveValue(OUTLINE.metaDescription)
  fireEvent.click(screen.getByRole("button", { name: words.back }))
  fn("agents/contentWriter:generatePageOutline").mockResolvedValueOnce({
    ...OUTLINE,
    title: "A second planned title",
    slug: "a-second-planned-url",
    metaTitle: "A second planned search title",
  })
  fireEvent.click(screen.getByRole("button", { name: words.plan }))
  await screen.findByLabelText(nameLabel)
  expect(screen.getByLabelText(nameLabel)).toHaveValue(title)
  expect(screen.getByLabelText(settings.slug)).toHaveValue(slug)
  expect(screen.getByLabelText(words.metaTitle)).toHaveValue(title)
  // The owner still controls the final outline fields.
  fireEvent.change(screen.getByLabelText(nameLabel), { target: { value: `${title} edited` } })
  fireEvent.change(screen.getByLabelText(settings.slug), { target: { value: `${slug}-edited` } })
  fireEvent.change(screen.getByLabelText(words.metaTitle), { target: { value: `${title} meta` } })
  fireEvent.click(screen.getByRole("button", { name: words.start }))
  await waitFor(() => expect(fn("cms/aiJobs:startPageJob")).toHaveBeenCalledWith({ input: {
    kind: "write", pageType: "page", brief: "A bakery page", locale,
    meta: { title: `${title} edited`, slug: `${slug}-edited`, metaTitle: `${title} meta`, metaDescription: OUTLINE.metaDescription },
    rows: OUTLINE.outline.map(({ type, purpose }) => ({ blockType: type, purpose })),
  } }))
})

describe.each(["en", "fr"] as const)("B234 %s: owner metadata across plans", (locale) => {
  const words = (locale === "fr" ? fr : en).pages.aiWrite.wizard
  const { nameLabel } = (locale === "fr" ? fr : en).pages.newForm
  const settings = (locale === "fr" ? fr : en).editor.settings
  const labels = {
    title: nameLabel,
    slug: settings.slug,
    metaTitle: words.metaTitle,
    metaDescription: words.metaDescription,
  }
  const nextPlan = {
    ...OUTLINE,
    title: "A different page",
    slug: "a-different-page",
    metaTitle: "A different search title",
    metaDescription: "A different search description.",
  }
  const edits = {
    title: locale === "fr" ? "Ma boulangerie à Montréal" : "My neighbourhood bakery",
    slug: "my-chosen-url",
    metaTitle: "My chosen search title",
    metaDescription: "My chosen search description.",
  }
  const linkedSlug = locale === "fr" ? "ma-boulangerie-a-montreal" : "my-neighbourhood-bakery"

  async function firstPlan() {
    fireEvent.change(screen.getByLabelText(words.brief), { target: { value: "Bakery page" } })
    fireEvent.click(screen.getByRole("button", { name: words.plan }))
    await screen.findByLabelText(nameLabel)
  }

  async function planAgain() {
    fn("agents/contentWriter:generatePageOutline").mockResolvedValueOnce(nextPlan)
    fireEvent.click(screen.getByRole("button", { name: words.back }))
    fireEvent.click(screen.getByRole("button", { name: words.plan }))
    await screen.findByLabelText(nameLabel)
  }

  function expectMetadata(expected: typeof edits) {
    for (const field of Object.keys(labels) as (keyof typeof labels)[]) {
      expect(screen.getByLabelText(labels[field])).toHaveValue(expected[field])
    }
  }

  test("all four owner edits survive Back → Plan and reach the job", async () => {
    renderWizard({ locale, initialLocale: locale })
    await firstPlan()
    for (const field of Object.keys(labels) as (keyof typeof labels)[]) {
      fireEvent.change(screen.getByLabelText(labels[field]), { target: { value: edits[field] } })
    }
    await planAgain()
    expectMetadata(edits)
    fn("cms/aiJobs:startPageJob").mockResolvedValue("owned-meta-job")
    fireEvent.click(screen.getByRole("button", { name: words.start }))
    await waitFor(() => expect(fn("cms/aiJobs:startPageJob")).toHaveBeenCalledWith({ input: {
      kind: "write", pageType: "page", brief: "Bakery page", locale, meta: edits,
      rows: OUTLINE.outline.map(({ type, purpose }) => ({ blockType: type, purpose })),
    } }))
  })

  test.each(["title", "slug", "metaTitle", "metaDescription"] as const)(
    "editing only %s keeps that field while untouched fields refresh",
    async (field) => {
      renderWizard({ locale, initialLocale: locale })
      await firstPlan()
      fireEvent.change(screen.getByLabelText(labels[field]), { target: { value: edits[field] } })
      await planAgain()
      expectMetadata({
        title: nextPlan.title,
        slug: field === "title" ? linkedSlug : nextPlan.slug,
        metaTitle: nextPlan.metaTitle,
        metaDescription: nextPlan.metaDescription,
        [field]: edits[field],
      })
      if (field === "slug") {
        fireEvent.change(screen.getByLabelText(nameLabel), { target: { value: edits.title } })
        expect(screen.getByLabelText(settings.slug)).toHaveValue(edits.slug)
      }
    }
  )

  test("deliberately cleared fields stay empty across planning", async () => {
    renderWizard({ locale, initialLocale: locale })
    await firstPlan()
    for (const field of ["slug", "title", "metaTitle", "metaDescription"] as const) {
      fireEvent.change(screen.getByLabelText(labels[field]), { target: { value: "" } })
    }
    await planAgain()
    expectMetadata({ title: "", slug: "", metaTitle: "", metaDescription: "" })
    expect(screen.getByRole("button", { name: words.start })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(nameLabel), { target: { value: edits.title } })
    expect(screen.getByLabelText(settings.slug)).toHaveValue("")
  })

  test("an unedited slug follows the owner's title before and after replanning", async () => {
    renderWizard({ locale, initialLocale: locale })
    await firstPlan()
    fireEvent.change(screen.getByLabelText(nameLabel), { target: { value: edits.title } })
    expect(screen.getByLabelText(settings.slug)).toHaveValue(linkedSlug)
    await planAgain()
    expect(screen.getByLabelText(settings.slug)).toHaveValue(linkedSlug)
    fireEvent.change(screen.getByLabelText(nameLabel), { target: { value: `${edits.title} again` } })
    expect(screen.getByLabelText(settings.slug)).toHaveValue(`${linkedSlug}-again`)
  })

  test("closing and reopening drops the previous session's field ownership", async () => {
    const view = renderWizard({ locale, initialLocale: locale })
    await firstPlan()
    for (const field of Object.keys(labels) as (keyof typeof labels)[]) {
      fireEvent.change(screen.getByLabelText(labels[field]), { target: { value: edits[field] } })
    }
    // This helper controls open; observing the close callback alone does not close it.
    view.rerender(
      <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
        <LocalRouteProvider assistant="pageCreator" routeData={null}>
          <PageWizard pageType="page" open={false} onOpenChange={vi.fn()} languages={[locale]} initialLocale={locale} defaultLocale="en" />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    view.rerender(
      <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
        <LocalRouteProvider assistant="pageCreator" routeData={null}>
          <PageWizard pageType="page" open onOpenChange={vi.fn()} languages={[locale]} initialLocale={locale} defaultLocale="en" />
        </LocalRouteProvider>
      </NextIntlClientProvider>
    )
    await firstPlan()
    await planAgain()
    expectMetadata(nextPlan)
  })
})
