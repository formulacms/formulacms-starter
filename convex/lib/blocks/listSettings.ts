import { v, type Infer } from "convex/values"
import { imageField } from "./fields"

/**
 * A list in a block that posts fill. The setting stands beside the fields of
 * the block (`lists`), never among them: the rows that the owner wrote by hand
 * stay stored and come back when the setting goes. The rows that visitors see
 * are made when the page is drawn (`madeRowId`) and are never stored.
 */

/** What a place in a row can show. `address` is the link to the post. */
const postValue = v.union(
  v.literal("title"),
  v.literal("picture"),
  v.literal("date"),
  v.literal("shortText"),
  v.literal("firstTag"),
  v.literal("address"),
  v.literal("nothing")
)
export type PostValue = Infer<typeof postValue>

/**
 * One correction of the owner. `place` is the path of the field in the row:
 * "heading", or "price.amount" in a group. `fixed` is one text or one icon
 * for all rows. Only corrections are stored: every other place is worked out
 * again from the design of today, and a correction for a place that is gone
 * counts for nothing.
 */
export const listPlaceValidator = v.union(
  v.object({ place: v.string(), shows: postValue }),
  v.object({ place: v.string(), shows: v.literal("fixed"), value: v.string() })
)
export type ListPlace = Infer<typeof listPlaceValidator>

const everyList = {
  /** Which list: "items", or the path of a named list, such as "primary.cards". */
  list: v.string(),
  /** The content type that fills it. */
  pageType: v.string(),
  places: v.optional(v.array(listPlaceValidator)),
}

const automatic = {
  ...everyList,
  source: v.literal("automatic"),
  /** 1 to `LIST_POSTS_MAX`; for each page when `olderPages` is on. */
  count: v.number(),
  tagId: v.optional(v.id("cmsTags")),
}

export const listSettingValidator = v.union(
  v.object({
    ...automatic,
    /** Newest first: all posts, or only the featured ones. */
    show: v.union(v.literal("newest"), v.literal("featuredOnly")),
    /** Older posts have pages of their own, such as /blog/page/2. */
    olderPages: v.optional(v.boolean()),
  }),
  v.object({
    ...automatic,
    /**
     * The featured posts (in the order that the owner gave them in the tag of
     * this list, then the newest), and after them the others, newest first. One
     * ordered read, and each post stands once. Without a tag, the featured
     * posts are newest first. Without older pages.
     */
    show: v.literal("featuredFirst"),
  }),
  v.object({
    ...everyList,
    source: v.literal("picked"),
    /** In the order in which they stand in the list. */
    pageIds: v.array(v.id("pages")),
  })
)
export type ListSetting = Infer<typeof listSettingValidator>
export const listSettingsValidator = v.array(listSettingValidator)

export const LIST_POSTS_MAX = 12

/** One post as a list gets it. A block chooses what of it to show. */
export const listPostValidator = v.object({
  pageId: v.id("pages"),
  pageType: v.string(),
  title: v.string(),
  /** The whole address in this language, for code that writes its own link. */
  href: v.string(),
  picture: v.optional(imageField),
  /** The typed date ("2026-03-01"), else the moment of the first publication (ISO). */
  date: v.string(),
  shortText: v.optional(v.string()),
  /** The names of its tags in this language, in the order of the post, without hidden tags. */
  tags: v.array(v.string()),
})
export type ListPost = Infer<typeof listPostValidator>

/** One page of a list. "Newer" exists on each page after the first. */
export const listPostsPageValidator = v.object({
  posts: v.array(listPostValidator),
  hasOlder: v.boolean(),
})
export type ListPostsPage = Infer<typeof listPostsPageValidator>

const MADE_ROW = "post:"
/** The `itemId` of a row that was made from a post. */
export const madeRowId = (pageId: string) => `${MADE_ROW}${pageId}`
/** A made row is only for showing: it never enters a draft, and its empty places are not missing content. */
export const isMadeRow = (row: unknown): boolean =>
  !!row && typeof row === "object" && "itemId" in row && typeof row.itemId === "string" && row.itemId.startsWith(MADE_ROW)

function emptied(value: unknown, path: readonly string[]): unknown {
  const [name, ...rest] = path
  if (name === undefined) return Array.isArray(value) ? [] : value
  if (!value || typeof value !== "object" || Array.isArray(value) || !(name in value)) return value
  return { ...value, [name]: emptied((value as Record<string, unknown>)[name], rest) }
}

/**
 * The block without the rows by hand of each list that posts fill. Everything
 * that is public, and every check at Publish, looks at this block.
 */
export function withoutHandRows<B extends { lists?: ListSetting[] }>(block: B): B {
  return (block.lists ?? []).reduce((shown, { list }) => emptied(shown, list.split(".")) as B, block)
}
