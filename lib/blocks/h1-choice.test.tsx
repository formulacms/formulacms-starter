import { asFixtureCards, asFixtureProse, fixtureCardsType, fixtureCardsDef, fixtureAsBlock, fixtureProseDef, fixtureProseType } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})
import { vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, test } from "vitest"
import { BlockList } from "@/components/blocks/block-list"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "./page-outline"
import { RichTextContent } from "@/components/blocks/rich-text-content"
import type { Block } from "@/convex/lib/blocks"

const doc = (...headings: [number, string][]) => JSON.stringify({
  type: "doc", content: headings.map(([level, text]) => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] })),
})
const rich = (id: string, title: number, body: [number, string][]) => {
  return { ...asFixtureProse(createSampleBlock(fixtureProseType)), id, primary: { heading: doc([title, `Title ${id}`]), body: doc(...body) } }
}
function headings(sections: Parameters<typeof fixtureAsBlock>[0][]) {
  const blocks: Block[] = sections.map(fixtureAsBlock)
  const outline = resolvePageOutline({ blocks, locale: "en", mode: "page", pageHeading: "" })
  const root = document.createElement("div")
  root.innerHTML = renderToStaticMarkup(<BlockList blocks={blocks} outline={outline} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }} />)
  return [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => `${h.tagName} ${h.textContent?.trim()}`)
}

describe("chosen H1 in public blocks", () => {
  test("a block title H1 and a body heading H2 print as saved", () => {
    expect(headings([rich("a", 1, [[2, "Body"]])])).toEqual(["H1 Title a", "H2 Body"])
  })
  test("item heading is h1", () => {
    const block = asFixtureCards(createSampleBlock(fixtureCardsType))
    const item = { ...block, items: [{ ...block.items[0]!, title: doc([1, "Item"]) }] }
    expect(headings([item])).toContain("H1 Item")
  })
  test("a body H1 and H2 print as saved", () => {
    expect(headings([rich("a", 2, [[1, "Body H1"], [2, "Body H2"]])])).toEqual(["H2 Title a", "H1 Body H1", "H2 Body H2"])
  })
  test("non-H1 titles do not create a block h1", () => {
    expect(headings([rich("a", 2, [[2, "Body"]]), rich("b", 2, [[2, "Other"]])]).some((h) => h.startsWith("H1 "))).toBe(false)
  })
  test("reordering blocks keeps each heading tag", () => {
    const a = rich("a", 1, [[2, "Body a"]])
    const b = rich("b", 2, [[2, "Body b"]])
    expect(headings([a, b]).sort()).toEqual(headings([b, a]).sort())
  })
  test("item heading under an H1 block title keeps its level", () => {
    const block = asFixtureCards(createSampleBlock(fixtureCardsType))
    const item = { ...block, primary: { ...block.primary, heading: doc([1, "Block"]) }, items: [{ ...block.items[0]!, title: doc([3, "Item"]) }] }
    expect(headings([item])).toEqual(expect.arrayContaining(["H1 Block", "H3 Item"]))
  })
  test("body heading under a list item H1 keeps its level", () => {
    const value = doc([3, "Answer"])
    const outline = { base: 2, block: { items: [{ title: doc([1, "Question"]), body: value }] }, fields: { "items.title": {}, "items.body": { kind: "body" as const, parent: "items.title" } } }
    const html = renderToStaticMarkup(<RichTextContent value={value} profile="basic" fieldPath="items[0].body" ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, outline }} />)
    expect(html).toMatch(/<h3[^>]*>Answer<\/h3>/)
  })
  test("an H1 in a text changes no other heading", () => {
    expect(headings([rich("a", 2, [[3, "Before"], [1, "First"], [3, "After"], [4, "Nested"]])])).toEqual(["H2 Title a", "H3 Before", "H1 First", "H3 After", "H4 Nested"])
    expect(headings([rich("a", 2, [[1, "First"], [1, "Second"]])])).toEqual(["H2 Title a", "H1 First", "H1 Second"])
  })
  test("an empty H1 title is not printed and changes no body heading", () => {
    const block = rich("a", 1, [[3, "Body"]])
    block.primary.heading = doc([1, ""])
    expect(headings([block])).toEqual(["H3 Body"])
  })
  test("a body with a skipped level prints as saved", () => {
    expect(headings([rich("a", 2, [[3, "First"], [5, "Second"], [3, "Again"]])])).toEqual(["H2 Title a", "H3 First", "H5 Second", "H3 Again"])
  })

})

import * as fixtureKit from "@/components/block-kit"
import { BLOCK_COMPONENTS as fixtureRenderers } from "@/components/blocks/block-registry"
Reflect.set(fixtureRenderers, "fixture-cards", (block: import("@/convex/lib/blocks").Block, ctx: import("@/lib/blocks/links").BlockRenderContext) => {
  const cards = asFixtureCards(block)
  const fields = fixtureKit.bindBlockFields(fixtureCardsDef, cards)
  return <section>
    <fixtureKit.RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />
    <fixtureKit.RichText fields={fields} fieldPath="primary.intro" ctx={ctx} />
    {cards.items.map((_, index) => <div key={index}>
      <fixtureKit.RichText fields={fields} fieldPath={`items[${index}].title`} ctx={ctx} />
      <fixtureKit.RichText fields={fields} fieldPath={`items[${index}].body`} ctx={ctx} />
    </div>)}
  </section>
})
Reflect.set(fixtureRenderers, "fixture-prose", (block: import("@/convex/lib/blocks").Block, ctx: import("@/lib/blocks/links").BlockRenderContext) => {
  const fields = fixtureKit.bindBlockFields(fixtureProseDef, asFixtureProse(block))
  return <section>
    <fixtureKit.RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />
    <fixtureKit.RichText fields={fields} fieldPath="primary.body" ctx={ctx} />
  </section>
})
