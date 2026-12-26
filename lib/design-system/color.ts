/**
 * Just enough colour maths to judge whether text stays readable
 * (Plan 033 Phase 2, ADR-0046).
 *
 * `scripts/check-public-token-contrast.ts` does this for the two selectors it
 * knows by name (`:root` and `.dark`) with an inline `oklch()` regex. The
 * workspace has to answer the same question for whatever register and mode the
 * owner is actually editing, so the maths moves here and the *lookup* stays in
 * `edit.ts` where the inventory lives.
 *
 * The important behaviour is the failure mode: a value this module cannot read
 * returns `null` rather than a guess. The gate then reports "not checked",
 * which is the honest answer — silently passing an unreadable value would make
 * the gate worse than useless.
 */

export interface LinearRgb {
  /** Linear-light sRGB, 0–1. Already through the transfer function. */
  r: number
  g: number
  b: number
}

const NAMED: Record<string, LinearRgb> = {
  white: { r: 1, g: 1, b: 1 },
  black: { r: 0, g: 0, b: 0 },
}

const OKLCH =
  /^oklch\(\s*([0-9.]+)(%?)\s+([0-9.]+)\s+([0-9.]+)(?:deg)?(?:\s*\/\s*[^)]+)?\s*\)$/i
const RGB =
  /^rgba?\(\s*([0-9.]+)%?\s*[,\s]\s*([0-9.]+)%?\s*[,\s]\s*([0-9.]+)%?\s*(?:[,/]\s*[0-9.%]+\s*)?\)$/i
const HEX = /^#([0-9a-f]{3,8})$/i

/** Linear-light sRGB for a CSS colour, or `null` when it is not readable here. */
export function parseColor(value: string): LinearRgb | null {
  const text = value.trim().toLowerCase()
  if (text in NAMED) return NAMED[text]

  const oklch = OKLCH.exec(text)
  if (oklch) {
    const lightness = Number(oklch[1]) / (oklch[2] === "%" ? 100 : 1)
    return oklchToLinearSrgb(lightness, Number(oklch[3]), Number(oklch[4]))
  }

  const rgb = RGB.exec(text)
  if (rgb) {
    return {
      r: srgbToLinear(Number(rgb[1]) / 255),
      g: srgbToLinear(Number(rgb[2]) / 255),
      b: srgbToLinear(Number(rgb[3]) / 255),
    }
  }

  const hex = HEX.exec(text)
  if (hex) return parseHex(hex[1])

  return null
}

function parseHex(digits: string): LinearRgb | null {
  const expanded =
    digits.length === 3 || digits.length === 4
      ? digits
          .slice(0, 3)
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : digits.length === 6 || digits.length === 8
        ? digits.slice(0, 6)
        : null
  if (!expanded) return null
  const channel = (at: number) =>
    srgbToLinear(Number.parseInt(expanded.slice(at, at + 2), 16) / 255)
  return { r: channel(0), g: channel(2), b: channel(4) }
}

function srgbToLinear(channel: number): number {
  const value = clamp01(channel)
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/**
 * Oklch → linear-light sRGB, the same conversion the existing public-token
 * contrast gate uses, kept identical so the two never disagree about a colour.
 */
function oklchToLinearSrgb(
  lightness: number,
  chroma: number,
  hueDegrees: number
): LinearRgb {
  const hue = (hueDegrees * Math.PI) / 180
  const a = chroma * Math.cos(hue)
  const b = chroma * Math.sin(hue)

  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b

  const l = lPrime ** 3
  const m = mPrime ** 3
  const s = sPrime ** 3

  return {
    r: clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function luminance(color: LinearRgb): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
}

/** WCAG contrast ratio between two colours, 1–21. */
export function contrastRatio(a: LinearRgb, b: LinearRgb): number {
  const first = luminance(a)
  const second = luminance(b)
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + 0.05) / (darker + 0.05)
}

/** The WCAG-AA ratio for body text, and the bar this workspace holds a save to. */
export const MINIMUM_CONTRAST = 4.5

export function formatRatio(ratio: number): string {
  return `${ratio.toFixed(2)} to 1`
}
