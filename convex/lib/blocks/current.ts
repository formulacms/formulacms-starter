import { ConvexError } from "convex/values"
import { readBlockDefinition, type Block } from "./index"
import type { BlockStructure } from "./identity"
import { acceptBlocks, currentBlock, strangeFields, unseenPaths, withoutPaths, type StoredBlock } from "./keptFields"
import { withFormTexts } from "./formTexts"
import { withoutHandRows } from "./listSettings"
import { openRemovals, withoutFields } from "./removedFields"
import type { Doc } from "../../_generated/dataModel"

// The same list gives the same reading, so a preview sees "nothing changed".
const readings = new WeakMap<object, { locale: string; blocks: Block[] }>()

/** Stored blocks as the definitions of today read them. `locale`: the language of the page they stand on. */
export function currentBlocks(stored: readonly (StoredBlock | BlockStructure)[], locale: string): Block[] {
  const known = readings.get(stored)
  if (known?.locale === locale) return known.blocks
  // `currentBlock` builds the exact shape of the definition: the one place
  // where a stored block becomes a `Block`.
  const blocks = stored.map((block) => currentBlock(block, readBlockDefinition, locale) as Block)
  readings.set(stored, { locale, blocks })
  return blocks
}

/**
 * What a public page gets: the fields of today, and beside them each stored
 * field that the definition does not know. `site:prod` updates the backend
 * first, so the pages of before still draw a removed field for a moment. The
 * new pages do not read it, and the job deletes it when they are online.
 */
export const publicBlocks = (stored: readonly StoredBlock[], locale: string) =>
  stored.map((block) => currentBlock(block, readBlockDefinition, locale, true) as Block)

/**
 * For the drawing of a public page or menu: the words that a form does not have, as `publicBlocks` fills them in. `site:prod`
 * builds the pages while the backend of before is still live: without this, the first pages have no input for a new question.
 */
export function withPublicFormTexts<B extends BlockStructure | StoredBlock>(block: B, locale: string): B {
  const def = readBlockDefinition(block.type), primary = block.primary as Record<string, unknown>
  return def?.inputs ? { ...block, primary: withFormTexts(def, primary, primary, locale, true) } : block
}

export type CurrentContent<C> = {
  [K in keyof C]: K extends "blocks" ? Block[] | Extract<C[K], undefined> : C[K]
}

/** Page content with its blocks as the definitions of today read them. */
export function currentContent<C extends object>(content: C, locale: string): CurrentContent<C>
export function currentContent(content: object, locale: string) {
  return "blocks" in content && Array.isArray(content.blocks)
    ? { ...content, blocks: currentBlocks(content.blocks, locale) }
    : content
}

/**
 * The one door for blocks that come from outside: a name or a value that the
 * definition does not know is refused. A field that the site owner removed is
 * dropped: an open tab can still send it, and until its job is done the stored
 * draft can still hold it. The Save of the page editor also leaves out a name
 * that the definition of today does not have (`inEditor`): the block has one
 * definition, and every page follows it without a message.
 */
export function savedBlocks(
  next: readonly StoredBlock[],
  storedContent: unknown,
  removals: readonly Doc<"cmsRemovedFields">[] = [],
  inEditor = false
): StoredBlock[] {
  const stored = (storedContent as { blocks?: StoredBlock[] } | undefined)?.blocks ?? []
  return acceptBlocks(withoutFields(next, removals), withoutFields(stored, openRemovals(removals)), readBlockDefinition, (blockType, field, unknownName) => {
    if (inEditor && unknownName) return
    throw new ConvexError({ code: "BLOCK_FIELDS_CHANGED", blockType, field })
  })
}

/** An older version can hold a choice that the code no longer has: the page would show the default while the old choice is stored. */
export function refuseGoneChoices(blocks: readonly StoredBlock[]): void {
  for (const block of blocks) {
    const def = readBlockDefinition(block.type)
    const gone = def && strangeFields(block, def).find(({ fault, value }) => fault === "no choice" && value !== "")
    if (gone) throw new ConvexError({ code: "RESTORE_CHOICE_GONE", blockType: block.type, field: gone.path.replace(/^primary\./, ""), choice: String(gone.value) })
  }
}

const blocksOf = (content: object) => (content as { blocks?: StoredBlock[] }).blocks ?? []

/** The values of a new version that no person could see at Publish and that are not public yet: the id of the block, then the place. */
export const privateFields = (content: object, lastPublic: object = {}): string[][] =>
  blocksOf(content).flatMap((block) => {
    const def = readBlockDefinition(block.type)
    const last = blocksOf(lastPublic).find(({ id, type }) => id === block.id && type === block.type)
    return def ? unseenPaths(block, last, def).map((path) => [block.id, ...path]) : []
  })

/**
 * What of a version is public: all of it, except the listed values and the
 * rows by hand of a list that posts fill. The version itself keeps both.
 */
export const publicPart = <C extends object>(content: C, list: readonly string[][] = []): C =>
  list.length === 0 && !blocksOf(content).some(({ lists }) => lists?.length) ? content : { ...content, blocks: blocksOf(content).map((block) =>
    withoutHandRows(withoutPaths(block, list.filter(([id]) => id === block.id).map(([, ...path]) => path)) as StoredBlock)) }
