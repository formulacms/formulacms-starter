import { describe, expect, test } from "vitest"
import { acceptBlocks, currentBlock, strangeFields, type StoredBlock, type StoredFields } from "./keptFields"
import { boolean, date, group, list, number, select, text, type Primitive } from "./primitives"

type Fields = Record<string, Primitive>
const event = (fields: Fields) => ({ primary: group(fields) })
const block = (primary: StoredFields) => ({ id: "e1", type: "event", enabled: true, primary })

/** One page row: the block editor changes `fields`, the page editor reads and saves. */
function page(stored: StoredFields) {
  let row: StoredBlock = block(stored)
  let def = event({})
  const read = () => def
  return {
    fields(fields: Fields) { def = event(fields); return this },
    shown: () => currentBlock(row, read, "en").primary as StoredFields,
    row: () => row.primary,
    strange: () => strangeFields(row, def).map(({ path, fault }) => `${path} ${fault}`),
    save(next: StoredFields) {
      row = acceptBlocks([block(next)], [row], read, (type, field) => { throw new Error(`${type}: ${field}`) })[0]!
      return this
    },
    /** The editor sends all that it shows, with one change. */
    type(change: StoredFields) { return this.save({ ...this.shown(), ...change }) },
  }
}

describe("a Save is checked against the fields of today", () => {
  const today = { title: text(), when: date(), price: number({ default: 0 }).optional(), days: list(group({ day: text() })) }

  test("refuses an invented name and a value of another type, at the top and in a list", () => {
    const p = page({ title: "Trip" }).fields(today)
    const wrong: [StoredFields, string][] = [
      [{ invented: "x" }, "invented"], [{ days: [{ itemId: "a", day: "Mon", invented: "x" }] }, "days.invented"],
      [{ price: "12" }, "price"], [{ when: "Every Sunday" }, "when"], [{ title: 5 }, "title"], [{ days: "Mon" }, "days"], [{ days: ["Mon"] }, "days"],
    ]
    for (const [change, field] of wrong) expect(() => p.type(change)).toThrow(`event: ${field}`)
    expect(p.row()).toEqual({ title: "Trip" })
  })

  test("a field that a wrong merge loses keeps its words, also in a row that moves; a deleted row is gone", () => {
    const p = page({ title: "Trip", subtitle: "Three hours", days: [{ itemId: "a", day: "Mon", note: "Coat" }, { itemId: "b", day: "Tue", note: "No dogs" }] }).fields(today)
    expect(JSON.stringify(p.shown())).not.toMatch(/Three hours|Coat/)
    const [a, b] = p.shown().days as StoredFields[]
    p.type({ title: "New", days: [b!, a!] })
    expect(p.row()).toEqual({ title: "New", subtitle: "Three hours", when: "", days: [{ itemId: "b", day: "Tue", note: "No dogs" }, { itemId: "a", day: "Mon", note: "Coat" }] })
    expect(() => p.type({ subtitle: "By hand" })).toThrow("event: subtitle")
    expect(p.strange()).toEqual(["primary.subtitle gone", "primary.days.note gone", "primary.days.note gone"])
    p.type({ days: [b!] })
    expect(JSON.stringify(p.row())).not.toContain("Coat")
    expect(p.fields({ ...today, subtitle: text() }).shown().subtitle).toBe("Three hours")
  })

  test("a new block, or one with another id, takes no words of another block", () => {
    const def = event(today)
    const [added] = acceptBlocks([{ ...block({ title: "Copy", when: "" }), id: "e2" }], [block({ title: "Trip", subtitle: "Three hours" })], () => def, () => {})
    expect(added!.primary).toEqual({ title: "Copy", when: "" })
  })

  test("the rows of the block itself follow the same rules", () => {
    const def = { primary: group({}), items: list(group({ label: text() })) }
    const row = { ...block({}), items: [{ itemId: "a", label: "One", note: "Hidden" }] }
    const [saved] = acceptBlocks([{ ...block({}), items: [{ itemId: "a", label: "First" }] }], [row], () => def, () => {})
    expect(saved!.items).toEqual([{ itemId: "a", label: "First", note: "Hidden" }])
  })

  test("an emptied field is empty, and false is a value", () => {
    const p = page({ title: "Trip", price: 5, open: true }).fields({ ...today, open: boolean({ default: true }) })
    const { price, ...shown } = p.shown()
    expect(price).toBe(5)
    expect(p.save({ ...shown, open: false }).shown()).toMatchObject({ open: false })
    expect(p.row()).not.toHaveProperty("price")
  })
})

test("a type that is changed by hand is found, and its words stay until the person fills the field", () => {
  const p = page({ title: "Trip", when: "Every Sunday", days: ["Mon"] }).fields({ title: text(), when: date(), days: list(number({ default: 0 })) })
  expect(p.shown()).toEqual({ title: "Trip", when: "", days: [] })
  expect(p.strange()).toEqual(["primary.when other type", "primary.days other type"])
  expect(p.type({ title: "New" }).row()).toMatchObject({ title: "New", when: "Every Sunday" })
  expect(p.type({ when: "2027-01-05" }).row()).toMatchObject({ when: "2027-01-05" })
})

test("words that are not one of the choices of today are found; a value of another kind is another type", () => {
  const colour = { colour: select({ options: ["red", "green"], default: "red" }) }
  const found = (value: StoredFields[string]) => page({ colour: value }).fields(colour).strange()
  expect(found("blue")).toEqual(["primary.colour no choice"])
  expect(found("green")).toEqual([])
  expect([found(5), found('{"type":"doc","content":[]}')]).toEqual([["primary.colour other type"], ["primary.colour other type"]])
})
