"use client"

import type { CSSProperties, ReactNode } from "react"
import { usePathname } from "next/navigation"
import { usePresentationLocale, VisitorPageContext } from "@/components/public/presentation-locale"
import { pagePathWithLocale } from "@/lib/i18n/presentation-locale"
import { openerOf } from "./use-block-link"

/** `group-hover:` and the like, but not `group-hover/name:`. */
const PLAIN_GROUP_VARIANT = /(?:^|[\s:])group-(?:\[[^\]]*\]|[^\s:/[])+:/

/**
 * A site keeps its own copy of the menu part, and older copies have a plain
 * `group` on the list: `group-hover:` in a block then reacts to the mouse
 * anywhere in the menu. The mark goes, unless the site uses it for its own look.
 */
function freeOfMenuGroup(place: HTMLElement) {
  const list = place.closest("[data-slot=navigation-menu-list].group")
  if (!list) return
  const isUsed = [...list.querySelectorAll("[class*='group-']")].some(
    (element) =>
      !place.contains(element) &&
      PLAIN_GROUP_VARIANT.test(element.getAttribute("class") ?? "")
  )
  if (!isUsed) list.classList.remove("group")
}

/**
 * The accordion part, which a site owns, styles each link and paragraph inside an
 * answer, and the phone menu is such an accordion. These are its rules, and the
 * same rules that end where the blocks begin. Tailwind reads both forms here.
 */
const RULES_THAT_END_AT_THE_BLOCKS = [
  ["[&_a]:underline", "[&_a:not(:where([data-menu-blocks]_*))]:underline"],
  ["[&_a]:underline-offset-3", "[&_a:not(:where([data-menu-blocks]_*))]:underline-offset-3"],
  ["[&_a]:hover:text-foreground", "[&_a:not(:where([data-menu-blocks]_*))]:hover:text-foreground"],
  ["[&_p:not(:last-child)]:mb-4", "[&_p:not(:last-child,:where([data-menu-blocks]_*))]:mb-4"],
] as const

/**
 * Only the accordion around the blocks gets the shorter reach, so an accordion of
 * a page, one inside a block and a menu without blocks keep their look.
 */
function keepMenuLookOutside(place: HTMLElement) {
  for (let around = place.parentElement; around; around = around.parentElement)
    for (const [rule, ending] of RULES_THAT_END_AT_THE_BLOCKS) around.classList.replace(rule, ending)
}

/** Hidden and clip cut without a scroll bar. */
const cuts = (part: Element) => /^(hidden|clip)( (hidden|clip))?$/.test(getComputedStyle(part).overflow)
const scrolls = (part: Element) => /auto|scroll/.test(getComputedStyle(part).overflow)

/**
 * The accordion part cuts all that lies outside its panel, which its movement
 * needs. So a ring, a shadow or a focus line at the edge of a block was cut, and
 * the fixed height of its inner part cut a form that grew with its errors. For the
 * panel around the blocks only: at the sides the cut moves out to the edge of the
 * menu, and the height follows the blocks. Above and below, the place of the blocks
 * has a space of its own, so nothing of a block lies over the title of the panel.
 *
 * Radix measures the height once, when the panel opens, and gives it as a variable.
 * The parts inside get `auto` in its place, also around and on a part that scrolls in
 * the file of a site. A height or a limit that the site sets itself stays.
 */
function showWholeBlocks(place: HTMLElement) {
  const panel = place.closest("[data-slot=accordion-content]")
  if (!panel) return
  const inner = [...panel.children].find((part) => part.contains(place)) as HTMLElement
  const ownHeight = inner.style.getPropertyValue("--radix-accordion-content-height")
  inner.style.setProperty("--radix-accordion-content-height", "auto")
  const cutting: HTMLElement[] = []
  let menu = place.parentElement!
  for (; panel.contains(menu) && !scrolls(menu); menu = menu.parentElement!)
    if (cuts(menu)) cutting.push(menu)
  while (menu.parentElement && !cuts(menu) && !scrolls(menu)) menu = menu.parentElement

  // What a site wrote on the part itself. `padding: 0 var(--gap)` has a value under its short name only.
  const own = cutting.map(({ style }) =>
    ["margin", "padding", "margin-left", "margin-right", "padding-left", "padding-right"]
      .map((name) => [name, style.getPropertyValue(name)] as const)
      .filter(([, value]) => value)
  )
  const giveSidesBack = () => cutting.forEach(({ style }, index) => {
    style.marginLeft = style.marginRight = style.paddingLeft = style.paddingRight = ""
    for (const [name, value] of own[index]!) style.setProperty(name, value)
  })
  const widen = () => {
    giveSidesBack()
    if (!cutting.length) return
    const width = place.offsetWidth
    const outer = cutting.at(-1)!.getBoundingClientRect()
    const start = menu.getBoundingClientRect().left + menu.clientLeft
    const left = Math.max(0, outer.left - start)
    const right = Math.max(0, start + menu.clientWidth - outer.right)
    for (const part of cutting) {
      const { marginLeft, marginRight, paddingLeft, paddingRight } = getComputedStyle(part)
      part.style.marginLeft = `${parseFloat(marginLeft) - left}px`
      part.style.marginRight = `${parseFloat(marginRight) - right}px`
      part.style.paddingLeft = `${parseFloat(paddingLeft) + left}px`
      part.style.paddingRight = `${parseFloat(paddingRight) + right}px`
    }
    // A site can give its panel a fixed width. Then the blocks keep theirs.
    if (place.offsetWidth !== width) giveSidesBack()
  }

  widen()
  // A phone that turns can give the menu another space at its sides.
  const size = new ResizeObserver(widen)
  size.observe(menu)
  return () => {
    size.disconnect()
    giveSidesBack()
    inner.style.setProperty("--radix-accordion-content-height", ownHeight)
  }
}

/**
 * Radix closes a panel when the mouse has left it, and the words that a visitor
 * typed in a form of a block go with it, and so do its errors and its answer.
 * Radix forgets that closing when the mouse enters the panel. So while the
 * visitor types in a field of a block, and after a form was sent, a mouse that
 * leaves counts as one that entered: Escape, a click outside, another item of the
 * menu and a link close the panel as before. This is here, around the blocks, so
 * that the header file of a site needs no line for it.
 */
function keepFormOpen(place: HTMLElement) {
  // A panel that opens again has a new place, so this is about one visit to it.
  let isSent = false
  const onSubmit = () => { isSent = true }
  const isTyping = () => place.contains(document.activeElement) && document.activeElement!.matches("input, select, textarea")
  const onLeave = ({ target, relatedTarget, pointerType }: PointerEvent) => {
    if (pointerType !== "mouse" || !(isSent || isTyping())) return
    const opener = openerOf(place)
    const panel = opener && document.getElementById(opener.getAttribute("aria-controls")!)
    const left = [opener, panel].some((part) => part?.contains(target as Node) && !part.contains(relatedTarget as Node | null))
    if (left) panel!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType }))
  }
  // On the window: after React, which then has told Radix that the mouse left.
  window.addEventListener("pointerout", onLeave)
  // On the way down: the code of a form can stop the event.
  place.addEventListener("submit", onSubmit, true)
  return () => {
    window.removeEventListener("pointerout", onLeave)
    place.removeEventListener("submit", onSubmit, true)
  }
}

function prepare(place: HTMLElement | null) {
  if (!place) return
  freeOfMenuGroup(place)
  keepMenuLookOutside(place)
  const ends = [showWholeBlocks(place), keepFormOpen(place)]
  return () => ends.forEach((end) => end?.())
}

/** The place of the drawn blocks in a panel of the menu. */
export function MenuBlocksPlace({ children }: { children: ReactNode }) {
  const page = pagePathWithLocale(usePathname(), usePresentationLocale())
  return (
    // A panel has its own space around: the blocks need only the space between them.
    // Inline, not a class: the stylesheet sets the shared block space in one place only.
    <div
      ref={prepare}
      data-menu-blocks=""
      // The phone menu has small text. Words without a size of their own start from the size of a page.
      // A pasted block paints nothing outside its own box (`contain-paint`). On a page its space
      // is part of that box; here it gets room around it, for a ring, a shadow or a focus line.
      // What it draws there also takes a press, so the room is never more than the space that lies
      // between it and a link or a title: one number for the room and for the space that the phone
      // menu keeps free, and the least space that the computer menu has (`mb-4`, `p-4`). The cut is
      // on the wrapper: a block can move itself (`-translate-y-8`), and a cut on it would move too.
      className="space-y-6 text-base in-data-[slot=accordion-content]:pb-(--menu-block-room) in-data-[slot=accordion-content]:first:pt-(--menu-block-room) [&>[data-block-space]:has(>.contain-paint)]:[clip-path:inset(calc(-1*var(--menu-block-room)))] [&>[data-block-space]>.contain-paint]:[contain:layout]"
      style={{
        "--public-block-padding": "0px",
        "--menu-block-room": "calc(var(--spacing) * 4)",
        // An accordion in a block would take the height of the phone panel for its own while Radix measures it.
        "--radix-collapsible-content-height": "initial",
      } as CSSProperties}
    >
      {/* The menu is drawn once for every page, so only the browser knows the page of a form in it. */}
      <VisitorPageContext value={page}>{children}</VisitorPageContext>
    </div>
  )
}
