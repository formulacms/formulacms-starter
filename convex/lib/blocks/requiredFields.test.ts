import { currentBlocks } from "./current"
import * as blockRegistry from "./index"
import { assertRequiredBlockContent } from "./requiredContent"
import { buildPrePublishChecklistWithReferences } from "../publishing/checklist"
import { linkToHref } from "../../../lib/blocks/links"
import * as rendererLinks from "../../../lib/blocks/links"
import * as linkSchemes from "../linkSchemes"
import type { Id } from "../../_generated/dataModel"
import { publishPreparedTargetLocale } from "../../cms/publication"
import { digestLocalePublicationCandidate, serializeLocalePublicationCandidate } from "../publishing/localeCandidate"
/// <reference types="vite/client" />
import { afterEach, describe, expect, test, vi } from "vitest"
import { convexTest } from "../../../convexTestWithExplicitAdmin"
import { api } from "../../_generated/api"
import schema from "../../schema"
import { blockDefs, activeBlockTypes, REGISTERED_BLOCK_TYPES } from "./index"
import type { BlockStructure } from "./identity"
import * as primitives from "./primitives"
import { button } from "./fields"
import {
  boolean,
  group,
  image,
  link,
  list,
  number,
  relation,
  richText,
  select,
  text,
  EMPTY_PM_DOC,
  PLACEHOLDER_IMAGE_URL,
} from "./primitives"
import { createSampleBlock } from "./sample"
import { blockProfile, formulacmsBlockTypes } from "@/test-utils/block-profile"
import {
  blockFieldGaps,
  blockOutputShape,
  fieldPath,
  isOptionalField,
  isRequiredField,
} from "./requiredFields"

import { EMPTY_SENTENCE } from "./primitives"
import { fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"

const modules = import.meta.glob("../../**/*.ts")
const owner = { subject: "p1-owner", tokenIdentifier: "p1-owner" }
const block = (
  primary: Record<string, unknown> = {},
  items?: unknown[]
): BlockStructure => ({
  id: "block-1",
  type: "custom",
  enabled: true,
  primary,
  ...(items === undefined ? {} : { items }),
})

const codes = (gaps: ReturnType<typeof blockFieldGaps>) =>
  gaps.map(({ code, path, kind }) => ({ code, path, kind }))

/** The check that wants all content filled; Publish asks only for marked fields. */
const contentGaps = (...[def, value]: Parameters<typeof blockFieldGaps>) => blockFieldGaps(def, value, { optional: true })

describe("blockFieldGaps", () => {
  test("storage optionality does not make editorial content optional", () => {
    const def = {
      primary: group({
        title: text(),
        body: richText({ contract: "basic" }),
        photo: image(),
        destination: link(),
        reference: relation({ pageTypes: ["page"] }),
        optionalText: text().optional(),
        optionalIcon: image().optional(),
      }),
      aiHint: {
        purpose: "Every field is required",
        fields: "optionalText is required",
      },
    }
    expect(isOptionalField(def.primary.config.fields.optionalText)).toBe(true)
    expect(
      codes(
        contentGaps(
          def,
          block({
            title: "  ",
            body: EMPTY_PM_DOC,
            photo: image().default,
            destination: { type: "none" },
            reference: {},
            optionalIcon: image().default,
          })
        )
      )
    ).toEqual([
      { code: "required_empty", path: "primary.title", kind: "text" },
      { code: "required_empty", path: "primary.body", kind: "richText" },
      { code: "placeholder_image", path: "primary.photo", kind: "image" },
      { code: "required_empty", path: "primary.destination", kind: "link" },
      { code: "required_empty", path: "primary.reference", kind: "relation" },
      { code: "required_empty", path: "primary.optionalText", kind: "text" },
      { code: "placeholder_image", path: "primary.optionalIcon", kind: "image" },
    ])
    expect(
      contentGaps({ primary: group({ photo: image() }) }, block())
    ).toEqual([
      {
        code: "required_empty",
        blockId: "block-1",
        blockType: "custom",
        path: "primary.photo",
        kind: "image",
      },
    ])
    expect(
      contentGaps(
        { primary: group({ photo: image() }) },
        block({
          photo: { storageId: "real-storage", url: PLACEHOLDER_IMAGE_URL },
        })
      )
    ).toEqual([])
  })

  test("declared pairs emit once and suppress the members' required gaps", () => {
    const def = {
      primary: group({
        caption: text(),
        target: link({ pairsWith: "caption" }),
      }),
    }
    for (const primary of [
      {},
      { caption: "Read more" },
      { target: { type: "external", url: "/x" } },
    ]) {
      expect(codes(blockFieldGaps(def, block(primary)))).toEqual([
        { code: "link_pair", path: "primary.target", kind: "link" },
      ])
    }
    expect(
      blockFieldGaps(
        def,
        block({ caption: "Read", target: { type: "anchor", anchor: "more" } })
      )
    ).toEqual([])
  })

  test("a required caption beside an empty destination that may be left out is still required", () => {
    const def = { primary: group({ caption: text(), target: link({ pairsWith: "caption" }).optional() }) }
    const missing = [{ code: "required_empty", path: "primary.caption", kind: "text" }]
    expect(codes(blockFieldGaps(def, block({ caption: "" })))).toEqual(missing)
    expect(codes(blockFieldGaps(def, block({ caption: "", target: { type: "none" } })))).toEqual(missing)
    expect(codes(blockFieldGaps(def, block({ caption: "Read", target: { type: "none" } })))).toEqual([])
    const pair = [{ code: "link_pair", path: "primary.target", kind: "link" }]
    expect(codes(blockFieldGaps(def, block({ caption: "", target: { type: "anchor", anchor: "more" } })))).toEqual(pair)
    // Somebody chose a destination, and it does not work.
    for (const url of ["javascript:alert(1)", "not an address"])
      expect(codes(blockFieldGaps(def, block({ caption: "Read", target: { type: "external", url } })))).toEqual(pair)
  })

  test("storage-optional pairs require both members", () => {
    const def = {
      primary: group({
        caption: text().optional(),
        target: link({ pairsWith: "caption" }),
      }),
    }
    expect(codes(contentGaps(def, block()))).toEqual([{ code: "link_pair", path: "primary.target", kind: "link" }])
    expect(
      codes(contentGaps(def, block({ caption: " ", target: { type: "none" } })))
    ).toEqual([{ code: "link_pair", path: "primary.target", kind: "link" }])
    expect(codes(contentGaps(def, block({ caption: "More" })))).toEqual([
      { code: "link_pair", path: "primary.target", kind: "link" },
    ])
    expect(
      codes(
        contentGaps(
          def,
          block({ target: { type: "external", url: "/more" } })
        )
      )
    ).toEqual([{ code: "link_pair", path: "primary.target", kind: "link" }])
  })

  test("checks declared list minima, skips disabled rows and preserves real dotted indices", () => {
    const def = {
      primary: group({}),
      items: list(
        group({
          label: text(),
          nested: list(group({ label: text() }), { min: 1 }),
        }),
        { min: 1 }
      ),
    }
    expect(codes(contentGaps(def, block({}, [])))).toEqual([
      { code: "required_empty", path: "items", kind: "list" },
    ])
    expect(
      codes(
        contentGaps(
          def,
          block({}, [
            { enabled: false },
            { label: "Live", nested: [{ enabled: false }, { label: "" }] },
            { label: "Live", nested: [] },
          ])
        )
      )
    ).toEqual([
      { code: "required_empty", path: "items.2.nested", kind: "list" },
      { code: "required_empty", path: "items.1.nested.1.label", kind: "text" },
    ])
    expect(
      contentGaps({ ...def, items: def.items.optional() }, block({}, []))
    ).toHaveLength(1)
    expect(
      contentGaps({ ...def, items: list(button) }, block({}, []))
    ).toHaveLength(1)
    expect(
      contentGaps({ ...def, items: list(button, { min: 0 }) }, block({}, []))
    ).toHaveLength(1)
    expect(
      contentGaps(
        { primary: group({ nested: group({ title: text() }).optional() }) },
        block()
      )
    ).toHaveLength(1)
  })

  test("an empty line in a required list of plain texts stops Publish", () => {
    const def = { primary: group({ days: list(text()) }) }
    expect(codes(blockFieldGaps(def, block({ days: ["Monday", "", "Friday"] })))).toEqual([
      { code: "required_empty", path: "primary.days.1", kind: "text" },
    ])
    expect(blockFieldGaps(def, block({ days: ["Monday", "Friday"] }))).toEqual([])
  })

  test.each([
    { row: "shown", enabled: true, gaps: [{ code: "required_empty", path: "items.10.label", kind: "text" }] },
    { row: "hidden", enabled: false, gaps: [] },
  ])("an empty required field in row 11 stops Publish only while the row is shown: $row", ({ enabled, gaps }) => {
    const def = { primary: group({}), items: list(group({ label: text() })) }
    const rows = Array.from({ length: 10 }, (_, index) => ({ label: `Row ${index + 1}`, enabled: true }))
    expect(codes(blockFieldGaps(def, block({}, [...rows, { label: "", enabled }])))).toEqual(gaps)
  })

  test("absent groups expose storage-optional content gaps", () => {
    const def = {
      primary: group({
        nested: group({ title: text().optional(), body: richText({ contract: "basic" }).optional() }),
      }),
    }
    expect(contentGaps(def, block({ nested: {} }))).toHaveLength(2)
    expect(contentGaps(def, block({}))).toHaveLength(2)
  })

  test("enabled list rows require storage-optional content", () => {
    const def = {
      primary: group({}),
      items: list(group({ label: text().optional(), note: text().optional() })),
    }
    expect(contentGaps(def, block({}, [{ enabled: true }]))).toHaveLength(2)
    expect(
      contentGaps(def, block({}, [{ enabled: true, label: "", note: "" }]))
    ).toHaveLength(2)
  })

  test.each(formulacmsBlockTypes)(
    "%s curated Add block sample has no gaps (including registered Contact)",
    (type) => {
      expect(blockFieldGaps(blockDefs[type], createSampleBlock(type))).toEqual(
        []
      )
    }
  )

  test("all active catalog types are covered by the registered sample gate", () => {
    expect(
      activeBlockTypes([]).every((type) =>
        REGISTERED_BLOCK_TYPES.includes(type)
      )
    ).toBe(true)
  })

  test("the home page /setup actually bootstraps has no block gaps", async () => {
    vi.useFakeTimers()
    const t = convexTest({
      schema,
      modules,
      ownerIdentity: owner,
      publicationAuthority: "missing",
    })
    try {
      await t
        .withIdentity(owner)
        .mutation(api.cms.settings.bootstrapInstallation, {
          siteName: "P1 fresh install",
          timezone: "UTC",
          defaultLocale: "en",
        })
      const config = await t.query(api.cms.settings.getSiteConfig, {})
      const draft = await t.run((ctx) =>
        ctx.db
          .query("pageLocaleDrafts")
          .withIndex("by_pageId_and_locale", (q) =>
            q.eq("pageId", config.homePageId!).eq("locale", "en")
          )
          .unique()
      )
      // Bootstrap publishes immediately and consumes its pristine draft.
      // Inspect the page users receive, not a draft that no longer exists.
      expect(draft).toBeNull()
      const published = await t.query(api.cms.pages.getPublicPageById, {
        id: config.homePageId!,
        locale: "en",
        languageVersion: config.languageVersion,
      })
      if (
        !published ||
        published.pageType !== "page" ||
        !published.content.en
      )
        throw new Error("Missing published bootstrap home")
      expect(published.content.en.blocks).toEqual([])
      expect(
        published.content.en.blocks.flatMap((b) =>
          blockFieldGaps(blockDefs[b.type], b)
        )
      ).toEqual([])
    } finally {
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      vi.useRealTimers()
    }
  })
})

describe("blockOutputShape", () => {
  test("discovers custom fields on each call and leaves pair labels to the owner", () => {
    const fields = {
      copy: text(),
      body: richText({ contract: "basic" }).optional(),
      identity: text({ editorial: false }),
      caption: text(),
      target: link({ pairsWith: "caption" }),
      photo: image(),
      relation: relation({ pageTypes: ["page"] }),
      choice: select({ options: ["a", "b"], default: "a" }),
      flag: boolean({ default: false }),
    }
    const def = { primary: group(fields), items: list(button) }
    const shape = blockOutputShape(def)
    expect(shape.filter((field) => field.writable)).toEqual([
      { path: "primary.copy", kind: "text", required: true, writable: true },
      {
        path: "primary.body",
        kind: "richText",
        required: true,
        writable: true,
      },
    ])
    expect(shape.find((field) => field.path === "primary.caption")).toMatchObject({ required: true, writable: false })
    expect(shape.find((field) => field.path === "items[].label")).toMatchObject(
      { writable: false }
    )
    expect(shape.find((field) => field.path === "items[].link")).toMatchObject({
      required: true,
      writable: false,
    })
    const extended = {
      primary: group({ ...fields, newCopy: text().optional() }),
    }
    expect(
      blockOutputShape(extended).find(
        (field) => field.path === "primary.newCopy"
      )
    ).toEqual({
      path: "primary.newCopy",
      kind: "text",
      required: true,
      writable: true,
    })
    expect(shape.some((field) => field.path === "primary.newCopy")).toBe(false)
  })
})


// Empty icons (0.5.5, step 4.1), case 5 and the limits of the warning.
test("an empty icon that shows a placeholder is a warning by the rules of the picture beside it", () => {
  const icon = primitives.icon({ showsPlaceholder: true })
  const def = { primary: group({}), items: list(group({ icon, photo: image() })) }
  const codes = (row: Record<string, unknown>) =>
    blockFieldGaps(def, block({}, [{ enabled: true, ...row }, { enabled: true, icon: "Mail", photo: { url: "/real.png" } }])).map((gap) => [gap.path, gap.code])
  const photo = { url: PLACEHOLDER_IMAGE_URL }
  const pictureWarning = ["items.0.photo", "placeholder_image"]
  expect(codes({ icon: "", photo })).toEqual([["items.0.icon", "placeholder_icon"], pictureWarning])
  // What Remove stores (owner 2027-01-01).
  expect(codes({ icon: "none", photo: { url: "" } })).toEqual([])
  expect(codes({ icon: "Mail", photo })).toEqual([pictureWarning])
  expect(codes({ icon: "", photo, enabled: false })).toEqual([])
  // No stored value is not the owner's empty icon.
  expect(codes({ photo })).toEqual([["items.0.icon", "required_empty"], pictureWarning])
})

const primitiveCases = [
  { name: "text", def: text(), empty: " ", filled: "Copy", content: true },
  { name: "richText", def: richText({ contract: "basic" }), empty: EMPTY_PM_DOC, filled: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Copy"}]}]}', content: true },
  { name: "image", def: image(), empty: {}, filled: { url: "/real.png" }, content: true },
  { name: "link", def: link(), empty: { type: "none" }, filled: { type: "anchor", anchor: "more" }, content: true },
  { name: "relation", def: relation({ pageTypes: ["page"] }), empty: {}, filled: { pageId: "page-1" }, content: true },
  { name: "date", def: primitives.date(), empty: "", filled: "2026-11-27", content: true },
  { name: "datetime", def: primitives.datetime(), empty: " ", filled: "2026-11-27T12:00", content: true },
  { name: "icon", def: primitives.icon(), empty: "", filled: "Mail", content: true },
  { name: "boolean", def: boolean({ default: false }), empty: false, filled: true, content: false },
  { name: "select", def: select({ options: ["a", "b"], default: "a" }), empty: "a", filled: "b", content: false },
  { name: "number", def: primitives.number({ default: 0 }), empty: 0, filled: 1, content: false },
  { name: "geopoint", def: primitives.geopoint(), empty: { lat: 0, lng: 0 }, filled: { lat: 1, lng: 1 }, content: false },
  // review1 case 2: schema-valid empty embed/table objects have no rendered content.
  { name: "embed", def: primitives.embed(), empty: { url: "" }, filled: { url: "https://example.test" }, content: true },
  { name: "tags", def: primitives.tags(), empty: [], filled: ["tag-1"], content: true },
  { name: "table", def: primitives.table(), empty: { rows: [] }, filled: { rows: [["Cell"]] }, content: true },
]

describe("all exported primitive kinds have an explicit emptiness decision", () => {
  test("factory inventory includes every leaf and both containers", () => {
    const helpers = ["isUploadedIconValue", "isConsentSentence", "isPrimitiveValueEmpty", "comparableValue", "isPlaceholderImage", "isRemovedValue", "isIconPlaceholder", "isEditorialTextPrimitive", "isTranslatableTextPrimitive", "hasUnsafeUrlCharacters", "isHttpSchemeWithoutSlashes", "safeMailtoHref", "safeTelHref", "isContactHref", "anchorHref", "isSiteRelativeAddress", "safeExternalHref", "safeMediaHref"]
    const factories = Object.entries(primitives).filter(([name, value]) => typeof value === "function" && !helpers.includes(name)).map(([name]) => name).sort()
    expect(factories).toEqual([...primitiveCases.map((row) => row.name), "group", "list"].sort())
  })
  describe.each(primitiveCases)("$name", ({ def, empty, filled, content }) => {
    test.each([false, true])("required/optional=%s across missing, null, neutral and filled", (optional) => {
      const descriptor = { primary: group({ value: optional ? def.optional() : def }) }
      for (const [value, missing] of [[undefined, true], [null, true], [empty, content], [filled, false]] as const) {
        const gaps = contentGaps(descriptor, block({ value }))
        expect(gaps, JSON.stringify(value)).toHaveLength(missing && !["boolean", "number", "select"].includes(def.kind) ? 1 : 0)
        // One placeholder meaning: a required image holding `{}` is a placeholder
        // image (a warning on Publish); a missing or null image is still empty.
        const code = "required_empty"
        if (gaps.length) expect(gaps[0]).toMatchObject({ code, kind: def.kind, path: "primary.value" })
      }
    })
  })
  test.each([false, true])("group container optional=%s follows child emptiness and inactive ancestors", (optional) => {
    const value = group({ child: text() })
    const descriptor = { primary: group({ value: optional ? value.optional() : value }) }
    for (const empty of [undefined, null, {}]) expect(contentGaps(descriptor, block({ value: empty }))).toHaveLength(1)
    expect(contentGaps(descriptor, block({ value: { child: "Copy" } }))).toEqual([])
  })
})

describe("list minimum class guard", () => {
  test.each(["primary", "items", "nested"] as const)("%s counts active rows, including populated optional lists", (location) => {
    for (const optional of [false, true]) {
      const rows = list(group({ copy: text() }), { min: 2 })
      const field = optional ? rows.optional() : rows
      const descriptor = location === "items" ? { primary: group({}), items: field }
        : { primary: group(location === "nested" ? { outer: list(group({ rows: field })) } : { rows: field }) }
      const path = location === "items" ? "items" : location === "nested" ? "primary.outer.0.rows" : "primary.rows"
      const input = (value: unknown[]) => location === "items" ? block({}, value)
        : block(location === "nested" ? { outer: [{ rows: value }] } : { rows: value })
      for (const value of [[{ copy: "One" }], [{ enabled: false, copy: "Inactive" }, { copy: "One" }]])
        expect(codes(contentGaps(descriptor, input(value)))).toEqual([{ code: "required_empty", path, kind: "list" }])
      expect(contentGaps(descriptor, input([{ copy: "One" }, { copy: "Two" }]))).toEqual([])
      expect(contentGaps(descriptor, input([]))).toHaveLength(1)
    }
  })
  test("absent and inactive lists still require active rows", () => {
    const inner = list(group({ copy: text() }), { min: 2 })
    const descriptor = { primary: group({ outer: list(group({ rows: inner })).optional(), empty: list(text()) }) }
    expect(codes(contentGaps(descriptor, block({ empty: [] })))).toEqual([
      { code: "required_empty", path: "primary.outer", kind: "list" },
      { code: "required_empty", path: "primary.empty", kind: "list" },
    ])
    expect(contentGaps(descriptor, block({ outer: [{ enabled: false, rows: [{ copy: "One" }] }], empty: [] }))).toHaveLength(2)
  })
})


test("Fix4 internal gaps and schema-pattern paths stay dotted while emitted addresses are canonical", () => {
  const row = group({ body: text() })
  const descriptor = {
    primary: group({ title: text(), buttons: list(group({ label: text() })), cards: list(group({ rows: list(row) })) }),
    items: list(group({ caption: text(), rows: list(row) })),
  }
  const input = block({ title: "", buttons: [{ label: "" }], cards: [{ rows: [{ body: "Live" }, { body: "" }] }] }, [{ caption: "", rows: [{ body: "Live" }, { body: "" }] }])
  const gaps = blockFieldGaps(descriptor, input)
  expect(gaps.map(({ path }) => path)).toEqual([
    "primary.title", "primary.buttons.0.label", "primary.cards.0.rows.1.body", "items.0.caption", "items.0.rows.1.body",
  ])
  expect(blockOutputShape(descriptor).filter(({ writable }) => writable).map(({ path }) => path)).toEqual([
    "primary.title", "primary.buttons[].label", "primary.cards[].rows[].body", "items[].caption", "items[].rows[].body",
  ])
  for (const gap of gaps) fieldPath("en", input, gap.path)
  expect(gaps.map(({ path }) => path)).toEqual([
    "primary.title", "primary.buttons.0.label", "primary.cards.0.rows.1.body", "items.0.caption", "items.0.rows.1.body",
  ])
})

describe("isRequiredField", () => {
  test("Hero: the button list and every field without .optional() are required", blockProfile(["hero"]), () => {
    const hero = blockDefs.hero
    expect(
      Object.fromEntries(
        [
          "primary.eyebrow",
          "primary.eyebrowLink",
          "primary.eyebrowLinkLabel",
          "items",
          "primary.description",
          "primary.image",
          "items[].label",
          "items[].link",
        ].map((path) => [path, isRequiredField(hero, path)])
      )
    ).toEqual({
      "primary.eyebrow": false,
      "primary.eyebrowLink": true,
      "primary.eyebrowLinkLabel": false,
      items: true,
      "primary.description": true,
      "primary.image": true,
      "items[].label": true,
      "items[].link": true,
    })
    expect(isRequiredField(hero, "items.1.label")).toBe(true)
    expect(isRequiredField(hero, "items[1].label")).toBe(true)
    expect(isRequiredField(hero, "primary.missing")).toBe(false)
  })

  // Owner 2026-12-23: an empty heading never stops publishing.
  test("Rich text: Body is required, the section title only for a check that asks for titles", blockProfile(["rich-text"]), () => {
    const def = blockDefs["rich-text"]
    expect(isRequiredField(def, "primary.body")).toBe(true)
    expect(isRequiredField(def, "primary.heading")).toBe(false)
    expect(isRequiredField(def, "primary.heading", undefined, { titles: true, optional: true })).toBe(true)
  })

  test("an accordion question may stay empty; its answer, the button label and the list itself may not", () => {
    const def = {
      primary: group({ heading: richText({ contract: "title" }), action: button }),
      items: list(group({
        question: richText({ contract: "title", heading: { role: "itemTitle" } }),
        answer: richText({ contract: "basic" }),
        enabled: boolean({ default: true }),
      })),
    }
    const action = { ...button.default, label: "", link: { type: "external", url: "/contact" } }
    const accordion = block({ action }, [{ answer: EMPTY_PM_DOC }, { enabled: false }])
    const stops = [
      { code: "link_pair", path: "primary.action.link", kind: "link" },
      { code: "required_empty", path: "items.0.answer", kind: "richText" },
    ]
    expect(codes(blockFieldGaps(def, accordion))).toEqual(stops)
    expect(codes(blockFieldGaps(def, block({ action }, [])))).toEqual([
      { code: "required_empty", path: "items", kind: "list" }, stops[0],
    ])
    // The check for the sample of a new block; a disabled row stays out of it.
    expect(blockFieldGaps(def, accordion, { titles: true }).map(({ path }) => path)).toEqual([
      "primary.heading", "primary.action.link", "items.0.question", "items.0.answer",
    ])
  })

  test("lists count their min, groups are never required on their own", () => {
    const def = {
      primary: group({
        rows: list(group({ label: text() }), { min: 1 }),
        loose: list(text()),
        optionalRows: list(text(), { min: 2 }).optional(),
        part: group({ copy: text() }),
      }),
    }
    expect(isRequiredField(def, "primary.rows")).toBe(true)
    expect(isRequiredField(def, "primary.rows[].label")).toBe(true)
    expect(isRequiredField(def, "primary.loose")).toBe(true)
    expect(isRequiredField(def, "primary.optionalRows")).toBe(false)
    expect(isRequiredField(def, "primary.part")).toBe(false)
    expect(isRequiredField(def, "primary.part.copy")).toBe(true)
  })

  test("storage optionality does not hide gaps; disabled rows stay inactive", () => {
    const def = {
      primary: group({
        card: group({ photo: image() }).optional(),
        rows: list(group({ label: text(), enabled: boolean({ default: true }) })),
      }),
    }
    expect(isRequiredField(def, "primary.card.photo", block({}))).toBe(true)
    expect(
      isRequiredField(def, "primary.card.photo", block({ card: { photo: { url: "/x.png" } } }))
    ).toBe(true)
    const rows = block({ rows: [{ label: "", enabled: false }, { label: "" }] })
    expect(isRequiredField(def, "primary.rows.0.label", rows)).toBe(false)
    expect(isRequiredField(def, "primary.rows.1.label", rows)).toBe(true)
  })

  // In the shipped blocks each field follows its own definition.
  test("an optional field of a Hero warns, also renamed; required it blocks, removed it is silent", () => {
    const gaps = (fields: Parameters<typeof group>[0], primary: Record<string, unknown> = {}, type = "hero") => codes(blockFieldGaps(
      { type, primary: group(fields) }, { ...block(primary), type }, { warnOptional: true }))
    const warns = (path: string, kind = "text") => ({ code: "optional_empty", path, kind })
    expect(gaps({ subtitle: text().optional() })).toEqual([warns("primary.subtitle")])
    expect(gaps({ intro: text().optional() }, { subtitle: "Old words" })).toEqual([warns("primary.intro")])
    expect(gaps({}, { subtitle: "" })).toEqual([])
    expect(gaps({ subtitle: text() })).toEqual([{ ...warns("primary.subtitle"), code: "required_empty" }])
    expect(gaps({ subtitle: text({ requiredToPublish: true }).optional() })).toEqual([{ ...warns("primary.subtitle"), code: "required_empty" }])
    // Any kind of content; a field in a part that is left out goes with its part.
    expect(gaps({
      photo: image().optional(), rows: list(group({ note: text().optional() })), tags: list(text()).optional(),
      card: group({ note: text().optional(), copy: text() }).optional(),
    }, { photo: image().default, rows: [{ note: "Here" }, {}] })).toEqual([
      warns("primary.photo", "image"), warns("primary.rows.1.note"), warns("primary.tags", "list"), warns("primary.card", "group"),
    ])
    // Titles, switches, choices, links and other blocks keep their rule.
    expect(gaps({
      heading: richText({ contract: "title" }).optional(), wide: boolean({ default: false }).optional(),
      label: text().optional(), more: link({ pairsWith: "label" }).optional(),
    })).toEqual([])
    // The label of a link warns while the link leads somewhere; a link that does not work blocks.
    const pair = { label: text().optional(), more: link({ pairsWith: "label" }) }
    const more = (url: string) => ({ more: { type: "external", url } })
    expect(gaps(pair, more("/menu"))).toEqual([warns("primary.label")])
    expect(gaps(pair, more("#"))).toEqual([{ code: "link_pair", path: "primary.more", kind: "link" }])
    expect(gaps(pair, more("/menu"), "own-block")).toEqual([])
    expect(gaps({ subtitle: text().optional() }, {}, "own-block")).toEqual([])
    // An address that does not work still blocks, once.
    expect(gaps({ more: link().optional() }, { more: { type: "external", url: "#" } })).toEqual([{ code: "required_empty", path: "primary.more", kind: "link" }])
  })

  test("an optional number of a Hero warns while it is empty, 0 is a number; a choice without a value and a button without an icon are silent", () => {
    const def = { type: "hero", items: list(button), primary: group({
      price: number({ default: 10 }).optional(), size: select({ options: ["small", "large"], default: "small" }).optional(),
    }) }
    const row = { label: "Order", link: { type: "external", url: "/order" }, withIcon: false, enabled: true }
    const gaps = (primary: Record<string, unknown>) => codes(blockFieldGaps(def, { ...block(primary, [row]), type: "hero" }, { warnOptional: true }))
    expect(gaps({})).toEqual([{ code: "optional_empty", path: "primary.price", kind: "number" }])
    expect(gaps({ price: 0 })).toEqual([])
  })

  test("a background picture of the Block editor warns while the grey sample stands in it, and never without a value", () => {
    const gaps = (primary: Record<string, unknown>) => codes(blockFieldGaps(
      { type: "own-block", primary: group({ background: image().optional() }) }, { ...block(primary), type: "own-block" }, { warnOptional: true }))
    // The block is new on the page, or the page used it before the field came.
    expect(gaps({ background: image().default })).toEqual([{ code: "placeholder_image", path: "primary.background", kind: "image" }])
    expect(gaps({})).toEqual([])
    expect(gaps({ background: { ...image().default, url: "https://example.com/lake.jpg" } })).toEqual([])
  })

  test("only the checklist asks for the warning: the writer and the second check at Publish are as before", () => {
    const def = { type: "hero", primary: group({ subtitle: text().optional() }) }
    const hero = { ...block({ subtitle: "" }), type: "hero" }
    expect(blockFieldGaps(def, hero)).toEqual([])
    expect(codes(blockFieldGaps(def, hero, { optional: true }))).toEqual([{ code: "required_empty", path: "primary.subtitle", kind: "text" }])
  })

  test("blockOutputShape follows the same rule for every registered block, titles included", () => {
    for (const type of REGISTERED_BLOCK_TYPES) {
      const def = blockDefs[type]
      for (const field of blockOutputShape(def))
        expect(
          { type, path: field.path, required: field.required },
          `${type} ${field.path}`
        ).toEqual({
          type,
          path: field.path,
          // The shape also asks for content that a block of the owner may leave empty.
          required: isRequiredField(def, field.path, undefined, { titles: true, optional: true }),
        })
    }
  })

  test("an emptied Hero reports gaps only for its required fields", blockProfile(["hero"]), () => {
    const hero = createSampleBlock("hero") as BlockStructure & {
      primary: Record<string, unknown>
      items: unknown[]
    }
    hero.primary = {
      ...hero.primary,
      eyebrow: "",
      eyebrowLinkLabel: "",
      eyebrowLink: { type: "none" },
      description: EMPTY_PM_DOC,
    }
    hero.items = []
    expect(codes(blockFieldGaps(blockDefs.hero, hero))).toEqual([
      { code: "required_empty", path: "items", kind: "list" },
      { code: "link_pair", path: "primary.eyebrowLink", kind: "link" },
      { code: "required_empty", path: "primary.description", kind: "richText" },
    ])
  })
})


describe("R1 registered content writes", () => {
const OWNER = { subject: "r1-owner", tokenIdentifier: "r1-owner" }
type T = ReturnType<typeof convexTest>
afterEach(() => vi.useRealTimers())

async function fixture() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "R1", timezone: "UTC", defaultLocale: "en" })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "r1", content: { en: { title: "R1", blocks: [] } },
  })
  return { t, owner, pageId }
}

async function clocks(t: T, pageId: Id<"pages">, locale = "en") {
  return t.run(async (ctx) => {
    const state = await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", locale)).unique()
    const shared = await ctx.db.query("pageSharedDrafts").withIndex("by_pageId", q => q.eq("pageId", pageId)).unique()
    const life = await ctx.db.query("pagePublicationPageStates").withIndex("by_pageId", q => q.eq("pageId", pageId)).unique()
    return { pageId, locale, expectedDraftGeneration: state?.draftGeneration ?? 0, expectedSharedDraftGeneration: shared!.generation,
      expectedLifecycleGeneration: life!.lifecycleGeneration, expectedPublicGeneration: state?.publicGeneration ?? 0,
      expectedReleaseGeneration: state?.releaseGeneration ?? 0 }
  })
}

async function state(t: T) {
  return t.run(async ctx => {
    const tables = ["pages", "pageLocaleDrafts", "pageSharedDrafts", "pagePublicationPageStates", "pageLocalePublicationStates",
      "pageLocalePublicationCandidates", "pagePublishedSnapshots", "pageLocalePublicationReleases", "pagePublicationBlockReferences",
      "pagePublicationDocumentReferences", "pagePublicationMediaReferences", "blockTypeFirstUses"] as const
    return Promise.all(tables.map(table => ctx.db.query(table).collect()))
  })
}

type Fixture = Awaited<ReturnType<typeof fixture>>
async function save(f: Fixture, blocks: ReturnType<typeof createSampleBlock>[], locale = "en") {
  const c = await clocks(f.t, f.pageId, locale)
  return f.owner.mutation(api.cms.publication.saveLocaleDraft, {
    pageId: f.pageId, locale, slug: "r1", expectedDraftGeneration: c.expectedDraftGeneration,
    expectedLifecycleGeneration: c.expectedLifecycleGeneration, draft: { pageType: "page", localized: { title: "R1" }, blocks },
  })
}

test.each(["en", "fr"])("2026-11-28: Save keeps each incomplete editorial draft in %s, then repairs", blockProfile(["hero"]), async locale => {
  const f = await fixture()
  if (locale === "fr") {
    await f.owner.mutation(api.cms.modules.commit, { expectedConfigurationVersion: 0, changes: [{ moduleId: "multilingual", enabled: true }] })
    const preview = await f.owner.query(api.cms.multilingual.previewAdoption, {})
    if (!preview.canAdopt) throw new Error(preview.blockerCode)
    const { canAdopt, defaultLocale, enabledLocales, ...tokens } = preview
    expect(canAdopt).toBe(true); void defaultLocale; void enabledLocales
    await f.owner.mutation(api.cms.multilingual.adoptMultilingualAuthority, tokens)
    const versions = await f.t.run(async ctx => ({ authority: (await ctx.db.query("siteLanguageAuthority").unique())!.version,
      module: (await ctx.db.query("cmsModuleState").unique())!.configurationVersion }))
    await f.owner.mutation(api.cms.multilingual.addLanguage, { locale: "fr", expectedAuthorityVersion: versions.authority,
      expectedModuleConfigurationVersion: versions.module })
  }
  for (const mutate of [
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.primary.eyebrow = "   " },
    // Save accepts an empty editor paragraph, while malformed document shapes still refuse.
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.primary.description = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }) },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.primary.image = {} },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.primary.image = { url: " " } },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.primary.eyebrowLink = { type: "none" } },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.items = [] },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.items = b.items.map(row => ({ ...row, enabled: false })) },
    (b: ReturnType<typeof createSampleBlock<"hero">>) => { b.items[0]!.label = "" },
  ]) {
    const b = createSampleBlock("hero")
    mutate(b)
    // 2026-11-28: incomplete drafts remain saveable; Publish owns completeness.
    await expect(save(f, [b], locale)).resolves.toBeDefined()
  }
  await save(f, [createSampleBlock("hero")], locale)
  expect((await f.owner.query(api.cms.blockLibrary.getBlockUsageSummary, { type: "hero" })).hasHistory).toBe(true)
})

test("2026-11-28: partial Save retains shape validation; incomplete content and shared-only saves work", blockProfile(["hero"]), async () => {
  const f = await fixture()
  await save(f, [createSampleBlock("hero")])
  await f.t.run(async ctx => {
    const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
    if (!("blocks" in draft.content)) throw new Error("fixture")
    const blocks = currentBlocks(draft.content.blocks!, "en")
    const b = blocks[0]!
    if (b.type !== "hero") throw new Error("fixture")
    b.items[0]!.label = ""
    await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks } })
  })
  const c = await clocks(f.t, f.pageId)
  const before = await state(f.t)
  for (const editor of [false, true]) {
    const draft = { pageType: "page" as const, localized: { title: "Keep content" } }
    const request = editor
      ? f.owner.mutation(api.cms.publication.saveEditorDraft, { pageId: f.pageId, expectedLifecycleGeneration: c.expectedLifecycleGeneration,
        shared: { expectedGeneration: c.expectedSharedDraftGeneration, seo: { noIndex: true } },
        localized: { locale: "en", slug: "r1", expectedGeneration: c.expectedDraftGeneration, draft: draft as never } })
      : f.owner.mutation(api.cms.publication.saveLocaleDraft, { pageId: f.pageId, locale: "en", slug: "r1", expectedLifecycleGeneration: c.expectedLifecycleGeneration,
        expectedDraftGeneration: c.expectedDraftGeneration, draft: draft as never })
    await expect(request).rejects.toThrow(/Validator error/)
    expect(await state(f.t)).toEqual(before)
  }
  const invalid = createSampleBlock("hero"); invalid.items[0]!.label = ""
  // 2026-11-28: incomplete drafts save successfully.
  await expect(save(f, [invalid])).resolves.toBeDefined()
  await f.owner.mutation(api.cms.publication.saveEditorDraft, { pageId: f.pageId, expectedLifecycleGeneration: c.expectedLifecycleGeneration,
    shared: { expectedGeneration: c.expectedSharedDraftGeneration, seo: { noIndex: true } } })
  await save(f, [createSampleBlock("hero")])
  await f.owner.mutation(api.cms.publication.publishLocale, await clocks(f.t, f.pageId))
})

test("R1 failed Save creates no use; last removal and legacy discard retain only a type fact", blockProfile(["hero", "rich-text"]), async () => {
  const f = await fixture()
  const invalid = createSampleBlock("hero"); invalid.items[0]!.withIcon = true; invalid.items[0]!.icon = "UnknownButtonIcon"
  await expect(save(f, [invalid])).rejects.toThrow("ICON_NAME_UNKNOWN")
  expect((await f.owner.query(api.cms.blockLibrary.getBlockUsageSummary, { type: "hero" })).hasHistory).toBe(false)
  await save(f, [createSampleBlock("hero")])
  await save(f, [])
  expect(await f.owner.query(api.cms.blockLibrary.getBlockUsageSummary, { type: "hero" })).toMatchObject({ usageCount: 0, hasHistory: true })
  // Simulate a pre-upgrade draft, which has never crossed the new writer.
  await f.t.run(async ctx => {
    const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
    await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [createSampleBlock("rich-text")] } })
  })
  const c = await clocks(f.t, f.pageId)
  await f.owner.mutation(api.cms.publication.discardLocaleDraft, { pageId: f.pageId, locale: "en", expectedDraftGeneration: c.expectedDraftGeneration, expectedLifecycleGeneration: c.expectedLifecycleGeneration })
  expect(await f.owner.query(api.cms.blockLibrary.getBlockUsageSummary, { type: "rich-text" })).toMatchObject({ usageCount: 0, hasHistory: true })
  expect(await f.t.run(ctx => ctx.db.query("blockTypeFirstUses").collect())).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "hero" }), expect.objectContaining({ type: "rich-text" }),
  ]))
})

test("R1 Publish independently refuses seeded invalid content, preserves public snapshot, then repairs", blockProfile(["hero"]), async () => {
  const f = await fixture()
  await save(f, [createSampleBlock("hero")])
  const published = await f.owner.mutation(api.cms.publication.publishLocale, await clocks(f.t, f.pageId))
  await save(f, [createSampleBlock("hero")])
  await f.t.run(async ctx => {
    const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", f.pageId).eq("locale", "en")).unique())!
    const b = createSampleBlock("hero"); b.primary.image = {}
    await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [b] } })
  })
  const before = await state(f.t)
  await expect(f.owner.mutation(api.cms.publication.publishLocale, await clocks(f.t, f.pageId))).rejects.toThrow("PAGE_PUBLISH_BLOCKED")
  expect(await state(f.t)).toEqual(before)
  const grey = createSampleBlock("hero"); grey.primary.image = { url: PLACEHOLDER_IMAGE_URL }
  await save(f, [grey])
  await f.owner.mutation(api.cms.publication.publishLocale, await clocks(f.t, f.pageId))
  expect(await f.t.run(ctx => ctx.db.get("pagePublishedSnapshots", published.snapshotId))).not.toBeNull()
})

test.each(["draft", "frozen"] as const)("R1 prepared %s publication rejects incomplete content", blockProfile(["hero"]), async arm => {
  const f = await fixture()
  await save(f, [createSampleBlock("hero")])
  const source = await f.owner.mutation(api.cms.publication.publishLocale, await clocks(f.t, f.pageId))
  const transitionId = await f.t.run(async ctx => {
    const settings = (await ctx.db.query("siteSettings").unique())!
    const authority = (await ctx.db.query("siteLanguageAuthority").unique())!
    // The registered start below performs all transition authorization.
    return { settings: settings.updatedAt, authority: authority.version }
  })
  const id = await f.owner.mutation(api.cms.language.startLanguageTransition, { mode: arm === "draft" ? "replace_content" : "correct_label",
    sourceLocale: "en", targetLocale: "fr", expectedSettingsUpdatedAt: transitionId.settings, expectedAuthorityVersion: transitionId.authority })
  await f.t.finishAllScheduledFunctions(vi.runAllTimers)
  if (arm === "draft") await save(f, [createSampleBlock("hero")], "fr")
  await f.t.run(async ctx => {
    if (arm === "draft") {
      const draft = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", f.pageId).eq("locale", "fr")).unique())!
      const b = createSampleBlock("hero"); b.items = []
      await ctx.db.patch("pageLocaleDrafts", draft._id, { content: { ...draft.content, blocks: [b] } })
    } else {
      const candidate = (await ctx.db.get("pageLocalePublicationCandidates", source.candidateId))!
      const payload = JSON.parse(candidate.payloadJson)
      payload.localized.content.blocks[0].items = []
      const serialized = serializeLocalePublicationCandidate(payload)
      const digest = await digestLocalePublicationCandidate(serialized.payloadJson)
      await ctx.db.patch("pageLocalePublicationCandidates", candidate._id, { ...serialized, digest })
      await ctx.db.patch("pagePublishedSnapshots", source.snapshotId, { candidateDigest: digest })
    }
  })
  const c = await clocks(f.t, f.pageId, "fr"), before = await state(f.t)
  await expect(f.t.run(ctx => publishPreparedTargetLocale(ctx, { transitionId: id, pageId: f.pageId,
    expectedTargetPublicGeneration: c.expectedPublicGeneration, expectedLifecycleGeneration: c.expectedLifecycleGeneration,
    expectedReleaseGeneration: c.expectedReleaseGeneration,
    ...(arm === "draft" ? { arm, expectedTargetDraftGeneration: c.expectedDraftGeneration, expectedSharedDraftGeneration: c.expectedSharedDraftGeneration }
      : { arm, sourceSnapshotId: source.snapshotId, sourcePublicGeneration: 1 }),
  }))).rejects.toThrow("PAGE_PUBLISH_BLOCKED")
  expect(await state(f.t)).toEqual(before)
})

})


describe("review1 completeness regressions", () => {
  test("destination compatibility exports use the shared primitive copy", () => {
    for (const name of ["safeExternalHref", "safeMediaHref", "safeMailtoHref", "safeTelHref", "isSiteRelativeAddress"] as const) {
      expect(rendererLinks[name]).toBe(primitives[name])
    }
    for (const name of ["anchorHref", "hasUnsafeUrlCharacters", "isHttpSchemeWithoutSlashes", "safeMailtoHref", "safeTelHref", "isContactHref"] as const) {
      expect(linkSchemes[name]).toBe(primitives[name])
    }
  })

  test("review1 case 1: disabled incomplete blocks do not block descendant move admission", blockProfile(["hero"]), () => {
    const disabled = { ...createSampleBlock("hero"), enabled: false, primary: {}, items: [] }
    expect(() => assertRequiredBlockContent("en", { blocks: [disabled] })).not.toThrow()
    expect(blockFieldGaps(blockDefs.hero, disabled)).toEqual([])
  })

  test("review1 case 2: empty embed and table objects fail definition and Publish completeness", () => {
    for (const [field, value] of [[primitives.embed(), { url: "" }], [primitives.table(), { rows: [] }]] as const) {
      expect(primitives.isPrimitiveValueEmpty(field, value)).toBe(true)
      expect(blockFieldGaps({ primary: group({ value: field }) }, block({ value }))).toEqual([
        expect.objectContaining({ code: "required_empty", path: "primary.value" }),
      ])
    }
  })

  test("review1 case 3: a bare hash has no destination on server or renderer", () => {
    const destination = { type: "anchor", anchor: "#" } as const
    expect(linkToHref(destination, { locale: "en", defaultLocale: "en", pagePaths: {} })).toBeUndefined()
    expect(primitives.isPrimitiveValueEmpty(link(), destination)).toBe(true)
  })

  test.each([{ type: "external", url: "#" }, { type: "media", mediaId: "live-media-id" as Id<"media"> }] as const)(
    "review2 case 2: $type without a renderable destination is empty", destination => {
      expect(linkToHref(destination, { locale: "en", defaultLocale: "en", pagePaths: {} })).toBeUndefined()
      expect(primitives.isPrimitiveValueEmpty(link(), destination)).toBe(true)
    }
  )

  test.each(["en", "fr"])("review1/review2 shared guard: Publish and move see the same missing content in %s", blockProfile(["hero"]), async locale => {
    const t = convexTest({ schema, modules, ownerIdentity: owner, publicationAuthority: "missing" })
    const def = { ...blockDefs.hero, primary: group({ ...blockDefs.hero.primary.config.fields, embed: primitives.embed(), table: primitives.table() }) }
    const read = vi.spyOn(blockRegistry, "readBlockDefinition").mockReturnValue(def as unknown as ReturnType<typeof blockRegistry.readBlockDefinition>)
    try {
      const valid = { ...createSampleBlock("hero"), primary: { ...createSampleBlock("hero").primary, embed: { url: "https://example.test" }, table: { rows: [["Cell"]] } } }
      const samples = [
        { ...valid, enabled: false, primary: {}, items: [] },
        { ...valid, primary: { ...valid.primary, embed: { url: "" } } },
        { ...valid, primary: { ...valid.primary, table: { rows: [] } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "anchor", anchor: "#" } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "external", url: "#" } } },
        { ...valid, primary: { ...valid.primary, eyebrowLink: { type: "media", mediaId: "live-media-id" as Id<"media"> } } },
        { ...valid, primary: { ...valid.primary, eyebrow: "   " } },
        { ...valid, items: valid.items.map((row, i) => i ? row : { ...row, label: "" }) },
      ]
      for (const sample of samples) {
        const gaps = blockFieldGaps(def, sample).filter(gap => gap.code !== "placeholder_image")
        let moveFields: string[] = []
        try { assertRequiredBlockContent(locale, { blocks: [sample] }) } catch (error) {
          moveFields = (error as { data: { blockers: { field: string }[] } }).data.blockers.map(item => item.field)
        }
        const checklist = await t.run(ctx => buildPrePublishChecklistWithReferences(ctx, {
          pageType: "page", content: { [locale]: { title: "Test", slug: "test", blocks: [sample] } },
        } as unknown as Parameters<typeof buildPrePublishChecklistWithReferences>[1], { defaultLocale: locale, enabledLocales: [locale] }, "prepare"))
        expect(checklist.blockers.filter(item => item.code === "missing_required_block_field").map(item => item.field)).toEqual(moveFields)
        expect(moveFields).toEqual(gaps.map(gap => fieldPath(locale, sample, gap.path)))

      }
    } finally { read.mockRestore() }
  })
})

test("a consent without its sentence stops the publication of that language at its field, and AI is never asked for the sentence", () => {
  const words = Object.fromEntries(Object.keys(fixtureTicksDef.primary.config.fields).map((name) => [name, "Words"]))
  const gaps = (sentence: string) => blockFieldGaps(fixtureTicksDef, block({ ...words, termsLabel: sentence }))
  expect(gaps(sentenceOf("I agree to the ", "terms"))).toEqual([])
  expect(codes(gaps(EMPTY_SENTENCE))).toEqual([{ code: "required_empty", path: "primary.termsLabel", kind: "richText" }])
  const shape = blockOutputShape(fixtureTicksDef)
  expect(shape.find(({ path }) => path === "primary.termsLabel")).toMatchObject({ required: true, writable: false })
  expect(shape.find(({ path }) => path === "primary.newsLabel")).toMatchObject({ writable: true })
})
