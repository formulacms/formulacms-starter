import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { BlockSimDevPage } from "./dev-page"

vi.mock("@/lib/blocks/visual-tweak/spacing-theme", () => ({ readSpacingScreenSizes: async () => ({ sm: 40, md: 48, lg: 64 }) }))
vi.mock("./block-target-layer", () => ({ BlockTargetLayer: () => null }))
vi.mock("./sim-size-reporter", () => ({ SimSizeReporter: () => null }))
vi.mock("./block-workbench-panel", () => ({ BlockWorkbenchPanel: () => null }))

it("scopes the gray surround and overridable page-background root to the editor canvas", blockProfile(["hero"]), async () => {
  for (const search of [{ bare: "1", canvas: "1" }, { bare: "1" }, { bare: "thumb", canvas: "1" }, {}]) {
    const element = await BlockSimDevPage({ params: Promise.resolve({ type: "hero" }), searchParams: Promise.resolve(search) })
    const container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(element)
    const style = container.querySelector("style[data-block-editor-canvas]")
    if (search.bare === "1" && search.canvas === "1") {
      expect(style?.parentElement).toHaveClass("bg-gray-600")
      expect(style?.textContent).toContain("@layer base")
      expect(style?.textContent).toMatch(/^\s*html \{ scrollbar-gutter: auto; \}\s*@layer base \{/)
      expect(style?.textContent).toContain(":where([data-block-preview-root] > div > *)")
      expect(style?.textContent).toContain("background-color: var(--background)")
    } else {
      expect(style).toBeNull()
      expect(container.querySelector(".bg-gray-600")).toBeNull()
    }
  }
})

describe("RF3 simulator outline consumer", () => {
  it.each(["thumb"])(
    "owns one document h1 around its section zone in %s mode", blockProfile(["hero"]),
    async (bare) => {
      const element = await BlockSimDevPage({
        params: Promise.resolve({ type: "hero" }),
        searchParams: Promise.resolve({ bare }),
      })
      const container = document.createElement("div")
      container.innerHTML = renderToStaticMarkup(element)
      expect(container.querySelectorAll("h1")).toHaveLength(1)
      expect(container.querySelector("h1")?.className).toBe("sr-only")
      expect(container.querySelectorAll("h2")).toHaveLength(1)
    }
  )
  for (const profileRow of ["hero", "rich-text"]) {
    it.each([profileRow])("chooses the definition-driven outline for %s", blockProfile([profileRow]),
      async (type) => {
        const element = await BlockSimDevPage({
          params: Promise.resolve({ type }),
          searchParams: Promise.resolve({ bare: "1" }),
        })
        const container = document.createElement("div")
        container.innerHTML = renderToStaticMarkup(element)
        expect(container.querySelectorAll("h1")).toHaveLength(1)
        expect(container.querySelector("h1")?.classList.contains("sr-only")).toBe(
          type !== "hero"
        )
      }
    )
  }
})

it("12c Hero shows its editable page heading without an opening parameter", blockProfile(["hero"]), async () => {
  const element = await BlockSimDevPage({ params: Promise.resolve({ type: "hero" }), searchParams: Promise.resolve({ bare: "1" }) })
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(element)
  expect(container.querySelectorAll("h1")).toHaveLength(1)
  expect(container.querySelector("h1")).not.toHaveClass("sr-only")
})
