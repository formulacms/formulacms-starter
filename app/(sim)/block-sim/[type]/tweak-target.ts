import { createHash } from "node:crypto"
import { backgroundPlaces } from "@/lib/blocks/visual-tweak/background-picture"
import { enumerateTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-core.cjs"
export type TweakTargetMetadata = {
  loc: string
  /** JSX traversal path is invariant under class-only edits; source columns are not. */
  sourcePath?: string
  tag: string
  sourceHash: string
  sourceClassTokens: string[]
  originalSourceClassTokens?: string[]
  /** Only of a `cn()`: how many of `sourceClassTokens` stand in each of its strings. */
  stringClassCounts?: number[]
  /** Classes behind a condition: they are drawn or not, and never changed. */
  conditionalClassTokens?: string[]
  editable: boolean
  templateWide: boolean
  /** A component tag; "part" has the styles of the site and no controls. */
  component?: "link" | "part"
  /** This part "can" take the background picture of the block, is its "holder", or is the "picture" itself. */
  background?: "can" | "holder" | "picture"
}
export function tweakTargetsForSource(
  source: string,
  file: string,
  originalSource = source,
  files: { css?: string; definition?: string } = {}
): TweakTargetMetadata[] {
  const sourceHash = createHash("sha256").update(source).digest("hex")
  const locations = enumerateTweakLocations(source, file)
  const places = backgroundPlaces(source, file, files)
  // A Save can add the background picture: it counts apart, so every other tag keeps its number and its first classes.
  const others = (targets: TweakTargetMetadata[]) => targets.filter(({ background }) => background !== "picture")
  const originals = originalSource === source ? null : others(tweakTargetsForSource(originalSource, file))
  const count = locations.length - Number(places.includes("picture"))
  let host = -1
  let component = -1
  let tag = -1
  return locations.map((entry, index) => {
    const isPicture = places[index] === "picture"
    const original = isPicture ? undefined : originals?.[tag += 1]
    // The button of a `Buttons` tag takes no number of its own, and a component
    // counts apart: an unsaved edit kept from before still finds its tag.
    if (entry.component) component += 1
    else if (entry.attribute === "className" && !isPicture) host += 1
    const literals =
      entry.className.kind === "literal"
        ? [entry.className.literal]
        : entry.className.kind === "cn"
          ? entry.className.literals
          : []
    const classes = literals.map(({ value }) => value.split(/\s+/).filter(Boolean))
    const conditional = entry.className.kind === "cn"
      ? entry.className.conditionalClassValues.flatMap((value) => value.split(/\s+/).filter(Boolean)) : []
    return {
      loc: entry.loc,
      sourcePath: isPicture ? "background" : entry.component ? `component.${component}` : `jsx.${host}${entry.attribute === "className" ? "" : ".button"}`,
      tag: entry.tag,
      sourceHash,
      sourceClassTokens: classes.flat(),
      ...(entry.className.kind === "cn" ? { stringClassCounts: classes.map(({ length }) => length) } : {}),
      ...(originals?.length === count && original?.tag === entry.tag
        ? { originalSourceClassTokens: original.sourceClassTokens } : {}),
      ...(conditional.length ? { conditionalClassTokens: conditional } : {}),
      editable: entry.className.kind !== "unsupported",
      templateWide: entry.templateWide,
      ...(entry.component ? { component: entry.component } : {}),
      ...(places[index] ? { background: places[index] } : {}),
    }
  })
}
