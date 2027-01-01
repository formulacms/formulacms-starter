"use client"

import { useRef, useState, type MouseEvent, type PointerEvent } from "react"
import { flushSync } from "react-dom"
import { usePathname } from "next/navigation"
import { openerOf, useBlockLink } from "./use-block-link"

/** The item of the menu that opens a panel, when the mouse is on it. */
const panelItem = (target: EventTarget) =>
  (target as Element).closest("button[aria-expanded]")
const isOpen = (item: Element) => item.getAttribute("aria-expanded") === "true"

/**
 * The mouse in a main menu with panels: spread it on Radix `NavigationMenu`.
 * Radix opens a panel when the mouse arrives, and closes an open panel with
 * each click. A visitor who points and clicks then loses the panel. With this,
 * the first click after the mouse arrived leaves the panel open and the next
 * one closes it. Touch and keyboard stay as Radix has them. A link in a
 * block does not tell Radix to close the panel: its click closes the panel here,
 * and so does each change of the page.
 */
export function useMenuPanels() {
  const pathname = usePathname()
  const [value, setValue] = useState("")
  const [openedOn, setOpenedOn] = useState(pathname)
  if (openedOn !== pathname) {
    setOpenedOn(pathname)
    setValue("")
  }
  useBlockLink(value !== "", (blocks) => {
    // As Radix does for its own links.
    if (blocks.contains(document.activeElement)) openerOf(blocks)?.focus({ preventScroll: true })
    setValue("")
  })
  // The item where the mouse arrived while its panel was closed, until a click.
  const arrivedAt = useRef<Element | null>(null)

  return {
    value,
    // An opening is on the screen at once: a click or a move of the mouse in
    // the same moment would else still find the panel closed.
    onValueChange: (next: string) =>
      next ? flushSync(() => setValue(next)) : setValue(next),
    onPointerOver: ({ target, relatedTarget, pointerType }: PointerEvent) => {
      const item = panelItem(target)
      if (!item || item.contains(relatedTarget as Node | null)) return
      if (pointerType !== "mouse") arrivedAt.current = null
      else if (!isOpen(item)) arrivedAt.current = item
    },
    onClickCapture: (event: MouseEvent) => {
      const item = panelItem(event.target)
      if (!item) return
      // A key on a button also gives a click, with `detail` 0. Radix leaves a
      // click alone that is already handled.
      if (event.detail && item === arrivedAt.current && isOpen(item))
        event.preventDefault()
      arrivedAt.current = null
    },
  }
}

/** The free space that a moved panel keeps at the side of the window, in px. */
const MARGIN = 24

/**
 * The left edge of a panel: `start`, the place under its item, moved only as
 * far as the window needs. When there is no room for both margins, the panel
 * stands in the middle.
 */
function panelLeft(start: number, width: number, room: number): number {
  const margin = Math.max(0, Math.min(MARGIN, (room - width) / 2))
  return Math.max(margin, Math.min(start, room - margin - width))
}

/**
 * Keeps a panel of the main menu inside the window: give it as `ref` to Radix
 * `NavigationMenuContent`. It runs before the browser paints the panel, and
 * again when the window, the item or the panel changes its size.
 */
export function keepInWindow(panel: HTMLElement | null) {
  const item = panel?.offsetParent
  if (!panel || !item) return
  // Its box leaves out the scroll bar and the room kept for one; `clientWidth`
  // counts that room.
  const page = document.documentElement
  const place = () => {
    const { left } = item.getBoundingClientRect()
    // Not the box of the panel: that is smaller while the panel opens.
    const wanted = panelLeft(left, panel.offsetWidth, page.offsetWidth)
    panel.style.left = `${wanted - left}px`
    panel.style.right = "auto"
  }
  place()
  const sizes = new ResizeObserver(place)
  for (const box of [page, item, panel]) sizes.observe(box)
  return () => sizes.disconnect()
}
