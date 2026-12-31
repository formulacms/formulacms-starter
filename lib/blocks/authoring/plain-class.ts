// Which class with a value in brackets a block may hold. Without the compiler, because the screen reads this file too.

const unsignedNumber = /^(?:\d+(?:\.\d+)?|\.\d+)$/
const unit = "px|rem|em|vh|vw|vmin|vmax|[sld]v[hw]|ch|ex|pt|cm|mm|in"
const amount = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`
const dimension = new RegExp(`^[+-]?${amount}(${unit}|%|deg)?$`)

// The corners of the part around it, more than one plain value, or a function: each form is read whole, and nothing else passes.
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
  [/^rounded$/, /^inherit$/],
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
