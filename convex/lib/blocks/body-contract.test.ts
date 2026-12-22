import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test, vi } from "vitest"
import { createSampleBlock } from "./sample"
import { readBlockDefinition } from "."
import {
  asFixtureCards,
  fixtureAsBlock,
  fixtureCardsType,
} from "@/test-utils/fixture-blocks"
import { walkValue } from "./walk"
import { resolveFieldContract } from "../richtext/contracts"
import { validateBlocksRichText } from "./validate"
import { extractBlockText } from "../publishing/search"
import { collectPublicationPageLinks } from "../documentReferences"
import type { Doc } from "../../_generated/dataModel"

// The fixture block proves list-item and optional-intro bodies without a shipped block.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})

const body = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "First",
          marks: [
            { type: "bold" },
            { type: "link", attrs: { href: "https://example.com" } },
          ],
        },
      ],
    },
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Heading" }],
    },
    {
      type: "heading",
      attrs: { level: 3 },
      content: [{ type: "text", text: "Subheading" }],
    },
    ...["bulletList", "orderedList"].map((type) => ({
      type,
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "List item" }],
            },
          ],
        },
      ],
    })),
    { type: "paragraph", content: [{ type: "text", text: "Last" }] },
  ],
})

describe("registered supporting body contracts", () => {
  for (const profileRow of [fixtureCardsType] as const) {
    test.each([profileRow])("%s keeps single paragraph defaults and admits basic documents through block validation/search", blockProfile([]),
      (type) => {
        const sample = createSampleBlock(type)
        const fields: string[] = []
        const def = readBlockDefinition(type)
        const visit = (leaf: Parameters<Parameters<typeof walkValue>[2]>[0]) => {
          if (leaf.def.kind !== "richText") return
          const contract = resolveFieldContract(leaf.def.config)
          if (contract.contract !== "basic") return
          fields.push(leaf.path)
          expect(contract.headingFloorParent).toBe(
            leaf.path.startsWith("items") ? "items.title" : "primary.heading"
          )
          expect(JSON.parse(leaf.value as string).content).toHaveLength(1)
          expect(JSON.parse(leaf.value as string).content[0].type).toBe(
            "paragraph"
          )
        }
        walkValue(def.primary, sample.primary, visit, "primary")
        if (def.items && "items" in sample)
          walkValue(def.items, sample.items, visit, "items")
        expect(fields.length).toBeGreaterThan(0)
        const cards = asFixtureCards(sample)
        cards.primary.intro = body
        cards.items = cards.items.map((item) => ({ ...item, body }))
        expect(() => validateBlocksRichText([sample])).not.toThrow()
        expect(extractBlockText([sample])).toContain(
          "First Heading Subheading List item List item Last"
        )
        const invalid = structuredClone(sample)
        const primary = invalid.primary as Record<string, unknown>
        primary.intro =
          JSON.stringify({
            type: "doc",
            content: [{ type: "text", text: "invalid inline root" }],
          })
        const sourceBytes = JSON.stringify(invalid)
        expect(() => validateBlocksRichText([invalid])).toThrow(
          /Invalid rich-text content/
        )
        expect(JSON.stringify(invalid)).toBe(sourceBytes)
        expect(() => validateBlocksRichText([sample])).not.toThrow()
      }
    )
  }
  test("the Hero description is one inline paragraph and refuses headings and lists", blockProfile(["hero"]), () => {
    const sample = createSampleBlock("hero")
    const field = readBlockDefinition("hero")!.primary.config.fields as Record<string, { config: object }>
    const contract = resolveFieldContract(field.description!.config)
    expect(contract.contract).toBe("inline")
    expect(contract.headingFloorParent).toBeUndefined()
    const doc = JSON.parse(sample.primary.description)
    expect(doc.content.map((node: { type: string }) => node.type)).toEqual(["paragraph"])
    expect(() => validateBlocksRichText([sample])).not.toThrow()
    const nodes = JSON.parse(body).content as { type: string }[]
    for (const type of ["heading", "bulletList", "orderedList"]) {
      const invalid = structuredClone(sample)
      invalid.primary.description = JSON.stringify({
        type: "doc",
        content: [nodes.find((node) => node.type === type)],
      })
      expect(() => validateBlocksRichText([invalid]), type).toThrow(
        /Invalid rich-text content/
      )
    }
  })
  test("optional fixture intro and empty basic documents remain valid", () => {
    const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
    delete sample.primary.intro
    sample.items[0]!.body = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph" }],
    })
    expect(() => validateBlocksRichText([fixtureAsBlock(sample)])).not.toThrow()
    sample.items[0]!.body = JSON.stringify({ type: "doc", content: [] })
    expect(() => validateBlocksRichText([fixtureAsBlock(sample)])).toThrow(
      /Invalid rich-text content/
    )
  })
  // Ported from convex/publishGate.test.ts (its FAQ answer row): the Publish
  // gate reads list-item body links through this collector.
  test("a link in a list-item basic body reaches the publication link collector", () => {
    const cards = asFixtureCards(createSampleBlock(fixtureCardsType))
    cards.items[1]!.body = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{
        type: "text", text: "Read more",
        marks: [{ type: "link", attrs: { pageId: "target-page", href: "/target" } }],
      }] }],
    })
    const page = {
      _id: "source-page",
      _creationTime: 0,
      pageType: "page",
      slug: "source",
      status: "draft",
      content: { en: { title: "Source", blocks: [fixtureAsBlock(cards)] } },
    } as unknown as Doc<"pages">
    expect(collectPublicationPageLinks(page)).toEqual([
      expect.objectContaining({
        targetId: "target-page",
        path: "content.en.blocks[0].items[1].body",
        source: "block-body",
      }),
    ])
  })
})
