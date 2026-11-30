"use client"

import { useRef, useState, type KeyboardEvent, type FocusEvent } from "react"
import { useLocale, useNow, useTranslations } from "next-intl"
import { Check, ChevronsUpDown, Search, Star, CalendarClock, X } from "lucide-react"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useModelFavourites } from "./ai-model-favourites"
import { cappedModelList, favouriteModelsFirst, isFreeModel, isNewModel, menuModels } from "@/lib/ai/model-list-search"
import { cn } from "@/lib/utils"

/** Selection menus live inside named dialogs: search and refresh stay outside
 * the composite, and favourites are sibling checkbox items, never inside options.
 * Keep one menu tab stop; native buttons retain Enter/Space activation. */
const menuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitemcheckbox"]')).filter((item) => !item.disabled)

export function pickerMenuFocus(event: FocusEvent<HTMLElement>) {
  for (const item of menuItems(event.currentTarget)) item.tabIndex = item === event.target ? 0 : -1
}

export function pickerMenuKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const items = menuItems(event.currentTarget)
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  let next: HTMLButtonElement | undefined
  if (event.key === "ArrowDown") next = items[(current + 1) % items.length]
  else if (event.key === "ArrowUp") next = items[(current - 1 + items.length) % items.length]
  else if (event.key === "Home") next = items[0]
  else if (event.key === "End") next = items.at(-1)
  else if (event.key.length === 1 && event.key !== " ") {
    next = [...items.slice(current + 1), ...items.slice(0, current + 1)].find((item) => (item.getAttribute("aria-label") ?? item.textContent ?? "").trim().toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()))
  }
  if (next) { event.preventDefault(); next.focus() }
}

export function focusPickerSelection(event: Event) {
  event.preventDefault()
  const menu = event.target as HTMLElement
  const items = menuItems(menu)
  const selected = items.find((item) => item.getAttribute("role") === "menuitemradio" && item.getAttribute("aria-checked") === "true") ?? items[0]
  selected?.focus()
}

/** `unavailable`: listed but cannot be chosen (a local tool's Fable row
 * without a Max or Ultra plan, or with the plan not detected). */
export type ModelChoice = NonNullable<FunctionReturnType<typeof api.cms.aiSettings.status>>["assistants"][number]["choices"]["anthropic"][number] & {
  /** Local tools fill runtime efforts on the server; only declared controls show. */
  effortsDeclared?: boolean
  unavailable?: "needsMaxOrUltra" | "needsMaxOrUltraPlanUnknown"
}

/** API services only: when the model lists were last read, and Refresh.
 * `refreshing`: the Refresh call itself is in flight. */
export type ListsUpdated = { at?: number; justUpdated: boolean; refreshing: boolean; disabled?: boolean; nextRefreshAt?: number; status?: string; issue?: string; statusCode?: number; onRefresh: () => void }

/** "Updated" only once this provider's list was read again after the owner
 * pressed Refresh: the call only schedules the reads, and a read can still
 * fail. `before` is the list's own time when Refresh was pressed (`null`:
 * never read; `undefined`: Refresh not pressed). Only server times compare. */
export function updatedSinceRefresh(lastSuccessAt: number | undefined, before: number | null | undefined): boolean {
  return before !== undefined && lastSuccessAt !== undefined && (before === null || lastSuccessAt > before)
}

export const dateLocale = (locale: string) => locale === "fr" ? "fr-CA" : "en-US"

/** Every Settings › AI time uses one format for the admin locale ("3:04 PM", "15 h 04"). */
export const timeOf = (at: number, locale: string) =>
  new Intl.DateTimeFormat(dateLocale(locale), { hour: "numeric", minute: "2-digit" }).format(new Date(at))
export const checkedDate = (at: number, locale: string) => new Intl.DateTimeFormat(dateLocale(locale), {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
}).format(new Date(at))

/** The retirement day in the screen's locale format, in UTC. */
export function retireDate(at: number, locale: string) {
  return new Intl.DateTimeFormat(dateLocale(locale), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(at))
}

/** The muted tag of a model row: why it cannot be chosen, else its retirement day. */
export function ModelTag({ model }: { model: ModelChoice }) {
  const t = useTranslations("settings.aiScreen")
  const locale = useLocale()
  const text = model.unavailable ? t(`picker.unavailable.${model.unavailable}`)
    : model.textAndImage === false ? t("picker.textOnly")
    : model.retiresAt !== undefined ? t("picker.retires", { date: retireDate(model.retiresAt, locale) })
    : undefined
  if (!text) return <span />
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-sm border px-1.5 py-px text-[10px] leading-4 font-medium", model.retiresAt ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200" : "bg-muted text-muted-foreground")}>{model.retiresAt && <CalendarClock className="size-3" aria-hidden />}{text}</span>
}

/** The visible Free label of a free OpenRouter model. Its limits go only in a
 *  visually hidden description (owner, 2026-11-26). */
export function FreeLabel({ model }: { model: { readonly model: string; readonly costPerM?: number } }) {
  const t = useTranslations("settings.aiScreen")
  if (!isFreeModel(model)) return null
  return <span className="inline-flex shrink-0 items-center rounded-sm border border-emerald-500/50 bg-emerald-500/10 px-1.5 py-px text-[10px] leading-4 font-medium text-emerald-800 dark:text-emerald-200">{t("picker.free")}</span>
}

/** "Lists updated today at 05:10 · Refresh", then "Updated" after a refresh. */
export function ListsFooter({ lists, className, testId }: { lists: ListsUpdated; className?: string; testId: string }) {
  const t = useTranslations("settings.aiScreen")
  const locale = useLocale()
  function when(at: number) {
    return new Date(at).toDateString() === new Date().toDateString()
      ? t("picker.todayAt", { time: timeOf(at, locale) })
      : checkedDate(at, locale)
  }
  return (
    <p data-testid={testId} className={cn("text-xs text-muted-foreground", className)}>
      {lists.at !== undefined && <>{t("picker.listsUpdated", { when: when(lists.at) })} · </>}
      {lists.justUpdated ? (
        <span className="inline-flex items-center gap-1 font-medium text-foreground"><Check className="size-3" aria-hidden />{t("picker.updated")}</span>
      ) : (
        <button type="button" className="font-medium text-foreground underline underline-offset-4 disabled:opacity-50" disabled={lists.refreshing} onClick={lists.onRefresh}>{t("picker.refresh")}</button>
      )}
    </p>
  )
}

export function AiSettingsModelPicker({
  id,
  taskLabel,
  provider = "",
  models,
  value,
  valueName,
  onChange,
  disabled,
  updated,
  describedBy,
  empty = false,
  total,
  textAndImageTotal,
  rule,
}: {
  /** The trigger's id, so the card's "Choose a model" action can focus it. */
  id?: string
  taskLabel: string
  provider?: string
  models: ModelChoice[]
  value: string
  /** The name shown when `models` has no readable name for `value`. */
  valueName?: string
  onChange: (model: string) => void
  disabled: boolean
  /** API services only: the lists footer. */
  updated?: ListsUpdated
  /** API services: the provider's whole list. The menu then offers only text
   *  and image models, says how many, and keeps a saved text-only model. */
  total?: number
  /** The provider pane's text and image count: a menu with an extra rule
   *  (structured output) counts against it, so both numbers agree. */
  textAndImageTotal?: number
  /** Writing and the Block creator also need structured output: their line
   *  says what the models can do, counted against the pane's N. */
  rule?: "writePages" | "buildBlocks"
  describedBy?: string
  empty?: boolean
}) {
  const t = useTranslations("settings.aiScreen")
  const now = useNow({ updateInterval: 30_000 })
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)
  const { favourites, toggle } = useModelFavourites(provider)
  const normalizedQuery = query.trim().toLowerCase()
  // Owner, 2026-11-26: "yes filter by text +image only". A saved model outside
  // the filter stays listed and checked, tagged Text only; nothing replaces it.
  // Always, even while the whole list is loading (review 9); local tools
  // never mark a model text-only.
  const offered = menuModels(models, value)
  const textAndImage = offered.filter((model) => model.textAndImage !== false).length
  const matches = normalizedQuery
    ? offered.filter(
        (model) =>
          model.model.toLowerCase().includes(normalizedQuery) ||
          model.name?.toLowerCase().includes(normalizedQuery)
      )
    : offered
  const filtered = favouriteModelsFirst(matches, favourites)
  // Favourites plus the first matches: a long list never renders every row.
  const shown = cappedModelList(filtered, favourites, value)
  // The cap line counts what the pane counts: a saved text-only row is shown,
  // counted on neither side (review 10).
  const capCount = filtered.filter((model) => model.textAndImage !== false).length
  const shownCount = shown.filter((model) => model.textAndImage !== false).length
  // A saved model the plan no longer offers keeps its versioned name; the list shows no check on it.
  const selected = models.find((model) => model.model === value)
  const selectedName = empty ? "" : (selected?.name && selected.name !== value ? selected.name : undefined) ?? valueName ?? t("checks.chooseModel")
  // A saved free model says Free on the closed field too (review 10).
  const freeSelected = !empty && selected !== undefined && isFreeModel(selected)
  const selectedInList = shown.some((model) => model.model === value && !model.unavailable)
  const search = t("picker.searchPlaceholder", { count: offered.length })

  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) setQuery("")
      }}
    >
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={selectedName ? `${taskLabel} ${t("model")}: ${selectedName}${freeSelected ? ` ${t("picker.free")}` : ""}` : `${taskLabel} ${t("model")}`}
          aria-describedby={[describedBy, freeSelected && `${id}-free`].filter(Boolean).join(" ") || undefined}
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-background px-3 text-left text-sm transition-colors hover:bg-muted/40"
        >
          <span
            className={cn(
              "min-w-0 truncate",
              !value && "text-muted-foreground"
            )}
          >
            {selectedName}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {freeSelected && selected && <><FreeLabel model={selected} /><span id={`${id}-free`} className="sr-only">{t("picker.freeLimits")}</span></>}
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={`${taskLabel} ${t("model")}`}
        align="start"
        collisionPadding={8}
        className="flex max-h-(--radix-popover-content-available-height) w-[min(38rem,calc(100vw-2rem))] flex-col p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
        }}
      >
        <div className="flex shrink-0 items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={search}
            placeholder={search}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
              event.preventDefault()
              const menu = event.currentTarget.closest('[role="dialog"]')?.querySelector<HTMLElement>('[role="menu"]')
              if (menu) {
                const items = menuItems(menu)
                const selected = items.find((item) => item.getAttribute("role") === "menuitemradio" && item.getAttribute("aria-checked") === "true") ?? (event.key === "ArrowUp" ? items.at(-1) : items[0])
                selected?.focus()
              }
            }}
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {query && <button type="button" aria-label={t("picker.clearSearch")} title={t("picker.clearSearch")} onClick={() => { setQuery(""); searchRef.current?.focus() }} className="shrink-0 rounded p-1 focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden className="size-4" /></button>}
        </div>
        {total !== undefined && <p data-testid="model-count" className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">{rule
          ? t(`picker.${rule}Count`, { count: textAndImage, total: textAndImageTotal ?? total })
          : t("picker.textAndImageCount", { count: textAndImage, total })}</p>}
        <ul role="menu" aria-label={`${taskLabel} ${t("model")}`} onKeyDown={pickerMenuKeyDown} onFocusCapture={pickerMenuFocus} className="max-h-[34rem] min-h-0 overflow-y-auto p-1" data-testid="model-list">
          {shown.map((model) => (
            <li key={model.model} role="none" className="flex items-center gap-1">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={value === model.model && !model.unavailable}
                tabIndex={(value === model.model && !model.unavailable) || (!selectedInList && model === shown[0]) ? 0 : -1}
                aria-disabled={model.unavailable ? true : undefined}
                aria-describedby={isFreeModel(model) ? `${id}-free-${model.model}` : undefined}
                onClick={() => {
                  if (model.unavailable) return
                  onChange(model.model)
                  setOpen(false)
                }}
                className={cn(
                  "grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2 rounded-sm px-2 py-1.5 text-left",
                  model.unavailable ? "cursor-not-allowed" : "hover:bg-muted"
                )}
              >
                <Check
                  className={cn("size-3.5", (value !== model.model || model.unavailable) && "invisible")}
                />
                <span className={cn("min-w-0", model.unavailable && "opacity-50")}>
                  <span className="block truncate text-xs font-medium">
                    {model.name ?? model.model}
                  </span>

                </span>
                <span className="flex flex-wrap items-center gap-1"><FreeLabel model={model} /><ModelTag model={model} />{isNewModel(model.releasedAt, now.getTime()) && <span className="text-xs text-muted-foreground">{t("redesign.modelCheck.new")}</span>}</span>
              </button>
              {isFreeModel(model) && <span id={`${id}-free-${model.model}`} className="sr-only">{t("picker.freeLimits")}</span>}
              <button type="button" role="menuitemcheckbox" tabIndex={-1} aria-label={t(favourites.includes(model.model) ? "checks.removeFavourite" : "checks.addFavourite", { model: model.name })} aria-checked={favourites.includes(model.model)} onClick={() => toggle(model.model)} className="shrink-0 rounded-md p-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Star className={cn("size-4", favourites.includes(model.model) && "fill-current")} aria-hidden /></button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li role="none" className="px-3 py-6 text-center text-xs text-muted-foreground">
              {t("picker.noneMatch", { query })}
            </li>
          )}
        </ul>
        {shown.length < filtered.length && <p data-testid="model-cap" className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground">{t("picker.capped", { shown: shownCount, count: capCount })}</p>}
        {updated && <ListsFooter lists={updated} testId="lists-updated" className="shrink-0 border-t px-3 py-2" />}
      </PopoverContent>
    </Popover>
  )
}

/** Same popover pattern as Provider and Model. Default is shown only in the open menu. */
export function AiSettingsEffortPicker({ id, label, value, efforts, providerDefault, disabled, onChange, describedBy, empty = false }: {
  id: string; label: string; describedBy?: string; empty?: boolean; value?: string; efforts: readonly string[]; providerDefault?: string | null; disabled: boolean; onChange: (effort: string) => void
}) {
  const t = useTranslations("settings.aiScreen")
  const [open, setOpen] = useState(false)
  const selectedText = empty ? "" : value ? t(`checks.efforts.${value as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"}`) : t("effortNotSet")
  return <><span id={`effort-description-${id}`} className="sr-only">{t("checks.effortHint")}</span><Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button type="button" data-testid={`effort-${id}`} aria-label={`${label} ${t("effort")}: ${selectedText}`} aria-describedby={[`effort-description-${id}`, describedBy].filter(Boolean).join(" ")} disabled={disabled} className="flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-3 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50"><span>{selectedText}</span><ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /></button></PopoverTrigger>
    <PopoverContent align="start" aria-label={`${label} ${t("effort")}`} onOpenAutoFocus={focusPickerSelection} className="w-64 p-1"><ul role="menu" aria-label={`${label} ${t("effort")}`} onKeyDown={pickerMenuKeyDown} onFocusCapture={pickerMenuFocus}>{efforts.map((effort, index) => <li key={effort} role="none"><button type="button" role="menuitemradio" aria-checked={value === effort} tabIndex={value === effort || (!value && index === 0) ? 0 : -1} className="flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left text-sm hover:bg-muted" onClick={() => { onChange(effort); setOpen(false) }}><Check className={cn("size-3.5", value !== effort && "invisible")} aria-hidden /><span>{providerDefault === effort ? t("checks.effortDefault", { effort: t(`checks.efforts.${effort as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"}`) }) : t(`checks.efforts.${effort as "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"}`)}</span></button></li>)}</ul></PopoverContent>
  </Popover></>
}
