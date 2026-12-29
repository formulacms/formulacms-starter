import type { BlockDescriptorStructure, BlockStructure } from "./identity"
import {
  PLACEHOLDER_IMAGE_URL,
  isEditorialTextPrimitive,
  isIconPlaceholder,
  isPlaceholderImage,
  isPrimitiveValueEmpty,
  type Primitive,
} from "./primitives"
import { walkDef, walkFieldMap } from "./walk"

type Definition = Pick<BlockDescriptorStructure, "primary" | "items"> & { type?: string }

/** The shipped blocks store their fields as optional only for old rows: an
 * empty one still stops publishing (owner, 2026-12-06). */
const STORAGE_OPTIONAL_TYPES = ["contact-form", "hero", "rich-text"]
const countsOptional = (def: Definition, options?: RequiredOptions) =>
  options?.optional === true || STORAGE_OPTIONAL_TYPES.includes(def.type ?? "")

export interface BlockFieldGap {
  code: "required_empty" | "placeholder_image" | "placeholder_icon" | "link_pair"
  blockId: string
  blockType: string
  path: string
  kind: string
  /** Exact empty members of a paired gap, for consumers such as AI repair. */
  emptyPaths?: string[]
}

export interface BlockOutputField {
  /** Definition paths use [] for list rows, e.g. items[].label. */
  path: string
  kind: string
  /** Content a writer fills. A title counts here, though Publish accepts it empty. */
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

/** The label of each pair, with the name of its link. */
function pairLabels(nodes: Map<string, Primitive>): Map<string, string> {
  const labels = new Map<string, string>()
  for (const [path, def] of nodes) {
    const label = pairLabel(path, def)
    if (label && nodes.has(label)) labels.set(label, path.slice(path.lastIndexOf(".") + 1))
  }
  return labels
}

/** For a check that wants content filled: `titles: true` also counts title
 * fields, `optional: true` also counts fields that are not marked as required. */
export interface RequiredOptions {
  titles?: boolean
  optional?: boolean
}

/**
 * An empty field stops publishing only when it is marked as required, which
 * is a field without `.optional()` (owner, 2026-12-28). A title never does
 * (owner, 2026-12-23), so only a caller that asks for titles counts them.
 */
function requiredAt(
  nodes: Map<string, Primitive>,
  path: string,
  { titles = false, optional = false }: RequiredOptions = {}
): boolean {
  const def = nodes.get(path)
  if (!def || def.kind === "group" || def.config.editorial === false) return false
  if (!optional && isOptionalField(def)) return false
  if (!titles && def.kind === "richText" && def.config.contract === "title") return false
  // A check for filled content is for copy: a number is not something it asks for.
  if (["boolean", "select", ...(optional ? ["number"] : [])].includes(def.kind)) return false
  return true
}

/**
 * Whether a block field is required. Accepts `items[].label` or
 * `items.0.label`. With the block, a field in a disabled row is not required.
 */
export function isRequiredField(
  def: Definition,
  path: string,
  block?: unknown,
  options?: RequiredOptions
): boolean {
  const nodes = definitionNodes(def)
  const at = dotted(path)
  if (block !== undefined && isInactive(at, block, nodes)) return false
  return requiredAt(nodes, schemaPath(at), { ...options, optional: countsOptional(def, options) || asksForIcon(at, block) })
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
  _nodes: Map<string, Primitive>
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
    // An icon is a setting while its explicit toggle is off.
    if (parts[i] === "icon" && readAt(values, [...parts.slice(0, i), "withIcon"].join(".")) === false)
      return true
  }
  return false
}

/** "With icon" is on: the person asked for an icon, so it is needed. */
const asksForIcon = (path: string, values: unknown) =>
  /(?:^|\.)icon$/.test(path) && readAt(values, path.replace(/icon$/, "withIcon")) === true

/** Nobody chose a destination yet. An address that does not work is a fault, not an empty link. */
const hasNoDestination = (value: unknown) => ["none", undefined].includes(readAt(value, "type") as string | undefined)

/** A field that is not marked as required, or that is in one, and has no value. */
function isLeftOut(path: string, values: unknown, nodes: Map<string, Primitive>): boolean {
  const parts = path.split(".")
  return parts.some((_, i) => {
    const at = parts.slice(0, i + 1).join(".")
    const def = nodes.get(schemaPath(at))
    return def !== undefined && isOptionalField(def) &&
      (def.kind === "group" ? readAt(values, at) === undefined
        : def.kind === "link" ? hasNoDestination(readAt(values, at))
        : isPrimitiveValueEmpty(def, readAt(values, at)))
  })
}

/** Pure, client-safe gaps. Callers decide whether a placeholder blocks Accept. */
export function blockFieldGaps(
  def: Definition,
  block: BlockStructure,
  asked?: RequiredOptions
): BlockFieldGap[] {
  if (block.enabled === false) return []
  const options = { ...asked, optional: countsOptional(def, asked) }
  const nodes = definitionNodes(def)
  const labels = pairLabels(nodes)
  const gaps: BlockFieldGap[] = []
  const add = (code: BlockFieldGap["code"], path: string, kind: string) => {
    gaps.push({ code, blockId: block.id, blockType: block.type, path, kind })
  }
  const skip = (path: string) =>
    isInactive(path, block, nodes) || (!options.optional && isLeftOut(path, block, nodes))
  // A list that is marked as required needs at least one active row.
  for (const [schema, field] of nodes) {
    if (field.kind !== "list") continue
    const minimum = Math.max(1, typeof field.config.min === "number" ? field.config.min : 0)
    for (const path of positions(schema, block)) {
      const rows = readAt(block, path)
      const activeRows = Array.isArray(rows)
        ? rows.filter((row) => !row || typeof row !== "object" || !("enabled" in row) || row.enabled !== false).length
        : 0
      if (!skip(path) && activeRows < minimum) {
        add("required_empty", path, field.kind)
      }
    }
  }
  walkFieldMap(
    roots(def),
    { primary: block.primary, items: block.items },
    (leaf) => {
      const path = dotted(leaf.path)
      const icon = asksForIcon(path, block)
      if (icon ? isInactive(path, block, nodes) : skip(path)) return
      const labelPath = pairLabel(path, leaf.def)
      const labelDef = labelPath ? nodes.get(schemaPath(labelPath)) : undefined
      if (labelPath && labelDef) {
        const destinationEmpty = isPrimitiveValueEmpty(leaf.def, leaf.value)
        const labelEmpty = isPrimitiveValueEmpty(
          labelDef,
          readAt(block, labelPath)
        )
        const labelMayBeEmpty = !options.optional && isOptionalField(labelDef)
        if (destinationEmpty || (labelEmpty && !labelMayBeEmpty)) {
          gaps.push({ code: "link_pair", blockId: block.id, blockType: block.type, path, kind: leaf.def.kind,
            emptyPaths: [...(destinationEmpty ? [path] : []), ...(labelEmpty ? [labelPath] : [])] })
        }
        return
      }
      // The link speaks for its label, except when the link is left out.
      const link = labels.get(schemaPath(path))
      if (link && !skip(path.slice(0, path.lastIndexOf(".") + 1) + link)) return
      // An address that does not work is a fault, also in a link that is not required.
      const broken = leaf.def.kind === "link" && !hasNoDestination(leaf.value)
      if (!requiredAt(nodes, schemaPath(path), icon || broken ? { ...options, optional: true } : options))
        return
      if (!isPrimitiveValueEmpty(leaf.def, leaf.value)) return
      // Only the approved grey asset warns; a missing URL is a blocker.
      const placeholder =
        leaf.def.kind === "image" &&
        leaf.value !== null &&
        typeof leaf.value === "object" &&
        "url" in leaf.value && leaf.value.url === PLACEHOLDER_IMAGE_URL &&
        isPlaceholderImage(leaf.value)
      add(
        placeholder ? "placeholder_image"
          : isIconPlaceholder(leaf.def, leaf.value) ? "placeholder_icon" : "required_empty",
        path,
        leaf.def.kind
      )
    }
  )
  return gaps
}

/** AI may propose unresolved destinations; acceptance checks all content. */
export function blockOutputShape(def: Definition): BlockOutputField[] {
  const nodes = definitionNodes(def)
  const ownerLabels = pairLabels(nodes)
  return Array.from(nodes, ([path, field]) => ({
    path,
    kind: field.kind,
    required: requiredAt(nodes, path, { titles: true, optional: true }),
    writable: isEditorialTextPrimitive(field) && field.config.ownerOnly !== true && !ownerLabels.has(path),
  }))
}
