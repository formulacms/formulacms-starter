import { describe, expect, it } from "vitest"
import { emitBlock } from "./code/emit"
import { parseBlockHtml } from "./code/parse-html"
import { fromCodeRendererFailure, fromCodeRowKey } from "./renderer-expression-rule"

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
