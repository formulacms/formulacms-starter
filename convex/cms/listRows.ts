import { ConvexError, v } from "convex/values"
import { siteDateMoment } from "../../lib/i18n/site-date"
import type { Doc, Id } from "../_generated/dataModel"
import { query, type QueryCtx } from "../_generated/server"
import { listPostsPageValidator, listSettingValidator, LIST_POSTS_MAX, type ListPost, type ListPostsPage, type ListSetting } from "../lib/blocks/listSettings"
import { imagePrimitive } from "../lib/blocks/fields"
import { isPrimitiveValueEmpty } from "../lib/blocks/primitives"
import { pathPrefixForContentType } from "../lib/contentTypes/routing"
import { assertPublicLanguageVersion } from "../lib/language/state"
import type { PageType } from "../lib/pages/types"
import { createPublicSnapshotProjectionReader, projectSnapshotListCard, readFirstPublishedAt, type SnapshotPayload } from "../lib/publishing/snapshots"
import { isTypeHiddenByTranslationSwitch } from "../lib/publishing/translationSwitch"
import { getLocaleConfig, prefixedSnapshotPath, sitemapReadBudgetCrossed } from "./pages"

/** The most rows that one page of older posts passes by. */
const ROWS_MAX = 8000

/**
 * Turns page ids into posts for visitors, in one language: null for one that a
 * visitor may not see. Null as a whole when the site or the type is not public
 * in this language, so a list then reads no row.
 */
export async function createListPostReader(ctx: QueryCtx, pageType: string, locale: string) {
  const [cfg, settings, project] = await Promise.all([getLocaleConfig(ctx), ctx.db.query("siteSettings").first(), createPublicSnapshotProjectionReader(ctx)])
  if (!project || !cfg.enabledLocales.includes(locale) || !pathPrefixForContentType(pageType, locale)) return null
  if (isTypeHiddenByTranslationSwitch(settings, pageType, locale)) return null
  const tagRows = new Map<string, Promise<Doc<"cmsTags"> | null>>()
  const tagRow = (tagId: Id<"cmsTags">) => {
    const id = ctx.db.normalizeId("cmsTags", tagId)
    if (!id) return null
    const row = tagRows.get(id) ?? ctx.db.get("cmsTags", id)
    tagRows.set(id, row)
    return row
  }
  const listPost = async (projection: SnapshotPayload): Promise<ListPost | null> => {
    const { _id: pageId, publishedAt } = projection.publicPage
    const card = projectSnapshotListCard(projection)
    const href = prefixedSnapshotPath(projection.path, locale, cfg.defaultLocale)
    if (!card || href === null) return null
    const date = siteDateMoment(card.date) === undefined ? undefined : card.date
    const tags = await Promise.all((card.tagIds ?? []).map(tagRow))
    return {
      pageId,
      pageType,
      title: card.title,
      href,
      ...(isPrimitiveValueEmpty(imagePrimitive, card.picture) ? {} : { picture: card.picture }),
      date: date ?? new Date((await readFirstPublishedAt(ctx, pageId, locale)) ?? publishedAt!).toISOString(),
      ...(card.shortText?.trim() ? { shortText: card.shortText } : {}),
      tags: tags.flatMap((tag) => (tag && !tag.hidden ? [tag.names[locale] ?? tag.firstName] : [])),
    }
  }
  return async (pageId: Id<"pages">): Promise<ListPost | null> => {
    const projection = await project(pageId, locale)
    return projection?.publicPage.pageType === pageType ? listPost(projection) : null
  }
}

export function assertCounts(count: number, page = 1) {
  if (!Number.isInteger(count) || count < 1 || count > LIST_POSTS_MAX) throw new ConvexError(`A list shows 1 to ${LIST_POSTS_MAX} posts`)
  if (!Number.isInteger(page) || page < 1) throw new ConvexError("The first page of a list is page 1")
}

/** The rows of an automatic list, in the order of its setting: one read of one index. */
function rowsOf(ctx: QueryCtx, setting: Extract<ListSetting, { source: "automatic" }>, locale: string) {
  const pageType = setting.pageType as PageType
  const tagId = setting.tagId ?? null
  const rows = ctx.db.query("cmsListRows")
  if (setting.show === "newest")
    return rows
      .withIndex("by_locale_and_pageType_and_tagId_and_date_and_firstPublished", (q) => q.eq("locale", locale).eq("pageType", pageType).eq("tagId", tagId))
      .order("desc")
  return rows
    .withIndex("by_locale_pageType_tagId_featured_position_date_firstPublished", (q) => {
      const all = q.eq("locale", locale).eq("pageType", pageType).eq("tagId", tagId)
      return setting.show === "featuredOnly" ? all.eq("featured", true) : all
    })
    .order("desc")
}

/** One page of a list. The preview, the public page and `readPosts` all read here. */
export async function readListPage(ctx: QueryCtx, setting: ListSetting, locale: string, page = 1): Promise<ListPostsPage> {
  assertCounts(setting.source === "automatic" ? setting.count : 1, page)
  const nothing = { posts: [], hasOlder: false }
  const read = await createListPostReader(ctx, setting.pageType, locale)
  if (!read) return nothing
  const older = setting.source === "automatic" && setting.show !== "featuredFirst" && setting.olderPages === true
  if (page > 1 && !older) return nothing

  // Pages of older posts are fixed slices, so no post stands on two pages. A
  // post that visitors may not see now leaves its slice shorter.
  if (older) {
    const last = page * setting.count
    if (last >= ROWS_MAX) return nothing
    const rows = await rowsOf(ctx, setting, locale).take(last + 1)
    const posts = await Promise.all(rows.slice(last - setting.count, last).map((row) => read(row.pageId)))
    return { posts: posts.filter((post) => post !== null), hasOlder: rows.length > last }
  }

  const posts: ListPost[] = []
  const add = async (pageId: Id<"pages">) => {
    const post = await read(pageId)
    if (post) posts.push(post)
  }
  if (setting.source === "picked") {
    for (const pageId of setting.pageIds) {
      if (await sitemapReadBudgetCrossed(ctx)) break
      await add(pageId)
    }
    return { posts, hasOlder: false }
  }
  for await (const row of rowsOf(ctx, setting, locale)) {
    await add(row.pageId)
    if (posts.length === setting.count || (await sitemapReadBudgetCrossed(ctx))) break
  }
  return { posts, hasOlder: false }
}

/**
 * The posts of one list, in the order of its setting, in one language. Public: only what a
 * visitor may see. It takes the setting itself, so a preview can ask for a
 * choice that is not saved yet. `page` starts at 1.
 */
export const postsForList = query({
  args: {
    setting: listSettingValidator,
    locale: v.string(),
    languageVersion: v.number(),
    page: v.optional(v.number()),
  },
  returns: listPostsPageValidator,
  handler: async (ctx, { setting, locale, languageVersion, page }) => {
    await assertPublicLanguageVersion(ctx, languageVersion)
    return readListPage(ctx, setting, locale, page)
  },
})
