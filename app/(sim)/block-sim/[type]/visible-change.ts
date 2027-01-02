import type { SiteColour } from "@/lib/blocks/authoring/style-values"
import { SITE_CORNER } from "@/lib/blocks/visual-tweak/map-target"
import { borderProperties, colourName, cornerProperties, emitScopedSpacingUtility, scopedSpacingSuffix, isBorder, isColour, isCorner, isLine, isLook, isRich, isText, plainText } from "@/lib/blocks/visual-tweak/spacing-operation"
import type { TweakScope } from "@/lib/blocks/visual-tweak/class-operations"
import { colourValue, drawnColour, isDark, isSide, ringOf, wordsOf, written, type ColourUse } from "./colour-rows"
import { elementsOf } from "./part-element"
import type { PendingTweakTarget, ToolbarSpacingAxis } from "./visual-tweak-reducer"

/** One class that Save wrote. `id`: its edit in the Save. `step`: changes with the same number were made at once.
 *  `was`: the class of the same use that it took the place of. */
export type SavedChange = { id: string; step?: number; stablePath: string; tag: string; axis: ToolbarSpacingAxis; scope: TweakScope; suffix: string; removed?: boolean; was?: string | null }
/** `wait`: the CSS of the class is not there yet. `later`: this view cannot tell. */
type Verdict = "seen" | "unseen" | "wait" | "later"

const SPACING: Record<string, string> = { pt: "padding-top", pr: "padding-right", pb: "padding-bottom", pl: "padding-left", mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left" }
const style = (element: Element) => element.ownerDocument.defaultView!.getComputedStyle(element)
const px = (value: string) => Number.parseFloat(value) || 0

/** What the browser gives an empty element in the same place. */
function probed<T>(beside: Element, set: (probe: HTMLElement) => void, read: (probe: HTMLElement) => T): T {
  const probe = beside.ownerDocument.createElement("div")
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;transition:none"
  set(probe)
  const host = /^(?:input|textarea|select|img|svg|hr|br|video|iframe)$/.test(beside.localName) ? beside.parentElement! : beside
  host.append(probe)
  try { return read(probe) } finally { probe.remove() }
}

/** Something that shows where the box of the element ends. */
const hasEdge = (element: Element) => {
  const { boxShadow, overflowX, backgroundImage } = style(element)
  return element.matches("img,video,input,textarea,select") || !!drawnColour(element, "background-color") || (backgroundImage || "none") !== "none" || !!drawnColour(element, "border-color") ||
    (!!boxShadow && boxShadow !== "none") || (!!overflowX && overflowX !== "visible")
}
/** The elements in it that draw words, or a picture in the colour of the words. */
function inkOf(element: Element) {
  const all = [element, ...element.querySelectorAll("*")]
  return all.filter((one) => one.localName === "svg" || one.matches("input,textarea,select") || [...one.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim()))
}
/** Where a field shows its words, or a picture itself. No element and no text node of the page tells it. */
function contentOf(element: Element) {
  const isPicture = element.matches("img,svg,video,canvas,iframe")
  if (!isPicture && !element.matches("textarea,select,input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden])")) return []
  const css = style(element)
  const box = element.getBoundingClientRect()
  const inset = (side: string) => px(css.getPropertyValue(`padding-${side}`)) + px(css.getPropertyValue(`border-${side}-width`))
  const [left, right, top, bottom] = [box.left + inset("left"), box.right - inset("right"), box.top + inset("top"), box.bottom - inset("bottom")]
  const { value, placeholder, selectedOptions, type } = element as HTMLInputElement & HTMLSelectElement
  // A date or a file shows words of the browser: nobody knows how long they are.
  if (isPicture || /^(?:date|time|month|week|datetime-local|file|image)$/.test(type)) return [left, right, top, bottom]
  const words = selectedOptions ? selectedOptions[0]?.text : value || placeholder
  if (!words) return []
  const wide = probed(element, (probe) => {
    for (const name of ["font", "letter-spacing", "text-transform"]) probe.style.setProperty(name, css.getPropertyValue(name))
    probe.style.whiteSpace = "pre"
    probe.textContent = words
  }, (probe) => probe.getBoundingClientRect().width)
  const align = css.textAlign.replace(/^start$/, css.direction === "rtl" ? "right" : "left").replace(/^end$/, css.direction === "rtl" ? "left" : "right")
  const shown = Math.min(wide, right - left)
  return [align === "center" ? (left + right) / 2 : align === "right" ? right : left, shown, element.localName === "textarea" ? top : (top + bottom) / 2]
}
/** What a visitor sees of an element: its box, its own words, and what a field or a picture shows. */
function placeOf(element: Element) {
  const words = [...element.childNodes].filter((node) => node.nodeType === 3 && node.nodeValue?.trim()).flatMap((node) => {
    const range = element.ownerDocument.createRange()
    range.selectNodeContents(node)
    return [...range.getClientRects()]
  })
  return [[element.getBoundingClientRect(), ...words].map(({ x, y, width, height }) => [x, y, width, height].map(Math.round)), contentOf(element).map(Math.round)]
}
/** Whether what the visitor sees has moved since before the Save: a fixed size, or a text in a line, can take a space without showing it. */
function moves(element: HTMLElement, changes: readonly SavedChange[]) {
  const there = changes.map(({ axis, suffix, scope }) => emitScopedSpacingUtility(axis, suffix, scope)).filter((token) => element.classList.contains(token))
  const old = changes.flatMap(({ was }) => was && !element.classList.contains(was) ? [was] : [])
  // The CSS of a class that no file has any more can be gone: its number does the same.
  const spaces = changes.flatMap(({ axis, scope, was }) => {
    const number = Number((was && scopedSpacingSuffix(was, axis, scope)) || NaN)
    return Number.isNaN(number) ? [] : [[SPACING[axis], `${number * 4}px`]]
  })
  const around = [element, element.parentElement, element.nextElementSibling, element.previousElementSibling, ...element.querySelectorAll("*")]
  const places = () => JSON.stringify(around.map((one) => one && placeOf(one)))
  const css = element.style.cssText
  element.style.setProperty("transition", "none", "important")
  const after = places()
  element.classList.remove(...there)
  element.classList.add(...old)
  for (const [name, value] of spaces) element.style.setProperty(name, value, "important")
  const before = places()
  for (const [name] of spaces) element.style.removeProperty(name)
  element.classList.remove(...old)
  element.classList.add(...there)
  places()
  element.style.cssText = css
  return before !== after
}
/** A picture or a gradient draws over the colour behind it: true, or undefined when it can let some of it through. */
function isCovered(element: Element) {
  const image = style(element).backgroundImage || "none"
  return image === "none" ? false : image.includes("url(") || /transparent|\/ 0?\.\d+\)|\/ 0\)|rgba\([^)]*, 0?(?:\.\d+)?\)/.test(image) ? undefined : true
}

function judgeOne(element: HTMLElement, { axis, scope, suffix }: SavedChange, target: PendingTweakTarget, site: readonly SiteColour[], together: readonly SavedChange[]): Verdict {
  if (!element.getClientRects().length || style(element).visibility !== "visible") return "later"
  const token = emitScopedSpacingUtility(axis, suffix, scope)
  const verdict = (shows: boolean, ready: () => boolean): Verdict => shows ? "seen" : ready() ? "unseen" : "wait"
  if (isLine(axis)) {
    if (axis === "ring") return ringOf(element, target) ? "unseen" : "seen"
    if (axis !== "border-style" || suffix !== "none") return "seen"
    return drawnColour(element, "border-color") ? "unseen" : "seen"
  }
  if (isColour(axis)) {
    const use = axis.replace("dark:", "") as ColourUse
    const night = axis.startsWith("dark:")
    // The other mode, or the pointer, shows this class.
    if (use.startsWith("hover:") || night !== isDark(element) && (night || [...element.classList].some((other) => other.startsWith(`dark:${token.replace(/-.*$/, "")}-`)))) return "later"
    const property = isRich(axis) ? "color" : use
    const value = colourValue(colourName(suffix), site)
    const wanted = written(probed(element, (probe) => { probe.style.borderStyle = "solid"; probe.style.borderWidth = "1px"; probe.style.setProperty(property, value) }, (probe) => style(probe).getPropertyValue(property === "border-color" ? "border-top-color" : property)))
    const ready = () => isRich(axis) || written(probed(element, (probe) => { probe.className = token.replace(/^dark:/, "") }, (probe) => style(probe).getPropertyValue(property === "border-color" ? "border-top-color" : property))) === wanted
    const isWanted = (colour: string) => written(colour) === wanted
    if (use === "background-color") {
      if (!isWanted(style(element).backgroundColor)) return verdict(false, ready)
      const covered = isCovered(element)
      return covered === undefined ? "later" : verdict(!covered, ready)
    }
    if (isRich(axis)) return verdict(isWanted(style(wordsOf(element)).color), ready)
    if (use === "color") { const ink = inkOf(element); return verdict(ink.length ? ink.some((one) => isWanted(style(one).color)) : isWanted(style(element).color), ready) }
    const sides = (["top", "right", "bottom", "left"] as const).filter((side) => (!isSide(use) || use === `border-${side}-color`) && px(style(element).getPropertyValue(`border-${side}-width`)) > 0)
    const shows = sides.some((side) => isWanted(style(element).getPropertyValue(`border-${side}-color`)))
    return colourName(suffix) === "transparent" ? sides.length && !shows ? "unseen" : "seen" : verdict(shows, ready)
  }
  if (isText(axis)) {
    const number = Number(suffix)
    const at = (one: Element) => plainText(axis) === "text" ? Math.abs(px(style(one).fontSize) - number) < 0.6 : Math.abs(px(style(one).lineHeight) / px(style(one).fontSize) - number) < 0.02
    const ink = isRich(axis) ? [wordsOf(element)] : inkOf(element)
    return verdict((ink.length ? ink : [element]).some(at), () => isRich(axis) || probed(element, (probe) => { probe.className = token }, at))
  }
  const isRound = isCorner(axis) || axis === SITE_CORNER
  const property = axis === SITE_CORNER ? "border-top-left-radius" : isCorner(axis) ? cornerProperties[axis] : isBorder(axis) ? borderProperties[axis] : SPACING[axis]
  // The space between two parts of a list has no part that shows it.
  if (!property) return "seen"
  const measure = (one: Element) => px(style(one).getPropertyValue(property))
  const classed = probed(element, (probe) => { probe.className = token; probe.style.borderStyle = "solid" }, measure)
  const wanted = axis === SITE_CORNER ? probed(element, (probe) => { probe.style.borderRadius = "var(--radius)" }, measure)
    : Number.isNaN(Number(suffix)) ? classed : Number(suffix) * 4
  const shows = Math.abs(measure(element) - wanted) < 0.6
  const ready = () => Math.abs(classed - wanted) < 0.6
  if (!shows) return verdict(false, ready)
  if (isRound) return verdict(hasEdge(element), ready)
  if (isBorder(axis)) return verdict(wanted === 0 || !!drawnColour(element, property.replace("width", "color") as ColourUse), ready)
  return !ready() ? "wait" : moves(element, together) ? "seen" : "unseen"
}

const targetOf = ({ stablePath, tag }: SavedChange, targets: readonly PendingTweakTarget[]) => targets.find((target) => (target.sourcePath ?? target.loc) === stablePath && target.tag === tag)
/** Whether somebody who looks at this canvas sees the change, on one of the places of its part. `all`: the changes of the same Save. */
export function judge(doc: Document, change: SavedChange, targets: readonly PendingTweakTarget[], site: readonly SiteColour[], all: readonly SavedChange[] = [change]): Verdict {
  if (change.removed) return "seen"
  // None came after this colour or width: the owner has hidden it himself.
  if (/^(?:border|width)$/.test(familyOf(change.axis)) && change.axis !== "border-style" && all.some(({ stablePath, axis, suffix }) => stablePath === change.stablePath && axis === "border-style" && suffix === "none")) return "later"
  const target = targetOf(change, targets)
  const verdicts = target ? elementsOf(doc, target).map((element) => judgeOne(element, change, target, site, togetherWith(change, all))) : []
  return (["seen", "unseen", "wait"] as const).find((verdict) => verdicts.includes(verdict)) ?? "later"
}

const BORDER = /border-(?:color|style|width|[a-z]+-color)$|^ring$/
const familyOf = (axis: string) => BORDER.test(axis) ? "border" : isLook(axis) ? axis.replace("dark:", "") : isCorner(axis) || axis === SITE_CORNER ? "corner" : isBorder(axis) ? "width" : SPACING[axis] ? "space" : axis
/** All that the owner changed at once with one control: a colour with its class for dark mode, a border with its ring, linked sides.
 *  After a reload nobody knows what came at once: then each side and corner goes alone. */
export function togetherWith(change: SavedChange, all: readonly SavedChange[]) {
  const family = familyOf(change.axis)
  const isSides = /^(?:corner|width|space)$/.test(family)
  return all.filter((other) => other === change || (other.stablePath === change.stablePath && familyOf(other.axis) === family && other.scope === change.scope &&
    (change.step === undefined ? !isSides : other.step === change.step)))
}
/** What the picture shows, with the sides that came at once with it: nobody needs a message for one of four linked sides. */
export const shownWith = (change: SavedChange, all: readonly SavedChange[]) =>
  change.removed || isLook(change.axis) ? [change] : togetherWith(change, all)
