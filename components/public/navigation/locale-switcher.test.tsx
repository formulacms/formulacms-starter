import { Slot } from "@radix-ui/react-slot"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "@/convex/_generated/api"

const mocks = vi.hoisted(() => ({
  alternates: undefined as
    Array<{ locale: string; url: string; indexable: boolean }> | undefined,
  failing: null as string | null,
  onOpenChange: null as ((open: boolean) => void) | null,
  homeAlternates: undefined as
    Array<{ locale: string; url: string; indexable: boolean }> | undefined,
  pageId: undefined as string | null | undefined,
  pathname: "/contact",
  search: "ref=nav",
  suspended: null as Promise<never> | null,
  useQuery: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => {
    if (mocks.suspended) throw mocks.suspended
    return new URLSearchParams(mocks.search)
  },
}))

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    prefetch,
    hrefLang,
    onClick,
  }: {
    children: ReactNode
    href: string
    prefetch?: boolean
    hrefLang?: string
    onClick?: () => void
  }) => (
    <a
      href={href}
      data-prefetch={String(prefetch)}
      hrefLang={hrefLang}
      onClick={(event) => {
        event.preventDefault()
        onClick?.()
      }}
    >
      {children}
    </a>
  ),
}))

vi.mock("convex/react", async () =>
  (await import("@/test-utils/convex-query-experimental")).withQueryExperimental(
    { useQuery: mocks.useQuery }
  )
)

vi.mock("@/lib/site/templates/ui/dropdown-menu", () => ({
  DropdownMenu: ({
    children,
    onOpenChange,
  }: {
    children: ReactNode
    onOpenChange?: (open: boolean) => void
  }) => {
    mocks.onOpenChange = onOpenChange ?? null
    return <div>{children}</div>
  },
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  // Like the real item: with `asChild` its only child is the menu item.
  DropdownMenuItem: ({
    asChild,
    children,
    disabled,
  }: {
    asChild?: boolean
    children: ReactNode
    disabled?: boolean
  }) => {
    const Item = asChild ? Slot : "div"
    return (
      <Item role="menuitem" aria-disabled={disabled || undefined}>
        {children}
      </Item>
    )
  },
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}))

import { LocaleSwitcher } from "@/lib/site/templates/header/language-switcher"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"

function switcher(
  enabledLocales = ["en", "es"],
  currentLocale = "en",
  defaultLocale = "en"
) {
  return (
    <LocaleSwitcher
      currentLocale={currentLocale}
      defaultLocale={defaultLocale}
      enabledLocales={enabledLocales}
      languageVersion={7}
      homeLinks={[]}
    />
  )
}

function renderSwitcher(...args: Parameters<typeof switcher>) {
  return render(switcher(...args))
}

function openSwitcher() {
  act(() => mocks.onOpenChange?.(true))
}

describe("LocaleSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.alternates = undefined
    mocks.failing = null
    mocks.homeAlternates = undefined
    mocks.onOpenChange = null
    mocks.pageId = undefined
    mocks.pathname = "/contact"
    mocks.search = "ref=nav"
    mocks.useQuery.mockImplementation((reference, args) => {
      if (args === "skip") return undefined
      const name = getFunctionName(reference)
      if (name === mocks.failing) {
        throw new Error("SITE_LANGUAGE_VERSION_CHANGED")
      }
      if (name === "cms/pages:resolveLocalizedPathQuery") {
        return mocks.pageId
      }
      if (name === "cms/pages:getPublicLocaleAlternates") {
        return mocks.alternates
      }
      if (name === "cms/pages:getPublicHomeLocaleAlternates") {
        return mocks.homeAlternates
      }
      throw new Error(`Unexpected query: ${name}`)
    })
  })

  test("creates no Convex subscription for a single-locale site", () => {
    renderSwitcher(["fr"], "fr", "fr")

    expect(mocks.useQuery).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("button", { name: /change language/i })
    ).toBeNull()
  })

  test("creates no route subscription before a multi-locale switcher opens", () => {
    renderSwitcher()

    expect(mocks.useQuery).toHaveBeenCalledWith(
      api.cms.pages.resolveLocalizedPathQuery,
      "skip"
    )
    expect(mocks.useQuery).toHaveBeenCalledWith(
      api.cms.pages.getPublicLocaleAlternates,
      "skip"
    )
  })

  test("starts route resolution on first open and keeps it latched", () => {
    renderSwitcher()

    openSwitcher()
    act(() => mocks.onOpenChange?.(false))
    openSwitcher()

    const activeRouteArgs = mocks.useQuery.mock.calls
      .filter(
        ([reference, args]) =>
          getFunctionName(reference) ===
            "cms/pages:resolveLocalizedPathQuery" && args !== "skip"
      )
      .map(([, args]) => args)
    expect(activeRouteArgs).toEqual([
      { path: "/contact", locale: "en", languageVersion: 7 },
    ])
  })

  // M05 P20: navigation versus SEO, and the switcher before availability
  // resolves.
  test("renders options non-interactive while the page is being resolved", () => {
    renderSwitcher()
    openSwitcher()

    expect(screen.getByRole("status")).toHaveTextContent("Checking…")
    expect(screen.queryAllByRole("link")).toEqual([])
    expect(screen.getByText(/^ES/).closest("span")).toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  test("never links a guessed URL while the alternates are loading", () => {
    mocks.pageId = "page-id"
    renderSwitcher()
    openSwitcher()

    expect(screen.getByRole("status")).toHaveTextContent("Checking…")
    expect(screen.queryAllByRole("link")).toEqual([])
  })

  test("checks published Homes on a non-Page route and disables an unpublished locale", () => {
    mocks.pageId = null
    const view = renderSwitcher(["de", "en", "es"], "de", "de")
    openSwitcher()

    expect(mocks.useQuery).toHaveBeenCalledWith(
      api.cms.pages.getPublicHomeLocaleAlternates,
      { languageVersion: 7 }
    )
    expect(screen.getByRole("status")).toHaveTextContent("Checking…")
    expect(screen.queryAllByRole("link")).toEqual([])

    mocks.homeAlternates = [
      { locale: "de", url: "/", indexable: true },
      { locale: "en", url: "/en", indexable: false },
    ]
    // The subscription settles after the Home reader checks publication.
    view.unmount()
    renderSwitcher(["de", "en", "es"], "de", "de")
    openSwitcher()

    expect(screen.getByRole("link", { name: "DE" })).toHaveAttribute(
      "href",
      "/?ref=nav"
    )
    expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
      "href",
      "/en?ref=nav"
    )
    expect(screen.queryByRole("link", { name: "ES" })).toBeNull()
  })

  test("links each resolved navigation alternate", () => {
    mocks.pageId = "page-id"
    mocks.alternates = [
      { locale: "en", url: "/contact", indexable: true },
      { locale: "es", url: "/es/contacto", indexable: true },
    ]
    renderSwitcher()
    openSwitcher()

    expect(screen.getByRole("link", { name: "ES" })).toHaveAttribute(
      "href",
      "/es/contacto?ref=nav"
    )
  })

  test("keeps a noIndex language switchable", () => {
    mocks.pageId = "page-id"
    mocks.alternates = [
      { locale: "en", url: "/contact", indexable: true },
      { locale: "fr", url: "/fr/contact", indexable: false },
      { locale: "es", url: "/es/contacto", indexable: true },
    ]
    renderSwitcher(["en", "fr", "es"])
    openSwitcher()

    expect(screen.getByRole("link", { name: "FR" })).toHaveAttribute(
      "href",
      "/fr/contact?ref=nav"
    )
  })

  test("disables a language without a version of this page, with no fallback link", () => {
    mocks.pageId = "page-id"
    mocks.alternates = [{ locale: "en", url: "/contact", indexable: true }]
    renderSwitcher(["en", "fr", "es"])
    openSwitcher()

    expect(screen.queryByRole("link", { name: /ES/ })).toBeNull()
    expect(screen.queryByRole("link", { name: /FR/ })).toBeNull()
    expect(screen.getByText(/^ES/).closest("span")).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getAllByText(", Not available")).toHaveLength(2)
    // The item is a flex row: a wrapper inside it put the tick above the text.
    expect(
      [...screen.getAllByRole("menuitem")[1].childNodes].map((n) => n.nodeName)
    ).toEqual(["svg", "#text", "SPAN"])
  })

  // Walk D of release 0.5.4: the owner changed the languages while visitors had
  // a page open. The page still holds the old languages and version.
  describe("B422: the owner turns French off while a visitor's page is open", () => {
    function expectEveryChoiceUnavailable() {
      expect(
        screen.getByRole("button", { name: "Changer de langue, FR" })
      ).toBeInTheDocument()
      expect(screen.queryByRole("status")).toBeNull()
      expect(screen.queryAllByRole("link")).toEqual([])
      expect(screen.getAllByText(", Non disponible")).toHaveLength(2)
    }

    test("B422: on the French page, the menu opened after the change shows every choice unavailable", () => {
      mocks.pathname = "/fr/contact"
      mocks.failing = "cms/pages:resolveLocalizedPathQuery"
      renderSwitcher(["en", "fr"], "fr", "en")
      openSwitcher()

      expectEveryChoiceUnavailable()
    })

    test.each([
      ["page", "page-id", "cms/pages:getPublicLocaleAlternates"],
      ["Home", null, "cms/pages:getPublicHomeLocaleAlternates"],
    ])(
      "B422: a menu opened before the change replaces its %s links with unavailable choices",
      (_kind, pageId, failing) => {
        mocks.pathname = "/fr/contact"
        mocks.pageId = pageId
        mocks.alternates = mocks.homeAlternates = [
          { locale: "en", url: "/contact", indexable: true },
          { locale: "fr", url: "/fr/contact", indexable: true },
        ]
        const view = renderSwitcher(["en", "fr"], "fr", "en")
        openSwitcher()
        expect(screen.getAllByRole("link")).toHaveLength(2)

        mocks.failing = failing
        view.rerender(switcher(["en", "fr"], "fr", "en"))

        expectEveryChoiceUnavailable()
      }
    )
  })

  describe("link semantics (U4)", () => {
    function resolved() {
      mocks.pageId = "page-id"
      mocks.alternates = [
        { locale: "en", url: "/about", indexable: true },
        { locale: "fr", url: "/fr/a-propos", indexable: true },
      ]
    }

    test("the default language links directly to its unprefixed URL, others to their own", () => {
      resolved()
      mocks.pathname = "/fr/a-propos"
      mocks.search = ""
      renderSwitcher(["en", "fr"], "fr", "en")
      openSwitcher()

      expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
        "href",
        "/about"
      )
      expect(screen.getByRole("link", { name: "FR" })).toHaveAttribute(
        "href",
        "/fr/a-propos"
      )
    })

    test("the default Home links directly to /", () => {
      mocks.pageId = null
      mocks.homeAlternates = [
        { locale: "en", url: "/", indexable: true },
        { locale: "fr", url: "/fr", indexable: true },
      ]
      mocks.search = ""
      renderSwitcher(["en", "fr"], "fr", "en")
      openSwitcher()

      expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
        "href",
        "/"
      )
      expect(screen.getByRole("link", { name: "FR" })).toHaveAttribute(
        "href",
        "/fr"
      )
    })

    test("links are not prefetched and carry hreflang", () => {
      resolved()
      renderSwitcher(["en", "fr"])
      openSwitcher()

      const fr = screen.getByRole("link", { name: "FR" })
      expect(fr).toHaveAttribute("data-prefetch", "false")
      expect(fr).toHaveAttribute("hrefLang", "fr")
      expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
        "hrefLang",
        "en"
      )
    })

    test("clicking any language writes no cookie", () => {
      resolved()
      renderSwitcher(["en", "fr"], "en", "en")
      openSwitcher()
      const cookieWrite = vi.spyOn(document, "cookie", "set")

      fireEvent.click(screen.getByRole("link", { name: "FR" }))
      fireEvent.click(screen.getByRole("link", { name: "EN" }))

      expect(cookieWrite).not.toHaveBeenCalled()
      expect(document.cookie).not.toContain("NEXT_LOCALE")
      cookieWrite.mockRestore()
    })
  })

  test("speaks the current page's language", () => {
    mocks.pageId = "page-id"
    renderSwitcher(["en", "fr"], "fr", "en")
    openSwitcher()

    expect(
      screen.getByRole("button", { name: "Changer de langue, FR" })
    ).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Vérification…")
  })
})

test("frame canonical path drives locale resolution without leaking admin session query", () => {
  mocks.useQuery.mockClear()
  mocks.pathname = "/admin/pages/page/live-frame/fr"
  mocks.search = "session=private-frame"
  mocks.pageId = "page"
  mocks.alternates = [
    { locale: "en", url: "/contact", indexable: true },
    { locale: "fr", url: "/fr/contact", indexable: true },
  ]
  render(
    <PresentationLocaleProvider
      value={{ locale: "fr", defaultLocale: "en", publicPath: "/fr/contact" }}
    >
      <LocaleSwitcher
        currentLocale="fr"
        defaultLocale="en"
        enabledLocales={["en", "fr"]}
        languageVersion={7}
        homeLinks={[]}
      />
    </PresentationLocaleProvider>
  )
  act(() => mocks.onOpenChange?.(true))
  expect(mocks.useQuery).toHaveBeenCalledWith(
    api.cms.pages.resolveLocalizedPathQuery,
    { path: "/contact", locale: "fr", languageVersion: 7 }
  )
  expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
    "href",
    "/contact"
  )
})

test("frame draft-only path never queries its admin route as a public Page", () => {
  mocks.useQuery.mockClear()
  mocks.pathname = "/admin/pages/page/live-frame/fr"
  render(
    <PresentationLocaleProvider
      value={{ locale: "fr", defaultLocale: "en", publicPath: null }}
    >
      <LocaleSwitcher
        currentLocale="fr"
        defaultLocale="en"
        enabledLocales={["en", "fr"]}
        languageVersion={7}
        homeLinks={[]}
      />
    </PresentationLocaleProvider>
  )
  act(() => mocks.onOpenChange?.(true))
  expect(
    mocks.useQuery.mock.calls
      .filter(
        ([reference]) =>
          getFunctionName(reference) ===
          getFunctionName(api.cms.pages.resolveLocalizedPathQuery)
      )
      .every(([, args]) => args === "skip")
  ).toBe(true)
  // No read runs, so the menu must not wait for one.
  expect(screen.queryByRole("status")).not.toBeInTheDocument()
  expect(screen.getAllByText(", Non disponible")).toHaveLength(2)
})

// The server HTML is all that a visitor without JavaScript gets. Next.js
// suspends useSearchParams() there, so the menu itself is never in it.
describe("B223: the server HTML of the switcher", () => {
  const homeLinks = [
    { locale: "en", url: "/", indexable: true },
    { locale: "fr", url: "/fr", indexable: true },
    { locale: "de", url: "/de", indexable: true },
    { locale: "it", url: "/it", indexable: true },
  ]

  function serverDocument(enabledLocales: string[]) {
    mocks.suspended = new Promise<never>(() => {})
    try {
      const html = renderToString(
        <LocaleSwitcher
          currentLocale="en"
          defaultLocale="en"
          enabledLocales={enabledLocales}
          languageVersion={7}
          homeLinks={homeLinks}
        />
      )
      return new DOMParser().parseFromString(html, "text/html")
    } finally {
      mocks.suspended = null
    }
  }

  test("B223: a visitor without JavaScript gets a link to each other published Home", () => {
    // Spanish is on, but its Home is not published.
    const links = [
      ...serverDocument(["en", "fr", "de", "es"]).querySelectorAll("a"),
    ]

    expect(
      links.map((link) => [
        link.textContent,
        link.getAttribute("href"),
        link.getAttribute("hreflang"),
        link.getAttribute("lang"),
      ])
    ).toEqual([
      ["FR", "/fr", "fr", "fr"],
      ["DE", "/de", "de", "de"],
    ])
    for (const link of links) {
      expect(link.closest("noscript")).not.toBeNull()
      expect(link.closest("[aria-hidden]")).toBeNull()
    }
  })

  // At 320 px three links beside an image logo do not fit on one line.
  test("B223: on a site with four languages the links wrap", () => {
    const links = [
      ...serverDocument(["en", "fr", "de", "it"]).querySelectorAll("a"),
    ]
    const group = links[0].parentElement

    expect(links.map((link) => link.textContent)).toEqual(["FR", "DE", "IT"])
    expect(links.every((link) => link.parentElement === group)).toBe(true)
    expect(group?.className.split(" ")).toEqual(
      expect.arrayContaining(["flex", "flex-wrap"])
    )
  })

  test("B223: without JavaScript the label and the menu button are hidden", () => {
    const label = serverDocument(["en", "fr"]).querySelector("[aria-hidden]")
    renderSwitcher(["en", "fr"])
    const button = screen.getByRole("button", { name: /change language/i })

    expect(
      [label, button].map((el) => el?.classList.contains("noscript:hidden"))
    ).toEqual([true, true])
  })

  test("B223: a site with one language gets no switcher and no link", () => {
    expect(serverDocument(["en"]).body.innerHTML).toBe("")
  })
})
