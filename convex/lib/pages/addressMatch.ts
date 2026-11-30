import type { Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import {
  readCurrentSnapshotProjection,
  readLiveAddressRows,
  readPublicationAuthority,
  type AddressReadCache,
} from "../publishing/snapshots"

/** undefined means free; null means inconsistent/unavailable (never fall through). */
export async function readCurrentPublishedAddress(
  ctx: QueryCtx,
  { locale, path }: { locale: string; path: string },
  cache: AddressReadCache = new Map()
) {
  const rows = await readLiveAddressRows(ctx, locale, path, cache)
  if (!rows || rows.length > 1) return null
  if (rows.length === 0) return undefined
  const state = rows[0]!
  const projection = await readCurrentSnapshotProjection(
    ctx, state.pageId, locale, cache
  )
  if (
    !projection || projection.path !== path ||
    !state.hasCurrentSnapshot || !state.currentSnapshotId
  ) {
    return null
  }
  return {
    pageId: state.pageId,
    snapshotId: state.currentSnapshotId,
    publicGeneration: state.publicGeneration,
  }
}

/** Exact CURRENT unprefixed address only; historical routes never match. */
export async function matchPublishedPageAddress(
  ctx: QueryCtx,
  { locale, path }: { locale: string; path: string }
): Promise<Id<"pages"> | null> {
  if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return null
  if (path === "/") {
    const settings = await ctx.db.query("siteSettings").first()
    if (settings?.homePageId) {
      const home = await readCurrentSnapshotProjection(ctx, settings.homePageId, locale)
      if (home?.path) return settings.homePageId
    }
  }
  return (await readCurrentPublishedAddress(ctx, { locale, path }))?.pageId ?? null
}
