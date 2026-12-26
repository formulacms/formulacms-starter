/// <reference types="vite/client" />

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { referrerContentTypes } from "./lib/documentReferences"
import { createSampleBlock } from "./lib/blocks/sample"
import { fixtureProseType } from "@/test-utils/fixture-blocks"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"

// Pass-through spy so a test can simulate a developer removing a relation
// field (empty referrer set) while stored references remain.
vi.mock(import("./lib/documentReferences"), async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    referrerContentTypes: vi.fn(original.referrerContentTypes),
  }
})

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "soft-delete-guard-owner", tokenIdentifier: "soft-delete-guard-owner" }

let realReferrers: typeof referrerContentTypes
beforeEach(async () => {
  const original = await vi.importActual<typeof import("./lib/documentReferences")>(
    "./lib/documentReferences"
  )
  realReferrers = original.referrerContentTypes
  vi.mocked(referrerContentTypes).mockImplementation(realReferrers)
})
afterEach(() => {
  vi.useRealTimers()
})

type Owner = ReturnType<ReturnType<typeof convexTest>["withIdentity"]>

async function activeFixture() {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  const homePageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "home", title: "Home",
    content: { en: { title: "Home", blocks: [] } },
  })
  await t.run((ctx) =>
    ctx.db.insert("siteSettings", {
      siteName: "Guard test", siteUrl: "", defaultLocale: "en", enabledLocales: ["en"],
      homePageId, updatedAt: Date.now(),
    })
  )
  return { t, owner }
}

async function publishEn(owner: Owner, pageId: Id<"pages">, publicGeneration = 0) {
  return owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale: "en",
    expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: publicGeneration,
    expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
}

function trash(owner: Owner, pageId: Id<"pages">) {
  return owner.mutation(api.cms.publication.softDeletePage, { pageId, expectedLifecycleGeneration: 1 })
}

async function currentRows(t: ReturnType<typeof convexTest>, targetId: Id<"pages">) {
  return t.run((ctx) =>
    ctx.db
      .query("pagePublicationDocumentReferences")
      .withIndex("by_targetId_and_sourceKind_and_locale", (q) =>
        q.eq("targetId", targetId).eq("sourceKind", "current_public")
      )
      .collect()
  )
}

describe("soft-delete guard for Page references (B180)", () => {
  test("5. ancestry rows only, even from a referrer-type page: Trash of the parent allowed", async () => {
    const { t, owner } = await activeFixture()
    const parentId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "parent", title: "Parent",
      content: { en: { title: "Parent", blocks: [] } },
    })
    const childId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "child", title: "Child", parentId,
      content: { en: { title: "Child", blocks: [] } },
    })
    await publishEn(owner, parentId)
    await publishEn(owner, childId)
    const rows = await currentRows(t, parentId)
    expect(rows.map((r) => r.referenceKind)).toEqual(["ancestry"])
    // Even a referrer-type ancestry row never protects (base refuses this case).
    vi.mocked(referrerContentTypes).mockReturnValue(new Set(["page"]))
    await expect(trash(owner, parentId)).resolves.toMatchObject({ pageId: parentId })
  })

  test("6. a self-reference relation does not block its own page", async () => {
    const { t, owner } = await activeFixture()
    const pageId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "self", title: "Self",
      content: { en: { title: "Self", blocks: [] } },
    })
    const publication = await publishEn(owner, pageId)
    await t.run((ctx) =>
      ctx.db.insert("pagePublicationDocumentReferences", {
        pageId, targetId: pageId, targetType: "page", sourcePath: "related",
        referenceKind: "shared-field", referenceOrigin: "relation",
        sourceKind: "current_public", sourceId: publication.snapshotId,
        publicGeneration: publication.publicGeneration, locale: "en",
        createdAt: Date.now(), updatedAt: Date.now(),
      })
    )
    await expect(trash(owner, pageId)).resolves.toEqual({ pageId, lifecycleGeneration: 2 })
  })

  test("writer: a real publish marks an internal rich-text link as \"link\" and the target can be trashed", async () => {
    const { t, owner } = await activeFixture()
    const targetId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "target", title: "Target",
      content: { en: { title: "Target", blocks: [] } },
    })
    const body = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{
        type: "text", text: "Read more",
        marks: [{ type: "link", attrs: { pageId: targetId, href: "/target" } }],
      }] }],
    })
    const block = createSampleBlock(fixtureProseType) as unknown as { primary: Record<string, unknown> }
    block.primary.body = body
    const linkerId = await owner.mutation(api.cms.pages.create, {
      pageType: "page", status: "draft", slug: "linker", title: "Linker",
      content: { en: { title: "Linker", blocks: [block as never] } },
    })
    await publishEn(owner, targetId)
    await publishEn(owner, linkerId)
    for (const kind of ["candidate", "current_public"] as const) {
      const rows = await t.run((ctx) =>
        ctx.db.query("pagePublicationDocumentReferences")
          .withIndex("by_targetId_and_sourceKind_and_locale", (q) => q.eq("targetId", targetId).eq("sourceKind", kind)).collect()
      )
      expect(rows.map((r) => [r.pageId, r.referenceOrigin])).toEqual([[linkerId, "link"]])
    }
    await expect(trash(owner, targetId)).resolves.toMatchObject({ pageId: targetId })
  })
})
