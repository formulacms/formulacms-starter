/// <reference types="vite/client" />

import { describe, expect, test, vi } from "vitest"
import { ConvexError } from "convex/values"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { enableRedirectsForTest } from "../redirectsTestHelpers"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import * as freshness from "./lib/language/freshness"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = {
  subject: "redirect-loop-owner",
  tokenIdentifier: "redirect-loop-owner",
  email: "redirect-loop-owner@example.com",
}
const SITE_URL = "https://example.test"

async function setup(publicationAuthority?: "legacy") {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority })
  const owner = t.withIdentity(OWNER)
  await enableRedirectsForTest(owner)
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Redirect tests",
    siteUrl: SITE_URL,
    defaultLocale: "en",
    enabledLocales: ["en", "fr"],
    updatedAt: 1,
  }))
  return { t, owner }
}

type App = Awaited<ReturnType<typeof setup>>
type Rule = {
  fromPath: string
  toPath?: string
  toPageId?: Id<"pages">
  locale?: string
  statusCode?: 301 | 302
}

function create(app: App, rule: Rule) {
  return app.owner.mutation(api.cms.redirects.create, { statusCode: 301, ...rule, locale: rule.locale ?? "en" })
}

// Direct writes represent already-stored bad rules, not a new mutation API.
async function seedRules({ t }: App, rules: Rule[]) {
  await t.run(async (ctx) => {
    for (const rule of rules) {
      await ctx.db.insert("redirects", {
        statusCode: 301,
        ...rule,
        createdAt: 1,
        updatedAt: 1,
      })
    }
  })
}

// B77, owner-approved prototype v3 (2026-11-25): non-page targets refuse before the loop walk.
async function expectRefusal(app: App, rule: Rule, code = "REDIRECT_TARGET_UNAVAILABLE") {
  const rows = () => app.t.run((ctx) => ctx.db.query("redirects").take(100))
  const before = await rows()
  const recordPublicChange = vi.spyOn(freshness, "recordPublicChange")
  try {
    const error: unknown = await create(app, rule).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(ConvexError)
    expect(error).toMatchObject({ data: { code } })
    const after = await rows()
    expect(after).toHaveLength(before.length)
    expect(after).toEqual(before)
    expect(recordPublicChange).not.toHaveBeenCalled()
  } finally {
    recordPublicChange.mockRestore()
  }
}

async function publishDestination({ owner }: App, slug: string, locale: string) {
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

function seedPage({ t }: App) {
  return t.run((ctx) => ctx.db.insert("pages", {
    pageType: "page",
    slug: "a",
    status: "published",
    content: { en: { title: "A", blocks: [] } },
    createdAt: 1,
    updatedAt: 1,
  }))
}

describe("redirect admission with legacy loop fixtures", () => {
  test.each([
    ["en", 2], ["en", 3], ["fr", 2], ["fr", 3],
  ] as const)("admission refuses a non-page target closing a %s %i-hop legacy loop", async (locale, hops) => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/a", toPath: "/b", locale }])
    if (hops === 3) {
      await seedRules(app, [{ fromPath: "/b", toPath: "/c", locale }])
    }
    await expectRefusal(app, {
      fromPath: hops === 2 ? "/b" : "/c", toPath: "/a", locale,
    })
  })

  test("allows the same paths in different languages", async () => {
    const app = await setup()
    await publishDestination(app, "b", "en")
    await publishDestination(app, "a", "fr")
    await create(app, { fromPath: "/a", toPath: "/b", locale: "en" })
    await expect(create(app, {
      fromPath: "/b", toPath: "/a", locale: "fr",
    })).resolves.toBeDefined()
  })

  test("admission refuses a non-page target entering an existing loop", async () => {
    const app = await setup()
    await seedRules(app, [
      { fromPath: "/b", toPath: "/c", locale: "en" },
      { fromPath: "/c", toPath: "/b", locale: "en" },
    ])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "en" })
  })

  test("a stored legacy chain still resolves each single hop", async () => {
    const app = await setup()
    await seedRules(app, [
      { fromPath: "/a", toPath: "/b", locale: "en" },
      { fromPath: "/b", toPath: "/c", locale: "en", statusCode: 302 },
    ])
    for (const [path, destination, statusCode] of [
      ["/a", "/b", 301], ["/b", "/c", 302],
    ] as const) {
      await expect(app.t.query(api.cms.redirects.resolve, {
        path, locale: "en", languageVersion: 0,
      })).resolves.toEqual({ destination, statusCode })
    }
  })

  test.each(["en", "fr"])("refuses normalized same paths with %s", async (locale) => {
    const app = await setup()
    await expectRefusal(app, {
      fromPath: "/a/", toPath: "/a", locale,
    })
  })

  test("refuses query, hash and trailing slash targets before walking a legacy chain", async () => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/b", toPath: "/a", locale: "en" }])
    await expectRefusal(app, {
      fromPath: "/a", toPath: "/b/?x=1#details", locale: "en",
    })
  })

  test("refuses a non-page repeated-slash target before walking a legacy chain", async () => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/news/b", toPath: "/a", locale: "en" }])
    await expectRefusal(app, {
      fromPath: "/a", toPath: "/news//b", locale: "en",
    })
  })

  test("refuses an absolute cross-language destination", async () => {
    const app = await setup()
    await expectRefusal(app, {
      fromPath: "/b", toPath: `${SITE_URL}/a`, locale: "fr",
    }, "REDIRECT_DESTINATION_EXTERNAL")
  })

  test.each([`${SITE_URL}/a`, "//example.test/a"])(
    "refuses same-site absolute destination %s", async (toPath) => {
      const app = await setup()
      await expectRefusal(app, {
        fromPath: "/b", toPath, locale: "en",
      }, "REDIRECT_DESTINATION_EXTERNAL")
    }
  )

  test("refuses a new non-page target while withholding a legacy external destination", async () => {
    const app = await setup()
    await seedRules(app, [{
      fromPath: "/b", toPath: "https://other.test/a", locale: "en",
    }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "en" })
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/b", locale: "en", languageVersion: 0,
    })).resolves.toBeNull()
  })

  test.each(["en", "fr"])("refuses protocol-relative destinations in %s", async (locale) => {
    const app = await setup()
    for (const toPath of ["//other.test/a", "//example.test/b"]) {
      await expectRefusal(app, {
        fromPath: "/a", toPath, locale,
      }, "REDIRECT_DESTINATION_EXTERNAL")
    }
  })

  test("a malformed site URL never permits an absolute destination", async () => {
    const app = await setup()
    await app.t.run(async (ctx) => {
      const settings = await ctx.db.query("siteSettings").first()
      await ctx.db.patch("siteSettings", settings!._id, { siteUrl: "not a URL" })
    })
    await expectRefusal(app, {
      fromPath: "/b", toPath: `${SITE_URL}/a`, locale: "en",
    }, "REDIRECT_DESTINATION_EXTERNAL")
  })

  test("a stored toPageId does not make its redirect source an admissible destination", async () => {
    const app = await setup()
    const toPageId = await seedPage(app)
    await seedRules(app, [{ fromPath: "/b", toPageId, locale: "en" }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "en" })
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/b", locale: "en", languageVersion: 0,
    })).resolves.toBeNull()
  })

  test("legacy page destinations remain inadmissible for new rules", async () => {
    const app = await setup("legacy")
    const toPageId = await seedPage(app)
    await seedRules(app, [{ fromPath: "/b", toPageId, locale: "en" }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "en" })
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/b", locale: "en", languageVersion: 0,
    })).resolves.toEqual({ destination: "/a", statusCode: 301 })
  })

  test("a missing legacy page cannot admit a new rule", async () => {
    const app = await setup("legacy")
    const toPageId = await seedPage(app)
    await app.t.run((ctx) => ctx.db.delete("pages", toPageId))
    await seedRules(app, [{ fromPath: "/b", toPageId, locale: "en" }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "en" })
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/b", locale: "en", languageVersion: 0,
    })).resolves.toBeNull()
  })

  test.each(["en", "fr"])("refuses an unscoped proposal before walking a loop in %s", async (locale) => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/b", toPath: "/a", locale }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "" }, "REDIRECT_LOCALE_REQUIRED")
  })

  test("an unscoped stored start still blocks a duplicate scoped path", async () => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/a", toPath: "/safe" }])
    await publishDestination(app, "target", "fr")
    await expect(create(app, { fromPath: "/a", toPath: "/target", locale: "fr" })).rejects.toThrow("REDIRECT_EXISTS")
  })

  test("duplicate checking retains the exact-language rule", async () => {
    const app = await setup()
    await seedRules(app, [{ fromPath: "/a", toPath: "/safe", locale: "en" }])
    await seedRules(app, [{ fromPath: "/b", toPath: "/a", locale: "en" }])
    await publishDestination(app, "target", "en")
    await expect(create(app, { fromPath: "/a", toPath: "/target", locale: "en" })).rejects.toThrow("REDIRECT_EXISTS")
  })

  test("admission refuses non-page targets; legacy resolution retains the unscoped fallback", async () => {
    const app = await setup("legacy")
    await seedRules(app, [{ fromPath: "/b", toPath: "/a" }])
    await expectRefusal(app, { fromPath: "/a", toPath: "/b", locale: "fr" })
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/b", locale: "fr", languageVersion: 0,
    })).resolves.toEqual({ destination: "/fr/a", statusCode: 301 })
  })

  test("refuses a same-site absolute address even when a French rule would end the walk", async () => {
    const app = await setup("legacy")
    await seedRules(app, [{ fromPath: "/a", toPath: "/safe", locale: "fr" }])
    await expectRefusal(app, {
      fromPath: "/a", toPath: `${SITE_URL}/fr/a`,
    }, "REDIRECT_DESTINATION_EXTERNAL")
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/a", locale: "fr", languageVersion: 0,
    })).resolves.toEqual({ destination: "/fr/safe", statusCode: 301 })
  })

  test.each([32, 33])("admission refuses a non-page target before the %i-hop boundary; legacy hops still resolve", async (hops) => {
    const app = await setup()
    await seedRules(app, Array.from({ length: hops - 1 }, (_, i) => ({
      fromPath: `/hop-${i + 1}`, toPath: `/hop-${i + 2}`, locale: "en",
    })))
    const rule = { fromPath: "/hop-0", toPath: "/hop-1", locale: "en" }
    await expectRefusal(app, rule)
    await expect(app.t.query(api.cms.redirects.resolve, {
      path: "/hop-1", locale: "en", languageVersion: 0,
    })).resolves.toEqual({ destination: "/hop-2", statusCode: 301 })
  })
})
