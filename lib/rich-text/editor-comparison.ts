import { getSchema } from "@tiptap/core"
import type { Schema } from "@tiptap/pm/model"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { resolveFieldContract, type FieldAddress, type FieldContract } from "@/convex/lib/richtext/contracts"
import { toDescriptorComparisonForm } from "@/convex/lib/richtext/comparison"
import { extensionsForContract } from "./extensions"

const schemas = new Map<FieldContract, Schema>()

/** Compare the document the editor mounts, including its schema defaults.
 * This is a comparison projection only: stored values and editor emissions
 * keep their original encoding. No Editor or DOM is needed.
 */
export function editorDescriptorComparisonForm(
  def: Primitive,
  value: unknown,
  address: FieldAddress
): unknown {
  if (def.kind === "group" && isRecord(value)) {
    const fields = (def.config as { fields?: Record<string, Primitive> }).fields ?? {}
    const next = { ...value }
    for (const [key, child] of Object.entries(fields))
      if (key in value)
        next[key] = editorDescriptorComparisonForm(child, value[key], {
          ...address, fieldPath: address.fieldPath ? `${address.fieldPath}.${key}` : key,
        })
    return next
  }
  if (def.kind === "list" && Array.isArray(value)) {
    const item = (def.config as { item: Primitive }).item
    return value.map((row, index) => editorDescriptorComparisonForm(item, row, {
      ...address, fieldPath: `${address.fieldPath}[${index}]`,
    }))
  }
  if (def.kind === "richText" && typeof value === "string") {
    const { contract } = resolveFieldContract(def.config)
    const profile = contract === "title" ? "inline" : contract
    let schema = schemas.get(profile)
    if (!schema) {
      schema = getSchema(extensionsForContract(profile))
      schemas.set(profile, schema)
    }
    const content = toDescriptorComparisonForm(def, value, address)
    // Enrich the comparison form, not the editor's shaped write content:
    // schema defaults must not erase text, marks or empty edge paragraphs.
    if (typeof content === "string") {
      try {
        value = JSON.stringify(schema.nodeFromJSON(JSON.parse(content)).toJSON())
      } catch {
        // A comparison must never turn an unreadable draft into valid content.
      }
    }
  }
  return toDescriptorComparisonForm(def, value, address)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
