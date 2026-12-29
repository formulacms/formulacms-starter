import { existsSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import ts from "typescript"

/**
 * After a field is removed, the drawing of the block can
 * still use it. The page then leaves that place out, and nothing says so. This
 * asks the type check about the renderers only, and gives one line for each
 * place: the file, its line and what is written there.
 */
export function drawingProblems(root: string, types?: readonly string[]): string[] {
  const blocks = join(root, "site/blocks")
  const drawings = (types ?? readdirSync(blocks))
    .map((type) => join(blocks, type, "renderer.tsx")).filter((file) => existsSync(file))
  if (drawings.length === 0) return []
  const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent({ ...config.config, include: [], files: [] }, ts.sys, root)
  const program = ts.createProgram([...drawings, join(root, "next-env.d.ts")], { ...options, noEmit: true, incremental: false, composite: false })
  return drawings.flatMap((path) => {
    const file = program.getSourceFile(path)!
    const lines = new Set(program.getSemanticDiagnostics(file).map(({ start }) => file.getLineAndCharacterOfPosition(start ?? 0).line))
    return [...lines].sort((a, b) => a - b).map((line) =>
      `${relative(root, path)}:${line + 1}  ${file.text.split("\n")[line]!.trim()}`)
  })
}
