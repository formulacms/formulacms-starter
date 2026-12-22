import {
  hasUnsafeUrlCharacters,
  isHttpSchemeWithoutSlashes,
} from "@/convex/lib/linkSchemes"

const RESOLVE_BASE = "https://base.invalid"

/**
 * A site path is safe when it does not start with "//" (another host in a
 * browser, even when that host equals the placeholder base below), a browser
 * resolves it back to this origin, and the resolved path does not start with
 * "//" ("/..//x" resolves to "//x", which a Location header or a later
 * redirect can read as another host).
 */
function isOwnSitePath(href: string): boolean {
  if (href.startsWith("//")) return false
  try {
    const url = new URL(href, RESOLVE_BASE)
    return url.origin === RESOLVE_BASE && !url.pathname.startsWith("//")
  } catch {
    return false
  }
}

/** Public URL allowlist; return the original value, never a repaired URL. */
export function safeHref(href: string): string | null {
  if (hasUnsafeUrlCharacters(href)) return null
  if (href.startsWith("#")) return href.startsWith("##") ? null : href
  if (href.startsWith("/")) return isOwnSitePath(href) ? href : null
  if (!/^(?:https?|mailto|tel):/i.test(href)) return null
  if (isHttpSchemeWithoutSlashes(href)) return null
  try {
    const url = new URL(href)
    if (/^https?:$/.test(url.protocol) && (url.username || url.password)) return null
    return /^(?:https?|mailto|tel):$/.test(url.protocol) ? href : null
  } catch {
    return null
  }
}

/** Apply the public URL allowlist to every menu target, including fragments. */
export function safeMenuHref(target: { type: string; url: string }): string | null {
  return safeHref(target.url)
}
