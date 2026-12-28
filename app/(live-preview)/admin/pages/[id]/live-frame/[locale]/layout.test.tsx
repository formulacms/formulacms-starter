import { isValidElement, type ReactElement } from "react"
import { describe, expect, it, vi } from "vitest"

// The admin has its fonts in lib/fonts.ts; the site has others in site/fonts.ts.
vi.mock("@/lib/fonts", () => ({ fontClassName: "admin-font", inter: { style: { fontFamily: "Admin Inter" } } }))
vi.mock("@/lib/site/fonts.generated", () => ({ fontClassName: "font-test" }))
// Convex Auth's helpers need a deployment; this test covers the document.
vi.mock("@/lib/auth/convexAuth", () => ({
  ConvexAuthNextjsServerProvider: ({ children }: { children: unknown }) =>
    children,
}))

import LiveFrameLayout from "./layout"

describe("private live-frame viewport scroll behavior", () => {
  it("sets motion-safe smooth scrolling on the independent document root", async () => {
    const layout = await LiveFrameLayout({
      children: <main>Preview</main>,
      params: Promise.resolve({ locale: "fr" }),
    })
    expect(isValidElement(layout)).toBe(true)
    const root = layout as ReactElement<{
      className: string
      lang: string
      dir: string
      style: Record<string, string>
    }>
    expect(root.type).toBe("html")
    expect(root.props.lang).toBe("fr")
    expect(root.props.className.split(/\s+/)).toContain("font-test")
    expect(root.props.className.split(/\s+/)).toContain(
      "motion-safe:scroll-smooth"
    )
    // The page has the fonts of the site; the controls of the editor on it keep the font of the admin.
    expect(root.props.className).not.toContain("admin-font")
    expect(root.props.style).toHaveProperty("--editor-font", "Admin Inter")
  })
})
