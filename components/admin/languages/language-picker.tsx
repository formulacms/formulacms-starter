"use client"

import { useTranslations } from "next-intl"
import { SearchListPicker } from "@/components/admin/search-list-picker"
import { languageName } from "./tokens"

/** Lower-case, accent-free text, so "fran" finds "Français". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
}

/** Add-language wrapper around the shared searchable list. */
export function LanguagePicker({ value, options, onChange, disabled }: {
  value: string
  options: readonly string[]
  onChange: (code: string) => void
  disabled?: boolean
}) {
  const t = useTranslations("settings.multilingualLanguages")
  return <SearchListPicker
    value={value}
    options={options.map((code) => ({ value: code, label: languageName(code), hint: code }))}
    onChange={onChange}
    match={(option, query) => {
      const needle = fold(query.trim())
      return needle === "" || fold(option.label).includes(needle) || fold(option.value).includes(needle)
    }}
    triggerText={value === "" ? t("list.addPlaceholder") : languageName(value)}
    placeholder={value === ""}
    ariaLabel={t("list.addLabel")}
    searchPlaceholder={t("list.searchPlaceholder")}
    noMatchText={t("list.noMatch")}
    disabled={disabled}
  />
}
