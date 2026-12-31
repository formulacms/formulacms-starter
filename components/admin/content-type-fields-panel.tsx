"use client"

import { adminFieldMetadata } from "@/lib/i18n/admin-metadata"

import { useId, type ReactNode } from "react"
import { Check, Pin, Star } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import {
  FieldsEditor,
  FieldLocaleActions,
  type FieldGenerate,
  type FieldTranslate,
} from "./fields/field-editor"
import { RequiredMark } from "./fields/required-mark"
import type { Primitive } from "@/convex/lib/blocks"
import type { AdminContentType } from "@/lib/admin/content-types"
import {
  adminContentTypeLocalizedFields,
  adminContentTypeSharedFields,
} from "@/lib/admin/content-types"
import type { DescriptorFieldMap } from "@/convex/lib/contentTypes"
import {
  SYSTEM_OWNED_LOCALIZED_FIELDS,
  SYSTEM_OWNED_SHARED_FIELDS,
  filterOwnedFields,
} from "./page-editor/lib/system-owned-fields"

/**
 * Descriptor-generic Content panel.
 *
 * The descriptor's `sharedFields` come first, then its `localizedFields`, both
 * minus the keys that a system panel owns (title/metaTitle/metaDescription).
 * No heading stands above either part. On a site with several languages one
 * short line under each shared field says that it is the same in every
 * language; with one language there is no such line (owner, 2026-12-30).
 *
 * Short shared text fields become inline chips and plain booleans become
 * toggle-pills in one row (2026-07-17 density redesign, prototype variant C).
 * It is a presentation-only change: the chip still carries the field's AI
 * Write/Refine/Translate affordances, and any other shared field (rich text,
 * image, list, relation, multiline text, a boolean carrying a `description`)
 * falls back to the full-width {@link FieldsEditor} widget below the row.
 *
 * The block zone is composed by the host (page-editor `content-panel.tsx`)
 * and appears below this panel when `descriptor.capabilities.blockBody`
 * is true — this component is deliberately block-agnostic so the pure-form
 * path used by C10's non-block descriptors (testimonial, faq-item) drops
 * cleanly out of the same seam.
 *
 * Two callers wire the same `sharedFieldValues` / `localizedFieldValues`
 * bags into `use-page-save`'s snapshot + recovery draft (Phase 3), so a
 * descriptor field edit trips the "Unsaved" indicator and survives a
 * refresh crash.
 *
 * `descriptorOverride` exists solely for component tests — production
 * callers pass `contentType` and the panel reads from the admin facade.
 * Tests pass `descriptorOverride` with a mock `blockBody:false` capability
 * to exercise the pure-form assertion the plan calls out (no shipped
 * descriptor has `blockBody:false` today).
 */
export type ContentTypeFieldsPanelProps = {
  contentType: AdminContentType
  sharedValues: Record<string, unknown>
  localizedValues: Record<string, unknown>
  onSharedChange(next: Record<string, unknown>): void
  onLocalizedChange(next: Record<string, unknown>): void
  currentLocale: string
  /** The site has more than one enabled language: say which fields are shared. */
  multipleLanguages?: boolean
  /** Source-locale shared/localized bags, for per-field AI translate pulls. */
  sourceSharedValues?: Record<string, unknown>
  sourceLocalizedValues?: Record<string, unknown>
  translate?: FieldTranslate
  generate?: FieldGenerate
  /** RTL flag for content inputs; admin chrome stays LTR. Default `"ltr"`. */
  dir?: "ltr" | "rtl"
  /** Test-only descriptor injection; production callers omit this. */
  descriptorOverride?: {
    sharedFields: DescriptorFieldMap
    localizedFields: DescriptorFieldMap
  }
}

export function ContentTypeFieldsPanel({
  contentType,
  sharedValues,
  localizedValues,
  onSharedChange,
  onLocalizedChange,
  currentLocale,
  multipleLanguages = false,
  sourceSharedValues,
  sourceLocalizedValues,
  translate,
  generate,
  dir = "ltr",
  descriptorOverride,
}: ContentTypeFieldsPanelProps) {
  const rawShared: DescriptorFieldMap =
    descriptorOverride?.sharedFields ??
    adminContentTypeSharedFields(contentType.type)
  const rawLocalized: DescriptorFieldMap =
    descriptorOverride?.localizedFields ??
    adminContentTypeLocalizedFields(contentType.type)
  const shared = filterOwnedFields(rawShared, SYSTEM_OWNED_SHARED_FIELDS)
  const localized = filterOwnedFields(
    rawLocalized,
    SYSTEM_OWNED_LOCALIZED_FIELDS
  )

  const hasShared = Object.keys(shared).length > 0
  const hasLocalized = Object.keys(localized).length > 0

  if (!hasShared && !hasLocalized) return null

  return (
    <div className="space-y-4">
      {hasShared && (
        <SharedFieldsToolbar
          fields={shared}
          values={sharedValues}
          onChange={onSharedChange}
          sourceValues={sourceSharedValues}
          translate={translate}
          generate={generate}
          locale={currentLocale}
          multipleLanguages={multipleLanguages}
        />
      )}

      {hasLocalized && (
        <FieldsEditor
          fields={localized}
          value={localizedValues}
          onChange={onLocalizedChange}
          basePath={`localized.${currentLocale}`}
          locale={currentLocale}
          sourceValues={sourceLocalizedValues}
          translate={translate}
          generate={generate}
          dir={dir}
        />
      )}
    </div>
  )
}

/**
 * The shared fields, the short ones as a compact chip toolbar.
 *
 * Splits the descriptor's shared fields into three lanes:
 * - plain booleans → {@link BooleanPill} (single-line toggle, no double label)
 * - single-line text → {@link TextFieldChip} (inline input + AI actions)
 * - everything else → full-width {@link FieldsEditor} below the toolbar
 *
 * Both the toolbar controls and the fallback editor write through the same
 * `onChange(fullBag)` contract by spreading the current `values`, so edits in
 * either lane never clobber the other's keys.
 */
function SharedFieldsToolbar({
  fields,
  values,
  onChange,
  sourceValues,
  translate,
  generate,
  locale,
  multipleLanguages,
}: {
  fields: DescriptorFieldMap
  values: Record<string, unknown>
  onChange(next: Record<string, unknown>): void
  sourceValues?: Record<string, unknown>
  translate?: FieldTranslate
  generate?: FieldGenerate
  locale: string
  multipleLanguages: boolean
}) {
  const t = useTranslations("editor.contentFields")
  const tSeo = useTranslations("editor.seo")
  const tMetadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const entries = Object.entries(fields) as [string, Primitive][]
  const chips = entries.filter(([, def]) => isTextChip(def))
  const pills = entries.filter(([, def]) => isBooleanPill(def))
  const rest = entries.filter(
    ([, def]) => !isTextChip(def) && !isBooleanPill(def)
  )
  const hasToolbar = chips.length + pills.length > 0
  const restFields = Object.fromEntries(rest) as DescriptorFieldMap

  const set = (key: string, value: unknown) =>
    onChange({ ...values, [key]: value })
  const note = multipleLanguages
    ? (def: Primitive) =>
        def.kind === "date" || def.kind === "datetime"
          ? t("sameDateEverywhere")
          : tSeo("sameEverywhere")
    : undefined

  return (
    <div className="space-y-3">
      {hasToolbar && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2">
          {chips.map(([key, def]) => (
            <WithNote key={key} note={note?.(def)}>
              {(noteId) => (
                <TextFieldChip
                  fieldPath={`shared.${key}`}
                  label={adminFieldMetadata(def, key, tMetadata, adminLocale).label}
                  def={adminFieldMetadata(def, key, tMetadata, adminLocale).def}
                  value={values[key]}
                  sourceValue={sourceValueFor(sourceValues, key)}
                  translate={translate}
                  generate={generate}
                  locale={locale}
                  noteId={noteId}
                  onChange={(v) => set(key, v)}
                />
              )}
            </WithNote>
          ))}
          {pills.map(([key, def]) => (
            <WithNote key={key} note={note?.(def)}>
              {(noteId) => (
                <BooleanPill
                  fieldKey={key}
                  label={adminFieldMetadata(def, key, tMetadata, adminLocale).label}
                  def={adminFieldMetadata(def, key, tMetadata, adminLocale).def}
                  value={values[key]}
                  noteId={noteId}
                  onChange={(v) => set(key, v)}
                />
              )}
            </WithNote>
          ))}
        </div>
      )}

      {rest.length > 0 && (
        <FieldsEditor
          fields={restFields}
          value={values}
          onChange={onChange}
          basePath="shared"
          locale={locale}
          sourceValues={sourceValues}
          translate={translate}
          generate={generate}
          fieldNote={note}
        />
      )}
    </div>
  )
}

/** A chip or pill with its line under it; without a line it stands alone. */
function WithNote({
  note,
  children,
}: {
  note?: string
  children(noteId?: string): ReactNode
}) {
  const id = useId()
  if (!note) return children()
  return (
    <div className="space-y-1">
      {children(id)}
      <p id={id} className="px-3 text-xs text-muted-foreground">
        {note}
      </p>
    </div>
  )
}

/** Single-line text field as a toolbar chip, keeping its AI action row. */
function TextFieldChip({
  fieldPath,
  label,
  def,
  value,
  sourceValue,
  translate,
  generate,
  locale,
  noteId,
  onChange,
}: {
  fieldPath: string
  label: string
  def: Primitive
  value: unknown
  sourceValue?: string
  translate?: FieldTranslate
  generate?: FieldGenerate
  /** The language being edited; a late AI answer is dropped if it changes. */
  locale: string
  noteId?: string
  onChange(value: unknown): void
}) {
  const t = useTranslations("editor.contentFields")
  const cfg = def.config as { placeholder?: string; maxLength?: number }
  const str = (value as string) ?? ""
  const optional = isOptional(def)
  const set = (s: string) => onChange(optional ? s || undefined : s)
  return (
    <div data-block-field-path={fieldPath} className="inline-flex items-center gap-2 rounded-full border bg-background py-1 pr-2.5 pl-3 text-sm">
      <span className="shrink-0 text-muted-foreground">
        {label}
        {!optional && <RequiredMark />}
      </span>
      <input
        type="text"
        value={str}
        onChange={(e) => set(e.target.value)}
        placeholder={cfg.placeholder ?? t("addPlaceholder")}
        maxLength={cfg.maxLength}
        aria-label={label}
        aria-required={!optional || undefined}
        aria-describedby={noteId}
        size={Math.max(6, str.length || 6)}
        className="min-w-20 rounded-full bg-transparent px-1.5 py-0.5 focus:ring-1 focus:ring-ring focus:outline-none"
      />
      <FieldLocaleActions
        label={label}
        sourceValue={sourceValue}
        currentValue={str}
        kind="text"
        translate={translate}
        generate={generate}
        onResult={set}
        locale={locale}
      />
    </div>
  )
}

/** Plain boolean as a single-line toggle-pill (filled = on). */
function BooleanPill({
  fieldKey,
  label,
  def,
  value,
  noteId,
  onChange,
}: {
  fieldKey: string
  label: string
  def: Primitive
  value: unknown
  noteId?: string
  onChange(value: boolean): void
}) {
  const cfg = def.config as { label?: string; default?: boolean }
  const checked = typeof value === "boolean" ? value : (cfg.default ?? false)
  const text = cfg.label ?? label
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={noteId}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ${
        checked
          ? "border-foreground bg-foreground text-background"
          : "border-border bg-background text-muted-foreground hover:text-foreground"
      }`}
    >
      <PillIcon fieldKey={fieldKey} filled={checked} />
      {text}
    </button>
  )
}

/** A boolean becomes a pill only when it carries no `description` — a described
 *  boolean keeps its full widget so the explanatory copy isn't lost. */
function isBooleanPill(def: Primitive): boolean {
  if (def.kind !== "boolean") return false
  return !(def.config as { description?: string }).description
}

/** Single-line text (not multiline) is chip-eligible. */
function isTextChip(def: Primitive): boolean {
  return (
    def.kind === "text" &&
    (def.config as { multiline?: boolean }).multiline !== true
  )
}

function isOptional(def: Primitive): boolean {
  return (def.validator as { isOptional?: string }).isOptional === "optional"
}

/** Decorative pill icon inferred from the field's intent; falls back to a
 *  check. aria-hidden — the pill's text label carries the meaning. `filled`
 *  applies only to the star/pin (a filled checkmark reads oddly). */
function PillIcon({ fieldKey, filled }: { fieldKey: string; filled: boolean }) {
  const k = fieldKey.toLowerCase()
  const className = `size-3.5 ${filled ? "fill-current" : ""}`
  if (k.includes("feature")) return <Star aria-hidden className={className} />
  if (
    k.includes("promote") ||
    k.includes("pin") ||
    k.includes("sticky") ||
    k.includes("front")
  )
    return <Pin aria-hidden className={className} />
  return <Check aria-hidden className="size-3.5" />
}

function sourceValueFor(
  bag: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const v = bag?.[key]
  return typeof v === "string" ? v : undefined
}
