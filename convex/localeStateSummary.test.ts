/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { assertStoredLocaleSummaries } from "./localeStateSummary.testFixtures"
import { refreshLocaleStateSummary } from "./lib/publishing/localeStateSummary"
import { readFrozenSnapshotProjection } from "./lib/publishing/snapshots"
import { ensurePageBackfilled } from "./lib/publishing/perLanguageBackfill"
import {
  backfillCurrentSnapshotIndexRow,
  initializeSuccessorPageLocale,
  createTransitionTargetDraft,
  deleteTransitionTargetDraft,
  deleteCancelledRetainedTargetDraft,
  publishPreparedTargetLocale,
  withdrawPreparedTargetLocale,
} from "./cms/publication"
import schema from "./schema"
const modules = import.meta.glob("./**/*.ts")
const OWNER = {
  subject: "locale-summary-owner",
  tokenIdentifier: "locale-summary-owner",
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
async function fixture() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Summary",
    timezone: "UTC",
    defaultLocale: "en",
  })
  const settings = (await owner.query(api.cms.settings.getSettings, {}))!
  const home = settings.homePageId!
  const checked = () => assertStoredLocaleSummaries(t)
  const state = async (id: Id<"pages">, locale = "en") =>
    t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", id).eq("locale", locale)
        )
        .unique()
    )
  const view = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const create = async (slug: string, parentId?: Id<"pages">) => {
    const id = await owner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug,
      title: slug,
      parentId,
      content: { en: { title: slug, blocks: [] } },
    })
    await checked()
    return id
  }
  const save = async (id: Id<"pages">, title: string, locale = "en") => {
    const p = await view(id),
      s = await state(id, locale)
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: id,
      locale,
      slug: s?.adminSlug ?? `summary-${id}-${locale}`,
      draft: { pageType: "page", localized: { title }, blocks: [] },
      expectedDraftGeneration: s?.draftGeneration ?? 0,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
    await checked()
  }
  const publish = async (id: Id<"pages">, locale = "en") => {
    const p = await view(id),
      l = (await state(id, locale))!
    const result = await owner.mutation(api.cms.publication.publishLocale, {
      pageId: id,
      locale,
      expectedDraftGeneration: l.draftGeneration,
      expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
    await checked()
    return result
  }
  const discard = async (id: Id<"pages">, locale = "en") => {
    const p = await view(id),
      l = (await state(id, locale))!
    await owner.mutation(api.cms.publication.discardLocaleDraft, {
      pageId: id,
      locale,
      expectedDraftGeneration: l.draftGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
    await checked()
  }
  const withdraw = async (id: Id<"pages">, locale = "en") => {
    const p = await view(id),
      l = (await state(id, locale))!
    await owner.mutation(api.cms.publication.withdrawLocale, {
      pageId: id,
      locale,
      expectedSnapshotId: l.currentSnapshotId!,
      expectedPublicGeneration: l.publicGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
    await checked()
  }
  const remove = async (id: Id<"pages">, locale: string) => {
    const p = await view(id),
      l = (await state(id, locale))!
    await owner.mutation(api.cms.publication.deleteLocaleContent, {
      pageId: id,
      locale,
      expectedDraftGeneration: l.draftGeneration,
      expectedPublicGeneration: l.publicGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
    await checked()
  }
  const multilingual = async () => {
    const preview = await owner.query(api.cms.modules.preview, {
      changes: [{ moduleId: "multilingual", enabled: true }],
    })
    await owner.mutation(api.cms.modules.commit, {
      expectedConfigurationVersion: preview.configurationVersion,
      changes: [{ moduleId: "multilingual", enabled: true }],
      multilingualCommandTokens: preview.multilingualCommandTokens,
    })
    const { canAdopt, defaultLocale, enabledLocales, ...tokens } =
      await owner.query(api.cms.multilingual.previewAdoption, {})
    if (!canAdopt) throw new Error("Cannot adopt multilingual authority")
    void defaultLocale
    void enabledLocales
    const adopted = await owner.mutation(
      api.cms.multilingual.adoptMultilingualAuthority,
      {
        expectedSettingsUpdatedAt: tokens.expectedSettingsUpdatedAt!,
        expectedModuleConfigurationVersion:
          tokens.expectedModuleConfigurationVersion!,
        expectedAuthorityVersion: tokens.expectedAuthorityVersion!,
      }
    )
    await owner.mutation(api.cms.multilingual.addLanguage, {
      locale: "fr",
      expectedAuthorityVersion: adopted.version,
      expectedModuleConfigurationVersion:
        tokens.expectedModuleConfigurationVersion!,
    })
  }
  await checked()
  return {
    t,
    owner,
    home,
    state,
    view,
    create,
    save,
    publish,
    discard,
    withdraw,
    remove,
    multilingual,
    checked,
  }
}

test("bootstrap, create, save, editor/AI writer, publish, discard, restore, lifecycle, language add/remove and backfill keep the stored source", async () => {
  const f = await fixture()
  await f.multilingual()
  const id = await f.create("working")
  const first = await f.publish(id)
  await f.save(id, "New draft")
  let p = await f.view(id),
    s = (await f.state(id))!
  await f.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId: id,
    expectedLifecycleGeneration: p.lifecycleGeneration,
    localized: {
      locale: "en",
      slug: s.adminSlug!,
      expectedGeneration: s.draftGeneration,
      draft: {
        pageType: "page",
        localized: { title: "Editor and AI path" },
        blocks: [],
      },
    },
  })
  await f.checked()
  await f.discard(id)
  p = await f.view(id)
  s = (await f.state(id))!
  await f.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
    pageId: id,
    locale: "en",
    snapshotId: first.snapshotId,
    expectedDraftGeneration: s.draftGeneration,
    expectedSharedDraftGeneration: p.sharedDraftGeneration,
    expectedLifecycleGeneration: p.lifecycleGeneration,
    expectedPublicGeneration: s.publicGeneration,
    expectedReleaseGeneration: s.releaseGeneration,
  })
  await f.checked()
  await f.publish(id)
  await f.withdraw(id)
  expect((await f.state(id))!.adminSource).toBe("snapshot")
  expect((await f.state(id))!.currentTitle).toBeUndefined()
  await f.save(id, "Français", "fr")
  await f.remove(id, "fr")
  expect((await f.state(id, "fr"))!.adminSource).toBe("none")
  await f.publish(id)
  await f.t.run(async (ctx) => {
    const l = (await ctx.db.get("pageLocalePublicationStates", s._id))!
    await ctx.db.patch("pageLocalePublicationStates", l._id, {
      pageType: undefined,
      publicSince: undefined,
    })
    expect(await backfillCurrentSnapshotIndexRow(ctx, l._id)).toBe("keyed")
    const shared = (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", id))
      .unique())!
    await ctx.db.patch("pageSharedDrafts", shared._id, {
      system: { ...shared.system, seo: { ogTitle: "Legacy" } },
    })
    const state = (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", id))
      .unique())!
    await ctx.db.patch("pagePublicationPageStates", state._id, {
      perLanguageFieldsBackfill: undefined,
    })
  })
  await f.save(id, "Backfill draft")
  await f.t.run(async (ctx) => {
    const state = (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", id))
      .unique())!
    await ctx.db.patch("pagePublicationPageStates", state._id, {
      perLanguageFieldsBackfill: undefined,
    })
    await ensurePageBackfilled(ctx, id)
  })
  await f.checked()
  p = await f.view(id)
  await f.owner.mutation(api.cms.publication.archivePage, {
    pageId: id,
    expectedLifecycleGeneration: p.lifecycleGeneration,
  })
  await f.checked()
  p = await f.view(id)
  await f.owner.mutation(api.cms.publication.restorePage, {
    pageId: id,
    expectedLifecycleGeneration: p.lifecycleGeneration,
  })
  await f.checked()
}, 60_000)

test("stale generations, duplicate drafts, none, empty title and missing rows have explicit summaries", async () => {
  const f = await fixture(),
    id = await f.create("source")
  await f.publish(id)
  const initial = (await f.state(id))!
  await f.t.run(async (ctx) => {
    const state = initial
    const draftId = await ctx.db.insert("pageLocaleDrafts", {
      pageId: id,
      locale: "en",
      pageType: "page",
      generation: state.draftGeneration - 1,
      slug: "stale",
      content: { title: "Stale", blocks: [] },
      updatedBy: { kind: "migration", migrationRunId: "summary-control" },
      createdAt: 1,
      updatedAt: 1,
    })
    await refreshLocaleStateSummary(ctx, state._id)
    expect(
      (await ctx.db.get("pageLocalePublicationStates", state._id))!.adminSource
    ).toBe("snapshot")
    const draft = (await ctx.db.get("pageLocaleDrafts", draftId))!
    const { _id, _creationTime, ...copy } = draft
    void _id
    void _creationTime
    await ctx.db.insert("pageLocaleDrafts", copy)
    await refreshLocaleStateSummary(ctx, state._id)
    expect(
      (await ctx.db.get("pageLocalePublicationStates", state._id))!.adminSource
    ).toBeUndefined()
  })
  expect(
    (await f.owner.query(api.cms.pages.listSummaries, {})).some(
      (row) => row._id === id
    )
  ).toBe(false)
  const empty = await f.create("empty")
  await f.save(empty, "")
  expect((await f.state(empty))!.adminTitle).toBe("")
  const fresh = await f.create("none")
  await f.discard(fresh)
  expect((await f.state(fresh))!.adminSource).toBe("none")
  const freshState = (await f.state(fresh))!
  await f.t.run(async (ctx) => {
    const state = freshState
    await ctx.db.delete("pageLocalePublicationStates", state._id)
    expect(await refreshLocaleStateSummary(ctx, state._id)).toBeNull()
  })
})

test("hint identity, reuse without verification, newer draft precedence, immediate frozen parent and non-routable clearing", async () => {
  const f = await fixture(),
    root = await f.create("root")
  await f.publish(root)
  const parent = await f.create("parent", root)
  await f.publish(parent)
  const child = await f.create("child", parent)
  await f.publish(child)
  const s = (await f.state(child))!
  expect(s).toMatchObject({
    currentParentId: parent,
    currentParentPath: "/root/parent",
  })
  const rootState = (await f.state(root))!
  const hints = await f.t.run(async (ctx) => ({
    real: (await readFrozenSnapshotProjection(
      ctx,
      s.currentSnapshotId!,
      child,
      "en"
    ))!,
    other: (await readFrozenSnapshotProjection(
      ctx,
      rootState.currentSnapshotId!,
      root,
      "en"
    ))!,
  }))
  await f.t.run(async (ctx) => {
    await ctx.db.patch("pageLocalePublicationStates", s._id, {
      currentTitle: "wrong",
    })
    await refreshLocaleStateSummary(ctx, s._id, { current: hints.other })
  })
  expect((await f.state(child))!.currentTitle).toBe("child")
  await f.t.run(async (ctx) => {
    const snapshot = (await ctx.db.get(
      "pagePublishedSnapshots",
      s.currentSnapshotId!
    ))!
    const candidate = (await ctx.db.get(
      "pageLocalePublicationCandidates",
      snapshot.candidateId
    ))!
    await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, {
      digest: "unverifiable",
    })
    const before = await ctx.meta.getTransactionMetrics()
    await refreshLocaleStateSummary(ctx, s._id, { current: hints.real })
    const after = await ctx.meta.getTransactionMetrics()
    expect(after.databaseQueries.used - before.databaseQueries.used).toBe(2)
    expect(
      (await ctx.db.get("pageLocalePublicationStates", s._id))!.adminSource
    ).toBe("snapshot")
    await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, {
      digest: candidate.digest,
    })
  })
  await f.save(child, "Newer matching draft")
  await f.t.run(async (ctx) => {
    const moved = {
      ...hints.real,
      path: "/moved/child",
      payload: {
        ...hints.real.payload,
        localized: { ...hints.real.payload.localized, slug: "moved-child" },
      },
    }
    const snapshot = (await ctx.db.get(
      "pagePublishedSnapshots",
      s.currentSnapshotId!
    ))!
    // A second frozen verification would now fail; the trusted exact-id hint must suffice.
    await ctx.db.patch(
      "pageLocalePublicationCandidates",
      snapshot.candidateId,
      { digest: "unverifiable" }
    )
    await refreshLocaleStateSummary(ctx, s._id, { current: moved })
    const row = (await ctx.db.get("pageLocalePublicationStates", s._id))!
    expect(row).toMatchObject({
      adminSource: "draft",
      adminTitle: "Newer matching draft",
      adminSlug: "child",
      currentSlug: "moved-child",
    })
    const before = await ctx.meta.getTransactionMetrics()
    await refreshLocaleStateSummary(ctx, s._id, { current: moved })
    const after = await ctx.meta.getTransactionMetrics()
    expect(after.documentsWritten.used - before.documentsWritten.used).toBe(0)
    await refreshLocaleStateSummary(ctx, s._id, {
      current: {
        ...moved,
        payload: { ...moved.payload, route: { kind: "non_routable" } },
      },
    })
    const nonroute = (await ctx.db.get("pageLocalePublicationStates", s._id))!
    expect(nonroute.currentParentId).toBeUndefined()
    expect(nonroute.currentParentPath).toBeUndefined()
  })
})

test("mixed summary parity, untranslated fast path, whole-site parents and exact picker prefilter", async () => {
  const f = await fixture()
  await f.multilingual()
  const root = await f.create("published-parent")
  await f.publish(root)
  const draft = await f.create("draft-child", root)
  const unpublished = await f.create("unpublished-parent")
  await f.create("under-unpublished", unpublished)
  const archived = await f.create("archived-parent")
  await f.publish(archived)
  await f.create("under-archived", archived)
  let p = await f.view(archived)
  await f.owner.mutation(api.cms.publication.archivePage, {
    pageId: archived,
    expectedLifecycleGeneration: p.lifecycleGeneration,
  })
  const frOnly = await f.create("french-only")
  await f.save(frOnly, "Seulement français", "fr")
  await f.publish(frOnly, "fr")
  const withdrawn = await f.create("withdrawn")
  await f.publish(withdrawn)
  await f.withdraw(withdrawn)
  await f.save(draft, "Draft title")
  p = await f.view(draft)
  await f.owner.mutation(api.cms.publication.saveSharedDraft, {
    pageId: draft,
    expectedSharedDraftGeneration: p.sharedDraftGeneration,
    expectedLifecycleGeneration: p.lifecycleGeneration,
    parentId: unpublished,
  })

  const untranslated = await f.create("untranslated")
  await f.save(untranslated, "À supprimer", "fr")
  await f.remove(untranslated, "fr")
  const duplicate = await f.create("duplicate")
  await f.t.run(async (ctx) => {
    const drafts = await ctx.db
      .query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", duplicate).eq("locale", "en")
      )
      .take(2)
    const { _id, _creationTime, ...copy } = drafts[0]!
    void _id
    void _creationTime
    await ctx.db.insert("pageLocaleDrafts", copy)
    const state = (await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", duplicate).eq("locale", "en")
      )
      .unique())!
    await refreshLocaleStateSummary(ctx, state._id)
  })
  const joined = await f.owner.query(api.cms.pages.listSummaries, {})
  // Clearing only the stored source marker forces today's unchanged projection.
  const before = await f.t.run(async (ctx) => {
    const states = await ctx.db.query("pageLocalePublicationStates").collect()
    for (const state of states)
      await ctx.db.patch("pageLocalePublicationStates", state._id, {
        adminSource: undefined,
      })
    return states
  })
  const old = await f.owner.query(api.cms.pages.listSummaries, {})
  expect(joined).toEqual(old)
  await f.t.run(async (ctx) => {
    for (const state of before)
      await ctx.db.patch("pageLocalePublicationStates", state._id, {
        adminSource: state.adminSource,
      })
  })
  // Limit must not shrink the parent/language scans.
  expect(
    await f.owner.query(api.cms.pages.listSummaries, { limit: 2 })
  ).toEqual(joined.slice(0, 2))
  // Independent predicate over fully hydrated rows: path/title/slug, both locale modes.
  for (const locale of [undefined, "en", "fr"])
    for (const includeDrafts of [true, false]) {
      const built = await f.owner.query(api.cms.pages.listLinkablePages, {
        locale,
        includeDrafts,
        limit: 100,
      })
      for (const search of [
        "draft",
        "parent",
        "français",
        "/fr/",
        "untranslated",
        "not present",
        "",
      ]) {
        const needle = search.trim().toLowerCase()
        const expected = built.filter((row) => {
          const values = locale
            ? [
                row.path,
                row.localizedTitles[locale],
                row.localizedSlugs?.[locale] ?? row.slug,
              ]
            : [
                row.path,
                ...Object.values(row.localizedTitles),
                row.slug,
                ...Object.values(row.localizedSlugs ?? {}),
              ]
          return (
            !needle ||
            values.some((value) => value?.toLowerCase().includes(needle))
          )
        })
        expect(
          await f.owner.query(api.cms.pages.listLinkablePages, {
            locale,
            includeDrafts,
            search,
            limit: 100,
          })
        ).toEqual(expected)
      }
    }
  // A none source is normal: remove the corrupt control, then queries cost a
  // fixed number of scans even with an untranslated FR row present.
  await f.t.run(async (ctx) => {
    const states = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", duplicate))
      .take(10)
    for (const state of states)
      await ctx.db.patch("pageLocalePublicationStates", state._id, {
        adminSource: "none",
      })
  })
  const measured = await f.owner.query(async (ctx) => {
    const before = await ctx.meta.getTransactionMetrics()
    await ctx.runQuery(api.cms.pages.listSummaries, {})
    const after = await ctx.meta.getTransactionMetrics()
    return after.databaseQueries.used - before.databaseQueries.used
  })
  expect(measured).toBe(8)
}, 60_000)

test("transition create, prepared publication, withdrawal, cancellation and retained-target deletion refresh summaries", async () => {
  const f = await fixture(),
    id = await f.create("transition")
  await f.publish(id)
  const setup = await f.t.run(async (ctx) => ({
    settings: (await ctx.db.query("siteSettings").unique())!,
    authority: (await ctx.db.query("siteLanguageAuthority").unique())!,
  }))
  const transitionId = await f.owner.mutation(
    api.cms.language.startLanguageTransition,
    {
      mode: "replace_content",
      sourceLocale: "en",
      targetLocale: "fr",
      expectedSettingsUpdatedAt: setup.settings.updatedAt,
      expectedAuthorityVersion: setup.authority.version,
    }
  )
  await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  await f.checked()
  if (!(await f.state(id, "fr"))) {
    await f.t.run((ctx) =>
      createTransitionTargetDraft(ctx, {
        transitionId,
        pageId: id,
        slug: "transition-fr",
        content: { title: "Cible", blocks: [] },
      })
    )
    await f.checked()
  }
  await f.save(id, "Cible", "fr")
  const p = await f.view(id),
    s = (await f.state(id, "fr"))!
  const prepared = await f.t.run((ctx) =>
    publishPreparedTargetLocale(ctx, {
      transitionId,
      pageId: id,
      arm: "draft",
      expectedTargetPublicGeneration: s.publicGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedReleaseGeneration: s.releaseGeneration,
      expectedTargetDraftGeneration: s.draftGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
    })
  )
  await f.checked()
  await f.t.run((ctx) =>
    withdrawPreparedTargetLocale(ctx, {
      transitionId,
      pageId: id,
      expectedSnapshotId: prepared.snapshotId,
      expectedPublicGeneration: prepared.publicGeneration,
    })
  )
  await f.checked()
  await f.t.run(async (ctx) => {
    await ctx.db.patch("siteLanguageTransitions", transitionId, {
      phase: "cancelling",
    })
    await deleteTransitionTargetDraft(ctx, { transitionId, pageId: id })
  })
  await f.checked()
  await f.t.run(async (ctx) => {
    await ctx.db.patch("siteLanguageTransitions", transitionId, {
      phase: "preparing",
    })
    await createTransitionTargetDraft(ctx, {
      transitionId,
      pageId: id,
      slug: "retained",
      content: { title: "Retained", blocks: [] },
    })
  })
  await f.checked()
  const retained = (await f.state(id, "fr"))!
  await f.t.run((ctx) =>
    deleteCancelledRetainedTargetDraft(ctx, {
      pageId: id,
      locale: "fr",
      expectedDraftGeneration: retained.draftGeneration,
      expectedLifecycleGeneration: p.lifecycleGeneration,
    })
  )
  await f.checked()
}, 60_000)

test("the site join retains all five languages with a limited result window", async () => {
  const f = await fixture()
  const id = await f.create("five-languages")
  await f.t.run(async (ctx) => {
    const page = (await ctx.db.get("pages", id))!
    for (const locale of ["fr", "de", "es", "it"]) {
      await initializeSuccessorPageLocale(
        ctx,
        page,
        locale,
        { content: { title: `Title ${locale}`, blocks: [] }, slug: `five-${locale}` },
        { kind: "migration", migrationRunId: "summary-five-languages" },
        Date.now()
      )
    }
  })
  await f.checked()
  const row = (
    await f.owner.query(api.cms.pages.listSummaries, { limit: 2 })
  ).find((row) => row._id === id)!
  expect(row.localizedTitles).toEqual({
    en: "five-languages",
    fr: "Title fr",
    de: "Title de",
    es: "Title es",
    it: "Title it",
  })
})
