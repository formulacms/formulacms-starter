"use client"

import { useEffect, useImperativeHandle, useRef, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { isUploadedIconValue, type UploadedIconValue } from "@/convex/lib/blocks/primitives"
import type { ImageField } from "@/convex/lib/blocks"
import { MediaBrowser, type Media } from "../media-browser"
import { MediaDetailDialog } from "../media-library"
import { toImageField } from "../media-picker"
import { fileTypeLabel } from "@/lib/media/icon-warnings"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Ban, Check, Search } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { BlockIcon } from "@/components/blocks/render-helpers"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  PICKER_GROUPS,
  SOCIAL_GROUP_ID,
  pickerIconCount,
  pickerIconLabel,
  searchPickerIcons,
  type PickerIcon,
} from "@/lib/blocks/system-icon-search"
import { cn } from "@/lib/utils"

/** The value of an icon field for a file. An image field has no `textColour`. */
const iconOf = (media: Media) => ({ ...toImageField(media), ...(media.textColour && { textColour: media.textColour }) })

/**
 * The one shared icon picker (owner decision D8). Opened from an icon field in
 * the page editor side panel. It lists the System icons as pictures with their
 * names, in groups, with a search box (English and French). Picking a tile or
 * "No icon" calls `onPick` and closes the dialog.
 *
 * The body is a list of panels so the My icons tab (unit C3) can add a second
 * panel and a tab bar here without rewriting the dialog. With one panel there
 * is no tab bar: a single dead tab would be a control nobody asked for.
 */
export function SystemIconPickerDialog({
  open,
  onOpenChange,
  value,
  optional,
  onPick,
  returnFocusRef,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The current system icon or image selection, or undefined when empty. */
  value: string | ImageField | undefined
  /** The block marks the icon optional: the "No icon" choice is offered. */
  optional: boolean
  /** Receives the picked icon name, or undefined for "No icon". */
  onPick: (name: string | UploadedIconValue | undefined) => void
  /** The button that opened the dialog gets focus back on close (Safari does not focus a clicked button). */
  returnFocusRef: React.RefObject<HTMLElement | null>
}) {
  const t = useTranslations("editor.iconField")
  const mediaEscape = useRef<((event: KeyboardEvent) => void) | null>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => mediaEscape.current?.(event)}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocusRef.current?.focus()
        }}
        className="flex h-[min(740px,calc(100dvh-2rem))] flex-col sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <PickerBody
          mediaEscape={mediaEscape}
          value={value}
          optional={optional}
          onPick={(name) => {
            onPick(name)
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

/** Mounted only while the dialog is open, so search starts empty. */
function PickerBody({ value, optional, onPick, mediaEscape }: {
  mediaEscape: React.RefObject<((event: KeyboardEvent) => void) | null>
  value: string | ImageField | undefined
  optional: boolean
  onPick: (value: string | UploadedIconValue | undefined) => void
}) {
  const t = useTranslations("editor.iconField")
  const tb = useTranslations("editor.mediaBrowser")
  const [query, setQuery] = useState("")
  const [tab, setTab] = useState("system")
  const [mediaOpen, setMediaOpen] = useState(false)
  const [selected, setSelected] = useState<Media | null>(null)
  const [uploadedHere, setUploadedHere] = useState(false)
  const selectedRef = useRef<Media | null>(null)
  const request = useRef(0)
  const autoLoads = useRef(0)
  const currentRequest = request.current
  useEffect(() => () => { request.current += 1 }, [])
  function selectMedia(media: Media | null, uploaded = false) {
    request.current += 1
    selectedRef.current = media
    setUploadedHere(uploaded)
    setSelected(media)
  }
  function changeMediaOpen(open: boolean) {
    selectMedia(null)
    setMediaOpen(open)
  }
  // Media can receive focus before Radix transfers its Escape listener.
  useImperativeHandle(mediaEscape, () => (event: KeyboardEvent) => {
    if (!mediaOpen) return
    event.preventDefault()
    event.stopPropagation()
    changeMediaOpen(false)
  })
  const mediaButton = useRef<HTMLButtonElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const paginated = usePaginatedQuery(api.cms.media.listPaginated, tab === "my" ? { kind: "icon" } : "skip", { initialNumItems: 48 })
  const text = query.trim()
  const results = searchPickerIcons(text)
  const files = paginated.results.filter((file) => file.filename.toLocaleLowerCase().includes(text.toLocaleLowerCase()))
  const activeLabel = tab === "system" ? t("systemIcons") : t("myIcons")
  useEffect(() => { autoLoads.current = 0 }, [tab, text])
  useEffect(() => {
    if (tab === "my" && paginated.status === "CanLoadMore" && files.length < 48 && autoLoads.current < 10) {
      autoLoads.current += 1
      paginated.loadMore(48)
    }
  }, [tab, text, files.length, paginated])
  useEffect(() => {
    scrollRef.current?.querySelector<HTMLElement>("[data-selected]")?.scrollIntoView?.({ block: "center" })
  }, [])
  function pickMedia(media: Media) {
    const image = iconOf(media)
    if (isUploadedIconValue(image)) { request.current += 1; onPick(image) }
  }
  return (
    <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList><TabsTrigger value="system">{t("systemIcons")}</TabsTrigger><TabsTrigger value="my">{t("myIcons")}</TabsTrigger></TabsList>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="text" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchLabel")} className="pl-8" />
      </div>
      <div className="flex min-h-8 items-center justify-end"><span aria-live="polite" className="text-xs text-muted-foreground">{t("count", { count: tab === "system" ? (text ? results.length : pickerIconCount()) : files.length })}</span></div>
      <TabsContent value={tab} className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} role="region" aria-label={activeLabel} className="-m-[3px] grid min-h-0 flex-1 content-start gap-6 overflow-x-hidden overflow-y-auto p-[3px]">
        {tab === "system" ? <SystemIconsPanel text={text} results={results} value={typeof value === "string" ? value : value ? "__uploaded__" : undefined} optional={optional} onPick={onPick} /> : <>
          {files.length === 0 && paginated.status === "Exhausted" && <p className="text-sm text-muted-foreground">{text ? t("noMatch", { query: text }) : t("myEmpty")}</p>}
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {files.map((file) => {
              const label = file.filename.replace(/\.[^.]+$/, "")
              const name = `${label} ${fileTypeLabel(file.mimeType)}`
              const selected = isUploadedIconValue(value) && value.storageId === file.storageId
              return <button key={file._id} type="button" title={label} aria-label={selected ? t("tileSelected", { name }) : name} aria-pressed={selected} data-selected={selected || undefined} onClick={() => pickMedia(file)} className={cn("relative flex h-24 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-1 py-2 hover:border-ring hover:bg-accent", selected && selectedRing)}>
                <BlockIcon name={iconOf(file)} className="size-6 object-contain" /><span className="line-clamp-2 max-w-full text-center text-xs text-muted-foreground">{label}</span><span className="text-xs text-muted-foreground">{fileTypeLabel(file.mimeType)}</span>{selected && <span className="absolute top-1 right-1"><SelectedMark /></span>}
              </button>
            })}
          </div>
          {paginated.status === "CanLoadMore" && <button type="button" className="text-sm underline" onClick={() => paginated.loadMore(48)}>{tb("loadMore")}</button>}
          <button ref={mediaButton} type="button" className="w-fit text-sm text-primary underline" onClick={() => changeMediaOpen(true)}>{t("addFromMedia")}</button>
        </>}
      </div>
      </TabsContent>
      <Dialog open={mediaOpen} onOpenChange={changeMediaOpen}>
        <DialogContent
          onEscapeKeyDown={(event) => event.stopPropagation()}
          aria-describedby={undefined} className="flex h-[min(740px,calc(100dvh-2rem))] flex-col sm:max-w-4xl" onCloseAutoFocus={(event) => { event.preventDefault(); mediaButton.current?.focus() }}>
          <DialogHeader><DialogTitle>{t("mediaTitle")}</DialogTitle></DialogHeader>
          <div className="min-h-0 flex-1"><MediaBrowser hideFolders onItemClick={(media) => selectMedia(media)} onUploaded={(media) => { if (!selectedRef.current) selectMedia(media, true) }} /></div>
          <MediaDetailDialog key={selected?._id ?? "none"} media={selected} initialIcon={uploadedHere} onClose={() => { if (currentRequest === request.current) selectMedia(null) }} onSaved={(media, kind) => { if (currentRequest !== request.current) return; if (kind === "icon" && (uploadedHere || (media.kind ?? "image") !== "icon")) { changeMediaOpen(false); pickMedia(media) } }} />
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}

function SystemIconsPanel({
  text,
  results,
  value,
  optional,
  onPick,
}: {
  text: string
  results: readonly PickerIcon[]
  value: string | undefined
  optional: boolean
  onPick: (name: string | undefined) => void
}) {
  const t = useTranslations("editor.iconField")
  const language = useLocale()
  return (
    <>
      {optional && !text && (
        <NoIconRow selected={!value} label={t("none")} onPick={onPick} />
      )}
      {text ? (
        results.length ? (
          <TileGrid
            icons={results}
            value={value}
            language={language}
            onPick={onPick}
          />
        ) : (
          <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground dark:border-input">
            <p>{t("noMatch", { query: text })}</p>
          </div>
        )
      ) : (
        PICKER_GROUPS.map((group) => (
          <section key={group.id}>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">
              {group.id === SOCIAL_GROUP_ID
                ? t("groupSocial")
                : language === "fr"
                  ? group.fr
                  : group.en}
              <span className="ml-1.5 opacity-80">{group.items.length}</span>
            </h3>
            <TileGrid
              icons={group.items}
              value={value}
              language={language}
              onPick={onPick}
            />
          </section>
        ))
      )}
    </>
  )
}

const selectedRing = "border-transparent ring-2 ring-ring"

function SelectedMark() {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
      <Check aria-hidden className="size-2.5 stroke-3" />
    </span>
  )
}

function NoIconRow({
  selected,
  label,
  onPick,
}: {
  selected: boolean
  label: string
  onPick: (name: undefined) => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-selected={selected || undefined}
      onClick={() => onPick(undefined)}
      className={cn(
        "flex h-10 w-fit min-w-40 items-center gap-2 rounded-lg border border-border bg-background px-3 text-left text-sm hover:border-ring hover:bg-accent",
        selected && selectedRing
      )}
    >
      <Ban aria-hidden className="size-4 text-muted-foreground" />
      <span>{label}</span>
      {selected && (
        <span className="ml-auto">
          <SelectedMark />
        </span>
      )}
    </button>
  )
}

function TileGrid({
  icons,
  value,
  language,
  onPick,
}: {
  icons: readonly PickerIcon[]
  value: string | undefined
  language: string
  onPick: (name: string) => void
}) {
  const t = useTranslations("editor.iconField")
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      {icons.map((icon) => {
        const label = pickerIconLabel(icon, language)
        const selected = icon.name === value
        return (
          <button
            key={icon.name}
            type="button"
            title={label}
            aria-label={selected ? t("tileSelected", { name: label }) : label}
            aria-pressed={selected}
            data-selected={selected || undefined}
            onClick={() => onPick(icon.name)}
            className={cn(
              "relative flex h-24 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-1 py-2 hover:border-ring hover:bg-accent",
              selected && selectedRing
            )}
          >
            <span className="grid size-6 place-items-center">
              <BlockIcon name={icon.name} className="size-6" />
            </span>
            <span className="line-clamp-2 max-w-full text-center text-xs text-muted-foreground [hyphens:auto]">
              {label}
            </span>
            {selected && (
              <span className="absolute top-1 right-1">
                <SelectedMark />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
