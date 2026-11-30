/// <reference types="vite/client" />

import { describe, expect, test } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { enableRedirectsForTest } from "../redirectsTestHelpers"
import { redirectRuleOrigin } from "./cms/redirects"
import schema from "./schema"

// M01a: explicit Redirects rule provenance. Every behavioral assertion drives
// the registered `cms.redirects` entry points; pre-provenance rows are written
// directly because no current entry point can produce one.
const modules = import.meta.glob("./**/*.ts")

const OWNER = {
  subject: "m01a-owner",
  tokenIdentifier: "m01a-owner",
  name: "M01a Owner",
  email: "m01a-owner@example.com",
}

function app() {
  return convexTest({ schema, modules, ownerIdentity: OWNER })
}

async function publishTarget(t: ReturnType<typeof app>, slug: string, locale = "en") {
  const owner = t.withIdentity(OWNER)
  const settings = await owner.run((ctx) => ctx.db.query("siteSettings").first())
  if (!settings?.homePageId) {
    const homePageId = await owner.mutation(api.cms.pages.create, {
      pageType: "landing-page", status: "draft", slug: "home", title: "Home",
      content: { en: { title: "Home", blocks: [] } },
    })
    await owner.run(async (ctx) => {
      if (settings) await ctx.db.patch("siteSettings", settings._id, { homePageId })
      else await ctx.db.insert("siteSettings", {
        siteName: "Redirect fixture", siteUrl: "", defaultLocale: "en",
        enabledLocales: ["en"], homePageId, updatedAt: 1,
      })
    })
  }
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "landing-page", status: "draft", slug, title: slug, defaultLocale: "en",
    content: { en: { title: slug, blocks: [] }, ...(locale === "fr" ? { fr: { title: slug, blocks: [] } } : {}) },
  })
  await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale, expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
}

describe("redirectRuleOrigin", () => {
  test("reads only the explicit origin field", () => {
    expect(redirectRuleOrigin({ origin: "manual" })).toBe("manual")
    expect(redirectRuleOrigin({})).toBe("unresolved")
    expect(redirectRuleOrigin({ origin: undefined })).toBe("unresolved")
  })
})

describe("cms.redirects provenance", () => {
  test("create stamps manual provenance whatever the path shape", async () => {
    const t = app()
    const owner = t.withIdentity(OWNER)
    await enableRedirectsForTest(owner)
    await t.run((ctx) => ctx.db.insert("siteSettings", {
      siteName: "Redirects", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], updatedAt: 1,
    }))

    await publishTarget(t, "nouvel-article", "fr")
    await publishTarget(t, "offer")

    // Shapes that could be mistaken for historical locale continuity (a
    // locale-prefixed retired slug, locale-scoped) are still manual rules.
    const ids = [
      await owner.mutation(api.cms.redirects.create, {
        fromPath: "/fr/ancien-article",
        toPath: "/nouvel-article",
        locale: "fr",
        statusCode: 301,
      }),
      await owner.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/promo",
        toPath: "/offer",
        statusCode: 302,
      }),
    ]

    const rows = await t.run((ctx) =>
      Promise.all(ids.map((id) => ctx.db.get("redirects", id)))
    )
    for (const row of rows) {
      expect(row?.origin).toBe("manual")
      expect(redirectRuleOrigin(row!)).toBe("manual")
    }
  })

  test("create does not accept caller-supplied provenance", async () => {
    const t = app()
    const owner = t.withIdentity(OWNER)
    await enableRedirectsForTest(owner)

    await expect(
      owner.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/spoofed",
        toPath: "/target",
        statusCode: 301,
        origin: "manual",
      } as never)
    ).rejects.toThrow()
    await expect(
      t.query(api.cms.redirects.listActiveKeys, { languageVersion: 0 })
    ).resolves.toEqual([])
  })

  test("pre-provenance rows are preserved and unresolved; only site paths are served", async () => {
    const t = app()
    const owner = t.withIdentity(OWNER)
    await enableRedirectsForTest(owner)

    // Neither row carries origin. One looks like a manual campaign rule, the
    // other like a retired slug; both must stay unresolved.
    const legacyIds = await t.run(async (ctx) => {
      const now = Date.now()
      return [
        await ctx.db.insert("redirects", {
          fromPath: "/campaign",
          locale: "en",
          toPath: "https://example.com/landing",
          statusCode: 302,
          createdAt: now,
          updatedAt: now,
        }),
        await ctx.db.insert("redirects", {
          fromPath: "/old-slug",
          locale: "en",
          toPath: "/new-slug",
          statusCode: 301,
          createdAt: now,
          updatedAt: now,
        }),
      ]
    })
    const before = await t.run((ctx) =>
      Promise.all(legacyIds.map((id) => ctx.db.get("redirects", id)))
    )

    await publishTarget(t, "elsewhere")
    await owner.mutation(api.cms.redirects.create, {
      fromPath: "/manual",
      toPath: "/elsewhere",
      statusCode: 301,
      locale: "en",
    })

    const after = await t.run((ctx) =>
      Promise.all(legacyIds.map((id) => ctx.db.get("redirects", id)))
    )
    expect(after).toEqual(before)
    for (const row of after) {
      expect(row).not.toBeNull()
      expect(row).not.toHaveProperty("origin")
      expect(redirectRuleOrigin(row!)).toBe("unresolved")
    }

    // B77 withholds external destinations regardless of provenance; rows stay intact.
    await expect(
      t.query(api.cms.redirects.resolve, {
        languageVersion: 0,
        path: "/campaign",
        locale: "en",
      })
    ).resolves.toBeNull()
    await expect(
      t.query(api.cms.redirects.resolve, {
        languageVersion: 0,
        path: "/old-slug",
        locale: "en",
      })
    ).resolves.toEqual({ destination: "/new-slug", statusCode: 301 })
    await expect(
      t.query(api.cms.redirects.resolve, {
        languageVersion: 0,
        path: "/manual",
        locale: "en",
      })
    ).resolves.toEqual({ destination: "/elsewhere", statusCode: 301 })
    const keys = await t.query(api.cms.redirects.listActiveKeys, {
      languageVersion: 0,
    })
    expect(keys.map((key) => key.fromPath).sort()).toEqual([
      "/campaign",
      "/manual",
      "/old-slug",
    ])
    const listed = (await owner.query(api.cms.redirects.listPaginated, { paginationOpts: { numItems: 500, cursor: null } })).page
    expect(listed.map((row) => row.fromPath)).toEqual([
      "/campaign",
      "/manual",
      "/old-slug",
    ])
  })

  test("duplicate protection and removal still cover unresolved rows", async () => {
    const t = app()
    const owner = t.withIdentity(OWNER)
    await enableRedirectsForTest(owner)

    const legacyId: Id<"redirects"> = await t.run(async (ctx) => {
      const now = Date.now()
      return await ctx.db.insert("redirects", {
        fromPath: "/retired",
        toPath: "/current",
        statusCode: 301,
        createdAt: now,
        updatedAt: now,
      })
    })

    await publishTarget(t, "other")
    await expect(
      owner.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/retired",
        toPath: "/other",
        statusCode: 302,
      })
    ).rejects.toThrow("A redirect from /retired for locale en already exists")
    await expect(t.run((ctx) => ctx.db.get("redirects", legacyId))).resolves.toMatchObject({
      toPath: "/current",
    })

    await owner.mutation(api.cms.redirects.remove, { id: legacyId })
    await expect(t.run((ctx) => ctx.db.get("redirects", legacyId))).resolves.toBeNull()
  })
})
