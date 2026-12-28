import type { ReactNode } from "react"
import { PublicSurface } from "@/lib/site/parts.generated"

export type PublicSiteShellProps = {
  /** The header of the site, rendered on the server (`lib/blocks/public-site-chrome.server`). */
  header: ReactNode
  footer: ReactNode
  children: ReactNode
}

/** The same layout wrappers are used by public Pages and previews. */
export function PublicSiteShell({
  header,
  footer,
  children,
}: PublicSiteShellProps) {
  return (
    <PublicSurface className="flex min-h-screen flex-col">
      {header}
      <main className="flex-1">{children}</main>
      {footer}
    </PublicSurface>
  )
}
