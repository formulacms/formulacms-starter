// A container of a block with the class `dark` or `light` (the row Theme of the Block editor) shows the colours of the
// site in that mode, whatever the page shows. These tests read the CSS as the browser gets it: app/site.css of a site,
// through each step of postcss.config.mjs.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { CssRoot } from "@/test-utils/stylesheets"
import { renderSiteStyles } from "./generated-outputs"

const installed = createRequire(import.meta.url)
const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
// The package has no types.
const { JSDOM } = installed("jsdom") as { JSDOM: new (html: string) => { window: { document: Document } } }
const SHADCN = readFileSync("lib/site/templates/shadcn.css", "utf8")
const TOKENS = readFileSync("lib/site/templates/styles/tokens.css", "utf8")

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "container-theme-"))
  for (const folder of [".formulacms", "app", "site/styles"]) mkdirSync(join(root, folder), { recursive: true })
  writeFileSync(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  for (const file of ["package.json", "app/globals.css", "app/site.css"]) cpSync(file, join(root, file))
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir")
})
afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }) })

/** The CSS of a site with these files in site/, after `pnpm blocks:sync`. */
async function built(files: Record<string, string>, ...classes: string[]): Promise<CssRoot> {
  const { default: config } = await import("../../postcss.config.mjs")
  for (const [name, css] of Object.entries(files)) writeFileSync(join(root, "site", name), css)
  writeFileSync(join(root, "app/site-styles.generated.css"), renderSiteStyles(root))
  const steps = Object.keys(config.plugins).map((name) => name === "@tailwindcss/postcss" ? tailwind({ base: root, optimize: false }) : installed(name)())
  const from = join(root, "app/site.css")
  return (await postcss(steps).process(`${readFileSync(from, "utf8")}\n@source inline("${classes.join(" ")}");`, { from })).root
}

/** What an element gets for one property: the layer, then the last rule. Each rule of these tests has the weight of its layer's others.
 * A rule under a condition counts only on a wide screen: the tests have no other condition. */
function reader(css: CssRoot, wide = false) {
  const layers: string[] = []
  const rules: { selector: string; rank: number; values: Map<string, string> }[] = []
  css.walkAtRules("layer", ({ params }) => { for (const name of params.split(/,\s*/)) if (!layers.includes(name)) layers.push(name) })
  css.walkRules((rule) => {
    type Around = { type: string; name?: string; params: string; parent?: Around }
    let layer: string | undefined
    for (let around = rule.parent as unknown as Around | undefined; around && around.type !== "root"; around = around.parent) {
      if (around.name === "layer") layer ??= around.params
      else if (!wide || around.name !== "media") return
    }
    const values = new Map<string, string>()
    // Tailwind writes a mixed colour twice: plain, and in an `@supports` inside the rule.
    rule.walkDecls((node) => { values.set(node.prop, node.value) })
    rules.push({ selector: rule.selector, rank: layer === undefined ? layers.length : layers.indexOf(layer), values })
  })
  rules.sort((a, b) => a.rank - b.rank)
  const own = (element: Element, name: string) => rules.findLast(({ selector, values }) => values.has(name) && element.matches(selector))?.values.get(name)
  function read(element: Element | null, name: string): string | undefined {
    if (!element) return undefined
    const value = own(element, name)
    if (value === undefined) return name.startsWith("--") || /^color/.test(name) ? read(element.parentElement, name) : undefined
    return value.replace(/var\((--[\w-]+)\)/g, (_, one: string) => read(element, one) ?? "")
  }
  return read
}
/** The page in one mode, with the parts of a block; the answer finds one by its id. */
function page(mode: "light" | "dark", block: string) {
  const { document } = new JSDOM(`<html class="${mode}"><body data-public-ui="">${block}</body></html>`).window
  return (id: string) => document.getElementById(id)!
}
const NESTED = `<section id="page" class="bg-white dark:bg-black"><div id="dark" class="dark bg-background dark:bg-black"><p id="in-dark" class="bg-background bg-white dark:bg-black"></p>
  <div id="light" class="light"><p id="in-light" class="bg-white dark:bg-black"></p><div id="dark-3" class="dark"><p id="in-dark-3" class="bg-white dark:bg-black"></p>
  <div id="light-4" class="light"><p id="in-light-4" class="bg-white dark:bg-black"></p></div></div></div></div>
  <div id="light-1" class="light bg-white dark:bg-black"><p id="in-light-1" class="bg-white dark:bg-black"></p></div></section>`
const white = "#fff", black = "#000"

// The site of every owner has the second file, and FormulaCMS never changes it. The third is the form in the docs of Tailwind.
test.each([
  ["a site without site/shadcn.css", {}],
  ["the line that each site has in site/shadcn.css", { "shadcn.css": SHADCN }],
  ["a line of the docs of Tailwind", { "shadcn.css": "@custom-variant dark (&:where(.dark, .dark *));" }],
  ["a line in the long form", { "shadcn.css": "@custom-variant dark {\n  &:is(.dark *) {\n    @slot;\n  }\n}" }],
])("`dark:` follows the nearest container with a theme, on %s", async (_, files) => {
  const read = reader(await built(files, "bg-white", "dark:bg-black"))
  for (const mode of ["light", "dark"] as const) {
    const at = page(mode, NESTED)
    const seen = (id: string) => read(at(id), "background-color")
    const own = mode === "dark" ? black : white
    expect({ mode, page: seen("page"), ...Object.fromEntries(["dark", "in-dark", "in-light", "in-dark-3", "in-light-4", "light-1", "in-light-1"].map((id) => [id, seen(id)])) })
      .toEqual({ mode, page: own, dark: black, "in-dark": black, "in-light": white, "in-dark-3": black, "in-light-4": white, "light-1": white, "in-light-1": white })
  }
})

test("the weight of a `dark:` class stays as the line of the site has it, and another rule of the owner stays", async () => {
  const selector = async (line: string) => {
    let found = ""
    ;(await built({ "shadcn.css": line }, "dark:bg-black")).walkRules((rule) => { if (rule.selector.startsWith(".dark\\:bg-black")) found = rule.selector })
    return found
  }
  expect(await selector("@custom-variant dark (&:is(.dark *));")).toMatch(/^\.dark\\:bg-black:is\(\.dark, \.dark \*\):not\(:where\(/)
  expect(await selector("@custom-variant dark (&:where(.dark, .dark *));")).toMatch(/^\.dark\\:bg-black:where\(\.dark, \.dark \*\):not\(:where\(/)
  expect(await selector('/* @custom-variant dark (&:is(.dark *)); */\n@custom-variant dark (&:is([data-theme="night"] *));')).toBe('.dark\\:bg-black:is([data-theme="night"] *)')
})

test("a container has the colours of this site in its own mode, and the browser draws its fields in that mode", async () => {
  const own = `${TOKENS}\n[data-public-ui] { --brand: #aa2200; --panel: color-mix(in oklab, var(--brand) 10%, var(--background)); --radius: 0; }
    .dark [data-public-ui], [data-public-ui].dark, [data-public-ui] .dark { --brand: #ffbb99; }`
  const added = `${SHADCN}\n:root { --chart-9: #111199; --gap-9: 9px; }\n.dark { --chart-9: #9999ff; }`
  const read = reader(await built({ "shadcn.css": added, "styles/tokens.css": own }, "bg-background"))
  const light = { "--background": "oklch(1 0 0)", "--primary": "#aa2200", "--chart-9": "#111199", "--panel": "color-mix(in oklab, #aa2200 10%, oklch(1 0 0))", "color-scheme": "light" }
  const dark = { "--background": "oklch(0.145 0 0)", "--primary": "#ffbb99", "--chart-9": "#9999ff", "--panel": "color-mix(in oklab, #ffbb99 10%, oklch(0.145 0 0))", "color-scheme": "dark" }
  for (const mode of ["light", "dark"] as const) {
    const at = page(mode, NESTED)
    const seen = (id: string) => Object.fromEntries(Object.keys(light).map((name) => [name, read(at(id), name)]))
    for (const [id, colours] of [["page", mode === "dark" ? dark : light], ["dark", dark], ["light", light], ["dark-3", dark], ["light-4", light], ["light-1", light]] as const)
      expect([mode, id, seen(id)]).toEqual([mode, id, colours])
  }
  expect(read(page("dark", NESTED)("light"), "--radius")).toBe("0")
})

// The owner keeps the colour of a chart in site/shadcn.css and gives wide screens another one in site/styles.
test("a colour that the site changes only on a wide screen is the light one of the site in a light container, on a phone and on a wide screen", async () => {
  const added = `${SHADCN}\n:root { --chart-9: #111199; }\n.dark { --chart-9: #9999ff; }`
  const own = `${TOKENS}\n@media (min-width: 64rem) { [data-public-ui] { --chart-9: #007700; } }`
  const css = await built({ "shadcn.css": added, "styles/tokens.css": own }, "bg-background")
  for (const mode of ["light", "dark"] as const) {
    const seen = (wide: boolean) => ["dark", "light", "light-4"].map((id) => reader(css, wide)(page(mode, NESTED)(id), "--chart-9"))
    expect({ mode, phone: seen(false), wide: seen(true) }).toEqual({ mode, phone: ["#9999ff", "#111199", "#111199"], wide: ["#9999ff", "#007700", "#007700"] })
  }
})

test("for the first copy of the values the step of the light colours adds rules for `.light`, and nothing else", async () => {
  const files = { "shadcn.css": SHADCN, "styles/tokens.css": TOKENS }
  const after = await built(files, "bg-background")
  const added: string[] = []
  after.walkRules((rule) => { if (rule.selector === "[data-public-ui] .light") { added.push(rule.toString()); rule.remove() } })
  expect(added.join()).toContain("--background: oklch(1 0 0)")
  vi.doMock("../../postcss.config.mjs", async (original) => {
    const { default: { plugins } } = await original<typeof import("../../postcss.config.mjs")>()
    return { default: { plugins: Object.fromEntries(Object.entries(plugins).slice(0, 2)) } }
  })
  vi.resetModules()
  expect(after.toString()).toBe((await built(files, "bg-background")).toString())
  vi.doUnmock("../../postcss.config.mjs")
})
