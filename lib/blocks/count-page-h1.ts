import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import { walkValue, type LeafVisit } from "@/convex/lib/blocks/walk"
import { visitProseMirrorNodes } from "./links"
import { richTextToDocument } from "@/lib/rich-text/render"
import {
  deriveOutlineDescriptor,
  isOutlineFieldVisible,
  isSavedTitleH1,
  pageHeadingModeFor,
  visibleOutlineBlocks,
} from "./page-outline"

/** Count the H1s rendered in one language; null means the type owns its outline. */
export function countPageH1({ blocks, pageHeading, pageType }: {
  blocks: Block[]
  pageHeading?: string
  pageType: string
}): number | null {
  if (pageHeadingModeFor(pageType) !== "page") return null
  // The host or the first opener prints this Heading, never both.
  let count = isOutlineFieldVisible(pageHeading) ? 1 : 0
  for (const block of visibleOutlineBlocks(blocks)) {
    const stored = readBlock(block)
    const definition = readBlockDefinition(stored.type)
    const descriptor = deriveOutlineDescriptor(definition)
    if (!definition || !descriptor) continue
    const visit = ({ path, value }: LeafVisit) => {
      const fieldPath = path.replace(/\[\d+\]/g, "")
      const field = descriptor.fields[fieldPath]
      if (!field || !isOutlineFieldVisible(value, {
        ...field, address: { blockType: stored.type, fieldPath },
      })) return
      if (field.kind !== "body") {
        if (isSavedTitleH1(value)) count++
        return
      }
      if (typeof value !== "string") return
      visitProseMirrorNodes(richTextToDocument(value, field.profile ?? "basic"), (node) => {
        if (node.type !== "heading" || !node.attrs || typeof node.attrs !== "object" ||
          !("level" in node.attrs) || node.attrs.level !== 1) return
        // The inline visibility helper counts text, not empty/image-only headings.
        if (isOutlineFieldVisible(JSON.stringify({ type: "doc", content: [node] }))) count++
      })
    }
    if (definition.primary) walkValue(definition.primary, stored.primary, visit, "primary")
    if (definition.items && "items" in stored) walkValue(definition.items, stored.items, visit, "items")
  }
  return count
}
