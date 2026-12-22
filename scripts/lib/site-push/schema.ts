import ts from "typescript"

/** Only the detached checkout is edited. Preserve every other schema option. */
export function schemaValidation(source: string, enabled: boolean): string {
  const file = ts.createSourceFile("schema.ts", source, ts.ScriptTarget.Latest, true)
  const calls = file.statements.filter(ts.isExportAssignment).map((node) => node.expression)
    .filter((node) => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "defineSchema")
  if (calls.length !== 1 || !ts.isCallExpression(calls[0])) {
    throw new Error("Restore needs exactly one export default defineSchema(...) in convex/schema.ts.")
  }
  const call = calls[0]
  if (call.arguments.length < 1 || call.arguments.length > 2) throw new Error("Unexpected defineSchema arguments.")
  const options = call.arguments[1]
  if (!options) {
    const end = call.arguments[0].end
    return source.slice(0, end) + `, { schemaValidation: ${enabled} }` + source.slice(end).replace(/^\s*,/, "")
  }
  // Spreads, computed names and methods can override validation at runtime.
  if (!ts.isObjectLiteralExpression(options) || options.properties.some((prop) =>
    !ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)))) {
    throw new Error("Restore needs defineSchema options to be a plain object literal (no spreads or computed properties).")
  }
  const properties = options.properties.filter((prop) => prop.name &&
    (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) && prop.name.text === "schemaValidation")
  if (properties.length > 1) throw new Error("Duplicate schemaValidation options cannot be restored safely.")
  const property = properties[0]
  if (property && ts.isPropertyAssignment(property)) {
    return source.slice(0, property.initializer.getStart(file)) + String(enabled) + source.slice(property.initializer.end)
  }
  const prefix = options.properties.length && !options.properties.hasTrailingComma ? "," : ""
  return source.slice(0, options.end - 1) + `${prefix} schemaValidation: ${enabled} ` + source.slice(options.end - 1)
}
