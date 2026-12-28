import { getPublicMessages } from "@/lib/i18n/public-messages"
import type { CSSProperties } from "react"
import Image from "next/image"
import Link from "next/link"
import { SiteHeaderFit } from "@/components/public/behaviour/site-header-fit"
import { PlainMenuLinks } from "@/components/public/behaviour/without-javascript"
import { cn } from "@/lib/utils"
import type { PublicHeaderProps } from "@/lib/menu/public-contract"
import { HeaderAuthControls } from "./account-buttons"
import { LocaleSwitcher } from "./language-switcher"
import { MainNav } from "./main-menu"
import { MobileNav } from "./phone-menu"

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

/**
 * The header of every public page. It renders on the server.
 *
 * An error in `SiteHeader` itself leaves only the place of the header empty, but an error in a component
 * inside it, while the server renders, stops `next build` or answers a page made per request with status 500.
 */
export function SiteHeader({
  menu,
  homeHref,
  logoUrl,
  siteName,
  locale,
  defaultLocale,
  enabledLocales,
  languageVersion,
  homeLinks = [],
}: PublicHeaderProps) {
  const messages = getPublicMessages(locale).chrome

  const logoSlot = (
    <Link
      href={homeHref}
      data-header-fit="name"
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
      <div
        className="mx-auto flex max-w-content items-center justify-between gap-6 px-6 py-6 xl:ms-[max(0px,50%-var(--container-content)/2)] xl:w-min xl:max-w-[min(100%,50%+var(--container-content)/2)] xl:min-w-[calc(min(100%,var(--container-content))-1.5rem)] xl:pe-0"
        data-header-fit="row"
      >
        {/* Logo */}
        {logoSlot}

        {/* Desktop nav. Without JavaScript its entries may use more lines. */}
        <div className="hidden lg:flex-1 lg:items-center lg:gap-6 lg:not-in-data-menu-button:flex lg:not-noscript:in-data-menu-undecided:invisible noscript:basis-auto">
          {menu.items.length > 0 && <MainNav {...menu} />}
        </div>

        {/* Right side: locale switcher + mobile toggle. From `lg` it gives way
            before the site name; only the account name in it can shrink. */}
        <div
          className="flex min-h-9 shrink-0 items-center justify-end gap-stack lg:shrink-9999 lg:not-noscript:in-data-menu-undecided:invisible noscript:shrink lg:[&>button]:shrink-0"
          data-header-fit="controls"
        >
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
            <MobileNav {...menu} logoSlot={logoSlot} />
          </div>
        </div>
      </div>
      {/* B903, B921: the phone menu and the submenus need JavaScript. Without it,
          these plain links are the main menu below 1024 px, and at every width
          when the menu has submenus. */}
      <PlainMenuLinks
        menu={menu}
        aria-label={messages.mainNavigation}
        className={cn(
          "mx-auto flex max-w-content flex-wrap gap-x-6 px-6 pb-6",
          !menu.items.some(({ panel }) => panel) && "lg:hidden"
        )}
        linkProps={{
          className:
            "min-w-0 py-2 text-sm font-medium break-words hover:underline",
        }}
      />
    </SiteHeaderFit>
  )
}
