import ts from "typescript"
import { optionText } from "../../../convex/lib/blocks/formInputs"
import type { RichTextContractConfig } from "../../../convex/lib/richtext/contracts"
import type { AllowedCodeResult } from "./code/check-types"
import { drawingAttribute, shapes } from "./code/drawing"
import { holdsPaintContainment, ownName } from "./code/paint-containment"
import { isPartMark, partMark } from "./code/part-mark"
import { containers, hidesWords, linkWrappers, wrapperAttribute } from "./code/tree"
import { isPlainArbitraryClass } from "./renderer-source-lint"

/**
 * The finite grammar of the renderer body of a block that AI writes, and nothing
 * else. This fail-closed syntax check runs before the body is compiled for a
 * preview and before it is saved. Field coverage and label pairing stay in the
 * binding rule, which also applies it to the code of a block with an icon.
 */

/** A link with an icon whose label a screen reader cannot say. Around the label stand only elements with
 * classes, and the one that hides it from the eye has exactly `sr-only`, as each real section writes it. */
export function losesLinkName(link: ts.JsxElement): boolean {
  let icon = false
  const labels: ts.Node[] = []
  const collect = (node: ts.Node) => {
    const tag = ts.isJsxElement(node) ? tagName(node.openingElement) : ts.isJsxSelfClosingElement(node) ? tagName(node) : undefined
    icon ||= tag === "KitIcon" || tag === "svg"
    if (tag === "Text") labels.push(node)
    ts.forEachChild(node, collect)
  }
  link.children.forEach(collect)
  return icon && labels.some(label => {
    const around: (string | undefined)[] = []
    for (let host = label.parent; host !== link && ts.isJsxElement(host); host = host.parent) {
      const props = jsxProps(host.openingElement)
      around.push(props && [...props.keys()].every(name => name === "className") ? literal(props.get("className")) ?? "" : undefined)
    }
    const hidden = around.includes("sr-only")
    return around.some(classes => classes === undefined || (classes !== "sr-only" &&
      (hidesWords(classes.split(/\s+/)) || (hidden && removes.test(classes)))))
  })
}
const removes = /(?:^|[\s:])!?(?:hidden|invisible|collapse|\[(?:display:none|visibility:(?:hidden|collapse))\])!?(?=\s|$)/
export const losesNameMessage = 'the label of a link with an icon must stay readable for a screen reader: only className on each element around it, and exactly className="sr-only" on the one that hides it'

/** The existing refusal for a paste that cannot become a block (code.cannotAdapt). */
export const fromCodeCannotAdapt = "This section could not be adapted. Paste a static section with text or images."

export type FromCodeFields = Readonly<Record<string, FromCodeField>>
type FromCodeField = {
  readonly kind: string
  readonly config?: object
  readonly item?: { readonly kind: string; readonly fields?: FromCodeFields }
}

/** The scaffold's row key at the first list depth, exactly as the code of a block writes it. */
export const fromCodeRowKey =
  `typeof item0 === "object" && item0 !== null && "itemId" in item0 ? String((item0 as { itemId: string }).itemId) : index0`

/** Inside one generated list row: the names of the lists around it, the outermost first, and its declared row fields. */
type Row = { lists: string[]; fields: FromCodeFields; outer?: Row }
type Refusal = AllowedCodeResult["refused"][number]

const textHosts = new Set(["span", "p", "div"])
const kinds: Readonly<Record<string, string>> = { Text: "text", RichText: "richText", KitImage: "image", KitIcon: "icon" }
const iconPlaces = new Set(["left", "right", "tile", "pasted"])
const aiAttribute = /^(?:id|role|(?:aria|data)-[\w-]+)$/
const address = /\/\/|^\s*(?:javascript|data):/i
/** A part of the site stands on any plain tag, also on a link and around one. */
const marksPart = (name: string, value: string | undefined) => name === partMark && value !== undefined && isPartMark(value)
const complexDrawing = new Set(["defs", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "use"])
const listTags = new Set(["ul", "ol", "li"])
const linkKeys = ["target", "rel", "download"]
const imageSizes = ["width", "height", "placeholderSize"]
const dimension = /^[1-9]\d*$/
const dimensions = /^[1-9]\d*x[1-9]\d*$/

type Value = ts.StringLiteral | ts.JsxExpression

/** Whitespace only, as JSX text or a string child. Visible text becomes a field. */
export function isWhitespaceChild(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() === ""
  return ts.isJsxExpression(child) && !child.dotDotDotToken && child.expression !== undefined &&
    ts.isStringLiteral(child.expression) && child.expression.text.trim() === ""
}

/** `blockLinkAttrs(primary.linkN, ctx)` exactly, or `blockLinkAttrs(item0.linkN, ctx)`
 * with the row receiver of a list row. Returns the link field name. */
export function linkAttrsCall(node: ts.Expression, receiver = "primary"): string | undefined {
  if (!ts.isCallExpression(node) || node.questionDotToken || node.typeArguments ||
      !ts.isIdentifier(node.expression) || node.expression.text !== "blockLinkAttrs" ||
      node.arguments.length !== 2) return
  const [field, ctx] = node.arguments
  if (!ts.isIdentifier(ctx) || ctx.text !== "ctx" || !ts.isPropertyAccessExpression(field) ||
      field.questionDotToken || !ts.isIdentifier(field.expression) || field.expression.text !== receiver ||
      !ts.isIdentifier(field.name) || !/^link[1-9]\d*$/.test(field.name.text)) return
  return field.name.text
}

/** `blockLinkAttrs(<receiver>.linkN, ctx)?.key`. Returns the link field name. */
export function linkRead(node: ts.Expression | undefined, key: string, receiver = "primary"): string | undefined {
  if (!node || !ts.isPropertyAccessExpression(node) || !node.questionDotToken ||
      !ts.isIdentifier(node.name) || node.name.text !== key) return
  return linkAttrsCall(node.expression, receiver)
}

/** `read ?? (ctx.previewLinklessButtons ? "#" : void 0)`. Returns `read`. */
export function linklessFallback(node: ts.Expression | undefined): ts.Expression | undefined {
  if (!node || !ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken ||
      !ts.isParenthesizedExpression(node.right)) return
  const choice = node.right.expression
  if (!ts.isConditionalExpression(choice) || !ts.isPropertyAccessExpression(choice.condition) ||
      choice.condition.questionDotToken || !ts.isIdentifier(choice.condition.expression) ||
      choice.condition.expression.text !== "ctx" || !ts.isIdentifier(choice.condition.name) ||
      choice.condition.name.text !== "previewLinklessButtons" ||
      !ts.isStringLiteral(choice.whenTrue) || choice.whenTrue.text !== "#" ||
      !ts.isVoidExpression(choice.whenFalse) || !ts.isNumericLiteral(choice.whenFalse.expression) ||
      choice.whenFalse.expression.text !== "0") return
  return node.left
}

/** Named props with a string or expression value. No spread, shorthand or repeat. */
export function jsxProps(opening: ts.JsxOpeningLikeElement): Map<string, Value> | undefined {
  if (opening.typeArguments) return
  const props = new Map<string, Value>()
  for (const prop of opening.attributes.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name) || props.has(prop.name.text)) return
    const value = prop.initializer
    if (!value || !(ts.isStringLiteral(value) ||
        (ts.isJsxExpression(value) && !value.dotDotDotToken && value.expression))) return
    props.set(prop.name.text, value)
  }
  return props
}

const tagName = (opening: ts.JsxOpeningLikeElement) =>
  ts.isIdentifier(opening.tagName) ? opening.tagName.text : undefined
const literal = (value: Value | undefined) => value && ts.isStringLiteral(value) ? value.text : undefined
const expression = (value: Value | undefined) => value && ts.isJsxExpression(value) ? value.expression : undefined
const named = (value: Value | undefined, name: string) => {
  const read = expression(value)
  return !!read && ts.isIdentifier(read) && read.text === name
}

/** What the `open` or the `name` of a native part (`details`) says in the code of a block, in its only forms: `{true}`;
 * `{index0 === 0}`, open in the first item of its list; {`fc-g1-${block.id}`}, one group in each copy of the block. */
export function partForm(name: string, value: ts.Expression | undefined): { index?: ts.Identifier; group?: string; block?: ts.Identifier } | undefined {
  if (name === "open") {
    if (value?.kind === ts.SyntaxKind.TrueKeyword) return {}
    return value && ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      ts.isIdentifier(value.left) && /^index\d+$/.test(value.left.text) && ts.isNumericLiteral(value.right) && value.right.getText() === "0"
      ? { index: value.left } : undefined
  }
  if (name !== "name" || !value || !ts.isTemplateExpression(value) || value.templateSpans.length !== 1 || !/^fc-g[1-9]\d*-$/.test(value.head.rawText ?? "")) return
  const { expression: id, literal } = value.templateSpans[0]!
  return literal.rawText === "" && ts.isPropertyAccessExpression(id) && !id.questionDotToken && ts.isIdentifier(id.expression) &&
    id.expression.text === "block" && id.name.text === "id" ? { group: value.head.text, block: id.expression } : undefined
}

/** The input that an identifier names, in its only form: {`${block.id}-email`}, and {`${block.id}-email-help`} for its help. */
export function inputIdForm(value: ts.Expression | undefined, help = false): string | undefined {
  if (!value || !ts.isTemplateExpression(value) || value.head.text !== "" || value.templateSpans.length !== 1) return
  const { expression: id, literal } = value.templateSpans[0]!
  if (!ts.isPropertyAccessExpression(id) || id.questionDotToken || !ts.isIdentifier(id.expression) || id.expression.text !== "block" || id.name.text !== "id") return
  return (help ? /^-([A-Za-z0-9]+)-help$/ : /^-([A-Za-z0-9]+)(?:-option-\w+)?$/).exec(literal.rawText ?? "")?.[1]
}

const bracketVariant = /^((?:[^:[\]]+:)*)(@?[\w-]*)\[([\w&>*.:=()-]+)\](?:\/[\w-]+)?:(.+)$/

/** The classes a block of an AI may carry: plain ones, a name in round brackets, and both behind one variant in square brackets. */
export function aiClassAllowed(token: string): boolean {
  const [, before = "", prefix, selector = "", rest = token] = bracketVariant.exec(token) ?? []
  // A variant that is only a bracket could reach outside its own element.
  if (prefix === "" && !selector.startsWith("&")) return false
  return isPlainArbitraryClass(before + rest.replace(/-\(--[\w-]+\)(?=(?:\/[\w.%-]+)?!?$)/, "-name"))
}

/** What a block that AI writes may not hold. `doubleButton`: the code may be older or written by hand, and keeps a link
 * that is a button while it has no address, as earlier releases wrote it. */
export function aiRendererResult(body: string, fields: FromCodeFields, doubleButton = false): AllowedCodeResult {
  const refused: Refusal[] = []
  const whole = (what: string, code: Refusal["code"]): AllowedCodeResult =>
    ({ refused: [{ code, what, offset: 0 }] })
  const file = ts.createSourceFile("from-code.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length)
    return whole("the body could not be parsed", "syntax")
  const [statement] = file.statements
  if (file.statements.length !== 1 || !ts.isExpressionStatement(statement) ||
      statement.expression.getStart(file) !== 0 || statement.expression.end !== body.length)
    return whole("the body is not exactly one expression", "syntax")

  // AI repairs all failures at once, so each child is judged.
  let failures: Refusal[] = []
  function refuse(node: ts.Node, what: string, code: Refusal["code"] = "form") {
    failures.push({ code, what, offset: node.getStart(file) })
    return false
  }
  const each = <Child>(children: readonly Child[], judge: (child: Child) => boolean) =>
    children.map(judge).every(Boolean)
  const receiverOf = (row?: Row) => row ? `item${row.lists.length - 1}` : "primary"
  const holdsLink = (node: ts.Node): boolean =>
    (ts.isJsxOpeningElement(node) && tagName(node) === "a") || !!ts.forEachChild(node, holdsLink)
  const inParagraph = (node: ts.Node): boolean => (ts.isJsxElement(node) && tagName(node.openingElement) === "p") || (!!node.parent && inParagraph(node.parent))
  const declared = (name: string, kind: string, from = fields) => Object.hasOwn(from, name) && from[name]!.kind === kind

  // Only the named props, each a string literal.
  function literals(opening: ts.JsxOpeningLikeElement, allowed: (name: string, value: string) => boolean) {
    const props = jsxProps(opening)
    if (!props) return refuse(opening, "unsupported props")
    for (const [name, value] of props) {
      const text = literal(value)
      if (text === undefined || !allowed(name, text) || (!/^(?:className|xmlns)$/.test(name) && address.test(text)))
        return refuse(value, `unsupported prop ${name}`)
    }
    return true
  }

  // Away from links, a block of an AI keeps its own names and roles, as plain strings.
  function strings(host: ts.JsxElement | ts.JsxSelfClosingElement, allowed: (name: string, value: string) => boolean) {
    return literals(ts.isJsxElement(host) ? host.openingElement : host, (name, value) =>
      allowed(name, value) || (name === partMark ? marksPart(name, value) : aiAttribute.test(name) && !holdsLink(host)))
  }

  // In a row, only `primary.<list>[${index0}].<child>` with the row's own indexes and a
  // declared child of the host's kind. Outside a row, only a literal `primary.<field>`.
  function rowChild(value: Value | undefined, row: Row) {
    const path = expression(value)
    if (!path || !ts.isTemplateExpression(path) || path.templateSpans.length !== row.lists.length ||
        path.head.text !== `primary.${row.lists[0]}[` || path.head.rawText !== path.head.text) return
    const last = path.templateSpans.at(-1)!.literal
    const child = /^\]\.([A-Za-z_$][\w$]*)$/.exec(last.text)
    if (!child || !path.templateSpans.every((span, depth) => ts.isIdentifier(span.expression) &&
        span.expression.text === `index${depth}` && span.literal.rawText === span.literal.text &&
        (span.literal === last || span.literal.text === `].${row.lists[depth + 1]}[`))) return
    return child[1]
  }

  function kit(node: ts.JsxSelfClosingElement, tag: string, row?: Row, inLink = false) {
    const props = jsxProps(node)
    if (!props) return refuse(node, "unsupported props")
    const allowed = new Set(["fields", "fieldPath", "ctx", "className",
      ...(tag === "Text" || tag === "RichText" ? ["as"] : []), ...(tag === "Text" && !row ? ["id"] : []), ...(tag === "KitIcon" ? ["place", "placeholderClassName", "ratio"] : []),
      ...(tag === "KitImage" ? [...imageSizes, "placeholderNaturalSize", "frame", "sizes"] : [])])
    for (const [name, value] of props) {
      if (tag === "Text" && name === "id" && allowed.has(name)) {
        // The help of an input, which its input names.
        const input = inputIdForm(expression(value), true)
        if (!input || literal(props.get("fieldPath")) !== `primary.${input}Help`) return refuse(value, "unsupported prop id")
      } else if (!allowed.has(name) || (name !== "fields" && name !== "ctx" && !(row && name === "fieldPath") &&
        literal(value) === undefined))
        return refuse(value, `unsupported prop ${name}`)
    }
    const kind = kinds[tag]!
    const path = /^primary\.([A-Za-z_$][\w$]*)$/.exec(literal(props.get("fieldPath")) ?? "")
    // An icon may also stand outside the list that draws it: in a row around it, or beside the list.
    // The icon of a link stands in the row of the link.
    const bound = (at?: Row): boolean =>
      declared((at ? rowChild(props.get("fieldPath"), at) : path?.[1]) ?? "", kind, at?.fields) ||
      (tag === "KitIcon" && !inLink && !!at && bound(at.outer))
    if (!named(props.get("fields"), "fields") || !named(props.get("ctx"), "ctx") || !bound(row))
      return refuse(node, `unbound ${tag}`)
    if (tag === "Text" && !textHosts.has(literal(props.get("as")) ?? ""))
      return refuse(node, "unsupported Text host")
    if (tag === "RichText" && props.has("as") && !textHosts.has(literal(props.get("as"))!))
      return refuse(node, "unsupported RichText host")
    const name = row ? rowChild(props.get("fieldPath"), row) : path?.[1]
    const { contract, profile = contract } = ((row?.fields ?? fields)[name ?? ""]?.config ?? {}) as RichTextContractConfig
    if (tag === "RichText" && /^(?:basic|full)$/.test(profile ?? "") && (literal(props.get("as")) === "p" || inParagraph(node.parent)))
      return refuse(node, `a ${profile} text in a <p>: it is drawn as a <div>, and the browser ends the <p> before it`)
    if (tag === "KitIcon" && !iconPlaces.has(literal(props.get("place")) ?? ""))
      return refuse(node, "unsupported icon place")
    // What the product writes in a list whose drawings have different ratios (`withButtonBoxes`).
    if (tag === "KitIcon" && props.has("ratio") && !(row && literal(props.get("ratio")) === "own"))
      return refuse(node, "unsupported icon ratio")
    if (tag === "KitImage") {
      const sizes = imageSizes.filter(name => props.has(name))
      const natural = literal(props.get("placeholderNaturalSize"))
      if (sizes.length > 1 || sizes.some(name => !(name === "placeholderSize" ? dimensions : dimension)
        .test(literal(props.get(name))!)) || (natural !== undefined && !dimensions.test(natural)))
        return refuse(node, "unsupported image size")
      // What the product writes for a photo that fills its place (`withFrames`).
      if (props.has("frame") !== props.has("sizes") || (props.has("frame") && (literal(props.get("frame")) !== "cover" || literal(props.get("sizes")) !== "100vw")))
        return refuse(node, "unsupported image frame")
    }
    return true
  }

  function drawing(node: ts.JsxChild, root: boolean): boolean {
    if (isWhitespaceChild(node)) return true
    if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) return refuse(node, "unsupported drawing part")
    const opening = ts.isJsxElement(node) ? node.openingElement : node
    const tag = tagName(opening)
    if ((tag && complexDrawing.has(tag)) || opening.attributes.properties.some(prop => ts.isJsxAttribute(prop) &&
        prop.name.getText(file) !== "className" && /url\s*\(/i.test(prop.initializer?.getText(file) ?? "")))
      return refuse(node, "a drawing with a gradient, a mask or a reference", "complex-drawing")
    if (root ? tag !== "svg" : !tag || !shapes.has(tag)) return refuse(node, "unsupported drawing part")
    if (!literals(opening, (name, value) =>
      name === "className" ? !/url\s*\(/i.test(value) : drawingAttribute(name, value))) return false
    if (!ts.isJsxElement(node)) return (tag !== "svg" && tag !== "g") || refuse(node, "empty drawing")
    if (!node.children.some(child => !isWhitespaceChild(child))) return refuse(node, "empty drawing")
    return each(node.children, child => drawing(child, false))
  }

  // Anchor and button content: the label, static wrappers and drawings, and icon fields. In a row,
  // the label is a row field and no list tag wraps it.
  function linkContent(children: ts.NodeArray<ts.JsxChild>, row?: Row): boolean {
    const wrapper = (tag: string | undefined): tag is string =>
      !!tag && linkWrappers.has(tag) && !(row && listTags.has(tag))
    return each(children, (child): boolean => {
      if (isWhitespaceChild(child)) return true
      if (ts.isJsxSelfClosingElement(child)) {
        const tag = tagName(child)
        if (tag === "Text" || tag === "KitIcon") return kit(child, tag, row, true)
        if (wrapper(tag))
          return literals(child, (name, value) => name === "className" || wrapperAttribute.test(name) || marksPart(name, value))
      } else if (ts.isJsxElement(child)) {
        const tag = tagName(child.openingElement)
        if (tag === "svg") return drawing(child, true)
        if (wrapper(tag))
          return literals(child.openingElement, (name, value) => name === "className" || wrapperAttribute.test(name) || marksPart(name, value)) &&
            linkContent(child.children, row)
      }
      return refuse(child, "unsupported link content")
    })
  }

  // One declared link throughout. A standalone anchor keeps the preview fallback.
  // In a row, the link is the row's own field and its one label is that link's pair, beside any other texts.
  function anchor(node: ts.JsxElement, standalone: boolean, row?: Row): string | undefined {
    const props = jsxProps(node.openingElement)
    if (!props || [...props.keys()].some(name => name !== "className" && name !== "href" && !linkKeys.includes(name) && !marksPart(name, literal(props.get(name)))) ||
        (props.has("className") && literal(props.get("className")) === undefined)) {
      refuse(node, "unsupported link props")
      return
    }
    const receiver = receiverOf(row)
    const href = expression(props.get("href"))
    const links = [linkRead(standalone ? linklessFallback(href) : href, "href", receiver),
      ...linkKeys.map(key => linkRead(expression(props.get(key)), key, receiver))]
    const [link] = links
    const own = declared(link ?? "", "link", row?.fields)
    if (!link || links.some(other => other !== link) || !own) {
      refuse(node, "unsupported link")
      return
    }
    const texts: ts.JsxSelfClosingElement[] = []
    const collect = (next: ts.Node) => {
      if (ts.isJsxSelfClosingElement(next) && tagName(next) === "Text") texts.push(next)
      ts.forEachChild(next, collect)
    }
    node.children.forEach(collect)
    if (row && texts.filter(text => rowChild(jsxProps(text)?.get("fieldPath"), row) === `${link}Label`).length !== 1) {
      refuse(node, "unsupported row link label")
      return
    }
    if (losesLinkName(node)) {
      refuse(node, losesNameMessage)
      return
    }
    return linkContent(node.children, row) ? link : undefined
  }

  // `{link ? <a …>content</a> : <button type="button" …>content</button>}`
  function buttonSwitch(node: ts.ConditionalExpression) {
    const link = linkAttrsCall(node.condition)
    const { whenTrue: a, whenFalse: button } = node
    if (!link || !ts.isJsxElement(a) || tagName(a.openingElement) !== "a" || anchor(a, false) !== link)
      return refuse(node, "unsupported button link")
    const props = ts.isJsxElement(button) && tagName(button.openingElement) === "button"
      ? jsxProps(button.openingElement) : undefined
    const className = jsxProps(a.openingElement)?.get("className")
    if (!props || !ts.isJsxElement(button) || literal(props.get("type")) !== "button" ||
        [...props.keys()].some(name => name !== "type" && name !== "className") ||
        literal(props.get("className")) !== literal(className) || props.has("className") !== !!className ||
        a.children.length !== button.children.length ||
        a.children.some((child, i) => child.getText(file) !== button.children[i]!.getText(file)))
      return refuse(node, "unsupported button fallback")
    return true
  }

  // `primary.<list>` exactly, or `item0.<list>` in a row. Returns the list name.
  function listRead(node: ts.Expression, receiver: string): string | undefined {
    if (!ts.isPropertyAccessExpression(node) || node.questionDotToken || !ts.isIdentifier(node.expression) ||
        node.expression.text !== receiver || !ts.isIdentifier(node.name)) return
    return node.name.text
  }

  // The scaffold's guarded map over one declared named list of groups, one `li` row:
  // `Array.isArray(primary.L) && primary.L.map((item0, index0) => (<li key={…} …>…</li>))`.
  // A button is never inside a row; a link reads the row. A list in a row has the same form, with the row and index of its level.
  function listMap(node: ts.Expression, outer?: Row): boolean {
    const depth = outer ? outer.lists.length : 0
    const receiver = receiverOf(outer)
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken)
      return refuse(node, "unsupported list")
    const { left: guard, right: call } = node
    const guarded = ts.isCallExpression(guard) && !guard.questionDotToken && !guard.typeArguments &&
      ts.isPropertyAccessExpression(guard.expression) && !guard.expression.questionDotToken &&
      ts.isIdentifier(guard.expression.expression) && guard.expression.expression.text === "Array" &&
      ts.isIdentifier(guard.expression.name) && guard.expression.name.text === "isArray" &&
      guard.arguments.length === 1 ? listRead(guard.arguments[0]!, receiver) : undefined
    const mapped = ts.isCallExpression(call) && !call.questionDotToken && !call.typeArguments &&
      ts.isPropertyAccessExpression(call.expression) && !call.expression.questionDotToken &&
      ts.isIdentifier(call.expression.name) && call.expression.name.text === "map" &&
      call.arguments.length === 1 ? listRead(call.expression.expression, receiver) : undefined
    const list = guarded !== undefined && guarded === mapped ? guarded : undefined
    const item = list !== undefined && declared(list, "list", outer?.fields) ? (outer?.fields ?? fields)[list]!.item : undefined
    if (!item || item.kind !== "group" || !item.fields) return refuse(node, "unsupported list")
    const callback = (call as ts.CallExpression).arguments[0]!
    const [row, index] = ts.isArrowFunction(callback) ? callback.parameters : []
    const parameter = (p: ts.ParameterDeclaration | undefined, name: string) => !!p && ts.isIdentifier(p.name) &&
      p.name.text === name && !p.dotDotDotToken && !p.questionToken && !p.type && !p.initializer && !p.modifiers
    if (!ts.isArrowFunction(callback) || callback.modifiers || callback.typeParameters || callback.type ||
        callback.parameters.length !== 2 || !parameter(row, `item${depth}`) || !parameter(index, `index${depth}`) ||
        !ts.isParenthesizedExpression(callback.body) || !ts.isJsxElement(callback.body.expression) ||
        tagName(callback.body.expression.openingElement) !== "li")
      return refuse(callback, "unsupported list row")
    const li = callback.body.expression
    const props = jsxProps(li.openingElement)
    if (!props || [...props.keys()].some(name => name !== "key" && name !== "className" && !marksPart(name, literal(props.get(name)))) ||
        (props.has("className") && literal(props.get("className")) === undefined) ||
        expression(props.get("key"))?.getText(file) !== fromCodeRowKey.replace(/\b(item|index)0\b/g, `$1${depth}`))
      return refuse(li, "unsupported list row")
    const scope: Row = { lists: [...outer?.lists ?? [], list!], fields: item.fields, outer }
    return each(li.children, child => flow(child, scope))
  }

  // A native part that opens and closes without a script: its summary, then what it opens.
  function openPart(node: ts.JsxElement, row?: Row): boolean {
    const own = node.openingElement
    const props = jsxProps(own)
    const forms = (): boolean => {
      if (!props) return refuse(own, "unsupported props of <details>: open is written open={true}")
      return each([...props], ([name, value]) => {
        const form = partForm(name, expression(value))
        if (name === "open") return (!!form && (!form.index || (!!row && form.index.text === `index${row.lists.length - 1}`))) ||
          refuse(value, `open of <details>: only open={true}${row ? `, or open={index${row.lists.length - 1} === 0} for the first item` : ""}`)
        if (name === "name") return !!form || refuse(value, "name of <details>: only name={`fc-g1-${block.id}`}, with another number for another group")
        const text = literal(value)
        return (text !== undefined && (name === "className" || (aiAttribute.test(name) && !holdsLink(node) && !address.test(text)))) ||
          refuse(value, `unsupported prop ${name}`)
      })
    }
    const [summary, ...rest] = node.children.filter(child => !isWhitespaceChild(child))
    const isSummary = (child?: ts.JsxChild): child is ts.JsxElement => !!child && ts.isJsxElement(child) && tagName(child.openingElement) === "summary"
    if (!isSummary(summary) || rest.some(isSummary)) return refuse(node, "a <details> has exactly one <summary>, as its first child")
    let texts = 0
    const loose = (next: ts.Node): boolean => {
      const tag = ts.isJsxSelfClosingElement(next) ? tagName(next) : undefined
      if (tag === "Text" || tag === "RichText") texts++
      const path = tag === "RichText" ? jsxProps(next as ts.JsxSelfClosingElement)?.get("fieldPath") : undefined
      const field = path && (row?.fields ?? fields)[(row ? rowChild(path, row) : literal(path)?.slice("primary.".length)) ?? ""]
      return (!!field && (field.config as RichTextContractConfig | undefined)?.contract !== "title") || !!ts.forEachChild(next, loose)
    }
    const question = (): boolean => {
      if (holdsLink(summary)) return refuse(summary, "a link in a <summary>: a click there opens the part. Put the link in the part, or leave it out and report it")
      if (loose(summary)) return refuse(summary, "a rich text in a <summary>: only a title or a plain text stands there")
      return texts > 0 || refuse(summary, "a <summary> without a title or a text field")
    }
    return each([forms, question, () => strings(summary, name => name === "className"),
      () => each(summary.children, next => flow(next, row)), () => each(rest, next => flow(next, row))], judge => judge())
  }

  function flow(child: ts.JsxChild, row?: Row): boolean {
    if (isWhitespaceChild(child)) return true
    if (!row && ts.isJsxExpression(child) && !child.dotDotDotToken && child.expression &&
        ts.isConditionalExpression(child.expression)) {
      const { whenFalse } = child.expression
      if (!doubleButton && ts.isJsxElement(whenFalse) && tagName(whenFalse.openingElement) === "button")
        return refuse(child, "a link, or else a <button>: only the link may stand there")
      return buttonSwitch(child.expression)
    }
    if (ts.isJsxSelfClosingElement(child)) {
      const tag = tagName(child)
      if (tag && Object.hasOwn(kinds, tag)) return kit(child, tag, row)
      if (tag === "KitInput") return formPart(child, tag, row)
      if (tag === "br" || tag === "hr") return strings(child, name => name === "className")
    } else if (ts.isJsxElement(child)) {
      const opening = child.openingElement
      const tag = tagName(opening)
      if (tag === "svg") return drawing(child, true)
      if (tag === "a") return anchor(child, true, row) !== undefined
      if (tag === "details") return openPart(child, row)
      if (tag === "KitForm" || tag === "KitInput" || tag === "label" || (tag === "button" && formAround(child))) return formPart(child, tag, row)
      // An editable list holds exactly its map.
      const [only] = child.children
      if ((tag === "ul" || tag === "ol") && child.children.length === 1 && ts.isJsxExpression(only!) &&
          !only.dotDotDotToken && only.expression && !ts.isStringLiteral(only.expression))
        return strings(child, (name, value) => name === "className" || (name === "role" && value === "list")) &&
          listMap(only.expression, row)
      if (tag && (containers.has(tag) || tag === "strong" || tag === "em") && !(row && listTags.has(tag)))
        return each([() => strings(child, (name, value) => name === "className" || (tag === "nav" && name === "aria-label") ||
          ((tag === "ul" || tag === "ol") && name === "role" && value === "list")),
        () => each(child.children, next => flow(next, row))], judge => judge())
    }
    return refuse(child, ts.isJsxText(child) ? "visible text" : "unsupported child")
  }

  const isText = (value: Value | undefined) => value === undefined || literal(value) !== undefined
  const formAround = (node: ts.Node): boolean => !!node.parent &&
    ((ts.isJsxElement(node.parent) && tagName(node.parent.openingElement) === "KitForm") || formAround(node.parent))

  // The parts of a form: the form itself, one input by its name, one button of a choice and the box round all of them, a label and the button that sends.
  function formPart(node: ts.JsxElement | ts.JsxSelfClosingElement, tag: string, row?: Row): boolean {
    if (row) return refuse(node, "a part of a form in a list")
    const props = jsxProps(ts.isJsxElement(node) ? node.openingElement : node)
    const own = { KitForm: ["fields", "ctx", "aria-label"], KitInput: ["fields", "ctx", "name", "option", "rows"], label: ["htmlFor"], button: ["type"] }[tag]!
    const odd = props ? [...props.keys()].find(name => name !== "className" && !own.includes(name) && !(tag === "button" && marksPart(name, literal(props.get(name))))) : ""
    if (!props || odd !== undefined || !isText(props.get("className")) || !isText(props.get("aria-label"))) return refuse(node, `unsupported props of <${tag}>${odd ? `: ${odd}` : ""}`)
    if (tag === "KitForm") {
      if (!ts.isJsxElement(node) || !named(props.get("fields"), "fields") || !named(props.get("ctx"), "ctx")) return refuse(node, "unbound KitForm")
      if (formAround(node)) return refuse(node, "a form in a form")
      return each(node.children, next => flow(next))
    }
    if (!formAround(node)) return refuse(node, `a <${tag}> outside <KitForm>`)
    if (tag === "KitInput") {
      const rows = literal(props.get("rows")), option = literal(props.get("option")), name = literal(props.get("name")) ?? ""
      if (!named(props.get("fields"), "fields") || !named(props.get("ctx"), "ctx") ||
          !["text", "richText"].some(kind => declared(`${name}Label`, kind))) return refuse(node, "unbound KitInput: name is one of the inputs of the form")
      if (props.has("option") && !(option && !ts.isJsxElement(node) && declared(optionText(name, option), "text"))) return refuse(node, "unbound option of KitInput: it is one of the options of the input")
      if (ts.isJsxElement(node)) return props.has("rows") ? refuse(node, "unsupported rows of KitInput") : each(node.children, next => flow(next))
      return !props.has("rows") || (!!rows && dimension.test(rows)) || refuse(node, "unsupported rows of KitInput")
    }
    if (!ts.isJsxElement(node)) return refuse(node, `an empty <${tag}>`)
    if (tag === "button") return literal(props.get("type")) === "submit" ? linkContent(node.children) : refuse(node, 'the button of a form has type="submit"')
    if (props.has("htmlFor") && !inputIdForm(expression(props.get("htmlFor")))) return refuse(node, "unsupported htmlFor of <label>")
    return each(node.children, next => flow(next))
  }

  // Each class outside the rule, on any tag of a part.
  function refusedClasses(node: ts.Node): Refusal[] {
    const value = ts.isJsxAttribute(node) && /^(?:className|placeholderClassName)$/.test(node.name.getText(file)) ? node.initializer : undefined
    const own = value && ts.isStringLiteral(value) ? value.text.split(/\s+/).filter(name => name && !aiClassAllowed(name)) : []
    const inside: Refusal[] = own.map(what => ({ code: "class", what, offset: node.getStart(file) }))
    ts.forEachChild(node, child => { inside.push(...refusedClasses(child)) })
    return inside
  }

  // A checked body has no comment. Outside string literals, none may hide text.
  function commentIn(node: ts.Node): Refusal | undefined {
    let text = ""
    let read = node.pos
    const blank = (next: ts.Node) => {
      if (ts.isStringLiteral(next)) {
        const start = next.getStart(file)
        text += body.slice(read, start) + " ".repeat(next.end - start)
        read = next.end
      } else ts.forEachChild(next, blank)
    }
    blank(node)
    const at = (text + body.slice(read, node.end)).search(/\/[/*]/)
    return at < 0 ? undefined : { code: "form", what: "the body has a comment", offset: node.pos + at }
  }

  const root = statement.expression
  const props = ts.isJsxElement(root) && tagName(root.openingElement) === "section"
    ? jsxProps(root.openingElement) : undefined
  const className = literal(props?.get("className"))
  if (!props || !ts.isJsxElement(root) || (props.has("className") && className === undefined))
    return whole("the root is not a section", "form")

  // The root holds everything the block paints, whatever its classes are.
  const loose = className?.split(/\s+/).some(token => /^(?:fixed|absolute)$/.test(ownName(token) ?? ""))
  if (!holdsPaintContainment(className ?? "") || loose)
    refused.push({ code: "containment", what: "the root does not hold the block", offset: props.get("className")!.getStart(file) })
  const parts: [ts.Node, () => unknown][] = [[root.openingElement, () => strings(root, name => name === "className")],
    ...root.children.map((child): [ts.Node, () => unknown] => [child, () => flow(child)])]
  for (const [part, check] of parts) {
    failures = []
    check()
    // A comment in braces is already a failure.
    const comment = failures.length ? undefined : commentIn(part)
    refused.push(...[...failures, ...refusedClasses(part), ...(comment ? [comment] : [])].sort((a, b) => a.offset - b.offset))
  }
  const comment = refused.length ? undefined : commentIn(file)
  return { refused: comment ? [comment] : refused }
}
