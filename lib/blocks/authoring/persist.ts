import { posix } from "node:path"
import { blockPaths, blockScriptPaths, assertBlockNotArchived, assertSiteBlockWritable, isSiteBlockSource, pastedCssPath, removeEmptySiteBlockDirectory } from "../../site/paths"
import { readListSource, SITE_BLOCK_MANIFEST } from "../../site/list-source"
import { FieldChangeRefusedError, REMOVED_FIELDS_PATH, removedNotice, removedPaths, withRemovals } from "../../site/removed-fields"
import { siteCss } from "../../site/generated-outputs"
import { RECORD_PATH, readRecord, serializeRecord, withDeletedItem } from "../../site/record"
import { readPlace } from "../../place"
import {
  withBlockWrite,
  recordBlockFile,
  writeBlockFileAtomically,
  assertBlockWritesReady,
  BlockArchiveNotTakenError,
  withConfirmedBlockWrite,
} from "./write-lock"
export { BlockArchiveNotTakenError }
import { readBlockModelSourceRevision } from "./model-source-revision"
import { BLOCK_NAME_LIMIT } from "./admission-feedback"
import { withOneBlockName, withOneNewBlockName } from "./block-names"
import { ConvexError } from "convex/values"
import { isHeadingLevel, resolveFieldContract } from "../../../convex/lib/richtext/contracts"
import type { RichTextContractConfig } from "../../../convex/lib/richtext/contracts"
import { visitProseMirrorNodes } from "../links"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { validateStrict } from "../../../convex/lib/richtext/strict"
import { atTitleLevel, storedTitleLevel } from "../../../convex/lib/richtext/shape"
import { pastedIconFile } from "@/convex/lib/blocks/pastedIcon"
import { localizedSamplePath } from "@/convex/lib/blocks/sample"
import { readFile, stat, unlink } from "node:fs/promises"
import { validate } from "convex-helpers/validators"
import * as LucideIcons from "lucide-react"
import {
  resolveBlockSpecPreview,
  scaffoldBlock,
  settleBlockSpecPreview,
  settlePreviewValue,
  synthesizedPreviewValue,
  specFieldsByPath,
  specToPrimitive,
  withLiveFacts,
  type FieldSpec,
  type BlockSpec,
} from "./scaffold"
import { button, imagePrimitive } from "@/convex/lib/blocks/fields"
import { inputProblems, isFormId } from "@/convex/lib/blocks/formInputs"
import type { Primitive } from "@/convex/lib/blocks"
import {
  canonicalizeRendererBody,
  spacingRemStepFromCss,
  type CanonicalizedClass,
} from "./canonicalize"
import { blockTypeToCurrentAdmissionSpec, blockTypeToCurrentSpecs } from "./despec"
import { rendererWithParts } from "./code/site-parts"
import { aiRendererResult, fromCodeCannotAdapt } from "./renderer-expression-rule"
import { isPageType, type PageType } from "@/convex/lib/pages/types"
import {
  archivedBlockTypes,
  BLOCK_STYLES_PATH,
  manifestToRegistrations,
  readManifest,
  syncRegistration,
  writeManifest,
  type BlockManifestEntry,
} from "./registration"
import { blockOriginalReferencePaths, blockReferencePaths } from "./reference"
import { referenceContractPath, removeReferenceContractEntry } from "./reference-contract"
import { BLOCK_GROUPS, type BlockOrigin } from "@/lib/blocks/builder"
import {
  comparisonSnapshotFilename,
  thumbnailFilename,
} from "@/lib/blocks/thumbnails"
import {
  blockReleaseFilePaths,
  CODE_NAME_LIMIT,
  fromCamel,
  rendererComponentName,
  toCamel,
  toPascal,
} from "./naming"
import {
  assertAuthoringPath,
  assertAuthoringPaths,
  projectRoot,
  rootFile,
} from "./paths"
import { RENDERER_UNSAFE_RULES, type RendererRule } from "./renderer-safety"
import {
  validateContractRendererHeadings,
  validateRendererHeadings,
} from "./renderer-heading-rule"
import type {
  RendererFieldContractResolution,
  RendererHeadingFieldAccess,
} from "./renderer-heading-rule"
import {
  admitBlockSpec,
  assertEditorialContent,
  assertCompleteSample,
  BlockAdmissionError,
  assertFieldHasNoAs,
  existingAdmissionExemptions,
  readAt,
} from "./factory-policy"
import {
  normalizeRequiredFieldGuards,
  validateRendererBindings,
} from "./renderer-binding-rule"
import { withFileRollback } from "../../factories/file-rollback"
import { assertSeedFreeRetirement } from "./retirement-source"
import {
  removeStarterShippedIfPresent,
  STARTER_SHIP_LIST_PATH,
} from "@/lib/blocks/starter-ship"
import { isButtonDefinition } from "./field-coverage"
import { BACKGROUND_FIELD, eraseBackground } from "../visual-tweak/background-picture"
import { rendererWithScript, type ScriptFiles } from "./script-files"

type JsonRecord = Record<string, unknown>

export type PersistedBlock = {
  type: string
  label: string
  files: string[]
  unrenderedFields?: string[]
  /** Classes rewritten into the compliant Tailwind dialect on the way to disk.
   *  Surfaced so the rewrite is REPORTED, never silent — the file a reviewer
   *  reads must not differ from the model's output without anyone saying so. */
  canonicalized?: CanonicalizedClass[]
}

export type RenamedBlock = PersistedBlock

export type UpdatedBlock = PersistedBlock & { unrenderedFields: string[]; removed?: string }
export type UpdatedBlockRenderer = PersistedBlock

export type DeletedBlock = {
  type: string
  files: string[]
}

export type BlockReferenceCleanup = {
  removedTypes: string[]
  files: string[]
}

export type BlockPersistenceStage =
  | "descriptor"
  | "renderer"
  | "style"
  | "manifest"
  | "registration:index"
  | "registration:builder"
  | "registration:block-list"
  | "registration:block-sim"
  | "registration:tweak-loc-types"
  | "registration:block-styles"
  | "registration:siteParts"
  | "registration:siteStyles"
  | "registration:siteChrome"
  | "registration:siteFonts"
  | "registration:siteScripts"
  | "registration:siteText"
  | "registration:siteTables"
  | "cleanup"

export type BlockPersistencePreviewFile = {
  path: string
  action: "create" | "update" | "conflict"
}

export type BlockPersistencePreview = {
  type: string
  label: string
  rendererBody: string | null
  /** The body as Save writes it: tidied, and with the guards that Save removes gone. */
  savedBody?: string
  files: BlockPersistencePreviewFile[]
  conflicts: string[]
  unrenderedFields: string[]
  canonicalized: CanonicalizedClass[]
}

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const ICON = /^[A-Z][A-Za-z0-9]*$/
// Derived from the picker registry so model-emitted JSON gets the same gate that
// hand-typed BLOCK_METADATA entries get from tsc — adding a group to
// `BLOCK_GROUPS` admits it here with no second edit.
const ALLOWED_GROUPS = new Set<string>(BLOCK_GROUPS.map((group) => group.id))
const GROUP_KEYWORDS: Array<[string, string[]]> = [
  ["heroes", ["hero", "headline", "masthead", "banner"]],
  [
    "cta",
    [
      "call to action",
      "call-to-action",
      "cta",
      "sign up",
      "signup",
      "subscribe",
      "get started",
      "newsletter",
    ],
  ],
  ["faq", ["faq", "frequently asked", "question", "accordion"]],
  ["features", ["feature", "benefit", "service", "logo", "proof"]],
]
const INDEX_PATH = "convex/lib/blocks/index.ts"
const BLOCK_REFERENCE_CLEANUP_FILES = [
  "components/admin/new-page-ai-wizard.tsx",
  "convex/lib/agents/pageContext.ts",
  "convex/agents/contentWriter.ts",
  "convex/agents/contentWriter.test.ts",
  "lib/blocks/builder.test.ts",
  "lib/blocks/authoring/eval/classification.ts",
] as const

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function fail(message: string): never {
  throw new Error(`Invalid BlockSpec: ${message}`)
}

function failBlock(message: string): never {
  throw new Error(`Invalid block operation: ${message}`)
}

function assertPrimitiveHasValidDefault(def: Primitive, path: string): void {
  if (def.default === undefined) {
    fail(`${path} must have a schema-valid default`)
  }

  try {
    validate(def.validator, def.default, { throw: true })
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : ""
    fail(`${path} default does not satisfy its validator${detail}`)
  }

  if (def.kind === "richText" && typeof def.default === "string") {
    const checked = validateStrict(
      resolveFieldContract(def.config),
      def.default
    )
    if (!checked.ok)
      fail(
        `${path} default does not satisfy its rich-text profile: ${checked.error}`
      )
  }

  if (def.kind === "group") {
    const fields = def.config.fields as Record<string, Primitive>
    for (const [key, child] of Object.entries(fields)) {
      assertPrimitiveHasValidDefault(child, `${path}.${key}`)
    }
  }

  if (def.kind === "list") {
    assertPrimitiveHasValidDefault(def.config.item as Primitive, `${path}[]`)
  }
}

/** Shape rules for a JSX *body fragment* — meaningless for a whole file, so
 *  they stay here rather than moving to the shared table below. */
const RENDERER_BODY_SHAPE: RendererRule[] = [
  {
    re: /\bimport\s/,
    msg: "imports are added by the scaffolder, not the model",
  },
  { re: /\bexport\s/, msg: "no top-level exports — only the JSX body" },
  { re: /\bfunction\s/, msg: "no inline function declarations" },
  {
    re: /\bon[A-Z]\w*\s*=\s*\{/,
    msg: "no event handlers in Server Component renderers",
  },
  { re: /<script\b/i, msg: "no <script> tags" },
  { re: /<style\b/i, msg: "no inline <style> tags — use Tailwind classes" },
]

// The unsafe-API half is shared with the post-write verify gate, so a body it
// would reject can't slip through this cheaper check first and cost a write +
// typecheck + rollback to learn the same thing.
const RENDERER_BODY_FORBIDDEN: RendererRule[] = [
  ...RENDERER_BODY_SHAPE,
  ...RENDERER_UNSAFE_RULES,
]

/** Reject obviously unsafe / out-of-contract bodies before scaffolding writes
 *  them. tsc + verify-block catch the rest. */
function fieldSpecAtAccess(
  spec: BlockSpec,
  access: RendererHeadingFieldAccess
): FieldSpec | undefined {
  let field: FieldSpec | undefined =
    access.root === "primary" ? spec.primary : spec.items?.item

  const unwrapLists = (candidate: FieldSpec | undefined) => {
    let current = candidate
    while (current?.kind === "list") current = current.item
    return current
  }

  for (const segment of access.path) {
    field = unwrapLists(field)
    if (field?.kind !== "group") return undefined
    field = field.fields[segment]
  }

  return unwrapLists(field)
}

function assertRendererBodyIsSafe(
  body: string,
  spec: BlockSpec,
  newCreation = false
): void {
  const trimmed = body.trim()
  if (!trimmed) fail("renderer body is empty")
  if (!trimmed.startsWith("<section")) {
    fail("renderer body must start with <section as its single root element")
  }
  for (const rule of RENDERER_BODY_FORBIDDEN) {
    if (rule.re.test(trimmed)) fail(`renderer body rejected: ${rule.msg}`)
  }
  if (!newCreation) {
    for (const reason of validateRendererHeadings(trimmed, (access) => {
      const field = fieldSpecAtAccess(spec, access)
      return (
        field?.kind === "richText" &&
        resolveFieldContract(field.config).contract === "inline"
      )
    })) {
      fail(`renderer body rejected: ${reason}`)
    }
  }
  const contractFailures = validateContractRendererHeadings(
    trimmed,
    (access) => {
      const field = fieldSpecAtAccess(spec, access)
      if (!field) return { state: "unresolved" }
      if (field.kind !== "richText") return { state: "resolved" }
      return {
        state: "resolved",
        contract: resolveFieldContract(field.config).contract,
      } satisfies RendererFieldContractResolution
    },
    newCreation
  )
  if (contractFailures.length > 0) {
    fail(`renderer body rejected: ${contractFailures.join("; ")}`)
  }
}

/** The rules that the body must keep up to the write: those for the code of an AI answer. Server-set only, never client input. */
export type BodyRules = "ai"

// Such a body is refused with the sentence of From code; the
// technical reason stays in the error cause.
function assertFromCodeRendererBody(
  body: string | undefined,
  spec: BlockSpec
): asserts body is string {
  const failure =
    body === undefined
      ? "the body is missing"
      : aiRendererResult(body, spec.primary.fields).refused.map(({ code, what }) => `${code}: ${what}`).join("; ")
  if (failure) throw new Error(fromCodeCannotAdapt, { cause: failure })
}

/** The body as it stands in the renderer file, without the indent of the scaffold. */
function bodyInRenderer(rendererSource: string): string | undefined {
  const open = "\n  const content = (\n"
  const close = "\n  )\n  return ctx.previewKitBlock ? ctx.previewKitBlock(content) : content\n}\n"
  const from = rendererSource.indexOf(open)
  const to = rendererSource.lastIndexOf(close)
  if (from < 0 || to < from + open.length || rendererSource.indexOf(open, from + 1) >= 0) return
  const lines = rendererSource.slice(from + open.length, to).split("\n")
  if (lines.some((line) => line && !line.startsWith("    "))) return
  return lines.map((line) => line.slice(4)).join("\n")
}

// Scaffolding wraps the checked body and indents it; field coverage may
// rewrite guards. Neither may change a From code body before the write.
function assertFromCodeBodyKept(rendererSource: string, body: string): void {
  if (bodyInRenderer(rendererSource) !== body) {
    throw new Error(fromCodeCannotAdapt, {
      cause: "the From code body changed after its check",
    })
  }
}

function assertBlockSpecHasValidDefaults(spec: BlockSpec): void {
  assertPrimitiveHasValidDefault(specToPrimitive(spec.primary), "primary")
  if (!spec.items) return
  assertPrimitiveHasValidDefault(
    specToPrimitive({
      kind: "list",
      item: spec.items.item,
      config: { min: spec.items.min, max: spec.items.max },
    }),
    "items"
  )
}

function reqString(obj: JsonRecord, key: string): string {
  const value = obj[key]
  if (typeof value !== "string" || !value.trim()) {
    fail(`${key} must be a non-empty string`)
  }
  return value.trim()
}

function optString(obj: JsonRecord, key: string): string | undefined {
  const value = obj[key]
  if (value === undefined) return undefined
  if (typeof value !== "string") fail(`${key} must be a string`)
  return value
}

function optStringList(
  obj: JsonRecord,
  label: string,
  key: string
): string[] | undefined {
  const value = obj[key]
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    fail(`${label} must be an array of strings`)
  return value
}

/** Sibling field names reach generated JSX, so each must be an identifier. */
function shownWithNames(
  config: JsonRecord,
  path: string
): string[] | undefined {
  const names = optStringList(config, `${path}.config.shownWith`, "shownWith")
  names?.forEach(validateFieldName)
  return names
}

/** Definition facts are checked against the descriptor at registry load
 * (convex/lib/definitions/blocks.ts); here only their JSON shape. */
function optFacts(
  given: JsonRecord,
  proposal: boolean
): Pick<
  BlockSpec,
  "labels" | "fieldLabels" | "markdownImport" | "formId" | "inputs" | "coverage" | "localizedSample" | "emptyLookApproved"
> {
  // The form of a block comes from the code that reads the paste, never from an answer of AI.
  const raw = proposal ? { ...given, formId: undefined, inputs: undefined } : given
  const text = (value: unknown) => typeof value === "string"
  const label = (value: unknown) =>
    isRecord(value) && text(value.label) && text(value.description)
  if (
    raw.labels !== undefined &&
    !(isRecord(raw.labels) && label(raw.labels.en) && label(raw.labels.fr))
  )
    fail("labels must give en and fr, each with a label and a description")
  if (
    raw.fieldLabels !== undefined &&
    !(
      isRecord(raw.fieldLabels) &&
      Object.values(raw.fieldLabels).every(
        (entry) => isRecord(entry) && text(entry.en) && text(entry.fr)
      )
    )
  )
    fail("fieldLabels must map each field path to en and fr text")
  if (
    raw.markdownImport !== undefined &&
    !(isRecord(raw.markdownImport) && text(raw.markdownImport.bodyField))
  )
    fail("markdownImport.bodyField must be a string")
  if (raw.inputs !== undefined) {
    const [problem] = inputProblems(raw.inputs)
    if (problem) fail(problem)
  }
  if (raw.formId !== undefined && !isFormId(raw.formId)) fail("formId must be a short name in small letters, such as form-a1b2c3d4e5f6")
  if (
    raw.coverage !== undefined &&
    !(
      Array.isArray(raw.coverage) &&
      raw.coverage.every(
        (entry) =>
          isRecord(entry) &&
          text(entry.path) &&
          text(entry.reason) &&
          (entry.status === "structural" || entry.status === "unsupported")
      )
    )
  )
    fail("coverage must list { path, status, reason } entries")
  if (
    raw.localizedSample !== undefined &&
    !(
      isRecord(raw.localizedSample) &&
      Object.values(raw.localizedSample).every(
        (copy) => isRecord(copy) && Object.values(copy).every(text)
      )
    )
  )
    fail("localizedSample must map each language to field paths and their text")
  if (raw.emptyLookApproved !== undefined && !(Array.isArray(raw.emptyLookApproved) && raw.emptyLookApproved.every(text)))
    fail("emptyLookApproved must be a list of optional field paths")
  const facts = {
    emptyLookApproved: raw.emptyLookApproved,
    labels: raw.labels,
    fieldLabels: raw.fieldLabels,
    markdownImport: raw.markdownImport,
    formId: raw.formId,
    inputs: raw.inputs,
    coverage: raw.coverage,
    localizedSample: raw.localizedSample,
  } as Pick<
    BlockSpec,
    "labels" | "fieldLabels" | "markdownImport" | "formId" | "inputs" | "coverage" | "localizedSample" | "emptyLookApproved"
  >
  return Object.fromEntries(
    Object.entries(facts).filter(([, value]) => value !== undefined)
  )
}

function optNumber(obj: JsonRecord, key: string): number | undefined {
  const value = obj[key]
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail(`${key} must be a non-negative number`)
  }
  return value
}

function optBoolean(obj: JsonRecord, key: string): boolean | undefined {
  const value = obj[key]
  if (value === undefined) return undefined
  if (typeof value !== "boolean") fail(`${key} must be a boolean`)
  return value
}

function optionalFlag(obj: JsonRecord): { optional?: true } {
  return obj.optional === true ? { optional: true } : {}
}

function validateFieldName(name: string): void {
  if (!IDENT.test(name)) {
    fail(`field name "${name}" must be a TypeScript identifier`)
  }
}

function validateBlockType(type: string): string {
  const trimmed = type.trim()
  if (!KEBAB.test(trimmed)) failBlock("type must be kebab-case")
  return trimmed
}

function validateBlockLabel(label: string): string {
  const trimmed = label.trim()
  if (!trimmed) failBlock("label must be a non-empty string")
  if (trimmed.length > BLOCK_NAME_LIMIT) failBlock(`label must be ${BLOCK_NAME_LIMIT} characters or less`)
  return trimmed
}

function normalizeKind(kind: string): string {
  if (kind === "rich-text" || kind === "rich_text" || kind === "richtext") {
    return "richText"
  }
  return kind
}

function richTextProfile(config: JsonRecord, path: string) {
  const explicit = config.profile
  if (explicit !== undefined) {
    if (
      typeof explicit === "string" &&
      ["inline", "basic", "full"].includes(explicit)
    ) {
      return explicit as "inline" | "basic" | "full"
    }
    fail(`${path}.config.profile must be inline, basic, or full`)
  }
  if (config.inline === true) return "inline"
  if (config.basic === true) return "basic"
  if (config.full === true) return "full"
  fail(`${path}.config.profile must be inline, basic, or full`)
}

function relationPageTypes(
  config: JsonRecord,
  path: string
): [PageType, ...PageType[]] {
  const pageTypes = config.pageTypes
  if (
    !Array.isArray(pageTypes) ||
    pageTypes.length === 0 ||
    !pageTypes.every((item) => typeof item === "string" && isPageType(item))
  ) {
    fail(`${path}.config.pageTypes must name at least one existing pageType`)
  }
  return pageTypes as [PageType, ...PageType[]]
}

/** The opt-in to a placeholder is the choice of our code, never of a model: a
 * new icon has it, and an icon that is in the `stored` block keeps what it has
 * there. The icon of a button list has none, because Buttons draws nothing
 * for an empty icon. */
function withIconOptIns<F extends FieldSpec>(field: F, stored?: FieldSpec, inButton?: boolean): F
function withIconOptIns(field: FieldSpec, stored?: FieldSpec, inButton = false): FieldSpec {
  if (field.kind === "icon") {
    const shows = !inButton && (stored?.kind !== "icon" || stored.config?.showsPlaceholder)
    return { kind: "icon", ...(field.optional && { optional: true }), ...(shows && { config: { showsPlaceholder: true } }) }
  }
  if (field.kind === "group") {
    const before = stored?.kind === "group" ? stored.fields : {}
    return { ...field, fields: Object.fromEntries(Object.entries(field.fields)
      .map(([name, child]) => [name, withIconOptIns(child, before[name], inButton)])) }
  }
  if (field.kind !== "list") return field
  return { ...field, item: withIconOptIns(field.item, stored?.kind === "list" ? stored.item : undefined,
    isButtonDefinition(specToPrimitive(field))) }
}

/** What an update does not name stays as it is stored: a label, a hint or a sample
 * text goes only with its field. withStoredSample keeps the example by the same rule.
 * A label with a wrong path is refused, before the dead ones are dropped. */
function withStoredFacts(spec: BlockSpec, stored: BlockSpec): BlockSpec {
  const fieldLabels = { ...stored.fieldLabels, ...spec.fieldLabels }
  removedFields(stored, { ...spec, fieldLabels })
  const [now, before] = [spec, stored].map((from) => [...specFieldsByPath(from).keys()].filter((path) => path !== "primary" && !path.endsWith("[]")))
  const plain = (path: string) => path.replace(/^primary\.|\[\d*\]/g, "")
  for (const key of Object.keys(spec.fieldLabels ?? {}))
    if (!now!.includes(key) && !before!.includes(key))
      throw new FieldChangeRefusedError("label", key, now!.find((path) => plain(path) === plain(key)) ?? "")
  const localizedSample = { ...stored.localizedSample, ...spec.localizedSample }
  for (const [language, copy] of Object.entries(stored.localizedSample ?? {})) {
    const given = spec.localizedSample?.[language] ?? {}
    const named = new Set(Object.keys(given).map((key) => localizedSamplePath(key).join(".")))
    const kept = Object.entries(copy).filter(([key]) => !named.has(localizedSamplePath(key).join(".")))
    localizedSample[language] = { ...Object.fromEntries(kept), ...given }
  }
  const { labels, markdownImport, coverage, emptyLookApproved, aiHint } = stored
  return {
    markdownImport, coverage, emptyLookApproved,
    // The block has one name for all languages, so a new name goes into the stored ones.
    labels: spec.label === stored.label ? labels : withOneNewBlockName({ ...spec, labels }).labels,
    ...spec, fieldLabels, localizedSample,
    // The answers of the visitors stand under the identifier, so an update never gives another one.
    formId: stored.formId ?? spec.formId, inputs: spec.inputs ?? stored.inputs,
    aiHint: { purpose: spec.aiHint?.purpose ?? aiHint?.purpose, fields: spec.aiHint?.fields ?? aiHint?.fields },
  }
}

/** Each sample text that an update leaves in the block fits its field, in each language:
 * a lower limit never puts a text of ours in place of the site owner's. */
function assertSampleTextsFit(spec: BlockSpec, preview: Record<string, unknown>) {
  const texts = (value: unknown, key = ""): [string, string][] => typeof value === "string" ? [[key, value]]
    : Array.isArray(value) ? value.flatMap((row, index) => texts(row, `${key}[${index}]`))
    : isRecord(value) ? Object.entries(value).flatMap(([name, child]) => texts(child, key ? `${key}.${name}` : name)) : []
  const fields = specFieldsByPath(spec)
  const { localizedSample = {} } = withLiveFacts({ ...spec, localizedSample: { ...spec.localizedSample, preview: Object.fromEntries(texts(preview)) } })
  for (const [place, copy] of Object.entries(localizedSample))
    for (const [key, text] of Object.entries(copy)) {
      const field = fields.get((/[.[]/.test(key) ? key : `primary.${key}`).replace(/\[\d+\]/g, "[]"))
      const max = field?.kind === "text" ? field.config?.maxLength as number | undefined : undefined
      if (max !== undefined && text.length > max) throw new FieldChangeRefusedError("sample", key, place, `${max}`)
    }
}

type BlockFields = Pick<BlockSpec, "primary" | "items">
function withBlockIconOptIns<S extends BlockFields>(spec: S, stored?: BlockFields): S {
  const rows = (from?: BlockFields) => from?.items && { kind: "list" as const, item: from.items.item }
  const items = rows(spec)
  return { ...spec, primary: withIconOptIns(spec.primary, stored?.primary),
    ...(spec.items && items ? { items: { ...spec.items, item: withIconOptIns(items, rows(stored)).item } } : {}) }
}

/** A field that an update adds is not required: the pages that use the block
 * have no value for it, and each of them would stop at Publish (owner,
 * 2026-12-28). A spec that wants it required says `"optional": false`. Without a word the stored mark stays. */
function withNewFieldsOptional<F extends FieldSpec>(field: F, raw: unknown, stored?: FieldSpec): F
function withNewFieldsOptional(field: FieldSpec, raw: unknown, stored?: FieldSpec): FieldSpec {
  const input = isRecord(raw) ? raw : {}
  if (field.kind === "list")
    return { ...field, item: withNewFieldsOptional(field.item, input.item, stored?.kind === "list" ? stored.item : undefined) }
  if (field.kind !== "group") return field
  const inputs = isRecord(input.fields) ? input.fields : {}
  const before = stored?.kind === "group" ? stored.fields : {}
  return { ...field, fields: Object.fromEntries(Object.entries(field.fields).map(([name, child]) => {
    const own = inputs[name]
    const stays = !(isRecord(own) && typeof own.optional === "boolean") && before[name]?.kind === "text" && before[name].config?.requiredToPublish
    const next = withNewFieldsOptional(stays && child.kind === "text"
      ? { ...child, config: { ...child.config, requiredToPublish: true } } : child, own, before[name])
    const optional = isRecord(own) && typeof own.optional === "boolean" ? own.optional
      : before[name] ? before[name].optional : !["group", "boolean", "select"].includes(child.kind) || undefined
    return [name, optional === undefined ? next : { ...next, optional } as FieldSpec]
  })) }
}

/** The comparison with the paste tells which links had no name, never a model or an update.
 * A mark follows the place of a sample row, not the row: it concerns example content only, and publishing refuses an empty name. */
function withStoredUnnamedLinks(spec: BlockSpec, stored?: BlockSpec): BlockSpec {
  if (!spec.coverage) return spec
  return { ...spec, coverage: spec.coverage.map(({ path, status, reason }) => {
    const unnamed = stored?.coverage?.find((row) => row.path === path)?.unnamed
    return { path, status, reason, ...(unnamed && { unnamed }) }
  }) }
}

function validateFieldSpec(rawInput: unknown, path: string): FieldSpec {
  if (!isRecord(rawInput)) fail(`${path} must be an object`)
  assertFieldHasNoAs(rawInput, path, "parser")

  // Models routinely emit `{ kind: "button" }` instead of the documented
  // `{ kind: "ref", ref: "button" }` shape — accept both so a prompt slip
  // doesn't tank the whole spec.
  const raw: JsonRecord =
    rawInput.kind === "button" && rawInput.ref === undefined
      ? { ...rawInput, kind: "ref", ref: "button" }
      : rawInput

  const kind = normalizeKind(reqString(raw, "kind"))
  switch (kind) {
    case "text": {
      const config = raw.config
      if (config === undefined) return { kind, ...optionalFlag(raw) }
      if (!isRecord(config)) fail(`${path}.config must be an object`)
      return {
        kind,
        ...optionalFlag(raw),
        config: {
          multiline:
            typeof config.multiline === "boolean"
              ? config.multiline
              : undefined,
          maxLength: optNumber(config, "maxLength"),
          placeholder: optString(config, "placeholder"),
          // The default (translatable) is omitted.
          translatable:
            optBoolean(config, "translatable") === false ? false : undefined,
          requiredToPublish: optBoolean(config, "requiredToPublish") === true ? true : undefined,
          ownerOnly: optBoolean(config, "ownerOnly") === true ? true : undefined,
          shownWith: shownWithNames(config, path),
        },
      }
    }
    case "richText": {
      if (!isRecord(raw.config)) fail(`${path}.config is required`)
      const config: RichTextContractConfig & { placeholder?: string } = {}
      if (
        raw.config.contract !== undefined &&
        !["title", "inline", "basic", "full"].includes(
          String(raw.config.contract)
        )
      )
        fail(`${path}.config.contract is invalid`)
      if (raw.config.contract !== undefined) {
        config.contract = raw.config
          .contract as RichTextContractConfig["contract"]
      }
      // Keep both explicit declarations so the shared resolver can refuse a
      // conflict instead of silently dropping the legacy alias at admission.
      if (
        raw.config.profile !== undefined ||
        raw.config.contract === undefined
      ) {
        config.profile = richTextProfile(raw.config, path)
      }
      if (raw.config.heading !== undefined) {
        if (
          !isRecord(raw.config.heading) ||
          !["blockTitle", "itemTitle"].includes(String(raw.config.heading.role))
        )
          throw new BlockAdmissionError("title-contract", `Invalid BlockSpec: ${path}.config.heading.role is invalid`, "title-role")
        const { level } = raw.config.heading
        if (level !== undefined && !isHeadingLevel(level))
          throw new BlockAdmissionError("title-contract", `Invalid BlockSpec: ${path}.config.heading.level must be a whole number from 1 to 6`, "title-level")
        if (
          raw.config.heading.parent !== undefined &&
          typeof raw.config.heading.parent !== "string"
        )
          throw new BlockAdmissionError("heading-floor-parent", `Invalid BlockSpec: ${path}.config.heading.parent must be a string`, "parent-invalid")
        config.heading = {
          role: raw.config.heading.role as "blockTitle" | "itemTitle",
          ...(typeof raw.config.heading.parent === "string"
            ? { parent: raw.config.heading.parent }
            : {}),
          ...(level !== undefined ? { level } : {}),
        }
      }
      config.placeholder = optString(raw.config, "placeholder")
      if (optBoolean(raw.config, "smallEditor")) config.smallEditor = true
      if (optBoolean(raw.config, "consent")) config.consent = true
      resolveFieldContract(config)
      return { kind, ...optionalFlag(raw), config }
    }
    case "image":
      return { kind, ...optionalFlag(raw) }
    case "icon": {
      const shows = isRecord(raw.config) && optBoolean(raw.config, "showsPlaceholder") === true
      return { kind, ...optionalFlag(raw), ...(shows ? { config: { showsPlaceholder: true } } : {}) }
    }
    case "link": {
      const config = isRecord(raw.config)
        ? { pairsWith: optString(raw.config, "pairsWith") }
        : undefined
      return { kind, ...optionalFlag(raw), ...(config ? { config } : {}) }
    }
    case "relation": {
      if (!isRecord(raw.config)) fail(`${path}.config is required`)
      return {
        kind,
        ...optionalFlag(raw),
        config: {
          pageTypes: relationPageTypes(raw.config, path),
          tag: optString(raw.config, "tag"),
        },
      }
    }
    case "boolean": {
      if (!isRecord(raw.config)) fail(`${path}.config is required`)
      if (typeof raw.config.default !== "boolean") {
        fail(`${path}.config.default must be boolean`)
      }
      return {
        kind,
        ...optionalFlag(raw),
        config: {
          label: optString(raw.config, "label"),
          description: optString(raw.config, "description"),
          default: raw.config.default,
        },
      }
    }
    case "select": {
      if (!isRecord(raw.config)) fail(`${path}.config is required`)
      if (
        !Array.isArray(raw.config.options) ||
        raw.config.options.length < 2 ||
        !raw.config.options.every((item) => typeof item === "string")
      ) {
        fail(`${path}.config.options must contain at least two strings`)
      }
      const options = raw.config.options.map((item) => item.trim())
      const defaultValue = reqString(raw.config, "default")
      if (!options.includes(defaultValue)) {
        fail(`${path}.config.default must be one of options`)
      }
      const labels: Record<string, string> | undefined = isRecord(
        raw.config.labels
      )
        ? Object.fromEntries(
            Object.entries(raw.config.labels).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string"
            )
          )
        : undefined
      return {
        kind,
        ...optionalFlag(raw),
        config: { options, default: defaultValue, labels },
      }
    }
    case "number": {
      if (!isRecord(raw.config)) fail(`${path}.config is required`)
      const defaultValue = optNumber(raw.config, "default")
      if (defaultValue === undefined) {
        fail(`${path}.config.default must be a number`)
      }
      return {
        kind,
        ...optionalFlag(raw),
        config: {
          min: optNumber(raw.config, "min"),
          max: optNumber(raw.config, "max"),
          step: optNumber(raw.config, "step"),
          default: defaultValue,
        },
      }
    }
    case "date":
    case "datetime": {
      const config = raw.config
      if (config === undefined) return { kind, ...optionalFlag(raw) }
      if (!isRecord(config)) fail(`${path}.config must be an object`)
      return {
        kind,
        ...optionalFlag(raw),
        config: { placeholder: optString(config, "placeholder") },
      }
    }
    case "geopoint":
      return { kind, ...optionalFlag(raw) }
    case "embed": {
      const config = raw.config
      if (config === undefined) return { kind, ...optionalFlag(raw) }
      if (!isRecord(config)) fail(`${path}.config must be an object`)
      return {
        kind,
        ...optionalFlag(raw),
        config: { placeholder: optString(config, "placeholder") },
      }
    }
    case "table": {
      const config = raw.config
      if (config === undefined) return { kind, ...optionalFlag(raw) }
      if (!isRecord(config)) fail(`${path}.config must be an object`)
      const minColumns = optNumber(config, "minColumns")
      const maxColumns = optNumber(config, "maxColumns")
      if (
        minColumns !== undefined &&
        maxColumns !== undefined &&
        minColumns > maxColumns
      ) {
        fail(`${path}.config.minColumns must be <= maxColumns`)
      }
      return {
        kind,
        ...optionalFlag(raw),
        config: { minColumns, maxColumns },
      }
    }
    case "group": {
      if (!isRecord(raw.fields)) fail(`${path}.fields is required`)
      const fields: Record<string, FieldSpec> = {}
      for (const [name, child] of Object.entries(raw.fields)) {
        validateFieldName(name)
        fields[name] = validateFieldSpec(child, `${path}.fields.${name}`)
      }
      if (Object.keys(fields).length === 0) {
        fail(`${path}.fields must not be empty`)
      }
      return { kind, ...optionalFlag(raw), fields }
    }
    case "list": {
      if (raw.item === undefined) fail(`${path}.item is required`)
      const min = isRecord(raw.config)
        ? optNumber(raw.config, "min")
        : undefined
      const max = isRecord(raw.config)
        ? optNumber(raw.config, "max")
        : undefined
      return {
        kind,
        ...optionalFlag(raw),
        item: validateFieldSpec(raw.item, `${path}.item`),
        config:
          min === undefined && max === undefined ? undefined : { min, max },
      }
    }
    case "ref": {
      const ref = reqString(raw, "ref")
      if (ref !== "button") fail(`${path}.ref must be "button"`)
      return { kind, ref, ...optionalFlag(raw) }
    }
    default:
      fail(`${path}.kind "${kind}" is not a supported field primitive`)
  }
}

function hasOwn(obj: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

/** Preview values are emitted as source, so reject values JSON.stringify would
 * silently drop or rewrite before the primitive validator sees them. */
function assertJsonPreviewValue(
  value: unknown,
  path: string,
  seen = new WeakSet<object>()
): void {
  if (value === null) return
  if (typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") {
    if (Number.isFinite(value)) return
    fail(`${path} must contain only finite JSON numbers`)
  }
  if (typeof value !== "object") {
    fail(`${path} must contain only JSON values`)
  }
  if (seen.has(value)) fail(`${path} must not contain circular data`)
  seen.add(value)
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertJsonPreviewValue(item, `${path}[${index}]`, seen)
    )
  } else {
    for (const [key, child] of Object.entries(value as JsonRecord)) {
      assertJsonPreviewValue(child, `${path}.${key}`, seen)
    }
  }
  seen.delete(value)
}

function validatePreviewBounds(
  field: FieldSpec,
  value: unknown,
  path: string
): void {
  if (field.kind === "text" && typeof value === "string") {
    const maxLength = field.config?.maxLength
    if (maxLength !== undefined && value.length > maxLength) {
      fail(`${path} exceeds maxLength ${maxLength}`)
    }
  }

  if (field.kind === "number" && typeof value === "number") {
    if (field.config.min !== undefined && value < field.config.min) {
      fail(`${path} is below min ${field.config.min}`)
    }
    if (field.config.max !== undefined && value > field.config.max) {
      fail(`${path} exceeds max ${field.config.max}`)
    }
  }

  if (field.kind === "list" && Array.isArray(value)) {
    const min = field.config?.min
    const max = field.config?.max
    if (min !== undefined && value.length < min) {
      fail(`${path} contains fewer than min ${min} items`)
    }
    if (max !== undefined && value.length > max) {
      fail(`${path} contains more than max ${max} items`)
    }
  }

  if (field.kind === "table" && isRecord(value)) {
    const min = field.config?.minColumns
    const max = field.config?.maxColumns
    const assertColumns = (row: unknown, rowPath: string): void => {
      if (!Array.isArray(row)) return
      if (min !== undefined && row.length < min) {
        fail(`${rowPath} contains fewer than minColumns ${min}`)
      }
      if (max !== undefined && row.length > max) {
        fail(`${rowPath} contains more than maxColumns ${max}`)
      }
    }
    if (hasOwn(value, "headerRow")) {
      assertColumns(value.headerRow, `${path}.headerRow`)
    }
    if (Array.isArray(value.rows)) {
      value.rows.forEach((row, index) =>
        assertColumns(row, `${path}.rows[${index}]`)
      )
    }
  }
}

function validatePreviewValue(
  field: FieldSpec,
  value: unknown,
  path: string
): void {
  assertJsonPreviewValue(value, path)
  if (field.kind === "group" && isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(field.fields, key)) {
        fail(`${path}.${key} is not declared by the group field`)
      }
    }
  }
  try {
    validate(specToPrimitive(field).validator, value, { throw: true })
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : ""
    fail(`${path} does not satisfy its field validator${detail}`)
  }

  validatePreviewBounds(field, value, path)

  if (field.kind === "richText" && typeof value === "string") {
    const resolved = resolveFieldContract(field.config)
    const result = validateStrict(resolved, value)
    if (!result.ok)
      fail(`${path} does not satisfy its rich-text profile: ${result.error}`)
  }

  if (field.kind === "group" && isRecord(value)) {
    for (const [key, child] of Object.entries(field.fields)) {
      if (hasOwn(value, key)) {
        validatePreviewValue(child, value[key], `${path}.${key}`)
      }
    }
  }

  if (field.kind === "list" && Array.isArray(value)) {
    value.forEach((item, index) =>
      validatePreviewValue(field.item, item, `${path}[${index}]`)
    )
  }
}

/** Validate only supplied preview values; omitted values are synthesized later. */
export function assertBlockSpecPreview(spec: BlockSpec): void {
  if (spec.renamedFrom !== undefined) fail("renamedFrom is reserved; field renames are not supported")
  const preview = spec.preview
  if (preview === undefined) return

  if (!isRecord(preview)) fail("preview must be an object")
  for (const key of Object.keys(preview)) {
    if (key !== "primary" && key !== "items") {
      fail(`preview.${key} is not supported`)
    }
  }
  if (hasOwn(preview, "primary")) {
    validatePreviewValue(spec.primary, preview.primary, "preview.primary")
  }
  if (hasOwn(preview, "items")) {
    if (!spec.items) fail("preview.items is not allowed without items")
    validatePreviewValue(
      {
        kind: "list",
        item: spec.items.item,
        config: { min: spec.items.min, max: spec.items.max },
      },
      preview.items,
      "preview.items"
    )
  }
}

function settleProposedDoc(field: Extract<FieldSpec, { kind: "richText" }>, value: string) {
  if (!value.trimStart().startsWith("{")) return value
  let doc: unknown
  try {
    doc = JSON.parse(value)
  } catch {
    return value // Leave malformed JSON to strict validation.
  }
  if (!isRecord(doc) || doc.type !== "doc") return value
  const { contract, headingDefaultLevel } = resolveFieldContract(field.config)
  let removedImage = false
  visitProseMirrorNodes(doc, (node) => {
    // A sample title is new: it starts at the level of its own field.
    if (contract === "title" && node.type === "heading") node.attrs = { level: headingDefaultLevel }
    if (Array.isArray(node.marks)) {
      // A link in a text stays, without an address: the page editor sets it. A title holds no link.
      const marks = node.marks.flatMap(mark => !isRecord(mark) || mark.type !== "link" ? [mark]
        : contract === "title" ? [] : [{ type: "link", attrs: { href: "" } }])
      if (marks.length) node.marks = marks
      else delete node.marks
    }
    if (!Array.isArray(node.content)) return
    const kept = node.content.filter(child => !isRecord(child) || child.type !== "image")
    if (kept.length === node.content.length) return
    removedImage = true
    // Quotes and table cells still need a block after losing their only image.
    node.content = kept.length ? kept : [{ type: "paragraph" }]
  })
  const clean = JSON.stringify(doc)
  return removedImage && isRichTextEmpty(clean)
    ? synthesizedPreviewValue(field, "copy", 0) as string
    : clean
}

/** The localized sample with each of its rich-text values settled in place. */
function settleLocalizedSample(
  spec: BlockSpec,
  settle: (field: Extract<FieldSpec, { kind: "richText" }>, value: string, language: string, key: string) => string
) {
  for (const [language, copy] of Object.entries(spec.localizedSample ?? {})) {
    for (const [key, value] of Object.entries(copy)) {
      const [root, ...path] = localizedSamplePath(key).filter((part) => !/^\d+$/.test(part))
      const field = fieldSpecAtAccess(spec, { root: root === "items" ? "item" : "primary", path })
      if (field?.kind === "richText") copy[key] = settle(field, value, language, key)
    }
  }
  return spec.localizedSample
}

/** The sample that an update leaves out stays as it is stored. Only a new field,
 * and a stored value that its field does not take any more, gets an example. */
function withStoredSample(spec: BlockSpec, stored: BlockSpec, preview: BlockSpec["preview"]): BlockSpec {
  const example = resolveBlockSpecPreview({ ...spec, preview: undefined })
  const keep = (field: FieldSpec, old: FieldSpec | undefined, value: unknown, made: unknown): unknown => {
    if (!old) return made
    if (field.kind === "group" && old.kind === "group" && isRecord(value) && isRecord(made))
      return Object.fromEntries(Object.entries(field.fields).map(([name, child]) => [name, keep(child, old.fields[name], value[name], made[name])])
        .filter(([, kept]) => kept !== undefined))
    if (value === undefined && field.optional) return undefined
    const next = field.kind === "list" && old.kind === "list" && Array.isArray(value)
      // Rows that fit stay; a higher minimum adds only the missing ones.
      ? [...value, ...(made as unknown[]).slice(value.length, field.config?.min ?? 0)].slice(0, field.config?.max)
        .map((row) => keep(field.item, old.item, row, synthesizedPreviewValue(field.item, "items", 0))) : value
    try {
      validatePreviewValue(field, next, "preview")
      return next
    } catch { return made }
  }
  const rows = (from: BlockSpec) => from.items && { kind: "list" as const, item: from.items.item, config: { min: from.items.min, max: from.items.max } }
  const items = rows(spec)
  return { ...spec, preview: {
    primary: keep(spec.primary, stored.primary, preview?.primary, example.primary),
    ...(items && { items: keep(items, rows(stored), preview?.items, example.items) }),
    ...spec.preview,
  } }
}

/** An update never sets the level of a sample title, whatever the answer says:
 * a title that the stored sample has keeps its level, in each language, and a
 * new one starts at the level of its field. */
function withStoredTitleLevels(
  spec: BlockSpec,
  stored: Pick<BlockSpec, "preview" | "localizedSample">
): BlockSpec {
  const settleTitle = (field: Extract<FieldSpec, { kind: "richText" }>, value: string, before: unknown) => {
    const { contract, headingDefaultLevel } = resolveFieldContract(field.config)
    return contract === "title"
      ? atTitleLevel(value, storedTitleLevel(before, headingDefaultLevel))
      : value
  }
  const settle = (field: FieldSpec, value: unknown, before: unknown): unknown => {
    if (field.kind === "richText" && typeof value === "string")
      return settleTitle(field, value, before)
    if (field.kind === "list" && Array.isArray(value))
      return value.map((row, index) => settle(field.item, row, Array.isArray(before) ? before[index] : undefined))
    if (field.kind === "group" && isRecord(value))
      return Object.fromEntries(Object.entries(value).map(([name, child]) => {
        const childField = field.fields[name]
        return [name, childField ? settle(childField, child, isRecord(before) ? before[name] : undefined) : child]
      }))
    return value
  }
  const sample = resolveBlockSpecPreview(spec)
  const localizedSample = structuredClone(spec.localizedSample)
  // `heading` and `primary.heading` name one field: both sides use its path.
  const pathOf = (key: string) => localizedSamplePath(key).join(".")
  const storedCopy = (language: string) => Object.fromEntries(
    Object.entries(stored.localizedSample?.[language] ?? {}).map(([key, value]) => [pathOf(key), value]))
  settleLocalizedSample({ ...spec, localizedSample }, (field, value, language, key) =>
    settleTitle(field, value, storedCopy(language)[pathOf(key)] ?? readAt(stored.preview, pathOf(key))))
  return {
    ...spec,
    preview: {
      primary: settle(spec.primary, sample.primary, stored.preview?.primary),
      ...(spec.items && { items: settle({ kind: "list", item: spec.items.item }, sample.items, stored.preview?.items) }),
    },
    ...(localizedSample && { localizedSample }),
  }
}

// The model supplies sample copy and styling. Only the page editor can
// choose destinations and trusted page or Media references.
function settleProposedValue(field: FieldSpec, value: unknown): unknown {
  if (field.kind === "group" && isRecord(value)) {
    for (const [key, child] of Object.entries(field.fields)) {
      const needsDefault = !child.optional &&
        ["image", "link", "relation", "ref", "select", "icon", "embed"].includes(child.kind)
      if (hasOwn(value, key) || needsDefault) {
        value[key] = settleProposedValue(child, value[key])
      }
    }
  } else if (field.kind === "list" && Array.isArray(value)) {
    return value.map((row) => settleProposedValue(field.item, row))
  } else if (field.kind === "richText" && typeof value === "string") {
    return settleProposedDoc(field, value)
  } else if (field.kind === "embed") {
    return synthesizedPreviewValue(field, "embed", 0)
  } else if (field.kind === "link" || field.kind === "relation") {
    return specToPrimitive(field).default
  } else if (field.kind === "select") {
    return typeof value === "string" && field.config.options.includes(value)
      ? value : field.config.default
  } else if (field.kind === "icon") {
    // Only the product puts the drawing of a paste into its field, after the answer.
    return settlePreviewValue(field, pastedIconFile(value) === undefined ? value : "")
  } else if (field.kind === "ref") {
    // The shared button embeds a link, two selects and an optional icon.
    const sample: JsonRecord = { ...button.default }
    if (isRecord(value)) {
      const fields = button.config.fields
      for (const key of ["label", "variant", "withIcon", "iconPlacement", "enabled"] as const) {
        if (hasOwn(value, key) && validate(fields[key].validator, value[key]))
          sample[key] = value[key]
      }
      if (sample.withIcon || hasOwn(value, "icon"))
        sample.icon = settlePreviewValue({ kind: "icon", optional: !sample.withIcon }, value.icon)
    }
    return sample
  } else if (field.kind === "image") {
    return {
      ...imagePrimitive.default,
      alt: isRecord(value) && typeof value.alt === "string" ? value.alt : "",
    }
  }
  return value
}

export function parseProposedBlockSpecJson(specJson: string) {
  const raw: unknown = JSON.parse(specJson)
  const spec = validateBlockSpec(raw, true)
  // Carry the same cleaned preview into Create and every renderer retry.
  return { spec, specJson: JSON.stringify(raw, null, 2) }
}

/** Creation only; registered definitions and ordinary updates are never
 * judged here. A new block that holds a paired link (a destination with a
 * separately bound label, a button included) may declare only exact,
 * non-visible coverage rows, so no row can excuse the pair's proof. */
export function assertNewPairedLinkCoverage(
  spec: Pick<BlockSpec, "type" | "primary" | "items" | "coverage">
): void {
  if (!spec.coverage?.length) return
  const fields = specFieldsByPath(spec)
  // A button list is either a `button` reference or an inline group of the
  // same shape; field coverage exempts both by the same predicate.
  const buttonList = (field: FieldSpec | Primitive) => field.kind === "list" && "item" in field &&
    ((field.item as FieldSpec).kind === "ref" || isButtonDefinition(specToPrimitive(field as FieldSpec)))
  const paired = [...fields.values()].some((field) => field.kind === "ref" || buttonList(field) ||
    (field.kind === "link" && typeof (field.config as { pairsWith?: unknown } | undefined)?.pairsWith === "string"))
  if (!paired) return
  for (const { path, status } of spec.coverage) {
    const field = path === "primary" || path.endsWith("[]") ? undefined : fields.get(path)
    const what = path === "*" ? "wildcard"
      : !field ? "unknown"
      : buttonList(field) ? "whole button list"
      : status === "structural" && ["text", "richText", "image", "icon"].includes(field.kind) ? "visible field"
      : undefined
    if (what)
      throw new Error(`field coverage ${spec.type}: ${path}: ${what} coverage cannot excuse a paired link on a new block`)
  }
}

function validateBlockSpec(raw: unknown, proposal = false, creation = proposal, stored?: BlockSpec): BlockSpec {
  if (!isRecord(raw)) fail("root must be an object")
  if (raw.renamedFrom !== undefined) throw new FieldChangeRefusedError("renamed")

  const type = reqString(raw, "type")
  if (!KEBAB.test(type)) fail("type must be kebab-case")
  if (creation && toCamel(type).length > CODE_NAME_LIMIT)
    failBlock(`code name must be ${CODE_NAME_LIMIT} characters or less`)
  const label = reqString(raw, "label")
  const description = reqString(raw, "description")

  const icon = reqString(raw, "icon")
  if (!ICON.test(icon)) fail("icon must be a lucide-react PascalCase export")
  if (!(icon in LucideIcons)) {
    fail(`icon "${icon}" is not exported by lucide-react`)
  }

  const group =
    raw.group === undefined
      ? stored?.group ?? inferBlockGroup({ type, label, description })
      : reqString(raw, "group")
  if (!ALLOWED_GROUPS.has(group)) {
    fail(
      `group "${group}" is not one of: ${[...ALLOWED_GROUPS].join(", ")}. ` +
        `Choose an existing group, or add a governed taxonomy value in a reviewed change.`
    )
  }

  let primary = validateFieldSpec(raw.primary, "primary")
  if (primary.kind !== "group") fail("primary must be a group field")

  let items: BlockSpec["items"]
  if (raw.items !== undefined) {
    if (!isRecord(raw.items)) fail("items must be an object")
    items = {
      item: validateFieldSpec(raw.items.item, "items.item"),
      ...optionalFlag(raw.items),
      min: optNumber(raw.items, "min"),
      max: optNumber(raw.items, "max"),
    }
  }

  if (creation || stored) ({ primary, items } = withBlockIconOptIns({ primary, items }, stored))
  if (stored) {
    primary = withNewFieldsOptional(primary, raw.primary, stored.primary)
    if (items && isRecord(raw.items)) {
      const { item } = items
      const optional = raw.items.optional ?? (!stored.items || stored.items.optional)
      items = { ...items, item: withNewFieldsOptional(item, raw.items.item, stored.items?.item),
        ...(typeof optional === "boolean" && { optional }) }
    }
  }

  if (proposal && isRecord(raw.preview)) {
    if (hasOwn(raw.preview, "primary"))
      raw.preview.primary = settleProposedValue(primary, raw.preview.primary)
    if (items && Array.isArray(raw.preview.items))
      raw.preview.items = raw.preview.items.map((row) => settleProposedValue(items.item, row))
  }

  let aiHint: BlockSpec["aiHint"]
  if (raw.aiHint !== undefined) {
    if (!isRecord(raw.aiHint)) fail("aiHint must be an object")
    const fields = raw.aiHint.fields
    aiHint = {
      purpose: optString(raw.aiHint, "purpose"),
      fields:
        fields === undefined
          ? undefined
          : Array.isArray(fields) &&
              fields.every((item) => typeof item === "string")
            ? fields
            : fail("aiHint.fields must be an array of strings"),
    }
  }

  const declared: BlockSpec = {
    type,
    label,
    description,
    icon,
    group,
    primary,
    items,
    preview:
      raw.preview === undefined
        ? undefined
        : isRecord(raw.preview)
          ? {
              ...(hasOwn(raw.preview, "primary")
                ? { primary: raw.preview.primary }
                : {}),
              ...(hasOwn(raw.preview, "items")
                ? { items: raw.preview.items }
                : {}),
            }
          : fail("preview must be an object"),
    aiHint,
    ...optFacts(raw, proposal),
  }
  // A new block's own rows are judged before dead rows are pruned.
  if (creation) assertNewPairedLinkCoverage(declared)
  const update = stored?.type === type ? withStoredFacts(declared, stored) : declared
  const parsed = withLiveFacts(withStoredUnnamedLinks(update, stored))
  if (stored?.type === type) assertSampleTextsFit(parsed, { ...stored.preview, ...parsed.preview })
  // Localized copy overrides the preview when the page editor inserts a sample.
  if (proposal && parsed.localizedSample)
    raw.localizedSample = settleLocalizedSample(parsed, (field, value) => settleProposedDoc(field, value))
  // Settle icons (S7) and plain-text rich text before strict preview checks.
  const spec = settleBlockSpecPreview(parsed)
  assertBlockSpecPreview(spec)
  return spec
}

function inferBlockGroup({
  type,
  label,
  description,
}: {
  type: string
  label: string
  description: string
}): string {
  const haystack = `${type} ${label} ${description}`.toLowerCase()
  for (const [group, keywords] of GROUP_KEYWORDS) {
    if (keywords.some((keyword) => haystack.includes(keyword))) return group
  }
  return "misc"
}

/** `newBlock` marks the creation parse of a new Block Type; ordinary
 * updates leave it out and are not judged again. A new block has one name for
 * all languages, on every way that creates one. An update hands over the
 * `stored` block, which tells what each of its icons does while it is empty. */
export function parseBlockSpecJson(
  specJson: string,
  { newBlock = false, stored }: { newBlock?: boolean; stored?: BlockSpec } = {}
): BlockSpec {
  try {
    const spec = validateBlockSpec(JSON.parse(specJson), false, newBlock, stored)
    return newBlock ? withOneNewBlockName(spec) : spec
  } catch (error) {
    if (error instanceof SyntaxError) {
      fail("JSON could not be parsed")
    }
    throw error
  }
}

function toScreamingSnake(type: string): string {
  return type.replace(/-/g, "_").toUpperCase()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function readSource(root: string, file: string): Promise<string> {
  return readFile(rootFile(root, file), "utf8")
}

async function writeNewSource(
  root: string,
  file: string,
  source: string | Buffer
): Promise<void> {
  const target = rootFile(root, file)
  assertAuthoringPath(root, target)
  writeBlockFileAtomically(root, file, source, { exclusive: true })
}

async function writeExistingSource(
  root: string,
  file: string,
  source: string
): Promise<void> {
  writeBlockFileAtomically(root, file, source)
}

async function removeSourceIfExists(
  root: string,
  file: string
): Promise<boolean> {
  const target = rootFile(root, file)
  if (!(await fileExists(target))) return false
  assertAuthoringPath(root, target)
  recordBlockFile(root, file, null)
  await unlink(target)
  return true
}

function registeredBlockTypes(source: string): Set<string> {
  // The registry is the single source of registered types;
  // `REGISTERED_BLOCK_TYPES` derives from its keys, so read those directly.
  const match = source.match(
    /export const blockDefs = \{([\s\S]*?)\n\} as const/
  )
  const entries = match?.[1]?.match(/^\s*"([^"]+)":/gm) ?? []
  return new Set(
    entries
      .map((entry) => entry.match(/"([^"]+)"/)?.[1])
      .filter((t): t is string => Boolean(t))
  )
}

/** Shared preflight/final admission: CLI dry-run, creation and the retained
 * admin action all pass through these persistence entry points. */
function assertGeneratedFieldCoverage(spec: BlockSpec, source: string, rendererPath: string, original?: BlockSpec): string {
  const descriptor = {
    primary: specToPrimitive(spec.primary),
    preview: spec.preview?.primary === undefined ? resolveBlockSpecPreview(spec) : spec.preview,
    ...(spec.items
      ? {
          items: specToPrimitive({
            kind: "list",
            ...(spec.items.optional && { optional: true }),
            item: spec.items.item,
            config: { min: spec.items.min, max: spec.items.max },
          }),
        }
      : {}),
    ...(spec.coverage ? { coverage: spec.coverage } : {}),
    ...(spec.inputs ? { requiresModule: "form", inputs: spec.inputs } : {}),
  }
  const normalized = normalizeRequiredFieldGuards(source, spec.type, descriptor)
  const failures = validateRendererBindings(
    normalized, spec.type, descriptor, true, rendererPath
  )
  if (failures.length) throw new Error(failures.join("\n"))
  assertCompleteSample(spec, original)
  return normalized
}

function topLevelFields(spec: BlockSpec): Map<string, "primary" | "item"> {
  const fields = new Map<string, "primary" | "item">()
  for (const key of Object.keys(spec.primary.fields)) fields.set(key, "primary")
  if (spec.items?.item.kind === "group") {
    for (const key of Object.keys(spec.items.item.fields))
      fields.set(key, "item")
  } else if (spec.items) {
    fields.set("items", "item")
  }
  return fields
}

function addedTopLevelFields(
  prev: BlockSpec,
  next: BlockSpec
): { name: string; scope: "primary" | "item" }[] {
  const before = topLevelFields(prev)
  const after = topLevelFields(next)
  return [...after.entries()]
    .filter(([name]) => !before.has(name))
    .map(([name, scope]) => ({ name, scope }))
}

function unrenderedTopLevelFields(
  fields: { name: string; scope: "primary" | "item" }[],
  rendererSource: string
): string[] {
  const accesses = new Set(rendererSource.match(/(?<![\w$])(?:(?:primary|item)\.[\w$]+|block\.items(?![\w$]))/g))
  // An input draws its placeholder itself, and a list also the words of its options.
  for (const [, input] of rendererSource.matchAll(/<KitInput\b[^>]*\bname="(\w+)"/g)) accesses.add(`primary.${input}Placeholder`)
  for (const [list, input] of rendererSource.matchAll(/<KitInput\b[^>]*\bname="(\w+)"[^>]*\/>/g))
    if (!/\boption=/.test(list)) for (const { name, scope } of fields) if (scope === "primary" && name.startsWith(`${input}Option`)) accesses.add(`primary.${name}`)
  return fields
    .filter(({ name, scope }) => {
      const access =
        scope === "primary"
          ? `primary.${name}`
          : name === "items"
            ? "block.items"
            : `item.${name}`
      // The current scaffold binds the whole button list through the typed kit.
      const boundButtonList =
        scope === "item" &&
        name === "items" &&
        /<Buttons\b[^>]*\bfields=\{fields\}[^>]*\bfieldPath=(["'])items\1/s.test(
          rendererSource
        )
      return !boundButtonList && !accesses.has(access)
    })
    .map(({ name }) => name)
}

function referencedBlockTypes(source: string): Set<string> {
  const types = new Set<string>()
  for (const match of source.matchAll(
    /\bcase\s+["']([a-z][a-z0-9-]*)["']\s*:/g
  )) {
    types.add(match[1]!)
  }
  for (const match of source.matchAll(
    /\bassembleBlock\(\s*["']([a-z][a-z0-9-]*)["']/g
  )) {
    types.add(match[1]!)
  }
  for (const match of source.matchAll(
    /\bcreateDefaultBlock\(\s*["']([a-z][a-z0-9-]*)["']/g
  )) {
    types.add(match[1]!)
  }
  for (const match of source.matchAll(
    /\bshipped:\s*\{\s*block:\s*["']([a-z][a-z0-9-]*)["']/g
  )) {
    types.add(match[1]!)
  }
  for (const match of source.matchAll(
    /\bblockDefs\.([a-z][A-Za-z0-9]*(?:_[0-9][A-Za-z0-9]*)*)\b/g
  )) {
    types.add(fromCamel(match[1]!))
  }
  return types
}

function removeSwitchCases(source: string, type: string): string {
  const quotedType = escapeRegExp(type)
  return source.replace(
    new RegExp(
      `\\n\\s*case\\s+["']${quotedType}["']\\s*:[\\s\\S]*?(?=\\n\\s*(?:case\\s+["']|default\\s*:))`,
      "g"
    ),
    ""
  )
}

function removeAssembleBlockCalls(source: string, type: string): string {
  return source.replace(
    new RegExp(
      `\\n\\s*assembleBlock\\(\\s*["']${escapeRegExp(type)}["'][^\\n]*\\),?`,
      "g"
    ),
    ""
  )
}

function removeTestBlocksNamingBlock(source: string, type: string): string {
  // `hero` must not match inside `hero-copy-01`: a dash continues the name.
  return source.replace(
    new RegExp(
      `\\n\\s*test\\(\\s*["'][^"']*(?<![\\w-])${escapeRegExp(type)}(?![\\w-])[^"']*["'][\\s\\S]*?\\n\\s*\\}\\)(?=\\n\\s*(?:test\\(|\\}\\)|$))`,
      "g"
    ),
    ""
  )
}

function removeResponseFixture(source: string, type: string): string {
  return source.replace(
    new RegExp(
      `\\nconst ${toScreamingSnake(type)}_RESPONSE = \`[\\s\\S]*?\`\\n`,
      "g"
    ),
    "\n"
  )
}

/**
 * The names the funnel generates for a block, as one regex alternation: the
 * renderer (`RichTextSection`), its `*Block` type, and its descriptor and def.
 * Only these are removed, as whole identifiers: a kit export (`RichText`) or a
 * longer block's names (`HeroCopy`, `heroWithTestimonialOverlay`) stay.
 */
function ownBlockIdentifiers(type: string): string {
  const camel = toCamel(type)
  return [
    rendererComponentName(type),
    `${toPascal(type)}Block`,
    `${camel}Block`,
    `${camel}Def`,
  ]
    .map(escapeRegExp)
    .join("|")
}

function removeTypeImport(source: string, type: string): string {
  const names = ownBlockIdentifiers(type)
  return source
    .replace(new RegExp(`,\\s*(?:${names})(?![\\w$])`, "g"), "")
    .replace(new RegExp(`(?<![\\w$])(?:${names})\\s*,\\s*`, "g"), "")
}

function removeTypeSpecificFunctions(source: string, type: string): string {
  return source.replace(
    new RegExp(
      `\\nfunction\\s+(?:${ownBlockIdentifiers(type)})\\s*\\([\\s\\S]*?\\n\\}(?=\\n\\n(?:function|/\\*\\*|export|const|$))`,
      "g"
    ),
    ""
  )
}

function removeClassificationFixtures(source: string, type: string): string {
  return source.replace(
    new RegExp(
      `\\n\\s*\\{[\\s\\S]*?shipped:\\s*\\{\\s*block:\\s*["']${escapeRegExp(type)}["'][\\s\\S]*?\\n\\s*\\},(?=\\n\\s*(?:\\{|//|\\]))`,
      "g"
    ),
    ""
  )
}

function cleanupSourceForBlockType(source: string, type: string): string {
  let next = removeSwitchCases(source, type)
  next = removeAssembleBlockCalls(next, type)
  next = removeTestBlocksNamingBlock(next, type)
  next = removeResponseFixture(next, type)
  next = removeTypeImport(next, type)
  next = removeTypeSpecificFunctions(next, type)
  next = removeClassificationFixtures(next, type)
  return next
}

export async function cleanupRetiredBlockReferences(
  root = projectRoot(),
  options: {
    dryRun?: boolean
    registeredTypes?: ReadonlySet<string>
  } = {}
): Promise<BlockReferenceCleanup> {
  if (isSiteBlockSource(root)) return { removedTypes: [], files: [] }
  const run = async () => {
    const registered =
      options.registeredTypes ??
      registeredBlockTypes(await readSource(root, INDEX_PATH))
    const sourceByFile = await Promise.all(
      BLOCK_REFERENCE_CLEANUP_FILES.map(async (file) => {
        if (!(await fileExists(rootFile(root, file)))) return undefined
        return { file, source: await readSource(root, file) }
      })
    )
    const existingSources = sourceByFile.filter(
      (
        item
      ): item is {
        file: (typeof BLOCK_REFERENCE_CLEANUP_FILES)[number]
        source: string
      } => item !== undefined
    )
    const retired = new Set<string>()
    for (const { source } of existingSources) {
      for (const type of referencedBlockTypes(source)) {
        if (!registered.has(type)) retired.add(type)
      }
    }

    const files: string[] = []
    for (const { file, source } of existingSources) {
      let next = source
      for (const type of retired) {
        next = cleanupSourceForBlockType(next, type)
      }
      if (next !== source) {
        if (!options.dryRun) await writeExistingSource(root, file, next)
        files.push(file)
      }
    }

    return { removedTypes: [...retired].sort(), files }
  }
  if (options.dryRun) {
    assertBlockWritesReady(root)
    return run()
  }
  return withBlockWrite(
    root,
    { block: "blocks", source: "cleanupRetiredBlockReferences" },
    run
  )
}

/** Authored provenance is determined only by the committed place marker. */
async function authoredBlockOrigin(root: string): Promise<BlockOrigin> {
  return readPlace(root) === "mother" ? "system" : "user"
}

/** The manifest's view of a block — its slug plus the picker metadata the
 *  generated `BLOCK_METADATA` projects (ADR-0021). */
function specToManifestEntry(
  spec: BlockSpec,
  origin: BlockOrigin
): BlockManifestEntry {
  return {
    type: spec.type,
    label: spec.label,
    description: spec.description,
    icon: spec.icon,
    group: spec.group,
    origin,
    admission: { exempt: [] },
  }
}

/** The spacing step THIS site actually uses. ADR-0020 gives every site its own
 *  token layer, and a fork may redefine `--spacing` — in which case `min-h-96`
 *  is no longer 24rem and the rewrite must stand down rather than resize the
 *  design behind the author's back. A globals.css we cannot read is treated the
 *  same way: decline, don't guess. */
export async function siteSpacingRemStep(root: string): Promise<number | null> {
  try {
    return spacingRemStepFromCss(siteCss(root))
  } catch {
    return null
  }
}

/** A file that the CSS of a block loads, such as a photo beside it. */
export type CssFile = { path: string; contents: Buffer }

export function blockCreationPersistencePaths(spec: BlockSpec, root = projectRoot(), { script, pastedCss, cssFiles }: { script?: ScriptFiles; pastedCss?: string; cssFiles?: CssFile[] } = {}): string[] {
  const scaffold = scaffoldBlock(spec, { root })
  const { style: stylePath } = blockPaths(spec.type, root)
  return [
    scaffold.descriptorPath,
    scaffold.rendererPath,
    stylePath,
    ...(script ? Object.values(blockScriptPaths(spec.type, root)) : []),
    ...(pastedCss ? [pastedCssPath(spec.type, root)] : []),
    ...(cssFiles ?? []).map(({ path }) => path),
    readListSource(root).blocks,
    INDEX_PATH,
    BLOCK_STYLES_PATH,
    "lib/blocks/builder.ts",
    "components/blocks/block-registry.tsx",
    "components/blocks/block-sim-registry.tsx",
    "components/blocks/tweak-loc-modules.d.ts",
    ...(isSiteBlockSource(root) ? [] : BLOCK_REFERENCE_CLEANUP_FILES),
  ]
}

/** `original`: the block that is copied. A copy is no new design, so it may have what its original has. */
type CreationCopy = { descriptorSource: string; rendererSource: string; original: BlockSpec; check: () => Promise<void> }

/** Everything Save does to a new block before it looks at the disk: each check, in this order, and each
 * change of the text. Save and its dry run share it, and the dry run is what a held AI answer goes through,
 * so the block that is shown is the block that is saved. */
async function checkNewBlock(
  inputSpec: BlockSpec,
  root: string,
  options: { rendererBody?: string; bodyRules?: BodyRules; script?: ScriptFiles },
  copy?: CreationCopy
) {
  assertNewPairedLinkCoverage(inputSpec)
  const spec = settleBlockSpecPreview(inputSpec)
  admitBlockSpec(spec)
  assertBlockSpecHasValidDefaults(spec)
  assertBlockSpecPreview(spec)
  assertEditorialContent(spec, copy?.original)
  // Canonicalize BEFORE the safety assert and the gate: a bracket value with an
  // exact standard-utility equivalent is a legal intent in an illegal dialect,
  // and rejecting it would discard an otherwise-good generation over spelling.
  const canonical =
    options.rendererBody === undefined
      ? undefined
      : canonicalizeRendererBody(options.rendererBody, {
          spacingRemStep: await siteSpacingRemStep(root),
        })
  const rendererBody = canonical?.body
  if (options.bodyRules) assertFromCodeRendererBody(rendererBody, spec)
  if (rendererBody !== undefined) {
    assertRendererBodyIsSafe(rendererBody, spec, true)
  }
  const scaffold = scaffoldBlock(spec, {
    customRendererBody: rendererBody,
    root,
  })
  if (copy) {
    scaffold.descriptorSource = copy.descriptorSource
    scaffold.rendererSource = copy.rendererSource
  }
  scaffold.rendererSource = assertGeneratedFieldCoverage(
    spec, scaffold.rendererSource, scaffold.rendererPath, copy?.original
  )
  // An AI answer was already tidied before it was shown: its body must be written as it came in.
  if (options.bodyRules) assertFromCodeBodyKept(scaffold.rendererSource, options.rendererBody!)
  // The renderer of a copy names its script already.
  if (options.script && !copy) {
    const { script, wiring } = blockScriptPaths(spec.type, root)
    scaffold.rendererSource = rendererWithScript(scaffold.rendererSource,
      { script: `./${posix.basename(script, ".js")}`, wiring: `./${posix.basename(wiring)}` })
  }
  const savedBody = rendererBody === undefined ? undefined : bodyInRenderer(scaffold.rendererSource)
  // Only the file has the parts of the site themselves. It goes through the same rules again, as in every later check of the block.
  const withParts = rendererWithParts(scaffold.rendererSource, root)
  if (withParts !== scaffold.rendererSource) scaffold.rendererSource = assertGeneratedFieldCoverage(spec, withParts, scaffold.rendererPath)
  return { spec, scaffold, savedBody, rendererBody, canonicalized: [...(canonical?.changes ?? [])] }
}

export async function previewBlockSpecPersistence(
  inputSpec: BlockSpec,
  options: { rendererBody?: string; root?: string; styleSource?: string } = {}
): Promise<BlockPersistencePreview> {
  const root = options.root ?? projectRoot()
  const { spec, scaffold, savedBody, rendererBody, canonicalized } =
    await checkNewBlock(inputSpec, root, { rendererBody: options.rendererBody })
  const descriptorExists = await fileExists(
    rootFile(root, scaffold.descriptorPath)
  )
  const rendererExists = await fileExists(rootFile(root, scaffold.rendererPath))
  const { style: stylePath } = blockPaths(spec.type, root)
  const styleExists = await fileExists(rootFile(root, stylePath))
  const entries = await readManifest(root)
  const manifestConflict = entries.some((entry) => entry.type === spec.type)
  const conflicts = [
    ...(descriptorExists
      ? [`Descriptor already exists: ${scaffold.descriptorPath}`]
      : []),
    ...(rendererExists
      ? [`Renderer already exists: ${scaffold.rendererPath}`]
      : []),
    ...(styleExists ? [`Style file already exists: ${stylePath}`] : []),
    ...(manifestConflict
      ? [`Block "${spec.type}" is already registered.`]
      : []),
  ]
  const next = manifestConflict
    ? entries
    : [...entries, specToManifestEntry(spec, await authoredBlockOrigin(root))]
  const synced = manifestConflict
    ? { files: [] }
    : await syncRegistration(manifestToRegistrations(next), {
        root,
        dryRun: true,
        assumeStyleFiles: [stylePath],
      })
  const cleanup = await cleanupRetiredBlockReferences(root, {
    dryRun: true,
    registeredTypes: new Set(next.map((entry) => entry.type)),
  })
  const unrenderedFields = unrenderedTopLevelFields(
    [...topLevelFields(spec).entries()].map(([name, scope]) => ({
      name,
      scope,
    })),
    scaffold.rendererSource
  )

  return {
    type: spec.type,
    label: spec.label,
    rendererBody: rendererBody ?? null,
    savedBody,
    files: [
      {
        path: scaffold.descriptorPath,
        action: descriptorExists ? "conflict" : "create",
      },
      {
        path: scaffold.rendererPath,
        action: rendererExists ? "conflict" : "create",
      },
      ...(stylePath
        ? [
            {
              path: stylePath,
              action: styleExists ? "conflict" : "create",
            } satisfies BlockPersistencePreviewFile,
          ]
        : []),
      {
        path: readListSource(root).blocks,
        action: manifestConflict ? "conflict" : "update",
      },
      ...synced.files.map((path): BlockPersistencePreviewFile => ({
        path,
        action: "update",
      })),
      ...cleanup.files.map((path): BlockPersistencePreviewFile => ({
        path,
        action: "update",
      })),
    ],
    conflicts,
    unrenderedFields,
    canonicalized,
  }
}

export async function persistBlockSpec(
  inputSpec: BlockSpec,
  rootOrOptions:
    | string
    | {
        assertNameUnused?: () => Promise<void>
        rendererBody?: string
        /** Already-built content of the block's own style file (default empty). */
        styleSource?: string
        root?: string
        bodyRules?: BodyRules
        /** The pasted script of the block. Only the server gives it: from the paste that it holds, or from the block that is copied. */
        script?: ScriptFiles
        /** The own CSS of the pasted section, given like `script`. */
        pastedCss?: string
        /** Only Duplicate gives them: the files that the CSS of the copied block loads. */
        cssFiles?: CssFile[]
        afterStage?: (stage: BlockPersistenceStage) => void | Promise<void>
      } = {}
): Promise<PersistedBlock> {
  return persistCreation(inputSpec, rootOrOptions)
}

/** Internal creation transaction. Duplicate supplies only server-read, rebound
 * sources. Both routes share admission, coverage, exclusive writes and rollback. */
export async function persistCreation(
  inputSpec: BlockSpec,
  rootOrOptions: NonNullable<Parameters<typeof persistBlockSpec>[1]>,
  copy?: CreationCopy
): Promise<PersistedBlock> {
  const options =
    typeof rootOrOptions === "string" ? { root: rootOrOptions } : rootOrOptions
  const root = options.root ?? projectRoot()
  assertSiteBlockWritable(inputSpec.type, root, true)
  return withBlockWrite(
    root,
    { block: inputSpec.type, source: "persistBlockSpec" },
    async () => {
      const { spec, scaffold, canonicalized } =
        await checkNewBlock(inputSpec, root, options, copy)
      const descriptorTarget = rootFile(root, scaffold.descriptorPath)
      const rendererTarget = rootFile(root, scaffold.rendererPath)
      const { style: stylePath } = blockPaths(spec.type, root)

      if (await fileExists(descriptorTarget)) {
        throw new Error(`Descriptor already exists: ${scaffold.descriptorPath}`)
      }
      if (await fileExists(rendererTarget)) {
        throw new Error(`Renderer already exists: ${scaffold.rendererPath}`)
      }
      if (await fileExists(rootFile(root, stylePath))) {
        throw new Error(`Style file already exists: ${stylePath}`)
      }
      const scriptPaths = blockScriptPaths(spec.type, root)
      for (const path of Object.values(scriptPaths)) {
        if (await fileExists(rootFile(root, path))) throw new Error(`Script file already exists: ${path}`)
      }
      const cssPath = pastedCssPath(spec.type, root)
      if (await fileExists(rootFile(root, cssPath))) throw new Error(`Style file already exists: ${cssPath}`)

      // Final source/ownership check outside rollback. A refusal must never
      // restore snapshots over a conflicting writer's files.
      if (copy) await copy.check()
      const entries = await readManifest(root)
      if (entries.some((entry) => entry.type === spec.type)) {
        throw new Error(`Block "${spec.type}" is already registered.`)
      }
      await options.assertNameUnused?.()
      const next = [
        ...entries,
        specToManifestEntry(spec, await authoredBlockOrigin(root)),
      ]

      const rollbackPaths = blockCreationPersistencePaths(spec, root, options)

      return withFileRollback(root, rollbackPaths, async () => {
        await writeNewSource(
          root,
          scaffold.descriptorPath,
          scaffold.descriptorSource
        )
        await options.afterStage?.("descriptor")
        await writeNewSource(
          root,
          scaffold.rendererPath,
          scaffold.rendererSource
        )
        await options.afterStage?.("renderer")
        // Before the CSS that names them: the dev server compiles in between.
        for (const file of options.cssFiles ?? []) await writeNewSource(root, file.path, file.contents)
        // Empty unless the caller passes built content (the design's values):
        // the owner writes the rules. It exists before the sync below so the
        // generated index lists it in the same write.
        await writeNewSource(root, stylePath, options.styleSource ?? "")
        if (options.script) {
          await writeNewSource(root, scriptPaths.script, options.script.source)
          await writeNewSource(root, scriptPaths.wiring, `${JSON.stringify(options.script.wiring, null, 2)}\n`)
        }
        if (options.pastedCss) await writeNewSource(root, cssPath, options.pastedCss)
        await options.afterStage?.("style")
        await writeManifest(root, next)
        await options.afterStage?.("manifest")
        const synced = await syncRegistration(manifestToRegistrations(next), {
          root,
          afterWrite: (file) =>
            options.afterStage?.(
              file === "blockRegistry"
                ? "registration:block-list"
                : file === "blockSim"
                  ? "registration:block-sim"
                  : file === "tweakLocTypes"
                    ? "registration:tweak-loc-types"
                    : file === "blockStyles"
                      ? "registration:block-styles"
                      : `registration:${file}`
            ),
        })
        const cleanup = await cleanupRetiredBlockReferences(root, {
          registeredTypes: new Set(next.map((entry) => entry.type)),
        })
        await options.assertNameUnused?.()
        await options.afterStage?.("cleanup")
        const rendererSource = await readSource(root, scaffold.rendererPath)
        const unrenderedFields = unrenderedTopLevelFields(
          [...topLevelFields(spec).entries()].map(([name, scope]) => ({
            name,
            scope,
          })),
          rendererSource
        )

        return {
          type: spec.type,
          label: spec.label,
          files: [
            scaffold.descriptorPath,
            scaffold.rendererPath,
            stylePath,
            ...(options.script ? Object.values(scriptPaths) : []),
            ...(options.pastedCss ? [cssPath] : []),
            ...(options.cssFiles ?? []).map(({ path }) => path),
            readListSource(root).blocks,
            ...synced.files,
            ...cleanup.files,
          ],
          unrenderedFields,
          canonicalized,
        }
      })
    }
  )
}

export async function renameBlockMetadata(
  type: string,
  label: string,
  root = projectRoot()
): Promise<RenamedBlock> {
  assertSiteBlockWritable(type, root)
  return withBlockWrite(
    root,
    { block: type, source: "renameBlockMetadata" },
    async () => {
      assertBlockNotArchived(type, root)
      const blockType = validateBlockType(type)
      const nextLabel = validateBlockLabel(label)
      const entries = await readManifest(root)
      if (!entries.some((entry) => entry.type === blockType)) {
        failBlock(`block "${blockType}" does not have registration metadata.`)
      }
      const entry = entries.find((item) => item.type === blockType)!
      const admissionSpec = await blockTypeToCurrentAdmissionSpec(root, entry)
      admitBlockSpec(admissionSpec, entry.admission.exempt)
      const next = entries.map((entry) =>
        entry.type === blockType ? { ...entry, label: nextLabel } : entry
      )
      const descriptorPath = blockPaths(blockType, root).descriptor
      const descriptor = await readSource(root, descriptorPath)
      const renamed = admissionSpec.labels
        ? withOneBlockName(descriptor, blockType, nextLabel)
        : descriptor
      if (renamed !== descriptor) await writeExistingSource(root, descriptorPath, renamed)
      const manifestChanged = await writeManifest(root, next)
      const synced = await syncRegistration(manifestToRegistrations(next), {
        root,
        only: ["builder"],
      })
      const cleanup = await cleanupRetiredBlockReferences(root, {
        registeredTypes: new Set(next.map((entry) => entry.type)),
      })

      return {
        type: blockType,
        label: nextLabel,
        files: [
          ...(renamed !== descriptor ? [descriptorPath] : []),
          ...(manifestChanged ? [readListSource(root).blocks] : []),
          ...synced.files,
          ...cleanup.files,
        ],
      }
    }
  )
}

/** Refuses a block that a page uses, or a check of the pages that is not complete. */
export function assertBlockUnused({ complete, used }: { complete: boolean; used: boolean }): void {
  if (!complete) throw new ConvexError("BLOCK_USAGE_CHECK_INCOMPLETE")
  if (used) throw new ConvexError("BLOCK_TYPE_REFERENCED_BY_PUBLICATION")
}

/** Archive or restore: the mark, the generated list, then the backend's own list.
 * An archive asks for the use before the first write and again when the backend has
 * the mark: from then on no page can add the block. */
export async function setBlockArchived(
  type: string,
  archived: boolean,
  backend: {
    address: string | undefined
    read: () => Promise<unknown>
    readUsage: () => Promise<{ complete: boolean; usageCount: number }>
  },
  root = projectRoot(),
  expectedRevision?: string
): Promise<string[]> {
  assertSiteBlockWritable(type, root)
  let earlier: string[] = []
  const same = (answer: unknown, types: string[]) =>
    JSON.stringify(answer) === JSON.stringify(types)
  const checkUse = async () => {
    if (!archived) return
    const { complete, usageCount } = await backend.readUsage()
    assertBlockUnused({ complete, used: usageCount !== 0 })
  }
  return withConfirmedBlockWrite(
    root,
    { block: type, source: "setBlockArchived" },
    backend,
    async (confirm) => {
      const entries = await readManifest(root)
      if (!entries.some((entry) => entry.type === type))
        throw new Error(`Unknown Block Type "${type}".`)
      if (
        expectedRevision !== undefined &&
        (await readBlockModelSourceRevision(type, root)) !== expectedRevision
      )
        throw new BlockArchiveNotTakenError("stale")
      await checkUse()
      const next = entries.map((entry) =>
        entry.type === type ? { ...entry, archived } : entry
      )
      const types = archivedBlockTypes(next)
      earlier = archivedBlockTypes(entries)
      await writeManifest(root, next)
      await syncRegistration(manifestToRegistrations(next), {
        root,
        only: ["index"],
      })
      await confirm(
        (answer) => same(answer, types),
        async () => same(archivedBlockTypes(await readManifest(root)), types)
      )
      await checkUse()
      return types
    },
    (answer) => same(answer, earlier)
  )
}

const definitionOf = ({ primary, items }: BlockSpec) =>
  ({ primary: specToPrimitive(primary), items: items && specToPrimitive({ kind: "list", item: items.item }) })
const removedFields = (before: BlockSpec, after: BlockSpec) =>
  removedPaths(after.type, definitionOf(before), definitionOf(after), { ...after.fieldLabels, ...before.fieldLabels })

export async function updateBlockType(
  inputSpec: BlockSpec,
  root = projectRoot()
): Promise<UpdatedBlock> {
  assertSiteBlockWritable(inputSpec.type, root)
  return withBlockWrite(
    root,
    { block: inputSpec.type, source: "updateBlockType" },
    async () => {
      assertBlockNotArchived(inputSpec.type, root)
      const blockType = validateBlockType(inputSpec.type)
      const entries = await readManifest(root)
      const entry = entries.find((item) => item.type === blockType)
      if (!entry) failBlock(`block "${blockType}" is not registered`)
      const { spec: previousSpec, admissionSpec: previousAdmissionSpec, preview } =
        await blockTypeToCurrentSpecs(root, entry)
      const spec = withStoredTitleLevels(
        withStoredUnnamedLinks(withStoredSample(withBlockIconOptIns(inputSpec, previousSpec), previousSpec, preview), previousSpec),
        { preview, localizedSample: previousSpec.localizedSample })
      const removed = removedFields(previousSpec, spec)
      const writesRemovals = removed.length > 0 && readListSource(root).blocks === SITE_BLOCK_MANIFEST
      admitBlockSpec(spec, existingAdmissionExemptions(previousAdmissionSpec, entry.admission.exempt))
      assertBlockSpecHasValidDefaults(spec)
      assertBlockSpecPreview(spec)
      assertEditorialContent(spec, previousSpec)
      // A stored sample is not judged again: only what this update gives.
      assertCompleteSample(inputSpec)
      const scaffold = scaffoldBlock(spec, { root, stored: previousSpec })
      const descriptorPath = scaffold.descriptorPath
      const rendererPath = scaffold.rendererPath

      if (!(await fileExists(rootFile(root, descriptorPath)))) {
        failBlock(`descriptor does not exist: ${descriptorPath}`)
      }

      // Only the descriptor (fields) and the block's picker metadata can change on
      // an update; the slug — and therefore index.ts/block-list registration — is
      // fixed, so we regenerate builder.ts alone.
      // An update keeps the entry's installed selection and provenance. Re-deriving
      // it here would relabel a system block as the owner's the first time it is
      // edited inside a starter.
      const next = entries.map((entry) =>
        entry.type === blockType
          ? { ...entry, ...specToManifestEntry(spec, entry.origin), admission: entry.admission }
          : entry
      )
      await writeExistingSource(root, descriptorPath, scaffold.descriptorSource)
      const manifestChanged = await writeManifest(root, next)
      const synced = await syncRegistration(manifestToRegistrations(next), {
        root,
        only: ["builder"],
      })

      if (writesRemovals) await writeExistingSource(root, REMOVED_FIELDS_PATH, withRemovals(root, blockType, removed))

      const drawnSource = await readSource(root, rendererPath)
      // FormulaCMS drew this picture itself, so it goes with its field.
      const rendererSource = previousSpec.primary.fields[BACKGROUND_FIELD] && !spec.primary.fields[BACKGROUND_FIELD]
        ? eraseBackground(drawnSource, rendererPath) : drawnSource
      const isErased = rendererSource !== drawnSource
      if (isErased) await writeExistingSource(root, rendererPath, rendererSource)
      const topLevelAdded = addedTopLevelFields(previousSpec, spec)
      const unrenderedFields = unrenderedTopLevelFields(
        topLevelAdded,
        rendererSource
      )

      return {
        type: blockType,
        label: spec.label,
        files: [
          descriptorPath,
          ...(isErased ? [rendererPath] : []),
          ...(manifestChanged ? [readListSource(root).blocks] : []),
          ...synced.files,
          ...(writesRemovals ? [REMOVED_FIELDS_PATH] : []),
        ],
        unrenderedFields,
        ...(writesRemovals ? { removed: removedNotice(blockType, removed) } : {}),
      }
    }
  )
}

export async function updateBlockRendererBody(
  type: string,
  rendererBody: string,
  root = projectRoot()
): Promise<UpdatedBlockRenderer> {
  assertSiteBlockWritable(type, root)
  return withBlockWrite(
    root,
    { block: type, source: "updateBlockRendererBody" },
    async () => {
      assertBlockNotArchived(type, root)
      const blockType = validateBlockType(type)
      const canonical = canonicalizeRendererBody(rendererBody, {
        spacingRemStep: await siteSpacingRemStep(root),
      }).body

      const entries = await readManifest(root)
      if (!entries.some((entry) => entry.type === blockType)) {
        failBlock(`block "${blockType}" is not registered`)
      }

      const entry = entries.find((item) => item.type === blockType)!
      const { spec, admissionSpec } = await blockTypeToCurrentSpecs(root, entry)
      admitBlockSpec(admissionSpec, entry.admission.exempt)
      assertRendererBodyIsSafe(canonical, spec)
      const scaffold = scaffoldBlock(spec, {
        customRendererBody: canonical,
        root,
      })
      const rendererPath = scaffold.rendererPath
      if (!(await fileExists(rootFile(root, rendererPath)))) {
        failBlock(`renderer does not exist: ${rendererPath}`)
      }

      await writeExistingSource(root, rendererPath, scaffold.rendererSource)

      return {
        type: blockType,
        label: spec.label,
        files: [rendererPath],
      }
    }
  )
}

/**
 * Every root-relative path `deleteBlockType` may rewrite or delete, so a caller
 * can snapshot the full set before deleting and restore it atomically when the
 * post-delete gate fails (F-rollback). This is the single source of truth the
 * server action snapshots against - its old fixed 6-path set omitted the deleted
 * thumbnail/reference assets and the files `cleanupRetiredBlockReferences` edits,
 * so a gate-failed deletion could leave those deleted-and-unrestored.
 */
export function blockDeletionSnapshotPaths(type: string, root = projectRoot()): string[] {
  const paths = blockPaths(type, root)
  return [
    readListSource(root).blocks,
    isSiteBlockSource(root) ? RECORD_PATH : STARTER_SHIP_LIST_PATH,
    INDEX_PATH,
    BLOCK_STYLES_PATH,
    "lib/blocks/builder.ts",
    "components/blocks/block-registry.tsx",
    "components/blocks/block-sim-registry.tsx",
    "components/blocks/tweak-loc-modules.d.ts",
    paths.descriptor,
    paths.renderer,
    paths.style,
    pastedCssPath(type, root),
    ...Object.values(blockScriptPaths(type, root)),
    ...blockOwnedTestPaths(type, root),
    ...thumbnailPaths(type),
    ...comparisonSnapshotPaths(type),
    ...blockReferencePaths(type),
    ...(isSiteBlockSource(root) ? [...blockOriginalReferencePaths(type, root), referenceContractPath(root)] : []),
    ...(isSiteBlockSource(root) ? [] : BLOCK_REFERENCE_CLEANUP_FILES),
  ]
}

/** The tests a block type owns by exact name. They import its descriptor or
 *  renderer, so they go with them; another block's tests (`hero-copy`) and
 *  shared tests stay. */
function blockOwnedTestPaths(type: string, root: string): string[] {
  if (isSiteBlockSource(root)) {
    const paths = blockPaths(type, root)
    return [paths.descriptorTest, paths.rendererTest]
  }
  return blockReleaseFilePaths(type).filter((path) =>
    /\.test\.tsx?$/.test(path)
  )
}

/** The four catalog-thumbnail variants as repo-relative paths. Spelled by
 *  `thumbnails.ts` (the owner of the filename template) so a new slot is added
 *  in one place. */
function thumbnailPaths(type: string): string[] {
  return [
    thumbnailFilename(type),
    thumbnailFilename(type, "mobile"),
    thumbnailFilename(type, "desktop", "before"),
    thumbnailFilename(type, "mobile", "before"),
  ].map((filename) => `public/block-sim/${filename}`)
}

function comparisonSnapshotPaths(type: string): string[] {
  return [
    comparisonSnapshotFilename(type),
    comparisonSnapshotFilename(type, "mobile"),
    comparisonSnapshotFilename(type, "desktop", "before"),
    comparisonSnapshotFilename(type, "mobile", "before"),
  ].map((filename) => `public/block-sim/${filename}`)
}

export async function deleteBlockType(
  type: string,
  root = projectRoot()
): Promise<DeletedBlock> {
  assertSiteBlockWritable(type, root)
  return withBlockWrite(
    root,
    { block: type, source: "deleteBlockType" },
    async () => {
      const blockType = validateBlockType(type)
      assertAuthoringPaths(
        root,
        blockDeletionSnapshotPaths(blockType, root).map((path) =>
          rootFile(root, path)
        )
      )
      const {
        descriptor: descriptorPath,
        renderer: rendererPath,
        style: stylePath,
      } = blockPaths(blockType, root)

      const entries = await readManifest(root)
      const next = entries.filter((entry) => entry.type !== blockType)

      // Independent local callers share the seed-free refusal. The action also
      // runs this before its final backend read; this last local read catches a
      // supported seed source introduced while that read was in flight.
      await assertSeedFreeRetirement(root)
      // Only a first copy is in the record. A record that cannot be read stops the delete here, before the first write.
      const record = isSiteBlockSource(root) ? readRecord(root) : null
      const firstCopy = record?.items.find((item) => item.kind === "block" && item.name === blockType)

      // Keep rollback-covered writes sequential: Promise.all rejects before other
      // writes necessarily settle, which could race the caller's file restore.
      const removedReferenceContracts: string[] = []
      if (isSiteBlockSource(root)) {
        for (const variant of ["desktop", "mobile"] as const) {
          if (await removeReferenceContractEntry({ type: blockType, variant, root }))
            removedReferenceContracts.push(`${referenceContractPath(root)} (${variant})`)
        }
      }
      await writeManifest(root, next)
      if (record && firstCopy) writeBlockFileAtomically(root, RECORD_PATH, serializeRecord(withDeletedItem(record, firstCopy)))
      const shipList = isSiteBlockSource(root) ? undefined : await removeStarterShippedIfPresent(blockType, root)
      // Remove the style files before the sync: the generated index lists only
      // files that exist, so the sync then drops its import. Older blocks have none.
      const removedStyle: string[] = []
      for (const path of [stylePath, pastedCssPath(blockType, root)]) {
        if (await removeSourceIfExists(root, path)) removedStyle.push(path)
      }
      const synced = await syncRegistration(manifestToRegistrations(next), {
        root,
      })
      await removeSourceIfExists(root, descriptorPath)
      await removeSourceIfExists(root, rendererPath)
      const removedScript: string[] = []
      for (const path of Object.values(blockScriptPaths(blockType, root))) {
        if (await removeSourceIfExists(root, path)) removedScript.push(path)
      }
      const removedTests: string[] = []
      for (const testPath of blockOwnedTestPaths(blockType, root)) {
        if (await removeSourceIfExists(root, testPath))
          removedTests.push(testPath)
      }

      if (isSiteBlockSource(root)) removeEmptySiteBlockDirectory(root, `site/blocks/${blockType}`)

      // Remove the block's on-disk artifacts too (F9) so a deleted block leaves
      // nothing behind to resurrect: the four block-sim thumbnail variants and the
      // design reference images. Root-relative (never cwd-based) so a delete run
      // against a test root can't touch the real repo's public assets.
      const assetPaths = [
        ...thumbnailPaths(blockType),
        ...comparisonSnapshotPaths(blockType),
        ...blockReferencePaths(blockType),
        ...(isSiteBlockSource(root) ? blockOriginalReferencePaths(blockType, root) : []),
      ]
      // A failed removal must settle before the caller restores snapshots. An
      // earlier Promise.all rejection could leave a late unlink racing rollback.
      for (const assetPath of assetPaths) {
        await removeSourceIfExists(root, assetPath)
      }

      const cleanup = await cleanupRetiredBlockReferences(root, {
        registeredTypes: new Set(next.map((entry) => entry.type)),
      })

      return {
        type: blockType,
        files: [
          descriptorPath,
          rendererPath,
          ...removedStyle,
          ...removedScript,
          ...removedTests,
          readListSource(root).blocks,
          ...(firstCopy ? [RECORD_PATH] : []),
          ...(shipList?.changed ? [STARTER_SHIP_LIST_PATH] : []),
          ...assetPaths,
          ...removedReferenceContracts,
          ...synced.files,
          ...cleanup.files,
        ],
      }
    }
  )
}
