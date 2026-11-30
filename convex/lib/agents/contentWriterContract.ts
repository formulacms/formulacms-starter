import { readInstalledBlockDefinition } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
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
import { validateStrict } from "../richtext/strict"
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
import {
  primaryFieldProtocol,
  primaryListInstructions,
} from "../blocks/repeating"
import { isEditorialTextPrimitive } from "../blocks/primitives"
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
}

export function buildBlockGenerationInput(
  input: BlockGenerationInput
): ContentGenerationInput {
  return {
    instructions: buildContentSystemInstructions(input),
    prompt: `${renderTemplate(input.userTemplate, { brief: input.brief })}\n\n${buildBlockFieldInstructions(input.blockType)}`,
  }
}

export type PageFillGenerationInput = Omit<BlockGenerationInput, "brief"> & {
  pageBrief: string
  purpose: string
  missingFields?: readonly string[]
  outputContract?: "page-creator"
}

export function buildPageFillGenerationInput(
  input: PageFillGenerationInput
): ContentGenerationInput {
  const brief = [
    `Page-level brief: ${input.pageBrief.trim()}`,
    "",
    `This "${input.blockType}" block's purpose on the page: ${input.purpose.trim()}`,
    ...(input.outputContract === "page-creator" && input.missingFields?.length ? ["", `Repair the previous response. Missing or invalid fields: ${input.missingFields.join(", ")}. Return the complete section with these fields filled.`] : []),
  ].join("\n")
  const generation = buildBlockGenerationInput({
    systemTemplate: input.systemTemplate,
    userTemplate: input.userTemplate,
    language: input.language,
    blockType: input.blockType,
    brief,
    context: input.context,
    brandVoice: input.brandVoice,
  })
  if (input.outputContract === "page-creator") {
    generation.prompt = `${renderTemplate(input.userTemplate, { brief })}\n\n${buildPageCreatorFieldInstructions(input.blockType)}`
  }
  return generation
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

/** Writing retains its authored hints and existing primary-list protocol. */
export function buildBlockFieldInstructions(blockType: InstalledBlockType): string {
  const definition = readInstalledBlockDefinition(blockType)
  const listInstructions = primaryListInstructions(definition.primary)
  return listInstructions
    ? `${definition.aiHint.fields}\n\n${listInstructions}`
    : definition.aiHint.fields
}

/** Page creator uses the definition rather than Writing's authored hints. */
export function buildPageCreatorFieldInstructions(blockType: InstalledBlockType): string {
  const definition = readInstalledBlockDefinition(blockType)
  const bounds: string[] = []
  for (const [path, root] of Object.entries({ primary: definition.primary, ...(definition.items ? { items: definition.items } : {}) })) {
    walkDef(root, ({ def, path }) => {
      if (def.kind !== "list") return
      const max = Math.min((def.config.max as number | undefined) ?? 24, 24)
      bounds.push(`${path}: ${def.config.min ?? 0}–${max} rows (maximum ${max}). Use aligned leaf-tag arrays${path.includes("[]") ? " for each parent row" : ""}; nested lists use nested arrays.`)
    }, { path })
  }
  return [
    `Section purpose (guidance only): ${definition.aiHint.purpose}`,
    "Return only these matching tagged fields, with each opening tag at the start of a line.",
    "Use plain text for text fields; light Markdown emphasis and paragraphs for rich text. No links or images.",
    "For a path containing [], supply a JSON array of text values in row order; nested lists use nested arrays. Align all arrays for the same list. At most 24 rows and 2 list levels, subject to the definition's lower maximum.",
    "A required field is required only when its optional container is used. Omit optional containers that are not useful.",
    ...bounds,
    ...blockOutputShape(definition).filter((field) => field.writable).map((field) =>
      `[${field.path}]\n${field.required ? "required" : "optional, omit if not useful"}; ${field.kind}${field.path.includes("[]") ? "; JSON array of values" : ""}\n[/${field.path}]`
    ),
  ].join("\n\n")
}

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
  for (const gap of blockFieldGaps(def, normalized)) {
    const path = gap.path.replace(/\.\d+(?=\.|$)/g, "[]")
    if (gap.code === "required_empty" && allowed.has(path) && !values.has(path)) gaps.add(path)
  }
  return { block: normalized, parseGaps: parseGaps() }
}

/** One-shot callers have no repair/evidence channel: never return unusable copy. */
export function assembleCompletePageCreatorBlock(
  blockType: InstalledBlockType,
  raw: string
): InstalledBlock {
  const result = assemblePageCreatorBlock(blockType, raw)
  const def = readInstalledBlockDefinition(blockType)
  const writable = blockOutputShape(def).filter((field) => field.writable)
  const missing = blockFieldGaps(def, result.block).some((gap) => {
    if (gap.code !== "required_empty") return false
    const schemaPath = gap.path.replace(/\.\d+(?=\.|$)/g, "[]")
    return writable.some((field) => field.path === schemaPath || field.path.startsWith(`${schemaPath}[]`))
  })
  if (result.parseGaps.length || missing) throw new ConvexError("INVALID_OUTPUT")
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
 * The Page creator's block list, the one rule behind the planner prompt,
 * `assembleOutline`, the wizard's menu and Start's admission. Every answer
 * the prompt permits must be acceptable; this is checked on the fullest
 * answer, run through the production `assemblePageCreatorBlock`: a type is
 * offered iff that answer has no parse gap (including `list_overflow` and a
 * failed validator) and no field gap Accept refuses (only `placeholder_image`
 * may stay). Why fill-all: a block with an optional part the AI may fill but
 * cannot complete (optional cards whose rows need a relation) stays hidden,
 * because if offered the model can fill those rows, their required relation
 * stays empty, and Accept refuses a paid job. Read at call time, so an
 * owner-made block follows its current definition. The hand editor's list
 * (`activeBlockTypes`) is unchanged.
 */
export function pageCreatorBlockTypes(
  archived: readonly string[]
): InstalledBlockType[] {
  return activeBlockTypes(archived).filter((type) => {
    const parsed = assemblePageCreatorBlock(type, fullSentinelOutput(type))
    return parsed.parseGaps.length === 0 &&
      blockFieldGaps(readInstalledBlockDefinition(type), parsed.block)
        .every((gap) => gap.code === "placeholder_image")
  })
}

export function assertBlockType(value: string): InstalledBlockType {
  if ((INSTALLED_BLOCK_TYPES as readonly string[]).includes(value)) {
    return value as InstalledBlockType
  }
  throw new ConvexError(`UNKNOWN_BLOCK_TYPE: ${value}`)
}

/** Assemble model-authored editorial fields onto trusted structural defaults. */
export function assembleBlock(
  blockType: InstalledBlockType,
  raw: string
): InstalledBlock {
  const def = readInstalledBlockDefinition(blockType)
  const defaults = createDefaultBlock(blockType)
  const primary = structuredClone(readBlock(defaults).primary) as Record<
    string,
    unknown
  >
  const protocol = primaryFieldProtocol(def.primary)
  const fieldsByLabel = parseLabeled(
    raw,
    protocol.scalars.flatMap(({ path, legacyAlias }) =>
      legacyAlias ? [path, legacyAlias] : [path]
    )
  )
  fillGeneratedPrimary(primary, protocol.scalars, fieldsByLabel)
  const declaredLists = protocol.lists.filter(
    ({ path }) => !path.includes("[]")
  )
  const fieldListsByLabel = parseLabeled(
    raw,
    declaredLists.map(({ path }) => path)
  )
  for (const { path, definition } of declaredLists) {
    if (!Object.hasOwn(fieldListsByLabel, path)) continue
    const value = parsePrimaryList(fieldListsByLabel[path]!, path, definition)
    assignPrimaryPath(primary, path, value)
  }

  const block: Record<string, unknown> = {
    id: crypto.randomUUID(),
    type: blockType,
    enabled: true,
    primary,
  }
  if (def.items !== undefined) {
    const generatedItems = assembleGeneratedItems(blockType, raw)
    block.items =
      generatedItems.length > 0
        ? generatedItems
        : structuredClone((defaults as { items?: unknown[] }).items ?? [])
  }
  const normalized = writeBlockFields(block as InstalledBlock).value
  if (!validate(installedBlockValidator, normalized)) {
    throw new ConvexError(
      `INVALID_GENERATED_BLOCK: ${String(blockType)} does not match its installed contract.`
    )
  }
  return normalized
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

function fillGeneratedPrimary(
  primary: Record<string, unknown>,
  fields: ReturnType<typeof primaryFieldProtocol>["scalars"],
  fieldsByLabel: Record<string, string>
): void {
  for (const { path, definition: field, legacyAlias } of fields) {
    const hasCanonical = Object.hasOwn(fieldsByLabel, path)
    const sourceKey = hasCanonical ? path : legacyAlias
    if (!sourceKey || !Object.hasOwn(fieldsByLabel, sourceKey)) continue
    const value = fieldsByLabel[sourceKey]!
    if (!hasCanonical && !value) continue
    let authoredValue: unknown
    if (field.kind === "text") {
      authoredValue = stripWrappingQuotes(value)
    } else if (field.kind === "richText") {
      authoredValue = JSON.stringify(
        buildFieldDoc(
          value,
          field.config,
          resolveFieldContract(field.config).headingRole,
          {
            emphasis: true,
            markdown: true,
          }
        )
      )
    } else {
      continue
    }
    assignPrimaryPath(primary, path, authoredValue)
  }
}

function parsePrimaryList(
  fieldText: string,
  path: string,
  definition: Primitive
): unknown[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(fieldText)
  } catch {
    throw new ConvexError(`PRIMARY_LIST_INVALID_JSON: ${path}`)
  }
  if (!Array.isArray(parsed))
    throw new ConvexError(`PRIMARY_LIST_EXPECTED_ARRAY: ${path}`)
  return shapePrimaryList(parsed, path, definition)
}

function shapePrimaryList(
  rows: unknown[],
  path: string,
  definition: Primitive
): unknown[] {
  const minimum = (definition.config.min as number | undefined) ?? 0
  const maximum = (definition.config.max as number | undefined) ?? 24
  if (rows.length < minimum)
    throw new ConvexError(`PRIMARY_LIST_TOO_FEW_ROWS: ${path}`)
  const item = definition.config.item as Primitive
  return rows.slice(0, maximum).map((row) => shapePrimaryValue(row, item, path))
}

function shapePrimaryValue(
  value: unknown,
  definition: Primitive,
  path: string
): unknown {
  if (
    definition.kind !== "group" &&
    definition.kind !== "list" &&
    !isEditorialTextPrimitive(definition)
  )
    return structuredClone(definition.default)

  if (definition.kind === "text") {
    if (typeof value !== "string")
      throw new ConvexError(`PRIMARY_LIST_EXPECTED_STRING: ${path}`)
    return stripWrappingQuotes(value)
  }

  if (definition.kind === "richText") {
    if (typeof value !== "string")
      throw new ConvexError(`PRIMARY_LIST_EXPECTED_STRING: ${path}`)
    const contract = resolveFieldContract(definition.config)
    return JSON.stringify(
      buildFieldDoc(
        stripWrappingQuotes(value),
        definition.config,
        contract.headingRole,
        { emphasis: true, markdown: true }
      )
    )
  }

  if (definition.kind === "list") {
    if (!Array.isArray(value))
      throw new ConvexError(`PRIMARY_LIST_EXPECTED_ARRAY: ${path}`)
    return shapePrimaryList(value, path, definition)
  }

  if (definition.kind === "group") {
    if (!isRecordValue(value))
      throw new ConvexError(`PRIMARY_LIST_EXPECTED_OBJECT: ${path}`)
    const result = structuredClone(definition.default) as Record<
      string,
      unknown
    >
    const fields = definition.config.fields as Record<string, Primitive>
    for (const [key, child] of Object.entries(fields)) {
      if (!Object.hasOwn(value, key)) continue
      result[key] = shapePrimaryValue(value[key], child, `${path}.${key}`)
    }
    return result
  }

  return structuredClone(definition.default)
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function assignPrimaryPath(
  primary: Record<string, unknown>,
  path: string,
  value: unknown
): void {
  const segments = path.split(".").slice(1)
  let target = primary
  for (const segment of segments.slice(0, -1)) {
    const next = target[segment]
    if (!isRecordValue(next)) return
    target = next
  }
  const key = segments.at(-1)
  if (key !== undefined) target[key] = value
}

function assembleGeneratedItems(
  blockType: InstalledBlockType,
  raw: string
): unknown[] {
  const def = readInstalledBlockDefinition(blockType)
  if (!def.items) return []
  const item = def.items.config.item as Primitive
  if (item.kind !== "group") return structuredClone(def.items.default) as unknown[]
  const fields = item.config.fields as Record<string, Primitive>
  const max = (def.items.config.max as number | undefined) ?? 24
  // The plain-label fallback writes a text label and an id. Contact detail
  // groups also have label/link, but their title label is rich text and they
  // do not declare an id. Keep those on the keyed-row path.
  const hasButtonShape = fields.label?.kind === "text" &&
    fields.id?.kind === "text" && fields.link?.kind === "link"
  const fieldsByLabel = parseLabeled(raw, ["items", "buttons"])
  const rows: Array<Record<string, unknown>> = []
  for (const line of parseList(fieldsByLabel.items ?? fieldsByLabel.buttons ?? "")) {
    // `key: value | key: value` lines (the format the aiHint teaches) first;
    // a line with no declared key is a button label when the item is a button.
    const keyed = parseKeyedItemLine(line, fields)
    const row = keyed
      ? shapeKeyedItem(keyed, item)
      : hasButtonShape
        ? buttonLineToItem(line, item)
        : undefined
    if (row) rows.push(row)
  }
  return rows.slice(0, max)
}

/** Split `key: value | key: value` at ` | `, then each pair at its first `:`.
 * Only keys the item declares start a pair; any other piece continues the
 * previous value, so a value may hold ` | ` or a `word:` of its own. */
function parseKeyedItemLine(
  line: string,
  fields: Record<string, Primitive>
): Record<string, string> | undefined {
  const names = new Map(Object.keys(fields).map((key) => [key.toLowerCase(), key]))
  const values: Record<string, string> = {}
  let current: string | undefined
  for (const piece of line.replace(/^\d+[.)]\s+/, "").split(" | ")) {
    const pair = piece.match(/^\s*([A-Za-z][A-Za-z0-9_]*)\s*:([\s\S]*)$/)
    const key = pair ? names.get(pair[1]!.toLowerCase()) : undefined
    if (pair && key) {
      values[key] = pair[2]!.trim()
      current = key
    } else if (current) {
      values[current] += ` | ${piece.trim()}`
    } else {
      return undefined
    }
  }
  return current ? values : undefined
}

/** Shape one keyed line with the rules the primary list rows use. A line that
 * carries no copy, or whose copy the save validation would refuse, is skipped
 * (undefined) instead of failing the block. */
function shapeKeyedItem(
  values: Record<string, string>,
  item: Primitive
): Record<string, unknown> | undefined {
  const fields = item.config.fields as Record<string, Primitive>
  const copy: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    const field = fields[key]!
    if (!isEditorialTextPrimitive(field)) continue
    // `icon` names one of the curated icons; anything that is not a single
    // name keeps the default (the renderer shows nothing for an unknown name).
    if (key === "icon" && !/^[A-Za-z][A-Za-z0-9]*$/.test(stripWrappingQuotes(value)))
      continue
    copy[key] = value
  }
  if (!Object.values(copy).some((value) => value.trim())) return undefined
  try {
    const row = shapePrimaryValue(copy, item, "items") as Record<string, unknown>
    for (const key of Object.keys(copy)) {
      const field = fields[key]!
      if (
        field.kind === "richText" &&
        !validateStrict(
          resolveFieldContract(field.config),
          row[key] as string
        ).ok
      )
        return undefined
    }
    return row
  } catch {
    return undefined
  }
}

/** `Label` or `Label (variant)`: a trailing `(word)` is removed and sets the
 * button variant only when the word is an option of the button's `variant`
 * field (case-insensitive). Any other parenthesis stays in the label. The link
 * is left empty: the model must not invent destinations. */
function buttonLineToItem(
  line: string,
  item: Primitive
): Record<string, unknown> | undefined {
  const fields = item.config.fields as Record<string, Primitive>
  const options = (fields.variant?.config.options as string[] | undefined) ?? []
  const unquoted = stripWrappingQuotes(line)
  const suffix = unquoted.match(/^([\s\S]*?)\s*\(([A-Za-z-]+)\)\s*$/)
  const variant = suffix
    ? options.find((option) => option === suffix[2]!.toLowerCase())
    : undefined
  const label = stripWrappingQuotes(variant ? suffix![1]! : unquoted).trim()
  if (!label) return undefined
  return {
    ...(structuredClone(item.default) as Record<string, unknown>),
    id: crypto.randomUUID(),
    label,
    ...(variant ? { variant } : {}),
  }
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
