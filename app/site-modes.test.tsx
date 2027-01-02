import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import PublicLayout from "./(public)/[locale]/layout"

// Real case: a site with one light design. The key "d", or the admin's own
// dark choice in the same browser, must not change what a visitor sees.
const site = vi.hoisted(() => ({ modes: "light" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return site.modes } }))
vi.mock("next/headers", () => ({ draftMode: async () => ({ isEnabled: false }) }))
vi.mock("convex/nextjs", () => ({ fetchQuery: vi.fn() }))
vi.mock("@/lib/fonts", () => ({ fontClassName: "font-test" }))
vi.mock("@/components/providers", () => ({
  Providers: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/components/public/public-site-shell", () => ({
  PublicSiteShell: ({ children }: { children: React.ReactNode }) => children,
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
vi.mock("sonner", () => ({
  Toaster: ({ theme }: { theme: string }) => <i data-testid="messages" data-theme={theme} />,
}))

const root = document.documentElement

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  root.removeAttribute("class")
  root.removeAttribute("style")
})

test.each(["light", "dark", "both"])(
  "a site that shows %s: the key d works only with both modes and never changes the choice of the admin",
  async (modes) => {
    site.modes = modes
    vi.stubGlobal("matchMedia", () => ({
      matches: false, addListener: vi.fn(), removeListener: vi.fn(),
    }))
    localStorage.setItem("theme", "dark")
    const write = vi.spyOn(Storage.prototype, "setItem")
    const shows = (mode: string) => {
      expect(root).toHaveClass(mode)
      expect(screen.getByTestId("messages")).toHaveAttribute("data-theme", mode)
    }
    render(await PublicLayout({
      children: <p>Page</p>,
      params: Promise.resolve({ locale: "en" }),
    }))
    const start = modes === "both" ? "light" : modes
    shows(start)
    fireEvent.keyDown(window, { key: "d" })
    shows(modes === "both" ? "dark" : modes)
    expect(write.mock.calls).toEqual(modes === "both" ? [["site-theme", "dark"]] : [])
    fireEvent.keyDown(window, { key: "d" })
    shows(start)
    expect(localStorage.getItem("theme")).toBe("dark")
  }
)
