import { canAxisGoNegative } from "./capabilities"
import { isSpacingSuffix } from "./write"
import { CORNER_AXES, type StyleAxis, type CornerAxis } from "./map-target"
import { spacingScopePrefix, type SpacingScreen as TweakScope } from "./responsive-spacing"

export const cornerProperties = {
  "rounded-tl": "border-top-left-radius",
  "rounded-tr": "border-top-right-radius",
  "rounded-bl": "border-bottom-left-radius",
  "rounded-br": "border-bottom-right-radius",
} as const

export function isCorner(axis: string): axis is CornerAxis {
  return CORNER_AXES.some((corner) => corner === axis)
}

export function operationGroup(axis: StyleAxis) {
  return isCorner(axis) ? `radius:${axis}` as const : `spacing:${axis}` as const
}

export const TWEAK_SCOPE_LABELS: Record<TweakScope, string> = {
  desktop: "Desktop (lg and up)",
  tablet: "Tablet (md to below lg)",
  mobile: "Mobile (below md)",
}

export function scopedSpacingSuffix(token: string, axis: StyleAxis, scope: TweakScope): string | null {
  const prefix = spacingScopePrefix(scope)
  if (!token.startsWith(prefix)) return null
  const match = new RegExp(`^(-?)${axis}-(.+)$`).exec(token.slice(prefix.length))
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

export function emitScopedSpacingUtility(
  axis: StyleAxis,
  suffix: string,
  scope: TweakScope
): string {
  const prefix = spacingScopePrefix(scope)
  if (isCorner(axis)) return `${prefix}${axis}-[${Number(suffix) * 4}px]`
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
