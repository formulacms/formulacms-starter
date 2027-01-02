"use client"

import { BORDER_AXES } from "@/lib/blocks/visual-tweak/map-target"
import { givesBorder, spacingScopeAtWidth, type SpacingScreenSizes } from "@/lib/blocks/visual-tweak/responsive-spacing"
import { borderProperties, isBorder, isRich } from "@/lib/blocks/visual-tweak/spacing-operation"
import { CLOSED_PART } from "./block-preview-frame"
import { proseOf, UNSEEN } from "./colour-rows"
import { gapAxesForElement } from "./gap-layout"
import { drawnBy, isSameTag, MARK, targetOn, elementsOf } from "./part-element"
import {
  currentSimBridge,
  postSimMessage,
  simMessageMatches,
} from "./sim-frame-bridge"

import { useEffect, useLayoutEffect, useRef } from "react"
import { type TargetEntry } from "@/lib/blocks/flatten-content"
import { roleFromClassName } from "@/lib/blocks/visual-tweak/capabilities"
import { classAnchorVerdict } from "@/lib/blocks/visual-tweak/class-anchor"
import { humanize } from "@/lib/humanize"
import type { ToolbarMetrics } from "./block-tweak-toolbar-types"
import type { TweakTargetMetadata } from "./tweak-target"

/**
 * Client-only targeting resolver, rendered *inside* the `?bare=1` preview
 * iframe (sibling to `SimSizeReporter`). It reads the already-rendered DOM and
 * maps the element under the cursor back to its content field using the existing
 * dev-only source stamp and simulator field adapters. It never touches the server-rendered
 * block path (the locked boundary: only the block renderers are Server
 * Components; all targeting is client-side here).
 *
 * It reports the resolved target up to the parent simulator via the existing
 * `formulacms-sim` postMessage channel; the parent draws the highlight + tooltip
 * and owns selection. Rects are in *iframe* viewport coordinates — the parent
 * scales them by the same factor it scales the iframe.
 */

type TargetRect = { left: number; top: number; width: number; height: number }
/** Everything the parent needs to draw the highlight and fill the inspector,
 *  read from one layout pass. */
type TargetBox = { rect: TargetRect; metrics: ToolbarMetrics }

type Part = {
  el: HTMLElement
  target: TweakTargetMetadata
  path: string
  /** One place in the source: all rows of a list have the same key. */
  key: string
  /** The field that this part shows. */
  content?: TargetEntry
  /** On a link or a button round one text: the element with its words. */
  words?: HTMLElement
}

const FIELD = "[data-tweak-path],[data-sim-field]"
const INPUT = "input,textarea,select", CHOICE = "input[type=radio],input[type=checkbox]"
/** A box that lies unseen over its words, which the page draws in its place. */
const isUnseenBox = (el: Element) => el.matches(CHOICE) && window.getComputedStyle(el).opacity === "0"
const fieldPath = (el: HTMLElement) => el.dataset.tweakPath ?? el.dataset.simField
const visible = (el: Element) => el.getClientRects().length > 0

/** The control that opens the closed part of the block at this place; never a link or a button that sends a form. */
function closedControl(at: Element) {
  const control = at.closest<HTMLElement>("a,button,summary,[role=tab],[aria-expanded]")
  const sends = control instanceof HTMLButtonElement && control.form && control.type !== "button"
  return control?.matches(CLOSED_PART) && !control.closest("a") && !sends ? control : null
}

/** A background or a border of its own. */
function hasFace(el: Element) {
  const style = window.getComputedStyle(el)
  return !/^(?:|transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor) ||
    !/^(?:|none)$/.test(style.backgroundImage) ||
    ["Top", "Right", "Bottom", "Left"].some((side) => Number.parseFloat(style[`border${side}Width` as "borderTopWidth"]) > 0)
}
const isPainted = (el: Element) => hasFace(el) ||
  (["borderTopLeftRadius", "borderBottomRightRadius"] as const).some((corner) => Number.parseFloat(window.getComputedStyle(el)[corner]) > 0)

function wordsIn(el: Element) {
  const words: string[] = []
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) if (!texts.currentNode.parentElement?.closest("style,script,svg")) words.push(texts.currentNode.nodeValue ?? "")
  return words.join(" ").replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+/u, "").trim()
}

/** What is certain from the drawn element; every other box is a container. */
function boxLabel(el: Element) {
  const words = wordsIn(el)
  const inside = [...el.children]
  const { width, height } = el.getBoundingClientRect()
  if (!words && !inside.length && Math.min(width, height) <= 1 && hasFace(el)) return { label: "Divider" }
  if (!words && inside.length === 1 && inside[0].localName === "svg" && hasFace(el)) return { label: "Icon box" }
  if (inside.length > 1 && inside.every((child) => child.matches("a,button") && hasFace(child))) return { label: "Button group" }
  const first = words.split(" ").slice(0, 4).join(" ")
  return { label: "Container", words: first.length < words.length ? `${first.replace(/[^\p{L}\p{N}]+$/u, "")}…` : first }
}

function roundedMetric(value: number): number {
  return Math.round(value * 10) / 10
}

/** The design-system typography role an element carries (`text-display` →
 *  `"display"`), or `null` — lets the parent decide whether the token-edit
 *  (typography) controls are available for this target. */
function elementRole(el: Element): string | null {
  return roleFromClassName(el.getAttribute("class") ?? "")
}

/** Whether a list draws a line on its cards at some screen size, on a side where the card has no width of its own at that size. */
function dividesAt(list: Element, el: Element, sizes: SpacingScreenSizes = {}) {
  const sides = (token: string) => /divide-x/.test(token) ? ["border-r", ...(/divide-x-reverse/.test(list.className) ? ["border-l"] as const : [])] as const
    : ["border-b", ...(/divide-y-reverse/.test(list.className) ? ["border-t"] as const : [])] as const
  return [...list.classList].filter((token) => /divide-[xy](?!-(?:0|reverse)\b)/.test(token)).some((token) => [0, ...Object.values(sizes)].some((width) =>
    sides(token).some((axis) => givesBorder(token.replace("divide-", "border-"), axis, width, sizes) && ![...el.classList].some((own) => givesBorder(own, axis, width, sizes)))))
}

/** `divide-x` and `divide-y` of a list draw a line on its children: it belongs to the list, not to their border. */
function measureBorder(el: Element, sizes?: SpacingScreenSizes) {
  const list = /(?:^|[\s:])!?divide-[xy]/.test(el.parentElement?.getAttribute("class") ?? "") ? el.parentElement : null
  const read = (part: Element) => {
    const style = window.getComputedStyle(part)
    const lines = BORDER_AXES.filter((axis) => list && Number.parseFloat(style.getPropertyValue(borderProperties[axis])) > 0 &&
      ![...part.classList].some((token) => givesBorder(token, axis, window.innerWidth / 16, sizes)))
    return { style, lines }
  }
  const { style, lines } = read(el)
  const [top, right, bottom, left] = BORDER_AXES.map((axis) => {
    const property = borderProperties[axis]
    return /^(?:none|hidden)$/.test(style.getPropertyValue(property.replace("width", "style"))) || UNSEEN.test(style.getPropertyValue(property.replace("width", "color"))) || lines.includes(axis) ? "0px" : style.getPropertyValue(property)
  })
  // All the cards of a list share their classes, also the last one, which has no line.
  const cards = [...(list?.children ?? [])].filter((part) => isSameTag(part, el))
  const locked = cards.some((part) => read(part).lines.length > 0)
  // A colour and None are for all screen sizes, a width is for one.
  return { top, right, bottom, left, locked, divided: locked || cards.some((part) => part !== list!.lastElementChild && dividesAt(list!, part, sizes)) }
}

/** One layout read per measurement: the highlight rect and the inspector's box
 *  metrics both come out of the same `getBoundingClientRect()` call, so a hover,
 *  a select and a post-nudge re-measure each cost a single forced layout. */
function measureTarget(el: Element, sizes?: SpacingScreenSizes): TargetBox {
  const r = el.getBoundingClientRect()
  const style = window.getComputedStyle(el)
  const element = el as Element & { computedStyleMap?(): { get(property: string): { toString(): string } | undefined } }
  const computed = element.computedStyleMap?.()
  return {
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    metrics: {
      size: {
        width: roundedMetric(r.width),
        height: roundedMetric(r.height),
      },
      padding: {
        top: style.paddingTop,
        right: style.paddingRight,
        bottom: style.paddingBottom,
        left: style.paddingLeft,
      },
      margin: {
        top: style.marginTop,
        right: style.marginRight,
        bottom: style.marginBottom,
        left: style.marginLeft,
      },
      border: measureBorder(el, sizes),
      autoMargins: computed && ["top", "right", "bottom", "left"].filter((side) =>
        computed.get(`margin-${side}`)?.toString() === "auto"
      ),
      gap: style.gap,
      columnGap: style.columnGap,
      rowGap: style.rowGap,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      rootFontSize: window.getComputedStyle(document.documentElement).fontSize,
    },
  }
}

/** Inline-style property for a spacing axis — the optimistic preview writes this
 *  directly on the selected element (dev/edit-time only, never persisted; the
 *  clean-CSS source bar is untouched). Tailwind JIT wouldn't have a
 *  runtime-injected class compiled, so we set the resolved style, not a class. */
const AXIS_STYLE_PROP: Record<string, string> = {
  pt: "paddingTop",
  pr: "paddingRight",
  pb: "paddingBottom",
  pl: "paddingLeft",
  mt: "marginTop",
  mr: "marginRight",
  mb: "marginBottom",
  ml: "marginLeft",
  "border-t": "borderTopWidth",
  "border-r": "borderRightWidth",
  "border-b": "borderBottomWidth",
  "border-l": "borderLeftWidth",
  gap: "gap",
  "gap-x": "columnGap",
  "gap-y": "rowGap",
  text: "fontSize",
  leading: "lineHeight",
}
/** The unit of the saved class: spacing in rem, a font size in px, a line height none. */
const AXIS_UNIT: Record<string, string> = { text: "px", leading: "" }
/** The words of a formatted text are drawn anew when it opens for typing, so its draft is a rule and no inline
 *  style. In the first layer an `!important` wins over a saved class with one. */
const richRules = new Map<string, string>()
let richStyle: HTMLStyleElement | undefined
function drawRichRules() {
  richStyle ??= document.createElement("style")
  richStyle.textContent = `@layer theme { ${[...richRules.values()].join(" ")} }`
  if (richRules.size) document.head.append(richStyle)
  else richStyle.remove()
}

/** Every optimistic inline style this layer has applied (element → CSS props),
 *  so the batch reconcile can clear the previous batch before applying the next
 *  one — making reconcile idempotent. That's what lets undo/redo (which re-post
 *  a *reduced* batch) actually remove the styles they dropped, instead of leaving
 *  a stale value behind. Module-scoped: a real iframe reload re-evaluates the
 *  module and starts clean; detached nodes left after a Fast Refresh are harmless
 *  (removeProperty is a no-op on them, and the reconcile re-resolves by path). */
const appliedStyles = new Map<HTMLElement, Set<string>>()
const removedClassTokens = new Map<HTMLElement, Set<string>>()

/** Kebab-case CSS property for a spacing axis (`"pt"` → `"padding-top"`). */
function axisCssProp(axis: string): string | undefined {
  const prop = AXIS_STYLE_PROP[axis]
  return prop?.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

/** Apply one optimistic spacing value as a dev-only inline style. Shared by the
 *  live nudge preview and the post-reload batch reconcile so both write the same
 *  CSS property from the same axis map. Returns false when the axis is unknown. */
function setAxisStyle(
  el: HTMLElement,
  axis: string,
  valueRem: number
): boolean {
  const name = axis.replace("rich:", "")
  const cssProp = axisCssProp(name)
  if (!cssProp) return false
  if (isRich(axis)) {
    const { tweakLoc } = el.dataset
    richRules.set(`${axis} ${tweakLoc}`, `[data-tweak-loc=${JSON.stringify(tweakLoc)}] > .prose { ${cssProp}: ${valueRem}${AXIS_UNIT[name]} !important; }`)
    drawRichRules()
    return true
  }
  el.style.setProperty(cssProp, isBorder(axis) ? `${valueRem * 16}px` : `${valueRem}${AXIS_UNIT[axis] ?? "rem"}`)
  const props = appliedStyles.get(el) ?? new Set<string>()
  props.add(cssProp)
  appliedStyles.set(el, props)
  return true
}

/** Remove every optimistic inline style this layer has applied and forget them,
 *  so the next reconcile starts from the committed render. Called at the top of a
 *  batch reconcile so re-posting a reduced batch (undo/redo) drops stale styles. */
function clearAppliedStyles(): void {
  for (const [el, props] of appliedStyles) {
    for (const prop of props) el.style.removeProperty(prop)
  }
  appliedStyles.clear()
  richRules.clear()
  drawRichRules()
  for (const [el, tokens] of removedClassTokens)
    for (const token of tokens) el.classList.add(token)
  removedClassTokens.clear()
}

export function BlockTargetLayer({
  entries,
  targets,
  onSelectionChange,
  typographyRevision,
  screenSizes,
}: {
  entries: TargetEntry[]
  targets: TweakTargetMetadata[]
  onSelectionChange?(selected: boolean): void
  typographyRevision?: string
  screenSizes?: SpacingScreenSizes
}) {
  const latest = useRef({ entries, targets, onSelectionChange, screenSizes })
  const revalidate = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    latest.current = { entries, targets, onSelectionChange, screenSizes }
  }, [entries, targets, onSelectionChange, screenSizes])
  const lastPath = useRef<string | null>(null)
  const selectedPath = useRef<string | null>(null)
  const selectedEl = useRef<Element | null>(null)
  useEffect(() => {
    let live = true
    let refreshRaf = 0
    function targetFor(loc: string) {
      return latest.current.targets.find((target) => target.loc === loc)
    }
    function canonicalPath(path: string) {
      return path.replace(/\[(\d+)\]/g, ".$1")
    }
    const genericPath = (path: string) => canonicalPath(path).replace(/\.\d+(?=\.|$)/g, "[]")
    function entryFor(path: string) {
      return latest.current.entries.find(
        (entry) => canonicalPath(entry.path) === canonicalPath(path)
      )
    }
    function post(message: Record<string, unknown>) {
      postSimMessage(message)
    }

    /** The tag that an element shows. A part without an element that takes its classes has nothing to change. */
    function targetOf(el: HTMLElement) {
      const own = targetOn(el, latest.current.targets)
      const target = own ?? targetFor(el.dataset.tweakLoc ?? "")
      return own || !target ? target : { ...target, editable: false }
    }
    function locElement(el: Element | null): HTMLElement | null {
      const located = el?.closest<HTMLElement>(MARK) ?? null
      const own = located && targetOn(located, latest.current.targets)
      if (located && own?.component === "part") return located.isConnected ? located : null
      const target = located?.dataset.tweakLoc
        ? targetFor(located.dataset.tweakLoc)
        : undefined
      // The classes of this part go to another element, which is the part.
      if (located && target?.component === "part" && elementsOf(document, target).length) return locElement(located.parentElement)
      // One tag that is drawn on two elements is no part: what stands round it is.
      if (located && !located.dataset.tweakLoc) return locElement(located.parentElement)
      if (located && target?.component) {
        const drawn = drawnBy(located, target.loc)
        if (drawn && [...document.querySelectorAll<HTMLElement>("[data-tweak-loc]")].some((other) => {
          const by = other !== located && other.dataset.tweakLoc === target.loc && drawnBy(other, target.loc)
          return by && (by === drawn || by === drawn.alternate)
        })) return locElement(located.parentElement)
      }
      return target && located?.isConnected && located.dataset.tweakSource === target.sourceHash
        ? located
        : null
    }

    function elementsForLoc(loc: string): HTMLElement[] {
      return [
        ...document.querySelectorAll<HTMLElement>(MARK),
      ].filter(
        (element) =>
          targetOf(element)?.loc === loc && locElement(element) === element
      )
    }

    // A tag drawn once per list row has one loc and many elements. The path of
    // such an element carries its place, so the same one is found again after an
    // edit, an undo or a new document.
    function locPath(el: HTMLElement, loc: string) {
      const repeated = elementsForLoc(loc)
      return repeated.length > 1 ? `${loc}#${repeated.indexOf(el)}` : loc
    }

    // These selectable parts are structural, not flattened content leaves.
    function structuralPath(target: TweakTargetMetadata, el?: HTMLElement) {
      if (target.tag === "Buttons") {
        const own = el ? locPath(el, target.loc) : target.loc
        return el?.dataset.tweakPath ?? (own === target.loc ? "items" : own)
      }
      return null
    }
    function structuralParts() {
      return latest.current.targets.flatMap((target) =>
        structuralPath(target)
          ? elementsForLoc(target.loc)
              .map((el) => resolveLoc(el))
              .filter((part) => part !== null)
          : []
      )
    }
    function knownPath(path: string) {
      return entryFor(path) || targetFor(path.split("#")[0]) ||
        latest.current.targets.some((target) => structuralPath(target) === path) ||
        structuralParts().some((part) => part.path === path)
    }

    const isKitButton = (target: TweakTargetMetadata) => target.tag === "Button" && !target.component
    /** The elements with the texts of `el`: one for each field. */
    function textsIn(el: Element) {
      return [...el.querySelectorAll<HTMLElement>(FIELD)].filter((field) => {
        const entry = entryFor(fieldPath(field)!)
        return entry && entry.kind !== "image" && !field.querySelector(FIELD)
      })
    }

    function resolveLoc(hit: Element | null): Part | null {
      // The background picture covers its part and is no part itself.
      const picture = hit?.closest<HTMLElement>("[data-tweak-loc]")
      if (picture && targetOf(picture)?.background === "picture") return resolveLoc(picture.parentElement)
      const el = locElement(hit)
      const target = el ? targetOf(el) : undefined
      if (!hit || !el || !target) return null
      const { loc } = target
      if (target.tag === "Buttons" && !target.component)
        return { el, target, path: structuralPath(target, el)!, key: loc }
      const field = hit.closest<HTMLElement>(FIELD)
      // A link or a button round one text is one part with its words. Without a
      // mark of its own it stands in a part of the site that passes on no mark.
      const host = isKitButton(target) ? el : (field ?? el).closest<HTMLElement>("a,button")
      const texts = host ? textsIn(host) : []
      const marked = !!host && locElement(host) === host
      const words = texts.length === 1 && entryFor(fieldPath(texts[0])!)!.kind !== "richText" && (marked
        ? el === host || field === texts[0]
        : field === texts[0] && !host!.contains(locElement(field.parentElement))) ? texts[0] : undefined
      const stamped = words ?? field
      const path = stamped && fieldPath(stamped)
      const entry = path ? entryFor(path) : undefined
      const content =
        entry && findElementForEntry(entry) === stamped ? entry : undefined
      if (words && host) {
        const own = marked ? targetOf(host)! : { ...target, editable: false, component: "part" as const }
        return {
          el: host, target: own, content, words,
          path: content?.path ?? locPath(marked ? host : el, own.loc),
          key: marked ? own.loc : `${loc} ${genericPath(path!)}`,
        }
      }
      if (!content?.fieldLabel) return { el, target, path: locPath(el, loc), key: loc }
      return { el, target, content, path: content.path, key: el.contains(stamped!) && el !== stamped ? `${loc} ${genericPath(path!)}` : loc }
    }

    function outer() {
      const marked = [...document.querySelectorAll<HTMLElement>(MARK)].filter((el) => locElement(el) === el)
      return marked.find(visible) ?? marked[0]
    }
    const above = (part: Part) => resolveLoc(part.el.parentElement)
    /** The row of a list that holds all fields of this element: `primary.cards.2`. */
    function rowOf(el: Element) {
      const paths = [...(el.matches(FIELD) ? [el as HTMLElement] : []), ...el.querySelectorAll<HTMLElement>(FIELD)]
        .map((field) => `${canonicalPath(fieldPath(field)!)}.`)
      const rows = [...(paths[0]?.matchAll(/\.\d+(?=\.)/g) ?? [])].map((match) => paths[0].slice(0, match.index + match[0].length))
      return rows.findLast((row) => paths.every((path) => path.startsWith(`${row}.`)))
    }
    /** The list whose item this element is, as a field path. */
    function itemOf(el: HTMLElement) {
      const row = targetOf(el)?.templateWide ? rowOf(el) : undefined
      const parent = locElement(el.parentElement)
      const outermost = parent && (rowOf(parent) !== row || !targetOf(parent)?.templateWide)
      return row && outermost ? row.replace(/\.\d+$/, "") : undefined
    }
    /** The list that this element lays out. */
    function listOf(el: HTMLElement) {
      const lists = new Set([...el.querySelectorAll<HTMLElement>(MARK)]
        .filter((child) => locElement(child.parentElement) === el).map(itemOf).filter((list) => list !== undefined))
      return lists.size === 1 ? [...lists][0] : undefined
    }

    const partLabel = ({ tag }: TweakTargetMetadata) => humanize(tag.replaceAll(".", " "))
    /** The name of a part, before its translation: the field goes first. */
    function nameOf({ el, target, content, words }: Part): { label: string; field?: string; item?: boolean; words?: string } {
      if (words) return { label: el.localName !== "a" || isKitButton(target) ? "Button" : target.component === "part" ? partLabel(target) : "Link" }
      if (content) return { label: content.fieldLabel, field: content.path }
      const own = fieldPath(el)
      if (target.tag === "Buttons" && !target.component) return { label: "Buttons", field: own === "items" ? undefined : own }
      if (own) return { label: "Icon", field: own }
      if (el === outer()) return { label: "Section" }
      const list = listOf(el)
      if (list) return { label: "Container", field: list }
      const label = target.component === "part" ? { label: partLabel(target) }
        : el.localName === "svg" || target.tag === "KitIcon" ? { label: "Icon" }
        : el.localName === "a" ? { label: "Link" }
        : el.localName === "button" ? { label: "Button" } : el.matches(INPUT) ? { label: "Input" } : boxLabel(el)
      const item = itemOf(el)
      return item ? { ...label, field: item, item: true } : label
    }

    /** The parts that the marks in an element belong to, also a link round it. */
    function partsIn(el: Element, marks = `${MARK},${FIELD}`) {
      const parts = [...el.querySelectorAll<HTMLElement>(marks)].map(resolveLoc).filter((part) => part !== null && part.el !== el)
      return [...new Map(parts.map((part) => [part!.el, part!])).values()]
    }
    /** The texts and pictures in a box; a box with one of them is one line with it. */
    const contentsOf = (el: Element) => partsIn(el, FIELD).filter((part) => (part.words || part.content) && el.contains(part.el))
    const hasOwnWords = (el: Element) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim())
    const isIcon = ({ el, target, content }: Part) => !content && (el.localName === "svg" || target.tag === "KitIcon" || !!fieldPath(el))
    function isListed(part: Part) {
      const { el, target, content, words } = part
      if (content || words || target.background === "holder" || el === outer() || (el.matches(`a,button,${INPUT}`) && !isUnseenBox(el)) || hasOwnWords(el)) return true
      if (target.tag === "Buttons" && !target.component) return true
      // The group round the buttons or the boxes of one question.
      if (target.tag === "KitInput" && !el.matches(INPUT)) return true
      return !isIcon(part) && (isPainted(el) || !!itemOf(el) || !!listOf(el)) && contentsOf(el).length !== 1
    }
    /** What a click selects: an empty place belongs to the nearest container of the list.
     *  An element with no part in it is chosen itself: the arrow would not reach it.
     *  It goes only up, and the one step down is the answer. */
    function pick(hit: Element | null): Part | null {
      const label = hit && isUnseenBox(hit) ? (hit as HTMLInputElement).labels?.[0] : undefined
      let part = (label && contentsOf(label)[0]) ?? resolveLoc(hit)
      while (part && !isListed(part) && !isIcon(part) && partsIn(part.el).some(({ el }) => visible(el))) {
        const inner = isPainted(part.el) ? contentsOf(part.el) : []
        if (inner.length === 1) return inner[0]
        part = above(part)
      }
      return part
    }

    /** Whether this tag is the one of a formatted text of the kit, with words to change. */
    function isFormatted(el: Element, tag: string, path: string) {
      const contract = currentSimBridge(window)?.fields.find((field) => canonicalPath(field.path) === canonicalPath(path))?.contract
      return tag === "RichText" && (contract === "basic" || contract === "full") && !!proseOf(el)
    }

    // Font size and line height count on the element that carries the words: a
    // title, a short text, a label. A box would change other parts. A basic or
    // full text is drawn in a `.prose` inside its tag, which carries the words.
    function hasOwnText(el: HTMLElement, { tag, component, editable }: TweakTargetMetadata, path: string) {
      if ((component === "part" && !editable) || (tag === "Buttons" && !component)) return false
      const own = canonicalPath(path)
      const holdsOthers = [...el.querySelectorAll<HTMLElement>("[data-tweak-loc],[data-tweak-path],[data-sim-field]")]
        .some(({ dataset }) => dataset.tweakLoc || canonicalPath(dataset.tweakPath ?? dataset.simField ?? "") !== own)
      if (holdsOthers) return false
      // The words of an input are its placeholder and what a visitor writes or chooses. The button or box of a choice has none.
      if (el.matches(INPUT)) return !el.matches(CHOICE)
      const contract = currentSimBridge(window)?.fields.find((field) => canonicalPath(field.path) === own)?.contract
      if (contract === "basic" || contract === "full") return isFormatted(el, tag, own)
      if (contract) return true
      return [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
    }

    function measured(el: HTMLElement) {
      const className = el.getAttribute("class") ?? ""
      return { ...measureTarget(el, latest.current.screenSizes), className, classAnchor: classAnchorVerdict(className), role: elementRole(el) }
    }

    function postLocTarget(type: string, resolved: Part, advisory = false) {
      if (
        !advisory &&
        (type === "target-select" || type === "target-refresh")
      ) {
        selectedPath.current = resolved.path
        selectedEl.current = resolved.el
        latest.current.onSelectionChange?.(true)
      }
      const { el, words, target } = resolved
      // The size of a label stands on the tag of its words, when it has one.
      const isLocked = target.component === "part" && !target.editable
      // So do the words of a part of the site that holds one text and nothing else to name it by.
      const texts = target.component === "part" && !words ? textsIn(el) : []
      const line = words ?? (texts.length === 1 && entryFor(fieldPath(texts[0])!)!.kind !== "richText" ? texts[0] : undefined)
      const textEl = line && locElement(line) === line && !isLocked ? line : el
      const textTarget = (textEl === el ? undefined : targetOf(textEl)) ?? target
      const textPath = line && !words ? fieldPath(line)! : resolved.path
      const name = nameOf(resolved)
      const rich = isFormatted(textEl, textTarget.tag, textPath)
      const box = measured(el)
      const inner = rich ? measureTarget(proseOf(textEl)!).metrics : undefined
      post({
        type,
        path: resolved.path,
        key: resolved.key,
        label: name.label,
        field: name.field,
        item: name.item,
        words: name.words,
        section: el === outer(),
        // A part of the site: is there something in it to select?
        inside: target.component === "part" && partsIn(el).some((inner) => el.contains(inner.el)),
        twins: resolved.key === target.loc
          ? elementsForLoc(target.loc).filter((twin) => twin !== el && visible(twin)).map((twin) => measureTarget(twin).rect) : [],
        text: resolved.content?.text ?? "",
        ...box,
        rich,
        native: el.matches(CHOICE) && window.getComputedStyle(el).appearance !== "none",
        ownText: hasOwnText(textEl, textTarget, textPath),
        ...(inner ? { textPart: { rich, metrics: { ...box.metrics, fontSize: inner.fontSize, lineHeight: inner.lineHeight } } }
          : textEl === el ? {} : { textPart: { ...textTarget, ...measured(textEl) } }),
        parentLoc: above(resolved)?.path ?? null,
        gapAxes: gapAxesForElement(resolved.el, resolved.target, targetFor),
        ...resolved.target,
        headingLevel: /^h[1-6]$/.test(resolved.el.localName)
          ? Number(resolved.el.localName.slice(1))
          : undefined,
      })
    }

    function resolvePath(path: string) {
      const [loc, place] = path.split("#")
      if (targetFor(loc)) {
        const part = resolveLoc(elementsForLoc(loc)[Number(place ?? 0)] ?? null)
        // Rows can come and go: answer with the path that was asked for.
        return part?.path.startsWith(loc) ? { ...part, path } : part
      }
      const structural = structuralParts().filter(
        (part) => canonicalPath(part.path) === canonicalPath(path)
      )
      if (structural.length)
        return structural.length === 1 && structural[0].el.getClientRects().length > 0
          ? structural[0]
          : null
      const entry = entryFor(path)
      return entry ? resolveLoc(findElementForEntry(entry)) : null
    }
    /** The parts of the block in their order, a repeated one once. */
    function reportParts() {
      const parts = new Map<string, { path: string; repeated: boolean }>()
      const listed = new Map<Element, boolean>()
      const inList = (part: Part) => {
        if (!listed.has(part.el)) listed.set(part.el, isListed(part))
        return listed.get(part.el)!
      }
      for (const node of document.querySelectorAll(`${MARK},${FIELD}`)) {
        const part = resolveLoc(node)
        if (!part || !visible(part.el)) continue
        const known = parts.get(part.key)
        if (known) {
          known.repeated ||= known.path !== part.path
          continue
        }
        let depth = 0
        for (let parent = above(part); parent; parent = above(parent)) if (inList(parent)) depth += 1
        parts.set(part.key, Object.assign(nameOf(part), {
          key: part.key, path: part.path, depth, listed: inList(part),
          repeated: part.target.templateWide, content: part.content?.path ?? fieldPath(part.el),
        }))
      }
      post({ type: "parts-available", parts: [...parts.values()] })
    }
    /** Something is always selected: without another part, the whole section. */
    function selectSection() {
      const section = resolveLoc(outer() ?? null)
      if (section) return postLocTarget("target-select", section)
      selectedPath.current = null
      selectedEl.current = null
      latest.current.onSelectionChange?.(false)
      post({ type: "target-clear" })
    }
    function refreshSelection() {
      if (refreshRaf) cancelAnimationFrame(refreshRaf)
      refreshRaf = requestAnimationFrame(() => {
        refreshRaf = 0
        if (!live) return
        reportParts()
        if (document.documentElement.dataset.simMode === "preview") return
        const bridge = currentSimBridge(window)
        const controlled = !!bridge?.readTargetPath
        const path = controlled
          ? bridge!.readTargetPath!()
          : selectedPath.current
        if (!path) return void (controlled && outer() && selectSection())
        const resolved = resolvePath(path)
        if (resolved) postLocTarget("target-refresh", resolved, controlled)
        else if (!controlled || knownPath(path))
          post({ type: "target-hidden", path })
        else
          post({
            type: "target-missing",
            path,
            appliedRevision: bridge?.appliedRevision,
          })
      })
    }
    refreshSelection()
    revalidate.current = refreshSelection

    // Nested stamps describe the same field; only the unique innermost one
    // is its identity. Independent duplicate branches remain ambiguous.
    function findElementForEntry(entry: TargetEntry): HTMLElement | null {
      const bound = [
        ...document.querySelectorAll<HTMLElement>(
          "[data-tweak-path],[data-sim-field]"
        ),
      ].filter(
        (element) =>
          canonicalPath(
            element.dataset.tweakPath ?? element.dataset.simField ?? ""
          ) === canonicalPath(entry.path)
      )
      const innermost = bound.filter(
        (element) =>
          !bound.some((other) => other !== element && element.contains(other))
      )
      return innermost.length === 1 && locElement(innermost[0])
        ? innermost[0]
        : null
    }

    let raf = 0
    function onMove(event: MouseEvent) {
      if (document.documentElement.dataset.simMode === "preview") return
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        if (document.documentElement.dataset.simMode === "preview") return
        const hit = pick(
          document.elementFromPoint(event.clientX, event.clientY)
        )
        if (!hit) {
          if (lastPath.current !== null) {
            lastPath.current = null
            post({ type: "target-out" })
          }
          return
        }
        const hoverIdentity = `${hit.target.loc}\0${hit.path}`
        if (hoverIdentity === lastPath.current) return
        lastPath.current = hoverIdentity
        postLocTarget("target-hover", hit)
      })
    }

    function onLeave() {
      lastPath.current = null
      post({ type: "target-out" })
    }

    /** The click that selected, once more for the part itself: it passes as in Preview. An open part stays open. */
    function openPart(control: HTMLElement) {
      if (!live || !closedControl(control)) return
      const { dataset } = document.documentElement
      const mode = dataset.simMode
      dataset.simMode = "preview"
      control.click()
      if (mode) dataset.simMode = mode
      else delete dataset.simMode
      refreshSelection()
    }

    // A pressed input is picked, not filled in: the focus would hide its own line colour.
    function onDown(event: MouseEvent) {
      if (document.documentElement.dataset.simMode !== "preview" && event.target instanceof Element && event.target.closest(INPUT))
        event.preventDefault()
    }

    function onClick(event: MouseEvent) {
      // The preview is a picker, not a live page. Make EVERY click inert up
      // front — before resolving a target — so a click on a link/button whose
      // text isn't a content leaf (or a click during the post-reload window
      // before a target resolves) can never navigate the iframe away (P0
      // click-through). A belt-and-suspenders capture-phase blocker is also
      // installed pre-hydration in the bare route; this covers the hydrated case
      // and stops the block's own click handlers from firing on a pick.
      if (document.documentElement.dataset.simMode === "preview") return
      if (event.target instanceof Element) {
        const control = event.target.closest("summary,button")
        // Space writes a space in a text inside a `summary` or a button, and on
        // release the browser also clicks that control (detail 0). Neither that
        // click nor one that places the caret opens or closes the part.
        const typed = event.detail === 0 && control?.querySelector("[data-preview-inline-editor]")
        if (typed || event.target.closest("[data-preview-inline-editor]")) {
          if (control) event.preventDefault()
          if (typed) event.stopPropagation()
          return
        }
        // After this click, so that the editor of a clicked text opens first.
        const closed = closedControl(event.target)
        if (closed) setTimeout(openPart, 0, closed)
      }
      event.preventDefault()
      if (!(
        event.target instanceof Element &&
        event.target.closest("[data-sim-field]")
      ))
        event.stopPropagation()
      // Clicks already identify their DOM target. Keyboard/selector clicks can
      // have zero coordinates, so re-hit-testing would pick an unrelated node.
      const hit = pick(
        event.target instanceof Element ? event.target : null
      )
      if (!hit) {
        // A click beside the block selects its section.
        selectSection()
        return
      }
      postLocTarget("target-select", hit)
    }

    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest("[data-preview-inline-editor]"))
      )
        return
      selectSection()
    }

    // Reverse channel from the brief panel's part index (via the parent frame):
    // resolve the requested field path to an element and reply on the same
    // hover/select channels. `path: null` clears the highlight.
    function onMessage(event: MessageEvent) {
      // The parent frame is same-origin by design (the iframe just embeds the
      // sim route) — refuse anything else before even looking at `data`.
      const bridge = currentSimBridge(window)
      if (
        !simMessageMatches(event, window.location.origin, window.parent, bridge)
      )
        return
      if (event.data.revision <= bridge!.acceptedParentRevision) return
      bridge!.acceptedParentRevision = event.data.revision
      const data = event.data
      if (
        !data ||
        typeof data !== "object" ||
        data.source !== "formulacms-sim"
      ) {
        return
      }

      const sizes = latest.current.screenSizes
      const scope = sizes && spacingScopeAtWidth(window.innerWidth, sizes)

      // Optimistic spacing preview: apply the nudged value as an inline style on
      // the selected element, instantly, without a write or reload. Dev-only,
      // in-iframe, never persisted (ADR-0030 addendum).
      if (data.type === "preview-style") {
        const loc = typeof data.loc === "string" ? data.loc : ""
        const target = targetFor(loc)
        if (!target || data.sourceHash !== target.sourceHash) return
        const elements = scope && data.scope === scope ? elementsForLoc(loc) : []
        let applied = false
        if (typeof data.valueRem === "number") {
          for (const element of elements) {
            applied =
              setAxisStyle(element, data.axis as string, data.valueRem) ||
              applied
          }
        }
        if (applied) {
          // Re-measure on the next frame so the parent highlight ring tracks
          // the resized element. Without this the ring stays anchored to the
          // pre-nudge rect and reads as detached from the target while the
          // designer is nudging.
          refreshSelection()
        }
        return
      }

      // Batch reconcile after a reload (Items 2+3): the parent re-posts the
      // whole unsaved batch so the optimistic inline styles are restored on the
      // fresh document — otherwise the save bar's count and the render diverge
      // (finding 2). Each edit is resolved by field path (not the current
      // selection), so multi-element batches come back intact. Unresolvable
      // targets are reported so the parent can warn instead of silently losing
      // the visual.
      if (data.type === "reapply-styles") {
        // Clear the previously-applied batch first so this is idempotent: a
        // reduced batch (undo/redo dropping an axis) removes the styles it no
        // longer contains, instead of leaving the old value behind. No-op on a
        // freshly-reloaded document (nothing recorded yet), so the reload
        // reconcile + `missing` semantics (Items 2+3) are unchanged.
        clearAppliedStyles()
        const edits = Array.isArray(data.edits) ? data.edits : []
        let missing = 0
        for (const edit of edits) {
          if (
            !edit ||
            typeof edit.loc !== "string" ||
            typeof edit.axis !== "string" ||
            typeof edit.valueRem !== "number"
          ) {
            continue
          }
          if (!scope || edit.scope !== scope) continue
          const target = targetFor(edit.loc)
          if (!target || edit.sourceHash !== target.sourceHash) {
            missing += 1
            continue
          }
          // Conditional content can hide a valid source target. Keep its edit
          // admitted; the next sample/view reconcile applies it when rendered.
          const elements = elementsForLoc(edit.loc)
          if (edit.remove) {
            if (
              typeof edit.expected !== "string" ||
              !target.sourceClassTokens.includes(edit.expected)
            ) {
              missing += 1
              continue
            }
            for (const element of elements) {
              element.classList.remove(edit.expected)
              const removed =
                removedClassTokens.get(element) ?? new Set<string>()
              removed.add(edit.expected)
              removedClassTokens.set(element, removed)
            }
            continue // CSS fallback owns the result; never synthesize an inline zero.
          }
          if (
            !elements.every((el) => setAxisStyle(el, edit.axis, edit.valueRem))
          ) {
            missing += 1
          }
        }
        post({ type: "reapply-result", missing })
        // Re-measure the current selection so the highlight ring + inspector
        // metrics track the reverted box after an undo/redo cleared a style —
        // otherwise the fallback would read stale metrics and show the old value.
        refreshSelection()
        return
      }

      // The parent acknowledges our readiness handshake — stop re-announcing.
      if (data.type === "layer-ack") {
        return
      }

      const isHighlight = data.type === "highlight-path"
      const isSelect = data.type === "select-path"
      const isRestore = data.type === "restore-path"
      if (!isHighlight && !isSelect && !isRestore) return
      const controlled = !!bridge?.readTargetPath
      const advisory = isRestore || (isSelect && controlled)
      const path =
        advisory && controlled
          ? bridge!.readTargetPath!()
          : typeof data.path === "string"
            ? data.path
            : null
      if (document.documentElement.dataset.simMode === "preview" && path) return
      if (!path) {
        if (advisory && !(isSelect && data.path === null)) return
        if (isHighlight) post({ type: "target-out" })
        if (isSelect) selectSection()
        return
      }
      const resolved = resolvePath(path)
      if (resolved) {
        postLocTarget(
          isHighlight
            ? "target-hover"
            : advisory
              ? "target-refresh"
              : "target-select",
          resolved,
          advisory
        )
      } else if (isHighlight) post({ type: "target-out" })
      else if (advisory && knownPath(path))
        post({ type: "target-hidden", path })
      else {
        if (!advisory) {
          selectedPath.current = path
          selectedEl.current = null
        }
        post({
          type: "target-missing",
          path,
          appliedRevision: bridge!.appliedRevision,
        })
      }
    }

    document.addEventListener("mousemove", onMove, true)
    document.addEventListener("mouseleave", onLeave)
    document.addEventListener("mousedown", onDown, true)
    document.addEventListener("click", onClick, true)
    document.addEventListener("keydown", onKey)
    window.addEventListener("message", onMessage)
    window.addEventListener("resize", refreshSelection)
    // A part with a transition (a button) has its new size only at the end of it.
    document.addEventListener("transitionend", refreshSelection)
    document.addEventListener("transitioncancel", refreshSelection)
    // Announce that targeting is live (listeners attached, `pathMap` built) so
    // the parent can (re)apply the pending batch onto this fresh document and
    // re-measure the selection. Fires on every mount — first load, Fast Refresh,
    // post-Save HMR reload — which is exactly when the reconcile (Items 2+3) and
    // re-measure (4b) must run.
    //
    // Readiness belongs exclusively to the installed native frame bridge.
    return () => {
      live = false
      if (refreshRaf) cancelAnimationFrame(refreshRaf)
      revalidate.current = () => {}
      if (raf) cancelAnimationFrame(raf)
      document.removeEventListener("mousemove", onMove, true)
      document.removeEventListener("mouseleave", onLeave)
      document.removeEventListener("mousedown", onDown, true)
      document.removeEventListener("click", onClick, true)
      document.removeEventListener("keydown", onKey)
      window.removeEventListener("message", onMessage)
      window.removeEventListener("resize", refreshSelection)
      document.removeEventListener("transitionend", refreshSelection)
      document.removeEventListener("transitioncancel", refreshSelection)
    }
  }, [])
  useEffect(() => {
    revalidate.current()
  }, [entries, targets, typographyRevision])

  return null
}
