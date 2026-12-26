import { describe, expect, it } from "vitest"
import { validate } from "convex-helpers/validators"
import { blockValidator, REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { isPlaceholderImage } from "@/convex/lib/blocks/primitives"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { blockProfile } from "@/test-utils/block-profile"
import { EMPTY_LOOKS, emptyLookBlock, isEmptyLook } from "./empty-looks"

const primary = (block: unknown) =>
  (block as { primary: Record<string, unknown> }).primary

describe("empty looks", () => {
  it("names the two looks and nothing else", () => {
    expect(EMPTY_LOOKS).toEqual(["sparse", "assistant"])
    expect(isEmptyLook("sparse")).toBe(true)
    expect(isEmptyLook("default")).toBe(false)
    expect(isEmptyLook(undefined)).toBe(false)
  })

  it("Hero with optional parts empty: no eyebrow, no buttons, grey image, sample description", blockProfile(["hero"]), () => {
    const sample = primary(createSampleBlock("hero"))
    const block = emptyLookBlock("hero", "sparse")
    const fields = primary(block)
    expect(fields.eyebrow).toBeUndefined()
    expect((block as { items: unknown[] }).items).toEqual([])
    expect(isPlaceholderImage(fields.image as never)).toBe(true)
    expect(fields.description).toBe(sample.description)
  })

  it("Hero as the assistant writes it: written text kept, image at its default", blockProfile(["hero"]), () => {
    const sample = primary(createSampleBlock("hero"))
    const fields = primary(emptyLookBlock("hero", "assistant"))
    expect(fields.description).toBe(sample.description)
    expect(fields.eyebrow).toBe(sample.eyebrow)
    expect(isPlaceholderImage(fields.image as never)).toBe(true)
  })

  it("a Contact Form with optional parts empty has an empty heading, as a visitor may meet it", blockProfile(["contact-form"]), () => {
    expect(isRichTextEmpty(primary(emptyLookBlock("contact-form", "sparse")).heading)).toBe(true)
    expect(isRichTextEmpty(primary(emptyLookBlock("contact-form", "assistant")).heading)).toBe(false)
  })

  it.each(
    REGISTERED_BLOCK_TYPES.flatMap((type) => EMPTY_LOOKS.map((look) => [type, look] as const))
  )("%s in the %s look is a valid stored block", (type, look) => {
    expect(() =>
      validate(blockValidator, emptyLookBlock(type, look), { throw: true })
    ).not.toThrow()
  })
})
