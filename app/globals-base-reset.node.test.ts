import { mkdtempSync, mkdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { tmpdir } from "node:os"
import tailwind from "@tailwindcss/postcss"
import { describe, expect, it } from "vitest"

// Resolve PostCSS through its installed consumer; it is not a direct dependency.
const installed = createRequire(resolve("package.json"))
const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
type TailwindPlugin = Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>
type CssRoot = Parameters<NonNullable<TailwindPlugin["Once"]>>[0]
type CssRule = Parameters<Parameters<CssRoot["walkRules"]>[0]>[0]

function layerOf(rule: CssRule): string {
  for (
    let parent: typeof rule.parent | CssRoot["parent"] = rule.parent;
    parent;
    parent = parent.parent
  ) {
    if (parent.type === "atrule" && parent.name === "layer") return parent.params
  }
  return ""
}

// shadcn's `* { border-border }` and `body` colours must sit in Tailwind's
// `base` layer, which comes before `utilities`. In a layer this file declares
// after `utilities`, the reset beats every border, outline and background
// utility (https://ui.shadcn.com/docs/tailwind-v4).
describe.each([
  "app/globals.css",
])("border and page-colour reset in %s", (path) => {
  it("compiles into the base layer, before utilities", async () => {
    const result = await postcss([
      tailwind({ base: process.cwd(), optimize: false }),
    ]).process(readFileSync(path, "utf8"), { from: resolve(path) })
    const compiled: CssRoot = result.root

    const layers: string[] = []
    compiled.walkAtRules("layer", (node) => {
      for (const name of node.params.split(",").map((name) => name.trim())) {
        if (!layers.includes(name)) layers.push(name)
      }
    })
    const resets: { selector: string; layer: string }[] = []
    compiled.walkRules((rule) => {
      if (rule.selector !== "*" && rule.selector !== "body") return
      const props = new Set<string>()
      rule.walkDecls((decl) => {
        props.add(decl.prop)
      })
      if (
        props.has("border-color") ||
        props.has("background-color") ||
        props.has("color")
      )
        resets.push({ selector: rule.selector, layer: layerOf(rule) })
    })

    expect(resets).toEqual([
      { selector: "*", layer: "base" },
      { selector: "body", layer: "base" },
    ])
    expect(layers.indexOf("base")).toBeGreaterThanOrEqual(0)
    expect(layers.indexOf("base")).toBeLessThan(layers.indexOf("utilities"))
  })
})

// Our source declarations feed both Next bundlers through PostCSS. Test the
// emitted watch dependencies, rather than assuming .gitignore stops watching.
describe.each([
  "app/globals.css",
])("runtime state stays outside the CSS watch graph in %s", (path) => {
  it("watches components, excluding current, legacy and backend runtime state", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "formulacms-css-watch-")))
    try {
      mkdirSync(join(root, ".git"))
      writeFileSync(join(root, ".gitignore"), "/.formulacms/local/\n/.nextcms/\n/.convex/\n")
      for (const file of ["components/probe.tsx", ".formulacms/local/local-tool-models.json", ".formulacms/local/dev-ai.json", ".nextcms/dev-ai.json", ".convex/local/state.json"]) {
        mkdirSync(dirname(join(root, file)), { recursive: true })
        writeFileSync(join(root, file), '"text-red-500"')
      }
      expect(readFileSync(path, "utf8")).not.toContain("block-sim/from-code/")
      const exclusions = readFileSync(path, "utf8").match(/@source not [^;]+;/g) ?? []
      expect(exclusions).toContain('@source not "../site/.formulacms";')
      const css = `@import "${installed.resolve("tailwindcss/index.css")}";\n${exclusions.join("\n")}`
      mkdirSync(join(root, "app"), { recursive: true })
      writeFileSync(join(root, "app/globals.css"), css)
      const result = await postcss([tailwind({ base: root, optimize: false })])
        .process(css, { from: join(root, "app/globals.css") })
      const watched = result.messages.filter((message: { type: string }) => message.type === "dir-dependency") as { dir: string; glob: string }[]
      expect(watched.some(({ dir }) => dir === join(root, "components"))).toBe(true)
      for (const state of [".formulacms", ".nextcms", ".convex"]) {
        expect(watched.filter(({ dir }) => dir === join(root, state) || dir.startsWith(join(root, state) + "/"))).toEqual([])
      }
      // Next webpack consumes the directory, not the glob: even a root
      // "*" dependency would recursively watch the excluded runtime state.
      expect(watched.filter(({ dir }) => dir === root)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
