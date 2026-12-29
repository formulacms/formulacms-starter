import { describe, expect, test, vi } from "vitest"
import * as blockRegistry from "../blocks/index"
import { blockDefs } from "../blocks/index"
import { blockFieldGaps, blockOutputShape } from "../blocks/requiredFields"
import { createSampleBlock } from "../blocks/sample"
import { group } from "../blocks/primitives"
import * as primitives from "../blocks/primitives"
import type { Id } from "../../_generated/dataModel"
import { writableRequiredGaps, assemblePageCreatorBlock, fullSentinelOutput } from "./contentWriterContract"
import { writeUnitResult } from "../../cms/aiJobs"

// Select the required fixture shape without depending on any removable Type.
const fixtureDef = Object.values(blockDefs).find(def => {
  const shape = blockOutputShape(def)
  return ["primary.eyebrow", "primary.eyebrowLink", "items[].label"].every(path => shape.some(field => field.path === path))
})
function fixture() {
  if (!fixtureDef) throw new Error("No registered definition has the paired-label/list fixture shape")
  const sample = createSampleBlock(fixtureDef.type) as ReturnType<typeof createSampleBlock> & { items: Record<string, unknown>[] }
  return { def: fixtureDef, sample }
}

// AI owns repair assertions; the core twin exercises Publish and move admission.
describe.skipIf(!fixtureDef)("review1/review2 AI completeness regressions", () => {
  test("review1 case 4: an empty items label stays owner-only without AI repair", () => {
    const { def, sample } = fixture()
    sample.items[0].label = ""
    expect(writableRequiredGaps(def, sample)).toEqual([])
    expect(writeUnitResult({}, sample)).toMatchObject({ state: "saved" })
    const raw = fullSentinelOutput(def.type)
    expect(raw).not.toContain("[items[].label]")
    const parsed = assemblePageCreatorBlock(def.type, raw)
    expect(parsed.parseGaps).toEqual([])
    const forbidden = assemblePageCreatorBlock(def.type, `${raw}\n[items[].label][""][/items[].label]`)
    expect(forbidden.parseGaps).toEqual([{ code: "parse_gap", field: "output" }])
  })

  test("an isolated standalone owner-only label tag is refused", () => {
    const { def } = fixture()
    const raw = fullSentinelOutput(def.type)
    expect(raw).not.toContain("[primary.eyebrowLinkLabel]")
    expect(assemblePageCreatorBlock(def.type, raw).parseGaps).toEqual([])
    const forbidden = assemblePageCreatorBlock(def.type, `${raw}\n[primary.eyebrowLinkLabel]Read more[/primary.eyebrowLinkLabel]`)
    expect(forbidden.parseGaps).toEqual([{ code: "parse_gap", field: "output" }])
  })

  test.each(["en", "fr"])("review1/review2 shared guard: AI repairs match Publish and move completeness gaps in %s", () => {
    const { def: registered, sample } = fixture()
    const def = { ...registered, primary: group({ ...registered.primary.config.fields, embed: primitives.embed(), table: primitives.table() }) }
    const read = vi.spyOn(blockRegistry, "readBlockDefinition").mockReturnValue(def as unknown as ReturnType<typeof blockRegistry.readBlockDefinition>)
    try {
      const valid = { ...sample, primary: { ...sample.primary, embed: { url: "https://example.test" }, table: { rows: [["Cell"]] } } }
      const samples = [
        { ...valid, enabled: false, primary: {}, items: [] },
        { ...valid, primary: { ...valid.primary, embed: { url: "" } } },
        { ...valid, primary: { ...valid.primary, table: { rows: [] } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "anchor", anchor: "#" } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "external", url: "#" } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "media", mediaId: "live-media-id" as Id<"media"> } } },
        { ...valid, primary: { ...valid.primary, eyebrow: "   " } },
        { ...valid, items: valid.items.map((row, i) => i ? row : { ...row, label: "" }) },
      ]
      for (const sample of samples) {
        const gaps = blockFieldGaps(def, sample, { warnOptional: true }).filter(gap => gap.code !== "placeholder_image")
        // AI never writes destinations, embeds or tables; its writable gaps must
        // nevertheless be backed by the very same gap or warning at Publish; paired labels remain owner-only.
        const repairs = writableRequiredGaps(def, sample)
        expect(repairs.length).toBe(sample === samples[6] ? 1 : 0)
        for (const repair of repairs) expect(gaps.some(gap => (gap.emptyPaths ?? [gap.path]).includes(repair.field))).toBe(true)
      }
    } finally { read.mockRestore() }
  })
})
