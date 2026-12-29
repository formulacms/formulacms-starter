import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, expect, it, vi } from "vitest"
import { isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { BlockSimDevPage } from "./dev-page"

const site = vi.hoisted(() => ({ config: async (): Promise<{ timezone: string | null }> => ({ timezone: null }) }))
vi.mock("convex/nextjs", () => ({ fetchQuery: () => site.config() }))
const archived = vi.hoisted(() => ({ types: [] as string[] }))
vi.mock("@/convex/lib/blocks", async (original) => ({
  ...(await original<typeof import("@/convex/lib/blocks")>()),
  get ARCHIVED_BLOCK_TYPES() { return archived.types },
}))
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))
afterEach(() => { archived.types = [] })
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
    // Unit A of 0.5.8: a thumbnail shows the background of the site up to its edge; the editor keeps its own look.
    expect(container.innerHTML.includes("document.body.dataset.publicUi"), JSON.stringify(search)).toBe(!style && !!search.bare)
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

it.each(["1", "thumb"])("the preview prints only the tags of the block itself (bare=%s)", blockProfile(["hero", "rich-text"]), async (bare) => {
  for (const [type, h1] of [["hero", ["Your morning starts here"]], ["rich-text", []]] as const) {
    const element = await BlockSimDevPage({ params: Promise.resolve({ type }), searchParams: Promise.resolve({ bare }) })
    const container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(element)
    expect([...container.querySelectorAll("h1")].map((node) => node.textContent)).toEqual(h1)
  }
})

it("an archived block has no editor, but its bare previews stay", blockProfile(["hero"]), async () => {
  archived.types = ["hero"]
  const open = (search: Record<string, string>) =>
    BlockSimDevPage({ params: Promise.resolve({ type: "hero" }), searchParams: Promise.resolve(search) })
  await expect(open({})).rejects.toThrow("NEXT_REDIRECT /admin/blocks?tab=archived")
  for (const bare of ["1", "thumb"])
    expect(renderToStaticMarkup(await open({ bare }))).toContain("Your morning starts here")
})

it("gives the block the time zone of the site, and opens without a backend", blockProfile(["hero"]), async () => {
  const zone = async () => {
    const page = await BlockSimDevPage({ params: Promise.resolve({ type: "hero" }), searchParams: Promise.resolve({ bare: "1" }) }) as ReactElement<{ children: ReactNode[] }>
    const frame = page.props.children.find((child) => isValidElement<{ context?: object }>(child) && child.props.context) as ReactElement<{ context: { timeZone?: string | null } }>
    return frame.props.context.timeZone
  }
  site.config = async () => ({ timezone: "America/Montreal" })
  expect(await zone()).toBe("America/Montreal")
  site.config = async () => { throw new Error("no backend") }
  expect(await zone()).toBeNull()
})
