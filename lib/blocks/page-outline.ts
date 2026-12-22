import {
  deriveOutlineDescriptor,
  validateOutlineDescriptor,
  type BlockOutlineDescriptor,
  type OutlineField,
} from "./outline-descriptor"
export { deriveOutlineDescriptor, validateOutlineDescriptor } from "./outline-descriptor"
export type { BlockOutlineDescriptor, OutlineDefinition, OutlineField } from "./outline-descriptor"
import { readBlock } from "@/convex/lib/blocks/identity"
import type { JSONContent } from "@tiptap/core"
import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { withUniqueBlockRenderIds } from "@/convex/lib/blocks/identity"
import {
  contentTypeDefs,
  type ContentType,
  type ContentTypeDescriptor,
} from "@/convex/lib/contentTypes"
import {
  hasVisibleInlineRichText,
  hasVisibleRichText,
} from "@/lib/rich-text/render"
import { readFieldText } from "@/convex/lib/richtext/transitions"
import type { FieldAddress } from "@/convex/lib/richtext/contracts"

export type PageHeadingMode = "page" | "owned" | "section"
export type BlockFieldOutline = {
  base: number
  pageHeading?: string
  /** The primary field that names the block region (heading role `blockTitle`). */
  blockTitle?: string
  fields: Record<string, OutlineField>
  block: unknown
}
export type PageOutline = {
  mode: PageHeadingMode
  locale: string
  pageHeading?: string
  openerBlockId?: string
  hostRendersHeading: boolean
  baseByBlockId: Record<string, number>
  fieldsByBlockId: Record<string, BlockFieldOutline>
}

/** A type without the page Heading capability renders its own h1 ("owned"). */
export function pageHeadingModeFor(pageType: string): PageHeadingMode {
  const descriptor: ContentTypeDescriptor | undefined =
    contentTypeDefs[pageType as ContentType]
  return descriptor?.capabilities.pageHeading === false ? "owned" : "page"
}

/** Shared by the resolver and zone so hidden/duplicate occurrences cannot disagree. */
export function visibleOutlineBlocks(blocks: Block[]): Block[] {
  return withUniqueBlockRenderIds(blocks).filter(
    (block) => readBlock(block).enabled !== false
  )
}

function parts(path: string) {
  return path.replace(/\[(\d+)\]/g, ".$1").split(".")
}
function normalized(path: string) {
  return parts(path)
    .filter((part) => !/^\d+$/.test(part))
    .join(".")
}
function at(value: unknown, path: string): unknown {
  for (const part of parts(path)) {
    if (
      value === null ||
      typeof value !== "object" ||
      ["__proto__", "constructor", "prototype"].includes(part)
    )
      return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

/** True only for a stored document containing a single level-one heading. */
export function isSavedTitleH1(value: unknown): boolean {
  if (typeof value !== "string") return false
  try {
    const doc = JSON.parse(value)
    return doc?.type === "doc" && Array.isArray(doc.content) &&
      doc.content.length === 1 && doc.content[0]?.type === "heading" &&
      doc.content[0]?.attrs?.level === 1
  } catch {
    return false
  }
}
/** The single visibility decision used by outline parents, hosts and body regions. */
export function isOutlineFieldVisible(
  value: unknown,
  field: Pick<OutlineField, "kind" | "profile"> & {
    address?: FieldAddress
  } = {}
): boolean {
  if (typeof value !== "string") return false
  if (field.kind === "text")
    return readFieldText(field.address, value).trim() !== ""
  if (field.kind === "body")
    return hasVisibleRichText(value, field.profile ?? "basic")
  return hasVisibleInlineRichText(value)
}

function fieldAddress(block: unknown, path: string): FieldAddress | undefined {
  const type =
    block && typeof block === "object" && "type" in block
      ? block.type
      : undefined
  return typeof type === "string"
    ? { blockType: type, fieldPath: normalized(path) }
    : undefined
}

/** Reuse indices only along the ancestor path shared by this field and parent. */
function sameRowParentPath(parent: string, path: string): string {
  const actual = parts(path)
  const declared = parts(parent)
  const resolved: string[] = []
  let cursor = 0
  for (let index = 0; index < declared.length; index++) {
    const part = declared[index]
    if (actual[cursor] !== part)
      return [...resolved, ...declared.slice(index)].join(".")
    resolved.push(part)
    cursor++
    while (/^\d+$/.test(actual[cursor] ?? "")) resolved.push(actual[cursor++])
  }
  return resolved.join(".")
}

export function resolvePageOutline({
  blocks,
  locale,
  mode,
  pageHeading,
  descriptors = {},
}: {
  blocks: Block[]
  locale: string
  mode: PageHeadingMode
  pageHeading?: string
  /** Entries for types the registry does not hold (test fixtures, retired types). */
  descriptors?: Record<string, BlockOutlineDescriptor>
}): PageOutline {
  const visible = visibleOutlineBlocks(blocks)
  const first = visible[0]
  // The registered definition decides who opens the page and its outline;
  // unregistered types read their supplied entry.
  const opensPage = (type: string) => {
    const registered = readBlockDefinition(type)
    return registered
      ? Boolean(registered.opensPage)
      : Boolean(descriptors[type]?.opensPage)
  }
  const openerBlockId =
    mode === "page" && first && opensPage(readBlock(first).type)
      ? readBlock(first).id
      : undefined
  const baseByBlockId: Record<string, number> = {}
  const fieldsByBlockId: Record<string, BlockFieldOutline> = {}
  for (const block of visible) {
    const type = readBlock(block).type
    const descriptor = Object.hasOwn(descriptors, type)
      ? descriptors[type]
      : deriveOutlineDescriptor(readBlockDefinition(type))
    if (descriptor) {
      const errors = validateOutlineDescriptor(descriptor)
      if (errors.length) throw new Error(errors.join("; "))
    }
    const base = readBlock(block).id === openerBlockId ? 1 : 2
    baseByBlockId[readBlock(block).id] = base
    fieldsByBlockId[readBlock(block).id] = {
      base,
      pageHeading:
        readBlock(block).id === openerBlockId
          ? pageHeading
          : mode === "section" && opensPage(readBlock(block).type)
            ? readBlockDefinition(readBlock(block).type)?.preview
                ?.pageHeading?.[locale]
            : undefined,
      ...(descriptor?.blockTitle ? { blockTitle: descriptor.blockTitle } : {}),
      fields: descriptor?.fields ?? {},
      block,
    }
  }
  return {
    mode,
    locale,
    pageHeading,
    openerBlockId,
    hostRendersHeading: mode === "page" && !openerBlockId,
    baseByBlockId,
    fieldsByBlockId,
  }
}

/** Count only rendered parents, resolving a repeated parent within this row. */
export function fieldHeadingLevel(
  outline: BlockFieldOutline | undefined,
  path: string,
  fallbackLevel = 2
): number {
  if (!outline) return fallbackLevel
  const field = outline.fields[normalized(path)]
  const value = at(outline.block, path)
  if (field && field.kind !== "body" &&
      isOutlineFieldVisible(value, { ...field, address: fieldAddress(outline.block, path) }) &&
      isSavedTitleH1(value)) return 1
  let parent = field?.parent
  let level = outline.base
  let visibleParents = 0
  while (parent) {
    if (parent === "page.heading") {
      if (isOutlineFieldVisible(outline.pageHeading)) level += 1
      break
    }
    const resolvedParent = sameRowParentPath(parent, path)
    const parentValue = at(outline.block, resolvedParent)
    if (
      isOutlineFieldVisible(parentValue, {
        ...outline.fields[parent],
        address: fieldAddress(outline.block, parent),
      })
    ) {
      if (isSavedTitleH1(parentValue)) {
        level = 2 + visibleParents
        break
      }
      visibleParents += 1
      level += 1
    }
    parent = outline.fields[parent]?.parent
  }
  if (level > 6 && process.env.NODE_ENV === "development")
    console.warn("outline-overflow")
  return Math.min(6, level)
}

/** Map stored ranks to renderer-owned levels without changing the document. */
export function bodyHeadingLevels(
  document: JSONContent,
  floor: number
): ReadonlyMap<number, number> {
  const ranks = new Set<number>()
  function hasText(node: JSONContent): boolean {
    return node.type === "text"
      ? Boolean(node.text?.trim())
      : Boolean(node.content?.some(hasText))
  }
  function collect(node: JSONContent) {
    if (node.type === "heading" && hasText(node))
      ranks.add(Number(node.attrs?.level) || 2)
    node.content?.forEach(collect)
  }
  collect(document)
  const hasH1 = ranks.has(1)
  return new Map(
    [...ranks]
      .sort((a, b) => a - b)
      .map((rank, index) => {
        const level = hasH1 ? (rank === 1 ? 1 : index + 1) : floor + index
        if (level > 6 && process.env.NODE_ENV === "development")
          console.warn("outline-overflow")
        return [rank, Math.min(6, level)]
      })
  )
}

/** Resolve headings in render order, preserving the renderer's occurrence clamp. */
export function createBodyHeadingResolver(
  levels?: ReadonlyMap<number, number>
) {
  const nonH1Levels = levels ? [...levels.values()].filter((level) => level !== 1) : []
  let previousLevel = levels ? Math.min(...nonH1Levels) - 1 : 0
  return (validatedRank: number, textContent: string): number | null => {
    if (!levels) return validatedRank
    if (!textContent.trim()) return null
    if (validatedRank === 1) {
      previousLevel = 1
      return 1
    }
    const renderedLevel = Math.min(
      levels.get(validatedRank) ?? validatedRank,
      previousLevel + 1
    )
    previousLevel = renderedLevel
    return renderedLevel
  }
}
