"use client"

import { useId, useImperativeHandle, useRef, useState, type Ref } from "react"
import { useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { PrePublishChecklistContent } from "./pre-publish-checklist"
import {
  buildPageReadinessSuggestions,
  type PageReadinessSuggestion,
} from "../lib/readiness"
import { useChecklistTarget } from "../lib/checklist-target"
import type { PrePublishChecklist } from "../lib/types"

const SUGGESTION_CLASS =
  "inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"

type PageReadinessContentProps = {
  checklist?: PrePublishChecklist
  checklistError?: boolean
  onRetry?(): void
  warningsAcknowledged: boolean
  canGenerateMeta: boolean
  isGeneratingMeta?: boolean
  onAction(suggestion: PageReadinessSuggestion): boolean | void | Promise<boolean | void>
}

export function PageReadinessContent({
  checklist,
  checklistError = false,
  onRetry,
  warningsAcknowledged,
  canGenerateMeta,
  isGeneratingMeta = false,
  onAction,
}: PageReadinessContentProps) {
  const t = useTranslations("editor.readiness")

  const resolveTarget = useChecklistTarget()

  if (checklistError) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-muted-foreground">
          {t("unavailable")}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
        >
          {t("retry")}
        </button>
        <p className="border-t pt-3 text-xs text-muted-foreground">
          {t("reportHint")}
        </p>
      </div>
    )
  }

  if (!checklist) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("checking")}
      </div>
    )
  }

  const suggestions = buildPageReadinessSuggestions(checklist, {
    canGenerateMeta,
    t: (key, values) => t(`suggestions.${key}`, values),
    resolveTarget,
  })

  return (
    <div className="space-y-4">
      <PrePublishChecklistContent
        checklist={checklist}
        warningsAcknowledged={warningsAcknowledged}
      />

      {suggestions.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <div className="text-xs font-semibold text-muted-foreground uppercase">
            {t("nextSteps")}
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((suggestion) => {
              const key =
                suggestion.id === "review-locale" || suggestion.id === "open-locale"
                  ? `${suggestion.id}:${suggestion.locale}`
                  : suggestion.id
              const generating =
                suggestion.id === "generate-meta" && isGeneratingMeta
              if (suggestion.id === "open-locale")
                return (
                  // A real link (new tab, copy address); a plain click switches
                  // the tab in place so unsaved edits stay in this editor.
                  <a
                    key={key}
                    href={suggestion.href}
                    onClick={(event) => {
                      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                      event.preventDefault()
                      void onAction(suggestion)
                    }}
                    className={SUGGESTION_CLASS}
                  >
                    {suggestion.label}
                  </a>
                )
              return (
                <button
                  key={key}
                  type="button"
                  disabled={generating}
                  onClick={() => void onAction(suggestion)}
                  className={SUGGESTION_CLASS}
                >
                  {suggestion.id === "generate-meta" && (
                    <Sparkles className="size-3.5" />
                  )}
                  {generating ? t("generating") : suggestion.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <p className="border-t pt-3 text-xs text-muted-foreground">
        {t("reportHint")}
      </p>
    </div>
  )
}

export type PageReadinessHandle = { open(): void }

export function PageReadinessTrigger({
  checklist,
  checklistError = false,
  onRetry,
  warningsAcknowledged,
  canGenerateMeta,
  isGeneratingMeta,
  onAction,
  ref,
}: PageReadinessContentProps & { ref?: Ref<PageReadinessHandle> }) {
  const t = useTranslations("editor.readiness")
  const [open, setOpen] = useState(false)
  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), [])
  const skipFocusReturn = useRef(false)
  const titleId = useId()
  const blockerCount = checklist?.blockers.length ?? 0
  const warningCount = checklist?.warnings.length ?? 0
  const label = checklistError
    ? t("unavailableShort")
    : !checklist
      ? t("checkingShort")
      : blockerCount > 0
        ? t("blockerCount", { count: blockerCount })
        : warningCount > 0
          ? t("warningCount", { count: warningCount })
          : t("readyShort")
  const Icon = checklistError
    ? AlertTriangle
    : !checklist
      ? Loader2
      : blockerCount > 0 || warningCount > 0
        ? AlertTriangle
        : CheckCircle2
  const iconClassName =
    checklistError || blockerCount > 0
      ? "size-3.5 text-destructive"
      : !checklist
        ? "size-3.5 animate-spin"
        : blockerCount > 0
          ? "size-3.5 text-destructive"
          : warningCount > 0
            ? "size-3.5 text-amber-600"
            : "size-3.5 text-emerald-600"

  async function handleAction(suggestion: PageReadinessSuggestion) {
    if (suggestion.id === "focus-field" || suggestion.id === "focus-title" || suggestion.id === "focus-address") {
      // An item whose address cannot be resolved leaves the report open.
      skipFocusReturn.current = true
      if (await onAction(suggestion) === false) {
        skipFocusReturn.current = false
        return
      }
      setOpen(false)
      return
    }
    setOpen(false)
    await onAction(suggestion)
  }

  function handleRetry() {
    setOpen(false)
    onRetry?.()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${t("title")}: ${label}`}
          title={`${t("title")}: ${label}`}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md text-xs transition-colors hover:bg-accent sm:h-8 sm:min-h-8 sm:min-w-0 sm:border sm:px-2.5"
        >
          <Icon aria-hidden={true} className={iconClassName} />
          {!checklistError && blockerCount + warningCount > 0 && (
            <span aria-hidden={true} className="sm:hidden">
              {blockerCount + warningCount}
            </span>
          )}
          <span className="hidden sm:inline">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-labelledby={titleId}
        onCloseAutoFocus={(event) => {
          if (skipFocusReturn.current) event.preventDefault()
          skipFocusReturn.current = false
        }}
        align="end"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-96 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-3"
      >
        <div className="space-y-3">
          <div>
            <div
              id={titleId}
              className="text-xs font-semibold text-muted-foreground uppercase"
            >
              {t("title")}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("description")}
            </p>
          </div>
          <PageReadinessContent
            checklist={checklist}
            checklistError={checklistError}
            onRetry={handleRetry}
            warningsAcknowledged={warningsAcknowledged}
            canGenerateMeta={canGenerateMeta}
            isGeneratingMeta={isGeneratingMeta}
            onAction={handleAction}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
