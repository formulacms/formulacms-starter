import ts from "typescript"
import type { Span } from "./tree"
export type Bindings = Map<ts.Symbol, readonly ts.Node[]>
const unwrap = (n: ts.Node): ts.Node => ts.isParenthesizedExpression(n) ? unwrap(n.expression) : n
const jsx = (n: ts.Node) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)
/** Original nodes only. This resolver never loads or runs the pasted module. */
export function localDefinitions(file: ts.SourceFile, checker: ts.TypeChecker, conflicts: readonly ts.Diagnostic[], warn: (code: string, at: Span) => void, fold: (text: string) => string) {
  const at = (n: ts.Node): Span => ({ start: n.getStart(file), end: n.end })
  const symbol = (n: ts.Node) => checker.getSymbolAtLocation(n)
  const declaration = (n: ts.Node) => {
    const declarations = symbol(n)?.declarations
    const d = declarations?.length === 1 ? declarations[0] : undefined
    return d && !conflicts.some(c => c.start !== undefined && c.start >= d.getStart(file) && c.start < d.end) ? d : undefined
  }
  const direct = (fn: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction) => {
    if (!fn.body || fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) || fn.asteriskToken) return undefined
    if (!ts.isBlock(fn.body)) return jsx(unwrap(fn.body)) ? unwrap(fn.body) : undefined
    // Helpers may have one direct return only; statements/defaults are never executed.
    if (fn.body.statements.length !== 1 || !ts.isReturnStatement(fn.body.statements[0])) return undefined
    const e = fn.body.statements[0].expression
    return e && jsx(unwrap(e)) ? unwrap(e) : undefined
  }
  const constant = (d: ts.Node) => ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) &&
    !!(d.parent.flags & ts.NodeFlags.Const) && ts.isVariableStatement(d.parent.parent) &&
    ts.isSourceFile(d.parent.parent.parent)
  const damaged = (n: ts.Node) => (file as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] })
    .parseDiagnostics.some(d => d.start >= n.getStart(file) && d.start <= n.end)
  const bound = (n: ts.Node, bindings: Bindings): readonly ts.Node[] | undefined => {
    n = unwrap(ts.isJsxExpression(n) && n.expression ? n.expression : n)
    if (ts.isIdentifier(n)) {
      const s = symbol(n)
      return s ? bindings.get(s) : undefined
    }
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const d = declaration(n.expression)
      if (d && ts.isParameter(d) && ts.isIdentifier(d.name)) {
        const s = symbol(d.name)
        const props = s && bindings.get(s)
        const attr = props?.find(p => ts.isJsxAttribute(p) && p.name.getText(file) === n.name.text)
        if (attr && ts.isJsxAttribute(attr) && attr.initializer)
          return [ts.isJsxExpression(attr.initializer) && attr.initializer.expression ? attr.initializer.expression : attr.initializer]
        const children = props?.filter(p => !ts.isJsxAttribute(p))
        if (children?.length && n.name.text === "children") return children
      }
    }
    return undefined
  }
  const read = (n: ts.Node, bindings: Bindings): { binding: Span; path: string[] } | undefined => {
    const path: string[] = []
    while (ts.isPropertyAccessExpression(n)) { path.unshift(n.name.text); n = n.expression }
    const d = ts.isIdentifier(n) ? declaration(n) : undefined
    if (d && ts.isParameter(d) && bindings.has(symbol(n)!)) return undefined
    const substituted = bound(n, bindings)
    if (substituted) {
      if (substituted.length !== 1) return undefined
      const caller = read(substituted[0], new Map())
      return caller ? { binding: caller.binding, path: [...caller.path, ...path] } : undefined
    }
    if (!ts.isIdentifier(n)) return undefined
    // Reads identify a caller binding, never an imported/indirect component or function.
    if (!d || !(ts.isParameter(d) || ts.isBindingElement(d)) ||
      (ts.isBindingElement(d) && ts.isParameter(d.parent.parent))) return undefined
    return { binding: at(d.name), path }
  }
  const native = (n: ts.Node) => {
    const d = declaration(n)
    if (!d || !ts.isImportClause(d) || d.isTypeOnly || !ts.isImportDeclaration(d.parent) ||
      !ts.isStringLiteral(d.parent.moduleSpecifier)) return undefined
    return d.parent.moduleSpecifier.text === "next/link" ? "a" : d.parent.moduleSpecifier.text === "next/image" ? "img" : undefined
  }
  const hook = (n: ts.Node, visited = new Set<ts.Node>()): boolean => {
    if (visited.has(n)) return false
    visited.add(n)
    if (ts.isIdentifier(n) && /^(use$|use[A-Z0-9])/.test(n.text)) return true
    const d = declaration(n)
    if (d && ts.isImportSpecifier(d)) return /^(use$|use[A-Z0-9])/.test((d.propertyName ?? d.name).text)
    if (d && ts.isBindingElement(d)) return /^(use$|use[A-Z0-9])/.test((d.propertyName ?? d.name).getText(file))
    if (d && ts.isVariableDeclaration(d) && d.initializer) return hook(d.initializer, visited)
    return ts.isPropertyAccessExpression(n) && /^(use$|use[A-Z0-9])/.test(n.name.text)
  }
  const hasHook = (n: ts.Node): boolean => {
    if (ts.isCallExpression(n) && hook(n.expression)) return true
    let found = false
    ts.forEachChild(n, c => { if (hasHook(c)) found = true })
    return found
  }
  const resolveLocal = (n: ts.Node): { body: ts.Node; bindings: Bindings } | undefined => {
    const element = ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : undefined
    const name = opening?.tagName ?? (ts.isJsxExpression(n) ? n.expression : n)
    if (!name || !ts.isIdentifier(name)) return undefined
    const d = declaration(name)
    if (!d || damaged(d)) return undefined
    let target: ts.Node = d
    if (constant(d) && ts.isVariableDeclaration(d) && d.initializer) target = unwrap(d.initializer)
    else if (!ts.isFunctionDeclaration(d) || !ts.isSourceFile(d.parent)) return undefined
    const bindings: Bindings = new Map()
    if (!element) return jsx(target) && !hasHook(target) ? { body: target, bindings } : undefined
    if (!(ts.isFunctionDeclaration(target) || ts.isFunctionExpression(target) || ts.isArrowFunction(target))) return undefined
    const body = direct(target)
    if (!body || hasHook(target) || target.parameters.length > 1) return undefined
    const attributes = opening!.attributes.properties
    if (attributes.some(p => !ts.isJsxAttribute(p))) {
      attributes.filter(ts.isJsxSpreadAttribute).forEach(p => warn("not-yet-supported", at(p)))
      return undefined
    }
    if (new Set(attributes.map(p => p.name?.getText(file))).size !== attributes.length) return undefined
    const children = ts.isJsxElement(n) ? n.children.filter(child => ts.isJsxText(child)
      ? !!fold(file.text.slice(child.pos, child.end))
      : !ts.isJsxExpression(child) || !!child.expression) : []
    // Both parameter forms consume only effective caller props, using original nodes.
    const props = [...attributes.filter(p => ts.isJsxAttribute(p) &&
      !["key", "ref"].includes(p.name.getText(file)) && !(children.length && p.name.getText(file) === "children")), ...children]
    const parameter = target.parameters[0]
    if (parameter) {
      if (parameter.initializer || parameter.dotDotDotToken) return undefined
      if (ts.isIdentifier(parameter.name)) {
        const s = symbol(parameter.name)
        if (s) bindings.set(s, props)
      } else if (ts.isObjectBindingPattern(parameter.name)) {
        for (const b of parameter.name.elements) {
          if (!ts.isIdentifier(b.name) || b.initializer || b.dotDotDotToken || (b.propertyName && !ts.isIdentifier(b.propertyName))) return undefined
          const key = (b.propertyName ?? b.name).getText(file), s = symbol(b.name)
          const p = props.find(p => ts.isJsxAttribute(p) && p.name.getText(file) === key)
          const init = p && ts.isJsxAttribute(p) ? p.initializer : undefined
          const values = key === "children" && !p ? props.filter(p => !ts.isJsxAttribute(p)) : init ?
            [ts.isJsxExpression(init) && init.expression ? init.expression : init] : []
          if (s && values.length) bindings.set(s, values)
        }
      } else return undefined
    }
    return { body, bindings }
  }
  // Reach only direct inline map JSX and its enclosing length > 0 guard.
  const structural = (n: ts.Node): ts.Node | undefined => {
    n = unwrap(ts.isJsxExpression(n) && n.expression ? n.expression : n)
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const left = n.left
      if (ts.isBinaryExpression(left) && left.operatorToken.kind === ts.SyntaxKind.GreaterThanToken &&
        ts.isNumericLiteral(left.right) && left.right.text === "0" && ts.isPropertyAccessExpression(left.left) &&
        left.left.name.text === "length" && ts.isIdentifier(left.left.expression) && jsx(unwrap(n.right))) {
        const list = symbol(left.left.expression)
        const contains = (c: ts.Node): boolean => {
          c = unwrap(ts.isJsxExpression(c) && c.expression ? c.expression : c)
          if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) &&
            symbol(c.expression.expression) === list && structural(c)) return true
          return (ts.isJsxElement(c) || ts.isJsxFragment(c)) && c.children.some(contains)
        }
        if (list && contains(n.right)) { warn("unresolved-list-guard", at(n)); return unwrap(n.right) }
      }
      return undefined
    }
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.name.text !== "map" ||
      !ts.isIdentifier(n.expression.expression) || n.arguments.length !== 1) return undefined
    const fn = n.arguments[0]
    if (!ts.isArrowFunction(fn) || fn.parameters.length < 1 || fn.parameters.some(p => !ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken)) return undefined
    let body: ts.Node = fn.body
    if (ts.isBlock(body)) {
      if (body.statements.some(s => !ts.isVariableStatement(s) && !ts.isReturnStatement(s))) return undefined
      const returns = body.statements.filter(ts.isReturnStatement)
      if (returns.length !== 1 || !returns[0].expression || body.statements.at(-1) !== returns[0]) return undefined
      body = returns[0].expression
    }
    body = unwrap(body)
    const helper = (c: ts.Node): boolean => !!resolveLocal(c) ||
      ((ts.isJsxElement(c) || ts.isJsxFragment(c)) && c.children.some(helper))
    if (!jsx(body) || !helper(body)) return undefined
    warn("unresolved-list", at(n))
    return body
  }
  return { bound, read, native, resolveLocal, structural }
}
