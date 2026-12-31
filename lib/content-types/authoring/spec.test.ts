import { describe, expect, test } from "vitest"
import { parseContentTypeSpecJson } from "./spec"

describe("parseContentTypeSpecJson", () => {
  test("accepts a domain-neutral routable content type", () => {
    const spec = parseContentTypeSpecJson(
      JSON.stringify({
        type: "event",
        labels: {
          en: { singular: "Event", plural: "Events" },
          fr: { singular: "Événement", plural: "Événements" },
        },
        routing: { pathPrefix: "events" },
        capabilities: {
          blockBody: true,
          revisions: true,
          scheduling: true,
          presence: true,
          requiresBodyContent: false,
        },
        sharedFields: {
          startsAt: {
            kind: "datetime",
            public: true,
          },
          venue: {
            kind: "relation",
            optional: true,
            public: true,
            config: { pageTypes: ["page"] },
          },
        },
        localizedFields: {
          title: {
            kind: "text",
            public: true,
            config: { placeholder: "Untitled event" },
          },
          summary: {
            kind: "text",
            optional: true,
            public: true,
            config: { multiline: true },
          },
        },
        referenceCard: {
          title: { scope: "localized", field: "title" },
          subtitle: { scope: "localized", field: "summary" },
        },
        seo: { schemaOrgType: "Event", ogType: "website" },
      })
    )

    expect(spec.type).toBe("event")
    expect(spec.routing).toEqual({ pathPrefix: "events" })
    expect(spec.sharedFields.venue).toMatchObject({
      kind: "relation",
      optional: true,
      public: true,
    })
    expect(spec.labels.fr.plural).toBe("Événements")
  })

  test("accepts a routable pure-form model for a reviewed custom renderer", () => {
    const spec = parseContentTypeSpecJson(
      JSON.stringify({
        type: "location",
        labels: {
          en: { singular: "Location", plural: "Locations" },
          fr: { singular: "Lieu", plural: "Lieux" },
        },
        routing: { pathPrefix: "locations" },
        capabilities: {
          blockBody: false,
          revisions: true,
          scheduling: false,
          presence: true,
          requiresBodyContent: false,
        },
        sharedFields: {},
        localizedFields: {
          title: { kind: "text", public: true },
          address: { kind: "text", public: true },
        },
        referenceCard: {
          title: { scope: "localized", field: "title" },
          subtitle: { scope: "localized", field: "address" },
        },
      })
    )

    expect(spec.capabilities.blockBody).toBe(false)
    expect(spec.routing).toEqual({ pathPrefix: "locations" })
  })

  test("reads the word for each language and refuses one that is no address or no language", () => {
    const parse = (pathPrefixByLocale: unknown) =>
      parseContentTypeSpecJson(
        JSON.stringify({
          type: "blog",
          labels: { en: { singular: "Post", plural: "Posts" } },
          routing: { pathPrefix: "blog", pathPrefixByLocale },
          capabilities: {
            blockBody: true, revisions: true, scheduling: true, presence: true, requiresBodyContent: false,
          },
          sharedFields: {},
          localizedFields: { title: { kind: "text", public: true } },
          referenceCard: { title: { scope: "localized", field: "title" } },
        })
      ).routing
    expect(parse({ fr: "blogue" })).toEqual({ pathPrefix: "blog", pathPrefixByLocale: { fr: "blogue" } })
    expect(() => parse({ fr: "admin" })).toThrow('formulacms uses the URL prefix "admin" itself')
    expect(() => parse({ fr: "Mon Blogue" })).toThrow("routing.pathPrefixByLocale.fr")
    expect(() => parse({ french: "blogue" })).toThrow("routing.pathPrefixByLocale.french")
    expect(() => parse("blogue")).toThrow("routing.pathPrefixByLocale")
  })

  test("rejects reference-card pointers that cannot produce display text", () => {
    expect(() =>
      parseContentTypeSpecJson(
        JSON.stringify({
          type: "event",
          labels: {
            en: { singular: "Event", plural: "Events" },
          },
          capabilities: {
            blockBody: false,
            revisions: true,
            scheduling: false,
            presence: true,
            requiresBodyContent: false,
          },
          sharedFields: {
            hero: { kind: "image", public: true },
          },
          localizedFields: {
            title: { kind: "text", public: true },
          },
          referenceCard: {
            title: { scope: "shared", field: "hero" },
          },
        })
      )
    ).toThrow("referenceCard.title.field must reference a string-valued field")
  })

  test("a routed spec's Title stays optional and public so it falls back to the Heading", () => {
    const routed = (metaTitle: Record<string, unknown>) =>
      JSON.stringify({
        type: "event",
        labels: { en: { singular: "Event", plural: "Events" } },
        routing: { pathPrefix: "events" },
        capabilities: {
          blockBody: true,
          revisions: true,
          scheduling: false,
          presence: true,
          requiresBodyContent: false,
        },
        sharedFields: {},
        localizedFields: { title: { kind: "text", public: true }, metaTitle },
        referenceCard: { title: { scope: "localized", field: "title" } },
      })
    for (const metaTitle of [
      { kind: "text", public: true },
      { kind: "text", optional: true },
    ])
      expect(() => parseContentTypeSpecJson(routed(metaTitle))).toThrow(
        "localizedFields.metaTitle must be optional and public"
      )
    expect(
      parseContentTypeSpecJson(
        routed({ kind: "text", optional: true, public: true })
      ).localizedFields.metaTitle
    ).toMatchObject({ kind: "text", optional: true, public: true })
  })

  test("a routed spec refuses each universal field declared against its contract", () => {
    const routed = (localizedFields: Record<string, unknown>) =>
      JSON.stringify({
        type: "event",
        labels: { en: { singular: "Event", plural: "Events" } },
        routing: { pathPrefix: "events" },
        capabilities: {
          blockBody: true,
          revisions: true,
          scheduling: false,
          presence: true,
          requiresBodyContent: false,
        },
        sharedFields: {},
        localizedFields,
        referenceCard: { title: { scope: "localized", field: "title" } },
      })
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ title: { kind: "text" } }, "localizedFields.title must be a public text field"],
      [{ title: { kind: "text", public: true }, metaTitle: { kind: "text", optional: true } }, "localizedFields.metaTitle must be optional and public"],
      [{ title: { kind: "text", public: true }, metaTitle: { kind: "text", public: true } }, "localizedFields.metaTitle must be optional and public"],
      [{ title: { kind: "text", public: true }, metaDescription: { kind: "text", optional: true } }, "localizedFields.metaDescription must be optional and public"],
      [{ title: { kind: "text", public: true }, metaDescription: { kind: "text", public: true } }, "localizedFields.metaDescription must be optional and public"],
    ]
    for (const [fields, message] of cases) {
      expect(() => parseContentTypeSpecJson(routed(fields))).toThrow(message)
    }
    // The generated default keeps title public, so the public projection
    // still carries the Heading fallback for the tab title.
    const generated = parseContentTypeSpecJson(routed({})).localizedFields
    expect(generated.title).toMatchObject({ kind: "text", public: true })
    expect(generated.metaTitle).toMatchObject({ optional: true, public: true })
    expect(generated.metaDescription).toMatchObject({ optional: true, public: true })
  })

  test("a duplicable spec needs routing and no shared fields", () => {
    const duplicable = (parts: Record<string, unknown>) =>
      JSON.stringify({
        type: "event",
        labels: { en: { singular: "Event", plural: "Events" } },
        routing: { pathPrefix: "events" },
        capabilities: {
          blockBody: true,
          revisions: true,
          scheduling: false,
          presence: true,
          requiresBodyContent: false,
          duplicate: true,
        },
        sharedFields: {},
        localizedFields: { title: { kind: "text", public: true } },
        referenceCard: { title: { scope: "localized", field: "title" } },
        ...parts,
      })
    expect(parseContentTypeSpecJson(duplicable({})).capabilities.duplicate).toBe(true)
    expect(() =>
      parseContentTypeSpecJson(
        duplicable({ sharedFields: { venue: { kind: "text", public: true } } })
      )
    ).toThrow("capabilities.duplicate requires empty sharedFields")
    expect(() =>
      parseContentTypeSpecJson(duplicable({ routing: undefined }))
    ).toThrow("capabilities.duplicate requires routing")
  })

  describe("reserved storage names", () => {
    function specWith(
      sharedFields: Record<string, unknown>,
      localizedFields: Record<string, unknown>
    ) {
      return JSON.stringify({
        type: "event",
        labels: { en: { singular: "Event", plural: "Events" } },
        capabilities: {
          blockBody: true,
          revisions: true,
          scheduling: false,
          presence: true,
          requiresBodyContent: false,
        },
        sharedFields,
        localizedFields: { title: { kind: "text", public: true }, ...localizedFields },
        referenceCard: { title: { scope: "localized", field: "title" } },
      })
    }

    test("refuses a shared field the staging row already stores", () => {
      expect(() =>
        parseContentTypeSpecJson(
          specWith({ pageId: { kind: "text", public: true } }, {})
        )
      ).toThrow("Invalid content-type spec: sharedFields.pageId conflicts")
    })

    test("refuses a localized field every language already stores", () => {
      expect(() =>
        parseContentTypeSpecJson(
          specWith({}, { cardExcerpt: { kind: "text", public: true } })
        )
      ).toThrow("Invalid content-type spec: localizedFields.cardExcerpt conflicts")
      expect(() =>
        parseContentTypeSpecJson(
          specWith({}, { blocks: { kind: "text", public: true } })
        )
      ).toThrow("localizedFields.blocks conflicts")
    })
  })
})
