"use client"


import type { UseBlockTweak } from "./use-block-tweak"
import { BORDER_AXES, CORNER_AXES, TEXT_AXES, type BorderAxis, type CornerAxis, type TextAxis } from "@/lib/blocks/visual-tweak/map-target"
import { nextTextStep } from "@/lib/blocks/visual-tweak/scale"
import { isBorder, isText, textSuffix } from "@/lib/blocks/visual-tweak/spacing-operation"
import { useLocale, useTranslations } from "next-intl"

/** Token spacing controls for the approved simulator inspector. */

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react"
import {
  ArrowLeftRight,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Link2,
  Unlink,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { SIM_ACCENT } from "./sim-accent"
import { canAxisGoNegative } from "@/lib/blocks/visual-tweak/capabilities"
import { cn } from "@/lib/utils"

import {
  metricForAxis,
  type LinkedTones,
  type BlockTweakToolbarProps,
  type ToolbarSpacingAxis,
  type SpacingLink,
} from "./block-tweak-toolbar-types"

/** Stable empty-values default so an absent `values` prop doesn't create a fresh
 *  object each render (react-doctor: `rerender-memo-with-default-value`). */
const EMPTY_VALUES: Partial<Record<ToolbarSpacingAxis, string>> = {}

/** Compact `px` display, dropping the `px` unit and trailing zeros so an input
 *  reads "64" not "64px". `normal`/empty gap renders as "0". */
function shortLength(value: string): string {
  const n = Number.parseFloat(value)
  if (!Number.isFinite(n)) return "0"
  return String(Math.round(n * 10) / 10)
}

type SideMarker = "top" | "right" | "bottom" | "left" | "gap-x" | "gap-y"

type Marker = SideMarker | CornerAxis

function SideIcon({ side, active }: { side: Marker; active: boolean }) {
  if (side === "gap-x" || side === "gap-y") {
    const Icon = side === "gap-x" ? ArrowLeftRight : ArrowUpDown
    return <Icon aria-hidden className="size-3 text-muted-foreground" />
  }

  const vertical = side === "left" || side === "right"
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden
      className={cn("shrink-0", active ? "text-[#0069a8]" : "text-[#555] dark:text-muted-foreground")}>
      <rect x="2" y="2" width="12" height="12" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <g fill="currentColor" className={active ? undefined : "text-foreground"}>
        {side.startsWith("rounded-") ? (
          <circle cx={side.endsWith("l") ? 2 : 14} cy={side.startsWith("rounded-t") ? 2 : 14} r="2.5" />
        ) : (
          <rect x={side === "right" ? 11.5 : 1} y={side === "bottom" ? 11.5 : 1}
            width={vertical ? 3.5 : 14} height={vertical ? 14 : 3.5} rx="1" />
        )}
      </g>
    </svg>
  )
}

type CellAxis = ToolbarSpacingAxis | CornerAxis | BorderAxis | TextAxis

/** The number the field commits for a typed text, or null when it takes none.
 *  Tailwind's numeric spacing has quarter steps, so whole px only. Margins
 *  accept a negative value (`-mt-4`); padding, gap and corners do not. */
function readTyped(axis: CellAxis, typed: string): number | null {
  if (isText(axis)) {
    // The whole text must be the number: the 143 of "143%" would be a wrong ratio.
    // A French keyboard types 1,43; a design file gives 24px.
    const number = (axis === "text" ? /^(\d*[.,]?\d+)\s*(?:px)?$/ : /^(\d*[.,]?\d+)$/).exec(typed.trim())?.[1]
    if (!number) return null
    const suffix = textSuffix(axis, Number(number.replace(",", ".")))
    return suffix === null ? null : Number(suffix)
  }
  // Here too the whole text counts: the 2 of "2rem" and the 50 of "50%" are no pixels.
  const [, number, unit] = /^(-?(?:\d+[.,]?\d*|[.,]\d+))\s*(px|rem)?$/i.exec(typed.trim()) ?? []
  if (!number) return null
  const n = Math.round(Number(number.replace(",", ".")) * (unit?.toLowerCase() === "rem" ? 16 : 1))
  return n >= 0 || canAxisGoNegative(axis) ? n : null
}

interface SideInputProps<A extends CellAxis> {
  axis: A
  label: string
  side?: Marker
  /** Text cells: the number their class holds now, null when only measured. A corner: null while the site's corner is on. */
  own?: string | null
  active?: boolean
  onActive?: (active: boolean) => void
  value: string
  disabled: boolean
  onStep: (axis: A, direction: "up" | "down") => void
  onSet: (axis: A, remValue: number) => void
  /** Reports whether the field holds a typed, valid, changing value that is not
   *  committed yet (it commits on blur or Enter). */
  onTypedPending?: (axis: A, pending: boolean) => void
}

/** One editable value cell: side-marker icon + numeric input. Enter/blur commits
 *  the typed pixel value, ArrowUp/ArrowDown walks the
 *  numeric scale without losing focus, Escape reverts. The input keeps its own
 *  `draft` so partial typing survives external re-renders — but when the value
 *  changes and the input is NOT being typed into (unfocused, or the change came
 *  from an arrow-key step), the draft resyncs from the new value. */
function SideInput<A extends CellAxis>({
  axis,
  label,
  side,
  own,
  active = false,
  onActive,
  value,
  disabled,
  onStep,
  onSet,
  onTypedPending,
}: SideInputProps<A>) {
  const fr = useLocale() === "fr"
  const [draft, setDraft] = useState(value)
  const [pending, setPending] = useState(false)
  const typingRef = useRef(false)
  const cancelBlurRef = useRef(false)
  const reportRef = useRef(onTypedPending)

  useEffect(() => {
    reportRef.current = onTypedPending
  })

  // Tell the Save bar while a typed value waits to commit. The mouse-down on
  // Save is what blurs the field and commits it; a Save that is disabled at that
  // moment gets no click. The cleanup also covers unmount.
  useEffect(() => {
    if (!pending) return
    reportRef.current?.(axis, true)
    return () => reportRef.current?.(axis, false)
  }, [pending, axis])

  // Resync draft from the prop when the designer isn't mid-typing. Arrow-key
  // steps and external edits (linked mode, save/discard, selection change) all
  // land through this path so the input reflects the source of truth.
  useEffect(() => {
    if (!typingRef.current) setDraft(value)
  }, [value])

  /** Whether typed text would commit as a change; it only enables Save early.
   *  A text number changes nothing only when its class already holds it. */
  function typedWouldChange(typed: string): boolean {
    const n = readTyped(axis, typed)
    return n !== null && (isText(axis) || own === null ? String(n) !== own : n !== Number.parseFloat(value))
  }

  function commit(el: HTMLInputElement) {
    // The field shows a shortened value (51.25 shows 51.3), so leaving it
    // untouched must never write that text back as an edit.
    if (!typingRef.current) {
      setDraft(value)
      return
    }
    typingRef.current = false
    setPending(false)
    // A bad entry puts the old value back instead of lingering in the field.
    const n = readTyped(axis, el.value)
    setDraft(n === null ? value : String(n))
    if (n !== null) onSet(axis, isText(axis) ? n : n / 16)
  }

  /** One arrow press. A text cell steps from the number typed in it, as one edit. */
  function step(direction: "up" | "down") {
    if (isText(axis) && typingRef.current) {
      const typed = readTyped(axis, draft)
      if (typed !== null) {
        const next = nextTextStep(axis, typed, direction)
        // Past the last step the typed number stays and waits for Enter or blur.
        if (next === null) return
        typingRef.current = false
        setPending(false)
        setDraft(String(next))
        onSet(axis, next)
        return
      }
      setDraft(value)
    }
    typingRef.current = false
    setPending(false)
    onStep(axis, direction)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowUp":
        event.preventDefault()
        step("up")
        return
      case "ArrowDown":
        event.preventDefault()
        step("down")
        return
      case "Enter":
        event.preventDefault()
        commit(event.currentTarget)
        event.currentTarget.blur()
        return
      case "Escape":
        cancelBlurRef.current = true
        typingRef.current = false
        setPending(false)
        setDraft(value)
        event.currentTarget.blur()
        return
    }
  }

  return (
    <div
      className={cn(
        "group relative flex h-7 w-full min-w-0 items-center gap-1 rounded-md border border-transparent bg-muted px-1.5 transition-colors",
        "focus-within:border-ring focus-within:ring-1 focus-within:ring-ring",
        disabled && "opacity-60"
      )}
    >
      {side && <SideIcon side={side} active={active} />}
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(event) => {
          typingRef.current = true
          setDraft(event.target.value)
          setPending(typedWouldChange(event.target.value))
        }}
        onBlur={(event) => {
          onActive?.(false)
          if (cancelBlurRef.current) {
            cancelBlurRef.current = false
            return
          }
          commit(event.currentTarget)
        }}
        onFocus={(event) => { onActive?.(true); event.currentTarget.select() }}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-label={label}
        className="w-full min-w-0 bg-transparent text-[11px] tabular-nums text-foreground outline-none disabled:cursor-not-allowed"
      />
      <span aria-hidden className="text-[10px] text-muted-foreground">
        {value === "auto" || axis === "leading" ? "" : "px"}
      </span>
      <span className="flex shrink-0 flex-col opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          variant="ghost"
          size="icon-xs"
          className="h-3 w-4 rounded-none"
          disabled={disabled}
          aria-label={fr ? `Augmenter ${label}` : `Increase ${label}`}
          title={fr ? `Augmenter ${label}` : `Increase ${label}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => step("up")}
        >
          <ChevronUp />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="h-3 w-4 rounded-none"
          disabled={disabled}
          aria-label={fr ? `Réduire ${label}` : `Decrease ${label}`}
          title={fr ? `Réduire ${label}` : `Decrease ${label}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => step("down")}
        >
          <ChevronDown />
        </Button>
      </span>
    </div>
  )
}

export interface BlockTweakToolbarPropsExt extends BlockTweakToolbarProps {
  compact?: boolean
  linked: LinkedTones
  onLinkedChange: (next: LinkedTones) => void
  onSpacingSet: (axis: ToolbarSpacingAxis, remValue: number) => void
  /** Optional: a spacing field reports a typed value waiting to commit. */
  onTypedPending?: (axis: ToolbarSpacingAxis, pending: boolean) => void
}

const LINKS = [
  { value: "all", label: "All sides linked", icon: Link2 },
  { value: "x", label: "Left and right linked", icon: ArrowLeftRight },
  { value: "y", label: "Top and bottom linked", icon: ArrowUpDown },
  { value: "none", label: "Unlinked", icon: Unlink },
] as const

export function BlockTweakToolbar({
  metrics,
  capabilities,
  busy,
  values = EMPTY_VALUES,
  linked,
  onLinkedChange,
  onSpacingStep,
  onSpacingSet,
  onTypedPending,
  native,
}: BlockTweakToolbarPropsExt & { native?: boolean }) {
  const fr = useLocale() === "fr"
  const [focused, setFocused] = useState<ToolbarSpacingAxis | null>(null)
  function input(
    axis: ToolbarSpacingAxis,
    label: string,
    side: SideMarker,
    disabled = false
  ) {
    const mode = axis.startsWith("p") ? linked.padding : linked.margin
    const sameTone = focused?.[0] === axis[0] && !axis.startsWith("gap")
    const pair = mode === "x" ? "rl" : mode === "y" ? "tb" : ""
    const active = focused === axis || (sameTone && (mode === "all" ||
      (pair.includes(axis[1]) && pair.includes(focused[1]))))
    const measured = metricForAxis(axis, metrics)
    const measuredAuto = axis.startsWith("m") &&
      (measured === "auto" || metrics.autoMargins?.some((marginSide) => marginSide === side))
    return (
      <SideInput
        key={axis}
        axis={axis}
        label={label}
        side={side}
        active={active}
        onActive={(active) => setFocused(active ? axis : null)}
        value={
          capabilities.spacing && !disabled
            ? (values[axis] ?? (measuredAuto ? "auto" : shortLength(measured)))
            : ""
        }
        disabled={busy || !capabilities.spacing || disabled}
        onStep={onSpacingStep}
        onSet={onSpacingSet}
        onTypedPending={onTypedPending}
      />
    )
  }
  return (
    <div className="flex flex-col gap-4">
      {Boolean(capabilities.gapAxes?.length) && (
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">{fr ? "Écart" : "Gap"}</span>
          <div className="grid grid-cols-2 gap-3">
            {capabilities.gapAxes?.map(axis => input(axis,
              axis === "gap-x" ? (fr ? "Écart horizontal" : "Gap horizontal") : (fr ? "Écart vertical" : "Gap vertical"), axis))}
          </div>
        </div>
      )}
      {(native ? ["margin"] as const : ["padding", "margin"] as const).map((tone) => {
        const prefix = tone === "padding" ? "p" : "m"
        const mode = linked[tone]
        const toneLabel = fr ? (tone === "padding" ? "Marge intérieure" : "Marge extérieure") : (tone === "padding" ? "Padding" : "Margin")
        const frenchSides = { top: "en haut", right: "à droite", bottom: "en bas", left: "à gauche" }
        const frenchLinks = { all: "Tous les côtés liés", x: "Gauche et droite liés", y: "Haut et bas liés", none: "Non liés" }
        const sides = ["top", "right", "bottom", "left"] as const
        const suffix = { top: "t", right: "r", bottom: "b", left: "l" } as const
        return (
          <div key={tone} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs whitespace-nowrap text-muted-foreground">
                {toneLabel}
              </span>
              <ToggleGroup
                type="single"
                size="sm"
                value={mode}
                aria-label={fr ? `Liaison : ${toneLabel}` : `${tone} linking`}
                onValueChange={(next) => {
                  if (next)
                    onLinkedChange({ ...linked, [tone]: next as SpacingLink })
                }}
              >
                {LINKS.map(({ value, label, icon: Icon }) => (
                  <ToggleGroupItem
                    key={value}
                    value={value}
                    aria-label={`${fr ? frenchLinks[value] : label} — ${fr ? toneLabel : tone}`}
                    title={fr ? frenchLinks[value] : label}
                    disabled={busy || !capabilities.spacing}
                  >
                    <Icon />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="relative grid grid-cols-2 gap-x-3 gap-y-5">
              {mode !== "none" && (
                <span
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute top-3 bottom-3 border-primary/40",
                    mode === "all"
                      ? "right-1/4 left-1/4 rounded border"
                      : mode === "x"
                        ? "left-3/4 border-l"
                        : "left-1/4 border-l"
                  )}
                />
              )}
              {sides.map((side) =>
                input(
                  `${prefix}${suffix[side]}` as ToolbarSpacingAxis,
                  fr ? `${toneLabel} ${frenchSides[side]}` : `${tone} ${side}`,
                  side
                )
              )}
            </div>
          </div>
        )
      })}
      {!capabilities.spacing && (
        <p className="text-xs text-muted-foreground">
          {fr ? "Cet élément ne peut pas être modifié de façon sûre." : capabilities.spacingDisabledReason}
        </p>
      )}
    </div>
  )
}


const SIDES = { "border-t": "top", "border-r": "right", "border-b": "bottom", "border-l": "left" } as const

type FourProps = Pick<UseBlockTweak, "values" | "busy" | "onSpacingStep" | "onSpacingSet" | "onTypedPending"> & {
  linked: boolean
  onLinkedChange: (linked: boolean) => void
}

/** Four numbers of a part, and the button that changes all of them or each one. */
function FourCells<A extends CornerAxis | BorderAxis>({
  head, name, axes, words, own, linked, onLinkedChange, values, busy, onSpacingStep, onSpacingSet, onTypedPending,
}: FourProps & {
  head: ReactNode
  name: string
  axes: readonly A[]
  words: (key: A | "all" | "none") => string
  own?: null
}) {
  const [focused, setFocused] = useState<A | null>(null)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {head}
        <ToggleGroup type="single" size="sm" aria-label={name}
          value={linked ? "all" : "none"} onValueChange={(mode) => { if (mode) onLinkedChange(mode === "all") }}>
          {LINKS.map(({ value, icon: Icon }) => (value === "all" || value === "none") && (
            <ToggleGroupItem key={value} value={value} disabled={busy} title={words(value)} aria-label={words(value)}>
              <Icon />
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="relative grid grid-cols-2 gap-x-3 gap-y-5">
        {linked && <span aria-hidden className="pointer-events-none absolute inset-x-1/4 inset-y-3 rounded border border-primary/40" />}
        {axes.map((axis) => (
          <SideInput key={axis} axis={axis} side={isBorder(axis) ? SIDES[axis] : axis} label={words(axis)}
            active={focused !== null && (linked || focused === axis)}
            onActive={(active) => setFocused(active ? axis : null)}
            disabled={busy} value={values[axis] ?? "0"} own={own}
            onStep={onSpacingStep} onSet={onSpacingSet} onTypedPending={onTypedPending} />
        ))}
      </div>
    </div>
  )
}

export function CornerToolbar({ siteCorner, onSiteCorner, ...cells }: FourProps & Pick<UseBlockTweak, "siteCorner" | "onSiteCorner">) {
  const t = useTranslations("blocks.corners")
  return (
    <FourCells {...cells} axes={CORNER_AXES} name={t("title")} words={t} own={siteCorner ? null : undefined} head={
      // A press while it is on does nothing: a typed number takes its place.
      <Button type="button" variant="secondary" size="sm" className={cn("px-2 text-xs", SIM_ACCENT.pressedTool)}
        aria-pressed={siteCorner} data-state={siteCorner ? "on" : "off"} onClick={onSiteCorner} disabled={cells.busy}>
        {t("site")}
      </Button>} />
  )
}

/** The width of the border on each side, on the chosen screen size. */
export function BorderToolbar(cells: FourProps) {
  const t = useTranslations("blocks.borders")
  return <FourCells {...cells} axes={BORDER_AXES} name={t("title")} words={t} head={<span className="text-xs text-muted-foreground">{t("title")}</span>} />
}

/** Font size and line height of the selected text, on the chosen screen size. */
export function TextToolbar({
  text, busy, onSpacingStep, onSpacingSet, onTypedPending,
}: Pick<UseBlockTweak, "busy" | "onSpacingStep" | "onSpacingSet" | "onTypedPending"> & {
  text: NonNullable<UseBlockTweak["text"]>
}) {
  const t = useTranslations("blocks.typography")
  return (
    <div className="grid grid-cols-2 gap-x-3">
      {TEXT_AXES.map((axis) => (
        <div key={axis} className="flex min-w-0 flex-col gap-1">
          <span aria-hidden className="text-xs text-muted-foreground">{t(axis)}</span>
          <SideInput axis={axis} label={t(axis)} value={text[axis].shown} own={text[axis].own} disabled={busy}
            onStep={onSpacingStep} onSet={onSpacingSet} onTypedPending={onTypedPending} />
        </div>
      ))}
    </div>
  )
}
