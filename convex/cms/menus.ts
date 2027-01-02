import { ConvexError, v } from "convex/values"
import { nextUpdatedAt } from "../lib/versions"
import { mutation, query } from "../_generated/server"
import type { MutationCtx, QueryCtx } from "../_generated/server"
import type { Id } from "../_generated/dataModel"
import { internal } from "../_generated/api"
import { resolveOwnerPrincipal } from "../lib/access/owner"
import { requireOperationAccess } from "../lib/access/policy"
import {
  DEFAULT_MENU_SLUGS,
  mapPanelSections,
  mapCanonicalMenuTargets,
  switchedOn,
  walkCanonicalMenuTargets,
  panelBlocks,
  panelSections,
  type LocalePanelSection,
  type ResolvedPanelSection,
  canonicalResolvedNavItemValidator,
  navItemValidator,
  type CanonicalResolvedNavItem,
  type LocaleNavItem,
  type NavItem,
  type Target,
} from "../lib/menu"
import {
  countMenuNodesMissingText,
  localizeCanonicalNav,
  normalizeOptionalMenuText,
} from "../lib/menu/canonical"
import {
  clearMenuReferences,
  refreshMenuReferences,
} from "../lib/menu/references"
import {
  retainMenuAddressTranslations,
  validateCanonicalWrite,
} from "../lib/menu/canonicalWrite"
import { isUploadedIconValue } from "../lib/blocks/primitives"
import { iconMediaByStorageId, publicMediaUrl } from "../lib/mediaReferences"
import { assertNewMenuImagesAvailable, assertNewMenuTargetsAvailable } from "../lib/menu/targetCheck"
import { validateCanonicalMenu } from "../lib/menu/validate"
import { editorMenuBlocks, readPublicMenuBlocks, saveMenuBlocks } from "../lib/menu/blocks"
import { getMenuBySlug } from "../lib/menu/key"
import { buildLocaleRelativePath } from "../lib/contentTypes/routing"
import {
  readCurrentSnapshotProjection,
  readPublicationAuthority,
} from "../lib/publishing/snapshots"
import {
  assertPublicLanguageVersion,
  publicLocaleEligibility,
  readPublicLocales,
  recordTargetMenuTextChange,
  resolveDraftLocaleEligibility,
} from "../lib/language/state"
import { recordPublicChange } from "../lib/language/freshness"
import { assertNavNotLinkingPurgingPage } from "../lib/publishing/pagePurge"
import { removePageLinks } from "../lib/menu/targetRemoval"
import { convertTypedMenuAddresses } from "../lib/addresses/typedAddress"
import { configuredSiteAddress } from "../lib/language/lifecycle"

/** Trim accepted addresses; drop blank and stale default-language overrides. */
function normalizeMenuTargetUrls(
  nav: readonly NavItem[],
  defaultLocale?: string
): NavItem[] {
  return mapCanonicalMenuTargets(nav, (target) => {
    if (target.type !== "external") return target
    const { localizedUrls, ...shared } = target
    shared.url = shared.url.trim()
    const entries = Object.entries(localizedUrls ?? {})
      .map(([locale, value]) => [locale, value.trim()] as const)
      .filter(([locale, value]) => locale !== defaultLocale && value.length > 0)
    return entries.length
      ? { ...shared, localizedUrls: Object.fromEntries(entries) }
      : shared
  })
}

async function scheduleMenuRevalidation(ctx: MutationCtx): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.cms.revalidate.revalidateMenus, {})
}

function iconsByNode(nav: readonly NavItem[]) {
  return new Map(nav.flatMap((item) => [item, ...panelSections(item.panel)
    .flatMap(({ section }) => section.kind === "linkGroup" ? section.links : [])]
    .map((node) => [node.id, node.icon] as const)))
}

async function assertNewMenuIconsAvailable(ctx: MutationCtx, previous: readonly NavItem[], next: readonly NavItem[]) {
  const old = iconsByNode(previous)
  const checked = new Set<Id<"_storage">>()
  for (const [id, value] of iconsByNode(next)) {
    if (!isUploadedIconValue(value)) continue
    const before = old.get(id)
    if (isUploadedIconValue(before) && before.storageId === value.storageId) continue
    if (checked.has(value.storageId)) continue
    const media = await iconMediaByStorageId(ctx, value.storageId, false)
    if (!media || !await ctx.storage.getUrl(value.storageId))
      throw new ConvexError("MENU_ICON_UNAVAILABLE")
    checked.add(value.storageId)
  }
}

async function insertCanonicalMenu(
  ctx: MutationCtx,
  slug: string,
  nav: NavItem[],
  updatedBy: string
): Promise<Id<"menus">> {
  return await ctx.db.insert("menus", {
    slug,
    nav,
    updatedAt: Date.now(),
    // F01 invariant 8: authenticated token provenance, never an access key.
    updatedBy,
  })
}

/** The menu editor uses the same configured origin as address conversion. */
export const getConfiguredSiteUrl = query({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await requireOperationAccess(ctx)
    const settings = await ctx.db.query("siteSettings").first()
    return configuredSiteAddress(settings?.siteUrl) ?? ""
  },
})

export const getCanonical = query({
  args: { slug: v.string() },
  returns: v.union(
    v.object({
      slug: v.string(),
      nav: v.array(navItemValidator),
      updatedAt: v.number(),
    }),
    v.null()
  ),
  handler: async (ctx, { slug }) => {
    await requireOperationAccess(ctx)
    const menu = await getMenuBySlug(ctx, slug)
    if (!menu || menu.deletedAt !== undefined) return null
    return { slug: menu.slug, nav: editorMenuBlocks(menu.nav), updatedAt: menu.updatedAt }
  },
})

export const saveCanonical = mutation({
  args: {
    slug: v.string(),
    locale: v.string(),
    nav: v.array(navItemValidator),
    expectedUpdatedAt: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.object({ id: v.id("menus"), updatedAt: v.number() }),
  handler: async (
    ctx,
    { slug, locale, nav: submittedNav, expectedUpdatedAt }
  ) => {
    const auth = await requireOperationAccess(ctx)
    // M05 C6: only an enabled language, or the F09 target while its
    // transition can still be prepared, may carry menu text.
    await resolveDraftLocaleEligibility(ctx, locale)
    const [settings, menu] = await Promise.all([
      ctx.db.query("siteSettings").first(),
      getMenuBySlug(ctx, slug),
    ])
    const defaultLocale = settings?.defaultLocale ?? "en"
    const siteUrl = configuredSiteAddress(settings?.siteUrl)
    if (menu?.deletedAt !== undefined) {
      throw new ConvexError(`Menu "${slug}" was deleted; restore it first`)
    }
    if (
      !menu &&
      !DEFAULT_MENU_SLUGS.some((defaultSlug) => defaultSlug === slug)
    ) {
      throw new ConvexError(`Menu "${slug}" must have exactly one live row`)
    }
    if (
      expectedUpdatedAt !== undefined &&
      expectedUpdatedAt !== (menu?.updatedAt ?? null)
    ) {
      throw new ConvexError({ code: "MENU_CHANGED" })
    }
    let nav = normalizeOptionalMenuText(submittedNav)
    validateCanonicalMenu(normalizeMenuTargetUrls(nav), siteUrl)
    validateCanonicalWrite(menu?.nav ?? [], nav, locale, defaultLocale)
    if (locale === defaultLocale) {
      nav = normalizeMenuTargetUrls(
        retainMenuAddressTranslations(menu?.nav ?? [], nav),
        defaultLocale
      )
    }
    nav = await convertTypedMenuAddresses(ctx, menu?.nav ?? [], nav, locale, {
      defaultLocale,
    })
    nav = normalizeMenuTargetUrls(nav)
    nav = await saveMenuBlocks(
      ctx,
      { slug, nav: menu?.nav ?? [], id: menu?._id, updatedAt: menu?.updatedAt },
      nav,
      locale
    )
    validateCanonicalMenu(nav, siteUrl)
    // A Page being permanently deleted must not gain a new menu link.
    await assertNavNotLinkingPurgingPage(ctx, nav)
    await assertNewMenuTargetsAvailable(ctx, menu?.nav ?? [], nav)
    await assertNewMenuImagesAvailable(ctx, menu?.nav ?? [], nav)
    await assertNewMenuIconsAvailable(ctx, menu?.nav ?? [], nav)
    let id: Id<"menus">
    if (menu) {
      id = menu._id
      await ctx.db.patch("menus", id, {
        nav,
        updatedAt: nextUpdatedAt(menu.updatedAt, Date.now()),
        // F01 invariant 8: authenticated token provenance, never an access key.
        updatedBy: auth.tokenIdentifier,
        schemaVersion: undefined,
      })
    } else {
      id = await insertCanonicalMenu(ctx, slug, nav, auth.tokenIdentifier)
    }
    const saved = await ctx.db.get("menus", id)
    if (!saved) throw new ConvexError("Menu not found after save")
    await refreshMenuReferences(ctx, saved)
    // F09 invariants 6/7: target-locale-only text is prepared; every other
    // live Menu save advances the source public set.
    if (!(await recordTargetMenuTextChange(ctx, locale))) {
      // M05 domain B: a non-default save changes only that locale's text
      // (`validateCanonicalWrite`); a default save may change structure.
      await recordPublicChange(ctx, {
        scopes: [
          locale === defaultLocale
            ? { domains: ["publication_set"] }
            : { locale, domains: ["publication_set"] },
        ],
      })
    }
    await scheduleMenuRevalidation(ctx)
    return { id, updatedAt: saved.updatedAt }
  },
})

export const createCanonical = mutation({
  args: { slug: v.string() },
  returns: v.id("menus"),
  handler: async (ctx, { slug }) => {
    const auth = await requireOperationAccess(ctx)
    const existing = await getMenuBySlug(ctx, slug)
    if (existing && existing.deletedAt === undefined) {
      throw new ConvexError(`Menu "${slug}" already exists`)
    }
    if (existing) {
      throw new ConvexError(`Menu "${slug}" was deleted; restore it first`)
    }
    const id = await insertCanonicalMenu(ctx, slug, [], auth.tokenIdentifier)
    await recordPublicChange(ctx, {
      scopes: [{ domains: ["publication_set"] }],
    })
    await scheduleMenuRevalidation(ctx)
    return id
  },
})

export const listSlugs = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    await requireOperationAccess(ctx)
    const slugs: string[] = []
    for await (const menu of ctx.db.query("menus").withIndex("by_slug")) {
      if (menu.deletedAt === undefined) slugs.push(menu.slug)
    }
    return slugs
  },
})

/** Same bound the language transition reads menus with. */
const MENU_TEXT_STATUS_LIMIT = 64

/**
 * How many menu items have no text yet in each given language, over the live
 * menus. The Languages screen shows it as a quiet status line; it never
 * blocks anything (switching the default language does not refuse on menus).
 */
export const countMenuTextMissing = query({
  args: { locales: v.array(v.string()) },
  returns: v.record(v.string(), v.number()),
  handler: async (ctx, args) => {
    await requireOperationAccess(ctx)
    const [menus, settings] = await Promise.all([
      ctx.db.query("menus").withIndex("by_slug").take(MENU_TEXT_STATUS_LIMIT),
      ctx.db.query("siteSettings").first(),
    ])
    const counts: Record<string, number> = {}
    for (const locale of new Set(args.locales)) {
      counts[locale] = 0
      for (const menu of menus) {
        if (menu.deletedAt !== undefined) continue
        counts[locale] += countMenuNodesMissingText(menu.nav, locale, settings?.defaultLocale)
      }
    }
    return counts
  },
})

export const softDelete = mutation({
  args: { id: v.id("menus") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireOperationAccess(ctx)
    const menu = await ctx.db.get("menus", id)
    if (!menu) throw new ConvexError("Menu not found")
    await ctx.db.patch("menus", id, { deletedAt: Date.now() })
    await clearMenuReferences(ctx, id)
    await recordPublicChange(ctx, {
      scopes: [{ domains: ["publication_set"] }],
    })
    await scheduleMenuRevalidation(ctx)
    return null
  },
})

export const restore = mutation({
  args: { id: v.id("menus") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireOperationAccess(ctx)
    const menu = await ctx.db.get("menus", id)
    if (!menu) throw new ConvexError("Menu not found")
    // Purging targets must refuse before the save strips unavailable page links.
    await assertNavNotLinkingPurgingPage(ctx, menu.nav)
    const deadIds = new Set<Id<"pages">>()
    const linkedIds = new Set(
      walkCanonicalMenuTargets(menu.nav).map(({ targetId }) => targetId)
    )
    for (const pageId of linkedIds) {
      const [page, state] = await Promise.all([
        ctx.db.get("pages", pageId),
        ctx.db.query("pagePublicationPageStates")
          .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
          .first(),
      ])
      if (!page || page.deletedAt !== undefined || state?.lifecycleState === "trashed") {
        deadIds.add(pageId)
      }
    }
    // Supported limit: Trash then restore while this menu is deleted can bring its link back (rare).
    // Archived pages retain their links.
    const nav = normalizeMenuTargetUrls(
      normalizeOptionalMenuText(removePageLinks(menu.nav, deadIds).nav)
    )
    const settings = await ctx.db.query("siteSettings").first()
    validateCanonicalMenu(nav, configuredSiteAddress(settings?.siteUrl))
    const existing = await getMenuBySlug(ctx, menu.slug)
    if (existing && existing._id !== id && existing.deletedAt === undefined) {
      throw new ConvexError(
        `Cannot restore menu because another live row exists for "${menu.slug}"`
      )
    }
    await ctx.db.patch("menus", id, {
      deletedAt: undefined,
      nav,
      updatedAt: nextUpdatedAt(menu.updatedAt, Date.now()),
    })
    const restored = await ctx.db.get("menus", id)
    if (!restored) throw new ConvexError("Menu not found after restore")
    await refreshMenuReferences(ctx, restored)
    await recordPublicChange(ctx, {
      scopes: [{ domains: ["publication_set"] }],
    })
    await scheduleMenuRevalidation(ctx)
    return null
  },
})

export const remove = mutation({
  args: { id: v.id("menus") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireOperationAccess(ctx)
    const menu = await ctx.db.get("menus", id)
    if (!menu) throw new ConvexError("Menu not found")
    await clearMenuReferences(ctx, id)
    await ctx.db.delete("menus", id)
    await recordPublicChange(ctx, {
      scopes: [{ domains: ["publication_set"] }],
    })
    await scheduleMenuRevalidation(ctx)
    return null
  },
})

/** The address that visitors open now; `null` while the page is not online in this language. */
export async function publicPathForPage(
  ctx: QueryCtx,
  pageId: Id<"pages">,
  locale: string,
  defaultLocale: string,
  homePageId: Id<"pages"> | null
): Promise<string | null> {
  const authority = await readPublicationAuthority(ctx)
  if (authority === "invalid") return null
  if (authority === "snapshot_active") {
    const projection = await readCurrentSnapshotProjection(ctx, pageId, locale)
    if (!projection?.path) return null
    const prefix = locale === defaultLocale ? "" : `/${locale}`
    // Home selection is configuration, but its URL still requires that exact
    // locale's selected snapshot; never infer it from the mutable Page row.
    if (pageId === homePageId) return prefix || "/"
    return `${prefix}${projection.path}`
  }
  const page = await ctx.db.get("pages", pageId)
  if (!page) return null
  // A Public Link exists only when the target has a current Published
  // Snapshot in this locale. Archived and draft rows may retain content for
  // admin/recovery flows, but that content is not a Public Projection.
  if (
    page.deletedAt !== undefined ||
    page.status !== "published" ||
    !page.content?.[locale]
  ) {
    return null
  }
  const prefix = locale === defaultLocale ? "" : `/${locale}`
  if (page._id === homePageId) return prefix || "/"
  const slug =
    (locale !== defaultLocale && page.localizedSlugs?.[locale]) || page.slug
  const ancestry =
    (locale !== defaultLocale && page.localizedAncestryPaths?.[locale]) ||
    page.ancestryPath ||
    ""
  const body = buildLocaleRelativePath({
    pageType: page.pageType,
    locale,
    slug,
    ancestry,
  })
  return body === null ? null : `${prefix}${body}`
}

async function resolveCanonicalNav(
  ctx: QueryCtx,
  nav: readonly NavItem[],
  locale: string,
  language: { defaultLocale: string; publicLocales: readonly string[] }
): Promise<CanonicalResolvedNavItem[]> {
  const settings = await ctx.db.query("siteSettings").first()
  const authority = await readPublicationAuthority(ctx)
  if (authority === "invalid") return []
  const { defaultLocale, publicLocales } = language
  if (
    authority === "snapshot_active" &&
    !publicLocales.includes(locale)
  ) {
    return []
  }
  const homePageId = settings?.homePageId ?? null
  // M05 C6 (owner decision, 2026-09-15): untranslated nodes are omitted
  // with their subtree before any target is resolved, so an omitted node
  // costs no read and nothing falls back to the default language.
  const localized = localizeCanonicalNav(nav, locale)
  const sectionsOf = (item: LocaleNavItem) =>
    panelSections(item.panel).map((entry) => entry.section)
  const internalIds = new Set<Id<"pages">>()
  const storageIds = new Set<Id<"_storage">>()
  const imageUrls = new Set<string>()
  const iconIds = new Set<Id<"_storage">>()
  const collectIcon = (value: LocaleNavItem["icon"]) => {
    if (isUploadedIconValue(value)) iconIds.add(value.storageId)
  }
  const visitTarget = (value: Target | undefined) => {
    if (value?.type === "internal") internalIds.add(value.pageId)
  }
  for (const item of localized) {
    visitTarget(item.target)
    collectIcon(item.icon)
    for (const section of sectionsOf(item)) {
      if (section.kind === "linkGroup") {
        for (const link of section.links) {
          visitTarget(link.target)
          collectIcon(link.icon)
        }
      } else if (section.kind === "dynamicList") {
        visitTarget(section.seeAll?.target)
      } else {
        visitTarget(section.target)
        visitTarget(section.link?.target)
        if (section.image?.storageId) storageIds.add(section.image.storageId)
        else if (section.image?.url) imageUrls.add(section.image.url)
      }
    }
  }

  const urlByPageId = new Map<Id<"pages">, string>()
  await Promise.all(
    [...internalIds].map(async (id) => {
      const url = await publicPathForPage(
        ctx,
        id,
        locale,
        defaultLocale,
        homePageId
      )
      if (url) urlByPageId.set(id, url)
    })
  )
  for (const id of iconIds) storageIds.add(id)
  const urlByStorageId = new Map<Id<"_storage">, string>()
  await Promise.all(
    [...storageIds].map(async (id) => {
      const url = await publicMediaUrl(ctx, { storageId: id })
      if (url) urlByStorageId.set(id, url)
    })
  )
  const icons = new Map<Id<"_storage">, Exclude<CanonicalResolvedNavItem["icon"], string | undefined>>()
  await Promise.all([...iconIds].map(async (id) => {
    const media = await iconMediaByStorageId(ctx, id, false)
    if (!media) return
    const url = urlByStorageId.get(id)
    if (url) icons.set(id, { storageId: id, url, iconColour: media.iconColour })
  }))
  const icon = (value: LocaleNavItem["icon"]) =>
    typeof value === "string" ? value : isUploadedIconValue(value) ? icons.get(value.storageId) : undefined
  const publicUrlByImageUrl = new Map<string, string>()
  await Promise.all(
    [...imageUrls].map(async (storedUrl) => {
      const aliases = await ctx.db.query("media")
        .withIndex("by_url", (q) => q.eq("url", storedUrl))
        .take(10)
      const media = aliases.find((row) => row.deletedAt === undefined) ?? aliases[0]
      const url = media
        ? await publicMediaUrl(ctx, { mediaId: media._id })
        : storedUrl
      if (url) publicUrlByImageUrl.set(storedUrl, url)
    })
  )

  const target = (value: Target) => {
    if (value.type === "internal") {
      return { type: "internal" as const, url: urlByPageId.get(value.pageId) }
    }
    if (value.type === "external") {
      return {
        type: "external" as const,
        url: (locale !== defaultLocale && value.localizedUrls?.[locale]) || value.url,
        ...(value.openInNewTab !== undefined
          ? { openInNewTab: value.openInNewTab }
          : {}),
      }
    }
    if (value.type === "placeholder")
      return { type: "placeholder" as const, url: "#" as const }
    return {
      type: "anchor" as const,
      url: value.anchor.startsWith("#") ? value.anchor : `#${value.anchor}`,
    }
  }
  const sections = (values: LocalePanelSection[]): ResolvedPanelSection[] =>
    values.map((section) => {
      if (section.kind === "linkGroup") {
        return {
          ...section,
          links: section.links.map((link) => ({
            ...link,
            icon: icon(link.icon),
            target: target(link.target),
          })),
        }
      }
      if (section.kind === "dynamicList") {
        return {
          ...section,
          seeAll: section.seeAll
            ? { label: section.seeAll.label, target: target(section.seeAll.target) }
            : undefined,
        }
      }
      return {
        ...section,
        image: section.image
          ? {
              url:
                section.image.storageId
                  ? urlByStorageId.get(section.image.storageId)
                  : section.image.url
                    ? publicUrlByImageUrl.get(section.image.url)
                    : undefined,
              alt: section.image.alt,
            }
          : undefined,
        target: section.target ? target(section.target) : undefined,
        link: section.link
          ? { label: section.link.label, target: target(section.link.target) }
          : undefined,
      }
    })

  const publicMenuBlocks = await readPublicMenuBlocks(ctx, localized.map((item) => panelBlocks(item.panel) ?? []), locale)
  return localized.map((item) => ({
    ...item,
    icon: icon(item.icon),
    target: item.target ? target(item.target) : undefined,
    panel: item.panel
      ? {
          ...mapPanelSections(item.panel, sections),
          ...(panelBlocks(item.panel)?.length
            ? { blocks: publicMenuBlocks(panelBlocks(item.panel)!) }
            : {}),
        }
      : undefined,
  }))
}

const resolvedMenu = v.union(
  v.object({
    slug: v.string(),
    nav: v.array(canonicalResolvedNavItemValidator),
  }),
  v.null()
)

async function readResolvedMenu(
  ctx: QueryCtx,
  { slug, locale }: { slug: string; locale: string },
  state: Awaited<ReturnType<typeof assertPublicLanguageVersion>>,
  isPublic = false
) {
  const authority = await readPublicationAuthority(ctx)
  if (authority === "invalid") return null
  const menu = await getMenuBySlug(ctx, slug)
  if (!menu || menu.deletedAt !== undefined) return null
  const eligible = publicLocaleEligibility(state)
  const language = {
    ...eligible,
    // Preserve the legacy "en" fallback before language configuration.
    defaultLocale: eligible.defaultLocale ?? "en",
  }
  if (isPublic && state.kind !== "unconfigured" && language.publicLocales.includes(locale)) {
    const { homePageId } = state.settings
    const open = await readPublicLocales(ctx, { enabledLocales: [locale], defaultLocale: language.defaultLocale, homePageId }, authority)
    // A menu has no draft, so the menu of a hidden language is for the preview of the owner only.
    if (open.length === 0 && !(await resolveOwnerPrincipal(ctx))) return { slug, nav: [] }
  }
  return {
    slug,
    nav: await resolveCanonicalNav(ctx, isPublic ? switchedOn(menu.nav) : menu.nav, locale, language),
  }
}

/**
 * The menu of the public site. Everyone can read it, so it holds nothing that is switched off, and for a language that
 * is hidden until its home page is published it is empty, as for a language that the site does not have. Only the owner
 * gets that one, for a preview: an answer that was asked with a login must never go into the shared cache.
 */
export const getWithResolvedLinks = query({
  args: {
    slug: v.string(),
    locale: v.string(),
    languageVersion: v.number(),
  },
  returns: resolvedMenu,
  handler: async (ctx, { languageVersion, ...menu }) =>
    readResolvedMenu(ctx, menu, await assertPublicLanguageVersion(ctx, languageVersion), true),
})

/** The same menu for the preview of the menu editor, with the parts that are switched off. */
export const getResolvedForEditor = query({
  args: {
    slug: v.string(),
    locale: v.string(),
    languageVersion: v.number(),
  },
  returns: resolvedMenu,
  handler: async (ctx, { languageVersion, ...menu }) => {
    await requireOperationAccess(ctx)
    return readResolvedMenu(ctx, menu, await assertPublicLanguageVersion(ctx, languageVersion))
  },
})
