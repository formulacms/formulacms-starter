import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test, vi } from "vitest"
import {
  CONTENT_TYPES,
  contentTypeDefs,
  REGISTERED_CONTENT_TYPES,
} from "@/convex/lib/contentTypes"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import {
  adminContentTypeDetail,
  adminContentTypeCapabilities,
  adminContentTypePluralMessageKey,
  adminContentTypeSingularMessageKey,
  adminContentTypes,
  menuContentTypeOptionLabel,
  type MenuContentTypeOptionKey,
} from "./content-types"

// The site owner names the content types of a site; this file gives such names where a case needs them.
vi.mock("@/convex/lib/contentTypes/registry.generated", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/convex/lib/contentTypes/registry.generated")>()), siteContentTypeLabels: undefined,
}))

// A site curates which types it activates, so "the non-routable one" is not a
// fixed slug. A site may activate none, in
// which case there is nothing for this rule to be wrong about.
const nonRoutableType = CONTENT_TYPES.find(
  (type) => adminContentTypeDetail(type)?.routable === false
)

describe("admin content-type projections", () => {
  test("projects AI creation eligibility from every descriptor", () => {
    for (const type of CONTENT_TYPES) {
      expect(adminContentTypeCapabilities(type).aiPageCreation).toBe(
        contentTypeDefs[type].capabilities.aiPageCreation
      )
    }
  })
  test("enumerates the active catalog and exposes client-safe detail", () => {
    const summaries = adminContentTypes()
    const page = adminContentTypeDetail("page")

    expect(summaries.map((summary) => summary.type)).toEqual(CONTENT_TYPES)
    expect(page).toMatchObject({ type: "page", routable: true })
    expect(page?.localizedFields).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "title" })])
    )
    expect(page).not.toHaveProperty("sharedValidator")
  })

  test.skipIf(!nonRoutableType)(
    "renders non-routable active types without inventing a URL",
    () => {
      expect(adminContentTypeDetail(nonRoutableType!)).toMatchObject({
        type: nonRoutableType,
        routable: false,
        pathPrefix: null,
      })
    }
  )

  test("does not expose unknown or registered-but-inactive slugs", () => {
    expect(adminContentTypeDetail("unknown")).toBeNull()
  })
})

describe("menu content-type option labels", () => {
  type OptionMessages = typeof en.menus.items.contentTypeOptions

  function translator(messages: OptionMessages) {
    return (key: MenuContentTypeOptionKey) =>
      messages[key.slice("contentTypeOptions.".length) as keyof OptionMessages]
  }

  test.each([
    ["page", "Pages", "Pages"],
  ])("shipped type %s keeps its translated label", (type, english, french) => {
    const entry = { type, singular: "Ignored", plural: "Ignored" }
    const enOptions = en.menus.items.contentTypeOptions
    const frOptions = fr.menus.items.contentTypeOptions
    expect(menuContentTypeOptionLabel(entry, translator(enOptions))).toBe(
      english
    )
    expect(menuContentTypeOptionLabel(entry, translator(frOptions))).toBe(
      french
    )
  })

  test("an owner-written type shows its descriptor plural label", () => {
    const entry = { type: "event", singular: "Event", plural: "Events" }
    const enOptions = en.menus.items.contentTypeOptions
    expect(menuContentTypeOptionLabel(entry, translator(enOptions))).toBe(
      "Events"
    )
  })

  test("an owner-written type with no plural label falls back to its label", () => {
    const entry = { type: "event", singular: "Event", plural: "" }
    const enOptions = en.menus.items.contentTypeOptions
    expect(menuContentTypeOptionLabel(entry, translator(enOptions))).toBe(
      "Event"
    )
  })
})

describe("admin content-type message keys", () => {
  const messagesDir = join(process.cwd(), "messages/admin")
  const labelledTypes = readdirSync(messagesDir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      const messages = JSON.parse(
        readFileSync(join(messagesDir, file), "utf8")
      ) as { sidebar: { contentType: Record<string, unknown> } }
      return [file, Object.keys(messages.sidebar.contentType)] as const
    })

  test.each(labelledTypes)(
    "every content type labelled in %s gets typed keys",
    (_file, types) => {
      expect(types.length).toBeGreaterThan(0)
      for (const type of types) {
        expect(adminContentTypeSingularMessageKey(type)).toBe(
          `${type}.singular`
        )
        expect(adminContentTypePluralMessageKey(type)).toBe(`${type}.plural`)
      }
    }
  )

  test("a type with no reviewed copy gets no key", async () => {
    // The names of the site owner's own types are in the registry of the site, not in messages/admin.
    const site = await vi.importActual("@/convex/lib/contentTypes/registry.generated")
    const labelled = new Set([...labelledTypes.flatMap(([, types]) => types), ...Object.keys(site.siteContentTypeLabels ?? {})])
    const unlabelled = [
      "unknown",
      ...REGISTERED_CONTENT_TYPES.filter((type) => !labelled.has(type)),
    ]
    for (const type of unlabelled) {
      expect(adminContentTypeSingularMessageKey(type)).toBeNull()
      expect(adminContentTypePluralMessageKey(type)).toBeNull()
    }
  })
})

describe("generated site content-type names", () => {
  test("overrides only names for the selected language, with English fallback", async () => {
    const { applySiteContentTypeLabels } = await import("./content-types")
    const labels = {
      event: { en: { singular: "Event", plural: "Events" }, fr: { singular: "Événement", plural: "Événements" } },
      custom: { en: { singular: "Custom", plural: "Customs" } },
    }
    const french = applySiteContentTypeLabels(fr, "fr", labels)
    const english = applySiteContentTypeLabels(en, "en", labels)
    expect(Reflect.get(french.sidebar.contentType, "event")).toEqual(labels.event.fr)
    expect(Reflect.get(french.sidebar.contentType, "custom")).toEqual(labels.custom.en)
    expect(Reflect.get(english.sidebar.contentType, "event")).toEqual(labels.event.en)
    expect(french.editor).toBe(fr.editor)
    expect(french.sidebar.nav).toBe(fr.sidebar.nav)
    expect(fr.sidebar.contentType).not.toHaveProperty("event")
    expect(applySiteContentTypeLabels(fr, "fr")).toBe(fr)
  })
})
