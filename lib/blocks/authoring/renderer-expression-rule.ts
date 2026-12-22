import ts from "typescript"
import { drawingAttribute, shapes } from "./code/drawing"
import { containers, linkWrappers, wrapperAttribute } from "./code/tree"

/**
 * The finite grammar of a From code renderer body: exactly the forms the
 * converter (code/emit.ts) writes, and nothing else. This fail-closed syntax
 * check runs before the body is compiled for a preview and before it is saved.
 * Field coverage and label pairing stay in the binding rule.
 */

/** The existing refusal for a paste that cannot become a block (code.cannotAdapt). */
export const fromCodeCannotAdapt = "This section could not be adapted. Paste a static section with text or images."

export type FromCodeFields = Readonly<Record<string, FromCodeField>>
type FromCodeField = {
  readonly kind: string
  readonly item?: { readonly kind: string; readonly fields?: FromCodeFields }
}

/** The scaffold's row key at the first list depth, exactly as From code writes it. */
export const fromCodeRowKey =
  `typeof item0 === "object" && item0 !== null && "itemId" in item0 ? String((item0 as { itemId: string }).itemId) : index0`

/** Inside one generated list row: the list's name and its declared row fields. */
type Row = { list: string; fields: FromCodeFields }

const kitKinds: Readonly<Record<string, string>> = { Text: "text", RichText: "richText", KitImage: "image" }
const textHosts = new Set(["span", "p", "div"])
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

/** Returns why the body is outside the From code grammar, or undefined. */
export function fromCodeRendererFailure(body: string, fields: FromCodeFields): string | undefined {
  const file = ts.createSourceFile("from-code.tsx", body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length)
    return "the body could not be parsed"
  const [statement] = file.statements
  if (file.statements.length !== 1 || !ts.isExpressionStatement(statement) ||
      statement.expression.getStart(file) !== 0 || statement.expression.end !== body.length)
    return "the body is not exactly one expression"

  let failure: string | undefined
  function refuse(node: ts.Node, what: string) {
    failure ??= `${what} at offset ${node.getStart(file)}`
    return false
  }
  const declared = (name: string, kind: string) => Object.hasOwn(fields, name) && fields[name]!.kind === kind

  // Only the named props, each a string literal.
  function strings(opening: ts.JsxOpeningLikeElement, allowed: (name: string, value: string) => boolean) {
    const props = jsxProps(opening)
    if (!props) return refuse(opening, "unsupported props")
    for (const [name, value] of props) {
      const text = literal(value)
      if (text === undefined || !allowed(name, text)) return refuse(value, `unsupported prop ${name}`)
    }
    return true
  }

  // In a row, only `primary.<list>[${index0}].<child>` with the row's own index and a
  // declared child of the host's kind. Outside a row, only a literal `primary.<field>`.
  function rowChild(value: Value | undefined, row: Row) {
    const path = expression(value)
    if (!path || !ts.isTemplateExpression(path) || path.templateSpans.length !== 1) return
    const [span] = path.templateSpans
    const child = /^\]\.([A-Za-z_$][\w$]*)$/.exec(span!.literal.text)
    if (path.head.text !== `primary.${row.list}[` || path.head.rawText !== path.head.text ||
        !ts.isIdentifier(span!.expression) || span!.expression.text !== "index0" ||
        !ts.isTemplateTail(span!.literal) || span!.literal.rawText !== span!.literal.text || !child) return
    return child[1]
  }

  function kit(node: ts.JsxSelfClosingElement, tag: string, row?: Row) {
    const props = jsxProps(node)
    if (!props) return refuse(node, "unsupported props")
    const allowed = new Set(["fields", "fieldPath", "ctx", "className",
      ...(tag === "Text" ? ["as"] : []), ...(tag === "KitImage" ? [...imageSizes, "placeholderNaturalSize"] : [])])
    for (const [name, value] of props) {
      if (!allowed.has(name) || (name !== "fields" && name !== "ctx" && !(row && name === "fieldPath") &&
        literal(value) === undefined))
        return refuse(value, `unsupported prop ${name}`)
    }
    const kind = kitKinds[tag]!
    const child = row && rowChild(props.get("fieldPath"), row)
    const path = /^primary\.([A-Za-z_$][\w$]*)$/.exec(literal(props.get("fieldPath")) ?? "")
    const bound = row
      ? !!child && Object.hasOwn(row.fields, child) && row.fields[child]!.kind === kind
      : !!path && declared(path[1]!, kind)
    if (!named(props.get("fields"), "fields") || !named(props.get("ctx"), "ctx") || !bound)
      return refuse(node, `unbound ${tag}`)
    if (tag === "Text" && !textHosts.has(literal(props.get("as")) ?? ""))
      return refuse(node, "unsupported Text host")
    if (tag === "KitImage") {
      const sizes = imageSizes.filter(name => props.has(name))
      const natural = literal(props.get("placeholderNaturalSize"))
      if (sizes.length > 1 || sizes.some(name => !(name === "placeholderSize" ? dimensions : dimension)
        .test(literal(props.get(name))!)) || (natural !== undefined && !dimensions.test(natural)))
        return refuse(node, "unsupported image size")
    }
    return true
  }

  function drawing(node: ts.JsxChild, root: boolean): boolean {
    if (isWhitespaceChild(node)) return true
    if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) return refuse(node, "unsupported drawing part")
    const opening = ts.isJsxElement(node) ? node.openingElement : node
    const tag = tagName(opening)
    if (root ? tag !== "svg" : !tag || !shapes.has(tag)) return refuse(node, "unsupported drawing part")
    if (!strings(opening, (name, value) =>
      name === "className" ? !/url\s*\(/i.test(value) : drawingAttribute(name, value))) return false
    if (!ts.isJsxElement(node)) return (tag !== "svg" && tag !== "g") || refuse(node, "empty drawing")
    if (!node.children.some(child => !isWhitespaceChild(child))) return refuse(node, "empty drawing")
    return node.children.every(child => drawing(child, false))
  }

  // Anchor and button content: the label, static wrappers and drawings. In a row,
  // the label is a row field and no list tag wraps it.
  function linkContent(children: ts.NodeArray<ts.JsxChild>, row?: Row): boolean {
    const wrapper = (tag: string | undefined): tag is string =>
      !!tag && linkWrappers.has(tag) && !(row && listTags.has(tag))
    return children.every((child): boolean => {
      if (isWhitespaceChild(child)) return true
      if (ts.isJsxSelfClosingElement(child)) {
        const tag = tagName(child)
        if (tag === "Text") return kit(child, tag, row)
        if (wrapper(tag))
          return strings(child, name => name === "className" || wrapperAttribute.test(name))
      } else if (ts.isJsxElement(child)) {
        const tag = tagName(child.openingElement)
        if (tag === "svg") return drawing(child, true)
        if (wrapper(tag))
          return strings(child.openingElement, name => name === "className" || wrapperAttribute.test(name)) &&
            linkContent(child.children, row)
      }
      return refuse(child, "unsupported link content")
    })
  }

  // One declared link throughout. A standalone anchor keeps the preview fallback.
  // In a row, the link is the row's own field and its one label is that link's pair.
  function anchor(node: ts.JsxElement, standalone: boolean, row?: Row): string | undefined {
    const props = jsxProps(node.openingElement)
    if (!props || [...props.keys()].some(name => name !== "className" && name !== "href" && !linkKeys.includes(name)) ||
        (props.has("className") && literal(props.get("className")) === undefined)) {
      refuse(node, "unsupported link props")
      return
    }
    const receiver = row ? "item0" : "primary"
    const href = expression(props.get("href"))
    const links = [linkRead(standalone ? linklessFallback(href) : href, "href", receiver),
      ...linkKeys.map(key => linkRead(expression(props.get(key)), key, receiver))]
    const [link] = links
    const own = row ? !!link && Object.hasOwn(row.fields, link) && row.fields[link]!.kind === "link" : declared(link ?? "", "link")
    if (!link || links.some(other => other !== link) || !own) {
      refuse(node, "unsupported link")
      return
    }
    if (row) {
      const labels: ts.JsxSelfClosingElement[] = []
      const collect = (next: ts.Node) => {
        if (ts.isJsxSelfClosingElement(next) && tagName(next) === "Text") labels.push(next)
        ts.forEachChild(next, collect)
      }
      node.children.forEach(collect)
      if (labels.length !== 1 || rowChild(jsxProps(labels[0]!)?.get("fieldPath"), row) !== `${link}Label`) {
        refuse(node, "unsupported row link label")
        return
      }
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

  // `primary.<list>` exactly. Returns the list name.
  function primaryRead(node: ts.Expression): string | undefined {
    if (!ts.isPropertyAccessExpression(node) || node.questionDotToken || !ts.isIdentifier(node.expression) ||
        node.expression.text !== "primary" || !ts.isIdentifier(node.name)) return
    return node.name.text
  }

  // The scaffold's guarded map over one declared named list of groups, one `li` row:
  // `Array.isArray(primary.L) && primary.L.map((item0, index0) => (<li key={…} …>…</li>))`.
  // Buttons and nested lists are never inside a From code row; a link reads the row.
  function listMap(node: ts.Expression): boolean {
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken)
      return refuse(node, "unsupported list")
    const { left: guard, right: call } = node
    const guarded = ts.isCallExpression(guard) && !guard.questionDotToken && !guard.typeArguments &&
      ts.isPropertyAccessExpression(guard.expression) && !guard.expression.questionDotToken &&
      ts.isIdentifier(guard.expression.expression) && guard.expression.expression.text === "Array" &&
      ts.isIdentifier(guard.expression.name) && guard.expression.name.text === "isArray" &&
      guard.arguments.length === 1 ? primaryRead(guard.arguments[0]!) : undefined
    const mapped = ts.isCallExpression(call) && !call.questionDotToken && !call.typeArguments &&
      ts.isPropertyAccessExpression(call.expression) && !call.expression.questionDotToken &&
      ts.isIdentifier(call.expression.name) && call.expression.name.text === "map" &&
      call.arguments.length === 1 ? primaryRead(call.expression.expression) : undefined
    const list = guarded !== undefined && guarded === mapped ? guarded : undefined
    const item = list !== undefined && declared(list, "list") ? fields[list]!.item : undefined
    if (!item || item.kind !== "group" || !item.fields) return refuse(node, "unsupported list")
    const callback = (call as ts.CallExpression).arguments[0]!
    const [row, index] = ts.isArrowFunction(callback) ? callback.parameters : []
    const parameter = (p: ts.ParameterDeclaration | undefined, name: string) => !!p && ts.isIdentifier(p.name) &&
      p.name.text === name && !p.dotDotDotToken && !p.questionToken && !p.type && !p.initializer && !p.modifiers
    if (!ts.isArrowFunction(callback) || callback.modifiers || callback.typeParameters || callback.type ||
        callback.parameters.length !== 2 || !parameter(row, "item0") || !parameter(index, "index0") ||
        !ts.isParenthesizedExpression(callback.body) || !ts.isJsxElement(callback.body.expression) ||
        tagName(callback.body.expression.openingElement) !== "li")
      return refuse(callback, "unsupported list row")
    const li = callback.body.expression
    const props = jsxProps(li.openingElement)
    if (!props || [...props.keys()].some(name => name !== "key" && name !== "className") ||
        (props.has("className") && literal(props.get("className")) === undefined) ||
        expression(props.get("key"))?.getText(file) !== fromCodeRowKey)
      return refuse(li, "unsupported list row")
    const scope: Row = { list: list!, fields: item.fields }
    return li.children.every(child => flow(child, scope))
  }

  function flow(child: ts.JsxChild, row?: Row): boolean {
    if (isWhitespaceChild(child)) return true
    if (!row && ts.isJsxExpression(child) && !child.dotDotDotToken && child.expression &&
        ts.isConditionalExpression(child.expression)) return buttonSwitch(child.expression)
    if (ts.isJsxSelfClosingElement(child)) {
      const tag = tagName(child)
      if (tag && Object.hasOwn(kitKinds, tag)) return kit(child, tag, row)
      if (tag === "br") return strings(child, name => name === "className")
    } else if (ts.isJsxElement(child)) {
      const opening = child.openingElement
      const tag = tagName(opening)
      if (tag === "svg") return drawing(child, true)
      if (tag === "a") return anchor(child, true, row) !== undefined
      // A list folded by From code holds exactly its map.
      const [only] = child.children
      if ((tag === "ul" || tag === "ol") && !row && child.children.length === 1 && ts.isJsxExpression(only!) &&
          !only.dotDotDotToken && only.expression && !ts.isStringLiteral(only.expression))
        return strings(opening, (name, value) => name === "className" || (name === "role" && value === "list")) &&
          listMap(only.expression)
      if (tag && (containers.has(tag) || tag === "strong" || tag === "em") && !(row && listTags.has(tag)))
        return strings(opening, (name, value) => name === "className" || (tag === "nav" && name === "aria-label") ||
          ((tag === "ul" || tag === "ol") && name === "role" && value === "list")) &&
          child.children.every(next => flow(next, row))
    }
    return refuse(child, ts.isJsxText(child) ? "visible text" : "unsupported child")
  }

  const root = statement.expression
  const props = ts.isJsxElement(root) && tagName(root.openingElement) === "section"
    ? jsxProps(root.openingElement) : undefined
  if (!props || !ts.isJsxElement(root) || props.size !== 1 ||
      literal(props.get("className"))?.split(" ").at(-1) !== "contain-paint")
    return "the root is not the converter's section"
  if (!root.children.every(child => flow(child))) return failure ?? "unsupported child"

  // The converter writes no comment. Outside string literals, none may hide text.
  let rest = ""
  let at = 0
  const strip = (node: ts.Node) => {
    if (ts.isStringLiteral(node)) {
      rest += body.slice(at, node.getStart(file))
      at = node.end
    } else ts.forEachChild(node, strip)
  }
  strip(file)
  rest += body.slice(at)
  if (/\/[/*]/.test(rest)) return "the body has a comment"
}
