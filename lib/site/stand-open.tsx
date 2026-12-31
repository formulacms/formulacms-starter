"use client"

import { useLayoutEffect, useRef, type ReactNode } from "react"

/** What a closed part can be when it opens. `revert`: what a browser makes of its tag. */
const DISPLAYS = ["revert", "block", "flex", "grid", "inline", "inline-block", "inline-flex", "inline-grid", "list-item", "table", "contents", "flow-root"]
// In layer `theme` an !important rule wins over the CSS of the paste and over the classes of the block.
const RULES = `@layer theme {
  [data-looked-at] *, [data-stands-open] { transition: none !important; }
  [data-stands-open~="opacity"] { opacity: 1 !important; }
  [data-stands-open~="visibility"] { visibility: visible !important; }
  [data-stands-open~="place"] { transform: none !important; translate: none !important; }
  [data-stands-open~="height"] { height: auto !important; max-height: none !important; overflow: visible !important; }
${DISPLAYS.map((display) => `  [data-stands-open~="${display}"] { display: ${display} !important; }`).join("\n")}
}`
const PICTURE = "img, svg, picture, video"
const hasWords = (el: Element) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue!.trim())

/** Whether the middle of the element lies in the box. */
function isIn(el: Element, box: Element) {
  const { x, y, width, height } = el.getBoundingClientRect(), { left, top, right, bottom } = box.getBoundingClientRect()
  return x + width / 2 >= left && x + width / 2 <= right && y + height / 2 >= top && y + height / 2 <= bottom
}
/** Whether it lies beside the block, or beside a box in it that cuts off what goes past its edge. */
function isOutside(el: Element, block: Element) {
  for (let box = el.parentElement; box && block.contains(box); box = box.parentElement)
    if ((box === block || /hidden|clip|auto|scroll/.test(getComputedStyle(box).overflow)) && !isIn(el, box)) return true
  return false
}

type Look = { selector: string; style: CSSStyleDeclaration; isAsked: boolean }
/** The rules of the page that open or close a part. `isAsked`: a condition, such as a width, decides. */
function looksIn(rules: Iterable<CSSRule>, parent = "", isAsked = false): Look[] {
  return [...rules].flatMap((rule) => {
    const { selectorText: own, style, cssRules, styleSheet } = rule as CSSStyleRule & CSSImportRule
    const selector = own && parent ? (own.includes("&") ? own : `& :is(${own})`).replaceAll("&", `:is(${parent})`) : own || parent
    return [
      ...(selector && style && (style.display || style.height || style.maxHeight) ? [{ selector, style, isAsked }] : []),
      ...looksIn(styleSheet?.cssRules ?? cssRules ?? [], selector, isAsked || (!styleSheet && ("media" in rule || "containerQuery" in rule))),
    ]
  })
}
function looksOfPage() {
  return [...document.styleSheets].flatMap((sheet) => {
    // The browser does not show the rules of another address.
    try { return looksIn(sheet.cssRules) } catch { return [] }
  })
}
/** How a part with words opens that shows nothing at any width. A part that a width closes, such as a menu for the phone, stays closed:
 * the same words can stand in another part for this width. */
function opened(part: Element, all: () => Look[]) {
  const { display, overflow } = getComputedStyle(part)
  const isShut = display !== "none" && display !== "inline" && /hidden|clip/.test(overflow) && !part.clientHeight && part.scrollHeight > 0
  if ((display !== "none" && !isShut) || !part.textContent?.trim()) return undefined
  const looks = all().filter(({ selector, style }) => (isShut ? style.height || style.maxHeight : style.display) && part.matches(selector))
  if (looks.some(({ isAsked }) => isAsked)) return undefined
  const shown = looks.findLast(({ style }) => style.display !== "none")?.style.display ?? ""
  return isShut ? "height" : DISPLAYS.includes(shown) ? shown : "revert"
}

function mark(block: Element) {
  const parts = [...block.querySelectorAll("*:not(style, script, svg *, [data-preview-chrome], [data-preview-chrome] *)")]
  const texts = parts.filter(hasWords)
  block.setAttribute("data-looked-at", "")
  for (const part of parts) part.removeAttribute("data-stands-open")
  let looks: Look[] | undefined
  for (const part of parts) {
    // An empty part, such as a shade over a picture, holds nothing to correct.
    if (!part.textContent?.trim() && !part.matches(PICTURE) && !part.querySelector(PICTURE)) continue
    const way = opened(part, () => looks ??= looksOfPage())
    // Its place and its look can be read only when it is open.
    if (way) part.setAttribute("data-stands-open", way)
    const { opacity, visibility, transform, translate, position } = getComputedStyle(part)
    const hidden = [
      way,
      opacity === "0" && "opacity",
      visibility === "hidden" && getComputedStyle(part.parentElement!).visibility !== "hidden" && "visibility",
      [transform, translate].some((shift) => shift && shift !== "none") && isOutside(part, block) && "place",
    ].filter(Boolean)
    if (!hidden.length) continue
    part.setAttribute("data-stands-open", hidden.join(" "))
    // The next slide, or a menu over the section, would lie on words that the site owner can read now.
    if (/absolute|fixed/.test(position) && texts.some((text) => !part.contains(text) && isIn(text, part) && text.checkVisibility({ opacityProperty: true, visibilityProperty: true })))
      part.removeAttribute("data-stands-open")
  }
  // The browser takes the new look in before transitions count again, so nothing moves.
  block.getBoundingClientRect()
  block.removeAttribute("data-looked-at")
}

/** Where no script runs: a part of the block that its CSS hides until the script shows it stands open, so that the site owner can correct it. */
export function StandOpen({ children }: { children: ReactNode }) {
  const end = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const block = end.current?.closest("[data-block]")
    if (!block) return
    const look = () => mark(block)
    look()
    const resized = new ResizeObserver(look), changed = new MutationObserver(look)
    resized.observe(block)
    changed.observe(block, { subtree: true, childList: true, attributeFilter: ["class", "style"] })
    // A style file that comes later, such as the one of a saved change.
    document.addEventListener("load", look, true)
    return () => {
      resized.disconnect()
      changed.disconnect()
      document.removeEventListener("load", look, true)
    }
  }, [])
  return <>{children}<span ref={end} hidden /><style href="stand-open" precedence="default">{RULES}</style></>
}
