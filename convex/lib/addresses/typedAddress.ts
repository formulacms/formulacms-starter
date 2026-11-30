import type { Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { configuredSiteAddress } from "../language/lifecycle"
import { mapCanonicalMenuTargets, type NavItem, type Target } from "../menu"
import { matchPublishedPageAddress } from "../pages/addressMatch"
import { isSameSiteMenuAddress } from "../menu/validate"

// Same pathname split as proxy.ts; stored paths have no language prefix.
export function splitLocale(pathname: string, enabledLocales: readonly string[], defaultLocale: string) {
  const segments = pathname.split("/").filter((segment) => segment.length > 0)
  if (segments.length > 0 && enabledLocales.includes(segments[0]!)) {
    const rest = segments.slice(1).join("/")
    return { locale: segments[0]!, path: rest ? `/${rest}` : "/" }
  }
  return { locale: defaultLocale, path: pathname || "/" }
}

type AddressConfig = {
  defaultLocale: string
  enabledLocales: readonly string[]
  siteUrl?: string
}

function sameSiteAddress(value: string, cfg: AddressConfig) {
  if (/[?#]/.test(value)) return null
  const siteAddress = configuredSiteAddress(cfg.siteUrl)
  if (!siteAddress) return null
  try {
    if (!isSameSiteMenuAddress(value, siteAddress)) return null
    const url = new URL(value)
    return splitLocale(url.pathname, cfg.enabledLocales, cfg.defaultLocale)
  } catch {
    return null
  }
}

function sameTarget(before: Target | undefined, after: Target) {
  return before?.type === "external" && after.type === "external" &&
    before.url === after.url && before.openInNewTab === after.openInNewTab &&
    JSON.stringify(before.localizedUrls ?? {}) === JSON.stringify(after.localizedUrls ?? {})
}

/** Only changed default-language targets participate; no backfill on ordinary saves. */
export async function convertTypedMenuAddresses(
  ctx: QueryCtx,
  previous: readonly NavItem[],
  next: NavItem[],
  locale: string,
  cfg: Pick<AddressConfig, "defaultLocale">
): Promise<NavItem[]> {
  if (locale !== cfg.defaultLocale) return next
  const old = new Map<string, Target>()
  mapCanonicalMenuTargets(previous, (target, _path, nodeId) => { old.set(nodeId, target); return target })
  const changed = new Map<string, string>()
  mapCanonicalMenuTargets(next, (target, path, nodeId) => {
    if (target.type !== "external" || target.localizedUrls !== undefined || sameTarget(old.get(nodeId), target)) return target
    changed.set(path, target.url)
    return target
  })
  // B21: ordinary saves (including internal targets) do no conversion reads.
  if (changed.size === 0) return next
  const settings = await ctx.db.query("siteSettings").first()
  const addressConfig = {
    ...cfg,
    enabledLocales: settings?.enabledLocales ?? [cfg.defaultLocale],
    siteUrl: settings?.siteUrl,
  }
  const matches = new Map<string, Id<"pages">>()
  for (const [position, url] of changed) {
    const address = sameSiteAddress(url, addressConfig)
    if (address?.locale !== cfg.defaultLocale) continue
    const path = address.path
    const pageId = await matchPublishedPageAddress(ctx, { locale, path })
    if (pageId) matches.set(position, pageId)
  }
  return mapCanonicalMenuTargets(next, (target, path) => {
    const pageId = matches.get(path)
    return pageId ? { type: "internal", pageId } : target
  })
}

/** B77: only site paths reach this seam; absolute URLs are never converted. */
export async function matchTypedRedirectAddress(
  ctx: QueryCtx,
  value: string,
  locale: string
): Promise<Id<"pages"> | null> {
  if (/[?#\\]/.test(value) || !value.startsWith("/") || value.startsWith("//")) return null
  return matchPublishedPageAddress(ctx, { locale, path: value })
}
