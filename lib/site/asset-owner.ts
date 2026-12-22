import { blockReleaseFilePaths } from "../blocks/authoring/naming"
import { BLOCK_REFERENCE_EXTENSIONS, blockReferencePaths } from "../blocks/authoring/reference"
import { comparisonSnapshotFilename, thumbnailFilename } from "../blocks/thumbnails"

/** The public directories whose files belong to a block by file name. */
export const BLOCK_ASSET_DIRECTORIES = [
  "public/block-sim",
  "public/block-references",
  "public/block-samples",
] as const

/**
 * Every asset file a block type owns, by exact name: its catalog thumbnails and
 * comparison snapshots (`thumbnails.ts`), its design references
 * (`reference.ts`) and its sample image.
 */
export function blockAssetPaths(type: string): string[] {
  const snapshots = (["desktop", "mobile"] as const).flatMap((variant) =>
    (["current", "before"] as const).flatMap((slot) => [
      thumbnailFilename(type, variant, slot),
      comparisonSnapshotFilename(type, variant, slot),
    ])
  )
  return [
    ...snapshots.map((filename) => `public/block-sim/${filename}`),
    ...blockReferencePaths(type),
    ...BLOCK_REFERENCE_EXTENSIONS.map(
      (extension) => `public/block-samples/${type}.${extension}`
    ),
  ]
}

/**
 * The block type that owns a repository path, by exact name: one of its
 * release files or assets. A name or prefix match would hand `hero-copy.png`
 * and `heroCopy.ts` to `hero`. A fixture belongs to no block.
 */
export function blockFileOwner(
  target: string,
  types: Iterable<string>
): string | undefined {
  if (target.includes("/__fixtures__/")) return undefined
  return [...types].find(
    (type) =>
      blockReleaseFilePaths(type).includes(target) ||
      blockAssetPaths(type).includes(target)
  )
}
