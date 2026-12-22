import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test } from "vitest"
import { richText } from "./primitives"

import { validateFieldMapRichText, validateBlocksRichText } from "./validate"

const heading = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Title" }],
    },
  ],
})

describe("block rich-text validation tiers", () => {
  test("registered bodies keep their contract without rewriting: Rich text takes headings, the Hero description refuses them", blockProfile([]), () => {
    const body = createSampleBlock("rich-text")
    const block = { ...body, primary: { ...body.primary, body: heading } }
    const before = JSON.stringify(block)
    expect(() => validateBlocksRichText([block])).not.toThrow()
    expect(JSON.stringify(block)).toBe(before)
    const hero = createSampleBlock("hero")
    for (const description of [
      heading,
      JSON.stringify({
        type: "doc",
        content: [{ type: "blockquote", content: [{ type: "paragraph" }] }],
      }),
    ]) {
      const refused = { ...hero, primary: { ...hero.primary, description } }
      const bytes = JSON.stringify(refused)
      expect(() => validateBlocksRichText([refused])).toThrow(/heading|blockquote/)
      expect(JSON.stringify(refused)).toBe(bytes)
    }
  })

  test("field-map validation defaults to the same raw write check", () => {
    const fields = { title: richText({ profile: "inline" }) }
    const values = { title: heading }
    expect(() => validateFieldMapRichText(fields, values)).toThrow()
    expect(() =>
      validateFieldMapRichText(fields, values, "legacy")
    ).not.toThrow()
    expect(values.title).toBe(heading)
  })

  test.each(["inline", "basic", "full"] as const)(
    "refuses non-JSON authored %s writes while legacy reads remain explicit",
    (profile) => {
      const fields = { body: richText({ profile }) }
      const values = { body: "<p>Legacy HTML</p>" }
      expect(() => validateFieldMapRichText(fields, values)).toThrow()
      expect(() =>
        validateFieldMapRichText(fields, values, "legacy")
      ).not.toThrow()
      expect(values.body).toBe("<p>Legacy HTML</p>")
    }
  )

  test("D2 activates strict title writes; legacy reads remain explicit", () => {
    const fields = { title: richText({ contract: "title" }) }
    const value = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph" }],
    })
    expect(() => validateFieldMapRichText(fields, { title: value })).toThrow()
    expect(() =>
      validateFieldMapRichText(fields, { title: value }, "legacy")
    ).not.toThrow()
  })
})
