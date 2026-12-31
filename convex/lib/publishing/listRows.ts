import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { siteDateMoment } from "../../../lib/i18n/site-date"
import { TAGS_MAX } from "../blocks/primitives"
import { pathPrefixForContentType } from "../contentTypes/routing"
import type { ReferenceCard } from "../contentTypes/types"
import { projectAllFieldsReferenceCard, readFirstPublishedAt, readFrozenSnapshotProjection, type SnapshotPayload } from "./snapshots"

/** The place of an entry in the order of one tag, as `cmsListRows.positionKey` holds it. */
export function positionKey(tag: Pick<Doc<"cmsTags">, "orders">, pageType: string, pageId: Id<"pages">): number | null {
  const index = tag.orders.find((order) => order.pageType === pageType)?.pageIds.indexOf(pageId) ?? -1
  return index < 0 ? null : -(index + 1)
}

type ListRow = Omit<Doc<"cmsListRows">, "_id" | "_creationTime">

async function wantedRows(ctx: MutationCtx, pageId: Id<"pages">, locale: string, current?: SnapshotPayload | null): Promise<ListRow[]> {
  const [state, pageState] = await Promise.all([
    ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).unique(),
    ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique(),
  ])
  if (!state?.currentSnapshotId || pageState?.lifecycleState !== "active") return []
  const published = current?.snapshotId === state.currentSnapshotId ? current : await readFrozenSnapshotProjection(ctx, state.currentSnapshotId, pageId, locale)
  if (!published) return []
  const { pageType } = published.publicPage
  if (!pathPrefixForContentType(pageType, locale)) return []
  const card: ReferenceCard = projectAllFieldsReferenceCard(published)
  const featured = card.featured === true
  const firstPublished = (await readFirstPublishedAt(ctx, pageId, locale)) ?? published.publicPage.publishedAt!
  const timeZone = (await ctx.db.query("siteSettings").first())?.timezone
  const everyRow = { pageId, pageType, locale, featured, date: siteDateMoment(card.date, timeZone) ?? firstPublished, firstPublished }
  const tagIds = [...new Set((card.tagIds ?? []).map((id) => ctx.db.normalizeId("cmsTags", id)))].slice(0, TAGS_MAX)
  const tags = await Promise.all(tagIds.map((id) => (id ? ctx.db.get("cmsTags", id) : null)))
  return [
    { ...everyRow, tagId: null, positionKey: null },
    ...tags
      .filter((tag) => tag !== null)
      .map((tag) => ({ ...everyRow, tagId: tag._id, positionKey: featured ? positionKey(tag, pageType, pageId) : null })),
  ]
}

/**
 * The one writer of the rows of an entry in one language, called in each
 * mutation that changes its published version or its lifecycle. Rows exist only
 * while the language has a published version and the entry is active, also while
 * the language is still hidden: a list checks at reading what a visitor may see.
 * `current` is the published version when the caller has read it already.
 */
export async function syncListRows(ctx: MutationCtx, pageId: Id<"pages">, locale: string, current?: SnapshotPayload | null): Promise<void> {
  const wanted = new Map((await wantedRows(ctx, pageId, locale, current)).map((row) => [row.tagId, row]))
  // At most TAGS_MAX + 1: only this function adds rows.
  const stored = await ctx.db.query("cmsListRows").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).collect()
  for (const old of stored) {
    const row = wanted.get(old.tagId)
    wanted.delete(old.tagId)
    if (!row) await ctx.db.delete("cmsListRows", old._id)
    else if (old.featured !== row.featured || old.positionKey !== row.positionKey || old.date !== row.date || old.firstPublished !== row.firstPublished)
      await ctx.db.patch("cmsListRows", old._id, row)
  }
  for (const row of wanted.values()) await ctx.db.insert("cmsListRows", row)
}
