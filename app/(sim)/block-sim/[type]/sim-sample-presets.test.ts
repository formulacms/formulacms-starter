import { vi } from "vitest"
import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { expect, test } from "vitest"
import { createSampleBlock } from "@/lib/blocks/sample"
import { sampleFields, validSampleValue } from "./sim-sample-state"
import { buildSamplePresets } from "./sim-sample-presets"
for (const type of [bannerType, articleType] as const) {
  test(`${type} has one definition-owned sample per content language`, blockProfile([]), () => {
    const fields = sampleFields(createSampleBlock(type))
    for (const locale of ["en", "fr"]) {
      const presets = buildSamplePresets(type, fields, locale)
      expect(Object.keys(presets)).toEqual(["default"])
      const definitionFields = sampleFields(createSampleBlock(type, { locale }))
      expect(presets.default).toEqual(Object.fromEntries(definitionFields.map(field => [field.path, field.value])))
      expect(Object.keys(presets.default).length).toBeGreaterThan(0)
      for (const [path, value] of Object.entries(presets.default)) {
        expect(path).not.toMatch(/\.id$/)
        expect(validSampleValue(fields.find(field => field.path === path)!, value)).toBe(true)
      }
    }
    expect(buildSamplePresets(type, fields, "fr").default).not.toEqual(buildSamplePresets(type, fields, "en").default)
  })
}
