import { posix } from "node:path"
import ts from "typescript"

/**
 * Imports of a copied file. The first-copy step writes each file of mother
 * into `site/`, so a relative import that leaves the file's folder must keep
 * pointing at the same module. It becomes the `@/` form from the project root,
 * and a module that is itself copied points at its copy.
 */

export type ModuleReference = { specifier: string; start: number; end: number }

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

/**
 * Every module name written as a plain string: `import`, `export ... from`,
 * side-effect imports, `import()`, `require()` and `import type`. `start` and
 * `end` cover the text inside the quotes, so the quote style never changes.
 */
export function listModuleReferences(path: string, source: string): ModuleReference[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind(path))
  const found: ModuleReference[] = []
  function add(node: ts.Node | undefined) {
    if (node && ts.isStringLiteralLike(node)) found.push({ specifier: node.text, start: node.getStart(file) + 1, end: node.getEnd() - 1 })
  }
  function visit(node: ts.Node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) add(node.moduleSpecifier)
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression)
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    else if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) add(node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found.sort((a, b) => a.start - b.start)
}

export function isRelativeSpecifier(specifier: string): boolean {
  return specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../")
}

/** The module a specifier names, in the `@/path` form, or `undefined` for a package. */
export function resolveToRootModule(fromFile: string, specifier: string): string | undefined {
  if (isRelativeSpecifier(specifier)) return `@/${posix.normalize(posix.join(posix.dirname(fromFile), specifier))}`
  return specifier.startsWith("@/") ? `@/${posix.normalize(specifier.slice(2))}` : undefined
}

export function stripScriptExtension(path: string): string {
  return path.replace(/\.(?:d\.ts|[cm]?[jt]s|[jt]sx)$/, "")
}

/**
 * Rewrite the imports of `source`, which lives at `fromFile` (a project path).
 * `renames` maps an `@/` module (no extension) to the `@/` module that
 * replaces it. A relative path that climbs out of the project is an error.
 */
export function rewriteImports(source: string, fromFile: string, renames: Readonly<Record<string, string>> = {}): string {
  let result = source
  for (const reference of [...listModuleReferences(fromFile, source)].reverse()) {
    const resolved = resolveToRootModule(fromFile, reference.specifier)
    if (resolved === undefined) continue
    if (resolved.startsWith("@/..")) throw new Error(`${fromFile} imports "${reference.specifier}", which leaves the project.`)
    const next = renames[resolved] ?? renames[stripScriptExtension(resolved)] ?? resolved
    if (next === reference.specifier) continue
    result = `${result.slice(0, reference.start)}${next}${result.slice(reference.end)}`
  }
  return result
}
