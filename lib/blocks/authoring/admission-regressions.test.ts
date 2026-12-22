import { describe, expect, it } from "vitest"
import { admitBlockSpec } from "./factory-policy"
import { specToPrimitive, type BlockSpec, type FieldSpec } from "./scaffold"
import { deriveOutlineDescriptor, resolvePageOutline, validateOutlineDescriptor } from "@/lib/blocks/page-outline"
import type { Block } from "@/convex/lib/blocks"

const title = (parent?: string): FieldSpec => ({
  kind: "richText", config: { contract: "title", heading: { role: "itemTitle", ...(parent ? { parent } : {}) } },
})
const body = (parent: string): FieldSpec => ({ kind: "richText", config: { profile: "basic", headingFloor: { parent } } })
const cards = (parent = "primary.cards.title"): FieldSpec => ({
  kind: "list", config: { max: 4 }, item: { kind: "group", fields: { title: title(), body: body(parent) } },
})
function spec(fields: Record<string, FieldSpec>, opensPage = false): BlockSpec {
  return { type: "policy-fixture", label: "Fixture", description: "Fixture", icon: "Layers", group: "misc", primary: { kind: "group", fields }, opensPage }
}

describe("block admission regressions", () => {
  it.each([
    ["self", { a: title("primary.a") }],
    ["cycle", { a: title("primary.b"), b: title("primary.a") }],
    ["indexed", { cards: cards("primary.cards[3].title") }],
    ["outside repeated item", { cards: cards(), body: body("primary.cards.title") }],
  ])("refuses %s heading parents", (_name, fields) => {
    expect(() => admitBlockSpec(spec(fields))).toThrow()
  })
  it("accepts a correctly spelled parent in the same repeated item", () => {
    expect(() => admitBlockSpec(spec({ cards: cards() }))).not.toThrow()
  })
  it("refuses a named scalar list as an outside heading parent", () => {
    const input = spec({ titles: { kind: "list", config: { max: 4 }, item: title() }, body: body("primary.titles") })
    const descriptor = deriveOutlineDescriptor({ primary: specToPrimitive(input.primary) })!
    expect(validateOutlineDescriptor(descriptor)).toContain("primary.body: parent outside repeated item")
    expect(() => admitBlockSpec(input)).toThrow(/parent outside repeated item/)
  })
  it.each([
    ["legacy scalar", "items", undefined],
    ["named scalar", "primary.titles", ["primary.titles"]],
    ["named group", "primary.cards", ["primary.cards"]],
  ])("refuses outside parents at and inside %s list scopes", (_name, list, repeatedPaths) => {
    for (const parent of [list, `${list}.title`]) {
      expect(validateOutlineDescriptor({
        opensPage: false, repeatedPaths,
        fields: { [parent]: {}, "primary.body": { kind: "body", parent } },
      })).toContain("primary.body: parent outside repeated item")
    }
  })
  it("render refuses a parent in a different repeated item scope", () => {
    const input = spec({ cards: cards(), body: body("primary.cards.title") })
    const descriptor = deriveOutlineDescriptor({ primary: specToPrimitive(input.primary) })!
    const block = { type: "policy-fixture", id: "fixture", enabled: true, primary: {} } as unknown as Block
    expect(() => resolvePageOutline({ blocks: [block], locale: "en", mode: "page", descriptors: { "policy-fixture": descriptor } })).toThrow(/parent outside repeated item/)
  })
})
