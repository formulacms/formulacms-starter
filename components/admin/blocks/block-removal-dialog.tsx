"use client"

import { useId } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { BlockUsePages, useBlockUse, whereUsed } from "@/components/admin/blocks/block-use-pages"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** Back to the "..." menu of the card, or to Delete of an archived card. */
export function focusBlockActions(event: Event, type: string) {
  const target = document.querySelector<HTMLElement>(`[data-block-actions="${CSS.escape(type)}"]`)
  if (!target) return
  event.preventDefault()
  target.focus()
}

/** The one question before Archive or Delete. While a page or a menu uses the block it shows
 * them and refuses; the server checks the same again. */
export function BlockRemovalDialog({
  action,
  type,
  label,
  isPending,
  onConfirm,
  onClose,
}: {
  action: "archive" | "delete"
  type: string
  label: string
  isPending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const t = useTranslations("blocks.lifecycle")
  const tCommon = useTranslations("common")
  const id = useId()
  const use = useBlockUse(type)
  const summary = use instanceof Error ? undefined : use
  const pages = summary && summary.pages.length + summary.menus.length > 0 ? summary : null
  const unused = !!summary?.complete && summary.usageCount === 0
  const refusal =
    use instanceof Error
      ? t("unavailable")
      : pages
        ? t("removeFirst", { where: whereUsed(pages) })
        : summary && !unused
          ? t("usageCheckUnfinished")
          : null
  const description =
    refusal ?? (unused && action === "delete" ? t("deleteDescription") : null)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isPending) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-sm"
        {...(description ? {} : { "aria-describedby": undefined })}
        onCloseAutoFocus={(event) => focusBlockActions(event, type)}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {action === "archive" ? t("archiveTitle", { label }) : t("deleteTitle", { label, type })}
          </DialogTitle>
          {description && (
            <DialogDescription>
              <span id={`${id}-reason`}>{description}</span>
            </DialogDescription>
          )}
        </DialogHeader>
        {pages && (
          <div className="-m-1 -mt-3 max-h-[50dvh] min-w-0 space-y-2 overflow-y-auto p-1">
            <BlockUsePages id={`${id}-pages`} summary={pages} onOpenPage={onClose} />
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            variant={action === "delete" ? "destructive" : "default"}
            onClick={onConfirm}
            disabled={!unused || isPending}
            aria-describedby={refusal ? [`${id}-reason`, ...(pages ? [`${id}-pages`] : [])].join(" ") : undefined}
          >
            {isPending && <Loader2 className="size-4 animate-spin" />}
            {action === "archive" ? t("archive") : t("deleteConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
