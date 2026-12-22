import { fireEvent, screen, waitFor } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Id } from "@/convex/_generated/dataModel"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Page } from "./page-editor/lib/types"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn<(_options: unknown) => Promise<boolean>>(async () => true),
  convex: { query: vi.fn<(_reference?: unknown) => Promise<unknown>>(async () => []) },
  liveMenus: [] as string[],
  refusalCode: "PAGE_SOFT_DELETE_PUBLISHED_POST_REFERENCE",
  routerPush: vi.fn(),
  toastError: vi.fn(),
  archive: vi.fn(),
}))

vi.mock("convex/react", async () => (await import("@/test-utils/convex-query-experimental")).withQueryExperimental({
  useAction: () => vi.fn(),
  useConvex: () => mocks.convex,
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/publication:archivePage") return mocks.archive
    if (name === "cms/publication:softDeletePage") {
      return vi.fn(async () => {
        throw new ConvexError({ code: mocks.refusalCode, truncated: false })
      })
    }
    return vi.fn(async () => ({
      status: "acquired",
      updatedAt: 101,
      generation: 1,
    }))
  },
  useQuery: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/owner:getOwnerSession") {
      return { ownerId: "owner-1", role: "admin" }
    }
    if (name === "cms/settings:getSiteConfig") {
      return {
        defaultLocale: "en",
        enabledLocales: ["en", "fr"],
        timezone: "UTC",
      }
    }
    if (name === "cms/pages:getPrePublishChecklist") {
      return { canPublish: true, blockers: [], warnings: [] }
    }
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
  useRouter: () => ({
    push: mocks.routerPush,
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}))

vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    error: mocks.toastError,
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
  return createConfirmProviderMock(mocks.confirm)
})

vi.mock("@/components/admin/command-palette", () => ({
  useRegisterAdminCommands: vi.fn(),
}))

vi.mock("./content-type-fields-panel", () => ({
  ContentTypeFieldsPanel: () => null,
}))
vi.mock("./page-editor/components/seo-panel", () => ({ SeoPanel: () => null }))
vi.mock("./page-editor/components/settings-panel", () => ({
  SettingsPanel: ({ onDelete }: { onDelete?: () => void }) => (
    <button type="button" onClick={onDelete}>
      Delete fixture
    </button>
  ),
}))
vi.mock("./page-editor/components/blocks-panel", () => ({
  BlocksPanel: () => null,
}))

import { PageEditor } from "./page-editor"

const pageId = "page-1" as Id<"pages">

function page(pageType: "page"): Page {
  return {
    _id: pageId,
    _creationTime: 1,
    slug: "fixture",
    localizedSlugs: {},
    pageType,
    status: "archived",
    createdAt: 100,
    updatedAt: 100,
    content: {
      en: { title: "Fixture", blocks: [] },
      fr: { title: "Fixture", blocks: [] },
    },
    createdBy: "owner-1",
  } as Page
}

function publication() {
  return {
    authority: "snapshot_active" as const,
    lifecycleGeneration: 3,
    sharedDraftGeneration: 4,
    locales: [
      {
        locale: "en",
        draftGeneration: 2,
        publicGeneration: 1,
        releaseGeneration: 1,
      },
    ],
  }
}

describe("PageEditor destructive refusals", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.liveMenus = []
    mocks.convex.query.mockImplementation(async (reference) =>
      getFunctionName(reference as never) === "cms/menuMembership:listPageLiveMenus"
        ? { slugs: mocks.liveMenus, truncated: false }
        : (getFunctionName(reference as never) === "cms/publication:listPublishedPageReferrers" ||
          getFunctionName(reference as never) === "cms/publication:listPublishedPageDescendants")
          ? { pages: [], more: 0 }
          : []
    )
    mocks.confirm.mockResolvedValue(true)
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it("keeps home Archive focusable, described and inert", async () => {
    render(<PageEditor page={{ ...page("page"), status: "draft" }} publication={publication()} hasStaging={false} stagingUpdatedAt={undefined} routeHomePageId={pageId} />)
    fireEvent.pointerDown(screen.getByRole("button", { name: en.editor.page.moreActions }), { button: 0, ctrlKey: false })
    const archive = await screen.findByRole("menuitem", { name: en.editor.page.archive })
    expect(archive).toHaveAttribute("aria-disabled", "true")
    expect(archive).not.toHaveAttribute("data-disabled")
    expect(archive).toHaveAccessibleDescription(en.pages.list.actions.homeNoArchive)
    fireEvent.click(archive)
    fireEvent.keyDown(archive, { key: "Enter" })
    expect(mocks.archive).not.toHaveBeenCalled()
  })

  it("offers an inert, described Trash action for the home page", async () => {
    render(<PageEditor page={{ ...page("page"), status: "draft" }} publication={publication()} hasStaging={false} stagingUpdatedAt={undefined} routeHomePageId={pageId} />)
    fireEvent.pointerDown(screen.getByRole("button", { name: en.editor.page.moreActions }), { button: 0, ctrlKey: false })
    const trash = await screen.findByRole("menuitem", { name: en.pages.list.actions.moveToTrash })
    expect(trash).toHaveAttribute("aria-disabled", "true")
    expect(trash).toHaveAccessibleDescription(en.pages.list.actions.homeNoTrash)
    fireEvent.click(trash)
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it.each([
    { locale: "en" as const, slugs: ["primary", "footer"], description: "It will also be removed from: Main navigation, Footer navigation." },
    { locale: "fr" as const, slugs: ["footer"], description: "Elle sera aussi retirée de : Navigation du pied de page." },
    { locale: "en" as const, slugs: [], description: undefined },
  ])("Trash names the live menus the page leaves ($locale, $slugs.length menus) (B230)", async (fixture) => {
    mocks.liveMenus = fixture.slugs
    mocks.confirm.mockResolvedValue(false)
    render(<PageEditor page={page("page")} hasStaging={false} stagingUpdatedAt={undefined} publication={publication()} />, { locale: fixture.locale })
    const messages = fixture.locale === "fr" ? fr : en
    fireEvent.click(screen.getByRole("button", { name: messages.editor.page.tabs.settings }))
    fireEvent.click(screen.getByRole("button", { name: "Delete fixture" }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    const options = mocks.confirm.mock.calls[0]![0] as Record<string, unknown>
    expect(options).toMatchObject({ title: messages.pages.list.trashDialog.title.replace("{title}", "Fixture"), confirmText: messages.pages.list.trashDialog.confirm, destructive: true })
    expect(options.description).toBe(fixture.description)
  })

  it.each([
    { slugs: ["primary"], description: ["It will be archived in every language.", "Its link is hidden from: Main navigation."] },
    { slugs: [], description: ["It will be archived in every language."] },
  ])("Archive names the page and the menus that hide its link ($slugs.length menus) (B251)", async (fixture) => {
    mocks.liveMenus = fixture.slugs
    render(<PageEditor page={{ ...page("page"), status: "draft" }} publication={publication()} hasStaging={false} stagingUpdatedAt={undefined} />)
    fireEvent.pointerDown(screen.getByRole("button", { name: en.editor.page.moreActions }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: en.editor.page.archive }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    const options = mocks.confirm.mock.calls[0]![0] as { title: string; description: string; confirmText: string }
    expect(options).toEqual({ title: "Archive “Fixture”?", description: fixture.description.join("\n"), confirmText: "Archive", returnFocusTo: expect.any(HTMLElement) })
  })

  it.each([
    { locale: "en" as const, more: 0, description: ["It will be archived in every language.", "Still used by: Team."], confirmText: "Archive anyway" },
    { locale: "fr" as const, more: 2, description: ["Elle sera archivée dans toutes les langues.", "Encore utilisée par : Team et 2 autres."], confirmText: "Archiver quand même" },
  ])("Archive names the published pages that still use the page ($locale) (B251)", async (fixture) => {
    mocks.convex.query.mockImplementation(async (reference) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/menuMembership:listPageLiveMenus") return { slugs: [], truncated: false }
      if (name === "cms/publication:listPublishedPageReferrers") return { pages: [{ pageId: "ref-1", title: "Team" }], more: fixture.more }
      if (name === "cms/publication:listPublishedPageDescendants") return { pages: [], more: 0 }
      return []
    })
    const messages = fixture.locale === "fr" ? fr : en
    render(<PageEditor page={{ ...page("page"), status: "draft" }} publication={publication()} hasStaging={false} stagingUpdatedAt={undefined} />, { locale: fixture.locale })
    fireEvent.pointerDown(screen.getByRole("button", { name: messages.editor.page.moreActions }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: messages.editor.page.archive }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    const options = mocks.confirm.mock.calls[0]![0] as { description: string; confirmText: string }
    expect(options.description).toBe(fixture.description.join("\n"))
    expect(options.confirmText).toBe(fixture.confirmText)
  })

  it.each([
    { locale: "en" as const, titles: ["Child"], more: 0, referrers: false, line: "The following pages will be unavailable: Child." },
    { locale: "en" as const, titles: ["One", "Two", "Three"], more: 2, referrers: true, line: "The following pages will be unavailable: One, Two, Three and 2 more." },
    { locale: "fr" as const, titles: ["Un", "Deux", "Trois"], more: 2, referrers: false, line: "Les pages suivantes seront indisponibles : Un, Deux, Trois et 2 autres." },
    { locale: "fr" as const, titles: ["Un", "Deux", "Trois"], more: 1, referrers: false, line: "Les pages suivantes seront indisponibles : Un, Deux, Trois et 1 autre." },
    { locale: "en" as const, titles: ["Team", "Careers", "Press"], more: 2, referrers: false, truncated: true, line: "The following pages will be unavailable: Team, Careers, Press and more." },
    { locale: "fr" as const, titles: ["Équipe", "Carrières", "Presse"], more: 2, referrers: false, truncated: true, line: "Les pages suivantes seront indisponibles : Équipe, Carrières, Presse et d’autres." },
  ])("Archive warns about pages under it ($locale, $more more)", async (fixture) => {
    mocks.convex.query.mockImplementation(async (reference) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/menuMembership:listPageLiveMenus") return { slugs: ["primary"], truncated: false }
      if (name === "cms/publication:listPublishedPageDescendants") return { pages: fixture.titles.map((title, i) => ({ pageId: `child-${i}`, title })), more: fixture.more, truncated: "truncated" in fixture && fixture.truncated }
      if (name === "cms/publication:listPublishedPageReferrers") return { pages: fixture.referrers ? [{ pageId: "ref-1", title: "Team" }] : [], more: 0 }
      return []
    })
    const messages = fixture.locale === "fr" ? fr : en
    render(<PageEditor page={{ ...page("page"), status: "draft" }} publication={publication()} hasStaging={false} stagingUpdatedAt={undefined} />, { locale: fixture.locale })
    fireEvent.pointerDown(screen.getByRole("button", { name: messages.editor.page.moreActions }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: messages.editor.page.archive }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    const options = mocks.confirm.mock.calls[0]![0] as { description: string; confirmText: string }
    const lines = options.description.split("\n")
    expect(lines).toEqual([
      messages.pages.list.archiveDialog.description,
      fixture.locale === "fr" ? "Son lien est masqué de : Navigation principale." : "Its link is hidden from: Main navigation.",
      fixture.line,
      ...(fixture.referrers ? ["Still used by: Team."] : []),
    ])
    expect(options.confirmText).toBe(messages.pages.list.archiveDialog.confirmAnyway)
    expect(mocks.convex.query).toHaveBeenCalledWith(expect.anything(), { pageId, locale: fixture.locale })
  })

  it.each([true, false])("Trash warns about pages under it and names an untitled page (menu: %s)", async (hasMenu) => {
    mocks.confirm.mockResolvedValue(false)
    mocks.convex.query.mockImplementation(async (reference) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/menuMembership:listPageLiveMenus") return { slugs: hasMenu ? ["primary"] : [], truncated: false }
      if (name === "cms/publication:listPublishedPageDescendants") return { pages: [{ pageId: "child-1", title: "Child" }, { pageId: "child-2", title: "" }], more: 0 }
      return []
    })
    render(<PageEditor page={page("page")} hasStaging={false} stagingUpdatedAt={undefined} publication={publication()} />)
    fireEvent.click(screen.getByRole("button", { name: en.editor.page.tabs.settings }))
    fireEvent.click(screen.getByRole("button", { name: "Delete fixture" }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    expect(mocks.confirm.mock.calls[0]![0]).toMatchObject({
      description: `${hasMenu ? "It will also be removed from: Main navigation.\n" : ""}The following pages will be unavailable: Child, Untitled.`,
      confirmText: "Move to trash",
      destructive: true,
    })
  })

  it.each(["en", "fr"] as const)("Trash uses the truncated wording (%s)", async (locale) => {
    mocks.convex.query.mockImplementation(async (reference) => {
      const name = getFunctionName(reference as never)
      if (name === "cms/menuMembership:listPageLiveMenus") return { slugs: [], truncated: false }
      if (name === "cms/publication:listPublishedPageDescendants") return { pages: ["Team", "Careers", "Press"].map((title, i) => ({ pageId: `child-${i}`, title })), more: 2, truncated: true }
      return []
    })
    const messages = locale === "fr" ? fr : en
    render(<PageEditor page={page("page")} hasStaging={false} stagingUpdatedAt={undefined} publication={publication()} />, { locale })
    fireEvent.click(screen.getByRole("button", { name: messages.editor.page.tabs.settings }))
    fireEvent.click(screen.getByRole("button", { name: "Delete fixture" }))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    expect(mocks.confirm.mock.calls[0]![0]).toMatchObject({ description: locale === "fr" ? "Les pages suivantes seront indisponibles : Team, Careers, Press et d’autres." : "The following pages will be unavailable: Team, Careers, Press and more." })
  })

  it.each([
    {
      locale: "en" as const,
      code: "PAGE_SOFT_DELETE_PUBLISHED_POST_REFERENCE",
      pageType: "page" as const,
      expected:
        "A published page still uses this one. Remove it from that page and publish the change, then try again.",
    },
    {
      locale: "fr" as const,
      code: "PAGE_SOFT_DELETE_PUBLISHED_POST_REFERENCE",
      pageType: "page" as const,
      expected:
        "Une page publiée utilise encore celle-ci. Retirez-la de cette page, publiez la modification, puis réessayez.",
    },
  ])("maps $code to $locale plain copy", async (fixture) => {
    mocks.refusalCode = fixture.code
    render(
      <PageEditor
        page={page(fixture.pageType)}
        hasStaging={false}
        stagingUpdatedAt={undefined}
        publication={publication()}
      />,
      { locale: fixture.locale }
    )

    const messages = fixture.locale === "fr" ? fr : en
    fireEvent.click(
      screen.getByRole("button", { name: messages.editor.page.tabs.settings })
    )
    fireEvent.click(screen.getByRole("button", { name: "Delete fixture" }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(fixture.expected)
    )
    expect(mocks.routerPush).not.toHaveBeenCalled()
  })
})
