import { asFixtureCards, fixtureCardsType, fixtureCardsDef, fixtureAsBlock, type FixtureCardsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal())
})
import { vi } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, test } from "vitest"
import type { Block } from "@/convex/lib/blocks"

import { validateBlocksRichText } from "@/convex/lib/blocks/validate"
import {
  applyPageField,
  capturePageField,
  pageFieldEcho,
} from "@/components/admin/page-editor/lib/page-inline-draft"
import { prepareBlockTitles, prepareBlockTitleDraft } from "./title-write"

const epoch = 7
const catalog = "counterexample-catalog"
const title = (value: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: value }],
      },
    ],
  })
const body = () => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "Read more",
          marks: [
            { type: "bold" },
            { type: "link", attrs: { href: "/before", target: "_self" } },
          ],
        },
      ],
    },
  ],
})

function hero(id = "hero") {
  const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
  return {
    ...sample,
    id,
    primary: { ...sample.primary, intro: JSON.stringify(body()) },
    items: sample.items.map((row, index) => ({
      ...row,
      itemId: `row-${index}`,
    })),
  }
}

/** Only the production apply helper creates the receipt used by these cases. */
function applied(input: (Block | FixtureCardsBlock)[], locale = "en") {
  const blocks = input as unknown as Block[]
  const capture = capturePageField(
    blocks,
    locale,
    "hero",
    "primary.heading",
    epoch,
    catalog
  )
  if (!capture) throw new Error("Expected a real Hero title binding")
  const commit = {
    ...capture,
    value: title(locale === "fr" ? "Notre équipe" : "Our team"),
    inlineSessionId: `inline-${locale}`,
    frameBinding: {
      sessionId: "page-session",
      pageId: "page-id",
      generation: "frame-generation",
      buildId: "build-id",
      languageVersion: 1,
    },
  }
  const value = applyPageField(blocks, locale, commit, epoch, catalog)
  if (!value || !pageFieldEcho(value))
    throw new Error("Expected an accepted apply with its authentic receipt")
  return value
}

describe("own-echo adoption counterexamples", () => {
  test.each([
    ["en", false],
    ["en", true],
    ["fr", false],
    ["fr", true],
  ] as const)(
    "%s no-op preparation retains exact bytes, array and receipt (forWrite=%s)",
    blockProfile([]),
    (locale, forWrite) => {
      const blocks = applied([hero()], locale)
      const bytes = JSON.stringify(blocks)
      const receipt = pageFieldEcho(blocks)
      const reports = [
        {
          locale,
          blockId: "hero",
          fieldPath: "primary.heading",
          removedLinks: [{ href: "/removed" }],
        },
        {
          locale: locale === "fr" ? "en" : "fr",
          blockId: "other-locale",
          fieldPath: "primary.heading",
          removedLinks: [{ href: "/autre" }],
        },
      ]
      const reportBytes = JSON.stringify(reports)
      const adopted = prepareBlockTitles(blocks, locale, reports, forWrite)
      const prepared = prepareBlockTitleDraft(
        { blocks, removedTitleLinks: reports },
        locale
      )
      expect(adopted.value).toBe(blocks)
      expect(prepared.blocks).toBe(blocks)
      expect(pageFieldEcho(adopted.value)).toBe(receipt)
      expect(pageFieldEcho(prepared.blocks)).toBe(receipt)
      expect(JSON.stringify(adopted.value)).toBe(bytes)
      expect(adopted.reports).toEqual(reports)
      expect(prepared.removedTitleLinks).toEqual(reports)
      expect(JSON.stringify(reports)).toBe(reportBytes)
    }
  )

  test.each([false, true])(
    "a real sibling conversion has fresh output and no borrowed receipt (forWrite=%s)",
    blockProfile([]),
    (forWrite) => {
      const sibling = hero("legacy")
      sibling.primary.heading =
        '<p><strong>Bonjour</strong> <a href="/fr">équipe</a></p>'
      const blocks = applied([hero(), fixtureAsBlock(sibling)])
      const bytes = JSON.stringify(blocks)
      const adopted = prepareBlockTitles(blocks, "en", [], forWrite)
      expect(adopted.value).not.toBe(blocks)
      expect(adopted.value[0]).toBe(blocks[0])
      expect(pageFieldEcho(adopted.value)).toBeUndefined()
      expect(pageFieldEcho(blocks)).toBeDefined()
      expect(adopted.value[1].primary).not.toEqual(sibling.primary)
      expect(adopted.reports).toEqual([
        {
          locale: "en",
          blockId: "legacy",
          fieldPath: "primary.heading",
          removedLinks: [{ href: "/fr" }],
        },
      ])
      expect(() => validateBlocksRichText(adopted.value)).not.toThrow()
      expect(JSON.stringify(blocks)).toBe(bytes)
      const reloaded = JSON.parse(JSON.stringify(adopted.value)) as Block[]
      expect(
        prepareBlockTitles(reloaded, "en", adopted.reports, true).value
      ).toBe(reloaded)
    }
  )

  test(
    "forWrite allocates missing row IDs without copying an authentic receipt",
    blockProfile([]),
    () => {
      const source = hero()
      source.items.forEach((row) => Reflect.deleteProperty(row, "itemId"))
      const blocks = applied([fixtureAsBlock(source)])
      const bytes = JSON.stringify(blocks)
      expect(prepareBlockTitles(blocks, "en").value).toBe(blocks)
      const adopted = prepareBlockTitles(blocks, "en", [], true)
      expect(adopted.value).not.toBe(blocks)
      expect(pageFieldEcho(adopted.value)).toBeUndefined()
      const saved = asFixtureCards(adopted.value[0])
      if (saved.type !== "fixture-cards")
        throw new Error("Expected the contact form")
      expect(saved.items.map((row) => row.title)).toEqual(
        source.items.map((row) => row.title)
      )
      expect(saved.items.every((row) => !!row.itemId)).toBe(true)
      expect(new Set(saved.items.map((row) => row.itemId)).size).toBe(
        saved.items.length
      )
      expect(prepareBlockTitles(adopted.value, "en", [], true).value).toBe(
        adopted.value
      )
      expect(JSON.stringify(blocks)).toBe(bytes)
    }
  )

  test.each(["href", "mark", "attribute", "first-empty", "last-empty"])(
    "a canonical %s edit is preserved and cannot borrow earlier provenance",
    blockProfile([]),
    (change) => {
      const blocks = applied([hero()])
      const stale = capturePageField(
        blocks,
        "en",
        "hero",
        "primary.intro",
        epoch,
        catalog
      )!
      const updated = structuredClone(body())
      const text = updated.content[0].content[0]
      if (change === "href") text.marks[1].attrs!.href = "/after"
      if (change === "mark") text.marks[0].type = "italic"
      if (change === "attribute") text.marks[1].attrs!.target = "_blank"
      if (change === "first-empty")
        updated.content.unshift({ type: "paragraph", content: [] })
      if (change === "last-empty")
        updated.content.push({ type: "paragraph", content: [] })
      const source = blocks[0]
      const external = [
        {
          ...source,
          primary: { ...source.primary, intro: JSON.stringify(updated) },
        },
      ] as unknown as Block[]
      const adopted = prepareBlockTitles(external, "en")
      expect(adopted.value).toBe(external)
      expect(pageFieldEcho(adopted.value)).toBeUndefined()
      expect(
        capturePageField(
          adopted.value,
          "en",
          "hero",
          "primary.intro",
          epoch,
          catalog
        )?.value
      ).toBe(JSON.stringify(updated))
      expect(
        applyPageField(
          adopted.value,
          "en",
          { ...stale, value: JSON.stringify(body()) },
          epoch,
          catalog
        )
      ).toBeNull()
    }
  )

  test.each(['{"type":"doc"}', "<p>literal</p>", "# literal"])(
    "registered plain text stays literal through receipt-preserving preparation: %s",
    blockProfile([]),
    (literal) => {
      const source = hero()
      source.items[0]!.icon = literal
      const blocks = applied([fixtureAsBlock(source)])
      const prepared = prepareBlockTitleDraft({ blocks }, "en")
      expect(prepared.blocks).toBe(blocks)
      expect(asFixtureCards(prepared.blocks[0]).items[0]).toMatchObject({ icon: literal })
      expect(pageFieldEcho(prepared.blocks)).toBe(pageFieldEcho(blocks))
    }
  )

  test(
    "a later invalid sibling refuses preparation without mutating earlier conversions",
    blockProfile([]),
    () => {
      const legacy = hero()
      legacy.primary.heading = "<p>Legacy headline</p>"
      const invalid = hero("invalid")
      invalid.primary.intro = '{"type":'
      const blocks = [legacy, invalid].map(fixtureAsBlock)
      const bytes = JSON.stringify(blocks)
      expect(() => prepareBlockTitles(blocks, "en", [], true)).toThrow()
      expect(JSON.stringify(blocks)).toBe(bytes)
      expect(pageFieldEcho(blocks)).toBeUndefined()
    }
  )
})
