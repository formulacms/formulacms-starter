/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest"
import { ConvexError } from "convex/values"
import { createTranslator } from "next-intl"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { enableRedirectsForTest } from "../redirectsTestHelpers"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import {
  caughtErrorMessage,
  type CaughtErrorKey,
} from "@/lib/i18n/caught-error"

const modules = import.meta.glob("./**/*.ts")
const owner = {
  subject: "error-owner",
  tokenIdentifier: "error-owner",
  email: "owner@example.com",
}
function app() {
  const t = convexTest({ schema, modules, ownerIdentity: owner })
  rateLimiterTest.register(t)
  return t.withIdentity(owner)
}
async function assertTranslated(
  promise: Promise<unknown>,
  code: string,
  key: CaughtErrorKey,
  reason?: string
) {
  const error = await promise.then(
    () => {
      throw new Error("expected refusal")
    },
    (error) => error
  )
  expect(error).toBeInstanceOf(ConvexError)
  expect(error.data).toMatchObject({ code, ...(reason ? { reason } : {}) })
  for (const [locale, messages] of [
    ["en", en],
    ["fr", fr],
  ] as const) {
    const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
    expect(caughtErrorMessage(error, t, "fallback")).toBe(t(key))
  }
}

describe("registered media errors preserve stable codes through translated consumers", () => {
  it.each([
    ["not a URL", "invalid_url", "invalidUrl"],
    ["ftp://cdn.example.com/image.png", "forbidden_scheme", "urlScheme"],
    [
      "https://user:pass@cdn.example.com/image.png",
      "credentials",
      "urlCredentials",
    ],
    ["http://localhost/image.png", "local_hostname", "urlLocal"],
    ["http://127.0.0.1/image.png", "non_global_ip", "urlIp"],
  ] as const)("refuses %s without outbound IO", async (url, code, key) => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    try {
      await assertTranslated(
        app().action(api.cms.media.importFromUrl, { url }),
        code,
        key
      )
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it.each([
    [400, "image/png", "0", "MEDIA_FETCH_FAILED", "mediaFetchFailed"],
    [200, "text/plain", "0", "MEDIA_NOT_IMAGE", "mediaNotImage"],
    [200, "image/png", "10485761", "MEDIA_TOO_LARGE", "mediaTooLarge"],
  ] as const)(
    "translates remote validation %s %s",
    async (status, type, length, code, key) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(null, {
              status,
              headers: { "content-type": type, "content-length": length },
            })
        )
      )
      try {
        await assertTranslated(
          app().action(api.cms.media.importFromUrl, {
            url: "https://cdn.example.com/image.png",
          }),
          code,
          key
        )
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )
  it("translates the unchanged parser reason from the registered action", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Uint8Array(), {
            headers: { "content-type": "image/png" },
          })
      )
    )
    try {
      await assertTranslated(
        app().action(api.cms.media.importFromUrl, {
          url: "https://cdn.example.com/image.png",
        }),
        "INVALID_IMAGE_DIMENSIONS",
        "imageTruncated",
        "truncated"
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("translates empty folder validation", async () => {
    await assertTranslated(
      app().mutation(api.cms.media.createFolder, { name: " " }),
      "FOLDER_NAME_REQUIRED",
      "folderNameRequired"
    )
  })
  it("translates duplicate folder validation without changing the existing folder", async () => {
    const caller = app()
    await caller.mutation(api.cms.media.createFolder, { name: "images" })
    await assertTranslated(
      caller.mutation(api.cms.media.createFolder, { name: "images" }),
      "FOLDER_EXISTS",
      "folderExists"
    )
  })
})

describe("registered redirect owner validation", () => {
  // Owner, 2026-11-25: non-pages refuse before same-path/loop checks.
  it("translates missing destination", async () => {
    const caller = app()
    await enableRedirectsForTest(caller)
    await assertTranslated(
      caller.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/old",
        statusCode: 301,
      }),
      "REDIRECT_DESTINATION_REQUIRED",
      "redirectDestinationRequired"
    )
  })
  it("translates refusal of an unpublished same-path destination", async () => {
    const caller = app()
    await enableRedirectsForTest(caller)
    await assertTranslated(
      caller.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/same",
        toPath: "/same",
        statusCode: 301,
      }),
      "REDIRECT_TARGET_UNAVAILABLE",
      "redirectTargetUnavailable"
    )
  })
  it.each(["en", "fr"])("translates refusal of an unpublished same-path destination with %s", async (locale) => {
    const caller = app()
    await enableRedirectsForTest(caller)
    await caller.run((ctx) => ctx.db.insert("siteSettings", {
      siteName: "Redirects", siteUrl: "", defaultLocale: "en", enabledLocales: ["en", "fr"], updatedAt: 1,
    }))
    await assertTranslated(
      caller.mutation(api.cms.redirects.create, {
        fromPath: "/same/",
        toPath: "/same",
        locale,
        statusCode: 301,
      }),
      "REDIRECT_TARGET_UNAVAILABLE",
      "redirectTargetUnavailable"
    )
  })
  it("translates admission refusal before walking a legacy loop", async () => {
    const caller = app()
    await enableRedirectsForTest(caller)
    // Direct insert represents a legacy chain that current admission cannot create.
    await caller.run((ctx) => ctx.db.insert("redirects", {
      fromPath: "/loop-a", toPath: "/loop-b", locale: "en", statusCode: 301,
      createdAt: 1, updatedAt: 1,
    }))
    await assertTranslated(
      caller.mutation(api.cms.redirects.create, {
        fromPath: "/loop-b",
        toPath: "/loop-a",
        locale: "en",
        statusCode: 301,
      }),
      "REDIRECT_TARGET_UNAVAILABLE",
      "redirectTargetUnavailable"
    )
  })
  it("translates duplicate refusal without overwriting a redirect", async () => {
    const caller = app()
    await enableRedirectsForTest(caller)
    const settings = await caller.run((ctx) => ctx.db.query("siteSettings").first())
    if (!settings?.homePageId) {
      const homePageId = await caller.mutation(api.cms.pages.create, {
        pageType: "page", status: "draft", slug: "home", title: "Home",
        content: { en: { title: "Home", blocks: [] } },
      })
      await caller.run(async (ctx) => {
        if (settings) await ctx.db.patch("siteSettings", settings._id, { homePageId })
        else await ctx.db.insert("siteSettings", {
          siteName: "Redirect fixture", siteUrl: "", defaultLocale: "en",
          enabledLocales: ["en"], homePageId, updatedAt: 1,
        })
      })
    }
    const pageId = await caller.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "new", title: "New",
      content: { en: { title: "New", blocks: [] } },
    })
    await caller.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    await caller.mutation(api.cms.redirects.create, {
      locale: "en", fromPath: "/old", toPageId: pageId, statusCode: 301,
    })
    await assertTranslated(
      caller.mutation(api.cms.redirects.create, {
        locale: "en",
        fromPath: "/old",
        toPageId: pageId,
        statusCode: 301,
      }),
      "REDIRECT_EXISTS",
      "redirectExists"
    )
  })
})

describe("registered site description validation", () => {
  it("translates a description for a language that is not enabled", async () => {
    const caller = app()
    await caller.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        updatedAt: 1,
      })
    )
    await assertTranslated(
      caller.mutation(api.cms.settings.updateSettings, {
        siteDescriptions: { fr: "Bonjour" },
      }),
      "SITE_DESCRIPTION_LOCALE_NOT_ENABLED",
      "siteDescriptionLocaleNotEnabled"
    )
  })
  it("translates an incomplete site address without saving it", async () => {
    const caller = app()
    await caller.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        updatedAt: 1,
      })
    )
    await assertTranslated(
      caller.mutation(api.cms.settings.updateSettings, {
        siteUrl: "example.com",
      }),
      "SITE_URL_INVALID",
      "siteUrlInvalid"
    )
    const saved = await caller.run((ctx) =>
      ctx.db.query("siteSettings").first()
    )
    expect(saved?.siteUrl).toBe("https://example.test")
  })
  it("translates an empty site name without saving it", async () => {
    const caller = app()
    await caller.run((ctx) =>
      ctx.db.insert("siteSettings", {
        siteName: "Test site",
        siteUrl: "https://example.test",
        defaultLocale: "en",
        enabledLocales: ["en"],
        updatedAt: 1,
      })
    )
    await assertTranslated(
      caller.mutation(api.cms.settings.updateSettings, { siteName: "" }),
      "SITE_NAME_REQUIRED",
      "siteNameRequired"
    )
    const saved = await caller.run((ctx) =>
      ctx.db.query("siteSettings").first()
    )
    expect(saved?.siteName).toBe("Test site")
  })
})

describe("address admission errors reach translated toasts", () => {
  it("translates the refusal of an external redirect", async () => {
    const caller = app()
    await enableRedirectsForTest(caller)
    await assertTranslated(caller.mutation(api.cms.redirects.create, {
      fromPath: "/old", toPath: "https://example.com/", locale: "en", statusCode: 301,
    }), "REDIRECT_DESTINATION_EXTERNAL", "redirectDestinationExternal")
    expect(en.caughtErrors.redirectDestinationExternal).toBe("Choose a page on this site.")
    expect(fr.caughtErrors.redirectDestinationExternal).toBe("Choisissez une page de ce site.")
  })

  it.each([
    ["published", "REDIRECT_SOURCE_PUBLISHED", "redirectSourcePublished"],
    ["historical", "REDIRECT_SOURCE_RESERVED", "redirectSourceReserved"],
  ] as const)("translates a %s redirect source", async (kind, code, key) => {
    const t = convexTest({ schema, modules, ownerIdentity: owner })
    rateLimiterTest.register(t)
    const caller = t.withIdentity(owner)
    await caller.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Addresses", timezone: "UTC", defaultLocale: "en",
    })
    await enableRedirectsForTest(caller)
    const pageId = await caller.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "our-story", title: "Our story",
      content: { en: { title: "Our story", blocks: [] } },
    })
    await caller.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    if (kind === "historical") await t.run(async (ctx) => {
      const state = (await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())!
      await ctx.db.insert("pageHistoricalLocaleRoutes", { pageId, locale: "en", fromPath: "/former", createdFromSnapshotId: state.currentSnapshotId!, createdAt: 1 })
    })
    await assertTranslated(caller.mutation(api.cms.redirects.create, {
      fromPath: kind === "published" ? "/our-story" : "/former", toPath: "/free", locale: "en", statusCode: 301,
    }), code, key)
  })

  it.each([
    ["", "REDIRECT_LOCALE_REQUIRED", "redirectLocaleRequired"],
    ["fr", "REDIRECT_LOCALE_DISABLED", "redirectLocaleDisabled"],
  ] as const)("translates redirect language admission: %s", async (locale, code, key) => {
    const caller = app()
    await enableRedirectsForTest(caller)
    await assertTranslated(caller.mutation(api.cms.redirects.create, {
      fromPath: "/old", toPath: "/new", locale, statusCode: 301,
    }), code, key)
  })

  it("translates an unpublished redirect destination", async () => {
    const caller = app()
    await caller.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Addresses", timezone: "UTC", defaultLocale: "en",
    })
    await enableRedirectsForTest(caller)
    const pageId = await caller.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "about", title: "About",
      content: { en: { title: "About", blocks: [] } },
    })
    await assertTranslated(caller.mutation(api.cms.redirects.create, {
      fromPath: "/old", toPageId: pageId, locale: "en", statusCode: 301,
    }), "REDIRECT_TARGET_UNAVAILABLE", "redirectTargetUnavailable")
  })

  it("translates an unavailable new menu target", async () => {
    const caller = app()
    await caller.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Menus", timezone: "UTC", defaultLocale: "en",
    })
    const pageId = await caller.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "about", title: "About",
      content: { en: { title: "About", blocks: [] } },
    })
    await caller.mutation(api.cms.publication.softDeletePage, { pageId, expectedLifecycleGeneration: 1 })
    await assertTranslated(caller.mutation(api.cms.menus.saveCanonical, {
      slug: "primary", locale: "en", nav: [{ id: "about", label: { en: "About" }, target: { type: "internal", pageId } }],
    }), "MENU_TARGET_UNAVAILABLE", "menuTargetUnavailable")
  })

  it("tells tab A that tab B saved the menu, and keeps the menu of tab B", async () => {
    const caller = app()
    await caller.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Menus", timezone: "UTC", defaultLocale: "en",
    })
    const save = (label: string, expectedUpdatedAt: number) =>
      caller.mutation(api.cms.menus.saveCanonical, {
        slug: "primary", locale: "en", expectedUpdatedAt,
        nav: [{ id: "item", label: { en: label }, target: { type: "external", url: "https://example.com" } }],
      })
    const { updatedAt } = await caller.mutation(api.cms.menus.saveCanonical, {
      slug: "primary", locale: "en", nav: [],
    })
    await save("Tab B", updatedAt)
    await assertTranslated(save("Tab A", updatedAt), "MENU_CHANGED", "menuChanged")
    const menu = await caller.query(api.cms.menus.getCanonical, { slug: "primary" })
    expect(menu?.nav.map((item) => item.label.en)).toEqual(["Tab B"])
  })
})
