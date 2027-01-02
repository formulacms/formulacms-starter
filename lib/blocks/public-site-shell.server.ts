import { cache } from "react"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { cachedCmsRead, CMS_TAGS } from "@/lib/cms/cache"
import { readPreviewMenu } from "@/lib/cms/preview-menu"
import { readPublicMenu } from "@/lib/cms/public-menu"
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
    publicLocales: string[]
    languageVersion: number
    timezone?: string | null
  },
  isPagePreview = false
): Promise<{ header: PublicHeaderProps; footer: PublicFooterProps }> {
  // The languages that visitors can open; the preview of a hidden language shows
  // that language too, as the site will look once it is open.
  const languages = config.enabledLocales.filter(
    (code) => code === locale || config.publicLocales.includes(code)
  )
  const readMenu = isPagePreview ? readPreviewMenu : readPublicMenu
  const [mainMenu, branding, footerMenu, chrome, homes] = await Promise.all([
    readMenu("primary", locale, config.languageVersion),
    loadPublicBranding(),
    readMenu("footer", locale, config.languageVersion),
    cachedCmsRead(
      () => fetchQuery(api.cms.settings.getPublicChrome, {}),
      ["cms-chrome"],
      null,
      [CMS_TAGS.settings]
    ),
    // The switcher's links for visitors without JavaScript.
    languages.length > 1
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

  const { defaultLocale, languageVersion } = config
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
      enabledLocales: languages,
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
