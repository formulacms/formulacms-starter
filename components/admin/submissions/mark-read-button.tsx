"use client"

import { useState, useTransition } from "react"
import { useMutation, useQuery } from "convex/react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

export function MarkReadButton({
  id,
  read,
}: {
  id: Id<"formSubmissions">
  read: boolean
}) {
  const t = useTranslations("submissionsRoute")
  const router = useRouter()
  const owner = useQuery(api.cms.owner.getOwnerSession)
  const markRead = useMutation(api.cms.formSubmissions.markRead)
  const [isPending, startTransition] = useTransition()
  const [localRead, setLocalRead] = useState(read)
  const canUpdate = owner !== undefined && owner !== null

  function toggle() {
    const next = !localRead
    setLocalRead(next)
    startTransition(async () => {
      try {
        await markRead({ id, read: next })
        router.refresh()
      } catch {
        // Revert on failure.
        setLocalRead(!next)
      }
    })
  }

  if (!canUpdate) return null

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggle}
      disabled={isPending}
    >
      {localRead ? t("markUnread") : t("markRead")}
    </Button>
  )
}
