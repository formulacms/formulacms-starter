/// <reference types="vite/client" />
import { convexTestWithAuth as convexTest } from "../test-utils/convexAuthFixtures"
import { describe, expect, test } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
import { seedCommunityOwner } from "../convexTestWithExplicitAdmin"

const modules = import.meta.glob("./**/*.ts")
/** The one durable Community owner; both identity fields are explicit. */
const OWNER = {
  subject: "u-1",
  tokenIdentifier: "u-1",
  name: "Owner",
  email: "a@x.com",
}

describe("listRelationCandidates under legacy authority", () => {
  test("returns picker rows built from the stored page content", async () => {
    const t = convexTest(schema, modules)
    await seedCommunityOwner(t, OWNER)
    const asOwner = t.withIdentity(OWNER)

    const now = Date.now()
    const insert = (slug: string, status: "published" | "draft", title: string) =>
      t.run(async (ctx) =>
        ctx.db.insert("pages", {
          slug,
          pageType: "page",
          status,
          content: { en: { title, blocks: [] } },
          localizedSlugs: { en: slug },
          createdAt: now,
          updatedAt: now,
        })
      )
    const livePage = await insert("live-page", "published", "Live Page")
    const draftPage = await insert("draft-page", "draft", "Draft Page")

    const published = await asOwner.query(
      api.cms.pages.listRelationCandidates,
      { pageTypes: ["page"], includeDrafts: false }
    )
    expect(published).toEqual([
      expect.objectContaining({
        _id: livePage,
        slug: "live-page",
        localizedTitles: { en: "Live Page" },
        localePublicationStates: { en: "published" },
        status: "published",
        pageType: "page",
      }),
    ])
    const all = await asOwner.query(api.cms.pages.listRelationCandidates, {
      pageTypes: ["page"],
      includeDrafts: true,
    })
    expect(all.map((row) => row._id).sort()).toEqual([livePage, draftPage].sort())
  })
})
