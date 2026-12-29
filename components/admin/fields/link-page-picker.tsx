"use client"

import { useTranslations } from "next-intl"
import { adminContentTypeSingularMessageKey } from "@/lib/admin/content-types"

import { useId, useRef, useState } from "react"
import { useQuery } from "convex/react"
import { Check, ChevronsUpDown, Search } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "@/convex/lib/pilotEnvelope"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { titleFor } from "@/lib/admin/page-picker-title"

export type LinkPagePickerLabels = {
  archived: string
  archivedWarning: string
  deleted: string
  loadingPages: string
  missingPage: string
  missingWarning: string
  noPages: string
  /** Shown instead of `noPages` when no page is eligible before searching. */
  noPublishedPages?: string
  searchLabel: string
  searchPlaceholder: string
  selectPagePlaceholder: string
  selectedPage: string
  unavailable: string
  unavailablePage: string
  unavailableWarning: string
}

const LABEL_KEYS = [
  "archived",
  "archivedWarning",
  "deleted",
  "loadingPages",
  "missingPage",
  "missingWarning",
  "noPages",
  "searchLabel",
  "searchPlaceholder",
  "selectPagePlaceholder",
  "selectedPage",
  "unavailable",
  "unavailablePage",
  "unavailableWarning",
] as const

function slugFor(
  page: { localizedSlugs?: Record<string, string>; slug: string },
  locale: string
): string {
  return page.localizedSlugs?.[locale] || page.slug
}

/** Scrolls only the list, never the page: the popover has no place yet when it opens. */
function show(row: HTMLElement | null) {
  const list = row?.parentElement
  if (!list) return
  const lowest = row.offsetTop + row.offsetHeight - list.clientHeight
  list.scrollTop = Math.min(row.offsetTop, Math.max(list.scrollTop, lowest))
}

/**
 * Shared searchable picker for an internal link target. It deliberately owns
 * only the page id; menu targets and ADR-0008 link primitives keep their own
 * surrounding discriminated unions. `publishedOnly` lists only pages
 * published in `locale` (menus); block link fields keep listing drafts.
 */
export function LinkPagePicker({
  value,
  onChange,
  locale,
  id,
  disabled = false,
  labels: providedLabels,
  pageTypeLabel,
  invalid,
  describedBy,
  publishedOnly = false,
  readOnly = false,
}: {
  value: Id<"pages"> | undefined
  onChange: (pageId: Id<"pages">) => void
  locale: string
  id?: string
  disabled?: boolean
  labels?: LinkPagePickerLabels
  pageTypeLabel?: (pageType: string) => string
  invalid?: boolean
  describedBy?: string
  publishedOnly?: boolean
  /** A translated menu shows its shared destination as plain text. */
  readOnly?: boolean
}) {
  const t = useTranslations("editor.linkPagePicker")
  const tType = useTranslations("sidebar.contentType")
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [active, setActive] = useState<Id<"pages">>()
  const listRef = useRef<HTMLDivElement>(null)
  const listId = `${generatedId}-list`
  const optionId = (pageId: Id<"pages">) => `${generatedId}-${pageId}`
  const labels =
    providedLabels ??
    (Object.fromEntries(
      LABEL_KEYS.map((key) => [key, t(key)])
    ) as LinkPagePickerLabels)
  const resolvePageTypeLabel =
    pageTypeLabel ??
    ((type: string) => {
      const key = adminContentTypeSingularMessageKey(type)
      return key ? tType(key) : type
    })
  const pages = useQuery(api.cms.pages.listLinkablePages, readOnly ? "skip" : {
    locale,
    includeDrafts: !publishedOnly,
    limit: BOUNDED_PILOT_MAX_PAGE_COUNT,
  })
  const selection = useQuery(
    api.cms.pages.getLinkablePageSelection,
    value ? { pageId: value } : "skip"
  )
  const selectedPage =
    selection?.status === "available" ? selection.page : undefined
  const isMissing = selection?.status === "missing"
  const isUnavailable = selection?.status === "unavailable"
  const isArchived = selectedPage?.status === "archived"
  const query = searchQuery.trim().toLowerCase()
  const eligiblePages = (pages ?? []).filter(
    (page) => page.localizedTitles[locale] && page.status !== "archived"
  )
  const filteredPages = eligiblePages
    .filter((page) => {
      if (!query) return true
      return (
        titleFor(page, locale).toLowerCase().includes(query) ||
        slugFor(page, locale).toLowerCase().includes(query) ||
        page.path?.toLowerCase().includes(query) ||
        page.pageType.toLowerCase().includes(query)
      )
    })
    .sort((a, b) => titleFor(a, locale).localeCompare(titleFor(b, locale)))

  const activeIndex = Math.max(filteredPages.findIndex((page) => page._id === active), 0)

  function move(index: number) {
    const next = filteredPages[(index + filteredPages.length) % filteredPages.length]
    if (!next) return
    setActive(next._id)
    show(document.getElementById(optionId(next._id)))
  }

  function select(pageId: Id<"pages">) {
    onChange(pageId)
    setOpen(false)
    setSearchQuery("")
  }

  if (readOnly) {
    return (
      <p className="text-sm [overflow-wrap:anywhere]">
        {selectedPage
          ? `${titleFor(selectedPage, locale)} · ${resolvePageTypeLabel(selectedPage.pageType)}`
          : selection === undefined ? labels.loadingPages
            : isMissing ? labels.missingPage : labels.unavailablePage}
      </p>
    )
  }

  return (
    <div className="space-y-1">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          // Enter in a list that was only opened keeps the chosen page.
          setActive(next ? value : undefined)
        }}
      >
        <PopoverTrigger asChild>
          <Button
            id={fieldId}
            type="button"
            data-field-focus=""
            variant="outline"
            aria-expanded={open}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className={cn(
              "w-full justify-between",
              invalid && "border-destructive"
            )}
            disabled={disabled}
          >
            {selectedPage ? (
              <span className="flex min-w-0 items-center gap-2 truncate">
                <span className="truncate">
                  {titleFor(selectedPage, locale)}
                </span>
                <Badge variant="secondary" className="shrink-0 text-xs">
                  {resolvePageTypeLabel(selectedPage.pageType)}
                </Badge>
                {isArchived && !publishedOnly && (
                  <Badge
                    variant="outline"
                    className="shrink-0 border-destructive/50 text-xs text-destructive"
                  >
                    {labels.archived}
                  </Badge>
                )}
              </span>
            ) : isMissing ? (
              <span className="flex items-center gap-2 truncate">
                <span className="truncate">{labels.missingPage}</span>
                {!publishedOnly && <Badge
                  variant="outline"
                  className="shrink-0 border-destructive/50 text-xs text-destructive"
                >
                  {labels.deleted}
                </Badge>}
              </span>
            ) : isUnavailable ? (
              <span className="flex items-center gap-2 truncate">
                <span className="truncate">{labels.unavailablePage}</span>
                {!publishedOnly && <Badge
                  variant="outline"
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  {labels.unavailable}
                </Badge>}
              </span>
            ) : value !== undefined ? (
              <span>{labels.selectedPage}</span>
            ) : (
              labels.selectPagePlaceholder
            )}
            <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label={t("selectPagePlaceholder")} className="w-[360px] p-0" align="start">
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-3.5 text-muted-foreground" />
            {/* The keys of search-list-picker.tsx; Escape closes the popover itself. */}
            <input
              role="combobox"
              aria-expanded
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={
                filteredPages[activeIndex] && optionId(filteredPages[activeIndex]._id)
              }
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                setActive(undefined)
                if (listRef.current) listRef.current.scrollTop = 0
              }}
              onKeyDown={(event) => {
                // Safari ends the composition before this key event; 229 still marks it.
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault()
                  move(activeIndex + (event.key === "ArrowDown" ? 1 : -1))
                } else if (event.key === "Enter") {
                  event.preventDefault()
                  const page = filteredPages[activeIndex]
                  const row = page && document.getElementById(optionId(page._id))
                  if (!row || !listRef.current) return
                  // After a scroll by wheel the mark can be out of view: bring it back first.
                  const middle = row.offsetTop + row.offsetHeight / 2 - listRef.current.scrollTop
                  if (middle < 0 || middle > listRef.current.clientHeight) show(row)
                  else select(page._id)
                }
              }}
              placeholder={labels.searchPlaceholder}
              aria-label={labels.searchLabel}
              className="h-9 flex-1 bg-transparent text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring placeholder:text-muted-foreground"
            />
          </div>
          <div
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label={t("selectPagePlaceholder")}
            className="relative max-h-[300px] overflow-y-auto p-1"
          >
            {pages === undefined ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                {labels.loadingPages}
              </p>
            ) : filteredPages.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                {eligiblePages.length === 0 && labels.noPublishedPages
                  ? labels.noPublishedPages
                  : labels.noPages}
              </p>
            ) : (
              filteredPages.map((page, index) => (
                <button
                  key={page._id}
                  id={optionId(page._id)}
                  ref={value === page._id && index === activeIndex ? show : undefined}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={value === page._id}
                  data-active={index === activeIndex ? "true" : undefined}
                  onClick={() => select(page._id)}
                  onMouseMove={() => setActive(page._id)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent data-[active=true]:bg-accent"
                >
                  <Check
                    className={cn(
                      "size-4 shrink-0",
                      value === page._id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">
                      {titleFor(page, locale)}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {page.path ?? `/${slugFor(page, locale)}`}
                    </span>
                  </span>
                  <Badge variant="secondary" className="shrink-0 text-xs">
                    {resolvePageTypeLabel(page.pageType)}
                  </Badge>
                </button>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>
      {isArchived && !publishedOnly && (
        <p className="text-xs text-destructive">{labels.archivedWarning}</p>
      )}
      {isMissing && !publishedOnly && (
        <p className="text-xs text-destructive">{labels.missingWarning}</p>
      )}
      {isUnavailable && !publishedOnly && (
        <p className="text-xs text-muted-foreground">
          {labels.unavailableWarning}
        </p>
      )}
    </div>
  )
}
