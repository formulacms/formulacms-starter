/// <reference types="vite/client" />
import { afterEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { enableRedirectsForTest } from "../redirectsTestHelpers"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { convertTypedMenuAddresses } from "./lib/addresses/typedAddress"
import type { NavItem, Target } from "./lib/menu"
import { mapCanonicalMenuTargets, walkCanonicalMenuTargets } from "./lib/menu"
import { matchPublishedPageAddress } from "./lib/pages/addressMatch"
import { validateCanonicalMenuForLocale } from "./lib/menu/validate"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "typed-address-owner", tokenIdentifier: "typed-address-owner" }
const SITE = "https://store.example.com"
afterEach(() => vi.unstubAllEnvs())

async function fixture(siteUrl = SITE) {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Addresses", timezone: "UTC", defaultLocale: "en",
  })
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("siteSettings").first())!
    await ctx.db.patch("siteSettings", settings._id, { siteUrl })
  })
  await enableRedirectsForTest(owner)
  const changes = [{ moduleId: "multilingual", enabled: true }]
  const preview = await owner.query(api.cms.modules.preview, { changes })
  await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  const { commandTokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
  await owner.mutation(api.cms.multilingual.addSiteLanguage, {
    locale: "fr", expectedSettingsUpdatedAt: commandTokens.settingsUpdatedAt!,
    expectedModuleConfigurationVersion: commandTokens.moduleConfigurationVersion,
    expectedAuthorityVersion: commandTokens.authorityVersion,
  })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "landing-page", status: "draft", slug: "our-story", title: "Our story",
    content: { en: { title: "Our story", blocks: [] } },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  await owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId, locale: "fr", slug: "notre-histoire", expectedDraftGeneration: 0,
    expectedLifecycleGeneration: 1,
    draft: { pageType: "landing-page", localized: { title: "Notre histoire" }, blocks: [] },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "fr", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  const settings = (await t.run((ctx) => ctx.db.query("siteSettings").first()))!
  const save = (nav: NavItem[], locale = "en") => owner.mutation(api.cms.menus.saveCanonical, { slug: "primary", locale, nav })
  const load = () => owner.query(api.cms.menus.getCanonical, { slug: "primary" })
  const create = (toPath: string, locale = "en", fromPath = "/old") => owner.mutation(api.cms.redirects.create, { fromPath, toPath, locale, statusCode: 301 })
  return { t, owner, pageId, settings, save, load, create }
}

const nav = (target: Target): NavItem[] => [{ id: "story", label: { en: "Story" }, target }]

describe("typed published addresses", () => {
  test.each([SITE, "http://localhost:3300"])("saveCanonical admits only safe site addresses before conversion (%s)", async (siteUrl) => {
    const f = await fixture(siteUrl)
    const configuredSiteUrl = await f.owner.query(api.cms.menus.getConfiguredSiteUrl, {})
    expect(configuredSiteUrl).toBe(siteUrl)
    await f.save(nav({ type: "external", url: `${siteUrl}/our-story` }))
    expect((await f.load())!.nav[0]!.target).toEqual({ type: "internal", pageId: f.pageId })
    for (const url of [
      siteUrl.replace(":3300", ":3301").replace("store.example.com", "store.example.com:444") + "/our-story",
      "http://other.localhost:3300/our-story",
      siteUrl.replace("://", "://user:pass@") + "/our-story",
      `${siteUrl}/a b`, `${siteUrl}/a\\b`, `${siteUrl}/a\nb`,
      "javascript:void(0)", "JaVaScRiPt:console.log(1)", "  javascript:console.log(1)",
      "java\tscript:console.log(1)", "javascript%3Aconsole.log(1)", "data:text/html,<b>x</b>",
      "vbscript:x", "<script>console.log(1)</script>", '"><img src=x onerror=console.log(1)>',
      "//evil.example", String.raw`/\evil.example`, "https://user:pass@evil.example",
    ]) {
      await expect(f.save(nav({ type: "external", url })), url).rejects.toThrow()
      expect((await f.load())!.nav[0]!.target).toEqual({ type: "internal", pageId: f.pageId })
    }
    for (const url of [`${siteUrl}/missing`, "https://other.example.com/our-story"]) {
      const target = { type: "external" as const, url }
      await f.save(nav(target))
      expect((await f.load())!.nav[0]!.target).toEqual(target)
      expect(() => validateCanonicalMenuForLocale(nav(target), "en", configuredSiteUrl)).not.toThrow()
      expect((await f.t.query(internal.menuCanonicalCutover.verifyNarrowed, {})).ok).toBe(true)
    }
    // A localized override remains an authored URL, including on a local site.
    const localized = nav({ type: "external", url: `${siteUrl}/missing`, localizedUrls: { fr: `${siteUrl}/our-story` } })
    await f.save(nav({ type: "external", url: `${siteUrl}/missing` }))
    await f.save(localized, "fr")
    const changed = nav({ type: "external", url: `${siteUrl}/our-story`, localizedUrls: { fr: `${siteUrl}/our-story` } })
    await f.save(changed)
    expect((await f.load())!.nav[0]!.target).toEqual(changed[0]!.target)
  })

  test("admin menu origin and saveCanonical share the Convex SITE_URL fallback", async () => {
    const siteUrl = "http://localhost:3300"
    const f = await fixture("")
    vi.stubEnv("SITE_URL", siteUrl)
    const config = await f.owner.query(api.cms.settings.getSiteConfig, {})
    expect(config.siteUrl).toBe("")
    expect(config).not.toHaveProperty("configuredSiteUrl")
    expect(await f.owner.query(api.cms.menus.getConfiguredSiteUrl, {})).toBe(siteUrl)
    await f.save(nav({ type: "external", url: `${siteUrl}/our-story` }))
    expect((await f.load())!.nav[0]!.target).toEqual({ type: "internal", pageId: f.pageId })
  })

  test.each(["internal", "unchanged", "locale", "localized"] as const)(
    "B21 conversion performs no reads for %s saves", async (kind) => {
      const query = vi.fn(() => { throw new Error("Unexpected conversion read") })
      const ctx = { db: { query } } as unknown as QueryCtx
      const external = nav({ type: "external", url: `${SITE}/our-story` })
      const next = kind === "internal"
        ? nav({ type: "internal", pageId: "page" as Id<"pages"> })
        : kind === "localized"
          ? nav({ type: "external", url: `${SITE}/our-story`, localizedUrls: { fr: `${SITE}/fr/notre-histoire` } })
          : external
      const previous = kind === "unchanged" ? external : []
      expect(await convertTypedMenuAddresses(ctx, previous, next, kind === "locale" ? "fr" : "en", { defaultLocale: "en" })).toBe(next)
      expect(query).not.toHaveBeenCalled()
    }
  )

  test.each(["/our-story", "/"])("default menu save converts %s and refreshes references", async (path) => {
    const f = await fixture()
    await f.save(nav({ type: "external", url: `${SITE}${path}`, openInNewTab: true }))
    const pageId = path === "/" ? f.settings.homePageId : f.pageId
    expect((await f.load())!.nav[0]!.target).toEqual({ type: "internal", pageId })
    expect(await f.t.run((ctx) => ctx.db.query("menuReferences").take(10)))
      .toMatchObject([{ targetId: pageId }])
  })

  test.each([
    `${SITE}/fr/notre-histoire`, "https://other.example.com/our-story",
    `${SITE}/our-story?q=1`, `${SITE}/our-story#x`, `${SITE}/missing`,
  ])("keeps intentional or unmatched menu address %s", async (url) => {
    const f = await fixture()
    const target = { type: "external" as const, url }
    await f.save(nav(target))
    expect((await f.load())!.nav[0]!.target).toEqual(target)
  })

  test("empty saved siteUrl uses SITE_URL", async () => {
    const f = await fixture()
    vi.stubEnv("SITE_URL", SITE)
    await f.t.run((ctx) => ctx.db.patch("siteSettings", f.settings._id, { siteUrl: "" }))
    await f.save(nav({ type: "external", url: `${SITE}/our-story` }))
    expect((await f.load())!.nav[0]!.target).toEqual({ type: "internal", pageId: f.pageId })
  })

  test("unchanged targets, locale edits and localized addresses do not convert", async () => {
    const f = await fixture()
    const original = nav({ type: "external", url: `${SITE}/our-story` })
    await f.t.run(async (ctx) => {
      const menu = await ctx.db.query("menus").withIndex("by_slug", (q) => q.eq("slug", "primary")).first()
      if (menu) await ctx.db.patch("menus", menu._id, { nav: original })
      else await ctx.db.insert("menus", { slug: "primary", nav: original, updatedAt: 1 })
    })
    await f.save(original)
    await f.save(original, "fr")
    expect((await f.load())!.nav).toEqual(original)
    const localized = nav({ type: "external", url: `${SITE}/our-story`, localizedUrls: { fr: "https://partner.example.com/fr" } })
    // A French save owns the new override; default-language saves preserve it.
    await f.save(localized, "fr")
    const changed = structuredClone(localized)
    changed[0]!.target = { type: "external", url: `${SITE}/`, localizedUrls: { fr: "https://partner.example.com/fr" } }
    await f.save(changed)
    expect((await f.load())!.nav[0]!.target?.type).toBe("external")
  })

  test("moving an unchanged link does not convert its typed address", async () => {
    const f = await fixture()
    const link = { id: "story-link", label: { en: "Story" }, target: { type: "external" as const, url: `${SITE}/our-story` } }
    const tree: NavItem[] = [{ id: "root", label: { en: "Root" }, panel: {
      layout: "columns", columns: [
        { id: "left", sections: [{ id: "group", kind: "linkGroup", links: [link] }] },
        { id: "right", sections: [] },
      ],
    } }]
    await f.t.run(async (ctx) => {
      const menu = await ctx.db.query("menus").withIndex("by_slug", (q) => q.eq("slug", "primary")).first()
      if (menu) await ctx.db.patch("menus", menu._id, { nav: tree })
      else await ctx.db.insert("menus", { slug: "primary", nav: tree, updatedAt: 1 })
    })
    const panel = tree[0]!.panel
    if (!panel || !("layout" in panel)) throw new Error("Expected column panel")
    panel.columns[1]!.sections = panel.columns[0]!.sections
    panel.columns[0]!.sections = []
    await f.save(tree)
    expect(walkCanonicalMenuTargets((await f.load())!.nav)).toEqual([])
  })

  test.each(["legacy", "columns"])("converts every %s target position, including footer links", async (layout) => {
    const f = await fixture()
    const target: Target = { type: "external", url: `${SITE}/our-story` }
    const tree: NavItem[] = [{ id: "root", label: { en: "Root" }, target, panel: {
      layout: "columns", columns: [{ id: "column", sections: [
        { id: "group", kind: "linkGroup", links: [{ id: "link", label: { en: "Link" }, target }] },
        { id: "feature", kind: "featured", heading: { en: "Feature" }, link: { label: { en: "Open" }, target } },
        { id: "recent", kind: "dynamicList", source: { pageType: "landing-page", limit: 3 }, seeAll: { label: { en: "All" }, target } },
      ] }], footer: { sections: [{ id: "footer", kind: "linkGroup", links: [{ id: "footer-link", label: { en: "Footer" }, target }] }] },
    } }]
    if (layout === "legacy") {
      const panel = tree[0]!.panel
      if (!panel || !("layout" in panel)) throw new Error("Expected column panel")
      tree[0]!.panel = {
        columns: 1,
        sections: panel.columns[0]!.sections.map((section) => {
          if (section.kind !== "featured") return section
          const { link: _link, ...card } = section
          void _link
          return { ...card, target }
        }),
        footer: panel.footer,
      }
    }
    await f.save(tree)
    const converted = (await f.load())!.nav
    expect(walkCanonicalMenuTargets(converted)).toHaveLength(5)
    mapCanonicalMenuTargets(converted, (value) => { expect(value).toEqual({ type: "internal", pageId: f.pageId }); return value })
  })

  test.each([
    ["en", "/our-story"], ["fr", "/notre-histoire"],
  ])("redirect %s %s stores a page identity", async (locale, path) => {
    const f = await fixture()
    const id = await f.create(path, locale)
    const row = (await f.t.run((ctx) => ctx.db.get("redirects", id)))!
    expect(row.toPageId).toBe(f.pageId)
    expect(row.toPath).toBeUndefined()
  })

  test.each([`${SITE}/our-story`, `${SITE}/fr/notre-histoire?q=1`, `${SITE}/fr/notre-histoire#x`, "https://other.example.com/fr/notre-histoire"])("refuses absolute redirect destination %s", async (path) => {
    const f = await fixture()
    await expect(f.create(path, "fr")).rejects.toMatchObject({ data: { code: "REDIRECT_DESTINATION_EXTERNAL" } })
  })

  test.each(["/our-story?q=1", "/our-story#x", "/missing"])("refuses a non-page site-path destination %s", async (path) => {
    const f = await fixture()
    // B77, owner-approved prototype v3 (2026-11-25): only published pages are admitted.
    await expect(f.create(path)).rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    expect(await f.t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual([])
  })

  test("conversion cannot save a self redirect onto a published source", async () => {
    const f = await fixture()
    await expect(f.create("/our-story", "en", "/our-story"))
      .rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_PUBLISHED" } })
    expect(await f.t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual([])
    // Direct insert represents a legacy literal chain that B77 admission now refuses.
    await f.t.run((ctx) => ctx.db.insert("redirects", {
      fromPath: "/a", toPath: "/missing", locale: "en", statusCode: 301,
      createdAt: 1, updatedAt: 1,
    }))
    const before = await f.t.run((ctx) => ctx.db.query("redirects").take(10))
    // B77, owner-approved prototype v3 (2026-11-25): refuse before the loop walk.
    await expect(f.create("/a", "en", "/missing"))
      .rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    expect(await f.t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual(before)
  })

  test.each([["en", "/our-story"], ["fr", "/notre-histoire"], ["en", "/"], ["fr", "/"]])("refuses the published %s source %s without writes", async (locale, path) => {
    const f = await fixture()
    const before = await f.t.run((ctx) => ctx.db.query("redirects").take(10))
    await expect(f.create("/free", locale, path)).rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_PUBLISHED" } })
    expect(await f.t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual(before)
  })

  test("held history is reserved, never converted; released history and free sources work", async () => {
    const f = await fixture()
    const id = await f.t.run(async (ctx) => {
      const current = (await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
      return ctx.db.insert("pageHistoricalLocaleRoutes", { pageId: f.pageId, locale: "en", fromPath: "/former", createdFromSnapshotId: current.currentSnapshotId!, createdAt: 1 })
    })
    expect(await f.t.run((ctx) => matchPublishedPageAddress(ctx, { locale: "en", path: "/former" }))).toBeNull()
    await expect(f.create("/free", "en", "/former")).rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_RESERVED" } })
    await f.t.run((ctx) => ctx.db.patch("pageHistoricalLocaleRoutes", id, { releasedAt: 2 }))
    await expect(f.create("/our-story", "en", "/former")).resolves.toBeDefined()
  })

  test("legacy authority refuses new literal destinations but still resolves stored rows", async () => {
    const f = await fixture()
    await f.t.run(async (ctx) => {
      const cutover = (await ctx.db.query("pagePublicationCutover").first())!
      await ctx.db.patch("pagePublicationCutover", cutover._id, { phase: "legacy" })
    })
    // B77, owner-approved prototype v3 (2026-11-25): legacy authority cannot admit new non-pages.
    await expect(f.create("/missing", "en", "/our-story"))
      .rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    expect(await f.t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual([])
    // Direct insert preserves resolver coverage for pre-admission legacy rows.
    const id = await f.t.run((ctx) => ctx.db.insert("redirects", {
      fromPath: "/our-story", toPath: "/missing", locale: "en", statusCode: 301,
      createdAt: 1, updatedAt: 1,
    }))
    expect(await f.t.run((ctx) => ctx.db.get("redirects", id))).toMatchObject({ fromPath: "/our-story", toPath: "/missing" })
    const { languageVersion } = await f.t.query(api.cms.settings.getSiteConfig, {})
    await expect(f.t.query(api.cms.redirects.resolve, {
      path: "/our-story", locale: "en", languageVersion,
    })).resolves.toEqual({ destination: "/missing", statusCode: 301 })
  })
})
