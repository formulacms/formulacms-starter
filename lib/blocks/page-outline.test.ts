import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it, vi } from "vitest"
import {
  INSTALLED_BLOCK_TYPES,
  readBlockDefinition,
} from "@/convex/lib/blocks"
import { FIXTURE_CARDS_TYPE, fixtureAsBlock, fixtureCardsOutline, fixtureHeroType, fixtureProseType } from "@/test-utils/fixture-blocks"

import {
  fieldHeadingLevel,
  type OutlineField,
  pageHeadingModeFor,
  resolvePageOutline,
  deriveOutlineDescriptor,
  validateOutlineDescriptor,
} from "./page-outline"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
})

const doc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: text ? [{ type: "text", text }] : [] },
    ],
  })

describe("page outline", () => {
  it.each(["page", "owned", "section"] as const)(
    "only the host prints the page Heading, whatever block stands first: %s",
    (mode) => {
      const first = { ...createSampleBlock(fixtureHeroType), id: "first" }
      for (const blocks of [[], [first], [{ ...first, enabled: false }], [createSampleBlock(fixtureProseType), first, { ...first, id: "later" }]])
        expect(
          resolvePageOutline({ blocks, locale: "en", mode, pageHeading: doc("Page Heading") }).hostRendersHeading
        ).toBe(mode === "page")
    }
  )
  it("a title never has page.heading as its parent", () => {
    expect(
      validateOutlineDescriptor({ fields: { "primary.title": { parent: "page.heading" } } })
    ).not.toEqual([])
  })
  it("a page prints no Heading of its own; an unknown type falls back to page mode", () => {
    expect(
      ["page", "unknown-type"].map(pageHeadingModeFor)
    ).toEqual(["owned", "page"])
  })
  it("derives a valid outline for every installed type", () => {
    for (const type of INSTALLED_BLOCK_TYPES) {
      const descriptor = deriveOutlineDescriptor(readBlockDefinition(type))
      expect(descriptor).toBeDefined()
      expect(validateOutlineDescriptor(descriptor!)).toEqual([])
    }
  })
  // The Hero description is one inline paragraph: no outline entry.
  for (const [type, fields] of [
    ["hero", { "primary.heading": { level: 1 } }],
    ["contact-form", { "primary.heading": { level: 2 } }],
    ["rich-text", { "primary.heading": { level: 2 }, "primary.body": { kind: "body", profile: "full" } }],
    [fixtureHeroType, { "primary.heading": { level: 1 } }],
    [fixtureProseType, { "primary.heading": { level: 2 }, "primary.body": { kind: "body", profile: "full" } }],
  ] as const)
    it(`derives the entries that were declared by hand for ${type}`, blockProfile([type]), () => {
      expect(deriveOutlineDescriptor(readBlockDefinition(type))).toEqual({ blockTitle: "primary.heading", fields })
    })
  it(
    "a title has its saved level, else the start level of its field, whatever the titles above it hold",
    () => {
      const titled = (level: number, text = "") =>
        JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, ...(text ? { content: [{ type: "text", text }] } : {}) }] })
      const levels = (heading: string, title: string) => {
        const cards = {
          id: "cards",
          type: FIXTURE_CARDS_TYPE,
          enabled: true,
          primary: { heading },
          items: [{ icon: "", title, body: doc("Answer") }],
        }
        const field = resolvePageOutline({
          blocks: [fixtureAsBlock(cards)],
          locale: "en",
          mode: "section",
          pageHeading: doc("Page Heading"),
          descriptors: { [FIXTURE_CARDS_TYPE]: fixtureCardsOutline },
        }).fieldsByBlockId[cards.id]
        return ["primary.heading", "items[0].title"].map((path) => fieldHeadingLevel(field, path))
      }
      expect(levels(doc("Section"), doc("Question"))).toEqual([2, 3])
      expect(levels("", "")).toEqual([2, 3])
      expect(levels(titled(4, "Section"), titled(5, "Question"))).toEqual([4, 5])
      expect(levels(titled(4), titled(1, "Question"))).toEqual([4, 1])
    }
  )
  it("rejects missing/non-heading parents, cycles and cross-item scope", () => {
    for (const fields of [
      { "primary.title": { parent: "missing" } },
      {
        "primary.title": { parent: "primary.body" },
        "primary.body": { kind: "body" as const },
      },
      { "primary.title": { parent: "items.question" }, "items.question": {} },
      { "primary.title": { parent: "primary.title" } },
    ])
      expect(
        validateOutlineDescriptor({
            fields: fields as unknown as Record<string, OutlineField>,
        })
      ).not.toEqual([])
  })
})
