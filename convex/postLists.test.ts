/** Posts fill a list of a block: what a save stores, and what Publish does in each case. */
import type * as Blocks from "./lib/blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { POST_LIST_DEFS } = await import("@/test-utils/post-lists")
  const { button } = await import("./lib/blocks/fields")
  const { group, list, text } = await import("./lib/blocks/primitives")
  const later = { ...POST_LIST_DEFS["race-journal"]!, type: "journal-with-buttons", items: list(group({ text: text(), actions: list(button) })) }
  return withFixtureBlocks(await importOriginal<typeof Blocks>(), { definitions: { ...POST_LIST_DEFS, [later.type]: later } })
})
/// <reference types="vite/client" />

import { createTranslator } from "next-intl"
import { describe, expect, test, vi } from "vitest"
import { translateChecklistItem, withCurrentBlockGaps } from "@/components/admin/page-editor/lib/checklist"
import { resolveChecklistTarget } from "@/components/admin/page-editor/lib/checklist-target-label"
import { fillLists, listReads } from "@/lib/blocks/fill-lists"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { newest, POST_LIST_BLOCKS, POSTS } from "@/test-utils/post-lists"
import { convexTest } from "../convexTestWithExplicitAdmin"
import type { Doc, Id } from "./_generated/dataModel"
import type { Block } from "./lib/blocks"
import { savedBlocks } from "./lib/blocks/current"
import type { BlockStructure } from "./lib/blocks/identity"
import type { StoredBlock } from "./lib/blocks/keptFields"
import type { ListSetting } from "./lib/blocks/listSettings"
import { assertRequiredBlockContent } from "./lib/blocks/requiredContent"
import { buildPrePublishChecklistWithReferences } from "./lib/publishing/checklist"
import { extractBlockText } from "./lib/publishing/search"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const app = () => convexTest({ schema, modules, ownerIdentity: { subject: "lists-owner", tokenIdentifier: "lists-owner" }, publicationAuthority: "missing" })
const blockOf = (type: string, settings?: object, change: Partial<BlockStructure> = {}) => {
  const { block, list } = POST_LIST_BLOCKS.find((entry) => entry.block.type === type)!
  return { ...structuredClone(block), ...change, ...(settings && { lists: [newest(list, { pageType: "page", tagId: undefined, ...settings })] }) }
}
/** Publish of a page with this block. `posts` are the posts that the site has; a type of its own needs the registry, so pages stand for them. */
async function publish(block: BlockStructure, posts: { featured?: boolean; tagged?: boolean }[] = [{}], locale = "en", only?: string) {
  const t = app()
  return t.run(async (ctx) => {
    const tagId = await ctx.db.insert("cmsTags", { firstName: "Cars", names: {}, hidden: false, orders: [], createdAt: 0 } as never)
    const pageId = await ctx.db.insert("pages", { pageType: "page", slug: "a-post", status: "published", createdAt: 0, updatedAt: 0 } as never)
    for (const { featured = false, tagged } of posts) for (const tag of tagged ? [null, tagId] : [null])
      await ctx.db.insert("cmsListRows", { pageId, pageType: "page", locale, tagId: tag, featured, positionKey: null, date: 1, firstPublished: 1 })
    if (only) await ctx.db.insert("siteSettings", { siteName: "Club", siteUrl: "https://example.com", defaultLocale: "en", enabledLocales: ["en", "fr"], untranslatedContentTypes: [{ pageType: "page", locale: only }], updatedAt: 0 } as never)
    const lists = block.lists?.map((setting) => "tagId" in setting && setting.tagId ? { ...setting, tagId } : setting) as ListSetting[] | undefined
    const shown = { ...block, ...(lists && { lists }) }
    const page = { pageType: "page", content: { [locale]: { title: "Page", heading: "Page", blocks: [shown] } } } as unknown as Doc<"pages">
    const checklist = await buildPrePublishChecklistWithReferences(ctx, page, { defaultLocale: locale, enabledLocales: [locale] }, "readiness")
    let admitted = true
    try { assertRequiredBlockContent(locale, page.content![locale]!) } catch { admitted = false }
    const ofBlock = (items: typeof checklist.blockers) => items.filter((item) => item.params?.blockType || item.code === "broken_internal_link").map((item) => [item.code, item.params?.fieldName ?? ""])
    return { stops: ofBlock(checklist.blockers), warnings: ofBlock(checklist.warnings), admitted, checklist }
  })
}

describe("a save", () => {
  const blocks = POST_LIST_BLOCKS.map(({ block, list }) => ({ ...structuredClone(block), lists: [newest(list, { places: [{ place: "topic", shows: "nothing" }] })] })) as StoredBlock[]
  test("keeps the setting of each list and the rows by hand", () => {
    expect(savedBlocks(blocks, { blocks })).toEqual(blocks)
    expect(savedBlocks(blocks.map(({ lists: _, ...block }) => block), { blocks })[0]).not.toHaveProperty("lists")
  })
  test("refuses each row that was made from a post, also from an open page editor", () => {
    const pages = Object.fromEntries(listReads(blocks).map(({ key }) => [key, { posts: POSTS.en, hasOlder: false }]))
    for (const made of fillLists(blocks, pages, { noContent: "No content yet.", locale: "en" }))
      expect(() => savedBlocks([made], { blocks }, [], true)).toThrow("BLOCK_FIELDS_CHANGED")
  })
})

describe("Publish", () => {
  test("rows by hand alone: an empty row stops it, as today", async () => {
    expect(await publish(blockOf("race-journal", undefined, { items: [] }))).toMatchObject({ stops: [["missing_required_block_field", "items"]], admitted: false })
  })
  test("posts fill the list: nothing of the rows by hand is asked for, and the empty list is not missing content", async () => {
    // The link of the row by hand goes to a page that was withdrawn, its text is empty, its picture has no alt text.
    const items = [{ itemId: "hand", text: "", photo: { url: "/hand.jpg", alt: "" }, to: { type: "internal", pageId: "withdrawn" as Id<"pages"> } }]
    for (const rows of [items, []]) expect(await publish(blockOf("race-journal", {}, { items: rows }))).toMatchObject({ stops: [], warnings: [], admitted: true })
    expect(await publish(blockOf("race-journal", undefined, { items }))).toMatchObject({ admitted: false })
  })
  test("no matching post, or a tag that no post has: a warning", async () => {
    const none = { stops: [], warnings: [["list_without_posts", "items"]], admitted: true }
    expect(await publish(blockOf("race-journal", {}), [])).toMatchObject({ ...none, warnings: [["list_without_posts", "items"]] })
    expect(await publish(blockOf("race-journal", { tagId: "cars" }), [{}])).toMatchObject(none)
    expect(await publish(blockOf("race-journal", { show: "featuredOnly" }), [{}])).toMatchObject(none)
    expect(await publish(blockOf("race-journal", { tagId: "cars", show: "featuredFirst" }), [{ tagged: true }])).toMatchObject({ warnings: [] })
    expect(await publish(blockOf("race-journal", { show: "featuredOnly" }), [{ featured: true }])).toMatchObject({ warnings: [] })
  })
  test("posts in English only: the French page warns, because visitors see none there, although the French posts are kept", async () => {
    for (const settings of [{}, { show: "featuredOnly" }])
      expect(await publish(blockOf("race-journal", settings), [{ featured: true }], "fr", "en")).toMatchObject({ stops: [], warnings: [["list_without_posts", "items"]], admitted: true })
    expect(await publish(blockOf("race-journal", {}), [{}], "en", "en")).toMatchObject({ warnings: [] })
  })
  test("a place that stays empty: a warning with its name, until the owner chooses nothing", async () => {
    expect(await publish(blockOf("pasted-cards", {}))).toMatchObject({ stops: [], warnings: [["list_place_empty", "readTime"]], admitted: true })
    expect(await publish(blockOf("pasted-cards", { places: [{ place: "readTime", shows: "nothing" }] }))).toMatchObject({ stops: [], warnings: [] })
  })
  test("the title has no place: a warning", async () => {
    expect(await publish(blockOf("race-journal", { places: [{ place: "text", shows: "date" }] }))).toMatchObject({ stops: [], warnings: [["list_without_title", "items"]], admitted: true })
  })
  test("a list that got buttons after the choice: a warning, because visitors see no row", async () => {
    expect(await publish({ ...blockOf("race-journal", {}), type: "journal-with-buttons" })).toMatchObject({ stops: [], warnings: [["list_not_fillable", "items"]], admitted: true })
  })
  test("a needed text outside the list is empty: it stops, as today", async () => {
    expect(await publish(blockOf("race-journal", {}, { primary: { intro: "" } }))).toMatchObject({ stops: [["missing_required_block_field", "intro"]], admitted: false })
  })
})

test.each([
  ["en", en, "Read time stays empty on the cards of posts."],
  ["fr", fr, "Read time reste vide sur les cartes des articles."],
] as const)("the editor names the place in %s and follows a choice that is not saved yet", async (locale, messages, sentence) => {
  const { checklist } = await publish(blockOf("pasted-cards", {}))
  const t = createTranslator({ locale, messages, namespace: "editor.prePublish.items" })
  const [warning] = checklist.warnings.filter(({ code }) => code === "list_place_empty")
  const target = resolveChecklistTarget(warning!, createTranslator({ locale, messages, namespace: "metadata" }) as never, locale, "en", "field")
  expect(target.fieldPath).toBe("items")
  expect(translateChecklistItem(warning!, t as never, { block: () => "content block › Read time", blockType: () => "content block" })).toContain(sentence)
  const chosen = blockOf("pasted-cards", { places: [{ place: "readTime", shows: "nothing" }] }) as unknown as Block
  expect(withCurrentBlockGaps(checklist, [chosen], "en").warnings.filter(({ code }) => code === "list_place_empty")).toEqual([])
})

test("the search holds the rows by hand only while they are on the page", () => {
  const text = (block: object) => extractBlockText([block] as never)
  const { block, list } = POST_LIST_BLOCKS[0]!
  expect(text(block)).toContain("Row by hand")
  expect(text({ ...block, lists: [newest(list)] })).not.toContain("Row by hand")
})
