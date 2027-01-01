import "server-only"
import { cache, type ReactNode } from "react"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { panelBlocks, type CanonicalResolvedNavItem } from "@/convex/lib/menu"
import { BlockList } from "@/components/blocks/block-list"
import { MenuBlocksPlace } from "@/components/public/behaviour/menu-blocks-place"
import { holdBlocks } from "@/components/blocks/block-place.server"
import { refreshBlockImageUrls } from "@/lib/blocks/media-urls"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { buildBlockRenderContext } from "@/lib/blocks/render-context"
import { readInIdGroups } from "@/lib/cms/batched-read"
import { cachedCmsRead, CMS_TAGS, isSiteLanguageVersionChanged } from "@/lib/cms/cache"
import { fillPageLists } from "@/lib/cms/fill-page-lists"

type Language = { defaultLocale: string; languageVersion: number; timezone?: string | null }

const readUrls = (ids: Id<"_storage">[]) =>
  readInIdGroups(ids, (group): Promise<Record<string, string | null>> =>
    fetchQuery(api.cms.media.getStorageUrls, { storageIds: group }))

const cachedUrls = cache((ids: Id<"_storage">[]) =>
  cachedCmsRead(() => readUrls(ids), ["cms-storage-urls", ...ids.map(String).toSorted()], {}, [CMS_TAGS.media]))

/**
 * The blocks of one panel, drawn by the renderers of a page. The public header and the preview of the menu editor both use it.
 * `menuItem`: the item of the menu whose panel holds them; a form names it when a visitor sends.
 * `sendsNothing`: the blocks are what visitors get, but a form in them is as in the preview of a page.
 */
export async function drawMenuBlocks(
  stored: readonly StoredBlock[],
  { locale, config, isPreview, menuItem, sendsNothing = false }: { locale: string; config: Language; isPreview: boolean; menuItem?: string; sendsNothing?: boolean }
): Promise<ReactNode> {
  const { defaultLocale, languageVersion, timezone: timeZone } = config
  const filled = await fillPageLists(stored as Block[], { locale, languageVersion, timeZone, fresh: isPreview })
  const blocks = await refreshBlockImageUrls(filled, isPreview ? readUrls : cachedUrls)
  const ctx = await buildBlockRenderContext({
    blocks, renderLocale: locale, defaultLocale, timeZone, languageVersion, isPreview, publicPath: `/${locale}`,
  })
  const held = holdBlocks({ ...ctx, menuItem }, undefined, "menu")
  return (
    <MenuBlocksPlace>
      <BlockList blocks={blocks} ctx={sendsNothing ? { ...held, isPreview: true } : held} outline={resolvePageOutline({ blocks, locale, mode: "section" })} />
    </MenuBlocksPlace>
  )
}

/** The drawn blocks of each panel of the header, by the id of its item. A failed read leaves out the blocks, never the page. */
export async function drawPublicMenuBlocks(
  nav: readonly CanonicalResolvedNavItem[],
  locale: string,
  config: Language,
  isPagePreview: boolean
): Promise<Record<string, ReactNode>> {
  const drawn = await Promise.all(nav.map(async (item) => {
    const blocks = panelBlocks(item.panel)
    if (!blocks?.length) return []
    try {
      return [[item.id, await drawMenuBlocks(blocks, { locale, config, isPreview: false, menuItem: item.id, sendsNothing: isPagePreview })] as const]
    } catch (error) {
      if (isSiteLanguageVersionChanged(error)) throw error
      console.error("The blocks of a menu panel are not shown, because they could not be read.", error)
      return []
    }
  }))
  return Object.fromEntries(drawn.flat())
}
