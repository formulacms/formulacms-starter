import { asFixtureCards, fixtureCardsType, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
import { describe, expect, test, vi } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { countPageH1 } from "./count-page-h1"

vi.mock("@/convex/lib/contentTypes", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/convex/lib/contentTypes")>()
  return {
    ...original,
    contentTypeDefs: {
      ...original.contentTypeDefs,
      "owned-outline": {
        ...original.contentTypeDefs.page,
        capabilities: { ...original.contentTypeDefs.page.capabilities, pageHeading: false },
      },
    },
  }
})

const heading = (text: string, level = 1) => JSON.stringify({
  type: "doc",
  content: [{ type: "heading", attrs: { level }, content: text ? [{ type: "text", text }] : [] }],
})

describe("rendered page H1 count", () => {
  test("the page Heading counts once; an empty Heading does not", () => {
    expect(countPageH1({ blocks: [], pageHeading: heading("Page", 2), pageType: "page" })).toBe(1)
    expect(countPageH1({ blocks: [], pageHeading: heading(""), pageType: "page" })).toBe(0)
  })

  test("page Heading plus a chosen H1 title counts twice", blockProfile(["rich-text"]), () => {
    const block = createSampleBlock("rich-text")
    block.primary.heading = heading("Title")
    expect(countPageH1({ blocks: [block], pageHeading: heading("Page", 2), pageType: "page" })).toBe(2)
  })

  test("item headings and body headings count independently", blockProfile(["contact-form", "rich-text"]), () => {
    const contact = asFixtureCards(createSampleBlock(fixtureCardsType))
    contact.items[0].title = heading("Item")
    const rich = createSampleBlock("rich-text")
    rich.primary.body = JSON.stringify({ type: "doc", content: [
      ...JSON.parse(heading("Body")).content,
      ...JSON.parse(heading("Another")).content,
      ...JSON.parse(heading(" ")).content,
      ...JSON.parse(heading("Lower", 2)).content,
    ] })
    expect(countPageH1({ blocks: [fixtureAsBlock(contact), rich], pageHeading: "", pageType: "page" })).toBe(3)
  })

  test("disabled blocks and empty H1 titles do not count", blockProfile(["rich-text"]), () => {
    const disabled = createSampleBlock("rich-text")
    disabled.enabled = false
    disabled.primary.heading = heading("Hidden")
    disabled.primary.body = heading("Hidden body")
    const empty = createSampleBlock("rich-text")
    empty.primary.heading = heading(" ")
    expect(countPageH1({ blocks: [disabled, empty], pageHeading: heading(""), pageType: "page" })).toBe(0)
  })

  test("types without page Heading capability are not counted", () => {
    expect(countPageH1({ blocks: [], pageHeading: heading("Owned"), pageType: "owned-outline" })).toBeNull()
  })

  test("each language's blocks and Heading are counted on their own", blockProfile(["rich-text"]), () => {
    const en = createSampleBlock("rich-text")
    const fr = createSampleBlock("rich-text")
    fr.primary.heading = heading("Titre")
    expect(countPageH1({ blocks: [en], pageHeading: heading("Page"), pageType: "page" })).toBe(1)
    expect(countPageH1({ blocks: [fr], pageHeading: heading("Page française"), pageType: "page" })).toBe(2)
  })
})
