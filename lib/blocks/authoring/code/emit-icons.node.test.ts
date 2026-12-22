import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { expect, it } from "vitest"
import * as kit from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { validateRendererBindings } from "../renderer-binding-rule"
import { scaffoldBlock, specToPrimitive } from "../scaffold"
import { emitBlock, emitBlockForCreate } from "./emit"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"

// Round B: every generated root carries paint containment. Compare the rest unchanged.
const bare = (body: string) => body.replace(/^<section className="contain-paint">/, "<section>")
  .replace(/^(<section className="[^"]*) contain-paint"/, '$1"')

const identity = { type: "drawn-example", label: "Drawn example" }
// Preline feature grid, contact link and story link.
const arrow = '<svg className="shrink-0 size-4" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>'
const play = '<svg class="shrink-0 size-4" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>'

function markup(body: string) {
  const { outputText } = ts.transpileModule(`const icon = (${body})`, {
    fileName: "icon.tsx", compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  })
  return renderToStaticMarkup(new Function("React", outputText + "\nreturn icon")(React))
}

it("keeps the feature drawing and its authored accessibility attributes in place", () => {
  const source = '<section><span><svg role="img" aria-label="Lock &amp; key" aria-hidden="false" width={24} height={24}><g transform="translate(1 0)"><rect width="18" height="10" x="3" y="11" rx="2"/><circle cx="12" cy="16" r="1"/><line x1="12" y1="17" x2="12" y2="19"/><ellipse cx="12" cy="16" rx="2" ry="1"/></g></svg></span></section>'
  const result = emitBlock(parseBlockTsx(source.replace('aria-hidden="false"', "aria-hidden={false}")), identity)
  expect(result.warnings).toEqual([])
  expect(result.spec.primary.fields).toEqual({})
  expect(markup(bare(result.rendererBody))).toBe(source.replaceAll("{24}", '"24"')
    .replace(/<(rect|circle|line|ellipse)([^>]+)\/>/g, "<$1$2></$1>"))
})

// FCX3 case 4. Outline and solid plus icons, including paint on the path itself.
it.each([
  ["svg", "stroke-blue-600", "stroke"],
  ["svg", "fill-blue-600", "fill"],
  ["path", "stroke-blue-600 dark:stroke-blue-400/75", "stroke"],
  ["path", "fill-blue-600 dark:fill-blue-400/75", "fill"],
])("keeps %s paint %s in both looks", async (tag, paint, family) => {
  const attr = (host: string) => host === tag ? ` class="${paint}"` : ""
  const shape = family === "stroke"
    ? `fill="none"><path${attr("path")} stroke-linecap="round" stroke-width="1.5" d="M12 4.5v15m7.5-7.5h-15"/>`
    : `><path${attr("path")} d="M11.25 4.5a.75.75 0 0 1 1.5 0v6.75h6.75a.75.75 0 0 1 0 1.5h-6.75v6.75a.75.75 0 0 1-1.5 0v-6.75H4.5a.75.75 0 0 1 0-1.5h6.75V4.5Z"/>`
  const source = `<section><button><svg${attr("svg")} viewBox="0 0 24 24" ${shape}</svg>Add</button></section>`
  const result = await emitBlockForCreate(parseBlockHtml(source), identity)
  expect(result.creatable, result.reason).toBe(true)
  expect(result.warnings).toEqual([])
  expect(result.rendererBody).toContain(`<${tag} className="${paint}"`)
  expect(result.asPasted + result.siteStyles).not.toContain("--drawn-example-colour-")
})

it("keeps non-palette drawing paint and widths verbatim", () => {
  const source = '<section><svg class="fill-none stroke-current stroke-2"><path class="fill-current stroke-1 dark:stroke-none" d="M5 12h14"/></svg></section>'
  const output = emitBlock(parseBlockHtml(source), identity)
  expect(output.warnings).toEqual([])
  expect(markup(bare(output.rendererBody))).toBe(source.replace("/>", "></path>"))
})

it("places leading and trailing drawings beside an editable label", () => {
  const before = emitBlock(parseBlockHtml(`<a>${play} Watch our story</a>`), identity)
  const after = emitBlock(parseBlockTsx(`<a>Contact sales to learn more${arrow}</a>`), identity)
  expect(before.rendererBody).toMatch(/<a .*<svg .*<polygon .*<\/svg><Text .*\/><\/a>/)
  expect(after.rendererBody).toMatch(/<a .*<Text .*\/><svg .*<\/svg><\/a>/)
  expect(before.spec.preview!.primary).toMatchObject({ link1Label: "Watch our story" })
  expect(after.spec.preview!.primary).toMatchObject({ link1Label: "Contact sales to learn more" })
})

function renderer({ spec, rendererBody }: ReturnType<typeof emitBlock>) {
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
  const validate = (source: string) => validateRendererBindings(source, spec.type, descriptor, true)
  // Run the generated component with its real imports and an unregistered definition.
  const modules = {
    "@/components/block-kit": kit,
    "@/components/blocks/render-helpers": { blockLinkAttrs },
    "./render-helpers": { blockLinkAttrs },
    "@/convex/lib/blocks": { drawnExampleDef: descriptor },
  }
  const { outputText } = ts.transpileModule(rendererSource, {
    fileName: "drawn-example.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const component = new Function("React", "exports", "require", outputText + "\nreturn exports.DrawnExample")(
    React, {}, (name: keyof typeof modules) => modules[name],
  )
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: { sales: "/sales" } }
  const render = (edits = {}) => renderToStaticMarkup(component({
    block: { type: spec.type, id: "sales", primary: { ...spec.preview!.primary as object, ...edits } }, ctx,
  }))
  return { render, validate, rendererSource }
}

for (const tag of ["a", "button"]) {
  it.each(["before", "after"])(`keeps the drawing %s the wrapped ${tag} label`, async side => {
    const label = '<span class="font-medium"><span>Watch our story</span></span>'
    const content = side === "before" ? play + " " + label : label + " " + play
    const output = await emitBlockForCreate(parseBlockHtml(`<${tag}>${content}</${tag}>`), identity)
    expect(output.creatable, output.reason).toBe(true)
    expect(output.spec.preview?.primary).toEqual({ link1Label: "Watch our story", link1: { type: "none" } })
    const { render } = renderer(output)
    const check = (html: string, host: string, text: string) => {
      const svg = html.match(/<svg .*?<polygon .*?<\/svg>/g)
      expect(svg).toHaveLength(1)
      const span = `<span class="font-medium"><span><span>${text}</span></span></span>`
      const children = side === "before" ? svg![0] + span : span + svg![0]
      expect(html).toContain(`<${host}>${children}</${host.split(" ")[0]}>`)
    }
    check(render(), tag === "a" ? "a" : 'button type="button"', "Watch our story")
    check(render({ link1Label: "Call", link1: { type: "internal", pageId: "sales" } }), 'a href="/sales"', "Call")
  })
}

it("rejects crossed labels even when both switch branches have identical drawings", () => {
  const button = (text: string) => `<button>${play}<span>${text}</span></button>`
  const source = `<div>${button("Watch our story")}${button("Schedule a call")}</div>`
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  expect(validate(rendererSource)).toEqual([])
  expect(rendererSource.match(/<svg /g)).toHaveLength(4)
  const crossed = rendererSource.replace(/primary\.link([12])Label/g,
    (_, n) => `primary.link${3 - Number(n)}Label`)
  expect(validate(crossed).length).toBeGreaterThan(0)
})

it("renders identical HTML and JSX stroke attributes", () => {
  const jsx = play.replace("class=", "className=").replace("stroke-width", "strokeWidth")
    .replace("stroke-linecap", "strokeLinecap").replace("stroke-linejoin", "strokeLinejoin")
  const output = markup(emitBlock(parseBlockTsx(jsx), identity).rendererBody)
  expect(output).toBe(markup(emitBlock(parseBlockHtml(play), identity).rendererBody))
  expect(output).toContain('stroke-width="2" stroke-linecap="round" stroke-linejoin="round"')
  expect(output).toContain('class="shrink-0 size-4" width="24" height="24" viewBox="0 0 24 24"')
})

it("KC-1 keeps drawing colours separate from paints and FCV-3 still applies KC-2 to static tokens", async () => {
  const colours = "fill-indigo-500 stroke-white dark:fill-[#abc] stroke-[#123456]"
  const refused = ["[&>path]:hidden", "fill-[var(--paint)]", "[--paint:red]"]
  const mixed = 'className={`shrink-0 size-4 fill-${tone} ' + colours + ' ' + refused.join(" ") + '`}'
  for (const attr of [`className="shrink-0 size-4 ${colours}"`, mixed]) {
    const icon = arrow.replace('className="shrink-0 size-4"', attr)
    const result = await emitBlockForCreate(parseBlockTsx(`<section>Next${icon}</section>`), identity)
    expect(result.creatable, result.reason).toBe(true)
    expect(result.rendererBody).toContain(`<svg className="shrink-0 size-4 ${colours}"`)
    expect(result.rendererBody).toContain('fill="none" stroke="currentColor"')
    expect(result.warnings.map(w => w.className ?? w.code)).toEqual(attr === mixed ? [...refused, "dynamic-class"] : [])
  }
})

it("keeps inherited paints and explicit colour on the drawing", () => {
  const icon = play.replace('fill="none"', 'fill="currentColor"').replace('stroke="currentColor"', 'stroke="#123abc"')
  const result = emitBlock(parseBlockHtml(`<section class="text-blue-600">${icon}</section>`), identity)
  expect(markup(result.rendererBody)).toContain('fill="currentColor" stroke="#123abc"')
  expect(bare(result.rendererBody)).toContain('className="text-blue-600"')
})

it.each([parseBlockHtml, parseBlockTsx])("removes active content and damaged drawings with warnings in %s", parse => {
  const unsafe = '<script>bad()</script><foreignObject><div>bad</div></foreignObject><style>bad</style><use href="https://bad"/><image href="//bad"/><a href="javascript:bad"><path d="M1 2"/></a><filter/><mask/><linearGradient/><animate/>'
  const source = `<svg onload="bad" href="javascript:bad" xlink:href="//bad" fill="url(https://bad)" stroke="u&#114;l(//bad)">${unsafe}<path onclick="bad" style="bad" d="m9 18 6-6-6-6"/></svg>`
  const result = emitBlock(parse(source), identity)
  expect(bare(result.rendererBody)).toBe('<section><svg><path d="m9 18 6-6-6-6" /></svg></section>')
  expect(result.warnings.some(w => w.code === "removed-attribute")).toBe(true)
  const empty = emitBlock(parse(`<svg>${unsafe}</svg>`), identity)
  expect(empty.rendererBody).not.toContain("<svg")
  expect(empty.warnings.some(w => w.code === "removed-element")).toBe(true)
  const broken = emitBlock(parse(arrow.replace("</svg>", "")), identity)
  expect(broken.rendererBody).not.toContain("<svg")
  expect(broken.warnings.length).toBeGreaterThan(0)
})

it("passes Create for both looks and refuses a changed or dynamic button branch", async () => {
  const tree = parseBlockTsx(`<button className="text-blue-600">Contact sales to learn more${arrow}</button>`)
  const result = await emitBlockForCreate(tree, identity)
  expect(result.creatable, result.reason).toBe(true)
  const { spec, rendererBody } = result
  expect(spec.coverage?.map(row => row.path)).toEqual(["primary.link1"])
  expect(rendererBody.match(/<svg /g)).toHaveLength(2)
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
  const validate = (source: string) => validateRendererBindings(source, spec.type, descriptor, true)
  expect(validate(rendererSource)).toEqual([])
  for (const changed of [rendererSource.replace("currentColor", "red"),
    rendererSource.replaceAll('stroke="currentColor"', "stroke={primary.link1Label}")])
    expect(validate(changed).join()).toContain("undeclared conditional")
})

it("retains all six stacked card drawings in paste order", () => {
  const drawings = [
    '<circle cx="13.5" cy="6.5" r=".5"/>',
    '<path d="M2 3h20"/>',
    '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/>',
    '<path d="M5.5 8.5 9 12l-3.5 3.5L2 12l3.5-3.5Z"/>',
    '<path d="M16.466 7.5C15.643 4.237 13.952 2 12 2 9.239 2 7 6.477 7 12s2.239 10 5 10c.342 0 .677-.069 1-.2"/>',
    '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"/>',
  ]
  const source = drawings.map(shape => `<div><svg class="shrink-0 size-6 text-primary">${shape}</svg></div>`).join("")
  const result = emitBlock(parseBlockHtml(source), identity)
  expect(result.rendererBody.match(/<svg /g)).toHaveLength(6)
  expect([...result.rendererBody.matchAll(/<svg [^>]+>(.*?)<\/svg>/g)].map(m => m[1].replace(" />", "/>"))).toEqual(drawings)
})

const labels = ["Watch our story", "<span>Watch our story</span>",
  '<span class="font-medium"><span>Watch our story</span></span>']
const decorations = [
  ["none", "", ""],
  ["leading", play, ""],
  ["trailing", "", play],
  ["wrapped leading", `<span class="shrink-0">${play}</span>`, ""],
  ["hidden trailing", "", `<span aria-hidden="true">${play}</span>`],
  ["empty", "", '<span class="shrink-0"></span>'],
]
const linkCases = ["a", "button"].flatMap(tag => labels.flatMap((label, depth) =>
  decorations.map(([kind, before, after]) => ({ tag, depth, kind, content: before + label + after }))))

it.each(linkCases)("keeps $tag with $depth label wrappers and $kind decoration", async ({ tag, content }) => {
  const input = `<${tag} class="inline-flex gap-2">${content}</${tag}>`
  const tree = tag === "a" ? parseBlockHtml(input) : parseBlockTsx(input
    .replaceAll("class=", "className=").replace('aria-hidden="true"', "aria-hidden={true}"))
  const output = await emitBlockForCreate(tree, identity)
  expect(output.creatable, output.reason).toBe(true)
  expect(output.spec.preview?.primary).toEqual({ link1Label: "Watch our story", link1: { type: "none" } })
  const { render } = renderer(output)
  const expected = (label: string) => content.replace("Watch our story", `<span>${label}</span>`)
    .replace("/></svg>", "></polygon></svg>")
  const type = tag === "button" ? ' type="button"' : ""
  expect(render()).toContain(`<${tag}${type} class="inline-flex gap-2">${expected("Watch our story")}</${tag}>`)
  expect(render({ link1Label: "Call", link1: { type: "internal", pageId: "sales" } }))
    .toContain(`<a class="inline-flex gap-2" href="/sales">${expected("Call")}</a>`)
})

it("keeps static siblings inside the label wrapper and refuses dynamic drawing props", async () => {
  const content = `<strong><i aria-hidden="true">${play}</i>Watch our story<span></span></strong>`
  const out = await emitBlockForCreate(parseBlockHtml(`<a>${content}</a>`), identity)
  expect(out.creatable, out.reason).toBe(true)
  const { rendererSource, render, validate } = renderer(out)
  expect(render()).toMatch(/<a><strong><i aria-hidden="true"><svg .*<\/svg><\/i><span>Watch our story<\/span><span><\/span><\/strong><\/a>/)
  for (const attr of ['hidden="true"', "stroke={ctx.locale}", 'stroke="url(https://example.org/paint)"']) {
    const changed = rendererSource.replace('stroke="currentColor"', attr)
    expect(validate(changed).join(), attr).toContain("unqualified a.href")
  }
})
