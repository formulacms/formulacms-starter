import Link from "next/link"
import { notFound } from "next/navigation"
import { connection } from "next/server"
import { getLocale, getTranslations } from "next-intl/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { fetchAuthQuery } from "@/lib/auth/server"
import { Button } from "@/components/ui/button"
import { MarkReadButton } from "@/components/admin/submissions/mark-read-button"
import { LocalDateTime, NotificationActions, NotificationDetails } from "@/components/admin/submissions/notification-actions"
import { answerText, isAnswered } from "@/lib/forms/answers"

export const dynamic = "force-dynamic"

type Props = {
  params: Promise<{ id: string }>
}

export default async function SubmissionDetailPage({ params }: Props) {
  await connection()
  const modules = await fetchAuthQuery(api.cms.modules.effective, {})
  if (modules.modules.find((module) => module.id === "inbox")?.outcome !== "on") return null
  const { id } = await params
  const submission = await fetchAuthQuery(
    api.cms.formSubmissions.getForAdmin,
    { id: id as Id<"formSubmissions"> },
  )
  if (!submission) notFound()

  const [t, tMenu, locale] = await Promise.all([getTranslations("submissionsRoute"), getTranslations("menus.list.defaults.primary"), getLocale()])
  const sender = submission.senderEmail
  const unread = submission.readAt === undefined
  const words = { yes: t("detail.yes"), no: t("detail.no"), given: t("detail.agreed"), notGiven: t("detail.notAgreed") }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/admin/submissions"
            className="text-xs text-muted-foreground hover:underline"
          >
            ← {t("title")}
          </Link>
          <h1 className="mt-1 text-2xl font-semibold [overflow-wrap:anywhere]">
            {t("detail.formTitle", { form: submission.formName ?? t("filter.contactForm") })}
          </h1>
        </div>
        <div className="flex items-start gap-2">
          <MarkReadButton id={submission._id} read={!unread} />
          <NotificationActions submission={submission} detail />
        </div>
      </div>

      <div className="rounded-md border p-4 space-y-3">
        <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t("detail.from")}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {sender ? (
              <a
                href={`mailto:${sender}`}
                className="text-muted-foreground hover:underline"
              >
                {sender}
              </a>
            ) : <span className="text-muted-foreground">{t("noSender")}</span>}
          </dd>
          <dt className="text-muted-foreground">{t("detail.received")}</dt>
          <dd><LocalDateTime value={submission.createdAt} /></dd>
          <NotificationDetails submission={submission} />
          <dt className="text-muted-foreground">{t("detail.sourcePage")}</dt>
          <dd className="text-sm">
            {submission.fromMenu ? tMenu("name") : submission.page === null ? t("detail.pageDeleted") : submission.page ?? (
              <span className="text-muted-foreground">{t("detail.unknown")}</span>
            )}
          </dd>
          <dt className="text-muted-foreground">{t("detail.sourceLocale")}</dt>
          <dd className="text-sm">
            {submission.sourceLocale ?? (
              <span className="text-muted-foreground">{t("detail.unknown")}</span>
            )}
          </dd>
          {submission.userAgent && (
            <>
              <dt className="text-muted-foreground">{t("detail.userAgent")}</dt>
              <dd className="text-xs break-all text-muted-foreground">
                {submission.userAgent}
              </dd>
            </>
          )}
          {submission.ipHash && (
            <>
              <dt className="text-muted-foreground">{t("detail.ipHash")}</dt>
              <dd className="text-xs break-all text-muted-foreground font-mono">
                {submission.ipHash}
              </dd>
            </>
          )}
        </dl>
      </div>

      <div className="rounded-md border p-4">
        <h2 className="mb-3 text-sm font-medium text-muted-foreground">
          {t("detail.answers")}
        </h2>
        <dl className="space-y-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {submission.lines.map((line) => (
            <div key={line.name}>
              <dt className="font-medium">{line.label}</dt>
              <dd className={isAnswered(line) ? "whitespace-pre-wrap" : "text-muted-foreground"}>{answerText(line, locale, words) || t("detail.noAnswer")}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex justify-end">
        {sender ? (
          <Button asChild variant="outline" size="sm">
            <a href={`mailto:${sender}`}>{t("reply")}</a>
          </Button>
        ) : <p className="text-sm text-muted-foreground">{t("noReply")}</p>}
      </div>
    </div>
  )
}
