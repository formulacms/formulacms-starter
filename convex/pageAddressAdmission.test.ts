/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import type { Id } from "./_generated/dataModel"
import { listPublishedDescendantMoves } from "./cms/publication"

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
afterEach(() => vi.useRealTimers())
describe("published descendant admission", () => {
  test.each(["notice", "preview"] as const)("optional %s returns empty for an unsaved enabled translation without creating rows", async (reader) => {
    const f = await fixture()
    const pageId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", slug: "english-only", title: "English only", status: "draft",
      content: { en: { title: "English only", blocks: [] } },
    })
    expect(await f.state(pageId, "fr")).toBeNull()
    const before = await f.stored()
    if (reader === "notice")
      expect(await f.owner.query(api.cms.publication.getChildMoveFailure, { pageId, locale: "fr" })).toBeNull()
    else expect(await f.preview(pageId, "fr")).toEqual({ pages: [], total: 0 })
    expect(await f.state(pageId, "fr")).toBeNull()
    expect(await f.stored()).toEqual(before)
  })

  test.each(["notice", "preview", "address"] as const)("optional %s still rejects duplicate selected-locale states", async (reader) => {
    const f = await fixture(), pageId = await f.create("duplicate-state")
    await f.publish(pageId)
    await f.t.run(async (ctx) => {
      const state = (await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())!
      const { _id, _creationTime, ...copy } = state
      void _id; void _creationTime
      await ctx.db.insert("pageLocalePublicationStates", copy)
    })
    const before = await f.stored()
    if (reader === "notice")
      await expect(f.owner.query(api.cms.publication.getChildMoveFailure, { pageId, locale: "en" })).rejects.toThrow("PAGE_LOCALE_PUBLICATION_STATE_INVALID")
    else if (reader === "preview") await expect(f.preview(pageId)).rejects.toThrow("PAGE_LOCALE_PUBLICATION_STATE_INVALID")
    else await expect(f.owner.query(api.cms.publication.addressAvailability, { pageId, locale: "en" })).rejects.toThrow("PAGE_ADDRESS_STATE_INVALID")
    expect(await f.stored()).toEqual(before)
  })

  test.each(["preview", "address"] as const)("%s rejects duplicate locale drafts instead of treating them as absent", async (reader) => {
    const f = await fixture(), pageId = await f.create("duplicate-draft")
    await f.t.run(async (ctx) => {
      const draft = (await ctx.db.query("pageLocaleDrafts")
        .withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())!
      const { _id, _creationTime, ...copy } = draft
      void _id; void _creationTime
      await ctx.db.insert("pageLocaleDrafts", copy)
    })
    const before = await f.stored()
    if (reader === "preview") await expect(f.preview(pageId)).rejects.toThrow("PAGE_LOCALE_DRAFT_INVALID")
    else await expect(f.owner.query(api.cms.publication.addressAvailability, { pageId, locale: "en" })).rejects.toThrow("PAGE_ADDRESS_STATE_INVALID")
    expect(await f.stored()).toEqual(before)
  })

  test("preview uses frozen titles/identifiers/hierarchy, includes grandchildren, and Publish preserves child drafts", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    const child = await f.create("x", root)
    await f.publish(child)
    const grandchild = await f.create("y", child)
    await f.publish(grandchild)
    const other = await f.create("other")
    await f.publish(other)
    await f.save(child, "unpublished", "en", other)
    await f.create("draft-only", root)
    await f.save(root, "b")
    expect(await f.preview(root)).toEqual({
      pages: [
        { pageId: child, title: "x", oldPath: "/a/x", newPath: "/b/x" },
        {
          pageId: grandchild,
          title: "y",
          oldPath: "/a/x/y",
          newPath: "/b/x/y",
        },
      ],
      total: 2,
    })
    const before = await f.stored()
    await f.publish(root)
    const after = await f.stored()
    expect(after.states.filter((r) => r.pageId !== root)).toEqual(
      before.states.filter((r) => r.pageId !== root)
    )
    expect(after.drafts.filter((r) => r.pageId !== root)).toEqual(
      before.drafts.filter((r) => r.pageId !== root)
    )
    expect(after.candidates.filter((r) => r.pageId !== root)).toEqual(
      before.candidates.filter((r) => r.pageId !== root)
    )
    expect(after.snapshots.filter((r) => r.pageId !== root)).toEqual(
      before.snapshots.filter((r) => r.pageId !== root)
    )
    expect(after.shared).toEqual(before.shared)
  })

  test("each locale is independent; hidden retained; stale/wrong-kind references cannot add members", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    await f.publish(root, "fr")
    const en = await f.create("en-child", root)
    await f.publish(en)
    const fr = await f.create("fr-child", root)
    await f.publish(fr, "fr")
    const hidden = await f.create("hidden", root)
    const hiddenClocks = (await f.owner.query(api.cms.pages.getForEdit, {
      id: hidden,
    }))!.publication!
    await f.owner.mutation(api.cms.publication.saveSharedDraft, {
      pageId: hidden,
      expectedLifecycleGeneration: hiddenClocks.lifecycleGeneration,
      expectedSharedDraftGeneration: hiddenClocks.sharedDraftGeneration,
      displayMode: "card",
    })
    await f.publish(hidden)
    await f.t.run(async (ctx) => {
      const ref = await ctx.db
        .query("pagePublicationDocumentReferences")
        .withIndex("by_pageId_and_sourceKind", (q) =>
          q.eq("pageId", en).eq("sourceKind", "current_public")
        )
        .first()
      const { _id, _creationTime, ...row } = ref!
      void _id
      void _creationTime
      await ctx.db.insert("pagePublicationDocumentReferences", {
        ...row,
        pageId: fr,
      })
      await ctx.db.insert("pagePublicationDocumentReferences", {
        ...row,
        referenceKind: "block-body",
        referenceOrigin: "link",
      })
    })
    await f.save(root, "b")
    await f.save(root, "c", "fr")
    expect((await f.preview(root)).pages.map((r) => r.pageId)).toEqual([
      en,
      hidden,
    ])
    expect((await f.preview(root, "fr")).pages).toEqual([
      {
        pageId: fr,
        title: "FR fr-child",
        oldPath: "/a/fr-child",
        newPath: "/c/fr-child",
      },
    ])
    const beforeFr = await f.state(root, "fr")
    await f.publish(root)
    expect(await f.state(root, "fr")).toEqual(beforeFr)
  })

  test("aligned intermediates do not hide stale grandchildren; A to B to A uses each frozen parent", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    const child = await f.create("x", root)
    await f.publish(child)
    const grandchild = await f.create("y", child)
    await f.publish(grandchild)
    await f.save(root, "b")
    await f.publish(root)
    await f.publish(child) // selected /b/x; grandchild remains /a/x/y
    expect(
      (
        await f.t.run((ctx) => listPublishedDescendantMoves(ctx, root, "en"))
      ).map((m) => ({
        pageId: m.page._id,
        title: m.state.currentTitle,
        oldPath: m.oldPath,
        newPath: m.newPath,
      }))
    ).toEqual([
      { pageId: grandchild, title: "y", oldPath: "/a/x/y", newPath: "/b/x/y" },
    ])
    await f.save(root, "a")
    expect((await f.preview(root)).pages).toEqual([
      { pageId: child, title: "x", oldPath: "/b/x", newPath: "/a/x" },
    ])
  })

  test.each([
    "archived",
    "trashed",
    "withdrawn",
    "pending",
    "held",
    "removed-language",
  ] as const)("excludes %s and its subtree", async (kind) => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    const child = await f.create("x", root)
    await f.publish(child)
    const grandchild = await f.create("y", child)
    await f.publish(grandchild)
    await f.save(root, "b")
    await f.t.run(async (ctx) => {
      const s = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", child).eq("locale", "en")
        )
        .unique())!
      if (kind === "archived" || kind === "trashed") {
        const p = (await ctx.db
          .query("pagePublicationPageStates")
          .withIndex("by_pageId", (q) => q.eq("pageId", child))
          .unique())!
        await ctx.db.patch("pagePublicationPageStates", p._id, {
          lifecycleState: kind,
        })
      } else if (kind === "withdrawn")
        await ctx.db.patch("pageLocalePublicationStates", s._id, {
          hasCurrentSnapshot: false,
          currentSnapshotId: undefined,
          currentPath: undefined,
        })
      else if (kind === "removed-language") {
        const settings = (await ctx.db.query("siteSettings").unique())!
        await ctx.db.patch("siteSettings", settings._id, {
          enabledLocales: ["fr"],
        })
      } else {
        const snap = (await ctx.db.get(
          "pagePublishedSnapshots",
          s.currentSnapshotId!
        ))!
        const release = (await ctx.db.get(
          "pageLocalePublicationReleases",
          snap.releaseId
        ))!
        const { _id, _creationTime, ...row } = release
        void _id
        void _creationTime
        const id = await ctx.db.insert("pageLocalePublicationReleases", {
          ...row,
          status: kind,
        })
        await ctx.db.patch("pageLocalePublicationStates", s._id, {
          currentReleaseId: id,
        })
      }
    })
    if (kind === "removed-language")
      await expect(f.preview(root)).rejects.toThrow()
    else expect((await f.preview(root)).total).toBe(0)
    if (kind === "pending" || kind === "held") {
      // Exercise the actual worker with eligible work alongside the reserved
      // release. The held selection and its entire subtree must stay intact.
      const sibling = await f.create("eligible", root)
      await f.publish(sibling)
      const before = await f.stored()
      const heldState = (await f.state(child))!
      const heldRelease = await f.t.run((ctx) =>
        ctx.db.get("pageLocalePublicationReleases", heldState.currentReleaseId!)
      )
      expect((await f.preview(root)).pages.map((row) => row.pageId)).toEqual([
        sibling,
      ])
      await f.publish(root)
      await f.t.mutation(internal.cms.publication.movePublishedDescendants, {
        rootPageId: root,
        locale: "en",
      })
      expect((await f.state(sibling))!.currentPath).toBe("/b/eligible")
      const after = await f.stored()
      for (const pageId of [child, grandchild]) {
        expect(after.states.filter((row) => row.pageId === pageId)).toEqual(
          before.states.filter((row) => row.pageId === pageId)
        )
        expect(after.snapshots.filter((row) => row.pageId === pageId)).toEqual(
          before.snapshots.filter((row) => row.pageId === pageId)
        )
        expect(after.drafts.filter((row) => row.pageId === pageId)).toEqual(
          before.drafts.filter((row) => row.pageId === pageId)
        )
      }
      expect(
        await f.t.run((ctx) =>
          ctx.db.get(
            "pageLocalePublicationReleases",
            heldState.currentReleaseId!
          )
        )
      ).toEqual(heldRelease)
    }
  })

  test("realistic B281 taken destination rolls back all parent publication data, then repaired Publish succeeds", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    const aligned = await f.create("x", root)
    await f.publish(aligned)
    await f.save(root, "b")
    await f.publish(root) // admission only: child still /a/x
    const moving = await f.create("x", root)
    await f.publish(moving)
    await f.save(root, "a")
    expect((await f.preview(root)).pages).toEqual([
      { pageId: moving, title: "x", oldPath: "/b/x", newPath: "/a/x" },
    ])
    const before = await f.stored()
    await expect(f.publish(root)).rejects.toThrow("PUBLISHED_CHILD_ROUTE_TAKEN")
    expect(await f.stored()).toEqual(before)
    await f.owner.mutation(api.cms.publication.softDeletePage, {
      pageId: aligned,
      expectedLifecycleGeneration: 1,
    })
    await expect(f.publish(root)).resolves.toMatchObject({ pageId: root })
  })

  test("100 eligible descendants admit; 101 refuse with data unchanged; unrelated links do not consume cap", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    for (let i = 0; i < 100; i++) {
      const child = await f.create(`c${i}`, root)
      await f.publish(child)
    }
    // Inbound content links are unrelated to hierarchy, even beyond the old
    // checker's 512-row reference bound.
    await f.t.run(async (ctx) => {
      const ref = (await ctx.db
        .query("pagePublicationDocumentReferences")
        .withIndex("by_targetId_and_sourceKind_and_referenceOrigin", (q) =>
          q
            .eq("targetId", root)
            .eq("sourceKind", "current_public")
            .eq("referenceOrigin", "ancestry")
        )
        .first())!
      const { _id, _creationTime, ...row } = ref
      void _id
      void _creationTime
      for (let i = 0; i < 600; i++)
        await ctx.db.insert("pagePublicationDocumentReferences", {
          ...row,
          referenceKind: "block-body",
          referenceOrigin: "link",
          sourcePath: `content.links.${i}`,
        })
    })
    await f.save(root, "b")
    expect((await f.preview(root)).total).toBe(100)
    await expect(f.publish(root)).resolves.toMatchObject({ pageId: root })
    const extra = await f.create("extra", root)
    await f.publish(extra)
    await f.save(root, "c")
    expect((await f.preview(root)).total).toBe(101)
    const before = await f.stored()
    await expect(f.publish(root)).rejects.toThrow("PAGE_DESCENDANT_MOVE_LIMIT")
    expect(await f.stored()).toEqual(before)
  }, 60000)

  test("published reparent outside root excludes its old-reference grandchildren", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root)
    const child = await f.create("x", root)
    await f.publish(child)
    const grandchild = await f.create("y", child)
    await f.publish(grandchild)
    const outside = await f.create("outside")
    await f.publish(outside)
    await f.save(child, "x", "en", outside)
    await f.publish(child)
    await f.save(root, "b")
    expect((await f.preview(root)).total).toBe(0)
  })

  test("translation-hidden retained publications remain eligible", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await f.publish(root, "fr")
    const child = await f.create("x", root)
    await f.publish(child, "fr")
    await f.save(root, "b", "fr")
    await f.t.run(async (ctx) => {
      const site = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", site._id, {
        untranslatedContentTypes: [{ pageType: "page", locale: "en" }],
      })
    })
    expect((await f.preview(root, "fr")).total).toBe(1)
  })

  test("preview authenticates", async () => {
    const f = await fixture(),
      root = await f.create("a")
    await expect(
      f.t.query(api.cms.publication.previewPublishedDescendantMoves, {
        pageId: root,
        locale: "en",
      })
    ).rejects.toThrow()
  })
})
