import {
  resolveFieldContract,
  type FieldAddress,
  type FieldContract,
  type HeadingLevel,
  type ResolvedFieldContract,
} from "./contracts"
import type { Primitive } from "../blocks/primitives"
import { savedTitleLevel } from "./shape"
import { readTransitionField, transitionForField } from "./transitions"

export function toComparisonForm(
  field: FieldContract | ResolvedFieldContract,
  value: string,
  transitionAddress?: { blockType: string; fieldPath: string }
): string {
  const { contract, headingDefaultLevel } =
    typeof field === "string" ? resolveFieldContract(field) : field
  if (transitionAddress && transitionForField(transitionAddress)) {
    const read = readTransitionField(transitionAddress, value)
    if (read.kind === "title") {
      try {
        const parsed: unknown = JSON.parse(value)
        if (isRecord(parsed) && parsed.type === "doc")
          return flattenTitleDoc(parsed, headingDefaultLevel)
      } catch {
        return value
      }
      return value
    }
    if (read.kind === "plain") return plainTextDoc(read.value, headingDefaultLevel)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return value
  }
  if (
    !isRecord(parsed) ||
    parsed.type !== "doc" ||
    !Array.isArray(parsed.content)
  ) {
    return value
  }
  if (contract !== "inline" && contract !== "title")
    return stableSerialize(parsed)
  if (contract === "title") return flattenTitleDoc(parsed, headingDefaultLevel)
  return flattenDoc(parsed)
}

/** Descriptor-driven comparison projection for restore diff callers. */
export function toDescriptorComparisonForm(
  def: Primitive,
  value: unknown,
  address: FieldAddress
): unknown {
  if (def.kind === "group") {
    if (!isRecord(value)) return value
    const fields =
      (def.config as { fields?: Record<string, Primitive> }).fields ?? {}
    const next: Record<string, unknown> = { ...value }
    for (const [key, child] of Object.entries(fields)) {
      next[key] = toDescriptorComparisonForm(child, value[key], {
        ...address,
        fieldPath: address.fieldPath ? `${address.fieldPath}.${key}` : key,
      })
    }
    return next
  }
  if (def.kind === "list") {
    if (!Array.isArray(value)) return value
    const item = (def.config as { item: Primitive }).item
    return value.map((row, index) =>
      toDescriptorComparisonForm(item, row, {
        ...address,
        fieldPath: `${address.fieldPath}[${index}]`,
      })
    )
  }
  if (def.kind === "richText") {
    if (typeof value !== "string") return value
    return toComparisonForm(resolveFieldContract(def.config), value, address)
  }
  if (typeof value === "string" && transitionForField(address)) {
    return toComparisonForm("inline", value, address)
  }
  return value
}

function flattenDoc(doc: Record<string, unknown>): string {
  const nodes = Array.isArray(doc.content) ? doc.content : []
  const inline: unknown[] = []
  nodes.forEach((topNode, index) => {
    if (index > 0) inline.push({ type: "hardBreak" }, { type: "hardBreak" })
    if (isRecord(topNode) && Array.isArray(topNode.content))
      inline.push(...topNode.content)
  })
  return stableSerialize({
    type: "doc",
    content: [
      { type: "paragraph", ...(inline.length ? { content: inline } : {}) },
    ],
  })
}

/**
 * A stored break, a block boundary and a newline all compare as one line break,
 * which is not a space. Nothing is trimmed: a change at an edge still shows.
 * The level counts; a title without one compares as its start level.
 */
function flattenTitleDoc(
  doc: Record<string, unknown>,
  startLevel: HeadingLevel
): string {
  const nodes = Array.isArray(doc.content) ? doc.content : []
  const inline: Record<string, unknown>[] = []
  const push = (node: Record<string, unknown>) => {
    const prev = inline[inline.length - 1]
    if (
      node.type === "text" &&
      typeof node.text === "string" &&
      prev?.type === "text" &&
      typeof prev.text === "string" &&
      stableSerialize(prev.marks ?? []) === stableSerialize(node.marks ?? [])
    )
      inline[inline.length - 1] = { ...prev, text: prev.text + node.text }
    else inline.push(node)
  }
  const lineBreak = { type: "hardBreak" }
  nodes.forEach((topNode, index) => {
    if (index > 0) push(lineBreak)
    if (!isRecord(topNode) || !Array.isArray(topNode.content)) return
    for (const node of topNode.content) {
      if (!isRecord(node)) continue
      if (node.type === "hardBreak") push(lineBreak)
      else if (node.type === "text" && typeof node.text === "string")
        node.text.split(/\r\n|\r|\n/).forEach((text, at) => {
          if (at > 0) push(lineBreak)
          if (text) push({ ...node, text })
        })
      else push(node)
    }
  })
  return stableSerialize({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: savedTitleLevel(nodes, startLevel) },
        ...(inline.length ? { content: inline } : {}),
      },
    ],
  })
}

function plainTextDoc(value: string, startLevel: HeadingLevel): string {
  return flattenTitleDoc(
    {
      type: "doc",
      content: [
        {
          type: "paragraph",
          ...(value ? { content: [{ type: "text", text: value }] } : {}),
        },
      ],
    },
    startLevel
  )
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
    return `{${entries.join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
