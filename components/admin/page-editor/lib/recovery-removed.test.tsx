import { v } from "convex/values"
import { beforeEach, expect, test, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { PageEditorRecoveryDraft } from "./types"

// A block of a site owner with each kind of field that can be emptied.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { group, icon, image, link, list, number, text } = await import("@/convex/lib/blocks/primitives")
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const primary = group({
    photo: image(),
    extraPhoto: image().optional(),
    sign: icon({ showsPlaceholder: true }),
    extraSign: icon().optional(),
    note: text().optional(),
    seats: number({ default: 1 }).optional(),
    more: link(),
    words: list(text()).optional(),
    box: group({ photo: image(), extraPhoto: image().optional(), caption: text().optional() }),
  })
  const definition = {
    type: "owner-notice",
    primary,
    validator: v.object({ id: v.string(), type: v.literal("owner-notice"), enabled: v.boolean(), primary: primary.validator }),
    aiHint: { purpose: "Test-only notice.", fields: "[note]\nText.\n[/note]" },
  }
  return withFixtureBlocks(await importOriginal<typeof import("@/convex/lib/blocks")>(), {
    definitions: { "owner-notice": definition as never },
  })
})
import { isCurrentSourceRecovery, readRecoveryDraft, writeRecoveryDraft } from "./recovery"

const pageId = "page_1" as Id<"pages">
beforeEach(() => window.sessionStorage.clear())

test("a block: what the owner emptied is still empty in the restored draft, in a field and in a group", () => {
  const primary = {
    photo: { url: "" }, extraPhoto: undefined, sign: "none", extraSign: undefined, note: undefined,
    seats: undefined, more: { type: "none" }, words: [], box: { photo: { url: "" }, extraPhoto: undefined, caption: undefined },
  }
  const draft = {
    base: null, version: 3, savedAt: 1, locale: "en", title: "Closed", slug: "closed", pageType: "page", parentId: "",
    metaTitle: "", metaDescription: "", seoNoIndex: false, seoNoFollow: false, seoOgTitle: "", seoOgDescription: "", seoOgImage: "",
    sharedFieldValues: {}, localizedFieldValues: {},
    blocks: [{ id: "b1", type: "owner-notice", enabled: true, primary }],
  } as unknown as PageEditorRecoveryDraft
  writeRecoveryDraft(pageId, draft as never)
  const restored = readRecoveryDraft(pageId, "en")!
  expect(isCurrentSourceRecovery(restored, "page", "en")).toBe(true)
  // Save sends the whole block, so a key that is not there is empty.
  expect(restored.blocks).toEqual(draft.blocks)
})
