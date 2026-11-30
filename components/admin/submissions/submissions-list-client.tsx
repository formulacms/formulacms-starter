"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { usePaginatedQuery } from "convex/react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import { LocalDateTime, NotificationActions, type SendAgainGuard } from "./notification-actions"
import { notificationStatusKey, notSentReasonKey } from "@/lib/forms/not-sent-reason"

const STATUSES = ["all", "unread", "failed"] as const
type StatusFilter = (typeof STATUSES)[number]

/** Neutral variants only: every status badge keeps text contrast above 4.5:1. */
function StatusChip({ submission }: { submission: Parameters<typeof notificationStatusKey>[0] }) {
  const t = useTranslations("submissionsRoute.status")
  return <Badge variant={submission.notifyStatus === "sent" ? "secondary" : "outline"}>{t(notificationStatusKey(submission))}</Badge>
}

function preview(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim()
  return cleaned.length > 80 ? `${cleaned.slice(0, 80)}…` : cleaned
}

export function SubmissionsListClient() {
  const t = useTranslations("submissionsRoute")
  const [status, setStatus] = useState<StatusFilter>("all")
  const [resendGuards, setResendGuards] = useState<Record<string, SendAgainGuard | null>>({})
  const filterRef = useRef<HTMLSelectElement>(null)
  const paginated = usePaginatedQuery(
    api.cms.formSubmissions.listForAdminPaginated,
    { status },
    { initialNumItems: 25 }
  )

  const isLoading = paginated.status === "LoadingFirstPage"
  const canLoadMore = paginated.status === "CanLoadMore"
  const isLoadingMore = paginated.status === "LoadingMore"
  const submissions = paginated.results

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <select
          ref={filterRef}
          value={status}
          aria-label={t("filter.label")}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          className="rounded-md border bg-background px-2.5 py-1.5 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`filter.${s}`)}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t("loading")}
        </div>
      ) : submissions.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t("empty")}
        </div>
      ) : (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Named scroll region needs keyboard focus for horizontal scrolling.
        <div role="region" aria-label={t("title")} tabIndex={0}
          className="overflow-x-auto rounded-md border focus-visible:outline-2 focus-visible:outline-ring"
        >
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="hidden px-3 py-2 text-left font-medium xl:table-cell">{t("columns.date")}</th>
                <th className="px-3 py-2 text-left font-medium">{t("columns.from")}</th>
                <th className="hidden px-3 py-2 text-left font-medium 2xl:table-cell">{t("columns.message")}</th>
                <th className="hidden px-3 py-2 text-left font-medium xl:table-cell">{t("columns.status")}</th>
                <th className="px-3 py-2 text-left font-medium">{t("columns.read")}</th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((s) => {
                const unread = s.readAt === undefined
                const date = (
                  <Link href={`/admin/submissions/${s._id}`} className="hover:underline">
                    <LocalDateTime value={s.createdAt} />
                  </Link>
                )
                const notifyStatus = (
                  <>
                    <StatusChip submission={s} />
                    {notSentReasonKey(s) && (
                      <p className="mt-1 text-xs">{t(`reason.${notSentReasonKey(s)!}`)}</p>
                    )}
                  </>
                )
                return (
                  <tr
                    key={s._id}
                    className={`border-b last:border-b-0 ${unread ? "font-medium" : ""}`}
                  >
                    <td className="hidden px-3 py-2 align-top whitespace-nowrap text-xs text-muted-foreground xl:table-cell">
                      {date}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <Link
                        href={`/admin/submissions/${s._id}`}
                        className="hover:underline"
                      >
                        <span className="block min-w-0 [overflow-wrap:anywhere]">{s.payload.name}</span>
                        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {s.payload.email}
                        </span>
                      </Link>
                      {/* Below `xl` the Date and Email columns hide; their facts stay here. */}
                      <div className="mt-1 space-y-1 xl:hidden">
                        <span className="block text-xs text-muted-foreground">{date}</span>
                        {notifyStatus}
                      </div>
                    </td>
                    <td className="hidden px-3 py-2 align-top text-sm text-muted-foreground 2xl:table-cell">
                      {preview(s.payload.message)}
                    </td>
                    <td className="hidden px-3 py-2 align-top xl:table-cell">
                      {notifyStatus}
                    </td>
                    <td className="px-3 py-2 align-top">
                      {unread ? (
                        <Badge>{t("new")}</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("read")}
                        </span>
                      )}
                      <NotificationActions submission={s} onDeleted={() => filterRef.current?.focus()}
                        resendGuard={resendGuards[s._id] ?? null}
                        onResendGuardChange={(guard) => setResendGuards((current) => ({ ...current, [s._id]: guard }))} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {canLoadMore && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => paginated.loadMore(25)}
            disabled={isLoadingMore}
          >
            {isLoadingMore ? t("loading") : t("loadMore")}
          </Button>
        </div>
      )}
    </div>
  )
}
