import ts from "typescript"
import type { ContentListResult, LeftOut, Place } from "./check-types"
import { flat, hasPlace, hasWords, iconFont, listContents, type PastedSvg } from "./content-list"
import { drawing } from "./drawing"
import { blocked, decode, fold, hosts, isJsx, literals, transparent, unitless } from "./parse-tsx"
import { behaviourButton, clickName, closedAttrs, closedPart, finishParts, looseControl, removedPart, visibleText, type Flag } from "./parts"
import { imageSourceSize, type Attribute, type Span, type TreeNode } from "./tree"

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
const iconPackage = /^(?:@heroicons\/react|lucide-react)(?:\/|$)/
const nextTags = new Map([["next/link", "a"], ["next/image", "img"]])
const onSite = /^(?:[.#~]|@\/)/

type Tag = ts.JsxElement | ts.JsxSelfClosingElement
type Plain = string | number | boolean | null | undefined
/** The sign of a value that cannot be read, so that it is never taken for one that is absent. */
const unreadable = Symbol("unreadable")
/** The names that a place of the paste sees: data, rows and state. */
type Names = (name: string) => Value | undefined
/** A tag to draw, or JSX of the data, with the names that it sees. */
class Seen<T extends ts.Node = ts.Node> { constructor(readonly node: T, readonly names: Names) {} }
/** The `props` of an svg component in the data: the attributes of the tag that calls it. */
class Props { constructor(readonly caller: Seen<Tag>) {} }
/** `node`: where it stands in the paste. `names`: what a function there sees. */
type Value = { node: ts.Node; is: Plain | typeof unreadable | Value[] | Map<string, Value> | Seen | Props; names?: Names }
/** Words as React draws them. `at`: where they stand in the paste, also when that is in the data. `here`: where the JSX draws them. */
type Words = { words: string; at: Span; here: Span }
type Prop = { prop: ts.JsxAttribute; names: Names }
type Shape = { tag: string; attrs: Attribute[]; children: Shape[]; range: Span }
type Choice = ts.ConditionalExpression | ts.BinaryExpression
type Component = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction

class Refused extends Error {
  constructor(readonly refused: Extract<ContentListResult, { ok: false }>["refused"]) { super(refused.code) }
}

const openingOf = (tag: Tag) => ts.isJsxElement(tag) ? tag.openingElement : tag
const childrenOf = (tag: Tag): readonly ts.Node[] => ts.isJsxElement(tag) ? tag.children : []
const isComponent = (node?: ts.Node): node is Component =>
  !!node && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))
const isPlain = (is: Value["is"]): is is Plain => is === null || !/^(?:object|symbol)$/.test(typeof is)
const isTag = (node: ts.Node): node is Tag => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
const isBinary = (node: ts.Node, kind: ts.SyntaxKind): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === kind
const isChoice = (node: ts.Node): node is Choice => ts.isConditionalExpression(node) || isBinary(node, ts.SyntaxKind.AmpersandAmpersandToken)
const scope = (own: Map<string, Value>, outer: Names): Names => name => own.get(name) ?? outer(name)
const unknown = (node: ts.Node, names?: Names): Value => ({ node, is: unreadable, names })
/** The first of the values that is no plain one, as a value that cannot be read. */
const oddOne = (values: Value[]) => {
  const odd = values.find(({ is }) => !isPlain(is))
  return odd && unknown(odd.node)
}
const shapesIn = ({ children }: Shape): number =>
  children.reduce((sum, child) => sum + (/^(?:title|desc|metadata)$/.test(child.tag) ? 0 : shapesIn(child)), 1)

/**
 * What a visitor sees at the start of a pasted React section, as `readContentList`
 * gives it for HTML. The paste is parsed and never run. A form that cannot be read is
 * refused with its name and line, so the list never has a hole. It reads the constant data of
 * the paste, `.map` over it, conditions on it, and the first value of `useState`.
 */
export function readReactContentList(code: string): ContentListResult {
  try {
    return read(code)
  } catch (error) {
    if (error instanceof Refused) return { ok: false, refused: error.refused }
    // TypeScript's parser calls itself for each tag in a tag, before a limit can be checked.
    if (error instanceof RangeError) return { ok: false, refused: { code: "unread", name: "#depth", place: { line: 1, start: 0, end: code.length } } }
    throw error
  }
}

function read(code: string): ContentListResult {
  const file = ts.createSourceFile("paste.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const place = (start: number, end: number): Place => ({ line: file.getLineAndCharacterOfPosition(start).line + 1, start, end })
  // TypeScript repairs a broken tree. `parseDiagnostics` is not in its public type.
  const [broken] = (file as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics
  if (broken) throw new Refused({ code: "syntax", place: place(broken.start, broken.start + broken.length) })

  const imports = new Map<string, { source: string; name: string }>()
  const svgs = new Map<Span, PastedSvg>()
  const leftOut: LeftOut[] = []
  /** The branches that a condition does not choose, and those that show, maybe in another row. */
  const branches = new Map<LeftOut, ts.Node>()
  const shown = new Set<ts.Node>()
  let hasForm = false
  let [tagsLeft, lettersLeft] = [tagsLimit, lettersLimit]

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
    const from = imports.get(base!)
    return from?.source === "react" && (name ?? from.name) === wanted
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

  /** The value of an expression. One that cannot be read keeps the place where it comes from. */
  function valueOf(expression: ts.Node, names: Names): Value {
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
    if (ts.isPropertyAccessExpression(node)) return property(valueOf(node.expression, names), node.name.text, node)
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
      const { value, branch } = choose(node, names, false)
      return value ?? valueOf(branch!, names)
    }
    if (isBinary(node, ts.SyntaxKind.EqualsEqualsEqualsToken)) {
      const sides = [valueOf(node.left, names), valueOf(node.right, names)]
      return oddOne(sides) ?? give(sides[0]!.is === sides[1]!.is)
    }
    if (ts.isCallExpression(node)) {
      if (isReact(node.expression, "useState") && node.arguments[0]) return give([valueOf(node.arguments[0], names), unknown(node)])
      if (joins(valueOf(node.expression, names))) return join(node.arguments.map(one => valueOf(one, names)), all => all.filter(Boolean).join(" "))
    }
    return unknown(node, names)
  }
  /** A field that known data does not have is `undefined`, one of every object is not data. */
  function property(base: Value, name: string, node: ts.Node): Value {
    if (!(base.is instanceof Map)) return base.is === unreadable ? base : unknown(node)
    return base.is.get(name) ?? { node, is: name in {} ? unreadable : undefined }
  }
  /** The branch that shows, or the value when there is none. The other one is named when it holds content. */
  function choose(node: Choice, names: Names, drawn: boolean): { value?: Value; branch?: ts.Expression } {
    const both = ts.isConditionalExpression(node)
    const value = valueOf(both ? node.condition : node.left, names)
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
    }
    return branch ? { branch } : { value }
  }
  /** Gives the names of a declaration, a row or a state their values. */
  function bind(name: ts.BindingName, value: Value, own: Map<string, Value>) {
    if (ts.isIdentifier(name)) return void own.set(name.text, value)
    name.elements.forEach((one, i) => {
      if (ts.isOmittedExpression(one)) return
      const key = one.propertyName ?? one.name
      const found = one.initializer || one.dotDotDotToken ? undefined : ts.isObjectBindingPattern(name) ? ts.isIdentifier(key) ? property(value, key.text, one) : undefined
        : Array.isArray(value.is) ? value.is[i] : undefined
      bind(one.name, found ?? unknown(value.is === unreadable ? value.node : one), own)
    })
  }

  function attributeValue({ prop, names }: Prop): Value {
    const node = prop.initializer
    if (!node) return { node: prop, is: true }
    if (ts.isStringLiteral(node)) return { node, is: text(node.text, node.getStart(file) + 1) }
    return ts.isJsxExpression(node) && node.expression ? valueOf(node.expression, names) : unknown(prop)
  }
  /** The attributes of a tag. An svg component of the data hands on those of its caller; every other spread is refused. */
  function propsOf({ node, names }: Seen<Tag>): Prop[] {
    return openingOf(node).attributes.properties.flatMap(prop => {
      if (ts.isJsxAttribute(prop)) return [{ prop, names }]
      const { is } = valueOf(prop.expression, names)
      return is instanceof Props ? propsOf(is.caller) : unread(prop)
    })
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

  /** The attributes as React writes them on the tag. */
  function attributesOf(props: Prop[]): Attribute[] {
    const found = new Map<string, Attribute>()
    for (const one of props) {
      const written = one.prop.name.getText(file)
      if (/^(?:on[A-Z].*|key|ref)$/.test(written)) continue
      if (/^(?:children|dangerouslySetInnerHTML|legacyBehavior|asChild)$/.test(written)) refuse(span(one.prop), written)
      const name = { className: "class", htmlFor: "for" }[written] ?? written.toLowerCase()
      const read = attributeValue(one)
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

  /** The tag that React draws. `icon`: the place of an icon of a package. `own`: the svg that a component of the data returns. */
  function tagOf({ node: tag, names }: Seen<Tag>): { name: string; icon?: Span; own?: Seen<Tag> } {
    const { tagName } = openingOf(tag)
    const written = tagName.getText(file)
    if (written === "table") throw new Refused({ code: "table", place: place(tag.getStart(file), tag.end) })
    if (/^[a-z][^.]*$/.test(written)) return { name: written }
    const { node, names: outer = names } = valueOf(tagName, names)
    const from = ts.isIdentifier(node) ? imports.get(node.text) : undefined
    if (from && from.name !== "*" && iconPackage.test(from.source)) return { name: "svg", icon: span(node === tagName ? tag : node) }
    const next = from?.name === "default" && nextTags.get(from.source)
    if (next) return { name: next }
    const [props, more] = isComponent(node) && ts.isPropertyAssignment(node.parent) ? node.parameters : []
    const svg = props && !more && returned(node as Component)
    if (svg && isTag(svg) && openingOf(svg).tagName.getText(file) === "svg") {
      const own = new Map<string, Value>()
      if (ts.isIdentifier(props.name)) own.set(props.name.text, { node: props, is: new Props(new Seen(tag, names)) })
      return { name: "svg", own: new Seen(svg, scope(own, outer)) }
    }
    return refuse(span(tag), from && !onSite.test(from.source) ? from.source : written)
  }

  /** What a child draws: tags and words. Everything that is no tag, no words and no value is refused here. */
  function pieces(child: ts.Node, names: Names, depth: number): (Seen<Tag> | Words)[] {
    // The words in the deepest tag stand one level below it.
    if (depth > depthLimit + 1) refuse(span(child), "#depth")
    if (ts.isJsxText(child)) {
      const raw = code.slice(child.pos, child.end)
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
    if (ts.isJsxFragment(node)) return node.children.flatMap(one => pieces(one, names, depth + 1))
    if (isTag(node)) {
      if (isReact(openingOf(node).tagName, "Fragment")) return childrenOf(node).flatMap(one => pieces(one, names, depth + 1))
      count(node, 1)
      return [new Seen(node, names)]
    }
    if (isChoice(node)) {
      const { value, branch } = choose(node, names, true)
      return value ? piecesOf(value, depth) : pieces(branch!, names, depth)
    }
    const callee = ts.isCallExpression(node) && transparent(node.expression)
    if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== "map") return piecesOf(valueOf(node, names), depth)

    // Each row of a list is drawn with names of its own, and sees those around it.
    const rows = valueOf(callee.expression, names)
    if (rows.is === unreadable) return unread(rows.node)
    const [callback, more] = (node as ts.CallExpression).arguments.map(one => transparent(one))
    const body = isComponent(callback) && !more ? returned(callback) : undefined
    if (!Array.isArray(rows.is) || !body) return unread(node)
    const [row, index, third] = (callback as Component).parameters
    if (third || [row, index].some(one => one?.initializer || one?.dotDotDotToken)) return unread(node)
    return rows.is.flatMap((one, i) => {
      count(node, 1)
      const own = new Map<string, Value>()
      if (row) bind(row.name, one, own)
      if (index) bind(index.name, { node: index, is: i }, own)
      return pieces(body, scope(own, names), depth)
    })
  }
  /** What a value draws as a child. */
  function piecesOf({ node, is }: Value, depth: number): (Seen<Tag> | Words)[] {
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

  function draw(nodes: readonly ts.Node[], names: Names, depth: number): TreeNode[] {
    const joined: (Seen<Tag> | Words)[] = []
    for (const piece of nodes.flatMap(node => pieces(node, names, depth))) {
      const before = joined.at(-1)
      if ("words" in piece && before && "words" in before) {
        // Words of the data between other words stand where the JSX draws them.
        const both = { start: before.here.start, end: piece.here.end }
        const [at, here] = !/\S/.test(before.words) ? [piece.at, piece.here] : !/\S/.test(piece.words) ? [before.at, before.here] : [both, both]
        joined[joined.length - 1] = { words: before.words + piece.words, at, here }
      } else joined.push(piece)
    }
    const drawn = joined.map(piece => "words" in piece ? piece : element(piece, depth))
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
      const inner = openingOf(node).tagName.getText(file)
      if (inner === "table") tagOf(new Seen(node, names))
      if (inner === "form" || looseControl(inner, flags(openingOf(node).attributes.properties.filter(ts.isJsxAttribute).map(prop => ({ prop, names }))))) hasForm = true
    }
    ts.forEachChild(node, one => search(one, names))
  }
  /** A part that is left out whole. */
  function leave({ node, names }: Seen<Tag>, name: string, leftCode: LeftOut["code"], from = leftOut.length): TreeNode[] {
    leftOut.splice(from, Infinity, { code: leftCode, detail: name, place: place(node.getStart(file), node.end) })
    search(node, names)
    // `finishParts` drops the tags around it that are then empty, as for HTML.
    return leftCode === "form" || leftCode === "hidden-part" ? [removedPart(span(node))] : []
  }

  function shapeOf(tag: Seen<Tag>, depth: number): Shape {
    const { name } = tagOf(tag)
    return { tag: name, attrs: attributesOf(propsOf(tag)), range: span(tag.node),
      children: childrenOf(tag.node).flatMap(child => pieces(child, tag.names, depth)).flatMap(piece => {
        if (!("words" in piece)) return [shapeOf(piece, depth + 1)]
        // A drawing holds shapes only. The words of its title are not in sight.
        return /\S/.test(piece.words) && !/^(?:title|desc|metadata|style)$/.test(name) ? refuse(piece.at, name) : []
      }) }
  }
  function svg(tag: Seen<Tag>, icon: Span | undefined, depth: number, closed: boolean): TreeNode[] {
    const shape = shapeOf(tag, depth)
    if (icon) shape.range = icon
    svgs.set(shape.range, { attrs: closed ? closedAttrs(shape.attrs, { name: "class", value: "", range: shape.range }) : shape.attrs, ...(!icon && { size: shapesIn(shape) }) })
    const drawn = icon ? [] : drawing<Shape>(shape, part => part, () => {})
    // A drawing of which nothing can be kept stays as an empty one, as from HTML.
    return drawn.length ? drawn : [{ kind: "element", tag: "svg", attrs: [], children: [], range: shape.range, implied: false }]
  }

  function element(tag: Seen<Tag>, depth: number): TreeNode[] {
    const { name, icon, own } = tagOf(tag)
    if ((icon || own) && childrenOf(tag.node).some(child => !ts.isJsxText(child) || child.text.trim())) unread(tag.node)
    if (own) return element(own, depth)
    const range = span(tag.node)
    const props = propsOf(tag)
    // Whether a part is closed cannot be told from an unknown value: `attributesOf` refuses it.
    const flag = (of: string) => {
      const value = flags(props)(of)
      if (value === null) attributesOf(props)
      return value
    }
    const closed = closedPart(name, flag)
    if (name === "form") return leave(tag, name, "form")
    if (looseControl(name, flag)) hasForm = true
    if (name === "svg") return svg(tag, icon, depth + 1, closed)
    if (name === "style" || blocked.has(name))
      return leave(tag, name, /^(?:script|style|link|meta)$/.test(name) ? "no-content" : "unresolved")

    const attrs = closed ? closedAttrs(attributesOf(props), { name: "class", value: "", range }) : attributesOf(props)
    // As in the reader of HTML: a closed part without a tag of its own in a block, such as a dialog, is a div.
    const host = hosts.has(name) ? name : closed ? "div" : undefined
    const before = leftOut.length
    if (!host) leftOut.push({ code: "unresolved", detail: name, place: place(range.start, range.end) })
    const children = draw(childrenOf(tag.node), tag.names, depth + 1)
    if (behaviourButton(name, flag) && !visibleText(children)) return leave(tag, name, "hidden-part", before)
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

  /** Declares constants. Code that runs here and touches other data of the paste may change it: it is refused. */
  function declare(list: ts.VariableDeclarationList, own: Map<string, Value>, names: Names) {
    const runs = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return
      const call = ts.isCallExpression(node)
      if ((call || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node) || ts.isDeleteExpression(node) || ts.isPostfixUnaryExpression(node) ||
        (ts.isPrefixUnaryExpression(node) && /^(?:\+\+|--)/.test(node.getText(file))) || (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment)) &&
        !(call && (isReact(node.expression, "useState") || joins(valueOf(node.expression, names)))) && touches(node)) unread(node)
      ts.forEachChild(node, runs)
    }
    const touches = (node: ts.Node): boolean => (ts.isIdentifier(node) && !isPlain(names(node.text)?.is)) || !!ts.forEachChild(node, touches)
    for (const { name, initializer } of list.declarations) {
      if (initializer) runs(initializer)
      bind(name, initializer ? valueOf(initializer, names) : unknown(name), own)
    }
  }

  /** The JSX of the paste, or what its one exported component returns. */
  function drawnPart(): Seen | undefined {
    const top = new Map<string, Value>()
    const names: Names = name => top.get(name)
    const exported: { name: string; node: ts.Node }[] = []
    // A function can be used above the line where it stands.
    for (const statement of file.statements) if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement))
      top.set(statement.name?.text ?? "default", unknown(statement, names))
    for (const statement of file.statements) {
      const marks = ts.canHaveModifiers(statement) ? ts.getModifiers(statement)?.map(mark => mark.kind) ?? [] : []
      const share = (name: string) => {
        if (marks.includes(ts.SyntaxKind.ExportKeyword)) exported.push({ name: marks.includes(ts.SyntaxKind.DefaultKeyword) ? "default" : name, node: top.get(name)!.node })
      }
      if (ts.isImportDeclaration(statement)) {
        const { importClause: clause, moduleSpecifier } = statement
        const source = (moduleSpecifier as ts.StringLiteral).text
        if (clause?.name) imports.set(clause.name.text, { source, name: "default" })
        const names = clause?.namedBindings
        if (names && ts.isNamespaceImport(names)) imports.set(names.name.text, { source, name: "*" })
        else names?.elements.forEach(({ name, propertyName }) => imports.set(name.text, { source, name: (propertyName ?? name).text }))
      } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) share(statement.name?.text ?? "default")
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
      // TypeScript reads a comment in braces above the section as an empty block.
      } else if (!(ts.isBlock(statement) && !statement.statements.length) && !ts.isEmptyStatement(statement) &&
        !ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) unread(statement)
    }

    const found = exported.map(({ name, node }) => ({ name, node: ts.isIdentifier(node) ? top.get(node.text)?.node ?? node : node }))
    const named = found.filter(({ name, node }) => /^[A-Z]/.test(name) && isComponent(node))
    const main = found.find(({ name }) => name === "default") ?? named[0]
    if (!main) return file.statements.length ? unread(file.statements.at(-1)!) : undefined
    if (main.name !== "default" && named[1]) refuse(span(named[1].node), named[1].name)
    if (!isComponent(main.node)) return isJsx(main.node) ? new Seen(main.node, names) : unread(main.node)
    const { parameters: [parameter], body, asteriskToken } = main.node
    if (parameter) return unread(parameter)
    if (!body || asteriskToken) return unread(main.node)
    if (!ts.isBlock(body)) return new Seen(body, names)
    const own = new Map<string, Value>()
    const inside = scope(own, names)
    for (const statement of body.statements) {
      if (ts.isVariableStatement(statement)) declare(statement.declarationList, own, inside)
      else if (!ts.isReturnStatement(statement) || statement !== body.statements.at(-1)) return unread(statement)
      else return statement.expression && new Seen(statement.expression, inside)
    }
  }

  const part = drawnPart()
  const tree = { roots: part ? draw([part.node], part.names, 1) : [], stylesheets: [], warnings: [] }
  finishParts(tree, "", () => {})
  let left = rowsLimit
  const spend = (amount: number, at: Place) => {
    if ((left -= amount) < 0) refuse(at, "#rows")
  }
  // A branch that shows in another row is not left out, and one is named once.
  const lost = leftOut.filter(one => {
    const branch = branches.get(one)
    return !branch || (!shown.has(branch) && shown.add(branch))
  })
  return listContents({ roots: tree.roots, leftOut: lost, hasForm, place, svgOf: node => svgs.get(node.range), spend })
}
