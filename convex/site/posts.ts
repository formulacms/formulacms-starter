import type { Id } from "../_generated/dataModel"
import type { QueryCtx } from "../_generated/server"
import { assertCounts, createListPostReader, readListPage } from "../cms/listRows"
import { LIST_POSTS_MAX, type ListPost } from "../lib/blocks/listSettings"
import type { PageType } from "../lib/pages/types"

/**
 * For the queries that a site owner writes. Updates keep this name and these
 * options. It gives what a visitor may see, in one language, newest first.
 */
export type ReadPosts = {
  /** The content type, such as "post". */
  type: string
  locale: string
  /** 1 to 12, like a list. */
  count: number
} & (
  | {
      /** Entries that share a tag with this one, without this one. Hidden tags do not count. */
      sameTagsAs: Id<"pages">
    }
  | {
      sameTagsAs?: undefined
      tagId?: Id<"cmsTags">
      show?: "newest" | "featuredFirst" | "featuredOnly"
    }
)

export async function readPosts(ctx: QueryCtx, options: ReadPosts): Promise<ListPost[]> {
  const { type, locale, count } = options
  if (options.sameTagsAs === undefined) {
    const { tagId, show = "newest" } = options
    return (await readListPage(ctx, { list: "items", source: "automatic", pageType: type, count, show, tagId }, locale)).posts
  }
  assertCounts(count)
  const pageId = options.sameTagsAs
  const read = await createListPostReader(ctx, type, locale)
  if (!read) return []
  // One row for each tag of the entry.
  const own = await ctx.db.query("cmsListRows").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).collect()
  const tags = await Promise.all(own.map(({ tagId }) => (tagId ? ctx.db.get("cmsTags", tagId) : null)))
  const rows = await Promise.all(tags.map((tag) =>
    tag && !tag.hidden
      ? ctx.db.query("cmsListRows")
          .withIndex("by_locale_and_pageType_and_tagId_and_date_and_firstPublished", (q) =>
            q.eq("locale", locale).eq("pageType", type as PageType).eq("tagId", tag._id))
          .order("desc")
          .take(LIST_POSTS_MAX + 1)
      : []))
  const newest = rows.flat().sort((a, b) => b.date - a.date || b.firstPublished - a.firstPublished)
  const posts: ListPost[] = []
  for (const id of new Set(newest.map((row) => row.pageId))) {
    if (posts.length >= count) break
    const post = id === pageId ? null : await read(id)
    if (post) posts.push(post)
  }
  return posts
}
