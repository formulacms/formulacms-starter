import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { parseFragment } from "parse5"
import ts from "typescript"
import { image } from "@/convex/lib/blocks/primitives"
import { parsePMDoc, richTextToPlainText } from "@/convex/lib/richtext/pmText"
import { isWhitespaceChild, jsxProps, linklessFallback, linkRead, partForm } from "../renderer-expression-rule"
import { looksStructured, type FieldSpec } from "../scaffold"
import type { BlockReading, BlockToCheck, Mark, Occurrence } from "./check-types"
import { lookOf, settleParts, spaceBetween, type Box, type Shape, type Step } from "./content-list"
import { partMark, partMarkInRow } from "./part-mark"
import { containers, linkWrappers } from "./tree"

type Element = BlockReading["elements"][number]
type Jsx = ts.JsxElement | ts.JsxSelfClosingElement
/** A tag of the block, or the place around the whole body. `names`: what a row name or a row number stands for. */
type Host = { element: Element; box: Box; up?: Host; link?: Occurrence; names: Map<string, string>; rows: Occurrence["rows"] }

const kits: Readonly<Record<string, FieldSpec["kind"]>> = { Text: "text", RichText: "richText", KitImage: "image", KitIcon: "icon" }
const kept = /^(?:style|id|role|aria-.+|data-.+)$/
const known = /^(?:fields|fieldPath|ctx|as|place|width|height|placeholder(?:(?:Natural)?Size|ClassName)|key|href|target|rel|download|type|name|rows|htmlFor)$/
const plain = (text: string) => text.trim().replace(/\s+/g, " ")
const kids = (node: ts.JsxChild) => ts.isJsxElement(node) || ts.isJsxFragment(node) ? [...node.children] : []
const openingOf = (node: Jsx) => ts.isJsxElement(node) ? node.openingElement : node
// TypeScript keeps an entity in JSX as it is written.
const decoded = (text: string) => !text.includes("&") ? text
  : parseFragment(text).childNodes.map(node => "value" in node ? node.value : "").join("")
/** A text or a number in the code, also between braces. */
function wordOf(value?: ts.StringLiteral | ts.JsxExpression) {
  const read = value && ts.isJsxExpression(value) ? value.expression : value
  return read && (ts.isStringLiteralLike(read) || ts.isNumericLiteral(read)) ? read.text : undefined
}
/** A part of the code without its layout, to compare two. */
function formOf(node: ts.Node): string {
  const parts: string[] = []
  node.forEachChild(child => void parts.push(formOf(child)))
  const text = ts.isJsxText(node) ? drawnText(node.text) : "text" in node ? node.text : ""
  return ts.isJsxText(node) && !text ? "" : `${node.kind}${JSON.stringify(text)}(${parts.join("")})`
}
/** The words that JSX draws for a text over several lines. */
const drawnText = (text: string) =>
  decoded(text.replace(/[\t ]*\r?\n\s*/g, "\n").replace(/^\n|\n$/g, "").replace(/\n/g, " "))

type Part = NonNullable<Occurrence["parts"]>[number]
/** The marks of the editor, by the names of the comparison. */
const markNames: Readonly<Record<string, Mark | "link">> = { bold: "bold", italic: "italic", underline: "underline", strike: "strike",
  highlight: "highlight", subscript: "sub", superscript: "sup", link: "link" }
/** An attribute that only says how a link opens or looks. Any other one with a value sets where it goes. */
const noAddress = /^(?:target|rel|class|title)$/

/** What a rich text holds: its words, those of each paragraph, its styled words and its line breaks with their place, and an address or a picture. */
export function readRichText(stored: string, title: boolean) {
  const doc = parsePMDoc(stored)
  const parts: Part[] = []
  const paragraphs: string[] = []
  const breaks: { at: number }[] = []
  let [raw, address, picture] = ["", false, false]
  // Styled words over several text nodes are one part.
  let open = new Map<string, Part>()
  const visit = (node: unknown) => {
    const { type, text, content, ...rest } = (node ?? {}) as Record<string, unknown>
    const marks = Array.isArray(rest.marks) ? rest.marks as { type?: string; attrs?: Record<string, unknown> }[] : []
    // Any node may carry a link, a line break too.
    address ||= marks.some(mark => mark.type === "link" && Object.entries(mark.attrs ?? {}).some(([name, value]) => value && !noAddress.test(name)))
    picture ||= type === "image"
    if (type === "hardBreak") {
      raw += " "
      breaks.push({ at: raw.length })
    }
    if (type === "text") {
      const next = new Map<string, Part>()
      for (const mark of marks) {
        const key = JSON.stringify([mark.type, mark.type === "link" && Object.entries(mark.attrs ?? {}).sort()])
        const part = open.get(key) ?? { words: "", mark: markNames[mark.type ?? ""] ?? "other", classes: [], at: raw.length }
        if (!open.has(key)) parts.push(part)
        part.words = raw.slice(part.at) + String(text)
        next.set(key, part)
      }
      open = next
      raw += String(text)
    }
    if (Array.isArray(content)) content.forEach(visit)
    if (type !== "text" && type !== "hardBreak") {
      raw += " "
      open = new Map()
    }
  }
  for (const block of Array.isArray(doc?.content) ? doc.content : []) {
    const start = raw.length
    visit(block)
    const { type } = block as { type?: string }
    paragraphs.push((type === (title ? "heading" : "paragraph") ? "" : `${type}: `) + plain(raw.slice(start)))
  }
  settleParts(parts, raw, breaks)
  const value = doc ? plain(raw) : richTextToPlainText(stored)
  return { doc, value, paragraphs: doc || !value ? paragraphs : [value], parts: parts.filter(({ words }) => words), ...(breaks.length && { breaks }), address, picture }
}

/**
 * What the block draws with this sample: every list row by row, each content with
 * its field. It never runs the body. A form that it does not know goes to `unread`.
 * `inLink` and the `holds` of an element name an occurrence by its `order`.
 */
export function readBlock({ fields, sample, body }: BlockToCheck): BlockReading {
  const reading: BlockReading = { occurrences: [], elements: [], lists: [], unread: [] }
  const { occurrences, elements, lists, unread } = reading
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const [statement] = file.statements
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length ||
      file.statements.length !== 1 || !ts.isExpressionStatement(statement!)) {
    unread.push({ what: "the body could not be parsed", offset: 0 })
    return reading
  }
  let steps: Step[] = []
  let started = false

  function skip(node: ts.Node, what: string) {
    const offset = node.getStart(file)
    if (!unread.some(other => other.offset === offset && other.what === what)) unread.push({ what, offset })
  }

  const numberOf = (node: ts.Expression, names: Host["names"]) =>
    ts.isNumericLiteral(node) ? node.text : ts.isIdentifier(node) ? names.get(node.text) : undefined

  /** `primary`, a row name, and what follows it, as a place in the sample. */
  function pathOf(node: ts.Expression, names: Host["names"]): string | undefined {
    if (ts.isIdentifier(node)) return node.text === "primary" ? node.text : names.get(node.text)
    if (ts.isParenthesizedExpression(node)) return pathOf(node.expression, names)
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return
    const host = pathOf(node.expression, names)
    if (ts.isPropertyAccessExpression(node)) return host && `${host}.${node.name.text}`
    const row = numberOf(node.argumentExpression, names)
    return host && row && `${host}[${row}]`
  }

  /** The place that `fieldPath` names, with the row numbers of this row. A typed number stays. */
  function fieldPath(value: ts.Expression | undefined, names: Host["names"]) {
    const read = value && ts.isJsxExpression(value) ? value.expression : value
    if (!read || ts.isStringLiteralLike(read)) return read?.text
    if (!ts.isTemplateExpression(read)) return
    let path = read.head.text
    for (const { expression, literal } of read.templateSpans) {
      const row = numberOf(expression, names)
      if (!row) return
      path += row + literal.text
    }
    return path
  }

  function at(path = ""): { field?: FieldSpec; value: unknown } {
    const [first, ...keys] = path.match(/[\w$]+/g) ?? []
    let field: FieldSpec | undefined = { kind: "group", fields }
    let value: unknown = sample
    for (const key of keys) {
      field = field?.kind === "list" ? field.item
        : field?.kind === "group" && Object.hasOwn(field.fields, key) ? field.fields[key] : undefined
      value = value !== null && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key] : undefined
    }
    return { field: first === "primary" ? field : undefined, value }
  }

  function enter(node: Jsx, tag: string, host: Host, boxTag = tag) {
    const opening = openingOf(node)
    const props = jsxProps(opening)
    if (!props) skip(opening, `an attribute of ${tag}`)
    const element: Element = { id: `element-${elements.length + 1}`, tag, classes: [], attrs: [],
      offset: opening.getStart(file), ...(host.element.id && { parent: host.element.id }), holds: [], after: occurrences.length,
      ...(tag === "details" && { part: { open: false } }) }
    for (const [name, value] of props ?? []) {
      const text = wordOf(value)
      const form = element.part && ts.isJsxExpression(value) ? partForm(name, value.expression) : undefined
      if (form && name === "open") element.part!.open = !form.index || host.names.get(form.index.text) === "0"
      else if (form) element.part!.group = form.group
      else if (name === "className" && text !== undefined) element.classes = text.split(/\s+/).filter(Boolean)
      else if (kept.test(name) && text !== undefined) element.attrs.push({ name, value: name === partMark ? partMarkInRow(decoded(text), host.rows.at(-1)?.row ?? 0) : decoded(text) })
      else if (tag !== "svg" && !known.test(name)) skip(value, `${name} of ${tag}`)
    }
    elements.push(element)
    const me: Host = { ...host, element, up: host, box: { tag: boxTag, classes: element.classes, parent: host.box } }
    const literal = (name: string) => wordOf(props?.get(name))
    return { me, props, literal }
  }
  function within(me: Host, read: () => void) {
    steps.push({ at: "in", box: me.box })
    read()
    steps.push({ at: "out", box: me.box })
  }

  function add(kind: Occurrence["kind"], node: ts.Node, me: Host, more: Partial<Occurrence> = {}) {
    const spaced = started && !me.link?.spaceBefore
    const found: Occurrence = { kind, value: "", order: occurrences.length + 1, offset: node.getStart(file),
      element: me.element.id, rows: me.rows, ...(me.link && { inLink: String(me.link.order) }),
      ...(spaced && spaceBetween(steps)), ...more }
    occurrences.push(found)
    for (let host: Host | undefined = me; host; host = host.up) host.element.holds.push(String(found.order))
    // An empty text draws nothing, so the space before it still counts.
    if (kind !== "link" && (found.value || !/^t/.test(kind))) [steps, started] = [[], true]
    return found
  }
  function write(kind: "text" | "typed", raw: string, node: ts.Node, me: Host, more?: Partial<Occurrence>) {
    if (/^\s/.test(raw)) steps.push({ at: "space", box: me.box })
    if (kind === "typed" && !raw.trim()) return
    add(kind, node, me, { ...more, value: plain(raw) })
    if (/\S\s+$/.test(raw)) steps.push({ at: "space", box: me.box })
  }

  function kit(node: Jsx, name: string, host: Host) {
    const given = jsxProps(openingOf(node))
    const path = fieldPath(given?.get("fieldPath"), host.names)
    const { field, value } = at(path)
    if (!path || !field || field.kind !== kits[name]) return skip(node, `${name} without its field`)
    const bound = { path, pattern: path.replace(/\[\d+\]/g, "[]") }
    const title = field.kind === "richText" && field.config.contract === "title"
    // Without a tag of its own in the code, the element has the name of the component. A title writes its own h1 to h6 and does not use `as`.
    // (Only `host`, or an empty title, would change that; the rule for the code of a block refuses `host`.)
    // The rich text of one sentence is the exception: it is a span, so it stands in the line.
    const tag = (title ? undefined : wordOf(given?.get("as"))) ??
      (field.kind === "richText" && !title && (resolveFieldContract(field.config).profile ?? "inline") === "inline" ? "span" : name)
    // A tile and an icon at its pasted place are blocks. The other icons stand in the line, as a button does.
    // The CSS file of a pasted section puts the sign of an icon font in the line too (`keepCss`).
    const place = name === "KitIcon" ? wordOf(given?.get("place")) : undefined
    const isSign = place === "pasted" && /(?:^|\s)tag-(?:i|sign)(?:\s|$)/.test(wordOf(given?.get("className")) ?? "")
    const { me, literal } = enter(node, tag, host,
      { KitImage: "img", KitIcon: isSign ? "i" : place === "tile" || place === "pasted" ? "div" : "button", RichText: title ? "h2" : "div" }[tag] ?? tag)
    if (place) me.element.place = place
    within(me, () => {
      if (name === "Text") write("text", typeof value === "string" ? value : "", node, me, bound)
      else if (field.kind === "richText") add(title ? "title" : "text", node, me, { ...bound, ...richText(node, value, title),
        ...(title && { heading: { role: "blockTitle" as const, ...field.config.heading } }) })
      else if (name === "KitImage") {
        const pair = (size: string) => literal(size)?.split("x").map(Number) ?? []
        const [width = Number(literal("width")), height = Number(literal("height"))] = pair("placeholderSize")
        const [naturalWidth, naturalHeight] = pair("placeholderNaturalSize")
        const picture = Object.entries(value ?? {})
        const own: Record<string, unknown> = { ...image().default }
        const empty = picture.every(([key, set]) => key === "alt" || own[key] === set)
        const alt = picture.find(([key]) => key === "alt")?.[1]
        add("image", node, me, { ...bound, value: typeof alt === "string" ? plain(alt) : "", ...(width && { width }), ...(height && { height }),
          ...(naturalWidth && naturalHeight && { naturalWidth, naturalHeight }), ...(!empty && { filled: "a picture" }) })
      } else add("icon", node, me, { ...bound, ...((value ?? "") !== "" &&
        { filled: `icon ${typeof value === "string" ? value : "from the Media Library"}` }) })
    })
  }

  function richText(node: ts.Node, value: unknown, title: boolean): Partial<Occurrence> {
    const stored = typeof value === "string" ? value : ""
    const { doc, parts, address, picture, ...read } = readRichText(stored, title)
    if (!doc && (looksStructured(stored) || /<\/?[a-z]/i.test(stored))) skip(node, "a rich text that is not a document")
    const filled = address ? "link in rich text" : picture ? "picture in rich text" : undefined
    return { ...read, ...(parts.length && { parts }), ...(filled && { filled }) }
  }

  function link(node: Jsx, host: Host) {
    const { me, props } = enter(node, "a", host)
    const href = props?.get("href")
    const read = href && ts.isJsxExpression(href) ? href.expression : href
    let path: string | undefined
    for (const [name, row] of [...host.names, ["primary", "primary"] as const]) {
      const field = linkRead(linklessFallback(read) ?? read, "href", name)
      if (field) path = `${row}.${field}`
    }
    const { field, value } = at(path)
    const typed = read && ts.isStringLiteralLike(read)
    within(me, () => {
      if (typed || field?.kind === "link") {
        const empty = !value || JSON.stringify(value) === '{"type":"none"}'
        me.link = add("link", node, me, typed ? { filled: "an address in the code" }
          : { path, pattern: path!.replace(/\[\d+\]/g, "[]"), ...(!empty && { filled: `link ${(value as { type?: unknown }).type ?? ""}`.trim() }) })
      } else skip(node, "a link without its field")
      kids(node).forEach(child => visit(child, me))
    })
    const own = me.link
    if (own) own.value = plain(occurrences.filter(({ kind, inLink }) => /^t/.test(kind) && inLink === String(own.order))
      .map(({ value }) => value).join(" "))
  }

  function shape(node: ts.JsxChild): Shape[] {
    if (isWhitespaceChild(node)) return []
    const opening = ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) ? openingOf(node) : undefined
    const props = opening && jsxProps(opening)
    if (!props) {
      skip(node, "a part of a drawing")
      return []
    }
    return [{ tag: opening.tagName.getText(file), children: kids(node).flatMap(shape), attrs: [...props].map(([name, value]) =>
      ({ name: name === "className" ? "class" : name, value: wordOf(value) ?? value.getText(file) })) }]
  }

  /** `Array.isArray(list) && list.map((item, index) => row)`, once for each row of the sample. */
  function rows(node: ts.Expression, host: Host) {
    const guard = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? node : undefined
    const call = guard?.right ?? node
    const mapped = ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === "map" ? call.expression.expression : undefined
    const path = mapped && pathOf(mapped, host.names)
    const check = guard && ts.isCallExpression(guard.left) ? guard.left : undefined
    const guarded = check && ts.isPropertyAccessExpression(check.expression) && ts.isIdentifier(check.expression.expression) &&
      check.expression.expression.text === "Array" && check.expression.name.text === "isArray" && check.arguments.length === 1 ? pathOf(check.arguments[0]!, host.names) : undefined
    const callback = ts.isCallExpression(call) ? call.arguments[0] : undefined
    if (!path || !callback || !ts.isArrowFunction(callback) || ts.isBlock(callback.body) ||
        (guard && guarded !== path)) return skip(node, "an expression")
    const { value } = at(path)
    if (!Array.isArray(value) || !value.length) return skip(node, `the list ${path} without sample rows`)
    const { body: each, parameters } = callback
    const list: BlockReading["lists"][number] = { path, element: host.element.id, rows: [] }
    lists.push(list)
    value.forEach((_, row) => {
      const names = new Map(host.names)
      parameters.forEach(({ name }, i) => names.set(name.getText(file), i ? String(row) : `${path}[${row}]`))
      const first = elements.length
      expression(each, { ...host, names, rows: [...host.rows, { list: path, row }] })
      list.rows.push(elements[first]?.id ?? "")
    })
  }

  function expression(node: ts.Expression, host: Host): void {
    if (ts.isParenthesizedExpression(node)) return expression(node.expression, host)
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return visit(node, host)
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return write("typed", node.text, node, host)
    if (!ts.isConditionalExpression(node)) return rows(node, host)
    // A link, and the button that stands there without an address: one link, when both are the same.
    const { whenTrue: a, whenFalse: button } = node
    const look = (branch: ts.JsxElement) => [jsxProps(branch.openingElement)?.get("className"), ...branch.children]
      .map(part => part ? formOf(part) : "").join("")
    if (ts.isJsxElement(a) && ts.isJsxElement(button) && a.openingElement.tagName.getText(file) === "a" &&
        button.openingElement.tagName.getText(file) === "button" && look(a) === look(button)) link(a, host)
    else skip(node, "two branches that differ")
  }

  function visit(node: ts.JsxChild, host: Host): void {
    if (ts.isJsxText(node)) return write("typed", drawnText(node.text), node, host)
    if (ts.isJsxFragment(node)) return node.children.forEach(child => visit(child, host))
    if (ts.isJsxExpression(node)) {
      if (node.dotDotDotToken) skip(node, "an expression")
      else if (node.expression) expression(node.expression, host)
      return
    }
    const tag = openingOf(node).tagName.getText(file)
    if (Object.hasOwn(kits, tag)) return kit(node, tag, host)
    if (tag === "a") return link(node, host)
    if (tag === "KitForm" || tag === "KitInput") {
      const { me } = enter(node, tag === "KitForm" ? "form" : "input", host)
      return within(me, () => kids(node).forEach(child => visit(child, me)))
    }
    if (tag !== "svg" && !containers.has(tag) && !linkWrappers.has(tag) && !/^(?:button|label|details|summary|h[1-6])$/.test(tag)) return skip(node, tag)
    const { me, literal } = enter(node, tag, host)
    if (tag === "button" && literal("type") !== "submit") skip(node, "a button without its link")
    within(me, () => {
      if (tag === "svg") add("drawing", node, me, { look: lookOf(shape(node)[0] ?? { tag, attrs: [], children: [] }) })
      else kids(node).forEach(child => visit(child, me))
    })
  }

  const around: Element = { id: "", tag: "", classes: [], attrs: [], offset: 0, holds: [] }
  expression(statement.expression, { element: around, box: { tag: "div", classes: [] }, names: new Map(), rows: [] })
  return reading
}
