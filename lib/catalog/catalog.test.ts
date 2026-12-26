import { blockProfile } from "@/test-utils/block-profile"
import { describe, expect, it } from "vitest"
import { catalogAssets } from "./assets"
import { getCatalogAsset, listCatalog, searchCatalog } from "./query"
import { catalogSchema } from "./schema"

describe("formulacms catalog", () => {
  it("contains valid, uniquely identified public assets", () => {
    expect(() => catalogSchema.parse(catalogAssets)).not.toThrow()
    expect(new Set(catalogAssets.map((asset) => asset.id)).size).toBe(
      catalogAssets.length
    )
    expect(catalogAssets.every((asset) => asset.visibility === "public")).toBe(
      true
    )
  })

  it("searches deterministically across names, tags, and discovery metadata", blockProfile(["contact-form"]), () => {
    expect(listCatalog()).toHaveLength(catalogAssets.length)
    expect(
      searchCatalog({ query: "contact form" }).map(({ id }) => id)
    ).toEqual(["block:contact-form"])
    expect(
      searchCatalog({ query: "local-business" }).map(({ id }) => id)
    ).toEqual(["block:contact-form"])
    expect(
      searchCatalog({ query: "agency services" }).map(({ id }) => id)
    ).toEqual([])
    expect(
      searchCatalog({ query: "lead capture" }).map(({ id }) => id)
    ).toEqual(["block:contact-form"])
    expect(searchCatalog({ group: "misc" }).map(({ id }) => id)).toEqual([
      "block:contact-form",
    ])
    expect(searchCatalog({ group: "features" }).map(({ id }) => id)).toEqual(
      []
    )
  })

  it("gets an asset by stable ID or slug and fails closed for unknown IDs", blockProfile(["contact-form"]), () => {
    expect(getCatalogAsset("block:contact-form")?.slug).toBe("contact-form")
    expect(getCatalogAsset("CONTACT-FORM")?.id).toBe("block:contact-form")
    expect(getCatalogAsset("block:not-real")).toBeUndefined()
  })
})
