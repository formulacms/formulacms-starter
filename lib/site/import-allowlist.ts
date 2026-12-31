import { posix } from "node:path"
import ts from "typescript"
import { fromCamel } from "../blocks/authoring/naming"
import { HEAVY_INTERACTION_PACKAGES } from "../blocks/authoring/renderer-safety"
import allowedModules from "./import-allowlist.json"

/**
 * The one list of what a file under `site/` may import (ownership boundary
 * design, section 6). Three readers use it: the first-copy step (C2) for each
 * staged copy, the site check in `check-factories` (C5b) and the ESLint rule
 * for `site/**` (C5b, which reads `import-allowlist.json` directly). This file only reads source text. It never imports
 * `scripts/starter/**`, and nothing that Convex bundles may import it.
 *
 * A file under `site/` may import:
 * - relative paths that stay inside `site/`, and `@/site/...`;
 * - `react`, `next/*`, `node:*` and npm packages. Only a `renderer.tsx` may not
 *   import the animation, carousel and 3D packages that the block quality rules
 *   refuse there: they belong in a client part;
 * - the formulacms modules in ALLOWED_MOTHER_MODULES, written with `@/`.
 *
 * Test files are outside the list: a file under `site/`
 * whose name is one of `TEST_FILE_PATTERNS` is not checked, because C3d leaves
 * it out of the site's build. So that a test file is no way around the list, a
 * file that is not a test file may not import one.
 */

/**
 * `behaviour`: logic only. A mother test (`allowlist-class-check.node.test.ts`)
 * fails when the module carries a class name or visitor text.
 * `frozen`: formulacms keeps it unchanged and checks its HTML (design sections
 * 10 and 11); no class check applies.
 */
export type AllowedModuleKind = "behaviour" | "frozen"

export interface AllowedMotherModule {
  /** Module path from the project root, without extension, for example `lib/blocks/links`. */
  readonly path: string
  readonly kind: AllowedModuleKind
  /** Why a site file needs it, in one line. */
  readonly reason: string
}

/**
 * The list data lives in `import-allowlist.json`, because `eslint.config.mjs`
 * cannot import TypeScript and must read the same list (C5b). Each entry has a
 * `reason`. `components/block-kit` and the three `components/blocks/*` entries
 * are `frozen` and hold look until L1a (the split) and L2a (the Page copy)
 * replace them.
 */
export const ALLOWED_MOTHER_MODULES: readonly AllowedMotherModule[] = allowedModules.modules as readonly AllowedMotherModule[]

/**
 * The names of test files, as file name patterns (`*` is any run of characters
 * in one name). They are the test patterns that `tsconfig.build.json` leaves
 * out of the site's build. The list lives in `import-allowlist.json`, because
 * `eslint.config.mjs` reads the same list; a mother test keeps both equal to
 * C3d's patterns.
 */
export const TEST_FILE_PATTERNS: readonly string[] = allowedModules.testFiles

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const TEST_FILE_NAME = new RegExp(`^(?:${TEST_FILE_PATTERNS.map((pattern) => pattern.split("*").map(escapeRegex).join("[^/]*")).join("|")})$`)

/** Whether a project path names a test file. */
export function isTestFile(path: string): boolean {
  return TEST_FILE_NAME.test(posix.basename(path))
}

/** Whether an import names a test file, with or without the script extension (`./a.test`, `./a.test.tsx`, `./a.test.js`). */
function namesTestFile(path: string): boolean {
  const bare = path.replace(SCRIPT_EXTENSION, "")
  return isTestFile(path) || isTestFile(`${bare}.ts`) || isTestFile(`${bare}.tsx`)
}

export interface SiteSourceFile {
  /** Path from the project root with `/` separators, for example `site/blocks/hero/renderer.tsx`. */
  readonly path: string
  readonly source: string
}

export interface ImportRefusal {
  readonly file: string
  /** The module name as written, or `""` when the file did not parse. */
  readonly specifier: string
  /** One plain sentence group: the file, the import and what to do. */
  readonly message: string
}

const SCRIPT_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/
export const SCRIPT_EXTENSION = /\.(?:d\.ts|[cm]?[jt]s|[jt]sx)$/
const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*(?:\/.*)?$/i

function isInsideSite(path: string): boolean {
  return path === "site" || path.startsWith("site/")
}

/** The listed module a project-root path names, or undefined. */
export function findAllowedMotherModule(path: string): AllowedMotherModule | undefined {
  const bare = path.replace(SCRIPT_EXTENSION, "").replace(/\/index$/, "")
  return ALLOWED_MOTHER_MODULES.find((entry) => entry.path === bare)
}

export function isAllowedMotherModule(path: string): boolean {
  return findAllowedMotherModule(path) !== undefined
}

function packageRefused(file: string, specifier: string): boolean {
  return posix.basename(file) === "renderer.tsx" && HEAVY_INTERACTION_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`))
}

/** Name the site copy when a refused module is one of formulacms's own block modules. */
function ownBlockHint(path: string): string {
  const descriptor = /^convex\/lib\/blocks\/([A-Za-z0-9]+(?:_[0-9][A-Za-z0-9]*)*)$/.exec(path)
  if (descriptor) return ` If this is one of the blocks formulacms ships, import your site's own copy, "@/site/blocks/${fromCamel(descriptor[1])}/descriptor", instead.`
  const renderer = /^components\/blocks\/([a-z0-9-]+)$/.exec(path)
  if (renderer) return ` If this is one of the blocks formulacms ships, import your site's own copy, "@/site/blocks/${renderer[1]}/renderer", instead.`
  return ""
}

function testFileMessage(file: string, specifier: string): string {
  return `${file} imports "${specifier}", which is a test file. A test file is not part of your site, so a file that formulacms builds cannot use it. Move what you need into a file that is not a test file, and import that file instead.`
}

/** The refusal text for one import, or undefined when the import is allowed. */
function judge(file: string, specifier: string): string | undefined {
  if (specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../")) {
    const resolved = posix.normalize(posix.join(posix.dirname(file), specifier))
    if (isInsideSite(resolved)) return namesTestFile(resolved) ? testFileMessage(file, specifier) : undefined
    const form = !resolved.startsWith("..") && isAllowedMotherModule(resolved)
      ? `Write it as "@/${resolved}" instead, because that module is on the list.`
      : "Keep what you need inside site/, or import it from a package."
    return `${file} imports "${specifier}", which leaves the site/ folder. ${form}`
  }
  if (specifier.startsWith("@/")) {
    const rootPath = posix.normalize(specifier.slice(2))
    if (rootPath === "." || rootPath.startsWith("..")) {
      return `${file} imports "${specifier}", which points outside the project. Import it from a package, or keep the file inside site/.`
    }
    if (isInsideSite(rootPath)) return namesTestFile(rootPath) ? testFileMessage(file, specifier) : undefined
    if (isAllowedMotherModule(rootPath)) return undefined
    return `${file} imports "${specifier}", which is not on the list of formulacms modules that files under site/ may use. Copy what you need into site/, or use an npm package. The list is in lib/site/import-allowlist.json.${ownBlockHint(rootPath)}`
  }
  // Node built-ins are not formulacms modules and carry no look.
  if (specifier.startsWith("node:")) return undefined
  if (!PACKAGE_NAME.test(specifier) || specifier.split("/").includes("..")) {
    return `${file} imports "${specifier}", which is not a package name or a path inside site/. Use "@/site/..." or a relative path inside site/.`
  }
  if (packageRefused(file, specifier)) {
    return `${file} imports "${specifier}", an animation, carousel or 3D package. Put this in a client part in site/parts: a file that starts with "use client". Then import that part here and put it around your cards or texts.`
  }
  return undefined
}

/** Whether the site file `file` may import `specifier`. */
export function isAllowedSiteImport(file: string, specifier: string): boolean {
  return judge(file, specifier) === undefined
}

interface FoundImport {
  /** `undefined` when the module name is not a plain string. */
  specifier: string | undefined
  kind: "import" | "dynamic import" | "require" | "worker"
  line: number
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function literalText(node: ts.Node | undefined): string | undefined {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined
}

/** The `X` of `new Worker(new URL(X, import.meta.url))`, which the bundler follows like an import. A web address is not one. */
function workerAddress(node: ts.Node): ts.Expression | undefined {
  if (!ts.isNewExpression(node) || !/(?:^|\.)(?:Shared)?Worker$/.test(node.expression.getText())) return undefined
  const url = node.arguments?.[0]
  if (!url || !ts.isNewExpression(url) || url.expression.getText() !== "URL" || url.arguments?.[1]?.getText() !== "import.meta.url") return undefined
  return /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(literalText(url.arguments[0]) ?? "") ? undefined : url.arguments[0]
}

function findImports(path: string, source: string): FoundImport[] {
  const script = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind(path))
  const found: FoundImport[] = []
  const lineOf = (node: ts.Node) => script.getLineAndCharacterOfPosition(node.getStart(script)).line + 1
  function visit(node: ts.Node) {
    const worker = workerAddress(node)
    if (worker) found.push({ specifier: literalText(worker), kind: "worker", line: lineOf(node) })
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      found.push({ specifier: literalText(node.moduleSpecifier), kind: "import", line: lineOf(node) })
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      found.push({ specifier: literalText(node.moduleReference.expression), kind: "import", line: lineOf(node) })
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument
      found.push({ specifier: ts.isLiteralTypeNode(argument) ? literalText(argument.literal) : undefined, kind: "import", line: lineOf(node) })
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        found.push({ specifier: literalText(node.arguments[0]), kind: "dynamic import", line: lineOf(node) })
      } else if (ts.isIdentifier(callee) && callee.text === "require" && node.arguments.length > 0) {
        found.push({ specifier: literalText(node.arguments[0]), kind: "require", line: lineOf(node) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(script)
  return found
}

/**
 * First syntax error of the file, or undefined. A one-file program reports the
 * syntax errors through the public API and writes no output, so declaration
 * files (`.d.ts`, `.d.mts`, `.d.cts`) are read like any other file. Asking for
 * their output is an error, because TypeScript never emits a declaration file.
 */
function firstSyntaxError(path: string, source: string): string | undefined {
  // An absolute name, so that the program's own path normalisation finds the one file we hand it.
  const name = `/${path}`
  const sourceFile = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, scriptKind(name))
  const options: ts.CompilerOptions = {
    jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, allowJs: true, noLib: true, noResolve: true,
  }
  const host: ts.CompilerHost = {
    getSourceFile: (fileName) => (fileName === name ? sourceFile : undefined),
    getDefaultLibFileName: () => "/lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (fileName) => fileName === name,
    readFile: (fileName) => (fileName === name ? source : undefined),
  }
  const program = ts.createProgram({ rootNames: [name], options, host })
  const diagnostic = program.getSyntacticDiagnostics(program.getSourceFile(name))[0]
  if (!diagnostic) return undefined
  const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")
  const line = diagnostic.file && diagnostic.start !== undefined
    ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
    : undefined
  return line ? `${text} (line ${line})` : text
}

/**
 * Check the imports of one file. Reads static imports, `import type`,
 * re-exports, `import()`, `require()` and the address of a worker with a plain string. A computed
 * module name is refused, because nothing can check it. Files that are not
 * scripts (CSS, JSON, images) are skipped. Never throws on bad source.
 */
export function checkSiteFileImports(path: string, source: string): ImportRefusal[] {
  if (!SCRIPT_FILE.test(path)) return []
  if (!isInsideSite(path) || path === "site") {
    return [{ file: path, specifier: "", message: `${path} is not a file under site/, so its imports were not checked.` }]
  }
  // Test files are outside the list (S11b); a normal file may not import one (see `judge`).
  if (isTestFile(path)) return []
  const syntaxError = firstSyntaxError(path, source)
  if (syntaxError) {
    return [{ file: path, specifier: "", message: `${path} could not be read as TypeScript, so its imports were not checked: ${syntaxError}. Fix this error first.` }]
  }
  const refusals: ImportRefusal[] = []
  for (const found of findImports(path, source)) {
    if (found.specifier === undefined) {
      const what = found.kind === "worker" ? "a worker" : found.kind === "require" ? "require()" : "import()"
      refusals.push({ file: path, specifier: "", message: `${path} (line ${found.line}) uses ${what} with a computed module name. Write the module name as plain text in quotes, so that the build can check it.` })
      continue
    }
    const message = judge(path, found.specifier)
    if (message) refusals.push({ file: path, specifier: found.specifier, message })
  }
  return refusals
}

/** Check every file under `site/`. Returns one refusal per bad import; empty means all pass. */
export function checkSiteImports(files: readonly SiteSourceFile[]): ImportRefusal[] {
  return files.flatMap((file) => checkSiteFileImports(file.path, file.source))
}
