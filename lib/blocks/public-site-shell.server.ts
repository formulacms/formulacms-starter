import { cache } from "react"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { cachedCmsRead, CMS_TAGS } from "@/lib/cms/cache"
import {
  collectDynamicListSources,
  dynamicListSourceKey,
  type MenuCardsBySource,
} from "@/convex/lib/menu"
import type {
  PublicFooterProps,
  PublicHeaderProps,
} from "@/lib/menu/public-contract"
import { publicMenu } from "@/lib/menu/public-menu"
import { drawPublicMenuBlocks } from "./menu-blocks.server"

/** Optional branding is shared by the public head, shell and page metadata. */
export const loadPublicBranding = cache(() =>
  cachedCmsRead(
    () => fetchQuery(api.cms.settings.getBrandingUrls, {}),
    ["cms-branding"],
    null,
    [CMS_TAGS.settings]
  ).catch(() => null)
)

/** What the header and the footer of the site show, on the public layout and in the private editor frame. In a preview of a page they show the same, and a form in the menu sends nothing. */
export async function loadPublicSiteShell(
  locale: string,
  config: {
    defaultLocale: string
    enabledLocales: string[]
    languageVersion: number
    timezone?: string | null
  },
  isPagePreview = false
): Promise<{ header: PublicHeaderProps; footer: PublicFooterProps }> {
  const [mainMenu, branding, footerMenu, chrome, homes] = await Promise.all([
    cachedCmsRead(
      () =>
        fetchQuery(api.cms.menus.getWithResolvedLinks, {
          slug: "primary",
          locale,
          languageVersion: config.languageVersion,
        }),
      ["cms-menu", "primary", locale, String(config.languageVersion)],
      null,
      [CMS_TAGS.menus]
    ),
    loadPublicBranding(),
    cachedCmsRead(
      () =>
        fetchQuery(api.cms.menus.getWithResolvedLinks, {
          slug: "footer",
          locale,
          languageVersion: config.languageVersion,
        }),
      ["cms-menu", "footer", locale, String(config.languageVersion)],
      null,
      [CMS_TAGS.menus]
    ),
    cachedCmsRead(
      () => fetchQuery(api.cms.settings.getPublicChrome, {}),
      ["cms-chrome"],
      null,
      [CMS_TAGS.settings]
    ),
    // The switcher's links for visitors without JavaScript.
    config.enabledLocales.length > 1
      ? cachedCmsRead(
          () =>
            fetchQuery(api.cms.pages.getPublicHomeLocaleAlternates, {
              languageVersion: config.languageVersion,
            }),
          ["cms-home-alternates", String(config.languageVersion)],
          [],
          [CMS_TAGS.pages]
        )
      : [],
  ])

  const dynamicSources = collectDynamicListSources(
    mainMenu?.nav ?? [],
    footerMenu?.nav ?? []
  )
  const dynamicEntries = await Promise.all(
    dynamicSources.map(async (source) => {
      const cards = await cachedCmsRead(
        () =>
          fetchQuery(api.cms.pages.listRecentPublicRelationCards, {
            pageType: source.pageType,
            limit: source.limit,
            locale,
            languageVersion: config.languageVersion,
          }),
        [
          "cms-recent",
          source.pageType,
          String(source.limit),
          locale,
          String(config.languageVersion),
        ],
        [],
        [CMS_TAGS.pages]
      )
      return [dynamicListSourceKey(source), cards] as const
    })
  )
  const cardsBySource = Object.fromEntries(dynamicEntries) as MenuCardsBySource
  const menuBlocks = await drawPublicMenuBlocks(mainMenu?.nav ?? [], locale, config, isPagePreview)

  const { defaultLocale, enabledLocales, languageVersion } = config
  const shared = {
    locale,
    homeHref: defaultLocale === locale ? "/" : `/${locale}`,
    logoUrl: branding?.logo ?? null,
  }

  return {
    header: {
      ...shared,
      menu: publicMenu(mainMenu?.nav ?? [], cardsBySource, menuBlocks),
      siteName: chrome?.siteName,
      defaultLocale,
      enabledLocales,
      languageVersion,
      homeLinks: homes,
    },
    footer: {
      ...shared,
      menu: publicMenu(footerMenu?.nav ?? [], cardsBySource),
      chrome,
    },
  }
}
