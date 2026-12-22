import { asFixtureCards, fixtureCardsType, fixtureCardsDef, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal())
})
/// <reference types="vite/client" />

import { describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import { blockProfile, createInstalledSampleBlock } from "../test-utils/block-profile"
import { blockDefs, INSTALLED_BLOCK_TYPES, type Block, type ButtonField } from "./lib/blocks"
import heroSpecimen from "./lib/blocks/__fixtures__/page-creator-hero.json"
import { image, link, relation } from "./lib/blocks/primitives"
import { formatCopyName } from "./lib/copyNaming"
import { readCurrentSnapshotProjection } from "./lib/publishing/snapshots"
import { allDuplicateRows, duplicateForbiddenTables } from "../test-utils/page-duplicate-rows"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "page-duplicate-owner", tokenIdentifier: "page-duplicate-owner" }
type App = ReturnType<typeof convexTest>
type Owner = ReturnType<App["withIdentity"]>
const forbiddenTables = duplicateForbiddenTables

async function fixture(locales = ["en", "fr", "de"]) {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homeId = await create(owner, { slug: "home", locales: ["en"] })
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Copy fixture", siteUrl: "", defaultLocale: "en", enabledLocales: locales,
    homePageId: homeId, updatedAt: Date.now(),
  }))
  return { t, owner, homeId }
}

function create(owner: Owner, options: {
  slug?: string; locales?: string[]; pageType?: "page";
  parentId?: Id<"pages">; siblingOrder?: number; blocks?: Block[];
} = {}) {
  const { slug = "product", locales = ["en", "fr"], pageType = "page", blocks = [] } = options
  return owner.mutation(api.cms.pages.create, {
    slug, pageType, status: "draft", parentId: options.parentId, siblingOrder: options.siblingOrder,
    content: Object.fromEntries(locales.map((locale) => [locale, {
      title: `${locale} ${slug}`, metaTitle: `${locale} search`, metaDescription: `${locale} description`, blocks,
    }])),
  })
}

function duplicate(owner: Owner, pageId: Id<"pages">, locale = "en") {
  return owner.mutation(api.cms.publication.duplicatePage, { pageId, locale })
}

function publish(owner: Owner, pageId: Id<"pages">, locale = "en") {
  return owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale, expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
}

function pageRows(t: App, pageId: Id<"pages">) {
  return t.run(async (ctx) => ({
    page: await ctx.db.get("pages", pageId),
    shared: await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique(),
    drafts: await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId)).collect(),
    states: await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).collect(),
    lifecycle: await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique(),
    blockRefs: await ctx.db.query("pagePublicationBlockReferences").withIndex("by_pageId_and_sourceKind", (q) => q.eq("pageId", pageId)).collect(),
    documentRefs: await ctx.db.query("pagePublicationDocumentReferences").withIndex("by_pageId_and_sourceKind", (q) => q.eq("pageId", pageId)).collect(),
    mediaRefs: await ctx.db.query("pagePublicationMediaReferences").withIndex("by_pageId_and_sourceKind", (q) => q.eq("pageId", pageId)).collect(),
  }))
}

function forbiddenRows(t: App) {
  return t.run(async (ctx) => Object.fromEntries(await Promise.all(forbiddenTables.map(async (table) => [
    table, await ctx.db.query(table).collect(),
  ]))))
}

async function assertUnpublished(t: App, pageId: Id<"pages">, locales: string[]) {
  const rows = await pageRows(t, pageId)
  expect(rows.page).toMatchObject({ status: "draft" })
  expect(rows.page?.content).toBeUndefined()
  expect(rows.lifecycle).toMatchObject({ lifecycleState: "active", lifecycleGeneration: 1 })
  expect(rows.drafts.map((draft) => draft.locale).sort()).toEqual([...locales].sort())
  expect(rows.states.map((state) => state.locale).sort()).toEqual([...locales].sort())
  for (const state of rows.states) {
    expect(state).toMatchObject({ draftGeneration: 1, publicGeneration: 0, releaseGeneration: 0, hasCurrentSnapshot: false })
    expect(state.currentSnapshotId).toBeUndefined()
    expect(state.draftBaseSnapshotId).toBeUndefined()
    expect(state.currentPath).toBeUndefined()
  }
  return rows
}

async function enrichSavedLanguages(t: App, pageId: Id<"pages">) {
  await t.run(async (ctx) => {
    const drafts = await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId)).collect()
    for (const draft of drafts) {
      if (draft.pageType !== "page") throw new Error("Wrong fixture type")
      await ctx.db.patch("pageLocaleDrafts", draft._id, {
        slug: `${draft.locale}-product`,
        content: { ...draft.content, seo: { ogTitle: `${draft.locale} social`, keywords: [draft.locale], noIndex: true } },
        updatedBy: { kind: "migration", migrationRunId: "source-attribution" },
        createdAt: 1, updatedAt: 2,
      })
    }
    const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique())!
    await ctx.db.patch("pageSharedDrafts", shared._id, {
      system: { ...shared.system, template: "saved-template", displayMode: "both", seo: { canonicalUrl: "https://original.test/product", ogImage: "https://original.test/share.png" } },
      updatedBy: { kind: "migration", migrationRunId: "source-attribution" },
      createdAt: 1, updatedAt: 2,
    })
    // The retained row deliberately disagrees: Shared Draft is authoritative.
    await ctx.db.patch("pages", pageId, { template: "retained-template" })
  })
}

describe("whole-page saved-content duplication", () => {
  test("duplicates French with AI off and no configured AI keys", async () => {
    for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, undefined)
    try {
      const { t, owner } = await fixture(["en", "fr"])
      await t.run((ctx) => ctx.db.insert("cmsModuleState", {
        key: "owner", configurationVersion: 1, enabledModules: [],
      }))
      const state = await owner.query(api.cms.modules.effective, {})
      expect(state.modules.find((module) => module.id === "ai")).toMatchObject({ outcome: "off" })
      const source = await create(owner, { slug: "brunch" })
      const result = await duplicate(owner, source, "fr")
      const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
      expect(result.locale).toBe("fr")
      expect(copy.drafts.find((draft) => draft.locale === "fr")?.content.title).toBe("fr brunch")
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test.each([
    ["page", "draft"], ["page", "snapshot"],
  ] as const)("%s preserves saved legacy rich text from its %s", blockProfile(["rich-text"]), async (pageType, storage) => {
    const { t, owner } = await fixture(["en", "fr"])
    const source = await create(owner, { pageType, blocks: [createInstalledSampleBlock("rich-text")] })
    const bodies = { en: "<p>Saved owner text</p>", fr: "Texte ancien enregistré" }
    await t.run(async (ctx) => {
      const drafts = await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", source)).collect()
      for (const draft of drafts) {
        if (draft.pageType !== pageType) throw new Error("Wrong fixture type")
        const block = draft.content.blocks![0]
        if (block.type !== "rich-text") throw new Error("Wrong fixture block")
        // Seed earlier-release content directly; authored HTML still refuses.
        await ctx.db.patch("pageLocaleDrafts", draft._id, {
          // Owner 2026-12-06: retain the required heading when replacing body copy.
          content: { ...draft.content, blocks: [{ ...block, primary: { ...block.primary, body: bodies[draft.locale as keyof typeof bodies] } }] },
        })
      }
    })
    if (storage === "snapshot") {
      for (const locale of ["en", "fr"]) await publish(owner, source, locale)
      expect((await pageRows(t, source)).drafts).toEqual([])
    }
    const original = await pageRows(t, source)
    const forbidden = await forbiddenRows(t)
    const result = await duplicate(owner, source, "fr")
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
    const editor = await owner.query(api.cms.pages.getForEdit, { id: result.pageId })
    for (const draft of copy.drafts) {
      if (draft.pageType !== pageType) throw new Error("Wrong copy type")
      expect(draft.content.blocks?.[0]).toMatchObject({
        type: "rich-text", primary: { body: bodies[draft.locale as keyof typeof bodies] },
      })
      expect(editor?.page.content?.[draft.locale]).toEqual(draft.content)
    }
    expect(await pageRows(t, source)).toEqual(original)
    expect(await forbiddenRows(t)).toEqual(forbidden)
  })

  test("authored legacy rich text still refuses without writing", blockProfile(["rich-text"]), async () => {
    const { t, owner } = await fixture()
    const block = createInstalledSampleBlock("rich-text")
    block.primary.body = "<p>Unsaved authored HTML</p>"
    const before = await allRows(t)
    await expect(create(owner, { blocks: [block] })).rejects.toThrow("Invalid rich-text content")
    expect(await allRows(t)).toEqual(before)
  })

  test.each([
    ["source", "archive"], ["source", "trash"],
    ["parent", "archive"], ["parent", "trash"],
    ["address holder", "archive"], ["address holder", "trash"],
  ] as const)("restored %s uses lifecycle authority after %s despite retained flags", async (subject, operation) => {
    const { t, owner } = await fixture(["en", "fr"])
    const parentId = subject === "parent" ? await create(owner, { slug: "parent" }) : undefined
    const source = await create(owner, { parentId })
    const target = parentId ?? (subject === "address holder"
      ? await create(owner, { slug: "product-copy-01" }) : source)
    await t.run((ctx) => ctx.db.patch("pages", target, operation === "archive"
      ? { status: "archived" } : { deletedAt: 123 }))
    const stopped = await owner.mutation(operation === "archive"
      ? api.cms.publication.archivePage : api.cms.publication.softDeletePage, {
      pageId: target, expectedLifecycleGeneration: 1,
    })
    if (subject !== "address holder") {
      const before = await allRows(t)
      await expect(duplicate(owner, source)).rejects.toThrow(subject === "source"
        ? "PAGE_PUBLICATION_LIFECYCLE_STALE" : "PAGE_PARENT_UNAVAILABLE")
      expect(await allRows(t)).toEqual(before)
    }
    const restored = await owner.mutation(operation === "archive"
      ? api.cms.publication.restorePage : api.cms.publication.restoreSoftDeletedPage, {
      pageId: target, expectedLifecycleGeneration: stopped.lifecycleGeneration,
    })
    const original = await pageRows(t, target)
    expect(original.lifecycle).toMatchObject({ lifecycleState: "active", lifecycleGeneration: restored.lifecycleGeneration })
    expect(original.page).toMatchObject(operation === "archive" ? { status: "archived" } : { deletedAt: 123 })
    if (subject === "source") {
      const before = await allRows(t)
      await expect(owner.mutation(api.cms.publication.duplicatePage, {
        pageId: source, locale: "en", expectedLifecycleGeneration: stopped.lifecycleGeneration,
      })).rejects.toThrow("PAGE_PUBLICATION_LIFECYCLE_STALE")
      expect(await allRows(t)).toEqual(before)
    }
    const result = await owner.mutation(api.cms.publication.duplicatePage, {
      pageId: source, locale: "en", expectedLifecycleGeneration: subject === "source" ? restored.lifecycleGeneration : 1,
    })
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
    expect(copy.shared?.system.parentId).toBe(parentId)
    expect(copy.drafts.every((draft) => draft.slug === (subject === "address holder" ? "product-copy-02" : "product-copy-01"))).toBe(true)
    expect(await pageRows(t, target)).toEqual(original)
  })

  test.each(["en", "fr"])("pending backfill copies effective legacy values in %s through the editor and publication", async (legacyLocale) => {
    const { t, owner } = await fixture(["en", "fr"])
    const source = await create(owner)
    const sharedSeo = {
      ogTitle: "Legacy social title", ogDescription: "Legacy social description",
      noIndex: true, noFollow: true, keywords: ["legacy"], focusKeyword: "Legacy focus",
      structuredData: '{"@type":"WebPage"}', metaTitle: "Legacy search", metaDescription: "Legacy description",
    }
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", settings._id, { legacySharedFieldsLocale: legacyLocale })
      const rows = await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", source)).collect()
      for (const draft of rows) {
        if (draft.pageType !== "page") throw new Error("Wrong fixture type")
        await ctx.db.patch("pageLocaleDrafts", draft._id, {
          content: { ...draft.content, metaTitle: "", metaDescription: "", seo: { noFollow: false } },
        })
      }
      const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
      await ctx.db.patch("pageSharedDrafts", shared._id, {
        system: { ...shared.system, seo: sharedSeo, cardExcerpt: "Legacy card" },
      })
      const lifecycle = (await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
      await ctx.db.patch("pagePublicationPageStates", lifecycle._id, { perLanguageFieldsBackfill: undefined })
    })
    const before = JSON.stringify(await pageRows(t, source))
    const sourceEditor = await owner.query(api.cms.pages.getForEdit, { id: source })
    const forbidden = await forbiddenRows(t)
    // Opening the other language must not choose ownership of legacy text.
    const result = await duplicate(owner, source, legacyLocale === "en" ? "fr" : "en")
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
    expect(copy.lifecycle?.perLanguageFieldsBackfill).toBeDefined()
    expect(await forbiddenRows(t)).toEqual(forbidden)
    const editor = await owner.query(api.cms.pages.getForEdit, { id: result.pageId })
    for (const locale of ["en", "fr"]) {
      const draft = copy.drafts.find((draft) => draft.locale === locale)!
      if (draft.pageType !== "page") throw new Error("Wrong fixture type")
      const content = draft.content
      const original = sourceEditor?.page.content?.[locale]
      expect(original).toBeDefined()
      expect(content).toEqual(original)
      expect(content.seo).toEqual(locale === legacyLocale ? {
        ogTitle: sharedSeo.ogTitle, ogDescription: sharedSeo.ogDescription,
        noIndex: true, noFollow: false, keywords: sharedSeo.keywords,
        focusKeyword: sharedSeo.focusKeyword, structuredData: sharedSeo.structuredData,
      } : { noIndex: true, noFollow: false })
      expect(content.cardExcerpt).toBe(locale === legacyLocale ? "Legacy card" : undefined)
      expect(content.metaTitle).toBe(locale === legacyLocale ? sharedSeo.metaTitle : "")
      expect(content.metaDescription).toBe(locale === legacyLocale ? sharedSeo.metaDescription : "")
      expect(editor?.page.content?.[locale]).toEqual(content)
      await publish(owner, result.pageId, locale)
      const snapshot = await t.run((ctx) => readCurrentSnapshotProjection(ctx, result.pageId, locale))
      expect(snapshot?.payload.localized.content).toEqual(content)
    }
    expect(JSON.stringify(await pageRows(t, source))).toBe(before)
  })

  test("a completed backfill never refills cleared localized values from lingering shared values", async () => {
    const { t, owner } = await fixture(["en", "fr"])
    const source = await create(owner)
    await t.run(async (ctx) => {
      const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
      await ctx.db.patch("pageSharedDrafts", shared._id, {
        system: { ...shared.system, seo: { ogTitle: "Old title", noIndex: true }, cardExcerpt: "Old excerpt" },
      })
    })
    const original = await pageRows(t, source)
    const result = await duplicate(owner, source)
    const copy = await pageRows(t, result.pageId)
    for (const draft of copy.drafts) {
      expect(draft.content.seo).toBeUndefined()
      expect(draft.content.cardExcerpt).toBeUndefined()
    }
    expect(await pageRows(t, source)).toEqual(original)
  })

  test.each(["page"] as const)("%s copies every saved language and shared values, leaves a missing translation missing", async (pageType) => {
    const { t, owner } = await fixture()
    const pageId = await create(owner, { pageType })
    await enrichSavedLanguages(t, pageId)
    const original = await pageRows(t, pageId)
    const forbidden = await forbiddenRows(t)
    const result = await duplicate(owner, pageId, "fr")
    expect(result.locale).toBe("fr")
    expect(result.pageId).not.toBe(pageId)
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
    expect(copy.page?.pageType).toBe(pageType)
    expect(copy.shared?.system).toEqual({
      ...original.shared!.system, siblingOrder: copy.shared!.system.siblingOrder,
      seo: { ogImage: "https://original.test/share.png" },
    })
    expect(copy.shared?.system.template).toBe("saved-template")
    expect(copy.shared?.descriptor).toEqual(original.shared?.descriptor)
    expect(copy.shared?.updatedBy).toMatchObject({ kind: "owner", tokenIdentifier: OWNER.tokenIdentifier })
    expect(copy.shared?.updatedBy).not.toEqual(original.shared?.updatedBy)
    expect(copy.shared?.createdAt).not.toBe(1)
    for (const locale of ["en", "fr"]) {
      const old = original.drafts.find((draft) => draft.locale === locale)!
      expect(copy.drafts.find((draft) => draft.locale === locale)?.content).toHaveProperty("heading", (old.content as {heading?:string}).heading)
      expect(copy.drafts.find((draft) => draft.locale === locale)).toMatchObject({
        slug: `${locale}-product-copy-01`,
        content: old.content,
        updatedBy: { kind: "owner", tokenIdentifier: OWNER.tokenIdentifier },
      })
    }
    expect(await pageRows(t, pageId)).toEqual(original)
    expect(await forbiddenRows(t)).toEqual(forbidden)
  })

  test.each(["page"] as const)("%s preserves each language's Heading and title and keeps copy addresses when copying a copy", async (pageType) => {
    const { t, owner } = await fixture(["en", "fr"])
    const source = await owner.mutation(api.cms.pages.create, {
      slug: "about", pageType, status: "draft",
      content: { en: { title: "About", blocks: [] }, fr: { title: "À propos", blocks: [] } },
    })
    await t.run(async (ctx) => {
      const draft = (await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", source).eq("locale", "fr")).unique())!
      await ctx.db.patch("pageLocaleDrafts", draft._id, { slug: "a-propos" })
    })
    const original = await pageRows(t, source)
    const first = await duplicate(owner, source, "en")
    const second = await duplicate(owner, first.pageId, "fr")
    for (const [result, nn] of [[first, "01"], [second, "02"]] as const) {
      const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
      expect(copy.drafts.find((draft) => draft.locale === "en")).toMatchObject({
        slug: `about-copy-${nn}`, content: { title: "About" },
      })
      expect(copy.drafts.find((draft) => draft.locale === "fr")).toMatchObject({
        slug: `a-propos-copy-${nn}`, content: { title: "À propos" },
      })
    }
    expect(await pageRows(t, source)).toEqual(original)
  })

  test("published content without a draft uses its verified baseline; a newer saved draft wins", async () => {
    const { t, owner } = await fixture()
    const pageId = await create(owner)
    await enrichSavedLanguages(t, pageId)
    await publish(owner, pageId, "en")
    await publish(owner, pageId, "fr")
    expect((await pageRows(t, pageId)).drafts).toEqual([])
    const baseline = await duplicate(owner, pageId)
    const first = await assertUnpublished(t, baseline.pageId, ["en", "fr"])
    expect(first.drafts.find((draft) => draft.locale === "en")).toMatchObject({ slug: "en-product-copy-01", content: { title: "en product", seo: { ogTitle: "en social" } } })
    const states = (await pageRows(t, pageId)).states
    const fr = states.find((state) => state.locale === "fr")!
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId, locale: "fr", slug: "nouveau-produit", expectedDraftGeneration: fr.draftGeneration,
      expectedLifecycleGeneration: 1,
      draft: { pageType: "page", localized: { title: "Nouveau produit", metaTitle: "Nouvelle recherche" }, blocks: [] },
    })
    const original = await pageRows(t, pageId)
    const forbidden = await forbiddenRows(t)
    const next = await duplicate(owner, pageId, "fr")
    const second = await assertUnpublished(t, next.pageId, ["en", "fr"])
    expect(second.drafts.find((draft) => draft.locale === "en")?.slug).toBe("en-product-copy-02")
    expect(second.drafts.find((draft) => draft.locale === "fr")).toMatchObject({ slug: "nouveau-produit-copy-02", content: { title: "Nouveau produit", metaTitle: "Nouvelle recherche" } })
    expect(await pageRows(t, pageId)).toEqual(original)
    expect(await forbiddenRows(t)).toEqual(forbidden)
  })

  test("repeated duplication and duplication of a copy use one shared increasing number", async () => {
    const { t, owner } = await fixture()
    const source = await create(owner)
    const first = await duplicate(owner, source)
    const second = await duplicate(owner, source)
    const third = await duplicate(owner, first.pageId)
    for (const [result, nn] of [[first, "01"], [second, "02"], [third, "03"]] as const) {
      const copy = await pageRows(t, result.pageId)
      expect(copy.drafts.map((draft) => draft.slug)).toEqual([`product-copy-${nn}`, `product-copy-${nn}`])
      for (const draft of copy.drafts) expect(draft.content.title).toBe(`${draft.locale} product`)
    }
  })

  test("a collision in only one language advances every language, including its title", async () => {
    const { t, owner } = await fixture()
    const source = await create(owner)
    await create(owner, { slug: "product-copy-01", locales: ["fr"] })
    const result = await duplicate(owner, source)
    const copy = await pageRows(t, result.pageId)
    for (const draft of copy.drafts) {
      expect(draft.slug).toBe("product-copy-02")
      expect(draft.content.title).toBe(`${draft.locale} product`)
    }
  })

  test("a published claim also advances the suffix after its draft disappears", async () => {
    const { t, owner } = await fixture()
    const source = await create(owner)
    const holder = await create(owner, { slug: "product-copy-01", locales: ["fr"] })
    await publish(owner, holder, "fr")
    expect((await pageRows(t, holder)).drafts).toEqual([])
    const result = await duplicate(owner, source)
    expect((await pageRows(t, result.pageId)).drafts.every((draft) => draft.slug === "product-copy-02")).toBe(true)
  })

  test("shared parent is retained, the copy sorts last and its address follows the parent", async () => {
    const { t, owner } = await fixture()
    const parentId = await create(owner, { slug: "catalogue" })
    await publish(owner, parentId, "en")
    await publish(owner, parentId, "fr")
    const source = await create(owner)
    const sibling = await create(owner, { slug: "other" })
    await t.run(async (ctx) => {
      for (const [pageId, siblingOrder] of [[source, 2], [sibling, 9]] as const) {
        const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique())!
        await ctx.db.patch("pageSharedDrafts", shared._id, { system: { ...shared.system, parentId, siblingOrder } })
      }
    })
    const result = await duplicate(owner, source)
    const copy = await pageRows(t, result.pageId)
    expect(copy.shared?.system).toMatchObject({ parentId, siblingOrder: 10 })
    const editor = await owner.query(api.cms.pages.getForEdit, { id: result.pageId })
    expect(editor?.page.parentId).toBe(parentId)
    const rows = await owner.query(api.cms.publication.listAdminPages, { paginationOpts: { cursor: null, numItems: 50 }, scope: "content" })
    const projected = rows.page.find((row) => row._id === result.pageId)!
    expect(projected.locales.filter((locale) => ["en", "fr"].includes(locale.locale)).map((locale) => locale.path)).toEqual(["/catalogue/product-copy-01", "/catalogue/product-copy-01"])
  })

  test("the same identifier under another parent does not consume a copy number", async () => {
    const { t, owner } = await fixture()
    const parentId = await create(owner, { slug: "elsewhere" })
    await publish(owner, parentId, "en")
    await publish(owner, parentId, "fr")
    await create(owner, { slug: "product-copy-01", parentId })
    const source = await create(owner)
    const result = await duplicate(owner, source)
    expect((await pageRows(t, result.pageId)).drafts.every((draft) => draft.slug === "product-copy-01")).toBe(true)
  })

  test("80-character identifiers keep their padded suffix and copies do not compound it", async () => {
    const { t, owner } = await fixture()
    const source = await create(owner, { slug: "a".repeat(80) })
    const first = await duplicate(owner, source)
    const second = await duplicate(owner, first.pageId)
    for (const [result, nn] of [[first, "01"], [second, "02"]] as const) {
      for (const draft of (await pageRows(t, result.pageId)).drafts) {
        expect(draft.slug).toHaveLength(80)
        expect(draft.slug).toBe(`${"a".repeat(72)}-copy-${nn}`)
      }
    }
  })

  test("a home copy is an ordinary draft and does not replace the site home", async () => {
    const { t, owner, homeId } = await fixture()
    const result = await duplicate(owner, homeId)
    await assertUnpublished(t, result.pageId, ["en"])
    const settings = await t.run((ctx) => ctx.db.query("siteSettings").unique())
    expect(settings?.homePageId).toBe(homeId)
    const rows = await owner.query(api.cms.publication.listAdminPages, { paginationOpts: { cursor: null, numItems: 50 }, scope: "content" })
    expect(rows.page.find((row) => row._id === result.pageId)?.locales.find((locale) => locale.locale === "en")?.path).toBe("/home-copy-01")
  })

  test("a home identifier does not reserve an ordinary page's copy address", async () => {
    const { t, owner, homeId } = await fixture()
    const source = await create(owner)
    await t.run(async (ctx) => {
      const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", homeId).eq("locale", "en")).unique())!
      await ctx.db.patch("pageLocaleDrafts", draft._id, { slug: "product-copy-01" })
    })
    const result = await duplicate(owner, source)
    expect((await pageRows(t, result.pageId)).drafts.every((draft) => draft.slug === "product-copy-01")).toBe(true)
  })

  test("a cleared language stays absent even when its publication-state row remains", async () => {
    const { t, owner } = await fixture()
    const source = await create(owner)
    await owner.mutation(api.cms.publication.deleteLocaleContent, {
      pageId: source, locale: "fr", expectedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1,
    })
    const original = await pageRows(t, source)
    const result = await duplicate(owner, source)
    await assertUnpublished(t, result.pageId, ["en"])
    expect(await pageRows(t, source)).toEqual(original)
  })

  test("the copy loads in the editor and a no-edit save keeps every localized value", async () => {
    const { owner } = await fixture()
    const source = await create(owner)
    const result = await duplicate(owner, source)
    const loaded = await owner.query(api.cms.pages.getForEdit, { id: result.pageId })
    if (loaded?.page.pageType !== "page") throw new Error("Missing editor copy")
    const en = loaded.page.content?.en
    if (!en) throw new Error("Missing English copy")
    const { blocks, ...localized } = en
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: result.pageId, locale: "en", slug: loaded.page.slug,
      expectedDraftGeneration: 1, expectedLifecycleGeneration: 1,
      draft: { pageType: "page", localized, blocks: blocks ?? [] },
    })
    const reloaded = await owner.query(api.cms.pages.getForEdit, { id: result.pageId })
    expect(reloaded?.page.content).toEqual(loaded.page.content)
  })

  test("copy numbering refuses at 99 without inserting any records", async () => {
    const { t, owner } = await fixture(["en"])
    const source = await create(owner, { locales: ["en"] })
    const attribution = (await pageRows(t, source)).shared!.updatedBy
    // This is the supported copy-policy boundary, not a database stress test.
    await t.run(async (ctx) => {
      for (let n = 1; n <= 99; n++) {
        const slug = `product-copy-${String(n).padStart(2, "0")}`
        const pageId = await ctx.db.insert("pages", { pageType: "page", slug, status: "draft", createdAt: 1, updatedAt: 1 })
        await ctx.db.insert("pagePublicationPageStates", { pageId, modelVersion: 1, lifecycleState: "active", lifecycleGeneration: 1, createdAt: 1, updatedAt: 1 })
        await ctx.db.insert("pageSharedDrafts", { pageId, pageType: "page", generation: 1, system: {}, descriptor: {}, updatedBy: attribution, createdAt: 1, updatedAt: 1 })
        await ctx.db.insert("pageLocalePublicationStates", { pageId, locale: "en", draftGeneration: 1, publicGeneration: 0, releaseGeneration: 0, hasCurrentSnapshot: false, updatedAt: 1 })
        await ctx.db.insert("pageLocaleDrafts", { pageId, pageType: "page", locale: "en", generation: 1, slug, content: { title: `Product copy ${n}`, blocks: [] }, updatedBy: attribution, createdAt: 1, updatedAt: 1 })
      }
    })
    const before = await allRows(t)
    await expect(duplicate(owner, source)).rejects.toThrow("PAGE_COPY_LIMIT")
    expect(await allRows(t)).toEqual(before)
  })
})

const allRows = allDuplicateRows

describe("duplicate refusals are atomic", () => {
  test.each(["missing", "archived", "trashed"] as const)("%s parent writes nothing", async (kind) => {
    const { t, owner } = await fixture()
    const parentId = await create(owner, { slug: "parent" })
    const source = await create(owner, { parentId })
    await t.run(async (ctx) => {
      if (kind === "missing") {
        await ctx.db.delete("pages", parentId)
      } else {
        const state = (await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", parentId)).unique())!
        await ctx.db.patch("pagePublicationPageStates", state._id, { lifecycleState: kind })
      }
    })
    const before = await allRows(t)
    await expect(duplicate(owner, source)).rejects.toThrow("PAGE_PARENT_UNAVAILABLE")
    expect(await allRows(t)).toEqual(before)
  })

  test.each(["not-owner", "archived", "trashed", "purging", "parent-purging", "disabled-locale", "missing-language", "stale-lifecycle", "invalid-authority"] as const)("%s writes nothing", async (kind) => {
    const { t, owner } = await fixture()
    const source = await create(owner)
    let locale = "en"
    let expectedLifecycleGeneration: number | undefined
    await t.run(async (ctx) => {
      const lifecycle = (await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
      if (kind === "archived" || kind === "trashed") await ctx.db.patch("pagePublicationPageStates", lifecycle._id, { lifecycleState: kind })
      if (kind === "purging") await ctx.db.insert("pagePurges", { pageId: source, slug: "product", localizedTitles: { en: "en product", fr: "fr product" }, phase: "drafts", requestedAt: 1, updatedAt: 1, attempts: 0 })
      if (kind === "parent-purging") {
        const parentId = await ctx.db.insert("pages", { slug: "parent", pageType: "page", status: "draft", createdAt: 1, updatedAt: 1 })
        const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
        await ctx.db.patch("pageSharedDrafts", shared._id, { system: { ...shared.system, parentId } })
        await ctx.db.insert("pagePurges", { pageId: parentId, slug: "parent", localizedTitles: {}, phase: "drafts", requestedAt: 1, updatedAt: 1, attempts: 0 })
      }
      if (kind === "invalid-authority") {
        const authority = (await ctx.db.query("pagePublicationCutover").unique())!
        await ctx.db.patch("pagePublicationCutover", authority._id, { phase: "legacy" })
      }
    })
    if (kind === "disabled-locale") locale = "unknown"
    if (kind === "missing-language") locale = "de"
    if (kind === "stale-lifecycle") expectedLifecycleGeneration = 9
    const caller = kind === "not-owner" ? t.withIdentity({ subject: "another-editor" }) : owner
    // Establish the non-owner's test-only auth session before the no-write snapshot.
    if (kind === "not-owner") await expect(caller.query(api.cms.pages.getForEdit, { id: source })).resolves.toBeNull()
    const before = await allRows(t)
    const codes = {
      "not-owner": "CMS_OWNER_REQUIRED", archived: "PAGE_PUBLICATION_LIFECYCLE_STALE", trashed: "PAGE_PUBLICATION_LIFECYCLE_STALE",
      purging: "PAGE_PURGE_IN_PROGRESS", "parent-purging": "PAGE_PURGE_IN_PROGRESS",
      "disabled-locale": "LOCALE_NOT_ENABLED", "missing-language": "PAGE_LOCALE_DRAFT_REQUIRED", "stale-lifecycle": "PAGE_PUBLICATION_LIFECYCLE_STALE",
      "invalid-authority": "PUBLISHED_SNAPSHOT",
    }
    await expect(caller.mutation(api.cms.publication.duplicatePage, { pageId: source, locale, expectedLifecycleGeneration })).rejects.toThrow(codes[kind])
    expect(await allRows(t)).toEqual(before)
  })
})

function usageCount(t: App) {
  return t.run(async (ctx) => (await ctx.db.query("blockOccurrenceCounts").collect()).reduce((sum, row) => sum + row.count, 0))
}

// No shipped page block declares a relation today. Extend the retained FAQ fixture's
// descriptor and its nested validator together, as primary-list writer tests
// do, so duplication covers references without depending on an optional Hero.
async function withPageReferences(run: () => Promise<void>) {
  const primary = fixtureCardsDef.primary
  const fields = {
    relatedPage: relation({ pageTypes: ["page"] }).optional(),
    relatedLink: link().optional(),
    image: image().optional(),
  }
  for (const [name, field] of Object.entries(fields)) {
    Reflect.set(primary.config.fields, name, field)
    Reflect.set(primary.validator.fields, name, field.validator)
  }
  try {
    await run()
  } finally {
    for (const name of Object.keys(fields)) {
      Reflect.deleteProperty(primary.config.fields, name)
      Reflect.deleteProperty(primary.validator.fields, name)
    }
  }
}

describe("copy owns its content and accounting", () => {
  test("blocks, repeated items, rich text, media and page references survive with fresh row identities", blockProfile([]), async () => withPageReferences(async () => {
    const { t, owner, homeId } = await fixture()
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["image"], { type: "image/png" })))
    const mediaId = await t.run((ctx) => ctx.db.insert("media", { filename: "product.png", storageId, url: "https://example.test/product.png", mimeType: "image/png", size: 5, uploadedAt: 1 }))
    const block = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
    block.id = "product-faq"
    if (block.type !== "fixture-cards") throw new Error("Wrong fixture")
    block.items[0]!.icon = '{"plain":"text"} <tag> **markdown**'
    Reflect.set(block.primary, "relatedLink", { type: "internal", pageId: homeId })
    Reflect.set(block.primary, "relatedPage", { pageId: homeId })
    block.primary.intro = JSON.stringify({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "First linked paragraph", marks: [{ type: "bold" }, { type: "link", attrs: { href: "https://example.test/details" } }] }] },
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "Last paragraph" }] },
    ] })
    Reflect.set(block.primary, "image", { url: "https://example.test/product.png", storageId, alt: "Product" })
    const source = await create(owner, { blocks: [fixtureAsBlock(block)] })
    await t.run(async (ctx) => {
      const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", source)).unique())!
      await ctx.db.patch("pageSharedDrafts", shared._id, { system: { ...shared.system, cardImageMediaId: mediaId } })
      // Older saved rows may lack optional repeated-item IDs.
      const drafts = await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", source)).collect()
      for (const draft of drafts) {
        if (!("blocks" in draft.content)) continue
        const blocks = draft.content.blocks?.map((block) => {
          if ((block.type as string) !== "fixture-cards") return block
          const cards = asFixtureCards(block)
          const items = cards.items.map((item, index) => {
            const next = { ...item }
            if (index === 0) delete next.itemId
            return next
          })
          return fixtureAsBlock({ ...cards, items })
        })
        await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks } })
      }
    })
    const original = await pageRows(t, source)
    const forbidden = await forbiddenRows(t)
    const count = await usageCount(t)
    const result = await duplicate(owner, source)
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr"])
    expect(await usageCount(t)).toBe(count + 2)
    expect(copy.blockRefs).toHaveLength(2)
    expect(original.documentRefs.filter((reference) => reference.targetId === homeId)).toHaveLength(2)
    expect(copy.documentRefs.filter((reference) => reference.targetId === homeId)).toHaveLength(2)
    expect(copy.mediaRefs.some((reference) => reference.mediaId === mediaId && reference.sourceKind === "shared_draft")).toBe(true)
    expect(copy.mediaRefs.filter((reference) => reference.sourceKind === "locale_draft")).toHaveLength(2)
    for (const locale of ["en", "fr"]) {
      const old = original.drafts.find((draft) => draft.locale === locale)!
      const draft = copy.drafts.find((row) => row.locale === locale)!
      const oldBlock = asFixtureCards("blocks" in old.content ? old.content.blocks?.[0] : undefined)
      const newBlock = asFixtureCards("blocks" in draft.content ? draft.content.blocks?.[0] : undefined)
      if (oldBlock?.type !== "fixture-cards" || newBlock?.type !== "fixture-cards") throw new Error("Missing copied FAQ")
      expect(newBlock.primary).toEqual(oldBlock.primary)
      expect(newBlock.items.length).toBeGreaterThan(0)
      expect(newBlock.items.map((item) => item.itemId)).not.toEqual(oldBlock.items.map((item) => item.itemId))
      expect(new Set(newBlock.items.map((item) => item.itemId)).size).toBe(newBlock.items.length)
      for (let i = 0; i < newBlock.items.length; i++) {
        const { itemId: ignoredNew, ...newItem } = newBlock.items[i]
        const { itemId: ignoredOld, ...oldItem } = oldBlock.items[i]
        void ignoredNew; void ignoredOld
        expect(newItem).toEqual(oldItem)
      }
      for (const reference of [...copy.blockRefs, ...copy.documentRefs, ...copy.mediaRefs].filter((row) => "locale" in row && row.locale === locale)) {
        expect(reference).toMatchObject({ pageId: result.pageId, sourceId: draft._id, sourceKind: "locale_draft" })
      }
    }
    expect(await pageRows(t, source)).toEqual(original)
    expect(await forbiddenRows(t)).toEqual(forbidden)
  }))

  test("supported realistic size: five saved languages with 30 blocks each", blockProfile(["rich-text"]), async () => {
    const { t, owner } = await fixture(["en", "fr", "de", "es", "it"])
    const blocks = Array.from({ length: 30 }, (_, index) => ({ ...createInstalledSampleBlock("rich-text"), id: `section-${index}` }))
    const source = await create(owner, { locales: ["en", "fr", "de", "es", "it"], blocks })
    const count = await usageCount(t)
    const result = await duplicate(owner, source, "it")
    const copy = await assertUnpublished(t, result.pageId, ["en", "fr", "de", "es", "it"])
    expect(copy.drafts.every((draft) => "blocks" in draft.content && draft.content.blocks?.length === 30)).toBe(true)
    expect(copy.blockRefs).toHaveLength(5)
    expect(copy.blockRefs.reduce((sum, reference) => sum + reference.count, 0)).toBe(150)
    expect(await usageCount(t)).toBe(count + 150)
  })

  test("a reference failure during initialization rolls back the copy and pilot counter", blockProfile([]), async () => withPageReferences(async () => {
    const { t, owner } = await fixture()
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["image"], { type: "image/png" })))
    const mediaId = await t.run((ctx) => ctx.db.insert("media", { filename: "removed.png", storageId, url: "https://example.test/removed.png", mimeType: "image/png", size: 5, uploadedAt: 1 }))
    const block = asFixtureCards(createInstalledSampleBlock(fixtureCardsType))
    // Optional reference samples contain placeholder IDs, not persisted pages.
    Reflect.deleteProperty(block.primary, "relatedPage")
    Reflect.deleteProperty(block.primary, "relatedLink")
    Reflect.set(block.primary, "image", { url: "https://example.test/removed.png", storageId, alt: "Removed" })
    const source = await create(owner, { blocks: [fixtureAsBlock(block)] })
    await t.run((ctx) => ctx.db.delete("media", mediaId))
    const before = await allRows(t)
    await expect(duplicate(owner, source)).rejects.toThrow("PUBLICATION_MEDIA_REFERENCE_MISSING")
    expect(await allRows(t)).toEqual(before)
  }))

  test("new content cannot reassign an archived block type and the refusal leaves no copy", blockProfile(["rich-text"]), async () => {
    const { t, owner } = await fixture()
    const source = await create(owner, { blocks: [createInstalledSampleBlock("rich-text")] })
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", settings._id, { archivedBlockTypes: ["rich-text"] })
    })
    const before = await allRows(t)
    await expect(duplicate(owner, source)).rejects.toThrow("Archived Block Type")
    expect(await allRows(t)).toEqual(before)
  })
})

test("one pure formatter controls the title and address suffix convention", () => {
  expect(formatCopyName("Product copy 01", 2, "title")).toBe("Product copy 02")
  expect(formatCopyName("Product-copy-01", 2, "title")).toBe("Product copy 02")
  expect(formatCopyName("product-copy-01", 2, "address")).toBe("product-copy-02")
  expect(formatCopyName(`${"a".repeat(71)}😀tail`, 1, "address")).toBe(`${"a".repeat(71)}-copy-01`)
})

test.each([
  ["fr", "copie"], ["fr-CA", "copie"], ["FR-ca", "copie"], ["en", "copy"], ["de", "copy"],
])("the copy formatter uses %s for titles and keeps English address suffixes", (locale, word) => {
  expect(formatCopyName("À propos", 1, "title", locale)).toBe(`À propos ${word} 01`)
  for (const title of ["À propos copy 01", "À propos copie 01", "À propos-copy-01"]) {
    expect(formatCopyName(title, 2, "title", locale)).toBe(`À propos ${word} 02`)
  }
  expect(formatCopyName("a-propos", 1, "address", locale)).toBe("a-propos-copy-01")
  expect(formatCopyName("a-propos-copy-01", 2, "address", locale)).toBe("a-propos-copy-02")
})

// Source proves the retired Hero choice; emitted apps exercise their first Type.
const copiedPresentation: { type: string } = { type: INSTALLED_BLOCK_TYPES[0] ?? "" }

describe("duplicate presentation metadata", () => {
  test.each(["draft", "snapshot"] as const)(
    "copies a retired presentation choice from %s without changing its source",
    blockProfile([copiedPresentation.type]),
    async (storage) => {
      const { t, owner } = await fixture(["en", "fr"])
      const pageId = await create(owner, {
        pageType: "page",
        blocks: [createInstalledSampleBlock(copiedPresentation.type)],
      })
      await t.run(async (ctx) => {
        const drafts = await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_updatedAt", (q) => q.eq("pageId", pageId))
          .collect()
        for (const draft of drafts) {
          if (draft.pageType !== "page")
            throw new Error("Wrong fixture type")
          await ctx.db.patch("pageLocaleDrafts", draft._id, {
            content: {
              ...draft.content,
              blocks: draft.content.blocks!.map((block) => ({
                ...block,
                presentationIdV1: "centered",
              })),
            },
          })
        }
      })
      const saved = await pageRows(t, pageId)
      const english = saved.drafts.find((draft) => draft.locale === "en")!
      await owner.mutation(api.cms.publication.saveEditorDraft, {
        pageId,
        expectedLifecycleGeneration: saved.lifecycle!.lifecycleGeneration,
        localized: {
          locale: "en",
          slug: english.slug,
          expectedGeneration: english.generation,
          draft: {
            pageType: "page",
            localized: { title: "Owner edited title" },
            blocks: (english.content as { blocks: Block[] }).blocks,
          },
        },
      })
      if (storage === "snapshot") {
        const current = await pageRows(t, pageId)
        for (const locale of ["en", "fr"])
          await owner.mutation(api.cms.publication.publishLocale, {
            pageId,
            locale,
            expectedDraftGeneration: current.drafts.find(
              (draft) => draft.locale === locale
            )!.generation,
            expectedSharedDraftGeneration: current.shared!.generation,
            expectedPublicGeneration: 0,
            expectedLifecycleGeneration: current.lifecycle!.lifecycleGeneration,
            expectedReleaseGeneration: 0,
          })
      }
      const before = await pageRows(t, pageId)
      const { pageId: copyId } = await duplicate(owner, pageId)
      const copy = await assertUnpublished(t, copyId, ["en", "fr"])
      for (const draft of copy.drafts) {
        expect(draft.content).toMatchObject({
          blocks: [expect.objectContaining({ type: copiedPresentation.type })],
        })
        const block = (
          draft.content as { blocks: { presentationIdV1?: string }[] }
        ).blocks[0]
        expect(block).not.toHaveProperty("presentationIdV1")
      }
      expect(await pageRows(t, pageId)).toEqual(before)
    }
  )
  test.each(["", 42])(
    "refuses malformed source presentation %j atomically",
    blockProfile([copiedPresentation.type]),
    async (choice) => {
      const { t, owner } = await fixture(["en"])
      const pageId = await create(owner, {
        pageType: "page",
        locales: ["en"],
        blocks: [createInstalledSampleBlock(copiedPresentation.type)],
      })
      const beforeFixtureWrite = await allRows(t)
      const fixtureWrite = t.run(async (ctx) => {
        const draft = (await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", pageId).eq("locale", "en")
          )
          .unique())!
        const content = draft.content as { blocks: object[] }
        await ctx.db.patch("pageLocaleDrafts", draft._id, {
          content: {
            ...content,
            blocks: content.blocks.map((block) => ({
              ...block,
              presentationIdV1: choice,
            })),
          },
        } as never)
      })
      if (typeof choice !== "string") {
        // Numeric IDs cannot enter typed storage; refuse at that earlier seam.
        await expect(fixtureWrite).rejects.toThrow("Validator error")
        expect(await allRows(t)).toEqual(beforeFixtureWrite)
        return
      }
      await fixtureWrite
      const before = await allRows(t)
      await expect(duplicate(owner, pageId)).rejects.toThrow("invalid-presentation-id")
      expect(await allRows(t)).toEqual(before)
    }
  )
  test(
    "keeps an archived catalog assignment refused on duplicate",
    blockProfile([copiedPresentation.type]),
    async () => {
      const { t, owner } = await fixture(["en"])
      const pageId = await create(owner, {
        pageType: "page",
        locales: ["en"],
        blocks: [createInstalledSampleBlock(copiedPresentation.type)],
      })
      await t.run(async (ctx) => {
        const draft = (await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", pageId).eq("locale", "en")
          )
          .unique())!
        const content = draft.content as { blocks: object[] }
        await ctx.db.patch("pageLocaleDrafts", draft._id, {
          content: {
            ...content,
            blocks: content.blocks.map((block) => ({
              ...block,
              presentationIdV1: "default",
            })),
          },
        } as never)
        const settings = (await ctx.db.query("siteSettings").unique())!
        await ctx.db.patch("siteSettings", settings._id, {
          archivedBlockPresentationsV1: [
            { type: copiedPresentation.type, presentationId: "default" },
          ],
        })
      })
      const before = await allRows(t)
      await expect(duplicate(owner, pageId)).rejects.toThrow(
        "presentation-archived"
      )
      expect(await allRows(t)).toEqual(before)
    }
  )
})


test("duplicatePage preserves itemId-only historical button images and allocates fresh row IDs", blockProfile([heroSpecimen.type]), async () => {
  const { t, owner } = await fixture(["en", "fr"])
  const pageId = await create(owner, { locales: ["en"] })
  const block = createInstalledSampleBlock(heroSpecimen.type) as Block & { items: Array<ButtonField & { itemId?: string }> }
  const icons = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["old image"], { type: "image/png" }))
    const url = (await ctx.storage.getUrl(storageId))!
    await ctx.db.insert("media", { storageId, url, kind: "image", filename: "old.png", mimeType: "image/png", size: 9, uploadedAt: 1 })
    return [{ storageId, url }, { url: "https://example.com/old.svg" }]
  })
  block.items = icons.map((icon, i) => ({ label: `Old ${i}`, link: { type: "none" }, withIcon: true, icon, enabled: true, itemId: `old-${i}` }))
  await t.run(async (ctx) => {
    const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())!
    await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [block] } })
  })
  const resultPromise = duplicate(owner, pageId)
  await expect(resultPromise).resolves.toHaveProperty("pageId")
  const result = await resultPromise
  const copied = (await pageRows(t, result.pageId)).drafts[0]!
  if (copied.pageType !== "page") throw new Error("Expected page")
  const saved = copied.content.blocks![0] as typeof block
  expect(saved.items.map(row => JSON.stringify(row.icon))).toEqual(icons.map(icon => JSON.stringify(icon)))
  expect(new Set(saved.items.map(row => row.itemId)).size).toBe(2)
  saved.items.forEach((row, i) => expect(row.itemId).not.toBe(block.items[i]!.itemId))
})
