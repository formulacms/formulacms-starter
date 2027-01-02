/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { makeFunctionReference } from "convex/server"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import { readCurrentSnapshotProjection } from "./lib/publishing/snapshots"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "descendants-owner", tokenIdentifier: "descendants-owner" }
const availability = makeFunctionReference<
  "query", { pageId: Id<"pages"> }, { locale: string; ancestorNotPublic: boolean }[]
>("cms/publication:getPageAncestorAvailability")
const descendants = makeFunctionReference<
  "query",
  { pageId: Id<"pages">; locale?: string },
  { pages: { pageId: Id<"pages">; title: string }[]; more: number; truncated: boolean }
>("cms/publication:listPublishedPageDescendants")

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function fixture(locales = ["en", "fr"], transactionLimits = false) {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing", transactionLimits })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string, parentId?: Id<"pages">, pageType: "page" = "page") => owner.mutation(api.cms.pages.create, {
    pageType, status: "draft", slug, title: slug, parentId,
    content: Object.fromEntries(locales.map((locale) => [locale, {
      title: `  ${slug} ${locale.toUpperCase()}  `, blocks: [],
    }])),
  })
  const home = await create("home")
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Descendants", siteUrl: "", defaultLocale: "en",
    enabledLocales: locales, homePageId: home, updatedAt: 1,
  }))
  const clocks = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const publish = async (pageId: Id<"pages">, locale = "en") => {
    const p = await clocks(pageId)
    const l = p.locales.find((row) => row.locale === locale)!
    return owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale, expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  for (const locale of locales) await publish(home, locale)
  const move = async (pageId: Id<"pages">, parentId: Id<"pages">) => {
    const p = await clocks(pageId)
    return owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId, expectedLifecycleGeneration: p.lifecycleGeneration,
      shared: { expectedGeneration: p.sharedDraftGeneration, parentId },
    })
  }
  const list = (pageId: Id<"pages">, locale?: string) => owner.query(descendants, { pageId, locale })
  const available = (pageId: Id<"pages">) => owner.query(availability, { pageId })
  const adminRow = async (pageId: Id<"pages">) => (await owner.query(api.cms.publication.listAdminPages, {
    paginationOpts: { numItems: 25, cursor: null }, scope: "content",
  })).page.find((row) => row._id === pageId)!
  const restoreParentInEN = async (pageId: Id<"pages">) => {
    // Direct withdrawal correctly refuses PAGE_ANCESTRY_IN_USE. Restore drops
    // both selections; republishing EN alone leaves realistic frozen FR children.
    await owner.mutation(api.cms.publication.archivePage, { pageId, expectedLifecycleGeneration: 1 })
    await owner.mutation(api.cms.publication.restorePage, { pageId, expectedLifecycleGeneration: 2 })
    await publish(pageId, "en")
  }
  const ancestry = (targetId: Id<"pages">) => t.run((ctx) => ctx.db
    .query("pagePublicationDocumentReferences")
    .withIndex("by_targetId_and_sourceKind_and_referenceOrigin", (q) => q
      .eq("targetId", targetId).eq("sourceKind", "current_public").eq("referenceOrigin", "ancestry"))
    .take(257))
  const parent = await create("parent")
  for (const locale of locales) await publish(parent, locale)
  return { t, owner, create, publish, move, list, available, adminRow, restoreParentInEN, ancestry, parent, home }
}

describe("published pages under a page", () => {
  test.each(["archive", "trash"] as const)("%s parent round trip restores the untouched child's EN and FR public addresses", async (operation) => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    for (const locale of ["en", "fr"]) await f.publish(child, locale)
    const readPublic = async (locale: string) => {
      const projection = await f.t.run((ctx) => readCurrentSnapshotProjection(ctx, child, locale))
      const page = await f.t.query(api.cms.pages.getPublicPageById, {
        id: child, locale, languageVersion: 0,
      })
      expect(page).toEqual(projection?.publicPage ?? null)
      expect(await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        path: "/parent/child", locale, languageVersion: 0,
      })).toBe(projection ? child : null)
      return projection ? {
        path: projection.path,
        title: (page!.content[locale] as { title: string }).title,
        snapshotId: projection.snapshotId,
      } : null
    }
    const before = new Map<string, Awaited<ReturnType<typeof readPublic>>>()
    for (const locale of ["en", "fr"]) {
      const projection = await readPublic(locale)
      expect(projection).toMatchObject({ path: "/parent/child", title: `  child ${locale.toUpperCase()}  ` })
      before.set(locale, projection)
    }
    await f.owner.mutation(operation === "archive"
      ? api.cms.publication.archivePage : api.cms.publication.softDeletePage, {
      pageId: f.parent, expectedLifecycleGeneration: 1,
    })
    for (const locale of ["en", "fr"]) expect(await readPublic(locale)).toBeNull()
    await f.owner.mutation(operation === "archive"
      ? api.cms.publication.restorePage : api.cms.publication.restoreSoftDeletedPage, {
      pageId: f.parent, expectedLifecycleGeneration: 2,
    })
    for (const locale of ["en", "fr"]) expect(await readPublic(locale)).toBeNull()
    for (const locale of ["en", "fr"]) await f.publish(f.parent, locale)
    for (const locale of ["en", "fr"]) expect(await readPublic(locale)).toEqual(before.get(locale))
  })

  test("published child uses the asked language's snapshot title", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    await f.publish(child, "fr")
    expect(await f.list(f.parent, "fr")).toEqual({ pages: [{ pageId: child, title: "child FR" }], more: 0, truncated: false })
  })

  test.each(["archive", "trash"] as const)("per-row query explains the frozen ancestry through %s, restore and republish", async (operation) => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    for (const locale of ["en", "fr"]) await f.publish(child, locale)
    const before = await f.available(child)
    expect(before).toEqual(["en", "fr"].map((locale) => ({ locale, ancestorNotPublic: false })))
    await f.owner.mutation(operation === "archive" ? api.cms.publication.archivePage : api.cms.publication.softDeletePage, {
      pageId: f.parent, expectedLifecycleGeneration: 1,
    })
    expect(await f.available(child)).toEqual(["en", "fr"].map((locale) => ({ locale, ancestorNotPublic: true })))
    expect(await f.available(f.parent)).toEqual([])
    await f.owner.mutation(operation === "archive" ? api.cms.publication.restorePage : api.cms.publication.restoreSoftDeletedPage, {
      pageId: f.parent, expectedLifecycleGeneration: 2,
    })
    expect(await f.available(child)).toEqual(["en", "fr"].map((locale) => ({ locale, ancestorNotPublic: true })))
    for (const locale of ["en", "fr"]) await f.publish(f.parent, locale)
    expect(await f.available(child)).toEqual(before)
  })

  test("only FR is unavailable after the parent is restored and published in EN only; drafts and root languages stay unmarked", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    for (const locale of ["en", "fr"]) await f.publish(child, locale)
    const draft = await f.create("draft", f.parent)
    await f.restoreParentInEN(f.parent)
    expect(await f.available(child)).toEqual([
      { locale: "en", ancestorNotPublic: false }, { locale: "fr", ancestorNotPublic: true },
    ])
    expect(await f.available(draft)).toEqual([])
    expect(await f.available(f.parent)).toEqual([{ locale: "en", ancestorNotPublic: false }])
    for (const entry of (await f.adminRow(child)).locales) expect(entry).not.toHaveProperty("unavailableReason")
  })

  test("an archived middle page blocks frozen ancestry after the draft parent is cleared", async () => {
    const f = await fixture()
    const middle = await f.create("middle", f.parent)
    await f.publish(middle)
    const child = await f.create("child", middle)
    await f.publish(child)
    const p = (await f.owner.query(api.cms.pages.getForEdit, { id: child }))!.publication!
    await f.owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId: child, expectedLifecycleGeneration: p.lifecycleGeneration,
      shared: { expectedGeneration: p.sharedDraftGeneration, clearParent: true },
    })
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: middle, expectedLifecycleGeneration: 1 })
    expect((await f.adminRow(child)).parentId).toBeUndefined()
    expect(await f.available(child)).toEqual([{ locale: "en", ancestorNotPublic: true }])
    expect(await f.available(middle)).toEqual([])
    await f.publish(child)
    expect(await f.available(child)).toEqual([{ locale: "en", ancestorNotPublic: false }])
  })

  // These cases run on Page, so the
  // switch hides the parent too; they guard behaviour only. The own-language
  // gate is guarded by the Home case below (Home stays public when switched).
  test.each([false, true])("translation switch on Page hides the FR child, EN fallback stays (EN published: %s)", async (hasEnglish) => {
    const f = await fixture()
    const child = await f.create("child", f.parent, "page")
    await f.publish(child, "fr")
    if (hasEnglish) await f.publish(child, "en")
    const switchTo = (off: boolean) => f.t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").take(2))[0]!
      await ctx.db.patch("siteSettings", settings._id, {
        untranslatedContentTypes: off ? [{ pageType: "page", locale: "en" }] : [],
      })
    })
    expect(await f.list(f.parent, "fr")).toEqual({ pages: [{ pageId: child, title: "child FR" }], more: 0, truncated: false })
    await switchTo(true)
    expect(await f.list(f.parent, "fr")).toEqual({
      pages: hasEnglish ? [{ pageId: child, title: "child EN" }] : [], more: 0, truncated: false,
    })
    await switchTo(false)
    expect(await f.list(f.parent, "fr")).toEqual({ pages: [{ pageId: child, title: "child FR" }], more: 0, truncated: false })
  })

  // Round-4 review (Sol): Home stays public in every language when its type is
  // switched to one language (translationSwitch.ts), so a Page child of Home
  // is hidden by its OWN gate while its parent stays public. This discriminates
  // the own-language gate with Page only.
  test.each([false, true])("a Page child of Home hidden by the translation switch is not named in FR (EN published: %s)", async (hasEnglish) => {
    const f = await fixture()
    for (const locale of ["en", "fr"]) await f.publish(f.home, locale)
    const child = await f.create("child", f.home)
    await f.publish(child, "fr")
    if (hasEnglish) await f.publish(child, "en")
    const switchTo = (off: boolean) => f.t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").take(2))[0]!
      await ctx.db.patch("siteSettings", settings._id, {
        untranslatedContentTypes: off ? [{ pageType: "page", locale: "en" }] : [],
      })
    })
    const named = (await f.list(f.home, "fr")).pages.filter((page) => page.pageId === child)
    expect(named).toEqual([{ pageId: child, title: "child FR" }])
    await switchTo(true)
    expect(await f.t.run((ctx) => readCurrentSnapshotProjection(ctx, f.home, "fr"))).not.toBeNull()
    const hidden = (await f.list(f.home, "fr")).pages.filter((page) => page.pageId === child)
    expect(hidden).toEqual(hasEnglish ? [{ pageId: child, title: "child EN" }] : [])
    await switchTo(false)
    const back = (await f.list(f.home, "fr")).pages.filter((page) => page.pageId === child)
    expect(back).toEqual([{ pageId: child, title: "child FR" }])
  })

  test("an FR-only child is not named while its active parent is unpublished in FR", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    await f.publish(child, "fr")
    expect((await f.list(f.parent)).pages).toHaveLength(1)
    await f.restoreParentInEN(f.parent)
    expect(await f.t.run((ctx) => readCurrentSnapshotProjection(ctx, child, "fr"))).toBeNull()
    expect(await f.list(f.parent, "en")).toEqual({ pages: [], more: 0, truncated: false })
    await f.publish(f.parent, "fr")
    expect(await f.list(f.parent, "en")).toEqual({
      pages: [{ pageId: child, title: "child FR" }], more: 0, truncated: false,
    })
  })

  test("a disabled own language and invalid own snapshot do not acquire an ancestor explanation", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    for (const locale of ["en", "fr"]) await f.publish(child, locale)
    await f.t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").take(2))[0]!
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
    })
    expect(await f.available(child)).toEqual([{ locale: "en", ancestorNotPublic: false }])
    await f.t.run(async (ctx) => {
      const state = await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", child).eq("locale", "en")).unique()
      const snapshot = await ctx.db.get("pagePublishedSnapshots", state!.currentSnapshotId!)
      await ctx.db.delete("pageLocalePublicationCandidates", snapshot!.candidateId)
    })
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: f.parent, expectedLifecycleGeneration: 1 })
    expect(await f.available(child)).toEqual([])
  })

  test("children precede a grandchild even when its address text is shorter", async () => {
    const f = await fixture()
    const long = await f.create("zzzzzzzzzzzz", f.parent)
    await f.publish(long)
    const short = await f.create("a", f.parent)
    await f.publish(short)
    const grandchild = await f.create("b", short)
    await f.publish(grandchild)
    expect("/parent/a/b".length).toBeLessThan("/parent/zzzzzzzzzzzz".length)
    expect(await f.list(f.parent, "en")).toEqual({ pages: [
      { pageId: short, title: "a EN" },
      { pageId: long, title: "zzzzzzzzzzzz EN" },
      { pageId: grandchild, title: "b EN" },
    ], more: 0, truncated: false })
  })

  test("FR-only publication is listed once when EN is asked", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    await f.publish(child, "fr")
    expect(await f.list(f.parent, "en")).toEqual({ pages: [{ pageId: child, title: "child FR" }], more: 0, truncated: false })
  })

  test("EN and FR publications deduplicate and prefer the asked language", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    // Insert FR first to prove the fallback is locale-sorted, not insertion-sorted.
    await f.publish(child, "fr")
    await f.publish(child)
    for (const locale of ["fr", "en", "de", undefined]) {
      const title = locale === "fr" ? "child FR" : "child EN"
      expect(await f.list(f.parent, locale)).toEqual({ pages: [{ pageId: child, title }], more: 0, truncated: false })
    }
  })

  test("unpublished draft child is not listed", async () => {
    const f = await fixture()
    await f.create("draft", f.parent)
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
  })

  test("archived and trashed children are not listed", async () => {
    const f = await fixture()
    const archived = await f.create("archived", f.parent)
    const trashed = await f.create("trashed", f.parent)
    await f.publish(archived)
    await f.publish(trashed)
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: archived, expectedLifecycleGeneration: 1 })
    await f.owner.mutation(api.cms.publication.softDeletePage, { pageId: trashed, expectedLifecycleGeneration: 1 })
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
  })

  test("archived middle page hides its descendants and an archived target lists none", async () => {
    const f = await fixture()
    const middle = await f.create("middle", f.parent)
    await f.publish(middle)
    const child = await f.create("child", middle)
    await f.publish(child)
    expect((await f.list(f.parent)).pages).toHaveLength(2)
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: middle, expectedLifecycleGeneration: 1 })
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
    expect(await f.list(middle)).toEqual({ pages: [], more: 0, truncated: false })
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: f.parent, expectedLifecycleGeneration: 1 })
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
  })

  test("draft move retains frozen membership until republished under the new parent", async () => {
    const f = await fixture()
    const other = await f.create("other")
    await f.publish(other)
    const child = await f.create("child", f.parent)
    await f.publish(child)
    await f.move(child, other)
    expect(await f.list(f.parent)).toEqual({ pages: [{ pageId: child, title: "child EN" }], more: 0, truncated: false })
    expect(await f.list(other)).toEqual({ pages: [], more: 0, truncated: false })
    await f.publish(child)
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
    expect(await f.list(other)).toEqual({ pages: [{ pageId: child, title: "child EN" }], more: 0, truncated: false })
  })

  test("superseded ancestry rows fail snapshot currency", async () => {
    const f = await fixture()
    const child = await f.create("child", f.parent)
    await f.publish(child)
    const old = (await f.ancestry(f.parent))[0]!
    const other = await f.create("other")
    await f.publish(other)
    await f.move(child, other)
    await f.publish(child)
    await f.t.run(async (ctx) => {
      const { _id, _creationTime, ...reference } = old
      void _id
      void _creationTime
      await ctx.db.insert("pagePublicationDocumentReferences", reference)
    })
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
  })

  test("five published children give three names and more two", async () => {
    const f = await fixture()
    const children: Id<"pages">[] = []
    for (const slug of ["e", "d", "c", "b", "a"]) {
      const child = await f.create(slug, f.parent)
      children.push(child)
      await f.publish(child)
    }
    expect(await f.list(f.parent)).toEqual({ pages: [
      { pageId: children[4], title: "a EN" },
      { pageId: children[3], title: "b EN" },
      { pageId: children[2], title: "c EN" },
    ], more: 2, truncated: false })
  })

  test("257 ancestry rows count only the five kept pages in the first 256", async () => {
    const f = await fixture()
    for (const slug of ["a", "b", "c", "d", "e"]) {
      await f.publish(await f.create(slug, f.parent))
    }
    const first = (await f.ancestry(f.parent))[0]!
    await f.t.run(async (ctx) => {
      const { _id, _creationTime, ...reference } = first
      void _id
      void _creationTime
      // 5 real rows + 250 duplicates + 1 non-current row = 256.
      for (let i = 0; i < 250; i++) await ctx.db.insert("pagePublicationDocumentReferences", reference)
      const parentState = await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.parent).eq("locale", "en")).unique()
      // Same row, pointed at another page's snapshot: no longer the child's current one.
      await ctx.db.insert("pagePublicationDocumentReferences", { ...reference, sourceId: parentState!.currentSnapshotId! } as typeof reference)
    })
    expect(await f.list(f.parent)).toMatchObject({ more: 2, truncated: false })
    vi.advanceTimersByTime(1)
    const sixth = await f.create("aa", f.parent)
    await f.publish(sixth)
    const rows = await f.ancestry(f.parent)
    expect(rows).toHaveLength(257)
    expect(rows[256]!.pageId).toBe(sixth)
    const result = await f.list(f.parent)
    expect(result).toEqual({ pages: [
      { pageId: rows[0]!.pageId, title: "a EN" },
      { pageId: rows[1]!.pageId, title: "b EN" },
      { pageId: rows[2]!.pageId, title: "c EN" },
    ], more: 2, truncated: true })
  })

  test("self ancestry row is ignored even when its snapshot is current", async () => {
    const f = await fixture()
    await f.publish(await f.create("child", f.parent))
    const reference = (await f.ancestry(f.parent))[0]!
    await f.t.run(async (ctx) => {
      const state = await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.parent).eq("locale", "en")).unique()
      // Patch a real publication row; no hand-inserted self publication.
      await ctx.db.patch("pagePublicationDocumentReferences", reference._id, {
        pageId: f.parent, sourceId: state!.currentSnapshotId!, publicGeneration: state!.publicGeneration,
      })
    })
    expect(await f.list(f.parent)).toEqual({ pages: [], more: 0, truncated: false })
  })
})
