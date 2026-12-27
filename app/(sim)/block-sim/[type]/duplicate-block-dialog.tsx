"use client"

import { useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import type { DuplicateResult } from "@/lib/blocks/authoring/duplicate"
import { noteNewBlock, tellBlockStates, useBlockStates } from "@/components/admin/blocks/block-states"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog"

export type DuplicateCapability = {
  type: string
  revision: string
  action: (name: string) => Promise<DuplicateResult>
}

const NOT_READY = "unconfirmed"

/** The block to copy is not ready: the sentence follows its state, and goes when the block is ready. */
function SourceState({ type, id }: { type: string; id: string }) {
  const t = useTranslations("blocks.ready")
  const { states, asked } = useBlockStates()
  const state = states[type]
  if (!asked || state === "ready") return null
  return <p id={id} role="alert" className="text-destructive">{t(state ?? "failed")}</p>
}

export function DuplicateBlockDialog({ capability, disabled }: {
  capability: DuplicateCapability
  disabled: boolean
}) {
  const t = useTranslations("blocks.catalog.duplicate")
  const router = useRouter()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState("")

  function fail(message: string) {
    submitting.current = false
    setBusy(false)
    setError(message)
    input.current?.focus()
  }

  async function submit() {
    if (submitting.current || disabled) return
    const name = input.current?.value.trim()
    if (!name) return fail(t("empty"))
    if (revision !== capability.revision) return fail(t("stale"))
    submitting.current = true
    setBusy(true)
    try {
      // The same type as the server makes of the name.
      noteNewBlock(name.toLowerCase().replace(/\s+/g, "-"))
      const result = await capability.action(name)
      if ("reason" in result) {
        noteNewBlock(null)
        return fail(result.reason === NOT_READY ? NOT_READY : t(result.reason, { type: capability.type, field: result.field ?? "" }))
      }
      tellBlockStates()
      router.push(`/admin/blocks/${result.type}?created=1`)
    } catch {
      fail(t("failed"))
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (submitting.current) return
      setOpen(next)
      setRevision(capability.revision)
      setError("")
    }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={disabled}>{t("trigger")}</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-6" onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}>
          <div className="grid gap-2">
            <label htmlFor={id} className="font-medium">{t("name")}</label>
            <Input id={id} ref={input} autoComplete="off" readOnly={busy}
              aria-invalid={!!error && error !== NOT_READY} aria-describedby={error ? id + "-error" : undefined}
              onChange={() => setError("")} />
            {error === NOT_READY ? <SourceState type={capability.type} id={id + "-error"} />
              : error && <p id={id + "-error"} role="alert" className="text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={busy || disabled}>{t("title")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
