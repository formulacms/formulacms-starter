import { siteNames } from "./dark-colours"
import { classParts, ownName } from "./paint-containment"

// Tailwind 3 wrote a half-transparent colour as two classes, such as `bg-black bg-opacity-40`. Tailwind 4 has no such
// second class (https://tailwindcss.com/docs/upgrade-guide#removed-deprecated-utilities), so the colour would become solid.
// There a colour sets its own opacity to 1 again, and a class behind a condition comes after a plain one (3.4.17:
// src/util/withAlphaVariable.js, src/corePlugins.js line 1816, src/lib/offsets.js line 256).

const opacity = /^(bg|text|border|divide|ring|placeholder)-opacity-(\d+|\[(?:\d+|\d*\.\d+)%?\])$/
const word = `black|white|(?!opacity)[a-z]+-(?:50|[1-9]00|950)|(?:${siteNames})(?:-foreground)?`
/** A colour. The two last groups hold one that takes an opacity: not one that has its own, and not `transparent` or `current`. */
const colour = new RegExp("^(?:(bg|text|border|divide|ring|placeholder)|(border)-[xytrbles])-(?:" +
  `(${word})|\\[(#(?:[\\da-f]{3}){1,2})\\]|(?:${word})/.+|transparent|current|inherit|\\[(?:#|var|rgb|hsl|hwb|ok|la[bn]|lch|color).*)$`, "i")

const plain = " "

/** The colour with its opacity, in a form that the class check of a block accepts: `black/40`, or `[#11223366]`. */
function withOpacity(name: string, hex: string | undefined, amount: string) {
  const [, value, percent] = /^\[?([\d.]+)(%?)\]?$/.exec(amount)!
  const share = Math.min(100, Number(value) * (amount.startsWith("[") && !percent ? 100 : 1))
  if (!hex) return `${name}/${Math.round(share * 4) / 4}`
  const digits = hex.length === 4 ? hex.replace(/[^#]/g, "$&$&") : hex
  return name.replace(hex, digits + Math.round(share * 255 / 100).toString(16).padStart(2, "0"))
}

/** Writes each such pair in a class list as one class, `bg-black/40`, when Tailwind 3 decides which colour the opacity belongs to:
 * the only one for the same property under the same conditions, or else the only one at all, for an opacity behind a condition.
 * The list keeps its length. `unsure`: the colours of a pair that stays as it is. */
export function joinOpacity(list: string): { list: string; unsure: string[] } {
  const all = [...list.matchAll(/\S+/g)].map(({ 0: token, index }) => {
    const { before, name, after } = classParts(token)
    const [, dims, amount] = opacity.exec(name) ?? []
    const [, paints, border, word, hex] = colour.exec(name) ?? []
    return { index, token, name, before, after, when: `${before} ${after}`, property: dims ?? paints ?? border, amount, paint: !!(paints ?? border), colour: word ?? hex, hex }
  })
  type One = (typeof all)[number]
  const written = new Map<number, string>()
  let [room, gap] = [0, -1]
  const write = (at: One, value: string) => {
    if (value.length - at.token.length > room) return false
    room -= value.length - at.token.length
    return !!written.set(at.index, value)
  }
  const joined = (at: One, { name, hex }: One, { amount }: One) => at.before + withOpacity(name, hex, amount!) + at.after
  const unsure: string[] = []
  // First the pairs, which make room, and then an opacity that has no colour under its own conditions.
  const pairs = all.filter(({ amount }) => amount).map(one => {
    const same = all.filter(({ property }) => property === one.property)
    return { one, same, paints: same.filter(({ paint }) => paint), mine: same.filter(({ paint, when }) => paint && when === one.when),
      twice: same.some(other => other !== one && other.amount && other.when === one.when) }
  }).sort((a, b) => Number(!a.mine.length) - Number(!b.mine.length))
  for (const { one, same, paints, mine, twice } of pairs) {
    const [colour, ...more] = mine.length ? mine : paints
    // Each colour behind a condition starts again at full, so a plain opacity alone does nothing.
    if (!mine.length && (one.when === plain || !colour)) continue
    const certain = colour!.colour && !more.length && !twice
    if (mine.length && certain) {
      write(one, "")
      if (gap < 0) gap = one.index
      write(colour!, joined(colour!, colour!, one))
    } else if (mine.length || !certain || colour!.when !== plain || !ownName(one.token) ||
      same.some(other => other !== one && other.amount && other.when !== plain) || !write(one, joined(one, colour!, one)))
      unsure.push(...paints.flatMap(({ colour }) => colour ?? []))
  }
  // The blanks stand where the first opacity stood.
  if (gap >= 0) written.set(gap, " ".repeat(room))
  return { list: list.replace(/\S+/g, (token, index: number) => written.get(index) ?? token).padEnd(list.length), unsure }
}
