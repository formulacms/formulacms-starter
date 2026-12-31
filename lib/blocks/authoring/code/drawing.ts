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
/** The name of React for an attribute of a drawing, however the paste writes it. */
export const drawingName = (name: string) => names.get(name.toLowerCase())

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

/** What a style says, the last word on a name first. A part that nobody can read has the name `?`. */
export const declarations = (style = "") => style.split(";").filter(one => /\S/.test(one)).map(one => {
  const [, name = "?", value = one] = /^\s*([\w-]+)\s*:\s*(.+?)\s*(?:!\s*important\s*)?$/.exec(one) ?? []
  return { name: name.toLowerCase(), value }
}).toReversed()
/** The property that a paint class of Tailwind sets. */
export const paintOfClass = (name: string) => /^stroke-(?:\d|\[(?:\d|length))/.test(name) ? "stroke-width" : /^(?:fill|stroke)(?=-)/.exec(name)?.[0]
/** The attributes of a shape. What its style says counts before the attribute of that name, as in a browser, and before a class for it:
 * that class goes, because a class counts before the attribute that the style becomes here. */
export function shapeAttrs<A extends { name: string; value: string }>(attrs: readonly A[]): A[] {
  const styled = attrs.flatMap(attr => attr.name === "style" ? declarations(attr.value).map(said => ({ ...attr, ...said })) : [])
  return styled.concat(attrs.flatMap(attr => {
    if (attr.name === "style") return []
    if (!styled.length || drawingName(attr.name) !== "class") return attr
    const value = attr.value.split(/\s+/).filter(name => name && !styled.some(said => said.name === paintOfClass(name))).join(" ")
    return value ? { ...attr, value } : []
  }))
}

/** The classes of Tailwind that take a shape out of sight, and those that set the same property. */
const outOfSight = [
  ["display", "hidden", "none", /^!?(?:hidden|block|contents|flow-root|list-item|(?:inline|table|flex|grid)(?:-.+)?|\[display:.+)$/],
  ["visibility", "invisible", "hidden", /^!?(?:visible|invisible|collapse|\[visibility:.+)$/],
  ["opacity", "opacity-0", "0", /^!?(?:opacity-.+|\[opacity:.+)$/],
] as const
/** A look that comes under the pointer or after a press. */
export const later = /(?:hover|focus|active|aria|data|group|peer)[^:]*:/
/**
 * Whether nothing of a shape shows in the paste, for certain: no script, no animation and no class for some widths can bring it back.
 * A group whose shapes may be in sight all the same (`visibility`) is not certain, and neither is a shape with a class that shows it.
 */
export function isHidden({ tag, attrs }: { tag: string; attrs: readonly { name: string; value: string }[] }) {
  if (!shapes.has(tag) || attrs.some(({ name }) => /^(?:x-|v-|:|@|on)/.test(name))) return false
  const value = (name: string) => attrs.find(attr => attr.name === name)?.value
  const classes = (value("class") ?? "").split(/\s+/).filter(name => name && !later.test(name)), style = declarations(value("style"))
  if (classes.some(name => /:|^animate-/.test(name)) || style.some(({ name }) => name.startsWith("animation"))) return false
  return outOfSight.some(([of, itsClass, off, same]) => {
    if (classes.some(name => name !== itsClass && same.test(name))) return false
    const says = style.find(({ name }) => name === of)?.value ?? (classes.includes(itsClass) ? off : value(of) ?? "")
    return of === "display" ? /^\s*none\s*$/i.test(says) : of === "opacity" ? /^\s*0*\.?0+%?\s*$/.test(says) : tag !== "g" && /^\s*(?:hidden|collapse)\s*$/i.test(says)
  })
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
    if (node !== root && isHidden(part)) return []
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
    for (const attr of node === root ? part.attrs : shapeAttrs(part.attrs)) {
      const name = names.get(attr.name.toLowerCase())
      if (name && attrs.some(a => a.name === name)) warn("removed-attribute", attr.range)
      else if (name && safe(name, attr.value))
        attrs.push({ ...attr, name })
      // A slot name styles nothing unless a kept class reads it; a clip rule acts
      // only inside a clipPath, which is never kept.
      else if (tag === "svg" && attr.name.toLowerCase() === "data-slot") warn("slot-attribute", attr.range)
      else if (tag === "path" && /^clip-?rule$/i.test(attr.name)) warn("inert-attribute", attr.range)
      else warn("removed-attribute", attr.range)
    }
    return [{ kind: "element", tag, range, attrs, children, implied: false }]
  }
  return visit(root)
}
