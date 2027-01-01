import type { ReactNode } from "react"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { decideMenu, ShownNavItem, ShownPanelSection, ShownTarget } from "@/lib/admin/menu/public-visibility"
import { dynamicListSourceKey } from "@/convex/lib/menu"

/**
 * What FormulaCMS gives to the header and the footer of a site (their tags,
 * order and classes). FormulaCMS decides what a visitor may see, which address
 * is safe and which language is shown; the header and the footer draw it. Each
 * type is derived from the code that makes the value.
 */

/** What `decideMenu` returns: `items`, only what a visitor may see, and `nodes`, the reason for each part of the menu. */
export type PublicMenuDecision = ReturnType<typeof decideMenu>
/** The published cards of the dynamic lists. The caller supplies them to `decideMenu`, which does not return them. */
export type PublicMenuCards = Parameters<typeof decideMenu>[1]
/** What a header or footer needs to draw a menu: the items that `decideMenu` returns and the cards that its caller supplied. */
export type PublicMenu = { items: PublicMenuItem[]; cardsBySource: PublicMenuCards }
/** In a panel, `blocks` is ready to draw: put it last, below the links. */
export type PublicMenuItem = ShownNavItem<ReactNode>
export type PublicMenuPanel = NonNullable<PublicMenuItem["panel"]>
export type PublicMenuSection = ShownPanelSection
/** A link of a group in a panel. */
export type PublicMenuLink = Extract<ShownPanelSection, { kind: "linkGroup" }>["links"][number]
export type PublicMenuTarget = ShownTarget

type SiteConfig = FunctionReturnType<typeof api.cms.settings.getSiteConfig>

/** The language of the page and the languages that a visitor can choose. */
export type PublicMenuLanguage = Pick<SiteConfig, "defaultLocale" | "enabledLocales" | "languageVersion"> & {
  locale: string
  /** The published Home of each language, for visitors without JavaScript. */
  homeLinks?: FunctionReturnType<typeof api.cms.pages.getPublicHomeLocaleAlternates>
}

/** What the settings query returns; a field without a value is not sent. */
export type PublicChrome = Partial<FunctionReturnType<typeof api.cms.settings.getPublicChrome>>

/** The props of `SiteHeader` (`site/header`). */
export type PublicHeaderProps = PublicMenuLanguage & {
  menu: PublicMenu
  /** The Home of the language of the page. */
  homeHref: string
  logoUrl: string | null
  siteName?: string
}

/** The props of `SiteFooter` (`site/footer`). */
export type PublicFooterProps = Pick<PublicHeaderProps, "menu" | "locale" | "homeHref" | "logoUrl"> & {
  chrome: PublicChrome | null
}

/** A panel has its sections in columns, or side by side in `sections`. */
export { isColumnPanel, panelSections } from "@/convex/lib/menu"

/** The published pages that a list in a panel shows. A card without `href` has no address to link to. */
export function listCards(
  section: Extract<PublicMenuSection, { kind: "dynamicList" }>,
  cardsBySource: PublicMenuCards
): PublicMenuCards[string] {
  return cardsBySource[dynamicListSourceKey(section.source)] ?? []
}

/**
 * The places that `SiteHeaderFit` measures to choose the full menu or the menu
 * button: the row, and in it the logo or site name and the controls. It finds
 * each of them by `data-header-fit` with this name, in any order. A header
 * without all three is not measured.
 */
export type HeaderMeasuredPlace = "row" | "name" | "controls"
