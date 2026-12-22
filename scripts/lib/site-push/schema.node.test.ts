import { describe, expect, test } from "vitest"
import ts from "typescript"
import { schemaValidation } from "./schema"

describe("temporary checkout schema edit", () => {
  test.each([
    "export default defineSchema({ pages: table })",
    "export default defineSchema({ pages: table },)",
    "export default defineSchema({ pages: table }, {})",
    "export default defineSchema({ pages: table }, { strictTableNameTypes: false })",
    "export default defineSchema({ pages: table }, { strictTableNameTypes: false, })",
    "export default defineSchema({ pages: table }, { schemaValidation: true, strictTableNameTypes: false })",
    "export default defineSchema({ pages: table }, { 'schemaValidation': false })",
  ])("adds or replaces validation in a plain options object: %s", (source) => {
    const off = schemaValidation(source, false)
    const on = schemaValidation(source, true)
    expect(off).toMatch(/schemaValidation['"]?: false/)
    expect(on).toMatch(/schemaValidation['"]?: true/)
    for (const text of [off, on]) {
      const file = ts.createSourceFile("schema.ts", text, ts.ScriptTarget.Latest, true)
      const node = file.statements[0]
      expect(ts.isExportAssignment(node) && ts.isCallExpression(node.expression) && node.expression.arguments.length).toBe(2)
    }
    if (source.includes("strictTableNameTypes")) expect(off).toContain("strictTableNameTypes: false")
  })

  test.each([
    "export default schema",
    "export default defineSchema(tables, options)",
    "export default defineSchema(tables, { ...options })",
    "export default defineSchema(tables, { [name]: false })",
    "export default defineSchema(tables, { schemaValidation })",
    "export default defineSchema(tables, { get schemaValidation() { return true } })",
    "export default defineSchema(tables, { schemaValidation: true, schemaValidation: false })",
    "export default defineSchema(tables, {}, extra)",
    "export default defineSchema()",
    "export default defineSchema(tables); export default defineSchema(tables)",
  ])("refuses unsupported schema/options rather than making an uncertain edit: %s", (source) => {
    expect(() => schemaValidation(source, false)).toThrow()
  })
})
