import { describe, expect, it } from "vitest"
import {
  PICKER_GROUPS,
  findPickerIcon,
  pickerIconCount,
  searchPickerIcons,
} from "./system-icon-search"

// Icon picker search (Icons B1, decision D21): the owner types an English or
// French name, in any case and with or without accents.
describe("system icon search", () => {
  it("lists all 311 system icons in group order when the text is empty", () => {
    expect(pickerIconCount()).toBe(311)
    expect(searchPickerIcons("  ")).toHaveLength(311)
    expect(PICKER_GROUPS.at(-1)?.id).toBe("social")
  })

  it("finds every icon by its own English and French name", () => {
    for (const group of PICKER_GROUPS) {
      for (const icon of group.items) {
        for (const label of [icon.en, icon.fr]) {
          expect(searchPickerIcons(label).map((hit) => hit.name), label).toContain(icon.name)
        }
      }
    }
  })

  it("ranks an exact name first, then names that start with the text", () => {
    expect(searchPickerIcons("star")[0]?.name).toBe("Star")
    expect(searchPickerIcons("STAR")[0]?.name).toBe("Star")
    const names = searchPickerIcons("arrow").map((hit) => hit.en)
    expect(names.slice(0, 3).every((name) => name.toLowerCase().startsWith("arrow"))).toBe(true)
  })

  it("ignores accents, matches French keywords and needs every typed word", () => {
    expect(searchPickerIcons("etoile")[0]?.name).toBe("Star")
    expect(searchPickerIcons("favori").map((hit) => hit.name)).toContain("Star")
    expect(searchPickerIcons("arrow left").map((hit) => hit.name)).toContain("ArrowLeft")
    expect(searchPickerIcons("star zzzz")).toEqual([])
  })

  it("looks up a stored value and refuses unknown or non-string values", () => {
    expect(findPickerIcon("BrandGithub")?.en).toBe("GitHub")
    expect(findPickerIcon("NotAnIcon")).toBeUndefined()
    expect(findPickerIcon("constructor")).toBeUndefined()
    expect(findPickerIcon(undefined)).toBeUndefined()
    expect(findPickerIcon(3)).toBeUndefined()
  })
})
