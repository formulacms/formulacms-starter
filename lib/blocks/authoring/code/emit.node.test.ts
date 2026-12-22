import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { parseBlockSpecJson, previewBlockSpecPersistence } from "../persist"
import { validateRendererBindings } from "../renderer-binding-rule"
import { fromCodeRendererFailure, fromCodeRowKey } from "../renderer-expression-rule"
import { lintRendererSourceText } from "../renderer-source-lint"
import { scaffoldBlock, specToPrimitive } from "../scaffold"
import { rendererNameUses, undefinedRendererNames } from "../style-values"
import { analyseLists, emitBlock, emitBlockForCreate } from "./emit"
import { gallery, team } from "./fixtures/tailblocks"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import type { TreeNode } from "./tree"

// Round B: every generated root carries paint containment. Compare the rest unchanged.
const bare = (body: string) => body.replace(/^<section className="contain-paint">/, "<section>")
  .replace(/^(<section className="[^"]*) contain-paint"/, '$1"')

const identity = { type: "pasted-example", label: "Pasted example" }

function shape(node: TreeNode): unknown {
  if (node.kind === "text") return node.value
  return [node.tag, Object.fromEntries(node.attrs.map((a) => [a.name, a.value])), node.children.map(shape)]
}

function declarations(css: string) {
  return new Map([...css.matchAll(/  (--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]))
}

const card = '<section class="bg-card"><p class="text-gray-600">A card</p></section>'
const wrapper = '[data-block="pasted-example"]'
const lightWrapper = wrapper + ":not(:where(.dark *))"
const headingStyle = (classes: string) =>
  emitBlock(parseBlockHtml(`<section><h2 class="${classes}">Heading</h2></section>`), identity)

it("keeps layout and font in both themes and scopes only pasted colours for a dark heading", () => {
  const { asPasted, replacements } = headingStyle("dark:text-neutral-200")
  const shared = [
    `${wrapper} {`,
    "  --public-block-padding: 0;",
    "  --block-border-colour: currentColor;",
    ...replacements.map(({ name, stock }) => `  ${name}: ${stock};`),
    "  font-family: var(--pasted-example-base-font);",
    "}",
  ].join("\n")
  const [base, colours] = asPasted.split(`\n${lightWrapper} {\n`)
  expect(base).toBe(shared)
  const lines = colours!.trimEnd().split("\n")
  expect(lines.shift()).toBe("  color-scheme: light;")
  expect(lines.splice(-3)).toEqual([
    "  color: var(--pasted-example-base-text);",
    "  background-color: var(--pasted-example-base-background);",
    "}",
  ])
  expect(lines.length).toBeGreaterThan(0)
  for (const line of lines) expect(line).toMatch(/^  --([\w-]+): var\(--fc-light-\1\);$/)
  expect(asPasted.replace(`}\n${lightWrapper} {\n`, "")).toBe(headingStyle("").asPasted)
})

it("keeps the grey card's light wrapper in both themes", () => {
  const { asPasted } = emitBlock(parseBlockHtml(card), identity)
  expect(asPasted.startsWith(wrapper + " {")).toBe(true)
  expect(asPasted).toBe(headingStyle("").asPasted)
})

it("emits the same site design for the grey card and the dark heading", () => {
  expect(headingStyle("dark:text-neutral-200").siteStyles).toBe(emitBlock(parseBlockHtml(card), identity).siteStyles)
})

it("counts only retained dark variants, including stacked variants", () => {
  for (const token of ["md:dark:text-white", "dark:hover:bg-neutral-700"]) {
    expect(headingStyle(token).asPasted, token).toBe(headingStyle("dark:text-neutral-200").asPasted)
  }
  for (const token of ["text-darkblue", "dark", "hover:dark", "bg-[dark:red]", "dark:bg-[var(--owner)]"]) {
    expect(headingStyle(token).asPasted, token).toBe(headingStyle("").asPasted)
  }
  const dropped = parseBlockHtml('<section>See <a class="dark:text-white">more</a></section>')
  expect(emitBlock(dropped, identity).asPasted).toBe(headingStyle("").asPasted)
})

it("keeps pasted cards and every inline site colour light without changing site design", async () => {
  const tree = parseBlockHtml(card)
  const { asPasted, siteStyles, rendererBody } = emitBlock(tree, identity)
  expect(rendererBody).toContain("bg-card")
  expect(rendererBody).toContain("text-gray-600")
  expect(asPasted).toContain("  color-scheme: light;")
  expect(asPasted).toContain("  --card: var(--fc-light-card);")
  expect(asPasted).toContain("  background-color: var(--pasted-example-base-background);")
  expect(siteStyles).toBe(`[data-block="pasted-example"] {
  --public-block-padding: 0;
  --block-border-colour: currentColor;
  --pasted-example-base-font: var(--font-sans);
  font-family: var(--pasted-example-base-font);
}
`)

  const css = readFileSync("app/globals.css", "utf8")
  const installed = createRequire(import.meta.url)
  const postcss = createRequire(installed.resolve("@tailwindcss/postcss"))("postcss")
  const { default: config } = await import("../../../../postcss.config.mjs")
  const plugin = installed(Object.keys(config.plugins)[0]!)
  async function compile(input: string) {
    return declarations((await postcss([plugin]).process(input, { from: undefined })).css)
  }

  const references = [
    ["var( --background )", "var( --fc-light-background )"],
    ["var(--background)", "var(--fc-light-background)"],
    ["var(--background, white)", "var(--fc-light-background, white)"],
    ["var(--card, var(--background))", "var(--fc-light-card, var(--fc-light-background))"],
    ["color-mix(in oklch, var(--card) 80%, var(--foreground))",
      "color-mix(in oklch, var(--fc-light-card) 80%, var(--fc-light-foreground))"],
    ["oklch(from var(--brand) l c h / 50%)", "oklch(from var(--fc-light-brand) l c h / 50%)"],
    ["VAR(--background)", "VAR(--fc-light-background)"],
    ["var(\n--background\t)", "var(\n--fc-light-background\t)"],
    ["var(--radius)", "var(--radius)"],
    ["var(--font-sans, var(--card))", "var(--font-sans, var(--fc-light-card))"],
    ["var(--card-foreground)", "var(--fc-light-card-foreground)"],
    ["var(--card-extra)", "var(--card-extra)"],
    ["var(--cardé)", "var(--cardé)"],
    ['"var(--background)"', '"var(--background)"'],
    ["'var(--background)'", "'var(--background)'"],
    ["url(var(--background))", "url(var(--background))"],
    ['URL("var(--background)")', 'URL("var(--background)")'],
    ["var(/*var(--card)*/--brand/**/,)", "var(/*var(--card)*/--fc-light-brand/**/,)"],
    ["--my-var(--card)", "--my-var(--card)"],
    ["var(--Accent)", "var(--fc-light-Accent)"],
    ["var(--CARD)", "var(--CARD)"],
    ["v\\61 r(--\\63 ard)", "v\\61 r(--fc-light-card)"],
  ] as const
  const fixture = await compile(`
@theme inline {
  --color-background: var(--background);
  --color-card-foreground: var(--card-foreground);
  --color-accent: VaR( --Accent );
${references.map((_, i) => `  --color-case-${i}: var(--case-${i});`).join("\n")}
  --color-card: var(--card);
  --color-brand: var(--brand);
  --color-primary: var(--primary);
  --color-foreground: var(--foreground);
  --color-public-mark-foreground: var(--public-mark-foreground);
}
:root {
  --background: white;
  --card-foreground: blue;
  --Accent: gold;
${references.map(([value], i) => `  --case-${i}: ${value};`).join("\n")}
  --card: ivory;
  --foreground: navy;
}
.dark {
  --card: black;
  --foreground: white;
}
[data-public-ui] {
  --brand: teal;
  --primary: var(--brand);
  --public-mark-foreground: var(--foreground);
}
.dark [data-public-ui] {
  --brand: cyan;
}
`)
  expect(fixture.get("--fc-light-card")).toBe("ivory")
  expect(fixture.get("--fc-light-brand")).toBe("teal")
  expect(fixture.get("--fc-light-primary")).toBe("var(--fc-light-brand)")
  expect(fixture.get("--fc-light-public-mark-foreground")).toBe("var(--fc-light-foreground)")
  references.forEach(([value, expected], i) => {
    expect.soft(fixture.get(`--fc-light-case-${i}`), JSON.stringify(value)).toBe(expected)
  })
  expect.soft(fixture.get("--fc-light-Accent")).toBe("gold")

  const aliases = await compile(css)
  const pasted = declarations(asPasted)
  for (const [, role] of css.matchAll(/--color-[\w-]+: var\(--([\w-]+)\);/g)) {
    expect(aliases.has(`--fc-light-${role}`), role).toBe(true)
    expect(pasted.get(`--${role}`)).toBe(`var(--fc-light-${role})`)
  }
})

describe.each([
  { label: "Team", source: team, count: 29, images: 9 },
  { label: "Gallery", source: gallery, count: 8, images: 6 },
])("$label", ({ label, source, count, images }) => {
  const tree = parseBlockTsx(source)
  const output = emitBlock(tree, { type: `pasted-${label.toLowerCase()}`, label })
  const { spec, rendererBody, asPasted, siteStyles, replacements } = output

  it("round-trips the tree through required fields and passes the dry run", async () => {
    expect(output.warnings).toEqual(tree.warnings)
    expect(tree.warnings.map((w) => w.code)).toEqual(Array(images).fill("removed-attribute"))
    const fields = spec.primary.fields
    const sample = spec.preview!.primary as Record<string, string | { alt: string }>
    const names = Object.keys(fields)
    expect(names).toHaveLength(count)
    expect(names.slice(0, 3)).toEqual(["heading", "intro", "image1"])
    expect(Object.keys(sample)).toEqual(names)
    expect(emitBlock(tree, spec).rendererBody).toBe(rendererBody)
    const bound: string[] = []
    let body = bare(rendererBody).replace(/<(Text|RichText|KitImage) ([^>]+)\/>/g, (_, host, props: string) => {
      const name = /fieldPath="primary\.(\w+)"/.exec(props)![1]
      bound.push(name)
      const field = fields[name]
      expect(field.optional).toBeFalsy()
      const style = / className="[^"]*"/.exec(props)?.[0] ?? ""
      const value = sample[name]
      if (host === "KitImage") {
        expect(field.kind).toBe("image")
        expect(typeof value).toBe("object")
        return `<img alt="${(value as { alt: string }).alt}"${style} />`
      }
      expect(typeof value).toBe("string")
      let tag = "p"
      if (host === "RichText") {
        const first = name === "heading"
        expect(field).toMatchObject({ kind: "richText", config: {
          contract: "title",
          heading: first ? { role: "blockTitle" } : { role: "itemTitle", parent: "primary.heading" },
        } })
        tag = first ? "h1" : "h2"
      } else {
        expect(field.kind).toBe("text")
        tag = /as="(\w+)"/.exec(props)![1]
      }
      return `<${tag}${style}>${value}</${tag}>`
    })
    expect(bound).toEqual(names)
    for (const { name, pastedClass } of replacements)
      body = body.replaceAll(`${pastedClass.split("-")[0]}-(${name})`, pastedClass)
    // Pin the twin on each original element, including the repeated Team cards.
    const expected = source.replace(/className="([^"]+)"/g, (_, classes: string) => {
      const twin = classes.includes("text-gray-900") ? "text-foreground"
        : classes.includes("bg-gray-100") ? "bg-muted"
        : /text-gray-[56]00/.test(classes) ? "text-muted-foreground" : null
      return twin ? `className="${classes} dark:${twin}"` : `className="${classes}"`
    })
    const restored = parseBlockTsx(body)
    expect(restored.warnings).toEqual([])
    expect(restored.roots.map(shape)).toEqual(parseBlockTsx(expected).roots.map(shape))
    const dry = await previewBlockSpecPersistence(spec, { rendererBody, styleSource: asPasted })
    expect(dry.conflicts).toEqual([])
    expect(dry.unrenderedFields).toEqual([])
    expect(dry.rendererBody).toBe(rendererBody)
    expect(await emitBlockForCreate(tree, spec)).toEqual({ ...output, creatable: true })
  })

  it("sets one stock theme value per distinct replacement", () => {
    const values = declarations(asPasted)
    for (const [key, value] of values) if (value.startsWith("var(--fc-light-")) values.delete(key)
    values.delete("--public-block-padding")
    expect(values.get("--block-border-colour")).toBe("currentColor")
    values.delete("--block-border-colour")
    const stock = new Map()
    expect(asPasted).toContain(`[data-block="${spec.type}"]`)
    expect(asPasted).not.toMatch(/var\(--(?:font|radius|foreground|muted|border)/)
    expect(asPasted).toContain(`[data-block="${spec.type}"]:not(:where(.dark *))`)
    stock.set("stock black text", "#000")
    stock.set("stock white background", "#fff")
    stock.set("stock Tailwind font", expect.stringMatching(/^-apple-system, BlinkMacSystemFont/))
    expect(asPasted).toContain(`font-family: var(--${spec.type}-base-font)`)
    expect(values.size).toBe(3)
    expect(replacements).toHaveLength(values.size)
    expect(new Set(replacements.map((r) => r.pastedClass)).size).toBe(values.size)
    for (const { name, pastedClass } of replacements) {
      expect(name.startsWith(`--${spec.type}-`)).toBe(true)
      expect(values.get(name)).toEqual(stock.get(pastedClass))
    }
  })

  it("reports every site substitution at its original class attribute", () => {
    const values = declarations(siteStyles)
    const expected = new Map([
      ["text-gray-600", "--muted-foreground"], ["text-gray-900", "--foreground"],
      ["bg-gray-100", "--muted"], ["border-gray-200", "--border"],
      ["text-gray-500", "--muted-foreground"], ["rounded-lg", "--radius"],
      ["stock Tailwind font", "--font-sans"],
      ["stock black text", "inherit"], ["stock white background", "transparent"],
    ])
    const stockNames = [...declarations(asPasted)]
      .filter(([, value]) => !value.startsWith("var(--fc-light-"))
      .map(([key]) => key)
    expect([...values.keys()]).toEqual(stockNames.filter(name =>
      name !== `--${spec.type}-base-text` && name !== `--${spec.type}-base-background`))
    for (const { pastedClass, name, site, uses } of replacements) {
      expect(site).toBe(expected.get(pastedClass))
      if (site === "inherit" || site === "transparent") expect(values.has(name)).toBe(false)
      else expect(values.get(name)).toBe(`var(${site})`)
      if (pastedClass.startsWith("stock ")) {
        expect(uses).toEqual([{ tag: "section", range: tree.roots[0].range }])
        continue
      }
      expect(uses.map(({ range }) => range.start)).toEqual(
        [...source.matchAll(/className="[^"]+"/g)].filter((m) => m[0].includes(pastedClass)).map((m) => m.index))
    }
  })

  it("passes renderer lint, name resolution and factory bindings", () => {
    const rendererSource = checkCreate(output)
    expect(rendererNameUses(rendererSource)).toHaveLength(replacements.filter(r => !r.pastedClass.startsWith("stock ")).flatMap((r) => r.uses).length)
  })
})

it("keeps HTML colours, variants and opacity without site substitutions", () => {
  const tree = parseBlockHtml('<section class="bg-black border-blue-500"><p class="text-white md:text-blue-500/80">Hi</p></section>')
  const result = emitBlock(tree, identity)
  expect(result.replacements.map((r) => r.site)).toEqual(["--font-sans", "inherit", "transparent"])
  expect(result.rendererBody).toContain("bg-black border-blue-500")
  expect(result.rendererBody).toContain("text-white md:text-blue-500/80")
  expect(result.spec.preview?.primary).toEqual({ intro: "Hi" })
})

it("keeps located parser warnings and emits the remaining fields", () => {
  const source = '<section><label>Go</label><svg><path d="m9 18 6-6-6-6" /></svg><p className={props.style}>Safe</p></section>'
  const result = emitBlock(parseBlockTsx(source), identity)
  expect(result.warnings.map(({ range }) => source.slice(range.start, range.end)))
    .toEqual(["<label>", "className={props.style}"])
  expect(result.rendererBody).not.toMatch(/label|props/)
  expect(result.rendererBody).toContain("<svg>")
  expect(Object.values(result.spec.preview!.primary as object)).toContain("Safe")
})

it("locates unsupported HTML and keeps unsafe attribute contents out of the body", () => {
  const source = '<section><ul><li>List</li></ul><p style="color:red" class="grid &quot;bad">Safe</p></section>'
  const result = emitBlock(parseBlockHtml(source), identity)
  expect(result.warnings.map((w) => w.code)).toEqual([
    "unsupported-attribute", "unsupported-class",
  ])
  // A one-item list is now a block list of one row.
  expect(result.rendererBody).toContain("<ul>{Array.isArray(primary.list1) && primary.list1.map((item0, index0) => (<li key={")
  expect(result.rendererBody).toContain("<Text fields={fields} fieldPath={`primary.list1[${index0}].text`} ctx={ctx} as=\"span\" />")
  expect(result.rendererBody).toContain('className="grid"')
  expect(result.rendererBody).not.toMatch(/bad|red/)
})

function checkCreate(output: ReturnType<typeof emitBlock>) {
  const { spec, rendererBody, asPasted, siteStyles } = output
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
  expect(lintRendererSourceText(rendererSource).failures).toEqual([])
  for (const css of [asPasted, siteStyles])
    expect(undefinedRendererNames(rendererSource, new Set(declarations(css).keys()))).toEqual([])
  expect(validateRendererBindings(rendererSource, spec.type, { primary: specToPrimitive(spec.primary), coverage: spec.coverage }, true)).toEqual([])
  return rendererSource
}

describe("neutral colours through Create", () => {
  async function create(content: string) {
    const result = await emitBlockForCreate(parseBlockHtml(`<section>${content}</section>`), identity)
    expect(result.creatable, result.reason).toBe(true)
    checkCreate(result)
    return result
  }

  it.each(["gray", "slate", "zinc", "neutral", "stone"])("R4 keeps every %s shade before its base and hover twins", async family => {
    const rows = [
      ...[50, 100, 200, 300].map(n => [`bg-${family}-${n}`, "bg-muted"]),
      ...[400, 500, 600].map(n => [`text-${family}-${n}`, "text-muted-foreground"]),
      ...[700, 800, 900, 950].map(n => [`text-${family}-${n}`, "text-foreground"]),
    ]
    const result = await create(rows.map(([token]) => `<p class="${token} hover:${token}">Offer</p>`).join(""))
    expect([...bare(result.rendererBody).matchAll(/className="([^"]+)"/g)].map(m => m[1])).toEqual(
      rows.map(([token, twin]) => `${token} hover:${token} dark:${twin} dark:hover:${twin}`))
  })

  it("adapts the white HyperUI slate link and leaves the indigo link alone", async () => {
    const slate = "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900"
    const indigo = "bg-indigo-600 text-white hover:bg-indigo-700"
    const result = await create(`<a class="${slate}">Learn more</a><a class="${indigo}">Start</a>`)
    expect(result.rendererBody).toContain(`className="${slate} dark:bg-background dark:text-foreground dark:hover:bg-muted dark:hover:text-foreground"`)
    expect(result.rendererBody).toContain(`className="${indigo}"`)
    expect(result.asPasted).toContain(lightWrapper)
  })

  const intro = '<Text fields={fields} fieldPath="primary.intro" ctx={ctx} as="p" />'

  it.each(["dark:bg-black", "md:dark:bg-black", "dark:hover:bg-black", "group-hover:dark:bg-black"])(
    "R2 respects a later %s across the whole paste", async token => {
      const html = `<div class="bg-white"></div><div class="${token}"></div>`
      const result = await create("<p>Palette</p>" + html)
      expect(bare(result.rendererBody)).toBe(`<section>${intro}${html.replaceAll("class=", "className=")}</section>`)
      expect(result.asPasted).toBe(headingStyle("dark:text-neutral-200").asPasted)
    })

  it("R2 preserves the original light output beneath a pasted dark ancestor", async () => {
    const tree = parseBlockHtml('<section class="dark"><div class="bg-white text-black">Learn more</div></section>')
    const result = await emitBlockForCreate(tree, identity)
    expect(result.creatable).toBe(true)
    checkCreate(result)
    expect(bare(result.rendererBody)).toBe('<section className="dark"><Text fields={fields} fieldPath="primary.intro" ctx={ctx} as="div" className="bg-white text-black" /></section>')
    expect(result.asPasted).toBe(headingStyle("text-indigo-500").asPasted)
  })

  it.each(["[.dark_&]:bg-black", "[&:is(.dark_*)]:bg-black"])(
    "R2 honours %s without relaxing the arbitrary class filter", async token => {
      const result = await create(`<p>Palette</p><div class="bg-white ${token}"></div>`)
      expect(bare(result.rendererBody)).toBe(`<section>${intro}<div className="bg-white"></div></section>`)
      expect(result.asPasted).toBe(headingStyle("text-indigo-500").asPasted)
    })

  it.each(["data-mode", "data-theme"])("R2 honours retained %s on a button label", async name => {
    const result = await create(`<button class="bg-white"><span ${name}="dark">Buy</span></button>`)
    expect(result.rendererBody).toContain(`<span ${name}="dark">`)
    expect(result.rendererBody).not.toContain("dark:bg-background")
    expect(result.asPasted).toBe(headingStyle("text-indigo-500").asPasted)
  })

  it("R2 ignores discarded metadata and unrelated dark-prefixed selectors", async () => {
    const result = await create('<p data-theme="dark" class="bg-white [.dark-card_&]:p-4">Offer</p>')
    expect(result.rendererBody).toContain('className="bg-white dark:bg-background"')
    expect(result.asPasted).toContain(lightWrapper)
  })

  it("R3 protects panels through classless ancestors and nested white cards but adapts a sibling", async () => {
    const panels = ["bg-indigo-500", "bg-black", "bg-linear-to-r from-red-500 to-blue-500",
      "bg-stone-400/50", "bg-inverse", "bg-plain/10", "bg-[#abc]", "bg-white bg-gray-50"]
    const cards = panels.map(bg => `<div class="${bg} text-black"><div><p class="bg-white text-gray-500">Sale</p></div></div>`).join("")
    const sibling = "bg-transparent bg-cover md:bg-white hover:bg-red-500 text-black hover:text-black"
    const result = await create(cards + `<p class="${sibling}">Details</p>`)
    expect(result.rendererBody.match(/dark:[^ "]+/g)).toEqual(["dark:text-foreground", "dark:hover:text-foreground"])
    expect(result.rendererBody).toContain(`className="${sibling} dark:text-foreground dark:hover:text-foreground"`)
  })

  it("R4 skips unsupported forms and cancels conflicting text twins only in their state", async () => {
    const skip = "text-white text-gray-300 md:bg-white group-hover:text-black text-zinc-600! bg-white/50 border-gray-200"
    const conflict = "text-slate-900 text-gray-500 hover:text-black hover:text-gray-800"
    const result = await create(`<p class="${skip}">Label</p><p class="${conflict}">Price</p>`)
    expect(result.rendererBody).toContain(`className="${skip}"`)
    expect(result.rendererBody).toContain(`className="${conflict} dark:hover:text-foreground"`)
  })

  it("R5 preserves the original renderer and light wrapper for accent colours alone", async () => {
    const result = await create('<div class="bg-indigo-500 text-blue-100"><p>Sale</p></div>')
    expect(bare(result.rendererBody)).toBe(`<section><div className="bg-indigo-500 text-blue-100">${intro}</div></section>`)
    expect(result.asPasted).toBe(headingStyle("").asPasted)
  })

  // Round B: no renderer size budget, so a large grid always gets its dark twins.
  it("R5 adds every dark twin to a renderer above the former 12,000 budget", async () => {
    const tile = '<div class="bg-white rounded-lg border border-gray-200"></div>'
    const original = tile.replace("class=", "className=")
    const adapted = original.replace('">', ' dark:bg-background">')
    const grid = "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 mx-auto max-w-6xl py-10"
    const wrap = (tiles: string) => `<section>${intro}<div className="${grid}">${tiles}</div></section>`
    const result = await create(`<p>Palette</p><div class="${grid}">${tile.repeat(139)}</div>`)
    expect(result.rendererBody.length).toBeGreaterThan(12_000)
    expect(bare(result.rendererBody)).toBe(wrap(adapted.repeat(139)))
    expect(result.asPasted).toBe(headingStyle("dark:text-white").asPasted)
  })
})

it("preserves visible spacing across inline children, wrappers and roots", () => {
  for (const [source, expected] of [
    ["<p><span>New</span> <span>York</span></p>", "New York"],
    ["<p><span>New</span>\n    <span>York</span></p>", "New York"],
    ["<p><span>New</span><span>York</span></p>", "NewYork"],
    ["<span>New</span> <span>York</span>", "New York"],
    ["<p>  Hello <b>world</b>  </p>", "Hello world"],
    ["<p><b>New</b> <i>York</i></p>", "New York"],
    ["<p><span>New</span>&nbsp;<span>York</span></p>", "New\u00a0York"],
    ["<h2><span>New</span> <span>York</span></h2>", "New York"],
  ] as const) {
    const output = emitBlock(parseBlockHtml(source), identity)
    checkCreate(output)
    const { rendererBody, spec, warnings } = output
    const sample = spec.preview!.primary as Record<string, string>
    const visible = rendererBody.replace(/<Text [^>]*fieldPath="primary\.(\w+)"[^>]*\/>/g,
      (_, key: string) => sample[key]!).replace(/<[^>]+>/g, "")
      .replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "")
    expect.soft(visible, source).toBe(expected)
    if (source.includes("<b>"))
      expect(warnings.some((w) => w.code === "unsupported-element" && source.slice(w.range.start).startsWith("<b>"))).toBe(true)
  }
})

it("names refused classes at their attribute and keeps Create-safe classes and bindings", async () => {
  const refused = ["window", "hover:document", "window:bg-red-500",
    "dangerouslySetInnerHTML", "import", "export", "function", "bad//class"]
  for (const tokens of [[], refused]) {
    const attr = `class="${[...tokens, "grid", "bg-red-500", "w-1/2", "text-red-999", "bg-[#abc]"].join(" ")}"`
    const source = `<section ${attr}><p>Hello</p></section>`
    const output = await emitBlockForCreate(parseBlockHtml(source), identity)
    expect(output.creatable).toBe(true)
    const { rendererBody, spec, warnings, replacements } = output
    expect(warnings).toEqual(tokens.map((className) => ({
      code: "unsupported-class", className, range: { start: 9, end: 9 + attr.length },
    })))
    expect(bare(rendererBody)).toContain('className="grid bg-red-500 w-1/2 text-red-999 bg-[#abc]"')
    expect(replacements).toHaveLength(3)
    checkCreate(output)
    const dry = await previewBlockSpecPersistence(spec, { rendererBody })
    expect(dry.rendererBody).toBe(rendererBody)
  }
})

it("warns on unclosed, empty and text-only pastes and retains recoverable content", () => {
  for (const source of ["", "Hello", "<section><span>New</span> <span>York</span>"]) {
    const { warnings, rendererBody, spec } = emitBlock(parseBlockHtml(source), identity)
    expect(warnings.length).toBeGreaterThan(0)
    if (source === "Hello") expect(spec.preview!.primary).toEqual({ intro: "Hello" })
    if (source.startsWith("<section>")) expect(rendererBody).toContain('/> <Text')
  }
})

function directory(count: number) {
  const start = team.indexOf('<div className="p-2 lg:w-1/3')
  const end = team.indexOf('<div className="p-2 lg:w-1/3', start + 1)
  const card = team.slice(start, end)
  expect(card).toContain("Holden Caulfield")
  return parseBlockTsx(`<section><h1>Directory</h1>${card.repeat(count)}</section>`)
}

it("creates a Team directory of 40 cards that the former 12,000 budget refused", async () => {
  const tree = directory(40)
  const result = await emitBlockForCreate(tree, identity)
  const { spec, rendererBody } = result
  expect(Object.keys(spec.primary.fields)).toHaveLength(121)
  expect(rendererBody.length).toBeGreaterThan(12_000)
  expect(rendererBody).toContain('fieldPath="primary.text40"')
  await expect(previewBlockSpecPersistence(spec, { rendererBody })).resolves.toBeDefined()
  expect(result.creatable, result.reason).toBe(true)
})

it("accepts a smaller Team directory with both looks intact", async () => {
  const tree = directory(12)
  const result = await emitBlockForCreate(tree, identity)
  checkCreate(result)
  expect(result.creatable).toBe(true)
  expect(result).toMatchObject(emitBlock(tree, identity))
})

it("keeps bracketed copy literal while rejecting malformed title documents", async () => {
  const tree = parseBlockHtml("<section><h2>[Updates] News</h2></section>")
  const result = await emitBlockForCreate(tree, identity)
  expect(result.creatable).toBe(true)
  const spec = JSON.parse(JSON.stringify(result.spec))
  expect(JSON.parse(spec.preview.primary.heading).content[0].content[0].text).toBe("[Updates] News")
  spec.preview.primary.heading = "[Updates] News"
  expect(() => parseBlockSpecJson(JSON.stringify(spec))).toThrow("preview.primary.heading")
})

it.each([
  ['<p class="whitespace-pre-line">', "</p>", "\n"],
  ['<p class="whitespace-pre-wrap">', "</p>", "   "],
  ['<div class="whitespace-pre"><p>', "</p></div>", " \n  "],
  ['<p class="md:whitespace-pre-line">', "</p>", "\n"],
  ['<p class="whitespace-break-spaces">', "</p>", " \t  "],
  ["<pre>", "</pre>", "\n\n"],
])("retains parsed whitespace between inline hosts under %s", async (open, close, space) => {
  const tree = parseBlockHtml(`<section>${open}<span>New</span>${space}<span>York</span>${close}</section>`)
  const result = await emitBlockForCreate(tree, identity)
  expect(result.rendererBody).toContain(`/>{${JSON.stringify(space)}}<Text`)
  expect(result.creatable).toBe(true)
  expect(result.warnings).toEqual([])
  expect(result.spec.preview!.primary).toEqual({ intro: "New", text2: "York" })
  checkCreate(result)
})

it("lets normal mode reset inherited preservation without changing adjacent siblings", () => {
  const pair = "<span>New</span>\n  <span>York</span>"
  const tree = parseBlockHtml(`<section class="whitespace-pre"><p class="whitespace-normal">${pair}</p>${pair}</section>`)
  const { rendererBody } = emitBlock(tree, identity)
  expect(rendererBody).toContain('/> <Text')
  expect(rendererBody).toContain('/>{"\\n  "}<Text')
})

it("locates line breaks a kit title cannot keep and preserves multiline Text samples", () => {
  const value = "First  line\nNext"
  const source = `<section class="whitespace-pre-line"><h2>${value}</h2><p>${value}</p></section>`
  const result = emitBlock(parseBlockHtml(source), identity)
  expect(result.spec.preview!.primary).toEqual({ heading: value, intro: value })
  const start = source.indexOf(value)
  expect(result.warnings).toEqual([expect.objectContaining({
    code: "title-line-breaks", range: { start, end: start + value.length },
    message: expect.stringMatching(/line breaks/i),
  })])
})

it.each([{ ...identity, label: " " }, { ...identity, type: "Bad type" }, { ...identity, type: "bad--type" }])(
  "refuses Team with Create's reason for %j", async (input) => {
    const result = await emitBlockForCreate(parseBlockTsx(team), input)
    expect(result.creatable).toBe(false)
    const message = result.warnings.find((warning) => warning.code === "invalid-spec")?.message
    expect(message).toBeTruthy()
    expect(() => parseBlockSpecJson(JSON.stringify({ ...result.spec, ...input }))).toThrow(message!)
  },
)

it.each([
  parseBlockTsx("<section>\n<p>Broken</section>"),
  parseBlockTsx("items.map(render)"),
  parseBlockHtml("<section><p>Oops"),
  parseBlockHtml("<script>ignored()</script>"),
  parseBlockHtml("  "),
])("refuses malformed or unadaptable section %# with a located explanation", async (tree) => {
  const result = await emitBlockForCreate(tree, identity)
  expect(result.creatable).toBe(false)
  expect(result.warnings).toContainEqual(expect.objectContaining({
    message: expect.stringMatching(/section|syntax/i),
    range: expect.objectContaining({ start: expect.any(Number) }),
  }))
})

it("keeps families, corners and palette colours verbatim through Create", async () => {
  const kept = "font-sans md:font-mono rounded-t-sm hover:rounded-2xl! rounded text-blue-600 bg-gray-100 text-white font-medium font-serif title-font rounded-full rounded-none rounded-xs grid gap-2"
  const result = await emitBlockForCreate(parseBlockHtml(`<section class="${kept}">Hi</section>`), identity)
  expect(result.creatable).toBe(true)
  expect(result.rendererBody).toContain(kept)
  expect(result.rendererBody + result.siteStyles + result.asPasted).not.toMatch(/--pasted-example-(colour|radius|font)-\d/)
  checkCreate(result)
})

it.each([{ emit: emitBlock }, { emit: emitBlockForCreate }])("bounds both names with $emit.name", async ({ emit }) => {
  const tree = parseBlockTsx(team)
  const limit = "a".repeat(80)
  for (const key of ["type", "label"] as const) {
    const result = await emit(tree, { ...identity, [key]: limit + "a" })
    expect(result).toMatchObject({
      creatable: false, asPasted: "", siteStyles: "", rendererBody: "", replacements: [],
      reason: `Invalid block operation: ${key === "type" ? "code name" : key} must be 80 characters or less`,
    })
  }
  const accepted = await emit(tree, { type: limit, label: ` ${limit} ` })
  expect(accepted.spec.label).toBe(limit)
  expect(accepted.asPasted).toContain(limit)
})

// Reduced Preline Features pastes. A background URL stays outside the class grammar.
it("keeps the p4 card height and dark paint while naming the dropped background", async () => {
  const background = "bg-[url('https://images.unsplash.com/photo-1665686374006-b8f04cf62d57')]"
  const tree = parseBlockHtml(`<div class="min-h-[35vh] md:min-h-[75vh] ${background} relative rounded-xl">
    <div class="absolute bottom-0"><div class="bg-white dark:bg-neutral-800 rounded-lg">Card</div></div>
  </div>`)
  const result = await emitBlockForCreate(tree, identity)
  expect(result.creatable, result.reason).toBe(true)
  expect(result.rendererBody).toContain("min-h-[35vh] md:min-h-[75vh] relative rounded-xl")
  expect(result.rendererBody).toContain("bg-white dark:bg-neutral-800 rounded-lg")
  expect(result.rendererBody).not.toContain(background)
  expect(result.warnings).toContainEqual(expect.objectContaining({ code: "unsupported-class", className: background }))
  checkCreate(result)
})

it("keeps Preline ratios until Create writes their stock equivalents", async () => {
  for (const [tree, ratio] of [
    [parseBlockTsx('<div className="aspect-[16/7]"><p className="text-gray-500 dark:text-neutral-400">Features</p></div>'), "16/7"],
    [parseBlockHtml('<div class="aspect-[16/9] lg:aspect-auto"><div class="after:-translate-x-[0.5px]">Steps</div></div>'), "16/9"],
  ] as const) {
    const raw = emitBlock(tree, identity)
    expect(raw.rendererBody).toContain(`aspect-[${ratio}]`)
    const result = await emitBlockForCreate(tree, identity)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toBe(raw.rendererBody.replace(`aspect-[${ratio}]`, `aspect-${ratio}`))
    expect(result.rendererBody).toContain(ratio === "16/9" ? "after:-translate-x-[0.5px]" : "dark:text-neutral-400")
    checkCreate(result)
  }
})

it("guards KC-1, KC-2 and KC-8 literal classes and names refusals including a second alpha slash through Create", async () => {
  const kept = [
    "ring-indigo-500 divide-gray-200 dark:ring-[#abc] divide-[#334455]",
    "bg-linear-to-r from-indigo-500 via-purple-500 to-pink-500",
    "dark:from-[#123456] via-[#abc] dark:to-[#fedcba]",
    "@container @md:flex", "@container/card @min-md/card:flex @max-lg:hidden",
    "bg-[#1e293b] text-[16px]", "skew-x-[28deg]", "dark:bg-[oklch(40%_0.2_20deg)]",
    "dark:text-neutral-400", "@min-md:flex", "@max-md:hidden", "@md/card:flex",
    "min-h-[35vh]", "md:min-h-[75vh]", "w-[1.5rem]", "w-[.5em]", "w-[12dvw]",
    "opacity-[0.5]", "w-[75%]", "bg-[#abc]", "bg-[#abcd]", "bg-[#1e293bff]",
    "bg-[rgb(255_0_0/50%)]", "bg-[rgba(1,2,3,0.5)]", "bg-[hsl(210_50%_50%)]",
    "bg-[hsla(210,50%,50%,.5)]", "bg-[oklch(40%_0.2_20deg)]", "bg-[oklab(50%_0_0)]",
    "rotate-[28deg]", "skew-y-[28deg]", "after:-translate-x-[0.5px]",
    "text-white", "border-black", "text-blue-600",
  ]
  // Tailwind scans test files, so assemble the local URL class only at runtime.
  const backgroundUrl = ["bg-[", "url(x)]"].join("")
  const refused = [
    "[&>p]:mt-2", backgroundUrl, "[--x:1px]", "w-[var(--x)]", "w-[calc(100%-1rem)]",
    "min-[400px]:flex", "data-[x]:hidden", "@[400px]:grid", "text-[rgb(var(--x))]",
    "w-[16/9]", "w-[28deg]",
    "bg-[rgb(255_0_0/0.5/0.5)]", "bg-[rgb(255_0_0//50%)]", "bg-[#abc/def]", "aspect-[16/9/2]",
    "bg-[rgb(/50%)]", "bg-[rgb(255_0_0/)]",
  ]
  for (const token of [...kept, ...refused]) {
    const tree = parseBlockHtml(`<section class="${token}">Sample</section>`)
    const result = await emitBlockForCreate(tree, identity)
    expect(result.creatable, token).toBe(true)
    if (kept.includes(token)) {
      expect(bare(result.rendererBody)).toContain(`className="${token}"`)
      expect(result.warnings).toEqual([])
    } else {
      expect(result.rendererBody).not.toContain(token)
      expect(result.warnings).toEqual([expect.objectContaining({ code: "unsupported-class", className: token })])
    }
    checkCreate(result)
  }
})

// Lists unit 1 (release 0.5.4): the shared fold of pasted ul and ol lists.
describe("list fold: pasted ul and ol lists", () => {
  const item = (title: string, text: string, extra = "") =>
    `<li class="flex gap-3${extra}"><h3 class="font-semibold">${title}</h3><p class="text-gray-600">${text}</p></li>`
  const features = (items: string, before = '<h2 class="text-3xl">Features</h2>') =>
    `<section class="py-12">${before}<ul class="mt-6 space-y-4">\n  ${items}\n</ul></section>`
  const three = features(item("Fast", "Loads quickly.") + item("Safe", "Checks every paste.") + item("Simple", "One place to edit."))
  const outcome = (tree: Parameters<typeof analyseLists>[0]) => analyseLists(tree)!.lists.map(plan =>
    plan.accepted ? { name: plan.name, rows: plan.rows.map(row => row.sample) } : plan.reason)
  const rowNames = (tree: Parameters<typeof analyseLists>[0]) => analyseLists(tree)!.lists.map(plan =>
    plan.accepted ? Object.keys(plan.rows[0]!.fields) : [])

  it("a site owner's ul of three same-shape items is one list of three rows", () => {
    const tree = parseBlockHtml(three)
    expect(outcome(tree)).toEqual([{ name: "list1", rows: [
      { title: "Fast", text: "Loads quickly." },
      { title: "Safe", text: "Checks every paste." },
      { title: "Simple", text: "One place to edit." },
    ] }])
    const [plan] = analyseLists(tree)!.lists
    if (!plan?.accepted) throw new Error("expected a list")
    expect(plan.rows[0]!.markup).toBe('<li className="flex gap-3">' +
      '<RichText fields={fields} fieldPath={`primary.list1[${index0}].title`} ctx={ctx} className="font-semibold" />' +
      '<Text fields={fields} fieldPath={`primary.list1[${index0}].text`} ctx={ctx} as="p" className="text-gray-600" /></li>')
    expect(plan.rows[0]!.fields.title).toEqual({ kind: "richText", config: { contract: "title",
      heading: { role: "itemTitle", parent: "primary.heading" } } })
    // The block holds the section title and one list, not one fixed field per item.
    expect(Object.keys(emitBlock(tree, identity).spec.primary.fields)).toEqual(["heading", "list1"])
  })

  it("the same list as literal TSX gives the same rows, without the pasted keys", () => {
    const tsx = three.replaceAll("class=", "className=").replace(/<li /g, (_, i) => `<li key="k${i}" `)
    const [html] = analyseLists(parseBlockHtml(three))!.lists
    const [jsx] = analyseLists(parseBlockTsx(tsx))!.lists
    if (!html?.accepted || !jsx?.accepted) throw new Error("expected lists")
    expect(jsx.rows).toEqual(html.rows)
    expect(jsx.rows.map(row => row.markup).join("")).not.toMatch(/key|k\d/)
  })

  it("one item is a list of one row", () => {
    expect(outcome(parseBlockHtml('<section><ol class="list-decimal"><li>Only step</li></ol></section>')))
      .toEqual([{ name: "list1", rows: [{ text: "Only step" }] }])
  })

  it("items with a picture each keep the alt as row data and never the address", () => {
    const person = (name: string) => `<li class="flex"><img class="size-16" src="https://placehold.co/64x64?secret=1" alt="${name}"><p>${name}</p></li>`
    const tree = parseBlockHtml(`<section><ul>${person("Ada")}${person("Grace")}</ul></section>`)
    expect(rowNames(tree)).toEqual([["image1", "text"]])
    const [plan] = analyseLists(tree)!.lists
    if (!plan?.accepted) throw new Error("expected a list")
    expect(plan.rows.map(row => (row.sample.image1 as { alt: string }).alt)).toEqual(["Ada", "Grace"])
    expect(JSON.stringify(plan.rows.map(row => row.sample))).not.toMatch(/placehold\.co|secret|https/)
    expect(plan.rows[0]!.markup).not.toMatch(/secret|https/)
    expect(plan.rows[0]!.markup).toContain('placeholderNaturalSize="64x64"')
  })

  it("plain bullets and identical checkmark drawings both become one text field per row", () => {
    const check = '<svg class="size-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10l3 3 7-7" /></svg>'
    const bullets = parseBlockHtml("<section><ul><li>One</li><li>Two</li><li>Three</li></ul></section>")
    const checks = parseBlockHtml(`<section><ul>${["One", "Two", "Three"].map(t => `<li class="flex">${check}<span>${t}</span></li>`).join("")}</ul></section>`)
    for (const tree of [bullets, checks]) {
      expect(rowNames(tree)).toEqual([["text"]])
      expect(outcome(tree)).toEqual([{ name: "list1", rows: [{ text: "One" }, { text: "Two" }, { text: "Three" }] }])
    }
    const [plan] = analyseLists(checks)!.lists
    expect(plan?.accepted && plan.rows[0]!.markup).toContain('<svg className="size-5"')
    expect(emitBlock(checks, identity).warnings.map(({ code }) => code)).not.toContain("list-icons-left-out")
  })

  it("forty items stay forty rows, and sibling lists are judged one by one", () => {
    const forty = Array.from({ length: 40 }, (_, i) => `<li>Item ${i + 1}</li>`).join("")
    const [plan] = analyseLists(parseBlockHtml(`<section><ul>${forty}</ul></section>`))!.lists
    expect(plan?.accepted && plan.rows.map(row => row.sample.text)).toEqual(
      Array.from({ length: 40 }, (_, i) => `Item ${i + 1}`))
    const five = Array.from({ length: 5 }, (_, i) => `<ul><li>A${i}</li><li>B${i}</li></ul>`).join("")
    expect(outcome(parseBlockHtml(`<section>${five}</section>`)).map(plan => typeof plan === "string" ? plan : plan.name))
      .toEqual(["list1", "list2", "list3", "list4", "list5"])
    const mixed = '<section><ul><li>A</li><li>B</li></ul><ul><li>A</li><li><p>B</p></li></ul><ol><li>C</li></ol></section>'
    expect(outcome(parseBlockHtml(mixed)).map(plan => typeof plan === "string" ? plan : plan.name))
      .toEqual(["list1", "not-alike", "list2"])
  })

  it("keeps a list fixed, with its own reason, when its items are not the same shape", () => {
    const reason = (items: string, parse = parseBlockHtml) => outcome(parse(`<section><ul>${items}</ul></section>`))
    const tick = (d: string) => `<li class="flex"><svg viewBox="0 0 20 20"><path d="${d}" /></svg><span>Row</span></li>`
    expect(reason("<li><p>A</p></li><li><p>A</p><p>B</p></li>")).toEqual(["not-alike"])
    expect(reason('<li class="p-2">A</li><li class="p-2 bg-indigo-600">B</li>')).toEqual(["classes-differ"])
    // List unit 4: drawings alone no longer keep a list fixed (below); with a class change too, they still do.
    expect(reason(tick("M5 10l3 3 7-7") + tick("M6 6l8 8").replace('class="flex"', 'class="flex p-2"'))).toEqual(["not-alike"])
    // List unit 2: a link stays in its row; one that would lose its destination keeps the list fixed.
    expect(reason('<li>Read <a href="/a">A</a></li><li>Read <a href="/b">B</a></li>')).toEqual(["link-or-button"])
    expect(reason("<li><button>A</button></li><li><button>B</button></li>")).toEqual(["link-or-button"])
    expect(reason("<li>A<ul><li>A1</li></ul></li><li>B<ul><li>B1</li></ul></li>")).toEqual(["list-inside"])
    expect(reason("<li>A</li><p>Not an item</p>")).toEqual(["non-li-child"])
    expect(reason('<li><svg viewBox="0 0 4 4"><path d="M0 0h4" /></svg></li><li><svg viewBox="0 0 4 4"><path d="M0 0h4" /></svg></li>'))
      .toEqual(["decoration-only"])
    // A literal row beside a left-out expression never becomes a one-row list.
    expect(reason("<li>Kept</li>{extra}", parseBlockTsx)).toEqual(["unsupported-expression"])
    expect(reason("<li>Kept</li>{rows.map(row => <li>{row}</li>)}", parseBlockTsx)).toEqual(["unsupported-expression"])
    // An empty list stays static, without a decision.
    expect(reason("")).toEqual([])
  })

  // List unit 4 (owner 2026-12-21, "ok strip for now"): items alike except for their icons.
  const icon = (d: string, more = "") =>
    `<svg class="size-5 text-indigo-600" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="${d}" />${more}</svg>`
  const differing = [icon("M3 3h14v14H3z"), icon("M10 2l8 16H2z"), icon("M4 10h12", '<path d="M10 4v12" />')]
  const iconList = (drawing: (i: number) => string) => '<section><ul class="space-y-4">' +
    ["Push", "Lock", "Sync"].map((text, i) => `<li class="flex gap-x-3">${drawing(i)}<span>${text}</span></li>`).join("") + "</ul></section>"

  it("a list whose items have different icons becomes one list without them, with one warning", async () => {
    // Bare icons, and icons inside a wrapper that would be left empty.
    for (const wrap of [(svg: string) => svg, (svg: string) => `<span class="rounded p-2">${svg}</span>`]) {
      const tree = parseBlockHtml(iconList(i => wrap(differing[i]!)))
      expect(outcome(tree)).toEqual([{ name: "list1", rows: [{ text: "Push" }, { text: "Lock" }, { text: "Sync" }] }])
      const output = await emitBlockForCreate(tree, identity)
      expect(output.creatable, output.reason).toBe(true)
      expect(output.rendererBody).toContain("primary.list1.map((item0, index0)")
      expect(output.rendererBody).not.toMatch(/<svg|rounded/)
      expect(output.warnings.filter(({ code }) => code === "list-icons-left-out")).toHaveLength(1)
      expect(fromCodeRendererFailure(output.rendererBody, output.spec.primary.fields)).toBeUndefined()
      checkCreate(output)
      const dry = await previewBlockSpecPersistence(output.spec, { rendererBody: output.rendererBody })
      expect(dry.rendererBody).toBe(output.rendererBody)
    }
  })

  it("keeps the icon every item shares and leaves out the one that differs", async () => {
    const shared = '<svg class="size-4" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>'
    const tree = parseBlockHtml(iconList(i => differing[i]! + shared))
    const [plan] = analyseLists(tree)!.lists
    if (!plan?.accepted) throw new Error("expected a list")
    expect(plan.rows.map(row => row.markup.match(/<svg/g)?.length)).toEqual([1, 1, 1])
    expect(plan.rows[0]!.markup).toContain('<svg className="size-4"')
    const output = await emitBlockForCreate(tree, identity)
    expect(output.creatable, output.reason).toBe(true)
    expect(output.rendererBody.match(/<svg /g)).toHaveLength(1)
    checkCreate(output)
  })

  it("only the first heading outside every list becomes the block title", () => {
    const title = (source: string) => {
      const { blockTitle } = analyseLists(parseBlockHtml(source))!
      return blockTitle && source.slice(blockTitle.start, blockTitle.end)
    }
    expect(title(three)).toBe('<h2 class="text-3xl">Features</h2>')
    // No section heading: rows keep item titles and no block title is invented.
    const untitled = features(item("Fast", "Loads quickly.") + item("Safe", "Checks."), "")
    expect(title(untitled)).toBeUndefined()
    const [plan] = analyseLists(parseBlockHtml(untitled))!.lists
    expect(plan?.accepted && plan.rows[0]!.fields.title).toEqual(
      { kind: "richText", config: { contract: "title", heading: { role: "itemTitle" } } })
    // A list before the section heading: its first row is not promoted.
    expect(title(`<section><ul>${item("Fast", "Quick.")}</ul><h2>Features</h2></section>`)).toBe("<h2>Features</h2>")
    // A heading inside a fixed list does not become the block title either.
    expect(title(`<section><ul>${item("Fast", "Quick.")}<li>Plain</li></ul><p>Body</p></section>`)).toBeUndefined()
  })
})

// List unit 2 (release 0.5.4): a list whose items hold a link becomes a list of rows,
// each row with its own link destination and label.
describe("list fold: items that hold a link", () => {
  const column = (labels: string[], extra = "") =>
    `<ul role="list" class="mt-6 space-y-4">${labels.map(label =>
      `<li${extra}><a href="https://example.org/${label.toLowerCase()}" class="text-sm font-medium">${label}</a></li>`).join("")}</ul>`
  const empty = { type: "none" }

  it("a site owner's footer column of three links is one list whose rows hold a destination and its label", () => {
    const result = emitBlock(parseBlockHtml(`<footer>${column(["Marketing", "Analytics", "Commerce"])}</footer>`), identity)
    expect(result.spec.primary.fields).toEqual({ list1: { kind: "list", config: { min: 1 }, item: { kind: "group", fields: {
      link1Label: { kind: "text" }, link1: { kind: "link", config: { pairsWith: "link1Label" } },
    } } } })
    expect(result.spec.preview!.primary).toEqual({ list1: [
      { link1Label: "Marketing", link1: empty }, { link1Label: "Analytics", link1: empty }, { link1Label: "Commerce", link1: empty },
    ] })
    expect(result.spec.coverage).toEqual([{ path: "primary.list1[].link1", status: "structural",
      reason: "Link destination with a separately bound text label." }])
    const attrs = "blockLinkAttrs(item0.link1, ctx)"
    expect(result.rendererBody).toContain(`<li key={${fromCodeRowKey}}>` +
      `<a className="text-sm font-medium" href={${attrs}?.href ?? (ctx.previewLinklessButtons ? "#" : void 0)} ` +
      `target={${attrs}?.target} rel={${attrs}?.rel} download={${attrs}?.download}>` +
      '<Text fields={fields} fieldPath={`primary.list1[${index0}].link1Label`} ctx={ctx} as="span" /></a></li>')
    // Never a pasted destination.
    expect(JSON.stringify(result.spec) + result.rendererBody).not.toContain("example.org")
    checkCreate(result)
  })

  it("three columns are three lists, each numbering its own links", () => {
    const footer = `<footer class="grid grid-cols-3">${["A", "B", "C"].map(c => `<div>${column([`${c}1`, `${c}2`])}</div>`).join("")}</footer>`
    const result = emitBlock(parseBlockHtml(footer), identity)
    expect(Object.keys(result.spec.primary.fields)).toEqual(["list1", "list2", "list3"])
    expect(result.spec.coverage!.map(row => row.path)).toEqual(["primary.list1[].link1", "primary.list2[].link1", "primary.list3[].link1"])
    expect((result.spec.preview!.primary as Record<string, unknown>).list3).toEqual([
      { link1Label: "C1", link1: empty }, { link1Label: "C2", link1: empty }])
    checkCreate(result)
  })

  it("text and one link in each item give a row with both", () => {
    const item = (title: string) => `<li class="flex"><p class="text-sm">${title}</p><a href="/x">Read more</a></li>`
    const result = emitBlock(parseBlockHtml(`<section><ul>${item("One")}${item("Two")}</ul></section>`), identity)
    expect((result.spec.preview!.primary as Record<string, unknown>).list1).toEqual([
      { text: "One", link1Label: "Read more", link1: empty }, { text: "Two", link1Label: "Read more", link1: empty }])
    checkCreate(result)
  })

  it("a link inside a row heading keeps the warned heading fallback and never becomes a title", () => {
    const item = (title: string) => `<li><h3 class="font-semibold"><a href="/x">${title}</a></h3><p>About ${title}</p></li>`
    const result = emitBlock(parseBlockHtml(`<section><h2>Popular pages</h2><ul>${item("Docs")}${item("Blog")}</ul></section>`), identity)
    const list = result.spec.primary.fields.list1
    expect(list?.kind === "list" && list.item.kind === "group" && list.item.fields).toEqual({
      link1Label: { kind: "text" }, link1: { kind: "link", config: { pairsWith: "link1Label" } }, text: { kind: "text" },
    })
    expect(result.warnings.filter(w => w.code === "unsupported-heading")).toHaveLength(2)
    expect(result.rendererBody).toContain('<li key={' + fromCodeRowKey + '}><div className="font-semibold"><a href=')
    expect(result.rendererBody).not.toMatch(/<h3|<a[^>]*>\s*<RichText/)
    checkCreate(result)
  })

  // Fix round 2 (release 0.5.4): role="list" stays on a folded list, without a message.
  it.each([
    ["folded", '<li class="p-2">A</li><li class="p-2">B</li>', '<ul className="space-y-4" role="list">{Array.isArray(primary.list1)'],
  ])("keeps role=list on a %s list, and Create's checks accept it", async (_, items, start) => {
    const result = await emitBlockForCreate(parseBlockHtml(`<section><ul role="list" class="space-y-4">${items}</ul></section>`), identity)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain(start)
    expect(result.warnings.map(({ code }) => code)).not.toContain("unsupported-attribute")
    checkCreate(result)
  })

  it("a fixed list leaks no fields, names or coverage into the next list and the block's own link", () => {
    const fixed = '<ul><li class="p-2"><a>A</a></li><li class="p-4"><a>B</a></li></ul>'
    const result = emitBlock(parseBlockHtml(`<section>${fixed}${column(["C", "D"])}<a href="/top">Top</a></section>`), identity)
    expect(analyseLists(parseBlockHtml(`<section>${fixed}${column(["C", "D"])}</section>`)).lists
      .map(plan => plan.accepted ? plan.name : plan.reason)).toEqual(["classes-differ", "list1"])
    expect(Object.keys(result.spec.primary.fields)).toEqual(["link1Label", "link1", "link2Label", "link2", "list1", "link3Label", "link3"])
    expect(result.spec.coverage!.map(row => row.path)).toEqual(["primary.link1", "primary.link2", "primary.list1[].link1", "primary.link3"])
    expect((result.spec.preview!.primary as Record<string, unknown>).list1).toEqual([
      { link1Label: "C", link1: empty }, { link1Label: "D", link1: empty }])
    checkCreate(result)
  })
})
