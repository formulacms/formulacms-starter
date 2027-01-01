"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { usePaginatedQuery, useQuery } from "convex/react"
import { Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import { useDebouncedValue } from "@/lib/use-debounced-value"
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
  const [chosenForm, setChosenForm] = useState("")
  const [search, setSearch] = useState("")
  const email = useDebouncedValue(search.trim(), 250)
  const forms = useQuery(api.cms.formSubmissions.listFormsForAdmin)
    ?.map(({ form, name, deleted }) => {
      const label = name ?? t("filter.contactForm")
      return { form, label: deleted ? t("filter.deletedForm", { name: label }) : label }
    })
    .sort((a, b) => a.label.localeCompare(b.label))
  // The last message of the chosen form can be deleted here or in another window.
  const form = !forms || forms.some((one) => one.form === chosenForm) ? chosenForm : ""
  const [resendGuards, setResendGuards] = useState<Record<string, SendAgainGuard | null>>({})
  const filterRef = useRef<HTMLSelectElement>(null)
  const paginated = usePaginatedQuery(
    api.cms.formSubmissions.listForAdminPaginated,
    { status, ...(form ? { form } : {}), ...(email ? { email } : {}) },
    { initialNumItems: 25 }
  )

  const isLoading = paginated.status === "LoadingFirstPage"
  const canLoadMore = paginated.status === "CanLoadMore"
  const isLoadingMore = paginated.status === "LoadingMore"
  const submissions = paginated.results

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search aria-hidden={true} className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.label")}
            className="w-full rounded-md border bg-background py-1.5 pr-3 pl-8 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
          />
        </div>
        <select
          value={form}
          aria-label={t("filter.formLabel")}
          onChange={(e) => setChosenForm(e.target.value)}
          className="max-w-full rounded-md border bg-background px-2.5 py-1.5 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
        >
          <option value="">{t("filter.allForms")}</option>
          {forms?.map((one) => <option key={one.form} value={one.form}>{one.label}</option>)}
        </select>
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
      ) : submissions.length === 0 && !canLoadMore && !isLoadingMore ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t(email ? "search.empty" : form ? "noMatch" : "empty")}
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
                const sent = { from: s.formName ?? t("filter.contactForm"), email: s.senderEmail ?? t("noSender"), text: preview(s.start) }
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
                        <span className="block min-w-0 [overflow-wrap:anywhere]">{sent.from}</span>
                        <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {sent.email}
                        </span>
                      </Link>
                      {/* Below `xl` the Date and Email columns hide; their facts stay here. */}
                      <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere] 2xl:hidden">{sent.text}</p>
                      <div className="mt-1 space-y-1 xl:hidden">
                        <span className="block text-xs text-muted-foreground">{date}</span>
                        {notifyStatus}
                      </div>
                    </td>
                    <td className="hidden px-3 py-2 align-top text-sm text-muted-foreground 2xl:table-cell">
                      {sent.text}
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
