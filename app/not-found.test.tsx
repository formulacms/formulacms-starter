import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, test, vi } from "vitest"
import { PresentationLocaleProvider } from "@/components/public/presentation-locale"
import RootNotFound from "./not-found"
import NotFound from "./(public)/[locale]/not-found"
import ErrorPage from "./(public)/[locale]/error"

// Real case: a site owner sets the light and dark modes of the site. With "both"
// the root page follows the device of the visitor, and jsdom has no matchMedia.
const site = vi.hoisted(() => ({ modes: "light" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return site.modes } }))

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderedTitle(element: ReactNode) {
  const markup = renderToStaticMarkup(element)
  return new DOMParser().parseFromString(markup, "text/html").title
}

describe("public error document titles", () => {
  test.each(["light", "dark", "both"])("the root not-found page of a site that shows %s has an English title", (modes) => {
    site.modes = modes
    vi.stubGlobal("matchMedia", () => ({
      matches: false, addListener: vi.fn(), removeListener: vi.fn(),
    }))
    expect(renderedTitle(<RootNotFound />)).toBe("Page not found")
  })

  test.each([
    ["en", "Page not found"],
    ["fr", "Page introuvable"],
  ])("the localized not-found page has a %s title", (locale, title) => {
    expect(renderedTitle(
      <PresentationLocaleProvider value={{ locale, defaultLocale: "en" }}>
        <NotFound />
      </PresentationLocaleProvider>
    )).toBe(title)
  })

  test.each(["en", "fr"])("the localized error page has a %s title", (locale) => {
    const element = (
      <PresentationLocaleProvider value={{ locale, defaultLocale: "en" }}>
        <ErrorPage error={new Error("Test error")} reset={() => {}} />
      </PresentationLocaleProvider>
    )
    const markup = renderToStaticMarkup(element)
    const document = new DOMParser().parseFromString(markup, "text/html")
    expect(document.title).toBe(document.querySelector("h1")?.textContent)
    expect(document.title).not.toBe("")
  })
})
