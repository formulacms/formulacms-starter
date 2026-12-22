import { describe, expect, it } from "vitest"
import type { Doc, Id } from "../../_generated/dataModel"
import { publicDisplayTitle } from "./publicProjection"

const pageId = "page1" as Id<"pages">

function page(fields: Record<string, unknown>): Doc<"pages"> {
  return {
    _id: pageId,
    _creationTime: 0,
    status: "draft",
    slug: "x",
    updatedAt: 0,
    ...fields,
  } as unknown as Doc<"pages">
}

describe("publicDisplayTitle (search title fallback)", () => {
  it("names a page by its reference card title", () => {
    const doc = page({
      pageType: "page",
      content: { en: { title: "About us", blocks: [] } },
    })
    expect(publicDisplayTitle(doc, "en")).toBe("About us")
  })

  it("does not need the page to be published", () => {
    const doc = page({
      pageType: "page",
      status: "draft",
      content: { en: { title: "Ada", blocks: [] } },
    })
    expect(publicDisplayTitle(doc, "en")).toBe("Ada")
  })

  it("gives an empty title for a language the page does not have, or a trashed page", () => {
    const doc = page({
      pageType: "page",
      content: { en: { title: "t", blocks: [] } },
    })
    expect(publicDisplayTitle(doc, "fr")).toBe("")
    expect(publicDisplayTitle({ ...doc, deletedAt: 1 }, "en")).toBe("")
  })
})
