import "server-only"
import type { ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"
import { ChromeBoundary } from "@/components/public/chrome-boundary"
import { SiteFooter, SiteHeader } from "@/lib/site/chrome.generated"
import { loadPublicSiteShell } from "./public-site-shell.server"

type Part<Props> = (props: Props) => ReactNode | Promise<ReactNode>

/** React's own signal that `use()` waits. React must receive it, so it is not a fault. */
const isReactWaiting = (error: unknown) => error instanceof Error && error.message.startsWith("Suspense Exception")

function emptyPlace(name: string, error: unknown) {
  unstable_rethrow(error)
  if (process.env.NODE_ENV === "development" || isReactWaiting(error)) throw error
  console.error(`The ${name} of the site is not shown, because it has an error.`, error)
  return null
}

/**
 * The header or the footer of the site. When it throws, its place stays empty,
 * the page stays, and the error goes to the log; in development Next.js shows
 * the error. There is no `<Suspense>` here on purpose: on a page of more than
 * 12.8 KB React then sends the finished header or footer in a hidden element at
 * the end, and a visitor without JavaScript never sees it (facebook/react#35460).
 */
function ChromePart<Props extends object>({ name, part: Part, props }: { name: string; part: Part<Props>; props: Props }) {
  // The server cannot call a client component. ChromeBoundary catches its faults.
  if ("$$typeof" in Part) return <Part {...props} />
  try {
    const place = Part(props)
    return place instanceof Promise ? place.catch((error: unknown) => emptyPlace(name, error)) : place
  } catch (error) {
    return emptyPlace(name, error)
  }
}

/** The header and the footer of the site, for the slots of `PublicSiteShell`. The public layout and the page preview use the same ones. */
export async function renderPublicSiteChrome(
  ...args: Parameters<typeof loadPublicSiteShell>
) {
  const { header, footer } = await loadPublicSiteShell(...args)
  return {
    header: (
      <ChromeBoundary>
        <ChromePart name="header" part={SiteHeader} props={header} />
      </ChromeBoundary>
    ),
    footer: (
      <ChromeBoundary>
        <ChromePart name="footer" part={SiteFooter} props={footer} />
      </ChromeBoundary>
    ),
  }
}
