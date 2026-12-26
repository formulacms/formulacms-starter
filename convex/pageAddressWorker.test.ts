import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { asFixtureProse, fixtureAsBlock, fixtureProseType } from "@/test-utils/fixture-blocks"
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import type { Id } from "./_generated/dataModel"
import * as publication from "./cms/publication"
import * as snapshotReads from "./lib/publishing/snapshots"
import { serializeLocalePublicationCandidate } from "./lib/publishing/localeCandidate"
import * as summaries from "./lib/publishing/localeStateSummary"
import {
  createPublicSnapshotProjectionReader,
  readCurrentSnapshotProjection,
} from "./lib/publishing/snapshots"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

const modules = import.meta.glob("./**/*.ts")
const identity = {
  subject: "admission-owner",
  tokenIdentifier: "admission-owner",
}
async function fixture() {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: identity,
    publicationAuthority: "missing",
  })
  const owner = t.withIdentity(identity)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const create = (slug: string, parentId?: Id<"pages">) =>
    owner.mutation(api.cms.pages.create, {
      pageType: "page",
      slug,
      title: slug,
      status: "draft",
      parentId,
      content: {
        en: { title: slug, blocks: [] },
        fr: { title: `FR ${slug}`, blocks: [] },
      },
    })
  const home = await create("home")
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Admission",
      siteUrl: "",
      defaultLocale: "en",
      enabledLocales: ["en", "fr"],
      homePageId: home,
      updatedAt: 1,
    })
  )
  const edit = async (id: Id<"pages">) =>
    (await owner.query(api.cms.pages.getForEdit, { id }))!.publication!
  const publish = async (pageId: Id<"pages">, locale = "en") => {
    const p = await edit(pageId),
      l = p.locales.find((r) => r.locale === locale)!
    return owner.mutation(api.cms.publication.publishLocale, {
      pageId,
      locale,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      expectedSharedDraftGeneration: p.sharedDraftGeneration,
      expectedDraftGeneration: l.draftGeneration,
      expectedPublicGeneration: l.publicGeneration,
      expectedReleaseGeneration: l.releaseGeneration,
    })
  }
  const save = async (
    pageId: Id<"pages">,
    slug: string,
    locale = "en",
    parentId?: Id<"pages">
  ) => {
    const p = await edit(pageId),
      l = p.locales.find((r) => r.locale === locale)!
    return owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId,
      expectedLifecycleGeneration: p.lifecycleGeneration,
      localized: {
        locale,
        slug,
        expectedGeneration: l.draftGeneration,
        draft: {
          pageType: "page",
          localized: { title: `Draft ${slug}` },
          blocks: [],
        },
      },
      ...(parentId
        ? { shared: { parentId, expectedGeneration: p.sharedDraftGeneration } }
        : {}),
    })
  }
  const state = (pageId: Id<"pages">, locale = "en") =>
    t.run((ctx) =>
      ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", pageId).eq("locale", locale)
        )
        .unique()
    )
  const preview = (pageId: Id<"pages">, locale = "en") =>
    owner.query(api.cms.publication.previewPublishedDescendantMoves, {
      pageId,
      locale,
    })
  const stored = () =>
    t.run(async (ctx) => ({
      snapshots: await ctx.db.query("pagePublishedSnapshots").collect(),
      states: await ctx.db.query("pageLocalePublicationStates").collect(),
      drafts: await ctx.db.query("pageLocaleDrafts").collect(),
      shared: await ctx.db.query("pageSharedDrafts").collect(),
      candidates: await ctx.db
        .query("pageLocalePublicationCandidates")
        .collect(),
    }))
  return { t, owner, create, publish, save, state, preview, stored }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})
const run = (
  f: Awaited<ReturnType<typeof fixture>>,
  rootPageId: Id<"pages">,
  locale = "en"
) =>
  f.t.mutation(internal.cms.publication.movePublishedDescendants, {
    rootPageId,
    locale,
  })
const failure = (
  f: Awaited<ReturnType<typeof fixture>>,
  pageId: Id<"pages">,
  locale = "en"
) => f.owner.query(api.cms.publication.getChildMoveFailure, { pageId, locale })
const retry = (
  f: Awaited<ReturnType<typeof fixture>>,
  pageId: Id<"pages">,
  locale = "en"
) =>
  f.owner.mutation(api.cms.publication.retryPublishedDescendantMove, {
    pageId,
    locale,
  })
// Direct worker invocation does not update the native scheduled job's state.
// A terminal notice assertion must explicitly establish an ended job.
const endMoveJob = async (f: Awaited<ReturnType<typeof fixture>>, pageId: Id<"pages">) => {
  const state = (await f.state(pageId))!
  await f.t.run((ctx) => ctx.db.patch("_scheduled_functions" as never, state.childMove!.jobId as never,
    { state: { kind: "success" } } as never))
}
async function tree(count = 5) {
  const f = await fixture(),
    root = await f.create("a")
  await f.publish(root)
  await f.publish(root, "fr")
  const children: Id<"pages">[] = []
  for (let i = 0; i < count; i++) {
    const id = await f.create(`x${i}`, root)
    await f.publish(id)
    await f.publish(id, "fr")
    children.push(id)
  }
  return { ...f, root, children }
}
async function converge(f: Awaited<ReturnType<typeof tree>>, locale = "en") {
  for (let i = 0; i < 110; i++) {
    if (
      !(
        await f.t.run((ctx) =>
          publication.listPublishedDescendantMoves(ctx, f.root, locale)
        )
      ).length
    )
      return
    await run(f, f.root, locale)
  }
  throw new Error("DID_NOT_CONVERGE")
}
describe("published descendant worker", () => {
  test.each([
    ["all hints", ["currentSlug", "currentTitle", "currentParentId", "currentParentPath"]],
    ["slug only", ["currentSlug"]],
    ["parent identity only", ["currentParentId"]],
    ["parent path only", ["currentParentPath"]],
    ["title only", ["currentTitle"]],
    ["raw root and intermediate parent", ["currentSlug", "currentTitle", "currentParentId", "currentParentPath"]],
  ] as const)("missing published summary: %s converges through Publish and the scheduled worker", async (label, hints) => {
    const f = await tree(1), child = f.children[0]!, grand = await f.create("grand", child)
    await f.publish(grand)
    await f.publish(grand, "fr")
    await f.save(child, "unsaved-child")
    await f.save(grand, "unsaved-grand")
    // Only optional materialized hints simulate a legacy row. All frozen
    // publications and Working Drafts were produced through real commands.
    const strip = (ids: Id<"pages">[]) => f.t.run(async (ctx) => {
      for (const pageId of ids) {
        const state = await ctx.db.query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique()
        await ctx.db.patch("pageLocalePublicationStates", state!._id,
          Object.fromEntries(hints.map(hint => [hint, undefined])))
      }
    })
    await strip([child, grand])
    const before = await f.stored()
    const lifecycleBefore = await f.t.run(ctx => ctx.db.query("pagePublicationPageStates").collect())
    await f.save(f.root, "b")
    expect(await f.preview(f.root)).toEqual({ total: 2, pages: [
      { pageId: child, title: "x0", oldPath: "/a/x0", newPath: "/b/x0" },
      { pageId: grand, title: "grand", oldPath: "/a/x0/grand", newPath: "/b/x0/grand" },
    ] })
    await f.publish(f.root)
    if (label === "raw root and intermediate parent") await strip([f.root])
    expect((await f.state(child))!.currentPath).toBe("/a/x0")
    await f.t.finishAllScheduledFunctions(vi.runAllTimers)
    const remaining = await f.t.run(ctx => publication.listPublishedDescendantMoves(ctx, f.root, "en"))
    // A successful job must not suppress the notice while silently leaving
    // eligible stale work behind. Assert both truth surfaces together.
    expect({ remaining: remaining.map(move => move.oldPath), failure: await failure(f, f.root) })
      .toEqual({ remaining: [], failure: null })
    const after = await f.stored()
    for (const [pageId, path] of [[child, "/b/x0"], [grand, "/b/x0/grand"]] as const) {
      const old = before.states.find(row => row.pageId === pageId && row.locale === "en")!
      const next = after.states.find(row => row.pageId === pageId && row.locale === "en")!
      expect(next).toMatchObject({ currentPath: path, draftGeneration: old.draftGeneration,
        publicGeneration: old.publicGeneration + 1, releaseGeneration: old.releaseGeneration + 1,
        publicSince: old.publicSince, draftBaseSnapshotId: next.currentSnapshotId })
      for (const key of ["drafts", "shared"] as const)
        expect(after[key].filter(row => row.pageId === pageId)).toEqual(before[key].filter(row => row.pageId === pageId))
      expect(after.states.find(row => row.pageId === pageId && row.locale === "fr"))
        .toEqual(before.states.find(row => row.pageId === pageId && row.locale === "fr"))
      const oldSnapshot = before.snapshots.find(row => row._id === old.currentSnapshotId)!
      const newSnapshot = after.snapshots.find(row => row._id === next.currentSnapshotId)!
      expect(after.snapshots.find(row => row._id === oldSnapshot._id)).toEqual(oldSnapshot)
      expect(newSnapshot).toMatchObject({ addressOnly: true,
        sourceDraftGeneration: oldSnapshot.sourceDraftGeneration,
        sourceSharedDraftGeneration: oldSnapshot.sourceSharedDraftGeneration })
      const oldPayload = JSON.parse(before.candidates.find(row => row._id === oldSnapshot.candidateId)!.payloadJson)
      const newPayload = JSON.parse(after.candidates.find(row => row._id === newSnapshot.candidateId)!.payloadJson)
      expect({ ...newPayload, route: oldPayload.route }).toEqual(oldPayload)
      expect(newPayload.route.canonicalPath).toBe(path)
    }
    expect(await f.t.run(ctx => ctx.db.query("pagePublicationPageStates").collect())).toEqual(lifecycleBefore)
  })

  test("moves frozen content parents first, keeps working drafts/provenance/clocks, refreshes summaries and revalidates", async () => {
    const f = await tree(1),
      child = f.children[0]!,
      grand = await f.create("grand", child)
    await f.publish(grand)
    const contentClocks = (await f.owner.query(api.cms.pages.getForEdit, {
        id: child,
      }))!.publication!,
      contentLocale = contentClocks.locales.find((r) => r.locale === "en")!
    await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: child,
      locale: "en",
      slug: "x0",
      expectedDraftGeneration: contentLocale.draftGeneration,
      expectedLifecycleGeneration: contentClocks.lifecycleGeneration,
      draft: {
        pageType: "page",
        localized: { title: "Frozen title" },
        blocks: [
          fixtureAsBlock({
            id: "body",
            type: "fixture-prose",
            enabled: true,
            primary: {
              // Owner 2026-12-06: publication fixtures fill every required content field.

              heading: asFixtureProse(createSampleBlock(fixtureProseType)).primary.heading,
              body: JSON.stringify({
                type: "doc",
                content: [
                  {
                    type: "paragraph",
                    content: [
                      {
                        type: "text",
                        text: 'Literal <html> ["JSON"] &nbsp;',
                        marks: [{ type: "bold" }],
                      },
                      {
                        type: "text",
                        text: "Visit",
                        marks: [
                          {
                            type: "link",
                            attrs: {
                              href: "/a",
                              pageId: f.root,
                              target: null,
                              rel: null,
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              }),
            },
          }),
        ],
      },
    })
    await f.publish(child)
    const oldState = (await f.state(child))!,
      oldSnapshot = await f.t.run((ctx) =>
        ctx.db.get("pagePublishedSnapshots", oldState.currentSnapshotId!)
      )
    await f.save(child, "draft-new")
    const before = await f.stored(),
      oldFr = await f.state(child, "fr")
    await f.save(f.root, "b")
    await f.publish(f.root)
    expect((await f.state(child))!.currentPath).toBe("/a/x0")
    // A live multilingual authority records both address and publication
    // freshness for each frozen language moved, with no other-locale effect.
    await f.t.run(async (ctx) => {
      await ctx.db.insert("siteLanguageAuthority", {
        key: "site-language-v1", version: 1, currentLocale: "en",
        mode: "multilingual", enabledLocales: ["en", "fr"], updatedAt: Date.now(),
      })
      await ctx.db.insert("cmsModuleState", {
        key: "owner", configurationVersion: 1,
        enabledModules: [{ moduleId: "multilingual", configVersion: 1 }],
      })
    })
    expect(await f.t.run((ctx) => ctx.db.query("siteLanguageFreshness").collect())).toEqual([])
    await run(f, f.root)
    expect(await f.t.run((ctx) => ctx.db.query("siteLanguageFreshness").collect())).toEqual([
      expect.objectContaining({ scope: "locale", locale: "en", routeClaimVersion: 2, publicationSetVersion: 2 }),
    ])
    expect((await f.state(child))!).toMatchObject({
      currentPath: "/b/x0",
      currentParentPath: "/b",
      draftGeneration: oldState.draftGeneration + 1,
      publicGeneration: oldState.publicGeneration + 1,
      publicSince: oldState.publicSince,
    })
    expect((await f.state(grand))!.currentPath).toBe("/b/x0/grand")
    const after = await f.stored()
    expect(after.drafts.filter((r) => r.pageId === child)).toEqual(
      before.drafts.filter((r) => r.pageId === child)
    )
    expect(after.shared.filter((r) => r.pageId === child)).toEqual(
      before.shared.filter((r) => r.pageId === child)
    )
    expect(await f.state(child, "fr")).toEqual(oldFr)
    const state = (await f.state(child))!,
      snapshot = await f.t.run((ctx) =>
        ctx.db.get("pagePublishedSnapshots", state.currentSnapshotId!)
      )
    expect(snapshot).toMatchObject({
      addressOnly: true,
      sourceDraftGeneration: oldSnapshot!.sourceDraftGeneration,
      sourceSharedDraftGeneration: oldSnapshot!.sourceSharedDraftGeneration,
    })
    expect(state.draftBaseSnapshotId).toBe(snapshot!._id)
    const oldCandidate = before.candidates.find(
        (r) => r._id === oldSnapshot!.candidateId
      )!,
      newCandidate = after.candidates.find(
        (r) => r._id === snapshot!.candidateId
      )!
    expect(JSON.parse(newCandidate.payloadJson).localized).toEqual(
      JSON.parse(oldCandidate.payloadJson).localized
    )
    expect(JSON.parse(newCandidate.payloadJson).shared).toEqual(
      JSON.parse(oldCandidate.payloadJson).shared
    )
    const pageLinks = await f.t.run((ctx) =>
      ctx.db
        .query("pagePublicationDocumentReferences")
        .withIndex("by_pageId_and_locale_and_sourceKind", (q) =>
          q
            .eq("pageId", child)
            .eq("locale", "en")
            .eq("sourceKind", "current_public")
        )
        .collect()
    )
    expect(
      pageLinks.some(
        (r) => r.referenceOrigin === "link" && r.targetId === f.root
      )
    ).toBe(true)
    expect(
      await f.owner.query(api.cms.publication.listSnapshotHistory, {
        pageId: child,
        locale: "en",
      })
    ).toHaveLength(2)
    await expect(
      f.owner.mutation(api.cms.publication.publishLocale, {
        pageId: child,
        locale: "en",
        expectedLifecycleGeneration: 1,
        expectedSharedDraftGeneration: 1,
        expectedDraftGeneration: state.draftGeneration,
        expectedPublicGeneration: oldState.publicGeneration,
        expectedReleaseGeneration: oldState.releaseGeneration,
      })
    ).rejects.toThrow("PAGE_LOCALE_PUBLICATION_STALE")
    const intents = await f.t.run((ctx) =>
      ctx.db.query("pagePublicationRevalidationIntents").collect()
    )
    expect(intents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pageId: child,
          oldPath: "/a/x0",
          newPath: "/b/x0",
        }),
        expect.objectContaining({
          pageId: grand,
          oldPath: "/a/x0/grand",
          newPath: "/b/x0/grand",
        }),
      ])
    )
    const beforeNoop = await f.stored()
    await run(f, f.root)
    expect(await f.stored()).toEqual(beforeNoop)
  })
  test("route growth over the candidate ceiling blocks only that child and subtree before any writes", async () => {
    const f = await tree(0),
      child = await f.create("a-full", f.root)
    await f.publish(child)
    const state = (await f.state(child))!
    const original = (await f.t.run((ctx) =>
      snapshotReads.readFrozenSnapshotProjection(
        ctx,
        state.currentSnapshotId!,
        child,
        "en"
      )
    ))!
    const empty = {
      ...original.payload,
      localized: {
        ...original.payload.localized,
        content: { ...original.payload.localized.content, metaDescription: "" },
      },
    }
    const padding =
      524288 - serializeLocalePublicationCandidate(empty).payloadBytes
    const { blocks, ...localized } = original.payload.localized.content
    await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: child,
      locale: "en",
      slug: "a-full",
      expectedDraftGeneration: state.draftGeneration,
      expectedLifecycleGeneration: 1,
      draft: {
        pageType: "page",
        localized: { ...localized, title: "a-full", metaDescription: "x".repeat(padding) },
        blocks: blocks as never,
      },
    })
    await f.publish(child)
    const hugeState = (await f.state(child))!
    const huge = (await f.t.run((ctx) =>
      snapshotReads.readFrozenSnapshotProjection(
        ctx,
        hugeState.currentSnapshotId!,
        child,
        "en"
      )
    ))!
    expect(serializeLocalePublicationCandidate(huge.payload).payloadBytes).toBe(
      524288
    )
    const grandchild = await f.create("grand", child)
    await f.publish(grandchild)
    const sibling = await f.create("z-other", f.root)
    await f.publish(sibling)
    await f.save(child, "working-draft")
    const root = (await f.state(f.root))!,
      nextSlug = "a-much-longer-parent"
    await f.owner.mutation(api.cms.publication.saveEditorDraft, {
      pageId: f.root,
      expectedLifecycleGeneration: 1,
      localized: {
        locale: "en",
        slug: nextSlug,
        expectedGeneration: root.draftGeneration,
        draft: { pageType: "page", localized: { title: "a" }, blocks: [] },
      },
    })
    await f.publish(f.root)
    const currentRoot = (await f.state(f.root))!
    const expectedRoute = {
      ...huge.payload,
      route: {
        kind: "routable" as const,
        canonicalPath: `/${nextSlug}/a-full`,
        ancestry: [
          {
            pageId: f.root,
            snapshotId: currentRoot.currentSnapshotId!,
            publicGeneration: currentRoot.publicGeneration,
            title: "a",
            canonicalPath: `/${nextSlug}`,
          },
        ],
      },
    }
    const resultingBytes = new TextEncoder().encode(
      JSON.stringify(expectedRoute)
    ).byteLength
    // Identical frozen content/title; only route strings grew (IDs/clocks keep
    // the same encoded width). Use the production encoder to prove rejection.
    expect(resultingBytes).toBe(524288 + 2 * (nextSlug.length - 1))
    expect(() => serializeLocalePublicationCandidate(expectedRoute)).toThrow(
      "PUBLISHED_SNAPSHOT_PAYLOAD_TOO_LARGE"
    )
    const ids = new Set([child, grandchild])
    const capture = () =>
      f.t.run(async (ctx) => {
        const rows: Record<string, unknown> = {}
        for (const table of [
          "pagePublicationPageStates",
          "pageSharedDrafts",
          "pageLocaleDrafts",
          "pageLocalePublicationStates",
          "pageLocalePublicationCandidates",
          "pageLocalePublicationReleases",
          "pagePublishedSnapshots",
          "pageHistoricalLocaleRoutes",
          "pagePublicationDocumentReferences",
          "pagePublicationMediaReferences",
          "pagePublicationBlockReferences",
        ] as const) {
          rows[table] = (await ctx.db.query(table).collect()).filter((row) =>
            ids.has(row.pageId)
          )
        }
        rows.pages = await Promise.all(
          [...ids].map((id) => ctx.db.get("pages", id))
        )
        return rows
      })
    const before = await capture(),
      jobId = currentRoot.childMove!.jobId
    await expect(run(f, f.root)).resolves.toBeNull()
    expect(await capture()).toEqual(before)
    expect((await f.state(sibling))!.currentPath).toBe(`/${nextSlug}/z-other`)
    await endMoveJob(f, f.root)
    expect(await failure(f, f.root)).toMatchObject({
      count: 2,
      code: "PAGE_ADDRESS_MOVE_ERROR",
      pageId: child,
    })
    expect((await f.state(f.root))!.childMove!.jobId).toBe(jobId)
    expect(
      (await f.t.run((ctx) =>
        ctx.db.system.get("_scheduled_functions", jobId)
      ))!.state.kind
    ).not.toBe("failed")
    for (const path of ["/a/a-full", "/a/a-full/grand"]) {
      expect(
        await f.owner.query(api.cms.pages.resolveHistoricalPublishedPath, {
          locale: "en",
          path,
          languageVersion: 0,
        })
      ).toMatchObject({ disposition: "current" })
    }
    const metrics = publication.childMoveBudgetSeam.metrics
    const spy = vi
      .spyOn(publication.childMoveBudgetSeam, "metrics")
      .mockImplementation(async (ctx) => {
        const m = await metrics(ctx)
        return {
          ...m,
          bytesRead: { ...m.bytesRead, used: 8_300_000, remaining: 8_477_216 },
        }
      })
    await run(f, f.root)
    await endMoveJob(f, f.root)
    expect(await failure(f, f.root)).toMatchObject({
      pageId: child,
      code: "PAGE_ADDRESS_MOVE_ERROR",
    })
    spy.mockRestore()
    for (let i = 0; i < 2; i++) {
      await retry(f, f.root)
      const retryJob = (await f.state(f.root))!.childMove!.jobId
      await run(f, f.root)
      expect((await f.state(f.root))!.childMove!.jobId).toBe(retryJob)
      await endMoveJob(f, f.root)
      expect(await failure(f, f.root)).toMatchObject({
        count: 2,
        code: "PAGE_ADDRESS_MOVE_ERROR",
        pageId: child,
      })
      expect(await capture()).toEqual(before)
    }
  })

  test("A/B/C with moved and unmoved children; A/B/A returns without loops", async () => {
    const f = await tree(5)
    await f.save(f.root, "b")
    await f.publish(f.root)
    await run(f, f.root)
    expect(
      (await Promise.all(f.children.map((id) => f.state(id)))).filter((r) =>
        r!.currentPath!.startsWith("/b/")
      ).length
    ).toBeGreaterThan(0)
    expect(
      (await Promise.all(f.children.map((id) => f.state(id)))).some((r) =>
        r!.currentPath!.startsWith("/a/")
      )
    ).toBe(true)
    await f.save(f.root, "c")
    await f.publish(f.root)
    await converge(f)
    for (const id of f.children)
      expect((await f.state(id))!.currentPath).toMatch(/^\/c\//)
    await f.save(f.root, "a")
    await f.publish(f.root)
    await converge(f)
    for (const id of f.children)
      expect((await f.state(id))!.currentPath).toMatch(/^\/a\//)
  })
  test("throw after k moves rolls back current batch, preserves earlier batch, retry finishes", async () => {
    const f = await tree(6)
    await f.save(f.root, "b")
    await f.publish(f.root)
    await run(f, f.root)
    const before = await f.stored(),
      original = summaries.refreshLocaleStateSummary
    let calls = 0
    const spy = vi
      .spyOn(summaries, "refreshLocaleStateSummary")
      .mockImplementation(async (...args) => {
        const result = await original(...args)
        if (++calls === 2) throw new Error("INJECTED_BATCH_FAILURE")
        return result
      })
    await expect(run(f, f.root)).rejects.toThrow("INJECTED_BATCH_FAILURE")
    expect(await f.stored()).toEqual(before)
    spy.mockRestore()
    await retry(f, f.root)
    await converge(f)
    expect(await failure(f, f.root)).toBeNull()
  })
  test("taken branch and its descendants stay old, unrelated branch progresses; retry after free converges", async () => {
    const f = await tree(2),
      blocked = f.children[0]!,
      grand = await f.create("grand", blocked)
    await f.publish(grand)
    await f.save(f.root, "b")
    await f.publish(f.root)
    const holder = await f.create("holder")
    await f.publish(holder)
    await f.t.run(async (ctx) => {
      const s = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", holder).eq("locale", "en")
        )
        .unique())!
      await ctx.db.patch("pageLocalePublicationStates", s._id, {
        currentPath: "/b/x0",
      })
    })
    await run(f, f.root)
    expect((await f.state(blocked))!.currentPath).toBe("/a/x0")
    expect((await f.state(grand))!.currentPath).toBe("/a/x0/grand")
    expect((await f.state(f.children[1]!))!.currentPath).toBe("/b/x1")
    await endMoveJob(f, f.root)
    expect(await failure(f, f.root)).toMatchObject({
      count: 2,
      code: "PAGE_ADDRESS_TAKEN",
      path: "/b/x0",
      pageId: holder,
      title: "holder",
    })
    const beforeJob = (await f.state(f.root))!.childMove
    await f.save(f.root, "b")
    await f.publish(f.root)
    expect((await f.state(f.root))!.childMove).toEqual(beforeJob)
    await endMoveJob(f, f.root)
    expect(await failure(f, f.root)).toMatchObject({ count: 2 })
    // A changed URL must still run admission. The holder's actual destination
    // is moved only in the fixture, so the server sees a taken new address.
    await f.t.run(async (ctx) => {
      const s = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", holder).eq("locale", "en")
        )
        .unique())!
      await ctx.db.patch("pageLocalePublicationStates", s._id, {
        currentPath: "/c/x0",
      })
    })
    await f.save(f.root, "c")
    const before = await f.stored()
    await expect(f.publish(f.root)).rejects.toThrow(
      "PUBLISHED_CHILD_ROUTE_TAKEN"
    )
    expect(await f.stored()).toEqual(before)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: holder,
      expectedLifecycleGeneration: 1,
    })
    await retry(f, f.root)
    await converge(f)
    expect(await failure(f, f.root)).toBeNull()
  })
  test.each(
    (["current-parent-aligned", "final-path-aligned"] as const).flatMap((alignment) =>
      (["taken", "size"] as const).flatMap((cause) =>
        [0, 1, 2, 3].map((alignedIntermediates) => ({ alignment, cause, alignedIntermediates, missingHints: false }))
      )
    ).concat([{ alignment: "final-path-aligned", cause: "taken", alignedIntermediates: 3, missingHints: true }])
  )("ancestry block reproduction: $alignment / $cause / $alignedIntermediates intermediates / missing hints $missingHints", async ({ alignment, cause, alignedIntermediates, missingHints }) => {
    const f = await tree(0)
    const blocked = await f.create(alignedIntermediates ? "x" : "x-old", f.root)
    await f.publish(blocked)
    const intermediates: Id<"pages">[] = []
    let parent = blocked
    for (let i = 1; i <= alignedIntermediates; i++) {
      const id = await f.create(i === alignedIntermediates ? `i${i}-old` : `i${i}`, parent)
      await f.publish(id)
      intermediates.push(id)
      parent = id
    }
    const leaf = await f.create("leaf", parent)
    await f.publish(leaf)
    // Make the leaf directly stale through real publication, independently of
    // the later root rename. Every intermediate still matches its live parent.
    await f.save(parent, alignedIntermediates ? `i${alignedIntermediates}` : "x")
    await f.publish(parent)
    const nextSlug = "b-longer-parent"
    if (alignment === "final-path-aligned") {
      // A/B/A/B interrupted publication: selected immutable intermediates have
      // final B paths, while X returns to A and the leaf retains its old URL.
      // No draft-parent shortcut or snapshot/locale-state rewriting is used.
      await f.save(f.root, nextSlug)
      await f.publish(f.root)
      await f.publish(blocked)
      for (const id of intermediates) await f.publish(id)
      await f.save(f.root, "a")
      await f.publish(f.root)
      await f.publish(blocked)
    }
    let blockedPayloadBytes: number | undefined
    if (cause === "size") {
      // Reuse the existing candidate-ceiling fixture: real frozen publication
      // exactly at 512 KiB, rejected only when the root route grows.
      const state = (await f.state(blocked))!
      const frozen = (await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(
        ctx, state.currentSnapshotId!, blocked, "en"
      )))!
      const empty = {
        ...frozen.payload,
        localized: { ...frozen.payload.localized, content: {
          ...frozen.payload.localized.content, metaDescription: "",
        } },
      }
      const padding = 524288 - serializeLocalePublicationCandidate(empty).payloadBytes
      const { blocks, ...localized } = frozen.payload.localized.content
      await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
        pageId: blocked, locale: "en", slug: "x",
        expectedDraftGeneration: state.draftGeneration, expectedLifecycleGeneration: 1,
        draft: { pageType: "page", localized: { ...localized, title: String(localized.title), metaDescription: "x".repeat(padding) }, blocks: blocks as never },
      })
      await f.publish(blocked)
      const selected = (await f.state(blocked))!
      const huge = (await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(
        ctx, selected.currentSnapshotId!, blocked, "en"
      )))!
      blockedPayloadBytes = serializeLocalePublicationCandidate(huge.payload).payloadBytes
      expect(blockedPayloadBytes).toBe(524288)
    }
    const unrelated = await f.create("z-other", f.root)
    await f.publish(unrelated)
    await f.save(f.root, nextSlug)
    await f.publish(f.root)
    let holder: Id<"pages"> | undefined
    if (cause === "taken") {
      // Same realistic collision injection as the existing taken-branch test;
      // all ancestry and selected snapshots above come from actual Publish.
      holder = await f.create("holder")
      await f.publish(holder)
      const state = (await f.state(holder))!
      await f.t.run((ctx) => ctx.db.patch("pageLocalePublicationStates", state._id, {
        currentPath: `/${nextSlug}/x`,
      }))
    }
    const ids = [f.root, blocked, ...intermediates, leaf]
    const capture = async () => {
      const chain = []
      for (const id of ids) {
        const state = (await f.state(id))!
        const frozen = (await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(
          ctx, state.currentSnapshotId!, id, "en"
        )))!
        const projection = await f.t.run((ctx) => readCurrentSnapshotProjection(ctx, id, "en"))
        const resolved = await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
          path: state.currentPath!, locale: "en", languageVersion: 0,
        })
        chain.push({
          pageId: id, path: state.currentPath, currentSnapshotId: state.currentSnapshotId,
          publicGeneration: state.publicGeneration, releaseGeneration: state.releaseGeneration,
          draftGeneration: state.draftGeneration, currentParentId: state.currentParentId,
          currentParentPath: state.currentParentPath,
          frozenRoute: frozen.payload.route, servedPath: projection?.path ?? null, resolved,
        })
      }
      return chain
    }
    if (missingHints) {
      const omitted = (await f.state(intermediates[1]!))!
      await f.t.run((ctx) => ctx.db.patch("pageLocalePublicationStates", omitted._id, {
        currentParentId: undefined, currentParentPath: undefined,
      }))
    }
    const before = await capture()
    for (let i = 1; i < before.length; i++) {
      const route = before[i]!.frozenRoute
      expect(route.kind).toBe("routable")
      if (route.kind === "routable") {
        expect(route.ancestry.at(-1)!.pageId).toBe(ids[i - 1])
        expect(route.canonicalPath).toBe(before[i]!.path)
      }
    }
    if (alignment === "current-parent-aligned") {
      for (let i = 2; i < before.length - 1; i++) {
        expect(before[i]!.currentParentPath).toBe(before[i - 1]!.path)
        expect(before[i]!.path).toBe(`${before[i - 1]!.path}/i${i - 1}`)
      }
    } else {
      for (let i = 0; i < intermediates.length; i++) {
        expect(before[i + 2]!.path).toBe(`/${nextSlug}/x/${intermediates.slice(0, i + 1).map((_, j) => `i${j + 1}`).join("/")}`)
      }
    }
    const unchangedRows = await f.stored()
    const historyBefore = await f.t.run((ctx) => ctx.db.query("pageHistoricalLocaleRoutes").collect())
    const planned = await f.t.run(async (ctx) => (await publication.listPublishedDescendantMoves(ctx, f.root, "en"))
      .map((move) => ({ pageId: move.page._id, parentId: move.parent.pageId, oldPath: move.oldPath, newPath: move.newPath, stale: move.stale, depth: move.depth })))
    expect(planned.find((move) => move.pageId === blocked)?.stale).toBe(true)
    expect(planned.find((move) => move.pageId === leaf)?.stale).toBe(true)
    const beforeLeaf = before.at(-1)!
    const targetLeafPath = planned.find((move) => move.pageId === leaf)!.newPath
    const resolveLeaf = async () => ({
      old: await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        path: beforeLeaf.path!, locale: "en", languageVersion: 0,
      }),
      target: await f.t.query(api.cms.pages.resolveLocalizedPathQuery, {
        path: targetLeafPath, locale: "en", languageVersion: 0,
      }),
    })
    const resolverBefore = await resolveLeaf()
    await run(f, f.root)
    await endMoveJob(f, f.root)
    const after = await capture()
    const resolverAfter = await resolveLeaf()
    const failureResult = await failure(f, f.root)
    const unrelatedState = (await f.state(unrelated))!
    const afterLeaf = after.at(-1)!
    const expectedFailureCount = alignment === "current-parent-aligned" ? alignedIntermediates + 2 : 2
    console.info("ANCESTRY_BLOCK_WITNESS " + JSON.stringify({
      alignment, cause, alignedIntermediates, blockedPayloadBytes,
      before, after, planned, failure: failureResult, expectedFailureCount,
      targetLeafPath, resolverBefore, resolverAfter,
      leafMoved: beforeLeaf.currentSnapshotId !== afterLeaf.currentSnapshotId,
      unrelated: { path: unrelatedState.currentPath, currentSnapshotId: unrelatedState.currentSnapshotId, publicGeneration: unrelatedState.publicGeneration },
    }))
    // These are the required invariant, never an inverse expectation to make
    // the defective behavior green. Soft assertions retain every mismatch.
    expect.soft(afterLeaf.path).toBe(beforeLeaf.path)
    expect.soft(afterLeaf.currentSnapshotId).toBe(beforeLeaf.currentSnapshotId)
    expect.soft(afterLeaf.publicGeneration).toBe(beforeLeaf.publicGeneration)
    expect.soft(afterLeaf.releaseGeneration).toBe(beforeLeaf.releaseGeneration)
    expect.soft(afterLeaf.draftGeneration).toBe(beforeLeaf.draftGeneration)
    expect.soft(afterLeaf.servedPath).toBe(beforeLeaf.servedPath)
    expect.soft(afterLeaf.resolved).toBe(beforeLeaf.resolved)
    expect.soft(resolverAfter).toEqual(resolverBefore)
    expect.soft(after[1]).toEqual(before[1])
    expect.soft(failureResult).toMatchObject({ count: expectedFailureCount,
      code: cause === "taken" ? "PAGE_ADDRESS_TAKEN" : "PAGE_ADDRESS_MOVE_ERROR" })
    expect.soft(unrelatedState.currentPath).toBe(`/${nextSlug}/z-other`)
    expect.soft(after.slice(2, -1)).toEqual(before.slice(2, -1))
    const rowsAfter = await f.stored()
    const blockedIds = new Set([blocked, ...intermediates, leaf])
    expect.soft(rowsAfter.drafts.filter((row) => blockedIds.has(row.pageId))).toEqual(unchangedRows.drafts.filter((row) => blockedIds.has(row.pageId)))
    expect.soft(rowsAfter.shared.filter((row) => blockedIds.has(row.pageId))).toEqual(unchangedRows.shared.filter((row) => blockedIds.has(row.pageId)))
    expect.soft(rowsAfter.snapshots.filter((row) => blockedIds.has(row.pageId))).toEqual(unchangedRows.snapshots.filter((row) => blockedIds.has(row.pageId)))
    expect.soft(rowsAfter.candidates.filter((row) => blockedIds.has(row.pageId))).toEqual(unchangedRows.candidates.filter((row) => blockedIds.has(row.pageId)))
    expect.soft((await f.t.run((ctx) => ctx.db.query("pageHistoricalLocaleRoutes").collect())).filter((row) => blockedIds.has(row.pageId)))
      .toEqual(historyBefore.filter((row) => blockedIds.has(row.pageId)))
    // Free only the cause. Retry must leave every already aligned selection
    // and the completed unrelated branch alone while finishing stale work.
    if (holder) await f.owner.mutation(api.cms.publication.softDeletePage, { pageId: holder, expectedLifecycleGeneration: 1 })
    else {
      const selected = (await f.state(blocked))!
      await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
        pageId: blocked, locale: "en", slug: "x", expectedDraftGeneration: selected.draftGeneration,
        expectedLifecycleGeneration: 1, draft: { pageType: "page", localized: { title: "Smaller" }, blocks: [] },
      })
      await f.publish(blocked)
    }
    await retry(f, f.root)
    await converge(f)
    expect(await failure(f, f.root)).toBeNull()
    expect((await f.state(leaf))!.currentPath).toBe(targetLeafPath)
    expect((await f.state(unrelated))!.currentSnapshotId).toBe(unrelatedState.currentSnapshotId)
    if (alignment === "final-path-aligned") {
      for (let i = 0; i < intermediates.length; i++) expect((await f.state(intermediates[i]!))!.currentSnapshotId).toBe(before[i + 2]!.currentSnapshotId)
    }
  })
  test.each(["archive", "withdraw", "trash"] as const)("frozen link availability: %s target does not block child or later sibling", async (kind) => {
    const f = await tree(0), target = await f.create("target"), child = await f.create("a-child", f.root)
    await f.publish(target)
    const state = (await f.state(child))!
    await f.owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: child, locale: "en", slug: "a-child", expectedDraftGeneration: state.draftGeneration,
      expectedLifecycleGeneration: 1,
      draft: { pageType: "page", localized: { title: "Frozen links" }, blocks: [fixtureAsBlock({
        id: "linked-body", type: "fixture-prose", enabled: true,
        primary: { // Owner 2026-12-06: publication fixtures fill every required content field.
 heading: asFixtureProse(createSampleBlock(fixtureProseType)).primary.heading, body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{
          type: "text", text: "Published target", marks: [{ type: "link", attrs: {
            href: "/target", pageId: target, target: null, rel: null,
          } }],
        }] }] }) },
      })] },
    })
    await f.publish(child)
    const sibling = await f.create("z-sibling", f.root)
    await f.publish(sibling)
    if (kind === "archive") await f.owner.mutation(api.cms.publication.archivePage, { pageId: target, expectedLifecycleGeneration: 1 })
    else if (kind === "trash") await f.owner.mutation(api.cms.publication.softDeletePage, { pageId: target, expectedLifecycleGeneration: 1 })
    else {
      const selected = (await f.state(target))!
      await f.owner.mutation(api.cms.publication.withdrawLocale, {
        pageId: target, locale: "en", expectedSnapshotId: selected.currentSnapshotId!,
        expectedPublicGeneration: selected.publicGeneration, expectedLifecycleGeneration: 1,
      })
    }
    // The ordinary Publish default is the exact pre-repair refusal, including
    // Trash's distinct error. It must never inherit the move-only exception.
    await expect(f.publish(child)).rejects.toThrow("PAGE_PUBLISH_BLOCKED")
    const beforeState = (await f.state(child))!
    const beforePayload = (await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(ctx, beforeState.currentSnapshotId!, child, "en")))!.payload
    const before = await f.stored()
    await f.save(f.root, "b")
    await f.publish(f.root)
    let error: unknown
    try { await run(f, f.root) } catch (caught) { error = caught }
    console.info("FROZEN_LINK_WITNESS " + JSON.stringify({ kind, error: error instanceof Error ? error.message : error ?? null,
      before: { path: beforeState.currentPath, currentSnapshotId: beforeState.currentSnapshotId }, after: await f.state(child), sibling: await f.state(sibling) }))
    expect(error).toBeUndefined()
    const afterState = (await f.state(child))!
    const afterPayload = (await f.t.run((ctx) => snapshotReads.readFrozenSnapshotProjection(ctx, afterState.currentSnapshotId!, child, "en")))!.payload
    expect(afterState.currentPath).toBe("/b/a-child")
    expect((await f.state(sibling))!.currentPath).toBe("/b/z-sibling")
    expect(afterPayload.shared).toEqual(beforePayload.shared)
    expect(afterPayload.localized).toEqual(beforePayload.localized)
    const retainedPayload = { ...afterPayload, route: beforePayload.route }
    expect(retainedPayload).toEqual(beforePayload)
    expect(new TextEncoder().encode(JSON.stringify(retainedPayload)))
      .toEqual(new TextEncoder().encode(JSON.stringify(beforePayload)))
    expect(new TextEncoder().encode(JSON.stringify({ shared: afterPayload.shared, localized: afterPayload.localized })))
      .toEqual(new TextEncoder().encode(JSON.stringify({ shared: beforePayload.shared, localized: beforePayload.localized })))
    const after = await f.stored()
    expect(after.drafts.filter((row) => row.pageId === child)).toEqual(before.drafts.filter((row) => row.pageId === child))
    expect(after.shared.filter((row) => row.pageId === child)).toEqual(before.shared.filter((row) => row.pageId === child))
    expect(afterState.draftGeneration).toBe(beforeState.draftGeneration)
    expect(afterState.publicGeneration).toBe(beforeState.publicGeneration + 1)
    const snapshot = (await f.t.run((ctx) => ctx.db.get("pagePublishedSnapshots", afterState.currentSnapshotId!)))!
    const refs = await f.t.run((ctx) => ctx.db.query("pagePublicationDocumentReferences").collect())
    for (const [sourceKind, sourceId] of [["candidate", snapshot.candidateId], ["current_public", snapshot._id]] as const) {
      const selectedRefs = refs.filter((row) => row.sourceKind === sourceKind && row.sourceId === sourceId)
      expect(selectedRefs).toHaveLength(2)
      expect(selectedRefs).toEqual(expect.arrayContaining([
        expect.objectContaining({ pageId: child, locale: "en", targetLocale: "en", targetId: target, referenceKind: "block-body", referenceOrigin: "link",
          ...(sourceKind === "candidate" ? { candidateDigest: snapshot.candidateDigest } : { publicGeneration: afterState.publicGeneration }) }),
        expect.objectContaining({ targetId: f.root, referenceKind: "ancestry", referenceOrigin: "ancestry", sourcePath: "route.ancestry" }),
      ]))
    }
    console.info("FROZEN_LINK_DATA_WITNESS " + JSON.stringify({ kind, beforePayload, afterPayload,
      beforeState, afterState,
      beforeDrafts: before.drafts.filter((row) => row.pageId === child), afterDrafts: after.drafts.filter((row) => row.pageId === child),
      beforeShared: before.shared.filter((row) => row.pageId === child), afterShared: after.shared.filter((row) => row.pageId === child),
      references: refs.filter((row) => row.sourceId === snapshot.candidateId || row.sourceId === snapshot._id),
    }))
  })
  test("frozen link exception keeps broken published ancestry strict after planning", async () => {
    const f = await fixture(), outer = await f.create("outer")
    await f.publish(outer)
    const root = await f.create("a", outer)
    await f.publish(root)
    const child = await f.create("child", root)
    await f.publish(child)
    await f.save(root, "b")
    await f.publish(root)
    await f.owner.mutation(api.cms.publication.archivePage, { pageId: outer, expectedLifecycleGeneration: 1 })
    // The planner anchors at root and still includes the child. The actual
    // frozen ancestry projection is unavailable through outer, so capture
    // must reject rather than silently excluding this case in planning.
    expect(await f.t.run((ctx) => publication.listPublishedDescendantMoves(ctx, root, "en"))).toHaveLength(1)
    const before = await f.stored()
    await expect(run(f, root)).rejects.toThrow("PAGE_ANCESTRY_UNAVAILABLE")
    expect(await f.stored()).toEqual(before)
  })
  test("running notice: carried failure stays hidden through 30-child continuations", async () => {
    const f = await tree(30)
    await f.save(f.root, "b")
    await f.publish(f.root)
    const holder = await f.create("holder")
    await f.publish(holder)
    const holderState = (await f.state(holder))!
    await f.t.run((ctx) => ctx.db.patch("pageLocalePublicationStates", holderState._id, { currentPath: "/b/x0" }))
    const receipts = []
    for (let batch = 0; batch < 15; batch++) {
      await run(f, f.root)
      const root = (await f.state(f.root))!
      const remaining = await f.t.run((ctx) => publication.listPublishedDescendantMoves(ctx, f.root, "en"))
      const job = (await f.t.run((ctx) => ctx.db.system.get("_scheduled_functions", root.childMove!.jobId)))!
      const notice = await failure(f, f.root)
      receipts.push({ batch, remaining: remaining.length, state: job.state.kind, storedFailure: root.childMove!.failure, notice })
      expect.soft(notice).toBeNull()
      if (remaining.length === 1) break
    }
    const root = (await f.state(f.root))!
    await f.t.run((ctx) => ctx.db.patch("_scheduled_functions" as never, root.childMove!.jobId as never, { state: { kind: "inProgress", startedAt: Date.now() } } as never))
    expect.soft(await failure(f, f.root)).toBeNull()
    await f.t.run((ctx) => ctx.db.patch("_scheduled_functions" as never, root.childMove!.jobId as never, { state: { kind: "success" } } as never))
    const ended = await failure(f, f.root)
    console.info("RUNNING_NOTICE_WITNESS " + JSON.stringify({ receipts, ended }))
    expect(ended).toMatchObject({ count: 1, code: "PAGE_ADDRESS_TAKEN", path: "/b/x0", pageId: holder })
    expect((await f.state(f.children[0]!))!.currentPath).toBe("/a/x0")
    for (const child of f.children.slice(1)) expect((await f.state(child))!.currentPath).toMatch(/^\/b\//)
  })
  test.each(["canceled", "missing", "failed", "success"])(
    "%s scheduler job is visible and retryable",
    async (kind) => {
      const f = await tree(1)
      await f.save(f.root, "b")
      await f.publish(f.root)
      const job = (await f.state(f.root))!.childMove!.jobId
      await f.t.run(async (ctx) => {
        if (kind === "canceled") await ctx.scheduler.cancel(job)
        else if (kind === "missing")
          await ctx.db.delete("_scheduled_functions" as never, job as never)
        else
          await ctx.db.patch(
            "_scheduled_functions" as never,
            job as never,
            { state: kind === "success" ? { kind: "success" }
              : { kind: "failed", error: "fixture failure" } } as never
          )
      })
      expect(await failure(f, f.root)).toMatchObject({
        count: 1,
        code: "PAGE_ADDRESS_MOVE_ERROR",
      })
      await retry(f, f.root)
      await converge(f)
      expect(await failure(f, f.root)).toBeNull()
    }
  )
  test("actual translation-hidden FR moves but stays unavailable to public readers", async () => {
    const f = await tree(1)
    await f.t.run(async (ctx) => {
      const s = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", s._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })
    // Root FR is already at its newest selected address; force a stale child
    // through the real FR Publish before applying the visibility mask.
    await f.t.run(async (ctx) => {
      const s = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", s._id, {
        untranslatedContentTypes: [],
      })
    })
    await f.save(f.root, "b", "fr")
    await f.publish(f.root, "fr")
    await f.t.run(async (ctx) => {
      const s = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", s._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })
    expect((await f.preview(f.root, "fr")).total).toBe(0)
    expect(
      (
        await f.t.run((ctx) =>
          publication.listPublishedDescendantMoves(ctx, f.root, "fr")
        )
      ).length
    ).toBe(1)
    await run(f, f.root, "fr")
    expect((await f.state(f.children[0]!, "fr"))!.currentPath).toBe("/b/x0")
    expect(
      await f.t.run((ctx) =>
        readCurrentSnapshotProjection(ctx, f.children[0]!, "fr")
      )
    ).toBeNull()
  })
  test("root overlay escapes unavailable old ancestor; descendants remain eligible", async () => {
    const f = await fixture(),
      old = await f.create("old")
    await f.publish(old)
    const root = await f.create("a", old)
    await f.publish(root)
    const child = await f.create("x", root)
    await f.publish(child)
    const target = await f.create("target")
    await f.publish(target)
    await f.owner.mutation(api.cms.publication.archivePage, {
      pageId: old,
      expectedLifecycleGeneration: 1,
    })
    await f.save(root, "a", "en", target)
    expect((await f.preview(root)).total).toBe(1)
    await f.publish(root)
    await run(f, root)
    expect((await f.state(child))!.currentPath).toBe("/target/a/x")
  })
  test("withdraw departure history survives rename and republish; same-language history308", async () => {
    const f = await tree(0),
      id = await f.create("old")
    await f.publish(id)
    const s = (await f.state(id))!
    await f.owner.mutation(api.cms.publication.withdrawLocale, {
      pageId: id,
      locale: "en",
      expectedSnapshotId: s.currentSnapshotId!,
      expectedPublicGeneration: s.publicGeneration,
      expectedLifecycleGeneration: 1,
    })
    expect((await f.state(id))!.currentPath).toBeUndefined()
    await f.save(id, "new")
    await f.publish(id)
    const history = await f.t.run((ctx) =>
      ctx.db.query("pageHistoricalLocaleRoutes").collect()
    )
    expect(
      history.filter((r) => r.pageId === id && r.fromPath === "/old")
    ).toHaveLength(1)
    const route = await f.owner.query(
      api.cms.pages.resolveHistoricalPublishedPath,
      { path: "/old", locale: "en", languageVersion: 0 }
    )
    expect(route).toMatchObject({
      disposition: "historical_redirect",
      statusCode: 308,
      destinationPath: "/new",
    })
  })
  test("a newer child Publish is never replaced by a queued move", async () => {
    const f = await tree(2),
      child = f.children[0]!
    await f.save(f.root, "b")
    await f.publish(f.root)
    await f.save(child, "new-child")
    await f.publish(child)
    const current = (await f.state(child))!
    await converge(f)
    expect(await f.state(child)).toEqual(current)
  })
  test("single-page reservation exhaustion stores failure without writes or endless continuation", async () => {
    const f = await tree(1)
    await f.save(f.root, "b")
    await f.publish(f.root)
    const before = await f.stored(),
      metrics = publication.childMoveBudgetSeam.metrics
    vi.spyOn(publication.childMoveBudgetSeam, "metrics").mockImplementation(
      async (ctx) => {
        const m = await metrics(ctx)
        return {
          ...m,
          bytesRead: { ...m.bytesRead, used: 8_300_000, remaining: 8_477_216 },
        }
      }
    )
    const jobsBefore = await f.t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect()
    )
    await run(f, f.root)
    expect((await f.stored()).snapshots).toEqual(before.snapshots)
    await endMoveJob(f, f.root)
    expect(await failure(f, f.root)).toMatchObject({
      count: 1,
      code: "PAGE_ADDRESS_MOVE_ERROR",
    })
    expect(
      (
        await f.t.run((ctx) =>
          ctx.db.system.query("_scheduled_functions").collect()
        )
      ).length
    ).toBe(jobsBefore.length)
  })
  test("twenty-one address-only successors do not flood editorial History or duplicate departed URLs", async () => {
    const f = await tree(1),
      child = f.children[0]!
    for (let i = 0; i < 21; i++) {
      await f.save(f.root, i % 2 ? "a" : "b")
      await f.publish(f.root)
      await run(f, f.root)
    }
    expect(
      await f.owner.query(api.cms.publication.listSnapshotHistory, {
        pageId: child,
        locale: "en",
      })
    ).toHaveLength(1)
    const rows = await f.t.run((ctx) =>
      ctx.db.query("pageHistoricalLocaleRoutes").collect()
    )
    expect(rows.filter((r) => r.pageId === child)).toHaveLength(2)
  })
  test.each(["archive", "trash", "withdraw", "remove-locale"])(
    "%s between Publish and batch excludes selected children",
    async (kind) => {
      const f = await tree(1),
        child = f.children[0]!,
        before = (await f.state(child))!
      await f.save(f.root, "b")
      await f.publish(f.root)
      if (kind === "archive")
        await f.owner.mutation(api.cms.publication.archivePage, {
          pageId: child,
          expectedLifecycleGeneration: 1,
        })
      else if (kind === "trash")
        await f.owner.mutation(api.cms.publication.softDeletePage, {
          pageId: child,
          expectedLifecycleGeneration: 1,
        })
      else if (kind === "withdraw")
        await f.owner.mutation(api.cms.publication.withdrawLocale, {
          pageId: child,
          locale: "en",
          expectedSnapshotId: before.currentSnapshotId!,
          expectedPublicGeneration: before.publicGeneration,
          expectedLifecycleGeneration: 1,
        })
      else
        await f.t.run(async (ctx) => {
          const site = (await ctx.db.query("siteSettings").unique())!
          await ctx.db.patch("siteSettings", site._id, {
            enabledLocales: ["fr"],
          })
        })
      const frozen = await f.stored()
      await run(f, f.root)
      expect((await f.stored()).snapshots).toEqual(frozen.snapshots)
      expect(await failure(f, f.root)).toBeNull()
    }
  )
  test("prewarmed descendant projections invalidate transitively before capturing the next child ancestry", async () => {
    const f = await tree(1),
      child = f.children[0]!,
      grand = await f.create("grand", child)
    await f.publish(grand)
    await f.save(f.root, "b")
    await f.publish(f.root)
    const original = snapshotReads.createPublicSnapshotProjectionReader
    vi.spyOn(
      snapshotReads,
      "createPublicSnapshotProjectionReader"
    ).mockImplementation(async (ctx, options) => {
      const reader = await original(ctx, options)
      if (reader) {
        await reader(child, "en")
        await reader(grand, "en")
      }
      return reader
    })
    await run(f, f.root)
    const childState = (await f.state(child))!,
      grandState = (await f.state(grand))!
    expect(grandState.currentParentPath).toBe("/b/x0")
    const frozen = await f.t.run((ctx) =>
      snapshotReads.readFrozenSnapshotProjection(
        ctx,
        grandState.currentSnapshotId!,
        grand,
        "en"
      )
    )
    expect(frozen!.payload.route).toMatchObject({
      kind: "routable",
      ancestry: expect.arrayContaining([
        expect.objectContaining({
          pageId: child,
          snapshotId: childState.currentSnapshotId,
          canonicalPath: "/b/x0",
        }),
      ]),
    })
  })
  test("Duplicate stays unpublished and failure/retry APIs require the owner", async () => {
    const f = await tree(1),
      duplicate = await f.owner.mutation(api.cms.publication.duplicatePage, {
        pageId: f.children[0]!,
        locale: "en",
        expectedLifecycleGeneration: 1,
      })
    await f.save(f.root, "b")
    await f.publish(f.root)
    await converge(f)
    expect((await f.state(duplicate.pageId))!.hasCurrentSnapshot).toBe(false)
    await expect(
      f.t.query(api.cms.publication.getChildMoveFailure, {
        pageId: f.root,
        locale: "en",
      })
    ).rejects.toThrow()
    await expect(
      f.t.mutation(api.cms.publication.retryPublishedDescendantMove, {
        pageId: f.root,
        locale: "en",
      })
    ).rejects.toThrow()
  })
  test("reader remains callable and invalidates transitively after same-transaction writes", async () => {
    const f = await tree(1),
      child = f.children[0]!
    await f.t.run(async (ctx) => {
      const reader = await createPublicSnapshotProjectionReader(ctx)
      expect(reader).toBeTypeOf("function")
      expect((await reader!(child, "en"))!.path).toBe("/a/x0")
      await reader!.invalidate(f.root, "en")
      expect((await reader!(child, "en"))!.path).toBe("/a/x0")
    })
  })
})
