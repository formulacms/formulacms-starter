import { canAxisGoNegative } from "./capabilities"
import { isSpacingSuffix } from "./write"
import { mergeTailwindClasses } from "@/lib/design-system/tw-merge"
import { COLOUR_AXES, COLOUR_PREFIX, CORNER_AXES, SITE_CORNER, SPACING_AXES, TEXT_AXES, type ColourAxis, type StyleAxis, type CornerAxis, type TextAxis } from "./map-target"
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

export function isText(axis: string): axis is TextAxis {
  return TEXT_AXES.some((text) => text === axis)
}

export function isColour(axis: string): axis is ColourAxis {
  return COLOUR_AXES.some((colour) => colour === axis)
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

/** The colour alone, also of a suffix that is a whole `hover:dark:` class. */
export const colourName = (suffix: string) => suffix.replace(/^hover:dark:bg-/, "")

// `text-` is also a colour, an alignment and a wrap: read only the forms written below.
const textForms: Record<TextAxis, RegExp> = {
  text: /^\[([1-9]\d*)px\]$/,
  leading: /^\[((?:[1-9]\d*|0(?=\.\d*[1-9]))(?:\.\d{1,3})?)\]$/,
}

/** The number a text class holds: whole px, or a ratio of up to three decimals. */
export function textSuffix(axis: TextAxis, value: number): string | null {
  const scale = axis === "text" ? 1 : 1000
  const steps = Math.round(value * scale)
  return steps > 0 && Number.isSafeInteger(steps) ? String(steps / scale) : null
}

export function operationGroup(axis: StyleAxis) {
  if (isColour(axis)) return `colour:${axis}` as const
  if (isText(axis)) return `typography:${axis}` as const
  return isCorner(axis) || axis === SITE_CORNER ? `radius:${axis}` as const : `spacing:${axis}` as const
}

export const TWEAK_SCOPE_LABELS: Record<TweakScope, string> = {
  desktop: "Desktop (lg and up)",
  tablet: "Tablet (md to below lg)",
  mobile: "Mobile (below md)",
}

export function scopedSpacingSuffix(token: string, axis: StyleAxis, scope: TweakScope): string | null {
  if (isColour(axis)) return scope === "desktop" ? colourSuffix(token, axis) : null
  const prefix = spacingScopePrefix(scope)
  if (!token.startsWith(prefix)) return null
  const match = new RegExp(`^(-?)${axis}-(.+)$`).exec(token.slice(prefix.length))
  if (isText(axis)) return (match && !match[1] && textForms[axis].exec(match[2])?.[1]) || null
  if (axis === SITE_CORNER) return match && !match[1] && match[2] === "lg" ? "lg" : null
  // The editor stores quarter-rem steps. Radius utilities require a length,
  // so accept only the exact whole-pixel form emitted below.
  if (isCorner(axis)) {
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
    [...SPACING_AXES, ...CORNER_AXES, SITE_CORNER, ...TEXT_AXES].some((axis) => scopedSpacingSuffix(token, axis, scope) !== null)
  )
}

export function emitScopedSpacingUtility(
  axis: StyleAxis,
  suffix: string,
  scope: TweakScope
): string {
  if (isColour(axis)) return suffix.startsWith("hover:dark:") ? suffix : `${COLOUR_PREFIX[axis]}-${suffix}`
  const prefix = spacingScopePrefix(scope)
  if (isText(axis)) return `${prefix}${axis}-[${suffix}${axis === "text" ? "px" : ""}]`
  if (isCorner(axis)) return `${prefix}${axis}-[${Number(suffix) * 4}px]`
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
