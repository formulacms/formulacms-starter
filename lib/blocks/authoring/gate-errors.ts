import { blockModulePaths, readListSource } from "../../site/list-source"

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
