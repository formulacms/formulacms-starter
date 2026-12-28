"use client"

import { useState } from "react"

/**
 * The state of the phone menu. Give `open` and `setOpen` to Radix Dialog, which
 * holds the focus, closes with Escape and gives the focus back. Give `close` as
 * `onNavigate` to each `MenuLink` in it: the header stays when the page changes.
 */
export function usePhoneMenu() {
  const [open, setOpen] = useState(false)
  return { open, setOpen, close: () => setOpen(false) }
}
