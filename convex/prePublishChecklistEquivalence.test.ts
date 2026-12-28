// @vitest-environment node
/// <reference types="vite/client" />
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, test, vi } from "vitest"
import { validate } from "convex-helpers/validators"
import { blockProfile, formulacmsBlockTypes } from "../test-utils/block-profile"
import { convexTest } from "../convexTestWithExplicitAdmin"
import schema from "./schema"
import { api } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { readBlockDefinition, type Block } from "./lib/blocks"
import type { BlockDescriptorStructure } from "./lib/blocks/identity"
import { readBlock } from "./lib/blocks/identity"
import { createSampleBlock } from "./lib/blocks/sample"
import { boolean, date, datetime, group, image, link, list, relation, richText, text, EMPTY_PM_DOC, PLACEHOLDER_IMAGE_URL, isPlaceholderImage, type Primitive } from "./lib/blocks/primitives"
import { blockFieldGaps, fieldPath, isOptionalField } from "./lib/blocks/requiredFields"
import { walkValue } from "./lib/blocks/walk"
import { isRichTextEmpty } from "./lib/richtext/emptiness"
import { buildPrePublishChecklistWithReferences, type PrePublishChecklistItem } from "./lib/publishing/checklist"
import { resolveChecklistTarget } from "../components/admin/page-editor/lib/checklist-target-label"
import { parseFieldPath } from "../components/admin/page-editor/lib/field-path"
import specimen from "./lib/blocks/__fixtures__/page-creator-hero.json"
import oldSpecimen from "./lib/blocks/__fixtures__/pre-change-hero-sample.json"

// Only the definition seam is substituted; assertions exercise the real consumer.
const definitions = vi.hoisted(() => new Map<string, unknown>())
vi.mock("./lib/blocks", async (original) => {
  const actual = await original<typeof import("./lib/blocks")>()
  return { ...actual, readBlockDefinition: (type: string) => definitions.get(type) ?? actual.readBlockDefinition(type) }
})
afterEach(() => definitions.clear())

// Frozen from merge 4572737d; intentionally retained only as the equivalence oracle.
function formatLegacyBlockField(locale: string, block: Block, path: string): string {
  return `content.${locale}.blocks.${readBlock(block).type}.${path}`
}

function inspectLegacyBlock(
  block: Block,
  locale: string,
  blockers: PrePublishChecklistItem[],
  referencedPageLocales: Map<Id<"pages">, Set<string>>
): void {
  const addReference = (pageId: Id<"pages">) => {
    const locales = referencedPageLocales.get(pageId) ?? new Set<string>()
    locales.add(locale)
    referencedPageLocales.set(pageId, locales)
  }
  const def = readBlockDefinition(readBlock(block).type)
  if (!def) return
  const inspectValue = (
    root: Primitive | undefined,
    value: unknown,
    rootPath: "primary" | "items"
  ) => {
    if (!root) return
    walkValue(root, value, ({ def, value, path }) => {
      const field = formatLegacyBlockField(
        locale,
        block,
        path ? `${rootPath}.${path}` : rootPath
      )
      const required = !isOptionalField(def)

      if (required) {
        if (
          (def.kind === "text" && typeof value === "string" && !value.trim()) ||
          (def.kind === "richText" && isRichTextEmpty(value))
        ) {
          blockers.push({
            code: "missing_required_block_field",
            severity: "blocker",
            message: `${locale.toUpperCase()} ${readBlock(block).type} is missing required ${path || rootPath}.`,
            params: {
              blockType: readBlock(block).type,
              blockId: readBlock(block).id,
              fieldName: path || rootPath,
            },
            field,
            locales: [locale],
          })
        }
        if (
          def.kind === "image" &&
          isPlaceholderImage(value)
        ) {
          blockers.push({
            code: "missing_required_block_field",
            severity: "blocker",
            message: `${locale.toUpperCase()} ${readBlock(block).type} is missing a required image.`,
            params: {
              variant: "image",
              blockType: readBlock(block).type,
              blockId: readBlock(block).id,
              fieldName: path || rootPath,
            },
            field,
            locales: [locale],
          })
        }
      }

      if (def.kind === "image" && value && typeof value === "object") {
        const image = value as {
          storageId?: string
          url?: string
          alt?: string
        }
        const hasRealImage =
          !isPlaceholderImage(image)
        if (hasRealImage && !image.alt?.trim()) {
          blockers.push({
            code: "missing_image_alt_text",
            severity: "blocker",
            message: `${locale.toUpperCase()} ${readBlock(block).type} image is missing alt text.`,
            params: { blockType: readBlock(block).type },
            field,
            locales: [locale],
          })
        }
      }

      if (def.kind === "link" && value && typeof value === "object") {
        const link = value as { type?: string; pageId?: Id<"pages"> }
        if (link.type === "internal") {
          if (link.pageId) {
            addReference(link.pageId)
          } else {
            blockers.push({
              code: "broken_internal_link",
              severity: "blocker",
              message: `${locale.toUpperCase()} ${readBlock(block).type} has an internal link without a target page.`,
              params: {
                variant: "missing_link_target",
                blockType: readBlock(block).type,
              },
              field,
              locales: [locale],
            })
          }
        }
      }

      if (def.kind === "relation" && value && typeof value === "object") {
        const relation = value as { pageId?: Id<"pages"> }
        if (relation.pageId) {
          addReference(relation.pageId)
        } else if (required) {
          blockers.push({
            code: "missing_required_block_field",
            severity: "blocker",
            message: `${locale.toUpperCase()} ${readBlock(block).type} is missing a required related page.`,
            params: {
              variant: "relation",
              blockType: readBlock(block).type,
              blockId: readBlock(block).id,
              fieldName: path || rootPath,
            },
            field,
            locales: [locale],
          })
        }
      }
    })
  }

  inspectValue(def.primary, readBlock(block).primary, "primary")
  if (def.items !== undefined && "items" in block) {
    inspectValue(def.items, (block as Record<string, unknown>).items, "items")
  }
}


type Definition = Pick<BlockDescriptorStructure, "primary" | "items">
const heading = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Page heading"}]}]}'
// The mock registers this factory-shaped definition outside the generated union.
const custom = (primary: unknown = {}, items?: unknown[]): Block => ({ id: "p5-block", type: "p5-required-block", enabled: true, primary, ...(items ? { items } : {}) }) as unknown as Block
const pageFor = (blocks: Block[], locale = "en") => ({
  _id: "pages:p5", pageType: "page", status: "draft", slug: "p5",
  content: { [locale]: { title: "Page", blocks } },
}) as unknown as Doc<"pages">
const normalized = (items: PrePublishChecklistItem[]) => items.map((item) => ({
  ...item, ...(item.params ? { params: Object.fromEntries(Object.entries(item.params).sort()) } : {}),
})).map((item) => JSON.stringify(item)).sort()
const signature = (item: PrePublishChecklistItem) => `${item.params?.fieldName}:${item.params?.variant ?? "text"}`

// Only the approved emitted-address byte delta is ignored by the old/new diff.
// The legacy walker above stays frozen; params, messages and rule differences do not.
const legacyAddress = (item: PrePublishChecklistItem): PrePublishChecklistItem => ({
  ...item, ...(item.field ? { field: item.field.replace(/\.\[/g, "[") } : {}),
})
// B281 (#245) approved deltas, each named: alt text is a warning, and an image
// blocker's message names its field. Everything else stays compared exactly.
const b281AltTextWarning = (item: PrePublishChecklistItem): PrePublishChecklistItem =>
  item.code === "missing_image_alt_text" ? { ...item, severity: "warning" } : item
// Required-fields unit (PR A): the grey placeholder image is a warning, never a
// blocker. The old image blocker becomes the `placeholder_image` warning with
// the same field and params; its message names the field.
const placeholderImageIsAWarning = (item: PrePublishChecklistItem): PrePublishChecklistItem =>
  item.code === "missing_required_block_field" && item.params?.variant === "image"
    ? {
        ...item, code: "placeholder_image", severity: "warning",
        message: `${item.locales![0].toUpperCase()} ${item.params.blockType} still shows the grey placeholder image in ${item.params.fieldName}.`,
      }
    : item
const legacyExpected = (item: PrePublishChecklistItem) =>
  placeholderImageIsAWarning(b281AltTextWarning(legacyAddress(item)))
// The checklist normalizes reference ids before reading them (#245).
const fakeDb = <T,>(get: T) => ({
  get, normalizeId: (_table: string, id: string) => id,
  // No module row: the optional modules are off.
  query: () => ({ withIndex: () => ({ take: async () => [] }) }),
})

async function compare(block: Block, locale = "en") {
  const before = JSON.stringify(block)
  const legacy: PrePublishChecklistItem[] = []
  const references = new Map<Id<"pages">, Set<string>>()
  inspectLegacyBlock(block, locale, legacy, references)
  const get = vi.fn<(_table: string, _id: string) => Promise<null>>(async () => null)
  const ctx = { db: fakeDb(get) } as unknown as QueryCtx
  const actual = await buildPrePublishChecklistWithReferences(ctx, pageFor([block], locale), { defaultLocale: locale, enabledLocales: [locale] })
  const current = [...actual.blockers, ...actual.warnings].filter((item) => item.field?.startsWith(`content.${locale}.blocks.`) && (
    item.code === "missing_required_block_field" || item.code === "missing_image_alt_text" ||
    item.code === "placeholder_image" ||
    (item.code === "broken_internal_link" && item.params?.variant === "missing_link_target")
  ))
  expect(get.mock.calls.map(([, id]) => id).sort()).toEqual([...references.keys()].sort())
  expect(JSON.stringify(block)).toBe(before)
  const oldRows = normalized(legacy.map(legacyExpected)), newRows = normalized(current)
  return {
    legacy, current,
    removed: legacy.filter((item) => !newRows.includes(normalized([legacyExpected(item)])[0])),
    added: current.filter((item) => !oldRows.includes(normalized([item])[0])),
  }
}

type Case = { name: string; definition: Definition; block: Block; removed?: string[]; added?: string[]; schemaValid?: boolean }
const paired = group({ caption: text().optional(), destination: link({ pairsWith: "caption" }) })
const optionalGroup = group({ extra: group({ body: richText({ contract: "basic" }), photo: image() }).optional() })
const nestedRow = group({
  body: richText({ contract: "basic" }), photo: image(), related: relation({ pageTypes: ["page"] }),
  caption: text().optional(), destination: link({ pairsWith: "caption" }),
})
const filledRow = { body: heading, photo: { url: "/real.png", alt: "Real image" }, related: { pageId: "pages:reference" }, caption: "Read", destination: { type: "external", url: "/read" } }
const enabledRow = group({ enabled: boolean({ default: true }), caption: text() })
const enabledOuterRow = group({ enabled: boolean({ default: true }), caption: text(), rows: list(enabledRow) })
// Owner 2026-12-06: omitted parts, both sides of links and one active row are required.
const cases: Case[] = [
  { name: "optional ancestor omitted", definition: { primary: optionalGroup }, block: custom(), removed: ["extra.photo:image"], added: ["extra.photo:image"] },
  { name: "optional ancestor partly filled activates its required children", definition: { primary: optionalGroup }, block: custom({ extra: { body: heading, photo: { url: PLACEHOLDER_IMAGE_URL } } }) },
  { name: "list below min", definition: { primary: group({}), items: list(group({ caption: text() }), { min: 2 }) }, block: custom({}, [{ caption: "One row" }]), added: ["items:text"] },
  { name: "disabled row does not satisfy list minimum", definition: { primary: group({}), items: list(group({ enabled: boolean({ default: true }), caption: text() }), { min: 2 }) }, block: custom({}, [{ enabled: true, caption: "Active" }, { enabled: false, caption: "" }]), removed: ["[1].caption:text"], added: ["items:text"], schemaValid: true },
  { name: "label-only link", definition: { primary: paired }, block: custom({ caption: "Read", destination: { type: "none" } }), added: ["destination:link_pair"] },
  { name: "destination-only link", definition: { primary: paired }, block: custom({ caption: "", destination: { type: "external", url: "/read" } }), added: ["destination:link_pair"] },
  { name: "optional empty link pair", definition: { primary: paired }, block: custom({ caption: "", destination: { type: "none" } }), added: ["destination:link_pair"] },
  { name: "whitespace-only URL with a label is an empty destination (M5)", definition: { primary: paired }, block: custom({ caption: "Read", destination: { type: "external", url: "   " } }), added: ["destination:link_pair"] },
  { name: "whitespace-only anchor with a label is an empty destination (M5)", definition: { primary: paired }, block: custom({ caption: "Read", destination: { type: "anchor", anchor: " " } }), added: ["destination:link_pair"] },
  { name: "required date/datetime empty follows the all-required-fields rule", definition: { primary: group({ date: date(), time: datetime() }) }, block: custom({ date: "", time: " " }), added: ["date:text", "time:text"] },
  { name: "required standalone link empty", definition: { primary: group({ target: link() }) }, block: custom({ target: { type: "none" } }), added: ["target:text"] },
  { name: "required placeholder image", definition: { primary: group({ photo: image() }) }, block: custom({ photo: { url: PLACEHOLDER_IMAGE_URL } }) },
  { name: "storage-backed image takes precedence over placeholder URL", definition: { primary: group({ photo: image() }) }, block: custom({ photo: { storageId: "storage:real", url: PLACEHOLDER_IMAGE_URL, alt: "Stored" } }) },
  { name: "image alt, missing internal target and reference reads", definition: { primary: group({ photo: image(), target: link(), related: relation({ pageTypes: ["page"] }) }) }, block: custom({ photo: { url: "/real.png", alt: "" }, target: { type: "internal" }, related: { pageId: "pages:reference" } }) },
  { name: "disabled outer row suppresses required descendants", definition: { primary: group({}), items: list(enabledOuterRow) }, block: custom({}, [{ enabled: false, caption: "", rows: [{ enabled: true, caption: "" }] }]), removed: ["[0].caption:text", "[0].rows[0].caption:text"], added: ["items:text"], schemaValid: true },
  { name: "disabled inner row suppresses its empty required caption", definition: { primary: group({}), items: list(enabledOuterRow) }, block: custom({}, [{ enabled: true, caption: "Outer", rows: [{ enabled: false, caption: "" }] }]), removed: ["[0].rows[0].caption:text"], added: ["[0].rows:text"], schemaValid: true },
  { name: "disabled outer sibling does not hide an enabled empty sibling", definition: { primary: group({}), items: list(enabledOuterRow) }, block: custom({}, [{ enabled: false, caption: "", rows: [] }, { enabled: true, caption: "", rows: [] }]), removed: ["[0].caption:text"], added: ["[1].rows:text"], schemaValid: true },
  { name: "disabled inner sibling does not hide an enabled empty sibling", definition: { primary: group({}), items: list(enabledOuterRow) }, block: custom({}, [{ enabled: true, caption: "Outer", rows: [{ enabled: false, caption: "" }, { enabled: true, caption: "" }] }]), removed: ["[0].rows[0].caption:text"], schemaValid: true },
  { name: "two list levels with group/image/link/relation rows", definition: { primary: group({}), items: list(group({ rows: list(nestedRow) })) }, block: custom({}, [{ rows: [filledRow, { ...filledRow, body: EMPTY_PM_DOC, photo: { url: PLACEHOLDER_IMAGE_URL }, related: {}, destination: { type: "none" } }] }]), added: ["[0].rows[1].destination:link_pair"] },
]

describe("P5 legacy/shared checklist equivalence table", () => {
  // In a site: the delivered blocks that the owner has not changed. This repository compares every block.
  if (!formulacmsBlockTypes.length) test.skip("no unchanged block of formulacms", () => {})
  test.each(formulacmsBlockTypes)("catalog sample %s is unchanged", async (type) => {
    const result = await compare(createSampleBlock(type))
    expect(normalized(result.current)).toEqual(normalized(result.legacy.map(legacyExpected)))
  })
  test.each([
    { name: "Page creator Hero specimen", fixture: specimen, added: ["eyebrowLink:link_pair", "[0].link:link_pair", "[1].link:link_pair"] },
    { name: "pre-change Hero specimen", fixture: oldSpecimen, added: [] },
  ])("$name changes only declared link pairs", blockProfile([specimen.type, oldSpecimen.type]), async ({ fixture, added }) => {
    const result = await compare(fixture as unknown as Block)
    expect(result.removed).toEqual([])
    expect(result.added.map(signature).sort()).toEqual(added.sort())
  })
  test.each(cases)("$name", async ({ definition, block, removed = [], added = [], schemaValid }) => {
    if (schemaValid) {
      expect(validate(definition.primary.validator, readBlock(block).primary, { throw: true })).toBe(true)
      expect(validate(definition.items!.validator, "items" in block ? block.items : undefined, { throw: true })).toBe(true)
    }
    definitions.set(block.type, definition)
    const result = await compare(block)
    expect(result.removed.map(signature).sort()).toEqual(removed.sort())
    expect(result.added.map(signature).sort()).toEqual(added.sort())
    for (const item of result.current) {
      expect(item.code).toMatch(/^(missing_required_block_field|missing_image_alt_text|placeholder_image|broken_internal_link)$/)
      expect(item.severity).toBe(
        item.code === "missing_image_alt_text" || item.code === "placeholder_image" ? "warning" : "blocker"
      )
      expect(item.locales).toEqual(["en"])
      if (item.code === "missing_required_block_field") expect(item.params).toMatchObject({ blockType: block.type, blockId: block.id, fieldName: expect.any(String) })
    }
  })
  test("the /setup Home page received by the editor retains the same block blockers", async () => {
    const owner = { subject: "p5-setup-owner", tokenIdentifier: "p5-setup-owner" }
    const t = convexTest({ schema, modules: import.meta.glob("./**/*.ts"), ownerIdentity: owner, publicationAuthority: "missing" })
    await t.withIdentity(owner).mutation(api.cms.settings.bootstrapInstallation, { siteName: "P5 setup", timezone: "UTC", defaultLocale: "en" })
    const config = await t.query(api.cms.settings.getSiteConfig, {})
    const home = await t.query(api.cms.pages.getPublicPageById, { id: config.homePageId!, locale: "en", languageVersion: config.languageVersion })
    if (!home || home.pageType !== "page" || !home.content.en) throw new Error("Missing setup Home")
    expect(home.content.en.blocks).toEqual([])
    for (const block of home.content.en.blocks) {
      const result = await compare(block)
      expect(normalized(result.current)).toEqual(normalized(result.legacy.map(legacyExpected)))
    }
  })
})

test.each(["en", "fr"])("%s specific internal-link problem wins within the same block occurrence", async (locale) => {
  const definition = { primary: group({ target: link() }) }
  definitions.set("p5-required-block", definition)
  const internal = custom({ target: { type: "internal" } })
  const { current } = await compare(internal, locale)
  expect(current).toEqual([{
    code: "broken_internal_link", severity: "blocker",
    message: `${locale.toUpperCase()} p5-required-block has an internal link without a target page.`,
    params: { variant: "missing_link_target", blockType: "p5-required-block" },
    field: `content.${locale}.blocks.p5-required-block.primary.target`, locales: [locale],
  }])
  // Type-based server addresses repeat across occurrences; priority must not
  // discard an independent required gap in a sibling of the same block type.
  const empty = { ...custom({ target: { type: "none" } }), id: "empty-sibling" }
  const ctx = { db: fakeDb(vi.fn(async () => null)) } as unknown as QueryCtx
  const result = await buildPrePublishChecklistWithReferences(ctx, pageFor([empty, internal], locale), { defaultLocale: locale, enabledLocales: [locale] })
  const fields = result.blockers.filter((item) => item.field?.endsWith(".primary.target"))
  expect(fields).toHaveLength(2)
  expect(fields.filter((item) => item.code === "missing_required_block_field")).toMatchObject([
    { params: { blockId: "empty-sibling", fieldName: "target" } },
  ])
  expect(fields.filter((item) => item.code === "broken_internal_link")).toHaveLength(1)
})

test.each(["en", "fr"])("%s nested list addresses use canonical bytes and resolve to dotted editor paths", async (locale) => {
  const { definition, block } = cases[cases.length - 1]
  definitions.set(block.type, definition)
  const { legacy, current } = await compare(block, locale)
  for (const old of legacy.filter((item) => item.code === "missing_required_block_field")) {
    const item = current.find((item) => item.params?.fieldName === old.params?.fieldName)!
    expect(item.field).toBe(old.field!.replace(/\.\[/g, "["))
    expect(item.params).toEqual(old.params)
  }
  for (const gap of blockFieldGaps(definition, block)) {
    const field = fieldPath(locale, block, gap.path)
    const target = resolveChecklistTarget({ code: "missing_required_block_field", severity: "blocker", message: "", field, locales: [locale], params: { blockType: block.type, blockId: block.id } }, (key) => key, "en", locale, "Field")
    expect(target.fieldPath).toBe(parseFieldPath(gap.path).join("."))
    const item = current.find((item) => parseFieldPath(item.field!.slice(`content.${locale}.blocks.${block.type}.`.length)).join(".") === target.fieldPath)!
    expect(item.field).toBe(field)
    expect(item.field).toBe(`content.${locale}.blocks.${block.type}.items[0].rows[1].${gap.path.split(".").at(-1)}`)
    expect(parseFieldPath(item.field!.slice(`content.${locale}.blocks.${block.type}.`.length))).toEqual(parseFieldPath(gap.path))
  }
})

test("Publish has no independent block required-field decision", () => {
  const source = readFileSync(new URL("./lib/publishing/checklist.ts", import.meta.url), "utf8")
  const start = source.indexOf("function inspectBlockForChecklist(")
  const end = source.indexOf("async function readTargetTitle(")
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  const walker = source.slice(start, end)
  expect(source).not.toContain("requiredBlockFieldGaps")
  expect(source).toMatch(/import\s*\{\s*blockFieldGaps,\s*fieldPath,\s*isOptionalField\s*\}\s*from\s*["']\.\.\/blocks\/requiredFields["']/)
  expect(walker).toContain("blockFieldGaps(def, readBlock(block))")
  expect(walker).not.toMatch(/isOptionalField\(|isPrimitiveValueEmpty\(|isRichTextEmpty\(|const required\b/)
  expect(source).not.toContain("function isOptionalField(")
  // Whole-file counts: a renamed second walker cannot hide outside the anchors.
  const count = (needle: string) => source.split(needle).length - 1
  expect(count("isOptionalField(")).toBe(1)
  expect(count("isPrimitiveValueEmpty(")).toBe(1)
  expect(count("isRichTextEmpty(")).toBe(0)
})


const addressCases: Array<{ dotted: string; bracket: string; legacy: string; definition: Definition; block: Block }> = [
  { dotted: "primary.title", bracket: "primary.title", legacy: "primary.title", definition: { primary: group({ title: text() }) }, block: custom({ title: "" }) },
  { dotted: "primary.buttons.0.label", bracket: "primary.buttons[0].label", legacy: "primary.buttons.[0].label", definition: { primary: group({ buttons: list(group({ label: text() })) }) }, block: custom({ buttons: [{ label: "" }] }) },
  { dotted: "primary.cards.0.rows.1.body", bracket: "primary.cards[0].rows[1].body", legacy: "primary.cards.[0].rows[1].body", definition: { primary: group({ cards: list(group({ rows: list(group({ body: text() })) })) }) }, block: custom({ cards: [{ rows: [{ body: "Live" }, { body: "" }] }] }) },
  { dotted: "items.0.caption", bracket: "items[0].caption", legacy: "items.[0].caption", definition: { primary: group({}), items: list(group({ caption: text() })) }, block: custom({}, [{ caption: "" }]) },
  { dotted: "items.0.rows.1.body", bracket: "items[0].rows[1].body", legacy: "items.[0].rows[1].body", definition: { primary: group({}), items: list(group({ rows: list(group({ body: text() })) })) }, block: custom({}, [{ rows: [{ body: "Live" }, { body: "" }] }]) },
]

describe.each(["en", "fr"])("Fix4 canonical emitted addresses %s", (locale) => {
  test.each(addressCases)("$bracket has exact common bytes and reads all three spellings", async ({ dotted, bracket, legacy, definition, block }) => {
    definitions.set(block.type, definition)
    expect(validate(definition.primary.validator, readBlock(block).primary, { throw: true })).toBe(true)
    if (definition.items) expect(validate(definition.items.validator, "items" in block ? block.items : undefined, { throw: true })).toBe(true)
    const result = await compare(block, locale)
    expect(result.added).toEqual([])
    expect(result.removed).toEqual([])
    expect(result.current).toHaveLength(1)
    const literal = `content.${locale}.blocks.p5-required-block.${bracket}`
    expect(result.current[0].field).toBe(literal)
    expect(fieldPath(locale, block, dotted)).toBe(literal)
    expect(blockFieldGaps(definition, block).map(({ path }) => path)).toEqual([dotted])
    for (const spelling of [dotted, bracket, legacy]) {
      expect(parseFieldPath(spelling)).toEqual(dotted.split("."))
      expect(fieldPath(locale, block, spelling)).toBe(literal)
      const target = resolveChecklistTarget({ ...result.current[0], field: `content.${locale}.blocks.p5-required-block.${spelling}` }, (key) => key, "en", locale, "Field")
      expect(target.fieldPath).toBe(dotted)
    }
  })
})

test.each(["en", "fr"])("Fix4 %s nested internal-target specificity preserves independent sibling gaps", async (locale) => {
  const definition = { primary: group({}), items: list(group({ rows: list(group({ target: link() })) })) }
  definitions.set("p5-required-block", definition)
  const internal = custom({}, [{ rows: [{ target: { type: "external", url: "/live" } }, { target: { type: "internal" } }] }])
  const literal = `content.${locale}.blocks.p5-required-block.items[0].rows[1].target`
  const result = await compare(internal, locale)
  expect(result.current).toHaveLength(1)
  expect(result.current[0]).toMatchObject({ code: "broken_internal_link", field: literal })
  const empty = { ...custom({}, [{ rows: [{ target: { type: "external", url: "/live" } }, { target: { type: "none" } }] }]), id: "nested-empty-sibling" }
  const ctx = { db: fakeDb(vi.fn(async () => null)) } as unknown as QueryCtx
  const checklist = await buildPrePublishChecklistWithReferences(ctx, pageFor([empty, internal], locale), { defaultLocale: locale, enabledLocales: [locale] })
  const issues = checklist.blockers.filter(({ field }) => field === literal)
  expect(issues).toHaveLength(2)
  expect(issues.filter(({ code }) => code === "broken_internal_link")).toHaveLength(1)
  expect(issues.filter(({ code }) => code === "missing_required_block_field")).toMatchObject([{ params: { blockId: empty.id, fieldName: "[0].rows[1].target" } }])
})
