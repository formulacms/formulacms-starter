"use client"

import { useTranslations } from "next-intl"
import Link from "next/link"
import { ExternalLink } from "lucide-react"
import { useQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { Badge } from "@/components/ui/badge"

/** The live usage summary, exactly as the backend returns it. */
export type BlockLifecycleSummary = FunctionReturnType<
  typeof api.cms.blockLibrary.getBlockUsageSummary
>
type BlockUse = BlockLifecycleSummary["pages"][number]["uses"][number]
type BlockUseStatus = BlockUse["status"]

/** Pages in Trash or being erased carry the red badge. */
const TRASH_STATUSES: ReadonlySet<BlockUseStatus> = new Set([
  "in_trash",
  "being_erased",
])

/** One badge per distinct status; a switched-off language names its locale. */
function statusGroups(uses: BlockUse[]) {
  const groups = new Map<string, { status: BlockUseStatus; locale: string }>()
  for (const use of uses) {
    const key =
      use.status === "language_off" ? `${use.status}:${use.locale}` : use.status
    if (!groups.has(key))
      groups.set(key, { status: use.status, locale: use.locale })
  }
  return [...groups.values()]
}

/** The use of a block, live: a page that takes the block or lets it go shows at once.
 * An error is an answer here, so that a dialog can say it. */
export function useBlockUse(type: string) {
  const { use } = useQueries({
    use: { query: api.cms.blockLibrary.getBlockUsageSummary, args: { type } },
  }) as { use: BlockLifecycleSummary | Error | undefined }
  return use
}

/** The pages that use a block. `showStatus`: what holds the block on each page. */
export function BlockUsePages({
  id,
  summary,
  showStatus = true,
  onOpenPage,
}: {
  id?: string
  summary: BlockLifecycleSummary
  showStatus?: boolean
  onOpenPage?: () => void
}) {
  const t = useTranslations("blocks")
  const tRow = useTranslations("pages.list.rowStatus")
  const statusLabel: Record<BlockUseStatus, (locale: string) => string> = {
    draft: () => tRow("draft"),
    published: () => tRow("published"),
    published_version: () => t("lifecycle.useStatus.publishedVersion"),
    withdrawn: () => t("lifecycle.useStatus.withdrawn"),
    archived: () => tRow("archived"),
    in_trash: () => t("lifecycle.useStatus.inTrash"),
    being_erased: () => t("lifecycle.useStatus.beingErased"),
    language_off: (locale) =>
      t("lifecycle.useStatus.languageOff", { locale: locale.toUpperCase() }),
    ai_job_running: () => t("lifecycle.useStatus.aiJobRunning"),
    ai_suggestion: () => t("lifecycle.useStatus.aiSuggestion"),
    ai_section_open: () => t("lifecycle.useStatus.aiSectionOpen"),
  }

  return (
    <>
      <ul id={id} className="space-y-2">
        {summary.pages.map((page) => (
          <li key={page.pageId}>
            <Link
              href={`/admin/pages/${page.pageId}`}
              onClick={onOpenPage}
              className="block rounded-lg border p-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {page.title}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {page.slug || t("lifecycle.noSlug")}
                  </p>
                </div>
                <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
              </div>
              <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                {/* Status labels say how to clear a use; a system
                    block is never deleted, so its rows carry none
                    (picture 7). */}
                {showStatus &&
                  statusGroups(page.uses).map(
                    ({ status, locale }) => (
                      <Badge
                        key={`${status}:${locale}`}
                        variant={
                          TRASH_STATUSES.has(status)
                            ? "destructive"
                            : "outline"
                        }
                        className="h-auto shrink whitespace-normal"
                      >
                        {statusLabel[status](locale)}
                      </Badge>
                    )
                  )}
                <span>
                  {t("lifecycle.uses", { count: page.count })} ·{" "}
                  {page.locales
                    .map((locale) => locale.toUpperCase())
                    .join(", ")}
                </span>
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {summary.pageCount > summary.pages.length && (
        <p className="text-xs text-muted-foreground">
          {t("lifecycle.morePages", {
            count: summary.pageCount - summary.pages.length,
          })}
        </p>
      )}
    </>
  )
}
