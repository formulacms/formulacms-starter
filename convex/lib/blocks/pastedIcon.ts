/**
 * The drawing of a pasted icon. It is a whole svg file that `lib/blocks/authoring/code/pasted-icon.ts` wrote from the
 * shapes of the paste, never a piece of the paste itself. This reader is the check for every place that stores or draws
 * one: what is not in the lists below, or not written in this one way, is no drawing. So a script, an event, a style, a
 * link, an address or a reference has no place in it. (OWASP: allow a list of names and values, never refuse a list.)
 */

/** As large as an icon whose colour can be read (`ICON_COLOUR_MAX_BYTES`). */
export const PASTED_ICON_MAX_BYTES = 65_536
const START = "data:image/svg+xml;base64,"

const shapes = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "g"])
const numbers = /^[\w.,%+\s-]+$/
const word = /^[a-z-]+$/
const colour = /^(?:currentColor|[a-z]+|#[\da-f]{3,8}|(?:rgb|hsl)a?\([\d.,%+\s/-]+\)|(?:oklch|oklab|lab|lch|hwb)\([\d.,%+\s/-]+\))$/i
const allowed = new Map<string, RegExp>([
  ...["d", "points", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "fill-opacity", "stroke-opacity", "opacity",
    "stroke-width", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset"].map(name => [name, numbers] as const),
  ...["fill-rule", "stroke-linecap", "stroke-linejoin", "vector-effect"].map(name => [name, word] as const),
  ["fill", colour], ["stroke", colour],
  ["transform", /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d.,e+\s-]+\)[\s,]*)+$/],
])
const head = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="(-?[\d.]+ -?[\d.]+ ([\d.]+) ([\d.]+))" width="([\d.]+)" height="([\d.]+)"/

type Paint = { fill: string; stroke: string }
export type PastedIcon = { width: number; height: number
  /** Every shape takes the colour of the text around it. Without it, the drawing has colours of its own. */
  textColour?: true }

/** What a file of this kind says about itself. Undefined: it is not one, or it draws nothing, or it mixes the colour of the text with others. */
export function readPastedIcon(file: string): PastedIcon | undefined {
  const start = head.exec(file)
  if (!start || file.length > PASTED_ICON_MAX_BYTES || start[2] !== start[4] || start[3] !== start[5]) return
  const [width, height] = [Number(start[2]), Number(start[3])]
  if (!(width > 0 && height > 0)) return
  const open: Paint[] = []
  const colours = new Set<string>()
  const tag = /<(\/?)([a-z]+)((?: [A-Za-z\d-]+="[^"<>&']*")*)(\/?)>/y
  tag.lastIndex = 0
  let done = false
  while (tag.lastIndex < file.length) {
    const found = tag.exec(file)
    if (!found || done) return
    const [all, end, name, written, alone] = found
    if (end) {
      if (written || alone || name !== (open.length === 1 ? "svg" : "g") || !open.length) return
      open.pop()
      done = !open.length
      continue
    }
    const isRoot = !open.length
    if (isRoot ? name !== "svg" || !file.startsWith(all) : !shapes.has(name!)) return
    // Only the svg and a group hold others, and an empty one draws nothing.
    if (!!alone !== (name !== "svg" && name !== "g")) return
    const attrs = new Map<string, string>()
    for (const [, key, value] of (isRoot ? all!.slice(start[0].length) : written!).matchAll(/ ([A-Za-z\d-]+)="([^"]*)"/g)) {
      if (attrs.has(key!) || !allowed.get(key!)?.test(value!) || (isRoot && /^(?:x|y|width|height)$/.test(key!))) return
      attrs.set(key!, value!)
    }
    const around = open.at(-1) ?? { fill: "black", stroke: "none" }
    const paint = { fill: attrs.get("fill") ?? around.fill, stroke: attrs.get("stroke") ?? around.stroke }
    if (!alone) { open.push(paint); continue }
    // A line has no inside to fill.
    for (const one of name === "line" ? [paint.stroke] : [paint.fill, paint.stroke]) {
      const is = one.toLowerCase()
      if (is === "inherit" || is === "initial" || is === "unset" || is === "revert") return
      if (is !== "none" && is !== "transparent") colours.add(is === "currentcolor" ? "text" : "own")
    }
  }
  return done && colours.size === 1 ? { width, height, ...(colours.has("text") && { textColour: true as const }) } : undefined
}

/** The value of an icon field that holds such a drawing. Only the sample of a block has one: a page gets a file in Media. */
export type PastedIconValue = PastedIcon & { url: string }
export function pastedIconValue(file: string): PastedIconValue | undefined {
  const icon = readPastedIcon(file)
  return icon && { url: START + btoa(file), ...icon }
}

/** The file in the value of an icon field, checked again. Undefined for every other value. */
export function pastedIconFile(value: unknown): string | undefined {
  const { url, storageId, textColour } = (value && typeof value === "object" ? value : {}) as { url?: unknown; storageId?: unknown; textColour?: unknown }
  if (storageId !== undefined || typeof url !== "string" || !url.startsWith(START) || url.length > START.length + PASTED_ICON_MAX_BYTES * 1.4) return
  try {
    const file = atob(url.slice(START.length)), made = pastedIconValue(file)
    return made?.url === url && made.textColour === textColour ? file : undefined
  } catch {
    // Not base64.
  }
}

/** A copy of `value`, for example a block, in which `change` gives each such drawing its new value. */
export function mapPastedIcons<T>(value: T, change: (file: string) => unknown): T {
  const file = pastedIconFile(value)
  if (file !== undefined) return change(file) as T
  if (Array.isArray(value)) return value.map(one => mapPastedIcons(one, change)) as T
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, mapPastedIcons(one, change)])) as T : value
}
