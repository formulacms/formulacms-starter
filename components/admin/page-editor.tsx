"use client"

import { hasErrorCode } from "./pages-list-errors"

import { usePhoneViewport } from "./use-phone-viewport"
import { displayPath, usePageAddressMessages } from "@/lib/admin/page-address-messages"
import { duplicateOpeningLocale } from "./pages-list-locales"
import { DuplicatePageMenuItem } from "./pages-list-snapshot-rows"

import type { HistoryRestoreResult } from "./contributions/history"
import {
  applyPageHeadingCommit,
  isPageHeadingTarget,
} from "./preview-inline-session"
import { HeadingInput } from "./page-editor/components/heading-input"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import {
  captureSavedChecklistField,
  checklistBlocksKey,
  savedChecklistFieldMatches,
  useChecklistTarget,
} from "./page-editor/lib/checklist-target"
import { focusPageHeading } from "./page-editor/lib/page-heading-focus"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { pageNameKind, readPageHeading, storedPageHeading } from "@/convex/lib/contentTypes/pageHeading"
import { blockIdsIn, readBlock } from "@/convex/lib/blocks/identity"

import {
  prepareBlockTitles,
  prepareBlockTitleDraft,
  mergeTitleReports,
} from "@/lib/rich-text/title-write"
import {
  writeBlockFields,
  type TitleWriteReport,
} from "@/convex/lib/richtext/write"
import {
  useState,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  type SetStateAction,
} from "react"
import { flushSync } from "react-dom"
import { PREVIEW_CLICK_SETTLE_MS } from "./rich-text-caret"
import {
  useMutation,
  useConvex,
  type ReactMutation,
} from "convex/react"
import { useResilientQuery } from "./use-resilient-query"
import { useBlockStates, usePackageSentence } from "./blocks/block-states"
import { PartErrorBoundary, PartLoadError } from "./part-load-error"
import { PendingTags, usePendingTags } from "./pending-tags"
import type { FunctionArgs } from "convex/server"
import { api } from "@/convex/_generated/api"
import { useRouter } from "next/navigation"
import { useFormatter, useLocale, useTranslations } from "next-intl"
import { formatLocalDateTime, formatLocalTime } from "@/lib/i18n/local-date-format"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { getContentDefault } from "@/lib/i18n/content-defaults"
import { toast } from "sonner"
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  Settings,
  Layers,
  Search,
  Archive,
  Copy,
  ExternalLink,
  MoreHorizontal,
  PlusCircle,
  AlertTriangle,
  CircleAlert,
  Save,
  History,
  Lock,
  Trash2,
  Undo2,
  Users,
  Upload,
  ArchiveRestore,
  Loader2,
} from "lucide-react"
import {
  usePageLifecycleDialogs,
  type LifecycleConfirm,
  type UnpublishRequest,
} from "@/lib/admin/page-lifecycle-dialogs"
import { LocaleTabs } from "./locale-tabs"
import { usePublishedInHiddenLanguage } from "./hidden-language-message"
import {
  languageChangeEditorNotice,
  sourcePublicationWarning,
} from "./page-editor/language-notice"
import type {
  PreviewActiveEditHandle,
  PreviewFieldSelection,
  PreviewInlineActivationResult,
  PreviewInlineRefusalReason,
  PreviewInlineEditCommit,
  BlockFieldFocusTarget,
  BlockFirstControlFocusTarget,
  BlockPreviewClickSelection,
} from "./visual-editing-types"
import { useConfirm } from "@/components/providers/confirm-provider"
import {
  HomeDisabledMenuItem,
  UnpublishDialog,
} from "@/components/admin/pages-list-snapshot-rows"
import { Badge } from "@/components/ui/badge"
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { canonicalPathForPage, toPublicPath } from "@/lib/pages/url"
import { destructiveRefusalMessage } from "@/lib/admin/destructive-refusal"
import {
  clearPageDraftHandoff,
  readPageDraftHandoff,
} from "./page-editor/lib/page-draft-handoff"
import {
  clearRecoveryDraft,
  readRecoveryDraft,
  isCurrentSourceRecovery,
  isRecoveryBaseCurrent,
  parseRecoveryBase,
  writeCapturedRecoveryDraft,
  retainRecoveryDraft,
} from "./page-editor/lib/recovery"
import {
  useRegisterAdminCommands,
  type AdminCommand,
} from "@/components/admin/command-palette"
import type { Id } from "@/convex/_generated/dataModel"
import { contentTypeDefs } from "@/convex/lib/contentTypes"
import type { PerLanguageSeo } from "@/convex/lib/contentTypes/perLanguageFields"
import { AmberNotice } from "@/components/admin/amber-notice"
import { useTranslationOffMessage } from "@/components/admin/content-types/content-type-names"
import { useHiddenByTranslationSwitch } from "@/components/admin/content-types/use-hidden-by-translation-switch"
import { type Block } from "@/convex/lib/blocks"
import {
  hasBlockBody,
  type BlockBodyDoc,
} from "@/convex/lib/pages/blockBodyContent"
import { getLocaleDisplayName, type Locale } from "@/lib/i18n/config"
import {
  type ActivePanel,
  type LocaleContentSummary,
  type CopiedLanguageValues,
  type LocaleDraft,
  type Page,
  type PageEditorRecoveryDraft,
  type PageSummaryRow,
  type AbsentLanguage,
  type PrePublishChecklist,
  type PrePublishChecklistItem,
  type TranslateMode,
  staleSaveMessage,
  refreshedPublishMessage,
} from "./page-editor/lib/types"
import {
  PageReadinessTrigger,
  type PageReadinessHandle,
} from "./page-editor/components/page-readiness"
import { TransferPopoverContent } from "./page-editor/components/transfer-popover-content"
import { SeoPanel } from "./page-editor/components/seo-panel"
import { PageHeaderMeta } from "./page-editor/components/page-header-meta"
import { SettingsPanel } from "./page-editor/components/settings-panel"
import { BlocksPanel } from "./page-editor/components/blocks-panel"
import { supportsLivePreviewFrame } from "./live-preview-page-type"
import { RichTextHistoryGuard } from "./rich-text-editor"
import { loadRichTextEditor } from "./fields/field-editor"
import { useBlockModuleAvailability, useModuleStateFailure } from "./admin-module-state-provider"
import { SnapshotHistoryPanelSlot } from "./page-editor/components/snapshot-history-panel"
import {
  usePageSave,
  sharedDraftValues,
  type DiscardDraft,
  type PublishPage,
  type RetainedPageSaveBase,
  type RetainedSharedPageSaveDraft,
  type SaveSnapshotEditorDraft,
  type UpdatePage,
} from "./page-editor/hooks/use-page-save"
import { usePrePublishChecklist } from "./page-editor/hooks/use-pre-publish-checklist"
import {
  confirmCurrentPrePublishReadiness,
  usePrePublishReadinessCopy,
} from "./page-editor/lib/pre-publish-readiness"
import {
  getTitle,
  hasAnyContent,
  slugify,
  summarizeLocaleContent,
} from "./page-editor/lib/content"
import {
  blockGapPath,
  checklistItemKey,
  checklistItemsKey,
  publishBlockerMessage,
  isEntryFieldItem,
  withCurrentBlockGaps,
  withMissingPackages,
  withCurrentEntryFields,
  withCurrentHeading,
  withCurrentH1Warnings,
} from "./page-editor/lib/checklist"
import {
  adoptLocaleBase,
  adoptPublicClocks,
  adoptRecoveryBase,
  bufferRecoveryBase,
  type Buffered,
  heldRecoveryBase,
  buildSessionBase,
  cloneBase,
  dropLocaleBase,
  localeBaseOf,
  restoreExpectations,
  type SnapshotEditorPublication,
  wasLocalePublished,
} from "./page-editor/lib/publication-base"
import {
  hasChecklistBlockField,
  isChecklistHeading,
  isLinkWarning,
  languageNameInSentence,
  ringNextFocusedTarget,
  type PageReadinessSuggestion,
} from "./page-editor/lib/readiness"
import {
  applyPageField,
  rebasePageField,
  hasStructuralBlockChange,
} from "./page-editor/lib/page-inline-draft"
import {
  extractLocalizedFieldValues,
  extractSharedFieldValues,
} from "./page-editor/lib/descriptor-values"
import {
  filterOwnedFields,
  SYSTEM_OWNED_LOCALIZED_FIELDS,
  SYSTEM_OWNED_SHARED_FIELDS,
} from "./page-editor/lib/system-owned-fields"
import {
  adminContentTypeCapabilities,
  adminContentTypeLocalizedFields,
  adminContentTypeSharedFields,
  adminContentTypes,
} from "@/lib/admin/content-types"
import { focusEntryField } from "./block-builder"
import { withOwnConsents } from "./block-editor-text"
import { ContentTypeFieldsPanel } from "./content-type-fields-panel"
import {
  EditionPageWorkflow,
  useEditionPageWorkflow,
} from "@/components/edition/page-workflow"
import {
  ADMIN_AI_TRANSLATION_BROWSER_BINDING,
  type AdminAiTranslationHostResult,
  type AdminAiTranslationRouteData,
} from "./contributions/ai-translation"
import {
  ADMIN_AI_WRITING_BROWSER_BINDING,
  type AdminAiWritingPageEditorHostResult,
  type AdminAiWritingRouteData,
} from "./contributions/ai-writing"

/**
 * Permissive shape of a `content[locale]` bag as this editor reads it.
 *
 * The stored arm union includes pure-form arms (`blockBody: false`) whose
 * `content[locale]` has no `metaTitle` / `metaDescription` / `blocks`. This
 * editor is the block-body editor; reading through this shape lets absent
 * keys read as `undefined` without static-type refusal, and a pure-form page
 * that ends up here renders an empty block canvas.
 */
type BlockBodyLocaleReadBag =
  | {
      title?: string
      metaTitle?: string
      metaDescription?: string
      blocks?: Block[]
    }
  | undefined
const asBlockBodyLocaleBag = (value: unknown): BlockBodyLocaleReadBag =>
  value as BlockBodyLocaleReadBag

const headingContract = resolveFieldContract("title")

/** The checklist items a field action may focus: blockers and link warnings. */
function focusableChecklistKey(checklist: PrePublishChecklist) {
  return checklistItemsKey([
    ...checklist.blockers,
    ...checklist.warnings.filter(isLinkWarning),
  ])
}

function currentTimestamp() {
  return Date.now()
}

function writeLocaleDraft(
  cache: { current: Record<string, LocaleDraft> },
  locale: Locale,
  draft: LocaleDraft
) {
  // A translation draft carries no search and social values: the language
  // keeps the ones it holds (same object, so its identity check still holds).
  const previous = cache.current[locale]
  if (draft.seoNoIndex === undefined && previous?.seoNoIndex !== undefined) {
    draft.seoNoIndex = previous.seoNoIndex
    draft.seoNoFollow = previous.seoNoFollow
    draft.seoOgTitle = previous.seoOgTitle
    draft.seoOgDescription = previous.seoOgDescription
    draft.copiedLanguageValues = previous.copiedLanguageValues
  }
  cache.current[locale] = draft
}

/** The stored values of a language that Copy from carries with no field. */
function storedCopiedLanguageValues(
  content: Record<string, unknown> | undefined
): CopiedLanguageValues {
  const seo = (content?.seo ?? {}) as PerLanguageSeo
  const values: CopiedLanguageValues = {}
  if (seo.structuredData) values.structuredData = seo.structuredData
  if (seo.keywords?.length) values.keywords = seo.keywords
  if (seo.focusKeyword) values.focusKeyword = seo.focusKeyword
  if (typeof content?.cardExcerpt === "string" && content.cardExcerpt)
    values.cardExcerpt = content.cardExcerpt
  return values
}

export type { SnapshotEditorPublication }

function PageEditorContributionCommands({
  commands,
}: {
  commands: AdminCommand[]
}) {
  useRegisterAdminCommands(commands)
  return null
}

// One shared empty list: a fresh `[]` every render would change the recovery
// effect's dependencies on every keystroke.
const NO_INLINE_CONFLICTS: PreviewInlineEditCommit[] = []

// Module-level so the component bodies hold no unsupported statements. React
// Compiler 1.0.0 silently skips a whole component that contains a `finally`, a
// `throw` inside `try`, or value blocks (optional chaining, `??`, ternaries)
// inside try/catch (react/react#34131, #35605, #35573); ESLint still passes
// (react/react#37789). The work still runs inside the try, so errors map as
// before. `page-editor/compiler-coverage.node.test.ts` guards the result.

async function tryAsync(
  run: () => Promise<void>,
  onError: (err: unknown) => void
): Promise<void> {
  try {
    await run()
  } catch (err) {
    onError(err)
  }
}

async function tryOrElse<T>(
  run: () => Promise<T>,
  onError: (err: unknown) => T
): Promise<T> {
  try {
    return await run()
  } catch (err) {
    return onError(err)
  }
}

type TransferToken = {
  scopeKey: string
  sequence: number
  isCurrent: () => boolean
}

// Keep finally outside the component so React Compiler can compile the editor.
async function settleTransfer(
  run: () => Promise<boolean>,
  finish: (completed: boolean) => void
): Promise<boolean> {
  let completed = false
  try {
    completed = await run()
    return completed
  } finally {
    finish(completed)
  }
}

/** The value of `run`, or null when it throws. */
function attempt<T>(run: () => T): { value: T } | null {
  try {
    return { value: run() }
  } catch {
    return null
  }
}

/**
 * Delete the retained target-language draft. Module-level so the component
 * body has no `finally` clause: React Compiler 1.0.0 skips whole components
 * that contain one (react/react#34131). Same calls, same order, same toasts.
 */
async function runRetainedTargetDraftDeletion({
  deleteDraft,
  onDeleted,
  isCurrent,
  setDeleting,
  deletedMessage,
  failedMessage,
}: {
  deleteDraft: () => Promise<unknown>
  /** Runs once the server has deleted the draft, even if this editor moved on. */
  onDeleted: () => void
  isCurrent: () => boolean
  setDeleting: (deleting: boolean) => void
  deletedMessage: string
  failedMessage: string
}): Promise<void> {
  try {
    await deleteDraft()
    onDeleted()
    if (!isCurrent()) return
    toast.success(deletedMessage)
  } catch {
    if (!isCurrent()) return
    toast.error(failedMessage)
  } finally {
    if (isCurrent()) setDeleting(false)
  }
}

type SnapshotEditorDraftArgs = NonNullable<
  FunctionArgs<typeof api.cms.publication.saveEditorDraft>["localized"]
>

/**
 * Best-effort carry-over of descriptor-generic fields onto a recovered copy.
 * Module-level because it holds a `throw` inside `try` plus value blocks:
 * React Compiler 1.0.0 skips any component that contains them (react/react
 * #35605, #35573). Same calls, same order; every failure stays silent.
 */
async function carryOverRecoveredCopyFields({
  convex,
  newId,
  blockBodyPageType,
  currentLocale,
  title,
  metaTitle,
  metaDescription,
  blocks,
  sharedFieldValues,
  localizedFieldValues,
  presentationCatalog,
  saveEditorSnapshotDraft,
}: {
  convex: ReturnType<typeof useConvex>
  newId: Id<"pages">
  // `pageType` state narrowed by the caller to a block-body arm.
  blockBodyPageType: BlockBodyDoc["pageType"]
  currentLocale: Locale
  title: string
  metaTitle: string
  metaDescription: string
  blocks: Block[]
  sharedFieldValues: Record<string, unknown>
  localizedFieldValues: Record<string, unknown>
  presentationCatalog: { revision: string } | null | undefined
  saveEditorSnapshotDraft: ReactMutation<
    typeof api.cms.publication.saveEditorDraft
  >
}): Promise<void> {
  try {
    // A descriptor field without a value (an unset post category) is not a
    // field to carry over.
    const hasLocalizedFields = Object.values(localizedFieldValues).some(
      (value) => value !== undefined
    )
    const hasSharedFields = Object.keys(sharedFieldValues).length > 0
    if (hasLocalizedFields || hasSharedFields) {
      const localizedDraft = hasLocalizedFields
        ? {
            pageType: blockBodyPageType,
            localized: {
              title:
                title || getContentDefault(currentLocale, "recoveredDraft"),
              metaTitle: metaTitle || undefined,
              metaDescription: metaDescription || undefined,
              ...localizedFieldValues,
            },
            blocks,
          }
        : undefined
      const target = await convex.query(api.cms.pages.getForEdit, {
        id: newId,
      })
      // A copy with no publishing state cannot take a draft write.
      const targetPublication = target?.publication
      if (!target || !targetPublication)
        throw new Error("Created page is unavailable")
      await saveEditorSnapshotDraft({
        pageId: newId,
        expectedLifecycleGeneration: targetPublication.lifecycleGeneration,
        ...(presentationCatalog
          ? {
              expectedPresentationCatalogRevision: presentationCatalog.revision,
            }
          : {}),
        ...(hasSharedFields
          ? {
              shared: {
                sharedFieldsJson: JSON.stringify(sharedFieldValues),
                expectedGeneration: targetPublication.sharedDraftGeneration,
              },
            }
          : {}),
        ...(localizedDraft
          ? {
              localized: {
                locale: currentLocale,
                slug:
                  target.page.localizedSlugs?.[currentLocale] ??
                  target.page.slug,
                draft: localizedDraft as SnapshotEditorDraftArgs["draft"],
                expectedGeneration:
                  targetPublication.locales.find(
                    (entry) => entry.locale === currentLocale
                  )?.draftGeneration ?? 0,
              },
            }
          : {}),
      })
    }
  } catch {
    // Descriptor-field carry-over failed — the recovered draft still
    // exists with title/meta/blocks; the user can re-enter descriptor
    // fields there. Silent by design; no destructive fallback path.
  }
}

type LocaleOutcome = {
  draftGeneration: number
  publicGeneration: number
  hasDraft: boolean
}

// This session's own last Publish or Unpublish of one language: the public
// generation it produced and the shared generation that it sent or saw.
type OwnPublication = {
  publicGeneration: number
  sharedGeneration: number
  live: boolean
}

type PageEditorProps = {
  page: Page
  // Supplied by the editor page's `pages.getForEdit` server read. Seeds the
  // "Unpublished changes" badge (via `hasStaging`).
  hasStaging: boolean
  // The languages that have a working draft, from the same server read. When
  // absent, `hasStaging` applies to every language.
  draftLocales?: readonly string[]
  // The languages that are live now and whose live version lacks a shared
  // value (parent page, share image, shared custom field) that is saved, from
  // the same server read. Absent: none.
  sharedPendingLocales?: readonly string[]
  stagingUpdatedAt: number | undefined
  // The page's publishing state (generations per language). Every editor
  // runs on it; the route shows "not found" without it.
  publication: SnapshotEditorPublication
  aiWritingRouteData?: AdminAiWritingRouteData
  aiTranslationRouteData?: AdminAiTranslationRouteData
  archiveStateVerificationFailure?: boolean
  // F09b: the open language replacement's target, resolved by the route from
  // the server. Set only when the owner writes the new-language version; the
  // editor then saves through the target-draft commands and cannot publish.
  targetDraftLocale?: string
  // The open replacement's target in ordinary editing. Its draft is in
  // `page.content` too, so the editor never opens on it.
  replacementTargetLocale?: string
  // Validated against enabled locales by the server route.
  requestedLocale?: string
  initialPanel?: "blocks" | "settings"
  routeDefaultLocale?: string
  // The site's languages as the server route read them, so the opening
  // language is right on the first render, before the client query answers.
  routeEnabledLocales?: readonly string[]
  // The home page id as the route read it, for the same first-render reason.
  routeHomePageId?: string
}

type RestoredEditorDraft = {
  pageId: Id<"pages">
  locale: string
  editorLocale?: string
  // The tab the remount opens, when it is not the tab open at reconciliation
  // (a Translation Accept opens its target language).
  requestedEditorLocale?: string
  removedTitleLinks?: TitleWriteReport[]
  retainedDrafts?: Record<string, LocaleDraft>
  restoreStartedAt?: number
  saveBase?: RetainedPageSaveBase
  sharedSaveBase?: RetainedPageSaveBase
  retainedSharedDraft?: RetainedSharedPageSaveDraft
  retainedHistoryBase?: { save: RetainedPageSaveBase }
  // The replaced tab's generation base, one entry per language it held.
  retainedPublicationBase?: SnapshotEditorPublication
} & (
  | { draftGeneration: number; sharedDraftGeneration: number }
  | { updatedAt: number }
)

export function PageEditor(props: PageEditorProps) {
  // The server's conversion diagnostics cannot be recovered from canonical
  // content. Hold them above the session until its refreshed draft arrives.
  const [restored, setRestored] = useState<RestoredEditorDraft | null>(null)
  const ready =
    restored &&
    restored.pageId === props.page._id &&
    ("draftGeneration" in restored
      ? props.publication.sharedDraftGeneration >=
          restored.sharedDraftGeneration &&
        props.publication.locales.some(
          (locale) =>
            locale.locale === restored.locale &&
            locale.draftGeneration >= restored.draftGeneration
        )
      : (props.stagingUpdatedAt ?? props.page.updatedAt) >= restored.updatedAt)
  const adopt = ready && restored.retainedDrafts !== undefined
  return (
    <PageEditorSession
      {...props}
      key={
        adopt
          ? "draftGeneration" in restored
            ? `history-${restored.draftGeneration}-${restored.sharedDraftGeneration}`
            : `history-revision-${restored.updatedAt}`
          : "initial"
      }
      initialEditorLocale={adopt ? restored.editorLocale : undefined}
      initialTitleReports={adopt ? restored.removedTitleLinks : undefined}
      retainedDrafts={adopt ? restored.retainedDrafts : undefined}
      retainedHistoryBase={adopt ? restored.retainedHistoryBase : undefined}
      retainedPublicationBase={
        adopt ? restored.retainedPublicationBase : undefined
      }
      restoredLocale={adopt ? restored.locale : undefined}
      retainedSharedDraft={adopt ? restored.retainedSharedDraft : undefined}
      pendingHistoryRestore={ready && !adopt ? restored : undefined}
      onHistoryRestored={setRestored}
    />
  )
}

function PageEditorSession({
  page,
  hasStaging: initialHasStaging,
  draftLocales,
  sharedPendingLocales,
  stagingUpdatedAt: initialStagingUpdatedAt,
  publication,
  aiWritingRouteData,
  aiTranslationRouteData,
  archiveStateVerificationFailure = false,
  targetDraftLocale,
  replacementTargetLocale,
  requestedLocale,
  initialPanel = "blocks",
  routeDefaultLocale,
  routeEnabledLocales,
  routeHomePageId,
  initialEditorLocale,
  initialTitleReports,
  retainedDrafts,
  retainedHistoryBase,
  retainedPublicationBase,
  restoredLocale,
  retainedSharedDraft,
  onHistoryRestored,
  pendingHistoryRestore,
}: PageEditorProps & {
  initialEditorLocale?: string
  initialTitleReports?: TitleWriteReport[]
  retainedDrafts?: Record<string, LocaleDraft>
  retainedHistoryBase?: RestoredEditorDraft["retainedHistoryBase"]
  retainedPublicationBase?: RestoredEditorDraft["retainedPublicationBase"]
  restoredLocale?: string
  retainedSharedDraft?: RestoredEditorDraft["retainedSharedDraft"]
  pendingHistoryRestore?: RestoredEditorDraft
  onHistoryRestored(result: RestoredEditorDraft): void
}) {
  const router = useRouter()
  const confirm = useConfirm()
  const displayError = useCaughtError()
  const adminLocale = useLocale()
  const format = useFormatter()
  const t = useTranslations("editor.page")
  const moduleAvailability = useBlockModuleAvailability()
  const moduleStateFailed = useModuleStateFailure()
  const nameKind = pageNameKind(contentTypeDefs[page.pageType])
  const ownsPageHeading = nameKind === "heading"
  const nameLabel = t(
    nameKind === "name" ? "pageName" : ownsPageHeading ? "pageTitle" : "plainPageTitle"
  )
  const tPageSave = useTranslations("editor.pageSave")
  const tLanguageChange = useTranslations("editor.page.languageChange")
  const readinessCopy = usePrePublishReadinessCopy()
  const tReadiness = useTranslations("editor.readiness")
  const tPrePublish = useTranslations("editor.prePublish")
  const resolveChecklistTarget = useChecklistTarget()
  const { packages: scriptPackages } = useBlockStates()
  const packageSentence = usePackageSentence()

  // These reads never throw during render. A failure shows one local
  // error in the notice area; the data stays as while loading.
  const siteConfigQuery = useResilientQuery(api.cms.settings.getSiteConfig, {})
  const siteConfig = siteConfigQuery.data
  const publishedInHiddenLanguage = usePublishedInHiddenLanguage(siteConfig)
  // F09 row 39: set only during a content-language replacement.
  const sourcePublicationNoticeQuery = useResilientQuery(
    api.cms.language.getSourcePublicationNotice,
    { pageId: page._id }
  )
  const sourcePublicationNotice = sourcePublicationNoticeQuery.data
  const retainedTargetRemedyQuery = useResilientQuery(
    api.cms.language.getRetainedTargetDraftRemedy,
    !targetDraftLocale ? { pageId: page._id } : "skip"
  )
  const retainedTargetRemedy = retainedTargetRemedyQuery.data
  const workflow = useEditionPageWorkflow(page._id)
  const enabledLocales = siteConfig?.enabledLocales ?? ["en"]
  const defaultLocale = siteConfig?.defaultLocale ?? routeDefaultLocale ?? "en"
  const translationOffText = useTranslationOffMessage()(page.pageType)

  // Candidate parents for the page-settings selector. Excludes self and any
  // descendant of this page (walk up each candidate's `parentId` chain). The
  // server enforces the same constraint — this just hides invalid options.
  //
  // Read ONCE at mount, deliberately not a subscription. As `useQuery` this
  // held a live subscription whose read set was the whole `pages` table, so
  // every save re-executed it — re-reading up to 500 full page documents to
  // recompute a dropdown. Convex bills database I/O on each execution, and it
  // is the tightest free-plan limit. `listSummaries` also trims the payload
  // (egress), but not re-executing is the part that matters.
  //
  // Tradeoff: the list won't live-update if someone else adds a page while
  // this editor is open. Acceptable for a parent picker — the server
  // re-validates the hierarchy on save regardless.
  const convex = useConvex()
  const [allPages, setAllPages] = useState<PageSummaryRow[] | undefined>(
    undefined
  )
  useEffect(() => {
    let active = true
    void convex
      .query(api.cms.pages.listSummaries, {})
      .then((rows) => {
        if (active) setAllPages(rows)
      })
      .catch(() => {
        // A failed parent list must not break the editor; the selector just
        // shows "No parent" until reload.
        if (active) setAllPages([])
      })
    return () => {
      active = false
    }
  }, [convex])
  const parentOptions = (() => {
    if (!allPages) return []
    const parentOf = new Map(allPages.map((p) => [p._id, p.parentId]))
    const isDescendant = (id: string) => {
      let cursor: string | undefined =
        parentOf.get(id as Id<"pages">) ?? undefined
      const seen = new Set<string>()
      while (cursor && !seen.has(cursor)) {
        if (cursor === page._id) return true
        seen.add(cursor)
        cursor = parentOf.get(cursor as Id<"pages">) ?? undefined
      }
      return false
    }
    return allPages.filter(
      (p) =>
        p._id !== page._id &&
        p.status !== "archived" &&
        !isDescendant(p._id)
    )
  })()

  // Locales that already have content (used for the "has content" indicator).
  const localesWithContent = enabledLocales.filter(
    (l) => page.content?.[l]?.title
  )
  // Explicit target draft > later history restore > URL request (except the
  // replacement target) > the interface language when it is a site language >
  // the site's default language. A request only seeds mount.
  const siteLocalesAtMount = siteConfig?.enabledLocales ?? routeEnabledLocales
  const [currentLocale, setCurrentLocale] = useState<Locale>(
    targetDraftLocale ??
      initialEditorLocale ??
      (requestedLocale !== replacementTargetLocale
        ? requestedLocale
        : undefined) ??
      (siteLocalesAtMount?.includes(adminLocale) &&
      adminLocale !== replacementTargetLocale
        ? adminLocale
        : defaultLocale)
  )
  // The open language version is hidden from the site by its content type's
  // translation switch: the server refuses Publish there (the same rule).
  const hiddenByTranslationSwitch = useHiddenByTranslationSwitch({
    pageId: page._id,
    pageType: page.pageType,
    locale: currentLocale,
    enabledLocales,
    homePageId: siteConfig?.homePageId ?? routeHomePageId,
  })
  // An enabled language without a saved draft or verified frozen base has
  // nothing for the server checklist to read yet. Use the editor projection,
  // not the title (an empty saved title still needs its own checklist).
  // Unloaded content, disabled locales and contradictory saved state remain
  // subscribed so an actual validation/access error is never hidden.
  const savedLocalePublication = publication.locales.find(
    (entry) => entry.locale === currentLocale
  )
  const untranslatedLocale =
    siteLocalesAtMount?.includes(currentLocale) === true &&
    page.content !== undefined &&
    page.content[currentLocale] === undefined &&
    (!savedLocalePublication ||
      savedLocalePublication.state === "not_translated") &&
    !savedLocalePublication?.currentSnapshotId
  const { result: prePublishChecklistResult, retry: retryPrePublishChecklist } =
    usePrePublishChecklist(
      page._id,
      currentLocale,
      !targetDraftLocale && !untranslatedLocale
    )
  const prePublishChecklistError = prePublishChecklistResult instanceof Error
  // This known absent-language state is settled, not a pending request. Reuse
  // the missing-translation blocker code until a saved draft arrives; only the
  // server checklist can make a saved language publishable. Its shown text is
  // `absentLanguageNotice`, set where Translation's readiness is known.
  const prePublishChecklist: PrePublishChecklist | undefined =
    untranslatedLocale
      ? {
          canPublish: false,
          blockers: [
            {
              code: "missing_enabled_locale_translation",
              severity: "blocker",
              message: tPrePublish("items.missingTranslation", {
                locale: currentLocale.toUpperCase(),
              }),
              field: `content.${currentLocale}`,
              locales: [currentLocale],
            },
          ],
          warnings: [],
        }
      : prePublishChecklistError
        ? undefined
        : prePublishChecklistResult
  // fix12: that blocker names the missing language and how to get it, never
  // the whole page. A language with content to open or translate from: the
  // site default when it has content, else the first enabled one that does.
  const absentLanguageSource: Locale | undefined = !untranslatedLocale
    ? undefined
    : defaultLocale !== currentLocale && page.content?.[defaultLocale] !== undefined
      ? defaultLocale
      : enabledLocales.find(
          (locale) => locale !== currentLocale && page.content?.[locale] !== undefined
        )
  function absentLanguageNotice(canTranslate: boolean): AbsentLanguage {
    const locale = languageNameInSentence(currentLocale, adminLocale)
    if (!absentLanguageSource)
      return { text: tPrePublish("items.absentLanguage", { locale }) }
    const name = languageNameInSentence(absentLanguageSource, adminLocale)
    return {
      text: canTranslate
        ? tPrePublish("items.absentLanguageTranslate", { locale, source: name })
        : tPrePublish("items.absentLanguage", { locale }),
      source: {
        locale: absentLanguageSource,
        name,
        href: `/admin/pages/${page._id}?locale=${encodeURIComponent(absentLanguageSource)}`,
      },
    }
  }
  const publishReadinessUnavailable =
    !targetDraftLocale &&
    (prePublishChecklistError || prePublishChecklist === undefined)
  const publishReadinessDisabledReason = prePublishChecklistError
    ? tReadiness("publishWait")
    : tReadiness("checking")
  const activeLocaleRef = useRef<Locale>(currentLocale)

  const isHome = (siteConfig?.homePageId ?? routeHomePageId) === page._id
  const retainedLocaleDraft = retainedDrafts?.[currentLocale]
  const localeContent =
    retainedLocaleDraft ?? asBlockBodyLocaleBag(page.content?.[currentLocale])
  const [initialPageDraftHandoff] = useState(() =>
    readPageDraftHandoff(page._id)
  )

  // The base slug is the address in the language the page was written in (or
  // in the language that was the default when it was saved). When the default
  // language was switched afterwards, a language with no content of its own yet
  // does not own that address: it starts from its own title, so translating
  // into it never inherits (or overwrites) the other language's address.
  function isUntranslatedDefault(locale: Locale): boolean {
    // The home page's address is its own: it never adopts a title's.
    if (isHome) return false
    const content = page.content ?? {}
    if (getTitle(page, locale) || content[locale]) return false
    return Object.keys(content).length > 0
  }

  // The slug a locale starts from in the editor:
  //  - an explicit per-locale override, if one was saved;
  //  - else the base slug for the default locale, when that locale has content
  //    (a page saved with an empty address, e.g. a non-Latin title created
  //    before the slug fallback, adopts the title's address so its first Save
  //    is not refused);
  //  - else (a locale with no address of its own yet, including a default
  //    language not translated yet) the slugified title, so each locale
  //    auto-generates its own slug (FR "mes produits" → /mes-produits)
  //    instead of inheriting the default-locale slug.
  function initialSlugFor(locale: Locale): string {
    const override = page.localizedSlugs?.[locale]
    if (override) return override
    if (locale === defaultLocale && !isUntranslatedDefault(locale)) {
      return page.slug || slugify(getTitle(page, locale))
    }
    return slugify(getTitle(page, locale))
  }
  // Linked = the slug still tracks the slugified title (auto-generate on);
  // false once the user manually diverges.
  function isSlugLinked(locale: Locale, slugVal: string): boolean {
    // An empty slug tracks the title, as on a locale switch; otherwise a
    // new-language version with no title yet would save without a slug.
    if (!slugVal) return true
    const t = getTitle(page, locale)
    return !!t && slugify(t) === slugVal
  }

  const pendingTags = usePendingTags()
  // One draft authority across locale, field and inline activation changes.
  const draftRevisionRef = useRef(0)
  const [draftRevision, setDraftRevision] = useState(0)
  // Counts every write to a field of the draft, with no state: reading it never
  // renders. `advanceDraftRevision` also feeds a BlocksPanel prop, so it stays
  // limited to title and block commits. Save compares this count to tell that a
  // pending capture was overtaken by typing React has not reflected in
  // `draftRef` yet.
  const draftWritesRef = useRef(0)
  function noteDraftWrite() {
    draftWritesRef.current += 1
  }
  function advanceDraftRevision() {
    noteDraftWrite()
    draftRevisionRef.current += 1
    setDraftRevision(draftRevisionRef.current)
  }
  // The remaining draft fields count their writes too (title and blocks go
  // through `advanceDraftRevision`).
  function setSlug(value: SetStateAction<typeof slug>) {
    noteDraftWrite()
    // Only the two typing handlers mark their address as typed, after this.
    setTypedSlug(null)
    setSlugState(value)
  }
  function setPageType(value: SetStateAction<typeof pageType>) {
    noteDraftWrite()
    setPageTypeState(value)
  }
  function setParentId(value: SetStateAction<typeof parentId>) {
    noteDraftWrite()
    setParentIdState(value)
  }
  function setMetaTitle(value: SetStateAction<typeof metaTitle>) {
    noteDraftWrite()
    setMetaTitleState(value)
  }
  function setMetaDescription(value: SetStateAction<typeof metaDescription>) {
    noteDraftWrite()
    setMetaDescriptionState(value)
  }
  function setSeoNoIndex(value: SetStateAction<typeof seoNoIndex>) {
    noteDraftWrite()
    setSeoNoIndexState(value)
  }
  function setSeoNoFollow(value: SetStateAction<typeof seoNoFollow>) {
    noteDraftWrite()
    setSeoNoFollowState(value)
  }
  function setSeoOgTitle(value: SetStateAction<typeof seoOgTitle>) {
    noteDraftWrite()
    setSeoOgTitleState(value)
  }
  function setSeoOgDescription(value: SetStateAction<typeof seoOgDescription>) {
    noteDraftWrite()
    setSeoOgDescriptionState(value)
  }
  function setCopiedLanguageValues(value: CopiedLanguageValues | undefined) {
    noteDraftWrite()
    setCopiedLanguageValuesState(value)
  }
  // A language's own search and social values: its cached draft's, else the
  // stored ones.
  function languageSeoFor(locale: Locale, draft: LocaleDraft | undefined) {
    const stored = (
      page.content?.[locale] as { seo?: PerLanguageSeo } | undefined
    )?.seo
    return {
      seoNoIndex: draft?.seoNoIndex ?? stored?.noIndex ?? false,
      seoNoFollow: draft?.seoNoFollow ?? stored?.noFollow ?? false,
      seoOgTitle: draft?.seoOgTitle ?? stored?.ogTitle ?? "",
      seoOgDescription: draft?.seoOgDescription ?? stored?.ogDescription ?? "",
      copiedLanguageValues: draft?.copiedLanguageValues,
    }
  }
  // The open language's search and social values, for a draft capture.
  function activeLanguageSeo() {
    return {
      seoNoIndex,
      seoNoFollow,
      seoOgTitle,
      seoOgDescription,
      copiedLanguageValues,
    }
  }
  function setSeoOgImage(value: SetStateAction<typeof seoOgImage>) {
    noteDraftWrite()
    setSeoOgImageState(value)
  }
  function setSharedFieldValues(
    value: SetStateAction<typeof sharedFieldValues>
  ) {
    noteDraftWrite()
    setSharedFieldValuesState(value)
  }
  function setLocalizedFieldValues(
    value: SetStateAction<typeof localizedFieldValues>
  ) {
    if (typeof value !== "function") {
      headingRef.current = typeof value.heading === "string" ? value.heading : undefined
    }
    noteDraftWrite()
    setLocalizedFieldValuesState(value)
  }
  const [title, setTitleState] = useState(
    () => retainedLocaleDraft?.title ?? getTitle(page, currentLocale)
  )
  const [transferPending, setTransferPending] = useState(false)
  const transferSequence = useRef(0)
  const transferPendingRef = useRef<TransferToken | null>(null)
  function finishPendingTransfer(token: TransferToken) {
    const pending = transferPendingRef.current
    if (
      !pending ||
      pending.scopeKey !== token.scopeKey ||
      pending.sequence !== token.sequence
    ) return
    transferPendingRef.current = null
    setTransferPending(false)
  }
  const titleRequiredId = useId()
  const saveReasonId = useId()
  const publishReasonId = useId()
  function setTitle(value: string) {
    advanceDraftRevision()
    setTitleState(value)
  }
  const [slug, setSlugState] = useState(
    () =>
      retainedLocaleDraft?.slug ??
      initialPageDraftHandoff?.slug ??
      initialSlugFor(currentLocale)
  )
  /** The address the owner last typed, until its check catches up. */
  const [typedSlug, setTypedSlug] = useState<string | null>(null)
  const [slugLinked, setSlugLinked] = useState(
    () => {
      const retained = retainedPublicationBase?.locales.find(
        (entry) => entry.locale === currentLocale
      )
      const current = publication.locales.find(
        (entry) => entry.locale === currentLocale
      )
      const retainedGeneration = retained?.publicGeneration ?? 0
      const currentGeneration = current?.publicGeneration ?? 0
      let selected = current
      if (retainedGeneration > currentGeneration) {
        selected = retained
      }
      if (wasLocalePublished(selected)) return false
      return retainedLocaleDraft?.slugLinked ??
      (initialPageDraftHandoff?.slug
        ? false
        : isSlugLinked(currentLocale, initialSlugFor(currentLocale)))
    }
  )
  const [pageType, setPageTypeState] = useState(
    retainedSharedDraft?.values.pageType ?? page.pageType
  )
  // Track each language’s persisted identifier after Save.
  const [, setSavedSlugByLocale] = useState<
    Record<string, string>
  >(() => {
    const map: Record<string, string> = {}
    if (page.slug) map[defaultLocale] = page.slug
    for (const [loc, s] of Object.entries(page.localizedSlugs ?? {})) {
      if (s) map[loc] = s
    }
    return map
  })
  // "" = no parent (root). Convex `parentId` is `v.optional(v.id("pages"))`,
  // so we send `undefined` to clear it on save.
  const [parentId, setParentIdState] = useState<string>(
    retainedSharedDraft?.values.parentId ?? page.parentId ?? ""
  )
  const [metaTitle, setMetaTitleState] = useState(
    initialPageDraftHandoff?.metaTitle ?? localeContent?.metaTitle ?? ""
  )
  const [metaDescription, setMetaDescriptionState] = useState(
    initialPageDraftHandoff?.metaDescription ??
      localeContent?.metaDescription ??
      ""
  )
  const [initialTitleAdoption] = useState(() =>
    prepareBlockTitles(
      initialPageDraftHandoff?.blocks ?? localeContent?.blocks ?? [],
      currentLocale,
      mergeTitleReports(
        initialTitleReports ?? [],
        retainedLocaleDraft?.removedTitleLinks ?? []
      )
    )
  )
  const titleReports = useRef<TitleWriteReport[]>(initialTitleAdoption.reports)
  const [blocks, setBlocksState] = useState<Block[]>(initialTitleAdoption.value)
  const blocksRef = useRef(blocks)
  const readinessReport = useRef<PageReadinessHandle>(null)
  const [focusedFieldTarget, setFocusedFieldTarget] =
    useState<(BlockFieldFocusTarget & { checklistEpoch?: number; isStillCurrent?: () => boolean }) | null>(null)
  const pendingChecklistFocus = useRef<(() => void) | null>(null)
  // The form's text editor is ready before the first click on a list item.
  useEffect(() => void loadRichTextEditor(), [])
  // Cancels the accent ring a "Go to field" jump put on its target.
  const goToFieldRing = useRef<(() => void) | null>(null)
  useEffect(() => () => goToFieldRing.current?.(), [])
  function observePendingChecklistFocus() {
    // The form focuses on a later frame or after its lazy field mounts. Retire
    // this guard when focus arrives, the user takes over, or the wait expires.
    const events = ["focusin", "pointerdown", "keydown", "wheel"] as const
    function settle() {
      for (const event of events) document.removeEventListener(event, settle, true)
      window.clearTimeout(timeout)
      pendingChecklistFocus.current = null
    }
    const timeout = window.setTimeout(settle, 5_000)
    pendingChecklistFocus.current = settle
    for (const event of events)
      document.addEventListener(event, settle, { capture: true, passive: true })
  }

  function openReadinessReport() {
    readinessReport.current?.open()
    return false
  }

  useEffect(() => {
    const pending = pendingChecklistFocus
    return () => pending.current?.()
  }, [])
  const invalidatedChecklistLocales = useRef(new Set([
    ...Object.keys(retainedDrafts ?? {}),
    ...(initialPageDraftHandoff ? [currentLocale] : []),
  ]))
  const checklistStructureVersions = useRef(new Map<string, number>())
  const acceptedChecklistSaves = useRef(new Map<string, {
    structureVersion: number
    generation: number
    blocksKey: string
    checklist?: PrePublishChecklist
  }>())
  const [pairingRevision, setPairingRevision] = useState(0)
  function invalidateChecklistStructure(locale: string) {
    invalidatedChecklistLocales.current.add(locale)
    checklistStructureVersions.current.set(
      locale,
      (checklistStructureVersions.current.get(locale) ?? 0) + 1
    )
  }
  const blocksEpochRef = useRef(0)
  const [blocksEpoch, setBlocksEpoch] = useState(0)
  function prepareIncomingDraft<
    T extends { blocks: Block[]; removedTitleLinks?: TitleWriteReport[] },
  >(draft: T, locale = currentLocale) {
    const prepared = prepareBlockTitleDraft(draft, locale, titleReports.current)
    return {
      ...prepared,
      structuralChange: hasStructuralBlockChange(
        blocksRef.current,
        prepared.blocks
      ),
    }
  }
  // Commit only prepared values. Parsing, cloning, validation and structural
  // comparison all finish before any parent state/ref/cache is published.
  function commitPreparedBlocks(
    prepared: {
      blocks: Block[]
      removedTitleLinks?: TitleWriteReport[]
      structuralChange: boolean
    },
    structural = true,
    switchingLocale = false
  ) {
    titleReports.current = prepared.removedTitleLinks ?? []
    if (structural && prepared.structuralChange) {
      if (!switchingLocale) invalidateChecklistStructure(activeLocaleRef.current)
      blocksEpochRef.current += 1
      setBlocksEpoch(blocksEpochRef.current)
      if (pendingChecklistFocus.current) {
        pendingChecklistFocus.current()
        setFocusedFieldTarget(null)
        openReadinessReport()
      }
    }
    // Keep the event-owned baseline ahead of queued React render snapshots.
    blocksRef.current = prepared.blocks
    advanceDraftRevision()
    setBlocksState(prepared.blocks)
  }
  const scheduleSidebarPublication = useRef<(() => void) | null>(null)
  const publishSidebarDraft = useEffectEvent(() => {
    // The frame owns session end; only the parent renderer can publish its
    // event-owned draft and flush the sidebar editor's adoption effects.
    // Nothing to publish when the rendered blocks already are that draft.
    if (blocksRef.current === blocks) return
    flushSync(() => setBlocksState(blocksRef.current))
  })
  function scheduleSidebarPublicationIfFocused() {
    // Composition can settle after focus has already crossed to the sidebar.
    // Keep this value block outside try/catch for the installed compiler.
    if (document.activeElement?.closest("[data-preview-sidebar]")) {
      scheduleSidebarPublication.current?.()
    }
  }
  useEffect(() => {
    const root = document.body
    let live = true
    function schedulePublication() {
      queueMicrotask(() => {
        if (live) publishSidebarDraft()
      })
    }
    scheduleSidebarPublication.current = schedulePublication
    function onSidebarFocus(event: FocusEvent) {
      const target = event.target as Element | null
      if (!target?.closest?.("[data-preview-sidebar]")) return
      // Body capture follows the canvas's document capture. Focus can also
      // be restored during a React commit, so publish after that stack ends,
      // at the microtask checkpoint before the next native input task.
      schedulePublication()
    }
    root.addEventListener("focusin", onSidebarFocus, true)
    return () => {
      live = false
      scheduleSidebarPublication.current = null
      root.removeEventListener("focusin", onSidebarFocus, true)
    }
  }, [])
  function commitPreparedLocale(
    prepared: LocaleDraft & { structuralChange: boolean },
    switchingLocale = false
  ) {
    activeLocaleBufferRef.current = prepared
    setTitle(prepared.title)
    setSlug(prepared.slug)
    setSlugLinked(prepared.slugLinked)
    setAddressWasTyped(prepared.addressWasTyped ?? false)
    setMetaTitle(prepared.metaTitle)
    setMetaDescription(prepared.metaDescription)
    commitPreparedBlocks(prepared, true, switchingLocale)
    setLocalizedFieldValues(prepared.localizedFieldValues)
    // A draft that carries the language's search and social values (a tab
    // switch, Copy from) replaces them; a translation draft keeps them.
    if (prepared.seoNoIndex !== undefined) {
      const seo = languageSeoFor(currentLocale, prepared)
      setSeoNoIndex(seo.seoNoIndex)
      setSeoNoFollow(seo.seoNoFollow)
      setSeoOgTitle(seo.seoOgTitle)
      setSeoOgDescription(seo.seoOgDescription)
      setCopiedLanguageValues(seo.copiedLanguageValues)
    }
  }
  // Sidebar, block copy/translation and AI merge all prepare before publication.
  function setBlocks(value: SetStateAction<Block[]>, locale = currentLocale) {
    const prepared = prepareIncomingDraft(
      {
        blocks: typeof value === "function" ? value(blocksRef.current) : value,
      },
      locale
    )
    commitPreparedBlocks(prepared)
  }
  const activePreviewEditRef = useRef<PreviewActiveEditHandle | null>(null)
  const previewEditBufferRef = useRef<PreviewInlineEditCommit | null>(null)
  const [repeatedPreviewConflict, setRepeatedPreviewConflict] =
    useState<PreviewInlineEditCommit | null>(null)
  const repeatedPreviewConflictRef = useRef<PreviewInlineEditCommit | null>(
    null
  )
  // Descriptor-generic field bags. Populated once from the
  // stored doc + primitive defaults; the generic Content panel edits them,
  // save merges them into the descriptor-shaped `draft.localized` bag.
  // `sharedFieldValues` covers non-system-owned shared descriptor fields
  // (e.g. author `name`/`socials`); `localizedFieldValues` covers
  // non-system-owned localized fields (e.g. author `roleTitle`/`bio`).
  const [sharedFieldValues, setSharedFieldValuesState] = useState<
    Record<string, unknown>
  >(
    () =>
      retainedSharedDraft?.values.sharedFieldValues ??
      extractSharedFieldValues(
        page,
        adminContentTypeSharedFields(page.pageType)
      )
  )
  const [localizedFieldValues, setLocalizedFieldValuesState] = useState<
    Record<string, unknown>
  >(
    () =>
      retainedLocaleDraft?.localizedFieldValues ??
      extractLocalizedFieldValues(
        page,
        adminContentTypeLocalizedFields(page.pageType),
        currentLocale
      )
  )
  const headingRef = useRef(localizedFieldValues.heading as string | undefined)
  useLayoutEffect(() => {
    headingRef.current = typeof localizedFieldValues.heading === "string"
      ? localizedFieldValues.heading
      : undefined
  })
  const [activePanel, setActivePanel] = useState<ActivePanel>(initialPanel)
  const isPhoneViewport = usePhoneViewport()
  const focusedOpeningTitle = useRef(false)
  useEffect(() => {
    if (
      initialPanel !== "settings" ||
      activePanel !== "settings" ||
      focusedOpeningTitle.current
    )
      return
    const input = document.getElementById("settings-title")
    if (input) {
      input.focus()
      focusedOpeningTitle.current = true
    }
  }, [initialPanel, activePanel])
  const [seoFocusRequest, setSeoFocusRequest] = useState(0)
  const handledSeoFocusRequest = useRef(0)
  useEffect(() => {
    if (
      activePanel !== "seo" ||
      handledSeoFocusRequest.current === seoFocusRequest
    )
      return
    const input = document.getElementById("page-meta-title")
    if (input) {
      input.focus()
      handledSeoFocusRequest.current = seoFocusRequest
    }
  }, [seoFocusRequest, activePanel])
  // Go to field for an empty address: Settings › URL identifier, focused once
  // the panel has mounted (as the SEO request above).
  const [addressFocusRequest, setAddressFocusRequest] = useState(0)
  const handledAddressFocusRequest = useRef(0)
  useEffect(() => {
    if (
      activePanel !== "settings" ||
      handledAddressFocusRequest.current === addressFocusRequest
    )
      return
    const input = document.getElementById("page-slug")
    if (input) {
      input.focus()
      handledAddressFocusRequest.current = addressFocusRequest
    }
  }, [addressFocusRequest, activePanel])
  const [blockPickerOpen, setBlockPickerOpen] = useState(false)
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null)
  const [focusedFirstControlTarget, setFocusedFirstControlTarget] =
    useState<BlockFirstControlFocusTarget | null>(null)
  const [previewClickSelection, setPreviewClickSelection] =
    useState<BlockPreviewClickSelection | null>(null)
  // A form-only field ("unsupported") raises no notice: the form control
  // takes the focus at once, and that is the feedback (owner, 2026-11-21).
  // The other refusals keep their notice. It sits above the split view:
  // showing or hiding it moves the preview, so a preview click updates it
  // only once the click sequence is over; each further click restarts the
  // wait.
  const [previewInlineRefusal, setPreviewInlineRefusal] = useState<Exclude<
    PreviewInlineRefusalReason,
    "unsupported"
  > | null>(null)
  const pendingRefusal = useRef<number | undefined>(undefined)
  useEffect(() => {
    const pending = pendingRefusal
    return () => window.clearTimeout(pending.current)
  }, [])
  function settlePreviewInlineRefusal(
    reason: PreviewInlineRefusalReason | null
  ) {
    const shown = reason === "unsupported" ? null : reason
    window.clearTimeout(pendingRefusal.current)
    pendingRefusal.current = window.setTimeout(
      () => setPreviewInlineRefusal(shown),
      PREVIEW_CLICK_SETTLE_MS
    )
  }

  // SEO fields. The social title and description, noindex and nofollow belong
  // to each language (ADR-0037 amendment, 2026-11-17): they travel with the
  // language's draft across tab switches. The social image stays shared.
  const [openingSeo] = useState(() =>
    languageSeoFor(currentLocale, retainedLocaleDraft)
  )
  const [seoNoIndex, setSeoNoIndexState] = useState(openingSeo.seoNoIndex)
  const [seoNoFollow, setSeoNoFollowState] = useState(openingSeo.seoNoFollow)
  const [seoOgTitle, setSeoOgTitleState] = useState(openingSeo.seoOgTitle)
  const [seoOgDescription, setSeoOgDescriptionState] = useState(
    openingSeo.seoOgDescription
  )
  const [copiedLanguageValues, setCopiedLanguageValuesState] = useState(
    openingSeo.copiedLanguageValues
  )
  const [seoOgImage, setSeoOgImageState] = useState(
    retainedSharedDraft?.values.seoOgImage ?? page.seo?.ogImage ?? ""
  )
  const headingValue =
    storedPageHeading(localizedFieldValues) ??
    JSON.stringify(buildPMDocForContract(title, { contract: "title" }))
  const visiblePrePublishChecklist = (() => {
    if (!prePublishChecklist || prePublishChecklistError) return undefined

    // Heading counts and block gaps follow the unsaved blocks of this language,
    // and its name blocker follows the unsaved name. A language with no saved
    // version gets no added blocker: its tab names the missing language instead.
    const hasSavedVersion = page.content?.[currentLocale] !== undefined
    const headingChecklist = withCurrentHeading(
      withCurrentBlockGaps(
        withCurrentH1Warnings(
          withMissingPackages(prePublishChecklist, {
            blocks,
            locale: currentLocale,
            packages: scriptPackages,
            words: packageSentence,
          }),
          {
            blocks,
            locale: currentLocale,
            pageHeading: ownsPageHeading ? headingValue : undefined,
            pageType,
            // As the server: an unreadable module state counts every heading.
            availability: moduleStateFailed ? undefined : moduleAvailability,
          }
        ),
        blocks,
        currentLocale
      ),
      {
        locale: currentLocale,
        defaultLocale,
        pageType: page.pageType,
        name: title,
        addMissing: hasSavedVersion,
      }
    )
    const sharedChecklist = withCurrentEntryFields(headingChecklist, {
      contentType: pageType,
      scope: "shared",
      fields: filterOwnedFields(adminContentTypeSharedFields(pageType), SYSTEM_OWNED_SHARED_FIELDS),
      values: sharedFieldValues,
    })
    const currentChecklist = !hasSavedVersion ? sharedChecklist : withCurrentEntryFields(sharedChecklist, {
      contentType: pageType,
      scope: { locale: currentLocale },
      fields: filterOwnedFields(adminContentTypeLocalizedFields(pageType), SYSTEM_OWNED_LOCALIZED_FIELDS),
      values: localizedFieldValues,
    })

    if (currentLocale !== defaultLocale) return currentChecklist

    const seoDescriptionIsPresent =
      metaDescription.trim().length > 0 || !!page.seo?.metaDescription?.trim()
    const hasContentSections = blocks.length > 0
    const warnings = currentChecklist.warnings.filter((item) => {
      if (item.code === "missing_default_locale_content") {
        return !hasContentSections
      }
      if (item.code === "missing_seo_description") {
        return !seoDescriptionIsPresent
      }
      return true
    })

    return { ...currentChecklist, warnings }
  })()
  const prePublishWarningKey = visiblePrePublishChecklist
    ? checklistItemsKey(visiblePrePublishChecklist.warnings)
    : ""
  const [acknowledgedPrePublishWarnings, setAcknowledgedPrePublishWarnings] =
    useState<string | null>(null)
  const warningsAcknowledged =
    prePublishWarningKey.length > 0 &&
    acknowledgedPrePublishWarnings === prePublishWarningKey
  const hasPublishBlockers =
    (visiblePrePublishChecklist?.blockers.length ?? 0) > 0

  // In-memory per-locale edit cache so switching locales mid-edit (e.g. while
  // translating) doesn't discard unsaved title/meta/block changes.
  const drafts = useRef<Record<string, LocaleDraft>>(retainedDrafts ?? {})
  const [draftSummaries, setDraftSummaries] = useState<
    Record<string, LocaleContentSummary>
  >({})

  // Published Snapshot history belongs to core Publication.
  const HistoryPanelSlot = targetDraftLocale
    ? undefined
    : SnapshotHistoryPanelSlot
  const historyInstalled = HistoryPanelSlot !== undefined
  // Non-routable content types (such as testimonial) have
  // no public URL to serve SEO metadata against, and their
  // pure-form arm's `localizedValidator` doesn't accept
  // `metaTitle`/`metaDescription` — so the SEO tab is hidden.
  // Otherwise an editor could type meta on a testimonial, hit
  // Save, get a success toast, and reload to find the data
  // silently dropped by the strict per-arm draft input.
  const routable =
    adminContentTypes().find((t) => t.type === page.pageType)?.routable !== false
  const panelTabs = [
    {
      id: "blocks" as const,
      icon: Layers,
      title: t("tabs.content"),
    },
    ...(routable
      ? [{ id: "seo" as const, icon: Search, title: t("tabs.seo") }]
      : []),
    {
      id: "settings" as const,
      icon: Settings,
      title: t("tabs.settings"),
    },
    ...(historyInstalled
      ? [
          {
            id: "history" as const,
            icon: History,
            title: t("tabs.history"),
          },
        ]
      : []),
  ] as const
  const activeEditorsQuery = useResilientQuery(
    api.cms.pages.listActiveEditors,
    { pageId: page._id }
  )
  const activeEditors = activeEditorsQuery.data
  const pageEditorLockQuery = useResilientQuery(
    api.cms.pages.getPageEditorLock,
    { pageId: page._id }
  )
  const pageEditorLock = pageEditorLockQuery.data
  const [addressWasTyped, setAddressWasTyped] = useState(
    () => retainedLocaleDraft?.addressWasTyped ?? false
  )
  // One generation base per content buffer this tab holds, taken when each
  // buffer was loaded. `publication` is a server prop that a later
  // `router.refresh()` replaces without reloading any buffer, so it is read only
  // here (the mount payload), at the first visit to a language and at a History
  // remount; never copied over the base on every refresh.
  const [initialPublicationBase] = useState(() =>
    buildSessionBase(
      publication,
      retainedPublicationBase && restoredLocale !== undefined
        ? {
            base: retainedPublicationBase,
            restoredLocale,
            keepRestoredLocale: retainedHistoryBase !== undefined,
            keepShared: retainedSharedDraft !== undefined,
          }
        : undefined
    )
  )
  const publicationRef = useRef(initialPublicationBase)
  const [publicationResult, setPublicationResult] = useState<{
    base: SnapshotEditorPublication
    archived: boolean
  }>()
  // This session's own last result per language. A language with no entry
  // reads the server props directly; an entry gives way to newer server props
  // (another tab, a refresh after a restore). Props with an older draft
  // generation predate this session's Save, whatever their public generation.
  const [localeOutcomes, setLocaleOutcomes] = useState<
    Record<string, LocaleOutcome>
  >({})
  // A shared field (parent page, share image, shared custom fields) is saved
  // once for every language. The server says which live versions lack the
  // saved value (`sharedPendingLocales`). This session keeps two facts, only
  // for the time until server data that includes them arrives: the shared
  // generation that its last Save returned, and for each language its last
  // Publish or Unpublish.
  const [ownSharedGeneration, setOwnSharedGeneration] = useState<number>()
  const [ownPublications, setOwnPublications] = useState<
    Record<string, OwnPublication>
  >({})
  function rememberLocaleOutcome(locale: string, outcome: LocaleOutcome) {
    setLocaleOutcomes((previous) => ({ ...previous, [locale]: outcome }))
  }
  function rememberOwnPublication(locale: string, own: OwnPublication) {
    setOwnPublications((previous) => ({ ...previous, [locale]: own }))
  }
  function localeHasSharedPending(locale: string) {
    const server = publication.locales.find((entry) => entry.locale === locale)
    const own = ownPublications[locale]
    const savedHere = ownSharedGeneration
    // The props are older than this session's Publish of the language: only a
    // shared Save made after that Publish is missing from the live version.
    if (own && (server?.publicGeneration ?? 0) < own.publicGeneration)
      return own.live && savedHere !== undefined && savedHere > own.sharedGeneration
    // The props are older than this session's Save: every live language lacks it.
    if (savedHere !== undefined && publication.sharedDraftGeneration < savedHere)
      return (
        (server?.state ?? (server?.currentSnapshotId ? "published" : "draft")) ===
        "published"
      )
    return sharedPendingLocales?.includes(locale) ?? false
  }
  // The language's own unpublished text: the localized draft state only.
  function localeHasOwnDraft(locale: string) {
    const server = publication.locales.find((entry) => entry.locale === locale)
    const own = localeOutcomes[locale]
    const serverHasDraft = draftLocales
      ? draftLocales.includes(locale)
      : initialHasStaging
    const ownIsCurrent =
      own !== undefined &&
      !(
        server &&
        (server.draftGeneration > own.draftGeneration ||
          (server.draftGeneration === own.draftGeneration &&
            server.publicGeneration > own.publicGeneration))
      )
    return ownIsCurrent ? own.hasDraft : serverHasDraft
  }
  // The badge and Publish: own text, or a saved shared field that the live
  // version lacks.
  function localeHasStaging(locale: string) {
    return localeHasOwnDraft(locale) || localeHasSharedPending(locale)
  }
  const currentLocaleHasOwnDraft = localeHasOwnDraft(currentLocale)
  const currentLocaleHasStaging = localeHasStaging(currentLocale)
  const ownLocale = publicationResult?.base.locales.find(
    (entry) => entry.locale === currentLocale
  )
  const incomingLocale = publication.locales.find(
    (entry) => entry.locale === currentLocale
  )
  const ownsLifecycle =
    publicationResult !== undefined &&
    publicationResult.base.lifecycleGeneration > publication.lifecycleGeneration
  const displayedLocale =
    ownsLifecycle &&
    ownLocale &&
    ownLocale.publicGeneration > (incomingLocale?.publicGeneration ?? -1)
      ? ownLocale
      : incomingLocale
  function localeWasEverPublished(locale: string) {
    const incoming = publication.locales.find((entry) => entry.locale === locale)
    const own = publicationResult?.base.locales.find((entry) => entry.locale === locale)
    const held = initialPublicationBase?.locales.find((entry) => entry.locale === locale)
    return wasLocalePublished({ publicGeneration: Math.max(incoming?.publicGeneration ?? 0, own?.publicGeneration ?? 0, held?.publicGeneration ?? 0) })
  }
  const localeWasPublished = localeWasEverPublished(currentLocale)
  const latestPublicGeneration = Math.max(
    incomingLocale?.publicGeneration ?? 0,
    ownLocale?.publicGeneration ?? 0,
    initialPublicationBase?.locales.find((entry) => entry.locale === currentLocale)?.publicGeneration ?? 0
  )
  const latestLifecycleGeneration = Math.max(
    publication.lifecycleGeneration,
    publicationResult?.base.lifecycleGeneration ?? 0
  )
  const [verifiedLivePath, setVerifiedLivePath] = useState<{
    locale: string
    publicGeneration: number
    lifecycleGeneration: number
    path?: string
  }>()
  const livePathSequence = useRef(0)
  const livePath = verifiedLivePath?.locale === currentLocale &&
    verifiedLivePath.publicGeneration === latestPublicGeneration &&
    verifiedLivePath.lifecycleGeneration === latestLifecycleGeneration
    ? verifiedLivePath.path : undefined

  function verifyLivePath(locale: Locale, publicGeneration: number, lifecycleGeneration: number) {
    const sequence = ++livePathSequence.current
    return Promise.resolve().then(() => convex.query(api.cms.pages.getForEdit, { id: page._id, liveLocale: locale })).then(
      (result) => {
        const row = result?.publication?.locales.find((entry) => entry.locale === locale)
        if (
          sequence !== livePathSequence.current ||
          activeLocaleRef.current !== locale ||
          result?.publication?.lifecycleGeneration !== lifecycleGeneration ||
          row?.publicGeneration !== publicGeneration
        ) return
        setVerifiedLivePath({ locale, publicGeneration, lifecycleGeneration, path: row.livePath })
      },
      () => {
        // A failed verification never turns an unchecked address into a live URL.
        if (sequence === livePathSequence.current && activeLocaleRef.current === locale)
          setVerifiedLivePath(undefined)
      }
    )
  }

  const runLiveCheck = useEffectEvent((locale: Locale, publicGeneration: number, lifecycleGeneration: number) => {
    void verifyLivePath(locale, publicGeneration, lifecycleGeneration)
  })
  useEffect(() => {
    runLiveCheck(currentLocale, latestPublicGeneration, latestLifecycleGeneration)
    return () => { livePathSequence.current += 1 }
  }, [currentLocale, latestPublicGeneration, latestLifecycleGeneration])

  const addressMessages = usePageAddressMessages(defaultLocale)
  // The address check waits 300 ms after the owner's last keystroke in the
  // address or the Heading. Any other change (language switch, draft
  // adoption, restore, allocation) checks the address on screen at once, as
  // before, so the allocation linkage reads the current address.
  const [checkedSlug, setCheckedSlug] = useState(slug)
  if (checkedSlug !== slug && typedSlug !== slug) setCheckedSlug(slug)
  useEffect(() => {
    if (checkedSlug === slug) return
    const timer = window.setTimeout(() => {
      setCheckedSlug(slug)
      setTypedSlug(null)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [checkedSlug, slug])
  const addressCheck = useResilientQuery(
    api.cms.publication.addressAvailability,
    {
      pageId: page._id,
      locale: currentLocale,
      slug: checkedSlug,
      parentId: parentId ? (parentId as Id<"pages">) : null,
      intent: !localeWasPublished && slugLinked && !addressWasTyped ? "generated" : "typed",
    }
  )
  // Only a result for the address on screen counts. A stale, missing or
  // failed check is no result: Save and Publish then let the server decide.
  const addressAvailability =
    checkedSlug === slug && !addressCheck.error
      ? addressCheck.data
      : undefined
  // The Heading-to-address link keeps the last success for this same check
  // through a failure, as the cached `useQuery` did, so a failed check never
  // turns a generated address into a typed one.
  const addressAllocation = (
    checkedSlug === slug ? addressCheck.data : undefined
  )?.entries.find(
    (entry) => entry.locale === currentLocale
  )?.allocation
  const allocatedLinked = Boolean(
    !localeWasPublished &&
    !addressWasTyped &&
    addressAllocation &&
    addressAllocation.wantedSlug === slugify(title) &&
    addressAllocation.allocatedSlug === slug
  )
  const duplicatePage = useMutation(api.cms.publication.duplicatePage)
  const [duplicating, setDuplicating] = useState(false)
  const duplicatingRef = useRef(false)
  const createPage = useMutation(api.cms.pages.create)
  const presentationCatalogQuery = useResilientQuery(
    api.cms.blocks.getPresentationCatalog,
    {}
  )
  const presentationCatalog = presentationCatalogQuery.data
  const saveEditorSnapshotDraft = useMutation(
    api.cms.publication.saveEditorDraft
  )
  const saveTargetLocaleDraft = useMutation(api.cms.publication.saveLocaleDraft)
  const saveTargetSharedDraft = useMutation(api.cms.publication.saveSharedDraft)
  const publishSnapshotLocale = useMutation(api.cms.publication.publishLocale)
  const discardSnapshotLocaleDraft = useMutation(
    api.cms.publication.discardLocaleDraft
  )
  const withdrawSnapshotLocale = useMutation(api.cms.publication.withdrawLocale)
  const archiveSnapshotPage = useMutation(api.cms.publication.archivePage)
  const restoreSnapshotPage = useMutation(api.cms.publication.restorePage)
  const softDeleteSnapshotPage = useMutation(api.cms.publication.softDeletePage)
  const deleteRetainedTargetDraft = useMutation(
    api.cms.language.deleteRetainedTargetDraft
  )
  const [deletingRetainedTargetDraft, setDeletingRetainedTargetDraft] =
    useState(false)
  const displayedStatus = ownsLifecycle
    ? publicationResult.archived
      ? "archived"
      : publicationResult.base.locales.some((entry) => entry.currentSnapshotId)
        ? "published"
        : "draft"
    : page.status

  function rememberPublicationResult(
    base: SnapshotEditorPublication,
    archived: boolean
  ) {
    setPublicationResult({ base: structuredClone(base), archived })
  }
  // Active content and its provenance are captured together. A cached copy
  // is never the authority for a locale that is currently being edited.
  const activeLocaleBufferRef = useRef<LocaleDraft>({
    title,
    slug,
    slugLinked,
    addressWasTyped,
    metaTitle,
    metaDescription,
    blocks,
    localizedFieldValues,
    refusalBase: retainedLocaleDraft?.refusalBase,
  })
  const sharedBufferRef = useRef<
    Buffered<RetainedSharedPageSaveDraft["values"]>
  >({
    pageType,
    parentId,
    seoOgImage,
    sharedFieldValues,
    refusalBase: retainedSharedDraft?.refusalBase,
  })
  function sharedBuffer() {
    return {
      ...sharedBufferRef.current,
      pageType,
      parentId,
      seoOgImage,
      sharedFieldValues,
    }
  }
  function localeRefusal(locale: string) {
    return (
      locale === currentLocale
        ? activeLocaleBufferRef.current
        : drafts.current[locale]
    )?.refusalBase
  }
  function recoveryBaseForLocale(locale: string) {
    return bufferRecoveryBase(
      heldRecoveryBase(publicationRef.current, locale),
      localeRefusal(locale),
      hasUnsavedSharedDraft(sharedBuffer())
        ? sharedBufferRef.current.refusalBase
        : undefined
    )
  }

  const heartbeatPageEditor = useMutation(api.cms.pages.heartbeatPageEditor)
  const leavePagePresence = useMutation(api.cms.pages.leavePagePresence)
  const acquirePageEditorLock = useMutation(api.cms.pages.acquirePageEditorLock)
  const releasePageEditorLock = useMutation(api.cms.pages.releasePageEditorLock)
  // Renew the editor lock right before a staged write. The heartbeat below
  // deliberately pauses while the tab is hidden, so a user returning after
  // more than PAGE_LOCK_ACTIVE_MS can beat the visibilitychange heartbeat to
  // the Save button and hit the hard lock gate in `updateDraft`. Beating here
  // closes that race at the point the lock is actually checked.
  //
  // `false` = another editor holds it (heartbeat never forces), which is a
  // real conflict the take-over UI already handles — not a stale-lock error.
  async function refreshEditorLock(): Promise<boolean> {
    try {
      const result = await heartbeatPageEditor({ pageId: page._id })
      return result.status === "acquired"
    } catch {
      // Network/permission failures surface from the save mutation itself
      // with a better message; don't pre-empt it with a lock error.
      return true
    }
  }

  // This tab must hold a base. The refreshed `publication` prop is never a
  // base for content it did not load, so a write without one is refused
  // through the existing stale-save path (recovery copy kept, Reload loads
  // fresh).
  function snapshotBase() {
    const base = publicationRef.current
    if (!base) throw new Error(staleSaveMessage)
    return base
  }

  function draftSaveBase(patch: Parameters<SaveSnapshotEditorDraft>[0]) {
    const base = snapshotBase()
    const locale = patch.localized?.locale ?? currentLocale
    const localized = patch.localized ? localeRefusal(locale) : undefined
    const shared = patch.shared
      ? sharedBufferRef.current.refusalBase
      : undefined
    const refusal = bufferRecoveryBase(
      heldRecoveryBase(base, locale),
      localized,
      shared
    )
    return localized || shared
      ? adoptRecoveryBase(base, locale, refusal ?? undefined)
      : base
  }

  function currentPublicationLocale(locale = currentLocale) {
    const state = publicationRef.current
    if (!state) return undefined
    return localeBaseOf(state, locale)
  }

  // F09b: `saveEditorDraft` accepts only the current language, so the
  // new-language version saves through the two commands that accept it. They
  // are separate transactions: if the shared half fails after the language
  // half saved, the owner sees the error and a retry resaves both.
  const persistTargetDraft: SaveSnapshotEditorDraft = async (patch, onLocalizedSaved) => {
    const publicationState = draftSaveBase(patch)
    if (patch.localized) {
      const localeState = localeBaseOf(publicationState, patch.localized.locale)
      const result = await saveTargetLocaleDraft({
        pageId: page._id,
        locale: patch.localized.locale,
        slug: patch.localized.slug,
        draft: patch.localized.draft,
        expectedDraftGeneration: localeState.draftGeneration,
        expectedLifecycleGeneration: publicationState.lifecycleGeneration,
        ...(patch.expectedPresentationCatalogRevision
          ? {
              expectedPresentationCatalogRevision:
                patch.expectedPresentationCatalogRevision,
            }
          : {}),
      })
      localeState.draftGeneration = result.generation
      if (
        !publicationState.locales.some(
          (entry) => entry.locale === localeState.locale
        )
      ) {
        publicationState.locales.push(localeState)
      }
      rememberLocaleOutcome(patch.localized.locale, {
        draftGeneration: result.generation,
        publicGeneration: localeState.publicGeneration,
        hasDraft: true,
      })
      onLocalizedSaved?.()
    }
    if (patch.shared) {
      const result = await saveTargetSharedDraft({
        pageId: page._id,
        ...patch.shared,
        expectedSharedDraftGeneration: publicationState.sharedDraftGeneration,
        expectedLifecycleGeneration: publicationState.lifecycleGeneration,
      })
      publicationState.sharedDraftGeneration = result.generation
      setOwnSharedGeneration(result.generation)
    }
    return { updatedAt: currentTimestamp() }
  }

  async function pairAcceptedChecklistSave(
    locale: string,
    accepted: { structureVersion: number; generation: number; blocksKey: string }
  ) {
    acceptedChecklistSaves.current.set(locale, accepted)
    await tryAsync(async () => {
      const checklist = await convex.query(api.cms.pages.getPrePublishChecklist, { pageId: page._id, locale })
      // Read the generation after the checklist. On this same client the
      // checklist cannot be older than the completed Save or newer than this read.
      const saved = await convex.query(api.cms.pages.getForEdit, { id: page._id })
      const savedBlocks = asBlockBodyLocaleBag(saved?.page.content?.[locale])?.blocks
      if (
        acceptedChecklistSaves.current.get(locale) !== accepted ||
        (checklistStructureVersions.current.get(locale) ?? 0) !== accepted.structureVersion ||
        saved?.publication?.locales.find((entry) => entry.locale === locale)?.draftGeneration !== accepted.generation ||
        !savedBlocks || checklistBlocksKey(savedBlocks) !== accepted.blocksKey
      ) return
      acceptedChecklistSaves.current.set(locale, { ...accepted, checklist })
      setPairingRevision((revision) => revision + 1)
    }, () => {
      // A failed read leaves navigation guarded without changing Save success.
    })
  }

  const persistSnapshotEditorDraft: SaveSnapshotEditorDraft = async (patch, onLocalizedSaved) => {
    if (targetDraftLocale) return persistTargetDraft(patch, onLocalizedSaved)
    const publicationState = draftSaveBase(patch)
    const localeState = patch.localized
      ? localeBaseOf(publicationState, patch.localized.locale)
      : undefined
    const submitted = patch.localized
    const checklistSave = submitted && "blocks" in submitted.draft &&
      (invalidatedChecklistLocales.current.has(submitted.locale) || acceptedChecklistSaves.current.has(submitted.locale))
      ? {
          locale: submitted.locale,
          structureVersion: checklistStructureVersions.current.get(submitted.locale) ?? 0,
          blocksKey: checklistBlocksKey(submitted.draft.blocks as Block[]),
        }
      : undefined
    const result = await saveEditorSnapshotDraft({
      pageId: page._id,
      expectedLifecycleGeneration: publicationState.lifecycleGeneration,
      ...(patch.expectedPresentationCatalogRevision
        ? {
            expectedPresentationCatalogRevision:
              patch.expectedPresentationCatalogRevision,
          }
        : {}),
      ...(patch.shared
        ? {
            shared: {
              ...patch.shared,
              expectedGeneration: publicationState.sharedDraftGeneration,
            },
          }
        : {}),
      ...(patch.localized && localeState
        ? {
            localized: {
              ...patch.localized,
              expectedGeneration: localeState.draftGeneration,
            },
          }
        : {}),
    })
    if (localeState && result.draftGeneration !== undefined) {
      localeState.draftGeneration = result.draftGeneration
      if (
        !publicationState.locales.some(
          (entry) => entry.locale === localeState.locale
        )
      ) {
        publicationState.locales.push(localeState)
      }
      rememberLocaleOutcome(localeState.locale, {
        draftGeneration: result.draftGeneration,
        publicGeneration: localeState.publicGeneration,
        hasDraft: true,
      })
    }
    if (checklistSave && result.draftGeneration !== undefined) {
      const { locale, structureVersion, blocksKey } = checklistSave
      void pairAcceptedChecklistSave(locale, { structureVersion, blocksKey, generation: result.draftGeneration })
    }
    if (result.sharedDraftGeneration !== undefined) {
      publicationState.sharedDraftGeneration = result.sharedDraftGeneration
      setOwnSharedGeneration(result.sharedDraftGeneration)
    }
    return {
      updatedAt: result.updatedAt,
      ...(result.slug ? { slug: result.slug } : {}),
    }
  }

  const editorPublishPage: PublishPage = async () => {
    const publicationState = snapshotBase()
    const localeState = currentPublicationLocale()!
    const publishedLocale = currentLocale
    // The shared generation this Publish sends: its snapshot holds that state.
    const sentSharedGeneration = publicationState.sharedDraftGeneration
    let result: Awaited<ReturnType<typeof publishSnapshotLocale>>
    try {
      result = await publishSnapshotLocale({
        pageId: page._id,
        locale: currentLocale,
        expectedDraftGeneration: localeState.draftGeneration,
        expectedSharedDraftGeneration: publicationState.sharedDraftGeneration,
        expectedPublicGeneration: localeState.publicGeneration,
        expectedLifecycleGeneration: publicationState.lifecycleGeneration,
        expectedReleaseGeneration: localeState.releaseGeneration,
      })
    } catch (err) {
      if (!hasErrorCode(err, "PAGE_LOCALE_PUBLICATION_STALE")) throw err
      let fresh
      try {
        fresh = await convex.query(api.cms.pages.getForEdit, { id: page._id })
      } catch {
        throw new Error(staleSaveMessage)
      }
      if (!adoptPublicClocks(publicationState, fresh?.publication, currentLocale)) {
        throw new Error(staleSaveMessage)
      }
      rememberPublicationResult(publicationState, false)
      throw new Error(refreshedPublishMessage)
    }
    localeState.publicGeneration = result.publicGeneration
    localeState.releaseGeneration += 1
    localeState.currentSnapshotId = result.snapshotId
    localeState.state = "published"
    rememberPublicationResult(publicationState, false)
    rememberLocaleOutcome(currentLocale, {
      draftGeneration: localeState.draftGeneration,
      publicGeneration: result.publicGeneration,
      hasDraft: false,
    })
    rememberOwnPublication(publishedLocale, {
      publicGeneration: result.publicGeneration,
      sharedGeneration: sentSharedGeneration,
      live: true,
    })
    setVerifiedLivePath(undefined)
    await verifyLivePath(currentLocale, result.publicGeneration, publicationState.lifecycleGeneration)
    return { updatedAt: result.publishedAt }
  }

  const editorDiscardDraft: DiscardDraft = async () => {
    const publicationState = snapshotBase()
    const localeState = currentPublicationLocale()!
    const result = await discardSnapshotLocaleDraft({
      pageId: page._id,
      locale: currentLocale,
      expectedDraftGeneration: localeState.draftGeneration,
      expectedLifecycleGeneration: publicationState.lifecycleGeneration,
    })
    localeState.draftGeneration = result.generation
    rememberLocaleOutcome(currentLocale, {
      draftGeneration: result.generation,
      publicGeneration: localeState.publicGeneration,
      hasDraft: false,
    })
    return null
  }

  // Status changes only: hierarchy moves save with the shared draft.
  const editorUpdatePage: UpdatePage = async (args) => {
    const publicationState = snapshotBase()
    if (args.status === "draft") {
      if (displayedStatus === "archived") {
        const result = await restoreSnapshotPage({
          pageId: page._id,
          expectedLifecycleGeneration: publicationState.lifecycleGeneration,
        })
        publicationState.lifecycleGeneration = result.lifecycleGeneration
        for (const localeState of publicationState.locales) {
          if (!localeState.currentSnapshotId) continue
          localeState.publicGeneration += 1
          localeState.currentSnapshotId = undefined
          localeState.state = "draft"
        }
      } else {
        const localeState = currentPublicationLocale()!
        if (!localeState.currentSnapshotId) {
          return { updatedAt: currentTimestamp() }
        }
        await withdrawSnapshotLocale({
          pageId: page._id,
          locale: currentLocale,
          expectedSnapshotId: localeState.currentSnapshotId,
          expectedPublicGeneration: localeState.publicGeneration,
          expectedLifecycleGeneration: publicationState.lifecycleGeneration,
        })
        localeState.publicGeneration += 1
        localeState.currentSnapshotId = undefined
        localeState.state = "draft"
        rememberOwnPublication(currentLocale, {
          publicGeneration: localeState.publicGeneration,
          sharedGeneration: publicationState.sharedDraftGeneration,
          live: false,
        })
        livePathSequence.current += 1
        setVerifiedLivePath(undefined)
      }
      rememberPublicationResult(publicationState, false)
    } else if (args.status === "archived") {
      const result = await archiveSnapshotPage({
        pageId: page._id,
        expectedLifecycleGeneration: publicationState.lifecycleGeneration,
      })
      publicationState.lifecycleGeneration = result.lifecycleGeneration
      rememberPublicationResult(publicationState, true)
    }
    return { updatedAt: currentTimestamp() }
  }

  const {
    hasUnsaved,
    isSaving,
    isPublishing,
    isSaveOrPublishPending,
    savedAt,
    hasStaging,
    recoveryDraft,
    recoveryRefused,
    refuseForRecovery,
    resolveRecoveryDraft,
    clearRecoveryDraftState,
    discardRecoveryDraft,
    flushRecoveryDraft,
    rememberUpdatedAt,
    captureEditorScope,
    isEditorPageMounted,
    hasUnsavedLocaleDraft,
    captureSaveBase,
    captureSharedDraft,
    hasUnsavedSharedDraft,
    save: handleSave,
    ensureSaved,
    publish: handlePublish,
    discard: handleDiscard,
    unpublish: handleUnpublish,
    archive: handleArchive,
    unarchive: handleUnarchive,
  } = usePageSave({
    page,
    hasLiveLocaleBuffer: (locale) => drafts.current[locale] !== undefined,
    localeOwnsBaseSlug: (locale) => !isUntranslatedDefault(locale),
    initialSavedRecoveryBase: heldRecoveryBase(
      initialPublicationBase,
      currentLocale
    ),
    getSavedRecoveryBase: () =>
      heldRecoveryBase(publicationRef.current, currentLocale),
    getRecoveryBase: recoveryBaseForLocale,
    getSharedRefusalBase: () => sharedBufferRef.current.refusalBase,
    retainedSaveBase: retainedHistoryBase?.save,
    retainedSharedDraft,
    getDraftWriteCount: () => draftWritesRef.current,
    defaultLocale,
    currentLocale,
    initialPageDraftHandoff,
    draft: {
      title,
      slug,
      slugLinked,
      addressWasTyped,
      pageType,
      parentId,
      metaTitle,
      metaDescription,
      blocks,
      inlineConflicts: repeatedPreviewConflict
        ? [repeatedPreviewConflict]
        : NO_INLINE_CONFLICTS,
      seoNoIndex,
      seoNoFollow,
      seoOgTitle,
      seoOgDescription,
      seoOgImage,
      sharedFieldValues,
      localizedFieldValues,
      copiedLanguageValues,
    },
    hasStaging: currentLocaleHasStaging,
    hasOwnDraft: currentLocaleHasOwnDraft,
    recoveryDraftForFlush(draft) {
      return {
        ...draft,
        ...prepareBlockTitleDraft(
          { ...draft, blocks: blocksRef.current },
          currentLocale,
          titleReports.current
        ),
        inlineConflicts: repeatedPreviewConflictRef.current
          ? [repeatedPreviewConflictRef.current]
          : [],
      }
    },
    onPreparedDraft(draft) {
      // usePageSave has already prepared/validated this exact draft. Compute
      // comparisons before committing; never adopt it for a second time here.
      const blocksChanged =
        JSON.stringify(blocksRef.current) !== JSON.stringify(draft.blocks)
      const sharedChanged =
        JSON.stringify(sharedFieldValues) !==
        JSON.stringify(draft.sharedFieldValues)
      const localizedChanged =
        JSON.stringify(localizedFieldValues) !==
        JSON.stringify(draft.localizedFieldValues)
      const prepared = {
        ...draft,
        removedTitleLinks: mergeTitleReports(
          titleReports.current,
          draft.removedTitleLinks ?? []
        ),
        structuralChange: false,
      }
      titleReports.current = prepared.removedTitleLinks
      if (blocksChanged) commitPreparedBlocks(prepared, false)
      if (sharedChanged) setSharedFieldValues(prepared.sharedFieldValues)
      if (localizedChanged)
        setLocalizedFieldValues(prepared.localizedFieldValues)
    },
    captureDraft(draft) {
      const handle = activePreviewEditRef.current
      handle?.flush?.()
      if (handle?.isComposing()) {
        toast.error(tPageSave("finishTextInput"))
        return null
      }
      if (repeatedPreviewConflictRef.current) {
        toast.error(t("blockChanged"))
        return null
      }
      return {
        ...draft,
        ...prepareBlockTitleDraft(
          {
            ...draft,
            blocks: blocksRef.current,
            ...(ownsPageHeading && headingRef.current !== undefined
              ? {
                  title: readPageHeading({ heading: headingRef.current }),
                  localizedFieldValues: {
                    ...draft.localizedFieldValues,
                    heading: headingRef.current,
                  },
                }
              : {}),
          },
          currentLocale,
          titleReports.current
        ),
      }
    },
    refuseDraft(draft, { snapshot, addressCleared }) {
      // Runs only for a localized write (title, content or address). Save
      // accepts an empty Heading (owner 2026-11-28): only Publish needs
      // it. Every caller is a user action, so the toast never fires from a
      // background tick.
      // Legacy path: clearing a non-default locale's address is legitimate
      // (it deletes the override and reuses the default-locale address); the
      // snapshot server needs one, and so does a default-locale address that
      // was emptied (a blank one is otherwise ignored and the page keeps its
      // old address while the field shows nothing).
      if ((snapshot || addressCleared) && draft.slug.trim() === "") {
        toast.error(tPageSave("slugRequired"))
        return true
      }
      return false
    },
    stagingUpdatedAt: initialStagingUpdatedAt,
    presentationCatalogRevision: presentationCatalog?.revision,
    saveSnapshotDraft: persistSnapshotEditorDraft,
    addressIntent: () =>
      !localeWasPublished && (slugLinked || allocatedLinked) && !addressWasTyped
        ? "generated"
        : "typed",
    onAddressAllocated: (allocated, wanted) => {
      if (slug === wanted) {
        setSlug(allocated)
      }
    },
    refuseAddress: async (desired, isCurrent) => {
      let checked = addressAvailability
      if (desired !== slug) {
        const queryParentId = parentId ? (parentId as Id<"pages">) : null
        const queryIntent = !localeWasPublished && slugLinked && !addressWasTyped
          ? "generated" : "typed"
        try {
          checked = await convex.query(api.cms.publication.addressAvailability, {
            pageId: page._id, locale: currentLocale, slug: desired,
            parentId: queryParentId,
            intent: queryIntent,
          })
        } catch { checked = undefined }
      }
      // No current result (still waiting, missing or failed): the server
      // checks the address again on save, and its refusal shows there.
      if (
        !checked ||
        (!checked.parentChanged &&
          !localeWasPublished && (slugLinked || allocatedLinked) &&
          !addressWasTyped)
      )
        return false
      const refused = checked.entries.some(
        (entry) => entry.changed && entry.check.kind !== "free"
      )
      if (refused && isCurrent())
        toast.error(addressMessages.refusal(checked.parentChanged))
      return refused
    },
    publishPage: editorPublishPage,
    publishedMessage: () => publishedInHiddenLanguage(page._id, currentLocale),
    discardDraft: editorDiscardDraft,
    updatePage: editorUpdatePage,
    refreshEditorLock,
    setSavedSlugByLocale,
    confirmPrePublishReadiness,
    publishRefusalMessage: (error) =>
      publishBlockerMessage(error, readinessCopy.itemMessage),
    confirmDiscard,
    onSaveConflict: handleSaveConflict,
    pendingTags: pendingTags.settled,
    router,
  })

  function captureTransferToken(): TransferToken {
    return {
      scopeKey: `${page._id}:${currentLocale}`,
      sequence: ++transferSequence.current,
      isCurrent: captureEditorScope(),
    }
  }

  // A queued save may never settle. Its lock belongs to the existing editor
  // scope generation, and must not follow the owner into another scope.
  useEffect(() => {
    const pending = transferPendingRef.current
    if (pending && !pending.isCurrent()) {
      transferPendingRef.current = null
      setTransferPending(false)
    }
  }, [page._id, currentLocale])

  useEffect(() => () => {
    // Late finally callbacks cannot release anything after this mount ends.
    transferPendingRef.current = null
  }, [])

  const ownerQuery = useResilientQuery(api.cms.owner.getOwnerSession, {})
  const owner = ownerQuery.data
  const moveFailureQuery = useResilientQuery(
    api.cms.publication.getChildMoveFailure,
    owner && !targetDraftLocale ? { pageId: page._id, locale: currentLocale } : "skip"
  )
  const retryChildMove = useMutation(api.cms.publication.retryPublishedDescendantMove)
  const tMove = useTranslations("pageAddress")
  const moveFailure = moveFailureQuery.data
  const moveFailureTitle = moveFailure && "title" in moveFailure && typeof moveFailure.title === "string"
    ? moveFailure.title : undefined
  // One local error in the notice area for the reads behind the header. Its
  // Try again retries every failed one.
  const failedHeaderQueries = [
    siteConfigQuery,
    sourcePublicationNoticeQuery,
    retainedTargetRemedyQuery,
    activeEditorsQuery,
    pageEditorLockQuery,
    ownerQuery,
    moveFailureQuery,
  ].filter((query) => query.error !== undefined)
  const canGenerate = owner !== undefined && owner !== null
  // The Heading's "Required" line shows whenever the Heading is empty: Save
  // accepts it, Publish needs it.
  const titleMissing = title.trim() === ""
  // Open state is mirrored in a ref so the More menu's close can tell whether
  // the Copy popover is still open.
  const [copyOpen, setCopyOpenState] = useState(false)
  const copyOpenRef = useRef(false)
  function setCopyOpen(open: boolean) {
    copyOpenRef.current = open
    setCopyOpenState(open)
  }
  // Below sm, Copy opens from the More menu and the desktop trigger is hidden,
  // so the popover anchors beside the language tabs instead. It stays set
  // through a close and reopen (replace confirm) so the reopened popover keeps
  // that anchor.
  const [menuOpenedCopy, setMenuOpenedCopy] = useState(false)
  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const tList = useTranslations("pages.list")
  const lifecycleDialogs = usePageLifecycleDialogs()

  async function handleDuplicate() {
    if (duplicatingRef.current) return
    duplicatingRef.current = true
    setDuplicating(true)
    await tryAsync(
      async () => {
        if (!(await ensureSaved())) return
        const result = await duplicatePage({
          pageId: page._id,
          locale: duplicateOpeningLocale(
            publicationRef.current ?? publication,
            currentLocale,
            defaultLocale
          ),
        })
        toast.success(tList("toast.copyCreated"))
        router.push(
          `/admin/pages/${result.pageId}?locale=${encodeURIComponent(result.locale)}&panel=settings`
        )
      },
      (error) => {
        toast.error(displayError(error, tList("toast.duplicateFailed"), true))
      }
    ).finally(() => {
      duplicatingRef.current = false
      setDuplicating(false)
    })
  }

  const [unpublishAsk, setUnpublishAsk] = useState<UnpublishRequest | null>(
    null
  )
  // Ask the same question as the Pages list before anything is written.
  function requestUnpublish() {
    // A missing state reads as the header does: published when it has a snapshot.
    const locales = publication.locales.map((entry) => ({
      ...entry,
      state: entry.state ?? (entry.currentSnapshotId ? "published" : "draft"),
    }))
    const entry = locales.find((item) => item.locale === currentLocale)
    // Language not published: nothing to ask about; the action behaves as
    // before this question existed.
    if (entry?.state !== "published") {
      void handleUnpublish()
      return
    }
    const isCurrent = captureEditorScope()
    lifecycleDialogs
      .unpublish({
        pageId: page._id,
        locale: currentLocale,
        // The address this language is published at.
        path: entry.path,
        languages: enabledLocales,
        locales,
      })
      .then(
        (request) => {
          if (isCurrent()) setUnpublishAsk(request)
        },
        (error: unknown) => {
          if (isCurrent())
            toast.error(displayError(error, tList("toast.unpublishFailed")))
        }
      )
  }
  const [showPushOut, setShowPushOut] = useState(false)
  // Push direction (translate the current locale INTO another): switch the
  // editor to the target first, then run the pull from the stashed source. The
  // ref + effect avoid reading a stale `currentLocale` from a closure captured
  // before the switch lands.
  const pendingTransfer = useRef<{
    source: Locale
    mode: TranslateMode
    token: TransferToken
    runPushedTranslate?: (
      source: Locale,
      target: Locale
    ) => void | Promise<void>
  } | null>(null)

  const latestLocaleChange = useRef<(locale: Locale) => unknown>(() => {})
  // When locale switches, stash the current locale's in-progress edits, then
  // load the target locale from its cached draft (if any) or the saved page.
  function handleLocaleChange(locale: Locale) {
    if (locale === currentLocale || isSaveOrPublishPending()) return false
    // The fields of this language go: a tag on its way is put in them first.
    const tags = pendingTags.settled()
    if (tags) {
      void tags.then((ready) => ready && latestLocaleChange.current(locale))
      return false
    }
    if (repeatedPreviewConflictRef.current) {
      toast.error(t("blockChanged"))
      return
    }
    const handle = activePreviewEditRef.current
    handle?.flush?.()
    if (handle?.isComposing()) {
      toast.error(tPageSave("finishTextInput"))
      return
    }
    const capturedBlocks = blocksRef.current
    const currentDraft = {
      ...activeLocaleBufferRef.current,
      title: ownsPageHeading && headingRef.current !== undefined
        ? readPageHeading({ heading: headingRef.current })
        : title,
      slug,
      slugLinked,
      addressWasTyped,
      metaTitle,
      metaDescription,
      blocks: capturedBlocks,
      removedTitleLinks: titleReports.current,
      localizedFieldValues: ownsPageHeading && headingRef.current !== undefined
        ? { ...localizedFieldValues, heading: headingRef.current }
        : localizedFieldValues,
      ...activeLanguageSeo(),
    }
    const draft = drafts.current[locale]
    const c = asBlockBodyLocaleBag(page.content?.[locale])
    const nextTitle = draft?.title ?? c?.title ?? ""
    const nextSlug = draft?.slug ?? initialSlugFor(locale)
    const attempted = attempt(() => {
      const prepared = prepareIncomingDraft(
        {
          refusalBase: draft?.refusalBase,
          title: nextTitle,
          slug: nextSlug,
          slugLinked:
            !localeWasEverPublished(locale) && (draft?.slugLinked ?? (!nextSlug || slugify(nextTitle) === nextSlug)),
          addressWasTyped: draft?.addressWasTyped ?? false,
          metaTitle: draft?.metaTitle ?? c?.metaTitle ?? "",
          metaDescription: draft?.metaDescription ?? c?.metaDescription ?? "",
          blocks: draft?.blocks ?? c?.blocks ?? [],
          removedTitleLinks: draft?.removedTitleLinks,
          localizedFieldValues:
            draft?.localizedFieldValues ??
            extractLocalizedFieldValues(
              page,
              adminContentTypeLocalizedFields(page.pageType),
              locale
            ),
          ...languageSeoFor(locale, draft),
        },
        locale
      )
      const currentSummary = summarizeLocaleContent(
        currentDraft,
        adminContentTypeLocalizedFields(page.pageType)
      )
      return { prepared, currentSummary }
    })
    if (!attempted) return false
    const { prepared, currentSummary } = attempted.value
    // A word that was put back must not leave its older browser copy behind.
    flushRecoveryDraft()
    // Capture before the old text document is torn down. Keep a pending
    // recovery choice intact; otherwise persist this locale's latest buffer.
    if (
      (!recoveryDraft || retainRecoveryDraft(page._id, currentLocale, recoveryDraft)) &&
      (hasUnsaved || JSON.stringify(capturedBlocks) !== JSON.stringify(blocks))
    ) {
      const recoveryContent = { ...currentDraft }
      delete recoveryContent.refusalBase
      writeCapturedRecoveryDraft(page._id, {
        base: recoveryBaseForLocale(currentLocale),
        locale: currentLocale,
        ...recoveryContent,
        pageType,
        parentId,
        seoNoIndex,
        seoNoFollow,
        seoOgTitle,
        seoOgDescription,
        seoOgImage,
        sharedFieldValues,
      })
    }
    activePreviewEditRef.current = null
    handlePreviewActiveEditChange(null)
    drafts.current[currentLocale] = currentDraft
    // First visit: this language's content comes from the current `page` prop,
    // so its base comes from the same payload. A revisit keeps its stored base.
    if (!draft && publicationRef.current)
      adoptLocaleBase(publicationRef.current, publication, locale)
    setDraftSummaries((prev) => ({ ...prev, [currentLocale]: currentSummary }))
    commitPreparedLocale(prepared, true)
    setSelectedBlockId(null)
    setFocusedFieldTarget(null)
    activeLocaleRef.current = locale
    setDeletingRetainedTargetDraft(false)
    setCurrentLocale(locale)
    const url = new URL(window.location.href)
    url.searchParams.set("locale", locale)
    window.history.replaceState(null, "", url)
    return true
  }

  const languageChangeNotice = languageChangeEditorNotice(
    sourcePublicationNotice,
    targetDraftLocale !== undefined,
    tLanguageChange
  )

  const otherLocales = enabledLocales.filter((l) => l !== currentLocale)

  // Per-field translation pulls from one default source locale: the default
  // locale when it isn't the one being edited, else the first other *enabled*
  // locale. Deliberately not gated on that locale having content — when it's
  // empty the per-field button shows disabled (consistent affordance) rather
  // than disappearing. Explicit multi-source choice stays in the page menu.
  const fieldSource: Locale | undefined =
    otherLocales.length === 0
      ? undefined
      : otherLocales.includes(defaultLocale)
        ? defaultLocale
        : otherLocales[0]

  // The source locale's saved blocks/title for per-field pulls. Uses saved
  // content (not the `drafts` ref, which can't be read during render); an
  // unsaved edit to a *non-active* source locale is a rare edge we don't chase.
  const fieldSourceBag = fieldSource
    ? asBlockBodyLocaleBag(page.content?.[fieldSource])
    : undefined
  const fieldSourceBlocks: Block[] = fieldSourceBag?.blocks ?? []
  const fieldSourceTitle: string = fieldSource
    ? getTitle(page, fieldSource)
    : ""
  const fieldSourceHeadingValue = fieldSource
    ? (page.content?.[fieldSource] as { heading?: unknown } | undefined)?.heading
    : undefined
  const fieldSourceHeading =
    typeof fieldSourceHeadingValue === "string"
      ? fieldSourceHeadingValue
      : undefined
  const fieldSourceMetaTitle: string = fieldSourceBag?.metaTitle ?? ""
  const fieldSourceMetaDescription: string =
    fieldSourceBag?.metaDescription ?? ""

  function getSavedLocaleSummary(locale: Locale): LocaleContentSummary {
    const saved = asBlockBodyLocaleBag(page.content?.[locale])
    return summarizeLocaleContent(
      {
        title: saved?.title,
        metaTitle: saved?.metaTitle,
        metaDescription: saved?.metaDescription,
        blocks: saved?.blocks,
        // Descriptor localized fields (author roleTitle/bio,
        // future faq/testimonial) count towards hasAny/hasTranslatable so
        // the transfer popover doesn't lie about empty locales that in
        // fact carry descriptor content.
        localizedFieldValues: extractLocalizedFieldValues(
          page,
          adminContentTypeLocalizedFields(page.pageType),
          locale
        ),
      },
      adminContentTypeLocalizedFields(page.pageType)
    )
  }

  function getRenderLocaleSummary(locale: Locale): LocaleContentSummary {
    if (locale === currentLocale) {
      return summarizeLocaleContent(
        {
          title,
          metaTitle,
          metaDescription,
          blocks,
          localizedFieldValues,
        },
        adminContentTypeLocalizedFields(page.pageType)
      )
    }
    return draftSummaries[locale] ?? getSavedLocaleSummary(locale)
  }

  function hasContentForModeInRender(
    locale: Locale,
    mode: TranslateMode
  ): boolean {
    const summary = getRenderLocaleSummary(locale)
    return mode === "copy" ? summary.hasAny : summary.hasTranslatable
  }

  function getLocaleEditorContentForTransfer(locale: Locale) {
    const liveDraft: LocaleDraft | undefined =
      locale === currentLocale
        ? {
            ...activeLocaleBufferRef.current,
            title,
            slug,
            slugLinked,
            addressWasTyped,
            metaTitle,
            metaDescription,
            blocks,
            localizedFieldValues,
            ...activeLanguageSeo(),
          }
        : undefined
    const draft = liveDraft ?? drafts.current[locale]
    const saved = asBlockBodyLocaleBag(page.content?.[locale])

    return {
      draft,
      saved,
      title: draft?.title ?? saved?.title ?? "",
      metaTitle: draft?.metaTitle ?? saved?.metaTitle ?? "",
      metaDescription: draft?.metaDescription ?? saved?.metaDescription ?? "",
      blocks: draft?.blocks ?? saved?.blocks ?? [],
    }
  }

  function hasAnyTransferContentForTransfer(locale: Locale): boolean {
    const c = getLocaleEditorContentForTransfer(locale)
    // Descriptor localized fields feed into the transfer
    // popover's "has content" indicator via `summarizeLocaleContent`, so
    // an author with only roleTitle/bio filled in doesn't look empty.
    const draftLocalizedValues =
      c.draft?.localizedFieldValues ??
      extractLocalizedFieldValues(
        page,
        adminContentTypeLocalizedFields(page.pageType),
        locale
      )
    const summary = summarizeLocaleContent(
      {
        title: c.title,
        metaTitle: c.metaTitle,
        metaDescription: c.metaDescription,
        blocks: c.blocks,
        localizedFieldValues: draftLocalizedValues,
      },
      adminContentTypeLocalizedFields(page.pageType)
    )
    return summary.hasAny
  }

  function localeDraftDiffersFromSaved(locale: Locale): boolean {
    const c = getLocaleEditorContentForTransfer(locale)
    if (!c.draft) return false
    return (
      c.draft.title !== (c.saved?.title ?? "") ||
      c.draft.metaTitle !== (c.saved?.metaTitle ?? "") ||
      c.draft.metaDescription !== (c.saved?.metaDescription ?? "") ||
      JSON.stringify(c.draft.blocks) !== JSON.stringify(c.saved?.blocks ?? [])
    )
  }

  function localeWouldBeReplaced(locale: Locale): boolean {
    return (
      hasAnyTransferContentForTransfer(locale) ||
      localeDraftDiffersFromSaved(locale) ||
      (locale === currentLocale && hasUnsaved)
    )
  }

  const currentSummary = getRenderLocaleSummary(currentLocale)
  const currentHasContent = currentSummary.hasAny
  const canCopyContent =
    otherLocales.some((loc) => getRenderLocaleSummary(loc).hasAny) ||
    (currentHasContent && otherLocales.length > 0)

  // Copy another locale's content into the editor for the active locale, so an
  // empty locale can be seeded for translation. Client-only: the user reviews
  // and Saves to persist (no clobber until then). Each locale owns independent
  // instances, and their ids still say which block of the source they are.
  function handleCopyFrom(source: Locale, token: TransferToken) {
    const draft = drafts.current[source]
    const saved = asBlockBodyLocaleBag(page.content?.[source])
    const srcTitle = draft?.title ?? saved?.title ?? ""
    const srcBlocks = draft?.blocks ?? saved?.blocks ?? []
    const ids = blockIdsIn(srcBlocks, currentLocale)
    const cloned = withOwnConsents(srcBlocks, blocksRef.current).map((s, at) =>
      Object.assign(
        {},
        structuredClone(s),
        writeBlockFields(s, source, { duplicate: true, identitiesOnly: true })
          .value,
        { id: ids[at] }
      )
    )
    const sourceReports = mergeTitleReports(
      titleReports.current,
      draft?.removedTitleLinks ?? []
    )
    const removedTitleLinks = sourceReports.flatMap((report) => {
      const index = srcBlocks.findIndex(
        (block) => readBlock(block).id === report.blockId
      )
      return report.locale === source && index >= 0
        ? [
            {
              ...report,
              locale: currentLocale,
              blockId: readBlock(cloned[index]).id,
            },
          ]
        : []
    })
    const attempted = attempt(() =>
      prepareIncomingDraft({
        refusalBase:
          draft?.refusalBase ?? activeLocaleBufferRef.current.refusalBase,
        title: srcTitle,
        // Q4: a source language with an empty Heading leaves this language's
        // address as it is; it follows the Heading once one is typed.
        slug: localeWasPublished ? slug : slugify(srcTitle) || slug,
        slugLinked: !localeWasPublished,
        addressWasTyped: localeWasPublished ? addressWasTyped : false,
        metaTitle: draft?.metaTitle ?? saved?.metaTitle ?? "",
        metaDescription: draft?.metaDescription ?? saved?.metaDescription ?? "",
        blocks: cloned,
        removedTitleLinks,
        localizedFieldValues: structuredClone(
          draft?.localizedFieldValues ??
            extractLocalizedFieldValues(
              page,
              adminContentTypeLocalizedFields(page.pageType),
              source
            )
        ),
        // The source language's search, social and card values come too: the
        // owner chose to copy that language.
        ...languageSeoFor(source, draft),
        copiedLanguageValues: structuredClone(
          draft?.copiedLanguageValues ??
            storedCopiedLanguageValues(
              page.content?.[source] as Record<string, unknown> | undefined
            )
        ),
      })
    )
    if (!attempted) return
    const prepared = attempted.value
    commitPreparedLocale(prepared)
    finishPendingTransfer(token)
    toast.success(t("copiedContent", { locale: source.toUpperCase() }))
  }

  async function confirmPrePublishReadiness(): Promise<boolean> {
    if (targetDraftLocale) return false
    const isCurrent = captureEditorScope()
    const ready = await confirmCurrentPrePublishReadiness({
      convex,
      pageId: page._id,
      locale: currentLocale,
      languageWarning: sourcePublicationWarning(
        sourcePublicationNotice,
        tLanguageChange
      ),
      confirm,
      acknowledgedWarningKey: acknowledgedPrePublishWarnings,
      acknowledgeWarnings: setAcknowledgedPrePublishWarnings,
      itemMessage: readinessCopy.itemMessage,
      copy: readinessCopy.copy,
    })
    if (!ready || !isCurrent()) return false
    return tryOrElse(async () => {
      const preview = await convex.query(api.cms.publication.previewPublishedDescendantMoves, {
        pageId: page._id, locale: currentLocale,
      })
      if (!isCurrent()) return false
      if (preview.total === 0) return true
      const description = [
        tMove("moveIntro"),
        ...preview.pages.slice(0, 10).map((entry) => entry.title),
        ...(preview.total > 10 ? [tMove("moveMore", { count: preview.total - 10 })] : []),
      ].join("\n")
      const accepted = await confirm({ title: t("publish"), description, confirmText: t("publish") })
      return accepted && isCurrent()
    }, (error) => {
      if (isCurrent()) toast.error(displayError(error, tPageSave("publishFailed")))
      return false
    })
  }

  // ADR-0041 §9 — Discard confirmation. Owner rule (plain language):
  // the copy must reflect the ACTUAL outcome.
  //
  // After Deploy 2 PR B item 3, new drafts + duplicates seed staging on
  // top of an empty `pages.content`. Discarding a never-published draft
  // therefore drops the ONLY copy of its content — the confirmation
  // says so plainly. A published page still has its last-published
  // snapshot on `pages.content`, so its discard just reverts.
  async function confirmDiscard(
    kind: "published" | "never-published"
  ): Promise<boolean> {
    if (kind === "never-published") {
      return confirm({
        title: t("discard.neverPublishedTitle"),
        description: t("discard.neverPublishedDescription"),
        confirmText: t("discard.deleteDraft"),
        cancelText: t("discard.keepEditing"),
      })
    }
    return confirm({
      title: t("discard.title"),
      description: t("discard.description"),
      confirmText: t("discard.action"),
      cancelText: t("discard.keepEditing"),
    })
  }

  async function handleDeleteRetainedTargetDraft() {
    if (!retainedTargetRemedy) return
    const isCurrent = captureEditorScope()
    const locale = getLocaleDisplayName(retainedTargetRemedy.locale)
    const ok = await confirm({
      title: t("retainedTargetRemedy.confirmTitle", { locale }),
      description: t("retainedTargetRemedy.confirmDescription", { locale }),
      confirmText: t("retainedTargetRemedy.action", { locale }),
      cancelText: t("retainedTargetRemedy.keep"),
      destructive: true,
    })
    if (!ok || !isCurrent()) return
    setDeletingRetainedTargetDraft(true)
    await runRetainedTargetDraftDeletion({
      deleteDraft: () => deleteRetainedTargetDraft(retainedTargetRemedy),
      onDeleted: () => {
        // The draft is gone on the server, so a cached buffer and its base are
        // both obsolete. The returned generation is not stored beneath content
        // that was not reloaded; the next load of this language adopts from a
        // payload.
        const deletedLocale = retainedTargetRemedy.locale
        delete drafts.current[deletedLocale]
        if (publicationRef.current)
          dropLocaleBase(publicationRef.current, deletedLocale)
        setLocaleOutcomes((previous) => {
          const rest = { ...previous }
          delete rest[deletedLocale]
          return rest
        })
        setOwnPublications((previous) => {
          const rest = { ...previous }
          delete rest[deletedLocale]
          return rest
        })
      },
      isCurrent,
      setDeleting: setDeletingRetainedTargetDraft,
      deletedMessage: t("retainedTargetRemedy.deleted", { locale }),
      failedMessage: t("retainedTargetRemedy.failed"),
    })
  }

  async function applyRecoveryDraft(draft: PageEditorRecoveryDraft) {
    if (isSaveOrPublishPending()) return
    if (
      !enabledLocales.includes(draft.locale) ||
      !isCurrentSourceRecovery(draft, page.pageType, currentLocale)
    ) {
      toast.error(t("recovery.incompatible"))
      return
    }
    let recovered
    try {
      recovered = prepareIncomingDraft(draft, draft.locale)
    } catch {
      // Leave the explicit recovery choice and original buffer available.
      // No parent state changes or writes occur until adoption succeeds.
      return
    }
    let refusalBase = activeLocaleBufferRef.current.refusalBase
    const held = publicationRef.current
    if (
      held &&
      !isRecoveryBaseCurrent(draft.base, recoveryBaseForLocale(draft.locale))
    )
      refusalBase =
        heldRecoveryBase(
          adoptRecoveryBase(held, draft.locale, parseRecoveryBase(draft.base)),
          draft.locale
        ) ?? undefined
    activeLocaleBufferRef.current = {
      title: draft.title,
      slug: draft.slug,
      slugLinked: draft.slugLinked ?? false,
      addressWasTyped: draft.addressWasTyped ?? false,
      metaTitle: draft.metaTitle,
      metaDescription: draft.metaDescription,
      blocks: recovered.blocks,
      removedTitleLinks: recovered.removedTitleLinks,
      localizedFieldValues: draft.localizedFieldValues ?? {},
      refusalBase,
    }
    sharedBufferRef.current = {
      ...sharedDraftValues(draft),
      refusalBase:
        refusalBase && hasUnsavedSharedDraft(draft)
          ? refusalBase
          : sharedBufferRef.current.refusalBase,
    }
    activeLocaleRef.current = draft.locale
    setCurrentLocale(draft.locale)
    setTitle(draft.title)
    setSlug(draft.slug)
    setSlugLinked(!localeWasEverPublished(draft.locale) && (draft.slugLinked ?? false))
    setAddressWasTyped(draft.addressWasTyped ?? false)
    setPageType(draft.pageType)
    setParentId(draft.parentId)
    setMetaTitle(draft.metaTitle)
    setMetaDescription(draft.metaDescription)
    commitPreparedBlocks(recovered)
    setSeoNoIndex(draft.seoNoIndex)
    setSeoNoFollow(draft.seoNoFollow)
    setSeoOgTitle(draft.seoOgTitle)
    setSeoOgDescription(draft.seoOgDescription)
    setCopiedLanguageValues(draft.copiedLanguageValues)
    setSeoOgImage(draft.seoOgImage)
    // Descriptor-generic bags participate in recovery.
    // v1 payloads are refused by `readRecoveryDraft` so if we're here,
    // the bags are guaranteed present.
    setSharedFieldValues(draft.sharedFieldValues ?? {})
    setLocalizedFieldValues(draft.localizedFieldValues ?? {})
    handlePreviewActiveEditChange(null)
    resolveRecoveryDraft(true)
    toast.success(t("recovery.restored"))
  }

  async function saveConflictDraftCopy(isCurrent: () => boolean) {
    // Pure-form arms (`blockBody: false`) aren't editable in this canvas.
    // Save-conflict recovery from THIS editor is only
    // meaningful for block-body arms, and the mutation's draft-input
    // union has no `blocks` field on the pure-form arm anyway. Bail with
    // a toast so the recovery flow surfaces the state to the editor.
    if (!hasBlockBody(page)) {
      toast.error(t("recovery.copyUnavailable"))
      return
    }
    const recoveredSlug = `${slug || slugify(title) || "page"}-recovered-${currentTimestamp()}`
    const seo: Record<string, unknown> = { ...(page.seo ?? {}) }
    const setOrDel = (k: string, v: unknown) => {
      if (v) seo[k] = v
      else delete seo[k]
    }
    setOrDel("noIndex", seoNoIndex)
    setOrDel("noFollow", seoNoFollow)
    setOrDel("ogTitle", seoOgTitle.trim())
    setOrDel("ogDescription", seoOgDescription.trim())
    setOrDel("ogImage", seoOgImage.trim())
    const newId = await createPage({
      ...(presentationCatalog
        ? { expectedPresentationCatalogRevision: presentationCatalog.revision }
        : {}),
      slug: recoveredSlug,
      pageType,
      status: "draft",
      title: title || getContentDefault(currentLocale, "recoveredDraft"),
      content: {
        [currentLocale]: {
          title: title || getContentDefault(currentLocale, "recoveredDraft"),
          metaTitle: metaTitle || undefined,
          metaDescription: metaDescription || undefined,
          blocks,
        },
      },
      seo,
    })
    // ADR-0041 §Migration step 2 — createPage's
    // `localizedContentInput` only accepts the system-owned title/meta/
    // blocks bag today. Follow the create with a single
    // draft write so the recovered copy carries descriptor-generic
    // localized fields (author roleTitle/bio) and non-owned shared
    // descriptor values (author name/socials, post category) into the
    // fresh page's draft. Resolve the copy's authority and tokens rather
    // than using the editor's page-scoped writer. Best-effort: failures
    // don't invalidate the created copy.
    await carryOverRecoveredCopyFields({
      convex,
      newId,
      // `pageType` state was seeded from `page.pageType`; we've already
      // guarded on `hasBlockBody(page)` above, so re-narrowing the state
      // reflection here is safe and drops the pure-form arms from the union
      // so the `contentDraftInputValidator` arm resolves.
      blockBodyPageType: pageType as BlockBodyDoc["pageType"],
      currentLocale,
      title,
      metaTitle,
      metaDescription,
      blocks,
      sharedFieldValues,
      localizedFieldValues,
      presentationCatalog,
      saveEditorSnapshotDraft,
    })
    if (!isCurrent()) return
    clearRecoveryDraftState()
    toast.success(t("recovery.savedAsNewPage"))
    router.push(`/admin/pages/${newId}`)
  }

  async function handleSaveConflict() {
    const isCurrent = captureEditorScope()
    const saveCopy = await confirm({
      title: t("conflict.title"),
      description: t("conflict.description"),
      confirmText: t("conflict.saveAsNew"),
      cancelText: t("cancel"),
    })
    if (saveCopy && isCurrent()) {
      await saveConflictDraftCopy(isCurrent)
    }
  }

  function handleRevisionRestored(
    updatedAt: number,
    removedTitleLinks: TitleWriteReport[] = []
  ) {
    titleReports.current = mergeTitleReports(
      titleReports.current,
      removedTitleLinks
    )
    rememberUpdatedAt(updatedAt)
    clearRecoveryDraftState()
    router.refresh()
  }

  // Called by the History panel at click time, before its confirmation, so a
  // restore is checked against what this tab loaded and saved, not against a
  // refreshed prop that carries another tab's write.
  function readSnapshotRestore() {
    const base = publicationRef.current
    return base ? restoreExpectations(base, currentLocale) : undefined
  }

  function captureRestoreReconciliation() {
    // Module-level clock: eslint's react-hooks/purity rejects a direct
    // `Date.now` here; it runs only from the History panel's click handler.
    const restoreStartedAt = currentTimestamp()
    const submittedLocale = currentLocale
    const isCurrent = captureEditorScope()
    return (result: HistoryRestoreResult) => {
      if (isCurrent() || !isEditorPageMounted()) return
      const locale = result.locale ?? submittedLocale
      onHistoryRestored({
        pageId: page._id,
        locale,
        ...("draftGeneration" in result
          ? {
              draftGeneration: result.draftGeneration,
              sharedDraftGeneration: result.sharedDraftGeneration,
            }
          : { updatedAt: result.updatedAt }),
        removedTitleLinks: result.removedTitleLinks,
        restoreStartedAt,
        saveBase: captureSaveBase(locale),
      })
      router.refresh()
    }
  }

  useEffect(() => {
    if (!pendingHistoryRestore) return
    // Refresh can finish after more typing or another locale switch. Capture
    // here, immediately before the keyed remount, rather than at mutation end.
    const retained = { ...drafts.current }
    retained[currentLocale] = {
      ...activeLocaleBufferRef.current,
      title,
      slug,
      slugLinked,
      addressWasTyped,
      metaTitle,
      metaDescription,
      blocks: blocksRef.current,
      removedTitleLinks: titleReports.current,
      localizedFieldValues,
      seoNoIndex,
      seoNoFollow,
      seoOgTitle,
      seoOgDescription,
      copiedLanguageValues,
    }
    const locale = pendingHistoryRestore.locale
    const keepSubmittedDraft = Boolean(
      pendingHistoryRestore.saveBase &&
      (locale === currentLocale
        ? hasUnsaved
        : retained[locale] && hasUnsavedLocaleDraft(locale, retained[locale]))
    )
    if (!keepSubmittedDraft) {
      delete retained[locale]
      if (pendingHistoryRestore.restoreStartedAt !== undefined) {
        const recovery = readRecoveryDraft(page._id, locale)
        if (
          !recovery ||
          recovery.savedAt <= pendingHistoryRestore.restoreStartedAt
        )
          clearRecoveryDraft(page._id, locale)
      }
    }
    const shared = captureSharedDraft(
      pendingHistoryRestore.sharedSaveBase ??
        pendingHistoryRestore.saveBase ??
        captureSaveBase(currentLocale)
    )
    const editorLocale =
      pendingHistoryRestore.requestedEditorLocale ?? currentLocale
    if (editorLocale !== currentLocale) {
      const url = new URL(window.location.href)
      url.searchParams.set("locale", editorLocale)
      window.history.replaceState(null, "", url)
    }
    onHistoryRestored({
      ...pendingHistoryRestore,
      retainedSharedDraft: shared || undefined,
      editorLocale,
      retainedDrafts: retained,
      // Every retained language keeps the base it was loaded from. The refresh
      // that ends the restore carries newer generations that no retained buffer
      // has loaded.
      retainedPublicationBase: cloneBase(publicationRef.current),
      retainedHistoryBase: keepSubmittedDraft
        ? { save: pendingHistoryRestore.saveBase! }
        : undefined,
      removedTitleLinks:
        keepSubmittedDraft && locale === currentLocale
          ? retained[locale].removedTitleLinks
          : pendingHistoryRestore.removedTitleLinks,
    })
  }, [
    pendingHistoryRestore,
    onHistoryRestored,
    currentLocale,
    title,
    slug,
    slugLinked,
    addressWasTyped,
    metaTitle,
    metaDescription,
    localizedFieldValues,
    seoNoIndex,
    seoNoFollow,
    seoOgTitle,
    seoOgDescription,
    copiedLanguageValues,
    hasUnsaved,
    hasUnsavedLocaleDraft,
    captureSharedDraft,
    captureSaveBase,
    page._id,
  ])

  async function handleAcquireEditorLock(force = false) {
    const isCurrent = captureEditorScope()
    if (
      force &&
      !(await confirm({
        title: t("focus.takeOverTitle"),
        description: t("focus.takeOverDescription"),
        confirmText: t("focus.takeOver"),
        cancelText: t("cancel"),
      }))
    ) {
      return
    }

    if (!isCurrent()) return
    await tryAsync(
      async () => {
        const result = await acquirePageEditorLock({ pageId: page._id, force })
        if (!isCurrent()) return
        if (result.status === "blocked") {
          const label =
            result.lock.name ?? result.lock.email ?? t("focus.anotherEditor")
          toast.message(t("focus.hasFocus", { label }))
        } else if (force) {
          toast.success(t("focus.takenOver"))
        } else {
          toast.success(t("focus.claimed"))
        }
      },
      (err) => {
        if (!isCurrent()) return
        toast.error(displayError(err, t("focus.updateFailed")))
      }
    )
  }

  async function handleReleaseEditorLock() {
    const isCurrent = captureEditorScope()
    try {
      await releasePageEditorLock({ pageId: page._id })
      if (!isCurrent()) return
      toast.success(t("focus.released"))
    } catch (err) {
      if (!isCurrent()) return
      toast.error(displayError(err, t("focus.releaseFailed")))
    }
  }

  async function confirmReplacementIfNeeded(source: Locale, target: Locale) {
    if (!localeWouldBeReplaced(target)) return true
    return confirm({
      title: t("transfer.replaceTitle", { locale: target.toUpperCase() }),
      description: t("transfer.replaceDescription", {
        target: target.toUpperCase(),
        source: source.toUpperCase(),
      }),
      confirmText: t("transfer.replaceAction"),
      cancelText: t("cancel"),
      destructive: true,
    })
  }

  async function prepareParticipantTransfer(
    source: Locale,
    target: Locale,
    retainPending = false,
    token = captureTransferToken()
  ) {
    if (transferPendingRef.current) return false
    const isCurrent = token.isCurrent
    if (!(await confirmReplacementIfNeeded(source, target)) || !isCurrent())
      return false
    if (transferPendingRef.current) return false
    // Flush text already entered before refusing any later inline commits.
    activePreviewEditRef.current?.flush?.()
    transferPendingRef.current = token
    setTransferPending(true)
    return settleTransfer(
      async () => {
        const saved = await ensureSaved()
        return isCurrent() && saved
      },
      (completed) => {
        // The participant's boolean API has no later completion callback.
        // Host Copy/Push keep the lock until their content actually lands.
        if (!completed || !retainPending) finishPendingTransfer(token)
      }
    )
  }

  // Opened from the More menu, the popover's own trigger is hidden: focus goes
  // back to More, unless the owner already moved it.
  function returnCopyFocus(event: Event) {
    if (!menuOpenedCopy) return
    event.preventDefault()
    if (document.activeElement === document.body) moreTriggerRef.current?.focus()
  }

  function reopenTransfer(
    mode: TranslateMode,
    translation: AdminAiTranslationHostResult | null
  ) {
    if (mode === "copy") setCopyOpen(true)
    else translation?.setTranslateOpen(true)
  }

  function closeTransfer(
    mode: TranslateMode,
    translation: AdminAiTranslationHostResult | null
  ) {
    if (mode === "copy") setCopyOpen(false)
    else translation?.setTranslateOpen(false)
  }

  async function prepareTransfer(
    source: Locale,
    target: Locale,
    mode: TranslateMode,
    translation: AdminAiTranslationHostResult | null,
    token: TransferToken
  ) {
    if (mode === "translate" && !translation) return false
    const isCurrent = captureEditorScope()
    if (!(await prepareParticipantTransfer(source, target, true, token))) {
      if (isCurrent()) reopenTransfer(mode, translation)
      return false
    }
    return isCurrent()
  }

  async function handlePullCopy(source: Locale) {
    if (transferPendingRef.current) return
    const token = captureTransferToken()
    const isCurrent = token.isCurrent
    await settleTransfer(
      async () => {
        if (
          !(await prepareTransfer(source, currentLocale, "copy", null, token)) ||
          !isCurrent()
        )
          return false
        handleCopyFrom(source, token)
        closeTransfer("copy", null)
        return true
      },
      () => finishPendingTransfer(token)
    )
  }

  // Push: send the *current* locale's content into `target`. Save first (this
  // persists the source we're about to transfer), switch the editor to `target`,
  // then the effect below runs the pull/copy from the stashed source once
  // `currentLocale` actually equals `target`.
  async function handlePush(
    target: Locale,
    mode: TranslateMode,
    translation: AdminAiTranslationHostResult | null
  ) {
    if (transferPendingRef.current) return
    const token = captureTransferToken()
    const isCurrent = token.isCurrent
    if (target === currentLocale) return
    if (mode === "translate" && !translation) return
    const sourceSummary = summarizeLocaleContent(
      {
        title,
        metaTitle,
        metaDescription,
        blocks,
        localizedFieldValues,
      },
      adminContentTypeLocalizedFields(page.pageType)
    )
    const sourceHasContent =
      mode === "copy" ? sourceSummary.hasAny : sourceSummary.hasTranslatable
    if (!sourceHasContent) {
      toast.error(
        mode === "copy"
          ? t("transfer.noContentToCopy", {
              locale: currentLocale.toUpperCase(),
            })
          : t("transfer.noContentToTranslate", {
              locale: currentLocale.toUpperCase(),
            })
      )
      return
    }
    await settleTransfer(
      async () => {
        if (
          !(await prepareTransfer(currentLocale, target, mode, translation, token)) ||
          !isCurrent()
        )
          return false
        if (!handleLocaleChange(target)) return false
        pendingTransfer.current = {
          source: currentLocale,
          mode,
          token,
          ...(translation
            ? { runPushedTranslate: translation.runPushedTranslate }
            : {}),
        }
        closeTransfer(mode, translation)
        return true
      },
      (completed) => {
        // A successful push hands cleanup to the target-locale effect.
        if (!completed) finishPendingTransfer(token)
      }
    )
  }

  const copyFromRef = useRef(handleCopyFrom)

  useEffect(() => {
    copyFromRef.current = handleCopyFrom
  })

  useEffect(() => {
    if (initialPageDraftHandoff) clearPageDraftHandoff(page._id)
  }, [initialPageDraftHandoff, page._id])

  useEffect(() => {
    const pending = pendingTransfer.current
    if (!pending) return
    pendingTransfer.current = null
    const isCurrent = captureEditorScope()
    queueMicrotask(() => {
      void settleTransfer(
        async () => {
          if (!isCurrent()) return false
          if (pending.mode === "copy")
            copyFromRef.current(pending.source, pending.token)
          else if (pending.runPushedTranslate)
            await pending.runPushedTranslate(pending.source, currentLocale)
          return true
        },
        () => finishPendingTransfer(pending.token)
      )
    })
    // Runs after `handleLocaleChange` commits the switch; `currentLocale` is now
    // the push target. The pending ref makes consumption one-shot.
  }, [captureEditorScope, currentLocale])

  // Every Heading writer (header, Settings, their AI results, the preview)
  // stores the one heading-root form the preview capture and Save validate.
  function handleHeadingChange(value: string) {
    // A pending Copy/Push transfer locks every Heading writer too.
    if (transferPendingRef.current) return
    const heading = toFieldShape(headingContract, value).value
    setLocalizedFieldValues({ ...localizedFieldValues, heading })
    updateHeadingText(readPageHeading({ heading }))
  }
  // A plain title writer: only types without a page Heading reach it.
  function handleTitleChange(val: string) {
    if (transferPendingRef.current) return
    updateHeadingText(val)
  }
  function updateHeadingText(val: string) {
    setTitle(val)
    if (!localeWasPublished && (slugLinked || allocatedLinked)) {
      setAddressWasTyped(false)
      setSlugLinked(true)
      // Q4: while the Heading is empty, a linked address keeps its last
      // value (Save still needs one); it follows again once a Heading is typed.
      const next = slugify(val)
      if (!next) return
      setSlug(next)
      setTypedSlug(next)
    }
  }

  function handleSlugChange(val: string) {
    setAddressWasTyped(val.trim() !== "")
    const normalized = val.toLowerCase().replace(/\s+/g, "-")
    setSlug(normalized)
    setTypedSlug(normalized)
    // Clearing the field re-links to the title (auto-generate resumes);
    // any other manual value diverges from it.
    setSlugLinked(!localeWasPublished && (normalized === "" || slugify(title) === normalized))
  }

  // Presence + lock heartbeat.
  //
  // Cost note: every beat reads the whole page document server-side to
  // permission-check, and a page carries all block bodies for all locales.
  // Convex bills database I/O, which is the tightest free-plan limit — so this
  // beats half as often as it used to, does it in ONE mutation instead of two,
  // and stops entirely while the tab is hidden. A backgrounded editor left open
  // overnight now costs nothing.
  //
  // 30s is safe against the server TTLs: presence expires at 45s
  // (PAGE_PRESENCE_ACTIVE_MS) and the lock at 90s (PAGE_LOCK_ACTIVE_MS), so a
  // visible tab always refreshes with slack. A hidden tab may lapse — that is
  // the intent: an unattended tab should not hold the lock — and the
  // visibilitychange listener beats immediately on return, so coming back to
  // the tab re-establishes presence without waiting for the next interval.
  useEffect(() => {
    let active = true
    const beat = () => {
      if (!active) return
      if (document.visibilityState !== "visible") return
      void heartbeatPageEditor({ pageId: page._id }).catch(() => {
        // Presence/lock should never interrupt editing; permission and auth
        // errors surface through the real save/publish actions.
      })
    }

    beat()
    const interval = window.setInterval(beat, 30_000)
    document.addEventListener("visibilitychange", beat)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", beat)
      void leavePagePresence({ pageId: page._id }).catch(() => {})
      void releasePageEditorLock({ pageId: page._id }).catch(() => {})
    }
  }, [heartbeatPageEditor, leavePagePresence, page._id, releasePageEditorLock])

  function openPreview() {
    // The saved preview refuses a language that is not switched on yet.
    if (targetDraftLocale) {
      toast.message(
        t("previewAfterLanguageSwitch", {
          locale: getLocaleDisplayName(targetDraftLocale),
        })
      )
      return
    }
    const canonical = canonicalPathForPage(
      page,
      siteConfig?.homePageId ?? null,
      currentLocale,
      defaultLocale
    )
    const target = toPublicPath(canonical, currentLocale, defaultLocale)
    const query = new URLSearchParams({
      path: target,
      pageId: page._id,
      locale: currentLocale,
    })
    // noopener makes a named target behave as _blank (MDN). Reuse the
    // preview window, then detach it from this same-origin editor.
    const preview = window.open(
      `/api/preview?${query.toString()}`,
      "formulacms-page-preview"
    )
    if (preview) preview.opener = null
  }

  async function handlePageReadinessAction(
    suggestion: PageReadinessSuggestion,
    generateMeta: (() => Promise<void>) | undefined
  ) {
    const switchToSuggestionLocale = (fallback?: Locale) => {
      const locale = (suggestion.locale as Locale | undefined) ?? fallback
      if (
        locale &&
        locale !== currentLocale &&
        enabledLocales.includes(locale)
      ) {
        handleLocaleChange(locale)
      }
    }

    switch (suggestion.id) {
      case "focus-field":
      case "focus-title":
      case "focus-address":
        return goToChecklistItem(suggestion.item)
      case "add-content":
        switchToSuggestionLocale(defaultLocale)
        setActivePanel("blocks")
        setBlockPickerOpen(true)
        break
      case "open-content":
        switchToSuggestionLocale()
        setActivePanel("blocks")
        break
      case "open-seo":
        switchToSuggestionLocale(defaultLocale)
        setActivePanel("seo")
        setSeoFocusRequest((request) => request + 1)
        break
      case "generate-meta":
        if (!generateMeta) break
        switchToSuggestionLocale(defaultLocale)
        setActivePanel("seo")
        await generateMeta()
        break
      case "review-locale":
        if (enabledLocales.includes(suggestion.locale as Locale)) {
          handleLocaleChange(suggestion.locale as Locale)
        }
        setActivePanel("blocks")
        break
      case "open-locale":
        if (enabledLocales.includes(suggestion.locale as Locale)) {
          handleLocaleChange(suggestion.locale as Locale)
        }
        break
    }
  }

  async function requestArchive() {
    if (isHome) return
    const isCurrent = captureEditorScope()
    const pageTitle = title.trim() || tList("untitled")
    let question: LifecycleConfirm
    try {
      question = await lifecycleDialogs.archive(page._id, pageTitle)
    } catch (error) {
      if (isCurrent())
        toast.error(displayError(error, tList("toast.archiveFailed")))
      return
    }
    if (!isCurrent()) return
    const ok = await confirm(question)
    if (!ok || !isCurrent()) return
    await handleArchive()
  }

  async function handleDelete() {
    if (isHome) return
    const isCurrent = captureEditorScope()
    const pageTitle = title.trim() || tList("untitled")
    let question: LifecycleConfirm
    try {
      question = await lifecycleDialogs.trash(page._id, pageTitle)
    } catch (error) {
      if (isCurrent()) toast.error(displayError(error, t("trash.failed")))
      return
    }
    if (!isCurrent()) return
    const ok = await confirm(question)
    if (!ok || !isCurrent()) return
    try {
      const publicationState = snapshotBase()
      const result = await softDeleteSnapshotPage({
        pageId: page._id,
        expectedLifecycleGeneration: publicationState.lifecycleGeneration,
      })
      publicationState.lifecycleGeneration = result.lifecycleGeneration
      if (!isCurrent()) return
      toast.success(t("trash.moved"))
      router.push("/admin/pages")
    } catch (err) {
      if (!isCurrent()) return
      toast.error(
        destructiveRefusalMessage(err, t("trash.failed"), {
          PAGE_HOME_LIFECYCLE_REFUSED: t("trash.homeRefused"),
          PAGE_SOFT_DELETE_MENU_REFERENCE: t("trash.menuReference"),
          PAGE_SOFT_DELETE_PUBLISHED_POST_REFERENCE: t(
            "trash.publishedPostReference"
          ),
        })
      )
    }
  }

  const commandActionsRef = useRef({
    save: handleSave,
    publish: handlePublish,
    unpublish: requestUnpublish,
    preview: openPreview,
  })
  useEffect(() => {
    commandActionsRef.current = {
      save: handleSave,
      publish: handlePublish,
      unpublish: requestUnpublish,
      preview: openPreview,
    }
  })

  const commandShortcut =
    typeof navigator !== "undefined" && /Mac/.test(navigator.platform)
      ? "⌘S"
      : "Ctrl+S"
  // The language's server state, as the Pages list reads it: "draft" means a
  // working draft or a verified base, so an unpublished page stays
  // publishable without a draft row (for example right after Unpublish).
  const localeHasDraft =
    publication.locales.find((entry) => entry.locale === currentLocale)
      ?.state === "draft"
  // A Save that is off because nothing changed needs no reason (owner, 2026-11-25).
  const saveDisabledReason = workflow.editingLocked
    ? t("commands.reviewActive")
    : null
  const publishDisabled =
    hiddenByTranslationSwitch ||
    displayedStatus === "archived" ||
    workflow.editingLocked ||
    (displayedStatus !== "published" &&
      (publishReadinessUnavailable ||
        hasPublishBlockers ||
        (workflow.requiresApproval && !workflow.canPublish)))
  const publishDisabledReason = hiddenByTranslationSwitch
    ? translationOffText
    : displayedStatus === "archived"
      ? t("commands.unarchiveFirst")
      : workflow.editingLocked
        ? t("commands.reviewActive")
        : publishReadinessUnavailable
          ? publishReadinessDisabledReason
          : workflow.requiresApproval && !workflow.canPublish
            ? t("commands.approvalRequired")
            : t("commands.resolveBlockers")
  const publishHeaderFallback = hiddenByTranslationSwitch
    ? translationOffText
    : workflow.editingLocked
      ? t("commands.reviewActive")
      : publishReadinessUnavailable
        ? publishReadinessDisabledReason
        : workflow.requiresApproval && !workflow.canPublish
          ? t("commands.approvalRequired")
          : null
  const firstBlocker = visiblePrePublishChecklist?.blockers[0]
  const headerBlocker = !publishHeaderFallback ? firstBlocker : undefined
  const firstBlockerTarget = headerBlocker
    ? resolveChecklistTarget(headerBlocker, currentLocale, readinessCopy.itemMessage(headerBlocker))
    : undefined
  const publishHeaderReason = targetDraftLocale || displayedStatus === "archived"
    ? null
    : publishHeaderFallback ?? (firstBlockerTarget
      ? tPrePublish("blockedReason", {
          reason: firstBlockerTarget.reason.replace(/\.$/u, ""),
          count: (visiblePrePublishChecklist?.blockers.length ?? 1) - 1,
        })
      : null)
  const currentPageCommands: AdminCommand[] = useMemo(
    () => [
      {
        id: "page-editor:save",
        label: t("commands.savePage"),
        section: t("commands.section"),
        description: hasUnsaved
          ? t("commands.persistLocale")
          : t("commands.noUnsaved"),
        icon: Save,
        shortcut: commandShortcut,
        disabled: workflow.editingLocked || !hasUnsaved || isSaving,
        disabledReason: workflow.editingLocked
          ? t("commands.reviewActive")
          : isSaving
            ? t("commands.saveRunning")
            : t("commands.noUnsaved"),
        run: async () => {
          await commandActionsRef.current.save()
        },
      },
      {
        id: "page-editor:insert-block",
        label: t("commands.insertBlock"),
        section: t("commands.section"),
        description: t("commands.insertBlockDescription"),
        icon: PlusCircle,
        keywords: ["add section", "content block"],
        run: () => {
          setActivePanel("blocks")
          setBlockPickerOpen(true)
        },
      },
      ...(historyInstalled
        ? [
            {
              id: "page-editor:history",
              label: t("commands.history"),
              section: t("commands.section"),
              description: t("commands.historyDescription"),
              icon: History,
              keywords: ["revisions", "rollback", "restore"],
              run: () => {
                setActivePanel("history")
              },
            },
          ]
        : []),
      // A new-language version cannot be published or previewed
      // before the site switches language.
      ...(targetDraftLocale
        ? []
        : [
            {
              id: "page-editor:publish",
              label:
                displayedStatus === "published"
                  ? t("commands.unpublishPage")
                  : t("commands.publishPage"),
              section: t("commands.section"),
              description:
                displayedStatus === "published"
                  ? t("commands.unpublishDescription")
                  : t("commands.publishDescription"),
              icon: displayedStatus === "published" ? Archive : ArrowRight,
              disabled: publishDisabled,
              disabledReason: publishDisabledReason,
              run: () =>
                displayedStatus === "published"
                  ? commandActionsRef.current.unpublish()
                  : commandActionsRef.current.publish(),
            },
            {
              id: "page-editor:preview",
              label: t("commands.previewPage"),
              section: t("commands.section"),
              description: t("commands.previewDescription"),
              icon: ExternalLink,
              run: () => commandActionsRef.current.preview(),
            },
          ]),
    ],
    [
      historyInstalled,
      hasUnsaved,
      isSaving,
      commandShortcut,
      displayedStatus,
      publishDisabled,
      publishDisabledReason,
      workflow.editingLocked,
      setActivePanel,
      setBlockPickerOpen,
      targetDraftLocale,
      t,
    ]
  )
  useRegisterAdminCommands(currentPageCommands)

  function saveFromShortcut() {
    if (hasUnsaved && !isSaving && !workflow.editingLocked) void handleSave()
  }
  const saveFromKey = useEffectEvent(() => saveFromShortcut())

  // Cmd/Ctrl+S save shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault()
        if (!e.repeat) saveFromKey()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const effectiveSelectedBlockId =
    selectedBlockId &&
    blocks.some((block) => readBlock(block).id === selectedBlockId)
      ? selectedBlockId
      : null
  const effectiveFocusedFieldTarget =
    focusedFieldTarget &&
    (focusedFieldTarget.checklistEpoch === undefined ||
      focusedFieldTarget.checklistEpoch === blocksEpoch) &&
    blocks.some((block) => readBlock(block).id === focusedFieldTarget.blockId)
      ? focusedFieldTarget
      : null
  const effectiveFocusedFirstControlTarget =
    focusedFirstControlTarget &&
    blocks.some(
      (block) => readBlock(block).id === focusedFirstControlTarget.blockId
    )
      ? focusedFirstControlTarget
      : null
  const activeEditorCount = activeEditors?.length ?? 0
  const activeEditorLabel =
    activeEditorCount === 0
      ? t("activeEditors.none")
      : t("activeEditors.count", { count: activeEditorCount })
  const editorLockLabel =
    !pageEditorLock || pageEditorLock.status === "available"
      ? t("focus.open")
      : pageEditorLock.isMine
        ? t("focus.yours")
        : t("focus.owner", {
            label:
              pageEditorLock.lock.name ??
              pageEditorLock.lock.email ??
              t("focus.editor"),
          })
  const recoverySummary = recoveryDraft
    ? [
        recoveryDraft.locale !== currentLocale
          ? t("recovery.locale", { locale: recoveryDraft.locale.toUpperCase() })
          : null,
        recoveryDraft.title !== title
          ? t(nameKind === "name" ? "recovery.nameDiffers" : "recovery.titleDiffers")
          : null,
        recoveryDraft.blocks.length !== blocks.length
          ? t("recovery.blockCount", {
              count: recoveryDraft.blocks.length,
            })
          : null,
      ].filter(Boolean)
    : []

  function focusPreviewField(
    target: PreviewFieldSelection & { atOnce?: boolean },
    result?: PreviewInlineActivationResult,
    checklistEpoch?: number,
  ) {
    pendingChecklistFocus.current?.()
    if (isPageHeadingTarget(target)) {
      // A click in the preview edits the heading there (owner, 11-21); the
      // form field is focused only when in-place editing could not start.
      if (result?.status !== "activated") focusPageHeading(target)
      setFocusedFieldTarget(null)
      return
    }
    setActivePanel("blocks")
    setSelectedBlockId(target.blockId)
    setPreviewClickSelection((current) => ({
      blockId: target.blockId,
      nonce: (current?.nonce ?? 0) + 1,
    }))
    settlePreviewInlineRefusal(
      result?.status === "refused" ? result.reason : null
    )
    // A newer preview action replaces any pending form focus, so a slow
    // editor load cannot pull focus away from what the user chose since.
    if (result?.status === "activated") {
      setFocusedFieldTarget(null)
      return
    }
    const checklistGuard = checklistEpoch === undefined ? {} : {
      checklistEpoch,
      isStillCurrent: () => blocksEpochRef.current === checklistEpoch,
    }
    setFocusedFieldTarget((current) => ({
      ...target,
      nonce: (current?.nonce ?? 0) + 1,
      ...checklistGuard,
    }))
  }

  function switchToChecklistLocale(locale: string) {
    return locale === activeLocaleRef.current ||
      (enabledLocales.includes(locale as Locale) && handleLocaleChange(locale as Locale) === true)
  }

  function canUseSavedChecklistItem(
    locale: string,
    savedBlocks: Block[],
    item: PrePublishChecklistItem
  ) {
    const accepted = acceptedChecklistSaves.current.get(locale)
    if (!accepted) return true
    // A link warning's "Edit text" focuses like a blocker's Go to field.
    const candidates = isLinkWarning(item)
      ? accepted.checklist?.warnings
      : accepted.checklist?.blockers
    if (
      !candidates ||
      accepted.structureVersion !== (checklistStructureVersions.current.get(locale) ?? 0) ||
      publication.locales.find((entry) => entry.locale === locale)?.draftGeneration !== accepted.generation ||
      checklistBlocksKey(savedBlocks) !== accepted.blocksKey ||
      !candidates.some((candidate) => checklistItemKey(candidate) === checklistItemKey(item))
    ) return false

    invalidatedChecklistLocales.current.delete(locale)
    return true
  }

  function goToChecklistItem(item: PrePublishChecklistItem) {
    pendingChecklistFocus.current?.()
    goToFieldRing.current?.()
    goToFieldRing.current = null
    if (isChecklistHeading(item)) {
      // The existing readiness title action selects the language and focuses Heading.
      if (!switchToChecklistLocale(item.locales?.[0] ?? defaultLocale)) return openReadinessReport()
      goToFieldRing.current = ringNextFocusedTarget((element) => element.closest("#page-title") !== null)
      queueMicrotask(() => document.getElementById("page-title")?.focus())
      return true
    }
    if (item.code === "missing_address") {
      // Settings › URL identifier of the language the item names.
      if (!switchToChecklistLocale(item.locales?.[0] ?? currentLocale)) return openReadinessReport()
      setActivePanel("settings")
      goToFieldRing.current = ringNextFocusedTarget((element) => element.id === "page-slug")
      setAddressFocusRequest((request) => request + 1)
      return true
    }
    const target = resolveChecklistTarget(item, currentLocale)
    const fieldPath = target.fieldPath
    if (isEntryFieldItem(item) && fieldPath) {
      if (!switchToChecklistLocale(target.locale)) return openReadinessReport()
      setActivePanel("blocks")
      goToFieldRing.current = ringNextFocusedTarget((element) =>
        element.closest<HTMLElement>("[data-block-field-path]")?.dataset.blockFieldPath === fieldPath)
      pendingChecklistFocus.current = focusEntryField(fieldPath)
      return true
    }
    if (!hasChecklistBlockField(item)) return openReadinessReport()
    if (!target.blockId || !target.fieldPath) return openReadinessReport()
    // An empty field of the blocks on the screen has its address there. Only an
    // item that the saved page alone knows is compared with the saved page.
    const onScreen = blockGapPath(item, blocksRef.current, activeLocaleRef.current)
    const field = { blockId: target.blockId, fieldPath: onScreen ?? target.fieldPath }
    let repeated = onScreen !== undefined && /\.\d+(\.|$)/.test(field.fieldPath)
    if (onScreen === undefined) {
      const saved = asBlockBodyLocaleBag(page.content?.[target.locale])?.blocks ?? []
      const binding = captureSavedChecklistField(saved, field, item.params?.blockType)
      if (!binding ||
        (binding.repeated && !canUseSavedChecklistItem(target.locale, saved, item)) ||
        !switchToChecklistLocale(target.locale) ||
        !savedChecklistFieldMatches(
          binding,
          blocksRef.current,
          invalidatedChecklistLocales.current.has(target.locale),
        )) return openReadinessReport()
      repeated = Boolean(binding.repeated)
    }
    // The target wears the accent ring while it keeps focus (owner, 2026-11-29).
    goToFieldRing.current = ringNextFocusedTarget((element) =>
      element.closest<HTMLElement>("[data-block-field-path]")?.dataset.blockFieldPath === field.fieldPath)
    focusPreviewField(field, undefined, repeated ? blocksEpochRef.current : undefined)
    if (repeated) observePendingChecklistFocus()
    return true
  }

  useEffect(() => {
    const accepted = acceptedChecklistSaves.current.get(currentLocale)
    const saved = asBlockBodyLocaleBag(page.content?.[currentLocale])?.blocks
    if (!accepted?.checklist || !saved || !prePublishChecklistResult || prePublishChecklistResult instanceof Error ||
        publication.locales.find((entry) => entry.locale === currentLocale)?.draftGeneration !== accepted.generation ||
        checklistBlocksKey(saved) !== accepted.blocksKey ||
        focusableChecklistKey(prePublishChecklistResult) !== focusableChecklistKey(accepted.checklist)) return
    if ((checklistStructureVersions.current.get(currentLocale) ?? 0) === accepted.structureVersion)
      invalidatedChecklistLocales.current.delete(currentLocale)
    acceptedChecklistSaves.current.delete(currentLocale)
  }, [prePublishChecklistResult, currentLocale, page.content, publication.locales, pairingRevision])

  const consumedBlockerFix = useRef(false)
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get("fix") !== "first-blocker") {
      consumedBlockerFix.current = false
      return
    }
    const item = prePublishChecklist?.blockers[0]
    if (consumedBlockerFix.current || !item) return
    const requestedLocale = url.searchParams.get("locale")
    if (requestedLocale && requestedLocale !== currentLocale) return
    consumedBlockerFix.current = true
    goToChecklistItem(item)
    queueMicrotask(() => {
      const next = new URL(window.location.href)
      if (next.pathname !== url.pathname || next.searchParams.get("fix") !== "first-blocker") return
      next.searchParams.delete("fix")
      router.replace(`${next.pathname}${next.search}${next.hash}`, { scroll: false })
    })
  })

  function focusPreviewBlockForm(blockId: string) {
    pendingChecklistFocus.current?.()
    setActivePanel("blocks")
    setSelectedBlockId(blockId)
    setPreviewClickSelection((current) => ({
      blockId,
      nonce: (current?.nonce ?? 0) + 1,
    }))
    settlePreviewInlineRefusal(null)
    setFocusedFieldTarget(null)
    setFocusedFirstControlTarget((current) => ({
      blockId,
      nonce: (current?.nonce ?? 0) + 1,
    }))
  }

  function handlePreviewInlineEdit(commit: PreviewInlineEditCommit) {
    if (transferPendingRef.current) return false
    if (recoveryDraft) {
      refuseForRecovery()
      return false
    }
    if (repeatedPreviewConflictRef.current) return false
    if (isPageHeadingTarget(commit)) {
      if (!ownsPageHeading || workflow.editingLocked) return false
      const next = applyPageHeadingCommit(
        headingRef.current,
        activeLocaleRef.current,
        commit,
        blocksEpochRef.current
      )
      if (next === null) return false
      handleHeadingChange(next)
      return true
    }
    const current = rebasePageField(
      blocksRef.current,
      activeLocaleRef.current,
      commit,
      blocksEpochRef.current,
      presentationCatalog?.revision ?? ""
    )
    const pendingReports: TitleWriteReport[] = []
    const next = applyPageField(
      blocksRef.current,
      activeLocaleRef.current,
      current,
      blocksEpochRef.current,
      presentationCatalog?.revision ?? "",
      (report) => {
        pendingReports.push(report)
      }
    )
    if (!next) return false
    // This is the same descriptor-shaped value path used by the sidebar.
    // Advance synchronously so Save never waits on a React render or frame capture.
    try {
      const prepared = prepareIncomingDraft({
        blocks: next,
        removedTitleLinks: pendingReports,
      })
      commitPreparedBlocks(prepared, false)
      scheduleSidebarPublicationIfFocused()
      return true
    } catch {
      return false
    }
  }

  function handlePreviewActiveEditHandleChange(
    handle: PreviewActiveEditHandle | null
  ) {
    activePreviewEditRef.current = handle
  }

  function handlePreviewActiveEditChange(
    commit: PreviewInlineEditCommit | null
  ) {
    previewEditBufferRef.current = commit
  }
  useLayoutEffect(() => {
    latestLocaleChange.current = handleLocaleChange
  })

  function handleDiscardRecoveryDraft() {
    if (isSaveOrPublishPending()) return
    // A browser-offer choice leaves current form input and inline work alone.
    // The same handler also serves the existing inline-conflict Discard.
    if (!recoveryDraft) {
      activePreviewEditRef.current?.discardActiveEdit?.()
      repeatedPreviewConflictRef.current = null
      setRepeatedPreviewConflict(null)
      handlePreviewActiveEditChange(null)
    }
    discardRecoveryDraft()
  }

  function handlePreviewActiveEditConflict(
    requested?: PreviewInlineEditCommit | null
  ) {
    // Same as a default parameter (undefined falls back to the buffer), but
    // read in the body: React Compiler rejects a ref read in a default.
    const pending =
      requested === undefined ? previewEditBufferRef.current : requested
    if (!pending) return
    // Only rejected data is retained here, in the parent. Never replace the
    // canonical field with an outdated value or reinterpret an old item index.
    const firstConflict = repeatedPreviewConflictRef.current === null
    repeatedPreviewConflictRef.current = pending
    setRepeatedPreviewConflict(pending)
    if (firstConflict) toast.error(t("blockChanged"))
  }

  function renderEditor(
    writing: AdminAiWritingPageEditorHostResult | null,
    translation: AdminAiTranslationHostResult | null
  ) {
    const fieldGenerate = writing?.fieldGenerate
    const fieldTranslate = translation?.fieldTranslate
    const metaGenerationAvailable = writing?.metaGenerationAvailable ?? false
    const isGeneratingMeta = writing?.isGeneratingMeta ?? false
    const translationBusy = translation?.busy ?? false
    const contributionCommands = [
      ...(writing?.commands ?? []),
      ...(translation?.command ? [translation.command] : []),
    ]
    // The open tab's own missing version, worded with the translate control's
    // readiness, in the report and the header line.
    const absentLanguage = untranslatedLocale
      ? absentLanguageNotice(translation?.translateReady === true)
      : undefined
    const isAbsentLanguageItem = (item: PrePublishChecklistItem | undefined) =>
      absentLanguage !== undefined &&
      item?.code === "missing_enabled_locale_translation" &&
      item.locales?.includes(currentLocale) === true
    const readinessChecklist =
      absentLanguage && visiblePrePublishChecklist
        ? {
            ...visiblePrePublishChecklist,
            blockers: visiblePrePublishChecklist.blockers.map((item) =>
              isAbsentLanguageItem(item)
                ? { ...item, message: absentLanguage.text, absentLanguage }
                : item
            ),
          }
        : visiblePrePublishChecklist
    // The tab is empty, not broken: no "Can't publish" and no field to go to.
    const headerIsAbsentLanguage =
      absentLanguage !== undefined &&
      publishHeaderReason !== null &&
      isAbsentLanguageItem(headerBlocker)
    const headerReason =
      headerIsAbsentLanguage && absentLanguage
        ? absentLanguage.text
        : publishHeaderReason

    return (
      <RichTextHistoryGuard disabled={isSaveOrPublishPending()} isPending={isSaveOrPublishPending}>
      {/* The height is the window minus the top padding of <main> (admin-shell.tsx);
          the negative margin takes away its bottom padding. So the document has
          no room to scroll. */}
      <div className="flex h-[calc(100vh-3.5rem)] -mb-6 md:h-[calc(100vh-1.5rem)] lg:h-[calc(100vh-2rem)] lg:-mb-8 flex-col max-md:-mx-2">
        <PageEditorContributionCommands commands={contributionCommands} />
        {/* Unsaved banner — suppressed while a save is in flight so it doesn't
          briefly reappear alongside the "Saved" toast (Friction E). */}
        {hasUnsaved && !isSaving && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800">
            <span className="font-medium">{t("unsavedChanges")}</span>
            {!recoveryDraft && (
              <span className="text-amber-600">
                {t("saveShortcut", { shortcut: commandShortcut })}
              </span>
            )}
          </div>
        )}
        {repeatedPreviewConflict && (
          <div className="space-y-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
            <p role="alert">{t("recovery.repeatedTargetConflict")}</p>
            <textarea
              readOnly
              aria-label={t("recovery.pendingText")}
              value={repeatedPreviewConflict.value}
              className="w-full rounded border bg-background p-2 text-foreground"
            />
            <button
              type="button"
              onClick={handleDiscardRecoveryDraft}
              disabled={isSaveOrPublishPending()}
              className="disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("recovery.discard")}
            </button>
          </div>
        )}
        {recoveryDraft && (
          <div
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-900 ${
              recoveryRefused ? "ring-2 ring-sky-700 ring-inset" : ""
            }`}
          >
            <div className="flex min-w-0 flex-1 basis-0 items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="font-medium">{t("recovery.browserDraft")}</span>
              <span className="truncate text-sky-700">
                {formatLocalDateTime(format, recoveryDraft.savedAt)}
                {recoverySummary.length > 0
                  ? ` - ${recoverySummary.join(", ")}`
                  : ""}
              </span>
            </div>
            {recoveryRefused && (
              <p
                role="alert"
                className="order-last basis-full font-semibold text-sky-950 xl:order-none xl:basis-auto"
              >
                {tPageSave("resolveRecovery")}
              </p>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => applyRecoveryDraft(recoveryDraft)}
                disabled={isSaveOrPublishPending()}
                className="rounded-md bg-sky-700 px-2.5 py-1 font-medium text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("recovery.restore")}
              </button>
              <button
                type="button"
                onClick={handleDiscardRecoveryDraft}
                disabled={isSaveOrPublishPending()}
                className="rounded-md border border-sky-300 px-2.5 py-1 font-medium hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("recovery.discard")}
              </button>
            </div>
          </div>
        )}
        {recoveryDraft &&
          (!isCurrentSourceRecovery(
            recoveryDraft,
            page.pageType,
            currentLocale
          ) ||
            Boolean(recoveryDraft.inlineConflicts?.length)) && (
            <textarea
              readOnly
              aria-label={t("recovery.pendingText")}
              value={JSON.stringify(recoveryDraft)}
              className="w-full rounded border p-2"
            />
          )}
        {failedHeaderQueries.length > 0 && (
          <div className="border-b px-4 py-2">
            <PartLoadError
              onRetry={() => failedHeaderQueries.forEach((query) => query.retry())}
              showChangesSafe={hasUnsaved}
            />
          </div>
        )}
        {retainedTargetRemedy && (
          <div className="flex items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
            <div className="min-w-0">
              <p className="font-medium">
                {t("retainedTargetRemedy.heading", {
                  locale: getLocaleDisplayName(retainedTargetRemedy.locale),
                })}
              </p>
              <p className="text-amber-800">
                {t("retainedTargetRemedy.description", {
                  locale: getLocaleDisplayName(retainedTargetRemedy.locale),
                })}
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deletingRetainedTargetDraft}
              onClick={() => void handleDeleteRetainedTargetDraft()}
            >
              {t("retainedTargetRemedy.action", {
                locale: getLocaleDisplayName(retainedTargetRemedy.locale),
              })}
            </Button>
          </div>
        )}

        {/* Phone: identity above locale and named icon actions. The extra top
          clearance keeps this row below the shell's fixed sidebar toggle.
          Desktop: identity owns the full first row; actions wrap below it. */}
        <header className="relative -mx-4 mb-3 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1 gap-y-2 border-b bg-background px-3 pt-6 pb-2 sm:mx-0 sm:flex sm:flex-col sm:items-stretch sm:gap-3 sm:px-4 sm:py-3">
          <h1 className="sr-only">
            {title || nameLabel}
          </h1>
          {/* Identity + attention indicators */}
          <div className="contents sm:flex sm:w-full sm:min-w-0 sm:items-center sm:gap-3">
            <div className="col-span-3 flex min-w-0 items-center gap-1 pr-12 sm:flex-1 sm:gap-3 sm:pr-0">
              <button
                type="button"
                onClick={() =>
                  router.push(
                    targetDraftLocale
                      ? "/admin/settings/languages"
                      : "/admin/pages"
                  )
                }
                aria-label={
                  targetDraftLocale
                    ? t("backToLanguageChange")
                    : t("backToPages")
                }
                className="flex size-11 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent sm:size-auto sm:p-1.5"
              >
                <ArrowLeft className="size-4" />
              </button>
              <div className="min-w-0 flex-1">
                {ownsPageHeading ? (
                  <HeadingInput
                    key={currentLocale}
                    value={headingValue}
                    label={nameLabel}
                    locale={currentLocale}
                    disabled={workflow.editingLocked || transferPending}
                    invalid={titleMissing}
                    describedBy={titleMissing ? titleRequiredId : undefined}
                    onChange={handleHeadingChange}
                  />
                ) : (
                  <input
                    id="page-title"
                    type="text"
                    aria-label={nameLabel}
                    value={title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    disabled={workflow.editingLocked || transferPending}
                    placeholder={nameLabel}
                    aria-invalid={titleMissing || undefined}
                    aria-describedby={titleMissing ? titleRequiredId : undefined}
                    className="w-full border-none bg-transparent text-base font-semibold outline-none placeholder:text-muted-foreground/50 focus:ring-0 aria-invalid:ring-3 aria-invalid:ring-destructive/20 sm:rounded-sm sm:focus-visible:ring-3 sm:focus-visible:ring-ring/50 sm:aria-invalid:focus-visible:ring-destructive/40 dark:aria-invalid:ring-destructive/40"
                  />
                )}
                <div className="mt-0.5 flex min-w-0 items-center gap-2">
                  {titleMissing ? (
                    <span
                      id={titleRequiredId}
                      className="flex min-w-0 items-center gap-1 text-xs text-destructive"
                    >
                      <CircleAlert className="size-3.5 shrink-0" />
                      <span className="min-w-0 truncate">
                        {tPageSave(
                          nameKind === "name"
                            ? "nameRequired"
                            : ownsPageHeading ? "titleRequired" : "plainTitleRequired"
                        )}
                      </span>
                    </span>
                  ) : null}
                  {/* ADR-0041 §Consequences — surfaces the staging row's
                  presence so an editor knows there's unpublished work
                  awaiting a Publish click. Owner rule: plain language. */}
                  {hasStaging && localeWasPublished && (
                    <Badge
                      variant="outline"
                      className="shrink-0 border-amber-500/50 bg-amber-100/40 text-xs text-amber-800 max-sm:size-2 max-sm:rounded-full max-sm:border-0 max-sm:bg-amber-500 max-sm:p-0 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100 dark:max-sm:bg-amber-500"
                      title={t("unpublishedHint")}
                    >
                      <span className="sr-only sm:not-sr-only">
                        {t("unpublishedChanges")}
                      </span>
                    </Badge>
                  )}
                </div>
                <div className="mt-1">
                  <PageHeaderMeta
                    locale={currentLocale}
                    defaultLocale={defaultLocale}
                    entry={displayedLocale}
                    pageType={page.pageType}
                    isHome={isHome}
                    archived={displayedStatus === "archived"}
                  />
                </div>
              </div>
            </div>

            {/* Warnings anchored with identity: an editor sees "what's wrong with
              this page" next to what the page IS, not lost among the action
              cluster on the right. */}
            <div className="col-start-2 row-start-2 flex shrink-0 items-center gap-2">
              <PageReadinessTrigger
                ref={readinessReport}
                checklist={readinessChecklist}
                checklistError={prePublishChecklistError}
                onRetry={retryPrePublishChecklist}
                warningsAcknowledged={warningsAcknowledged}
                canGenerateMeta={
                  canGenerate &&
                  metaGenerationAvailable &&
                  currentLocale === defaultLocale &&
                  hasAnyContent(blocks, title)
                }
                isGeneratingMeta={isGeneratingMeta}
                onAction={(suggestion) =>
                  handlePageReadinessAction(suggestion, writing?.generateMeta)
                }
              />
            </div>
          </div>

          {/* Action segments — thin vertical rules separate Presence · Locale ·
            Lifecycle so the eye can find the right cluster without scanning a
            flat row of identically-styled controls. */}
          <div className="contents sm:flex sm:w-full sm:min-w-0 sm:flex-wrap sm:items-center sm:justify-end sm:gap-3">
            {/* Presence */}
            <div className="hidden items-center gap-1 sm:mr-auto sm:flex">
              {savedAt && !hasUnsaved && (
                <span className="hidden text-xs text-muted-foreground xl:block">
                  {t("savedAt", {
                    time: formatLocalTime(format, savedAt),
                  })}
                </span>
              )}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${t("focus.title")}: ${editorLockLabel}`}
                    title={`${t("focus.title")}: ${editorLockLabel}`}
                    className="hidden size-8 items-center justify-center rounded-md text-xs transition-colors hover:bg-accent md:flex"
                  >
                    <Lock className="size-3.5 shrink-0" aria-hidden />
                    <span className="sr-only">{editorLockLabel}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 p-3">
                  <div className="space-y-3">
                    <div>
                      <div className="text-xs font-semibold text-muted-foreground uppercase">
                        {t("focus.title")}
                      </div>
                      {!pageEditorLock ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t("loading")}
                        </p>
                      ) : pageEditorLock.status === "available" ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t("focus.unclaimed")}
                        </p>
                      ) : (
                        <p className="mt-1 text-sm">
                          {pageEditorLock.isMine
                            ? t("focus.youHaveFocus")
                            : t("focus.hasFocus", {
                                label:
                                  pageEditorLock.lock.name ??
                                  pageEditorLock.lock.email ??
                                  t("focus.anotherEditor"),
                              })}
                        </p>
                      )}
                    </div>

                    {pageEditorLock?.status === "locked" && (
                      <p className="text-xs text-muted-foreground">
                        {t("focus.lastActive", {
                          time: formatLocalTime(format, pageEditorLock.lock.lastActiveAt),
                        })}
                      </p>
                    )}

                    <div className="flex items-center gap-2">
                      {pageEditorLock?.status === "locked" &&
                      pageEditorLock.isMine ? (
                        <button
                          type="button"
                          onClick={() => void handleReleaseEditorLock()}
                          className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-accent"
                        >
                          {t("focus.release")}
                        </button>
                      ) : pageEditorLock?.status === "locked" ? (
                        <button
                          type="button"
                          onClick={() => void handleAcquireEditorLock(true)}
                          className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                        >
                          {t("focus.takeOver")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleAcquireEditorLock(false)}
                          className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                        >
                          {t("focus.claim")}
                        </button>
                      )}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={`${t("activeEditors.title")}: ${activeEditorLabel}`}
                    title={`${t("activeEditors.title")}: ${activeEditorLabel}`}
                    className="hidden size-8 items-center justify-center rounded-md text-xs transition-colors hover:bg-accent md:flex"
                  >
                    <Users className="size-3.5" aria-hidden />
                    <span className="sr-only">{activeEditorLabel}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground uppercase">
                      {t("activeEditors.editingNow")}
                    </div>
                    {!activeEditors ? (
                      <p className="text-sm text-muted-foreground">
                        {t("loading")}
                      </p>
                    ) : activeEditors.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {t("activeEditors.noRecent")}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {activeEditors.map((editor) => {
                          const label =
                            editor.name ??
                            editor.email ??
                            t("activeEditors.unknown")
                          return (
                            <div
                              key={editor._id}
                              className="flex items-center justify-between gap-3"
                            >
                              <span className="truncate text-sm font-medium">
                                {label}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {formatLocalTime(format, editor.lastActiveAt)}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            <div className="mx-1 hidden h-6 w-px shrink-0 bg-border md:block" />

            {/* Locale + content tools — LocaleTabs is the production pill; Copy /
              Translate keep their existing pull/push popovers. */}
            {targetDraftLocale ? (
              <Badge
                variant="outline"
                className="col-start-1 row-start-2 max-w-full text-xs whitespace-normal"
              >
                {t("privateVersion", {
                  locale: getLocaleDisplayName(targetDraftLocale),
                })}
              </Badge>
            ) : otherLocales.length > 0 && (
              // The language switch never shrinks: a control that does not fit
              // beside it (Translate) wraps onto its own line below.
              <div className="col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-1">
                <LocaleTabs
                  currentLocale={currentLocale}
                  enabledLocales={enabledLocales}
                  availableLocales={localesWithContent}
                  onLocaleChange={handleLocaleChange}
                  disabled={isSaving || isPublishing}
                  className="max-w-full shrink-0 overflow-x-auto max-sm:p-0 [&>button]:shrink-0 max-sm:[&>button]:min-h-11 max-sm:[&>button]:min-w-11"
                />
                {canCopyContent && (
                  <Popover
                    open={copyOpen}
                    onOpenChange={(open) => {
                      // Opened from its own (desktop) trigger: anchor there again.
                      if (open) setMenuOpenedCopy(false)
                      setCopyOpen(open)
                    }}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        title={t("copyBetweenLocales")}
                        disabled={translationBusy}
                        aria-label={t("copyBetweenLocales")}
                        className="hidden size-8 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 sm:flex"
                      >
                        <Copy className="size-3.5" aria-hidden />
                        <span className="sr-only">{t("copy")}</span>
                      </button>
                    </PopoverTrigger>
                    {menuOpenedCopy && (
                      <PopoverAnchor asChild>
                        <span aria-hidden className="-ml-1 w-0 self-stretch" />
                      </PopoverAnchor>
                    )}
                    <TransferPopoverContent
                      mode="copy"
                      currentLocale={currentLocale}
                      otherLocales={otherLocales}
                      currentHasContent={currentHasContent}
                      currentSummary={currentSummary}
                      isTranslating={translationBusy}
                      showPushOut={showPushOut}
                      setShowPushOut={setShowPushOut}
                      hasContentForMode={hasContentForModeInRender}
                      onPullCopy={(loc) => handlePullCopy(loc)}
                      onCloseAutoFocus={returnCopyFocus}
                      collisionPadding={menuOpenedCopy ? 12 : undefined}
                      onPush={(loc) =>
                        void handlePush(loc, "copy", translation)
                      }
                    />
                  </Popover>
                )}
                {translation?.control}
              </div>
            )}

            {/* One language has no such tools, so also no line after them. */}
            {(targetDraftLocale || otherLocales.length > 0) && (
              <div className="mx-1 hidden h-6 w-px shrink-0 bg-border md:block" />
            )}

            {/* Lifecycle actions apply to the whole page. */}
            <div className="col-start-3 row-start-2 flex items-center gap-1 sm:gap-2">
              {(!targetDraftLocale || isPhoneViewport) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      ref={moreTriggerRef}
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("moreActions")}
                      title={t("moreActions")}
                      className="absolute top-6 right-3 size-11 sm:static sm:size-8"
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-56"
                    onCloseAutoFocus={(event) => {
                      // Copy opened from the menu: returning focus to More
                      // would count as focus outside and close its popover.
                      if (copyOpenRef.current) event.preventDefault()
                    }}
                  >
                    {isPhoneViewport && (
                      <>
                        <DropdownMenuRadioGroup
                          aria-label={t("page")}
                          value={activePanel}
                          onValueChange={(value) => {
                            const panel = panelTabs.find(
                              (tab) => tab.id === value
                            )
                            if (panel) setActivePanel(panel.id)
                          }}
                        >
                          {panelTabs.map(({ id, icon: Icon, title }) => (
                            <DropdownMenuRadioItem key={id} value={id}>
                              <Icon aria-hidden />
                              {title}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        {!targetDraftLocale && <DropdownMenuSeparator />}
                      </>
                    )}
                    {!targetDraftLocale && (
                      <>
                        <DropdownMenuLabel>{t("page")}</DropdownMenuLabel>
                        {/* Below sm the Copy opener is hidden, so it lives here. */}
                        {canCopyContent && (
                          <DropdownMenuItem
                            className="min-h-11 sm:hidden"
                            disabled={translationBusy}
                            onSelect={() => {
                              setMenuOpenedCopy(true)
                              setCopyOpen(true)
                            }}
                          >
                            <Copy className="size-4" />
                            {t("copyBetweenLocales")}
                          </DropdownMenuItem>
                        )}
                        {displayedStatus === "archived" ? (
                          <DropdownMenuItem
                            disabled={workflow.editingLocked}
                            onSelect={() => void handleUnarchive()}
                          >
                            <ArchiveRestore className="size-4" />
                            {t("unarchive")}
                          </DropdownMenuItem>
                        ) : (
                          <>
                            {/* ADR-0041 §9 — Discard is only meaningful when the
                              open language has its own unpublished text; it does
                              not undo a saved shared field. */}
                            {currentLocaleHasOwnDraft && localeWasPublished && (
                              <DropdownMenuItem
                                disabled={isSaving || workflow.editingLocked}
                                onSelect={() => handleDiscard()}
                              >
                                <Undo2 className="size-4" />
                                {t("discard.menuAction")}
                              </DropdownMenuItem>
                            )}
                            {currentLocaleHasOwnDraft &&
                              localeWasPublished &&
                              (displayedStatus === "published" ||
                                displayedStatus === "draft") && (
                                <DropdownMenuSeparator />
                              )}
                            {page.deletedAt === undefined &&
                              contentTypeDefs[page.pageType]?.capabilities.duplicate && (
                                <DuplicatePageMenuItem
                                  disabled={
                                    duplicating ||
                                    isSaving ||
                                    workflow.editingLocked
                                  }
                                  onDuplicate={() => void handleDuplicate()}
                                />
                              )}
                            {displayedStatus === "published" &&
                              (isHome ? (
                                <HomeDisabledMenuItem
                                  label={t("unpublish")}
                                  reason={tList("actions.homeNoUnpublish")}
                                />
                              ) : (
                                <DropdownMenuItem
                                  disabled={workflow.editingLocked}
                                  onSelect={requestUnpublish}
                                >
                                  {t("unpublish")}
                                </DropdownMenuItem>
                              ))}
                            {isHome ? (
                              <HomeDisabledMenuItem
                                icon={<Archive className="size-4" />}
                                label={t("archive")}
                                reason={tList("actions.homeNoArchive")}
                              />
                            ) : (
                              <DropdownMenuItem
                                disabled={workflow.editingLocked}
                                onSelect={() => void requestArchive()}
                              >
                                <Archive className="size-4" />
                                {t("archive")}
                              </DropdownMenuItem>
                            )}
                          </>
                        )}
                        {isHome ? (
                          <HomeDisabledMenuItem
                            icon={<Trash2 className="size-4" />}
                            label={tList("actions.moveToTrash")}
                            reason={tList("actions.homeNoTrash")}
                          />
                        ) : (
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={workflow.editingLocked}
                            onSelect={() => void handleDelete()}
                          >
                            <Trash2 className="size-4" />
                            {tList("actions.moveToTrash")}
                          </DropdownMenuItem>
                        )}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <button
                type="button"
                data-preview-save-control
                onClick={handleSave}
                title={isSaving ? t("saving") : t("save")}
                disabled={workflow.editingLocked || !hasUnsaved || isSaving}
                aria-describedby={saveDisabledReason ? saveReasonId : undefined}
                className="inline-flex size-11 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5"
              >
                {isSaving ? (
                  <Loader2
                    className="size-4 animate-spin sm:hidden"
                    aria-hidden
                  />
                ) : (
                  <Save className="size-4 sm:hidden" aria-hidden />
                )}
                <span className="sr-only sm:not-sr-only">
                  {isSaving ? t("saving") : t("save")}
                </span>
              </button>
              {!targetDraftLocale && (
                <>
                  <button
                    type="button"
                    onClick={openPreview}
                    title={t("preview")}
                    className="inline-flex size-11 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent sm:h-auto sm:w-auto sm:gap-1.5 sm:border sm:px-3 sm:py-1.5"
                  >
                    <Eye className="size-3.5" aria-hidden />
                    <span className="sr-only sm:not-sr-only">
                      {t("preview")}
                    </span>
                  </button>
                  {displayedStatus === "archived" ? (
                    <button
                      type="button"
                      onClick={handleUnarchive}
                      title={t("unarchive")}
                      disabled={workflow.editingLocked}
                      className="inline-flex size-11 items-center justify-center rounded-md bg-emerald-600 text-sm font-medium text-white transition-colors hover:bg-emerald-700 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5"
                    >
                      <ArchiveRestore
                        className="size-4 sm:hidden"
                        aria-hidden
                      />
                      <span className="sr-only sm:not-sr-only">
                        {t("unarchive")}
                      </span>
                    </button>
                  ) : displayedStatus === "published" ? (
                    // Republish button — enabled only when there's staged work
                    // to promote. Same permission gate as first publish
                    // (`pages.<type>:publish`).
                    <button
                      type="button"
                      data-preview-save-control
                      onClick={handlePublish}
                      aria-describedby={headerReason ? publishReasonId : undefined}
                      disabled={
                        workflow.editingLocked ||
                        hiddenByTranslationSwitch ||
                        publishReadinessUnavailable ||
                        hasPublishBlockers ||
                        (workflow.requiresApproval && !workflow.canPublish) ||
                        (!hasStaging && !hasUnsaved && !localeHasDraft)
                      }
                      title={
                        hiddenByTranslationSwitch
                          ? translationOffText
                          : publishReadinessUnavailable
                            ? publishReadinessDisabledReason
                            : hasPublishBlockers
                              ? t("commands.resolveBlockers")
                              : workflow.requiresApproval &&
                                  !workflow.canPublish
                                ? t("commands.approvalRequired")
                                : !hasStaging && !hasUnsaved && !localeHasDraft
                                  ? t("nothingToPublish.noChanges")
                                  : t(
                                      localeWasPublished
                                        ? "publishUnpublished"
                                        : "publish"
                                    )
                      }
                      className="inline-flex size-11 items-center justify-center rounded-md bg-emerald-600 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5"
                    >
                      <Upload className="size-4 sm:hidden" aria-hidden />
                      <span className="sr-only sm:not-sr-only">
                        {t("publish")}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-preview-save-control
                      onClick={handlePublish}
                      aria-describedby={headerReason ? publishReasonId : undefined}
                      disabled={
                        workflow.editingLocked ||
                        hiddenByTranslationSwitch ||
                        publishReadinessUnavailable ||
                        hasPublishBlockers ||
                        (workflow.requiresApproval && !workflow.canPublish) ||
                        (!hasStaging && !hasUnsaved && !localeHasDraft)
                      }
                      title={
                        hiddenByTranslationSwitch
                          ? translationOffText
                          : publishReadinessUnavailable
                            ? publishReadinessDisabledReason
                            : hasPublishBlockers
                              ? t("commands.resolveBlockers")
                              : workflow.requiresApproval &&
                                  !workflow.canPublish
                                ? t("commands.approvalRequired")
                                : !hasStaging && !hasUnsaved && !localeHasDraft
                                  ? t("nothingToPublish.saveFirst")
                                  : t("publish")
                      }
                      className="inline-flex size-11 items-center justify-center rounded-md bg-emerald-600 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5"
                    >
                      <Upload className="size-4 sm:hidden" aria-hidden />
                      <span className="sr-only sm:not-sr-only">
                        {t("publish")}
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {headerReason && (
            <p
              id={publishReasonId}
              className="col-span-3 text-right text-xs text-muted-foreground"
            >
              {headerReason}
              {headerBlocker && !headerIsAbsentLanguage && (
                <> {" "}<button
                  type="button"
                  onClick={() => goToChecklistItem(headerBlocker)}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  {tPrePublish("goToField")}
                </button></>
              )}
            </p>
          )}
          {saveDisabledReason && (
            <p
              id={saveReasonId}
              className="col-span-3 text-right text-xs text-muted-foreground"
            >
              {saveDisabledReason}
            </p>
          )}
        </header>

        {/* Same condition as the header's Translation control. */}
        {!targetDraftLocale && translation?.panel}

        {languageChangeNotice && (
          <div
            role="note"
            className="mx-4 mb-3 space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          >
            {languageChangeNotice.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}

        {hiddenByTranslationSwitch && (
          <div className="mx-4 mb-3">
            <AmberNotice testId="translation-off-notice">
              {translationOffText}
            </AmberNotice>
          </div>
        )}

        {moveFailure && (
          <div className="px-4 pb-2">
            <AmberNotice testId="child-move-failure">
              {moveFailure.code === "PAGE_ADDRESS_TAKEN" && moveFailure.path && moveFailureTitle
                ? tMove("moveFailedTaken", { count: moveFailure.count, path: displayPath(currentLocale, moveFailure.path, defaultLocale), title: moveFailureTitle })
                : tMove("moveFailedGeneric", { count: moveFailure.count })}{" "}
              {moveFailure.code === "PAGE_ADDRESS_TAKEN" && moveFailure.pageId && moveFailureTitle && (
                <Button variant="link" onClick={() => router.push(`/admin/pages/${moveFailure.pageId}?locale=${encodeURIComponent(currentLocale)}`)}>
                  {tMove("moveOpen", { title: moveFailureTitle })}
                </Button>
              )}
              <Button variant="link" onClick={async () => {
                const isCurrent = captureEditorScope()
                try {
                  await retryChildMove({ pageId: page._id, locale: currentLocale })
                } catch (error) {
                  if (isCurrent()) toast.error(displayError(error, tPageSave("publishFailed"), false, true))
                }
              }}>
                {tMove("moveRetry")}
              </Button>
            </AmberNotice>
          </div>
        )}
        {!targetDraftLocale && (
          <EditionPageWorkflow
            pageId={page._id}
            workflow={workflow}
            hasStaging={hasStaging}
            hasUnsaved={hasUnsaved}
            ensureSaved={ensureSaved}
            onPublish={handlePublish}
          />
        )}

        <UnpublishDialog
          request={unpublishAsk}
          onCancel={() => setUnpublishAsk(null)}
          onConfirm={() => {
            setUnpublishAsk(null)
            void handleUnpublish()
          }}
        />

        {/* Body */}
        <div className="flex flex-1 overflow-hidden">
          {/* Side icon tabs */}
          {!isPhoneViewport && (
            <nav
              aria-label={t("page")}
              className="flex w-12 shrink-0 flex-col items-center gap-1 border-r bg-muted/20 py-3"
            >
              {panelTabs.map(({ id, icon: Icon, title: t }) => (
                <button
                  key={id}
                  type="button"
                  title={t}
                  aria-pressed={activePanel === id}
                  onClick={() => setActivePanel(id)}
                  className={`rounded-md p-2.5 transition-colors ${
                    activePanel === id
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50"
                  }`}
                >
                  <Icon className="size-4" />
                </button>
              ))}
            </nav>
          )}

          {/* Main panel */}
          {/* The preview's sticky bar publishes its height here (live-preview-frame).
              It sticks below this scroller's top padding (1rem, md 1.5rem), so
              scrolling stops at padding + bar height + 0.5rem for the outline. */}
          {/* `relative` holds the hidden (sr-only) labels of the open form; without
              it they make the document higher than the window. The place of the
              scroll bar stays free: the preview takes its height from its width,
              so a bar that comes and goes would change both without end. */}
          <div
            data-preview-scroller=""
            data-help-clearance
            className="relative flex-1 overflow-y-auto [scrollbar-gutter:stable] p-4 max-md:px-0 md:p-6 motion-safe:scroll-smooth scroll-pt-[calc(var(--preview-bar-height,0px)+1.5rem)] md:scroll-pt-[calc(var(--preview-bar-height,0px)+2rem)]"
          >
            <fieldset
              disabled={workflow.editingLocked || transferPending}
              inert={transferPending}
              className="contents disabled:cursor-not-allowed disabled:opacity-70"
            >
              {(() => {
                const contentTypeSummary = adminContentTypes().find(
                  (t) => t.type === page.pageType
                )
                const capabilities = adminContentTypeCapabilities(page.pageType)
                const fieldSourceLocalized =
                  fieldSource !== undefined
                    ? extractLocalizedFieldValues(
                        page,
                        adminContentTypeLocalizedFields(page.pageType),
                        fieldSource
                      )
                    : undefined
                return (
                  <PendingTags value={pendingTags.track}>
                  <div
                    hidden={activePanel !== "blocks"}
                    className="w-full space-y-6"
                  >
                    {contentTypeSummary && (
                      <ContentTypeFieldsPanel
                        contentType={contentTypeSummary}
                        sharedValues={sharedFieldValues}
                        localizedValues={localizedFieldValues}
                        onSharedChange={setSharedFieldValues}
                        onLocalizedChange={setLocalizedFieldValues}
                        currentLocale={currentLocale}
                        multipleLanguages={
                          (siteConfig?.enabledLocales ?? routeEnabledLocales ?? [])
                            .length > 1
                        }
                        sourceLocalizedValues={fieldSourceLocalized}
                        translate={fieldTranslate}
                        generate={fieldGenerate}
                      />
                    )}
                    {presentationCatalogQuery.error && (
                      <PartLoadError
                        onRetry={presentationCatalogQuery.retry}
                        showChangesSafe={hasUnsaved}
                      />
                    )}
                    {(capabilities.blockBody ||
                      supportsLivePreviewFrame(page.pageType)) && (
                      <BlocksPanel
                        previewOnly={!capabilities.blockBody}
                        hasUnsaved={hasUnsaved}
                        pageId={page._id}
                        pageType={pageType}
                        languageVersion={siteConfig?.languageVersion}
                        contentEpoch={blocksEpoch}
                        draftRevision={draftRevision}
                        getDraftRevision={() => draftRevisionRef.current}
                        inlineEditingBlocked={
                          Boolean(recoveryDraft || repeatedPreviewConflict) ||
                          workflow.editingLocked
                        }
                        currentLocale={currentLocale}
                        defaultLocale={defaultLocale}
                        title={title}
                        blocks={blocks}
                        sharedFieldValues={sharedFieldValues}
                        localizedFieldValues={localizedFieldValues}
                        presentationCatalog={presentationCatalog}
                        otherLocales={otherLocales}
                        sourceBlocks={fieldSourceBlocks}
                        fieldTranslate={fieldTranslate}
                        fieldGenerate={fieldGenerate}
                        blockPickerOpen={blockPickerOpen}
                        selectedBlockId={effectiveSelectedBlockId}
                        focusedFieldTarget={effectiveFocusedFieldTarget}
                        focusedFirstControlTarget={
                          effectiveFocusedFirstControlTarget
                        }
                        previewClickSelection={previewClickSelection}
                        previewInlineRefusal={previewInlineRefusal}
                        onBlocksChange={setBlocks}
                        onBlockPickerOpenChange={setBlockPickerOpen}
                        onSelectedBlockIdChange={setSelectedBlockId}
                        onPreviewSelectBlock={(blockId) => {
                          pendingChecklistFocus.current?.()
                          setActivePanel("blocks")
                          setSelectedBlockId(blockId)
                          setFocusedFieldTarget(null)
                        }}
                        onPreviewSelectBlockFallback={focusPreviewBlockForm}
                        onPreviewSelectField={(target, result) => {
                          if (result?.status === "activated")
                            return focusPreviewField(target, result)
                          // The form is drawn before the next letter.
                          flushSync(() =>
                            focusPreviewField({ ...target, atOnce: true }, result)
                          )
                        }}
                        onPreviewInlineEditCommit={handlePreviewInlineEdit}
                        onPreviewActiveEditHandleChange={
                          handlePreviewActiveEditHandleChange
                        }
                        onPreviewActiveEditChange={
                          handlePreviewActiveEditChange
                        }
                        onPreviewActiveEditConflict={
                          handlePreviewActiveEditConflict
                        }
                        onSave={saveFromShortcut}
                        archiveStateVerificationFailure={
                          archiveStateVerificationFailure
                        }
                      />
                    )}
                  </div>
                  </PendingTags>
                )
              })()}

              {activePanel === "seo" && (
                <SeoPanel
                  pageType={pageType}
                  currentLocale={currentLocale}
                  title={title}
                  blocks={blocks}
                  metaTitle={metaTitle}
                  metaDescription={metaDescription}
                  seoNoIndex={seoNoIndex}
                  seoNoFollow={seoNoFollow}
                  seoOgTitle={seoOgTitle}
                  seoOgDescription={seoOgDescription}
                  seoOgImage={seoOgImage}
                  canGenerate={canGenerate}
                  metaGenerationAvailable={metaGenerationAvailable}
                  isGeneratingMeta={isGeneratingMeta}
                  fieldSourceMetaTitle={fieldSourceMetaTitle}
                  fieldSourceMetaDescription={fieldSourceMetaDescription}
                  fieldTranslate={fieldTranslate}
                  fieldGenerate={fieldGenerate}
                  onGenerateMeta={() => void writing?.generateMeta()}
                  onMetaTitleChange={setMetaTitle}
                  onMetaDescriptionChange={setMetaDescription}
                  onSeoNoIndexChange={setSeoNoIndex}
                  onSeoNoFollowChange={setSeoNoFollow}
                  onSeoOgTitleChange={setSeoOgTitle}
                  onSeoOgDescriptionChange={setSeoOgDescription}
                  onSeoOgImageChange={setSeoOgImage}
                />
              )}

              {activePanel === "settings" && (
                <div className="space-y-6">
                  <PartErrorBoundary showChangesSafe={hasUnsaved}>
                    <SettingsPanel
                      page={page}
                      currentLocale={currentLocale}
                      defaultLocale={defaultLocale}
                      title={title}
                      {...(ownsPageHeading
                        ? {
                            heading: headingValue,
                            onHeadingChange: handleHeadingChange,
                            fieldSourceHeading,
                          }
                        : {})}
                      slug={slug}
                      slugLinked={slugLinked || allocatedLinked}
                      livePath={displayedStatus === "archived" ? undefined : livePath}
                      pageType={pageType}
                      isHome={isHome}
                      parentId={parentId}
                      parentOptions={parentOptions}
                      addressAvailability={addressAvailability}
                      addressCheckError={
                        addressCheck.error && (
                          <PartLoadError
                            onRetry={addressCheck.retry}
                            showChangesSafe={hasUnsaved}
                          />
                        )
                      }
                      addressWasTyped={addressWasTyped}
                      fieldSourceTitle={fieldSourceTitle}
                      fieldTranslate={fieldTranslate}
                      fieldGenerate={fieldGenerate}
                      onTitleChange={handleTitleChange}
                      onSlugChange={handleSlugChange}
                      onParentIdChange={setParentId}
                      {...(targetDraftLocale
                        ? {}
                        : {
                            onArchive: () => void requestArchive(),
                            onDelete: () => void handleDelete(),
                          })}
                    />
                  </PartErrorBoundary>
                </div>
              )}

              {HistoryPanelSlot && activePanel === "history" && (
                <HistoryPanelSlot
                  pageId={page._id}
                  pageType={page.pageType}
                  restoreBlocked
                  snapshotRestore={{ locale: currentLocale }}
                  readSnapshotRestore={readSnapshotRestore}
                  restoreDisabled={hasUnsaved || isSaving}
                  captureEditorScope={captureEditorScope}
                  captureRestoreReconciliation={captureRestoreReconciliation}
                  onSnapshotRestored={(result) =>
                    onHistoryRestored({
                      ...result,
                      pageId: page._id,
                      sharedSaveBase: captureSaveBase(currentLocale),
                      removedTitleLinks: mergeTitleReports(
                        titleReports.current,
                        result.removedTitleLinks ?? []
                      ),
                    })
                  }
                  onRestored={handleRevisionRestored}
                />
              )}
            </fieldset>
          </div>
        </div>
      </div>
      </RichTextHistoryGuard>
    )
  }

  function readTranslationSourceContent(locale: Locale): LocaleDraft {
    const source = getLocaleEditorContentForTransfer(locale)
    const prepared = prepareIncomingDraft(
      {
        refusalBase: source.draft?.refusalBase,
        title: source.title,
        slug: source.draft?.slug ?? initialSlugFor(locale),
        slugLinked: !localeWasEverPublished(locale) && (source.draft?.slugLinked ?? true),
        addressWasTyped: source.draft?.addressWasTyped ?? false,
        metaTitle: source.metaTitle,
        metaDescription: source.metaDescription,
        blocks: source.blocks,
        removedTitleLinks: source.draft?.removedTitleLinks,
        localizedFieldValues:
          source.draft?.localizedFieldValues ??
          extractLocalizedFieldValues(
            page,
            adminContentTypeLocalizedFields(page.pageType),
            locale
          ),
      },
      locale
    )
    titleReports.current = prepared.removedTitleLinks
    // An unloaded source language is read from the current `page` prop.
    const fromPageProp = locale !== currentLocale && !drafts.current[locale]
    writeLocaleDraft(drafts, locale, prepared)
    if (fromPageProp && publicationRef.current)
      adoptLocaleBase(publicationRef.current, publication, locale)
    return prepared
  }

  function storeTranslationDraft(
    locale: Locale,
    draft: LocaleDraft
  ): LocaleDraft {
    const existing = locale === currentLocale ? { slug, addressWasTyped } : drafts.current[locale]
    const before = locale === currentLocale ? blocksRef.current : getLocaleEditorContentForTransfer(locale).blocks
    const prepared = prepareIncomingDraft(draft, locale)
    prepared.blocks = withOwnConsents(prepared.blocks, before)
    if (localeWasEverPublished(locale)) {
      prepared.slug = existing?.slug ?? initialSlugFor(locale)
      prepared.slugLinked = false
      prepared.addressWasTyped = existing?.addressWasTyped ?? false
    }
    if (prepared.structuralChange) invalidateChecklistStructure(locale)
    if (prepared.refusalBase === undefined)
      prepared.refusalBase = localeRefusal(locale)
    const summary = summarizeLocaleContent(
      prepared,
      adminContentTypeLocalizedFields(page.pageType)
    )
    titleReports.current = prepared.removedTitleLinks
    writeLocaleDraft(drafts, locale, prepared)
    setDraftSummaries((previous) => ({ ...previous, [locale]: summary }))
    return prepared
  }

  function applyActiveTranslationDraft(draft: LocaleDraft) {
    // The producer passes the exact successfully stored object; no second
    // adoption can fail after cache publication. Direct applies prepare first.
    const alreadyStored = drafts.current[currentLocale] === draft
    const prepared = alreadyStored
      ? (draft as LocaleDraft & { structuralChange: boolean })
      : prepareIncomingDraft(draft)
    if (!alreadyStored && localeWasPublished) {
      prepared.slug = slug
      prepared.slugLinked = false
      prepared.addressWasTyped = addressWasTyped
    }
    if (prepared.refusalBase === undefined)
      prepared.refusalBase = localeRefusal(currentLocale)
    commitPreparedLocale(prepared)
  }

  // Called when a Translation Accept is pressed, before it saves the open tab.
  // After the server saves the target language's draft, `complete` reloads
  // that tab through the History remount and opens it. Text typed after the
  // press is kept, dirty, on its old base (see the pending-restore effect);
  // other tabs keep their unsaved buffers.
  function beginSavedLanguage(locale: Locale) {
    // Module-level clock, as in captureRestoreReconciliation.
    const restoreStartedAt = currentTimestamp()
    return {
      complete(draftGeneration: number) {
        // A language switch does not cancel the reload; only leaving the page.
        if (!isEditorPageMounted()) return
        onHistoryRestored({
          pageId: page._id,
          locale,
          draftGeneration,
          sharedDraftGeneration: publication.sharedDraftGeneration,
          restoreStartedAt,
          // Read now: the open tab's save may have moved this baseline.
          saveBase: captureSaveBase(locale),
          requestedEditorLocale: locale,
        })
        router.refresh()
      },
    }
  }

  function hasUnsavedTranslationTarget(locale: Locale) {
    const draft = getLocaleEditorContentForTransfer(locale).draft
    if (!draft) return false
    // Only this language's edits conflict. Shared edits are saved by
    // ensureSaved before Accept, and never authorize replacing this body.
    const baseline = JSON.parse(captureSaveBase(locale).snapshot)
    return hasUnsavedLocaleDraft(locale, { ...baseline, ...draft })
  }

  function renderWithTranslation(
    writing: AdminAiWritingPageEditorHostResult | null
  ) {
    const TranslationSlot = ADMIN_AI_TRANSLATION_BROWSER_BINDING
    // Read before the block-body check: when every type has a block body
    // (a starter with Page only), the other branch narrows `page` to never.
    const storedCurrentContent = page.content?.[currentLocale]
    return TranslationSlot && aiTranslationRouteData !== undefined ? (
      <TranslationSlot
        routeData={aiTranslationRouteData}
        page={page}
        currentLocale={currentLocale}
        otherLocales={otherLocales}
        fieldSource={fieldSource}
        getLocaleSummary={getRenderLocaleSummary}
        canTranslateCurrentLocale={
          hasBlockBody(page)
            ? blocks.length === 0
            : !currentSummary.hasAny && storedCurrentContent === undefined
        }
        hasUnsavedTranslationTarget={hasUnsavedTranslationTarget}
        getActiveLocale={() => activeLocaleRef.current}
        ensureSaved={ensureSaved}
        prepareTransfer={prepareParticipantTransfer}
        closeTransfer={() => setShowPushOut(false)}
        readSourceContent={readTranslationSourceContent}
        storeDraft={storeTranslationDraft}
        applyActiveDraft={applyActiveTranslationDraft}
        beginSavedLanguage={beginSavedLanguage}
      >
        {(translation) => renderEditor(writing, translation)}
      </TranslationSlot>
    ) : (
      renderEditor(writing, null)
    )
  }

  const WritingSlot = ADMIN_AI_WRITING_BROWSER_BINDING?.PageEditorSlot
  return WritingSlot && aiWritingRouteData !== undefined ? (
    <WritingSlot
      routeData={aiWritingRouteData}
      page={page}
      locale={currentLocale}
      ensureSaved={ensureSaved}
      blocks={blocks}
      title={title}
      setMetaTitle={setMetaTitle}
      setMetaDescription={setMetaDescription}
      setActivePanel={setActivePanel}
    >
      {renderWithTranslation}
    </WritingSlot>
  ) : (
    renderWithTranslation(null)
  )
}
