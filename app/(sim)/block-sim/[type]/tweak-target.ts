import { createHash } from "node:crypto"
import { enumerateTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-core.cjs"
export type TweakTargetMetadata = {
  loc: string
  /** JSX traversal path is invariant under class-only edits; source columns are not. */
  sourcePath?: string
  tag: string
  sourceHash: string
  sourceClassTokens: string[]
  originalSourceClassTokens?: string[]
  editable: boolean
  templateWide: boolean
}
export function tweakTargetsForSource(
  source: string,
  file: string,
  originalSource = source
): TweakTargetMetadata[] {
  const sourceHash = createHash("sha256").update(source).digest("hex")
  const originals = originalSource === source ? null : tweakTargetsForSource(originalSource, file)
  const locations = enumerateTweakLocations(source, file)
  return locations.map((entry, index) => {
    const literals =
      entry.className.kind === "literal"
        ? [entry.className.literal]
        : entry.className.kind === "cn"
          ? entry.className.literals
          : []
    return {
      loc: entry.loc,
      sourcePath: `jsx.${index}`,
      tag: entry.tag,
      sourceHash,
      sourceClassTokens: literals.flatMap((literal) =>
        literal.value.trim() ? literal.value.trim().split(/\s+/) : []
      ),
      ...(originals?.length === locations.length && originals[index]?.tag === entry.tag
        ? { originalSourceClassTokens: originals[index].sourceClassTokens } : {}),
      editable: entry.className.kind !== "unsupported",
      templateWide: entry.templateWide,
    }
  })
}
