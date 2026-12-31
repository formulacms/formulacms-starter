import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { afterEach, describe, expect, test } from "vitest"
import { renderSiteStyles } from "@/lib/site/generated-outputs"
import { buttonVariants as siteButton } from "@/lib/site/parts.generated"
import { buttonVariants } from "@/lib/site/templates/ui/button"
import { stylesheetText } from "@/test-utils/stylesheets"

// PostCSS is a dependency of the Tailwind plugin, not a direct dependency.
const installed = createRequire(resolve("package.json"))
const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
type TailwindPlugin = Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>
type CssRoot = Parameters<NonNullable<TailwindPlugin["Once"]>>[0]

const GLOBALS = "app/globals.css"
const LIGHT = "[data-public-ui]"
const DARK = [".dark [data-public-ui]", "[data-public-ui].dark", "[data-public-ui] .dark"]
const root: { path?: string } = {}
afterEach(() => { if (root.path) rmSync(root.path, { recursive: true, force: true }); root.path = undefined })

/** The names that a rule for one of the selectors sets; a later rule goes over an earlier one, as in the cascade. */
function valuesFor(css: CssRoot, selectors: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {}
  css.walkRules((rule) => {
    if (!rule.selectors.some((selector) => selectors.includes(selector.replace(/\s+/g, " ")))) return
    rule.walkDecls(/^--/, (decl) => { values[decl.prop] = decl.value })
  })
  return values
}

// Release 0.5.8, unit A: a new site gets site/styles/tokens.css, and nobody sees a difference.
describe("the first copy of site/styles/tokens.css", () => {
  const globals = postcss.parse(readFileSync(GLOBALS, "utf8"))
  const template = postcss.parse(readFileSync("lib/site/templates/styles/tokens.css", "utf8"))
  // The colours of charts and of the editor are of the admin alone. The side bar of shadcn takes its colours from the site.
  // Each dark selector on its own: dark mode of the page, of the surface, and of a part in the surface.
  test.each([{ selector: LIGHT, selectors: [":root", LIGHT] }, ...DARK.map((selector) => ({ selector, selectors: [".dark", ...DARK] }))])("has every value of the public surface, as formulacms has it: $selector", ({ selector, selectors }) => {
    const defaults = Object.fromEntries(Object.entries(valuesFor(globals, selectors)).filter(([name]) => !/^--(?:chart|editor)/.test(name)))
    expect(valuesFor(template, [selector])).toEqual(defaults)
  })
})

// The owner sets --radius on the public surface. `--radius-md` is worked out once, on `:root`, from the corner of the admin.
test.each(["xs", "sm", "icon-xs", "icon-sm", "default"] as const)("the first copy of a button of size %s takes the corner of the site", (size) => {
  expect(buttonVariants({ size })).not.toMatch(/var\(--radius-/)
})
// The corner of an own button is the choice of the site owner.
const ownButton = readFileSync("lib/site/parts.generated.tsx", "utf8").includes('"@/site/parts/ui/button"')
test.skipIf(ownButton)("the public blocks use that first copy", () => {
  expect(siteButton).toBe(buttonVariants)
})

// Release 0.5.8, unit A: a site owner writes a global rule for h1 in site/styles. The class that
// the Block editor wrote on the heading of a block still wins; the rule wins over formulacms.
test("a global rule of site/styles stands after the base of formulacms and before every class", async () => {
  root.path = mkdtempSync(join(tmpdir(), "site-styles-"))
  for (const folder of [".formulacms", "site/styles", "app"]) mkdirSync(join(root.path, folder), { recursive: true })
  writeFileSync(join(root.path, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  writeFileSync(join(root.path, "site/styles/public.css"), "[data-public-ui] h1 { font-size: 7.0625rem; }")
  writeFileSync(join(root.path, "app/site-styles.generated.css"), renderSiteStyles(root.path))
  // Sizes that no block has: the CSS below also holds the classes of the blocks of this site.
  const source = readFileSync("app/site.css", "utf8")
    .replace("./site-styles.generated.css", join(root.path, "app/site-styles.generated.css"))
    + '\n@source inline("[&&&]:text-[40.0625px]");'
  const { root: css } = await postcss([tailwind({ base: process.cwd(), optimize: false })]).process(source, { from: resolve(GLOBALS) }) as { root: CssRoot }

  const order: string[] = []
  css.walkAtRules("layer", (rule) => { for (const name of rule.params.split(",").map((part) => part.trim())) if (!order.includes(name)) order.push(name) })
  const layersOf = (value: string) => {
    const found: string[] = []
    css.walkDecls("font-size", (decl) => {
      if (decl.value !== value) return
      let parent = decl.parent as { type: string; name?: string; params?: string; parent?: unknown } | undefined
      while (parent && !(parent.type === "atrule" && parent.name === "layer")) parent = parent.parent as typeof parent
      found.push(parent?.params ?? "none")
    })
    return found
  }
  expect(layersOf("7.0625rem")).toEqual(["site-public"])
  expect(layersOf("40.0625px")).toEqual(["utilities"])
  expect(order.indexOf("base")).toBeLessThan(order.indexOf("site-public"))
  expect(order.indexOf("public-tokens-overrides")).toBeLessThan(order.indexOf("site-public"))
  expect(order.indexOf("site-public")).toBeLessThan(order.indexOf("utilities"))
})

// Release 0.5.8, unit A: a site owner writes a rule for every button and every h1 in site/styles.
describe("a rule of the site for all buttons", () => {
  test("is in the CSS of the public pages and the previews, not in the CSS of the admin", () => {
    const entry = (file: string) => /import "([./]+)(globals|site)\.css"/.exec(readFileSync(file, "utf8"))?.[2]
    expect(entry("app/(core)/layout.tsx")).toBe("globals")
    // The Block editor has the layout of its frame, so the frame loads the site's styles itself.
    expect(entry("app/(sim)/layout.tsx")).toBe("globals")
    expect(["app/(public)/[locale]/layout.tsx", "app/not-found.tsx", "app/(live-preview)/admin/pages/[id]/live-frame/[locale]/layout.tsx",
      "app/(sim)/block-sim/site-look-styles.tsx"].map(entry)).toEqual(["site", "site", "site", "site"])
    expect(readFileSync(GLOBALS, "utf8")).not.toMatch(/@import "[^"]*site/)
  })

  // The label of a block, and the hidden buttons that lead a keyboard to each text.
  test.each(["[data-preview-block-control]", "[data-preview-keyboard-field]"].flatMap((control) => [GLOBALS, "app/site.css"].map((path) => ({ control, path }))))("does not reach the page editor's own button in the preview, nor what stands before and after it: $control in $path", ({ control, path }) => {
    const set: Record<string, string[]> = {}
    postcss.parse(stylesheetText(path)).walkDecls(/^(?:all|content|font-family)$/, (decl: { prop: string; value: string; parent: unknown }) => {
      const rule = decl.parent as { selectors: string[]; parent?: unknown }
      const layers: string[] = []
      for (let at = rule.parent as { name?: string; params?: string; parent?: unknown } | undefined; at; at = at.parent as typeof at)
        if (at.name === "layer") layers.unshift(at.params!)
      for (const selector of rule.selectors) if (selector.includes(control)) (set[selector] ??= []).push(`${layers.join(".")} ${decl.prop}: ${decl.value}`)
    })
    // `utilities` stands after `site-public`; an inner layer stands before the classes of its own layer.
    expect(set).toEqual({
      // Not a font name of the site: the owner may give another font to --font-inter.
      [control]: ["utilities.editor-controls all: revert", "utilities.editor-controls font-family: var(--editor-font)"],
      [`${control}::before`]: ["utilities.editor-controls content: none"],
      [`${control}::after`]: ["utilities.editor-controls content: none"],
    })
  })
})
