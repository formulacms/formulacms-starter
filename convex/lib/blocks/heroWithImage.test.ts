import { describe, expect, test } from "vitest"
import { validate } from "convex-helpers/validators"
import { heroWithImageBlock, heroWithImageDef } from "./heroWithImage"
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
    expect(codes(blockFieldGaps(heroWithImageDef, specimen))).toEqual([
      { code: "link_pair", path: "primary.eyebrowLink", kind: "link" },
      { code: "placeholder_image", path: "primary.image", kind: "image" },
      { code: "link_pair", path: "items.0.link", kind: "link" },
      { code: "link_pair", path: "items.1.link", kind: "link" },
    ])
    expect(fieldPath("fr", specimen, "items.0.link")).toBe(
      "content.fr.blocks.hero-with-image.items[0].link"
    )
    expect(specimen).toEqual(before)
  })

  test("Hero exposes description and optional eyebrow, never the eyebrow or button pair labels", () => {
    expect(
      blockOutputShape(heroWithImageDef)
        .filter((field) => field.writable)
        .map((field) => field.path)
    ).toEqual(["primary.eyebrow", "primary.description"])
  })
})

describe("Hero's widen-only owner rule", () => {
  test.each([preChangeSample, specimen])(
    "keeps pre-change sample and specimen schema-valid",
    (value) => {
      expect(validate(heroWithImageBlock, value, { throw: true })).toBe(true)
    }
  )

  test("only eyebrow widens; neutral links and an empty button array remain valid", () => {
    expect(isOptionalField(heroWithImageDef.primary.config.fields.image)).toBe(
      false
    )
    expect(
      isOptionalField(heroWithImageDef.primary.config.fields.description)
    ).toBe(false)
    expect(
      isOptionalField(heroWithImageDef.primary.config.fields.eyebrow)
    ).toBe(true)
    expect(
      isOptionalField(heroWithImageDef.primary.config.fields.eyebrowLink)
    ).toBe(false)
    expect(isOptionalField(heroWithImageDef.items)).toBe(false)
    expect(heroWithImageDef.items.config.max).toBe(2)
    expect(isOptionalField(button.config.fields.label)).toBe(false)
    expect(isOptionalField(button.config.fields.link)).toBe(false)
    const value = structuredClone(preChangeSample)
    const primary = {
      description: value.primary.description,
      image: value.primary.image,
      eyebrowLink: { type: "none" },
    }
    expect(validate(heroWithImageBlock, { ...value, primary, items: [] })).toBe(
      true
    )
    expect(
      blockFieldGaps(heroWithImageDef, { ...value, primary, items: [] })
    ).toEqual([])
    expect(
      validate(heroWithImageBlock, {
        ...value,
        primary,
        items: [
          { label: "", link: { type: "none" }, withIcon: false, enabled: true },
        ],
      })
    ).toBe(true)
    expect(
      codes(
        blockFieldGaps(heroWithImageDef, {
          ...value,
          primary,
          items: [{ label: "", link: { type: "none" }, withIcon: false, enabled: true }],
        })
      )
    ).toEqual([{ code: "link_pair", path: "items.0.link", kind: "link" }])
  })
})
