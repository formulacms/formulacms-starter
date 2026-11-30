import { describe, expect, test } from "vitest"
import { installedBlockDefs, INSTALLED_BLOCK_TYPES } from "../blocks"
import { assemblePageCreatorBlock, assembleOutline, buildPageCreatorFieldInstructions } from "./contentWriterContract"
import { richTextToPlainText } from "../richtext/pmText"

// BLOCK_TEST_PREREQUISITES prunes this AI fixture when Hero is not shipped.
const tag = (path: string, value: string) => `[${path}]${value}[/${path}]`
describe("Hero Page creator protocol", () => {
  test("the prompt is read at call time and ignores aiHint.fields", () => {
    const hint = installedBlockDefs["hero-with-image"].aiHint
    const original = hint.fields
    try {
      hint.fields = "[invented]Do not request me[/invented]"
      const prompt = buildPageCreatorFieldInstructions("hero-with-image")
      expect(prompt).not.toContain("[invented]")
      expect(prompt).not.toContain("[items[].label]")
      expect(prompt).toContain("[primary.description]")
      expect(prompt).toContain("optional, omit if not useful")
    } finally { hint.fields = original }
  })

  test("unknown paired tags are refused, active required fields remain gaps, and omitted lists stay valid", () => {
    const raw = [tag("primary.description", "Paragraph with [ordinary brackets] and **emphasis**."), tag("primary.image", "https://example.test/fake.png"), tag("items[].label", '["Buy"]')].join("\n")
    const parsed = assemblePageCreatorBlock("hero-with-image", raw)
    expect(parsed.parseGaps).toEqual([{ code: "parse_gap", field: "output" }])
    expect(parsed.block.primary).toMatchObject({ image: { url: "/block-placeholders/placeholder.png" } })
    expect(parsed.block).toMatchObject({ items: [] })
    expect(assemblePageCreatorBlock("hero-with-image", "no fields").parseGaps).toContainEqual({ code: "parse_gap", field: "primary.description" })
    expect(assemblePageCreatorBlock("hero-with-image", tag("primary.description", "A complete description")).parseGaps).toEqual([])
  })

  test("plain structured-looking text remains text; rich text alone is converted", () => {
    const parsed = assemblePageCreatorBlock("hero-with-image", [tag("primary.eyebrow", '{"note":"<b>Keep this</b>"}'), tag("primary.description", "First **bold** paragraph.\n\nLast [ordinary] paragraph.")].join("\n"))
    expect(parsed.parseGaps).toEqual([])
    expect(parsed.block.primary).toMatchObject({ eyebrow: '{"note":"<b>Keep this</b>"}' })
    if (parsed.block.type !== "hero-with-image") throw new Error("Wrong block")
    expect(richTextToPlainText(parsed.block.primary.description)).toContain("Last [ordinary] paragraph.")
    expect(parsed.block.primary.description).toContain('"type":"bold"')
  })

  test("opener blocks survive only in the first row, at most once", () => {
    const detail = INSTALLED_BLOCK_TYPES.find((type) => !("opensPage" in installedBlockDefs[type] && installedBlockDefs[type].opensPage))!
    const outline = assembleOutline(tag("outline", `- hero-with-image | Open\n- hero-with-image | Duplicate\n- ${detail} | Details\n- hero-with-image | Late opener`), INSTALLED_BLOCK_TYPES)
    expect(outline.outline.map((row) => row.type)).toEqual(["hero-with-image", detail])
    const late = assembleOutline(tag("outline", `- ${detail} | Details\n- hero-with-image | Late`), INSTALLED_BLOCK_TYPES)
    expect(late.outline).toHaveLength(1)
  })
})
