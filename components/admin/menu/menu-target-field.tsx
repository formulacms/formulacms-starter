"use client"

import { useId, useState } from "react"
import type { Target } from "@/convex/lib/menu"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  ExternalLink,
  FileText,
  Link2Off,
  LayoutGrid,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { LinkPagePicker } from "@/components/admin/fields/link-page-picker"
import { adminContentTypeSingularMessageKey } from "@/lib/admin/content-types"

import { useMenuValidation } from "./menu-validation"
import { targetError } from "@/lib/admin/menu/validation"

type TargetType = Target["type"] | "none" | "panel"

interface MenuTargetFieldProps {
  value: Target | undefined
  onChange: (value: Target | undefined) => void
  locale: string
  canEditTarget?: boolean
  allowEmpty?: boolean
  validationKey?: string
  panelSelected?: boolean
  panelContent?: React.ReactNode
  onSelectPanel?: () => void
  confirmLeavePanel?: (type: string) => Promise<boolean>
}

/**
 * Canonical menu target picker. Unlike the legacy link field it owns only a
 * `Target | undefined`: labels are edited by the surrounding localized leaf.
 */
export function MenuTargetField({
  value,
  onChange,
  locale,
  canEditTarget = true,
  allowEmpty = true,
  validationKey,
  panelSelected = false,
  panelContent,
  onSelectPanel,
  confirmLeavePanel,
}: MenuTargetFieldProps) {
  const t = useTranslations("menus.link")
  const tContentType = useTranslations("sidebar.contentType")
  const fieldId = useId()
  const validation = useMenuValidation()
  const key = validationKey ?? fieldId
  const [localType, setLocalType] = useState<TargetType>(value?.type ?? "none")
  const activeType = panelSelected
    ? "panel"
    : // Save can turn a typed address of this site into a page link (B901).
      value?.type === "internal"
      ? "internal"
      : (validation.intents[key] ?? localType)
  const code = activeType === "panel" ? undefined : targetError(value, activeType, validation.siteUrl)
  const showError = code && (code === "url" || validation.attempt > 0)
  const errorId = `${fieldId}-error`
  // New tab does nothing for phone and email links, even while typed.
  const isContactLink =
    value?.type === "external" && /^(?:tel|mailto):/i.test(value.url.trim())

  async function handleTypeChange(type: TargetType) {
    const label =
      type === "internal"
        ? t("page")
        : type === "external"
          ? t("url")
          : t("none")
    if (
      panelSelected &&
      type !== "panel" &&
      confirmLeavePanel &&
      !(await confirmLeavePanel(label))
    )
      return
    if (type === "panel") {
      onSelectPanel?.()
      return
    }
    setLocalType(type)
    validation.setIntent(key, type)
    if (type === "none") onChange(undefined)
    else if (type === "external")
      onChange(
        value?.type === "external"
          ? value
          : { type: "external", url: "", openInNewTab: true }
      )
    else onChange(value?.type === "internal" ? value : undefined)
  }

  if (!canEditTarget && value?.type === "internal") {
    return <LinkPagePicker value={value.pageId} onChange={() => {}} locale={locale} readOnly publishedOnly />
  }

  return (
    <Tabs
      value={activeType}
      onValueChange={(type) => handleTypeChange(type as TargetType)}
    >
      <TabsList
        className={cn(
          "grid h-auto w-full grid-cols-2 sm:h-9",
          onSelectPanel ? "sm:grid-cols-4" : allowEmpty && "sm:grid-cols-3"
        )}
      >
        <TabsTrigger
          value="internal"
          disabled={!canEditTarget}
          className="gap-1"
        >
          <FileText className="size-3" />
          {t("page")}
        </TabsTrigger>
        <TabsTrigger
          value="external"
          disabled={!canEditTarget}
          className="gap-1"
        >
          <ExternalLink className="size-3" />
          {t("url")}
        </TabsTrigger>
        {allowEmpty && (
          <TabsTrigger value="none" disabled={!canEditTarget} className="gap-1">
            <Link2Off className="size-3" aria-hidden />
            {t("none")}
          </TabsTrigger>
        )}
        {onSelectPanel && (
          <TabsTrigger
            value="panel"
            disabled={!canEditTarget}
            className="gap-1"
          >
            <LayoutGrid className="size-3" aria-hidden />
            {t("panel")}
          </TabsTrigger>
        )}
      </TabsList>
      {onSelectPanel && (
        <TabsContent value="panel" className="mt-4" tabIndex={-1}>
          {panelContent}
        </TabsContent>
      )}

      <TabsContent
        tabIndex={-1}
        value="internal"
        className="mt-4 space-y-1"
        data-menu-field={key}
      >
        <label htmlFor={`${fieldId}-page`} className="text-sm font-medium">
          {t("selectPage", { locale: locale.toUpperCase() })}
        </label>
        <LinkPagePicker
          id={`${fieldId}-page`}
          value={value?.type === "internal" ? value.pageId : undefined}
          onChange={(pageId) => onChange({ type: "internal", pageId })}
          locale={locale}
          disabled={!canEditTarget}
          invalid={Boolean(showError)}
          describedBy={showError ? errorId : undefined}
          publishedOnly
          labels={{
            archived: t("archived"),
            archivedWarning: t("archivedWarning"),
            deleted: t("deleted"),
            loadingPages: t("loadingPages"),
            missingPage: t("missingPage"),
            missingWarning: t("missingWarning"),
            noPages: t("noPages", { locale: locale.toUpperCase() }),
            noPublishedPages: t("noPublishedPages", {
              locale: locale.toUpperCase(),
            }),
            searchLabel: t("searchLabel"),
            searchPlaceholder: t("searchPlaceholder"),
            selectPagePlaceholder: t("selectPagePlaceholder"),
            selectedPage: t("selectedPage"),
            unavailable: t("unavailable"),
            unavailablePage: t("unavailablePage"),
            unavailableWarning: t("unavailableWarning"),
          }}
          pageTypeLabel={(pageType) => {
            const messageKey = adminContentTypeSingularMessageKey(pageType)
            return messageKey && tContentType.has(messageKey)
              ? tContentType(messageKey)
              : pageType
          }}
        />
        {showError && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {t("pageRequired")}
          </p>
        )}
      </TabsContent>

      <TabsContent
        tabIndex={-1}
        value="external"
        className="mt-4 flex flex-col gap-2"
        data-invalid={Boolean(showError)}
        data-menu-field={key}
      >
        <MenuAddressField
          value={value?.type === "external"
            ? value
            : { type: "external", url: "", openInNewTab: true }}
          onChange={onChange}
          disabled={!canEditTarget}
        />
        {!isContactLink && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={
                value?.type === "external" ? (value.openInNewTab ?? true) : true
              }
              onChange={(event) =>
                onChange({
                  ...(value?.type === "external"
                    ? value
                    : { type: "external", url: "" }),
                  openInNewTab: event.target.checked,
                })
              }
              className="rounded"
              disabled={!canEditTarget}
            />
            {t("openInNewTab")}
          </label>
        )}
      </TabsContent>

      {allowEmpty && (
        <TabsContent value="none" className="mt-4" tabIndex={-1}>
          <p className="text-sm text-muted-foreground">
            {t("noTargetConfigured")}
          </p>
        </TabsContent>
      )}
    </Tabs>
  )
}

/** Shared address control for the structure editor and translated text editors. */
export function MenuAddressField({
  value,
  onChange,
  locale,
  disabled = false,
}: {
  value: Extract<Target, { type: "external" }>
  onChange: (value: Extract<Target, { type: "external" }>) => void
  // Present only for a non-default language. Empty means inherit shared url.
  locale?: string
  disabled?: boolean
}) {
  const t = useTranslations("menus.link")
  const id = useId()
  const validation = useMenuValidation()
  const address = locale ? value.localizedUrls?.[locale] ?? "" : value.url
  const invalid =
    !(locale && address.trim() === "") &&
    Boolean(targetError({ ...value, url: address, localizedUrls: undefined }, undefined, validation.siteUrl))
  const errorId = `${id}-error`
  return (
    <div className="flex flex-col gap-2" data-invalid={invalid}>
      <label htmlFor={id} className="text-sm font-medium">{t("externalUrl")}</label>
      <Input
        id={id}
        value={address}
        onChange={(event) => onChange(locale
          ? {
              ...value,
              localizedUrls: { ...value.localizedUrls, [locale]: event.target.value },
            }
          : { ...value, url: event.target.value })}
        placeholder={locale ? value.url : t("externalUrlPlaceholder")}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        spellCheck={false}
        autoComplete="off"
      />
      {invalid && (
        <p id={errorId} role="alert" className="text-xs text-destructive">{t("urlError")}</p>
      )}
    </div>
  )
}
