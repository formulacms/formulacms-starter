import "server-only"
import type { ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"
import { ChromeBoundary } from "@/components/public/chrome-boundary"

export type Part<Props> = (props: Props) => ReactNode | Promise<ReactNode>

/** React's own signal that `use()` waits. React must receive it, so it is not a fault. */
const isReactWaiting = (error: unknown) => error instanceof Error && error.message.startsWith("Suspense Exception")

function emptyPlace(fault: string, error: unknown) {
  unstable_rethrow(error)
  if (process.env.NODE_ENV === "development" || isReactWaiting(error)) throw error
  console.error(fault, error)
  return null
}

type SitePartProps<Props> = { part: Part<Props>; props: Props; /** The sentence for the log. */ fault: string }

function CalledPart<Props extends object>({ part: Part, props, fault }: SitePartProps<Props>) {
  // The server cannot call a client component. ChromeBoundary catches its faults.
  if ("$$typeof" in Part) return <Part {...props} />
  try {
    const place = Part(props)
    return place instanceof Promise ? place.catch((error: unknown) => emptyPlace(fault, error)) : place
  } catch (error) {
    return emptyPlace(fault, error)
  }
}

/**
 * The header, the footer or the scripts of the site. When one throws, its place
 * stays empty, the page stays, and the error goes to the log; in development
 * Next.js shows the error. There is no `<Suspense>` here on purpose: on a page of more than
 * 12.8 KB React then sends the finished header or footer in a hidden element at
 * the end, and a visitor without JavaScript never sees it (facebook/react#35460).
 */
export function SitePart<Props extends object>(part: SitePartProps<Props>) {
  return (
    <ChromeBoundary>
      <CalledPart {...part} />
    </ChromeBoundary>
  )
}
