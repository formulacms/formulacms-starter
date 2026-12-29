import { describe, expect, it } from "vitest"
import type { FieldSpec } from "../scaffold"
import { aiRendererResult, fromCodeRendererFailure } from "../renderer-expression-rule"
import { adaptationFaults, adaptPaste, finalBlock } from "./adapt-paste"
import type { ContentList } from "./check-types"
import { compareBlock } from "./compare-block"
import { readContentList } from "./content-list"

const fields: Record<string, FieldSpec> = {
  first: { kind: "text" }, second: { kind: "text" }, photo: { kind: "image" }, icon: { kind: "icon" }, link1: { kind: "link" }, link1Label: { kind: "text" },
}
const sample = { first: "By boat", second: "Or by train", photo: { alt: "Harbour" }, icon: "", link1: { type: "none" }, link1Label: "Book" }
const text = (name: string, classes = "", as = "p") =>
  `<Text fields={fields} fieldPath="primary.${name}" ctx={ctx}${classes && ` className="${classes}"`} as="${as}" />`
const both = text("first") + text("second")
const pasted = "<p>By boat</p><p>Or by train</p>"

function listOf(paste: string): ContentList {
  const read = readContentList(paste)
  if (!read.ok) throw new Error(read.refused.code)
  return read.list
}
/** The whole way of a block: compared with its paste, adapted, tidied and checked. */
function finish(paste: string, body: string, spacingRemStep: number | null = 0.25) {
  const list = listOf(paste)
  const { firstTag, faults } = compareBlock(list, { fields, sample, body })
  expect(faults).toEqual([])
  return finalBlock({ type: "trips", paste: list, body, firstTag, fields, spacingRemStep })
}
function finished(paste: string, body: string, step?: number | null) {
  const result = finish(paste, body, step)
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result
}
/** The final classes of a tag inside the section. */
const innerOf = (classes: string, step?: number | null) =>
  /<div className="([^"]*)"/.exec(finished(`<section><div class="${classes}">${pasted}</div></section>`, `<section><div className="${classes}">${both}</div></section>`, step).body)![1]

const style = `[data-block="trips"] {
  --public-block-padding: 0;
  --block-border-colour: currentColor;
}
[data-block="trips"] .prose {
  --tw-prose-body: currentColor;
  --tw-prose-headings: currentColor;
  --tw-prose-lead: currentColor;
  --tw-prose-links: currentColor;
  --tw-prose-bold: currentColor;
  --tw-prose-counters: currentColor;
  --tw-prose-bullets: currentColor;
  --tw-prose-quotes: currentColor;
  --tw-prose-captions: currentColor;
  --tw-prose-kbd: currentColor;
  --tw-prose-code: currentColor;
  --tw-prose-invert-body: currentColor;
  --tw-prose-invert-headings: currentColor;
  --tw-prose-invert-lead: currentColor;
  --tw-prose-invert-links: currentColor;
  --tw-prose-invert-bold: currentColor;
  --tw-prose-invert-counters: currentColor;
  --tw-prose-invert-bullets: currentColor;
  --tw-prose-invert-quotes: currentColor;
  --tw-prose-invert-captions: currentColor;
  --tw-prose-invert-kbd: currentColor;
  --tw-prose-invert-code: currentColor;
  --tw-prose-hr: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-quote-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-kbd-shadows: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-th-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-td-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-hr: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-quote-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-kbd-shadows: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-th-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-td-borders: color-mix(in oklab, currentColor 10%, transparent);
  --tw-prose-invert-pre-bg: rgb(0 0 0 / 80%);
}
[data-block="trips"] .prose:not([class*="prose-sm"], [class*="prose-base"], [class*="prose-lg"], [class*="prose-xl"], [class*="prose-2xl"]) {
  font-size: inherit;
  line-height: inherit;
}
`

describe("the final text of an AI block", () => {
  it.each([
    ["fixed sticky -mt-8 m-2 mbs-4 ms-px absolute -top-4 inset-x-0 w-screen min-w-[100vw] p-4", "p-4 contain-paint"],
    ["w-[calc(100vw)] min-w-[calc(100%-100dvw)] w-[calc(100%-2rem)] w-full", "w-[calc(100%-2rem)] w-full contain-paint"],
    // A calculated width with a part wider than the screen.
    ["w-[calc(110vw+1rem)] md:w-[calc(110vw+1rem)]! min-w-[calc(100vmax-1rem)] grid-cols-[110vw_1fr] w-[calc(90vw+1rem)]", "w-[calc(90vw+1rem)] contain-paint"],
    // Parts that make the screen together, and a grid as wide as the screen.
    ["w-[calc(50vw+50dvw)] md:grid-cols-[60vw_40vw] grid-cols-[100vw] grid-cols-[50vw_1fr] min-w-[calc(100%-50vw)]", "grid-cols-[50vw_1fr] min-w-[calc(100%-50vw)] contain-paint"],
    ["min-[640px]:-mt-8 data-[open]:sticky [&:hover]:fixed md:absolute! p-4", "p-4 contain-paint"],
    ["mx-auto relative inset-shadow-sm contain-paint p-4", "mx-auto relative inset-shadow-sm contain-paint p-4"],
    // What stands inside the tag, and its decorations.
    ["[&_img]:-mt-8 [&>p]:sticky *:mt-4 before:absolute before:-inset-px before:-z-1 after:fixed", "[&_img]:-mt-8 [&>p]:sticky *:mt-4 before:absolute before:-inset-px before:-z-1 after:fixed contain-paint"],
    ["contents md:contents! [&_span]:contents", "block md:block! [&_span]:contents contain-paint"],
  ])("the first tag: %s", (classes, final) => {
    const body = `<section className="${classes}">${both}</section>`
    const paste = listOf(`<section class="${classes}">${pasted}</section>`)
    const { firstTag } = compareBlock(paste, { fields, sample, body })
    const adapted = adaptPaste({ type: "trips", body, firstTag })
    expect(adapted).toEqual({ body: `<section className="${final}">${both}</section>`, styleSource: style })
    expect(adaptationFaults({ type: "trips", paste, before: body, after: adapted.body, styleSource: style, firstTag, spacingRemStep: null })).toEqual([])
  })

  it.each([
    ["sticky top-0 mt-4 md:fixed", "top-0 mt-4"],
    ["rounded-sm rounded-t-md rounded-tl-lg md:rounded-xl dark:rounded-s-2xl! rounded-ee-3xl [&_img]:rounded-4xl",
      "rounded-[0.25rem] rounded-t-[0.375rem] rounded-tl-[0.5rem] md:rounded-[0.75rem] dark:rounded-s-[1rem]! rounded-ee-[1.5rem] [&_img]:rounded-[2rem]"],
    ["rounded rounded-xs rounded-full rounded-none rounded-[6px]", "rounded rounded-xs rounded-full rounded-none rounded-[6px]"],
    ["contents hidden", "contents hidden"],
  ])("a tag inside it: %s", (classes, final) => {
    expect(innerOf(classes)).toBe(final)
  })

  // An underscore at the end is only a space: these speak of the tag itself.
  it.each([
    ["[&_]:fixed p-4", "p-4 contain-paint"],
    ["[&:hover_]:fixed p-4", "p-4 contain-paint"],
    ["[&_]:contents p-4", "[&_]:block p-4 contain-paint"],
    ["[&_]:contain-none p-4", undefined],
  ])("a bracket that ends on a space: %s", (classes, final) => {
    const result = finish(`<section class="${classes}">${pasted}</section>`, `<section className="${classes}">${both}</section>`)
    expect(result).toMatchObject(final ? { ok: true, body: `<section className="${final}">${both}</section>` } : { ok: false, refused: [{ code: "containment" }] })
  })

  it("the tidy step with three spacing steps", () => {
    const classes = "aspect-[16/9] min-h-[24rem] md:gap-x-[0.7rem] max-w-[24rem]"
    expect(innerOf(classes, 0.25)).toBe("aspect-16/9 min-h-96 md:gap-x-[0.7rem] max-w-[24rem]")
    expect(innerOf(classes, 0.35)).toBe("aspect-16/9 min-h-[24rem] md:gap-x-2 max-w-[24rem]")
    expect(innerOf(classes, null)).toBe("aspect-16/9 min-h-[24rem] md:gap-x-[0.7rem] max-w-[24rem]")
  })

  it("finds the first tag where AI kept it, moved it to the section, or put a section around it", () => {
    const paste = `<div class="sticky -mt-8 p-4">${pasted}</div>`
    expect(finished(paste, `<section className="sticky -mt-8 p-4">${both}</section>`).body).toBe(`<section className="p-4 contain-paint">${both}</section>`)
    const around = finished(paste, `<section><div className="-mt-8 p-4">${both}</div></section>`)
    expect(around.body).toBe(`<section className="contain-paint"><div className="p-4">${both}</div></section>`)
    expect(around.firstTag).toBe(around.body.indexOf("<div"))
    // The same margin on a tag inside the first one stays (O1).
    const inner = `<div className="mt-4 flex">${both}</div>`
    expect(finished(`<section class="mt-4 p-2"><div class="mt-4 flex">${pasted}</div></section>`, `<section className="mt-4 p-2">${inner}</section>`).body)
      .toBe(`<section className="p-2 contain-paint">${inner}</section>`)
  })

  it("several tags side by side have no first tag", () => {
    const two = `<section>${text("first", "mt-4")}${text("second", "mt-8")}</section>`
    const paste = '<p class="mt-4">By boat</p><p class="mt-8">Or by train</p>'
    expect(listOf(paste).elements.some(({ first }) => first)).toBe(false)
    const result = finished(paste, two)
    expect([result.body, result.firstTag]).toEqual([two.replace("<section>", '<section className="contain-paint">'), undefined])
    expect(compareBlock(listOf(paste), { fields, sample, body: two.replace("mt-4", "") }).faults).toMatchObject([{ check: "class-lost", expected: "mt-4" }])
  })

  it("a link that was a button stands alone: the button of the converter beside it is refused, and stays in the code of the converter", () => {
    const attrs = "blockLinkAttrs(primary.link1, ctx)"
    const label = text("link1Label", "", "span")
    const only = (classes: string) => `<section className="p-4${classes}><a className="mt-auto rounded" href={${attrs}?.href ?? (ctx.previewLinklessButtons ? "#" : void 0)} ${["target", "rel", "download"].map(key => `${key}={${attrs}?.${key}}`).join(" ")}>${label}</a></section>`
    const button = (classes: string) => `{${attrs} ? <a className="${classes}" ${["href", "target", "rel", "download"].map(key => `${key}={${attrs}?.${key}}`).join(" ")}>${label}</a> : <button type="button" className="${classes}">${label}</button>}`
    const card = '<div class="p-4"><button class="mt-auto rounded">Book</button></div>'
    const double = `<section className="p-4">${button("mt-auto rounded")}</section>`
    const body = double.replace("p-4", "p-4 contain-paint")
    expect(finished(card, only('"')).body).toBe(only(' contain-paint"'))
    expect(finish(card, double)).toEqual({ ok: false, body, faults: [], refused: [{ code: "form", what: "a link, or else a <button>: only the link may stand there", offset: body.indexOf("{blockLinkAttrs") }] })
    expect(fromCodeRendererFailure(body, fields)).toBeUndefined()
    // The rule for Save reads code of any writer.
    expect(aiRendererResult(body, fields, true)).toEqual({ refused: [] })
  })

  it("refuses when the first tag was not found and its class is still there", () => {
    // AI made one tag of two, so the comparison cannot tell which one it is.
    const result = finish(`<section class="-mt-8 p-4"><div class="grid">${pasted}</div></section>`, `<section className="-mt-8 p-4 grid">${both}</section>`)
    expect(result).toMatchObject({ ok: false, refused: [], faults: ["the first tag was not found, and its class -mt-8 is still there"] })
    // AI left the first tag out with its margin. The margin inside it is another one.
    const kept = `<section className="contain-paint">${text("first", "mt-4 font-bold")}${text("second")}</section>`
    expect(finished(`<div class="mt-4"><section><p class="mt-4 font-bold">By boat</p><p>Or by train</p></section></div>`, kept).body).toBe(kept)
  })

  it.each(["[position:fixed]", "[&~*]:hidden", "[--brand:#fff]", "bg-[url(/x.png)]"])("refuses %s on both class attributes", (token) => {
    const icon = (name: string) => `<section><KitIcon fields={fields} fieldPath="primary.icon" ctx={ctx} place="pasted" ${name}="size-5 ${token}" /></section>`
    for (const name of ["className", "placeholderClassName"]) expect(finalBlock({ type: "trips", paste: listOf(`<div>${pasted}</div>`), body: icon(name), fields, spacingRemStep: 0.25 }))
      .toMatchObject({ ok: false, refused: [{ code: "class", what: token }] })
  })
})

describe("the second check", () => {
  const paste = `<section class="sticky min-[640px]:-mt-8 [&_img]:-mt-8 [&_span]:contents px-4"><div class="relative before:absolute before:-z-1 rounded-lg">` +
    `<img class="aspect-[16/9]" alt="Harbour" src="https://placehold.co/800x450"></div><div class="text-black"><span class="font-bold">By boat</span> <span>Or by train</span></div></section>`
  const before = `<section className="sticky min-[640px]:-mt-8 [&_img]:-mt-8 [&_span]:contents px-4">
  <div className="relative before:absolute before:-z-1 rounded-lg"><KitImage fields={fields} fieldPath="primary.photo" ctx={ctx} className="aspect-[16/9]" placeholderNaturalSize="800x450" /></div>
  <div className="text-black">${text("first", "font-bold", "span")} ${text("second", "", "span")}</div>
</section>`
  const right = finished(paste, before)
  const check = (change: Partial<{ body: string; styleSource: string }> = {}) => {
    const { body, styleSource } = { ...right, ...change }
    return adaptationFaults({ type: "trips", paste: listOf(paste), before, after: body, styleSource, firstTag: 0, spacingRemStep: 0.25 })
  }

  it("finds the block right, and a second run changes nothing", () => {
    expect(right.body).toBe(before.replace("sticky min-[640px]:-mt-8 ", "").replace("px-4", "px-4 contain-paint")
      .replace("rounded-lg", "rounded-[0.5rem]").replace("aspect-[16/9]", "aspect-16/9"))
    expect(check()).toEqual([])
    expect(finalBlock({ type: "trips", paste: listOf(paste), body: right.body, firstTag: right.firstTag, fields, spacingRemStep: 0.25 })).toEqual(right)
  })

  it.each([
    ["a lost class (O6)", "before:-z-1 ", ""],
    ["another picture ratio (O4)", "aspect-16/9", "aspect-4/3"],
    ["another corner", "rounded-[0.5rem]", "rounded-[0.75rem]"],
    ["a corner that did not change", "rounded-[0.5rem]", "rounded-lg"],
    ["a class that follows the page", "[&_img]", "sticky [&_img]"],
    ["a margin behind a width", "[&_img]", "min-[640px]:-mt-8 [&_img]"],
    ["a lost class of a tag inside", "[&_img]:-mt-8 ", ""],
    ["another display inside", "[&_span]:contents", "[&_span]:block"],
    ["no containment", " contain-paint", ""],
    ["containment twice", "contain-paint", "contain-paint contain-paint"],
    ["one class more", "text-black", "text-black bg-white"],
    ["another field name", "primary.second", "primary.first"],
    ["a lost space between two fields", 'as="span" /> <Text', 'as="span" /><Text'],
    ["another tag", "<div className=\"text-black\">", "<p className=\"text-black\">"],
    ["one attribute more", "<div className=\"text-black\">", "<div className=\"text-black\" id=\"a\">"],
  ])("refuses %s", (_case, from, to) => {
    expect(right.body.split(from)).toHaveLength(2)
    expect(check({ body: right.body.replace(from, to) })).toHaveLength(1)
  })

  it("refuses one line more in the CSS file", () => {
    expect(right.styleSource).toBe(style)
    expect(check({ styleSource: style.replace("currentColor;\n}", "currentColor;\n  color: black;\n}") })).toHaveLength(1)
  })
})

describe("no colour of our own", () => {
  // A price card of D2: fixed dark text and no background, once with a colour name of the site.
  it.each(["", " border-border"])("adds no background and no text colour, card%s", (more) => {
    const card = `divide-y divide-gray-200${more} rounded-2xl border border-gray-200`
    const paste = `<section class="px-4"><div class="${card}"><p class="text-gray-900">By boat</p><p class="text-gray-700">Or by train</p></div></section>`
    const body = `<section className="px-4"><div className="${card}">${text("first", "text-gray-900")}${text("second", "text-gray-700")}</div></section>`
    const result = finished(paste, body)
    expect(result.body).toBe(body.replace("px-4", "px-4 contain-paint").replace("rounded-2xl", "rounded-[1rem]"))
    expect(result.styleSource).toBe(style)
  })
})
