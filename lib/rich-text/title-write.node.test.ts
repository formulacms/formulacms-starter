import { fixtureCardsType, fixtureProseType } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})
import { vi } from "vitest"
import { describe, expect, test } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import type { Block } from "@/convex/lib/blocks"
import { prepareBlockTitles } from "./title-write"
import { canonicalTitle, parseLegacyTitle } from "./title-write"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { renderStaticRichTextDocument } from "./static-render"
import { renderToStaticMarkup } from "react-dom/server"

// ADR-0055 amendment (owner 2026-12-25): a title may take several lines. A
// save keeps every break between two lines and drops empty lines. One pure function, used by every title writer.

type Node = Record<string, unknown>
const heading = (content?: Node[], level = 2) =>
  JSON.stringify({
    type: "doc",
    content: [
      { type: "heading", attrs: { level }, ...(content ? { content } : {}) },
    ],
  })
const text = (value: string, marks?: Node[]): Node => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
})
const br: Node = { type: "hardBreak" }
const bold = [{ type: "bold" }]

test.each([["itemTitle", undefined, 3], ["blockTitle", 4, 4]] as const)("an HTML title of a %s with start level %s becomes H%i", (role, level, start) => {
  const contract = resolveFieldContract({ contract: "title", heading: { role, level } })
  expect(parseLegacyTitle("<p>Call us</p>", contract).value).toBe(heading([text("Call us")], start))
})

describe("canonicalTitle", () => {
  test("B770: an inner break stays; a trailing break is dropped", () => {
    expect(canonicalTitle(heading([text("a"), br, text("b"), br]))).toBe(
      heading([text("a"), br, text("b")])
    )
  })

  test("every break at the very end is dropped, not only the last one", () => {
    expect(canonicalTitle(heading([text("a"), br, br]))).toBe(
      heading([text("a")])
    )
  })

  test("consecutive and leading breaks collapse to one break or nothing", () => {
    expect(
      canonicalTitle(heading([br, text("a"), br, br, text("b")]))
    ).toBe(heading([text("a"), br, text("b")]))
  })

  test("row 1: an already-canonical title comes back byte for byte", () => {
    const value = heading([text("a b")])
    expect(canonicalTitle(value)).toBe(value)
    const marked = heading([text("a", bold), text(" b")])
    expect(canonicalTitle(marked)).toBe(marked)
  })

  test("row 2: marks survive on both sides of a break", () => {
    expect(
      canonicalTitle(heading([text("a", bold), br, text("last", bold), br]))
    ).toBe(heading([text("a", bold), br, text("last", bold)]))
    expect(canonicalTitle(heading([text("a", bold), br, text("b")]))).toBe(
      heading([text("a", bold), br, text("b")])
    )
  })

  test("row 3: text that looks like JSON or HTML, or is not a document, is returned as is", () => {
    for (const value of [
      "<b>x</b>",
      "plain\n",
      "",
      '{"type":"doc"',
      '{"type":"paragraph"}',
      '"a string"',
    ])
      expect(canonicalTitle(value)).toBe(value)
  })

  test("a title made only of breaks becomes an empty heading", () => {
    expect(canonicalTitle(heading([br]))).toBe(heading())
  })

  test("two paragraphs and a newline inside text become two lines", () => {
    const two = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [text("a")] },
        { type: "paragraph", content: [text("b")] },
      ],
    })
    expect(canonicalTitle(two)).toBe(heading([text("a"), br, text("b")]))
    expect(canonicalTitle(heading([text("a\nb")]))).toBe(
      heading([text("a"), br, text("b")])
    )
  })

  test("row 8: another locale's value is not touched by canonicalising this one", () => {
    const en = heading([text("Hello"), br])
    const fr = heading([text("Bonjour l’équipe « œuvre »")])
    expect(canonicalTitle(fr)).toBe(fr)
    expect(canonicalTitle(en)).toBe(heading([text("Hello")]))
  })

  test("row 9: canonicalising is stable (load, save, load)", () => {
    const once = canonicalTitle(heading([text("a"), br, br, text("b")]))
    expect(canonicalTitle(once)).toBe(once)
  })
})

function hero(title: string, description?: string): Block {
  const sample = createSampleBlock(fixtureProseType)
  return {
    ...sample,
    id: "h1",
    primary: {
      ...sample.primary,
      heading: title,
      ...(description === undefined ? {} : { body: description }),
    },

  } as Block
}
const titleOf = (block: Block) =>
  (block as unknown as { primary: { heading: string } }).primary.heading

describe("prepareBlockTitles keeps the lines of a title when it prepares a save", () => {
  const withBreaks = heading([text("Un"), br, text("Deux"), br])
  const twoLines = heading([text("Un"), br, text("Deux")])

  test("B770: a save and a draft read both keep the break", () => {
    const saved = prepareBlockTitles([hero(withBreaks)], "en", [], true)
    expect(titleOf(saved.value[0])).toBe(twoLines)
    const draft = prepareBlockTitles([hero(withBreaks)], "en")
    expect(titleOf(draft.value[0])).toBe(twoLines)
  })

  test("the form editor's paragraph shape is converted and keeps its break", () => {
    const formShape = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [text("Un"), br, text("Deux"), br],
        },
      ],
    })
    const saved = prepareBlockTitles([hero(formShape)], "en", [], true)
    expect(JSON.parse(titleOf(saved.value[0])).content[0].content).toEqual([
      text("Un"),
      br,
      text("Deux"),
    ])
  })

  test("row 1: an unchanged title saves byte for byte", () => {
    const block = hero(twoLines)
    const saved = prepareBlockTitles([block], "en", [], true)
    expect(titleOf(saved.value[0])).toBe(twoLines)
  })

  test("non-title rich-text fields keep a trailing break", () => {
    const body = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [text("Body"), br] }],
    })
    const saved = prepareBlockTitles([hero(twoLines, body)], "en", [], true)
    const primary = (
      saved.value[0] as unknown as { primary: Record<string, string> }
    ).primary
    expect(primary.body).toBe(body)
  })

  test("row 4: B770: the public heading renders the stored break", () => {
    const saved = titleOf(
      prepareBlockTitles([hero(withBreaks)], "en", [], true).value[0]
    )
    const html = renderToStaticMarkup(
      renderStaticRichTextDocument(JSON.parse(saved), "title")
    )
    expect(html).toMatch(/Un<br\s*\/?>Deux/)
  })

  test.each([
    [fixtureCardsType, "title"],
  ] as const)(
    "list rows: %s items[].%s keeps its lines on write and on a draft read",
    (type, field) => {
      const sample = createSampleBlock(type)
      const itemTitle = heading([text("Un"), br, text("Deux"), br], 3)
      const row = (sample as unknown as { items: Record<string, unknown>[] })
        .items[0]
      const block = {
        ...sample,
        id: "list-1",
        items: [{ ...row, itemId: "list-1-row-0", [field]: itemTitle }],
      } as unknown as Block
      const saved = prepareBlockTitles([block], "en", [], true)
      const value = (
        saved.value[0] as unknown as { items: Record<string, string>[] }
      ).items[0][field]
      expect(JSON.parse(value).content[0].content).toEqual([text("Un"), br, text("Deux")])
      const draft = prepareBlockTitles([block], "en")
      const kept = (
        draft.value[0] as unknown as { items: Record<string, string>[] }
      ).items[0][field]
      expect(JSON.parse(kept).content[0].content).toEqual([text("Un"), br, text("Deux")])
    }
  )
})
