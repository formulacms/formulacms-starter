"use client"

import Image from "next/image"
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import { useConvex, useQuery, useMutation } from "convex/react"
import { useLocale, useTranslations } from "next-intl"
import { iconWarnings, fileTypeLabel } from "@/lib/media/icon-warnings"
import { formatMediaBytes } from "@/lib/i18n/admin-format"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { api } from "@/convex/_generated/api"
import { toast } from "sonner"
import { CircleAlert, SlidersHorizontal, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MediaBrowser, type Media } from "./media-browser"
import { ImageTransformEditorDialog } from "./media-image-editor"
import { TagField } from "./tag-field"
import { useConfirm } from "@/components/providers/confirm-provider"
import type { ImageField } from "@/convex/lib/blocks"
import { destructiveRefusalMessage } from "@/lib/admin/destructive-refusal"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const NO_FOLDER = "__none__"

type MediaDraft = {
  loadedId: string | null
  kind: "image" | "icon"
  folder: string
  tags: string[]
  focal?: ImageField["focal"]
  crop?: ImageField["crop"]
  cropSize?: ImageField["cropSize"]
}

type MediaDraftAction =
  | { type: "setKind"; value: "image" | "icon" }
  | { type: "load"; media: Media; initialIcon?: boolean }
  | { type: "close" }
  | { type: "setFolder"; value: string }
  | { type: "setTags"; value: string[] }
  | { type: "setImageDefaults"; value: ImageField }

const emptyDraft: MediaDraft = {
  loadedId: null,
  kind: "image",
  folder: "",
  tags: [],
}

function draftFromMedia(media: Media, initialIcon = false): MediaDraft {
  return {
    loadedId: media._id,
    kind: initialIcon ? "icon" : (media.kind ?? "image"),
    folder: media.folder ?? "",
    tags: media.tags ?? [],
    focal: media.focal,
    crop: media.crop,
    cropSize: media.cropSize,
  }
}

function mediaDraftReducer(
  state: MediaDraft,
  action: MediaDraftAction
): MediaDraft {
  switch (action.type) {
    case "load":
      return state.loadedId === action.media._id
        ? state
        : draftFromMedia(action.media, action.initialIcon)
    case "close":
      return state.loadedId === null ? state : emptyDraft
    case "setKind":
      return { ...state, kind: action.value }
    case "setFolder":
      return { ...state, folder: action.value }
    case "setTags":
      return { ...state, tags: action.value }
    case "setImageDefaults":
      return {
        ...state,
        focal: action.value.focal,
        crop: action.value.crop,
        cropSize: action.value.cropSize,
      }
  }
}

function imageFieldFromMedia(media: Media, draft: MediaDraft): ImageField {
  return {
    storageId: media.storageId,
    url: media.url,
    width: media.width,
    height: media.height,
    focal: draft.focal,
    crop: draft.crop,
    cropSize: draft.cropSize,
  }
}

function imageFramingSummary(
  image: ImageField | undefined,
  labels: { cropped: string; focal: (x: number, y: number) => string }
): string[] {
  if (!image) return []
  const details: string[] = []
  if (image.cropSize) {
    details.push(`${image.cropSize.width}x${image.cropSize.height}`)
  } else if (image.crop && image.width && image.height) {
    details.push(
      `${Math.round((image.width * image.crop.width) / 100)}x${Math.round(
        (image.height * image.crop.height) / 100
      )}`
    )
  } else if (image.crop) {
    details.push(labels.cropped)
  }
  if (image.focal) {
    details.push(
      labels.focal(Math.round(image.focal.x), Math.round(image.focal.y))
    )
  }
  return details
}

function MediaImagePreview({
  image,
  light,
}: {
  image: ImageField
  light: boolean
}) {
  if (!image.url) return null

  const crop = image.crop
  const cropWidth = crop?.width ?? 100
  const cropHeight = crop?.height ?? 100
  const sourceWidth = image.width ?? image.cropSize?.width
  const sourceHeight = image.height ?? image.cropSize?.height
  const renderedWidth =
    image.cropSize?.width ??
    (sourceWidth ? Math.round((sourceWidth * cropWidth) / 100) : undefined)
  const renderedHeight =
    image.cropSize?.height ??
    (sourceHeight ? Math.round((sourceHeight * cropHeight) / 100) : undefined)
  const aspectRatio =
    renderedWidth && renderedHeight
      ? renderedWidth / renderedHeight
      : sourceWidth && sourceHeight
        ? sourceWidth / sourceHeight
        : cropWidth / cropHeight
  const focalStyle: CSSProperties | undefined = image.focal
    ? { objectPosition: `${image.focal.x}% ${image.focal.y}%` }
    : undefined

  if (crop || image.cropSize) {
    const frameStyle: CSSProperties = {
      aspectRatio,
      width: `min(100%, calc(16rem * ${aspectRatio}))`,
    }
    const imageStyle: CSSProperties = crop
      ? {
          position: "absolute",
          left: `${-(crop.x / cropWidth) * 100}%`,
          top: `${-(crop.y / cropHeight) * 100}%`,
          width: `${10000 / cropWidth}%`,
          height: `${10000 / cropHeight}%`,
          maxWidth: "none",
        }
      : {
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          ...focalStyle,
        }

    return (
      <div
        className={`flex h-64 items-center justify-center rounded-lg border p-2 ${light ? "bg-white" : "bg-muted"}`}
      >
        <span
          className="relative block max-h-full overflow-hidden"
          style={frameStyle}
        >
          <Image
            src={image.url}
            alt=""
            width={image.width ?? 1}
            height={image.height ?? 1}
            unoptimized
            className="select-none"
            style={imageStyle}
          />
        </span>
      </div>
    )
  }

  return (
    <div
      className={`flex h-64 items-center justify-center rounded-lg border p-2 ${light ? "bg-white" : "bg-muted"}`}
    >
      <Image
        src={image.url}
        alt=""
        width={image.width ?? 1}
        height={image.height ?? 1}
        unoptimized
        className="max-h-full max-w-full object-contain select-none"
        style={focalStyle}
      />
    </div>
  )
}

export function MediaLibrary() {
  const t = useTranslations("inventory.mediaLibrary")
  const tb = useTranslations("editor.mediaBrowser")
  const [selected, setSelected] = useState<Media | null>(null)
  const selectedRef = useRef<Media | null>(null)

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col">
      <div className="mb-4 shrink-0">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <div data-help-clearance className="min-h-0 flex-1">
        <MediaBrowser
          onItemClick={(media) => {
            selectedRef.current = media
            setSelected(media)
          }}
          onUploaded={(media) => {
            if (selectedRef.current) {
              toast.success(tb("uploaded", { count: 1 }))
              return
            }
            selectedRef.current = media
            setSelected((current) => current ?? media)
          }}
        />
      </div>
      <MediaDetailDialog
        key={selected?._id ?? "no-media-selected"}
        media={selected}
        onClose={() => {
          selectedRef.current = null
          setSelected(null)
        }}
      />
    </div>
  )
}

export function MediaDetailDialog({
  media,
  onClose,
  initialIcon = false,
  onSaved,
}: {
  media: Media | null
  onClose: () => void
  initialIcon?: boolean
  onSaved?: (media: Media, kind: "image" | "icon") => void
}) {
  const displayError = useCaughtError()
  const adminLocale = useLocale()
  const t = useTranslations("inventory.mediaLibrary")
  const convex = useConvex()
  const folders = useQuery(api.cms.media.listFolders, {}) ?? []
  const update = useMutation(api.cms.media.update)
  const softDelete = useMutation(api.cms.media.softDelete)
  const confirm = useConfirm()
  const [draft, dispatchDraft] = useReducer(mediaDraftReducer, emptyDraft)
  const [editorOpen, setEditorOpen] = useState(false)
  const [svgText, setSvgText] = useState<string>()
  const [actionPending, setActionPending] = useState(false)
  const detailRequest = useRef(0)
  useEffect(
    () => () => {
      detailRequest.current += 1
    },
    [media?._id]
  )
  function closeDetails() {
    detailRequest.current += 1
    onClose()
  }

  useEffect(() => {
    if (!media || fileTypeLabel(media.mimeType) !== "SVG") return
    let active = true
    fetch(media.url)
      .then((response) => {
        if (!response.ok) throw new Error("fetch failed")
        return response.text()
      })
      .then((text) => {
        if (active) setSvgText(text)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [media])

  useEffect(() => {
    if (media) {
      dispatchDraft({ type: "load", media, initialIcon })
    } else {
      dispatchDraft({ type: "close" })
    }
  }, [media, initialIcon])

  const currentDraft =
    media && draft.loadedId !== media._id
      ? draftFromMedia(media, initialIcon)
      : draft

  const warning = media
    ? iconWarnings({
        kind: currentDraft.kind,
        mimeType: media.mimeType,
        width: media.width,
        height: media.height,
        svgText,
      })[0]
    : undefined
  const scripts =
    warning?.type === "code" && warning.scripts
      ? t("scripts", { count: warning.scripts })
      : ""
  const links =
    warning?.type === "code" && warning.links
      ? t("links", { count: warning.links })
      : ""
  const parts =
    scripts && links ? t("join", { scripts, links }) : scripts || links
  const warningText =
    warning?.type === "code"
      ? t("warnCode", { parts })
      : warning?.type === "jpeg"
        ? t("warnJpeg")
        : warning?.type === "small"
          ? t("warnSmall", { w: warning.w ?? "?", h: warning.h ?? "?" })
          : ""

  const folderOptions =
    currentDraft.folder && !folders.includes(currentDraft.folder)
      ? [currentDraft.folder, ...folders]
      : folders
  const imageDefaults = media
    ? imageFieldFromMedia(media, currentDraft)
    : undefined
  const framingSummary = imageFramingSummary(imageDefaults, {
    cropped: t("cropped"),
    focal: (x, y) => t("focal", { x, y }),
  })

  async function runDetailAction(action: () => Promise<void>) {
    if (actionPending) return
    setActionPending(true)
    try {
      await action()
    } finally {
      setActionPending(false)
    }
  }

  async function handleSave() {
    if (!media) return
    const request = ++detailRequest.current
    try {
      await update({
        id: media._id,
        kind: currentDraft.kind,
        // `null` clears the folder; the server keeps it when `folder` is omitted.
        folder: currentDraft.folder.trim() || null,
        tags: currentDraft.tags,
        focal: currentDraft.focal ?? null,
        crop: currentDraft.crop ?? null,
        cropSize: currentDraft.cropSize ?? null,
      })
      if (request !== detailRequest.current) return
      toast.success(t("saved"))
      onSaved?.(
        {
          ...media,
          focal: currentDraft.focal,
          crop: currentDraft.crop,
          cropSize: currentDraft.cropSize,
        },
        currentDraft.kind
      )
      onClose()
    } catch (err) {
      if (request !== detailRequest.current) return
      toast.error(displayError(err, t("saveFailed")))
    }
  }

  async function handleDelete() {
    if (!media) return
    const request = ++detailRequest.current
    let usage
    try {
      usage = await convex.query(api.cms.media.usage, { id: media._id })
    } catch (err) {
      if (request !== detailRequest.current) return
      toast.error(displayError(err, t("usageFailed")))
      return
    }
    if (request !== detailRequest.current) return
    // The server refuses an image still in use, so say so before asking.
    if (usage.settings.length > 0 || usage.pages.length > 0) {
      toast.error(t("referencedDeleteRefusal"))
      return
    }
    const ok = await confirm({
      title: t("confirmTitle"),
      description: t("confirmUnreferenced"),
      confirmText: t("confirm"),
      destructive: true,
    })
    if (!ok || request !== detailRequest.current) return
    try {
      await softDelete({ id: media._id })
      if (request !== detailRequest.current) return
      toast.success(t("movedToTrash"))
      onClose()
    } catch (err) {
      if (request !== detailRequest.current) return
      toast.error(
        destructiveRefusalMessage(err, t("deleteFailed"), {
          MEDIA_SOFT_DELETE_REFERENCED: t("referencedDeleteRefusal"),
        })
      )
    }
  }

  return (
    <>
      <Dialog
        open={!!media}
        onOpenChange={(open) => {
          if (!open) {
            setEditorOpen(false)
            closeDetails()
          }
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-xl">
          {media && (
            <>
              <DialogHeader className="shrink-0">
                <DialogTitle className="truncate">{media.filename}</DialogTitle>
              </DialogHeader>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                {imageDefaults && currentDraft.kind === "icon" ? (
                  <div className="mx-auto flex size-44 items-center justify-center rounded-lg border bg-muted">
                    <span
                      className={`flex size-24 items-center justify-center ${fileTypeLabel(media.mimeType) !== "JPEG" ? "rounded-lg border bg-white" : ""}`}
                    >
                      <Image
                        src={media.url}
                        alt=""
                        width={96}
                        height={96}
                        unoptimized
                        className="size-24 object-contain select-none"
                      />
                    </span>
                  </div>
                ) : imageDefaults ? (
                  <MediaImagePreview
                    image={imageDefaults}
                    light={fileTypeLabel(media.mimeType) !== "JPEG"}
                  />
                ) : null}
                {warningText && (
                  <div
                    role="status"
                    className="flex gap-2 rounded-md border p-3 text-sm"
                  >
                    <CircleAlert className="size-4 shrink-0" />
                    <span>{warningText}</span>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {fileTypeLabel(media.mimeType)} ·{" "}
                  {formatMediaBytes(media.size, adminLocale, t)}
                  {media.width && media.height
                    ? ` · ${media.width}×${media.height}`
                    : ""}
                </p>
                <div className="space-y-1.5">
                  <span className="block text-sm font-medium">{t("kind")}</span>
                  <div
                    role="group"
                    aria-label={t("kind")}
                    className="inline-flex rounded-md border p-1"
                  >
                    {(["image", "icon"] as const).map((kind) => (
                      <Button
                        key={kind}
                        type="button"
                        size="sm"
                        variant={
                          currentDraft.kind === kind ? "secondary" : "ghost"
                        }
                        aria-pressed={currentDraft.kind === kind}
                        onClick={() =>
                          dispatchDraft({ type: "setKind", value: kind })
                        }
                      >
                        {t(kind)}
                      </Button>
                    ))}
                  </div>
                </div>
                {currentDraft.kind === "image" && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {framingSummary.map((item) => (
                        <span
                          key={item}
                          className="rounded border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditorOpen(true)}
                    >
                      <SlidersHorizontal className="size-3.5" />
                      {t("edit")}
                    </Button>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="media-folder-select"
                    className="block text-sm font-medium"
                  >
                    {t("folder")}
                  </label>
                  <Select
                    value={currentDraft.folder || NO_FOLDER}
                    onValueChange={(value) =>
                      dispatchDraft({
                        type: "setFolder",
                        value: value === NO_FOLDER ? "" : value,
                      })
                    }
                  >
                    <SelectTrigger id="media-folder-select" className="w-full">
                      <SelectValue placeholder={t("noFolder")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_FOLDER}>{t("noFolder")}</SelectItem>
                      {folderOptions.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="media-tags"
                    className="block text-sm font-medium"
                  >
                    {t("tags")}
                  </label>
                  <TagField
                    id="media-tags"
                    value={currentDraft.tags}
                    onChange={(value) =>
                      dispatchDraft({ type: "setTags", value })
                    }
                  />
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between">
                <button
                  type="button"
                  disabled={actionPending}
                  onClick={() => runDetailAction(handleDelete)}
                  className="flex items-center gap-1.5 text-sm text-destructive hover:underline disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" />
                  {t("trash")}
                </button>
                <Button
                  type="button"
                  disabled={actionPending}
                  onClick={() => runDetailAction(handleSave)}
                >
                  {t("save")}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <ImageTransformEditorDialog
        image={imageDefaults}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        onApply={(image) =>
          dispatchDraft({ type: "setImageDefaults", value: image })
        }
      />
    </>
  )
}
