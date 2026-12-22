import { expect, test } from "vitest"
import { parseBlockSpecJson, previewBlockSpecPersistence } from "./persist"

// Owner, 2026-12-19: no limit on how many lists a block has, how deep they
// nest or how many rows a list allows. These run the real dry-run save path
// (admission, scaffold, renderer binding and sample checks) without writing.
const text = { kind: "text" }
const title = { kind: "richText", config: { contract: "title", heading: { role: "blockTitle" } } }
const list = (fields: Record<string, unknown>, max?: number) =>
  ({ kind: "list", item: { kind: "group", fields }, config: max === undefined ? {} : { max } })
const spec = (type: string, fields: Record<string, unknown>) => parseBlockSpecJson(JSON.stringify({
  type, label: type, description: "List limits case", icon: "Layers", group: "misc",
  primary: { kind: "group", fields: { title, ...fields } },
}))

test("a pricing block with five named lists and a 40-row logo wall passes the dry-run save", async () => {
  const dry = await previewBlockSpecPersistence(spec("list-limits-pricing-wall", {
    plans: list({ name: text, features: list({ label: text }, 12) }, 4),
    logos: list({ name: text }, 40),
    stats: list({ value: text, label: text }, 6),
    faqs: list({ question: text, answer: text }, 10),
    notes: list({ label: text }, 3),
  }))
  expect(dry.conflicts).toEqual([])
})

test("a list three levels deep passes the dry-run save", async () => {
  const dry = await previewBlockSpecPersistence(spec("list-limits-menu-tree", {
    sections: list({ name: text, groups: list({ name: text, links: list({ label: text }, 8) }, 4) }, 4),
  }))
  expect(dry.conflicts).toEqual([])
})
