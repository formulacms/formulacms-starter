import { readBlock } from "@/convex/lib/blocks/identity"
import { editorDescriptorComparisonForm } from "@/lib/rich-text/editor-comparison"
import { removedTitleLinksValidator } from "@/convex/lib/richtext/write"
import {
  prepareBlockTitles,
  mergeTitleReports,
} from "@/lib/rich-text/title-write"
import type { Id } from "@/convex/_generated/dataModel"
import { validate } from "convex-helpers/validators"
import { contentTypeDefs } from "@/convex/lib/contentTypes"
import { blockValidator, type Primitive } from "@/convex/lib/blocks"
import { hasValidBlockOccurrencePresentation } from "@/convex/lib/blocks/occurrencePresentation"
import {
  validateFieldMapRichText,
  validateBlocksRichText,
  validateUniqueBlockIds,
  convertBlockFields,
} from "@/convex/lib/blocks/validate"
import { currentBlock, same } from "@/convex/lib/blocks/keptFields"
import type { Locale } from "@/lib/i18n/config"
import type { RecoveryBase } from "./publication-base"
import type { PageEditorRecoveryDraft } from "./types"
import {
  SYSTEM_OWNED_LOCALIZED_FIELDS,
  SYSTEM_OWNED_SHARED_FIELDS,
} from "./system-owned-fields"
import { blockDefs, readBlockDefinition, type Block } from "@/convex/lib/blocks"

export function snapshotForDraft(
  draft: Omit<PageEditorRecoveryDraft, "base" | "locale" | "savedAt">
): string {
  return JSON.stringify({
    title: draft.title,
    slug: draft.slug,
    pageType: draft.pageType,
    parentId: draft.parentId,
    metaTitle: draft.metaTitle,
    metaDescription: draft.metaDescription,
    blocks: draft.blocks,
    seoNoIndex: draft.seoNoIndex,
    seoNoFollow: draft.seoNoFollow,
    seoOgTitle: draft.seoOgTitle,
    seoOgDescription: draft.seoOgDescription,
    seoOgImage: draft.seoOgImage,
    // Descriptor-generic bags participate in unsaved-change
    // detection so editing author roleTitle/bio flips the Save button.
    sharedFieldValues: draft.sharedFieldValues,
    localizedFieldValues: draft.localizedFieldValues,
    copiedLanguageValues: draft.copiedLanguageValues,
  })
}

function fieldMapComparisonForm(
  fields: Record<string, Primitive> | undefined,
  values: unknown,
  blockType: string
): unknown {
  if (!fields || !isRecord(values)) return values
  const next: Record<string, unknown> = { ...values }
  for (const [key, def] of Object.entries(fields))
    if (key in values)
      next[key] = editorDescriptorComparisonForm(def, values[key], {
        blockType,
        fieldPath: key,
      })
  return next
}

function blockComparisonForm(block: unknown): unknown {
  if (!isRecord(block)) return block
  const read = readBlock(block as Block)
  const def = readBlockDefinition(read.type)
  if (!def) return block
  const address = (fieldPath: string) => ({ blockType: read.type, fieldPath })
  return {
    ...block,
    primary: editorDescriptorComparisonForm(
      def.primary,
      read.primary,
      address("primary")
    ),
    ...(def.items !== undefined && "items" in read
      ? {
          items: editorDescriptorComparisonForm(
            def.items,
            read.items,
            address("items")
          ),
        }
      : {}),
  }
}

const comparisonCache = new Map<string, string>()

/**
 * The unsaved-state key of a snapshot. A rich text value compares by what the
 * owner sees, not by its bytes: an editor re-encodes a stored document (a
 * title's heading root becomes a paragraph, key order changes), so typing then
 * undoing must compare equal to the saved value. Snapshots stay the raw data.
 */
function comparisonKey(snapshot: string): string {
  const cached = comparisonCache.get(snapshot)
  if (cached !== undefined) return cached
  let key = snapshot
  try {
    const draft = JSON.parse(snapshot) as Record<string, unknown>
    const type = contentTypeDefs[draft.pageType as keyof typeof contentTypeDefs]
    key = JSON.stringify({
      ...draft,
      blocks: Array.isArray(draft.blocks)
        ? draft.blocks.map(blockComparisonForm)
        : draft.blocks,
      sharedFieldValues: fieldMapComparisonForm(
        type?.sharedFields,
        draft.sharedFieldValues,
        "page"
      ),
      localizedFieldValues: fieldMapComparisonForm(
        type?.localizedFields,
        draft.localizedFieldValues,
        "page"
      ),
    })
  } catch {
    // Not a snapshot: compare its bytes.
  }
  // The saved baseline and the live draft are the hot entries.
  if (comparisonCache.size >= 8) comparisonCache.clear()
  comparisonCache.set(snapshot, key)
  return key
}

/** True when two draft snapshots hold the same content for the owner. */
export function sameDraftSnapshot(a: string, b: string): boolean {
  return a === b || comparisonKey(a) === comparisonKey(b)
}

/**
 * Recovery-payload schema version.
 *
 * v1 (pre-C8) — flat top-level bag: title/slug/pageType/authorId/tags/…
 * v2 (C8+)   — same bag PLUS `sharedFieldValues` + `localizedFieldValues`
 *   for descriptor-generic fields (author roleTitle/bio, and every future
 *   descriptor field the generic Content panel renders).
 * v3 (C10 task 14) — `authorId: Id<"pages"> | null` → `authorIds:
 *   Id<"pages">[]` (multi-author byline). A v2 payload's `authorId` field
 *   doesn't match the new shape at all, so it must be refused rather than
 *   coerced.
 *   2026-12-02: the post byline and tags left with the post type; a v3
 *   payload that still carries `authorIds` / `tags` is read and those keys
 *   are ignored.
 *
 * Bumping the version + refusing to read an older payload is safer than
 * best-effort shape migration: an old payload silently missing/mismatching
 * a new field would restore an editor state that never contained it,
 * silently clearing whatever was in storage on the next save. The "lost
 * draft" cost is bounded — old-version payloads only exist for pages
 * abandoned mid-edit *and* opened again after this deploy.
 */
// Additive save-base metadata keeps pre-base v3 drafts readable.
export const RECOVERY_SCHEMA_VERSION = 3

// An explicit live-buffer write has not been acknowledged by Save. A server
// timestamp (including another language's Save) cannot settle that copy.
type StoredRecoveryDraft = PageEditorRecoveryDraft & { unacknowledged?: true }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasRecoveryShape(value: unknown): value is StoredRecoveryDraft {
  if (!isRecord(value)) return false
  const strings = [
    "locale",
    "title",
    "slug",
    "pageType",
    "parentId",
    "metaTitle",
    "metaDescription",
    "seoOgTitle",
    "seoOgDescription",
    "seoOgImage",
  ]
  return (
    strings.every((key) => typeof value[key] === "string") &&
    ["seoNoIndex", "seoNoFollow"].every(
      (key) => typeof value[key] === "boolean"
    ) &&
    (value.removedTitleLinks === undefined ||
      validate(removedTitleLinksValidator, value.removedTitleLinks)) &&
    (value.unacknowledged === undefined || value.unacknowledged === true) &&
    Array.isArray(value.blocks) &&
    isRecord(value.sharedFieldValues) &&
    isRecord(value.localizedFieldValues)
  )
}

/** A recovered buffer may outlive the renderer/descriptor that created it. */
export function isCurrentSourceRecovery(
  draft: PageEditorRecoveryDraft,
  pageType: PageEditorRecoveryDraft["pageType"],
  locale: Locale
): boolean {
  if (
    !hasRecoveryShape(draft) ||
    Boolean(draft.inlineConflicts?.length) ||
    draft.pageType !== pageType ||
    draft.locale !== locale
  )
    return false
  const descriptor = contentTypeDefs[pageType]
  if (!descriptor) return false
  function validBag(
    fields: Record<string, Primitive>,
    values: Record<string, unknown>,
    owned: ReadonlySet<string>
  ) {
    const editable = Object.fromEntries(
      Object.entries(fields).filter(([key]) => !owned.has(key))
    )
    // An empty field that the type no longer has holds nothing to lose.
    if (Object.keys(values).some((key) => !(key in editable) && values[key] !== undefined)) return false
    return Object.entries(editable).every(([key, field]) =>
      validate(field.validator, values[key])
    )
  }
  try {
    if (!draft.blocks.every(hasValidBlockOccurrencePresentation)) return false
    if (!draft.blocks.every((block) => validate(blockValidator, block)))
      return false
    if (
      !validBag(
        descriptor.sharedFields,
        draft.sharedFieldValues,
        SYSTEM_OWNED_SHARED_FIELDS
      ) ||
      !validBag(
        descriptor.localizedFields,
        draft.localizedFieldValues,
        // Heading has a dedicated control, but stays in the localized draft
        // bag so recovery retains its rich marks (as descriptor-values does).
        new Set([...SYSTEM_OWNED_LOCALIZED_FIELDS].filter((key) => key !== "heading"))
      )
    )
      return false
    validateUniqueBlockIds(draft.blocks)
    validateBlocksRichText(draft.blocks, "legacy")
    validateFieldMapRichText(
      descriptor.sharedFields,
      draft.sharedFieldValues,
      "legacy"
    )
    validateFieldMapRichText(
      descriptor.localizedFields,
      draft.localizedFieldValues,
      "legacy"
    )
    return true
  } catch {
    return false
  }
}

/** The -1 refusal token is valid metadata after another refused save. */
export function parseRecoveryBase(value: unknown): RecoveryBase | undefined {
  if (!isRecord(value)) return undefined
  if (
    !["draftGeneration", "sharedDraftGeneration", "lifecycleGeneration"].every(
      (key) => Number.isSafeInteger(value[key]) && (value[key] as number) >= -1
    )
  )
    return undefined
  return {
    draftGeneration: value.draftGeneration as number,
    sharedDraftGeneration: value.sharedDraftGeneration as number,
    lifecycleGeneration: value.lifecycleGeneration as number,
  }
}

/** The single currentness decision. Missing/cross-authority bases are unsafe. */
export function isRecoveryBaseCurrent(
  recorded: unknown,
  held: RecoveryBase | null
): boolean {
  const base = parseRecoveryBase(recorded)
  return (
    !!base &&
    !!held &&
    base.draftGeneration === held.draftGeneration &&
    base.sharedDraftGeneration === held.sharedDraftGeneration &&
    base.lifecycleGeneration === held.lifecycleGeneration
  )
}

export type RecoveryDraftWrite = Omit<StoredRecoveryDraft, "base"> & {
  base: RecoveryBase | null
}

export function recoveryKey(pageId: Id<"pages">, locale: Locale): string {
  return `nextcms:page-editor:${pageId}:recovery:${locale}`
}

/** Single offers retain their original encoding; multiple offers keep raw bytes. */
function retainedRecoveryBytes(pageId: Id<"pages">, locale: Locale): string[] {
  const raw = window.sessionStorage.getItem(`${recoveryKey(pageId, locale)}:retained`)
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) return [raw]
  if (!parsed.every((entry): entry is string => typeof entry === "string"))
    throw new Error("Invalid retained recovery")
  return parsed
}

function encodeRetainedRecovery(bytes: string[]): string {
  return bytes.length === 1 ? bytes[0] : JSON.stringify(bytes)
}

/**
 * JSON drops a key that holds `undefined`, which is what an emptied optional
 * field holds. It is stored as `null`, so that it stays apart from a field that
 * the draft does not have: that one may never have been loaded, and Save must
 * not delete it.
 */
function withRemovedStored(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === undefined ? null : value]))
}
function withRemovedRead(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === null ? undefined : value]))
}

function parseRecoveryDraft(raw: string, locale: Locale): StoredRecoveryDraft | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!hasRecoveryShape(parsed)) return null
    if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt))
      return null
    if (parsed.version !== RECOVERY_SCHEMA_VERSION) return null
    if (parsed.locale !== locale) return null
    // Keep an unreadable buffer available for explicit recovery refusal/copy.
    // Never replace failed conversion with an empty document or drop its bytes.
    let adopted = {
      value: parsed.blocks,
      reports: parsed.removedTitleLinks ?? [],
    }
    try {
      const titles = prepareBlockTitles(
        parsed.blocks,
        locale,
        parsed.removedTitleLinks
      )
      let reports = titles.reports
      const value = titles.value.map((block) => {
        if (
          !block ||
          typeof block !== "object" ||
          !(readBlock(block).type in blockDefs)
        )
          return block
        const converted = convertBlockFields(block as Block)
        reports = mergeTitleReports(
          reports,
          converted.reports
            .filter((report) => report.removedLinks.length > 0)
            .map((report) => ({
              locale,
              blockId: readBlock(block).id,
              fieldPath: report.fieldPath,
              removedLinks: report.removedLinks,
            }))
        )
        // The fields of today, so that Restore and Save work after an update.
        // An unchanged block keeps its bytes: an offer is found by them.
        const current = currentBlock(converted.value, readBlockDefinition, locale) as Block
        return same(current, block) ? converted.value : current
      })
      adopted = { value, reports }
    } catch {
      // Keep the entire original buffer. A partial conversion would erase
      // diagnostics needed by a later retry; failed adoption never permits a write.
    }
    return {
      ...parsed,
      base: parsed.base === null ? null : parseRecoveryBase(parsed.base),
      blocks: adopted.value,
      sharedFieldValues: withRemovedRead(parsed.sharedFieldValues),
      localizedFieldValues: withRemovedRead(parsed.localizedFieldValues),
      ...(adopted.reports.length ? { removedTitleLinks: adopted.reports } : {}),
    }
  } catch {
    return null
  }
}

export function readRecoveryDraft(
  pageId: Id<"pages">,
  locale: Locale,
  retained = false
): StoredRecoveryDraft | null {
  if (typeof window === "undefined") return null
  try {
    // sessionStorage survives reloads in this tab without crossing locale scopes.
    if (retained) {
      const raw = retainedRecoveryBytes(pageId, locale)[0]
      return raw ? parseRecoveryDraft(raw, locale) : null
    }
    const key = recoveryKey(pageId, locale)
    const legacyKey = `nextcms:page-editor:${pageId}:recovery`
    const stored = window.sessionStorage.getItem(key)
    const raw = stored ?? window.localStorage.getItem(legacyKey)
    if (!raw) return null
    const draft = parseRecoveryDraft(raw, locale)
    if (!draft) return null
    // Adopt a matching legacy draft once; retained offers never use the fallback.
    if (stored === null) {
      window.sessionStorage.setItem(key, raw)
      window.localStorage.removeItem(legacyKey)
    }
    return draft
  } catch {
    return null
  }
}

/** Offer identity includes its original timestamp, base and conflict metadata. */
export function sameRecoveryDraft(
  left: PageEditorRecoveryDraft | null,
  right: PageEditorRecoveryDraft | null
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Secure the original bytes before the working slot can be replaced. */
export function retainRecoveryDraft(
  pageId: Id<"pages">,
  locale: Locale,
  offer: PageEditorRecoveryDraft
): boolean {
  if (typeof window === "undefined") return false
  try {
    const bytes = retainedRecoveryBytes(pageId, locale)
    const retained = bytes.map(raw => parseRecoveryDraft(raw, locale))
    // Never replace an unreadable copy or manufacture a new offer identity.
    if (retained.some(draft => draft === null)) return false
    if (retained.some(draft => sameRecoveryDraft(draft, offer))) return true
    if (!sameRecoveryDraft(readRecoveryDraft(pageId, locale), offer)) return false
    const key = recoveryKey(pageId, locale)
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return false
    // Reload may have exposed working C ahead of B. Both stay unanswered;
    // retaining C must leave room for latest live D in the working slot.
    const encoded = encodeRetainedRecovery([raw, ...bytes])
    window.sessionStorage.setItem(`${key}:retained`, encoded)
    return window.sessionStorage.getItem(`${key}:retained`) === encoded
  } catch {
    return false
  }
}

/** Only an explicit choice consumes an unresolved offer, in its own slots. */
export function consumeRecoveryDraft(
  pageId: Id<"pages">,
  locale: Locale,
  offer: PageEditorRecoveryDraft
): void {
  if (typeof window === "undefined") return
  try {
    const key = recoveryKey(pageId, locale)
    // Consume the chosen working copy before inspecting another entry. A
    // damaged companion must not undo an explicit Restore or Discard.
    if (sameRecoveryDraft(readRecoveryDraft(pageId, locale), offer))
      window.sessionStorage.removeItem(key)
    const bytes = retainedRecoveryBytes(pageId, locale)
    const remaining = bytes.filter(raw =>
      !sameRecoveryDraft(parseRecoveryDraft(raw, locale), offer)
    )
    if (remaining.length !== bytes.length) {
      if (remaining.length)
        window.sessionStorage.setItem(`${key}:retained`, encodeRetainedRecovery(remaining))
      else window.sessionStorage.removeItem(`${key}:retained`)
    }
  } catch {
    // An unavailable store must not interrupt the explicit editor action.
  }
}

/** Matching content can still carry a refusal the owner must resolve. */
export function readPendingRecoveryDraft(
  pageId: Id<"pages">,
  locale: Locale,
  savedSnapshot: string,
  updatedAt: number,
  savedBase: RecoveryBase | null = null,
  savePending = false
): PageEditorRecoveryDraft | null {
  const recovered = readRecoveryDraft(pageId, locale)
  const retained = readRecoveryDraft(pageId, locale, true)
  if (!recovered) return retained
  const hasRefusal =
    recovered.base?.lifecycleGeneration === -1 ||
    (savedBase !== null && !isRecoveryBaseCurrent(recovered.base, savedBase))
  // Keep the legacy timestamp filter for unmarked copies. Our live working
  // copy is retired by its own acknowledgement, never a page-wide clock.
  // An in-flight payload is not yet acknowledged, so its working copy remains
  // eligible even when equal. Equality otherwise drops redundant current-base
  // content; unresolved refusals and inline conflicts remain actionable.
  return !sameRecoveryDraft(recovered, retained) &&
    (recovered.unacknowledged === true || recovered.savedAt > updatedAt) &&
    ((savePending && recovered.unacknowledged === true) ||
      hasRefusal ||
      recovered.inlineConflicts?.length ||
      !sameDraftSnapshot(snapshotForDraft(recovered), savedSnapshot))
    ? recovered
    : retained
}

export function writeRecoveryDraft(
  pageId: Id<"pages">,
  draft: RecoveryDraftWrite
): void {
  if (typeof window === "undefined") return
  const payload = {
    ...draft,
    sharedFieldValues: withRemovedStored(draft.sharedFieldValues),
    localizedFieldValues: withRemovedStored(draft.localizedFieldValues),
    version: RECOVERY_SCHEMA_VERSION,
  }
  try {
    window.sessionStorage.setItem(
      recoveryKey(pageId, draft.locale),
      JSON.stringify(payload)
    )
  } catch {
    // Disabled/quota-limited storage must not interrupt ordinary editing.
  }
}

export function clearRecoveryDraft(pageId: Id<"pages">, locale: Locale): void {
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.removeItem(recoveryKey(pageId, locale))
  } catch {
    // Recovery storage is optional; saving remains available.
  }
}

/** Record a freshly captured editor buffer before its document is replaced. */
export function writeCapturedRecoveryDraft(
  pageId: Id<"pages">,
  draft: Omit<RecoveryDraftWrite, "savedAt">
): PageEditorRecoveryDraft {
  const captured = { ...draft, savedAt: Date.now(), unacknowledged: true as const }
  writeRecoveryDraft(pageId, captured)
  return captured
}
