"use client"

import { useState } from "react"
import { usePathname } from "next/navigation"
import { openerOf, useBlockLink } from "./use-block-link"

/**
 * The state of the phone menu. Give `open` and `setOpen` to Radix Dialog, which
 * holds the focus, closes with Escape and gives the focus back. Give `close` as
 * `onNavigate` to each `MenuLink` in it: the header stays when the page changes.
 * A link in a block has no `onNavigate`: its click closes the menu here, and so
 * does each change of the page.
 */
export function usePhoneMenu() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [openedOn, setOpenedOn] = useState(pathname)
  if (openedOn !== pathname) {
    setOpenedOn(pathname)
    setOpen(false)
  }
  useBlockLink(open, (blocks) => {
    const dialog = blocks.closest("[role=dialog]")
    const button = dialog && openerOf(dialog)
    // Radix gives the focus to the button after the menu is gone, and the page then
    // scrolls back to the button, away from the place of the link (radix-ui/primitives 3059).
    if (button)
      dialog.addEventListener("focusScope.autoFocusOnUnmount", (event) => {
        event.preventDefault()
        button.focus({ preventScroll: true })
      }, { once: true })
    setOpen(false)
  })
  return { open, setOpen, close: () => setOpen(false) }
}
