"use client"

import { useLocale, useTranslations } from "next-intl"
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
  // An owner also looks for "German" or "allemand", not only for "Deutsch".
  const names = [useLocale(), "en"].map((locale) => new Intl.DisplayNames([locale], { type: "language" }))
  return <SearchListPicker
    value={value}
    options={options.map((code) => ({ value: code, label: languageName(code), hint: code }))}
    onChange={onChange}
    match={(option, query) => {
      const needle = fold(query.trim())
      return [option.label, option.value, ...names.map((name) => name.of(option.value) ?? "")].some((text) => fold(text).includes(needle))
    }}
    triggerText={value === "" ? t("list.addPlaceholder") : languageName(value)}
    placeholder={value === ""}
    ariaLabel={t("list.addLabel")}
    searchPlaceholder={t("list.searchPlaceholder")}
    noMatchText={t("list.noMatch")}
    disabled={disabled}
  />
}
