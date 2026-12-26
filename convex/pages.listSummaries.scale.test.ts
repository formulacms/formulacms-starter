/// <reference types="vite/client" />
/**
 * Base 30209bf91, convex-test 0.0.73 (Oracle):
 * N=20: 310 harness queries, 318 documents, 318885 bytes (15944.25/page).
 * N=60: 918 harness queries, 944 documents, 955237 bytes (15920.62/page).
 * One fixture draft body: 3796 bytes. databaseQueries is a HARNESS OPERATION
 * COUNT, not backend
 * index ranges: https://github.com/convex/convex-test/issues/225.
 * Prior art: pageDescendants.reads.test.ts; installed convex-test README/types;
 * https://docs.convex.dev/database/writing-data#checking-transaction-headroom.
 * Supported fixture: 20/60 pages, EN+FR, depth <=5, ~3 KiB body per locale.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { createSampleBlock } from "./lib/blocks/sample"
import { asFixtureHero, asFixtureProse, fixtureAsBlock, fixtureHeroType, fixtureProseType } from "@/test-utils/fixture-blocks"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "pages-list-scale-owner", tokenIdentifier: "pages-list-scale-owner" }
const prose = "Pages list fixture prose. ".repeat(140).slice(0, 3 * 1024)
const richText = (text: string) => JSON.stringify({
  type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }],
})
function blocks(ordinal: number) {
  // Owner 2026-12-06: use complete content and nonempty lists for publication.
  const hero = asFixtureHero(createSampleBlock(fixtureHeroType))
  const body = asFixtureProse(createSampleBlock(fixtureProseType))
  hero.id = `scale-hero-${ordinal}`
  body.id = `scale-body-${ordinal}`
  hero.primary.description = richText("Pages list measurement fixture")
  body.primary.body = richText(prose)
  return [fixtureAsBlock(hero), fixtureAsBlock(body)]
}
const fixtureDraftBodyBytes = new TextEncoder().encode(JSON.stringify({
  pageType: "page", localized: { title: "Page 0060 en" }, blocks: blocks(60),
})).byteLength

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function fixture() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Pages list scale", timezone: "UTC", defaultLocale: "en",
  })
  const home = (await owner.query(api.cms.settings.getSettings, {}))!.homePageId!
  const preview = await owner.query(api.cms.modules.preview, {
    changes: [{ moduleId: "multilingual", enabled: true }],
  })
  const enabled = await owner.mutation(api.cms.modules.commit, {
    expectedConfigurationVersion: preview.configurationVersion,
    changes: [{ moduleId: "multilingual", enabled: true }],
    multilingualCommandTokens: preview.multilingualCommandTokens,
  })
  expect(enabled.committed, "fixture enables Multilingual through its production command").toBe(true)
  const adoption = await owner.query(api.cms.multilingual.previewAdoption, {})
  expect(adoption.canAdopt, "fixture can adopt multilingual authority").toBe(true)
  if (adoption.expectedSettingsUpdatedAt === undefined ||
      adoption.expectedModuleConfigurationVersion === undefined ||
      adoption.expectedAuthorityVersion === undefined) {
    throw new Error("Multilingual adoption preview must provide its concurrency tokens")
  }
  const adopted = await owner.mutation(api.cms.multilingual.adoptMultilingualAuthority, {
    expectedSettingsUpdatedAt: adoption.expectedSettingsUpdatedAt,
    expectedModuleConfigurationVersion: adoption.expectedModuleConfigurationVersion,
    expectedAuthorityVersion: adoption.expectedAuthorityVersion,
  })
  await owner.mutation(api.cms.multilingual.addLanguage, {
    locale: "fr", expectedAuthorityVersion: adopted.version,
    expectedModuleConfigurationVersion: adoption.expectedModuleConfigurationVersion,
  })
  const publication = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const save = async (id: Id<"pages">, ordinal: number, locale: string, newer = false) => {
    const p = await publication(id)
    const l = p.locales.find((row) => row.locale === locale)
    const slug = ordinal === 1 ? "home" : `page-${String(ordinal).padStart(4, "0")}`
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: id, locale, slug,
      expectedDraftGeneration: l?.draftGeneration ?? 0,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: `Page ${String(ordinal).padStart(4, "0")} ${locale}${newer ? " saved" : ""}` }, blocks: blocks(ordinal) },
    })
  }
  const publish = async (id: Id<"pages">, locale: string) => {
    const p = await publication(id)
    const l = p.locales.find((row) => row.locale === locale)!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: id, locale, expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  const ids: Id<"pages">[] = []
  async function grow(count: number) {
    for (let ordinal = ids.length + 1; ordinal <= count; ordinal++) {
      vi.advanceTimersByTime(1)
      const slot = (ordinal - 1) % 20
      const cycleStart = ordinal - 1 - slot
      // Two published chains reach depth five. Draft children have published
      // parents; no unpublished ancestor can accidentally block the fixture.
      const parentId = slot < 12 && slot % 6 !== 0
        ? ids.at(-1)
        : slot >= 15 && slot < 18 ? ids[cycleStart + slot - 15] : undefined
      const locales = slot === 18 ? ["en"] : ["en", "fr"]
      const id = ordinal === 1 ? home : await owner.mutation(api.cms.pages.create, {
        pageType: "page", status: "draft", slug: `page-${String(ordinal).padStart(4, "0")}`,
        title: `Page ${String(ordinal).padStart(4, "0")} en`, parentId,
        content: Object.fromEntries(locales.map((locale) => [locale, {
          title: `Page ${String(ordinal).padStart(4, "0")} ${locale}`, blocks: blocks(ordinal),
        }])),
      })
      ids.push(id)
      for (const locale of locales) {
        await save(id, ordinal, locale)
        if (slot === 19 && locale === "fr") {
          const p = await publication(id)
          const l = p.locales.find(row => row.locale === "fr")!
          await owner.mutation(api.cms.publication.deleteLocaleContent, {
            pageId: id, locale: "fr", expectedDraftGeneration: l.draftGeneration,
            expectedPublicGeneration: l.publicGeneration, expectedLifecycleGeneration: p.lifecycleGeneration,
          })
        } else if (slot < 15 || slot >= 18) await publish(id, locale)
      }
      if (slot >= 12 && slot < 15) await save(id, ordinal, "en", true)
    }
  }
  const measure = () => owner.query(async (ctx) => {
    const rows = await ctx.runQuery(api.cms.pages.listSummaries, {})
    const metrics = await ctx.meta.getTransactionMetrics()
    return {
      rows, harnessQueries: metrics.databaseQueries.used,
      documents: metrics.documentsRead.used, bytes: metrics.bytesRead.used,
    }
  })
  return { grow, measure, ids }
}

test("listSummaries uses a fixed harness query count and small rows at 20 and 60 pages", async () => {
  const f = await fixture()
  await f.grow(20)
  const small = await f.measure()
  expect(small.rows.map((row) => row._id).sort(), "20-page fixture is fully listed").toEqual([...f.ids].sort())
  await f.grow(60)
  const large = await f.measure()
  expect(large.rows.map((row) => row._id).sort(), "60-page fixture is fully listed").toEqual([...f.ids].sort())
  console.info("Pages list scale harness metrics", JSON.stringify({
    small: { pages: 20, harnessQueries: small.harnessQueries, documents: small.documents, bytes: small.bytes },
    large: { pages: 60, harnessQueries: large.harnessQueries, documents: large.documents, bytes: large.bytes },
    fixtureDraftBodyBytes,
  }))
  expect.soft(large.harnessQueries, "listSummaries harness query count must be equal at 20 and 60 pages (not backend ranges)")
    .toBe(small.harnessQueries)
  for (const [pages, measured] of [[20, small], [60, large]] as const) {
    // 32 fixed documents allow auth, settings and language/module authority.
    expect.soft(measured.documents, `listSummaries documents read at ${pages} pages must be <= 6 per page + 32 fixed`)
      .toBeLessThanOrEqual(6 * pages + 32)
    expect.soft(measured.bytes / pages, `listSummaries bytes per page at ${pages} pages must be below one fixture draft body`)
      .toBeLessThan(fixtureDraftBodyBytes)
  }
}, 120_000)
