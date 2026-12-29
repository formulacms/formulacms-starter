import { scanCss, type CssNode } from "@/lib/design-system/css-scan"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import type { BorderAxis, StyleAxis, TextAxis } from "./map-target"

/** Theme lengths in rem (px theme declarations are normalized at the CSS root size). */
export type SpacingScreenSizes = Readonly<Record<string, number>>
export function spacingScreenSizes(...stylesheets: string[]): SpacingScreenSizes {
  const sizes: Record<string, number> = {}
  function visit(nodes: CssNode[], theme = false) {
    for (const node of nodes) {
      if (node.kind === "at-block") visit(node.children, node.name === "theme")
      if (!theme || node.kind !== "declaration" || !node.property.startsWith("--breakpoint-")) continue
      const name = node.property.slice(13)
      if (name === "*" && node.value === "initial") { for (const key of Object.keys(sizes)) delete sizes[key]; continue }
      const match = /^(\d+(?:\.\d+)?)(rem|px)$/.exec(node.value)
      if (match) sizes[name] = Number(match[1]) / (match[2] === "px" ? 16 : 1)
      else delete sizes[name]
    }
  }
  for (const css of stylesheets) visit(scanCss(css).nodes)
  return sizes
}

export const SPACING_SCOPES = ["desktop", "mobile", "tablet"] as const
export type SpacingScreen = (typeof SPACING_SCOPES)[number]

function spacingBoundaries(sizes: SpacingScreenSizes) {
  const { md, lg } = sizes
  if (!(md > 0 && lg > md)) throw new Error("The theme needs ascending md and lg breakpoints.")
  return { md: md * 16, lg: lg * 16 }
}

export function spacingScopeAtWidth(width: number, sizes: SpacingScreenSizes): SpacingScreen {
  const { md, lg } = spacingBoundaries(sizes)
  return width < md ? "mobile" : width < lg ? "tablet" : "desktop"
}

export function spacingPreviewWidths(sizes: SpacingScreenSizes): Record<SpacingScreen, number> {
  const { md, lg } = spacingBoundaries(sizes)
  // Keep the approved proportions when an owner moves a boundary.
  const tablet = Math.ceil(md)
  if (tablet >= lg) throw new Error("The theme needs a whole-pixel tablet preview width.")
  return {
    mobile: Math.floor(md * (390 / 768)),
    tablet,
    desktop: Math.ceil(lg * 1.25),
  }
}

const rangeVariants: Record<SpacingScreen, string> = {
  mobile: "max-md:",
  tablet: "md:max-lg:",
  desktop: "lg:",
}

// Each saved value has its own utility. Giving it one self-selector with
// higher specificity preserves even later overlapping breakpoint variants,
// without moving existing classes or emitting an important declaration.
const editVariant = "[&&&]"
// The one exception: the size and the line height of a formatted text. Its words
// stand in a `.prose` of their own, and the CSS file of a From code block sets both
// there, in a later layer. Only an important declaration reaches them.
const richVariant = "[&>.prose]"

export function spacingScopePrefix(scope: SpacingScreen, rich = false): string {
  return `${rangeVariants[scope]}${rich ? richVariant : editVariant}:`
}

const spacingSides: Record<string, string> = {
  rounded: "abcd", "rounded-t": "ab", "rounded-b": "cd", "rounded-l": "ac", "rounded-r": "bd",
  "rounded-tl": "a", "rounded-tr": "b", "rounded-bl": "c", "rounded-br": "d",
  border: "trbl", "border-x": "rl", "border-y": "tb", "border-t": "t", "border-r": "r", "border-b": "b", "border-l": "l",
  "border-s": "rl", "border-e": "rl", "border-bs": "tb", "border-be": "tb",
  p: "trbl", px: "rl", py: "tb", pt: "t", pr: "r", pb: "b", pl: "l",
  ps: "rl", pe: "rl", pbs: "tb", pbe: "tb",
  m: "trbl", mx: "rl", my: "tb", mt: "t", mr: "r", mb: "b", ml: "l",
  ms: "rl", me: "rl", mbs: "tb", mbe: "tb",
  gap: "xy", "gap-x": "x", "gap-y": "y",
}
const singlePseudoClass = /^(?:first|last|only|odd|even|empty|hover|focus|focus-visible|focus-within|active|disabled|enabled|checked|visited)$/

function classParts(token: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < token.length; index++) {
    const char = token[index]
    if (char === "\\") index++
    else if (char === "[" || char === "(") depth++
    else if (char === "]" || char === ")") depth--
    else if (char === ":" && depth === 0) {
      parts.push(token.slice(start, index))
      start = index + 1
    }
  }
  return [...parts, token.slice(start)]
}

/** Fallback for a margin whose authored value is known before a computed keyword is available. */
export function hasUnambiguousAutoMargin(
  tokens: readonly string[],
  axis: "mt" | "mr" | "mb" | "ml",
  scope: SpacingScreen
): boolean {
  const prefix = spacingScopePrefix(scope)
  let hasActiveAuto = false
  for (const token of tokens) {
    if (SPACING_SCOPES.some((screen) => screen !== scope && token.startsWith(spacingScopePrefix(screen)))) continue
    const variants = classParts(token)
    const utility = variants.pop()!.replace(/^!|!$/g, "")
    if (/^\[margin(?:-[a-z-]+)?:/.test(utility)) return false
    const margin = /^-?(m(?:[xytrblse]|bs|be)?)-(.+)$/.exec(utility)
    if (!margin || !spacingSides[margin[1]].includes(axis[1])) continue
    // Without a computed keyword, do not guess which competing rule wins.
    if (margin[2] !== "auto" && margin[2] !== "[auto]") return false
    if (!variants.length || token.startsWith(prefix)) hasActiveAuto = true
  }
  return hasActiveAuto
}

const containerWidthVariant = /^@(?:min|max)-\[\d+(?:\.\d+)?(?:rem|px)\]$/

function screenInterval(variants: readonly string[], sizes: SpacingScreenSizes) {
  let min = 0
  let max = Infinity
  for (const variant of variants) {
    const size = sizes[variant.replace(/^max-/, "")]
    if (typeof size !== "number") continue
    if (variant.startsWith("max-")) max = Math.min(max, size)
    else min = Math.max(min, size)
  }
  return { min, max }
}

/** Whether a class sets the same property as a text cell. `text-` is also a
 *  colour, an alignment and a wrap; tailwind-merge knows which ones are sizes. */
function setsTextProperty(utility: string, axis: TextAxis): boolean {
  if (/^\[(?:font-size|line-height|font):/.test(utility))
    return utility.startsWith("[font:") || utility.startsWith(axis === "text" ? "[font-size:" : "[line-height:")
  if (utility.startsWith("leading-")) return axis === "leading"
  if (!utility.startsWith("text-") || mergeTailwindClasses(`${utility} text-[1px]`) !== "text-[1px]") return false
  // A bracket size sets no line height; a named size and `/7` do.
  return axis === "text" || !/^text-\[[^\]]*\]$/.test(utility)
}
/** `border`, `border-x`, `border-l`... of a class that sets a border width. `border-` is also a colour,
 *  a line style and a table's spacing: tailwind-merge knows a width. */
function borderWidth(utility: string): string | undefined {
  const name = /^border(?:-(?:[xytrblse]|bs|be))?(?=-|$)/.exec(utility)?.[0]
  return name && mergeTailwindClasses(`${utility} border-[1px]`) === "border-[1px]" ? name : undefined
}

/** Whether a class gives a side its border width, on a screen of `width` rem or without one at some size. */
export function givesBorder(token: string, axis: BorderAxis, width?: number, sizes: SpacingScreenSizes = {}): boolean {
  const variants = classParts(token)
  const name = borderWidth(variants.pop()!.replace(/^!|!$/g, ""))
  if (!name || !spacingSides[name].includes(axis.slice(-1))) return false
  const { min, max } = screenInterval(variants, sizes)
  return width === undefined || (min <= width && width < max &&
    variants.every((variant) => variant === editVariant || Object.hasOwn(sizes, variant.replace(/^max-/, ""))))
}
const savedTextClass = /^(?:text-\[\d+px\]|leading-\[[\d.]+\])$/
/** A variant that sets the paragraphs of a formatted text themselves (`prose-p:`, `[&_p]:`, `**:`): what stands round them gives way. */
const onParagraphs = /^(?:prose-p|\*\*|\[&(?:.*_|.+>)(?:p|\*)\])$/

/** Refuse only when a possibly active, competing utility cannot be overridden safely. */
export function unsafeSpacingOverride(
  tokens: readonly string[],
  axis: StyleAxis,
  scope: SpacingScreen,
  sizes?: SpacingScreenSizes
): boolean {
  const range = rangeVariants[scope].slice(0, -1).split(":")
  const rich = axis === "rich:text" || axis === "rich:leading"
  const text = axis === "text" || axis === "rich:text" ? "text" : axis === "leading" || axis === "rich:leading" ? "leading" : null
  return tokens.some((token) => {
    const parts = classParts(token)
    // Saved by the editor: each screen has its own.
    if (rich && SPACING_SCOPES.some((screen) => token.startsWith(spacingScopePrefix(screen, true))) && savedTextClass.test(parts.at(-1)!.replace(/!$/, ""))) return false
    const raw = parts.pop()!
    const important = raw.startsWith("!") || raw.endsWith("!") || /!_?important/i.test(raw)
    const utility = raw.replace(/^!|!$/g, "")
    const radius = axis.startsWith("rounded")
    const border = axis.startsWith("border")
    const other = border ? borderWidth(utility) : radius
      ? /^(rounded(?:-[trbl]{1,2})?)(?:-|$)/.exec(utility)?.[1]
      : /^-?(gap-[xy]|[pm][a-z]*|gap)-/.exec(utility)?.[1]
    const arbitraryProperty = border
      ? /^\[border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-width)?:/.test(utility) && "border"
      : radius
      ? /^\[border(?:-[a-z]+)*-radius:/.test(utility) && "radius"
      : /^\[(padding|margin|gap|column-gap|row-gap)(?:-[a-z-]+)?:/.exec(utility)?.[1]
    const family = axis.startsWith("gap") ? "gap" : axis[0]
    const overlaps = other?.startsWith(family) &&
      [...(spacingSides[other] ?? "")].some((side) => spacingSides[axis].includes(side))
    if (text ? !setsTextProperty(utility, text) : !overlaps && !(arbitraryProperty && arbitraryProperty.includes(
      border ? "border" : radius ? "radius" : family === "gap" ? "gap" : family === "p" ? "padding" : "margin"
    ))) return false

    if (sizes) {
      const active = screenInterval(range, sizes)
      const existing = screenInterval(parts, sizes)
      if (Math.max(active.min, existing.min) >= Math.min(active.max, existing.max)) return false
    }
    // The words of a formatted text stand inside the tag: a class of the tag itself gives way.
    if (rich) return parts.some((part) => onParagraphs.test(part)) || (important && parts.some((part) => /^\[&[>_ ]|^\*/.test(part)))
    // Tailwind's explicit child variants and simple descendant selectors write
    // to other elements. They do not compete for the selected host's value.
    if (parts.some((part) => /^(?:\*|\*\*|before|after|placeholder|marker|selection)$/.test(part) || /^\[&[>_][^,]*\]$/.test(part))) return false
    if (parts.includes(editVariant)) {
      // A saved longhand can coexist with a broader saved value. Replacing the
      // broader value with a single shorthand would leave that side unchanged.
      const sameRange = parts.join(":") === [...range, editVariant].join(":")
      if (!sameRange) {
        return !SPACING_SCOPES.some((screen) =>
          parts.join(":") === spacingScopePrefix(screen).slice(0, -1)
        )
      }
      if (text) return important || !savedTextClass.test(utility)
      return important || (other !== axis && (spacingSides[other ?? ""]?.length ?? 0) <= spacingSides[axis].length)
    }
    const state = parts.filter((part) => {
      const name = part.replace(/^max-/, "")
      // The Hero title sizes itself with `min-[25rem]:[font-size:...]`. A width
      // query adds no specificity, so a saved text class wins over it.
      if (text && /^(?:min|max)-\[/.test(part)) return false
      return !((sizes && Object.hasOwn(sizes, name)) || /^(?:sm|md|lg|xl|2xl)$/.test(name) || containerWidthVariant.test(part))
    })
    return important || (!text && Boolean(arbitraryProperty)) || state.length > (border ? 0 : 1) ||
      state.some((part) => !singlePseudoClass.test(part))
  })
}
