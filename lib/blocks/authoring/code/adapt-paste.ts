import ts from "typescript"
import { canonicalizeRendererBody } from "../canonicalize"
import { aiRendererResult, type FromCodeFields } from "../renderer-expression-rule"
import { lintRendererSourceText } from "../renderer-source-lint"
import { undefinedRendererNames } from "../style-values"
import { isEditorClass } from "../../visual-tweak/spacing-operation"
import { escapes } from "./allowed-losses"
import type { AllowedCodeResult, CompareResult, ContentList } from "./check-types"
import { classParts, ownName } from "./paint-containment"
import { partMark } from "./part-mark"

const names = ["className", "placeholderClassName"] as const
type Name = (typeof names)[number]
/** One opening tag of the code. `fallback`: the button that stands for its link; it has the classes of that link. */
type Tag = {
  start: number; nameEnd: number; root: boolean; first: boolean; fallback: boolean; closed?: true
  classes: Partial<Record<Name, { tokens: string[]; start: number; end: number }>>
}

/** The tags of a block in reading order, and its code without the class attributes. Undefined: not one section. */
function readTags(body: string, firstTag?: number): { tags: Tag[]; rest: string } | undefined {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const [statement] = file.statements
  const root = statement && ts.isExpressionStatement(statement) ? statement.expression : undefined
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length || file.statements.length !== 1 ||
      !root || !ts.isJsxElement(root) || root.openingElement.tagName.getText(file) !== "section") return
  const tags: Tag[] = []
  let [rest, read] = ["", 0]
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const element = ts.isJsxOpeningElement(node) ? node.parent : node
      const link = ts.isConditionalExpression(element.parent) && element.parent.whenFalse === element ? element.parent.whenTrue : undefined
      const start = node.getStart(file)
      const tag: Tag = { start, nameEnd: node.tagName.end, root: element === root, fallback: !!link, classes: {},
        first: (link?.getStart(file) ?? start) === firstTag }
      for (const prop of node.attributes.properties) {
        const name = names.find(name => prop.name?.getText(file) === name)
        const value = ts.isJsxAttribute(prop) ? prop.initializer : undefined
        // On an icon another form is a fault of the answer, so nothing is written beside it.
        if (name === "className" && value && node.tagName.getText(file) === "KitIcon" && !ts.isStringLiteral(value)) tag.closed = true
        if (!name || tag.classes[name] || !value || !ts.isStringLiteral(value)) continue
        tag.classes[name] = { tokens: value.text.split(/\s+/).filter(Boolean), start: value.getStart(file) + 1, end: value.end - 1 }
        rest += body.slice(read, prop.pos)
        read = prop.end
      }
      tags.push(tag)
    }
    ts.forEachChild(node, visit)
  }
  visit(root)
  return { tags, rest: rest + body.slice(read) }
}

const corner = /^rounded(-(?:[trblse]|tl|tr|br|bl|ss|se|ee|es))?-(sm|md|lg|xl|2xl|3xl|4xl)$/
/** Tailwind's own corners. A site gives these names other sizes (app/globals.css). */
const radius: Readonly<Record<string, string>> =
  { sm: "0.25rem", md: "0.375rem", lg: "0.5rem", xl: "0.75rem", "2xl": "1rem", "3xl": "1.5rem", "4xl": "2rem" }

// The text style of FormulaCMS (`prose`) has colours of its own and turns light on a dark site. In an AI block
// it takes the colour of the pasted HTML around it. A code sample (pre-code, pre-bg) keeps its own dark background;
// on a dark site that is half black, and a light card would shine through its light letters, so it covers more.
// Its own size and line height give way too, but not those of a pasted `prose-sm`: the text inside takes them. Its headings and lists keep theirs, which follow from that size.
const words = ["body", "headings", "lead", "links", "bold", "counters", "bullets", "quotes", "captions", "kbd", "code"]
const lines = ["hr", "quote-borders", "kbd-shadows", "th-borders", "td-borders"]

/** A formatted text that takes the size round it: not one with a pasted size of its own, such as `prose-sm`. */
export const PLAIN_PROSE = `.prose:not(${["sm", "base", "lg", "xl", "2xl"].map(size => `[class*="prose-${size}"]`).join(", ")})`

/** Whether the look of this paste is its own CSS (`keepCss`), which the block has in `pasted.css`. */
export const hasPastedCss = (paste?: ContentList) => !!paste?.elements.some(({ classes }) => classes.includes("tag-body"))

/** The whole CSS file of an AI block. FormulaCMS adds no background, no text colour and no font of its own.
 * `held`: the text of before, in which a pasted size gave way too. A block that was held then still opens. `pasted`: the pasted CSS colours the formatted text itself.
 * `body`: with parts of the site in it, a line without a colour keeps the line colour of the site, for which those parts are written. */
export function styleOf(type: string, held = false, pasted = false, body = "") {
  const both = (of: string[], value: string) => ["", "invert-"].flatMap(form => of.map(name => `  --tw-prose-${form}${name}: ${value};\n`)).join("")
  const plain = `[data-block="${type}"] {\n  --public-block-padding: 0;\n${body.includes(partMark) ? "" : "  --block-border-colour: currentColor;\n"}}\n`
  return pasted ? `${plain}[data-block="${type}"] ${PLAIN_PROSE} {\n  font-size: inherit;\n  line-height: inherit;\n}\n` : plain +
    `[data-block="${type}"] .prose {\n${both(words, "currentColor")}${both(lines, "color-mix(in oklab, currentColor 10%, transparent)")}  --tw-prose-invert-pre-bg: rgb(0 0 0 / 80%);\n${held ? "" : `}\n[data-block="${type}"] ${PLAIN_PROSE} {\n`}  font-size: inherit;\n  line-height: inherit;\n}\n`
}

/** The code that AI wrote as a block of this site: it stays in its place, and its corners are the pasted ones. */
export function adaptPaste({ type, paste, body, firstTag }: { type: string; paste?: ContentList; body: string; firstTag?: number }) {
  return { styleSource: styleOf(type, false, hasPastedCss(paste), body), body: keepInPlace(body, firstTag,
    name => name.replace(corner, (_, side = "", size: string) => `rounded${side}-[${radius[size]}]`)) }
}

/** The code in which the label of each link has no classes but those of the block editor: others stand on a span around it. */
export function withLabelSpans(body: string) {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let next = body
  const visit = (node: ts.Node, inLink: boolean) => {
    if (ts.isJsxElement(node)) inLink ||= node.openingElement.tagName.getText(file) === "a"
    // From the last one to the first, so that the places before it stay.
    const children: ts.Node[] = []
    ts.forEachChild(node, child => { children.unshift(child) })
    children.forEach(child => visit(child, inLink))
    if (!inLink || !ts.isJsxSelfClosingElement(node) || node.tagName.getText(file) !== "Text") return
    const prop = (name: string) => node.attributes.properties.find((one): one is ts.JsxAttribute => ts.isJsxAttribute(one) && one.name.getText(file) === name)
    const [path, classes] = [prop("fieldPath")?.initializer, prop("className")]
    const names = classes?.initializer && ts.isStringLiteral(classes.initializer) ? classes.initializer.text.trim() : ""
    if (!path || !/\blink[1-9]\d*Label["`]\}?$/.test(path.getText(file)) || !names || names.split(/\s+/).every(isEditorClass)) return
    next = `${next.slice(0, node.getStart(file))}<span className="${names}">${body.slice(node.getStart(file), classes!.pos)}${body.slice(classes!.end, node.end)}</span>${next.slice(node.end)}`
  }
  visit(file, false)
  return next
}

/** The code in which a caption stands in a figure only, as HTML asks. Pasted figures that became the rows of a list leave it in an <li>: there it is a <div>. */
export function withCaptionsInFigures(body: string) {
  const file = ts.createSourceFile("block.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), places: number[] = []
  const visit = (node: ts.Node, host = "") => {
    const tag = ts.isJsxElement(node) ? node.openingElement.tagName.getText(file) : host
    if (ts.isJsxElement(node) && tag === "figcaption" && host !== "figure") places.push(node.openingElement.tagName.getStart(file), node.closingElement.tagName.getStart(file))
    ts.forEachChild(node, child => visit(child, tag))
  }
  visit(file)
  return places.sort((a, b) => b - a).reduce((code, at) => `${code.slice(0, at)}div${code.slice(at + "figcaption".length)}`, body)
}

/** The code in which each link has the box that it had in the paste: that of a button, or of a child of a flex box. An icon
 * without the size of its svg gets it, and one of `ownRatios` the sign that each row has the ratio of its own drawing. All come from `compareBlock`. */
export function withButtonBoxes(body: string, buttons: CompareResult["buttons"] = [], ownRatios: CompareResult["ownRatios"] = []) {
  let next = body
  for (const { start, nameEnd, closed, classes: { className: had } } of buttons.length || ownRatios.length ? readTags(body)?.tags.reverse() ?? [] : []) {
    if (closed) continue
    const [box, own] = [buttons, ownRatios].map(all => all.find(({ offset }) => offset === start)) as [typeof buttons[number]?, typeof ownRatios[number]?]
    // A side that gets a size is no longer `auto`.
    let tokens = [...had?.tokens.filter(name => !/^[wh]-auto$/.test(name) || !box?.classes.some(one => one.startsWith(name.slice(0, 2)))) ?? [], ...box?.classes ?? []]
    // Without the side that stays, the ratio would make the icon as wide as its row.
    const isOwn = own && (!own.same || tokens.some(name => name.startsWith(`${own.same}-`) || name.startsWith("size-")))
    if (isOwn && own.same) tokens = [...tokens.flatMap(name => name.startsWith("size-") ? [name.replace("size", own.same!)]
      : /^(?:[wh]|aspect)-/.test(name) && !name.startsWith(`${own.same}-`) ? [] : [name]), `aspect-[${own.first!.join("/")}]`]
    if (box || (isOwn && own.same)) next = had ? next.slice(0, had.start) + tokens.join(" ") + next.slice(had.end)
      : `${next.slice(0, nameEnd)} className="${tokens.join(" ")}"${next.slice(nameEnd)}`
    if (isOwn) next = `${next.slice(0, nameEnd)} ratio="own"${next.slice(nameEnd)}`
  }
  return next
}

/** The code without the classes that reach outside the place of the block, and with a root that holds all it paints.
 * `look` writes the name of a class that stays. */
function keepInPlace(body: string, firstTag?: number, look = (name: string) => name) {
  let next = body
  for (const { root, first, nameEnd, classes } of readTags(body, firstTag)?.tags.reverse() ?? []) {
    for (const name of names.toSorted((a, b) => (classes[b]?.start ?? 0) - (classes[a]?.start ?? 0))) {
      const [own, had] = [name === "className", classes[name]]
      const tokens = (had?.tokens ?? []).filter(token => !escapes(token, first && own)).map(token => {
        const { before, name, after } = classParts(token)
        if (root && own && ownName(token) === "contents") return `${before}block${after}`
        return before + look(name) + after
      })
      if (root && own && !tokens.includes("contain-paint")) tokens.push("contain-paint")
      if (had && tokens.join() !== had.tokens.join()) next = next.slice(0, had.start) + tokens.join(" ") + next.slice(had.end)
      else if (!had && tokens.length) next = `${next.slice(0, nameEnd)} className="${tokens.join(" ")}"${next.slice(nameEnd)}`
    }
  }
  return next
}

export type Adapted = {
  type: string; paste: ContentList
  /** The code before `adaptPaste`, and after the tidy step. */
  before: string; after: string; styleSource: string
  firstTag?: number
  /** The site's spacing step, as the tidy step got it. */
  spacingRemStep: number | null
}

/** The second check: every difference that is not in the closed list, and every change of the list that is missing. Empty: right. */
export function adaptationFaults({ type, paste, before, after, styleSource, firstTag, spacingRemStep }: Adapted): string[] {
  const faults = styleSource === styleOf(type, false, hasPastedCss(paste), after) ? [] : ["the CSS file is not the fixed text of an AI block"]
  const [was, is] = [readTags(before, firstTag), readTags(after)]
  if (!was || !is) return [...faults, "the code is not one section"]
  if (was.rest !== is.rest) {
    let at = 0
    while (was.rest[at] === is.rest[at]) at++
    return [...faults, `more than classes changed: "${was.rest.slice(at, at + 40)}" became "${is.rest.slice(at, at + 40)}"`]
  }

  /** What stands for one class afterwards. Undefined: it is gone. */
  function wanted(token: string, { root, first }: Tag, own: boolean) {
    if (escapes(token, first && own)) return
    const { before, name, after } = classParts(token)
    const as = (value: string) => before + value + after
    const [round, side = "", size] = corner.exec(name) ?? []
    if (round) return as(`rounded${side}-[${radius[size!]}]`)
    const ratio = /^aspect-\[(\d+)\/(\d+)\]$/.exec(name)
    if (ratio) return as(`aspect-${ratio[1]}/${ratio[2]}`)
    const space = /^((?:min-|max-)?h|gap(?:-[xy])?)-\[(\d+(?:\.\d+)?)rem\]$/.exec(name)
    const steps = space && spacingRemStep !== null ? Number(space[2]) / spacingRemStep : 0
    if (steps > 0 && Number.isInteger(steps)) return as(`${space![1]}-${steps}`)
    return root && own && name === "contents" && ownName(token) ? as("block") : token
  }
  was.tags.forEach((tag, i) => {
    for (const name of names) {
      const right = (tag.classes[name]?.tokens ?? []).flatMap(token => wanted(token, tag, name === "className") ?? [])
      if (tag.root && name === "className" && !right.includes("contain-paint")) right.push("contain-paint")
      const found = is.tags[i]!.classes[name]?.tokens ?? []
      if (right.join(" ") !== found.join(" ")) faults.push(`${name} at offset ${is.tags[i]!.start}: expected "${right.join(" ")}", found "${found.join(" ")}"`)
    }
  })

  if (firstTag !== undefined && !was.tags.some(({ first }) => first)) faults.push(`no tag starts at offset ${firstTag}, the place of the first tag`)
  // The comparison did not find the first tag. Then none of its classes that leave the place may stand on a tag more than the paste has.
  if (firstTag === undefined) for (const token of paste.elements.find(({ first }) => first)?.classes.filter(name => escapes(name, true)) ?? []) {
    const others = [...paste.elements.filter(({ first }) => !first), ...paste.items.flatMap(({ parts }) => parts ?? [])]
    if (is.tags.filter(({ fallback, classes }) => !fallback && classes.className?.tokens.includes(token)).length >
        others.filter(({ classes }) => classes.includes(token)).length) faults.push(`the first tag was not found, and its class ${token} is still there`)
  }
  return faults
}

export type FinalBlock =
  | { ok: true; body: string; styleSource: string; firstTag?: number }
  /** `body`: the text that was checked. The offsets in `refused` are its own. */
  | { ok: false; body: string; faults: string[]; refused: AllowedCodeResult["refused"] }

/** The text that is held, shown and saved: adapted, tidied as Save does it, and checked. `firstTag` comes from `compareBlock`, and goes back as its place in the new text. */
export function finalBlock({ type, paste, body, firstTag, fields, spacingRemStep }: Omit<Adapted, "before" | "after" | "styleSource"> &
  { body: string; fields: FromCodeFields }): FinalBlock {
  const { body: adapted, styleSource } = adaptPaste({ type, paste, body, firstTag })
  const after = canonicalizeRendererBody(adapted, { spacingRemStep }).body
  const final = judged(after, styleSource, fields, adaptationFaults({ type, paste, before: body, after, styleSource, firstTag, spacingRemStep }))
  if (!final.ok) return final
  const first = readTags(body, firstTag)!.tags.findIndex(({ first }) => first)
  return { ...final, ...(first >= 0 && { firstTag: readTags(after)!.tags[first]!.start }) }
}

/** The same for a block that was not pasted. Its classes stay as AI wrote them and the site gives the look, so it has no
 * CSS of its own. Its root is its first tag. */
export function finalBlockWithoutPaste({ body, fields, spacingRemStep, root }: Pick<Adapted, "spacingRemStep"> &
  { body: string; fields: FromCodeFields; root: string }): FinalBlock {
  const after = canonicalizeRendererBody(keepInPlace(body, 0), { spacingRemStep }).body
  return judged(after, "", fields, undefinedRendererNames(after, new Set(), root))
}

function judged(body: string, styleSource: string, fields: FromCodeFields, found: string[]): FinalBlock {
  const faults = [...found, ...lintRendererSourceText(body).failures]
  const { refused } = aiRendererResult(body, fields)
  return faults.length || refused.length ? { ok: false, body, faults, refused } : { ok: true, body, styleSource }
}
