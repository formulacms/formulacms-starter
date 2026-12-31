"use client"

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { GripVertical } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Badge } from "@/components/ui/badge"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import { listAt, rowPlaces, unfillableList, type RowPlace } from "@/convex/lib/blocks/listPlaces"
import { LIST_POSTS_MAX, type ListPlace, type ListSetting, type PostValue } from "@/convex/lib/blocks/listSettings"
import { pathPrefixForContentType } from "@/convex/lib/contentTypes/routing"
import { adminContentTypes } from "@/lib/admin/content-types"
import { adminFieldMetadata } from "@/lib/i18n/admin-metadata"
import { toast } from "@/lib/toast"
import { moveItem, useDragReorder } from "@/lib/use-drag-reorder"
import { EntryTagsField } from "../entry-tags-field"
import { Field, IconWidget } from "./field-editor"
import { inputClass } from "./field-utils"
import { MoveArrows, useMoveArrowFocus } from "./move-arrows"

type Automatic = Extract<ListSetting, { source: "automatic" }>
const SHOWS = ["newest", "featuredFirst", "featuredOnly"] as const
const COUNTS = Array.from({ length: LIST_POSTS_MAX }, (_, index) => index + 1)
const selectClass = `${inputClass} disabled:cursor-not-allowed disabled:opacity-50`

/**
 * Who fills a list of a block: the site owner by hand, or a content type with
 * its own first word in the address. The choice stands beside the fields of
 * the block (`lists`), so the rows by hand stay as they are.
 */
export function ListChoice({
  def,
  path,
  rowCount,
  setting,
  onChange,
  locale,
}: {
  def: BlockDescriptorStructure
  /** Which list: "items" or "primary.cards", as in `ListSetting`. */
  path: string
  rowCount: number
  setting?: ListSetting
  /** Without a setting, the rows by hand show again. */
  onChange: (setting?: ListSetting) => void
  locale: string
}) {
  const t = useTranslations("editor.listChoice")
  const tType = useTranslations("sidebar.contentType")
  const types = adminContentTypes().filter(({ type }) => pathPrefixForContentType(type, locale))
  const reason = unfillableList(def, path)
  // "By hand" takes the setting away. Back again in the same visit, it is as it was.
  const [left, setLeft] = useState<ListSetting>()
  if (reason === "gone" || (types.length === 0 && !setting)) return null
  const typeName = (type: string) => {
    const key = `${type}.plural` as Parameters<typeof tType>[0]
    return tType.has(key) ? tType(key) : types.find((known) => known.type === type)?.plural ?? type
  }
  // A type that is gone from the site stays visible, so that the owner can leave it.
  const offered = [...new Set([...types.map(({ type }) => type as string), ...(setting ? [setting.pageType] : [])])]
  function fillBy(pageType: string) {
    const known = setting ?? left
    if (!pageType) {
      setLeft(setting)
      onChange()
    } else if (known) onChange({ ...known, pageType })
    else onChange({ list: path, source: "automatic", show: "newest", pageType, count: Math.min(rowCount || 6, LIST_POSTS_MAX) })
  }
  const automatic = setting?.source === "automatic" ? setting : undefined
  return (
    <div className="space-y-4">
      <Field label={t("filledBy")}>
        {(id) => (
          <>
            <select
              id={id}
              aria-describedby={reason && `${id}-reason`}
              value={setting?.pageType ?? ""}
              disabled={!!reason && !setting}
              onChange={(event) => fillBy(event.target.value)}
              className={selectClass}
            >
              <option value="">{t("byHand")}</option>
              {offered.map((type) => <option key={type} value={type}>{typeName(type)}</option>)}
            </select>
            {reason && <p id={`${id}-reason`} className="text-xs text-muted-foreground">{t(`reasons.${reason}`)}</p>}
          </>
        )}
      </Field>
      {automatic && !reason && <Automatically setting={automatic} onChange={onChange} locale={locale} />}
      {setting && !reason && <Places def={def} path={path} setting={setting} onChange={onChange} locale={locale} />}
    </div>
  )
}

function Automatically({ setting, onChange, locale }: { setting: Automatic; onChange: (setting: ListSetting) => void; locale: string }) {
  const t = useTranslations("editor.listChoice")
  const { tagId, show, pageType } = setting
  function setTag(tags: Id<"cmsTags">[]) {
    const { tagId: _old, ...rest } = setting
    onChange((tags[0] ? { ...rest, tagId: tags[0] } : rest) as Automatic)
  }
  function setShow(next: Automatic["show"]) {
    const { show: _old, olderPages, ...rest } = setting as Automatic & { olderPages?: boolean }
    // "Featured first" has no older pages.
    onChange(next === "featuredFirst" ? { ...rest, show: next } : { ...rest, show: next, ...(olderPages !== undefined && { olderPages }) })
  }
  return (
    <>
      <Field label={t("tag")}>
        {(id) => <EntryTagsField id={id} value={tagId ? [tagId] : []} onChange={setTag} locale={locale} max={1} placeholder={t("all")} />}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("show")}>
          {(id) => (
            <select id={id} value={show} onChange={(event) => setShow(event.target.value as Automatic["show"])} className={selectClass}>
              {SHOWS.map((choice) => <option key={choice} value={choice}>{t(choice)}</option>)}
            </select>
          )}
        </Field>
        <Field label={t("count")}>
          {(id) => (
            <select id={id} value={setting.count} onChange={(event) => onChange({ ...setting, count: Number(event.target.value) })} className={selectClass}>
              {COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          )}
        </Field>
      </div>
      {tagId && show !== "newest" && <FeaturedOrder key={`${tagId}:${pageType}`} tagId={tagId} pageType={pageType} locale={locale} />}
    </>
  )
}

type Order = FunctionReturnType<typeof api.cms.entryTags.featuredOrder>
const NONE: Order["placed"] = []

/**
 * The featured entries of a tag, to drag. The order belongs to the tag: it
 * counts at once and in each list with this tag, while the page waits for
 * Publish. "Published" says so, and goes while the order is on its way.
 */
function FeaturedOrder({ tagId, pageType, locale }: { tagId: Id<"cmsTags">; pageType: string; locale: string }) {
  const t = useTranslations("editor.listChoice")
  const [sending, setSending] = useState(0)
  const asked = { tagId, pageType, locale }
  const order: Order | undefined = useQuery(api.cms.entryTags.featuredOrder, asked)
  const setOrder = useMutation(api.cms.entryTags.setOrder).withOptimisticUpdate((store, { version, next = version + 1, pageIds }) => {
    const now = store.getQuery(api.cms.entryTags.featuredOrder, asked)
    if (!now) return
    const all = [...now.placed, ...now.others]
    store.setQuery(api.cms.entryTags.featuredOrder, asked, {
      version: next,
      placed: pageIds.flatMap((pageId) => all.find((entry) => entry.pageId === pageId) ?? []),
      others: all.filter((entry) => !pageIds.includes(entry.pageId)),
    })
  })
  const placed = order?.placed ?? NONE
  const entries = [...placed, ...(order?.others ?? NONE)]
  async function move(from: number, to: number) {
    const moved = entries[from]
    if (!order || !moved || from === to) return
    const next = moveItem(entries, from, to)
    // Down to the last one that has a place; the others stay newest first.
    const last = next.findLastIndex((entry) => entry === moved || placed.includes(entry))
    setSending((count) => count + 1)
    try {
      // Convex sends the moves one after the other. A number that only this move
      // has: the next move is refused too when this one is.
      await setOrder({ tagId, pageType, version: order.version, next: order.version + 1 + Math.random(), pageIds: next.slice(0, last + 1).map(({ pageId }) => pageId) })
    } catch (error) {
      const message = t(error instanceof ConvexError && error.data === "ENTRY_TAG_ORDER_CHANGED" ? "orderChanged" : "orderFailed")
      // Once, also when more moves were dropped.
      toast.error(message, { id: message })
    }
    setSending((count) => count - 1)
  }
  const { dragHandlers } = useDragReorder(move, undefined, entries.map(({ pageId }) => pageId))
  const { listRef, moveByArrow } = useMoveArrowFocus(placed, move)
  if (entries.length === 0) return null
  return (
    <Field label={t("order")} action={sending === 0 && <Badge variant="outline">{t("published")}</Badge>}>
      <div ref={listRef} className="divide-y rounded-md border bg-background px-3 text-sm">
        {entries.map(({ pageId, title, locales }, index) => (
          <div key={pageId} {...dragHandlers(index)} className="flex scroll-mb-8 items-center gap-2 py-2">
            <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
            {!locales.includes(locale) && <Badge variant="secondary">{t(locales.length === 0 ? "unpublished" : "notTranslated")}</Badge>}
            <span className="flex shrink-0 items-center gap-2">
              <MoveArrows index={index} count={entries.length} upLabel={t("moveUp", { title })} downLabel={t("moveDown", { title })} onMove={moveByArrow} />
            </span>
          </div>
        ))}
      </div>
    </Field>
  )
}

type Choice = PostValue | "fixed"
/** What a place of this kind can show: `placeValue` in `lib/blocks/fill-lists.ts` draws nothing else. */
const CHOICES: Partial<Record<string, readonly Choice[]>> = {
  text: ["title", "shortText", "date", "firstTag", "fixed"],
  richText: ["title", "shortText", "date", "firstTag", "fixed"],
  image: ["picture"],
  date: ["date"],
  datetime: ["date"],
  link: ["address"],
  icon: ["fixed"],
}

/** Each place of the card with what it shows. Only a correction is stored. */
function Places({ def, path, setting, onChange, locale }: { def: BlockDescriptorStructure; path: string; setting: ListSetting; onChange: (setting: ListSetting) => void; locale: string }) {
  const t = useTranslations("editor.listChoice")
  const tMetadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const list = listAt(def, path)
  if (!list) return null
  const byItself = rowPlaces(list.row, [], list.example)
  // The same places as in the warnings of Publish (`listGaps`).
  const places = rowPlaces(list.row, setting.places, list.example)
    .filter(({ def: field }) => !["boolean", "select"].includes(field.kind) && field.config.editorial !== false)
  const labelOf = ({ path: place, def: field }: RowPlace) => {
    const names = place.split(".")
    return names.map((name, index) => adminFieldMetadata(field, name, tMetadata, adminLocale,
      { blockType: def.type, path: `${path}.0.${names.slice(0, index + 1).join(".")}` }, locale).label).join(" · ")
  }
  function correct(place: string, correction?: ListPlace) {
    const { places: old = [], ...rest } = setting
    const next = [...old.filter((other) => other.place !== place), ...(correction ? [correction] : [])]
    onChange(next.length > 0 ? { ...rest, places: next } : rest)
  }
  function choose(place: string, shows: Choice) {
    if (shows === "fixed") return correct(place, { place, shows, value: "" })
    correct(place, byItself.find((other) => other.path === place)?.shows === shows ? undefined : { place, shows })
  }
  return (
    <Field label={t("content")}>
      <ul className="divide-y rounded-md border bg-background px-3 text-sm">
        {places.map((place) => {
          const { path: at, def: { kind }, shows } = place
          const label = labelOf(place)
          const fixed = typeof shows === "object" ? shows.fixed : undefined
          const setFixed = (value: string) => correct(at, { place: at, shows: "fixed", value })
          return (
            <li key={at} className="space-y-2 py-2" data-block-field-path={`${path}.${at}`}>
              <div className="flex items-center gap-3">
                <span aria-hidden className="min-w-0 flex-1 truncate" title={label}>{label}</span>
                <select
                  aria-label={label}
                  value={fixed !== undefined ? "fixed" : (shows as PostValue | undefined) ?? ""}
                  onChange={(event) => choose(at, event.target.value as Choice)}
                  className={`${selectClass} max-w-[55%]`}
                >
                  {!shows && <option value="" disabled>{t("choose")}</option>}
                  {[...(CHOICES[kind] ?? []), "nothing" as const].map((choice) => (
                    <option key={choice} value={choice}>{t(choice === "fixed" && kind === "icon" ? "values.fixedIcon" : `values.${choice}`)}</option>
                  ))}
                </select>
              </div>
              {fixed !== undefined && (kind === "icon" ? (
                <IconWidget
                  label={t("values.fixedIcon")}
                  fieldPath={`${path}.${at}.fixed`}
                  value={fixed}
                  optional={false}
                  // The setting of a list holds the name of a system icon, not a file.
                  onChange={(value) => typeof value === "string" ? setFixed(value) : toast.error(t("systemIcon"))}
                />
              ) : (
                <input type="text" aria-label={`${label}: ${t("values.fixed")}`} value={fixed} onChange={(event) => setFixed(event.target.value)} className={inputClass} />
              ))}
            </li>
          )
        })}
      </ul>
    </Field>
  )
}
