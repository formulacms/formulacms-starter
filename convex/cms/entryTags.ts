import { ConvexError, v } from "convex/values"
import { SUPPORTED_LOCALES } from "../../lib/i18n/config"
import { internal } from "../_generated/api"
import type { Doc, Id } from "../_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server"
import { requireOperationAccess } from "../lib/access/policy"
import { isActiveContentType } from "../lib/contentTypes"
import { assertIdBatchSize, type PageType } from "../lib/pages/types"
import { positionKey } from "../lib/publishing/listRows"

/**
 * Tags of posts and of other entries. A post stores the id, never the word, so
 * a new name changes no post. The tags of pictures are another list
 * (`cms/tags.ts`).
 */

/** A site has at most so many tags: each new word is compared with all of them. */
const TAGS_MAX = 500
const NAME_MAX = 60
const SUGGESTIONS_MAX = 10

const allTags = (ctx: QueryCtx) => ctx.db.query("cmsTags").take(TAGS_MAX)

/** The word as the owner typed it, with its accents and digits, without extra spaces. */
function tidy(name: string): string {
  const word = name.normalize("NFC").trim().replace(/\s+/g, " ")
  if (word.length > NAME_MAX) throw new ConvexError("ENTRY_TAG_NAME_TOO_LONG")
  return word
}

const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const wordsOf = (tag: Doc<"cmsTags">) => [tag.firstName, ...Object.values(tag.names)]
const nameIn = (tag: Doc<"cmsTags">, locale: string) => tag.names[locale] ?? tag.firstName
/** For the suggestions only: "evenements" also finds "Événements". */
const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

async function requireTag(ctx: QueryCtx, tagId: Id<"cmsTags">): Promise<Doc<"cmsTags">> {
  const tag = await ctx.db.get("cmsTags", tagId)
  if (!tag) throw new ConvexError("ENTRY_TAG_MISSING")
  return tag
}

/** Names and places are on public pages, so all of them are made again. */
const refreshPublicPages = (ctx: MutationCtx) => ctx.scheduler.runAfter(0, internal.cms.revalidate.revalidateSettings, {})

/** The tags with these words, in their order, also when nobody uses them yet. The same word gives the same tag. One refused word makes none. */
export const ensure = mutation({
  args: { names: v.array(v.string()), locale: v.string() },
  returns: v.array(v.id("cmsTags")),
  handler: async (ctx, { names }): Promise<Id<"cmsTags">[]> => {
    await requireOperationAccess(ctx)
    const tags = (await allTags(ctx)).map((tag) => ({ id: tag._id, words: wordsOf(tag) }))
    const ids: Id<"cmsTags">[] = []
    for (const name of names) {
      const firstName = tidy(name)
      if (!firstName) throw new ConvexError("ENTRY_TAG_NAME_REQUIRED")
      let id = tags.find(({ words }) => words.some((word) => sameWord(word, firstName)))?.id
      if (!id) {
        if (tags.length === TAGS_MAX) throw new ConvexError("ENTRY_TAGS_LIMIT")
        id = await ctx.db.insert("cmsTags", { firstName, names: {}, hidden: false, orders: [], createdAt: Date.now() })
        tags.push({ id, words: [firstName] })
      }
      ids.push(id)
    }
    return ids
  },
})

/** The name in one language. An empty name takes it away: the first name then shows. */
export const setName = mutation({
  args: { tagId: v.id("cmsTags"), locale: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { tagId, locale, name }) => {
    await requireOperationAccess(ctx)
    const tag = await requireTag(ctx, tagId)
    if (!SUPPORTED_LOCALES.some((known) => known === locale)) throw new ConvexError("ENTRY_TAG_LANGUAGE_UNKNOWN")
    const word = tidy(name)
    if (word === (tag.names[locale] ?? "")) return null
    if (word && (await allTags(ctx)).some((other) => other._id !== tagId && wordsOf(other).some((used) => sameWord(used, word))))
      throw new ConvexError("ENTRY_TAG_NAME_TAKEN")
    const { [locale]: _old, ...others } = tag.names
    await ctx.db.patch("cmsTags", tagId, { names: word ? { ...others, [locale]: word } : others })
    await refreshPublicPages(ctx)
    return null
  },
})

/**
 * A hidden tag chooses entries for a list, but visitors never get its name:
 * not on a card, not on the page of the entry, not from `publicNames`.
 */
export const setHidden = mutation({
  args: { tagId: v.id("cmsTags"), hidden: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { tagId, hidden }) => {
    await requireOperationAccess(ctx)
    if ((await requireTag(ctx, tagId)).hidden === hidden) return null
    await ctx.db.patch("cmsTags", tagId, { hidden })
    await refreshPublicPages(ctx)
    return null
  },
})

const rowsOfPage = (ctx: QueryCtx, pageId: Id<"pages">) =>
  // One row for each published language and each tag of the entry.
  ctx.db.query("cmsListRows").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId)).collect()

const orderedEntry = v.object({
  pageId: v.id("pages"),
  title: v.string(),
  /** The languages in which it is public now; none for a withdrawn entry. */
  locales: v.array(v.string()),
})

/** Null for an entry that is public without this tag or without Featured, and for one that is deleted for ever. */
async function orderedEntryOf(ctx: QueryCtx, tagId: Id<"cmsTags">, pageId: Id<"pages">, locale: string) {
  const rows = await rowsOfPage(ctx, pageId)
  const locales = rows.filter((row) => row.tagId === tagId && row.featured).map((row) => row.locale)
  if (rows.length > 0 && locales.length === 0) return null
  // One row for each language of the site.
  const states = await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId)).collect()
  if (states.length === 0) return null
  const titles = [...states.filter((state) => state.locale === locale), ...states].map((state) => state.currentTitle ?? state.adminTitle)
  return { pageId, title: titles.find(Boolean) ?? "", locales }
}

/** So many entries of a tag can have a place. */
export const TAG_ORDER_MAX = 50

/**
 * The featured entries of a tag, for the admin. `placed` have a place of the
 * owner, also the withdrawn ones; `others` follow them, newest first.
 */
export const featuredOrder = query({
  args: { tagId: v.id("cmsTags"), pageType: v.string(), locale: v.string() },
  returns: v.object({ version: v.number(), placed: v.array(orderedEntry), others: v.array(orderedEntry) }),
  handler: async (ctx, { tagId, pageType, locale }) => {
    await requireOperationAccess(ctx)
    const tag = await requireTag(ctx, tagId)
    const order = tag.orders.find((entry) => entry.pageType === pageType)
    const settings = await ctx.db.query("siteSettings").first()
    const newest = await Promise.all((settings?.enabledLocales ?? []).map((language) =>
      ctx.db.query("cmsListRows")
        .withIndex("by_locale_pageType_tagId_featured_position_date_firstPublished", (q) =>
          q.eq("locale", language).eq("pageType", pageType as PageType).eq("tagId", tagId).eq("featured", true).eq("positionKey", null))
        .order("desc")
        .take(TAG_ORDER_MAX)))
    const others = new Set(newest.flat()
      .sort((a, b) => b.date - a.date || b.firstPublished - a.firstPublished)
      .map((row) => row.pageId))
    const entries = async (pageIds: Id<"pages">[]) =>
      (await Promise.all(pageIds.map((pageId) => orderedEntryOf(ctx, tagId, pageId, locale)))).filter((entry) => entry !== null)
    return {
      version: order?.version ?? 0,
      placed: await entries(order?.pageIds ?? []),
      others: await entries([...others].slice(0, TAG_ORDER_MAX)),
    }
  },
})

/**
 * Replaces the places of the featured entries of a tag: `pageIds` from the top
 * down to the last one that was dragged; the entries after it stay newest
 * first. One order for all languages. It counts at once, without a new
 * Publish: the order, the rows of the lists and the request to refresh the
 * public pages are one mutation. `version` is the one that `featuredOrder`
 * gave; the answer is the next one. The editor chooses the next one (`next`),
 * so a second quick move counts only on top of its own first move, never on
 * top of an order from another window.
 */
export const setOrder = mutation({
  args: { tagId: v.id("cmsTags"), pageType: v.string(), version: v.number(), next: v.optional(v.number()), pageIds: v.array(v.id("pages")) },
  returns: v.number(),
  handler: async (ctx, { tagId, pageType, version, next: chosen = version + 1, pageIds }): Promise<number> => {
    await requireOperationAccess(ctx)
    const tag = await requireTag(ctx, tagId)
    const old = tag.orders.find((order) => order.pageType === pageType)
    const oldIds = old?.pageIds ?? []
    if ((old?.version ?? 0) !== version) throw new ConvexError("ENTRY_TAG_ORDER_CHANGED")
    if (pageIds.length > TAG_ORDER_MAX) throw new ConvexError("ENTRY_TAG_ORDER_LIMIT")
    if (!isActiveContentType(pageType) || new Set(pageIds).size !== pageIds.length) throw new ConvexError("ENTRY_TAG_ORDER_INVALID")
    const next = { pageType: pageType as PageType, version: chosen, pageIds }
    const orders = [...tag.orders.filter((order) => order.pageType !== pageType), next]
    for (const pageId of new Set([...oldIds, ...pageIds])) {
      const place = positionKey({ orders }, pageType, pageId)
      if (place === positionKey(tag, pageType, pageId)) continue
      const rows = (await rowsOfPage(ctx, pageId)).filter((row) => row.tagId === tagId && row.featured && row.pageType === pageType)
      if (rows.length === 0 && !oldIds.includes(pageId)) throw new ConvexError("ENTRY_TAG_ORDER_INVALID")
      for (const row of rows) await ctx.db.patch("cmsListRows", row._id, { positionKey: place })
    }
    await ctx.db.patch("cmsTags", tagId, { orders })
    await refreshPublicPages(ctx)
    return next.version
  },
})

/** Suggestions while the owner types; no text gives the first ones by name. */
export const suggest = query({
  args: { text: v.string(), locale: v.string() },
  returns: v.array(v.object({ tagId: v.id("cmsTags"), name: v.string(), hidden: v.boolean() })),
  handler: async (ctx, { text, locale }) => {
    await requireOperationAccess(ctx)
    const typed = withoutAccents(text.trim())
    return (await allTags(ctx))
      .filter((tag) => wordsOf(tag).some((word) => withoutAccents(word).includes(typed)))
      .map((tag) => ({ tagId: tag._id, name: nameIn(tag, locale), hidden: tag.hidden }))
      .sort((a, b) => a.name.localeCompare(b.name, locale))
      .slice(0, SUGGESTIONS_MAX)
  },
})

async function tagsById(ctx: QueryCtx, tagIds: Id<"cmsTags">[]): Promise<Doc<"cmsTags">[]> {
  assertIdBatchSize(tagIds)
  return (await Promise.all([...new Set(tagIds)].map((tagId) => ctx.db.get("cmsTags", tagId)))).filter((tag) => tag !== null)
}

/** Every name of these tags, for the admin. A language without a name is not there. */
export const namesInEveryLanguage = query({
  args: { tagIds: v.array(v.id("cmsTags")) },
  returns: v.array(v.object({ tagId: v.id("cmsTags"), firstName: v.string(), names: v.record(v.string(), v.string()), hidden: v.boolean() })),
  handler: async (ctx, { tagIds }) => {
    await requireOperationAccess(ctx)
    return (await tagsById(ctx, tagIds)).map(({ _id, firstName, names, hidden }) => ({ tagId: _id, firstName, names, hidden }))
  },
})

/** Public: the names that visitors see on a post, by tag id. A hidden tag is left out. */
export const publicNames = query({
  args: { tagIds: v.array(v.id("cmsTags")), locale: v.string() },
  returns: v.record(v.string(), v.string()),
  handler: async (ctx, { tagIds, locale }) =>
    Object.fromEntries((await tagsById(ctx, tagIds)).filter((tag) => !tag.hidden).map((tag) => [tag._id, nameIn(tag, locale)])),
})
