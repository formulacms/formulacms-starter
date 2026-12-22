import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { describe, expect, test } from "vitest"
import { blockProfile } from "@/test-utils/block-profile"
import { markdownImportBlock } from "@/components/admin/new-page-form"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { installedBlockValidator, readInstalledBlockDefinition } from "@/convex/lib/blocks"
import { validate } from "convex-helpers/validators"
import { buildPrePublishChecklist } from "@/convex/lib/publishing/checklist"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { markdownToPmJson } from "@/lib/import/markdown-to-pmjson"
import type { Doc } from "@/convex/_generated/dataModel"

// Owner 2026-12-06: every content field is required at Publish; imports may save incomplete drafts.
describe("2026-12-06: imported section headings require repair before Publish", () => {
  const markdown = "# Welcome\n\n## First part\n\nSome text for the page."

  test.each([
    ["the default empty heading", false],
    ["no heading key", true],
  ])("an imported draft with %s remains readable and requires repair before Publish", blockProfile(["rich-text"]), (_label, drop) => {
    const { heading, body } = markdownToPmJson(markdown, "Welcome")
    const block = markdownImportBlock("rich-text", body)
    if (drop) delete block.primary.heading
    else expect(isRichTextEmpty(block.primary.heading)).toBe(true)
    expect(block.primary.body).toBe(body)
    // The direct `primary.body` target yields a block the stored schema accepts.
    expect(validate(installedBlockValidator, block)).toBe(true)
    const def = readInstalledBlockDefinition("rich-text")!
    expect(blockFieldGaps(def, block)).toContainEqual(expect.objectContaining({ path: "primary.heading", code: "required_empty" }))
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
    // server gate inspects block gaps (convex/publishGate.test.ts covers refusal).
    expect(checklist.blockers).toEqual([])
    expect(checklist.canPublish).toBe(true)
    block.primary.heading = createSampleBlock("rich-text").primary.heading
    expect(blockFieldGaps(def, block)).toEqual([])
  })
})
