"use client"

import { createContext, useContext } from "react"

/** Where the menus, dialogs and tooltips inside a public surface open. One
 * context for the surface of the site (`site/parts/ui/public-surface`) and for
 * the controls of formulacms that open inside it.
 * undefined retains Radix's document.body default for admin consumers. null is
 * a public surface whose same-document host has not mounted yet; never portal
 * into the admin document body while waiting for that host. */
export const PublicPortalContainer = createContext<HTMLElement | null | undefined>(
  undefined
)

export function usePublicPortalContainer() {
  return useContext(PublicPortalContainer)
}
