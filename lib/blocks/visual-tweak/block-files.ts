import { readFile } from "node:fs/promises"
import ts from "typescript"
import { blockPaths } from "../../site/paths"
import { rootFile } from "../authoring/paths"

// Whether the drawing and the definition of a block fit. `pnpm blocks:recover` loads this while other files of the site
// can be broken, so it imports little.

const parse = (source: string, file: string) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)

/** The object of the definition and its parts, without running the file. */
export function readDefinition(source: string) {
  const tree = parse(source, "definition.ts")
  const constants = new Map(tree.statements.flatMap((statement) => ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(({ name, initializer }) => ts.isIdentifier(name) && initializer ? [[name.text, initializer] as const] : []) : []))
  const resolve = (node: ts.Expression | undefined): ts.Expression | undefined => {
    for (let left = 10; node && left > 0; left--) {
      if (ts.isIdentifier(node)) node = constants.get(node.text)
      else if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression
      else return node
    }
  }
  const object = (node: ts.Expression | undefined) => { const found = resolve(node); return found && ts.isObjectLiteralExpression(found) ? found : undefined }
  const value = (owner: ts.ObjectLiteralExpression | undefined, key: string) => {
    const entry = owner?.properties.find(({ name }) => name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === key)
    return entry && ts.isPropertyAssignment(entry) ? entry.initializer : entry && ts.isShorthandPropertyAssignment(entry) ? entry.name : undefined
  }
  const definitions = [...constants.values()].flatMap((one) => { const found = object(one); return found && value(found, "type") && value(found, "primary") ? [found] : [] })
  const definition = definitions.length === 1 ? definitions[0] : undefined
  const group = resolve(value(definition, "primary"))
  const fields = group && ts.isCallExpression(group) && group.expression.getText() === "group" ? object(group.arguments[0]) : undefined
  return { tree, definition, fields, value, object }
}

/** The fields that the drawing names and the definition does not have. A definition that this cannot follow gives none. */
function fieldsNotDefined(renderer: string, definition: string): string[] {
  const { fields, value } = readDefinition(definition)
  if (!fields || fields.properties.some(({ name }) => !name || ts.isComputedPropertyName(name))) return []
  const named = new Set<string>()
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === "fieldPath" && node.initializer) {
      const [, name] = /^\{?["'`]primary\.(\w+)(?=[.["'`])/.exec(node.initializer.getText()) ?? []
      if (name && !value(fields, name)) named.add(`primary.${name}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(renderer, "renderer.tsx"))
  return [...named]
}
/** The definition has the background picture and the drawing names it nowhere. A field of the site owner with this name can be read in other ways. */
function isBackgroundNotDrawn(renderer: string, definition: string): boolean {
  const { fields, value } = readDefinition(definition)
  return !!value(fields, "background")?.getText().startsWith("image(") && !/(?<![-\w])background(?![-\w])/.test(renderer)
}

/** What may not fit between the two files of a block after a change that stopped because somebody else wrote one of
 * them, and what to do. Undefined: nothing found. It only reads the text of the files, so it never stops anything:
 * the type check of the site decides. For the terminal, so in English. */
export async function blockFilesWarning(root: string, type: string): Promise<string | undefined> {
  // The thumbnails of several blocks are one change, with their names joined.
  if (type.includes(",")) return
  const { renderer, descriptor } = blockPaths(type, root)
  const [code, definition] = await Promise.all([renderer, descriptor].map((path) => readFile(rootFile(root, path), "utf8").catch(() => "")))
  if (!code || !definition) return
  const missing = fieldsNotDefined(code, definition)
  if (missing.length)
    return `${renderer} draws ${missing.map((path) => `"${path}"`).join(", ")}, but ${descriptor} may not have this field. Run pnpm typecheck. If it names this field, take the tag with the field out of ${renderer}, or add the field to ${descriptor}.`
  if (isBackgroundNotDrawn(code, definition))
    return `${descriptor} has the field "primary.background", but ${renderer} may not draw it. If the block shows no such picture, take the field, its label and its sample out of ${descriptor}, then run pnpm typecheck.`
}
