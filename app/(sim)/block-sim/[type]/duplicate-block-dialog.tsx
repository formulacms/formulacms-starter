"use client"

import { useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import type { DuplicateResult } from "@/lib/blocks/authoring/duplicate"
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
      const result = await capability.action(name)
      if ("reason" in result) {
        fail(t(result.reason, { type: capability.type, field: result.field ?? "" }))
        return
      }
      router.push(`/admin/blocks/${result.type}`)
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
              aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}
              onChange={() => setError("")} />
            {error && <p id={id + "-error"} role="alert" className="text-destructive">{error}</p>}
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
