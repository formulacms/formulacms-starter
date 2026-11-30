import { describe, expect, test, vi } from "vitest"
import { v } from "convex/values"
import { validate } from "convex-helpers/validators"
import * as writeModule from "../richtext/write"
import { validateStrict } from "../richtext/strict"
import { resolveFieldContract } from "../richtext/contracts"
import { installedBlockDefs, installedBlockValidator, blockDefs, activeBlockTypes, readInstalledBlockDefinition, INSTALLED_BLOCK_TYPES, type InstalledBlockType, type Primitive } from "../blocks"
import * as requiredFields from "../blocks/requiredFields"
import { blockFieldGaps, blockOutputShape } from "../blocks/requiredFields"
import { walkDef } from "../blocks/walk"
import { writeUnitResult } from "../../cms/aiJobs"
import { button } from "../blocks/fields"
import { boolean, date, group, image, link, list, number, relation, richText, select, text } from "../blocks/primitives"
import {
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
} from "./contentWriterContract"

// These tests install complete synthetic descriptors; keep their real schema live.
vi.mock("../blocks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../blocks")>()
  const { v } = await import("convex/values")
  const { withBlockOccurrencePresentation } = await import("../blocks/occurrencePresentation")
  return {
    ...actual,
    get installedBlockValidator() {
      return v.union(...actual.INSTALLED_BLOCK_TYPES.map((type) =>
        withBlockOccurrencePresentation<unknown, Record<string, import("convex/values").GenericValidator>>(
          actual.installedBlockDefs[type].validator
        )
      ))
    },
  }
})

const testType = "rich-text-body" as const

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

function requireTestRecord(value: unknown, context: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`Expected ${context} to be an object`)
  return value as Record<string, unknown>
}

function validateEditorialRichTextBeforeWrite(
  definition: unknown,
  value: unknown,
  validate: (config: Record<string, unknown>, json: string) => void
): void {
  const visit = (currentDefinition: unknown, currentValue: unknown): void => {
    const primitive = requireTestRecord(currentDefinition, "primitive descriptor")
    const config = requireTestRecord(primitive.config, "primitive config")
    if (primitive.kind === "list") {
      if (Array.isArray(currentValue))
        for (const row of currentValue) visit(config.item, row)
      return
    }
    if (primitive.kind === "group") {
      if (!currentValue || typeof currentValue !== "object" || Array.isArray(currentValue)) return
      const fields = requireTestRecord(config.fields, "group fields")
      const values = requireTestRecord(currentValue, "group value")
      for (const [key, child] of Object.entries(fields))
        if (Object.hasOwn(values, key)) visit(child, values[key])
      return
    }
    if (primitive.kind === "richText" && typeof currentValue === "string")
      validate(config, currentValue)
  }
  visit(definition, value)
}

function primaryListRows(value: unknown, depth: 1 | 2): unknown[] {
  const primary = requireTestRecord(value, "block primary value")
  const rows = primary[depth === 1 ? "depthOne" : "depthTwo"]
  if (!Array.isArray(rows)) throw new Error(`Expected depth ${depth} rows`)
  if (depth === 1) return rows
  const first = rows[0]
  const nested = requireTestRecord(first, "depth two row").nested
  if (!Array.isArray(nested)) throw new Error("Expected nested depth two rows")
  return nested
}

function decodedRichText(value: unknown): { text: string; content: unknown[] } {
  if (typeof value !== "string") throw new Error("Expected canonical rich-text JSON")
  const document = requireTestRecord(JSON.parse(value) as unknown, "rich-text document")
  if (!Array.isArray(document.content)) throw new Error("Expected rich-text content")
  const textNodes: string[] = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    if (!node || typeof node !== "object") return
    const record = requireTestRecord(node, "rich-text node")
    if (record.type === "text" && typeof record.text === "string") textNodes.push(record.text)
    if (Array.isArray(record.content)) visit(record.content)
  }
  visit(document.content)
  return { text: textNodes.join(""), content: document.content }
}

function richTextLeaves(
  definition: ReturnType<typeof makePrimary>,
  value: unknown,
  beforeConversion: (config: Record<string, unknown>, json: string) => void
): void {
  function visit(def: Parameters<typeof resolveFieldContract>[0] & { kind?: string; config?: Record<string, unknown> }, current: unknown): void {
    if (def.kind === "list") {
      if (Array.isArray(current))
        for (const row of current)
          visit(def.config!.item as typeof def, row)
      return
    }
    if (def.kind === "group") {
      const fields = def.config!.fields as Record<string, typeof def>
      if (current && typeof current === "object" && !Array.isArray(current))
        for (const [key, child] of Object.entries(fields))
          visit(child, (current as Record<string, unknown>)[key])
      return
    }
    if (def.kind === "richText" && typeof current === "string")
      beforeConversion(def.config!, current)
  }
  visit(definition as never, value)
}

const card = (name: string, questions: Array<{ question: string; answer: string }>) => ({
  cardName: name,
  body: "<b>literal</b> and {\"looks\":\"like JSON\"}",
  questions,
  image: { url: "https://evil.invalid/image.png" },
  destination: { type: "external", url: "https://evil.invalid" },
  relatedPage: { pageId: "evil-page-id" },
  style: "featured",
  identity: "model-id",
  action: { label: "Continue", link: { type: "external", url: "https://evil.invalid" } },
})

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
      syntheticValue = assembleBlock(testType, "no list labels")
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

  test("refuses supplied non-string editorial leaves at both list depths before canonical write", () => {
    withEditorialValidationLists((primary) => {
      const originalWrite = writeModule.writeBlockFields.bind(writeModule)
      const spy = vi.spyOn(writeModule, "writeBlockFields").mockImplementation((block, locale, options) =>
        originalWrite(block, locale, options)
      )
      const invalidValues = [
        ["object", { authored: true }],
        ["array", ["authored"]],
        ["number", 42],
        ["boolean", false],
        ["null", null],
      ] as const
      const fields = ["plainText", "titleText", "inlineText", "basicText", "fullText"] as const
      try {
        for (const depth of [1, 2] as const) {
          for (const field of fields) {
            for (const [kind, value] of invalidValues) {
              const row = depth === 1
                ? { [field]: value }
                : { nested: [{ [field]: value }] }
              const listPath = depth === 1 ? "depthOne" : "depthTwo"
              const leafPath = depth === 1 ? `${listPath}.${field}` : `${listPath}.nested.${field}`
              const rows = [row]
              const rowsBefore = structuredClone(rows)
              const beforeDefault = structuredClone(primary.default)
              const raw = `[primary.${listPath}]\n${JSON.stringify(rows)}\n[/primary.${listPath}]`

              spy.mockClear()
              expect(() => assembleBlock(testType, raw), `${kind} ${field} depth ${depth}`).toThrow(
                `PRIMARY_LIST_EXPECTED_STRING: primary.${leafPath}`
              )
              expect(spy, `${kind} ${field} depth ${depth} must refuse before writeBlockFields`).not.toHaveBeenCalled()
              expect(rows).toEqual(rowsBefore)
              expect(primary.default).toEqual(beforeDefault)
            }
          }
        }
      } finally {
        spy.mockRestore()
      }
    })
  })

  test("keeps omitted defaults and writes valid literal text at both list depths", () => {
    withEditorialValidationLists((primary) => {
      const originalWrite = writeModule.writeBlockFields.bind(writeModule)
      let activeSuppliedDepth: 1 | 2 | undefined
      let strictChecks = 0
      const spy = vi.spyOn(writeModule, "writeBlockFields").mockImplementation((block, locale, options) => {
        if (block.type !== testType) throw new Error(`Unexpected block type: ${block.type}`)
        if (activeSuppliedDepth !== undefined) {
          const primaryFields = requireTestRecord(primary.config.fields, "primary fields")
          const rootList = requireTestRecord(
            primaryFields[activeSuppliedDepth === 1 ? "depthOne" : "depthTwo"],
            "active list descriptor"
          )
          const rootItem = requireTestRecord(
            requireTestRecord(rootList.config, "active list config").item,
            "active list item"
          )
          let activeItem = rootItem
          if (activeSuppliedDepth === 2) {
            const itemFields = requireTestRecord(requireTestRecord(rootItem.config, "outer item config").fields, "outer item fields")
            const nestedList = requireTestRecord(itemFields.nested, "nested list descriptor")
            activeItem = requireTestRecord(requireTestRecord(nestedList.config, "nested list config").item, "nested list item")
          }
          const rows = primaryListRows(block.primary, activeSuppliedDepth)
          expect(rows).toHaveLength(1)
          for (const row of rows)
            validateEditorialRichTextBeforeWrite(activeItem, row, (config, json) => {
              expect(validateStrict(resolveFieldContract(config), json)).toEqual({ ok: true })
              strictChecks += 1
            })
        }
        return originalWrite(block, locale, options)
      })
      const fields = ["plainText", "titleText", "inlineText", "basicText", "fullText"] as const
      const payloads = ["", '{"literal":"json"}', "<b>literal HTML</b>"] as const
      const primaryFields = requireTestRecord(primary.config.fields, "primary fields")
      const depthOneDefinition = requireTestRecord(primaryFields.depthOne, "depth one descriptor")
      const depthOneItem = requireTestRecord(requireTestRecord(depthOneDefinition.config, "depth one config").item, "depth one item")
      const leafDefinitions = requireTestRecord(requireTestRecord(depthOneItem.config, "depth one item config").fields, "leaf definitions")
      const defaults = Object.fromEntries(fields.map((field) => {
        const definition = requireTestRecord(leafDefinitions[field], `${field} descriptor`)
        return [field, structuredClone(definition.default)]
      }))

      const assembleRows = (depth: 1 | 2, rows: unknown[]): ReturnType<typeof assembleBlock> => {
        const path = depth === 1 ? "depthOne" : "depthTwo"
        const raw = `[primary.${path}]\n${JSON.stringify(rows)}\n[/primary.${path}]`
        const output = assembleBlock(testType, raw)
        if (output.type !== testType) throw new Error(`Unexpected block type: ${output.type}`)
        return output
      }

      try {
        for (const depth of [1, 2] as const) {
          const beforeDefault = structuredClone(primary.default)
          const omittedRows = depth === 1 ? [{}] : [{ nested: [{}] }]
          const omittedRowsBefore = structuredClone(omittedRows)
          const checksBeforeOmission = strictChecks
          spy.mockClear()
          activeSuppliedDepth = undefined
          const omitted = assembleRows(depth, omittedRows)
          expect(spy).toHaveBeenCalledOnce()
          expect(strictChecks).toBe(checksBeforeOmission)
          expect(omittedRows).toEqual(omittedRowsBefore)
          expect(primary.default).toEqual(beforeDefault)
          const omittedValues = requireTestRecord(primaryListRows(omitted.primary, depth)[0], "omitted editorial row")
          for (const field of fields) expect(omittedValues[field]).toEqual(defaults[field])

          for (const payload of payloads) {
            const leaf = Object.fromEntries(fields.map((field) => [field, payload]))
            const rows = depth === 1 ? [leaf] : [{ nested: [leaf] }]
            const rowsBefore = structuredClone(rows)
            const defaultBeforeAssembly = structuredClone(primary.default)
            const checksBeforeSupplied = strictChecks
            spy.mockClear()
            activeSuppliedDepth = depth
            const output = assembleRows(depth, rows)
            activeSuppliedDepth = undefined
            expect(spy).toHaveBeenCalledOnce()
            expect(strictChecks - checksBeforeSupplied).toBe(4)
            expect(rows).toEqual(rowsBefore)
            expect(primary.default).toEqual(defaultBeforeAssembly)
            const values = requireTestRecord(primaryListRows(output.primary, depth)[0], "written editorial row")

            expect(values.plainText).toBe(payload)
            for (const field of ["titleText", "inlineText", "basicText", "fullText"] as const) {
              const value = values[field]
              expect(value).not.toBe("")
              const decoded = decodedRichText(value)
              expect(decoded.text).toBe(payload)
              expect(decoded.content).toHaveLength(1)
              const firstBlock = requireTestRecord(decoded.content[0], `${field} canonical block`)
              expect(firstBlock.type).toBe(field === "titleText" ? "heading" : "paragraph")
              if (field === "titleText") {
                const attrs = requireTestRecord(firstBlock.attrs, "title heading attributes")
                expect(attrs.level).toBe(3)
              }
            }
          }
        }
        expect(strictChecks).toBe(24)
      } finally {
        activeSuppliedDepth = undefined
        spy.mockRestore()
      }
    })
  })

  test("generation prompts and assembly use declared lists and canonical rich text", () => {
    withSyntheticLists((primary) => {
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
        expect(prompt).toContain("Write the section's scalar content.")
        expect(prompt).toContain("[primary.cards]")
        expect(prompt).toContain("[primary.benefits]")
        expect(prompt).not.toContain("[primary.cards[].cardName]")
      }
      const creatorPrompt = buildPageCreatorFieldInstructions(testType)
      for (const path of ["primary.cards[].cardName", "primary.benefits[].label", "primary.steps[].description", "primary.cards[].questions[].question"])
        expect(creatorPrompt).toContain(`[${path}]`)
      expect(creatorPrompt).not.toContain("[primary.cards[].questions]")
      expect(creatorPrompt).not.toContain("destination")
      expect(creatorPrompt).not.toContain("identity")

      const originalWrite = writeModule.writeBlockFields.bind(writeModule)
      const spy = vi.spyOn(writeModule, "writeBlockFields").mockImplementation((block, locale, options) => {
        const blockValue = block as unknown as { primary: unknown }
        richTextLeaves(primary, blockValue.primary, (config, json) => {
          expect(validateStrict(resolveFieldContract(config), json)).toEqual({ ok: true })
        })
        return originalWrite(block, locale, options)
      })
      try {
        const defaultBeforeAssembly = structuredClone(primary.default)
        const output = assembleBlock(
          testType,
          [
            "[headline]",
            "A canonical headline",
            "[/headline]",
            "[primary.cards]",
            JSON.stringify([
              card("{\"title\":\"literal\"}", [
                { question: "First question", answer: "First answer" },
                { question: "Second question", answer: "Second answer" },
                { question: "Dropped question", answer: "Dropped answer" },
              ]),
              card("<b>Second title</b>", [{ question: "Third question", answer: "Third answer" }]),
              card("Dropped card", [{ question: "Dropped", answer: "Dropped" }]),
            ]),
            "[/primary.cards]",
            "[primary.benefits]",
            JSON.stringify([{ label: "Clear benefit" }]),
            "[/primary.benefits]",
            "[primary.steps]",
            JSON.stringify([
              { description: "First step" },
              { description: "Second step" },
              { description: "Dropped step" },
            ]),
            "[/primary.steps]",
          ].join("\n")
        ) as unknown as { primary: Record<string, unknown> }
        expect(spy).toHaveBeenCalledOnce()

        const headline = JSON.parse(output.primary.headline as string)
        const cards = output.primary.cards as Array<Record<string, unknown>>
        expect(headline.content[0].attrs.level).toBe(2)
        expect(JSON.parse(cards[0]!.cardName as string).content[0].attrs.level).toBe(3)
        expect(cards).toHaveLength(2)
        expect(JSON.parse(cards[0]!.body as string).content[0].content[0].text).toBe(
          '<b>literal</b> and {"looks":"like JSON"}'
        )
        expect(cards[0]!.image).toEqual(primary.config.fields.cards!.config.item.config.fields.image!.default)
        expect(cards[0]!.destination).toEqual({ type: "none" })
        expect(cards[0]!.relatedPage).toEqual({})
        expect(cards[0]!.style).toBe("plain")
        expect(cards[0]!.identity).toBe("")
        expect(cards[0]!.action).toMatchObject({ label: "Continue", link: { type: "none" } })
        const questions = cards[0]!.questions as Array<Record<string, unknown>>
        expect(questions.map((row) => row.question)).toEqual(["First question", "Second question"])
        expect(new Set(cards.map((row) => row.itemId)).size).toBe(2)
        expect(new Set(questions.map((row) => row.itemId)).size).toBe(2)
        expect(output.primary.benefits).toEqual([
          { label: "Clear benefit", itemId: expect.any(String) },
        ])
        expect(output.primary.steps).toEqual([
          { description: "First step", itemId: expect.any(String) },
          { description: "Second step", itemId: expect.any(String) },
        ])
        const benefits = output.primary.benefits as Array<Record<string, unknown>>
        const steps = output.primary.steps as Array<Record<string, unknown>>
        const generatedIds = [
          ...cards.map((row) => row.itemId),
          ...questions.map((row) => row.itemId),
          ...benefits.map((row) => row.itemId),
          ...steps.map((row) => row.itemId),
        ]
        expect(generatedIds.every((id) => typeof id === "string" && id.length > 0)).toBe(true)
        expect(new Set(generatedIds).size).toBe(generatedIds.length)
        expect(primary.default).toEqual(defaultBeforeAssembly)
      } finally {
        spy.mockRestore()
      }
    })
  })

  test("missing blocks retain defaults; malformed JSON, wrong rows, and min violations refuse without mutation", () => {
    withSyntheticLists((primary) => {
      const before = structuredClone(primary.default)
      const missing = assembleBlock(testType, "no list labels") as unknown as { primary: Record<string, unknown> }
      expect(missing.primary.cards).toEqual([])
      expect(missing.primary.benefits).toEqual([])
      expect(primary.default).toEqual(before)

      const cases = [
        ["[primary.cards]\nnot json\n[/primary.cards]", "PRIMARY_LIST_INVALID_JSON: primary.cards"],
        ["[primary.cards]\n{\"cardName\":\"x\"}\n[/primary.cards]", "PRIMARY_LIST_EXPECTED_ARRAY: primary.cards"],
        ["[primary.cards]\n[1]\n[/primary.cards]", "PRIMARY_LIST_EXPECTED_OBJECT: primary.cards"],
        ["[primary.cards]\n[]\n[/primary.cards]", "PRIMARY_LIST_TOO_FEW_ROWS: primary.cards"],
        ["[primary.cards]\n[{\"cardName\":\"x\",\"questions\":[]} ]\n[/primary.cards]", "PRIMARY_LIST_TOO_FEW_ROWS: primary.cards.questions"],
      ] as const
      for (const [raw, message] of cases) {
        expect(() => assembleBlock(testType, raw)).toThrow(message)
        expect(primary.default).toEqual(before)
      }
    })
  })

  test("accepts a supported 10000-character editorial title through assembly", () => {
    withSyntheticLists((primary) => {
      const title = "a".repeat(10000)
      const assembled = assembleBlock(
        testType,
        `[headline]\n${title}\n[/headline]`
      ) as unknown as { primary: Record<string, unknown> }
      const headline = assembled.primary.headline as string
      const headlineDefinition = primary.config.fields.headline!
      expect(
        validateStrict(resolveFieldContract(headlineDefinition.config), headline)
      ).toEqual({ ok: true })
      expect(JSON.parse(headline).content[0].content[0].text).toBe(title)
    })
  })

  test("the existing items response still fills installed legacy button lists", () => {
    const result = assembleBlock("hero-agency", "[items]\n- Existing action\n[/items]") as unknown as { items: Array<{ label: string }> }
    expect(result.items.map((item) => item.label)).toEqual(["Existing action"])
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
    expect(parsed.parseGaps).toEqual([])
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
      expect(shape.length).toBe(synthetic ? 2 : 1)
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
      expect(prompt).toContain(`${path}: ${min}–2 rows (maximum 2)`)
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
      const invalid = (count ?? 0) < min || count === 3
      expect(transition.state).toBe(invalid ? "waiting" : "saved")
      if (invalid) expect(() => assembleCompletePageCreatorBlock(testType, raw)).toThrow("INVALID_OUTPUT")
      else expect(assembleCompletePageCreatorBlock(testType, raw).type).toBe(testType)
      if (count === 3) expect(transition.repair?.gaps).toContainEqual({ code: "list_overflow", field: path === "primary.outer[].entries" ? "primary.outer.0.entries" : path })
      if ((count ?? 0) < min) expect(transition.repair?.gaps).toContainEqual({ code: "required_empty", field: path === "primary.outer[].entries" ? "primary.outer.0.entries" : path })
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

describe("R3 optional ancestor class guard", () => {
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
      const expectedGap = state === "partial" || state === "empty"
      expect(result.state).toBe(expectedGap ? "waiting" : "saved")
      if (expectedGap) expect(result.repair?.gaps.some((gap) => gap.field.endsWith("sibling"))).toBe(true)
      else expect(result.repair).toBeUndefined()
      if (state === "omitted" && level === "root" && container === "group") expect(parsed.block.primary).not.toHaveProperty("extra")
      expect(validate(installedBlockValidator, parsed.block)).toBe(true)
      expect(buildPageCreatorFieldInstructions(testType)).toContain("required only when its optional container is used")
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
const OWNER_MADE: { name: string; primary: () => Primitive; offered: boolean }[] = [
  { name: "top-level required relation", primary: () => group({ body: body(), page: page() }), offered: false },
  { name: "standalone required link", primary: () => group({ body: body(), destination: link() }), offered: false },
  { name: "required date", primary: () => group({ body: body(), when: date() }), offered: false },
  { name: "required non-editorial text", primary: () => group({ body: body(), code: text({ editorial: false }) }), offered: false },
  { name: "list(button, { min: 1 })", primary: () => group({ body: body(), ctas: list(button, { min: 1 }) }), offered: false },
  { name: "min 0 list of writable text plus a required relation", primary: () => group({ body: body(), cards: list(group({ label: text(), page: page() }), { max: 3 }) }), offered: false },
  { name: "list(group({ label: text() }), { min: 1 })", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 1 }) }), offered: true },
  { name: "the mixed-leaf writer fixture", primary: makePrimary, offered: false },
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
  { name: "cta: group({ label: text(), page: relation() }).optional() (fill-all: a permitted answer is refused)", primary: () => group({ body: body(), cta: group({ label: text(), page: page() }).optional() }), offered: false },
  { name: "optional cta of writable text plus a required relation, in list rows", primary: () => group({ body: body(), rows: list(group({ title: text(), cta: group({ label: text(), page: page() }).optional() }), { min: 1, max: 3 }) }), offered: false },
  { name: "optional cta of writable text plus a required relation, under an unreached required group", primary: () => group({ body: body(), outer: group({ cta: group({ label: text(), page: page() }).optional() }) }), offered: false },
  { name: "optional group of a relation plus a boolean default, under an unreached required group", primary: () => group({ body: text(), outer: group({ related: group({ page: page(), flag: boolean({ default: false }) }).optional() }) }), offered: true },
  // F3: the assembler keeps at most 24 rows, so min 25 is never met.
  { name: "list with min 25 (above the 24-row cap)", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 25, max: 30 }) }), offered: false },
  { name: "list with min 24 (at the cap)", primary: () => group({ body: body(), points: list(group({ label: text() }), { min: 24, max: 30 }) }), offered: true },
]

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
// with one, the fullest answer fills it. Required: a required leaf the writer
// may not write stays empty and Accept refuses it.
const VERDICT: Record<"optional" | "required", Record<keyof typeof LEAVES, boolean>> = {
  optional: { "writable leaf": true, "defaulted unwritable leaf": true, "required unwritable leaf": true },
  required: { "writable leaf": true, "defaulted unwritable leaf": true, "required unwritable leaf": false },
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
    blockFieldGaps(readInstalledBlockDefinition(type), parsed.block).every((gap) => gap.code === "placeholder_image")
}

describe("Page creator offers only blocks its writer can complete", () => {
  test.each([...OWNER_MADE, ...GENERATED])("$name: offered=$offered in the catalog, prompt and outline", ({ primary, offered }) => {
    withCreatorDefinition(primary(), undefined, () => {
      expect(pageCreatorBlockTypes([]).includes(testType)).toBe(offered)
      // The hand editor's list is unchanged.
      expect(activeBlockTypes([])).toContain(testType)
      expect(buildOutlineInstructions(pageCreatorBlockTypes([])).includes(`- ${testType} — `)).toBe(offered)
      const outline = assembleOutline(
        `[title]A page[/title]\n[outline]\n- hero-with-image | Opening\n- ${testType} | Details\n[/outline]`,
        pageCreatorBlockTypes([])
      )
      expect(outline.outline.map((row) => row.type)).toEqual(offered ? ["hero-with-image", testType] : ["hero-with-image"])
      // An offered block's fullest answer saves with no repair.
      if (offered) {
        const parsed = assemblePageCreatorBlock(testType, fullSentinelOutput(testType))
        expect(writeUnitResult({}, parsed.block, parsed.parseGaps)).toMatchObject({ state: "saved" })
      }
    })
  })

  test("every shipped installed type, Hero with Image and Rich text included, is offered; archived ones are not", () => {
    expect(pageCreatorBlockTypes([])).toEqual(INSTALLED_BLOCK_TYPES)
    expect(pageCreatorBlockTypes([])).toEqual(expect.arrayContaining(["hero-with-image", "rich-text-body"]))
    expect(pageCreatorBlockTypes(["hero-with-image"])).not.toContain("hero-with-image")
    expect(pageCreatorBlockTypes(["hero-with-image"])).toEqual(INSTALLED_BLOCK_TYPES.filter((type) => type !== "hero-with-image"))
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
      expect(pageCreatorBlockTypes([])).toContain(testType)
    })
  })

  // B1 parity: the offered list equals the production assembler's verdict.
  const parityCases = [
    ...[...OWNER_MADE, ...GENERATED].map(({ name, primary }) => ({ name, primary: primary as (() => Primitive) | undefined, type: testType as InstalledBlockType })),
    ...INSTALLED_BLOCK_TYPES.map((type) => ({ name: `shipped ${type}`, primary: undefined, type })),
  ]
  test.each(parityCases)("parity: $name", ({ primary, type }) => {
    const check = () => expect(pageCreatorBlockTypes([]).includes(type)).toBe(acceptsFullestAnswer(type))
    if (primary) withCreatorDefinition(primary(), undefined, check)
    else check()
  })

  test("requiredFields exports no writer predicate; the one rule lives in the contract", () => {
    expect(Object.keys(requiredFields).sort()).toEqual(["blockFieldGaps", "blockOutputShape", "fieldPath", "isOptionalField"])
  })
})
