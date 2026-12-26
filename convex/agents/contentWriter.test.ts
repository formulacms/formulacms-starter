// Tests for the *pure* assembly half of the content writer agent — given a
// model response, build a same-type Block with the editorial text in place
// and the structural fields at their schema defaults. The LLM call itself
// isn't exercised here; that's the smoke pass.
//
// The ADR-013 trust claim depends on two assertions being load-bearing:
//   1. The output surface contains ONLY editorial text — no href, no image
//      URL/id, no pageId.
//   2. The result is a valid `Block` (closed-union; rich-text fields validate
//      against their profile).
import { describe, expect, test, vi } from "vitest"
import { ConvexError } from "convex/values"
import {
  buildBlockFieldInstructions,
  pageCreatorBlockTypes,
  assembleOutline,
  assembleBlock,
  assemblePageCreatorBlock,
  fullSentinelOutput,
  assembleCompletePageCreatorBlock,
  OUTLINE_MAX_BLOCKS,
  refineRichTextSegments,
} from "../lib/agents/contentWriterContract"
import { validateBlocksRichText } from "../lib/blocks/validate"
import { fixtureCardsType, fixtureOfferType } from "@/test-utils/fixture-blocks"
import { blockFieldGaps } from "../lib/blocks/requiredFields"
import { INSTALLED_BLOCK_TYPES, readBlockDefinition, type Block } from "../lib/blocks"

// The writer is proved on blocks of its own, so the proof stays when the owner deletes a block.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

/** Walk an arbitrary value and assert no `href`, `src`, or `pageId` key carries
 *  a non-empty string. The schema defaults set these to "" so we treat "" and
 *  null/undefined as the agent NOT having populated them; anything else means
 *  the agent reached past its editorial surface (mechanism 2 breach). */
function assertNoLinksOrImages(value: unknown): void {
  function walk(v: unknown, path: string): void {
    if (v === null || v === undefined) return
    if (Array.isArray(v)) {
      v.forEach((item, i) => walk(item, `${path}[${i}]`))
      return
    }
    if (typeof v === "object") {
      for (const [k, child] of Object.entries(v)) {
        if (
          (k === "href" || k === "src" || k === "pageId") &&
          typeof child === "string"
        ) {
          expect(child, `${path}.${k} must stay empty`).toBe("")
        }
        walk(child, `${path}.${k}`)
      }
    }
  }
  walk(value, "$")
}

describe("assembleBlock", () => {
  test("every rich-text field validates against its declared profile", () => {
    // validateBlocksRichText throws ConvexError on failure — passing through
    // is the assertion. Cover every installed content shape in one pass.
    const blocks: Block[] = INSTALLED_BLOCK_TYPES.map((type) =>
      assembleBlock(type, fullSentinelOutput(type))
    )
    expect(() => validateBlocksRichText(blocks)).not.toThrow()
  })

  test("never carries `marks` on text nodes (agent can't sneak in a link)", () => {
    const blocks: Block[] = INSTALLED_BLOCK_TYPES.map((type) =>
      assembleBlock(type, fullSentinelOutput(type))
    )
    for (const s of blocks) {
      const json = JSON.stringify(s)
      expect(json.includes('"marks"')).toBe(false)
      expect(json.includes('"type":"link"')).toBe(false)
      expect(json.includes('"type":"image"')).toBe(false)
    }
  })

  test("an unknown tagged field never reaches the block and makes the answer refuse", () => {
    for (const type of INSTALLED_BLOCK_TYPES) {
      const noisy = `${fullSentinelOutput(type)}\n\n[href]\nhttps://evil.example.com\n[/href]\n[image]\nhttps://x.png\n[/image]`
      const { block } = assemblePageCreatorBlock(type, noisy)
      assertNoLinksOrImages(block)
      expect(JSON.stringify(block).includes("evil.example.com")).toBe(false)
      expect(JSON.stringify(block).includes("x.png")).toBe(false)
      expect(() => assembleBlock(type, noisy)).toThrow("AI_JOB_REQUIRED_FIELDS_MISSING")
    }
  })

  test("a model that returns no tags leaves a typed default and, when a required field is writable, refuses", () => {
    for (const type of INSTALLED_BLOCK_TYPES) {
      const { block } = assemblePageCreatorBlock(type, "lorem ipsum free-form prose, no tags")
      expect(block.type).toBe(type)
      expect(() => validateBlocksRichText([block])).not.toThrow()
      assertNoLinksOrImages(block)
    }
    expect(() => assembleBlock(fixtureCardsType, "lorem ipsum free-form prose, no tags")).toThrow("AI_JOB_REQUIRED_FIELDS_MISSING")
  })
})

describe("refineRichTextSegments", () => {
  // Deterministic stub instead of the LLM — we're testing the walker, not
  // the model. Uppercase makes substitutions obvious in assertions.
  const upper = (s: string) => Promise.resolve(s.toUpperCase())

  const docWithMarks = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hello " },
          { type: "text", text: "world", marks: [{ type: "bold" }] },
        ],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "click here",
            marks: [{ type: "link", attrs: { href: "/x" } }],
          },
        ],
      },
    ],
  }

  test("preserves marks, structure, and link attrs byte-for-byte", async () => {
    const out = await refineRichTextSegments(
      JSON.stringify(docWithMarks),
      upper
    )
    const parsed = JSON.parse(out)
    expect(parsed.type).toBe("doc")
    expect(parsed.content).toHaveLength(2)
    // Marks survive.
    expect(parsed.content[0].content[1].marks[0].type).toBe("bold")
    expect(parsed.content[1].content[0].marks[0].type).toBe("link")
    // Link attrs (href) survive — the agent never touched them.
    expect(parsed.content[1].content[0].marks[0].attrs.href).toBe("/x")
    // The text DID change (refiner was applied).
    expect(parsed.content[0].content[0].text).toBe("HELLO ")
    expect(parsed.content[0].content[1].text).toBe("WORLD")
    expect(parsed.content[1].content[0].text).toBe("CLICK HERE")
  })

  test("non-PM input passes through unchanged (lenient, ADR-0009)", async () => {
    const legacy = "<p>old HTML</p>"
    expect(await refineRichTextSegments(legacy, upper)).toBe(legacy)
    expect(await refineRichTextSegments("not json at all", upper)).toBe(
      "not json at all"
    )
  })

  test("empty doc round-trips", async () => {
    const empty = JSON.stringify({ type: "doc", content: [] })
    expect(await refineRichTextSegments(empty, upper)).toBe(empty)
  })

  test("bounds refiner fan-out concurrency (AI-01)", async () => {
    const manySegments = {
      type: "doc",
      content: Array.from({ length: 12 }, (_, i) => ({
        type: "paragraph",
        content: [{ type: "text", text: `segment ${i}` }],
      })),
    }
    let active = 0
    let peak = 0
    const refiner = async (s: string) => {
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return s.toUpperCase()
    }
    const out = await refineRichTextSegments(
      JSON.stringify(manySegments),
      refiner,
      3
    )
    expect(peak).toBeLessThanOrEqual(3)
    expect(peak).toBe(3)
    // Bounding must not reorder or drop segments.
    const parsed = JSON.parse(out)
    expect(parsed.content).toHaveLength(12)
    expect(parsed.content[0].content[0].text).toBe("SEGMENT 0")
    expect(parsed.content[11].content[0].text).toBe("SEGMENT 11")
  })

  test("does NOT introduce new marks or new node types", async () => {
    const out = await refineRichTextSegments(
      JSON.stringify(docWithMarks),
      upper
    )
    // Same set of node/mark types as the input. No `link` mark added to the
    // first paragraph; no fresh `bold` on the link paragraph.
    const seenNodeTypes = new Set<string>()
    const seenMarkTypes = new Set<string>()
    function walk(n: {
      type?: unknown
      content?: unknown
      marks?: unknown
    }): void {
      if (typeof n.type === "string") seenNodeTypes.add(n.type)
      if (Array.isArray(n.marks)) {
        for (const m of n.marks) {
          if (m && typeof (m as { type?: unknown }).type === "string") {
            seenMarkTypes.add((m as { type: string }).type)
          }
        }
      }
      if (Array.isArray(n.content)) for (const c of n.content) walk(c)
    }
    walk(JSON.parse(out))
    expect([...seenNodeTypes].sort()).toEqual(["doc", "paragraph", "text"])
    expect([...seenMarkTypes].sort()).toEqual(["bold", "link"])
  })
})

describe("assembleOutline", () => {


  test("throws OUTLINE_EMPTY when every row references an unknown type", () => {
    const raw = `
[title]x[/title]
[slug]x[/slug]
[metaTitle]x[/metaTitle]
[metaDescription]x[/metaDescription]
[outline]
- newsletter | a
- testimonials | b
[/outline]
`
    expect(() => assembleOutline(raw, INSTALLED_BLOCK_TYPES)).toThrow(ConvexError)
    expect(() => assembleOutline(raw, INSTALLED_BLOCK_TYPES)).toThrow(/OUTLINE_EMPTY/)
  })

  test("caps the outline at OUTLINE_MAX_BLOCKS", () => {
    const lines = Array.from(
      { length: 15 },
      (_, i) => `- ${fixtureCardsType} | row ${i}`
    ).join("\n")
    const raw = `[title]x[/title][slug]x[/slug][metaTitle]x[/metaTitle][metaDescription]x[/metaDescription][outline]\n${lines}\n[/outline]`
    const o = assembleOutline(raw, INSTALLED_BLOCK_TYPES)
    expect(o.outline.length).toBe(OUTLINE_MAX_BLOCKS)
  })

  test("tolerates em-dash / hyphen as the type|purpose separator", () => {
    const raw = `[title]x[/title][slug]x[/slug][metaTitle]x[/metaTitle][metaDescription]x[/metaDescription][outline]\n- ${fixtureCardsType} — first\n[/outline]`
    const o = assembleOutline(raw, INSTALLED_BLOCK_TYPES)
    expect(o.outline.map((r) => r.type)).toEqual([fixtureCardsType])
  })

  test("falls back to slugified title when [slug] is missing", () => {
    const raw = `[title]Bright New Page[/title][metaTitle]x[/metaTitle][metaDescription]x[/metaDescription][outline]\n- ${fixtureCardsType} | a\n[/outline]`
    const o = assembleOutline(raw, INSTALLED_BLOCK_TYPES)
    expect(o.slug).toBe("bright-new-page")
  })

  test("re-slugifies a model-supplied slug so wonky chars can't leak through", () => {
    const raw = `[title]x[/title][slug]Hello World! / "<page>"[/slug][metaTitle]x[/metaTitle][metaDescription]x[/metaDescription][outline]\n- ${fixtureCardsType} | a\n[/outline]`
    const o = assembleOutline(raw, INSTALLED_BLOCK_TYPES)
    expect(o.slug).toMatch(/^[a-z0-9-]+$/)
    expect(o.slug.startsWith("hello")).toBe(true)
  })

  test("rejects outline rows with empty purpose", () => {
    const raw = `[title]x[/title][slug]x[/slug][metaTitle]x[/metaTitle][metaDescription]x[/metaDescription][outline]\n- ${fixtureCardsType} |\n[/outline]`
    expect(() => assembleOutline(raw, INSTALLED_BLOCK_TYPES)).toThrow(/OUTLINE_EMPTY/)
  })
})


describe("R3 one-shot Page creator admission", () => {
  test.each(["missing", "unknown", "duplicate"])("refuses %s instead of discarding admission gaps", (kind) => {
    const complete = fullSentinelOutput(fixtureOfferType)
    expect(assembleCompletePageCreatorBlock(fixtureOfferType, complete)).toMatchObject({ type: fixtureOfferType })
    const raw = kind === "missing" ? "" : kind === "unknown" ? `${complete}\n[invented]copy[/invented]` : `${complete}\n${complete}`
    expect(() => assembleCompletePageCreatorBlock(fixtureOfferType, raw)).toThrow("INVALID_OUTPUT")
  })
  test("owner 2026-12-06 requires rows even for storage zero-min lists", () => {
    expect(() => assembleCompletePageCreatorBlock(fixtureCardsType, "[primary.heading]Agency[/primary.heading]\n[primary.intro]Description[/primary.intro]")).toThrow("INVALID_OUTPUT")
  })
})

test("R1 AI asks for editorial text and leaves button labels and destinations for the owner", () => {
  const instructions = buildBlockFieldInstructions(fixtureOfferType)
  expect(instructions).not.toContain("[primary.linkLabel]")
  expect(instructions).not.toMatch(/omit if not useful|optional container/)
  const parsed = assemblePageCreatorBlock(fixtureOfferType, fullSentinelOutput(fixtureOfferType))
  expect(parsed.parseGaps).toEqual([])
  expect(pageCreatorBlockTypes([], {})).toContain(fixtureOfferType)
  expect(blockFieldGaps(readBlockDefinition(fixtureOfferType), parsed.block)).toEqual(expect.arrayContaining([expect.objectContaining({ code: "link_pair" })]))
})
