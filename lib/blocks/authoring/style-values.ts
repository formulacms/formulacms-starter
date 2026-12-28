import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import ts from "typescript"
import { scanCss, walkCss } from "@/lib/design-system/css-scan"
import { buildDesignSystemInventory, type InventoryDeclaration } from "@/lib/design-system/inventory"
import { siteCss } from "@/lib/site/generated-outputs"

/**
 * Turns the design's values (custom-property declarations) into the content of
 * a block's own style file (`custom.css`, layer `site-blocks`). One shared
 * function checks the values; the AI never writes a selector, a dark rule or a
 * value that is not in the pasted design (item style file pattern, rules 2-7).
 */

export type StyleFileResult =
  | { ok: true; css: string; dropped: string[] }
  | { ok: false; errors: string[] }

/** Names the editor's own controls use inside the block wrapper (page preview:
 *  components/admin/page-live-preview-canvas.tsx selection ring, "Edit block"
 *  button, preview-inline-editor.tsx outline). The file never sets them. */
export const EDITOR_NAMES = ["--primary", "--primary-foreground", "--ring"]

const TEXT_SIZES = "xs|sm|base|lg|xl|[2-9]xl"
const SIZE_RE = new RegExp(`^--text-(?:${TEXT_SIZES})$`)
const SIZE_LINE_RE = new RegExp(`^--text-(?:${TEXT_SIZES})--line-height$`)
const TAILWIND_NAMESPACE_RE =
  /^--(?:color|text|font|spacing|radius|shadow|inset-shadow|drop-shadow|leading|tracking|breakpoint|container|animate|ease|blur|perspective|aspect|tw)(?:-|$)/
const HEX_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const COLOR_FN_RE =
  /^(?:rgba?|hsla?|oklch|oklab)\(\s*[0-9.+-]+%?(?:deg)?(?:[\s,/]+[0-9.+-]+%?(?:deg)?){2,3}\s*\)$/i
const LENGTH_RE = /^-?(?:\d+\.?\d*|\.\d+)(?:rem|em|px|%|vw|vh)$|^0$/
const LENGTH_FN_RE = /^(?:clamp|min|max|calc)\([0-9a-z.%+\-*/(),\s]+\)$/
const LENGTH_WORDS = new Set(["clamp", "min", "max", "calc", "rem", "em", "px", "vw", "vh"])
const NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)$/
const FORBIDDEN_RE = /[{}<>\\]|@|!\s*important|\bvar\(|\burl\(/i

const isColor = (v: string) => HEX_RE.test(v) || COLOR_FN_RE.test(v)
type ReaderKind = "length" | "color" | "track" | "leading" | "background-size"
const READER_KINDS: Record<string, ReaderKind> = Object.fromEntries([
  ..."p px py ps pe pt pr pb pl m mx my ms me mt mr mb ml gap gap-x gap-y w min-w max-w h min-h max-h basis inset inset-x inset-y start end top right bottom left space-x space-y".split(" ").map((u) => [u, "length"]),
  ..."bg text border".split(" ").map((u) => [u, "color"]),
  ...["grid-cols", "grid-rows"].map((u) => [u, "track"]),
  ["leading", "leading"],
]) as Record<string, ReaderKind>
const PADDING_UTILITIES = new Set("p px py ps pe pt pr pb pl".split(" "))
const CONTAINERS: Record<string, number> = { "3xs": 16, "2xs": 18, xs: 20, sm: 24, md: 28, lg: 32, xl: 36, "2xl": 42, "3xl": 48, "4xl": 56, "5xl": 64, "6xl": 72, "7xl": 80 }
const TRACK_ATOM = String.raw`(?:\d*\.?\d+(?:fr|rem|em|px|%|vw|vh)|0|auto|min-content|max-content)`
const TRACK_PART = String.raw`(?:${TRACK_ATOM}|minmax\(\s*${TRACK_ATOM}\s*,\s*${TRACK_ATOM}\s*\))`
const TRACK_REPEAT = String.raw`repeat\(\s*(?:[1-9]\d*|auto-fit|auto-fill)\s*,\s*${TRACK_PART}(?:\s+${TRACK_PART})*\s*\)`
const TRACK_RE = new RegExp(String.raw`^(?:${TRACK_PART}|${TRACK_REPEAT})(?:\s+(?:${TRACK_PART}|${TRACK_REPEAT}))*$`)
const isTrackList = (v: string) => TRACK_RE.test(v) && (!isLength(v) || /\s/.test(v))

/** Values of supported Tailwind scale classes present in the source. */
function scaleValues(paste: string): Set<string> {
  const values = new Set<string>()
  const clean = paste.replace(/\[[^\[\]"'`]*\]:|-\[[^\[\]"'`]*\]/g, "")
  for (const match of clean.matchAll(/(?:^|[\s"'`{:])(-?)(p|px|py|ps|pe|pt|pr|pb|pl|m|mx|my|ms|me|mt|mr|mb|ml|gap|gap-x|gap-y|w|min-w|max-w|h|min-h|max-h|space-x|space-y|grid-cols|grid-rows)-([a-z0-9.]+)(?=$|[\s"'`}<>])/g)) {
    const [, negative, utility, suffix] = match as unknown as [string, string, string, string]
    if (READER_KINDS[utility] === "track") {
      if (!negative && /^[1-9]\d*$/.test(suffix)) values.add(squash(`repeat(${suffix}, minmax(0, 1fr))`))
    } else if (utility === "max-w" && !negative && CONTAINERS[suffix] !== undefined) {
      values.add(`${CONTAINERS[suffix]}rem`)
    } else if (!(negative && PADDING_UTILITIES.has(utility)) && /^(?:\d+|\d*\.\d+)$/.test(suffix)) {
      const n = Number(suffix) * 0.25 * (negative ? -1 : 1)
      values.add(`${n}rem`)
      if (n === 0) values.add("0")
    }
  }
  return values
}
function isLength(v: string): boolean {
  if (LENGTH_RE.test(v)) return true
  if (!LENGTH_FN_RE.test(v)) return false
  const open = [...v].filter((c) => c === "(").length
  return open === [...v].filter((c) => c === ")").length &&
    (v.match(/[a-z]+/g) ?? []).every((word) => LENGTH_WORDS.has(word))
}

/** Names that the CSS of the site points a Tailwind colour at (`--color-X: var(--Y)` gives `--Y`),
 *  the class names of those colours (`X`, as in `text-X`), and every name it defines.
 *  Read by code, never from a hand list. */
function readSiteNames(root: string): { colors: Set<string>; classes: Set<string>; defined: Set<string> } | null {
  let css: string
  try {
    css = siteCss(root)
  } catch {
    return null
  }
  const colors = new Set<string>()
  const classes = new Set<string>()
  for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*var\((--[a-z0-9-]+)\)/g)) {
    classes.add(m[1]!)
    colors.add(m[2]!)
  }
  const defined = new Set<string>()
  for (const m of css.matchAll(/(--[a-z][a-z0-9-]*)\s*:/g)) defined.add(m[1]!)
  return { colors, classes, defined }
}

export type SiteColour = {
  name: string
  value: string
  /** Known, not offered: a second name for the variable of an earlier one, or a colour of the shadcn side bar, which is not for a block. */
  second?: true
  /** A colour of the block itself: a pick of it changes one mode only. */
  own?: true
}

/** The colours of the site: every `--color-X` of its CSS with the value that its class uses.
 *  Left out: what only an `admin-` layer defines. The order is the one in which the CSS gives the variables their values. */
export function siteColours(css: string): SiteColour[] {
  const all = buildDesignSystemInventory([{ path: "app/globals.css", content: css }]).declarations
  const inTheme = (d: InventoryDeclaration) => d.atRuleContext.some((rule) => rule.name === "theme")
  const named = (name: string) => all.filter((d) => d.name === name)
  const isPublic = (d: InventoryDeclaration) => !d.layerPath.some((layer) => layer.startsWith("admin-"))
  const target = (value: string) => /^var\((--[\w-]+)\)$/.exec(value.trim())?.[1]
  /** The variable behind `name` on a public page, in light and in dark. */
  const behind = (name: string, seen: string[] = []): string => {
    const values = named(name).filter(isPublic)
    const scoped = values.filter((d) => d.selectorPath.some((selector) => selector.includes("[data-public-ui]")))
    // A value of site/styles goes over all of formulacms, and its value for light holds in dark too.
    const own = scoped.filter((d) => d.layerPath.includes("site-public"))
    const isLight = (d: InventoryDeclaration) => d.selectorPath.some((selector) => selector.split(",").some((part) => !part.includes(".dark")))
    const light = own.findLast(isLight)
    const used = light ? [light, own.findLast((d) => !isLight(d)) ?? light] : scoped.length ? scoped : values
    const next = new Set(used.map((d) => target(d.value)))
    const [only] = next
    return next.size === 1 && only && !seen.includes(only) ? behind(only, [...seen, name]) : name
  }
  const first = new Map<string, string>()
  const colours = new Map<string, SiteColour & { order: number }>()
  for (const { name, value } of all.filter((d) => inTheme(d) && /^--color-[a-z][\w-]*$/.test(d.name) && d.value.trim() !== "initial")) {
    const variable = behind(name)
    if (named(variable).length && !named(variable).some(isPublic)) continue
    if (!first.has(variable)) first.set(variable, name)
    const own = target(value) ?? name
    const order = all.findIndex((d) => d.name === own && !inTheme(d))
    colours.set(name, { name: name.slice("--color-".length), value: value.trim(), order: order < 0 ? all.length : order,
      ...(first.get(variable) !== name || /^--color-sidebar\b/.test(name) ? { second: true as const } : {}) })
  }
  return [...colours.values()].sort((a, b) => a.order - b.order).map(({ name, value, second }) => ({ name, value, second }))
}

/** Every `(--name)` use in a renderer: Tailwind 4 forms such as `text-(--x)`, `text-(length:--x)`. */
export function rendererNameUses(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "")
  return [...code.matchAll(/\b((?:[a-z0-9-]+:)*)([a-z]+(?:-[a-z]+)*)-\((?:([a-z-]+):)?(--[A-Za-z_][\w-]*)\)/g)].map((m) => ({
    cls: m[0].slice(m[1]!.length),
    utility: m[2]!,
    hint: m[3],
    name: m[4]!,
  }))
}

/** The `(--x)` names a renderer uses that nothing defines (verify-block and the builder share this). */
export function undefinedRendererNames(source: string, setNames: ReadonlySet<string>, root = process.cwd()): string[] {
  const defined = readSiteNames(root)?.defined ?? new Set<string>()
  return [...new Set(rendererNameUses(source)
    .filter((u) => !setNames.has(u.name) && !defined.has(u.name))
    .map((u) => `${u.cls} uses ${u.name} but the block's style values do not set it`))]
}

/** OKLCH chroma of a colour value, or null when it cannot be read. */
export function colorChroma(value: string): number | null {
  const v = value.trim().toLowerCase()
  const lch = /^oklch\(\s*[0-9.]+%?\s+([0-9.]+)/.exec(v)
  if (lch) return Number(lch[1])
  const lab = /^oklab\(\s*[0-9.]+%?\s+(-?[0-9.]+)\s+(-?[0-9.]+)/.exec(v)
  if (lab) return Math.hypot(Number(lab[1]), Number(lab[2]))
  let rgb: number[] | null = null // sRGB channels, 0-255
  const hsl = /^hsla?\(\s*([0-9.]+)(?:deg)?[\s,]+([0-9.]+)%[\s,]+([0-9.]+)%/.exec(v)
  if (hsl) {
    const [h, sat, lum] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100]
    const f = (n: number) => {
      const k = (n + h / 30) % 12
      return 255 * (lum - sat * Math.min(lum, 1 - lum) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
    }
    rgb = [f(0), f(8), f(4)]
  } else if (HEX_RE.test(v)) {
    const d = v.slice(1)
    const x = d.length <= 4 ? [...d.slice(0, 3)].map((c) => c + c).join("") : d.slice(0, 6)
    rgb = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16))
  } else {
    const m = /^rgba?\(\s*([0-9.]+)[\s,]+([0-9.]+)[\s,]+([0-9.]+)/.exec(v)
    if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3])]
  }
  if (!rgb) return null
  const [r, g, b] = rgb.map((c) => {
    const u = Math.min(1, Math.max(0, c / 255))
    return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return Math.hypot(
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  )
}

const squash = (s: string) =>
  s.replace(/\s+/g, " ").replace(/\s*([,()])\s*/g, "$1").trim().toLowerCase()

/** True when the value appears in the pasted design (whitespace collapsed, case ignored, on token edges).
 *  A minus sign before the match is part of the pasted number: `12px` is not found inside `-12px`. */
function inPaste(value: string, paste: string): boolean {
  const needle = squash(value)
  const hay = squash(paste)
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
    const before = hay[at - 1] ?? " "
    const after = hay[at + needle.length] ?? " "
    if (!/[\w.#-]/.test(before) && !/[\w.%]/.test(after)) return true
  }
  return false
}

function parseDeclarations(text: string): { decls: [string, string][]; errors: string[] } {
  const errors: string[] = []
  const decls: [string, string][] = []
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, "")
  if (FORBIDDEN_RE.test(clean))
    errors.push("the style values may hold only `--name: value;` lines (no selector, brace, @ rule, !important, var(), url(), <, > or backslash)")
  for (const line of clean.split(/[;\n]/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^(--[a-z][a-z0-9-]*)\s*:\s*(.+)$/.exec(line)
    if (!m) errors.push(`"${line}" is not a \`--name: value;\` line`)
    else if (decls.some(([n]) => n === m[1])) errors.push(`${m[1]} is set twice`)
    else decls.push([m[1]!, m[2]!.trim()])
  }
  return { decls, errors }
}

type NameUse = ReturnType<typeof rendererNameUses>[number]
function readerKind(u: NameUse): ReaderKind | "unsupported" | undefined {
  const base = READER_KINDS[u.utility]
  if (base === undefined) return undefined
  if (u.hint === undefined) return base
  if (u.hint === "length") {
    if (u.utility === "bg" || u.utility === "text" || u.utility === "border" || base === "length" || base === "leading") return "length"
  }
  if (u.hint === "size") {
    if (u.utility === "text") return "length"
    if (u.utility === "bg") return "background-size"
  }
  if (u.hint === "color" && base === "color") return "color"
  return "unsupported"
}
/** One element of the renderer that sets a background, with the text colours that sit on it
 *  (its own and its descendants', down to the next element that sets a background). */
type Surface = { root: boolean; bg: string[]; text: string[] }

const prefixOf = (u: NameUse) => u.utility.split("-")[0]
const isColorUse = (u: NameUse) => u.hint === undefined || u.hint === "color"

/** Every string in an element's `className` (a string, a template or a `cn()` call). */
function classText(opening: ts.JsxOpeningLikeElement): string {
  const parts: string[] = []
  const collect = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) parts.push(node.text)
    ts.forEachChild(node, collect)
  }
  for (const attr of opening.attributes.properties)
    if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === "className" && attr.initializer) collect(attr.initializer)
  return parts.join(" ")
}

/** Only complete, static class attribute values are evidence from the paste.
 * Unlike renderer surface inspection, dynamic string fragments cannot prove a token. */
function pastedTextDefaults(paste: string, root: string): Map<string, string> {
  const sizes = new Set<string>()
  const file = ts.createSourceFile("paste.tsx", paste, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const token = new RegExp(`^(?:[a-z0-9-]+:)*text-(${TEXT_SIZES})$`)
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) &&
      (node.name.text === "className" || node.name.text === "class") && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer
      if (value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))) {
        for (const word of value.text.split(/\s+/)) {
          const match = token.exec(word)
          if (match) sizes.add(`--text-${match[1]}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  const defaults = new Map<string, string>()
  if (sizes.size === 0) return defaults
  // Any mention of the complete property name requires literal evidence,
  // regardless of quoting, computed keys or var() references. Collect the full
  // name so a size and its line-height partner remain independent.
  const overrides = new Set(paste.match(/(?<![\w-])--text-[\w-]+/g) ?? [])
  try {
    const installed = createRequire(join(root, "package.json"))
    const scan = scanCss(readFileSync(installed.resolve("tailwindcss/theme.css"), "utf8"))
    if (scan.issues.length > 0) return defaults
    walkCss(scan.nodes, (node) => {
      if (node.kind !== "declaration" || overrides.has(node.property)) return
      const size = node.property.replace(/--line-height$/, "")
      if (sizes.has(size) && (SIZE_RE.test(node.property) || SIZE_LINE_RE.test(node.property)))
        defaults.set(node.property, node.value.trim())
    })
  } catch {
    // Missing installed theme is no evidence; preserve the existing refusal.
  }
  return defaults
}

const themeValue = (value: string) => value.trim().replace(/\s+/g, " ").replace(/\s*([()/])\s*/g, "$1")

/** The renderer's surfaces, read from its JSX tree. Each text colour sits on the nearest element
 *  above it that sets a background; text above every background is `loose`. The renderer's
 *  outer element is the `root`. */
function surfacesOf(
  body: string,
  site: { colors: Set<string>; classes: Set<string> },
  isOwn: (name: string) => boolean
): { surfaces: Surface[]; loose: string[] } {
  const file = ts.createSourceFile("renderer.tsx", `const r = <>${body}</>`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const surfaces: Surface[] = []
  const loose: string[] = []
  const siteClass = (token: string, utility: "bg" | "text") => {
    const m = new RegExp(`^!?${utility}-([a-z0-9-]+)(?:/.+)?!?$`).exec(token)
    return m !== null && site.classes.has(m[1]!)
  }
  const walk = (node: ts.Node, inside: boolean, current: Surface | null) => {
    let here = current
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null
    if (opening) {
      const text = classText(opening)
      const uses = rendererNameUses(text).filter(isColorUse)
      const tokens = text.split(/\s+/).filter(Boolean).map((t) => t.slice(t.lastIndexOf(":") + 1))
      const bg = uses.filter((u) => prefixOf(u) === "bg")
      if (bg.some((u) => isOwn(u.name) || site.colors.has(u.name)) || tokens.some((t) => siteClass(t, "bg"))) {
        here = { root: !inside, bg: bg.filter((u) => isOwn(u.name)).map((u) => u.name), text: [] }
        surfaces.push(here)
      }
      for (const u of uses.filter((x) => prefixOf(x) === "text"))
        if (isOwn(u.name)) (here?.text ?? loose).push(u.name)
    }
    ts.forEachChild(node, (child) => walk(child, inside || opening !== null, here))
  }
  walk(file, false, null)
  return { surfaces, loose }
}

/** Build the block's style file: light values on `[data-block]`, dark rules made by code. */
export function buildBlockStyleFile(input: {
  type: string
  declarations: string
  rendererBody: string
  pasteText: string
  root?: string
}): StyleFileResult {
  const { type, rendererBody, pasteText } = input
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type)) return { ok: false, errors: [`"${type}" is not a block type`] }
  const { decls, errors } = parseDeclarations(input.declarations)
  if (errors.length > 0) return { ok: false, errors }
  const root = input.root ?? process.cwd()
  const uses = rendererNameUses(rendererBody)
  for (const u of uses)
    if (readerKind(u) === "unsupported") errors.push(`${u.cls} uses an unsupported type hint`)
  if (errors.length > 0) return { ok: false, errors }
  if (decls.length === 0) {
    // No values, but the renderer may still read names nobody defines: refuse before any write.
    const missing = undefinedRendererNames(rendererBody, new Set(), root)
    return missing.length > 0 ? { ok: false, errors: missing } : { ok: true, css: "", dropped: [] }
  }
  const site = readSiteNames(root)
  if (!site) return { ok: false, errors: ["app/globals.css could not be read, so the site's names are unknown"] }

  const scales = scaleValues(pasteText)
  const kept: [string, string][] = []
  const dropped: string[] = []
  let pastedDefaults: Map<string, string> | undefined
  for (const [name, value] of decls) {
    const kind = EDITOR_NAMES.includes(name) ? "editor"
      : site.colors.has(name) ? "site"
      : SIZE_RE.test(name) ? "size"
      : SIZE_LINE_RE.test(name) ? "sizeLine"
      : TAILWIND_NAMESPACE_RE.test(name) || site.defined.has(name) ? "refused"
      : "own"
    if (kind === "editor") errors.push(`${name} is used by the editor's own controls inside the block; use a block-own name`)
    else if (kind === "refused") errors.push(`${name} belongs to the site or to Tailwind; only site colour names, --text-<size> and block-own names may be set`)
    else {
      const leadingUse = kind === "own" && uses.some((u) => u.name === name && u.utility === "leading")
      const unitless = kind === "sizeLine" || (kind === "own" && /line-height$/.test(name))
      const ok = kind === "site" ? isColor(value)
        : kind === "size" ? isLength(value)
        : unitless && !leadingUse ? NUMBER_RE.test(value) || isLength(value)
        : isColor(value) || isLength(value) || isTrackList(value) || (leadingUse && NUMBER_RE.test(value)) ||
          (uses.some((u) => u.name === name && readerKind(u) === "background-size") && /^(?:cover|contain|auto)$/.test(value))
      if (!ok) errors.push(`${name}: "${value}" is not a colour, a length, a track list or (for a line height) a number`)
      else if (!inPaste(value, pasteText) && !scales.has(squash(value))) {
        let matchesDefault = false
        if (kind === "size" || kind === "sizeLine") {
          pastedDefaults ??= pastedTextDefaults(pasteText, root)
          const installed = pastedDefaults.get(name)
          matchesDefault = installed !== undefined && themeValue(installed) === themeValue(value)
        } else if (kind === "own") {
          pastedDefaults ??= pastedTextDefaults(pasteText, root)
          matchesDefault = [...pastedDefaults.values()].some((installed) => themeValue(installed) === themeValue(value))
        }
        if (!matchesDefault) errors.push(`${name}: "${value}" is not in the pasted design`)
      }
      if (kind === "size" && !decls.some(([n]) => n === `${name}--line-height`))
        errors.push(`${name} needs ${name}--line-height: set its line height from the design, or, when the design writes none, use a block-own size name text-(length:--x)`)
      if (kind === "own" && !uses.some((u) => u.name === name)) dropped.push(name)
      else kept.push([name, value])
      if (ok) for (const u of uses.filter((x) => x.name === name)) {
        const reader = readerKind(u)
        const valid = reader === "length" ? isLength(value) && !(PADDING_UTILITIES.has(u.utility) && /^-/.test(value))
          : reader === "color" ? isColor(value)
          : reader === "track" ? isTrackList(value)
          : reader === "leading" ? isLength(value) || NUMBER_RE.test(value)
          : reader === "background-size" ? isLength(value) || /^(?:cover|contain|auto)$/.test(value)
          : true
        const label = reader === "color" ? "colour" : reader === "track" ? "track list" : reader === "leading" ? "line height" : reader === "background-size" ? "background size" : "length"
        if (!valid) errors.push(`${u.cls} reads ${name} as a ${label} but it is set to "${value}"`)
      }
    }
  }
  for (const m of undefinedRendererNames(rendererBody, new Set(kept.map(([n]) => n)), root)) errors.push(m)
  const keepLight = new Set<string>()
  if (errors.length === 0) {
    // Surfaces that keep their light colours in dark (item style file pattern, rule 7).
    const valueOf = new Map(kept)
    const chromaOf = (n: string) => {
      const v = valueOf.get(n)
      return v !== undefined && isColor(v) ? (colorChroma(v) ?? 1) : null
    }
    const neutral = (n: string) => (chromaOf(n) ?? Infinity) < 0.03
    const coloured = (n: string) => (chromaOf(n) ?? -1) >= 0.03
    const { surfaces, loose } = surfacesOf(rendererBody, site, (n) => valueOf.has(n) && !site.colors.has(n))
    const elsewhere = new Set(loose.filter(neutral))
    const bgNames = new Set<string>()
    const textNames = new Set(loose)
    for (const s of surfaces) {
      s.bg.forEach((n) => bgNames.add(n))
      s.text.forEach((n) => textNames.add(n))
      // A coloured background keeps its light colours, and so do the block-own text names on it. A site
      // text name there follows the site in dark (best effort; see supported-limits.md). An inner
      // background that holds coloured text keeps its colours too; the outer element keeps today's
      // mapping to the site's dark background.
      const tinted = !s.root && s.bg.some(neutral) && s.text.some(coloured)
      if (s.bg.some(coloured) || tinted) {
        s.text.filter(neutral).forEach((n) => keepLight.add(n))
        if (tinted) s.bg.filter(neutral).forEach((n) => keepLight.add(n))
      } else [...s.bg, ...s.text].filter(neutral).forEach((n) => elsewhere.add(n))
    }
    for (const n of keepLight)
      if (elsewhere.has(n)) errors.push(`use one name per surface: ${n} is used on a surface that keeps its light colours in dark mode, and on another surface`)
    for (const n of bgNames)
      if (textNames.has(n) && neutral(n)) errors.push(`use one name per role: ${n} is both a background and a text colour`)
  }
  if (errors.length > 0) return { ok: false, errors }
  if (kept.length === 0) return { ok: true, css: "", dropped }

  const selector = `[data-block="${type}"]`
  const dark: string[] = []
  for (const [name, value] of kept) {
    if (site.colors.has(name)) dark.push(`${name}: inherit;`)
    else if (isColor(value) && (colorChroma(value) ?? 1) < 0.03 && !keepLight.has(name)) {
      const use = ["bg", "text", "border", "divide", "outline"].flatMap((p) =>
        uses.filter((u) => u.name === name && u.hint !== "length" && u.utility.split("-")[0] === p))[0]
      const targets: Record<string, string> = { bg: "--card", text: "--muted-foreground", border: "--border", divide: "--border", outline: "--border" }
      const to = targets[use?.utility.split("-")[0] ?? ""]
      if (to) dark.push(`${name}: var(${to});`)
    }
  }
  const block = (sel: string, lines: string[]) => `${sel} {\n${lines.map((l) => `  ${l}`).join("\n")}\n}\n`
  const css =
    `/* Design values for the "${type}" block. The dark rules are made by code. */\n` +
    block(selector, kept.map(([n, v]) => `${n}: ${v};`)) +
    (dark.length > 0 ? `\n${block(`.dark ${selector}`, dark)}` : "")
  return { ok: true, css, dropped }
}

/** The one call the admin and the terminal CLI share: the file text for an answer, or an
 *  Error whose text is the refusal (it goes back to the model, or to the owner's failure panel). */
export function styleSourceOrRefusal(input: Parameters<typeof buildBlockStyleFile>[0]): string {
  const result = buildBlockStyleFile(input)
  if (!result.ok) throw new Error(`Style values refused: ${result.errors.join("; ")}`)
  return result.css
}
