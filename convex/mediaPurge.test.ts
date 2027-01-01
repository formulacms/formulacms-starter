/// <reference types="vite/client" />

import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { ICON_CARD_TYPE, iconCardBlock } from "@/test-utils/icon-card-fixture"
import { blockProfile } from "@/test-utils/block-profile"
import {
  finishMediaUsageBackfill,
  trashMediaDirectly,
} from "@/test-utils/media-usage-backfill"
import migrationsTest from "@convex-dev/migrations/test"
import { ConvexError, type Value } from "convex/values"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { storedBlockValidator } from "./lib/blocks"
import schema from "./schema"
import type { Block } from "./lib/blocks"
import { fixtureButtonsDef, fixtureButtonsType } from "@/test-utils/fixture-blocks"
import { imagePrimitive } from "./lib/blocks/fields"
import type { Infer } from "convex/values"
import { MEDIA_KEYED_TABLES, MEDIA_STRING_KEYED } from "./lib/media/purge"

type ButtonBlock = Infer<typeof fixtureButtonsDef.validator>

// Register the test-only icon descriptor through the same registry harness
// used by core tests; no library block is changed to exercise icon behaviour.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { ICON_CARD_TYPE, ICON_CARD_DEF } = await import("@/test-utils/icon-card-fixture")
  const { FIXTURE_BUTTONS_TYPE, fixtureButtonsDef } = await import("@/test-utils/fixture-blocks")
  const { v } = await import("convex/values")
  const { group, image, list } = await import("./lib/blocks/primitives")
  // A block of a site owner: its picture stands in a list, in a field with another name.
  const primary = group({ cards: list(group({ photo: image() })) })
  const photos = { type: "photo-cards", primary, aiHint: { purpose: "Photos.", fields: "photo" }, validator: v.object({ id: v.string(), type: v.literal("photo-cards"), enabled: v.boolean(), primary: primary.validator }) } as never
  return withFixtureBlocks(await importOriginal(), {
    definitions: { [ICON_CARD_TYPE]: ICON_CARD_DEF, [FIXTURE_BUTTONS_TYPE]: fixtureButtonsDef, "photo-cards": photos },
  })
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = {
  subject: "media-purge-owner",
  tokenIdentifier: "media-purge-owner",
}
const PROFILE = ["hero", "rich-text"]

type Site = Awaited<ReturnType<typeof setup>>

async function setup() {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: OWNER,
    publicationAuthority: "missing",
  })
  migrationsTest.register(t)
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homeId = await owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug: "home",
    title: "Home",
    content: { en: { title: "Home", blocks: [] } },
  })
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Media purge",
      siteUrl: "",
      defaultLocale: "en",
      enabledLocales: ["en"],
      homePageId: homeId,
      updatedAt: Date.now(),
    })
  )
  return { t, owner }
}

/** A real stored file. A distinct name gives a distinct URL. */
async function media(f: Site, name: string) {
  return f.t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob([name], { type: "image/png" })
    )
    const url = `https://files.example.test/${name}`
    const mediaId = await ctx.db.insert("media", {
      filename: name,
      storageId,
      url,
      size: 10,
      mimeType: "image/png",
      width: 100,
      height: 50,
      uploadedAt: Date.now(),
    })
    return { mediaId, storageId, url }
  })
}
type Stored = Awaited<ReturnType<typeof media>>

const heroBlock = (m: Stored): Block =>
  ({
    id: "hero",
    type: "hero",
    enabled: true,
    primary: {
      heading: createSampleBlock("hero").primary.heading,
      eyebrow: "E",
      eyebrowLinkLabel: "About us",
      eyebrowLink: { type: "external", url: "https://example.test/about" },
      description: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "A view of the workshop." }] }],
      }),
      image: {
        storageId: m.storageId,
        url: m.url,
        width: 100,
        height: 50,
        alt: "Hero",
      },
    },
    items: createSampleBlock("hero").items,
  }) as Block

/** A rich-text body that shows the image the way the editor inserts it. */
const richBlock = (src: string): Block =>
  ({
    id: "body",
    type: "rich-text",
    enabled: true,
    primary: {
      // Owner 2026-12-06: publish fixtures include the required section heading.
      heading: createSampleBlock("rich-text").primary.heading,
      body: JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
          { type: "image", attrs: { src, alt: "x" } },
        ],
      }),
    },
  }) as Block

async function newPage(f: Site, slug: string, blocks: Block[]) {
  return f.owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug,
    title: slug,
    content: { en: { title: slug, blocks } },
  })
}

async function gens(f: Site, pageId: Id<"pages">) {
  return f.t.run(async (ctx) => ({
    locale: (await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", "en")
      )
      .unique())!,
    page: (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!,
    snapshotCount: (await ctx.db.query("pagePublishedSnapshots")
      .withIndex("by_pageId_and_locale_and_generation", (q) => q.eq("pageId", pageId).eq("locale", "en"))
      .take(100)).length,
    shared: (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!,
  }))
}

async function saveBlocks(f: Site, pageId: Id<"pages">, blocks: Block[]) {
  const g = await gens(f, pageId)
  return f.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId,
    expectedLifecycleGeneration: g.page.lifecycleGeneration,
    localized: {
      locale: "en",
      slug: (await f.t.run((ctx) => ctx.db.get("pages", pageId)))!.slug,
      expectedGeneration: g.locale.draftGeneration,
      draft: { pageType: "page", localized: { title: "T" }, blocks },
    },
  })
}

async function publish(f: Site, pageId: Id<"pages">) {
  const g = await gens(f, pageId)
  return f.owner.mutation(api.cms.publication.publishLocale, {
    pageId,
    locale: "en",
    expectedDraftGeneration: g.locale.draftGeneration,
    expectedSharedDraftGeneration: g.shared.generation,
    expectedPublicGeneration: g.locale.publicGeneration,
    expectedReleaseGeneration: g.locale.releaseGeneration,
    expectedLifecycleGeneration: g.page.lifecycleGeneration,
  })
}

describe("D1a button icons through save and publication", () => {
  const buttonBlock = (icon: ButtonBlock["items"][number]["icon"], withIcon = true): ButtonBlock => ({
    ...(createSampleBlock(fixtureButtonsType) as unknown as ButtonBlock),
    items: [{
      id: "button-a", itemId: "row-a", label: "Contact", link: { type: "external", url: "https://example.com/contact" },
      variant: "primary", withIcon, icon, enabled: true,
    }],
  })
  const saveButtons = (f: Site, pageId: Id<"pages">, blocks: ButtonBlock[]) =>
    saveBlocks(f, pageId, blocks as unknown as Block[])
  const draft = (f: Site, pageId: Id<"pages">) => f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())
  const storedButtons = async (f: Site, pageId: Id<"pages">) => {
    const value = (await draft(f, pageId))!.content
    if (!("blocks" in value)) throw new Error("Missing blocks")
    return value.blocks![0] as unknown as ButtonBlock
  }
  const refs = (f: Site, mediaId: Id<"media">) => f.t.run((ctx) => ctx.db.query("pagePublicationMediaReferences")
    .withIndex("by_mediaId_and_sourceKind", (q) => q.eq("mediaId", mediaId)).take(100))
  const candidate = (f: Site, candidateId: Id<"pageLocalePublicationCandidates">) =>
    f.t.run((ctx) => ctx.db.get("pageLocalePublicationCandidates", candidateId))
  const image = (m: Stored) => ({
    storageId: m.storageId, url: m.url, width: 100, height: 50, alt: "Original arrow",
    crop: { x: 1, y: 2, width: 40, height: 30 }, cropSize: { width: 40, height: 30 },
    focal: { x: 0.2, y: 0.8 },
  })
  async function seedOld(f: Site, pageId: Id<"pages">, block: ButtonBlock) {
    const row = (await draft(f, pageId))!
    await f.t.run((ctx) => ctx.db.patch("pageLocaleDrafts", row._id, {
      content: { ...row.content, blocks: [block] as unknown as Block[] },
    }))
  }

  test("Icon-kind Media right survives save/publication and protects draft, snapshot and older candidate", blockProfile([]), async () => {
    const f = await setup(), m = await media(f, "button-icon.png")
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "icon" }))
    const pageId = await newPage(f, "button-icon", [])
    const block = buttonBlock(image(m))
    block.items[0]!.iconPlacement = "right"
    const fileBefore = await f.t.run((ctx) => ctx.storage.get(m.storageId).then((file) => file!.text()))
    await saveButtons(f, pageId, [block])
    expect((await storedButtons(f, pageId)).items).toEqual(block.items)
    expect((await refs(f, m.mediaId)).map((r) => r.sourceKind)).toContain("locale_draft")
    await expect(f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })).rejects.toThrow("MEDIA_SOFT_DELETE_REFERENCED")
    const old = await publish(f, pageId)
    const frozen = (await candidate(f, old.candidateId))!
    expect(JSON.parse(frozen.payloadJson).localized.content.blocks[0].items).toEqual(block.items)
    expect((await refs(f, m.mediaId)).map((r) => r.sourceKind)).toEqual(expect.arrayContaining(["candidate", "current_public"]))
    // A system name contributes no new Media use; old history still protects the file.
    await saveButtons(f, pageId, [buttonBlock("Mail")])
    expect((await refs(f, m.mediaId)).some((r) => r.sourceKind === "locale_draft")).toBe(false)
    await publish(f, pageId)
    const retained = await refs(f, m.mediaId)
    expect(retained.some((r) => r.sourceKind === "current_public")).toBe(false)
    expect(retained).toContainEqual(expect.objectContaining({ sourceKind: "candidate", sourceId: old.candidateId }))
    expect(await candidate(f, old.candidateId)).toEqual(frozen)
    const [refused] = await purge(f, [m.mediaId])
    expect(refused).toMatchObject({ status: "refused", reason: "in_use", detail: { olderVersionsOnly: true } })
    expect(await f.t.run((ctx) => ctx.storage.get(m.storageId).then((file) => file!.text()))).toBe(fileBefore)
  })

  test.each([true, false])("old Image-kind button (withIcon=%s) keeps exact metadata through unrelated saves, frozen-base saves, restore and republish", blockProfile([]), async (withIcon) => {
    const f = await setup(), m = await media(f, "old-button-image.png")
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "image" }))
    const pageId = await newPage(f, "old-button", [])
    const oldBlock = buttonBlock(image(m), withIcon)
    await seedOld(f, pageId, oldBlock)
    const bytes = JSON.stringify((await storedButtons(f, pageId)).items[0]!.icon)
    const first = await publish(f, pageId)
    const frozen = (await candidate(f, first.candidateId))!
    const snapshot = await f.t.run((ctx) => ctx.db.get("pagePublishedSnapshots", first.snapshotId))
    const edit = structuredClone(oldBlock)
    edit.items[0]!.label = "Contact us"
    edit.items[0]!.link = { type: "external", url: "https://example.com/new-contact" }
    await saveButtons(f, pageId, [edit])
    expect(JSON.stringify((await storedButtons(f, pageId)).items[0]!.icon)).toBe(bytes)
    expect((await storedButtons(f, pageId)).items[0]!.link).toEqual(edit.items[0]!.link)
    await publish(f, pageId)
    const clocks = await gens(f, pageId)
    await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
      pageId, locale: "en", snapshotId: first.snapshotId,
      expectedDraftGeneration: clocks.locale.draftGeneration,
      expectedSharedDraftGeneration: clocks.shared.generation,
      expectedLifecycleGeneration: clocks.page.lifecycleGeneration,
      expectedPublicGeneration: clocks.locale.publicGeneration,
      expectedReleaseGeneration: clocks.locale.releaseGeneration,
    })
    expect(JSON.stringify((await storedButtons(f, pageId)).items[0]!.icon)).toBe(bytes)
    await publish(f, pageId)
    expect(await candidate(f, first.candidateId)).toEqual(frozen)
    expect(await f.t.run((ctx) => ctx.db.get("pagePublishedSnapshots", first.snapshotId))).toEqual(snapshot)
  })

  test.each([
    { name: "URL-only", value: { url: "https://example.com/icon.svg", alt: "Arrow" }, withIcon: true },
    { name: "placeholder", value: imagePrimitive.default, withIcon: true },
    { name: "empty placeholder", value: {}, withIcon: true },
    { name: "hidden leftover", value: imagePrimitive.default, withIcon: false },
  ])("2026-12-06: $name survives Save; Publish requires a nonempty icon", blockProfile([]), async ({ value, withIcon }) => {
    const f = await setup(), pageId = await newPage(f, "old-url", [])
    const block = buttonBlock(value, withIcon)
    await seedOld(f, pageId, block)
    const bytes = JSON.stringify((await storedButtons(f, pageId)).items[0]!.icon)
    block.items[0]!.label = '{"json":"label"} <b>HTML</b> **Markdown**'
    await saveButtons(f, pageId, [block])
    expect(JSON.stringify((await storedButtons(f, pageId)).items[0]!.icon)).toBe(bytes)
    expect((await storedButtons(f, pageId)).items[0]).not.toHaveProperty("iconPlacement")
    // Owner 2026-12-06: an empty active icon is incomplete content, not the grey asset.
    if (withIcon && (!value || Object.keys(value).length === 0)) {
      const before = await gens(f, pageId)
      await expect(publish(f, pageId)).rejects.toThrow("PAGE_PUBLISH_BLOCKED")
      expect(await gens(f, pageId)).toEqual(before)
      return
    }
    const result = await publish(f, pageId)
    const payload = JSON.parse((await candidate(f, result.candidateId))!.payloadJson)
    expect(payload.localized.content.blocks[0].items).toEqual(block.items)
  })

  test("Remove omits icon and placement while retaining all other button data", blockProfile([]), async () => {
    const f = await setup(), pageId = await newPage(f, "remove-icon", [])
    const block = buttonBlock({ url: "https://example.com/old.svg" })
    block.items[0]!.iconPlacement = "right"
    await seedOld(f, pageId, block)
    const { icon, iconPlacement, ...remaining } = block.items[0]!
    expect(icon).toBeDefined(); expect(iconPlacement).toBe("right")
    const removed = { ...remaining, withIcon: false }
    await saveButtons(f, pageId, [{ ...block, items: [removed] }])
    expect((await storedButtons(f, pageId)).items).toEqual([removed])
    const result = await publish(f, pageId)
    expect(JSON.parse((await candidate(f, result.candidateId))!.payloadJson).localized.content.blocks[0].items).toEqual([removed])
  })

  test("reorder keeps identified icons and two id-less legacy Media icons through save and publish", blockProfile([]), async () => {
    const f = await setup(), pageId = await newPage(f, "reorder-icons", [])
    const block = buttonBlock({ url: "https://example.com/a.svg" })
    block.items.push({ ...block.items[0]!, itemId: "b", id: "b", icon: { url: "https://example.com/b.svg" } })
    await seedOld(f, pageId, block)
    const reordered = { ...block, items: [...block.items].reverse() }
    await saveButtons(f, pageId, [reordered])
    expect((await storedButtons(f, pageId)).items).toEqual(reordered.items)
    const { itemId, id, ...withoutId } = block.items[0]!
    expect(itemId).toBeTruthy(); expect(id).toBeTruthy()
    const idless = { ...block, items: [withoutId, block.items[1]!] }
    await seedOld(f, pageId, idless)
    await saveButtons(f, pageId, [idless])
    expect((await storedButtons(f, pageId)).items[0]!.icon).toEqual(withoutId.icon)
    // Mixed reorder keeps an identified historical image and an ID-less system icon.
    const mixed = { ...idless, items: [{ ...withoutId, icon: "Mail" }, block.items[1]!] }
    await seedOld(f, pageId, mixed)
    await saveButtons(f, pageId, [{ ...mixed, items: [...mixed.items].reverse() }])
    const saved = (await storedButtons(f, pageId)).items
    expect(saved[0]!.icon).toEqual(block.items[1]!.icon)
    expect(saved[1]!.icon).toBe("Mail")
    const first = await media(f, "idless-first.png"), second = await media(f, "idless-second.png")
    const legacy = { ...block, items: [
      { ...withoutId, icon: image(first) },
      { ...withoutId, label: "Other", icon: image(second) },
    ] }
    await seedOld(f, pageId, legacy)
    const swapped = { ...legacy, items: [...legacy.items].reverse() }
    const bytes = (await storedButtons(f, pageId)).items.map((r) => JSON.stringify(r.icon)).reverse()
    await saveButtons(f, pageId, [swapped])
    expect((await storedButtons(f, pageId)).items.map((r) => JSON.stringify(r.icon))).toEqual(bytes)
    const result = await publish(f, pageId)
    const published = JSON.parse((await candidate(f, result.candidateId))!.payloadJson).localized.content.blocks[0]
    expect(published.items.map((r: ButtonBlock["items"][number]) => JSON.stringify(r.icon))).toEqual(bytes)
  })

  test("id-less row accepts a changed copy of another row's Media image", blockProfile([]), async () => {
    const f = await setup(), first = await media(f, "idless-alt-first.png"), second = await media(f, "idless-alt-second.png")
    const pageId = await newPage(f, "idless-changed-alt", [])
    const block = buttonBlock(image(first))
    block.items.push({ ...block.items[0]!, label: "Other", icon: image(second) })
    for (const row of block.items) { delete row.itemId; delete row.id }
    await seedOld(f, pageId, block)
    const changed = structuredClone(block)
    changed.items[0]!.icon = { ...image(second), alt: "Changed" }
    await saveButtons(f, pageId, [changed])
    expect((await storedButtons(f, pageId)).items.map(row => row.icon)).toEqual(changed.items.map(row => row.icon))
    expect((await refs(f, second.mediaId)).some(row => row.sourceKind === "locale_draft")).toBe(true)
  })

  test("unknown button name refuses before any write, including hidden icons", blockProfile([]), async () => {
    const f = await setup(), pageId = await newPage(f, "unknown-button", [])
    const before = await draft(f, pageId), beforeGens = await gens(f, pageId)
    for (const withIcon of [true, false]) {
      await expect(saveButtons(f, pageId, [buttonBlock("UnknownButtonIcon", withIcon)])).rejects.toThrow("ICON_NAME_UNKNOWN")
      expect(await draft(f, pageId)).toEqual(before)
      expect(await gens(f, pageId)).toEqual(beforeGens)
    }
  })

  test.each([true, false])("new Image-kind and changed metadata are accepted withIcon=%s", blockProfile([]), async (withIcon) => {
    const f = await setup(), m = await media(f, "old-shape-button.png")
    await f.t.run(ctx => ctx.db.patch("media", m.mediaId, { kind: "image" }))
    const pageId = await newPage(f, "old-shape-button", [])
    const block = buttonBlock(image(m), withIcon)
    await saveButtons(f, pageId, [block])
    expect((await storedButtons(f, pageId)).items).toEqual(block.items)
    block.items[0]!.icon = { ...image(m), crop: { x: 0, y: 0, width: 20, height: 20 } }
    await saveButtons(f, pageId, [block])
    expect((await storedButtons(f, pageId)).items).toEqual(block.items)
  })

})

describe("uploaded icon save and Media use", () => {
  const withIcon = (value: unknown) =>
    // Owner 2026-12-06: the other content fields and a row are required at Publish.
    iconCardBlock({ title: "Icon card", badge: value, decoration: "Mail" }, "card-1", [{ label: "Details", glyph: "Mail" }]) as unknown as Block
  const uploaded = (m: Stored) => ({ storageId: m.storageId, url: m.url, width: 100, height: 50 })

  test.each(["image-first", "icon-first"])("%s: icon aliases agree on save, lookup, references and trash", blockProfile([ICON_CARD_TYPE]), async (order) => {
    const f = await setup(), first = await media(f, "uploaded-icon.png")
    const secondId = await f.t.run(async (ctx) => {
      const row = (await ctx.db.get("media", first.mediaId))!
      await ctx.db.patch("media", first.mediaId, { kind: order === "icon-first" ? "icon" : "image" })
      return ctx.db.insert("media", {
        storageId: row.storageId, url: row.url, size: row.size, mimeType: row.mimeType,
        filename: "alias.png", uploadedAt: Date.now(), kind: order === "icon-first" ? "image" : "icon",
      })
    })
    const m = { ...first, mediaId: order === "icon-first" ? first.mediaId : secondId }
    expect(await f.owner.query(api.cms.media.iconFileByStorageId, { storageId: m.storageId }))
      .toMatchObject({ _id: m.mediaId, filename: order === "icon-first" ? "uploaded-icon.png" : "alias.png" })
    const pageId = await newPage(f, "uploaded-icon", [])
    const blocks = [withIcon(uploaded(m))]
    await saveBlocks(f, pageId, blocks)
    const draft = await f.t.run((ctx) => ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())
    expect(draft && "blocks" in draft.content ? draft.content.blocks?.[0]?.primary : undefined)
      .toEqual(blocks[0]!.primary)
    const refs = () => f.t.run((ctx) => ctx.db.query("pagePublicationMediaReferences")
      .withIndex("by_mediaId_and_sourceKind", (q) => q.eq("mediaId", m.mediaId)).collect())
    expect(await refs()).toEqual(expect.arrayContaining([expect.objectContaining({ sourceKind: "locale_draft", storageId: m.storageId })]))
    await expect(f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })).rejects.toThrow("MEDIA_SOFT_DELETE_REFERENCED")
    await publish(f, pageId)
    expect(await refs()).toEqual(expect.arrayContaining([expect.objectContaining({ sourceKind: "current_public", storageId: m.storageId })]))
    await expect(f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })).rejects.toThrow("MEDIA_SOFT_DELETE_REFERENCED")
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "image" }))
    await expect(saveBlocks(f, pageId, blocks)).resolves.toBeDefined()
    await expect(publish(f, pageId)).resolves.toBeDefined()
    expect(await f.owner.query(api.cms.media.iconFileByStorageId, { storageId: m.storageId }))
      .toMatchObject({ _id: first.mediaId, kind: "image" })
  })

  test("hostile uploads refuse before writes; old names and unchanged objects survive a save", blockProfile([ICON_CARD_TYPE]), async () => {
    const f = await setup(), m = await media(f, "hostile-icon.png")
    const pageId = await newPage(f, "hostile-icon", [])
    const before = await gens(f, pageId)
    await expect(saveBlocks(f, pageId, [withIcon(uploaded(m))])).rejects.toThrow("ICON_MEDIA_INVALID")
    expect(await gens(f, pageId)).toEqual(before)
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "icon" }))
    await saveBlocks(f, pageId, [withIcon(uploaded(m))])
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "image" }))
    await expect(saveBlocks(f, pageId, [withIcon(uploaded(m))])).resolves.toBeDefined()
    // Q3 also applies when publishing the saved unchanged object.
    await expect(publish(f, pageId)).resolves.toBeDefined()
    await expect(saveBlocks(f, pageId, [withIcon("Mail")])).resolves.toBeDefined()
    await expect(saveBlocks(f, pageId, [withIcon("")])).resolves.toBeDefined()
    await expect(saveBlocks(f, pageId, [withIcon("UnknownName")])).rejects.toThrow("ICON_NAME_UNKNOWN")
  })

  test("publish refuses an icon trashed after save without changing clocks", blockProfile([ICON_CARD_TYPE]), async () => {
    const f = await setup(), m = await media(f, "trashed-icon.png")
    await f.t.run((ctx) => ctx.db.patch("media", m.mediaId, { kind: "icon" }))
    const pageId = await newPage(f, "trashed-icon", [withIcon(uploaded(m))])
    await trashMediaDirectly(f.t, m.mediaId)
    const before = await gens(f, pageId)
    await expect(publish(f, pageId)).rejects.toThrow("MEDIA_TRASHED")
    expect(await gens(f, pageId)).toEqual(before)
    await f.owner.mutation(api.cms.media.restore, { id: m.mediaId })
    await expect(publish(f, pageId)).resolves.toBeDefined()
    expect((await gens(f, pageId)).snapshotCount).toBe(before.snapshotCount + 1)
  })
})

type Result = {
  id: Id<"media">
  status: "purged" | "refused"
  reason?: string
  code?: string
  detail?: {
    count: number
    uses: Array<{
      kind: string
      name: string
      where?: string
      inTrash?: boolean
    }>
    olderVersionsOnly: boolean
  }
}

/** Trash the file (directly: a used file cannot be trashed), finish the backfill, purge. */
async function purge(
  f: Site,
  ids: Id<"media">[],
  opts: { trash?: boolean } = {}
) {
  if (opts.trash !== false)
    for (const id of ids) await trashMediaDirectly(f.t, id)
  await finishMediaUsageBackfill(f.t)
  return (await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
    ids,
  })) as Result[]
}

const exists = (f: Site, id: Id<"media">) =>
  f.t.run(async (ctx) => (await ctx.db.get("media", id)) !== null)
const fileExists = (f: Site, id: Id<"_storage">) =>
  f.t.run(async (ctx) => (await ctx.storage.get(id)) !== null)

async function richRows(f: Site, mediaId: Id<"media">) {
  const rows = await f.t.run((ctx) =>
    ctx.db
      .query("pagePublicationMediaReferences")
      .withIndex("by_mediaId_and_sourceKind", (q) => q.eq("mediaId", mediaId))
      .collect()
  )
  return rows.filter((row) => row.referenceKind === "rich-text-image")
}

const stable = (rows: Awaited<ReturnType<typeof richRows>>) =>
  rows
    .map((row) => {
      const { _id, _creationTime, createdAt, updatedAt, ...rest } = row
      void _id
      void _creationTime
      void createdAt
      void updatedAt
      return JSON.stringify(rest, Object.keys(rest).sort())
    })
    .sort()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("schema closure", () => {
  test("every table with a media or storage id is classified", () => {
    const found = new Set<string>()
    const openBlock = JSON.stringify((storedBlockValidator as unknown as { json: unknown }).json)
    const walk = (node: unknown, table: string) => {
      if (!node || typeof node !== "object") return
      const json = node as Record<string, unknown>
      // The fields of a stored block are open: they can hold an id of any table.
      if (JSON.stringify(json) === openBlock) { found.add(table); return }
      if (
        json.type === "id" &&
        (json.tableName === "media" || json.tableName === "_storage")
      ) {
        found.add(table)
        return
      }
      for (const child of Object.values(json)) walk(child, table)
    }
    for (const [name, table] of Object.entries(schema.tables))
      walk(
        (table as unknown as { validator: { json: unknown } }).validator.json,
        name
      )
    expect([...found].filter((name) => !(name in MEDIA_KEYED_TABLES))).toEqual(
      []
    )
    // A classified table that no longer holds an id is a stale entry.
    expect(
      Object.keys(MEDIA_KEYED_TABLES).filter((name) => !found.has(name))
    ).toEqual([])
    for (const [name, info] of Object.entries(MEDIA_KEYED_TABLES))
      expect(info.reason, name).not.toEqual("")
    for (const entry of MEDIA_STRING_KEYED) {
      expect(entry.where).not.toEqual("")
      expect(entry.safe).not.toEqual("")
    }
    expect(MEDIA_STRING_KEYED.length).toBeGreaterThanOrEqual(4)
  })
})

describe("listTrashed", () => {
  test("pages newest deletion first and leaves live files out", async () => {
    const f = await setup()
    const [a, b, c, live] = [
      await media(f, "a.png"),
      await media(f, "b.png"),
      await media(f, "c.png"),
      await media(f, "live.png"),
    ]
    void live
    await f.t.run(async (ctx) => {
      await ctx.db.patch("media", a.mediaId, { deletedAt: 100 })
      await ctx.db.patch("media", b.mediaId, { deletedAt: 300 })
      await ctx.db.patch("media", c.mediaId, { deletedAt: 200 })
    })
    const first = await f.owner.query(api.cms.media.listTrashed, {
      paginationOpts: { numItems: 2, cursor: null },
    })
    expect(first.page.map((m) => m.filename)).toEqual(["b.png", "c.png"])
    expect(first.page[0]).toMatchObject({
      deletedAt: 300,
      url: b.url,
      width: 100,
      height: 50,
    })
    expect(first.isDone).toBe(false)
    const second = await f.owner.query(api.cms.media.listTrashed, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    })
    expect(second.page.map((m) => m.filename)).toEqual(["a.png"])
  })
})

describe("purge refusals", () => {
  test("a file that is not in Trash is refused and kept", async () => {
    const f = await setup()
    const m = await media(f, "live.png")
    const [r] = await purge(f, [m.mediaId], { trash: false })
    expect(r).toMatchObject({ status: "refused", reason: "not_trashed" })
    expect(await exists(f, m.mediaId)).toBe(true)
  })

  test(
    "a draft that shows the image refuses and names the page",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "draft.png")
      await newPage(f, "draft-page", [heroBlock(m)])
      const [r] = await purge(f, [m.mediaId])
      expect(r).toMatchObject({
        status: "refused",
        reason: "in_use",
        detail: {
          uses: [{ kind: "page", name: "draft-page", where: "draft" }],
        },
      })
      expect(await exists(f, m.mediaId)).toBe(true)
      expect(await fileExists(f, m.storageId)).toBe(true)
    }
  )

  test(
    "a published page refuses; editing the image away leaves only the older version, which still refuses",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "published.png")
      const pageId = await newPage(f, "pub-page", [heroBlock(m)])
      await publish(f, pageId)
      let [r] = await purge(f, [m.mediaId])
      expect(r?.detail?.uses.some((u) => u.where === "published")).toBe(true)
      await saveBlocks(f, pageId, [])
      await publish(f, pageId)
      ;[r] = await purge(f, [m.mediaId], { trash: false })
      // The first publish is an older version now (F08 clause 15).
      expect(r).toMatchObject({
        status: "refused",
        reason: "in_use",
        detail: { olderVersionsOnly: true },
      })
      expect(r?.detail?.uses[0]).toMatchObject({
        kind: "page",
        name: "pub-page",
        where: "older_version",
      })
      expect(await exists(f, m.mediaId)).toBe(true)
    }
  )

  test(
    "Move to Trash still allows a file only an older version shows",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "old.png")
      const pageId = await newPage(f, "old-page", [heroBlock(m)])
      await publish(f, pageId)
      await saveBlocks(f, pageId, [])
      await publish(f, pageId)
      await f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })
      expect(
        (await f.t.run((ctx) => ctx.db.get("media", m.mediaId)))?.deletedAt
      ).toEqual(expect.any(Number))
    }
  )

  test(
    "a rich-text image in a draft and in a published page refuses, and Move to Trash refuses too",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "rich.png")
      const pageId = await newPage(f, "rich-page", [richBlock(m.url)])
      await expect(
        f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })
      ).rejects.toThrow("MEDIA_SOFT_DELETE_REFERENCED")
      const draftRows = await richRows(f, m.mediaId)
      expect(draftRows).toEqual([
        expect.objectContaining({
          sourceKind: "locale_draft",
          sourcePath: "content.en.blocks[0].primary.body",
        }),
      ])
      let [r] = await purge(f, [m.mediaId])
      expect(r?.detail?.uses[0]).toMatchObject({
        name: "rich-page",
        where: "draft",
      })
      // Purge's direct Trash setup must be undone before publishing a live reference.
      await f.owner.mutation(api.cms.media.restore, { id: m.mediaId })
      await publish(f, pageId)
      // Publishing clears the working draft; the older version and the
      // current projection carry the image.
      expect(
        (await richRows(f, m.mediaId)).map((row) => row.sourceKind).sort()
      ).toEqual(["candidate", "current_public"])
      await saveBlocks(f, pageId, [])
      // Put the restored image back in Trash to exercise the in-use purge refusal.
      ;[r] = await purge(f, [m.mediaId])
      expect(r?.detail?.uses.map((u) => u.where)).toEqual([
        "published",
        "older_version",
      ])
      expect(await exists(f, m.mediaId)).toBe(true)
    }
  )

  test("a live menu and a trashed menu both refuse", async () => {
    const f = await setup()
    const live = await media(f, "menu-live.png")
    const gone = await media(f, "menu-trashed.png")
    const nav = (m: Stored, id: string) => [
      {
        id,
        label: { en: id },
        panel: {
          columns: 2 as const,
          sections: [
            {
              id: "f",
              kind: "featured" as const,
              heading: { en: "F" },
              image: { storageId: m.storageId, url: m.url, alt: { en: "" } },
            },
          ],
        },
      },
    ]
    await f.t.run(async (ctx) => {
      await ctx.db.insert("menus", {
        slug: "primary",
        nav: nav(live, "a") as never,
        updatedAt: 1,
      })
      await ctx.db.insert("menus", {
        slug: "footer",
        nav: nav(gone, "b") as never,
        updatedAt: 1,
        deletedAt: 2,
      })
    })
    const results = await purge(f, [live.mediaId, gone.mediaId])
    expect(results[0]?.detail?.uses).toEqual([
      { kind: "menu", name: "primary" },
    ])
    expect(results[1]?.detail?.uses).toEqual([
      { kind: "menu", name: "footer", inTrash: true },
    ])
    expect(await exists(f, live.mediaId)).toBe(true)
    expect(await exists(f, gone.mediaId)).toBe(true)
    // Move to Trash refuses on a menu image too, and names the menu.
    const other = await media(f, "menu-live.png".replace("live", "again"))
    void other
    const data = await f.owner
      .mutation(api.cms.media.softDelete, { id: live.mediaId })
      .catch((error: ConvexError<Value>) => error.data)
    expect(data).toMatchObject({
      code: "MEDIA_SOFT_DELETE_REFERENCED",
      menus: ["primary"],
    })
  })

  const inText = (m: Stored) => ({ id: "t", type: "rich-text", enabled: true, primary: { body: JSON.stringify({ type: "doc", content: [{ type: "image", attrs: { src: m.url } }] }) } })
  test.each<[string, (m: Stored) => object]>([
    ["a picture in a text", inText],
    ["the picture of a hero", (m) => heroBlock(m)],
    ["a picture in a field with another name", (m) => ({ id: "c", type: "photo-cards", enabled: true, primary: { cards: [{ itemId: "a", photo: { storageId: m.storageId, url: "/other.png", alt: "" } }] } })],
  ])("%s in a menu panel, in French only, is refused as a picture of a menu", async (_case, block) => {
    const f = await setup()
    const m = await media(f, "panel.png")
    const nav = (blocks: object) => [{ id: "news", label: { en: "News" }, panel: { columns: 2, sections: [], blocks } }] as never
    const menuId = await f.t.run((ctx) => ctx.db.insert("menus", { slug: "primary", updatedAt: 1, nav: nav({ en: [], fr: [block(m)] }) }))
    const trash = () => f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })
    expect(await trash().catch((error: ConvexError<Value>) => error.data)).toMatchObject({ code: "MEDIA_SOFT_DELETE_REFERENCED", menus: ["primary"] })
    const [result] = await purge(f, [m.mediaId])
    expect(result?.detail?.uses).toEqual([{ kind: "menu", name: "primary" }])
    await f.t.run((ctx) => ctx.db.patch("menus", menuId, { nav: nav({}) }))
    await trash()
  })

  test("the logo counts through its storage twin alone", async () => {
    const f = await setup()
    const m = await media(f, "logo.png")
    await f.t.run(async (ctx) => {
      const site = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", site._id, {
        logoStorageId: m.storageId,
      })
    })
    await expect(
      f.owner.mutation(api.cms.media.softDelete, { id: m.mediaId })
    ).rejects.toThrow("MEDIA_SOFT_DELETE_REFERENCED")
    const [r] = await purge(f, [m.mediaId])
    expect(r).toMatchObject({
      status: "refused",
      reason: "in_use",
      detail: { uses: [{ kind: "setting", name: "logo" }] },
    })
  })

  test("a legacy page reference blocks while its page is not deleted", async () => {
    const f = await setup()
    const m = await media(f, "legacy.png")
    const pageId = await newPage(f, "legacy-page", [])
    await f.t.run((ctx) =>
      ctx.db.insert("mediaReferences", {
        mediaId: m.mediaId,
        storageId: m.storageId,
        pageId,
        path: "cardImageMediaId",
        source: "card-image",
        updatedAt: 1,
      })
    )
    const [r] = await purge(f, [m.mediaId])
    expect(r).toMatchObject({ status: "refused", reason: "in_use" })
    await f.t.run((ctx) => ctx.db.patch("pages", pageId, { deletedAt: 5 }))
    const [after] = await purge(f, [m.mediaId], { trash: false })
    expect(after?.status).toBe("purged")
  })
})

describe("purge", () => {
  test("deletes the stored file and the row; a refused file never blocks the others", async () => {
    const f = await setup()
    const free = await media(f, "free.png")
    const used = await media(f, "used.png")
    await f.t.run(async (ctx) => {
      const site = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", site._id, {
        faviconMediaId: used.mediaId,
      })
    })
    const results = await purge(f, [free.mediaId, used.mediaId])
    expect(results.map((r) => [r.status, r.reason])).toEqual([
      ["purged", undefined],
      ["refused", "in_use"],
    ])
    expect(await exists(f, free.mediaId)).toBe(false)
    expect(await fileExists(f, free.storageId)).toBe(false)
    expect(await exists(f, used.mediaId)).toBe(true)
    expect(await fileExists(f, used.storageId)).toBe(true)
  })

  test("a row whose stored object is already gone still purges", async () => {
    const f = await setup()
    const m = await media(f, "orphan.png")
    await f.t.run((ctx) => ctx.storage.delete(m.storageId))
    const [r] = await purge(f, [m.mediaId])
    expect(r?.status).toBe("purged")
    expect(await exists(f, m.mediaId)).toBe(false)
  })

  test("more than 50 files in one request is refused", async () => {
    const f = await setup()
    const ids = Array.from({ length: 51 }, () => "x" as unknown as Id<"media">)
    await expect(
      f.owner.mutation(api.cms.media.purgeTrashedMedia, { ids })
    ).rejects.toThrow()
    const real = await media(f, "m.png")
    const many = Array.from({ length: 51 }, () => real.mediaId)
    await expect(
      f.owner.mutation(api.cms.media.purgeTrashedMedia, { ids: many })
    ).rejects.toThrow("MEDIA_PURGE_BATCH_TOO_LARGE")
  })
})

describe("usage backfill gate", () => {
  test("nothing is deleted until the backfill has finished; the first call starts it", async () => {
    const f = await setup()
    const m = await media(f, "gate.png")
    await trashMediaDirectly(f.t, m.mediaId)
    const first = (await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
      ids: [m.mediaId],
    })) as Result[]
    expect(first[0]).toMatchObject({
      status: "refused",
      reason: "index_pending",
      code: "MEDIA_USAGE_INDEX_PENDING",
    })
    expect(await exists(f, m.mediaId)).toBe(true)
    // The real path: scheduled migration steps drain, then the purge goes through.
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    const second = (await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
      ids: [m.mediaId],
    })) as Result[]
    expect(second[0]?.status).toBe("purged")
  })
})

describe("backfill cron", () => {
  test("starts the backfill once, then does nothing", async () => {
    const f = await setup()
    const run = () =>
      f.t.mutation(
        internal.lib.media.richTextBackfill.startRichTextImageBackfillIfNeeded,
        {}
      )
    expect(await run()).toBe("started")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await run()).toBe("done")
    expect(await run()).toBe("done")
    const m = await media(f, "cron.png")
    await trashMediaDirectly(f.t, m.mediaId)
    const [r] = (await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
      ids: [m.mediaId],
    })) as Result[]
    expect(r?.status).toBe("purged")
  })
})

describe("rich-text image tracking", () => {
  test(
    "an external image never blocks publishing and writes no row",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const pageId = await newPage(f, "external", [
        richBlock("https://elsewhere.example.test/photo.png"),
      ])
      await expect(publish(f, pageId)).resolves.toBeDefined()
      const rows = await f.t.run((ctx) =>
        ctx.db.query("pagePublicationMediaReferences").collect()
      )
      expect(rows).toEqual([])
    }
  )

  test(
    "the backfill inserts exactly the rows publication writes, once",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "backfill.png")
      const pageId = await newPage(f, "backfill-page", [richBlock(m.url)])
      const forget = async (rows: Awaited<ReturnType<typeof richRows>>) =>
        f.t.run(async (ctx) => {
          for (const row of rows)
            await ctx.db.delete("pagePublicationMediaReferences", row._id)
        })
      // Working draft: written by the draft save, restored by the backfill.
      const draft = await richRows(f, m.mediaId)
      expect(draft.map((row) => row.sourceKind)).toEqual(["locale_draft"])
      await forget(draft)
      await finishMediaUsageBackfill(f.t)
      expect(stable(await richRows(f, m.mediaId))).toEqual(stable(draft))
      // Candidate and current projection after publishing.
      await publish(f, pageId)
      const written = await richRows(f, m.mediaId)
      expect(written.map((row) => row.sourceKind).sort()).toEqual([
        "candidate",
        "current_public",
      ])
      await forget(written)
      expect(await richRows(f, m.mediaId)).toEqual([])
      await f.t.run(async (ctx) => {
        const { components, internal } = await import("./_generated/api")
        const { runToCompletion } = await import("@convex-dev/migrations")
        for (const ref of [
          internal.lib.media.richTextBackfill.backfillRichTextImagesCandidates,
          internal.lib.media.richTextBackfill.backfillRichTextImagesSnapshots,
        ])
          await runToCompletion(
            ctx as unknown as Parameters<typeof runToCompletion>[0],
            components.migrations,
            ref,
            { cursor: null }
          )
      })
      expect(stable(await richRows(f, m.mediaId))).toEqual(stable(written))
      // A forced second run inserts nothing.
      const before = await richRows(f, m.mediaId)
      await f.t.run(async (ctx) => {
        const { components, internal } = await import("./_generated/api")
        const { runToCompletion } = await import("@convex-dev/migrations")
        for (const ref of [
          internal.lib.media.richTextBackfill.backfillRichTextImagesDrafts,
          internal.lib.media.richTextBackfill.backfillRichTextImagesCandidates,
          internal.lib.media.richTextBackfill.backfillRichTextImagesSnapshots,
        ])
          await runToCompletion(
            ctx as unknown as Parameters<typeof runToCompletion>[0],
            components.migrations,
            ref,
            { cursor: null }
          )
      })
      expect((await richRows(f, m.mediaId)).map((r) => r._id).sort()).toEqual(
        before.map((r) => r._id).sort()
      )
    }
  )

  test(
    "the backfill adds no current-public row for a withdrawn locale",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "withdrawn.png")
      const pageId = await newPage(f, "withdrawn-page", [richBlock(m.url)])
      const published = await publish(f, pageId)
      const g = await gens(f, pageId)
      await f.owner.mutation(api.cms.publication.withdrawLocale, {
        pageId,
        locale: "en",
        expectedSnapshotId: published.snapshotId,
        expectedPublicGeneration: g.locale.publicGeneration,
        expectedLifecycleGeneration: g.page.lifecycleGeneration,
      })
      const before = await richRows(f, m.mediaId)
      expect(before.map((row) => row.sourceKind)).toEqual(["candidate"])
      await f.t.run(async (ctx) => {
        for (const row of before)
          await ctx.db.delete("pagePublicationMediaReferences", row._id)
      })
      await finishMediaUsageBackfill(f.t)
      expect(stable(await richRows(f, m.mediaId))).toEqual(stable(before))
    }
  )

  test(
    "a purge after the backfill refuses a published rich-text image that predates tracking",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "predates.png")
      const pageId = await newPage(f, "predates-page", [richBlock(m.url)])
      await publish(f, pageId)
      await saveBlocks(f, pageId, [])
      await f.t.run(async (ctx) => {
        for (const row of await ctx.db
          .query("pagePublicationMediaReferences")
          .collect())
          await ctx.db.delete("pagePublicationMediaReferences", row._id)
      })
      // Without rows nothing is known; the backfill restores what is recoverable.
      const [r] = await purge(f, [m.mediaId])
      expect(r).toMatchObject({ status: "refused", reason: "in_use" })
      expect(r?.detail?.olderVersionsOnly).toBe(false)
    }
  )
})

describe("review round 1 fixes", () => {
  test("two rows sharing one stored file: the file goes with the last row only", async () => {
    const f = await setup()
    const a = await media(f, "shared.png")
    // A second row for the same stored object (two `media.create` calls).
    const bId = await f.t.run((ctx) =>
      ctx.db.insert("media", {
        filename: "shared-copy.png",
        storageId: a.storageId,
        url: a.url,
        size: 10,
        mimeType: "image/png",
        uploadedAt: Date.now(),
      })
    )
    const [first] = await purge(f, [a.mediaId])
    expect(first?.status).toBe("purged")
    expect(await exists(f, bId)).toBe(true)
    expect(await fileExists(f, a.storageId)).toBe(true)
    // Through the single-file entry too, and now the file goes.
    await trashMediaDirectly(f.t, bId)
    await f.owner.mutation(api.cms.media.remove, { id: bId })
    expect(await fileExists(f, a.storageId)).toBe(false)
  })

  test(
    "an image named by its stored file alone resolves when two rows share it",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const a = await media(f, "alias.png")
      await f.t.run((ctx) =>
        ctx.db.insert("media", {
          filename: "alias-copy.png",
          storageId: a.storageId,
          url: a.url,
          size: 10,
          mimeType: "image/png",
          uploadedAt: Date.now(),
        })
      )
      const block = heroBlock(a) as unknown as {
        primary: { image: Record<string, unknown> }
      }
      delete block.primary.image.url
      await expect(
        newPage(f, "alias-page", [block as unknown as Block])
      ).resolves.toBeTruthy()
    }
  )

  test("permanent delete is refused outside snapshot authority, before any write", async () => {
    const t = convexTest({
      schema,
      modules,
      ownerIdentity: OWNER,
      publicationAuthority: "missing",
    })
    migrationsTest.register(t)
    const owner = t.withIdentity(OWNER)
    const f = { t, owner } as unknown as Site
    const m = await media(f, "legacy.png")
    await trashMediaDirectly(t, m.mediaId)
    for (const call of [
      () =>
        owner.mutation(api.cms.media.purgeTrashedMedia, { ids: [m.mediaId] }),
      () => owner.mutation(api.cms.media.remove, { id: m.mediaId }),
    ])
      await expect(call()).rejects.toThrow("MEDIA_PURGE_NOT_AVAILABLE")
    expect(await exists(f, m.mediaId)).toBe(true)
    expect(await fileExists(f, m.storageId)).toBe(true)
    // The backfill was not started by the refused call.
    expect(
      await t.run((ctx) => ctx.db.query("purgedMediaUrls").collect())
    ).toEqual([])
  })

  test(
    "a deleted library image cannot come back through retained content; external images still work",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const gone = await media(f, "gone.png")
      const pageId = await newPage(f, "retained", [])
      const [r] = await purge(f, [gone.mediaId])
      expect(r?.status).toBe("purged")
      // A kept copy (such as retained AI output) still carries the old URL.
      await expect(
        saveBlocks(f, pageId, [richBlock(gone.url)])
      ).rejects.toThrow("PUBLICATION_MEDIA_REFERENCE_MISSING")
      // A genuinely external image is still fine, to save and to publish.
      await saveBlocks(f, pageId, [richBlock("https://elsewhere.test/pic.png")])
      await expect(publish(f, pageId)).resolves.toBeTruthy()
      // A library image whose stored file is missing is refused on save.
      const broken = await media(f, "broken.png")
      await f.t.run((ctx) => ctx.storage.delete(broken.storageId))
      await expect(
        saveBlocks(f, pageId, [richBlock(broken.url)])
      ).rejects.toThrow("PUBLICATION_MEDIA_STORAGE_MISSING")
    }
  )

  test(
    "a source too full for its image rows fails the backfill and purge stays refused",
    blockProfile(PROFILE),
    async () => {
      const f = await setup()
      const m = await media(f, "full.png")
      const filler = await media(f, "filler.png")
      const pageId = await newPage(f, "full-page", [richBlock(m.url)])
      await f.t.run(async (ctx) => {
        const draft = (await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId))
          .first())!
        // Forget the rich-text row (a source written before tracking) and
        // fill the source to the reference limit with other rows.
        for (const row of await ctx.db
          .query("pagePublicationMediaReferences")
          .collect())
          await ctx.db.delete("pagePublicationMediaReferences", row._id)
        for (let i = 0; i < 512; i += 1)
          await ctx.db.insert("pagePublicationMediaReferences", {
            pageId,
            locale: "en",
            mediaId: filler.mediaId,
            storageId: filler.storageId,
            sourcePath: `filler.${i}`,
            referenceKind: "block-image",
            sourceKind: "locale_draft",
            sourceId: draft._id,
            sourceGeneration: draft.generation,
            createdAt: 1,
            updatedAt: 1,
          })
      })
      const lone = await media(f, "lone.png")
      await trashMediaDirectly(f.t, lone.mediaId)
      await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
        ids: [lone.mediaId],
      })
      await f.t.finishAllScheduledFunctions(vi.runAllTimers)
      const [r] = (await f.owner.mutation(api.cms.media.purgeTrashedMedia, {
        ids: [lone.mediaId],
      })) as Result[]
      expect(r).toMatchObject({
        status: "refused",
        reason: "index_pending",
        code: "MEDIA_USAGE_INDEX_FAILED",
      })
      expect(await exists(f, lone.mediaId)).toBe(true)
    }
  )
})

describe("stale media picker admission", () => {
  test("a trashed image in French content does not block an English-only save", blockProfile(PROFILE), async () => {
    const f = await setup(), m = await media(f, "french-only.png")
    await f.t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en", "fr"] })
    })
    const pageId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "locale-media", title: "Locale media",
      content: {
        en: { title: "English", blocks: [] },
        fr: { title: "Français", blocks: [heroBlock(m)] },
      },
    })
    await trashMediaDirectly(f.t, m.mediaId)
    const french = () => f.t.run(async (ctx) => ({
      draft: await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "fr"))
        .unique(),
      state: await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "fr"))
        .unique(),
    }))
    const before = await french()
    // The French draft holds the image (the title is stored as rich text).
    expect(JSON.stringify(before.draft?.content)).toContain(m.storageId)
    const englishBefore = await gens(f, pageId)
    await expect(saveBlocks(f, pageId, [])).resolves.toBeTruthy()
    expect(await french()).toEqual(before)
    expect((await gens(f, pageId)).locale.draftGeneration).toBe(englishBefore.locale.draftGeneration + 1)
  })

  test("restoring an older version with a now-trashed image refuses without writing anything", blockProfile(PROFILE), async () => {
    const f = await setup(), m = await media(f, "old-version-trashed.png")
    const pageId = await newPage(f, "old-version-trashed", [heroBlock(m)])
    const older = await publish(f, pageId)
    await saveBlocks(f, pageId, [])
    const current = await publish(f, pageId)
    expect(current.snapshotId).not.toBe(older.snapshotId)
    await trashMediaDirectly(f.t, m.mediaId)
    const g = await gens(f, pageId)
    const effects = () => f.t.run(async (ctx) => {
      const rows: Record<string, unknown[]> = {}
      for (const table of Object.keys(schema.tables).sort())
        rows[table] = await ctx.db.query(table as keyof typeof schema.tables).collect()
      rows.scheduled = await ctx.db.system.query("_scheduled_functions").collect()
      return rows
    })
    const before = await effects()
    await expect(f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
      pageId, locale: "en", snapshotId: older.snapshotId,
      expectedDraftGeneration: g.locale.draftGeneration,
      expectedSharedDraftGeneration: g.shared.generation,
      expectedLifecycleGeneration: g.page.lifecycleGeneration,
      expectedPublicGeneration: g.locale.publicGeneration,
      expectedReleaseGeneration: g.locale.releaseGeneration,
    })).rejects.toThrow("MEDIA_TRASHED")
    expect(await effects()).toEqual(before)
  })

  test.each(["block", "card", "rich-text"] as const)(
    "a trashed %s image refuses draft save and restores cleanly",
    blockProfile(PROFILE),
    async (kind) => {
      const f = await setup(), m = await media(f, `trashed-${kind}.png`)
      const pageId = await newPage(f, `stale-${kind}`, [])
      await trashMediaDirectly(f.t, m.mediaId)
      const save = async () => {
        if (kind !== "card") return saveBlocks(f, pageId, [kind === "block" ? heroBlock(m) : richBlock(m.url)])
        const g = await gens(f, pageId)
        return f.owner.mutation(api.cms.publication.saveSharedDraft, {
          pageId, expectedLifecycleGeneration: g.page.lifecycleGeneration,
          expectedSharedDraftGeneration: g.shared.generation, cardImageMediaId: m.mediaId,
        })
      }
      await expect(save()).rejects.toThrow("MEDIA_TRASHED")
      await f.owner.mutation(api.cms.media.restore, { id: m.mediaId })
      await expect(save()).resolves.toBeTruthy()
    }
  )

  test("publish refuses directly trashed draft media without changing clocks", blockProfile(PROFILE), async () => {
    const f = await setup(), m = await media(f, "trashed-at-publish.png")
    const pageId = await newPage(f, "trashed-at-publish", [heroBlock(m)])
    await trashMediaDirectly(f.t, m.mediaId)
    const before = await gens(f, pageId)
    await expect(publish(f, pageId)).rejects.toThrow("MEDIA_TRASHED")
    expect(await gens(f, pageId)).toEqual(before)
    await f.owner.mutation(api.cms.media.restore, { id: m.mediaId })
    await expect(publish(f, pageId)).resolves.toBeDefined()
    expect((await gens(f, pageId)).snapshotCount).toBe(before.snapshotCount + 1)
  })

  test("block save prefers a live alias over an earlier trashed alias", blockProfile(PROFILE), async () => {
    const f = await setup(), m = await media(f, "aliased.png")
    await trashMediaDirectly(f.t, m.mediaId)
    const liveId = await f.t.run(async (ctx) => {
      const old = (await ctx.db.get("media", m.mediaId))!
      return ctx.db.insert("media", {
        storageId: old.storageId, url: old.url, filename: "live-alias.png",
        size: old.size, mimeType: old.mimeType, uploadedAt: Date.now(),
      })
    })
    const pageId = await newPage(f, "live-alias", [])
    await expect(saveBlocks(f, pageId, [heroBlock(m)])).resolves.toBeTruthy()
    const refs = await f.t.run((ctx) => ctx.db.query("pagePublicationMediaReferences")
      .withIndex("by_pageId_and_sourceKind", (q) => q.eq("pageId", pageId)).take(20))
    expect(refs.some((ref) => ref.mediaId === liveId)).toBe(true)
  })
})

test.each(["item", "body", "footer"] as const)("D2 %s menu icons protect stored files in live and trashed menus", async (place) => {
  const f = await setup()
  const m = await media(f, `menu-icon-${place}.svg`)
  const menuId = await f.t.run(async (ctx) => {
    await ctx.db.patch("media", m.mediaId, { kind: "icon" })
    const section = {
      id: "group", kind: "linkGroup" as const, links: [{
        id: "link", label: { en: "Link" }, target: { type: "placeholder" as const },
        icon: { storageId: m.storageId }, iconPlacement: "right" as const,
      }],
    }
    return ctx.db.insert("menus", { slug: "primary", updatedAt: 1, nav: [{
      id: "item", label: { en: "Menu" },
      ...(place === "item" ? { icon: { storageId: m.storageId } } : {
        panel: { layout: "columns" as const, columns: [{ id: "col", sections: place === "body" ? [section] : [] }],
          ...(place === "footer" ? { footer: { sections: [section] } } : {}),
        },
      }),
    }] })
  })
  for (const trashed of [false, true]) {
    if (trashed) await f.t.run((ctx) => ctx.db.patch("menus", menuId, { deletedAt: 2 }))
    const result = (await purge(f, [m.mediaId]))[0]!
    expect(result.status).toBe("refused")
    expect(result.detail?.uses).toContainEqual({ kind: "menu", name: "primary", ...(trashed ? { inTrash: true } : {}) })
    expect(await exists(f, m.mediaId)).toBe(true)
    expect(await f.t.run((ctx) => ctx.storage.getUrl(m.storageId))).not.toBeNull()
  }
})

test("D2 submitted icon URL cannot pin another stored file", async () => {
  const f = await setup()
  const icon = await media(f, "real-icon.svg")
  const unrelated = await media(f, "unrelated.png")
  await f.t.run((ctx) => ctx.db.insert("menus", {
    slug: "primary", updatedAt: 1,
    nav: [{ id: "link", label: { en: "Link" }, icon: { storageId: icon.storageId, url: unrelated.url } }],
  }))
  expect((await purge(f, [unrelated.mediaId]))[0]!.status).toBe("purged")
  expect(await exists(f, icon.mediaId)).toBe(true)
})
