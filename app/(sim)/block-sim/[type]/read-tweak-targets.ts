import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { readBackgroundFiles } from "@/lib/blocks/visual-tweak/background-files"
import { readOriginalClassSource } from "@/lib/blocks/visual-tweak/class-operation-files"
import { blockPaths } from "@/lib/site/paths"
import { tweakTargetsForSource, type TweakTargetMetadata } from "./tweak-target"

/** The tags of a block as its files are now. */
export async function readTweakTargets(type: string): Promise<TweakTargetMetadata[]> {
  const root = process.cwd()
  const file = blockPaths(type).renderer
  const source = await readFile(join(/* turbopackIgnore: true */ root, file), "utf8")
  return tweakTargetsForSource(source, file, await readOriginalClassSource(root, type, source), await readBackgroundFiles(root, type))
}
