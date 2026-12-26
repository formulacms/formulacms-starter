import { blockProfileAny, blockProfile, createInstalledDefaultBlock } from "@/test-utils/block-profile"
import { describe, expect, test } from "vitest"
import { validate } from "convex-helpers/validators"
import { BLOCK_GROUPS, BLOCK_METADATA, BLOCK_TYPES, type BlockMetadata } from "./builder"
import { blockValidator } from "@/convex/lib/blocks"

describe("createDefaultBlock", () => {
  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)("%s default is schema-valid", blockProfileAny(BLOCK_TYPES), (type) => {
    const block = createInstalledDefaultBlock(type)
    expect(block.type).toBe(type)
    expect(typeof block.id).toBe("string")
    expect(block.enabled).toBe(true)
    // Throws (failing the test) if the default violates the block union.
    expect(validate(blockValidator, block, { throw: true })).toBe(true)
  })

  test("defaults include every registered primary field", blockProfile(["hero"]), () => {
    const hero = createInstalledDefaultBlock("hero")
    expect(hero.primary).toEqual({
      heading: '{"type":"doc","content":[{"type":"heading","attrs":{"level":1}}]}',
      eyebrow: "",
      eyebrowLinkLabel: "",
      eyebrowLink: { type: "none" },
      description: '{"type":"doc","content":[{"type":"paragraph"}]}',
      image: {
        url: "/block-placeholders/placeholder.png",
        width: 1200,
        height: 800,
        alt: "",
      },
    })
  })

  test("defaults are cloned per call — no shared references", blockProfile(["hero"]), () => {
    const a = createInstalledDefaultBlock("hero")
    const b = createInstalledDefaultBlock("hero")
    expect(a.primary).not.toBe(b.primary)
    expect((a as { items: unknown[] }).items).not.toBe(
      (b as { items: unknown[] }).items
    )
    // Mutating one must not leak into the other.
    ;(a.primary as { description: string }).description = "changed"
    expect((b.primary as { description: string }).description).toBe(
      '{"type":"doc","content":[{"type":"paragraph"}]}'
    )
  })
})

describe("block picker taxonomy", () => {
  test("exposes the governed picker groups in scan order", () => {
    expect(BLOCK_GROUPS).toEqual([
      { id: "heroes", label: "Heroes" },
      { id: "cta", label: "CTA" },
      { id: "faq", label: "FAQ" },
      { id: "features", label: "Features" },
      { id: "forms", label: "Forms" },
      { id: "body-copy", label: "Body copy" },
      { id: "misc", label: "Misc" },
    ])
  })

  test("homes shipped forms and body copy outside the misc fallback", blockProfile(["rich-text"]), () => {
    expect(BLOCK_METADATA["rich-text"]!.group).toBe("body-copy")
    // Form ships; the parked Site Search block has no picker metadata.
    const optionalMetadata: Partial<Record<string, BlockMetadata>> =
      BLOCK_METADATA
    for (const [type, group] of [["contact-form", "forms"]] as const) {
      const metadata = optionalMetadata[type]
      if (metadata) expect(metadata.group, type).toBe(group)
    }
    expect(optionalMetadata["site-search"]).toBeUndefined()
  })
})
