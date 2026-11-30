import { describe, expect, test } from "vitest"
import type { Id } from "./_generated/dataModel"
import type { NavItem, PanelSection } from "./lib/menu"
import { walkCanonicalMenuTargets } from "./lib/menu"
import { removePageLinks } from "./lib/menu/targetRemoval"
import { validateCanonicalMenu } from "./lib/menu/validate"

const a = "page-a" as Id<"pages">
const b = "page-b" as Id<"pages">
const internal = (pageId = a) => ({ type: "internal" as const, pageId })
const label = { en: "Link", fr: "Lien" }
const wrap = (sections: PanelSection[]): NavItem[] => [{
  id: "panel", label, panel: { columns: 1, sections },
}]

describe("removePageLinks", () => {
  test.each([
    ["link group", wrap([{ id: "group", kind: "linkGroup", links: [{ id: "link", label, target: internal() }] }])],
    ["top-level", [{ id: "item", label, target: internal() }]],
    ["top-level with panel", [{ ...wrap([])[0]!, target: internal() }]],
    ["featured card", wrap([{ id: "feature", kind: "featured", heading: label, target: internal() }])],
    ["see all", wrap([{ id: "list", kind: "dynamicList", source: { pageType: "landing-page", limit: 3 }, seeAll: { label, target: internal() } }])],
  ] satisfies [string, NavItem[]][])("removes %s and leaves a valid menu", (_, nav) => {
    const before = structuredClone(nav)
    const result = removePageLinks(nav, a)
    expect(result.removed).toBe(1)
    expect(walkCanonicalMenuTargets(result.nav)).toEqual([])
    expect(() => validateCanonicalMenu(result.nav)).not.toThrow()
    expect(nav).toEqual(before)
  })

  test("keeps a top-level panel and all its translations", () => {
    const nav = [{ ...wrap([])[0]!, target: internal() }]
    const result = removePageLinks(nav, a)
    expect(result.nav[0]).not.toHaveProperty("target")
    expect(result.nav[0]?.panel).toBe(nav[0]!.panel)
    expect(result.nav[0]?.label).toEqual(label)
  })

  test("column featured Link and footer see-all lose only the linked node", () => {
    const nav: NavItem[] = [{ id: "item", label, panel: {
      layout: "columns", columns: [{ id: "column", sections: [
        { id: "feature", kind: "featured", heading: label, link: { label, target: internal() } },
      ] }], footer: { sections: [
        { id: "list", kind: "dynamicList", source: { pageType: "landing-page", limit: 3 }, seeAll: { label, target: internal(b) } },
      ] },
    } }]
    const result = removePageLinks(nav, new Set([a, b]))
    expect(result.removed).toBe(2)
    expect(walkCanonicalMenuTargets(result.nav)).toEqual([])
    expect(JSON.stringify(result.nav)).not.toContain('"link":')
    expect(JSON.stringify(result.nav)).not.toContain('"seeAll":')
    expect(() => validateCanonicalMenu(result.nav)).not.toThrow()
  })

  test("no match returns the same array and zero", () => {
    const nav: NavItem[] = [{ id: "item", label, target: internal(b) }]
    expect(removePageLinks(nav, a)).toEqual({ nav, removed: 0 })
    expect(removePageLinks(nav, a).nav).toBe(nav)
  })
})
