vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { ConvexError } from "convex/values"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"
import en from "../../messages/admin/en.json"
import fr from "../../messages/admin/fr.json"
import { blockProfile } from "@/test-utils/block-profile"
import { installPublishRelationFixture, publishBlockerParityCases, publishTargetTitleCases, PublishReadinessReason } from "@/test-utils/publish-blocker-parity"

const push = vi.fn()
const refresh = vi.fn()
const confirm = vi.fn()
const convexQuery = vi.fn()
const mutations: Record<string, ReturnType<typeof vi.fn>> = {}
const rows: Array<Record<string, unknown>> = []
const { toastError, toastSuccess, useQuery, ancestorQuery } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  useQuery: vi.fn(),
  ancestorQuery: vi.fn(),
}))

const emptyAncestorAvailability: { locale: string; ancestorNotPublic: boolean }[] = []

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/pages",
  useRouter: () => ({ replace: vi.fn(), refresh, push }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: convexQuery }),
  useMutation: (reference: unknown) =>
    (mutations[getFunctionName(reference as never)] ??= vi.fn()),
  usePaginatedQuery: () => ({
    loadMore: vi.fn(),
    results: rows,
    status: "Exhausted",
  }),
  useQuery,
  useQuery_experimental: ancestorQuery,
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => confirm,
}))
vi.mock("sonner", () => ({
  toast: { error: toastError, message: vi.fn(), success: toastSuccess },
}))
vi.mock("@/app/(core)/admin/(authenticated)/pages/actions", () => ({
  revalidatePagePaths: vi.fn(async () => undefined),
}))
vi.mock("@/lib/admin/content-types", () => ({
  adminContentTypeSingularMessageKey: (type: string) => `${type}.singular`,
  adminContentTypePluralMessageKey: (type: string) => `${type}.plural`,
  adminContentTypes: () => [{ routable: true, singular: "Page", type: "page" }],
}))

import { PagesListClient } from "./pages-list-client"
import { SnapshotPageRows, type SnapshotListPage } from "./pages-list-snapshot-rows"

const ancestorAvailability = new Map<string, { locale: string; ancestorNotPublic: boolean }[]>()

const HOME = "home-page"
const siteConfig = (extra: Record<string, unknown> = {}) => ({
  defaultLocale: "en",
  enabledLocales: ["en", "fr"],
  publicLocales: ["en", "fr"],
  homePageId: HOME,
  timezone: "UTC",
  ...extra,
})

type Locale = {
  locale: string
  state: "published" | "draft" | "not_translated"
  title?: string
  path?: string | null
}
function entry(l: Locale, extra: Record<string, unknown> = {}) {
  return {
    draftGeneration: 3,
    publicGeneration: 5,
    releaseGeneration: 7,
    ...(l.state === "published"
      ? { currentSnapshotId: `snap-${l.locale}` }
      : {}),
    ...l,
    ...extra,
  }
}
function page(
  id: string,
  locales: Locale[],
  extra: Record<string, unknown> = {}
) {
  return {
    _id: id,
    pageType: "page",
    slug: id,
    localizedSlugs: {},
    localizedTitles: {},
    status: "draft",
    lifecycleState: "active",
    lifecycleGeneration: 11,
    sharedDraftGeneration: 13,
    updatedAt: 1,
    locales: locales.map((l) => entry(l)),
    ...extra,
  }
}

function mount(
  opts: {
    admin?: "en" | "fr" | "de"
    config?: Record<string, unknown>
    authority?: string | undefined
  } = {}
) {
  const admin = opts.admin ?? "en"
  const messages = admin === "fr" ? fr : en
  useQuery.mockImplementation((reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "cms/publication:getAdminAuthority") {
      return "authority" in opts ? opts.authority : "snapshot_active"
    }
    if (name === "cms/settings:getSiteConfig") return siteConfig(opts.config)
    if (name === "cms/owner:getOwnerSession") return null
    return undefined
  })
  const tree = (locale: string) => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : (messages as typeof en)}
    >
      <PagesListClient />
    </NextIntlClientProvider>
  )
  const view = render(tree(admin))
  return { ...view, tree }
}

function openMenu(name: RegExp | string) {
  fireEvent.pointerDown(screen.getByRole("button", { name }), {
    button: 0,
    ctrlKey: false,
  })
}

const copy = en.pages.list

/** A status badge, not the filter option with the same words. */
const badges = (text: string) =>
  screen.queryAllByText(text, { selector: "[data-slot=badge]" })

beforeEach(() => {
  push.mockReset()
  refresh.mockReset()
  confirm.mockReset()
  convexQuery.mockReset()
  toastError.mockReset()
  toastSuccess.mockReset()
  useQuery.mockReset()
  ancestorAvailability.clear()
  ancestorQuery.mockReset()
  ancestorQuery.mockImplementation(({ query, args }: { query: unknown; args: { pageId: string } | "skip" }) => {
    const name = getFunctionName(query as never)
    if (name !== "cms/publication:getPageAncestorAvailability") throw new Error(`Unanswered query: ${name}`)
    return args === "skip" ? { status: "pending" } : {
      status: "success", data: ancestorAvailability.get(args.pageId) ?? emptyAncestorAvailability,
    }
  })
  rows.length = 0
  for (const key of Object.keys(mutations)) delete mutations[key]
  // Defaults: notice absent, checklist clean.
  convexQuery.mockImplementation(async (reference: unknown) =>
    getFunctionName(reference as never) === "cms/pages:getPrePublishChecklist"
      ? { canPublish: true, blockers: [], warnings: [] }
      : getFunctionName(reference as never) === "cms/menuMembership:listPageLiveMenus"
        ? { slugs: [], truncated: false }
        : (getFunctionName(reference as never) === "cms/publication:listPublishedPageReferrers" ||
          getFunctionName(reference as never) === "cms/publication:listPublishedPageDescendants")
          ? { pages: [], more: 0, truncated: false }
          : null
  )
})

const about = () =>
  page("about", [
    { locale: "en", state: "published", title: "About us", path: "/about" },
    { locale: "fr", state: "draft", title: "À propos", path: "/a-propos" },
  ])
const contact = () =>
  page("contact", [
    { locale: "en", state: "draft", title: "Contact", path: "/contact" },
  ])
const home = () =>
  page(
    HOME,
    [
      { locale: "en", state: "published", title: "Welcome", path: "/" },
      { locale: "fr", state: "published", title: "Bienvenue", path: "/" },
    ],
    { slug: "home" }
  )

describe("Pages list language selector", () => {
  it("opens on the admin language when it is a site language, else on the site default", () => {
    rows.push(about())
    const fr_ = mount({ admin: "fr" })
    expect(
      screen.getByRole("combobox", { name: "Filtrer par langue" })
    ).toHaveValue("fr")
    fr_.unmount()
    mount({ admin: "de" })
    expect(
      screen.getByRole("combobox", { name: copy.filters.locale })
    ).toHaveValue("en")
  })

  it("follows the admin language live and offers All languages first", () => {
    rows.push(about())
    const view = mount({ admin: "en" })
    const select = screen.getByRole("combobox", { name: copy.filters.locale })
    expect(select).toHaveValue("en")
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual(["All languages", "EN", "FR"])
    view.rerender(view.tree("fr"))
    expect(
      screen.getByRole("combobox", { name: "Filtrer par langue" })
    ).toHaveValue("fr")
  })

  it("changing it changes the rows only, never the interface language", () => {
    rows.push(about())
    mount()
    expect(screen.getByRole("link", { name: "About us" })).toBeInTheDocument()
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    expect(screen.getByRole("link", { name: "À propos" })).toBeInTheDocument()
    expect(
      screen.getByRole("combobox", { name: copy.filters.status })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("combobox", { name: "Filtrer par état" })
    ).toBeNull()
  })
})

describe("Pages list Reset filters", () => {
  it("is absent on first load and returns to the opening language when used", () => {
    rows.push(about())
    mount({ admin: "fr" })
    expect(screen.queryByRole("button", { name: "Réinitialiser les filtres" })).toBeNull()
    const locale = screen.getByRole("combobox", { name: "Filtrer par langue" })
    fireEvent.change(locale, { target: { value: "en" } })
    fireEvent.click(screen.getByRole("button", { name: "Réinitialiser les filtres" }))
    expect(locale).toHaveValue("fr")
    expect(screen.queryByRole("button", { name: "Réinitialiser les filtres" })).toBeNull()
  })

  it("shows for a changed status or All languages, not for the opening language", () => {
    rows.push(about())
    mount()
    expect(screen.queryByRole("button", { name: copy.resetFilters })).toBeNull()
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.status }), {
      target: { value: "draft" },
    })
    expect(screen.getByRole("button", { name: copy.resetFilters })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: copy.resetFilters }))
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), {
      target: { value: "all" },
    })
    expect(screen.getByRole("button", { name: copy.resetFilters })).toBeInTheDocument()
  })
})

describe("Pages list rows from per-language data", () => {
  it("one row per page in a single language: title, address, status, row link", () => {
    rows.push(about(), contact())
    mount({ config: { defaultLocale: "en" } })
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    // FR: About is a draft with its own address (prefixed), Contact is not translated.
    const link = screen.getByRole("link", { name: "À propos" })
    expect(link).toHaveAttribute("href", "/admin/pages/about?locale=fr")
    expect(screen.getByText("/fr/a-propos")).toBeInTheDocument()
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(0)
    // F17: Contact has no French version: the row shows and opens its
    // English one, with a language tag; its status stays French's.
    const missing = screen.getByRole("link", { name: "Contact" })
    expect(missing).not.toHaveClass("text-muted-foreground")
    expect(missing).toHaveAttribute("href", "/admin/pages/contact?locale=en")
    expect(screen.queryByText("(not translated)")).toBeNull()
    expect(screen.getByText("/contact")).toBeInTheDocument()
    expect(screen.queryByText("No address yet")).toBeNull()
    expect(badges("Not translated")).toHaveLength(1)
  })

  it("a language with no entry is Not translated, a null path shows nothing extra", () => {
    rows.push(
      page("only-en", [
        { locale: "en", state: "draft", title: "Only", path: null },
      ])
    )
    mount()
    expect(screen.getByRole("link", { name: "Only" })).toBeInTheDocument()
    expect(screen.queryByText("No address yet")).toBeNull()
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    expect(badges("Not translated")).toHaveLength(1)
    // The row shows the English version, whose address is not routable.
    expect(screen.getByRole("link", { name: "Only" })).toHaveAttribute("href", "/admin/pages/only-en?locale=en")
    expect(screen.queryByText("No address yet")).toBeNull()
  })

  // F17 (owner walk, 2026-11-29): a page without the filter language opens a
  // language it has, never an empty tab.
  describe("a page without the filter language", () => {
    const frOnly = () =>
      page("nos-pains", [
        { locale: "fr", state: "published", title: "Nos pains", path: "/nos-pains" },
      ])
    const enOnly = () =>
      page("bread", [
        { locale: "en", state: "draft", title: "Our bread", path: "/our-bread" },
      ])
    const tag = (text: string) =>
      screen.getByText(text, { selector: "[data-slot=badge]" })

    it.each(["en", "fr"] as const)("%s admin, EN filter, French-only page: opens and shows French", (admin) => {
      rows.push(frOnly(), about())
      mount({ admin, config: { defaultLocale: "fr" } })
      fireEvent.change(screen.getByRole("combobox", { name: admin === "en" ? copy.filters.locale : fr.pages.list.filters.locale }), { target: { value: "en" } })
      const link = screen.getByRole("link", { name: "Nos pains" })
      expect(link).toHaveAttribute("href", "/admin/pages/nos-pains?locale=fr")
      expect(link).toHaveAttribute("lang", "fr")
      expect(screen.getByText("/nos-pains")).toBeInTheDocument()
      expect(tag("FR")).toBeInTheDocument()
      expect(screen.queryByText(admin === "en" ? "(not translated)" : fr.pages.list.notTranslatedSuffix)).toBeNull()
      // The page with both languages keeps the filter language.
      expect(screen.getByRole("link", { name: "About us" })).toHaveAttribute("href", "/admin/pages/about?locale=en")
    })

    it.each(["en", "fr"] as const)("%s admin, FR filter, English-only page: opens and shows English", (admin) => {
      rows.push(enOnly(), about())
      mount({ admin })
      fireEvent.change(screen.getByRole("combobox", { name: admin === "en" ? copy.filters.locale : fr.pages.list.filters.locale }), { target: { value: "fr" } })
      const link = screen.getByRole("link", { name: "Our bread" })
      expect(link).toHaveAttribute("href", "/admin/pages/bread?locale=en")
      expect(screen.getByText("/our-bread")).toBeInTheDocument()
      expect(tag("EN")).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "À propos" })).toHaveAttribute("href", "/admin/pages/about?locale=fr")
    })

    it("archived French-only page, EN admin + filter: opens French, keeps the archived badge", () => {
      rows.push(
        page(
          "nos-pains",
          [{ locale: "fr", state: "draft", title: "Nos pains", path: "/nos-pains" }],
          { status: "archived" }
        ),
        about()
      )
      mount({ admin: "en", config: { defaultLocale: "fr" } })
      fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), { target: { value: "en" } })
      const link = screen.getByRole("link", { name: "Nos pains" })
      expect(link).toHaveAttribute("href", "/admin/pages/nos-pains?locale=fr")
      expect(link).toHaveAttribute("lang", "fr")
      expect(tag("FR")).toBeInTheDocument()
      expect(screen.getByText("Archived", { selector: "[data-slot=badge]" })).toBeInTheDocument()
      expect(screen.queryByText("(not translated)")).toBeNull()
    })

    it("archived page that has English keeps the English tab", () => {
      rows.push(
        page(
          "old-about",
          [
            { locale: "en", state: "draft", title: "Old about", path: "/old-about" },
            { locale: "fr", state: "draft", title: "Vieux", path: "/vieux" },
          ],
          { status: "archived" }
        )
      )
      mount({ admin: "en" })
      fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), { target: { value: "en" } })
      expect(screen.getByRole("link", { name: "Old about" })).toHaveAttribute("href", "/admin/pages/old-about?locale=en")
    })

    it("prefers the site default, else the first site language with content", async () => {
      const { rowShownLanguage } = await import("./pages-list-locales")
      type Source = Parameters<typeof rowShownLanguage>[0]
      const three = { locales: [
        { locale: "de", state: "draft" },
        { locale: "fr", state: "draft" },
      ] } as unknown as Source
      const none: Source = { locales: [] }
      expect(rowShownLanguage(three, "en", ["en", "fr", "de"], "de")).toBe("de")
      expect(rowShownLanguage(three, "en", ["en", "fr", "de"], "en")).toBe("fr")
      expect(rowShownLanguage(three, "fr", ["en", "fr", "de"], "en")).toBe("fr")
      expect(rowShownLanguage(none, "en", ["en", "fr"], "en")).toBe("en")
    })
  })

  it("the home row shows a Home page badge and its root address, French in French", () => {
    rows.push(home())
    mount({ admin: "fr" })
    expect(screen.getByText("Page d’accueil")).toBeInTheDocument()
    expect(screen.getByText("/fr")).toBeInTheDocument()
    expect(badges("Publiée")).toHaveLength(1)
  })

  it("All languages: one separate group per page, a row per site language, default first", () => {
    rows.push(about(), contact())
    mount()
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "all" },
      }
    )
    const groups = screen.getAllByRole("group")
    expect(groups).toHaveLength(2)
    const langRows = groups[0]!.querySelectorAll("[data-language]")
    expect([...langRows].map((r) => r.getAttribute("data-language"))).toEqual([
      "en",
      "fr",
    ])
    expect(within(groups[0]!).getByText("EN")).toHaveClass(
      "text-muted-foreground"
    )
    expect(
      within(groups[0]!).getAllByRole("button", { name: /Actions for/ })
    ).toHaveLength(2)
    // Contact has no French entry.
    expect(
      within(groups[1]!).getByText("Not translated", {
        selector: "[data-slot=badge]",
      })
    ).toBeInTheDocument()
    expect(within(groups[1]!).getByText("(not translated)")).toBeInTheDocument()
    expect(groups[0]).toHaveClass("py-5")
  })

  it("the status filter runs after expansion and includes Not translated rows", () => {
    rows.push(about(), contact())
    mount()
    const status = screen.getByRole("combobox", { name: copy.filters.status })
    expect(
      within(status)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual([
      "All statuses",
      "Published",
      "Draft",
      "Not translated",
      "Archived",
    ])
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    fireEvent.change(status, { target: { value: "notTranslated" } })
    expect(screen.queryByRole("link", { name: "À propos" })).toBeNull()
    expect(screen.getByRole("link", { name: "Contact" })).toBeInTheDocument()
    fireEvent.change(status, { target: { value: "published" } })
    expect(screen.getByText(copy.noPagesMatch)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: copy.clearFilters }))
    // Clearing goes back to All languages with no status filter.
    expect(
      screen.getByRole("combobox", { name: copy.filters.locale })
    ).toHaveValue("all")
    expect(screen.getAllByRole("group")).toHaveLength(2)
  })

  it("status words are the same in the filter and on the rows, in French too", () => {
    rows.push(about())
    mount({ admin: "fr" })
    const status = screen.getByRole("combobox", { name: "Filtrer par état" })
    expect(
      within(status)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual([
      "Tous les états",
      "Publiée",
      "Brouillon",
      "Non traduite",
      "Archivée",
    ])
  })

  it("an archived page is one row with an Archived badge and whole-page actions only", async () => {
    rows.push(
      page(
        "old",
        [{ locale: "en", state: "published", title: "Old", path: "/old" }],
        {
          status: "archived",
          lifecycleState: "archived",
        }
      )
    )
    mount()
    expect(
      screen.getByText("Archived", { selector: "[data-slot=badge]" })
    ).toBeInTheDocument()
    openMenu(/Actions for/)
    expect(
      await screen.findByRole("menuitem", { name: "Unarchive" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Move to trash" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Publish" })).toBeNull()
    expect(screen.queryByText("Whole page")).toBeNull()
  })

  it("while the authority is loading nothing is mutated; legacy keeps the page-wide list", () => {
    rows.push(about())
    const loading = mount({ authority: undefined })
    expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull()
    loading.unmount()
    mount({ authority: "legacy" })
    // Legacy: one status vocabulary without Not translated.
    const status = screen.getByRole("combobox", { name: copy.filters.status })
    expect(
      within(status).queryByRole("option", { name: "Not translated" })
    ).toBeNull()
  })
})

describe("Pages list row menu", () => {
  it.each(["en", "all"])("drops the kept answer across archive and restore (%s)", (selected) => {
    const active = page("restored", [{ locale: "en", state: "published", title: "Restored" }])
    rows.push(active)
    let result: { status: "pending" | "success"; data?: { locale: string; ancestorNotPublic: boolean }[] } = {
      status: "success", data: [{ locale: "en", ancestorNotPublic: false }],
    }
    ancestorQuery.mockImplementation(({ query }: { query: unknown }) => {
      expect(getFunctionName(query as never)).toBe("cms/publication:getPageAncestorAvailability")
      return result
    })
    const view = mount({ config: { enabledLocales: ["en"] } })
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), { target: { value: selected } })
    expect(badges(copy.rowStatus.published)).toHaveLength(1)
    const menu = screen.getByRole("button", { name: /Actions for Restored/ })
    rows[0] = { ...active, status: "archived", lifecycleState: "archived" }
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.archived)).toHaveLength(1)
    // The parent is archived while this child is skipped. Its restored
    // subscription must wait for the new fact instead of keeping the old one.
    result = { status: "pending" }
    rows[0] = active
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.published)).toHaveLength(0)
    expect(badges(copy.rowStatus.unavailable)).toHaveLength(0)
    expect(screen.queryByText(copy.unavailableReason)).toBeNull()
    // The all-languages layout already switches PageGroup to SingleRow on
    // archive; the one-language row must preserve its saved focus target.
    if (selected === "en") expect(screen.getByRole("button", { name: /Actions for Restored/ })).toBe(menu)
    result = { status: "success", data: [{ locale: "en", ancestorNotPublic: true }] }
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.unavailable)).toHaveLength(1)
    expect(badges(copy.rowStatus.published)).toHaveLength(0)
  })

  it("omits published claims on loading, retained-data error and retry-pending, then recovers", () => {
    rows.push(page("guarded", [{ locale: "en", state: "published", title: "Guarded" }]))
    let result: { status: "pending" | "success" | "error"; data?: { locale: string; ancestorNotPublic: boolean }[]; error?: Error } = { status: "pending" }
    ancestorQuery.mockImplementation(({ query }: { query: unknown }) => {
      expect(getFunctionName(query as never)).toBe("cms/publication:getPageAncestorAvailability")
      return result
    })
    const view = mount()
    const checkNoClaim = () => {
      expect(badges(copy.rowStatus.published)).toHaveLength(0)
      expect(badges(copy.rowStatus.unavailable)).toHaveLength(0)
      expect(screen.queryByText(copy.unavailableReason)).toBeNull()
    }
    checkNoClaim()
    result = { status: "success", data: [{ locale: "en", ancestorNotPublic: false }] }
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.published)).toHaveLength(1)
    result = { status: "error", error: new Error("availability failed") }
    view.rerender(view.tree("en"))
    checkNoClaim()
    result = { status: "pending" }
    view.rerender(view.tree("en"))
    checkNoClaim()
    result = { status: "success", data: [{ locale: "en", ancestorNotPublic: true }] }
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.unavailable)).toHaveLength(1)
    expect(badges(copy.rowStatus.published)).toHaveLength(0)
    result = { status: "success", data: [{ locale: "en", ancestorNotPublic: false }] }
    view.rerender(view.tree("en"))
    expect(badges(copy.rowStatus.published)).toHaveLength(1)
  })

  it("queries frozen ancestry with a cleared draft parent and wraps only an unavailable badge", () => {
    rows.push(page("cleared", [{ locale: "en", state: "published", title: "Cleared" }], { parentId: undefined }))
    ancestorAvailability.set("cleared", [{ locale: "en", ancestorNotPublic: true }])
    mount()
    expect(ancestorQuery.mock.calls.some(([{ args }]) => args.pageId === "cleared")).toBe(true)
    expect(badges(copy.rowStatus.unavailable)).toHaveLength(1)
    expect(badges(copy.rowStatus.unavailable)[0]!.parentElement).toHaveClass("max-w-40")
  })

  it("omits only published claims in all-languages loading rows and leaves skipped rows unchanged", () => {
    rows.push(page("mixed", [
      { locale: "en", state: "published", title: "Mixed EN" },
      { locale: "fr", state: "draft", title: "Mixed FR" },
    ]), page("draft-only", [{ locale: "en", state: "draft", title: "Draft" }]),
    page("archived", [{ locale: "en", state: "published", title: "Archived" }], { status: "archived", lifecycleState: "archived" }))
    ancestorQuery.mockImplementation(({ query }: { query: unknown }) => {
      expect(getFunctionName(query as never)).toBe("cms/publication:getPageAncestorAvailability")
      return { status: "pending" }
    })
    mount()
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), { target: { value: "all" } })
    expect(badges(copy.rowStatus.published)).toHaveLength(0)
    expect(badges(copy.rowStatus.draft).length).toBeGreaterThan(0)
    expect(badges(copy.rowStatus.notTranslated).length).toBeGreaterThan(0)
    expect(badges(copy.rowStatus.archived).length).toBeGreaterThan(0)
    expect(ancestorQuery).toHaveBeenCalled()
    expect(ancestorQuery.mock.calls.every(([{ args }]) => args !== "skip" && args.pageId === "mixed")).toBe(true)
    for (const badge of badges(copy.rowStatus.draft)) expect(badge.parentElement).not.toHaveClass("max-w-40")
  })

  it.each(["en", "fr"] as const)("shows unavailable per language without changing published actions (%s)", async (admin) => {
    ancestorAvailability.set("blocked", ["en", "fr"].map((locale) => ({ locale, ancestorNotPublic: true })))
    rows.push(page("blocked", [
      { locale: "en", state: "published", title: "Blocked" },
      { locale: "fr", state: "published", title: "Bloquée" },
    ]), page("normal", [{ locale: admin, state: "published", title: "Normal" }]))
    const messages = admin === "fr" ? fr.pages.list : en.pages.list
    mount({ admin })
    expect(badges(messages.rowStatus.unavailable)).toHaveLength(1)
    expect(screen.getByText(messages.unavailableReason)).toBeVisible()
    expect(badges(messages.rowStatus.published)).toHaveLength(1)
    openMenu(admin === "fr" ? /Actions pour Bloquée/ : /Actions for Blocked/)
    expect(await screen.findByRole("menuitem", { name: messages.actions.unpublish })).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: messages.actions.publish })).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    fireEvent.change(screen.getByRole("combobox", { name: messages.filters.locale }), { target: { value: "all" } })
    expect(badges(messages.rowStatus.unavailable)).toHaveLength(2)
    expect(screen.getAllByText(messages.unavailableReason)).toHaveLength(2)
  })
  it("offers language actions by state, then whole-page Duplicate and Archive", async () => {
    rows.push(about())
    mount()
    // EN is Published.
    openMenu(/Actions for About us/)
    expect(
      await screen.findByRole("menuitem", { name: "Unpublish" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Publish" })).toBeNull()
    expect(screen.getByText("Whole page")).toBeInTheDocument()
    // Snapshot duplication creates an unpublished copy of saved content.
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeInTheDocument()
    expect(
      screen.getByRole("menuitem", { name: "Archive" })
    ).toBeInTheDocument()
  })

  it("Draft offers Publish, Not translated offers Translate and opens the editor in that language", async () => {
    rows.push(contact())
    mount()
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    openMenu(/Actions for Contact/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Translate" }))
    expect(push).toHaveBeenCalledWith("/admin/pages/contact?locale=fr")
  })

  it("unarchive names the Content row in the draft toast", async () => {
    rows.push({ ...about(), status: "archived", lifecycleState: "archived" })
    mount()
    openMenu(/Actions for About/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unarchive" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("“About us” restored as draft"))
  })

  it("the home page can't be archived: disabled with a tooltip", async () => {
    rows.push(home())
    mount()
    openMenu(/Actions for Welcome/)
    const archive = await screen.findByRole("menuitem", { name: "Archive" })
    expect(archive).toHaveAttribute("aria-disabled", "true")
    expect(archive).not.toHaveAttribute("data-disabled")
    expect(archive).toHaveAccessibleDescription(copy.actions.homeNoArchive)
    fireEvent.click(archive)
    fireEvent.keyDown(archive, { key: "Enter" })
    expect(mutations["cms/publication:archivePage"]).not.toHaveBeenCalled()
    fireEvent.pointerMove(archive.parentElement!, { pointerType: "mouse" })
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "The home page can’t be archived."
    )
  })

  it("keeps a legacy archived home Trash action disabled with its French reason", async () => {
    rows.push(
      page(
        HOME,
        [{ locale: "fr", state: "draft", title: "Accueil", path: "/" }],
        {
          status: "archived",
          lifecycleState: "archived",
        }
      )
    )
    mutations["cms/publication:softDeletePage"] = vi
      .fn()
      .mockRejectedValue(new ConvexError("PAGE_HOME_LIFECYCLE_REFUSED"))
    confirm.mockResolvedValue(true)
    mount({ admin: "fr" })
    openMenu(/Actions pour/)
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Mettre à la corbeille",
      })
    )
    const trash = screen.getByRole("menuitem", { name: "Mettre à la corbeille" })
    expect(trash).toHaveAttribute("aria-disabled", "true")
    expect(trash).toHaveAccessibleDescription("La page d'accueil ne peut pas être mise à la corbeille.")
    expect(confirm).not.toHaveBeenCalled()
    expect(mutations["cms/publication:softDeletePage"]).not.toHaveBeenCalled()
  })
})

describe("Pages list row Publish", () => {
  async function chooseFrenchPublish(opts?: Parameters<typeof mount>[0]) {
    rows.push(about())
    mount(opts)
    fireEvent.change(
      screen.getByRole("combobox", { name: copy.filters.locale }),
      {
        target: { value: "fr" },
      }
    )
    openMenu(/Actions for À propos/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Publish" }))
  }

  it("says when visitors will see a page whose language waits for its home page", async () => {
    mutations["cms/publication:publishLocale"] = vi.fn().mockResolvedValue({ snapshotId: "s", publicGeneration: 6, publishedAt: 1 })
    await chooseFrenchPublish({ config: { publicLocales: ["en"] } })
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Published. Visitors see it once the French home page is published.")
    )
  })

  it("re-queries the checklist, then publishes with the row's whole captured token tuple", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockResolvedValue({
        snapshotId: "s",
        publicGeneration: 6,
        publishedAt: 1,
      }))
    await chooseFrenchPublish()
    await waitFor(() => expect(publish).toHaveBeenCalledOnce())
    expect(convexQuery).toHaveBeenCalledWith(expect.anything(), {
      pageId: "about",
      locale: "fr",
    })
    expect(publish).toHaveBeenCalledWith({
      pageId: "about",
      locale: "fr",
      expectedDraftGeneration: 3,
      expectedSharedDraftGeneration: 13,
      expectedPublicGeneration: 5,
      expectedLifecycleGeneration: 11,
      expectedReleaseGeneration: 7,
    })
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Published (FR)")
    )
    expect(refresh).toHaveBeenCalled()
  })

  it("blockers stop the publish with a toast whose action opens the editor in the row's language", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi.fn())
    convexQuery.mockImplementation(async (reference: unknown) =>
      getFunctionName(reference as never) === "cms/pages:getPrePublishChecklist"
        ? {
            canPublish: false,
            blockers: [{ code: "missing_default_locale_title", params: { contentType: "page" } }],
            warnings: [],
          }
        : null
    )
    await chooseFrenchPublish()
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastError.mock.calls[0]![0]).toBe(
      'Can’t publish "À propos": Give it a name before publishing.'
    )
    expect(publish).not.toHaveBeenCalled()
    const action = toastError.mock.calls[0]![1].action
    expect(action.label).toBe("Go to field")
    action.onClick()
    expect(push).toHaveBeenCalledWith("/admin/pages/about?locale=fr&fix=first-blocker")
  })

  it("fails closed when the checklist cannot be read", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi.fn())
    convexQuery.mockImplementation(async (reference: unknown) => {
      if (
        getFunctionName(reference as never) ===
        "cms/pages:getPrePublishChecklist"
      ) {
        throw new Error("offline")
      }
      return null
    })
    await chooseFrenchPublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        en.editor.page.prePublish.loadFailed
      )
    )
    expect(publish).not.toHaveBeenCalled()
  })

  it("asks about warnings once and publishes only when confirmed", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockResolvedValue({
        snapshotId: "s",
        publicGeneration: 6,
        publishedAt: 1,
      }))
    convexQuery.mockImplementation(async (reference: unknown) =>
      getFunctionName(reference as never) === "cms/pages:getPrePublishChecklist"
        ? {
            canPublish: true,
            blockers: [],
            warnings: [{ code: "missing_seo_description", message: "No SEO description" }],
          }
        : null
    )
    confirm.mockResolvedValue(false)
    await chooseFrenchPublish()
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    expect(confirm.mock.calls[0]![0]).toMatchObject({
      confirmText: "Publish anyway",
    })
    expect(publish).not.toHaveBeenCalled()
  })

  it("a stale refusal gets the existing wording and is not retried", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockRejectedValue(new ConvexError("PAGE_LOCALE_DRAFT_STALE")))
    await chooseFrenchPublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        en.editor.pageSave.changedElsewhere
      )
    )
    expect(publish).toHaveBeenCalledOnce()
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it.each([
    ["PAGE_LOCALE_RELEASE_REPLACEMENT_REQUIRED", copy.toast.releaseReplacement],
    ["PUBLICATION_HOME_MUST_BE_ROOT", copy.toast.homeMustBeRoot],
  ])("maps %s to plain copy", async (code, message) => {
    mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockRejectedValue(new ConvexError(code))
    await chooseFrenchPublish()
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(message))
  })

  it("words a linked page that is not published in this language as the editor does", async () => {
    mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockRejectedValue(
        new ConvexError("PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE")
      )
    await chooseFrenchPublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        en.editor.pageSave.publication.targetLocaleUnavailable
      )
    )
  })

  it("an unknown failure is the plain generic message", async () => {
    mutations["cms/publication:publishLocale"] = vi
      .fn()
      .mockRejectedValue(new Error("boom"))
    await chooseFrenchPublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(copy.toast.publishFailed)
    )
  })

  describe("server refusal field parity", () => {
    installPublishRelationFixture()
    it.each(publishBlockerParityCases)("$locale $kind equals readiness through the Content list", blockProfile([]), async ({ locale, item, replacementWording }) => {
      mutations["cms/publication:publishLocale"] = vi.fn().mockRejectedValue(
        new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers: [{ code: item.code, params: item.params, field: item.field }] })
      )
      rows.push(page("about", [{ locale, state: "draft", title: locale === "fr" ? "À propos" : "About us", path: "/about" }]))
      mount({ admin: locale })
      render(
        <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
          <PublishReadinessReason item={item} />
        </NextIntlClientProvider>
      )
      const readiness = screen.getByTestId("readiness-reason").textContent
      expect(readiness).toContain(" › ")
      if (replacementWording) expect(readiness).toContain(replacementWording)
      const listCopy = (locale === "fr" ? fr : en).pages.list
      fireEvent.change(screen.getByRole("combobox", { name: listCopy.filters.locale }), { target: { value: locale } })
      openMenu(locale === "fr" ? /Actions pour/ : /Actions for About/)
      fireEvent.click(await screen.findByRole("menuitem", { name: locale === "fr" ? "Publier" : "Publish" }))
      await waitFor(() => expect(toastError).toHaveBeenCalledWith(readiness))
      expect(toastSuccess).not.toHaveBeenCalled()
    })

    it.each(publishTargetTitleCases)("$locale toast names the unpublished linked page by its title", async ({ locale, targetTitle, item }) => {
      mutations["cms/publication:publishLocale"] = vi.fn().mockRejectedValue(
        new ConvexError({ code: "PAGE_PUBLISH_BLOCKED", locale, blockers: [{ code: item.code, params: item.params }] })
      )
      rows.push(page("about", [{ locale, state: "draft", title: locale === "fr" ? "À propos" : "About us", path: "/about" }]))
      mount({ admin: locale })
      render(
        <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
          <PublishReadinessReason item={item} />
        </NextIntlClientProvider>
      )
      const readiness = screen.getByTestId("readiness-reason").textContent
      expect(readiness).toContain(targetTitle)
      const listCopy = (locale === "fr" ? fr : en).pages.list
      fireEvent.change(screen.getByRole("combobox", { name: listCopy.filters.locale }), { target: { value: locale } })
      openMenu(locale === "fr" ? /Actions pour/ : /Actions for About/)
      fireEvent.click(await screen.findByRole("menuitem", { name: locale === "fr" ? "Publier" : "Publish" }))
      await waitFor(() => expect(toastError).toHaveBeenCalledWith(readiness))
    })
  })

  it("shows the first checklist reason if the server refuses after readiness", async () => {
    mutations["cms/publication:publishLocale"] = vi.fn().mockRejectedValue(
      new ConvexError({
        code: "PAGE_PUBLISH_BLOCKED",
        locale: "fr",
        blockers: [
          { code: "missing_heading" },
          { code: "missing_required_field", params: { variant: "body" } },
        ],
      })
    )
    await chooseFrenchPublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Add a heading for FR before publishing.")
    )
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it("confirms alt text and H1 warnings and publishes", async () => {
    const publish = (mutations["cms/publication:publishLocale"] = vi.fn()
      .mockResolvedValue({ snapshotId: "s", publicGeneration: 6, publishedAt: 1 }))
    convexQuery.mockImplementation(async (reference: unknown) =>
      getFunctionName(reference as never) === "cms/pages:getPrePublishChecklist"
        ? {
            canPublish: true,
            blockers: [],
            warnings: [
              { code: "missing_image_alt_text", severity: "warning", params: { blockType: "section" }, locales: ["fr"] },
              { code: "h1_missing", severity: "warning", locales: ["fr"] },
            ],
          }
        : null
    )
    confirm.mockResolvedValue(true)
    await chooseFrenchPublish()
    await waitFor(() => expect(publish).toHaveBeenCalledOnce())
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      description: [
        "FR content block image is missing alt text.",
        en.editor.prePublish.items.h1Missing.replace("{locale}", "FR"),
      ].join("\n"),
    }))
  })

  it("is disabled while pending: a second choice does not publish twice", async () => {
    let release: (value: unknown) => void = () => {}
    const publish = (mutations["cms/publication:publishLocale"] = vi.fn(
      () => new Promise((resolve) => (release = resolve))
    ))
    await chooseFrenchPublish()
    await waitFor(() => expect(publish).toHaveBeenCalledOnce())
    openMenu(/Actions for À propos/)
    expect(
      await screen.findByRole("menuitem", { name: "Publish" })
    ).toHaveAttribute("aria-disabled", "true")
    await act(async () =>
      release({ snapshotId: "s", publicGeneration: 6, publishedAt: 1 })
    )
  })
})

describe("Pages list row Unpublish", () => {
  async function confirmUnpublish() {
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Unpublish",
      })
    )
  }

  it("asks first; Cancel sends nothing", async () => {
    const withdraw = (mutations["cms/publication:withdrawLocale"] = vi
      .fn()
      .mockResolvedValue(null))
    rows.push(about())
    mount()
    openMenu(/Actions for About us/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Unpublish the English version?")
    expect(dialog).toHaveTextContent(
      "No other version is published. The page goes offline."
    )
    // The plain question, not the red warning.
    expect(
      within(dialog).getByRole("button", { name: "Unpublish" })
    ).toHaveAttribute("data-variant", "default")
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(withdraw).not.toHaveBeenCalled()
  })

  it.each(["click", "Escape"] as const)("returns focus to the row's Actions button after Cancel by %s (WCAG 2.4.3)", async (close) => {
    rows.push(about())
    mount()
    const actions = screen.getByRole("button", { name: /Actions for About us/ })
    actions.focus()
    openMenu(/Actions for About us/)
    const item = await screen.findByRole("menuitem", { name: "Unpublish" })
    item.focus()
    fireEvent.click(item)
    const dialog = await screen.findByRole("alertdialog")
    if (close === "click") fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    else fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(actions))
  })

  it("asks in French", async () => {
    rows.push(about())
    mount({ admin: "fr" })
    fireEvent.change(
      screen.getByRole("combobox", { name: "Filtrer par langue" }),
      { target: { value: "en" } }
    )
    openMenu(/Actions pour About us/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Dépublier" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Dépublier la version anglaise ?")
    expect(dialog).toHaveTextContent(
      "Aucune autre version n’est publiée. La page n’est plus en ligne."
    )
  })

  const liveMenus = (slugs: string[]) =>
    convexQuery.mockImplementation(async (reference: unknown) =>
      getFunctionName(reference as never) === "cms/menuMembership:listPageLiveMenus"
        ? { slugs, truncated: false }
        : null
    )
  const bilingual = () =>
    page("about", [
      { locale: "en", state: "published", title: "About us", path: "/about" },
      { locale: "fr", state: "published", title: "À propos", path: "/a-propos" },
    ])

  it.each([
    { menus: ["primary"], body: "La version anglaise reste publiée. Son lien est masqué du menu français." },
    { menus: [], body: "La version anglaise reste publiée." },
  ])("names the French version, what stays published and the French menu ($menus.length menus)", async ({ menus, body }) => {
    liveMenus(menus)
    rows.push(bilingual())
    mount({ admin: "fr" })
    openMenu(/Actions pour À propos/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Dépublier" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading")).toHaveTextContent("Dépublier la version française ?")
    expect(dialog.querySelector('[data-slot="alert-dialog-description"]')).toHaveTextContent(new RegExp(`^${body}$`))
  })

  it("lists every other published version", async () => {
    rows.push(
      page("about", [
        { locale: "en", state: "published", title: "About us", path: "/about" },
        { locale: "fr", state: "published", title: "À propos", path: "/a-propos" },
        { locale: "es", state: "published", title: "Acerca", path: "/acerca" },
      ])
    )
    mount({ config: { enabledLocales: ["en", "fr", "es"] } })
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by locale" }), { target: { value: "fr" } })
    openMenu(/Actions for À propos/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Unpublish the French version?")
    expect(dialog).toHaveTextContent("The English and Spanish versions stay published.")
    expect(dialog).not.toHaveTextContent("menu")
  })

  it("a one-language site keeps today's question and reads nothing", async () => {
    liveMenus(["primary"])
    rows.push(about())
    mount({ config: { enabledLocales: ["en"] } })
    openMenu(/Actions for About us/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading")).toHaveTextContent("Unpublish this page?")
    expect(dialog).toHaveTextContent("This hides its link in your navigation menu.")
    expect(convexQuery.mock.calls.map(([reference]) => getFunctionName(reference as never))).not.toContain("cms/menuMembership:listPageLiveMenus")
  })

  it("withdraws one language with the row's snapshot and generations", async () => {
    const withdraw = (mutations["cms/publication:withdrawLocale"] = vi
      .fn()
      .mockResolvedValue(null))
    rows.push(about())
    mount()
    openMenu(/Actions for About us/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish" }))
    await confirmUnpublish()
    await waitFor(() => expect(withdraw).toHaveBeenCalledOnce())
    expect(withdraw).toHaveBeenCalledWith({
      pageId: "about",
      locale: "en",
      expectedSnapshotId: "snap-en",
      expectedPublicGeneration: 5,
      expectedLifecycleGeneration: 11,
    })
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Unpublished (EN)")
    )
  })

  it("maps PAGE_ANCESTRY_IN_USE to plain copy and writes nothing else", async () => {
    mutations["cms/publication:withdrawLocale"] = vi
      .fn()
      .mockRejectedValue(new ConvexError("PAGE_ANCESTRY_IN_USE"))
    rows.push(about())
    mount()
    openMenu(/Actions for About us/)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpublish" }))
    await confirmUnpublish()
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(copy.toast.ancestryInUse)
    )
  })

  it.each([
    ["en", "en", "published"],
    ["en", "fr", "published"],
    ["fr", "en", "published"],
    ["fr", "fr", "published"],
    ["en", "en", "draft"],
  ] as const)(
    "home Unpublish is described and inert in admin %s, content %s, other home %s",
    async (admin, locale, otherState) => {
      const messages = admin === "fr" ? fr : en
      const listCopy = messages.pages.list
      rows.push(
        page(HOME, [
          { locale: "en", state: "published", title: "Welcome", path: "/" },
          { locale: "fr", state: otherState, title: "Bienvenue", path: "/" },
        ], { pageType: "page" })
      )
      mount({ admin })
      fireEvent.change(
        screen.getByRole("combobox", { name: listCopy.filters.locale }),
        { target: { value: locale } }
      )
      expect(screen.getByRole("option", {
        name: admin === "en" ? "All content types" : "Tous les types de contenu",
      })).toBeTruthy()
      openMenu(listCopy.actionsFor.replace(
        "{title}", locale === "en" ? "Welcome" : "Bienvenue"
      ))
      const unpublish = await screen.findByRole("menuitem", {
        name: listCopy.actions.unpublish,
      })
      expect(unpublish).toHaveAttribute("aria-disabled", "true")
      expect(unpublish).not.toHaveAttribute("data-disabled")
      expect(unpublish).toHaveAccessibleDescription(
        admin === "en"
          ? "The home page can’t be unpublished."
          : "La page d’accueil ne peut pas être dépubliée."
      )
      fireEvent.click(unpublish)
      fireEvent.keyDown(unpublish, { key: "Enter" })
      expect(screen.queryByRole("alertdialog")).toBeNull()
      expect(mutations["cms/publication:withdrawLocale"]).not.toHaveBeenCalled()
      expect(screen.getByText(listCopy.wholePage)).toHaveClass("sr-only")
      fireEvent.pointerMove(unpublish.parentElement!, { pointerType: "mouse" })
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        listCopy.actions.homeNoUnpublish
      )
    }
  )

  it("keeps home Unpublish disabled in the All languages view", async () => {
    rows.push(home())
    mount()
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.locale }), {
      target: { value: "all" },
    })
    openMenu(/Actions for Bienvenue/)
    const unpublish = await screen.findByRole("menuitem", { name: "Unpublish" })
    expect(unpublish).toHaveAttribute("aria-disabled", "true")
    expect(unpublish).toHaveAccessibleDescription(
      "The home page can’t be unpublished."
    )
    fireEvent.click(unpublish)
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(mutations["cms/publication:withdrawLocale"]).not.toHaveBeenCalled()
  })
})

 describe("one-click page duplication", () => {
  it.each(["page"])("places Duplicate directly above Archive for an active %s", async (pageType) => {
    rows.push(page("copy-source", [{ locale: "en", state: "draft", title: "Source" }], { pageType }))
    mount()
    openMenu(/Actions for Source/)
    const menu = await screen.findByRole("menu")
    const items = within(menu).getAllByRole("menuitem")
    const index = items.findIndex((item) => item.textContent === "Duplicate")
    expect(index).toBeGreaterThanOrEqual(0)
    expect(items[index + 1]).toHaveTextContent("Archive")
  })

  it("hides Duplicate on archived rows", async () => {
    rows.push(page("archived", [{ locale: "en", state: "draft", title: "Archived source" }], { status: "archived", lifecycleState: "archived" }))
    mount()
    // The archived filter is the existing way to reach retained rows.
    fireEvent.change(screen.getByRole("combobox", { name: copy.filters.status }), { target: { value: "archived" } })
    openMenu(/Actions for Archived source/)
    const menu = await screen.findByRole("menu")
    expect(within(menu).queryByRole("menuitem", { name: "Duplicate" })).not.toBeInTheDocument()
  })

  it.each(["en", "fr"] as const)("opens the returned copy in its locale and toasts in %s", async (admin) => {
    rows.push(home())
    mount({ admin })
    openMenu(admin === "fr" ? /Actions.*Bienvenue/ : /Actions for Welcome/)
    const menu = await screen.findByRole("menu")
    mutations["cms/publication:duplicatePage"]!.mockResolvedValue({ pageId: "new-copy", locale: admin })
    fireEvent.click(within(menu).getByRole("menuitem", { name: admin === "fr" ? "Dupliquer" : "Duplicate" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/admin/pages/new-copy?locale=${admin}&panel=settings`))
    expect(mutations["cms/publication:duplicatePage"]).toHaveBeenCalledWith({ pageId: HOME, locale: admin })
    expect(toastSuccess).toHaveBeenCalledWith(admin === "fr" ? "Copie créée" : "Copy created")
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("keeps Duplicate locked after closing and reopening any language menu until it settles", async () => {
    rows.push(home())
    mount()
    let finish!: (result: { pageId: string; locale: string }) => void
    openMenu(/Actions for Welcome/)
    const duplicate = mutations["cms/publication:duplicatePage"]!
    duplicate.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }))
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    openMenu(/Actions for Welcome/)
    const item = await screen.findByRole("menuitem", { name: "Duplicate" })
    expect(item).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(item)
    expect(duplicate).toHaveBeenCalledTimes(1)
    await act(async () => finish({ pageId: "copy", locale: "en" }))
    expect(item).not.toHaveAttribute("aria-disabled", "true")
  })

  it("duplicates an untranslated French row using saved English and opens the server locale", async () => {
    rows.push(page("english-only", [
      { locale: "en", state: "draft", title: "English only" },
      { locale: "fr", state: "not_translated" },
    ]))
    mount({ admin: "fr" })
    openMenu(/Actions.*English only/)
    const duplicate = mutations["cms/publication:duplicatePage"]!
    duplicate.mockResolvedValue({ pageId: "english-copy", locale: "en" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Dupliquer" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/pages/english-copy?locale=en&panel=settings"))
    expect(duplicate).toHaveBeenCalledExactlyOnceWith({ pageId: "english-only", locale: "en" })
  })

  it("shows the caught-error refusal and does not navigate", async () => {
    rows.push(contact())
    mount()
    openMenu(/Actions for Contact/)
    const menu = await screen.findByRole("menu")
    mutations["cms/publication:duplicatePage"]!.mockRejectedValue(new ConvexError("PAGE_COPY_LIMIT"))
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Duplicate" }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(en.caughtErrors.pageCopyLimit))
    expect(push).not.toHaveBeenCalled()
  })
})


// A type without Duplicate is covered in convex/pageDuplicate.types.test.ts.
it.each([
  ["page", "trashed"],
] as const)("does not offer Duplicate for %s with lifecycle %s", async (pageType, lifecycleState) => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <SnapshotPageRows
        pages={[page("unavailable-copy", [{ locale: "en", state: "draft", title: "No copy" }], { pageType, lifecycleState }) as SnapshotListPage]}
        selected="en" archivedLocale="en" languages={["en"]} defaultLocale="en" homePageId={null}
        pending={new Set()}
        actions={{ duplicate: vi.fn(), publish: vi.fn(), unpublish: vi.fn(), translate: vi.fn(), archive: vi.fn(), unarchive: vi.fn(), trash: vi.fn() }}
      />
    </NextIntlClientProvider>
  )
  openMenu(/Actions for No copy/)
  const menu = await screen.findByRole("menu")
  expect(within(menu).queryByRole("menuitem", { name: "Duplicate" })).not.toBeInTheDocument()
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
