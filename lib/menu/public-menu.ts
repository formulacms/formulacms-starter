import type { CanonicalResolvedNavItem, MenuCardsBySource } from "@/convex/lib/menu"
import { decideMenu } from "@/lib/admin/menu/public-visibility"
import { safeHref } from "@/lib/navigation/safe-href"
import type { PublicMenu } from "./public-contract"

/** What the header or the footer of the site draws: only what a visitor may see, and only cards with a safe address as links. */
export function publicMenu(nav: CanonicalResolvedNavItem[], cards: MenuCardsBySource = {}): PublicMenu {
  return {
    items: decideMenu(nav, cards).items,
    cardsBySource: Object.fromEntries(
      Object.entries(cards).map(([source, list]) => [
        source,
        list.map(({ href, ...card }) => (href && safeHref(href) ? { ...card, href } : card)),
      ])
    ),
  }
}
