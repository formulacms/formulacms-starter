import { readFile } from "node:fs/promises"
import { blockPaths, pastedCssPath } from "../../site/paths"
import { rootFile } from "../authoring/paths"

/** The files that decide whether a block can take a background picture. A pasted look has its own CSS, so it takes none yet. */
export async function readBackgroundFiles(root: string, type: string): Promise<{ css: string; definition: string }> {
  const { style, descriptor } = blockPaths(type, root)
  const text = (path: string) => readFile(rootFile(root, path), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
  })
  const [own, pasted, definition] = await Promise.all([text(style), text(pastedCssPath(type, root)), text(descriptor)])
  return { css: pasted === undefined ? own ?? "" : ".pasted", definition: definition ?? "" }
}
