import { createElement as h, type ReactElement, type ReactNode } from "react"
import { renderToString } from "react-dom/server"
// @ts-expect-error jsdom has no types here; this test uses only the calls below.
import { JSDOM } from "jsdom"
import { ServerInsertedHTMLContext } from "next/navigation"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import { FromCodePreviewFrame } from "@/components/admin/blocks/from-code-preview-frame"
import { SimThemeProvider } from "./(sim)/intl-provider"
import PublicLayout from "./(public)/[locale]/layout"
import LiveFrameLayout from "./(live-preview)/admin/pages/[id]/live-frame/[locale]/layout"
import RootNotFound from "./not-found"

// Real case: a site with one light design. A visitor with a dark device, or
// the owner whose admin is dark, must see that design from the first paint.
const site = vi.hoisted(() => ({ modes: "light", query: "" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return site.modes } }))
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(site.query),
}))
vi.mock("next/headers", () => ({ draftMode: async () => ({ isEnabled: false }) }))
vi.mock("convex/nextjs", () => ({ fetchQuery: vi.fn() }))
vi.mock("@/lib/fonts", () => ({ fontClassName: "font-test", inter: { style: { fontFamily: "font-test" } } }))
vi.mock("@/lib/auth/convexAuth", () => ({
  ConvexAuthNextjsServerProvider: ({ children }: { children: unknown }) => children,
}))
vi.mock("@/components/providers", () => ({
  Providers: ({ children }: { children: unknown }) => children,
}))
vi.mock("@/components/public/public-site-shell", () => ({
  PublicSiteShell: ({ children }: { children: unknown }) => children,
}))
vi.mock("@/lib/blocks/public-site-shell.server", () => ({
  loadPublicBranding: async () => null,
}))
vi.mock("@/lib/blocks/public-site-chrome.server", () => ({
  renderPublicSiteChrome: async () => ({}),
}))
vi.mock("@/lib/cms/versioned-read", () => ({
  readFreshConfig: vi.fn(),
  withVersionPinnedConfig: ({ run }: { run: (config: object) => unknown }) =>
    run({ defaultLocale: "en", enabledLocales: ["en"], publicLocales: ["en"] }),
}))

type Mode = "light" | "dark"
const opposite = (mode: Mode): Mode => (mode === "dark" ? "light" : "dark")
const shows = (mode: Mode) => ({ modes: mode, colorScheme: mode })

/** What the browser shows before React starts: the server's HTML and its
 * inline scripts, on this device and with this choice stored by the admin. */
function firstPaint(element: ReactElement, visit: Visit) {
  const html = renderToString(element)
  return { html, shown: run(html, visit) }
}

type Visit = { device: Mode; admin?: Mode }
function run(html: string, { device, admin }: Visit) {
  const { window } = new JSDOM(html, {
    url: "https://site.example/",
    runScripts: "dangerously",
    beforeParse(browser: Window) {
      if (admin) browser.localStorage.setItem("theme", admin)
      Object.assign(browser, { matchMedia: () => ({ matches: device === "dark" }) })
    },
  })
  const root = window.document.documentElement
  const shown = {
    modes: ["light", "dark"].filter((name) => root.classList.contains(name)).join(" "),
    colorScheme: root.style.colorScheme,
  }
  window.close()
  return shown
}

/** The server HTML up to <body>, with what Next.js puts in <head> for the page. */
function beforeBody(element: ReactElement) {
  const inserted: (() => ReactNode)[] = []
  const html = renderToString(
    h(ServerInsertedHTMLContext, { value: (add) => void inserted.push(add) }, element)
  )
  const head = () => inserted.map((add) => renderToString(add())).join("")
  const first = html.split("<body")[0].replace("</head>", head() + "</head>")
  // Next.js asks again for each later part of the page.
  expect(head()).toBe("")
  return first
}

describe.each(["light", "dark", "both"] as const)("a site that shows %s", (modes) => {
  beforeEach(() => {
    site.modes = modes
    site.query = ""
  })

  test.each(["public page", "Page not found"])("the first HTML of a %s has the right mode", async (name) => {
    for (const device of ["light", "dark"] as const) {
      const mode = modes === "both" ? device : modes
      const element = name === "public page"
        ? await PublicLayout({ children: "Page", params: Promise.resolve({ locale: "en" }) })
        : h(RootNotFound)
      const { html, shown } = firstPaint(element, { device, admin: opposite(mode) })
      expect(shown).toEqual(shows(mode))
      // One mode: nothing in the page reads the browser.
      expect(html.includes("localStorage")).toBe(modes === "both")
    }
  })

  // Real case: a dark device got one white frame, because the browser may paint
  // as soon as <body> exists and the theme script stood in <body>.
  test.each(["public page", "Page not found", "block preview"])("the mode of a %s is there before <body>", async (name) => {
    for (const device of ["light", "dark"] as const) {
      const element = name === "public page"
        ? await PublicLayout({ children: "Page", params: Promise.resolve({ locale: "en" }) })
        : name === "Page not found"
          ? h(RootNotFound)
          : h("html", null, h("body", null, h(SimThemeProvider, null, "Block")))
      if (name === "block preview") site.query = "bare=1&theme=" + device
      const mode = modes === "both" ? device : modes
      expect(run(beforeBody(element), { device, admin: opposite(mode) })).toEqual(shows(mode))
    }
  })

  test("the frame of Create block has its mode in the first HTML", () => {
    for (const asked of ["light", "dark"] as const) {
      const frame = renderToString(h(NextIntlClientProvider, {
        locale: "en",
        messages: en,
        timeZone: "UTC",
        children: h(FromCodePreviewFrame, { nonce: "paste", theme: asked }),
      }))
      const src = new JSDOM(frame).window.document.querySelector("iframe")!.getAttribute("src")!
      site.query = src.split("?")[1]
      const mode = modes === "both" ? asked : modes
      const { shown } = firstPaint(h(SimThemeProvider, null, "Block"), {
        device: opposite(mode),
        admin: opposite(mode),
      })
      expect(shown).toEqual(shows(mode))
    }
  })

  test("the frame of the page editor has the only mode of the site in the first HTML", async () => {
    const layout = await LiveFrameLayout({
      children: "Page",
      params: Promise.resolve({ locale: "en" }),
    })
    // Both modes: the editor sends the mode of the admin before it shows the frame.
    expect(firstPaint(layout, { device: "light" }).shown)
      .toEqual(modes === "both" ? { modes: "", colorScheme: "" } : shows(modes))
  })

  test("the picture of a block has the mode of the site, and the editor around the frame that of the admin", () => {
    const editor = firstPaint(h(SimThemeProvider, null, "Editor"), { device: "light", admin: "dark" })
    expect(editor.shown).toEqual(shows("dark"))
    site.query = "bare=thumb"
    const picture = firstPaint(h(SimThemeProvider, null, "Picture"), { device: "light" })
    expect(picture.shown).toEqual(shows(modes === "both" ? "light" : modes))
  })
})
