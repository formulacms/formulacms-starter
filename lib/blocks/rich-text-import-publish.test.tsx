import { describe, expect, test } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"
import { markdownImportBlock } from "@/components/admin/new-page-form"
import { assertRequiredBlockContent } from "@/convex/lib/blocks/requiredContent"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { installedBlockValidator, readInstalledBlockDefinition } from "@/convex/lib/blocks"
import { validate } from "convex-helpers/validators"
import { buildPrePublishChecklist } from "@/convex/lib/publishing/checklist"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { markdownToPmJson } from "@/lib/import/markdown-to-pmjson"
import type { Doc } from "@/convex/_generated/dataModel"

// Owner 2026-12-23: an empty heading never stops publishing, so an import needs no repair for it.
describe("2026-12-23: a Markdown import as Rich text publishes without a section title", () => {
  const markdown = "# Welcome\n\n## First part\n\nSome text for the page."

  test.each([
    ["the default empty heading", false],
    ["no heading key", true],
  ])("an imported draft with %s remains readable and has no gap for Publish", blockProfile(["rich-text"]), (_label, drop) => {
    const { heading, body } = markdownToPmJson(markdown, "Welcome")
    const block = markdownImportBlock("rich-text", body)
    if (drop) delete block.primary.heading
    else expect(isRichTextEmpty(block.primary.heading)).toBe(true)
    expect(block.primary.body).toBe(body)
    // The direct `primary.body` target yields a block the stored schema accepts.
    expect(validate(installedBlockValidator, block)).toBe(true)
    const def = readInstalledBlockDefinition("rich-text")!
    expect(blockFieldGaps(def, block)).toEqual([])
    expect(() => assertRequiredBlockContent("en", { blocks: [block] })).not.toThrow()
    const page = {
      _id: "pages:imported",
      pageType: "page",
      content: { en: { title: "Welcome", heading, blocks: [block] } },
    } as unknown as Doc<"pages">
    const checklist = buildPrePublishChecklist(page, {
      defaultLocale: "en",
      enabledLocales: ["en"],
    })
    // This pure checklist only checks the page structure; the reference-aware
    // server gate inspects block gaps (convex/publishGate.test.ts covers it).
    expect(checklist.blockers).toEqual([])
    expect(checklist.canPublish).toBe(true)
  })
})
