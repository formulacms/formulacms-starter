import type { Attribute, Span, TreeNode } from "./tree"

export const shapes = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "g"])
const names = new Map([
  "class", "xmlns", "viewBox", "preserveAspectRatio", "width", "height",
  "d", "points", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry",
  "fill", "fillRule", "fillOpacity", "stroke", "strokeWidth", "strokeLinecap",
  "strokeLinejoin", "strokeMiterlimit", "strokeDasharray", "strokeDashoffset",
  "strokeOpacity", "opacity", "color", "transform", "vectorEffect",
  "aria-hidden", "aria-label", "role",
].flatMap(name => [
  [name.toLowerCase(), name] as const,
  [name.replace(/[A-Z]/g, c => "-" + c.toLowerCase()), name] as const,
]))
names.set("classname", "class")

// No CSS indirection, escapes or paint servers, even local ones.
function safe(name: string, value: string) {
  if (name === "xmlns") return value === "http://www.w3.org/2000/svg"
  if (name === "aria-label") return true
  if (name === "class") return !/url\s*\(/i.test(value)
  if (["stroke", "fill", "color"].includes(name))
    return /^(?:[a-z]+|#[\da-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([\d.,%+\s/-]+\))$/i.test(value.trim())
  if (name === "transform")
    return /^\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d.,e+\s-]+\)[\s,]*)+$/i.test(value)
  return /^[\w.,%+\s-]+$/.test(value)
}

export function drawingAttribute(name: string, value: string) {
  return names.get(name.toLowerCase()) === name && name !== "class" && safe(name, value)
}

type Part<T> = { tag: string; attrs: Attribute[]; children: readonly T[]; range: Span }
type Warn = (code: string, range: Span) => void

/**
 * Stay in the drawing grammar throughout. Never project descendants as HTML.
 * A rejected shape goes with all it holds; `drop` reports it (by default as a removed element).
 */
export function drawing<T>(
  root: T, read: (node: T) => Part<T> | undefined, warn: Warn,
  drop: (node: T, range: Span) => void = (_, range) => warn("removed-element", range),
): TreeNode[] {
  function visit(node: T): TreeNode[] {
    const part = read(node)
    if (!part) return []
    const { tag, range } = part
    if (node === root ? tag !== "svg" : !shapes.has(tag)) {
      drop(node, range)
      return []
    }
    // A shape painted by a gradient or pattern would draw black without it: leave it out.
    if (node !== root && part.attrs.some(({ name, value }) =>
      ["fill", "stroke", "class"].includes(names.get(name.toLowerCase()) ?? "") && /url\s*\(/i.test(value))) {
      drop(node, range)
      return []
    }
    const children = part.children.flatMap(visit)
    if ((tag === "svg" || tag === "g") && !children.length) {
      warn("removed-element", range)
      return []
    }
    const attrs: Attribute[] = []
    for (const attr of part.attrs) {
      const name = names.get(attr.name.toLowerCase())
      if (name && safe(name, attr.value) && !attrs.some(a => a.name === name))
        attrs.push({ ...attr, name })
      // A slot name styles nothing unless a kept class reads it (emit checks); a clip
      // rule acts only inside a clipPath, which is never kept. Silent (server.ts).
      else if (tag === "svg" && attr.name.toLowerCase() === "data-slot") warn("slot-attribute", attr.range)
      else if (tag === "path" && /^clip-?rule$/i.test(attr.name)) warn("inert-attribute", attr.range)
      else warn("removed-attribute", attr.range)
    }
    return [{ kind: "element", tag, range, attrs, children, implied: false }]
  }
  return visit(root)
}
