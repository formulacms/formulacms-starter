import { currentContent, privateFields, publicPart } from "../blocks/current"
import { ConvexError } from "convex/values"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { blockDefs } from "../blocks"
import { contentTypeDefs, isActiveContentType, type ContentType } from "../contentTypes"
import {
  projectPublicPage,
  projectPublicReferenceCard,
  type PublicPage,
  projectPublicListCard,
} from "../contentTypes/publicProjection"
import {
  isRoutableContentType,
  futurePageAddress,
  pathPrefixForContentType,
  type FuturePageAddressInput,
} from "../contentTypes/routing"
import { SYSTEM_FIRST_SEGMENTS } from "../definitions/common"
import { SUPPORTED_LOCALES } from "../../../lib/i18n/config"
import { v } from "convex/values"
import {
  reconstructLocalePublicationCandidate,
  type LocalePublicationCandidatePayload,
} from "./localeCandidate"
import {
  PREPARABLE_TRANSITION_PHASES,
  readOpenTransition,
  readSiteLanguageState,
} from "../language/state"
import { isHiddenByTranslationSwitch } from "./translationSwitch"
import { copyNameBase, formatCopyName } from "../copyNaming"
import {
  hasLegacySharedValues,
  mergedSeoForProjection,
  normalizeSnapshotPayload,
} from "../contentTypes/perLanguageFields"

/**
 * Public readers gate on the enabled set. Only F09 preparation and validation
 * use the hidden gate, which accepts exactly the open transition's target.
 */
type ProjectionLocaleGate =
  | { kind: "public"; ignoreTranslationSwitch?: true }
  | { kind: "hidden_target"; locale: string }

type PublicationReadCtx = QueryCtx | MutationCtx

const addressHolderValidator = v.object({
  pageId: v.id("pages"),
  pageType: v.string(),
  title: v.string(),
})
export const pageAddressCheckValidator = v.object({
  kind: v.union(
    v.literal("free"),
    v.literal("taken"),
    v.literal("archived"),
    v.literal("historical"),
    v.literal("system"),
    v.literal("language")
  ),
  locale: v.string(),
  path: v.union(v.string(), v.null()),
  holder: v.optional(addressHolderValidator),
  canRedirect: v.optional(v.boolean()),
  reservedLocale: v.optional(v.string()),
  segment: v.optional(v.string()),
})
export type PageAddressCheck = {
  kind: "free" | "taken" | "archived" | "historical" | "system" | "language"
  locale: string
  path: string | null
  holder?: { pageId: Id<"pages">; pageType: string; title: string }
  canRedirect?: boolean
  reservedLocale?: string
  segment?: string
}
export const pageAddressNoticeValidator = v.object({
  locale: v.string(),
  oldPath: v.string(),
  newPath: v.string(),
  check: pageAddressCheckValidator,
  kept: v.optional(v.union(v.literal("published"), v.literal("archived"))),
})
export type PageAddressNotice = {
  locale: string
  oldPath: string
  newPath: string
  check: PageAddressCheck
  kept?: "published" | "archived"
}
export type AddressReadCache = Map<string, Promise<unknown>>
async function addressRead<T>(
  cache: AddressReadCache,
  key: string,
  read: () => Promise<T>
): Promise<T> {
  if (!cache.has(key)) cache.set(key, read())
  return (await cache.get(key)) as T
}
export async function addressPageLifecycle(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  cache: AddressReadCache = new Map()
) {
  return addressRead(cache, `lifecycle:${pageId}`, async () => {
    const rows = await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .take(2)
    if (rows.length !== 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    return rows[0]!
  })
}
export async function addressSharedParent(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  cache: AddressReadCache = new Map()
) {
  return addressRead(cache, `parent:${pageId}`, async () => {
    const rows = await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .take(2)
    if (rows.length !== 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    return rows[0]!.system.parentId
  })
}
export async function addressHomePage(
  ctx: PublicationReadCtx,
  cache: AddressReadCache = new Map()
) {
  return addressRead(cache, "home", async () => {
    const rows = await ctx.db.query("siteSettings").take(2)
    if (rows.length > 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    return rows[0]?.homePageId
  })
}
export async function addressDraftRows(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">
) {
  const rows = await ctx.db
    .query("pageLocaleDrafts")
    .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId))
    .take(101)
  if (
    rows.length > 100 ||
    new Set(rows.map((row) => row.locale)).size !== rows.length
  )
    throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
  return rows
}
async function addressHolder(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  locale: string,
  cache: AddressReadCache
) {
  return addressRead(cache, `holder:${pageId}:${locale}`, async () => {
    const page = await addressRead(cache, `page:${pageId}`, () =>
      ctx.db.get("pages", pageId)
    )
    if (!page) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    const drafts = await addressRead(cache, `locale-draft:${pageId}:${locale}`, () =>
      ctx.db
        .query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .take(2)
    )
    if (drafts.length > 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    let title = drafts[0]?.content.title
    if (!title) {
      const states = await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .take(2)
      if (states.length > 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
      // Archives keep their selection; unedited withdrawn drafts keep their base.
      // Read the exact frozen aggregate, including its ownership verification.
      const selected =
        states[0]?.currentSnapshotId ??
        (drafts.length === 0 ? states[0]?.draftBaseSnapshotId : undefined)
      const projection = selected
        ? await addressRead(cache, `frozen:${pageId}:${locale}:${selected}`, () =>
            readFrozenSnapshotProjection(ctx, selected, pageId, locale)
          )
        : null
      const content = projection?.payload.localized.content
      if (content && typeof content.title === "string") title = content.title
    }
    return {
      pageId,
      pageType: page.pageType,
      title:
        title ||
        ("name" in page && typeof page.name === "string"
          ? page.name
          : page.slug),
    }
  })
}

/** Complete physical range first; filtering trash must never hide later holders. */
export async function readLiveAddressRows(
  ctx: PublicationReadCtx,
  locale: string,
  path: string,
  cache: AddressReadCache = new Map()
): Promise<Doc<"pageLocalePublicationStates">[] | null> {
  const rows = await addressRead(cache, `live:${locale}:${path}`, () =>
    ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_locale_and_currentPath", (q) =>
        q.eq("locale", locale).eq("currentPath", path)
      )
      .take(101)
  )
  if (rows.length > 100) return null
  const live: Doc<"pageLocalePublicationStates">[] = []
  for (const row of rows) {
    let lifecycle: Doc<"pagePublicationPageStates">
    try {
      lifecycle = await addressPageLifecycle(ctx, row.pageId, cache)
    } catch {
      return null
    }
    if (row.hasCurrentSnapshot !== Boolean(row.currentSnapshotId)) return null
    if (lifecycle.lifecycleState === "active" && row.hasCurrentSnapshot)
      live.push(row)
  }
  return live
}
export async function readHeldHistoricalRows(
  ctx: PublicationReadCtx,
  locale: string,
  path: string,
  cache: AddressReadCache = new Map()
): Promise<Doc<"pageHistoricalLocaleRoutes">[] | null> {
  const rows = await addressRead(cache, `history:${locale}:${path}`, () =>
    ctx.db
      .query("pageHistoricalLocaleRoutes")
      .withIndex("by_locale_and_fromPath", (q) =>
        q.eq("locale", locale).eq("fromPath", path)
      )
      .take(101)
  )
  if (rows.length > 100) return null
  const held: Doc<"pageHistoricalLocaleRoutes">[] = []
  for (const row of rows) {
    if (row.releasedAt !== undefined) continue
    let lifecycle: Doc<"pagePublicationPageStates">
    try {
      lifecycle = await addressPageLifecycle(ctx, row.pageId, cache)
    } catch {
      return null
    }
    if (lifecycle.lifecycleState !== "trashed") held.push(row)
  }
  return held
}

export type PageAddressInput = FuturePageAddressInput & {
  path?: string
  cache?: AddressReadCache
  proposed?: Map<string, NonNullable<PageAddressCheck["holder"]>>
  /** The address becomes public now: between a Page and an entry the first one wins; a draft holds only an address that visitors know. */
  publishing?: boolean
}
export const PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT = 1_000

/** Snapshot-backed Working Drafts hold addresses without an edited draft row. */
async function snapshotDraftAddressHolders(
  ctx: PublicationReadCtx,
  locale: string,
  requestingPageId: Id<"pages"> | undefined,
  cache: AddressReadCache
) {
  return addressRead(
    cache,
    `snapshot-drafts:${locale}:${requestingPageId ?? ""}`,
    async () => {
      const states = await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_hasCurrentSnapshot_and_locale", (q) =>
          q.eq("hasCurrentSnapshot", false).eq("locale", locale)
        )
        .take(PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT)
      // Support fewer than 1,000 unpublished language states per locale; refuse at the bound.
      if (states.length >= PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT)
        throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
      if (new Set(states.map((state) => state.pageId)).size !== states.length)
        throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
      const holders = []
      for (const state of states) {
        // by_locale_and_currentPath owns live claims; this scan is only for withdrawn languages with no live path.
        if (
          state.currentPath !== undefined ||
          state.currentSnapshotId !== undefined
        )
          continue
        const baseId = state.draftBaseSnapshotId
        if (state.pageId === requestingPageId || !baseId) continue
        const lifecycle = await addressPageLifecycle(ctx, state.pageId, cache)
        if (lifecycle.lifecycleState === "trashed") continue
        const drafts = await addressRead(
          cache,
          `locale-draft:${state.pageId}:${locale}`,
          () => ctx.db
            .query("pageLocaleDrafts")
            .withIndex("by_pageId_and_locale", (q) =>
              q.eq("pageId", state.pageId).eq("locale", locale)
            )
            .take(2)
        )
        if (drafts.length > 1) throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
        if (drafts.length) continue
        const page = await addressRead(cache, `page:${state.pageId}`, () =>
          ctx.db.get("pages", state.pageId)
        )
        const base = await addressRead(
          cache,
          `frozen:${state.pageId}:${locale}:${baseId}`,
          () => readFrozenSnapshotProjection(ctx, baseId, state.pageId, locale)
        )
        if (!page || !base || base.payload.page.pageType !== page.pageType)
          throw new ConvexError("PUBLISHED_SNAPSHOT_INTEGRITY_INVALID")
        holders.push({
          pageId: page._id,
          pageType: page.pageType,
          slug: base.payload.localized.slug,
          parentId: await addressSharedParent(ctx, page._id, cache),
          lifecycleState: lifecycle.lifecycleState,
        })
      }
      return holders
    }
  )
}
/** The address at which visitors last saw this page in this language. */
const lastPublicPath = (ctx: PublicationReadCtx, pageId: Id<"pages">, locale: string, cache: AddressReadCache) =>
  addressRead(cache, `last-public:${pageId}:${locale}`, async () => {
    const last = await ctx.db
      .query("pagePublishedSnapshots")
      .withIndex("by_pageId_and_locale_and_generation", (q) => q.eq("pageId", pageId).eq("locale", locale))
      .order("desc")
      .first()
    return last && (await readFrozenSnapshotProjection(ctx, last._id, pageId, locale))?.path
  })
/** The sole comparison owner for live, historical and saved-draft claims. */
export async function checkPageAddress(
  ctx: PublicationReadCtx,
  input: PageAddressInput
): Promise<PageAddressCheck> {
  const cache = input.cache ?? new Map()
  const homePageId = input.homePageId ?? (await addressHomePage(ctx, cache))
  const futurePath = (address: FuturePageAddressInput) =>
    addressRead(
      cache,
      `future:${JSON.stringify([
        address.pageId ?? null,
        address.pageType,
        address.locale,
        address.slug,
        address.parentId ?? null,
        address.homePageId ?? null,
        address.parentPathOverride?.pageId ?? null,
        address.parentPathOverride?.path ?? null,
      ])}`,
      () => futurePageAddress(ctx, address)
    )
  const path = input.path ?? (await futurePath({ ...input, homePageId }))
  const free: PageAddressCheck = { kind: "free", locale: input.locale, path }
  if (path === null) return free
  const current = await addressRead(cache, `live:${input.locale}:${path}`, () =>
    ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_locale_and_currentPath", (q) =>
        q.eq("locale", input.locale).eq("currentPath", path)
      )
      .take(101)
  )
  if (current.length > 100) throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
  if (new Set(current.map((row) => row.pageId)).size !== current.length)
    throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
  const ownsCurrentPath = current.some(
    (row) =>
      row.pageId === input.pageId &&
      row.hasCurrentSnapshot &&
      Boolean(row.currentSnapshotId)
  )
  const first = path.split("/")[1] ?? ""
  const reservedLocale = (SUPPORTED_LOCALES as readonly string[]).find(
    (locale) => locale === first
  )
  // Existing selected locale-prefix claims may be republished in place (M05 D1).
  if (reservedLocale && !ownsCurrentPath)
    return { ...free, kind: "language", reservedLocale }
  if ((SYSTEM_FIRST_SEGMENTS as readonly string[]).includes(first))
    return { ...free, kind: "system", segment: first }
  const proposed = input.proposed?.get(`${input.locale}:${path}`)
  if (proposed && proposed.pageId !== input.pageId)
    return { ...free, kind: "taken", holder: proposed }
  for (const row of current) {
    if (row.pageId === input.pageId) continue
    const state = await addressPageLifecycle(ctx, row.pageId, cache)
    if (state.lifecycleState === "trashed" || row.pageId === input.pageId)
      continue
    if (!row.hasCurrentSnapshot || !row.currentSnapshotId)
      throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    return {
      ...free,
      kind: state.lifecycleState === "archived" ? "archived" : "taken",
      holder: await addressHolder(ctx, row.pageId, input.locale, cache),
    }
  }
  const historical = await readHeldHistoricalRows(
    ctx,
    input.locale,
    path,
    cache
  )
  if (!historical) throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
  for (const row of historical) {
    if (row.pageId === input.pageId) continue
    const state = await addressPageLifecycle(ctx, row.pageId, cache)
    const projection =
      state.lifecycleState === "active"
        ? await readCurrentSnapshotProjection(ctx, row.pageId, input.locale)
        : null
    return {
      ...free,
      kind: "historical",
      holder: await addressHolder(ctx, row.pageId, input.locale, cache),
      canRedirect: Boolean(projection),
    }
  }
  // A draft never stops the public holder of an address from publishing there again.
  if (ownsCurrentPath && (await addressPageLifecycle(ctx, input.pageId!, cache)).lifecycleState === "active")
    return free
  const prefix = pathPrefixForContentType(input.pageType, input.locale)
  const holdsNothing = async (draft: { pageId: Id<"pages">; pageType: ContentType }, lifecycleState: string) =>
    input.publishing === true && lifecycleState === "active" && pathPrefixForContentType(draft.pageType, input.locale) !== prefix &&
    (await lastPublicPath(ctx, draft.pageId, input.locale, cache)) !== path
  // Identifiers retain slashes: each literal split can produce the same path.
  const draftSlugs = new Set<string>()
  if (path === "/") draftSlugs.add(input.slug)
  else
    for (let i = path.length - 1; i >= 0; i--)
      if (path[i] === "/") draftSlugs.add(path.slice(i + 1))
  for (const draftSlug of draftSlugs) {
    const drafts = await addressRead(
      cache,
      `drafts:${input.locale}:${draftSlug}`,
      () =>
        ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_locale_and_slug", (q) =>
            q.eq("locale", input.locale).eq("slug", draftSlug)
          )
          .take(101)
    )
    if (drafts.length > 100) throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
    if (new Set(drafts.map((row) => row.pageId)).size !== drafts.length)
      throw new ConvexError("PAGE_ADDRESS_STATE_INVALID")
    for (const draft of drafts) {
      const state = await addressPageLifecycle(ctx, draft.pageId, cache)
      if (state.lifecycleState === "trashed" || draft.pageId === input.pageId)
        continue
      const parentId = await addressSharedParent(ctx, draft.pageId, cache)
      const holderPath = await futurePath({
        ...input,
        pageId: draft.pageId,
        pageType: draft.pageType,
        slug: draft.slug,
        parentId,
        homePageId,
      })
      if (holderPath === path && !(await holdsNothing(draft, state.lifecycleState)))
        return {
          ...free,
          kind: state.lifecycleState === "archived" ? "archived" : "taken",
          holder: await addressHolder(ctx, draft.pageId, input.locale, cache),
        }
    }
  }
  const snapshotHolders = await snapshotDraftAddressHolders(
    ctx, input.locale, input.pageId, cache
  )
  for (const holder of snapshotHolders) {
    const holderPath = await futurePath({
      ...input,
      pageId: holder.pageId,
      pageType: holder.pageType,
      slug: holder.slug,
      parentId: holder.parentId,
      homePageId,
    })
    if (holderPath === path && !(await holdsNothing(holder, holder.lifecycleState)))
      return {
        ...free,
        kind: holder.lifecycleState === "archived" ? "archived" : "taken",
        holder: await addressHolder(ctx, holder.pageId, input.locale, cache),
      }
  }
  return free
}
export function refusePageAddress(
  check: PageAddressCheck,
  source:
    | "identifier"
    | "parent"
    | "publish"
    | "transition"
    | "migration" = "identifier"
): void {
  if (check.kind === "free") return
  const code =
    source === "parent"
      ? "PAGE_PARENT_ADDRESS_TAKEN"
      : source === "publish" ||
          source === "transition" ||
          source === "migration"
        ? (
            {
              taken: "PUBLISHED_LOCALE_ROUTE_TAKEN",
              archived: "PUBLISHED_LOCALE_ROUTE_TAKEN",
              historical: "PUBLISHED_LOCALE_ROUTE_RESERVED",
              system: "PUBLISHED_SYSTEM_ROUTE_RESERVED",
              language: "LANGUAGE_LOCALE_PREFIX_RESERVED",
            } as const
          )[check.kind]
        : (
            {
              taken: "PAGE_ADDRESS_TAKEN",
              archived: "PAGE_ADDRESS_ARCHIVED",
              historical: "PAGE_ADDRESS_HISTORICAL",
              system: "PAGE_ADDRESS_SYSTEM_RESERVED",
              language: "LANGUAGE_LOCALE_PREFIX_RESERVED",
            } as const
          )[check.kind]
  throw new ConvexError({ code, source, ...check })
}
export async function allocatePageAddress(
  ctx: PublicationReadCtx,
  input: PageAddressInput
) {
  const cache = input.cache ?? new Map()
  const wantedSlug = input.slug.trim()
  if (!wantedSlug) throw new ConvexError("SLUG_REQUIRED")
  const wanted = await checkPageAddress(ctx, {
    ...input,
    slug: wantedSlug,
    cache,
  })
  if (wanted.kind === "free") return { slug: wantedSlug, check: wanted }
  for (let n = 2; n <= 50; n++) {
    const suffix = `-${n}`
    const slug = wantedSlug.slice(0, 80 - suffix.length) + suffix
    const check = await checkPageAddress(ctx, { ...input, slug, cache })
    if (check.kind === "free")
      return {
        slug,
        check,
        addressAllocation: { wantedSlug, allocatedSlug: slug },
      }
  }
  throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
}

/** One suffix free in every saved language; the mutation's range reads own OCC. */
export async function allocateCopyAddress(
  ctx: PublicationReadCtx,
  input: {
    pageType: ContentType
    parentId?: Id<"pages">
    locales: { locale: string; slug: string }[]
    cache?: AddressReadCache
  }
): Promise<{
  number: number
  addresses: Map<string, Awaited<ReturnType<typeof allocatePageAddress>>>
}> {
  const cache = input.cache ?? new Map()
  const homePageId = await addressHomePage(ctx, cache)
  const occupied = new Set<number>()
  for (const { locale, slug } of input.locales) {
    const prefix = `${copyNameBase(slug, "address")}-copy-`
    const rows = await ctx.db.query("pageLocaleDrafts")
      .withIndex("by_locale_and_slug", (q) =>
        q.eq("locale", locale).gte("slug", prefix).lt("slug", `${prefix}\uffff`)
      ).take(PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT + 1)
    if (rows.length > PAGE_ADDRESS_UNPUBLISHED_STATE_LIMIT)
      throw new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT")
    // Seed exact lookups for the checker, including empty ranges. Other
    // parents/types are still checked there against their actual public path.
    for (let n = 1; n <= 99; n++) {
      const candidate = formatCopyName(slug, n, "address")
      const matches = rows.filter((row) => row.slug === candidate)
      cache.set(`drafts:${locale}:${candidate}`, Promise.resolve(matches))
      for (const row of matches) {
        if (row.pageId === homePageId) continue // Home owns /, not its identifier.
        const lifecycle = await addressPageLifecycle(ctx, row.pageId, cache)
        if (lifecycle.lifecycleState === "trashed") continue
        const parentId = await addressSharedParent(ctx, row.pageId, cache)
        if (
          parentId === input.parentId &&
          pathPrefixForContentType(row.pageType, locale) === pathPrefixForContentType(input.pageType, locale)
        ) occupied.add(n)
      }
    }
    if (occupied.size === 99) throw new ConvexError("PAGE_COPY_LIMIT")
  }
  for (let number = 1; number <= 99; number++) {
    if (occupied.has(number)) continue
    const addresses = new Map<string, Awaited<ReturnType<typeof allocatePageAddress>>>()
    for (const { locale, slug: sourceSlug } of input.locales) {
      const slug = formatCopyName(sourceSlug, number, "address")
      const check = await checkPageAddress(ctx, {
        pageType: input.pageType, parentId: input.parentId, locale, slug, cache,
      })
      if (check.kind !== "free") break
      addresses.set(locale, { slug, check })
    }
    if (addresses.size === input.locales.length) return { number, addresses }
  }
  throw new ConvexError("PAGE_COPY_LIMIT")
}
export type PublicationAuthority = "legacy" | "snapshot_active" | "invalid"
export type SnapshotPayload = Readonly<{
  snapshotId: Id<"pagePublishedSnapshots">
  publicPage: PublicPage
  path: string | null
  payload: LocalePublicationCandidatePayload
  /** Values of `payload` that are not public. */
  privateFields?: string[][]
  /** Block types left out of both block lists: the code does not have them. */
  unknownBlockTypes?: string[]
}>

type CutoverPhase =
  "missing" | "duplicate" | Doc<"pagePublicationCutover">["phase"]

async function readCutoverPhase(
  ctx: PublicationReadCtx
): Promise<CutoverPhase> {
  const rows = await ctx.db
    .query("pagePublicationCutover")
    .withIndex("by_key", (q) => q.eq("key", "published-snapshot-v1"))
    .take(2)
  if (rows.length === 0) return "missing"
  if (rows.length !== 1) return "duplicate"
  return rows[0]!.phase
}

/** Migration preparation is legacy-readable; missing/duplicate authority is closed. */
export async function readPublicationAuthority(
  ctx: PublicationReadCtx
): Promise<PublicationAuthority> {
  const phase = await readCutoverPhase(ctx)
  if (phase === "snapshot_active") return "snapshot_active"
  if (phase === "legacy" || phase === "preparing" || phase === "ready")
    return "legacy"
  return "invalid"
}

/** Legacy Page writers are legal only in the explicit legacy phase. */
export async function assertLegacyPublicationWriterBlocked(
  ctx: PublicationReadCtx,
  operation: string
): Promise<void> {
  const phase = await readCutoverPhase(ctx)
  if (phase === "legacy") return
  if (phase === "missing" || phase === "duplicate") {
    throw new ConvexError("PUBLISHED_SNAPSHOT_CUTOVER_INVALID")
  }
  throw new ConvexError(
    `LEGACY_PUBLICATION_WRITER_DISABLED:${operation}:use successor publication commands`
  )
}

function one<T>(rows: readonly T[]): T | null {
  return rows.length === 1 ? rows[0]! : null
}

function attributionMatches(
  left: Doc<"pageLocalePublicationCandidates">["attribution"],
  right: Doc<"pageLocalePublicationCandidates">["attribution"]
): boolean {
  if (left.kind !== right.kind) return false
  return left.kind === "owner" && right.kind === "owner"
    ? left.ownerId === right.ownerId &&
        left.authId === right.authId &&
        left.tokenIdentifier === right.tokenIdentifier
    : left.kind === "migration" &&
        right.kind === "migration" &&
        left.migrationRunId === right.migrationRunId
}

function payloadPath(
  payload: LocalePublicationCandidatePayload
): string | null {
  return payload.route.kind === "routable" ? payload.route.canonicalPath : null
}

/** One owner for the listing keys on selection, republish and withdrawal.
 * The caller supplies the first-public source time: command time for a new
 * publication, legacy publishedAt (then currentPublishedAt) for migration.
 */
export function currentSnapshotIndexFields(
  state: Pick<
    Doc<"pageLocalePublicationStates">,
    "hasCurrentSnapshot" | "publicSince"
  >,
  selection: {
    pageType: Doc<"pages">["pageType"]
    firstPublicAt: number | undefined
  } | null
): Pick<Doc<"pageLocalePublicationStates">, "pageType" | "publicSince"> {
  if (!selection) return { pageType: undefined, publicSince: undefined }
  return {
    pageType: selection.pageType,
    publicSince: state.hasCurrentSnapshot
      ? (state.publicSince ?? selection.firstPublicAt)
      : selection.firstPublicAt,
  }
}

/**
 * The day that visitors see on a page without a date of its own: its first
 * publication in this language. The public page and every preview read it here.
 * Each publication keeps its row until the page is deleted for good, so the
 * oldest row is the first one.
 */
export async function readFirstPublishedAt(
  ctx: QueryCtx | MutationCtx,
  pageId: Id<"pages">,
  locale: string
): Promise<number | undefined> {
  const first = await ctx.db
    .query("pagePublishedSnapshots")
    .withIndex("by_pageId_and_locale_and_generation", (q) =>
      q.eq("pageId", pageId).eq("locale", locale)
    )
    .first()
  return first?.publishedAt
}

/** Both page and card projectors receive this immutable snapshot adapter. */
function snapshotPageSource(
  pageId: Id<"pages">,
  payload: LocalePublicationCandidatePayload,
  publishedAt: number
): Doc<"pages"> {
  // ADR-0037 amendment (2026-11-17): the language's own search, social and
  // card values sit in its Localized Content; merge them over the shared seo
  // block into the shape every projector reads.
  const content = payload.localized.content
  const seo = mergedSeoForProjection(payload.shared.system.seo, content)
  const cardExcerpt =
    typeof content.cardExcerpt === "string" ? content.cardExcerpt : undefined
  return {
    _id: pageId,
    _creationTime: publishedAt,
    pageType: payload.page.pageType,
    slug: payload.localized.slug,
    status: "published",
    ...payload.shared.system,
    ...payload.shared.descriptor,
    seo,
    cardExcerpt,
    content: { [payload.locale]: payload.localized.content },
    updatedAt: publishedAt,
    publishedAt,
  } as unknown as Doc<"pages">
}

/**
 * The language the old shared search, social and card text belongs to. Until
 * the upgrade records it, it is the default language (the language of the
 * upgrade). Empty when the site has no settings, which applies the text to no
 * language.
 */
export async function readLegacySharedFieldsLocale(
  ctx: PublicationReadCtx
): Promise<string> {
  const rows = await ctx.db.query("siteSettings").take(2)
  const settings = rows.length === 1 ? rows[0]! : null
  return settings?.legacySharedFieldsLocale ?? settings?.defaultLocale ?? ""
}

/** Resolve an old snapshot into the per-language shape; new ones pass through. */
async function normalizedFrozenPayload(
  ctx: PublicationReadCtx,
  payload: LocalePublicationCandidatePayload
): Promise<LocalePublicationCandidatePayload> {
  if (!hasLegacySharedValues(payload.shared)) return payload
  return normalizeSnapshotPayload(
    payload,
    await readLegacySharedFieldsLocale(ctx)
  )
}

function projectPayload(
  pageId: Id<"pages">,
  payload: LocalePublicationCandidatePayload,
  publishedAt: number
): PublicPage | null {
  return projectPublicPage(
    snapshotPageSource(pageId, payload, publishedAt),
    payload.locale
  )
}

const sourceOf = ({ publicPage, payload }: SnapshotPayload) =>
  snapshotPageSource(publicPage._id, payload, publicPage.publishedAt!)

/** The card for a list, from public fields only. */
export function projectSnapshotListCard(projection: SnapshotPayload) {
  return projectPublicListCard(sourceOf(projection), projection.payload.locale)
}

/**
 * The card from all fields, for the stored rows of lists (`syncListRows`): the
 * tick "Featured" is not public. Never send this card to a visitor.
 */
export function projectAllFieldsReferenceCard(projection: SnapshotPayload) {
  const source = sourceOf(projection)
  return contentTypeDefs[source.pageType as ContentType].referenceCard(source, projection.payload.locale)
}

/** Descriptor card fields, never a mutable Page or a second title algorithm. */
export function projectSnapshotReferenceCard(projection: SnapshotPayload) {
  const source = sourceOf(projection)
  const card = projectPublicReferenceCard(source, projection.payload.locale)
  if (!card) return null
  // The system card image applies to every Type, including descriptors that
  // only supply title/excerpt. Retain the existing snapshot media behavior.
  const imageMediaId = card.imageMediaId ?? source.cardImageMediaId
  return { ...card, ...(imageMediaId ? { imageMediaId } : {}) }
}

async function verifyFrozenSnapshotUncached(
  ctx: PublicationReadCtx,
  snapshotId: Id<"pagePublishedSnapshots">,
  expected: { pageId: Id<"pages">; locale: string; generation?: number }
): Promise<{
  payload: LocalePublicationCandidatePayload
  publicPage: PublicPage
  privateFields?: string[][]
  snapshot: Doc<"pagePublishedSnapshots">
} | null> {
  const snapshot = await ctx.db.get("pagePublishedSnapshots", snapshotId)
  if (
    !snapshot ||
    snapshot.pageId !== expected.pageId ||
    snapshot.locale !== expected.locale ||
    (expected.generation !== undefined &&
      snapshot.generation !== expected.generation)
  ) {
    return null
  }
  if (snapshot.generation !== snapshot.sourcePublicGeneration + 1) return null
  const [candidate, release, byCandidate, byRelease, byGeneration] =
    await Promise.all([
      ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId),
      ctx.db.get("pageLocalePublicationReleases", snapshot.releaseId),
      ctx.db
        .query("pagePublishedSnapshots")
        .withIndex("by_candidateId", (q) =>
          q.eq("candidateId", snapshot.candidateId)
        )
        .take(2),
      ctx.db
        .query("pagePublishedSnapshots")
        .withIndex("by_releaseId", (q) => q.eq("releaseId", snapshot.releaseId))
        .take(2),
      ctx.db
        .query("pagePublishedSnapshots")
        .withIndex("by_pageId_and_locale_and_generation", (q) =>
          q
            .eq("pageId", snapshot.pageId)
            .eq("locale", snapshot.locale)
            .eq("generation", snapshot.generation)
        )
        .take(2),
    ])
  if (
    !candidate ||
    !release ||
    byCandidate.length !== 1 ||
    byRelease.length !== 1 ||
    byGeneration.length !== 1 ||
    candidate.pageId !== snapshot.pageId ||
    candidate.locale !== snapshot.locale ||
    candidate.digest !== snapshot.candidateDigest ||
    candidate.sourceDraftGeneration !== snapshot.sourceDraftGeneration ||
    candidate.sourceSharedDraftGeneration !==
      snapshot.sourceSharedDraftGeneration ||
    candidate.sourcePublicGeneration !== snapshot.sourcePublicGeneration ||
    candidate.sourceLifecycleGeneration !==
      snapshot.sourceLifecycleGeneration ||
    release.pageId !== snapshot.pageId ||
    release.locale !== snapshot.locale ||
    release.candidateId !== candidate._id ||
    release.publishedSnapshotId !== snapshot._id ||
    release.expectedPublicGeneration !== snapshot.sourcePublicGeneration ||
    release.expectedLifecycleGeneration !==
      snapshot.sourceLifecycleGeneration ||
    release.status !== "published" ||
    release.publishedAt !== snapshot.publishedAt ||
    release.holdReason !== undefined ||
    release.heldAt !== undefined ||
    release.cancelledAt !== undefined ||
    release.cancelReason !== undefined ||
    release.replacedAt !== undefined ||
    release.replacedByReleaseId !== undefined ||
    !attributionMatches(candidate.attribution, snapshot.attribution) ||
    !attributionMatches(candidate.attribution, release.attribution)
  )
    return null

  const reconstructed = await reconstructLocalePublicationCandidate(candidate)
  const payload = reconstructed
    ? await normalizedFrozenPayload(ctx, reconstructed)
    : reconstructed
  if (
    !payload ||
    payload.page.id !== String(snapshot.pageId) ||
    payload.page.pageType !== candidate.pageType ||
    payload.locale !== snapshot.locale
  )
    return null
  const { localized } = payload
  const publicPage = projectPayload(
    snapshot.pageId,
    { ...payload, localized: { ...localized, content: publicPart(localized.content, candidate.privateFields) } },
    snapshot.publishedAt
  )
  return publicPage ? { payload, publicPage, privateFields: candidate.privateFields, snapshot } : null
}

/** The list that Publish writes beside a new version, compared with the last public version of the page in this language. */
export async function newPrivateFields(ctx: MutationCtx, { page, locale, localized }: LocalePublicationCandidatePayload) {
  if (privateFields(localized.content).length === 0) return undefined
  const last = await ctx.db
    .query("pagePublishedSnapshots")
    .withIndex("by_pageId_and_locale_and_generation", (q) => q.eq("pageId", page.id as Id<"pages">).eq("locale", locale))
    .order("desc")
    .first()
  const candidate = last && (await ctx.db.get("pageLocalePublicationCandidates", last.candidateId))
  const old = candidate && (await reconstructLocalePublicationCandidate(candidate))
  return privateFields(localized.content, old ? publicPart(old.localized.content, candidate.privateFields) : undefined)
}

type FrozenSnapshotCache = Map<
  string,
  ReturnType<typeof verifyFrozenSnapshotUncached>
>

function verifyFrozenSnapshot(
  ctx: PublicationReadCtx,
  snapshotId: Id<"pagePublishedSnapshots">,
  expected: { pageId: Id<"pages">; locale: string; generation?: number },
  cache?: FrozenSnapshotCache
): ReturnType<typeof verifyFrozenSnapshotUncached> {
  if (!cache) return verifyFrozenSnapshotUncached(ctx, snapshotId, expected)
  const key = `${snapshotId}\0${expected.pageId}\0${expected.locale}\0${expected.generation ?? ""}`
  const cached = cache.get(key)
  if (cached) return cached
  const verified = verifyFrozenSnapshotUncached(ctx, snapshotId, expected)
  cache.set(key, verified)
  return verified
}

/**
 * Verify one immutable snapshot aggregate without requiring it to be the
 * current public selection. Private draft reconstruction uses this for the
 * locale state's exact draft-base snapshot after publish or withdrawal.
 */
export async function readFrozenSnapshotProjection(
  ctx: PublicationReadCtx,
  snapshotId: Id<"pagePublishedSnapshots">,
  pageId: Id<"pages">,
  locale: string
): Promise<SnapshotPayload | null> {
  const frozen = await verifyFrozenSnapshot(ctx, snapshotId, { pageId, locale })
  if (!frozen || !isActiveContentType(frozen.payload.page.pageType)) return null
  return {
    snapshotId,
    payload: frozen.payload,
    publicPage: frozen.publicPage,
    privateFields: frozen.privateFields,
    path: payloadPath(frozen.payload),
  }
}

export function titleFromPublicPage(value: PublicPage, locale: string): string {
  const record = value as unknown as Record<string, unknown>
  if (typeof record.name === "string" && record.name.length > 0)
    return record.name
  const localized = value.content[locale] as Record<string, unknown> | undefined
  return typeof localized?.title === "string" ? localized.title : ""
}

export type AdminLocaleRead =
  | { kind: "draft"; draft: Doc<"pageLocaleDrafts">; title: string }
  | { kind: "snapshot"; projection: SnapshotPayload; title: string }
  | { kind: "none" }
  | { kind: "duplicate_drafts" }

/**
 * What the Content list reads for one language of a page: the Working Draft
 * at the state's draft generation, else the verified snapshot the state
 * points at (current, then draft base). The title is trimmed;
 * `duplicate_drafts` means duplicate draft rows. The Publish checklist names
 * a linked page from this same read.
 */
export async function readAdminLocaleSource(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  localeState: Doc<"pageLocalePublicationStates">
): Promise<AdminLocaleRead> {
  return resolveAdminLocaleSource(ctx, pageId, localeState)
}

/** Shared source rule; a caller may supply the already-verified current snapshot. */
export async function resolveAdminLocaleSource(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  localeState: Doc<"pageLocalePublicationStates">,
  current?: SnapshotPayload
): Promise<AdminLocaleRead> {
  const drafts = await ctx.db
    .query("pageLocaleDrafts")
    .withIndex("by_pageId_and_locale", (q) =>
      q.eq("pageId", pageId).eq("locale", localeState.locale)
    )
    .take(2)
  if (drafts.length > 1) return { kind: "duplicate_drafts" }
  const draft = drafts[0]
  if (draft && draft.generation === localeState.draftGeneration) {
    const content = draft.content as { title?: unknown } | null
    const title =
      content && typeof content === "object" && typeof content.title === "string"
        ? content.title.trim()
        : ""
    return { kind: "draft", draft, title }
  }
  const snapshotId =
    localeState.currentSnapshotId ?? localeState.draftBaseSnapshotId
  const projection = snapshotId
    ? current?.snapshotId === snapshotId
      ? current
      : await readFrozenSnapshotProjection(ctx, snapshotId, pageId, localeState.locale)
    : null
  if (!projection) return { kind: "none" }
  return {
    kind: "snapshot",
    projection,
    title: titleFromPublicPage(projection.publicPage, localeState.locale).trim(),
  }
}

/**
 * M05 disclosure display title (ledger C2b.1 residual 2.1): the snapshot and
 * its candidate, two point reads, projected like the public page. It is not a
 * current-selection check, so a hidden locale's title is readable; a snapshot
 * or candidate that is missing or fails to parse yields an empty title.
 */
export async function readSnapshotDisplayTitle(
  ctx: PublicationReadCtx,
  snapshotId: Id<"pagePublishedSnapshots">
): Promise<string> {
  const snapshot = await ctx.db.get("pagePublishedSnapshots", snapshotId)
  if (!snapshot) return ""
  const candidate = await ctx.db.get("pageLocalePublicationCandidates", snapshot.candidateId)
  if (!candidate) return ""
  const payload = await reconstructLocalePublicationCandidate(candidate)
  if (!payload) return ""
  const publicPage = projectPayload(
    snapshot.pageId,
    payload,
    snapshot.publishedAt
  )
  return publicPage ? titleFromPublicPage(publicPage, snapshot.locale) : ""
}

export type ProjectionCache = {
  current: Map<string, Promise<SnapshotPayload | null>>
  frozen: FrozenSnapshotCache
  pages: Map<
    string,
    Promise<
      readonly [Doc<"pages"> | null, Doc<"pagePublicationPageStates"> | null]
    >
  >
  settings?: Promise<Doc<"siteSettings"> | null>
  address?: AddressReadCache
}

/** The frozen ancestry rule shared by public delivery and admin disclosures. */
export async function frozenAncestryIsPublic(
  ctx: PublicationReadCtx,
  frozen: Pick<SnapshotPayload, "payload">,
  locale: string,
  visiting: Set<string>,
  gate: ProjectionLocaleGate,
  cache?: ProjectionCache
): Promise<boolean> {
  if (frozen.payload.route.kind === "routable") {
    let expectedParentId = frozen.payload.shared.system.parentId
    const ancestry = frozen.payload.route.ancestry
    for (let index = ancestry.length - 1; index >= 0; index -= 1) {
      const item = ancestry[index]!
      if (
        typeof expectedParentId !== "string" ||
        item.pageId !== expectedParentId
      )
        return false
      const ancestorId = item.pageId as Id<"pages">
      const [ancestorFrozen, ancestorCurrent] = await Promise.all([
        verifyFrozenSnapshot(
          ctx,
          item.snapshotId as Id<"pagePublishedSnapshots">,
          {
            pageId: ancestorId,
            locale,
            generation: item.publicGeneration,
          },
          cache?.frozen
        ),
        cache
          ? readCachedSnapshotProjection(
              ctx,
              ancestorId,
              locale,
              visiting,
              gate,
              cache
            )
          : readCurrentSnapshotProjectionInner(
              ctx,
              ancestorId,
              locale,
              visiting,
              gate
            ),
      ])
      if (
        !ancestorFrozen ||
        !ancestorCurrent ||
        payloadPath(ancestorFrozen.payload) !== item.canonicalPath ||
        titleFromPublicPage(ancestorFrozen.publicPage, locale) !== item.title
      )
        return false
      expectedParentId = ancestorFrozen.payload.shared.system.parentId
    }
    if (expectedParentId !== undefined) return false
  }
  return true
}

function readCachedSnapshotProjection(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  locale: string,
  visiting: Set<string>,
  gate: ProjectionLocaleGate,
  cache: ProjectionCache
): Promise<SnapshotPayload | null> {
  // The gate is part of the key: the same Page+locale reads differently with
  // and without the translation-switch condition.
  const key = `${pageId}\0${locale}${
    gate.kind === "public" && gate.ignoreTranslationSwitch ? "\0ignore-switch" : ""
  }`
  if (visiting.has(`${pageId}\0${locale}`)) return Promise.resolve(null)
  const cached = cache.current.get(key)
  if (cached) return cached
  const projection = readCurrentSnapshotProjectionInner(
    ctx,
    pageId,
    locale,
    visiting,
    gate,
    cache
  )
  cache.current.set(key, projection)
  return projection
}

/**
 * A published version is text, so a deploy never refuses a block type that the
 * code no longer has. The page is then public without that block. `frozen` is
 * shared through the cache and stays exact: only copies change. `publicPage`
 * already has its own reading of the fields (`publicBlocks`).
 */
export function withoutUnknownBlocks(
  { payload, publicPage, privateFields: list }: Pick<SnapshotPayload, "payload" | "publicPage" | "privateFields">,
  locale: string
): Pick<SnapshotPayload, "payload" | "publicPage" | "unknownBlockTypes"> {
  const unknown = new Set<string>()
  const known = (content: Record<string, unknown>) => {
    if (!Array.isArray(content.blocks)) return content
    const blocks = content.blocks.filter(({ type }: { type: string }) => {
      if (Object.hasOwn(blockDefs, type)) return true
      unknown.add(type)
      return false
    })
    return { ...content, blocks }
  }
  const content = currentContent(known(publicPart(payload.localized.content, list)), locale)
  const publicContent = known(publicPage.content[locale] ?? {})
  return {
    payload: { ...payload, localized: { ...payload.localized, content } },
    publicPage: {
      ...publicPage,
      content: { ...publicPage.content, [locale]: publicContent },
    } as PublicPage,
    ...(unknown.size ? { unknownBlockTypes: [...unknown] } : {}),
  }
}

async function readCurrentSnapshotProjectionInner(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  locale: string,
  visiting: Set<string>,
  gate: ProjectionLocaleGate,
  cache?: ProjectionCache
): Promise<SnapshotPayload | null> {
  const visitKey = `${pageId}\0${locale}`
  if (visiting.has(visitKey)) return null
  visiting.add(visitKey)
  try {
    const pageAndState =
      cache?.pages.get(pageId) ??
      Promise.all([
        ctx.db.get("pages", pageId),
        cache?.address
          ? addressPageLifecycle(ctx, pageId, cache.address).then((row) => [
              row,
            ])
          : ctx.db
              .query("pagePublicationPageStates")
              .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
              .take(2),
      ]).then(([page, states]) => [page, one(states)] as const)
    cache?.pages.set(pageId, pageAndState)
    const settingsRead =
      cache?.settings ??
      ctx.db
        .query("siteSettings")
        .take(2)
        .then((rows) => one(rows))
    if (cache) cache.settings = settingsRead
    const [[page, pageState], localeStates, settings] = await Promise.all([
      pageAndState,
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .take(2),
      settingsRead,
    ])
    const localeState = one(localeStates)
    if (
      !page ||
      !isActiveContentType(page.pageType) ||
      !pageState ||
      pageState.lifecycleState !== "active" ||
      !settings?.homePageId ||
      (gate.kind === "public"
        ? !settings.enabledLocales?.includes(locale) ||
          // ADR-0037 amendment (2026-11-17): a content type switched to one
          // language is not public in any other language. Every public
          // reader passes this one condition. Only the question "hidden by
          // the switch?" (isPageHiddenInLocaleOrAncestry) skips it.
          (!gate.ignoreTranslationSwitch &&
            isHiddenByTranslationSwitch(
              settings,
              { pageId, pageType: page.pageType },
              locale
            ))
        : gate.locale !== locale) ||
      !localeState ||
      !localeState.hasCurrentSnapshot ||
      !localeState.currentSnapshotId ||
      localeState.currentPublishedAt === undefined ||
      localeState.currentReleaseId !== undefined
    ) {
      return null
    }
    const frozen = await verifyFrozenSnapshot(
      ctx,
      localeState.currentSnapshotId,
      {
        pageId,
        locale,
        generation: localeState.publicGeneration,
      },
      cache?.frozen
    )
    if (
      !frozen ||
      frozen.snapshot.publishedAt !== localeState.currentPublishedAt ||
      frozen.payload.page.pageType !== page.pageType ||
      !isActiveContentType(frozen.payload.page.pageType)
    )
      return null
    const path = payloadPath(frozen.payload)
    if (path !== (localeState.currentPath ?? null)) return null
    const isHome = settings.homePageId === pageId
    if (
      (isHome &&
        (frozen.payload.route.kind !== "routable" ||
          frozen.payload.route.canonicalPath !== "/" ||
          frozen.payload.route.ancestry.length !== 0 ||
          frozen.payload.shared.system.parentId !== undefined)) ||
      (!isHome && path === "/") ||
      isRoutableContentType(frozen.payload.page.pageType) !==
        (frozen.payload.route.kind === "routable")
    ) {
      return null
    }
    if (!(await frozenAncestryIsPublic(ctx, frozen, locale, visiting, gate, cache)))
      return null
    return {
      snapshotId: frozen.snapshot._id,
      ...withoutUnknownBlocks(frozen, locale),
      path,
    }
  } finally {
    visiting.delete(visitKey)
  }
}

/** Read and verify the complete selected immutable aggregate for Page+locale. */
export async function readCurrentSnapshotProjection(
  ctx: PublicationReadCtx,
  pageId: Doc<"pages">["_id"],
  locale: string,
  address?: AddressReadCache
): Promise<SnapshotPayload | null> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return null
  // F09 invariant: invalid language authority fails every public read closed.
  // An absent authority row is version 0 compatibility and reads as today.
  if ((await readSiteLanguageState(ctx)).kind === "invalid") return null
  return readCurrentSnapshotProjectionInner(
    ctx,
    pageId,
    locale,
    new Set(),
    {
      kind: "public",
    },
    address
      ? { current: new Map(), frozen: new Map(), pages: new Map(), address }
      : undefined
  )
}

export type PublicSnapshotProjectionReader = ((
  pageId: Doc<"pages">["_id"],
  locale: string
) => Promise<SnapshotPayload | null>) & {
  invalidate(pageId: Id<"pages">, locale: string): void
}

/**
 * `readCurrentSnapshotProjection` for a reader that verifies many Page+locale
 * aggregates in one query (sitemap children, C5a). Both authority gates are
 * read once: a Convex query reads one snapshot, so re-reading them per
 * projection returns the same answer. Null when either gate is closed, in
 * which case every projection would be null.
 */
export async function createPublicSnapshotProjectionReader(
  ctx: PublicationReadCtx,
  options: { ignoreTranslationSwitch?: boolean } = {}
): Promise<PublicSnapshotProjectionReader | null> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return null
  if ((await readSiteLanguageState(ctx)).kind === "invalid") return null
  const cache: ProjectionCache = {
    current: new Map(),
    frozen: new Map(),
    pages: new Map(),
  }
  const reader: PublicSnapshotProjectionReader = Object.assign(
    (pageId: Id<"pages">, locale: string) => readCachedSnapshotProjection(
      ctx, pageId, locale, new Set(),
      { kind: "public", ignoreTranslationSwitch: options.ignoreTranslationSwitch ? true : undefined },
      cache
    ),
    {
      invalidate(_pageId: Id<"pages">, _locale: string) {
        // Every current projection may depend on the changed page through
        // frozen ancestry. Drop the complete transaction-local dependency
        // graph; immutable projections are cheap to repopulate on demand.
        void _pageId; void _locale
        cache.current.clear()
        cache.frozen.clear()
        cache.pages.clear()
        cache.address?.clear()
        cache.settings = undefined
      },
    }
  )
  return reader
}

/**
 * ADR-0037 amendment (2026-11-17): true when a visitor must not see this page
 * in `locale` because of the translation switch: its own content type is
 * switched to another language, or the public reader hides it because an
 * ancestor in its current publication chain is. The public reader is the one
 * owner of that decision. The page is hidden by the switch exactly when the
 * public read returns nothing and the same read without the switch condition
 * returns the page. A genuinely missing translation fails both reads and
 * stays "missing". Draft parents are never consulted.
 */
export async function isPageHiddenInLocaleOrAncestry(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  locale: string
): Promise<boolean> {
  const settings = await ctx.db.query("siteSettings").first()
  if (!settings?.untranslatedContentTypes?.length) return false
  const page = await ctx.db.get("pages", pageId)
  if (!page) return false
  // The page's own type needs no snapshot: the publish guard refuses
  // translating it, so a switched type has none in the hidden language.
  if (
    isHiddenByTranslationSwitch(
      settings,
      { pageId, pageType: page.pageType },
      locale
    )
  )
    return true
  if (
    await readCurrentSnapshotProjectionInner(
      ctx,
      pageId,
      locale,
      new Set(),
      { kind: "public" }
    )
  )
    return false
  return (
    (await readCurrentSnapshotProjectionInner(ctx, pageId, locale, new Set(), {
      kind: "public",
      ignoreTranslationSwitch: true,
    })) !== null
  )
}

/**
 * The per-locale snapshot alternates of one Page (M05 C5, N11). Each entry
 * must pass the same current-snapshot and same-locale ancestry checks as the
 * public page reader. `noIndex` separates navigation from SEO alternates.
 */
export async function readPublicSnapshotLocaleAlternates(
  ctx: PublicationReadCtx,
  pageId: Id<"pages">,
  enabledLocales: readonly string[]
): Promise<Array<{ locale: string; path: string; noIndex: boolean }>> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return []
  if ((await readSiteLanguageState(ctx)).kind === "invalid") return []
  const alternates: Array<{ locale: string; path: string; noIndex: boolean }> =
    []
  for (const locale of enabledLocales) {
    const projection = await readCurrentSnapshotProjectionInner(
      ctx,
      pageId,
      locale,
      new Set(),
      { kind: "public" }
    )
    const page = projection?.publicPage
    if (
      !projection ||
      projection.path === null ||
      !page ||
      !isRoutableContentType(projection.payload.page.pageType)
    )
      continue
    alternates.push({
      locale,
      path: projection.path,
      noIndex: page.seo?.noIndex === true,
    })
  }
  return alternates
}

/**
 * Hidden-target projection (F09 invariant 17). Same verification as
 * `readCurrentSnapshotProjection`, with the enabled-locale check replaced by
 * "locale is the open transition's target". Public readers never call it.
 */
export async function readHiddenTargetSnapshotProjection(
  ctx: PublicationReadCtx,
  pageId: Doc<"pages">["_id"],
  locale: string
): Promise<SnapshotPayload | null> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return null
  const state = await readSiteLanguageState(ctx)
  if (state.kind !== "current") return null
  const transition = await readOpenTransition(ctx, state)
  if (
    !transition ||
    transition.targetLocale !== locale ||
    !PREPARABLE_TRANSITION_PHASES.has(transition.phase)
  ) {
    return null
  }
  return readCurrentSnapshotProjectionInner(ctx, pageId, locale, new Set(), {
    kind: "hidden_target",
    locale,
  })
}

export async function requireSnapshotAuthority(
  ctx: PublicationReadCtx
): Promise<void> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") {
    throw new ConvexError("PUBLISHED_SNAPSHOT_AUTHORITY_REQUIRED")
  }
}
