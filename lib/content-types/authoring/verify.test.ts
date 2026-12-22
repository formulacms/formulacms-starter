import { describe, expect, test, vi } from "vitest"
import type { ContentTypeManifestEntry } from "./manifest"
import * as registration from "./registration"
import { readContentTypeManifest } from "./registration"
import {
  contentTypeFieldSimilarity,
  rendererRegistrationErrors,
  verifyContentTypes,
} from "./verify"

describe("verifyContentTypes", () => {
  test("reaches manifest parity through the shared definition check exactly once", async () => {
    const entries = await readContentTypeManifest(process.cwd())
    const changed = entries.map((entry) => entry.type === "page"
      ? { ...entry, sharedFieldKeys: [...entry.sharedFieldKeys, "venueNote"] }
      : entry)
    const read = vi.spyOn(registration, "readContentTypeManifest").mockResolvedValue(changed)
    try {
      const result = await verifyContentTypes({ root: process.cwd(), type: "page" })
      const parity = result.errors.filter((error) => error.includes("shared validator fields do not match manifest."))
      expect(parity).toHaveLength(1)
      expect(parity[0]).toContain('Content type "page", field "venueNote"')
      expect(result.verifiedTypes).toEqual(["page"])
    } finally {
      read.mockRestore()
    }
  })

  test("verifies every registered content type through the manifest", async () => {
    const result = await verifyContentTypes({
      root: process.cwd(),
      type: "all",
    })

    expect(result.errors).toEqual([])
    // Read the list: the starter registers fewer types than the source.
    expect(result.verifiedTypes).toEqual(
      (await readContentTypeManifest(process.cwd())).map(({ type }) => type)
    )
  })

  test("verifies one requested type without reporting on the others", async () => {
    // The renderer-side checks deliberately run across the whole manifest —
    // a broken registration is a repository fact, not a per-type one — but the
    // descriptor pass and the report must narrow to what was asked for.
    const result = await verifyContentTypes({
      root: process.cwd(),
      type: "page",
    })

    expect(result.errors).toEqual([])
    expect(result.verifiedTypes).toEqual(["page"])
  })

  test("reports an unknown type rather than silently verifying nothing", async () => {
    const result = await verifyContentTypes({
      root: process.cwd(),
      type: "not-a-content-type",
    })

    expect(result.errors).toContain("Unknown content type: not-a-content-type.")
    expect(result.verifiedTypes).toEqual([])
  })

  test("warns from domain fields rather than universal title metadata", () => {
    const base: ContentTypeManifestEntry = {
      type: "event",
      module: "event",
      exportName: "eventContentType",
      labels: { en: { singular: "Event", plural: "Events" } },
      selected: true,
      blockBody: true,
      renderer: "default-block-body",
      sharedFieldKeys: ["startsAt", "venueId"],
      localizedFieldKeys: ["title", "summary"],
    }
    const nearDuplicate: ContentTypeManifestEntry = {
      ...base,
      type: "session",
      module: "session",
      exportName: "sessionContentType",
      sharedFieldKeys: ["startsAt", "venueId"],
    }

    expect(contentTypeFieldSimilarity(base, nearDuplicate)).toBe(1)
  })

  test("scores two types that declare nothing beyond universal metadata as identical", () => {
    // The ADR-0039 case the guard exists for: a new type that differs from an
    // existing one only by name. Both comparison sets reduce to empty once the
    // universal metadata is excluded — that must read as identical, not as
    // "nothing in common".
    const base: ContentTypeManifestEntry = {
      type: "page",
      module: "page",
      exportName: "pageContentType",
      labels: { en: { singular: "Page", plural: "Pages" } },
      selected: true,
      blockBody: true,
      renderer: "default-block-body",
      sharedFieldKeys: [],
      localizedFieldKeys: ["title", "metaTitle", "metaDescription"],
    }
    const twin: ContentTypeManifestEntry = {
      ...base,
      type: "microsite",
      module: "microsite",
      exportName: "micrositeContentType",
    }

    expect(contentTypeFieldSimilarity(base, twin)).toBe(1)
  })

  test("does not equate a bare type with one that has distinguishing fields", () => {
    const bare: ContentTypeManifestEntry = {
      type: "page",
      module: "page",
      exportName: "pageContentType",
      labels: { en: { singular: "Page", plural: "Pages" } },
      selected: true,
      blockBody: true,
      renderer: "default-block-body",
      sharedFieldKeys: [],
      localizedFieldKeys: ["title"],
    }
    const distinguished: ContentTypeManifestEntry = {
      ...bare,
      type: "vacancy",
      module: "vacancy",
      exportName: "vacancyContentType",
      sharedFieldKeys: ["department", "jobStatus"],
    }

    expect(contentTypeFieldSimilarity(bare, distinguished)).toBe(0)
  })

  test("blocks a routable pure-form type until its renderer is registered", () => {
    const entry: ContentTypeManifestEntry = {
      type: "location",
      module: "location",
      exportName: "locationContentType",
      labels: { en: { singular: "Location", plural: "Locations" } },
      selected: true,
      blockBody: false,
      pathPrefix: "locations",
      renderer: "none",
      sharedFieldKeys: [],
      localizedFieldKeys: ["title", "address"],
    }

    expect(rendererRegistrationErrors([entry])).toEqual([
      expect.stringContaining("needs a registered public renderer"),
    ])
    expect(
      rendererRegistrationErrors([
        {
          ...entry,
          renderer: "custom-pure-form",
          rendererModule: "./location",
          rendererExport: "LocationRenderer",
        },
      ])
    ).toEqual([])
  })

})
