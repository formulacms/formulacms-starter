/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import schema from "./schema"
import type { Doc } from "./_generated/dataModel"
import {
  clearDocumentReferencesForPage,
  collectDocumentReferences,
  refreshDocumentReferencesForPage,
  referrerContentTypes,
} from "./lib/documentReferences"
import { group, list, relation, text } from "./lib/blocks/primitives"

const modules = import.meta.glob("./**/*.ts")

/**
 * Plan 028 C2 scanner tests. These tests lock the invariants:
 *
 *   1. A type without relation() values → zero rows inserted (regression: the
 *      scanner accidentally emitting a row for a non-relation primitive would
 *      break `by_target` deletion guards).
 *   2. Clear-for-source removes only that source's rows (by_source index).
 *   3. Refresh is idempotent — same page saved twice yields the same fan-out.
 *
 * The rows a set relation emits are checked with the factory-made test types
 * in documentReferences.types.test.ts. List relations, which the factory does
 * not make, are checked below with an inline descriptor.
 */

describe("documentReferences scanner", () => {
  test("a page with no relation() values → zero rows", async () => {
    const t = convexTest(schema, modules)

    await t.run(async (ctx) => {
      const now = Date.now()
      const pageId = await ctx.db.insert("pages", {
        slug: "page-a",
        pageType: "page",
        status: "draft",
        content: { en: { title: "Page A", blocks: [] } },
        localizedSlugs: { en: "page-a" },
        createdAt: now,
        updatedAt: now,
      })
      const doc = await ctx.db.get("pages", pageId)
      expect(doc).not.toBeNull()
      await refreshDocumentReferencesForPage(ctx, doc!)

      const rows = await ctx.db.query("documentReferences").take(10)
      expect(rows).toEqual([])
    })
  })

  test("clearDocumentReferencesForPage removes only the passed source", async () => {
    const t = convexTest(schema, modules)

    await t.run(async (ctx) => {
      const now = Date.now()
      const sourceA = await ctx.db.insert("pages", {
        slug: "source-a",
        pageType: "page",
        status: "draft",
        content: {},
        localizedSlugs: { en: "source-a" },
        createdAt: now,
        updatedAt: now,
      })
      const sourceB = await ctx.db.insert("pages", {
        slug: "source-b",
        pageType: "page",
        status: "draft",
        content: {},
        localizedSlugs: { en: "source-b" },
        createdAt: now,
        updatedAt: now,
      })
      const target = await ctx.db.insert("pages", {
        slug: "target",
        pageType: "page",
        status: "published",
        content: { en: { title: "Target", blocks: [] } },
        localizedSlugs: { en: "target" },
        createdAt: now,
        updatedAt: now,
      })

      await ctx.db.insert("documentReferences", {
        sourceId: sourceA,
        targetId: target,
        targetType: "page",
        path: "content.en.blocks[0].primary.pick",
        source: "block-body",
        updatedAt: now,
      })
      await ctx.db.insert("documentReferences", {
        sourceId: sourceB,
        targetId: target,
        targetType: "page",
        path: "content.en.blocks[0].primary.pick",
        source: "block-body",
        updatedAt: now,
      })

      await clearDocumentReferencesForPage(ctx, sourceA)

      const remaining = await ctx.db.query("documentReferences").take(10)
      expect(remaining.length).toBe(1)
      expect(remaining[0]!.sourceId).toBe(sourceB)
    })
  })

  test("refresh is idempotent — no growth on repeated calls", async () => {
    const t = convexTest(schema, modules)

    await t.run(async (ctx) => {
      const now = Date.now()
      const pageId = await ctx.db.insert("pages", {
        slug: "idempotent",
        pageType: "page",
        status: "draft",
        content: { en: { title: "Idempotent", blocks: [] } },
        localizedSlugs: { en: "idempotent" },
        createdAt: now,
        updatedAt: now,
      })
      const doc = await ctx.db.get("pages", pageId)
      expect(doc).not.toBeNull()

      await refreshDocumentReferencesForPage(ctx, doc!)
      await refreshDocumentReferencesForPage(ctx, doc!)
      await refreshDocumentReferencesForPage(ctx, doc!)

      const rows = await ctx.db.query("documentReferences").take(10)
      expect(rows).toEqual([])
    })
  })

  test("by_target index lists all sources referencing a target", async () => {
    const t = convexTest(schema, modules)

    await t.run(async (ctx) => {
      const now = Date.now()
      const sourceA = await ctx.db.insert("pages", {
        slug: "src-a",
        pageType: "page",
        status: "draft",
        content: {},
        localizedSlugs: { en: "src-a" },
        createdAt: now,
        updatedAt: now,
      })
      const sourceB = await ctx.db.insert("pages", {
        slug: "src-b",
        pageType: "page",
        status: "draft",
        content: {},
        localizedSlugs: { en: "src-b" },
        createdAt: now,
        updatedAt: now,
      })
      const target = await ctx.db.insert("pages", {
        slug: "shared-target",
        pageType: "page",
        status: "published",
        content: { en: { title: "Shared", blocks: [] } },
        localizedSlugs: { en: "shared-target" },
        createdAt: now,
        updatedAt: now,
      })

      await ctx.db.insert("documentReferences", {
        sourceId: sourceA,
        targetId: target,
        targetType: "page",
        path: "related[0]",
        source: "shared-field",
        updatedAt: now,
      })
      await ctx.db.insert("documentReferences", {
        sourceId: sourceB,
        targetId: target,
        targetType: "page",
        path: "content.en.blocks[0].primary.pick",
        source: "block-body",
        updatedAt: now,
      })

      const rowsToTarget = await ctx.db
        .query("documentReferences")
        .withIndex("by_target", (q) => q.eq("targetId", target))
        .take(10)

      expect(rowsToTarget.length).toBe(2)
      const sourceIds = new Set(rowsToTarget.map((r) => r.sourceId))
      expect(sourceIds).toEqual(new Set([sourceA, sourceB]))
    })
  })
})

describe("referrerContentTypes (delete guard derivation)", () => {
  test("a relation added to any descriptor protects its target type, shared or localized, nested or not", () => {
    // Synthetic type names: the derivation reads only the field maps given.
    const speaker = "speaker" as never
    const sponsor = "sponsor" as never
    const none = {}
    const defs = {
      talk: {
        sharedFields: { speakers: list(relation({ pageTypes: [speaker] })) },
        localizedFields: { title: text() },
      },
      venue: {
        sharedFields: none,
        localizedFields: { host: relation({ pageTypes: [speaker, sponsor] }) },
      },
      note: { sharedFields: { body: text() }, localizedFields: none },
    }
    expect([...referrerContentTypes(speaker, defs)].sort()).toEqual([
      "talk",
      "venue",
    ])
    expect([...referrerContentTypes(sponsor, defs)]).toEqual(["venue"])
    expect([...referrerContentTypes("note", defs)]).toEqual([])
  })
})

describe("collectDocumentReferences with list(relation) fields", () => {
  // Synthetic type and IDs: the collector reads only the field maps given.
  const target = "speaker" as never
  const defs = {
    talk: {
      sharedFields: { speakers: list(relation({ pageTypes: [target] })) },
      localizedFields: {
        title: text(),
        picks: list(group({ person: relation({ pageTypes: [target] }), note: text() })),
      },
    },
  }

  test("one reference per set list item, indexed by its position, shared and per language", () => {
    const page = {
      _id: "talk-1",
      pageType: "talk",
      speakers: [{ pageId: "lead" }, { pageId: "co" }],
      content: {
        en: { title: "Talk", picks: [{ note: "no person" }, { person: { pageId: "lead" }, note: "a" }] },
        fr: { title: "Exposé", picks: [{ person: { pageId: "co" }, note: "b" }] },
      },
    } as unknown as Doc<"pages">
    expect(collectDocumentReferences(page, defs)).toEqual([
      { targetId: "lead", path: "speakers[0]", source: "shared-field" },
      { targetId: "co", path: "speakers[1]", source: "shared-field" },
      { targetId: "lead", sourceLocale: "en", path: "content.en.picks[1].person", source: "localized-field" },
      { targetId: "co", sourceLocale: "fr", path: "content.fr.picks[0].person", source: "localized-field" },
    ])
  })

  test("an empty or cleared list emits nothing", () => {
    const page = {
      _id: "talk-2",
      pageType: "talk",
      speakers: [],
      content: { en: { title: "Talk", picks: [{ note: "cleared" }] } },
    } as unknown as Doc<"pages">
    expect(collectDocumentReferences(page, defs)).toEqual([])
  })
})
