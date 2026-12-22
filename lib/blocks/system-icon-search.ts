// Search and lookup over the system icon list for the icon picker. Pure
// functions, no React. The ranking is copied from the owner-approved prototype
// (icons-v1-approved-r11): every typed word must appear somewhere in the icon's
// names, keywords or technical name (English and French together, accents and
// case ignored); exact name matches come first, then names that start with the
// text, then names that contain it, then keyword-only matches; ties keep the
// list order.
import type { SystemIconName } from "@/convex/lib/blocks/iconNames"
import {
  SYSTEM_BRAND_ICONS,
  SYSTEM_ICON_GROUPS,
} from "./system-icon-data"

/** The group id of the 14 brand logos (their heading text lives in the admin messages). */
export const SOCIAL_GROUP_ID = "social"

export interface PickerIcon {
  name: SystemIconName
  /** English name. */
  en: string
  /** French name (brand names are the same in both languages). */
  fr: string
  /** Group id: a Lucide group id from the data module, or `social`. */
  groupId: string
  /** Lower-case, accent-free text every typed word is looked up in. */
  haystack: string
}

export interface PickerGroup {
  id: string
  /** English and French heading; absent for `social` (heading comes from the admin messages). */
  en?: string
  fr?: string
  items: readonly PickerIcon[]
}

export function normalizeIconSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

/** "CircleArrowRight" -> "circle-arrow-right", the Lucide spelling an owner may type. */
function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([a-zA-Z])(\d)/g, "$1-$2")
    .toLowerCase()
}

const LUCIDE_GROUPS: PickerGroup[] = SYSTEM_ICON_GROUPS.map((group) => ({
  id: group.id,
  en: group.en,
  fr: group.fr,
  items: group.items.map((item) => ({
    name: item.name,
    en: item.en,
    fr: item.fr,
    groupId: group.id,
    haystack: normalizeIconSearchText(
      `${item.en} ${item.fr} ${kebab(item.name)} ${item.kwEn} ${item.kwFr}`
    ),
  })),
}))

const SOCIAL_GROUP: PickerGroup = {
  id: SOCIAL_GROUP_ID,
  items: SYSTEM_BRAND_ICONS.map((brand) => ({
    name: brand.name,
    en: brand.label,
    fr: brand.label,
    groupId: SOCIAL_GROUP_ID,
    haystack: normalizeIconSearchText(
      `${brand.label} ${kebab(brand.name)} ${brand.kw}`
    ),
  })),
}

/** The 311 icons in the shown order, grouped as in the prototype. */
export const PICKER_GROUPS: readonly PickerGroup[] = [
  ...LUCIDE_GROUPS,
  SOCIAL_GROUP,
]

const PICKER_ICONS: readonly PickerIcon[] = PICKER_GROUPS.flatMap(
  (group) => group.items
)

const BY_NAME = new Map<string, PickerIcon>(
  PICKER_ICONS.map((icon) => [icon.name, icon])
)

export function pickerIconCount(): number {
  return PICKER_ICONS.length
}

/** The picker entry for a stored value, or undefined (empty or unknown name). */
export function findPickerIcon(value: unknown): PickerIcon | undefined {
  return typeof value === "string" ? BY_NAME.get(value) : undefined
}

export function pickerIconLabel(icon: PickerIcon, language: string): string {
  return language === "fr" ? icon.fr : icon.en
}

/** Icons matching the typed text, best match first. Empty text returns all in list order. */
export function searchPickerIcons(query: string): readonly PickerIcon[] {
  const text = normalizeIconSearchText(query).trim()
  if (!text) return PICKER_ICONS
  const words = text.split(/\s+/).filter(Boolean)
  const ranked: Array<{ rank: number; index: number; icon: PickerIcon }> = []
  PICKER_ICONS.forEach((icon, index) => {
    if (!words.every((word) => icon.haystack.includes(word))) return
    let rank = 3
    for (const label of [icon.en, icon.fr]) {
      const normalized = normalizeIconSearchText(label)
      const position = normalized.indexOf(text)
      rank = Math.min(
        rank,
        normalized === text ? 0 : position === 0 ? 1 : position > 0 ? 2 : 3
      )
    }
    ranked.push({ rank, index, icon })
  })
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index)
  return ranked.map((entry) => entry.icon)
}
