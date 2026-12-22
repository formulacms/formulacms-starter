import { getSchema, type JSONContent } from "@tiptap/core"
import { Node as PMNode } from "@tiptap/pm/model"
import {
  INSTALLED_BLOCK_TYPES,
  readBlockDefinition,
  type Block,
  type Primitive,
} from "@/convex/lib/blocks"
import { walkValue } from "@/convex/lib/blocks/walk"
import { isEditorialTextPrimitive } from "@/convex/lib/blocks/primitives"
import {
  resolveFieldContract,
  type FieldContract,
  type RichTextContractConfig,
} from "@/convex/lib/richtext/contracts"
import { validateDoc } from "@/convex/lib/richtext/profiles"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { richTextToDocument } from "@/lib/rich-text/render"
import { normalizePreviewInlineDocument } from "@/components/admin/preview-inline-document"

export type SampleField = {
  path: string
  contract: FieldContract | "plain"
  value: string
}
export type SampleValues = Record<string, string>
/** Restoring the session value also protects repairs to a legacy blank sample. */
export function retainSampleText(
  field: SampleField,
  value: string,
  before = field.value
): string {
  const empty =
    field.contract === "plain"
      ? (text: string) => !text.trim()
      : isRichTextEmpty
  return empty(value) && !empty(before) ? before : value
}
export type SampleSelection = { path: string; from: number; to: number } | null
export const canonicalSamplePath = (path: string) =>
  path.replace(/\[(\d+)\]/g, ".$1")
// Every installed block, the owner's own included, not a fixed list of the
// shipped examples: the simulator's click editing is part of the block factory.
const INSTALLED: ReadonlySet<string> = new Set(INSTALLED_BLOCK_TYPES)

/** The block editor only passes the block. Descriptor tooling can also check its heading sample. */
export function sampleFields(block: Block, pageHeading?: string): SampleField[] {
  if (!INSTALLED.has(block.type)) return []
  const def = readBlockDefinition(block.type) as {
    primary: Primitive
    items?: Primitive
  }
  const result: SampleField[] = []
  const visit = ({
    def,
    value,
    path,
    key,
  }: Parameters<typeof walkValue>[2] extends (arg: infer A) => void
    ? A
    : never) => {
    if (
      typeof value !== "string" ||
      key === "icon" ||
      !isEditorialTextPrimitive(def)
    )
      return
    if (def.kind === "text")
      result.push({ path: canonicalSamplePath(path), contract: "plain", value })
    if (def.kind === "richText")
      result.push({
        path: canonicalSamplePath(path),
        contract: resolveFieldContract(def.config as RichTextContractConfig)
          .contract,
        value,
      })
  }
  walkValue(def.primary, block.primary, visit, "primary")
  if (def.items)
    walkValue(def.items, (block as { items?: unknown }).items, visit, "items")
  if (pageHeading !== undefined)
    result.push({ path: "page.heading", contract: "title", value: pageHeading })
  return result
}

const NODE_TYPES = new Set([
  "doc",
  "paragraph",
  "heading",
  "text",
  "hardBreak",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "codeBlock",
  "horizontalRule",
])
function canonicalNode(node: JSONContent): boolean {
  if (!node || typeof node !== "object" || !NODE_TYPES.has(node.type ?? ""))
    return false
  if (
    Object.keys(node).some(
      (key) => !["type", "content", "text", "attrs", "marks"].includes(key)
    )
  )
    return false
  if (
    node.attrs &&
    Object.keys(node.attrs).some(
      (key) =>
        !(node.type === "heading" && key === "level") &&
        !(node.type === "orderedList" && ["start", "type"].includes(key)) &&
        !(node.type === "codeBlock" && key === "language")
    )
  )
    return false
  if (
    node.marks?.some((mark) =>
      Object.keys(mark).some((key) => !["type", "attrs"].includes(key))
    )
  )
    return false
  if (
    node.marks?.some(
      (mark) =>
        mark.attrs &&
        Object.keys(mark.attrs).some(
          (key) =>
            ![
              "href",
              "target",
              "rel",
              "class",
              "pageId",
              "noFollow",
              "sponsored",
              "ugc",
              "color",
            ].includes(key) ||
            (key === "class" && mark.attrs?.[key] !== null)
        )
    )
  )
    return false
  return (
    (!node.content ||
      (Array.isArray(node.content) && node.content.every(canonicalNode))) &&
    (!node.marks || Array.isArray(node.marks))
  )
}
export function validSampleValue(
  field: SampleField,
  value: unknown
): value is string {
  if (typeof value !== "string") return false
  if (field.contract === "plain") return true
  try {
    const doc = JSON.parse(value) as JSONContent
    if (
      doc?.type !== "doc" ||
      !Array.isArray(doc.content) ||
      !canonicalNode(doc)
    )
      return false
    if (field.contract !== "title" && !validateDoc(value, field.contract).ok)
      return false
    PMNode.fromJSON(
      getSchema(extensionsForContract(field.contract)),
      doc
    ).check()
    return true
  } catch {
    return false
  }
}

/** Compare what the native editor displays, including schema attribute defaults. */
export function canonicalSampleValue(
  field: SampleField,
  value: string
): string | null {
  if (field.contract === "plain") return value
  try {
    const parsed = richTextToDocument(
      value,
      field.contract === "title" ? "inline" : field.contract
    )
    const document =
      field.contract === "inline" || field.contract === "title"
        ? normalizePreviewInlineDocument(parsed, field.contract)
        : parsed
    const schema = getSchema(extensionsForContract(field.contract))
    const node = PMNode.fromJSON(schema, document)
    const filled = schema.topNodeType.createAndFill(undefined, node.content)
    if (!filled) return null
    filled.check()
    return JSON.stringify(filled.toJSON())
  } catch {
    return null
  }
}

/** Stamp stable real item IDs before editing value-derived renderer keys. */
export function projectSamples<T extends Block>(
  seed: T,
  values: SampleValues
): T {
  const next = structuredClone(seed)
  const rows = (next as { items?: Array<Record<string, unknown>> }).items
  rows?.forEach((row, index) => {
    row.itemId ??= `sim:${seed.id}:${index}`
  })
  for (const field of sampleFields(seed)) {
    const value = values[field.path]
    if (value === undefined || !validSampleValue(field, value)) continue
    const parts = field.path.split(".")
    let bag: Record<string, unknown> = next as unknown as Record<
      string,
      unknown
    >
    for (const part of parts.slice(0, -1))
      bag = bag[part] as Record<string, unknown>
    bag[parts.at(-1)!] = value
  }
  return next
}
const sampleStoragePrefix = (type: string) =>
  `formulacms:sim-samples:v1:${encodeURIComponent(type)}:`
export const sampleStorageKey = (
  type: string,
  presentation: string,
  locale: string,
  preset: string
) =>
  `${sampleStoragePrefix(type)}${[presentation, locale, preset].map(encodeURIComponent).join(":")}`
/** Snapshot keys before removal; include every stored language/presentation. */
export function sampleStorageKeys(storage: Pick<Storage, "length" | "key">, type: string): string[] {
  const prefix = sampleStoragePrefix(type)
  const keys: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key?.startsWith(prefix)) keys.push(key)
  }
  return keys
}
export function readSampleStorage(
  storage: Pick<Storage, "getItem">,
  key: string,
  fields: SampleField[]
): SampleValues {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "{}")
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {}
    // Refused empties are omitted, not treated as corruption of the whole
    // draft. This includes pre-existing raw blank rich-text strings.
    // Reserved metadata from older drafts is readable but has no authority.
    const entries = Object.entries(parsed).filter(([path]) => !path.startsWith("__")).filter(([path, value]) => {
      const field = fields.find((field) => field.path === path)
      return (
        !field ||
        typeof value !== "string" ||
        retainSampleText(field, value) === value
      )
    })
    if (
      entries.length > fields.length ||
      entries.some(
        ([path, value]) =>
          !fields.some(
            (field) => field.path === path && validSampleValue(field, value)
          )
      )
    )
      return {}
    return Object.fromEntries(entries) as SampleValues
  } catch {
    return {}
  }
}
/** Missing metadata stays missing: legacy recovery must use Discard, never a new baseline. */
export function readSampleStorageExpected(storage: Pick<Storage, "getItem">, key: string): SampleValues {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null")
    const expected = value && typeof value === "object" ? (value as Record<string, unknown>).__expected : null
    return expected && typeof expected === "object" && !Array.isArray(expected)
      ? Object.fromEntries(Object.entries(expected).filter(([, value]) => typeof value === "string")) as SampleValues : {}
  } catch { return {} }
}
export function writeSampleStorage(
  storage: Pick<Storage, "setItem">,
  key: string,
  values: SampleValues,
  fields: SampleField[],
  // Retain the old argument slot for callers; revisions are no longer stored.
  _legacyRevision?: string | null,
  expected?: SampleValues
): boolean {
  if (
    Object.keys(values).length > fields.length ||
    Object.entries(values).some(
      ([path, value]) =>
        !fields.some(
          (field) => field.path === path && validSampleValue(field, value)
        )
    )
  )
    return false
  try {
    storage.setItem(key, JSON.stringify({ ...values, ...(expected === undefined ? {} : { __expected: expected }) }))
    return true
  } catch {
    return false
  }
}
