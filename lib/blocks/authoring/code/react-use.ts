import ts from "typescript"
import { fold, isJsx, transparent } from "./react-source"

export type Tag = ts.JsxElement | ts.JsxSelfClosingElement
export type Component = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction
/** Where a name comes from, and its name there: "default", or "*" for all of it. */
export type Imports = Map<string, { source: string; name: string }>

export const isTag = (node: ts.Node): node is Tag => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
export const openingOf = (tag: Tag) => ts.isJsxElement(tag) ? tag.openingElement : tag
/** What a tag holds, without the line breaks and the comments that React does not draw. */
export const childrenOf = (tag: Tag | ts.JsxFragment): readonly ts.Node[] => ts.isJsxSelfClosingElement(tag) ? []
  : tag.children.filter(child => ts.isJsxText(child) ? fold(child.text) : !ts.isJsxExpression(child) || child.expression)
export const isComponent = (node?: ts.Node): node is Component =>
  !!node && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))
export const isBinary = (node: ts.Node, kind: ts.SyntaxKind): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === kind
export const isAssignment = (node: ts.Node): node is ts.BinaryExpression => ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
/** `one++` and `--one`. */
export const isStep = (node: ts.Node) => ts.isPostfixUnaryExpression(node) ||
  (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken))
const holdsJsx = (node: ts.Node): boolean => isJsx(node) || !!ts.forEachChild(node, holdsJsx)
/** Nothing, or a comment in braces, which TypeScript reads as an empty block. */
export const isEmpty = (one: ts.Statement) => ts.isEmptyStatement(one) || (ts.isBlock(one) && !one.statements.length)
/** The name that a component or a value is declared with. */
export const nameOf = (node: ts.Node) => isComponent(node) && node.name ? node.name.text
  : ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : undefined

/** Parsed, with the first place that TypeScript cannot read. `parseDiagnostics` is not in its public type. */
export function parsed(text: string) {
  const file = ts.createSourceFile("paste.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  return { file, broken: (file as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics[0] }
}

/**
 * The lines that use a section. Several tags below each other are no file, but a fragment holds them. `before`: how many letters stand
 * above. The sign in front keeps the first tag from starting in those letters.
 */
export function parsedUse(use: string, before = 0) {
  const above = " ".repeat(before)
  const [lines, tags] = [parsed(`${above}; ${use}`), parsed(`${above}<>${use}</>`)]
  return lines.broken && !tags.broken ? tags : lines
}

export function importsOf(file: ts.SourceFile): Imports {
  const imports: Imports = new Map()
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const { importClause: clause, moduleSpecifier } = statement
    const source = (moduleSpecifier as ts.StringLiteral).text
    if (clause?.name) imports.set(clause.name.text, { source, name: "default" })
    const names = clause?.namedBindings
    if (names && ts.isNamespaceImport(names)) imports.set(names.name.text, { source, name: "*" })
    else names?.elements.forEach(({ name, propertyName }) => imports.set(name.text, { source, name: (propertyName ?? name).text }))
  }
  return imports
}

/** The names that a statement declares. */
const declaredBy = (one: ts.Statement): string[] => ts.isVariableStatement(one) ? one.declarationList.declarations.flatMap(({ name }) => ts.isIdentifier(name) ? [name.text] : [])
  : ((ts.isFunctionDeclaration(one) && one.body) || ts.isClassDeclaration(one)) && one.name ? [one.name.text] : []
const marked = (one: ts.Statement, wanted: ts.SyntaxKind) => ts.canHaveModifiers(one) && !!ts.getModifiers(one)?.some(({ kind }) => kind === wanted)
const statementOf = (node: ts.Node): ts.Statement => ts.isSourceFile(node.parent) ? node as ts.Statement : statementOf(node.parent)
/** This statement and those of its file that it needs, directly or through another one. */
function neededBy(from: ts.Statement, { statements }: ts.SourceFile): Set<ts.Statement> {
  const found = new Set([from])
  const own = new Map(statements.flatMap(one => declaredBy(one).map(name => [name, one] as const)))
  const visit = (node: ts.Node) => {
    const one = isRead(node) && own.get(node.text)
    if (one) found.add(one)
    ts.forEachChild(node, visit)
  }
  // The set grows while it is read.
  for (const one of found) visit(one)
  return found
}
/** Declares a component with content. */
const isPart = (one: ts.Statement) => ts.isVariableStatement(one) ? one.declarationList.declarations.some(({ name, initializer: value }) => ts.isIdentifier(name) &&
    /^[A-Z]/.test(name.text) && value && !ts.isObjectLiteralExpression(transparent(value)) && !ts.isArrayLiteralExpression(transparent(value)) && holdsJsx(value))
  : (ts.isFunctionDeclaration(one) || ts.isClassDeclaration(one)) && /^[A-Z]/.test(one.name?.text ?? "Default") && holdsJsx(one)

/** Where a second file begins in one text: a file declares a name once and has one default. */
export function repeated({ statements }: ts.SourceFile): ts.Statement | undefined {
  const once = new Set<string>()
  return statements.find(one => {
    const isDefault = ts.isExportAssignment(one) || marked(one, ts.SyntaxKind.DefaultKeyword) || (ts.isExpressionStatement(one) && isJsx(transparent(one.expression)))
    const names = [...declaredBy(one), ...(isDefault ? ["export default"] : [])]
    return names.some(name => once.has(name)) || void names.forEach(name => once.add(name))
  })
}
/** A component with content that the section does not draw: a section of its own. */
export function unused(section: ts.Node, file: ts.SourceFile): ts.Statement | undefined {
  const needed = neededBy(statementOf(section), file)
  return file.statements.find(one => isPart(one) && !needed.has(one))
}
/**
 * What stands beside the use of a section and draws something of its own. A page around the use is only the place of use: what else
 * it shows is no part of the section.
 */
export function besideUse(use: Tag | undefined, page: ts.SourceFile): ts.Node | undefined {
  const around = new Set<ts.Node>()
  for (let node: ts.Node | undefined = use; node; node = node.parent) around.add(node)
  const draws = (node: ts.Node) => isJsx(node) || (ts.isJsxText(node) && !!node.text.trim()) || (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) &&
    !!node.expression && !(ts.isStringLiteralLike(node.expression) && !node.expression.text.trim()))
  const find = (node: ts.Node): ts.Node | undefined => node === use ? undefined : draws(node) && !around.has(node) ? node : ts.forEachChild(node, find)
  const isLoose = (one: ts.Statement) => ts.isBlock(one) || (ts.isExpressionStatement(one) && (around.has(one) || !ts.isCallExpression(transparent(one.expression))))
  const placed = page.statements.find(one => around.has(one))
  const needed = placed ? isLoose(placed) && neededBy(placed, page) : new Set()
  for (const one of page.statements) {
    const more = isLoose(one) ? find(one) : needed && !needed.has(one) && isPart(one) && one
    if (more) return more
  }
}

/**
 * The tags of a page that may draw a section: with its name `own`, there or where they are imported from, else (it has
 * none) the tags that stand alone. `sure`: there is one, and nothing says that it is another component: it is no part
 * of a larger import, and the page neither declares its name nor imports another one under it.
 */
export function usesOf(own: string | undefined, page: ts.SourceFile, imports: Imports): { name: string; tags: Tag[]; sure: boolean } {
  const tags: Tag[] = []
  const declared = new Set<string | undefined>()
  const alone = (node: ts.Node): boolean => ts.isSourceFile(node) || ((ts.isJsxFragment(node) || ts.isExpressionStatement(node) || ts.isParenthesizedExpression(node)) && alone(node.parent))
  const visit = (node: ts.Node) => {
    if (isTag(node)) tags.push(node)
    if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) declared.add(node.name?.text)
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) declared.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(page)
  // From the parsed name: a space or a comment can stand in its letters.
  const partsOf = (name: ts.Node): string[] => ts.isPropertyAccessExpression(name) ? [...partsOf(name.expression), name.name.text] : [name.getText(page)]
  const nameAt = (tag: Tag) => partsOf(openingOf(tag).tagName).join(".")
  if (!own) {
    const found = tags.filter(tag => /^[A-Z]/.test(nameAt(tag)) && alone(tag.parent))
    return { name: "", tags: found, sure: found.length === 1 }
  }
  const isOwn = (name: string, source = "") => name === own || (name === "default" && source.split("/").at(-1)!.replace(/\.[jt]sx?$/, "") === own)
  const found = tags.filter(tag => {
    const [first, ...rest] = nameAt(tag).split(".")
    const from = imports.get(first!)
    // An import by name says which component it is, whatever the page calls it.
    if (from && !rest.length && !/^(?:default|\*)$/.test(from.name)) return isOwn(from.name)
    return isOwn(rest.at(-1) ?? first!, from?.source) || (!!from && !rest.length && isOwn(from.name, from.source))
  })
  const name = found[0] ? nameAt(found[0]) : ""
  const from = imports.get(name)
  return { name: own, tags: found, sure: found.length === 1 && !name.includes(".") && !declared.has(name) && (!from || from.name === "default" || from.name === own) }
}

/** `at` stands inside a part that has a sign at its end, so the text above `at` is not complete. */
const isInside = (node: ts.Node, at: number): boolean => !!ts.forEachChild(node, one => one.pos < at && at < one.end && (isInside(one, at) ||
  ((ts.isBlock(one) || isJsx(one) || ts.isParenthesizedExpression(one) || ts.isArrayLiteralExpression(one) || ts.isObjectLiteralExpression(one)) && one.getStart() < at)))
/**
 * One text with a section and, below it, the lines that draw it: a tag, or the page with its imports. Blanks stand for the section above
 * its use, so every place is a place of the text. Without such lines all of it is the section: nothing is cut away without a word.
 */
export function splitUse(text: string): { code: string; use: string } {
  const whole = { code: text, use: "" }
  try {
    const all = parsed(text).file
    for (const { index } of text.matchAll(/^(?=[ \t]*(?:<[A-Za-z>]|import\b|["']use client|\{?\/[*/]))/gm)) {
      const code = text.slice(0, index)
      if (!/^[ \t]*export\b/m.test(code) || isInside(all, index)) continue
      const head = parsed(code)
      if (head.broken) continue
      const { file, broken } = parsedUse(text.slice(index))
      const first = file.statements.find(one => !isEmpty(one))
      if (broken || !first || !(ts.isImportDeclaration(first) || (ts.isExpressionStatement(first) && (ts.isStringLiteral(first.expression) || isJsx(first.expression))))) continue
      const own = head.file.statements.flatMap((one): (string | undefined)[] => ts.isExportAssignment(one) ? [ts.isIdentifier(one.expression) ? one.expression.text : undefined]
        : ts.isExportDeclaration(one) ? one.exportClause && ts.isNamedExports(one.exportClause) ? one.exportClause.elements.map(({ name, propertyName }) => (name.text === "default" ? propertyName : name)?.text) : []
        : !marked(one, ts.SyntaxKind.ExportKeyword) ? [] : ts.isFunctionDeclaration(one) && !one.name ? [undefined] : declaredBy(one))
      const imports = importsOf(file)
      const uses = new Set(own.flatMap(name => usesOf(name, file, imports).tags).map(statementOf))
      // What these lines export, or declare without a use of the section, is a second section when it does not draw the first one.
      const others = file.statements.filter(one => ts.isExportAssignment(one) || ts.isExportDeclaration(one) || marked(one, ts.SyntaxKind.ExportKeyword) || (!uses.size && isPart(one)))
      if (others.every(one => [...neededBy(one, file)].some(needed => uses.has(needed)))) return { code, use: code.replace(/[^\r\n]/g, " ") + text.slice(index) }
    }
  } catch (error) {
    // Too many tags in tags for the parser: the reader names that limit.
    if (!(error instanceof RangeError)) throw error
  }
  return whole
}

/** A name that is read here, not declared and not the name of a field or an attribute. */
export function isRead(node: ts.Node): node is ts.Identifier {
  const { parent } = node
  return ts.isIdentifier(node) && !(ts.isBindingElement(parent) && parent.initializer !== node) &&
    !((ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent) || ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.name === node)
}

/** The values that a component draws and that only its place of use can give: no default, no `??`. A handler draws nothing. */
export function valuesAsked({ parameters: [props], body }: Component, text: (node: ts.Node) => string): { name: string; node: ts.Node }[] {
  const reads: ts.Identifier[] = []
  const asked = new Map<string, ts.Node>()
  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node) || (ts.isJsxAttribute(node) && /^(?:on[A-Z].*|key|ref)$/.test(text(node.name)))) return
    if (isComponent(node) && (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node.parent)) && !holdsJsx(node)) return
    if (isRead(node)) reads.push(node)
    ts.forEachChild(node, visit)
  }
  const add = (name: string, node: ts.Node, read = node) => {
    if (!asked.has(name) && !(isBinary(read.parent, ts.SyntaxKind.QuestionQuestionToken) && read.parent.left === read)) asked.set(name, node)
  }
  const ask = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) for (const read of reads.filter(one => one.text === name.text)) {
      const { parent } = read
      if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) ask(parent.name)
      else if (ts.isPropertyAccessExpression(parent)) add(parent.name.text, parent)
      else add(name.text, read)
    } else for (const one of name.elements) {
      if (ts.isOmittedExpression(one) || one.initializer) continue
      const { name: own, propertyName = own } = one
      if (!ts.isIdentifier(own)) add(text(propertyName), one)
      else reads.filter(read => read.text === own.text).forEach(read => add(text(propertyName), one, read))
    }
  }
  if (body) visit(body)
  if (props) ask(props.name)
  return [...asked].map(([name, node]) => ({ name, node }))
}
