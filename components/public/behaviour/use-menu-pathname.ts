"use client"

import { usePathname } from "next/navigation"
import { usePresentationLocale } from "@/components/public/presentation-locale"
import { resolveNavigationPathname } from "@/lib/i18n/presentation-locale"

/** The public address of the page that is shown, for `MenuLink`. */
export function useMenuPathname(): string {
  const presentation = usePresentationLocale()
  return resolveNavigationPathname(usePathname(), presentation)
}
