import type { MutationCtx, QueryCtx } from "../../_generated/server"
import type { Doc, Id } from "../../_generated/dataModel"
import { collectDocumentReferences, collectPublicationPageLinks } from "../documentReferences"
import type { StoredBlock } from "../blocks/keptFields"
import { menuNodeSegment, panelBlocks, walkCanonicalMenuTargets, type MenuReferenceTarget, type NavItem } from "../menu"

/** Each item that holds blocks, with its blocks for each language. */
export const itemsWithBlocks = (nav: readonly NavItem[]) =>
  nav.flatMap((item) => {
    const blocks = panelBlocks(item.panel)
    return blocks ? [{ item, blocks }] : []
  })

/** The blocks of one panel as the body of a page, for the readers of links and images that pages have. */
export const panelPage = (blocks: Readonly<Record<string, readonly StoredBlock[]>>) =>
  ({ pageType: "page", content: Object.fromEntries(Object.entries(blocks).map(([locale, list]) => [locale, { blocks: list }])) }) as unknown as Doc<"pages">

/** Every page that a menu names: its links, and the links and relations in the blocks of each language. */
export function menuPageReferences(ctx: QueryCtx, nav: readonly NavItem[]): MenuReferenceTarget[] {
  return [
    ...walkCanonicalMenuTargets(nav),
    ...itemsWithBlocks(nav).flatMap(({ item, blocks }) => {
      const page = panelPage(blocks)
      return [...collectPublicationPageLinks(page), ...collectDocumentReferences(page)].flatMap(({ targetId, path }) => {
        // A link in a text holds its page as plain text, so it can be no id.
        const id = ctx.db.normalizeId("pages", targetId)
        return id ? [{ targetId: id, path: `nav/${menuNodeSegment(item.id)}/panel/${path}` }] : []
      })
    }),
  ]
}

/** The language of a reference in a block. A link of the menu itself stands in every language. */
export const referenceLocale = (path: string) => /\/panel\/content\.([^.]+)\.blocks/.exec(path)?.[1]

function referenceKey(targetId: Id<"pages">, path: string): string {
  return `${targetId}\0${path}`
}

export type MenuReferenceRefreshResult = {
  inserted: number
  deleted: number
}

async function reconcileMenuReferences(
  ctx: MutationCtx,
  menuId: Id<"menus">,
  targets: readonly MenuReferenceTarget[]
): Promise<MenuReferenceRefreshResult> {
  const existing = await ctx.db
    .query("menuReferences")
    .withIndex("by_menu", (q) => q.eq("menuId", menuId))
    .collect()
  const expectedKeys = new Set(
    targets.map((target) => referenceKey(target.targetId, target.path))
  )
  const existingKeys = new Set<string>()
  let deleted = 0
  const stableExisting = [...existing].sort(
    (a, b) => a._creationTime - b._creationTime || a._id.localeCompare(b._id)
  )
  for (const row of stableExisting) {
    const key = referenceKey(row.targetId, row.path)
    if (!expectedKeys.has(key) || existingKeys.has(key)) {
      await ctx.db.delete("menuReferences", row._id)
      deleted += 1
      continue
    }
    existingKeys.add(key)
  }
  const now = Date.now()
  let inserted = 0
  for (const target of targets) {
    const key = referenceKey(target.targetId, target.path)
    if (existingKeys.has(key)) continue
    await ctx.db.insert("menuReferences", {
      menuId,
      targetId: target.targetId,
      path: target.path,
      updatedAt: now,
    })
    inserted += 1
    existingKeys.add(key)
  }
  return { inserted, deleted }
}

export async function refreshMenuReferences(
  ctx: MutationCtx,
  menu: Pick<Doc<"menus">, "_id" | "nav" | "deletedAt">
): Promise<MenuReferenceRefreshResult> {
  const targets =
    menu.deletedAt === undefined ? menuPageReferences(ctx, menu.nav) : []
  return await reconcileMenuReferences(ctx, menu._id, targets)
}

export async function clearMenuReferences(
  ctx: MutationCtx,
  menuId: Id<"menus">
): Promise<MenuReferenceRefreshResult> {
  return await reconcileMenuReferences(ctx, menuId, [])
}
