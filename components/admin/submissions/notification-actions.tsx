"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react"
import { useMutation, useQuery } from "convex/react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { toast } from "@/lib/toast"
import { api } from "@/convex/_generated/api"
import type { Doc } from "@/convex/_generated/dataModel"
import { CONTACT_RESEND_COOLDOWN_MS, notificationStatusKey, notSentReasonKey } from "@/lib/forms/not-sent-reason"

type Submission = Pick<Doc<"formSubmissions">,
  "_id" | "notifyStatus" | "notifyError" | "notifyResendCount">

export type SendAgainGuard = Readonly<{ targetCount: number; releaseAt: number }>

const subscribeNever = () => () => {}

/** The server cannot know the viewer's time zone, so the browser writes the time after hydration. */
export function LocalDateTime({ value }: { value: number }) {
  const locale = useLocale()
  const browser = useSyncExternalStore(subscribeNever, () => true, () => false)
  return <time dateTime={new Date(value).toISOString()}>
    {browser ? new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) : null}
  </time>
}

/** Delivery completes after the server page rendered; keep its existing fields live. */
export function NotificationDetails({ submission }: {
  submission: Submission & Pick<Doc<"formSubmissions">, "notifyAttempts" | "notifiedAt">
}) {
  const t = useTranslations("submissionsRoute")
  const owner = useQuery(api.cms.owner.getOwnerSession)
  const live = useQuery(api.cms.formSubmissions.getForAdmin, owner ? { id: submission._id } : "skip")
  const row = live ?? submission
  const reason = notSentReasonKey(row)
  return <>
    <dt className="text-muted-foreground">{t("detail.status")}</dt>
    <dd className="space-y-1">
      <Badge variant={row.notifyStatus === "sent" ? "secondary" : "outline"}>{t(`status.${notificationStatusKey(row)}`)}</Badge>
      {reason && <p className="text-sm">{t(`reason.${reason}`)}</p>}
    </dd>
    <dt className="text-muted-foreground">{t("detail.attempts")}</dt>
    <dd className="text-sm">{row.notifyAttempts}</dd>
    {row.notifiedAt && <>
      <dt className="text-muted-foreground">{t("detail.notifiedAt")}</dt>
      <dd><LocalDateTime value={row.notifiedAt} /></dd>
    </>}
  </>
}

/** List rows are reactive already; the server-rendered detail subscribes here. */
export function NotificationActions({ submission, detail = false, onDeleted, resendGuard, onResendGuardChange }: {
  submission: Submission
  detail?: boolean
  onDeleted?: () => void
  resendGuard?: SendAgainGuard | null
  onResendGuardChange?: (guard: SendAgainGuard | null) => void
}) {
  const t = useTranslations("submissionsRoute")
  const router = useRouter()
  const owner = useQuery(api.cms.owner.getOwnerSession)
  const live = useQuery(api.cms.formSubmissions.getForAdmin,
    detail && owner ? { id: submission._id } : "skip")
  const sendAgain = useMutation(api.cms.formSubmissions.sendAgain)
  const remove = useMutation(api.cms.formSubmissions.remove)
  const locked = useRef(false)
  const deleting = useRef(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState("")
  const [localGuard, setLocalGuard] = useState<SendAgainGuard | null>(null)
  const [releasedGuard, setReleasedGuard] = useState<SendAgainGuard | null>(null)
  const guard = resendGuard === undefined ? localGuard : resendGuard
  const row = live ?? submission
  const count = row.notifyResendCount ?? 0
  const canSendAgain = row.notifyStatus === "failed" || row.notifyStatus === "rate_limited"
  const resendBlocked = guard !== null && (count < guard.targetCount || releasedGuard !== guard)

  useEffect(() => {
    if (!guard || !Number.isFinite(guard.releaseAt)) return
    const timer = setTimeout(() => setReleasedGuard(guard), Math.max(0, guard.releaseAt - Date.now()))
    return () => clearTimeout(timer)
  }, [guard])

  function holdResend(next: SendAgainGuard | null) {
    if (onResendGuardChange) onResendGuardChange(next)
    else setLocalGuard(next)
  }

  async function resend(event: MouseEvent<HTMLButtonElement>) {
    if (locked.current || resendBlocked || event.detail > 1) return
    locked.current = true
    // Capture the queued generation before awaiting. The list owns this guard
    // above filtered rows, so pending/failed churn cannot discard it on remount.
    const targetCount = count + 1
    holdResend({ targetCount, releaseAt: Number.POSITIVE_INFINITY })
    setPending(true)
    setNotice("")
    try {
      const result = await sendAgain({ id: row._id, expectedResendCount: count })
      if (result.status === "queued") {
        holdResend({ targetCount, releaseAt: Date.now() + CONTACT_RESEND_COOLDOWN_MS })
        setNotice(t("actions.queued"))
        if (detail) router.refresh()
      } else {
        holdResend(null)
        const key = result.reason === "pending" ? "pending"
          : result.reason === "stale" ? "stale"
          : result.reason === "already_sent" ? "alreadySent"
          : result.reason === "not_found" ? "missing" : null
        setNotice(key ? t(`actions.${key}`) : t(`reason.${notSentReasonKey({ notifyStatus: "failed", notifyError: result.reason })!}`))
      }
    } catch {
      holdResend(null)
      setNotice(t("actions.sendFailed"))
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  async function deleteMessage() {
    if (locked.current) return
    locked.current = true
    deleting.current = true
    setPending(true)
    setDeleteError("")
    try {
      await remove({ id: row._id })
      toast.success(t("actions.deleted"))
      setDeleteOpen(false)
      if (detail) router.replace("/admin/submissions")
    } catch {
      deleting.current = false
      setDeleteError(t("actions.deleteFailed"))
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  if (!owner || (detail && live === null)) return null
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
      {canSendAgain && (
        <Button type="button" variant="ghost" size="icon-sm" disabled={pending || resendBlocked}
          aria-label={t("actions.sendAgain")} title={t("actions.sendAgain")} onClick={resend}>
          <RotateCcw aria-hidden={true} />
        </Button>
      )}
      <AlertDialog open={deleteOpen} onOpenChange={(open) => {
        if (!locked.current) { setDeleteError(""); setDeleteOpen(open) }
      }}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" disabled={pending}
            aria-label={t("actions.delete")} title={t("actions.delete")}>
            <Trash2 aria-hidden={true} />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent onCloseAutoFocus={(event) => {
          if (deleting.current) { event.preventDefault(); onDeleted?.() }
        }} onEscapeKeyDown={(event) => { if (pending) event.preventDefault() }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("actions.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("actions.deleteDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={pending}
              onClick={(event) => { event.preventDefault(); void deleteMessage() }}>
              <Trash2 aria-hidden={true} />{t("actions.deleteConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
      {notice && <p role="status" className="text-xs">{notice}</p>}
    </div>
  )
}
