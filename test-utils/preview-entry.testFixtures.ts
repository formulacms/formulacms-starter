import { REGISTERED_BLOCK_TYPES, type BlockType } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/lib/blocks/sample"

export type PreviewEntryKind = "questions" | "contactForm" | "announcementActions" | "pageActions" | "sectionActions"

// The example blocks by Type: the fixture family and the public HTML digest
// originally recorded at pre-fix 4cd432a5 on Oracle; contact refreshed for O10, both wrappers for @container (A1).
// In source this pins the example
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
  if (block.type === "contact-form") block.primary.submitLabel = "Send"
  return { block, kind: entry.kind, publicDigest: entry.publicDigest }
}
