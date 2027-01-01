/// <reference types="vite/client" />

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { StoredBlock } from "./lib/blocks/keptFields"
import type { NavItem } from "./lib/menu"
import schema from "./schema"

// A block of a site owner: every kind of field that names a page or a picture, also in the rows of a list.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { v } = await import("convex/values")
  const { group, icon, image, link, list, relation, richText } = await import("./lib/blocks/primitives")
  const primary = group({
    button: link().optional(),
    related: relation({ pageTypes: ["page"] }).optional(),
    photo: image().optional(),
    sign: icon().optional(),
    body: richText({ contract: "full" }).optional(),
    cards: list(group({ photo: image().optional(), link: link().optional() })).optional(),
  })
  const promo = { type: "promo", primary, aiHint: { purpose: "Promo.", fields: "button" }, validator: v.object({ id: v.string(), type: v.literal("promo"), enabled: v.boolean(), primary: primary.validator }) } as never
  return withFixtureBlocks(await importOriginal(), { definitions: { promo } })
})

const OWNER = { subject: "menu-block-references", tokenIdentifier: "menu-block-references" }
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

type Picture = { mediaId: Id<"media">; storageId: Id<"_storage">; url: string }
type Fields = Record<string, unknown>

async function site({ locales = ["en", "fr"] } = {}) {
  const t = convexTest({ schema, modules: import.meta.glob("./**/*.ts"), ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  await t.run((ctx) => ctx.db.insert("siteSettings", { siteName: "Menus", siteUrl: "", defaultLocale: "en", enabledLocales: locales, updatedAt: 1 }))
  const page = (slug: string) => owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug, title: slug, content: { en: { title: slug, blocks: [] } },
  })
  const picture = (name: string, kind?: "icon") => t.run(async (ctx): Promise<Picture> => {
    const storageId = await ctx.storage.store(new Blob([name], { type: "image/png" }))
    const url = `https://files.example.test/${name}.png`
    const mediaId = await ctx.db.insert("media", { filename: name, storageId, url, size: 10, mimeType: "image/png", width: 10, height: 10, uploadedAt: 1, ...(kind ? { kind } : {}) })
    return { mediaId, storageId, url }
  })
  return {
    t, owner, page, picture,
    save: (blocks: Record<string, StoredBlock[]>, locale = "en") =>
      owner.mutation(api.cms.menus.saveCanonical, { slug: "primary", locale, nav: news(blocks) }),
    stored: () => t.run((ctx) => ctx.db.query("menus").first()),
    trashPage: (pageId: Id<"pages">) => owner.mutation(api.cms.publication.softDeletePage, { pageId, expectedLifecycleGeneration: 1 }),
    /** The state after Trash; the button itself refuses while a menu uses the picture. */
    trashPicture: (id: Id<"media">) => t.run((ctx) => ctx.db.patch("media", id, { deletedAt: 2 })),
    deletePicture: ({ mediaId, storageId, url }: Picture) => t.run(async (ctx) => {
      await ctx.db.delete("media", mediaId)
      await ctx.storage.delete(storageId)
      await ctx.db.insert("purgedMediaUrls", { url, purgedAt: 2 })
    }),
  }
}

const news = (blocks: Record<string, StoredBlock[]>): NavItem[] => [
  { id: "news", label: { en: "News", ...(blocks.fr ? { fr: "Nouvelles" } : {}) }, panel: { columns: 2, sections: [], blocks } },
]
const promo = (id: string, primary: Fields, enabled = true) => ({ id, type: "promo", enabled, primary }) as StoredBlock
const document = (node: object) => JSON.stringify({ type: "doc", content: [node] })
const inText = (src: string) => ({ body: document({ type: "image", attrs: { src } }) })
const image = ({ storageId, url }: Picture) => ({ storageId, url, alt: "" })
const internal = (pageId: Id<"pages">) => ({ type: "internal", pageId })

const pageFields: [string, (pageId: Id<"pages">) => Fields][] = [
  ["a button", (pageId) => ({ button: internal(pageId) })],
  ["a link in a row of a list", (pageId) => ({ cards: [{ itemId: "one", link: internal(pageId) }] })],
  ["a related entry", (pageId) => ({ related: { pageId } })],
  ["a link in a text", (pageId) => ({ body: document({ type: "paragraph", content: [{ type: "text", text: "Read on", marks: [{ type: "link", attrs: { href: "/x", pageId } }] }] }) })],
]
const pictureFields: [string, (picture: Picture) => Fields][] = [
  ["a picture field", (picture) => ({ photo: image(picture) })],
  ["a picture in a row of a list", (picture) => ({ cards: [{ itemId: "one", photo: image(picture) }] })],
  ["a picture in a text", (picture) => inText(picture.url)],
]
const refused = (code: string, blockId = "promo") => ({ data: { code, itemId: "news", blockId, blockType: "promo" } })

describe.each(pageFields)("a page in %s of a menu block", (_case, fields) => {
  test("is refused when it went to the Trash before Save, and nothing is stored", async () => {
    const s = await site()
    const pageId = await s.page("pit-wall")
    await s.trashPage(pageId)
    await expect(s.save({ en: [promo("promo", fields(pageId))] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE"))
    expect(await s.stored()).toBeNull()
  })

  test("stays when the block had it before; another block that gets it is refused", async () => {
    const s = await site()
    const pageId = await s.page("pit-wall")
    await s.save({ en: [promo("first", {}), promo("promo", fields(pageId))] })
    await s.trashPage(pageId)
    // The block moved, and its other field changed.
    await s.save({ en: [promo("promo", { ...fields(pageId), photo: { url: "https://example.com/a.png" } }), promo("first", {})] })
    await expect(s.save({ en: [promo("promo", fields(pageId)), promo("copy", fields(pageId))] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE", "copy"))
  })
})

describe.each(pictureFields)("a library picture in %s of a menu block", (_case, fields) => {
  test.each([
    ["in the Trash", "MEDIA_TRASHED"],
    ["deleted for good", "MENU_IMAGE_UNAVAILABLE"],
  ])("that is %s before Save is refused, and stays when the block had it before", async (state, code) => {
    const s = await site()
    const [picture, kept] = [await s.picture("both"), await s.picture("kept")]
    const gone = (one: Picture) => state === "in the Trash" ? s.trashPicture(one.mediaId) : s.deletePicture(one)
    await gone(picture)
    await expect(s.save({ en: [promo("promo", fields(picture))] })).rejects.toMatchObject(refused(code))
    expect(await s.stored()).toBeNull()

    await s.save({ en: [promo("first", {}), promo("promo", fields(kept))] })
    await gone(kept)
    await s.save({ en: [promo("promo", { ...fields(kept), button: { type: "external", url: "https://example.com" } }), promo("first", {})] })
    await expect(s.save({ en: [promo("promo", fields(kept)), promo("copy", fields(kept))] })).rejects.toMatchObject(refused(code, "copy"))
  })
})

test("a picture whose file is gone, and a page that is archived or being deleted for good, are refused", async () => {
  const s = await site()
  const picture = await s.picture("no-file")
  await s.t.run((ctx) => ctx.storage.delete(picture.storageId))
  await expect(s.save({ en: [promo("promo", { photo: image(picture) })] })).rejects.toMatchObject(refused("MENU_IMAGE_UNAVAILABLE"))
  const [archived, purging] = [await s.page("archived"), await s.page("purging")]
  await s.owner.mutation(api.cms.publication.archivePage, { pageId: archived, expectedLifecycleGeneration: 1 })
  await s.t.run((ctx) => ctx.db.insert("pagePurges", { pageId: purging, requestedAt: 1, phase: "menus", updatedAt: 1, attempts: 0, slug: "purging", localizedTitles: { en: "purging" } }))
  for (const pageId of [archived, purging])
    await expect(s.save({ en: [promo("promo", { button: internal(pageId) })] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE"))
})

test("an icon of the library is refused from the Trash as a picture is, and stays when the block had it", async () => {
  const s = await site()
  const leaf = await s.picture("leaf", "icon")
  const sign = { sign: { storageId: leaf.storageId, url: leaf.url } }
  await s.save({ en: [promo("promo", sign)] })
  await s.trashPicture(leaf.mediaId)
  await s.save({ en: [promo("promo", sign)] })
  await expect(s.save({ en: [promo("other", sign)] })).rejects.toMatchObject(refused("MEDIA_TRASHED", "other"))
})

test("a draft page, an address outside the site and a picture from outside are taken", async () => {
  const s = await site({ locales: ["en"] })
  const draft = await s.page("draft")
  const outside = "https://example.com/picture.png"
  await s.save({ en: [
    promo("draft", { button: internal(draft), related: { pageId: draft } }),
    promo("outside", { button: { type: "external", url: "https://example.com" }, photo: { url: outside, alt: "" }, ...inText(outside) }),
  ] })
  await s.trashPage(draft)
  await expect(s.save({ en: [promo("new", { button: internal(draft) })] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE", "new"))
})

test("a block that is turned off is checked too, as a link that is turned off, so turning it on needs no new choice", async () => {
  const s = await site()
  const pageId = await s.page("pit-wall")
  const off = [promo("promo", { button: internal(pageId) }, false)]
  await s.save({ en: off })
  await s.trashPage(pageId)
  await s.save({ en: [promo("promo", { button: internal(pageId) })] })
  await expect(s.save({ en: [promo("new", { button: internal(pageId) }, false)] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE", "new"))
})

test("rows by hand that posts cover for now are checked too, so they can come back without a new choice", async () => {
  const s = await site()
  const pageId = await s.page("pit-wall")
  const rows = { cards: [{ itemId: "one", link: internal(pageId) }] }
  const filled = (id: string) => ({ ...promo(id, rows), lists: [{ list: "primary.cards", pageType: "page", source: "automatic", show: "newest", count: 3 }] }) as StoredBlock
  await s.save({ en: [filled("promo")] })
  await s.trashPage(pageId)
  await expect(s.save({ en: [filled("new")] })).rejects.toMatchObject(refused("MENU_TARGET_UNAVAILABLE", "new"))
  await s.save({ en: [promo("promo", rows)] })
})

test("only the language that is saved is checked, and a copy from the other language is checked as new", async () => {
  const s = await site()
  const [pageId, picture] = [await s.page("pit-wall"), await s.picture("both")]
  const blocks = [promo("promo", { button: internal(pageId), photo: image(picture) })]
  await s.save({ en: blocks })
  await s.trashPicture(picture.mediaId)
  const own = [promo("fr", {})]
  await s.save({ en: blocks, fr: own }, "fr")
  await expect(s.save({ en: blocks, fr: blocks }, "fr")).rejects.toMatchObject(refused("MEDIA_TRASHED"))
  await s.save({ en: blocks, fr: own })
})
