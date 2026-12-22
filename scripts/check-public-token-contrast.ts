#!/usr/bin/env tsx
/**
 * Phase 4 - public token WCAG-AA contrast gate.
 *
 * Checks the semantic token pairs used by starter renderers in both themes.
 */

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { scanCss, walkCss } from "../lib/design-system/css-scan"

type Rgb = { r: number; g: number; b: number; alpha?: number }

type ContrastCheck = {
  name: string
  foreground: string
  background: string
  min: number
  backgroundCanvas?: string
  backgroundOpacity?: { light: number; dark: number }
  /** Limit a check to one theme; default is both. */
  themes?: readonly ("light" | "dark")[]
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CSS_PATH = path.join(ROOT, "app/globals.css")

const CHECKS: ContrastCheck[] = [
  {
    name: "named text on mark background",
    foreground: "--public-mark-foreground",
    background: "--public-mark-background",
    min: 4.5,
  },
  ...["background", "card", "popover", "muted", "accent", "sidebar"].map(
    (surface) => ({
      name: `ring on ${surface}`,
      foreground: "--ring",
      background: `--${surface}`,
      min: 3,
    })
  ),
  {
    name: "sidebar ring on sidebar",
    foreground: "--sidebar-ring",
    background: "--sidebar",
    min: 3,
  },
  ...["background", "card", "popover"].flatMap((surface) => [
    {
      name: `input border on ${surface}`,
      foreground: "--input",
      background: `--${surface}`,
      min: 3,
    },
    {
      name: `placeholder on input fill on ${surface}`,
      foreground: "--muted-foreground",
      background: "--input-background",
      backgroundCanvas: `--${surface}`,
      // Inputs are transparent in light mode; dark:bg-input-background/30
      // multiplies the token's existing 15% alpha, retaining the old fill.
      backgroundOpacity: { light: 0, dark: 0.3 },
      min: 4.5,
    },
    {
      name: `placeholder on hovered input fill on ${surface}`,
      foreground: "--muted-foreground",
      background: "--input-background",
      backgroundCanvas: `--${surface}`,
      backgroundOpacity: { light: 0, dark: 0.5 },
      min: 4.5,
    },
  ]),
  ...["success", "warning"].flatMap((status) =>
    ["background", "card"].map((surface) => ({
      name: `${status} text on ${surface}`,
      foreground: `--${status}`,
      background: `--${surface}`,
      min: 4.5,
    }))
  ),
  // Real email-settings surfaces: provider rows use hover/selected bg-accent;
  // status badges use bg-<status>/10 over the card or a selected row.
  ...["success", "warning"].flatMap((status) => [
    {
      name: `${status} text on selected or hovered row (accent)`,
      foreground: `--${status}`,
      background: "--accent",
      min: 4.5,
    },
    ...["background", "card", "accent"].map((surface) => ({
      name: `${status} badge (${status}/10 tint) on ${surface}`,
      foreground: `--${status}`,
      background: `--${status}`,
      backgroundCanvas: `--${surface}`,
      backgroundOpacity: { light: 0.1, dark: 0.1 },
      min: 4.5,
    })),
  ]),
  // Destructive status: Badge variant="destructive" (bg-destructive/10, dark
  // /20) and plain text-destructive, both on email-settings cards.
  ...["background", "card"].flatMap((surface) => [
    {
      name: `destructive text on ${surface}`,
      foreground: "--destructive",
      background: `--${surface}`,
      min: 4.5,
    },
    {
      name: `destructive badge (destructive/10, dark /20 tint) on ${surface}`,
      foreground: "--destructive",
      background: "--destructive",
      backgroundCanvas: `--${surface}`,
      backgroundOpacity: { light: 0.1, dark: 0.2 },
      min: 4.5,
    },
  ]),
  // Sonner rich-colour toasts, light theme. Text comes from the
  // sonner-rich-text-contrast block; backgrounds are Sonner 2.0.8's fixed
  // light --<type>-bg values (hsl 143/85/96, 208/100/97, 49/100/97, 359/100/97).
  ...(
    [
      ["success", "#ecfdf3"],
      ["info", "#f0f8ff"],
      ["warning", "#fffcf0"],
      ["error", "#fff0f0"],
    ] as const
  ).map(([type, background]) => ({
    name: `Sonner 2.0.8 ${type} toast text on its light background`,
    foreground: `--${type}-text`,
    background,
    min: 4.5,
    // Checked under both root themes: the light toaster can sit under a
    // `.dark` root, so its declared values must not resolve differently there.
  })),
  {
    name: "text-on-surface on bg-surface",
    foreground: "--foreground",
    background: "--background",
    min: 4.5,
  },
  {
    name: "text-on-surface-muted on bg-surface",
    foreground: "--muted-foreground",
    background: "--background",
    min: 4.5,
  },
  {
    name: "text-on-surface on bg-surface-2",
    foreground: "--foreground",
    background: "--muted",
    min: 4.5,
  },
  {
    name: "text-on-surface-muted on bg-surface-2",
    foreground: "--muted-foreground",
    background: "--muted",
    min: 4.5,
  },
  {
    name: "text-on-surface on bg-surface-3",
    foreground: "--foreground",
    background: "--card",
    min: 4.5,
  },
  {
    name: "text-on-surface-muted on bg-surface-3",
    foreground: "--muted-foreground",
    background: "--card",
    min: 4.5,
  },
  {
    name: "text-brand link on bg-surface",
    foreground: "--brand",
    background: "--background",
    min: 4.5,
  },
  {
    name: "text-brand link on bg-surface-2",
    foreground: "--brand",
    background: "--muted",
    min: 4.5,
  },
  {
    name: "text-brand-foreground on bg-brand",
    foreground: "--brand-foreground",
    background: "--brand",
    min: 4.5,
  },
  {
    name: "text-brand on bg-brand-foreground",
    foreground: "--brand",
    background: "--brand-foreground",
    min: 4.5,
  },
]

/** Read the supported default public surface.
 * This is a gate adapter for our selectors, not a general CSS cascade engine. */
export function extractProperties(
  css: string,
  selector: ":root" | ".dark"
): Map<string, string> {
  const props = new Map<string, string>()
  const publicRoot = "[data-public-ui]"
  const allowed = new Set(
    selector === ":root"
      ? [":root", "[data-public-ui]", publicRoot]
      : [
          ".dark",
          ".dark [data-public-ui]",
          "[data-public-ui].dark",
          "[data-public-ui] .dark",
          `${publicRoot} .dark`,
        ]
  )
  const scan = scanCss(css)
  if (scan.issues.length)
    throw new Error("Cannot check public contrast: invalid stylesheet")
  walkCss(scan.nodes, (node) => {
    if (node.kind !== "rule") return
    // Supported selector lists have no commas inside their functional selectors.
    const selectors = node.selector
      .split(",")
      .map((part) => part.trim().replace(/\s+/g, " "))
    if (!selectors.some((part) => allowed.has(part))) return
    for (const child of node.children) {
      if (child.kind === "declaration" && child.property.startsWith("--")) {
        props.set(child.property, child.value)
      }
    }
  })
  return props
}

function resolveColor(
  props: Map<string, string>,
  name: string,
  stack: string[] = []
): Rgb {
  if (stack.includes(name)) {
    throw new Error(
      `Circular CSS variable reference: ${[...stack, name].join(" -> ")}`
    )
  }

  const raw = name.startsWith("#") ? name : props.get(name)
  if (!raw) throw new Error(`Missing CSS variable ${name}`)

  const hex = raw.match(/^#([0-9a-f]{6})$/i)
  if (hex?.[1]) {
    const channel = (i: number) => {
      const v = Number.parseInt(hex[1]!.slice(i, i + 2), 16) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    }
    return { r: channel(0), g: channel(2), b: channel(4) }
  }

  const varRef = raw.match(/^var\((--[-\w]+)\)$/)
  if (varRef?.[1]) {
    return resolveColor(props, varRef[1], [...stack, name])
  }

  const oklch = raw.match(
    /^oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:deg)?(?:\s*\/\s*([0-9.]+%?))?\s*\)$/
  )
  if (!oklch) {
    throw new Error(`Unsupported color value for ${name}: ${raw}`)
  }

  const l = Number(oklch[1])
  const c = Number(oklch[2])
  const h = Number(oklch[3])
  const alpha = oklch[4]
  return {
    ...oklchToLinearSrgb(l, c, h),
    alpha: alpha
      ? Number.parseFloat(alpha) / (alpha.endsWith("%") ? 100 : 1)
      : 1,
  }
}

function oklchToLinearSrgb(l: number, c: number, hDegrees: number): Rgb {
  const h = (hDegrees * Math.PI) / 180
  const a = c * Math.cos(h)
  const b = c * Math.sin(h)

  const lPrime = l + 0.3963377774 * a + 0.2158037573 * b
  const mPrime = l - 0.1055613458 * a - 0.0638541728 * b
  const sPrime = l - 0.0894841775 * a - 1.291485548 * b

  const lCube = lPrime ** 3
  const mCube = mPrime ** 3
  const sCube = sPrime ** 3

  return {
    r: clamp01(
      4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube
    ),
    g: clamp01(
      -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube
    ),
    b: clamp01(
      -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube
    ),
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function luminance(rgb: Rgb): number {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b
}

function contrast(foreground: Rgb, background: Rgb): number {
  const a = luminance(foreground)
  const b = luminance(background)
  const lighter = Math.max(a, b)
  const darker = Math.min(a, b)
  return (lighter + 0.05) / (darker + 0.05)
}

function formatRatio(ratio: number): string {
  return `${ratio.toFixed(2)}:1`
}

/** CSS alpha compositing happens in encoded sRGB, not linear luminance. */
function composite(color: Rgb, canvas: Rgb, opacity = 1): Rgb {
  const alpha = (color.alpha ?? 1) * opacity
  const encode = (v: number) =>
    v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
  const decode = (v: number) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  const channel = (fg: number, bg: number) =>
    decode(encode(fg) * alpha + encode(bg) * (1 - alpha))
  return {
    r: channel(color.r, canvas.r),
    g: channel(color.g, canvas.g),
    b: channel(color.b, canvas.b),
  }
}

const SONNER_LIGHT_SELECTOR =
  ':root [data-sonner-toaster][data-sonner-theme="light"]'

/** Custom properties from the unlayered Sonner light-text override block. */
function extractSonnerLight(css: string): Map<string, string> {
  const props = new Map<string, string>()
  walkCss(scanCss(css).nodes, (node) => {
    if (
      node.kind !== "rule" ||
      node.selector.trim().replace(/\s+/g, " ") !== SONNER_LIGHT_SELECTOR
    )
      return
    for (const child of node.children)
      if (child.kind === "declaration" && child.property.startsWith("--"))
        props.set(child.property, child.value)
  })
  return props
}

export function evaluateTokenContrast(css: string) {
  const lightProps = extractProperties(css, ":root")
  const darkProps = new Map(lightProps)
  for (const [name, value] of extractProperties(css, ".dark"))
    darkProps.set(name, value)
  for (const [name, value] of extractSonnerLight(css)) {
    lightProps.set(name, value)
    darkProps.set(name, value)
  }
  return (
    [
      ["light", lightProps],
      ["dark", darkProps],
    ] as const
  ).flatMap(([theme, props]) =>
    CHECKS.filter(
      (check) => !check.themes || check.themes.includes(theme)
    ).map((check) => {
      const background = resolveColor(props, check.background)
      const bg = check.backgroundCanvas
        ? composite(
            background,
            resolveColor(props, check.backgroundCanvas),
            check.backgroundOpacity?.[theme]
          )
        : background
      const fg = composite(resolveColor(props, check.foreground), bg)
      return {
        theme,
        name: check.name,
        min: check.min,
        ratio: contrast(fg, bg),
      }
    })
  )
}

function main() {
  const css = fs.readFileSync(CSS_PATH, "utf8")
  const failures: string[] = []
  for (const { theme, name, min, ratio } of evaluateTokenContrast(css)) {
    if (ratio < min)
      failures.push(`${theme} ${name}: ${formatRatio(ratio)} (needs ${min}:1)`)
    else console.log(`✓ ${theme} ${name}: ${formatRatio(ratio)}`)
  }

  if (failures.length > 0) {
    console.error("\n✗ Public token contrast failures:")
    for (const failure of failures) console.error(`  ${failure}`)
    process.exit(1)
  }

  console.log(
    "\n✓ Public token contrast meets WCAG-AA in light and dark themes."
  )
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main()
