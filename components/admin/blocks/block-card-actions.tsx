"use client"

import { useTranslations } from "next-intl"
import { useRef, useState } from "react"
import {
  Archive,
  ArchiveRestore,
  Check,
  Loader2,
  MoreHorizontal,
  Pencil,
  Ship,
  Trash2,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { renewLogin } from "@/lib/auth/renew-login"
import { toast } from "@/lib/toast"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import {
  renameBlockAction,
  setBlockArchivedAction,
  setStarterShippedAction,
} from "@/app/(core)/admin/(authenticated)/blocks/actions"
import { BlockRemovalDialog } from "@/components/admin/blocks/block-removal-dialog"
import { usePrompt } from "@/components/providers/confirm-provider"
import { useBlockDeletion } from "@/components/providers/deletion-overlay-provider"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * Rename, Archive, Restore and Delete of one block; only the block list has them.
 * The pages that use the block are read when a dialog opens, not for each card.
 */
export function BlockCardActions({
  type,
  label,
  archived,
  canManage,
  canDelete,
  canShip,
  shipped,
}: {
  type: string
  label: string
  archived: boolean
  canManage: boolean
  /** Only a block of the site owner: a block of FormulaCMS is never deleted. */
  canDelete: boolean
  /** Engine-only: the ship-list resolves *and* this is a local dev server. */
  canShip: boolean
  shipped: boolean
}) {
  const t = useTranslations("blocks.lifecycle")
  const tBlocks = useTranslations("blocks")
  const caughtError = useCaughtError()
  const router = useRouter()
  const prompt = usePrompt()
  const { startDeletion } = useBlockDeletion()
  const menuRef = useRef<HTMLButtonElement>(null)
  const [removal, setRemoval] = useState<"archive" | "delete" | null>(null)
  const [pendingAction, setPendingAction] = useState<
    "rename" | "archive" | "ship" | null
  >(null)
  const isPending = pendingAction !== null

  if (!canManage && !canShip) return null

  async function setArchived(next: boolean) {
    setPendingAction("archive")
    // react-doctor-disable-next-line react-hooks-js/todo -- React Compiler 1.0 cannot lower try/finally here; the finalizer is required to clear pending state on every outcome.
    try {
      await renewLogin()
      const { status } = await setBlockArchivedAction({ type, archived: next })
      // A page took the block in the meantime: the dialog stays and shows it.
      if (status === "blocked") return
      setRemoval(null)
      toast.success(
        next ? t("archivedToast", { label }) : t("restored", { label })
      )
      router.refresh()
    } catch (error) {
      setRemoval(null)
      toast.error(caughtError(error, t("updateFailed")))
    } finally {
      setPendingAction(null)
    }
  }

  async function rename() {
    const nextLabel = await prompt({
      title: t("renameTitle"),
      label: t("name"),
      defaultValue: label,
      confirmText: t("rename"),
      returnFocusTo: menuRef.current ?? undefined,
    })
    if (!nextLabel || nextLabel === label) return

    setPendingAction("rename")
    // react-doctor-disable-next-line react-hooks-js/todo -- React Compiler 1.0 cannot lower try/finally here; the finalizer is required to clear pending state on every outcome.
    try {
      const result = await renameBlockAction({ type, label: nextLabel })
      if ("status" in result) {
        toast.error(`${tBlocks("admission.rename")} ${tBlocks(`admission.${result.cause}`)}`)
        return
      }
      toast.success(t("renamed", { label: result.label }))
      router.refresh()
    } catch (error) {
      toast.error(caughtError(error, t("renameFailed")))
    } finally {
      setPendingAction(null)
    }
  }

  // Reversible selection, not a destructive change — no confirmation step.
  async function toggleShipped() {
    setPendingAction("ship")
    // react-doctor-disable-next-line react-hooks-js/todo -- React Compiler 1.0 cannot lower try/finally here; the finalizer is required to clear pending state on every outcome.
    try {
      await setStarterShippedAction({ type, shipped: !shipped })
      toast.success(
        shipped ? t("removedStarter", { label }) : t("willShip", { label })
      )
      router.refresh()
    } catch (error) {
      toast.error(caughtError(error, t("shipFailed")))
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <>
      {canManage && archived && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void setArchived(false)}
          disabled={isPending}
          title={t("restoreCatalogHint")}
        >
          {pendingAction === "archive" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ArchiveRestore className="size-4" />
          )}
          {t("restore")}
        </Button>
      )}
      {canManage && archived && canDelete && (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          data-block-actions={type}
          onClick={() => setRemoval("delete")}
          disabled={isPending}
        >
          <Trash2 className="size-4" />
          {t("delete")}
        </Button>
      )}

      {canShip && (
        <Button
          type="button"
          size="sm"
          variant={shipped ? "secondary" : "outline"}
          onClick={() => void toggleShipped()}
          disabled={isPending}
          title={shipped ? t("stopShipCatalogHint") : t("shipCatalogHint")}
        >
          {pendingAction === "ship" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : shipped ? (
            <Check className="size-4" />
          ) : (
            <Ship className="size-4" />
          )}
          {shipped ? t("removeStarter") : t("ship")}
        </Button>
      )}

      {canManage && !archived && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              ref={menuRef}
              type="button"
              data-block-actions={type}
              className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus:ring-1 focus:ring-ring focus:outline-none"
              aria-label={t("actionsFor", { label })}
            >
              {pendingAction === "rename" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <MoreHorizontal className="size-4" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={isPending} onSelect={() => void rename()}>
              <Pencil className="mr-2 size-4" />
              {t("rename")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={isPending} onSelect={() => setRemoval("archive")}>
              <Archive className="mr-2 size-4" />
              {t("archive")}
            </DropdownMenuItem>
            {canDelete && (
              <DropdownMenuItem
                variant="destructive"
                disabled={isPending}
                onSelect={() => setRemoval("delete")}
              >
                <Trash2 className="mr-2 size-4" />
                {t("delete")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {removal && (
        <BlockRemovalDialog
          action={removal}
          type={type}
          label={label}
          isPending={isPending}
          onClose={() => setRemoval(null)}
          onConfirm={() => {
            if (removal === "archive") return void setArchived(true)
            setRemoval(null)
            startDeletion({ type, label })
          }}
        />
      )}
    </>
  )
}
