import type { Block } from "./lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { FIXTURE_FORM_TYPE, FIXTURE_HERO_TYPE, FIXTURE_PROSE_TYPE, asFixtureHero, asFixtureProse, fixtureAsBlock, fixtureFormType, fixtureHeroType, fixtureProseType } from "@/test-utils/fixture-blocks"
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import migrationsTest from "@convex-dev/migrations/test"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import { convexTest } from "../convexTestWithExplicitAdmin"

import { readBlockPresentationCatalog } from "./lib/blocks/presentations"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})
// Generic presentation coverage uses a test catalog and test blocks, not a shipped one.
vi.mock("./lib/blocks/presentations", async (original) => {
  const actual = await original<typeof import("./lib/blocks/presentations")>()
  const { testPresentationReaders } = await import("../test-utils/presentation-catalog")
  return testPresentationReaders(actual, "fixture-hero")
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = {
  subject: "occurrence-owner",
  tokenIdentifier: "occurrence-owner",
}
function app() {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: OWNER,
    publicationAuthority: "missing",
  })
  migrationsTest.register(t)
  return { t, owner: t.withIdentity(OWNER) }
}
const hero = (id = "hero", presentationIdV1 = "centered") => {
  const sample = asFixtureHero(createSampleBlock(fixtureHeroType))
  return fixtureAsBlock({
    ...sample, id, presentationIdV1,
    items: sample.items.map((row, index) => ({ ...row, itemId: `occurrence-button-${index}` })),
  })
}
const section = (id = "section") => fixtureAsBlock({ ...createSampleBlock(fixtureFormType), id, presentationIdV1: "default" })
const paragraph = (text: object) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [text] }] })
const article = (id = "article", body = paragraph({ type: "text", text: "A normal article." })) => fixtureAsBlock({
  id,
  type: FIXTURE_PROSE_TYPE,
  enabled: true,
  // Owner 2026-12-06: publication fixtures fill every required content field.
  primary: { heading: asFixtureProse(createSampleBlock(fixtureProseType)).primary.heading, body },
})
type Fixture = Awaited<ReturnType<typeof fixture>>
async function fixture() {
  const result = app()
  await result.owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Occurrence proof",
    timezone: "UTC",
    defaultLocale: "en",
  })
  const page = await result.t.run((ctx) => ctx.db.query("pages").first())
  return { ...result, pageId: page!._id }
}
async function generations(f: Fixture) {
  return f.t.run(async (ctx) => ({
    locale: (await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", f.pageId).eq("locale", "en")
      )
      .unique())!,
    page: (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", f.pageId))
      .unique())!,
    shared: (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", f.pageId))
      .unique())!,
  }))
}
async function save(f: Fixture, blocks: Block[] = [hero(), article()]) {
  const g = await generations(f)
  return f.owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId: f.pageId,
    locale: "en",
    expectedDraftGeneration: g.locale.draftGeneration,
    expectedLifecycleGeneration: g.page.lifecycleGeneration,
    slug: "home",
    expectedPresentationCatalogRevision: (await readBlockPresentationCatalog())
      .revision,
    draft: {
      pageType: "page",
      localized: { title: "Occurrence proof" },
      blocks,
    },
  })
}
async function publish(f: Fixture) {
  const g = await generations(f)
  return f.owner.mutation(api.cms.publication.publishLocale, {
    pageId: f.pageId,
    locale: "en",
    expectedDraftGeneration: g.locale.draftGeneration,
    expectedSharedDraftGeneration: g.shared.generation,
    expectedPublicGeneration: g.locale.publicGeneration,
    expectedReleaseGeneration: g.locale.releaseGeneration,
    expectedLifecycleGeneration: g.page.lifecycleGeneration,
  })
}
function count(
  f: ReturnType<typeof app>,
  type: string = FIXTURE_HERO_TYPE,
  presentationIds = ["centered"]
) {
  return f.owner.query(api.cms.blockLibrary.getBlockPresentationUsageSummary, {
    type,
    presentationIds,
  })
}
async function maintain(
  f: ReturnType<typeof app>,
  mode: "backfill" | "verify" = "backfill",
  restart = false
) {
  await f.owner.mutation(
    api.lib.publishing.staging.startBlockOccurrenceUsageBackfill,
    {
      mode,
      restart,
    }
  )
  await f.t.finishAllScheduledFunctions(vi.runAllTimers)
}

type T = Fixture["t"]

async function transitionRow(
  t: T,
  transitionId: Id<"siteLanguageTransitions">,
  pageId: Id<"pages">
) {
  return (await t.run((ctx) =>
    ctx.db
      .query("siteLanguageTransitionPages")
      .withIndex("by_transitionId_and_pageId", (q) =>
        q.eq("transitionId", transitionId).eq("pageId", pageId)
      )
      .unique()
  ))!
}
async function tokens(t: T, pageId: Id<"pages">, locale = "en") {
  return t.run(async (ctx) => {
    const state = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .unique()
    const shared = await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique()
    const page = await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique()
    return {
      expectedDraftGeneration: state?.draftGeneration ?? 0,
      expectedSharedDraftGeneration: shared!.generation,
      expectedLifecycleGeneration: page!.lifecycleGeneration,
    }
  })
}
async function start(f: Fixture, mode: "replace_content" | "correct_label" = "replace_content") {
  const { settings, authority } = await f.t.run(async (ctx) => ({
    settings: await ctx.db.query("siteSettings").unique(),
    authority: await ctx.db.query("siteLanguageAuthority").unique(),
  }))
  const transitionId = await f.owner.mutation(
    api.cms.language.startLanguageTransition,
    {
      mode,
      sourceLocale: "en",
      targetLocale: "fr",
      expectedSettingsUpdatedAt: settings!.updatedAt,
      expectedAuthorityVersion: authority!.version,
    }
  )
  for (let n = 0; n < 40; n++) {
    const transition = (await f.t.run((ctx) =>
      ctx.db.get("siteLanguageTransitions", transitionId)
    ))!
    if (transition.phase === "preparing" && transition.cursorPhase === undefined)
      return transitionId
    await f.t.mutation(internal.cms.language.stepLanguageTransition, {
      transitionId,
      generation: transition.generation,
    })
  }
  throw new Error("transition did not prepare")
}
/** Block-reference rows and occurrence-source members of one source. */
async function sourceState(
  f: Fixture,
  sourceKind: "locale_draft" | "current_public",
  locale: string
) {
  return f.t.run(async (ctx) => {
    const sourceTable =
      sourceKind === "locale_draft" ? "pageLocaleDrafts" : "pagePublishedSnapshots"
    let sourceId: string | undefined
    if (sourceKind === "locale_draft") {
      sourceId = (
        await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", f.pageId).eq("locale", locale)
          )
          .unique()
      )?._id
    } else {
      sourceId = (
        await ctx.db
          .query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", f.pageId).eq("locale", locale)
          )
          .unique()
      )?.currentSnapshotId
    }
    const refs = await ctx.db
      .query("pagePublicationBlockReferences")
      .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
        q.eq("pageId", f.pageId).eq("locale", locale).eq("sourceKind", sourceKind)
      )
      .collect()
    const source = sourceId
      ? await ctx.db
          .query("blockOccurrenceSources")
          .withIndex("by_key", (q) => q.eq("key", `${sourceTable}:${sourceId}`))
          .unique()
      : null
    const members = source
      ? await ctx.db
          .query("blockOccurrenceSourceMembers")
          .withIndex("by_sourceId_and_occurrenceId", (q) =>
            q.eq("sourceId", source._id)
          )
          .collect()
      : []
    return {
      sourceId,
      refTypes: refs.map((row) => row.blockType).sort(),
      refCount: refs.length,
      sourceExists: source !== null,
      memberCount: members.length,
    }
  })
}
/** Publishes an en page with the given blocks and checks the starting counts. */
async function seed(f: Fixture, blocks: Parameters<typeof save>[1]) {
  await save(f, blocks)
  await publish(f)
  // Both descriptor types are counted exactly once per occurrence in the snapshot.
  expect(await count(f)).toEqual({ status: "ready", counts: { centered: blocks!.filter((block) => (block.type as string) === FIXTURE_HERO_TYPE).length } })
  expect(await count(f, FIXTURE_FORM_TYPE, ["default"])).toEqual({ status: "ready", counts: { default: blocks!.filter((block) => (block.type as string) === FIXTURE_FORM_TYPE).length } })
}
/** Drives an en -> fr replace_content change up to, not including, prepareTargetPage. */
async function toPrepare(f: Fixture, blocks: Parameters<typeof save>[1], afterSeed?: () => Promise<void>) {
  await seed(f, blocks)
  await afterSeed?.()
  const transitionId = await start(f)
  const { t, owner, pageId } = f
  let row = await transitionRow(t, transitionId, pageId)
  await owner.mutation(api.cms.language.setPageDisposition, {
    transitionId,
    pageId,
    disposition: "target",
    expectedPageGeneration: row.generation,
  })
  const source = await tokens(t, pageId)
  await owner.mutation(api.cms.language.copySourceToTargetDraft, {
    transitionId,
    pageId,
    expectedSourceDraftGeneration: source.expectedDraftGeneration,
    expectedLifecycleGeneration: source.expectedLifecycleGeneration,
  })
  row = await transitionRow(t, transitionId, pageId)
  const target = await tokens(t, pageId, "fr")
  await owner.mutation(api.cms.language.confirmTargetContent, {
    transitionId,
    pageId,
    expectedTargetDraftGeneration: target.expectedDraftGeneration,
    expectedSharedDraftGeneration: target.expectedSharedDraftGeneration,
    expectedPageGeneration: row.generation,
  })
  return transitionId
}
async function prepare(f: Fixture, transitionId: Id<"siteLanguageTransitions">) {
  const row = await transitionRow(f.t, transitionId, f.pageId)
  return f.owner.mutation(api.cms.language.prepareTargetPage, {
    transitionId,
    pageId: f.pageId,
    expectedPageGeneration: row.generation,
  })
}
async function withdraw(f: Fixture, transitionId: Id<"siteLanguageTransitions">) {
  const row = await transitionRow(f.t, transitionId, f.pageId)
  return f.owner.mutation(api.cms.language.setPageDisposition, {
    transitionId,
    pageId: f.pageId,
    disposition: "withdraw",
    expectedPageGeneration: row.generation,
  })
}
// Both immutable snapshots retain their occurrences even after fr withdrawal.
async function expectOracleReady(f: Fixture, heroCount: number, sectionCount: number) {
  // The live counters must agree with the oracle's own recount.
  const live = await count(f)
  const sections = await count(f, FIXTURE_FORM_TYPE, ["default"])
  await maintain(f, "verify")
  expect(await count(f)).toEqual(live)
  expect(await count(f, FIXTURE_FORM_TYPE, ["default"])).toEqual(sections)
  expect(sections).toEqual({ status: "ready", counts: { default: sectionCount } })
  expect(await count(f)).toEqual({
    status: "ready",
    counts: { centered: heroCount },
  })
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test.each(["archive", "withdraw", "trash"] as const)("transition strict default refuses non-deferred %s link target", async (kind) => {
  const f = await fixture()
  const target = await f.owner.mutation(api.cms.pages.create, {
    pageType: "page", slug: "link-target", title: "Target", status: "draft",
    content: { en: { title: "Target", blocks: [] } },
  })
  const targetFixture = { ...f, pageId: target }
  await publish(targetFixture)
  const body = article("linked-body", paragraph({
    type: "text", text: "Frozen link", marks: [{ type: "link", attrs: { href: "/link-target", pageId: target, target: null, rel: null } }],
  }))
  const transitionId = await toPrepare(f, [body], async () => {
    if (kind === "archive") await f.owner.mutation(api.cms.publication.archivePage, { pageId: target, expectedLifecycleGeneration: 1 })
    else if (kind === "trash") await f.owner.mutation(api.cms.publication.softDeletePage, { pageId: target, expectedLifecycleGeneration: 1 })
    else {
      const g = await generations(targetFixture)
      await f.owner.mutation(api.cms.publication.withdrawLocale, {
        pageId: target, locale: "en", expectedLifecycleGeneration: g.page.lifecycleGeneration,
        expectedPublicGeneration: g.locale.publicGeneration, expectedSnapshotId: g.locale.currentSnapshotId!,
      })
    }
  })
  const targetRow = await transitionRow(f.t, transitionId, target)
  if (targetRow) await withdraw(targetFixture, transitionId)
  await expect(prepare(f, transitionId)).rejects.toThrow("PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE")
})

describe("the blocks of a menu when the one language of a site changes", () => {
  const own = (en: string, fr: string) => ({ ...article("own"), type: "site-own-block", primary: { en, fr } })
  const menu = async (f: Fixture, blocks: Record<string, unknown[]>) =>
    f.t.run((ctx) => ctx.db.insert("menus", {
      slug: "primary", updatedAt: 1,
      nav: [{ id: "news", label: { en: "News", fr: "Nouvelles" }, panel: { columns: 1, sections: [], blocks } }] as never,
    }))
  const stored = async (f: Fixture) => (await f.t.run((ctx) => ctx.db.query("menus").first()))!.nav[0]!.panel
  const check = async (f: Fixture, transitionId: Id<"siteLanguageTransitions">) => {
    const row = async () => (await f.t.run((ctx) => ctx.db.get("siteLanguageTransitions", transitionId)))!
    const before = await row()
    await f.owner.mutation(api.cms.language.confirmTransitionPreview, {
      transitionId, expectedPreparedSetVersion: before.preparedSetVersion, expectedCarryDecisionDigest: before.carryDecisionDigest,
    })
    return f.owner.mutation(api.cms.language.validateLanguageTransition, { transitionId, expectedGeneration: (await row()).generation })
  }

  test("the texts were French under the name English: the blocks go to French whole, and no field of a block changes", async () => {
    const f = await fixture()
    await seed(f, [article()])
    const block = own("A field with the name en", "A field with the name fr")
    await menu(f, { en: [block], de: [article("german")] })
    await start(f, "correct_label")
    expect(await stored(f)).toMatchObject({ blocks: { en: [block], fr: [block], de: [article("german")] } })
  })

  test("new texts in French: the change waits until the panel has French blocks too, and then keeps both", async () => {
    const f = await fixture()
    const transitionId = await toPrepare(f, [article()], async () => void (await menu(f, { en: [article("english")] })))
    await prepare(f, transitionId)
    await expect(check(f, transitionId)).rejects.toThrow("LANGUAGE_TRANSITION_MENU_TEXT_MISSING")
    await f.t.run(async (ctx) => {
      const row = (await ctx.db.query("menus").first())!
      const panel = { ...row.nav[0]!.panel!, blocks: { en: [article("english")], fr: [article("french")] } }
      await ctx.db.patch("menus", row._id, { nav: [{ ...row.nav[0]!, panel: panel as never }] })
    })
    await expect(check(f, transitionId)).resolves.toBeDefined()
    expect(await stored(f)).toMatchObject({ blocks: { en: [{ id: "english" }], fr: [{ id: "french" }] } })
  })
})

describe("a language change on a page with several block types", () => {
  test("prepares the target page and clears the target draft block references", async () => {
    const f = await fixture()
    const transitionId = await toPrepare(f, [hero(), section("section-2"), article()])
    const pre = await sourceState(f, "locale_draft", "fr")
    // Precondition: without these the run proves nothing.
    expect(pre.refCount).toBeGreaterThanOrEqual(2)
    expect(pre.refTypes).toEqual([FIXTURE_FORM_TYPE, FIXTURE_HERO_TYPE, FIXTURE_PROSE_TYPE])
    expect(pre.memberCount).toBeGreaterThanOrEqual(1)
    await expect(prepare(f, transitionId)).resolves.toBeDefined()
    expect((await sourceState(f, "locale_draft", "fr")).refCount).toBe(0)
    await expectOracleReady(f, 2, 2)
  })
  test("withdraws a prepared target and clears its published block references", async () => {
    // correct_label prepares fr without a fr draft, so the draft clear does not
    // run first and the published-reference clear is seen alone.
    const f = await fixture()
    await seed(f, [hero(), section("section-2"), article()])
    const transitionId = await start(f, "correct_label")
    await prepare(f, transitionId)
    const pre = await sourceState(f, "current_public", "fr")
    // Precondition: the published fr snapshot holds both block types.
    expect(pre.refCount).toBeGreaterThanOrEqual(2)
    expect(pre.refTypes).toEqual([FIXTURE_FORM_TYPE, FIXTURE_HERO_TYPE, FIXTURE_PROSE_TYPE])
    await withdraw(f, transitionId)
    expect((await sourceState(f, "current_public", "fr")).refCount).toBe(0)
    await expectOracleReady(f, 2, 2)
  })
  test("prepares the target page, then withdraws it, keeping the use counts right", async () => {
    const f = await fixture()
    const transitionId = await toPrepare(f, [hero(), section("section-2"), article()])
    await prepare(f, transitionId)
    const pre = await sourceState(f, "current_public", "fr")
    expect(pre.refCount).toBeGreaterThanOrEqual(2)
    await withdraw(f, transitionId)
    expect((await sourceState(f, "current_public", "fr")).refCount).toBe(0)
    await expectOracleReady(f, 2, 2)
  })
  test("does the same with two occurrences of one block type", async () => {
    const f = await fixture()
    const transitionId = await toPrepare(f, [section(), section("section-2")])
    const draftBefore = await sourceState(f, "locale_draft", "fr")
    expect(draftBefore.refCount).toBe(1)
    expect(draftBefore.memberCount).toBeGreaterThanOrEqual(1)
    await prepare(f, transitionId)
    expect((await sourceState(f, "locale_draft", "fr")).refCount).toBe(0)
    const currentBefore = await sourceState(f, "current_public", "fr")
    expect(currentBefore.refCount).toBe(1)
    await withdraw(f, transitionId)
    expect((await sourceState(f, "current_public", "fr")).refCount).toBe(0)
    await expectOracleReady(f, 0, 4)
  })
})
