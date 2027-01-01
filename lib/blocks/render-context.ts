import { readBlock } from "@/convex/lib/blocks/identity"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import type { Block } from "@/convex/lib/blocks"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { collectRelationIds } from "@/convex/lib/blocks/resolve"
import { collectTagIds } from "@/lib/content-types/tag-ids"
import { cachedCmsRead, CMS_TAGS } from "@/lib/cms/cache"
import { readInIdGroups } from "@/lib/cms/batched-read"
import { collectPageIds, type BlockRenderContext } from "@/lib/blocks/links"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"

/**
 * Assemble the {@link BlockRenderContext} for a published page's block set:
 * batch-resolve every internal-link target to a canonical localized path and
 * every relation to a depth-1 card, in the fewest queries (one per kind and
 * group of at most `ID_BATCH_MAX` ids, and none when a kind isn't referenced).
 * The public route just renders the result. Each public kind keeps one cache
 * entry for the whole page.
 *
 * `isPreview` switches relation-card resolution to include drafts and bypass the
 * Data Cache. Preview link paths also use fresh authenticated reads, including
 * readable draft targets. Public reads retain their version-pinned cache.
 * Public renders require the stable locale-prefixed publicPath; only previews may omit it.
 */
export async function buildBlockRenderContext(opts: {
  blocks: Block[]
  /** The entry of a content type with fields only: the links in its fields count too. */
  entry?: { pageType: string; content?: Record<string, object | undefined> }
  renderLocale: string
  presentationLocale?: string
  defaultLocale: string
  /** The stored time zone of the site (`getSiteConfig().timezone`). */
  timeZone?: string | null
  languageVersion: number
  /** The page that is drawn. A form on a public page needs it. */
  pageId?: string
} & (
  | { isPreview: true; publicPath?: string }
  // The public route can also enter Draft Mode; it always knows the address.
  | { isPreview: boolean; publicPath: string }
)): Promise<BlockRenderContext> {
  const { blocks, renderLocale, defaultLocale, isPreview, languageVersion } =
    opts

  if (!isPreview && !opts.publicPath)
    throw new Error("publicPath is required for a public block render.")

  // Batch-resolve internal-link targets to full localized paths so the block
  // renderers emit canonical hrefs directly (no 308 hop).
  const pageIds = collectPageIds([...blocks, opts.entry])
  const relationIds = collectRelationIds(blocks)
  const fetchPreviewQuery =
    isPreview && (pageIds.length > 0 || relationIds.length > 0)
      ? (await import("@/lib/auth/server")).fetchAuthQuery
      : null
  const pagePaths =
    pageIds.length > 0
      ? isPreview
        ? await readInIdGroups(pageIds, (ids) =>
            fetchPreviewQuery!(api.cms.pages.getLocalizedPathsByIds, {
              ids,
              locale: renderLocale,
              languageVersion,
            })
          )
        : await cachedCmsRead(
            () =>
              readInIdGroups(pageIds, (ids) =>
                fetchQuery(api.cms.pages.getLocalizedPathsByIds, {
                  ids,
                  locale: renderLocale,
                  languageVersion,
                })
              ),
            [
              "cms-link-paths",
              renderLocale,
              String(languageVersion),
              ...pageIds.toSorted(),
            ],
            {} as Record<string, string>,
            [CMS_TAGS.pages]
          )
      : {}

  const relationCards =
    relationIds.length > 0
      ? isPreview
        ? await readInIdGroups(relationIds, (ids) =>
            fetchPreviewQuery!(api.cms.pages.getRelationCardsByIds, {
              ids,
              locale: renderLocale,
              includeDrafts: true,
            })
          )
        : await cachedCmsRead(
            () =>
              readInIdGroups(relationIds, (ids) =>
                fetchQuery(api.cms.pages.getPublicRelationCardsByIds, {
                  ids,
                  locale: renderLocale,
                  languageVersion,
                })
              ),
            [
              "cms-relation-cards",
              renderLocale,
              String(languageVersion),
              ...relationIds.toSorted(),
            ],
            {} as Record<string, null>,
            [CMS_TAGS.pages]
          )
      : {}

  const tagIds = opts.entry ? collectTagIds(opts.entry.pageType, [opts.entry, opts.entry.content?.[renderLocale]]) : []
  const readTagNames = () => fetchQuery(api.cms.entryTags.publicNames, { tagIds, locale: renderLocale })
  const tagNames = tagIds.length === 0 ? undefined
    : isPreview ? await readTagNames()
    : await cachedCmsRead(readTagNames, ["cms-tag-names", renderLocale, ...tagIds], {} as Record<string, string>, [CMS_TAGS.pages])

  return {
    isPreview,
    ...(tagNames ? { tagNames } : {}),
    ...(blocks.some((block) => readBlockDefinition(readBlock(block).type)?.requiresModule)
      ? { moduleAvailability: isPreview
        ? await fetchQuery(api.cms.modules.publicBlockAvailability, {})
        : await cachedCmsRead(
          () => fetchQuery(api.cms.modules.publicBlockAvailability, {}),
          ["cms-block-module-availability"], {} as Record<string, boolean>, [CMS_TAGS.pages]
        ) }
      : {}),
    locale: renderLocale,
    presentationLocale: opts.presentationLocale ?? renderLocale,
    defaultLocale,
    timeZone: opts.timeZone,
    languageVersion,
    pagePaths,
    publicLinksOnly: !isPreview,
    ...(opts.publicPath !== undefined ? { publicPath: opts.publicPath } : {}),
    ...(opts.pageId !== undefined ? { pageId: opts.pageId } : {}),
    relationCards,
    presentationCatalog: await readBlockPresentationCatalog(),
  }
}
