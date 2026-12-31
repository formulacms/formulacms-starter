import { pastedIconValue, type PastedIconValue } from "@/convex/lib/blocks/pastedIcon"
import { declarations, drawingAttribute, drawingName, isHidden, later, shapeAttrs, shapes } from "./drawing"

/** A tag of a drawing as it stands in the paste, with all its attributes. */
export type Drawn = { tag: string; attrs: readonly { name: string; value: string }[]; children: readonly Drawn[] }

/** In the HTML of a React paste: an icon of a package, whose shapes are not in the paste. */
export const packageSign = '<path d="M0 0"></path>'
/** What a reader writes into an svg of which it had to leave something out that the shapes do not show. */
export const changedSign = '<metadata id="changed"></metadata>'

/** Names that change nothing in what is drawn. */
const silent = /^(?:id|role|title|version|baseprofile|focusable|tabindex|key|xmlns(?::.+)?|xml:.+|enable-background|(?:aria|data)-.+|clip-?rule|(?:shape|color|image|text)-?rendering)$/i
/** On the svg: its place and its size on the page stay with the tag that the block draws. */
const ofPlace = /^(?:x|y|width|height|viewbox|size)$/i
/** On the svg: whether the whole icon is in sight, such as `x-show` and `hidden` on the two icons of a menu button. */
const ofScript = /^(?:x-|:|@|hidden$)/
const paint = /^(?:fill|stroke)(?:-|$)/
const paintClass = /(?:^|:)!?(?:fill|stroke)-/
/** A name that a drawing program left on a shape, such as `st0`, `cls-1` or `ccustom`. Tailwind has no such class, so it gives no look. */
const leftName = /^(?!(?:hidden|invisible|collapse|contents|filter|blur|grayscale|invert|sepia|transform)$)(?:[a-z]+\d*|cls-\d+)$/i

/** The paint that a class of Tailwind gives. `undefined`: one that a file cannot have, such as a colour of the theme. */
function paintOf(name: string): [string, string] | undefined {
  const [, of, says = ""] = /^(fill|stroke)-(current|none|\d+(?:\.\d+)?)$/.exec(name) ?? []
  if (of && says === "current") return [of, "currentColor"]
  if (of && says === "none") return [of, says]
  return of === "stroke" ? ["stroke-width", says] : undefined
}

/**
 * The paint that the shapes of an svg get from the tags around it, `around` from the nearest one out. `?` stands for one that a file cannot have.
 * Undefined: a tag around it paints the svg or its shapes by their name.
 */
function paintAround(around: readonly Drawn["attrs"][]) {
  const found = new Map<string, string>()
  for (const attrs of around.toReversed()) {
    const value = (name: string) => attrs.find(attr => attr.name === name)?.value ?? ""
    const names = value("class").split(/\s+/).filter(name => name && !later.test(name))
    if (names.some(name => (/[*&]/.test(name) && paintClass.test(name)) || /\[&[^\]]*[_>~+\s](?:path|g|circle|rect|line|polyline|polygon|ellipse)\b/.test(name))) return
    // One for some widths or for dark comes on top of the plain one.
    for (const name of names.filter(name => paintClass.test(name)).sort((one, other) => Number(one.includes(":")) - Number(other.includes(":"))))
      found.set(...paintOf(name) ?? [/(?:fill|stroke)(?=-)/.exec(name)![0], "?"])
    for (const { name, value: says } of declarations(value("style")).toReversed()) if (paint.test(name)) found.set(name, says)
  }
  return found
}

/** The attributes of one tag for the file, or `undefined` when one of them cannot be in it. Of the same name, a style counts before a class, and that before an attribute. */
function attributes({ attrs }: Drawn, isRoot: boolean) {
  const found = new Map<string, string>()
  const set = (name: string, value: string) => found.set(name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`), value.trim().replace(/\s+/g, " "))
  const value = (name: string) => attrs.find(attr => attr.name === name)?.value ?? ""
  for (const { name, value } of attrs) {
    if (silent.test(name) || /^(?:class|style)$/.test(name) || (isRoot && (ofPlace.test(name) || ofScript.test(name)))) continue
    if (/^preserveaspectratio$/i.test(name) && /^\s*xMidYMid(?:\s+meet)?\s*$/.test(value)) continue
    set(drawingName(name) ?? name, value)
  }
  for (const name of value("class").split(/\s+/).filter(name => name && !later.test(name))) {
    // Every other class of the svg stays on the tag of the block. A shape has no such tag.
    if (isRoot && !paintClass.test(name) && !/^(?:\[&|\*)/.test(name)) continue
    if (!isRoot && leftName.test(name)) continue
    const says = paintOf(name)
    if (!says) return
    set(...says)
  }
  for (const { name, value: says } of declarations(value("style")).toReversed()) if (!isRoot || paint.test(name)) set(name, says)
  return found
}

const isSign = ({ tag, attrs }: Drawn) => tag === "metadata" && attrs.some(({ name, value }) => name === "id" && value === "changed")
const motion = /^(?:animate|set)/i
const moves = ({ tag, children }: Drawn): boolean => motion.test(tag) || children.some(moves)
/** A shape that the paste hides. One with an animation in it may come into sight. */
const isAway = (one: Drawn) => isHidden(one) && !moves(one)
/** How many tags of the drawing should show. */
export const sizeOf = ({ children }: Drawn): number => children.reduce((sum, child) => sum + (/^(?:title|desc|metadata)$/.test(child.tag) || isAway(child) ? 0 : sizeOf(child)), 1)
/** Whether the shapes that `drawing` keeps look other than in the paste: a paint or a form was lost, not a whole shape. */
export const isChanged = (one: Drawn, isRoot = true): boolean => isSign(one) || ((isRoot || (shapes.has(one.tag) && !isAway(one))) && (
  (isRoot ? one.attrs.filter(({ name }) => name !== "style" && !ofPlace.test(name)) : shapeAttrs(one.attrs)).some(({ name, value }) =>
    !silent.test(name) && !/^(?:class|on.+)$/.test(name) && !ofScript.test(name) && !drawingAttribute(drawingName(name) ?? "", value))
  || one.children.some(child => isChanged(child, false))))

/**
 * The drawing of an icon of the paste as the value of its field. Undefined for an icon of a package. "not-kept" when the file would not look like the paste: a gradient, a filter,
 * a script, an address, a colour of a class or of the theme, the colour of the text mixed with others, or no size. `readPastedIcon` judges every
 * name and value, so nothing else of the paste can get into the file. `around`: the attributes of the tags around the svg, from the nearest one out.
 */
export function pastedIcon(svg: Drawn, around: readonly Drawn["attrs"][] = []): PastedIconValue | "not-kept" | undefined {
  const [only, ...more] = svg.children
  if (only?.tag === "path" && !more.length && only.attrs.length === 1 && only.attrs[0]!.name === "d" && only.attrs[0]!.value === "M0 0") return
  const value = (name: string) => svg.attrs.find(attr => attr.name.toLowerCase() === name)?.value.trim() ?? ""
  const pixels = (name: string) => /^[\d.]+(?=(?:px)?$)/.exec(value(name))?.[0]
  const box = (value("viewbox") || `0 0 ${pixels("width")} ${pixels("height")}`).split(/[\s,]+/)
  const write = (one: Drawn, isRoot = false): string | undefined => {
    const own = attributes(one, isRoot), given = isRoot ? paintAround(around) : []
    if (!own || !given) return
    const attrs = new Map([...given, ...own])
    const children: string[] = []
    for (const child of one.children) {
      if (/^(?:title|desc|metadata)$/.test(child.tag) && !isSign(child) || isAway(child)) continue
      const written = write(child)
      if (written === undefined) return
      children.push(written)
    }
    // An empty group draws nothing.
    if (one.tag === "g" && !children.length) return ""
    const start = isRoot ? `svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}" width="${box[2]}" height="${box[3]}"` : one.tag
    const open = `<${start}${[...attrs].sort(([one], [other]) => one < other ? -1 : 1).map(([name, value]) => ` ${name}="${value}"`).join("")}`
    return isRoot || one.tag === "g" ? `${open}>${children.join("")}</${one.tag}>` : children.length ? undefined : `${open}/>`
  }
  const file = svg.tag === "svg" ? write(svg, true) : undefined
  return file === undefined ? "not-kept" : pastedIconValue(file) ?? "not-kept"
}
