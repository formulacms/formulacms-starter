import { describe, expect, test, vi } from "vitest"
import { installedBlockDefs } from "../blocks"
import { assemblePageCreatorBlock, assembleOutline, buildPageCreatorFieldInstructions, pageCreatorBlockTypes } from "./contentWriterContract"
import { jobGenerationInput, writeUnitResult } from "../../cms/aiJobs"
import type { FixtureHeroBlock, fixtureHeroType } from "@/test-utils/fixture-blocks"
import { richTextToPlainText } from "../richtext/pmText"

// The site owner's own opening section: its link label and its button labels are the owner's.
const OPENING = "opening-section" as typeof fixtureHeroType
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { fixtureHeroDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { group, link, text } = await import("@/convex/lib/blocks/primitives")
  const { v } = await import("convex/values")
  const primary = group({
    ...fixtureHeroDef.primary.config.fields,
    eyebrowLinkLabel: text({ ownerOnly: true, shownWith: ["eyebrow", "eyebrowLink"] }).optional(),
    eyebrowLink: link({ pairsWith: "eyebrowLinkLabel" }),
  })
  const type = "opening-section"
  const validator = v.object({ id: v.string(), type: v.literal(type), enabled: v.boolean(), primary: primary.validator, items: fixtureHeroDef.items.validator })
  return withFixtureBlocks(await importOriginal(), { definitions: { [type]: { ...fixtureHeroDef, type, primary, validator } } })
})

const tag = (path: string, value: string) => `[${path}]${value}[/${path}]`
describe("Hero Page creator protocol", () => {
  test("the prompt is read at call time and ignores aiHint.fields", () => {
    const hint = installedBlockDefs[OPENING].aiHint
    const original = hint.fields
    try {
      hint.fields = "[invented]Do not request me[/invented]"
      const prompt = buildPageCreatorFieldInstructions(OPENING)
      expect(prompt).not.toContain("[invented]")
      // Owner 2026-12-14: link-paired labels belong to the owner.
      expect(prompt).not.toContain("[items[].label]")
      expect(prompt).toContain("[primary.description]")
      expect(prompt).toContain("Fill every editorial text field")
    } finally { hint.fields = original }
  })

  test("2026-12-06: unknown and owner-only tags refuse, and missing required text remains a gap", () => {
    const raw = [tag("primary.eyebrow", "News"), tag("primary.eyebrowLinkLabel", "Read more"), tag("primary.description", "Paragraph with [ordinary brackets] and **emphasis**."), tag("primary.image", "https://example.test/fake.png"), tag("items[].label", '["Buy"]')].join("\n")
    const parsed = assemblePageCreatorBlock(OPENING, raw)
    expect(parsed.parseGaps).toEqual([{ code: "parse_gap", field: "output" }])
    expect(parsed.block.primary).toMatchObject({ image: { url: "/block-placeholders/placeholder.png" } })
    expect(parsed.block).toMatchObject({ items: [] })
    expect(assemblePageCreatorBlock(OPENING, "no fields").parseGaps).toContainEqual({ code: "parse_gap", field: "primary.description" })
    expect(assemblePageCreatorBlock(OPENING, tag("primary.description", "A complete description")).parseGaps).toContainEqual({ code: "parse_gap", field: "primary.eyebrow" })
  })

  test("plain structured-looking text remains text; rich text alone is converted", () => {
    const parsed = assemblePageCreatorBlock(OPENING, [tag("primary.eyebrow", '{"note":"<b>Keep this</b>"}'), tag("primary.description", "First **bold** paragraph.\n\nLast [ordinary] paragraph.")].join("\n"))
    expect(parsed.parseGaps).toEqual([])
    expect(parsed.block.primary).toMatchObject({ eyebrow: '{"note":"<b>Keep this</b>"}' })
    expect(parsed.block.type).toBe(OPENING)
    const { primary } = parsed.block as unknown as FixtureHeroBlock
    expect(richTextToPlainText(primary.description)).toContain("Last [ordinary] paragraph.")
    expect(primary.description).toContain('"type":"bold"')
    // A2 owner order 2026-12-01: the description keeps the AI's paragraphs.
    expect(JSON.parse(primary.description).content).toHaveLength(2)
  })

  test.each([["en", "English"], ["fr", "French"]])("%s: mocked Hero generation saves owner blanks without repair", async (locale, language) => {
    const generate = vi.fn(async (input: { instructions: string; prompt: string }) => {
      expect(input.instructions).not.toContain("Button labels ≤")
      expect(input.prompt).not.toContain("[items[].label]")
      expect(input.prompt).not.toContain("[primary.eyebrowLinkLabel]")
      expect(input.prompt).not.toContain("items: 1")
      expect(input.instructions).toContain(language)
      return [tag("primary.eyebrow", language === "French" ? "Actualités" : "News"), tag("primary.description", language === "French" ? "Notre équipe." : "Our team.")].join("\n")
    })
    const raw = await generate(jobGenerationInput({
      kind: "write", title: "Team", locale, brief: "Team", outputContract: "page-creator", userPromptTemplate: "{brief}",
    }, { index: 0, blockType: OPENING, purpose: "Opening" }, []))
    const parsed = assemblePageCreatorBlock(OPENING, raw)
    const draft = writeUnitResult({}, parsed.block, parsed.parseGaps)
    expect(generate).toHaveBeenCalledOnce()
    expect(draft.state).toBe("saved")
    expect(draft.repair).toBeUndefined()
    expect(parsed.block.primary).toMatchObject({ eyebrowLinkLabel: "", eyebrowLink: { type: "none" } })
    expect(parsed.block.type).toBe(OPENING)
    const { items } = parsed.block as unknown as FixtureHeroBlock
    expect(items).toEqual([])
    expect(pageCreatorBlockTypes([], {})).toContain(OPENING)
    const missing = assemblePageCreatorBlock(OPENING, tag("primary.eyebrow", "News"))
    expect(writeUnitResult({}, missing.block, missing.parseGaps).repair?.gaps).toContainEqual({ code: "required_empty", field: "primary.description" })
  })

  test("a Hero may stand in any row, more than once", () => {
    const outline = assembleOutline(tag("outline", "- details | Details\n- opening-section | First\n- opening-section | Second"), ["details", OPENING] as never)
    expect(outline.outline.map((row) => row.type)).toEqual(["details", OPENING, OPENING])
  })
})
