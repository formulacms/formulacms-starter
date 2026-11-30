import { ConvexError } from "convex/values"
import type { QueryCtx } from "../../_generated/server"
import { mapCanonicalMenuTargets, panelSections, type MenuImage, type NavItem } from "../menu"
import { assertMediaNotTrashed, mediaAliasesByStorageId } from "../mediaReferences"
import type { Id } from "../../_generated/dataModel"
import { isRoutableContentType } from "../contentTypes/routing"
import { readPagePurgeMarker } from "../publishing/pagePurge"
import { readPublicationAuthority } from "../publishing/snapshots"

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
    if (
      !page ||
      page.deletedAt !== undefined ||
      purge ||
      !isRoutableContentType(page.pageType) ||
      authority === "invalid" ||
      (authority === "snapshot_active"
        ? states.length !== 1 || states[0]!.lifecycleState !== "active"
        : page.status === "archived")
    ) {
      throw new ConvexError({ code: "MENU_TARGET_UNAVAILABLE" })
    }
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
