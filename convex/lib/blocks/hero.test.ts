import { describe, expect, test } from "vitest"
import { validate } from "convex-helpers/validators"
import { heroBlock, heroDef } from "./hero"
import { button } from "./fields"
import {
  blockFieldGaps,
  blockOutputShape,
  fieldPath,
  isOptionalField,
} from "./requiredFields"
import specimen from "./__fixtures__/page-creator-hero.json"
import preChangeSample from "./__fixtures__/pre-change-hero-sample.json"

const codes = (gaps: ReturnType<typeof blockFieldGaps>) =>
  gaps.map(({ code, path, kind }) => ({ code, path, kind }))

describe("Hero field gaps and output shape", () => {
  test("the owner's AI specimen has exactly four actionable gaps; optional icons are ignored", () => {
    const before = structuredClone(specimen)
    expect(codes(blockFieldGaps(heroDef, specimen))).toEqual([
      { code: "link_pair", path: "primary.eyebrowLink", kind: "link" },
      { code: "placeholder_image", path: "primary.image", kind: "image" },
      { code: "link_pair", path: "items.0.link", kind: "link" },
      { code: "link_pair", path: "items.1.link", kind: "link" },
    ])
    expect(fieldPath("fr", specimen, "items.0.link")).toBe(
      "content.fr.blocks.hero.items[0].link"
    )
    expect(specimen).toEqual(before)
  })

  test("Hero exposes editorial text and excludes owner-only pair labels", () => {
    expect(
      blockOutputShape(heroDef)
        .filter((field) => field.writable)
        .map((field) => field.path)
    ).toEqual(["primary.eyebrow", "primary.description"])
  })
})

describe("Hero's widen-only owner rule", () => {
  test.each([preChangeSample, specimen])(
    "keeps pre-change sample and specimen schema-valid",
    (value) => {
      expect(validate(heroBlock, value, { throw: true })).toBe(true)
    }
  )

  test("2026-12-06: legacy storage stays valid, but empty required content blocks Publish", () => {
    expect(isOptionalField(heroDef.primary.config.fields.image)).toBe(
      false
    )
    expect(
      isOptionalField(heroDef.primary.config.fields.description)
    ).toBe(false)
    expect(
      isOptionalField(heroDef.primary.config.fields.eyebrow)
    ).toBe(true)
    expect(
      isOptionalField(heroDef.primary.config.fields.eyebrowLink)
    ).toBe(false)
    expect(isOptionalField(heroDef.items)).toBe(false)
    expect(heroDef.items.config.max).toBe(2)
    expect(isOptionalField(button.config.fields.label)).toBe(false)
    expect(isOptionalField(button.config.fields.link)).toBe(false)
    const value = structuredClone(preChangeSample)
    const primary = {
      description: value.primary.description,
      image: value.primary.image,
      eyebrowLink: { type: "none" },
    }
    expect(validate(heroBlock, { ...value, primary, items: [] })).toBe(
      true
    )
    expect(codes(blockFieldGaps(heroDef, { ...value, primary, items: [] }))).toEqual([
      { code: "required_empty", path: "items", kind: "list" },
      { code: "required_empty", path: "primary.eyebrow", kind: "text" },
      { code: "link_pair", path: "primary.eyebrowLink", kind: "link" },
    ])
    expect(
      validate(heroBlock, {
        ...value,
        primary,
        items: [
          { label: "", link: { type: "none" }, withIcon: false, enabled: true },
        ],
      })
    ).toBe(true)
    expect(
      codes(
        blockFieldGaps(heroDef, {
          ...value,
          primary,
          items: [{ label: "", link: { type: "none" }, withIcon: false, enabled: true }],
        })
      )
    ).toEqual([
      { code: "required_empty", path: "primary.eyebrow", kind: "text" },
      { code: "link_pair", path: "primary.eyebrowLink", kind: "link" },
      { code: "link_pair", path: "items.0.link", kind: "link" },
    ])
  })
})
