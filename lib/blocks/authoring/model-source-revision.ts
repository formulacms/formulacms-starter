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

const ARCHIVE_MARKS: readonly [string, RegExp][] = [
  ["blocks.manifest.json", /,\s*"archived"\s*:\s*true/g],
  ["convex/lib/blocks/index.ts", /(?<=block-archived:start\n).*?(?=\/\/ @block-codegen:block-archived:end)/s],
]

/** A file's part in a revision: every byte, except the archive mark. An archive
 * changes no field and no code, so it must not make an open review stale. */
export function revisionSource(path: string, bytes: Buffer): string {
  const mark = ARCHIVE_MARKS.find(([file]) => path.endsWith(file))?.[1]
  return (
    mark ? Buffer.from(bytes.toString("latin1").replace(mark, ""), "latin1") : bytes
  ).toString("hex")
}

export function blockModelRevision(
  type: string,
  sources: readonly { path: string; bytes: Buffer }[]
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        type,
        ...sources.map(({ path, bytes }) => revisionSource(path, bytes)),
      ])
    )
    .digest("hex")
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
  return blockModelRevision(
    type,
    await Promise.all(
      paths.map(async (path) => ({
        path,
        bytes: await readFile(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ root, path)),
      }))
    )
  )
}
