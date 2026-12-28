#!/usr/bin/env tsx
/**
 * Phase 4 - public token WCAG-AA contrast gate.
 *
 * Checks the semantic token pairs used by starter renderers in both themes.
 */

import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { paintOf, siteColoursOf, type Paint } from "../lib/blocks/authoring/code/dark-version"
import { contrastRatio, parseColor } from "../lib/design-system/color"
import { scanCss, walkCss } from "../lib/design-system/css-scan"
import { readPlace } from "../lib/place"
import { siteCss } from "../lib/site/generated-outputs"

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

/** The values of the default public surface in one theme, as the block checks read them. */
export function extractProperties(css: string, selector: ":root" | ".dark"): Map<string, string> {
  if (scanCss(css).issues.length)
    throw new Error("Cannot check public contrast: invalid stylesheet")
  return siteColoursOf(css)[selector === ":root" ? "light" : "dark"]
}

/** A reason that is printed in the list: this check does not know the colour, so it does not know the contrast. */
class UnreadableColour extends Error {}

function colour(props: Map<string, string>, name: string, stack: string[] = []): Paint {
  if (stack.includes(name))
    throw new UnreadableColour(`circular reference ${[...stack, name].join(" -> ")}`)
  const raw = name.startsWith("#") ? name : props.get(name)
  if (!raw) throw new UnreadableColour(`${name} has no value`)
  const reference = raw.match(/^var\((--[-\w]+)\)$/)
  if (reference?.[1]) return colour(props, reference[1], [...stack, name])
  const paint = paintOf(raw)
  if (!paint) throw new UnreadableColour(`cannot read ${name}: ${raw}`)
  return paint
}

/** Lays a colour over an opaque ground. CSS does this in encoded sRGB, not in linear light. */
function over({ rgb, alpha }: Paint, ground: Paint, opacity = 1): Paint {
  const share = alpha * opacity
  return { rgb: rgb.map((value, i) => value * share + ground.rgb[i]! * (1 - share)) as unknown as Paint["rgb"], alpha: 1 }
}

function contrast(a: Paint, b: Paint): number {
  const [first, second] = [a, b].map(({ rgb }) => parseColor(`rgb(${rgb.join(" ")})`)!)
  return contrastRatio(first!, second!)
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

type Result = { theme: "light" | "dark"; name: string; min: number; ratio: number; unread?: string }

/** `ratio` is 0 for a pair with a colour that this check cannot read; `unread` says which one. */
export function evaluateTokenContrast(css: string): Result[] {
  const lightProps = extractProperties(css, ":root")
  const darkProps = extractProperties(css, ".dark")
  for (const [name, value] of extractSonnerLight(css)) {
    lightProps.set(name, value)
    darkProps.set(name, value)
  }
  return (
    [
      ["light", lightProps, "#ffffff"],
      ["dark", darkProps, "#000000"],
    ] as const
  ).flatMap(([theme, props, browser]) => {
    // A see-through ground shows the page, and a see-through page shows the browser.
    const page = () => over(colour(props, "--background"), colour(props, browser))
    const ground = (name: string) => name === "--background" ? page() : over(colour(props, name), page())
    return CHECKS.filter(
      (check) => !check.themes || check.themes.includes(theme)
    ).map(({ name, min, foreground, background, backgroundCanvas, backgroundOpacity }) => {
      try {
        const bg = backgroundCanvas
          ? over(colour(props, background), ground(backgroundCanvas), backgroundOpacity?.[theme])
          : ground(background)
        return { theme, name, min, ratio: contrast(over(colour(props, foreground), bg), bg) }
      } catch (error) {
        if (!(error instanceof UnreadableColour)) throw error
        return { theme, name, min, ratio: 0, unread: error.message }
      }
    })
  })
}

/** The colours of the admin: those of `app/globals.css` without the values that only the public site has. */
function adminColours(css: string): string {
  return css.replaceAll("[data-public-ui]", "[data-not-the-admin]")
}

/**
 * In this repository every weak pair stops the check. In a site the look belongs to the site owner: a weak pair
 * of the public site is listed with its numbers and stops nothing. Only the admin colours of formulacms still stop.
 */
export function checkTokenContrast(root: string): { good: Result[]; weak: Result[]; stops: Result[] } {
  const results = evaluateTokenContrast(siteCss(root))
  const isWeak = ({ ratio, min }: Result) => ratio < min
  const weak = results.filter(isWeak)
  return {
    good: results.filter((result) => !isWeak(result)),
    weak,
    stops: readPlace(root) !== "child" ? weak
      // The admin has no brand colour.
      : evaluateTokenContrast(adminColours(readFileSync(path.join(root, "app/globals.css"), "utf8")))
        .filter((result) => isWeak(result) && !result.name.includes("text-brand")),
  }
}

const formatRatio = (ratio: number) => `${ratio.toFixed(2)}:1`
const line = ({ theme, name, min, ratio, unread }: Result) =>
  `${theme} ${name}: ${unread ? `not checked, ${unread}` : `${formatRatio(ratio)} (needs ${min}:1)`}`

function main() {
  const { good, weak, stops } = checkTokenContrast(ROOT)
  for (const { theme, name, ratio } of good) console.log(`✓ ${theme} ${name}: ${formatRatio(ratio)}`)

  if (stops.length > 0) {
    console.error("\n✗ Public token contrast failures:")
    for (const result of stops) console.error(`  ${line(result)}`)
    process.exit(1)
  }
  if (weak.length > 0) {
    console.log("\nThe colours of your site are your choice, so this list stops nothing. These pairs are hard to read for some visitors:")
    for (const result of weak) console.log(`  ${line(result)}`)
    return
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
