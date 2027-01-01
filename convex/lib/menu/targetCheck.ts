import { ConvexError } from "convex/values"
import type { QueryCtx } from "../../_generated/server"
import { mapCanonicalMenuTargets, panelSections, type MenuImage, type NavItem } from "../menu"
import {
  MEDIA_TRASHED,
  assertMediaNotTrashed,
  collectMediaReferences,
  mediaAliasesByStorageId,
  resolveMediaReference,
  type CollectedMediaReference,
} from "../mediaReferences"
import type { Id } from "../../_generated/dataModel"
import type { StoredBlock } from "../blocks/keptFields"
import { isRoutableContentType } from "../contentTypes/routing"
import { collectDocumentReferences, collectPublicationPageLinks } from "../documentReferences"
import { collectRichTextImages, resolveRichTextImages } from "../media/richTextImages"
import { readPagePurgeMarker } from "../publishing/pagePurge"
import { readPublicationAuthority } from "../publishing/snapshots"
import { panelPage } from "./references"

/** A page that a menu may newly name: a draft too, but none that is archived, trashed or going away. */
async function isPageAvailable(
  ctx: QueryCtx,
  authority: Awaited<ReturnType<typeof readPublicationAuthority>>,
  pageId: Id<"pages">,
  /** A related entry needs no address of its own, and a link does. */
  needsAddress = true
): Promise<boolean> {
  const [page, purge, states] = await Promise.all([
    ctx.db.get("pages", pageId),
    readPagePurgeMarker(ctx, pageId),
    authority === "snapshot_active"
      ? ctx.db
          .query("pagePublicationPageStates")
          .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
          .take(2)
      : Promise.resolve([]),
  ])
  return !(
    !page ||
    page.deletedAt !== undefined ||
    purge ||
    (needsAddress && !isRoutableContentType(page.pageType)) ||
    authority === "invalid" ||
    (authority === "snapshot_active"
      ? states.length !== 1 || states[0]!.lifecycleState !== "active"
      : page.status === "archived")
  )
}

/** Admission follows target-owning node IDs; moving an archived link retains it. */
export async function assertNewMenuTargetsAvailable(
  ctx: QueryCtx,
  previous: readonly NavItem[],
  next: readonly NavItem[]
): Promise<void> {
  const oldTargets = new Map<string, Id<"pages">>()
  mapCanonicalMenuTargets(previous, (target, _path, nodeId) => {
    if (target.type === "internal") oldTargets.set(nodeId, target.pageId)
    return target
  })
  const pageIds = new Set<Id<"pages">>()
  mapCanonicalMenuTargets(next, (target, _path, nodeId) => {
    if (target.type === "internal" && oldTargets.get(nodeId) !== target.pageId) {
      pageIds.add(target.pageId)
    }
    return target
  })
  if (!pageIds.size) return
  const authority = await readPublicationAuthority(ctx)
  for (const pageId of pageIds) {
    if (!(await isPageAvailable(ctx, authority, pageId)))
      throw new ConvexError({ code: "MENU_TARGET_UNAVAILABLE" })
  }
}

function imagesByNode(nav: readonly NavItem[]): Map<string, MenuImage> {
  const images = new Map<string, MenuImage>()
  for (const item of nav) {
    for (const { section } of panelSections(item.panel)) {
      if (section.kind === "featured" && section.image)
        images.set(section.id, section.image)
    }
  }
  return images
}

/** Like target admission, image admission follows stable node IDs. */
export async function assertNewMenuImagesAvailable(
  ctx: QueryCtx,
  previous: readonly NavItem[],
  next: readonly NavItem[]
): Promise<void> {
  const oldImages = imagesByNode(previous)
  for (const [nodeId, image] of imagesByNode(next)) {
    const old = oldImages.get(nodeId)
    if (old && old.storageId === image.storageId && old.url === image.url) continue
    const url = image.url
    const aliases = image.storageId
      ? await mediaAliasesByStorageId(ctx, image.storageId)
      : url
        ? await ctx.db.query("media")
            .withIndex("by_url", (q) => q.eq("url", url))
            .take(10)
        : []
    // Unregistered URLs are external images. Existing trash is never admitted.
    const media = aliases.find((row) => row.deletedAt === undefined) ?? aliases[0]
    if (image.storageId && !media)
      throw new ConvexError("PUBLICATION_MEDIA_REFERENCE_MISSING")
    if (media) assertMediaNotTrashed(media)
  }
}

type Refusal = "MENU_TARGET_UNAVAILABLE" | "MENU_IMAGE_UNAVAILABLE" | typeof MEDIA_TRASHED

async function pictureRefusal(ctx: QueryCtx, ref: CollectedMediaReference): Promise<Refusal | null> {
  const found = await resolveMediaReference(ctx, ref)
  const media = found && (await ctx.db.get("media", found.mediaId))
  if (!media || (ref.storageId && ref.storageId !== media.storageId)) return "MENU_IMAGE_UNAVAILABLE"
  if (media.deletedAt !== undefined) return MEDIA_TRASHED
  return (await ctx.db.system.get("_storage", media.storageId)) ? null : "MENU_IMAGE_UNAVAILABLE"
}

/** Each page and library picture that a block names, read as pages read theirs, with the check that a new one must pass. */
function blockReferences(block: StoredBlock, locale: string) {
  // A block that is turned off counts, as a link of the menu that is turned off does. So do the rows by hand of a list
  // that posts fill: they stay stored and come back.
  const page = panelPage({ [locale]: [{ ...block, enabled: true, lists: undefined }] })
  const pageRefusal = async (ctx: QueryCtx, targetId: string, needsAddress: boolean): Promise<Refusal | null> => {
    // A link in a text holds its page as plain text, so it can be no id.
    const id = ctx.db.normalizeId("pages", targetId)
    return id && (await isPageAvailable(ctx, await readPublicationAuthority(ctx), id, needsAddress))
      ? null
      : "MENU_TARGET_UNAVAILABLE"
  }
  return [
    ...collectPublicationPageLinks(page).map(({ targetId }) => ({
      key: `link ${targetId}`,
      refusal: (ctx: QueryCtx) => pageRefusal(ctx, targetId, true),
    })),
    ...collectDocumentReferences(page).map(({ targetId }) => ({
      key: `relation ${targetId}`,
      refusal: (ctx: QueryCtx) => pageRefusal(ctx, targetId, false),
    })),
    ...collectMediaReferences(page).map((ref) => ({
      key: `picture ${ref.storageId ?? ref.mediaId}`,
      refusal: (ctx: QueryCtx) => pictureRefusal(ctx, ref),
    })),
    ...collectRichTextImages(page).map((image) => ({
      key: `text picture ${image.src}`,
      refusal: (ctx: QueryCtx): Promise<Refusal | null> =>
        resolveRichTextImages(ctx, [image], { strict: true }).then(() => null, (error: unknown) => {
          if (!(error instanceof ConvexError)) throw error
          return error.data === MEDIA_TRASHED ? MEDIA_TRASHED : "MENU_IMAGE_UNAVAILABLE"
        }),
    })),
  ]
}

/**
 * The same admission for the blocks of a panel, in the language that is saved.
 * It follows the ID of the block: what the stored block names already is kept,
 * also when the block moves. A duplicate has a new ID, so it is checked.
 */
export async function assertNewBlockReferencesAvailable(
  ctx: QueryCtx,
  itemId: string,
  previous: readonly StoredBlock[],
  next: readonly StoredBlock[],
  locale: string
): Promise<void> {
  const before = new Map(previous.map((block) => [block.id, block]))
  for (const block of next) {
    const stored = before.get(block.id)
    const checked = new Set(stored && blockReferences(stored, locale).map(({ key }) => key))
    for (const { key, refusal } of blockReferences(block, locale)) {
      if (checked.has(key)) continue
      checked.add(key)
      const code = await refusal(ctx)
      if (code) throw new ConvexError({ code, itemId, blockId: block.id, blockType: block.type })
    }
  }
}
