import {
  decideMenu,
  type ShownNavItem,
  type ShownTarget,
} from "@/lib/admin/menu/public-visibility"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { opensInNewTab } from "@/lib/menu/link-target"
import { safeMenuHref } from "@/lib/navigation/safe-href"
import type { CSSProperties, ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { MainNav } from "@/components/public/navigation/main-nav"
import { LocaleSwitcher } from "@/components/public/navigation/locale-switcher"
import { MobileNav } from "@/components/public/mobile-nav"
import { SiteHeaderFit } from "@/components/public/site-header-fit"
import { HeaderAuthControls } from "@/components/public/header-auth-controls"
import { MenuLabel } from "@/components/menu-icons"
import {
  dynamicListSourceKey,
  panelSections,
  type CanonicalResolvedNavItem,
  type MenuCardsBySource,
} from "@/convex/lib/menu"

interface SiteHeaderProps {
  logoUrl: string | null
  siteName?: string
  mainMenuItems: CanonicalResolvedNavItem[]
  locale: string
  defaultLocale: string
  enabledLocales: string[]
  languageVersion: number
  /** The published Home of each language, for visitors without JavaScript. */
  homeLinks?: { locale: string; url: string }[]
  cardsBySource?: MenuCardsBySource
}

type PlainLink = { id: string; label: ReactNode; target?: ShownTarget }

/** A placeholder ("#") leads nowhere, so it does not count as an address. */
function hasAddress(
  link: PlainLink
): link is PlainLink & { target: ShownTarget } {
  return (
    link.target !== undefined &&
    link.target.type !== "placeholder" &&
    safeMenuHref(link.target) !== null
  )
}

/**
 * The main menu as one flat list, for visitors without JavaScript: each
 * top-level item, or the links of its panel when the item has no address.
 */
function plainMenuLinks(
  items: ShownNavItem[],
  cardsBySource: MenuCardsBySource
) {
  return items.flatMap((item) => {
    const own: PlainLink = {
      id: item.id,
      label: <MenuLabel item={item} />,
      target: item.target,
    }
    if (hasAddress(own)) return [own]
    return panelSections(item.panel)
      .flatMap(({ section }): PlainLink[] => {
        if (section.kind === "linkGroup")
          return section.links.map((link) => ({
            id: link.id,
            label: <MenuLabel item={link} />,
            target: link.target,
          }))
        if (section.kind === "featured")
          return [
            { id: section.id, label: section.heading, target: section.target },
            {
              id: `${section.id}:link`,
              label: section.link?.label,
              target: section.link?.target,
            },
          ]
        const cards = cardsBySource[dynamicListSourceKey(section.source)] ?? []
        return [
          ...cards.map((card) => ({
            id: `${section.id}:${card.pageId}`,
            label: card.title,
            target: { type: "internal" as const, url: card.href ?? "" },
          })),
          {
            id: `${section.id}:seeAll`,
            label: section.seeAll?.label,
            target: section.seeAll?.target,
          },
        ]
      })
      .filter(hasAddress)
  })
}

/**
 * B903: the width of the longest word of a text name, in units of its font
 * size, a little more than measured in the site font at this weight. Below
 * `sm` the name's size is the free width (`--site-name-room`) divided by this,
 * from 12 to 16 px, so an ordinary word stays whole.
 */
export function longestWordWidth(siteName: string): number {
  // A line may also break after a hyphen.
  const words = siteName.split(/\s+|(?<=-)/).map((word) =>
    [...word].reduce((width, letter) => {
      if (/[MWmwŒÆœæ]/.test(letter)) return width + 1.02
      if (/[fijlrtI'’.]/.test(letter)) return width + 0.42
      return width + (/[\p{Lu}\d]/u.test(letter) ? 0.77 : 0.64)
    }, 0)
  )
  return Number(Math.max(1, ...words).toFixed(2))
}

/**
 * The free width for a text name in the top row below `sm`: the header's own
 * width (so without a scroll bar) less the row's padding, its gaps, the menu
 * button and, with several languages, the language button ("PT-BR" is wider).
 */
function siteNameRoom(locale: string, languageCount: number): string {
  const taken = languageCount < 2 ? 6.75 : locale.length > 2 ? 13.25 : 11.75
  return `calc(100cqi - ${taken}rem)`
}

export function SiteHeader({
  logoUrl,
  siteName,
  mainMenuItems: rawMainMenuItems,
  locale,
  defaultLocale,
  enabledLocales,
  languageVersion,
  homeLinks = [],
  cardsBySource = {},
}: SiteHeaderProps) {
  const mainMenuItems = decideMenu(rawMainMenuItems, cardsBySource).items
  const plainLinks = plainMenuLinks(mainMenuItems, cardsBySource)
  const messages = getPublicMessages(locale).chrome
  const homeHref = defaultLocale === locale ? "/" : `/${locale}`

  const logoSlot = (
    <Link
      href={homeHref}
      aria-label={siteName ?? messages.homeLabel}
      // B903: an image logo keeps its size; a text name may wrap. From `lg` it
      // starts at its longest word and takes the free room up to one line, so a
      // full row first wraps it, then cuts the account name.
      className={
        logoUrl
          ? "shrink-0"
          : "min-w-0 lg:max-w-max lg:min-w-min lg:grow-9999 lg:basis-[min-content]"
      }
    >
      {logoUrl ? (
        <Image
          src={logoUrl}
          alt={siteName ?? messages.siteLogo}
          width={120}
          height={32}
          className="h-8 w-[120px] max-w-none object-contain object-left"
          preload
        />
      ) : (
        // Beside the full menu a word never breaks, and the name is smaller on
        // small laptops.
        <span
          className="text-[length:clamp(0.75rem,calc(var(--site-name-room)/var(--site-name-word)),1rem)]/tight font-semibold wrap-anywhere text-on-surface sm:text-heading lg:not-in-data-menu-button:block lg:not-in-data-menu-button:wrap-normal lg:max-xl:not-in-data-menu-button:text-base/tight"
          style={
            {
              "--site-name-word": longestWordWidth(siteName ?? ""),
            } as CSSProperties
          }
        >
          {siteName ?? ""}
        </span>
      )}
    </Link>
  )

  return (
    // From `lg` it shows the full menu or the menu button. Until that is
    // decided, only the logo or name shows and the page cannot slide.
    <SiteHeaderFit
      className="border-b border-border bg-surface data-menu-measure:**:transition-none max-sm:@container lg:not-noscript:data-menu-undecided:overflow-x-clip"
      style={
        {
          "--site-name-room": siteNameRoom(locale, enabledLocales.length),
        } as CSSProperties
      }
    >
      {/* B903: from `xl` the row starts at the content's left edge and is as wide
          as its narrowest content: at least up to the content's right edge, at
          most up to the window's edge. So a full row uses the empty side margin
          before it gives way to the menu button. */}
      <div className="mx-auto flex max-w-content items-center justify-between gap-6 px-6 py-6 xl:ms-[max(0px,50%-var(--container-content)/2)] xl:w-min xl:max-w-[min(100%,50%+var(--container-content)/2)] xl:min-w-[calc(min(100%,var(--container-content))-1.5rem)] xl:pe-0">
        {/* Logo */}
        {logoSlot}

        {/* Desktop nav. Without JavaScript its entries may use more lines. */}
        <div className="hidden lg:flex-1 lg:items-center lg:gap-6 lg:not-in-data-menu-button:flex lg:not-noscript:in-data-menu-undecided:invisible noscript:basis-auto">
          {rawMainMenuItems.length > 0 && (
            <MainNav items={mainMenuItems} cardsBySource={cardsBySource} />
          )}
        </div>

        {/* Right side: locale switcher + mobile toggle. From `lg` it gives way
            before the site name; only the account name in it can shrink. */}
        <div className="flex min-h-9 shrink-0 items-center justify-end gap-stack lg:shrink-9999 lg:not-noscript:in-data-menu-undecided:invisible noscript:shrink lg:[&>button]:shrink-0">
          <div className="hidden lg:not-in-data-menu-button:block">
            <HeaderAuthControls />
          </div>
          <LocaleSwitcher
            currentLocale={locale}
            enabledLocales={enabledLocales}
            defaultLocale={defaultLocale}
            languageVersion={languageVersion}
            homeLinks={homeLinks}
          />
          <div className="lg:not-in-data-menu-button:hidden noscript:hidden">
            <MobileNav
              items={mainMenuItems}
              logoSlot={logoSlot}
              cardsBySource={cardsBySource}
            />
          </div>
        </div>
      </div>
      {/* B903: the phone menu needs JavaScript. Without it, these plain links
          are the main menu below 1024 px. */}
      {plainLinks.length > 0 && (
        <noscript>
          <nav
            aria-label={messages.mainNavigation}
            className="mx-auto flex max-w-content flex-wrap gap-x-6 px-6 pb-6 lg:hidden"
          >
            {plainLinks.map(({ id, label, target }) => (
              <a
                key={id}
                href={target.url}
                className="min-w-0 py-2 text-sm font-medium break-words hover:underline"
                {...(opensInNewTab(target)
                  ? { target: "_blank", rel: "noopener noreferrer" }
                  : {})}
              >
                {label}
              </a>
            ))}
          </nav>
        </noscript>
      )}
    </SiteHeaderFit>
  )
}
