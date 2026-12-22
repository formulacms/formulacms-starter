"use client"
import { contractSpec } from "@/convex/lib/richtext/contracts"
import type {
  FieldContract,
  ResolvedFieldContract,
} from "@/convex/lib/richtext/contracts"

import { useLayoutEffect, useRef, useState } from "react"
import { UndoRedo } from "@tiptap/extensions/undo-redo"
import { CharacterCount } from "@tiptap/extensions/character-count"
import { Editor, Extension, getSchema, type JSONContent } from "@tiptap/core"
import { DOMSerializer, type Schema } from "@tiptap/pm/model"
import { extensionsForContract, TITLE_CONTENT_RESEED_META, toEditorContent } from "@/lib/rich-text/extensions"
import { BasicTextPaste, BASIC_PARAGRAPH_GAP } from "@/lib/rich-text/basic-text-paste"
import { richTextToDocument } from "@/lib/rich-text/render"
import { cn } from "@/lib/utils"
import { PendingHistory, useRichTextHistoryPending, type PreviewToolbarInfo } from "./rich-text-editor"

import {
  mergeRemovedLinks,
  type RemovedRichTextLink,
} from "@/convex/lib/richtext/shape"
import { isLegacyTitleHtml } from "@/convex/lib/richtext/write"
import { parseLegacyTitle } from "@/lib/rich-text/title-write"
import { TitleInput } from "@/lib/rich-text/title-input"
import { normalizePreviewInlineDocument } from "./preview-inline-document"
import {
  applyPreviewClickToEditor,
  type PreviewClickPoint,
} from "./rich-text-caret"
import {
  withInlineHeadingProjection,
  selectedHeadingLevel,
  predictInlineHeading,
  paragraphStyleOptions,
  toggleInlineHeading,
  type HeadingResult,
} from "./preview-inline-headings"

const PREVIEW_EDITING_OUTLINE = "outline outline-1 outline-ring"
/** An inline field's paragraphs each take the title's editing outline, in
 * every field host (A2 owner order 2026-12-01: one box per paragraph). The
 * editor element draws none: an inline editor split by block paragraphs would
 * draw nothing visible, and the browser's focus ring would box the whole
 * field (outline-hidden still shows it in forced colors mode). */
const PREVIEW_PARAGRAPH_OUTLINES =
  "outline-hidden [&>span]:outline [&>span]:outline-1 [&>span]:outline-ring"
/** A Rich text body draws no editing box: "for richtext i'd rather no box at
 * all this is not block editor!!" (A2 owner order 2026-12-01). The caret is
 * the focus sign; outline-hidden hides the browser's focus ring. */
function editingOutline(contract: FieldContract, paragraphs: boolean) {
  if (contract === "full") return "outline-hidden"
  return paragraphs ? PREVIEW_PARAGRAPH_OUTLINES : PREVIEW_EDITING_OUTLINE
}
/** A phrasing host is one inline box per line; as an inline block it takes
 * ONE editing outline around the whole field and stays in its line. Only
 * inside a field host that is not itself inline (a Hero description's <p>, a
 * heading, a flex-item label): an inline host (the kit's default <span>) would
 * measure one line high around an inline block, so its box would change when
 * the editor opens (blocksim). There the outline stays one box per line. */
const PREVIEW_PHRASING_HOST = "inline-block"
/** An inline field's paragraphs, in its phrasing host: one block line each,
 * one empty line apart, as the public page separates them (two breaks). */
const INLINE_PARAGRAPH_GAP = "[&>span]:block [&>span+span]:mt-[1lh]"

/**
 * Copy writes standard HTML: the phrasing host shows paragraphs as spans, but
 * the clipboard carries <p>, the only paragraph markup an editor reads back, so
 * a paste into the form or the preview keeps them apart.
 */
function paragraphClipboard(schema: Schema) {
  const display = DOMSerializer.fromSchema(schema)
  return new DOMSerializer({ ...display.nodes, paragraph: () => ["p", 0] }, display.marks)
}

/** Capture diagnostics while parsing, before the editor's link-free title schema. */
function prepareInlineValue(
  value: string,
  contract: FieldContract,
  resolvedContract?: ResolvedFieldContract
) {
  let removedLinks: RemovedRichTextLink[] = []
  const parsed =
    contract === "title" && isLegacyTitleHtml(value)
      ? parseLegacyTitle(value)
      : null
  if (parsed) removedLinks = parsed.removedLinks
  const profile = contract === "title" ? "inline" : contract
  // Authoring must mount the same JSON as the form. Public rendering resolves
  // links and fills null attributes, which changes an undo's stored value.
  const content = parsed ? JSON.parse(parsed.value) : toEditorContent(value, profile, contract, resolvedContract)
  const document = normalizePreviewInlineDocument(
    typeof content === "string" ? richTextToDocument(content, profile) : content,
    contract,
    (links) => {
      removedLinks = mergeRemovedLinks(removedLinks, links)
    },
    resolvedContract
  )
  return { document, removedLinks }
}

export type PreviewInlineFormat =
  | "bold"
  | "italic"
  | "strike"
  | "underline"
  | "highlight"
  | "subscript"
  | "superscript"
  | "paragraph"
  | "bulletList"
  | "orderedList"
  | "heading"
  | "subheading"
  | "lineBreak"
export type PreviewInlineTextState = {
  block: string
  headingLevel: number | null
  relativeHeading?: "heading" | "subheading"
  marks: string[]
  headingResult?: HeadingResult
  subheadingResult?: HeadingResult
  paragraphStyles?: { value: string; rank: number }[]
}
export type PreviewInlineController = {
  readonly historyOwnedExternally: true
  flush(): { value: string; from: number; to: number; composing: boolean }
  replay(value: string, selection?: { from: number; to: number }): void
  format(
    command: PreviewInlineFormat,
    selection?: { from: number; to: number }
  ): boolean
  textState(): PreviewInlineTextState
}
export type PreviewInlineSimulator = {
  block?: boolean
  plain?: boolean
  headingFloor?: number
  onController(controller: PreviewInlineController | null): void
  onSelection?(
    selection: { from: number; to: number },
    state: PreviewInlineTextState
  ): void
  onGroupEnd?(): void
}

export function PreviewInlineEditor({
  value,
  contract = "inline",
  resolvedContract,
  fieldPath,
  label,
  className,
  initialPoint,
  onChange,
  onCancel,
  onCommit,
  onCompositionChange,
  onFlushHandleChange,
  onActiveEditorChange,
  onFocusToolbar,
  simulator,
  headingFloor = 2,
  plainText = false,
  maxLength,
  isEmptyRequired,
}: {
  value: string
  /**
   * Tests the live value against the block's required-field rule. On a
   * settled blur, an empty required field returns to its preview slot.
   */
  isEmptyRequired?: (value: string) => boolean
  simulator?: PreviewInlineSimulator
  /**
   * A one-line plain text field (`text()`): no marks, no line break, paste
   * joined into one line, as a title. Writes the plain string.
   */
  plainText?: boolean
  /** The field's `maxLength`: typing stops there and a paste is cut to fit. */
  maxLength?: number
  contract?: FieldContract
  resolvedContract?: ResolvedFieldContract
  headingFloor?: number
  fieldPath: string
  label: string
  className?: string
  initialPoint?: PreviewClickPoint
  onChange(value: string, removedLinks?: RemovedRichTextLink[]): void
  onCancel(): void
  onCommit(): void
  onCompositionChange(composing: boolean): void
  onFlushHandleChange?(flush: (() => void) | null): void
  onActiveEditorChange?(editor: Editor | null, info: PreviewToolbarInfo): void
  onFocusToolbar?(): void
}) {
  const host = useRef<HTMLElement | null>(null)
  const isHistoryPending = useRichTextHistoryPending()
  const [sim] = useState(() => simulator)
  const block = contract === "basic" || contract === "full" || !!sim?.block
  const [plainLine] = useState(plainText)
  const plain = !!sim?.plain || plainLine
  // An inline field (a Hero description) holds paragraphs, as in the form.
  // The block simulator keeps its own one-paragraph projection.
  const paragraphs = contract === "inline" && !block && !plain && !sim
  const floor = sim?.headingFloor ?? headingFloor
  const callbacks = useRef({
    onChange,
    onCancel,
    onCommit,
    onCompositionChange,
    onActiveEditorChange,
    onFocusToolbar,
    isEmptyRequired,
  })
  useLayoutEffect(() => {
    callbacks.current = { onChange, onCancel, onCommit, onCompositionChange, onActiveEditorChange, onFocusToolbar, isEmptyRequired }
  })
  const editorRef = useRef<Editor | null>(null)
  const [initialAttributes] = useState(() => ({
    value,
    label,
    className,
    fieldPath,
    initialPoint,
    // Bind descriptor shaping to this editing session, like its seed value.
    resolvedContract,
    maxLength,
  }))
  const [seed] = useState(() =>
    plain
      ? {
          document: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: value ? [{ type: "text", text: value }] : [],
              },
            ],
          } as JSONContent,
          removedLinks: [] as RemovedRichTextLink[],
        }
      : block || paragraphs
        ? {
            document: toEditorContent(
              value,
              contract === "title" ? "inline" : contract
            ),
            removedLinks: [] as RemovedRichTextLink[],
          }
        : prepareInlineValue(value, contract, initialAttributes.resolvedContract)
  )
  const removedLinks = useRef(seed.removedLinks)
  // Whether the phrasing host may be an inline block (see PREVIEW_PHRASING_HOST).
  // Read from the field host before the mount effect below builds its class.
  const oneBox = useRef(false)
  useLayoutEffect(() => {
    const parent = host.current?.parentElement
    oneBox.current =
      !block && !!parent && getComputedStyle(parent).display !== "inline"
  }, [block])
  // Declared before the mount effect, so it runs (as a no-op) before the
  // editor exists and keeps the mount-time class until a later prop change.
  useLayoutEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: {
          role: "textbox",
          "aria-multiline": plainLine || contract === "title" ? "false" : "true",
          "aria-label": label,
          "data-preview-inline-editor": "",
          class: cn(
            className,
            contract === "basic" && BASIC_PARAGRAPH_GAP,
            paragraphs && INLINE_PARAGRAPH_GAP,
            oneBox.current && PREVIEW_PHRASING_HOST,
            editingOutline(contract, paragraphs)
          ),
        },
      },
    })
  }, [className, label, fieldPath, contract, plainLine, paragraphs, block])
  // A layout effect: the editor's text is in the host before the browser
  // paints, so opening the field never shows an empty host.
  useLayoutEffect(() => {
    if (!host.current) return
    function retainLinks(links: RemovedRichTextLink[]) {
      removedLinks.current = mergeRemovedLinks(removedLinks.current, links)
    }
    const documentValue = () =>
      plain
        ? editor.getText({ blockSeparator: "\n" })
        : JSON.stringify(
            block || paragraphs
              ? editor.getJSON()
              : normalizePreviewInlineDocument(
                  editor.getJSON(),
                  contract,
                  retainLinks,
                  initialAttributes.resolvedContract
                )
          )
    function textState(): PreviewInlineTextState {
      const blockName = editor.isActive("bulletList")
        ? "bulletList"
        : editor.isActive("orderedList")
          ? "orderedList"
          : editor.state.selection.$from.parent.type.name
      const title = !block && host.current?.closest("h1,h2,h3,h4,h5,h6")
      const stored = editor.state.selection.$from.parent.attrs.level
      return {
        block: blockName,
        headingLevel: title
          ? Number(title.tagName.slice(1))
          : blockName === "heading"
            ? selectedHeadingLevel(editor.state, floor)
            : null,
        ...(blockName === "heading" && (stored === 2 || stored === 3)
          ? {
              relativeHeading:
                stored === 2 ? ("heading" as const) : ("subheading" as const),
            }
          : {}),
        ...(block
          ? {
              paragraphStyles: paragraphStyleOptions(editor, floor, new Set([2, 3].filter((rank) => (initialAttributes.resolvedContract?.spec ?? contractSpec(contract ?? "full")).headingLevels.has(rank)))),
              headingResult: predictInlineHeading(editor, floor, "heading"),
              subheadingResult: predictInlineHeading(
                editor,
                floor,
                "subheading"
              ),
            }
          : {}),
        marks: [
          "bold",
          "italic",
          "strike",
          "underline",
          "highlight",
          "subscript",
          "superscript",
        ].filter((mark) => editor.isActive(mark)),
      }
    }
    const isTitle = contract === "title" && !block && !plain
    // A title and a one-line plain text field share one input rule.
    const oneLine = isTitle || plainLine
    const extensions = extensionsForContract(contract)
      .filter(
        (extension) =>
          (!plain || extension.type !== "mark") &&
          (!plainLine || extension.name !== "hardBreak") &&
          (!block ||
            contract === "full" ||
            ![
              "image",
              "table",
              "tableRow",
              "tableHeader",
              "tableCell",
            ].includes(extension.name))
      )
      .map((extension) => {
        if (
          !block &&
          (extension.name === "paragraph" || extension.name === "heading")
        )
          return extension.extend({ renderHTML: () => ["span", 0] })
        if (block && extension.name === "heading")
          return withInlineHeadingProjection(extension, floor)
        return extension
      })
    // React owns the host and Tiptap owns its descendants. Inline/title fields
    // keep a phrasing host; descriptor-owned bodies use a block host.
    let documentChanged = false
    const editor = new Editor({
      element: { mount: host.current },
      extensions: [
        ...extensions,
        ...(!sim && !plain ? [Extension.create({
          name: "previewToolbarFocus",
          addKeyboardShortcuts() {
            return { "Alt-F10": () => {
              if (!callbacks.current.onFocusToolbar) return false
              callbacks.current.onFocusToolbar()
              return true
            } }
          },
        })] : []),
        ...(contract === "basic" ? [BasicTextPaste] : []),
        ...(oneLine ? [TitleInput] : []),
        ...(sim ? [] : [UndoRedo, PendingHistory.configure({ isPending: isHistoryPending })]),
        ...(initialAttributes.maxLength
          ? [
              CharacterCount.configure({
                limit: initialAttributes.maxLength,
                // Never shorten a stored value only because it was opened.
                autoTrim: false,
              }),
            ]
          : []),
      ],
      content: seed.document,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": plainLine || contract === "title" ? "false" : "true",
          "aria-label": initialAttributes.label,
          class: cn(
            initialAttributes.className,
            contract === "basic" && BASIC_PARAGRAPH_GAP,
            paragraphs && INLINE_PARAGRAPH_GAP,
            oneBox.current && PREVIEW_PHRASING_HOST,
            editingOutline(contract, paragraphs)
          ),
          "data-preview-inline-editor": "",
        },
        ...(paragraphs
          ? { clipboardSerializer: paragraphClipboard(getSchema(extensions)) }
          : {}),
        handleKeyDown(view, event) {
          if (event.isComposing || view.composing) return false
          if (event.key === "Escape") {
            event.preventDefault()
            callbacks.current.onCancel()
            return true
          }
          // Enter starts a paragraph and Shift+Enter breaks the line (TipTap's
          // defaults); a title's Enter belongs to TitleInput. Only the block
          // simulator's one-paragraph projection turns Enter into a break.
          if (event.key === "Enter" && sim && !block && !oneLine) {
            event.preventDefault()
            editor?.commands.setHardBreak()
            return true
          }
          return false
        },
        handleDOMEvents: {
          compositionstart() {
            callbacks.current.onCompositionChange(true)
            return false
          },
          compositionend() {
            callbacks.current.onCompositionChange(false)
            sim?.onGroupEnd?.()
            return false
          },
        },
        handlePaste(_view, event) {
          const clipboard = event.clipboardData
          if (!clipboard || !editor) return false
          // Paragraphs paste as in the form editor (ProseMirror's default).
          if (block || paragraphs) return false
          // A plain line has no marks: the schema drops formatting and links.
          if (plainLine) return false
          if (isTitle) {
            // TitleInput shapes the pasted block (one rule for both editors);
            // keep only the report of links its schema is about to drop.
            const pasted = clipboard.getData("text/html")
            if (pasted)
              retainLinks(
                prepareInlineValue(
                  pasted,
                  contract,
                  initialAttributes.resolvedContract
                ).removedLinks
              )
            return false
          }
          const html = plain ? "" : clipboard.getData("text/html")
          const text = clipboard.getData("text/plain")
          const parsed = html
            ? prepareInlineValue(
                html,
                contract,
                initialAttributes.resolvedContract
              )
            : null
          if (parsed) retainLinks(parsed.removedLinks)
          const document = parsed?.document ?? {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: text
                  .split(/\r?\n/)
                  .flatMap((line, index) => [
                    ...(index ? [{ type: "hardBreak" }] : []),
                    ...(line ? [{ type: "text", text: line }] : []),
                  ]),
              },
            ],
          }
          event.preventDefault()
          editor.commands.insertContent(document.content?.[0].content ?? [])
          return true
        },
      },
      onTransaction({ transaction, appendedTransactions }) {
        if (transaction.docChanged || appendedTransactions.some((item) => item.docChanged))
          documentChanged = true
      },
      onUpdate({ editor }) {
        sim?.onSelection?.(
          {
            from: editor.state.selection.from,
            to: editor.state.selection.to,
          },
          textState()
        )
        callbacks.current.onChange(documentValue(), removedLinks.current)
      },
      onSelectionUpdate({ editor }) {
        sim?.onSelection?.(
          {
            from: editor.state.selection.from,
            to: editor.state.selection.to,
          },
          textState()
        )
      },
      onBlur({ event }) {
        // Crossing into the parent document has no relatedTarget. Keep the
        // latest buffer synchronously capturable by its Save handler.
        if (event.relatedTarget === null) {
          // Simulator edits end when focus settles outside the canvas too,
          // so the next edit starts from the latest nonempty sample. Page
          // editors retain their existing required-empty slot behavior.
          if (sim || callbacks.current.isEmptyRequired?.(documentValue()))
            setTimeout(() => {
              if (editor.isDestroyed || editor.isFocused) return
              const frameDocument = editor.view.dom.ownerDocument
              const parentDocument =
                frameDocument.defaultView?.frameElement?.ownerDocument ??
                frameDocument
              if (
                (!sim && !callbacks.current.isEmptyRequired?.(documentValue())) ||
                !parentDocument.hasFocus() ||
                parentDocument.activeElement?.closest(
                  "[data-preview-inline-toolbar], [data-preview-save-control]"
                )
              )
                return
              callbacks.current.onCommit()
            }, 0)
          return
        }
        if (
          event.relatedTarget instanceof Element &&
          event.relatedTarget.closest(
            "[data-preview-inline-editor], [data-preview-inline-toolbar], [data-preview-save-control]"
          )
        )
          return
        callbacks.current.onCommit()
      },
    })
    editorRef.current = editor
    const toolbarInfo = { contract, resolvedContract: initialAttributes.resolvedContract, headingFloor: floor, hideParagraphStyle: fieldPath === "page.heading" }
    if (!sim && !plain) callbacks.current.onActiveEditorChange?.(editor, toolbarInfo)
    const flush = () => {
      const { from, to } = editor.state.selection
      const result = {
        // Keep raw bytes only until the first document change. Undoing back
        // to the seed still emits TipTap's encoding, just like the form.
        value: documentChanged ? documentValue() : initialAttributes.value,
        from,
        to,
        composing: editor.view.composing,
      }
      callbacks.current.onCompositionChange(result.composing)
      callbacks.current.onChange(result.value, removedLinks.current)
      return result
    }
    onFlushHandleChange?.(flush)
    sim?.onController({
      historyOwnedExternally: true,
      textState,
      flush,
      replay(value, selection) {
        const content = sim.plain
          ? {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: value ? [{ type: "text", text: value }] : [],
                },
              ],
            }
          : block
            ? toEditorContent(
                value,
                contract === "title" ? "inline" : contract
              )
            : prepareInlineValue(
                value,
                contract,
                initialAttributes.resolvedContract
              ).document
        editor.chain()
          .setMeta(TITLE_CONTENT_RESEED_META, contract === "title")
          .setContent(content, { emitUpdate: false })
          .run()
        if (selection) {
          const max = editor.state.doc.content.size
          editor.commands.setTextSelection({
            from: Math.max(0, Math.min(max, selection.from)),
            to: Math.max(0, Math.min(max, selection.to)),
          })
        }
      },
      format(command, selection) {
        if (sim.plain || editor.view.composing) return false
        sim.onGroupEnd?.()
        const chain = editor.chain()
        const completed = (result: boolean) => {
          sim.onGroupEnd?.()
          return result
        }
        if (selection) chain.setTextSelection(selection)
        chain.focus()
        // A title schema has no hardBreak (ADR-0055 one-line titles, 2026-11-04).
        if (command === "lineBreak")
          return completed(
            Boolean(editor.schema.nodes.hardBreak) && chain.setHardBreak().run()
          )
        if (command === "paragraph")
          return completed(block && chain.setParagraph().run())
        if (command === "bulletList")
          return completed(block && chain.toggleBulletList().run())
        if (command === "orderedList")
          return completed(block && chain.toggleOrderedList().run())
        if (command === "heading" || command === "subheading")
          return completed(block && toggleInlineHeading(chain, command).run())
        return completed(chain.toggleMark(command).run())
      },
    })
    // Prefer the text offset read at click time: the frame can scroll
    // between the click and this mount, so the point may no longer be over
    // the clicked word. An inline field's paragraphs read the click's
    // inline position instead (which paragraph, where in it). Map once,
    // without scrolling; later prop echoes must preserve the active selection.
    applyPreviewClickToEditor(editor, initialAttributes.initialPoint, {
      paragraphs,
    })
    return () => {
      if (!sim && !plain) callbacks.current.onActiveEditorChange?.(null, toolbarInfo)
      editorRef.current = null
      onFlushHandleChange?.(null)
      sim?.onController(null)
      editor.destroy()
    }
  }, [
    seed,
    initialAttributes,
    onFlushHandleChange,
    contract,
    fieldPath,
    sim,
    block,
    floor,
    plain,
    plainLine,
    paragraphs,
  ])

  // No prop echo into Tiptap: its active text DOM, range and history stay owned
  // by the editor until this island exits. The session projects emitted values.
  const Host = block ? "div" : "span"
  return (
    <Host
      ref={(element) => {
        host.current = element
      }}
      className={cn(
        className,
        contract === "basic" && BASIC_PARAGRAPH_GAP,
        paragraphs && INLINE_PARAGRAPH_GAP,
        editingOutline(contract, paragraphs)
      )}
    />
  )
}
