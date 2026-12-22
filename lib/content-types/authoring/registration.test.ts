import { describe, expect, test } from "vitest"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ContentTypeManifestEntry } from "./manifest"
import {
  renderRegistryFile,
  renderInputShapesFile,
  renderPageTypesFile,
  renderRenderersFile,
  renderSchemaArmsFile,
  planContentTypeRegistration,
  syncContentTypeRegistration,
} from "./registration"

const entries: ContentTypeManifestEntry[] = [
  {
    type: "event",
    module: "event",
    exportName: "eventContentType",
    labels: { en: { singular: "Event", plural: "Events" } },
    selected: true,
    blockBody: true,
    pathPrefix: "events",
    renderer: "default-block-body",
    sharedFieldKeys: ["startsAt"],
    localizedFieldKeys: ["title"],
  },
  {
    type: "quote",
    module: "quote",
    exportName: "quoteContentType",
    labels: { en: { singular: "Quote", plural: "Quotes" } },
    selected: true,
    blockBody: false,
    renderer: "none",
    sharedFieldKeys: ["speaker"],
    localizedFieldKeys: ["title", "body"],
  },
]

describe("content-type registration projections", () => {
  test("an extra type changes six whole generated files and no hand-written host", async () => {
    const before = await planContentTypeRegistration(entries)
    const after = await planContentTypeRegistration([
      ...entries,
      { ...entries[0]!, type: "seminar", module: "seminar", exportName: "seminarContentType" },
    ])
    expect(after.map(({ path }) => path)).toEqual([
      "convex/lib/contentTypes/registry.generated.ts",
      "convex/lib/pages/pageTypes.generated.ts",
      "convex/lib/contentTypes/schemaArms.generated.ts",
      "convex/lib/contentTypes/inputShapes.generated.ts",
      "convex/lib/contentTypes/starterSelection.generated.ts",
      "components/content-types/renderers.generated.ts",
    ])
    for (const [index, file] of after.entries()) {
      expect(file.content).not.toBe(before[index]!.content)
      expect(file.content).toMatch(/^\/\/ Generated from .*manifest\.json/)
      expect(file.content).toContain("Do not edit")
      expect(file.content).toContain("pnpm content-types:sync")
    }
  })

  test("missing generated files are stale and sync can create them without hosts", async () => {
    const root = await mkdtemp(join(tmpdir(), "content-types-sync-"))
    try {
      await mkdir(join(root, ".formulacms"))
      await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "mother" }))
      const planned = await planContentTypeRegistration(entries, root)
      expect((await syncContentTypeRegistration(entries, { root, dryRun: true })).files)
        .toEqual(planned.map(({ path }) => path))
      await syncContentTypeRegistration(entries, { root })
      expect((await syncContentTypeRegistration(entries, { root, dryRun: true })).files)
        .toEqual([])
    } finally {
      await rm(root, { recursive: true })
    }
  })

  test("projects every storage and runtime enumeration from one manifest", () => {
    const index = renderRegistryFile(entries)
    const pageTypes = renderPageTypesFile(entries)
    const schema = renderSchemaArmsFile(entries)
    const inputs = renderInputShapesFile(entries)
    const renderers = renderRenderersFile(entries)

    expect(index).toContain(
      'import { eventContentType } from "./event"'
    )
    expect(index).toContain("event: eventContentType")
    expect(index).toContain('v.literal("quote")')
    expect(pageTypes).toContain('"event"')
    expect(schema).toContain(
      "armLocalizedContentValidator(eventContentType)"
    )
    expect(schema).toContain(
      "armLocalizedContentValidatorNoBlocks(quoteContentType)"
    )
    expect(schema).toContain("eventStagingArmFields")
    expect(schema).toContain("...quoteArmFields")
    expect(schema).toContain(
      "...eventArmFields"
    )
    expect(schema).toContain(
      "...stagedOverlayExtras"
    )
    expect(inputs).toContain("eventDraftInput")
    expect(inputs).toContain(
      [
        "const quoteDraftInput = v.object({",
        '  pageType: v.literal("quote"),',
        "  localized: quoteContentType.localizedValidator,",
        "  ...perLanguageInput,",
        "})",
      ].join("\n")
    )
    expect(renderers).toContain("DefaultBlockBodyRenderer")
    expect(renderers).toContain(
      'event: { kind: "blockBody", Component: DefaultBlockBodyRenderer }'
    )
    expect(renderers).not.toContain("quote: { kind:")
  })
})
