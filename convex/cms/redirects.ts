import { requireOwnerAndOptionalModule } from "../lib/modules/state"
import { ConvexError, v } from "convex/values"
import { paginationOptsValidator } from "convex/server"
import type { Doc, Id } from "../_generated/dataModel"
import type { QueryCtx } from "../_generated/server"
import { mutation, query } from "../_generated/server"
import { requireOperationAccess } from "../lib/access/policy"
import { buildLocaleRelativePath } from "../lib/contentTypes/routing"
import { resolveModuleGuardState } from "../lib/modules/state"
import {
  readCurrentSnapshotProjection,
  readHeldHistoricalRows,
  readPublicationAuthority,
} from "../lib/publishing/snapshots"
import { assertPublicLanguageVersion } from "../lib/language/state"
import { recordPublicChange } from "../lib/language/freshness"
import { matchPublishedPageAddress } from "../lib/pages/addressMatch"
import { matchTypedRedirectAddress, splitLocale } from "../lib/addresses/typedAddress"
import { hasUnsafeUrlCharacters } from "../lib/linkSchemes"
import { assertNoPagePurge } from "../lib/publishing/pagePurge"
import { hasOtherLocalePrefix, normalizeRedirectSource } from "../lib/redirects/source"

// Inline locale config: Convex modules can't share helpers freely, and pages.ts
// keeps its `getLocaleConfig` private. Reads the same settings row.
async function getLocaleConfig(ctx: QueryCtx) {
  const settings = await ctx.db.query("siteSettings").first()
  return {
    defaultLocale: settings?.defaultLocale ?? "en",
    enabledLocales:
      settings?.enabledLocales && settings.enabledLocales.length > 0
        ? settings.enabledLocales
        : ["en"],
    homePageId: settings?.homePageId ?? null,
  }
}

// Home is always published, including the default language's prefixed alias.
// Normalize legacy trailing slashes too; admission already strips them.
function isHomeAddress(path: string, enabledLocales: readonly string[]): boolean {
  const normalized = path.replace(/\/$/, "").toLowerCase() || "/"
  return normalized === "/" || enabledLocales.some((code) => normalized === `/${code.toLowerCase()}`)
}

// Delegates the `pageType`-aware body build to the shared routing seam
// (`convex/lib/contentTypes/routing.ts`) so this helper stays in sync with the
// other five URL-builder mirrors (`localizedUrlsForPage` /
// `getLocalizedPathsByIds` / `getLocalizedBreadcrumb` / `publicPathForPage` /
// `canonicalPathForPage`). Picks the URL for one locale, falling back to the
// default locale if the page isn't translated into the target.
async function urlForPageInLocale(
  ctx: QueryCtx,
  pageId: Id<"pages">,
  locale: string,
  cfg: { defaultLocale: string; homePageId: Id<"pages"> | null }
): Promise<string | null> {
  const authority = await readPublicationAuthority(ctx)
  if (authority === "invalid") return null
  if (authority === "snapshot_active") {
    const projection = await readCurrentSnapshotProjection(ctx, pageId, locale)
    if (!projection?.path) return null
    const prefix = locale === cfg.defaultLocale ? "" : `/${locale}`
    if (pageId === cfg.homePageId) return prefix || "/"
    return `${prefix}${projection.path}`
  }
  const page = await ctx.db.get("pages", pageId)
  if (!page || page.deletedAt !== undefined) return null
  const targetLocale = page.content?.[locale] ? locale : cfg.defaultLocale
  if (!page.content?.[targetLocale]) return null
  const localePrefix =
    targetLocale === cfg.defaultLocale ? "" : `/${targetLocale}`
  if (page._id === cfg.homePageId) return localePrefix || "/"
  const slug =
    (targetLocale !== cfg.defaultLocale &&
      page.localizedSlugs?.[targetLocale]) ||
    page.slug
  const ancestry =
    (targetLocale !== cfg.defaultLocale &&
      page.localizedAncestryPaths?.[targetLocale]) ||
    page.ancestryPath ||
    ""
  const body = buildLocaleRelativePath({
    pageType: page.pageType,
    locale: targetLocale,
    slug,
    ancestry,
  })
  // Non-routable content types have no public URL — a redirect that targets
  // one drops to null (caller skips the row).
  if (body === null) return null
  return `${localePrefix}${body}`
}

export type RedirectRuleOrigin = "manual" | "unresolved"

// The one interpretation point for stored rule provenance (M01a). It reads only
// the explicit `origin` field, so a row's paths, locale, or destination can
// never decide its origin. Rows written before provenance existed stay
// "unresolved"; they are preserved as-is, not reclassified. Matching in
// `resolve`/`listActiveKeys` does not read provenance.
export function redirectRuleOrigin(
  row: Pick<Doc<"redirects">, "origin">
): RedirectRuleOrigin {
  return row.origin === "manual" ? "manual" : "unresolved"
}

// Module guard (M01b). Every entry below checks Redirects state: public entries
// withhold their whole effect while disabled, private entries reject after the
// owner check. Invalid module state propagates as `CMS_MODULE_STATE_INVALID`.
// Neither reads row provenance or path shape.
async function redirectsEnabled(ctx: QueryCtx): Promise<boolean> {
  return (await resolveModuleGuardState(ctx, "redirects")).effective
}


// Admission, resolution and loop walks all require a single-slash site path.
// Check raw input: parsing or trimming must not repair an unsafe address.
function isExternal(url: string): boolean {
  return (
    !url.startsWith("/") ||
    url.startsWith("//") ||
    hasUnsafeUrlCharacters(url) ||
    /[\s\p{Cc}<>"]/u.test(url)
  )
}

// Locale-scoped match first (`locale` exact), then locale-agnostic fallback
// (`locale === undefined` rows). Returns null if neither matched.
async function findMatch(
  ctx: QueryCtx,
  path: string,
  locale: string | undefined
): Promise<Doc<"redirects"> | null> {
  if (locale) {
    const scoped = await ctx.db
      .query("redirects")
      .withIndex("by_locale_fromPath", (q) =>
        q.eq("locale", locale).eq("fromPath", path)
      )
      .first()
    if (scoped) return scoped
  }
  return ctx.db
    .query("redirects")
    .withIndex("by_locale_fromPath", (q) =>
      q.eq("locale", undefined).eq("fromPath", path)
    )
    .first()
}

// Resolves a redirect to a final destination URL, including locale prefix for
// internal paths. Called by `proxy.ts` on every public request — keep it cheap.
export const resolve = query({
  args: {
    path: v.string(),
    locale: v.optional(v.string()),
    languageVersion: v.number(),
  },
  returns: v.union(
    v.object({
      destination: v.string(),
      statusCode: v.union(v.literal(301), v.literal(302)),
    }),
    v.null()
  ),
  handler: async (ctx, { path, locale, languageVersion }) => {
    await assertPublicLanguageVersion(ctx, languageVersion)
    if (!(await redirectsEnabled(ctx))) return null
    const authority = await readPublicationAuthority(ctx)
    if (authority === "invalid") return null
    const cfg = await getLocaleConfig(ctx)
    if (isHomeAddress(path, cfg.enabledLocales)) return null
    if (
      authority === "snapshot_active" &&
      (!locale || !cfg.enabledLocales.includes(locale))
    )
      return null
    const row =
      authority === "snapshot_active"
        ? await ctx.db
            .query("redirects")
            .withIndex("by_locale_fromPath", (q) =>
              q.eq("locale", locale).eq("fromPath", path)
            )
            .first()
        : await findMatch(ctx, path, locale)
    if (!row || (row.toPath && isExternal(row.toPath))) return null
    const targetLocale = locale ?? cfg.defaultLocale

    let destination: string | null = null
    if (row.toPageId) {
      destination = await urlForPageInLocale(
        ctx,
        row.toPageId,
        targetLocale,
        cfg
      )
    }
    if (!destination && row.toPath) {
      // Stored as locale-stripped path; re-add its language prefix.
      const localePrefix =
        targetLocale === cfg.defaultLocale ? "" : `/${targetLocale}`
      const body = row.toPath === "/" ? "" : row.toPath
      destination = `${localePrefix}${body}` || "/"
    }
    if (!destination || isExternal(destination)) return null

    return { destination, statusCode: row.statusCode }
  },
})

// Public key index for the middleware redirect gate. Returns only the match
// keys (`fromPath` + optional `locale`) for every redirect, so `proxy.ts` can
// TTL-cache the set and skip the heavier `resolve` round-trip on the (common)
// no-redirect path.
//
// Tradeoff (accepted): `fromPath` existence is enumerable by design. Redirect
// sources are retired public URLs, so leaking their existence is low-risk; the
// destinations (toPath/toPageId) and statusCode are deliberately NOT exposed
// here. A future "secret redirects" requirement would gate this query behind
// auth or drop it in favor of a hashed/bloom probe.
//
// The gate MUST see every key or it would fail CLOSED (skip `resolve`) and break
// a redirect beyond the cap. Redirects are an operator-curated, low-cardinality
// table, so `REDIRECT_KEY_CAP` is set generously high; if a deployment somehow
// exceeds it the cache layer detects the full page and fails OPEN instead (see
// `REDIRECT_KEY_CAP` in `lib/i18n/redirect-keys.ts`, which must match).
const REDIRECT_KEY_CAP = 5000

export const listActiveKeys = query({
  args: { languageVersion: v.number() },
  returns: v.array(
    v.object({
      fromPath: v.string(),
      locale: v.optional(v.string()),
    })
  ),
  handler: async (ctx, { languageVersion }) => {
    await assertPublicLanguageVersion(ctx, languageVersion)
    if (!(await redirectsEnabled(ctx))) return []
    const authority = await readPublicationAuthority(ctx)
    if (authority === "invalid") return []
    const rows = await ctx.db.query("redirects").take(REDIRECT_KEY_CAP)
    return rows
      .filter((row) => authority !== "snapshot_active" || Boolean(row.locale))
      .map((r) => ({ fromPath: r.fromPath, locale: r.locale }))
  },
})

const redirectRowValidator = v.object({
  _id: v.id("redirects"),
  fromPath: v.string(),
  toPath: v.optional(v.string()),
  toPageId: v.optional(v.id("pages")),
  locale: v.optional(v.string()),
  statusCode: v.union(v.literal(301), v.literal(302)),
  createdAt: v.number(),
  toLabel: v.string(),
  toPageTitle: v.union(v.string(), v.null()),
})

const paginatedRedirectsValidator = v.object({
  page: v.array(redirectRowValidator),
  isDone: v.boolean(),
  continueCursor: v.string(),
  splitCursor: v.optional(v.union(v.string(), v.null())),
  pageStatus: v.optional(
    v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())
  ),
})

/**
 * Cursor-paginated admin redirects list for
 * `usePaginatedQuery`, sorted by source path via `by_fromPath`.
 */
export const listPaginated = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginatedRedirectsValidator,
  handler: async (ctx, args) => {
    await requireOperationAccess(ctx)
    await requireOwnerAndOptionalModule(ctx, "redirects")
    const result = await ctx.db
      .query("redirects")
      .withIndex("by_fromPath")
      .paginate(args.paginationOpts)

    const cfg = await getLocaleConfig(ctx)
    const enriched = await Promise.all(
      result.page.map((r) => enrichRedirectRow(ctx, r, cfg))
    )
    return { ...result, page: enriched }
  },
})

async function enrichRedirectRow(
  ctx: QueryCtx,
  r: Doc<"redirects">,
  cfg: Awaited<ReturnType<typeof getLocaleConfig>>
) {
  let toLabel: string
  let toPageTitle: string | null = null
  if (r.toPageId) {
    const page = await ctx.db.get("pages", r.toPageId)
    if (page && page.deletedAt === undefined) {
      const previewLocale = r.locale ?? cfg.defaultLocale
      toLabel =
        (await urlForPageInLocale(ctx, page._id, previewLocale, cfg)) ??
        "(page missing)"
      toPageTitle =
        page.content?.[previewLocale]?.title ??
        page.content?.[cfg.defaultLocale]?.title ??
        null
    } else {
      toLabel = "(page deleted)"
    }
  } else {
    toLabel = r.toPath ?? "(missing)"
  }
  return {
    _id: r._id,
    fromPath: r.fromPath,
    toPath: r.toPath,
    toPageId: r.toPageId,
    locale: r.locale,
    statusCode: r.statusCode,
    createdAt: r.createdAt,
    toLabel,
    toPageTitle,
  }
}

function validateFromPath(p: string): string {
  // Prototype v3 admits only a site pathname, never a query or fragment.
  if (isExternal(p) || !/^\/(?![\/\\])[A-Za-z0-9\-._~!$&()*+,;=:@%\/]*$/.test(p)) {
    throw new ConvexError({ code: "REDIRECT_SOURCE_INVALID" })
  }
  if (p.length > 1 && p.endsWith("/")) {
    return p.slice(0, -1)
  }
  return p
}

function validateToPath(p: string): string {
  if (isExternal(p)) {
    throw new ConvexError({ code: "REDIRECT_DESTINATION_EXTERNAL" })
  }
  if (p.length > 1 && p.endsWith("/")) {
    return p.slice(0, -1)
  }
  return p
}

/*
 * Prevents loops made of stored redirect rows at save time. Later page address,
 * language or domain-alias changes, and redirects outside this table, are not covered.
 * The 32-hop bound applies to the walk from the new rule; it does not cap chains built by adding rules in front.
 * Under snapshot authority the walk also follows rules saved without a language (API only), which the resolver ignores there; this can refuse a safe redirect but never saves a loop.
 */
type Rule = Pick<Doc<"redirects">, "fromPath" | "toPath" | "toPageId" | "locale">

/** Read-only save guard; reuse the resolver's matching and legacy page URL seams. */
async function assertRedirectDoesNotLoop(
  ctx: QueryCtx,
  proposed: Rule,
  cfg: Awaited<ReturnType<typeof getLocaleConfig>>
): Promise<void> {
  const startLocales = proposed.locale ? [proposed.locale] : cfg.enabledLocales
  const authority = await readPublicationAuthority(ctx)
  for (const startLocale of startLocales) {
    // A language-specific source shadows a new language-agnostic source.
    if (
      !proposed.locale &&
      (await findMatch(ctx, proposed.fromPath, startLocale))?.locale === startLocale
    ) {
      continue
    }

    const visited = new Set<string>()
    let state = { locale: startLocale, path: proposed.fromPath }
    let hops = 0
    while (true) {
      const key = `${state.locale}\u0000${state.path}`
      if (visited.has(key)) {
        throw new ConvexError({
          code: "REDIRECT_LOOP",
          message:
            "This redirect would send visitors in a loop. Choose another destination.",
        })
      }
      visited.add(key)
      let row: Rule | null
      if (
        proposed.fromPath === state.path &&
        (!proposed.locale || proposed.locale === state.locale)
      ) {
        // An unscoped proposal must also respect language-specific matches mid-walk.
        const stored = proposed.locale
          ? null
          : await findMatch(ctx, state.path, state.locale)
        row = stored?.locale === state.locale ? stored : proposed
      } else {
        row = await findMatch(ctx, state.path, state.locale)
      }
      if (!row) break
      if (++hops > 32) {
        throw new ConvexError({
          code: "REDIRECT_CHAIN_TOO_LONG",
          message:
            "This redirect would start a chain of more than 32 redirects. Choose the final address as the destination.",
        })
      }

      let destination: string | null = null
      if (row.toPageId) {
        // The proxy serves a published page before consulting manual redirects.
        if (authority === "snapshot_active") break
        destination = await urlForPageInLocale(
          ctx, row.toPageId, state.locale, cfg
        )
      }
      if (row.toPath && isExternal(row.toPath)) break
      if (!destination && row.toPath) {
        const prefix =
          state.locale === cfg.defaultLocale ? "" : `/${state.locale}`
        const body = row.toPath === "/" ? "" : row.toPath
        destination = `${prefix}${body}` || "/"
      }
      if (!destination || isExternal(destination)) break

      let pathname: string
      try {
        pathname = new URL(destination, "https://redirect.invalid").pathname
      } catch {
        break
      }
      // Next.js normalizes repeated slashes before the proxy runs.
      pathname = pathname.replace(/\/{2,}/g, "/")
      if (pathname.length > 1 && pathname.endsWith("/")) {
        pathname = pathname.slice(0, -1)
      }
      state = splitLocale(pathname, cfg.enabledLocales, cfg.defaultLocale)
    }
  }
}

export const create = mutation({
  args: {
    fromPath: v.string(),
    toPath: v.optional(v.string()),
    toPageId: v.optional(v.id("pages")),
    locale: v.string(),
    statusCode: v.union(v.literal(301), v.literal(302)),
  },
  returns: v.id("redirects"),
  handler: async (ctx, args) => {
    await requireOperationAccess(ctx)
    await requireOwnerAndOptionalModule(ctx, "redirects")
    if (!args.locale.trim()) {
      throw new ConvexError({ code: "REDIRECT_LOCALE_REQUIRED" })
    }
    const cfg = await getLocaleConfig(ctx)
    if (!cfg.enabledLocales.includes(args.locale)) {
      throw new ConvexError({ code: "REDIRECT_LOCALE_DISABLED" })
    }
    if (hasOtherLocalePrefix(args.fromPath, args.locale, cfg.enabledLocales)) {
      throw new ConvexError({ code: "REDIRECT_SOURCE_INVALID" })
    }
    const fromPath = validateFromPath(normalizeRedirectSource(args.fromPath, args.locale))
    if (isHomeAddress(fromPath, cfg.enabledLocales)) {
      throw new ConvexError({ code: "REDIRECT_SOURCE_PUBLISHED" })
    }
    const authority = await readPublicationAuthority(ctx)
    if (authority === "snapshot_active") {
      if (await matchPublishedPageAddress(ctx, { locale: args.locale, path: fromPath })) {
        throw new ConvexError({ code: "REDIRECT_SOURCE_PUBLISHED" })
      }
      const held = await readHeldHistoricalRows(ctx, args.locale, fromPath)
      if (held === null || held.length > 0) {
        throw new ConvexError({ code: "REDIRECT_SOURCE_RESERVED" })
      }
    }
    if (!args.toPath && !args.toPageId) {
      throw new ConvexError({ code: "REDIRECT_DESTINATION_REQUIRED", message: "Destination required: pick a page or enter a URL" })
    }
    if (args.toPath && args.toPageId) {
      throw new ConvexError({ code: "REDIRECT_DESTINATION_AMBIGUOUS", message: "Specify either a page or a URL, not both" })
    }
    if (args.toPageId) {
      await assertNoPagePurge(ctx, args.toPageId)
      if (
        authority !== "snapshot_active" ||
        !(await readCurrentSnapshotProjection(ctx, args.toPageId, args.locale))?.path
      ) {
        throw new ConvexError({ code: "REDIRECT_TARGET_UNAVAILABLE" })
      }
    }
    let toPath = args.toPath ? validateToPath(args.toPath) : undefined
    let toPageId = args.toPageId
    if (toPath) {
      const matched = await matchTypedRedirectAddress(ctx, toPath, args.locale)
      if (!matched) {
        throw new ConvexError({ code: "REDIRECT_TARGET_UNAVAILABLE" })
      }
      toPageId = matched
      toPath = undefined
    }

    if (toPath && fromPath === toPath) {
      throw new ConvexError({ code: "REDIRECT_SAME_PATH", message: "Source and destination must differ" })
    }

    // Reject duplicates on (fromPath, locale): the resolver returns the first
    // match per scope, so a duplicate would silently shadow.
    const existing = await findMatch(ctx, fromPath, args.locale)
    if (existing) {
      throw new ConvexError({
        code: "REDIRECT_EXISTS",
        message: args.locale
          ? `A redirect from ${fromPath} for locale ${args.locale} already exists`
          : `A redirect from ${fromPath} already exists`,
      })
    }

    await assertRedirectDoesNotLoop(
      ctx,
      { fromPath, toPath, toPageId, locale: args.locale },
      cfg
    )

    const now = Date.now()
    const id = await ctx.db.insert("redirects", {
      fromPath,
      toPath,
      toPageId,
      locale: args.locale,
      statusCode: args.statusCode,
      createdAt: now,
      updatedAt: now,
      // Server-stamped: callers cannot choose provenance.
      origin: "manual",
    })
    // M05 domain A: scoped rules advance their locale, unscoped ones the site.
    // F09 never recorded redirect writes, so its part stays off.
    await recordPublicChange(ctx, {
      source: false,
      scopes: [{ locale: args.locale, domains: ["route_claims"] }],
    })
    return id
  },
})

export const remove = mutation({
  args: { id: v.id("redirects") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireOperationAccess(ctx)
    await requireOwnerAndOptionalModule(ctx, "redirects")
    const rule = await ctx.db.get("redirects", id)
    await ctx.db.delete("redirects", id)
    await recordPublicChange(ctx, {
      source: false,
      scopes: [{ locale: rule?.locale, domains: ["route_claims"] }],
    })
    return null
  },
})
