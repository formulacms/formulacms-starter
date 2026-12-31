import { notFound } from "next/navigation"
import { formatLocalDateTime } from "@/lib/i18n/local-date-format"
import { getFormatter, getLocale, getTranslations } from "next-intl/server"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { fetchAuthQuery } from "@/lib/auth/server"
import type { Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import {
  getContentTypeRenderer,
  type BlockBodyRendererProps,
  type PureFormRendererProps,
} from "@/components/content-types"
import { buildBlockRenderContext } from "@/lib/blocks/render-context"
import { holdBlocks } from "@/components/blocks/block-place.server"
import { applyFreshImageUrls, collectImageStorageIds } from "@/lib/blocks/media-urls"
import { readInIdGroups } from "@/lib/cms/batched-read"
import { fillPageLists } from "@/lib/cms/fill-page-lists"
import { currentPage, hasBlockBody } from "@/convex/lib/pages/blockBodyContent"
import { isRoutableContentType } from "@/convex/lib/contentTypes/routing"
import type { ContentType } from "@/convex/lib/contentTypes"

/**
 * ADR-0041 §5 — primary admin staged-preview affordance.
 *
 * Reuses the public renderer components with a staging-overlaid page as
 * the data source. Admin-only (gated by `cms.pages.getStagedPreviewById`
 * which requires the page's `update` permission). Never reads through the
 * public path, so the "public renderer never reads pageStaging" invariant
 * stays intact.
 *
 * Non-routable types render a message rather than the public renderer —
 * those pages have no public web presence.
 */

export const dynamic = "force-dynamic"

type PreviewProps = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ locale?: string }>
}

export default async function AdminPreviewPage({
  params,
  searchParams,
}: PreviewProps) {
  const [{ id }, sp, config, t] = await Promise.all([
    params,
    searchParams,
    fetchQuery(api.cms.settings.getSiteConfig, {}),
    getTranslations("editor.preview"),
  ])

  const preview = await fetchAuthQuery(api.cms.pages.getStagedPreviewById, {
    id: id as Id<"pages">,
  })
  if (!preview) notFound()

  const { stagingUpdatedAt } = preview
  const page = currentPage(preview.page)

  const requestedLocale =
    sp.locale && config.enabledLocales.includes(sp.locale)
      ? sp.locale
      : config.defaultLocale

  // The badge speaks for the language on screen: its own unpublished text or a
  // saved shared field that its live version lacks. Without the per-language
  // lists the page-wide flag stays.
  const hasStaging =
    preview.draftLocales && preview.sharedPendingLocales
      ? preview.draftLocales.includes(requestedLocale) ||
        preview.sharedPendingLocales.includes(requestedLocale)
      : preview.hasStaging

  if (!isRoutableContentType(page.pageType)) {
    return (
      <PreviewShell
        title={pickAnyTitle(page, t("untitled"))}
        hasStaging={hasStaging}
        stagingUpdatedAt={stagingUpdatedAt}
        locale={requestedLocale}
      >
        <PreviewNotice>{t("notRoutable")}</PreviewNotice>
      </PreviewShell>
    )
  }

  // Only a type with a block body has blocks.
  const contentByLocale:
    | Record<string, { title: string; blocks?: Block[] }>
    | undefined = page.content
  const localeContent = contentByLocale?.[requestedLocale]
  const content = localeContent ?? contentByLocale?.[config.defaultLocale]
  if (!content) {
    return (
      <PreviewShell
        title={pickAnyTitle(page, t("untitled"))}
        hasStaging={hasStaging}
        stagingUpdatedAt={stagingUpdatedAt}
        locale={requestedLocale}
      >
        <PreviewNotice>
          {t("noStagedContent", { locale: requestedLocale })}
        </PreviewNotice>
      </PreviewShell>
    )
  }
  const renderLocale = localeContent ? requestedLocale : config.defaultLocale
  // The date that visitors see in this language, not the latest publication in any.
  const publishedAt = await fetchAuthQuery(api.cms.pages.getFirstPublishedAt, {
    id: page._id,
    locale: renderLocale,
  })
  const dated = { ...page, publishedAt: publishedAt ?? undefined }

  // Resolve storageId → URL so image fields reflect fresh media. Same
  // shape as the public renderer's `refreshBlockImageUrls`.
  const rawBlocks = await fillPageLists(content.blocks ?? [], {
    locale: renderLocale,
    languageVersion: config.languageVersion,
    timeZone: config.timezone,
    fresh: true,
  })
  const shownContent = { ...content, blocks: rawBlocks }
  const storageIds = new Set<Id<"_storage">>()
  collectImageStorageIds(rawBlocks, storageIds)
  // A type with fields only has its pictures and links in its fields.
  const rawEntry = hasBlockBody(page)
    ? undefined
    : { ...dated, content: { [renderLocale]: content } }
  collectImageStorageIds(rawEntry, storageIds)
  const freshUrls =
    storageIds.size > 0
      ? await readInIdGroups([...storageIds], (group) =>
          fetchQuery(api.cms.media.getStorageUrls, { storageIds: group })
        )
      : ({} as Record<string, string | null>)
  const blocks = (
    Object.keys(freshUrls).length > 0
      ? applyFreshImageUrls(rawBlocks, freshUrls)
      : rawBlocks
  ) as Block[]

  const entry = applyFreshImageUrls(rawEntry, freshUrls) as typeof rawEntry

  const ctx = await buildBlockRenderContext({
    blocks,
    entry,
    renderLocale,
    presentationLocale: requestedLocale,
    defaultLocale: config.defaultLocale,
    timeZone: config.timezone,
    isPreview: true,
    languageVersion: config.languageVersion,
  })

  const renderer = getContentTypeRenderer(page.pageType as ContentType)
  if ((renderer.kind === "blockBody") !== hasBlockBody(page)) {
    return (
      <PreviewShell
        title={pickAnyTitle(page, t("untitled"))}
        hasStaging={hasStaging}
        stagingUpdatedAt={stagingUpdatedAt}
        locale={requestedLocale}
      >
        <PreviewNotice>{t("noRenderer")}</PreviewNotice>
      </PreviewShell>
    )
  }

  return (
    <PreviewShell
      title={content.title || pickAnyTitle(page, t("untitled"))}
      hasStaging={hasStaging}
      stagingUpdatedAt={stagingUpdatedAt}
      locale={requestedLocale}
    >
      {!localeContent && (
        <p className="px-6 py-2 text-sm text-muted-foreground">
          {t("fallbackContent", {
            requestedLocale,
            defaultLocale: config.defaultLocale,
          })}
        </p>
      )}
      {renderer.kind === "pureForm" ? (
        <renderer.Component
          page={entry as PureFormRendererProps["page"]}
          ctx={ctx}
          locale={requestedLocale}
          renderLocale={renderLocale}
          defaultLocale={config.defaultLocale}
        />
      ) : (
        <renderer.Component
          page={{ ...dated, content: { [renderLocale]: shownContent } } as BlockBodyRendererProps["page"]}
          content={shownContent as BlockBodyRendererProps["content"]}
          blocks={blocks}
          ctx={holdBlocks(ctx, renderer.Component, `/admin/pages/${page._id}/preview`, await getLocale())}
          locale={requestedLocale}
          renderLocale={renderLocale}
          defaultLocale={config.defaultLocale}
        />
      )}
    </PreviewShell>
  )
}

function pickAnyTitle(
  page: { content?: Record<string, { title?: string }> },
  untitled: string
): string {
  const first = Object.values(page.content ?? {})[0]
  return first?.title ?? untitled
}

async function PreviewShell({
  title,
  hasStaging,
  stagingUpdatedAt,
  locale,
  children,
}: {
  title: string
  hasStaging: boolean
  stagingUpdatedAt?: number
  locale: string
  children: React.ReactNode
}) {
  const [t, format] = await Promise.all([
    getTranslations("editor.preview"),
    getFormatter(),
  ])

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 border-b border-border bg-card px-4 py-2 text-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="font-semibold">{t("title")}</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">{title}</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {t("locale", { locale })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {hasStaging ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100">
                {t("unpublishedChanges")}
                {stagingUpdatedAt !== undefined
                  ? ` · ${t("edited", {
                      date: formatLocalDateTime(format, stagingUpdatedAt),
                    })}`
                  : ""}
              </span>
            ) : (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100">
                {t("showingLive")}
              </span>
            )}
          </div>
        </div>
      </header>
      <main>{children}</main>
    </div>
  )
}

function PreviewNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-sm text-muted-foreground">
      {children}
    </div>
  )
}
