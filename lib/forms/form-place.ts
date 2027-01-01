import type { BlockRenderContext } from "@/lib/blocks/links"
import { getPublicMessages } from "@/lib/i18n/public-messages"

/** Only the page of a visitor sends. Every preview draws the same form and never sends it. */
export const sendsForms = (ctx: BlockRenderContext) => ctx.publicLinksOnly === true && !ctx.isPreview && !ctx.previewKitBlock

/** Where the form of a block stands, on a public page or in the main menu, and the words of its visitors. */
export function formPlace(id: string, ctx: BlockRenderContext) {
  if (!ctx.publicPath || !(ctx.pageId || ctx.menuItem)) throw new Error("publicPath and pageId (or menuItem) are required for a form on a public page.")
  return { id, address: `${ctx.publicPath}#${id}`, pageId: ctx.pageId, menuItem: ctx.menuItem, locale: ctx.locale, words: getPublicMessages(ctx.locale).form }
}
