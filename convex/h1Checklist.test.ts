import { describe, expect, test } from "vitest"
import type { Doc } from "./_generated/dataModel"
import { createSampleBlock } from "./lib/blocks/sample"
import type { Block } from "./lib/blocks"
import { blockProfile } from "@/test-utils/block-profile"
import { buildPrePublishChecklist } from "./lib/publishing/checklist"

const heading = (text: string, level = 1) => JSON.stringify({
  type: "doc", content: [{ type: "heading", attrs: { level }, content: text ? [{ type: "text", text }] : [] }],
})
const cfg = { defaultLocale: "en", enabledLocales: ["en", "fr"] }
function locale(title: string, h1 = false) {
  const block = createSampleBlock("rich-text")
  if (h1) block.primary.heading = heading("Chosen H1")
  return { title, heading: heading(title, 2), blocks: [block] as Block[] }
}
function page(en: ReturnType<typeof locale>, fr = locale("Français")): Doc<"pages"> {
  return { _id: "page", pageType: "page", content: { en, fr } } as unknown as Doc<"pages">
}
const h1Warnings = (value: ReturnType<typeof buildPrePublishChecklist>) =>
  value.warnings.filter((item) => item.code === "h1_missing" || item.code === "h1_multiple")

describe("H1 checklist warnings", () => {
  test("French with two H1 warns; English with one does not", blockProfile(["rich-text"]), () => {
    const result = buildPrePublishChecklist(page(locale("English"), locale("Français", true)), cfg)
    expect(h1Warnings(result)).toEqual([{
      code: "h1_multiple", severity: "warning", params: { count: 2 },
      message: "FR has 2 H1 headings. Keep H1 on one heading.",
      field: "content.blocks", locales: ["fr"],
    }])
    expect(result.canPublish).toBe(true)
    expect(result.blockers).toEqual([])
  })

  test("missing H1 warns while missing_heading remains the only blocker", blockProfile(["rich-text"]), () => {
    const result = buildPrePublishChecklist(page(locale("")), cfg)
    expect(h1Warnings(result)).toEqual([{
      code: "h1_missing", severity: "warning",
      message: "EN has no H1. Choose H1 for one heading in the text toolbar.",
      field: "content.blocks", locales: ["en"],
    }])
    expect(result.blockers.map((item) => item.code)).toEqual(["missing_heading"])
    expect(result.canPublish).toBe(false)
  })

  test("a chosen H1 and filled page Heading in each language allow Publish", blockProfile(["rich-text"]), () => {
    const result = buildPrePublishChecklist(page(locale("English", true), locale("Français", true)), cfg)
    expect(h1Warnings(result).map((item) => [item.code, item.params?.count, item.locales])).toEqual([
      ["h1_multiple", 2, ["en"]], ["h1_multiple", 2, ["fr"]],
    ])
    expect(result.blockers).toEqual([])
    expect(result.canPublish).toBe(true)
  })

  test("a language without visible blocks has no H1 warning", blockProfile(["rich-text"]), () => {
    const en = locale("")
    en.blocks = []
    const fr = locale("Français", true)
    fr.blocks.forEach((block) => { block.enabled = false })
    expect(h1Warnings(buildPrePublishChecklist(page(en, fr), cfg))).toEqual([])
  })

  test("default language is checked even when absent from enabledLocales", blockProfile(["rich-text"]), () => {
    const result = buildPrePublishChecklist(page(locale("English", true)), { ...cfg, enabledLocales: ["fr"] })
    expect(h1Warnings(result).map((item) => item.locales)).toEqual([["en"]])
  })
})
