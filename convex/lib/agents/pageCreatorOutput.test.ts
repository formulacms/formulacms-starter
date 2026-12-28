import { describe, expect, test } from "vitest"
import { validate } from "convex-helpers/validators"
import { installedBlockDefs, installedBlockValidator, INSTALLED_BLOCK_TYPES } from "../blocks"
import { blockFieldGaps, blockOutputShape, isOptionalField } from "../blocks/requiredFields"
import { contentTypeDefs } from "../contentTypes"
import type { ContentTypeDescriptor } from "../contentTypes/types"
import { assemblePageCreatorBlock, writableRequiredGaps, buildPageCreatorFieldInstructions, buildPageOutlineGenerationInput } from "./contentWriterContract"
import { AGENTS } from "./registry"
import { formulacmsBlockTypes } from "../../../test-utils/block-profile"
import { assistantInstructionsForProfile, ASSISTANT_PROFILES, JOB_ASSISTANT, SHOWN_ASSISTANT_IDS, TASK_PROFILE_REQUIREMENTS } from "../../../lib/ai/task-profiles"

const tag = (path: string, value: string) => `[${path}]${value}[/${path}]`

describe("Page creator definition output", () => {
  test.each(formulacmsBlockTypes)("%s prompts and parses exactly its writable definition paths", (type) => {
    const output = blockOutputShape(installedBlockDefs[type])
    const shape = output.filter((field) => field.writable)
    const prompt = buildPageCreatorFieldInstructions(type)
    expect([...prompt.matchAll(/^\[([^\n]+)\]$/gm)].map((match) => match[1]).filter((path) => !path.startsWith("/"))).toEqual(shape.map((field) => field.path))
    const raw = shape.map((field) => tag(field.path, field.path.includes("[]") ? '["Useful section copy"]' : "Useful section copy")).join("\n")
    const result = assemblePageCreatorBlock(type, raw)
    expect(result.parseGaps).toEqual([])
    expect(validate(installedBlockValidator, result.block)).toBe(true)
    // Owner-only button labels and destinations remain Publish gaps, never AI repairs.
    expect(writableRequiredGaps(installedBlockDefs[type], result.block)).toEqual([])
    const ownerGaps = blockFieldGaps(installedBlockDefs[type], result.block).filter((gap) => gap.code !== "placeholder_image" && gap.kind !== "link" && gap.kind !== "relation")
    expect(ownerGaps.map(({ path }) => path)).toEqual("items" in installedBlockDefs[type] ? ["items"] : output.filter((field) => !field.writable && field.kind === "text").map((field) => field.path))
    expect(prompt).not.toContain("[primary.image]")
    for (const field of output.filter((field) => !field.writable)) {
      expect(prompt).not.toContain(`[${field.path}]`)
    }
    // Owner 2026-12-06: every writable label is required across definitions.
    for (const field of shape.filter(({ path }) => /label$/i.test(path))) {
      expect(field.required).toBe(true)
      expect(prompt).toContain(`[${field.path}]`)
    }
  })

  test("every enabled content type needs only fields the job supplies", () => {
    const fills = new Set(["title", "slug", "heading", "metaTitle", "metaDescription", "blocks"])
    const enabled = Object.values(contentTypeDefs).filter((def) => def.capabilities.aiPageCreation)
    expect(enabled.length).toBeGreaterThan(0)
    for (const def of enabled as ContentTypeDescriptor[]) {
      for (const [field, primitive] of Object.entries({ ...def.sharedFields, ...def.localizedFields }))
        if (!isOptionalField(primitive)) expect(fills.has(field), `${def.type}.${field}`).toBe(true)
      expect(buildPageOutlineGenerationInput({ systemTemplate: AGENTS["page-creator"].defaultSystemPrompt, userTemplate: "{brief}", language: "French", brief: "Service", blockTypes: INSTALLED_BLOCK_TYPES, contentType: def }).prompt).toContain(`Plan one ${def.label.singular}`)
    }
  })

  test("Page creator owns its profile and fixed rules precede owner instructions", () => {
    expect(JOB_ASSISTANT.write).toBe("pageCreator")
    expect(ASSISTANT_PROFILES.pageCreator).toEqual(["page-creation"])
    expect(TASK_PROFILE_REQUIREMENTS["page-creation"]).toEqual({ inputModalities: ["text"], structuredOutput: true })
    expect(SHOWN_ASSISTANT_IDS).toEqual(["pageCreator", "translation", "help"])
    const fixed = AGENTS["page-creator"].defaultSystemPrompt
    expect(fixed).toMatch(/^You are the Page creator of this formulacms site\./)
    expect(assistantInstructionsForProfile("page-creation", "My tone.", fixed)).toBe(`${fixed}\n\nOwner instructions (the rules above always win):\nMy tone.`)
    expect(assistantInstructionsForProfile("editorial-copy", "My tone.", "Writing rules.")).toBe("My tone.\n\nWriting rules.")
  })
})
