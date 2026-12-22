import { SaxesParser } from "saxes"

/** Classification bounds, never upload limits. This is not an SVG sanitizer. */
export const ICON_COLOUR_MAX_BYTES = 65_536
const MAX_DEPTH = 32
const MAX_ELEMENTS = 1_024
const SVG_NS = "http://www.w3.org/2000/svg"
export type IconColour = { one: false } | { one: true; light: string }
const NO: IconColour = { one: false }
type Paint = "none" | "currentColor" | string
type State = { name: string; fill: Paint; stroke: Paint; strokeWidth: number }
const NUMBER_SOURCE = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?"
const NUMBER = new RegExp(`^${NUMBER_SOURCE}$`)
const NUMBERS = new RegExp(NUMBER_SOURCE, "g")
const GEOMETRY: Record<string, readonly string[]> = {
  svg: ["viewBox", "width", "height", "preserveAspectRatio"],
  g: [], path: ["d", "pathLength"],
  rect: ["x", "y", "width", "height", "rx", "ry", "pathLength"],
  circle: ["cx", "cy", "r", "pathLength"],
  ellipse: ["cx", "cy", "rx", "ry", "pathLength"],
  line: ["x1", "y1", "x2", "y2", "pathLength"],
  polyline: ["points", "pathLength"], polygon: ["points", "pathLength"],
}
const COMMON = new Set([
  "fill", "stroke", "stroke-width", "fill-rule", "stroke-linecap",
  "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset",
  "opacity", "fill-opacity", "stroke-opacity", "transform",
])
function fail(): never { throw new Error("Unproven SVG") }
function scalar(value: string): number {
  if (!NUMBER.test(value)) fail()
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n) > 1_000_000) fail()
  return n
}
function numbers(value: string): number[] {
  // Reject broken separators and any tokens outside a numeric SVG list.
  if (!value.trim() || /[^\deE+.,\s-]/.test(value) || /,\s*,|^\s*,|,\s*$/.test(value)) fail()
  const tokens = value.match(NUMBERS) ?? []
  if (value.replace(NUMBERS, "").replace(/[,\s]/g, "")) fail()
  return tokens.map(scalar)
}
function paint(value: string): Paint {
  if (value === "none" || value === "currentColor") return value
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) fail()
  const hex = value.slice(1).toLowerCase()
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex}`
}
function pathData(value: string): void {
  if (/[^MmZzLlHhVvCcSsQqTtAa\deE+.,\s-]/.test(value)) fail()
  const segments = value.match(/[MmZzLlHhVvCcSsQqTtAa][^MmZzLlHhVvCcSsQqTtAa]*/g)
  if (!segments || !/^[Mm]/.test(value.trim())) fail()
  const arities: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7 }
  let draws = false
  for (const segment of segments) {
    const command = segment[0].toLowerCase()
    if (command === "z") { if (segment.slice(1).trim()) fail(); continue }
    const ns = numbers(segment.slice(1))
    const arity = arities[command]
    if (!ns.length || ns.length % arity) fail()
    if (command === "a") {
      for (let i = 0; i < ns.length; i += 7) {
        if (ns[i] < 0 || ns[i + 1] < 0 || ![0, 1].includes(ns[i + 3]) || ![0, 1].includes(ns[i + 4])) fail()
      }
    }
    if (command !== "m" || ns.length > 2) draws = true
  }
  if (!draws) fail()
}
function transform(value: string): void {
  let rest = value.trim()
  while (rest) {
    const m = /^(matrix|translate|scale|rotate|skewX|skewY)\(([^()]*)\)\s*,?\s*/.exec(rest)
    if (!m) fail()
    const n = numbers(m[2]).length
    const counts: Record<string, number[]> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] }
    if (!counts[m[1]].includes(n)) fail()
    rest = rest.slice(m[0].length)
  }
  if (!value.trim()) fail()
}
function attribute(name: string, value: string): void {
  if (name === "fill" || name === "stroke") { paint(value); return }
  if (name === "d") { pathData(value); return }
  if (name === "transform") { transform(value); return }
  if (name === "viewBox") {
    const ns = numbers(value)
    if (ns.length !== 4 || ns[2] <= 0 || ns[3] <= 0) fail()
    return
  }
  if (name === "points") { if (numbers(value).length % 2) fail(); return }
  if (name === "preserveAspectRatio") {
    if (!/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(value)) fail()
    return
  }
  const enums: Record<string, string[]> = {
    "fill-rule": ["nonzero", "evenodd"], "stroke-linecap": ["butt", "round", "square"],
    "stroke-linejoin": ["miter", "round", "bevel"],
  }
  if (Object.hasOwn(enums, name)) { if (!enums[name].includes(value)) fail(); return }
  if (["opacity", "fill-opacity", "stroke-opacity"].includes(name)) {
    if (scalar(value) !== 1) fail()
    return
  }
  if (name === "stroke-dasharray") {
    if (value !== "none" && numbers(value).some((n) => n < 0)) fail()
    return
  }
  const n = scalar(value)
  if (["width", "height", "r", "rx", "ry", "stroke-width", "pathLength", "stroke-miterlimit"].includes(name) && n < 0) fail()
}

/** L=0.85, original hue, C capped then reduced into sRGB; near-neutrals are white.
 * Conversion matrices match lib/blocks/authoring/style-values.ts and lib/design-system/color.ts.
 * Keep this pure/runtime-neutral instead of importing their authoring/Node consumers.
 */
function readableLight(hex: string): string {
  if (hex === "currentColor") return "#ffffff"
  const [r, g, b] = [1, 3, 5].map((i) => {
    const u = parseInt(hex.slice(i, i + 2), 16) / 255
    return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
  })
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const labB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const chroma = Math.hypot(a, labB)
  if (chroma < 0.02) return "#ffffff"
  const hue = Math.atan2(labB, a)
  const rgb = (c: number) => {
    const aa = c * Math.cos(hue), bb = c * Math.sin(hue)
    const ll = (0.85 + 0.3963377774 * aa + 0.2158037573 * bb) ** 3
    const mm = (0.85 - 0.1055613458 * aa - 0.0638541728 * bb) ** 3
    const ss = (0.85 - 0.0894841775 * aa - 1.291485548 * bb) ** 3
    return [4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss]
  }
  let lo = 0, hi = Math.min(chroma, 0.12)
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (rgb(mid).every((u) => u >= 0 && u <= 1)) lo = mid
    else hi = mid
  }
  return `#${rgb(lo).map((u) => {
    const v = u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055
    return Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")
  }).join("")}`
}

/** A complete, bounded, namespace-aware allowlist. Never render/rewrite these bytes. */
export function classifyIconColour(bytes: Uint8Array): IconColour {
  if (!bytes.length || bytes.byteLength > ICON_COLOUR_MAX_BYTES) return NO
  try {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    // No references (even predefined/numeric), DTDs, or NUL/alternate byte encodings.
    if (/[&\0]/.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) return NO
    const stack: State[] = []
    const paints = new Set<string>()
    let elements = 0, roots = 0, ended = false
    const parser = new SaxesParser({ xmlns: true })
    parser.on("error", fail)
    parser.on("doctype", fail)
    parser.on("processinginstruction", fail)
    parser.on("cdata", fail)
    parser.on("xmldecl", (decl) => {
      if (decl.version !== "1.0" || (decl.encoding && !/^utf-8$/i.test(decl.encoding))) fail()
    })
    parser.on("text", (text) => { if (/[^ \t\r\n]/.test(text)) fail() })
    parser.on("opentag", (tag) => {
      const name = tag.local
      if (++elements > MAX_ELEMENTS || stack.length >= MAX_DEPTH || tag.uri !== SVG_NS || tag.prefix || !Object.hasOwn(GEOMETRY, name)) fail()
      if (stack.length === 0) { if (name !== "svg" || ++roots !== 1) fail() }
      else if (name === "svg" || !["svg", "g"].includes(stack[stack.length - 1].name)) fail()
      const parent = stack[stack.length - 1]
      const state: State = { name, fill: parent?.fill ?? "#000000", stroke: parent?.stroke ?? "none", strokeWidth: parent?.strokeWidth ?? 1 }
      const attrs: Record<string, string> = {}
      for (const attr of Object.values(tag.attributes)) {
        if (attr.name === "xmlns" && stack.length === 0 && attr.value === SVG_NS) continue
        if (attr.prefix || attr.uri || (!COMMON.has(attr.name) && !GEOMETRY[name].includes(attr.name))) fail()
        const value = attr.value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "")
        if (/[^\x20-\x7e\t\r\n]/.test(value)) fail()
        attribute(attr.name, value)
        attrs[attr.name] = value
      }
      if (attrs.fill !== undefined) state.fill = paint(attrs.fill)
      if (attrs.stroke !== undefined) state.stroke = paint(attrs.stroke)
      if (attrs["stroke-width"] !== undefined) state.strokeWidth = scalar(attrs["stroke-width"])
      if (name !== "svg" && name !== "g") {
        if (name === "path" && !attrs.d) fail()
        if (name === "rect" && !(Number(attrs.width) > 0 && Number(attrs.height) > 0)) fail()
        if (name === "circle" && !(Number(attrs.r) > 0)) fail()
        if (name === "ellipse" && !(Number(attrs.rx) > 0 && Number(attrs.ry) > 0)) fail()
        const points = attrs.points ? numbers(attrs.points).length / 2 : 0
        if ((name === "polygon" && points < 3) || (name === "polyline" && points < 2)) fail()
        if (name !== "line" && !(name === "polyline" && points < 3) && state.fill !== "none") paints.add(state.fill)
        if (state.stroke !== "none" && state.strokeWidth > 0) paints.add(state.stroke)
        if (paints.size > 1) fail()
      }
      stack.push(state)
    })
    parser.on("closetag", () => { stack.pop() })
    parser.on("end", () => { ended = true })
    parser.write(xml).close()
    if (!ended || stack.length || roots !== 1 || paints.size !== 1) return NO
    const light = readableLight([...paints][0])
    return /^#[0-9a-f]{6}$/.test(light) ? { one: true, light } : NO
  } catch {
    return NO
  }
}
