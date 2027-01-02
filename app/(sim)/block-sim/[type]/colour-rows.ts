import { BORDER_AXES, COLOUR_AXES, COLOUR_PREFIX, LINE_AXES, type ColourAxis, type LineAxis, type PictureAxis, type ThemeAxis } from "@/lib/blocks/visual-tweak/map-target"
import { givesBorder } from "@/lib/blocks/visual-tweak/responsive-spacing"
import { colourName, colourSuffix, emitScopedSpacingUtility, findExpectedSpacingUtility, heldByCondition, isColour, isLook, isRich, scopedSpacingSuffix } from "@/lib/blocks/visual-tweak/spacing-operation"
import type { SiteColour } from "@/lib/blocks/authoring/style-values"
import { fixedSiteMode } from "@/lib/site-mode"
import { darkVariant } from "@/lib/site/container-theme"
import { elementsOf, targetOn } from "./part-element"
import { isPasted } from "./pasted-states"
import type { EditRow, PendingEdits, PendingTweakTarget } from "./visual-tweak-reducer"

const USES = ["color", "rich:color", "background-color", "border-color", "hover:background-color"] as const
const SIDES = ["top", "right", "bottom", "left"] as const
type SideUse = `border-${(typeof SIDES)[number]}-color`
export type ColourUse = (typeof USES)[number] | SideUse
const sideUse = (side: (typeof SIDES)[number]): SideUse => `border-${side}-color`
/** The sides where a border of the part itself shows. `locked`: a list draws a line there, and a class would take its place. */
type PartBorder = { sides: readonly SideUse[]; locked: boolean }
export const isSide = (use: ColourUse): use is SideUse => /^border-(?!color)/.test(use)
/** One colour of the block, and the tags whose class a pick changes, each with what it colours there. */
export type ColourRow = {
  /** Without one: a background or a border that is not there. */
  name?: string
  places: { use: ColourUse; target: PendingTweakTarget }[]
  /** The mode of the canvas that shows this colour. */
  dark: boolean
  /** The colour as the browser draws it, when no class that can change gives it. */
  value?: string
  /** Shown only: a pick could not change it safely. */
  locked?: boolean
  /** The line is a ring of a part: a pick puts a border in its place, in both modes. */
  ring?: boolean
  /** The site gives this colour to the part itself: it does not come from round it. */
  given?: boolean
  /** A border without a class for its colour: it can have the border colour of the site. */
  usual?: boolean
  /** The changes for None; without them None cannot be sure. */
  hide?: EditRow[]
  /** The changes that a colour needs beside itself: a line that shows it. */
  show?: EditRow[]
  /** The sides of a border have different colours: each one, in place of one name. */
  mixed?: { name?: string; value?: string }[]
}
export const lookRow = (target: PendingTweakTarget, axis: ThemeAxis | ColourAxis | LineAxis | PictureAxis, suffix: string | null): EditRow =>
  ({ path: target.loc, axis, edit: { suffix: suffix ?? "", valueRem: 0, target, ...(suffix === null ? { remove: true } : {}) } })

/** `indigo-600`, `[#0e7490]`, `(--panel)`, `primary` or `blue-500/20`: no colour that is not one. */
const NAME = /^(?!(?:transparent|current|inherit)$)(?:[a-z][\w-]*|\[[^\]]+\]|\((?:color:)?--[\w-]+\))(\/(?:\d+(?:\.\d+)?|\[[\d.]+%?\]))?$/
/** The opacity of a colour with its slash; undefined for a class that is no colour. */
const withoutOpacity = (name: string) => name.slice(0, name.length - (opacity(name)?.length ?? 0))
const opacity = (name?: string | null) => { const match = name && NAME.exec(name); return match ? match[1] ?? "" : undefined }

/** The colour that a tag holds in the draft, null without one. Undefined: nobody
 *  can say which one shows, or the class cannot be changed safely. */
export function colourOf(target: PendingTweakTarget, axis: ColourAxis, edits: PendingEdits): string | null | undefined {
  const edit = edits[target.loc]?.[axis]
  if (edit) return edit.remove ? null : colourName(edit.suffix)
  const important = target.sourceClassTokens.filter((token) => /(?:^|:)!|!$/.test(token)).map((token) => token.replace(/(^|:)!|!$/g, "$1"))
  const unsafe = [...important, ...(target.conditionalClassTokens ?? [])]
  const own = target.sourceClassTokens.flatMap((token) => colourSuffix(token, axis) ?? [])
  if (!target.editable || own.length > 1 || unsafe.some((token) => colourSuffix(token, axis) !== null)) return undefined
  return own.length ? colourName(own[0]) : null
}

/** In dark mode a `dark:` background of the tag draws over its `hover:` background: only `dark:hover:` shows on it. */
const hidesHover = (target: PendingTweakTarget, use: ColourUse, edits: PendingEdits) =>
  use === "hover:background-color" && colourOf(target, "dark:background-color", edits) !== null

/** Whether a class on this tag comes in place of the one that the kit or the part itself has (tailwind-merge). */
const replaces = ({ tag, component }: PendingTweakTarget) => component === "part" || /^[A-Z]/.test(tag)

/** A colour class that the element has and its tag in the block does not: a part of the site round it gave it,
 *  and nobody can say which of the two wins. A tag of the kit puts the class of the block in place of its own. */
const isGiven = (element: Element | undefined, target: PendingTweakTarget, use: ColourUse, edits: PendingEdits) => {
  const own = edits[target.loc]
  return !!element && !replaces(target) && !own?.[use] && !own?.[`dark:${use}`] && !element.classList.contains(`draft:${use}`) && !element.classList.contains(`draft:dark:${use}`) &&
    [...element.classList].some((token) => !target.sourceClassTokens.includes(token) && !target.originalSourceClassTokens?.includes(token) &&
      (colourSuffix(token, use) !== null || colourSuffix(token, `dark:${use}`) !== null))
}

/** The `.prose` that the kit draws inside the tag of a formatted text: it carries the words. */
export const proseOf = (element: Element) => [...element.children].find((child) => child.classList.contains("prose"))
/** What the variant `rich` of app/globals.css colours, for a class that has no CSS yet. */
export const RICH_WORDS = "& > .prose, & > .prose :where(p, h1, h2, h3, h4, h5, h6, li, strong, em, a, blockquote, figcaption, th, td, code):not(:where(pre *)), & > .prose :where(li)::marker"
export const wordsOf = (element: Element) => { const prose = proseOf(element); return prose?.querySelector("p, h1, h2, h3, h4, h5, h6") ?? prose ?? element }
const isWords = (use: ColourUse) => use === "color" || use === "rich:color"

export const UNSEEN = /^transparent$|^rgba\(.*, 0\)$|\/ 0\)$/
/** The colour that the browser draws; nothing for one that nobody sees. */
export function drawnColour(element: Element | undefined, use: ColourUse): string | undefined {
  if (!element || use === "hover:background-color") return undefined
  const style = getComputedStyle(use === "rich:color" ? wordsOf(element) : element)
  const side = (["Top", "Right", "Bottom", "Left"] as const).find((side) => parseFloat(style[`border${side}Width`]) > 0)
  const value = isWords(use) ? style.color : isSide(use) ? style.getPropertyValue(use) : use === "background-color" ? style.backgroundColor : side && style[`border${side}Color`]
  return value && !UNSEEN.test(value) ? value : undefined
}

/** The colour that an element shows without one of its own. The canvas itself draws the page behind the block (dev-page.tsx). */
const around = (element: Element, use: ColourUse) => use === "color" ? drawnColour(element.parentElement!, use)
  : use === "rich:color" ? drawnColour(element, "color")
  : use === "background-color" && element.matches("[data-block-preview-root] > div > *") ? drawnColour(element, use) : undefined

/** A colour that no pick can change safely: the name of the one class that gives it, else the colour as it is drawn. */
function lockedColour(element: Element | undefined, use: ColourUse, dark: boolean): { name: string; value?: string; locked: true } | undefined {
  const value = drawnColour(element, use)
  if (!value) return undefined
  const read = (axis: ColourAxis) => [...element!.classList].flatMap((token) => colourSuffix(token.replace(/(^|:)!|!$/g, "$1"), axis) ?? [])
  const night = dark ? read(`dark:${use}`) : []
  const [name, ...others] = (night.length ? night : read(use)).map(colourName)
  return name && !others.length && NAME.test(name) ? { name, locked: true } : { name: value, value, locked: true }
}

/** The colour that a tag itself shows for one use: in dark mode its `dark:` class goes first. */
function shownColour(target: PendingTweakTarget, use: ColourUse, edits: PendingEdits, dark: boolean, element?: Element) {
  if (isGiven(element, target, use, edits)) return undefined
  const [plain, night] = [colourOf(target, use, edits), colourOf(target, `dark:${use}`, edits)]
  return plain === undefined || night === undefined ? undefined
    : dark ? night ?? (hidesHover(target, use, edits) ? null : plain) : plain
}

/** The colour that a pasted section with its own CSS shows on a tag without a class for it, when it differs from the one round it. */
function pastedColour(element: Element | undefined, use: ColourUse): string | undefined {
  if (!element || !isPasted(element) || (isWords(use) && (use === "rich:color") !== !!proseOf(element))) return undefined
  const value = drawnColour(element, use)
  return value === (use === "border-color" ? getComputedStyle(element).color : element.parentElement && drawnColour(element.parentElement, use === "rich:color" ? "color" : use)) ? undefined : value
}

/** The mode in which an element is drawn: the nearest container with a theme decides, or else the page. */
export const isDark = (element: Element | undefined) => !!element?.closest(".dark, .light")?.classList.contains("dark")

/** The whole block: one row for each colour with all its uses, in the order of the block.
 *  `dark`: the mode, or for each tag its own. `at`: the element of a tag. `given`: also the colours that a part of the site gives to a tag. */
export function blockRows(targets: readonly PendingTweakTarget[], edits: PendingEdits, mode: boolean | ((target: PendingTweakTarget) => boolean), at?: (target: PendingTweakTarget) => Element | undefined, given = false, uses: readonly ColourUse[] = USES): ColourRow[] {
  const rows = new Map<string, ColourRow>()
  for (const use of uses)
    for (const target of targets) {
      const element = at?.(target)
      // Without an element nobody can say what this part shows.
      if (target.component === "part" && !element) continue
      const dark = typeof mode === "boolean" ? mode : mode(target)
      if (!given && shownColour(target, use, edits, dark) === null) {
        // The CSS of the paste gives this colour. A pick writes a class, and that wins.
        const value = pastedColour(element, use)
        if (!value) continue
        const key = `${dark} ${value}`
        const row = rows.get(key) ?? { places: [], dark, name: value, value }
        row.places.push({ use, target })
        rows.set(key, row)
        continue
      }
      const name = shownColour(target, use, edits, dark, element)
      const inherits = name === undefined && use === "color" && element?.parentElement && drawnColour(element.parentElement, use) === drawnColour(element, use)
      const found = name === undefined && !inherits ? lockedColour(element, use, dark) : name && NAME.test(name) ? { name } : undefined
      if (!found) continue
      // A row has the opacity only when all its tags have the same one.
      const locked = "locked" in found
      const base = locked ? `${use} ${found.name} ${name}` : withoutOpacity(found.name)
      const key = `${dark} ${base}`
      const row = rows.get(key) ?? { places: [], dark, ...found }
      if (row.name !== found.name) row.name = base
      row.places.push({ use, target })
      rows.set(key, row)
    }
  return [...rows.values()]
}

/** The plain class of a line in the draft, null without one. */
const lineOf = (target: PendingTweakTarget, axis: LineAxis, edits: PendingEdits, tokens = target.sourceClassTokens) => {
  const edit = tokens === target.sourceClassTokens && edits[target.loc]?.[axis]
  if (edit) return edit.remove ? null : edit.suffix
  const token = findExpectedSpacingUtility(tokens, axis, "desktop")
  return token && scopedSpacingSuffix(token, axis, "desktop")
}
/** One way of writing for one colour: `lab()`, `oklch()` and `#0a0a0a` can be the same. Nothing for a text that is no colour. */
export function written(colour: string) {
  const { style } = new Option()
  style.color = colour
  const pixel = style.color && typeof OffscreenCanvas !== "undefined" && new OffscreenCanvas(1, 1).getContext("2d")
  if (!pixel) return style.color
  pixel.fillStyle = colour
  pixel.fillRect(0, 0, 1, 1)
  const [red, green, blue, share] = pixel.getImageData(0, 0, 1, 1).data
  return `#${[red, green, blue, ...(share < 255 ? [share] : [])].map((part) => part.toString(16).padStart(2, "0")).join("")}`
}

/** The line that a part draws with a shadow in place of a border (`ring-1`): its colour, when somebody sees it. */
export function ringOf(element: Element, target: PendingTweakTarget) {
  if (target.component !== "part" || ![...element.classList].some((token) => (scopedSpacingSuffix(token, "ring", "desktop") ?? "0") !== "0")) return undefined
  const shadows = getComputedStyle(element).boxShadow.split(/,(?![^(]*\))/)
  return shadows.map((shadow) => /^(.+?) 0px 0px 0px (?!0px)[\d.]+px(?: inset)?$/.exec(shadow.trim())?.[1]).find((colour) => colour && !UNSEEN.test(colour))
}
/** A class that can draw the line of the tag itself again over `border-none`, and that None cannot take out. */
const redraws = (token: string, conditional: boolean) => {
  const [, utility] = ownParts(token) ?? []
  return !!utility && (/^\[border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-style)?:/.test(utility) ||
    (/^!?border-(?:solid|dashed|dotted|double)!?$/.test(utility) && (conditional || !LINE_AXES.some((axis) => scopedSpacingSuffix(token, axis, "desktop") !== null))))
}

/** The changes that take the border of a part away (`hide`, undefined when that is not sure) and that bring one (`show`). */
function borderLine(element: Element, target: PendingTweakTarget, { sides, locked }: PartBorder, given: boolean, edits: PendingEdits) {
  const change = (axis: LineAxis, suffix: string | null) => lookRow(target, axis, suffix)
  const none = lineOf(target, "border-style", edits) === "none"
  const styles = LINE_AXES.filter((axis) => axis !== "border-width" && axis !== "ring")
  const ring = ringOf(element, target) ? [change("ring", "0")] : []
  // What None took away comes back: from the source, or after a Save from the block as it was before.
  const back = !none ? [] : styles.flatMap((axis) => {
    const was = [target.sourceClassTokens, target.originalSourceClassTokens ?? []].map((tokens) => lineOf(target, axis, {}, tokens)).find((style) => style && style !== "none")
    return was || axis === "border-style" ? change(axis, was ?? null) : []
  })
  const { sourceClassTokens, conditionalClassTokens = [] } = target
  const sure = !locked && (given || target.tag === "hr") && !sourceClassTokens.some((token) => redraws(token, false)) && !conditionalClassTokens.some((token) => redraws(token, true)) &&
    sourceClassTokens.filter((token) => scopedSpacingSuffix(token, "border-style", "desktop") !== null).length < 2
  // A border that is transparent in each mode and under the pointer is None already.
  const drawn = sides.length > 0 || SIDES.every((side) => !(parseFloat(getComputedStyle(element).getPropertyValue(`border-${side}-width`)) > 0)) ||
    [...element.classList].some((token) => COLOUR_AXES.some((axis) => axis.includes("border") && !["transparent", undefined].includes(colourSuffix(token, axis)?.replace(/^.*-/, ""))))
  const show = [...ring, ...back, ...(given || none || sides.length ? [] : [change("border-width", "1")])]
  const plain = [change("border-style", "none"), ...styles.flatMap((axis) => axis !== "border-style" && lineOf(target, axis, edits) !== null ? change(axis, null) : [])]
  const isRing = ring.length > 0 && !sides.length
  const hide = isRing ? ring : [...ring, ...plain]
  const saves = (rows: EditRow[]) => target.editable && !rows.some(({ axis }) => heldByCondition(conditionalClassTokens, axis, "desktop"))
  return {
    show: saves(show) ? show : undefined,
    hide: !isRing && (none || (!given && !sides.length) || (sure && !drawn)) ? [] : (sure || isRing) && saves(hide) ? hide : undefined,
  }
}

/** The border of a part: None, one colour of all the sides that show, or shown only the colours of its sides.
 *  A class of one side goes before the one of all sides. */
function borderRow(element: Element, target: PendingTweakTarget, border: PartBorder, edits: PendingEdits, dark: boolean): ColourRow[] {
  const widths = [...element.classList, ...(target.conditionalClassTokens ?? [])].filter((token) => token !== "border-0")
  const given = BORDER_AXES.flatMap((axis, index) => widths.some((token) => givesBorder(token, axis)) ? sideUse(SIDES[index]) : [])
  const { hide, show } = borderLine(element, target, border, given.length > 0, edits)
  const none = lineOf(target, "border-style", edits) === "none" || !border.sides.length
  const ring = ringOf(element, target)
  const sides = !none ? border.sides : given.length ? given : SIDES.map(sideUse)
  // In dark mode a `dark:` class of all sides draws over the plain class of one side. After None each side takes the new colour.
  const useOf = (side: SideUse): ColourUse =>
    ([...(dark || none ? [`dark:${side}`] as const : []), ...(dark && !none ? ["dark:border-color"] as const : []), side] as const).find((axis) => colourOf(target, axis, edits) !== null)?.endsWith(side) ? side : "border-color"
  const uses = [...new Set(sides.map(useOf))]
  if (none) {
    if (border.locked || !show) {
      // A line of the list: any class here would take its place. Or a condition that Save cannot change.
      const rows = blockRows([target], edits, dark, () => element, true, ["border-color"])
      return rows.length ? rows : [{ places: [{ use: "border-color", target }], dark, locked: true }]
    }
    return uses.some((use) => shownColour(target, use, edits, dark, element) === undefined) ? []
      : [{ places: uses.map((use) => ({ use, target })), dark, hide, show, given: given.length > 0 && !show.length, ...(ring && { name: ring, value: ring, ring: true }) }]
  }
  const drawn = sides.map((side) => drawnColour(element, side))
  const one = new Set(drawn).size === 1
  const [row, ...others] = blockRows([target], edits, dark, () => element, true, uses)
  if (one && row && !others.length && row.places.length === uses.length) return [{ ...row, hide }]
  const mixed = one ? undefined : sides.flatMap((side, index) => drawn.indexOf(drawn[index]) < index ? [] :
    [row, ...others].find((row) => row?.places.some(({ use }) => use === useOf(side))) ?? { name: drawn[index], value: drawn[index] })
  // Without a class of the block. The CSS of the site gives a border its colour, or the one of the text: a class wins over it.
  const usual = one && !row && uses[0] === "border-color"
  return [{ places: [{ use: "border-color", target }], dark, ...lockedColour(element, "border-color", dark), given: true, usual, hide, mixed,
    // On a card of a list the class would colour the line of the list too.
    locked: border.locked || (!isPasted(element) && (!usual || !(replaces(target) || drawnColour(element, "border-color") === getComputedStyle(element).color))) }]
}

/** A part selected: its own colours, and the text colour that it gets from round it, as the browser draws it. `rich`: a formatted text.
 *  `link`: the link or button that is one part with these words. `border`: as the canvas measures it. */
export function partRows(element: Element, targets: readonly PendingTweakTarget[], edits: PendingEdits, dark: boolean, link?: string, border?: PartBorder, rich = false): ColourRow[] {
  const chain: { element: Element; target: PendingTweakTarget }[] = []
  for (let node: Element | null = element; node; node = node.parentElement) {
    const target = targetOn(node, targets)
    if (target) chain.push({ element: node, target })
  }
  if (!chain.length) return []
  const read = (index: number, use: ColourUse) => shownColour(chain[index].target, use, edits, isDark(chain[index].element), chain[index].element)
  const rows: ColourRow[] = []
  const holder = chain.findIndex((_, index) => !["current", "inherit", null].includes(read(index, "color") as string | null))
  const name = holder < 0 ? null : read(holder, "color")
  const { tag, component } = chain[0].target
  // The words of a link or a button are the link: its class changes, not the label's.
  const label = tag === "Text" ? chain.findIndex(({ element }) => element.matches("a,button")) : -1
  const part = holder >= 0 && holder <= label ? holder : Math.max(label, 0)
  const row = { places: [{ use: "color" as const, target: chain[part].target }], dark }
  const shown = (index: number) => getComputedStyle(chain[index].element).color
  // A title, or a short text that takes bold and links, draws its words in one <span>, which has the colour of its tag.
  const isShort = tag === "Text" || (tag === "RichText" && element.firstElementChild?.localName === "span")
  // What a visitor types, and the placeholder, have the colour of the input. No words stand in the tag.
  const isInput = element.matches("input,textarea,select")
  const isText = isShort || isInput || element.matches("a,button") || [...element.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim())
  const value = drawnColour(element, "color")
  const words = rich ? drawnColour(element, "rich:color") : undefined
  const picked = words && read(0, "rich:color")
  if (words) {
    // Its words can have the colour of the tag, one of their own, or the one of `.prose`.
    const given = words !== value
    rows.push({ places: [{ use: "rich:color", target: chain[0].target }], dark, ...(picked === undefined ? lockedColour(element, "rich:color", dark)!
      : picked && NAME.test(picked) ? { name: picked } : name && NAME.test(name) && words === shown(holder) ? { name, given } : { name: words, value: words, given }) })
  } else if (name && NAME.test(name) && (holder === 0 || shown(0) === shown(holder))) rows.push({ ...row, name })
  // A long formatted text of the kit can draw a colour that no class of the block sets.
  else if (value && isText && (isShort || isInput || component === "part" || !/^[A-Z]/.test(tag)))
    rows.push({ ...row, ...(read(part, "color") === undefined ? lockedColour(chain[part].element, "color", dark)! :
      { name: value, value, given: value !== drawnColour(chain[part].element.parentElement!, "color") }) })
  const own = chain.filter(({ target }, index) => !index || target.loc === link)
  const box = own.at(-1)!
  const others = USES.slice(2).flatMap((use) => use === "border-color" && border ? borderRow(box.element, box.target, border, edits, dark) : blockRows(own.map(({ target }) => target), edits, dark, (target) => own.find((part) => part.target === target)?.element, true, [use]))
  if (!others.some(({ places }) => places[0].use === "background-color") && ["transparent", null].includes(read(chain.indexOf(box), "background-color") as string | null)) {
    // A tag of the kit puts the class of the block in place of its own; over the CSS of the block no pick is sure to win,
    // but over the CSS of a pasted section it is.
    const drawn = drawnColour(box.element, "background-color") === around(box.element, "background-color") ? undefined : lockedColour(box.element, "background-color", dark)
    others.unshift({ places: [{ use: "background-color", target: box.target }], dark, ...drawn, ...(drawn && { given: true, locked: !isPasted(box.element) && !replaces(box.target) }) })
  }
  return [...rows, ...others]
}

/** The sides whose border has a width. */
export const borderSides = (widths?: Partial<Record<(typeof SIDES)[number], unknown>>): SideUse[] =>
  SIDES.flatMap((side) => parseFloat(String(widths?.[side])) > 0 ? `border-${side}-color` as const : [])

/** A name of the site can also be a text size (`text-heading`): the writer takes it as a colour for the background only. */
export function takesColour(use: ColourUse, name: string): boolean {
  return colourSuffix(`${COLOUR_PREFIX[use]}-${name}`, use) === name
}

const hoverOf = (use: ColourUse) => /^(?:hover|rich):/.test(use) ? null : `hover:${use as "color"}` as const
/** The variants and the utility of a class; undefined when it writes to another element than the tag itself. */
function ownParts(token: string) {
  const [, variants, utility] = /^((?:(?:[^:[\]()]|\[[^\]]*\]|\([^)]*\))+:)*)(.+)$/.exec(token) ?? []
  return utility && !/(?:^|:)(?:after|before|placeholder|\*\*?|\[[^\]]*[_>][^\]]*\]):/.test(variants) ? [variants, utility] : undefined
}
/** The variants of a class that colours the same property of the tag itself; undefined for every other class. */
const variantsOf = (token: string, use: ColourUse) => {
  const [variants, utility] = ownParts(token) ?? []
  return !utility || colourSuffix(utility.replace(/^!|!$/g, ""), use.replace("hover:", "") as ColourUse) === null ? undefined : variants
}
/** A pick of a colour of the block changes the mode that is seen. No, when something else could not stay as it is:
 *  a condition of the tag, or a class that a new `dark:` class would hide and that no class of dark mode can keep. That
 *  class can also come from the part of the site: `at` gives all elements that share the classes of the tag. */
export const takesOwn = ({ places, dark, given, name }: ColourRow, edits: PendingEdits, at: (target: PendingTweakTarget) => Element[]) => places.every(({ use, target }) => {
  if (target.conditionalClassTokens?.some((token) => variantsOf(token, use) !== undefined)) return false
  if ((!dark && fixedSiteMode() === "light") || colourOf(target, `dark:${use}`, edits) !== null) return true
  const hover = hoverOf(use)
  if (hover && [hover, `dark:${hover}` as const].some((axis) => colourOf(target, axis, edits) === undefined)) return false
  // The same class with `dark:` stays on top of a new one: an input has it for the look while somebody types (tag-styles.ts).
  if (target.sourceClassTokens.some((token) => !/^(?:hover:)?$|(?:^|:)dark:/.test(variantsOf(token, use) ?? "") && !target.sourceClassTokens.includes(`dark:${token}`))) return false
  const own = [...target.sourceClassTokens, ...(target.originalSourceClassTokens ?? []),
    ...Object.entries(edits[target.loc] ?? {}).map(([axis, edit]) => isColour(axis) && emitScopedSpacingUtility(axis, edit!.suffix, "desktop"))]
  // Without a colour of its own in light, dark mode keeps the one that all these elements get from the site or from round them.
  const keeps = !dark && !use.startsWith("hover:") && colourOf(target, use, edits) === null
  return at(target).every((element) => {
    const others = [...element.classList].filter((token) => !own.includes(token) && !token.startsWith("draft:") && variantsOf(token, use) !== undefined && (keeps || variantsOf(token, use) !== ""))
    return others.join(" ") === (keeps && given ? `${COLOUR_PREFIX[use]}-${name}` : "") && (!keeps || given || drawnColour(element, use) === around(element, use))
  })
})

/** A tag that puts the class of the block in place of its own, and would draw its own again without one. */
const isKit = ({ tag, component }: PendingTweakTarget) => component === "part" || /^(?:Button|KitIcon)$/.test(tag)
/** The changes of one pick: one step for Undo. The site's colour follows light and dark
 *  itself, so the `dark:` class leaves. It stays with the new name for an opacity of its own, or to show at all.
 *  `own`, a colour of the block: only the mode that is seen changes. Without a name the colour leaves, in both modes. */
export function pickColour({ places, name: shown, dark, given, hide, show = [] }: ColourRow, name: string | null, edits: PendingEdits, own = false, at: (target: PendingTweakTarget) => Element[] = () => []): EditRow[] {
  if (name === null && hide) return hide
  return [...show, ...places.flatMap(({ use, target }) => {
    const change = (axis: ColourAxis, suffix: string | null) => lookRow(target, axis, suffix)
    const night = `dark:${use}` as const
    const [plain, other] = [use, night].map((axis) => colourOf(target, axis, edits))
    const both = dark || fixedSiteMode() !== "light"
    const siteAtNight = at(target).some(({ classList }) => [...classList].some((token) => colourSuffix(token, night) !== null))
    // In dark mode a class of all sides draws over the plain class of one side.
    const wide = isSide(use) ? colourOf(target, "dark:border-color", edits) : null
    /** The classes of one mode for single sides that this row does not show. */
    const sides = (mode: "" | "dark:") => use !== "border-color" ? [] : SIDES.map(sideUse).filter((side) => !places.some((place) => place.use === side)).flatMap((side) => {
      const name = colourOf(target, `${mode}${side}`, edits)
      return opacity(name) === undefined ? [] : [{ side, axis: `${mode}${side}` as const, name: name! }]
    })
    if (name === null) {
      // Without a class the site's part would draw its own background again after Save, also the one it has in dark mode only.
      if (isKit(target)) {
        const givenAtNight = other !== null || (both && siteAtNight)
        return [...(plain !== "transparent" ? [change(use, "transparent")] : []), ...(givenAtNight && other !== "transparent" ? [change(night, "transparent")] : [])]
      }
      const goes = !!plain && plain !== "transparent"
      return [...(goes ? [change(use, null)] : []), ...(other && (goes || other !== "transparent") ? [change(night, null)] : [])]
    }
    const kept = opacity(plain) ?? opacity(shown) ?? ""
    const hover = hoverOf(use)
    if (own) {
      const next = change(dark ? night : use, name + (dark ? opacity(other) ?? kept : kept))
      if (!dark && !both) return [next]
      if (show.length) {
        // No border in the other mode: it shows none after this pick, also under the pointer.
        const under = dark ? hover : `dark:${hover!}` as const
        return [next, change(dark ? use : night, "transparent"), ...(under && colourOf(target, under, edits) !== null ? [change(under, "transparent")] : [])]
      }
      if (withoutOpacity((dark && other) || plain || "") === name) return []
      if (other || (!dark && wide !== null)) return [next]
      // The first `dark:` class of this use: in light it keeps the colour of dark mode. It also draws over `hover:`.
      const old = plain ?? (given ? shown! : isWords(use) ? "inherit" : "transparent")
      const under = hover && colourOf(target, `dark:${hover}`, edits) === null && colourOf(target, hover, edits)
      return [next, ...(dark || hidesHover(target, use, edits) ? [] : [change(night, old), ...sides("").flatMap(({ side, name }) => colourOf(target, `dark:${side}`, edits) === null ? change(`dark:${side}`, name) : [])]), ...(under ? [change(`dark:${hover}`, under)] : [])]
    }
    // A colour in dark mode only: light stays as it is.
    const rest = sides(dark ? "" : "dark:").map((side) => change(side.axis, name + opacity(side.name)))
    if (dark && !show.length && opacity(plain) === undefined && opacity(other) !== undefined) return [change(night, name + opacity(other)), ...rest]
    // A dark class that the site gives, or one of all sides, would draw over the plain one.
    const over = both && (wide !== null || siteAtNight && other === null || isKit(target) && other !== null)
    const last = opacity(other) ?? opacity(wide) ?? kept
    return [change(use, name + kept), ...rest, ...(other || over ? [change(night, last === kept && !over && !hidesHover(target, use, edits) ? null : name + last)] : [])]
  })]
}

const SCREEN = /^(?:max-)?(?:sm|md|lg|xl|2xl):/
/** The colours that tags hold for some screen sizes only: a pick never changes these classes. */
export const screenColours = (targets: readonly PendingTweakTarget[], use: ColourUse) => targets.flatMap(({ sourceClassTokens }) =>
  sourceClassTokens.flatMap((token) => (SCREEN.test(token) && colourSuffix(token.replace(SCREEN, ""), use)) || []))

const KEPT = /^(?:inherit|transparent|current)$/
/** What a colour name stands for in CSS. */
export function colourValue(name: string, site: readonly SiteColour[]): string {
  const [, share] = NAME.exec(name)?.[1]?.match(/([\d.]+%?)/) ?? []
  if (share) {
    const percent = share.endsWith("%") ? share : `${name.endsWith("]") ? Number(share) * 100 : share}%`
    return `color-mix(in oklab, ${colourValue(name.slice(0, name.lastIndexOf("/")), site)} ${percent}, transparent)`
  }
  if (KEPT.test(name)) return name.replace("current", "currentcolor")
  if (name.startsWith("(")) return `var(${name.slice(1, -1).replace(/^color:/, "")})`
  if (name.startsWith("[")) return name.slice(1, -1).replace(/^color:/, "").replaceAll("_", " ")
  return site.find((colour) => colour.name === name)?.value ?? `var(--color-${name})`
}

/** The classes of a part's own that a change pushed out, for each time that it is drawn and each kind of change. The
 *  browser no longer has them once the change is saved, so the editor keeps them as long as its history, for Undo. */
export type PushedOut = Map<string, string[]>

/** Draws the colours of the draft in the canvas as they will be after Save: the class itself
 *  changes, so `hover:`, `dark:` and screen sizes of the paste still win. A site colour that the
 *  block did not use before has no CSS yet, so it gets a rule here. It stands after all of Tailwind's:
 *  its weight gives it the rank of the class. The answer takes all of it away. */
export function paintColours(doc: Document, rows: readonly EditRow[], site: readonly SiteColour[], pushedOut: PushedOut = new Map()): () => void {
  const undo: (() => void)[] = []
  const rules = new Set<string>()
  const order = (row: EditRow) => (COLOUR_AXES as readonly string[]).indexOf(row.axis)
  for (const { axis, edit } of rows.toSorted((a, b) => order(a) - order(b))) {
    if (!isLook(axis) || axis === "picture") continue
    const colour = colourName(edit.suffix)
    const next = edit.remove ? [] : [emitScopedSpacingUtility(axis, edit.suffix, "desktop")]
    // The two classes that None and a first border add can have no CSS yet either.
    if (next[0] === "border") rules.add(":where(.border) { border-width: 1px; border-style: solid; }")
    if (next[0] === "ring-0") rules.add(".ring-0 { --tw-ring-shadow: 0 0 #0000; }")
    if (next[0] === "border-none") rules.add(".border-none { --tw-border-style: none; border-style: none; }")
    if (axis === "opacity" && next.length) rules.add(`.${next[0]} { opacity: ${edit.suffix}%; }`)
    if (isColour(axis) && next.length && (KEPT.test(colour) || site.some(({ name }) => name === withoutOpacity(colour)))) {
      const name = `.${next[0].replace(/[^\w-]/g, "\\$&")}`
      const [dark, hover] = [axis.startsWith("dark:"), axis.includes("hover:")]
      // Over a normal background, under the `dark:` and `focus:` that Tailwind ranks after `hover:`.
      const selector = dark ? `${name}${darkVariant()}${hover ? ":where(:hover)" : ""}` : hover ? `${name}:where(:hover)`
        // In `.prose` the rule needs the weight of a class: `.prose` sets a colour itself.
        : `:where(${name}), .prose:where(${name})`
      const colours = `${axis.replace(/^.*:/, "")}: ${colourValue(colour, site)};`
      const rule = isRich(axis) ? `${dark ? selector : name} { ${RICH_WORDS} { ${colours} } }` : `${selector} { ${colours} }`
      rules.add(hover ? `@media (hover: hover) { ${rule} }` : rule)
    }
    const isOwn = (token: string) => edit.target.component === "part" && !edit.target.sourceClassTokens.includes(token)
    for (const [index, element] of elementsOf(doc, edit.target).entries()) {
      const key = `${edit.target.sourcePath ?? edit.target.loc} ${index} ${axis}`
      // A removal takes only what stands on the tag: a class of the part's own stays after Save too.
      const replaced = [...element.classList].filter((token) => scopedSpacingSuffix(token, axis, "desktop") !== null && !(edit.remove && isOwn(token)))
      if (replaced.some(isOwn)) pushedOut.set(key, replaced.filter(isOwn))
      // React writes the whole list: once it has drawn the saved source the mark is gone, and the new class stays.
      const mark = `draft:${axis}`
      element.classList.remove(...replaced)
      const drawn = edit.remove ? (pushedOut.get(key) ?? []).filter((token) => !element.classList.contains(token)) : next
      element.classList.add(...drawn, mark)
      undo.push(() => {
        if (!element.classList.contains(mark)) return
        element.classList.remove(...drawn, mark)
        element.classList.add(...replaced)
      })
    }
  }
  if (rules.size) {
    const style = doc.createElement("style")
    style.textContent = `@layer utilities { ${[...rules].join(" ")} }`
    doc.body.append(style)
    undo.push(() => style.remove())
  }
  return () => undo.forEach((step) => step())
}
