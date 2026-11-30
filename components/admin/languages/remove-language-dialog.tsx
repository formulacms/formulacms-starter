"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useLanguageRun, languagesErrorMessage, removalMessageValues } from "./errors"
import {
  RemovalReview,
  recordReceipts,
  useReviewPages,
} from "./impact-review"
import { commandTokenArgs } from "./tokens"
import type {
  ImpactPreview,
  LanguagesActions,
  LanguagesQueries,
  LanguagesState,
} from "./types"

/**
 * Remove a language. The existing removal preview supplies the counts and the
 * list to check; nothing is deleted. Two languages go through the combined
 * command that also returns the site to one language.
 */
export function RemoveLanguageDialog({
  locale,
  state,
  actions,
  queries,
  needsAdoption = false,
  onClose,
}: {
  locale: string
  state: LanguagesState
  actions: LanguagesActions
  queries: LanguagesQueries
  /**
   * The site has several languages but is not adopted yet. The counting
   * preview needs it adopted, so that step waits for the owner's click here
   * and nothing is written when the menu item is chosen.
   */
  needsAdoption?: boolean
  onClose: () => void
}) {
  const t = useTranslations("settings.multilingualLanguages")
  const run = useLanguageRun()
  const adminLocale = useLocale()
  const countingId = useId()
  const languageValues = removalMessageValues(t, locale, adminLocale)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<ImpactPreview["previewId"] | null>(
    null
  )
  const [adopted, setAdopted] = useState(!needsAdoption)
  const started = useRef(false)
  const preview =
    previewId === null
      ? undefined
      : state.latestPreviews.find((entry) => entry.previewId === previewId)
  const review = useReviewPages(
    preview?.pageCount ?? 0,
    (preview?.reviewedThroughOrdinal ?? -1) + 1
  )
  const reviewReady =
    preview !== undefined && preview.phase === "complete" && review.status.ready
  const lastExtra = state.enabledLocales.length === 2

  // Two kinds of expiring impact preview start here, and neither removes a
  // language or touches the Modules switch before "Remove" is confirmed:
  // - on an adopted site, opening the dialog starts the preview;
  // - on an older unadopted multi-language site, "Count what is affected"
  //   adopts the site first (multi-language sites run under Multilingual),
  //   then starts it.
  useEffect(() => {
    if (!adopted || started.current) return
    started.current = true
    run(() => actions.startLanguageImpactPreview({ kind: "remove", locale }))
      .then((result) => {
        if (result) setPreviewId(result.previewId)
      })
      .catch((caught: unknown) => setError(languagesErrorMessage(t, caught, removalMessageValues(t, locale, adminLocale))))
  }, [actions, locale, adminLocale, t, adopted, run])

  async function prepare() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const prepared = await run(() =>
        actions.prepareLanguageChange(commandTokenArgs(state))
      )
      if (!prepared) return
      setAdopted(true)
    } catch (caught) {
      setError(languagesErrorMessage(t, caught, removalMessageValues(t, locale, adminLocale)))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (busy || !preview || !reviewReady) return
    setBusy(true)
    setError(null)
    const claim = {
      previewId: preview.previewId,
      expectedDigest: preview.digest,
      expectedCount: preview.count,
    }
    try {
      const recorded = await recordReceipts(review.status.receipts, (receipt) =>
        run(() =>
          actions.recordLanguageImpactReview({
            previewId: preview.previewId,
            ...receipt,
          })
        ).then((result) => result ?? { stale: true as const })
      )
      if (!recorded) {
        setError(t("errors.stale"))
        return
      }
      const removed = lastExtra
        ? await run(() => actions.removeLastExtraLanguage(claim))
        : await run(() => actions.removeLanguage(claim))
      if (!removed) return
      toast.success(t("remove.removed", languageValues))
      onClose()
    } catch (caught) {
      setError(languagesErrorMessage(t, caught, removalMessageValues(t, locale, adminLocale)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          const trigger = document.getElementById(`language-actions-${locale}`)
          if (trigger) {
            event.preventDefault()
            trigger.focus()
          }
        }}
      >
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{t("remove.title", languageValues)}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("remove.description", languageValues)}
          </DialogDescription>
        </DialogHeader>

        {adopted && preview !== undefined && (
          <RemovalReview
            preview={preview}
            queries={queries}
            review={review}
            language={languageValues}
            addressContext={{ locale, defaultLocale: state.defaultLocale ?? locale }}
          />
        )}

        <div className="flex shrink-0 flex-col gap-3">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <p className="text-sm text-muted-foreground">{t("remove.consequence", languageValues)}</p>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t("cancel")}
            </Button>
            <div className="flex min-w-0 flex-col gap-1">
              {adopted && !reviewReady && !error && (
                <p id={countingId} role="status" className="text-xs text-muted-foreground">
                  {t("remove.counting")}
                </p>
              )}
              {adopted ? (
                <Button
                  variant="destructive"
                  className="h-auto min-h-9 whitespace-normal"
                  disabled={busy || !reviewReady}
                  aria-describedby={!reviewReady && !error ? countingId : undefined}
                  onClick={() => void remove()}
                >
                  {t("remove.confirm", languageValues)}
                </Button>
              ) : (
                <Button disabled={busy} onClick={() => void prepare()}>
                  {t("remove.continue")}
                </Button>
              )}
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
