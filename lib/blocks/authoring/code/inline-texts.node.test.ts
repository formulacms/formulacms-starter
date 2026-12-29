// Release 0.5.9 unit 2: a short text of a new block takes bold, italic and links, when nothing else changes with it.
import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it, test } from "vitest"
import { anchor, bound, duplicateSaved, listOf, none, pair, renderer, rows, saveBlock, words } from "@/test-utils/link-blocks"
import { blockPaths } from "@/lib/site/paths"
import { parseBlockSpecJson } from "../persist"
import { primitiveToSpec, specToPrimitive, type BlockSpec, type FieldSpec } from "../scaffold"
import { aiBlockFrom, aiBlockWithoutPaste, heldSpec, type AiAnswer } from "./answer-block"
import { withInlineTexts } from "./inline-texts"
import { readContentList } from "./content-list"
import { compareBlock } from "./compare-block"
import { finalBlock } from "./adapt-paste"

const text: FieldSpec = { kind: "text" }
const inline: FieldSpec = { kind: "richText", config: { profile: "inline", smallEditor: true } }
const doc = (words: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: words }] }] })
const empty = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })
const title: FieldSpec = { kind: "richText", config: { contract: "title", heading: { role: "blockTitle", level: 2 } } }
const rich = (path: string, as = "span", classes = "") => `<RichText ${bound(path, classes)} as="${as}" />`
const box = (inside: string, classes = "p-4") => `<section className="${classes}">${inside}</section>`

const paste = `<section class="p-4"><span class="rounded-full px-3 text-xs">New season</span><h2 class="text-3xl">Our trips</h2><p class="mt-4 text-lg">Three trips, one harbour.</p>
<ul class="grid gap-6"><li class="rounded-xl p-6"><p class="font-medium">Anna Berg</p><span class="text-sm">Skipper</span></li><li class="rounded-xl p-6"><p class="font-medium">Tom Lind</p><span class="text-sm">Cook</span></li></ul>
<a class="mt-6 underline" href="/trips">See all trips</a></section>`
const answer: AiAnswer = {
  fields: { badge: text, heading: title, intro: text, people: listOf({ name: text, job: text }), ...pair(1) },
  sample: { badge: "New season", heading: "Our trips", intro: "Three trips, one harbour.", people: [{ name: "Anna Berg", job: "Skipper" }, { name: "Tom Lind", job: "Cook" }], link1: none, link1Label: "See all trips" },
  body: box(`${words("primary.badge", "span", "rounded-full px-3 text-xs")}<RichText ${bound("primary.heading", "text-3xl")} />${words("primary.intro", "p", "mt-4 text-lg")}
<ul className="grid gap-6">${rows(0, "primary", "people", "rounded-xl p-6", `${words("primary.people[${index0}].name", "p", "font-medium")}${words("primary.people[${index0}].job", "span", "text-sm")}`)}</ul>${anchor("primary", 1, "primary.", "mt-6 underline")}`),
}
const kinds = (fields: Record<string, FieldSpec>): Record<string, unknown> => Object.fromEntries(Object.entries(fields).map(([name, field]) =>
  [name, field.kind === "list" && field.item.kind === "group" ? kinds(field.item.fields) : field.kind === "richText" ? field.config.smallEditor ? "inline" : field.config.contract ?? field.config.profile : field.kind]))
const wanted = { badge: "inline", heading: "title", intro: "inline", people: { name: "inline", job: "inline" }, link1: "link", link1Label: "text" }

test("a badge, a paragraph and a name in a list take marks; the title and the label of a link stay as they are", async () => {
  const block = await aiBlockFrom(paste, "Harbour trips", answer)
  expect(block).toMatchObject({ ok: true, faults: [] })
  if (!block.ok) return
  expect(kinds(block.spec.primary.fields)).toEqual(wanted)
  expect(block.spec.primary.fields.badge).toEqual(inline)
  expect(block.spec.preview!.primary).toMatchObject({ badge: doc("New season"), intro: doc("Three trips, one harbour."), link1Label: "See all trips",
    people: [{ name: doc("Anna Berg"), job: doc("Skipper") }, { name: doc("Tom Lind"), job: doc("Cook") }] })
  expect(block.body).toContain(rich("primary.badge", "span", "rounded-full px-3 text-xs"))
  // Each text has the tag and the classes that it had.
  const html = (spec: BlockSpec, body: string) => renderer(spec, body).render(spec.preview!.primary as object)
  const { heading } = block.spec.preview!.primary as { heading: string }
  const plain = html({ ...block.spec, primary: { kind: "group", fields: answer.fields }, preview: { primary: { ...answer.sample, heading } } },
    block.body.replace(/<RichText (?=[^>]* as=")/g, "<Text "))
  const inner = html(block.spec, block.body)
  const tags = (html: string) => html.replace(/ data-[\w-]+="[^"]*"/g, "").replace(/<span class="\[&amp;_a\][^"]*">([^<]*)<\/span>/g, "$1")
  expect(inner).not.toBe(plain)
  expect(tags(inner)).toBe(tags(plain))
}, 30_000)

test("a block from a description gets the same texts", async () => {
  const block = await aiBlockWithoutPaste("Harbour trips", answer)
  expect(block).toMatchObject({ ok: true })
  if (block.ok) expect(kinds(block.spec.primary.fields)).toEqual(wanted)
}, 30_000)

test("the title of a block from a description has the heading font of the site once; a paste keeps its own", async () => {
  const heading = (classes: string) => `<RichText ${bound("primary.heading", classes)} />`
  const held = async (classes: string) => {
    const block = await aiBlockWithoutPaste("Harbour trips", { ...answer, body: answer.body.replace(heading("text-3xl"), heading(classes)) })
    if (!block.ok) throw new Error(block.reason)
    return /<RichText [^>]*fieldPath="primary.heading"[^>]*>/.exec(block.body)?.[0]
  }
  expect(await held("text-3xl")).toBe(heading("text-3xl font-public-heading"))
  expect(await held("font-public-heading text-3xl")).toBe(heading("font-public-heading text-3xl"))
  const pasted = await aiBlockFrom(paste, "Harbour trips", answer)
  expect(pasted.ok && pasted.body).not.toContain("font-public-heading")
}, 30_000)

/** The kind that one text of an answer gets. `at`: its code; `more`: what else the answer has. */
function given(at: string, field: FieldSpec = text, sample: unknown = "Open daily", more: Partial<Record<"fields" | "sample", object>> = {}, classes?: string) {
  const made = withInlineTexts({ fields: { note: field, ...more.fields as object }, sample: { note: sample, ...more.sample }, body: box(at, classes) })
  return made.fields.note!.kind === "richText" ? made.sample.note : "plain"
}
const note = (classes = "", as = "span") => words("primary.note", as, classes)

describe("a text stays plain", () => {
  it.each([
    ["in a link", anchor("primary", 1, "primary.", "", `${words("primary.link1Label")}${note()}`)],
    ["in a button", `<button type="button">${note()}</button>`],
    ["in the line that opens a part", `<details><summary><span className="font-bold">${note()}</span></summary><p>a</p></details>`],
    ["read by a screen reader only", note("sr-only")],
    ["in a box for a screen reader only", `<div className="mt-2 sr-only md:not-sr-only">${note()}</div>`],
    ["as the name of another part", `<div id="hours">${note()}</div><ul aria-labelledby="hours other"></ul>`],
    ["with a class of its tag for each child", note("rounded-full *:font-bold")],
    ["with a class of its tag for a span inside", note("[&>span]:text-red-500")],
    ["with a class of a box round it for a span inside", `<div className="flex md:[&_span]:font-bold"><div>${note()}</div></div>`],
    ["when a class asks for a span inside", `<div className="has-[span]:p-4">${note()}</div>`],
    ["at one of its two places", `${note()}<div className="sr-only">${note()}</div>`],
  ])("%s", (_name, at) => expect(given(at)).toBe("plain"))

  it("with a setting of its own, as a link label, or when it is drawn nowhere", () => {
    expect(given(note(), { kind: "text", config: { maxLength: 40 } })).toBe("plain")
    expect(given(note(), text, "Open daily", { fields: { go: { kind: "link", config: { pairsWith: "note" } } } })).toBe("plain")
    expect(given("")).toBe("plain")
  })
  it("with a value that a text with marks does not keep letter for letter", () => {
    for (const value of ["Pier 4\nOld harbour", "Open  daily", "Open ", 7]) expect(given(note(), text, value)).toBe("plain")
    // One row that cannot change keeps all rows as they are.
    const list = withInlineTexts({ fields: { rows: listOf({ note: text }) }, sample: { rows: [{ note: "Open daily" }, { note: "Pier 4\nOld harbour" }] },
      body: box(`<ul>${rows(0, "primary", "rows", "", words("primary.rows[${index0}].note"))}</ul>`) })
    expect(list.fields).toEqual({ rows: listOf({ note: text }) })
    expect(list.sample).toEqual({ rows: [{ note: "Open daily" }, { note: "Pier 4\nOld harbour" }] })
    expect(list.body).not.toContain("<RichText")
  })
})

test("a decoration, a drawing or a condition of the tag itself does not keep a text plain", () => {
  for (const classes of ["before:content-['x']", "hover:underline first:mt-0 dark:text-white", "[&>svg]:size-3 [&_svg]:shrink-0 [&_a]:underline", "has-[>svg]:px-2", "truncate"])
    expect([classes, given(note(classes, "p"))]).toEqual([classes, doc("Open daily")])
  expect(given(note(), { kind: "text", optional: true }, "")).toBe(empty)
  expect(given(note(), text, "10 000 € <b> \"a\" 🚤")).toBe(doc("10 000 € <b> \"a\" 🚤"))
})

test("an empty text is an empty text with marks, and is refused with the words of today", async () => {
  const crew: AiAnswer = { fields: { crew: listOf({ name: text }) }, sample: { crew: [{ name: "Anna Berg" }, { name: "" }] },
    body: box(`<ul>${rows(0, "primary", "crew", "", words("primary.crew[${index0}].name", "p"))}</ul>`) }
  expect(withInlineTexts(crew).sample).toEqual({ crew: [{ name: doc("Anna Berg") }, { name: empty }] })
  expect(await aiBlockWithoutPaste("Boat crew", crew)).toMatchObject({ ok: false, details: ["Invalid BlockSpec: preview.primary.crew.1.name needs content"] })
}, 30_000)

test("a pasted badge whose class styles its child spans stays a plain text, and the block has no fault", async () => {
  const classes = "rounded-full px-3 [&>span]:font-bold"
  const block = await aiBlockFrom(`<section class="p-4"><p class="${classes}">New season</p><p class="text-sm">Open daily</p></section>`, "Season", {
    fields: { badge: text, hours: text }, sample: { badge: "New season", hours: "Open daily" },
    body: box(`${words("primary.badge", "p", classes)}${words("primary.hours", "p", "text-sm")}`) })
  expect(block).toMatchObject({ ok: true, faults: [], spec: { primary: { fields: { badge: text, hours: inline } }, preview: { primary: { badge: "New season" } } } })
}, 30_000)

test("a mark that AI writes itself is gone, on both ways", async () => {
  const story: AiAnswer = { fields: { story: { kind: "richText", config: { profile: "full", smallEditor: true } }, rows: listOf({ more: { kind: "richText", config: { profile: "inline", smallEditor: true } } }) },
    sample: { story: doc("We started with one boat."), rows: [{ more: doc("Today") }, { more: doc("we have three") }] },
    body: box(`${rich("primary.story", "div", "text-sm")}<ul>${rows(0, "primary", "rows", "", rich("primary.rows[${index0}].more", "p"))}</ul>`) }
  const written = `<section class="p-4"><div class="text-sm">We started with one boat.</div><ul><li><p>Today</p></li><li><p>we have three</p></li></ul></section>`
  for (const block of [await aiBlockFrom(written, "Our story", story), await aiBlockWithoutPaste("Our story", story)]) {
    if (!block.ok) throw new Error(block.reason)
    expect(kinds(block.spec.primary.fields)).toEqual({ story: "full", rows: { more: "inline" } })
    expect(JSON.stringify(block.spec)).not.toContain("smallEditor")
  }
}, 30_000)

test("an answer that is no answer gives the refusal of today", async () => {
  for (const fields of [null, { note: null }, { note: { kind: "list" } }, { rows: { kind: "list", item: null } }])
    expect(await aiBlockFrom(paste, "Harbour trips", { fields, sample: null, body: answer.body } as never)).toMatchObject({ ok: false })
}, 30_000)

test("a block that was held before the update is accepted as it is", () => {
  const read = readContentList(paste)
  if (!read.ok) throw new Error(read.refused.code)
  const spec = parseBlockSpecJson(JSON.stringify({ type: "harbour-trips", label: "Harbour trips", description: "Harbour trips", icon: "Layers", group: "misc",
    primary: { kind: "group", fields: answer.fields }, preview: { primary: answer.sample },
    coverage: [{ path: "primary.link1", status: "structural", reason: "Link destination with a separately bound text label." }] }), { newBlock: true })
  const { firstTag } = compareBlock(read.list, { fields: spec.primary.fields, sample: spec.preview!.primary as never, body: answer.body })
  const old = finalBlock({ type: spec.type, paste: read.list, body: answer.body, firstTag, fields: spec.primary.fields, spacingRemStep: 0.25 })
  if (!old.ok) throw new Error(old.faults.join())
  expect(heldSpec(paste, { spec, body: old.body, styleSource: old.styleSource })?.primary.fields).toEqual(answer.fields)
})

describe("the mark for the small editor", () => {
  let root: string | undefined
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }) })

  it("stands in the saved definition and in that of a copy; a field without it is written as before", async () => {
    const block = await aiBlockWithoutPaste("Harbour trips", { ...answer, fields: { ...answer.fields, story: { kind: "richText", config: { profile: "inline" } } }, sample: { ...answer.sample, story: "Since 1984." },
      body: answer.body.replace("</section>", `${rich("primary.story", "p")}</section>`) })
    if (!block.ok) throw new Error(block.reason)
    root = await saveBlock(block.spec, block.body)
    const source = (type: string) => readFileSync(join(root!, blockPaths(type, root!).descriptor), "utf8")
    const saved = source("harbour-trips")
    expect(saved.match(/smallEditor: true/g)).toHaveLength(4)
    expect(saved).toContain('story: richText({ profile: "inline" })')
    expect(await duplicateSaved("harbour-trips", "Harbour copy", root)).toEqual({ type: "harbour-copy" })
    expect(source("harbour-copy").match(/smallEditor: true/g)).toHaveLength(4)
  }, 60_000)

  it("goes through the reader and the writer of a definition", () => {
    const old: FieldSpec = { kind: "richText", config: { profile: "inline" } }
    for (const field of [inline, old]) {
      expect(JSON.stringify(primitiveToSpec(specToPrimitive(field)))).toBe(JSON.stringify(field))
    }
  })
})
