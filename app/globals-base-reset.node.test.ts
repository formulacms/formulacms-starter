import { existsSync, mkdtempSync, mkdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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

// The text for AI is full of example classes. A site has none of them.
describe.each([
  "app/globals.css",
])("the text for AI adds no class to %s", (path) => {
  it("leaves out each class that stands only there", async () => {
    const text = readFileSync("lib/blocks/authoring/paste-prompts.ts", "utf8")
    const source = readFileSync(path, "utf8")
    const line = '@source not "../lib/blocks/authoring/paste-prompts.ts";\n'
    // Both stand in app/ of their own project, and `@source` is read from there.
    const from = resolve("app/globals.css")
    const rules = async (css: string) => {
      const { root } = await postcss([tailwind({ base: process.cwd(), optimize: false })]).process(css, { from })
      const found = new Set<string>()
      ;(root as CssRoot).walkRules((rule) => { found.add(rule.selector) })
      return found
    }
    const site = await rules(source)
    // Read without that line, the same style sheet does take classes from the text.
    const more = [...await rules(source.replace(line, ""))].filter((selector) => !site.has(selector))
    expect(more).not.toEqual([])
    for (const selector of more) {
      const names = [...selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map(([, name]) => name.replaceAll("\\", ""))
      expect(text).toContain(names.find((name) => !/^(?:dark|group(?:\/.*)?)$/.test(name)))
    }
  }, 60_000)
})

/** Each `url()` that the web server would look for and not find: with one, every screen answers 500. */
function lostFiles(css: CssRoot, root: string): string[] {
  const lost = new Set<string>()
  css.walkDecls(({ value }) => {
    for (const [, , address] of value.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)) {
      if (/^(?:#|data:|(?:https?:)?\/\/)/.test(address)) continue
      const file = address.replace(/[?#].*$/, "")
      if (!existsSync(file.startsWith("/") ? join(root, "public", file) : resolve(root, "app", file))) lost.add(address)
    }
  })
  return [...lost]
}

// Real case: the test words `bg-[url(x)_0_1px]` became a style, and a new app looked for a file "x".
describe.each([
  "app/globals.css",
])("a word in a test never becomes a style in %s", (path) => {
  const source = readFileSync(path, "utf8")

  it("names only files that exist, with the real sources", async () => {
    const { root } = await postcss([tailwind({ base: process.cwd(), optimize: false })])
      .process(source, { from: resolve("app/globals.css") })
    expect(lostFiles(root, process.cwd())).toEqual([])
    // The Block editor reads these two at run time. No class of a shipped block has to use them.
    for (const name of ["--spacing-stack:", "--spacing-section:"]) expect(root.toString()).toContain(name)
  }, 60_000)

  it("reads no test and no test data, and still reads a block of any name", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "formulacms-css-tests-")))
    try {
      const tests = ["app/(core)", "lib/deep/er", "components/blocks", "convex/lib", "site/blocks"].flatMap((folder) =>
        ["a.test.tsx", "a.node.test.ts", "a.spec.ts", "a.testFixtures.json", "__fixtures__/a.tsx"]
          .map((name) => `${folder}/${name}`))
      const others = ["a.test.ts", "aTestHelpers.ts", "app/(sim)/block-sim/[type]/sim-frame-test-support.ts", "components/admin/page-editor/test-helpers/a.tsx", "e2e/a.ts", "fixtures/a.json", "test-utils/a.tsx", "lib/blocks/authoring/code/fixtures/a.html"]
      // Real case: a block with the name "Test helpers" lost its spacing and its colours.
      const blocks = ["contest", "crash-test-support", "e2e", "fixtures", "test-helpers", "test-utils"].flatMap((name) =>
        [`components/blocks/${name}.tsx`, `site/blocks/${name}/renderer.tsx`, `site/content-types/${name}/renderer.tsx`]).sort()
      for (const [index, file] of [...tests, ...others, ...blocks].entries()) {
        mkdirSync(dirname(join(root, file)), { recursive: true })
        writeFileSync(join(root, file), `"bg-[url(${blocks.includes(file) ? file : `lost-${index}`})]"`)
      }
      const css = `@import "${installed.resolve("tailwindcss/index.css")}";\n${(source.match(/@source not [^;]+;/g) ?? []).join("\n")}`
      const result = await postcss([tailwind({ base: root, optimize: false })]).process(css, { from: join(root, "app/globals.css") })
      expect(lostFiles(result.root, root).sort()).toEqual(blocks)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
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
