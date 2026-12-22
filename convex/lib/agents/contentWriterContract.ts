import { readInstalledBlockDefinition } from "@/convex/lib/blocks"
import { isBlockModuleAvailable } from "@/convex/lib/blocks/identity"
import { withSlugFallback } from "../contentTypes/routing"
import { writeBlockFields } from "../richtext/write"
import { validate } from "convex-helpers/validators"
import { ConvexError } from "convex/values"
import { blockFieldGaps, blockOutputShape, isOptionalField } from "../blocks/requiredFields"
import { walkDef } from "../blocks/walk"
import { buildContextSection, type PageContext } from "./pageContext"
import { renderTemplate } from "./registry"
import { buildFieldDoc } from "../richtext/build"
import { resolveFieldContract, type FieldContract } from "../richtext/contracts"
import {
  collectTextSegments,
  parsePMDoc,
  replaceTextSegments,
} from "../richtext/pmText"
import {
  activeBlockTypes,
  createDefaultBlock,
  installedBlockValidator,
  INSTALLED_BLOCK_TYPES,
  type Primitive,
  type InstalledBlock,
  type InstalledBlockType,
} from "../blocks"
import { MAX_CONCURRENT_LLM_CALLS, Semaphore } from "../semaphore"

export type PageMeta = {
  metaTitle: string
  metaDescription: string
}

export type ContentSystemInput = {
  systemTemplate: string
  language: string
  blockType: string
  context?: PageContext
  brandVoice?: string
}

export function buildContentSystemInstructions({
  systemTemplate,
  language,
  blockType,
  context,
  brandVoice,
}: ContentSystemInput): string {
  const head = renderTemplate(systemTemplate, { language, blockType })
  const tail = buildContextSection(context, brandVoice)
  return tail ? `${head}\n\n${tail}` : head
}

export type ContentGenerationInput = {
  instructions: string
  prompt: string
}

export type FieldGenerationInput = ContentSystemInput & {
  userTemplate: string
  brief: string
  fieldLabel: string
  format: "plain" | "richText"
  contract?: FieldContract
}

export function buildFieldGenerationInput(
  input: FieldGenerationInput
): ContentGenerationInput {
  const fieldInstructions =
    input.format === "richText" && input.contract === "title"
      ? `Write one concise title for the "${input.fieldLabel}" field only. Output plain text, with optional light **bold** or *italic* emphasis and line breaks if useful. Do NOT use labels, links, heading tags, JSON, or Markdown structure.`
      : input.format === "richText"
        ? `Write the "${input.fieldLabel}" field only. Output 1–3 short paragraphs separated by blank lines. You may use **bold** and *italic* for light emphasis (sparingly). Do NOT use links, headings, lists, code, or any other Markdown.`
        : `Write the "${input.fieldLabel}" field only. Output one short plain-text value, no labels, no quotes, no Markdown.`
  return {
    instructions: buildContentSystemInstructions(input),
    prompt: `${renderTemplate(input.userTemplate, { brief: input.brief })}\n\n${fieldInstructions}`,
  }
}

export type RefinementGenerationInput = Omit<
  ContentSystemInput,
  "blockType"
> & {
  text: string
  instruction: string
  fieldLabel: string
}

export function buildRefinementGenerationInput(
  input: RefinementGenerationInput
): ContentGenerationInput | undefined {
  if (!input.text.trim()) return undefined
  return {
    instructions: buildContentSystemInstructions({
      ...input,
      blockType: "content",
    }),
    prompt: [
      `Rewrite the "${input.fieldLabel}" content below in ${input.language}, following the user's instruction. Preserve the meaning and keep it on-topic.`,
      "",
      `Instruction: ${input.instruction.trim()}`,
      "",
      "Output ONLY the revised value — no commentary, no labels, no quotes, no Markdown, no links.",
      "",
      "Content:",
      input.text.trim(),
    ].join("\n"),
  }
}

export function assembleRefinedText(
  original: string,
  rawOutput: string
): string {
  const leading = original.match(/^\s*/)?.[0] ?? ""
  const trailing = original.match(/\s*$/)?.[0] ?? ""
  const refined = stripWrappingQuotes(rawOutput.trim())
  return refined ? leading + refined + trailing : original
}

export type BlockGenerationInput = Omit<ContentSystemInput, "blockType"> & {
  userTemplate: string
  blockType: InstalledBlockType
  brief: string
  /** Fields the previous answer left empty: asks for one repair. */
  missingFields?: readonly string[]
}

/** The one repair sentence, shared by Writing, page fill and the Page creator. */
function repairNote(missingFields: readonly string[] | undefined): string[] {
  return missingFields?.length
    ? ["", `Repair the previous response. Missing or invalid fields: ${missingFields.join(", ")}. Return the complete section with these fields filled.`]
    : []
}

export function buildBlockGenerationInput(
  input: BlockGenerationInput
): ContentGenerationInput {
  const brief = [input.brief, ...repairNote(input.missingFields)].join("\n")
  return {
    instructions: buildContentSystemInstructions(input),
    prompt: `${renderTemplate(input.userTemplate, { brief })}\n\n${buildBlockFieldInstructions(input.blockType)}`,
  }
}

export type PageFillGenerationInput = Omit<BlockGenerationInput, "brief"> & {
  pageBrief: string
  purpose: string
  outputContract?: "page-creator"
}

export function buildPageFillGenerationInput(
  input: PageFillGenerationInput
): ContentGenerationInput {
  const brief = [
    `Page-level brief: ${input.pageBrief.trim()}`,
    "",
    `This "${input.blockType}" block's purpose on the page: ${input.purpose.trim()}`,
  ].join("\n")
  return buildBlockGenerationInput({
    systemTemplate: input.systemTemplate,
    userTemplate: input.userTemplate,
    language: input.language,
    blockType: input.blockType,
    brief,
    missingFields: input.missingFields,
    context: input.context,
    brandVoice: input.brandVoice,
  })
}

export const META_TITLE_MAX = 60
export const META_DESCRIPTION_MAX = 160
export const OUTLINE_MAX_BLOCKS = 8

/** Mechanical metadata constraints appended after the page summary. */
export const META_INSTRUCTIONS = [
  "Write SEO metadata for the page summarised above (page title + block",
  "contents). Output ONLY the two tagged fields below — no preamble, no",
  "explanation, no Markdown, no quotes, no labels other than the tags.",
  "",
  `[metaTitle]`,
  `One line, ≤ ${META_TITLE_MAX} characters, no trailing punctuation,`,
  `no site name suffix. Lead with the page's topic, not the brand.`,
  `[/metaTitle]`,
  "",
  `[metaDescription]`,
  `One line, ≤ ${META_DESCRIPTION_MAX} characters. A neutral, factual`,
  `summary of what the page covers. No clickbait, no marketing fluff,`,
  `no questions, no first person.`,
  `[/metaDescription]`,
].join("\n")

export function buildPageMetaGenerationInput(
  input: Omit<ContentSystemInput, "blockType" | "context"> & {
    context: PageContext
  }
): ContentGenerationInput {
  return {
    instructions: buildContentSystemInstructions({
      ...input,
      blockType: "page",
    }),
    prompt: META_INSTRUCTIONS,
  }
}

/** Assemble page metadata from the content writer's labeled response format. */
export function assembleMeta(raw: string): PageMeta {
  const fieldsByLabel = parseLabeled(raw, ["metaTitle", "metaDescription"])
  return {
    metaTitle: capWords(
      stripWrappingQuotes(fieldsByLabel.metaTitle ?? ""),
      META_TITLE_MAX
    ),
    metaDescription: capWords(
      stripWrappingQuotes(fieldsByLabel.metaDescription ?? ""),
      META_DESCRIPTION_MAX
    ),
  }
}

export type PageOutline = PageMeta & {
  heading?: string
  title: string
  slug: string
  outline: { type: InstalledBlockType; purpose: string }[]
}

/**
 * `blockTypes` is the Page creator's list (`pageCreatorBlockTypes` below):
 * the planner is offered, and keeps, only active blocks whose fullest
 * permitted answer the production assembler and Accept take.
 */
export function buildOutlineInstructions(
  blockTypes: readonly InstalledBlockType[],
  contentTypeLabel = "Page"
): string {
  return [
    `Plan one ${contentTypeLabel} for the brief above. Output ONLY the tagged fields below.`,
    "Do not add explanation, Markdown, or quotes around values.",
    "",
    "Available block types (pick from these exact slugs — no others):",
    renderBlockCatalog(blockTypes),
    "",
    "[title]",
    "Page title in ≤ 8 words, plain text.",
    "[/title]",
    "",
    "[slug]",
    "kebab-case URL slug, lowercase, ASCII letters/digits/hyphens only.",
    "[/slug]",
    "",
    `[metaTitle]`,
    `≤ ${META_TITLE_MAX} characters, plain text.`,
    `[/metaTitle]`,
    "",
    `[metaDescription]`,
    `≤ ${META_DESCRIPTION_MAX} characters, plain text, factual.`,
    `[/metaDescription]`,
    "",
    "[outline]",
    `Between 1 and ${OUTLINE_MAX_BLOCKS} sections, one per line, in this exact format:`,
    "- <block-type> | <one short sentence describing this block's purpose on the page>",
    "Pick the block mix that best fits the brief. An opener (opensPage) may appear only as the first section and only once. Other types may repeat if useful.",
    "[/outline]",
  ].join("\n")
}

export type PageOutlineGenerationInput = Omit<
  ContentSystemInput,
  "blockType" | "context"
> & {
  userTemplate: string
  brief: string
  blockTypes: readonly InstalledBlockType[]
  contentTypeLabel?: string
}

export function buildPageOutlineGenerationInput(
  input: PageOutlineGenerationInput
): ContentGenerationInput {
  return {
    instructions: buildContentSystemInstructions({
      systemTemplate: input.systemTemplate,
      language: input.language,
      blockType: input.contentTypeLabel ?? "Page",
      brandVoice: input.brandVoice,
    }),
    prompt: `${renderTemplate(input.userTemplate, { brief: input.brief })}\n\n${buildOutlineInstructions(input.blockTypes, input.contentTypeLabel)}`,
  }
}

export function assembleOutline(
  raw: string,
  blockTypes: readonly InstalledBlockType[]
): PageOutline {
  const fieldsByLabel = parseLabeled(raw, [
    "title",
    "slug",
    "metaTitle",
    "metaDescription",
    "outline",
  ])

  const title = capWords(
    stripWrappingQuotes(fieldsByLabel.title ?? ""),
    META_TITLE_MAX
  )
  const metaTitle = capWords(
    stripWrappingQuotes(fieldsByLabel.metaTitle ?? ""),
    META_TITLE_MAX
  )
  const metaDescription = capWords(
    stripWrappingQuotes(fieldsByLabel.metaDescription ?? ""),
    META_DESCRIPTION_MAX
  )
  const slugSource = stripWrappingQuotes(fieldsByLabel.slug ?? "") || title
  // The fallback is keyed on the title, never on the AI's slug block, so a
  // non-ASCII slug cannot hash to a different address than create's
  // generateSlug(title) would give the same page.
  const slug =
    slugifyServer(slugSource) || withSlugFallback(title, slugifyServer(title))

  const outline: PageOutline["outline"] = []
  if (fieldsByLabel.outline) {
    for (const line of parseList(fieldsByLabel.outline)) {
      const match = line.match(/^([\w-]+)\s*[|—–-]\s*(.+)$/)
      if (!match) continue
      const rawType = match[1]!.toLowerCase()
      const purpose = stripWrappingQuotes(match[2]!.trim())
      if (!purpose) continue
      // Archived and invented types are dropped; the valid rows stay.
      if ((blockTypes as readonly string[]).includes(rawType)) {
        const type = rawType as InstalledBlockType
        if (readInstalledBlockDefinition(type).opensPage && outline.length !== 0) continue
        outline.push({ type, purpose })
      }
      if (outline.length >= OUTLINE_MAX_BLOCKS) break
    }
  }

  if (outline.length === 0) {
    throw new ConvexError(
      "OUTLINE_EMPTY: the model did not propose any valid sections. Try a different brief."
    )
  }

  return { title, slug, metaTitle, metaDescription, outline }
}

/**
 * The one set of field lines every AI writer reads: built from the block
 * definition (`blockOutputShape`), with `aiHint.purpose` as guidance only.
 * Writing, page fill and the Page creator share it. Only the Block creator
 * still reads `aiHint.fields`.
 */
export function buildBlockFieldInstructions(blockType: InstalledBlockType): string {
  const definition = readInstalledBlockDefinition(blockType)
  const writable = blockOutputShape(definition).filter((field) => field.writable)
  const bounds: string[] = []
  for (const [path, root] of Object.entries({ primary: definition.primary, ...(definition.items ? { items: definition.items } : {}) })) {
    walkDef(root, ({ def, path }) => {
      if (def.kind !== "list" || !writable.some((field) => field.path.startsWith(`${path}[]`))) return
      const max = Math.min((def.config.max as number | undefined) ?? 24, 24)
      bounds.push(`${path}: ${Math.max(1, (def.config.min as number | undefined) ?? 0)}–${max} rows (maximum ${max}). Use aligned leaf-tag arrays${path.includes("[]") ? " for each parent row" : ""}; nested lists use nested arrays.`)
    }, { path })
  }
  return [
    `Section purpose (guidance only): ${definition.aiHint.purpose}`,
    "Return only these matching tagged fields, with each opening tag at the start of a line.",
    "Use plain text for text fields; light Markdown emphasis and paragraphs for rich text. No links or images.",
    "For a path containing [], supply a JSON array of text values in row order; nested lists use nested arrays. Align all arrays for the same list. At most 24 rows and 2 list levels, subject to the definition's lower maximum.",
    "Fill every editorial text field listed below. Each listed list needs at least one row (or its higher declared minimum). Destinations, images, links and their paired labels are left blank for the owner before publication.",
    ...bounds,
    ...writable.map((field) =>
      `[${field.path}]\n${field.required ? "required" : "setting"}; ${field.kind}${field.path.includes("[]") ? "; JSON array of values" : ""}\n[/${field.path}]`
    ),
  ].join("\n\n")
}


/** The Page creator reads the same definition-built lines as Writing. */
export const buildPageCreatorFieldInstructions = buildBlockFieldInstructions

export type PageCreatorParseGap = { code: "parse_gap" | "list_overflow"; field: string }
export type PageCreatorParseResult = { block: InstalledBlock; parseGaps: PageCreatorParseGap[] }

/** Strict Page creator admission. Unknown fields never reach the stored block. */
export function assemblePageCreatorBlock(
  blockType: InstalledBlockType,
  raw: string
): PageCreatorParseResult {
  const def = readInstalledBlockDefinition(blockType)
  const shape = blockOutputShape(def).filter((field) => field.writable)
  const allowed = new Map(shape.map((field) => [field.path, field]))
  const values = new Map<string, unknown>()
  const gaps = new Set<string>()
  const overflow = new Set<string>()
  const parseGaps = (): PageCreatorParseGap[] => [
    ...[...gaps].map((field) => ({ code: "parse_gap" as const, field })),
    ...[...overflow].map((field) => ({ code: "list_overflow" as const, field })),
  ]
  // Brackets within ordinary rich text are not a field delimiter.
  const tags = /^[ \t]*\[([A-Za-z][\w.\[\]-]*)\]([\s\S]*?)\[\/\1\]/gm
  for (const match of raw.matchAll(tags)) {
    const path = match[1]!
    if (!allowed.has(path) || values.has(path)) { gaps.add(allowed.has(path) ? path : "output"); continue }
    const text = match[2]!.trim()
    if (!path.includes("[]")) { values.set(path, text); continue }
    try {
      const rows: unknown = JSON.parse(text)
      if (!Array.isArray(rows)) throw new Error("Expected rows")
      values.set(path, rows)
    } catch { gaps.add(path) }
  }

  function build(field: Primitive, path: string, indices: number[] = []): unknown {
    if (field.kind === "group") {
      // An omitted optional group stays absent. Its structural defaults (false,
      // zero, selected enum) must not activate required editorial siblings.
      if (isOptionalField(field) && ![...values].some(([key, supplied]) => {
        if (!key.startsWith(`${path}.`)) return false
        let value = supplied
        for (const index of indices) value = Array.isArray(value) ? value[index] : undefined
        return value !== undefined
      })) return undefined
      const value = structuredClone(field.default) as Record<string, unknown>
      for (const [key, child] of Object.entries(field.config.fields as Record<string, Primitive>)) {
        const built = build(child, `${path}.${key}`, indices)
        if (built === undefined) delete value[key]
        else value[key] = built
      }
      return value
    }
    if (field.kind === "list") {
      const prefix = `${path}[]`
      const lengths: number[] = []
      for (const [key, supplied] of values) {
        if (!(key === prefix || key.startsWith(`${prefix}.`) || key.startsWith(`${prefix}[]`))) continue
        let rows = supplied
        for (const index of indices) rows = Array.isArray(rows) ? rows[index] : undefined
        if (Array.isArray(rows)) lengths.push(rows.length)
        else gaps.add(key)
      }
      if (!lengths.length) return structuredClone(field.default)
      if (new Set(lengths).size > 1) gaps.add(path)
      const max = Math.min((field.config.max as number | undefined) ?? 24, 24)
      const count = Math.max(...lengths)
      if (count > max) {
        let depth = 0
        overflow.add(path.replace(/\[\]/g, () => `.${indices[depth++]}`))
      }
      // Only a bounded temporary result reaches the single repair. Persist the
      // overflow separately so a later Accept cannot admit this shortened copy.
      return Array.from({ length: Math.min(count, max) }, (_, index) => {
        return build(field.config.item as Primitive, prefix, [...indices, index])
      })
    }
    if (!allowed.has(path) || !values.has(path)) return structuredClone(field.default)
    let text = values.get(path)
    for (const index of indices) text = Array.isArray(text) ? text[index] : undefined
    if (typeof text !== "string") { gaps.add(path); return structuredClone(field.default) }
    if (field.kind === "text") return text.trim()
    return JSON.stringify(buildFieldDoc(text, field.config, resolveFieldContract(field.config).headingRole, { emphasis: true, markdown: true }))
  }
  const block = {
    ...createDefaultBlock(blockType),
    primary: build(def.primary, "primary"),
    ...(def.items ? { items: build(def.items, "items") } : {}),
  } as InstalledBlock
  const normalized = writeBlockFields(block).value
  if (!validate(installedBlockValidator, normalized)) {
    // A parse failure still yields a reviewable typed default and a named repair.
    gaps.add("output")
    return { block: createDefaultBlock(blockType), parseGaps: parseGaps() }
  }
  // Missing tags follow the validator's ancestor activation. Container minima
  // stay with that same validator, rather than a second parser admission rule.
  for (const gap of writableRequiredGaps(def, normalized)) {
    const path = gap.field.replace(/\.\d+(?=\.|$)/g, "[]")
    gaps.add(path)
  }
  return { block: normalized, parseGaps: parseGaps() }
}

type BlockDefinition = Parameters<typeof blockOutputShape>[0]

/**
 * The required fields the writer may write that a block still leaves empty.
 * A required image, link or relation is never its to write, so it is not a
 * gap here. One filter behind Writing, the Page creator and Accept's repair.
 */
export function writableRequiredGaps(
  def: BlockDefinition,
  block: Parameters<typeof blockFieldGaps>[1]
): { code: "required_empty"; field: string }[] {
  const writable = blockOutputShape(def).filter((field) => field.writable)
  return blockFieldGaps(def, block).flatMap((gap) => {
    if (gap.code === "placeholder_image") return []
    return (gap.emptyPaths ?? [gap.path]).flatMap((path) => {
      const schemaPath = path.replace(/\.\d+(?=\.|$)/g, "[]")
      return writable.some((field) => field.path === schemaPath || field.path.startsWith(`${schemaPath}[]`))
        ? [{ code: "required_empty" as const, field: path }]
        : []
    })
  })
}

/** What the writer can still repair in one assembled answer: parse gaps and required writable fields. */
export function writableGaps(
  blockType: InstalledBlockType,
  result: PageCreatorParseResult
): { code: "parse_gap" | "list_overflow" | "required_empty"; field: string }[] {
  return [
    ...result.parseGaps,
    ...writableRequiredGaps(readInstalledBlockDefinition(blockType), result.block),
  ]
}

/** One-shot callers have no repair/evidence channel: never return unusable copy. */
export function assembleCompletePageCreatorBlock(
  blockType: InstalledBlockType,
  raw: string
): InstalledBlock {
  const result = assemblePageCreatorBlock(blockType, raw)
  if (writableGaps(blockType, result).length) throw new ConvexError("INVALID_OUTPUT")
  return result.block
}

/** One Page creator output tag, in the format `assemblePageCreatorBlock` reads. */
export function creatorTag(path: string, value: unknown): string {
  return `[${path}]${typeof value === "string" ? value : JSON.stringify(value)}[/${path}]`
}

/**
 * The fullest answer the Page creator prompt permits: every writable field
 * tagged with "x", each list at max(min, 1) rows capped by min(max, 24) (the
 * assembler's own cap), `[]` paths as aligned JSON arrays.
 */
export function fullSentinelOutput(blockType: InstalledBlockType): string {
  const def = readInstalledBlockDefinition(blockType)
  const lists = new Map<string, Primitive>()
  for (const [path, root] of Object.entries({ primary: def.primary, ...(def.items ? { items: def.items } : {}) })) {
    walkDef(root, ({ def: node, path: at }) => { if (node.kind === "list") lists.set(at, node) }, { path })
  }
  const rows = (list: Primitive) => Math.min(
    Math.max((list.config.min as number | undefined) ?? 0, 1),
    Math.min((list.config.max as number | undefined) ?? 24, 24)
  )
  return blockOutputShape(def).filter((field) => field.writable).map((field) => {
    const parents = [...field.path.matchAll(/\[\]/g)].map((match) => lists.get(field.path.slice(0, match.index))!)
    const value = parents.reduceRight<string | unknown[]>((inner, list) => Array.from({ length: rows(list) }, () => inner), "x")
    return creatorTag(field.path, value)
  }).join("\n")
}

/**
 * The writer's own list limits (AI spending). Block types may nest lists more
 * deeply (owner, 2026-12-19, admission limits removed); the writer keeps these.
 */
export const WRITER_LIST_LEVELS = 2

type OutputShapeDefinition = Parameters<typeof blockOutputShape>[0]
const listLevels = (path: string, kind: string) => (path.match(/\[\]/g) ?? []).length + (kind === "list" ? 1 : 0)

/** True when every list of the definition stays within the writer's list levels. */
export function withinWriterListLevels(def: OutputShapeDefinition): boolean {
  return blockOutputShape(def).every((field) => listLevels(field.path, field.kind) <= WRITER_LIST_LEVELS)
}

/** "Write with AI" for one block: refuse a type deeper than the writer's list levels before any generation starts. */
export function assertWriterBlockType(blockType: InstalledBlockType): void {
  if (!withinWriterListLevels(readInstalledBlockDefinition(blockType))) throw new ConvexError("AI_JOB_INPUT_INVALID")
}

/**
 * The spending estimate's repair gaps: every possible concrete required-empty
 * path at the writer's 24-row cap, plus its missing-tag parse gap. Undefined
 * for a type deeper than the writer's list levels, so no estimate is ever
 * computed on an unbounded depth.
 */
export function pageCreatorEstimateGapFields(def: OutputShapeDefinition): string[] | undefined {
  if (!withinWriterListLevels(def)) return undefined
  return blockOutputShape(def).flatMap((field) => {
    if (!field.writable && field.kind !== "list") return []
    const depth = (field.path.match(/\[\]/g) ?? []).length
    return [field.path, ...Array.from({ length: 24 ** depth }, () => field.path.replace(/\[\]/g, ".23"))]
  })
}

/**
 * Offer types whose editorial text the writer can complete. A pending proposal
 * may still need owner-selected destinations, relations and the approved grey
 * image. Publish enforces the complete content contract; Accept saves a draft.
 */
export function pageCreatorBlockTypes(
  archived: readonly string[],
  /** `readBlockModuleAvailability`: a block whose module is off is never offered (the block menu's rule). */
  moduleAvailability: Readonly<Record<string, boolean>>
): InstalledBlockType[] {
  return activeBlockTypes(archived).filter((type) => {
    if (!isBlockModuleAvailable(readInstalledBlockDefinition(type), moduleAvailability)) return false
    // A list deeper than the writer's levels is never offered (AI spending).
    if (!withinWriterListLevels(readInstalledBlockDefinition(type))) return false
    const parsed = assemblePageCreatorBlock(type, fullSentinelOutput(type))
    const shape = blockOutputShape(readInstalledBlockDefinition(type))
    return parsed.parseGaps.length === 0 &&
      blockFieldGaps(readInstalledBlockDefinition(type), parsed.block).every((gap) => {
        if (gap.code === "placeholder_image" || gap.kind === "link" || gap.kind === "relation") return true
        const path = gap.path.replace(/\.\d+(?=\.|$)/g, "[]")
        if (shape.some((field) => field.path === path && !field.writable && (field.kind === "text" || field.kind === "richText"))) return true
        const prefix = `${path}[]`
        const children = shape.filter((field) => field.path.startsWith(prefix))
        return gap.kind === "list" && children.some((field) => field.kind === "link") && !children.some((field) => field.writable)
      })
  })
}

export function assertBlockType(value: string): InstalledBlockType {
  if ((INSTALLED_BLOCK_TYPES as readonly string[]).includes(value)) {
    return value as InstalledBlockType
  }
  throw new ConvexError(`UNKNOWN_BLOCK_TYPE: ${value}`)
}

/**
 * Assemble one written block from the tagged fields the definition asked for.
 * A missing required field the writer can write refuses with
 * `AI_JOB_REQUIRED_FIELDS_MISSING`; callers that can ask again use
 * `writeBlockWithOneRepair`.
 */
export function assembleBlock(
  blockType: InstalledBlockType,
  raw: string
): InstalledBlock {
  const result = assemblePageCreatorBlock(blockType, raw)
  const gaps = writableGaps(blockType, result)
  if (gaps.length) throw new ConvexError({ code: "AI_JOB_REQUIRED_FIELDS_MISSING", gaps })
  return result.block
}

/**
 * One block from a model that may need one repair: generate, check the answer
 * against the definition, and on a gap ask once more with the missing fields
 * named. A second gap refuses with `AI_JOB_REQUIRED_FIELDS_MISSING`. Returns
 * every generation so the caller can add up usage.
 */
export async function writeBlockWithOneRepair<R extends { text: string }>(
  blockType: InstalledBlockType,
  generate: (missingFields?: readonly string[]) => Promise<R>
): Promise<{ block: InstalledBlock; results: R[] }> {
  const first = await generate()
  const firstResult = assemblePageCreatorBlock(blockType, first.text)
  const firstGaps = writableGaps(blockType, firstResult)
  if (!firstGaps.length) return { block: firstResult.block, results: [first] }
  const second = await generate(firstGaps.map((gap) => gap.field))
  return { block: assembleBlock(blockType, second.text), results: [first, second] }
}

export async function refineRichTextSegments(
  json: string,
  refiner: (segment: string) => Promise<string>,
  maxConcurrent: number = MAX_CONCURRENT_LLM_CALLS
): Promise<string> {
  const doc = parsePMDoc(json)
  if (!doc) return json
  const segments = collectTextSegments(doc)
  if (segments.length === 0) return json
  const semaphore = new Semaphore(maxConcurrent)
  const refined = await Promise.all(
    segments.map(async (segment) => {
      await semaphore.acquire()
      try {
        return await refiner(segment)
      } finally {
        semaphore.release()
      }
    })
  )
  return JSON.stringify(replaceTextSegments(doc, refined))
}

function stripWrappingQuotes(text: string): string {
  const match = text.match(/^[\s]*["“'']([\s\S]*?)["”'']\s*$/)
  return match?.[1] !== undefined ? match[1].trim() : text
}

function parseList(fieldText: string): string[] {
  return fieldText
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter((line) => line.length > 0)
}

function renderBlockCatalog(blockTypes: readonly InstalledBlockType[]): string {
  return blockTypes.map(
    (type) => `- ${type} — ${readInstalledBlockDefinition(type).aiHint.purpose}${readInstalledBlockDefinition(type).opensPage ? " (opensPage: first section only)" : ""}`
  ).join("\n")
}

function slugifyServer(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function capWords(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  const cut = trimmed.slice(0, max)
  const lastSpace = cut.lastIndexOf(" ")
  return (
    lastSpace > Math.floor(max / 2) ? cut.slice(0, lastSpace) : cut
  ).trim()
}

function parseLabeled(
  text: string,
  keys: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of keys) {
    const escapedKey = escapeRegExp(key)
    const match = text.match(
      new RegExp(`\\[${escapedKey}\\]([\\s\\S]*?)\\[\\/${escapedKey}\\]`, "i")
    )
    if (match?.[1] !== undefined) out[key] = match[1].trim()
  }
  return out
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
