import { asFixtureCards, fixtureCardsType, fixtureCardsDef, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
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
  const block = createSampleBlock("rich-text")
  return { ...block, id, primary: { ...block.primary, heading: doc([title, `Title ${id}`]), body: doc(...body) } }
}
function headings(blocks: Block[]) {
  const outline = resolvePageOutline({ blocks, locale: "en", mode: "page", pageHeading: "" })
  const root = document.createElement("div")
  root.innerHTML = renderToStaticMarkup(<BlockList blocks={blocks} outline={outline} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }} />)
  return [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => `${h.tagName} ${h.textContent?.trim()}`)
}

describe("chosen H1 in public blocks", () => {
  test("block title is h1 and body headings start at h2", () => {
    expect(headings([rich("a", 1, [[2, "Body"]])])).toEqual(["H1 Title a", "H2 Body"])
  })
  test("item heading is h1", () => {
    const block = asFixtureCards(createSampleBlock(fixtureCardsType))
    const item = { ...block, items: [{ ...block.items[0]!, title: doc([1, "Item"]) }] }
    expect(headings([fixtureAsBlock(item)])).toContain("H1 Item")
  })
  test("body h1 stays h1 and its other headings start at h2", () => {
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
  test("item heading under an H1 block title prints h2", () => {
    const block = asFixtureCards(createSampleBlock(fixtureCardsType))
    const item = { ...block, primary: { ...block.primary, heading: doc([1, "Block"]) }, items: [{ ...block.items[0]!, title: doc([3, "Item"]) }] }
    expect(headings([fixtureAsBlock(item)])).toEqual(expect.arrayContaining(["H1 Block", "H2 Item"]))
  })
  test("body under a list item H1 starts at h2", () => {
    const value = doc([3, "Answer"])
    const outline = { base: 2, block: { items: [{ title: doc([1, "Question"]), body: value }] }, fields: { "items.title": {}, "items.body": { kind: "body" as const, parent: "items.title" } } }
    const html = renderToStaticMarkup(<RichTextContent value={value} profile="basic" fieldPath="items[0].body" ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, outline }} />)
    expect(html).toContain("<h2>Answer</h2>")
  })
  test("an H1 resets the following body outline", () => {
    expect(headings([rich("a", 2, [[3, "Before"], [1, "First"], [3, "After"], [4, "Nested"]])])).toEqual(["H2 Title a", "H2 Before", "H1 First", "H2 After", "H3 Nested"])
    expect(headings([rich("a", 2, [[1, "First"], [1, "Second"]])])).toEqual(["H2 Title a", "H1 First", "H1 Second"])
  })
  test("an empty H1 title is invisible and does not change the body floor", () => {
    const block = rich("a", 1, [[3, "Body"]])
    block.primary.heading = doc([1, ""])
    expect(headings([block])).toEqual(["H2 Body"])
  })
  test("body without H1 retains its existing tags", () => {
    expect(headings([rich("a", 2, [[3, "First"], [5, "Second"], [3, "Again"]])])).toEqual(["H2 Title a", "H3 First", "H4 Second", "H3 Again"])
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
