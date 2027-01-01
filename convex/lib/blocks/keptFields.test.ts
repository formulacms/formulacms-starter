import { describe, expect, it } from "vitest"
import { validate } from "convex-helpers/validators"
import { boolean, date, geopoint, group, image, link, list, number, richText, text, type Primitive } from "./primitives"
import { currentBlock, storedBlocks } from "./keptFields"
import { blockFieldGaps, isRequiredField } from "./requiredFields"

type Fields = Record<string, Primitive>
const event = (fields: Fields) => ({ primary: group(fields) })
const block = (primary: Record<string, never> | object) => ({ id: "b1", type: "event", enabled: true, primary: primary as Record<string, string> })
const read = (fields: Fields, primary: object) => currentBlock(block(primary), () => event(fields), "en").primary

const words = {
  title: "Trips", subtitle: "Three hours on the water", when: "Every Sunday at 10",
  days: [{ itemId: "i1", day: "Mo", note: "Bring a coat" }, { itemId: "i2", day: "Tu", note: "No dogs" }],
}

describe("one reading: the definition of today decides what is read", () => {
  it("leaves a removed field out, also in a list entry, and reads it again when it is back", () => {
    const less = { title: text(), when: text(), days: list(group({ day: text() })) }
    const seen = read(less, words)
    expect(seen).toEqual({ title: "Trips", when: "Every Sunday at 10", days: [{ itemId: "i1", day: "Mo" }, { itemId: "i2", day: "Tu" }] })
    expect(validate(group(less).validator, seen)).toBe(true)
    expect(read({ ...less, subtitle: text(), days: list(group({ day: text(), note: text() })) }, words)).toEqual(words)
  })

  it("a field without a stored value is empty: a number is never 0, a date is never today", () => {
    const more = { title: text(), price: number({ default: 0 }), place: geopoint(), on: date(), extra: text().optional(), sold: boolean({ default: false }), photo: image() }
    const seen = read(more, { title: "Trips" })
    expect(seen).toEqual({ title: "Trips", on: "", sold: false, photo: image().default })
    expect("price" in seen).toBe(false)
    expect(validate(group(more).validator, seen)).toBe(true)
  })

  it("a value that does not fit is empty", () => {
    expect(read({ when: date() }, { when: "2026-12-28" })).toEqual({ when: "2026-12-28" })
    expect(read({ when: date() }, words)).toEqual({ when: "" })
    expect(read({ when: number({ default: 0 }) }, words)).toEqual({})
    expect(read({ days: list(number({ default: 0 })) }, { days: ["Every Sunday", 3] })).toEqual({ days: [3] })
  })

})

describe("what the database accepts", () => {
  const stored = storedBlocks(["event", "other"])
  const deep = { rows: [{ itemId: "r", cells: [{ itemId: "c", photo: { url: "/a.png", crop: { x: 0, y: 0, width: 1, height: 1 } } }] }], table: { rows: [["a", "b"]] } }

  it("takes any field name of a known block type and only the values that a field can hold", () => {
    expect(validate(stored, block({ ...words, ...deep, price: 3 }))).toBe(true)
    expect(validate(stored, { ...block(words), items: ["Every Sunday"] })).toBe(true)
    expect(validate(stored, { ...block(words), type: "gone" })).toBe(false)
    expect(validate(stored, block({ title: null }))).toBe(false)
    expect(validate(stored, { ...block(words), extra: "x" })).toBe(false)
  })
})

describe("an empty field and Publish", () => {
  const gaps = (fields: Fields, primary: object) =>
    blockFieldGaps(event(fields), currentBlock(block(primary), () => event(fields), "en")).map((gap) => gap.path)

  it("stops Publish only for a field that is marked as required", () => {
    expect(gaps({ price: number({ default: 0 }).optional(), when: date().optional(), days: list(text()).optional() }, {})).toEqual([])
    expect(gaps({ price: number({ default: 0 }), when: date(), days: list(text()) }, {}).sort()).toEqual(["primary.days", "primary.price", "primary.when"])
    expect(gaps({ price: number({ default: 0 }) }, { price: 0 })).toEqual([])
    expect(isRequiredField(event({ when: date().optional() }), "primary.when")).toBe(false)
  })

  it("a link that is not required stops Publish when its address does not work", () => {
    const fields = { more: link().optional() }
    expect(gaps(fields, {})).toEqual([])
    expect(gaps(fields, { more: { type: "none" } })).toEqual([])
    expect(gaps(fields, { more: { type: "external", url: "https://example.com" } })).toEqual([])
    expect(gaps(fields, { more: { type: "external", url: "not an address" } })).toEqual(["primary.more"])
    expect(gaps({ more: link({}) }, { more: { type: "external", url: "not an address" } })).toEqual(["primary.more"])
  })

  it("a check that wants all content filled still asks for an optional field", () => {
    const def = event({ body: richText({ contract: "basic" }).optional() })
    expect(isRequiredField(def, "primary.body", undefined, { optional: true })).toBe(true)
  })
})
