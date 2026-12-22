"use client"

import { useLocale } from "next-intl"
import { useTransition } from "react"
import { Camera, Loader2 } from "lucide-react"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  SNAPSHOT_UPDATED_EVENT,
  type SnapshotUpdatedDetail,
} from "@/components/admin/blocks/block-sim-events"
import { captureBlockThumbnail } from "./actions"

export function SnapshotButton({
  type,
  iconOnly = false,
}: {
  type: string
  iconOnly?: boolean
}) {
  const fr = useLocale() === "fr"
  const [pending, startTransition] = useTransition()

  return (
    <Button
      type="button"
      variant={iconOnly ? "ghost" : "outline"}
      size={iconOnly ? "icon-sm" : "sm"}
      aria-label={pending ? (fr ? "Capture en cours" : "Capturing snapshot") : (fr ? "Prendre une capture" : "Take snapshot")}
      title={
        iconOnly ? undefined : pending ? (fr ? "Capture en cours" : "Capturing snapshot") : (fr ? "Prendre une capture" : "Take snapshot")
      }
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          const result = await captureBlockThumbnail(type)
          if (result.ok) {
            toast.success((fr ? "Captures ordinateur et mobile actualisées" : "Desktop and mobile snapshots updated"))
            window.dispatchEvent(
              new CustomEvent<SnapshotUpdatedDetail>(SNAPSHOT_UPDATED_EVENT, {
                detail: {
                  type,
                  before: result.before,
                  version: result.version,
                },
              })
            )
          } else {
            toast.error((fr ? "Échec de la capture" : "Snapshot failed"), { description: result.error })
          }
        })
      }}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <Camera className="size-4" />
      )}
      {!iconOnly && (pending ? (fr ? "Capture en cours…" : "Capturing\u2026") : (fr ? "Capture" : "Snapshot"))}
    </Button>
  )
}
