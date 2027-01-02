"use client"

/**
 * Binds the selected target to the editor-scoped tweak store (ADR-0030 +
 * 2026-07-06 perf addendum). A spacing nudge does TWO cheap things and never
 * touches the renderer source:
 *  1. `onPreview(axis, valueRem)` — imperative inline-style preview on the one
 *     selected node in the iframe (zero React render, no compile, no reload; the
 *     change renders instantly and *stays* because nothing reloads the iframe).
 *  2. `setEdit(...)` — records the on-token value in the client batch, which the
 *     inspector reads back as the displayed value and Save later flushes in one
 *     write.
 *
 * All value math stays in the pure `scale` layer. Nothing here calls the server —
 * persistence is the store's `save()`, invoked only by the explicit Save button.
 * Typography joins preview history; exact token persistence belongs to the workspace.
 */

import { BORDER_AXES, CORNER_AXES, SITE_CORNER, type BorderAxis, type ColourAxis, type CornerAxis, type LineAxis, type PictureAxis, type ThemeAxis, type RichTextAxis, type TextAxis } from "@/lib/blocks/visual-tweak/map-target"
import { borderProperties, cornerProperties, isBorder, isCorner, isLook, isText, plainText, findExpectedSpacingUtility, scopedSpacingSuffix, textSuffix } from "@/lib/blocks/visual-tweak/spacing-operation"
import { elementsOf } from "./part-element"
import { currentSimBridge } from "./sim-frame-bridge"
import { cornerBaselines, useVisualTweak } from "./visual-tweak-store"
import {
  TYPOGRAPHY_ROLES,
  type TypographyRole,
  canAxisGoNegative,
} from "@/lib/blocks/visual-tweak/capabilities"
import type { ClassAnchorVerdict } from "@/lib/blocks/visual-tweak/class-anchor"
import type { TweakScope } from "@/lib/blocks/visual-tweak/class-operations"
import { givesBorder, hasUnambiguousAutoMargin, unsafeSpacingOverride } from "@/lib/blocks/visual-tweak/responsive-spacing"
import {
  nextSignedSuffix,
  nextTextStep,
  signedSpacingSuffixToRem,
} from "@/lib/blocks/visual-tweak/scale"
import {
  metricForAxis,
  UNLINKED,
  type LinkedTones,
  type PreviewAxis,
  type ToolbarCapabilities,
  type ToolbarMetrics,
  type ToolbarSpacingAxis as SideAxis,
  type ToolbarTypographyProperty,
} from "./block-tweak-toolbar-types"
import type { AxisEdit, ToolbarSpacingAxis } from "./visual-tweak-reducer"

/** The selected target the tweak controls act on — a structural subset of the
 *  preview's `TargetInfo` (path + role + measured box). */
export interface TweakTarget {
  loc: string
  tag: string
  sourceHash: string
  sourceClassTokens: string[]
  originalSourceClassTokens?: string[]
  editable: boolean
  templateWide: boolean
  component?: "link" | "part"
  label: string
  path: string
  classAnchor: ClassAnchorVerdict
  role?: string | null
  gapAxes?: ("gap-x" | "gap-y")[]
  metrics?: ToolbarMetrics
  /** A formatted text: its size and line height stand on its words, inside the tag. */
  rich?: boolean
}

/** Parse a computed px length (`"72px"`, `"normal"`, `""`) to rem, 0 when not a
 *  number. Used only to pick the on-scale step to nudge *from*. */
function computedPxToRem(value: string | undefined): number {
  const n = Number.parseFloat(value ?? "")
  return Number.isFinite(n) ? n / 16 : 0
}

/** Current on-scale spacing suffix for an axis, derived from the measured box. */
function measuredSuffix(
  axis: SideAxis,
  metrics: ToolbarMetrics
): string {
  const rem = computedPxToRem(metricForAxis(axis, metrics))
  return String(rem * 4)
}

/** `px` display string for an on-token suffix (`"2"` → `"8"`), matching the
 *  measured-metric format the toolbar shows for un-nudged sides. */
function suffixToDisplay(suffix: string): string {
  // Sign-aware: a negative-margin suffix (`"-4"`) must display as −16px, not the
  // literal "-4". `spacingSuffixToRem` returns null for a signed suffix, so
  // reading it unsigned here silently mis-shows (and a blur would then re-commit
  // −4px). `signedSpacingSuffixToRem` keeps the round-trip stable.
  const rem = signedSpacingSuffixToRem(suffix)
  return rem === null ? suffix : String(Math.round(rem * 16 * 10) / 10)
}

/** The canvas that shows `loc`, or without one the canvas in use. */
export function canvasFrame(loc?: string): HTMLIFrameElement | undefined {
  return Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe")).find((frame) => {
    const bridge = currentSimBridge(frame.contentWindow)
    return bridge?.current() && (!loc || bridge.targets.some((target) => target.loc === loc))
  })
}

/** Resolve fluid design tokens in the canvas's own viewport and theme. */
export function previewSpacingRem(suffix: string, loc: string): number {
  const fallback = signedSpacingSuffixToRem(suffix) ?? 0
  if (!["stack", "section"].includes(suffix)) return fallback
  const frame = canvasFrame(loc)
  const doc = frame?.contentDocument
  const win = frame?.contentWindow
  if (!doc?.body || !win) return fallback
  // Whole names: Tailwind keeps a theme variable only where it reads its name in a file.
  const token = suffix === "stack" ? "--spacing-stack" : "--spacing-section"
  // An undefined var() computes padding to 0px, which is finite but not a token.
  if (!win.getComputedStyle(doc.documentElement).getPropertyValue(token).trim()) return fallback
  const probe = doc.createElement("div")
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;padding-top:var(${token});`
  doc.body.append(probe)
  const px = Number.parseFloat(win.getComputedStyle(probe).paddingTop)
  probe.remove()
  return Number.isFinite(px) ? px / 16 : fallback
}

/** The site's corner as the canvas measures it, in rem. */
function siteCornerRem(loc: string): number {
  const frame = canvasFrame(loc)
  const surface = frame?.contentDocument?.querySelector("[data-block-preview-root]")
  const probe = frame?.contentDocument?.createElement("div")
  if (!surface || !probe) return 0
  probe.style.borderRadius = "var(--radius)"
  surface.append(probe)
  const rem = computedPxToRem(frame!.contentWindow!.getComputedStyle(probe).borderTopLeftRadius)
  probe.remove()
  return rem
}

const SIDE_PROPERTIES = { ...cornerProperties, ...borderProperties, pt: "padding-top", pr: "padding-right", pb: "padding-bottom", pl: "padding-left", mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left", gap: "gap", "gap-x": "column-gap", "gap-y": "row-gap" } as const
function cornerValues(target: TweakTarget, scope: TweakScope) {
  const frame = canvasFrame(target.loc)
  const element = frame?.contentDocument ? elementsOf(frame.contentDocument, target)[0] : undefined
  const style = element && frame?.contentWindow?.getComputedStyle(element)
  const baseline = element && cornerBaselines.get(element)
  const values: Partial<Record<CornerAxis, number>> = {}
  for (const axis of CORNER_AXES) {
    const token = findExpectedSpacingUtility(target.sourceClassTokens, axis, scope)
    const suffix = token && scopedSpacingSuffix(token, axis, scope)
    const property = cornerProperties[axis]
    values[axis] = suffix ? Number(suffix) / 4 : computedPxToRem(baseline?.get(property) ?? style?.getPropertyValue(property))
  }
  return values
}

function baselineValues(target: TweakTarget, scope: TweakScope) {
  const current = Object.fromEntries(Object.keys(SIDE_PROPERTIES).filter((axis) => !isCorner(axis)).map((axis) => [axis, computedPxToRem(metricForAxis(axis as SideAxis | BorderAxis, target.metrics!))]))
  Object.assign(current, cornerValues(target, scope))
  const frame = canvasFrame(target.loc)
  const doc = frame?.contentDocument
  const win = frame?.contentWindow
  const element = doc ? elementsOf(doc, target)[0] : undefined
  if (!target.originalSourceClassTokens || !element || !win) return { baselineValues: current }
  const classes = element.getAttribute("class")
  const inline = element.getAttribute("style")
  try {
    for (const token of target.sourceClassTokens) if (!target.originalSourceClassTokens.includes(token)) element.classList.remove(token)
    for (const token of target.originalSourceClassTokens) if (!target.sourceClassTokens.includes(token)) element.classList.add(token)
    for (const property of Object.values(SIDE_PROPERTIES)) element.style.removeProperty(property)
    const style = win.getComputedStyle(element)
    const sourceValues = Object.fromEntries(Object.entries(SIDE_PROPERTIES).map(([axis, property]) => [axis, computedPxToRem(style.getPropertyValue(property))]))
    // Judge the original by what it was: the same two tests as the canvas
    // (computedStyleMap keyword, else the class), with the original classes on.
    const keywords = element.computedStyleMap?.()
    const sourceAutoMargins = MARGIN_AXES.filter((axis) => {
      const side = MARGIN_SIDES[axis]
      return keywords
        ? keywords.get(`margin-${side}`)?.toString() === "auto"
        : hasUnambiguousAutoMargin(target.originalSourceClassTokens!, axis, scope)
    })
    return { baselineValues: current, sourceValues, sourceAutoMargins }
  } finally {
    if (classes === null) element.removeAttribute("class"); else element.setAttribute("class", classes)
    if (inline === null) element.removeAttribute("style"); else element.setAttribute("style", inline)
  }
}

const MARGIN_SIDES = { mt: "top", mr: "right", mb: "bottom", ml: "left" } as const

/** The margin axes that show "auto" now: the same test the toolbar uses. */
function autoMarginAxes(target: TweakTarget, scope: TweakScope) {
  const metrics = target.metrics!
  return MARGIN_AXES.filter((axis) => {
    const side = MARGIN_SIDES[axis]
    return metricForAxis(axis, metrics) === "auto" ||
      (metrics.autoMargins === undefined
        ? hasUnambiguousAutoMargin(target.sourceClassTokens, axis, scope)
        : metrics.autoMargins.includes(side))
  })
}

type CellAxis = Exclude<ToolbarSpacingAxis, ThemeAxis | ColourAxis | LineAxis | PictureAxis | RichTextAxis | typeof SITE_CORNER>

export interface TextCell {
  shown: string
  /** The number in this screen's own class or unsaved edit, else null. */
  own: string | null
}

/** Without an own class the cell shows what the canvas measures: over a fixed
 *  line height a new font size gives a new ratio. */
function textCell(axis: TextAxis | RichTextAxis, target: TweakTarget, scope: TweakScope, edit?: AxisEdit): TextCell {
  const token = findExpectedSpacingUtility(target.sourceClassTokens, axis, scope)
  const own = edit
    ? edit.remove ? null : edit.suffix
    : token && scopedSpacingSuffix(token, axis, scope)
  const size = Number.parseFloat(target.metrics?.fontSize ?? "")
  const measured = plainText(axis) === "text"
    ? Math.round(size * 10) / 10
    : Math.round((Number.parseFloat(target.metrics?.lineHeight ?? "") / size) * 1000) / 1000
  return { own, shown: own ?? (Number.isFinite(measured) ? String(measured) : "") }
}

/** The four padding-side axes tied together by the padding link toggle. */
const PADDING_AXES: readonly SideAxis[] = ["pt", "pr", "pb", "pl"]
/** The four margin-side axes tied together by the margin link toggle. */
const MARGIN_AXES = ["mt", "mr", "mb", "ml"] as const

/** Which tone (if any) an axis belongs to for linked stepping. Gap is its own
 *  control and never participates in a link. */
function toneAxes(
  axis: SideAxis
): readonly SideAxis[] | null {
  if ((PADDING_AXES as readonly SideAxis[]).includes(axis)) {
    return PADDING_AXES
  }
  if ((MARGIN_AXES as readonly SideAxis[]).includes(axis)) {
    return MARGIN_AXES
  }
  return null
}

export interface UseBlockTweak {
  capabilities: ToolbarCapabilities
  busy: boolean
  /** Optimistic per-axis display overrides for the current target (from the
   *  unsaved batch), shown in place of the measured value. */
  values: Partial<Record<ToolbarSpacingAxis, string>>
  text: Record<TextAxis, TextCell> | null
  /** Whether this part has the site's corner on this screen size. */
  siteCorner: boolean
  /** Whether this part has a border on this screen size, and whether its widths can change. */
  border: { shown: boolean; locked: boolean }
  onSiteCorner: () => void
  onSpacingStep: (axis: CellAxis, direction: "up" | "down") => void
  /** Commit a custom px value, supplied as px / 16 in rem; a text axis takes
   *  the number itself (px, or a ratio). Same linked
   *  routing as `onSpacingStep`: in linked mode a typed value on any linkable
   *  side sets the linked sides of that tone. Gap is exempt. */
  onSpacingSet: (axis: CellAxis, remValue: number) => void
  /** A spacing field reports whether it holds a typed value that is valid, would
   *  change something and is not committed yet. It only enables Save early. */
  onTypedPending: (axis: CellAxis, pending: boolean) => void
  onTypographyStep: (
    property: ToolbarTypographyProperty,
    direction: "up" | "down"
  ) => void
}

export function useBlockTweak({
  target,
  onPreview,
  linked = UNLINKED,
  cornersLinked = false,
  bordersLinked = false,
}: {
  target: TweakTarget | null
  /** Reflect a spacing nudge instantly as an inline style in the preview iframe
   *  (dev/edit-time only, never persisted). */
  onPreview: (
    axis: PreviewAxis,
    valueRem: number,
    loc: string,
    scope: TweakScope
  ) => void
  /** Per-tone link toggles. When `padding` is on, a step/set on any padding
   *  side moves all four padding sides together; same for `margin`. Gap is
   *  independent and never linked. */
  cornersLinked?: boolean
  bordersLinked?: boolean
  linked?: LinkedTones
}): UseBlockTweak {
  const store = useVisualTweak()

  function pendingTarget(current: TweakTarget) {
    return {
      loc: current.loc,
      tag: current.tag,
      sourceHash: current.sourceHash,
      sourceClassTokens: current.sourceClassTokens,
      ...(current.originalSourceClassTokens ? { originalSourceClassTokens: current.originalSourceClassTokens } : {}),
      editable: current.editable,
      templateWide: current.templateWide,
      ...(current.component ? { component: current.component } : {}),
      label: current.label,
      path: current.path,
    }
  }

  /** The linked tone's axis set for `axis`, or null when the axis is not part
   *  of a currently-linked tone (unlinked, or the axis is gap). */
  function linkedAxesFor(axis: SideAxis) {
    const axes = toneAxes(axis)
    if (!axes) return null
    const mode = axes === PADDING_AXES ? linked.padding : linked.margin
    if (mode === "all") return axes
    if (mode === "x" && (axis.endsWith("l") || axis.endsWith("r"))) {
      return axes.filter((side) => side.endsWith("l") || side.endsWith("r"))
    }
    if (mode === "y" && (axis.endsWith("t") || axis.endsWith("b"))) {
      return axes.filter((side) => side.endsWith("t") || side.endsWith("b"))
    }
    return null
  }

  const forPath = store.edits[target?.loc ?? ""] ?? {}
  const siteEdit = forPath[SITE_CORNER]
  const siteCorner = siteEdit ? !siteEdit.remove
    : !!target && findExpectedSpacingUtility(target.sourceClassTokens, SITE_CORNER, store.scope) !== null
  /** The px that a corner cell shows. */
  function shownCorner(axis: CornerAxis, measured: ReturnType<typeof cornerValues>) {
    const rem = (siteCorner ? siteEdit : forPath[axis])?.valueRem ?? measured[axis] ?? 0
    return Math.round(rem * 160) / 10
  }

  /** The site's corner, or four numbers, in place of the other. */
  function setCorners(values: Record<CornerAxis, number> | null) {
    if (!target?.metrics) return
    const site = siteCornerRem(target.loc)
    // Each of the four corners has a measured value of its own; the last number is that of the site's corner.
    const common = { ...baselineValues(target, store.scope), baselineValueRem: site, target: pendingTarget(target) }
    const row = (axis: CornerAxis | typeof SITE_CORNER, suffix: string | null, valueRem: number) =>
      ({ path: target.loc, axis, edit: { ...common, suffix: suffix ?? "", valueRem, ...(suffix === null ? { remove: true } : {}) } })
    store.setRows(store.scope, [
      row(SITE_CORNER, values ? null : "lg", site),
      ...CORNER_AXES.map((axis) => row(axis, values && String(values[axis] * 4), values?.[axis] ?? 0)),
    ])
  }

  function setCorner(axis: CornerAxis, valueRem: number) {
    if (!target?.metrics || valueRem < 0 || !Number.isSafeInteger(valueRem * 16)) return
    if (siteCorner) {
      const measured = cornerValues(target, store.scope)
      return setCorners(Object.fromEntries(CORNER_AXES.map((corner) =>
        [corner, cornersLinked || corner === axis ? valueRem : Math.round(shownCorner(corner, measured)) / 16])) as Record<CornerAxis, number>)
    }
    store.setEdits(target.loc, cornersLinked ? CORNER_AXES : [axis], {
      suffix: String(valueRem * 4), valueRem,
      ...baselineValues(target, store.scope),
      target: pendingTarget(target),
    })
  }

  /** The px that a border cell shows. A browser draws 1px a little thinner on some screens. */
  function shownBorder(axis: BorderAxis) {
    const edit = forPath[axis]
    return Math.round(edit && !edit.remove ? edit.valueRem * 16 : computedPxToRem(metricForAxis(axis, target!.metrics!)) * 16)
  }
  const borderClasses = target?.sourceClassTokens ?? []
  const conditional = store.targets.find(({ loc }) => loc === target?.loc)?.conditionalClassTokens ?? []
  const line = store.colourEdits[target?.loc ?? ""]?.["border-style"]
  const border = {
    shown: !!target?.metrics && !(line ? line.suffix === "none" : borderClasses.includes("border-none")) && BORDER_AXES.some((axis) => shownBorder(axis) > 0 || forPath[axis] || findExpectedSpacingUtility(borderClasses, axis, store.scope)),
    // A width of the editor would also draw over a class for the pointer, for dark mode or behind a condition.
    locked: !!target?.metrics?.border?.locked || BORDER_AXES.some((axis) =>
      unsafeSpacingOverride(borderClasses, axis, store.scope) || conditional.some((token) => givesBorder(token, axis))),
  }

  function setBorder(axis: BorderAxis, px: number) {
    if (!target?.metrics || border.locked || px < 0 || !Number.isSafeInteger(px)) return
    const axes = bordersLinked ? BORDER_AXES : [axis]
    const valueRem = px / 16
    for (const side of axes) onPreview(side, valueRem, target.loc, store.scope)
    store.setEdits(target.loc, axes, {
      suffix: String(px / 4), valueRem,
      ...baselineValues(target, store.scope),
      target: pendingTarget(target),
    })
  }

  const textAxis = (axis: TextAxis) => target?.rich ? `rich:${axis}` as const : axis
  const readText = (axis: TextAxis) => textCell(textAxis(axis), target!, store.scope, forPath[textAxis(axis)])
  const text = target && { text: readText("text"), leading: readText("leading") }

  function setText(cell: TextAxis, value: number | null) {
    const suffix = value === null ? null : textSuffix(cell, value)
    if (!target || !suffix || suffix === text?.[cell].own) return
    const axis = textAxis(cell)
    const valueRem = Number(suffix)
    onPreview(axis, valueRem, target.loc, store.scope)
    store.setEdit(target.loc, axis, { suffix, valueRem, target: pendingTarget(target) })
  }

  function onSpacingStep(axis: CellAxis, direction: "up" | "down") {
    if (axis === "text" || axis === "leading") return setText(axis, nextTextStep(axis, Number(text?.[axis].shown), direction))
    if (!target?.metrics || (axis.startsWith("gap") && !target.gapAxes?.includes(axis as "gap-x" | "gap-y"))) return
    if (isCorner(axis)) {
      const current = shownCorner(axis, cornerValues(target, store.scope)) / 16
      const next = nextSignedSuffix(String(current * 4), direction, false)
      if (next) setCorner(axis, Number(next) / 4)
      return
    }
    if (isBorder(axis)) return setBorder(axis, shownBorder(axis) + (direction === "up" ? 1 : -1))
    const path = target.loc
    // Only margins may step past 0 into the negative ramp (ADR-0030 addendum:
    // Tailwind has no negative padding/gap). The sign is plumbed here, at the
    // boundary — the scale ramp stays unsigned.
    const allowNegative = canAxisGoNegative(axis)
    const axes = linkedAxesFor(axis)
    // Linked path: the four sides of one tone (padding OR margin) step together.
    // The clicked axis anchors the current suffix so the step is deterministic
    // regardless of which corner the designer touched.
    if (axes) {
      const current =
        store.edits[path]?.[axis]
          ? String(store.edits[path][axis]!.valueRem * 4)
          : measuredSuffix(axis, target.metrics)
      const suffix = nextSignedSuffix(current, direction, allowNegative)
      if (!suffix) return
      const valueRem = previewSpacingRem(suffix, target.loc)
      for (const a of axes) onPreview(a, valueRem, target.loc, store.scope)
      store.setEdits(path, axes, {
        suffix,
        valueRem,
        ...baselineValues(target, store.scope),
        baselineValueRem: computedPxToRem(metricForAxis(axis, target.metrics)),
        autoMargins: autoMarginAxes(target, store.scope),
        target: pendingTarget(target),
      })
      return
    }
    const current =
      store.edits[path]?.[axis]
        ? String(store.edits[path][axis]!.valueRem * 4)
        : measuredSuffix(axis, target.metrics)
    const suffix = nextSignedSuffix(current, direction, allowNegative)
    if (!suffix) return // at the edge of the scale — no-op
    const valueRem = previewSpacingRem(suffix, target.loc)
    // 1. Instant, persistent inline preview (no reload wipes it — no write here).
    onPreview(axis, valueRem, target.loc, store.scope)
    // 2. Accumulate in the client batch; Save flushes it later in one write.
    store.setEdit(path, axis, {
      suffix,
      valueRem,
      ...baselineValues(target, store.scope),
      baselineValueRem: computedPxToRem(metricForAxis(axis, target.metrics)),
      autoMargins: autoMarginAxes(target, store.scope),
      target: pendingTarget(target),
    })
  }

  function onSpacingSet(axis: CellAxis, remValue: number) {
    if (!target?.metrics || (axis.startsWith("gap") && !target.gapAxes?.includes(axis as "gap-x" | "gap-y"))) return
    if (!Number.isFinite(remValue)) return
    if (axis === "text" || axis === "leading") return setText(axis, remValue)
    if (isCorner(axis)) return setCorner(axis, remValue)
    if (isBorder(axis)) return setBorder(axis, remValue * 16)
    // Negative typed values are accepted on margin axes only; padding clamps by
    // rejecting them (the SideInput reverts its draft to the last good value).
    const allowNegative = canAxisGoNegative(axis)
    if (remValue < 0 && !allowNegative) return
    const path = target.loc
    const negative = remValue < 0
    const magnitude = String(Number((Math.abs(remValue) * 4).toFixed(4)))
    const suffix = negative ? `-${magnitude}` : magnitude
    const snappedRem = signedSpacingSuffixToRem(suffix) ?? remValue
    const axes = linkedAxesFor(axis)
    if (axes) {
      for (const a of axes) onPreview(a, snappedRem, target.loc, store.scope)
      store.setEdits(path, axes, {
        suffix,
        valueRem: snappedRem,
        ...baselineValues(target, store.scope),
        baselineValueRem: computedPxToRem(metricForAxis(axis, target.metrics)),
        autoMargins: autoMarginAxes(target, store.scope),
        target: pendingTarget(target),
      })
      return
    }
    onPreview(axis, snappedRem, target.loc, store.scope)
    store.setEdit(path, axis, {
      suffix,
      valueRem: snappedRem,
      ...baselineValues(target, store.scope),
      baselineValueRem: computedPxToRem(metricForAxis(axis, target.metrics)),
      autoMargins: autoMarginAxes(target, store.scope),
      target: pendingTarget(target),
    })
  }

  function onTypographyStep(
    property: ToolbarTypographyProperty,
    direction: "up" | "down"
  ) {
    if (
      !target?.role ||
      !target.metrics ||
      !(TYPOGRAPHY_ROLES as readonly string[]).includes(target.role)
    )
      return
    const role = target.role as TypographyRole
    const initialValue = store.typographyTokens[role]?.[property]
    if (!initialValue) return
    store.stepTypography({
      role,
      property,
      initialValue,
      delta:
        (direction === "up" ? 1 : -1) *
        (property === "font-size"
          ? 1
          : property === "line-height"
            ? 0.05
            : 0.005),
      rootFontSizePx: Number.parseFloat(target.metrics.rootFontSize ?? ""),
      computedLetterSpacing: target.metrics.letterSpacing,
      fontSizePx: Number.parseFloat(target.metrics.fontSize),
    })
  }

  const spacingEditable = Boolean(target?.editable)
  const capabilities: ToolbarCapabilities = {
    spacing: spacingEditable,
    gapAxes: spacingEditable ? target?.gapAxes ?? [] : [],
    typography: Boolean(target?.role),
    role: target?.role ?? null,
    spacingScope: target?.templateWide ? "All repeated instances" : null,
    spacingDisabledReason: target?.editable
      ? undefined
      : "This element's className is dynamic and cannot be edited safely.",
  }

  const values: Partial<Record<ToolbarSpacingAxis, string>> = {}
  if (target) {
    const corners = cornerValues(target, store.scope)
    for (const axis of CORNER_AXES) values[axis] = String(shownCorner(axis, corners))
    if (target.metrics) for (const axis of BORDER_AXES) values[axis] = String(shownBorder(axis))
  }
  if (target && target.metrics?.autoMargins === undefined) {
    for (const axis of MARGIN_AXES) {
      if (hasUnambiguousAutoMargin(target.sourceClassTokens, axis, store.scope)) {
        values[axis] = "auto"
      }
    }
  }
  for (const [axis, edit] of Object.entries(forPath)) {
    if (edit && !isText(axis) && !isLook(axis) && !isCorner(axis) && !isBorder(axis) && axis !== SITE_CORNER) {
      const a = axis as ToolbarSpacingAxis
      values[a] = suffixToDisplay(edit.suffix)
      if (["stack", "section"].includes(edit.suffix)) {
        // Named section is fluid: once preview applies it, use its resolved measurement.
        values[a] = String(Math.round(edit.valueRem * 160) / 10)
      }
    }
  }

  return {
    capabilities,
    busy: store.saving,
    values,
    text,
    siteCorner,
    border,
    onSiteCorner: () => { if (!siteCorner) setCorners(null) },
    onSpacingStep,
    onSpacingSet,
    onTypedPending: store.setTypedPending,
    onTypographyStep,
  }
}
