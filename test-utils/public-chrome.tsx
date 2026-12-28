import type { CanonicalResolvedNavItem, MenuCardsBySource } from "@/convex/lib/menu"
import type { PublicFooterProps, PublicHeaderProps } from "@/lib/menu/public-contract"
import { publicMenu } from "@/lib/menu/public-menu"
import { SiteFooter } from "@/lib/site/templates/footer"
import { SiteHeader as Header } from "@/lib/site/templates/header"

const home = (locale: string, defaultLocale: string) => (locale === defaultLocale ? "/" : `/${locale}`)

/** The header of the site with a menu as the database gives it, as the public layout draws it. */
export function SiteHeader({
  mainMenuItems,
  cardsBySource,
  ...props
}: Omit<PublicHeaderProps, "menu" | "homeHref"> & {
  mainMenuItems: CanonicalResolvedNavItem[]
  cardsBySource?: MenuCardsBySource
}) {
  return <Header {...props} homeHref={home(props.locale, props.defaultLocale)} menu={publicMenu(mainMenuItems, cardsBySource)} />
}

/** The footer of the site, in the same way. */
export function Footer({
  footerMenu,
  cardsBySource,
  defaultLocale,
  ...props
}: Omit<PublicFooterProps, "menu" | "homeHref"> & {
  footerMenu: { nav: CanonicalResolvedNavItem[] } | null
  cardsBySource?: MenuCardsBySource
  defaultLocale: string
}) {
  return <SiteFooter {...props} homeHref={home(props.locale, defaultLocale)} menu={publicMenu(footerMenu?.nav ?? [], cardsBySource)} />
}
