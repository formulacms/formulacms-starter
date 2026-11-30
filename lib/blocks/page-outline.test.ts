import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it, vi } from "vitest"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"

import {
  fieldHeadingLevel,
  type OutlineField,
  isOutlineFieldVisible,
  pageHeadingModeFor,
  resolvePageOutline,
  bodyHeadingLevels,
  BLOCK_OUTLINE_DESCRIPTORS,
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
  return { ...createSampleBlock("hero-with-image"), id }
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
      const section = createSampleBlock("faq-simple")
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
      expect(
        fieldHeadingLevel(opening.fieldsByBlockId.first, "primary.description")
      ).toBe(2)
      expect(
        fieldHeadingLevel(opening.fieldsByBlockId.later, "primary.description")
      ).toBe(2)
    }
  )
  it.each(["en", "fr"])(
    "a newly generated opener placed first receives the Heading in %s",
    (locale) => {
      expect(BLOCK_OUTLINE_DESCRIPTORS["campaign-opener"]).toBeUndefined()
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
        outline([createSampleBlock("faq-simple"), opener], "page", locale)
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
      expect(
        fieldHeadingLevel(result.fieldsByBlockId.hero, "primary.description")
      ).toBe(3)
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
  it("maps page, landing page and post to page mode, keeping Author owned", () => {
    expect(
      ["page", "landing-page", "post", "author"].map(pageHeadingModeFor)
    ).toEqual(["page", "page", "page", "owned"])
  })
  it("declares opening policy for every registered source type", () => {
    for (const type of INSTALLED_BLOCK_TYPES)
      expect(BLOCK_OUTLINE_DESCRIPTORS[type]).toBeDefined()
    for (const descriptor of Object.values(BLOCK_OUTLINE_DESCRIPTORS))
      expect(validateOutlineDescriptor(descriptor)).toEqual([])
  })
  it(
    "counts rendered primary and same-item parents, including empty ancestors",
    blockProfile([]),
    () => {
      const faq = createSampleBlock("faq-simple")
      faq.primary.heading = doc("Section")
      faq.items[0].question = "Question"
      let field = outline([faq], "section").fieldsByBlockId[faq.id]
      expect(fieldHeadingLevel(field, "items[0].question")).toBe(3)
      expect(fieldHeadingLevel(field, "items[0].answer")).toBe(4)
      faq.primary.heading = doc("")
      field = outline([faq], "section").fieldsByBlockId[faq.id]
      expect(fieldHeadingLevel(field, "items[0].question")).toBe(2)
      faq.items[0].question = ""
      field = outline([faq], "section").fieldsByBlockId[faq.id]
      expect(fieldHeadingLevel(field, "items[0].answer")).toBe(2)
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
    expect([...bodyHeadingLevels(document, 3).values()]).toEqual([3, 4])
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
