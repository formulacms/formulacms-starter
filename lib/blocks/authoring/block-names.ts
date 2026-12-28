import ts from "typescript"
import { toCamel } from "./naming"
import type { BlockSpec } from "./scaffold"

function property(node: ts.Expression | undefined, key: string): ts.Expression | undefined {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)))
    node = node.expression
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined
  const found = node.properties.find((entry) =>
    entry.name && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && entry.name.text === key)
  return found && ts.isPropertyAssignment(found) ? found.initializer : undefined
}

/** Owner, 2026-12-27: a block has one name for all languages. Writes `name` in both
 * languages of the definition; every other byte of the file stays. */
export function withOneBlockName(source: string, type: string, name: string): string {
  const file = ts.createSourceFile("descriptor.ts", source, ts.ScriptTarget.Latest, true)
  const definition = file.statements
    .flatMap((statement) => ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [])
    .find((declaration) => declaration.name.getText(file) === `${toCamel(type)}Def`)?.initializer
  const names = ["en", "fr"].map((locale) => {
    const label = property(property(property(definition, "labels"), locale), "label")
    if (!label || !ts.isStringLiteralLike(label))
      throw new Error(`Block "${type}" cannot be renamed: its file does not hold the name as plain text.`)
    return label
  })
  for (const label of names.sort((a, b) => b.pos - a.pos))
    source = source.slice(0, label.getStart(file)) + JSON.stringify(name) + source.slice(label.end)
  return source
}

/** The same rule for a new block. A definition can give a name for each language; the name
 * of the block replaces both, the descriptions stay. */
export function withOneNewBlockName(spec: BlockSpec): BlockSpec {
  if (!spec.labels) return spec
  const { label, labels: { en, fr } } = spec
  return { ...spec, labels: { en: { ...en, label }, fr: { ...fr, label } } }
}
