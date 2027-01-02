import ts from "typescript"
import type { ContentList, ContentListResult, LeftOut, Place } from "./check-types"
import { classesOf, flat, hasPlace, hasWords, iconFont, listContents, lookOf, onlyLinks, plain, wordsIn, type PastedSvg } from "./content-list"
import { drawing } from "./drawing"
import { shortened, type ReactLost } from "./not-copied"
import { isChanged, pastedIcon, sizeOf } from "./pasted-icon"
import { blocked, decode, fold, hosts, isJsx, literals, transparent, unitless } from "./react-source"
import { behaviourButton, clickName, closedAttrs, closedPart, finishParts, looseControl, removedPart, visibleText, type Flag } from "./parts"
import { writeHtml } from "./react-html"
import { isTagAttribute, joinPartMarks, partMark, partMarkOf, type PartProp } from "./part-mark"
import { partOf, type SitePart } from "./site-parts"
import { besideUse, childrenOf, importsOf, isAssignment, isBinary, isComponent, isEmpty, isRead, isStep, isTag, nameOf as declaredName, openingOf, parsed, parsedUse, repeated, unused, usesOf, valuesAsked, type Component, type Tag } from "./react-use"
import { pageKey } from "./take-out"
import { display, hidesWords, imageSourceSize, type Attribute, type Span, type TreeNode } from "./tree"

/** Tags in tags. The deepest of 179 real sections has 16. */
export const depthLimit = 200
/** Rows, tags and texts that are drawn, and their letters with those of the attributes: a list in a list in a list multiplies. */
export const tagsLimit = 20_000
export const lettersLimit = 5_000_000
/** Comparisons between repeated rows, so that a pasted catalogue cannot fill the memory. */
export const rowsLimit = 5_000_000

// The names that JSX knows, from `entities` in TypeScript's transformers/jsx.ts. HTML knows more, and draws other signs for lang and rang.
const entities = new Set((
  "quot amp apos lt gt nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot " +
  "cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil " +
  "egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml " +
  "OElig oelig Scaron scaron Yuml fnof circ tilde Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho Sigma Tau " +
  "Upsilon Phi Chi Psi Omega alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi " +
  "omega thetasym upsih piv ensp emsp thinsp zwnj zwj lrm rlm ndash mdash lsquo rsquo sbquo ldquo rdquo bdquo dagger Dagger bull hellip permil prime " +
  "Prime lsaquo rsaquo oline frasl euro image weierp real trade alefsym larr uarr rarr darr harr crarr lArr uArr rArr dArr hArr forall part exist empty " +
  "nabla isin notin ni prod sum minus lowast radic prop infin ang and or cap cup int there4 sim cong asymp ne equiv le ge sub sup nsub sube supe oplus " +
  "otimes perp sdot lceil rceil lfloor rfloor loz spades clubs hearts diams"
).split(" "))
const iconPackage = /^(?:@heroicons\/react|@tabler\/icons-react|lucide-react)(?:\/|$)/
/** The library Motion, also under its older name. Its tags are read as plain ones, without how they move. */
const motionPackage = /^(?:framer-motion|motion\/react)(?:[-/]client)?$/
const movement = /^(?:initial|animate|exit|while[A-Z].*|transition|variants|viewport|custom|inherit|layout.*|drag.*|on[A-Z].*)$/
const nextTags = new Map([["next/link", "a"], ["next/image", "img"]])
const onSite = /^(?:[.#~]|@\/)/
/** An address in a prop of a part. Only a link has one, and the site owner gives it. */
const address = /\/\/|^\s*(?:javascript|data):/i
/** What a picture gets, and nothing with words but its `alt`. */
const pictureNames = /^(?:src|srcSet|sizes|alt|width|height|className|style|loading|decoding|fetchPriority|key|ref|on[A-Z].*)$/
/** Classes that close a part, beside those that hide it. */
const closing = /^(?:(?:max-)?h-0|opacity-0|grid-rows-\[0fr\])$/
const height = /(?:^|:)(?:max-)?h-/

type Plain = string | number | boolean | null | undefined
/** The sign of a value that cannot be read, so that it is never taken for one that is absent. */
const unreadable = Symbol("unreadable")
/** The names that a place of the paste sees: data, rows and state. */
type Names = (name: string) => Value | undefined
/** A tag to draw, or JSX of the data, with the names that it sees. */
class Seen<T extends ts.Node = ts.Node> { constructor(readonly node: T, readonly names: Names) {} }
/** The `props` of a component. `caller`: the tag that calls it; without one, a value that is not given is unknown. */
class Props { constructor(readonly given: Map<string, Value>, readonly caller?: Seen<Tag>) {} }
/**
 * `node`: where it stands in the paste. `names`: what a function there sees. `lacks`: the name of a value that a component did not get.
 * `state`: the setter of a value of `useState`; `first`: that value at the start, on the setter. `again` works out what depends on such a value.
 */
type Value = { node: ts.Node; is: Plain | typeof unreadable | Value[] | Map<string, Value> | Seen | Props; names?: Names; lacks?: string; state?: Value; first?: Value; again?: () => Value }
/** Words as React draws them. `at`: where they stand in the paste, also when that is in the data. `here`: where the JSX draws them. */
type Words = { words: string; at: Span; here: Span }
type Element = Extract<TreeNode, { kind: "element" }>
/** What a child draws. A part that opens and closes is drawn already. */
type Piece = Seen<Tag> | Words | Element
type Prop = { prop: ts.JsxAttribute; names: Names }
type Shape = { tag: string; attrs: Attribute[]; children: Shape[]; range: Span }
type Choice = ts.ConditionalExpression | ts.BinaryExpression

/** The list of a React section, the same tree as HTML for AI, and what the reader left out. */
export type ReactReading = { ok: true; list: ContentList; code: string; lost: ReactLost[] } | Extract<ContentListResult, { ok: false }>

class Refused extends Error {
  constructor(readonly refused: Extract<ContentListResult, { ok: false }>["refused"]) { super(refused.code) }
}

const isPlain = (is: Value["is"]): is is Plain => is === null || !/^(?:object|symbol)$/.test(typeof is)
const isChoice = (node: ts.Node): node is Choice => ts.isConditionalExpression(node) || isBinary(node, ts.SyntaxKind.AmpersandAmpersandToken)
const scope = (own: Map<string, Value>, outer: Names): Names => name => own.get(name) ?? outer(name)
const unknown = (node: ts.Node, names?: Names): Value => ({ node, is: unreadable, names })
/** A default and `??` stand for such a value; a default not for null. */
const isAbsent = ({ is, lacks }: Value) => is === undefined || !!lacks
/** The first of the values that is no plain one, as a value that cannot be read. */
const oddOne = (values: Value[]) => {
  const odd = values.find(({ is }) => !isPlain(is))
  return odd && unknown(odd.node)
}
/** The line breaks in the data as tags, for a tag whose class shows them. */
const withBreaks = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((node): TreeNode[] => node.kind === "element" ? [{ ...node, children: withBreaks(node.children) }]
  : node.value.split("\n").flatMap((value, i): TreeNode[] => [...(i ? [{ kind: "element" as const, tag: "br", attrs: [], children: [], range: node.range, implied: false }] : []), { ...node, value }]))
/**
 * What a visitor sees at the start of a pasted React section, as `readContentList`
 * gives it for HTML. The paste is parsed and never run. A form that cannot be read is
 * refused with its name and line, so the list never has a hole. It reads the constant data of
 * the paste, `.map` over it, conditions on it, the components of the paste, and the first value
 * of `useState`. `use`: the page or the lines that use the section, for the values that it takes from
 * there. Without them it gives the names of these values. A place in `use` says so. `root`: the site, whose parts the paste can use.
 */
export function readReactContentList(code: string, use = "", root?: string): ReactReading {
  // One number points into both pastes: those of `use` come after the section.
  const base = code.length + 2
  const seen = new Set<Place>()
  const local = (at: Place) => {
    if (at.start < base || seen.has(at)) return
    seen.add(at)
    Object.assign(at, { start: at.start - base, end: Math.min(at.end - base, use.length), use: true })
  }
  try {
    const result = read(code, use, base, root)
    if (!result.ok || !use) return result
    const { items, elements, leftOut } = result.list
    const ends = new Map(elements.map(({ id, place }) => [id, place.end]))
    // Words of the section that go on with words of the page end where their tag ends.
    for (const { place, element } of items) if (place.start < base && place.end > base) place.end = ends.get(element)!
    for (const { place } of [...items, ...elements, ...leftOut, ...result.lost]) local(place)
    return result
  } catch (error) {
    if (error instanceof Refused) {
      const { refused } = error
      for (const at of [refused.place, ...(refused.code === "values" ? refused.values.map(one => one.place) : refused.code === "uses" ? refused.places : refused.code === "part" && "others" in refused ? (refused.others ?? []).map(one => one.place) : [])]) if (at) local(at)
      return { ok: false, refused }
    }
    // TypeScript's parser calls itself for each tag in a tag, before a limit can be checked.
    if (error instanceof RangeError) return { ok: false, refused: { code: "unread", name: "#depth", place: { line: 1, start: 0, end: code.length } } }
    throw error
  }
}

function read(code: string, use: string, base: number, root?: string): ReactReading {
  const missing: { name: string; place: Place }[] = []
  const check = () => { const [first, ...others] = missing; if (first) throw new Refused({ code: "part", ...first, ...(others.length && { others }) }) }
  try {
    const result = readWith(code, use, base, missing, root)
    check()
    return result
  } catch (error) {
    // The site owner adds all missing parts at once. What else cannot be read is said after that.
    if (error instanceof Refused && error.refused.code !== "syntax") check()
    throw error
  }
}
/** `missing`: gets the parts that this site lacks. */
function readWith(code: string, use: string, base: number, missing: { name: string; place: Place }[], root?: string): ReactReading {
  const section = parsed(code)
  // The page stands behind the section, so that its nodes point into `text`.
  const page = parsedUse(use, code.length)
  const file = { text: code + page.file.text.slice(code.length) } as ts.SourceFile
  const place = (start: number, end: number): Place => ({ line: (start < base ? section : page).file.getLineAndCharacterOfPosition(start).line + 1, start, end })
  // TypeScript repairs a broken tree.
  const broken = section.broken ?? page.broken
  if (broken) throw new Refused({ code: "syntax", place: place(broken.start, broken.start + broken.length) })

  const [ownImports, pageImports] = [importsOf(section.file), importsOf(page.file)]
  const importOf = (node: ts.Node, name: string) => (node.end < base ? ownImports : pageImports).get(name)
  /** `look`: the imported name of an icon of a package, or the drawing itself. */
  const svgs = new Map<Span, PastedSvg & { tag: ts.Node; look?: string }>()
  const leftOut: LeftOut[] = []
  /** The branches that a condition does not choose, and those that show, maybe in another row. */
  const branches = new Map<LeftOut, ts.Node>()
  let shown = new Set<ts.Node>()
  let hasForm = false
  const lost: ReactLost[] = []
  /** The names in `data-slot` that the parts of the site in this section have. */
  const slots = new Set<string>()
  /** What `useState` values are taken to be, instead of their first ones. */
  let assumed = new Map<Value, Plain>()
  /** Counts the values that depend on state, so that a condition knows whether it read one. */
  let statesRead = 0
  /** Something is drawn to look at it only. */
  let quiet = false
  /** Tags around this place whose parts are a menu. */
  let menus = 0
  /** Words that a state hides at the start. `gone`: nothing shows in their place. */
  const closedWords: { words: string; at: ts.Expression; name: string; gone: boolean }[] = []
  /** The native parts, by the state that opens them, with its value then. */
  const opened = new Map<Value, { on: Plain; attrs: Attribute[]; at: Span }[]>()
  let [tagsLeft, lettersLeft] = [tagsLimit, lettersLimit]
  /** The name of the section, for what it needs from its place of use. */
  let sectionName = ""

  const span = (node: ts.Node): Span => ({ start: node.getStart(file), end: node.end })
  const refuse = (at: Span, name: string): never => { throw new Refused({ code: "unread", name, place: place(at.start, at.end) }) }
  /** Told before a row, a tag, a text or its letters are made. */
  function count(at: ts.Node, tags: number, letters = 0) {
    tagsLeft -= tags
    lettersLeft -= letters
    if (tagsLeft < 0 || lettersLeft < 0) refuse(span(at), "#tags")
  }
  /** The short name of a form that cannot be read. */
  function nameOf(node: ts.Node): string {
    if (ts.isCallExpression(node)) {
      const callee = transparent(node.expression)
      return ts.isPropertyAccessExpression(callee) ? `.${callee.name.text}` : nameOf(callee)
    }
    if (ts.isAwaitExpression(node) || ts.isExpressionStatement(node)) return nameOf(transparent(node.expression))
    if (ts.isConditionalExpression(node)) return "? :"
    if (ts.isBinaryExpression(node)) return node.operatorToken.getText(file)
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) return node.name.text
    return node.getText(file).split("\n")[0]!.trim().slice(0, 60)
  }
  const unread = (node: ts.Node) => refuse(span(node), nameOf(node))

  function text(raw: string, start: number): string {
    return fold(raw).replace(/&(#?\w+);/g, (entity, name: string) => {
      const [, hex, decimal = NaN] = /^#(?:x([\da-fA-F]+)|(\d+))$/.exec(name) ?? []
      const point = hex ? Number.parseInt(hex, 16) : Number(decimal)
      if (point <= 0x10ffff) return String.fromCodePoint(point)
      const at = start + raw.indexOf(entity)
      return entities.has(name) ? decode(entity) : refuse({ start: at, end: at + entity.length }, entity)
    })
  }

  /** `useState` or `Fragment` of react, also as `React.useState`. */
  function isReact(node: ts.Node, wanted: string) {
    const [base, name] = node.getText(file).split(".")
    const from = importOf(node, base!)
    return from?.source === "react" && (name ?? from.name) === wanted
  }
  /** `div` of `motion.div`. */
  function movingTag(tag: ts.Node) {
    if (!ts.isPropertyAccessExpression(tag) || !ts.isIdentifier(tag.expression) || !/^[a-z]/.test(tag.name.text)) return
    const from = importOf(tag, tag.expression.text)
    return from && motionPackage.test(from.source) && /^(?:motion|\*)$/.test(from.name) ? tag.name.text : undefined
  }
  const writtenTag = (tag: Tag) => { const { tagName } = openingOf(tag); return movingTag(tagName) ?? tagName.getText(file) }
  /** A part that draws only what stands in it: `Fragment`, and two of Motion. */
  function drawsChildren(tag: ts.Node) {
    const from = importOf(tag, tag.getText(file))
    return isReact(tag, "Fragment") || (!!from && motionPackage.test(from.source) && /^(?:AnimatePresence|MotionConfig)$/.test(from.name))
  }
  /** What a function returns, when it does nothing else. */
  function returned({ body, asteriskToken, modifiers }: Component): ts.Expression | undefined {
    if (!body || asteriskToken || modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword)) return
    if (!ts.isBlock(body)) return transparent(body)
    const [only, more] = body.statements
    return only && !more && ts.isReturnStatement(only) && only.expression ? transparent(only.expression) : undefined
  }
  /** The helper of the paste that joins classes, known by what it does: `classes.filter(Boolean).join(" ")`. */
  function joins({ node }: Value) {
    if (!isComponent(node) || node.parameters.length !== 1) return false
    const { name, dotDotDotToken } = node.parameters[0]!
    const [, list] = /^([\w$]+)\s*\.filter\(Boolean\)\s*\.join\((?:" "|' '|` `)\)$/.exec(returned(node)?.getText(file) ?? "") ?? []
    return !!dotDotDotToken && list === name.getText(file)
  }

  /** An `svg` or an icon of a package, also as a component of the paste that is one. */
  function isIcon(node: ts.Node | undefined, names: Names): boolean {
    if (node && ts.isJsxFragment(node)) return childrenOf(node).length === 1 && isIcon(childrenOf(node)[0], names)
    if (!node || !isTag(node)) return false
    const { tagName } = openingOf(node)
    if (!ts.isIdentifier(tagName) || tagName.text === "svg") return writtenTag(node) === "svg"
    const { node: part } = names(tagName.text) ?? {}
    const from = importOf(tagName, tagName.text)
    return isComponent(part) ? isIcon(returned(part), names) : !!from && from.name !== "*" && iconPackage.test(from.source)
  }
  /**
   * What a function of the paste gives that only chooses and has an icon to give. `sure`: the paste decides the choice, so the chosen
   * way is read and its words stay; `seen` is absent when nothing is chosen. Not decided, it is an icon when every way out is an icon that
   * can be read, or nothing. `undefined`: no such function, or it cannot be read. `given`: what a call hands over, with the names `outer`.
   */
  function chosen({ node, names }: Value, given: readonly ts.Expression[] = [], outer?: Names): { seen?: Seen; sure: boolean } | undefined {
    if (!isComponent(node) || !names || !node.body || node.asteriskToken || node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword)) return
    const ways: ts.Expression[] = []
    const collect = (one?: ts.Expression): true => {
      const way = one && transparent(one)
      if (way && isChoice(way)) return ts.isConditionalExpression(way) ? collect(way.whenTrue) && collect(way.whenFalse) : collect(way.right)
      if (way && !/^(?:null|undefined|true|false|""|''|<>\s*<\/>)$/.test(way.getText(file))) ways.push(way)
      return true
    }
    const onlyChooses = (one: ts.Statement): boolean => ts.isReturnStatement(one) ? collect(one.expression) : ts.isBlock(one) ? one.statements.every(onlyChooses)
      : ts.isIfStatement(one) ? onlyChooses(one.thenStatement) && (!one.elseStatement || onlyChooses(one.elseStatement))
      : ts.isSwitchStatement(one) ? one.caseBlock.clauses.every(({ statements }) => statements.every(onlyChooses)) : ts.isBreakStatement(one) && !one.label
    if (!(ts.isBlock(node.body) ? onlyChooses(node.body) : collect(node.body)) || !ways.some(way => isIcon(way, names))) return

    const own = new Map<string, Value>()
    const inner = scope(own, names)
    if (outer) node.parameters.forEach((one, i) => {
      const value: Value = one.dotDotDotToken || given.some(ts.isSpreadElement) ? unknown(one) : given[i] ? valueOf(given[i], outer) : { node: one, is: undefined }
      bind(one.name, one.initializer && isAbsent(value) ? valueOf(one.initializer, inner) : value, own, inner)
    })
    const unsure = new Error("the paste does not decide")
    const known = (one: ts.Expression) => {
      const before = statesRead
      const { is } = valueOf(one, inner)
      if (is === unreadable || statesRead > before) throw unsure
      return is
    }
    /** Where the statements end: with what they return, with a `break`, or not at all. */
    type End = { way?: ts.Expression } | "break" | undefined
    const run = (statements: readonly ts.Statement[]): End => {
      for (const one of statements) {
        const end = step(one)
        if (end) return end
      }
    }
    const step = (one: ts.Statement): End => {
      if (ts.isReturnStatement(one)) return { way: one.expression && settle(one.expression) }
      if (ts.isBlock(one)) return run(one.statements)
      if (ts.isIfStatement(one)) return known(one.expression) ? step(one.thenStatement) : one.elseStatement && step(one.elseStatement)
      if (!ts.isSwitchStatement(one)) return "break"
      const { expression, caseBlock: { clauses } } = one
      const value = known(expression)
      const hit = clauses.findIndex(clause => ts.isCaseClause(clause) && known(clause.expression) === value)
      const from = hit < 0 ? clauses.findIndex(ts.isDefaultClause) : hit
      const end = from < 0 ? undefined : run(clauses.slice(from).flatMap(({ statements }) => [...statements]))
      return end === "break" ? undefined : end
    }
    const settle = (one: ts.Expression): ts.Expression => {
      const way = transparent(one)
      if (!isChoice(way)) return way
      if (ts.isConditionalExpression(way)) return settle(known(way.condition) ? way.whenTrue : way.whenFalse)
      return known(way.left) ? settle(way.right) : way.left
    }
    try {
      const end = ts.isBlock(node.body) ? step(node.body) : { way: settle(node.body) }
      return { sure: true, ...(end && end !== "break" && end.way && { seen: new Seen(end.way, inner) }) }
    } catch (error) {
      if (error !== unsure) throw error
      const drawn = ways.every(way => isIcon(way, names)) && quietly(() => ways.map(way => draw([way], inner, 1)))
      return drawn ? { sure: false, seen: new Seen(ways[0]!, inner) } : undefined
    }
  }

  /** `.slice(0, n)`: the first rows of a list. */
  function firstRows(node: ts.CallExpression, names: Names): Value | undefined {
    const callee = transparent(node.expression)
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "slice" || node.arguments.length !== 2) return
    const before = statesRead
    const [from, to] = node.arguments.map(one => valueOf(one, names).is)
    if (statesRead > before) return unknown(node)
    const rows = valueOf(callee.expression, names)
    return from === 0 && typeof to === "number" && to >= 0 && Array.isArray(rows.is) ? { node, is: rows.is.slice(0, to) } : unknown(node)
  }

  /** The value of an expression, with the state as it is assumed. */
  function valueOf(expression: ts.Node, names: Names): Value {
    const value = valueAtStart(expression, names)
    if (!value.state && !value.again) return value
    statesRead++
    if (value.again && assumed.size) return count(expression, 1), value.again()
    return value.state && assumed.has(value.state) ? { ...value, is: assumed.get(value.state) } : value
  }
  /** The value of a name or an attribute. One that depends on state can be worked out again. */
  function named(expression: ts.Node, names: Names): Value {
    const before = statesRead
    const value = valueOf(expression, names)
    return statesRead === before || !(isPlain(value.is) || value.is instanceof Seen) ? value : { ...value, state: undefined, again: () => valueOf(expression, names) }
  }
  function assuming<T>(state: Value, is: Plain, run: () => T): T {
    const before = assumed
    assumed = new Map(before).set(state, is)
    try { return run() } finally { assumed = before }
  }
  /** Reads or draws without a trace. `undefined`: it cannot be read. */
  function quietly<T>(run: () => T): T | undefined {
    const [left, gone, ...before] = [leftOut.length, lost.length, shown, hasForm, quiet, menus] as const
    ;[shown, hasForm, quiet] = [new Set(shown), false, true]
    try { return run() } catch (error) {
      if (!(error instanceof Refused)) throw error
    } finally {
      [leftOut.length, lost.length] = [left, gone]
      ;[shown, hasForm, quiet, menus] = before
    }
  }

  /** The value of an expression. One that cannot be read keeps the place where it comes from. */
  function valueAtStart(expression: ts.Node, names: Names): Value {
    const node = transparent(expression as ts.Expression)
    const give = (is: Value["is"]): Value => ({ node, is })
    const join = (values: Value[], write: (all: Plain[]) => string) => {
      const all = values.map(({ is }) => is as Plain)
      return oddOne(values) ?? (count(node, 0, all.reduce<number>((sum, one) => sum + String(one).length + 1, 0)), give(write(all)))
    }
    if (ts.isStringLiteralLike(node)) return give(node.text)
    if (ts.isNumericLiteral(node)) return give(Number(node.text))
    if (node.kind === ts.SyntaxKind.TrueKeyword) return give(true)
    if (node.kind === ts.SyntaxKind.FalseKeyword) return give(false)
    if (node.kind === ts.SyntaxKind.NullKeyword) return give(null)
    if (isJsx(node)) return give(new Seen(node, names))
    if (ts.isIdentifier(node)) return names(node.text) ?? (node.text === "undefined" ? give(undefined) : unknown(node))
    if (ts.isPropertyAccessExpression(node)) {
      const base = valueOf(node.expression, names)
      return node.questionDotToken && (base.is === undefined || base.is === null) ? give(undefined) : property(base, node.name.text, node)
    }
    if (ts.isElementAccessExpression(node)) {
      const base = valueOf(node.expression, names)
      const before = statesRead
      const key = valueOf(node.argumentExpression, names)
      // The state picks one of them, and nothing would name the others.
      if (statesRead > before) return unknown(node)
      if (Array.isArray(base.is) && typeof key.is === "number") return base.is[key.is] ?? give(undefined)
      return isPlain(key.is) ? property(base, String(key.is), node) : unknown(key.node)
    }
    if (ts.isArrayLiteralExpression(node)) {
      const spread = node.elements.find(ts.isSpreadElement)
      return spread ? unknown(spread) : give(node.elements.map(one => valueOf(one, names)))
    }
    if (ts.isObjectLiteralExpression(node)) {
      const fields = new Map<string, Value>()
      for (const prop of node.properties) {
        // A spread or a worked-out name can stand for any of the names.
        if (!prop.name || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) || prop.name.text === "__proto__") return unknown(prop)
        fields.set(prop.name.text, ts.isPropertyAssignment(prop) ? valueOf(prop.initializer, names)
          : ts.isShorthandPropertyAssignment(prop) ? valueOf(prop.name, names) : unknown(prop))
      }
      return give(fields)
    }
    if (ts.isTemplateExpression(node)) return join([{ node, is: node.head.text }, ...node.templateSpans.flatMap(({ expression, literal }) =>
      [valueOf(expression, names), { node: literal, is: literal.text }])], all => all.join(""))
    if (ts.isPrefixUnaryExpression(node)) {
      const value = valueOf(node.operand, names)
      if (node.operator === ts.SyntaxKind.MinusToken && typeof value.is === "number") return give(-value.is)
      if (node.operator === ts.SyntaxKind.ExclamationToken) return value.is === unreadable ? value : give(!value.is)
    }
    if (isChoice(node)) {
      const { value, branch, closed } = choose(node, names, false)
      const found = value ?? valueOf(branch!, names)
      if (closed) close(node, closed, names, isPlain(found.is) && !found.is, 1)
      return found
    }
    if (isBinary(node, ts.SyntaxKind.EqualsEqualsEqualsToken)) {
      const sides = [valueOf(node.left, names), valueOf(node.right, names)]
      return oddOne(sides) ?? give(sides[0]!.is === sides[1]!.is)
    }
    if (isBinary(node, ts.SyntaxKind.QuestionQuestionToken)) {
      const left = valueOf(node.left, names)
      return isAbsent(left) || left.is === null ? valueOf(node.right, names) : left
    }
    if (isBinary(node, ts.SyntaxKind.PlusToken)) {
      const [one, two] = [valueOf(node.left, names).is, valueOf(node.right, names).is]
      if (typeof one === "number" && typeof two === "number") return give(one + two)
    }
    if (ts.isCallExpression(node)) {
      const first = firstRows(node, names)
      if (first) return first
      if (isReact(node.expression, "useState") && node.arguments[0]) {
        const first = valueOf(node.arguments[0], names)
        const set: Value = { ...unknown(node), first }
        return give([isPlain(first.is) ? { ...first, again: undefined, state: set } : first, set])
      }
      const icon = chosen(valueOf(node.expression, names), node.arguments, names)
      if (icon) return icon.seen ? valueOf(icon.seen.node, icon.seen.names) : give(undefined)
      if (joins(valueOf(node.expression, names))) return join(node.arguments.map(one => valueOf(one, names)), all => all.filter(Boolean).join(" "))
    }
    return unknown(node, names)
  }
  /** A field that known data does not have is `undefined`, one of every object is not data. */
  function property(base: Value, name: string, node: ts.Node): Value {
    if (base.is instanceof Props) return base.is.given.get(name) ?? { node, is: base.is.caller ? undefined : unreadable, lacks: name }
    if (base.is === undefined && base.lacks) return askFor([{ name: base.lacks, node: base.node }])
    // What stands on a component, such as `Menu.Item`, is not that component.
    if (isComponent(base.node)) return unknown(node)
    if (!(base.is instanceof Map)) return base.is === unreadable ? base : unknown(node)
    return base.is.get(name) ?? { node, is: name in {} ? unreadable : undefined }
  }
  /** The branch that shows, or the value when there is none. The other one is named when it holds content. `closed`: a state can show it. */
  function choose(node: Choice, names: Names, drawn: boolean): { value?: Value; branch?: ts.Expression; closed?: ts.Expression } {
    const both = ts.isConditionalExpression(node)
    const before = statesRead
    const value = valueOf(both ? node.condition : node.left, names)
    const byState = statesRead > before
    if (value.is === unreadable) return { value }
    const [branch, other] = both ? value.is ? [node.whenTrue, node.whenFalse] : [node.whenFalse, node.whenTrue]
      : value.is ? [node.right] : [undefined, node.right]
    if (branch) shown.add(branch)
    const part = other && transparent(other)
    if (part && (drawn ? !/^(?:null|undefined|true|false|""|'')$/.test(part.getText(file)) : isJsx(part))) {
      const left: LeftOut = { code: "hidden-part", detail: isTag(part) ? openingOf(part).tagName.getText(file) : nameOf(part), place: place(part.getStart(file), part.end) }
      leftOut.push(left)
      branches.set(left, other)
      search(part, names)
      if (byState) return { ...(branch ? { branch } : { value }), closed: other }
    }
    return branch ? { branch } : { value }
  }
  /** Refused, with each value that is missing. */
  function askFor(asked: { name: string; node: ts.Node }[]): never {
    const values = asked.map(({ name, node }) => ({ name, place: place(node.getStart(file), node.end) }))
    throw new Refused({ code: "values", name: sectionName, place: { ...values[0]!.place }, values })
  }
  /** Gives the names of a declaration, a row, a state or a component their values. `names`: what a default sees. */
  function bind(name: ts.BindingName, value: Value, own: Map<string, Value>, names: Names) {
    if (ts.isIdentifier(name)) return void own.set(name.text, value)
    name.elements.forEach((one, i) => {
      if (ts.isOmittedExpression(one)) return
      const key = one.propertyName ?? one.name
      const found = one.dotDotDotToken ? undefined : ts.isObjectBindingPattern(name) ? ts.isIdentifier(key) ? property(value, key.text, one) : undefined
        : Array.isArray(value.is) ? value.is[i] ?? { node: one, is: undefined } : undefined
      bind(one.name, found && one.initializer && isAbsent(found) ? valueOf(one.initializer, names) : found ?? unknown(value.is === unreadable ? value.node : one), own, names)
    })
  }

  function attributeValue({ prop, names }: Prop): Value {
    const node = prop.initializer
    if (!node) return { node: prop, is: true }
    if (ts.isStringLiteral(node)) return { node, is: text(node.text, node.getStart(file) + 1) }
    return ts.isJsxExpression(node) && node.expression ? named(node.expression, names) : unknown(prop)
  }
  /** The attributes of a tag. A component can hand on those of its caller; every other spread is refused. */
  function propsOf({ node, names }: Seen<Tag>): Prop[] {
    const moves = !!movingTag(openingOf(node).tagName)
    return openingOf(node).attributes.properties.flatMap(prop => {
      if (ts.isJsxAttribute(prop)) return moves && movement.test(prop.name.getText(file)) ? [] : [{ prop, names }]
      const { is } = valueOf(prop.expression, names)
      // `{...fadeUp}`: an object that only says how the tag moves.
      if (moves && is instanceof Map && [...is.keys()].every(name => movement.test(name))) return []
      // React draws children that are handed on, unless the tag has its own.
      return is instanceof Props && is.caller && (!is.given.has("children") || childrenOf(node).length) ? propsOf(is.caller) : unread(prop)
    })
  }
  /** What a component gets: attributes, whole objects and children. */
  function givenBy({ node, names }: Seen<Tag>): Props {
    const given = new Map<string, Value>()
    for (const prop of openingOf(node).attributes.properties) {
      if (ts.isJsxAttribute(prop)) {
        given.set(prop.name.getText(file), attributeValue({ prop, names }))
        continue
      }
      const { is, node } = valueOf(prop.expression, names)
      const all = is instanceof Props ? is.given : is
      if (!(all instanceof Map)) return unread(is === unreadable ? node : prop)
      all.forEach((value, name) => given.set(name, value))
    }
    const children = childrenOf(node)
    if (children.length) given.set("children", { node, is: children.map(node => ({ node, is: new Seen(node, names) })) })
    for (const name of ["key", "ref"]) given.delete(name)
    return new Props(given, new Seen(node, names))
  }
  /** What a component of the paste returns, with the names that it sees. Code before the return may only declare. */
  function inside(component: Component, outer: Names, given: Props): Seen | undefined {
    const { parameters: [props, more], body, asteriskToken } = component
    if (more) return unread(more)
    if (!body || asteriskToken) return unread(component)
    const own = new Map<string, Value>()
    const names = scope(own, outer)
    if (props) bind(props.name, { node: props, is: given }, own, names)
    const only = returned(component)
    if (only) {
      // The choice itself is read below, where the ways that it does not take are named. Not when nothing decides it.
      const before = statesRead
      const icon = chosen({ node: component, is: unreadable, names })
      return icon && !icon.sure && statesRead === before ? icon.seen : new Seen(only, names)
    }
    if (!ts.isBlock(body)) return new Seen(body, names)
    for (const statement of body.statements) {
      if (ts.isVariableStatement(statement)) declare(statement.declarationList, own, names)
      else if (ts.isFunctionDeclaration(statement) && statement.name) own.set(statement.name.text, unknown(statement, names))
      else if (!ts.isReturnStatement(statement) || statement !== body.statements.at(-1)) {
        const icon = chosen({ node: component, is: unreadable, names })
        return icon ? icon.seen : unread(statement)
      }
      else return statement.expression && new Seen(statement.expression, names)
    }
  }
  /** One attribute for the rules of `parts.ts`; `null` when its value cannot be read. */
  const flags = (props: Prop[]) => (name: string): Flag => {
    const one = props.findLast(({ prop }) => prop.name.getText(file).toLowerCase() === name)
    const is = one && attributeValue(one).is
    // React writes these three for every value but the falsy ones: 0, NaN and "" are absent too.
    if (/^(?:hidden|open|disabled)$/.test(name)) return is === unreadable ? null : !!is
    return is === undefined || is === null ? undefined : typeof is === "number" ? String(is) : isPlain(is) ? is : null
  }

  function styleOf({ node, is }: Value): string | null {
    if (is === undefined || is === null) return null
    if (!(is instanceof Map)) return unread(node)
    const found = new Map<string, string>()
    for (const [key, { node, is: value }] of is) {
      if (!isPlain(value)) return unread(node)
      if (value === undefined || value === null || typeof value === "boolean" || value === "") continue
      const own = key.startsWith("--")
      const plain = key.replace(/^(?:Webkit|Moz|ms|O)(?=[A-Z])/, "").replace(/^./, first => first.toLowerCase())
      found.set(own ? key : key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`).replace(/^ms-/, "-ms-"),
        typeof value === "number" && value && !own && !unitless.has(plain) ? `${value}px` : String(value).trim())
    }
    return found.size ? [...found].map(([name, value]) => `${name}: ${value}`).join("; ") : null
  }

  /**
   * The attributes as React writes them on the tag. `picture`: its address is no content, so one that cannot be read is left out.
   * `shape`: a part of a drawing, where that holds for its class and for what gives its form.
   */
  function attributesOf(props: Prop[], picture = false, shape = false): Attribute[] {
    const found = new Map<string, Attribute>()
    for (const one of props) {
      const written = one.prop.name.getText(file)
      if (/^(?:on[A-Z].*|key|ref)$/.test(written)) continue
      if (/^(?:children|dangerouslySetInnerHTML|legacyBehavior|asChild)$/.test(written)) refuse(span(one.prop), written)
      // A comment or a space can stand in the letters of a name, and would become a tag in the written HTML.
      if (!/^[\w:-]+$/.test(written)) refuse(span(one.prop), /^[\w-]*/.exec(written)![0])
      const name = { className: "class", htmlFor: "for" }[written] ?? written.toLowerCase()
      const read = attributeValue(one)
      if ((shape ? !/^(?:style|hidden|popover|role|title|aria-.*|.*href)$/.test(name) : picture && name === "src") && read.is === unreadable && !read.lacks) {
        // No value of ours: only its name tells that the drawing in the paste is another one.
        if (shape) found.set(`unread-${name}`, { name: `unread-${name}`, value: "", range: span(one.prop) })
        continue
      }
      const value = name === "style" ? styleOf(read) : read.is
      if (!isPlain(value)) return unread(read.node)
      const spoken = /^(?:aria|data)-/.test(name)
      if (value === undefined || value === null || (value === false && !spoken)) found.delete(name)
      else {
        const written = value === true && !spoken ? "" : String(value)
        count(one.prop, 0, written.length)
        found.set(name, { name, value: written, range: span(one.prop) })
      }
    }
    return [...found.values()]
  }

  /** The tag that React draws. `icon`: the place of an icon of a package. `part`: the name of an imported part that is taken as a picture. `own`: a part of this site. */
  function tagOf({ node: tag, names }: Seen<Tag>): { name: string; icon?: Span; part?: string; own?: SitePart; gone?: boolean } {
    const { tagName } = openingOf(tag)
    const written = writtenTag(tag)
    if (written === "table") throw new Refused({ code: "table", place: place(tag.getStart(file), tag.end) })
    if (/^[a-z][^.]*$/.test(written)) return { name: written }
    const { node } = valueOf(tagName, names)
    const from = ts.isIdentifier(node) ? importOf(node, node.text) : undefined
    if (from && from.name !== "*" && iconPackage.test(from.source)) return { name: "svg", icon: span(node === tagName ? tag : node) }
    const next = from?.name === "default" && nextTags.get(from.source)
    if (next) return { name: next }
    if (from) {
      const given = openingOf(tag).attributes.properties.map(prop => ts.isJsxAttribute(prop) ? prop.name.getText(file) : "...")
      if (!childrenOf(tag).length && given.includes("src") && given.includes("alt") && given.every(one => pictureNames.test(one))) return { name: "img", part: written }
      if (onSite.test(from.source) && from.name !== "*") {
        const at = place(tag.getStart(file), tag.end), found = partOf(from.source, from.name, root) ?? (from.name === "default" ? partOf(from.source, written, root) : undefined)
        if (found && "files" in found) throw new Refused({ code: "part", several: written, files: found.files, place: at })
        if (found) return { name: found.part.host ?? notKept(tag, written), own: found.part }
        // The name in the file of the part, which the paste may call otherwise.
        const name = from.name === "default" ? written : from.name
        if (!missing.some(one => one.name === name)) missing.push({ name, place: at })
        return { name: "div", gone: true }
      }
    }
    return refuse(span(tag), from ? from.source : written)
  }

  /** What a child draws: tags and words. Everything that is no tag, no words and no value is refused here. */
  function pieces(child: ts.Node, names: Names, depth: number): Piece[] {
    // The words in the deepest tag stand one level below it.
    if (depth > depthLimit + 1) refuse(span(child), "#depth")
    if (ts.isJsxText(child)) {
      const raw = file.text.slice(child.pos, child.end)
      const words = text(raw, child.pos)
      if (!words) return []
      count(child, 1, words.length)
      const at = { start: child.pos + Math.max(0, raw.search(/\S/)), end: child.pos + raw.trimEnd().length }
      return [{ words, at, here: at }]
    }
    if (ts.isJsxExpression(child)) {
      if (child.dotDotDotToken) return unread(child)
      const here = span(child)
      return !child.expression ? [] : pieces(child.expression, names, depth).map(piece =>
        "words" in piece && !(here.start <= piece.here.start && piece.here.end <= here.end) ? { ...piece, here } : piece)
    }
    const node = transparent(child as ts.Expression)
    if (ts.isJsxFragment(node)) return sideBySide(childrenOf(node), names, depth + 1)
    if (isTag(node)) {
      if (drawsChildren(openingOf(node).tagName)) return sideBySide(childrenOf(node), names, depth + 1)
      const { tagName } = openingOf(node)
      const { node: component, names: outer }: Partial<Value> = /^[a-z][^.]*$/.test(tagName.getText(file)) ? {} : valueOf(tagName, names)
      if (!isComponent(component) || !outer) return count(node, 1), [new Seen(node, names)]
      // The component and what it gets are read again for each tag that calls it.
      count(node, 1, component.end - component.pos + openingOf(node).getWidth(file))
      const part = inside(component, outer, givenBy(new Seen(node, names)))
      return part ? pieces(part.node, part.names, depth + 1).map(piece => "words" in piece ? { ...piece, here: span(node) } : piece) : []
    }
    if (isChoice(node)) {
      const { value, branch, closed } = choose(node, names, true)
      const drawn = value ? piecesOf(value, depth) : pieces(branch!, names, depth)
      if (closed) close(node, closed, names, !branch || !drawn.length, depth + 1)
      return drawn
    }
    const callee = ts.isCallExpression(node) && transparent(node.expression)
    if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== "map") return piecesOf(valueOf(node, names), depth)

    // Each row of a list is drawn with names of its own, and sees those around it.
    const rows = valueOf(callee.expression, names)
    if (rows.is === unreadable) return unread(rows.node)
    if (rows.is === undefined && rows.lacks) return askFor([{ name: rows.lacks, node: rows.node }])
    const [callback, more] = (node as ts.CallExpression).arguments.map(one => transparent(one))
    const body = isComponent(callback) && !more ? returned(callback) : undefined
    if (!Array.isArray(rows.is) || !body) return unread(node)
    const [row, index, third] = (callback as Component).parameters
    if (third || [row, index].some(one => one?.initializer || one?.dotDotDotToken)) return unread(node)
    return rows.is.flatMap((one, i) => {
      count(node, 1)
      const own = new Map<string, Value>()
      if (row) bind(row.name, one, own, scope(own, names))
      if (index) bind(index.name, { node: index, is: i }, own, names)
      return pieces(body, scope(own, names), depth)
    })
  }
  /** What a value draws as a child. */
  function piecesOf({ node, is }: Value, depth: number): Piece[] {
    if (is instanceof Seen) return count(node, 1), pieces(is.node, is.names, depth + 1)
    if (Array.isArray(is)) return is.flatMap(one => (count(node, 1), piecesOf(one, depth)))
    if (!isPlain(is)) return unread(node)
    if (is === undefined || is === null || typeof is === "boolean" || is === "") return []
    const words = String(is)
    count(node, 1, words.length)
    const quote = ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) ? 1 : 0
    const at = { start: node.getStart(file) + quote, end: node.end - quote }
    return [{ words, at, here: at }]
  }

  /** Keeps the words of a part that a state hides at the start. `gone`: nothing shows in its place. */
  function close(node: Choice, closed: ts.Expression, names: Names, gone: boolean, depth: number) {
    const words = !quiet && quietly(() => wordsOpened(draw([closed], names, depth)))
    if (words) closedWords.push({ words, at: closed, name: nameOf(node), gone })
  }
  /** The words that a click opens in their place, or "": a menu, a layer over the page and a form are left out as before. */
  function wordsOpened(nodes: TreeNode[]): string {
    const over = (node: TreeNode) => node.kind === "element" && classesOf(node).some(name => /(?:^|:)!?(?:absolute|fixed)!?$/.test(name))
    const apart = ({ tag, attrs }: Element) => tag === "nav" || attrs.some(({ name, value }) => name === "role" && /^(?:dialog|alertdialog|menu|navigation|tooltip)$/.test(value))
    return menus || hasForm || nodes.every(onlyLinks) || nodes.some(over) || flat(nodes).some(apart) ? "" : plain(nodes.map(wordsIn).join(""))
  }
  /** The state that a click sets, and what it sets it to. `undefined`: the click does something else, or more. */
  function pressed({ node, names }: Value, given: Value[], calls = 0): { set: Value; to: () => Value } | undefined {
    if (!isComponent(node) || !names || calls > 9) return
    const own = new Map<string, Value>()
    const inner = scope(own, names)
    node.parameters.forEach((one, i) => bind(one.name, given[i] ?? unknown(one), own, inner))
    const [only, more] = node.body && ts.isBlock(node.body) ? node.body.statements : []
    const call = only ? !more && ts.isExpressionStatement(only) ? transparent(only.expression) : returned(node) : returned(node)
    if (!call || !ts.isCallExpression(call)) return
    const set = valueOf(call.expression, inner)
    if (!set.first) return pressed(set, call.arguments.map(one => named(one, inner)), calls + 1)
    const [argument] = call.arguments
    const to = () => {
      const value = argument ? valueOf(argument, inner) : unknown(call)
      const update = isComponent(value.node) && value.names ? returned(value.node) : undefined
      if (!update) return value
      const before = new Map<string, Value>()
      const [state] = (value.node as Component).parameters
      if (state) bind(state.name, { ...set.first!, state: set }, before, value.names!)
      return valueOf(update, scope(before, value.names!))
    }
    return { set, to }
  }
  /**
   * A button with both icons, where the state swaps one for another in the same tags. All else stays. `other` draws its other state.
   */
  function withBothIcons(button: Element, isOpen: boolean, other: () => TreeNode[]): Element | undefined {
    const drawn = quietly(() => ({ nodes: (other()[0] as Element).children, shown }))
    const kept = new Set<ts.Node>()
    let same = true
    const written = (node: TreeNode) => node.kind === "text" ? node.value : JSON.stringify([node.tag, svgs.get(node.range)?.look, (svgs.get(node.range) ?? node).attrs.map(({ name, value }) => [name, value])])
    const pair = (...states: [shut: Element, open: Element]): Element[] | undefined => {
      const icons = states.map(({ range }) => svgs.get(range)!)
      const [shut = [], open = []] = icons.map(({ attrs }) => attrs.find(({ name }) => name === "class")?.value.split(/\s+/).filter(Boolean) ?? [])
      // An icon that some widths do not show has no one class that shows it.
      const partly = [...shut, ...open].some(name => name === "hidden" || (!display.test(name) && display.test(name.replaceAll("!", "").replace(/^.*:/, ""))))
      if (partly || !icons.every(({ look }) => look) || icons[0]!.look === icons[1]!.look) return
      const shows = `group-open/part:${open.find(name => display.test(name)) ?? "block"}`
      return [[...shut, "group-open/part:hidden"], [...open.filter(name => !display.test(name)), "hidden", shows]].map((classes, i) => {
        const range = { ...states[i]!.range }
        svgs.set(range, { ...icons[i]!, attrs: [...icons[i]!.attrs.filter(({ name }) => name !== "class"), { name: "class", value: classes.join(" ") }] })
        return { ...states[i]!, range }
      })
    }
    const join = (nodes: TreeNode[], others: TreeNode[]): TreeNode[] => nodes.length !== others.length ? (same = false, nodes) : nodes.flatMap((node, i): TreeNode[] => {
      const twin = others[i]!
      const alike = node.kind === "element" && twin.kind === "element" && node.tag === twin.tag
      const both = alike && node.tag === "svg" && (isOpen ? pair(twin, node) : pair(node, twin))
      if (both) return kept.add(svgs.get(twin.range)!.tag), both
      same &&= written(node) === written(twin)
      return [alike && node.tag !== "svg" ? { ...node, children: join(node.children, twin.children) } : node]
    })
    const children = join(button.children, drawn?.nodes ?? [])
    // A branch is not left out when all that it draws stays.
    for (const branch of drawn?.shown ?? []) if (kept.size && (same || kept.has(transparent(branch as ts.Expression)))) shown.add(branch)
    return kept.size ? { ...button, children } : undefined
  }
  /**
   * The native part of a button and of what its click opens beside it, as `pairOf` makes it for HTML. The paste must prove it, and nothing
   * of it is run: one state drives `aria-expanded` and the closed look of the panel, and the click only turns that state over.
   */
  function nativePart(button: Piece | undefined, next: ts.Node, at: Span, names: Names, depth: number): Element | undefined {
    if (quiet || !(button instanceof Seen) || writtenTag(button.node) !== "button") return
    const found = quietly(() => {
      const props = propsOf(button)
      const [says, click] = ["aria-expanded", "onClick"].map(name => props.findLast(({ prop }) => prop.name.getText(file) === name))
      const press = says && click && pressed(attributeValue(click), [])
      if (!press || ["role", "aria-haspopup", "popovertarget"].some(name => flags(props)(name) !== undefined)) return
      const { set, to } = press
      const start = set.first!.is
      // A state that no part has: all are closed, or another one is open.
      const off = typeof start === "boolean" ? false : "#other"
      const on = assuming(set, off, to).is
      if (!isPlain(start) || !isPlain(on)) return
      const isOpen = (state: Plain) => assuming(set, state, () => String(attributeValue(says).is))
      const turns = (state: Plain) => {
        const after = assuming(set, state, to).is
        return isPlain(after) && [isOpen(state), isOpen(after)].sort().join() === "false,true"
      }
      if (isOpen(off) !== "false" || ![off, on, start].every(turns)) return
      const panelAt = (state: Plain) => assuming(set, state, () => {
        const [panel, more] = pieces(next, names, depth + 1).filter(piece => !("words" in piece) || /\S/.test(piece.words))
        if (more || (panel && !(panel instanceof Seen))) return
        if (!panel) return { classes: [], closed: true }
        const flag = flags(propsOf(panel))
        const classes = String(flag("classname") ?? "").split(/\s+/)
        return { panel, classes, closed: closedPart(writtenTag(panel.node), flag) || hidesWords(classes) || classes.some(name => closing.test(name)) }
      })
      const [shut, open] = [panelAt(off), panelAt(on)]
      if (!shut?.closed || !open?.panel || open.closed || (shut.panel && shut.panel.node !== open.panel.node)) return
      const [question] = element(button, depth + 1)
      const [answer] = assuming(set, on, () => element(open.panel!, depth + 1))
      if (!question || !hasWords(question) || !visibleText([question]) || answer?.kind !== "element" || !/^(?:div|section|p|ul|ol)$/.test(answer.tag) ||
        answer.attrs.some(({ name, value }) => name === "role" && value !== "region") || !wordsOpened([answer])) return
      // The height that the state gives stands for the opening, which a native part does itself.
      return { set, on, off, isOpen: isOpen(start) === "true", panel: open.panel, caps: shut.panel ? open.classes.filter(name => height.test(name) && !shut.classes.includes(name)) : [] }
    })
    if (!found) return
    const { set, on, panel, caps } = found
    const look = (nodes: TreeNode[], tag?: string): Element => {
      const node = nodes[0] as Element
      const attrs = node.attrs.flatMap(attr => attr.name === "style" || attr.name === partMark ? [attr] : attr.name !== "class" ? []
        : [{ ...attr, value: attr.value.split(/\s+/).filter(name => !caps.includes(name)).join(" ") }])
      return { kind: "element", tag: tag ?? node.tag, attrs, children: node.children, range: node.range, implied: false }
    }
    const attrs: Attribute[] = found.isOpen ? [{ name: "open", value: "", range: at }] : []
    for (const branch of branches.values()) if (transparent(branch as ts.Expression) === panel.node) shown.add(branch)
    opened.set(set, [...opened.get(set) ?? [], { on, attrs, at }])
    const start = element(button, depth + 1)
    const both = withBothIcons(start[0] as Element, found.isOpen, () => assuming(set, found.isOpen ? found.off : on, () => element(button, depth + 1)))
    if (both) attrs.push({ name: "class", value: "group/part", range: at })
    const children = [look(both ? [both] : start, "summary"), look(assuming(set, on, () => element(panel, depth + 1)))]
    return { kind: "element", tag: "details", attrs, children, range: at, implied: false }
  }
  /** What the children of one tag draw. */
  function sideBySide(nodes: readonly ts.Node[], names: Names, depth: number): Piece[] {
    const found: Piece[] = []
    for (let i = 0; i < nodes.length; i++) {
      const drawn = pieces(nodes[i]!, names, depth)
      const next = nodes[i + 1]
      const native = next && drawn.length === 1 && nativePart(drawn[0], next, { start: span(nodes[i]!).start, end: next.end }, names, depth)
      if (native) i++
      found.push(...native ? [native] : drawn)
    }
    return found
  }

  function draw(nodes: readonly ts.Node[], names: Names, depth: number): TreeNode[] {
    const joined: Piece[] = []
    for (const piece of sideBySide(nodes, names, depth)) {
      const before = joined.at(-1)
      if ("words" in piece && before && "words" in before) {
        // Words of the data between other words stand where the JSX draws them.
        const both = { start: before.here.start, end: piece.here.end }
        const [at, here] = !/\S/.test(before.words) ? [piece.at, piece.here] : !/\S/.test(piece.words) ? [before.at, before.here] : [both, both]
        joined[joined.length - 1] = { words: before.words + piece.words, at, here }
      } else joined.push(piece)
    }
    const drawn = joined.map(piece => "words" in piece ? piece : piece instanceof Seen ? element(piece, depth) : [piece])
    const inSentence = drawn.some(one => Array.isArray(one) && one.some(hasWords))
    return drawn.flatMap((piece): TreeNode[] => {
      if (Array.isArray(piece)) return piece
      const { start, end } = inSentence ? piece.here : piece.at
      // The list counts the place of the first word from the start of the text.
      return [{ kind: "text", value: piece.words, range: { start: start - Math.max(0, piece.words.search(/\S/)), end } }]
    })
  }

  /** A table or a field in a part that is left out counts all the same. */
  function search(node: ts.Node, names: Names) {
    if (isTag(node)) {
      const inner = writtenTag(node)
      if (inner === "table") tagOf(new Seen(node, names))
      if (inner === "form" || looseControl(inner, flags(openingOf(node).attributes.properties.filter(ts.isJsxAttribute).map(prop => ({ prop, names }))))) hasForm = true
    }
    ts.forEachChild(node, one => search(one, names))
  }
  /** Names once what stands at one place, also when many rows draw it. */
  function lose(node: ts.Node, key: ReactLost["key"], value?: string) {
    const at = place(node.getStart(file), node.end)
    if (!lost.some(one => one.key === key && one.at === at.start)) lost.push({ key, ...(value && { value }), at: at.start, place: at })
  }
  /** Names once that the tags of Motion stand still. */
  function moves(tag: Tag) {
    if (movingTag(openingOf(tag).tagName) && !lost.some(({ key }) => key === "movement")) lose(tag, "movement")
  }
  /** A part that is left out whole. */
  function leave({ node, names }: Seen<Tag>, name: string, leftCode: LeftOut["code"], from = leftOut.length, button?: string): TreeNode[] {
    leftOut.splice(from, Infinity, { code: leftCode, detail: name, place: place(node.getStart(file), node.end), ...(button !== undefined && { button }) })
    search(node, names)
    // `finishParts` drops the tags around it that are then empty, as for HTML.
    return leftCode === "form" || leftCode === "hidden-part" ? [removedPart(span(node))] : []
  }

  function shapeOf(tag: Seen<Tag>, depth: number): Shape {
    const { name, part, own } = tagOf(tag)
    if (part) refuse(span(tag.node), part)
    if (own) notKept(tag.node)
    moves(tag.node)
    return { tag: name, attrs: attributesOf(propsOf(tag), false, true), range: span(tag.node),
      children: childrenOf(tag.node).flatMap(child => pieces(child, tag.names, depth)).flatMap(piece => {
        if (piece instanceof Seen) return [shapeOf(piece, depth + 1)]
        if (!("words" in piece)) return refuse(piece.range, piece.tag)
        // A drawing holds shapes only. The words of its title are not in sight.
        return /\S/.test(piece.words) && !/^(?:title|desc|metadata|style)$/.test(name) ? refuse(piece.at, name) : []
      }) }
  }
  function svg(tag: Seen<Tag>, icon: Span | undefined, depth: number, closed: boolean): TreeNode[] {
    const shape = shapeOf(tag, depth)
    if (icon) shape.range = icon
    // HTML writes this one name with a capital.
    for (const attr of shape.attrs) if (attr.name === "viewbox") attr.name = "viewBox"
    const drawn = icon ? [] : drawing<Shape>(shape, part => part, () => {})
    svgs.set(shape.range, { attrs: closed ? closedAttrs(shape.attrs, { name: "class", value: "", range: shape.range }) : shape.attrs, ...(!icon && { size: sizeOf(shape), changed: isChanged(shape), icon: pastedIcon(shape) }),
      tag: tag.node, look: drawn[0]?.kind === "element" ? lookOf(drawn[0]) : icon && valueOf(openingOf(tag.node).tagName, tag.names).node.getText(file) })
    // A drawing of which nothing can be kept stays as an empty one, as from HTML.
    return drawn.length ? drawn : [{ kind: "element", tag: "svg", attrs: [], children: [], range: shape.range, implied: false }]
  }

  const notKept = (tag: Tag, name = writtenTag(tag)): never => { throw new Refused({ code: "part", kept: name, place: place(tag.getStart(file), tag.end) }) }
  /** Set for the one tag in a part with `asChild` that does something itself, such as the button of a menu: that tag never becomes a link. */
  let inTrigger = false
  const buttons = new Set<TreeNode>()
  /** A part of the site: the plain tag that it draws, with its name and its own props in one mark. With `asChild` it is the one tag that it holds, with the classes and the marks of both. */
  function ownPart(tag: Seen<Tag>, part: SitePart, depth: number, triggers: boolean): TreeNode[] {
    const props = propsOf(tag), marked: PartProp[] = [], own: Prop[] = []
    // A part without a `data-slot` gets no style by that name: then the set holds no name, but it is not empty.
    ;["", ...part.slots].forEach(slot => slots.add(slot))
    const range = span(tag.node)
    for (const one of props) {
      const name = one.prop.name.getText(file)
      // What a part does when it changes is code. Without it, a part with a fixed value would stand still.
      if (/^on[A-Z]/.test(name) && !clickName.test(name)) notKept(tag.node)
      if (isTagAttribute(name) || (name === "type" && part.host === "button")) { own.push(one); continue }
      const { is } = attributeValue(one)
      if (is === undefined || is === null) continue
      if (!isPlain(is) || !/^[A-Za-z]\w*$/.test(name) || address.test(String(is))) return notKept(tag.node)
      count(one.prop, 0, String(is).length)
      marked.push({ name, value: is })
    }
    const asChild = marked.find(({ name }) => name === "asChild")?.value === true
    const isLink = own.some(({ prop }) => prop.name.getText(file) === "href")
    /** `drawn`: the tag at the end. A link cannot be turned off, so there `disabled` is named as not copied. */
    const markFor = (child: boolean, drawn: string): Attribute => {
      const off = /^(?:a|button)$/.test(drawn) && marked.find(({ name }) => name === "disabled")
      if (off && off.value !== false) lose(tag.node, "style", "disabled")
      return { name: partMark, value: partMarkOf(part.id, marked.filter(one => one !== off && (one.name !== "asChild" || child))), range }
    }
    if (!asChild) {
      const name = isLink ? "a" : triggers && part.host === "button" ? "div" : part.host!, mark = markFor(false, name)
      // The button or the link of the block is a link. The part has to take its address, or to stand around it.
      if (/^(?:a|button)$/.test(name) && !(part.slot || (name === "a" && part.link))) notKept(tag.node)
      return drawnAs(tag, name, own, depth).map(node => node.kind === "element" && node.range.start === range.start ? { ...node, attrs: [...node.attrs, mark] } : node)
    }
    inTrigger = triggers || part.acts
    const inner = draw(childrenOf(tag.node), tag.names, depth + 1).filter(node => node.kind !== "text" || /\S/.test(node.value)), [only] = inner
    if (!part.slot || inner.length !== 1 || only!.kind !== "element" || only!.tag === "svg") return notKept(tag.node)
    // A trigger draws a button of its own, so a plain one in it is the trigger itself.
    const held = only!.attrs.find(({ name }) => name === partMark), mark = markFor(!buttons.has(only!), only!.tag)
    const outer = attributesOf(own), looks = [...outer, ...only!.attrs].filter(({ name }) => name === "class")
    return [{ ...only!, attrs: [...outer.filter(({ name }) => name !== "class" && !only!.attrs.some(one => one.name === name)), ...only!.attrs.filter(one => one.name !== "class" && one !== held),
      ...(looks.length ? [{ ...looks[0]!, value: looks.map(({ value }) => value).join(" ") }] : []), held ? { ...mark, value: joinPartMarks([mark.value, held.value]) } : mark] }]
  }

  function element(tag: Seen<Tag>, depth: number): TreeNode[] {
    const { name, icon, part, own, gone } = tagOf(tag)
    // Nothing is made of this paste. What a missing part holds is read for the other parts that are missing.
    if (gone) return draw(childrenOf(tag.node), tag.names, depth + 1)
    const triggers = inTrigger
    inTrigger = false
    if (own) return ownPart(tag, own, depth, triggers)
    const drawn = drawnAs(tag, triggers && name === "button" ? "div" : name, propsOf(tag), depth, icon, part)
    if (triggers && name === "button") drawn.forEach(node => buttons.add(node))
    return drawn
  }
  function drawnAs(tag: Seen<Tag>, name: string, props: Prop[], depth: number, icon?: Span, part?: string): TreeNode[] {
    if (part) lose(tag.node, "picture-part", part)
    moves(tag.node)
    if (icon && childrenOf(tag.node).some(child => !ts.isJsxText(child) || child.text.trim())) unread(tag.node)
    const range = span(tag.node)
    const written = () => attributesOf(props, name === "img")
    // Whether a part is closed cannot be told from an unknown value: `attributesOf` refuses it.
    const flag = (of: string) => {
      const value = flags(props)(of)
      if (value === null) written()
      return value
    }
    const closed = closedPart(name, flag)
    if (name === "form") return lose(tag.node, "form"), leave(tag, name, "form")
    if (looseControl(name, flag)) {
      hasForm = true
      lose(tag.node, "form")
    }
    if (name === "video" || name === "audio") lose(tag.node, name)
    if (name === "iframe") lose(tag.node, pageKey(String(flags(props)("src") ?? "")))
    if (name === "svg") return svg(tag, icon, depth + 1, closed)
    if (name === "style" || blocked.has(name))
      return leave(tag, name, /^(?:script|style|link|meta)$/.test(name) ? "no-content" : "unresolved")

    const attrs = closed ? closedAttrs(written(), { name: "class", value: "", range }) : written()
    // As in the reader of HTML: a closed part without a tag of its own in a block, such as a dialog, is a div.
    const host = hosts.has(name) ? name : closed ? "div" : undefined
    const before = leftOut.length
    if (!host) leftOut.push({ code: "unresolved", detail: name, place: place(range.start, range.end) })
    const menu = Number(name === "nav" || /^(?:tablist|menu|menubar|navigation)$/.test(String(flags(props)("role"))))
    menus += menu
    const drawn = draw(childrenOf(tag.node), tag.names, depth + 1)
    const children = attrs.some(attr => attr.name === "class" && /(?:^|\s)whitespace-(?:pre|break-spaces)/.test(attr.value)) ? withBreaks(drawn) : drawn
    menus -= menu
    if (name !== "button" && props.some(({ prop }) => clickName.test(prop.name.getText(file)))) lose(tag.node, "click", shortened(children.map(wordsIn).join("")))
    if (behaviourButton(name, flag) && !visibleText(children)) return leave(tag, name, "hidden-part", before, String(flag("aria-label") ?? ""))
    if (!host) return children

    // The list takes every tag with such a class for an icon and loses what the tag holds.
    const font = attrs.find(attr => attr.name === "class")?.value.split(/\s+/).find(token => iconFont.test(token))
    const holds = (node: TreeNode) => (hasWords(node) && !font!.startsWith("material-")) || flat([node]).some(hasPlace)
    if (font && (/^(?:a|button|img)$/.test(name) || children.some(holds))) refuse(span(openingOf(tag.node)), font)
    const src = name === "img" && attrs.find(attr => attr.name === "src")
    return [{ kind: "element", tag: host, children, range, implied: false, ...(src && imageSourceSize(src.value)),
      ...(name === "button" && props.some(({ prop }) => clickName.test(prop.name.getText(file))) && { clicks: true as const }),
      attrs: attrs.filter(attr => literals.has(attr.name) || /^(?:aria|data)-/.test(attr.name) || (name === "details" && attr.name === "name")) }]
  }

  /** Declares constants. Code that runs here and touches other data of the paste may change it: `odd` refuses it. */
  function declare(list: ts.VariableDeclarationList, own: Map<string, Value>, names: Names, odd: (node: ts.Node) => void = unread) {
    const runs = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return
      const call = ts.isCallExpression(node)
      if ((call || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node) || ts.isDeleteExpression(node) || isStep(node) || isAssignment(node)) &&
        !(call && (isReact(node.expression, "useState") || joins(valueOf(node.expression, names)) || chosen(valueOf(node.expression, names), node.arguments, names) || Array.isArray(firstRows(node, names)?.is))) && touches(node)) odd(node)
      ts.forEachChild(node, runs)
    }
    const touches = (node: ts.Node): boolean => (ts.isIdentifier(node) && !isPlain(names(node.text)?.is)) || !!ts.forEachChild(node, touches)
    for (const { name, initializer } of list.declarations) {
      if (initializer) runs(initializer)
      bind(name, initializer ? named(initializer, names) : unknown(name), own, names)
    }
  }
  /** Code of the page that is not read: what it may change is no longer known. */
  function spoil(node: ts.Node, names: Names, seen = new Set<ts.Node>()) {
    // A tag draws what it gets, it does not change it.
    if (isJsx(node)) return
    const value = isRead(node) ? names(node.text) : undefined
    if (value && isComponent(value.node)) {
      const { node: { body }, names: inner = names } = value
      if (!body || seen.has(body)) return
      seen.add(body)
      spoil(body, inner, seen)
    } else if (value && (!isPlain(value.is) || isStep(node.parent) || (isAssignment(node.parent) && node.parent.left === node))) forget(value, node)
    ts.forEachChild(node, one => spoil(one, names, seen))
  }
  function forget(value: Value, node: ts.Node) {
    const { is } = value
    if (is === unreadable) return
    Object.assign(value, unknown(node))
    if (Array.isArray(is) || is instanceof Map) is.forEach((one: Value) => forget(one, node))
  }
  /** The names that a place in the page sees: those of the file and of each function around it. */
  function namesAt({ parent }: ts.Node): Names {
    if (!parent) return () => undefined
    const own = new Map<string, Value>()
    const names = scope(own, namesAt(parent))
    const given: readonly (ts.ParameterDeclaration | ts.VariableDeclaration)[] = ts.isFunctionLike(parent) ? parent.parameters
      : ts.isCatchClause(parent) && parent.variableDeclaration ? [parent.variableDeclaration]
      : (ts.isForStatement(parent) || ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer && ts.isVariableDeclarationList(parent.initializer) ? parent.initializer.declarations : []
    for (const one of given) bind(one.name, unknown(one), own, names)
    const statements = ts.isBlock(parent) || ts.isSourceFile(parent) || ts.isCaseOrDefaultClause(parent) ? parent.statements : []
    const declares = (one: ts.Node) => ts.isFunctionDeclaration(one) || ts.isClassDeclaration(one)
    for (const one of statements) if (declares(one) && one.name) own.set(one.name.text, unknown(one, names))
    for (const one of statements) {
      if (ts.isVariableStatement(one)) declare(one.declarationList, own, names, node => spoil(node, names))
      else if (!declares(one) && !ts.isReturnStatement(one) && !ts.isExportAssignment(one) && !ts.isExportDeclaration(one)) spoil(one, names)
    }
    return names
  }

  /** The JSX of the paste, or what its one exported component returns. */
  function drawnPart(): Seen | undefined {
    const top = new Map<string, Value>()
    const names: Names = name => top.get(name)
    const exported: { name: string; node: ts.Node }[] = []
    // A function can be used above the line where it stands.
    const { statements } = section.file
    const several = (node: ts.Node): never => { throw new Refused({ code: "several", place: place(node.getStart(file), node.end) }) }
    const second = repeated(section.file)
    if (second) several(second)
    for (const statement of statements) if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement))
      top.set(statement.name?.text ?? "default", unknown(statement, names))
    for (const statement of statements) {
      const marks = ts.canHaveModifiers(statement) ? ts.getModifiers(statement)?.map(mark => mark.kind) ?? [] : []
      const share = (name: string) => {
        if (marks.includes(ts.SyntaxKind.ExportKeyword)) exported.push({ name: marks.includes(ts.SyntaxKind.DefaultKeyword) ? "default" : name, node: top.get(name)!.node })
      }
      if (ts.isImportDeclaration(statement)) continue
      if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) share(statement.name?.text ?? "default")
      else if (ts.isVariableStatement(statement)) {
        declare(statement.declarationList, top, names)
        for (const { name } of statement.declarationList.declarations) if (ts.isIdentifier(name)) share(name.text)
      } else if (ts.isExportAssignment(statement)) exported.push({ name: "default", node: transparent(statement.expression) })
      else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause))
        statement.exportClause.elements.forEach(({ name, propertyName }) => exported.push({ name: name.text, node: propertyName ?? name }))
      else if (ts.isExpressionStatement(statement)) {
        const node = transparent(statement.expression)
        if (isJsx(node)) exported.push({ name: "default", node })
        else if (!ts.isStringLiteral(node)) unread(node)
      } else if (!isEmpty(statement) && !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) unread(statement)
    }

    const found = exported.map(({ name, node }) => ({ name, node: ts.isIdentifier(node) ? top.get(node.text)?.node ?? node : node }))
    const named = found.filter(({ name, node }) => /^[A-Z]/.test(name) && isComponent(node))
    const main = found.find(({ name }) => name === "default") ?? named[0]
    if (!main) return statements.length ? unread(statements.at(-1)!) : undefined
    const other = unused(main.node, section.file)
    if (other) several(other)
    const isUsed = page.file.statements.some(one => !isEmpty(one))
    if (!isComponent(main.node)) {
      const beside = besideUse(undefined, page.file)
      return !isJsx(main.node) ? unread(main.node) : beside ? several(beside) : new Seen(main.node, names)
    }
    const { name, tags, sure } = usesOf(main.name === "default" ? declaredName(main.node) : main.name, page.file, pageImports)
    const [tag] = tags
    sectionName = name || main.name
    if (isUsed) {
      const beside = besideUse(tag, page.file)
      const takesNone = !main.node.parameters.length
      // Another tag alone can be the wrong lines for this section.
      if (beside && (sure || (!tag && takesNone && !(isTag(beside) && /^[A-Z]/.test(openingOf(beside).tagName.getText(file)))))) several(beside)
      // No use that is sure: the section never gets the defaults or the values of another use.
      if (!tag || !sure) {
        const places = tags.map(one => place(one.getStart(file), one.end))
        const { start, end } = span(main.node)
        throw new Refused({ code: "uses", name: sectionName, place: places[0] ? { ...places[0] } : place(start, end), places })
      }
      return inside(main.node, names, takesNone ? new Props(new Map()) : givenBy(new Seen(tag, namesAt(tag))))
    }
    const asked = valuesAsked(main.node, node => node.getText(file))
    return asked.length ? askFor(asked) : inside(main.node, names, new Props(new Map()))
  }

  const part = drawnPart()
  const tree = { roots: part ? draw([part.node], part.names, 1) : [], warnings: [] }
  const words = plain(tree.roots.map(wordsIn).join(" "))
  // Rows that each hide words of their own: named as one hidden part, or not at all when one of them shows, the answers would be lost.
  const first = new Map(closedWords.toReversed().map(one => [one.at, one.words]))
  const rows = new Set(closedWords.filter(one => one.gone && one.words !== first.get(one.at)).map(({ at }) => at))
  const answer = closedWords.find(one => (rows.has(one.at) || shown.has(one.at)) && !words.includes(one.words))
  if (answer) refuse(span(answer.at), answer.name)
  let groups = 0
  for (const parts of opened.values()) {
    const twice = parts.find((part, i) => parts.findIndex(({ on }) => on === part.on) !== i)
    if (twice) refuse(twice.at, "aria-expanded")
    // One state opens one part at a time. So do parts with one name.
    if (parts[1]) for (const { attrs, at } of parts) attrs.push({ name: "name", value: `opens-${groups + 1}`, range: at })
    if (parts[1]) groups++
  }
  finishParts(tree, "", () => {})
  let left = rowsLimit
  const spend = (amount: number, at: Place) => {
    if ((left -= amount) < 0) refuse(at, "#rows")
  }
  // A branch that shows in another row is not left out, and one is named once.
  const hidden = leftOut.filter(one => {
    const branch = branches.get(one)
    return !branch || (!shown.has(branch) && shown.add(branch))
  })
  const svgOf = (node: TreeNode) => svgs.get(node.range)
  // A style for a part by the name in its `data-slot`, as in *:data-[slot=card]:shadow-xs, does nothing where the part of this site has another name.
  const aimed = (nodes: TreeNode[]): void => nodes.forEach(node => {
    if (node.kind !== "element") return
    for (const [, name] of node.attrs.find(({ name }) => name === "class")?.value.matchAll(/\[(?:data-)?slot=([\w-]+)\]/g) ?? [])
      if (!slots.has(name!) && !lost.some(({ value }) => value === name)) lost.push({ key: "style", value: name, at: node.range.start, place: place(node.range.start, node.range.end) })
    aimed(node.children)
  })
  if (slots.size) aimed(tree.roots)
  const result = listContents({ roots: tree.roots, leftOut: hidden, hasForm, place, svgOf, spend })
  return result.ok ? { ...result, code: writeHtml(tree.roots, svgOf), lost: lost.sort((a, b) => a.at - b.at) } : result
}
