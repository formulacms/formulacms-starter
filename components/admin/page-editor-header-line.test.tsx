import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { asFixtureCards, fixtureCardsType, fixtureCardsDef, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal())
})
import { useLayoutEffect, useRef } from "react"
import { createTranslator } from "next-intl"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { useChecklistTarget } from "./page-editor/lib/checklist-target"
import { usePrePublishReadinessCopy } from "./page-editor/lib/pre-publish-readiness"
import { blockProfile, createInstalledSampleBlock } from "@/test-utils/block-profile"
import { act, cleanup, fireEvent, renderHook, screen, within, waitFor } from "@testing-library/react"
import { AdminI18nProvider, render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { Page, PrePublishChecklist, PrePublishChecklistItem } from "./page-editor/lib/types"

// Mounted production header on a snapshot site: the line under the title shows
// the ACTIVE language's address, content type, language and page status.
type EditorSaveArgs = { localized: { locale: string; draft: { blocks: Block[] } } }
type EditorSaveResult = { updatedAt: number; draftGeneration: number }

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  holdFocus: false,
  editBlocks: undefined as ((blocks: Block[]) => void) | undefined,
  focusTargets: [] as Array<{ blockId: string; fieldPath: string }>,
  convex: { query: vi.fn<(ref: unknown) => Promise<unknown>>(async () => []) },
  save: vi.fn<(args: EditorSaveArgs) => Promise<EditorSaveResult>>(),
  enabledLocales: ["en", "fr"] as string[],
  homePageId: null as string | null,
  checklist: {
    canPublish: true,
    blockers: [],
    warnings: [],
  } as PrePublishChecklist,
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => mocks.convex,
  useMutation: (reference: never) =>
    getFunctionName(reference) === "cms/publication:saveEditorDraft"
      ? mocks.save
      : vi.fn(async () => ({ status: "acquired", updatedAt: 101, generation: 1 })),
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") {
      return { ownerId: "owner-1", role: "admin" }
    }
    if (name === "cms/settings:getSiteConfig") {
      return {
        defaultLocale: "en",
        enabledLocales: mocks.enabledLocales,
        homePageId: mocks.homePageId,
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
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: mocks.replace }),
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

vi.mock("@/components/providers/confirm-provider", async () => {
  const { createConfirmProviderMock } = await import(
    "@/components/admin/page-editor/test-helpers/confirm-provider"
  )
  return createConfirmProviderMock()
})

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: (commands: Array<{ id: string }>) => {
    void commands
  },
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
}))
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./page-editor/components/settings-panel", () => ({
  SettingsPanel: () => null,
}))
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: ({ focusedFieldTarget, onBlocksChange }: {
    focusedFieldTarget?: { blockId: string; fieldPath: string }
    onBlocksChange(blocks: Block[]): void
  }) => {
    const field = useRef<HTMLInputElement>(null)
    useLayoutEffect(() => {
      mocks.editBlocks = onBlocksChange
    }, [onBlocksChange])
    useLayoutEffect(() => {
      if (!focusedFieldTarget) return
      mocks.focusTargets.push(focusedFieldTarget)
      if (!mocks.holdFocus) field.current?.focus()
    }, [focusedFieldTarget])
    return focusedFieldTarget
      // Real block fields carry their path; the Go to field ring matches it.
      ? <input ref={field} aria-label={focusedFieldTarget.fieldPath} data-block-field-path={focusedFieldTarget.fieldPath} />
      : null
  },
}))

vi.mock("./contributions/history", () => ({
  ADMIN_HISTORY_BROWSER_BINDING: { PanelSlot: () => null },
}))

import { PageEditor } from "./page-editor"
import { GO_TO_FIELD_RING } from "./page-editor/lib/readiness"

afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
  mocks.checklist = { canPublish: true, blockers: [], warnings: [] }
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.convex.query.mockReset().mockResolvedValue([])
  mocks.save.mockReset().mockResolvedValue({ updatedAt: 101, draftGeneration: 3 })
  mocks.holdFocus = false
  mocks.focusTargets.length = 0
  mocks.editBlocks = undefined
  window.localStorage.clear()
  window.sessionStorage.clear()
})

type Entry = {
  locale: string
  state: "published" | "draft" | "not_translated"
  path?: string | null
  publicGeneration?: number
  draftGeneration?: number
}
function mount(options: {
  locale: "en" | "fr"
  requestedLocale: "en" | "fr"
  pageType?: string
  entries: Entry[]
  home?: boolean
  status?: string
  hasStaging?: boolean
  blocks?: Block[]
  frenchBlocks?: Block[]
  title?: string
}) {
  mocks.homePageId = options.home ? "page-1" : null
  const page = {
    _id: "page-1" as Id<"pages">,
    _creationTime: 1,
    slug: "about",
    localizedSlugs: {},
    pageType: options.pageType ?? "page",
    status: options.status ?? "draft",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: { title: options.title ?? "About", blocks: options.blocks ?? [] },
      fr: { title: options.title ?? "À propos", blocks: options.frenchBlocks ?? options.blocks ?? [] },
    },
    createdBy: "owner-1",
  } as Page
  function editor(saved = page, entries = options.entries) {
    return (
      <PageEditor
        page={saved}
        hasStaging={options.hasStaging ?? false}
        stagingUpdatedAt={undefined}
        requestedLocale={options.requestedLocale}
        publication={{
          authority: "snapshot_active",
          lifecycleGeneration: 3,
          sharedDraftGeneration: 4,
          locales: entries.map((entry) => ({
            draftGeneration: 2,
            publicGeneration: 1,
            releaseGeneration: 1,
            ...entry,
          })),
        }}
      />
    )
  }
  const view = render(editor(), { locale: options.locale })
  function refreshSaved(blocks: Block[], draftGeneration = 3) {
    const locale = options.requestedLocale
    view.rerender(editor({
      ...page,
      updatedAt: 101,
      content: { ...page.content, [locale]: { ...page.content?.[locale], blocks } },
    } as Page, options.entries.map((entry) => entry.locale === locale
      ? { ...entry, draftGeneration }
      : entry)))
  }
  return { header: within(view.container.querySelector("header")!), view, refreshSaved }
}

test("English: address, content type, language and page status of the active language", () => {
  const { header } = mount({
    locale: "en",
    requestedLocale: "fr",
    entries: [
      { locale: "en", state: "published", path: "/about" },
      { locale: "fr", state: "draft", path: "/a-propos" },
    ],
  })
  expect(header.getByText("Address:").nextElementSibling).toHaveTextContent(
    "/fr/a-propos"
  )
  expect(
    header.getByText("Content type:").nextElementSibling
  ).toHaveTextContent("Page")
  expect(header.getByText("Language:").nextElementSibling).toHaveTextContent(
    "French"
  )
  expect(header.getByText("Page status:").nextElementSibling).toHaveTextContent(
    "Draft"
  )
  // The bare slug and the page-wide badge are gone.
  expect(header.queryByText("/about")).toBeNull()
  // Draft appears once, in the line itself: there is no second page-wide badge.
  expect(header.getAllByText("Draft")).toHaveLength(1)
  expect(header.queryByText("Home page")).toBeNull()
})

test("French: the same line in French with a space before each colon", () => {
  const { header } = mount({
    locale: "fr",
    requestedLocale: "en",
    pageType: "page",
    entries: [{ locale: "en", state: "published", path: "/about" }],
  })
  expect(header.getByText("Adresse :").nextElementSibling).toHaveTextContent(
    "/about"
  )
  expect(
    header.getByText("Type de contenu :").nextElementSibling
  ).toHaveTextContent("Page")
  expect(header.getByText("Langue :").nextElementSibling).toHaveTextContent(
    "Anglais"
  )
  expect(
    header.getByText("État de la page :").nextElementSibling
  ).toHaveTextContent("Publiée")
})

test("the home page shows its root address and a Home page badge", () => {
  const { header } = mount({
    locale: "en",
    requestedLocale: "en",
    home: true,
    entries: [{ locale: "en", state: "published", path: "/" }],
  })
  expect(header.getByText("Address:").nextElementSibling).toHaveTextContent("/")
  expect(header.getByText("Home page")).toBeInTheDocument()
})

test("a Not translated language has no address yet and no home badge", () => {
  const { header } = mount({
    locale: "en",
    requestedLocale: "fr",
    home: true,
    entries: [{ locale: "en", state: "published", path: "/" }],
  })
  expect(header.getByText("No address yet")).toBeInTheDocument()
  expect(header.getByText("Page status:").nextElementSibling).toHaveTextContent(
    "Not translated"
  )
  expect(header.queryByText("Home page")).toBeNull()
})

test("a non-routable content type has no Address item at all", () => {
  const { header } = mount({
    locale: "en",
    requestedLocale: "en",
    entries: [{ locale: "en", state: "draft", path: null }],
  })
  expect(header.queryByText("Address:")).toBeNull()
  expect(header.getByText("Page status:")).toBeInTheDocument()
})

test("an archived page reads Archived whatever its language state", () => {
  const { header } = mount({
    locale: "en",
    requestedLocale: "en",
    status: "archived",
    entries: [{ locale: "en", state: "published", path: "/about" }],
  })
  expect(header.getByText("Page status:").nextElementSibling).toHaveTextContent(
    "Archived"
  )
})

test("the language tabs carry no green dot, only the selected pill colours", () => {
  const { header, view } = mount({
    locale: "en",
    requestedLocale: "en",
    entries: [
      { locale: "en", state: "draft", path: "/about" },
      { locale: "fr", state: "draft", path: "/a-propos" },
    ],
  })
  expect(view.container.querySelector(".bg-emerald-400")).toBeNull()
  const selected = header.getByRole("tab", { selected: true })
  expect(selected).toHaveClass("bg-emerald-600", "text-white")
})

test("a never-published displayed language says Publish and has no changes badge or Discard", async () => {
  const { header } = mount({ locale: "en", requestedLocale: "fr", status: "published", hasStaging: true,
    entries: [{ locale: "en", state: "published", path: "/about", publicGeneration: 1 }, { locale: "fr", state: "draft", publicGeneration: 0 }] })
  expect(header.queryByText("Unpublished changes")).toBeNull()
  expect(header.getByRole("button", { name: "Publish" })).toBeInTheDocument()
  const { fireEvent, screen } = await import("@testing-library/react")
  fireEvent.pointerDown(screen.getByRole("button", { name: "More page actions" }), { button: 0, ctrlKey: false })
  await screen.findByRole("menuitem", { name: "Move to trash" })
  expect(screen.queryByRole("menuitem", { name: "Discard changes" })).toBeNull()
})

test.each([
  ["en", "draft", "Can’t publish: Hero › Image: add an image.", "Go to field"],
  ["fr", "published", "Publication impossible : Bannière › Image : ajoutez une image.", "Aller au champ"],
] as const)("disabled Publish explains the missing field and describes its button (%s, %s)", blockProfile(["hero"]), (locale, status, label, action) => {
  mocks.checklist = { canPublish: false, warnings: [], blockers: [{
    code: "missing_required_block_field", severity: "blocker", message: "RAW hero",
    params: { blockId: "hero-2", blockType: "hero", fieldName: "image", variant: "image" },
    field: "content.en.blocks.hero.primary.image", locales: ["en"],
  }] }
  try {
    const { header } = mount({ locale, requestedLocale: "en", status, blocks: [heroWithoutImage("hero-2")], entries: [{ locale: "en", state: status === "published" ? "published" : "draft", path: "/about" }] })
    const repair = header.getByRole("button", { name: action })
    const reason = repair.closest("p")!
    expect(reason).toHaveTextContent(label)
    expect(reason).not.toHaveTextContent("hero")
    const publish = header.getByRole("button", { name: locale === "fr" ? /Publier/ : /Publish/ })
    expect(publish).toBeDisabled()
    expect(publish).toHaveAttribute("aria-describedby", reason.id)
  } finally { mocks.checklist = { canPublish: true, blockers: [], warnings: [] } }
})

test("the list repair link focuses the occurrence once and removes only the fix parameter", blockProfile(["hero"]), async () => {
  const block = createInstalledSampleBlock("hero")
  mocks.checklist = { canPublish: false, warnings: [], blockers: [{
    code: "missing_required_block_field", severity: "blocker", message: "raw", locales: ["en"],
    params: { blockId: block.id, blockType: "hero", fieldName: "image", variant: "image" },
    field: "content.en.blocks.hero.primary.image",
  }] }
  window.history.replaceState(null, "", "/admin/pages/page-1?locale=en&fix=first-blocker&keep=1")
  try {
    mount({ locale: "en", requestedLocale: "en", blocks: [block], entries: [{ locale: "en", state: "draft" }] })
    await waitFor(() => expect(mocks.focusTargets).toContainEqual(expect.objectContaining({ blockId: block.id, fieldPath: "primary.image" })))
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/admin/pages/page-1?locale=en&keep=1", { scroll: false })
  } finally {
    mocks.checklist = { canPublish: true, warnings: [], blockers: [] }
    window.history.replaceState(null, "", "/")
  }
})

test.each([
  ["en", en],
  ["fr", fr],
] as const)("shared blocker reasons and plural composition in %s", blockProfile(["hero"]), (locale, messages) => {
  const blocker: PrePublishChecklistItem = {
    code: "missing_required_block_field", severity: "blocker", message: "RAW hero image",
    params: { blockType: "hero", blockId: "hero-2", fieldName: "image", variant: "image" },
    field: "content.fr.blocks.hero.primary.image", locales: ["fr"],
  }
  const { result } = renderHook(() => ({ resolve: useChecklistTarget(), copy: usePrePublishReadinessCopy() }), {
    wrapper: ({ children }) => <AdminI18nProvider locale={locale}>{children}</AdminI18nProvider>,
  })
  const reason = locale === "fr"
    ? "Bannière › Image : ajoutez une image."
    : "Hero › Image: add an image."
  expect(result.current.resolve(blocker).reason).toBe(reason)
  for (const item of [
    { code: "missing_default_locale_title", severity: "blocker", message: "RAW", locales: ["en"] },
    { code: "missing_heading", severity: "blocker", message: "RAW", locales: ["fr"] },
    { code: "missing_required_field", severity: "blocker", message: "RAW", params: { contentType: "page", fieldName: "title" } },
    { ...blocker, code: "missing_image_alt_text" },
    { ...blocker, field: undefined },
  ] satisfies PrePublishChecklistItem[]) {
    const target = result.current.resolve(item)
    const expected = result.current.copy.itemMessage(item)
    // A legacy line without a field address names no field: it keeps the scoped block-level wording.
    if (item.code === "missing_required_block_field") {
      expect(target.reason).toBe(locale === "fr"
        ? "FR Bannière : une image obligatoire est manquante dans Image."
        : "FR Hero is missing a required image in Image.")
    }
    expect(target.reason).toBe(expected)
    expect(target.reason).not.toContain("RAW")
  }
  const tHeader = createTranslator({ locale, messages: messages.editor.prePublish })
  const tToast = createTranslator({ locale, messages: messages.pages.list.toast })
  for (const count of [0, 1, 2]) {
    const values = { reason: reason.replace(/\.$/u, ""), count }
    const suffix = count === 0 ? "" : locale === "fr" ? ` et ${count} autre${count === 1 ? " champ" : "s champs"}` : ` and ${count} more`
    expect(tHeader("blockedReason", values)).toBe(`${locale === "fr" ? "Publication impossible : " : "Can’t publish: "}${values.reason}${suffix}.`)
    expect(tToast("publishBlockers", { ...values, title: "About" })).toBe(`${locale === "fr" ? "Impossible de publier « About » : " : 'Can’t publish "About": '}${values.reason}${suffix}.`)
  }
})


// fix9: the header names a field only when the block definition resolved it.
test.each([
  ["en", "missing block", "Can’t publish: Hero › Image: add an image."],
  ["fr", "missing block", "Publication impossible : Bannière › Image : ajoutez une image."],
  ["en", "type-only pair", "Can’t publish: EN Hero: the button or link needs both a label and a destination."],
  ["fr", "type-only pair", "Publication impossible : EN Bannière : le bouton ou le lien doit avoir un libellé et une destination."],
] as const)("the header reason (%s, %s) and where Go to field leads", blockProfile(["hero"]), async (locale, kind, label) => {
  const missing = { blockId: "hero-2", blockType: "hero", fieldName: "image", variant: "image" } as const
  mocks.checklist = { canPublish: false, warnings: [], blockers: [kind === "missing block"
    ? { code: "missing_required_block_field", severity: "blocker", message: "RAW", locales: ["en"], params: missing, field: "content.en.blocks.hero.primary.image" }
    : { code: "missing_required_block_field", severity: "blocker", message: "RAW", locales: ["en"], params: { blockType: "hero", fieldName: "[1].link", variant: "link_pair" } },
  ] }
  try {
    const { header } = mount({ locale, requestedLocale: "en", entries: blockerEntries("en"), blocks: [] })
    // The block exists only in the unsaved draft: readiness names its gap,
    // and Go to field leads to it there.
    if (kind === "missing block") act(() => mocks.editBlocks?.([heroWithoutImage("hero-2")]))
    const repair = header.getByRole("button", { name: locale === "fr" ? "Aller au champ" : "Go to field" })
    expect(repair.closest("p")).toHaveTextContent(label)
    fireEvent.click(repair)
    if (kind === "missing block") {
      await waitFor(() => expect(screen.getByRole("textbox", { name: "primary.image" })).toHaveFocus())
      expect(mocks.focusTargets).toEqual([expect.objectContaining({ blockId: "hero-2", fieldPath: "primary.image" })])
      return
    }
    expect(await screen.findByRole("dialog", { name: locale === "en" ? "Page readiness" : "Préparation de la page" })).toBeVisible()
    expect(mocks.focusTargets).toHaveLength(0)
  } finally { mocks.checklist = { canPublish: true, blockers: [], warnings: [] } }
})


/** A Hero whose required image is truly missing (not the grey box, which
 * only warns): readiness recomputes this blocker from the unsaved blocks. */
function heroWithoutImage(id?: string) {
  const block = createInstalledSampleBlock("hero")
  return { ...block, ...(id ? { id } : {}), primary: { ...block.primary, image: null } } as unknown as typeof block
}

const blockerEntries = (locale: "en" | "fr") =>
  [{ locale, state: "draft" as const }]

function blocking(locale: "en" | "fr", code: string, field?: string, params?: PrePublishChecklistItem["params"]): PrePublishChecklistItem {
  return { code, field, params, severity: "blocker", message: "raw", locales: [locale] }
}

const navigationCases = (["en", "fr"] as const).flatMap((locale) =>
  (["header", "deep link"] as const).flatMap((entry) =>
    (["heading", "content type", "block field", "link", "link without occurrence", "alt"] as const)
      .map((kind) => ({ locale, entry, kind }))
  )
)
test.each(navigationCases)("the first $kind blocker owns $entry navigation ($locale)", blockProfile(["hero"]), async ({ locale, entry, kind }) => {
  const block = kind === "block field" ? heroWithoutImage() : createInstalledSampleBlock("hero")
  const other = heroWithoutImage("later-hero")
  const path = `content.${locale}.blocks.hero.`
  const occurrence = { blockType: "hero", blockId: block.id }
  const cases = {
    heading: blocking(locale, "missing_heading"),
    "content type": blocking(locale, "missing_required_field", "contactName"),
    "block field": blocking(locale, "missing_required_block_field", path + "primary.image", occurrence),
    link: blocking(locale, "broken_internal_link", path + "primary.eyebrowLink", occurrence),
    "link without occurrence": blocking(locale, "archived_relation_target"),
    alt: blocking(locale, "missing_image_alt_text", path + "primary.image", { blockType: "hero" }),
  }
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    cases[kind],
    blocking(locale, "missing_required_block_field", path + "primary.image", { ...occurrence, blockId: other.id }),
  ] }
  if (entry === "deep link") window.history.replaceState(null, "", `/admin/pages/page-1?locale=${locale}&fix=first-blocker&keep=1`)
  const { header } = mount({ locale, requestedLocale: locale, entries: blockerEntries(locale), blocks: [block, other], title: kind === "heading" ? "" : undefined })
  if (entry === "header") fireEvent.click(header.getByRole("button", { name: locale === "en" ? "Go to field" : "Aller au champ" }))
  if (kind === "heading") {
    const heading = document.getElementById("page-title")!
    await waitFor(() => expect(heading).toHaveFocus())
    // The target wears the accent ring while focused (owner, 2026-11-29).
    expect(heading).toHaveClass(...GO_TO_FIELD_RING)
    act(() => heading.blur())
    expect(heading).not.toHaveClass(...GO_TO_FIELD_RING)
  } else if (kind === "block field" || kind === "link") {
    const input = screen.getByRole("textbox", { name: kind === "link" ? "primary.eyebrowLink" : "primary.image" })
    await waitFor(() => expect(input).toHaveFocus())
    expect(mocks.focusTargets.at(-1)?.blockId).toBe(block.id)
    expect(input).toHaveClass(...GO_TO_FIELD_RING)
    act(() => input.blur())
    expect(input).not.toHaveClass(...GO_TO_FIELD_RING)
  } else {
    expect(await screen.findByRole("dialog", { name: locale === "en" ? "Page readiness" : "Préparation de la page" })).toBeVisible()
  }
  expect(mocks.focusTargets.some((target) => target.blockId === other.id)).toBe(false)
  if (entry === "deep link") {
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/admin/pages/page-1?locale=${locale}&keep=1`, { scroll: false })
  }
})

test("a fallback action in the open readiness report keeps that report open", async () => {
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    blocking("en", "missing_image_alt_text", "content.en.blocks.hero.primary.image", { blockType: "hero" }),
  ] }
  const { header } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en") })
  fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
  const dialog = await screen.findByRole("dialog", { name: "Page readiness" })
  fireEvent.click(within(dialog).getByRole("button", { name: "Review content" }))
  await waitFor(() => expect(dialog).toBeVisible())
  expect(mocks.focusTargets).toHaveLength(0)
})

test("a readiness action dispatches its own item even when Heading blocks first", blockProfile(["hero"]), async () => {
  const block = heroWithoutImage()
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    blocking("en", "missing_heading"),
    blocking("en", "missing_required_block_field", "content.en.blocks.hero.primary.image", { blockType: "hero", blockId: block.id }),
  ] }
  const { header } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), title: "", blocks: [block] })
  fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
  const dialog = await screen.findByRole("dialog", { name: "Page readiness" })
  fireEvent.click(within(dialog).getByRole("button", { name: /Go to field:.*Image/ }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "primary.image" })).toHaveFocus())
  expect(mocks.focusTargets.at(-1)?.blockId).toBe(block.id)
  expect(dialog).not.toBeInTheDocument()
})

// A saved empty basic document is already canonical, so mounting the editor
// does not change its fingerprint.
const emptySavedValue = JSON.stringify(buildPMDocForContract("", {contract:"basic"}))

test.each(["unchanged", "remove first", "reorder", "remove block"] as const)("Go to field leads to the row that is empty in the unsaved draft (%s)", blockProfile([]), async (change) => {
  const block = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  const sample = block.items[0]
  const a = { ...sample, itemId: "a" }
  const b = { ...sample, itemId: "b", body: emptySavedValue }
  const c = { ...sample, itemId: "c" }
  const saved = { ...block, items: [a, b, c] }
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    blocking("en", "missing_required_block_field", "content.en.blocks.fixture-cards.items.1.body", { blockId: saved.id, blockType: "fixture-cards" }),
  ] }
  const { header } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), blocks: [fixtureAsBlock(saved)] })
  if (change !== "unchanged") {
    const next = change === "remove first" ? [b, c] : [b, a, c]
    act(() => mocks.editBlocks?.(change === "remove block" ? [] : [fixtureAsBlock({ ...saved, items: next })]))
  }
  if (change === "remove block") {
    // Readiness follows the unsaved blocks: the removed block's gap is gone.
    expect(header.queryByRole("button", { name: "Go to field" })).toBeNull()
    expect(mocks.focusTargets).toHaveLength(0)
    return
  }
  fireEvent.click(header.getByRole("button", { name: "Go to field" }))
  const path = change === "unchanged" ? "items.1.body" : "items.0.body"
  await waitFor(() => expect(screen.getByRole("textbox", { name: path })).toHaveFocus())
  expect(mocks.focusTargets).toEqual([expect.objectContaining({ blockId: saved.id, fieldPath: path })])
})

test("a saved repeated blocker switches language before checking and focusing its row", blockProfile([]), async () => {
  const enBlock = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  const frBlock = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  const saved = { ...frBlock, items: [{ ...frBlock.items[0], itemId: "fr-row", body: emptySavedValue }] }
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    blocking("fr", "missing_required_block_field", "content.fr.blocks.fixture-cards.items.0.body", { blockId: saved.id, blockType: "fixture-cards" }),
  ] }
  const { header } = mount({
    locale: "en", requestedLocale: "en", entries: [...blockerEntries("en"), ...blockerEntries("fr")],
    blocks: [fixtureAsBlock({ ...enBlock, id: "en-contact" })], frenchBlocks: [fixtureAsBlock(saved)],
  })
  fireEvent.click(header.getByRole("button", { name: "Go to field" }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "items.0.body" })).toHaveFocus())
  expect(new URL(window.location.href).searchParams.get("locale")).toBe("fr")
  expect(mocks.focusTargets.at(-1)?.blockId).toBe(saved.id)
})

test("a structural change before a saved positional focus settles opens the report", blockProfile([]), async () => {
  mocks.holdFocus = true
  const block = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  const sample = block.items[0]
  const a = { ...sample, itemId: "a" }, b = { ...sample, itemId: "b", body: emptySavedValue }, c = { ...sample, itemId: "c" }
  const saved = { ...block, items: [a, b, c] }
  mocks.checklist = { canPublish: false, warnings: [], blockers: [
    blocking("en", "missing_required_block_field", "content.en.blocks.fixture-cards.items.1.body", { blockId: saved.id, blockType: "fixture-cards" }),
  ] }
  const { header } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), blocks: [fixtureAsBlock(saved)] })
  fireEvent.click(header.getByRole("button", { name: "Go to field" }))
  const field = screen.getByRole("textbox", { name: "items.1.body" })
  expect(field).not.toHaveFocus()
  act(() => mocks.editBlocks?.([fixtureAsBlock({ ...saved, items: [b, c] })]))
  expect(await screen.findByRole("dialog", { name: "Page readiness" })).toBeVisible()
  expect(field).not.toBeInTheDocument()
})

const saveCases = (["en", "fr"] as const).flatMap((locale) =>
  (["add block", "remove row", "refused Save", "edit during Save", "superseded server draft", "subscription first", "edit before subscription"] as const)
    .map((change) => ({ locale, change }))
)

test.each(saveCases)("saved checklist positions re-qualify only after a matched accepted Save ($locale, $change)", blockProfile([]), async ({ locale, change }) => {
  const contact = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  // Only the saved page knows a text link without an address: the warning does
  // not follow the unsaved blocks, so its row must be proven to be the same.
  const row = { title: contact.items[0].title, icon: "Zap" }
  const a = { ...row, body: "A" }
  const b = { ...row, body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "text", text: "Shop the sale", marks: [{ type: "link", attrs: { href: "" } }] },
  ] }] }) }
  const c = { ...row, body: "C" }
  const saved = { ...contact, items: [a, b, c] }
  const extra = { ...contact, id: "added-contact", items: [a] }
  const extraWithWarning = { ...extra, items: [b] }
  const missingAddress = (field: string, blockId: string): PrePublishChecklistItem =>
    ({ ...blocking(locale, "missing_link_address", field, { blockType: "fixture-cards", blockId }), severity: "warning" })
  const checklist = (index: number, includesExtra = false): PrePublishChecklist => ({
    canPublish: true, blockers: [], warnings: [
      missingAddress(`content.${locale}.blocks.fixture-cards.items.${index}.body`, contact.id),
      ...(includesExtra ? [missingAddress(`content.${locale}.blocks.fixture-cards.items.0.body`, extra.id)] : []),
    ],
  })
  const oldChecklist = checklist(1)
  const freshChecklist = change === "add block" ? checklist(1, true) : checklist(0)
  mocks.checklist = oldChecklist

  let accept!: (result: EditorSaveResult) => void
  let refuse!: (reason: Error) => void
  let releaseChecklist!: (result: PrePublishChecklist) => void
  const pendingSave = new Promise<EditorSaveResult>((resolve, reject) => {
    accept = resolve
    refuse = reject
  })
  const pendingChecklist = new Promise<PrePublishChecklist>((resolve) => { releaseChecklist = resolve })
  let acceptedBlocks: Block[] | undefined
  mocks.save.mockImplementation(({ localized }) => {
    expect(localized.locale).toBe(locale)
    acceptedBlocks = localized.draft.blocks
    return pendingSave
  })
  mocks.convex.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref as never)
    if (name === "cms/pages:getPrePublishChecklist") return pendingChecklist
    if (name === "cms/pages:getForEdit") return {
      page: { content: { [locale]: { blocks: acceptedBlocks } } },
      publication: { locales: [{ locale, draftGeneration: change === "superseded server draft" ? 4 : 3 }] },
    }
    return []
  })

  const { header, refreshSaved } = mount({
    locale, requestedLocale: locale, blocks: [fixtureAsBlock(saved)], entries: blockerEntries(locale),
  })
  const copy = (locale === "en" ? en : fr).editor.readiness
  const repair = () => {
    fireEvent.click(header.getByRole("button", { name: new RegExp(`^${copy.title}`) }))
    fireEvent.click(within(screen.getByRole("dialog", { name: copy.title })).getByRole("button", { name: copy.suggestions.editText }))
  }
  async function expectReadiness() {
    const dialog = await screen.findByRole("dialog", { name: copy.title })
    expect(dialog).toBeVisible()
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
  }

  const converges = change === "subscription first" || change === "edit before subscription"
  if (converges) {
    // An unrelated root edit keeps this legacy row at the same index, so the
    // refusal genuinely exercises invalidation rather than a moved address.
    act(() => mocks.editBlocks?.([fixtureAsBlock(saved), fixtureAsBlock(extra)]))
    repair()
    await expectReadiness()
    expect(mocks.focusTargets).toHaveLength(0)
  }

  act(() => mocks.editBlocks?.(change === "add block" ? [fixtureAsBlock(saved), fixtureAsBlock(extraWithWarning)] : [fixtureAsBlock({ ...saved, items: [b, c] })]))
  repair()
  await expectReadiness()
  expect(mocks.focusTargets).toHaveLength(0)

  const save = header.getByRole("button", { name: locale === "en" ? "Save" : "Enregistrer" })
  fireEvent.click(save)
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  expect(mocks.convex.query).not.toHaveBeenCalledWith(expect.anything(), { pageId: "page-1", locale })
  if (change === "edit during Save") {
    act(() => mocks.editBlocks?.([...acceptedBlocks!, fixtureAsBlock(extra)]))
  }
  if (change === "refused Save") {
    await act(async () => refuse(new Error("PAGE_LOCALE_DRAFT_STALE")))
    repair()
    await expectReadiness()
    expect(mocks.focusTargets).toHaveLength(0)
    expect(mocks.convex.query).not.toHaveBeenCalledWith(expect.anything(), { pageId: "page-1", locale })
    return
  }

  await act(async () => accept({ updatedAt: 101, draftGeneration: 3 }))
  const refreshed = change !== "add block" ? acceptedBlocks! : acceptedBlocks!.map((block) => JSON.parse(JSON.stringify(block, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value
  )) as Block)
  if (converges) {
    if (change === "subscription first") mocks.checklist = freshChecklist
    refreshSaved(refreshed)
    await act(async () => releaseChecklist(freshChecklist))
    expect(mocks.convex.query).toHaveBeenCalledWith(expect.anything(), { id: "page-1" })
    const acceptedContact = refreshed.find((block) => block.id === contact.id)
    if (!acceptedContact || (acceptedContact.type as string) !== "fixture-cards") throw new Error("Expected the saved contact form")
    expect(asFixtureCards(acceptedContact).items[0].itemId).toBeTruthy()

    // Change the locale's structure while keeping the same durable contact form row.
    // No action after Save has had the opportunity to retire the pairing.
    act(() => mocks.editBlocks?.([...refreshed, fixtureAsBlock(extra)]))
    if (change === "edit before subscription") {
      mocks.checklist = freshChecklist
      refreshSaved(refreshed)
    }
    repair()
    await waitFor(() => expect(screen.getByRole("textbox", { name: "items.0.body" })).toHaveFocus())
    expect(mocks.focusTargets).toHaveLength(1)
    expect(mocks.focusTargets[0]).toMatchObject({ blockId: contact.id, fieldPath: "items.0.body" })
    return
  }

  refreshSaved(refreshed)
  repair()
  await expectReadiness()
  expect(mocks.focusTargets).toHaveLength(0)

  await act(async () => releaseChecklist(freshChecklist))
  if (change === "edit during Save" || change === "superseded server draft") {
    mocks.checklist = freshChecklist
    refreshSaved(refreshed)
    repair()
    await expectReadiness()
    expect(mocks.focusTargets).toHaveLength(0)
    return
  }

  if (change === "remove row") {
    repair()
    await expectReadiness()
    expect(mocks.focusTargets).toHaveLength(0)
  }
  mocks.checklist = freshChecklist
  refreshSaved(refreshed, 4)
  repair()
  await expectReadiness()
  expect(mocks.focusTargets).toHaveLength(0)

  refreshSaved(refreshed)
  repair()
  const expectedPath = change === "add block" ? "items.1.body" : "items.0.body"
  await waitFor(() => expect(screen.getByRole("textbox", { name: expectedPath })).toHaveFocus())
  expect(mocks.focusTargets.at(-1)).toMatchObject({ blockId: contact.id, fieldPath: expectedPath })

  const storedContact = asFixtureCards(refreshed.find((block) => (block.type as string) === "fixture-cards"))
  if (storedContact.type !== "fixture-cards") throw new Error("Expected the contact form")
  act(() => mocks.editBlocks?.([fixtureAsBlock({ ...storedContact, items: storedContact.items.filter((_, index) =>
    index !== (change === "add block" ? 1 : 0)) })]))
  // The row of the warning left the unsaved draft: no other row gets the cursor.
  repair()
  await expectReadiness()
  expect(mocks.focusTargets).toHaveLength(1)
})

test("after a Save, the sample-link warning's Edit text focuses the Hero button link field", blockProfile(["hero"]), async () => {
  const hero = createInstalledSampleBlock("hero")
  const warning: PrePublishChecklistItem = {
    code: "sample_link", severity: "warning", message: "raw", locales: ["en"],
    params: { blockType: "hero", blockId: hero.id, fieldName: "[0].link" },
    field: "content.en.blocks.hero.items[0].link",
  }
  const fresh: PrePublishChecklist = { canPublish: true, blockers: [], warnings: [warning] }
  // The live subscription still carries a blocker the accepted Save cleared,
  // so the accepted Save's own checklist decides the focus.
  mocks.checklist = { canPublish: false, blockers: [blocking("en", "missing_heading")], warnings: [warning] }
  let acceptedBlocks: Block[] | undefined
  mocks.save.mockImplementation(async ({ localized }) => {
    acceptedBlocks = localized.draft.blocks
    return { updatedAt: 101, draftGeneration: 3 }
  })
  mocks.convex.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref as never)
    if (name === "cms/pages:getPrePublishChecklist") return fresh
    if (name === "cms/pages:getForEdit") return {
      page: { content: { en: { blocks: acceptedBlocks } } },
      publication: { locales: [{ locale: "en", draftGeneration: 3 }] },
    }
    return []
  })
  const { header, refreshSaved } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), blocks: [] })
  act(() => mocks.editBlocks?.([hero]))
  fireEvent.click(header.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.convex.query).toHaveBeenCalledWith(expect.anything(), { id: "page-1" }))
  refreshSaved(acceptedBlocks!)
  fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
  const dialog = await screen.findByRole("dialog", { name: "Page readiness" })
  fireEvent.click(within(dialog).getByRole("button", { name: "Edit text" }))
  await waitFor(() => expect(screen.getByRole("textbox", { name: "items.0.link" })).toHaveFocus())
  expect(mocks.focusTargets.at(-1)).toMatchObject({ blockId: hero.id, fieldPath: "items.0.link" })
})

test("after a reordering Save, a stale sample-link warning opens the report instead of focusing another button", blockProfile(["hero"]), async () => {
  const sample = createInstalledSampleBlock("hero")
  const [sampleButton, ownButton] = sample.items
  const hero = { ...sample, items: [sampleButton, { ...ownButton, link: { type: "external" as const, url: "https://owner.test/sign-up" } }] }
  const warningAt = (index: number): PrePublishChecklistItem => ({
    code: "sample_link", severity: "warning", message: "raw", locales: ["en"],
    params: { blockType: "hero", blockId: hero.id, fieldName: `[${index}].link` },
    field: `content.en.blocks.hero.items[${index}].link`,
  })
  // The live subscription still holds the pre-Save warning on the first button.
  mocks.checklist = { canPublish: true, blockers: [], warnings: [warningAt(0)] }
  const fresh: PrePublishChecklist = { canPublish: true, blockers: [], warnings: [warningAt(1)] }
  let acceptedBlocks: Block[] | undefined
  mocks.save.mockImplementation(async ({ localized }) => {
    acceptedBlocks = localized.draft.blocks
    return { updatedAt: 101, draftGeneration: 3 }
  })
  mocks.convex.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref as never)
    if (name === "cms/pages:getPrePublishChecklist") return fresh
    if (name === "cms/pages:getForEdit") return {
      page: { content: { en: { blocks: acceptedBlocks } } },
      publication: { locales: [{ locale: "en", draftGeneration: 3 }] },
    }
    return []
  })
  const { header, refreshSaved } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), blocks: [hero] })
  act(() => mocks.editBlocks?.([{ ...hero, items: [hero.items[1], hero.items[0]] }]))
  fireEvent.click(header.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.convex.query).toHaveBeenCalledWith(expect.anything(), { id: "page-1" }))
  refreshSaved(acceptedBlocks!)
  fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
  const dialog = await screen.findByRole("dialog", { name: "Page readiness" })
  fireEvent.click(within(dialog).getByRole("button", { name: "Edit text" }))
  await waitFor(() => expect(dialog).toBeVisible())
  expect(mocks.focusTargets).toHaveLength(0)
})

test.each(["current", "stale"] as const)("after a Save that puts linked cards in another order, a %s warning on a link without an address never leads to another card", blockProfile([]), async (list) => {
  const sample = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
  const card = (words: string, href: string) => ({ ...sample.items[0], body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "text", text: words, marks: [{ type: "link", attrs: { href } }] },
  ] }] }) })
  const [filled, empty] = [card("Read the rules", "/rules"), card("Shop the sale", "")]
  const warningAt = (index: number): PrePublishChecklistItem => ({
    code: "missing_link_address", severity: "warning", message: "raw", locales: ["en"],
    params: { blockType: "fixture-cards", blockId: sample.id, fieldName: `[${index}].body` },
    field: `content.en.blocks.fixture-cards.items[${index}].body`,
  })
  const fresh: PrePublishChecklist = { canPublish: true, blockers: [], warnings: [warningAt(0)] }
  // The list on the screen is still the one of before Save, or its warnings are new and an old blocker stays.
  mocks.checklist = list === "stale" ? { ...fresh, warnings: [warningAt(1)] }
    : { ...fresh, canPublish: false, blockers: [blocking("en", "missing_heading")] }
  let acceptedBlocks: Block[] | undefined
  mocks.save.mockImplementation(async ({ localized }) => {
    acceptedBlocks = localized.draft.blocks
    return { updatedAt: 101, draftGeneration: 3 }
  })
  mocks.convex.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref as never)
    if (name === "cms/pages:getPrePublishChecklist") return fresh
    if (name === "cms/pages:getForEdit") return {
      page: { content: { en: { blocks: acceptedBlocks } } },
      publication: { locales: [{ locale: "en", draftGeneration: 3 }] },
    }
    return []
  })
  const { header, refreshSaved } = mount({ locale: "en", requestedLocale: "en", entries: blockerEntries("en"), blocks: [fixtureAsBlock({ ...sample, items: [filled, empty] })] })
  act(() => mocks.editBlocks?.([fixtureAsBlock({ ...sample, items: [empty, filled] })]))
  fireEvent.click(header.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(mocks.convex.query).toHaveBeenCalledWith(expect.anything(), { id: "page-1" }))
  refreshSaved(acceptedBlocks!)
  fireEvent.click(header.getByRole("button", { name: /Page readiness/ }))
  const dialog = await screen.findByRole("dialog", { name: "Page readiness" })
  fireEvent.click(within(dialog).getByRole("button", { name: "Edit text" }))
  if (list === "stale") {
    await waitFor(() => expect(dialog).toBeVisible())
    return expect(mocks.focusTargets).toHaveLength(0)
  }
  await waitFor(() => expect(screen.getByRole("textbox", { name: "items.0.body" })).toHaveFocus())
  expect(mocks.focusTargets.at(-1)).toMatchObject({ blockId: sample.id, fieldPath: "items.0.body" })
})

import { BLOCK_METADATA as fixtureMetadata } from "@/lib/blocks/builder"
Reflect.set(fixtureMetadata, "fixture-cards", { ...fixtureMetadata["contact-form"], label: "Cards", description: "Test-only cards." })
