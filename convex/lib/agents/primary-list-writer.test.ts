import { describe, expect, test, vi } from "vitest"
import { v } from "convex/values"
import { validate } from "convex-helpers/validators"
import { installedBlockDefs, installedBlockValidator, blockDefs, activeBlockTypes, readInstalledBlockDefinition, INSTALLED_BLOCK_TYPES, type InstalledBlockType, type Primitive } from "../blocks"
import { fixtureFormType as FORM, fixtureHeroType as HERO, fixtureOfferType as OFFER, fixtureProseType as PROSE } from "@/test-utils/fixture-blocks"
import * as requiredFields from "../blocks/requiredFields"
import { blockFieldGaps, blockOutputShape } from "../blocks/requiredFields"
import { writeUnitResult } from "../../cms/aiJobs"
import { button } from "../blocks/fields"
import { boolean, date, group, image, link, list, number, relation, richText, select, text } from "../blocks/primitives"
import {
  assertWriterBlockType,
  assembleBlock,
  assemblePageCreatorBlock,
  assembleCompletePageCreatorBlock,
  buildPageFillGenerationInput,
  buildBlockGenerationInput,
  buildPageCreatorFieldInstructions,
  buildOutlineInstructions,
  assembleOutline,
  creatorTag,
  fullSentinelOutput,
  pageCreatorBlockTypes,
  pageCreatorEstimateGapFields,
  withinWriterListLevels,
  writableGaps,
  writeBlockWithOneRepair,
} from "./contentWriterContract"

// These tests install complete synthetic descriptors on a test block; keep their real schema live.
vi.mock("../blocks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../blocks")>()
  const { v } = await import("convex/values")
  const { withBlockOccurrencePresentation } = await import("../blocks/occurrencePresentation")
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const blocks = withFixtureBlocks(actual, { definitions: ALL_FIXTURE_BLOCK_DEFS, hero: true })
  return {
    ...blocks,
    get installedBlockValidator() {
      return v.union(...blocks.INSTALLED_BLOCK_TYPES.map((type) =>
        withBlockOccurrencePresentation<unknown, Record<string, import("convex/values").GenericValidator>>(
          blocks.installedBlockDefs[type].validator
        )
      ))
    },
  }
})

const testType = PROSE

function withSyntheticLists<T>(run: (primary: ReturnType<typeof makePrimary>) => T): T {
  const previousBlock = blockDefs[testType]
  const previousInstalled = installedBlockDefs[testType]
  const primary = makePrimary()
  const synthetic = {
    ...previousInstalled,
    primary,
    validator: v.object({ ...previousInstalled.validator.fields, primary: primary.validator }),
    aiHint: {
      ...previousInstalled.aiHint,
      fields: "Write the section's scalar content.",
    },
  }
  Reflect.set(blockDefs, testType, synthetic)
  Reflect.set(installedBlockDefs, testType, synthetic)
  try {
    return run(primary)
  } finally {
    Reflect.set(blockDefs, testType, previousBlock)
    Reflect.set(installedBlockDefs, testType, previousInstalled)
  }
}

function makePrimary() {
  return group({
    headline: richText({ contract: "title", heading: { role: "blockTitle" } }),
    cards: list(
      group({
        id: text({ editorial: false }),
        cardName: richText({ contract: "title", heading: { role: "itemTitle" } }),
        body: richText({ contract: "inline" }),
        questions: list(
          group({ question: text(), answer: richText({ contract: "inline" }) }),
          { max: 2, min: 1 }
        ),
        image: image(),
        destination: link(),
        relatedPage: relation({ pageTypes: ["page"] }),
        style: select({ options: ["plain", "featured"], default: "plain" }),
        identity: text({ editorial: false }),
        action: button,
      }),
      { max: 2, min: 1 }
    ),
    benefits: list(group({ label: text() }), { max: 2, min: 1 }),
    steps: list(group({ description: text() }), { max: 2 }),
  })
}

function withEditorialValidationLists<T>(run: (primary: ReturnType<typeof makeEditorialValidationPrimary>) => T): T {
  const previousBlock = blockDefs[testType]
  const previousInstalled = installedBlockDefs[testType]
  const primary = makeEditorialValidationPrimary()
  const synthetic = {
    ...previousInstalled,
    primary,
    validator: v.object({ ...previousInstalled.validator.fields, primary: primary.validator }),
    aiHint: {
      ...previousInstalled.aiHint,
      fields: "Write the section's scalar content.",
    },
  }
  Reflect.set(blockDefs, testType, synthetic)
  Reflect.set(installedBlockDefs, testType, synthetic)
  try {
    return run(primary)
  } finally {
    Reflect.set(blockDefs, testType, previousBlock)
    Reflect.set(installedBlockDefs, testType, previousInstalled)
  }
}

function makeEditorialValidationPrimary() {
  const editorialLeaves = () => ({
    plainText: text(),
    titleText: richText({ contract: "title", heading: { role: "itemTitle" } }),
    inlineText: richText({ contract: "inline" }),
    basicText: richText({ contract: "basic" }),
    fullText: richText({ contract: "full" }),
  })
  return group({
    depthOne: list(group(editorialLeaves()), { max: 2, min: 1 }),
    depthTwo: list(
      group({ nested: list(group(editorialLeaves()), { max: 2, min: 1 }) }),
      { max: 2, min: 1 }
    ),
  })
}

describe("primary-list content writer", () => {
  test.each(["content", "editorial"] as const)("restores the live genuine schema after the %s fixture", (kind) => {
    const previousBlock = blockDefs[testType]
    const previousInstalled = installedBlockDefs[testType]
    const originalValue = {
      id: "original-schema-control", type: testType, enabled: true,
      primary: structuredClone(previousInstalled.primary.default),
    }
    expect(validate(installedBlockValidator, originalValue)).toBe(true)
    let syntheticValue: unknown
    const withFixture = kind === "content" ? withSyntheticLists : withEditorialValidationLists
    withFixture(() => {
      syntheticValue = assemblePageCreatorBlock(testType, "no list labels").block
      expect(validate(installedBlockValidator, syntheticValue)).toBe(true)
      expect(validate(installedBlockValidator, { ...originalValue, primary: null })).toBe(false)
      expect(validate(installedBlockValidator, originalValue)).toBe(false)
      expect(validate(previousInstalled.validator, syntheticValue)).toBe(false)
    })
    expect(blockDefs[testType]).toBe(previousBlock)
    expect(installedBlockDefs[testType]).toBe(previousInstalled)
    expect(validate(installedBlockValidator, originalValue)).toBe(true)
    expect(validate(installedBlockValidator, syntheticValue)).toBe(false)
  })

  test("Writing and page fill prompts read the definition, not the aiHint field text", () => {
    withSyntheticLists(() => {
      const generated = buildBlockGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief: {brief}",
        language: "English",
        blockType: testType,
        brief: "A useful section",
      })
      const pageFill = buildPageFillGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief: {brief}",
        language: "English",
        blockType: testType,
        pageBrief: "A page about useful sections",
        purpose: "Explain the product",
      })
      for (const prompt of [generated.prompt, pageFill.prompt]) {
        expect(prompt).not.toContain("Write the section's scalar content.")
        for (const path of ["primary.cards[].cardName", "primary.benefits[].label", "primary.steps[].description", "primary.cards[].questions[].question"])
          expect(prompt).toContain(`[${path}]`)
        expect(prompt).not.toContain("[primary.cards]")
        expect(prompt).not.toContain("destination")
        expect(prompt).not.toContain("identity")
      }
    })
  })

  test("a model that returns no tags refuses with the required list fields named", () => {
    withSyntheticLists((primary) => {
      const before = structuredClone(primary.default)
      expect(() => assembleBlock(testType, "no list labels")).toThrow("AI_JOB_REQUIRED_FIELDS_MISSING")
      expect(primary.default).toEqual(before)
    })
  })
})


test("Page creator admits custom definition fields at both list levels and keeps non-writable defaults", () => {
  withSyntheticLists(() => {
    const raw = [
      "[primary.headline]Custom heading[/primary.headline]",
      '[primary.cards[].cardName]["Card"][/primary.cards[].cardName]',
      '[primary.cards[].body]["Body"][/primary.cards[].body]',
      '[primary.cards[].questions[].question][["Question"]][/primary.cards[].questions[].question]',
      '[primary.cards[].questions[].answer][["Answer"]][/primary.cards[].questions[].answer]',
      '[primary.benefits[].label]["Benefit"][/primary.benefits[].label]',
      '[primary.steps[].description]["Step"][/primary.steps[].description]',
    ].join("\n")
    const parsed = assemblePageCreatorBlock(testType, raw)
    expect(parsed.parseGaps).toEqual([])
    const primary = parsed.block.primary as unknown as Record<string, unknown>
    const card = (primary.cards as Record<string, unknown>[])[0]!
    expect(card.destination).toEqual({ type: "none" })
    expect(card.identity).toBe("")
    expect(card.id).toBe("")
    expect(typeof card.itemId).toBe("string")
    expect(card.image).toMatchObject({ url: "/block-placeholders/placeholder.png" })
    expect(card.questions).toMatchObject([{ question: "Question" }])
    expect(validate(installedBlockValidator, parsed.block)).toBe(true)
  })
})


test("P2 repair class guard: concrete nested minimum-list gaps use schema paths once", () => {
  withSyntheticLists(() => {
    const parsed = assemblePageCreatorBlock(testType, [
      "[primary.headline]Custom heading[/primary.headline]",
      '[primary.cards[].cardName]["Card"][/primary.cards[].cardName]',
      '[primary.cards[].body]["Body"][/primary.cards[].body]',
      '[primary.cards[].questions[].question][[]][/primary.cards[].questions[].question]',
      '[primary.cards[].questions[].answer][[]][/primary.cards[].questions[].answer]',
      '[primary.benefits[].label]["Benefit"][/primary.benefits[].label]',
      '[primary.steps[].description]["Step"][/primary.steps[].description]',
    ].join("\n"))
    expect(parsed.parseGaps).toEqual([{ code: "parse_gap", field: "primary.cards[].questions" }])
    const first = writeUnitResult({}, parsed.block, parsed.parseGaps)
    expect(first.state).toBe("waiting")
    expect(first.repair).toMatchObject({ attempt: 1, gaps: expect.arrayContaining([
      { code: "required_empty", field: "primary.cards.0.questions" },
    ]) })
    const second = writeUnitResult(first, parsed.block, parsed.parseGaps)
    expect(second.state).toBe("saved")
    expect(second.repair?.attempt).toBe(1)
  })
})


test("synthetic malformed and misaligned list columns name fields for repair", () => {
  withSyntheticLists(() => {
    const parsed = assemblePageCreatorBlock(testType, [
      "[primary.headline]Benefits[/primary.headline]",
      '[primary.cards[].cardName]["One", "Two"][/primary.cards[].cardName]',
      '[primary.cards[].body]["One body"][/primary.cards[].body]',
      '[primary.benefits[].label]not JSON[/primary.benefits[].label]',
    ].join("\n"))
    expect(parsed.parseGaps).toContainEqual({ code: "parse_gap", field: "primary.cards" })
    expect(parsed.parseGaps).toContainEqual({ code: "parse_gap", field: "primary.cards[].body" })
    expect(parsed.parseGaps).toContainEqual({ code: "parse_gap", field: "primary.benefits[].label" })
  })
})

describe("Writing and Page creator stored field parity", () => {
  test.each([false, true])("same writable configuration (synthetic=%s)", (synthetic) => {
    const previous = installedBlockDefs[testType]
    const previousBlock = blockDefs[testType]
    if (synthetic) {
      const primary = group({ heading: text(), body: richText({ contract: "basic" }) })
      const descriptor = { ...previous, primary, validator: v.object({ ...previous.validator.fields, primary: primary.validator }) }
      Reflect.set(installedBlockDefs, testType, descriptor)
      Reflect.set(blockDefs, testType, descriptor)
    }
    try {
      const shape = blockOutputShape(installedBlockDefs[testType]).filter((field) => field.writable)
      const raw = shape.map((field) => `[${field.path}]Useful **copy** with [brackets].\n\nMore copy.[/${field.path}]`).join("\n")
      const writing = assembleBlock(testType, raw)
      const creator = assemblePageCreatorBlock(testType, raw)
      expect(creator.parseGaps).toEqual([])
      // The long text writes its section heading and body; the synthetic one a heading and a basic body.
      expect(shape.length).toBe(2)
      const read = (value: unknown, path: string) => path.split(".").reduce((bag, key) => (bag as Record<string, unknown>)[key], value)
      for (const field of shape) expect(read(creator.block, field.path), field.path).toEqual(read(writing, field.path))
    } finally {
      Reflect.set(installedBlockDefs, testType, previous)
      Reflect.set(blockDefs, testType, previousBlock)
    }
  })
})


// Reuse the existing synthetic-registry harness: real descriptor validators,
// assembler, shared repair transition and writer; no library-internal cases.
function withCreatorDefinition<T>(primary: Primitive, items: Primitive | undefined, run: () => T): T {
  const previous = installedBlockDefs[testType]
  const previousBlock = blockDefs[testType]
  const descriptor = {
    ...previous, primary, items,
    validator: v.object({ ...previous.validator.fields, primary: primary.validator,
      ...(items ? { items: items.validator } : {}) }),
  }
  Reflect.set(installedBlockDefs, testType, descriptor)
  Reflect.set(blockDefs, testType, descriptor)
  try { return run() } finally {
    Reflect.set(installedBlockDefs, testType, previous)
    Reflect.set(blockDefs, testType, previousBlock)
  }
}

describe("R3 list bounds class guard", () => {
  const cases = ["primary", "items", "nested"].flatMap((root) =>
    ["group", "text", "richText"].flatMap((kind) => [1, 2].flatMap((min) =>
      [undefined, 0, 1, 2, 3].map((count) => ({ root, kind, min, count })))))
  test.each(cases)("$root $kind min=$min rows=$count", ({ root, kind, min, count }) => {
    const leaf = kind === "richText" ? richText({ contract: "basic" }) : text()
    const bounded = list(kind === "group" ? group({ label: leaf }) : leaf, { min, max: 2 })
    const primary = group({ heading: text(), ...(root === "primary" ? { entries: bounded } : root === "nested" ? { outer: list(group({ title: text(), entries: bounded }), { min: 1, max: 2 }) } : {}) })
    const path = root === "items" ? "items" : root === "nested" ? "primary.outer[].entries" : "primary.entries"
    const tagPath = `${path}[]${kind === "group" ? ".label" : ""}`
    withCreatorDefinition(primary, root === "items" ? bounded : undefined, () => {
      const prompt = buildPageCreatorFieldInstructions(testType)
      expect(prompt).toContain(`${path}: ${Math.max(1, min)}–2 rows (maximum 2)`)
      expect(prompt).toContain(`[${tagPath}]`)
      if (kind === "group") expect(prompt).not.toContain(`[${path}]`)
      const rows = Array.from({ length: count ?? 0 }, (_, i) => ["First", "Second", "Third"][i]!)
      const raw = [creatorTag("primary.heading", "Heading"),
        ...(root === "nested" ? [creatorTag("primary.outer[].title", ["Outer"])] : []),
        ...(count === undefined ? [] : [creatorTag(tagPath, root === "nested" ? [rows] : rows)]),
      ].join("\n")
      const parsed = assemblePageCreatorBlock(testType, raw)
      const transition = writeUnitResult({}, parsed.block, parsed.parseGaps)
      const concrete = path.replace(/\[\]/g, ".0")
      const built = concrete.split(".").reduce((value, key) => (value as Record<string, unknown>)[key], parsed.block as unknown) as unknown[]
      expect(built).toHaveLength(Math.min(count ?? 0, 2))
      if (count === 3) expect(JSON.stringify(built)).not.toContain("Third")
      const invalid = (count ?? 0) < Math.max(1, min) || count === 3
      expect(transition.state).toBe(invalid ? "waiting" : "saved")
      if (invalid) expect(() => assembleCompletePageCreatorBlock(testType, raw)).toThrow("INVALID_OUTPUT")
      else expect(assembleCompletePageCreatorBlock(testType, raw).type).toBe(testType)
      if (count === 3) expect(transition.repair?.gaps).toContainEqual({ code: "list_overflow", field: path === "primary.outer[].entries" ? "primary.outer.0.entries" : path })
      if ((count ?? 0) < Math.max(1, min)) expect(transition.repair?.gaps).toContainEqual({ code: "required_empty", field: path === "primary.outer[].entries" ? "primary.outer.0.entries" : path })
      const second = writeUnitResult(transition, parsed.block, parsed.parseGaps)
      expect(second.state).toBe("saved")
      expect(second.repair?.attempt ?? 0).toBe(invalid ? 1 : 0)
      if (invalid) {
        const good = assemblePageCreatorBlock(testType, [creatorTag("primary.heading", "Heading"),
          ...(root === "nested" ? [creatorTag("primary.outer[].title", ["Outer"])] : []),
          creatorTag(tagPath, root === "nested" ? [["First", "Second"]] : ["First", "Second"]),
        ].join("\n"))
        expect(writeUnitResult(transition, good.block, good.parseGaps).repair).toEqual({ attempt: 1, gaps: [] })
      }
    })
  })
})

// Owner 2026-12-06: storage-optional fields are required editorial content; lists need rows.
describe("2026-12-06: optional-storage ancestor required-content guard", () => {
  const cases = ["group", "list"].flatMap((container) => ["root", "row", "nested-row"].flatMap((level) =>
    ["text", "richText"].flatMap((kind) => ["omitted", "empty", "partial", "complete", ...(container === "list" ? ["zero"] : [])].map((state) => ({ container, level, kind, state })))))
  test.each(cases)("$container $level $kind $state", ({ container, level, kind, state }) => {
    const leaf = () => kind === "richText" ? richText({ contract: "basic" }) : text()
    const fields = group({ copy: leaf(), sibling: leaf(), flag: boolean({ default: false }), size: number({ default: 0 }), style: select({ options: ["plain", "featured"], default: "plain" }) })
    const optional = container === "group" ? fields.optional() : list(fields, { min: 2, max: 2 }).optional()
    const inner = group({ title: text(), extra: optional })
    const primary = level === "root" ? group({ heading: text(), extra: optional }) : group({ heading: text(), rows: list(level === "row" ? inner : group({ title: text(), children: list(inner, { min: 1, max: 2 }) }), { min: 1, max: 2 }) })
    const base = level === "root" ? "primary.extra" : level === "row" ? "primary.rows[].extra" : "primary.rows[].children[].extra"
    const path = `${base}${container === "list" ? "[]" : ""}`
    const nest = (value: string) => {
      let result: unknown = state === "zero" ? [] : container === "list" ? [value, value] : value
      for (let i = 0; i < (level === "root" ? 0 : level === "row" ? 1 : 2); i++) result = [result]
      return result
    }
    withCreatorDefinition(primary, undefined, () => {
      const raw = [creatorTag("primary.heading", "Heading"),
        ...(level !== "root" ? [creatorTag("primary.rows[].title", ["Outer"])] : []),
        ...(level === "nested-row" ? [creatorTag("primary.rows[].children[].title", [["Inner"]])] : []),
        ...(state === "omitted" ? [] : [creatorTag(`${path}.copy`, nest(state === "empty" ? "" : "Copy"))]),
        ...(state === "complete" ? [creatorTag(`${path}.sibling`, nest("Sibling"))] : []),
      ].join("\n")
      const parsed = assemblePageCreatorBlock(testType, raw)
      const result = writeUnitResult({}, parsed.block, parsed.parseGaps)
      // An explicitly used list has active rows; omitted/zero-row lists do not.
      const expectedGap = state !== "complete"
      expect(result.state).toBe(expectedGap ? "waiting" : "saved")
      if (expectedGap) expect(result.repair?.gaps.length).toBeGreaterThan(0)
      else expect(result.repair).toBeUndefined()
      if (state === "empty" || state === "partial") {
        const concrete = path.replace(/\[\]/g, ".0")
        expect(result.repair?.gaps).toContainEqual({ code: "required_empty", field: `${concrete}.sibling` })
        if (state === "empty") expect(result.repair?.gaps).toContainEqual({ code: "required_empty", field: `${concrete}.copy` })
      }
      if (state === "omitted" && level === "root" && container === "group") expect(parsed.block.primary).not.toHaveProperty("extra")
      expect(validate(installedBlockValidator, parsed.block)).toBe(true)
      expect(buildPageCreatorFieldInstructions(testType)).toContain("Fill every editorial text field")
    })
  })
})

const body = () => richText({ contract: "inline" })
const page = () => relation({ pageTypes: ["page"] })
const defaults = {
  boolean: () => boolean({ default: false }),
  number: () => number({ default: 0 }),
  select: () => select({ options: ["plain", "featured"], default: "plain" }),
} as const
// The rule: every answer the prompt permits must be acceptable; it is checked
// on the fullest answer. Verdicts below are written by hand from that rule.
// A5 owner-made definitions, the R2 fixtures above, and (below) every shipped type.
// Owner 2026-12-06: AI proposals may leave destinations for the owner before Publish.
const OWNER_MADE: { name: string; primary: () => Primitive; offered: boolean }[] = [
  { name: "top-level required relation", primary: () => group({ body: body(), page: page() }), offered: true },
  { name: "standalone required link", primary: () => group({ body: body(), destination: link() }), offered: true },
  { name: "required date", primary: () => group({ body: body(), when: date() }), offered: false },
  { name: "required non-editorial text", primary: () => group({ body: body(), code: text({ editorial: false }) }), offered: true },
  { name: "list(button, { min: 1 })", primary: () => group({ body: body(), ctas: list(button, { min: 1 }) }), offered: true },
  { name: "min 0 list of writable text plus a required relation", primary: () => group({ body: body(), cards: list(group({ label: text(), page: page() }), { max: 3 }) }), offered: true },
  { name: "list(group({ label: text() }), { min: 1 })", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 1 }) }), offered: true },
  { name: "the mixed-leaf writer fixture", primary: makePrimary, offered: true },
  { name: "the editorial validation fixture", primary: makeEditorialValidationPrimary, offered: true },
  // fix5 review P2 (the reviewer's definition) and its siblings: an optional
  // group with no writable leaf is never filled, so it stays absent and its
  // structural default (false, zero, a selected option) activates nothing.
  ...(Object.keys(defaults) as (keyof typeof defaults)[]).flatMap((kind) => [
    { name: `optional group of a relation plus a ${kind} default, top level`, primary: () => group({ body: text(), related: group({ page: page(), flag: defaults[kind]() }).optional() }), offered: true },
    { name: `optional group of a relation plus a ${kind} default, in list rows`, primary: () => group({ body: text(), rows: list(group({ title: text(), related: group({ page: page(), flag: defaults[kind]() }).optional() }), { min: 1, max: 3 }) }), offered: true },
  ]),
  // C3 / F4: the prompt permits writing the label, which activates the group;
  // that answer leaves the required relation empty, so the block is not offered.
  { name: "cta: group({ label: text(), page: relation() }).optional() (optional part the writer cannot complete: never written, block offered)", primary: () => group({ body: body(), cta: group({ label: text(), page: page() }).optional() }), offered: true },
  { name: "optional cta of writable text plus a required relation, in list rows", primary: () => group({ body: body(), rows: list(group({ title: text(), cta: group({ label: text(), page: page() }).optional() }), { min: 1, max: 3 }) }), offered: true },
  { name: "optional cta of writable text plus a required relation, under an unreached required group", primary: () => group({ body: body(), outer: group({ cta: group({ label: text(), page: page() }).optional() }) }), offered: true },
  { name: "optional group of a relation plus a boolean default, under an unreached required group", primary: () => group({ body: text(), outer: group({ related: group({ page: page(), flag: boolean({ default: false }) }).optional() }) }), offered: true },
  // An optional part with a required image, link or pair label is never written, so the block is offered.
  { name: "optional group of writable text plus a required image", primary: () => group({ body: body(), card: group({ label: text(), picture: image() }).optional() }), offered: true },
  { name: "optional group of writable text plus a required link", primary: () => group({ body: body(), card: group({ label: text(), target: link() }).optional() }), offered: true },
  { name: "min 0 list of a button (label paired with a link)", primary: () => group({ body: body(), ctas: list(button, { max: 2 }) }), offered: true },
  // 2026-12-06: a required row cannot be formed without any writable row leaf.
  { name: "optional-storage part holding required relation-only rows", primary: () => group({ body: body(), panel: group({ title: text(), rows: list(group({ page: page() }), { min: 1, max: 2 }) }).optional() }), offered: false },
  { name: "required list with writable row text permits an unresolved relation", primary: () => group({ body: body(), rows: list(group({ title: text(), page: page() }), { min: 1, max: 2 }) }), offered: true },
  // F3: the assembler keeps at most 24 rows, so min 25 is never met.
  { name: "list with min 25 (above the 24-row cap)", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 25, max: 30 }) }), offered: false },
  { name: "list with min 24 (at the cap)", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 24, max: 30 }) }), offered: true },
  // 2026-12-19: block types may nest lists deeper and allow more rows; the writer keeps 2 levels and 24 rows.
  { name: "menu list three levels deep (beyond the writer's 2 list levels)", primary: () => menuTree(), offered: false },
  { name: "logo wall declared for 40 rows (the writer writes at most 24)", primary: () => logoWall(), offered: true },
]

function menuTree() {
  return group({ body: body(), sections: list(group({ title: text(), groups: list(group({ title: text(),
    links: list(group({ label: text() }), { min: 1, max: 8 }) }), { min: 1, max: 4 }) }), { min: 1, max: 4 }) })
}
function logoWall() {
  return group({ body: body(), logos: list(group({ label: text() }), { min: 1, max: 40 }) })
}

// F5: generated cases. {optional, required} group × leaf × position.
const LEAVES = {
  "writable leaf": () => text(),
  "defaulted unwritable leaf": () => boolean({ default: false }),
  "required unwritable leaf": () => page(),
} as const
const POSITIONS = {
  "top level": (inner: Primitive) => group({ body: body(), g: inner }),
  "inside a list row": (inner: Primitive) => group({ body: body(), rows: list(group({ title: text(), g: inner }), { min: 1, max: 3 }) }),
  "under an unreached required group": (inner: Primitive) => group({ body: body(), outer: group({ g: inner }) }),
} as const
// Optional: a group without a writable leaf is never filled and stays absent;
// with one, the fullest answer fills it. Destinations stay unresolved until Publish.
const VERDICT: Record<"optional" | "required", Record<keyof typeof LEAVES, boolean>> = {
  optional: { "writable leaf": true, "defaulted unwritable leaf": true, "required unwritable leaf": true },
  required: { "writable leaf": true, "defaulted unwritable leaf": true, "required unwritable leaf": true },
}
const GENERATED = (["optional", "required"] as const).flatMap((container) =>
  (Object.keys(LEAVES) as (keyof typeof LEAVES)[]).flatMap((leaf) =>
    (Object.keys(POSITIONS) as (keyof typeof POSITIONS)[]).map((position) => ({
      name: `${container} group, ${leaf}, ${position}`,
      primary: () => {
        const inner = group({ leaf: LEAVES[leaf]() })
        return POSITIONS[position](container === "optional" ? inner.optional() : inner)
      },
      offered: VERDICT[container][leaf],
    }))))

/** The production check Accept and the repair run on one assembled answer. */
function acceptsFullestAnswer(type: InstalledBlockType): boolean {
  const parsed = assemblePageCreatorBlock(type, fullSentinelOutput(type))
  return parsed.parseGaps.length === 0 &&
    writableGaps(type, parsed).length === 0 &&
    blockFieldGaps(readInstalledBlockDefinition(type), parsed.block).every((gap) =>
      gap.code === "placeholder_image" || gap.code === "placeholder_icon" || ["link", "relation"].includes(gap.kind) ||
      blockOutputShape(readInstalledBlockDefinition(type)).some((field) =>
        field.path === gap.path && !field.writable && ["text", "richText"].includes(field.kind)) ||
      (gap.kind === "list" && blockOutputShape(readInstalledBlockDefinition(type)).some((field) =>
        field.kind === "link" && field.path.startsWith(`${gap.path}[]`))))
}

describe("2026-12-06: AI fills text inside storage-optional groups and Publish waits for destinations", () => {
  test("the instructions include the label and the proposal saves with an unresolved relation", () => {
    const primary = group({ body: body(), cta: group({ label: text(), page: page() }).optional(), note: text().optional() })
    withCreatorDefinition(primary, undefined, () => {
      const shape = blockOutputShape(readInstalledBlockDefinition(testType))
      expect(shape.filter((field) => field.writable).map((field) => field.path)).toEqual(["primary.body", "primary.cta.label", "primary.note"])
      expect(shape.find((field) => field.path === "primary.cta.label")).toMatchObject({ required: true, writable: true })
      const instructions = buildPageCreatorFieldInstructions(testType)
      expect(instructions).toContain("[primary.body]")
      expect(instructions).toContain("primary.cta.label")
      expect(pageCreatorBlockTypes([], { form: true })).toContain(testType)
      const parsed = assemblePageCreatorBlock(testType, fullSentinelOutput(testType))
      expect(parsed.parseGaps).toEqual([])
      expect(parsed.block.primary).toHaveProperty("cta.label", "x")
      expect(blockFieldGaps(readInstalledBlockDefinition(testType), parsed.block)).toContainEqual(expect.objectContaining({ kind: "relation" }))
      expect(writeUnitResult({}, parsed.block, parsed.parseGaps)).toMatchObject({ state: "saved" })
      // The label is now writable; a duplicate tag is refused at that field.
      expect(assemblePageCreatorBlock(testType, `${fullSentinelOutput(testType)}\n[primary.cta.label]x[/primary.cta.label]`).parseGaps)
        .toContainEqual({ code: "parse_gap", field: "primary.cta.label" })
    })
  })

  test("a defaulted boolean beside an unwritable relation does not empty a part", () => {
    const primary = group({ body: body(), card: group({ label: text(), flag: boolean({ default: false }) }).optional() })
    withCreatorDefinition(primary, undefined, () => {
      expect(blockOutputShape(readInstalledBlockDefinition(testType)).find((field) => field.path === "primary.card.label")?.writable).toBe(true)
    })
  })

  test("2026-12-06: an unresolved relation does not hide a proposal type", () => {
    withCreatorDefinition(group({ body: body(), page: page() }), undefined, () => {
      expect(pageCreatorBlockTypes([], { form: true })).toContain(testType)
    })
  })
})

describe("Page creator offers only blocks its writer can complete", () => {
  test.each([...OWNER_MADE, ...GENERATED])("$name: offered=$offered in the catalog, prompt and outline", ({ primary, offered }) => {
    withCreatorDefinition(primary(), undefined, () => {
      expect(pageCreatorBlockTypes([], { form: true }).includes(testType)).toBe(offered)
      // The hand editor's list is unchanged.
      expect(activeBlockTypes([])).toContain(testType)
      expect(buildOutlineInstructions(pageCreatorBlockTypes([], { form: true })).includes(`- ${testType} — `)).toBe(offered)
      const outline = assembleOutline(
        `[title]A page[/title]\n[outline]\n- ${HERO} | Opening\n- ${testType} | Details\n[/outline]`,
        pageCreatorBlockTypes([], { form: true })
      )
      expect(outline.outline.map((row) => row.type)).toEqual(offered ? [HERO, testType] : [HERO])
      // An offered block's fullest answer saves with no repair.
      if (offered) {
        const parsed = assemblePageCreatorBlock(testType, fullSentinelOutput(testType))
        expect(writeUnitResult({}, parsed.block, parsed.parseGaps)).toMatchObject({ state: "saved" })
      }
    })
  })

  test("every installed type is offered; archived ones are not", () => {
    expect(pageCreatorBlockTypes([], { form: true })).toEqual(INSTALLED_BLOCK_TYPES)
    expect(pageCreatorBlockTypes([], { form: true })).toEqual(expect.arrayContaining([HERO, PROSE]))
    expect(pageCreatorBlockTypes([HERO], { form: true })).not.toContain(HERO)
    expect(pageCreatorBlockTypes([HERO], { form: true })).toEqual(INSTALLED_BLOCK_TYPES.filter((type) => type !== HERO))
  })

  // F2: the synthetic answer passes the assembler's validator step for every
  // shipped type (no fallback `output` gap) and stays within list bounds (F1).
  test.each(INSTALLED_BLOCK_TYPES)("shipped %s: the fullest answer passes the validator with no parse gap", (type) => {
    const parsed = assemblePageCreatorBlock(type, fullSentinelOutput(type))
    expect(parsed.parseGaps).toEqual([])
    expect(validate(installedBlockValidator, parsed.block)).toBe(true)
  })

  test("a list_overflow parse gap alone refuses a block (F1)", () => {
    withCreatorDefinition(group({ body: body(), points: list(group({ label: text() }), { min: 1, max: 30 }) }), undefined, () => {
      const raw = [creatorTag("primary.body", "x"), creatorTag("primary.points[].label", Array.from({ length: 25 }, () => "x"))].join("\n")
      const parsed = assemblePageCreatorBlock(testType, raw)
      expect(parsed.parseGaps).toEqual([{ code: "list_overflow", field: "primary.points" }])
      expect(blockFieldGaps(readInstalledBlockDefinition(testType), parsed.block)).toEqual([])
      // The fullest answer stays at the cap, so the block is offered.
      expect(pageCreatorBlockTypes([], { form: true })).toContain(testType)
    })
  })

  test("Round B repair 1: one-block writing refuses a type deeper than the writer's list levels", () => {
    // contentWriter.generateBlock and the local route call this before any generation starts.
    withCreatorDefinition(menuTree(), undefined, () => {
      expect(() => assertWriterBlockType(testType)).toThrow(expect.objectContaining({ data: "AI_JOB_INPUT_INVALID" }))
    })
    withCreatorDefinition(logoWall(), undefined, () => expect(() => assertWriterBlockType(testType)).not.toThrow())
  })

  test("2026-12-19: the spending estimate stays bounded by the writer's limits", () => {
    // A list three levels deep is never estimated: the job is refused instead.
    withCreatorDefinition(menuTree(), undefined, () => {
      expect(pageCreatorEstimateGapFields(readInstalledBlockDefinition(testType))).toBeUndefined()
    })
    // A 40-row list is estimated at the writer's 24-row cap, and 25 written rows are refused, not shortened.
    withCreatorDefinition(logoWall(), undefined, () => {
      const fields = pageCreatorEstimateGapFields(readInstalledBlockDefinition(testType))!
      expect(fields.filter((field) => field === "primary.logos.23.label")).toHaveLength(24)
      expect(fields.some((field) => /\.(2[4-9]|3\d)\./.test(field))).toBe(false)
      const raw = [creatorTag("primary.body", "x"), creatorTag("primary.logos[].label", Array.from({ length: 25 }, () => "x"))].join("\n")
      const parsed = assemblePageCreatorBlock(testType, raw)
      expect(parsed.parseGaps).toEqual([{ code: "list_overflow", field: "primary.logos" }])
      expect(writeUnitResult({}, parsed.block, parsed.parseGaps)).not.toMatchObject({ state: "saved" })
    })
    // A two-level block inside the writer's limits is estimated exactly as before.
    const twoLevels = group({ body: body(), rows: list(group({ title: text(), points: list(group({ label: text() }), { max: 3 }) }), { max: 3 }) })
    withCreatorDefinition(twoLevels, undefined, () => {
      const def = readInstalledBlockDefinition(testType)
      const before = blockOutputShape(def).flatMap((field) => {
        if (!field.writable && field.kind !== "list") return []
        const depth = (field.path.match(/\[\]/g) ?? []).length
        return [field.path, ...Array.from({ length: 24 ** depth }, () => field.path.replace(/\[\]/g, ".23"))]
      })
      expect(pageCreatorEstimateGapFields(def)).toEqual(before)
      expect(before.filter((field) => field === "primary.rows.23.points.23.label")).toHaveLength(576)
    })
  })

  // B1 parity: the offered list equals the production assembler's verdict.
  const parityCases = [
    ...[...OWNER_MADE, ...GENERATED].map(({ name, primary }) => ({ name, primary: primary as (() => Primitive) | undefined, type: testType as InstalledBlockType })),
    ...INSTALLED_BLOCK_TYPES.map((type) => ({ name: `shipped ${type}`, primary: undefined, type })),
  ]
  test.each(parityCases)("parity: $name", ({ primary, type }) => {
    // The writer's own list levels (AI spending) come first; within them, offered = the assembler's verdict.
    const check = () => expect(pageCreatorBlockTypes([], { form: true }).includes(type))
      .toBe(withinWriterListLevels(readInstalledBlockDefinition(type)) && acceptsFullestAnswer(type))
    if (primary) withCreatorDefinition(primary(), undefined, check)
    else check()
  })

  test("requiredFields exports no writer predicate; the one rule lives in the contract", () => {
    // isRequiredField is the one "required" rule every layer reads (Required
    // fields unit); it says nothing about what a writer may fill.
    expect(Object.keys(requiredFields).sort()).toEqual(["blockFieldGaps", "blockOutputShape", "fieldPath", "isOptionalField", "isRequiredField"])
  })
})


describe("owner-only button labels", () => {
  test.each(["en", "fr"])("the Page creator in %s leaves the button label of a form section for the owner without repair", async (language) => {
    expect(pageCreatorBlockTypes([], { form: true })).toContain(FORM)
    expect(pageCreatorBlockTypes([], { form: false })).not.toContain(FORM)
    const input = buildPageFillGenerationInput({
      blockType: FORM, language, systemTemplate: "Write in {{language}}",
      userTemplate: "{{brief}}", pageBrief: "Contact", purpose: "Contact the team",
      outputContract: "page-creator",
    })
    expect(input.instructions).toContain(language)
    expect(input.prompt).not.toContain("actionLabel")
    const mockModel = vi.fn(async () => ({ text: fullSentinelOutput(FORM) }))
    const written = await writeBlockWithOneRepair(FORM, mockModel)
    expect(written.results).toHaveLength(1)
    const parsed = assemblePageCreatorBlock(FORM, written.results[0]!.text)
    expect(parsed.parseGaps).toEqual([])
    expect(parsed.block.primary).toHaveProperty("actionLabel", "")
    expect(writableGaps(FORM, parsed)).toEqual([])
    const result = writeUnitResult({}, parsed.block, parsed.parseGaps)
    expect(result.state).toBe("saved")
    expect(result.repair).toBeUndefined()
    expect(mockModel).toHaveBeenCalledTimes(1)
    expect(blockFieldGaps(readInstalledBlockDefinition(FORM), parsed.block, { optional: true }))
      .toContainEqual(expect.objectContaining({ path: "primary.actionLabel", code: "required_empty" }))
    const missingCopy = assemblePageCreatorBlock(FORM, "")
    // An answer without any known tag is malformed, so its heading is asked for again too.
    expect(missingCopy.parseGaps.map(({ field }) => field)).toEqual(["primary.heading", "primary.note"])
    // Owner 2026-12-23: beside a valid tag, a heading that is left out is no gap.
    expect(writableGaps(FORM, assemblePageCreatorBlock(FORM, creatorTag("primary.note", "Thank you")))).toEqual([])
  })

  test.each([["Latest news", 1], ["", 1], ["[primary.heading][/primary.heading]", 0]] as const)(
    "a section with only a heading, answered with %j, has %i gap(s)", (raw, count) => {
      withCreatorDefinition(group({ heading: richText({ contract: "title" }) }), undefined, () => {
        const { parseGaps } = assemblePageCreatorBlock(testType, raw)
        expect(parseGaps).toEqual(count ? [{ code: "parse_gap", field: "primary.heading" }] : [])
      })
    })

  test.each([
    [FORM, "primary.actionLabel"],
    [OFFER, "primary.linkLabel"],
    [HERO, "items[].label"],
  ] as const)("%s %s is required owner copy, never a model field", (type, path) => {
    expect(blockOutputShape(readInstalledBlockDefinition(type)).find((field) => field.path === path))
      .toMatchObject({ required: true, writable: false })
    expect(buildPageCreatorFieldInstructions(type)).not.toContain(path)
  })

  test("owner-only metadata also protects new standalone fields without type or path special cases", () => {
    withCreatorDefinition(group({ body: body(), actionText: text({ ownerOnly: true }) }), undefined, () => {
      const parsed = assemblePageCreatorBlock(testType, fullSentinelOutput(testType))
      expect(parsed.block.primary).toHaveProperty("actionText", "")
      expect(writableGaps(testType, parsed)).toEqual([])
      expect(blockFieldGaps(readInstalledBlockDefinition(testType), parsed.block))
        .toContainEqual(expect.objectContaining({ path: "primary.actionText" }))
    })
  })
})
