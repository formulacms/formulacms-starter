import { describe, expect, test, vi } from "vitest"
import {
  installedBlockValidator,
  type Block,
  INSTALLED_BLOCK_TYPES,
  activeBlockTypes,
  readInstalledBlockDefinition,
} from "../blocks"
import { validate } from "convex-helpers/validators"
import { resolveFieldContract } from "../richtext/contracts"
import { validateStrict } from "../richtext/strict"
import { writeBlockFields } from "../richtext/write"
import { buildFieldDoc } from "../richtext/build"
import { createSampleBlock } from "../blocks/sample"
import { walkValue, type LeafVisit } from "../blocks/walk"
import {
  assertBlockType,
  assembleRefinedText,
  assembleOutline,
  assembleMeta,
  assembleBlock,
  buildContentSystemInstructions,
  buildFieldGenerationInput,
  buildOutlineInstructions,
  buildPageFillGenerationInput,
  buildPageMetaGenerationInput,
  buildPageOutlineGenerationInput,
  buildRefinementGenerationInput,
  buildBlockFieldInstructions,
  buildBlockGenerationInput,
  buildPageCreatorFieldInstructions,
  writeBlockWithOneRepair,
  META_INSTRUCTIONS,
  META_DESCRIPTION_MAX,
  META_TITLE_MAX,
  refineRichTextSegments,
  assemblePageCreatorBlock,
  fullSentinelOutput,
  pageCreatorBlockTypes,
} from "./contentWriterContract"
import { blockFieldGaps, blockOutputShape } from "../blocks/requiredFields"
import { isRichTextEmpty } from "../richtext/emptiness"
import { AGENTS } from "./registry"
import { asFixtureCards, fixtureCardsType, fixtureAsBlock, fixtureButtonsType } from "@/test-utils/fixture-blocks"
import { blockProfile, installedBlockDefinition, installedBlockType } from "@/test-utils/block-profile"

// The test-only fixture block carries basic bodies in list items and an
// optional basic intro; no shipped block has that shape.
/** The contact form is optional: read it through the registered union so a starter without it still type-checks. */
function assembleContactForm(raw: string): Extract<Block, { type: "contact-form" }> {
  // Widen on purpose: the installed union may not contain the contact form.
  const block = assembleCompleteFixture(installedBlockType("contact-form"), raw) as Block
  if (block.type !== "contact-form") throw new Error("Expected contact form")
  return block
}

/** Formatting tests provide every other required text tag explicitly. */
function completeFixtureText(type: Parameters<typeof assembleBlock>[0], raw: string): string {
  const tags = [...fullSentinelOutput(type).matchAll(/^\[([\w.\[\]-]+)\]([\s\S]*?)\[\/\1\]/gm)]
  return [raw, ...tags.filter(match => !raw.includes(`[${match[1]}]`)).map(match => match[0])].join("\n")
}
function assembleCompleteFixture(type: Parameters<typeof assembleBlock>[0], raw: string) {
  return assembleBlock(type, completeFixtureText(type, raw))
}

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return withFixtureBlocks(await importOriginal())
})

describe("buildContentSystemInstructions", () => {
  test("renders the supplied template and appends only non-empty context", () => {
    const template = "Write in {language} for {blockType}. Keep {unknown}."

    expect(
      buildContentSystemInstructions({
        systemTemplate: template,
        language: "French",
        blockType: "hero",
        context: {
          pageTitle: "  Dental care  ",
          siblings: [{ type: "stats", text: "Trusted by families" }],
        },
        brandVoice: "  Warm and direct  ",
      })
    ).toBe(
      [
        "Write in French for hero. Keep {unknown}.",
        "",
        "Brand voice: Warm and direct",
        "",
        "Page context (already-authored sections, for tone/topic anchoring):",
        "- stats: Trusted by families",
        "",
        "Page title: Dental care",
      ].join("\n")
    )

    expect(
      buildContentSystemInstructions({
        systemTemplate: template,
        language: "English",
        blockType: "content",
        brandVoice: "   ",
      })
    ).toBe("Write in English for content. Keep {unknown}.")

    expect(
      buildContentSystemInstructions({
        systemTemplate: "  {language}  ",
        language: "English",
        blockType: "content",
      })
    ).toBe("  English  ")
  })
})

describe("buildFieldGenerationInput", () => {
  test("builds the exact plain-text field generation input", () => {
    expect(
      buildFieldGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Stored override: {brief}",
        language: "English",
        blockType: "hero",
        brief: "A welcoming dental clinic",
        fieldLabel: "title",
        format: "plain",
      })
    ).toEqual({
      instructions: "System English hero",
      prompt: [
        "Stored override: A welcoming dental clinic",
        "",
        'Write the "title" field only. Output one short plain-text value, no labels, no quotes, no Markdown.',
      ].join("\n"),
    })
  })

  test("builds the exact rich-text field generation input", () => {
    expect(
      buildFieldGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief: {brief}",
        language: "French",
        blockType: "content",
        brief: "Explain the service",
        fieldLabel: "description",
        format: "richText",
      })
    ).toEqual({
      instructions: "System French content",
      prompt: [
        "Brief: Explain the service",
        "",
        'Write the "description" field only. Output 1–3 short paragraphs separated by blank lines. You may use **bold** and *italic* for light emphasis (sparingly). Do NOT use links, headings, lists, code, or any other Markdown.',
      ].join("\n"),
    })
  })
})

describe("buildRefinementGenerationInput", () => {
  test("builds the exact trimmed prompt and skips whitespace-only content", () => {
    expect(
      buildRefinementGenerationInput({
        systemTemplate: "System {language} {blockType}",
        language: "English",
        text: "  Existing copy \n",
        instruction: "  Make it warmer  ",
        fieldLabel: "subtitle",
      })
    ).toEqual({
      instructions: "System English content",
      prompt: [
        `Rewrite the "subtitle" content below in English, following the user's instruction. Preserve the meaning and keep it on-topic.`,
        "",
        "Instruction: Make it warmer",
        "",
        "Output ONLY the revised value — no commentary, no labels, no quotes, no Markdown, no links.",
        "",
        "Content:",
        "Existing copy",
      ].join("\n"),
    })

    expect(
      buildRefinementGenerationInput({
        systemTemplate: "System {language} {blockType}",
        language: "English",
        text: " \n ",
        instruction: "Make it warmer",
        fieldLabel: "subtitle",
      })
    ).toBeUndefined()
  })
})

describe("assembleRefinedText", () => {
  test("restores edge whitespace and falls back on empty model output", () => {
    const original = " \tOriginal copy\n"

    expect(assembleRefinedText(original, "  “Warmer copy” \n")).toBe(
      " \tWarmer copy\n"
    )
    expect(assembleRefinedText(original, " \n ")).toBe(original)
  })
})

describe("buildBlockGenerationInput", () => {
  test("uses the raw brief and descriptor-owned block instructions", () => {
    expect(
      buildBlockGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief=[{brief}]",
        language: "English",
        blockType: "hero",
        brief: "  A solar company  ",
      })
    ).toEqual({
      instructions: "System English hero",
      prompt: `Brief=[  A solar company  ]\n\n${buildBlockFieldInstructions("hero")}`,
    })
  })
})

describe("buildPageMetaGenerationInput", () => {
  test("uses page context and the shared metadata instructions only", () => {
    expect(
      buildPageMetaGenerationInput({
        systemTemplate: "System {language} {blockType}",
        language: "English",
        context: { pageTitle: "About us" },
        brandVoice: "Factual",
      })
    ).toEqual({
      instructions: [
        "System English page",
        "",
        "Brand voice: Factual",
        "",
        "Page title: About us",
      ].join("\n"),
      prompt: META_INSTRUCTIONS,
    })
  })
})

describe("buildPageOutlineGenerationInput", () => {
  test("keeps the raw brief, brand voice, and ordered outline contract", () => {
    expect(
      buildPageOutlineGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief=[{brief}]",
        language: "English",
        brief: "  A solar company  ",
        brandVoice: "Direct",
        blockTypes: INSTALLED_BLOCK_TYPES,
      })
    ).toEqual({
      instructions: "System English Page\n\nBrand voice: Direct",
      prompt: `Brief=[  A solar company  ]\n\n${buildOutlineInstructions(INSTALLED_BLOCK_TYPES)}`,
    })
  })
})

describe("buildPageFillGenerationInput", () => {
  test("renders the exact enriched brief with trimmed page inputs", () => {
    expect(
      buildPageFillGenerationInput({
        systemTemplate: "System {language} {blockType}",
        userTemplate: "Brief:\n{brief}",
        language: "English",
        blockType: "hero",
        pageBrief: "  A solar company  ",
        purpose: "  Explain the savings  ",
      })
    ).toEqual({
      instructions: "System English hero",
      prompt: [
        "Brief:",
        "Page-level brief: A solar company",
        "",
        `This "hero" block's purpose on the page: Explain the savings`,
        "",
        buildBlockFieldInstructions("hero"),
      ].join("\n"),
    })
  })
})

describe("assembleMeta", () => {
  test("parses a well-formed metadata response", () => {
    const raw = [
      "[metaTitle]",
      "Bright, modern dentistry in Montreal",
      "[/metaTitle]",
      "[metaDescription]",
      "A family-friendly clinic with same-day appointments and bilingual staff.",
      "[/metaDescription]",
    ].join("\n")

    expect(assembleMeta(raw)).toEqual({
      metaTitle: "Bright, modern dentistry in Montreal",
      metaDescription:
        "A family-friendly clinic with same-day appointments and bilingual staff.",
    })
  })

  test("strips wrapping quotes from both metadata fields", () => {
    const raw = [
      "[metaTitle]",
      "“Bright, modern dentistry in Montreal”",
      "[/metaTitle]",
      "[metaDescription]",
      "'A family-friendly clinic with same-day appointments.'",
      "[/metaDescription]",
    ].join("\n")

    expect(assembleMeta(raw)).toEqual({
      metaTitle: "Bright, modern dentistry in Montreal",
      metaDescription: "A family-friendly clinic with same-day appointments.",
    })
  })

  test("caps an overlong title at the last full word", () => {
    const title =
      "Welcome to the wonderful world of modern dentistry in our beautiful clinic"
    const result = assembleMeta(
      `[metaTitle]${title}[/metaTitle][metaDescription]Short description.[/metaDescription]`
    )

    expect(result.metaTitle.length).toBeLessThanOrEqual(META_TITLE_MAX)
    expect(title.startsWith(result.metaTitle)).toBe(true)
    expect(result.metaTitle.endsWith(" ")).toBe(false)
  })

  test("caps an overlong description at the last full word", () => {
    const description =
      "We are a friendly dental clinic in downtown Montreal offering family care, " +
      "same-day appointments, bilingual staff, modern digital equipment, and a relaxed " +
      "atmosphere that puts both children and adults at ease."
    const result = assembleMeta(
      `[metaTitle]Short title[/metaTitle][metaDescription]${description}[/metaDescription]`
    )

    expect(result.metaDescription.length).toBeLessThanOrEqual(
      META_DESCRIPTION_MAX
    )
    expect(description.startsWith(result.metaDescription)).toBe(true)
    expect(result.metaDescription.endsWith(" ")).toBe(false)
  })

  test("hard-cuts a single token when no safe word boundary exists", () => {
    const oneToken = "x".repeat(200)
    const result = assembleMeta(
      `[metaTitle]${oneToken}[/metaTitle][metaDescription]${oneToken}[/metaDescription]`
    )

    expect(result.metaTitle).toHaveLength(META_TITLE_MAX)
    expect(result.metaDescription).toHaveLength(META_DESCRIPTION_MAX)
  })

  test("returns empty strings when metadata blocks are missing", () => {
    expect(assembleMeta("the model ignored the format")).toEqual({
      metaTitle: "",
      metaDescription: "",
    })
  })
})

describe("assembleOutline", () => {
  test("parses a well-formed page outline response", () => {
    const raw = [
      "[title]",
      "Modern dentistry in Montreal",
      "[/title]",
      "[slug]",
      "modern-dentistry-montreal",
      "[/slug]",
      "[metaTitle]",
      "Modern, friendly dentistry in Montreal",
      "[/metaTitle]",
      "[metaDescription]",
      "A family-friendly clinic offering bilingual, same-day care across the city.",
      "[/metaDescription]",
      "[outline]",
      "- hero | Set the value proposition and the primary action.",
      "[/outline]",
    ].join("\n")

    expect(assembleOutline(raw, INSTALLED_BLOCK_TYPES)).toEqual({
      title: "Modern dentistry in Montreal",
      slug: "modern-dentistry-montreal",
      metaTitle: "Modern, friendly dentistry in Montreal",
      metaDescription:
        "A family-friendly clinic offering bilingual, same-day care across the city.",
      outline: [
        {
          type: "hero",
          purpose: "Set the value proposition and the primary action.",
        },
      ],
    })
  })
})

// Batch 3t (blocks proof, 2026-11-26): the planner is offered, and keeps,
// only the blocks the hand editor's picker offers.
describe("planner block list: active blocks only", () => {
  const active = activeBlockTypes(["hero"])
  test("the shared filter is the installed list minus archived types", () => {
    expect(active).toEqual(INSTALLED_BLOCK_TYPES.filter((type) => type !== "hero"))
    expect(activeBlockTypes([])).toEqual(INSTALLED_BLOCK_TYPES)
  })
  test("the planner's offer leaves archived blocks out", () => {
    const offer = buildOutlineInstructions(active)
    expect(offer).not.toMatch(/^- hero /m)
    for (const type of active) expect(offer).toMatch(new RegExp(`^- ${type} — `, "m"))
  })
  test("the parser drops archived and invented types while valid rows stay", () => {
    const raw = [
      "[title]", "About us", "[/title]",
      "[outline]",
      "- hero | Archived opener.",
      "- testimonial-carousel | Invented block.",
      "- contact-form | Answer common questions.",
      "- rich-text | Tell the story.",
      "[/outline]",
    ].join("\n")
    expect(assembleOutline(raw, active).outline).toEqual([
      { type: "contact-form", purpose: "Answer common questions." },
      { type: "rich-text", purpose: "Tell the story." },
    ])
    expect(() => assembleOutline("[title]\nA\n[/title]\n[outline]\n- hero | Only archived.\n[/outline]", active)).toThrow(/OUTLINE_EMPTY/)
  })
})

describe("assembleOutline slug fallback", () => {
  const outlineLine = "- hero | Set the value proposition."
  function outlineRaw(title: string, slug?: string): string {
    return [
      "[title]",
      title,
      "[/title]",
      ...(slug === undefined ? [] : ["[slug]", slug, "[/slug]"]),
      "[outline]",
      outlineLine,
      "[/outline]",
    ].join("\n")
  }

  test("falls back to the title's slug when the AI slug has no ASCII letters", () => {
    expect(assembleOutline(outlineRaw("About", "о-нас"), INSTALLED_BLOCK_TYPES).slug).toBe("about")
  })

  test("hashes the title, not the AI slug, for a non-Latin title", () => {
    expect(assembleOutline(outlineRaw("Иван", "иван"), INSTALLED_BLOCK_TYPES).slug).toBe(
      "page-114d4170"
    )
  })

  test("hashes the title when a non-Latin title has no slug block", () => {
    expect(assembleOutline(outlineRaw("Иван"), INSTALLED_BLOCK_TYPES).slug).toBe("page-114d4170")
  })

  test("passes an ASCII AI slug through unchanged", () => {
    expect(assembleOutline(outlineRaw("Иван", "ivan-page"), INSTALLED_BLOCK_TYPES).slug).toBe(
      "ivan-page"
    )
  })
})

describe("assembleBlock", () => {
  test("assembles editorial copy and ignores nothing it was not asked for", () => {
    const block = assembleCompleteFixture(
      "hero",
      [
        "[primary.eyebrow]New season[/primary.eyebrow]",
        "[primary.description]Clean energy that grows with you.[/primary.description]",
      ].join("\n")
    )
    expect(block.type).toBe("hero")
    expect(JSON.stringify(block)).toContain("Clean energy that grows with you.")
    expect(block.primary).toMatchObject({ eyebrow: "New season" })
    expect(validate(installedBlockValidator, block)).toBe(true)
  })

  test("a field the definition does not offer refuses instead of reaching the block", () => {
    // Structural fields (a link, an image, a button) are never the AI's to write.
    const raw = [
      "[primary.description]Copy.[/primary.description]",
      "[primary.eyebrowLink]https://evil.example.com[/primary.eyebrowLink]",
    ].join("\n")
    expect(() => assembleBlock("hero", raw)).toThrow("AI_JOB_REQUIRED_FIELDS_MISSING")
    expect(JSON.stringify(assemblePageCreatorBlock("hero", raw).block)).not.toContain("evil.example.com")
  })

  test("a missing required field refuses with the named gap; a complete answer is accepted", () => {
    expect.assertions(3)
    try {
      assembleBlock("hero", "model returned no tags")
    } catch (error) {
      const data = (error as { data?: { code?: string; gaps?: { field: string }[] } }).data
      expect(data?.code).toBe("AI_JOB_REQUIRED_FIELDS_MISSING")
      expect(data?.gaps?.map((gap) => gap.field)).toContain("primary.description")
    }
    expect(assembleCompleteFixture("hero", "[primary.description]Copy.[/primary.description]").type).toBe("hero")
  })

  test("a grey placeholder image and unresolved destinations remain proposals", () => {
    const block = assembleCompleteFixture("hero", "[primary.description]Copy.[/primary.description]")
    if (block.type !== "hero") throw new Error("Expected a hero block")
    expect(block.items).toHaveLength(0)
    expect(JSON.stringify(block.primary.image)).toContain("placeholder")
  })

  test("a heading with emphasis is built in a strict canonical shape", blockProfile(["contact-form"]), () => {
    const block = assembleContactForm("[primary.heading]A headline with **emphasis**[/primary.heading]")
    const field = installedBlockDefinition("contact-form").primary.config.fields.heading
    expect(validateStrict(resolveFieldContract(field.config), block.primary.heading)).toEqual({ ok: true })
    expect(block.primary.heading).toContain("bold")
    expect(writeBlockFields(block).value).toEqual(block)
  })
})

describe("Writing instructions come from the block definition", () => {
  test.each(["hero", "rich-text"] as const)("%s lists the writable fields and not the aiHint field text", (type) => {
    const instructions = buildBlockFieldInstructions(type)
    const def = readInstalledBlockDefinition(type)
    for (const field of blockOutputShape(def).filter((entry) => entry.writable)) {
      expect(instructions).toContain(`[${field.path}]\n${field.required ? "required" : "optional, omit if not useful"}; ${field.kind}`)
    }
    expect(instructions).toContain(`Section purpose (guidance only): ${def.aiHint.purpose}`)
    expect(instructions).not.toContain(def.aiHint.fields)
    // Fields the writer cannot write are never asked for.
    expect(instructions).not.toContain("[primary.image]")
  })

  test("Writing and the Page creator read one set of lines", () => {
    expect(buildBlockFieldInstructions("hero")).toBe(buildPageCreatorFieldInstructions("hero"))
  })

  test("one repair names the missing fields in the prompt", () => {
    const input = buildBlockGenerationInput({
      systemTemplate: "S",
      userTemplate: "{brief}",
      language: "English",
      blockType: "hero",
      brief: "A solar company",
      missingFields: ["primary.description"],
    })
    expect(input.prompt).toContain("Repair the previous response. Missing or invalid fields: primary.description.")
  })
})

describe("writeBlockWithOneRepair", () => {
  const complete = { text: completeFixtureText("hero", "[primary.description]Copy.[/primary.description]") }
  const gap = { text: "no tags at all" }

  test("a complete first answer makes one call", async () => {
    const generate = vi.fn(async () => complete)
    const { block, results } = await writeBlockWithOneRepair("hero", generate)
    expect(block.type).toBe("hero")
    expect(results).toHaveLength(1)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  test("a missing required field gets exactly one repair, naming the field", async () => {
    const generate = vi.fn(async (missing?: readonly string[]) => (missing ? complete : gap))
    const { results } = await writeBlockWithOneRepair("hero", generate)
    expect(results).toHaveLength(2)
    expect(generate).toHaveBeenCalledTimes(2)
    expect(generate.mock.calls[1]![0]).toContain("primary.description")
  })

  test("a second gap refuses with AI_JOB_REQUIRED_FIELDS_MISSING and no third call", async () => {
    const generate = vi.fn(async () => gap)
    await expect(writeBlockWithOneRepair("hero", generate)).rejects.toMatchObject({
      data: { code: "AI_JOB_REQUIRED_FIELDS_MISSING" },
    })
    expect(generate).toHaveBeenCalledTimes(2)
  })
})

describe("refineRichTextSegments", () => {
  test("rewrites text while preserving rich-text marks and attributes", async () => {
    const input = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "click here",
              marks: [{ type: "link", attrs: { href: "/contact" } }],
            },
          ],
        },
      ],
    })

    const output = await refineRichTextSegments(input, async (text) =>
      text.toUpperCase()
    )

    expect(JSON.parse(output).content[0].content[0]).toEqual({
      type: "text",
      text: "CLICK HERE",
      marks: [{ type: "link", attrs: { href: "/contact" } }],
    })
  })
})

describe("title field-generation prompt", () => {
  test("uses a concise title instruction and preserves the legacy rich-text prompt", () => {
    const common = {
      systemTemplate: "System {language} {blockType}",
      userTemplate: "Saved brief: {brief}",
      language: "English",
      blockType: "contact-form",
      brief: "A clear question",
      fieldLabel: "question",
      format: "richText" as const,
    }
    const title = buildFieldGenerationInput({
      ...common,
      contract: "title",
    })
    const legacy = buildFieldGenerationInput(common)

    expect(title.prompt).toContain("Write one concise title")
    expect(title.prompt).toContain(
      "Do NOT use labels, links, heading tags, JSON"
    )
    expect(title.prompt).not.toContain("1–3 short paragraphs")
    expect(legacy.prompt).toContain("Output 1–3 short paragraphs")
    expect(legacy.prompt).toContain("Do NOT use links, headings, lists, code")
  })
})

describe("installed AI block profile", () => {
  test.each(["site-search", "cta-band"])(
    "refuses parked %s before AI generation",
    (type) =>
      expect(() => assertBlockType(type)).toThrow(`UNKNOWN_BLOCK_TYPE: ${type}`)
  )
  test.each(INSTALLED_BLOCK_TYPES)(
    "preserves normalized installed %s assembly",
    (type) => {
      // The fullest answer the prompt permits assembles for every shipped type.
      const raw = fullSentinelOutput(type)
      expect(assertBlockType(type)).toBe(type)
      const assembled = assembleCompleteFixture(type, raw)
      expect(assembled.type).toBe(type)
      expect(validate(installedBlockValidator, assembled)).toBe(true)
      const normalized = writeBlockFields(assembled).value
      expect(normalized.type).toBe(type)
      expect(validate(installedBlockValidator, normalized)).toBe(true)
    }
  )
})

test.each(["hero", fixtureCardsType] as const)(
  "%s AI assembly emits descriptor-valid paragraph bodies",
  (type) => {
    const body = "First **bold** paragraph.\n\nSecond paragraph."
    const raw =
      type === fixtureCardsType
        ? `[primary.heading]Features[/primary.heading]\n[primary.intro]${body}[/primary.intro]\n[items[].title]["Fast"][/items[].title]\n[items[].body]["Useful body copy."][/items[].body]`
        : `[primary.description]${body}[/primary.description]`
    const assembled = assembleCompleteFixture(type, raw)
    const primary = assembled.primary as Record<string, unknown>
    const json = primary[
      type === fixtureCardsType ? "intro" : "description"
    ] as string
    expect(validateStrict(type === "hero" ? "inline" : "basic", json)).toEqual({ ok: true })
    expect(JSON.parse(json).content.length).toBeGreaterThan(0)
    expect(() => writeBlockFields(assembled, "en")).not.toThrow()
    for (const presentationIdV1 of type === "hero"
      ? ["default", "centered"]
      : [undefined]) {
      const written = writeBlockFields(
        { ...assembled, ...(presentationIdV1 ? { presentationIdV1 } : {}) },
        "en"
      ).value
      const writtenBody =
        type === fixtureCardsType
          ? asFixtureCards(written).primary.intro
          : written.type === "hero"
            ? written.primary.description
            : undefined
      expect(writtenBody).toBe(json)
      if (presentationIdV1) expect(written).toMatchObject({ presentationIdV1 })
    }
  }
)

test("whole-block assembly writes the model's item copy", blockProfile([]), () => {
  const assembled = asFixtureCards(assembleCompleteFixture(fixtureCardsType,
    '[primary.heading]Features[/primary.heading]\n[primary.intro]Generated intro.[/primary.intro]\n[items[].title]["Fast"][/items[].title]\n[items[].body]["Model item copy."][/items[].body]\n[items[].icon]["Zap"][/items[].icon]'
  ))
  expect(assembled.items).toHaveLength(1)
  expect(assembled.items[0]!.icon).toBe("Zap")
  expect(textOf(assembled.items[0]!.title)).toBe("Fast")
  expect(textOf(assembled.items[0]!.body)).toBe("Model item copy.")
  expect(writeBlockFields(fixtureAsBlock(assembled), "en").value).toEqual(assembled)
})

/** Plain text of a stored rich-text value (PM-JSON string), blocks joined by "\n". */
function textOf(value: unknown): string {
  if (typeof value !== "string") return String(value)
  let doc: unknown
  try {
    doc = JSON.parse(value)
  } catch {
    return value
  }
  const out: string[] = []
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return
    const n = node as { type?: string; text?: string; content?: unknown[] }
    if (n.type === "text" && typeof n.text === "string") out.push(n.text)
    for (const child of n.content ?? []) walk(child)
    if (
      ["paragraph", "heading", "listItem"].includes(n.type ?? "") &&
      out.length
    )
      out.push("\n")
  }
  walk(doc)
  return out.join("").trim()
}

function nodeTypes(value: string): string[] {
  const types: string[] = []
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return
    const n = node as { type?: string; content?: unknown[] }
    if (n.type) types.push(n.type)
    for (const child of n.content ?? []) walk(child)
  }
  walk(JSON.parse(value))
  return types
}

describe("assembleBlock list items", () => {
  test("fixture cards keep three cards with title and body", () => {
    const block = asFixtureCards(assembleCompleteFixture(
      fixtureCardsType,
      [
        "[primary.heading]Why us[/primary.heading]",
        '[items[].icon]["Zap","Globe","Shield"][/items[].icon]',
        '[items[].title]["Fast","Everywhere","Safe"][/items[].title]',
        '[items[].body]["Quick **start**.","Any device.","Built-in protection."][/items[].body]',
      ].join("\n")
    ))
    expect(block.items.map((item) => textOf(item.title))).toEqual([
      "Fast",
      "Everywhere",
      "Safe",
    ])
    expect(block.items.map((item) => item.icon)).toEqual([
      "Zap",
      "Globe",
      "Shield",
    ])
    expect(textOf(block.items[0]!.body)).toBe("Quick start.")
    expect(block.items[0]!.body).toContain("bold")
    expect(new Set(block.items.map((item) => item.itemId)).size).toBe(3)
  })

  test("list assembly keeps item titles and bodies", blockProfile([]), () => {
    const block = asFixtureCards(assembleCompleteFixture(fixtureCardsType,
      '[primary.heading]Questions[/primary.heading]\n[items[].title]["How does it work?","Can I cancel?"][/items[].title]\n[items[].body]["You sign up.","Yes, any time."][/items[].body]\n[items[].icon]["Zap","Globe"][/items[].icon]'
    ))
    expect(block.items.map((item) => textOf(item.title))).toEqual([
      "How does it work?",
      "Can I cancel?",
    ])
    expect(block.items.map((item) => textOf(item.body))).toEqual([
      "You sign up.",
      "Yes, any time.",
    ])
  })

  test("a list above its maximum refuses instead of being cut silently", blockProfile([]), () => {
    const rows = JSON.stringify(Array.from({ length: 8 }, (_, at) => `T${at}`))
    const values = JSON.stringify(Array.from({ length: 8 }, (_, at) => `B${at}`))
    const raw = `[primary.heading]Q[/primary.heading]\n[items[].title]${rows}[/items[].title]\n[items[].body]${values}[/items[].body]`
    expect(() => assembleBlock(fixtureCardsType, raw)).toThrow("AI_JOB_REQUIRED_FIELDS_MISSING")
  })
})

describe("D1 button controls stay outside AI output", () => {
  test("ignores icon and placement and refuses controls as editorial output", () => {
    const definition = readInstalledBlockDefinition(fixtureButtonsType)!
    const shape = blockOutputShape(definition)
    for (const field of ["icon", "iconPlacement", "withIcon"])
      expect(shape.filter((r) => r.writable).some((r) => r.path.endsWith(`.${field}`))).toBe(false)
    expect(buildBlockFieldInstructions(fixtureButtonsType)).not.toContain("[items[].icon")
    expect(assemblePageCreatorBlock(fixtureButtonsType, "[items[].icon]\n[\"Mail\"]\n[/items[].icon]").parseGaps)
      .toContainEqual({ code: "parse_gap", field: "output" })
  })
})

describe("Hero button labels are owner-only", () => {
  test("the writable shape excludes required button labels", () => {
    const writable = blockOutputShape(readInstalledBlockDefinition("hero")).filter((field) => field.writable).map((field) => field.path)
    expect(writable).not.toContain("items[].label")
    const block = assembleCompleteFixture("hero", "[primary.description]Copy.[/primary.description]")
    if (block.type !== "hero") throw new Error("type")
    expect(block.items).toHaveLength(0)
  })
})

describe("assembleBlock Markdown blocks", () => {
  const body = [
    "## A small team in Lyon",
    "",
    "We build **calm** websites.",
    "",
    "- Fast",
    "- Clear",
    "",
    "## How we work",
    "",
    "1. Talk",
    "2. Plan",
    "3. Work",
  ].join("\n")

  test("rich-text gets headings, lists and a bold mark, with no raw markers", () => {
    const block = assembleCompleteFixture("rich-text", `[primary.body]\n${body}\n[/primary.body]`)
    if (block.type !== "rich-text") throw new Error("type")
    const json = block.primary.body
    const doc = JSON.parse(json)
    const types = nodeTypes(json)
    expect(types.filter((type) => type === "heading")).toHaveLength(2)
    expect(types).toContain("bulletList")
    expect(types).toContain("orderedList")
    expect(types.filter((type) => type === "listItem")).toHaveLength(5)
    expect(json).toContain('"type":"bold"')
    expect(doc.content[0].attrs.level).toBe(2)
    const texts: string[] = []
    const walk = (node: { type?: string; text?: string; content?: unknown[] }) => {
      if (node.type === "text") texts.push(node.text!)
      for (const child of node.content ?? []) walk(child as typeof node)
    }
    walk(doc)
    for (const text of texts) expect(text).not.toMatch(/^(#|- |\* |\d+\. )/)
    expect(validateStrict("full", json)).toEqual({ ok: true })
    expect(writeBlockFields(block, "en").value).toEqual(block)
  })

  test("a contract that refuses the formatting keeps readable paragraphs", blockProfile([]), () => {
    const block = assembleCompleteFixture("hero", "[primary.description]## Heading\n\n- one\n- two[/primary.description]")
    if (block.type !== "hero") throw new Error("Expected inline fixture")
    const types = nodeTypes(block.primary.description)
    expect(types).not.toContain("heading")
    expect(types).not.toContain("bulletList")
    expect(textOf(block.primary.description)).toContain("one")
  })

  test("links, quotes and code stay readable as paragraphs in the body", () => {
    const block = assembleCompleteFixture(
      "rich-text",
      "[primary.body]\n> a quote\n\n```\nlet x = 1\n```\n\nSee [our work](https://example.com/work).\n[/primary.body]"
    )
    if (block.type !== "rich-text") throw new Error("type")
    const text = textOf(block.primary.body)
    expect(text).toContain("a quote")
    expect(text).toContain("let x = 1")
    expect(text).toContain("our work")
    expect(text).not.toContain("example.com")
    expect(nodeTypes(block.primary.body)).not.toContain("blockquote")
  })
})

test.each([
  ["Fixture intro", fixtureCardsType, "primary.intro", undefined],
  ["Fixture item body", fixtureCardsType, "items[0].body", undefined],
  [
    "Hero default",
    "hero",
    "primary.description",
    "default",
  ],
  [
    "Hero centered",
    "hero",
    "primary.description",
    "centered",
  ],
] as const)(
  "shared per-field AI assembly preserves strict paragraph blocks through the addressed writer for %s",
  (_label, type, fieldPath, presentationIdV1) => {
    const sample = createSampleBlock(type)
    const descriptor = readInstalledBlockDefinition(type)
    const fields: LeafVisit[] = []
    walkValue(
      descriptor.primary,
      sample.primary,
      (leaf) => fields.push(leaf),
      "primary"
    )
    if (descriptor.items && "items" in sample)
      walkValue(
        descriptor.items,
        sample.items,
        (leaf) => fields.push(leaf),
        "items"
      )
    const field = fields.find((field) => field.path === fieldPath)
    if (!field || field.def.kind !== "richText")
      throw new Error("Expected actual sample rich-text field")
    const contract = resolveFieldContract(field.def.config)
    // The Hero description is one inline paragraph field; the fixture bodies are basic.
    expect(contract.contract).toBe(type === "hero" ? "inline" : "basic")
    const generationInput = buildFieldGenerationInput({
      systemTemplate: "Write in {language} for {blockType}.",
      userTemplate: "Brief: {brief}",
      language: "English",
      blockType: type,
      brief: "Explain the value.",
      fieldLabel: fieldPath,
      format: "richText",
      contract: contract.contract,
    })
    expect(generationInput.prompt).toContain(
      "Output 1–3 short paragraphs separated by blank lines"
    )
    // This is the shared per-field assembly used by generateRichText; no model,
    // engine transport or whole-block Features item generation is claimed.
    const modelOutput = "First **bold** paragraph.\n\nSecond paragraph."
    const value = JSON.stringify(
      buildFieldDoc(modelOutput, contract.contract, contract.headingRole, {
        emphasis: true,
      })
    )
    expect(validateStrict(contract, value)).toEqual({ ok: true })
    expect(JSON.parse(value).content).toHaveLength(2)
    expect(
      JSON.parse(value).content.every(
        (block: { type: string }) => block.type === "paragraph"
      )
    ).toBe(true)
    if (type === fixtureCardsType) {
      const cards = asFixtureCards(sample)
      if (fieldPath === "items[0].body") cards.items[0]!.body = value
      else cards.primary.intro = value
    } else if (sample.type === "hero") sample.primary.description = value
    const written = writeBlockFields(
      { ...sample, ...(presentationIdV1 ? { presentationIdV1 } : {}) },
      "en"
    ).value
    const writtenFields: LeafVisit[] = []
    walkValue(
      descriptor.primary,
      written.primary,
      (leaf) => writtenFields.push(leaf),
      "primary"
    )
    if (descriptor.items && "items" in written)
      walkValue(
        descriptor.items,
        written.items,
        (leaf) => writtenFields.push(leaf),
        "items"
      )
    expect(writtenFields.find((field) => field.path === fieldPath)?.value).toBe(
      value
    )
    expect(written.id).toBe(sample.id)
    if (presentationIdV1) expect(written).toMatchObject({ presentationIdV1 })
  }
)

describe("block wording", () => {
  test("fixed content prompts never say section", () => {
    const content = AGENTS.content
    const texts = [
      content.defaultSystemPrompt,
      META_INSTRUCTIONS,
    ]
    for (const text of texts) expect(text).not.toMatch(/\bsection\b/i)
  })
})

// A2 walk J7: the block menu's module rule also decides the Page creator list,
// so the planner prompt and its outline never carry a block whose module is off.
describe("Page creator list follows module state", () => {
  test("a block whose module is off or unknown is never offered", blockProfile(["contact-form"]), () => {
    expect(pageCreatorBlockTypes([], { form: true })).toContain("contact-form")
    for (const availability of [{ form: false }, {}] as Record<string, boolean>[]) {
      const offered = pageCreatorBlockTypes([], availability)
      expect(offered).not.toContain("contact-form")
      expect(offered).toContain("rich-text")
      expect(buildOutlineInstructions(offered)).not.toContain("- contact-form — ")
      expect(assembleOutline("[title]\nA\n[/title]\n[outline]\n- contact-form | Contact us\n- rich-text | Body\n[/outline]", offered).outline)
        .toEqual([{ type: "rich-text", purpose: "Body" }])
    }
  })
})

// The Rich text section heading is optional: the page creator must still
// offer Rich text and accept an AI answer without a heading.
describe("Rich text section heading is required", () => {
  test("the page creator offers Rich text and reports a missing heading", blockProfile(["rich-text"]), () => {
    expect(pageCreatorBlockTypes([], { form: true })).toContain("rich-text")
    const full = assemblePageCreatorBlock("rich-text", fullSentinelOutput("rich-text"))
    expect(full.parseGaps).toEqual([])
    expect(isRichTextEmpty((full.block.primary as Record<string, unknown>).heading)).toBe(false)
    const bodyOnly = fullSentinelOutput("rich-text")
      .split("\n")
      .filter((line) => !line.includes("heading"))
      .join("\n")
    const parsed = assemblePageCreatorBlock("rich-text", bodyOnly)
    expect(parsed.parseGaps).toEqual([{ code: "parse_gap", field: "primary.heading" }])
    expect(blockFieldGaps(readInstalledBlockDefinition("rich-text")!, parsed.block)).toEqual([expect.objectContaining({ path: "primary.heading", code: "required_empty" })])
  })
})
