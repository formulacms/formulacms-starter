import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
const headingDoc = (text: string) => JSON.stringify(buildPMDocForContract(text, { contract: "title" }))
vi.mock("./page-editor/components/heading-input", async () => {
  const { readPageHeading } = await import("@/convex/lib/contentTypes/pageHeading")
  const { buildPMDocForContract } = await import("@/convex/lib/richtext/build")
  // Orchestration seam; heading-batch and header-layout exercise the real island.
  return { HeadingInput: ({ id = "page-title", value, label, disabled, invalid, describedBy, onChange }: Parameters<typeof import("./page-editor/components/heading-input").HeadingInput>[0]) => (
    <input id={id} aria-label={label} aria-invalid={invalid || undefined}
      aria-describedby={describedBy} disabled={disabled}
      value={readPageHeading({ heading: value })}
      onChange={(event) => onChange(JSON.stringify(buildPMDocForContract(event.target.value, { contract: "title" })))} />
  ) }
})
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Page } from "./page-editor/lib/types"
import type { AdminPageHistoryHostProps } from "./contributions/history"
import type { AdminAiTranslationHostProps } from "./contributions/ai-translation"

// One publish state per language (B423). The editor shows each language's own
// "Unpublished changes" badge and Publish button, in the session and after the
// server data is refreshed. Only shipped parts are used: the Page type with
// its heading; panels that are not under test stay out of the way.

const mocks = vi.hoisted(() => ({
  enabledLocales: ["en", "fr"],
  toastSuccess: vi.fn(),
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  history: null as null | AdminPageHistoryHostProps,
  translation: null as null | AdminAiTranslationHostProps,
  imageClicks: 0,
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => ({
    query: vi.fn(async (reference: unknown) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/menuMembership:isPageInLiveMenu") return false
      if (name === "cms/menuMembership:listPageLiveMenus") return { slugs: [], truncated: false }
      if (name === "cms/publication:listPublishedPageReferrers" ||
          name === "cms/publication:listPublishedPageDescendants") return { pages: [], more: 0 }
      if (name === "cms/pages:getPrePublishChecklist") return { canPublish: true, blockers: [], warnings: [] }
      if (name === "cms/publication:previewPublishedDescendantMoves") return { pages: [], total: 0 }
      return []
    }),
  }),
  useMutation: (reference: unknown) =>
    (mocks.mutations[getFunctionName(reference as never)] ??= vi.fn(
      async () => ({ status: "acquired", updatedAt: 101, generation: 1 })
    )),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/publication:getChildMoveFailure") return null
    if (name === "cms/settings:getSiteConfig") {
      return { defaultLocale: "en", enabledLocales: mocks.enabledLocales, timezone: "UTC" }
    }
    if (name === "cms/pages:getPrePublishChecklist") return { canPublish: true, blockers: [], warnings: [] }
    if (name === "cms/pages:listActiveEditors") return []
    if (name === "cms/pages:getPageEditorLock") return { status: "available" }
    return undefined
  },
  useQueries: (queries: Record<string, unknown>) =>
    Object.keys(queries).length
      ? { checklist: { canPublish: true, blockers: [], warnings: [] } }
      : {},
}))

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock("sonner", () => ({
  toast: { dismiss: vi.fn(), error: vi.fn(), loading: vi.fn(), message: vi.fn(), success: mocks.toastSuccess },
}))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))
vi.mock("@/components/admin/command-palette", () => ({ useRegisterAdminCommands: () => {} }))
vi.mock("./content-type-fields-panel", () => ({ ContentTypeFieldsPanel: () => null }))
// A stand-in for the SEO panel: it only changes the share image, a field every
// language shares.
vi.mock("./page-editor/components/seo-panel", () => ({
  SeoPanel: ({ onSeoOgImageChange }: { onSeoOgImageChange(value: string): void }) => (
    <button type="button" onClick={() => onSeoOgImageChange(`/shared-${++mocks.imageClicks}.png`)}>share image</button>
  ),
}))
vi.mock("./page-editor/components/blocks-panel", () => ({ BlocksPanel: () => null }))
// The History panel is a core seam: only its restore callback is needed.
vi.mock("./page-editor/components/snapshot-history-panel", () => ({
  SnapshotHistoryPanelSlot: (props: AdminPageHistoryHostProps) => {
    mocks.history = props
    return <p>History panel</p>
  },
}))
vi.mock("./contributions/ai-translation", () => ({
  ADMIN_AI_TRANSLATION_BROWSER_BINDING: (props: AdminAiTranslationHostProps) => {
    mocks.translation = props
    return props.children({
      fieldTranslate: undefined,
      busy: false,
      command: null,
      control: null,
      setTranslateOpen() {},
      runPushedTranslate() {},
    })
  },
}))

import { PageEditor } from "./page-editor"

const pageId = "page-1" as Id<"pages">
type Messages = typeof en
type AdminLocale = "en" | "fr"
const messages: Record<AdminLocale, Messages> = { en, fr: fr as unknown as Messages }
const TITLES: Record<string, string> = { en: "About", fr: "À propos", es: "Acerca" }

function page(): Page {
  return {
    _id: pageId,
    _creationTime: 1,
    slug: "about",
    localizedSlugs: { fr: "a-propos", es: "acerca" },
    pageType: "page",
    status: "published",
    publishedAt: 50,
    createdAt: 100,
    updatedAt: 100,
    content: Object.fromEntries(
      Object.entries(TITLES).map(([locale, title]) => [
        locale,
        { title, heading: headingDoc(title), blocks: [] },
      ])
    ),
    createdBy: "owner-1",
  } as Page
}

type Entry = {
  locale: string
  state?: "published" | "draft"
  draftGeneration?: number
  publicGeneration?: number
}

function publication(entries: Entry[], sharedDraftGeneration = 4) {
  return {
    authority: "snapshot_active" as const,
    lifecycleGeneration: 3,
    sharedDraftGeneration,
    locales: entries.map((entry) => ({
      locale: entry.locale,
      state: entry.state ?? "published",
      path: `/${entry.locale}`,
      draftGeneration: entry.draftGeneration ?? 2,
      publicGeneration: entry.publicGeneration ?? 7,
      releaseGeneration: 1,
      ...((entry.state ?? "published") === "published"
        ? { currentSnapshotId: `snap-${entry.locale}` as Id<"pagePublishedSnapshots"> }
        : {}),
    })),
  }
}

type Setup = {
  entries: Entry[]
  draftLocales?: string[]
  // The server's list of languages whose live version lacks a shared field.
  sharedPendingLocales?: string[]
  sharedDraftGeneration?: number
  contentLocale?: string
  initialPanel?: "blocks" | "settings"
  h1Warning?: boolean
}
function editor({ entries, draftLocales, sharedPendingLocales, sharedDraftGeneration, contentLocale, initialPanel, h1Warning }: Setup) {
  return (
    <ConfirmProvider>
      <PageEditor
        page={(() => {
          const result = page()
          if (h1Warning) {
            const block = createSampleBlock("rich-text")
            block.primary.heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Section" }] }] })
            const content = result.content!.en! as NonNullable<Extract<Page, { pageType: "page" }>["content"]>[string]
            content.blocks = [block]
          }
          return result
        })()}
        requestedLocale={contentLocale}
        initialPanel={initialPanel}
        hasStaging={draftLocales ? draftLocales.length > 0 : false}
        {...(draftLocales ? { draftLocales } : {})}
        {...(sharedPendingLocales ? { sharedPendingLocales } : {})}
        stagingUpdatedAt={undefined}
        aiTranslationRouteData={{ mechanicalTranslation: {}, brandTranslation: {} } as never}
        publication={publication(entries, sharedDraftGeneration)}
      />
    </ConfirmProvider>
  )
}
const published = (...locales: string[]): Entry[] => locales.map((locale) => ({ locale }))

let admin: AdminLocale = "en"
const copy = () => messages[admin].editor.page
function mount(setup: Setup, adminLocale: AdminLocale = "en") {
  admin = adminLocale
  mocks.enabledLocales = setup.entries.map((entry) => entry.locale)
  const view = render(editor(setup), { locale: adminLocale })
  // Each save answers with the next draft generation; each publish with 8.
  // A shared Save answers with the next shared generation (5, then 6, ...).
  let generation = 2
  let sharedGeneration = setup.sharedDraftGeneration ?? 4
  mocks.mutations["cms/publication:saveEditorDraft"]!.mockImplementation(async (args: { shared?: unknown; localized?: unknown }) => ({
    updatedAt: 101,
    ...(args.localized ? { draftGeneration: ++generation } : {}),
    ...(args.shared ? { sharedDraftGeneration: ++sharedGeneration } : {}),
  }))
  mocks.mutations["cms/publication:publishLocale"]!.mockImplementation(async (args: { expectedPublicGeneration: number }) => ({ publicGeneration: args.expectedPublicGeneration + 1, snapshotId: "s", publishedAt: 102 }))
  mocks.mutations["cms/publication:discardLocaleDraft"]!.mockImplementation(async () => ({ generation: 9 }))
  return {
    rerender: (next: Setup) => view.rerender(editor(next)),
  }
}

const badge = () => screen.queryByText(copy().unpublishedChanges)
const publishButton = () => screen.getByRole("button", { name: copy().publish }) as HTMLButtonElement
const tab = (locale: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp("^" + locale.toUpperCase()) }))
const titleBox = () => screen.getByRole("textbox", { name: copy().pageTitle })
const tick = () => new Promise((resolve) => setTimeout(resolve, 100))
const settled = () => waitFor(() => expect(publishButton().title).toMatch(/Publish|Nothing to publish|Publier|Rien à publier/))

async function goTo(locale: string, title = TITLES[locale]!) {
  tab(locale)
  await waitFor(() => expect(titleBox()).toHaveValue(title))
  await settled()
}
async function saveEdit(value: string) {
  const calls = mocks.mutations["cms/publication:saveEditorDraft"]!.mock.calls.length
  fireEvent.change(titleBox(), { target: { value } })
  fireEvent.keyDown(window, { key: "s", ctrlKey: true })
  await tick()
  await waitFor(() => expect(mocks.mutations["cms/publication:saveEditorDraft"]!.mock.calls.length).toBe(calls + 1), { timeout: 5000 })
  await waitFor(() => expect(publishButton()).toBeEnabled())
}
async function publishOpen() {
  const calls = mocks.toastSuccess.mock.calls.length
  fireEvent.click(publishButton())
  await waitFor(() => expect(mocks.toastSuccess.mock.calls.length).toBe(calls + 1))
  await waitFor(() => expect(mocks.mutations["cms/publication:publishLocale"]!).toHaveBeenCalled())
}
async function discardOpen() {
  fireEvent.keyDown(screen.getByRole("button", { name: copy().moreActions }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("menuitem", { name: copy().discard.menuAction }))
  fireEvent.click(await screen.findByRole("button", { name: copy().discard.action }))
  await waitFor(() => expect(mocks.mutations["cms/publication:discardLocaleDraft"]!).toHaveBeenCalled())
}
function expectState(locale: string, state: "unpublished" | "clean") {
  const label = `${locale}: ${state}`
  if (state === "unpublished") {
    expect(badge(), label).not.toBeNull()
    expect(publishButton().disabled, label).toBe(false)
  } else {
    expect(badge(), label).toBeNull()
    expect(publishButton().disabled, label).toBe(true)
    expect(publishButton().title, label).toMatch(/Nothing to publish|Rien à publier/)
  }
}

describe("the publish state of each language (B423)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(mocks.mutations)) delete mocks.mutations[key]
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it.each([["fr", "en"], ["en", "fr"]] as const)(
    "%s saved, then %s published: the first language keeps its badge and its Publish button",
    async (first, second) => {
      mount({ entries: published("en", "fr"), contentLocale: first })
      await saveEdit("First edit")
      expectState(first, "unpublished")
      await goTo(second)
      expectState(second, "clean")
      await saveEdit("Second edit")
      await publishOpen()
      expectState(second, "clean")
      await goTo(first, "First edit")
      expectState(first, "unpublished")
    }
  )

  it("a clean language after another language's Save shows no badge and nothing to publish", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "fr" })
    await saveEdit("Changed")
    await goTo("en")
    expectState("en", "clean")
    expect(publishButton().title).toBe(en.editor.page.nothingToPublish.noChanges)
  })

  it("three languages: two saved, one published, each shows its own state", async () => {
    mount({ entries: published("en", "fr", "es"), contentLocale: "en" })
    await saveEdit("English edit")
    await goTo("fr")
    await saveEdit("French edit")
    await goTo("es")
    await saveEdit("Spanish edit")
    await publishOpen()
    expectState("es", "clean")
    await goTo("en", "English edit")
    expectState("en", "unpublished")
    await goTo("fr", "French edit")
    expectState("fr", "unpublished")
    await goTo("es", "Spanish edit")
    expectState("es", "clean")
  })

  it("after Publish the states hold before the refresh and after refreshed props arrive", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "fr" })
    await saveEdit("French edit")
    await goTo("en")
    await saveEdit("English edit")
    await publishOpen()
    // Before router.refresh() the props are still the old ones.
    expectState("en", "clean")
    await goTo("fr", "French edit")
    expectState("fr", "unpublished")
    // After the refresh the server says the same.
    view.rerender({
      entries: [
        { locale: "en", draftGeneration: 3, publicGeneration: 8 },
        { locale: "fr", draftGeneration: 3 },
      ],
      draftLocales: ["fr"],
      contentLocale: "fr",
    })
    await settled()
    expectState("fr", "unpublished")
    await goTo("en", "English edit")
    expectState("en", "clean")
  })

  it("Unpublish in one language lets it publish and leaves the others unchanged", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "fr" })
    await saveEdit("French edit")
    await goTo("en")
    fireEvent.keyDown(screen.getByRole("button", { name: copy().moreActions }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: copy().unpublish }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: copy().unpublish }))
    await waitFor(() => expect(mocks.mutations["cms/publication:withdrawLocale"]!).toHaveBeenCalled())
    view.rerender({
      entries: [{ locale: "en", state: "draft", publicGeneration: 8 }, { locale: "fr", draftGeneration: 3 }],
      draftLocales: ["fr"],
    })
    await settled()
    expect(publishButton().disabled).toBe(false)
    await goTo("fr", "French edit")
    expectState("fr", "unpublished")
  })

  it("Discard in one language does not clear another language", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "fr" })
    await saveEdit("French edit")
    await goTo("en")
    await saveEdit("English edit")
    await discardOpen()
    // The real Discard reloads the tab; here only the badge and menu matter.
    await waitFor(() => expect(badge()).toBeNull())
    await goTo("fr", "French edit")
    expectState("fr", "unpublished")
  })

  it("newer server state wins over this session's own result", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    await publishOpen()
    expectState("en", "clean")
    // Another tab saved English again after our Publish.
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 4, publicGeneration: 8 }, { locale: "fr" }],
      draftLocales: ["en"],
    })
    await waitFor(() => expectState("en", "unpublished"))
    // Another tab published English; its newer public generation clears our draft.
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 5, publicGeneration: 9 }, { locale: "fr" }],
      draftLocales: [],
    })
    await waitFor(() => expectState("en", "clean"))
  })

  it("with the same draft, a newer public generation from the server wins", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    expectState("en", "unpublished")
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 3, publicGeneration: 8 }, { locale: "fr" }],
      draftLocales: [],
    })
    await waitFor(() => expectState("en", "clean"))
  })

  it("server props older than this session's Save do not hide its draft, even with a higher public generation", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 2, publicGeneration: 8 }, { locale: "fr" }],
      draftLocales: [],
    })
    await settled()
    expectState("en", "unpublished")
  })

  it("a History restore remounts the editor and the language states come from the server", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    await goTo("fr")
    await saveEdit("French edit")
    await goTo("en", "English edit")
    fireEvent.click(screen.getByTitle("History"))
    await waitFor(() => expect(mocks.history).not.toBeNull())
    act(() => {
      mocks.history!.onSnapshotRestored!({ locale: "en", draftGeneration: 6, sharedDraftGeneration: 4 })
    })
    // The server says only English has a draft now (French was published elsewhere).
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 6 }, { locale: "fr", draftGeneration: 3, publicGeneration: 8 }],
      draftLocales: ["en"],
      contentLocale: "en",
    })
    await settled()
    expectState("en", "unpublished")
    // The remount keeps the typed text of each language.
    await goTo("fr", "French edit")
    // Server says French has no draft; the session's own result is gone.
    expect(badge()).toBeNull()
  })

  it("a Translation Accept remounts the editor on the target language, read from the server", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    expect(mocks.translation).not.toBeNull()
    const reload = mocks.translation!.beginSavedLanguage!("fr")
    reload.complete(6)
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 3 }, { locale: "fr", draftGeneration: 6 }],
      draftLocales: ["en", "fr"],
      contentLocale: "en",
    })
    await waitFor(() => expect(titleBox()).toHaveValue(TITLES.fr!))
    await settled()
    expectState("fr", "unpublished")
    await goTo("en", "English edit")
    expectState("en", "unpublished")
  })

  it("a save that answers later marks the submitted language; the language switch is locked meanwhile", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    let answer!: (value: { updatedAt: number; draftGeneration: number }) => void
    mocks.mutations["cms/publication:saveEditorDraft"]!.mockImplementation(
      () => new Promise((resolve) => { answer = resolve })
    )
    fireEvent.change(titleBox(), { target: { value: "English edit" } })
    fireEvent.keyDown(window, { key: "s", ctrlKey: true })
    await tick()
    await waitFor(() => expect(mocks.mutations["cms/publication:saveEditorDraft"]!).toHaveBeenCalled())
    // The editor refuses the switch while the Save is out, so the answer can
    // only reach the language that sent it.
    tab("fr")
    await tick()
    expect(titleBox()).toHaveValue("English edit")
    answer({ updatedAt: 101, draftGeneration: 3 })
    await waitFor(() => expectState("en", "unpublished"))
    await goTo("fr")
    expectState("fr", "clean")
  })

  it("a shared field saved in English and published there leaves French marked until French is published", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    fireEvent.click(screen.getByTitle(copy().tabs.seo))
    fireEvent.click(await screen.findByRole("button", { name: "share image" }))
    fireEvent.keyDown(window, { key: "s", ctrlKey: true })
    await tick()
  await tick()
    await waitFor(() => expect(mocks.mutations["cms/publication:saveEditorDraft"]!).toHaveBeenCalled())
    await waitFor(() => expect(publishButton()).toBeEnabled())
    await publishOpen()
    expectState("en", "clean")
    tab("fr")
    await waitFor(() => expectState("fr", "unpublished"))
    await publishOpen()
    expectState("fr", "clean")
  })

  it("a language that was never published is not marked by another language's shared save", async () => {
    mount({ entries: [{ locale: "en" }, { locale: "fr", state: "draft", publicGeneration: 0 }], contentLocale: "en" })
    fireEvent.click(screen.getByTitle(copy().tabs.seo))
    fireEvent.click(await screen.findByRole("button", { name: "share image" }))
    fireEvent.keyDown(window, { key: "s", ctrlKey: true })
    await tick()
  await tick()
    await waitFor(() => expect(mocks.mutations["cms/publication:saveEditorDraft"]!).toHaveBeenCalled())
    tab("fr")
    await settled()
    expect(badge()).toBeNull()
  })

  it("one language: Save, Publish and Discard work as before", async () => {
    mount({ entries: published("en"), contentLocale: "en" })
    expectState("en", "clean")
    await saveEdit("First")
    expectState("en", "unpublished")
    await publishOpen()
    expectState("en", "clean")
    await saveEdit("Second")
    expectState("en", "unpublished")
    await discardOpen()
    await waitFor(() => expect(badge()).toBeNull())
  })

  it("shows the same per-language states in the French admin", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "fr" }, "fr")
    await saveEdit("Première")
    expectState("fr", "unpublished")
    await goTo("en")
    expectState("en", "clean")
    await saveEdit("Second")
    await publishOpen()
    await goTo("fr", "Première")
    expectState("fr", "unpublished")
  })
})

// A shared field (the parent page, the share image, shared custom fields) is
// saved once for every language. The server says which live versions lack the
// saved value (`sharedPendingLocales`); this session adds only what its own
// Save and Publish did until fresh server data arrives (B608, B423).
describe("a saved shared field", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(mocks.mutations)) delete mocks.mutations[key]
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  // Save the share image from the SEO tab, as an owner does.
  async function saveSharedImage() {
    const saves = () => mocks.mutations["cms/publication:saveEditorDraft"]!.mock.calls.length
    const calls = saves()
    fireEvent.click(screen.getByTitle(copy().tabs.seo))
    fireEvent.click(await screen.findByRole("button", { name: "share image" }))
    fireEvent.keyDown(window, { key: "s", ctrlKey: true })
    await tick()
    await waitFor(() => expect(saves()).toBe(calls + 1), { timeout: 5000 })
    await waitFor(() => expect(publishButton()).toBeEnabled())
  }
  const switchTo = async (locale: string, state: "unpublished" | "clean") => {
    tab(locale)
    await waitFor(() => expectState(locale, state))
  }

  it("Save and Publish, before any refresh: each language shows its own state at once", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    expectState("en", "clean")
    await saveSharedImage()
    expectState("en", "unpublished")
    await switchTo("fr", "unpublished")
    await switchTo("en", "unpublished")
    await publishOpen()
    expectState("en", "clean")
    await switchTo("fr", "unpublished")
    await switchTo("en", "clean")
  })

  it("a shared Save in English, English published, then English restored from History: French stays marked", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    await publishOpen()
    fireEvent.click(screen.getByTitle("History"))
    await waitFor(() => expect(mocks.history).not.toBeNull())
    act(() => {
      mocks.history!.onSnapshotRestored!({ locale: "en", draftGeneration: 6, sharedDraftGeneration: 7 })
    })
    // The restore remounts the editor: the server data is all it has. French
    // is live without the image, so the server lists it.
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 6, publicGeneration: 8 }, { locale: "fr" }],
      draftLocales: ["en"],
      sharedPendingLocales: ["fr"],
      sharedDraftGeneration: 7,
      contentLocale: "en",
    })
    await waitFor(() => expectState("en", "unpublished"))
    await switchTo("fr", "unpublished")
  })

  it("a restored older version that takes the image away leaves French clean when the server says so", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    await publishOpen()
    fireEvent.click(screen.getByTitle("History"))
    await waitFor(() => expect(mocks.history).not.toBeNull())
    act(() => {
      mocks.history!.onSnapshotRestored!({ locale: "en", draftGeneration: 6, sharedDraftGeneration: 7 })
    })
    view.rerender({
      entries: [{ locale: "en", draftGeneration: 6, publicGeneration: 8 }, { locale: "fr" }],
      draftLocales: ["en"],
      sharedPendingLocales: [],
      sharedDraftGeneration: 7,
      contentLocale: "en",
    })
    await waitFor(() => expectState("en", "unpublished"))
    await switchTo("fr", "clean")
  })

  it("another tab published French with the shared field: fresh server data makes French clean", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    await publishOpen()
    await switchTo("fr", "unpublished")
    // Tab B published French after tab A saved: French's public generation is
    // higher and the server no longer lists it.
    view.rerender({
      entries: [{ locale: "en", publicGeneration: 8 }, { locale: "fr", publicGeneration: 8 }],
      sharedPendingLocales: [],
      sharedDraftGeneration: 5,
      contentLocale: "fr",
    })
    await waitFor(() => expectState("fr", "clean"))
    await switchTo("en", "clean")
  })

  it("server data older than this session's Save does not end the mark, also with a newer French publish", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    // French was published (by tab B) before this Save: higher public
    // generation, older shared generation, and no list entry yet.
    view.rerender({
      entries: [{ locale: "en" }, { locale: "fr", publicGeneration: 9 }],
      sharedPendingLocales: [],
      sharedDraftGeneration: 4,
      contentLocale: "en",
    })
    await waitFor(() => expectState("en", "unpublished"))
    await switchTo("fr", "unpublished")
  })

  it("server data older than this session's Publish does not bring the old mark back", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    await publishOpen()
    // A refresh that was read before the Publish: English not yet published.
    view.rerender({
      entries: published("en", "fr"),
      sharedPendingLocales: [],
      sharedDraftGeneration: 4,
      contentLocale: "en",
    })
    await waitFor(() => expectState("en", "clean"))
    await switchTo("fr", "unpublished")
  })

  it("two shared Saves in a row with one refresh between them", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    view.rerender({
      entries: published("en", "fr"),
      sharedPendingLocales: ["en", "fr"],
      sharedDraftGeneration: 5,
      contentLocale: "en",
    })
    await waitFor(() => expectState("en", "unpublished"))
    await saveSharedImage()
    expectState("en", "unpublished")
    await publishOpen()
    expectState("en", "clean")
    await switchTo("fr", "unpublished")
    // The refresh after the second Save and the Publish.
    view.rerender({
      entries: [{ locale: "en", publicGeneration: 8 }, { locale: "fr" }],
      sharedPendingLocales: ["fr"],
      sharedDraftGeneration: 6,
      contentLocale: "fr",
    })
    await waitFor(() => expectState("fr", "unpublished"))
    await switchTo("en", "clean")
  })

  it("a failed Publish after a shared Save leaves the mark", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    mocks.mutations["cms/publication:publishLocale"]!.mockRejectedValueOnce(new Error("The server refused"))
    fireEvent.click(publishButton())
    await waitFor(() => expect(mocks.mutations["cms/publication:publishLocale"]!).toHaveBeenCalled())
    await waitFor(() => expect(publishButton()).toBeEnabled())
    expectState("en", "unpublished")
    await switchTo("fr", "unpublished")
  })

  it("French published here, then another tab unpublished it: this session's shared Save does not mark it", async () => {
    const view = mount({ entries: published("en", "fr"), contentLocale: "fr" })
    await saveEdit("French edit")
    await publishOpen()
    await saveSharedImage()
    // Props older than the Save: this session's own Publish keeps French marked.
    expect(badge()).not.toBeNull()
    // Another tab unpublished French (higher public generation); the props
    // predate this session's Save. French is not live, so it is not marked.
    // Publish stays enabled (the language has a base), so the badge is the
    // part that only the shared mark decides.
    view.rerender({
      entries: [{ locale: "en" }, { locale: "fr", state: "draft", draftGeneration: 3, publicGeneration: 9 }],
      draftLocales: [],
      sharedPendingLocales: [],
      sharedDraftGeneration: 4,
      contentLocale: "fr",
    })
    await waitFor(() => expect(badge()).toBeNull())
  })

  it("a shared Save in a language that was just unpublished here does not mark it", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    tab("fr")
    await waitFor(() => expectState("fr", "unpublished"))
    fireEvent.keyDown(screen.getByRole("button", { name: copy().moreActions }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: copy().unpublish }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: copy().unpublish }))
    await waitFor(() => expect(mocks.mutations["cms/publication:withdrawLocale"]!).toHaveBeenCalled())
    // The server props still say "published" until the refresh arrives.
    await waitFor(() => expect(badge()).toBeNull())
  })

  describe("a fresh page load with the server's list only", () => {
    it.each(["en", "fr"] as const)("one language, %s admin: badge and an enabled Publish button", async (adminLocale) => {
      mount({ entries: published("en"), sharedPendingLocales: ["en"], contentLocale: "en" }, adminLocale)
      expectState("en", "unpublished")
    })

    it.each(["en", "fr"] as const)("two languages, %s admin: only the listed language is marked", async (adminLocale) => {
      mount({ entries: published("en", "fr"), sharedPendingLocales: ["fr"], contentLocale: "en" }, adminLocale)
      expectState("en", "clean")
      await switchTo("fr", "unpublished")
    })

    it.each(["en", "fr"] as const)("two languages, %s admin: both listed", async (adminLocale) => {
      mount({ entries: published("en", "fr"), sharedPendingLocales: ["en", "fr"], contentLocale: "en" }, adminLocale)
      expectState("en", "unpublished")
      await switchTo("fr", "unpublished")
    })

    it("Publish from the list alone publishes the language and clears its mark", async () => {
      mount({ entries: published("en"), sharedPendingLocales: ["en"], contentLocale: "en" })
      expectState("en", "unpublished")
      await publishOpen()
      expect(mocks.mutations["cms/publication:publishLocale"]!).toHaveBeenCalledTimes(1)
      expectState("en", "clean")
    })

    it("the list is read from the server data each time, never copied", async () => {
      const view = mount({ entries: published("en", "fr"), sharedPendingLocales: ["en", "fr"], contentLocale: "en" })
      expectState("en", "unpublished")
      view.rerender({ entries: published("en", "fr"), sharedPendingLocales: [], contentLocale: "en" })
      await waitFor(() => expectState("en", "clean"))
      view.rerender({ entries: published("en", "fr"), sharedPendingLocales: ["en"], contentLocale: "en" })
      await waitFor(() => expectState("en", "unpublished"))
    })

    it("a language that was never published is not marked, even when listed by mistake of an older server", async () => {
      mount({ entries: [{ locale: "en" }, { locale: "fr", state: "draft", publicGeneration: 0 }], contentLocale: "en" })
      await saveSharedImage()
      tab("fr")
      await settled()
      expect(badge()).toBeNull()
    })
  })
})

// Discard undoes the open language's own unpublished text. A saved shared
// field is not undone by it, so Discard is offered only for own text (P4).
describe("Discard and a saved shared field", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(mocks.mutations)) delete mocks.mutations[key]
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  async function saveSharedImage() {
    const saves = () => mocks.mutations["cms/publication:saveEditorDraft"]!.mock.calls.length
    const calls = saves()
    fireEvent.click(screen.getByTitle(copy().tabs.seo))
    fireEvent.click(await screen.findByRole("button", { name: "share image" }))
    fireEvent.keyDown(window, { key: "s", ctrlKey: true })
    await tick()
    await waitFor(() => expect(saves()).toBe(calls + 1), { timeout: 5000 })
    await waitFor(() => expect(publishButton()).toBeEnabled())
  }
  // Open the menu; wait for an item that is always there, then ask for Discard.
  async function discardIsOffered() {
    fireEvent.keyDown(screen.getByRole("button", { name: copy().moreActions }), { key: "Enter" })
    await screen.findByRole("menuitem", { name: copy().unpublish })
    const offered = screen.queryByRole("menuitem", { name: copy().discard.menuAction }) !== null
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    return offered
  }

  it("only a shared field changed, in the session: not offered, the badge and Publish stay", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveSharedImage()
    expectState("en", "unpublished")
    expect(await discardIsOffered()).toBe(false)
  })

  it("only a shared field changed, on a fresh mount: not offered, the badge and Publish stay", async () => {
    mount({ entries: published("en", "fr"), sharedPendingLocales: ["en"], contentLocale: "en" })
    expectState("en", "unpublished")
    expect(await discardIsOffered()).toBe(false)
  })

  it("only text changed: offered", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    expect(await discardIsOffered()).toBe(true)
  })

  it("text on a fresh mount: offered", async () => {
    mount({ entries: published("en", "fr"), draftLocales: ["en"], contentLocale: "en" })
    expect(await discardIsOffered()).toBe(true)
  })

  it("text and a shared field: offered, it undoes the text and the badge stays for the shared field", async () => {
    mount({ entries: published("en", "fr"), contentLocale: "en" })
    await saveEdit("English edit")
    await saveSharedImage()
    expect(await discardIsOffered()).toBe(true)
    fireEvent.keyDown(screen.getByRole("button", { name: copy().moreActions }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: copy().discard.menuAction }))
    fireEvent.click(await screen.findByRole("button", { name: copy().discard.action }))
    await waitFor(() => expect(mocks.mutations["cms/publication:discardLocaleDraft"]!).toHaveBeenCalled())
    // The text is undone, the shared field is not: the badge and Publish stay,
    // and Discard is no longer offered.
    await waitFor(() => expect(discardIsOffered()).resolves.toBe(false))
    expectState("en", "unpublished")
  })
})


it("shows an H1 warning while Publish remains enabled", blockProfile(["rich-text"]), async () => {
  mount({ entries: published("en"), draftLocales: ["en"], h1Warning: true })
  await settled()
  expect(publishButton()).toBeEnabled()
  fireEvent.click(screen.getByRole("button", { name: /Page readiness:/ }))
  expect(await screen.findByText("EN has 2 H1 headings. Keep H1 on one heading.")).toBeInTheDocument()
  expect(publishButton()).toBeEnabled()
})
