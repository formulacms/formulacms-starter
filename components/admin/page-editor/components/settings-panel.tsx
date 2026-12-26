import { useId, type ReactNode } from "react"
import { Trash2 } from "lucide-react"
import { formatLocalDateTime } from "@/lib/i18n/local-date-format"
import {
  displayPath,
  usePageAddressMessages,
  type AddressAvailability,
} from "@/lib/admin/page-address-messages"
import { useFormatter, useTranslations } from "next-intl"
import { Badge } from "@/components/ui/badge"
import type { Locale } from "@/lib/i18n/config"
import {
  FieldLocaleActions,
  type FieldGenerate,
  type FieldTranslate,
} from "../../fields/field-editor"
import { slugify } from "../lib/content"
import type { Page, PageSummaryRow } from "../lib/types"
import {
  adminContentTypeLabel,
  adminContentTypeSingularMessageKey,
  adminContentTypes,
} from "@/lib/admin/content-types"
import { contentTypeDefs } from "@/convex/lib/contentTypes"
import { pageNameKind } from "@/convex/lib/contentTypes/pageHeading"
import { HeadingInput } from "./heading-input"

type SettingsPanelProps = {
  page: Page
  isHome?: boolean
  currentLocale: Locale
  defaultLocale: Locale
  title: string
  /** The rich page Heading when the page owns one; edited with its marks. */
  heading?: string
  slug: string
  slugLinked: boolean
  livePath?: string
  pageType: Page["pageType"]
  parentId: string
  parentOptions: PageSummaryRow[]
  addressAvailability?: AddressAvailability
  /** The local error shown in place of the address check when it failed. */
  addressCheckError?: ReactNode
  addressWasTyped?: boolean
  fieldSourceTitle: string
  fieldSourceHeading?: string
  fieldTranslate: FieldTranslate | undefined
  fieldGenerate: FieldGenerate | undefined
  onTitleChange(value: string): void
  onHeadingChange?(value: string): void
  onSlugChange(value: string): void
  onParentIdChange(value: string): void
  // Absent while the owner writes a new-language version: archiving or
  // deleting acts on the whole page, including the live site.
  onArchive?: () => void
  onDelete?: () => void
}

export function SettingsPanel({
  page,
  isHome = false,
  currentLocale,
  defaultLocale,
  title,
  heading,
  slug,
  slugLinked,
  livePath,
  pageType,
  parentId,
  parentOptions,
  addressAvailability,
  addressCheckError,
  addressWasTyped,
  fieldSourceTitle,
  fieldSourceHeading,
  fieldTranslate,
  fieldGenerate,
  onTitleChange,
  onHeadingChange,
  onSlugChange,
  onParentIdChange,
  onArchive,
  onDelete,
}: SettingsPanelProps) {
  const archiveReasonId = useId()
  const trashReasonId = useId()
  const addressMessages = usePageAddressMessages(defaultLocale)
  const addressEntry = addressAvailability?.entries.find(
    (entry) => entry.locale === currentLocale
  )
  const slugRefusal =
    (!slugLinked || addressWasTyped) &&
    !addressAvailability?.parentChanged &&
    addressEntry
      ? addressMessages.field(addressEntry.check, pageType)
      : null
  const format = useFormatter()
  const t = useTranslations("editor.settings")
  const tPages = useTranslations("pages")
  const tList = useTranslations("pages.list")
  const tContentType = useTranslations("sidebar.contentType")
  // Non-routable content types (testimonial today — plan 029 C10) have no
  // public URL, so the slug field is hidden entirely in the editor. Their
  // storage row still carries an auto-generated internal handle
  // (`pages.slug`) for uniqueness; that's an implementation detail editors
  // don't need to see.
  const nameKind = pageNameKind(contentTypeDefs[pageType])
  const nameLabel = tPages(`newForm.${nameKind}Label`)
  // The page Heading is rich text: this field is the header's Heading editor,
  // and its AI actions read and write the marked document.
  const richHeading =
    nameKind === "heading" && heading !== undefined && onHeadingChange
      ? { value: heading, onChange: onHeadingChange }
      : undefined
  const routable =
    adminContentTypes().find((t) => t.type === pageType)?.routable !== false
  const contentTypeMessageKey = adminContentTypeSingularMessageKey(pageType)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h2 className="text-sm font-medium text-muted-foreground">
        {t("heading")}
      </h2>
      <div className="divide-y rounded-lg border bg-card">
        <div className="space-y-1.5 p-4">
          <div className="flex min-h-5 items-center justify-between gap-2">
            <label
              htmlFor="settings-title"
              className="block text-sm font-medium"
            >
              {nameLabel}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                ({currentLocale.toUpperCase()})
              </span>
            </label>
            {richHeading !== undefined ? (
              <FieldLocaleActions
                label={nameLabel}
                sourceValue={fieldSourceHeading || undefined}
                currentValue={richHeading.value}
                kind="richText"
                profile="inline"
                translate={fieldTranslate}
                generate={fieldGenerate}
                onResult={richHeading.onChange}
                locale={currentLocale}
              />
            ) : (
              <FieldLocaleActions
                label={nameLabel}
                sourceValue={fieldSourceTitle || undefined}
                currentValue={title}
                kind="text"
                translate={fieldTranslate}
                generate={fieldGenerate}
                onResult={onTitleChange}
                locale={currentLocale}
              />
            )}
          </div>
          {richHeading !== undefined ? (
            <HeadingInput
              key={currentLocale}
              id="settings-title"
              value={richHeading.value}
              label={`${nameLabel} (${currentLocale.toUpperCase()})`}
              labelHidden
              locale={currentLocale}
              onChange={richHeading.onChange}
            />
          ) : (
            <input
              id="settings-title"
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={nameKind === "title" ? t("plainTitlePlaceholder") : nameLabel}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
            />
          )}
        </div>

        {routable && (
          <div className="space-y-1.5 p-4">
            <label
              htmlFor="page-slug"
              className="flex items-center gap-2 text-sm font-medium"
            >
              <span>
                {t("slug")}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  ({currentLocale.toUpperCase()})
                </span>
              </span>
            </label>
            <input
              id="page-slug"
              maxLength={80}
              type="text"
              value={slug}
              onChange={(e) => onSlugChange(e.target.value)}
              placeholder={slugify(title)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
            />
            {slugRefusal && (
              <p role="alert" className="text-xs text-destructive">
                {slugRefusal}
              </p>
            )}
            {addressCheckError}
          </div>
        )}

        {routable && (
          <div className="space-y-1.5 p-4">
            <label htmlFor="page-live-url" className="block text-sm font-medium">
              {t("url")}
            </label>
            <input
              id="page-live-url"
              type="text"
              readOnly
              value={livePath === undefined ? "" : displayPath(currentLocale, livePath, defaultLocale)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-1.5 p-4">
          <p className="block text-sm font-medium">
            {tPages("contentType.label")}
          </p>
          <p className="text-sm">
            {contentTypeMessageKey && tContentType.has(contentTypeMessageKey)
              ? tContentType(contentTypeMessageKey)
              : adminContentTypeLabel(pageType).singular}
          </p>
          <p className="text-xs text-muted-foreground">
            {tPages("contentType.helpText")}
          </p>
        </div>

        <div className="space-y-1.5 p-4">
          <label htmlFor="page-parent" className="block text-sm font-medium">
            {t("parentPage")}
          </label>
          <select
            id="page-parent"
            value={parentId}
            onChange={(e) => onParentIdChange(e.target.value)}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
          >
            <option value="">{t("noParent")}</option>
            {parentOptions.map((p) => {
              // Same current-locale → default-locale → slug fallback as
              // before; `listSummaries` resolves titles server-side into
              // `localizedTitles` so the full `content` bag never ships.
              const label =
                p.localizedTitles?.[currentLocale] ||
                p.localizedTitles?.[defaultLocale] ||
                p.slug
              const path = p.livePaths?.[currentLocale]
              return (
                <option key={p._id} value={p._id}>
                  {label} {path === undefined ? t("notPublished") : displayPath(currentLocale, path, defaultLocale)}
                </option>
              )
            })}
          </select>
          <p className="text-xs text-muted-foreground">{t("parentHint")}</p>
          {addressAvailability?.parentChanged &&
            [...addressAvailability.entries]
              .sort(
                (a, b) =>
                  Number(b.locale === currentLocale) -
                  Number(a.locale === currentLocale)
              )
              .map((entry) => {
                const message = addressMessages.parent(
                  entry,
                  currentLocale,
                  pageType
                )
                return message ? (
                  <p
                    key={entry.locale}
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {message}
                  </p>
                ) : null
              })}
        </div>

        <div className="space-y-1.5 p-4">
          <p className="block text-sm font-medium">{t("status")}</p>
          <Badge
            variant={
              page.status === "published"
                ? "default"
                : page.status === "archived"
                  ? "outline"
                  : "secondary"
            }
          >
            {tList(`status.${page.status}`)}
          </Badge>
        </div>

        <div className="space-y-1 p-4 text-xs text-muted-foreground">
          <p>
            {t("created", {
              date: formatLocalDateTime(format, page.createdAt),
            })}
          </p>
          <p>
            {t("updated", {
              date: formatLocalDateTime(format, page.updatedAt),
            })}
          </p>
        </div>

        {onArchive && onDelete && (
          <div className="flex flex-col items-start gap-2 p-4">
            {page.status !== "archived" && (
              <button
                type="button"
                onClick={onArchive}
                disabled={isHome}
                title={isHome ? tList("actions.homeNoArchive") : undefined}
                aria-describedby={isHome ? archiveReasonId : undefined}
                className="text-sm text-muted-foreground hover:text-foreground hover:underline disabled:cursor-default disabled:opacity-50"
              >
                {t("archive")}
              </button>
            )}
            <button
              type="button"
              onClick={onDelete}
              disabled={isHome}
              title={isHome ? tList("actions.homeNoTrash") : undefined}
              aria-describedby={isHome ? trashReasonId : undefined}
              className="inline-flex items-center gap-2 text-sm text-destructive hover:underline disabled:cursor-default disabled:opacity-50"
            >
              <Trash2 className="size-4" aria-hidden />
              {t("moveToTrash")}
            </button>
            {isHome && <>
              {page.status !== "archived" && (
                <span id={archiveReasonId} className="sr-only">{tList("actions.homeNoArchive")}</span>
              )}
              <span id={trashReasonId} className="sr-only">{tList("actions.homeNoTrash")}</span>
            </>}
          </div>
        )}
      </div>
    </div>
  )
}
