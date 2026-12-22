import { describe, expect, it } from "vitest"
import { pageContentType } from "@/convex/lib/contentTypes/page"
import {
  SYSTEM_OWNED_LOCALIZED_FIELDS,
  SYSTEM_OWNED_SHARED_FIELDS,
  filterOwnedFields,
  isSystemOwnedLocalizedField,
  isSystemOwnedSharedField,
} from "./system-owned-fields"

// The ownership map is load-bearing: the C8 generic Content panel skips any
// key here, so a missed system-panel key would double-render title/meta or
// duplicate a settings control.

describe("system-owned-fields", () => {
  it("covers title/metaTitle/metaDescription — every registered localized panel", () => {
    for (const key of ["title", "heading", "metaTitle", "metaDescription"]) {
      expect(isSystemOwnedLocalizedField(key)).toBe(true)
    }
    expect(isSystemOwnedLocalizedField("roleTitle")).toBe(false)
    expect(isSystemOwnedLocalizedField("bio")).toBe(false)
  })

  it("owns no shared field: every declared shared field renders in the generic panel", () => {
    expect(SYSTEM_OWNED_SHARED_FIELDS.size).toBe(0)
    for (const key of ["tags", "authorIds", "category", "featured"]) {
      expect(isSystemOwnedSharedField(key)).toBe(false)
    }
  })

  it("filterOwnedFields drops matching keys, preserves insertion order", () => {
    const input = { a: 1, b: 2, c: 3, d: 99 }
    const filtered = filterOwnedFields(input, new Set(["b", "d"]))
    expect(Object.keys(filtered)).toEqual(["a", "c"])
    expect(filtered).toEqual({ a: 1, c: 3 })
  })

  it("page descriptor has no shared fields; localized title/meta stay system-owned", () => {
    // Sanity — page descriptor is empty sharedFields, three localized keys
    // that are all system-owned. Generic panel renders nothing for page.
    expect(Object.keys(pageContentType.sharedFields)).toEqual([])
    for (const key of Object.keys(pageContentType.localizedFields)) {
      expect(SYSTEM_OWNED_LOCALIZED_FIELDS.has(key)).toBe(true)
    }
  })
})
