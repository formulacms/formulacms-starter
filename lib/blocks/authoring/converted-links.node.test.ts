// The rules for links in the code of a saved block. The blocks here are those that From code wrote
// before release 0.5.5: they stand in sites, and a changed copy of them must never lead a label to another address.
import { describe, expect, it } from "vitest"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { convertedBlock } from "@/test-utils/converted-blocks"
import { external, none, renderer } from "@/test-utils/link-blocks"
import { assertCompleteSample } from "./factory-policy"
import { previewBlockSpecPersistence } from "./persist"
import { aiRendererResult } from "./renderer-expression-rule"
import { specToPrimitive, type BlockSpec, type FieldSpec } from "./scaffold"

type Name = Parameters<typeof convertedBlock>[0]
const page = { type: "internal", pageId: "sales" }
const paths = { pagePaths: { sales: "/sales" } }
/** The block as a visitor sees it, after these edits of the content editor. */
const drawn = (name: Name, edits = {}, context = {}) => {
  const { spec, body } = convertedBlock(name)
  return renderer(spec, body).render({ ...spec.preview!.primary as object, ...edits }, { ...paths, ...context })
}
/** What the check says about the whole file of the block, after a change in it. */
const checked = (name: Name, change = (source: string) => source) => {
  const { spec, body } = convertedBlock(name)
  let changed = true
  const { validate } = renderer(spec, body, source => { const next = change(source); changed = next !== source; return next })
  return { changed, failures: validate() }
}
const refused = (name: Name, change: (source: string) => string) => {
  const { changed, failures } = checked(name, change)
  expect(changed).toBe(true)
  expect(failures).not.toEqual([])
  return failures.join("\n")
}
const before = (declaration: string) => (source: string) => source.replace("const content =", `${declaration}\n  const content =`)
const navigation = /href=\{[^}]+\} target=\{[^}]+\} rel=\{[^}]+\} download=\{[^}]+\}/
const fallback = ' ?? (ctx.previewLinklessButtons ? "#" : void 0)'

it.each(["link", "button", "wrappedLink", "wrappedButton", "twoLinks", "twoButtons", "buttonWithClass", "linkInTag", "linkInRows", "rowLinks", "footerLinks",
  "everyForm", "lists", "prices", "colouredPrices", "darkTwins", "linkAndRows", "everyKit"] as const)("a block with %s stays right and can be saved", async name => {
  const { spec, body } = convertedBlock(name)
  expect(aiRendererResult(body, spec.primary.fields, true)).toEqual({ refused: [] })
  expect(checked(name).failures).toEqual([])
  await expect(previewBlockSpecPersistence(spec, { rendererBody: body })).resolves.toMatchObject({ unrenderedFields: [] })
})

describe("the address of a link", () => {
  it("is left out while it is empty, and is # in the preview of the block editor only", () => {
    const editor = { previewLinklessButtons: true }
    expect(drawn("link")).toContain("<a><span>Contact sales</span></a>")
    expect(drawn("link", { link1: page })).toContain('<a href="/sales">')
    expect(drawn("link", { link1: page }, editor)).toContain('<a href="/sales">')
    expect(drawn("link", {}, editor)).toContain('<a href="#">')
  })

  it("follows the edits of the content editor", () => {
    const html = drawn("link", { link1Label: "Sales", link1: { ...external("https://example.org/contact"), openInNewTab: true, noFollow: true } })
    expect(html).toContain('href="https://example.org/contact" target="_blank" rel="noopener noreferrer nofollow"')
    expect(html).toContain(">Sales</span>")
    expect(drawn("link", { link1: page })).not.toMatch(/target=|rel=/)
  })

  it("makes a link of the one button that has it", () => {
    expect(drawn("twoButtons").match(/<button type="button"/g)).toHaveLength(2)
    expect(drawn("twoButtons")).not.toContain("href=")
    const edited = drawn("twoButtons", { link2: page })
    expect(edited.match(/<button type="button"/g)).toHaveLength(1)
    expect(edited).toMatch(/<a [^>]*href="\/sales"[^>]*><span>Watch our story/)
  })

  it("has no other replacement for an empty address than #", () => {
    expect(checked("link", source => source.replace(fallback, "")).failures).toEqual([])
    for (const other of [' ?? "#"', fallback.replace("#", "/old"), fallback.replace("previewLinklessButtons", "locale"),
      fallback.replace("void 0", "undefined"), fallback.replace("void 0", "void 1")])
      expect(refused("link", source => source.replace(fallback, other)), other).toContain("unqualified a.href")
    expect(refused("link", source => before('const undefined = "#"')(source.replace("void 0", "undefined")))).toContain("unqualified a.href")
  })
})

describe("one label, one address", () => {
  const swap = (text: string) => text.replace(/primary\.link([12])/g, (_, n) => `primary.link${3 - Number(n)}`)
  it.each(["twoLinks", "twoButtons"] as const)("%s: neither the addresses nor the labels can change places", name => {
    const parts = [/blockLinkAttrs\([^)]+\)\?\./g, /primary\.link[12]Label/g, ...["href", "target", "rel", "download"].map(prop => new RegExp(`${prop}=\\{[^}]+\\}`, "g")),
      ...(name === "twoButtons" ? [/<button .*?<\/button>/g, /blockLinkAttrs\([^)]+\)\s*\?/g] : [])]
    for (const part of parts) refused(name, source => source.replace(part, swap))
  })

  // A repeated card can close over shared actions. Neither action may borrow the address of the other.
  it.each([
    ["destructured", "const { href } = blockLinkAttrs(primary.link2, ctx) ?? {}", "href"],
    ["renamed", "const { href: salesHref } = blockLinkAttrs(primary.link2, ctx) ?? {}", "salesHref"],
    ["intermediate", "const attrs = blockLinkAttrs(primary.link2, ctx) ?? {}; const { href: salesHref } = attrs", "salesHref"],
    ["result alias", "const attrs = blockLinkAttrs(primary.link1, ctx)", "attrs?.href"],
    ["resolver alias", "const resolve = blockLinkAttrs", "resolve(primary.link1, ctx)?.href"],
  ])("refuses a %s address instead of the direct read", (_, declaration, read) => {
    expect(refused("twoLinks", source => before(declaration)(source).replace(navigation, `href={${read}}`))).toContain("unqualified a.href")
  })

  it("refuses two links with only their destructured addresses swapped", () => {
    expect(refused("twoLinks", source => before(`const { href: salesHref } = blockLinkAttrs(primary.link2, ctx) ?? {}
    const { href: storyHref } = blockLinkAttrs(primary.link1, ctx) ?? {}`)(source)
      .replace(/<a href=[^>]+>/, "<a href={salesHref}>").replace(/<a href=\{blockLinkAttrs[^>]+>/, "<a href={storyHref}>"))).toContain("unqualified a.href")
  })

  it.each(["href", "target", "rel", "download"])("refuses %s from a value of the code, even on its own", name => {
    expect(refused("link", source => before(`const { ${name}: value } = blockLinkAttrs(primary.link1, ctx) ?? {}`)(source)
      .replace(navigation, `${name}={value}`))).toContain(`unqualified a.${name}`)
  })

  it.each([
    ["hidden anchor", "<a ", "<a hidden "],
    ["extra anchor metadata", "<a ", '<a data-state="off" '],
    ["hidden button", "<button ", "<button hidden "],
    ["extra button metadata", "<button ", '<button aria-hidden="true" '],
    ["different button class", '<button type="button" className="', '<button type="button" className="hidden '],
    ["dynamic class", 'className="inline-flex"', "className={ctx.locale}"],
    ["extra condition", "{blockLinkAttrs(", "{ctx.locale && blockLinkAttrs("],
    ["nested condition", "{blockLinkAttrs(", "{ctx.locale ? null : blockLinkAttrs("],
    ["alternate button type", 'type="button"', 'type="submit"'],
    ["optional resolver", "blockLinkAttrs(", "blockLinkAttrs?.("],
    ["hidden Text", "<Text ", "<Text hidden "],
    ["hidden wrapper", "<span>", "<span hidden>"],
    ["missing attribute", "rel={blockLinkAttrs(primary.link1, ctx)?.rel}", ""],
    ["raw address", /href=\{[^}]+\}/g, "href={primary.link1.url}"],
    ["no button for an empty address", /<button .*?<\/button>/, "null"],
  ])("refuses a button with: %s", (_, from, to) => {
    refused("buttonWithClass", source => typeof from === "string" ? source.replaceAll(from, to) : source.replace(from, to))
  })

  it("refuses a link that stands only under a condition on its label", () => {
    expect(refused("linkInTag", source => source.replace("<div>", '{!fields.isEmpty("primary.link1Label") && <div>').replace("</div>", "</div>}"))).toContain("unqualified a.href")
  })
})

describe("the proof that the code draws the address", () => {
  const open = '<section className="contain-paint">', close = "</section>"
  const inside = (name: Name) => convertedBlock(name).body.slice(open.length, -close.length)
  const anchor = inside("link")
  const label = anchor.slice(anchor.indexOf("<Text"), anchor.indexOf("</a>"))
  const section = (children: string, own = open) => `${own}${children}${close}`
  const empty = convertedBlock("link").spec
  const filled = { ...empty, preview: { primary: { link1Label: "Contact sales", link1: external("https://example.org") } } }

  async function refusesToSave(spec: BlockSpec, body: string) {
    expect(renderer(spec, body).validate()).not.toEqual([])
    await expect(previewBlockSpecPersistence(spec, { rendererBody: body })).rejects.toThrow(/field coverage|opaque JSX attribute spread/)
  }
  // Also a sample with an address is no proof that the code uses the field.
  it.each([
    ["two links with the address", section(anchor + anchor)],
    ["an address in the code", section(`<a href="/contact">${label}</a>`)],
    ["a label without a link", section(label)],
  ])("refuses %s, with and without an address in the sample", async (_, body) => {
    await refusesToSave(empty, body)
    await refusesToSave(filled, body)
  })

  it.each([
    ["a button in a tag that can be hidden", section(`<div hidden={fields.isEmpty("primary.link1")}>${inside("button")}</div>`)],
    ["a link under a condition", section(`{!fields.isEmpty("primary.link1") && <div>${anchor}</div>}`)],
    ["a tag with a spread around the link", section(`<div {...ctx}>${anchor}</div>`)],
    ["a section with a computed class", section(anchor, "<section className={ctx.locale}>")],
    ["a second label with an address in the code", section(`${anchor}<a href="/contact">${label}</a>`)],
  ])("refuses %s", async (_, body) => { await refusesToSave(empty, body) })
})

describe("the sample of a link without an address", () => {
  const sample = (field: FieldSpec, value: unknown): BlockSpec => {
    const { spec } = convertedBlock("link")
    spec.primary.fields.link1Label = field
    return { ...spec, preview: { primary: { link1Label: value, link1: none } } }
  }
  it("needs a label, and its line in the coverage", () => {
    const { spec } = convertedBlock("link")
    expect(() => assertCompleteSample(spec)).not.toThrow()
    expect(() => assertCompleteSample({ ...spec, coverage: [] })).toThrow(/needs content/)
    expect(() => assertCompleteSample(sample({ kind: "text" }, ""))).toThrow(/needs content/)
  })

  it.each<[FieldSpec, unknown]>([
    [{ kind: "image" }, { url: "/team.jpg", alt: "Team" }],
    [{ kind: "icon" }, "Phone"],
    [{ kind: "richText", config: { profile: "inline" } }, "Contact sales"],
    [{ kind: "link" }, external("https://example.org")],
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
    [{ kind: "ref", ref: "button" }, { label: "Sales", icon: "Phone", enabled: true, link: external("https://example.org") }],
    [{ kind: "list", item: { kind: "text" } }, ["Sales"]],
  ])("refuses a label of %j", (field, value) => {
    expect(() => assertCompleteSample(sample(field, value))).toThrow(/primary\.link1 needs content/)
  })
})

describe("links in rows", () => {
  const rowLinks = (html: string) => [...html.matchAll(/<a ([^>]*)><span>([^<]*)<\/span><\/a>/g)].map(m => [m[2], m[1]])
  it("are drawn in the order of the rows, after rows are edited, added, removed and moved", () => {
    expect(rowLinks(drawn("footerLinks"))).toEqual([["Docs", 'class="text-sm"'], ["Blog", 'class="text-sm"'], ["Jobs", 'class="text-sm"']])
    expect(rowLinks(drawn("footerLinks", {}, { previewLinklessButtons: true })).map(([, attrs]) => attrs)).toEqual(Array(3).fill('class="text-sm" href="#"'))
    // Jobs moved first and renamed, Docs given a page, Blog removed, Press added without an address yet.
    const list1 = [
      { itemId: "c", link1Label: "Careers", link1: { ...external("https://example.org/jobs"), openInNewTab: true, noFollow: true } },
      { itemId: "a", link1Label: "Docs", link1: page },
      { itemId: "d", link1Label: "Press", link1: none },
    ]
    expect(rowLinks(drawn("footerLinks", { list1 }))).toEqual([
      ["Careers", 'class="text-sm" href="https://example.org/jobs" target="_blank" rel="noopener noreferrer nofollow"'],
      ["Docs", 'class="text-sm" href="/sales"'],
      ["Press", 'class="text-sm"'],
    ])
  })

  // Two lists, with two links in each row of the first, and a link of the block itself.
  const { spec, body } = convertedBlock("rowLinks")
  const at = body.indexOf("{Array.isArray(primary.list2)")
  const inFirst = (change: (part: string) => string) => change(body.slice(0, at)) + body.slice(at)
  const attrs = (n: number) => `blockLinkAttrs(item0.link${n}, ctx)`
  const label = "`primary.list1[${index0}].link1Label`"
  const text = `<Text fields={fields} fieldPath={${label}} ctx={ctx} as="span" />`
  const swapped = inFirst(part => part.replace(/item0\.link([12])/g, (_, n) => `item0.link${3 - Number(n)}`))
  const grammar = (code: string) => aiRendererResult(code, spec.primary.fields, true).refused
  const save = (own: BlockSpec, rendererBody: string) => previewBlockSpecPersistence(own, { rendererBody }).then(() => "accepted", (error: Error) => error.message)

  it.each([
    // Every other condition holds, yet each label would lead to the address of the other.
    ["two links of a row with their addresses swapped", swapped, true],
    ["a label with a fixed row index", inFirst(p => p.replace(`fieldPath={${label}}`, 'fieldPath="primary.list1[0].link1Label"')), true],
    ["the address of another row", inFirst(p => p.replaceAll("item0.link1", "primary.list1[0].link1")), true],
    ["an address read by the index of the row", inFirst(p => p.replaceAll("item0.link1", "primary.list1[index0].link1")), true],
    ["a label of another list", inFirst(p => p.replace(label, "`primary.list2[${index0}].link1Label`")), true],
    ["the link of the block inside a row", inFirst(p => p.replaceAll("item0.link1", "primary.link1")), true],
    ["the target of another link", inFirst(p => p.replace(`target={${attrs(1)}?.target}`, `target={${attrs(2)}?.target}`)), true],
    ["two labels in one link", inFirst(p => p.replace(`${text}</a>`, `${text}${text}</a>`)), true],
    ["a label beside its link", inFirst(p => p.replace(`${text}</a>`, `</a>${text}`)), true],
    ["another condition on the list", body.replace("{Array.isArray(primary.list1)", "{ctx.locale && Array.isArray(primary.list1)"), true],
    ["an address without the # of the preview", inFirst(p => p.replace(fallback, "")), true],
    ["the link of a row outside its list", (() => {
      const second = body.slice(at)
      const link = second.slice(second.indexOf("<a "), second.indexOf("</a>") + 4)
      return body.replace(link, "").replace(/<\/section>$/, `${link}</section>`)
    })(), true],
    // The grammar takes each list alone. Only the count over the whole code refuses the copy.
    ["two maps over the same list", body.replace(/<ul className="grid">.*?<\/ul>/, "$&$&"), false],
  ])("refuses %s", async (_, hostile, inGrammar) => {
    expect(hostile).not.toBe(body)
    expect(grammar(hostile).length > 0, JSON.stringify(grammar(hostile))).toBe(inGrammar)
    expect(renderer(spec, hostile).validate()).not.toEqual([])
    expect(await save(spec, hostile)).not.toBe("accepted")
  })

  it("refuses the swapped addresses also when the sample fills every address", async () => {
    const row = (name: string) => ({ link1Label: name, link1: external("https://example.org"), link2Label: name, link2: external("https://example.org/2") })
    const primary = { ...spec.preview!.primary as object, list1: [row("One"), row("Three")] }
    expect(renderer(spec, swapped).validate(primary).join()).toContain("primary.list1[].link1 needs content unless its label and destination share one canonical link")
    expect(await save({ ...spec, preview: { primary } }, swapped)).not.toBe("accepted")
  })

  it("refuses a list that is read through another name", () => {
    expect(refused("rowLinks", source => before("const rows = primary.list1")(source)
      .replace("{Array.isArray(primary.list1) && primary.list1.map(", "{Array.isArray(rows) && rows.map(")))
      .toContain("primary.list1[].link1 needs content unless its label and destination share one canonical link")
  })

  // A function of the file with the name of the helper would send every label to "/elsewhere".
  it.each(["rowLinks", "link"] as const)("refuses another blockLinkAttrs in the file: %s", name => {
    for (const declaration of ['const blockLinkAttrs = (link: unknown, context: unknown) => ({ href: "/elsewhere" })',
      'function blockLinkAttrs(link: unknown, context: unknown) { return { href: "/elsewhere" } }'])
      expect(refused(name, before(declaration))).toContain("shadowed kit/descriptor import blockLinkAttrs")
  })
})

it("a page with a list of links needs one row, and in each row that is shown both the address and the label", () => {
  const { spec } = convertedBlock("footerLinks")
  const gaps = (list1: unknown) => blockFieldGaps({ primary: specToPrimitive(spec.primary) }, { id: "b1", type: spec.type, enabled: true, primary: { list1 } })
    .map(({ code, path, emptyPaths }) => [code, path, ...emptyPaths ?? []].join(" "))
  const row = { link1Label: "Pricing", link1: page }
  expect(gaps([row, { ...row, link1: none }])).toEqual(["link_pair primary.list1.1.link1 primary.list1.1.link1"])
  expect(gaps([row, { ...row, link1Label: "" }])).toEqual(["link_pair primary.list1.1.link1 primary.list1.1.link1Label"])
  expect(gaps([row, { link1Label: "", link1: none, enabled: false }])).toEqual([])
  for (const empty of [[], undefined, [{ ...row, enabled: false }]]) expect(gaps(empty)).toEqual(["required_empty primary.list1"])
})
