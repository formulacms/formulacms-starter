"use client"

import { useLayoutEffect } from "react"

// A part of a block, not one of the editor itself.
const inBlock = (part: string) =>
  `:is([data-public-simulator], [data-preview-block-occurrence]) ${part}:not([data-preview-chrome], [data-preview-chrome] *)`
const LINK = inBlock(':is(a, button, [role="button"])')
const FIELD = "[data-preview-field], [data-sim-field]"
const PSEUDO = ["::before", "::after"]

// In layer `theme` an !important rule wins over the site's own classes.
const RULES = `@layer theme {
  [data-cover-before]::before, [data-cover-after]::after,
  [data-link-cover] { pointer-events: none !important; }
  [data-under-cover] { pointer-events: auto !important; }
}`

const outOfFlow = (el: Element) => /^(absolute|fixed)$/.test(getComputedStyle(el).position)
/** Words for a screen reader only have a box of 1px. */
const hasBox = (el: Element) => {
  const { width, height } = el.getBoundingClientRect()
  return width > 1 && height > 1
}
/** A link, or an empty part of one, that is laid over the card and shows no colour, picture or words. */
function isCover(el: Element): boolean {
  const { backgroundColor, backgroundImage } = getComputedStyle(el)
  return (
    outOfFlow(el) &&
    /^rgba\(.*, 0\)$|\/ 0\)$/.test(backgroundColor) &&
    !backgroundImage.includes("(") &&
    PSEUDO.every((part) => /^(none|normal|""|)$/.test(getComputedStyle(el, part).content)) &&
    [...el.childNodes].every((node) =>
      node instanceof Element ? !hasBox(node) || isCover(node) : !node.nodeValue?.trim() || !hasBox(el)
    )
  )
}
function mark() {
  const cards = new Set<Element | null>()
  for (const el of document.querySelectorAll<HTMLElement>(`${LINK}, ${LINK} *`)) {
    const cover = el.matches(`${LINK}, :empty`) && isCover(el)
    el.toggleAttribute("data-link-cover", cover)
    if (cover) cards.add(el.offsetParent)
    // A link, or its title, stretched over the card. A larger touch area of a
    // small link reaches past its box, or lies on the link itself, and stays.
    for (const part of PSEUDO) {
      const s = getComputedStyle(el, part)
      const stretched =
        getComputedStyle(el).position === "static" &&
        s.position === "absolute" &&
        [s.top, s.right, s.bottom, s.left].every((side) => side === "0px")
      el.toggleAttribute(`data-cover-${part.slice(2)}`, stretched)
      if (stretched) cards.add(el.offsetParent)
    }
  }
  // A tick box that the words beside it draw: the input itself cannot be seen.
  for (const el of document.querySelectorAll<HTMLElement>(inBlock("input"))) {
    const cover = outOfFlow(el) && getComputedStyle(el).opacity === "0"
    el.toggleAttribute("data-link-cover", cover)
    if (cover) cards.add(el.offsetParent)
  }
  // Such a card often takes the pointer from its texts, for the link. What is
  // laid over a picture, or cannot be seen, stays as it is.
  for (const el of document.querySelectorAll(FIELD))
    el.toggleAttribute(
      "data-under-cover",
      !outOfFlow(el) &&
        [...cards].some((card) => card?.contains(el)) &&
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
}

/** Edit mode of both previews: the pointer goes through what a link lays over
 * its card, and through an input that is laid over its words and cannot be
 * seen, so that the browser itself finds the text or picture below. */
export function LinkCovers() {
  useLayoutEffect(() => {
    mark()
    const resized = new ResizeObserver(mark)
    const changed = new MutationObserver(mark)
    resized.observe(document.documentElement)
    changed.observe(document, { subtree: true, childList: true, attributeFilter: ["class", "style"] })
    return () => [resized, changed].forEach((observer) => observer.disconnect())
  }, [])
  return <style>{RULES}</style>
}
