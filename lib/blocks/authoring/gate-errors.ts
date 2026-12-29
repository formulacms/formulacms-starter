import { posix } from "node:path"
import { blockModulePaths, readListSource } from "../../site/list-source"
import { toCamel, toPascal } from "./naming"
import { specToPrimitive, type BlockSpec, type FieldSpec } from "./scaffold"
import { walkDef } from "../../../convex/lib/blocks/walk"

const DEFAULT_ERROR_LINE_COUNT = 24

function firstLines(output: string, count: number): string {
  return output.split(/\r?\n/).slice(0, count).join("\n")
}

function uniqueLines(lines: string[]): string[] {
  const seen = new Set<string>()
  return lines.filter((line) => {
    const key = line.trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The files of the site whose type error is about a block that was deleted:
 * an import of one of its files, or a name its definition exports. Only when
 * there is none: a file whose error quotes its type. Reads the whole output of the type check, which runs in the site's folder. */
export function filesUsingDeletedBlock(
  output: string,
  type: string,
  root = process.cwd()
): string[] {
  const camel = toCamel(type)
  const exported = new RegExp(`\\b(?:${camel}Def|${camel}Block|${toPascal(type)}Block)\\b`)
  const quoted = new RegExp(`(["'])(?:${type}|${camel})\\1`)
  const withoutExtension = (path: string) => path.replace(/\.[jt]sx?$/, "")
  const own = new Set(
    Object.values(blockModulePaths(type, readListSource(root))).map(withoutExtension)
  )
  const certain = new Set<string>()
  const possible = new Set<string>()
  // An error continues on the indented lines below its first line.
  for (const error of output.split(/\r?\n(?=\S)/)) {
    const file = /^(.+?)\(\d+,\d+\): error TS/.exec(error)?.[1]
    // Never show a file outside the site's folder.
    if (!file || /^(?:\.\.\/|\/|\w:)/.test(file)) continue
    const text = error.slice(file.length)
    const imports = [...text.matchAll(/["']((?:\.\.?|@)\/[^"']+)["']/g)].map(([, path]) =>
      withoutExtension(posix.join(path!.startsWith("@/") ? "" : posix.dirname(file), path!.replace(/^@\//, "")))
    )
    if (exported.test(text) || imports.some((path) => own.has(path))) certain.add(file)
    else if (quoted.test(text)) possible.add(file)
  }
  return [...(certain.size ? certain : possible)]
}

/** The places in the renderer of a block that do not match its fields. Empty
 * when one error stands anywhere else: then the fields themselves are at fault. */
export function drawingErrors(
  output: string,
  type: string,
  root = process.cwd()
): string[] {
  const { renderer } = blockModulePaths(type, readListSource(root))
  const errors = output.split(/\r?\n(?=\S)/)
    .map((error) => /^(.+?)\((\d+),\d+\): error TS/.exec(error))
  return errors.every((error) => error?.[1] === renderer)
    ? [...new Set(errors.map((error) => `${renderer}:${error![2]}`))]
    : []
}

/** The fields that the renderer of a block does not show yet, by name. Empty when
 * the check of the block found anything else: then the fields are at fault. */
export function undrawnFields(output: string): string[] {
  const failures = (output.split(/ failures:\r?\n/)[1] ?? "").split(/\r?\n/).filter((line) => line.trim())
  const paths = failures.map((line) =>
    /^field coverage .+: (?:primary\.)?(\S+): missing (?:kit binding \(\w+\)|emitted kit host)$/.exec(line)?.[1])
  return paths.every((path) => path !== undefined)
    ? [...new Set(paths.map((path) => path!.replace(/\[\d+\]|\.\d+(?=\.|$)/g, "[]")))]
    : []
}

/** The fields that an update adds, removes or gives another kind, named as in
 * `undrawnFields`. Only they excuse a drawing that does not follow yet. */
export function changedFields(before: BlockSpec, after: BlockSpec): Set<string> {
  const fields = ({ primary, items }: BlockSpec) => {
    const found = new Map<string, string>()
    const read = (field: FieldSpec, path: string) => walkDef(specToPrimitive(field), ({ path: at, def }) => {
      const own = Object.entries(def.config).filter(([key]) => key !== "fields" && key !== "item")
      found.set(at.replace(/^primary\./, ""), JSON.stringify([def.kind, def.validator.isOptional, own]))
    }, { path })
    read(primary, "primary")
    if (items) read({ kind: "list", item: items.item }, "items")
    return found
  }
  const [old, now] = [fields(before), fields(after)]
  return new Set([...old.keys(), ...now.keys()].filter((path) => old.get(path) !== now.get(path)))
}

/** Whether a line of the drawing is about one of these fields. */
export const namesField = (line: string | undefined, fields: Iterable<string>): boolean =>
  [...fields].some((path) => line?.split(/\W+/).includes(path.split(/\.|\[\]/).filter(Boolean).at(-1)!))

export function summarizeGateOutput(
  output: string,
  lineCount = DEFAULT_ERROR_LINE_COUNT
): string {
  return firstLines(output, lineCount)
}

export function summarizeBlockGateOutput(
  output: string,
  type: string,
  lineCount = DEFAULT_ERROR_LINE_COUNT,
  root = process.cwd()
): string {
  const source = readListSource(root)
  const modules = blockModulePaths(type, source)
  const needles = [
    modules.descriptor,
    modules.renderer,
    "convex/lib/blocks/index.ts",
    "lib/blocks/builder.ts",
    // Every registration writes here, and it is where a bad descriptor usually
    // surfaces — without it the focused excerpt falls back to raw gate output
    // on the file blocks most often break in.
    "components/blocks/block-registry.tsx",
    source.blocks,
  ]
  const lines = output.split(/\r?\n/)
  const focused = uniqueLines(
    lines.filter((line) => needles.some((needle) => line.includes(needle)))
  )

  return firstLines(focused.length > 0 ? focused.join("\n") : output, lineCount)
}
