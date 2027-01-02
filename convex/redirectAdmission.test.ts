/// <reference types="vite/client" />
import { describe, expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { enableRedirectsForTest } from "../redirectsTestHelpers"
import { api } from "./_generated/api"
import schema from "./schema"
import { readCurrentSnapshotProjection } from "./lib/publishing/snapshots"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "redirect-admission-owner", tokenIdentifier: "redirect-admission-owner" }
async function fixture() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, {
    siteName: "Redirect admission", timezone: "UTC", defaultLocale: "en",
  })
  await enableRedirectsForTest(owner)
  return { t, owner }
}
// Home is a published picker destination in every enabled language.
const rule = { fromPath: "/old", toPath: "/", statusCode: 301 as const }

async function publishedPage(owner: Awaited<ReturnType<typeof fixture>>["owner"], slug: string, locale = "en") {
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug, title: slug,
    defaultLocale: "en", content: { en: { title: slug, blocks: [] }, ...(locale !== "en" ? { [locale]: { title: slug, blocks: [] } } : {}) },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale, expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  return pageId
}

const hostilePastedRedirectAddresses = [
  "javascript:void(0)",
  "JaVaScRiPt:console.log(1)",
  "  javascript:console.log(1)",
  "java\tscript:console.log(1)",
  "javascript%3Aconsole.log(1)",
  "data:text/html,<b>x</b>",
  "vbscript:x",
  "<script>console.log(1)</script>",
  '"><img src=x onerror=console.log(1)>',
  "//evil.example",
  String.raw`/\evil.example`,
  "https://user:pass@evil.example",
]

describe("hostile pasted redirect addresses", () => {
  test.each([
    ...hostilePastedRedirectAddresses,
    "/old-page?campaign=legacy",
    "/old-page#details",
    "/old-page'",
    "/old-page[details]",
    "/old-page\n",
  ])(
    "pasted source %j refuses with REDIRECT_SOURCE_INVALID and writes nothing",
    async (fromPath) => {
      const { t, owner } = await fixture()
      await owner.mutation(api.cms.redirects.create, { ...rule, locale: "en" })
      const effects = () => t.run(async (ctx) => ({
        redirects: await ctx.db.query("redirects").take(10),
        freshness: await ctx.db.query("siteLanguageFreshness").take(10),
        // Scheduler lifecycle transitions are independent of rejected writes.
        scheduled: (await ctx.db.system.query("_scheduled_functions").take(20))
          .map(({ _id, name, args }) => ({ _id, name, args })),
      }))
      const before = await effects()
      await expect(owner.mutation(api.cms.redirects.create, {
        ...rule, fromPath, locale: "en",
      })).rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_INVALID" } })
      expect(await effects()).toEqual(before)
    }
  )

  test.each(hostilePastedRedirectAddresses)(
    "pasted destination %j refuses with REDIRECT_DESTINATION_EXTERNAL and writes nothing",
    async (toPath) => {
      const { t, owner } = await fixture()
      await owner.mutation(api.cms.redirects.create, { ...rule, locale: "en" })
      const effects = () => t.run(async (ctx) => ({
        redirects: await ctx.db.query("redirects").take(10),
        freshness: await ctx.db.query("siteLanguageFreshness").take(10),
        // Scheduler lifecycle transitions are independent of rejected writes.
        scheduled: (await ctx.db.system.query("_scheduled_functions").take(20))
          .map(({ _id, name, args }) => ({ _id, name, args })),
      }))
      const before = await effects()
      await expect(owner.mutation(api.cms.redirects.create, {
        ...rule, fromPath: "/another-old", toPath, locale: "en",
      })).rejects.toMatchObject({ data: { code: "REDIRECT_DESTINATION_EXTERNAL" } })
      expect(await effects()).toEqual(before)
    }
  )

  test.each([
    " /pasted", "/pasted ", "/paste d", "/paste\td", "/paste\nd",
    "/paste\u0000d", "/paste\u007fd", "/paste\u0085d", '/paste"d', "/<script>x</script>", "/paste\\d",
  ])("refuses unsafe path characters without trimming or repairing %j", async (path) => {
    const { t, owner } = await fixture()
    const before = await t.run((ctx) => ctx.db.query("redirects").take(10))
    for (const field of ["fromPath", "toPath"] as const) {
      await expect(owner.mutation(api.cms.redirects.create, {
        ...rule, [field]: path, locale: "en",
      })).rejects.toMatchObject({ data: { code: field === "fromPath"
        ? "REDIRECT_SOURCE_INVALID" : "REDIRECT_DESTINATION_EXTERNAL" } })
      expect(await t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual(before)
    }
  })

  test("keeps existing trailing-slash canonicalization for safe site paths", async () => {
    const { t, owner } = await fixture()
    const toPageId = await publishedPage(owner, "pasted-new")
    const id = await owner.mutation(api.cms.redirects.create, {
      fromPath: "/pasted-old/", toPath: "/pasted-new/", locale: "en", statusCode: 301,
    })
    expect(await t.run((ctx) => ctx.db.get("redirects", id))).toMatchObject({
      fromPath: "/pasted-old", toPageId,
    })
  })
})

describe("public language prefixes in owner redirect input", () => {
  test.each([
    ["fr", "/fr/x", "/x"], ["fr", "/fr/fr/x", "/fr/x"],
    ["en", "/en/x", "/x"], ["fr", "/x", "/x"],
    ["fr", "/fr/x/", "/x"], ["en", "/en/x/", "/x"],
    ["en", "/frx", "/frx"], ["en", "/fresh", "/fresh"],
    ["en", "/nl/x", "/nl/x"], ["fr", "/enough", "/enough"],
    ["en", "/nl", "/nl"],
  ])("%s source %s stores %s", async (locale, fromPath, stored) => {
    const { t, owner } = await multilingualFixture()
    const id = await owner.mutation(api.cms.redirects.create, { ...rule, locale, fromPath })
    expect(await t.run((ctx) => ctx.db.get("redirects", id))).toMatchObject({ fromPath: stored, locale })
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale, fromPath }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_EXISTS" } })
  })

  test.each([
    ["en", "/fr"], ["en", "/fr/"], ["en", "/fr/x"],
    ["fr", "/en"], ["fr", "/en/"], ["fr", "/en/x"],
  ])("%s refuses another enabled language's source %s without effects", async (locale, fromPath) => {
    const { t, owner } = await multilingualFixture()
    const effects = () => t.run(async (ctx) => ({
      redirects: await ctx.db.query("redirects").take(10),
      freshness: await ctx.db.query("siteLanguageFreshness").take(10),
    }))
    const before = await effects()
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale, fromPath }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_INVALID" } })
    expect(await effects()).toEqual(before)
  })

  test.each(["/fr", "/fr/x"])("disabled language prefix %s stays an ordinary EN source", async (fromPath) => {
    const { t, owner } = await fixture()
    const id = await owner.mutation(api.cms.redirects.create, { ...rule, locale: "en", fromPath })
    expect(await t.run((ctx) => ctx.db.get("redirects", id))).toMatchObject({ fromPath, locale: "en" })
  })

  test.each(["/fr/notre-histoire", "/fr/notre-histoire/"])("published source %s is refused after stripping", async (fromPath) => {
    const { owner } = await multilingualFixture()
    await publishedPage(owner, "notre-histoire", "fr")
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale: "fr", fromPath }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_PUBLISHED" } })
  })

  test.each(["/fr//evil.example", "/fr/unsafe path", "/fr/x?query", "/fr/x#fragment"])("prefixed malformed source %s is still refused", async (fromPath) => {
    const { owner } = await multilingualFixture()
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale: "fr", fromPath }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_SOURCE_INVALID" } })
  })

  test("a rule created from /fr/services-2 resolves the proxy's locale-relative lookup", async () => {
    const { t, owner } = await multilingualFixture()
    const toPageId = await publishedPage(owner, "notre-histoire", "fr")
    await owner.mutation(api.cms.redirects.create, { fromPath: "/fr/services-2", locale: "fr", toPageId, statusCode: 301 })
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.listActiveKeys, { languageVersion }))
      .toEqual([{ fromPath: "/services-2", locale: "fr" }])
    expect(await t.query(api.cms.redirects.resolve, { path: "/services-2", locale: "fr", languageVersion }))
      .toEqual({ destination: "/fr/notre-histoire", statusCode: 301 })
    expect(await t.query(api.cms.redirects.resolve, { path: "/fr/services-2", locale: "fr", languageVersion })).toBeNull()
  })
})

describe("typed redirect destinations must be published pages", () => {
  test.each(["/no-such-page", "/draft", "/fr/draft"])("refuses unmatched destination %s without writes", async (toPath) => {
    const { t, owner } = await fixture()
    await owner.mutation(api.cms.pages.create, { pageType: "page", status: "draft", slug: "draft", title: "Draft", defaultLocale: "en" })
    const before = await t.run((ctx) => ctx.db.query("redirects").take(10))
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, toPath, locale: "en" }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    expect(await t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual(before)
  })

  test("a published typed destination stores its page identity; withdrawal withholds resolution", async () => {
    const { t, owner } = await fixture()
    const toPageId = await publishedPage(owner, "destination")
    const id = await owner.mutation(api.cms.redirects.create, { ...rule, toPath: "/destination", locale: "en" })
    const row = await t.run((ctx) => ctx.db.get("redirects", id))
    expect(row).toMatchObject({ toPageId })
    expect(row?.toPath).toBeUndefined()
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.resolve, { path: "/old", locale: "en", languageVersion }))
      .toEqual({ destination: "/destination", statusCode: 301 })
    const state = await t.run((ctx) => readCurrentSnapshotProjection(ctx, toPageId, "en"))
    await owner.mutation(api.cms.publication.withdrawLocale, {
      pageId: toPageId, locale: "en", expectedPublicGeneration: 1,
      expectedSnapshotId: state!.snapshotId, expectedLifecycleGeneration: 1,
    })
    expect(await t.query(api.cms.redirects.resolve, { path: "/old", locale: "en", languageVersion })).toBeNull()
  })
})

async function multilingualFixture() {
  const result = await fixture()
  const { owner } = result
  const changes = [{ moduleId: "multilingual", enabled: true }]
  const preview = await owner.query(api.cms.modules.preview, { changes })
  await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
  const { commandTokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
  await owner.mutation(api.cms.multilingual.addSiteLanguage, {
    locale: "fr", expectedSettingsUpdatedAt: commandTokens.settingsUpdatedAt!,
    expectedModuleConfigurationVersion: commandTokens.moduleConfigurationVersion,
    expectedAuthorityVersion: commandTokens.authorityVersion,
  })
  const { homePageId } = await owner.query(api.cms.settings.getSiteConfig, {})
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId: homePageId!, locale: "fr", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  return result
}

const homeSources = ["/", "/fr", "/fr/", "/en", "/en/", "/FR", "/FR/"]
const homeSourceCases = homeSources.flatMap((fromPath) =>
  ["en", "fr"].map((locale) => ({ fromPath, locale }))
)

describe("home addresses are never redirect sources", () => {
  test.each(homeSourceCases)("refuses $fromPath in rule language $locale", async ({ fromPath, locale }) => {
    const { t, owner } = await multilingualFixture()
    const foreignPrefix = locale === "en" ? /^\/fr(?:\/|$)/.test(fromPath) : /^\/en(?:\/|$)/.test(fromPath)
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, fromPath, locale }))
      .rejects.toMatchObject({ data: { code: foreignPrefix ? "REDIRECT_SOURCE_INVALID" : "REDIRECT_SOURCE_PUBLISHED" } })
    expect(await t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual([])
  })

  test.each(homeSourceCases)("ignores legacy source $fromPath in rule language $locale", async ({ fromPath, locale }) => {
    const { t } = await multilingualFixture()
    await t.run((ctx) => ctx.db.insert("redirects", {
      ...rule, fromPath, locale, createdAt: 1, updatedAt: 1,
    }))
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.resolve, {
      path: fromPath, locale, languageVersion,
    })).toBeNull()
  })

  test.each(["/fr-story", "/english"])("allows non-root source %s", async (fromPath) => {
    const { owner } = await multilingualFixture()
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, fromPath, locale: "en" }))
      .resolves.toBeDefined()
  })

  test.each(["en", "fr"])("allows a home page destination in %s", async (locale) => {
    const { t, owner } = await multilingualFixture()
    const { homePageId, languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(homePageId).toBeDefined()
    await expect(owner.mutation(api.cms.redirects.create, {
      fromPath: rule.fromPath, toPageId: homePageId!, locale, statusCode: rule.statusCode,
    })).resolves.toBeDefined()
    expect(await t.query(api.cms.redirects.resolve, { path: rule.fromPath, locale, languageVersion }))
      .toEqual({ destination: locale === "en" ? "/" : "/fr", statusCode: rule.statusCode })
  })
})

const externalDestinations = [
  "https://example.com/a", "https://same.example/a", "http://example.com",
  "javascript:alert(1)", "data:text/html,code", "vbscript:msgbox(1)",
  "mailto:owner@example.com", "tel:+15555550123", "ftp://example.com",
  "custom:destination", "//evil.example/a", String.raw`/\evil.example/a`,
  String.raw`\\evil.example/a`, String.raw`\/evil.example/a`,
  "/\t/evil.example", "/\n/evil.example", " java\tscript:alert(1)",
]

describe("redirect admission matches the language-specific page picker", () => {
  test.each(externalDestinations)("refuses %j without changing stored rows", async (toPath) => {
    const { t, owner } = await fixture()
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("siteSettings").first())!
      await ctx.db.patch("siteSettings", settings._id, { siteUrl: "https://same.example" })
    })
    const before = await t.run((ctx) => ctx.db.query("redirects").take(10))
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, toPath, locale: "en" }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_DESTINATION_EXTERNAL" } })
    expect(await t.run((ctx) => ctx.db.query("redirects").take(10))).toEqual(before)
  })

  test.each(externalDestinations)("withholds legacy stored destination %j", async (toPath) => {
    const { t } = await fixture()
    await t.run((ctx) => ctx.db.insert("redirects", {
      ...rule, toPath, locale: "en", createdAt: 1, updatedAt: 1,
    }))
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.resolve, {
      path: rule.fromPath, locale: "en", languageVersion,
    })).toBeNull()
  })

  test("requires the language argument and rejects an empty selection", async () => {
    const { owner } = await fixture()
    await expect(owner.mutation(api.cms.redirects.create, rule as never)).rejects.toThrow()
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale: "" }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_LOCALE_REQUIRED" } })
  })

  test("rejects a disabled language and accepts an enabled language", async () => {
    const { owner } = await fixture()
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale: "fr" }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_LOCALE_DISABLED" } })
    await expect(owner.mutation(api.cms.redirects.create, { ...rule, locale: "en" })).resolves.toBeDefined()
  })

  test("requires a published snapshot in the rule's language", async () => {
    const { t, owner } = await fixture()
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "about", title: "About",
      defaultLocale: "en", content: { en: { title: "About", blocks: [] } },
    })
    const destination = { fromPath: "/old", toPageId: pageId, locale: "en", statusCode: 301 as const }
    await expect(owner.mutation(api.cms.redirects.create, destination))
      .rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    await owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    await expect(owner.mutation(api.cms.redirects.create, destination)).resolves.toBeDefined()
    // Activate a second language without publishing this page in it.
    const changes = [{ moduleId: "multilingual", enabled: true }]
    const preview = await owner.query(api.cms.modules.preview, { changes })
    await owner.mutation(api.cms.modules.commit, { changes, expectedConfigurationVersion: preview.configurationVersion })
    const { commandTokens } = await owner.query(api.cms.multilingual.getMultilingualState, {})
    await owner.mutation(api.cms.multilingual.addSiteLanguage, {
      locale: "fr", expectedSettingsUpdatedAt: commandTokens.settingsUpdatedAt!,
      expectedModuleConfigurationVersion: commandTokens.moduleConfigurationVersion,
      expectedAuthorityVersion: commandTokens.authorityVersion,
    })
    await expect(owner.mutation(api.cms.redirects.create, { ...destination, locale: "fr" }))
      .rejects.toMatchObject({ data: { code: "REDIRECT_TARGET_UNAVAILABLE" } })
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.listActiveKeys, { languageVersion })).toHaveLength(1)
  })

  test("snapshot keys omit stored rules without a language", async () => {
    const { t, owner } = await fixture()
    await t.run((ctx) => ctx.db.insert("redirects", {
      ...rule, createdAt: 1, updatedAt: 1,
    }))
    await owner.mutation(api.cms.redirects.create, { ...rule, fromPath: "/scoped", locale: "en" })
    const { languageVersion } = await t.query(api.cms.settings.getSiteConfig, {})
    expect(await t.query(api.cms.redirects.listActiveKeys, { languageVersion }))
      .toEqual([{ fromPath: "/scoped", locale: "en" }])
  })
})
