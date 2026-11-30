import type { BlockDescriptorStructure, BlockStructure } from "./identity"
import {
  isEditorialTextPrimitive,
  isPrimitiveValueEmpty,
  PLACEHOLDER_IMAGE_URL,
  type Primitive,
} from "./primitives"
import { walkDef, walkFieldMap } from "./walk"

type Definition = Pick<BlockDescriptorStructure, "primary" | "items">

export interface BlockFieldGap {
  code: "required_empty" | "placeholder_image" | "link_pair"
  blockId: string
  blockType: string
  path: string
  kind: string
}

export interface BlockOutputField {
  /** Definition paths use [] for list rows, e.g. items[].label. */
  path: string
  kind: string
  required: boolean
  writable: boolean
}

export function isOptionalField(def: Primitive): boolean {
  return def.validator.isOptional === "optional"
}

export function fieldPath(
  locale: string,
  block: Pick<BlockStructure, "type">,
  path: string
): string {
  // Only emitted addresses are canonicalized; gap/repair/schema paths stay dotted.
  const address = path.replace(/\.(\d+)(?=\.|\[|$)/g, "[$1]").replace(/\.\[/g, "[")
  return `content.${locale}.blocks.${block.type}.${address}`
}

function roots(def: Definition): Record<string, Primitive> {
  return { primary: def.primary, ...(def.items ? { items: def.items } : {}) }
}

function definitionNodes(def: Definition): Map<string, Primitive> {
  const nodes = new Map<string, Primitive>()
  for (const [path, root] of Object.entries(roots(def))) {
    walkDef(
      root,
      (node) => {
        nodes.set(node.path, node.def)
      },
      { path }
    )
  }
  return nodes
}

function pairLabel(path: string, def: Primitive): string | undefined {
  const key = def.config.pairsWith
  if (def.kind !== "link" || typeof key !== "string") return
  return `${path.slice(0, path.lastIndexOf(".") + 1)}${key}`
}

function pairLabels(nodes: Map<string, Primitive>): Set<string> {
  const labels = new Set<string>()
  for (const [path, def] of nodes) {
    const label = pairLabel(path, def)
    if (label && nodes.has(label)) labels.add(label)
  }
  return labels
}

const dotted = (path: string) => path.replace(/\[(\d+)\]/g, ".$1")
const schemaPath = (path: string) => path.replace(/\.\d+(?=\.|$)/g, "[]")

function readAt(value: unknown, path: string): unknown {
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object") return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

/** Resolve a schema position to real rows; descriptor descent stays in walk.ts. */
function positions(path: string, values: unknown): string[] {
  let paths = [""]
  for (const part of path.replace(/\[\]/g, ".*").split(".")) {
    paths = paths.flatMap((parent) => {
      if (part !== "*") return [parent ? `${parent}.${part}` : part]
      const rows = readAt(values, parent)
      return Array.isArray(rows) ? rows.map((_, i) => `${parent}.${i}`) : []
    })
  }
  return paths
}

function isInactive(
  path: string,
  values: unknown,
  nodes: Map<string, Primitive>
): boolean {
  const parts = path.split(".")
  for (let i = 0; i < parts.length; i++) {
    const prefix = parts.slice(0, i + 1).join(".")
    const value = readAt(values, prefix)
    if (
      /^\d+$/.test(parts[i]) &&
      value &&
      typeof value === "object" &&
      "enabled" in value &&
      value.enabled === false
    )
      return true
    const def = nodes.get(schemaPath(prefix))
    if (
      i < parts.length - 1 &&
      def &&
      isOptionalField(def) &&
      isPrimitiveValueEmpty(def, value)
    )
      return true
  }
  return false
}

/** Pure, client-safe gaps. Callers decide whether a placeholder blocks Accept. */
export function blockFieldGaps(
  def: Definition,
  block: BlockStructure
): BlockFieldGap[] {
  const nodes = definitionNodes(def)
  const labels = pairLabels(nodes)
  const gaps: BlockFieldGap[] = []
  const add = (code: BlockFieldGap["code"], path: string, kind: string) => {
    gaps.push({ code, blockId: block.id, blockType: block.type, path, kind })
  }
  // Leaves cannot enforce container minima. Count only active rows, including
  // populated optional lists; optional absent/empty containers stay inactive.
  for (const [schema, field] of nodes) {
    if (
      field.kind !== "list" ||
      typeof field.config.min !== "number" ||
      field.config.min <= 0
    )
      continue
    for (const path of positions(schema, block)) {
      const rows = readAt(block, path)
      if (isOptionalField(field) && (!Array.isArray(rows) || rows.length === 0)) continue
      const activeRows = Array.isArray(rows)
        ? rows.filter((row) => !row || typeof row !== "object" || !("enabled" in row) || row.enabled !== false).length
        : 0
      if (!isInactive(path, block, nodes) && activeRows < field.config.min) {
        add("required_empty", path, field.kind)
      }
    }
  }
  walkFieldMap(
    roots(def),
    { primary: block.primary, items: block.items },
    (leaf) => {
      const path = dotted(leaf.path)
      if (isInactive(path, block, nodes)) return
      const labelPath = pairLabel(path, leaf.def)
      const labelDef = labelPath ? nodes.get(schemaPath(labelPath)) : undefined
      if (labelPath && labelDef) {
        const destinationEmpty = isPrimitiveValueEmpty(leaf.def, leaf.value)
        const labelEmpty = isPrimitiveValueEmpty(
          labelDef,
          readAt(block, labelPath)
        )
        // A neutral destination is schema-required for existing editor types.
        // The sibling label's optionality controls whether the pair may be empty.
        const optional = isOptionalField(labelDef)
        if (
          (destinationEmpty || labelEmpty) &&
          !(optional && destinationEmpty && labelEmpty)
        ) {
          add("link_pair", path, leaf.def.kind)
        }
        return
      }
      if (labels.has(schemaPath(path)) || isOptionalField(leaf.def)) return
      if (!isPrimitiveValueEmpty(leaf.def, leaf.value)) return
      const placeholder =
        leaf.def.kind === "image" &&
        leaf.value &&
        typeof leaf.value === "object" &&
        "url" in leaf.value &&
        leaf.value.url === PLACEHOLDER_IMAGE_URL
      add(
        placeholder ? "placeholder_image" : "required_empty",
        path,
        leaf.def.kind
      )
    }
  )
  return gaps
}

/** Built at call time: custom descriptors have the same writing boundary. */
export function blockOutputShape(def: Definition): BlockOutputField[] {
  const nodes = definitionNodes(def)
  const labels = pairLabels(nodes)
  return Array.from(nodes, ([path, field]) => ({
    path,
    kind: field.kind,
    required: !isOptionalField(field),
    writable: isEditorialTextPrimitive(field) && !labels.has(path),
  }))
}
