/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "./lib/pilotEnvelope"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "pages-picker-search-owner", tokenIdentifier: "pages-picker-search-owner" }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test("link picker searches beyond its default 50-row limit, including published-only mode", async () => {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Picker fixture home", timezone: "UTC", defaultLocale: "en",
  })
  const home = (await owner.query(api.cms.settings.getSettings, {}))!.homePageId!
  const ids: Id<"pages">[] = [home]
  const title = "Late picker target page 60"
  for (let ordinal = 2; ordinal <= 60; ordinal++) {
    vi.advanceTimersByTime(1)
    const id = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: `picker-${ordinal}`,
      title: ordinal === 60 ? title : `Picker page ${ordinal}`,
      content: { en: { title: ordinal === 60 ? title : `Picker page ${ordinal}`, blocks: [] } },
    })
    ids.push(id)
    const p = (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
    const l = p.locales.find((row) => row.locale === "en")!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: id, locale: "en", expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  // Controls prove page 60 exists and is linkable in BOTH modes. Only the
  // default candidate window differs in the failing calls below.
  for (const includeDrafts of [true, false]) {
    const control = await owner.query(api.cms.pages.listLinkablePages, {
      locale: "en", search: title, includeDrafts, limit: 100,
    })
    expect(control.map((row) => row._id), `published target is linkable with limit 100, includeDrafts=${includeDrafts}`)
      .toEqual([ids[59]])
    const found = await owner.query(api.cms.pages.listLinkablePages, {
      locale: "en", search: title, includeDrafts,
    })
    expect.soft(found.map((row) => row._id), `link picker must search page 60 before the default limit, includeDrafts=${includeDrafts}`)
      .toEqual([ids[59]])
  }
}, 120_000)

test("a site with 120 pages in three languages lists every page, newest included, within a fixed number of reads", async () => {
  const locales = ["en", "fr", "es"]
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string, languages = locales) => {
    vi.advanceTimersByTime(1)
    return owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug, title: slug,
      content: Object.fromEntries(languages.map((locale) => [locale, { title: `${slug} ${locale}`, blocks: [] }])),
    })
  }
  const homePageId = await create("home")
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Many pages", siteUrl: "", defaultLocale: "en", enabledLocales: locales, homePageId, updatedAt: 1,
  }))
  const publish = async (pageId: Id<"pages">) => {
    for (const locale of locales) {
      const p = (await owner.query(api.cms.pages.getForEdit, { id: pageId }))!.publication!
      const l = p.locales.find((row) => row.locale === locale)!
      await owner.mutation(api.cms.publication.publishLocale, {
        pageId, locale, expectedLifecycleGeneration: p.lifecycleGeneration,
        expectedSharedDraftGeneration: p.sharedDraftGeneration,
        expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
        expectedReleaseGeneration: l.releaseGeneration,
      })
    }
  }
  const published: Id<"pages">[] = []
  for (let ordinal = 1; ordinal <= 117; ordinal++) {
    const id = await create(`event-${ordinal}`)
    await publish(id)
    published.push(id)
  }
  const frenchOnly = await create("newest-french", ["fr"])
  const draft = await create("newest-draft")
  const archived = await create("archived")
  const trashed = await create("trashed")
  await owner.mutation(api.cms.publication.archivePage, { pageId: archived, expectedLifecycleGeneration: 1 })
  await owner.mutation(api.cms.publication.softDeletePage, { pageId: trashed, expectedLifecycleGeneration: 1 })

  const list = async (args: { locale?: string; includeDrafts?: boolean; search?: string }) =>
    (await owner.query(api.cms.pages.listLinkablePages, { limit: BOUNDED_PILOT_MAX_PAGE_COUNT, ...args }))
      .map((row) => row._id)
  expect(await list({ locale: "fr" })).toEqual([homePageId, ...published, frenchOnly, draft])
  expect(await list({ locale: "es" })).toEqual([homePageId, ...published, draft])
  expect(await list({ locale: "fr", includeDrafts: false })).toEqual(published)
  expect(await list({ locale: "fr", search: "newest" })).toEqual([frenchOnly, draft])

  for (const includeDrafts of [true, false]) {
    const metrics = await owner.query(async (ctx) => {
      await ctx.runQuery(api.cms.pages.listLinkablePages, {
        locale: "fr", includeDrafts, limit: BOUNDED_PILOT_MAX_PAGE_COUNT,
      })
      return await ctx.meta.getTransactionMetrics()
    })
    process.stdout.write(`page list reads includeDrafts=${includeDrafts} ${JSON.stringify({
      queries: metrics.databaseQueries.used, documents: metrics.documentsRead.used, bytes: metrics.bytesRead.used,
    })}\n`)
    // One read per table, never one per page.
    expect.soft(metrics.databaseQueries.used).toBeLessThanOrEqual(10)
  }
}, 240_000)
