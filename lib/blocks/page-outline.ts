import {
  deriveOutlineDescriptor,
  validateOutlineDescriptor,
  type BlockOutlineDescriptor,
  type OutlineField,
} from "./outline-descriptor"
export { deriveOutlineDescriptor, validateOutlineDescriptor } from "./outline-descriptor"
export type { BlockOutlineDescriptor, OutlineDefinition, OutlineField } from "./outline-descriptor"
import { readBlock } from "@/convex/lib/blocks/identity"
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
import { storedTitleLevel } from "@/convex/lib/richtext/shape"
import type { FieldAddress } from "@/convex/lib/richtext/contracts"

export type PageHeadingMode = "page" | "owned" | "section"
export type BlockFieldOutline = {
  /** The primary field that names the block region (heading role `blockTitle`). */
  blockTitle?: string
  fields: Record<string, OutlineField>
  block: unknown
}
export type PageOutline = {
  mode: PageHeadingMode
  locale: string
  pageHeading?: string
  hostRendersHeading: boolean
  fieldsByBlockId: Record<string, BlockFieldOutline>
}

/** "page": the host prints the Heading, when the type has one. "owned": the
 * type's own renderer prints its title, and the host prints nothing. */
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
    fieldsByBlockId[readBlock(block).id] = {
      ...(descriptor?.blockTitle ? { blockTitle: descriptor.blockTitle } : {}),
      fields: descriptor?.fields ?? {},
      block,
    }
  }
  return {
    mode,
    locale,
    pageHeading,
    hostRendersHeading: mode === "page",
    fieldsByBlockId,
  }
}

/** The level a heading prints: the saved one, else the start level of its
 * field, else the caller's. */
export function fieldHeadingLevel(
  outline: BlockFieldOutline | undefined,
  path: string,
  fallbackLevel = 2
): number {
  if (!outline) return fallbackLevel
  return storedTitleLevel(
    at(outline.block, path),
    outline.fields[normalized(path)]?.level ?? fallbackLevel
  )
}
