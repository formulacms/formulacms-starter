import type { ReactNode } from "react"
import { isColumnPanel, type CanonicalResolvedNavItem, type MenuCardsBySource } from "@/convex/lib/menu"
import { decideMenu } from "@/lib/admin/menu/public-visibility"
import { safeHref } from "@/lib/navigation/safe-href"
import type { PublicMenu, PublicMenuItem } from "./public-contract"

/**
 * What the header or the footer of the site draws: only what a visitor may see, and only cards with a safe address as links.
 * `drawn` holds the drawn blocks by the id of their item. The stored blocks, with the settings of their lists, stay on the server.
 */
export function publicMenu(
  nav: CanonicalResolvedNavItem[],
  cards: MenuCardsBySource = {},
  drawn: Record<string, ReactNode> = {}
): PublicMenu {
  return {
    items: decideMenu(nav, cards).items.map((item): PublicMenuItem => {
      const { panel } = item
      return panel && !isColumnPanel(panel) && item.id in drawn ? { ...item, panel: { ...panel, blocks: drawn[item.id] } } : item
    }),
    cardsBySource: Object.fromEntries(
      Object.entries(cards).map(([source, list]) => [
        source,
        list.map(({ href, ...card }) => (href && safeHref(href) ? { ...card, href } : card)),
      ])
    ),
  }
}
