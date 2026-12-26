import type { LossId } from "./check-types"
import { ownName } from "./paint-containment"

/** What a block may lose, each only with its evidence in the paste. `silent`: owner decision 2026-12-19, "strip , no message",
 * and what no visitor sees. */
export const allowedLosses: Readonly<Record<LossId, { silent: boolean }>> = {
  "page-overlay": { silent: true },
  "first-tag-outside": { silent: true },
  "link-in-sentence": { silent: false },
  "whole-card-link": { silent: false },
  "title-format": { silent: false },
  // The look of words inside one text, apart from its marks, the margins between its paragraphs, a line break that shows
  // only on some screens, a line break in the label of a link, which is plain text, and the space between that label and its icon.
  "text-format": { silent: false },
  // Nothing is lost: the paragraphs of one text stand in fields of their own.
  "separate-paragraphs": { silent: true },
  "row-difference": { silent: false },
  "hidden-words": { silent: false },
  "hidden-part": { silent: false },
  "refused-class": { silent: false },
  "style-attribute": { silent: false },
  "identifier": { silent: true },
  // The paste hides it until a script shows it. The block has no script, so it stays hidden there.
  "script-reveal": { silent: false },
  // What a click on it does. The button itself can stay.
  "script-button": { silent: false },
}

// Pull request 372 has an older copy of this rule in code/containment.ts. Whichever of the two merges second removes one.
const margin = /^-?m(?:[xytrblse]|bs|be)?-(.+)$/
/** A margin of the tag itself, also behind a condition. */
export const isMargin = (token: string) => margin.test(ownName(token) ?? "")
const wide = /^(?:(?:min-)?w|grid-cols)-(?:screen|[dsl]vw|\[(?:.*[^\d.])?100[dsl]?vw(?:[^a-z].*)?\])$/
/** A calculated width or a grid with one part as wide as the screen, such as `110vw`, or with parts that make it together. */
const reachesScreen = (utility: string) => {
  const [, value = ""] = /^(?:(?:min-)?w-\[calc\(|grid-cols-\[)(.+)/.exec(utility) ?? []
  const parts = [...value.matchAll(/(-?)_?([\d.]+)(?:[dsl]?vw|vmin|vmax)/g)].map(([, minus, part]) => Number(minus + part))
  return parts.some(part => Math.abs(part) >= 100) || parts.reduce((sum, part) => sum + part, 0) >= 100
}
// Position offsets in tailwindcss 4.3.5. inset-shadow and inset-ring are shadows, not offsets.
const offset = /^-?(?:inset(?:-(?:x|y|s|e|bs|be))?|top|right|bottom|left|start|end)-(?!shadow|ring)/

/** True when the token lets the block reach outside its place on the page, also behind a condition of the element itself. */
export function escapes(token: string, first: boolean) {
  const utility = ownName(token)
  if (utility === undefined) return false
  if (utility === "fixed" || utility === "sticky") return true
  if (!first) return false
  const space = margin.exec(utility)
  if (space) return space[1] !== "auto"
  return wide.test(utility) || reachesScreen(utility) || utility === "absolute" || offset.test(utility)
}
