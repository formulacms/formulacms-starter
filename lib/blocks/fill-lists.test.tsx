import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, test, vi } from "vitest"
import type { BlockStructure } from "@/convex/lib/blocks/identity"
import { isMadeRow, type ListPostsPage, type ListSetting } from "@/convex/lib/blocks/listSettings"
import { PLACEHOLDER_IMAGE_URL } from "@/convex/lib/blocks/primitives"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { fillLists, listReads } from "./fill-lists"
import { HIDDEN_TAG, newest, POST_LIST_BLOCKS, POSTS, rowsAt } from "@/test-utils/post-lists"
import { RENDERERS } from "@/test-utils/post-list-renderers"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { POST_LIST_DEFS: definitions } = await import("@/test-utils/post-lists")
  return withFixtureBlocks(await importOriginal(), { definitions })
})

const words = { en: { noContent: "No content yet.", locale: "en", timeZone: "Europe/Paris" }, fr: { noContent: "Aucun contenu pour le moment.", locale: "fr", timeZone: "Europe/Paris" } }
function fill(block: BlockStructure, settings: ListSetting[], page: ListPostsPage = { posts: POSTS.en, hasOlder: false }, locale: "en" | "fr" = "en") {
  const blocks = [{ ...block, lists: settings }]
  return fillLists(blocks, Object.fromEntries(listReads(blocks).map(({ key }) => [key, page])), words[locale])[0]!
}
const context = (more: Partial<BlockRenderContext> = {}) => ({
  locale: "en", defaultLocale: "en", pagePaths: Object.fromEntries(POSTS.en.map((post) => [post.pageId, post.href])), ...more,
}) as BlockRenderContext
const draw = (block: BlockStructure, ctx = context()) => renderToStaticMarkup(<>{RENDERERS[block.type]!({ block, ctx })}</>)
const named = (type: string) => POST_LIST_BLOCKS.find(({ block }) => block.type === type)!
const none = { posts: [], hasOlder: false }
const texts = (value: unknown): unknown => typeof value === "string" && value.startsWith("{") ? /"text":"([^"]*)"/.exec(value)?.[1] ?? "" : value
const row = (type: string, at: number, places?: object[], page?: ListPostsPage) => {
  const { block, list } = named(type)
  return Object.fromEntries(Object.entries(rowsAt(fill(block, [newest(list, places && { places })], page), list)[at]!).map(([key, value]) => [key, texts(value)]))
}

describe.each(POST_LIST_BLOCKS)("the list $list of $block.type", ({ block, list }) => {
  test("shows the posts in their order, each with its title and its address, and no row by hand", () => {
    const stored = structuredClone({ ...block, lists: [newest(list)] })
    const filled = fill(block, stored.lists)
    const html = draw(filled)
    const places = POSTS.en.map(({ title }) => html.indexOf(title))
    expect(places.every((place, at) => place > (places[at - 1] ?? -1))).toBe(true)
    expect(html).not.toContain("Row by hand")
    expect(rowsAt(filled, list).every(isMadeRow)).toBe(true)
    expect({ ...block, lists: [newest(list)] }).toEqual(stored)
  })

  test("gives the page nothing of the setting: no `lists` and no number of a hidden tag", () => {
    const filled = fill(block, [newest(list)])
    expect(filled).not.toHaveProperty("lists")
    expect(JSON.stringify(filled) + draw(filled)).not.toContain(HIDDEN_TAG)
  })

  test("without a post shows one row with the message and nothing else", () => {
    const filled = fill(block, [newest(list)], none, "fr")
    expect(rowsAt(filled, list)).toHaveLength(1)
    expect(draw(filled)).toContain("Aucun contenu pour le moment.")
    for (const ctx of [context(), context({ isPreview: true })]) expect(draw(filled, ctx)).not.toMatch(/<img|href|data-icon-placeholder/)
  })

  test("by hand again shows the rows of the owner, as before", () => {
    const [same] = fillLists([block], {}, words.en)
    expect(same).toBe(block)
    expect(draw(same!)).toContain("Row by hand")
  })
})

// The label of a link can be for screen readers only: with the message there, visitors would see an empty card.
const nothing = (...places: string[]) => places.map((place) => ({ place, shows: "nothing" }))
test.each<[form: string, type: string, where: string, places?: object[]]>([
  ["a title after the label", "title-after-label", "name"],
  ["a title before the label", "title-before-label", "name"],
  ["only a label", "only-label", "label"],
  ["a picture and a day as text", "photo-day", "date"],
  ["a picture and a tag as text", "photo-tag", "category"],
  ["a text in a group of the row", "photo-day-in-group", "info.date"],
  ["a title that is the label, and a text without a value", "linked-title", "readTime"],
  ["the title corrected to the short text", "title-after-label", "name", [{ place: "name", shows: "shortText" }]],
  ["the title corrected to a fixed text", "title-after-label", "name", [{ place: "name", shows: "fixed", value: "Race news" }]],
  ["the title corrected to nothing", "title-after-label", "name", nothing("name")],
  ["the day corrected to the title", "title-after-label", "date", [{ place: "date", shows: "title" }, ...nothing("name")]],
  ["every text of a card with a title corrected to nothing", "title-after-label", "name", nothing("name", "date", "label")],
  ["every text of a card without a title corrected to nothing", "photo-day", "date", nothing("date", "label")],
  // A known limit: no other place of this card can hold words.
  ["a picture, a date field, an icon and a choice, but no text", "photo-without-text", "label"],
])("without a post, %s (%s): the message stands once, in %s", (_form, type, where, places) => {
  const block = { id: "cards", type, enabled: true, primary: {}, items: [] } as BlockStructure
  const [only] = rowsAt(fill(block, [newest("items", places && { places })], none), "items")
  expect(texts(where.split(".").reduce<unknown>((value, name) => (value as Record<string, unknown>)[name], only))).toBe(words.en.noContent)
  expect(JSON.stringify(only).split(words.en.noContent)).toHaveLength(2)
})

describe("each place gets its value", () => {
  test("a pasted card: heading, picture, date by its example, short text, first tag, one link named by the title", () => {
    expect(row("pasted-cards", 0)).toEqual({ itemId: "post:tune", photo: POSTS.en[0]!.picture, topic: "Cars", day: "December 30, 2026", readTime: "", heading: "How we tune a race car",
      excerpt: "Three days before the race.", link1Label: "How we tune a race car", link1: { type: "internal", pageId: "tune" } })
  })
  test("a named list: a date field gets the day of the site, a post without a short text leaves it out", () => {
    expect(row("news-rows", 1)).toMatchObject({ name: "Rain tyres on Sunday", published: "2026-12-30", summary: "Rain is coming." })
    expect(row("news-rows", 2)).not.toHaveProperty("summary")
    expect(row("news-rows", 2)).not.toHaveProperty("author")
  })
  test("a list in a group: only the first link opens the post, the number stays absent, the icon stays off", () => {
    expect(row("story-strip", 0)).toEqual({ itemId: "post:tune", headline: "How we tune a race car", price: { note: "" }, withIcon: false, icon: "",
      moreLabel: "How we tune a race car", more: { type: "internal", pageId: "tune" }, shareLabel: "", share: { type: "none" } })
  })
  test("French posts have French titles, tags and dates", () => {
    const { block, list } = named("pasted-cards")
    const [first, second] = rowsAt(fill(block, [newest(list)], { posts: POSTS.fr, hasOlder: false }, "fr"), list)
    expect(first).toMatchObject({ topic: "Voitures", day: "30 décembre 2026", link1Label: "Comment nous réglons une voiture" })
    expect(second).toMatchObject({ topic: "", day: "30 décembre 2026" })
  })
  test("the corrections of the owner win; one for a place that is gone counts for nothing", () => {
    expect(row("pasted-cards", 0, [{ place: "readTime", shows: "firstTag" }, { place: "topic", shows: "nothing" }, { place: "gone", shows: "title" }])).toMatchObject({ readTime: "Cars", topic: "" })
    expect(row("story-strip", 0, [{ place: "moreLabel", shows: "fixed", value: "Read more" }, { place: "price.note", shows: "date" }, { place: "icon", shows: "fixed", value: "Flag" }]))
      .toMatchObject({ moreLabel: "Read more", price: { note: "December 30, 2026" }, icon: "Flag", withIcon: true })
  })
})

describe("a post without a picture between two posts with one", () => {
  const grey = (html: string) => [...html.matchAll(/<img[^>]*>/g)].map(([img]) => img.includes(encodeURIComponent(PLACEHOLDER_IMAGE_URL)) || img.includes(`src="${PLACEHOLDER_IMAGE_URL}"`))
  // A needed picture, an optional one, and code written by hand.
  test.each(["pasted-cards", "news-rows", "race-journal"])("%s draws the grey box in its place, with an empty text for screen readers", (type) => {
    const { block, list } = named(type)
    for (const ctx of [context(), context({ isPreview: true })]) {
      const html = draw(fill(block, [newest(list)]), ctx)
      expect(grey(html)).toEqual([false, true, false])
      const box = [...html.matchAll(/<img[^>]*>/g)][1]![0]
      expect(box).toContain(`alt=""`)
      const [real] = html.matchAll(/<img[^>]*>/g)
      expect(/class="([^"]*)"/.exec(box)?.[1]).toBe(/class="([^"]*)"/.exec(real![0])?.[1])
    }
  })
  test("a picture place that the owner set to nothing stays without a box", () => {
    const { block, list } = named("pasted-cards")
    expect(draw(fill(block, [newest(list, { places: [{ place: "photo", shows: "nothing" }] })]))).not.toContain("<img")
  })
})

describe("what the server is asked", () => {
  test("two lists with the same question share one answer; a hidden block asks nothing", () => {
    const blocks = POST_LIST_BLOCKS.map(({ block, list }, at) => ({ ...block, enabled: at !== 3, lists: [newest(list, at === 1 ? { count: 3 } : { places: [{ place: "topic", shows: "nothing" }] })] }))
    expect(listReads(blocks).map(({ setting }) => setting)).toEqual([newest("primary.latest.stories"), newest("primary.cards", { count: 3 })])
  })
  test("while the answer is on its way the list is empty, without the message and without the rows by hand", () => {
    const { block, list } = named("pasted-cards")
    expect(fillLists([{ ...block, lists: [newest(list)] }], {}, words.en)[0]!.items).toEqual([])
  })
  test("a list that is gone shows nothing and changes nothing else", () => {
    const { block } = named("news-rows")
    expect(fill(block, [newest("primary.gone")]).primary).toEqual(block.primary)
  })
})
