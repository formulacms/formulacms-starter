import { PLACEHOLDER_IMAGE_URL } from "@/convex/lib/blocks/primitives"
import { findExpectedSpacingUtility, heldByCondition, scopedSpacingSuffix } from "@/lib/blocks/visual-tweak/spacing-operation"
import { lookRow } from "./colour-rows"
import type { EditRow, PendingEdits, PendingTweakTarget } from "./visual-tweak-reducer"

/** The strength of the picture that a part gets at the next Save. Undefined: it gets none. */
export const draftedPicture = (loc: string, edits: PendingEdits) => edits[loc]?.picture?.suffix || undefined

/** The changes of one pick: a block has one background picture, so it leaves every other part. Without a strength the picture goes. */
export function pickPicture(part: PendingTweakTarget, strength: string | null, targets: readonly PendingTweakTarget[], edits: PendingEdits): EditRow[] {
  return [...targets.filter(({ loc }) => loc !== part.loc && draftedPicture(loc, edits)).map((other) => lookRow(other, "picture", null)), lookRow(part, "picture", strength)]
}

/** The strength of the picture that the block has, and the picture itself. Undefined: a condition or own code sets it. */
export function savedStrength(targets: readonly PendingTweakTarget[], edits: PendingEdits) {
  const picture = targets.find(({ background }) => background === "picture")
  if (!picture?.editable || heldByCondition(picture.conditionalClassTokens, "opacity", "desktop")) return
  const edit = edits[picture.loc]?.opacity
  const token = findExpectedSpacingUtility(picture.sourceClassTokens, "opacity", "desktop")
  return { picture, strength: (edit ? edit.suffix : token && scopedSpacingSuffix(token, "opacity", "desktop")) || "100" }
}
export const changeStrength = (picture: PendingTweakTarget, strength: string): EditRow[] => [lookRow(picture, "opacity", strength === "100" ? null : strength)]

/** Draws the picture of the draft in the canvas as the grey sample that it has after Save. The answer takes it away. */
export function paintPicture(doc: Document, rows: readonly EditRow[]): () => void {
  const undo: (() => void)[] = []
  for (const { axis, edit } of rows) {
    if (axis !== "picture" || edit.remove) continue
    for (const part of doc.querySelectorAll<HTMLElement>("[data-tweak-loc]")) {
      if (part.dataset.tweakLoc !== edit.target.loc) continue
      const { position, isolation } = part.style
      if (/^(?:static)?$/.test(doc.defaultView!.getComputedStyle(part).position)) part.style.position = "relative"
      part.style.isolation = "isolate"
      const picture = doc.createElement("img")
      picture.src = PLACEHOLDER_IMAGE_URL
      picture.alt = ""
      // A click takes the part behind it. The corners are those of the part.
      Object.assign(picture.style, { position: "absolute", inset: "0", zIndex: "-10", width: "100%", height: "100%", maxWidth: "none",
        objectFit: "cover", borderRadius: "inherit", pointerEvents: "none", opacity: `${edit.suffix}%` })
      part.prepend(picture)
      undo.push(() => { picture.remove(); Object.assign(part.style, { position, isolation }) })
    }
  }
  return () => undo.forEach((step) => step())
}
