import type { ReactNode } from "react"

/** Shared by client settings forms; actions stay in the normal tab order. */
export function PinnedPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle: string
  actions?: ReactNode
}) {
  // Production keeps normal spacing; app/globals.css adds clearance only
  // while the fixed development badge is present.
  return (
    <header
      data-pinned-page-header
      className="sticky top-0 z-20 flex w-full max-w-2xl items-end justify-between gap-3 border-b bg-background pb-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {actions && (
        <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
          {actions}
        </div>
      )}
    </header>
  )
}
