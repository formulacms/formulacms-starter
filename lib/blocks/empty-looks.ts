import { readBlockDefinition, type Block, type Primitive } from "@/convex/lib/blocks"
import {
  blockOutputShape,
  isOptionalField,
  isRequiredField,
} from "@/convex/lib/blocks/requiredFields"
import { createSampleBlock } from "@/convex/lib/blocks/sample"

/**
 * The two empty looks a designer approves on the block preview page, and that
 * verify-block renders for every block:
 * - `sparse` ("Optional parts empty"): every optional part empty, lists at
 *   their `min`, titles empty, required images as the grey box, required text
 *   kept from the sample;
 * - `assistant` ("As the assistant writes it"): only the fields
 *   `blockOutputShape` marks writable keep the sample; everything else is at
 *   its definition default.
 */
export const EMPTY_LOOKS = ["sparse", "assistant"] as const
export type EmptyLook = (typeof EMPTY_LOOKS)[number]

export function isEmptyLook(value: unknown): value is EmptyLook {
  return (EMPTY_LOOKS as readonly unknown[]).includes(value)
}

type Definition = Parameters<typeof blockOutputShape>[0]
const OMIT = Symbol("omit")

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function sparse(
  block: Definition,
  def: Primitive,
  value: unknown,
  path: string
): unknown {
  if (isOptionalField(def)) return OMIT
  if (def.kind === "group") {
    const result = { ...record(value) }
    for (const [key, child] of Object.entries(
      def.config.fields as Record<string, Primitive>
    )) {
      const next = sparse(block, child, result[key], `${path}.${key}`)
      if (next === OMIT) delete result[key]
      else result[key] = next
    }
    return result
  }
  if (def.kind === "list") {
    const min = typeof def.config.min === "number" ? def.config.min : 0
    const item = def.config.item as Primitive
    return (Array.isArray(value) ? value : [])
      .slice(0, min)
      .map((row) => sparse(block, item, row, `${path}[]`))
  }
  if (isRequiredField(block, path))
    return def.kind === "image" ? structuredClone(def.default) : value
  // Not optional, yet not required on its own (a title, a setting).
  return structuredClone(def.default)
}

function assistant(
  writable: ReadonlySet<string>,
  def: Primitive,
  value: unknown,
  path: string
): unknown {
  if (def.kind === "group") {
    const sample = record(value)
    const result: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(
      def.config.fields as Record<string, Primitive>
    )) {
      const next = assistant(writable, child, sample[key], `${path}.${key}`)
      if (next !== undefined) result[key] = next
    }
    return result
  }
  if (def.kind === "list") {
    const rows = `${path}[]`
    if (![...writable].some((field) => field.startsWith(rows)))
      return structuredClone(def.default)
    const item = def.config.item as Primitive
    return (Array.isArray(value) ? value : []).map((row) =>
      assistant(writable, item, row, rows)
    )
  }
  return writable.has(path) ? value : structuredClone(def.default)
}

/** One block in an empty look, built from its sample. */
export function emptyLookBlock(type: string, look: EmptyLook): Block {
  const def = readBlockDefinition(type)
  if (!def) throw new Error(`Block type is not registered: ${type}`)
  const sample = createSampleBlock(type as Block["type"]) as unknown as Record<
    string,
    unknown
  >
  const writable = new Set(
    blockOutputShape(def)
      .filter((field) => field.writable)
      .map((field) => field.path)
  )
  const build = (root: Primitive, value: unknown, path: string) =>
    look === "sparse"
      ? sparse(def, root, value, path)
      : assistant(writable, root, value, path)
  const block: Record<string, unknown> = {
    ...sample,
    primary: build(def.primary, sample.primary, "primary"),
  }
  if (def.items !== undefined) {
    const items = build(def.items, sample.items, "items")
    block.items = items === OMIT ? [] : items
  }
  return block as unknown as Block
}
