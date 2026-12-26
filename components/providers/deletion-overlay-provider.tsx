"use client"

import { createContext, use, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useConvex } from "convex/react"
import { useTranslations } from "next-intl"
import { Check, CircleAlert, Loader2 } from "lucide-react"
import {
  deleteBlockAction,
  type DeleteBlockResult,
} from "@/app/(core)/admin/(authenticated)/blocks/actions"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { renewLogin } from "@/lib/auth/renew-login"
import { useCaughtError } from "@/lib/i18n/use-caught-error"

type DeleteBlocker = Extract<DeleteBlockResult, { status: "blocked" }>

type DeletionState =
  | { status: "idle" }
  | { status: "deleting"; label: string }
  | { status: "blocked"; label: string; blocker: DeleteBlocker }
  | { status: "done"; label: string }
  | { status: "error"; label: string; message: string }

/** Back to Delete, or to the card of the block when Delete is off now. The ids are
 * in block-lifecycle-panel.tsx. */
function focusBlockCard(event: Event) {
  const target =
    document.querySelector<HTMLElement>('#block-delete:not([aria-disabled="true"])') ??
    document.getElementById("block-lifecycle")
  if (!target) return
  event.preventDefault()
  target.focus()
}

const DeletionContext = createContext<{
  startDeletion: (params: { type: string; label: string }) => void
} | null>(null)

export function DeletionOverlayProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [state, setState] = useState<DeletionState>({ status: "idle" })
  const t = useTranslations("inventory")
  const caughtError = useCaughtError()
  const router = useRouter()
  const convex = useConvex()

  // Reads the uses on the block page again. Without a connection the admin would
  // go to the sign-in page, and the dialog with it.
  function readPageAgain() {
    if (convex.connectionState().isWebSocketConnected) router.refresh()
  }

  useEffect(() => {
    if (state.status !== "deleting") return
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [state.status])

  const doneLabel = state.status === "done" ? state.label : null

  useEffect(() => {
    if (!doneLabel) return
    const timeout = setTimeout(() => {
      // Hard navigation so the browser waits for the dev server to finish
      // recompiling after file deletions instead of serving stale RSC cache.
      window.location.replace("/admin/blocks")
    }, 800)
    return () => clearTimeout(timeout)
  }, [doneLabel])

  async function startDeletion({
    type,
    label,
  }: {
    type: string
    label: string
  }) {
    setState({ status: "deleting", label })

    try {
      await renewLogin()
      const result = await deleteBlockAction({ type })
      if (result.status === "blocked") {
        setState({ status: "blocked", label, blocker: result })
        if (result.reason !== "signed_out") readPageAgain()
        return
      }
      setState({ status: "done", label })
    } catch (error) {
      setState({
        status: "error",
        label,
        message: caughtError(error, t("trash.deleteFailed")),
      })
      readPageAgain()
    }
  }

  const isOpen = state.status !== "idle"
  const isError = state.status === "error"
  const canDismiss = isError || state.status === "blocked"

  return (
    <DeletionContext.Provider value={{ startDeletion }}>
      {children}
      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open && canDismiss) setState({ status: "idle" })
        }}
      >
        {isOpen && (
          <DialogContent
            showCloseButton={false}
            className="sm:max-w-sm"
            onCloseAutoFocus={focusBlockCard}
            onEscapeKeyDown={(e) => {
              if (!canDismiss) e.preventDefault()
            }}
            onInteractOutside={(e) => {
              if (!canDismiss) e.preventDefault()
            }}
            onPointerDownOutside={(e) => {
              if (!canDismiss) e.preventDefault()
            }}
          >
            {state.status === "deleting" && (
              <DeletingContent label={state.label} />
            )}
            {state.status === "blocked" && (
              <BlockedContent
                label={state.label}
                blocker={state.blocker}
                onClose={() => setState({ status: "idle" })}
              />
            )}
            {state.status === "done" && <DoneContent label={state.label} />}
            {state.status === "error" && (
              <ErrorContent
                label={state.label}
                message={state.message}
                onClose={() => setState({ status: "idle" })}
              />
            )}
          </DialogContent>
        )}
      </Dialog>
    </DeletionContext.Provider>
  )
}

function DeletingContent({ label }: { label: string }) {
  const t = useTranslations("blocks.lifecycle.deleteDialog")
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("deleting", { label })}</DialogTitle>
        <DialogDescription>{t("wait")}</DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-2.5 text-sm font-medium">
        <Loader2 className="size-4 animate-spin" />
        {t("checking")}
      </div>
    </>
  )
}

function BlockedContent({
  label,
  blocker,
  onClose,
}: {
  label: string
  blocker: DeleteBlocker
  onClose: () => void
}) {
  const t = useTranslations("blocks.lifecycle")
  const tInventory = useTranslations("inventory")
  const tWrite = useTranslations("blocks.write")
  // An unfinished usage check is never shown as a list of uses to remove.
  const incomplete =
    blocker.reason === "incomplete" ||
    (blocker.reason === "in_use" && !blocker.complete)
  const description = incomplete
    ? t("deleteBlocked.incomplete")
    : blocker.reason === "system"
      ? t("deleteBlocked.system")
      : blocker.reason === "referenced" || blocker.reason === "in_use"
        ? t("deleteBlocked.referenced")
        : blocker.reason === "code"
          ? t(`deleteBlocked.${blocker.files.length > 1 ? "inFiles" : blocker.files.length === 1 ? "inFile" : "otherError"}`,
              { file: blocker.files[0] ?? "", others: blocker.files.length - 1 })
          : blocker.reason === "signed_out"
            ? tInventory("contentTypes.lifecycle.permissionTitle")
            : blocker.reason === "active"
              ? t("deleteDialog.archiveFirst")
              : blocker.reason === "kept"
                ? tWrite("pending", { block: label })
                : blocker.reason === "failed"
                  ? tInventory("trash.deleteFailed")
                  : t(`deleteBlocked.${blocker.reason}`)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("deleteDialog.cannotDelete", { label })}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
      </DialogHeader>
      {blocker.reason === "in_use" && !incomplete && (
        <div className="space-y-3 text-sm">
          <ul className="space-y-2">
            {blocker.pages.slice(0, 5).map((page) => (
              <li key={page.pageId}>
                <Link
                  href={`/admin/pages/${page.pageId}`}
                  className="block rounded-md border p-2.5 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <div className="font-medium">
                    {page.title}
                    {page.deleted ? ` · ${t("useStatus.inTrash")}` : ""}
                  </div>
                  <div className="text-muted-foreground">
                    {t("uses", { count: page.count })} ·{" "}
                    {page.locales
                      .map((locale) => locale.toUpperCase())
                      .join(", ")}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {blocker.pageCount > blocker.pages.slice(0, 5).length && (
            <p className="text-muted-foreground">
              {t("morePages", { count: blocker.pageCount - blocker.pages.slice(0, 5).length })}
            </p>
          )}
        </div>
      )}
      <CloseFooter onClose={onClose} />
    </>
  )
}

function CloseFooter({ onClose }: { onClose: () => void }) {
  const t = useTranslations("accessibility")
  return (
    <DialogFooter>
      <Button variant="outline" onClick={onClose}>
        {t("close")}
      </Button>
    </DialogFooter>
  )
}

function DoneContent({ label }: { label: string }) {
  const t = useTranslations("blocks.lifecycle.deleteDialog")
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <Check className="size-5 text-green-600" />
        {t("deleted", { label })}
      </DialogTitle>
      <DialogDescription>{t("redirecting")}</DialogDescription>
    </DialogHeader>
  )
}

function ErrorContent({
  label,
  message,
  onClose,
}: {
  label: string
  message: string
  onClose: () => void
}) {
  const t = useTranslations("blocks.lifecycle.deleteDialog")
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CircleAlert className="size-5 text-destructive" />
          {t("cannotDelete", { label })}
        </DialogTitle>
        <DialogDescription>{message}</DialogDescription>
      </DialogHeader>
      <CloseFooter onClose={onClose} />
    </>
  )
}

export function useBlockDeletion() {
  const ctx = use(DeletionContext)
  if (!ctx)
    throw new Error(
      "useBlockDeletion must be used within DeletionOverlayProvider"
    )
  return ctx
}
