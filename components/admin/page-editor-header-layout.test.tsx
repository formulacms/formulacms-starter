import { readFileSync } from "node:fs"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { createTranslator } from "next-intl"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import type { Page, PrePublishChecklist } from "./page-editor/lib/types"
import type { PreviewFieldSelection } from "./visual-editing-types"
import { adminContentTypes } from "@/lib/admin/content-types"
import type { AdminAiTranslationHostProps } from "./contributions/ai-translation"

// Mounted production header; jsdom proves structure/semantics, not pixel width.
// Browser geometry is a separate runtime receipt, never inferred from classes.
const mocks = vi.hoisted(() => ({
  saveState: null as { hasUnsaved: boolean; isSaving: boolean } | null,
  editingLocked: false,
  convex: { query: vi.fn(async () => []) },
  enabledLocales: ["en"] as string[],
  includeNonRoutableType: false,
  previewSelectField: null as null | ((target: PreviewFieldSelection, result?: { status: "activated" }) => void),
  translationBusy: false,
  checklist: {
    canPublish: true,
    blockers: [],
    warnings: [],
  } as PrePublishChecklist,
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => mocks.convex,
  useMutation: () =>
    vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") {
      return { ownerId: "owner-1", role: "admin" }
    }
    if (name === "cms/settings:getSiteConfig") {
      return {
        defaultLocale: "en",
        enabledLocales: mocks.enabledLocales,
        timezone: "UTC",
      }
    }
    if (name === "cms/pages:getPrePublishChecklist") {
      return mocks.checklist
    }
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length ? { checklist: mocks.checklist } : {},
}))

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))

vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))

vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => true),
  usePrompt: () => vi.fn(async () => null),
}))

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: (commands: Array<{ id: string }>) => {
    void commands
  },
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
}))
vi.mock("./page-editor/components/seo-panel", () => ({
  SeoPanel: () => <div data-testid="seo-panel" />,
}))
vi.mock("./page-editor/components/settings-panel", () => ({
  SettingsPanel: () => null,
}))
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: ({ onPreviewSelectField }: { onPreviewSelectField(target: PreviewFieldSelection): void }) => {
    mocks.previewSelectField = onPreviewSelectField
    return null
  },
}))

// Inert host: only mounted when a test passes aiTranslationRouteData.
vi.mock("./contributions/ai-translation", () => ({
  ADMIN_AI_TRANSLATION_BROWSER_BINDING: (props: AdminAiTranslationHostProps) =>
    props.children({
      fieldTranslate: undefined, busy: mocks.translationBusy, command: null,
      control: null, setTranslateOpen() {}, runPushedTranslate() {}, panel: null,
    }),
}))

vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

vi.mock("@/lib/admin/content-types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin/content-types")>()
  return {
    ...actual,
    // A non-routable type has no address; the test marks Page as one.
    adminContentTypes: () =>
      actual.adminContentTypes().map((type) =>
        mocks.includeNonRoutableType && type.type === "page"
          ? { ...type, routable: false }
          : type
      ),
  }
})

vi.mock("./page-editor/hooks/use-page-save", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./page-editor/hooks/use-page-save")>()
  return {
    ...actual,
    usePageSave: (...args: Parameters<typeof actual.usePageSave>) => ({
      ...actual.usePageSave(...args),
      ...mocks.saveState,
    }),
  }
})
vi.mock("@/components/edition/page-workflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/edition/page-workflow")>()
  return {
    ...actual,
    useEditionPageWorkflow: (...args: Parameters<typeof actual.useEditionPageWorkflow>) => ({
      ...actual.useEditionPageWorkflow(...args),
      editingLocked: mocks.editingLocked,
    }),
  }
})

import { PageEditor } from "./page-editor"

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.saveState = null
  mocks.editingLocked = false
  mocks.includeNonRoutableType = false
  mocks.translationBusy = false
  window.localStorage.clear()
  window.sessionStorage.clear()
})

const scenarios = (["en", "fr"] as const).flatMap((locale) =>
  [false, true].flatMap((multilingual) =>
    ["", "Title twelve", "T".repeat(80)].map((title) => ({
      locale,
      multilingual,
      title,
      length: title.length,
    }))
  )
)

test.each(scenarios)(
  "title priority and named actions: $locale M05=$multilingual length=$length",
  async ({ locale, multilingual, title }) => {
    mocks.enabledLocales = multilingual ? ["en", "fr"] : ["en"]
    const messages = locale === "fr" ? fr : en
    const copy = messages.editor.page
    const page = {
      _id: "page-1" as Id<"pages">,
      _creationTime: 1,
      slug: "about",
      localizedSlugs: {},
      pageType: "page",
      status: "published",
      createdAt: 100,
      updatedAt: 100,
      content: {
        en: { title, blocks: [] },
        fr: { title, blocks: [] },
      },
      createdBy: "owner-1",
    } as Page
    const view = render(
      <PageEditor
        page={page}
        hasStaging={false}
        stagingUpdatedAt={undefined}
        publication={{
          authority: "snapshot_active",
          lifecycleGeneration: 3,
          sharedDraftGeneration: 4,
          locales: ["en", "fr"].map((entry) => ({
            locale: entry,
            state: "published" as const,
            path: "/about",
            draftGeneration: 2,
            publicGeneration: 1,
            releaseGeneration: 1,
          })),
        }}
      />,
      { locale }
    )
    const header = view.container.querySelector("header")!
    // Only this editor cancels the shell's extra 8px; md+ keeps its padding.
    expect(header.parentElement).toHaveClass("max-md:-mx-2")
    expect(header).toHaveClass("-mx-4", "sm:mx-0")
    expect(view.container.querySelector(".overflow-y-auto")).toHaveClass("max-md:px-0", "md:p-6")
    const controls = within(header)
    const input = controls.getByRole("textbox", { name: copy.pageName })
    const save = controls.getByRole("button", { name: copy.save })
    const titleRow = input.closest(".col-span-3")!.parentElement!
    const toolbar = save.closest(".col-start-3")!.parentElement!
    // A missing name is a blocker before any Save; the layout is the same.
    const readinessShort = title
      ? messages.editor.readiness.readyShort
      : createTranslator({ locale, messages, namespace: "editor.readiness" })("blockerCount", { count: 1 })
    const readiness = controls.getByRole("button", {
      name: `${messages.editor.readiness.title}: ${readinessShort}`,
    })
    const published = controls.getByText(messages.pages.list.rowStatus.published)

    // One layout owner allocates the whole title row before toolbar wrapping.
    expect(header).toHaveClass("sm:flex-col", "sm:items-stretch")
    expect(titleRow.parentElement).toBe(header)
    expect(toolbar.parentElement).toBe(header)
    expect(titleRow).not.toBe(toolbar)
    expect(toolbar).not.toContainElement(input)
    expect(toolbar).not.toContainElement(titleRow)
    expect(titleRow).toHaveClass("sm:w-full", "sm:min-w-0")
    expect(input.closest(".col-span-3")).toHaveClass("sm:flex-1")
    expect(toolbar).toHaveClass("sm:w-full", "sm:min-w-0", "sm:flex-wrap")
    expect(toolbar).not.toHaveClass("sm:shrink-0")
    expect(
      titleRow.compareDocumentPosition(toolbar) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // Publication badge and readiness occupy distinct normal-flow sibling
    // branches; neither is positioned over, or nested inside, the other.
    const identity = input.closest(".col-span-3")!
    const attention = readiness.parentElement!
    expect(identity.parentElement).toBe(titleRow)
    expect(attention.parentElement).toBe(titleRow)
    expect(identity).toContainElement(published)
    expect(attention).not.toContainElement(published)
    expect(identity).not.toContainElement(readiness)
    expect(attention).toHaveClass("shrink-0")
    expect(attention).not.toHaveClass("absolute", "fixed")
    expect(attention).not.toHaveClass("sm:[&>button>span]:sr-only", "sm:[&>button]:size-8")
    expect(within(readiness).getByText(readinessShort))
      .toHaveClass("hidden", "sm:inline")
    expect(readiness).toHaveClass("min-h-11", "sm:h-8", "sm:min-h-8")
    expect(readiness).toHaveAttribute(
      "title",
      readiness.getAttribute("aria-label")
    )
    // Controls retain names even when their desktop labels become icons.
    for (const button of controls.getAllByRole("button")) {
      expect(button).toHaveAccessibleName()
    }
    expect(controls.queryByRole("tablist")).toBe(
      multilingual ? controls.getByRole("tablist") : null
    )
    // Presence | languages | actions: without a language switch there is one line.
    expect(toolbar.querySelectorAll(":scope > .w-px")).toHaveLength(multilingual ? 2 : 1)
    if (multilingual) {
      // The language switch keeps its width; a control that does not fit beside
      // it (Translate) wraps below it instead of covering a language tab.
      const tabs = controls.getByRole("tablist")
      expect(tabs).toHaveClass("shrink-0", "max-w-full")
      expect(tabs.parentElement).toHaveClass("flex-wrap", "min-w-0")
    }
    expect(input).toHaveValue(title)
    expect(input).toBeEnabled()
    fireEvent.change(input, { target: { value: "Edited title" } })
    expect(input).toHaveValue("Edited title")

    // Status details still activate the existing readiness popover.
    fireEvent.click(readiness)
    expect(within(document.body).getByRole("dialog")).toHaveTextContent(
      messages.editor.readiness.title
    )
  }
)


const saveCases = (["en", "fr"] as const).flatMap((locale) =>
  ["unchanged", "saving", "locked", "enabled"].map((state) => ({ locale, state }))
)

test.each(saveCases)("Save shows a reason only when locked: $locale $state", ({ locale, state }) => {
  mocks.enabledLocales = ["en"]
  mocks.editingLocked = state === "locked"
  mocks.saveState = {
    hasUnsaved: state === "enabled" || state === "saving",
    isSaving: state === "saving" || state === "locked",
  }
  const copy = (locale === "fr" ? fr : en).editor.page
  const view = render(
    <PageEditor
      page={{
        _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about",
        localizedSlugs: {}, pageType: "page", status: "draft",
        createdAt: 100, updatedAt: 100,
        content: { en: { title: "About", blocks: [] } },
        createdBy: "owner-1",
      } as Page}
      hasStaging={false}
      stagingUpdatedAt={undefined}
      publication={{
        authority: "snapshot_active", lifecycleGeneration: 3, sharedDraftGeneration: 4,
        locales: [{ locale: "en", state: "draft", draftGeneration: 2,
          publicGeneration: 1, releaseGeneration: 1 }],
      }}
    />,
    { locale }
  )
  const header = view.container.querySelector("header")!
  const save = header.querySelector<HTMLButtonElement>("[data-preview-save-control]")!
  // Owner, 2026-11-25: an unchanged or saving Save needs no line; only a lock (cause off screen) does.
  if (state === "enabled") expect(save).toBeEnabled()
  else expect(save).toBeDisabled()
  if (state !== "locked") {
    expect(save).not.toHaveAttribute("aria-describedby")
    expect(within(header).queryByText(copy.commands.reviewActive)).toBeNull()
    return
  }
  expect(save).toHaveAccessibleDescription(copy.commands.reviewActive)
  const line = document.getElementById(save.getAttribute("aria-describedby")!)!
  expect(line).toBeVisible()
  expect(line).toHaveTextContent(copy.commands.reviewActive)
  expect(line.parentElement).toBe(header)
  expect(line).toHaveClass("col-span-3", "text-xs", "text-muted-foreground")
})

describe("phone-width editor panel navigation", () => {
  afterEach(() => vi.unstubAllGlobals())

  function viewport(initialWidth: number) {
    let width = initialWidth
    const listeners = new Set<() => void>()
    const query = {
      get matches() {
        return width < 768
      },
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
    }
    const matchMedia = vi.fn(() => query)
    vi.stubGlobal("matchMedia", matchMedia)
    return {
      matchMedia,
      listeners,
      resize(nextWidth: number) {
        width = nextWidth
        for (const listener of listeners) listener()
      },
    }
  }

  function mountPanels({
    locale = "en",
    pageType = "page",
    targetDraftLocale,
  }: {
    locale?: "en" | "fr"
    pageType?: Page["pageType"]
    targetDraftLocale?: string
  } = {}) {
    mocks.enabledLocales = ["en", "fr"]
    const title = "About"
    const page = {
      _id: "page-1" as Id<"pages">,
      _creationTime: 1,
      slug: "about",
      localizedSlugs: {},
      pageType,
      status: "draft",
      createdAt: 100,
      updatedAt: 100,
      content: {
        en: { title, blocks: [] },
        fr: { title, blocks: [] },
      },
      createdBy: "owner-1",
    } as Page
    return render(
      <PageEditor
        page={page}
        hasStaging={false}
        stagingUpdatedAt={undefined}
        targetDraftLocale={targetDraftLocale}
        publication={{
          authority: "snapshot_active",
          lifecycleGeneration: 3,
          sharedDraftGeneration: 4,
          locales: ["en", "fr"].map((entry) => ({
            locale: entry,
            draftGeneration: 2,
            publicGeneration: 1,
            releaseGeneration: 1,
          })),
        }}
      />,
      { locale }
    )
  }

  test.each(["en", "fr"] as const)(
    "%s phone menu checks the active tab and opens SEO by keyboard",
    async (locale) => {
      const media = viewport(390)
      const copy = (locale === "en" ? en : fr).editor.page
      const view = mountPanels({ locale })
      expect(media.matchMedia).toHaveBeenCalledWith("(max-width: 767px)")
      expect(view.queryByRole("navigation", { name: copy.page })).toBeNull()
      const trigger = view.getByRole("button", { name: copy.moreActions })
      trigger.focus()
      fireEvent.keyDown(trigger, { key: "Enter" })
      const menu = within(await view.findByRole("menu"))
      const radios = menu.getAllByRole("menuitemradio")
      expect(radios.map((item) => item.textContent)).toEqual([
        copy.tabs.content,
        copy.tabs.seo,
        copy.tabs.settings,
        copy.tabs.history,
      ])
      expect(menu.getByRole("group", { name: copy.page })).toBeInTheDocument()
      expect(radios[0]).toHaveAttribute("aria-checked", "true")
      for (const item of radios.slice(1)) {
        expect(item).toHaveAttribute("aria-checked", "false")
      }
      const menuItems = view.getByRole("menu").querySelectorAll(
        '[role="menuitemradio"], [role="menuitem"]'
      )
      expect(Array.from(menuItems).slice(0, radios.length)).toEqual(radios)
      expect(menu.getByRole("menuitem", { name: copy.archive })).toBeInTheDocument()
      const seo = menu.getByRole("menuitemradio", { name: copy.tabs.seo })
      seo.focus()
      fireEvent.keyDown(seo, { key: "Enter" })
      expect(await view.findByTestId("seo-panel")).toBeInTheDocument()
      await waitFor(() => expect(trigger).toHaveFocus())
      fireEvent.keyDown(trigger, { key: "Enter" })
      expect(await view.findByRole("menuitemradio", { name: copy.tabs.seo })).toHaveAttribute("aria-checked", "true")
      expect(view.getByRole("menuitemradio", { name: copy.tabs.content })).toHaveAttribute("aria-checked", "false")
    }
  )

  // The sticky preview bar publishes its height on this scroller
  // (live-preview-frame); focus and scrollIntoView stop below the bar.
  test.each([390, 1440])("%i px main scroller pads its top by the preview bar height", (width) => {
    viewport(width)
    const scroller = mountPanels().container.querySelector("[data-preview-scroller]")
    // The bar sticks below the scroller's own top padding (p-4, md:p-6).
    // `relative` keeps the hidden labels of the open form in here.
    // Its scroll bar keeps its place, or the preview's width and height change without end.
    expect(scroller).toHaveClass("relative", "overflow-y-auto", "[scrollbar-gutter:stable]", "p-4", "md:p-6",
      "scroll-pt-[calc(var(--preview-bar-height,0px)+1.5rem)]",
      "md:scroll-pt-[calc(var(--preview-bar-height,0px)+2rem)]")
  })

  // Any room to scroll in the document lets a click in the preview move
  // the editor's top buttons out of view. jsdom has no layout, so this compares
  // the editor's height and margin with the paddings of the shell's <main>.
  test("the editor and the paddings of <main> together are exactly as high as the window", () => {
    viewport(1440)
    const root = mountPanels().container
      .querySelector("[data-preview-scroller]")!
      .closest(".flex-col.max-md\\:-mx-2")!
    const main = /data-admin-main=""\s+className=\{cn\([^"]*"([^"]+)"/.exec(
      readFileSync("components/admin/admin-shell.tsx", "utf8")
    )![1]!
    // The last class of the widest matching breakpoint wins; 1 step = 0.25rem.
    const at = (classes: string, width: "" | "md:" | "lg:", pattern: RegExp) => {
      const prefixes = width === "lg:" ? ["lg:", "md:", ""] : width === "md:" ? ["md:", ""] : [""]
      for (const prefix of prefixes) {
        const values = classes.split(/\s+/)
          .filter((name) => name.startsWith(prefix))
          .flatMap((name) => pattern.exec(name.slice(prefix.length))?.[1] ?? [])
        if (values.length > 0) return Number(values.at(-1))
      }
      return undefined
    }
    for (const width of ["", "md:", "lg:"] as const) {
      const top = at(main, width, /^(?:p|py|pt)-(\d+)$/)!
      const bottom = at(main, width, /^(?:p|py|pb)-(\d+)$/)!
      expect(at(root.className, width, /^h-\[calc\(100vh-([\d.]+)rem\)\]$/), `${width} height`).toBe(top / 4)
      expect(at(root.className, width, /^-mb-(\d+)$/), `${width} margin`).toBe(bottom)
    }
    // The space for the Help button would be room to scroll as well.
    expect(readFileSync("app/globals.css", "utf8")).toContain(
      "main[data-admin-main]:not(:has([data-preview-scroller])) {"
    )
  })

  test.each([768, 1280])(
    "%i px keeps the rail and the existing actions-only menu",
    async (width) => {
      viewport(width)
      const copy = en.editor.page
      const view = mountPanels()
      const rail = within(view.getByRole("navigation", { name: copy.page }))
      expect(rail.getAllByRole("button").map((button) => button.title)).toEqual([
        copy.tabs.content,
        copy.tabs.seo,
        copy.tabs.settings,
        copy.tabs.history,
      ])
      expect(rail.getByRole("button", { name: copy.tabs.content })).toHaveAttribute("aria-pressed", "true")
      fireEvent.keyDown(view.getByRole("button", { name: copy.moreActions }), { key: "Enter" })
      const menu = within(await view.findByRole("menu"))
      expect(menu.queryAllByRole("menuitemradio")).toHaveLength(0)
      expect(menu.queryByRole("group", { name: copy.page })).toBeNull()
      expect(menu.getByRole("menuitem", { name: copy.archive })).toBeInTheDocument()
    }
  )

  test.each((["en", "fr"] as const).flatMap((locale) =>
    [390, 1440].map((width) => ({ locale, width }))
  ))("a non-routable type has no SEO navigation: $locale at $width", async ({ locale, width }) => {
    viewport(width)
    mocks.includeNonRoutableType = true
    expect(adminContentTypes().find((type) => type.type === "page")).toMatchObject({ routable: false })
    const copy = (locale === "fr" ? fr : en).editor.page
    const view = mountPanels({ locale, pageType: "page" })
    const expected = [copy.tabs.content, copy.tabs.settings, copy.tabs.history]
    if (width < 768) {
      fireEvent.keyDown(view.getByRole("button", { name: copy.moreActions }), { key: "Enter" })
      const menu = within(await view.findByRole("menu"))
      expect(menu.queryByRole("menuitemradio", { name: copy.tabs.seo })).toBeNull()
      expect(menu.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(expected)
    } else {
      const rail = within(view.getByRole("navigation", { name: copy.page }))
      expect(rail.queryByRole("button", { name: copy.tabs.seo })).toBeNull()
      expect(rail.getAllByRole("button").map((button) => button.title)).toEqual(expected)
    }
  })

  test("a phone target draft keeps its tabs reachable without History or page actions", async () => {
    viewport(390)
    const copy = en.editor.page
    const view = mountPanels({ targetDraftLocale: "fr" })
    expect(view.queryByRole("navigation", { name: copy.page })).toBeNull()
    fireEvent.keyDown(view.getByRole("button", { name: copy.moreActions }), { key: "Enter" })
    const menu = within(await view.findByRole("menu"))
    expect(menu.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      copy.tabs.content, copy.tabs.seo, copy.tabs.settings,
    ])
    expect(menu.queryByRole("menuitemradio", { name: copy.tabs.history })).toBeNull()
    expect(menu.queryAllByRole("menuitem")).toHaveLength(0)
    fireEvent.click(menu.getByRole("menuitemradio", { name: copy.tabs.seo }))
    expect(await view.findByTestId("seo-panel")).toBeInTheDocument()
  })

  test("the editor switches at 767/768 px and releases its media subscription", async () => {
    const media = viewport(768)
    const copy = en.editor.page
    const view = mountPanels()
    expect(view.getByRole("navigation", { name: copy.page })).toBeInTheDocument()
    act(() => media.resize(767))
    expect(view.queryByRole("navigation", { name: copy.page })).toBeNull()
    fireEvent.keyDown(view.getByRole("button", { name: copy.moreActions }), { key: "Enter" })
    const content = await view.findByRole("menuitemradio", { name: copy.tabs.content })
    expect(content).toHaveAttribute("aria-checked", "true")
    fireEvent.keyDown(content, { key: "Escape" })
    await waitFor(() => expect(view.queryByRole("menu")).toBeNull())
    act(() => media.resize(768))
    expect(view.getByRole("navigation", { name: copy.page })).toBeInTheDocument()
    view.unmount()
    expect(media.listeners.size).toBe(0)
  })
})


test("the admin shell keeps its existing phone padding for other routes", () => {
  const shell = readFileSync("components/admin/admin-shell.tsx", "utf8")
  expect(shell).toContain('className="min-h-screen min-w-0 flex-1 p-6 pt-14 md:ml-60 md:pt-6 lg:p-8"')
  expect(shell).toContain('"min-h-screen min-w-0 flex-1 p-6 pt-14 md:pt-6 lg:p-8"')
  expect(shell).not.toMatch(/max-md:(?:-mx-2|px-0)/)
})

// Below sm the header Copy opener is hidden, so More carries it and
// opens the same popover. jsdom proves wiring and focus, not 390 px geometry.
test.each(["en", "fr"] as const)(
  "More menu opens Copy between languages on a phone: %s",
  async (locale) => {
    mocks.enabledLocales = ["en", "fr"]
    const messages = locale === "fr" ? fr : en
    const copy = messages.editor.page
    const transfer = messages.editor.transfer
    const renderEditor = () =>
      render(
        <PageEditor
          page={{
            _id: "page-1" as Id<"pages">, _creationTime: 1, slug: "about",
            localizedSlugs: {}, pageType: "page", status: "draft",
            createdAt: 100, updatedAt: 100,
            content: {
              en: { title: "About", blocks: [] },
              fr: { title: "À propos", blocks: [] },
            },
            createdBy: "owner-1",
          } as Page}
          hasStaging={false}
          stagingUpdatedAt={undefined}
          aiTranslationRouteData={{} as never}
          publication={{
            authority: "snapshot_active", lifecycleGeneration: 3, sharedDraftGeneration: 4,
            locales: ["en", "fr"].map((entry) => ({
              locale: entry, state: "draft" as const, draftGeneration: 2,
              publicGeneration: 1, releaseGeneration: 1,
            })),
          }}
        />,
        { locale }
      )
    const openMenu = async () => {
      fireEvent.keyDown(screen.getByRole("button", { name: copy.moreActions }), {
        key: "Enter",
      })
      return within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: copy.copyBetweenLocales,
      })
    }

    renderEditor()
    // Desktop opener is untouched.
    expect(screen.getByRole("button", { name: copy.copyBetweenLocales })).toHaveAttribute(
      "class",
      "hidden size-8 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 sm:flex"
    )
    const item = await openMenu()
    expect(item).toHaveClass("sm:hidden", "min-h-11")
    expect(item.previousElementSibling).toHaveAttribute(
      "data-slot",
      "dropdown-menu-label"
    )
    fireEvent.click(item)

    // Same popover: Copy and Push, and the menu's close focus does not shut it.
    const dialog = await screen.findByRole("dialog")
    await new Promise((resolve) => setTimeout(resolve, 20))
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(dialog).toBeInTheDocument()
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    const other = locale === "fr" ? "EN" : "FR"
    const current = locale.toUpperCase()
    within(dialog).getByRole("button", {
      name: new RegExp(`^${transfer.copyFrom} ${other}`),
    })
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: transfer.sendToAnother.replace("{locale}", current),
      })
    )
    expect(
      within(dialog).getAllByRole("button").some((button) =>
        button.textContent?.startsWith(`${current}${other}`)
      )
    ).toBe(true)

    // Escape closes it and focus goes back to More, the visible opener.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() =>
      expect(screen.getByRole("button", { name: copy.moreActions })).toHaveFocus()
    )

    // A running translation disables the menu opener like the desktop one.
    cleanup()
    mocks.translationBusy = true
    renderEditor()
    expect(screen.getByRole("button", { name: copy.copyBetweenLocales })).toBeDisabled()
    expect(await openMenu()).toHaveAttribute("aria-disabled", "true")
  }
)
