/// <reference types="vite/client" />

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import migrationsTest from "@convex-dev/migrations/test"
import { convexTest } from "../convexTestWithExplicitAdmin"
import {
  digestLocalePublicationCandidate,
  reconstructLocalePublicationCandidate,
  serializeLocalePublicationCandidate,
} from "./lib/publishing/localeCandidate"
import schema from "./schema"

// B608 and the B423 repair. `getForEdit` says, for each language that is live
// now, whether the live version lacks a saved shared field (the parent page,
// the share image or a shared custom field). One Shared Draft holds these for
// every language, so the answer compares content, never counters: a History
// restore raises the shared generation also when no shared value changes.
// Shipped parts only (the Page type); a custom shared field is in
// sharedPendingLocales.types.test.ts.

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "spl-owner", tokenIdentifier: "spl-owner" }
const FIXED_NOW = Date.UTC(2026, 11, 8, 12, 0, 0)

type T = ReturnType<typeof convexTest>
type Caller = ReturnType<T["withIdentity"]>
type Site = { t: T; owner: Caller; locales: string[] }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(FIXED_NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers, 2_000)

async function clocks(site: Site, pageId: Id<"pages">, locale: string) {
  return site.t.run(async (ctx) => {
    const state = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", pageId).eq("locale", locale)
      )
      .unique()
    const shared = (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!
    const page = (await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
      .unique())!
    return { state, shared, page }
  })
}

async function publish(site: Site, pageId: Id<"pages">, locale: string) {
  const { state, shared, page } = await clocks(site, pageId, locale)
  await site.owner.mutation(api.cms.publication.publishLocale, {
    pageId,
    locale,
    expectedDraftGeneration: state!.draftGeneration,
    expectedSharedDraftGeneration: shared.generation,
    expectedPublicGeneration: state!.publicGeneration,
    expectedLifecycleGeneration: page.lifecycleGeneration,
    expectedReleaseGeneration: state!.releaseGeneration,
  })
}

async function withdraw(site: Site, pageId: Id<"pages">, locale: string) {
  const { state, page } = await clocks(site, pageId, locale)
  await site.owner.mutation(api.cms.publication.withdrawLocale, {
    pageId,
    locale,
    expectedSnapshotId: state!.currentSnapshotId!,
    expectedPublicGeneration: state!.publicGeneration,
    expectedLifecycleGeneration: page.lifecycleGeneration,
  })
}

function createPage(
  site: Site,
  slug: string,
  locales: readonly string[] = site.locales
): Promise<Id<"pages">> {
  return site.owner.mutation(api.cms.pages.create, {
    pageType: "page",
    status: "draft",
    slug,
    title: slug,
    content: Object.fromEntries(
      locales.map((locale) => [
        locale,
        { title: `${slug} ${locale}`, blocks: [] },
      ])
    ),
  })
}

/** Snapshot authority, `locales` enabled, the first as the default. */
async function snapshotSite(locales: readonly string[]): Promise<Site> {
  const t = convexTest({
    schema,
    modules,
    ownerIdentity: OWNER,
    publicationAuthority: "missing",
  })
  migrationsTest.register(t)
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const site = { t, owner, locales: [...locales] }
  const homeId = await createPage(site, "home")
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Shared pending",
      siteUrl: "",
      defaultLocale: locales[0]!,
      enabledLocales: [...locales],
      homePageId: homeId,
      updatedAt: FIXED_NOW,
    })
  )
  await publish(site, homeId, locales[0]!)
  await drain(t)
  return site
}

/** A page that is live in every language of the site. */
async function livePage(site: Site, slug: string) {
  const id = await createPage(site, slug)
  for (const locale of site.locales) await publish(site, id, locale)
  await drain(site.t)
  return id
}

type SharedPatch = {
  seo?: Record<string, unknown>
  parentId?: Id<"pages">
  clearParent?: boolean
}
async function saveShared(site: Site, id: Id<"pages">, shared: SharedPatch) {
  const c = await clocks(site, id, site.locales[0]!)
  await site.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId: id,
    expectedLifecycleGeneration: c.page.lifecycleGeneration,
    shared: { expectedGeneration: c.shared.generation, ...shared } as never,
  })
}

async function saveText(
  site: Site,
  id: Id<"pages">,
  locale: string,
  slug: string,
  title: string
) {
  const c = await clocks(site, id, locale)
  await site.owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId: id,
    expectedLifecycleGeneration: c.page.lifecycleGeneration,
    localized: {
      locale,
      slug,
      expectedGeneration: c.state!.draftGeneration,
      draft: { pageType: "page", localized: { title }, blocks: [] },
    },
  })
}

async function restore(
  site: Site,
  id: Id<"pages">,
  locale: string,
  which: "first" | "last"
) {
  const c = await clocks(site, id, locale)
  const snaps = await site.t.run((ctx) =>
    ctx.db
      .query("pagePublishedSnapshots")
      .withIndex("by_pageId_and_locale_and_generation", (q) =>
        q.eq("pageId", id).eq("locale", locale)
      )
      .collect()
  )
  await site.owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
    pageId: id,
    locale,
    snapshotId: (which === "first" ? snaps[0] : snaps.at(-1))!._id,
    expectedDraftGeneration: c.state!.draftGeneration,
    expectedSharedDraftGeneration: c.shared.generation,
    expectedPublicGeneration: c.state!.publicGeneration,
    expectedReleaseGeneration: c.state!.releaseGeneration,
    expectedLifecycleGeneration: c.page.lifecycleGeneration,
  } as never)
}

async function view(site: Site, id: Id<"pages">) {
  const edit = (await site.owner.query(api.cms.pages.getForEdit, { id }))!
  return {
    pending: [...edit.sharedPendingLocales].sort(),
    hasStaging: edit.hasStaging,
    draftLocales: [...edit.draftLocales].sort(),
  }
}
const nothing = { pending: [], hasStaging: false, draftLocales: [] }

/** True when the saved shared generation differs from the snapshot's. */
async function generationsDiffer(
  site: Site,
  id: Id<"pages">,
  locale: string
): Promise<boolean> {
  const c = await clocks(site, id, locale)
  const snapshot = await site.t.run((ctx) =>
    ctx.db.get("pagePublishedSnapshots", c.state!.currentSnapshotId!)
  )
  return snapshot!.sourceSharedDraftGeneration !== c.shared.generation
}

/** Bump the saved shared generation without changing any value. */
async function bumpSharedGeneration(site: Site, id: Id<"pages">) {
  await site.t.run(async (ctx) => {
    const draft = (await ctx.db
      .query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", id))
      .unique())!
    await ctx.db.patch("pageSharedDrafts", draft._id, {
      generation: draft.generation + 1,
    })
  })
}

/** Rewrite the shared blocks of a language's current snapshot. */
async function rewriteSnapshotShared(
  site: Site,
  id: Id<"pages">,
  locale: string,
  change: (shared: {
    system: Record<string, unknown>
    descriptor: Record<string, unknown>
  }) => void
) {
  await site.t.run(async (ctx) => {
    const state = (await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", id).eq("locale", locale)
      )
      .unique())!
    const snapshot = (await ctx.db.get(
      "pagePublishedSnapshots",
      state.currentSnapshotId!
    ))!
    const candidate = (await ctx.db.get(
      "pageLocalePublicationCandidates",
      snapshot.candidateId
    ))!
    const payload = (await reconstructLocalePublicationCandidate(candidate))!
    change(payload.shared)
    const { payloadJson, payloadBytes } =
      serializeLocalePublicationCandidate(payload)
    const digest = await digestLocalePublicationCandidate(payloadJson)
    await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, {
      payloadJson,
      payloadBytes,
      digest,
    })
    await ctx.db.patch("pagePublishedSnapshots", snapshot._id, {
      candidateDigest: digest,
    })
  })
}

describe("a saved shared field", () => {
  test.each([[["en"]], [["en", "fr"]]])(
    "%j: parent page and share image list every live language, text edits do not",
    async (locales) => {
      const s = await snapshotSite(locales)
      const parent = await livePage(s, "parent")
      const image = await livePage(s, "image")
      const mover = await livePage(s, "mover")
      expect(await view(s, image)).toEqual(nothing)
      await saveShared(s, image, { seo: { ogImage: "/a.png" } })
      // Nothing about a language's own text changed.
      expect(await view(s, image)).toEqual({
        ...nothing,
        pending: [...locales].sort(),
      })
      await saveShared(s, mover, { parentId: parent })
      expect(await view(s, mover)).toEqual({
        ...nothing,
        pending: [...locales].sort(),
      })
    }
  )

  test("a language-only text edit lists nothing as shared", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveText(s, id, "fr", "about", "Premier")
    expect(await view(s, id)).toEqual({
      pending: [],
      hasStaging: true,
      draftLocales: ["fr"],
    })
  })

  test("publishing one language leaves the other listed until it is published too", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
    await publish(s, id, "en")
    await drain(s.t)
    expect((await view(s, id)).pending).toEqual(["fr"])
    await publish(s, id, "fr")
    await drain(s.t)
    expect(await view(s, id)).toEqual(nothing)
  })

  test("a page published after the save is current in every language", async () => {
    // Same shared generation as the draft: clean, whatever the content.
    const s = await snapshotSite(["en", "fr"])
    const id = await createPage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await publish(s, id, "en")
    await publish(s, id, "fr")
    await drain(s.t)
    expect(await generationsDiffer(s, id, "en")).toBe(false)
    expect(await view(s, id)).toEqual(nothing)
  })
})

describe("a History restore", () => {
  test("with no shared change lists nothing", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await restore(s, id, "en", "last")
    // The restore raised the shared generation, so only content can answer.
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect(await generationsDiffer(s, id, "fr")).toBe(true)
    const result = await view(s, id)
    expect(result.pending).toEqual([])
    // The comparison is live: a real change after the restore is listed.
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
  })

  test("that changes the share image lists every live language that differs", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await publish(s, id, "en")
    await publish(s, id, "fr")
    await drain(s.t)
    expect((await view(s, id)).pending).toEqual([])
    // The first version has no image: the saved draft loses it, and both live
    // versions still have it.
    await restore(s, id, "en", "first")
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
  })

  test("of the version that was just published keeps French listed", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await publish(s, id, "en")
    await drain(s.t)
    await restore(s, id, "en", "last")
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    // English is live with the image, and the draft still has it: clean.
    // French lacks it.
    expect((await view(s, id)).pending).toEqual(["fr"])
  })
})

describe("a value that is back where the live version has it", () => {
  test("a share image changed and changed back lists nothing", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await publish(s, id, "en")
    await publish(s, id, "fr")
    await drain(s.t)
    await saveShared(s, id, { seo: { ogImage: "/b.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
  })

  test.each([
    ["an empty seo block", { seo: {} }],
    ["an empty share image", { seo: { ogImage: "" } }],
  ])("a share image set and then cleared (%s) lists nothing", async (_name, cleared) => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
    await saveShared(s, id, cleared)
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
  })

  test("the patches that the editor sends: the whole seo block, then the block without the share image", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    // The editor sends `page.seo` with the image set or removed. The values
    // that belong to a language are dropped on the server.
    const perLanguage = {
      ogTitle: "Title",
      ogDescription: "",
      noIndex: false,
      noFollow: false,
      keywords: [] as string[],
      focusKeyword: "",
      metaTitle: "Meta",
      metaDescription: "",
    }
    await saveShared(s, id, { seo: { ...perLanguage, ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
    await saveShared(s, id, { seo: { ...perLanguage } })
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
  })

  test("a parent page set and then cleared lists nothing", async () => {
    const s = await snapshotSite(["en", "fr"])
    const parent = await livePage(s, "parent")
    const id = await livePage(s, "about")
    await saveShared(s, id, { parentId: parent })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
    await saveShared(s, id, { clearParent: true })
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
  })
})

describe("snapshots that the type does not describe any more", () => {
  test("a snapshot in the old shared shape lists nothing", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    // Before 2026-11-17 the per-language values sat in the shared blocks.
    for (const locale of ["en", "fr"])
      await rewriteSnapshotShared(s, id, locale, (shared) => {
        shared.system.seo = {
          ogTitle: "Social title",
          noIndex: true,
          keywords: ["alpha"],
        }
        shared.system.cardExcerpt = "Card excerpt"
        shared.descriptor.category = "news"
      })
    await bumpSharedGeneration(s, id)
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
    // The old values do not hide a real difference.
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en", "fr"])
  })

  test("a snapshot with a field that the type no longer has lists nothing", async () => {
    const s = await snapshotSite(["en"])
    const id = await livePage(s, "about")
    await rewriteSnapshotShared(s, id, "en", (shared) => {
      shared.descriptor.removedField = "gone"
    })
    await bumpSharedGeneration(s, id)
    expect(await generationsDiffer(s, id, "en")).toBe(true)
    expect((await view(s, id)).pending).toEqual([])
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en"])
  })

  test("an unreadable snapshot lists nothing", async () => {
    const s = await snapshotSite(["en"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await s.t.run(async (ctx) => {
      const state = (await ctx.db
        .query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) =>
          q.eq("pageId", id).eq("locale", "en")
        )
        .unique())!
      const snapshot = (await ctx.db.get(
        "pagePublishedSnapshots",
        state.currentSnapshotId!
      ))!
      await ctx.db.delete("pageLocalePublicationCandidates", snapshot.candidateId)
    })
    expect((await view(s, id)).pending).toEqual([])
  })
})

describe("languages that are not live", () => {
  test("a never-published language is never listed", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await createPage(s, "about")
    await publish(s, id, "en")
    await drain(s.t)
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    const result = await view(s, id)
    expect(result.pending).toEqual(["en"])
    // French keeps its own, never published, draft.
    expect(result.draftLocales).toEqual(["fr"])
  })

  test("an unpublished language is never listed", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await withdraw(s, id, "fr")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    expect((await view(s, id)).pending).toEqual(["en"])
  })
})

describe("the preview", () => {
  test("getStagedPreviewById hands on the per-language lists", async () => {
    const s = await snapshotSite(["en", "fr"])
    const id = await livePage(s, "about")
    await saveShared(s, id, { seo: { ogImage: "/a.png" } })
    await saveText(s, id, "fr", "about", "Premier")
    const preview = (await s.owner.query(api.cms.pages.getStagedPreviewById, { id }))!
    expect(preview.hasStaging).toBe(true)
    expect([...(preview.draftLocales ?? [])]).toEqual(["fr"])
    expect([...(preview.sharedPendingLocales ?? [])].sort()).toEqual(["en", "fr"])
  })
})

describe("what getForEdit reads", () => {
  // Documents read, as the transaction metrics of convex-test count them (the
  // same way as pageDescendants.reads.test.ts). On be6fcd9ca, before the
  // shared comparison, this page read 28 documents without working drafts and
  // 13 with a working draft in each language.
  async function documentsRead(site: Site, id: Id<"pages">) {
    return site.owner.query(async (ctx) => {
      await ctx.runQuery(api.cms.pages.getForEdit, { id })
      const metrics = await ctx.meta.getTransactionMetrics()
      return metrics.documentsRead.used
    })
  }

  test("three live languages with three different shared generations", async () => {
    const s = await snapshotSite(["en", "fr", "es"])
    const id = await livePage(s, "about")
    const sameGeneration = await documentsRead(s, id)
    expect((await view(s, id)).pending).toEqual([])
    // Each language is published after a new save, and one more save follows.
    for (const [locale, image] of [["en", "/1.png"], ["fr", "/2.png"], ["es", "/3.png"]] as const) {
      await saveShared(s, id, { seo: { ogImage: image } })
      await publish(s, id, locale)
    }
    await saveShared(s, id, { seo: { ogImage: "/4.png" } })
    await drain(s.t)
    const generations = await Promise.all(
      ["en", "fr", "es"].map(async (locale) => {
        const c = await clocks(s, id, locale)
        return (await s.t.run((ctx) =>
          ctx.db.get("pagePublishedSnapshots", c.state!.currentSnapshotId!)
        ))!.sourceSharedDraftGeneration
      })
    )
    expect(new Set(generations).size).toBe(3)
    expect(generations).not.toContain((await clocks(s, id, "en")).shared.generation)
    expect((await view(s, id)).pending).toEqual(["en", "es", "fr"])
    // No working draft: the read that the language loop makes anyway is
    // reused, so nothing is read in addition (28).
    const differing = await documentsRead(s, id)
    expect(sameGeneration).toBeLessThanOrEqual(28)
    expect(differing).toBeLessThanOrEqual(28)
    // A working draft in every language: each snapshot row and its verified
    // payload are read once (13 + 3 x 8 at most).
    for (const locale of ["en", "fr", "es"]) await saveText(s, id, locale, "about", `Edit ${locale}`)
    expect(await documentsRead(s, id)).toBeLessThanOrEqual(37)
    expect((await view(s, id)).pending).toEqual(["en", "es", "fr"])
  })
})
