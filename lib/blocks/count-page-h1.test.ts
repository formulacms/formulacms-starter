import { asFixtureCards, fixtureCardsType, fixtureAsBlock } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
import { describe, expect, test, vi } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { countPageHeadings } from "./count-page-h1"

vi.mock("@/convex/lib/contentTypes", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/convex/lib/contentTypes")>()
  const page = original.contentTypeDefs.page
  const typed = (type: string, pageHeading: boolean) => ({
    ...page, type, capabilities: { ...page.capabilities, pageHeading },
  })
  return {
    ...original,
    contentTypeDefs: {
      ...original.contentTypeDefs,
      "with-heading": typed("with-heading", true),
      "own-title": typed("own-title", false),
    },
  }
})

const heading = (text: string, level = 1) => JSON.stringify({
  type: "doc",
  content: [{ type: "heading", attrs: { level }, content: text ? [{ type: "text", text }] : [] }],
})

describe("printed headings of a page", () => {
  test("a page starts at zero; a type with a Heading counts it while it has text", () => {
    expect(countPageHeadings({ blocks: [], pageHeading: heading("Kept"), pageType: "page" })).toEqual({ headings: 0, h1: 0 })
    expect(countPageHeadings({ blocks: [], pageHeading: heading("Article", 2), pageType: "with-heading" })).toEqual({ headings: 1, h1: 1 })
    expect(countPageHeadings({ blocks: [], pageHeading: heading(""), pageType: "with-heading" })).toEqual({ headings: 0, h1: 0 })
  })

  test("a type that prints its own title without a Heading is not counted", () => {
    expect(countPageHeadings({ blocks: [], pageType: "own-title" })).toBeNull()
  })

  test("titles count by their level, item and body headings too", blockProfile(["contact-form", "rich-text"]), () => {
    const contact = asFixtureCards(createSampleBlock(fixtureCardsType))
    contact.primary.heading = heading("Cards", 2)
    contact.items = [{ ...contact.items[0], title: heading("Item") }]
    const rich = createSampleBlock("rich-text")
    rich.primary.heading = heading("Section", 3)
    rich.primary.body = JSON.stringify({ type: "doc", content: [
      ...JSON.parse(heading("Body")).content,
      ...JSON.parse(heading(" ")).content,
      ...JSON.parse(heading("Lower", 2)).content,
    ] })
    expect(countPageHeadings({ blocks: [fixtureAsBlock(contact), rich], pageType: "page" })).toEqual({ headings: 5, h1: 2 })
  })

  test("a title without a saved level counts with its start level", blockProfile(["hero"]), () => {
    const hero = createSampleBlock("hero")
    hero.primary.heading = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Our service" }] }] })
    expect(countPageHeadings({ blocks: [hero], pageType: "page" })).toEqual({ headings: 1, h1: 1 })
  })

  test("disabled blocks and empty titles do not count", blockProfile(["rich-text"]), () => {
    const disabled = createSampleBlock("rich-text")
    disabled.enabled = false
    disabled.primary.heading = heading("Hidden")
    disabled.primary.body = heading("Hidden body")
    const empty = createSampleBlock("rich-text")
    empty.primary.heading = heading(" ")
    expect(countPageHeadings({ blocks: [disabled, empty], pageType: "page" })).toEqual({ headings: 0, h1: 0 })
  })
})
