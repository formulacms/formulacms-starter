"use client"

import {
  Archive,
  ArchiveRestore,
  Copy,
  Languages as LanguagesIcon,
  MoreHorizontal,
  Send,
  Trash2,
  TriangleAlert,
  Undo2,
} from "lucide-react"
import { useId, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import type { Id } from "@/convex/_generated/dataModel"
import type { SnapshotAdminPageRow } from "@/convex/cms/publication"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { contentTypeDefs } from "@/convex/lib/contentTypes"
import { pageAncestorAvailability } from "@/lib/admin/menu-membership"
import { useResilientQuery } from "./use-resilient-query"
import { toast } from "@/lib/toast"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import {
  usePageLifecycleDialogs,
  type UnpublishRequest,
} from "@/lib/admin/page-lifecycle-dialogs"
import { RowTitle, RowUrlName, WrappingBadge } from "./list-row-text"
import {
  firstTitle,
  localeEntry,
  rowAddress,
  rowShownLanguage,
  rowStatus,
  rowTitle,
  rowUnavailable,
  type RowStatus,
} from "./pages-list-locales"
import {
  publishTargetFor,
  rowActionKey,
  duplicateActionKey,
  unpublishTargetFor,
  usePageRowActions,
  type UnpublishTarget,
} from "./pages-list-row-actions"

export type SnapshotListPage = SnapshotAdminPageRow

/** Core authoring: copying saved content never depends on the AI module. */
export function DuplicatePageMenuItem({
  disabled = false,
  onDuplicate,
}: {
  disabled?: boolean
  onDuplicate(): void
}) {
  const t = useTranslations("pages.list")
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onDuplicate}>
      <Copy className="size-4" />
      {t("actions.duplicate")}
    </DropdownMenuItem>
  )
}

/** What the row menu can ask the list to do; the list owns the effects. */
export type RowActions = {
  duplicate(page: SnapshotListPage, locale: string): void
  publish(page: SnapshotListPage, locale: string): void
  unpublish(page: SnapshotListPage, locale: string): void
  translate(page: SnapshotListPage, locale: string): void
  archive(page: SnapshotListPage, title: string): void
  unarchive(page: SnapshotListPage, title: string): void
  trash(page: SnapshotListPage, title: string): void
}

type Common = {
  languages: readonly string[]
  defaultLocale: string
  homePageId: Id<"pages"> | null | undefined
  pending: ReadonlySet<string>
  actions: RowActions
}

function statusLabel(
  t: (key: `rowStatus.${RowStatus | "archived"}`) => string,
  status: RowStatus | "archived"
) {
  return t(`rowStatus.${status}`)
}

/** A home-page action that stays focusable to explain why it is unavailable. */
export function HomeDisabledMenuItem({
  icon,
  label,
  reason,
}: {
  icon?: ReactNode
  label: string
  reason: string
}) {
  const reasonId = useId()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Keep keyboard focus; the wrapper receives pointer hover. */}
        <span className="block">
          <DropdownMenuItem
            aria-disabled={true}
            aria-describedby={reasonId}
            className="pointer-events-none cursor-default opacity-50"
            onSelect={(event) => event.preventDefault()}
          >
            {icon}
            {label}
          </DropdownMenuItem>
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="left"
        collisionPadding={8}
        className="max-w-[min(16rem,var(--radix-tooltip-content-available-width))]"
      >
        {reason}
      </TooltipContent>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </Tooltip>
  )
}

/** Row menu: this language on top, the whole page below. */
function RowMenu({
  page,
  locale,
  status,
  title,
  isHome,
  busy,
  duplicating,
  actions,
}: {
  page: SnapshotListPage
  locale: string
  status: RowStatus | "archived"
  title: string
  isHome: boolean
  busy: boolean
  duplicating: boolean
  actions: RowActions
}) {
  const t = useTranslations("pages.list")
  const archived = status === "archived"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("actionsFor", { title })}
        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus:ring-1 focus:ring-ring focus:outline-none"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {status === "draft" && (
          <DropdownMenuItem
            disabled={busy}
            onSelect={() => actions.publish(page, locale)}
          >
            <Send className="mr-2 size-4" />
            {t("actions.publish")}
          </DropdownMenuItem>
        )}
        {status === "published" && (
          isHome ? (
            <HomeDisabledMenuItem
              icon={<Undo2 className="mr-2 size-4" />}
              label={t("actions.unpublish")}
              reason={t("actions.homeNoUnpublish")}
            />
          ) : (
            <DropdownMenuItem
              disabled={busy}
              onSelect={() => actions.unpublish(page, locale)}
            >
              <Undo2 className="mr-2 size-4" />
              {t("actions.unpublish")}
            </DropdownMenuItem>
          )
        )}
        {status === "notTranslated" && (
          <DropdownMenuItem onSelect={() => actions.translate(page, locale)}>
            <LanguagesIcon className="mr-2 size-4" />
            {t("actions.translate")}
          </DropdownMenuItem>
        )}
        {!archived && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="sr-only">
              {t("wholePage")}
            </DropdownMenuLabel>
          </>
        )}
        {!archived && page.lifecycleState === "active" && contentTypeDefs[page.pageType]?.capabilities.duplicate && (
          <DuplicatePageMenuItem disabled={busy || duplicating} onDuplicate={() => actions.duplicate(page, locale)} />
        )}
        {archived ? (
          <>
            <DropdownMenuItem onSelect={() => actions.unarchive(page, title)}>
              <ArchiveRestore className="mr-2 size-4" />
              {t("actions.unarchive")}
            </DropdownMenuItem>
          </>
        ) : isHome ? (
          <HomeDisabledMenuItem
            icon={<Archive className="mr-2 size-4" />}
            label={t("actions.archive")}
            reason={t("actions.homeNoArchive")}
          />
        ) : (
          <DropdownMenuItem onSelect={() => actions.archive(page, title)}>
            <Archive className="mr-2 size-4" />
            {t("actions.archive")}
          </DropdownMenuItem>
        )}
        {isHome ? (
          <HomeDisabledMenuItem
            icon={<Trash2 className="mr-2 size-4" />}
            label={t("actions.moveToTrash")}
            reason={t("actions.homeNoTrash")}
          />
        ) : (
          <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => actions.trash(page, title)}>
            <Trash2 className="mr-2 size-4" />
            {t("actions.moveToTrash")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The pieces of one language row, shared by both layouts. */
function useRowParts(
  page: SnapshotListPage,
  locale: string,
  { languages, defaultLocale, homePageId }: Common,
  /** One-language view: a page without this language shows one it has. */
  showOwnLanguage = false
) {
  const t = useTranslations("pages.list")
  const archived = page.status === "archived"
  const needsAvailability = page.lifecycleState === "active" &&
    page.locales.some((entry) => entry.state === "published")
  const status: RowStatus | "archived" = archived
    ? "archived"
    : rowStatus(page, locale)
  // F17: the title, address and link follow a language the page has, with a
  // language tag. The status badge and menu stay this language's: the status
  // filter and the Translate action are about it. The choice follows the
  // language content, not the badge: an archived page shows "archived" but may
  // still lack this language. rowShownLanguage returns `locale` when the page
  // has it.
  const shownLocale = showOwnLanguage
    ? rowShownLanguage(page, locale, languages, defaultLocale)
    : locale
  const otherLanguage = shownLocale !== locale
  const missing = status === "notTranslated" && !otherLanguage
  const own = rowTitle(page, shownLocale)
  const fallback = firstTitle(page, languages)
  const shownTitle = missing
    ? (fallback?.title ?? t("untitled"))
    : own || fallback?.title || t("untitled")
  const titleLocale = own && !missing ? shownLocale : fallback?.locale
  const isHome = homePageId != null && homePageId === page._id
  const address = rowAddress(page, shownLocale, defaultLocale)
  // Muted when the title shown is not this language's own.
  const borrowed = missing || !own
  return {
    t,
    status,
    needsAvailability,
    missing,
    borrowed,
    shownTitle,
    titleLocale,
    shownLocale,
    otherLanguage,
    isHome,
    address,
  }
}

function TitleLink({
  page,
  parts,
}: {
  page: SnapshotListPage
  parts: ReturnType<typeof useRowParts>
}) {
  const { t, missing, shownTitle, titleLocale, shownLocale, otherLanguage } =
    parts
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <span className={cn("min-w-0", missing && "[&_a]:italic")}>
        <RowTitle
          href={`/admin/pages/${page._id}?locale=${encodeURIComponent(shownLocale)}`}
          locale={titleLocale}
          muted={parts.borrowed}
        >
          {shownTitle}
        </RowTitle>
      </span>
      {missing && (
        <span className="text-xs text-muted-foreground">
          {t("notTranslatedSuffix")}
        </span>
      )}
      {otherLanguage && (
        <WrappingBadge muted>{shownLocale.toUpperCase()}</WrappingBadge>
      )}
    </div>
  )
}

function AddressLine({
  parts,
}: {
  parts: ReturnType<typeof useRowParts>
}) {
  const { t, address, isHome, missing, shownLocale } = parts
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {address.kind === "path" ? (
        <RowUrlName value={address.value} locale={shownLocale} />
      ) : address.kind === "none" ? (
        <span className="text-xs text-muted-foreground italic">
          {t("noAddress")}
        </span>
      ) : null}
      {isHome && !missing && (
        <WrappingBadge muted>{t("homePage")}</WrappingBadge>
      )}
    </div>
  )
}

function StatusBadge({ status, unavailable }: { status: RowStatus | "archived"; unavailable: boolean }) {
  const t = useTranslations("pages.list")
  const badge = (
      <Badge
        variant={status === "published" && !unavailable ? "default" : "secondary"}
        className="text-xs"
      >
        {unavailable ? t("rowStatus.unavailable") : statusLabel(t, status)}
      </Badge>
  )
  return unavailable ? (
    <div className="min-w-0 max-w-40">
      {badge}
      <p className="text-xs text-muted-foreground">{t("unavailableReason")}</p>
    </div>
  ) : badge
}

/** Unmount the reader when its fact is no longer needed, dropping kept data. */
function CheckedStatus({ page, locale, status }: {
  page: SnapshotListPage
  locale: string
  status: RowStatus | "archived"
}) {
  // A cleared Working Draft parent does not clear the published ancestry.
  // This child never skips: restoring a row starts with a fresh answer.
  const availability = useResilientQuery(pageAncestorAvailability, { pageId: page._id })
  if (status === "published" && (availability.error || availability.data === undefined)) return null
  return <StatusBadge status={status} unavailable={
    status === "published" && !availability.error && rowUnavailable(page, locale, availability.data)
  } />
}

/** One page, one language: the single-language view. */
function SingleRow({
  page,
  locale,
  ...common
}: Common & { page: SnapshotListPage; locale: string }) {
  const parts = useRowParts(page, locale, common, true)
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-accent/30">
      <div className="min-w-[140px] flex-1">
        <TitleLink page={page} parts={parts} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <AddressLine parts={parts} />
        </div>
      </div>
      <div className="ms-auto flex shrink-0 items-start gap-2 sm:-mt-0.5">
        {parts.needsAvailability
          ? <CheckedStatus page={page} locale={locale} status={parts.status} />
          : <StatusBadge status={parts.status} unavailable={false} />}
        <RowMenu
          page={page}
          locale={locale}
          status={parts.status}
          title={parts.shownTitle}
          isHome={parts.isHome}
          busy={common.pending.has(rowActionKey(page._id, locale))}
          duplicating={common.pending.has(duplicateActionKey(page._id))}
          actions={common.actions}
        />
      </div>
    </div>
  )
}

/** One language of a page inside its group: the all-languages view. */
function GroupRow({
  page,
  locale,
  ...common
}: Common & { page: SnapshotListPage; locale: string }) {
  const parts = useRowParts(page, locale, common)
  return (
    <div
      data-language={locale}
      style={{
        borderColor: "color-mix(in oklab, var(--border) 40%, transparent)",
      }}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-2 transition-colors first:pt-0 last:border-b-0 last:pb-0 hover:bg-accent/30"
    >
      <span className="w-6 shrink-0 text-xs font-medium text-muted-foreground">
        {locale.toUpperCase()}
      </span>
      <div className="flex min-w-[140px] flex-1 flex-col gap-0.5">
        <TitleLink page={page} parts={parts} />
        <AddressLine parts={parts} />
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {parts.needsAvailability
          ? <CheckedStatus page={page} locale={locale} status={parts.status} />
          : <StatusBadge status={parts.status} unavailable={false} />}
        <RowMenu
          page={page}
          locale={locale}
          status={parts.status}
          title={`${parts.shownTitle} (${locale.toUpperCase()})`}
          isHome={parts.isHome}
          busy={common.pending.has(rowActionKey(page._id, locale))}
          duplicating={common.pending.has(duplicateActionKey(page._id))}
          actions={common.actions}
        />
      </div>
    </div>
  )
}

/**
 * The snapshot Pages rows. `selected` is one site language or "all". An
 * archived page is a lifecycle state, not a per-language one, so it is one
 * row (in `archivedLocale`) with only whole-page actions.
 */
export function SnapshotPageRows({
  pages,
  selected,
  archivedLocale,
  ...common
}: Common & {
  pages: readonly SnapshotListPage[]
  selected: string
  archivedLocale: string
}) {
  return pages.map((page) => {
    if (page.status === "archived") {
      return (
        <SingleRow
          key={page._id}
          page={page}
          locale={archivedLocale}
          {...common}
        />
      )
    }
    if (selected !== "all") {
      return (
        <SingleRow key={page._id} page={page} locale={selected} {...common} />
      )
    }
    return <PageGroup key={page._id} page={page} {...common} />
  })
}

/** All languages: one visually separate group per page. */
function PageGroup({ page, ...common }: Common & { page: SnapshotListPage }) {
  const t = useTranslations("pages.list")
  const fallback = firstTitle(page, common.languages)
  return (
    <div
      role="group"
      aria-label={fallback?.title ?? t("untitled")}
      className="px-4 py-5"
    >
      {common.languages.map((locale) => (
        <GroupRow key={locale} page={page} locale={locale} {...common} />
      ))}
    </div>
  )
}

/** The confirmation before unpublishing one language of a page. */
export function UnpublishDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: UnpublishRequest | null
  onCancel(): void
  onConfirm(): void
}) {
  // A confirm keeps Radix focus; Cancel and Escape go back to the button
  // that opened the action (WCAG 2.4.3).
  const confirmedRef = useRef(false)
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      {request && (
        <AlertDialogContent
          className="data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-md"
          {...(request.body ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={() => {
            confirmedRef.current = false
          }}
          onCloseAutoFocus={(event) => {
            const target = request.returnFocusTo
            if (confirmedRef.current || !target?.isConnected) return
            event.preventDefault()
            target.focus()
          }}
        >
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="text-sm leading-none">
              {request.title}
            </AlertDialogTitle>
            {request.body === undefined ? null : request.warning ? (
              <AlertDialogDescription className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/8 p-3 text-destructive">
                <TriangleAlert
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden={true}
                />
                <span>{request.body}</span>
              </AlertDialogDescription>
            ) : (
              <AlertDialogDescription>{request.body}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{request.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant={request.warning ? "destructive" : "default"}
              onClick={() => {
                confirmedRef.current = true
                onConfirm()
              }}
            >
              {request.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}

/**
 * The snapshot rows with their per-language actions and the Unpublish
 * question. Everything an action needs is captured when it is chosen.
 */
export function SnapshotPagesBody({
  pages,
  selected,
  archivedLocale,
  languages,
  defaultLocale,
  homePageId,
  onArchive,
  onUnarchive,
  onTrash,
}: {
  pages: readonly SnapshotListPage[]
  selected: string
  archivedLocale: string
  languages: readonly string[]
  defaultLocale: string
  homePageId: Id<"pages"> | null | undefined
  onArchive(page: SnapshotListPage, title: string): void
  onUnarchive(page: SnapshotListPage, title: string): void
  onTrash(page: SnapshotListPage, title: string): void
}) {
  const t = useTranslations("pages.list")
  const displayError = useCaughtError()
  const lifecycleDialogs = usePageLifecycleDialogs()
  const rowActions = usePageRowActions()
  const [unpublishAsk, setUnpublishAsk] = useState<{
    request: UnpublishRequest
    target: UnpublishTarget
  } | null>(null)

  const actions: RowActions = {
    duplicate: (page, locale) => void rowActions.duplicate(page, locale, defaultLocale),
    publish(page, locale) {
      const entry = localeEntry(page, locale)
      if (entry) void rowActions.publish(publishTargetFor(page, entry))
    },
    unpublish(page, locale) {
      const entry = localeEntry(page, locale)
      const target = entry && unpublishTargetFor(page, entry)
      if (!entry || !target) return
      lifecycleDialogs
        .unpublish({
          pageId: page._id,
          locale,
          path: entry.path,
          languages,
          locales: page.locales,
        })
        .then(
          (request) => setUnpublishAsk({ target, request }),
          (error: unknown) =>
            toast.error(displayError(error, t("toast.unpublishFailed")))
        )
    },
    translate: (page, locale) => rowActions.openEditor(page._id, locale),
    archive: onArchive,
    unarchive: onUnarchive,
    trash: onTrash,
  }

  return (
    <>
      <SnapshotPageRows
        pages={pages}
        selected={selected}
        archivedLocale={archivedLocale}
        languages={languages}
        defaultLocale={defaultLocale}
        homePageId={homePageId}
        pending={rowActions.pending}
        actions={actions}
      />
      <UnpublishDialog
        request={unpublishAsk?.request ?? null}
        onCancel={() => setUnpublishAsk(null)}
        onConfirm={() => {
          if (unpublishAsk) void rowActions.unpublish(unpublishAsk.target)
          setUnpublishAsk(null)
        }}
      />
    </>
  )
}
