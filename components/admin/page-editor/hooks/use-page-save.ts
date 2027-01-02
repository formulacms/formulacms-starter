"use client"

import type { PageHeadingContent } from "@/convex/lib/contentTypes/perLanguageFields"

import { usePageAddressMessages } from "@/lib/admin/page-address-messages"

import { prepareBlockTitles } from "@/lib/rich-text/title-write"
import { writeFieldMap } from "@/convex/lib/richtext/write"
import type { TitleWriteReport } from "@/convex/lib/richtext/write"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { ConvexError } from "convex/values"
import { hasErrorCode } from "../../pages-list-errors"
import { useTranslationOffMessage } from "../../content-types/content-type-names"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PerLanguageSeo } from "@/convex/lib/contentTypes/perLanguageFields"
import type { FunctionArgs } from "convex/server"
import type { Block } from "@/convex/lib/blocks"
import {
  comparableValue,
  type Primitive,
} from "@/convex/lib/blocks/primitives"
import {
  adminContentTypeSharedFields,
  adminContentTypeLocalizedFields,
} from "@/lib/admin/content-types"
import {
  extractSharedFieldValues,
  extractLocalizedFieldValues,
} from "../lib/descriptor-values"
import { getTitle, slugify } from "../lib/content"
import { normalizePageSlugForSave } from "@/convex/lib/contentTypes/routing"
import { SYSTEM_OWNED_SHARED_FIELDS } from "../lib/system-owned-fields"
import type { Locale } from "@/lib/i18n/config"
import type { PageDraftHandoff } from "../lib/page-draft-handoff"
import { revalidatePagePaths } from "@/app/(core)/admin/(authenticated)/pages/actions"
import type { Buffered, RecoveryBase } from "../lib/publication-base"
import {
  clearRecoveryDraft,
  consumeRecoveryDraft,
  retainRecoveryDraft,
  sameRecoveryDraft,
  isRecoveryBaseCurrent,
  readRecoveryDraft,
  readPendingRecoveryDraft,
  sameDraftSnapshot,
  snapshotForDraft,
  writeRecoveryDraft,
} from "../lib/recovery"
import {
  type CopiedLanguageValues,
  type Page,
  type PageEditorRecoveryDraft,
  staleSaveMessage,
  refreshedPublishMessage,
} from "../lib/types"
import { hasBlockBody } from "@/convex/lib/pages/blockBodyContent"

const UNMOUNTED_SCOPE = Symbol("unmounted page editor")
type EditorScope = { key: string; generation: number }

/**
 * Save/publish/discard commands for the page editor.
 *
 * The editor saves drafts through `saveSnapshotDraft` (content, shared
 * fields, address and hierarchy). The three commands below are the
 * editor's own wrappers around the publishing commands; each type says only
 * what the hook passes and reads.
 *
 * The editor has no Scheduling: this hook
 * never writes `scheduledAt` or `expiresAt`.
 */
/** Publishes the current language. */
export type PublishPage = (args: {
  pageId: Id<"pages">
}) => Promise<{ updatedAt: number }>

/** Discards the current language's draft. */
export type DiscardDraft = (args: { pageId: Id<"pages"> }) => Promise<null>

/** Unpublishes ("draft"), restores ("draft") or archives the page. */
export type UpdatePage = (args: {
  id: Id<"pages">
  status: "draft" | "archived"
  expectedUpdatedAt: number
}) => Promise<{ updatedAt: number }>

type SnapshotEditorArgs = FunctionArgs<
  typeof api.cms.publication.saveEditorDraft
>

export type SaveSnapshotEditorDraft = (
  args: {
    expectedPresentationCatalogRevision?: string
    shared?: Omit<NonNullable<SnapshotEditorArgs["shared"]>, "expectedGeneration">
    localized?: Omit<
      NonNullable<SnapshotEditorArgs["localized"]>,
      "expectedGeneration"
    >
  },
  // The target-language adapter uses separate transactions. Report its first
  // commit even if the following shared transaction fails.
  onLocalizedSaved?: () => void
) => Promise<{ updatedAt: number; slug?: string }>

type RouterRefresh = {
  refresh(): void
}

const IMAGE_MISSING_MESSAGE =
  "An image on this page was deleted from the media library. Remove or replace it, then try again."

const PUBLICATION_ERROR_MESSAGES = {
  PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE:
    "A referenced page isn't published in this language. Publish it first, then try again.",
  PUBLICATION_REFERENCE_TARGET_MISSING:
    "A referenced page no longer exists. Replace the reference, then try again.",
  PUBLICATION_REFERENCE_LIMIT:
    "This page has too many linked items to publish. Remove some links or related pages, then try again.",
  // The server backstop for a save with no address; the editor normally
  // refuses it first, so this covers a draft that slipped past that check.
  SLUG_REQUIRED: "Give the page an address before saving.",
  // The home page stays published in every enabled language.
  PAGE_HOME_LIFECYCLE_REFUSED:
    "The home page stays published. It can’t be unpublished, archived or moved to trash.",
  // Save and Publish both refuse an image whose media item or file is gone.
  // An identity mismatch is not a deletion, so it keeps the generic message.
  PUBLICATION_MEDIA_REFERENCE_MISSING: IMAGE_MISSING_MESSAGE,
  PUBLICATION_MEDIA_STORAGE_MISSING: IMAGE_MISSING_MESSAGE,
  MEDIA_TRASHED:
    "This image is in the Trash. Restore it from the Trash, or choose another image. (MEDIA_TRASHED)",
  // ADR-0037 amendment (2026-11-17): publish and AI translation refuse a
  // language that the content type's translation switch hides.
  CONTENT_TYPE_TRANSLATION_OFF:
    "Not shown on the site: translation is off for this content type.",
  // Step 1 write check: an icon field holds a name that is not in the icon list.
  ICON_MEDIA_INVALID:
    "An icon on this page is not in the icon list. Choose another icon, then try again.",
  ICON_NAME_UNKNOWN:
    "An icon on this page is not in the icon list. Choose another icon, then try again.",
} as const satisfies Readonly<Record<string, string>>

type PublicationErrorCode = keyof typeof PUBLICATION_ERROR_MESSAGES

function isPublicationErrorCode(value: string): value is PublicationErrorCode {
  return Object.hasOwn(PUBLICATION_ERROR_MESSAGES, value)
}

function knownPublicationErrorCode(
  error: unknown
): PublicationErrorCode | null {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return isPublicationErrorCode(error.data) ? error.data : null
  }
  // Some transports preserve only the formatted Error message. Read it only
  // to recover a known stable code; never render the server message itself.
  if (error instanceof Error) {
    const code = Object.keys(PUBLICATION_ERROR_MESSAGES).find((candidate) =>
      error.message.includes(candidate)
    )
    return code && isPublicationErrorCode(code) ? code : null
  }
  return null
}

const STALE_SAVE_CODES: readonly string[] = [
  "PAGE_LOCALE_DRAFT_STALE",
  "PAGE_SHARED_DRAFT_STALE",
  "PAGE_PUBLICATION_LIFECYCLE_STALE",
]

/**
 * Whether a failed save was refused because another tab or session changed the
 * page first. Convex documents `ConvexError.data` as the stable application
 * error payload, so it is read first; the formatted message is the fallback for
 * transports that keep only the message
 * (https://docs.convex.dev/functions/error-handling/application-errors).
 */
export function isStaleSaveError(error: unknown): boolean {
  return (
    STALE_SAVE_CODES.some((code) => hasErrorCode(error, code)) ||
    (error instanceof Error && error.message.includes(staleSaveMessage))
  )
}

export function pageSaveErrorMessage(
  error: unknown,
  fallback: string,
  // A caller whose actions cannot meet a code leaves it out.
  messages: Readonly<
    Partial<Record<PublicationErrorCode, string>>
  > = PUBLICATION_ERROR_MESSAGES
): string {
  const code = knownPublicationErrorCode(error)
  return (code && messages[code]) ?? fallback
}

export type PageSaveDraft = PageHeadingContent & {
  removedTitleLinks?: TitleWriteReport[]
  inlineConflicts?: PageEditorRecoveryDraft["inlineConflicts"]
  title: string
  slug: string
  slugLinked?: boolean
  addressWasTyped?: boolean
  pageType: Page["pageType"]
  parentId: string
  metaTitle: string
  metaDescription: string
  blocks: Block[]
  seoNoIndex: boolean
  seoNoFollow: boolean
  seoOgTitle: string
  seoOgDescription: string
  seoOgImage: string
  /** Descriptor-generic field bags. Values keyed by the
   *  descriptor field name, filled from primitive defaults when unset. */
  sharedFieldValues: Record<string, unknown>
  localizedFieldValues: Record<string, unknown>
  /** Values copied from another language that the editor has no field for. */
  copiedLanguageValues?: CopiedLanguageValues
}

export type RetainedPageSaveBase = {
  locale: Locale
  snapshot: string
  stagingUpdatedAt: number | undefined
  pageUpdatedAt: number
}

export type RetainedSharedPageSaveDraft = Buffered<{
  values: ReturnType<typeof sharedDraftValues>
  baseline: ReturnType<typeof sharedDraftValues>
  saveBase: RetainedPageSaveBase
}>

type UsePageSaveOptions = {
  /** The host knows whether this locale owns the base address (including Home). */
  localeOwnsBaseSlug?(locale: Locale): boolean
  page: Page
  defaultLocale: Locale
  currentLocale: Locale
  /** A tab return already has live text; storage remains a reload backup. */
  hasLiveLocaleBuffer?(locale: Locale): boolean
  initialPageDraftHandoff: PageDraftHandoff | null
  draft: PageSaveDraft
  retainedSaveBase?: RetainedPageSaveBase
  retainedSharedDraft?: RetainedSharedPageSaveDraft
  recoveryDraftForFlush?(draft: PageSaveDraft): PageSaveDraft
  /** Held base when the editor mounted (state, safe to read in render). */
  initialSavedRecoveryBase?: RecoveryBase | null
  /** Current held base; call only outside render (effects, handlers). */
  getSavedRecoveryBase?(): RecoveryBase | null
  /** Provided by the editor, whose held base owns snapshot save expectations. */
  getRecoveryBase?(locale: Locale): RecoveryBase | null
  getSharedRefusalBase?(): RecoveryBase | undefined
  /** Counts every write to the editor's draft fields, synchronously. A change
   *  in the count means typing landed that `draftRef` (updated in an effect)
   *  has not seen yet. */
  getDraftWriteCount?(): number
  /** Flush/refuse active composition, then capture the parent-owned draft. */
  onPreparedDraft?(draft: PageSaveDraft): void
  captureDraft?(
    draft: PageSaveDraft,
    isCurrent: () => boolean
  ): PageSaveDraft | null | Promise<PageSaveDraft | null>
  /** Runs only when a localized write (title, content or address) is about to
   *  be sent; shared-field-only saves and unchanged drafts never reach it.
   *  `snapshot` is true on the snapshot-authority path; `addressCleared` is
   *  true when the default locale's saved address was emptied. Return true
   *  when the draft was refused and the caller has already shown its
   *  feedback. */
  refuseDraft?(
    draft: PageSaveDraft,
    context: { snapshot: boolean; addressCleared: boolean }
  ): boolean
  presentationCatalogRevision?: string
  /** ADR-0041 §Migration step 2 (item 1) — the editor's reader is the
   *  staged overlay (`pages.getForEdit`). These props are the initial
   *  values from that read. `hasStaging` is the open language's own
   *  "Unpublished changes" state (the editor keeps it per language), with a
   *  saved shared field that its live version lacks. `stagingUpdatedAt`
   *  seeds the staging-row OCC token. Undefined `stagingUpdatedAt` =
   *  lazy-create (there is no staging row yet). */
  hasStaging: boolean
  /** The open language's own unpublished text, without a saved shared field.
   *  It gates Discard, which undoes only that text. Defaults to `hasStaging`. */
  hasOwnDraft?: boolean
  stagingUpdatedAt: number | undefined
  saveSnapshotDraft: SaveSnapshotEditorDraft
  refuseAddress?(slug: string, isCurrent: () => boolean): boolean | Promise<boolean>
  addressIntent?(): "typed" | "generated"
  onAddressAllocated?(slug: string, wanted: string): void
  publishPage: PublishPage
  discardDraft: DiscardDraft
  updatePage: UpdatePage
  /** Refresh the editor lock immediately before a staged write.
   *
   *  `updateDraft` hard-gates on holding the lock (ADR-0041 §4), and the
   *  heartbeat that renews it is skipped while the tab is hidden — so a user
   *  who switches apps for longer than `PAGE_LOCK_ACTIVE_MS` and comes back
   *  can out-race the visibilitychange beat and hit "Reacquire the editor
   *  lock before saving". Beating here makes the lock fresh at the moment it
   *  is actually checked instead of relying on that race. Cheap: one mutation
   *  per user-initiated save, not per keystroke. Returns false when another
   *  editor legitimately holds the lock, so the caller can surface the normal
   *  take-over affordance rather than a stale-lock error. */
  refreshEditorLock(): Promise<boolean>
  setSavedSlugByLocale(
    update: (previous: Record<string, string>) => Record<string, string>
  ): void
  confirmPrePublishReadiness(): Promise<boolean>
  publishRefusalMessage?(error: unknown): string | undefined
  /** Another sentence than "Page published", when one is needed. */
  publishedMessage?(): string | undefined
  confirmDiscard(kind: "published" | "never-published"): Promise<boolean>
  onSaveConflict(): Promise<void>
  /** The tags that the server still has to answer for; false when it refused one. */
  pendingTags?(): Promise<boolean> | undefined
  router: RouterRefresh
}

// The social image is the one shared search and social value; the others
// belong to each language (ADR-0037 amendment, 2026-11-17).
type SharedDraftValues = Pick<
  PageSaveDraft,
  | "pageType"
  | "parentId"
  | "seoOgImage"
  | "sharedFieldValues"
>

export function sharedDraftValues(draft: SharedDraftValues) {
  return {
    pageType: draft.pageType,
    parentId: draft.parentId,
    seoOgImage: draft.seoOgImage,
    sharedFieldValues: draft.sharedFieldValues,
  }
}

function savedBaselineSnapshot(
  page: Page,
  defaultLocale: Locale,
  currentLocale: Locale,
  ownsBaseSlug = true
): string {
  // A cached or recovered draft is never evidence of persistence. Use the
  // same stored values and descriptor defaults as a fresh editor mount.
  const localeContent = page.content?.[currentLocale] as
    | {
        metaTitle?: string
        metaDescription?: string
        blocks?: Block[]
        seo?: PerLanguageSeo
      }
    | undefined
  return snapshotForDraft({
    title: getTitle(page, currentLocale),
    slug:
      page.localizedSlugs?.[currentLocale] ||
      (currentLocale === defaultLocale && ownsBaseSlug
        ? (page.slug ?? "")
        : slugify(getTitle(page, currentLocale))),
    pageType: page.pageType,
    parentId: page.parentId ?? "",
    metaTitle: localeContent?.metaTitle ?? "",
    metaDescription: localeContent?.metaDescription ?? "",
    blocks: localeContent?.blocks ?? [],
    seoNoIndex: localeContent?.seo?.noIndex ?? false,
    seoNoFollow: localeContent?.seo?.noFollow ?? false,
    seoOgTitle: localeContent?.seo?.ogTitle ?? "",
    seoOgDescription: localeContent?.seo?.ogDescription ?? "",
    seoOgImage: page.seo?.ogImage ?? "",
    sharedFieldValues: extractSharedFieldValues(
      page,
      adminContentTypeSharedFields(page.pageType)
    ),
    localizedFieldValues: extractLocalizedFieldValues(
      page,
      adminContentTypeLocalizedFields(page.pageType),
      currentLocale
    ),
  })
}

function setOrDelete(
  target: Record<string, unknown>,
  key: string,
  value: unknown
) {
  if (value) target[key] = value
  else delete target[key]
}

type LanguageSeoValues = Pick<
  PageSaveDraft,
  | "seoNoIndex"
  | "seoNoFollow"
  | "seoOgTitle"
  | "seoOgDescription"
  | "copiedLanguageValues"
>

/**
 * The language's whole seo block, built from the language's own draft: the
 * panel's four values, and the copied structured data, keywords and focus
 * keyword when another language was copied in. Values the editor holds no
 * field for keep their stored value otherwise. A save that sends `seo`
 * replaces the stored block, so every value is always included.
 */
function languageSeoBlock(
  stored: PerLanguageSeo | undefined,
  draft: LanguageSeoValues
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(stored ?? {}) }
  const copied = draft.copiedLanguageValues
  if (copied) {
    setOrDelete(next, "structuredData", copied.structuredData)
    setOrDelete(
      next,
      "keywords",
      copied.keywords?.length ? copied.keywords : undefined
    )
    setOrDelete(next, "focusKeyword", copied.focusKeyword)
  }
  setOrDelete(next, "noIndex", draft.seoNoIndex)
  setOrDelete(next, "noFollow", draft.seoNoFollow)
  setOrDelete(next, "ogTitle", draft.seoOgTitle.trim())
  setOrDelete(next, "ogDescription", draft.seoOgDescription.trim())
  return next
}

/** True when the language's own seo values or copied values changed. */
function languageSeoChanged(
  values: LanguageSeoValues,
  saved: LanguageSeoValues
): boolean {
  return (
    values.seoNoIndex !== saved.seoNoIndex ||
    values.seoNoFollow !== saved.seoNoFollow ||
    values.seoOgTitle.trim() !== saved.seoOgTitle.trim() ||
    values.seoOgDescription.trim() !== saved.seoOgDescription.trim() ||
    JSON.stringify(values.copiedLanguageValues) !==
      JSON.stringify(saved.copiedLanguageValues)
  )
}

// Module-level so the component bodies hold no unsupported statements. React
// Compiler 1.0.0 silently skips a whole component that contains a `finally`, a
// `throw` inside `try`, or value blocks (optional chaining, `??`, ternaries)
// inside try/catch (react/react#34131, #35605, #35573); ESLint still passes
// (react/react#37789). The work still runs inside the try, so errors map as
// before. `page-editor/compiler-coverage.node.test.ts` guards the result.

async function tryOrElse<T>(
  run: () => Promise<T>,
  onError: (err: unknown) => Promise<T> | T
): Promise<T> {
  try {
    return await run()
  } catch (err) {
    return await onError(err)
  }
}

export function usePageSave({
  localeOwnsBaseSlug,
  page,
  defaultLocale,
  currentLocale,
  hasLiveLocaleBuffer,
  draft,
  captureDraft,
  refuseDraft,
  onPreparedDraft,
  presentationCatalogRevision,
  hasStaging,
  hasOwnDraft = hasStaging,
  stagingUpdatedAt: initialStagingUpdatedAt,
  saveSnapshotDraft,
  refuseAddress,
  addressIntent,
  onAddressAllocated,
  publishPage,
  discardDraft,
  updatePage,
  refreshEditorLock,
  setSavedSlugByLocale,
  confirmPrePublishReadiness,
  publishRefusalMessage,
  publishedMessage,
  confirmDiscard,
  onSaveConflict,
  pendingTags,
  router,
  recoveryDraftForFlush,
  initialSavedRecoveryBase = null,
  getSavedRecoveryBase,
  getRecoveryBase,
  getSharedRefusalBase,
  getDraftWriteCount,
  retainedSaveBase,
  retainedSharedDraft,
}: UsePageSaveOptions) {
  const t = useTranslations("editor.pageSave")
  const addressMessages = usePageAddressMessages(defaultLocale)
  const displayError = useCaughtError()
  const translationOffMessage = useTranslationOffMessage()
  const publicationErrorMessages: Readonly<
    Record<PublicationErrorCode, string>
  > = {
    PUBLICATION_REFERENCE_TARGET_LOCALE_UNAVAILABLE: t(
      "publication.targetLocaleUnavailable"
    ),
    PUBLICATION_REFERENCE_TARGET_MISSING: t("publication.targetMissing"),
    PUBLICATION_REFERENCE_LIMIT: t("publication.referenceLimit"),
    SLUG_REQUIRED: t("slugRequired"),
    PAGE_HOME_LIFECYCLE_REFUSED: t("homeArchiveRefused"),
    PUBLICATION_MEDIA_REFERENCE_MISSING: t("publication.imageMissing"),
    PUBLICATION_MEDIA_STORAGE_MISSING: t("publication.imageMissing"),
    MEDIA_TRASHED: t("publication.imageInTrash", { code: "MEDIA_TRASHED" }),
    CONTENT_TYPE_TRANSLATION_OFF: translationOffMessage(page.pageType),
    ICON_NAME_UNKNOWN: t("publication.iconUnknown"),
    ICON_MEDIA_INVALID: t("publication.iconUnknown"),
  }
  const currentSnapshot = snapshotForDraft(draft)
  const currentScope = `${page._id}:${currentLocale}`
  const currentLocaleOwnsBaseSlug = localeOwnsBaseSlug?.(currentLocale)
  const [savedBaseline] = useState(() => {
    const baseline =
      retainedSaveBase?.locale === currentLocale
        ? retainedSaveBase.snapshot
        : savedBaselineSnapshot(
            page,
            defaultLocale,
            currentLocale,
            currentLocaleOwnsBaseSlug
          )
    return retainedSharedDraft
      ? snapshotForDraft({
          ...JSON.parse(baseline),
          ...retainedSharedDraft.baseline,
        })
      : baseline
  })
  const sharedBaselineRef = useRef(
    sharedDraftValues(JSON.parse(savedBaseline) as PageSaveDraft)
  )
  const lastSavedRef = useRef<string>(savedBaseline)
  const savedSnapshotsRef = useRef(
    new Map([
      [currentScope, savedBaseline],
      ...(retainedSaveBase
        ? [
            [
              `${page._id}:${retainedSaveBase.locale}`,
              retainedSaveBase.snapshot,
            ] as const,
          ]
        : []),
    ])
  )
  // Storage keys can recur; actions belong only to this generation of the key.
  const scopeRef = useRef<{
    key: string | typeof UNMOUNTED_SCOPE
    generation: number
  }>({ key: currentScope, generation: 0 })
  function isCurrentScope(submittedScope: EditorScope) {
    return (
      scopeRef.current.key === submittedScope.key &&
      scopeRef.current.generation === submittedScope.generation
    )
  }
  function captureEditorScope(): () => boolean {
    const submittedScope = {
      key: currentScope,
      generation: scopeRef.current.generation,
    }
    return () => isCurrentScope(submittedScope)
  }
  // Locale lifetimes may expire while their page still needs reconciliation.
  // The existing scope owner also records unmount; no second lifetime counter.
  function isEditorPageMounted() {
    return (
      typeof scopeRef.current.key === "string" &&
      scopeRef.current.key.startsWith(`${page._id}:`)
    )
  }
  const persistedBaseSlugRef = useRef(page.slug ?? "")
  const persistedLocalizedSlugsRef = useRef({ ...page.localizedSlugs })
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const savingSnapshotRef = useRef<{
    scope: string
    pageId: Id<"pages">
    snapshot: string
  } | null>(null)
  const publishInFlightRef = useRef<Promise<void> | null>(null)
  // The saved authority stays unchanged until acknowledgement. Recovery and
  // dirty checks instead compare with what the outstanding write will store.
  function unsavedComparisonSnapshot(scope: string, savedSnapshot: string) {
    const saving = savingSnapshotRef.current
    if (!saving) return savedSnapshot
    if (saving.scope === scope) return saving.snapshot
    if (!scope.startsWith(`${saving.pageId}:`)) return savedSnapshot
    return snapshotForDraft({
      ...JSON.parse(savedSnapshot),
      ...sharedDraftValues(JSON.parse(saving.snapshot) as PageSaveDraft),
    })
  }
  function unsavedSharedBaseline() {
    const saving = savingSnapshotRef.current
    return saving?.pageId === page._id
      ? sharedDraftValues(JSON.parse(saving.snapshot) as PageSaveDraft)
      : sharedBaselineRef.current
  }
  function hasUnsavedSnapshot(snapshot: string, scope: string, savedSnapshot: string) {
    return !sameDraftSnapshot(snapshot, unsavedComparisonSnapshot(scope, savedSnapshot)) ||
      // The submitted payload is still unsaved until it is acknowledged too.
      (savingSnapshotRef.current?.scope === scope &&
        !sameDraftSnapshot(snapshot, savedSnapshot))
  }
  const [hasUnsaved, setHasUnsaved] = useState(
    !sameDraftSnapshot(savedBaseline, currentSnapshot)
  )
  // The committed dirty flag, read by the dirty-state effect below. A setState
  // with an unchanged value can still render once more; on every fast preview
  // keystroke that second render chained into React's nested-update warning.
  const hasUnsavedRef = useRef(hasUnsaved)
  useLayoutEffect(() => {
    hasUnsavedRef.current = hasUnsaved
  })
  const [isSaving, setIsSaving] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)
  function isSaveOrPublishPending() {
    return (
      saveInFlightRef.current !== null || publishInFlightRef.current !== null
    )
  }
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  // ADR-0041 §4 — two OCC tokens:
  //   * `knownStagingUpdatedAtRef` guards `updateDraft` against a
  //     racing writer on the SAME staging row (lock-eviction case).
  //     Undefined = lazy-create (`assertStagingFresh` short-circuits).
  //     Publish/discard clear it so the next save rebuilds from
  //     scratch (§4 "autosave rebuilds fresh staging").
  //   * `knownPageUpdatedAtRef` guards the residual `pages.update`
  //     calls (hierarchy, pageType, status transitions).
  //     Collapsing them into one token would produce spurious
  //     "someone took over" errors on independent writes.
  const knownStagingUpdatedAtRef = useRef<number | undefined>(
    retainedSharedDraft
      ? retainedSharedDraft.saveBase.stagingUpdatedAt
      : initialStagingUpdatedAt
  )
  const knownPageUpdatedAtRef = useRef(
    retainedSharedDraft?.saveBase.pageUpdatedAt ?? page.updatedAt
  )
  const adoptionReports = useRef<TitleWriteReport[]>(
    draft.removedTitleLinks ?? []
  )
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  })
  const [recoveryDraft, setRecoveryDraftValue] =
    useState<PageEditorRecoveryDraft | null>(() => {
      // History already holds the working buffer. A separately retained offer
      // still needs an explicit choice after this remount.
      if (
        retainedSaveBase?.locale === currentLocale ||
        retainedSharedDraft?.saveBase.locale === currentLocale
      )
        return readRecoveryDraft(page._id, currentLocale, true)
      return readPendingRecoveryDraft(
        page._id,
        currentLocale,
        savedBaseline,
        page.updatedAt,
        initialSavedRecoveryBase
      )
    })

  const unresolvedRecoveryRef = useRef(recoveryDraft)
  const unresolvedRecoveryScopes = useRef(
    new Map<string, PageEditorRecoveryDraft>()
  )
  const restoredRecoveryScopes = useRef(new Set<string>())
  // An action refused because the recovered draft waits for Restore or
  // Discard; the editor shows the refusal inside the recovery bar until then.
  const [recoveryRefused, setRecoveryRefused] = useState(false)
  function setRecoveryDraft(value: PageEditorRecoveryDraft | null) {
    unresolvedRecoveryRef.current = value
    setRecoveryDraftValue(value)
    setRecoveryRefused(false)
  }
  function refuseForRecovery() {
    setRecoveryRefused(true)
  }

  function rememberUpdatedAt(updatedAt: number) {
    knownPageUpdatedAtRef.current = Math.max(
      knownPageUpdatedAtRef.current,
      updatedAt
    )
  }

  function clearRecoveryDraftState() {
    const offer = unresolvedRecoveryRef.current
    if (!offer || retainRecoveryDraft(page._id, currentLocale, offer))
      clearRecoveryDraft(page._id, currentLocale)
    setRecoveryDraft(null)
  }

  function savedSnapshotForLocale(locale: Locale) {
    return (
      savedSnapshotsRef.current.get(`${page._id}:${locale}`) ??
      snapshotForDraft({
        ...JSON.parse(
          savedBaselineSnapshot(
            page,
            defaultLocale,
            locale,
            localeOwnsBaseSlug?.(locale)
          )
        ),
        ...sharedBaselineRef.current,
      })
    )
  }

  function hasUnsavedLocaleDraft(
    locale: Locale,
    localizedDraft: Partial<PageSaveDraft>
  ) {
    return hasUnsavedSnapshot(
      snapshotForDraft({ ...draftRef.current, ...localizedDraft }),
      `${page._id}:${locale}`,
      savedSnapshotForLocale(locale)
    )
  }

  function captureSaveBase(locale: Locale): RetainedPageSaveBase {
    if (retainedSaveBase?.locale === locale) return retainedSaveBase
    return {
      locale,
      snapshot: savedSnapshotForLocale(locale),
      stagingUpdatedAt: knownStagingUpdatedAtRef.current,
      pageUpdatedAt: knownPageUpdatedAtRef.current,
    }
  }

  // Shared edits have one baseline across locale switches. Retain the same
  // values projection and its saved authority; a refreshed route is not a Save.
  function hasUnsavedSharedDraft(values: SharedDraftValues): boolean {
    const snapshot = JSON.stringify(sharedDraftValues(values))
    return !sameDraftSnapshot(
      snapshot,
      JSON.stringify(unsavedSharedBaseline())
    ) || (savingSnapshotRef.current?.pageId === page._id &&
      !sameDraftSnapshot(snapshot, JSON.stringify(sharedBaselineRef.current)))
  }

  function captureSharedDraft(
    saveBase: RetainedPageSaveBase
  ): RetainedSharedPageSaveDraft | undefined {
    const values = sharedDraftValues(draftRef.current)
    if (!hasUnsavedSharedDraft(values)) return undefined
    return {
      values,
      refusalBase: getSharedRefusalBase?.(),
      baseline: sharedBaselineRef.current,
      saveBase: {
        ...saveBase,
        locale: currentLocale,
        snapshot: savedSnapshotForLocale(currentLocale),
      },
    }
  }

  function resolveRecoveryDraft(adopted = false) {
    const chosen = unresolvedRecoveryRef.current
    if (!chosen) return
    consumeRecoveryDraft(page._id, currentLocale, chosen)
    if (adopted) {
      restoredRecoveryScopes.current.add(currentScope)
      // Restore deliberately replaces the working form, with its original base.
      writeRecoveryDraft(page._id, { ...chosen, base: chosen.base ?? null, unacknowledged: true })
    } else restoredRecoveryScopes.current.delete(currentScope)
    // The working slot belongs to live typing, including an older debounced
    // snapshot of it. Only deliberately retained offers need another choice.
    setRecoveryDraft(readRecoveryDraft(page._id, currentLocale, true))
  }

  function discardRecoveryDraft() {
    resolveRecoveryDraft()
    toast.success(t("recoveryDiscarded"))
  }

  useEffect(() => {
    // StrictMode replay resumes this scope without adopting our cleanup's recovery.
    if (scopeRef.current.key === UNMOUNTED_SCOPE)
      scopeRef.current = { ...scopeRef.current, key: currentScope }
    if (scopeRef.current.key !== currentScope) {
      // A held buffer must not hide a recovery choice the owner left unanswered.
      const previousScope = scopeRef.current.key
      if (typeof previousScope === "string") {
        if (unresolvedRecoveryRef.current)
          unresolvedRecoveryScopes.current.set(
            previousScope, unresolvedRecoveryRef.current
          )
        else unresolvedRecoveryScopes.current.delete(previousScope)
      }
      scopeRef.current = {
        key: currentScope,
        generation: scopeRef.current.generation + 1,
      }
      const baseline =
        savedSnapshotsRef.current.get(currentScope) ??
        snapshotForDraft({
          ...JSON.parse(
            savedBaselineSnapshot(
              page,
              defaultLocale,
              currentLocale,
              currentLocaleOwnsBaseSlug
            )
          ),
          ...sharedBaselineRef.current,
        })
      savedSnapshotsRef.current.set(currentScope, baseline)
      lastSavedRef.current = baseline
      const savedBase = getSavedRecoveryBase?.() ?? null
      const rememberedOffer = unresolvedRecoveryScopes.current.get(currentScope)
      const stored = rememberedOffer ?? readPendingRecoveryDraft(
        page._id, currentLocale, unsavedComparisonSnapshot(currentScope, baseline), page.updatedAt, savedBase,
        savingSnapshotRef.current?.scope === currentScope
      )
      // A marked working backup is already owned by the live locale buffer.
      // A stale Restore in this session still needs its explicit Discard choice;
      // History-held buffers retain their existing suppression after remount.
      const recovered = stored &&
        hasLiveLocaleBuffer?.(currentLocale) &&
        !sameRecoveryDraft(stored, readRecoveryDraft(page._id, currentLocale, true)) &&
        !unresolvedRecoveryScopes.current.has(currentScope) &&
        !(restoredRecoveryScopes.current.has(currentScope) &&
          (stored.base?.lifecycleGeneration === -1 ||
            (savedBase !== null && !isRecoveryBaseCurrent(stored.base, savedBase)))) &&
        !stored.inlineConflicts?.length &&
        (("unacknowledged" in stored && stored.unacknowledged === true) ||
          (stored.base?.lifecycleGeneration !== -1 &&
            isRecoveryBaseCurrent(stored.base, savedBase)))
        ? null
        : stored
      setRecoveryDraft(
        retainedSaveBase?.locale !== currentLocale &&
          retainedSharedDraft?.saveBase.locale !== currentLocale &&
          recovered
          ? recovered
          : readRecoveryDraft(page._id, currentLocale, true)
      )
      setSavedAt(null)
    }
    const dirty = hasUnsavedSnapshot(currentSnapshot, currentScope, lastSavedRef.current)
    if (dirty !== hasUnsavedRef.current) {
      hasUnsavedRef.current = dirty
      setHasUnsaved(dirty)
    }
  }, [
    currentScope,
    currentSnapshot,
    currentLocale,
    hasLiveLocaleBuffer,
    currentLocaleOwnsBaseSlug,
    defaultLocale,
    initialStagingUpdatedAt,
    page,
    getSavedRecoveryBase,
    retainedSaveBase,
    retainedSharedDraft,
    isSaving,
  ])

  useEffect(() => {
    if (!retainedSharedDraft) rememberUpdatedAt(page.updatedAt)
  }, [page.updatedAt, retainedSharedDraft])

  const recoveryBaseReader = useRef(getRecoveryBase)
  useLayoutEffect(() => {
    recoveryBaseReader.current = getRecoveryBase
  })
  function recoveryBase(locale: Locale): RecoveryBase | null {
    return recoveryBaseReader.current?.(locale) ?? null
  }

  const recoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRecovery = useRef<{
    scope: string
    pageId: Id<"pages">
    locale: Locale
    draft: PageSaveDraft
    base: RecoveryBase | null
    dirty: boolean
    offer: PageEditorRecoveryDraft | null
  } | null>(null)
  const flushRecoveryRef = useRef(() => {})
  // The scope whose recovery copy the flush below last wrote.
  const flushedScopeRef = useRef<string | null>(null)
  // The parent passes a new callback every render; read the newest through a
  // ref so the recovery effect below does not re-run (and re-validate the
  // whole page) on every keystroke.
  const recoveryDraftForFlushRef = useRef(recoveryDraftForFlush)
  useLayoutEffect(() => {
    recoveryDraftForFlushRef.current = recoveryDraftForFlush
  })
  // Install before lifecycle events; the getter reads input received even
  // before the next React render into the parent's synchronous draft refs.
  useLayoutEffect(() => {
    flushRecoveryRef.current = () => {
      const latest =
        recoveryDraftForFlushRef.current?.(draftRef.current) ?? draftRef.current
      if (scopeRef.current.key !== currentScope) return
      const offer = unresolvedRecoveryRef.current
      if (offer && !retainRecoveryDraft(page._id, currentLocale, offer)) return
      if (
        savingSnapshotRef.current?.scope !== currentScope &&
        sameDraftSnapshot(snapshotForDraft(latest), unsavedComparisonSnapshot(currentScope, lastSavedRef.current)) &&
        !latest.inlineConflicts?.length
      ) {
        // Only acknowledged content can retire a working copy. Even a buffer
        // equal to the pending payload needs its backup if that write fails.
        if (flushedScopeRef.current === currentScope) {
          flushedScopeRef.current = null
          clearRecoveryDraft(page._id, currentLocale)
        }
        return
      }
      flushedScopeRef.current = currentScope
      writeRecoveryDraft(page._id, {
        unacknowledged: true,
        savedAt: Date.now(),
        locale: currentLocale,
        ...latest,
        base: recoveryBase(currentLocale),
      })
    }
  })
  useEffect(() => {
    const old = pendingRecovery.current
    if (old && old.scope !== currentScope && old.dirty &&
      (savingSnapshotRef.current?.scope === old.scope ||
        !sameDraftSnapshot(snapshotForDraft(old.draft), unsavedComparisonSnapshot(old.scope, savedSnapshotsRef.current.get(old.scope) ?? ""))) &&
      (!old.offer || retainRecoveryDraft(old.pageId, old.locale, old.offer)))
      writeRecoveryDraft(old.pageId, {
        unacknowledged: true,
        savedAt: Date.now(),
        locale: old.locale,
        ...old.draft,
        base: old.base,
      })
    pendingRecovery.current = {
      scope: currentScope,
      pageId: page._id,
      locale: currentLocale,
      draft:
        recoveryDraftForFlushRef.current?.(draftRef.current) ??
        draftRef.current,
      dirty: hasUnsavedSnapshot(currentSnapshot, currentScope, lastSavedRef.current),
      base: recoveryBase(currentLocale),
      offer: unresolvedRecoveryRef.current,
    }
    if (recoveryTimer.current === null)
      recoveryTimer.current = setTimeout(() => {
        recoveryTimer.current = null
        flushRecoveryRef.current()
      }, 250)
  }, [
    currentScope,
    page._id,
    currentLocale,
    currentSnapshot,
    recoveryDraft,
    draft.inlineConflicts,
    // Starting/settling a Save changes the comparison without changing input.
    isSaving,
    hasUnsaved,
  ])
  useEffect(() => {
    const flush = () => flushRecoveryRef.current()
    const visibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      flush()
      scopeRef.current = {
        key: UNMOUNTED_SCOPE,
        generation: scopeRef.current.generation + 1,
      }
      if (recoveryTimer.current !== null) clearTimeout(recoveryTimer.current)
      recoveryTimer.current = null
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [])

  async function recoverSaveConflict() {
    // Preserve the latest buffer before offering the owner a reload.
    if (!unresolvedRecoveryRef.current ||
      retainRecoveryDraft(page._id, currentLocale, unresolvedRecoveryRef.current)) {
      writeRecoveryDraft(page._id, {
        unacknowledged: true,
        savedAt: Date.now(),
        locale: currentLocale,
        ...draftRef.current,
        base: recoveryBase(currentLocale),
      })
    }
    toast.error(t("changedElsewhere"))
    await onSaveConflict()
  }

  async function persistSave(
    draft: PageSaveDraft,
    currentSnapshot: string,
    submittedScope: EditorScope,
    persistedDraft: PageSaveDraft,
    offeredDraft: PageEditorRecoveryDraft | null,
    expectedPresentationCatalogRevision: string | undefined
  ): Promise<boolean> {
    const addressWriteCount = getDraftWriteCount?.()
    // A shared Save can acknowledge a working backup in another visited
    // language. Capture its authority before the server advances the base;
    // matching content must never erase an older refusal or unresolved offer.
    const siblingRecoveryBases = new Map<string, RecoveryBase | null>()
    for (const scope of savedSnapshotsRef.current.keys()) {
      if (!scope.startsWith(`${page._id}:`) || scope === submittedScope.key) continue
      const locale = scope.slice(`${page._id}:`.length) as Locale
      const held = recoveryBase(locale)
      siblingRecoveryBases.set(scope, held ? { ...held } : null)
    }
    let savedSnapshot = currentSnapshot
    return tryOrElse(
      async () => {
        // History already replaced this draft on the server. Its old base must
        // reach the usual conflict flow even when the old staging token was
        // undefined (the legacy command treats that as an unchecked lazy-create).
        if (
          (retainedSaveBase?.locale === currentLocale || retainedSharedDraft) &&
          recoveryBase(currentLocale)?.lifecycleGeneration !== -1
        )
          throw new Error(staleSaveMessage)
        // Renew the lock first — see `refreshEditorLock` for why. A `false`
        // result means someone else holds it; bail before writing anything so
        // the user gets the take-over flow instead of a mid-save failure.
        if (!(await refreshEditorLock())) {
          if (isCurrentScope(submittedScope)) toast.error(t("saveFailed"))
          return false
        }
        if (!isCurrentScope(submittedScope)) return false
        const submittedSlug = draft.slug
        let desired = normalizePageSlugForSave(submittedSlug, addressIntent?.() ?? "typed", persistedDraft.slug)
        const refused = await refuseAddress?.(desired, () => isCurrentScope(submittedScope))
        if (!isCurrentScope(submittedScope)) return false
        if (refused) return false
        // C8: single descriptor-shaped bag replaces the old {title, metaTitle,
        // metaDescription, blocks} flat args. `pageType` is stored-immutable
        // (C1); the client sends the arm matching the current stored type so
        // the mutation's cross-arm guard is satisfied.
        // Descriptor-generic localized values (author roleTitle/bio today; more
        // as descriptors grow) merge with the system-owned title/meta. The
        // system-owned keys go LAST so a tampered / stale-recovered bag
        // carrying a `title` (or metaTitle/metaDescription) can never clobber
        // the visible editor state — defense in depth for the case where
        // `extractLocalizedFieldValues` didn't run through its ownership filter.
        // Pure-form arms (`blockBody: false`) have no block canvas, so the
        // discriminated `contentDraftInputValidator` arm for those types has
        // no `blocks` field at all (e.g. testimonial).
        // Their localized bag is descriptor-shaped only — no `metaTitle` /
        // `metaDescription` since pure-form types don't participate in SEO
        // meta (non-routable), and sending those keys would fail the arm's
        // strict-object validation server-side. Block-body arms merge the
        // system-owned title/meta LAST so a tampered / stale-recovered bag
        // carrying a `title` (or metaTitle/metaDescription) can never clobber
        // the visible editor state.
        // ADR-0037 amendment (2026-11-17): the language's own seo block and
        // card excerpt travel beside `localized` in EVERY arm, a pure-form
        // type such as testimonial included (its Copy from another language
        // carries them too). They are sent only when they changed; the server
        // keeps the stored ones when the key is absent. A copied card excerpt
        // travels the same way ("" clears).
        const perLanguageDraft = {
          ...(languageSeoChanged(draft, persistedDraft)
            ? {
                seo: languageSeoBlock(
                  (
                    page.content?.[currentLocale] as
                      { seo?: PerLanguageSeo } | undefined
                  )?.seo,
                  draft
                ),
              }
            : {}),
          ...(draft.copiedLanguageValues &&
          JSON.stringify(draft.copiedLanguageValues) !==
            JSON.stringify(persistedDraft.copiedLanguageValues)
            ? { cardExcerpt: draft.copiedLanguageValues.cardExcerpt ?? "" }
            : {}),
        }
        // Read before the block-body check: when every type has a block body
        // (a starter with Page only), the other branch narrows `page` to never.
        const { pageType } = page
        // A type with fields only has the search title and description when
        // its descriptor declares them.
        const localizedFields = adminContentTypeLocalizedFields(pageType)
        const searchWords = (from: PageSaveDraft) => ({
          ...("metaTitle" in localizedFields
            ? { metaTitle: from.metaTitle || undefined }
            : {}),
          ...("metaDescription" in localizedFields
            ? { metaDescription: from.metaDescription || undefined }
            : {}),
        })
        const contentDraft = hasBlockBody(page)
          ? {
              pageType,
              localized: {
                ...draft.localizedFieldValues,
                title: draft.title,
                metaTitle: draft.metaTitle || undefined,
                metaDescription: draft.metaDescription || undefined,
              },
              blocks: draft.blocks,
              ...perLanguageDraft,
            }
          : {
              pageType,
              localized: {
                ...draft.localizedFieldValues,
                title: draft.title,
                ...searchWords(draft),
              },
              ...perLanguageDraft,
            }

        const typeChanged = draft.pageType !== persistedDraft.pageType
        const currentParent = persistedDraft.parentId
        const parentChanged = draft.parentId !== currentParent
        // Descriptor shared-field values (every
        // non-system-owned shared field) flow through `updateDraft`.
        //
        // C9a fixes two C8 traps at once:
        //
        // 1. **Cleared field is a no-op.** Convex serializes `undefined` args
        //    as omitted, so a bag key that transitioned to empty via the
        //    generic panel would spread as `{key: undefined}` — omitted — and
        //    the server never entered its `!== undefined` clear branch. UI
        //    read "Saved", DB unchanged. Fix: emit `null` (Convex-serializable
        //    clear signal, per widened args) whenever the value has semantic
        //    emptiness AND the descriptor says the field is optional.
        // 2. **Order-sensitive/undef-vs-null diff.** `JSON.stringify(x ?? null)`
        //    collapsed `undefined`↔`null` into the same bucket (a clear
        //    transition never fired) and was key-order-sensitive on nested
        //    groups. Fix: normalize by `comparableValue` first so two empty
        //    values are equal regardless of shape when a visitor sees the same
        //    (grey and removed are not), then compare with JSON — safe for
        //    scalar/list-of-groups today; a nested-group shape will want a
        //    structural walker.
        //
        // Compare with the last accepted saved draft, not route props: a user
        // can save again before router.refresh delivers the previous write.
        const storedShared = persistedDraft.sharedFieldValues
        const sharedFieldDefs = adminContentTypeSharedFields(page.pageType)
        const changedSharedFields: Record<string, unknown> = {}
        for (const [key, next] of Object.entries(draft.sharedFieldValues)) {
          if (SYSTEM_OWNED_SHARED_FIELDS.has(key)) continue
          const def = (sharedFieldDefs as Record<string, Primitive>)[key]
          if (!def) continue
          const wanted = comparableValue(def, next)
          if (
            JSON.stringify(comparableValue(def, storedShared[key])) ===
            JSON.stringify(wanted)
          ) {
            continue
          }
          const isOptional = def.validator.isOptional === "optional"
          changedSharedFields[key] =
            wanted === undefined && isOptional ? null : next
        }
        const sharedFieldsChanged = Object.keys(changedSharedFields).length > 0
        // ADR-0037 amendment (2026-11-17): the social title and description,
        // noindex and nofollow belong to the language being saved; the social
        // image stays shared. Values the panel does not edit (structured data,
        // keywords) keep their stored value for this language unless another
        // language was copied in.
        const sharedSeo: Record<string, unknown> = { ...(page.seo ?? {}) }
        const persistedSharedSeo: Record<string, unknown> = {
          ...(page.seo ?? {}),
        }
        setOrDelete(sharedSeo, "ogImage", draft.seoOgImage.trim())
        setOrDelete(
          persistedSharedSeo,
          "ogImage",
          persistedDraft.seoOgImage.trim()
        )
        const localeSeoChanged = languageSeoChanged(draft, persistedDraft)
        const ogImageChanged =
          JSON.stringify(sharedSeo) !== JSON.stringify(persistedSharedSeo)

        // Slug delta — per-locale behavior: editing on the default locale
        // writes the base `slug`; editing on any other locale writes/clears
        // an entry in `localizedSlugs`. Staging replaces `localizedSlugs`
        // wholesale on save, so we build the full next bag from the
        // current one plus this locale's edit.
        const currentBaseSlug = persistedBaseSlugRef.current
        const currentLocalizedSlugs = persistedLocalizedSlugsRef.current
        let stagedSlug: string | undefined
        let stagedLocalizedSlugs: Record<string, string> | undefined
        if (currentLocale === defaultLocale) {
          if (desired && desired !== currentBaseSlug) {
            stagedSlug = desired
          }
        } else {
          const before = currentLocalizedSlugs[currentLocale]
          const nextBag = { ...currentLocalizedSlugs }
          if (!desired) {
            if (before !== undefined) delete nextBag[currentLocale]
          } else {
            nextBag[currentLocale] = desired
          }
          const beforeJson = JSON.stringify(currentLocalizedSlugs)
          const nextJson = JSON.stringify(nextBag)
          if (beforeJson !== nextJson) stagedLocalizedSlugs = nextBag
        }
        const slugChanged =
          stagedSlug !== undefined || stagedLocalizedSlugs !== undefined

        // ── updateDraft (staging write) ─────────────────────────────────
        // Everything the ADR §1 stages routes through this one call.
        //
        // The `updatePage` call below handles the strictly-live fields
        // (hierarchy, pageType).
        //
        // Gate the call on ACTUAL staged-field change. Firing updateDraft
        // for every save (e.g. a hierarchy-only edit) would create a
        // byte-identical staging row and raise "Unpublished changes,"
        // nagging a publish of nothing — a Deploy-1-to-Deploy-2 regression
        // vs. the pre-cutover no-badge behaviour. Content-change detection
        // compares the composed bag against `page.content[currentLocale]`
        // (which is already the overlaid view via `getForEdit`).
        const priorLocaleBag = {
          ...persistedDraft.localizedFieldValues,
          title: persistedDraft.title,
          ...(hasBlockBody(page)
            ? {
                metaTitle: persistedDraft.metaTitle || undefined,
                metaDescription: persistedDraft.metaDescription || undefined,
                blocks: persistedDraft.blocks,
              }
            : searchWords(persistedDraft)),
        } as Record<string, unknown>
        const contentActuallyChanged =
          JSON.stringify(contentDraft.localized) !==
            JSON.stringify({
              ...(priorLocaleBag ?? {}),
              // Drop `blocks` from the comparison of `localized` — blocks
              // are compared separately below and live outside the
              // descriptor-localized bag on `contentDraft`.
              blocks: undefined,
            }) ||
          JSON.stringify(
            (contentDraft as { blocks?: unknown }).blocks ?? undefined
          ) !== JSON.stringify(priorLocaleBag?.blocks ?? undefined) ||
          localeSeoChanged

        if (typeChanged) {
          toast.error(t("contentTypeChangeUnavailable"))
          return false
        }

        const localizedChanged = contentActuallyChanged || slugChanged
        // The server only needs a title/address for a localized write. The lock
        // refresh above already ran (it precedes the delta computation, and a
        // refused save leaves it harmlessly renewed); nothing is written yet.
        // Clearing this locale's saved address is not a slug delta (a
        // blank `desired` is ignored above), so it is asked about separately.
        // A missing default-language version does not own another language's
        // base slug. Compare against its own saved draft, including prior Saves.
        const defaultAddressCleared =
          currentLocale === defaultLocale &&
          desired === "" &&
          persistedDraft.slug.trim() !== ""
        if (
          (localizedChanged || defaultAddressCleared) &&
          refuseDraft?.(draft, {
            snapshot: Boolean(saveSnapshotDraft),
            addressCleared: defaultAddressCleared,
          })
        )
          return false
        const sharedChanged =
          ogImageChanged ||
          sharedFieldsChanged ||
          parentChanged

        if (saveSnapshotDraft && (localizedChanged || sharedChanged)) {
          const addressResult = await saveSnapshotDraft({
            ...(expectedPresentationCatalogRevision
              ? { expectedPresentationCatalogRevision }
              : {}),
            ...(localizedChanged
              ? {
                  localized: {
                    locale: currentLocale,
                    slug: desired,
                    ...(addressIntent
                      ? { addressIntent: addressIntent() }
                      : {}),
                    draft: contentDraft as never,
                  },
                }
              : {}),
            ...(sharedChanged
              ? {
                  shared: {
                    ...(ogImageChanged ? { seo: sharedSeo as never } : {}),
                    ...(sharedFieldsChanged
                      ? {
                          sharedFieldsJson: JSON.stringify(changedSharedFields),
                        }
                      : {}),
                    ...(parentChanged && draft.parentId
                      ? { parentId: draft.parentId as Id<"pages"> }
                      : {}),
                    ...(parentChanged && !draft.parentId
                      ? { clearParent: true }
                      : {}),
                  },
                }
              : {}),
          }, () => {
            const localizedSnapshot = snapshotForDraft({
              ...draft,
              slug: desired,
              ...sharedDraftValues(persistedDraft),
            })
            savedSnapshotsRef.current.set(submittedScope.key, localizedSnapshot)
            if (scopeRef.current.key === submittedScope.key)
              lastSavedRef.current = localizedSnapshot
          })
          desired = addressResult.slug ?? desired
        }

        if (desired !== submittedSlug) {
          if (
            isCurrentScope(submittedScope) &&
            draftRef.current.slug === submittedSlug &&
            getDraftWriteCount?.() === addressWriteCount
          ) {
            onAddressAllocated?.(desired, submittedSlug)
            draftRef.current = { ...draftRef.current, slug: desired }
          }
          draft = { ...draft, slug: desired }
          savedSnapshot = snapshotForDraft(draft)
        }

        if (isEditorPageMounted()) {
          if (stagedSlug !== undefined)
            persistedBaseSlugRef.current = desired
          if (stagedLocalizedSlugs !== undefined)
            persistedLocalizedSlugsRef.current = desired
              ? { ...stagedLocalizedSlugs, [currentLocale]: desired }
              : stagedLocalizedSlugs
          setSavedSlugByLocale((prev) => {
            const next = { ...prev }
            if (currentLocale === defaultLocale) {
              if (desired) next[defaultLocale] = desired
            } else if (!desired) {
              delete next[currentLocale]
            } else {
              next[currentLocale] = desired
            }
            return next
          })

          // Silence unused warning — the pieces are consumed in the
          // deltas above; the flat booleans are also used to gate the
          // downstream call.
          void slugChanged
          void sharedFieldsChanged

          // Shared fields have one persistence scope, even while each locale
          // retains its own saved content baseline.
          sharedBaselineRef.current = sharedDraftValues(draft)
          for (const [scope, baseline] of savedSnapshotsRef.current) {
            if (!scope.startsWith(`${page._id}:`)) continue
            const acknowledgedBaseline = snapshotForDraft({
              ...JSON.parse(baseline),
              ...sharedBaselineRef.current,
            })
            savedSnapshotsRef.current.set(scope, acknowledgedBaseline)
            if (!sharedChanged || scope === submittedScope.key) continue
            const locale = scope.slice(`${page._id}:`.length) as Locale
            const working = readRecoveryDraft(page._id, locale)
            if (
              working?.unacknowledged === true &&
              working.base?.lifecycleGeneration !== -1 &&
              isRecoveryBaseCurrent(working.base, siblingRecoveryBases.get(scope) ?? null) &&
              !working.inlineConflicts?.length &&
              !working.removedTitleLinks?.length &&
              !sameRecoveryDraft(working, readRecoveryDraft(page._id, locale, true)) &&
              !sameRecoveryDraft(working, unresolvedRecoveryScopes.current.get(scope) ?? null) &&
              !(scopeRef.current.key === scope && sameRecoveryDraft(working, unresolvedRecoveryRef.current)) &&
              sameDraftSnapshot(snapshotForDraft(working), acknowledgedBaseline)
            )
              clearRecoveryDraft(page._id, locale)
          }
        }
        savedSnapshotsRef.current.set(submittedScope.key, savedSnapshot)
        savingSnapshotRef.current = null
        // An allocated address is the stored form of this same submission.
        // Only an otherwise identical working copy can be retired this way;
        // a later content or address edit still needs recovery.
        const matchesAcknowledgement = (snapshot: string) =>
          sameDraftSnapshot(snapshot, savedSnapshot) ||
          (desired !== submittedSlug && sameDraftSnapshot(snapshot, currentSnapshot))
        const recovered = readRecoveryDraft(page._id, currentLocale)
        if (
          recovered &&
          !sameRecoveryDraft(recovered, offeredDraft) &&
          !recovered.inlineConflicts?.length &&
          matchesAcknowledgement(snapshotForDraft(recovered))
        ) {
          // A scope round trip may have offered our own in-flight C. Its
          // acknowledgement retires that copy, while original B is untouched.
          consumeRecoveryDraft(page._id, currentLocale, recovered)
          if (scopeRef.current.key === submittedScope.key &&
            sameRecoveryDraft(unresolvedRecoveryRef.current, recovered))
            setRecoveryDraft(readRecoveryDraft(page._id, currentLocale, true))
        }
        if (pendingRecovery.current?.scope === submittedScope.key)
          pendingRecovery.current.dirty = !matchesAcknowledgement(
            snapshotForDraft(pendingRecovery.current.draft)
          )
        // The server accepted this scope's draft. Navigation only expires its
        // feedback; it cannot turn the accepted write into a failed Save.
        if (!isCurrentScope(submittedScope)) {
          const activeScope = scopeRef.current.key
          if (isEditorPageMounted() && typeof activeScope === "string") {
            const activeBaseline = savedSnapshotsRef.current.get(activeScope)
            if (activeBaseline) {
              lastSavedRef.current = activeBaseline
              setHasUnsaved(
                !sameDraftSnapshot(
                  snapshotForDraft(draftRef.current),
                  activeBaseline
                )
              )
            }
          }
          return true
        }
        lastSavedRef.current = savedSnapshot
        const hasNewerEdit = !sameDraftSnapshot(
          snapshotForDraft(draftRef.current),
          savedSnapshot
        )
        setSavedAt(new Date())
        setHasUnsaved(hasNewerEdit)
        // The acknowledgement only retires working C, never the offered B.
        // Update pending cleanup too, so an old scope cannot resurrect saved C.
        if (pendingRecovery.current?.scope === submittedScope.key)
          pendingRecovery.current.dirty = hasNewerEdit
        const offer = unresolvedRecoveryRef.current
        const canWriteWorking = !offer || retainRecoveryDraft(page._id, currentLocale, offer)
        if (canWriteWorking) {
          if (!hasNewerEdit) clearRecoveryDraft(page._id, currentLocale)
          else writeRecoveryDraft(page._id, {
            unacknowledged: true,
            savedAt: Date.now(),
            locale: currentLocale,
            ...draftRef.current,
            base: recoveryBase(currentLocale),
          })
        }
        toast.success(t("saved"))
        router.refresh()
        return true
      },
      async (err) => {
        if (!isCurrentScope(submittedScope)) return false
        if (isStaleSaveError(err)) {
          await recoverSaveConflict()
          return false
        }
        toast.error(
          pageSaveErrorMessage(
            err,
            addressMessages.save(err, displayError(err, t("saveFailed"))),
            publicationErrorMessages
          )
        )
        return false
      }
    )
  }

  const latestSave = useRef<() => Promise<boolean>>(async () => false)
  function save(): Promise<boolean> {
    setRecoveryRefused(false)
    if (saveInFlightRef.current) return saveInFlightRef.current
    const tags = pendingTags?.()
    if (tags) {
      // The page goes out with the tag that the owner typed, or not at all.
      const isCurrent = captureEditorScope()
      const waiting = tags
        .then((ready) => {
          saveInFlightRef.current = null
          return ready && isCurrent() ? latestSave.current() : false
        })
        .finally(() => {
          saveInFlightRef.current = null
          setIsSaving(false)
        })
      saveInFlightRef.current = waiting
      setIsSaving(true)
      return waiting
    }
    const submittedScope = {
      key: currentScope,
      generation: scopeRef.current.generation,
    }
    const submittedOffer = unresolvedRecoveryRef.current
    // Immediate Save can precede the debounce or any recovery flush.
    if (submittedOffer) retainRecoveryDraft(page._id, currentLocale, submittedOffer)
    const initialSnapshot = snapshotForDraft(draftRef.current)
    const isCurrent = () =>
      isCurrentScope(submittedScope) &&
      unresolvedRecoveryRef.current === submittedOffer &&
      snapshotForDraft(draftRef.current) === initialSnapshot
    const captured = captureDraft ? captureDraft(draft, isCurrent) : draft
    // Sampled after the synchronous part of the capture: writes made by the
    // capture itself (an inline flush) belong to it; later ones are newer.
    const writesAtCapture = getDraftWriteCount?.()
    const persistCaptured = (value: PageSaveDraft | null) => {
      if (!value || !isCurrentScope(submittedScope))
        return Promise.resolve(false)
      if (unresolvedRecoveryRef.current !== submittedOffer)
        return Promise.resolve(false)
      // A capture that resolves after newer typing must not replace it: its
      // value is older than the buffer, and a save would delete the buffer's
      // recovery copy. `draftRef` follows renders; the write count does not.
      if (
        captured instanceof Promise &&
        (!isCurrent() || getDraftWriteCount?.() !== writesAtCapture)
      )
        return Promise.resolve(false)
      const adopted = prepareBlockTitles(
        value.blocks,
        currentLocale,
        value.removedTitleLinks ?? adoptionReports.current,
        true
      )
      adoptionReports.current = adopted.reports
      value = {
        ...value,
        blocks: adopted.value,
        removedTitleLinks: adopted.reports,
        sharedFieldValues: writeFieldMap(
          adminContentTypeSharedFields(value.pageType),
          value.sharedFieldValues
        ),
        localizedFieldValues: writeFieldMap(
          adminContentTypeLocalizedFields(value.pageType),
          value.localizedFieldValues
        ),
      }
      onPreparedDraft?.(value)
      draftRef.current = value
      const snapshot = snapshotForDraft(value)
      if (sameDraftSnapshot(snapshot, lastSavedRef.current))
        return Promise.resolve(true)
      savingSnapshotRef.current = {
        scope: submittedScope.key,
        pageId: page._id,
        snapshot,
      }
      return persistSave(
        value,
        snapshot,
        submittedScope,
        JSON.parse(lastSavedRef.current) as PageSaveDraft,
        submittedOffer,
        presentationCatalogRevision
      )
    }
    if (!(captured instanceof Promise) && !captured)
      return Promise.resolve(false)
    setIsSaving(true)
    const pending = (
      captured instanceof Promise
        ? captured.then(persistCaptured)
        : persistCaptured(captured)
    ).finally(() => {
      savingSnapshotRef.current = null
      saveInFlightRef.current = null
      setIsSaving(false)
    })
    saveInFlightRef.current = pending
    return pending
  }
  useLayoutEffect(() => {
    latestSave.current = save
  })

  async function ensureSaved(): Promise<boolean> {
    if (unresolvedRecoveryRef.current) {
      refuseForRecovery()
      return false
    }
    // Even a clean base can have an active buffer whose final event has not
    // reached a React render. Capture it before deciding that Save is a no-op.
    if (
      !unresolvedRecoveryRef.current &&
      !captureDraft &&
      !hasUnsaved &&
      !saveInFlightRef.current
    )
      return true
    return save()
  }

  function publish(): Promise<void> {
    if (publishInFlightRef.current) return publishInFlightRef.current
    setIsPublishing(true)
    const pending = publishSavedDraft().finally(() => {
      publishInFlightRef.current = null
      setIsPublishing(false)
    })
    publishInFlightRef.current = pending
    return pending
  }

  // Outside the try: a `?.` or `??` in it makes the React Compiler skip this hook.
  const publishedText = () => publishedMessage?.() ?? t("published")

  async function publishSavedDraft() {
    const submittedScope = {
      key: currentScope,
      generation: scopeRef.current.generation,
    }
    if (!(await ensureSaved())) return
    // That can be a Save that was running already, without a tag typed since.
    if (pendingTags?.() && !(await ensureSaved())) return
    if (unresolvedRecoveryRef.current) return refuseForRecovery()
    if (!isCurrentScope(submittedScope)) return
    if (!sameDraftSnapshot(snapshotForDraft(draftRef.current), lastSavedRef.current)) {
      toast.error(t("saveBeforePublish"))
      return
    }
    if (!(await confirmPrePublishReadiness())) return
    if (unresolvedRecoveryRef.current) return refuseForRecovery()
    if (!isCurrentScope(submittedScope)) return
    if (!sameDraftSnapshot(snapshotForDraft(draftRef.current), lastSavedRef.current)) {
      toast.error(t("saveBeforePublish"))
      return
    }
    try {
      // ADR-0041 §3 — publish is the make-live verb. No `expectedUpdatedAt`
      // (reviewers may publish out from under an in-flight editor per §4).
      const result = await publishPage({ pageId: page._id })
      let stale = !isCurrentScope(submittedScope)
      rememberUpdatedAt(result.updatedAt)
      // Publish consumed the staging row (§9 path 1) — next autosave
      // lazy-creates a fresh one.
      knownStagingUpdatedAtRef.current = undefined
      await revalidatePagePaths(page._id)
      stale = !isCurrentScope(submittedScope)
      if (stale) return
      toast.success(publishedText())
      router.refresh()
    } catch (err) {
      if (!isCurrentScope(submittedScope)) return
      if (err instanceof Error && err.message === refreshedPublishMessage) {
        toast.error(t("publishChangedElsewhere"))
        router.refresh()
        return
      }
      if (isStaleSaveError(err)) {
        await recoverSaveConflict()
        return
      }
      toast.error(
        publishRefusalMessage?.(err) ?? pageSaveErrorMessage(
          err,
          addressMessages.publish(
            err,
            displayError(err, t("publishFailed"), false, true),
            page.pageType,
            true
          ),
          publicationErrorMessages
        )
      )
    }
  }

  async function discard() {
    const discardStartedAt = Date.now()
    const submittedScope = {
      key: currentScope,
      generation: scopeRef.current.generation,
    }
    if (!hasOwnDraft) return
    // ADR-0041 §9 — Discard confirmation & toast copy.
    //
    // After Deploy 2 PR B item 3, discarding a never-published draft
    // deletes the only copy of its content (staging is authoritative;
    // `pages.content` is empty). Discarding a published page's staging
    // still reverts to the last-published snapshot on `pages.content`.
    // The toast has to describe whichever outcome actually happened.
    const kind: "published" | "never-published" =
      page.publishedAt !== undefined ? "published" : "never-published"
    const ok = await confirmDiscard(kind)
    const stale = !isCurrentScope(submittedScope)
    if (stale || !ok) return
    await tryOrElse(
      async () => {
        await discardDraft({ pageId: page._id })
        const stale = !isCurrentScope(submittedScope)
        if (stale) {
          // The same storage key can already hold typing from a later lifetime.
          const recovery = readRecoveryDraft(page._id, currentLocale)
          if (!recovery || recovery.savedAt <= discardStartedAt)
            clearRecoveryDraft(page._id, currentLocale)
          return
        }
        knownStagingUpdatedAtRef.current = undefined
        // Discard invalidates any in-memory unsaved-change tracking —
        // reload the editor from the server rather than leaving the
        // dirty state stuck.
        lastSavedRef.current = ""
        setHasUnsaved(false)
        clearRecoveryDraftState()
        toast.success(
          kind === "never-published"
            ? t("allContentRemoved")
            : t("revertedToPublished")
        )
        // ADR-0041 Deploy 2 PR B item 3 — the editor's local state (title,
        // blocks, shared/localized bags) is initialised from the server
        // props at mount. `router.refresh()` re-runs the server components
        // but leaves the client component's `useState` values in place, so
        // the header/preview keep displaying the pre-discard content until
        // the tab is manually reloaded. Force a full reload so what the
        // editor renders matches what the DB now holds.
        if (typeof window !== "undefined") {
          window.location.reload()
        } else {
          router.refresh()
        }
      },
      (err) => {
        if (!isCurrentScope(submittedScope)) return
        toast.error(
          pageSaveErrorMessage(
            err,
            displayError(err, t("discardFailed")),
            publicationErrorMessages
          )
        )
      }
    )
  }

  async function updateStatus(
    status: "draft" | "archived",
    successMessage: string,
    failureMessage: string
  ) {
    const submittedScope = {
      key: currentScope,
      generation: scopeRef.current.generation,
    }
    try {
      const result = await updatePage({
        id: page._id,
        status,
        expectedUpdatedAt: knownPageUpdatedAtRef.current,
      })
      let stale = !isCurrentScope(submittedScope)
      rememberUpdatedAt(result.updatedAt)
      await revalidatePagePaths(page._id)
      stale = !isCurrentScope(submittedScope)
      if (stale) return
      toast.success(successMessage)
      router.refresh()
    } catch (err) {
      if (!isCurrentScope(submittedScope)) return
      toast.error(
        pageSaveErrorMessage(
          err,
          displayError(err, failureMessage),
          publicationErrorMessages
        )
      )
    }
  }

  return {
    titleAdoptionReports: adoptionReports,
    hasUnsaved,
    isSaving,
    isPublishing,
    isSaveOrPublishPending,
    savedAt,
    hasStaging,
    recoveryDraft,
    recoveryRefused,
    refuseForRecovery,
    setRecoveryDraft,
    resolveRecoveryDraft,
    clearRecoveryDraftState,
    discardRecoveryDraft,
    flushRecoveryDraft: () => flushRecoveryRef.current(),
    rememberUpdatedAt,
    captureEditorScope,
    isEditorPageMounted,
    hasUnsavedLocaleDraft,
    captureSaveBase,
    captureSharedDraft,
    hasUnsavedSharedDraft,
    save,
    ensureSaved,
    publish,
    discard,
    unpublish: () =>
      updateStatus("draft", t("unpublished"), t("unpublishFailed")),
    archive: () => updateStatus("archived", t("archived"), t("archiveFailed")),
    unarchive: () =>
      updateStatus(
        "draft",
        t("restoredToDraft", { title: getTitle(page, currentLocale) }),
        t("restoreFailed")
      ),
  }
}
