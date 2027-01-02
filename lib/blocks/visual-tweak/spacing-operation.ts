import { canAxisGoNegative } from "./capabilities"
import { isSpacingSuffix } from "./write"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import { BORDER_AXES, COLOUR_AXES, COLOUR_PREFIX, CORNER_AXES, LINE_AXES, PICTURE_AXES, RICH_TEXT_AXES, SITE_CORNER, SPACING_AXES, TEXT_AXES, THEME_AXIS, type BorderAxis, type ColourAxis, type LineAxis, type PictureAxis, type RichTextAxis, type StyleAxis, type CornerAxis, type TextAxis, type ThemeAxis } from "./map-target"
import { CONTAINER_THEMES } from "@/lib/site/container-theme"
import { SPACING_SCOPES, spacingScopePrefix, type SpacingScreen as TweakScope } from "./responsive-spacing"

export const cornerProperties = {
  "rounded-tl": "border-top-left-radius",
  "rounded-tr": "border-top-right-radius",
  "rounded-bl": "border-bottom-left-radius",
  "rounded-br": "border-bottom-right-radius",
} as const

export function isCorner(axis: string): axis is CornerAxis {
  return CORNER_AXES.some((corner) => corner === axis)
}

export const borderProperties = {
  "border-t": "border-top-width",
  "border-r": "border-right-width",
  "border-b": "border-bottom-width",
  "border-l": "border-left-width",
} as const

export function isBorder(axis: string): axis is BorderAxis {
  return Object.hasOwn(borderProperties, axis)
}

export function isText(axis: string): axis is TextAxis | RichTextAxis {
  return [...TEXT_AXES, ...RICH_TEXT_AXES].some((text) => text === axis)
}

/** A look of the words of a formatted text, not of the tag around them. */
export const isRich = (axis: string) => axis.includes("rich:")
export const plainText = (axis: TextAxis | RichTextAxis) => axis.replace("rich:", "") as TextAxis

export function isColour(axis: string): axis is ColourAxis {
  return COLOUR_AXES.some((colour) => colour === axis)
}

export function isLine(axis: string): axis is LineAxis {
  return LINE_AXES.some((line) => line === axis)
}

export const isPicture = (axis: string): axis is PictureAxis => PICTURE_AXES.some((picture) => picture === axis)

/** A look that the editor changes for all screen sizes at once. */
export const isLook = (axis: string): axis is ThemeAxis | ColourAxis | LineAxis | PictureAxis => axis === THEME_AXIS || isColour(axis) || isLine(axis) || isPicture(axis)

/** `border`: 1, `border-dashed`: dashed, a `ring` without a number: ring. A `border-none` of one screen size takes nothing away that None could not. */
function lineSuffix(token: string, axis: LineAxis): string | null {
  if (axis === "border-width") return token === "border" ? "1" : token === "border-0" ? "0" : null
  if (axis === "ring") { const width = /^ring(?:-(\d+|\[[\d.]+px\]))?$/.exec(token); return width && (width[1] ?? "ring") }
  const prefix = axis.slice(0, -"style".length)
  const style = token.startsWith(prefix) ? token.slice(prefix.length) : ""
  return /^(?:solid|dashed|dotted|double)$/.test(style) || (style === "none" && axis === "border-style") ? style : null
}

/** The colour of a plain class (`text-indigo-600`: `indigo-600`), else null.
 *  `text-` is also a size or an alignment: tailwind-merge knows a colour.
 *  `hover:dark:` means `dark:hover:`. The answer is then the whole class, so that Save and Undo keep the exact one. */
export function colourSuffix(token: string, axis: ColourAxis): string | null {
  const prefix = COLOUR_PREFIX[axis]
  const usual = token.replace(/^hover:dark:/, "dark:hover:")
  return usual.startsWith(`${prefix}-`) && mergeTailwindClasses(`${prefix}-primary ${usual}`) === usual
    ? usual === token ? token.slice(prefix.length + 1) : token
    : null
}

/** The property of a colour class, before the colour. */
const COLOUR_START = "(?:text|bg|border(?:-[trbl])?)-"
const [colourStart, lateDark] = [new RegExp(`^${COLOUR_START}`), new RegExp(`^hover:dark:${COLOUR_START}`)]
export const withoutProperty = (utility: string) => utility.replace(colourStart, "")
/** The colour alone, also of a suffix that is a whole `hover:dark:` class. */
export const colourName = (suffix: string) => suffix.replace(lateDark, "")

// `text-` is also a colour, an alignment and a wrap: read only the forms written below.
const textForms: Record<TextAxis, RegExp> = {
  text: /^\[([1-9]\d*)px\]$/,
  leading: /^\[((?:[1-9]\d*|0(?=\.\d*[1-9]))(?:\.\d{1,3})?)\]$/,
}

/** The number a text class holds: whole px, or a ratio of up to three decimals. */
export function textSuffix(axis: TextAxis | RichTextAxis, value: number): string | null {
  const scale = plainText(axis) === "text" ? 1 : 1000
  const steps = Math.round(value * scale)
  return steps > 0 && Number.isSafeInteger(steps) ? String(steps / scale) : null
}

export function operationGroup(axis: StyleAxis) {
  if (axis === THEME_AXIS) return `theme:${axis}` as const
  if (isColour(axis)) return `colour:${axis}` as const
  if (isLine(axis)) return `line:${axis}` as const
  if (isPicture(axis)) return `picture:${axis}` as const
  if (isText(axis)) return `typography:${axis}` as const
  if (isBorder(axis)) return `border:${axis}` as const
  return isCorner(axis) || axis === SITE_CORNER ? `radius:${axis}` as const : `spacing:${axis}` as const
}

export const TWEAK_SCOPE_LABELS: Record<TweakScope, string> = {
  desktop: "Desktop (lg and up)",
  tablet: "Tablet (md to below lg)",
  mobile: "Mobile (below md)",
}

export function scopedSpacingSuffix(token: string, axis: StyleAxis, scope: TweakScope): string | null {
  if (axis === THEME_AXIS) return scope === "desktop" ? CONTAINER_THEMES.find((theme) => theme === token) ?? null : null
  if (isColour(axis)) return scope === "desktop" ? colourSuffix(token, axis) : null
  if (isLine(axis)) return scope === "desktop" ? lineSuffix(token, axis) : null
  if (isPicture(axis)) return axis === "opacity" && scope === "desktop" ? /^opacity-(\d{1,2})$/.exec(token)?.[1] ?? null : null
  const prefix = spacingScopePrefix(scope, isRich(axis))
  if (!token.startsWith(prefix)) return null
  if (isText(axis)) {
    const name = plainText(axis)
    const value = token.slice(prefix.length)
    // The words of a formatted text take only the class with its `!`, all other words only the one without.
    const own = isRich(axis) ? /^(.*[^!])!$/.exec(value)?.[1] : value
    return (own?.startsWith(`${name}-`) && textForms[name].exec(own.slice(name.length + 1))?.[1]) || null
  }
  const match = new RegExp(`^(-?)${axis}-(.+)$`).exec(token.slice(prefix.length))
  if (axis === SITE_CORNER) return match && !match[1] && match[2] === "lg" ? "lg" : null
  // The editor stores quarter-rem steps. Radius and border utilities require a
  // length, so accept only the exact whole-pixel form emitted below.
  if (isCorner(axis) || isBorder(axis)) {
    const pixels = match && !match[1] && /^\[(0|[1-9]\d*)px\]$/.exec(match[2])
    return pixels && Number.isSafeInteger(Number(pixels[1])) ? String(Number(pixels[1]) / 4) : null
  }
  if (!match || match[2].includes("!") || !isSpacingSuffix(match[2]) || match[2].startsWith("-") ||
      (match[1] && !canAxisGoNegative(axis))) return null
  return `${match[1]}${match[2]}`
}

/** A class that the block editor itself writes: one value for one screen size.
 *  Not a colour: the words of a link take the colour of the link. */
export function isEditorClass(token: string): boolean {
  return SPACING_SCOPES.some((scope) =>
    [...SPACING_AXES, ...CORNER_AXES, SITE_CORNER, ...BORDER_AXES, ...TEXT_AXES, ...RICH_TEXT_AXES].some((axis) => scopedSpacingSuffix(token, axis, scope) !== null)
  )
}

/** Save refuses a change of an axis that a class of a condition sets too, also while that condition is off. */
export const heldByCondition = (conditional: readonly string[] = [], axis: StyleAxis, scope: TweakScope) =>
  conditional.some((token) => scopedSpacingSuffix(token, axis, scope) !== null)

export function emitScopedSpacingUtility(
  axis: StyleAxis,
  suffix: string,
  scope: TweakScope
): string {
  if (axis === THEME_AXIS) return suffix
  if (isColour(axis)) return suffix.startsWith("hover:dark:") ? suffix : `${COLOUR_PREFIX[axis]}-${suffix}`
  if (isLine(axis)) return axis === "border-width" ? suffix === "0" ? "border-0" : "border" : axis === "ring" ? suffix === "ring" ? suffix : `ring-${suffix}` : `${axis.slice(0, -"style".length)}${suffix}`
  if (isPicture(axis)) return `opacity-${suffix}`
  const prefix = spacingScopePrefix(scope, isRich(axis))
  if (isText(axis)) return `${prefix}${plainText(axis)}-[${suffix}${plainText(axis) === "text" ? "px" : ""}]${isRich(axis) ? "!" : ""}`
  if (isCorner(axis) || isBorder(axis)) return `${prefix}${axis}-[${Number(suffix) * 4}px]`
  if (axis === SITE_CORNER) return `${prefix}${axis}-${suffix}`
  const negative = suffix.startsWith("-")
  const magnitude = negative ? suffix.slice(1) : suffix
  const sign = negative && canAxisGoNegative(axis) ? "-" : ""
  return `${prefix}${sign}${axis}-${sign || !negative ? magnitude : "0"}`
}

export function findExpectedSpacingUtility(
  classTokens: readonly string[],
  axis: StyleAxis,
  scope: TweakScope
): string | null {
  const matches = classTokens.filter((token) => scopedSpacingSuffix(token, axis, scope) !== null)
  return matches.length === 1 ? matches[0] : null
}

/** Where the theme of a container writes its background and its text colour: directly behind its own class, the text colour
 *  also behind a background that stands there. The number of classes before that place, without a theme undefined. */
export function placeBehindTheme(classTokens: readonly string[], axis: StyleAxis): number | undefined {
  const theme = classTokens.findIndex((token) => scopedSpacingSuffix(token, THEME_AXIS, "desktop") !== null) + 1
  if (!theme || (axis !== "background-color" && axis !== "color")) return undefined
  return axis === "color" && colourSuffix(classTokens[theme] ?? "", "background-color") !== null ? theme + 1 : theme
}
