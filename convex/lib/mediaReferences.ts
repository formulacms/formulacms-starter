import { ConvexError } from "convex/values"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import type { MutationCtx, QueryCtx } from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import { type Primitive, type Block } from "./blocks"
import { isUploadedIconValue } from "./blocks/primitives"
import { type LeafVisit, walkFieldMap, walkValue } from "./blocks/walk"
import { currentPage, hasBlockBody } from "./pages/blockBodyContent"
import { contentTypeDefs } from "./contentTypes"
import type { ContentTypeDescriptor } from "./contentTypes/types"

export type MediaReferenceSource =
  "block-image" | "block-media-link" | "card-image" | "descriptor-image"

export type CollectedMediaReference = {
  icon?: boolean
  mediaId?: Id<"media">
  storageId?: Id<"_storage">
  locale?: string
  path: string
  source: MediaReferenceSource
}

export type ResolvedMediaReference = {
  mediaId: Id<"media">
  storageId: Id<"_storage">
  locale?: string
  path: string
  source: MediaReferenceSource
}

function mediaLikeValue(value: unknown):
  | {
      mediaId?: Id<"media">
      storageId?: Id<"_storage">
    }
  | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined
  }
  const maybe = value as { mediaId?: Id<"media">; storageId?: Id<"_storage"> }
  if (!maybe.mediaId && !maybe.storageId) return undefined
  return maybe
}

/** Primary fields, named lists, items and descriptor fields retain the same leaves. */
function mediaLeafValue(leaf: LeafVisit) {
  if (leaf.def.kind === "icon")
    return isUploadedIconValue(leaf.value) ? { storageId: leaf.value.storageId, icon: true } : undefined
  if (leaf.def.kind !== "image" && leaf.def.kind !== "link") return undefined
  return mediaLikeValue(leaf.value)
}

/** One field leaf of a page, with the locale and path the reference rows use. */
export type PageLeaf = {
  leaf: LeafVisit
  path: string
} & (
  | { area: "descriptor"; locale?: string }
  | { area: "block"; locale: string; block: Block; fieldPath: string }
)

/** The descriptor field maps the page walkers read, keyed by content type.
 * Tests pass an inline map; production reads the registry. */
export type DescriptorFieldMaps = Record<
  string,
  Pick<ContentTypeDescriptor, "sharedFields" | "localizedFields">
>

/**
 * Walk every field leaf of a page in the order the reference writers rely on:
 * descriptor shared fields, descriptor localized fields per locale, then block
 * primary and item fields. Image/link collection and rich-text image
 * collection share this walk so their paths cannot drift apart.
 */
export function visitPageLeaves(
  page: Doc<"pages">,
  visit: (entry: PageLeaf) => void,
  {
    enabledBlocksOnly = false,
    defs = contentTypeDefs,
  }: { enabledBlocksOnly?: boolean; defs?: DescriptorFieldMaps } = {}
): void {
  // Descriptor field-map walk. Runs on EVERY arm, including
  // pure-form (`blockBody: false`) types like testimonial whose descriptor-
  // level `image()` fields (e.g. `personImage`) are the first non-card,
  // non-block image source in the system. Unknown pageType silently no-ops,
  // matching the doc-refs scanner + search extractor fallthrough. No
  // `publicFieldsOf` gate — media references track storage usage / GC /
  // deletion; admin-only media still needs a reference row so it isn't
  // orphan-swept.
  const descriptor = defs[page.pageType]
  if (descriptor) {
    const sharedFields = descriptor.sharedFields as Record<string, Primitive>
    walkFieldMap(
      sharedFields,
      page as unknown as Record<string, unknown>,
      (leaf) => visit({ leaf, path: leaf.path, area: "descriptor" })
    )

    const localizedFields = descriptor.localizedFields as Record<
      string,
      Primitive
    >
    for (const [locale, localeContent] of Object.entries(page.content ?? {})) {
      walkFieldMap(
        localizedFields,
        localeContent as unknown as Record<string, unknown>,
        (leaf) =>
          visit({
            leaf,
            locale,
            path: `content.${locale}.${leaf.path}`,
            area: "descriptor",
          })
      )
    }
  }

  // Pure-form arms (`blockBody: false`) have no block canvas — skip the
  // block walk. Card-image + descriptor references still apply.
  const current = currentPage(page)
  if (!hasBlockBody(current)) return

  for (const [locale, localeContent] of Object.entries(current.content ?? {})) {
    const blocks = localeContent.blocks ?? []
    blocks.forEach((block: Block, blockIndex: number) => {
      if (enabledBlocksOnly && !readBlock(block).enabled) return
      const def = readBlockDefinition(readBlock(block).type)
      if (!def) return

      const visitBlockLeaf = (leaf: LeafVisit, fieldPath: string) =>
        visit({
          leaf,
          locale,
          block,
          fieldPath,
          path: `content.${locale}.blocks[${blockIndex}].${fieldPath}`,
          area: "block",
        })

      walkValue(def.primary, readBlock(block).primary, (leaf) =>
        visitBlockLeaf(leaf, `primary.${leaf.path}`)
      )
      if (!def.items || !("items" in block)) return
      walkValue(def.items as Primitive, readBlock(block).items, (leaf) =>
        visitBlockLeaf(leaf, `items${leaf.path}`)
      )
    })
  }
}

export function collectMediaReferences(
  page: Doc<"pages">,
  defs: DescriptorFieldMaps = contentTypeDefs
): CollectedMediaReference[] {
  const refs: CollectedMediaReference[] = []
  if (page.cardImageMediaId) {
    refs.push({
      mediaId: page.cardImageMediaId,
      path: "cardImageMediaId",
      source: "card-image",
    })
  }
  // Descriptor media links use the existing block-media-link discriminator;
  // their path identifies the descriptor field.
  visitPageLeaves(page, ({ leaf, locale, path, area }) => {
    const media = mediaLeafValue(leaf)
    if (!media) return
    refs.push({
      ...media,
      ...(locale === undefined ? {} : { locale }),
      path,
      source:
        leaf.def.kind === "link"
          ? "block-media-link"
          : area === "descriptor"
            ? "descriptor-image"
            : "block-image",
    })
  }, { defs })
  return refs
}

async function mediaByStorageId(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">
): Promise<Doc<"media"> | null> {
  const aliases = await mediaAliasesByStorageId(ctx, storageId)
  return aliases.find((media) => media.deletedAt === undefined) ?? aliases[0] ?? null
}

export async function resolveMediaReference(
  ctx: QueryCtx | MutationCtx,
  ref: CollectedMediaReference
): Promise<ResolvedMediaReference | null> {
  if (ref.mediaId) {
    const media = await ctx.db.get("media", ref.mediaId)
    if (!media) return null
    return {
      mediaId: media._id,
      storageId: media.storageId,
      locale: ref.locale,
      path: ref.path,
      source: ref.source,
    }
  }

  if (!ref.storageId) return null
  const media = ref.icon
    ? (await iconMediaByStorageId(ctx, ref.storageId)) ?? await mediaByStorageId(ctx, ref.storageId)
    : await mediaByStorageId(ctx, ref.storageId)
  if (!media) return null
  return {
    mediaId: media._id,
    storageId: media.storageId,
    locale: ref.locale,
    path: ref.path,
    source: ref.source,
  }
}

function referenceKey(ref: ResolvedMediaReference): string {
  return [
    ref.mediaId,
    ref.storageId,
    ref.locale ?? "",
    ref.path,
    ref.source,
  ].join("\0")
}

export async function clearMediaReferencesForPage(
  ctx: MutationCtx,
  pageId: Id<"pages">
): Promise<void> {
  const existing = await ctx.db
    .query("mediaReferences")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
    .take(1000)
  await Promise.all(existing.map((ref) => ctx.db.delete("mediaReferences", ref._id)))
}

export async function refreshMediaReferencesForPage(
  ctx: MutationCtx,
  page: Doc<"pages">
): Promise<void> {
  await clearMediaReferencesForPage(ctx, page._id)

  const now = Date.now()
  const resolved = await Promise.all(
    collectMediaReferences(page).map((ref) => resolveMediaReference(ctx, ref))
  )
  const seen = new Set<string>()
  const toInsert: Array<{
    mediaId: Id<"media">
    storageId: Id<"_storage">
    pageId: Id<"pages">
    locale: NonNullable<(typeof resolved)[number]>["locale"]
    path: string
    source: NonNullable<(typeof resolved)[number]>["source"]
    updatedAt: number
  }> = []
  for (const ref of resolved) {
    if (!ref) continue
    const key = referenceKey(ref)
    if (seen.has(key)) continue
    seen.add(key)
    toInsert.push({
      mediaId: ref.mediaId,
      storageId: ref.storageId,
      pageId: page._id,
      locale: ref.locale,
      path: ref.path,
      source: ref.source,
      updatedAt: now,
    })
  }
  await Promise.all(
    toInsert.map((row) => ctx.db.insert("mediaReferences", row))
  )
}

export const MEDIA_TRASHED = "MEDIA_TRASHED"

/** A stored file may have several library aliases. Prefer a live one. */
export async function mediaAliasesByStorageId(
  ctx: QueryCtx,
  storageId: Id<"_storage">
): Promise<Doc<"media">[]> {
  return ctx.db
    .query("media")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .take(10)
}

/** Icons prefer the live Icon alias; Image fallback keeps Q3 values reachable. */
export async function iconMediaByStorageId(
  ctx: QueryCtx,
  storageId: Id<"_storage">,
  allowImageFallback = true
): Promise<Doc<"media"> | null> {
  const aliases = await mediaAliasesByStorageId(ctx, storageId)
  return aliases.find((media) => media.deletedAt === undefined && media.kind === "icon")
    ?? (allowImageFallback ? aliases.find((media) => media.deletedAt === undefined) : null) ?? null
}

export async function liveMediaByStorageId(
  ctx: QueryCtx,
  storageId: Id<"_storage">
): Promise<Doc<"media"> | null> {
  const aliases = await mediaAliasesByStorageId(ctx, storageId)
  return aliases.find((media) => media.deletedAt === undefined) ?? null
}

export function assertMediaNotTrashed(media: Doc<"media">): void {
  if (media.deletedAt !== undefined) throw new ConvexError(MEDIA_TRASHED)
}

/** Public URLs require a live library row and its stored file. */
export async function publicMediaUrl(
  ctx: QueryCtx,
  ref: { mediaId?: Id<"media">; storageId?: Id<"_storage"> }
): Promise<string | null> {
  const media = ref.mediaId
    ? await ctx.db.get("media", ref.mediaId)
    : ref.storageId
      ? await liveMediaByStorageId(ctx, ref.storageId)
      : null
  if (
    !media ||
    media.deletedAt !== undefined ||
    (ref.storageId !== undefined && media.storageId !== ref.storageId)
  )
    return null
  return ctx.storage.getUrl(media.storageId)
}

export async function publicMediaUrls(
  ctx: QueryCtx,
  storageIds: readonly Id<"_storage">[]
): Promise<Record<string, string | null>> {
  return Object.fromEntries(
    await Promise.all(
      [...new Set(storageIds)].map(async (storageId) =>
        [storageId, await publicMediaUrl(ctx, { storageId })] as const
      )
    )
  )
}
