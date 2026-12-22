"use client"

import { useQuery } from "convex/react"
import { isUploadedIconValue } from "@/convex/lib/blocks/primitives"
import { api } from "@/convex/_generated/api"
import type { LocaleNavItem } from "@/convex/lib/menu"
import { IconWidget } from "@/components/admin/fields/field-editor"
import { Button } from "@/components/ui/button"
import { useTranslations } from "next-intl"

const aliases = new Map(Object.entries({
  Music: "EighthNotes", HelpCircle: "CircleQuestionMark", AlertCircle: "CircleExclamationPoint",
  CheckCircle: "CircleCheck", Home: "House", Unlock: "LockOpen",
}))

type Row = Pick<LocaleNavItem, "id" | "icon" | "iconPlacement">
export function useMenuIcon(icon: Row["icon"]) {
  const storageId = typeof icon === "object" && icon.storageId
  const match = useQuery(api.cms.media.iconFileByStorageId, storageId ? { storageId } : "skip")
  const file = match && match.kind !== "icon" ? null : match
  const urls = useQuery(api.cms.media.getStorageUrls, storageId && file ? { storageIds: [storageId] } : "skip")
  const media = useQuery(api.cms.media.getById, file ? { id: file._id } : "skip")
  const url = storageId && urls?.[storageId]
  if (typeof icon === "string") return icon
  if (storageId && (file === null || url === null)) return null
  return url && file ? { storageId, url, iconColour: media?.iconColour } : undefined
}

export function IconPicker<T extends Row>({ item, onChange }: { item: T; onChange: (row: T) => void }) {
  const t = useTranslations("editor.buttons")
  const field = useTranslations("editor.iconField")
  const { icon, iconPlacement = "left", ...rest } = item
  const live = useMenuIcon(icon)
  const remove = () => onChange(rest as T)
  return (
    <div className="space-y-2">
      <IconWidget label={t("icon")} fieldPath={item.id + ".icon"} optional
        value={typeof live === "string" ? aliases.get(live) ?? live : live}
        onChange={(value) => {
          const next = isUploadedIconValue(value) ? { storageId: value.storageId } : value
          if (next) onChange({ ...item, icon: next, iconPlacement })
          else remove()
        }} />
      {live === null && <Button type="button" variant="ghost" onClick={remove}>{field("remove")}</Button>}
      {live && <div>
        <div className="text-sm font-medium">{t("position")}</div>
        <div role="group" aria-label={t("position")} className="inline-flex rounded-md border p-1">
          {(["left", "right"] as const).map((side) => (
            <Button key={side} type="button" size="sm" aria-pressed={iconPlacement === side}
              variant={iconPlacement === side ? "secondary" : "ghost"}
              onClick={() => onChange({ ...item, iconPlacement: side })}>{t(side)}</Button>
          ))}
        </div>
      </div>}
    </div>
  )
}
