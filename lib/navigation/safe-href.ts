import { hasUnsafeUrlCharacters } from "@/convex/lib/linkSchemes"

/** Public URL allowlist; return the original value, never a repaired URL. */
export function safeHref(href: string): string | null {
  if (hasUnsafeUrlCharacters(href)) return null
  if (href.startsWith("#")) return href.startsWith("##") ? null : href
  if (href.startsWith("/")) return href.startsWith("//") ? null : href
  if (!/^(?:https?|mailto|tel):/i.test(href)) return null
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
