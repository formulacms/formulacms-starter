import ts from "typescript"
import type { Attribute, BlockTree, Span, TreeNode } from "./tree"
type Warn = (code: string, at: Span) => void
const neutral = new Set("form fieldset legend label button select option optgroup textarea input output".split(" "))
export const staticHost = (tag: string) => (neutral.has(tag) ? "div" : tag)
export const staticAttrs = (attrs: Attribute[], warn?: Warn) =>
  attrs.filter((attr) => {
    const keep = /^(class|style|title|lang|dir|href|aria-label)$/.test(attr.name)
    if (!keep) warn?.("removed-attribute", attr.range)
    return keep
  })
export const emptyControl = (tag: string) => tag === "input" || tag === "textarea"
/** Select on the original AST. Never evaluate functions, callbacks or effects. */
export function initialTsx(file: ts.SourceFile, warn: Warn, decode: (s: string) => string, suppressed: (tag: string) => boolean) {
  const at = (node: ts.Node): Span => ({ start: node.getStart(file), end: node.end })
  const unwrap = (node: ts.Node): ts.Node => (ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node)
  // Bind just this AST: no filesystem, libraries, import resolution or emit.
  const program = ts.createProgram([file.fileName], { noLib: true, noResolve: true, noEmit: true }, {
    getSourceFile: (name) => name === file.fileName ? file : undefined,
    getDefaultLibFileName: () => "", writeFile: () => {}, getCurrentDirectory: () => "",
    getDirectories: () => [], fileExists: (name) => name === file.fileName, readFile: () => undefined,
    getCanonicalFileName: (name) => name, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n",
  })
  const checker = program.getTypeChecker()
  const conflicts = program.getSemanticDiagnostics(file).filter(d => d.code === 2300 || d.code === 2393 || d.code === 2451 || d.code === 2440)
  const symbol = (n: ts.Node) => checker.getSymbolAtLocation(n) ?? n
  const states = new Map<ts.Symbol | ts.Node, string | boolean | null>()
  const hooks = new Set<ts.Symbol | ts.Node>()
  const namespaces = new Set<ts.Symbol | ts.Node>()
  for (const s of file.statements)
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === "react" && !s.importClause?.isTypeOnly) {
      const bindings = s.importClause?.namedBindings
      if (s.importClause?.name) namespaces.add(symbol(s.importClause.name))
      if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(symbol(bindings.name))
      if (bindings && ts.isNamedImports(bindings))
        for (const i of bindings.elements) if (!i.isTypeOnly && (i.propertyName ?? i.name).text === "useState") hooks.add(symbol(i.name))
    }
  const literal = (n: ts.Node): string | boolean | null | undefined => {
    n = unwrap(n)
    if (ts.isStringLiteral(n)) return n.text
    if (n.kind === ts.SyntaxKind.TrueKeyword) return true
    if (n.kind === ts.SyntaxKind.FalseKeyword) return false
    if (n.kind === ts.SyntaxKind.NullKeyword) return null
    return undefined
  }
  const value = (n: ts.Node): string | boolean | null | undefined => {
    n = unwrap(n)
    if (ts.isIdentifier(n)) return states.get(symbol(n))
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) {
      const v = value(n.operand)
      return v === undefined ? undefined : !v
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
      const l = value(n.left),
        r = value(n.right)
      return l === undefined || r === undefined ? undefined : l === r
    }
    return literal(n)
  }
  const functions = new Map<ts.Symbol | ts.Node, ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression>()
  const defaults: ts.Node[] = [],
    named: ts.Node[] = []
  for (const s of file.statements) {
    const modifiers = ts.canHaveModifiers(s) ? ts.getModifiers(s) : undefined
    const exported = modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    const target = modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ? defaults : named
    if (ts.isFunctionDeclaration(s) && s.body) {
      if (s.name) functions.set(symbol(s.name), s)
      if (exported) target.push(s)
    }
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
          functions.set(symbol(d.name), d.initializer)
          if (exported) named.push(d.initializer)
        }
    if (ts.isExportAssignment(s) && !s.isExportEquals) defaults.push(s.expression)
  }
  const section = (n: ts.Node) => {
    if (!(ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) || !n.body) return false
    let body: ts.Node = n.body
    if (ts.isBlock(body)) {
      if (body.statements.some(s => !ts.isVariableStatement(s) && !ts.isReturnStatement(s))) return false
      const returns = body.statements.filter(ts.isReturnStatement)
      if (returns.length !== 1 || !returns[0].expression || body.statements.at(-1) !== returns[0]) return false
      body = returns[0].expression
    }
    body = unwrap(body)
    return ts.isJsxElement(body) && body.openingElement.tagName.getText(file) === "section"
  }
  const independent = !defaults.length && named.length > 1 && named.every(section)
  if (independent) for (const extra of named.slice(1)) warn("extra-section", at(extra))
  let owner = defaults.length === 1 ? defaults[0] : defaults.length ? undefined : named.length === 1 || independent ? named[0] : undefined
  if (owner && ts.isIdentifier(owner)) owner = functions.get(symbol(owner))
  if (owner) owner = unwrap(owner)
  let roots: ts.Node[] = []
  if (owner && (ts.isFunctionDeclaration(owner) || ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) && owner.body) {
    const body = owner.body
    if (ts.isBlock(body)) {
      for (const s of body.statements)
        if (ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const)
          for (const d of s.declarationList.declarations) {
            const call = d.initializer
            if (!ts.isArrayBindingPattern(d.name) || !call || !ts.isCallExpression(call) || call.arguments.length !== 1) continue
            const callee = call.expression
            const hook = ts.isIdentifier(callee)
              ? hooks.has(symbol(callee))
              : ts.isPropertyAccessExpression(callee) &&
                ts.isIdentifier(callee.expression) &&
                namespaces.has(symbol(callee.expression)) &&
                callee.name.text === "useState"
            const first = d.name.elements[0],
              initial = literal(call.arguments[0])
            if (hook && first && ts.isBindingElement(first) && ts.isIdentifier(first.name) && initial !== undefined) states.set(symbol(first.name), initial)
          }
      const candidates: ts.ReturnStatement[] = []
      const skipped = (n: ts.Node) => {
        if (ts.isReturnStatement(n)) warn("skipped-return", at(n))
        else if (!ts.isFunctionLike(n)) ts.forEachChild(n, skipped)
      }
      const flow = (n: ts.Statement): boolean => {
        if (ts.isReturnStatement(n)) {
          candidates.push(n)
          return false
        }
        if (ts.isBlock(n)) {
          let live = true
          for (const s of n.statements) {
            if (live) live = flow(s)
            else skipped(s)
          }
          return live
        }
        if (ts.isIfStatement(n)) {
          const test = value(n.expression)
          if (test !== undefined) {
            const selected = test ? n.thenStatement : n.elseStatement
            const other = test ? n.elseStatement : n.thenStatement
            if (other) skipped(other)
            return selected ? flow(selected) : true
          }
          const left = flow(n.thenStatement),
            right = n.elseStatement ? flow(n.elseStatement) : true
          return left || right
        }
        // Unsupported control flow may contain returns; never treat it as inert.
        if (!ts.isVariableStatement(n) && !ts.isFunctionDeclaration(n) && !ts.isExpressionStatement(n) && !ts.isEmptyStatement(n)) {
          const scan = (child: ts.Node) => {
            if (ts.isReturnStatement(child)) candidates.push(child)
            else if (!ts.isFunctionLike(child)) ts.forEachChild(child, scan)
          }
          scan(n)
        }
        return true
      }
      const fallsThrough = flow(body)
      if (candidates.length === 1 && !fallsThrough) roots = candidates[0].expression ? [candidates[0].expression] : []
      else for (const candidate of candidates) warn("competing-return", at(candidate))
    } else roots = [body]
  } else if (owner) roots = [owner]
  else if (!defaults.length && !named.length)
    roots = file.statements
      .filter(ts.isExpressionStatement)
      .filter((s) => !ts.isStringLiteral(s.expression))
      .map((s) => s.expression)
  else for (const candidate of [...defaults, ...named]) warn("competing-return", at(candidate))
  const resolve = (n: ts.Node): ts.Node[] | undefined => {
    if (ts.isParenthesizedExpression(n)) return [n.expression]
    if (n.kind === ts.SyntaxKind.NullKeyword || n.kind === ts.SyntaxKind.FalseKeyword || n.kind === ts.SyntaxKind.TrueKeyword) return []
    if (ts.isJsxExpression(n) && !n.expression) return [] // comments
    const e = unwrap(ts.isJsxExpression(n) ? n.expression! : n)
    if (ts.isJsxExpression(n) && ts.isStringLiteral(e)) return [e]
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const test = value(e.left)
      if (test !== undefined) {
        if (!test) {
          const panel = unwrap(e.right),
            row = n.parent
          const attr = (el: ts.JsxElement, name: string) => {
            const p = el.openingElement.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(file) === name)
            return p && ts.isJsxAttribute(p) ? p.initializer : undefined
          }
          if (ts.isJsxElement(panel) && ts.isJsxElement(row)) {
            const role = attr(panel, "role"),
              id = attr(panel, "id")
            const controller = row.children.some((c) => {
              if (!ts.isJsxElement(c) || c.openingElement.tagName.getText(file) !== "button") return false
              const controls = attr(c, "aria-controls"),
                expanded = attr(c, "aria-expanded")
              return (
                id &&
                ts.isStringLiteral(id) &&
                controls &&
                ts.isStringLiteral(controls) &&
                controls.text === id.text &&
                expanded &&
                ts.isJsxExpression(expanded) &&
                expanded.expression?.getText(file) === e.left.getText(file)
              )
            })
            if (role && ts.isStringLiteral(role) && role.text === "region" && controller) {
              warn("static-expansion", at(n))
              return [panel]
            }
          }
          warn("hidden-navigation", at(n))
        }
        return test ? [unwrap(e.right)] : []
      }
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      const test = value(e.left)
      if (test !== undefined) return [unwrap(test ? e.left : e.right)]
    }
    if (ts.isConditionalExpression(e)) {
      const test = value(e.condition)
      if (test !== undefined) {
        warn("skipped-branch", at(test ? e.whenFalse : e.whenTrue))
        return [unwrap(test ? e.whenTrue : e.whenFalse)]
      }
    }
    return undefined
  }
  // Caption evidence only: a label prop adjacent to a control, or a direct
  // const object array whose destructured literal label is displayed in a label.
  const captions = (n: ts.Node): TreeNode[] | undefined => {
    const text = (s: ts.StringLiteral): TreeNode => ({ kind: "text", value: ts.isJsxAttribute(s.parent) ? decode(s.text) : s.text, range: at(s) })
    if (ts.isJsxElement(n) && !suppressed(n.openingElement.tagName.getText(file))) {
      const label = n.openingElement.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(file) === "label")
      if (label && ts.isJsxAttribute(label) && label.initializer && ts.isStringLiteral(label.initializer) &&
        n.children.some((c) =>
          (ts.isJsxElement(c) ? c.openingElement : ts.isJsxSelfClosingElement(c) ? c : undefined)?.tagName.getText(file).match(/^(input|textarea|select)$/)
        ))
        return [text(label.initializer)]
    }
    if (!ts.isJsxExpression(n) || !n.expression || !ts.isCallExpression(n.expression)) return undefined
    const call = n.expression,
      access = call.expression,
      callback = call.arguments[0]
    if (
      !ts.isPropertyAccessExpression(access) ||
      access.name.text !== "map" ||
      !ts.isIdentifier(access.expression) ||
      call.arguments.length !== 1 ||
      !callback ||
      !ts.isArrowFunction(callback)
    )
      return undefined
    const parameter = callback.parameters[0]
    if (!parameter || !ts.isObjectBindingPattern(parameter.name)) return undefined
    const binding = parameter.name.elements.find((b) => (b.propertyName ?? b.name).getText(file) === "label")
    if (!binding || !ts.isIdentifier(binding.name)) return undefined
    let displayed = false
    const inspect = (child: ts.Node, inLabel = false) => {
      if (ts.isJsxElement(child) && suppressed(child.openingElement.tagName.getText(file))) return
      const selected = resolve(child)
      if (selected) { for (const c of selected) inspect(c, inLabel); return }
      if (ts.isJsxElement(child) && child.openingElement.tagName.getText(file) === "label") inLabel = true
      const expression = ts.isJsxExpression(child) && child.expression ? unwrap(child.expression) : child
      if (inLabel && ts.isIdentifier(expression) && symbol(expression) === symbol(binding.name))
        displayed = true
      if (ts.isJsxElement(child) && /^[a-z][a-z0-9-]*$/.test(child.openingElement.tagName.getText(file)) || ts.isJsxFragment(child))
        for (const c of child.children) inspect(c, inLabel)
    }
    const body = callback.body
    if (ts.isBlock(body) && body.statements.some(s => !ts.isVariableStatement(s) && !ts.isReturnStatement(s))) return undefined
    const returns = ts.isBlock(body) ? body.statements.filter(ts.isReturnStatement) : []
    const rendered = ts.isBlock(body) ? (returns.length === 1 ? returns[0].expression : undefined) : body
    if (!rendered) return undefined
    inspect(rendered)
    if (!displayed) return undefined
    const declaration = checker.getSymbolAtLocation(access.expression)?.valueDeclaration
    if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) || !declaration.initializer || !ts.isArrayLiteralExpression(declaration.initializer)) return undefined
    const labels = declaration.initializer.elements.map((e) => {
      const keys = new Set<string>()
      return ts.isObjectLiteralExpression(e) && e.properties.every((p) =>
        ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) &&
        !keys.has(p.name.text) && !!keys.add(p.name.text)
      ) ? e.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(file) === "label") : undefined
    })
    if (!labels.length || !labels.every((p) => p && ts.isPropertyAssignment(p) && ts.isStringLiteral(p.initializer))) return undefined
    return labels.map((p) => text((p as ts.PropertyAssignment).initializer as ts.StringLiteral))
  }
  return { roots, resolve, captions, scope: owner, checker, conflicts }
}
export function finishInitial(tree: BlockTree, warn: Warn) {
  const roots = tree.roots.filter((n) => n.kind !== "text" || n.value.trim())
  const first = roots[0]
  for (const extra of roots.slice(1)) warn("extra-section", extra.range)
  tree.stylesheets = tree.stylesheets.filter((s) => !roots.slice(1).some((n) => s.range.start >= n.range.start && s.range.end <= n.range.end))
  tree.roots = first
    ? first.kind === "element" && first.tag === "section"
      ? [first]
      : [{ kind: "element", tag: "section", attrs: [], children: [first], range: first.range, implied: true }]
    : []
}
