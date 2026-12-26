import { canonicalizeRendererBody } from "./canonicalize"
import { validateRendererHeadings } from "./renderer-heading-rule"
import type { RendererHeadingFieldAccess } from "./renderer-heading-rule"
import { HEAVY_INTERACTION_PACKAGES, RENDERER_UNSAFE_RULES } from "./renderer-safety"

interface LintRule {
  re: RegExp
  msg: string
}

const ARBITRARY_VALUE_RE =
  /\b(?:[a-z0-9-]+:)*(?:(?:drop|inset|text|scroll)-)?(?:w|min-w|max-w|h|min-h|max-h|text|leading|tracking|bg|border|ring|fill|stroke|outline|decoration|shadow|inset|left|right|top|bottom|m|mx|my|mt|mr|mb|ml|p|px|py|pt|pr|pb|pl|gap|gap-x|gap-y|translate-x|translate-y|aspect|grid-cols|grid-rows|basis|flex|rounded)-\[[^\]]+\]/g

const unsignedNumber = /^(?:\d+(?:\.\d+)?|\.\d+)$/
const unit = "px|rem|em|vh|vw|vmin|vmax|[sld]v[hw]|ch|ex|pt|cm|mm|in"
const amount = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`
const dimension = new RegExp(`^[+-]?${amount}(${unit}|%|deg)?$`)

// More than one plain value, or a function: each form is read whole, and nothing else passes.
const size = `${amount}(?:${unit}|%)`
// No unit of the screen: the shadow of the root paints outside the block, over the blocks beside it.
const length = `(?:0|${amount}(?:px|rem|em))`
const track = String.raw`(?:0|${size}|auto|(?!0*\.?0*fr)${amount}fr)`
const tint = String.raw`(?:#(?:[\da-fA-F]{3,4}|[\da-fA-F]{6}|[\da-fA-F]{8})|(?:rgba?|hsla?|oklch|oklab)\((?:[\d.,%_]|none|deg)+(?:/(?:[\d.,%_]|none|deg)+)?\))`
const colour = new RegExp(`^${tint}$`)
// The two offsets, the blur and the spread. Only the blur may not be negative. Tailwind reads a value that starts with a colour as only that.
const shadow = `-?${length}_-?${length}(?:_${length}(?:_-?${length})?)?(?:_${tint})?`
const forms: [name: RegExp, value: RegExp][] = [
  [/^grid-(?:cols|rows)$/, new RegExp(`^${track}(?:_${track})*$`)],
  [/^shadow$/, new RegExp(`^${shadow}$`)],
  [/^(?:(?:min-|max-)?[wh]|p[xytrblse]?|gap(?:-[xy])?)$/, new RegExp(`^calc\\(${size}(?:(?:_[+-]_|[+-])${size})+\\)$`)],
]
/** The one property in brackets that a class may set. */
const circle = new RegExp(`((?:^|:)!?)\\[clip-path:circle\\((?:0|${size})\\)\\](?=!?$)`)

// Keep literal utilities and named variants. Brackets belong only to the
// final utility, never to a selector, property or breakpoint, apart from a clip to a circle.
export function isPlainArbitraryClass(written: string): boolean {
  const token = written.replace(circle, "$1circle")
  if (/^[\w:!./%-]+$/.test(token)) return true
  const parts = token.replace(/^!/, "").split(":")
  const utility = parts.pop()!.replace(/^!|!$/g, "")
  if (!parts.every(part => /^(?:@?[\w-]+)(?:\/[\w-]+)?$/.test(part))) return false
  if (/^@container(?:\/[\w-]+)?$/.test(utility)) return true
  if (/^[\w./%-]+$/.test(utility)) return true

  const match = /^-?([\w-]+)-\[([^\]]+)\]$/.exec(utility)
  if (!match) return false
  const [, name, value] = match
  const size = dimension.exec(value)
  if (size) return size[1] !== "deg" || /^(rotate|skew-x|skew-y)$/.test(name)
  if (colour.test(value)) return true
  if (!utility.startsWith("-") && forms.some(([names, values]) => names.test(name) && values.test(value))) return true
  const ratio = value.split("/")
  return name === "aspect" && ratio.length === 2 && ratio.every(n => unsignedNumber.test(n))
}

// Existing hand-written renderers may size Radix content at runtime.
const radixHeight = /^(?:[a-z0-9-]+:)*(?:h|min-h|max-h)-\[var\(--radix-[a-z0-9-]+\)\]$/

const FIDELITY_RULES: LintRule[] = [
  {
    re: /^\s*["']use client["']/m,
    msg: '`"use client"` directive — public block renderers must stay server-first; isolate real interactions in a child island',
  },
  {
    re: /\bfrom\s+["'](?:convex\/react|sonner|@\/components\/admin\/[^"']+|@\/components\/providers|@\/components\/theme-provider)["']/,
    msg: "client/admin dependency import — public block renderers must not pull Convex React, toasts, admin UI, or global providers into visitor routes",
  },
  {
    re: new RegExp(
      `\\bfrom\\s+["'](?:${HEAVY_INTERACTION_PACKAGES.map((name) =>
        name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
      ).join("|")})["']`
    ),
    msg: "heavy interaction/animation dependency import — public block renderers must not pull animation, carousel, or 3D libraries into visitor routes by default",
  },
  ...RENDERER_UNSAFE_RULES,
]

const QUALITY_WARNINGS: LintRule[] = [
  {
    re: /\bkey=\{(?:index|i|rowIndex|cellIndex)\}/,
    msg: "index-based list key — prefer a stable field-derived key; use index only for static presentation lists with no stable field",
  },
  {
    re: /<section\b(?![^>]*(?:aria-labelledby|aria-label))/,
    msg: "unlabelled section — when a visible heading exists, label the section with aria-labelledby using a stable id derived from block.id",
  },
]

function suggestCompliantClass(className: string): string | null {
  const { changes } = canonicalizeRendererBody(className)
  return changes[0]?.to ?? null
}

function lintArbitraryValues(code: string): string[] {
  const leak = [...code.matchAll(ARBITRARY_VALUE_RE)]
    .map((match) => match[0])
    .find(name => !isPlainArbitraryClass(name) && !radixHeight.test(name))
  if (!leak) return []
  const suggestion = suggestCompliantClass(leak)
  return [
    `renderer style leak: arbitrary Tailwind value — use a standard utility or a supported literal value (found "${leak}")` +
      (suggestion ? `; write "${suggestion}" instead` : ""),
  ]
}

export type RendererSourceLintResult = {
  failures: string[]
  warnings: string[]
}

export function lintRendererSourceTextWithHeadingResolver(
  source: string,
  isInlineRichTextField?: (access: RendererHeadingFieldAccess) => boolean,
  includeFidelityRules = true
): RendererSourceLintResult {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
  const scan = (rules: LintRule[], label: string) =>
    rules.flatMap((rule) => {
      const match = code.match(rule.re)
      return match ? [`${label}: ${rule.msg} (found "${match[0]}")`] : []
    })
  const contentModelFailures = validateRendererHeadings(
    code,
    isInlineRichTextField
  ).map((failure) => `renderer content-model leak: ${failure}`)

  if (!includeFidelityRules) {
    return { failures: contentModelFailures, warnings: [] }
  }

  return {
    failures: [
      ...scan(FIDELITY_RULES, "renderer style leak"),
      ...lintArbitraryValues(code),
      ...contentModelFailures,
    ],
    warnings: scan(QUALITY_WARNINGS, "renderer quality note"),
  }
}

export function lintRendererSourceText(
  source: string
): RendererSourceLintResult {
  return lintRendererSourceTextWithHeadingResolver(source)
}
