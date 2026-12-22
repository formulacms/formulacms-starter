import { readListSource, LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST } from "../../site/list-source"
import { blockPaths } from "../../site/paths"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

/** A reviewed model update depends on its descriptor, renderer and registration
 * inputs. Shared registration changes conservatively require a fresh review.
 * This is an optimistic source precondition, not an external-writer lock. */
export function blockModelSourcePaths(type: string, root = process.cwd()): string[] {
  const source = readListSource(root)
  const modules = blockPaths(type, root)
  return [
    ...(source.blocks === SITE_BLOCK_MANIFEST ? [".formulacms/place.json", LIBRARY_BLOCK_MANIFEST] : []),
    modules.descriptor,
    modules.renderer,
    "lib/blocks/builder.ts",
    source.blocks,
  ]
}

export async function readBlockModelSourceRevision(
  type: string,
  root = process.cwd()
): Promise<string> {
  if (
    typeof type !== "string" ||
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.exec(type)?.[0] !== type
  ) {
    throw new Error("Invalid Block Type")
  }
  const paths = blockModelSourcePaths(type, root)
  const contents = await Promise.all(
    paths.map((path) => readFile(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ root, path)))
  )
  return createHash("sha256")
    .update(
      JSON.stringify([
        type,
        ...contents.map((content) => content.toString("hex")),
      ])
    )
    .digest("hex")
}
