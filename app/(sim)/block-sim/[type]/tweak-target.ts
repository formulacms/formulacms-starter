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
  /** Classes behind a condition: they are drawn or not, and never changed. */
  conditionalClassTokens?: string[]
  editable: boolean
  templateWide: boolean
  /** A component tag; "part" has the styles of the site and no controls. */
  component?: "link" | "part"
}
export function tweakTargetsForSource(
  source: string,
  file: string,
  originalSource = source
): TweakTargetMetadata[] {
  const sourceHash = createHash("sha256").update(source).digest("hex")
  const originals = originalSource === source ? null : tweakTargetsForSource(originalSource, file)
  const locations = enumerateTweakLocations(source, file)
  let host = -1
  let component = -1
  return locations.map((entry, index) => {
    // The button of a `Buttons` tag takes no number of its own, and a component
    // counts apart: an unsaved edit kept from before still finds its tag.
    if (entry.component) component += 1
    else if (entry.attribute === "className") host += 1
    const literals =
      entry.className.kind === "literal"
        ? [entry.className.literal]
        : entry.className.kind === "cn"
          ? entry.className.literals
          : []
    const conditional = entry.className.kind === "cn"
      ? entry.className.conditionalClassValues.flatMap((value) => value.split(/\s+/).filter(Boolean)) : []
    return {
      loc: entry.loc,
      sourcePath: entry.component ? `component.${component}` : `jsx.${host}${entry.attribute === "className" ? "" : ".button"}`,
      tag: entry.tag,
      sourceHash,
      sourceClassTokens: literals.flatMap((literal) =>
        literal.value.trim() ? literal.value.trim().split(/\s+/) : []
      ),
      ...(originals?.length === locations.length && originals[index]?.tag === entry.tag
        ? { originalSourceClassTokens: originals[index].sourceClassTokens } : {}),
      ...(conditional.length ? { conditionalClassTokens: conditional } : {}),
      editable: entry.className.kind !== "unsupported",
      templateWide: entry.templateWide,
      ...(entry.component ? { component: entry.component } : {}),
    }
  })
}
