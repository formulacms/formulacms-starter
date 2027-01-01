import { v } from "convex/values"
import { describe, expect, test, vi } from "vitest"
import { FIXTURE_PROSE_TYPE, fixtureProseDef } from "@/test-utils/fixture-blocks"
import { blockDefs } from "../blocks"
import { inputTexts } from "../blocks/formInputs"
import { group, image, link, list, relation, richText, text, type Primitive } from "../blocks/primitives"
import { buildPMDocForContract } from "../richtext/build"
import { pageHeadingFields } from "../contentTypes/perLanguageFields"
import { contentTypeDefs, CONTENT_TYPES } from "../contentTypes"
import type {
  ContentTypeDescriptor,
  DescriptorFieldMap,
} from "../contentTypes/types"
import { blockDefinitionProblems } from "./blocks"
import { contentTypeDefinitionProblems, type ContentTypeManifestEntry } from "./check"
import { formatDefinitionProblems } from "./common"

const baseLocalized = { title: text().public() }

/** A small valid content type; each test breaks one thing. */
function descriptor(
  type: string,
  parts: {
    shared?: DescriptorFieldMap
    localized?: DescriptorFieldMap
    pathPrefix?: string
    pathPrefixByLocale?: Record<string, string>
  } = {}
): ContentTypeDescriptor {
  const shared = parts.shared ?? {}
  const localized = parts.localized ?? baseLocalized
  const validators = (fields: DescriptorFieldMap) =>
    Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [name, field.validator])
    )
  return {
    ...contentTypeDefs.page,
    // A type without the page Heading, so the base needs no `heading` field,
    // and without Duplicate, which refuses shared fields.
    capabilities: {
      ...contentTypeDefs.page.capabilities,
      pageHeading: false,
      duplicate: false,
    },
    type,
    sharedFields: shared,
    localizedFields: localized,
    sharedValidator: v.object(validators(shared)),
    localizedValidator: v.object(validators(localized)),
    routing:
      parts.pathPrefix === undefined
        ? undefined
        : {
            pathPrefix: parts.pathPrefix,
            ...(parts.pathPrefixByLocale ? { pathPrefixByLocale: parts.pathPrefixByLocale } : {}),
          },
  } as ContentTypeDescriptor
}

function onlyProblem(
  problems: ReturnType<typeof contentTypeDefinitionProblems>,
  rule: string
) {
  expect(problems.map((problem) => problem.rule)).toEqual([rule])
  return problems[0]
}

function manifestEntry(definition: ContentTypeDescriptor): ContentTypeManifestEntry {
  return {
    type: definition.type,
    blockBody: definition.capabilities.blockBody,
    pathPrefix: definition.routing?.pathPrefix,
    sharedFieldKeys: Object.keys(definition.sharedValidator.fields),
    localizedFieldKeys: Object.keys(definition.localizedValidator.fields),
  }
}

describe("today's registries", () => {
  test("the shipped content types have no problems", () => {
    expect(
      contentTypeDefinitionProblems({
        definitions: contentTypeDefs,
        activeTypes: CONTENT_TYPES,
      })
    ).toEqual([])
  })

  test("the shipped blocks have no problems", () => {
    expect(blockDefinitionProblems({ definitions: blockDefs })).toEqual([])
  })
})

describe("content type rules", () => {
  test("pageHeading capability and localized title-contract Heading must agree", () => {
    const base = descriptor("event", {localized: {...baseLocalized, ...pageHeadingFields}})
    expect(contentTypeDefinitionProblems({definitions:{event:base}}).some(p => p.field === "heading")).toBe(true)
    const valid = {...base, capabilities:{...base.capabilities, pageHeading:true}}
    expect(contentTypeDefinitionProblems({definitions:{event:valid}})).toEqual([])
    const missing = {...descriptor("event"), capabilities:{...base.capabilities, pageHeading:true}}
    expect(contentTypeDefinitionProblems({definitions:{event:missing}}).some(p => p.field === "heading")).toBe(true)
    const plain = descriptor("event", {localized:{...baseLocalized, heading:text().optional()}})
    expect(contentTypeDefinitionProblems({definitions:{event:{...plain, capabilities:valid.capabilities}}}).some(p => p.field === "heading")).toBe(true)
  })

  test("duplicate-shared-fields: a duplicable type has no shared fields", () => {
    const duplicable = (parts: Parameters<typeof descriptor>[1]) => {
      const base = descriptor("event", { ...parts, pathPrefix: "events" })
      return { ...base, capabilities: { ...base.capabilities, duplicate: true } }
    }
    expect(contentTypeDefinitionProblems({ definitions: { event: duplicable({}) } })).toEqual([])
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: { event: duplicable({ shared: { venue: text().public() } }) },
      }),
      "duplicate-shared-fields"
    )
    expect(problem.message).toContain('Content type "event"')
    // A stored-only shared field is refused too: the copy would drop it.
    const storedOnly = { ...duplicable({}), sharedValidator: v.object({ venue: v.string() }) }
    expect(
      contentTypeDefinitionProblems({ definitions: { event: storedOnly } }).map((p) => p.rule)
    ).toContain("duplicate-shared-fields")
  })

  test("duplicate-needs-routing: a duplicable type has routing", () => {
    const base = descriptor("event")
    const unrouted = { ...base, capabilities: { ...base.capabilities, duplicate: true } }
    const problem = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { event: unrouted } }),
      "duplicate-needs-routing"
    )
    expect(problem.message).toContain('Content type "event"')
    const routed = { ...unrouted, routing: { pathPrefix: "events" } }
    expect(contentTypeDefinitionProblems({ definitions: { event: routed } })).toEqual([])
  })

  test("key-mismatch names the key and the descriptor type", () => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { event: descriptor("product") } }),
      "key-mismatch"
    )
    expect(problem.type).toBe("event")
    expect(problem.message).toContain('Content type "event"')
    expect(problem.message).toContain('"product"')
  })

  test("duplicate-type: two descriptors with one type", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: { a: descriptor("a"), b: descriptor("a") },
    })
    expect(problems.map((p) => p.rule)).toContain("duplicate-type")
    expect(problems.find((p) => p.rule === "duplicate-type")?.type).toBe("a")
  })

  test("duplicate-type: manifest rows with a repeated type, module or export", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: { a: descriptor("a") },
      entries: [
        { ...manifestEntry(descriptor("a")), module: "mod", exportName: "aType" },
        { ...manifestEntry(descriptor("a")), module: "mod", exportName: "aType" },
      ],
    })
    expect(problems).toHaveLength(3)
    expect(new Set(problems.map((p) => p.rule))).toEqual(
      new Set(["duplicate-type"])
    )
    expect(problems.map((p) => p.message).join("\n")).toMatch(/module "mod"/)
    expect(problems.map((p) => p.message).join("\n")).toMatch(/export name "aType"/)
  })

  test("reserved-field: shared field in the live row", () => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: {
          event: descriptor("event", { shared: { status: text().public() } }),
        },
      }),
      "reserved-field"
    )
    expect(problem).toMatchObject({ type: "event", field: "status" })
    expect(problem.message).toBe(
      'Content type "event", field "status": reserved-field — the live page row already stores "status"; rename the field.'
    )
  })

  test("reserved-field: shared field only in the staging row", () => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: {
          event: descriptor("event", { shared: { pageId: text().public() } }),
        },
      }),
      "reserved-field"
    )
    expect(problem.message).toContain("the staging row already stores")
    expect(problem.message).not.toContain("live page row")
  })

  test("reserved-field: localized field every language already stores", () => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: {
          event: descriptor("event", {
            localized: { ...baseLocalized, blocks: text().public() },
          }),
        },
      }),
      "reserved-field"
    )
    expect(problem).toMatchObject({ type: "event", field: "blocks" })
    expect(problem.message).toContain("localized content")
  })

  test("missing-title: absent, not text, or optional", () => {
    const run = (localized: DescriptorFieldMap) =>
      contentTypeDefinitionProblems({
        definitions: { event: descriptor("event", { localized }) },
      })
    for (const localized of [
      { summary: text().public() },
      { title: group({ a: text() }) },
      { title: text().optional() },
    ] as DescriptorFieldMap[]) {
      const problem = onlyProblem(run(localized), "missing-title")
      expect(problem).toMatchObject({ type: "event", field: "title" })
    }
  })

  test("missing-title: the stored validator needs a required string title", () => {
    const run = (localizedValidator: ContentTypeDescriptor["localizedValidator"]) =>
      contentTypeDefinitionProblems({
        definitions: {
          event: { ...descriptor("event"), localizedValidator },
        },
      })
    for (const [label, validator] of [
      ["absent", v.object({})],
      ["numeric", v.object({ title: v.number() })],
      ["optional", v.object({ title: v.optional(v.string()) })],
    ] as const) {
      const problem = onlyProblem(
        run(validator as ContentTypeDescriptor["localizedValidator"]),
        "missing-title"
      )
      expect(problem, label).toMatchObject({ type: "event", field: "title" })
    }
    expect(run(v.object({ title: v.string() }))).toEqual([])
  })

  test("relation-target: a top-level and a nested relation to an unknown type", () => {
    const shared = {
      boss: relation({ pageTypes: ["ghost" as never] }),
      team: group({ lead: relation({ pageTypes: ["event" as never, "phantom" as never] }) }),
      peers: list(relation({ pageTypes: ["spirit" as never] })),
    } as DescriptorFieldMap
    const problems = contentTypeDefinitionProblems({
      definitions: { event: descriptor("event", { shared }) },
    })
    expect(problems.map((p) => p.rule)).toEqual([
      "relation-target",
      "relation-target",
      "relation-target",
    ])
    expect(problems.map((p) => p.field)).toEqual([
      "boss",
      "team.lead",
      "peers[]",
    ])
    expect(problems[0].message).toContain('"ghost"')
  })

  test("validator-parity: a shared field and its stored validator must match", () => {
    const ok = descriptor("ok", { shared: { topic: text().optional() } })
    expect(
      contentTypeDefinitionProblems({ definitions: { ok } })
    ).toEqual([])

    const unstored = {
      ...ok,
      sharedValidator: v.object({}),
    } as ContentTypeDescriptor
    const missing = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { ok: unstored } }),
      "validator-parity"
    )
    expect(missing.message).toMatch(
      /^Content type "ok", field "topic": validator-parity — /
    )

    const undeclared = {
      ...ok,
      sharedFields: {},
    } as ContentTypeDescriptor
    const extra = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { ok: undeclared } }),
      "validator-parity"
    )
    expect(extra.field).toBe("topic")
  })

  test("validator-parity: a stored-only category is no longer exempt on any type", () => {
    const stray = {
      ...descriptor("note"),
      sharedValidator: v.object({ category: text().optional().validator }),
    } as ContentTypeDescriptor
    onlyProblem(
      contentTypeDefinitionProblems({ definitions: { note: stray } }),
      "validator-parity"
    )
  })

  test("duplicate-path-prefix: non-empty repeats; empty may repeat", () => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: {
          a: descriptor("a", { pathPrefix: "news" }),
          b: descriptor("b", { pathPrefix: "news" }),
          c: descriptor("c", { pathPrefix: "" }),
          d: descriptor("d", { pathPrefix: "" }),
        },
      }),
      "duplicate-path-prefix"
    )
    expect(problem.type).toBe("b")
    expect(problem.message).toContain('"news"')
    expect(problem.message).toContain('"a"')
  })

  test.each([
    "admin", "setup", "sign-in", "api", "recover", "auth", "block-sim", "fr", "pt-br",
  ])("reserved-path-prefix: a type cannot take /%s, which formulacms uses itself", (pathPrefix) => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { jobs: descriptor("jobs", { pathPrefix }) } }),
      "reserved-path-prefix"
    )
    expect(problem.type).toBe("jobs")
    expect(problem.message).toContain(`"${pathPrefix}"`)
    // The message names every taken word, so one edit is enough.
    for (const word of ["admin", "setup", "sign-in", "recover", "api", "auth", "fr"])
      expect(problem.message).toContain(word)
  })

  test("reserved-path-prefix: a longer word and the site root are free", () => {
    expect(
      contentTypeDefinitionProblems({
        definitions: {
          a: descriptor("a", { pathPrefix: "setups" }),
          b: descriptor("b", { pathPrefix: "news" }),
          c: descriptor("c", { pathPrefix: "" }),
        },
      })
    ).toEqual([])
  })

  test.each([
    ["the word of both", { pathPrefix: "news", pathPrefixByLocale: { fr: "blogue" } }],
    ["the first word of a type without a French one", { pathPrefix: "blogue" }],
  ])("duplicate-path-prefix: a French word that is %s names the type and the language", (_name, other) => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({
        definitions: {
          blog: descriptor("blog", { pathPrefix: "blog", pathPrefixByLocale: { fr: "blogue" } }),
          other: descriptor("other", other),
        },
      }),
      "duplicate-path-prefix"
    )
    expect(problem.type).toBe("other")
    expect(problem.message).toContain('"blogue"')
    expect(problem.message).toContain('"blog"')
    expect(problem.message).toMatch(/ in fr[;,]/)
  })

  test("a word may be the same in two languages of one type, and the word of another type in another language", () => {
    expect(
      contentTypeDefinitionProblems({
        definitions: {
          blog: descriptor("blog", { pathPrefix: "blog", pathPrefixByLocale: { fr: "blog", es: "blog" } }),
          news: descriptor("news", { pathPrefix: "news", pathPrefixByLocale: { fr: "nouvelles" } }),
          updates: descriptor("updates", { pathPrefix: "updates", pathPrefixByLocale: { fr: "news" } }),
        },
      })
    ).toEqual([])
  })

  test.each([
    ["blog", { fr: "admin" }, "itself"],
    ["blog", { fr: "Mon Blogue" }, "small letters"],
    ["blog", { fr: "" }, "small letters"],
    ["blog", { french: "blogue" }, '"french" is not a language'],
    ["", { fr: "blogue" }, "pathPrefix"],
  ])("reserved-path-prefix: /%s with %j is refused", (pathPrefix, pathPrefixByLocale, words) => {
    const problem = onlyProblem(
      contentTypeDefinitionProblems({ definitions: { blog: descriptor("blog", { pathPrefix, pathPrefixByLocale }) } }),
      "reserved-path-prefix"
    )
    expect(problem.message).toContain(words)
  })

  test("active-type: unknown and repeated selections", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: { a: descriptor("a") },
      activeTypes: ["a", "a", "zzz"],
    })
    expect(problems.map((p) => [p.rule, p.type])).toEqual([
      ["active-type", "a"],
      ["active-type", "zzz"],
    ])
  })
})

describe("content-type manifest parity", () => {
  const event = descriptor("event", {
    pathPrefix: "events",
    shared: { venue: text().public(), startsAt: text().public() },
    localized: { title: text().public(), summary: text().public() },
  })

  test("matching manifest rows and registry loads without rows remain valid", () => {
    expect(contentTypeDefinitionProblems({ definitions: { event } })).toEqual([])
    expect(contentTypeDefinitionProblems({
      definitions: { event }, entries: [manifestEntry(event)],
    })).toEqual([])
  })

  test.each([
    ["blockBody", { blockBody: !event.capabilities.blockBody }, "descriptor blockBody capability"],
    ["pathPrefix", { pathPrefix: "other-events" }, "descriptor pathPrefix"],
    ["sharedFieldKeys", { sharedFieldKeys: ["venue", "startsAt", "venueNote"] }, "shared validator fields"],
    ["localizedFieldKeys", { localizedFieldKeys: ["title", "summary", "venueNote"] }, "localized validator fields"],
    ["shared key order", { sharedFieldKeys: ["startsAt", "venue"] }, "shared validator fields"],
    ["localized key order", { localizedFieldKeys: ["summary", "title"] }, "localized validator fields"],
  ])("refuses manifest drift in %s, including inactive types", (_name, change, diagnostic) => {
    const problem = onlyProblem(contentTypeDefinitionProblems({
      definitions: { event }, activeTypes: [], entries: [{ ...manifestEntry(event), ...change }],
    }), "validator-parity")
    expect(problem.message).toContain(`${diagnostic} do${diagnostic.endsWith("fields") ? "" : "es"} not match manifest.`)
  })

  test("checks descriptor type against its manifest row as well as its registry key", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: { event: { ...event, type: "other" } },
      entries: [manifestEntry(event)],
    })
    expect(problems.some(({ message }) => message.includes("descriptor type does not match manifest."))).toBe(true)
  })

  test("refuses a manifest type with no registered descriptor", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: { event }, entries: [{ ...manifestEntry(event), type: "missing" }],
    })
    expect(problems.some(({ type, message }) => type === "missing" && message.includes("no registered descriptor"))).toBe(true)
  })

  test.each([[undefined, ""], ["", undefined]] as const)(
    "distinguishes descriptor prefix %s from manifest prefix %s",
    (stored, manifest) => {
      const definition = descriptor("event", { pathPrefix: stored })
      const problem = onlyProblem(contentTypeDefinitionProblems({
        definitions: { event: definition },
        entries: [{ ...manifestEntry(definition), pathPrefix: manifest }],
      }), "validator-parity")
      expect(problem.message).toContain("descriptor pathPrefix does not match manifest.")
    }
  )

  test("compares stored keys even when declared localized fields differ", () => {
    const definition = { ...event, localizedValidator: v.object({ title: v.string(), storedOnly: v.string() }) }
    const entry = manifestEntry(definition)
    expect(contentTypeDefinitionProblems({ definitions: { event: definition }, entries: [entry] })).toEqual([])
    expect(contentTypeDefinitionProblems({
      definitions: { event: definition },
      entries: [{ ...entry, localizedFieldKeys: Object.keys(definition.localizedFields) }],
    }).map(({ message }) => message)).toContainEqual(expect.stringContaining("localized validator fields do not match manifest."))
  })
})

describe("block rules", () => {
  const goodType = FIXTURE_PROSE_TYPE
  const good = fixtureProseDef

  test.each([undefined, "form"])("accepts optional module requirement %s", (requiresModule) => {
    expect(blockDefinitionProblems({ definitions: { [goodType]: { ...good, requiresModule } } })).toEqual([])
  })

  test.each(["unknown-module", "system", ""])("refuses non-optional module %s", (requiresModule) => {
    expect(blockDefinitionProblems({ definitions: { [goodType]: { ...good, requiresModule } } }))
      .toEqual([expect.objectContaining({ field: "requiresModule", rule: "module-requirement" })])
  })

  test("unknown module requirement fails when the registry loads", async () => {
    vi.resetModules()
    vi.doMock("./blocks", async (importOriginal) => {
      const actual = await importOriginal<typeof import("./blocks")>()
      const added = { [goodType]: { ...good, requiresModule: "unknown-module" } }
      return {
        ...actual,
        blockDefinitionProblems: (input: Parameters<typeof actual.blockDefinitionProblems>[0]) =>
          actual.blockDefinitionProblems({ ...input, definitions: { ...input.definitions, ...added } }),
      }
    })
    try {
      await expect(import("../blocks/index")).rejects.toThrow(/requiresModule.*module-requirement/)
    } finally {
      vi.doUnmock("./blocks")
      vi.resetModules()
    }
  })

  test("key-mismatch: the key differs from the descriptor type", () => {
    const problems = blockDefinitionProblems({
      definitions: { [`${goodType}-renamed`]: good },
    })
    expect(problems.map((p) => p.rule)).toEqual(["key-mismatch", "key-mismatch"])
    expect(problems[0].message).toContain(`Block "${goodType}-renamed"`)
  })

  test("key-mismatch: the validator literal is not the type", () => {
    const problem = onlyProblem(
      blockDefinitionProblems({
        definitions: {
          sample: {
            type: "sample",
            validator: v.object({ type: v.literal("other") }),
          },
        },
      }),
      "key-mismatch"
    )
    expect(problem).toMatchObject({ type: "sample", field: "type" })
  })

  test("duplicate-type: two blocks and a manifest repeat", () => {
    const problems = blockDefinitionProblems({
      definitions: { [goodType]: good, other: good },
      entries: [{ type: goodType }, { type: goodType }],
    })
    expect(problems.filter((p) => p.rule === "duplicate-type")).toHaveLength(2)
  })

  test("reserved-field: presentationIdV1 in the descriptor", () => {
    const problem = onlyProblem(
      blockDefinitionProblems({
        definitions: {
          x: {
            type: "x",
            validator: v.object({
              type: v.literal("x"),
              presentationIdV1: v.optional(v.string()),
            }),
          },
        },
      }),
      "reserved-field"
    )
    expect(problem).toMatchObject({ type: "x", field: "presentationIdV1" })
  })
})

describe("block definition facts", () => {
  const primary = group({
    eyebrow: text(),
    body: richText({ profile: "full" }),
    note: richText({ profile: "inline" }),
    eyebrowLink: link(),
    eyebrowLinkLabel: text({ shownWith: ["eyebrow", "eyebrowLink"] }),
  })
  const items = list(group({ label: text(), link: link() }))
  const facts = {
    type: "facts",
    primary,
    items,
    validator: v.object({ type: v.literal("facts") }),
  }
  const check = (extra: Record<string, unknown>) =>
    blockDefinitionProblems({ definitions: { facts: { ...facts, ...extra } } })
  const rules = (extra: Record<string, unknown>) =>
    check(extra).map((p) => [p.rule, p.field])

  test("well-formed facts pass", () => {
    expect(
      check({
        labels: {
          en: { label: "Facts", description: "A test block." },
          fr: { label: "Faits", description: "Un bloc de test." },
        },
        fieldLabels: {
          "primary.eyebrow": { en: "Eyebrow", fr: "Surtitre" },
          items: { en: "Items", fr: "Éléments" },
          "items[].label": { en: "Label", fr: "Libellé" },
        },
        markdownImport: { bodyField: "primary.body" },
        coverage: [
          { path: "items[].link", status: "structural", reason: "A destination." },
        ],
      })
    ).toEqual([])
  })

  test("block-labels: each language needs a label and a description", () => {
    expect(
      rules({
        labels: {
          en: { label: "Facts", description: " " },
          fr: { label: "", description: "Un bloc de test." },
        },
      })
    ).toEqual([
      ["block-labels", "labels"],
      ["block-labels", "labels"],
    ])
  })

  test("field-labels: the path is a field, and both strings are filled", () => {
    expect(
      rules({
        fieldLabels: {
          "primary.missing": { en: "Missing", fr: "Absent" },
          "items[]": { en: "Row", fr: "Ligne" },
          primary: { en: "Primary", fr: "Principal" },
          "items[].label": { en: "Label", fr: "" },
        },
      })
    ).toEqual([
      ["field-labels", "primary.missing"],
      ["field-labels", "items[]"],
      ["field-labels", "primary"],
      ["field-labels", "items[].label"],
    ])
  })

  // The importer writes one direct `primary` key, with full-profile content
  // (headings, code, images, tables). A nested, repeated or basic body field
  // would receive a literal dotted key or content its profile refuses.
  test.each([
    ["primary.content.body", "move the body field to the top of primary"],
    ["primary.sections[].body", "move the body field to the top of primary"],
    ["primary.summary", "full profile"],
  ])("markdown-import: %s is refused with its repair", (bodyField, repair) => {
    const nested = group({
      ...(primary.config.fields as Record<string, Primitive>),
      summary: richText({ profile: "basic" }),
      content: group({ body: richText({ profile: "full" }) }),
      sections: list(group({ body: richText({ profile: "full" }) })),
    })
    const problems = check({ primary: nested, markdownImport: { bodyField } })
    expect(problems.map((p) => [p.rule, p.field])).toEqual([["markdown-import", "markdownImport"]])
    expect(problems[0]!.message).toContain(repair)
    expect(check({ primary: nested, markdownImport: { bodyField: "primary.body" } })).toEqual([])
  })

  test.each(["primary.note", "primary.eyebrow", "primary.missing", "items[].label"])(
    "markdown-import: %s is not a full-profile primary rich-text field",
    (bodyField) => {
      expect(rules({ markdownImport: { bodyField } })).toEqual([
        ["markdown-import", "markdownImport"],
      ])
    }
  )

  test("coverage-path: the path resolves in coverage syntax", () => {
    expect(
      rules({
        coverage: [
          { path: "items[0].link", status: "structural", reason: "Indexed." },
          { path: "primary.cta", status: "unsupported", reason: "Unknown." },
          { path: "primary.eyebrowLink", status: "structural", reason: "" },
        ],
      })
    ).toEqual([
      ["coverage-path", "items[0].link"],
      ["coverage-path", "primary.cta"],
      ["coverage-path", "primary.eyebrowLink"],
    ])
  })

  test("localized-sample: paths resolve to text and values pass the field contract", () => {
    const doc = (text: string, contract: "full" | "inline" | "title") =>
      JSON.stringify(buildPMDocForContract(text, { contract }))
    const withImage = {
      primary: group({ ...primary.config.fields, picture: image() }),
      items: list(group({ label: text(), link: link() }), { max: 2 }),
    }
    expect(
      rules({
        ...withImage,
        localizedSample: {
          fr: {
            eyebrow: "Surtitre",
            "primary.body": doc("Un texte.", "full"),
            "items[1].label": "Libellé",
            "primary.picture.alt": "Une image",
          },
        },
      })
    ).toEqual([])
    expect(
      rules({
        ...withImage,
        localizedSample: {
          fr: {
            "primary.missing": "Absent",
            "items[].label": "Sans numéro",
            "items[2].label": "Trop loin",
            "primary.eyebrowLink": "Pas du texte",
            "primary.picture.url": "/x.png",
            "primary.eyebrow": " ",
            "primary.body": "pas un document",
            "primary.note": doc("Un titre", "title"),
          },
        },
      })
    ).toEqual([
      ["localized-sample", "localizedSample.fr.primary.missing"],
      ["localized-sample", "localizedSample.fr.items[].label"],
      ["localized-sample", "localizedSample.fr.items[2].label"],
      ["localized-sample", "localizedSample.fr.primary.eyebrowLink"],
      ["localized-sample", "localizedSample.fr.primary.picture.url"],
      ["localized-sample", "localizedSample.fr.primary.eyebrow"],
      ["localized-sample", "localizedSample.fr.primary.body"],
      ["localized-sample", "localizedSample.fr.primary.note"],
    ])
  })

  test("localized-sample: the shipped blocks' sample copy passes", () => {
    expect(
      blockDefinitionProblems({ definitions: blockDefs }).filter(
        (problem) => problem.rule === "localized-sample"
      )
    ).toEqual([])
  })

  test("form-inputs: a form has an identifier of its own, and each input has its texts", () => {
    const inputs = { email: { kind: "email", required: true } } as const
    const form = { primary: group({ ...inputTexts(inputs), sendText: text() }), items: undefined, requiresModule: "form", formId: "form-a1b2c3d4e5f6", inputs }
    const said = (extra: Record<string, unknown>) => check({ ...form, ...extra }).map(({ rule, message }) => [rule, message])
    const one = (words: string) => [["form-inputs", expect.stringContaining(words)]]
    expect(said({})).toEqual([])
    // A developer adds inputs by hand and has no identifier yet: the message has the line to add.
    expect(check({ ...form, formId: undefined })[0]!.message).toMatch(/formId: "form-[a-z0-9]{12}"/)
    expect(said({ inputs: undefined })).toEqual(one("only a block with inputs has a formId"))
    expect(said({ requiresModule: undefined })).toEqual(one('requiresModule: "form"'))
    // The messages of the Contact Form stand under this identifier.
    expect(said({ formId: "contact" })).toEqual([["form-inputs", expect.stringMatching(/"contact" belongs to the Contact Form.*formId: "form-[a-z0-9]{12}"/)]])
    expect(said({ primary: group({ emailLabel: text() }) })).toEqual(one("primary.emailHelp, primary.emailPlaceholder"))
    expect(said({ inputs: { ...inputs, photo: { kind: "file" } } })).toEqual(one('"photo" has an unknown kind'))
    expect(said({ inputs: { email: { kind: "email", maxLength: 9000 } } })).toEqual(one("from 1 to 254"))
    // An option that a developer adds to the code needs its words on the page too.
    const size = { ...inputs, size: { kind: "choice", options: ["small", "large"] } } as const
    expect(said({ inputs: { ...size, size: { kind: "choice", options: ["small"] } } })).toEqual(one('"size" needs 2 to 100 options'))
    expect(said({ inputs: size, primary: group({ ...inputTexts(size), sendText: text() }) })).toEqual([])
    expect(said({ inputs: { ...size, size: { kind: "choice", options: ["small", "large", "other"] } }, primary: group({ ...inputTexts(size), sendText: text() }) })).toEqual(one("the page has no text for primary.sizeOptionOther"))
    // The sentence of a consent is its own kind of text, so that AI leaves it alone and its links stay.
    const terms = { ...inputs, terms: { kind: "consent" } } as const
    expect(said({ inputs: terms, primary: group({ ...inputTexts(terms), sendText: text() }) })).toEqual([])
    expect(said({ inputs: terms, primary: group({ ...inputTexts(terms), termsLabel: text(), sendText: text() }) })).toEqual(one("the page has no text for primary.termsLabel"))
    // A developer adds a long questionnaire by hand.
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, at) => [`question${at + 1}`, { kind: "text" }]))
    expect(said({ inputs: many })).toEqual(one("a form has 1 to 50 inputs, and this one has 51."))
    // A block whose folder was copied by hand: the answers of both would stand together.
    const other = { ...facts, ...form, type: "other", validator: v.object({ type: v.literal("other") }) }
    const both = blockDefinitionProblems({ definitions: { facts: { ...facts, ...form }, other } })
    expect(both.map(({ message }) => message)).toEqual([expect.stringMatching(/"facts" and "other" have the same formId.*formId: "form-[a-z0-9]{12}"/)])
  })

  test("shown-with: every name is another field of the same group", () => {
    const broken = group({
      eyebrow: text({ shownWith: ["eyebrow"] }),
      label: text({ shownWith: ["eyebrowLink"] }),
    })
    const rows = list(group({ label: text({ shownWith: ["eyebrow"] }) }))
    expect(rules({ primary: broken, items: rows })).toEqual([
      ["shown-with", "primary.eyebrow"],
      ["shown-with", "primary.label"],
      ["shown-with", "items[].label"],
    ])
  })
})

describe("reporting", () => {
  test("every problem in one set is reported and formatted", () => {
    const problems = contentTypeDefinitionProblems({
      definitions: {
        event: descriptor("event", {
          shared: { status: text().public() },
          localized: { summary: text().public() },
        }),
        post: descriptor("blog"),
      },
      activeTypes: ["nope"],
    })
    expect(problems.map((p) => p.rule).sort()).toEqual([
      "active-type",
      "key-mismatch",
      "missing-title",
      "reserved-field",
    ])
    const report = formatDefinitionProblems(problems)
    expect(report.split("\n")).toHaveLength(problems.length + 1)
    expect(report).toContain("found 4 problems")
  })
})
