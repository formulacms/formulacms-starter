"use client"

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useRichTextHeadingFloor } from "./rich-text-heading-floor"
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type FocusEventHandler, type Ref } from "react"
import { Extension } from "@tiptap/core"
import { isHistoryTransaction } from "@tiptap/pm/history"
import { Plugin } from "@tiptap/pm/state"
import { useLocale, useTranslations } from "next-intl"
import { Toolbar as ToolbarPrimitive } from "radix-ui"
import { predictInlineHeading, paragraphStyleOptions, selectedHeadingLevel, toggleInlineHeading, type HeadingResult } from "./preview-inline-headings"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import {
  registerRichTextCaret,
  richTextPositionAtTextOffset,
  richTextSelectionAtPos,
} from "./rich-text-caret"
import {
  useEditor,
  useEditorState,
  EditorContent,
  type Editor,
} from "@tiptap/react"
import { UndoRedo } from "@tiptap/extensions/undo-redo"
import {
  Bold,
  Italic,
  Strikethrough,
  Underline as UnderlineIcon,
  Highlighter,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Code,
  Pilcrow,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  List,
  ListOrdered,
  Quote,
  Minus,
  Undo,
  Redo,
  Table as TableIcon,
  Rows3,
  Columns3,
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  TableCellsMerge,
  Heading as HeadingIcon,
  Trash2,
  Link as LinkIcon,
  Image as ImageIcon,
  Loader2,
  PencilLine,
  Sparkles,
  Wand2,
  WandSparkles,
} from "lucide-react"
import { toast } from "sonner"
import { MediaPicker } from "./media-picker"
import {
  LinkPickerDialog,
  type LinkPickerResult,
  type LinkPickerValue,
} from "./link-picker-dialog"
import { extensionsForContract, extensionsForProfile, TITLE_CONTENT_RESEED_META, toEditorContent } from "@/lib/rich-text/extensions"
import { BasicTextPaste, BASIC_PARAGRAPH_GAP } from "@/lib/rich-text/basic-text-paste"
import { TitleInput } from "@/lib/rich-text/title-input"
import {
  contractSpec,
  resolveFieldContract,
  type FieldContract,
  type ResolvedFieldContract,
} from "@/convex/lib/richtext/contracts"
import {
  PROFILE_SPECS,
  type RichTextProfile,
} from "@/convex/lib/richtext/profiles"
import type { Id } from "@/convex/_generated/dataModel"
import { useConfirm, usePrompt } from "@/components/providers/confirm-provider"
import { fieldHasContent } from "./fields/field-utils"
import type { FieldGenerate, FieldTranslate } from "./fields/field-editor"
import { cn } from "@/lib/utils"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"

type SlashRange = { from: number; to: number }
type SlashState = SlashRange & {
  query: string
  top: number
  left: number
  emptyBlock: boolean
}

type SlashCommand = {
  id: string
  label: string
  description?: string
  icon: React.ComponentType<{ className?: string }>
  keywords?: string[]
  shortcut?: string
  disabled?: boolean
  /** `stillCurrent` reports whether this editor is still mounted and the
   *  editing language is still the one the command started in (AI commands
   *  drop a late answer otherwise). */
  run: (stillCurrent: () => boolean) => void | Promise<void>
}

function modLabel(shortcut: string) {
  if (typeof navigator === "undefined") return shortcut.replace("Mod", "Ctrl")
  const mod = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl"
  return shortcut.replace("Mod", mod).replace(/-/g, "+")
}

function slashScore(command: SlashCommand, query: string) {
  if (!query) return 1
  const q = query.toLowerCase()
  const label = command.label.toLowerCase()
  const haystack = [
    command.label,
    command.description,
    ...(command.keywords ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
  if (label.startsWith(q)) return 4
  if (haystack.includes(q)) return 3
  return q.split(/\s+/).every((part) => haystack.includes(part)) ? 2 : 0
}

function detectSlashState(editor: Editor): SlashState | null {
  if (!editor.isFocused) return null
  if (editor.isActive("code") || editor.isActive("codeBlock")) return null

  const { selection } = editor.state
  if (!selection.empty) return null

  const { $from } = selection
  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    "\ufffc"
  )
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(textBefore)
  if (!match) return null

  const query = match[1] ?? ""
  const slashOffset = textBefore.length - query.length - 1
  const charBeforeSlash = slashOffset > 0 ? textBefore[slashOffset - 1] : ""
  if (charBeforeSlash && !/\s/.test(charBeforeSlash)) return null

  const from = $from.pos - query.length - 1
  const to = $from.pos
  const coords = editor.view.coordsAtPos(from)
  if (!coords) return null
  const emptyBlock = textBefore === `/${query}`

  return {
    from,
    to,
    query,
    emptyBlock,
    left: Math.max(12, Math.min(coords.left, window.innerWidth - 340)),
    top: Math.min(coords.bottom + 8, window.innerHeight - 260),
  }
}

const PreviewToolbarContext = createContext(false)

const HistoryActionContext = createContext({
  disabled: false,
  isPending: (): boolean => false,
})

export function useRichTextHistoryAction() {
  return useContext(HistoryActionContext)
}

/** Installed editors keep this predicate while their host's pending state changes. */
export function useRichTextHistoryPending() {
  const { isPending } = useRichTextHistoryAction()
  const pendingRef = useRef(isPending)
  useLayoutEffect(() => { pendingRef.current = isPending })
  return useCallback(() => pendingRef.current(), [])
}

function isHistoryShortcut(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">) {
  const key = event.key.toLowerCase()
  return (event.metaKey || event.ctrlKey) && !event.altKey &&
    (key === "z" || key === "y" || key === "я")
}

/** Guard every history entry point, including commands and native Edit menus. */
export const PendingHistory = Extension.create<{ isPending(): boolean }>({
  name: "pendingHistory",
  priority: 1000,
  addOptions() {
    return { isPending: () => false }
  },
  addProseMirrorPlugins() {
    const { isPending } = this.options
    return [new Plugin({
      filterTransaction: transaction => !isPending() || !isHistoryTransaction(transaction),
      props: {
        // Tiptap's keyboardShortcut helper captures/replays only steps, so it
        // must be stopped before it drops the history transaction metadata.
        handleKeyDown(_view, event) {
          if (!isPending() || !isHistoryShortcut(event)) return false
          event.preventDefault()
          return true
        },
        handleDOMEvents: {
          beforeinput(_view, event) {
            if (
              isPending() &&
              (event.inputType === "historyUndo" || event.inputType === "historyRedo")
            ) {
              event.preventDefault()
              return true
            }
            return false
          },
        },
      },
    })]
  },
})

/** Share pending Save/Publish without disabling typing or resetting history. */
export function RichTextHistoryGuard({
  disabled,
  isPending,
  children,
}: {
  disabled: boolean
  isPending(): boolean
  children: React.ReactNode
}) {
  return (
    <HistoryActionContext.Provider value={{ disabled: disabled || isPending(), isPending }}>
      <div
        className="contents"
        onKeyDownCapture={(event) => {
          if (isHistoryShortcut(event) && isPending()) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
      >
        {children}
      </div>
    </HistoryActionContext.Provider>
  )
}

function ToolbarButton({
  active,
  pressed,
  disabled,
  onClick,
  title,
  children,
}: {
  active?: boolean
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  title: string
  children: React.ReactNode
}) {
  const preview = useContext(PreviewToolbarContext)
  const Button = preview ? ToolbarPrimitive.Button : "button"
  return (
    <Button
      type="button"
      {...(preview ? { "aria-label": title } : {})}
      title={title}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`${preview ? "min-h-[28px] min-w-[28px] focus:outline-2 focus:outline-offset-1 focus:outline-ring focus:outline-solid " : ""}rounded p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        (active ?? pressed)
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50"
      }`}
    >
      {children}
    </Button>
  )
}

function SlashCommandMenu({
  state,
  commands,
  activeIndex,
  runningId,
  onActiveIndexChange,
  onRun,
}: {
  state: SlashState
  commands: SlashCommand[]
  activeIndex: number
  runningId: string | null
  onActiveIndexChange: (index: number) => void
  onRun: (command: SlashCommand) => void
}) {
  const t = useTranslations("editor.richText")
  return (
    <div
      role="menu"
      aria-label={t("commands")}
      style={{ top: state.top, left: state.left }}
      className="fixed z-50 w-80 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg"
    >
      <div className="border-b px-3 py-2">
        <p className="text-xs font-medium text-muted-foreground">
          {state.query ? `/${state.query}` : t("commands")}
        </p>
      </div>
      <div className="max-h-72 overflow-y-auto p-1.5">
        {commands.length === 0 ? (
          <div className="px-3 py-8 text-center text-sm text-muted-foreground">
            {t("noCommands")}
          </div>
        ) : (
          commands.map((command, index) => {
            const Icon = command.icon
            const active = index === activeIndex
            const running = runningId === command.id
            return (
              <button
                key={command.id}
                type="button"
                role="menuitem"
                disabled={command.disabled || runningId !== null}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onActiveIndexChange(index)}
                onClick={() => onRun(command)}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-45",
                  active && "bg-accent text-accent-foreground",
                  !active && "hover:bg-accent/50"
                )}
              >
                {running ? (
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                ) : (
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {command.label}
                  </span>
                  {command.description && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {command.description}
                    </span>
                  )}
                </span>
                {command.shortcut && (
                  <kbd className="rounded border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {command.shortcut}
                  </kbd>
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

export type PreviewToolbarInfo = {
  contract: FieldContract
  resolvedContract?: ResolvedFieldContract
  headingFloor: number
  hideParagraphStyle?: boolean
}
export type PreviewToolbarOptions = PreviewToolbarInfo & {
  toolbarRef?: Ref<HTMLDivElement>
  onBlur?: FocusEventHandler<HTMLDivElement>
}

/** Field permissions intersect the actual editor schema; preview has no profile. */
export function previewToolbarRules(editor: Editor, info: PreviewToolbarInfo) {
  const spec = info.resolvedContract?.spec ?? contractSpec(info.contract)
  return {
    nodes: new Set([...spec.nodes].filter((node) =>
      !!editor.schema.nodes[node] &&
      !["image", "table", "horizontalRule"].includes(node) &&
      !(node === "heading" && info.contract === "inline")
    )),
    marks: new Set([...spec.marks].filter((mark) => mark !== "link" && !!editor.schema.marks[mark])),
    headingLevels: new Set([1, 2, 3].filter((level) => spec.headingLevels.has(level))),
  }
}

const PREVIEW_HEADING_GLYPHS = {
  H1: Heading1,
  H2: Heading2,
  H3: Heading3,
  H4: Heading4,
  H5: Heading5,
  H6: Heading6,
} as const

/** The glyph shows the projected level; accessible names remain relative. */
function PreviewHeadingGlyph({ result }: { result: HeadingResult | null }) {
  const Glyph = result === "P"
    ? Pilcrow
    : !result || result === "empty" || result === "unavailable"
      ? HeadingIcon
      : PREVIEW_HEADING_GLYPHS[result]
  return <Glyph className="size-4" data-heading-glyph={result} />
}

export function Toolbar({
  editor,
  profile = "basic",
  contract,
  locale,
  preview,
  headingFloor = 2,
  titleDefaultLevel = 2,
  hideParagraphStyle = false,
}: {
  headingFloor?: number
  titleDefaultLevel?: 2 | 3
  hideParagraphStyle?: boolean
  editor: Editor
  profile?: RichTextProfile
  contract?: FieldContract
  locale?: string
  preview?: PreviewToolbarOptions
}) {
  const t = useTranslations("editor.richText")
  const historyAction = useContext(HistoryActionContext)
  const adminLocale = useLocale()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkInitial, setLinkInitial] = useState<LinkPickerValue | null>(null)
  // Capture the editor selection at the moment the dialog opens; opening it
  // moves DOM focus out of the editor, and we need to restore the range before
  // applying the link mark.
  const linkSelection = useRef<{ from: number; to: number } | null>(null)
  // Buttons come from the editor's own nodes, limited to the marks the field
  // contract allows (a title has no Link button).
  const rules = preview ? previewToolbarRules(editor, preview) : null
  const { nodes, headingLevels } = rules ?? (contract === "title" ? contractSpec("title") : PROFILE_SPECS[profile])
  const isTitle = (preview?.contract ?? contract) === "title"
  const defaultTitleLevel = preview?.resolvedContract?.headingDefaultLevel ?? titleDefaultLevel
  const marks = rules?.marks ?? (contract ? contractSpec(contract).marks : PROFILE_SPECS[profile].marks)
  const Root = preview ? ToolbarPrimitive.Root : "div"

  // useEditorState subscribes to editor transactions and re-renders this
  // component only when a selected value changes. This is the v3
  // way: `useEditor` alone no longer triggers re-renders on every transaction
  // (the v2 default was removed), so `editor.isActive(...)` read straight from
  // render would be stale — most importantly, the table contextual buttons
  // depend on `isInTable` and would never appear.
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      paragraphStyles: isTitle ? [{ value: "H1", rank: 1 }, { value: `H${defaultTitleLevel}`, rank: defaultTitleLevel }] : nodes.has("heading") ? paragraphStyleOptions(editor, preview?.headingFloor ?? headingFloor, headingLevels) : [],
      realHeadingLevel: isTitle ? editor.getAttributes("heading").level : selectedHeadingLevel(editor.state, preview?.headingFloor ?? headingFloor),
      relativeHeadingLevel: preview ? selectedHeadingLevel(editor.state, preview.headingFloor) : null,
      headingResult: preview && !isTitle && nodes.has("heading") && headingLevels.has(2)
        ? predictInlineHeading(editor, preview.headingFloor, "heading") : null,
      subheadingResult: preview && !isTitle && nodes.has("heading") && headingLevels.has(3)
        ? predictInlineHeading(editor, preview.headingFloor, "subheading") : null,
      isParagraph: editor.isActive("paragraph"),
      isBold: editor.isActive("bold"),
      isItalic: editor.isActive("italic"),
      isStrike: editor.isActive("strike"),
      isUnderline: editor.isActive("underline"),
      isHighlight: editor.isActive("highlight"),
      isSubscript: editor.isActive("subscript"),
      isSuperscript: editor.isActive("superscript"),
      isCode: editor.isActive("code"),
      isCodeBlock: editor.isActive("codeBlock"),
      isH1: editor.isActive("heading", { level: 1 }),
      isH2: editor.isActive("heading", { level: 2 }),
      isH3: editor.isActive("heading", { level: 3 }),
      isH4: editor.isActive("heading", { level: 4 }),
      isH5: editor.isActive("heading", { level: 5 }),
      isH6: editor.isActive("heading", { level: 6 }),
      isBulletList: editor.isActive("bulletList"),
      isOrderedList: editor.isActive("orderedList"),
      isBlockquote: editor.isActive("blockquote"),
      isLink: editor.isActive("link"),
      isInTable: editor.isActive("table"),
    }),
  })

  // ProseMirror restores the selection with preventScroll. Preview controls
  // live outside the iframe: focusing its Window or TipTap's default scrolling
  // focus command can reveal the frame and move the parent's preview pane.
  function focusedChain() {
    if (!preview) return editor.chain().focus()
    editor.view.focus()
    return editor.chain()
  }

  const hasLink = state.isLink

  function openLinkPicker() {
    const attrs = editor.getAttributes("link") as Record<string, unknown>
    const pageIdAttr =
      typeof attrs.pageId === "string" && attrs.pageId.length > 0
        ? (attrs.pageId as Id<"pages">)
        : null
    const href = typeof attrs.href === "string" ? attrs.href : ""
    setLinkInitial({
      mode: pageIdAttr ? "page" : "url",
      pageId: pageIdAttr,
      url: href,
      openInNewTab: attrs.target === "_blank",
      noFollow: attrs.noFollow === true,
      sponsored: attrs.sponsored === true,
      ugc: attrs.ugc === true,
    })
    const { from, to } = editor.state.selection
    linkSelection.current = { from, to }
    setLinkOpen(true)
  }

  function applyLink(result: LinkPickerResult) {
    setLinkOpen(false)
    const sel = linkSelection.current
    if (!sel) return
    editor
      .chain()
      .focus()
      .setTextSelection(sel)
      .extendMarkRange("link")
      .setMark("link", {
        href: result.href,
        target: result.openInNewTab ? "_blank" : null,
        pageId: result.pageId,
        noFollow: result.noFollow || null,
        sponsored: result.sponsored || null,
        ugc: result.ugc || null,
      })
      .run()
  }

  function removeLink() {
    setLinkOpen(false)
    const sel = linkSelection.current
    if (!sel) return
    focusedChain().setTextSelection(sel).unsetLink().run()
  }

  return (
    <PreviewToolbarContext.Provider value={!!preview}>
    <Root
      {...(preview ? {
        ref: preview.toolbarRef,
        "aria-label": t("toolbar.label"),
        "data-preview-inline-toolbar": "",
        lang: adminLocale,
        loop: true,
        onBlur: preview.onBlur,
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          if (event.key !== "Escape") return
          event.preventDefault()
          event.stopPropagation()
          editor.view.focus()
        },
      } : {})}
      onMouseDown={(e) => e.preventDefault()}
      className={preview
        ? "flex w-max shrink-0 items-center gap-0.5 bg-background px-1.5 py-1 max-md:w-full max-md:max-w-full max-md:min-w-0 max-md:flex-wrap"
        : "sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b bg-background px-1.5 py-1"}
    >
      <ToolbarButton
        title={t("toolbar.undo")}
        disabled={historyAction.disabled}
        onClick={() => {
          if (!historyAction.isPending()) focusedChain().undo().run()
        }}
      >
        <Undo className="size-4" />
      </ToolbarButton>
      <ToolbarButton
        title={t("toolbar.redo")}
        disabled={historyAction.disabled}
        onClick={() => {
          if (!historyAction.isPending()) focusedChain().redo().run()
        }}
      >
        <Redo className="size-4" />
      </ToolbarButton>
      {!hideParagraphStyle && !preview?.hideParagraphStyle && (nodes.has("paragraph") || isTitle) && (
        <Select value={state.realHeadingLevel ? `H${state.realHeadingLevel}` : "P"} onValueChange={(value) => {
          if (value === "P") focusedChain().setParagraph().run()
          else {
            const option = state.paragraphStyles.find((option) => option.value === value)
            if (option) focusedChain().setHeading({ level: option.rank as 1 | 2 | 3 | 4 | 5 | 6 }).run()
          }
        }}>
          <SelectTrigger size="sm" aria-label={t("toolbar.paragraphStyle")}><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>
            {!isTitle && <SelectItem value="P">{t("toolbar.paragraph")}</SelectItem>}
            {state.paragraphStyles.map((option) => <SelectItem key={option.value} value={option.value}>{option.value === "H1" ? t("toolbar.h1") : option.value}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
      )}
      {marks.has("bold") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.bold"),
            shortcut: modLabel("Mod-b"),
          })}
          pressed={state.isBold}
          onClick={() => focusedChain().toggleBold().run()}
        >
          <Bold className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("italic") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.italic"),
            shortcut: modLabel("Mod-i"),
          })}
          pressed={state.isItalic}
          onClick={() => focusedChain().toggleItalic().run()}
        >
          <Italic className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("underline") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.underline"),
            shortcut: modLabel("Mod-u"),
          })}
          pressed={state.isUnderline}
          onClick={() => focusedChain().toggleUnderline().run()}
        >
          <UnderlineIcon className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("strike") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.strikethrough"),
            shortcut: modLabel("Mod-Shift-s"),
          })}
          pressed={state.isStrike}
          onClick={() => focusedChain().toggleStrike().run()}
        >
          <Strikethrough className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("highlight") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.highlight"),
            shortcut: modLabel("Mod-Shift-h"),
          })}
          pressed={state.isHighlight}
          onClick={() => focusedChain().toggleHighlight().run()}
        >
          <Highlighter className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("subscript") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.subscript"),
            shortcut: modLabel("Mod-,"),
          })}
          pressed={state.isSubscript}
          onClick={() => focusedChain().toggleSubscript().run()}
        >
          <SubscriptIcon className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("superscript") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.superscript"),
            shortcut: modLabel("Mod-."),
          })}
          pressed={state.isSuperscript}
          onClick={() => focusedChain().toggleSuperscript().run()}
        >
          <SuperscriptIcon className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("code") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.inlineCode"),
            shortcut: modLabel("Mod-e"),
          })}
          pressed={state.isCode}
          onClick={() => focusedChain().toggleCode().run()}
        >
          <Code className="size-4" />
        </ToolbarButton>
      )}
      {nodes.has("bulletList") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.bulletList"),
            shortcut: modLabel("Mod-Shift-8"),
          })}
          pressed={state.isBulletList}
          onClick={() => focusedChain().toggleBulletList().run()}
        >
          <List className="size-4" />
        </ToolbarButton>
      )}
      {nodes.has("orderedList") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.numberedList"),
            shortcut: modLabel("Mod-Shift-7"),
          })}
          pressed={state.isOrderedList}
          onClick={() => focusedChain().toggleOrderedList().run()}
        >
          <ListOrdered className="size-4" />
        </ToolbarButton>
      )}
      {nodes.has("blockquote") && (
        <ToolbarButton
          title={t("toolbar.withShortcut", {
            action: t("toolbar.blockquote"),
            shortcut: modLabel("Mod-Shift-b"),
          })}
          pressed={state.isBlockquote}
          onClick={() => focusedChain().toggleBlockquote().run()}
        >
          <Quote className="size-4" />
        </ToolbarButton>
      )}
      {preview && nodes.has("codeBlock") && (
        <ToolbarButton
          title={t("slash.codeBlock.label")}
          pressed={state.isCodeBlock}
          onClick={() => focusedChain().toggleCodeBlock().run()}
        >
          <Code className="size-4" />
        </ToolbarButton>
      )}
      {marks.has("link") && (
        <>
          <ToolbarButton
            title={t("toolbar.link")}
            active={hasLink}
            onClick={openLinkPicker}
          >
            <LinkIcon className="size-4" />
          </ToolbarButton>
          <LinkPickerDialog
            locale={locale}
            open={linkOpen}
            onOpenChange={setLinkOpen}
            initial={linkInitial}
            hasExisting={hasLink}
            onApply={applyLink}
            onRemove={removeLink}
          />
        </>
      )}
      {nodes.has("image") && (
        <>
          <ToolbarButton
            title={t("toolbar.insertImage")}
            onClick={() => setPickerOpen(true)}
          >
            <ImageIcon className="size-4" />
          </ToolbarButton>
          <MediaPicker
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            onSelect={(img) => {
              if (img.url) {
                editor
                  .chain()
                  .focus()
                  .setImage({ src: img.url, alt: img.alt })
                  .run()
              }
            }}
          />
        </>
      )}
      {nodes.has("horizontalRule") && (
        <ToolbarButton
          title={t("toolbar.horizontalRule")}
          onClick={() => focusedChain().setHorizontalRule().run()}
        >
          <Minus className="size-4" />
        </ToolbarButton>
      )}
      {nodes.has("table") && (
        <>
          <ToolbarButton
            title={t("toolbar.insertTable")}
            active={state.isInTable}
            onClick={() =>
              editor
                .chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run()
            }
          >
            <TableIcon className="size-4" />
          </ToolbarButton>
          {/* Contextual cell controls — only inside a table. */}
          {state.isInTable && (
            <>
              <ToolbarButton
                title={t("toolbar.addRowAbove")}
                onClick={() => focusedChain().addRowBefore().run()}
              >
                <ArrowUpToLine className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.addRowBelow")}
                onClick={() => focusedChain().addRowAfter().run()}
              >
                <ArrowDownToLine className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.deleteRow")}
                onClick={() => focusedChain().deleteRow().run()}
              >
                <Rows3 className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.addColumnLeft")}
                onClick={() => focusedChain().addColumnBefore().run()}
              >
                <ArrowLeftToLine className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.addColumnRight")}
                onClick={() => focusedChain().addColumnAfter().run()}
              >
                <ArrowRightToLine className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.deleteColumn")}
                onClick={() => focusedChain().deleteColumn().run()}
              >
                <Columns3 className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.toggleHeaderRow")}
                onClick={() => focusedChain().toggleHeaderRow().run()}
              >
                <HeadingIcon className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.mergeSplitCells")}
                onClick={() => focusedChain().mergeOrSplit().run()}
              >
                <TableCellsMerge className="size-4" />
              </ToolbarButton>
              <ToolbarButton
                title={t("toolbar.deleteTable")}
                onClick={() => focusedChain().deleteTable().run()}
              >
                <Trash2 className="size-4" />
              </ToolbarButton>
            </>
          )}
        </>
      )}
    </Root>
    </PreviewToolbarContext.Provider>
  )
}

/** The editor's extensions: the profile's, narrowed and extended for a title. */
function extensionsFor(profile: RichTextProfile, contract?: FieldContract) {
  const base = extensionsForProfile(profile)
  if (contract !== "title") return base
  return [...extensionsForContract("title"), TitleInput]
}

export function RichTextEditor({
  id,
  value,
  fieldPath,
  onChange,
  profile = "basic",
  contract,
  titleDefaultLevel,
  variant,
  label,
  sourceValue,
  translate,
  generate,
  locale,
  disabled = false,
  invalid,
  required = false,
  describedBy,
}: {
  id?: string
  fieldPath?: string
  value: string
  /** Receives the document serialized as PM-JSON. */
  onChange: (json: string) => void
  profile?: RichTextProfile
  /** Set for a title field: Enter, paste, marks and the toolbar follow the title contract. */
  contract?: FieldContract
  titleDefaultLevel?: 2 | 3
  /** Page-owned heading typography; the editor and toolbar stay shared. */
  variant?: "pageHeading"
  label?: string
  sourceValue?: string
  translate?: FieldTranslate
  generate?: FieldGenerate
  /** The language being edited; a late AI answer is dropped if it changes. */
  locale?: string
  disabled?: boolean
  invalid?: boolean
  /** The field must be filled before Publish: the editable says so to assistive tech. */
  required?: boolean
  describedBy?: string
}) {
  const headingFloor = useRichTextHeadingFloor(fieldPath)
  const isHistoryPending = useRichTextHistoryPending()
  const editorContract = contract === "title" ? resolveFieldContract({ contract, heading: { role: titleDefaultLevel === 3 ? "itemTitle" : "blockTitle" } }) : undefined
  const displayError = useCaughtError()
  const t = useTranslations("editor.richText")
  const tFields = useTranslations("editor.fields")
  // The newest editing language, read when a slash AI answer arrives.
  const localeRef = useRef(locale)
  useLayoutEffect(() => {
    localeRef.current = locale
  })
  // False from the moment this editor unmounts. TipTap destroys the editor in
  // setTimeout(…, 1), so `isDestroyed` alone misses an answer in that tick.
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const confirm = useConfirm()
  const promptUser = usePrompt()
  const [slashState, setSlashState] = useState<SlashState | null>(null)
  const [slashActiveIndex, setSlashActiveIndex] = useState(0)
  const [slashRunningId, setSlashRunningId] = useState<string | null>(null)
  // Raw JSON strings this editor emitted, newest last. The effect below reads
  // them to recognise the parent echoing our own output back.
  const emittedRef = useRef<string[]>([])
  const caretHostRef = useRef<HTMLDivElement>(null)
  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      ...extensionsFor(profile, contract),
      ...((contract ?? profile) === "basic" ? [BasicTextPaste] : []),
      UndoRedo,
      PendingHistory.configure({ isPending: isHistoryPending }),
    ],
    content: toEditorContent(value, profile, contract, editorContract),
    onUpdate: ({ editor }) => {
      const json = JSON.stringify(editor.getJSON())
      emittedRef.current.push(json)
      if (emittedRef.current.length > 100) emittedRef.current.shift()
      onChange(json)
    },
    editorProps: {
      attributes: {
        ...(id ? { id } : {}),
        ...(label ? { "aria-label": label } : {}),
        "aria-multiline": contract === "title" ? "false" : "true",
        "aria-disabled": String(disabled),
        "aria-invalid": String(!!invalid),
        ...(required ? { "aria-required": "true" } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        // `prose` styles typography, with the same palette and dark-mode
        // inversion as the other rich-text views (A8: without
        // `dark:prose-invert` the text is grey-700 on the dark background).
        // Tables need an explicit grid because
        // Tailwind typography only draws faint row rules (no cell borders /
        // header fill). These arbitrary utilities are editor-chrome CSS — they
        // style the editing surface, not the stored block content.
        class:
          "prose prose-sm prose-neutral prose-p:my-[var(--public-paragraph-gap)] dark:prose-invert max-w-none px-3 py-2 focus:outline-none [&_mark]:bg-mark-background [&_mark]:text-mark-foreground " +
          (contract === "title" ? "min-h-11 [&_h1]:[font-size:inherit] [&_h1]:[font-weight:inherit] [&_h1]:[line-height:inherit] [&_h1]:my-0 [&_h2]:[font-size:inherit] [&_h2]:[font-weight:inherit] [&_h2]:[line-height:inherit] [&_h2]:my-0 [&_h3]:[font-size:inherit] [&_h3]:[font-weight:inherit] [&_h3]:[line-height:inherit] [&_h3]:my-0 " : "min-h-[8rem] ") +
          (variant === "pageHeading" ? "text-xl font-semibold [&_p]:my-0 " : "") +
          "[&_table]:w-full [&_table]:my-3 [&_table]:border-collapse [&_table]:table-fixed " +
          "[&_.tableWrapper]:overflow-x-auto " +
          "[&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:p-2 [&_th]:text-left [&_th]:font-semibold [&_th]:align-top " +
          "[&_td]:border [&_td]:border-border [&_td]:p-2 [&_td]:align-top [&_td]:min-w-[2rem] " +
          "[&_.selectedCell]:bg-primary/10 [&_.column-resize-handle]:bg-primary [&_.column-resize-handle]:w-[3px]" +
          ((contract ?? profile) === "basic" ? ` ${BASIC_PARAGRAPH_GAP}` : ""),
      },
    },
  })

  useLayoutEffect(() => {
    editor?.setEditable(!disabled, false)
  }, [editor, disabled])

  const slashCommands: SlashCommand[] = (() => {
    if (!editor || !slashState) return []

    const activeEditor = editor
    const { nodes, headingLevels } = PROFILE_SPECS[profile]
    const marks = contract ? contractSpec(contract).marks : PROFILE_SPECS[profile].marks
    const currentJson = JSON.stringify(activeEditor.getJSON())
    const hasContent = fieldHasContent(currentJson)
    const fieldLabel = label ?? t("richText")

    function replaceContent(next: string) {
      activeEditor.chain()
        .setMeta(TITLE_CONTENT_RESEED_META, contract === "title")
        .setContent(toEditorContent(next, profile, contract, editorContract))
        .run()
    }

    // Snapshot this field's document right before an AI request. The answer
    // is dropped with a toast if, when it arrives, the language changed, the
    // document changed, or the editor is gone.
    function beginAnswer(stillCurrent: () => boolean) {
      const startDoc = JSON.stringify(activeEditor.getJSON())
      return function apply(next: string) {
        if (
          activeEditor.isDestroyed ||
          !stillCurrent() ||
          JSON.stringify(activeEditor.getJSON()) !== startDoc
        ) {
          toast.error(tFields("changedDuringAi"))
          return
        }
        replaceContent(next)
      }
    }

    async function writeWithAI(stillCurrent: () => boolean) {
      if (!generate) return
      if (hasContent) {
        const ok = await confirm({
          title: t("replace.title", { label: fieldLabel }),
          description: t("replace.writeDescription"),
          confirmText: t("replace.action"),
          destructive: true,
        })
        if (!ok) return
      }
      const brief = await promptUser({
        title: t("write.title", { label: fieldLabel }),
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
      const apply = beginAnswer(stillCurrent)
      apply(await generate.run(brief, fieldLabel, "richText", profile))
    }

    async function refineWithAI(
      stillCurrent: () => boolean,
      instruction?: string
    ) {
      if (!generate || !hasContent) return
      const promptInstruction =
        instruction ??
        (await promptUser({
          title: t("refine.title", { label: fieldLabel }),
          description: t("refine.description"),
          label: t("refine.instruction"),
          placeholder: t("refine.placeholder"),
          confirmText: t("refine.action"),
          presets: generate.refinePresets as
            { label: string; body: string }[] | undefined,
          presetsVariant: "chips",
          presetsLabel: t("refine.presets"),
        }))
      if (!promptInstruction) return
      const apply = beginAnswer(stillCurrent)
      apply(
        await generate.runRefine(
          currentJson,
          promptInstruction,
          fieldLabel,
          "richText"
        )
      )
    }

    async function translateField(stillCurrent: () => boolean) {
      if (!translate || !sourceValue) return
      if (hasContent) {
        const ok = await confirm({
          title: t("replace.title", { label: fieldLabel }),
          description: t("replace.translationDescription", {
            locale: translate.sourceLocale.toUpperCase(),
          }),
          confirmText: t("replace.action"),
          destructive: true,
        })
        if (!ok) return
      }
      const apply = beginAnswer(stillCurrent)
      apply(await translate.run(sourceValue, "richText"))
    }

    function fromSlash(
      run: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>
    ) {
      if (!slashState) return
      run(
        activeEditor
          .chain()
          .focus()
          .deleteRange({ from: slashState.from, to: slashState.to })
      ).run()
    }

    async function promptImage() {
      const src = await promptUser({
        title: t("insertImage.title"),
        label: t("insertImage.label"),
        placeholder: t("insertImage.placeholder"),
        confirmText: t("insert"),
      })
      if (!src || !slashState) return
      activeEditor
        .chain()
        .focus()
        .deleteRange({ from: slashState.from, to: slashState.to })
        .setImage({ src })
        .run()
    }

    async function promptLink() {
      const href = await promptUser({
        title: t("insertLink.title"),
        label: t("insertLink.label"),
        placeholder: t("insertLink.placeholder"),
        confirmText: t("insert"),
      })
      if (!href || !slashState) return
      activeEditor
        .chain()
        .focus()
        .deleteRange({ from: slashState.from, to: slashState.to })
        .insertContent({
          type: "text",
          text: href,
          marks: [{ type: "link", attrs: { href } }],
        })
        .run()
    }

    const commands: SlashCommand[] = []

    if (generate) {
      commands.push({
        id: "ai-write",
        label: t("slash.aiWrite.label"),
        description: t("slash.aiWrite.description"),
        icon: PencilLine,
        keywords: ["ai", "write", "assistant", "generate"],
        run: writeWithAI,
      })

      commands.push(
        {
          id: "ai-improve",
          label: t("slash.improve.label"),
          description: t("slash.improve.description"),
          icon: WandSparkles,
          keywords: ["ai", "rewrite", "refine"],
          disabled: !hasContent,
          run: (stillCurrent) =>
            refineWithAI(stillCurrent, "Improve clarity while preserving meaning."),
        },
        {
          id: "ai-shorten",
          label: t("slash.shorten.label"),
          description: t("slash.shorten.description"),
          icon: Wand2,
          keywords: ["ai", "shorten", "concise"],
          disabled: !hasContent,
          run: (stillCurrent) =>
            refineWithAI(stillCurrent, "Make this shorter and more concise."),
        },
        {
          id: "ai-expand",
          label: t("slash.expand.label"),
          description: t("slash.expand.description"),
          icon: Wand2,
          keywords: ["ai", "expand", "longer"],
          disabled: !hasContent,
          run: (stillCurrent) =>
            refineWithAI(stillCurrent, "Expand this with useful detail."),
        },
        {
          id: "ai-tone",
          label: t("slash.tone.label"),
          description: t("slash.tone.description"),
          icon: Wand2,
          keywords: ["ai", "tone", "voice"],
          disabled: !hasContent,
          run: (stillCurrent) => refineWithAI(stillCurrent),
        }
      )
    }

    if (translate) {
      commands.push({
        id: "ai-translate",
        label: t("slash.translate.label", {
          locale: translate.sourceLocale.toUpperCase(),
        }),
        description: sourceValue
          ? t("slash.translate.description")
          : t("slash.translate.noSource"),
        icon: Sparkles,
        keywords: ["ai", "translate", "localize"],
        disabled: !sourceValue,
        run: translateField,
      })
    }

    if (nodes.has("paragraph")) {
      commands.push({
        id: "paragraph",
        label: t("slash.paragraph.label"),
        description: t("slash.paragraph.description"),
        icon: Pilcrow,
        run: () => fromSlash((chain) => chain.setParagraph()),
      })
    }

    if (nodes.has("heading")) {
      ;[...headingLevels].forEach((level) => {
        const icons = {
          1: HeadingIcon,
          2: Heading2,
          3: Heading3,
          4: Heading4,
          5: Heading5,
          6: Heading6,
        } as const
        commands.push({
          id: `heading-${level}`,
          label: t("slash.heading.label", { level }),
          description: t("slash.heading.description"),
          icon: icons[level as keyof typeof icons],
          shortcut: modLabel(`Mod-Alt-${level}`),
          keywords: ["title", "header"],
          run: () =>
            fromSlash((chain) =>
              chain.toggleHeading({
                level: level as 1 | 2 | 3 | 4 | 5 | 6,
              })
            ),
        })
      })
    }

    if (nodes.has("bulletList")) {
      commands.push({
        id: "bullet-list",
        label: t("slash.bulletList.label"),
        description: t("slash.bulletList.description"),
        icon: List,
        shortcut: modLabel("Mod-Shift-8"),
        run: () => fromSlash((chain) => chain.toggleBulletList()),
      })
    }

    if (nodes.has("orderedList")) {
      commands.push({
        id: "ordered-list",
        label: t("slash.numberedList.label"),
        description: t("slash.numberedList.description"),
        icon: ListOrdered,
        shortcut: modLabel("Mod-Shift-7"),
        run: () => fromSlash((chain) => chain.toggleOrderedList()),
      })
    }

    if (nodes.has("blockquote")) {
      commands.push({
        id: "blockquote",
        label: t("slash.quote.label"),
        description: t("slash.quote.description"),
        icon: Quote,
        shortcut: modLabel("Mod-Shift-b"),
        run: () => fromSlash((chain) => chain.toggleBlockquote()),
      })
    }

    if (nodes.has("codeBlock")) {
      commands.push({
        id: "code-block",
        label: t("slash.codeBlock.label"),
        description: t("slash.codeBlock.description"),
        icon: Code,
        shortcut: modLabel("Mod-Alt-c"),
        run: () => fromSlash((chain) => chain.toggleCodeBlock()),
      })
    }

    if (nodes.has("horizontalRule")) {
      commands.push({
        id: "divider",
        label: t("slash.divider.label"),
        description: t("slash.divider.description"),
        icon: Minus,
        run: () => fromSlash((chain) => chain.setHorizontalRule()),
      })
    }

    if (nodes.has("table")) {
      commands.push({
        id: "table",
        label: t("slash.table.label"),
        description: t("slash.table.description"),
        icon: TableIcon,
        run: () =>
          fromSlash((chain) =>
            chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          ),
      })
    }

    if (nodes.has("image")) {
      commands.push({
        id: "image",
        label: t("slash.image.label"),
        description: t("slash.image.description"),
        icon: ImageIcon,
        run: promptImage,
      })
    }

    if (marks.has("link")) {
      commands.push({
        id: "link",
        label: t("slash.link.label"),
        description: t("slash.link.description"),
        icon: LinkIcon,
        run: promptLink,
      })
    }

    ;[
      [
        "bold",
        t("toolbar.bold"),
        Bold,
        "Mod-b",
        () => fromSlash((chain) => chain.toggleBold()),
      ],
      [
        "italic",
        t("toolbar.italic"),
        Italic,
        "Mod-i",
        () => fromSlash((chain) => chain.toggleItalic()),
      ],
      [
        "underline",
        t("toolbar.underline"),
        UnderlineIcon,
        "Mod-u",
        () => fromSlash((chain) => chain.toggleUnderline()),
      ],
      [
        "strike",
        t("toolbar.strikethrough"),
        Strikethrough,
        "Mod-Shift-s",
        () => fromSlash((chain) => chain.toggleStrike()),
      ],
      [
        "highlight",
        t("toolbar.highlight"),
        Highlighter,
        "Mod-Shift-h",
        () => fromSlash((chain) => chain.toggleHighlight()),
      ],
      [
        "subscript",
        t("toolbar.subscript"),
        SubscriptIcon,
        "Mod-,",
        () => fromSlash((chain) => chain.toggleSubscript()),
      ],
      [
        "superscript",
        t("toolbar.superscript"),
        SuperscriptIcon,
        "Mod-.",
        () => fromSlash((chain) => chain.toggleSuperscript()),
      ],
      [
        "code",
        t("toolbar.inlineCode"),
        Code,
        "Mod-e",
        () => fromSlash((chain) => chain.toggleCode()),
      ],
    ].forEach(([id, label, icon, shortcut, run]) => {
      if (!marks.has(id as string)) return
      commands.push({
        id: id as string,
        label: label as string,
        description: t("slash.textFormatting"),
        icon: icon as SlashCommand["icon"],
        shortcut: modLabel(shortcut as string),
        run: run as SlashCommand["run"],
      })
    })

    const scored: { command: SlashCommand; score: number }[] = []
    for (const command of commands) {
      const score = slashScore(command, slashState.query)
      if (score > 0) scored.push({ command, score })
    }

    scored.sort((a, b) => b.score - a.score)
    return scored.map(({ command }) => command)
  })()

  useEffect(() => {
    if (!editor) return

    function updateSlashState() {
      setSlashState(detectSlashState(editor!))
    }

    function closeSlashState() {
      setSlashState(null)
    }

    editor.on("transaction", updateSlashState)
    editor.on("selectionUpdate", updateSlashState)
    editor.on("focus", updateSlashState)
    editor.on("blur", closeSlashState)

    return () => {
      editor.off("transaction", updateSlashState)
      editor.off("selectionUpdate", updateSlashState)
      editor.off("focus", updateSlashState)
      editor.off("blur", closeSlashState)
    }
  }, [editor])

  const boundedSlashActiveIndex = Math.min(
    slashActiveIndex,
    Math.max(0, slashCommands.length - 1)
  )

  async function runSlashCommand(command: SlashCommand | undefined) {
    if (!command || command.disabled || slashRunningId) return
    setSlashRunningId(command.id)
    setSlashState(null)
    const startLocale = localeRef.current
    await Promise.resolve()
      .then(() =>
        command.run(
          () => mountedRef.current && localeRef.current === startLocale
        )
      )
      .then(
        () => {
          setSlashRunningId(null)
        },
        (err: unknown) => {
          // A refused Save already told the owner why.
          if (!(err instanceof PageSaveRefusedError)) {
            toast.error(displayError(err, t("commandFailed")))
          }
          setSlashRunningId(null)
        }
      )
  }

  function handleSlashKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!slashState) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      setSlashState(null)
      return
    }
    if (slashCommands.length === 0) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setSlashActiveIndex((index) =>
        Math.min(slashCommands.length - 1, index + 1)
      )
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      setSlashActiveIndex((index) => Math.max(0, index - 1))
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      void runSlashCommand(slashCommands[boundedSlashActiveIndex])
    }
  }

  // Sync external `value` changes into a mounted editor. The block editors reuse
  // the same instance across edits (stable block id → no remount), so an AI
  // field-level translate that rewrites `value` would otherwise leave the editor
  // showing the pre-translation text.
  //
  // A `value` that arrives here is not always new: React runs this effect after
  // more keystrokes may have landed, so the parent can hand back a document the
  // editor emitted a moment ago while the live doc is already ahead of it.
  // Applying that echo would revert the newer typing and add undo entries. The
  // policy is idempotent under effect replay (StrictMode, dependency changes):
  //   1. `value` equals the live doc (raw, else after the same normalisation
  //      the editor applies to a value): the parent has caught up. Forget the
  //      emissions.
  //   2. `value` equals something this editor emitted (raw, else normalised):
  //      a stale echo of our own typing, possibly coalesced or out of order
  //      before the sync. Do nothing, and keep the emissions; they clear at the
  //      next sync.
  //   3. Otherwise it is a real external change (AI translate, restore, locale
  //      switch): replace the doc without emitting and without an undo entry,
  //      because the owner never typed it.
  // Accepted limits: before the parent catches up, an external value equal to
  // one of the still-unechoed emissions counts as an echo. After it catches up,
  // an older value is a parent write and applies, because the parent is the
  // source of truth (this is what makes Restore of an earlier typed state work).
  useEffect(() => {
    if (!editor) return
    const converted = toEditorContent(value, profile, contract, editorContract)
    const incoming = JSON.stringify(converted)
    const live = JSON.stringify(editor.getJSON())
    if (
      incoming === live ||
      incoming === JSON.stringify(toEditorContent(live, profile, contract, editorContract))
    ) {
      emittedRef.current = []
      return
    }
    const isEcho = emittedRef.current.some(
      (raw) =>
        raw === value ||
        JSON.stringify(toEditorContent(raw, profile, contract, editorContract)) === incoming
    )
    if (isEcho) return
    emittedRef.current = []
    editor
      .chain()
      .setMeta("addToHistory", false)
      .setMeta(TITLE_CONTENT_RESEED_META, contract === "title")
      .setContent(converted, { emitUpdate: false })
      .run()
  }, [value, editor, profile, contract, editorContract])

  // Lets a preview click place this editor's caret (see rich-text-caret.ts).
  // Registered once per editor instance, never on a plain re-render. No
  // scroll here: the block form brings the field into view after the clicks.
  useEffect(() => {
    const host = caretHostRef.current
    if (!editor || !host) return
    return registerRichTextCaret(host, (offset, clickCount) => {
      if (!editor.isEditable) return
      const pos = richTextPositionAtTextOffset(editor.state.doc, offset)
      editor.view.dom.focus({ preventScroll: true })
      if (pos !== undefined)
        editor
          .chain()
          .setTextSelection(
            richTextSelectionAtPos(editor.state.doc, pos, clickCount)
          )
          .run()
    })
  }, [editor])

  if (!editor) return null

  return (
    <div
      ref={caretHostRef}
      inert={disabled || undefined}
      className="rounded-md border bg-background"
      onKeyDownCapture={handleSlashKeyDown}
    >
      <Toolbar headingFloor={headingFloor} titleDefaultLevel={titleDefaultLevel} hideParagraphStyle={variant === "pageHeading"} key={editor.instanceId} editor={editor} profile={profile} contract={contract} locale={locale} />
      <EditorContent editor={editor} />
      <div className="sr-only" aria-live="polite" aria-atomic={true}>
        {slashState ? slashCommands[boundedSlashActiveIndex]?.label ?? "" : ""}
      </div>
      {slashState && (
        <SlashCommandMenu
          state={slashState}
          commands={slashCommands}
          activeIndex={boundedSlashActiveIndex}
          runningId={slashRunningId}
          onActiveIndexChange={setSlashActiveIndex}
          onRun={(command) => void runSlashCommand(command)}
        />
      )}
    </div>
  )
}
