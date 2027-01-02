"use client"

import { usePageAddressMessages } from "@/lib/admin/page-address-messages"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { useConvex, useMutation, useQuery } from "convex/react"
import { toast } from "@/lib/toast"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type {
  AdminPageLocale,
  SnapshotAdminPageRow,
} from "@/convex/cms/publication"
import { revalidatePagePaths } from "@/app/(core)/admin/(authenticated)/pages/actions"
import { useConfirm } from "@/components/providers/confirm-provider"
import {
  confirmCurrentPrePublishReadiness,
  usePrePublishReadinessCopy,
} from "@/components/admin/page-editor/lib/pre-publish-readiness"
import {
  sourcePublicationWarning,
  type SourcePublicationNotice,
} from "@/components/admin/page-editor/language-notice"
import { pageSaveErrorMessage } from "@/components/admin/page-editor/hooks/use-page-save"
import { publishBlockerMessage } from "@/components/admin/page-editor/lib/checklist"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { usePublishedInHiddenLanguage } from "./hidden-language-message"
import { duplicateOpeningLocale } from "./pages-list-locales"
import { rowErrorKind } from "./pages-list-errors"
import { useChecklistTarget } from "./page-editor/lib/checklist-target"
import { useTranslationOffMessage } from "./content-types/content-type-names"

const PUBLISH_BLOCKERS_TOAST_PREFIX = "publish-blockers"

/** The tokens a Publish needs, captured when the row action is chosen. */
export type PublishTarget = {
  pageId: Id<"pages">
  locale: string
  pageType?: string
  title?: string
  expectedDraftGeneration: number
  expectedSharedDraftGeneration: number
  expectedPublicGeneration: number
  expectedLifecycleGeneration: number
  expectedReleaseGeneration: number
}

/** The tokens an Unpublish needs, captured when the row action is chosen. */
export type UnpublishTarget = {
  pageId: Id<"pages">
  locale: string
  expectedSnapshotId: Id<"pagePublishedSnapshots">
  expectedPublicGeneration: number
  expectedLifecycleGeneration: number
}

type RowPage = Pick<
  SnapshotAdminPageRow,
  "_id" | "lifecycleGeneration" | "sharedDraftGeneration"
> & { pageType?: string }

export function publishTargetFor(
  page: RowPage,
  entry: AdminPageLocale
): PublishTarget {
  return {
    pageId: page._id,
    ...(entry.title ? { title: entry.title } : {}),
    ...(page.pageType ? { pageType: page.pageType } : {}),
    locale: entry.locale,
    expectedDraftGeneration: entry.draftGeneration,
    expectedSharedDraftGeneration: page.sharedDraftGeneration,
    expectedPublicGeneration: entry.publicGeneration,
    expectedLifecycleGeneration: page.lifecycleGeneration,
    expectedReleaseGeneration: entry.releaseGeneration,
  }
}

export function unpublishTargetFor(
  page: RowPage,
  entry: AdminPageLocale
): UnpublishTarget | null {
  if (!entry.currentSnapshotId) return null
  return {
    pageId: page._id,
    locale: entry.locale,
    expectedSnapshotId: entry.currentSnapshotId,
    expectedPublicGeneration: entry.publicGeneration,
    expectedLifecycleGeneration: page.lifecycleGeneration,
  }
}

export function rowActionKey(pageId: string, locale: string): string {
  return `${pageId}:${locale}`
}

export function duplicateActionKey(pageId: string): string {
  return `duplicate:${pageId}`
}

/**
 * Per-language Publish and Unpublish for a Pages list row (snapshot sites).
 * Every call carries the exact token tuple captured when the action was
 * chosen; a stale refusal is reported, never retried, and no generation is
 * guessed locally (the reactive list brings the new values).
 */
export function usePageRowActions() {
  const router = useRouter()
  const convex = useConvex()
  const confirm = useConfirm()
  const t = useTranslations("pages.list")
  const tSave = useTranslations("editor.pageSave")
  const displayError = useCaughtError()
  const translationOffMessage = useTranslationOffMessage()
  const config = useQuery(api.cms.settings.getSiteConfig)
  const publishedInHiddenLanguage = usePublishedInHiddenLanguage(config)
  const addressMessages = usePageAddressMessages(config?.defaultLocale ?? "en")
  const readiness = usePrePublishReadinessCopy()
  const resolveTarget = useChecklistTarget()
  const tPrePublish = useTranslations("editor.prePublish")
  const publishAttempts = useRef(new Map<string, number>())
  const blockerExits = useRef(new Map<string, number>())
  const blockerTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const timers = blockerTimers.current
    return () => { for (const timer of timers.values()) clearTimeout(timer) }
  }, [])
  const publishLocale = useMutation(api.cms.publication.publishLocale)
  const duplicatePage = useMutation(api.cms.publication.duplicatePage)
  const withdrawLocale = useMutation(api.cms.publication.withdrawLocale)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const pendingRef = useRef(new Set<string>())
  const [acknowledged, setAcknowledged] = useState<Record<string, string>>({})

  function begin(key: string): boolean {
    if (pendingRef.current.has(key)) return false
    pendingRef.current.add(key)
    setPending(new Set(pendingRef.current))
    return true
  }
  function end(key: string) {
    pendingRef.current.delete(key)
    setPending(new Set(pendingRef.current))
  }

  function failureMessage(
    error: unknown,
    fallback: string,
    pageType?: string,
    publishing = false
  ): string {
    const address = addressMessages.publish(error, fallback, pageType)
    if (address !== fallback) return address
    switch (rowErrorKind(error)) {
      case "stale":
        return tSave("changedElsewhere")
      case "ancestryInUse":
        return t("toast.ancestryInUse")
      case "homeMustBeRoot":
        return t("toast.homeMustBeRoot")
      case "releaseReplacement":
        return t("toast.releaseReplacement")
      default:
        // Anything else is worded as the editor words it (linked pages that
        // are not published in this language, and so on). An empty address
        // refuses Publish as PAGE_PUBLISH_BLOCKED (missing_address), worded
        // by the checklist copy before this fallback.
        return pageSaveErrorMessage(error, displayError(error, fallback, false, publishing), {
          PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE: tSave(
            "publication.targetLocaleUnavailable"
          ),
          PUBLICATION_REFERENCE_TARGET_MISSING: tSave(
            "publication.targetMissing"
          ),
          PUBLICATION_REFERENCE_LIMIT: tSave("publication.referenceLimit"),
          PAGE_HOME_LIFECYCLE_REFUSED: tSave("homeArchiveRefused"),
          PUBLICATION_MEDIA_REFERENCE_MISSING: tSave("publication.imageMissing"),
          PUBLICATION_MEDIA_STORAGE_MISSING: tSave("publication.imageMissing"),
          MEDIA_TRASHED: tSave("publication.imageInTrash", { code: "MEDIA_TRASHED" }),
          CONTENT_TYPE_TRANSLATION_OFF: translationOffMessage(
            pageType ?? "page"
          ),
        })
    }
  }

  function openEditor(pageId: string, locale: string, fix = false) {
    router.push(`/admin/pages/${pageId}?locale=${encodeURIComponent(locale)}${fix ? "&fix=first-blocker" : ""}`)
  }

  async function ready(target: PublishTarget, attempt: number): Promise<boolean> {
    const key = rowActionKey(target.pageId, target.locale)
    let notice: SourcePublicationNotice
    try {
      notice = await convex.query(api.cms.language.getSourcePublicationNotice, {
        pageId: target.pageId,
      })
    } catch {
      // Fail closed: without the notice the language-change warning is unknown.
      toast.error(readiness.copy.loadFailed)
      return false
    }
    return confirmCurrentPrePublishReadiness({
      convex,
      pageId: target.pageId,
      locale: target.locale,
      languageWarning: sourcePublicationWarning(
        notice,
        readiness.languageChange
      ),
      confirm,
      acknowledgedWarningKey: acknowledged[key] ?? null,
      acknowledgeWarnings: (warningKey) =>
        setAcknowledged((current) => ({ ...current, [key]: warningKey })),
      itemMessage: readiness.itemMessage,
      copy: readiness.copy,
      onBlockers: (count, first) => {
        const isLatest = () => publishAttempts.current.get(target.pageId) === attempt
        if (!isLatest()) return
        const id = `${PUBLISH_BLOCKERS_TOAST_PREFIX}:${target.pageId}`
        const blocker = resolveTarget(first, target.locale, readiness.itemMessage(first))
        const show = () => {
          if (!isLatest()) return
          toast.error(t("toast.publishBlockers", {
            title: target.title ?? t("untitled"), reason: blocker.reason.replace(/\.$/u, ""), count: count - 1,
          }), {
            id,
            // Sonner #791/#730: never update an id while its old host exits.
            // v2.0.8 unmounts after 200 ms; keep this adaptation at this caller.
            onDismiss: () => { blockerExits.current.set(id, Date.now() + 250) },
            action: {
              label: tPrePublish("goToField"),
              onClick: () => {
                blockerExits.current.set(id, Date.now() + 250)
                openEditor(target.pageId, target.locale, true)
              },
            },
          })
        }
        const pending = blockerTimers.current.get(id)
        if (pending) clearTimeout(pending)
        const remaining = (blockerExits.current.get(id) ?? 0) - Date.now()
        if (remaining > 0) {
          blockerTimers.current.set(id, setTimeout(() => {
            blockerTimers.current.delete(id)
            show()
          }, remaining))
        } else show()
      },
    })
  }

  async function publish(target: PublishTarget) {
    const key = rowActionKey(target.pageId, target.locale)
    if (!begin(key)) return
    const attempt = (publishAttempts.current.get(target.pageId) ?? 0) + 1
    publishAttempts.current.set(target.pageId, attempt)
    try {
      if (await ready(target, attempt)) {
        await publishLocale({
          pageId: target.pageId,
          locale: target.locale,
          expectedDraftGeneration: target.expectedDraftGeneration,
          expectedSharedDraftGeneration: target.expectedSharedDraftGeneration,
          expectedPublicGeneration: target.expectedPublicGeneration,
          expectedLifecycleGeneration: target.expectedLifecycleGeneration,
          expectedReleaseGeneration: target.expectedReleaseGeneration,
        })
        await revalidatePagePaths(target.pageId).catch(() => undefined)
        toast.success(
          publishedInHiddenLanguage(target.pageId, target.locale) ??
            t("toast.published", { locale: target.locale.toUpperCase() })
        )
        router.refresh()
      }
    } catch (error) {
      toast.error(
        publishBlockerMessage(error, readiness.itemMessage) ??
          failureMessage(error, t("toast.publishFailed"), target.pageType, true)
      )
    }
    end(key)
  }

  async function duplicate(page: SnapshotAdminPageRow, locale: string, defaultLocale: string) {
    const key = duplicateActionKey(page._id)
    if (!begin(key)) return
    try {
      const result = await duplicatePage({
        pageId: page._id,
        locale: duplicateOpeningLocale(page, locale, defaultLocale),
      })
      toast.success(t("toast.copyCreated"))
      router.push(`/admin/pages/${result.pageId}?locale=${encodeURIComponent(result.locale)}&panel=settings`)
    } catch (error) {
      toast.error(displayError(error, t("toast.duplicateFailed"), true))
    } finally {
      end(key)
    }
  }

  async function unpublish(target: UnpublishTarget) {
    const key = rowActionKey(target.pageId, target.locale)
    if (!begin(key)) return
    try {
      await withdrawLocale({
        pageId: target.pageId,
        locale: target.locale,
        expectedSnapshotId: target.expectedSnapshotId,
        expectedPublicGeneration: target.expectedPublicGeneration,
        expectedLifecycleGeneration: target.expectedLifecycleGeneration,
      })
      await revalidatePagePaths(target.pageId).catch(() => undefined)
      toast.success(
        t("toast.unpublished", { locale: target.locale.toUpperCase() })
      )
      router.refresh()
    } catch (error) {
      toast.error(failureMessage(error, t("toast.unpublishFailed")))
    }
    end(key)
  }

  return { pending, publish, unpublish, duplicate, openEditor }
}
