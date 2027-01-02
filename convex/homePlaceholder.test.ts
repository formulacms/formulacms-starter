/// <reference types="vite/client" />

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { createInstalledSampleBlock } from "../test-utils/block-profile"
import { fixtureCardsType } from "../test-utils/fixture-blocks"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { NavItem } from "./lib/menu"
import { buildPMDocForContract } from "./lib/richtext/build"
import schema from "./schema"

vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/fixture-blocks")).withFixtureBlocks(await importOriginal()))

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "home-owner", tokenIdentifier: "home-owner" }
const setup = { siteName: "Atelier Lune", timezone: "UTC", defaultLocale: "en" }
type T = ReturnType<typeof convexTest>
type Caller = ReturnType<T["withIdentity"]>
const apps: T[] = []

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => {
  try {
    for (const t of apps) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    apps.length = 0
    vi.useRealTimers()
  }
})

function app() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  apps.push(t)
  return { t, owner: t.withIdentity(OWNER) }
}

async function installed() {
  const f = app()
  await f.owner.mutation(api.cms.settings.bootstrapInstallation, setup)
  const config = await f.t.query(api.cms.settings.getSiteConfig, {})
  return { ...f, homeId: config.homePageId! }
}

async function rows(t: T, pageId: Id<"pages">, locale: string) {
  return t.run(async (ctx) => ({
    state: await ctx.db.query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).unique(),
    draft: await ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", locale)).unique(),
    shared: await ctx.db.query("pageSharedDrafts")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique(),
    page: await ctx.db.query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", pageId)).unique(),
    snapshots: await ctx.db.query("pagePublishedSnapshots")
      .withIndex("by_pageId_and_locale_and_generation", (q) => q.eq("pageId", pageId).eq("locale", locale)).take(10),
  }))
}

async function publicHome(t: T, locale: string) {
  const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
  const pageId = await t.query(api.cms.pages.resolveLocalizedPathQuery, { path: "/", locale, languageVersion })
  return pageId ? t.query(api.cms.pages.getPublicPageById, { id: pageId, locale, languageVersion }) : null
}

async function enable(owner: Caller) {
  const changes = [{ moduleId: "multilingual", enabled: true }]
  const preview = await owner.query(api.cms.modules.preview, { changes })
  await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
}

async function adopt(owner: Caller) {
  const preview = await owner.query(api.cms.multilingual.previewAdoption, {})
  if (!preview.canAdopt) throw new Error("Cannot adopt fixture")
  const { canAdopt, defaultLocale, enabledLocales, ...tokens } = preview
  void canAdopt; void defaultLocale; void enabledLocales
  await owner.mutation(api.cms.multilingual.adoptMultilingualAuthority, tokens)
}

/** Capture the outer language transaction, including a possible adoption. */
async function languageRows(t: T) {
  return t.run(async (ctx) => ({
    settings: await ctx.db.query("siteSettings").collect(),
    authority: await ctx.db.query("siteLanguageAuthority").collect(),
    modules: await ctx.db.query("cmsModuleState").collect(),
    states: await ctx.db.query("pageLocalePublicationStates").collect(),
    drafts: await ctx.db.query("pageLocaleDrafts").collect(),
    shared: await ctx.db.query("pageSharedDrafts").collect(),
    snapshots: await ctx.db.query("pagePublishedSnapshots").collect(),
    candidates: await ctx.db.query("pageLocalePublicationCandidates").collect(),
    references: await ctx.db.query("pagePublicationDocumentReferences").collect(),
    releases: await ctx.db.query("pageLocalePublicationReleases").collect(),
    previews: await ctx.db.query("siteLanguageImpactPreviews").collect(),
    lifecycleIntents: await ctx.db.query("siteLanguageLifecycleIntents").collect(),
    intents: await ctx.db.query("pagePublicationRevalidationIntents").collect(),
  }))
}

async function add(owner: Caller, command: "addLanguage" | "addSiteLanguage", preview?: {
  previewId: Id<"siteLanguageImpactPreviews">, expectedDigest: string,
  expectedCount: { publicPages: number, routes: number, manualRules: number, menus: number },
}) {
  const { commandTokens: tokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
  if (command === "addSiteLanguage") {
    const result = await owner.mutation(api.cms.multilingual.addSiteLanguage, {
      locale: "fr", expectedSettingsUpdatedAt: tokens.settingsUpdatedAt!,
      expectedAuthorityVersion: tokens.authorityVersion,
      expectedModuleConfigurationVersion: tokens.moduleConfigurationVersion,
    })
    expect(result.ok).toBe(true)
    return result
  }
  return owner.mutation(api.cms.multilingual.addLanguage, {
    locale: "fr", expectedAuthorityVersion: tokens.authorityVersion!,
    expectedModuleConfigurationVersion: tokens.moduleConfigurationVersion,
    ...(preview ? { preview } : {}),
  })
}

describe("empty published Home", () => {
  test("fresh setup resolves Home publicly and exact retry does not publish twice", async () => {
    const { t, owner, homeId } = await installed()
    const before = await rows(t, homeId, "en")
    expect(before.state).toMatchObject({ hasCurrentSnapshot: true, publicGeneration: 1 })
    expect(before.draft).toBeNull()
    expect(before.snapshots).toHaveLength(1)
    expect(await publicHome(t, "en")).toMatchObject({ _id: homeId, content: { en: { title: "Atelier Lune", blocks: [] } } })
    await expect(owner.mutation(api.cms.settings.bootstrapInstallation, setup)).resolves.toMatchObject({ phase: "snapshot_active" })
    expect(await rows(t, homeId, "en")).toEqual(before)
  })

  test("setup retry preserves the published Home and the owner's newer draft", async () => {
    const { t, owner, homeId } = await installed()
    const published = await rows(t, homeId, "en")
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: homeId, locale: "en", slug: "home",
      expectedDraftGeneration: published.state!.draftGeneration,
      expectedLifecycleGeneration: published.page!.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: "Atelier Lune draft" }, blocks: [] },
    })
    const before = await rows(t, homeId, "en")
    expect(before.draft?.content).toMatchObject({ title: "Atelier Lune draft", blocks: [] })
    await expect(owner.mutation(api.cms.settings.bootstrapInstallation, setup)).resolves.toMatchObject({ phase: "snapshot_active" })
    const after = await rows(t, homeId, "en")
    expect(after.state?.currentSnapshotId).toBe(published.state!.currentSnapshotId)
    expect(after.state?.publicGeneration).toBe(published.state!.publicGeneration)
    expect(after.draft?.content).toMatchObject({ title: "Atelier Lune draft", blocks: [] })
    expect(after.snapshots).toHaveLength(1)
    expect(after).toEqual(before)
    expect(await publicHome(t, "en")).toMatchObject({ _id: homeId, content: { en: { title: "Atelier Lune", blocks: [] } } })
  })

  test("resuming an older setup whose Home is a draft publishes exactly once", async () => {
    const { t, owner } = app()
    await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
    const homeId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "home",
      content: { en: { title: "Atelier Lune", blocks: [] } },
    })
    await t.run(async (ctx) => {
      const now = Date.now()
      await ctx.db.insert("siteSettings", {
        ...setup, siteUrl: "", enabledLocales: ["en"], homePageId: homeId,
        onboardingCompletedAt: now, updatedAt: now,
      })
    })
    expect((await rows(t, homeId, "en")).state?.hasCurrentSnapshot).toBe(false)
    await owner.mutation(api.cms.settings.bootstrapInstallation, setup)
    const published = await rows(t, homeId, "en")
    expect(published.draft).toBeNull()
    expect(published.snapshots).toHaveLength(1)
    expect(await publicHome(t, "en")).toMatchObject({ _id: homeId, content: { en: { blocks: [] } } })
    await owner.mutation(api.cms.settings.bootstrapInstallation, setup)
    expect(await rows(t, homeId, "en")).toEqual(published)
  })

  test.each(["addLanguage", "addSiteLanguage"] as const)("%s gives French its Home as a draft", async (command) => {
    const { t, owner, homeId } = await installed()
    await enable(owner)
    if (command === "addLanguage") await adopt(owner)
    const english = await rows(t, homeId, "en")
    await add(owner, command)
    expect(await rows(t, homeId, "en")).toEqual(english)
    const french = await rows(t, homeId, "fr")
    expect(french.state).toMatchObject({ hasCurrentSnapshot: false, publicGeneration: 0 })
    expect(french.draft?.content).toMatchObject({ title: "Atelier Lune", blocks: [] })
    expect(french.snapshots).toEqual([])
    expect(await publicHome(t, "fr")).toBeNull()
  })

  test.each(["addLanguage", "addSiteLanguage"] as const)("%s rolls back when a retained address takes the place of Home", async (command) => {
    const { t, owner, homeId: oldHomeId } = await installed()
    await enable(owner)
    const homeId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "new-home",
      content: { en: { title: "New Home", blocks: [] } },
    })
    // Like the migration fixtures, retain a former Home's root selection.
    await t.run(async (ctx) => {
      const state = (await ctx.db.query("pageLocalePublicationStates")
        .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", oldHomeId).eq("locale", "en")).unique())!
      const { _id, _creationTime, ...selection } = state
      void _id; void _creationTime
      await ctx.db.insert("pageLocalePublicationStates", { ...selection, locale: "fr" })
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteSettings", settings._id, { homePageId: homeId })
    })
    let preview
    if (command === "addLanguage") {
      await adopt(owner)
      const { previewId } = await owner.mutation(api.cms.multilingual.startLanguageImpactPreview, { kind: "reveal", locale: "fr" })
      let row = await t.run((ctx) => ctx.db.get("siteLanguageImpactPreviews", previewId))
      while (row!.phase === "scanning") {
        await t.mutation(internal.cms.multilingual.stepLanguageImpactPreview, { previewId, generation: row!.generation })
        row = await t.run((ctx) => ctx.db.get("siteLanguageImpactPreviews", previewId))
      }
      expect(row!.phase).toBe("complete")
      for (let ordinal = 0; ordinal < row!.pageCount; ordinal++) {
        const page = await owner.query(api.cms.multilingual.listLanguageImpact, { previewId, ordinal })
        if (page.stale) throw new Error("Fixture preview became stale")
        await owner.mutation(api.cms.multilingual.recordLanguageImpactReview, { previewId, ordinal, pageDigest: page.digest })
      }
      preview = { previewId, expectedDigest: row!.digest, expectedCount: row!.count }
    }
    const before = await languageRows(t)
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await expect(add(owner, command, preview)).rejects.toMatchObject({ data: "LANGUAGE_HOME_NOT_PUBLISHED" })
      expect(await languageRows(t)).toEqual(before)
      expect((await owner.query(api.cms.multilingual.getMultilingualState, {})).enabledLocales).not.toContain("fr")
      expect((await rows(t, homeId, "fr")).state).toBeNull()
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("fr"), "PAGE_ADDRESS_LOOKUP_LIMIT")
    } finally {
      warning.mockRestore()
    }
  })

  test.each(["kept", "withdrawn"] as const)("adding back French preserves its %s Home content", async (retained) => {
    const { t, owner, homeId } = await installed()
    await enable(owner)
    await add(owner, "addSiteLanguage")
    const original = await rows(t, homeId, "fr")
    const saved = await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: homeId, locale: "fr", slug: "accueil",
      expectedDraftGeneration: original.state!.draftGeneration,
      expectedLifecycleGeneration: original.page!.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: "Maison conservée" }, blocks: [] },
    })
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: homeId, locale: "fr", expectedDraftGeneration: saved.generation,
      expectedSharedDraftGeneration: original.shared!.generation,
      expectedPublicGeneration: original.state!.publicGeneration,
      expectedReleaseGeneration: original.state!.releaseGeneration,
      expectedLifecycleGeneration: original.page!.lifecycleGeneration,
    })
    if (retained === "withdrawn") {
      // Pre-existing private content, not a now-forbidden owner withdrawal.
      await t.run(async (ctx) => {
        const state = (await ctx.db.query("pageLocalePublicationStates")
          .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", homeId).eq("locale", "fr")).unique())!
        await ctx.db.patch("pageLocalePublicationStates", state._id, {
          hasCurrentSnapshot: false, currentSnapshotId: undefined,
          currentReleaseId: undefined, currentPath: undefined,
          currentPublishedAt: undefined, pageType: undefined, publicSince: undefined,
          publicGeneration: state.publicGeneration + 1,
        })
      })
    }
    // A removed-language fixture retains all of the owner's publication rows.
    await t.run(async (ctx) => {
      const authority = (await ctx.db.query("siteLanguageAuthority").unique())!
      const settings = (await ctx.db.query("siteSettings").unique())!
      await ctx.db.patch("siteLanguageAuthority", authority._id, { enabledLocales: ["en"], version: authority.version + 1 })
      await ctx.db.patch("siteSettings", settings._id, { enabledLocales: ["en"] })
    })
    const before = await rows(t, homeId, "fr")
    // A published Home opens the language at once; kept private content stays private.
    expect(await add(owner, "addSiteLanguage")).toMatchObject({ isPublic: retained === "kept" })
    expect(await rows(t, homeId, "fr")).toEqual(before)
    expect((await t.query(api.cms.settings.getSiteConfig, {})).publicLocales)
      .toEqual(retained === "kept" ? ["en", "fr"] : ["en"])
  })

  test.each(["one_language", "inactive", "draft_only", "no_home", "missing_home", "missing_shared", "duplicate_shared", "missing_page_state"] as const)("language add handles %s without exposing private content", async (skip) => {
    const { t, owner, homeId } = await installed()
    await enable(owner)
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").unique())!
      if (skip === "one_language") await ctx.db.patch("siteSettings", settings._id, { untranslatedContentTypes: [{ pageType: "page", locale: "en" }] })
      if (skip === "no_home") await ctx.db.patch("siteSettings", settings._id, { homePageId: undefined })
      if (skip === "missing_home") await ctx.db.delete("pages", homeId)
      if (skip === "missing_shared" || skip === "duplicate_shared") {
        const shared = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", homeId)).unique())!
        if (skip === "missing_shared") await ctx.db.delete("pageSharedDrafts", shared._id)
        else {
          const { _id, _creationTime, ...copy } = shared
          void _id; void _creationTime
          await ctx.db.insert("pageSharedDrafts", copy)
        }
      }
      if (skip === "missing_page_state") {
        const page = (await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", (q) => q.eq("pageId", homeId)).unique())!
        await ctx.db.delete("pagePublicationPageStates", page._id)
      }
      if (skip === "inactive") {
        const page = await ctx.db.query("pagePublicationPageStates")
          .withIndex("by_pageId", (q) => q.eq("pageId", homeId)).unique()
        await ctx.db.patch("pagePublicationPageStates", page!._id, { lifecycleState: "archived" })
      }
      if (skip === "draft_only") {
        const draft = (await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", (q) => q.eq("pageId", homeId)).unique())!
        await ctx.db.insert("pageLocaleDrafts", {
          pageId: homeId, locale: "fr", pageType: "page", generation: 1,
          slug: "accueil", content: { title: "Texte conservé", blocks: [] },
          updatedBy: draft.updatedBy, createdAt: Date.now(), updatedAt: Date.now(),
        })
      }
    })
    const before = await languageRows(t)
    if (skip === "one_language") {
      await add(owner, "addSiteLanguage")
      expect((await rows(t, homeId, "fr")).state?.hasCurrentSnapshot).toBe(false)
    } else if (skip === "no_home") {
      // Without a home page nothing could open the language: it is public at once.
      expect(await add(owner, "addSiteLanguage")).toMatchObject({ isPublic: true })
      expect((await rows(t, homeId, "fr")).state).toBeNull()
      expect((await t.query(api.cms.settings.getSiteConfig, {})).publicLocales).toEqual(["en", "fr"])
    } else {
      await expect(add(owner, "addSiteLanguage")).rejects.toMatchObject({ data: "LANGUAGE_HOME_NOT_PUBLISHED" })
      expect(await languageRows(t)).toEqual(before)
    }
  })

  test("publishing English blocks leaves the French Home as it is", async () => {
    const { t, owner, homeId } = await installed()
    await enable(owner)
    await add(owner, "addSiteLanguage")
    const french = await rows(t, homeId, "fr")
    const { state, shared, page } = await rows(t, homeId, "en")
    const saved = await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: homeId, locale: "en", slug: "home",
      expectedDraftGeneration: state!.draftGeneration, expectedLifecycleGeneration: page!.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: "Atelier Lune" }, blocks: [createInstalledSampleBlock(fixtureCardsType)] },
    })
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId: homeId, locale: "en", expectedDraftGeneration: saved.generation,
      expectedSharedDraftGeneration: shared!.generation, expectedPublicGeneration: state!.publicGeneration,
      expectedReleaseGeneration: state!.releaseGeneration, expectedLifecycleGeneration: page!.lifecycleGeneration,
    })
    expect(await publicHome(t, "en")).toMatchObject({ content: { en: { blocks: [expect.anything()] } } })
    expect(await rows(t, homeId, "fr")).toEqual(french)
  })
})

describe("a new language stays hidden until its home page is published", () => {
  /** Publishes what is saved in one language, as the editor does. */
  async function publish(f: { t: T, owner: Caller }, pageId: Id<"pages">, locale: string) {
    const { state, shared, page } = await rows(f.t, pageId, locale)
    return f.owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale, expectedDraftGeneration: state!.draftGeneration,
      expectedSharedDraftGeneration: shared!.generation, expectedPublicGeneration: state!.publicGeneration,
      expectedReleaseGeneration: state!.releaseGeneration, expectedLifecycleGeneration: page!.lifecycleGeneration,
    })
  }

  const config = (t: T) => t.query(api.cms.settings.getSiteConfig, {})
  const reveals = async (t: T) => (await languageRows(t)).lifecycleIntents.filter(({ operationId }) => operationId.startsWith("reveal:"))

  /** French was added, and "about" is published in both languages. */
  async function withFrench() {
    const f = await installed()
    await enable(f.owner)
    const added = await add(f.owner, "addSiteLanguage")
    const aboutId = await f.owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "about",
      content: { en: { title: "About", blocks: [] }, fr: { title: "À propos", blocks: [] } },
    })
    await publish(f, aboutId, "en")
    await publish(f, aboutId, "fr")
    return { ...f, aboutId, added }
  }

  /** What every public place answers about the languages of the site. */
  async function visitorView(t: T, homeId: Id<"pages">, aboutId: Id<"pages">) {
    const { languageVersion } = await config(t)
    const locales = (rows: readonly { locale: string }[]) => [...new Set(rows.map(({ locale }) => locale))]
    const sitemap = await t.query(api.cms.pages.getSitemapIndex, { languageVersion })
    const child = (locale: string) => t.query(api.cms.pages.getSitemapChild, {
      languageVersion, manifestVersion: sitemap.manifestVersion, locale, ordinal: 0,
    })
    const english = await child("en")
    return {
      frenchPath: await t.query(api.cms.pages.resolveLocalizedPathQuery, { path: "/about", locale: "fr", languageVersion }),
      frenchPage: (await t.query(api.cms.pages.getPublicPageById, { id: aboutId, locale: "fr", languageVersion }))?._id ?? null,
      frenchBreadcrumb: (await t.query(api.cms.pages.getLocalizedBreadcrumb, { pageId: aboutId, locale: "fr", languageVersion })).length,
      alternates: locales(await t.query(api.cms.pages.getPublicLocaleAlternates, { pageId: aboutId, languageVersion })),
      homeLinks: locales(await t.query(api.cms.pages.getPublicHomeLocaleAlternates, { languageVersion })),
      builtPages: locales(await t.query(api.cms.pages.getAllLocalizedPageUrls, { languageVersion })),
      sitemap: locales(sitemap.locales),
      sitemapAlternates: english.status === "ok"
        ? locales(english.entries.flatMap(({ alternates }) => alternates)) : english.status,
      frenchSitemap: (await child("fr")).status,
      home: homeId,
    }
  }

  test("no public place shows it before, and every public place shows it after", async () => {
    const { t, owner, homeId, aboutId, added } = await withFrench()
    expect(added).toMatchObject({ isPublic: false, enabledLocales: ["en", "fr"] })
    const before = await config(t)
    expect(before).toMatchObject({ enabledLocales: ["en", "fr"], publicLocales: ["en"] })
    expect(await reveals(t)).toEqual([])
    expect(await visitorView(t, homeId, aboutId)).toEqual({
      frenchPath: null, frenchPage: null, frenchBreadcrumb: 0, alternates: ["en"], homeLinks: ["en"],
      builtPages: ["en"], sitemap: ["en"], sitemapAlternates: [], frenchSitemap: "not_found", home: homeId,
    })

    await publish({ t, owner }, homeId, "fr")
    const open = await config(t)
    expect(open).toMatchObject({ publicLocales: ["en", "fr"], languageVersion: before.languageVersion + 1 })
    expect(await reveals(t)).toMatchObject([
      { operationKind: "reveal", locales: ["fr"], capturedAuthorityVersion: open.languageVersion, status: "pending" },
    ])
    // A reader that still has the version of before is told to read again.
    await expect(t.query(api.cms.pages.resolveLocalizedPathQuery, { path: "/", locale: "fr", languageVersion: before.languageVersion }))
      .rejects.toMatchObject({ data: "SITE_LANGUAGE_VERSION_CHANGED" })
    expect(await visitorView(t, homeId, aboutId)).toEqual({
      frenchPath: aboutId, frenchPage: aboutId, frenchBreadcrumb: 1, alternates: ["en", "fr"], homeLinks: ["en", "fr"],
      builtPages: ["en", "fr"], sitemap: ["en", "fr"], sitemapAlternates: ["en", "fr"], frenchSitemap: "ok", home: homeId,
    })
  })

  test("the menu of a hidden language is given to the owner only, and to everyone once its home page is published", async () => {
    const { t, owner, homeId } = await withFrench()
    const words = (id: string, text: string) => ({ id, type: "rich-text", enabled: true, primary: { body: JSON.stringify(buildPMDocForContract(text, { contract: "full" })) } })
    /** The menu as the owner saves it, first in English and then in French. */
    const save = async (locale: "en" | "fr") => {
      const fr = locale === "fr"
      const target = (address: string) => ({ type: "external" as const, url: "https://example.com/news", ...(fr ? { localizedUrls: { fr: address } } : {}) })
      const nav: NavItem[] = [
        { id: "jobs", label: { en: "Jobs", ...(fr ? { fr: "Carrières" } : {}) }, target: target("https://example.com/carrieres-2027") },
        { id: "news", label: { en: "News", ...(fr ? { fr: "Nouvelles" } : {}) }, panel: {
          columns: 1,
          sections: [{ id: "links", kind: "linkGroup", links: [{ id: "all", label: { en: "All", ...(fr ? { fr: "Tout" } : {}) }, target: target("https://example.com/nouvelles") }] }],
          blocks: { en: [words("a", "Our news")], ...(fr ? { fr: [words("b", "Notre nouvelle boutique ouvre le 3 mars.")] } : {}) },
        } },
      ]
      await owner.mutation(api.cms.menus.saveCanonical, { slug: "primary", locale, nav })
    }
    await save("en")
    await save("fr")
    const read = async (caller: Pick<T, "query">, locale: string) =>
      caller.query(api.cms.menus.getWithResolvedLinks, { slug: "primary", locale, languageVersion: (await config(t)).languageVersion })
    const french = ["Carrières", "carrieres-2027", "Nouvelles", "Tout", "Notre nouvelle boutique"]
    const english = await read(t, "en")
    expect(JSON.stringify(english)).toContain("Our news")

    // The same answer as for a language that the site does not have.
    expect(await read(t, "fr")).toEqual(await read(t, "de"))
    expect(await read(t, "fr")).toEqual({ slug: "primary", nav: [] })
    expect(await read(t.withIdentity({ subject: "someone-else", tokenIdentifier: "someone-else" }), "fr")).toEqual({ slug: "primary", nav: [] })
    const preview = await read(owner, "fr")
    for (const text of french) expect(JSON.stringify(preview)).toContain(text)

    await publish({ t, owner }, homeId, "fr")
    expect(await read(t, "fr")).toEqual(preview)
    expect(await read(t, "en")).toEqual(english)
  })

  test("an address that only French knows is never sent to hidden French", async () => {
    const { t, owner, homeId } = await withFrench()
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "atelier", content: { fr: { title: "Atelier", blocks: [] } },
    })
    await publish({ t, owner }, pageId, "fr")
    const look = async () => t.query(api.cms.pages.resolveHistoricalPublishedPath, {
      path: "/atelier", locale: "en", languageVersion: (await config(t)).languageVersion,
    })
    expect(await look()).toEqual({ authority: "snapshot_active", disposition: "unclaimed" })
    await publish({ t, owner }, homeId, "fr")
    expect(await look()).toMatchObject({ disposition: "unclaimed", selfHeal: { pageId, locale: "fr" } })
  })

  test("only the first publication opens it, also when two are sent at once", async () => {
    const { t, owner, homeId } = await withFrench()
    const { languageVersion } = await config(t)
    const { state, shared, page } = await rows(t, homeId, "fr")
    const args = {
      pageId: homeId, locale: "fr", expectedDraftGeneration: state!.draftGeneration,
      expectedSharedDraftGeneration: shared!.generation, expectedPublicGeneration: state!.publicGeneration,
      expectedReleaseGeneration: state!.releaseGeneration, expectedLifecycleGeneration: page!.lifecycleGeneration,
    }
    const sent = await Promise.allSettled([1, 2].map(() => owner.mutation(api.cms.publication.publishLocale, args)))
    expect(sent.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    expect(sent.find((one) => one.status === "rejected")).toMatchObject({ reason: { data: "PAGE_LOCALE_PUBLICATION_STALE" } })
    expect((await config(t)).languageVersion).toBe(languageVersion + 1)

    const live = await rows(t, homeId, "fr")
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: homeId, locale: "fr", slug: "home",
      expectedDraftGeneration: live.state!.draftGeneration, expectedLifecycleGeneration: live.page!.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: "Accueil" }, blocks: [] },
    })
    await publish({ t, owner }, homeId, "fr")
    await publish({ t, owner }, homeId, "en").catch(() => undefined)
    expect((await config(t)).languageVersion).toBe(languageVersion + 1)
    expect(await reveals(t)).toHaveLength(1)
  })

  test("the default language is public without a published home page", async () => {
    const { t, owner } = await withFrench()
    const { commandTokens: tokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
    await owner.mutation(api.cms.multilingual.setDefaultLanguage, {
      toLocale: "fr", expectedAuthorityVersion: tokens.authorityVersion!,
      expectedModuleConfigurationVersion: tokens.moduleConfigurationVersion,
    })
    expect((await config(t)).publicLocales).toEqual(["en", "fr"])
  })

  test("with Multilingual off the one language is public and publishing changes no version", async () => {
    const { t, owner, homeId } = await installed()
    const before = await config(t)
    expect(before).toMatchObject({ enabledLocales: ["en"], publicLocales: ["en"] })
    const live = await rows(t, homeId, "en")
    await owner.mutation(api.cms.publication.saveLocaleDraft, {
      pageId: homeId, locale: "en", slug: "home",
      expectedDraftGeneration: live.state!.draftGeneration, expectedLifecycleGeneration: live.page!.lifecycleGeneration,
      draft: { pageType: "page", localized: { title: "Welcome" }, blocks: [] },
    })
    await publish({ t, owner }, homeId, "en")
    expect(await config(t)).toEqual(before)
    expect((await languageRows(t)).lifecycleIntents).toEqual([])
    expect(await publicHome(t, "en")).toMatchObject({ content: { en: { title: "Welcome" } } })
  })
})
