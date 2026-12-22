import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { describe, expect, it } from "vitest"

// PostCSS is a dependency of the Tailwind plugin, not a direct dependency.
const installed = createRequire(resolve("package.json"))
const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
type TailwindPlugin = Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>
type CssRoot = Parameters<NonNullable<TailwindPlugin["Once"]>>[0]
type CssRule = Parameters<Parameters<CssRoot["walkRules"]>[0]>[0]

function layerOf(rule: CssRule): string {
  for (let parent: typeof rule.parent | CssRoot["parent"] = rule.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule" && parent.name === "layer") return parent.params
  }
  return ""
}

const darkPublic = ".dark [data-public-ui], [data-public-ui].dark, [data-public-ui] .dark"
const defaults = [":root", ".dark", "[data-public-ui]", darkPublic]
const tokens = ["--public-mark-background", "--public-mark-foreground"]

describe.each([
  "app/globals.css",
])("public highlight cascade in %s", (path) => {
  it("keeps mark defaults in base before utilities and custom layers", async () => {
    const result = await postcss([tailwind({ base: process.cwd(), optimize: false })])
      .process(readFileSync(path, "utf8"), { from: resolve(path) })
    const compiled: CssRoot = result.root
    const declarations: { selector: string; layer: string; prop: string; value: string }[] = []
    const markRules: { prop: string; value: string }[][] = []
    compiled.walkRules((rule) => {
      const selector = rule.selector.replace(/\s+/g, " ")
      const markDeclarations: { prop: string; value: string }[] = []
      rule.walkDecls((decl) => {
        if (tokens.includes(decl.prop)) {
          declarations.push({ selector, layer: layerOf(rule), prop: decl.prop, value: decl.value })
        }
        if (selector === ":where([data-public-ui] mark, .ProseMirror mark)") {
          markDeclarations.push({ prop: decl.prop, value: decl.value })
        }
      })
      if (selector === ":where([data-public-ui] mark, .ProseMirror mark)") markRules.push(markDeclarations)
    })
    expect(declarations.every(({ layer }) => layer === "base")).toBe(true)
    for (const selector of defaults) {
      for (const prop of tokens) {
        expect(declarations.filter((decl) => decl.selector === selector && decl.prop === prop), `${selector}: ${prop}`).toHaveLength(1)
      }
    }
    expect(declarations).toHaveLength(defaults.length * tokens.length)
    for (const selector of [".dark", darkPublic]) {
      expect(declarations.find((decl) => decl.selector === selector && decl.prop === "--public-mark-foreground")?.value).toBe("var(--foreground)")
    }
    expect(markRules).toHaveLength(1)
    expect(markRules[0]).toEqual(expect.arrayContaining([
      { prop: "background-color", value: "var(--public-mark-background)" },
      { prop: "color", value: "var(--public-mark-foreground)" },
    ]))
    expect(markRules[0].every(({ value }) => !/\binherit\b/.test(value))).toBe(true)
  })

  it("keeps the shared block space in base with zero specificity, below every utility", async () => {
    const result = await postcss([tailwind({ base: process.cwd(), optimize: false })])
      .process(readFileSync(path, "utf8"), { from: resolve(path) })
    const compiled: CssRoot = result.root
    const layers: string[] = []
    compiled.walkAtRules("layer", (node) => {
      for (const name of node.params.split(",").map((part) => part.trim())) {
        if (!layers.includes(name)) layers.push(name)
      }
    })
    // A utility on the same element (a value saved in the block editor) wins
    // by layer order, whatever the selector specificity.
    expect(layers.indexOf("base")).toBeGreaterThanOrEqual(0)
    expect(layers.indexOf("utilities")).toBeGreaterThan(layers.indexOf("base"))

    const rules: { selector: string; layer: string; decls: Record<string, string>; important: boolean }[] = []
    compiled.walkRules((rule) => {
      const decls: Record<string, string> = {}
      let important = false
      rule.walkDecls((decl) => {
        decls[decl.prop] = decl.value
        important ||= decl.important === true
      })
      rules.push({ selector: rule.selector.replace(/\s+/g, " "), layer: layerOf(rule), decls, important })
    })
    const space = rules.filter(({ decls }) => "--public-block-padding" in decls || "--public-block-margin" in decls)
    expect(space.map(({ selector, layer }) => [selector, layer])).toEqual([[":root", "base"]])
    expect(space[0].decls).toEqual({ "--public-block-padding": "1.5rem", "--public-block-margin": "0" })

    const owners = rules.filter(({ decls }) => "padding" in decls && /--public-block-padding/.test(decls.padding))
    expect(owners).toHaveLength(1)
    const [owner] = owners
    expect(owner.layer).toBe("base")
    expect(owner.important).toBe(false)
    expect(owner.decls).toEqual({ padding: "var(--public-block-padding)", margin: "var(--public-block-margin)" })
    // One :where() wraps the whole selector, so it adds no specificity, and it
    // keeps the preview controls out.
    expect(owner.selector).toMatch(/^:where\(\[data-block-space\] > :not\(\[data-preview-chrome\]\)\)$/)
  })
})
