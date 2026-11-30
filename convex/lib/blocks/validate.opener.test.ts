/// <reference types="vite/client" />
import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { validateOpenerPlacement } from "./validate"
import { createSampleBlock } from "./sample"
import { convexTest } from "../../../convexTestWithExplicitAdmin"
import schema from "../../schema"
import { api } from "../../_generated/api"

const modules = import.meta.glob("../../**/*.ts")
const ownerIdentity = {
  subject: "opener-owner",
  tokenIdentifier: "opener-owner",
}
const opener = () => createSampleBlock("hero-agency")
const body = () => createSampleBlock("rich-text-body")

const apps: ReturnType<typeof convexTest>[] = []
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  try {
    for (const t of apps) await t.finishAllScheduledFunctions(vi.runAllTimers)
  } finally {
    apps.length = 0
    vi.useRealTimers()
  }
})

describe("one page opener", () => {
  it(
    "accepts no opener or one first opener, including disabled occurrences",
    blockProfile(["hero-agency", "rich-text-body"]),
    () => {
      expect(() => validateOpenerPlacement([body()])).not.toThrow()
      expect(() =>
        validateOpenerPlacement([{ ...opener(), enabled: false }, body()])
      ).not.toThrow()
    }
  )
  it(
    "accepts a displaced opener and still refuses duplicate openers",
    blockProfile(["hero-agency", "rich-text-body"]),
    () => {
      // Owner decision 2026-11-28: opener order is a Publish warning.
      expect(() => validateOpenerPlacement([body(), opener()])).not.toThrow()
      expect(() => validateOpenerPlacement([
        opener(), { ...opener(), enabled: false },
      ])).toThrow("PAGE_OPENER_DUPLICATE")
    }
  )
  it.each(["saveEditorDraft", "saveLocaleDraft"] as const)(
    "%s saves a misplaced opener and Publish proceeds with a warning",
    blockProfile(["hero-agency", "rich-text-body"]),
    async (save) => {
      const t = convexTest({
        schema,
        modules,
        ownerIdentity,
        publicationAuthority: "missing",
      })
      apps.push(t)
      const owner = t.withIdentity(ownerIdentity)
      await owner.mutation(api.cms.settings.bootstrapInstallation, {
        siteName: "Opener test", timezone: "UTC", defaultLocale: "en",
      })
      const pageId = await owner.mutation(api.cms.pages.create, {
        pageType: "page",
        status: "draft",
        title: "Page",
        slug: "page",
        content: { en: { title: "Page", blocks: [] } },
      })
      const draft = {
        pageType: "page" as const,
        localized: { title: "Page" },
        blocks: [body(), opener()],
      }
      const operation =
        save === "saveEditorDraft"
          ? owner.mutation(api.cms.publication.saveEditorDraft, {
              pageId,
              expectedLifecycleGeneration: 1,
              localized: {
                locale: "en",
                slug: "page",
                expectedGeneration: 1,
                draft,
              },
            })
          : owner.mutation(api.cms.publication.saveLocaleDraft, {
              pageId,
              locale: "en",
              slug: "page",
              expectedLifecycleGeneration: 1,
              expectedDraftGeneration: 1,
              draft,
            })
      // Owner decision 2026-11-28: Save keeps displaced openers.
      await operation
      const stored = await t.run((ctx) =>
        ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", pageId).eq("locale", "en")
          )
          .unique()
      )
      expect(stored?.generation).toBe(2)
      expect(stored?.content).toMatchObject({
        blocks: [{ type: "rich-text-body" }, { type: "hero-agency" }],
      })
      const checklist = await owner.query(api.cms.pages.getPrePublishChecklist, {
        pageId, locale: "en",
      })
      expect(checklist.blockers).toEqual([])
      expect(checklist.warnings).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: "opener_not_first", severity: "warning" }),
      ]))
      await expect(owner.mutation(api.cms.publication.publishLocale, {
        pageId, locale: "en", expectedDraftGeneration: 2,
        expectedSharedDraftGeneration: 1, expectedPublicGeneration: 0,
        expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
      })).resolves.toMatchObject({ publicGeneration: 1 })
    }
  )
})
