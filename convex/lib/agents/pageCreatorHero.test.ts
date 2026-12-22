import { describe, expect, test, vi } from "vitest"
import { installedBlockDefs, INSTALLED_BLOCK_TYPES } from "../blocks"
import { assemblePageCreatorBlock, assembleOutline, buildPageCreatorFieldInstructions, pageCreatorBlockTypes } from "./contentWriterContract"
import { jobGenerationInput, writeUnitResult } from "../../cms/aiJobs"
import { richTextToPlainText } from "../richtext/pmText"

// BLOCK_TEST_PREREQUISITES prunes this AI fixture when Hero is not shipped.
const tag = (path: string, value: string) => `[${path}]${value}[/${path}]`
describe("Hero Page creator protocol", () => {
  test("the prompt is read at call time and ignores aiHint.fields", () => {
    const hint = installedBlockDefs["hero"].aiHint
    const original = hint.fields
    try {
      hint.fields = "[invented]Do not request me[/invented]"
      const prompt = buildPageCreatorFieldInstructions("hero")
      expect(prompt).not.toContain("[invented]")
      // Owner 2026-12-14: link-paired labels belong to the owner.
      expect(prompt).not.toContain("[items[].label]")
      expect(prompt).toContain("[primary.description]")
      expect(prompt).toContain("Fill every editorial text field")
    } finally { hint.fields = original }
  })

  test("2026-12-06: unknown and owner-only tags refuse, and missing required text remains a gap", () => {
    const raw = [tag("primary.eyebrow", "News"), tag("primary.eyebrowLinkLabel", "Read more"), tag("primary.description", "Paragraph with [ordinary brackets] and **emphasis**."), tag("primary.image", "https://example.test/fake.png"), tag("items[].label", '["Buy"]')].join("\n")
    const parsed = assemblePageCreatorBlock("hero", raw)
    expect(parsed.parseGaps).toEqual([{ code: "parse_gap", field: "output" }])
    expect(parsed.block.primary).toMatchObject({ image: { url: "/block-placeholders/placeholder.png" } })
    expect(parsed.block).toMatchObject({ items: [] })
    expect(assemblePageCreatorBlock("hero", "no fields").parseGaps).toContainEqual({ code: "parse_gap", field: "primary.description" })
    expect(assemblePageCreatorBlock("hero", tag("primary.description", "A complete description")).parseGaps).toContainEqual({ code: "parse_gap", field: "primary.eyebrow" })
  })

  test("plain structured-looking text remains text; rich text alone is converted", () => {
    const parsed = assemblePageCreatorBlock("hero", [tag("primary.eyebrow", '{"note":"<b>Keep this</b>"}'), tag("primary.description", "First **bold** paragraph.\n\nLast [ordinary] paragraph.")].join("\n"))
    expect(parsed.parseGaps).toEqual([])
    expect(parsed.block.primary).toMatchObject({ eyebrow: '{"note":"<b>Keep this</b>"}' })
    if (parsed.block.type !== "hero") throw new Error("Wrong block")
    expect(richTextToPlainText(parsed.block.primary.description)).toContain("Last [ordinary] paragraph.")
    expect(parsed.block.primary.description).toContain('"type":"bold"')
    // A2 owner order 2026-12-01: the description keeps the AI's paragraphs.
    expect(JSON.parse(parsed.block.primary.description).content).toHaveLength(2)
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
    }, { index: 0, blockType: "hero", purpose: "Opening" }, []))
    const parsed = assemblePageCreatorBlock("hero", raw)
    const draft = writeUnitResult({}, parsed.block, parsed.parseGaps)
    expect(generate).toHaveBeenCalledOnce()
    expect(draft.state).toBe("saved")
    expect(draft.repair).toBeUndefined()
    expect(parsed.block.primary).toMatchObject({ eyebrowLinkLabel: "", eyebrowLink: { type: "none" } })
    if (parsed.block.type !== "hero") throw new Error("Wrong block")
    expect(parsed.block.items).toEqual([])
    expect(pageCreatorBlockTypes([], {})).toContain("hero")
    const missing = assemblePageCreatorBlock("hero", tag("primary.eyebrow", "News"))
    expect(writeUnitResult({}, missing.block, missing.parseGaps).repair?.gaps).toContainEqual({ code: "required_empty", field: "primary.description" })
  })

  test("opener blocks survive only in the first row, at most once", () => {
    const detail = INSTALLED_BLOCK_TYPES.find((type) => !("opensPage" in installedBlockDefs[type] && installedBlockDefs[type].opensPage))!
    const outline = assembleOutline(tag("outline", `- hero | Open\n- hero | Duplicate\n- ${detail} | Details\n- hero | Late opener`), INSTALLED_BLOCK_TYPES)
    expect(outline.outline.map((row) => row.type)).toEqual(["hero", detail])
    const late = assembleOutline(tag("outline", `- ${detail} | Details\n- hero | Late`), INSTALLED_BLOCK_TYPES)
    expect(late.outline).toHaveLength(1)
  })
})
