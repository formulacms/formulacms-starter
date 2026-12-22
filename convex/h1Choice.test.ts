import { asFixtureCards, fixtureCardsType, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
import { vi } from "vitest"
import { describe, expect, test } from "vitest"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { blockProfile } from "@/test-utils/block-profile"
import { createSampleBlock } from "./lib/blocks/sample"
import { api } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import schema from "./schema"
import { buildPrePublishChecklist } from "./lib/publishing/checklist"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "h1-owner", tokenIdentifier: "h1-owner" }
type PageContent = NonNullable<Extract<Doc<"pages">, { pageType: "page" }>["content"]>[string]
const heading = (text: string) => JSON.stringify({
  type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text }] }],
})

async function fixture() {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homePageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "home", title: "Home", content: { en: { title: "Home", blocks: [] } },
  })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "h1-test", title: "H1 test", content: { en: { title: "H1 test", blocks: [] } },
  })
  await t.run((ctx) => ctx.db.insert("siteSettings", {
    siteName: "Test", siteUrl: "", defaultLocale: "en", enabledLocales: ["en"], homePageId, updatedAt: Date.now(),
  }))
  const rich = createSampleBlock("rich-text")
  const contact = asFixtureCards(createSampleBlock(fixtureCardsType))
  // 2026-12-06: every editorial field, including the card icon, is required.
  contact.items = [{ icon: "Star", title: heading("Item"), body: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Details" }] }] }) }]
  const blocks = [
    { ...rich, primary: { ...rich.primary, heading: heading("Title"), body: heading("Body") } },
    fixtureAsBlock({ ...contact, primary: { ...contact.primary, heading: heading("Contact") } }),
  ]
  await owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId, locale: "en", slug: "h1-test", expectedDraftGeneration: 1, expectedLifecycleGeneration: 1,
    draft: { pageType: "page", localized: { title: "H1 test" }, blocks },
  })
  return { t, owner, pageId }
}

type Stage = "save" | "publish" | "restore"
async function readStage(stage: Stage) {
  const { t, owner, pageId } = await fixture()
  if (stage !== "save") {
    const published = await owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 2, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    if (stage === "publish") {
      const history = await owner.query(api.cms.publication.listSnapshotHistory, { pageId, locale: "en" })
      return JSON.parse(history.find((item) => item.snapshotId === published.snapshotId)!.payloadJson).localized.content.blocks
    }
    await owner.mutation(api.cms.publication.restoreSnapshotAsDraft, {
      pageId, locale: "en", snapshotId: published.snapshotId, expectedDraftGeneration: 2,
      expectedSharedDraftGeneration: 1, expectedLifecycleGeneration: 1, expectedPublicGeneration: 1, expectedReleaseGeneration: 1,
    })
  }
  const draft = await t.run((ctx) => ctx.db.query("pageLocaleDrafts")
    .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())
  return JSON.parse(JSON.stringify(draft!.content)).blocks
}

describe("chosen H1 survives storage", () => {
  test("Publish succeeds with h1_multiple warnings", blockProfile(["rich-text", "contact-form"]), async () => {
    const { t, owner, pageId } = await fixture()
    const draft = await t.run((ctx) => ctx.db.query("pageLocaleDrafts")
      .withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "en")).unique())
    const source = await t.run((ctx) => ctx.db.get("pages", pageId))
    const checklist = buildPrePublishChecklist({ ...source!, pageType: "page", content: { en: draft!.content as PageContent } }, {
      defaultLocale: "en", enabledLocales: ["en"],
    })
    expect(checklist.warnings).toContainEqual(expect.objectContaining({
      code: "h1_multiple", severity: "warning", params: { count: 5 }, locales: ["en"],
    }))
    expect(checklist.canPublish).toBe(true)
    const published = await owner.mutation(api.cms.publication.publishLocale, {
      pageId, locale: "en", expectedDraftGeneration: 2, expectedSharedDraftGeneration: 1,
      expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
    })
    expect(published.snapshotId).toBeTruthy()
  })

  for (const stage of ["save", "publish", "restore"] as const) {
    test.each([
      ["block title", 0, "heading", "Title"],
      ["body heading", 0, "body", "Body"],
      ["item heading", 1, "item", "Item"],
    ])(`${stage}: %s retains its level and text`, blockProfile(["rich-text", "contact-form"]), async (_label, index, field, text) => {
      const blocks = await readStage(stage)
      const block = blocks[index]
      const value = field === "item" ? block.items[0].title : block.primary[field]
      expect(JSON.parse(value).content[0]).toMatchObject({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text }] })
    })
  }
})
