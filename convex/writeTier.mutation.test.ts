import { createSampleBlock } from "@/convex/lib/blocks/sample"
/// <reference types="vite/client" />
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { api } from "./_generated/api"
import schema from "./schema"


const modules = import.meta.glob("./**/*.ts")
const OWNER = {
  subject: "write-tier-owner",
  tokenIdentifier: "write-tier-owner",
  name: "Write tier owner",
  email: "write-tier@example.test",
}

describe("raw rich-text write guard", () => {
  test("saveEditorDraft rejects a full-only block in the inline Hero description and leaves the stored page and drafts unchanged", blockProfile(["hero"]), async () => {
    const t = convexTest({
      schema,
      modules,
      ownerIdentity: OWNER,
    })
    const actor = t.withIdentity(OWNER)
    await actor.mutation(api.cms.settings.bootstrapInstallation, {
      siteName: "Write tier",
      timezone: "UTC",
      defaultLocale: "en",
    })
    const pageId = await actor.mutation(api.cms.pages.create, {
      pageType: "page",
      status: "draft",
      slug: "write-tier-regression",
      title: "Write tier regression",
    })
    const sample = createSampleBlock("hero")
    if (sample.type !== "hero") throw new Error("Expected Hero")
    const save = (block: typeof sample, expectedGeneration: number) =>
      actor.mutation(api.cms.publication.saveEditorDraft, {
        pageId,
        expectedLifecycleGeneration: 1,
        localized: {
          locale: "en",
          slug: "write-tier-regression",
          expectedGeneration,
          draft: {
            pageType: "page",
            localized: { title: "Write tier regression" },
            blocks: [block],
          },
        },
      })
    await save(sample, 1)
    const stored = () =>
      t.run(async (ctx) => ({
        page: await ctx.db.get("pages", pageId),
        localeDrafts: await ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", pageId).eq("locale", "en")
          )
          .take(2),
        states: await ctx.db
          .query("pageLocalePublicationStates")
          .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
          .take(4),
        sharedDrafts: await ctx.db
          .query("pageSharedDrafts")
          .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
          .take(2),
      }))
    const before = await stored()
    const title = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Rejected full block" }],
            },
          ],
        },
      ],
    })
    const changed = {
      ...sample,
      primary: { ...sample.primary, description: title },
    }
    await expect(
      save(changed, 2)
    ).rejects.toThrow('node "blockquote" is not allowed in profile "inline"')
    expect(await stored()).toEqual(before)
  })
})
