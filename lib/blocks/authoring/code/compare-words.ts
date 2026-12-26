import type { ContentItem, Mark, Occurrence } from "./check-types"
import { hidesWords } from "./tree"

type Part = NonNullable<ContentItem["parts"]>[number]
/** One text of the paste, or one field, with the marks that the tags around it give all its words. */
export type Words = Pick<ContentItem, "value" | "parts"> & { around: Mark[]; link?: string; breaks?: { at: number; element?: string; may?: true }[] }
type Letter = { of: Words; at: number; parts: Part[] }

const isLink = ({ mark }: Part) => mark === "link" || mark === "button"
export const isHidden = (part: Part) => hidesWords(part.classes)
export const isSign = (part: Part) => !/[\p{L}\p{N}]/u.test(part.words)

/** The letters of these texts, without the spaces and without the parts that are left out. */
const lettersOf = (texts: readonly Words[], left: (part: Part) => boolean = () => false): Letter[] => texts.flatMap(of =>
  [...of.value.matchAll(/\S/g)].map(({ index: at }) => ({ of, at, parts: (of.parts ?? []).filter(part => at >= part.at! && at < part.at! + part.words.length) }))
    .filter(({ parts }) => !parts.some(left)))
const spell = (letters: readonly Letter[]) => letters.map(({ of, at }) => of.value[at]).join("")
const has = ({ of, parts }: Letter, mark: string) => of.around.some(one => one === mark) || parts.some(part => part.mark === mark)
/** The line breaks of these texts, each with the number of letters before it. */
const breaksOf = (texts: readonly Words[], letters: readonly Letter[]) => texts.flatMap((of, i) => (of.breaks ?? []).map(one =>
  ({ ...one, of, before: letters.filter(letter => texts.indexOf(letter.of) < i || (letter.of === of && letter.at < one.at)).length })))
/** The words from the first to the last of these letters of one text. */
const between = (letters: readonly Letter[]) => letters[0]!.of.value.slice(letters[0]!.at, letters.at(-1)!.at + 1)

/** Compares the marks and the links of the same words, letter by letter. So each counts once, and at its own place.
 * Undefined: the words are not the same. `breaks`: the line breaks of the texts, and whether the field has each at its place; `edge`: before or after all words. `kept`: for each link of the texts, in their order, whether the field has it on the same words. A link that shows no words is not told. */
export function compareWords(texts: readonly Words[], fields: readonly Occurrence[], drawn: readonly Words[]) {
  const is = lettersOf(drawn)
  const was = [() => false, isHidden, isSign, (part: Part) => isHidden(part) || isSign(part)]
    .map(left => lettersOf(texts, left)).find(letters => spell(letters) === spell(is))
  if (!was) return
  const lost: { mark: Mark; words: string; found: string; text: number; path?: string }[] = []
  const more: typeof lost = []
  const pathOf = (letter: number) => fields[drawn.indexOf(is[letter]!.of)]?.path
  const textOf = (letter: number) => texts.indexOf(was[letter]!.of)
  const named = new Set<number>()
  for (const part of texts.flatMap(({ parts = [] }) => parts)) {
    if (isLink(part) || part.mark === "other") continue
    const own = was.flatMap((letter, i) => letter.parts.includes(part) && !has(is[i]!, part.mark) ? [i] : [])
    if (!own.length) continue
    const other = is[own[0]!]!.parts.find(({ mark }) => mark !== "link" && !own.some(i => has(was[i]!, mark)))
    own.forEach(i => named.add(i))
    const words = between(own.map(i => was[i]!))
    lost.push({ mark: part.mark as Mark, words, found: other ? `${other.mark} "${words}"` : "plain words", text: textOf(own[0]!), path: pathOf(own[0]!) })
  }
  const seen = new Set<Part>()
  const tags = new Map(drawn.map(of => [of, of.around.map((mark): Part => ({ mark, words: of.value, classes: [] }))]))
  is.forEach(({ of, parts }, i) => {
    for (const part of [...parts, ...tags.get(of)!]) {
      if (part.mark === "link" || seen.has(part) || named.has(i) || has(was[i]!, part.mark)) continue
      seen.add(part)
      more.push({ mark: part.mark as Mark, words: part.words, found: `${part.mark} "${part.words}"`, text: textOf(i), path: pathOf(i) })
    }
  })
  const extra = breaksOf(drawn, is)
  const next = (i: number) => is[i] ? `before "${is[i].of.value.slice(is[i].at).split(" ").slice(0, 3).join(" ")}"` : "after the last words"
  const breaks = breaksOf(texts, was).sort((a, b) => Number(!!a.may) - Number(!!b.may)).map(({ of, at, before, element, may }) => {
    const same = extra.findIndex(one => one.before === before)
    if (same >= 0) extra.splice(same, 1)
    return { element, may, before, found: same >= 0, edge: !at || at >= of.value.length, where: next(before) }
  })
  // A link stands on the same words when it has the same first and last letter.
  const range = (letters: Letter[], test: (letter: Letter) => boolean) => `${letters.findIndex(test)} ${letters.findLastIndex(test)}`
  const links = [...new Set(is.flatMap(({ of, parts }) => [...parts.filter(isLink), ...of.link ? [of.link] : []]))]
    .map(link => ({ link, at: range(is, ({ of, parts }) => of.link === link || parts.includes(link as Part)) }))
  const wanted = texts.flatMap(({ parts = [] }) => parts.filter(isLink)).map(part => range(was, ({ parts }) => parts.includes(part)))
  return { lost, more, breaks, added: extra.map(({ before }) => next(before)), kept: wanted.map(at => at === "-1 -1" ? undefined : links.some(link => link.at === at)),
    links: links.flatMap(({ link, at }) => typeof link === "string" || wanted.includes(at) ? [] : [link.words]), letters: was, starts: drawn.map(of => is.findIndex(letter => letter.of === of)) }
}
