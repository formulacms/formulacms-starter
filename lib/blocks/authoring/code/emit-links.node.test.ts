import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import * as kit from "@/components/block-kit"
import { blockLinkAttrs } from "@/components/blocks/render-helpers"
import { assertCompleteSample } from "../factory-policy"
import { previewBlockSpecPersistence } from "../persist"
import { validateRendererBindings } from "../renderer-binding-rule"
import { fromCodeRendererFailure } from "../renderer-expression-rule"
import { scaffoldBlock, specToPrimitive, type FieldSpec } from "../scaffold"
import { emitBlock, emitBlockForCreate } from "./emit"
import { parseBlockHtml } from "./parse-html"
import { parseBlockTsx } from "./parse-tsx"
import { generateFromCode, previewFromCode } from "./server"

// Round B: every generated root carries paint containment. Compare the rest unchanged.
const bare = (body: string) => body.replace(/^<section className="contain-paint">/, "<section>")
  .replace(/^(<section className="[^"]*) contain-paint"/, '$1"')

// Preline icon grid and timeline (SVG paths omitted), Tailblocks light hero A.
const contact = '<a className="inline-flex items-center gap-x-1 text-sm text-blue-600 dark:text-blue-500 decoration-2 hover:underline focus:outline-hidden focus:underline font-medium" href="#">Contact sales to learn more<svg /></a>'
const call = '<a class="group inline-flex items-center gap-x-2 py-2 px-3 bg-blue-600 border border-transparent text-white font-medium text-sm rounded-full focus:outline-hidden" href="#"><svg></svg> Schedule a call</a>'
const button = '<button className="ml-4 inline-flex text-gray-700 bg-gray-100 border-0 py-2 px-6 focus:outline-none hover:bg-gray-200 rounded text-lg">Button</button>'
const identity = { type: "sales-links", label: "Sales links" }

function renderer({ spec, rendererBody }: ReturnType<typeof emitBlock>) {
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage }
  const validate = (source: string) => validateRendererBindings(source, spec.type, descriptor, true)
  // Run the generated component with its real imports and an unregistered definition.
  const modules = {
    "@/components/block-kit": kit,
    "@/components/blocks/render-helpers": { blockLinkAttrs },
    "./render-helpers": { blockLinkAttrs },
    "@/convex/lib/blocks": { salesLinksDef: descriptor },
  }
  const { outputText } = ts.transpileModule(rendererSource, {
    fileName: "sales-links.tsx",
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const component = new Function("React", "exports", "require", outputText + "\nreturn exports.SalesLinks")(
    React, {}, (name: keyof typeof modules) => modules[name],
  )
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: { sales: "/sales" } }
  const render = (edits = {}, context = {}) => renderToStaticMarkup(component({
    block: { type: spec.type, id: "sales", primary: { ...spec.preview!.primary as object, ...edits } }, ctx: { ...ctx, ...context },
  }))
  return { render, validate, rendererSource }
}

it("omits empty public hrefs, preserves real destinations and limits # to the block editor preview", async () => {
  const output = await emitBlockForCreate(parseBlockHtml('<section><a href="/old">Contact sales</a></section>'), identity)
  expect(output.creatable, output.reason).toBe(true)
  const { render, validate, rendererSource } = renderer(output)
  const linked = { link1: { type: "internal", pageId: "sales" } }
  const editor = { previewLinklessButtons: true }
  expect(render()).toContain("<a><span>Contact sales</span></a>")
  expect(render(linked)).toContain('<a href="/sales">')
  expect(render(linked, editor)).toContain('<a href="/sales">')
  expect(render({}, editor)).toContain('<a href="#">')

  const fallback = ' ?? (ctx.previewLinklessButtons ? "#" : void 0)'
  expect(rendererSource).toContain(fallback)
  expect(validate(rendererSource.replace(fallback, ""))).toEqual([])
  for (const other of [' ?? "#"', fallback.replace("#", "/old"), fallback.replace("previewLinklessButtons", "locale")]) {
    expect(validate(rendererSource.replace(fallback, other)).join()).toContain("unqualified a.href")
  }
})

it("preview href fallback is exact even when undefined is shadowed", () => {
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml("<section><a>Contact</a></section>"), identity))
  const legacy = rendererSource.replace(": void 0)", ": undefined)")
  const shadowed = legacy.replace("const content =", 'const undefined = "#"\n  const content =')
  expect(shadowed).toContain('const undefined = "#"')
  expect(legacy).toContain('ctx.previewLinklessButtons ? "#" : undefined)')
  expect(validate(shadowed).join()).toContain("unqualified a.href")
  expect(validate(legacy).join()).toContain("unqualified a.href")
  expect(validate(legacy.replace(": undefined)", ": void 1)")).join()).toContain("unqualified a.href")
})

it.each([
  [parseBlockHtml('<a href="/x">Read more</a>'), "Read more", ""],
  [parseBlockTsx('<a href="/x">Read more</a>'), "Read more", ""],
  [parseBlockTsx(contact), "Contact sales to learn more", "inline-flex items-center gap-x-1"],
  [parseBlockHtml(call), "Schedule a call", "group inline-flex items-center gap-x-2"],
] as const)("keeps the standalone label and empty destination %#", async (tree, label, classes) => {
  const output = await emitBlockForCreate(tree, identity)
  expect(output.creatable, output.reason).toBe(true)
  expect(output.warnings.map(w => w.code)).not.toContain("unsupported-element")
  expect(output.spec.primary.fields).toEqual({
    link1Label: { kind: "text" }, link1: { kind: "link", config: { pairsWith: "link1Label" } },
  })
  expect(output.spec.preview?.primary).toEqual({ link1Label: label, link1: { type: "none" } })
  const html = renderer(output).render()
  expect(html).toContain(classes ? `<a class="${classes}` : "<a>")
  expect(html).toContain(`>${label}</span></a>`)
  expect(html).not.toMatch(/href=|target=|rel=|<svg/)
})

it("uses edited labels, external flags and resolved internal paths", () => {
  const { render } = renderer(emitBlock(parseBlockTsx(contact), identity))
  const html = render({ link1Label: "Sales", link1: {
    type: "external", url: "https://example.org/contact", openInNewTab: true, noFollow: true,
  } })
  expect(html).toContain('href="https://example.org/contact" target="_blank" rel="noopener noreferrer nofollow"')
  expect(html).toContain(">Sales</span>")
  const internal = render({ link1: { type: "internal", pageId: "sales" } })
  expect(internal).toContain('href="/sales"')
  expect(internal).not.toMatch(/target=|rel=/)
})

it("switches only the addressed Tailblocks button to an anchor", async () => {
  const output = await emitBlockForCreate(parseBlockTsx(`<div>${button}${button}</div>`), identity)
  expect(output.creatable, output.reason).toBe(true)
  const { render } = renderer(output)
  const empty = render()
  const classes = /className="([^"]+)"/.exec(button)![1] + " dark:text-foreground dark:bg-muted dark:hover:bg-muted"
  expect(empty).toContain(`<button type="button" class="${classes}"`)
  expect(empty).not.toContain("href=")
  const edited = render({ link2: { type: "internal", pageId: "sales" } })
  expect(edited).toContain(`<button type="button" class="${classes}"`)
  expect(edited).toContain(`<a class="${classes}" href="/sales">`)
})

it.each([
  ["pricing", "mt-2 whitespace-nowrap bg-blue-700 px-8 py-2 font-medium text-white transition-all hover:pr-10", " inline-block"],
  ["flex", "flex items-center px-8 py-2", ""],
  ["!flex", "!flex px-8 py-2", ""],
  ["flex!", "flex! px-8 py-2", ""],
  ["responsive", "md:flex px-8 py-2", " inline-block"],
  ["md:!flex", "md:!flex px-8 py-2", " inline-block"],
  ["md:flex!", "md:flex! px-8 py-2", " inline-block"],
  ["inline-flex", "inline-flex px-8 py-2", ""],
  ["grid", "grid px-8 py-2", ""],
  ["table-cell", "table-cell px-8 py-2", ""],
  ["inline-table", "inline-table px-8 py-2", ""],
  ["flex-col", "flex-col px-8 py-2", " inline-block"],
  ["flex-1", "flex-1 px-8 py-2", " inline-block"],
  ["hidden", "hidden px-8 py-2", ""],
  ["hidden md:flex", "hidden md:flex px-8 py-2", ""],
  ["state", "sm:focus:!hidden px-8 py-2", " inline-block"],
  ["hover:block", "hover:block px-8 py-2", " inline-block"],
])("preserves the %s button display on both Create branches", async (_, pasted, suffix) => {
  const tree = parseBlockHtml(`<button class="${pasted}">Start Trial</button>`)
  const output = await emitBlockForCreate(tree, identity)
  expect(output.creatable, output.reason).toBe(true)
  expect(output.reason).toBeUndefined()
  const { render } = renderer(output)
  const classes = pasted + suffix
  expect(render()).toContain(`<button type="button" class="${classes}">`)
  expect(render({ link1: { type: "internal", pageId: "sales" } })).toContain(`<a class="${classes}" href="/sales">`)
})

it("keeps a class-less pasted button class-less on both Create branches", async () => {
  const output = await emitBlockForCreate(parseBlockHtml("<button>Label</button>"), identity)
  expect(output.creatable, output.reason).toBe(true)
  const { render } = renderer(output)
  expect(render()).toContain('<button type="button">')
  expect(render({ link1: { type: "internal", pageId: "sales" } })).toContain('<a href="/sales">')
})

it("keeps pasted anchor classes unchanged", () => {
  const classes = "mt-2 px-8 py-2"
  const tree = parseBlockHtml(`<a class="${classes}">Start Trial</a>`)
  expect(renderer(emitBlock(tree, identity)).render()).toContain(`<a class="${classes}">`)
})

it.each([parseBlockHtml, parseBlockTsx])("leaves out forms and keeps sentence links flattened %#", parse => {
  const tree = parse('<section><form><div><button>Send</button></div></form><p>Or <a href="/sales">contact sales</a> today.</p><button>Button</button></section>')
  expect(tree.warnings.map(w => w.code)).toContain("form-left-out")
  const { rendererBody, spec } = emitBlock(tree, identity)
  expect(spec.preview?.primary).toMatchObject({ intro: "Or ", link1Label: "Button" })
  expect(Object.values(spec.preview?.primary ?? {})).toContain("contact sales")
  expect(JSON.stringify(spec)).not.toContain("Send")
  expect(rendererBody.match(/<button /g)).toHaveLength(1)
  expect(spec.primary.fields.link2).toBeUndefined()
})

it.each(["https://example.org/paste", "javascript:alert(1)"])("drops pasted destinations and behavior %#", url => {
  const tree = parseBlockTsx(contact.replace('href="#"', `href="${url}" onClick="run()" target="_blank" rel="ugc"`))
  const output = emitBlock(tree, identity)
  expect(JSON.stringify(output)).not.toMatch(/example.org|javascript:|run\(\)|_blank|ugc/)
  expect(renderer(output).render()).not.toMatch(/href=|target=|rel=|onclick=/)
})

it("refuses raw destinations, hidden labels and incomplete paired samples", () => {
  const output = emitBlock(parseBlockTsx(button), identity)
  const { rendererSource, validate } = renderer(output)
  expect(validate(rendererSource)).toEqual([])
  expect(validate(rendererSource.replace(/href=\{[^}]+\}/, "href={primary.link1.url}")).join()).toContain("unqualified a.href")
  expect(validate(rendererSource.replace(/<button .*?<\/button>/, "null")).join()).toContain("undeclared conditional")
  const { spec } = output
  expect(() => assertCompleteSample({ ...spec, coverage: [] })).toThrow(/needs content/)
  expect(() => assertCompleteSample({ ...spec, preview: { primary: {
    link1Label: "", link1: { type: "none" },
  } } })).toThrow(/needs content/)
})

it.each(["a", "button"])("requires each %s to use its own label and destination", tag => {
  const source = `<div><${tag}>Contact sales</${tag}><${tag}>Watch our story</${tag}></div>`
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  expect(validate(rendererSource)).toEqual([])
  const swap = (s: string) => s.replace(/primary\.link([12])/g, (_, n) => "primary.link" + (3 - Number(n)))
  const destinations = rendererSource.replace(/blockLinkAttrs\([^)]+\)\?\./g, swap)
  expect(validate(destinations).length).toBeGreaterThan(0)
  for (const prop of ["href", "target", "rel", "download"]) {
    const crossed = rendererSource.replace(new RegExp(prop + "=\\{[^}]+\\}", "g"), swap)
    expect(validate(crossed).length, prop).toBeGreaterThan(0)
  }
  const labels = rendererSource.replace(/primary\.link[12]Label/g, swap)
  expect(validate(labels).length).toBeGreaterThan(0)
  if (tag === "button") {
    const fallback = rendererSource.replace(/<button .*?<\/button>/g, swap)
    expect(validate(fallback).length).toBeGreaterThan(0)
    const conditions = rendererSource.replace(/blockLinkAttrs\([^)]+\)\s*\?/g, swap)
    expect(validate(conditions).length).toBeGreaterThan(0)
  }
})

const siblings: [FieldSpec, unknown][] = [
  [{ kind: "image" }, { url: "/team.jpg", alt: "Team" }],
  [{ kind: "icon" }, "Phone"],
  [{ kind: "richText", config: { profile: "inline" } }, "Contact sales"],
  [{ kind: "link" }, { type: "external", url: "https://example.org" }],
  [{ kind: "boolean", config: { default: true } }, true],
  [{ kind: "select", config: { options: ["sales"], default: "sales" } }, "sales"],
  [{ kind: "number", config: { default: 1 } }, 1],
  [{ kind: "date" }, "2026-12-16"],
  [{ kind: "datetime" }, "2026-12-16T12:00"],
  [{ kind: "geopoint" }, { lat: 51, lng: 0 }],
  [{ kind: "embed" }, { url: "https://example.org" }],
  [{ kind: "table" }, { rows: [["Sales"]] }],
  [{ kind: "relation", config: { pageTypes: ["page"] } }, { pageId: "sales" }],
  [{ kind: "group", fields: { title: { kind: "text" } } }, { title: "Sales" }],
  [{ kind: "ref", ref: "button" }, { label: "Sales", icon: "Phone", enabled: true, link: { type: "external", url: "https://example.org" } }],
  [{ kind: "list", item: { kind: "text" } }, ["Sales"]],
]
it.each(siblings)("refuses an empty address paired with %j", (field, value) => {
  const { spec } = emitBlock(parseBlockTsx(contact), identity)
  spec.primary.fields.link1Label = field
  spec.preview = { primary: { link1Label: value, link1: { type: "none" } } }
  expect(() => assertCompleteSample(spec)).toThrow(/primary\.link1 needs content/)
})

it("accepts the empty destination paired with a populated text label", () => {
  expect(() => assertCompleteSample(emitBlock(parseBlockTsx(contact), identity).spec)).not.toThrow()
})

const sales = emitBlock(parseBlockHtml("<section><a>Contact sales</a></section>"), identity)
const action = emitBlock(parseBlockHtml("<section><button>Contact sales</button></section>"), identity)
const anchor = bare(sales.rendererBody).slice("<section>".length, -"</section>".length)
const label = anchor.slice(anchor.indexOf("<Text"), anchor.indexOf("</a>"))
const wrapped = (tag: string) => emitBlock(parseBlockHtml(
  `<section class="grid"><article><div class="flex gap-2"><${tag}>Contact sales</${tag}></div></article></section>`
), identity).rendererBody

it.each([
  ["anchor", bare(sales.rendererBody), true],
  ["switch", bare(action.rendererBody), true],
  ["wrapped anchor", wrapped("a"), true],
  ["wrapped switch", wrapped("button"), true],
  ["hidden switch", bare(action.rendererBody).replace("<section>", '<section><div hidden={fields.isEmpty("primary.link1")}>')
    .replace("</section>", "</div></section>"), false],
  ["conditional ancestor", `<section>{!fields.isEmpty("primary.link1") && <div>${anchor}</div>}</section>`, false],
  ["spread ancestor", `<section><div {...ctx}>${anchor}</div></section>`, false],
  ["dynamic section", `<section className={ctx.locale}>${anchor}</section>`, false],
  ["duplicate destination", `<section>${anchor}${anchor}</section>`, false],
  ["literal address", `<section><a href="/contact">${label}</a></section>`, false],
  ["detached label", `<section>${label}</section>`, false],
  ["extra disconnected label", `<section>${anchor}<a href="/contact">${label}</a></section>`, false],
] as const)("requires one visible destination for an empty address — %s", async (_, body, accepted) => {
  await expectOneDestination(sales.spec, body, accepted)
})

// C2 case 1: a filled sample destination is no proof that the code wires it.
it.each([
  ["anchor", bare(sales.rendererBody), true],
  ["switch", bare(action.rendererBody), true],
  ["literal address", `<section><a href="/contact">${label}</a></section>`, false],
  ["detached label", `<section>${label}</section>`, false],
  ["duplicate destination", `<section>${anchor}${anchor}</section>`, false],
] as const)("requires the same destination proof for a filled sample address — %s", async (_, body, accepted) => {
  const spec = { ...sales.spec, preview: { primary: {
    link1Label: "Contact sales", link1: { type: "external", url: "https://example.org" },
  } } }
  await expectOneDestination(spec, body, accepted)
})

async function expectOneDestination(spec: typeof sales.spec, body: string, accepted: boolean) {
  const { rendererSource } = scaffoldBlock(spec, { customRendererBody: body })
  const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage, preview: spec.preview }
  const failures = validateRendererBindings(rendererSource, spec.type, descriptor, true)
  expect(failures.length === 0, failures.join("\n")).toBe(accepted)
  const dry = previewBlockSpecPersistence(spec, { rendererBody: body })
  if (accepted) await expect(dry).resolves.toMatchObject({ unrenderedFields: [] })
  else await expect(dry).rejects.toThrow(/field coverage|opaque JSX attribute spread/)
}

it("does not count primary.link1Label as use of primary.link1 for a filled sample", async () => {
  const spec = { ...sales.spec, preview: { primary: {
    link1Label: "Contact sales", link1: { type: "external", url: "https://example.org" },
  } } }
  // C2 case 2: the detached destination is refused, not reported as unrendered.
  await expect(previewBlockSpecPersistence(spec, { rendererBody: `<section>${label}</section>` }))
    .rejects.toThrow("field coverage sales-links: primary.link1 needs content unless its label and destination share one canonical link or button")
})

it("warns while keeping the image and text of a flattened brand link", () => {
  const input = '<a class="inline-flex items-center gap-2"><img src="/logo.svg" alt=""><span>Acme</span></a>'
  const result = emitBlock(parseBlockHtml(input), identity)
  expect(result.rendererBody).toMatch(/<KitImage .*?fieldPath="primary.image1".*?<Text .*?fieldPath="primary.intro"/)
  expect(result.spec.preview?.primary).toMatchObject({ image1: { alt: "" }, intro: "Acme" })
  expect(result.warnings).toContainEqual(expect.objectContaining({
    code: "unsupported-element", range: expect.objectContaining({ start: 0 }),
  }))
})

for (const tag of ["a", "button"]) {
  it.each([
    ["<span>Contact sales</span>", "<span>", "</span>"],
    ['<span class="font-medium"><span>Contact sales</span></span>', '<span class="font-medium"><span>', "</span></span>"],
    ['<svg></svg> <span class="text-sm">Contact sales</span>', '<span class="text-sm">', "</span>"],
  ])(`keeps the ${tag} label wrappers %#`, async (input, start, end) => {
    const source = `<${tag} class="inline-flex gap-2">${input}</${tag}>`
    const tree = tag === "a" ? parseBlockHtml(source) : parseBlockTsx(source.replaceAll("class=", "className="))
    const output = await emitBlockForCreate(tree, identity)
    expect(output.creatable, output.reason).toBe(true)
    expect(output.warnings.map(w => w.code)).not.toContain("unsupported-element")
    expect(output.spec.preview?.primary).toEqual({ link1Label: "Contact sales", link1: { type: "none" } })
    const { render } = renderer(output)
    const empty = render()
    expect(empty).toContain(`<${tag}${tag === "button" ? ' type="button"' : ""} class="inline-flex gap-2">${start}`)
    expect(empty).toContain(`>Contact sales</span>${end}</${tag}>`)
    const edited = render({ link1Label: "Call", link1: { type: "internal", pageId: "sales" } })
    expect(edited).toContain(`<a class="inline-flex gap-2" href="/sales">${start}`)
    expect(edited).toContain(`>Call</span>${end}</a>`)
  })
}

it.each(["html", "tsx"] as const)("keeps the heading and drops its enclosing link in %s", async language => {
  const input = ['<a href="/news"><h3>Latest news</h3></a>', language, "Sales links", "as-pasted"] as const
  const preview = await previewFromCode(...input)
  expect(preview.creatable, preview.reason).toBe(true)
  expect(preview.summaries.map(({ key }) => key)).toEqual(["code.summaryCard"])
  expect(preview.spec.preview?.primary).toEqual({ heading: "Latest news" })
  const created = await generateFromCode(...input)
  expect(created.spec.primary.fields).toEqual({
    heading: { kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } },
  })
  expect(created.rendererBody).toContain('<RichText fields={fields} fieldPath="primary.heading"')
  expect(created.rendererBody).not.toMatch(/<a\b/)
})

it.each(["<span>Sales</span><span>Contact us</span>", "<h2>Sales</h2><p>Contact us</p>"])(
  "keeps card content separate for %s", content => {
    const output = emitBlock(parseBlockHtml(`<a>${content}</a>`), identity)
    expect(output.spec.primary.fields.link1).toBeUndefined()
    expect(output.warnings.map(w => w.code)).toContain("unsupported-element")
    expect(Object.values(output.spec.preview!.primary!)).toEqual(["Sales", "Contact us"])
  }
)

// A repeated card can close over shared actions. Even with no traceable
// provenance left on *any* attribute, neither action may borrow the other URL.
it.each([
  ["destructured", "const { href } = blockLinkAttrs(primary.link2, ctx) ?? {}", "href"],
  ["renamed", "const { href: salesHref } = blockLinkAttrs(primary.link2, ctx) ?? {}", "salesHref"],
  ["intermediate", "const attrs = blockLinkAttrs(primary.link2, ctx) ?? {}; const { href: salesHref } = attrs", "salesHref"],
  ["result alias", "const attrs = blockLinkAttrs(primary.link1, ctx)", "attrs?.href"],
  ["resolver alias", "const resolve = blockLinkAttrs", "resolve(primary.link1, ctx)?.href"],
])("refuses a %s destination instead of the direct resolver", (_, declaration, expression) => {
  const source = "<div><a>Contact sales</a><a>Watch our story</a></div>"
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  const changed = rendererSource.replace("const content =", declaration + "\n  const content =")
    .replace(/href=\{[^}]+\} target=\{[^}]+\} rel=\{[^}]+\} download=\{[^}]+\}/, `href={${expression}}`)
  expect(changed).toContain(`href={${expression}}`)
  expect(validate(changed).join()).toContain("unqualified a.href")
})

it.each(["href", "target", "rel", "download"])("refuses opaque %s even on its own", name => {
  const { rendererSource, validate } = renderer(emitBlock(parseBlockTsx(contact), identity))
  const changed = rendererSource.replace("const content =",
    `const { ${name}: value } = blockLinkAttrs(primary.link1, ctx) ?? {}\n  const content =`)
    .replace(/href=\{[^}]+\} target=\{[^}]+\} rel=\{[^}]+\} download=\{[^}]+\}/, `${name}={value}`)
  expect(validate(changed).join()).toContain(`unqualified a.${name}`)
})

it.each([
  ["hidden anchor", "<a ", "<a hidden "],
  ["extra anchor metadata", "<a ", '<a data-state="off" '],
  ["hidden button", "<button ", "<button hidden "],
  ["extra button metadata", "<button ", '<button aria-hidden="true" '],
  ["different button class", '<button type="button" className="', '<button type="button" className="hidden '],
  ["dynamic class", 'className="inline-flex"', 'className={ctx.locale}'],
  ["extra condition", "{blockLinkAttrs(", "{ctx.locale && blockLinkAttrs("],
  ["nested condition", "{blockLinkAttrs(", "{ctx.locale ? null : blockLinkAttrs("],
  ["alternate button type", 'type="button"', 'type="submit"'],
  ["optional resolver", "blockLinkAttrs(", "blockLinkAttrs?.("],
  ["hidden Text", "<Text ", "<Text hidden "],
  ["hidden wrapper", "<span>", "<span hidden>"],
  ["missing attribute", "rel={blockLinkAttrs(primary.link1, ctx)?.rel}", ""],
])("refuses a switch with %s", (_, from, to) => {
  const source = '<button class="inline-flex"><span>Contact sales</span></button>'
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  expect(validate(rendererSource)).toEqual([])
  const changed = rendererSource.replaceAll(from, to)
  expect(changed).not.toBe(rendererSource)
  expect(validate(changed).length).toBeGreaterThan(0)
})

it.each(["a", "button"])("refuses an extra label guard around the %s's container", tag => {
  const source = `<div><${tag}>Contact sales</${tag}></div>`
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  const guarded = rendererSource.replace("<div>", '{!fields.isEmpty("primary.link1Label") && <div>')
    .replace("</div>", "</div>}")
  expect(validate(guarded).join()).toContain("unqualified a.href")
})

it("refuses two pricing links with only their destructured addresses swapped", () => {
  const source = "<div><a>Contact sales</a><a>Watch our story</a></div>"
  const { rendererSource, validate } = renderer(emitBlock(parseBlockHtml(source), identity))
  const crossed = rendererSource.replace("const content =", `
    const { href: salesHref } = blockLinkAttrs(primary.link2, ctx) ?? {}
    const { href: storyHref } = blockLinkAttrs(primary.link1, ctx) ?? {}
    const content =`)
    .replace(/<a href=[^>]+>/, "<a href={salesHref}>")
    .replace(/<a href=\{blockLinkAttrs[^>]+>/, "<a href={storyHref}>")
  expect(crossed).toContain("<a href={storyHref}>")
  expect(validate(crossed).join()).toContain("unqualified a.href")
})

// List unit 2: a list whose items hold a link. Each row carries its own destination and label.
const rowLinks = (html: string) => [...html.matchAll(/<a ([^>]*)><span>([^<]*)<\/span><\/a>/g)].map(m => [m[2], m[1]])

it("renders a content editor's edited, added, removed and reordered row links in order", async () => {
  const footer = '<footer><ul class="space-y-2"><li><a href="https://example.org/a" class="text-sm">Docs</a></li>' +
    '<li><a href="/b" class="text-sm">Blog</a></li><li><a class="text-sm">Jobs</a></li></ul></footer>'
  const output = await emitBlockForCreate(parseBlockHtml(footer), identity)
  expect(output.creatable, output.reason).toBe(true)
  const { render } = renderer(output)
  // As created: the pasted labels, no destination on the public page, "#" only in the editor preview.
  expect(rowLinks(render())).toEqual([["Docs", 'class="text-sm"'], ["Blog", 'class="text-sm"'], ["Jobs", 'class="text-sm"']])
  expect(rowLinks(render({}, { previewLinklessButtons: true })).map(([, attrs]) => attrs))
    .toEqual(Array(3).fill('class="text-sm" href="#"'))
  // Jobs moved first and renamed, Docs given a page, Blog removed, Press added without a destination yet.
  const list1 = [
    { itemId: "c", link1Label: "Careers", link1: { type: "external", url: "https://example.org/jobs", openInNewTab: true, noFollow: true } },
    { itemId: "a", link1Label: "Docs", link1: { type: "internal", pageId: "sales" } },
    { itemId: "d", link1Label: "Press", link1: { type: "none" } },
  ]
  expect(rowLinks(render({ list1 }))).toEqual([
    ["Careers", 'class="text-sm" href="https://example.org/jobs" target="_blank" rel="noopener noreferrer nofollow"'],
    ["Docs", 'class="text-sm" href="/sales"'],
    ["Press", 'class="text-sm"'],
  ])
})

describe("row links: one map level of the link proof", () => {
  // Two lists (two links per row in the first), and the block's own link.
  const row = (a: string, b: string) => `<li class="flex"><a>${a}</a><a>${b}</a></li>`
  const paste = `<section><ul class="grid">${row("One", "Two")}${row("Three", "Four")}</ul>` +
    "<ol><li><a>X</a></li><li><a>Y</a></li></ol><a>Top</a></section>"
  const built = emitBlockForCreate(parseBlockHtml(paste), identity)
  const split = "{Array.isArray(primary.list2)"
  const attrs = (n: number) => `blockLinkAttrs(item0.link${n}, ctx)`
  const label = "`primary.list1[${index0}].link1Label`"
  const text = `<Text fields={fields} fieldPath={${label}} ctx={ctx} as="span" />`

  async function layers(body: string, preview?: object) {
    const { spec } = await built
    const withSample = preview ? { ...spec, preview: { primary: { ...spec.preview!.primary as object, ...preview } } } : spec
    const { rendererSource } = scaffoldBlock(withSample, { customRendererBody: body })
    const descriptor = { primary: specToPrimitive(spec.primary), coverage: spec.coverage, preview: withSample.preview }
    return {
      expression: fromCodeRendererFailure(body, spec.primary.fields),
      binding: validateRendererBindings(rendererSource, spec.type, descriptor, true),
      save: await previewBlockSpecPersistence(withSample, { rendererBody: body }).then(() => "accepted", (error: Error) => error.message),
      rendererSource,
    }
  }
  // Change only the first list (before the second list's map).
  const inFirst = (body: string, change: (part: string) => string) => {
    const at = body.indexOf(split)
    return change(body.slice(0, at)) + body.slice(at)
  }

  it("admits the converter's own rows: two links per row, a second list and the block's own link", async () => {
    const output = await built
    expect(output.creatable, output.reason).toBe(true)
    expect(output.spec.coverage!.map(entry => entry.path)).toEqual(
      ["primary.list1[].link1", "primary.list1[].link2", "primary.list2[].link1", "primary.link1"])
    const result = await layers(output.rendererBody)
    expect(result).toMatchObject({ expression: undefined, binding: [], save: "accepted" })
  })

  const swap = (part: string) => part.replace(/item0\.link([12])/g, (_, n) => `item0.link${3 - Number(n)}`)
  it.each([
    // The decisive case: every other condition holds, yet each label would lead to the other destination.
    ["two links in the same row with their destinations swapped", (b: string) => inFirst(b, swap), true],
    ["a label with a fixed row index", (b: string) => inFirst(b, p => p.replace(`fieldPath={${label}}`, 'fieldPath="primary.list1[0].link1Label"')), true],
    ["another row's destination", (b: string) => inFirst(b, p => p.replaceAll("item0.link1", "primary.list1[0].link1")), true],
    ["a destination read by the map index", (b: string) => inFirst(b, p => p.replaceAll("item0.link1", "primary.list1[index0].link1")), true],
    ["a label from another list", (b: string) => inFirst(b, p => p.replace(label, "`primary.list2[${index0}].link1Label`")), true],
    ["the block's own link inside a row", (b: string) => inFirst(b, p => p.replaceAll("item0.link1", "primary.link1")), true],
    ["mismatched navigation props", (b: string) => inFirst(b, p => p.replace(`target={${attrs(1)}?.target}`, `target={${attrs(2)}?.target}`)), true],
    ["two labels in one row link", (b: string) => inFirst(b, p => p.replace(`${text}</a>`, `${text}${text}</a>`)), true],
    ["a detached label", (b: string) => inFirst(b, p => p.replace(`${text}</a>`, `</a>${text}`)), true],
    ["an extra guard on the map", (b: string) => b.replace("{Array.isArray(primary.list1)", "{ctx.locale && Array.isArray(primary.list1)"), true],
    ["an href without the preview fallback", (b: string) => inFirst(b, p => p.replace(' ?? (ctx.previewLinklessButtons ? "#" : void 0)', "")), true],
    ["a row link outside its map", (b: string) => {
      const second = b.slice(b.indexOf(split))
      const link = second.slice(second.indexOf("<a "), second.indexOf("</a>") + 4)
      return b.replace(link, "").replace(/<\/section>$/, `${link}</section>`)
    }, true],
    // The grammar admits each map alone; only the whole-renderer count refuses the copy.
    ["two maps over the same list", (b: string) => {
      const list = b.slice(b.indexOf('<ul className="grid">'), b.indexOf("</ul>") + 5)
      return b.replace(list, list + list)
    }, false],
  ])("refuses %s", async (_, change, grammar) => {
    const { rendererBody } = await built
    const hostile = change(rendererBody)
    expect(hostile).not.toBe(rendererBody)
    const result = await layers(hostile)
    expect(!!result.expression, result.expression).toBe(grammar)
    expect(result.binding).not.toEqual([])
    expect(result.save).not.toBe("accepted")
  })

  it("refuses the swapped pair even when the sample fills every destination", async () => {
    const { rendererBody } = await built
    const filled = (label: string) => ({ link1Label: label, link1: { type: "external", url: "https://example.org" },
      link2Label: label, link2: { type: "external", url: "https://example.org/2" } })
    const result = await layers(inFirst(rendererBody, swap), { list1: [filled("One"), filled("Three")] })
    expect(result.binding.join()).toContain("primary.list1[].link1 needs content unless its label and destination share one canonical link")
    expect(result.save).not.toBe("accepted")
  })

  it("refuses a shadowed blockLinkAttrs in the full renderer source", async () => {
    const { rendererBody, spec } = await built
    const { rendererSource } = await layers(rendererBody)
    const shadowed = rendererSource.replace("const content =", 'const blockLinkAttrs = (link: unknown, context: unknown) => ({ href: "/elsewhere" })\n  const content =')
    expect(shadowed).not.toBe(rendererSource)
    const failures = validateRendererBindings(shadowed, spec.type, { primary: specToPrimitive(spec.primary), coverage: spec.coverage }, true)
    expect(failures.join()).toContain("shadowed kit/descriptor import blockLinkAttrs")
    expect(failures.join()).toContain("unqualified a.href")
  })

  // Review of list unit 2: a local function declaration shadows the imported helper, so every label
  // would lead to "/elsewhere". Rows and the block's own link use the same helper.
  it.each([
    ["row links", () => built],
    ["the block's own link", () => emitBlockForCreate(parseBlockHtml('<section><a href="/old">Contact sales</a></section>'), identity)],
  ])("refuses a local function blockLinkAttrs in the full renderer source: %s", async (_, emit) => {
    const { rendererBody, spec } = await emit()
    const { rendererSource } = scaffoldBlock(spec, { customRendererBody: rendererBody })
    const shadowed = rendererSource.replace("const content =",
      'function blockLinkAttrs(link: unknown, context: unknown) { return { href: "/elsewhere" } }\n  const content =')
    expect(shadowed).not.toBe(rendererSource)
    const failures = validateRendererBindings(shadowed, spec.type, { primary: specToPrimitive(spec.primary), coverage: spec.coverage }, true)
    expect(failures.join()).toContain("shadowed kit/descriptor import blockLinkAttrs")
  })

  it("refuses a list read through an alias in the full renderer source", async () => {
    const { rendererBody, spec } = await built
    const { rendererSource } = await layers(rendererBody)
    const aliased = rendererSource.replace("const content =", "const rows = primary.list1\n  const content =")
      .replace("{Array.isArray(primary.list1) && primary.list1.map(", "{Array.isArray(rows) && rows.map(")
    expect(aliased).toContain("rows.map(")
    const failures = validateRendererBindings(aliased, spec.type, { primary: specToPrimitive(spec.primary), coverage: spec.coverage }, true)
    expect(failures.join()).toContain("primary.list1[].link1 needs content unless its label and destination share one canonical link")
  })
})
