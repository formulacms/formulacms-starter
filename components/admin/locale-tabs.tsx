"use client"

import { useTranslations } from "next-intl"
import type { Locale } from "@/lib/i18n/config"
import { getLocaleDisplayName } from "@/lib/i18n/config"
import { SELECTED_LANGUAGE_CLASS } from "@/lib/admin/language-control"
import { cn } from "@/lib/utils"
import type { KeyboardEvent } from "react"

interface LocaleTabsProps {
  currentLocale: Locale
  enabledLocales: Locale[]
  availableLocales: Locale[]
  onLocaleChange: (locale: Locale) => void
  disabled?: boolean
  className?: string
}

export function LocaleTabs({
  currentLocale,
  enabledLocales,
  availableLocales,
  onLocaleChange,
  disabled = false,
  className,
}: LocaleTabsProps) {
  const t = useTranslations("common.localeTabs")
  if (enabledLocales.length <= 1) return null

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.currentTarget.disabled || !["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return
    const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'))
    const current = tabs.indexOf(event.currentTarget)
    if (current < 0 || tabs.length === 0) return
    event.preventDefault()
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
    tabs[next]!.focus()
    // Preserve the controlled click path (including unsaved-change prompts).
    tabs[next]!.click()
  }

  return (
    <div
      role="tablist"
      aria-label={t("label")}
      className={cn(
        "flex items-center gap-1 rounded-md border bg-muted/30 p-0.5",
        className
      )}
    >
      {enabledLocales.map((locale) => {
        const hasContent = availableLocales.includes(locale)
        const isActive = locale === currentLocale
        const language = getLocaleDisplayName(locale)
        return (
          <button
            key={locale}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-label={`${locale.toUpperCase()} — ${t("edit", { language })}`}
            title={language}
            disabled={disabled}
            tabIndex={isActive && !disabled ? 0 : -1}
            onKeyDown={handleKeyDown}
            onClick={() => onLocaleChange(locale)}
            className={cn(
              "relative rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              isActive
                ? SELECTED_LANGUAGE_CLASS
                : "text-muted-foreground hover:bg-background/50 hover:text-foreground"
            )}
          >
            {locale.toUpperCase()}
            {hasContent && !isActive && (
              <span className="sr-only">{t("hasContent")}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
