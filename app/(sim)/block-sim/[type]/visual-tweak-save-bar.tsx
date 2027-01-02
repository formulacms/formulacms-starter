"use client"

import { useRef } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Redo2, Undo2 } from "lucide-react"
import { AmberNotice } from "@/components/admin/amber-notice"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { humanize } from "@/lib/humanize"
import type { TargetInfo } from "./block-preview"
import { DuplicateBlockDialog, type DuplicateCapability } from "./duplicate-block-dialog"
import type { SavedChange } from "./visible-change"
import { useVisualTweak } from "./visual-tweak-store"

export function VisualTweakSaveBar({ duplicate }: { duplicate?: DuplicateCapability } = {}) {
  const fr = useLocale() === "fr"
  const { editCount, typedPending, saving, blockedReason, save, discard, undo, redo, canUndo, canRedo, typography, mode } = useVisualTweak()
  const controls = useRef<HTMLDivElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)
  const dirty = editCount > 0
  // A typed, valid value in a spacing field commits when the mouse goes down on
  // Save. Enabled now, Save still gets its click.
  const canSave = dirty || Boolean(typedPending)
  const hasDraft = dirty || Object.values(typography ?? {}).some((edits) => Object.keys(edits ?? {}).length > 0)
  if (mode === "preview") return null
  return (
    <div ref={controls} className="flex shrink-0 items-center gap-1 [@media(max-width:760px)]:shrink [@media(max-width:760px)]:flex-wrap [@media(max-width:760px)]:gap-0.5 [@media(max-width:760px)]:[&>button]:px-1" aria-label={fr ? "Actions sur l’apparence" : "Appearance actions"}>
      <Button variant="ghost" size="icon-sm" className="[@media(max-width:760px)]:size-7" aria-label={fr ? "Annuler" : "Undo"} title={fr ? "Annuler (⌘Z)" : "Undo (⌘Z)"} disabled={saving || !canUndo} onClick={undo}>
        <Undo2 />
      </Button>
      <Button variant="ghost" size="icon-sm" className="[@media(max-width:760px)]:size-7" aria-label={fr ? "Rétablir" : "Redo"} title={fr ? "Rétablir (⇧⌘Z)" : "Redo (⇧⌘Z)"} disabled={saving || !canRedo} onClick={redo}>
        <Redo2 />
      </Button>
      {duplicate && <DuplicateBlockDialog capability={duplicate}
        disabled={hasDraft || !!typedPending || saving || !!blockedReason} />}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button ref={discardButton} variant="ghost" size="sm" className="px-2 [@media(max-width:760px)]:h-7" disabled={saving || !hasDraft}>
            {fr ? "Abandonner" : "Discard"}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent
          size="sm"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // Confirmed Discard disables its trigger. Keep keyboard focus in
            // the top bar; Cancel/Escape return to the still-enabled trigger.
            const trigger = discardButton.current
            if (trigger && !trigger.disabled) trigger.focus()
            else (controls.current?.closest('[role="toolbar"]') ?? controls.current)
              ?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{fr ? "Abandonner les modifications ?" : "Discard changes?"}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{fr ? "Annuler" : "Cancel"}</AlertDialogCancel>
            <AlertDialogAction onClick={discard}>{fr ? "Abandonner" : "Discard"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Button size="sm" className="px-2 [@media(max-width:760px)]:h-7" aria-label={fr ? "Enregistrer les modifications de l’apparence" : "Save appearance changes"} disabled={saving || !canSave || !!blockedReason} onClick={save}>
        {saving && <Loader2 className="animate-spin" />}{fr ? "Enregistrer" : "Save"}
      </Button>
    </div>
  )
}

export function SavedAppearanceUndo() {
  const fr = useLocale() === "fr"
  const { savedCheckpoint, saving, editCount, undoSaved } = useVisualTweak()
  if (!savedCheckpoint) return null
  // The file from before the Save has no place for a newer draft: save or discard that first.
  return <Button variant="outline" size="sm" className="h-auto w-full whitespace-normal text-left" disabled={saving || editCount > 0} onClick={undoSaved}>{fr ? "Annuler les modifications d’apparence enregistrées" : "Undo saved appearance changes"}</Button>
}

/** A saved change that the fresh picture does not show. It names its part only when another one is selected. */
function UnseenChange({ unseen, selected }: { unseen: SavedChange; selected?: TargetInfo | null }) {
  const t = useTranslations("blocks.parts")
  const { undoUnseen, targets, saving, editCount } = useVisualTweak()
  const target = targets.find((target) => (target.sourcePath ?? target.loc) === unseen.stablePath)
  const isSelected = !target || target.loc === selected?.loc || target.loc === selected?.textPart?.loc
  return (
    <div className="px-3 pb-2">
      <AmberNotice testId="unseen-change">
        {target?.component === "part" && !isSelected && `${humanize(target.tag.replaceAll(".", " "))}: `}{t("unseen")}{" "}
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-inherit underline" disabled={saving || editCount > 0} onClick={undoUnseen}>{t("undo")}</Button>
      </AmberNotice>
    </div>
  )
}

/** One announcement for the status and all failed changes; never in the bar. */
export function VisualTweakStatus({ selected }: { selected?: TargetInfo | null }) {
  const { unseen, mode } = useVisualTweak()
  return <><Status />{unseen && mode !== "preview" && <UnseenChange unseen={unseen} selected={selected} />}</>
}
function Status() {
  const { status, failures, mode } = useVisualTweak()
  if (mode === "preview" || (!status && !failures.length)) return null
  const reasons = [...new Set(failures.map((failure) => failure.reason))].filter((reason) => reason !== status?.message)
  const error = status?.kind === "error" || reasons.length > 0
  const shown = error || status?.shown
  return (
    <div role="status" aria-atomic="true" className={shown ? "flex min-w-0 flex-col gap-1 px-3 pb-2" : "sr-only"}>
      {status && <p className={status.kind === "error" ? "text-xs text-destructive [overflow-wrap:anywhere]" : status.shown ? "text-xs text-muted-foreground" : "sr-only"}>{status.message}</p>}
      {reasons.map((reason) => <p key={reason} className="text-xs text-destructive [overflow-wrap:anywhere]">{reason}</p>)}
    </div>
  )
}
