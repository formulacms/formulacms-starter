import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import { copyLibraryPaths, libraryRoot } from "@/test-utils/fixture-place"
import { planContentTypeGeneration } from "./generate"
import { parseContentTypeSpecJson } from "./spec"

// The declared admin languages; a test may replace the list.
const declared = vi.hoisted(() => ({ locales: ["en", "fr"] }))
vi.mock("../../i18n/admin-dictionaries", () => ({
  get ADMIN_DICTIONARY_LOCALES() {
    return declared.locales
  },
}))
afterEach(() => {
  declared.locales = ["en", "fr"]
})

const LABELS = {
  en: { singular: "Event", plural: "Events" },
  fr: { singular: "Événement", plural: "Événements" },
}

function eventSpec(labels: Record<string, unknown> = LABELS) {
  return parseContentTypeSpecJson(
    JSON.stringify({
      type: "event",
      labels,
      routing: { pathPrefix: "events" },
      capabilities: {
        blockBody: true,
        revisions: true,
        scheduling: true,
        presence: true,
        requiresBodyContent: false,
      },
      sharedFields: {
        startsAt: { kind: "datetime", public: true },
      },
      localizedFields: {
        title: { kind: "text", public: true },
      },
      referenceCard: {
        title: { scope: "localized", field: "title" },
      },
    })
  )
}

// A project of formulacms itself: in a site the plan writes in site/.
const root = libraryRoot()
beforeAll(() => copyLibraryPaths(root, ["convex/lib/contentTypes", "messages/admin"]))

describe("planContentTypeGeneration", () => {
  test("plans every projection for a new content type without writing", async () => {
    const plan = await planContentTypeGeneration(eventSpec(), root)
    const paths = plan.files.map((file) => file.path)

    expect(paths).toContain("convex/lib/contentTypes/event.ts")
    expect(paths).toContain(
      "convex/lib/contentTypes/content-types.manifest.json"
    )
    expect(paths).toContain("convex/lib/contentTypes/schemaArms.generated.ts")
    expect(paths).toContain("convex/lib/contentTypes/inputShapes.generated.ts")
    expect(paths).toContain("components/content-types/renderers.generated.ts")
    expect(paths).toContain("messages/admin/en.json")
    expect(paths).toContain("messages/admin/fr.json")
    expect(
      plan.files.find(
        (file) => file.path === "convex/lib/contentTypes/registry.generated.ts"
      )?.content
    ).toContain("event: eventContentType")
  })

  test.each(["setup", "fr"])("refuses an address that formulacms uses itself: /%s", async (pathPrefix) => {
    await expect(
      planContentTypeGeneration({ ...eventSpec(), routing: { pathPrefix } }, root)
    ).rejects.toThrow(`formulacms uses the URL prefix "${pathPrefix}" itself`)
  })

  test("a French word stands in the definition", async () => {
    const routing = { pathPrefix: "events", pathPrefixByLocale: { fr: "evenements" } }
    const plan = await planContentTypeGeneration({ ...eventSpec(), routing }, root)
    expect(plan.files[0]!.content).toContain(
      'routing: { pathPrefix: "events", pathPrefixByLocale: { fr: "evenements" } },'
    )
  })

  test("reads the admin languages from the declared list, not the folder", async () => {
    declared.locales = ["en"]
    const paths = (
      await planContentTypeGeneration(eventSpec(), root)
    ).files.map((file) => file.path)
    expect(paths).toContain("messages/admin/en.json")
    expect(paths).not.toContain("messages/admin/fr.json")
  })

  test("names the messages file of a declared language that has none", async () => {
    declared.locales = ["en", "fr", "de"]
    const spec = eventSpec({
      ...LABELS,
      de: { singular: "Veranstaltung", plural: "Veranstaltungen" },
    })
    await expect(
      planContentTypeGeneration(spec, root)
    ).rejects.toThrow("messages/admin/de.json is missing.")
  })
})
