import { createSampleBlock } from "@/convex/lib/blocks/sample"
/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { makeFunctionReference, type FunctionReference, type FunctionArgs } from "convex/server"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { asFixtureProse, fixtureAsBlock, fixtureProseType } from "../test-utils/fixture-blocks"
import { createDefaultBlock } from "./lib/blocks"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "b502-reads-owner", tokenIdentifier: "b502-reads-owner" }
const LANGUAGES = ["en", "fr", "es", "it", "pt"]
const PRODUCTION_READ_LIMITS = { databaseQueries: 4_096, documentsRead: 32_000, bytesRead: 16 * 1024 * 1024 }
const availability = makeFunctionReference<"query", { pageId: Id<"pages"> }, { locale: string; ancestorNotPublic: boolean }[]>("cms/publication:getPageAncestorAvailability")
const descendants = makeFunctionReference<"query", { pageId: Id<"pages">; locale?: string }, { pages: { pageId: Id<"pages">; title: string }[]; more: number; truncated: boolean }>("cms/publication:listPublishedPageDescendants")

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function fixture(locales = LANGUAGES) {
  // Fixture construction and shared-caller diagnostics retain headroom. Every
  // measured query below is tightened to all three production read limits.
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing", transactionLimits: { databaseQueries: 100_000 } })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string, parentId?: Id<"pages">) => owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug, title: slug, parentId,
    content: Object.fromEntries(locales.map((locale) => [locale, { title: `${slug} ${locale}`, blocks: [] }])),
  })
  const home = await create("home")
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "B502 reads", siteUrl: "", defaultLocale: "en", enabledLocales: locales, homePageId: home, updatedAt: 1,
  }))
  const publish = async (pageId: Id<"pages">, locale: string) => {
    const p = (await owner.query(api.cms.pages.getForEdit, { id: pageId }))!.publication!
    const l = p.locales.find((row) => row.locale === locale)!
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale, expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration, expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  const published = async (slug: string, parentId?: Id<"pages">, languages = locales) => {
    vi.advanceTimersByTime(1)
    const id = await create(slug, parentId)
    for (const locale of languages) await publish(id, locale)
    return id
  }
  const measure = <Q extends FunctionReference<"query">>(query: Q, args: FunctionArgs<Q>) => owner.query(async (ctx) => {
    const result = await ctx.runQuery(query, args, { transactionLimits: PRODUCTION_READ_LIMITS })
    const metrics = await ctx.meta.getTransactionMetrics()
    return { result, reads: metrics.databaseQueries.used, metrics: {
      databaseQueries: metrics.databaseQueries.used,
      documentsRead: metrics.documentsRead.used,
      bytesRead: metrics.bytesRead.used,
    } }
  })
  return { t, owner, home, published, publish, measure }
}

test("B502 shared callers retain their numeric base read ceilings at depth five in five languages", async () => {
  const f = await fixture()
  const ancestors: Id<"pages">[] = []
  for (let depth = 0; depth < 4; depth++) ancestors.push(await f.published(`level-${depth}`, ancestors.at(-1)))
  const leaves: Id<"pages">[] = []
  for (let i = 0; i < 50; i++) leaves.push(await f.published(`leaf-${i}`, ancestors.at(-1)))
  const summaries = await f.measure(api.cms.pages.listSummaries, { limit: 55 })
  const picker = await f.measure(api.cms.pages.listLinkablePages, { limit: 50, includeDrafts: true, locale: "en" })
  const editor = await f.measure(api.cms.pages.getForEdit, { id: leaves[0]! })
  const verifiedEditor = await f.measure(api.cms.pages.getForEdit, { id: leaves[0]!, liveLocale: "en" })
  process.stdout.write(`B502 production metrics shared=${JSON.stringify({ summaries: summaries.metrics, picker: picker.metrics, editor: editor.metrics, verifiedEditor: verifiedEditor.metrics })}\n`)
  const small = await fixture()
  const smallAncestors: Id<"pages">[] = []
  for (let depth = 0; depth < 4; depth++) smallAncestors.push(await small.published(`level-${depth}`, smallAncestors.at(-1)))
  const smallLeaves: Id<"pages">[] = []
  for (let i = 0; i < 5; i++) smallLeaves.push(await small.published(`leaf-${i}`, smallAncestors.at(-1)))
  const verifiedSmallEditor = await small.measure(api.cms.pages.getForEdit, { id: smallLeaves[0]!, liveLocale: "en" })
  process.stdout.write(`B502 production metrics verified-scaling=${JSON.stringify({ largeLeaves: 50, large: verifiedEditor.metrics, smallLeaves: 5, small: verifiedSmallEditor.metrics })}\n`)
  expect(summaries.result.map((row) => row._id).sort()).toEqual([f.home, ...ancestors, ...leaves].sort())
  expect(picker.result.map((row) => row._id).sort()).toEqual([f.home, ...ancestors, ...leaves].slice(0, 50).sort())
  expect(editor.result?.page._id).toBe(leaves[0])
  expect(verifiedEditor.result?.publication?.locales.find((row) => row.locale === "en")?.livePath)
    .toBe("/level-0/level-1/level-2/level-3/leaf-0")
  expect(verifiedSmallEditor.result?.publication?.locales.find((row) => row.locale === "en")?.livePath)
    .toBe("/level-0/level-1/level-2/level-3/leaf-0")
  expect.soft(summaries.reads).toBeLessThanOrEqual(2_121)
  expect.soft(picker.reads).toBeLessThanOrEqual(1_926)
  expect.soft(editor.reads).toBeLessThanOrEqual(43)
  // Seat 08:56Z: a separate one-shot per-edited-locale/Publish URL check,
  // inside existing platform headroom; the ordinary editor ceiling stays 43.
  expect.soft(verifiedEditor.reads).toBeLessThanOrEqual(92)
  expect.soft(verifiedEditor.metrics.bytesRead).toBeLessThanOrEqual(65_536)
  expect.soft(verifiedSmallEditor.reads).toBeLessThanOrEqual(verifiedEditor.reads)
  expect.soft(verifiedSmallEditor.metrics.bytesRead).toBeLessThanOrEqual(65_536)
}, 120_000)

test("B502 25 disjoint depth-five leaves fit the list budget and a cold per-row query fits 1000 reads", async () => {
  const f = await fixture()
  const parents: Id<"pages">[] = []
  // All ancestors precede every leaf, so descending pagination really selects 25 leaves.
  for (let i = 0; i < 25; i++) {
    let parent: Id<"pages"> | undefined
    for (let depth = 0; depth < 4; depth++) parent = await f.published(`chain-${i}-${depth}`, parent)
    parents.push(parent!)
  }
  const leaves: Id<"pages">[] = []
  for (let i = 0; i < 25; i++) leaves.push(await f.published(`leaf-${i}`, parents[i]))
  const list = await f.measure(api.cms.publication.listAdminPages, { paginationOpts: { numItems: 25, cursor: null }, scope: "content" })
  process.stdout.write(`B502 production metrics disjoint-list=${JSON.stringify(list.metrics)}\n`)
  expect(list.result.page.map((row) => row._id).sort()).toEqual([...leaves].sort())
  // Measured restored shared builder: 979; ceil(979 * 1.10) = 1077.
  expect(list.reads).toBeLessThanOrEqual(1_077)
  const row = await f.measure(availability, { pageId: leaves[0]! })
  process.stdout.write(`B502 production metrics cold-row=${JSON.stringify(row.metrics)}\n`)
  expect(row.result).toEqual([...LANGUAGES].sort().map((locale) => ({ locale, ancestorNotPublic: false })))
  expect(row.reads).toBeLessThanOrEqual(1_000)
  // 59 full checks, 2026-12-24: median 54 s, 95% under 103 s, slowest 116 s.
}, 240_000)

test.each([256, 257])("B502 descendants meter %i eligible ancestry rows with preferred-language replacement", async (ancestryRows) => {
  const f = await fixture()
  const parent = await f.published("parent")
  // 98 descendants + parent + home = 100 pages, depth at most five.
  // Unlike a flat star, these 24 four-page chains require many distinct
  // published intermediate parents. Exactly 256 current ancestry rows:
  // 98 * 2 EN/PT + (15 * 4) FR; one extra FR gives the 257-row variant.
  // All own-language gates are open.
  // PT sorts after EN, exercising fallback followed by preferred replacement.
  for (let chain = 0; chain < 24; chain++) {
    let ancestor = parent
    const languages = chain < 15 ? ["en", "fr", "pt"] : ["en", "pt"]
    for (let depth = 0; depth < 4; depth++) {
      ancestor = await f.published(`chain-${String(chain).padStart(2, "0")}-${depth}`, ancestor, languages)
    }
  }
  for (let i = 0; i < 2; i++) await f.published(`child-${i}`, parent,
    ancestryRows === 257 && i === 0 ? ["en", "fr", "pt"] : ["en", "pt"])
  const references = await f.t.run((ctx) => ctx.db.query("pagePublicationDocumentReferences")
    .withIndex("by_targetId_and_sourceKind_and_referenceOrigin", (q) => q
      .eq("targetId", parent).eq("sourceKind", "current_public").eq("referenceOrigin", "ancestry"))
    .take(258))
  expect(references).toHaveLength(ancestryRows)
  const result = await f.measure(descendants, { pageId: parent, locale: "pt" })
  process.stdout.write(`B502 production metrics descendants-${ancestryRows}=${JSON.stringify(result.metrics)}\n`)
  expect(result.result.pages).toHaveLength(3)
  expect(result.result.pages.every((row) => row.title.endsWith("pt"))).toBe(true)
  expect(result.result).toMatchObject({ more: 95, truncated: ancestryRows > 256 })
  // Measured 2596 / 2589; ceil(measured * 1.10) = 2856 / 2848.
  expect(result.reads).toBeLessThanOrEqual(ancestryRows === 256 ? 2_856 : 2_848)
  expect(result.reads).toBeLessThanOrEqual(3_500)
}, 120_000)

test("B502 historical ancestor fan-out stops before the production read limit", async () => {
  const f = await fixture(["en"])
  const a = await f.published("a")
  const b = await f.published("b", a)
  const c = await f.published("c", b)
  const d = await f.published("d", c)
  const leaves: Id<"pages">[] = []
  for (let i = 0; i < 180; i++) {
    // Real editor body edits preserve titles and paths while forcing distinct
    // B/C/D generations into each leaf's immutable ancestry.
    if (i > 0) for (const [pageId, slug] of [[b, "b"], [c, "c"], [d, "d"]] as const) {
      const editor = (await f.owner.query(api.cms.pages.getForEdit, { id: pageId }))!
      const p = editor.publication!
      const content = editor.page.content!.en as { title: string }
      const body = asFixtureProse(createDefaultBlock(fixtureProseType))
      // Owner 2026-12-06: publication also requires the section heading.
      body.primary.heading = asFixtureProse(createSampleBlock(fixtureProseType)).primary.heading
      body.primary.body = JSON.stringify({ type: "doc", content: [
        { type: "paragraph", content: [{ type: "text", text: `Body revision ${i}` }] },
      ] })
      await f.owner.mutation(api.cms.publication.saveEditorDraft, {
        pageId, expectedLifecycleGeneration: p.lifecycleGeneration,
        localized: {
          locale: "en", slug, expectedGeneration: p.locales[0]!.draftGeneration,
          draft: { pageType: "page", localized: { title: content.title }, blocks: [fixtureAsBlock(body)] },
        },
      })
      await f.publish(pageId, "en")
    }
    leaves.push(await f.published(`leaf-${String(i).padStart(3, "0")}`, d))
  }
  for (const pageId of [b, c, d]) {
    const state = await f.t.run((ctx) => ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())
    expect(state?.publicGeneration).toBe(180)
  }
  const references = await f.t.run((ctx) => ctx.db.query("pagePublicationDocumentReferences")
    .withIndex("by_targetId_and_sourceKind_and_referenceOrigin", (q) => q
      .eq("targetId", a).eq("sourceKind", "current_public").eq("referenceOrigin", "ancestry"))
    .take(257))
  expect(references).toHaveLength(183)
  const row = await f.measure(availability, { pageId: leaves.at(-1)! })
  process.stdout.write(`B502 production metrics historical-cold-row=${JSON.stringify(row.metrics)}\n`)
  expect(row.result).toEqual([{ locale: "en", ancestorNotPublic: false }])
  expect(row.reads).toBeLessThanOrEqual(1_000)
  expect(row.metrics.databaseQueries).toBeLessThanOrEqual(640)
  expect(row.metrics.documentsRead).toBeLessThanOrEqual(4_000)
  expect(row.metrics.bytesRead).toBeLessThanOrEqual(2 * 1024 * 1024)
  const result = await f.measure(descendants, { pageId: a, locale: "en" })
  process.stdout.write(`B502 production metrics historical-descendants=${JSON.stringify(result.metrics)}; result=${JSON.stringify(result.result)}\n`)
  expect(result.result.truncated).toBe(true)
  expect(result.result.pages).toHaveLength(3)
  expect(result.result.pages.every((page) => references.some((ref) => ref.pageId === page.pageId))).toBe(true)
  expect(result.reads).toBeLessThanOrEqual(3_500)
}, 300_000)
