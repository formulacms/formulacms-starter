import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { describe, expect, it } from "vitest"
import { compileStylesheet, stylesheetText } from "@/test-utils/stylesheets"

const installed = createRequire(resolve("package.json"))
const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
const expected = [
  "theme", "base", "base-tokens", "admin-tokens", "admin-base",
  "public-tokens", "public-base", "public-tokens-overrides", "components",
  "site-public", "site-pasted", "utilities", "motion", "site-blocks",
]

describe.each([
  "app/globals.css",
  "app/site.css",
  ...["scripts/starter/overlay/app/globals.css", "scripts/starter/overlay/app/site.css"].filter((file) => existsSync(file)),
])("cascade layers in %s", (path) => {
  it("resolves bare borders in a nested .dark preview against the local border token", () => {
    const base = stylesheetText(path).split("@layer base {")[1].split("\n}")[0]
    const universal = /\*\s*\{([^}]*)\}/.exec(base)?.[1]
    expect(universal).toContain("border-color: var(--block-border-colour, var(--border));")
    expect(universal).not.toContain("--color-border")
  })

  it("preserves first-appearance order through Tailwind compilation", async () => {
    const firstSeen: string[] = []
    ;(await compileStylesheet(stylesheetText(path))).walkAtRules("layer", (rule) => {
      for (const name of rule.params.split(",").map((part) => part.trim())) {
        if (expected.includes(name) && !firstSeen.includes(name)) firstSeen.push(name)
      }
    })
    expect(firstSeen).toEqual(expected)
  })

  // A rule outside the layers wins over each class and each block file, in light and dark, however exact their selectors are.
  it("marks a wrong answer of a form outside the layers", async () => {
    const marks: Record<string, string[]> = {}
    ;(await compileStylesheet(stylesheetText(path))).walkRules(/aria-invalid|data-form-says/, (rule) => {
      if (rule.parent?.type === "root") marks[rule.selector] = rule.nodes.map(String)
    })
    expect(marks).toEqual({
      ':is(input, select, textarea)[aria-invalid="true"]:has(+ [data-form-says])': ["border: 1px solid var(--destructive)"],
      'input[type="checkbox"][aria-invalid="true"][aria-describedby$="-problem"]:not(:focus-visible)': ["outline: 2px solid var(--destructive)", "outline-offset: 1px"],
      "[data-form-says]:not([data-form-note])": ["color: var(--destructive)"],
    })
  })
})

// Written rule "block file loads last" (J5, cascade rule 2026-12-06): layer order is set by
// first appearance, so the block style index repeats the order line of globals.css, and
// every block style file enters through layer(site-blocks). The CSS of a pasted section beside it names its layers itself.
describe.each([
  "app/globals.css",
  ...["scripts/starter/overlay/app/globals.css"].filter((file) => existsSync(file)),
])("block style index against %s", (globals) => {
  const indexPath = "components/blocks/block-styles.css"
  const index = readFileSync(indexPath, "utf8")
  const imports = index.split("\n").filter((line) => line.startsWith("@import"))

  it("starts with the exact layer order line", () => {
    expect(index.split("\n")[0]).toBe(readFileSync(globals, "utf8").split("\n")[0])
  })

  it("imports every block style file inside layer(site-blocks) and nothing else", () => {
    // An owner site with no styled block has no import: the index is then only the order line.
    // A style file is `<type>.custom.css` (library layout) or `<type>/custom.css` (site layout).
    for (const line of imports) {
      expect(line).toMatch(/^@import "\.[^"]*(?:\.|\/)(?:custom\.css" layer\(site-blocks\)|pasted\.css");$/)
      const file = /"([^"]+)"/.exec(line)![1]!
      expect(existsSync(resolve(dirname(indexPath), file)), file).toBe(true)
    }
    expect(index).not.toContain("!important")
  })

  it("keeps the layer order after Tailwind resolves the imports", async () => {
    const result = await postcss([tailwind({ base: process.cwd(), optimize: false })])
      .process(index, { from: resolve(indexPath) })
    const firstSeen: string[] = []
    result.root.walkAtRules("layer", (rule: { params: string }) => {
      for (const name of rule.params.split(",").map((part) => part.trim())) {
        if (expected.includes(name) && !firstSeen.includes(name)) firstSeen.push(name)
      }
    })
    expect(firstSeen).toEqual(expected)
  })
})

// The Hero lays out with container-width utilities. An owner's value in the
// block style file (layer site-blocks, after utilities) must beat them without !important.
describe("an owner value in a block style file beats a container-width utility", () => {
  it("emits the container rule inside layer utilities, before layer site-blocks", async () => {
    const { compile } = await import("tailwindcss")
    // The block style file reaches the public pages, so the order is that of app/site.css.
    const order = /^@layer [^{;]+;$/m.exec(stylesheetText("app/site.css"))![0]
    const css = `${order}
@theme { --spacing: 0.25rem; }
@layer utilities { @tailwind utilities; }
@layer site-blocks { [data-block="hero"] .owner { padding-inline: 5px; } }`
    const output = (await compile(css)).build(["@min-[44.0625rem]:px-8"])
    expect(output).not.toContain("!important")
    const utilities = output.indexOf("@layer utilities {")
    const siteBlocks = output.indexOf("@layer site-blocks {")
    expect(output.slice(0, utilities)).toMatch(/@layer [^;]*\butilities\b[^;]*\bsite-blocks\b[^;]*;/)
    expect(output.slice(utilities, siteBlocks)).toContain("@container (width >= 44.0625rem)")
    expect(siteBlocks).toBeGreaterThan(utilities)
  })
})
