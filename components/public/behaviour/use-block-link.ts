"use client"

import { useEffect, useEffectEvent } from "react"

/** Whether this click takes the visitor from the open menu to a page or a place in this tab. */
function leavesMenu(event: MouseEvent, link: Element, blocks: Element): boolean {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const href = link.getAttribute("href") ?? ""
  if ((link.getAttribute("target") || "_self") !== "_self" || link.hasAttribute("download")) return false
  // A tab or a switch in the code of a block can be written as a link. `next/link` also stops the click, so that alone says nothing.
  if ((link.getAttribute("role") || "link") !== "link" || (href === "#" && event.defaultPrevented)) return false
  return !(href.length > 1 && href.startsWith("#") && blocks.contains(document.getElementById(href.slice(1))))
}

/**
 * Runs `onFollow` when the visitor follows a link in a block of an open menu,
 * with the place of the blocks (`MenuBlocksPlace`). The blocks are drawn on the
 * server and know no menu, so the click is read on the document: it counts for
 * every link of every block, and a header of a site needs no line for it.
 */
export function useBlockLink(open: boolean, onFollow: (blocks: Element) => void) {
  const onClick = useEffectEvent((event: MouseEvent) => {
    const link = event.target instanceof Element && event.target.closest("a[href]")
    const blocks = link && link.closest("[data-menu-blocks]")
    if (blocks && leavesMenu(event, link, blocks)) onFollow(blocks)
  })
  useEffect(() => {
    if (!open) return
    const listen = (event: MouseEvent) => onClick(event)
    document.addEventListener("click", listen)
    return () => document.removeEventListener("click", listen)
  }, [open])
}

/** The button that opened the panel or the dialog around `inside`. */
export const openerOf = (inside: Element) =>
  [...document.querySelectorAll<HTMLElement>("[aria-expanded=true][aria-controls]")].find((button) =>
    document.getElementById(button.getAttribute("aria-controls")!)?.contains(inside)
  )
