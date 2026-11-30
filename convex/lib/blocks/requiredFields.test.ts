/// <reference types="vite/client" />
import { describe, expect, test, vi } from "vitest"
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
  relation,
  richText,
  select,
  text,
  EMPTY_PM_DOC,
  PLACEHOLDER_IMAGE_URL,
} from "./primitives"
import { createSampleBlock } from "./sample"
import {
  blockFieldGaps,
  blockOutputShape,
  fieldPath,
  isOptionalField,
} from "./requiredFields"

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

describe("blockFieldGaps", () => {
  test("uses validator optionality and existing semantic emptiness", () => {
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
        blockFieldGaps(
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
    ])
    expect(
      blockFieldGaps({ primary: group({ photo: image() }) }, block())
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
      blockFieldGaps(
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

  test("optional pairs may be absent but must be complete once either member is filled", () => {
    const def = {
      primary: group({
        caption: text().optional(),
        target: link({ pairsWith: "caption" }),
      }),
    }
    expect(blockFieldGaps(def, block())).toEqual([])
    expect(
      blockFieldGaps(def, block({ caption: " ", target: { type: "none" } }))
    ).toEqual([])
    expect(codes(blockFieldGaps(def, block({ caption: "More" })))).toEqual([
      { code: "link_pair", path: "primary.target", kind: "link" },
    ])
    expect(
      codes(
        blockFieldGaps(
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
    expect(codes(blockFieldGaps(def, block({}, [])))).toEqual([
      { code: "required_empty", path: "items", kind: "list" },
    ])
    expect(
      codes(
        blockFieldGaps(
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
      blockFieldGaps({ ...def, items: def.items.optional() }, block({}, []))
    ).toEqual([])
    expect(
      blockFieldGaps({ ...def, items: list(button) }, block({}, []))
    ).toEqual([])
    expect(
      blockFieldGaps({ ...def, items: list(button, { min: 0 }) }, block({}, []))
    ).toEqual([])
    expect(
      blockFieldGaps(
        { primary: group({ nested: group({ title: text() }).optional() }) },
        block()
      )
    ).toEqual([])
  })

  // Settled rule (2026-11-28): a container has no completeness rule of its own.
  test("containers have no completeness rule: a required group of only optional children saved empty has no gaps", () => {
    const def = {
      primary: group({
        nested: group({ title: text().optional(), body: richText({ contract: "basic" }).optional() }),
      }),
    }
    expect(blockFieldGaps(def, block({ nested: {} }))).toEqual([])
    expect(blockFieldGaps(def, block({}))).toEqual([])
  })

  test("containers have no completeness rule: an enabled list row of only optional fields saved empty has no gaps", () => {
    const def = {
      primary: group({}),
      items: list(group({ label: text().optional(), note: text().optional() })),
    }
    expect(blockFieldGaps(def, block({}, [{ enabled: true }]))).toEqual([])
    expect(
      blockFieldGaps(def, block({}, [{ enabled: true, label: "", note: "" }]))
    ).toEqual([])
  })

  test.each(REGISTERED_BLOCK_TYPES)(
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
        published.pageType !== "landing-page" ||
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
  test("discovers custom fields on each call and limits writes to editorial text outside pairs", () => {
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
        required: false,
        writable: true,
      },
    ])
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
      required: false,
      writable: true,
    })
    expect(shape.some((field) => field.path === "primary.newCopy")).toBe(false)
  })
})


const primitiveCases = [
  { name: "text", def: text(), empty: " ", filled: "Copy", content: true },
  { name: "richText", def: richText({ contract: "basic" }), empty: EMPTY_PM_DOC, filled: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Copy"}]}]}', content: true },
  { name: "image", def: image(), empty: {}, filled: { url: "/real.png" }, content: true },
  { name: "link", def: link(), empty: { type: "none" }, filled: { type: "anchor", anchor: "more" }, content: true },
  { name: "relation", def: relation({ pageTypes: ["page"] }), empty: {}, filled: { pageId: "page-1" }, content: true },
  { name: "date", def: primitives.date(), empty: "", filled: "2026-11-27", content: true },
  { name: "datetime", def: primitives.datetime(), empty: " ", filled: "2026-11-27T12:00", content: true },
  { name: "boolean", def: boolean({ default: false }), empty: false, filled: true, content: false },
  { name: "select", def: select({ options: ["a", "b"], default: "a" }), empty: "a", filled: "b", content: false },
  { name: "number", def: primitives.number({ default: 0 }), empty: 0, filled: 1, content: false },
  { name: "geopoint", def: primitives.geopoint(), empty: { lat: 0, lng: 0 }, filled: { lat: 1, lng: 1 }, content: false },
  { name: "embed", def: primitives.embed(), empty: { url: "" }, filled: { url: "https://example.test" }, content: false },
  { name: "table", def: primitives.table(), empty: { rows: [] }, filled: { rows: [["Cell"]] }, content: false },
]

describe("all exported primitive kinds have an explicit emptiness decision", () => {
  test("factory inventory includes every leaf and both containers", () => {
    const helpers = ["isPrimitiveValueEmpty", "isPlaceholderImage", "isEditorialTextPrimitive", "isTranslatableTextPrimitive"]
    const factories = Object.entries(primitives).filter(([name, value]) => typeof value === "function" && !helpers.includes(name)).map(([name]) => name).sort()
    expect(factories).toEqual([...primitiveCases.map((row) => row.name), "group", "list"].sort())
  })
  describe.each(primitiveCases)("$name", ({ def, empty, filled, content }) => {
    test.each([false, true])("required/optional=%s across missing, null, neutral and filled", (optional) => {
      const descriptor = { primary: group({ value: optional ? def.optional() : def }) }
      for (const [value, missing] of [[undefined, true], [null, true], [empty, content], [filled, false]] as const) {
        const gaps = blockFieldGaps(descriptor, block({ value }))
        expect(gaps, JSON.stringify(value)).toHaveLength(!optional && missing ? 1 : 0)
        if (gaps.length) expect(gaps[0]).toMatchObject({ code: "required_empty", kind: def.kind, path: "primary.value" })
      }
    })
  })
  test.each([false, true])("group container optional=%s follows child emptiness and inactive ancestors", (optional) => {
    const value = group({ child: text() })
    const descriptor = { primary: group({ value: optional ? value.optional() : value }) }
    for (const empty of [undefined, null, {}]) expect(blockFieldGaps(descriptor, block({ value: empty }))).toHaveLength(optional ? 0 : 1)
    expect(blockFieldGaps(descriptor, block({ value: { child: "Copy" } }))).toEqual([])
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
        expect(codes(blockFieldGaps(descriptor, input(value)))).toEqual([{ code: "required_empty", path, kind: "list" }])
      expect(blockFieldGaps(descriptor, input([{ copy: "One" }, { copy: "Two" }]))).toEqual([])
      expect(blockFieldGaps(descriptor, input([]))).toHaveLength(optional ? 0 : 1)
    }
  })
  test("nested lists below inactive/absent optional ancestors and no-min lists stay gap-free", () => {
    const inner = list(group({ copy: text() }), { min: 2 })
    const descriptor = { primary: group({ outer: list(group({ rows: inner })).optional(), empty: list(text()) }) }
    expect(blockFieldGaps(descriptor, block({ empty: [] }))).toEqual([])
    expect(blockFieldGaps(descriptor, block({ outer: [{ enabled: false, rows: [{ copy: "One" }] }], empty: [] }))).toEqual([])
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
