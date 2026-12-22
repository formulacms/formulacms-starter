import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it, vi } from "vitest"
import {
  INSTALLED_BLOCK_TYPES,
  readBlockDefinition,
  type Block,
} from "@/convex/lib/blocks"
import { FIXTURE_CARDS_TYPE, fixtureAsBlock, fixtureCardsOutline } from "@/test-utils/fixture-blocks"

import {
  fieldHeadingLevel,
  type OutlineField,
  isOutlineFieldVisible,
  pageHeadingModeFor,
  resolvePageOutline,
  bodyHeadingLevels,
  deriveOutlineDescriptor,
  validateOutlineDescriptor,
} from "./page-outline"

// A factory-made opener is registered like any block and has no outline
// display entry; the resolver must read its opener rule from the registry.
const { CAMPAIGN_OPENER } = vi.hoisted(() => ({
  CAMPAIGN_OPENER: {
    type: "campaign-opener",
    opensPage: true,
    primary: { kind: "group", fields: {} },
  },
}))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/convex/lib/blocks")>()
  return {
    ...actual,
    blockDefs: { ...actual.blockDefs, "campaign-opener": CAMPAIGN_OPENER },
    readBlockDefinition: (type: string) =>
      type === "campaign-opener"
        ? CAMPAIGN_OPENER
        : actual.readBlockDefinition(type),
  }
})

const doc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: text ? [{ type: "text", text }] : [] },
    ],
  })
function hero(id = "hero"): Block {
  return { ...createSampleBlock("hero"), id }
}
function outline(
  blocks: Block[],
  mode: "page" | "owned" | "section" = "page",
  locale = "en"
) {
  return resolvePageOutline({
    blocks,
    locale,
    mode,
    pageHeading: doc("Page Heading"),
  })
}

describe("page-owned Heading outline", () => {
  it.each(["en", "fr"])(
    "only the first visible block can open the page in %s",
    (locale) => {
      const section = createSampleBlock("rich-text")
      const first = hero("first")
      const later = hero("later")
      const disabled = { ...hero("disabled"), enabled: false }
      expect(outline([disabled, first, later], "page", locale)).toMatchObject({
        openerBlockId: "first",
        hostRendersHeading: false,
        baseByBlockId: { first: 1, later: 2 },
      })
      const result = outline([section, first], "page", locale)
      expect(result).toMatchObject({
        openerBlockId: undefined,
        hostRendersHeading: true,
      })
      expect(result.fieldsByBlockId.first.pageHeading).toBeUndefined()
      const opening = outline([first, later], "page", locale)
      expect(opening.fieldsByBlockId.first.pageHeading).toBe(
        doc("Page Heading")
      )
      expect(opening.fieldsByBlockId.later.pageHeading).toBeUndefined()
    }
  )
  it.each(["en", "fr"])(
    "a newly generated opener placed first receives the Heading in %s",
    (locale) => {
      const opener = {
        id: "campaign",
        type: "campaign-opener",
        enabled: true,
        primary: {},
      } as unknown as Block
      const result = outline([opener, hero("later")], "page", locale)
      expect(result).toMatchObject({
        openerBlockId: "campaign",
        hostRendersHeading: false,
        baseByBlockId: { campaign: 1, later: 2 },
      })
      expect(result.fieldsByBlockId.campaign.pageHeading).toBe(
        doc("Page Heading")
      )
      expect(
        outline([createSampleBlock("rich-text"), opener], "page", locale)
          .hostRendersHeading
      ).toBe(true)
    }
  )
  it.each(["owned", "section"] as const)(
    "keeps blocks at level 2 in %s",
    (mode) => {
      expect(outline([hero()], mode)).toMatchObject({
        openerBlockId: undefined,
        hostRendersHeading: false,
        baseByBlockId: { hero: 2 },
      })
    }
  )
  it.each(["en", "fr"])(
    "uses the descriptor Heading sample in section mode in %s",
    (locale) => {
      const result = outline([hero()], "section", locale)
      expect(result.fieldsByBlockId.hero.pageHeading).toContain(
        locale === "fr"
          ? "Votre matin commence ici"
          : "Your morning starts here"
      )
    }
  )
  it("renders no synthetic title when the page Heading is empty", () => {
    const result = resolvePageOutline({
      blocks: [hero()],
      locale: "en",
      mode: "page",
    })
    expect(result.openerBlockId).toBe("hero")
    expect(result.fieldsByBlockId.hero.pageHeading).toBeUndefined()
  })
  it("handles empty bodies, disabled blocks and duplicate occurrence IDs", () => {
    expect(outline([]).hostRendersHeading).toBe(true)
    expect(outline([{ ...hero(), enabled: false }]).hostRendersHeading).toBe(
      true
    )
    expect(Object.values(outline([hero(), hero()]).baseByBlockId)).toEqual([
      1, 2,
    ])
  })
  it("reserves page.heading parents for openers", () => {
    expect(
      validateOutlineDescriptor({
        opensPage: false,
        fields: {
          "primary.body": { kind: "body", parent: "page.heading" },
        },
      })
    ).not.toEqual([])
    expect(
      validateOutlineDescriptor({
        opensPage: true,
        fields: {
          "primary.body": { kind: "body", parent: "page.heading" },
        },
      })
    ).toEqual([])
  })
  it("maps the shipped types and an unknown type to page mode", () => {
    // An unknown type falls back to page mode.
    expect(
      ["page", "unknown-type"].map(pageHeadingModeFor)
    ).toEqual(["page", "page"])
  })
  it("derives a valid outline for every installed type", () => {
    for (const type of INSTALLED_BLOCK_TYPES) {
      const descriptor = deriveOutlineDescriptor(readBlockDefinition(type))
      expect(descriptor).toBeDefined()
      expect(validateOutlineDescriptor(descriptor!)).toEqual([])
    }
  })
  it(
    "derives the entries the shipped blocks declared by hand",
    blockProfile(["hero", "rich-text", "contact-form"]),
    () => {
      const derived = (type: string) =>
        deriveOutlineDescriptor(readBlockDefinition(type))
      // The Hero description is one inline paragraph: no outline entry.
      expect(derived("hero")).toEqual({ opensPage: true, fields: {} })
      expect(derived("contact-form")).toEqual({
        opensPage: false,
        blockTitle: "primary.heading",
        fields: {
          "primary.heading": {},
        },
      })
      expect(derived("rich-text")).toEqual({
        opensPage: false,
        blockTitle: "primary.heading",
        fields: {
          "primary.heading": {},
          "primary.body": { parent: "primary.heading", kind: "body", profile: "full" },
        },
      })
    }
  )
  it(
    "counts rendered primary and same-item parents, including empty ancestors",
    blockProfile([]),
    () => {
      // The test-only fixture block nests a body under an item title.
      const cards = {
        id: "cards",
        type: FIXTURE_CARDS_TYPE,
        enabled: true,
        primary: { heading: doc("Section") },
        items: [{ icon: "", title: doc("Question"), body: doc("Answer") }],
      }
      const cardsOutline = () =>
        resolvePageOutline({
          blocks: [fixtureAsBlock(cards)],
          locale: "en",
          mode: "section",
          pageHeading: doc("Page Heading"),
          descriptors: { [FIXTURE_CARDS_TYPE]: fixtureCardsOutline },
        }).fieldsByBlockId[cards.id]
      let field = cardsOutline()
      expect(fieldHeadingLevel(field, "items[0].title")).toBe(3)
      expect(fieldHeadingLevel(field, "items[0].body")).toBe(4)
      cards.primary.heading = doc("")
      field = cardsOutline()
      expect(fieldHeadingLevel(field, "items[0].title")).toBe(2)
      cards.items[0]!.title = doc("")
      field = cardsOutline()
      expect(fieldHeadingLevel(field, "items[0].body")).toBe(2)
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
          opensPage: false,
          fields: fields as unknown as Record<string, OutlineField>,
        })
      ).not.toEqual([])
  })
  it("shifts only display headings, closes gaps, and preserves input", () => {
    const document = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "One" }],
        },
        {
          type: "heading",
          attrs: { level: 4 },
          content: [{ type: "text", text: "Two" }],
        },
      ],
    }
    const before = JSON.stringify(document)
    // A stored level 1 is the site owner's H1; the other ranks start at 2.
    expect([...bodyHeadingLevels(document, 3).values()]).toEqual([1, 2])
    expect(JSON.stringify(document)).toBe(before)
    expect(isOutlineFieldVisible(doc("Visible"))).toBe(true)
  })
})

describe("body heading occurrence resolver extraction", () => {
  it("preserves mapped empties, missing keys, absent maps and empty maps", async () => {
    const { createBodyHeadingResolver } = await import("./page-outline")
    const mapped = createBodyHeadingResolver(
      new Map([
        [2, 4],
        [3, 5],
      ])
    )
    expect(mapped(3, " ")).toBeNull()
    expect(mapped(3, "First")).toBe(4)
    expect(mapped(3, "Next")).toBe(5)
    expect(mapped(2, "Lower")).toBe(4)
    expect(mapped(6, "Missing key")).toBe(5)
    expect(createBodyHeadingResolver()(3, "")).toBe(3)
    const empty = createBodyHeadingResolver(new Map())
    expect(empty(3, " ")).toBeNull()
    expect(empty(3, "Text")).toBe(3)
  })
})
