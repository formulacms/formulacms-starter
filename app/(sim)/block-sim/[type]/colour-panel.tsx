"use client"

import { Fragment, useSyncExternalStore, type ReactNode } from "react"
import { useFormatter, useTranslations } from "next-intl"
import { Check, ChevronDown, Image as ImageIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { BLOCK_LAYER_READY_EVENT, type TargetInfo } from "./block-preview"
import { blockRows, borderSides, colourValue, drawnColour, isSide, partRows, pickColour, isDark, screenColours, takesColour, takesOwn, written } from "./colour-rows"
import { PICTURE_STRENGTHS } from "@/lib/blocks/visual-tweak/map-target"
import { elementsOf } from "./part-element"
import { hasPastedStates, isPasted } from "./pasted-states"
import { changeStrength, draftedPicture, pickPicture, savedStrength } from "./picture-rows"
import { SimInspectorSection } from "./sim-inspector-section"
import { pickTheme, themeOf } from "./theme-rows"
import { canvasFrame } from "./use-block-tweak"
import { useVisualTweak } from "./visual-tweak-store"

/** Counts the changes of the canvas that can change a colour: a new document, a class, light and dark. */
let changes = 0
function onCanvasChange(changed: () => void) {
  const count = () => { changes += 1; changed() }
  const observer = new MutationObserver(count)
  let root: HTMLElement | undefined
  function watch() {
    observer.disconnect()
    root?.removeEventListener("transitionend", count)
    root = canvasFrame()?.contentDocument?.documentElement
    if (root) observer.observe(root, { attributes: true, attributeFilter: ["class"], subtree: true })
    root?.addEventListener("transitionend", count)
    count()
  }
  watch()
  window.addEventListener(BLOCK_LAYER_READY_EVENT, watch)
  return () => {
    window.removeEventListener(BLOCK_LAYER_READY_EVENT, watch)
    root?.removeEventListener("transitionend", count)
    observer.disconnect()
  }
}

const FIELD = "[data-tweak-path],[data-sim-field]"
const fieldPath = (field: Element | null) => field?.getAttribute("data-tweak-path") ?? field?.getAttribute("data-sim-field") ?? null
const plain = (path: string | null) => path?.replace(/\[(\d+)\]/g, ".$1")

/** The rows, and the values of the site's colours and of the rows, as they are now on the selected element. */
function readCanvas(target: TargetInfo | undefined, store: ReturnType<typeof useVisualTweak>, version: number) {
  void version // Read again after each change of the canvas.
  const canvas = canvasFrame(target?.loc)?.contentDocument
  const all = new Map<string, HTMLElement[]>()
  const at = ({ loc }: { loc: string }) => {
    const source = canvas && store.targets.find((target) => target.loc === loc)
    if (source && !all.has(loc)) all.set(loc, elementsOf(canvas, source))
    return all.get(loc) ?? []
  }
  const find = (loc: string, path = "") => {
    const same = at({ loc })
    // A row of a list has its number in the path, or the path of its own field.
    return (path.startsWith(`${target?.loc}#`) ? same[Number(path.split("#")[1])] : same.find((element) =>
      [element.closest(FIELD), ...element.querySelectorAll(FIELD)].some((field) => plain(fieldPath(field)) === plain(path)))) ?? same[0]
  }
  const part = target && find(target.textPart?.loc ?? target.loc, target.path)
  // Light and dark can differ after the canvas measured: a side without a colour shows nothing.
  const wide = borderSides(target?.metrics?.border)
  const sides = wide.filter((side) => drawnColour(part, side))
  const locked = !!target?.metrics?.border?.locked || !!target?.metrics?.border?.divided
  const rows = !target ? blockRows(store.targets, store.colourEdits, ({ loc }) => isDark(find(loc)), ({ loc }) => find(loc))
    : part ? partRows(part, store.targets, store.colourEdits, isDark(part), target.loc, target.metrics?.border && { sides, locked }, target.rich) : []
  const valueOn = (element: Element | undefined, value: string) => {
    const style = element && getComputedStyle(element)
    return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => style?.getPropertyValue(name).trim() ?? "")
  }
  const site = store.siteColours.map(({ value }) => valueOn(part ?? canvas?.querySelector("[data-tweak-loc]") ?? undefined, value))
  const isSite = (name: string, value: string) => written(value) === written(site[store.siteColours.findIndex((colour) => colour.name === name)] ?? "")
  return {
    site, at,
    // A pasted section with its own CSS follows the page: a theme could not change it.
    isOwnCss: isPasted(part),
    unseen: wide.length > 0 && !sides.length,
    /** A variable of the block can have a value on some of its parts only: a part that is not drawn counts as one without. */
    holds: ({ value }: { value: string }, targets: { loc: string }[]) => !value.includes("var(") || targets.every((target) => at(target).length > 0 && at(target).every((element) => written(valueOn(element, value)))),
    rows: rows.map((row) => {
      if (row.mixed) return { ...row, colours: row.mixed.map(({ name = "", value }) => ({ name: value ? written(value) : label(name), value: value ?? valueOn(part, colourValue(name, store.siteColours)) })) }
      if (!row.name) return { ...row, name: undefined }
      const on = (place: (typeof row.places)[number]) => part ?? find(place.target.loc)
      const element = on(row.places[0])
      const valueOf = (name: string) => valueOn(element, colourValue(name, store.siteColours))
      const value = row.value ?? valueOf(row.name)
      if (row.value) {
        const name = ["border", "foreground"].find((name) => (name === "foreground" || row.usual) && isSite(name, value))
        return { ...row, value, name: name ?? written(value), ...(name === "border" && { locked }) }
      }
      // A class for this screen size can draw over the one that a pick changes. A use without it shows the colour of the row.
      const drawn = (place: (typeof row.places)[number]) => written(drawnColour(on(place), place.use) ?? "")
      const wide = (place: (typeof row.places)[number], targets = store.targets) => drawn(place) && drawn(place) !== written(value)
        ? screenColours(targets, place.use).find((name) => written(valueOf(name)) === drawn(place)) : undefined
      const [first] = row.places
      return row.places.every((place) => wide(place)) ? { ...row, value: drawn(first), name: wide(first), locked: !!wide(first, row.places.map(({ target }) => target)) } : { ...row, value }
    }),
  }
}

/** `(--panel)`: its own name, `--panel`. */
const label = (name: string) => name.replace(/^\((?:color:)?(--[\w-]+)\)/, "$1")

function Swatch({ colour }: { colour?: string }) {
  return <span aria-hidden className="size-3.5 shrink-0 rounded-[3px] border border-foreground/30" style={{ background: colour }} />
}

/** One row of the panel: its word, and a button with the value of now that opens the choices. */
function Choice({ label, name, values, disabled, children }: { label: string; name: string; values: ReactNode; disabled: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[78px_minmax(0,1fr)] items-center gap-2">
      <span aria-hidden className="text-xs text-muted-foreground">{label}</span>
      {/* Not modal: the next click counts, on Save as on the canvas. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 w-full py-1 whitespace-normal" aria-label={`${label} ${name}`} disabled={disabled}>
            {values}
            <span className="min-w-0 flex-1 text-left break-words">{name}</span>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52"
          // A click in the canvas closes the menu and keeps the focus there.
          onCloseAutoFocus={(event) => { if (document.activeElement instanceof HTMLIFrameElement) event.preventDefault() }}>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** The text, background and border colours of the whole block, or of the selected part with the `width` of its border. */
export function ColourPanel({ target, width }: { target?: TargetInfo; width?: ReactNode }) {
  const t = useTranslations("blocks.colours")
  const format = useFormatter()
  const store = useVisualTweak()
  const { rows, site: shown, at, unseen, holds, isOwnCss } = readCanvas(target, store, useSyncExternalStore(onCanvasChange, () => changes, () => 0))
  // The part as the source has it: the canvas can have measured it before a Save.
  const source = target && store.targets.find(({ loc }) => loc === target.loc)
  const theme = source && !isOwnCss ? themeOf(source, store.colourEdits) : undefined
  if (!rows.length && theme === undefined) return null
  /** "Text, Background": each word once, also of "Background, hover". */
  const words = ({ places }: (typeof rows)[number]) => [...new Set(places.flatMap(({ use }) => t(isSide(use) ? "border-color" : use === "rich:color" ? "color" : use).split(", ")))].join(", ")
  const colours = store.siteColours.map((colour, at) => ({ ...colour, shown: shown[at] })).filter(({ second }) => !second)
  const offered = (row: (typeof rows)[number], own: boolean) => own && (row.ring || !takesOwn(row, store.colourEdits, at)) ? []
    : colours.filter((colour) => !!colour.own === own && (!own || holds(colour, row.places.map(({ target }) => target))) && row.places.every(({ use }) => takesColour(use, colour.name)))
  const item = (row: (typeof rows)[number], name: string | null, own?: boolean, colour?: string, disabled = false) => (
    <DropdownMenuItem key={name} disabled={disabled} onSelect={() => store.setRows("desktop", pickColour(row, name, store.colourEdits, own, at))}>
      <Swatch colour={colour} />
      <span className="min-w-0 break-words">{name ? label(name) : t("none")}</span>
    </DropdownMenuItem>
  )
  const holder = source?.background === "can" || source?.background === "holder" ? source : undefined
  const drafted = holder && draftedPicture(holder.loc, store.colourEdits)
  const isSaved = holder?.background === "holder"
  const saved = isSaved ? savedStrength(store.targets, store.colourEdits) : undefined
  const strength = saved?.strength ?? drafted
  const isBusy = store.saving || !!store.blockedReason
  const percent = (strength: string) => format.number(Number(strength) / 100, { style: "percent" })
  // The width stands below the border, before the colours under the pointer.
  const last = rows.findLastIndex(({ places }) => !places[0].use.startsWith("hover:"))
  return (
    <SimInspectorSection name={target ? "colours" : "block-colours"} label={t(target ? "part" : "block")} defaultOpen={!!target} className="border-t pt-2">
      <div className="flex flex-col gap-2">
        {theme !== undefined && <Choice label={t("theme")} name={t(`theme-${theme ?? "page"}`)} values={null} disabled={isBusy}>
          <DropdownMenuRadioGroup value={theme ?? "page"} onValueChange={(next) => store.setRows("desktop", pickTheme(source!, next === "dark" || next === "light" ? next : null, store.colourEdits))}>
            {(["page", "light", "dark"] as const).map((one) => <DropdownMenuRadioItem key={one} value={one}>{t(`theme-${one}`)}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </Choice>}
        {rows.map((row, index) => {
          const [own, site] = row.locked ? [[], []] : [offered(row, true), offered(row, false)]
          const { use } = row.places[0]
          const colours = "colours" in row ? row.colours : [{ name: row.name ? label(row.name) : t("none"), value: row.value }]
          const name = colours.map(({ name }) => name).join(", ")
          // A border takes None on its own: its colour can be one that a pick cannot change.
          const border = !!target?.metrics?.border && (use === "border-color" || isSide(use))
          return (
          <Fragment key={`${row.places[0].use} ${row.places[0].target.loc}`}>
          <Choice label={words(row)} name={name} values={colours.map(({ name, value }) => <Swatch key={name} colour={value} />)} disabled={(row.locked && !row.hide?.length) || isBusy}>
            {target && (border || (use === "background-color" && !row.given)) && item(row, null, false, undefined, border && !row.hide)}
            {own.length > 0 && <DropdownMenuLabel>{t("own")}</DropdownMenuLabel>}
            {own.map(({ name, shown }) => item(row, name, true, shown))}
            {own.length > 0 && <DropdownMenuLabel>{t("site")}</DropdownMenuLabel>}
            {site.map(({ name, shown }) => item(row, name, false, shown))}
            {holder && use === "background-color" && <>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={isSaved} onSelect={() => store.setRows("desktop", pickPicture(holder, drafted ? null : "100", store.targets, store.colourEdits))}>
                <ImageIcon aria-hidden className="size-3.5" />
                <span className="min-w-0 flex-1 break-words">{t("picture")}</span>
                {(isSaved || drafted) && <Check aria-hidden />}
              </DropdownMenuItem>
            </>}
          </Choice>
          {strength && use === "background-color" && <Choice label={t("strength")} name={percent(strength)} values={null} disabled={isBusy}>
            <DropdownMenuRadioGroup value={strength} onValueChange={(next) => store.setRows("desktop", saved ? changeStrength(saved.picture, next) : pickPicture(holder!, next, store.targets, store.colourEdits))}>
              {PICTURE_STRENGTHS.map((one) => <DropdownMenuRadioItem key={one} value={one}>{percent(one)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </Choice>}
          {!row.locked && row.places.some(({ use, target }) => at(target).some((element) => hasPastedStates(element, use))) && <p className="text-xs text-muted-foreground">{t("states")}</p>}
          {index === last && !unseen && width}
          </Fragment>
          )
        })}
      </div>
    </SimInspectorSection>
  )
}
