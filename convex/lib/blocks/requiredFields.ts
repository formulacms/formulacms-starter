import type { BlockDescriptorStructure, BlockStructure } from "./identity"
import {
  BACKGROUND_PATH,
  PLACEHOLDER_IMAGE_URL,
  isConsentSentence,
  isEditorialTextPrimitive,
  isIconPlaceholder,
  isPlaceholderImage,
  isPrimitiveValueEmpty,
  isRemovedValue,
  type Primitive,
} from "./primitives"
import { listGaps } from "./listPlaces"
import { isMadeRow, withoutHandRows } from "./listSettings"
import { walkDef, walkFieldMap } from "./walk"
import { isOptionalInputText, type FormInputs } from "./formInputs"

type Definition = Pick<BlockDescriptorStructure, "primary" | "items"> & { type?: string; inputs?: FormInputs }

/** The blocks whose publication checklist names an optional field that is empty (owner, 2026-12-29). */
const WARNS_OPTIONAL_EMPTY = ["contact-form", "hero", "rich-text"]

/** The gaps that Publish accepts after a warning. */
const WARNING_GAPS = ["placeholder_image", "placeholder_icon", "optional_empty", "list_not_fillable", "list_without_title", "list_place_empty"] as const
export type WarningGapCode = (typeof WARNING_GAPS)[number]
export const isWarningGap = (code: string): code is WarningGapCode =>
  (WARNING_GAPS as readonly string[]).includes(code)

export interface BlockFieldGap {
  code: "required_empty" | "link_pair" | WarningGapCode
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

/** Optional for the site owner. A `requiredToPublish` field is optional in
 * storage only, for old rows: empty, it stops publishing (owner, 2026-12-06). */
const mayStayEmpty = (def: Primitive) =>
  isOptionalField(def) && def.config.requiredToPublish !== true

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
  if (!optional && mayStayEmpty(def)) return false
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
  return requiredAt(nodes, schemaPath(at), { ...options, optional: options?.optional || asksForIcon(at, block) })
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

/** Whether a place stands in a row that was made from a post. Nobody fills such a row, so nothing in it is missing. */
export function inMadeRow(path: string, block: unknown): boolean {
  const parts = dotted(path).split(".")
  return parts.some((part, i) => /^\d+$/.test(part) && isMadeRow(readAt(block, parts.slice(0, i + 1).join("."))))
}

function isInactive(
  path: string,
  values: unknown,
  _nodes: Map<string, Primitive>
): boolean {
  if (inMadeRow(path, values)) return true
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
    return def !== undefined && mayStayEmpty(def) &&
      (def.kind === "group" ? readAt(values, at) === undefined
        : def.kind === "link" ? hasNoDestination(readAt(values, at))
        : isPrimitiveValueEmpty(def, readAt(values, at)))
  })
}

/** A field that Publish never asks for: a title, and a switch or a choice,
 * which are never empty: without a value the editor shows the default. */
function isNeverAskedFor(def: Primitive): boolean {
  return def.kind === "boolean" || def.kind === "select" || def.config.editorial === false ||
    (def.kind === "richText" && def.config.contract === "title")
}

const isGreySample = (value: unknown) => value !== null && typeof value === "object" && "url" in value &&
  value.url === PLACEHOLDER_IMAGE_URL && isPlaceholderImage(value)

/** Pure, client-safe gaps. Callers decide whether a placeholder blocks Accept.
 * Only the publication checklist asks for `optional_empty` and for what the
 * cards of posts miss (`warnOptional`). A list that posts fill is never empty,
 * and nobody sees its rows by hand. */
export function blockFieldGaps(
  def: Definition,
  stored: BlockStructure,
  { warnOptional, ...options }: RequiredOptions & { warnOptional?: boolean } = {}
): BlockFieldGap[] {
  if (stored.enabled === false) return []
  const block = withoutHandRows(stored)
  const filled = new Set(block.lists?.map(({ list }) => list))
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
      if (filled.has(path)) continue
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
      // A page that got the block new has the grey sample in its background: Publish says it, as for a photo of From
      // code. A page from before has no value there, and nothing to say.
      if (warnOptional && path === BACKGROUND_PATH && leaf.def.kind === "image" && mayStayEmpty(leaf.def) && isGreySample(leaf.value))
        return add("placeholder_image", path, leaf.def.kind)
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
        const labelMayBeEmpty = !options.optional && mayStayEmpty(labelDef)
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
      if (!isPrimitiveValueEmpty(leaf.def, leaf.value) || isRemovedValue(leaf.def, leaf.value)) return
      // Only the approved grey asset warns; a missing URL is a blocker.
      const placeholder = leaf.def.kind === "image" && isGreySample(leaf.value)
      add(
        placeholder ? "placeholder_image"
          : isIconPlaceholder(leaf.def, leaf.value) ? "placeholder_icon" : "required_empty",
        path,
        leaf.def.kind
      )
    }
  )
  if (warnOptional) for (const setting of block.lists ?? [])
    for (const { code, path, kind } of listGaps(def, setting)) add(code, path, kind)
  if (!warnOptional || !WARNS_OPTIONAL_EMPTY.includes(def.type ?? "")) return gaps
  for (const [schema, field] of nodes) {
    // A link with a label keeps its own rule.
    if (nodes.has(pairLabel(schema, field) ?? "") || isNeverAskedFor(field)) continue
    // A question without a help or a placeholder misses nothing.
    if (isOptionalInputText(def.inputs, schema.replace(/^primary\./, ""))) continue
    const pair = labels.get(schema)
    for (const path of positions(schema, block)) {
      if (filled.has(path)) continue
      const parent = path.slice(0, Math.max(0, path.lastIndexOf(".")))
      // A label matters only while its link leads somewhere.
      const link = pair && `${parent}.${pair}`
      if (link && isPrimitiveValueEmpty(nodes.get(schemaPath(link))!, readAt(block, link))) continue
      if (isLeftOut(path, block, nodes) && !isLeftOut(parent, block, nodes) &&
        !isInactive(path, block, nodes) && !asksForIcon(path, block)) add("optional_empty", path, field.kind)
    }
  }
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
    writable: isEditorialTextPrimitive(field) && field.config.ownerOnly !== true && !isConsentSentence(field) && !ownerLabels.has(path),
  }))
}
