import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "@/convex/lib/pilotEnvelope"
import { LinkPagePicker } from "./link-page-picker"

type PageRow = {
  _id: Id<"pages">
  slug: string
  localizedSlugs?: Record<string, string>
  path?: string
  localizedTitles: Record<string, string>
  status: "draft" | "published" | "archived"
  pageType: "page"
}

type Selection =
  | { status: "available"; page: PageRow }
  | { status: "missing" }
  | { status: "unavailable" }

const mocks = vi.hoisted(() => ({
  pages: undefined as PageRow[] | undefined,
  selection: undefined as Selection | undefined,
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({ useQuery: mocks.useQuery }))

const liveId = "page_live" as Id<"pages">
const archivedId = "page_archived" as Id<"pages">

beforeEach(() => {
  mocks.pages = [
    {
      _id: liveId,
      slug: "services",
      localizedSlugs: { fr: "services-fr" },
      localizedTitles: { en: "Services", fr: "Services français" },
      status: "published",
      pageType: "page",
    },
    {
      _id: archivedId,
      slug: "old-services",
      localizedTitles: { en: "Old services", fr: "Anciens services" },
      status: "archived",
      pageType: "page",
    },
  ]
  mocks.selection = undefined
  mocks.useQuery.mockReset().mockImplementation((reference, args) => {
    if (args === "skip") return undefined
    const name = getFunctionName(reference)
    if (name === "cms/pages:listLinkablePages") return mocks.pages
    if (name === "cms/pages:getLinkablePageSelection") return mocks.selection
    return undefined
  })
})

describe("LinkPagePicker", () => {
  it("renders and searches the server public path instead of the leaf slug", () => {
    mocks.pages![0].path = "/equipe/services-fr"
    render(<LinkPagePicker value={undefined} onChange={() => {}} locale="fr" />)
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByText("/equipe/services-fr")).toBeVisible()
    expect(screen.queryByText("/services-fr")).toBeNull()
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "/equipe/" } })
    expect(screen.getByText("/equipe/services-fr")).toBeVisible()
  })

  it("shows every page of a site with 120 pages, also the last title", () => {
    mocks.pages = Array.from({ length: 120 }, (_, index) => ({
      _id: `page_${index}` as Id<"pages">,
      slug: `event-${index}`,
      localizedTitles: { en: `Event ${String(index + 1).padStart(3, "0")}` },
      status: "published",
      pageType: "page",
    }))
    render(<LinkPagePicker value={undefined} onChange={() => {}} locale="en" />)
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByText("Event 001")).toBeInTheDocument()
    expect(screen.getByText("Event 120")).toBeInTheDocument()
  })

  it("searches localized titles and slugs, then emits the selected page id", () => {
    const onChange = vi.fn()
    render(<LinkPagePicker value={undefined} onChange={onChange} locale="fr" />)

    // Block link fields list drafts too; their publish check refuses them.
    expect(mocks.useQuery).toHaveBeenCalledWith(expect.anything(), {
      locale: "fr",
      includeDrafts: true,
      limit: BOUNDED_PILOT_MAX_PAGE_COUNT,
    })
    fireEvent.click(screen.getByRole("button", { name: /select a page/i }))
    fireEvent.change(screen.getByRole("combobox", { name: /search pages/i }), {
      target: { value: "services-fr" },
    })
    fireEvent.click(screen.getByRole("option", { name: /services français/i }))

    expect(onChange).toHaveBeenCalledWith(liveId)
  })

  describe("the keys of the search field", () => {
    const pageOf = (title: string) => ({
      _id: `page_${title}` as Id<"pages">,
      slug: title,
      localizedTitles: { en: title },
      status: "published" as const,
      pageType: "page" as const,
    })
    /** Opens the list, types `text` and presses `keys`; none of these keys may act on the form around it. */
    function press(text: string, keys: string[], value?: Id<"pages">) {
      const onChange = vi.fn()
      render(<LinkPagePicker value={value} onChange={onChange} locale="en" />)
      fireEvent.click(screen.getByRole("button"))
      const search = screen.getByLabelText(/search pages/i)
      if (text) fireEvent.change(search, { target: { value: text } })
      for (const key of keys) {
        const reachesForm = fireEvent.keyDown(search, { key })
        if (key === "Enter") expect(reachesForm).toBe(false)
      }
      return { onChange, search }
    }

    beforeEach(() => {
      mocks.pages = ["Bakery", "Bakery hours", "Contact"].map(pageOf)
    })

    it("part of a title and Enter choose the first result and close the list", () => {
      const { onChange } = press("bak", ["Enter"])
      expect(onChange).toHaveBeenCalledExactlyOnceWith("page_Bakery")
      expect(screen.queryByLabelText(/search pages/i)).toBeNull()
    })

    const markOf = (search: HTMLElement) =>
      document.getElementById(search.getAttribute("aria-activedescendant")!)

    it("the arrows move the mark, and Enter chooses the marked page", () => {
      const { onChange, search } = press("bak", ["ArrowDown", "ArrowDown", "ArrowUp"])
      expect(markOf(search)).toHaveTextContent("Bakery hours")
      fireEvent.keyDown(search, { key: "Enter" })
      expect(onChange).toHaveBeenCalledExactlyOnceWith("page_Bakery hours")
    })

    it("Enter in a list that was only opened keeps the chosen page", () => {
      const { onChange } = press("", ["Enter"], "page_Contact" as Id<"pages">)
      expect(onChange).toHaveBeenCalledExactlyOnceWith("page_Contact")
    })

    it("keeps the mark in view: at the chosen page on opening, at the first result after a search is cleared", () => {
      mocks.pages = Array.from({ length: 20 }, (_, index) => pageOf(`Event ${index + 10}`))
      // jsdom has no layout: rows of 48 in a list of 300.
      onTestFinished(() => { vi.restoreAllMocks() })
      vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
        return [...this.parentElement!.children].indexOf(this) * 48
      })
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(48)
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(300)
      const { onChange, search } = press("", [], "page_Event 27" as Id<"pages">)
      const list = screen.getByRole("listbox")
      expect(markOf(search)).toHaveTextContent("Event 27")
      expect(list.scrollTop).toBe(18 * 48 - 300)

      fireEvent.change(search, { target: { value: "2" } })
      fireEvent.change(search, { target: { value: "" } })
      expect(markOf(search)).toHaveTextContent("Event 10")
      expect(list.scrollTop).toBe(0)

      list.scrollTop = 500 // the mouse wheel
      fireEvent.keyDown(search, { key: "Enter" })
      expect(onChange).not.toHaveBeenCalled()
      expect(list.scrollTop).toBe(0)
      fireEvent.keyDown(search, { key: "Enter" })
      expect(onChange).toHaveBeenCalledExactlyOnceWith("page_Event 10")
    })

    it("Escape closes the list and chooses nothing", () => {
      const { onChange } = press("bak", ["Escape"])
      expect(screen.queryByLabelText(/search pages/i)).toBeNull()
      expect(onChange).not.toHaveBeenCalled()
    })

    it("Enter chooses nothing without a result, while the pages load, or while an input method composes", () => {
      expect(press("zzz", ["Enter"]).onChange).not.toHaveBeenCalled()
      cleanup()
      const { onChange, search } = press("bak", [])
      fireEvent.keyDown(search, { key: "Enter", isComposing: true })
      fireEvent.keyDown(search, { key: "Enter", keyCode: 229 })
      expect(onChange).not.toHaveBeenCalled()
      cleanup()
      mocks.pages = undefined
      expect(press("bak", ["Enter"]).onChange).not.toHaveBeenCalled()
    })
  })

  it.each([
    { adminLocale: "en", page: "Page" },
    { adminLocale: "fr", page: "Page" },
  ] as const)(
    "labels each row with its content type ($adminLocale admin)",
    ({ adminLocale, page }) => {
      mocks.pages = [
        mocks.pages![0],
        {
          _id: "page_landing" as Id<"pages">,
          slug: "offer",
          localizedTitles: { en: "Offer" },
          status: "published",
          pageType: "page",
        },
      ]
      render(
        <LinkPagePicker value={undefined} onChange={() => {}} locale="en" />,
        { locale: adminLocale }
      )
      fireEvent.click(screen.getByRole("button", { expanded: false }))

      const servicesRow = screen.getByRole("option", { name: /^services/i })
      expect(within(servicesRow).getByText(page)).toBeInTheDocument()
      expect(within(servicesRow).getByText("/services")).toBeInTheDocument()
      const offerRow = screen.getByRole("option", { name: /^offer/i })
      expect(within(offerRow).getByText(page)).toBeInTheDocument()
    }
  )

  it("requests only pages published in the locale when publishedOnly is set", () => {
    render(
      <LinkPagePicker
        value={undefined}
        onChange={() => {}}
        locale="fr"
        publishedOnly
      />
    )

    expect(mocks.useQuery).toHaveBeenCalledWith(expect.anything(), {
      locale: "fr",
      includeDrafts: false,
      limit: BOUNDED_PILOT_MAX_PAGE_COUNT,
    })
  })

  it("keeps an archived selection visible and diagnoses it", () => {
    mocks.pages = [mocks.pages![0]]
    mocks.selection = {
      status: "available",
      page: {
        _id: archivedId,
        slug: "old-services",
        localizedTitles: { en: "Old services", fr: "Anciens services" },
        status: "archived",
        pageType: "page",
      },
    }
    render(
      <LinkPagePicker value={archivedId} onChange={() => {}} locale="fr" />
    )

    expect(
      screen.getByRole("button", { name: /anciens services/i })
    ).toHaveTextContent("archived")
    expect(screen.getByText(/link will not appear on the site/i)).toBeTruthy()
  })

  it("preserves a missing id and labels the dangling selection", () => {
    mocks.selection = { status: "missing" }
    render(
      <LinkPagePicker
        value={"page_missing" as Id<"pages">}
        onChange={() => {}}
        locale="en"
      />
    )

    const trigger = screen.getByRole("button", { name: /missing page/i })
    expect(trigger).toHaveTextContent("deleted")
    expect(screen.getByText(/linked page no longer exists/i)).toBeTruthy()
  })

  it("does not call an inaccessible selected page deleted", () => {
    mocks.selection = { status: "unavailable" }
    render(
      <LinkPagePicker value={archivedId} onChange={() => {}} locale="en" />
    )

    expect(
      screen.getByRole("button", { name: /page unavailable/i })
    ).toHaveTextContent("unavailable")
    expect(screen.queryByText(/linked page no longer exists/i)).toBeNull()
  })
})
