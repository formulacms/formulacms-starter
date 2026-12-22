/// <reference types="vite/client" />
import { blockProfile } from "@/test-utils/block-profile"
import { convexTest } from "convex-test"
import { describe, expect, test, vi } from "vitest"
import schema from "./schema"
import { collectMediaReferences, refreshMediaReferencesForPage } from "./lib/mediaReferences"
import type { Doc } from "./_generated/dataModel"
import * as blocks from "./lib/blocks"
import { group, image, link, list, text } from "./lib/blocks/primitives"

const modules = import.meta.glob("./**/*.ts")

/**
 * Plan 029 C10 — descriptor-image walker in `collectMediaReferences`.
 *
 * A descriptor-level `image()` field is a non-card, non-block image source.
 * The walker must emit a `descriptor-image` reference row for it, or the media
 * asset gets orphan-swept; a descriptor `link()` to a media item keeps its
 * asset the same way. A block-body arm without descriptor-level images emits
 * no descriptor rows (pre-C10 the walker only saw card and block images).
 */

async function createTestImage(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const storageId = await ctx.storage.store(
      new Blob(["x"], { type: "image/png" }),
    )
    const mediaId = await ctx.db.insert("media", {
      filename: "person.png",
      storageId,
      url: "https://example.com/person.png",
      size: 1,
      mimeType: "image/png",
      uploadedAt: Date.now(),
    })
    return { mediaId, storageId }
  })
}

describe("mediaReferences descriptor-image walker", () => {
  // Descriptor image and media-link fields, from an inline descriptor map: no
  // shipped content type declares one.
  test("descriptor images and media links emit rows at their field paths; cleared fields emit none", () => {
    const defs = {
      person: {
        sharedFields: { portrait: image().optional(), applyUrl: link().optional() },
        localizedFields: { title: text(), banner: image().optional() },
      },
    }
    const page = {
      pageType: "person",
      portrait: { mediaId: "portrait-media", storageId: "portrait-storage" },
      applyUrl: { type: "media", mediaId: "apply-media" },
      content: {
        en: { title: "Grace", banner: { storageId: "banner-storage" } },
        fr: { title: "Grace" },
      },
    } as unknown as Doc<"pages">
    expect(collectMediaReferences(page, defs)).toEqual([
      { mediaId: "portrait-media", storageId: "portrait-storage", path: "portrait", source: "descriptor-image" },
      expect.objectContaining({ mediaId: "apply-media", path: "applyUrl", source: "block-media-link" }),
      { storageId: "banner-storage", locale: "en", path: "content.en.banner", source: "descriptor-image" },
    ])
    const cleared = {
      pageType: "person",
      applyUrl: { type: "external", url: "https://example.com/apply" },
      content: { en: { title: "Grace" } },
    } as unknown as Doc<"pages">
    expect(collectMediaReferences(cleared, defs)).toEqual([])
  })

  // hero.items[].icon is a shipped item image. Named primary lists
  // use this fixture to exercise the same walker without changing the schema.
  test("named primary list links and item images share the media leaf rule", blockProfile([]), async () => {
    const t = convexTest(schema, modules)
    const media = await createTestImage(t)
    const row = group({ destination: link(), picture: image().optional(), caption: text() })
    const descriptor = {
      ...blocks.heroDef,
      primary: group({ downloads: list(row, { max: 50 }) }),
      items: list(row, { max: 50 }),
    }
    const spy = vi.spyOn(blocks, "readBlockDefinition").mockReturnValue(descriptor)
    try {
      const page = {
        pageType: "page",
        content: { en: { title: "Downloads", blocks: [{
          id: "downloads", type: "hero", enabled: true,
          primary: { downloads: [
            { destination: { type: "media", mediaId: media.mediaId }, caption: "Download" },
            { destination: { type: "external", url: "https://example.com" }, caption: JSON.stringify(media) },
            { destination: { type: "none" }, caption: "Cleared" },
          ] },
          items: [{ destination: { type: "none" }, picture: { storageId: media.storageId }, caption: "Legacy row without ID" }],
        }] } },
      } as unknown as Doc<"pages">
      expect(collectMediaReferences(page)).toEqual([
        expect.objectContaining({ mediaId: media.mediaId, locale: "en", path: "content.en.blocks[0].primary.downloads[0].destination", source: "block-media-link" }),
        { storageId: media.storageId, locale: "en", path: "content.en.blocks[0].items[0].picture", source: "block-image" },
      ])
    } finally {
      spy.mockRestore()
    }
  })

  test("block-body arm without descriptor-level images emits no descriptor-image rows", async () => {
    const t = convexTest(schema, modules)

    await t.run(async (ctx) => {
      const now = Date.now()
      const pageId = await ctx.db.insert("pages", {
        slug: "a-page",
        pageType: "page",
        status: "draft",
        content: {
          en: { title: "Page", blocks: [] },
          fr: { title: "Page", blocks: [] },
          ar: { title: "صفحة", blocks: [] },
        },
        localizedSlugs: { en: "a-page" },
        createdAt: now,
        updatedAt: now,
      })
      const doc = await ctx.db.get("pages", pageId)
      await refreshMediaReferencesForPage(ctx, doc!)

      const rows = await ctx.db.query("mediaReferences").take(5)
      expect(rows.filter((r) => r.source === "descriptor-image")).toEqual([])
    })
  })
})
