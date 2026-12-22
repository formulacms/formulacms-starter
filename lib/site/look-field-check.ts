import ts from "typescript"
import { EDITABLE_FIELD_KINDS } from "../../components/admin/fields/editable-kinds"
import { SCRIPT_EXTENSION, type SiteSourceFile } from "./import-allowlist"

/**
 * Look field check ("block is source of truth", rule 6). A descriptor under
 * `site/` holds content, never look: colour, size and spacing live in the
 * block's own CSS and the site's design tokens. The check reads the descriptor
 * source (no evaluation) and reports two things:
 *
 * - a field kind factory with a look name, for example `color(...)` imported
 *   from the primitives, the shared fields or the blocks module
 *   (`convex/lib/blocks`, which exports the same builders). Today no such kind
 *   exists, and the editor refuses a kind that is not in EDITABLE_FIELD_KINDS,
 *   so this guards a future kind;
 * - a text, select or number field named after a CSS property, for example
 *   `backgroundColor: select(...)` or `paddingTop: number(...)`. A name that can
 *   also be content passes: a product's `size` or `color`, a person's
 *   `background`, a profit `margin`.
 */

export interface LookFieldProblem {
  readonly file: string
  readonly line: number
  /** The field name, or the kind factory name. */
  readonly name: string
  readonly message: string
}

/** Words that make a field kind a look kind. */
const LOOK_KIND_WORDS: ReadonlySet<string> = new Set([
  "color", "colour", "background", "size", "spacing", "padding", "margin", "gap",
  "font", "radius", "shadow", "opacity", "alignment",
])
/** CSS property names that no content field needs, without separators. */
const LOOK_NAME =
  /^(?:(?:background|bg|text|font|border)colou?r|font(?:size|family|weight|style)|lineheight|letterspacing|textalign(?:ment)?|border(?:radius|width|style)|boxshadow|textshadow|(?:padding|margin)(?:top|right|bottom|left|inline|block|x|y)|padding|(?:row|column)gap)$/
/** Kinds a look can hide in. An image or a link keeps its own meaning. */
const LOOK_CARRIER_KINDS: ReadonlySet<string> = new Set(["text", "select", "number"])

function words(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
}

function isLookKind(name: string): boolean {
  return words(name).some((word) => LOOK_KIND_WORDS.has(word))
}

function isLookName(name: string): boolean {
  return LOOK_NAME.test(words(name).join(""))
}

/**
 * The real factory name at the root of `text({...}).optional().public()`. The
 * callee resolves through the file's imports from a primitives, fields or blocks
 * module: `number as n` is `number`, and `p.number` with `import * as p` is
 * `number`. A callee that is not imported keeps the name it is written with.
 * Other disguises (a variable, a wrapper function, a re-export) are outside
 * the supported input.
 */
function rootFactory(expression: ts.Expression, imports: FieldImports): string | undefined {
  let node: ts.Expression = expression
  while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    if (ts.isCallExpression(node)) {
      const named = calleeName(node.expression, imports)
      if (named !== undefined) return named
      node = node.expression
    } else {
      node = node.expression
    }
  }
  return undefined
}

/** What the file imports from a primitives, fields or blocks module. */
interface FieldImports {
  /** Local name to the real factory name, for `import { number as n }`. */
  readonly named: ReadonlyMap<string, string>
  /** Local names of `import * as p`. */
  readonly namespaces: ReadonlySet<string>
}

/** The factory name a callee stands for: `n` (renamed import), `p.number` (namespace import) or a plain identifier. */
function calleeName(callee: ts.Expression, imports: FieldImports): string | undefined {
  if (ts.isIdentifier(callee)) return imports.named.get(callee.text) ?? callee.text
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && imports.namespaces.has(callee.expression.text)) return callee.name.text
  return undefined
}

/** The same, but only for a factory that the file really imported from a primitives, fields or blocks module. */
function importedFactory(callee: ts.Expression, imports: FieldImports): string | undefined {
  if (ts.isIdentifier(callee)) return imports.named.get(callee.text)
  return calleeName(callee, imports)
}

function propertyName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined
}

function message(file: string, line: number, name: string): string {
  return `${file} (line ${line}) declares "${name}", which sets a look. Colour, size and spacing belong to the block's own CSS and the site's design tokens, not to a content field. Remove the field.`
}

/** Check one descriptor file. Never throws on bad source. */
export function checkLookFields(file: string, source: string): LookFieldProblem[] {
  const script = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const lineOf = (node: ts.Node) => script.getLineAndCharacterOfPosition(node.getStart(script)).line + 1
  const problems: LookFieldProblem[] = []
  // What this file imports from a primitives, fields or blocks module.
  const named = new Map<string, string>()
  const namespaces = new Set<string>()
  for (const statement of script.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue
    // The same spelling rule as the import list: a script extension and a trailing /index do not change the module.
    const bare = statement.moduleSpecifier.text.replace(SCRIPT_EXTENSION, "").replace(/\/index$/, "")
    if (!/(?:^|\/)(?:primitives|fields|convex\/lib\/blocks)$/.test(bare)) continue
    const bindings = statement.importClause?.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) named.set(element.name.text, (element.propertyName ?? element.name).text)
    } else if (bindings && ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text)
    }
  }
  const imports: FieldImports = { named, namespaces }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const factory = importedFactory(node.expression, imports)
      if (factory !== undefined && !EDITABLE_FIELD_KINDS.has(factory) && isLookKind(factory)) {
        problems.push({ file, line: lineOf(node), name: factory, message: message(file, lineOf(node), factory) })
      }
    }
    if (ts.isPropertyAssignment(node)) {
      const name = propertyName(node.name)
      const root = rootFactory(node.initializer, imports)
      if (name && root && LOOK_CARRIER_KINDS.has(root) && isLookName(name)) {
        problems.push({ file, line: lineOf(node), name, message: message(file, lineOf(node), name) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(script)
  return problems
}

/** Check every block and content type descriptor under `site/`. Empty means all pass. */
export function checkSiteLookFields(files: readonly SiteSourceFile[]): LookFieldProblem[] {
  return files
    .filter((file) => /^site\/(?:blocks|content-types)\/[^/]+\/descriptor\.ts$/.test(file.path))
    .flatMap((file) => checkLookFields(file.path, file.source))
}
