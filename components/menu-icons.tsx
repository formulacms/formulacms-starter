import { createElement } from "react"
import type { CanonicalResolvedNavItem } from "@/convex/lib/menu"
import { AlertCircle, CheckCircle, HelpCircle, Home, Music, Unlock } from "lucide-react"
import { SYSTEM_ICON_COMPONENTS } from "@/components/blocks/system-icon-map"
import { iconMaskStyle } from "@/lib/media/icon-mask"

const icons = { ...SYSTEM_ICON_COMPONENTS, AlertCircle, CheckCircle, HelpCircle, Home, Music, Unlock }

export function MenuIcon({ name, className }: { name: string; className?: string }) {
  const Icon = Object.hasOwn(icons, name) && icons[name as keyof typeof icons]
  if (!Icon) return null
  const props = { "aria-hidden": true, className }
  return createElement<typeof props>(Icon, props)
}

type Label = Pick<CanonicalResolvedNavItem, "label" | "icon" | "iconPlacement">

export function MenuLabel({ item: { label, icon, iconPlacement }, dark }: { item: Label; dark?: boolean }) {
  if (!icon || (typeof icon !== "string" && !icon.url)) return label
  const mask = typeof icon === "object" && iconMaskStyle({ ...icon, url: icon.url, dark: dark ?? true })
  const art = typeof icon === "string" ? <MenuIcon name={icon} className="size-4 shrink-0" /> : (
    <span aria-hidden className="size-4 shrink-0">
      {(!mask || !dark) && <img alt="" src={icon.url} className={mask ? "size-4 object-contain dark:hidden" : "size-4 object-contain"} />}
      {mask && <span className={dark ? "block size-4" : "hidden size-4 dark:block"} style={mask} />}
    </span>
  )
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      {iconPlacement !== "right" && art}<span>{label}</span>{iconPlacement === "right" && art}
    </span>
  )
}
