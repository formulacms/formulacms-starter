import type { TweakTargetMetadata } from "./tweak-target"

export type GapAxis = "gap-x" | "gap-y"
/** The fixed source rule plus actual normal-flow child boxes; never infer lists from text. */
export function gapAxesForElement(
  element: HTMLElement,
  target: TweakTargetMetadata,
  targetFor: (loc: string) => TweakTargetMetadata | undefined
): GapAxis[] {
  const win = element.ownerDocument.defaultView
  if (!win || !target.editable) return []
  const display = win.getComputedStyle(element).display
  if (!["flex", "inline-flex", "grid", "inline-grid"].includes(display)) return []
  const children = Array.from(element.children).filter(child => {
    const style = win.getComputedStyle(child), box = child.getBoundingClientRect()
    return style.display !== "none" && !["hidden", "collapse"].includes(style.visibility) && !["absolute", "fixed"].includes(style.position) && box.width > 0 && box.height > 0
  })
  if (children.length < 2) return []
  const classes = target.sourceClassTokens
  const columns = classes.includes("grid") && classes.some(token => /^(?:(?:(?:max-)?(?:sm|md|lg|xl|2xl)):)*grid-cols-(?!1$|none$|subgrid$).+$/.test(token)) ||
    classes.includes("flex-col") && classes.some(token => /^(?:(?:max-)?(?:sm|md|lg|xl|2xl):)+flex-row$/.test(token))
  const repeated = children.every(child => targetFor((child as HTMLElement).dataset.tweakLoc ?? "")?.templateWide === true)
  if (target.tag !== "Buttons" && !columns && !repeated) return []
  const boxes = children.map(child => child.getBoundingClientRect())
  let horizontal = false, vertical = false
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]
    const sameLine = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
    if (sameLine && (a.right <= b.left + 1 || b.right <= a.left + 1)) horizontal = true
    if (a.bottom <= b.top + 1 || b.bottom <= a.top + 1) vertical = true
  }
  return [...(horizontal ? ["gap-x" as const] : []), ...(vertical ? ["gap-y" as const] : [])]
}
