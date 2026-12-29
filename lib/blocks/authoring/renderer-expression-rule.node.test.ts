import { createRequire } from "node:module"
import { resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import { describe, expect, it } from "vitest"
import type { FieldSpec } from "./scaffold"
import { emitBlock } from "./code/emit"
import { parseBlockHtml } from "./code/parse-html"
import { aiClassAllowed, aiRendererResult, fromCodeRendererFailure, fromCodeRowKey } from "./renderer-expression-rule"

// Real converter output holding every form it writes: title, text, kept
// whitespace, a nav label, a sized image, a standalone link with decoration,
// a button link and a drawing.
const paste = '<section class="py-8"><h2>Title</h2><p>Intro</p><pre class="x"> <b>a</b> </pre>' +
  '<nav aria-label="Main"><img src="https://dummyimage.com/600x400" width="600" height="400" alt=""></nav>' +
  '<a href="/x" class="btn">Go <span aria-hidden="true">→</span></a><button class="b">Open</button>' +
  '<svg viewBox="0 0 1 1" class="w-4"><path d="M0 0"/></svg></section>'
const emitted = emitBlock(parseBlockHtml(paste), { label: "Grammar", type: "grammar" })
if ("reason" in emitted) throw new Error(emitted.reason)
const body = emitted.rendererBody
const fields = emitted.spec.primary.fields
const root = '<section className="py-8 contain-paint">'
const link1 = "blockLinkAttrs(primary.link1, ctx)"

function edit(from: string, to: string, all = false) {
  expect(body).toContain(from)
  return all ? body.replaceAll(from, to) : body.replace(from, to)
}
const child = (markup: string) => edit(root, root + markup)

describe("From code renderer grammar", () => {
  it("accepts the converter's own output", () => {
    expect(fromCodeRendererFailure(body, fields)).toBeUndefined()
  })

  // Case 1: hostile emitted bodies, given to the check directly.
  it.each([
    ["an environment read on the root", edit(root, '<section className="py-8 contain-paint" data-x={process.env.SOME_SECRET}>')],
    ["a child process", child('<div data-x={process.getBuiltinModule("node:child_process").execSync("id").toString()}></div>')],
    ["a call other than blockLinkAttrs", edit(link1, "resolveLink(primary.link1, ctx)")],
    ["a member read outside the link forms", child("<div>{ctx.locale}</div>")],
    ["a JSX spread attribute", child("<div {...primary}></div>")],
    ["a JSX spread child", child("<div>{...primary.items}</div>")],
    ["a literal event handler", child('<div onclick="alert(1)"></div>')],
    ["a literal event handler in link content", edit('<span aria-hidden="true" />', '<span aria-hidden="true" onclick="alert(1)" />')],
    ["an iframe document", child('<iframe srcDoc="<script>alert(1)</script>"></iframe>')],
    ["a script element", child("<script></script>")],
    ["a raw href string", edit(`href={${link1}?.href ?? (ctx.previewLinklessButtons ? "#" : void 0)}`, 'href="https://example.com"')],
    ["a template literal", child("<div className={`x`}></div>")],
    ["an arrow function", child("<div>{(() => null)()}</div>")],
    ["a new expression", child("<div data-x={new Date()}></div>")],
    ["two roots", body + body],
    ["an extra statement", body + ";globalThis.x = 1"],
    ["an undeclared fieldPath", edit('fieldPath="primary.intro"', 'fieldPath="primary.secret"')],
    ["a fieldPath of another field kind", edit('fieldPath="primary.intro"', 'fieldPath="primary.image1"')],
    ["an undeclared link", edit("primary.link1,", "primary.link9,", true)],
    ["a wrong link key", edit(`rel={${link1}?.rel}`, `rel={${link1}?.href}`)],
    ["an optional call", edit(link1, "blockLinkAttrs?.(primary.link1, ctx)")],
    ["an extra argument", edit(link1, "blockLinkAttrs(primary.link1, ctx, primary)")],
    ["two links in one link form", edit(`target={${link1}?.target}`, "target={blockLinkAttrs(primary.link2, ctx)?.target}")],
    ["a Text host outside span, p and div", edit('as="p"', 'as="script"')],
    ["visible text as a child", child("Hello")],
  ])("refuses %s", (_case, hostile) => {
    expect(hostile).not.toBe(body)
    expect(fromCodeRendererFailure(hostile, fields)).toBeTruthy()
  })
})

// Lists unit 1, correction (a): the grammar admits exactly the list form From code writes.
describe("From code renderer grammar for generated lists", () => {
  const listPaste = '<section class="py-8"><h2>Title</h2><ul class="mt-4">' +
    '<li class="flex"><img src="https://x.test/a.png" alt="A"><h3>One</h3><p>First</p></li>' +
    '<li class="flex"><img src="https://x.test/b.png" alt="B"><h3>Two</h3><p>Second</p></li></ul>' +
    "<ol><li>C</li><li>D</li></ol></section>"
  const listed = emitBlock(parseBlockHtml(listPaste), { label: "Grammar", type: "grammar" })
  if ("reason" in listed) throw new Error(listed.reason)
  const rows = listed.rendererBody
  const listFields = listed.spec.primary.fields
  const guard = "Array.isArray(primary.list1) && primary.list1.map"
  const callback = "(item0, index0) => (<li key={"
  const key = `key={${fromCodeRowKey}}`
  const text = "fieldPath={`primary.list1[${index0}].text`}"
  const rowEnd = '<Text fields={fields} fieldPath={`primary.list1[${index0}].text`} ctx={ctx} as="p" /></li>'
  function change(from: string, to: string) {
    expect(rows).toContain(from)
    return rows.replace(from, to)
  }
  const inRow = (markup: string) => change(rowEnd, rowEnd.replace("</li>", `${markup}</li>`))

  it("accepts the converter's own list output", () => {
    expect(Object.values(listFields).map(field => field.kind)).toEqual(["richText", "list", "list"])
    expect(rows).toContain(`{${guard}(${callback}`)
    expect(fromCodeRendererFailure(rows, listFields)).toBeUndefined()
  })

  it.each([
    ["a guard on another list", change(guard, "Array.isArray(primary.list2) && primary.list1.map")],
    ["a map over another list than its guard", change(guard, "Array.isArray(primary.list1) && primary.list2.map")],
    ["a map without its guard", change(`{${guard}`, "{primary.list1.map")],
    ["a guard other than Array.isArray", change(guard, "primary.list1 && primary.list1.map")],
    ["an optional map call", change(guard, "Array.isArray(primary.list1) && primary.list1?.map")],
    ["a map over a field that is not a list", rows.replaceAll("primary.list1", "primary.heading")],
    ["an undeclared list", rows.replaceAll("primary.list1", "primary.list9")],
    ["a renamed index", change(callback, "(item0, index1) => (<li key={")],
    ["an extra callback parameter", change(callback, "(item0, index0, all) => (<li key={")],
    ["a typed callback parameter", change(callback, "(item0: any, index0) => (<li key={")],
    ["an async callback", change(callback, "async (item0, index0) => (<li key={")],
    ["another key", change(key, "key={index0}")],
    ["a key that reads the row", change(key, "key={String(item0.itemId)}")],
    ["a row root other than li", change(`${callback}`, "(item0, index0) => (<div key={").replace("</li>))}</ul>", "</div>))}</ul>")],
    ["an event handler on the row", change(`${key} className="flex"`, `${key} className="flex" onClick={() => alert(1)}`)],
    ["a spread on the row", change(`<li ${key}`, `<li {...item0} ${key}`)],
    ["a fixed row index", change(text, 'fieldPath="primary.list1[0].text"')],
    ["an index expression", change(text, "fieldPath={`primary.list1[${index0 + 1}].text`}")],
    ["another list's row path", change(text, "fieldPath={`primary.list2[${index0}].text`}")],
    ["an undeclared row field", change(text, "fieldPath={`primary.list1[${index0}].secret`}")],
    ["a row field of another kind", change(text, "fieldPath={`primary.list1[${index0}].image1`}")],
    ["a block field read inside a row", change(text, 'fieldPath="primary.heading"')],
    ["a row path outside its list", change('fieldPath="primary.heading"', "fieldPath={`primary.list1[${index0}].title`}")],
    ["extra text in a row path", change(text, "fieldPath={`primary.list1[${index0}].text${\"\"}`}")],
    ["an environment read deep in a row", inRow("<div><span data-x={process.env.SOME_SECRET} /></div>")],
    ["a row value as a child", inRow("<span>{item0.text}</span>")],
    ["the index as a child", inRow("<span>{index0}</span>")],
    ["a list inside a row", inRow("<ul>{Array.isArray(primary.list2) && primary.list2.map((item0, index0) => (<li " +
      `${key}><Text fields={fields} fieldPath={\`primary.list2[\${index0}].text\`} ctx={ctx} as="span" /></li>))}</ul>`)],
    ["a link inside a row", inRow("<a href={blockLinkAttrs(primary.list1, ctx)?.href}>Go</a>")],
    ["a map outside ul and ol", change('<ul className="mt-4">', '<div className="mt-4">').replace("))}</ul>", "))}</div>")],
    ["a literal item beside the map", change('<ul className="mt-4">{', '<ul className="mt-4"><li />{')],
  ])("refuses %s", (_case, hostile) => {
    expect(hostile).not.toBe(rows)
    expect(fromCodeRendererFailure(hostile, listFields)).toBeTruthy()
  })
})

// Plan step 8a: what a block that AI writes may hold. The samples use every form of the instructions for AI.
describe("AI renderer grammar", () => {
  const text: FieldSpec = { kind: "text" }
  const symbol: FieldSpec = { kind: "icon" }
  const title = (heading: Extract<FieldSpec, { kind: "richText" }>["config"]["heading"]): FieldSpec =>
    ({ kind: "richText", config: { contract: "title", heading } })
  const link1: FieldSpec = { kind: "link", config: { pairsWith: "link1Label" } }
  const list = (fields: Record<string, FieldSpec>): FieldSpec => ({ kind: "list", item: { kind: "group", fields } })
  const aiFields: Record<string, FieldSpec> = {
    heading: title({ role: "blockTitle" }), intro: text, note: { kind: "richText", config: { profile: "inline" } },
    answer: { kind: "richText", config: { profile: "basic" } }, terms: { kind: "richText", config: { contract: "full" } },
    photo: { kind: "image" }, detailIcon: symbol, link1, link1Label: text,
    trips: list({
      symbol, name: title({ role: "itemTitle", parent: "primary.heading" }), link1, link1Label: text,
      details: list({ detail: text, link1, link1Label: text, stops: list({ stop: text }) }),
    }),
  }
  const kit = (tag: string, path: string, more: string) => `<${tag} fields={fields} fieldPath=${path} ctx={ctx} ${more} />`
  const icon = (path: string, more = 'place="tile" className="size-8 rounded-none bg-transparent [&>svg]:size-full"') => kit("KitIcon", path, more)
  const anchor = (receiver: string, label: string, extra = "") => {
    const read = `blockLinkAttrs(${receiver}.link1, ctx)?`
    return `<a className="mt-6 underline" href={${read}.href ?? (ctx.previewLinklessButtons ? "#" : void 0)} target={${read}.target} ` +
      `rel={${read}.rel} download={${read}.download}>${kit("Text", label, 'as="span"')}${extra}</a>`
  }
  const map = (receiver: string, name: string, depth: number, row: string) => `<ul className="grid">{Array.isArray(${receiver}.${name}) && ` +
    `${receiver}.${name}.map((item${depth}, index${depth}) => (<li key={${fromCodeRowKey.replace(/\b(item|index)0\b/g, `$1${depth}`)}} className="p-6">${row}</li>))}</ul>`
  const section = (children: string, attributes = 'className="py-8"') => `<section ${attributes}>${children}</section>`
  const heading = kit("RichText", '"primary.heading"', 'className="text-3xl font-bold"')
  const trip = "`primary.trips[${index0}]."
  const detail = trip + "details[${index1}]."
  const codes = (body: string) => aiRendererResult(body, aiFields).refused.map(({ code }) => code)

  it("accepts every form of the instructions", () => {
    const row = icon(`{${trip}symbol\`}`) + kit("RichText", `{${trip}name\`}`, 'className="font-semibold"') + anchor("item0", `{${trip}link1Label\`}`) +
      map("item0", "details", 1, icon('"primary.detailIcon"', 'place="left" className="size-4"') + kit("Text", `{${detail}detail\`}`, 'as="span"'))
    const body = section(`\n  ${heading}${kit("Text", '"primary.intro"', 'as="p" className="mt-4 text-lg"')}` +
      kit("RichText", '"primary.note"', 'as="span" className="text-sm"') + kit("KitImage", '"primary.photo"', 'placeholderSize="640x400" className="rounded-lg"') +
      anchor("primary", '"primary.link1Label"') + map("primary", "trips", 0, row))
    expect(aiRendererResult(body, aiFields)).toEqual({ refused: [] })
    expect(fromCodeRendererFailure(body, aiFields)).toBeTruthy()

    const inLink = section(anchor("primary", '"primary.link1Label"', icon('"primary.detailIcon"', 'place="right"')))
    expect(aiRendererResult(inLink, aiFields)).toEqual({ refused: [] })
    const nested = section(map("primary", "trips", 0, map("item0", "details", 1, anchor("item1", `{${detail}link1Label\`}`))))
    expect(aiRendererResult(nested, aiFields)).toEqual({ refused: [] })
  })

  it("accepts an icon at its pasted place, alone or in a line, and refuses any other place", () => {
    const placed = (place: string, more = "") => icon('"primary.detailIcon"', `place="${place}" className="w-5 h-5"${more}`)
    const alone = (tag: string) => section(`<div className="h-10 w-10 rounded-full">${tag}</div>`)
    const shape = ' placeholderClassName="rounded-full bg-neutral-200"'
    for (const body of [alone(placed("pasted")), alone(placed("pasted", shape)), section(`<div className="flex">${placed("pasted")}${kit("Text", '"primary.intro"', 'as="span"')}</div>`)]) {
      expect(aiRendererResult(body, aiFields)).toEqual({ refused: [] })
      expect(fromCodeRendererFailure(body, aiFields)).toBeTruthy()
    }
    for (const place of ["paste", "Pasted", "center", ""]) expect(codes(alone(placed(place)))).toEqual(["form"])
    expect(codes(alone(placed("pasted", ` placeholderClassName="[background-image:image-set('/x.png')]"`)))).toEqual(["class"])
    expect(codes(alone(placed("pasted", " placeholderClassName={primary.intro}")))).toEqual(["form"])
    expect(codes(section(kit("KitImage", '"primary.photo"', shape)))).toEqual(["form"])
  })

  it("refuses a <p> around a long text, which the browser would end before it (faqs 1)", () => {
    for (const path of ['"primary.answer"', '"primary.terms"']) {
      expect(codes(section(kit("RichText", path, 'className="px-4 pt-4"')))).toEqual([])
      expect(codes(section(`<p className="px-4 pt-4">${kit("RichText", path, "")}</p>`))).toEqual(["form"])
      expect(codes(section(kit("RichText", path, 'as="p"')))).toEqual(["form"])
    }
    expect(codes(section(`<p className="text-sm">${kit("RichText", '"primary.note"', 'as="span"')}</p>`))).toEqual([])
  })

  it("accepts a part that opens and closes in its exact form, and names each other form", () => {
    const question = (more = "") => `<summary className="p-4">${kit("RichText", `{${trip}name\`}`, "")}${icon(`{${trip}symbol\`}`)}${more}</summary>`
    const inList = (more: string, inside = question()) => section(map("primary", "trips", 0, `<details className="group"${more}>\n${inside}${anchor("item0", `{${trip}link1Label\`}`)}</details>`))
    const alone = (more: string, summary = kit("Text", '"primary.intro"', 'as="span"')) =>
      section(`<details${more}><summary>${summary}</summary>${kit("RichText", '"primary.answer"', "")}</details>`)
    const whats = (body: string) => aiRendererResult(body, aiFields).refused.map(({ what }) => what)
    const group = " name={`fc-g1-${block.id}`}"
    for (const body of [inList(""), inList(" open={index0 === 0}"), inList(` open={true}${group}`), alone(""), alone(` id="more" open={true}${group}`)]) {
      expect(whats(body)).toEqual([])
      expect(fromCodeRendererFailure(body, aiFields)).toBeTruthy()
    }
    const wrong = (body: string) => { expect(whats(body)).toHaveLength(1); return whats(body)[0] }
    expect(wrong(inList("", question() + question()))).toMatch(/exactly one <summary>/)
    expect(wrong(inList("", ""))).toMatch(/exactly one <summary>/)
    expect(wrong(inList("", question(anchor("item0", `{${trip}link1Label\`}`))))).toMatch(/a link in a <summary>/)
    expect(wrong(alone("", ""))).toMatch(/without a title or a text field/)
    // A site owner may put a link in a rich text.
    expect(wrong(alone("", kit("RichText", '"primary.note"', "")))).toMatch(/a rich text in a <summary>/)
    for (const open of [" open={index1 === 0}", " open={index0 === 1}", " open={!!item0.name}"]) expect(wrong(inList(open))).toMatch(/only open=\{true\}, or open=\{index0 === 0\}/)
    expect(wrong(alone(" open={index0 === 0}"))).toMatch(/only open=\{true\}$/)
    expect(wrong(alone(" open"))).toMatch(/open is written open=\{true\}/)
    for (const name of [' name="faq"', " name={`fc-g1-${ctx.locale}`}", " name={`fc-g1-${block.id}-${index0}`}"]) expect(wrong(inList(name))).toMatch(/^name of <details>/)
  })

  it("accepts a third list level, with the index of each level at its place", () => {
    const lines = (row: string) => section(map("primary", "trips", 0, map("item0", "details", 1, row)))
    const third = (path: string) => lines(map("item1", "stops", 2, kit("Text", `{${path}\`}`, 'as="span"')))
    expect(codes(third(detail + "stops[${index2}].stop"))).toEqual([])
    expect(codes(third(detail + "stops[${index1}].stop"))).toEqual(["form"])
    // Only an icon may stand outside the list that draws it.
    expect(codes(lines(kit("Text", `{${trip}link1Label\`}`, 'as="span"')))).toEqual(["form"])
  })

  it("accepts names and roles as plain strings, away from links only", () => {
    const named = 'id="trips" role="group" aria-label="Trips" data-tone="calm"'
    expect(codes(section(`<div ${named}>${heading}</div>`, `className="py-8 contain-paint" ${named}`))).toEqual([])
    expect(codes(section(`<div ${named}>${anchor("primary", '"primary.link1Label"')}</div>`))).toEqual(["form"])
  })

  const child = (markup: string) => section(`${heading}${markup}`)
  it.each([
    ["an address in the code", child('<a href="https://boats.test/">x</a>'), "form"],
    ["an address in a data attribute", child('<div data-map="https://boats.test/a.png"></div>'), "form"],
    ["a script", child("<script></script>"), "form"],
    ["a style tag", child("<style></style>"), "form"],
    ["a style attribute", child('<div style="color: red"></div>'), "form"],
    ["a foreign object", child('<svg viewBox="0 0 1 1"><foreignObject></foreignObject></svg>'), "form"],
    ["an animation", child('<svg viewBox="0 0 1 1"><animate attributeName="x" /></svg>'), "form"],
    ["an event handler", child("<div onClick={() => alert(1)}></div>"), "form"],
    ["raw HTML", child('<div dangerouslySetInnerHTML={{ __html: "x" }}></div>'), "form"],
    ["a spread", child("<div {...primary}></div>"), "form"],
    ["a call", child("<div>{fetch(primary.intro)}</div>"), "form"],
    ["a name outside the list", child("<div>{window.name}</div>"), "form"],
    ["visible text", child("<p>All aboard</p>"), "form"],
    ["a comment", child("<div>{/* hidden */}</div>"), "form"],
    ["a comment in a tag", child("<div /* hidden */></div>"), "form"],
    ["a comment in the last tag", `<section>${heading}</section /* hidden */>`, "form"],
    ["a comment after the block", `${section(heading)} // hidden`, "syntax"],
    ["a table", child("<table></table>"), "form"],
    ["a gradient", child('<svg viewBox="0 0 1 1"><defs><linearGradient id="a" /></defs></svg>'), "complex-drawing"],
    ["a reference in a drawing", child('<svg viewBox="0 0 1 1"><path d="M0 0" fill="url(#a)" /></svg>'), "complex-drawing"],
    ["a picture in a class", child("<div className=\"[background-image:image-set('/x.png')]\"></div>"), "class"],
    ["a picture in the class of an icon", child(icon('"primary.detailIcon"', "place=\"tile\" className=\"[background-image:image-set('/x.png')]\"")), "class"],
    ["a picture in the class of a drawing", child("<svg className=\"[background-image:image-set('/x.png')]\"><path d=\"M0 0\" /></svg>"), "class"],
    ["an entity in a class", child('<div className="bg-[url&#40;/x.png&#41;]"></div>'), "class"],
    ["a class that reaches the root", child('<div className="[section:has(&)]:contain-none"></div>'), "class"],
    ["an inline root", section(heading, 'className="inline contain-paint"'), "containment"],
    ["a root without containment", section(heading, 'className="contain-none!"'), "containment"],
    ["a root without a box at one width", section(heading, 'className="md:contents"'), "containment"],
    ["a root out of the page", section(heading, 'className="absolute contain-paint"'), "containment"],
    ["a root out of the page at one width", section(heading, 'className="md:absolute contain-paint"'), "containment"],
    ["a root out of the page behind a bracket", section(heading, 'className="min-[640px]:absolute contain-paint"'), "containment"],
    ...["[&_]:fixed", "[&:hover_]:fixed", "[&_]:contain-none", "[&_]:contents"].map(token =>
      [`a root with ${token}`, section(heading, `className="${token} contain-paint"`), "containment"]),
    ["another root", "<div></div>", "form"],
    ["code that cannot be parsed", "<section><p></section>", "syntax"],
  ])("refuses %s", (_case, body, code) => {
    expect(codes(body)).toEqual([code])
  })

  it("lets a decoration of the root stand free, and refuses each wrong child and each wrong class", () => {
    expect(codes(section(heading, 'className="before:absolute contain-paint"'))).toEqual([])
    // These speak of an element inside the root.
    expect(codes(section(heading, 'className="[&_img]:absolute [&_span]:contents contain-paint"'))).toEqual([])
    const body = section(`<div><script></script><p>Hi</p></div>${heading}<div className="mask-[none]"></div>`)
    expect(aiRendererResult(body, aiFields).refused).toEqual([
      { code: "form", what: "unsupported child", offset: body.indexOf("<script") },
      { code: "form", what: "visible text", offset: body.indexOf("Hi</p>") },
      { code: "class", what: "mask-[none]", offset: body.indexOf('className="mask') },
    ])
  })

  it.each([
    ["md:mt-[20px]", true], ["bg-[#1f2937]", true], ["text-(--ink)", true], ["dark:bg-(--ink)/50", true], ["[&>svg]:size-full", true],
    ["md:[&_p]:mt-4", true], ["data-[state=open]:flex", true], ["min-[640px]:w-[18px]", true], ["[&~*]:hidden", false], ["[.dark_&]:flex", false],
    ["[clip-path:circle()]", false], ["bg-[url(/x.png)]", false], ["bg-(image:--x)", false], ["before:content-['']", false], ["w-[calc(1px)]", false],
    ["[&_p]:[&_a]:mt-4", false], ["flex;", false], ["a\\\\b", false],
    // What the Block editor writes on a formatted text: a repair of the block keeps it.
    ["lg:[&>.prose]:text-[14px]!", true], ["max-md:[&>.prose]:leading-[1.6]!", true], ["rich:text-on-surface-muted", true], ["dark:rich:text-[#6B6860]", true],
    // The forms with more than one value, and what stands close to them.
    ["bg-[url(x)_0_1px]", false], ["shadow-[0_1px_url(x)]", false], ["shadow-[0_1px_-2px_#000]", false], ["shadow-[#000_0_1px]", false], ["shadow-[0_1px_#000_#fff]", false],
    // A shadow of the root is not held by its paint containment: this one covers the screen.
    ["shadow-[0_0_0_100vmax_#0008]", false], ["md:shadow-[0_0_0_100vw_#0008]!", false], ["shadow-[0_1px_2%_#000]", false],
    ["[clip-path:url(#a)]", false], ["[clip-path:circle(-1px)]", false], ["[clip-path:circle(1px);position:fixed]", false], ["[clip-path:circle(1px)]:flex", false],
    ["md:[position:fixed]", false], ["w-[calc(100%-var(--x))]", false], ["w-[calc(100%-calc(1px+1rem))]", false], ["ml-[calc(100%-1px)]", false], ["w-[calc(100%-1)]", false],
    ["w-[calc(100%-1px/**/)]", false], ["grid-cols-['a'_1fr]", false], ["grid-cols-[0fr]", false], ["grid-cols-[1fr_-1px]", false], ["grid-cols-[minmax(0,1fr)]", false], ["-w-[calc(100%-1px)]", false],
  ])("class %s: %s", (token, allowed) => {
    expect(aiClassAllowed(token)).toBe(allowed)
  })

  // Classes of real pastes. Tailwind writes a space for `_` and around the sign in calc().
  it("a form with more than one value draws exactly what it says", async () => {
    const forms: [token: string, property: string, value: string][] = [
      ["[clip-path:circle(50%)]", "clip-path", "circle(50%)"], ["[clip-path:circle(4rem)]", "clip-path", "circle(4rem)"],
      ["grid-cols-[24px_1fr]", "grid-template-columns", "24px 1fr"], ["grid-rows-[auto_10%_.5fr]", "grid-template-rows", "auto 10% .5fr"],
      ["shadow-[0_4px_9px_-4px_rgba(51,45,45,0.7)]", "--tw-shadow", "0 4px 9px -4px var(--tw-shadow-color, rgba(51,45,45,0.7))"],
      ["shadow-[0.25rem_0.25rem_#121212]", "--tw-shadow", "0.25rem 0.25rem var(--tw-shadow-color, #121212)"],
      ["w-[calc(100%-2rem)]", "width", "calc(100% - 2rem)"], ["min-h-[calc(100dvh_-_4rem_-_1px)]", "min-height", "calc(100dvh - 4rem - 1px)"],
      ["px-[calc(1rem+2px)]", "padding-inline", "calc(1rem + 2px)"], ["gap-x-[calc(1rem+2px)]", "column-gap", "calc(1rem + 2px)"],
    ]
    expect(forms.filter(([token]) => !aiClassAllowed(token) || !aiClassAllowed(`md:hover:${token}`) || !aiClassAllowed(`[&>img]:${token}!`))).toEqual([])
    const postcss = createRequire(createRequire(resolve("package.json")).resolve("@tailwindcss/postcss"))("postcss")
    const { root } = await postcss([tailwind({ base: process.cwd(), optimize: false })])
      .process(`@import "tailwindcss" source(none);\n@source inline(${JSON.stringify(forms.map(([token]) => token).join(" "))});`, { from: resolve("app/forms.css") })
    const drawn: string[][] = []
    root.walkDecls((decl: { prop: string; value: string; parent: { selector?: string } }) => {
      const token = decl.parent.selector?.slice(1).replace(/\\(.)/g, "$1")
      if (forms.some(([one]) => one === token) && decl.prop !== "box-shadow") drawn.push([token!, decl.prop, decl.value])
    })
    expect(drawn.sort()).toEqual(forms.sort())
  }, 60_000)
})
