import { describe, expect, test, vi } from "vitest"
import type { Doc } from "./_generated/dataModel"
import { createSampleBlock } from "./lib/blocks/sample"
import { asFixtureForm, asFixtureProse, fixtureAsBlock, fixtureFormType, fixtureProseType } from "@/test-utils/fixture-blocks"
import { buildPrePublishChecklist } from "./lib/publishing/checklist"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})

const heading = (text: string, level = 1) => JSON.stringify({
  type: "doc", content: [{ type: "heading", attrs: { level }, content: text ? [{ type: "text", text }] : [] }],
})
const cfg = { defaultLocale: "en", enabledLocales: ["en", "fr"] }
function locale(title: string, h1 = 0) {
  const blocks = Array.from({ length: h1 || 1 }, () => asFixtureProse(createSampleBlock(fixtureProseType)))
  if (h1) for (const block of blocks) block.primary.heading = heading("Chosen H1")
  return { title, blocks: blocks.map(fixtureAsBlock) }
}
function page(en: ReturnType<typeof locale>, fr = locale("Français")): Doc<"pages"> {
  return { _id: "page", pageType: "page", content: { en, fr } } as unknown as Doc<"pages">
}
const h1Warnings = (value: ReturnType<typeof buildPrePublishChecklist>) =>
  value.warnings.filter((item) => item.code === "h1_missing" || item.code === "h1_multiple")

describe("H1 checklist warnings", () => {
  test("French with two H1 warns; English with one does not", () => {
    const result = buildPrePublishChecklist(page(locale("English", 1), locale("Français", 2)), cfg)
    expect(h1Warnings(result)).toEqual([{
      code: "h1_multiple", severity: "warning", params: { count: 2 },
      message: "FR has 2 H1 headings. Keep H1 on one heading.",
      field: "content.blocks", locales: ["fr"],
    }])
    expect(result.canPublish).toBe(true)
    expect(result.blockers).toEqual([])
  })

  test("a page whose sections hold no H1 warns; the empty name is the only blocker", () => {
    const result = buildPrePublishChecklist(page(locale(""), locale("Français", 1)), cfg)
    expect(h1Warnings(result)).toEqual([{
      code: "h1_missing", severity: "warning",
      message: "EN has no H1. Choose H1 for one heading in the text toolbar.",
      field: "content.blocks", locales: ["en"],
    }])
    expect(result.blockers.map((item) => item.code)).toEqual(["missing_default_locale_title"])
    expect(result.canPublish).toBe(false)
  })

  test("a page with only a form section whose title has no words gives no H1 warning", () => {
    const form = asFixtureForm(createSampleBlock(fixtureFormType))
    form.primary.heading = heading("")
    const result = buildPrePublishChecklist(page({ title: "Contact", blocks: [fixtureAsBlock(form)] }, locale("Français", 1)), cfg)
    expect(result.canPublish).toBe(true)
    expect(h1Warnings(result)).toEqual([])
  })

  test("one chosen H1 and a name in each language give no warning", () => {
    const result = buildPrePublishChecklist(page(locale("English", 1), locale("Français", 1)), cfg)
    expect(h1Warnings(result)).toEqual([])
    expect(result.blockers).toEqual([])
    expect(result.canPublish).toBe(true)
  })

  test("a language without visible blocks has no H1 warning", () => {
    const en = locale("")
    en.blocks = []
    const fr = locale("Français", 1)
    fr.blocks.forEach((block) => { block.enabled = false })
    expect(h1Warnings(buildPrePublishChecklist(page(en, fr), cfg))).toEqual([])
  })

  test("default language is checked even when absent from enabledLocales", () => {
    const result = buildPrePublishChecklist(page(locale("English", 2), locale("Français", 1)), { ...cfg, enabledLocales: ["fr"] })
    expect(h1Warnings(result).map((item) => item.locales)).toEqual([["en"]])
  })
})
