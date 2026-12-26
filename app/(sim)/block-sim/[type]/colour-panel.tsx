"use client"

import { useSyncExternalStore } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { BLOCK_LAYER_READY_EVENT, type TargetInfo } from "./block-preview"
import { blockRows, colourValue, partRows, pickColour, takesColour, type ColourRow } from "./colour-rows"
import { SimInspectorSection } from "./sim-inspector-section"
import { canvasFrame } from "./use-block-tweak"
import { useVisualTweak } from "./visual-tweak-store"

/** Tells when the canvas is a new document or changes between light and dark. */
function onCanvasChange(changed: () => void) {
  const observer = new MutationObserver(changed)
  function watch() {
    observer.disconnect()
    const root = canvasFrame()?.contentDocument?.documentElement
    if (root) observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    changed()
  }
  watch()
  window.addEventListener(BLOCK_LAYER_READY_EVENT, watch)
  return () => {
    window.removeEventListener(BLOCK_LAYER_READY_EVENT, watch)
    observer.disconnect()
  }
}

const inDark = () => !!canvasFrame()?.contentDocument?.querySelector("[data-tweak-loc]")?.closest(".dark")

/** The values as they are inside the block, in the present mode of the canvas. */
function inCanvas(values: readonly string[]): string[] {
  const doc = canvasFrame()?.contentDocument
  const element = doc?.querySelector("[data-tweak-loc]")
  const style = element && doc?.defaultView?.getComputedStyle(element)
  return values.map((value) => value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => style?.getPropertyValue(name).trim() ?? ""))
}

function Swatch({ colour }: { colour?: string }) {
  return <span aria-hidden className="size-3.5 shrink-0 rounded-[3px] border border-foreground/30" style={{ background: colour }} />
}

function rowsFor(target: TargetInfo, store: ReturnType<typeof useVisualTweak>, dark: boolean): ColourRow[] {
  const [loc, place] = target.path.split("#")
  const elements = [...(canvasFrame(target.loc)?.contentDocument?.querySelectorAll("[data-tweak-loc]") ?? [])]
    .filter((element) => element.getAttribute("data-tweak-loc") === target.loc)
  const element = (loc === target.loc && elements[Number(place ?? 0)]) || elements[0]
  return element ? partRows(element, store.targets, store.colourEdits, dark) : []
}

/** The text, background and border colours of the whole block, or of the selected part. */
export function ColourPanel({ target, empty = null }: { target?: TargetInfo; empty?: React.ReactNode }) {
  const t = useTranslations("blocks.colours")
  const store = useVisualTweak()
  const site = store.siteColours
  const dark = useSyncExternalStore(onCanvasChange, inDark, () => false)
  const rows = target ? rowsFor(target, store, dark) : blockRows(store.targets, store.colourEdits, dark)
  const values = [...site.map(({ value }) => value), ...rows.map(({ name }) => colourValue(name, site))]
  const shown: string[] = JSON.parse(useSyncExternalStore(onCanvasChange, () => JSON.stringify(inCanvas(values)), () => "[]"))
  if (!rows.length) return empty
  return (
    <SimInspectorSection name={target ? "colours" : "block-colours"} label={t(target ? "part" : "block")} className={target && "border-t pt-2"}>
      <div className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <div key={`${row.use} ${row.targets[0].loc}`} className="grid grid-cols-[78px_minmax(0,1fr)] items-center gap-2">
            <span aria-hidden className="text-xs text-muted-foreground">{t(row.use)}</span>
            {/* Not modal: the next click counts, on Save as on the canvas. */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="w-full" aria-label={`${t(row.use)} ${row.name}`}
                  disabled={store.saving || !!store.blockedReason}>
                  <Swatch colour={shown[site.length + index]} />
                  <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52"
                // A click in the canvas closes the menu and keeps the focus there.
                onCloseAutoFocus={(event) => { if (document.activeElement instanceof HTMLIFrameElement) event.preventDefault() }}>
                {site.map(({ name, second }, at) => !second && takesColour(row.use, name) && (
                  <DropdownMenuItem key={name} onSelect={() => store.setRows("desktop", pickColour(row, name, store.colourEdits))}>
                    <Swatch colour={shown[at]} />
                    {name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
      </div>
    </SimInspectorSection>
  )
}
