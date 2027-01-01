import { validate } from "convex-helpers/validators"
import { describe, expect, it } from "vitest"
import { currentBlock, acceptBlocks, storedBlocks, type StoredBlock } from "./keptFields"
import { isMadeRow, madeRowId, withoutHandRows, type ListSetting } from "./listSettings"
import { group, image, link, list, text } from "./primitives"

// Real cases: the owner lets posts fill a list, picks posts in an order, gets older posts, and takes the rows by hand back.
const card = group({ heading: text(), photo: image().optional(), more: text().optional(), go: link().optional() })
const cars = { primary: group({ title: text(), cards: list(card) }) }
const plain = { primary: group({ title: text() }), items: list(card) }
const row = { itemId: "r1", heading: "By hand", go: { type: "internal", pageId: "withdrawn" } }
const newest = { list: "primary.cards", source: "automatic", show: "featuredOnly", pageType: "post", tagId: "tag1", count: 3, olderPages: true,
  places: [{ place: "heading", shows: "title" }, { place: "more", shows: "fixed", value: "Read more" }, { place: "photo", shows: "nothing" }] } as unknown as ListSetting
const picked = { list: "items", source: "picked", pageType: "post", pageIds: ["p2", "p1"] } as unknown as ListSetting
const inNamed = { id: "b1", type: "cars", enabled: true, primary: { title: "Cars", cards: [row] }, lists: [newest] } as unknown as StoredBlock
const inItems = { id: "b2", type: "plain", enabled: true, primary: { title: "Picked" }, items: [row], lists: [picked] } as unknown as StoredBlock
const read = (type: string) => (type === "cars" ? cars : plain)

describe("the setting of a list that posts fill", () => {
  it("is stored beside the rows by hand, and stays when the page is read and saved", () => {
    const stored = storedBlocks(["cars", "plain"])
    for (const block of [inNamed, inItems]) {
      expect(validate(stored, block)).toBe(true)
      expect(currentBlock(block, read, "en")).toMatchObject({ lists: block.lists })
      expect(acceptBlocks([block], [block], read, (_, field) => { throw new Error(field) })).toEqual([block])
    }
    expect(validate(stored, { ...inNamed, lists: [{ ...newest, source: "random" }] })).toBe(false)
  })

  it("shows featured posts first, without older pages", () => {
    const stored = storedBlocks(["cars", "plain"])
    const home = { list: "primary.cards", source: "automatic", show: "featuredFirst", pageType: "post", count: 6 }
    expect(validate(stored, { ...inNamed, lists: [home] })).toBe(true)
    expect(validate(stored, { ...inNamed, lists: [{ ...home, olderPages: true }] })).toBe(false)
  })

  it("takes the rows by hand out of what visitors and Publish get, also in a list named items", () => {
    expect(withoutHandRows(inNamed)).toEqual({ ...inNamed, primary: { title: "Cars", cards: [] } })
    expect(withoutHandRows(inItems)).toEqual({ ...inItems, items: [] })
    expect(inNamed.primary.cards).toEqual([row])
    const byHand = { ...inNamed, lists: undefined }
    expect(withoutHandRows(byHand)).toBe(byHand)
  })

  it("changes nothing when the list is gone from the design", () => {
    const changed = { ...inNamed, primary: { title: "Cars", trips: [row] } } as unknown as StoredBlock
    expect(withoutHandRows(changed)).toEqual(changed)
  })

  it("tells a row that was made from a post from a row by hand", () => {
    expect(isMadeRow({ itemId: madeRowId("p1") })).toBe(true)
    expect(isMadeRow(row)).toBe(false)
  })
})
