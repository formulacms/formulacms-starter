import { ConvexError } from "convex/values"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { ARCHIVED_BLOCK_TYPES, activeBlockTypes, readBlockDefinition } from "../blocks"
import { currentBlocks, publicBlocks, publicPart, savedBlocks } from "../blocks/current"
import { isBlockModuleAvailable, isBlockModuleRendered } from "../blocks/identity"
import type { StoredBlock } from "../blocks/keptFields"
import { knownRemovals } from "../blocks/removedFields"
import { assertRequiredBlockContent } from "../blocks/requiredContent"
import { storedContentPreservation, validateBlocksIcons, validateBlocksRichText, validateUniqueBlockIds } from "../blocks/validate"
import { isColumnPanel, panelBlocks, type NavItem } from "../menu"
import { readBlockModuleAvailability } from "../modules/state"
import { writeBlockFields } from "../richtext/write"
import { assertNewBlockReferencesAvailable } from "./targetCheck"

/** The header is the one menu with panels that open. */
export const MENU_WITH_BLOCKS = "primary"

const isKnown = (block: StoredBlock) => readBlockDefinition(block.type) !== undefined

/** The menu with the blocks of one language as a Save stores them. The blocks of the other languages come from the stored menu, never from the editor. */
export async function saveMenuBlocks(
  ctx: MutationCtx,
  menu: { slug: string; nav: readonly NavItem[]; id?: string; updatedAt?: number },
  nav: readonly NavItem[],
  locale: string
): Promise<NavItem[]> {
  const stored = new Map(menu.nav.map((item) => [item.id, panelBlocks(item.panel)]))
  const standing = menu.nav.flatMap((item) => panelBlocks(item.panel)?.[locale] ?? [])
  return await Promise.all(nav.map(async (item) => {
    const { panel } = item
    if (!panel || isColumnPanel(panel)) return item
    const { blocks: sent, ...rest } = panel
    const before = stored.get(item.id) ?? {}
    const own = await acceptMenuBlocks(ctx, menu, sent?.[locale] ?? [], before, locale,
      (blocks) => assertNewBlockReferencesAvailable(ctx, item.id, standing, blocks, locale))
    const blocks = Object.fromEntries(Object.entries({ ...before, [locale]: own }).filter(([, list]) => list.length))
    return { ...item, panel: Object.keys(blocks).length ? { ...rest, blocks } : rest }
  }))
}

/** A new block is one that the page editor offers: installed, not archived, its module on. What stands in the panel stays, and another language can copy it. */
async function assertOffered(
  ctx: MutationCtx,
  slug: string,
  next: readonly StoredBlock[],
  before: Readonly<Record<string, readonly StoredBlock[]>>
): Promise<void> {
  const active: readonly string[] = slug === MENU_WITH_BLOCKS ? activeBlockTypes(ARCHIVED_BLOCK_TYPES) : []
  const modules = await readBlockModuleAvailability(ctx)
  for (const type of new Set(next.map((block) => block.type))) {
    if (active.includes(type) && isBlockModuleAvailable(readBlockDefinition(type), modules)) continue
    const count = (blocks: readonly StoredBlock[]) => blocks.filter((block) => block.type === type).length
    if (count(next) > Math.max(0, ...Object.values(before).map(count)))
      throw new ConvexError({ code: "MENU_BLOCK_NOT_AVAILABLE", blockType: type })
  }
}

async function acceptMenuBlocks(
  ctx: MutationCtx,
  menu: { slug: string; id?: string; updatedAt?: number },
  next: readonly StoredBlock[],
  before: Readonly<Record<string, readonly StoredBlock[]>>,
  locale: string,
  assertReferences: (blocks: readonly StoredBlock[]) => Promise<void>
): Promise<StoredBlock[]> {
  if (next.length === 0) return []
  await assertOffered(ctx, menu.slug, next, before)
  const stored = before[locale] ?? []
  const blocks = savedBlocks(next, { blocks: stored }, await knownRemovals(ctx), true)
    .map((block) => writeBlockFields(block, locale, {}).value)
  validateUniqueBlockIds(blocks)
  const known = blocks.filter(isKnown)
  const current = currentBlocks(known, locale)
  validateBlocksRichText(current)
  await assertReferences(known)
  await validateBlocksIcons(ctx, current, storedContentPreservation(locale, { blocks: stored }, menu.id, menu.updatedAt))
  // A menu is live at Save, so Save asks what Publish asks for a page.
  assertRequiredBlockContent(locale, { blocks: known }, "MENU_BLOCK_INCOMPLETE")
  return blocks
}

/** The stored menu for the editor: its blocks as the definitions of today read them. */
export const editorMenuBlocks = (nav: readonly NavItem[]): NavItem[] =>
  nav.map((item) => {
    const blocks = panelBlocks(item.panel)
    return blocks && item.panel && !isColumnPanel(item.panel)
      ? { ...item, panel: { ...item.panel, blocks: Object.fromEntries(Object.entries(blocks).map(([locale, list]) => [locale, currentBlocks(list, locale) as StoredBlock[]])) } }
      : item
  })

/** What a visitor may get of the blocks of each panel. A block whose module is off is left out, so that a panel with nothing else counts as empty. */
export async function readPublicMenuBlocks(ctx: QueryCtx, panels: readonly (readonly StoredBlock[])[], locale: string): Promise<(blocks: readonly StoredBlock[]) => StoredBlock[]> {
  const needsModule = panels.flat().some((block) => readBlockDefinition(block.type)?.requiresModule)
  const moduleAvailability = needsModule ? await readBlockModuleAvailability(ctx) : {}
  const isShown = (block: StoredBlock) => block.enabled && isKnown(block) && isBlockModuleRendered(readBlockDefinition(block.type), { moduleAvailability })
  return (blocks) => publicPart({ blocks: publicBlocks(blocks.filter(isShown), locale) as StoredBlock[] }).blocks
}
