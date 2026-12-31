import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import type { BlockStructure } from "@/convex/lib/blocks/identity"
import { fillLists, listReads } from "@/lib/blocks/fill-lists"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { CMS_TAGS, requiredCmsRead } from "./cache"

/**
 * The blocks of a page with the posts in their lists, for the drawing only. A
 * failed read fails the page: "No content yet." must never stand for an outage.
 * `fresh` is for a preview, which reads past the cache of the public pages.
 */
export async function fillPageLists<B extends BlockStructure>(
  blocks: readonly B[],
  { locale, languageVersion, timeZone, fresh }: { locale: string; languageVersion: number; timeZone?: string | null; fresh: boolean }
): Promise<B[]> {
  const pages = await Promise.all(
    listReads(blocks).map(async ({ key, setting }) => {
      const read = () => fetchQuery(api.cms.listRows.postsForList, { setting, locale, languageVersion })
      return [key, await (fresh ? read() : requiredCmsRead(read, ["cms-list-posts", key, locale, String(languageVersion)], [CMS_TAGS.pages]))] as const
    })
  )
  return fillLists(blocks, Object.fromEntries(pages), { noContent: getPublicMessages(locale).chrome.noContent, locale, timeZone })
}
