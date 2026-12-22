import ts from "typescript"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { blockPaths } from "../../site/paths"

export type SampleValueEdit = { locale: string; path: string; value: string; expected?: string }
export type SampleValueBatch = { sourceHash: string; edits: SampleValueEdit[] }

export function sampleDefinitionFile(type: string, root = process.cwd()): string {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type))
    throw new Error("Invalid block type.")
  return blockPaths(type, root).descriptor
}

type SourcePatch = { start: number; end: number; text: string }
type LocalizedSampleValue = { locale: string; key: string; value: string }

/** Plan literal replacements and block-owned overrides without evaluating code. */
function planSampleValues(source: string, edits: SampleValueEdit[]): {
  patches: SourcePatch[]
  insertions: SampleValueEdit[]
  localizedValues: LocalizedSampleValue[]
} {
  const tree = ts.createSourceFile(
    "definition.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const variables = new Map<string, ts.Expression>()
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations)
      if (ts.isIdentifier(declaration.name) && declaration.initializer)
        variables.set(declaration.name.text, declaration.initializer)
  }
  const resolve = (
    expression: ts.Expression | undefined
  ): ts.Expression | undefined => {
    const seen = new Set<string>()
    while (
      expression &&
      (ts.isIdentifier(expression) ||
        ts.isAsExpression(expression) ||
        ts.isParenthesizedExpression(expression) ||
        ts.isSatisfiesExpression(expression))
    ) {
      if (ts.isIdentifier(expression)) {
        if (seen.has(expression.text))
          throw new Error("Cyclic sample expression.")
        seen.add(expression.text)
        expression = variables.get(expression.text)
      } else expression = expression.expression
    }
    return expression
  }
  // Interpret only literal sample data and the existing rich-text constructors.
  // Never import/evaluate the edited definition (which can be arbitrary code).
  const literal = (node: ts.Expression, bindings = new Map<string, unknown>(), depth = 0): unknown => {
    if (depth > 40) throw new Error("This sample value has no supported writable source range.")
    const read = (value: ts.Expression) => literal(value, bindings, depth + 1)
    if (ts.isIdentifier(node) && bindings.has(node.text)) return bindings.get(node.text)
    const value = resolve(node)
    if (!value) throw new Error("This sample value has no supported writable source range.")
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text
    if (ts.isNumericLiteral(value)) return Number(value.text)
    if (value.kind === ts.SyntaxKind.TrueKeyword) return true
    if (value.kind === ts.SyntaxKind.FalseKeyword) return false
    if (value.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isArrayLiteralExpression(value)) return value.elements.map(entry => read(entry as ts.Expression))
    if (ts.isObjectLiteralExpression(value)) return Object.fromEntries(value.properties.map(entry => {
      if (!ts.isPropertyAssignment(entry) || !(ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name))) throw new Error("This sample value has no supported writable source range.")
      return [entry.name.text, read(entry.initializer)]
    }))
    if (ts.isCallExpression(value)) {
      const args = value.arguments.map(read)
      const name = value.expression.getText(tree)
      if (name === "JSON.stringify") return JSON.stringify(args[0])
      if (name === "buildPMDocForContract") return buildPMDocForContract(...args as Parameters<typeof buildPMDocForContract>)
      if (["bodyDoc", "titleDoc"].includes(name)) {
        const helper = variables.get(name)
        if (helper && ts.isArrowFunction(helper) && !ts.isBlock(helper.body)) {
          const next = new Map(bindings)
          helper.parameters.forEach((parameter, index) => {
            if (!ts.isIdentifier(parameter.name)) throw new Error("This sample value has no supported writable source range.")
            next.set(parameter.name.text, args[index])
          })
          return literal(helper.body, next, depth + 1)
        }
      }
    }
    throw new Error("This sample value has no supported writable source range.")
  }
  const property = (
    expression: ts.Expression | undefined,
    key: string
  ): ts.Expression | undefined => {
    const node = resolve(expression)
    if (node && ts.isArrayLiteralExpression(node))
      return node.elements[Number(key)] as ts.Expression | undefined
    if (!node || !ts.isObjectLiteralExpression(node)) return undefined
    const matches = node.properties.filter(
      (entry) =>
        entry.name &&
        (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) &&
        entry.name.text === key
    )
    if (matches.length !== 1) return undefined
    const entry = matches[0]!
    if (ts.isPropertyAssignment(entry)) return entry.initializer
    if (ts.isShorthandPropertyAssignment(entry)) return entry.name
    return undefined
  }
  const definitions = [...variables.values()].filter(
    (value) => property(value, "primary") && property(value, "type")
  )
  if (definitions.length !== 1)
    throw new Error("Sample definition cannot be located safely.")
  const definition = resolve(definitions[0])
  if (!definition || !ts.isObjectLiteralExpression(definition))
    throw new Error("Sample definition cannot be located safely.")
  const localizedExpression = property(definition, "localizedSample")
  const object = (expression: ts.Expression | undefined) => {
    const value = resolve(expression)
    if (!value || !ts.isObjectLiteralExpression(value))
      throw new Error("This sample value has no supported writable source range.")
    return value
  }
  // An imported/computed localizedSample cannot safely receive an override.
  const localized = localizedExpression ? object(localizedExpression) : undefined
  const canonicalPath = (key: string) => (/\[|\./.test(key) ? key : `primary.${key}`).replace(/\[(\d+)\]/g, ".$1")
  const writable = (value: ts.Expression | undefined): value is ts.Expression => !!value && (
    ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value) ||
    (ts.isCallExpression(value) &&
      ((ts.isIdentifier(value.expression) && ["bodyDoc", "titleDoc"].includes(value.expression.text)) ||
        value.expression.getText(tree) === "JSON.stringify"))
  )
  const seen = new Set<string>()
  const ranges = new Set<number>()
  const patches: SourcePatch[] = []
  const insertions: SampleValueEdit[] = []
  const localizedValues: LocalizedSampleValue[] = []
  const overrides = new Map<string, string[]>()
  for (const edit of edits) {
    if (!["en", "fr"].includes(edit.locale) || typeof edit.value !== "string")
      throw new Error("Unsupported sample language or value.")
    if (edit.path !== "page.heading" && isRichTextEmpty(edit.value)) throw new Error("Invalid sample value.")
    if (edit.path !== "page.heading" && !/^(primary|items)(\.[a-zA-Z_][a-zA-Z0-9_]*|\.\d+)+$/.test(edit.path))
      throw new Error("This sample value has no supported writable source range.")
    const id = JSON.stringify([edit.locale, edit.path])
    if (seen.has(id)) throw new Error("Duplicate sample value.")
    seen.add(id)
    let value: ts.Expression | undefined
    let localizedKey: string | undefined
    if (edit.path === "page.heading") {
      value = property(property(property(definition, "preview"), "pageHeading"), edit.locale)
    } else {
      const languageExpression = property(localized, edit.locale)
      const language = languageExpression ? object(languageExpression) : undefined
      // Match flat primary keys and dotted/indexed paths in runtime property order.
      // A later spread may mask an earlier literal; append after it instead.
      let masked = false
      for (const entry of [...(language?.properties ?? [])].reverse()) {
        if (ts.isSpreadAssignment(entry)) { masked = true; continue }
        if (entry.name && (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)) && canonicalPath(entry.name.text) === edit.path) {
          value = !masked && ts.isPropertyAssignment(entry) ? entry.initializer : undefined
          if (value) localizedKey = entry.name.text
          masked = true
          break
        }
      }
      if (!value && !masked && edit.locale === "en") {
        value = property(definition, "preview")
        for (const key of edit.path.split(".")) value = property(value, key)
      }
    }
    if (writable(value)) {
      if (edit.expected !== undefined && literal(value) !== edit.expected)
        throw new Error("The sample source changed. Reload before saving.")
      const start = value.getStart(tree)
      if (ranges.has(start)) throw new Error("Duplicate sample value.")
      ranges.add(start)
      patches.push({ start, end: value.getEnd(), text: JSON.stringify(edit.value) })
      if (localizedKey !== undefined)
        localizedValues.push({ locale: edit.locale, key: localizedKey, value: edit.value })
    } else {
      // Page headings already have their own preview literal and consumer.
      if (edit.path === "page.heading")
        throw new Error("This sample value has no supported writable source range.")
      insertions.push(edit)
      const key = edit.path.replace(/\.(\d+)(?=\.|$)/g, "[$1]")
      localizedValues.push({ locale: edit.locale, key, value: edit.value })
      const entries = overrides.get(edit.locale) ?? []
      entries.push(`${JSON.stringify(key)}: ${JSON.stringify(edit.value)}`)
      overrides.set(edit.locale, entries)
    }
  }
  const additions = new Map<ts.ObjectLiteralExpression, string[]>()
  const append = (target: ts.ObjectLiteralExpression, entry: string) => {
    additions.set(target, [...(additions.get(target) ?? []), entry])
  }
  const newLanguages: string[] = []
  for (const [language, entries] of overrides) {
    const existing = property(localized, language)
    if (existing) append(object(existing), entries.join(", "))
    else newLanguages.push(`${language}: { ${entries.join(", ")} }`)
  }
  if (newLanguages.length) {
    if (localized) append(localized, newLanguages.join(", "))
    else append(definition, `localizedSample: { ${newLanguages.join(", ")} }`)
  }
  // One insertion form: append properties after the last property/spread. The
  // original trailing comma, whitespace and comments remain byte-for-byte.
  for (const [target, entries] of additions) {
    const last = target.properties.at(-1)
    const start = last ? last.getEnd() : target.getStart(tree) + 1
    patches.push({ start, end: start, text: `${last ? ", " : " "}${entries.join(", ")}` })
  }
  return { patches, insertions, localizedValues }
}

/** The same plan as the writer, including the exact localized keys it changes. */
export function sampleValueChanges(source: string, edits: SampleValueEdit[]): {
  insertions: SampleValueEdit[]
  localizedValues: LocalizedSampleValue[]
} {
  const { insertions, localizedValues } = planSampleValues(source, edits)
  return { insertions, localizedValues }
}

/** Insert bases come from the registry; replacements compare their own literals. */
export function sampleValueInsertions(source: string, edits: SampleValueEdit[]): SampleValueEdit[] {
  return planSampleValues(source, edits).insertions
}

/** Every original byte outside a replaced literal or insertion is retained. */
export function patchSampleValues(source: string, edits: SampleValueEdit[]): string {
  const { patches } = planSampleValues(source, edits)
  for (const patch of patches.sort((a, b) => b.start - a.start))
    source = source.slice(0, patch.start) + patch.text + source.slice(patch.end)
  return source
}
