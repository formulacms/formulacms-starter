"use client"

import { adminFieldMetadata } from "@/lib/i18n/admin-metadata"
import { markStructuralListOperation } from "@/lib/editor-structure"

import dynamic from "next/dynamic"
import { useQuery } from "convex/react"
import { useResilientQuery } from "@/components/admin/use-resilient-query"
import { api } from "@/convex/_generated/api"
import { isConsentSentence, isRemovedValue, isUploadedIconValue, REMOVED_ICON } from "@/convex/lib/blocks/primitives"
import { createContext, use, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "@/lib/toast"
import {
  FileDown,
  GripVertical,
  Loader2,
  PencilLine,
  Plus,
  Sparkles,
  Table2,
  Trash2,
  Wand2,
} from "lucide-react"
import type {
  Primitive,
  CMSLinkField,
  ImageField,
  Block,
} from "@/convex/lib/blocks"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { isOptionalField, isRequiredField } from "@/convex/lib/blocks/requiredFields"
import type { RichTextProfile } from "@/convex/lib/richtext/profiles"
import { buildFieldDoc } from "@/convex/lib/richtext/build"
import {
  readFieldText,
  transitionForField,
} from "@/convex/lib/richtext/transitions"
import {
  resolveFieldContract,
  type FieldAddress,
  type FieldContract,
  type HeadingRole,
} from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { siteClock, siteDateMoment } from "@/lib/i18n/site-date"
import { EntryTagsField } from "../entry-tags-field"
import { ImageFieldEditor } from "./image-field-editor"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"
import { LinkPagePicker } from "./link-page-picker"
import { MediaPicker } from "../media-picker"
import { SystemIconPickerDialog } from "./system-icon-picker-dialog"
import { ButtonsEditor } from "./buttons-editor"
import { MoveArrows, useMoveArrowFocus } from "./move-arrows"
import { isButtonDefinition } from "@/lib/blocks/authoring/field-coverage"
import type { ButtonField } from "@/convex/lib/blocks"
import { BlockImage, BlockIcon } from "@/components/blocks/render-helpers"
import { Button } from "@/components/ui/button"
import { findPickerIcon, pickerIconLabel } from "@/lib/blocks/system-icon-search"
import { RelationPicker, type RelationValue } from "./relation-picker"
import type { PageType } from "@/convex/lib/pages/types"
import { useConfirm, usePrompt } from "@/components/providers/confirm-provider"
import { moveItem, useDragReorder } from "@/lib/use-drag-reorder"
import { listItemKeys } from "@/lib/blocks/keys"
import { isSiteRelativeAddress } from "@/lib/blocks/links"
import { fieldHasContent, inputClass } from "./field-utils"
import { RequiredMark } from "./required-mark"
import type { LeafEditorKind } from "./editable-kinds"
import { ListFillContext } from "./list-fill-context"

/**
 * Per-field AI translation (pull model). When the page has another locale with
 * content, `FieldTranslate` carries that source locale + a bound action so a
 * single field can be re-translated in isolation — pulling the source-locale
 * value, translating it, and writing the result back via the field's `onChange`.
 * Only text/richText fields render the affordance, and only when a non-empty
 * source value exists for that field (matching is resolved upstream by block
 * index + type; see block-editor.tsx).
 */
export interface FieldTranslate {
  sourceLocale: string
  /** False when whole-page/block brand translation is available locally but
   *  plain-field translation has no reachable Development or Production route. */
  supportsPlainText: boolean
  /** False when only plain-text translate is available (Development AI lane
   *  without Production AI) — rich-text fields then hide the affordance
   *  instead of rendering a button that can only fail. */
  supportsRichText: boolean
  run: (
    text: string,
    kind: "text" | "richText",
    address?: FieldAddress
  ) => Promise<string>
  /** Translate a whole source block, returning it with its text fields
   *  translated (structure/marks preserved). Drives the block-level toolbar.
   *  Absent when whole-block translate isn't available (Production AI off). */
  runBlock?: (block: Block) => Promise<Block>
}

/**
 * Per-field AI generation (push model — the editor supplies a brief, the agent
 * writes content for one field). Phase-1 tracer of the content writer agent
 * (ADR-013): proves gating + registry + UI on the cheapest surface before
 * block-level generation lands. The host (page-editor) supplies the action,
 * locale, and block-type context so callsites don't have to know about Convex.
 */
export interface FieldGenerate {
  /** Run a field-level generation. `profile` is required when `kind` is
   *  "richText"; the agent serializes its output as PM-JSON via buildPMDoc. */
  run: (
    brief: string,
    fieldLabel: string,
    kind: "text" | "richText",
    profile?: RichTextProfile,
    contract?: FieldContract,
    headingRole?: HeadingRole
  ) => Promise<string>
  /** Rewrite the current value following a steering instruction. Rich-text
   *  refinement walks the PM tree per text node — marks (bold/italic/link)
   *  and structure survive. */
  runRefine: (
    text: string,
    instruction: string,
    fieldLabel: string,
    kind: "text" | "richText"
  ) => Promise<string>
  /** Generate a whole block (one model call) and return the populated form.
   *  Drives the block-level "Write with AI" toolbar. The block's id and
   *  `enabled` are preserved by the caller; this returns only the editorial
   *  shape with structural fields at their schema defaults. */
  runBlock: (blockType: Block["type"], brief: string) => Promise<Block>
  /** False for a block type `runBlock` refuses (deeper than the writer's list
   *  levels): its "Write with AI" buttons are not offered. Absent: every type. */
  writesBlock?: (blockType: Block["type"]) => boolean
  /** Operator-curated picker entries the Write dialog renders as a dropdown
   *  above the brief input. Empty / undefined hides the picker. */
  writeBriefs?: ReadonlyArray<{ label: string; body: string }>
  /** Operator-curated picker entries the Refine dialog renders as chips above
   *  the instruction input. Empty / undefined hides the picker. */
  refinePresets?: ReadonlyArray<{ label: string; body: string }>
}

/**
 * Schema-driven field editors (ADR-0008, Phase C). A block's `primary` group is
 * a list of primitive descriptors; this walks them and renders one widget per
 * field, dispatched by `kind` and parameterized by the primitive's `config`.
 * That kills the per-block form duplication — adding/changing a field is now a
 * one-place edit in the block def, and the config drives the widget.
 *
 * Scope (avoid creep): only the leaf kinds that actually appear in block
 * groups are registered (text, richText, select, number, image). Button lists
 * keep their bespoke editor; other bounded group lists use `ListItemsEditor`.
 */

type RichTextEditorComponent =
  typeof import("../rich-text-editor").RichTextEditor
let loadedRichTextEditor: RichTextEditorComponent | null = null

/** Brings the text editor's code before the first field needs it. */
export async function loadRichTextEditor() {
  loadedRichTextEditor = (await import("../rich-text-editor")).RichTextEditor
}

// TipTap is client-only — never SSR it.
const LazyRichTextEditor = dynamic(
  () => import("../rich-text-editor").then((m) => m.RichTextEditor),
  {
    ssr: false,
    loading: () => (
      <div
        className="h-32 rounded-md border bg-muted/30"
        data-block-field-loading=""
      />
    ),
  }
)

/** Code that is there already is drawn directly: through `dynamic` its first
 * draw is a placeholder that React keeps for 300 ms. A field keeps the
 * way it started with, so its editor is never made anew. */
function RichTextEditor(props: ComponentProps<RichTextEditorComponent>) {
  const [Editor] = useState(() => loadedRichTextEditor ?? LazyRichTextEditor)
  return <Editor {...props} />
}

/** The id of the line that `FieldsEditor` shows under a field (`fieldNote`).
 *  A single control names it in its description, a field of parts on its group. */
const FieldNoteId = createContext<string | undefined>(undefined)

export function Field({
  label,
  action,
  fieldPath,
  required = false,
  children,
}: {
  label: string
  /** Optional control rendered to the right of the label (e.g. AI translate). */
  action?: React.ReactNode
  fieldPath?: string
  /** The block definition requires this field: the label shows the mark. */
  required?: boolean
  children: React.ReactNode | ((controlId: string, noteId?: string) => React.ReactNode)
}) {
  const noteId = use(FieldNoteId)
  const controlId = useId()
  const labelId = `${controlId}-label`
  return (
    <div className="space-y-1.5" data-block-field-path={fieldPath} role="group" aria-labelledby={labelId} aria-describedby={typeof children === "function" ? undefined : noteId}>
      <div className="flex min-h-5 items-center justify-between gap-2">
        <label id={labelId} htmlFor={typeof children === "function" ? controlId : undefined} className="block text-sm font-medium">{label}{required && <RequiredMark />}</label>
        {action}
      </div>
      {typeof children === "function" ? children(controlId, noteId) : children}
    </div>
  )
}

/**
 * Applies a late AI answer through the newest `onResult`, and only to the
 * field the owner asked about. `begin()` snapshots the editing language and
 * the field's own value right before the request; the returned `apply` drops
 * the answer with a toast when, by the time it arrives, the language changed,
 * the field's value changed, or the button unmounted. The latest-callback ref
 * is assigned in a layout effect (same pattern as `block-builder.tsx`), never
 * during render.
 */
function useLateFieldAnswer(
  locale: string,
  currentValue: string | undefined,
  onResult: (value: string) => void
) {
  const t = useTranslations("editor.fields")
  const latest = useRef<{
    locale: string
    currentValue: string | undefined
    onResult: (value: string) => void
  } | null>(null)
  useLayoutEffect(() => {
    latest.current = { locale, currentValue, onResult }
  })
  useLayoutEffect(
    () => () => {
      latest.current = null
    },
    []
  )
  return function begin() {
    const start = latest.current
    return function apply(answer: string) {
      const live = latest.current
      if (
        !start ||
        !live ||
        live.locale !== start.locale ||
        live.currentValue !== start.currentValue
      ) {
        toast.error(t("changedDuringAi"))
        return
      }
      live.onResult(answer)
    }
  }
}

/**
 * The "Translate" affordance shown at a field's label. Hidden only when the page
 * is monolingual (no `translate` source locale at all). When a source locale
 * exists but has no value for this field, the button shows *disabled* with an
 * explanatory tooltip — so every translatable field carries a consistent control
 * instead of the affordance blinking in and out per field.
 */
export function FieldTranslateButton({
  label,
  sourceValue,
  currentValue,
  kind,
  translate,
  onResult,
  address,
  locale,
}: {
  /** Field label, named in the overwrite confirm. */
  label?: string
  sourceValue: string | undefined
  /** This field's current value, to confirm before overwriting real content. */
  currentValue: string | undefined
  kind: "text" | "richText"
  translate: FieldTranslate | undefined
  onResult: (value: string) => void
  address?: FieldAddress
  /** The language being edited; a late answer is dropped if it changes. */
  locale: string
}) {
  const t = useTranslations("editor.fields")
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const beginAnswer = useLateFieldAnswer(locale, currentValue, onResult)
  if (!translate) return null
  if (kind === "text" && !translate.supportsPlainText) return null
  // Rich-text translate needs Production AI; when only the Development lane
  // is available, hide the affordance rather than render a doomed button.
  if (kind === "richText" && !translate.supportsRichText) return null
  const hasSource = !!sourceValue
  async function run() {
    if (!translate || !sourceValue) return
    // Translation replaces the field in place. Filling an empty field is
    // frictionless; replacing existing content asks first, so a stray click on a
    // populated locale can't silently destroy work.
    if (fieldHasContent(currentValue)) {
      const ok = await confirm({
        title: label ? t("replace.namedTitle", { label }) : t("replace.title"),
        description: t("replace.translationDescription", {
          locale: translate.sourceLocale.toUpperCase(),
        }),
        confirmText: t("replace.action"),
        destructive: true,
      })
      if (!ok) return
    }
    setBusy(true)
    const apply = beginAnswer()
    try {
      apply(await translate.run(sourceValue, kind, address))
    } catch (err) {
      // A refused Save already told the owner why.
      if (!(err instanceof PageSaveRefusedError)) {
        console.error(err)
        toast.error(t("translationFailed"))
      }
    }
    setBusy(false)
  }
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy || !hasSource}
      title={
        hasSource
          ? t("translateTitle", {
              locale: translate.sourceLocale.toUpperCase(),
            })
          : t("nothingToTranslate", {
              locale: translate.sourceLocale.toUpperCase(),
            })
      }
      className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40 disabled:hover:text-muted-foreground"
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" />
      ) : (
        <Sparkles className="size-3" />
      )}
      {t("translate")}
    </button>
  )
}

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

/**
 * "Write with AI" button — Phase-1 tracer of the content writer agent. Prompts
 * for a short brief, calls the bound generate action, writes the result back
 * via `onResult`. Hidden when no `generate` is supplied (host hides it for
 * roles without `content:ai` and when AI isn't configured). Asks before
 * overwriting real content, mirroring the translate flow.
 */
export function FieldWriteButton({
  label,
  currentValue,
  kind,
  profile,
  generate,
  onResult,
  locale,
}: {
  label?: string
  currentValue: string | undefined
  kind: "text" | "richText"
  profile?: RichTextProfile
  generate: FieldGenerate | undefined
  onResult: (value: string) => void
  /** The language being edited; a late answer is dropped if it changes. */
  locale: string
}) {
  const t = useTranslations("editor.fields")
  const promptUser = usePrompt()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const beginAnswer = useLateFieldAnswer(locale, currentValue, onResult)
  if (!generate) return null
  async function run() {
    if (!generate) return
    if (fieldHasContent(currentValue)) {
      const ok = await confirm({
        title: label ? t("replace.namedTitle", { label }) : t("replace.title"),
        description: t("replace.writeDescription"),
        confirmText: t("replace.action"),
        destructive: true,
      })
      if (!ok) return
    }
    const brief = await promptUser({
      title: label ? t("write.namedTitle", { label }) : t("write.title"),
      description: t("write.description"),
      label: t("write.brief"),
      placeholder: t("write.placeholder"),
      confirmText: t("write.action"),
      multiline: true,
      presets: generate.writeBriefs as
        { label: string; body: string }[] | undefined,
      presetsVariant: "dropdown",
      presetsLabel: t("write.presets"),
    })
    if (!brief) return
    setBusy(true)
    const apply = beginAnswer()
    await tryAsync(
      async () => {
        apply(
          await generate.run(brief, label ?? t("genericField"), kind, profile)
        )
      },
      (err) => {
        if (!(err instanceof PageSaveRefusedError)) {
          console.error(err)
          toast.error(t("generationFailed"))
        }
      }
    )
    setBusy(false)
  }
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      title={t("writeWithAiTitle")}
      className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-40"
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" />
      ) : (
        <PencilLine className="size-3" />
      )}
      {t("write.action")}
    </button>
  )
}

/**
 * "Refine with AI" button — steers an existing field with a short instruction
 * (e.g. "make this shorter", "more humane tone"). Disabled when the field is
 * empty (refine has nothing to operate on). The source content carries the
 * voice and topic, so refine doesn't carry the slop risk of cold-start Write.
 */
export function FieldRefineButton({
  label,
  currentValue,
  kind,
  generate,
  onResult,
  locale,
}: {
  label?: string
  currentValue: string | undefined
  kind: "text" | "richText"
  generate: FieldGenerate | undefined
  onResult: (value: string) => void
  /** The language being edited; a late answer is dropped if it changes. */
  locale: string
}) {
  const t = useTranslations("editor.fields")
  const promptUser = usePrompt()
  const [busy, setBusy] = useState(false)
  const beginAnswer = useLateFieldAnswer(locale, currentValue, onResult)
  if (!generate) return null
  const hasContent = fieldHasContent(currentValue)
  async function run() {
    if (!generate || !currentValue) return
    // Rich-text Refine is per-text-node: each segment is rewritten in place
    // so marks (bold/italic/link) survive. The trade-off is that restructuring
    // instructions (merging paragraphs, "shorten overall") can't compose
    // across segments. Surface that up front so the user reaches for Write
    // instead of fighting the limitation.
    const restructuringHint =
      kind === "richText" ? t("refine.restructuringHint") : ""
    const instruction = await promptUser({
      title: label ? t("refine.namedTitle", { label }) : t("refine.title"),
      description: t("refine.description") + restructuringHint,
      label: t("refine.instruction"),
      placeholder: t("refine.placeholder"),
      confirmText: t("refine.action"),
      presets: generate.refinePresets as
        { label: string; body: string }[] | undefined,
      presetsVariant: "chips",
      presetsLabel: t("refine.presets"),
    })
    if (!instruction) return
    setBusy(true)
    const apply = beginAnswer()
    await tryAsync(
      async () => {
        apply(
          await generate.runRefine(
            currentValue,
            instruction,
            label ?? t("genericField"),
            kind
          )
        )
      },
      (err) => {
        if (!(err instanceof PageSaveRefusedError)) {
          console.error(err)
          toast.error(t("refinementFailed"))
        }
      }
    )
    setBusy(false)
  }
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy || !hasContent}
      title={hasContent ? t("refineTitle") : t("nothingToRefine")}
      className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40 disabled:hover:text-muted-foreground"
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" />
      ) : (
        <Wand2 className="size-3" />
      )}
      {t("refine.action")}
    </button>
  )
}

/** Field-level locale + AI actions. Copy is intentionally page/block-level only. */
export function FieldLocaleActions({
  label,
  sourceValue,
  currentValue,
  kind,
  profile,
  translate,
  generate,
  onResult,
  address,
  locale,
}: {
  /** Field label, named in the overwrite confirms. */
  label?: string
  sourceValue: string | undefined
  currentValue: string | undefined
  kind: "text" | "richText"
  profile?: RichTextProfile
  translate: FieldTranslate | undefined
  generate: FieldGenerate | undefined
  onResult: (value: string) => void
  address?: FieldAddress
  /** The language being edited; a late AI answer is dropped if it changes. */
  locale: string
}) {
  if (!translate && !generate) return null
  return (
    <div className="flex items-center gap-3">
      <FieldWriteButton
        label={label}
        currentValue={currentValue}
        kind={kind}
        profile={profile}
        generate={generate}
        onResult={onResult}
        locale={locale}
      />
      <FieldRefineButton
        label={label}
        currentValue={currentValue}
        kind={kind}
        generate={generate}
        onResult={onResult}
        locale={locale}
      />
      <FieldTranslateButton
        label={label}
        sourceValue={sourceValue}
        currentValue={currentValue}
        kind={kind}
        translate={translate}
        address={address}
        onResult={onResult}
        locale={locale}
      />
    </div>
  )
}

/** camelCase / kebab / snake → "Title Case", for field labels and option values. */
function humanize(s: string): string {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
}

/** The block definition says which fields it requires. Without a block, the field belongs to a content type and `field` says it. */
function isRequiredBlockField(blockType: string | undefined, path: string, field: Primitive) {
  if (!blockType) return !isOptionalField(field) && field.kind !== "boolean" && field.kind !== "select"
  const def = readBlockDefinition(blockType)
  return def ? isRequiredField(def, path) : false
}

interface WidgetProps {
  label: string
  fieldPath: string
  def: Primitive
  value: unknown
  /** When true, an emptied value is written back as `undefined` (omitted). */
  optional: boolean
  /** The block definition requires this field (`isRequiredField`). */
  required?: boolean
  onChange: (value: unknown) => void
  /** Active content locale used by locale-aware reference widgets. */
  locale: string
  blockType?: string
  /** Source-locale value for this field, when a translate source is available. */
  sourceValue?: unknown
  /** Bound per-field AI translate API; absent when no source locale has content. */
  translate?: FieldTranslate
  /** Bound per-field AI generate API; absent when AI isn't configured or the
   *  current user lacks `content:ai`. */
  generate?: FieldGenerate
}

function TextWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
  sourceValue,
  translate,
  generate,
  blockType,
  locale,
}: WidgetProps) {
  const cfg = def.config as {
    multiline?: boolean
    maxLength?: number
    placeholder?: string
  }
  const address = blockType ? { blockType, fieldPath } : undefined
  const str = readFieldText(address, (value as string) ?? "")
  const source =
    typeof sourceValue === "string"
      ? readFieldText(address, sourceValue)
      : undefined
  const transitionMultiline =
    transitionForField(address) !== undefined &&
    (str.includes("\n") || source?.includes("\n") === true)
  const set = (s: string) => {
    const next = optional ? s || undefined : s
    onChange(
      typeof next === "string" &&
        def.kind === "richText" &&
        transitionForField(address)
        ? JSON.stringify(buildFieldDoc(next, def.config))
        : next
    )
  }
  return (
    <Field
      label={label}
      fieldPath={fieldPath}
      required={required}
      action={
        <FieldLocaleActions
          label={label}
          sourceValue={source}
          currentValue={str}
          kind="text"
          translate={translate}
          address={address}
          generate={generate}
          onResult={set}
          locale={locale}
        />
      }
    >
      {(controlId, noteId) => (<>
      {cfg.multiline || transitionMultiline ? (
        <textarea
          id={controlId}
          aria-describedby={noteId}
          value={str}
          onChange={(e) => set(e.target.value)}
          rows={3}
          maxLength={cfg.maxLength}
          placeholder={cfg.placeholder}
          aria-label={label}
          aria-required={required || undefined}
          className={`${inputClass} resize-y`}
        />
      ) : (
        <input
          id={controlId}
          aria-describedby={noteId}
          type="text"
          value={str}
          onChange={(e) => set(e.target.value)}
          maxLength={cfg.maxLength}
          placeholder={cfg.placeholder}
          aria-label={label}
          aria-required={required || undefined}
          className={inputClass}
        />
      )}
      </>)}
    </Field>
  )
}

function RichTextWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  onChange,
  locale,
  ...ai
}: WidgetProps) {
  // AI never writes or translates the sentence of a consent, and it is no copy of another language.
  const { sourceValue, translate, generate }: Pick<WidgetProps, "sourceValue" | "translate" | "generate"> = isConsentSentence(def) ? {} : ai
  const contract = resolveFieldContract(
    def.config as {
      profile?: RichTextProfile
      contract?: "title" | RichTextProfile
    }
  )
  const profile = contract.profile ?? "inline"
  // Keep title source bytes until parent adoption can retain located reports.
  const currentValue =
    contract.contract === "title"
      ? ((value as string) ?? "")
      : toFieldShape(contract, (value as string) ?? "").value
  const currentSource =
    typeof sourceValue === "string"
      ? contract.contract === "title"
        ? sourceValue
        : toFieldShape(contract, sourceValue).value
      : undefined
  const fieldGenerate = generate
    ? {
        ...generate,
        run: (
          brief: string,
          fieldLabel: string,
          kind: "text" | "richText",
          fieldProfile?: RichTextProfile
        ) =>
          generate.run(
            brief,
            fieldLabel,
            kind,
            fieldProfile,
            contract.contract,
            contract.contract === "title" ? contract.headingRole : undefined
          ),
      }
    : undefined
  return (
    <Field
      label={label}
      fieldPath={fieldPath}
      required={required}
      action={
        <FieldLocaleActions
          label={label}
          sourceValue={currentSource}
          currentValue={currentValue}
          kind="richText"
          profile={profile}
          translate={translate}
          generate={fieldGenerate}
          onResult={onChange}
          locale={locale}
        />
      }
    >
      {(controlId, noteId) => (<>
      <RichTextEditor
        id={controlId}
        describedBy={noteId}
        value={currentValue}
        onChange={onChange}
        profile={profile}
        variant={contract.contract === "inline" && def.config.smallEditor === true ? "small" : undefined}
        contract={contract.contract === "title" ? "title" : undefined}
        titleDefaultLevel={contract.contract === "title" ? contract.headingDefaultLevel : undefined}
        label={label}
        required={required}
        sourceValue={currentSource}
        translate={translate}
        generate={fieldGenerate}
        locale={locale}
      />
      </>)}
    </Field>
  )
}

function SelectWidget({ label, fieldPath, required, def, value, onChange }: WidgetProps) {
  const cfg = def.config as {
    options: readonly string[]
    default: string
    labels?: Record<string, string>
  }
  const val = (value as string) ?? cfg.default
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      {(controlId, noteId) => (<>
      <select
        id={controlId}
        aria-describedby={noteId}
        value={val}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      >
        {cfg.options.map((opt) => (
          <option key={opt} value={opt}>
            {cfg.labels?.[opt] ?? humanize(opt)}
          </option>
        ))}
      </select>
      </>)}
    </Field>
  )
}

/** Shared selected state for the button picker and its Position control. */
export function hasSelectedIcon(value: unknown): boolean {
  return Boolean(findPickerIcon(value) || (value && typeof value === "object" &&
    (("storageId" in value && value.storageId) || ("url" in value && value.url))))
}

/**
 * An `icon()` field: the picked system icon with its name, a button that opens
 * the one shared picker dialog, and (only when the icon is optional, or shows
 * a placeholder while empty) "Remove". A stored name that is not in the list (a hand-edited
 * value) shows as empty; the stored value stays until the owner picks again.
 */
export function IconWidget({
  label,
  fieldPath,
  required,
  value,
  optional,
  onChange,
  legacyImage: suppliedLegacyImage,
  def,
}: Pick<WidgetProps, "label" | "fieldPath" | "required" | "value" | "optional" | "onChange"> & { legacyImage?: ImageField; def?: Primitive }) {
  const t = useTranslations("editor.iconField")
  const language = useLocale()
  const [open, setOpen] = useState(false)
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const legacyImage = suppliedLegacyImage ?? (
    def?.kind === "icon" && def.config.acceptLegacyImages &&
    value && typeof value === "object" && hasSelectedIcon(value)
      ? value as ImageField : undefined
  )
  const picked = findPickerIcon(value)
  const uploaded = isUploadedIconValue(value) ? value : undefined
  const file = useQuery(api.cms.media.iconFileByStorageId, uploaded ? { storageId: uploaded.storageId } : "skip")
  const hasUpload = Boolean(uploaded && file)
  const hasLegacy = hasSelectedIcon(legacyImage) && !hasUpload
  const displayImage = uploaded ?? legacyImage
  const legacyUrls = useQuery(api.cms.media.getStorageUrls,
    displayImage?.storageId && !displayImage.url
      ? { storageIds: [displayImage.storageId] } : "skip")
  const thumbnail = displayImage?.storageId && legacyUrls?.[displayImage.storageId]
    ? { ...displayImage, url: legacyUrls[displayImage.storageId]! } : displayImage
  const hasIcon = Boolean(picked || hasUpload || hasLegacy)
  // The empty value of an optional field is omitted. A required one stores that
  // the owner removed it: visitors see no grey place then.
  const emptyValue = optional ? undefined : REMOVED_ICON
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <div className="flex min-h-12 flex-wrap items-center gap-3 rounded-md border border-input p-2">
        {hasLegacy ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
            <BlockImage image={thumbnail} className="size-6 object-contain" decorative />
          </span>
        ) : hasUpload ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
            <BlockIcon name={thumbnail} className="size-6 object-contain" />
          </span>
        ) : picked ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
            <BlockIcon name={picked.name} className="size-6" />
          </span>
        ) : (
          <span
            aria-hidden
            className="size-8 shrink-0 rounded-md border border-dashed border-input"
          />
        )}
        <span
          className={`min-w-0 flex-1 basis-24 break-words ${hasIcon ? "" : "text-muted-foreground"}`}
        >
          {hasLegacy ? legacyImage?.alt || t("selected") : hasUpload ? file?.filename : picked ? pickerIconLabel(picked, language) : t("none")}
        </span>
        <Button
          ref={openButtonRef}
          type="button"
          variant="outline"
          onClick={() => setOpen(true)}
        >
          {hasIcon ? t("change") : t("choose")}
        </Button>
        {hasIcon && (optional || def?.config.showsPlaceholder === true) && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              onChange(emptyValue)
              openButtonRef.current?.focus()
            }}
          >
            {t("remove")}
          </Button>
        )}
      </div>
      {def && isRemovedValue(def, value) && <p className="text-xs text-muted-foreground">{t("removed")}</p>}
      {((hasUpload && !uploaded?.textColour) || hasLegacy) && <p className="text-xs text-muted-foreground">{t("ownColours")}</p>}
      <SystemIconPickerDialog
        open={open}
        onOpenChange={setOpen}
        value={uploaded ?? picked?.name ?? (hasLegacy ? legacyImage : undefined)}
        optional={optional}
        onPick={(name) => onChange(name ?? emptyValue)}
        returnFocusRef={openButtonRef}
      />
    </Field>
  )
}

function BooleanWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  onChange,
}: WidgetProps) {
  const cfg = def.config as {
    label?: string
    description?: string
    default: boolean
  }
  const checked = typeof value === "boolean" ? value : cfg.default
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5"
        />
        <span>
          <span className="block">{cfg.label ?? label}</span>
          {cfg.description && (
            <span className="block text-xs text-muted-foreground">
              {cfg.description}
            </span>
          )}
        </span>
      </label>
    </Field>
  )
}

function NumberWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
}: WidgetProps) {
  const cfg = def.config as {
    min?: number
    max?: number
    step?: number
    default: number
  }
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      {(controlId, noteId) => (<>
      <input
        id={controlId}
        aria-describedby={noteId}
        type="number"
        min={cfg.min}
        max={cfg.max}
        step={cfg.step}
        aria-label={label}
        value={editing ?? (value === undefined ? "" : String(value))}
        onFocus={(event) => setEditing(event.currentTarget.value)}
        onChange={(event) => {
          const next = event.currentTarget.value
          setEditing(next)
          // Native number inputs retain incomplete signs/decimal separators
          // while focused. Do not replace them with a persisted default.
          if (next !== "" && Number.isFinite(Number(next))) onChange(Number(next))
        }}
        onBlur={(event) => {
          if (event.currentTarget.value === "") {
            // An empty number stays empty, never 0. Only a list entry needs a value.
            onChange(!optional && /\.\d+$/.test(fieldPath ?? "") ? cfg.default : undefined)
          }
          setEditing(null)
        }}
        className={inputClass}
      />
      </>)}
    </Field>
  )
}

/** A field of parts without a group of its own becomes one when it has a line. */
function groupWithNote(label: string, noteId: string | undefined) {
  return noteId
    ? { role: "group", "aria-label": label, "aria-describedby": noteId }
    : undefined
}

function ImageWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
}: WidgetProps) {
  const noteId = use(FieldNoteId)
  return (
    <div data-block-field-path={fieldPath} {...groupWithNote(label, noteId)}>
      <ImageFieldEditor
        label={label}
        required={required}
        value={value as ImageField | undefined}
        // Remove on a required image stores that the owner removed it
        // (`isRemovedValue`): visitors see nothing. An optional image clears.
        onChange={(img) => onChange(img ?? (optional ? undefined : { url: "" }))}
      />
    </div>
  )
}

const LINK_TYPES = ["internal", "external", "anchor", "media", "none"] as const

function LinkWidget({
  label,
  fieldPath,
  required,
  value,
  onChange,
  locale,
}: WidgetProps) {
  const t = useTranslations("editor.fields")
  const link = ((value as CMSLinkField | undefined) ?? {
    type: "none",
  }) as CMSLinkField
  const [mediaOpen, setMediaOpen] = useState(false)
  const siteAddressHintId = useId()
  const showSiteAddressHint =
    link.type === "external" && isSiteRelativeAddress(link.url ?? "")
  const linkTypeLabels: Record<(typeof LINK_TYPES)[number], string> = {
    internal: t("link.types.internal"),
    external: t("link.types.external"),
    anchor: t("link.types.anchor"),
    media: t("link.types.media"),
    none: t("link.types.none"),
  }

  function patch(patch: Partial<CMSLinkField>) {
    onChange({ ...link, ...patch })
  }

  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      {(controlId, noteId) => (<>
      <div className="space-y-2">
        <select
        id={controlId}
          aria-describedby={noteId}
          value={link.type}
          onChange={(event) =>
            patch({ type: event.target.value as CMSLinkField["type"] })
          }
          className={inputClass}
        >
          {LINK_TYPES.map((type) => (
            <option key={type} value={type}>
              {linkTypeLabels[type]}
            </option>
          ))}
        </select>

        {link.type === "internal" && (
          <LinkPagePicker
            value={link.pageId}
            onChange={(pageId) => patch({ pageId })}
            locale={locale}
            describedBy={noteId}
          />
        )}

        {link.type === "external" && (
          <input
            type="url"
            // The control a field focus (Edit text) lands on, not the type select.
            data-field-focus=""
            value={link.url ?? ""}
            onChange={(event) => patch({ url: event.target.value })}
            placeholder={t("link.externalPlaceholder")}
            aria-label={t("link.externalLabel", { label })}
            aria-describedby={[showSiteAddressHint && siteAddressHintId, noteId].filter(Boolean).join(" ") || undefined}
            className={inputClass}
          />
        )}

        {showSiteAddressHint && (
          <p
            id={siteAddressHintId}
            className="text-xs text-amber-700 dark:text-amber-300"
          >
            {t("link.siteAddressHint")}
          </p>
        )}

        {link.type === "anchor" && (
          <input
            type="text"
            data-field-focus=""
            aria-describedby={noteId}
            value={link.anchor ?? ""}
            onChange={(event) => patch({ anchor: event.target.value })}
            placeholder={t("link.anchorPlaceholder")}
            aria-label={t("link.anchorLabel", { label })}
            className={inputClass}
          />
        )}

        {link.type === "media" && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-field-focus=""
              onClick={() => setMediaOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-sm hover:bg-accent/50"
            >
              <FileDown className="size-4" />
              {link.url ? t("link.changeMedia") : t("link.chooseMedia")}
            </button>
            {link.url && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {link.url}
              </span>
            )}
            <MediaPicker
              open={mediaOpen}
              onOpenChange={setMediaOpen}
              onSelect={(image, media) =>
                patch({
                  type: "media",
                  mediaId: media._id,
                  storageId: image.storageId,
                  url: image.url,
                })
              }
            />
          </div>
        )}
      </div>
      </>)}
    </Field>
  )
}

function DateWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
}: WidgetProps) {
  const isDateTime = def.kind === "datetime"
  const str = typeof value === "string" ? value : ""
  // The clock of the site, as visitors read the date. Not the zone of next-intl, which
  // falls back to that of the server when its lookup is slow: a change of the day would
  // then write another time. The field is closed until the zone is known.
  const { data: site } = useResilientQuery(api.cms.settings.getSiteConfig, isDateTime ? {} : "skip")
  const inputValue = !isDateTime ? str : site ? siteClock(str, site.timezone) : ""
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      {(controlId, noteId) => (<>
      <input
        id={controlId}
        aria-describedby={noteId}
        type={isDateTime ? "datetime-local" : "date"}
        disabled={isDateTime && !site}
        value={inputValue}
        onChange={(event) => {
          const next = event.target.value
          if (!next) {
            onChange(optional ? undefined : "")
            return
          }
          if (!isDateTime) return onChange(next)
          const moment = siteDateMoment(next, site?.timezone)
          // A year of five digits cannot be read: the last good value stays.
          if (moment !== undefined) onChange(new Date(moment).toISOString())
        }}
        placeholder={(def.config as { placeholder?: string }).placeholder}
        aria-label={label}
        className={inputClass}
      />
      </>)}
    </Field>
  )
}

function GeopointWidget({
  label,
  fieldPath,
  required,
  value,
  optional,
  onChange,
}: WidgetProps) {
  const t = useTranslations("editor.fields")
  const point =
    value && typeof value === "object"
      ? (value as { lat?: number; lng?: number })
      : {}

  function set(axis: "lat" | "lng", raw: string) {
    const next = { ...point, [axis]: raw === "" ? undefined : Number(raw) }
    if (
      optional &&
      typeof next.lat !== "number" &&
      typeof next.lng !== "number"
    ) {
      onChange(undefined)
      return
    }
    onChange(next)
  }

  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <div className="grid grid-cols-2 gap-2">
        <input
          type="number"
          step="0.000001"
          value={point.lat ?? ""}
          onChange={(event) => set("lat", event.target.value)}
          placeholder={t("geopoint.latitude")}
          aria-label={t("geopoint.latitudeLabel", { label })}
          className={inputClass}
        />
        <input
          type="number"
          step="0.000001"
          value={point.lng ?? ""}
          onChange={(event) => set("lng", event.target.value)}
          placeholder={t("geopoint.longitude")}
          aria-label={t("geopoint.longitudeLabel", { label })}
          className={inputClass}
        />
      </div>
    </Field>
  )
}

function EmbedWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
}: WidgetProps) {
  const t = useTranslations("editor.fields")
  const embed =
    value && typeof value === "object"
      ? (value as { url?: string; provider?: string; title?: string })
      : { url: "" }

  function patch(patch: Partial<typeof embed>) {
    const next = { ...embed, ...patch }
    if (
      optional &&
      !next.url?.trim() &&
      !next.provider?.trim() &&
      !next.title?.trim()
    ) {
      onChange(undefined)
      return
    }
    onChange({
      url: next.url ?? "",
      ...(next.provider ? { provider: next.provider } : {}),
      ...(next.title ? { title: next.title } : {}),
    })
  }

  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <div className="space-y-2">
        <input
          type="url"
          value={embed.url ?? ""}
          onChange={(event) => patch({ url: event.target.value })}
          placeholder={
            (def.config as { placeholder?: string }).placeholder ??
            t("embed.urlPlaceholder")
          }
          aria-label={t("embed.urlLabel", { label })}
          className={inputClass}
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={embed.provider ?? ""}
            onChange={(event) => patch({ provider: event.target.value })}
            placeholder={t("embed.provider")}
            aria-label={t("embed.providerLabel", { label })}
            className={inputClass}
          />
          <input
            type="text"
            value={embed.title ?? ""}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder={t("embed.title")}
            aria-label={t("embed.titleLabel", { label })}
            className={inputClass}
          />
        </div>
      </div>
    </Field>
  )
}

function TableWidget({ label, fieldPath, required, def, value, onChange }: WidgetProps) {
  const t = useTranslations("editor.fields")
  const cfg = def.config as { minColumns?: number; maxColumns?: number }
  const table =
    value && typeof value === "object"
      ? (value as { headerRow?: string[]; rows?: string[][] })
      : { rows: [] }
  const rows = Array.isArray(table.rows) ? table.rows : []
  const minColumns = Math.max(1, cfg.minColumns ?? 1)
  // A limit only stops "Add column"; it never cuts stored columns. Without a
  // limit, columns can always be added.
  const maxColumns = cfg.maxColumns ?? Number.POSITIVE_INFINITY
  const columnCount = Math.max(
    minColumns,
    table.headerRow?.length ?? 0,
    ...rows.map((row) => row.length)
  )
  const hasHeader = Array.isArray(table.headerRow)

  function normalizeRow(row: string[]): string[] {
    return Array.from({ length: columnCount }, (_, i) => row[i] ?? "")
  }

  function emit(next: { headerRow?: string[]; rows: string[][] }) {
    onChange(next)
  }

  function setCell(rowIndex: number, columnIndex: number, cell: string) {
    emit({
      ...(hasHeader ? { headerRow: normalizeRow(table.headerRow ?? []) } : {}),
      rows: rows.map((row, i) =>
        i === rowIndex
          ? normalizeRow(row).map((current, c) =>
              c === columnIndex ? cell : current
            )
          : normalizeRow(row)
      ),
    })
  }

  function setHeader(columnIndex: number, cell: string) {
    emit({
      headerRow: normalizeRow(table.headerRow ?? []).map((current, c) =>
        c === columnIndex ? cell : current
      ),
      rows: rows.map(normalizeRow),
    })
  }

  function addRow() {
    emit({
      ...(hasHeader ? { headerRow: normalizeRow(table.headerRow ?? []) } : {}),
      rows: [...rows.map(normalizeRow), Array(columnCount).fill("")],
    })
  }

  function addColumn() {
    if (columnCount >= maxColumns) return
    emit({
      ...(hasHeader
        ? { headerRow: [...normalizeRow(table.headerRow ?? []), ""] }
        : {}),
      rows: rows.map((row) => [...normalizeRow(row), ""]),
    })
  }

  function removeColumn(index: number) {
    if (columnCount <= minColumns) return
    emit({
      ...(hasHeader
        ? {
            headerRow: normalizeRow(table.headerRow ?? []).filter(
              (_, i) => i !== index
            ),
          }
        : {}),
      rows: rows.map((row) => normalizeRow(row).filter((_, i) => i !== index)),
    })
  }

  function removeRow(index: number) {
    const nextRows: string[][] = []
    for (let i = 0; i < rows.length; i++) {
      if (i !== index) nextRows.push(normalizeRow(rows[i]))
    }
    emit({
      ...(hasHeader ? { headerRow: normalizeRow(table.headerRow ?? []) } : {}),
      rows: nextRows,
    })
  }

  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={hasHeader}
              onChange={(event) =>
                emit({
                  ...(event.target.checked
                    ? { headerRow: Array(columnCount).fill("") }
                    : {}),
                  rows: rows.map(normalizeRow),
                })
              }
            />
            {t("table.headerRow")}
          </label>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-3.5" />
            {t("table.row")}
          </button>
          <button
            type="button"
            onClick={addColumn}
            disabled={columnCount >= maxColumns}
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <Plus className="size-3.5" />
            {t("table.column")}
          </button>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="min-w-full border-collapse text-sm">
            {hasHeader && (
              <thead>
                <tr className="bg-muted/40">
                  {normalizeRow(table.headerRow ?? []).map((cell, c) => (
                    <th key={c} className="min-w-32 border-r border-b p-1">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={cell}
                          onChange={(event) => setHeader(c, event.target.value)}
                          aria-label={t("table.headerColumnLabel", {
                            label,
                            column: c + 1,
                          })}
                          className="w-full bg-transparent px-2 py-1 font-medium focus:ring-1 focus:ring-ring focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => removeColumn(c)}
                          disabled={columnCount <= minColumns}
                          title={t("table.removeColumn")}
                          className="rounded p-1 text-muted-foreground hover:text-destructive disabled:opacity-30"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td className="p-4 text-center text-xs text-muted-foreground">
                    <Table2 className="mx-auto mb-1 size-4" />
                    {t("table.empty")}
                  </td>
                </tr>
              )}
              {rows.map((row, r) => (
                <tr key={r}>
                  {normalizeRow(row).map((cell, c) => (
                    <td key={c} className="min-w-32 border-r border-b p-1">
                      <input
                        type="text"
                        value={cell}
                        onChange={(event) => setCell(r, c, event.target.value)}
                        aria-label={t("table.cellLabel", {
                          label,
                          row: r + 1,
                          column: c + 1,
                        })}
                        className="w-full bg-transparent px-2 py-1 focus:ring-1 focus:ring-ring focus:outline-none"
                      />
                    </td>
                  ))}
                  <td className="w-9 border-b p-1">
                    <button
                      type="button"
                      onClick={() => removeRow(r)}
                      title={t("table.removeRow")}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Field>
  )
}

function RelationWidget({
  label,
  fieldPath,
  required,
  def,
  value,
  optional,
  onChange,
  locale,
}: WidgetProps) {
  const cfg = def.config as {
    pageTypes: readonly PageType[]
    tag?: string
  }
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      <RelationPicker
        value={value as RelationValue | undefined}
        pageTypes={cfg.pageTypes}
        tag={cfg.tag}
        locale={locale}
        optional={optional}
        onChange={(next) => onChange(next)}
      />
    </Field>
  )
}

function TagsWidget({ label, fieldPath, required, value, optional, onChange, locale }: WidgetProps) {
  return (
    <Field label={label} fieldPath={fieldPath} required={required}>
      {(controlId, noteId) => (
        <EntryTagsField
          id={controlId}
          describedBy={noteId}
          value={Array.isArray(value) ? value : []}
          locale={locale}
          onChange={(next) => onChange(next.length === 0 && optional ? undefined : next)}
        />
      )}
    </Field>
  )
}

/**
 * The field-editor registry, keyed by primitive `kind`. `satisfies
 * Record<LeafEditorKind, …>` makes this the editor-side source of truth: a leaf
 * kind without a widget (or a stray widget for a kind that isn't declared
 * editable) is a tsc error here, and the verify gate rejects any block whose
 * fields reference a kind outside that same declared set (`editable-kinds.ts`).
 */
const EDITOR_REGISTRY = {
  text: TextWidget,
  richText: RichTextWidget,
  boolean: BooleanWidget,
  select: SelectWidget,
  icon: IconWidget,
  number: NumberWidget,
  image: ImageWidget,
  link: LinkWidget,
  relation: RelationWidget,
  date: DateWidget,
  datetime: DateWidget,
  geopoint: GeopointWidget,
  embed: EmbedWidget,
  table: TableWidget,
  tags: TagsWidget,
} satisfies Record<LeafEditorKind, (props: WidgetProps) => React.ReactNode>

function FieldEditor({
  name,
  fieldPath,
  def,
  value,
  onChange,
  locale,
  sourceValue,
  translate,
  generate,
  blockType,
}: {
  name: string
  fieldPath: string
  def: Primitive
  value: unknown
  onChange: (value: unknown) => void
  locale: string
  sourceValue?: unknown
  translate?: FieldTranslate
  generate?: FieldGenerate
  blockType?: string
}) {
  const t = useTranslations("editor.fields")
  const tMetadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const metadata = adminFieldMetadata(
    def,
    name,
    tMetadata,
    adminLocale,
    blockType ? { blockType, path: fieldPath } : undefined,
    locale
  )
  // Container kinds recurse instead of resolving from the leaf registry, so a
  // `list`/`group` nested inside another group or list (e.g. a tier card's
  // benefit sub-list) is editable at any depth — not just at the top level.
  if (def.kind === "list") {
    return (
      <ListItemsEditor
        label={metadata.label}
        def={def}
        value={value}
        onChange={(next) => onChange(next)}
        basePath={fieldPath}
        locale={locale}
        sourceValue={sourceValue}
        translate={translate}
        generate={generate}
        blockType={blockType}
      />
    )
  }
  if (def.kind === "group") {
    return (
      <Field label={metadata.label} fieldPath={fieldPath}>
        <div className="rounded-md border bg-card p-3">
          <GroupFields
            def={def}
            value={value}
            onChange={(next) => onChange(next)}
            basePath={fieldPath}
            locale={locale}
            sourcePrimary={sourceValue as Record<string, unknown> | undefined}
            translate={translate}
            generate={generate}
            blockType={blockType}
          />
        </div>
      </Field>
    )
  }

  // FAQ retains its existing plain question control during this storage/kit
  // adoption. A new rich title toolbar is a separately approved UI change.
  const Widget =
    def.kind === "richText" &&
    transitionForField(blockType ? { blockType, fieldPath } : undefined)
      ? TextWidget
      : (
          EDITOR_REGISTRY as Record<
            string,
            ((props: WidgetProps) => React.ReactNode) | undefined
          >
        )[def.kind]
  if (!Widget) {
    // A field whose kind has no registered widget — surface it instead of
    // silently dropping it (guards against adding a primitive without an editor).
    return (
      <p className="text-xs text-destructive">
        {t("unsupported", { name, kind: def.kind })}
      </p>
    )
  }
  return (
    <Widget
      label={metadata.label}
      fieldPath={fieldPath}
      def={metadata.def}
      value={value}
      optional={def.validator.isOptional === "optional"}
      required={isRequiredBlockField(blockType, fieldPath, def)}
      onChange={onChange}
      locale={locale}
      sourceValue={typeof sourceValue === "string" ? sourceValue : undefined}
      translate={translate}
      generate={generate}
      blockType={blockType}
    />
  )
}

/**
 * Walk a map of primitive descriptors, rendering one editor per field. The
 * descriptor-generic seam that C8 exposes so `ContentTypeFieldsPanel` can
 * render `descriptor.sharedFields` / `descriptor.localizedFields` through the
 * same code path that walks a block's `primary` group.
 *
 * `dir` is future-proofing for the i18n hardening chunk: stamped on
 * the wrapper so child inputs inherit RTL visual direction via CSS. Widget-
 * level `dir` threading (TipTap etc.) is deferred there. Default `"ltr"` keeps
 * every current call-site unchanged.
 */
export function FieldsEditor({
  fields,
  value,
  onChange,
  basePath,
  locale,
  sourceValues,
  translate,
  generate,
  blockType,
  fieldNote,
  dir = "ltr",
}: {
  fields: Record<string, Primitive>
  value: Record<string, unknown> | undefined
  onChange: (value: Record<string, unknown>) => void
  basePath: string
  /** Active content locale for locale-aware link/reference widgets. */
  locale: string
  /** Source-locale bag for per-field translation pulls. */
  sourceValues?: Record<string, unknown>
  translate?: FieldTranslate
  generate?: FieldGenerate
  blockType?: string
  /** One short line under each field, which its control also describes. */
  fieldNote?: (def: Primitive) => string
  /** Reading direction of the values (not the admin chrome). Default `"ltr"`. */
  dir?: "ltr" | "rtl"
}) {
  const obj = (value ?? {}) as Record<string, unknown>
  const id = useId()
  return (
    <div className="space-y-4" dir={dir}>
      {Object.entries(fields).map(([key, fieldDef]) => {
        const src = sourceValues?.[key]
        const noteId = fieldNote && `${id}-${key}-note`
        const field = (
          <FieldNoteId key={key} value={noteId}>
            <FieldEditor
              name={key}
              fieldPath={`${basePath}.${key}`}
              def={fieldDef}
              value={obj[key]}
              onChange={(v) => onChange({ ...obj, [key]: v })}
              locale={locale}
              sourceValue={src}
              translate={translate}
              generate={generate}
              blockType={blockType}
            />
          </FieldNoteId>
        )
        if (!fieldNote) return field
        return (
          <div key={key} className="space-y-1">
            {field}
            <p id={noteId} className="text-xs text-muted-foreground">
              {fieldNote(fieldDef)}
            </p>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Walk a `group` primitive's fields. Thin wrapper around {@link FieldsEditor}
 * so the block editor's existing call-sites don't change.
 */
export function GroupFields({
  def,
  value,
  onChange,
  basePath = "primary",
  locale,
  sourcePrimary,
  translate,
  generate,
  blockType,
}: {
  def: Primitive
  value: unknown
  onChange: (value: Record<string, unknown>) => void
  basePath?: string
  locale: string
  /** The source-locale block's `primary`, for per-field translation pulls. */
  sourcePrimary?: Record<string, unknown>
  translate?: FieldTranslate
  generate?: FieldGenerate
  blockType?: string
}) {
  return (
    <FieldsEditor
      fields={def.config.fields as Record<string, Primitive>}
      value={(value ?? {}) as Record<string, unknown>}
      onChange={onChange}
      basePath={basePath}
      locale={locale}
      sourceValues={sourcePrimary}
      translate={translate}
      generate={generate}
      blockType={blockType}
    />
  )
}

const EMPTY_LIST_ITEMS: unknown[] = []

export function ListItemsEditor({
  label,
  def,
  value,
  onChange,
  basePath,
  locale,
  sourceValue,
  translate,
  generate,
  blockType,
}: {
  label: string
  def: Primitive
  value: unknown
  onChange: (value: unknown[]) => void
  basePath: string
  locale: string
  sourceValue?: unknown
  translate?: FieldTranslate
  generate?: FieldGenerate
  blockType?: string
}) {
  const t = useTranslations("editor.fields")
  const noteId = use(FieldNoteId)
  const fill = use(ListFillContext)
  // While a content type fills the list, the rows by hand are kept and not shown.
  const byHand = !fill?.filled(basePath)
  const cfg = def.config as { item: Primitive; max?: number }
  const itemDef = cfg.item
  const items = Array.isArray(value) ? value : EMPTY_LIST_ITEMS
  const sourceItems = Array.isArray(sourceValue) ? sourceValue : EMPTY_LIST_ITEMS
  const [identity, setIdentity] = useState(() => ({
    items,
    keys: listItemKeys(items, items.map(() => `itemId:${crypto.randomUUID()}`)),
  }))
  let keys = identity.keys
  if (identity.items !== items) {
    const candidates = listItemKeys(items, ensureKeyCount(keys, items.length))
    const used = new Set<string>()
    keys = items.map((item, index) => {
      const previous = item && typeof item === "object" ? identity.items.indexOf(item) : -1
      const candidate = previous < 0 ? candidates[index] : identity.keys[previous]
      const key = used.has(candidate) ? `itemId:${crypto.randomUUID()}` : candidate
      used.add(key)
      return key
    })
    setIdentity({ items, keys })
  }
  const itemDefault =
    itemDef.default === undefined ? {} : structuredClone(itemDef.default)
  const canAdd = cfg.max === undefined || items.length < cfg.max
  function moveRow(from: number, to: number) {
    if (from === to) return
    const next = markStructuralListOperation(moveItem(items, from, to))
    setIdentity({ items: next, keys: moveItem(keys, from, to) })
    onChange(next)
  }
  const { dragHandlers } = useDragReorder(moveRow)
  const { listRef, moveByArrow } = useMoveArrowFocus(items, moveRow)

  function addItem() {
    if (!canAdd) return
    const itemId = crypto.randomUUID()
    const next = markStructuralListOperation([
      ...items,
      itemDef.validator.kind === "object"
        ? { ...(structuredClone(itemDefault) as Record<string, unknown>), itemId }
        : structuredClone(itemDefault),
    ])
    setIdentity({ items: next, keys: [...keys, `itemId:${itemId}`] })
    onChange(next)
  }

  function updateItem(index: number, next: unknown) {
    const current = items[index]
    const currentItemId =
      current && typeof current === "object" && !Array.isArray(current)
        ? (current as Record<string, unknown>).itemId
        : undefined
    const preservesObjectIdentity = itemDef.validator.kind === "object"
    const preservesUndefinedObjectRow =
      preservesObjectIdentity &&
      (itemDef.kind === "image" || itemDef.kind === "relation")
    const persistedItemId =
      typeof currentItemId === "string" && currentItemId.trim()
        ? currentItemId
        : keys[index].slice("itemId:".length)
    const replacement = preservesObjectIdentity
      ? next && typeof next === "object" && !Array.isArray(next)
        ? { ...(next as Record<string, unknown>), itemId: persistedItemId }
        : next === undefined && preservesUndefinedObjectRow
          ? { itemId: persistedItemId }
          : next
      : next
    const nextItems = items.map((item, i) => (i === index ? replacement : item))
    setIdentity({ items: nextItems, keys })
    onChange(nextItems)
  }

  if (isButtonDefinition(def)) {
    const buttons = <ButtonsEditor value={items as ButtonField[]} onChange={onChange} basePath={basePath} locale={locale} blockType={blockType} max={cfg.max} />
    if (!noteId) return buttons
    return (
      <div {...groupWithNote(label, noteId)}>
        <FieldNoteId value={undefined}>{buttons}</FieldNoteId>
      </div>
    )
  }

  return (
    <div className="space-y-2" data-block-field-path={basePath} {...groupWithNote(label, noteId)}>
      <div className="flex items-center justify-between">
        <label className="block text-sm font-medium">
          {label}
          {isRequiredBlockField(blockType, basePath, def) && <RequiredMark />}
        </label>
        {byHand && <button
          type="button"
          onClick={addItem}
          disabled={!canAdd}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40"
        >
          <Plus className="size-3.5" />
          {t("list.add")}
        </button>}
      </div>
      {fill?.choice(basePath, items.length)}

      {byHand && items.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("list.empty")}</p>
      )}

      <div ref={listRef} className="space-y-2">
        {byHand && items.map((item, index) => (
          <div
            key={keys[index]}
            {...dragHandlers(index)}
            className="scroll-mb-8 space-y-3 rounded-md border bg-card p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <GripVertical className="size-4 cursor-grab" />
                {label} {index + 1}
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <MoveArrows
                  index={index}
                  count={items.length}
                  upLabel={t("list.moveUp", { label, index: index + 1 })}
                  downLabel={t("list.moveDown", { label, index: index + 1 })}
                  onMove={moveByArrow}
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = markStructuralListOperation(items.filter((_, i) => i !== index))
                    setIdentity({ items: next, keys: keys.filter((_, i) => i !== index) })
                    onChange(next)
                  }}
                  title={t("list.remove", {
                    label: label.toLowerCase(),
                    index: index + 1,
                  })}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>

            {itemDef.kind === "group" ? (
              <GroupFields
                def={itemDef}
                value={item}
                onChange={(next) => updateItem(index, next)}
                basePath={`${basePath}.${index}`}
                locale={locale}
                sourcePrimary={
                  sourceItems[index] as Record<string, unknown> | undefined
                }
                translate={translate}
                generate={generate}
                blockType={blockType}
              />
            ) : (
              <FieldNoteId value={undefined}>
                <FieldEditor
                  name={`${label} ${index + 1}`}
                  fieldPath={`${basePath}.${index}`}
                  def={itemDef}
                  value={item}
                  onChange={(next) => updateItem(index, next)}
                  locale={locale}
                  sourceValue={
                    typeof sourceItems[index] === "string"
                      ? sourceItems[index]
                      : undefined
                  }
                  translate={translate}
                  generate={generate}
                  blockType={blockType}
                />
              </FieldNoteId>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function ensureKeyCount(keys: string[], count: number): string[] {
  if (keys.length === count) return keys
  if (keys.length > count) return keys.slice(0, count)
  return [
    ...keys,
    ...Array.from({ length: count - keys.length }, () => `itemId:${crypto.randomUUID()}`),
  ]
}
