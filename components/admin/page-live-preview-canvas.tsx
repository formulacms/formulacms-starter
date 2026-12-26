"use client"

import { RICH_TEXT_PROSE_CLASSES } from "@/lib/rich-text/basic-text-paste"

import type { Editor } from "@tiptap/core"
import type { PreviewToolbarInfo } from "./rich-text-editor"

import type { PageHeadingContent } from "@/convex/lib/contentTypes/perLanguageFields"

import { readBlockDefinition } from "@/convex/lib/blocks"
import { isRequiredField } from "@/convex/lib/blocks/requiredFields"
import { isPrimitiveValueEmpty, isUploadedIconValue } from "@/convex/lib/blocks/primitives"
import { readBlock } from "@/convex/lib/blocks/identity"
import {
  atTitleLevel,
  storedTitleLevel,
  toFieldShape,
  mergeRemovedLinks,
  type RemovedRichTextLink,
} from "@/convex/lib/richtext/shape"

import {
  resolvePageOutline,
  pageHeadingModeFor,
} from "@/lib/blocks/page-outline"

import {
  adminFieldMetadata,
  adminBlockMetadata,
} from "@/lib/i18n/admin-metadata"

import {
  cloneElement,
  isValidElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import { flushSync } from "react-dom"
import { useLocale, useTranslations } from "next-intl"
import {
  type ImageField,
  type Primitive,
  type Block,
} from "@/convex/lib/blocks"
import { withUniqueBlockRenderIds } from "@/convex/lib/blocks/identity"
import {
  resolveFieldContract,
  type FieldContract,
  type ResolvedFieldContract,
} from "@/convex/lib/richtext/contracts"
import { PAGE_HEADING_HOST_OCCURRENCE } from "@/components/block-kit"
import { PageHeadingHost } from "@/components/blocks/_shared/page-heading-host"
import { BlockList, blocksForOutline } from "@/components/blocks/block-list"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { drawParts } from "@/lib/blocks/open-parts"
import {
  parseFieldPath,
  setValueAtFieldPath,
} from "./page-editor/lib/field-path"
import { cn } from "@/lib/utils"
import type {
  PreviewActiveEditHandle,
  PreviewFieldSelection,
  PreviewInlineActivationResult,
  PreviewInlineEditCommit,
} from "./visual-editing-types"
import {
  capturePageField,
  descriptorAt,
  applyPageField,
  rebasePageField,
  reconcilePageFieldEcho,
  isInPlacePlainText,
  isPreviewEditableContract,
  isPrimaryListPath,
} from "./page-editor/lib/page-inline-draft"
import {
  applyPageHeadingCommit,
  capturePageHeading,
  isPageHeadingTarget,
  type PreviewInlineSession,
} from "./preview-inline-session"
import {
  nextPendingClick,
  readPreviewClick,
  type PreviewClickPoint,
} from "./rich-text-caret"

type InlineEditorComponent =
  typeof import("./preview-inline-editor").PreviewInlineEditor

let inlineEditorLoad: Promise<InlineEditorComponent> | null = null

/**
 * Loads the in-place editor's code once, as soon as editing in the preview is
 * on. Not `next/dynamic` or `React.lazy`: their Suspense fallback would empty
 * the field (`loading` gets no field props) and React holds a revealed
 * Suspense boundary back for up to 300 ms. Until the code is here the field
 * keeps its rendered text, so clicks keep landing on the same words.
 */
function loadPreviewInlineEditor() {
  inlineEditorLoad ??= import("./preview-inline-editor").then(
    (module) => module.PreviewInlineEditor,
    (error: unknown) => {
      inlineEditorLoad = null
      throw error
    }
  )
  return inlineEditorLoad
}

type PreviewFieldTarget = {
  fieldPath: string
  label: string
  kind: "text" | "richText" | "image" | "icon"
  text?: string
  url?: string
  alt?: string
  /** Source PM-JSON value for richText targets — used as the editor's seed
   *  so existing marks survive inline editing. */
  value?: string
  /** The installed descriptor profile; direct editing must never widen it. */
  profile?: FieldContract
  resolvedContract?: ResolvedFieldContract
  /** A one-line plain text field, edited in place like a title. */
  plainLine?: boolean
  maxLength?: number
  /** A required field still empty: the kit keeps its host as a marked slot. */
  emptyRequired?: boolean
  /** The empty icon draws its own placeholder; the slot adds no visible text. */
  iconPlaceholder?: boolean
  isEmptyRequired?: (value: string) => boolean
}

type PreviewFieldMatch = {
  target: PreviewFieldTarget
  element: HTMLElement
  point?: PreviewClickPoint
}

/** The field selection a preview click reports: one click is the default,
 *  only a double or triple click says so. */
function previewFieldSelection(
  blockId: string,
  fieldPath: string,
  result?: PreviewInlineActivationResult,
  click?: PreviewClickPoint
): PreviewFieldSelection {
  const clickCount = click?.clickCount
  return {
    blockId,
    fieldPath,
    ...(result?.status === "activated" ? { inlineEditing: true } : {}),
    ...(click?.textOffset !== undefined
      ? { textOffset: click.textOffset }
      : {}),
    ...(clickCount === 2 || clickCount === 3 ? { clickCount } : {}),
  }
}

function inlineActivationDiagnostic(
  message: string,
  details: Record<string, unknown> = {}
) {
  if (process.env.NODE_ENV === "development")
    console.info(
      `[Page inline activation] ${message} ${JSON.stringify(details)}`
    )
}

function diagnosticElement(target: EventTarget | null) {
  if (!(target instanceof Element))
    return { nodeType: target instanceof Node ? target.nodeType : null }
  return {
    tag: target.tagName,
    field: target.getAttribute("data-preview-field"),
    profile: target.getAttribute("data-preview-inline-contract"),
    inlineEditor: target.hasAttribute("data-preview-inline-editor"),
  }
}

function normalizeText(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim()
}

function compactText(value: string) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
}

function containsText(haystack: string, needle: string) {
  return haystack.indexOf(needle) !== -1
}

function richTextPlainText(value: string) {
  if (!value.trim()) return ""
  try {
    const parsed = JSON.parse(value) as unknown
    const parts: string[] = []
    function walk(node: unknown) {
      if (!node || typeof node !== "object") return
      const record = node as { text?: unknown; content?: unknown }
      if (typeof record.text === "string") parts.push(record.text)
      if (Array.isArray(record.content)) record.content.forEach(walk)
    }
    walk(parsed)
    return normalizeText(parts.join(" "))
  } catch {
    return normalizeText(value.replace(/<[^>]+>/g, " "))
  }
}

/** A field's admin label from its primitive, key and path in the block. */
type PreviewFieldLabel = (def: Primitive, name: string, path: string) => string

function collectPreviewTargets(
  def: Primitive,
  value: unknown,
  fieldPath: string,
  label: string,
  targets: PreviewFieldTarget[],
  fieldLabel: PreviewFieldLabel,
  required: (fieldPath: string) => boolean = () => false
) {
  switch (def.kind) {
    case "text": {
      const text = typeof value === "string" ? normalizeText(value) : ""
      // An empty required field keeps a slot the owner can write into.
      const emptyRequired = !text && required(fieldPath)
      if (text || emptyRequired) {
        targets.push({
          fieldPath,
          label,
          kind: "text",
          text,
          value: typeof value === "string" ? value : "",
          ...(emptyRequired ? { emptyRequired } : {}),
          ...(required(fieldPath) ? { isEmptyRequired: (value: string) => isPrimitiveValueEmpty(def, value) } : {}),
          ...(isInPlacePlainText(def)
            ? {
                plainLine: true,
                maxLength: (def.config as { maxLength?: number }).maxLength,
              }
            : {}),
        })
      }
      return
    }
    case "richText": {
      const raw = typeof value === "string" ? value : ""
      const text = richTextPlainText(raw)
      const resolvedContract = resolveFieldContract(def.config)
      // Never for a title: an empty heading keeps no slot (page outline).
      const empty = isPrimitiveValueEmpty(def, raw)
      const emptyRequired =
        empty && resolvedContract.contract !== "title" && required(fieldPath)
      if (!empty || emptyRequired) {
        const profile = resolvedContract.contract
        // All profiles remain form-selectable; direct canvas editing is
        // qualified only for explicitly instrumented supported renderers.
        targets.push({
          fieldPath,
          label,
          kind: "richText",
          text,
          value: raw,
          profile,
          resolvedContract,
          ...(emptyRequired ? { emptyRequired } : {}),
          ...(resolvedContract.contract !== "title" && required(fieldPath)
            ? { isEmptyRequired: (value: string) => isPrimitiveValueEmpty(def, value) }
            : {}),
        })
      }
      return
    }
    case "icon": {
      // A click on a drawn icon selects the field; the form's picker edits it.
      const name = typeof value === "string" ? value : ""
      const filled = name.trim() ||
        (isUploadedIconValue(value) && typeof value.url === "string" && value.url.trim())
      const emptyRequired = !filled && required(fieldPath)
      const iconPlaceholder = def.config.showsPlaceholder === true && isPrimitiveValueEmpty(def, value)
      if (filled || emptyRequired || (iconPlaceholder && typeof value === "string"))
        targets.push({
          fieldPath,
          label,
          kind: "icon",
          value: name,
          ...(emptyRequired ? { emptyRequired } : {}),
          ...(iconPlaceholder ? { iconPlaceholder } : {}),
        })
      return
    }
    case "image": {
      const image = value as ImageField | undefined
      if (image?.url) {
        targets.push({
          fieldPath,
          label,
          kind: "image",
          url: image.url,
          alt: image.alt,
        })
      }
      return
    }
    case "group": {
      const fields = def.config.fields as Record<string, Primitive>
      const obj =
        value && typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {}
      for (const [key, child] of Object.entries(fields)) {
        collectPreviewTargets(
          child,
          obj[key],
          `${fieldPath}.${key}`,
          fieldLabel(child, key, `${fieldPath}.${key}`),
          targets,
          fieldLabel,
          required
        )
      }
      return
    }
    case "list": {
      const itemDef = def.config.item as Primitive
      const items = Array.isArray(value) ? value : []
      items.forEach((item, index) => {
        collectPreviewTargets(
          itemDef,
          item,
          `${fieldPath}.${index}`,
          `${label} ${index + 1}`,
          targets,
          fieldLabel,
          required
        )
      })
      return
    }
  }
}

function previewTargetsForBlock(
  block: Block,
  labels: { primary: string; items: string },
  fieldLabel: PreviewFieldLabel
): PreviewFieldTarget[] {
  const def = readBlockDefinition(readBlock(block).type)
  if (!def) return []
  const targets: PreviewFieldTarget[] = []
  const required = (fieldPath: string) =>
    isRequiredField(def, fieldPath, readBlock(block))
  collectPreviewTargets(
    def.primary,
    readBlock(block).primary,
    "primary",
    labels.primary,
    targets,
    fieldLabel,
    required
  )
  if (def.items !== undefined && "items" in block) {
    collectPreviewTargets(
      def.items,
      (block as { items?: unknown[] }).items,
      "items",
      labels.items,
      targets,
      fieldLabel,
      required
    )
  }
  return targets
}

function bestTextTarget(text: string, targets: PreviewFieldTarget[]) {
  const clicked = normalizeText(text).toLowerCase()
  if (clicked.length < 2 || clicked.length > 500) return null
  const compactClicked = compactText(clicked)
  const matches: PreviewFieldTarget[] = []
  for (const target of targets) {
    if (!target.text) continue
    const candidate = normalizeText(target.text).toLowerCase()
    const compactCandidate = compactText(candidate)
    if (candidate.length < 2) continue
    const exact = candidate === clicked
    const compactContains =
      compactCandidate.length >= 2 &&
      compactClicked.length >= 2 &&
      (containsText(compactCandidate, compactClicked) ||
        containsText(compactClicked, compactCandidate))
    const contains =
      exact ||
      containsText(candidate, clicked) ||
      containsText(clicked, candidate) ||
      compactContains
    if (!contains) continue
    matches.push(target)
  }
  return matches.length === 1 ? matches[0] : null
}

function bestImageTarget(element: HTMLElement, targets: PreviewFieldTarget[]) {
  const image = element.closest("img")
  if (!image) return null
  const src = image.getAttribute("src") ?? ""
  const alt = image.getAttribute("alt") ?? ""
  const matches = targets.filter(
    (target) =>
      target.kind === "image" &&
      ((target.url &&
        (containsText(src, target.url) || containsText(target.url, src))) ||
        (!!target.alt && target.alt === alt))
  )
  return matches.length === 1 ? matches[0] : null
}

function imageMatchFromClick(
  element: HTMLElement,
  targets: PreviewFieldTarget[]
): PreviewFieldMatch | null {
  const image = element.closest("img")
  if (!image) return null
  const target = bestImageTarget(element, targets)
  return target ? { target, element: image } : null
}

function fieldMatchFromClick(
  root: HTMLElement,
  target: EventTarget,
  targets: PreviewFieldTarget[]
): PreviewFieldMatch | null {
  if (!(target instanceof HTMLElement)) return null
  const explicit = target.closest<HTMLElement>("[data-preview-field]")
  if (explicit && root.contains(explicit)) {
    const field = targets.find(
      (entry) => entry.fieldPath === explicit.dataset.previewField
    )
    return field ? { target: field, element: explicit } : null
  }
  // Migrated kit renderers resolve fields only by descriptor-bound markers.
  // An empty gap or unmarked wrapper inside one must not fall back to text.
  if (root.querySelector("[data-preview-field-kit='true']")) return null
  const imageMatch = imageMatchFromClick(target, targets)
  if (imageMatch) return imageMatch

  const interactive = target.closest("a, button, [role='button']")
  if (interactive && root.contains(interactive)) {
    const match = bestTextTarget(interactive.textContent ?? "", targets)
    // An unbound control must not fall through to a neighbouring heading field.
    return match ? { target: match, element: interactive as HTMLElement } : null
  }

  let cursor: HTMLElement | null = target
  while (cursor && cursor !== root) {
    const match = bestTextTarget(cursor.textContent ?? "", targets)
    if (match) {
      // The whole heading extends its inline span's click target. Other fuzzy
      // ancestor matches keep their existing form-only selection behaviour.
      if (!/^H[1-6]$/.test(cursor.tagName))
        return { target: match, element: cursor }
      const descendants = [
        ...cursor.querySelectorAll<HTMLElement>("[data-preview-field]"),
      ]
      if (descendants.length > 1) return null
      const field = descendants[0]
      return {
        target: match,
        element:
          field?.tagName === "SPAN" &&
          field.dataset.previewField === match.fieldPath
            ? field
            : cursor,
      }
    }
    cursor = cursor.parentElement
  }
  return null
}

/**
 * The in-place editor a matched field host opens, or null when the field is
 * edited in the form: a title, inline, basic or full rich-text field, or a one-line
 * plain text field ("plain"), on its own marked host and outside a primary
 * list. Multiline text, images and list rows stay in the form.
 */
function inPlaceMode(
  block: Block,
  { target, element }: PreviewFieldMatch
): FieldContract | "plain" | null {
  if (element.dataset.previewField !== target.fieldPath) return null
  const def = readBlockDefinition(readBlock(block).type)
  if (def && isPrimaryListPath(def.primary, target.fieldPath)) return null
  const marker = element.dataset.previewInlineContract
  if (target.kind === "text")
    return target.plainLine && marker === "plain" ? "plain" : null
  const profile = target.profile
  if (
    target.kind !== "richText" ||
    !profile ||
    !isPreviewEditableContract(profile)
  )
    return null
  return marker === profile || (profile === "title" && marker === "inline")
    ? profile
    : null
}

const KEYBOARD_FOCUS = "data-preview-keyboard-focus"

/** Whether an element has a rendered, visible box (MDN Element.checkVisibility). */
function isRendered(node: Element) {
  const view = node.ownerDocument.defaultView
  let probe = node
  // A `display: contents` host has no box of its own; its parent shows it.
  while (probe.parentElement && view?.getComputedStyle(probe).display === "contents")
    probe = probe.parentElement
  if (typeof probe.checkVisibility === "function")
    return probe.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })
  // No checkVisibility (jsdom): `visibility` is inherited, so the host's own
  // computed value covers a hidden ancestor.
  return view?.getComputedStyle(probe).visibility !== "hidden"
}

const HIDDEN_FIELD = "[hidden], [inert], [aria-hidden='true']"

/**
 * A field the block does not render now, such as a closed FAQ answer, takes
 * no entry: it cannot take focus. A block that is not rendered itself (the
 * preview is hidden) keeps its entries, which no tab stop reaches anyway.
 */
function isShownField(node: HTMLElement, root: Element) {
  const hidden = node.closest(HIDDEN_FIELD)
  if (hidden && root.contains(hidden)) return false
  return !isRendered(root) || isRendered(node)
}

/** A block occurrence's shown in-place field hosts in reading (DOM) order, by path. */
function editableFieldHosts(root: Element | null | undefined) {
  const hosts = new Map<string, HTMLElement>()
  if (!root) return hosts
  for (const node of root.querySelectorAll<HTMLElement>(
    "[data-preview-field][data-preview-inline-contract]"
  )) {
    const path = node.dataset.previewField ?? ""
    const marker = node.dataset.previewInlineContract
    if (hosts.has(path) ||
      (marker !== "plain" && !isPreviewEditableContract(marker as FieldContract)) ||
      !isShownField(node, root)) continue
    hosts.set(path, node)
  }
  return hosts
}

const entryOrder = (root: Element | null | undefined) =>
  [...editableFieldHosts(root).keys()].join("\n")

// Attribute changes that show or hide a field inside a block: a disclosure's
// state, `open` on <details>, and the hiding attributes and classes.
const DISCLOSURE_ATTRIBUTES = ["data-state", "open", "hidden", "inert", "aria-hidden", "class", "style"]

function clearKeyboardFocus(root: Element | null | undefined) {
  for (const node of root?.querySelectorAll(`[${KEYBOARD_FOCUS}]`) ?? [])
    node.removeAttribute(KEYBOARD_FOCUS)
}

/**
 * One visually hidden native button per in-place field, rendered beside the
 * block button and outside the block's own markup, so a field inside a link,
 * button or accordion trigger never nests interactive content. Enter or F2
 * opens the field; Escape returns to the block button. The order follows the
 * rendered fields, which only the committed DOM knows.
 */
function PreviewFieldEntries({
  blockId,
  targets,
  labelFor,
  onOpen,
}: {
  blockId: string
  targets: PreviewFieldTarget[]
  labelFor: (target: PreviewFieldTarget) => string
  onOpen: (target: PreviewFieldTarget, element: HTMLElement) => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  const [order, setOrder] = useState("")
  useLayoutEffect(() => {
    const root = host.current?.parentElement
    const next = entryOrder(root)
    if (next !== order) setOrder(next)
    // Keep the outline on the focused entry's field across renders; drop it
    // when the entries leave (a deselected block fires no blur).
    const active = root?.ownerDocument.activeElement
    const path = active && host.current?.contains(active)
      ? active.getAttribute("data-preview-keyboard-entry") : null
    if (path) editableFieldHosts(root).get(path)?.setAttribute(KEYBOARD_FOCUS, "")
    return () => clearKeyboardFocus(root)
  })
  // A block's own state can show or hide fields without a render here (an
  // accordion opens or closes): measure again. A closing panel keeps its
  // visibility until its transition ends, so measure then too, and when the
  // preview width changes (responsive classes such as `hidden md:block`).
  useEffect(() => {
    const root = host.current?.parentElement
    if (!root) return
    const view = root.ownerDocument.defaultView
    const measure = () => setOrder(entryOrder(root))
    const observer = new MutationObserver(measure)
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: DISCLOSURE_ATTRIBUTES })
    root.addEventListener("transitionend", measure)
    root.addEventListener("transitioncancel", measure)
    view?.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      root.removeEventListener("transitionend", measure)
      root.removeEventListener("transitioncancel", measure)
      view?.removeEventListener("resize", measure)
    }
  }, [])
  const field = (path: string) => editableFieldHosts(host.current?.parentElement).get(path)
  const shown = order
    ? order.split("\n").flatMap((path) => {
        const target = targets.find((entry) => entry.fieldPath === path)
        return target ? [target] : []
      })
    : []
  return (
    <span ref={host} data-preview-chrome="" className="contents">
      {shown.map((target) => {
        const path = target.fieldPath
        const open = () => {
          const element = field(path)
          if (element) onOpen(target, element)
        }
        return (
          <button
            key={path}
            type="button"
            className="sr-only"
            data-preview-keyboard-field=""
            data-preview-keyboard-entry={path}
            data-preview-field-owner={path === "page.heading" ? "page" : blockId}
            tabIndex={0}
            aria-label={labelFor(target)}
            onFocus={() => {
              clearKeyboardFocus(host.current?.parentElement)
              const element = field(path)
              element?.scrollIntoView?.({ block: "nearest" })
              element?.setAttribute(KEYBOARD_FOCUS, "")
            }}
            onBlur={() => clearKeyboardFocus(host.current?.parentElement)}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              open()
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === "Escape") {
                event.preventDefault()
                event.stopPropagation()
                host.current?.closest("[data-preview-block-occurrence]")
                  ?.querySelector<HTMLButtonElement>("[data-preview-block-control]")
                  ?.focus({ preventScroll: true })
              } else if (event.key === "Enter" || event.key === "F2") {
                event.preventDefault()
                event.stopPropagation()
                open()
              }
            }}
          />
        )
      })}
    </span>
  )
}

function AdminBlockPreviewZone({
  pageType,
  heading,
  blocks,
  ctx,
  selectedBlockId,
  onSelectBlock,
  onSelectBlockFallback,
  onSelectField,
  inlineEditingEnabled,
  onBeginInlineEdit,
  registerBlockNode,
  activeSession,
  inlineEditor: PreviewInlineEditor,
  initialPoint,
  onDraftChange,
  onCommit,
  onCancel,
  onCompositionChange,
  onFlushHandleChange,
  onActiveEditorChange,
  onFocusToolbar,
  renderPage,
}: PageHeadingContent & {
  pageType: string
  blocks: Block[]
  ctx: BlockRenderContext
  selectedBlockId: string | null
  onSelectBlock: (blockId: string) => void
  onSelectBlockFallback?: (blockId: string) => void
  onSelectField: (
    target: PreviewFieldSelection,
    result?: PreviewInlineActivationResult
  ) => void
  inlineEditingEnabled: boolean
  onBeginInlineEdit: (
    blockId: string,
    match: PreviewFieldMatch
  ) => PreviewInlineActivationResult
  registerBlockNode: (blockId: string, node: HTMLDivElement | null) => void
  activeSession: PreviewInlineSession | null
  /** The loaded in-place editor; null while its code is still loading. */
  inlineEditor: InlineEditorComponent | null
  initialPoint?: PreviewClickPoint
  onDraftChange: (value: string, removedLinks?: RemovedRichTextLink[]) => void
  onCommit: () => void
  onCancel: () => void
  onCompositionChange: (composing: boolean) => void
  onFlushHandleChange: (flush: (() => void) | null) => void
  onActiveEditorChange?: (editor: Editor | null, info: PreviewToolbarInfo) => void
  onFocusToolbar?: () => void
  renderPage?: (blocks: Block[], context: BlockRenderContext) => ReactNode
}) {
  const t = useTranslations("editor.livePreview")
  const tMetadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const fieldLabel =
    (blockType: string): PreviewFieldLabel =>
    (def, name, path) =>
      adminFieldMetadata(def, name, tMetadata, adminLocale, { blockType, path })
        .label
  const visible = blocks.filter((block) => readBlock(block).enabled !== false)

  const interceptedContext: BlockRenderContext = {
    ...ctx,
    previewBlock: (block, render) => {
      // A Heading the page host renders reuses this occurrence's
      // activation, without block selection or block controls.
      const pageHost = block === PAGE_HEADING_HOST_OCCURRENCE
      const index = visible.findIndex(
        (entry) => readBlock(entry).id === readBlock(block).id
      )
      const label =
        adminBlockMetadata(readBlock(block).type, adminLocale)?.label ??
        readBlock(block).type
      const selected = selectedBlockId === readBlock(block).id
      const fieldTargets = pageHost
        ? []
        : previewTargetsForBlock(
            block,
            {
              primary: t("primary"),
              items: t("items"),
            },
            fieldLabel(readBlock(block).type)
          )

      if (heading !== undefined && pageHost) {
        fieldTargets.push({
          fieldPath: "page.heading",
          label: t("pageHeading"),
          kind: "richText",
          value: heading,
          profile: "title",
          resolvedContract: resolveFieldContract("title"),
        })
      }
      // A Rich text body being written shows only its caret: no selection
      // ring and no block label (owner, 2026-12-02).
      const writingBody =
        activeSession?.blockId === readBlock(block).id &&
        fieldTargets.some(
          (target) =>
            target.fieldPath === activeSession.fieldPath &&
            target.profile === "full"
        )

      function selectBlock() {
        onSelectBlock(readBlock(block).id)
      }

      function focusBlockFormFallback(clickCount: number) {
        if (clickCount > 1 || pageHost) return
        if (onSelectBlockFallback) onSelectBlockFallback(readBlock(block).id)
        else selectBlock()
      }

      function selectField(
        fieldPath: string,
        result?: PreviewInlineActivationResult,
        click?: PreviewClickPoint
      ) {
        const target = previewFieldSelection(
          fieldPath === "page.heading" ? "page" : readBlock(block).id,
          fieldPath,
          result,
          click
        )
        if (result) onSelectField(target, result)
        else onSelectField(target)
      }

      function beginInlineIfSupported(
        match: PreviewFieldMatch,
        event: { detail: number; clientX: number; clientY: number }
      ) {
        // The click is read now, on the field's own host: its spot and click
        // count reach the form control or the in-place editor, and the frame
        // may scroll the block before either one is ready.
        const point =
          match.target.kind !== "image" &&
          match.element.dataset.previewField === match.target.fieldPath
            ? readPreviewClick(match.element, event)
            : undefined
        // An empty slot's visible text is the Required marker, not the
        // field's: its letters give no caret position.
        const click =
          point && match.target.emptyRequired
            ? { left: point.left, top: point.top, clickCount: point.clickCount }
            : point
        if (!inlineEditingEnabled) {
          // While the editor blocks editing in the preview (a recovered
          // draft waits, a repeated conflict, a lock, a reload needed),
          // every field is edited in the form; an image always is.
          selectField(
            match.target.fieldPath,
            match.target.kind === "image"
              ? { status: "refused", reason: "unsupported" }
              : undefined,
            click
          )
          return false
        }
        // Every form-only field is refused here, with the click, so its
        // form control gets the clicked spot and count.
        const supported = inPlaceMode(block, match) !== null
        if (process.env.NODE_ENV === "development")
          inlineActivationDiagnostic(
            supported ? "Supported field can begin" : "Supported field refused",
            {
              blockId: readBlock(block).id,
              fieldPath: match.target.fieldPath,
              kind: match.target.kind,
              profile: match.target.profile ?? null,
              marker: match.element.dataset.previewInlineContract ?? null,
              markedField: match.element.dataset.previewField ?? null,
            }
          )
        if (!supported) {
          selectField(
            match.target.fieldPath,
            { status: "refused", reason: "unsupported" },
            click
          )
          return false
        }
        const result = onBeginInlineEdit(
          match.target.fieldPath === "page.heading"
            ? "page"
            : readBlock(block).id,
          {
            ...match,
            point: click,
          }
        )
        selectField(match.target.fieldPath, result)
        return result.status === "activated"
      }

      function fieldEditLabel(fieldPath: string, label: string) {
        if (fieldPath === "page.heading") return t("editPageHeading")
        const positions = parseFieldPath(fieldPath)
          .filter((part) => /^\d+$/.test(part))
          .map((part) => Number(part) + 1)
        return positions.length
          ? t("editListField", { label, index: positions.join(".") })
          : t("editField", { label })
      }

      /** The empty slot of a required field: the in-place editor's outline
       * (preview-inline-editor PREVIEW_EDITING_OUTLINE; a Rich text body draws
       * none) around "Required: <field>" in muted text. An icon placeholder
       * marks its own place, so it keeps only the words for screen readers. */
      function requiredSlot(
        rendered: ReactElement<Record<string, unknown>>,
        target: PreviewFieldTarget
      ) {
        return cloneElement(
          rendered,
          {
            className: cn(
              rendered.props.className as string | undefined,
              target.profile !== "full" && !target.iconPlaceholder && "outline outline-1 outline-ring"
            ),
            "data-preview-required": "",
          },
          <>
            {target.iconPlaceholder ? (rendered.props.children as ReactNode) : (
              <span aria-hidden className="text-muted-foreground">
                {t("requiredField", { field: target.label })}
              </span>
            )}
            <span className="sr-only">
              {t("requiredFieldDescription", { field: target.label })}
            </span>
          </>
        )
      }

      function openField(target: PreviewFieldTarget, element: HTMLElement) {
        const ownerId = target.fieldPath === "page.heading" ? "page" : readBlock(block).id
        selectField(target.fieldPath, onBeginInlineEdit(ownerId, { target, element }))
      }

      // A selected block's fields, and the page Heading in any block, take
      // their tab stops beside the block button: never inside a block's link,
      // button or heading, whatever markup the block renders.
      // The open field's entry leaves while its editor is open, so one control
      // carries its name; the entries stay mounted with their measured order,
      // so Escape finds the entry again in the same commit.
      const entryTargets = inlineEditingEnabled
        ? fieldTargets.filter((target) => selected || target.fieldPath === "page.heading")
        : []
      const entries = entryTargets.length > 0 && (
        <PreviewFieldEntries
          blockId={readBlock(block).id}
          targets={entryTargets.filter((target) => !(
            activeSession?.fieldPath === target.fieldPath &&
            activeSession.blockId ===
              (target.fieldPath === "page.heading" ? "page" : readBlock(block).id)
          ))}
          labelFor={(target) => fieldEditLabel(target.fieldPath, target.label)}
          onOpen={openField}
        />
      )

      return (
        <div
          key={readBlock(block).id}
          {...(pageHost
            ? {}
            : { "data-preview-block-occurrence": "", "data-block-space": "" })}
          ref={
            pageHost
              ? undefined
              : (node) => registerBlockNode(readBlock(block).id, node)
          }
          onClickCapture={(event) => {
            if (event.target instanceof Element &&
              event.target.closest("[data-preview-keyboard-entry]")) return
            if (process.env.NODE_ENV === "development")
              inlineActivationDiagnostic("Click reached the block", {
                blockId: readBlock(block).id,
                target: diagnosticElement(event.target),
                clientX: event.clientX,
                clientY: event.clientY,
                trusted: event.isTrusted,
              })
            if (
              event.target instanceof Element &&
              event.target.closest("[data-preview-inline-editor]")
            ) {
              inlineActivationDiagnostic(
                "Click stays in the active inline editor"
              )
              // A plain text host may sit in a link, button, label or
              // summary. A click in its editor places the caret only: it never
              // follows the link, submits, moves the focus or closes the part.
              if (event.target.closest("a, button, label, summary"))
                event.preventDefault()
              return
            }
            // Space can activate an ancestor button or summary after inserting
            // text in its editor. That keyboard click targets the ancestor, not
            // the editor, and must not select the block's first form control.
            if (
              event.detail === 0 &&
              event.target instanceof Element &&
              event.target.closest("button, summary")?.querySelector("[data-preview-inline-editor]")
            ) {
              event.preventDefault()
              event.stopPropagation()
              return
            }
            event.preventDefault()
            event.stopPropagation()
            if (
              event.target instanceof HTMLElement &&
              event.target.closest("[data-preview-block-control]")
            ) {
              inlineActivationDiagnostic("Click selects a block control")
              selectBlock()
              return
            }
            const match = fieldMatchFromClick(
              event.currentTarget,
              event.target,
              fieldTargets
            )
            if (process.env.NODE_ENV === "development")
              inlineActivationDiagnostic("Click field match", {
                blockId: readBlock(block).id,
                match: match
                  ? {
                      fieldPath: match.target.fieldPath,
                      kind: match.target.kind,
                      profile: match.target.profile,
                      element: diagnosticElement(match.element),
                    }
                  : null,
              })
            if (match) {
              beginInlineIfSupported(match, event)
              return
            }
            focusBlockFormFallback(event.detail)
          }}
          onDoubleClickCapture={(event) => {
            if (process.env.NODE_ENV === "development")
              inlineActivationDiagnostic("Double click reached the block", {
                blockId: readBlock(block).id,
                target: diagnosticElement(event.target),
                clientX: event.clientX,
                clientY: event.clientY,
                trusted: event.isTrusted,
              })
            if (
              event.target instanceof Element &&
              event.target.closest("[data-preview-inline-editor]")
            ) {
              inlineActivationDiagnostic(
                "Double click stays in the active inline editor"
              )
              return
            }
            event.preventDefault()
            event.stopPropagation()
            // A pointer double click already reached onClickCapture as its
            // second click, which owns the click count. Only a double click
            // without clicks (detail 0, an assistive or synthetic one) selects.
            if (event.detail > 0) return
            const match = fieldMatchFromClick(
              event.currentTarget,
              event.target,
              fieldTargets
            )
            if (!inlineEditingEnabled) {
              inlineActivationDiagnostic(
                "Double click refused: editing in the preview is blocked"
              )
              if (match) beginInlineIfSupported(match, event)
              else focusBlockFormFallback(event.detail)
              return
            }
            if (process.env.NODE_ENV === "development")
              inlineActivationDiagnostic("Double click field match", {
                blockId: readBlock(block).id,
                match: match
                  ? {
                      fieldPath: match.target.fieldPath,
                      kind: match.target.kind,
                      profile: match.target.profile,
                      element: diagnosticElement(match.element),
                    }
                  : null,
              })
            if (!match) {
              focusBlockFormFallback(event.detail)
              return
            }
            beginInlineIfSupported(match, event)
          }}
          className={cn(
            "group relative isolate cursor-pointer transition-[box-shadow]",
            // The field a keyboard entry focuses shows the editing outline
            // (the in-place editor's own outline-1 outline-ring).
            "[&_[data-preview-keyboard-focus]]:outline [&_[data-preview-keyboard-focus]]:outline-1 [&_[data-preview-keyboard-focus]]:outline-ring",
            inlineEditingEnabled && "cursor-text",
            selected && !writingBody && "ring-2 ring-primary/70"
          )}
        >
          {pageHost && entries}
          {!pageHost && (
          <button
            type="button"
            data-preview-block-control
            data-preview-chrome=""
            aria-label={t("editBlock", { label, index: index + 1 })}
            aria-pressed={selected}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              selectBlock()
            }}
            className={cn(
              "absolute top-3 left-3 z-30 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground opacity-0 shadow-sm transition-opacity outline-none",
              "focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/60",
              !writingBody && "group-hover:opacity-100",
              selected && !writingBody && "opacity-100"
            )}
          >
            {label}
          </button>
          )}
          {!pageHost && entries}
          {render
            ? render({
                ...ctx,
                previewRichText: ({
                  fieldPath: requestedFieldPath,
                  profile,
                  contract = profile,
                  rendered,
                }) => {
                  const fieldPath = parseFieldPath(requestedFieldPath).join(".")
                  const target = fieldTargets.find(
                    (entry) => entry.fieldPath === fieldPath
                  )
                  const ownerId =
                    fieldPath === "page.heading" ? "page" : readBlock(block).id
                  const editingThisField =
                    activeSession?.blockId === ownerId &&
                    activeSession.fieldPath === fieldPath
                  if (!target && !editingThisField) return rendered
                  if (
                    editingThisField &&
                    PreviewInlineEditor &&
                    isPreviewEditableContract(contract)
                  ) {
                    const editor = (
                      <PreviewInlineEditor
                        key={`${readBlock(block).id}:${fieldPath}`}
                        fieldPath={fieldPath}
                        contract={contract}
                        resolvedContract={target?.resolvedContract}
                        onActiveEditorChange={onActiveEditorChange}
                        onFocusToolbar={onFocusToolbar}
                        className={
                          contract === "basic" || contract === "full"
                            ? RICH_TEXT_PROSE_CLASSES
                            : undefined
                        }
                        sessionId={activeSession.inlineSessionId}
                        value={activeSession.draft}
                        initialPoint={initialPoint}
                        label={fieldPath === "page.heading"
                          ? t("inlineEdit", { label: activeSession.label })
                          : fieldEditLabel(fieldPath, activeSession.label)}
                        onChange={onDraftChange}
                        onCancel={onCancel}
                        onCommit={onCommit}
                        isEmptyRequired={target?.isEmptyRequired}
                        onCompositionChange={onCompositionChange}
                        onFlushHandleChange={onFlushHandleChange}
                      />
                    )
                    // Keep the descriptor-owned semantic host and its id; the
                    // active editor replaces only its children.
                    return isValidElement<Record<string, unknown>>(rendered)
                      ? cloneElement(
                          rendered,
                          {
                            "data-preview-field": fieldPath,
                            "data-preview-inline-contract": contract,
                          },
                          editor
                        )
                      : rendered
                  }
                  // Retain the exact public host, including flex-item geometry.
                  // An opening field keeps it until its editor code is loaded.
                  if (!isValidElement<Record<string, unknown>>(rendered))
                    return rendered
                  const stamped = cloneElement(rendered, {
                    "data-preview-field": fieldPath,
                    "data-preview-inline-contract": contract,
                  })
                  return target?.emptyRequired && !editingThisField
                    ? requiredSlot(stamped, target)
                    : stamped
                },
                previewField: ({ fieldPath, kind, rendered }) => {
                  const normalized = parseFieldPath(fieldPath).join(".")
                  const target = fieldTargets.find(
                    (entry) => entry.fieldPath === normalized
                  )
                  const editingThisField =
                    activeSession?.blockId === readBlock(block).id &&
                    activeSession.fieldPath === normalized
                  if (
                    (!target && !editingThisField) ||
                    !isValidElement<Record<string, unknown>>(rendered)
                  ) {
                    return rendered
                  }
                  // A one-line plain text host opens in place, as a title,
                  // when the field's text is all it holds (the kit's `Text`).
                  const marker =
                    kind === "text" &&
                    target?.plainLine &&
                    typeof rendered.props.children === "string"
                      ? { "data-preview-inline-contract": "plain" }
                      : {}
                  if (
                    editingThisField &&
                    PreviewInlineEditor &&
                    activeSession.kind === "text" &&
                    "data-preview-inline-contract" in marker
                  )
                    // Same host, same id; the editor replaces its text only.
                    return cloneElement(
                      rendered,
                      {
                        "data-preview-field": normalized, ...marker,
                      },
                      <PreviewInlineEditor
                        key={`${readBlock(block).id}:${normalized}`}
                        fieldPath={normalized}
                        plainText
                        maxLength={target?.maxLength}
                        value={activeSession.draft}
                        initialPoint={initialPoint}
                        label={fieldEditLabel(normalized, activeSession.label)}
                        onChange={onDraftChange}
                        onCancel={onCancel}
                        onCommit={onCommit}
                        isEmptyRequired={target?.isEmptyRequired}
                        onCompositionChange={onCompositionChange}
                        onFlushHandleChange={onFlushHandleChange}
                      />
                    )
                  const stamped = cloneElement(rendered, {
                    "data-preview-field": normalized,
                    ...marker,
                  })
                  return target?.emptyRequired && !editingThisField
                    ? requiredSlot(stamped, target)
                    : stamped
                },
                // The parts of the selected block stand open. No block has a
                // group here: a part that the browser opens (find in page)
                // would close another one without React.
                previewKitBlock: (rendered) => {
                  const drawn = drawParts(rendered, () => ({
                    name: undefined,
                    ...(selected ? { open: true } : {}),
                  }))
                  return isValidElement<Record<string, unknown>>(drawn)
                    ? cloneElement(drawn, {
                        "data-preview-field-kit": "true",
                      })
                    : drawn
                },
              })
            : null}
          {!pageHost && (
          <div
            aria-hidden={true}
            data-preview-chrome=""
            className={cn(
              "pointer-events-none absolute inset-0 z-20 opacity-0 transition-opacity",
              !writingBody &&
                "ring-2 ring-primary/55 ring-inset group-hover:opacity-100 group-focus-visible:opacity-100",
              selected && !writingBody && "opacity-100"
            )}
          />
          )}
        </div>
      )
    },
  }
  const outline = resolvePageOutline({
    blocks: blocksForOutline(blocks, ctx),
    pageHeading: heading,
    locale: ctx.locale,
    mode: pageHeadingModeFor(pageType),
  })
  if (renderPage) {
    const page = renderPage(blocks, interceptedContext)
    // The uncontrolled Heading editor retains its host even when its text is
    // cleared; the public host normally disappears for an empty Heading.
    if (
      activeSession &&
      isPageHeadingTarget(activeSession) &&
      isValidElement<{ content?: Record<string, unknown> }>(page) &&
      page.props.content
    ) {
      return cloneElement(page, {
        content: {
          ...page.props.content,
          heading: activeSession.cancellationValue,
        },
      })
    }
    return page
  }
  return (
    <>
      {outline.hostRendersHeading && (
        <PageHeadingHost ctx={interceptedContext} pageHeading={heading} />
      )}
      <BlockList blocks={blocks} ctx={interceptedContext} outline={outline} />
    </>
  )
}

/**
 * True when at least half of the block, or half of the viewport for a block
 * taller than it, is on screen. A block without layout height is not in view.
 */
export function isBlockMostlyInView(
  rect: { top: number; bottom: number; height: number },
  viewportHeight: number
) {
  if (rect.height <= 0 || viewportHeight <= 0) return false
  const visible = Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0)
  return visible >= Math.min(rect.height, viewportHeight) / 2
}

/** The value a field opened with. A title takes the level chosen since. */
function openingValue(block: Block, session: PreviewInlineSession): string {
  const level = storedTitleLevel(session.draft, 0)
  const field = descriptorAt(block, parseFieldPath(session.fieldPath))
  if (!level || field?.kind !== "richText") return session.cancellationValue
  return atTitleLevel(
    toFieldShape(resolveFieldContract(field.config), session.cancellationValue).value,
    level
  )
}

export function PageLivePreviewCanvas({
  pageType,
  heading,
  blocks,
  locale,
  defaultLocale,
  contentEpoch = 0,
  inlineEditEcho,
  selectedBlockId,
  onSelectBlock,
  onSelectBlockFallback,
  onSelectField,
  onInlineEditCommit,
  onActiveEditHandleChange,
  onActiveEditChange,
  onActiveEditConflict,
  onActiveEditorChange,
  onFocusToolbar,
  controlledInlineEnabled,
  renderContext,
  renderPage,
  renderBlocksTransform,
}: PageHeadingContent & {
  pageType: string
  title: string
  blocks: Block[]
  locale: string
  defaultLocale: string
  contentEpoch?: number
  inlineEditEcho?: PreviewInlineEditCommit
  selectedBlockId: string | null
  onSelectBlock: (blockId: string) => void
  onSelectBlockFallback?: (blockId: string) => void
  onSelectField: (
    target: PreviewFieldSelection,
    result?: PreviewInlineActivationResult
  ) => void
  onInlineEditCommit: (commit: PreviewInlineEditCommit) => boolean | void
  onActiveEditHandleChange?: (handle: PreviewActiveEditHandle | null) => void
  onActiveEditChange?: (commit: PreviewInlineEditCommit | null) => void
  onActiveEditConflict?: () => void
  onActiveEditorChange?: (editor: Editor | null, info: PreviewToolbarInfo) => void
  onFocusToolbar?: () => void
  controlledInlineEnabled?: boolean
  renderContext?: BlockRenderContext
  renderPage?: (blocks: Block[], context: BlockRenderContext) => ReactNode
  renderBlocksTransform?: (blocks: Block[]) => Block[]
}) {
  const canvasHost = useRef<HTMLDivElement>(null)
  const returnFieldFocus = useRef<{ ownerId: string; fieldPath: string } | null>(null)
  const [session, setSession] = useState<PreviewInlineSession | null>(null)
  useLayoutEffect(() => {
    if (session || !returnFieldFocus.current) return
    const pending = returnFieldFocus.current
    returnFieldFocus.current = null
    const fields = canvasHost.current?.querySelectorAll<HTMLElement>("[data-preview-keyboard-field]")
    const field = fields && [...fields].find((node) =>
      node.dataset.previewFieldOwner === pending.ownerId && node.dataset.previewKeyboardEntry === pending.fieldPath)
    field?.focus({ preventScroll: true })
  }, [session])
  useLayoutEffect(() => {
    if (!controlledInlineEnabled) return
    // Public links/buttons are presentation in this editor canvas. Only block
    // controls, field entry points and the open TipTap island join its tab order.
    const restore: Array<() => void> = []
    for (const node of canvasHost.current?.querySelectorAll<HTMLElement>(
      "a[href], button, summary, input, select, textarea, [tabindex]"
    ) ?? []) {
      if (node.closest("[data-preview-inline-editor], [data-preview-inline-toolbar]") ||
        node.matches("[data-preview-block-control], [data-preview-keyboard-field]")) continue
      const previous = node.getAttribute("tabindex")
      node.tabIndex = -1
      restore.push(() => {
        if (previous === null) node.removeAttribute("tabindex")
        else node.setAttribute("tabindex", previous)
      })
    }
    return () => { for (const reset of restore) reset() }
  })
  // Display only parent-accepted local values over the exact lagging input.
  // A new external array immediately drops this projection. It is not a draft
  // owner: every change below must first succeed through the parent callback.
  const [projection, setProjection] = useState<{
    input: Block[]
    blocks: Block[]
  } | null>(null)
  const [initialPoint, setInitialPoint] = useState<
    PreviewClickPoint | undefined
  >()
  const [inlineEditor, setInlineEditor] =
    useState<InlineEditorComponent | null>(null)
  const sessionRef = useRef<PreviewInlineSession | null>(null)
  const composing = useRef(false)
  const conflict = useRef(false)
  const flushEditor = useRef<(() => void) | null>(null)
  const endRequested = useRef(false)
  // Stable component prop: changing a callback must never remount the island.
  const [bindFlush] = useState(() => (flush: (() => void) | null) => {
    flushEditor.current = flush
  })
  const blockRefs = useRef<Map<string, HTMLDivElement> | null>(null)
  if (blockRefs.current === null) {
    blockRefs.current = new Map()
  }
  const canonical = useRef({
    blocks,
    heading,
    locale,
    contentEpoch,
    catalog: renderContext?.presentationCatalog?.revision ?? "",
  })
  const callbacks = useRef({
    onInlineEditCommit,
    onActiveEditChange,
    onActiveEditConflict,
    onSelectField,
  })
  // The latest pending click, also read when the editor's code fails.
  const pendingClick = useRef<PreviewClickPoint | undefined>(undefined)
  const loadingEditor = useRef(false)
  const enabled = controlledInlineEnabled ?? false
  const ctx: BlockRenderContext = renderContext ?? {
    locale,
    defaultLocale,
    pagePaths: {},
    relationCards: {},
  }
  function report(next: PreviewInlineSession | null) {
    sessionRef.current = next
    setSession(next)
    if (process.env.NODE_ENV === "development")
      inlineActivationDiagnostic("Session report", {
        active: next !== null,
        blockId: next?.blockId ?? null,
        fieldPath: next?.fieldPath ?? null,
        composing: composing.current,
      })
    callbacks.current.onActiveEditChange?.(
      next ? { ...next, value: next.draft, composing: composing.current } : null
    )
  }
  function markConflict() {
    conflict.current = true
    const current = sessionRef.current
    if (current)
      callbacks.current.onActiveEditChange?.({
        ...current,
        value: current.draft,
        composing: composing.current,
      })
    callbacks.current.onActiveEditConflict?.()
  }
  const leaveFromEffect = useEffectEvent(leave)
  useLayoutEffect(() => {
    callbacks.current = {
      onInlineEditCommit,
      onActiveEditChange,
      onActiveEditConflict,
      onSelectField,
    }
  })
  useLayoutEffect(() => {
    // The child root renders each accepted keystroke before the parent can echo
    // its draft. Only a new parent input may replace that local field baseline.
    const current = sessionRef.current
    if (current && isPageHeadingTarget(current)) {
      // A late echo of an older accepted character keeps the session's value.
      const ownEcho =
        inlineEditEcho !== undefined &&
        isPageHeadingTarget(inlineEditEcho) &&
        inlineEditEcho.inlineSessionId === current.inlineSessionId &&
        inlineEditEcho.value === heading
      canonical.current = {
        blocks,
        heading: ownEcho ? current.fieldBinding?.lastApplied : heading,
        locale,
        contentEpoch,
        catalog: ctx.presentationCatalog?.revision ?? "",
      }
      const accepted = applyPageHeadingCommit(
        canonical.current.heading,
        locale,
        { ...current, value: current.draft },
        contentEpoch,
        canonical.current.catalog
      )
      if (accepted === null) {
        if (!composing.current && current.draft === current.cancellationValue)
          leaveFromEffect()
        else markConflict()
      }
      return
    }
    const reconciled =
      current && !conflict.current
        ? reconcilePageFieldEcho(
            blocks,
            locale,
            { ...current, value: current.draft },
            inlineEditEcho,
            contentEpoch,
            ctx.presentationCatalog?.revision ?? ""
          )
        : null
    const baseline = reconciled ?? blocks
    if (reconciled) setProjection({ input: blocks, blocks: reconciled })
    canonical.current = {
      blocks: baseline,
      heading,
      locale,
      contentEpoch,
      catalog: ctx.presentationCatalog?.revision ?? "",
    }
    if (!current) return
    const rebased = rebasePageField(
      baseline,
      locale,
      { ...current, value: current.draft },
      contentEpoch,
      canonical.current.catalog
    )
    if (
      !applyPageField(
        baseline,
        locale,
        rebased,
        contentEpoch,
        canonical.current.catalog
      )
    ) {
      // An untouched session yields to a same-field value change from the form.
      const binding = current.fieldBinding
      const now = capturePageField(
        baseline,
        locale,
        current.blockId,
        current.fieldPath,
        contentEpoch,
        canonical.current.catalog
      )
      if (
        !composing.current &&
        binding &&
        now?.fieldBinding &&
        current.draft === current.cancellationValue &&
        current.draft === binding.lastApplied &&
        now.value !== binding.lastApplied &&
        current.locale === locale &&
        binding.contentEpoch === contentEpoch &&
        binding.catalogRevision === canonical.current.catalog &&
        now.blockType === current.blockType &&
        now.kind === current.kind &&
        now.fieldBinding.presentation === binding.presentation &&
        now.fieldBinding.descriptor === binding.descriptor &&
        now.fieldBinding.itemFingerprint === binding.itemFingerprint &&
        !now.repeatedTarget &&
        !current.repeatedTarget
      ) {
        leaveFromEffect()
      } else markConflict()
    } else sessionRef.current = { ...current, ...rebased, draft: current.draft }
    // A same-field external change never overwrites the uncontrolled island.
  }, [
    blocks,
    heading,
    locale,
    contentEpoch,
    ctx.presentationCatalog?.revision,
    inlineEditEcho,
  ])
  useEffect(() => {
    const handle: PreviewActiveEditHandle = {
      flush: () => flushEditor.current?.(),
      discardActiveEdit: () => {
        composing.current = false
        conflict.current = false
        leaveFromEffect()
      },
      capture: () =>
        sessionRef.current
          ? { ...sessionRef.current, value: sessionRef.current.draft }
          : null,
      acceptCapture() {},
      isComposing: () => composing.current,
      hasActiveSession: () => sessionRef.current !== null,
    }
    onActiveEditHandleChange?.(handle)
    return () => onActiveEditHandleChange?.(null)
  }, [onActiveEditHandleChange])
  useEffect(() => {
    if (!selectedBlockId) return
    const id = requestAnimationFrame(() => {
      const node = blockRefs.current?.get(selectedBlockId)
      // A block the owner can already see stays put: scrolling it would move
      // the second click of a double-click onto another line.
      if (
        node &&
        !isBlockMostlyInView(node.getBoundingClientRect(), window.innerHeight)
      )
        node.scrollIntoView({ block: "start" })
    })
    return () => cancelAnimationFrame(id)
  }, [selectedBlockId])
  function leave() {
    if (composing.current) return
    endRequested.current = false
    report(null)
    conflict.current = false
  }
  // A parent-document focus transfer has no island relatedTarget. Finish at
  // focusin, before the sidebar editor can accept its first input. Save and
  // preview toolbar focus deliberately keep their existing capture semantics.
  function finishSession() {
    if (!sessionRef.current || conflict.current) return
    if (composing.current) {
      endRequested.current = true
      return
    }
    endRequested.current = false
    flushEditor.current?.()
    if (composing.current) endRequested.current = true
    else if (!conflict.current) leave()
  }
  const finishFromEffect = useEffectEvent(finishSession)
  useEffect(() => {
    // enabled crosses the frame/root boundary; the canvas owns the session.
    if (!enabled) finishFromEffect()
  }, [enabled])
  /**
   * Loads the in-place editor's code. If it fails, an opening field falls
   * back to the form, with the click's spot and count, as a form-only field;
   * the next click tries the load again.
   */
  function ensureInlineEditor() {
    if (inlineEditor || loadingEditor.current) return
    loadingEditor.current = true
    loadPreviewInlineEditor().then(
      (component) => {
        loadingEditor.current = false
        setInlineEditor(() => component)
      },
      (error: unknown) => {
        loadingEditor.current = false
        inlineActivationDiagnostic("The in-place editor did not load", {
          error: String(error),
        })
        const current = sessionRef.current
        if (!current) return
        composing.current = false
        leave()
        callbacks.current.onSelectField(
          previewFieldSelection(
            current.blockId,
            current.fieldPath,
            undefined,
            pendingClick.current
          ),
          { status: "refused", reason: "unsupported" }
        )
      }
    )
  }
  const ensureFromEffect = useEffectEvent(ensureInlineEditor)
  useEffect(() => {
    // Preload as soon as editing in the preview is allowed.
    if (enabled) ensureFromEffect()
  }, [enabled])
  useEffect(() => {
    const frameDocument =
      blockRefs.current?.values().next().value?.ownerDocument ?? document
    const parentDocument =
      frameDocument.defaultView?.frameElement?.ownerDocument ?? frameDocument
    function onSidebarFocus(event: FocusEvent) {
      const target = event.target as Element | null
      if (
        !sessionRef.current ||
        conflict.current ||
        !target?.closest?.("[data-preview-sidebar]")
      )
        return
      // Flush both roots and the sidebar's controlled-value adoption before
      // returning to the browser's focus/input sequence.
      flushSync(() => finishFromEffect())
    }
    parentDocument.addEventListener("focusin", onSidebarFocus, true)
    return () => {
      endRequested.current = false
      parentDocument.removeEventListener("focusin", onSidebarFocus, true)
    }
  }, [])
  function begin(
    blockId: string,
    match: PreviewFieldMatch
  ): PreviewInlineActivationResult {
    const current = canonical.current
    if (blockId === "page" && match.target.fieldPath === "page.heading") {
      if (!enabled || composing.current || conflict.current)
        return { status: "refused", reason: "begin" }
      if (sessionRef.current && isPageHeadingTarget(sessionRef.current))
        return { status: "activated" }
      const binding = capturePageHeading(
        current.heading,
        current.locale,
        current.contentEpoch,
        current.catalog
      )
      if (!binding || binding.value !== match.target.value)
        return { status: "refused", reason: "capture" }
      pendingClick.current = match.point
      setInitialPoint(match.point)
      conflict.current = false
      endRequested.current = false
      report({
        ...binding,
        inlineSessionId: crypto.randomUUID(),
        draft: binding.value,
        cancellationValue: binding.value,
        label: match.target.label,
      })
      ensureInlineEditor()
      return { status: "activated" }
    }
    const targetBlock = current.blocks.find(
      (block) => readBlock(block).id === blockId
    )
    const targetDef = targetBlock
      ? readBlockDefinition(readBlock(targetBlock).type)
      : undefined
    if (!targetBlock || !targetDef)
      return { status: "refused", reason: "capture" }
    if (isPrimaryListPath(targetDef.primary, match.target.fieldPath))
      return { status: "refused", reason: "unsupported" }
    if (
      sessionRef.current?.blockId === blockId &&
      sessionRef.current.fieldPath === match.target.fieldPath
    ) {
      inlineActivationDiagnostic("Begin retained the active field session")
      // A later click of a double or triple click that lands while the editor
      // mounts raises its pending click count; a mounted editor ignores it.
      if (match.point) {
        pendingClick.current = nextPendingClick(
          pendingClick.current,
          match.point
        )
        setInitialPoint(pendingClick.current)
      }
      return { status: "activated" }
    }
    if (conflict.current) {
      inlineActivationDiagnostic("Begin refused: the preview field is stale")
      return { status: "refused", reason: "stale" }
    }
    if (
      !enabled ||
      composing.current ||
      inPlaceMode(targetBlock, match) === null
    ) {
      if (process.env.NODE_ENV === "development")
        inlineActivationDiagnostic("Begin refused", {
          blockId,
          fieldPath: match.target.fieldPath,
          reasons: [
            !enabled && "editing in the preview is blocked",
            composing.current && "an edit is composing",
            inPlaceMode(targetBlock, match) === null &&
              "the matched field is edited in the form",
          ].filter(Boolean),
        })
      return { status: "refused", reason: "begin" }
    }
    const binding = capturePageField(
      current.blocks,
      current.locale,
      blockId,
      match.target.fieldPath,
      current.contentEpoch,
      current.catalog,
      process.env.NODE_ENV === "development"
        ? (reason) =>
            inlineActivationDiagnostic(`Capture refused: ${reason}`, {
              blockId,
              fieldPath: match.target.fieldPath,
            })
        : undefined
    )
    if (!binding) return { status: "refused", reason: "capture" }
    if (binding.value !== match.target.value)
      return { status: "refused", reason: "stale" }
    inlineActivationDiagnostic("Capture accepted; reporting an active session")
    conflict.current = false
    endRequested.current = false
    pendingClick.current = match.point
    setInitialPoint(match.point)
    report({
      ...binding,
      inlineSessionId: crypto.randomUUID(),
      draft: binding.value,
      cancellationValue: binding.value,
      label: match.target.label,
    })
    // A load that failed before is tried again by this click.
    ensureInlineEditor()
    return { status: "activated" }
  }
  function change(value: string, removedLinks: RemovedRichTextLink[] = []) {
    const current = sessionRef.current
    if (!current) return
    const links = mergeRemovedLinks(current.removedLinks ?? [], removedLinks)
    if (
      value === current.draft &&
      links.length === (current.removedLinks?.length ?? 0)
    )
      return
    const next = {
      ...current,
      draft: value,
      ...(links.length ? { removedLinks: links } : {}),
    }
    sessionRef.current = next
    setSession(next)
    const base = canonical.current
    if (isPageHeadingTarget(current)) {
      const commit = { ...next, value, composing: composing.current }
      const accepted =
        !conflict.current &&
        applyPageHeadingCommit(
          base.heading,
          base.locale,
          commit,
          base.contentEpoch,
          base.catalog
        )
      if (
        accepted === false ||
        accepted === null ||
        callbacks.current.onInlineEditCommit(commit) === false
      ) {
        markConflict()
        return
      }
      canonical.current = { ...base, heading: accepted }
      report({
        ...next,
        fieldBinding: { ...commit.fieldBinding!, lastApplied: accepted },
      })
      return
    }
    const commit = rebasePageField(
      base.blocks,
      base.locale,
      { ...next, value, composing: composing.current },
      base.contentEpoch,
      base.catalog
    )
    const patched =
      !conflict.current &&
      applyPageField(
        base.blocks,
        base.locale,
        commit,
        base.contentEpoch,
        base.catalog
      )
    if (!patched || callbacks.current.onInlineEditCommit(commit) === false) {
      markConflict()
      return
    }
    canonical.current = { ...base, blocks: patched }
    setProjection({ input: blocks, blocks: patched })
    report({
      ...next,
      ...commit,
      draft: value,
      fieldBinding: { ...commit.fieldBinding!, lastApplied: value },
    })
  }
  const projected = projection?.input === blocks ? projection.blocks : blocks
  // The field being edited renders its opening value: its editor owns the
  // host's content, and a renderer hides an empty field (`Text`, `RichText`,
  // or `{!fields.isEmpty(…) && …}`), so clearing it in place must not remove
  // its host, the open editor and its undo history (or move the page under
  // the pointer). A title shows it at the level chosen since.
  const shown = session
    ? projected.map((block) =>
        readBlock(block).id === session.blockId
          ? (setValueAtFieldPath(
              block,
              parseFieldPath(session.fieldPath),
              openingValue(block, session)
            ) as Block)
          : block
      )
    : projected
  const renderBlocks = withUniqueBlockRenderIds(
    renderBlocksTransform ? renderBlocksTransform(shown) : shown
  )
  return (
    <div className="contents" ref={canvasHost}>
      <AdminBlockPreviewZone
        pageType={pageType}
        heading={
          session && isPageHeadingTarget(session)
            ? session.cancellationValue
            : heading
        }
        blocks={renderBlocks}
        ctx={ctx}
        selectedBlockId={selectedBlockId}
        onSelectBlock={onSelectBlock}
        onSelectBlockFallback={onSelectBlockFallback}
        onSelectField={onSelectField}
        inlineEditingEnabled={enabled}
        onBeginInlineEdit={begin}
        registerBlockNode={(id, node) => {
          if (node) blockRefs.current?.set(id, node)
          else blockRefs.current?.delete(id)
        }}
        activeSession={session}
        inlineEditor={inlineEditor}
        initialPoint={initialPoint}
        onDraftChange={change}
        onCommit={leave}
        onCancel={() => {
          const current = sessionRef.current
          if (!current || composing.current) return
          returnFieldFocus.current = { ownerId: current.blockId, fieldPath: current.fieldPath }
          if (conflict.current) leave()
          else finishSession()
        }}
        onCompositionChange={(value) => {
          composing.current = value
          report(sessionRef.current)
          if (!value && endRequested.current) {
            // Custom DOM handlers run before ProseMirror clears composing and
            // flushes its pending DOM records. Finish in the next task, after
            // those microtasks; a discarded/replaced session cancels the request.
            setTimeout(() => {
              if (endRequested.current) finishSession()
            }, 0)
          }
        }}
        onFlushHandleChange={bindFlush}
        onActiveEditorChange={onActiveEditorChange}
        onFocusToolbar={onFocusToolbar}
        renderPage={renderPage}
      />
    </div>
  )
}
