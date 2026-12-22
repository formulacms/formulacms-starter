/// <reference types="vite/client" />

import { describe, expect, test } from "vitest"
import { api } from "./_generated/api"
import { CONTENT_TYPES } from "./lib/contentTypes"
import schema from "./schema"
import { convexTest, seedCommunityOwner } from "../convexTestWithExplicitAdmin"

const modules = import.meta.glob("./**/*.ts")

/** The one durable Community owner; both identity fields are explicit. */
const OWNER = {
  subject: "owner-1",
  tokenIdentifier: "owner-1",
  email: "owner@example.com",
}

/** Signed in, but bound to neither owner field — Community's only other tier. */
const UNRELATED = {
  subject: "unrelated-1",
  tokenIdentifier: "unrelated-1",
  email: "unrelated@example.com",
}

async function seedSiteSettings(
  t: ReturnType<typeof convexTest>,
  archivedContentTypes: string[] = []
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("siteSettings", {
      siteName: "Test site",
      siteUrl: "https://example.test",
      defaultLocale: "en",
      enabledLocales: ["en"],
      archivedContentTypes,
      updatedAt: Date.now(),
    })
  })
}

describe("Content Type usage", () => {
  test("returns every active type and caps usage at 25 rows", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)
    const asOwner = t.withIdentity(OWNER)

    for (let index = 1; index <= 26; index += 1) {
      await asOwner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        title: `Usage page ${index}`,
      })
    }

    const usage = await asOwner.query(
      api.cms.contentTypes.getContentTypeUsage,
      {}
    )
    // Every active type, in registry order. Spelled from the registry rather
    // than a literal list: a generated starter curates a subset, and this
    // query's contract is "all of them", not "these six".
    expect(usage.map((item) => item.type)).toEqual([...CONTENT_TYPES])
    expect(usage.find((item) => item.type === "page")).toEqual({
      type: "page",
      count: 25,
      capped: true,
    })
    expect(
      usage.every((item) => item.type !== "page" || item.count <= 25)
    ).toBe(true)
  })

  test("does not expose the usage catalog to a non-owner identity", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)

    await expect(
      t
        .withIdentity(UNRELATED)
        .query(api.cms.contentTypes.getContentTypeUsage, {})
    ).rejects.toThrow("CMS_OWNER_REQUIRED")
  })
})

describe("Content Type archive lifecycle", () => {
  test("requires authentication to read archive metadata", async () => {
    const t = convexTest(schema, modules)
    await seedSiteSettings(t, ["page"])

    await expect(
      t.query(api.cms.contentTypes.getArchivedContentTypes, {})
    ).rejects.toThrow(/unauthenticated/i)
  })

  test("normalizes archive state and blocks create until restored, while an existing page still saves", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)
    await seedSiteSettings(t, ["not-active"])
    const asOwner = t.withIdentity(OWNER)

    const pageId = await asOwner.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "existing-page",
      title: "Existing page",
    })
    await expect(
      asOwner.query(api.cms.contentTypes.getArchivedContentTypes, {})
    ).resolves.toEqual([])
    for (let i = 0; i < 2; i++)
      await expect(
        asOwner.mutation(api.cms.contentTypes.setContentTypeArchived, {
          type: "page",
          archived: true,
        })
      ).resolves.toEqual(["page"])

    await expect(
      asOwner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        title: "Blocked page",
      })
    ).rejects.toThrow(/archived/i)

    await expect(
      asOwner.mutation(api.cms.publication.saveEditorDraft, {
        pageId,
        expectedLifecycleGeneration: 1,
        localized: {
          locale: "en",
          slug: "existing-page",
          expectedGeneration: 1,
          draft: {
            pageType: "page",
            localized: { title: "Existing page updated" },
            blocks: [],
          },
        },
      })
    ).resolves.toBeDefined()
    await expect(
      asOwner.mutation(api.cms.contentTypes.setContentTypeArchived, {
        type: "page",
        archived: false,
      })
    ).resolves.toEqual([])
    await expect(
      asOwner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        title: "Restored page",
      })
    ).resolves.toBeDefined()
  })

  test("keeps archive mutation restricted to the owner", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)
    await seedSiteSettings(t)

    await expect(
      t
        .withIdentity(UNRELATED)
        .mutation(api.cms.contentTypes.setContentTypeArchived, {
          type: "page",
          archived: true,
        })
    ).rejects.toThrow("CMS_OWNER_REQUIRED")
  })

  test("rejects unknown content types before changing settings", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)
    await seedSiteSettings(t)
    const asOwner = t.withIdentity(OWNER)

    await expect(
      asOwner.mutation(api.cms.contentTypes.setContentTypeArchived, {
        type: "not-a-content-type",
        archived: true,
      })
    ).rejects.toThrow(/unknown active content type/i)
    await expect(
      asOwner.query(api.cms.contentTypes.getArchivedContentTypes, {})
    ).resolves.toEqual([])
  })
})
