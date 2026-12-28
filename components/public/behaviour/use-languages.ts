"use client"

import { usePathname, useSearchParams } from "next/navigation"
import { useState } from "react"
import { useQuery_experimental } from "convex/react"
import { usePresentationLocale } from "@/components/public/presentation-locale"
import { api } from "@/convex/_generated/api"
import type { PublicMenuLanguage } from "@/lib/menu/public-contract"

/**
 * The languages that the visitor can choose for this page. `href` is null when
 * a language is not available here, or while `checking`. Give `onOpenChange` to
 * the list: the addresses are read when it opens for the first time.
 *
 * It reads the search parameters, so put the component that uses it in
 * `<Suspense>`. Show that component only when the site has two languages or more.
 */
export function useLanguages({
  locale: currentLocale,
  enabledLocales,
  defaultLocale,
  languageVersion,
}: Omit<PublicMenuLanguage, "homeLinks">) {
  const { publicPath } = usePresentationLocale()
  const routePathname = usePathname()
  const pathname = publicPath === undefined ? routePathname : (publicPath ?? "")
  const searchParams = useSearchParams()

  // Only resolve translated URLs once the menu has actually been opened.
  //
  // This component renders in the public site header, so it is on EVERY public
  // page. Both queries below are client subscriptions: they bypass the
  // `unstable_cache` layer in lib/cms/cache.ts that wraps the server render
  // path, and `resolveLocalizedPathQuery` on a non-default locale scans up to
  // 500 full page documents (its read set is effectively the whole `pages`
  // table, so any page write invalidates it for every path and locale). On
  // Convex's free plan, database I/O is the binding constraint — fetching this
  // on render made routine editing re-pay a table scan across every live path.
  //
  // Latching on first open (rather than tracking `open`) keeps the result warm
  // so reopening the menu does not refetch. Until availability resolves the
  // options are non-interactive ("Checking…"): a guessed URL is never a link
  // (M05 C5, M21).
  const [hasOpened, setHasOpened] = useState(false)

  // Strip the locale prefix to get the locale-relative path the resolver wants
  // ("/" for home). The default locale carries no prefix.
  let relPath = pathname || "/"
  if (
    currentLocale !== defaultLocale &&
    relPath.startsWith(`/${currentLocale}`)
  ) {
    relPath = relPath.slice(currentLocale.length + 1) || "/"
  }

  // Which page is at this path (in the current locale)? Then its navigation
  // alternates: every enabled locale with a current routable version.
  //
  // B422: after the owner changes the site's languages, an open page still
  // asks with the old languageVersion and the server refuses it. This hook
  // returns that error (`useQuery` throws it and takes the whole page down).
  const page = useQuery_experimental({
    query: api.cms.pages.resolveLocalizedPathQuery,
    args:
      hasOpened && publicPath !== null
        ? { path: relPath, locale: currentLocale, languageVersion }
        : "skip",
  })
  // `undefined`: pending or failed. `null`: confirmed that no page is here.
  const pageId = page.status === "success" ? page.data : undefined
  const alternates = useQuery_experimental({
    query: api.cms.pages.getPublicLocaleAlternates,
    args: pageId ? { pageId, languageVersion } : "skip",
  })
  const homeAlternates = useQuery_experimental({
    query: api.cms.pages.getPublicHomeLocaleAlternates,
    args: pageId === null ? { languageVersion } : "skip",
  })
  // A non-Page route offers only published Homes. A Page offers only its own
  // reachable published versions; unavailable languages stay disabled.
  const available = pageId === null ? homeAlternates : alternates
  const failed = page.status === "error" || available.status === "error"
  // A draft-only preview has no public path: every read above is skipped and
  // stays "pending", so there is nothing to wait for.
  const checking =
    publicPath !== null && !failed && available.status === "pending"

  function hrefFor(locale: string): string | null {
    if (available.status !== "success") return null
    const base =
      available.data.find((entry) => entry.locale === locale)?.url ?? null
    if (base === null) return null
    // Plain links to the resolver's own URL. The default language is the
    // unprefixed address (the proxy keeps it so whatever the browser sends),
    // so nothing is remembered and no cookie is written.
    const target = base
    const qs = publicPath === undefined ? searchParams?.toString() : undefined
    return qs ? `${target}?${qs}` : target
  }

  return {
    choices: enabledLocales.map((locale) => ({
      locale,
      current: locale === currentLocale,
      href: hrefFor(locale),
    })),
    checking,
    onOpenChange: (open: boolean) => {
      if (open && !hasOpened) setHasOpened(true)
    },
  }
}
