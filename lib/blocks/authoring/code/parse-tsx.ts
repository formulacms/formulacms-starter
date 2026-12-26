import ts from "typescript"
import { Tokenizer, type Token } from "parse5"
import { drawing } from "./drawing"
import { localDefinitions, type Bindings } from "./local-definition"
import { imageSourceSize, parseWithoutComments, type Attribute, type BlockTree, type Span, type TreeNode } from "./tree"
import {
  emptyControl,
  finishInitial,
  initialTsx,
  staticAttrs,
  staticHost,
} from "./initial-view"
import { behaviourButton, closedPart, finishParts, looseControl, removedPart, visibleText, type Flag } from "./parts"

const names = (value: string) => new Set(value.split(" "))
// Keep the C01 host/attribute/URL policy: these parsers return inert data.
export const hosts = names(
  "a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr"
)
export const blocked = names(
  "script iframe object embed template noscript noembed noframes xmp plaintext math link meta base input source track audio video"
)
export const literals = names(
  "id class title style lang dir role alt width height colspan rowspan scope headers datetime open start reversed value type"
)
// React's documented unitless properties; numeric lengths are deliberately narrow.
export const unitless = names(
  "animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth"
)
const lengths = names(
  "width height minWidth maxWidth minHeight maxHeight margin marginTop marginRight marginBottom marginLeft marginInline marginBlock marginInlineStart marginInlineEnd marginBlockStart marginBlockEnd padding paddingTop paddingRight paddingBottom paddingLeft paddingInline paddingBlock paddingInlineStart paddingInlineEnd paddingBlockStart paddingBlockEnd top right bottom left inset insetInline insetBlock gap rowGap columnGap fontSize letterSpacing wordSpacing textIndent borderWidth borderTopWidth borderRightWidth borderBottomWidth borderLeftWidth borderRadius outlineWidth outlineOffset flexBasis perspective"
)

// Decode entity tokens only, never tokenize synthesized markup or round-trip HTML.
export function decode(value: string): string {
  return value.replace(
    /&(?:#[xX][\da-fA-F]+|#\d+|[a-zA-Z][\da-zA-Z]*);/g,
    (entity) => {
      let decoded = ""
      const chars = (token: Token.CharacterToken) => {
        decoded += token.chars
      }
      const noop = () => {}
      new Tokenizer(
        {},
        {
          onCharacter: chars,
          onWhitespaceCharacter: chars,
          onNullCharacter: chars,
          onComment: noop,
          onDoctype: noop,
          onStartTag: noop,
          onEndTag: noop,
          onEof: noop,
        }
      ).write(entity, true)
      return decoded
    }
  )
}

export function fold(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").split("\n")
  return lines
    .map((line, i) => {
      let text = line.replace(/\t/g, " ")
      if (i > 0) text = text.replace(/^ +/, "")
      if (i < lines.length - 1) text = text.replace(/ +$/, "")
      return text
    })
    .filter((line) => line !== "")
    .join(" ")
}

/** Literal TSX only. No import resolution, emit, execution or generated HTML. */
export function parseBlockTsx(source: string, mode?: "initial"): BlockTree {
  return parseWithoutComments(source, mode, parse)
}

function parse(source: string, mode?: "initial", comments?: Span[]): BlockTree {
  const result: BlockTree = { roots: [], stylesheets: [], warnings: [] }
  const file = ts.createSourceFile(
    "paste.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const range = (node: ts.Node): Span => ({
    start: ts.isJsxText(node) ? node.pos : node.getStart(file),
    end: node.end,
  })
  const seen = new Set<string>()
  const warn = (code: string, at: Span) => {
    const key = `${at.start}:${at.end}:${code}`
    if (!seen.has(key)) {
      seen.add(key)
      result.warnings.push({ code, range: at })
    }
  }
  const unsupported = (node: ts.Node) => {
    // At the top level TypeScript parses {/* … */} as an empty block.
    if (mode !== "initial" && ((ts.isJsxExpression(node) && !node.expression) ||
      (ts.isBlock(node) && !node.statements.length)) && /^\{\s*\/[*/]/.test(node.getText(file))) {
      if (ts.isJsxExpression(node)) comments?.push(range(node))
      return false
    }
    warn("not-yet-supported", range(node))
  }
  // Every Create place that leaves out a JSX child calls this, drawings and style
  // text included. Create expands no rows, so a left-out child that invokes `map`
  // anywhere inside it refuses at its own range (week 1 fix 2, release 0.5.4).
  // The list fold never repeats a row next to a left-out child, so keep where each one was.
  const dropChild = (node: ts.Node, otherwise: () => false | void = () => unsupported(node)) => {
    if (!mode && invokesMap(node)) warn("mapped-rows-left-out", range(node))
    else if (otherwise() === false) return
    if (!mode) (result.dropped ??= []).push(range(node))
  }
  // parseDiagnostics is populated by createSourceFile, but omitted from its public type.
  const diagnostics = (
    file as ts.SourceFile & {
      parseDiagnostics: readonly ts.DiagnosticWithLocation[]
    }
  ).parseDiagnostics
  for (const diagnostic of diagnostics) {
    const start = Math.min(source.length, diagnostic.start)
    warn(`syntax-${diagnostic.code}`, {
      start,
      end: Math.min(source.length, start + diagnostic.length),
    })
  }
  const style = (object: ts.ObjectLiteralExpression): string => {
    const declarations = new Map<string, string>()
    for (const prop of object.properties) {
      if (
        !ts.isPropertyAssignment(prop) ||
        !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
      ) {
        unsupported(prop)
        continue
      }
      const key = prop.name.text
      if (!/^(?:--[\w-]+|[a-zA-Z][\w-]*)$/.test(key)) {
        unsupported(prop)
        continue
      }
      const value = prop.initializer
      let css: string
      if (ts.isStringLiteral(value)) css = value.text
      else {
        const number = ts.isNumericLiteral(value)
          ? Number(value.text)
          : ts.isPrefixUnaryExpression(value) &&
              ts.isNumericLiteral(value.operand) &&
              (value.operator === ts.SyntaxKind.MinusToken ||
                value.operator === ts.SyntaxKind.PlusToken)
            ? Number(value.operand.text) *
              (value.operator === ts.SyntaxKind.MinusToken ? -1 : 1)
            : undefined
        const standard = key
          .replace(/^(?:Webkit|Moz|ms|O)(?=[A-Z])/, "")
          .replace(/^./, (c) => c.toLowerCase())
        if (
          number === undefined ||
          !Number.isFinite(number) ||
          !(
            key.startsWith("--") ||
            unitless.has(standard) ||
            lengths.has(standard)
          )
        ) {
          unsupported(prop)
          continue
        }
        css = `${number}${number === 0 || key.startsWith("--") || unitless.has(standard) ? "" : "px"}`
      }
      const name = key.startsWith("--")
        ? key
        : key
            .replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
            .replace(/^ms-/, "-ms-")
      declarations.set(name, css)
    }
    return [...declarations]
      .map(([name, value]) => `${name}: ${value}`)
      .join("; ")
  }
  function insideLink(node: ts.Node): boolean {
    for (let p = node.parent; p; p = p.parent)
      if (ts.isJsxElement(p) && /^(a|button)$/.test(p.openingElement.tagName.getText(file))) return true
    return false
  }
  function classTemplate(literal: ts.Node | undefined): string | undefined {
    if (!literal) return
    if (ts.isNoSubstitutionTemplateLiteral(literal)) return literal.text.trim()
    if (!ts.isTemplateExpression(literal)) return

    // A hole invalidates both touching fragments. Empty split entries at
    // whitespace boundaries protect the complete tokens beside them.
    const tokens = literal.head.text.split(/\s+/)
    tokens.pop()
    let start = literal.head.end - 2 // opening ${
    for (const span of literal.templateSpans) {
      const part = span.literal
      warn("dynamic-class", { start, end: part.getStart(file) + 1 })
      const chunk = part.text.split(/\s+/)
      chunk.shift()
      if (ts.isTemplateMiddle(part)) {
        chunk.pop()
        start = part.end - 2
      }
      tokens.push(...chunk)
    }
    return tokens.join(" ").trim()
  }

  const attributes = (
    properties: ts.NodeArray<ts.JsxAttributeLike>,
    tag: string,
    bindings: Bindings = new Map()
  ): Attribute[] => {
    const attrs: Attribute[] = []
    for (const prop of properties) {
      if (!ts.isJsxAttribute(prop)) {
        unsupported(prop)
        continue
      }
      const original = prop.name.getText(file)
      const name =
        ({ className: "class", htmlFor: "for" } as Record<string, string>)[
          original
        ] ?? original.toLowerCase()
      const at = range(prop)
      if (/^on/i.test(original) || original === "dangerouslySetInnerHTML") {
        warn("removed-attribute", at)
        continue
      }
      let value: string
      const originalInit = prop.initializer
      const values = originalInit && local?.bound(originalInit, bindings)
      const init = values?.length === 1 ? values[0] : originalInit
      const literal = init && ts.isJsxExpression(init) ? init.expression : init
      const classes = name === "class" ? classTemplate(literal) : undefined
      if (classes !== undefined) {
        if (!classes) continue
        value = classes
      } else if (!mode && name === "aria-hidden" && insideLink(prop) &&
          (!init || literal?.kind === ts.SyntaxKind.TrueKeyword || literal?.kind === ts.SyntaxKind.FalseKeyword))
        value = literal?.kind === ts.SyntaxKind.FalseKeyword ? "false" : "true"
      else if (!mode && tag === "img" && (name === "width" || name === "height") &&
          init && ts.isJsxExpression(init) && literal && (ts.isNumericLiteral(literal) || ts.isStringLiteralLike(literal))) {
        // Keep the expression warning even when its literal can size the placeholder.
        attrs.push({ name, value: literal.text, range: at, warning: "not-yet-supported" })
        continue
      } else if (!init) value = ""
      else if (
        name === "style" &&
        ts.isJsxExpression(init) &&
        init.expression &&
        ts.isObjectLiteralExpression(init.expression)
      )
        value = style(init.expression)
      else if (ts.isStringLiteral(init)) value = ts.isJsxAttribute(init.parent) ? decode(init.text) : init.text
      else {
        unsupported(prop)
        continue
      }
      let keep = literals.has(name) || /^(aria|data)-[\w-]+$/.test(name)
      if (name === "href" && tag === "a") {
        const normalized = value.replace(/[\u0000-\u0020\u007f-\u009f]/g, "")
        keep =
          !/^[^/?#]*:/.test(normalized) ||
          /^(https?|mailto|tel):/i.test(normalized)
      }
      if (keep) attrs.push({ name, value, range: at })
      else warn("removed-attribute", at)
    }
    return attrs
  }
  const flag = (opening: ts.JsxOpeningLikeElement) => (name: string): Flag => {
    const prop = opening.attributes.properties.find(
      (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(file).toLowerCase() === name)
    if (!prop) return undefined
    const init = prop.initializer
    const value = init && ts.isJsxExpression(init) ? init.expression : init
    if (!value || value.kind === ts.SyntaxKind.TrueKeyword) return true
    if (value.kind === ts.SyntaxKind.FalseKeyword) return false
    return ts.isStringLiteralLike(value) ? value.text : null
  }
  let formText = ""
  const jsxText = (node: ts.Node): string => ts.isJsxText(node) ? ` ${node.text}`
    : ts.isStringLiteralLike(node) && ts.isJsxExpression(node.parent) ? ` ${node.text}`
    : node.getChildren(file).map(jsxText).join("")
  const initial = mode === "initial" ? initialTsx(file, warn, decode, (tag) => emptyControl(tag) || blocked.has(tag) || tag === "style") : undefined
  const local = initial ? localDefinitions(file, initial.checker, initial.conflicts, warn, fold) : undefined
  const project = (node: ts.Node, inForm = false, bindings: Bindings = new Map(), expanded = false, opaque = false): TreeNode[] => {
    if (!initial && ts.isJsxExpression(node) && !node.dotDotDotToken && node.expression) {
      const literal = node.expression
      if (ts.isStringLiteralLike(literal) || ts.isNumericLiteral(literal)) {
        const value = ts.isNumericLiteral(literal) ? String(Number(literal.text)) : literal.text
        return [{ kind: "text", value, range: range(node) }]
      }
    }
    if (initial) {
      const resolved = initial.resolve(node)
      if (resolved) return resolved.flatMap((n) => project(n, inForm, bindings, expanded, opaque))
      if (ts.isStringLiteral(node))
        return [{ kind: "text", value: ts.isJsxAttribute(node.parent) ? decode(node.text) : node.text, range: range(node) }]
      const captions = inForm ? initial.captions(node) : undefined
      if (captions) {
        unsupported(node)
        return captions
      }
      const values = !opaque && local!.bound(node, bindings)
      if (values) return values.flatMap(n => project(n, inForm, new Map(), expanded))
      if (!expanded && !opaque) {
        const definition = local!.resolveLocal(node)
        if (definition) return project(definition.body, inForm, definition.bindings, true)
        const structural = !inForm && local!.structural(node)
        if (structural) return project(structural, inForm, bindings, expanded)
      }
      const expression = ts.isJsxExpression(node) && node.expression ? node.expression : node
      const read = expanded && !inForm && !opaque ? local!.read(expression, bindings) : undefined
      if (read) return [{ kind: "text", value: "", range: range(expression), read }]
    }
    if (ts.isJsxText(node)) {
      const value = decode(fold(source.slice(node.pos, node.end)))
      return value ? [{ kind: "text", value, range: range(node) }] : []
    }
    if (ts.isJsxFragment(node))
      return node.children.flatMap((n) => project(n, inForm, bindings, expanded, opaque))
    if (!(ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))) {
      dropChild(node)
      return []
    }
    const opening = ts.isJsxElement(node) ? node.openingElement : node
    const originalTag = opening.tagName.getText(file)
    const tag = local?.native(opening.tagName) ?? originalTag
    // Opaque initial-mode wrappers retain only independent child evidence.
    if (!/^[a-z][a-z0-9-]*$/.test(tag)) {
      dropChild(node)
      return initial && ts.isJsxElement(node) ? node.children.flatMap(n => project(n, inForm, new Map(), true, true)) : []
    }
    if (!mode) {
      // Leave out what a visitor cannot see before a script opens it.
      if (closedPart(tag, flag(opening))) {
        warn("hidden-part", range(opening))
        return [removedPart(range(node))]
      }
      // A whole form goes with its labels, options and actions; a loose field cannot be separated.
      if (tag === "form") {
        warn("form-left-out", range(opening))
        formText += jsxText(node)
        return [removedPart(range(node))]
      }
      if (looseControl(tag, flag(opening))) warn("form-loose", range(opening))
    }
    const host = initial ? staticHost(tag) : tag
    const form = inForm || tag === "form"
    if (initial && host !== tag) {
      warn(tag === "form" ? "static-form" : "static-control", range(opening))
      const attrs = attributes(opening.attributes.properties, tag, bindings)
      return [
        {
          kind: "element",
          tag: host,
          attrs: staticAttrs(attrs, warn),
          children: emptyControl(tag)
            ? []
            : ts.isJsxElement(node)
              ? node.children.flatMap((n) => project(n, form, bindings, expanded, opaque))
              : [],
          range: range(node),
          implied: true,
        },
      ]
    }
    if (tag === "svg") {
      return drawing<ts.Node>(node, child => {
        if (!ts.isJsxElement(child) && !ts.isJsxSelfClosingElement(child)) {
          if (!ts.isJsxText(child) || child.text.trim()) dropChild(child)
          return
        }
        const start = ts.isJsxElement(child) ? child.openingElement : child
        const attrs: Attribute[] = []
        for (const prop of start.attributes.properties) {
          const init = ts.isJsxAttribute(prop) && prop.initializer
          const literal = init && ts.isJsxExpression(init) ? init.expression : init
          if (ts.isJsxAttribute(prop) && prop.name.getText(file) === "aria-hidden" &&
              (!prop.initializer || literal && (literal.kind === ts.SyntaxKind.TrueKeyword ||
                literal.kind === ts.SyntaxKind.FalseKeyword))) {
            attrs.push({ name: "aria-hidden", range: range(prop),
              value: literal ? literal.getText(file) : "true" })
            continue
          }
          if (ts.isJsxAttribute(prop) && literal && /^(className|class)$/.test(prop.name.getText(file))) {
            const classes = classTemplate(literal)
            if (classes !== undefined) {
              if (classes) attrs.push({ name: "class", value: classes, range: range(prop) })
              continue
            }
          }
          if (!ts.isJsxAttribute(prop) || !literal ||
              !(ts.isStringLiteralLike(literal) || ts.isNumericLiteral(literal))) {
            warn("removed-attribute", range(prop))
            continue
          }
          attrs.push({ name: prop.name.getText(file), range: range(prop),
            value: literal === init ? decode(literal.text) : literal.text })
        }
        return { tag: start.tagName.getText(file), attrs, range: range(child),
          children: ts.isJsxElement(child) ? child.children : [] }
      }, warn, (child, at) => dropChild(child, () => warn("removed-element", at)))
    }
    if (blocked.has(tag)) {
      warn("removed-element", range(opening))
      return []
    }
    const children = ts.isJsxElement(node) ? node.children : []
    if (tag === "style") {
      const contentRange = {
        start: opening.end,
        end: ts.isJsxElement(node)
          ? node.closingElement.getStart(file)
          : opening.end,
      }
      if (children.every(ts.isJsxText))
        result.stylesheets.push({
          css: source.slice(contentRange.start, contentRange.end),
          range: range(node),
          contentRange,
        })
      else children.filter((child) => !ts.isJsxText(child)).forEach((child) => dropChild(child))
      return []
    }
    const projected = children.flatMap((n) => project(n, form, bindings, expanded, opaque))
    const behaviour = !mode && behaviourButton(tag, flag(opening))
    // A menu or toggle button with only an icon does nothing once its target is gone.
    if (behaviour && !visibleText(projected)) {
      warn("hidden-part", range(opening))
      return [removedPart(range(node))]
    }
    if (!hosts.has(tag) || (inForm && tag === "button")) {
      warn("removed-host", range(opening))
      return projected
    }
    const src = !mode && tag === "img" && opening.attributes.properties.find(
      prop => ts.isJsxAttribute(prop) && prop.name.getText(file) === "src"
    )
    const init = src && ts.isJsxAttribute(src) && src.initializer
    const literal = init && ts.isJsxExpression(init) ? init.expression : init
    return [
      {
        kind: "element",
        tag,
        ...(literal && ts.isStringLiteralLike(literal) && imageSourceSize(literal.text)),
        attrs: initial && form
          ? staticAttrs(attributes(opening.attributes.properties, tag, bindings), warn)
          : attributes(opening.attributes.properties, tag, bindings),
        children: projected,
        range: range(node),
        implied: false,
        ...(behaviour && { inert: true as const }),
      },
    ]
  }
  const unwrapped = initial || mode ? undefined : componentRoot(file.statements)
  for (const statement of initial ? initial.roots : file.statements) {
    if (!initial && !ts.isExpressionStatement(statement) && statement !== unwrapped?.statement) {
      unsupported(statement)
      continue
    }
    let root = unwrapped?.statement === statement
      ? unwrapped.root
      : ts.isExpressionStatement(statement)
      ? statement.expression
      : statement
    while (ts.isParenthesizedExpression(root)) root = root.expression
    const at = range(initial?.scope ?? statement)
    const damaged = diagnostics.some(
      (d) => d.start >= at.start && d.start <= at.end
    )
    if (damaged) {
      unsupported(statement)
      continue
    }
    // A top-level statement that is not JSX is no left-out JSX child: Create gives it the
    // line warning and never reads it for mapped rows (week 1 fix 3, release 0.5.4).
    if (!mode && !isJsx(root)) {
      unsupported(root)
      continue
    }
    result.roots.push(...project(root))
  }
  if (initial) finishInitial(result, warn)
  else if (!mode) finishParts(result, formText, warn)
  result.warnings.sort(
    (a, b) =>
      a.range.start - b.range.start ||
      a.range.end - b.range.end ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  )
  return result
}

const stripParens = (node: ts.Node): ts.Node => {
  while (ts.isParenthesizedExpression(node)) node = node.expression
  return node
}
// Syntax that changes no value: parentheses, `!`, type assertions, `as`, `satisfies`.
export const transparent = (node: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression
  return node
}
// What a callee reads: transparent syntax and the left side of a comma removed.
const target = (node: ts.Expression): ts.Expression => {
  node = transparent(node)
  while (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken)
    node = transparent(node.right)
  return node
}
// The object of `object.name` or `object["name"]`, at any level of transparent syntax,
// and with a comma around the access or the key (`items[(track(), "map")]`).
const member = (node: ts.Expression, name: string) => {
  const access = target(node)
  if (ts.isPropertyAccessExpression(access)) return access.name.text === name ? access.expression : undefined
  if (!ts.isElementAccessExpression(access)) return
  const key = target(access.argumentExpression)
  return ts.isStringLiteralLike(key) && key.text === name ? access.expression : undefined
}
// A call of a `map` member, directly or through `call`, `apply` or `bind`:
// `items.map(f)`, `items?.["map"](f)`, `items.map.call(items, f)`, `items.map.bind(items)(f)`.
const callsMap = (call: ts.CallExpression) => {
  const callee = call.expression
  const via = member(callee, "call") ?? member(callee, "apply")
  const bound = target(callee)
  const bind = ts.isCallExpression(bound) ? member(bound.expression, "bind") : undefined
  return !!(member(callee, "map") || (via && member(via, "map")) || (bind && member(bind, "map")))
}
// A map invocation anywhere in a left-out child. Attributes and spread children
// are not rows, so the search never enters them; a bare `{items.map}` is no call.
const invokesMap = (node: ts.Node): boolean =>
  !ts.isJsxAttributes(node) && !(ts.isJsxExpression(node) && node.dotDotDotToken) &&
  ((ts.isCallExpression(node) && callsMap(node)) || ts.forEachChild(node, invokesMap) === true)
export const isJsx = (node: ts.Node) =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
const holesIn = (node: ts.Node): boolean =>
  (ts.isJsxExpression(node) &&
    (!!node.dotDotDotToken ||
      (!!node.expression &&
        (() => {
          const e = stripParens(node.expression)
          return (
            ts.isCallExpression(e) ||
            ts.isConditionalExpression(e) ||
            (ts.isBinaryExpression(e) &&
              [
                ts.SyntaxKind.AmpersandAmpersandToken,
                ts.SyntaxKind.BarBarToken,
                ts.SyntaxKind.QuestionQuestionToken,
              ].includes(e.operatorToken.kind))
          )
        })()))) ||
  ts.forEachChild(node, holesIn) === true
// Create mode: a top-level component with no props that only returns static markup
// is read as that markup. Nothing is executed.
const componentRoot = (statements: readonly ts.Statement[]) => {
  const candidates: { statement: ts.Statement; root: ts.Node; isDefault: boolean }[] = []
  const check = (
    statement: ts.Statement,
    fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
    isDefault: boolean
  ) => {
    if (fn.parameters.length || fn.typeParameters?.length || fn.asteriskToken || !fn.body) return
    let body: ts.Node | undefined = fn.body
    if (ts.isBlock(body)) {
      const only = body.statements.length === 1 ? body.statements[0] : undefined
      body = only && ts.isReturnStatement(only) ? only.expression : undefined
    }
    const root = body && stripParens(body)
    if (!root || !isJsx(root) || holesIn(root)) return
    candidates.push({ statement, root, isDefault })
  }
  for (const statement of statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const mods = statement.modifiers
      const exported = mods?.[0]?.kind === ts.SyntaxKind.ExportKeyword
      const isDefault = exported && mods?.length === 2 && mods[1].kind === ts.SyntaxKind.DefaultKeyword
      if (!mods?.length || (exported && mods.length === 1) || isDefault) {
        check(statement, statement, isDefault)
      }
      continue
    }

    let expression: ts.Expression
    if (ts.isExportAssignment(statement) && !statement.isExportEquals && !statement.modifiers?.length) {
      expression = statement.expression
    } else if (ts.isVariableStatement(statement)) {
      const { modifiers, declarationList } = statement
      if (modifiers?.length && !(modifiers.length === 1 && modifiers[0].kind === ts.SyntaxKind.ExportKeyword)) continue
      if (declarationList.flags !== ts.NodeFlags.Const || declarationList.declarations.length !== 1) continue
      const declaration = declarationList.declarations[0]
      if (!ts.isIdentifier(declaration.name) || declaration.exclamationToken || !declaration.initializer) continue
      expression = declaration.initializer
    } else {
      continue
    }
    const fn = stripParens(expression)
    if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && !fn.modifiers?.length) {
      check(statement, fn, ts.isExportAssignment(statement))
    }
  }
  return candidates.find((c) => c.isDefault) ?? candidates[0]
}
