import { createHash } from "node:crypto"
import { parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import type { PastedIconValue } from "@/convex/lib/blocks/pastedIcon"
import { cn } from "@/lib/utils"
import { isMargin } from "./allowed-losses"
import { withCardLinks } from "./card-links"
import type { ContentElement, ContentGroup, ContentItem, ContentList, ContentListResult, LeftOut, Mark, Place, RowDifference } from "./check-types"
import { pastedForm } from "./form-inputs"
import { isReactPaste } from "./is-react-paste"
import { classParts, ownName } from "./paint-containment"
import { parseBlockHtml } from "./parse-html"
import { partMark, rowsMark } from "./part-mark"
import { closedAttrs, closedPart, looseControl } from "./parts"
import { isChanged, packageSign, pastedIcon, sizeOf, type Drawn } from "./pasted-icon"
import { display, hidesWords, isSyntaxError, type TreeNode } from "./tree"

/** One tag and the tag around it. */
export type Box = { tag: string; classes: readonly string[]; parent?: Box }
/** A space (`box`: the tag it stands in), or a tag that opens or closes. */
export type Step = { at: "space" | "in" | "out"; box: Box }

const words = (value: string) => new Set(value.split(" "))
const flexes = words("flex inline-flex grid inline-grid")
const lines = words("block flex grid flow-root list-item table")
const atoms = words("inline-block inline-flex inline-grid inline-table")
// Tailwind's base styles make a picture and a drawing a block.
const lineTags = words("address article aside blockquote br dd details div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 " +
  "header hgroup hr img li main nav ol p pre section summary svg table ul")
const notOwn = /(?:^|:)(?:\[|\*|(?:before|after|backdrop|placeholder|file|marker|selection|first-letter|first-line):)/

/** Every display that the classes can give a tag, at any width or state. */
function displays({ tag, classes }: Box): string[] {
  let always = false
  const found = classes.flatMap(token => {
    if (token.includes("[display:")) return ["unknown"]
    const [, variants = "", name = ""] = /^(.*:)?([^:]+)$/.exec(token.replaceAll("!", "")) ?? []
    if (notOwn.test(variants) || !display.test(name)) return []
    always ||= !variants
    return [name]
  })
  return always ? found : [...found, lineTags.has(tag) ? "block" : tag === "button" ? "inline-block" : "inline"]
}
function only(box: Box, wanted: Set<string>, mayHide = true) {
  const all = displays(box)
  return all.some(name => wanted.has(name)) && all.every(name => wanted.has(name) || (mayHide && name === "hidden"))
}

/** Whether a tag is an inline box at every width and in every state. */
export const isInline = ({ tag, classes }: Pick<Box, "tag" | "classes">) => only({ tag, classes }, words("inline"), false)

/** Whether a tag is a flex or grid box at every width that shows it. */
export const isFlexBox = (box: Pick<Box, "tag" | "classes">) => only(box, flexes)

/** Whether a tag has a line of its own at every width that shows it. */
export const isBlock = (box: Pick<Box, "tag" | "classes">) => only(box, lines)

/**
 * The space that a visitor sees between two contents, at one width or more. Of
 * several, the browser draws the first. `steps` holds what stands between them, in
 * source order. None only when it is certain at every width: the space is in a flex
 * or grid box, or beside a block.
 */
function seenSpace(steps: readonly Step[]): Step | undefined {
  const open = (side: readonly Step[], inward: "in" | "out") => {
    for (const { at, box } of side) {
      if (at === "space") continue
      // An empty tag between the contents separates nothing at a width that hides it.
      const empty = (["in", "out"] as const).every(end => steps.some(step => step.box === box && step.at === end))
      if (only(box, lines, !empty) || (box.parent && only(box.parent, flexes))) return false
      if (at === inward && displays(box).some(name => atoms.has(name))) return true
      if (at !== inward && only(box, atoms)) return false
    }
    return true
  }
  return steps.find(({ at, box }, i) => at === "space" && !only(box, flexes) &&
    open(steps.slice(0, i).reverse(), "out") && open(steps.slice(i + 1), "in"))
}

/** The name of a class that sets the text size, without its line height. */
function sizeName(token: string) {
  const name = ownName(token)?.replace(/\/(?:[^\])]+|\[[^\]]*\]|\([^)]*\))$/, "") ?? ""
  return cn("text-xs", name) === name || name.startsWith("[font-size:") ? name : undefined
}
/** Styled words that are a content beside their sentence: with a text size, a line or a place of their own, or not always in sight. */
export const standsApart = (tag: string, classes: readonly string[]) =>
  classes.some(name => sizeName(name) || /^(?:(?:not-)?sr-only|hidden|(?:in)?visible|collapse|absolute|fixed)$/.test(ownName(name) ?? "")) ||
  (/^(?:a|button)$/.test(tag) ? !isInline({ tag, classes }) : displays({ tag, classes }).some(name => lines.has(name)))

const screens = ["", "sm:", "md:", "lg:", "xl:", "2xl:"]
/** The classes that give the text its size in this tag, each with its conditions: those of the closest tag, and of a tag around it only for the smaller screens that are left. */
function textSize(box?: Box): string {
  const found = new Map<string, string>()
  for (let left = screens.length; box && left > 0; box = box.parent) {
    const own = box.classes.flatMap(token => {
      const name = sizeName(token)
      const when = classParts(token).conditions.map(condition => `${condition}:`).join("")
      return name && !found.has(when) && screens.indexOf(when) < left ? [{ when, name }] : []
    })
    for (const { when, name } of own) {
      found.set(when, when + name)
      if (screens.includes(when)) left = Math.min(left, screens.indexOf(when))
    }
  }
  return [...found.values()].sort().join(" ")
}
/** Whether a space is seen between two contents, and the text size that makes it wide or narrow. */
export function spaceBetween(steps: readonly Step[]): Pick<ContentItem, "spaceBefore" | "spaceSize"> {
  const space = seenSpace(steps)
  const spaceSize = textSize(space?.box)
  return space ? { spaceBefore: true, ...(spaceSize && { spaceSize }) } : {}
}

/** `class` and the names of `code/drawing.ts`, also when the drawing comes from JSX. */
export type Shape = { tag: string; attrs: readonly { name: string; value: string }[]; children: readonly unknown[] }

/** A short name for a drawing: its shapes with their attributes, and the viewBox of the svg. */
export function lookOf(svg: Shape): string {
  const write = ({ tag, attrs, children }: Shape): string => `${tag}(${attrs
    .filter(({ name }) => tag === "svg" ? name === "viewBox" : !/^(?:aria-|role$)/.test(name))
    .map(({ name, value }) => `${name}=${value.trim().replace(/\s+/g, " ")}`).sort().join(";")})[${
    children.map(child => write(child as Shape)).join("")}]`
  return createHash("sha256").update(write(svg)).digest("hex").slice(0, 12)
}

/** The size in pixels that the attributes of an svg give it, when no class sizes it. A class such as `max-w-full` only limits it, and the
 * side with `h-auto` or `w-auto` follows the other one by the viewBox. */
function attributeSize(classes: readonly string[], attrs: PastedSvg["attrs"]): ContentElement["size"] {
  const value = (side: string) => attrs.find(({ name }) => name === side)?.value ?? ""
  const [width, height] = ["width", "height"].map(side => Number(/^\s*([\d.]+)(?:px)?\s*$/.exec(value(side))?.[1])) as [number, number]
  const isAuto = (side: string) => classes.includes(`${side}-auto`)
  if (!(width > 0 && height > 0) || (isAuto("w") && isAuto("h")) || classes.some(name => name === "tag-svg" || (/(?:^|:)(?:[wh]|size|aspect)-/.test(name) && !/^[wh]-auto$/.test(name)))) return
  const [, , wide, high] = value("viewBox").trim().split(/[\s,]+/).map(Number), ratio = wide! > 0 && high! > 0 ? wide! / high! : width / height
  const round = (side: number) => Math.round(side * 100) / 100
  return isAuto("h") ? [width, round(width / ratio)] : isAuto("w") ? [round(height * ratio), height] : [width, height]
}

/** The width and the height of a viewBox, when the classes of its svg size one side and nothing sizes the other: then the drawing gives it that side. */
function viewBoxOf(classes: readonly string[], attrs: PastedSvg["attrs"]): ContentElement["viewBox"] {
  // `keepCss` has written it as CSS.
  if (classes.includes("tag-svg")) return
  const value = (name: string) => attrs.find(attr => attr.name === name)?.value
  // Without a class, the attribute sizes the side.
  const sides = ["width", "height"].map(side => {
    const own = classes.filter(name => name.startsWith("size-") || name.startsWith(`${side[0]}-`))
    return own.includes(`${side[0]}-auto`) ? undefined : own.length ? "class" : value(side)
  })
  const [, , width = 0, height = 0] = (value("viewBox") ?? "").trim().split(/[\s,]+/).map(Number)
  if (width > 0 && height > 0 && sides.includes("class") && !sides.every(Boolean) && !classes.some(name => name.startsWith("aspect-"))) return [width, height]
}

/** What the attributes of an svg say about its size, as classes would, and the ratio of its drawing. */
function drawingOf(attrs: PastedSvg["attrs"]): NonNullable<ContentElement["drawing"]> {
  const value = (name: string) => attrs.find(attr => attr.name === name)?.value ?? ""
  const [width, height] = ["width", "height"].map(name => /^\s*(\d*\.?\d+)(px|r?em|%)?\s*$/.exec(value(name))).map(found =>
    !found || !Number(found[1]) ? undefined : `${found[1]}${found[2]}` === "100%" ? "full" : `[${Number(found[1])}${found[2] ?? "px"}]`)
  const [, , wide = 0, high = 0] = value("viewBox").trim().split(/[\s,]+/).map(Number), sides = [value("width"), value("height")].map(side => Number(side.replace(/px\s*$/, "")))
  const ratio = wide > 0 && high > 0 ? [wide, high] : sides.every(side => side > 0) ? sides : undefined
  return { ...(width && { width }), ...(height && { height }), ...(ratio && { ratio: ratio as [number, number] }) }
}

type Element = Extract<TreeNode, { kind: "element" }>
type Node = {
  element: ContentElement; box: Box; children: Node[]; parent?: Node
  /** Its classes, and those of the styled words in its text, apart from bold and italic. */
  classes: string[]; wordClasses: string[]
  /** The item that holds screen-reader words among its words. */
  hiddenIn?: string
  /** The parts of the site in the rows of the lists that stood in it, as those lists write them. */
  listed?: string
}
type Around = { link?: ContentItem; level?: ContentItem["level"]; hidden?: boolean; wrap?: string[] }
type Part = NonNullable<ContentItem["parts"]>[number]

const split = (value = "") => value.split(/\s+/).filter(Boolean)
export const classesOf = (node: Element) => split(node.attrs.find(attr => attr.name === "class")?.value)
export const plain = (text: string) => text.trim().replace(/\s+/g, " ")
export const wordsIn = (node: TreeNode): string => node.kind === "text" ? node.value : node.tag === "br" ? " " : node.children.map(wordsIn).join("")
export const hasWords = (node: TreeNode) => /\S/.test(wordsIn(node))
const isWord = (text: string) => /[\p{L}\p{N}]/u.test(text)
const wordsInSight = (node: TreeNode): string => node.kind === "text" ? node.value : hidesWords(classesOf(node)) ? "" : node.children.map(wordsInSight).join("")
export const flat = (nodes: TreeNode[]): Element[] => nodes.flatMap(node => node.kind === "text" ? [] : [node, ...flat(node.children)])
/** An svg as the paste has it, with every tag and attribute. */
const drawnOf = (node: D.Element): Drawn => ({ tag: node.tagName, attrs: node.attrs.map(({ prefix, name, value }) => ({ name: prefix ? `${prefix}:${name}` : name, value })),
  children: node.childNodes.flatMap(child => "tagName" in child ? [drawnOf(child)] : []) })
const attrsAround = ({ parentNode: host }: D.Element): D.Element["attrs"][] => host && "tagName" in host ? [host.attrs, ...attrsAround(host)] : []
const pixels = (value = "") => /^\s*[1-9]\d*(?:px)?\s*$/.test(value) ? Number.parseInt(value, 10) : undefined
const inlineTags = words("a abbr b bdi bdo button cite code data del dfn em i ins kbd mark q s samp small span strong sub sup time u var")
const weight = /^font-(?:semibold|bold|extrabold|black)$/
const marks: readonly [Mark, RegExp, RegExp?][] = [["bold", /^(?:strong|b)$/, weight], ["italic", /^(?:em|i)$/, /^italic$/],
  ["underline", /^(?:u|ins)$/, /^underline$/], ["strike", /^(?:s|del)$/, /^line-through$/], ["highlight", /^mark$/], ["sub", /^sub$/], ["sup", /^sup$/]]
/** The marks that a tag gives its words, by its name or by a class. */
export const marksOf = (tag: string, classes: readonly string[]) =>
  marks.flatMap(([mark, tags, look]) => tags.test(tag) || (look && classes.some(name => look.test(name))) ? [mark] : [])
/** Styled words and line breaks that were gathered while `raw` grew get their place in the words as they are shown. */
export function settleParts(parts: Part[], raw: string, breaks: { at: number }[]) {
  const placeOf = (at: number) => raw.slice(0, at).trimStart().replace(/\s+/g, " ").length
  for (const part of parts) {
    part.at = placeOf(part.at! + /^\s*/.exec(part.words)![0].length)
    part.words = plain(part.words)
  }
  for (const one of breaks) one.at = placeOf(one.at)
}
export const iconFont = /^(?:icon(?:ify)?$|icon[-[]|iconify--|material-(?:icons|symbols)|(?:fa|bi|ti|ri|ph|mdi|bx)-)/
/** A tag that has a place in the list also without words: an icon, a picture or a link. */
export const hasPlace = (node: Element) => /^(?:a|button|img|svg)$/.test(node.tag) || (node.tag === "i" && node.attrs.length > 0) ||
  classesOf(node).some(name => iconFont.test(name))
/** A part of the site stands on its own, as an icon does: no text field can draw it. */
const isSitePart = (node: Element) => node.attrs.some(({ name }) => name === partMark)
const inSentence = (node: Element) => inlineTags.has(node.tag) && !isSitePart(node) && !classesOf(node).some(name => iconFont.test(name))
/** Nothing but links and buttons. */
export const onlyLinks = (node: TreeNode): boolean => node.kind === "text" ? !/\S/.test(node.value) : /^(?:a|button)$/.test(node.tag) || node.children.every(onlyLinks)
/** A paragraph or a heading of styled words alone, such as a bold start and a link: one text, as if words of its own stood there. */
function isSentence(nodes: TreeNode[], { tag, classes }: Box) {
  const inner = nodes.filter(node => node.kind === "element")
  return /^(?:p|h[1-6])$/.test(tag) && !displays({ tag, classes }).some(name => flexes.has(name)) && inner.filter(hasWords).length > 1 &&
    inner.every(node => node.tag === "br" || (inSentence(node) && hasWords(node) &&
      [node, ...flat(node.children)].every(({ tag, attrs }) => { const own = split(attrs.find(({ name }) => name === "class")?.value); return !standsApart(tag, own) && !attrs.some(({ name }) => name === "style") }))) &&
    inner.some(node => !onlyLinks(node) && /[\p{L}\p{N}]/u.test(wordsIn(node)))
}
/** The end of a sentence in any script, also before a closing quotation mark. An address or a job title has none. */
const sentenceEnd = /[\p{Sentence_Terminal}:：…]\s*\p{Quotation_Mark}*$/u
const hasFormTag = /<form\b/i
const kept = /^(?:style|id|role|aria-.+|data-.+)$/

/** What the paste says about one svg: all its attributes, how many shapes stand in it, and what an icon field can have of it (`pastedIcon`).
 * `changed`: a shape lost its paint or its form (`isChanged`). No `size`: an icon of a package, its shapes are not in the paste. */
export type PastedSvg = { attrs: readonly { name: string; value: string }[]; size?: number; changed?: boolean; icon?: PastedIconValue | "not-kept" }
export type PastedTree = {
  roots: TreeNode[]; leftOut: LeftOut[]; hasForm: boolean
  place: (start: number, end: number) => Place
  svgOf: (node: TreeNode) => PastedSvg | undefined
  /** Where a tag starts that holds the sentence of a consent: one text, whatever stands in it. */
  sentences?: ReadonlySet<number>
  /** Told before the rows in a tag are compared, with the number of comparisons. It may throw. */
  spend?: (amount: number, at: Place) => void
}

/** The paste as AI gets it. It leaves the drawing of each icon to the product, so the sign of a package icon stands for the shapes; every line keeps its number. */
export const withoutIconShapes = (code: string, { items }: ContentList) => items.filter(({ kind, drawn }) => kind === "icon" && drawn).toReversed().reduce((text, { place }) =>
  text.slice(0, place.start) + text.slice(place.start, place.end).replace(/^(<svg(?:"[^"]*"|'[^']*'|[^"'>])*>)([^]*)(<\/svg\s*>)$/i, (_, open: string, shapes: string, end: string) =>
    `${open}${packageSign}${shapes.replace(/[^\n]+/g, "")}${end}`) + text.slice(place.end), code)

/** The contents of a paste, its tags and its repeated rows. It gives codes, never a text for a site owner. `reached`: where each button starts that a script reaches. */
export function readContentList(code: string, reached: readonly number[] = []): ContentListResult {
  if (isReactPaste(code)) return { ok: false, refused: { code: "react" } }
  const place = (start: number, end: number): Place => ({ line: code.slice(0, start).split("\n").length, start, end })
  const tree = parseBlockHtml(code, "kept")
  for (const node of flat(tree.roots)) if (node.tag === "button" && reached.includes(node.range.start)) node.clicks = true

  // What the tree drops. Its warning stands at the opening tag of the dropped part.
  const dropped = new Map(tree.warnings.filter(warning => /^(?:hidden-part|form-left-out|removed-element|removed-host)$/.test(warning.code))
    .map(warning => [warning.range.start, warning.code]))
  const drawn = new Set(flat(tree.roots).filter(({ tag }) => tag === "svg").map(({ range }) => range.start))
  const svgs = new Map<number, PastedSvg & { end: number }>()
  const leftOut: LeftOut[] = []
  let table: Place | undefined
  let hasForm = false
  const scan = (nodes: D.ChildNode[], out: boolean) => {
    for (const node of nodes) {
      if (!("tagName" in node)) continue
      const { tagName: tag, sourceCodeLocation: at } = node
      const start = at?.startTag?.startOffset ?? -1
      const all = place(Math.max(start, 0), at?.endOffset ?? code.length)
      if (tag === "table") table ??= all
      const flag = (name: string) => node.attrs.find(attr => attr.name === name)?.value
      if (tag === "form" || looseControl(tag, flag)) hasForm = true
      let inside = out
      if (!out && tag === "svg") {
        const svg = drawnOf(node)
        svgs.set(start, { attrs: closedPart(tag, flag) ? closedAttrs(node.attrs, { name: "class", value: "" }) : node.attrs, size: sizeOf(svg), changed: isChanged(svg), icon: pastedIcon(svg, attrsAround(node)), end: node.sourceCodeLocation?.endOffset ?? start })
        inside = true
      } else if (!out && (dropped.has(start) || tag === "style")) {
        const why = dropped.get(start)
        dropped.delete(start)
        inside = why !== "removed-host"
        leftOut.push({ detail: tag, place: all, code: why === "hidden-part" ? why : why === "form-left-out" ? "form"
          : /^(?:script|style|link|meta)$/.test(tag) ? "no-content" : "unresolved",
          ...(why === "hidden-part" && { button: flag("aria-label") ?? "" }) })
      }
      scan(node.childNodes, inside)
      if ("content" in node) scan((node as D.Template).content.childNodes, true)
    }
  }
  const page = parseFragment(code, { sourceCodeLocationInfo: true }), form = hasFormTag.test(code) ? pastedForm(page) : undefined
  scan(page.childNodes, false)
  if (table) return { ok: false, refused: { code: "table", place: table } }
  const syntax = tree.warnings.find(isSyntaxError)
  if (syntax) return { ok: false, refused: { code: "syntax", place: place(syntax.range.start, syntax.range.end) } }
  // Nothing is in sight before a click, so the block would be empty to the eye.
  if (tree.roots.length && !parseBlockHtml(code, undefined, "kept").roots.length) return { ok: false, refused: { code: "empty" } }

  // A drawing that the tree lost (only a gradient, a reference) comes back at its place, without shapes.
  for (const [start, { end }] of svgs) {
    if (drawn.has(start)) continue
    const range = { start, end }
    const nodes = flat(tree.roots).filter(node => node.tag !== "svg" && node.range.start < start && node.range.end >= range.end)
      .at(-1)?.children ?? tree.roots
    const next = nodes.findIndex(node => node.range.start > start)
    nodes.splice(next < 0 ? nodes.length : next, 0, { kind: "element", tag: "svg", attrs: [], children: [], range, implied: false })
  }

  return listContents({ roots: tree.roots, leftOut, hasForm, place, svgOf: node => svgs.get(node.range.start),
    sentences: new Set(form?.inputs.flatMap(({ said }) => said?.sourceCodeLocation?.startOffset ?? [])) })
}

/** The list of a tree that a reader made from HTML or from JSX. */
export function listContents({ roots, leftOut, hasForm, place, svgOf, sentences, spend = () => {} }: PastedTree): ContentListResult {
  // Of several tags side by side, none holds the whole paste.
  const single = roots.filter(node => node.kind === "element" || /\S/.test(node.value)).length === 1
  const items: ContentItem[] = []
  const elements: ContentElement[] = []
  const units = new Set<string>()
  const aroundPicture: ContentItem[] = []
  const counts: Record<string, number> = {}
  let steps: Step[] = []
  let started = false
  const nextId = (kind: string) => `${kind}-${counts[kind] = (counts[kind] ?? 0) + 1}`

  function add(kind: ContentItem["kind"], at: Place, me: Node, around: Around, more: Partial<ContentItem> = {}): ContentItem {
    const spaced = started && more.linkForm !== "in-sentence" && !around.link?.spaceBefore
    const item: ContentItem = {
      id: nextId(kind), kind, value: "", order: items.length + 1, place: at, element: me.element.id, rows: [],
      ...(around.link && { inLink: around.link.id }), ...(spaced && spaceBetween(steps)), ...more,
    }
    items.push(item)
    for (let host: Node | undefined = me; host; host = host.parent) host.element.holds.push(item.id)
    if (kind !== "link" && kind !== "button") [steps, started] = [[], true]
    return item
  }

  function enter(node: Element, parent: Node): Node {
    const attrs = svgOf(node)?.attrs ?? node.attrs
    const classes = split(attrs.find(attr => attr.name === "class")?.value)
    const [viewBox, size] = node.tag === "svg" ? [viewBoxOf(classes, attrs), attributeSize(classes, attrs)] : []
    const [open, group] = ["open", "name"].map(name => attrs.find(attr => attr.name === name)?.value)
    const element: ContentElement = {
      id: nextId("element"), tag: node.tag, classes, place: place(node.range.start, node.range.end), holds: [], after: items.length,
      attrs: attrs.filter(attr => kept.test(attr.name)).map(({ name, value }) => ({ name, value })),
      ...(parent.element.id && { parent: parent.element.id }), ...(single && !elements.length && { first: true as const }), ...(viewBox && { viewBox }), ...(size && { size }), ...(node.tag === "svg" && { drawing: drawingOf(attrs) }),
      ...(node.clicks && { clicks: true as const }),
      ...(node.tag === "details" && { part: { open: open !== undefined, ...(group && { group }) } }),
    }
    elements.push(element)
    const me: Node = { element, classes, wordClasses: [], box: { tag: node.tag, classes, parent: parent.box }, children: [], parent }
    parent.children.push(me)
    return me
  }

  function readIcon(node: Element, me: Node, around: Around, wrap: string[], fonts: string[]) {
    const source = svgOf(node)
    if (source && source.size === undefined) return void add("icon", me.element.place, me, around)
    const empty = node.tag === "svg" && !node.children.length
    const lifted = wrap.some(name => /^(?:absolute|fixed)$/.test(name))
    const behind = lifted && wrap.some(name => /^(?:-z-|z-\[-)/.test(name))
    const blurred = wrap.some(name => /^blur(?!-none$)(?:-.+)?$/.test(name))
    // An svg between the contents is an icon, also when no shape of it can be kept: the site owner chooses one in its field.
    const lost = empty && (!source || source.size! < 2 || lifted || blurred)
    const drawing = node.tag === "svg" && (lost || behind || blurred)
    const isPart = drawing && source && (source.size !== flat([node]).length || source.changed)
    const unsure = lost || isPart ? "drawing" : lifted && !drawing ? "role" : undefined
    const shape = node.tag === "svg" ? node : { tag: "font", children: [],
      attrs: fonts.length ? fonts.map(value => ({ name: "class", value })) : node.attrs }
    add(drawing ? "drawing" : "icon", me.element.place, me, around, { ...(unsure && { unsure }), ...(!empty && { look: lookOf(shape) }),
      ...(isPart ? { drawn: "not-kept" } : source?.icon && !drawing && { drawn: source.icon }) })
  }

  function visit(node: Element, parent: Node, around: Around) {
    const me = enter(node, parent)
    const { tag, classes, place: at } = me.element
    steps.push({ at: "in", box: me.box })
    // The classes of the tags that hold nothing but this drawing.
    const wrap = hasWords(node) || flat([node]).some(({ tag }) => tag === "img") ? [] : [...around.wrap ?? [], ...classes]
    const fonts = classes.filter(name => iconFont.test(name))
    // What a class takes off the page (`hidden`, `invisible`) is a content like any other. In a link, it stands beside the label.
    const inner: Around = { ...around, wrap, hidden: around.hidden || ((around.link || classes.includes("sr-only")) && hidesWords(classes)),
      level: /^h[1-6]$/.test(tag) ? Number(tag[1]) as ContentItem["level"] : isSitePart(node) ? undefined : around.level }
    if (tag === "svg" || fonts.length || (tag === "i" && node.attrs.length && !hasWords(node) && !flat(node.children).some(hasPlace))) readIcon(node, me, around, wrap, fonts)
    else if (tag === "img") {
      const value = (name: string) => node.attrs.find(attr => attr.name === name)?.value
      const [width, height] = [pixels(value("width")), pixels(value("height"))]
      add("image", at, me, around, {
        value: plain(value("alt") ?? ""), ...(width && { width }), ...(height && { height }), ...(node.sourceSize &&
          { naturalWidth: Number(node.sourceSize.width), naturalHeight: Number(node.sourceSize.height) }),
      })
    } else if (tag === "a" || (tag === "button" && !node.submit)) {
      const link = add(tag === "a" ? "link" : "button", at, me, around, node.cover && { cover: node.cover })
      read(node.children, me, { ...inner, link })
      const held = items.filter(item => item.inLink === link.id && /^(?:text|image)$/.test(item.kind))
      const seen = held.filter(item => !item.screenReaderOnly)
      // A label with an icon between its words is still one label.
      link.linkForm = seen.filter(item => !item.goesOn).length > 1 ? "card" : "plain"
      if (seen.length === 1 && seen[0]!.kind === "image") aroundPicture.push(link)
      link.value = plain(held.filter(item => item.kind === "text").map(item => item.value).join(" "))
      const name = !held.length && ["aria-label", "title"].map(of => plain(node.attrs.find(attr => attr.name === of)?.value ?? "")).find(Boolean)
      if (name) link.name = name
    } else read(node.children, me, inner)
    steps.push({ at: "out", box: me.box })
  }

  // The contents of one tag. With words of its own, the tag is one text; a block inside it ends that text.
  function read(nodes: TreeNode[], me: Node, around: Around) {
    const own = nodes.some(node => node.kind === "text" && /\S/.test(node.value)) || isSentence(nodes, me.box) || !!sentences?.has(me.element.place?.start)
    let sentence: TreeNode[] = []
    for (const node of nodes) {
      if (own && (node.kind === "text" || inSentence(node) || !hasWords(node))) sentence.push(node)
      else if (node.kind === "text") steps.push({ at: "space", box: me.box })
      else {
        write(sentence, me, around)
        sentence = []
        visit(node, me, around)
      }
    }
    write(sentence, me, around)
  }

  function write(nodes: TreeNode[], me: Node, around: Around) {
    let parts: Part[] = []
    let breaks: NonNullable<ContentItem["breaks"]> = []
    let [all, own] = [{ words: "" }, { words: "" }]
    let sizes: NonNullable<ContentItem["sizes"]> = []
    let text: ContentItem | undefined
    let inside: ContentElement[] = []
    let waiting = elements.length
    /** The text has a word in sight, and an icon, a picture or a part of the site stands after it. */
    let [worded, parted] = [false, false]
    let goesOn: string | undefined
    const begin = (start: number) => text ??= add("text", place(start, start), me, around, {
      ...(around.level && { level: around.level }), ...(around.hidden && { screenReaderOnly: true as const }), ...(goesOn && { goesOn }) })
    /** No field holds an icon between its words. So the next word begins a new text, with the styles that are still open. */
    const nextText = (open: Part[]) => {
      if (!parted) return
      const still = parts.filter(part => open.includes(part))
      parts = parts.map(part => still.includes(part) ? { ...part } : part).filter(({ words }) => /\S/.test(words))
      close()
      goesOn = text!.id
      text = undefined
      parts = still.map(part => Object.assign(part, { words: "", at: 0 }))
      ;[breaks, sizes, inside, all, own, worded, parted] = [[], [], [], { words: "" }, { words: "" }, false, false]
    }
    const run = (list: TreeNode[], host: Node, box: Box, open: Part[], inner: Around) => {
      const put = (value: string) => [all, ...open.length ? open : [own]].forEach(target => target.words += value)
      for (const node of list) {
        if (node.kind === "text") {
          if (/^\s/.test(node.value)) steps.push({ at: "space", box })
          const word = isWord(node.value) && !inner.hidden && !open.some(part => hidesWords(part.classes))
          if (word) nextText(open)
          worded ||= word
          const before = all.words + /^\s*/.exec(node.value)![0]
          put(node.value)
          if (!/\S/.test(node.value)) continue
          const at = before.trimStart().replace(/\s+/g, " ").length
          const { spaceBefore, spaceSize = "" } = spaceBetween(steps)
          if (at && /\s$/.test(before)) sizes.push({ at: at - 1, ...(spaceBefore && { size: spaceSize }) })
          sizes.push({ at, size: textSize(box) })
          if (text) inside.push(...elements.slice(waiting))
          waiting = elements.length
          const { place } = begin(node.range.start + node.value.search(/\S/))
          // In React the last words may stand in the data, above the first ones.
          place.end = Math.max(place.end, node.range.end)
          steps = /\s$/.test(node.value) ? [{ at: "space", box }] : []
        } else if (!hasWords(node) || !inSentence(node)) {
          if (node.tag === "br") put(" ")
          const [at, first] = [all.words.length, items.length]
          visit(node, host, inner)
          // An icon in a link of the sentence belongs to that link. A heading is one title, so its words stay together.
          parted ||= worded && !inner.level && inner.link === around.link && items.slice(first).some(({ kind }) => isSitePart(node) || /^(?:icon|drawing|image)$/.test(kind))
          const { id: element, classes } = elements.at(-1)!
          // A break among words that nobody sees, or that is always hidden, is none.
          if (node.tag === "br" && !inner.hidden && ![classes, ...open.map(part => part.classes)].some(hidesWords))
            breaks.push({ at, element, ...(classes.some(name => /(?:^|:)!?hidden!?$/.test(name)) && { may: true as const }) })
        } else {
          const classes = classesOf(node)
          const kind = node.tag === "a" ? "link" : node.tag === "button" ? "button" : undefined
          // The look of a link is that of the site, so its classes are no marks. The classes stand on the first part.
          const [mark = "other", ...more] = kind ? [kind] as const : marksOf(node.tag, classes)
          if (kind && isWord(wordsInSight(node))) nextText(open)
          const hasIcon = flat(node.children).some(tag => classesOf(tag).some(name => /^tag-(?:i|sign|svg|img)$/.test(name)))
          const styled: Part[] = [{ words: "", mark, classes, at: all.words.length, ...(hasIcon && { hasIcon }) }, ...more.map(mark => ({ words: "", mark, classes: [], at: all.words.length }))]
          // What stands before the first word, such as the box of a sentence, is not among the words.
          if (!text) waiting = elements.length
          const { id: sentence } = begin(node.range.start)
          parts.push(...styled)
          const next = kind ? enter(node, host) : host
          const link = kind ? add(kind, next.element.place, next, inner, { linkForm: "in-sentence", sentence, value: plain(wordsIn(node)),
            ...(!/\S/.test(wordsInSight(node)) && { name: plain(wordsIn(node)) }) }) : inner.link
          const inside = kind ? next.box : { tag: node.tag, classes, parent: box }
          steps.push({ at: "in", box: inside })
          run(node.children, next, inside, [...open, ...styled], { ...inner, link })
          steps.push({ at: "out", box: inside })
        }
      }
    }
    const close = () => {
      if (!text) return
      const { id } = text
      for (const element of inside) element.amid = id
      text.value = plain(all.words)
      if (!/[\p{L}\p{N}]/u.test(text.value)) text.sign = true
      settleParts(parts, all.words, breaks)
      if (parts.length) text.parts = parts
      if (breaks.length) text.breaks = breaks
      if (sizes.length > 1 || sizes[0]?.size) text.sizes = sizes
      const seen = parts.filter(part => !hidesWords(part.classes))
      // Styled words beside a number, such as a unit, are a content. In a sentence they are only a look.
      if (/^[^\p{L}]*[^\p{L}\s]/u.test(own.words) && !/\p{L}/u.test(own.words) && seen.some(part => /\p{L}/u.test(part.words))) units.add(text.id)
      me.wordClasses.push(...seen.flatMap(part => part.classes).filter(name => !weight.test(name) && name !== "italic"))
      if (seen.length < parts.length) me.hiddenIn = text.id
    }
    run(nodes, me, me.box, [], around)
    close()
  }

  const root: Node = {
    element: { id: "", tag: "", classes: [], attrs: [], place: place(0, 0), holds: [] },
    classes: [], wordClasses: [], box: { tag: "div", classes: [] }, children: [],
  }
  read(withCardLinks(roots), root, {})
  if (!items.length && !hasForm) return { ok: false, refused: { code: "empty" } }
  joinParagraphs(root, new Map(items.map(item => [item.id, item])))
  const groups = findGroups(root, items, elements, units, spend)
  // No link of a block holds a picture, so a link around one picture is a card. In the rows it stays one content.
  for (const link of aroundPicture) link.linkForm = "card"
  return { ok: true, list: { items, elements, groups, leftOut, hasForm } }
}

/** Paragraphs that follow each other, look the same apart from margins, and each end as a sentence does, are one text. */
function joinParagraphs({ children }: Node, items: Map<string, ContentItem>) {
  let last: { text: ContentItem; look: string; end: number } | undefined
  for (const node of children) {
    const { id, tag, classes, attrs, holds } = node.element
    const [text, ...links] = holds.map(id => items.get(id)!)
    const look = classes.filter(name => !isMargin(name)).sort().join(" ")
    if (tag === "p" && text?.kind === "text" && text.element === id && !text.screenReaderOnly && links.every(({ sentence }) => sentence === text.id) &&
        !attrs.some(({ name }) => name === "style") && sentenceEnd.test(text.value) &&
        !text.parts?.some(({ mark, classes }) => standsApart(mark === "link" ? "a" : mark === "button" ? mark : "span", classes))) {
      if (last?.look === look && last.end + 1 === text.order) text.follows = last.text.id
      last = { text, look, end: (links.at(-1) ?? text).order }
    } else last = undefined
    joinParagraphs(node, items)
  }
}

type Content = { key: string; item: string }
/** `texts`: the contents, where a paragraph that belongs to the one before it is no content of its own. */
type Row = { nodes: Node[]; items: string[]; contents: Content[]; texts: Content[] }

const within = (part: Content[], whole: Content[]) => {
  let at = 0
  for (const { key } of whole) if (part[at]?.key === key) at++
  return at === part.length
}
const equal = (a: Content[], b: Content[]) => a.length === b.length && within(a, b)
/** At least half of the classes of the tag with the fewest. */
const akin = (a: string[], b: string[]) => a.length + b.length === 0 ||
  a.filter(name => b.includes(name)).length * 2 >= Math.max(1, Math.min(a.length, b.length))

/** Repeated rows, the inner ones first, and how the rows of each group differ. */
function findGroups(root: Node, items: ContentItem[], elements: ContentElement[], units: Set<string>, spend: NonNullable<PastedTree["spend"]>): ContentGroup[] {
  const byId = new Map(items.map(item => [item.id, item]))
  const tagOf = new Map(elements.map(element => [element.id, element.tag]))
  const inGroup = new Map<string, { group: ContentGroup; tag: string }>()
  const found: ContentGroup[] = []
  let around: Place
  const cost = (amount: number) => spend(amount, around)

  // An inner group counts as one content. Hidden words in a link are compared apart.
  const contentsOf = (ids: string[], joined = false): Content[] => {
    const seen = new Set<ContentGroup>()
    return ids.flatMap((id, i): Content[] => {
      const inner = inGroup.get(id)
      if (inner) return seen.has(inner.group) ? [] : (seen.add(inner.group), [{ key: `group ${inner.tag}`, item: id }])
      const { kind, level, linkForm, screenReaderOnly, inLink, follows } = byId.get(id)!
      if ((screenReaderOnly && inLink) || (joined && follows && i)) return []
      return [{ key: `${kind} ${level ?? linkForm ?? tagOf.get(byId.get(id)!.element)}`, item: id }, ...(units.has(id) ? [{ key: "unit", item: id }] : [])]
    })
  }
  const rowOf = (nodes: Node[]): Row => {
    const ids = nodes.flatMap(node => node.element.holds)
    return { nodes, items: ids, contents: contentsOf(ids), texts: contentsOf(ids, true) }
  }
  // A link with its label and its icon is one content. So is a picture with its transparent link.
  const amount = ({ contents }: Row) => contents.filter(({ key, item }) => {
    const { inLink, linkForm, cover } = byId.get(item)!
    return key !== "unit" && !cover && linkForm !== "in-sentence" && (!inLink || byId.get(inLink)!.linkForm === "card")
  }).length

  // Each input of a form has a name of its own in the code, so a part with one is no row of a list.
  const hasInput = ({ element, children }: Node): boolean => element.tag === "input" || children.some(hasInput)
  function runsOf({ element, children }: Node): Row[][] {
    if (/^(?:[uod]l)$/.test(element.tag) && children.some(hasInput)) return []
    const filled = children.filter(node => node.element.holds.length)
    const pairs = filled.filter(node => /^d[td]$/.test(node.element.tag))
    // A row starts at each dt that follows a dd.
    if (element.tag === "dl" && pairs.length) return [pairs.reduce<Node[][]>((rows, node, i) =>
      node.element.tag === "dt" && pairs[i - 1]?.element.tag !== "dt" ? [...rows, [node]]
        : [...rows.slice(0, -1), [...rows.at(-1) ?? [], node]], []).map(rowOf)]
    const rowTag = { ul: "li", ol: "li", dl: "div" }[element.tag]
    const listed = filled.filter(node => node.element.tag === rowTag)
    if (listed.length) return [listed.map(node => rowOf([node]))]
    const runs: Row[][] = []
    for (let i = 0; i < children.length;) {
      const run = [rowOf([children[i]!])]
      let widest = run[0]!
      for (const node of children.slice(i + 1)) {
        const row = rowOf([node])
        cost(1 + row.contents.length)
        const last = run.at(-1)!.nodes[0]!
        const fits = equal(row.contents, widest.contents) || equal(row.texts, widest.texts) || (akin(node.classes, last.classes) &&
          (within(row.contents, widest.contents) || within(widest.contents, row.contents)))
        if (hasInput(node) || hasInput(last) || !row.contents.length || !widest.contents.length || node.element.tag !== last.element.tag || !fits) break
        run.push(row)
        if (row.contents.length > widest.contents.length) widest = row
      }
      const amounts = run.map(amount)
      const valid = run.length > 1 && (Math.min(...amounts) > 1 ||
        (run.length > 2 && (Math.max(...amounts) > 1 || run.every(row => equal(row.contents, widest.contents)))))
      if (valid) runs.push(run)
      i += valid ? run.length : 1
    }
    return runs
  }

  // One slot for each tag that the rows share, in reading order. A row without it has a hole there.
  function slotsOf(rows: (Node[] | undefined)[]): (Node | undefined)[][] {
    const slots: (Node | undefined)[][] = []
    rows.forEach((nodes, r) => {
      let at = 0
      for (const node of nodes ?? []) {
        const mine = contentsOf(node.element.holds)
        cost(slots.length * (1 + mine.length) + rows.length)
        const alike = (slot: (Node | undefined)[], exact: boolean) => {
          const other = slot.find(Boolean)!
          const theirs = contentsOf(other.element.holds)
          if (other.element.tag !== node.element.tag || !mine.length !== !theirs.length) return false
          if (exact) return equal(mine, theirs) && other.classes.join(" ") === node.classes.join(" ")
          return mine.length ? within(mine, theirs) || within(theirs, mine) : akin(other.classes, node.classes)
        }
        let s = [true, false].map(exact => slots.findIndex((slot, i) => i >= at && alike(slot, exact))).find(i => i >= 0) ?? -1
        if (s < 0) slots.splice(s = at, 0, rows.map(() => undefined))
        slots[s]![r] = node
        at = s + 1
      }
    })
    return slots
  }

  /** `marks`: the parts of the site in the rows, each as one list writes it; none: no one list can write them all. */
  function compare(rows: Row[]): { differences: RowDifference[]; marks?: string } {
    const differences: RowDifference[] = []
    const marks: (string | undefined)[] = []
    const note = (kind: RowDifference["kind"], detail: string, elementsAt: (string | undefined)[], has: boolean[]) =>
      differences.push({ kind, detail, rows: has.map((value, row) => ({ row, ...(elementsAt[row] && { element: elementsAt[row] }), has: value })) })
    const same = (all: Content[][]) => new Set(all.map(contents => contents.map(({ key }) => key).sort().join())).size === 1
    // Rows that differ only in how many paragraphs one text has are the same.
    const joined = !same(rows.map(({ contents }) => contents))
    const contents = rows.map(row => joined ? row.texts : row.contents)
    const sameContents = same(contents)
    const isMore = ({ element }: Node) => joined && element.tag === "p" && !!byId.get(element.holds[0] ?? "")?.follows
    const walk = (lists: (Node[] | undefined)[]) => {
      for (const slot of slotsOf(lists)) {
        const ids = slot.map(node => node?.element.id)
        const first = slot.find(Boolean)!
        const marked = slot.map(node => node && (node.element.attrs.find(({ name }) => name === partMark)?.value ?? "")), inner = slot.flatMap(node => node ? [node.listed ?? ""] : [])
        // The lists in the rows have one code, which counts their own rows only.
        marks.push(rowsMark(marked), inner.every(one => one === inner[0]) ? inner[0] : undefined)
        if (slot.some((node, r) => !node && lists[r])) {
          const has = slot.map(Boolean)
          const { holds, tag } = first.element
          if (holds.length && !contentsOf(holds).length) note("hidden-words", holds[0]!, ids, has)
          else if (!holds.length || sameContents) note("decoration", [tag, ...first.classes].join(" "), ids, has)
        }
        for (const list of ["classes", "wordClasses"] as const) {
          const all = slot.flatMap(node => node?.[list] ?? [])
          const names = new Set(all)
          cost(names.size * (slot.length + all.length))
          for (const name of names) {
            if (slot.some(node => node && !node[list].includes(name)))
              note("class", name, ids, slot.map(node => !!node?.[list].includes(name)))
          }
        }
        const hidden = slot.map(node => !!node?.hiddenIn)
        if (hidden.includes(true) && slot.some(node => node && !node.hiddenIn))
          note("hidden-words", slot.find(node => node?.hiddenIn)!.hiddenIn!, ids, hidden)
        walk(slot.map(node => node?.children.filter(child => !isMore(child))))
      }
    }
    walk(rows.map(row => row.nodes))
    // Each content that not every row has: the first of its kind in a row, the second, and so on.
    cost(contents.reduce((sum, contents) => sum + contents.length * (rows.length + contents.length), 0))
    const named = contents.map(contents => new Map(contents.map(({ key, item }, i) =>
      [`${key} ${contents.slice(0, i).filter(other => other.key === key).length}`, item])))
    for (const name of new Set(named.flatMap(row => [...row.keys()]))) {
      const held = named.map(row => row.get(name))
      if (held.includes(undefined))
        note("content", held.find(Boolean)!, held.map(id => id && byId.get(id)!.element), held.map(Boolean))
    }
    return { differences, ...(!marks.includes(undefined) && { marks: marks.filter(Boolean).join("\n") }) }
  }

  const marksOf = ({ element, children, listed = "" }: Node): string => [element.attrs.find(({ name }) => name === partMark)?.value ?? "", listed, ...children.map(marksOf)].join()
  const visit = (node: Node) => {
    node.children.forEach(visit)
    around = node.element.place
    const parts = node.children
    for (const rows of runsOf(node)) {
      const { differences, marks } = compare(rows)
      const likeness = differences.some(({ kind }) => kind === "content") ? "content-differs" : differences.length ? "small-difference" : "same"
      const running = rows.length > 2 && rows.every(({ nodes, contents }) =>
        nodes[0]!.element.tag === "p" && contents.length === 1 && contents[0]!.key === "text p")
      const members = new Set(rows.flatMap(row => row.nodes))
      // Beside other parts, a list is one more box in the place of the rows. So the rows may also stay where they are.
      const beside = node.element.holds.length > new Set(rows.flatMap(row => row.items)).size ||
        parts.some(part => !members.has(part) && !part.classes.some(name => name === "absolute" || name === "fixed"))
      const group: ContentGroup = {
        id: "", element: node.element.id, rows: rows.map(row => ({ element: row.nodes[0]!.element.id, items: row.items })), likeness, differences,
        accepts: likeness === "content-differs" || marks === undefined ? "separate" : likeness === "same" && !running && !beside && rows.length > 1 ? "list" : "either",
      }
      // Rows that are no list keep their own marks: another row around them has to have the same.
      node.listed = [node.listed, marks ?? rows.map(row => row.nodes.map(marksOf).join()).join()].filter(Boolean).join("\n")
      found.push(group)
      for (const id of rows.flatMap(row => row.items)) inGroup.set(id, { group, tag: rows[0]!.nodes[0]!.element.tag })
      // The group is now one part of the row around it.
      node.children = node.children.filter(child => !members.has(child))
    }
  }
  visit(root)

  const start = (group: ContentGroup) => byId.get(group.rows[0]!.items[0]!)!.order
  const groups = found.reverse().sort((a, b) => start(a) - start(b))
  groups.forEach((group, i) => {
    group.id = `group-${i + 1}`
    const outer = byId.get(group.rows[0]!.items[0]!)!.rows.at(-1)
    if (outer) group.within = outer
    group.rows.forEach(({ items: ids }, row) => ids.forEach(id => byId.get(id)!.rows.push({ group: group.id, row })))
  })
  return groups
}
