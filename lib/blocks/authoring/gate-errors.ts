import { posix } from "node:path"
import { blockModulePaths, readListSource } from "../../site/list-source"
import { toCamel, toPascal } from "./naming"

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
