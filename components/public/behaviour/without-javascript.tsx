import type { HTMLAttributes, ReactNode } from "react"
import { MenuLabel } from "@/components/menu-icons"
import {
  listCards,
  panelSections,
  type PublicMenu,
  type PublicMenuLanguage,
  type PublicMenuTarget,
} from "@/lib/menu/public-contract"
import { menuAddress, MenuLink } from "./menu-link"

/**
 * What a visitor without JavaScript gets: submenus, the phone menu and the
 * language list open with JavaScript only. Put both parts in the header. The
 * browser shows them only when JavaScript is off.
 */

type PlainLink = { id: string; label: ReactNode; target?: PublicMenuTarget }

/** A placeholder ("#") leads nowhere, so it does not count as an address. */
function hasAddress(link: PlainLink): link is PlainLink & { target: PublicMenuTarget } {
  return link.target !== undefined && link.target.type !== "placeholder" && menuAddress(link.target).href !== null
}

/** The menu as one flat list: each entry with an address, and after it the links of its panel. */
function plainLinks({ items, cardsBySource }: PublicMenu) {
  return items
    .flatMap((item): PlainLink[] => [
      { id: item.id, label: <MenuLabel item={item} />, target: item.target },
      ...panelSections(item.panel).flatMap(({ section }): PlainLink[] => {
        if (section.kind === "linkGroup")
          return section.links.map((link) => ({ id: link.id, label: <MenuLabel item={link} />, target: link.target }))
        if (section.kind === "featured")
          return [
            { id: section.id, label: section.heading, target: section.target },
            { id: `${section.id}:link`, label: section.link?.label, target: section.link?.target },
          ]
        return [
          ...listCards(section, cardsBySource).map(({ pageId, title, href }) => ({
            id: `${section.id}:${pageId}`,
            label: title,
            target: href ? { type: "internal" as const, url: href } : undefined,
          })),
          { id: `${section.id}:seeAll`, label: section.seeAll?.label, target: section.seeAll?.target },
        ]
      }),
    ])
    .filter(hasAddress)
}

/** Every link of the menu, submenus included, as plain links. `linkProps` goes to each link. */
export function PlainMenuLinks({
  menu,
  linkProps,
  ...props
}: HTMLAttributes<HTMLElement> & { menu: PublicMenu; linkProps?: HTMLAttributes<HTMLElement> }) {
  const links = plainLinks(menu)
  if (links.length === 0) return null
  return (
    <noscript>
      <nav {...props}>
        {links.map(({ id, label, target }) => (
          <MenuLink key={id} {...linkProps} target={target}>
            {label}
          </MenuLink>
        ))}
      </nav>
    </noscript>
  )
}

/** The published Home of each other language as plain links. `linkProps` goes to each link. */
export function PlainLanguageLinks({
  locale: currentLocale,
  enabledLocales,
  homeLinks = [],
  linkProps,
  ...props
}: HTMLAttributes<HTMLElement> &
  Pick<PublicMenuLanguage, "locale" | "enabledLocales" | "homeLinks"> & { linkProps?: HTMLAttributes<HTMLElement> }) {
  const others = homeLinks.filter(({ locale }) => locale !== currentLocale && enabledLocales.includes(locale))
  if (others.length === 0) return null
  return (
    <noscript>
      <div {...props}>
        {others.map(({ locale, url }) => (
          <a key={locale} {...linkProps} href={url} hrefLang={locale} lang={locale}>
            {locale.toUpperCase()}
          </a>
        ))}
      </div>
    </noscript>
  )
}
