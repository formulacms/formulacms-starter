/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { makeFunctionReference } from "convex/server"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { NavItem } from "./lib/menu"
import { walkCanonicalMenuTargets } from "./lib/menu"
import { refreshMenuReferences } from "./lib/menu/references"
import { assertNavNotLinkingPurgingPage, checkPagePurge } from "./lib/publishing/pagePurge"
import { assertSnapshotPageDismissAllowed } from "./cms/publication"
import { FIXTURE_BUTTONS_TYPE } from "@/test-utils/fixture-blocks"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_BUTTONS_TYPE, fixtureButtonsDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_BUTTONS_TYPE]: fixtureButtonsDef } })
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "lifecycle-owner", tokenIdentifier: "lifecycle-owner" }
const membership = makeFunctionReference<"query", { pageId: Id<"pages"> }, boolean>("cms/menuMembership:isPageInLiveMenu")
const liveMenus = makeFunctionReference<"query", { pageId: Id<"pages">; locale?: string }, { slugs: string[]; truncated: boolean }>("cms/menuMembership:listPageLiveMenus")
const referrers = makeFunctionReference<"query", { pageId: Id<"pages">; locale?: string }, { pages: { pageId: Id<"pages">; title: string }[]; more: number }>("cms/publication:listPublishedPageReferrers")
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
async function fixture() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string) => owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug, title: slug,
    content: { en: { title: slug, blocks: [] }, fr: { title: `${slug} fr`, blocks: [] } },
  })
  const home = await create("home")
  await t.run((ctx) => ctx.db.insert("siteSettings", { siteName: "Lifecycle", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], homePageId: home, updatedAt: 1 }))
  const pageId = await create("target")
  const trash = (id = pageId) => owner.mutation(api.cms.publication.softDeletePage, { pageId: id, expectedLifecycleGeneration: 1 })
  const insertMenu = (slug: string, nav: NavItem[], deletedAt?: number) => t.run(async (ctx) => {
    const id = await ctx.db.insert("menus", { slug, nav, updatedAt: 1, ...(deletedAt ? { deletedAt } : {}) })
    await refreshMenuReferences(ctx, (await ctx.db.get("menus", id))!)
    return id
  })
  return { t, owner, create, home, pageId, trash, insertMenu }
}

const label = { en: "Keep", fr: "Garder", de: "Behalten", es: "Guardar", ar: "احتفظ" }
function tree(pageId: Id<"pages">): NavItem[] {
  const target = { type: "internal" as const, pageId }
  return [
    { id: "top", label, target },
    { id: "panel", label, target, panel: { layout: "columns", columns: [{ id: "col", sections: [
      { id: "group", kind: "linkGroup", links: [{ id: "link", label, target }] },
      { id: "feature", kind: "featured", heading: label, link: { label, target } },
    ] }], footer: { sections: [{ id: "list", kind: "dynamicList", source: { pageType: "page", limit: 3 }, seeAll: { label, target } }] } } },
    { id: "external", label, target: { type: "external", url: "https://example.com" } },
  ]
}

test("Trash rewrites every live menu target position, preserves all labels and untouched menus byte for byte; Restore stays absent", async () => {
  const f = await fixture()
  await f.t.run(async (ctx) => {
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [{ moduleId: "multilingual", configVersion: 1 }] })
    await ctx.db.insert("siteLanguageAuthority", { key: "site-language-v1", version: 1, currentLocale: "en", mode: "multilingual", enabledLocales: ["en", "fr"], updatedAt: 1 })
  })
  // Visitors can open French once its home page is published.
  await f.owner.mutation(api.cms.publication.publishLocale, {
    pageId: f.home, locale: "fr", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1, expectedPublicGeneration: 0,
    expectedReleaseGeneration: 0, expectedLifecycleGeneration: 1,
  })
  const first = await f.insertMenu("primary", tree(f.pageId))
  const second = await f.insertMenu("footer", tree(f.pageId))
  const untouched = await f.insertMenu("other", [{ id: "other", label, target: { type: "internal", pageId: f.home } }])
  const deleted = await f.insertMenu("deleted", tree(f.pageId), 10)
  // A legacy stale reference must not cause an unrelated live menu write.
  await f.t.run((ctx) => ctx.db.insert("menuReferences", { menuId: untouched, targetId: f.pageId, path: "stale", updatedAt: 1 }))
  const stable = await f.t.run(async (ctx) => [await ctx.db.get("menus", untouched), await ctx.db.get("menus", deleted)])
  expect(await f.owner.query(membership, { pageId: f.pageId })).toBe(true)
  await expect(f.t.run((ctx) => assertSnapshotPageDismissAllowed(ctx, f.pageId))).rejects.toThrow("PAGE_SOFT_DELETE_MENU_REFERENCE")
  const beforeFreshness = await f.t.run((ctx) => ctx.db.query("siteLanguageFreshness").collect())
  const beforeSchedules = await f.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())
  await f.trash()
  const freshness = await f.t.run((ctx) => ctx.db.query("siteLanguageFreshness").collect())
  expect(freshness.find((row) => row.scope === "site")!.publicationSetVersion).toBe((beforeFreshness.find((row) => row.scope === "site")?.publicationSetVersion ?? 0) + 1)
  const menuJobs = (rows: typeof beforeSchedules) => rows.filter((row) => row.name === "cms/revalidate:revalidateMenus").length
  expect(menuJobs(await f.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))).toBe(menuJobs(beforeSchedules) + 1)
  for (const locale of ["en", "fr"]) {
    const menu = await f.t.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale, languageVersion: 2 })
    expect(menu!.nav.map((item) => item.id)).toEqual(["panel", "external"])
    expect(JSON.stringify(menu!.nav)).not.toContain('"/target"')
  }
  for (const id of [first, second]) {
    const menu = (await f.t.run((ctx) => ctx.db.get("menus", id)))!
    expect(walkCanonicalMenuTargets(menu.nav)).toEqual([])
    expect(menu.nav.map((item) => item.id)).toEqual(["panel", "external"])
    expect(menu.nav[0]!.label).toEqual(label)
    expect(menu.nav[1]!.label).toEqual(label)
    expect(menu.updatedAt).toBeGreaterThan(1)
    expect(menu.updatedBy).toBe(OWNER.tokenIdentifier)
    expect(await f.t.run((ctx) => ctx.db.query("menuReferences").withIndex("by_menu", (q) => q.eq("menuId", id)).collect())).toEqual([])
  }
  expect(JSON.stringify(await f.t.run(async (ctx) => [await ctx.db.get("menus", untouched), await ctx.db.get("menus", deleted)]))).toBe(JSON.stringify(stable))
  // Remove the deliberately stale fixture row before checking membership.
  await f.t.run(async (ctx) => { for (const row of await ctx.db.query("menuReferences").withIndex("by_menu", (q) => q.eq("menuId", untouched)).collect()) if (row.targetId === f.pageId) await ctx.db.delete("menuReferences", row._id) })
  expect(await f.owner.query(membership, { pageId: f.pageId })).toBe(false)
  await f.owner.mutation(api.cms.publication.restoreSoftDeletedPage, { pageId: f.pageId, expectedLifecycleGeneration: 2 })
  for (const id of [first, second]) expect(walkCanonicalMenuTargets((await f.t.run((ctx) => ctx.db.get("menus", id)))!.nav)).toEqual([])
})

test.each([512, 513])("Trash handles %s references: supported input succeeds, overflow leaves all data untouched", async (count) => {
  const f = await fixture()
  const menuId = await f.insertMenu("primary", tree(f.pageId))
  await f.t.run(async (ctx) => {
    for (let i = 0; i < count - 5; i++) await ctx.db.insert("menuReferences", { menuId, targetId: f.pageId, path: `legacy-${i}`, updatedAt: 1 })
  })
  const snapshot = () => f.t.run(async (ctx) => ({ menu: await ctx.db.get("menus", menuId), states: await ctx.db.query("pagePublicationPageStates").collect(), refs: await ctx.db.query("menuReferences").collect(), intents: await ctx.db.query("pagePublicationRevalidationIntents").collect() }))
  const before = await snapshot()
  expect(await f.owner.query(liveMenus, { pageId: f.pageId })).toEqual({ slugs: ["primary"], truncated: count > 512 })
  if (count > 512) {
    await expect(f.trash()).rejects.toThrow("PUBLICATION_REFERENCE_LIMIT")
    expect(await snapshot()).toEqual(before)
  } else {
    await f.trash()
    expect(walkCanonicalMenuTargets((await snapshot()).menu!.nav)).toEqual([])
    expect((await snapshot()).refs).toEqual([])
  }
})

test("membership is owner-only and ignores missing and soft-deleted menus", async () => {
  const f = await fixture()
  const deleted = await f.insertMenu("deleted", tree(f.pageId), 10)
  await f.t.run((ctx) => ctx.db.insert("menuReferences", { menuId: deleted, targetId: f.pageId, path: "legacy", updatedAt: 1 }))
  expect(await f.owner.query(membership, { pageId: f.pageId })).toBe(false)
  await f.t.run((ctx) => ctx.db.delete("menus", deleted))
  expect(await f.owner.query(membership, { pageId: f.pageId })).toBe(false)
  await expect(f.t.query(membership, { pageId: f.pageId })).rejects.toThrow()
})

test("live menus list each live menu once by slug, skip deleted menus, and are owner-only", async () => {
  const f = await fixture()
  await f.insertMenu("primary", tree(f.pageId))
  await f.insertMenu("footer", tree(f.pageId))
  await f.insertMenu("other", [{ id: "other", label, target: { type: "internal", pageId: f.home } }])
  await f.insertMenu("deleted", tree(f.pageId), 10)
  expect(await f.owner.query(liveMenus, { pageId: f.pageId })).toEqual({ slugs: ["footer", "primary"], truncated: false })
  expect(await f.owner.query(liveMenus, { pageId: f.home })).toEqual({ slugs: ["other"], truncated: false })
  await expect(f.t.query(liveMenus, { pageId: f.pageId })).rejects.toThrow()
})

test("Archive keeps the menu link stored and hides it from the resolved menu", async () => {
  const f = await fixture()
  const pageId = await f.create("kept")
  await f.owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  const menuId = await f.insertMenu("primary", [{ id: "kept", label, target: { type: "internal", pageId } }])
  const resolved = async () => JSON.stringify((await f.t.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale: "en", languageVersion: 0 }))!.nav)
  expect(await resolved()).toContain('"/kept"')
  const stored = await f.t.run((ctx) => ctx.db.get("menus", menuId))
  await f.owner.mutation(api.cms.publication.archivePage, { pageId, expectedLifecycleGeneration: 1 })
  expect(await f.t.run((ctx) => ctx.db.get("menus", menuId))).toEqual(stored)
  expect(await resolved()).not.toContain('"/kept"')
  expect(await f.owner.query(liveMenus, { pageId })).toEqual({ slugs: ["primary"], truncated: false })
})

describe("a page that only a block in a menu links", () => {
  const document = (attrs: object) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Read on", marks: [{ type: "link", attrs }] }] }] })
  const textLink = (pageId: Id<"pages">, enabled = true) => ({ id: "t", type: "rich-text", enabled, primary: { body: document({ href: "/target", pageId }) } })
  const button = (pageId: Id<"pages">) => ({ id: "h", type: FIXTURE_BUTTONS_TYPE, enabled: true, primary: {}, items: [{ itemId: "a", label: "Go", link: { type: "internal", pageId } }] })
  const news = (blocks: Record<string, object[]>) => [{ id: "news", label, panel: { columns: 2, sections: [], blocks } }] as unknown as NavItem[]
  const french = (f: Awaited<ReturnType<typeof fixture>>, locale: string) => f.owner.query(liveMenus, { pageId: f.pageId, locale })

  test.each([["a link in a text", textLink], ["a button", button]])("%s: the question names the menu, and a permanent delete waits for it", async (_case, block) => {
    const f = await fixture()
    const menuId = await f.insertMenu("primary", news({ en: [block(f.pageId)] }))
    expect(await f.owner.query(liveMenus, { pageId: f.pageId })).toEqual({ slugs: ["primary"], truncated: false })
    expect(await f.owner.query(liveMenus, { pageId: f.home })).toEqual({ slugs: [], truncated: false })
    expect(await f.t.query(internal.menuReferences.verifyExact, {})).toMatchObject({ ok: true, expectedCount: 1 })
    // As on a page: the words stay stored, so that Restore brings the link back.
    const stored = await f.t.run((ctx) => ctx.db.get("menus", menuId))
    await f.trash()
    expect(await f.t.run((ctx) => ctx.db.get("menus", menuId))).toEqual(stored)
    expect(await f.t.run((ctx) => checkPagePurge(ctx, f.pageId, new Set()))).toEqual({ reason: "menus", detail: { count: 1, menus: ["primary"] } })
  })

  test("in French only: the question about English does not name the menu", async () => {
    const f = await fixture()
    await f.insertMenu("primary", news({ en: [textLink(f.home)], fr: [textLink(f.pageId)] }))
    expect(await f.owner.query(liveMenus, { pageId: f.pageId })).toMatchObject({ slugs: ["primary"] })
    expect(await french(f, "fr")).toMatchObject({ slugs: ["primary"] })
    expect(await french(f, "en")).toMatchObject({ slugs: [] })
  })

  test("a link of the menu itself counts in every language; a hidden block and a broken link do not count, as on a page", async () => {
    const f = await fixture()
    await f.insertMenu("footer", tree(f.pageId))
    await f.insertMenu("primary", news({ en: [textLink(f.pageId, false), textLink("no-id" as Id<"pages">)] }))
    for (const locale of ["en", "fr"]) expect(await french(f, locale)).toMatchObject({ slugs: ["footer"] })
  })

  test("a menu cannot take a link to a page that is being deleted", async () => {
    const f = await fixture()
    await f.t.run((ctx) => ctx.db.insert("pagePurges", { pageId: f.pageId, requestedAt: 1, phase: "menus", updatedAt: 1, attempts: 0, slug: "target", localizedTitles: { en: "target" } }))
    await expect(f.t.run((ctx) => assertNavNotLinkingPurgingPage(ctx, news({ fr: [textLink(f.pageId)] })))).rejects.toThrow("PAGE_PURGE_IN_PROGRESS")
  })
})

test("referrers name up to three published pages that use this page through a relation, then count the rest", async () => {
  const f = await fixture()
  const publish = (pageId: Id<"pages">) => f.owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  const relate = (from: Id<"pages">, publication: { snapshotId: Id<"pagePublishedSnapshots">; publicGeneration: number }, origin: "relation" | "link", target = f.pageId) =>
    f.t.run((ctx) => ctx.db.insert("pagePublicationDocumentReferences", {
      pageId: from, targetId: target, targetType: "page", sourcePath: "related",
      referenceKind: "shared-field", referenceOrigin: origin,
      sourceKind: "current_public", sourceId: publication.snapshotId,
      publicGeneration: publication.publicGeneration, locale: "en", createdAt: 1, updatedAt: 1,
    }))
  expect(await f.owner.query(referrers, { pageId: f.pageId })).toEqual({ pages: [], more: 0 })
  const titles = ["alpha", "beta", "gamma", "delta"]
  for (const title of titles) {
    const id = await f.create(title)
    await relate(id, await publish(id), "relation")
  }
  // A plain link and a self-relation never count.
  const linker = await f.create("linker")
  await relate(linker, await publish(linker), "link")
  await relate(f.pageId, await publish(f.pageId), "relation", f.pageId)
  const result = await f.owner.query(referrers, { pageId: f.pageId, locale: "en" })
  expect(result.pages).toHaveLength(3)
  expect(result.more).toBe(1)
  for (const page of result.pages) expect(titles).toContain(page.title)
  await expect(f.t.query(referrers, { pageId: f.pageId })).rejects.toThrow()
  // Archive is never refused by them.
  await expect(f.owner.mutation(api.cms.publication.archivePage, { pageId: f.pageId, expectedLifecycleGeneration: 1 })).resolves.toMatchObject({ pageId: f.pageId })
})

test.each(["archive", "trash", "language", "deleted"] as const)("both preview readers revoke an existing token after %s", async (change) => {
  const f = await fixture()
  const session = await f.owner.mutation(api.cms.preview.createPreviewSession, { pageId: f.pageId, locale: "fr" })
  expect(await f.owner.mutation(api.cms.preview.getPreviewPage, { sessionToken: session.sessionToken })).not.toBeNull()
  if (change === "archive") await f.owner.mutation(api.cms.publication.archivePage, { pageId: f.pageId, expectedLifecycleGeneration: 1 })
  if (change === "trash") await f.trash()
  if (change === "deleted") await f.t.run((ctx) => ctx.db.delete("pages", f.pageId))
  if (change === "language") await f.t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
  })
  const error = change === "language" ? "LOCALE_NOT_ENABLED" : "PAGE_NOT_PREVIEWABLE"
  await expect(f.owner.mutation(api.cms.preview.getPreviewPage, { sessionToken: session.sessionToken })).rejects.toThrow(error)
  await expect(f.owner.mutation(api.cms.preview.resolvePreviewPath, { sessionToken: session.sessionToken, locale: "fr", path: "/target" })).rejects.toThrow(error)
})

test("a queued home purge refuses a second request and every destructive worker before writes", async () => {
  const f = await fixture()
  await f.trash()
  await f.owner.mutation(api.cms.publication.purgeTrashedPages, { items: [{ pageId: f.pageId, expectedLifecycleGeneration: 2 }] })
  await f.t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { homePageId: f.pageId })
    await ctx.db.insert("redirects", { fromPath: "/old", toPageId: f.pageId, statusCode: 301, createdAt: 1, updatedAt: 1 })
  })
  const before = await f.t.run((ctx) => ctx.db.query("redirects").collect())
  expect(await f.owner.mutation(api.cms.publication.purgeTrashedPages, { items: [{ pageId: f.pageId, expectedLifecycleGeneration: 2 }] })).toEqual([{ pageId: f.pageId, status: "refused", reason: "home" }])
  await expect(f.t.mutation(internal.cms.publication.drainQueuedPageRedirects, { pageId: f.pageId })).rejects.toThrow("PAGE_HOME_LIFECYCLE_REFUSED")
  await expect(f.t.mutation(internal.cms.publication.purgePageBatch, { pageId: f.pageId, phase: "redirects", maxSources: 10 })).rejects.toThrow("PAGE_HOME_LIFECYCLE_REFUSED")
  expect(await f.t.run((ctx) => ctx.db.query("redirects").collect())).toEqual(before)
})

test("English published and French unpublished resolve /fr/target to the English language-fallback redirect", async () => {
  const f = await fixture()
  await f.owner.mutation(api.cms.publication.publishLocale, {
    pageId: f.pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  expect(await f.t.query(api.cms.pages.resolveHistoricalPublishedPath, { locale: "fr", path: "/target", languageVersion: 0 })).toMatchObject({
    authority: "snapshot_active", disposition: "unclaimed", selfHeal: { locale: "en", destinationPath: "/target" },
  })
})
