import { v } from "convex/values"
import { query, type MutationCtx, type QueryCtx } from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import { requireOperationAccess } from "../lib/access/policy"

export const PAGE_MENU_REFERENCE_LIMIT = 512

/** One bounded membership read shared by Trash, Archive and AI Dismiss. */
export async function readLivePageMenus(
  ctx: QueryCtx | MutationCtx,
  pageId: Id<"pages">
): Promise<{ menus: Doc<"menus">[]; truncated: boolean }> {
  const references = await ctx.db.query("menuReferences")
    .withIndex("by_target", (q) => q.eq("targetId", pageId))
    .take(PAGE_MENU_REFERENCE_LIMIT + 1)
  const ids = [...new Set(references.slice(0, PAGE_MENU_REFERENCE_LIMIT).map((row) => row.menuId))]
  const menus = (await Promise.all(ids.map((id) => ctx.db.get("menus", id))))
    .filter((menu): menu is Doc<"menus"> => menu !== null && menu.deletedAt === undefined)
    .sort((a, b) => a.slug.localeCompare(b.slug) || a._id.localeCompare(b._id))
  return { menus, truncated: references.length > PAGE_MENU_REFERENCE_LIMIT }
}

export const isPageInLiveMenu = query({
  args: { pageId: v.id("pages") },
  returns: v.boolean(),
  handler: async (ctx, { pageId }) => {
    await requireOperationAccess(ctx)
    const { menus, truncated } = await readLivePageMenus(ctx, pageId)
    // Fail closed at the supported-input boundary.
    return menus.length > 0 || truncated
  },
})

/** The live menus a page is linked from, by slug; the admin names them. */
export const listPageLiveMenus = query({
  args: { pageId: v.id("pages") },
  returns: v.object({ slugs: v.array(v.string()), truncated: v.boolean() }),
  handler: async (ctx, { pageId }) => {
    await requireOperationAccess(ctx)
    const { menus, truncated } = await readLivePageMenus(ctx, pageId)
    return { slugs: menus.map((menu) => menu.slug), truncated }
  },
})
