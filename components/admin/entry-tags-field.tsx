"use client"

import { useContext, useId, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { flushSync } from "react-dom"
import { useMutation, useQuery } from "convex/react"
import { useResilientQuery } from "@/components/admin/use-resilient-query"
import { X } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { TAGS_MAX } from "@/convex/lib/blocks/primitives"
import { caughtErrorMessage } from "@/lib/i18n/caught-error"
import { toast } from "@/lib/toast"
import { useDebouncedValue } from "@/lib/use-debounced-value"
import { cn } from "@/lib/utils"
import { inputClass } from "./fields/field-utils"
import { PendingTags } from "./pending-tags"

type SuggestedTag = { tagId: Id<"cmsTags">; name: string; hidden: boolean }
type EntryTag = { firstName: string; names: Record<string, string>; hidden: boolean }

/**
 * Why a tag was refused: a reason that the owner can act on stands at the
 * field, another failure is a toast. So is a reason at a field that nobody
 * sees, in a block that was closed.
 */
function useRefusal(input: RefObject<HTMLInputElement | null>) {
  const t = useTranslations("editor.tags")
  const tError = useTranslations("caughtErrors")
  const [reason, setReason] = useState("")
  const id = useId()
  function say(next: string) {
    setReason(next)
    if (!input.current || input.current.closest("[hidden]")) toast.error(next)
  }
  return {
    id: reason ? id : undefined,
    clear: () => setReason(""),
    say,
    refuse(error: unknown) {
      const known = caughtErrorMessage(error, tError, "")
      if (known) return say(known)
      setReason("")
      toast.error(t("failed"))
    },
    line: reason && <p id={id} role="alert" className="text-xs text-destructive">{reason}</p>,
  }
}

/**
 * The tags of an entry (`tags()`): a combobox with the look of the input for
 * picture tags (`tag-field.tsx`), and one row for each tag. The entry stores
 * the tags; their names and the tick belong to the tag and count at once.
 */
export function EntryTagsField({
  id,
  describedBy,
  value,
  onChange,
  locale,
  max = TAGS_MAX,
  placeholder,
}: {
  id: string
  describedBy?: string
  value: Id<"cmsTags">[]
  onChange: (next: Id<"cmsTags">[]) => void
  locale: string
  /** With one tag at most, the input goes while a tag stands there. */
  max?: number
  placeholder?: string
}) {
  const t = useTranslations("editor.tags")
  const [typed, setTyped] = useState("")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const refusal = useRefusal(inputRef)
  const rowsRef = useRef<HTMLUListElement>(null)
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  const track = useContext(PendingTags)
  const listId = useId()
  const ensure = useMutation(api.cms.entryTags.ensure)
  const word = typed.trim()
  const search = useDebouncedValue(word, 250)
  const found: SuggestedTag[] | undefined = useQuery(api.cms.entryTags.suggest, open ? { text: search, locale } : "skip")
  const suggestions = (found ?? []).filter(({ tagId }) => !value.includes(tagId))
  const full = value.length >= max
  const chosen: EntryTag[] | undefined = useQuery(api.cms.entryTags.namesInEveryLanguage, value.length > 0 ? { tagIds: value } : "skip")

  // An answer of the server comes late: it goes to the values of that moment.
  const latest = useRef<{ value: Id<"cmsTags">[]; onChange: typeof onChange; chosen?: EntryTag[] } | null>(null)
  useLayoutEffect(() => {
    latest.current = { value, onChange, chosen }
  })
  useLayoutEffect(() => () => { latest.current = null }, [])

  /** False when they are too many together with the tags that are there. */
  function put(ids: Id<"cmsTags">[]) {
    const now = latest.current
    const next = [...new Set([...(now?.value ?? []), ...ids])]
    if (next.length > max) return false
    if (now && next.length > now.value.length) {
      // The input goes with its focus: the button of the tag takes it.
      if (max === 1 && document.activeElement === inputRef.current)
        requestAnimationFrame(() => rowsRef.current?.querySelector("button")?.focus())
      latest.current = { ...now, value: next }
      now.onChange(next)
    }
    return true
  }
  function choose(tagId: Id<"cmsTags">) {
    put([tagId])
    refusal.clear()
    setTyped("")
    setActive(-1)
  }
  /** Frees the field at once for the next word. Words that cannot be saved come back into it. */
  function add(text: string) {
    const names = text.split(/[,\t\n]+/).map((name) => name.trim()).filter(Boolean)
    if (names.length === 0) return
    refusal.clear()
    setTyped("")
    setActive(-1)
    // One after the other, so the tags keep the order of the words.
    const work = saving.current.then(() => save(names))
    saving.current = work
    track(work)
  }
  function giveBack(names: string[], error: unknown) {
    setTyped((now) => [...names, now].filter(Boolean).join(", "))
    if (max === 1 && error === "ENTRY_TAGS_TOO_MANY") refusal.say(t("one"))
    else refusal.refuse(error)
    return false
  }
  async function save(names: string[]): Promise<boolean> {
    // Counted before the server gets a word: each word there becomes a tag of the site.
    const { value: there = [], chosen: tags = [] } = latest.current ?? {}
    const words = tags.flatMap((tag) => [tag.firstName, ...Object.values(tag.names)]).map((name) => name.toLowerCase())
    const more = new Set(names.map((name) => name.toLowerCase()).filter((name) => !words.includes(name)))
    if (there.length + more.size > max) return giveBack(names, "ENTRY_TAGS_TOO_MANY")
    try {
      const ids = await ensure({ names, locale })
      // In the page at once: a Save that waits for this answer reads the page next.
      return flushSync(() => put(ids)) || giveBack(names, "ENTRY_TAGS_TOO_MANY")
    } catch (error) {
      return giveBack(names, error)
    }
  }

  return (
    <div className="space-y-2">
      {!(max === 1 && full) && <><div
        className="relative"
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return
          setOpen(false)
          // As in the input for picture tags: a typed word is not lost.
          add(typed)
        }}
      >
        <input
          ref={inputRef}
          id={id}
          aria-invalid={refusal.id ? true : undefined}
          aria-describedby={[describedBy, refusal.id].filter(Boolean).join(" ") || undefined}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
          aria-activedescendant={open && suggestions[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={typed}
          disabled={full}
          placeholder={full ? t("full", { count: max }) : placeholder ?? t("placeholder")}
          onChange={(event) => {
            setTyped(event.target.value)
            refusal.clear()
            setActive(-1)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text")
            if (!/[,\t\n]/.test(text)) return
            event.preventDefault()
            add(typed + text)
          }}
          onKeyDown={(event) => {
            const { key } = event
            if (key === "Enter" || key === ",") {
              event.preventDefault()
              const chosen = key === "Enter" && open ? suggestions[active] : undefined
              if (chosen) choose(chosen.tagId)
              else add(typed)
            } else if ((key === "ArrowDown" || key === "ArrowUp") && suggestions.length > 0) {
              event.preventDefault()
              setOpen(true)
              setActive((active + (key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + suggestions.length) % suggestions.length)
            } else if (key === "Escape" && open) {
              event.stopPropagation()
              setOpen(false)
              setActive(-1)
            }
          }}
          className={inputClass}
        />
        {open && suggestions.length > 0 && (
          <div
            id={listId}
            role="listbox"
            aria-label={t("label")}
            className="absolute z-50 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 text-sm shadow-md"
          >
            {suggestions.map((tag, index) => (
              <button
                key={tag.tagId}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                // Before the blur of the input, which would add the typed letters.
                onMouseDown={(event) => {
                  event.preventDefault()
                  choose(tag.tagId)
                }}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  "flex w-full cursor-default items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left",
                  index === active && "bg-accent text-accent-foreground"
                )}
              >
                <span>{tag.name}</span>
                {tag.hidden && <span className="text-xs text-muted-foreground">{t("hidden")}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      {refusal.line}</>}
      {value.length > 0 && (
        <ul ref={rowsRef} className="divide-y rounded-md border bg-background px-3 text-sm">
          {value.map((tagId) => (
            <TagRow
              key={tagId}
              tagId={tagId}
              onRemove={() => {
                onChange(value.filter((other) => other !== tagId))
                // The field may still be closed because it was full.
                requestAnimationFrame(() => inputRef.current?.focus())
              }}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function TagRow({ tagId, onRemove }: { tagId: Id<"cmsTags">; onRemove(): void }) {
  const t = useTranslations("editor.tags")
  const interfaceLocale = useLocale()
  const languages = useResilientQuery(api.cms.settings.getSiteConfig, {}).data?.enabledLocales ?? []
  const tags: EntryTag[] | undefined = useQuery(api.cms.entryTags.namesInEveryLanguage, { tagIds: [tagId] })
  const tag = tags?.at(0)
  const setHidden = useMutation(api.cms.entryTags.setHidden)
  const setName = useMutation(api.cms.entryTags.setName)
  const name = tag?.firstName ?? "…"
  // The word itself is the name in the language in which it was typed.
  const own = languages.find((language) => tag?.names[language] === tag?.firstName)
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
      <Badge variant="secondary" className="h-6 max-w-full pr-1 text-xs">
        <span className="truncate">{name}</span>
        <button
          type="button"
          aria-label={t("remove", { tag: name })}
          onClick={onRemove}
          className="ml-1 rounded-sm p-0.5 hover:bg-muted-foreground/10 focus:ring-1 focus:ring-ring focus:outline-none"
        >
          <X className="size-3" />
        </button>
      </Badge>
      {tag && languages.filter((language) => language !== own).map((language) => {
        const languageName = new Intl.DisplayNames([interfaceLocale], { type: "language" }).of(language) ?? language
        return (
          <TagName
            key={language}
            label={t("nameIn", { tag: name, language: languageName })}
            languageName={languageName}
            stored={tag.names[language] ?? ""}
            onSave={(next) => setName({ tagId, locale: language, name: next })}
          />
        )
      })}
      {tag && (
        <label className="flex items-center gap-2">
          <Checkbox checked={tag.hidden} onCheckedChange={(hidden) => void setHidden({ tagId, hidden: hidden === true }).catch(() => toast.error(t("failed")))} />
          {t("hide")}
        </label>
      )}
    </li>
  )
}

/** The name in one more language. It is saved when the owner leaves the field. */
function TagName({ label, languageName, stored, onSave }: { label: string; languageName: string; stored: string; onSave(name: string): Promise<unknown> }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const refusal = useRefusal(inputRef)
  const track = useContext(PendingTags)
  const [typed, setTyped] = useState<string | null>(null)
  async function commit() {
    if (typed === null) return
    // What a failed save leaves in the field stays there for another try, and
    // so does what the owner typed before the answer came.
    try {
      if (typed.trim() !== stored) await onSave(typed.trim())
      refusal.clear()
      setTyped((now) => (now === typed ? null : now))
    } catch (error) {
      refusal.refuse(error)
    }
  }
  // The name belongs to the tag, not to the page: a refused one stops no Save.
  const send = () => track(commit().then(() => true))
  return (
    <div className="min-w-48 flex-1 space-y-1">
      <span className="flex items-center gap-2">
        <span aria-hidden className="shrink-0 text-xs text-muted-foreground">{languageName}</span>
        <input
          ref={inputRef}
          type="text"
          aria-label={label}
          aria-invalid={refusal.id ? true : undefined}
          aria-describedby={refusal.id}
          value={typed ?? stored}
          onChange={(event) => {
            setTyped(event.target.value)
            refusal.clear()
          }}
          onBlur={send}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            event.preventDefault()
            send()
          }}
          className={inputClass}
        />
      </span>
      {refusal.line}
    </div>
  )
}
