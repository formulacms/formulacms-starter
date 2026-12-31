import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { isBlockModuleAvailable, readBlock } from "@/convex/lib/blocks/identity"
import { contentTypeDefs, type ContentType, type ContentTypeDescriptor } from "@/convex/lib/contentTypes"
import { pageNameKind } from "@/convex/lib/contentTypes/pageHeading"
import { withoutHandRows } from "@/convex/lib/blocks/listSettings"
import { storedTitleLevel } from "@/convex/lib/richtext/shape"
import { walkValue, type LeafVisit } from "@/convex/lib/blocks/walk"
import { visitProseMirrorNodes } from "./links"
import { richTextToDocument } from "@/lib/rich-text/render"
import {
  deriveOutlineDescriptor,
  isOutlineFieldVisible,
  visibleOutlineBlocks,
} from "./page-outline"

/**
 * The headings one language prints, and how many of them are H1. A page starts
 * at zero, a type with a Heading at its visible Heading. null: the type prints
 * its own title, so its outline gives no warning. With `availability`, a block
 * of a module that is off does not count: the public page leaves it out.
 */
export function countPageHeadings({ blocks, pageHeading, pageType, availability }: {
  blocks: Block[]
  pageHeading?: string
  pageType: string
  availability?: Readonly<Record<string, boolean>>
}): { headings: number; h1: number } | null {
  const contentType: ContentTypeDescriptor | undefined =
    contentTypeDefs[pageType as ContentType]
  const kind = contentType && pageNameKind(contentType)
  if (!kind || kind === "title") return null
  const own = kind === "heading" && isOutlineFieldVisible(pageHeading) ? 1 : 0
  const count = { headings: own, h1: own }
  const add = (level: unknown) => {
    count.headings++
    if (level === 1) count.h1++
  }
  for (const block of visibleOutlineBlocks(blocks)) {
    const stored = withoutHandRows(readBlock(block))
    const definition = readBlockDefinition(stored.type)
    const descriptor = deriveOutlineDescriptor(definition)
    if (!definition || !descriptor) continue
    if (availability && !isBlockModuleAvailable(definition, availability)) continue
    const visit = ({ path, value }: LeafVisit) => {
      const fieldPath = path.replace(/\[\d+\]/g, "")
      const field = descriptor.fields[fieldPath]
      if (!field || !isOutlineFieldVisible(value, {
        ...field, address: { blockType: stored.type, fieldPath },
      })) return
      if (field.kind !== "body") {
        add(storedTitleLevel(value, field.level ?? 2))
        return
      }
      if (typeof value !== "string") return
      visitProseMirrorNodes(richTextToDocument(value, field.profile ?? "basic"), (node) => {
        if (node.type !== "heading" || !node.attrs || typeof node.attrs !== "object" ||
          !("level" in node.attrs)) return
        // The inline visibility helper counts text, not empty/image-only headings.
        if (isOutlineFieldVisible(JSON.stringify({ type: "doc", content: [node] }))) add(node.attrs.level)
      })
    }
    if (definition.primary) walkValue(definition.primary, stored.primary, visit, "primary")
    if (definition.items && "items" in stored) walkValue(definition.items, stored.items, visit, "items")
  }
  return count
}
