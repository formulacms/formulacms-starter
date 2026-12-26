import { cn } from "@/lib/utils"
import { classParts } from "./paint-containment"

// Which class of a tag wins over another one. The screen reads this file too, so nothing here needs the compiler.

const endForm = /^(?:(?:first|last)-of-type|group-(?:first|last)-of-type\/.+)$/
export const widths = ["sm", "md", "lg", "xl", "2xl"]
/** The conditions that Tailwind writes after the first and the last of a type, in its order. */
const later = ["focus-within", "hover", "focus", "focus-visible", "active", "disabled", ...widths, "dark"]
/** One class. `when`: its condition that is true only in the first or the last row, or another one that `isWhen` names; `token` is the class without it.
 * A class that the paste has too (`given`) stays as it is written. */
export function endClass(raw: string, given = false, isWhen = (condition: string) => endForm.test(condition)) {
  const { conditions } = classParts(raw)
  const ends = given ? [] : conditions.filter(isWhen)
  const when = ends.length === 1 ? ends[0] : undefined
  const rest = conditions.filter(one => one !== when)
  const name = raw.slice([...conditions, ""].join(":").length)
  return { raw, when, name, token: [...rest, name].join(":"), at: Math.max(-1, ...rest.map(one => widths.indexOf(one))), state: rest.filter(one => !widths.includes(one)).join(":") }
}
export type EndClass = ReturnType<typeof endClass>
const isOpacity = (name: string) => /^[a-z]+-opacity-/.test(name)
/** This name sets all that the other one sets. tailwind-merge drops `leading-6` before `text-lg` too; Tailwind keeps it (dcastil/tailwind-merge 786).
 * It also takes `ring-opacity-80`, of an older Tailwind, for a colour. */
export const covers = (name: string, other: string) => cn(other, name) === name && isOpacity(name) === isOpacity(other) && !(other.startsWith("leading-") && /^text-[^/]*$/.test(name))
export const meet = (name: string, other: string) => covers(name, other) || covers(other, name)
/** What a class with a condition that is true does to another class for the same property, as in the CSS of Tailwind 4.3.5: it wins over a plain one
 * at every width from its own on, and the form without a group comes last. Undefined: the order is not certain. */
export function outdoes(one: EndClass, other: EndClass): boolean | undefined {
  const wins = covers(one.name, other.name)
  if (one.state !== other.state) {
    // Both stay. That is what the CSS does too, unless the condition of `one` makes it win where it would lose without it.
    const [ranks, others] = [one, other].map(({ token }) => classParts(token).conditions.map(name => later.indexOf(name)).sort((a, b) => b - a))
    const [states, otherStates] = [one, other].map(({ state }) => state.split(":").filter(Boolean))
    if ([...ranks!, ...others!].includes(-1)) return undefined
    const at = later.findIndex((_, i) => ranks![i] !== others![i])
    const more = states!.length - otherStates!.length
    // `aria-selected` comes after the pointer and the keyboard, so it wins over `hover:` too. The same class there changes nothing and can stay.
    const extra = otherStates!.filter(name => !states!.includes(name))
    if (one.when?.startsWith("aria-") && !other.when && one.at === other.at && more === -1 && extra.length === 1 && later.indexOf(extra[0]!) < later.indexOf("sm"))
      return (wins && one.name !== other.name) || undefined
    return other.when || more > 0 || more < -1 || (more ? (others![at] ?? -1) > (ranks![at] ?? -1) : (ranks![at] ?? -1) > (others![at] ?? -1)) ? false : undefined
  }
  if (!other.when) return wins ? other.at >= one.at : other.at > one.at ? undefined : false
  if (one.at !== other.at || one.name === other.name || one.when === other.when) return false
  const [group, otherGroup] = [one, other].map(({ when }) => when!.startsWith("group-"))
  return group === otherGroup ? undefined : wins && !group
}
/** The classes that a tag has in its row. `left`: the same, each with the form in which it was written. `over`: those that won over a plain class. `unsure`: two for one property, of which the order is not certain.
 * `under`: by the written form of a class of the pointer or the keyboard that lost, the winner under the same condition. Empty when, for one of them, another width or condition has a winner of its own. */
export function settle(tokens: readonly string[], given: Set<string>, holds: (one: EndClass) => boolean, isWhen?: (condition: string) => boolean) {
  const all = tokens.map(token => endClass(token, given.has(token), isWhen)).filter(one => !one.when || holds(one))
  const [over, unsure, lost] = [new Set<string>(), new Set<string>(), new Map<string, { one: EndClass; extra: string; token: string }>()]
  const conditions = ({ token }: EndClass) => classParts(token).conditions
  const left = all.filter(other => all.filter(one => {
    if (!one.when || one === other || !meet(one.name, other.name)) return false
    const wins = outdoes(one, other)
    if (wins === undefined) unsure.add([one.raw, other.raw].sort().join(" and "))
    if (wins && !other.when) over.add(one.token)
    if (wins && one.state !== other.state) lost.set(other.raw, { one, extra: conditions(other).find(name => !conditions(one).includes(name))!, token: other.token.slice(0, other.token.length - other.name.length) + one.name })
    return wins
  }).length === 0)
  // A class with fewer conditions than the winner loses to it there too, and one that has its own form under the pointer comes with it.
  const isSafe = [...lost.values()].every(({ one, extra }) => left.every(other => other === one || !meet(other.name, one.name) ||
    (conditions(other).length < conditions(one).length && conditions(other).every(name => conditions(one).includes(name))) ||
    [...lost.values()].some(beside => beside.one === other && beside.extra === extra)))
  return { classes: [...new Set(left.map(({ token }) => token))], left, over, unsure, under: new Map(isSafe ? [...lost].map(([raw, { token }]) => [raw, token]) : []) }
}
