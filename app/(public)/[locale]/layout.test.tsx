import { cleanup, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  cacheReads: [] as Array<{ key: string[]; tags: string[] }>,
  fetchQuery: vi.fn(),
  fetchAuthQuery: vi.fn(),
  isPreview: false,
  siteScripts: (): React.ReactNode => null,
}))

vi.mock("next/headers", () => ({
  draftMode: async () => ({ isEnabled: mocks.isPreview }),
}))
vi.mock("convex/nextjs", () => ({ fetchQuery: mocks.fetchQuery }))
vi.mock("@/lib/auth/server", () => ({ fetchAuthQuery: mocks.fetchAuthQuery }))
vi.mock("@/components/providers", () => ({
  Providers: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("sonner", () => ({ Toaster: () => null }))
vi.mock("@/lib/fonts", () => ({ fontClassName: "font-test" }))
vi.mock("@/components/hydration-extension-attribute-cleanup", () => ({
  HydrationExtensionAttributeCleanup: () => null,
}))
vi.mock("next/cache", () => ({
  unstable_cache: (
    run: () => Promise<unknown>,
    key: string[],
    options: { tags: string[] }
  ) => {
    mocks.cacheReads.push({ key, tags: options.tags })
    return run
  },
}))
vi.mock("@/lib/site/chrome.generated", () => ({
  SiteHeader: ({
    menu: { cardsBySource },
    homeLinks,
  }: {
    menu: { cardsBySource: Record<string, unknown> }
    homeLinks: { url: string }[]
  }) => (
    <div data-testid="header-sources">
      <span data-testid="header-homes">
        {homeLinks.map(({ url }) => url).join(" ")}
      </span>
      {Object.keys(cardsBySource).join(",")}
      <span data-testid="header-cards">{JSON.stringify(cardsBySource)}</span>
    </div>
  ),
  SiteFooter: ({
    menu: { cardsBySource },
  }: {
    menu: { cardsBySource: Record<string, unknown> }
  }) => (
    <div data-testid="footer-sources">
      {Object.keys(cardsBySource).join(",")}
    </div>
  ),
}))

vi.mock("@/lib/site/scripts.generated", () => ({ siteScripts: { SiteScripts: () => mocks.siteScripts() } }))

import { loadPublicSiteShell } from "@/lib/blocks/public-site-shell.server"
import PublicLayout, { generateMetadata } from "./layout"
import NotFound from "./not-found"

const dynamicSection = {
  id: "recent",
  kind: "dynamicList" as const,
  heading: "Recent",
  source: { pageType: "page" as const, limit: 4 },
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.cacheReads.length = 0
  mocks.isPreview = false
  mocks.fetchAuthQuery.mockReset().mockImplementation(async (reference, args) => mocks.fetchQuery(reference, args))
  mocks.siteScripts = () => null
  mocks.fetchQuery.mockImplementation(async (reference, args) => {
    const name = getFunctionName(reference)
    if (name === "cms/settings:getSiteConfig") {
      return {
        defaultLocale: "en",
        enabledLocales: ["en", "fr"],
        publicLocales: ["en", "fr"],
        languageVersion: 7,
      }
    }
    if (name === "cms/menus:getWithResolvedLinks") {
      return args.slug === "primary"
        ? {
            slug: "primary",
            nav: [
              {
                id: "content",
                label: "Content",
                panel: {
                  columns: 1,
                  sections: [dynamicSection],
                  footer: { sections: [dynamicSection] },
                },
              },
            ],
          }
        : { slug: "footer", nav: [] }
    }
    if (name === "cms/pages:listRecentPublicRelationCards") {
      return [{ pageId: "latest-1", pageType: "page", title: "Latest", excerpt: "Published excerpt", href: "/fr/latest" }]
    }
    if (name === "cms/pages:getPublicHomeLocaleAlternates") {
      return [
        { locale: "en", url: "/", indexable: true },
        { locale: "fr", url: "/fr", indexable: true },
      ]
    }
    if (name === "cms/settings:getBrandingUrls") {
      return { logo: null, favicon: null, og: null }
    }
    if (name === "cms/settings:getPublicChrome") return { siteName: "Test" }
    throw new Error(`Unexpected query ${name}`)
  })
})

describe("public site icon metadata", () => {
  test("uses the saved favicon through the settings-tagged branding reader", async () => {
    const base = mocks.fetchQuery.getMockImplementation()!
    mocks.fetchQuery.mockImplementation(async (reference, args) =>
      getFunctionName(reference) === "cms/settings:getBrandingUrls"
        ? { logo: null, favicon: "https://files.example/icon.png", og: null }
        : base(reference, args)
    )

    expect(await generateMetadata()).toEqual({
      icons: { icon: "https://files.example/icon.png" },
    })
    expect(mocks.cacheReads).toContainEqual({
      key: ["cms-branding"],
      tags: ["cms:settings"],
    })
  })

  test("uses the default icon when no favicon is set", async () => {
    expect(await generateMetadata()).toEqual({
      icons: { icon: "/favicon.ico" },
    })
  })

  test("uses the default icon when the branding read fails", async () => {
    mocks.fetchQuery.mockRejectedValue(new Error("Branding unavailable"))
    await expect(generateMetadata()).resolves.toEqual({
      icons: { icon: "/favicon.ico" },
    })
  })
})

test("public layout propagates config failure before rendering a synthetic locale shell", async () => {
  const failure = new Error("Config unavailable")
  mocks.fetchQuery.mockRejectedValue(failure)
  await expect(
    PublicLayout({
      children: <div>Page</div>,
      params: Promise.resolve({ locale: "fr" }),
    })
  ).rejects.toBe(failure)
  expect(mocks.fetchQuery).toHaveBeenCalledOnce()
})

test("optional shell outages still render the page with graceful chrome defaults", async () => {
  const base = mocks.fetchQuery.getMockImplementation()!
  mocks.fetchQuery.mockImplementation(async (reference, args) => {
    if (getFunctionName(reference) === "cms/settings:getSiteConfig") {
      return base(reference, args)
    }
    throw new Error("Optional shell read unavailable")
  })
  render(
    await PublicLayout({
      children: <div>Page survives</div>,
      params: Promise.resolve({ locale: "fr" }),
    })
  )
  expect(screen.getByText("Page survives")).toBeInTheDocument()
})

// A race team puts its analytics tag in site/scripts.tsx.
test.each([["a public page", false], ["a draft preview", true]])("the scripts of the site on %s", async (_where, preview) => {
  mocks.isPreview = preview
  mocks.siteScripts = () => <i data-testid="analytics" />
  render(await PublicLayout({ children: <div>Page</div>, params: Promise.resolve({ locale: "fr" }) }))
  expect(screen.queryAllByTestId("analytics")).toHaveLength(preview ? 0 : 1)
})

test("a fault in the scripts of the site keeps the page and goes to the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.siteScripts = () => { throw new Error("The own script is broken") }
  render(await PublicLayout({ children: <div>Page survives</div>, params: Promise.resolve({ locale: "en" }) }))
  expect(screen.getByText("Page survives")).toBeInTheDocument()
  expect(log).toHaveBeenCalledWith("The scripts of the site do not run, because they have an error.", expect.any(Error))
  log.mockRestore()
})

test("hydrates each unique dynamic source through a locale-and-limit cache key", async () => {
  render(
    await PublicLayout({
      children: <div>Page</div>,
      params: Promise.resolve({ locale: "fr" }),
    })
  )

  expect(screen.getByTestId("header-sources")).toHaveTextContent("page:4")
  expect(screen.getByTestId("footer-sources")).toHaveTextContent("page:4")
  expect(screen.getByTestId("header-cards")).toHaveTextContent("Published excerpt")
  expect(screen.getByTestId("header-cards")).toHaveTextContent("/fr/latest")

  const recentReads = mocks.cacheReads.filter(
    ({ key }) => key[0] === "cms-recent"
  )
  expect(recentReads).toEqual([
    {
      key: ["cms-recent", "page", "4", "fr", "7"],
      tags: ["cms:pages"],
    },
  ])
  const menuReads = mocks.cacheReads.filter(({ key }) => key[0] === "cms-menu")
  expect(menuReads).toHaveLength(2)
  expect(menuReads.every(({ tags }) => tags.join() === "cms:menus")).toBe(true)
})

test("the pages of an update are built against the backend of the version before, where every language is public", async () => {
  const base = mocks.fetchQuery.getMockImplementation()!
  mocks.fetchQuery.mockImplementation(async (reference, args) =>
    getFunctionName(reference) === "cms/settings:getSiteConfig"
      ? { defaultLocale: "en", enabledLocales: ["en", "fr"], languageVersion: 7 }
      : base(reference, args))
  const html = await PublicLayout({ children: <div>Page</div>, params: Promise.resolve({ locale: "fr" }) })
  expect((html as React.ReactElement<{ lang: string }>).props.lang).toBe("fr")
  render(html)
  expect(screen.getByTestId("header-sources")).toHaveTextContent("page:4")
})

test.each([["a visitor", false], ["the preview of the owner", true]])("the menus for %s: with the login only in a preview, and then past the shared cache", async (_who, preview) => {
  mocks.isPreview = preview
  render(await PublicLayout({ children: <div>Page</div>, params: Promise.resolve({ locale: "fr" }) }))
  expect(screen.getByTestId("header-sources")).toHaveTextContent("page:4")
  expect(mocks.cacheReads.filter(({ key }) => key[0] === "cms-menu")).toHaveLength(preview ? 0 : 2)
  expect(mocks.fetchAuthQuery.mock.calls.map(([reference, args]) => [getFunctionName(reference), args.slug, args.locale])).toEqual(
    preview ? ["primary", "footer"].map((slug) => ["cms/menus:getWithResolvedLinks", slug, "fr"]) : [])
})

test("a preview whose menus cannot be read is shown without them, and a change of the languages is passed on", async () => {
  mocks.isPreview = true
  const config = { defaultLocale: "en", enabledLocales: ["en", "fr"], publicLocales: ["en"], languageVersion: 7 }
  mocks.fetchAuthQuery.mockRejectedValue(new Error("Convex is away"))
  expect((await loadPublicSiteShell("fr", config, true)).header.menu.items).toEqual([])
  mocks.fetchAuthQuery.mockRejectedValue(new ConvexError("SITE_LANGUAGE_VERSION_CHANGED"))
  await expect(loadPublicSiteShell("fr", config, true)).rejects.toMatchObject({ data: "SITE_LANGUAGE_VERSION_CHANGED" })
})

test("the header gets the published Homes from one cached read for every locale", async () => {
  render(
    await PublicLayout({
      children: <div>Page</div>,
      params: Promise.resolve({ locale: "fr" }),
    })
  )

  expect(screen.getByTestId("header-homes")).toHaveTextContent("/ /fr")
  expect(
    mocks.cacheReads.filter(({ key }) => key[0] === "cms-home-alternates")
  ).toEqual([{ key: ["cms-home-alternates", "7"], tags: ["cms:pages"] }])
})

test("a site with one language makes no Home read", async () => {
  const base = mocks.fetchQuery.getMockImplementation()!
  mocks.fetchQuery.mockImplementation(async (reference, args) =>
    getFunctionName(reference) === "cms/settings:getSiteConfig"
      ? { defaultLocale: "en", enabledLocales: ["en"], publicLocales: ["en"], languageVersion: 7 }
      : base(reference, args)
  )
  render(
    await PublicLayout({
      children: <div>Page</div>,
      params: Promise.resolve({ locale: "en" }),
    })
  )

  expect(
    mocks.fetchQuery.mock.calls.map(([reference]) => getFunctionName(reference))
  ).not.toContain("cms/pages:getPublicHomeLocaleAlternates")
})

// M05 P21: `<html lang>`, the not-found copy and its home link are always the
// one presentation language P: the request's language when it is enabled,
// otherwise the default chosen in Admin → Languages.
describe("M05 P21 404 presentation", () => {
  async function renderNotFound(
    requestedLocale: string,
    site: { defaultLocale: string; enabledLocales: string[]; publicLocales: string[] }
  ) {
    const base = mocks.fetchQuery.getMockImplementation()!
    mocks.fetchQuery.mockImplementation(async (reference, args) =>
      getFunctionName(reference) === "cms/settings:getSiteConfig"
        ? { ...site, languageVersion: 7 }
        : base(reference, args)
    )
    const element = (await PublicLayout({
      children: <NotFound />,
      params: Promise.resolve({ locale: requestedLocale }),
    })) as React.ReactElement<{ dir: string; lang: string }>
    render(element)
    const menuLocales = mocks.cacheReads
      .filter(({ key }) => key[0] === "cms-menu")
      .map(({ key }) => key[2])
    return { dir: element.props.dir, lang: element.props.lang, menuLocales }
  }

  function expectPresentation(heading: string, home: string, label: string) {
    expect(
      screen.getByRole("heading", { level: 1, name: heading })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: label })).toHaveAttribute(
      "href",
      home
    )
  }

  test("a disabled /fr path with default en is presented in English", async () => {
    const result = await renderNotFound("fr", {
      defaultLocale: "en",
      enabledLocales: ["en", "nl"],
      publicLocales: ["en", "nl"],
    })

    expect(result).toEqual({
      dir: "ltr",
      lang: "en",
      menuLocales: ["en", "en"],
    })
    expectPresentation("Page not found", "/", "Return home")
  })

  test("a language that waits for its home page is presented as one that is off; the preview of the owner shows it", async () => {
    const waiting = { defaultLocale: "en", enabledLocales: ["en", "fr"], publicLocales: ["en"] }
    expect((await renderNotFound("fr", waiting)).lang).toBe("en")
    expectPresentation("Page not found", "/", "Return home")
    cleanup()
    mocks.isPreview = true
    expect((await renderNotFound("fr", waiting)).lang).toBe("fr")
  })

  test("an enabled nl path is presented in Dutch with the /nl home", async () => {
    const result = await renderNotFound("nl", {
      defaultLocale: "en",
      enabledLocales: ["en", "nl"],
      publicLocales: ["en", "nl"],
    })

    expect(result.lang).toBe("nl")
    expect(result.dir).toBe("ltr")
    expectPresentation(
      "Pagina niet gevonden",
      "/nl",
      "Terug naar de startpagina"
    )
  })

  test("an enabled fr path is presented in French with the /fr home", async () => {
    const result = await renderNotFound("fr", {
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
      publicLocales: ["en", "fr"],
    })

    expect(result.lang).toBe("fr")
    expect(result.dir).toBe("ltr")
    expectPresentation("Page introuvable", "/fr", "Retour à l'accueil")
  })

  test("a French default is unprefixed, and a disabled en path falls back to it", async () => {
    const result = await renderNotFound("en", {
      defaultLocale: "fr",
      enabledLocales: ["fr", "nl"],
      publicLocales: ["fr", "nl"],
    })

    expect(result.lang).toBe("fr")
    expect(result.dir).toBe("ltr")
    expectPresentation("Page introuvable", "/", "Retour à l'accueil")
  })
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
