// Release 0.5.6 (B1156): Delete changes the generated block files. When that change reaches a client file that a
// server file imports, Next.js loads the page again, unless a file on the way exports only components
// (https://nextjs.org/docs/architecture/fast-refresh). The window "Deleting ..." was lost that way.
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import ts from "typescript"
import { expect, test } from "vitest"

const ROOT = process.cwd()
const ADMIN = "app/(core)/admin/(authenticated)"
const GENERATED = ["lib/blocks/builder.ts", "convex/lib/blocks/index.ts"].map((path) => join(ROOT, path))

function read(file: string) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)
  const imports: string[] = []
  const names: string[] = []
  for (const node of source.statements) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node
      const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause
      const typesOnly = clause?.isTypeOnly || (named && (ts.isNamedImports(named) || ts.isNamedExports(named)) &&
        !(ts.isImportDeclaration(node) && node.importClause?.name) && named.elements.every((item) => item.isTypeOnly))
      if (!typesOnly) imports.push((node.moduleSpecifier as ts.StringLiteral).text)
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly)
      names.push(...(node.exportClause && ts.isNamedExports(node.exportClause)
        ? node.exportClause.elements.filter((item) => !item.isTypeOnly).map((item) => item.name.text) : ["*"]))
    else if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isVariableStatement(node)) names.push(...node.declarationList.declarations.map((item) => item.name.getText()))
      else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) names.push(node.name?.text ?? "*")
    }
  }
  const files = imports.flatMap((path) => {
    const base = path.startsWith("@/") ? join(ROOT, path.slice(2)) : path.startsWith(".") ? resolve(dirname(file), path) : null
    const found = base && [".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find(existsSync)
    return found ? [found] : []
  })
  const first = source.statements[0]
  const directive = first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) ? first.expression.text : ""
  return { files, directive, onlyComponents: names.length > 0 && names.every((name) => /^[A-Z][A-Za-z0-9]*[a-z]/.test(name)) }
}

/** The way from a client file to the generated files on which no file takes the change itself. */
function wayTo(file: string, seen = new Set<string>()): string[] | null {
  if (GENERATED.includes(file)) return [file]
  if (seen.has(file)) return null
  seen.add(file)
  const { files, directive, onlyComponents } = read(file)
  if (onlyComponents || directive === "use server") return null
  for (const next of files) {
    const way = wayTo(next, seen)
    if (way) return [file, ...way]
  }
  return null
}

/** The client files that the server files of a page import. */
function clientFiles(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return []
  seen.add(file)
  const { files, directive } = read(file)
  if (directive) return directive === "use client" ? [file] : []
  return files.flatMap((next) => clientFiles(next, seen))
}

test.each(["blocks/[type]", "blocks", "blocks/create", "pages/[id]"])(
  "a change of the block files does not load the page %s again", (page) => {
    const entries = clientFiles(join(ROOT, ADMIN, page, "page.tsx"))
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.map((file) => wayTo(file)?.map((path) => path.slice(ROOT.length + 1))).filter(Boolean)).toEqual([])
  })
