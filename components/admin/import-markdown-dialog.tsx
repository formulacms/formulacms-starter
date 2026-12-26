"use client"

import { useRef, useReducer, useState, type RefObject } from "react"
import { useTranslations } from "next-intl"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import type { pageNameKind } from "@/convex/lib/contentTypes/pageHeading"
import { FileText, Upload } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  markdownToPmJson,
  readFileAsText,
} from "@/lib/import/markdown-to-pmjson"

export type MarkdownImportData = {
  title: string
  heading: string
  /** PM-JSON string for the rich-text block. */
  body: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  /** What the content type calls this field; a page keeps the `#` line in its text. */
  nameKind: ReturnType<typeof pageNameKind>
  /** The name typed before the dialog opened; it wins over the Markdown. */
  initialName: string
  /** The name without a typed name and without a `#` line, in the content language. */
  defaultName: string
  /** Called when the user confirms the import. */
  onImport: (data: MarkdownImportData) => void | Promise<void>
}

type State = {
  markdown: string
  fileName: string
  /** null until the site owner types a name here. */
  typedName: string | null
  error: string
  isDragging: boolean
}

type Action =
  | { type: "LOAD_FILE"; text: string; fileName: string }
  | { type: "SET_MARKDOWN"; payload: string }
  | { type: "SET_NAME"; payload: string }
  | { type: "SET_ERROR"; payload: string }
  | { type: "SET_DRAGGING"; payload: boolean }
  | { type: "RESET" }

const initialState: State = {
  markdown: "",
  fileName: "",
  typedName: null,
  error: "",
  isDragging: false,
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "LOAD_FILE":
      return {
        ...state,
        error: "",
        markdown: action.text,
        fileName: action.fileName,
      }
    case "SET_MARKDOWN":
      return {
        ...state,
        markdown: action.payload,
        fileName: "",
      }
    case "SET_NAME":
      return { ...state, typedName: action.payload }
    case "SET_ERROR":
      return { ...state, error: action.payload }
    case "SET_DRAGGING":
      return { ...state, isDragging: action.payload }
    case "RESET":
      return initialState
  }
}

export function ImportMarkdownDialog({
  open,
  onOpenChange,
  onImport,
  returnFocusRef,
  nameKind,
  initialName,
  defaultName,
}: Props) {
  const displayError = useCaughtError()
  const t = useTranslations("editor.markdownImport")
  const tNew = useTranslations("pages.newForm")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importingRef = useRef(false)
  const [isImporting, setIsImporting] = useState(false)
  const [state, dispatch] = useReducer(reducer, initialState)
  const { markdown, fileName, error, isDragging } = state
  const typedName = state.typedName ?? initialName
  const keepHeading = nameKind === "name"
  const fileTitle = keepHeading
    ? ""
    : fileName.replace(/\.(md|markdown)$/i, "").replace(/[-_]/g, " ")

  function reset() {
    dispatch({ type: "RESET" })
  }

  function close() {
    if (importingRef.current) return
    reset()
    onOpenChange(false)
  }

  async function loadFile(file: File) {
    if (!file.name.endsWith(".md") && !file.name.endsWith(".markdown")) {
      dispatch({
        type: "SET_ERROR",
        payload: t("invalidFile"),
      })
      return
    }
    try {
      const text = await readFileAsText(file)
      dispatch({ type: "LOAD_FILE", text, fileName: file.name })
    } catch {
      dispatch({
        type: "SET_ERROR",
        payload: t("readFailed"),
      })
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) await loadFile(file)
    e.target.value = ""
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    dispatch({ type: "SET_DRAGGING", payload: false })
    const file = e.dataTransfer.files[0]
    if (file) loadFile(file)
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault()
    dispatch({ type: "SET_DRAGGING", payload: true })
  }

  async function handleConfirm() {
    if (importingRef.current) return
    if (!markdown.trim()) {
      dispatch({ type: "SET_ERROR", payload: t("noContent") })
      return
    }
    importingRef.current = true
    setIsImporting(true)
    dispatch({ type: "SET_ERROR", payload: "" })
    let fallback = t("parseFailed")
    try {
      const result = markdownToPmJson(
        markdown,
        fileTitle || defaultName,
        keepHeading
      )
      const title = typedName.trim() || result.title || defaultName
      fallback = t("importFailed")
      const heading =
        title === result.title
          ? result.heading
          : markdownToPmJson("", title).heading
      await onImport({ title, heading, body: result.body })
      importingRef.current = false
      close()
    } catch (err) {
      dispatch({
        type: "SET_ERROR",
        payload: displayError(err, fallback),
      })
    } finally {
      importingRef.current = false
      setIsImporting(false)
    }
  }

  let extractedHeadingTitle = ""
  if (markdown.trim() && !typedName) {
    try {
      extractedHeadingTitle = markdownToPmJson(markdown, fileTitle).title
    } catch {
      // Confirm shows the conversion error.
    }
  }
  const lineCount = markdown.trim() ? markdown.trim().split("\n").length : 0
  const wordCount = markdown.trim()
    ? markdown.trim().split(/\s+/).filter(Boolean).length
    : 0

  if (!open) return null

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) close()
        else onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocusRef?.current?.focus()
        }}
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col gap-0 overflow-hidden border bg-card p-0 shadow-xl ring-0 sm:max-w-lg"
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-2 border-b px-5 py-4">
          <FileText className="size-4 text-muted-foreground" />
          <DialogTitle className="font-sans text-sm leading-5 font-semibold">
            {t("title")}
          </DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Drop zone / file picker */}
          {/* Drop zone — div instead of button to avoid <input> inside <button> (invalid HTML) */}
          <div
            role="button"
            tabIndex={0}
            aria-disabled={isImporting}
            onDrop={(e) => {
              if (importingRef.current) e.preventDefault()
              else handleDrop(e)
            }}
            onDragOver={handleDragOver}
            onDragLeave={() =>
              dispatch({ type: "SET_DRAGGING", payload: false })
            }
            onClick={() => {
              if (!importingRef.current) fileInputRef.current?.click()
            }}
            onKeyDown={(e) => {
              if (!importingRef.current && (e.key === "Enter" || e.key === " "))
                fileInputRef.current?.click()
            }}
            className={[
              "flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 transition-colors",
              isDragging
                ? "border-primary bg-primary/5"
                : "border-border hover:border-primary/50 hover:bg-accent/30",
            ].join(" ")}
          >
            <Upload className="size-5 text-muted-foreground" />
            <span className="text-center text-sm text-muted-foreground">
              {fileName ? (
                <>
                  <strong className="text-foreground">{fileName}</strong> —{" "}
                  {t("fileSummary", { lineCount, wordCount })}
                </>
              ) : (
                t.rich("dropPrompt", {
                  extension: (chunks) => <strong>{chunks}</strong>,
                })
              )}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              aria-label={t("fileLabel")}
              accept=".md,.markdown"
              disabled={isImporting}
              className="sr-only"
              onChange={handleFileChange}
            />
          </div>

          {/* Paste fallback */}
          <div className="space-y-1.5">
            <label
              htmlFor="markdown-paste"
              className="text-xs font-medium text-muted-foreground"
            >
              {t("pasteLabel")}
            </label>
            <textarea
              id="markdown-paste"
              value={markdown}
              disabled={isImporting}
              onChange={(e) =>
                dispatch({ type: "SET_MARKDOWN", payload: e.target.value })
              }
              placeholder={t("pastePlaceholder")}
              rows={6}
              className="w-full resize-none rounded-md border bg-background px-3 py-2 font-mono text-sm focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>

          {/* Name */}
          {markdown.trim() && (
            <div className="space-y-1.5">
              <label
                htmlFor="title-override"
                className="text-xs font-medium text-muted-foreground"
              >
                {tNew(`${nameKind}Label`)}
                <span className="ml-1 font-normal">{t("pageTitleHint")}</span>
              </label>
              <input
                id="title-override"
                type="text"
                value={typedName || extractedHeadingTitle}
                disabled={isImporting}
                onChange={(e) =>
                  dispatch({ type: "SET_NAME", payload: e.target.value })
                }
                placeholder={t("titlePlaceholder")}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:ring-1 focus:ring-ring focus:outline-none"
              />
            </div>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <DialogFooter className="shrink-0 flex-row items-center justify-end gap-3 border-t px-5 py-4">
          <button
            type="button"
            onClick={close}
            disabled={isImporting}
            className="rounded-md border px-4 py-2 text-sm transition-colors hover:bg-accent"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={isImporting || !markdown.trim()}
            onClick={handleConfirm}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("action")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
