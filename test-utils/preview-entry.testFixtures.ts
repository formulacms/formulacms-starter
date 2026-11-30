import { REGISTERED_BLOCK_TYPES, type BlockType } from "@/convex/lib/blocks"
import { readBlock, type BlockStructure } from "@/convex/lib/blocks/identity"
import { createSampleBlock } from "@/lib/blocks/sample"

export type PreviewEntryKind = "questions" | "values" | "announcementActions" | "pageActions" | "sectionActions"

// The example blocks by Type: the fixture family and the public HTML digest
// recorded at pre-fix 4cd432a5 on Oracle. In source this pins the example
// blocks' public HTML. Starters ship the table empty (the entries are a
// source-only test input), so owners may edit or copy example blocks freely;
// a Type without an entry is left out, never refused.
const EXAMPLE_BLOCKS: Readonly<Record<string, { kind: PreviewEntryKind; publicDigest: string }>> = {
}

/** The given Types that are examples with a recorded baseline, in order. */
export function previewEntryCases<T extends string>(types: readonly T[]) {
  return types.flatMap((type) => {
    const entry = Object.hasOwn(EXAMPLE_BLOCKS, type) ? EXAMPLE_BLOCKS[type] : undefined
    return entry ? [{ type, ...entry }] : []
  })
}

export const PREVIEW_ENTRY_CASES = previewEntryCases(REGISTERED_BLOCK_TYPES)
export const PREVIEW_ENTRY_TYPES = PREVIEW_ENTRY_CASES.map(({ type }) => type)
export const PREVIEW_QUESTION_TYPES = PREVIEW_ENTRY_CASES
  .filter(({ kind }) => kind === "questions").map(({ type }) => type)

export function createPreviewEntryFixture(type: BlockType) {
  const entry = previewEntryCases([type])[0]
  if (!entry) throw new Error(`No example baseline for ${type}`)
  const block = createSampleBlock(type)
  const item = (readBlock(block) as BlockStructure).items?.[0]
  if (entry.kind === "values" && item && typeof item === "object") Object.assign(item, {
    link: { type: "external", url: "https://example.com/contact" },
  })
  return { block, kind: entry.kind, publicDigest: entry.publicDigest }
}
