"use client"

import { useBlockModuleAvailability, useModuleGate } from "./admin-module-state-provider"
import { readBlockMetadata, type BlockOrigin } from "@/lib/blocks/builder"
import { isBlockModuleAvailable, readBlock } from "@/convex/lib/blocks/identity"

import {
  adminBlockMetadata,
  adminBlockGroupLabel,
} from "@/lib/i18n/admin-metadata"

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from "react"
import {
  PREVIEW_CLICK_SETTLE_MS,
  placeInputCaret,
  placeRichTextCaret,
} from "./rich-text-caret"
import Image from "next/image"
import { useLocale, useTranslations } from "next-intl"
import { useAction, useQuery_experimental } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  ImageOff,
  Loader2,
  Plus,
  Trash2,
  WandSparkles,
} from "lucide-react"
import type { Block } from "@/convex/lib/blocks"
import { Toggle } from "@/components/ui/toggle"
import { activeBlockTypes, readBlockDefinition } from "@/convex/lib/blocks"
import { needsForms } from "@/lib/forms/contact-block"
import type { BlockPresentationCatalog } from "@/convex/lib/blocks/presentationResolution"
import {
  repairBlockIds,
  withUniqueBlockRenderIds,
} from "@/convex/lib/blocks/identity"
import {
  BLOCK_GROUPS,
  type BlockMetadata,
  type BlockType,
} from "@/lib/blocks/builder"
import { KeptWhileTagsPending } from "./pending-tags"
import { SNAPSHOT_UPDATED_EVENT, type SnapshotUpdatedDetail } from "@/components/admin/blocks/block-sim-events"
import { thumbnailUrl } from "@/lib/blocks/thumbnails"
import { createSampleBlock } from "@/lib/blocks/sample"
import { withOwnConsents } from "./block-editor-text"
import { mapPastedIcons } from "@/convex/lib/blocks/pastedIcon"
import { useDragReorder, moveItem } from "@/lib/use-drag-reorder"
import { useConfirm } from "@/components/providers/confirm-provider"
import { BlockEditor } from "./block-editor"
import { useResilientQuery } from "./use-resilient-query"
import { BlockStateNote, useBlockStates } from "./blocks/block-states"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"
import type { FieldTranslate, FieldGenerate } from "./fields/field-editor"
import { ImageFieldLocaleProvider } from "./fields/image-field-editor"
import type {
  BlockFieldFocusTarget,
  BlockFirstControlFocusTarget,
  BlockPreviewClickSelection,
} from "./visual-editing-types"
import {
  captureBlockOccurrence,
  currentBlockOccurrence,
} from "./page-editor/lib/block-occurrence"

// How long a field selected from the preview may wait for a lazily loaded
// editor before focus is abandoned.
const FOCUS_WAIT_LIMIT_MS = 5_000
// A field selected from the preview is focused at once, without scrolling,
// and brought into view only PREVIEW_CLICK_SETTLE_MS after the last click.

/** Block origins the picker offers. A starter offers only the owner's blocks. */
const PICKER_BLOCK_ORIGINS: readonly BlockOrigin[] = [
  "user",
]

/**
 * True when the field can be seen: wholly inside the window and every
 * clipping ancestor, or, when it is taller than that area, crossing it.
 */
function isFieldInView(field: HTMLElement) {
  const box = field.getBoundingClientRect()
  let top = 0
  let bottom = window.innerHeight
  for (let node = field.parentElement; node; node = node.parentElement) {
    if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(node).overflowY))
      continue
    const area = node.getBoundingClientRect()
    top = Math.max(top, area.top)
    bottom = Math.min(bottom, area.bottom)
  }
  if (box.height > bottom - top) return box.top < bottom && box.bottom > top
  return box.top >= top && box.bottom <= bottom
}

const ENABLED_CONTROL =
  ":not([type='hidden']):not([aria-hidden='true']):not(:disabled):not([disabled]):not([aria-disabled='true'])"
const TEXT_CONTROL = ["input", "textarea", "select", "[contenteditable='true']"]
  .map((selector) => selector + ENABLED_CONTROL)
  .join(", ")

/** Where the words of a block's form start: field by field, a control that
 * the field names itself first. A list button (the tag of a title) is only
 * for a form with nothing else. */
function firstFormControl(row: HTMLElement): HTMLElement | "loading" | null {
  for (const field of row.querySelectorAll<HTMLElement>("[data-block-field-path]")) {
    // The fields inside this one come next, in their own order.
    if (field.querySelector("[data-block-field-path]")) continue
    const control =
      field.querySelector<HTMLElement>(`[data-field-focus]${ENABLED_CONTROL}`) ??
      (field.matches(TEXT_CONTROL)
        ? field
        : field.querySelector<HTMLElement>(TEXT_CONTROL))
    if (control) return control
    if (field.querySelector("[data-block-field-loading]")) return "loading"
  }
  return (
    row.querySelector<HTMLElement>(TEXT_CONTROL) ??
    row.querySelector<HTMLElement>(`[role='combobox']${ENABLED_CONTROL}`)
  )
}

/** Lazily loaded editors (rich text) mount their editable surface only after
 * their code arrives, which can take longer than any fixed delay. Wait for it
 * to appear instead, but give up after a cap or as soon as the user interacts,
 * so focus never jumps away from what they chose. */
function focusWhenReady(
  row: HTMLElement,
  focus: (late: boolean) => boolean,
  atOnce = false
) {
  let cancelled = false
  let observer: MutationObserver | null = null
  let giveUp: number | undefined
  function stopWaiting() {
    observer?.disconnect()
    observer = null
    window.clearTimeout(giveUp)
    document.removeEventListener("pointerdown", stopWaiting, true)
    document.removeEventListener("keydown", stopWaiting, true)
    document.removeEventListener("focusin", stopWaiting, true)
    document.removeEventListener("wheel", stopWaiting, true)
  }
  const frame = requestAnimationFrame(() => {
    if (focus(false)) return
    observer = new MutationObserver(() => {
      if (focus(true)) stopWaiting()
    })
    observer.observe(row, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["contenteditable"],
    })
    giveUp = window.setTimeout(stopWaiting, FOCUS_WAIT_LIMIT_MS)
    document.addEventListener("pointerdown", stopWaiting, true)
    document.addEventListener("keydown", stopWaiting, true)
    document.addEventListener("focusin", stopWaiting, true)
    document.addEventListener("wheel", stopWaiting, {
      capture: true,
      passive: true,
    })
  })
  // The letter typed right after a click in the preview is the next event, so
  // the cursor is tried before it: after React's work, not inside it,
  // because the focus may end an edit in the preview, which flushes too.
  if (atOnce)
    queueMicrotask(() => {
      if (!cancelled && focus(true)) cancelAnimationFrame(frame)
    })
  return () => {
    cancelled = true
    cancelAnimationFrame(frame)
    stopWaiting()
  }
}

/** Puts the cursor in a field of the entry form, which may still be mounting. */
export function focusEntryField(path: string) {
  return focusWhenReady(document.body, () => {
    const field = document.querySelector<HTMLElement>(`[data-block-field-path="${path}"]`)
    if (!field || field.querySelector("[data-block-field-loading]")) return false
    const control =
      field.querySelector<HTMLElement>(`[data-field-focus]${ENABLED_CONTROL}`) ??
      field.querySelector<HTMLElement>(TEXT_CONTROL) ??
      field.querySelector<HTMLElement>(`button${ENABLED_CONTROL}`)
    control?.focus()
    return control !== null && document.activeElement === control
  })
}

/**
 * Brings a field focused from a preview click into view once the click
 * sequence is over. A further click on the preview starts the wait over; the
 * owner's own scrolling or clicking in the page cancels it. Returns the cancel.
 */
function revealAfterPreviewClicks(field: HTMLElement) {
  function stop() {
    window.clearTimeout(reveal)
    document.removeEventListener("pointerdown", stop, true)
    document.removeEventListener("wheel", stop, true)
  }
  const reveal = window.setTimeout(() => {
    stop()
    if (!isFieldInView(field)) field.scrollIntoView({ block: "nearest" })
  }, PREVIEW_CLICK_SETTLE_MS)
  document.addEventListener("pointerdown", stop, true)
  document.addEventListener("wheel", stop, { capture: true, passive: true })
  return stop
}

/**
 * Resolve the source-locale block that corresponds to `blocks[index]` by ordinal
 * among blocks of the same type: the k-th block of its type here maps to the k-th
 * block of that type in `sourceBlocks`. Returns undefined when the source has no
 * such peer (different structure), which hides per-field translation for it.
 */
function nthOfTypeInSource(
  blocks: Block[],
  sourceBlocks: Block[] | undefined,
  index: number
): Block | undefined {
  if (!sourceBlocks) return undefined
  const type = readBlock(blocks[index]).type
  const ordinal = blocks
    .slice(0, index)
    .filter((s) => readBlock(s).type === type).length
  let seen = 0
  for (const s of sourceBlocks) {
    if (readBlock(s).type === type) {
      if (seen === ordinal) return s
      seen += 1
    }
  }
  return undefined
}

type BlockBuilderLatest = {
  insertBlock?: (block: Block) => boolean
  pageId?: string
  blocks: Block[]
  currentLocale: string
  onChange: (next: Block[]) => void
  onPickerOpenChange: (open: boolean) => void
  generationAvailable: boolean
  archivedTypes: readonly string[] | null
  selectedBlockId?: string | null
  onSelectedBlockIdChange?: (blockId: string | null) => void
}

/** Adds a block that took some time, unless its page, its language or the list of blocks is another by now. True: nothing more to say. */
function insertLateBlock({ block, page, currentLocale, latest, setExpanded, changedDuringEditMessage }: {
  block: Block
  page: string | undefined
  currentLocale: string
  latest: { current: BlockBuilderLatest | null }
  setExpanded: (blockId: string | null) => void
  changedDuringEditMessage: string
}) {
  const state = latest.current
  if (!state) return
  if (
    state.pageId !== page ||
    state.currentLocale !== currentLocale ||
    !state.archivedTypes ||
    state.archivedTypes.includes(readBlock(block).type)
  ) {
    toast.error(changedDuringEditMessage)
    return
  }
  if (state.insertBlock) {
    if (!state.insertBlock(block)) return
  } else {
    state.onChange([...repairBlockIds(state.blocks), block])
  }
  setExpanded(readBlock(block).id)
  state.onSelectedBlockIdChange?.(readBlock(block).id)
  state.onPickerOpenChange(false)
}

/**
 * The try/catch/finally of "generate a starter block". Module-level so the
 * component body has no `finally` clause: React Compiler 1.0.0 skips whole
 * components containing one (react/react#34131). Behaviour is unchanged.
 */
async function runStarterBlockGeneration({
  generate,
  type,
  metaLabel,
  latest,
  currentLocale,
  setExpanded,
  setStarterType,
  changedDuringEditMessage,
  starterFailedMessage,
}: {
  generate: FieldGenerate
  type: BlockType
  metaLabel: string
  latest: { current: BlockBuilderLatest | null }
  currentLocale: string
  setExpanded: (blockId: string | null) => void
  setStarterType: (type: BlockType | null) => void
  changedDuringEditMessage: string
  starterFailedMessage: string
}): Promise<void> {
  const page = latest.current?.pageId
  try {
    const block = await generate.runBlock(
      type,
      `Write starter content for a ${metaLabel} section on this page.`
    )
    if (latest.current && !latest.current.generationAvailable) {
      toast.error(changedDuringEditMessage)
      return
    }
    insertLateBlock({ block, page, currentLocale, latest, setExpanded, changedDuringEditMessage })
  } catch (err) {
    if (!latest.current) return
    if (!(err instanceof PageSaveRefusedError)) {
      console.error(err)
      toast.error(starterFailedMessage)
    }
  } finally {
    if (latest.current) setStarterType(null)
  }
}

/**
 * A picker tile picture, from the one thumbnail template. Thumbnails are
 * best-effort: when the file is missing (the capture script has not run, or
 * an owner's new block), the tile shows the catalog's empty picture.
 */
export function BlockPickerPicture({
  type,
  icon: Icon,
}: {
  type: string
  icon: BlockMetadata["icon"]
}) {
  const t = useTranslations("blocks.catalog")
  const [missing, setMissing] = useState(false)
  const [pictureVersion, setPictureVersion] = useState("")
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      try { setPictureVersion(sessionStorage.getItem(`block-snapshot-version:${type}`) ?? "") } catch { /* Optional cache hint. */ }
    })
    function updated(event: Event) {
      const detail = (event as CustomEvent<SnapshotUpdatedDetail>).detail
      if (detail?.type === type) {
        active = false
        setPictureVersion(String(detail.version))
        setMissing(false)
      }
    }
    window.addEventListener(SNAPSHOT_UPDATED_EVENT, updated)
    return () => {
      active = false
      window.removeEventListener(SNAPSHOT_UPDATED_EVENT, updated)
    }
  }, [type])

  if (missing)
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-muted-foreground">
        <Icon aria-hidden className="size-8 text-muted-foreground/60" />
        <span className="flex items-center gap-1 text-xs">
          <ImageOff aria-hidden className="size-3.5 text-muted-foreground/60" />
          {t("noSnapshot")}
        </span>
      </div>
    )
  return (
    <Image
      src={`${thumbnailUrl(type)}${pictureVersion ? `?v=${encodeURIComponent(pictureVersion)}` : ""}`}
      alt=""
      fill
      sizes="(min-width: 640px) 50vw, 100vw"
      // Skip next/image optimization: these PNGs are already sized for the
      // tile (2048×1152 @ 2x dpr). Letting Next re-encode them softens text.
      unoptimized
      className="object-contain"
      onError={() => setMissing(true)}
    />
  )
}

export function BlockBuilder({
  title,
  pageId,
  contentEpoch,
  otherLocales,
  blocks,
  onChange,
  currentLocale,
  defaultLocale = currentLocale,
  sourceBlocks,
  translate,
  generate,
  pickerOpen,
  onPickerOpenChange,
  selectedBlockId,
  focusedFieldTarget,
  focusedFirstControlTarget,
  previewClickSelection,
  onSelectedBlockIdChange,
  archiveStateVerificationFailure = false,
  presentationCatalog,
  inMenu = false,
}: {
  title?: string
  /** In a panel of a menu: the picker stays shut until Add block. */
  inMenu?: boolean
  pageId?: string
  contentEpoch?: number
  otherLocales?: readonly string[]
  blocks: Block[]
  onChange: (next: Block[]) => void
  currentLocale: string
  defaultLocale?: string
  /** Source-locale blocks for per-field translation; matched by index + type. */
  sourceBlocks?: Block[]
  translate?: FieldTranslate
  generate?: FieldGenerate
  pickerOpen: boolean
  onPickerOpenChange: (open: boolean) => void
  selectedBlockId?: string | null
  focusedFieldTarget?: (BlockFieldFocusTarget & { isStillCurrent?: () => boolean }) | null
  focusedFirstControlTarget?: BlockFirstControlFocusTarget | null
  /** A click on a preview field selected this block: do not scroll to it. */
  previewClickSelection?: BlockPreviewClickSelection | null
  onSelectedBlockIdChange?: (blockId: string | null) => void
  archiveStateVerificationFailure?: boolean
  presentationCatalog?: BlockPresentationCatalog
}) {
  const sectionRegionsId = useId()
  const t = useTranslations("editor.blockBuilder")
  const tReady = useTranslations("blocks.ready")
  const tMedia = useTranslations("editor.mediaBrowser")
  const tMetadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const confirm = useConfirm()
  // Archived block types are retired from the picker (curation, not deletion).
  const observedArchivedTypesQuery = useQuery_experimental({
    query: api.cms.blocks.getArchivedBlockTypes,
    args: {},
  })
  const archivedTypesQuery = archiveStateVerificationFailure
    ? ({
        status: "error",
        error: new Error("Verification fixture forced archive read failure."),
      } as const)
    : observedArchivedTypesQuery
  const archivedTypes =
    archivedTypesQuery.status === "success" ? archivedTypesQuery.data : null
  // Source registration can precede the Convex watch push. Only the served
  // catalog confirms that a new occurrence will pass the backend validator.
  const registrationQuery = useResilientQuery(api.cms.blocks.getPresentationCatalog, {})
  // Its last answer: no answer yet offers nothing. The same for the states of the blocks.
  const registeredTypes = registrationQuery.data?.installedTypes ?? null
  const { states, asked } = useBlockStates()
  const isOffered = (type: string) =>
    asked && !!registeredTypes?.includes(type) && states[type] !== "waiting" && states[type] !== "failed"
  const moduleAvailability = useBlockModuleAvailability()
  const formModuleOff = useModuleGate("form").state === "off"
  const localTypes = activeBlockTypes(archivedTypes ?? []).filter(
    (type) =>
      isBlockModuleAvailable(readBlockDefinition(type), moduleAvailability) &&
      PICKER_BLOCK_ORIGINS.includes(readBlockMetadata(type)?.origin ?? "system")
  )
  const availableTypes = localTypes.filter(isOffered)
  function insertBlock(block: Block) {
    const state = latest.current
    if (!state) return false
    const { type } = readBlock(block)
    if (!isOffered(type)) {
      toast.error(tReady(states[type] === "waiting" ? "waiting" : "failed"))
      return false
    }
    state.onChange([...repairBlockIds(state.blocks), block])
    return true
  }
  const emptyWithNoTypes =
    blocks.length === 0 &&
    archivedTypesQuery.status === "success" &&
    localTypes.length === 0
  const pickerContext = JSON.stringify([pageId ?? null, currentLocale, contentEpoch ?? 0])
  const [dismissedPickerContext, setDismissedPickerContext] = useState<string | null>(null)
  const pickerVisible = !emptyWithNoTypes && (pickerOpen || (!inMenu && blocks.length === 0 && dismissedPickerContext !== pickerContext))
  const pickerRef = useRef<HTMLDivElement>(null)
  const addTriggerRef = useRef<HTMLButtonElement>(null)
  const pickerOpenerRef = useRef<HTMLElement | null>(null)
  const restorePickerFocus = useRef(false)
  const [savingIconsOf, setSavingIconsOf] = useState<BlockType | null>(null)
  const iconSave = useRef<Block | null>(null)
  if (!pickerVisible && savingIconsOf) setSavingIconsOf(null)
  useEffect(() => {
    if (pickerVisible) {
      if (document.activeElement instanceof HTMLElement && !pickerRef.current?.contains(document.activeElement))
        pickerOpenerRef.current = document.activeElement
      ;(pickerRef.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? pickerRef.current)?.focus()
    } else if (restorePickerFocus.current) {
      restorePickerFocus.current = false
      const opener = pickerOpenerRef.current
      ;(opener?.isConnected && opener !== document.body ? opener : addTriggerRef.current)?.focus()
    }
    // Closed in any way: a block that waits for its icons is not wanted any more.
    if (!pickerVisible) iconSave.current = null
  }, [pickerVisible])
  function closePicker() {
    restorePickerFocus.current = true
    setDismissedPickerContext(pickerContext)
    onPickerOpenChange(false)
  }
  const [expanded, setExpanded] = useState<string | null>(null)
  const [starterType, setStarterType] = useState<BlockType | null>(null)
  const savePastedIcons = useAction(api.cms.media.savePastedIcons)
  const rowSelectedBlockId = useRef<string | null>(null)
  const pressedRowId = useRef<string | null>(null)
  const rowRefs = useRef<Map<string, HTMLDivElement> | null>(null)
  if (rowRefs.current === null) {
    rowRefs.current = new Map()
  }
  const renderBlocks = withUniqueBlockRenderIds(blocks)
  const latest = useRef<BlockBuilderLatest | null>({
    blocks,
    currentLocale,
    onChange,
    onPickerOpenChange,
    generationAvailable: Boolean(generate),
    archivedTypes,
    selectedBlockId,
    onSelectedBlockIdChange,
  })
  const dragBaseline = useRef<{ locale: string; blocks: string } | null>(null)
  // A layout effect, not a passive one: TipTap's onUpdate reads options that
  // are assigned during render, so a keystroke can fire between a commit and
  // its passive effects. The baseline must already be this commit's blocks, or
  // updateBlock refuses a legitimate edit with the "block changed" toast.
  useLayoutEffect(() => {
    latest.current = {
      pageId,
      blocks,
      currentLocale,
      onChange,
      onPickerOpenChange,
      generationAvailable: Boolean(generate),
      archivedTypes,
      selectedBlockId,
      onSelectedBlockIdChange,
      insertBlock,
    }
    return () => {
      latest.current = null
    }
  })

  const { dragHandlers } = useDragReorder((from, to) => {
    const state = latest.current
    const baseline = dragBaseline.current
    if (!state || !baseline) return
    if (
      state.currentLocale !== baseline.locale ||
      JSON.stringify(state.blocks) !== baseline.blocks
    ) {
      toast.error(t("changedDuringEdit"))
      return
    }
    onChange(moveItem(repairBlockIds(state.blocks), from, to))
  })

  useEffect(() => {
    const repaired = repairBlockIds(blocks)
    if (repaired !== blocks) onChange(repaired)
  }, [blocks, onChange])

  // Each preview click counts once: a later keyboard or navigation selection
  // of the same block scrolls to it again.
  const handledPreviewClick = useRef<number | null>(null)
  const selectedByPreviewClick = useEffectEvent((blockId?: string | null) => {
    const click = previewClickSelection
    if (!click || click.nonce === handledPreviewClick.current) return false
    handledPreviewClick.current = click.nonce
    return click.blockId === blockId
  })
  useEffect(() => {
    const selectedFromRow = rowSelectedBlockId.current === selectedBlockId
    rowSelectedBlockId.current = null
    // Keep the control under the pointer between focus and click. A click on
    // a preview field keeps the preview under the pointer: the row shows as
    // selected without a scroll. The block button in the preview and
    // navigation selections still bring the whole row into view.
    const selectedFromPreviewClick = selectedByPreviewClick(selectedBlockId)
    if (!selectedBlockId || selectedFromPreviewClick || selectedFromRow) return
    rowRefs.current?.get(selectedBlockId)?.scrollIntoView({
      block: "nearest",
    })
  }, [selectedBlockId])

  useEffect(() => {
    if (!focusedFieldTarget) return
    const row = rowRefs.current?.get(focusedFieldTarget.blockId)
    if (!row) return
    const target = focusedFieldTarget
    const rowNode = row
    let stopReveal = () => {}
    function revealAfterClicks(field: HTMLElement) {
      stopReveal()
      stopReveal = revealAfterPreviewClicks(field)
    }
    function focusField(preferEditableOnly = false) {
      if (target.isStillCurrent?.() === false) return true
      const field = Array.from(
        rowNode.querySelectorAll<HTMLElement>("[data-block-field-path]")
      ).find((node) => node.dataset.blockFieldPath === target.fieldPath)
      if (!field) return false
      // A field may name its own target: a link's address input or media
      // button, not its link-type select (A2 walk 1).
      const primaryFocusable =
        field.querySelector<HTMLElement>("[data-field-focus]") ??
        (field.matches("input, textarea, select, [contenteditable='true']")
          ? field
          : field.querySelector<HTMLElement>(
              "input, textarea, select, [contenteditable='true']"
            ))
      if (!primaryFocusable && preferEditableOnly) return false
      if (primaryFocusable) {
        revealAfterClicks(field)
        // A click in the preview names a text spot; a text input or a
        // rich-text editor puts its caret there, or selects the word (double
        // click) or the clicked paragraph (triple click: an input's value, a
        // textarea's line). Anything else keeps its last caret position.
        if (
          target.textOffset === undefined ||
          !(
            placeInputCaret(
              primaryFocusable,
              target.textOffset,
              target.clickCount
            ) ||
            placeRichTextCaret(
              primaryFocusable,
              target.textOffset,
              target.clickCount
            )
          )
        )
          primaryFocusable.focus({ preventScroll: true })
        return true
      }
      // While a lazily loaded editor is still arriving, wait for it rather
      // than settling for a nearby button such as "Write with AI".
      if (field.querySelector("[data-block-field-loading]")) return false
      const focusable = field.matches("button, [tabindex]")
        ? field
        : field.querySelector<HTMLElement>(
            "button:not(:disabled), [tabindex]:not(:disabled)"
          )
      focusable?.focus({ preventScroll: true })
      revealAfterClicks(field)
      return Boolean(focusable) && document.activeElement === focusable
    }

    const stopWaiting = focusWhenReady(rowNode, focusField, target.atOnce)
    return () => {
      stopWaiting()
      stopReveal()
    }
  }, [focusedFieldTarget])

  useEffect(() => {
    if (!focusedFirstControlTarget) return
    const row = rowRefs.current?.get(focusedFirstControlTarget.blockId)
    if (!row) return
    const rowNode = row
    let stopReveal = () => {}
    const stopWaiting = focusWhenReady(rowNode, () => {
      const control = firstFormControl(rowNode)
      if (control === "loading") return false
      // A click on the block in the preview: focus at once, scroll only
      // after the click sequence, so nothing moves under the pointer.
      const focused = control ?? rowNode
      focused.focus({ preventScroll: true })
      stopReveal = revealAfterPreviewClicks(focused)
      return true
    })
    return () => {
      stopWaiting()
      stopReveal()
    }
  }, [focusedFirstControlTarget])

  function selectBlock(blockId: string | null, fromRow = false) {
    rowSelectedBlockId.current =
      fromRow && blockId !== selectedBlockId ? blockId : null
    onSelectedBlockIdChange?.(blockId)
  }

  const endPress = useEffectEvent((event: Event) => {
    const id = pressedRowId.current
    pressedRowId.current = null
    // Marking words can end outside the row: then no click comes to select it.
    if (id && event.type === "pointerup") {
      const row = rowRefs.current?.get(id)
      if (row?.querySelector("[data-block-field-path]:focus-within") && !row.contains(event.target as Node))
        selectBlock(id, true)
    }
  })
  useEffect(() => {
    const clear = (event: Event) => endPress(event)
    // Release can happen outside the row, and keyboard focus must never
    // inherit an abandoned pointer gesture. Do not cancel native activation.
    const events = ["pointerup", "pointercancel", "mouseup", "keydown"] as const
    for (const event of events) window.addEventListener(event, clear, true)
    window.addEventListener("blur", clear)
    return () => {
      for (const event of events) window.removeEventListener(event, clear, true)
      window.removeEventListener("blur", clear)
    }
  }, [])

  function addBlock(type: BlockType) {
    // Seed every newly-added block with the descriptor's sample content (the
    // same data the thumbnail/sim renders), so an editor never lands on an
    // empty checkerboard — handoff Track 1. Editors override from there.
    // The tab language picks the descriptor's localized sample copy.
    const sample = createSampleBlock(type, { locale: currentLocale }), block = currentLocale === defaultLocale ? sample : withOwnConsents([sample])[0]!
    const files = new Set<string>()
    mapPastedIcons(block, (file) => files.add(file))
    if (files.size) return void addBlockWithIcons(block, [...files])
    if (!insertBlock(block)) return
    setExpanded(readBlock(block).id)
    selectBlock(readBlock(block).id)
    onPickerOpenChange(false)
  }

  /** The drawings of a pasted section become files in Media first: a page never holds a drawing. */
  async function addBlockWithIcons(block: Block, files: string[]) {
    if (iconSave.current) return
    iconSave.current = block
    setSavingIconsOf(readBlock(block).type)
    // The pressed button is off now, and would keep Escape from the picker.
    pickerRef.current?.focus()
    const saved = await savePastedIcons({ files }).catch((error: unknown) => {
      console.error(error)
      return null
    })
    if (!latest.current || iconSave.current !== block) return
    if (!saved) toast.error(tMedia("uploadFailed"))
    iconSave.current = null
    setSavingIconsOf(null)
    insertLateBlock({
      block: mapPastedIcons(block, (file) => saved?.[files.indexOf(file)] ?? ""),
      page: pageId, currentLocale, latest, setExpanded, changedDuringEditMessage: t("changedDuringEdit"),
    })
  }

  async function addStarterBlock(type: BlockType) {
    if (!generate || starterType) return
    const meta = readBlockMetadata(type)
    const metaLabel = meta?.label ?? type
    setStarterType(type)
    await runStarterBlockGeneration({
      generate,
      type,
      metaLabel,
      latest,
      currentLocale,
      setExpanded,
      setStarterType,
      changedDuringEditMessage: t("changedDuringEdit"),
      starterFailedMessage: t("starterFailed"),
    })
  }

  function updateBlock(previous: Block, next: Block) {
    const baseline = captureBlockOccurrence(
      [previous],
      currentLocale,
      readBlock(previous).id
    )
    const state = latest.current
    const current =
      state &&
      baseline &&
      currentBlockOccurrence(state.blocks, state.currentLocale, baseline)
    if (!state || !current) {
      toast.error(t("changedDuringEdit"))
      return
    }
    state.onChange(
      state.blocks.map((block) =>
        block === current
          ? Object.assign({}, next, { id: readBlock(current).id })
          : block
      )
    )
  }

  async function removeBlock(index: number) {
    const block = renderBlocks[index]
    const baseline = captureBlockOccurrence(
      blocks,
      currentLocale,
      readBlock(block).id
    )
    if (!baseline) {
      toast.error(t("removeUnavailable"))
      return
    }
    const label =
      adminBlockMetadata(readBlock(block).type, adminLocale)?.label ??
      readBlock(block).type
    const locale = currentLocale?.toUpperCase() ?? t("thisLocale")
    const ok = await confirm({
      title: t("removeConfirm.title", { label, locale }),
      ...(inMenu ? {} : { description: t("removeConfirm.description") }),
      confirmText: t("removeConfirm.action"),
      destructive: true,
    })
    if (!ok) return
    const state = latest.current
    if (!state) {
      toast.error(t("removeUnavailable"))
      return
    }
    const current = currentBlockOccurrence(
      state.blocks,
      state.currentLocale,
      baseline
    )
    if (!current) {
      toast.error(t("changedDuringEdit"))
      return
    }
    state.onChange(state.blocks.filter((block) => block !== current))
    if (state.selectedBlockId === readBlock(current).id)
      state.onSelectedBlockIdChange?.(null)
  }

  return (
    // The wrapper handles Escape bubbled from the existing picker controls.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="space-y-3" data-preview-sidebar onKeyDown={(event) => {
      if (pickerVisible && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        closePicker()
      }
    }}>
      {blocks.length === 0 && title && (
        <h3 className="text-[1.75rem] leading-tight font-semibold tracking-tight break-words">
          {title}
        </h3>
      )}
      {emptyWithNoTypes && (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}

      {renderBlocks.map((block, i) => {
        // A retired/renamed block type may still be stored on the page; fall
        // back to a generic label + icon so the row (and its remove control)
        // still renders instead of crashing the whole builder.
        const meta = adminBlockMetadata(readBlock(block).type, adminLocale)
        const Icon = meta?.icon ?? AlertTriangle
        const label = meta?.label ?? readBlock(block).type
        const sectionName = t("sectionName", { label, position: i + 1 })
        const regionId = `${sectionRegionsId}-${readBlock(block).id}`
        const selected = selectedBlockId === readBlock(block).id
        const isOpen = expanded === readBlock(block).id || selected
        const disabled = readBlock(block).enabled === false
        const drag = dragHandlers(i)
        return (
          <div
            key={`${currentLocale}:${readBlock(block).id}`}
            ref={(node) => {
              if (node) rowRefs.current?.set(readBlock(block).id, node)
              else rowRefs.current?.delete(readBlock(block).id)
            }}
            tabIndex={-1}
            // The mouse events of a touch come after its pointer events, so the
            // press is noted here. A native list opens on the press itself.
            onMouseDownCapture={(event) => {
              pressedRowId.current =
                event.button === 0 && !(event.target instanceof HTMLSelectElement)
                  ? readBlock(block).id
                  : null
            }}
            onClickCapture={(event) => {
              pressedRowId.current = null
              if (
                event.target instanceof Element &&
                event.target.closest(
                  "[data-block-reorder], [data-block-disclosure]"
                )
              )
                return
              selectBlock(readBlock(block).id, true)
            }}
            onFocusCapture={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("[data-block-reorder]")
              )
                return
              // A press moves the focus before its click or drag. Selecting now
              // closes another row, and the pressed button or the drop target
              // moves away: the click selects. Keyboard focus selects at once.
              if (pressedRowId.current === readBlock(block).id) return
              selectBlock(readBlock(block).id, true)
            }}
            // No `overflow-hidden` here: it would clip the rich-text editor's
            // sticky toolbar, preventing it from pinning to the top of the
            // scroll container while editing a long block.
            className={`rounded-lg border bg-card transition-[border-color,box-shadow] ${
              selected ? "border-primary/60 ring-2 ring-primary/15" : ""
            }`}
          >
            <div
              {...drag}
              role="group"
              aria-label={t("drag")}
              onDragStart={() => {
                dragBaseline.current = {
                  locale: currentLocale,
                  blocks: JSON.stringify(blocks),
                }
                drag.onDragStart()
              }}
              onDrop={() => {
                drag.onDrop()
                dragBaseline.current = null
                pressedRowId.current = null
              }}
              onDragEnd={() => {
                drag.onDragEnd()
                dragBaseline.current = null
                pressedRowId.current = null
              }}
              className={`flex flex-wrap items-center gap-2 p-3 ${disabled ? "opacity-60" : ""}`}
            >
              <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" />
              <button
                type="button"
                data-block-disclosure=""
                onClick={() => {
                  const shouldCollapse = isOpen && selected
                  selectBlock(shouldCollapse ? null : readBlock(block).id, true)
                  setExpanded(shouldCollapse ? null : readBlock(block).id)
                }}
                aria-expanded={isOpen}
                aria-controls={regionId}
                className="flex min-w-[150px] flex-1 items-center gap-2 text-left"
              >
                {isOpen ? (
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                )}
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate text-sm font-medium">{label}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {i + 1}
                </span>
              </button>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChange(moveItem(repairBlockIds(blocks), i, i - 1))}
                  disabled={i === 0}
                  data-block-reorder=""
                  aria-label={t("moveUp", { label: sectionName })}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(moveItem(repairBlockIds(blocks), i, i + 1))}
                  disabled={i === renderBlocks.length - 1}
                  data-block-reorder=""
                  aria-label={t("moveDown", { label: sectionName })}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowDown className="size-4" />
                </button>
                {inMenu ? (
                  // The sign of a menu item and of a link: pressed is hidden.
                  <Toggle
                    size="sm"
                    pressed={disabled}
                    onPressedChange={(hidden) =>
                      updateBlock(
                        block,
                        Object.assign({}, block, { enabled: !hidden })
                      )
                    }
                    aria-label={t("disableNamed", { label: sectionName })}
                    title={t("disable")}
                  >
                    <EyeOff className="size-4" />
                  </Toggle>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      updateBlock(
                        block,
                        Object.assign({}, block, { enabled: disabled })
                      )
                    }
                    aria-label={t(disabled ? "enableNamed" : "disableNamed", {
                      label: sectionName,
                    })}
                    title={disabled ? t("enable") : t("disable")}
                    className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {disabled ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeBlock(i)}
                  aria-label={t("removeNamed", { label: sectionName })}
                  title={t("remove")}
                  className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
            {formModuleOff && needsForms(readBlockDefinition(readBlock(block).type)) && (
              <p className="px-4 pb-3 text-xs text-muted-foreground">
                {t("formModuleOff")}
              </p>
            )}
            <div id={regionId} className="border-t p-4" hidden={!isOpen}>
              <KeptWhileTagsPending open={isOpen}>
                <ImageFieldLocaleProvider locale={currentLocale}>
                  <BlockEditor
                    block={block}
                    onChange={(next) => updateBlock(block, next)}
                    locale={currentLocale}
                    // Cross-locale correspondence by *ordinal among same type*: the
                    // Nth block of a type here maps to the Nth block of that type in
                    // the source. Plain index breaks on independently-authored pages
                    // (e.g. a source locale with an extra leading block of another
                    // type); ordinal survives that. No same-type peer → undefined,
                    // which correctly hides per-field translation.
                    sourceBlock={nthOfTypeInSource(blocks, sourceBlocks, i)}
                    translate={translate}
                    generate={generate}
                    presentationCatalog={presentationCatalog}
                    presentationContext={{
                      pageId,
                      contentEpoch,
                      pageTitle: title,
                      occurrenceLabel: `${label} #${blocks.slice(0, i + 1).filter((peer) => readBlock(peer).type === readBlock(block).type).length}`,
                      locale: currentLocale,
                      otherLocales,
                    }}
                  />
                </ImageFieldLocaleProvider>
              </KeptWhileTagsPending>
            </div>
          </div>
        )
      })}

      {/* Type picker */}
      {pickerVisible ? (
        <div ref={pickerRef} tabIndex={-1} className="space-y-2 rounded-lg border p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">{t("chooseType")}</p>
            {(inMenu || blocks.length > 0) && (
              <button
                type="button"
                onClick={closePicker}
                className="text-xs text-muted-foreground hover:underline"
              >
                {t("cancel")}
              </button>
            )}
          </div>
          {(archivedTypesQuery.status === "pending" || !asked || (registrationQuery.status === "pending" && !registeredTypes)) && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-md bg-muted/50 p-3 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" />
              {t("checkingTypes")}
            </div>
          )}
          {(archivedTypesQuery.status === "error" || (registrationQuery.error && !registeredTypes)) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{t("typesUnavailable")}</span>
            </div>
          )}
          <BlockStateNote types={Object.keys(states)} states={states} />
          <div className="space-y-4">
            {BLOCK_GROUPS.map((group) => {
              if (archivedTypesQuery.status !== "success") return null
              const types = availableTypes.filter(
                (type) => readBlockMetadata(type)?.group === group.id
              )
              if (types.length === 0) return null
              return (
                <div key={group.id} className="space-y-2">
                  <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {adminBlockGroupLabel(group.id, group.label, tMetadata)}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {types.map((type) => {
                      const meta = adminBlockMetadata(type, adminLocale)
                      const Icon = meta?.icon ?? AlertTriangle
                      const label = meta?.label ?? type
                      return (
                        <div
                          key={type}
                          className="flex flex-col items-stretch gap-2 rounded-md border p-2 text-left transition-colors hover:border-ring hover:bg-accent/50"
                        >
                          <div className="relative aspect-[16/9] overflow-hidden rounded-sm border bg-muted">
                            <BlockPickerPicture type={type} icon={Icon} />
                          </div>
                          <div className="flex items-start gap-2 px-1 pb-1">
                            <Icon
                              aria-hidden
                              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium">
                                {label}
                              </div>
                              <div className="line-clamp-2 text-xs text-muted-foreground">
                                {meta?.description ?? ""}
                              </div>
                            </div>
                          </div>
                          <div
                            className={`grid gap-2 px-1 pb-1 ${generate && generate.writesBlock?.(type) !== false ? "grid-cols-2" : "grid-cols-1"}`}
                          >
                            <button
                              type="button"
                              aria-label={`${t("sample")} — ${label}`}
                              onClick={() => addBlock(type)}
                              disabled={starterType !== null || savingIconsOf !== null}
                              className="inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {savingIconsOf === type ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Plus aria-hidden className="size-3.5" />}
                              {t("sample")}
                            </button>
                            {generate && generate.writesBlock?.(type) !== false && (
                              <button
                                type="button"
                                aria-label={`${t("starter")} — ${label}`}
                                onClick={() => void addStarterBlock(type)}
                                disabled={starterType !== null || savingIconsOf !== null}
                                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {starterType === type ? (
                                  <Loader2
                                    aria-hidden
                                    className="size-3.5 animate-spin"
                                  />
                                ) : (
                                  <WandSparkles
                                    aria-hidden
                                    className="size-3.5"
                                  />
                                )}
                                {t("starter")}
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        !emptyWithNoTypes && (
          <button
            ref={addTriggerRef}
            type="button"
            onClick={(event) => {
              pickerOpenerRef.current = event.currentTarget
              onPickerOpenChange(true)
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/50"
          >
            <Plus className="size-3.5" />
            {t("add")}
          </button>
        )
      )}
    </div>
  )
}
