import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { cn } from "@/lib/utils"
import { aiClassAllowed } from "../renderer-expression-rule"
import { hasPastedCss } from "./adapt-paste"
import { allowedLosses, escapes } from "./allowed-losses"
import type { BlockReading, BlockToCheck, Check, CompareResult, ContentElement, ContentGroup, ContentItem, ContentList,
  Finding, LossId, Occurrence, Place, RowDifference } from "./check-types"
import { covers, endClass, meet, outdoes, settle, widths, type EndClass } from "./class-order"
import { compareWords, isHidden, isSign } from "./compare-words"
import { isBlock, isFlexBox, isInline, marksOf, standsApart } from "./content-list"
import { cssIcon } from "./css-pictures"
import { selectorParts, type Part as SelectorPart } from "./keep-css"
import { classParts, ownName } from "./paint-containment"
import { partMark } from "./part-mark"
import { readBlock } from "./read-block"
import { innerClassesOf } from "./site-parts"
import { hidesWords, setsSight } from "./tree"

type Drawn = BlockReading["elements"][number]
type Tag = ContentElement | Drawn
type Part = NonNullable<ContentItem["parts"]>[number]
/** Contents of the paste, and the places that draw them. `quiet`: another line names its fault. `now`: where its `words` stand, when two texts are exchanged. `link`: on which side of its link it belongs. `eaten`: contents that stand only inside its field. */
type Pair = { items: ContentItem[]; drawn: Occurrence[]; how: "same" | "hidden" | "changed" | "wrong-kind" | "moved" | "wrong-group"; swapped?: true; quiet?: true; now?: Occurrence; words?: string; link?: string; eaten?: ContentItem[] }
type Fits = Map<Occurrence, Map<ContentItem, Partial<{ points: number; same: boolean }> & { like: number }>>
type At = { place?: Place; path?: string; offset?: number; loss?: LossId; name?: string; row?: OddListRow }
/** A row of a list with one odd row. `of`: how many rows the list has. */
type OddListRow = { role: "first" | "middle" | "last"; of: number }

const plain = (text: string) => text.trim().replace(/\s+/g, " ")
const squash = (text: string) => text.replace(/\s+/g, "")
const isText = ({ kind }: Occurrence) => kind === "text" || kind === "title" || kind === "typed"
const without = (item: ContentItem, test: (part: Part) => boolean, instead = "") =>
  (item.parts ?? []).filter(test).reduce((value, { words }) => value.replace(words, instead), item.value)
const visible = (item: ContentItem) => plain(without(item, isHidden))
/** The words that only a screen reader says. */
const hiddenWords = (item: ContentItem) => item.screenReaderOnly ? [item.value] : (item.parts ?? []).filter(isHidden).map(({ words }) => words)
/** The link stands inside the words of the text. */
const holdsLink = ({ id }: ContentItem, link: ContentItem) => link.linkForm === "in-sentence" && link.sentence === id
const label = ({ tag, classes }: Tag) => [tag, ...classes].join(" ")
const nameOf = ({ kind, value }: ContentItem | Occurrence) => value ? `${kind} "${value}"` : kind
/** The part of the site that stands on this tag. */
const partOn = ({ attrs }: Tag) => attrs.find(({ name }) => name === partMark)?.value
const shared = (a: readonly string[], b: readonly string[]) => a.filter(name => b.includes(name)).length
const sameClasses = (a: Tag, b: Tag) => a.classes.length === b.classes.length && shared(a.classes, b.classes) === a.classes.length
/** An empty tag that says something by itself: a line break, or a dividing line. */
const ownTag = ({ tag }: Tag) => tag === "br" || tag === "hr" ? tag : undefined
const isDisplay = (name: string) => covers(name, "hidden") && covers("hidden", name)
/** Classes that say what Tailwind's base styles say for a tag without a class. */
const reset = /^(?:(?:[mp][a-z]{0,2}|border(?:-[a-z]{1,2})?|ring)-0|(?:rounded(?:-[a-z]{1,2})?|shadow)-none|bg-transparent)$/
const zeroMargin = /^m[trblxyse]?-0$/
const ownDisplay: Record<string, string> = { div: "block", p: "block", span: "inline" }
const [sides, edges] = [["", "x", "y", "t", "r", "b", "l", "s", "e"], ["", "-t", "-r", "-b", "-l"]]
const resets = [...sides.flatMap(side => [`m${side}-0`, `p${side}-0`]), ...edges.flatMap(edge => [`border${edge}-0`, `rounded${edge}-none`]), "border-x-0", "border-y-0",
  "ring-0", "shadow-none", "bg-transparent", "block", "inline"]

/** What a tag arranges its children with: "grid", "flex", or else a tag with such a class. */
function arranges({ classes, attrs }: Tag) {
  let by: string | undefined
  for (const name of [...classes, ...attrs.flatMap(attr => attr.name === "style" ? attr.value.split(";") : [])]) {
    if (/(?:^|:)\*{1,2}:|\[&>/.test(name)) {
      by ??= `tag with ${name}`
      continue
    }
    // The class of another tag inside.
    if (/\[&[^\]]*_/.test(name)) continue
    const own = name.replace(/\[[^\]]*\]/g, "").split(":").at(-1)!.replace(/^!|!$/g, "")
    const display = /^(?:inline-)?(flex|grid)$/.exec(own) ?? /display:\s*(?:inline-)?(flex|grid)/.exec(name)
    if (display) return display[1]!
    if (/^(?:columns|-?space-[xy]|divide-[xy])(?:-|$)/.test(own)) by ??= `tag with ${name}`
  }
  return by
}
export const contentsTag = "contents tag"
/** A row number typed in the code, that is not the row where the field is drawn. */
const wrongRow = ({ path = "", rows }: Occurrence) =>
  rows.some(({ list, row }) => path.startsWith(`${list}[`) && Number.parseInt(path.slice(list.length + 1), 10) !== row)

/** How well a place of the block fits a content: `same`, or only the same kind at the same place. */
function fit(item: ContentItem, found: Occurrence): { points: number; same: boolean } | undefined {
  const kind = item.kind === "button" ? "link" : item.kind
  const inside = !item.inLink === !found.inLink ? 0.5 : 0
  if (kind === "text" && isText(found)) {
    if (found.value && !wrongRow(found) && (found.value === item.value || found.value === visible(item)))
      return { same: true, points: 10 + inside + (item.level && found.kind === "title" ? 0.5 : 0) }
    const words = item.value.split(" ")
    return { same: false, points: 1 + (wrongRow(found) ? 0 : shared(words, found.value.split(" ")) / words.length) }
  }
  if ((item.sign || kind === "icon") && found.kind === "icon") return { points: 4 + inside, same: true }
  const same = kind === found.kind && (kind === "drawing" ? item.look === found.look : item.value === found.value)
  const drawings = (kind === "icon" || kind === "drawing" || item.sign) && (found.kind === "icon" || found.kind === "drawing")
  return kind === found.kind || drawings ? { points: same ? 6 : 2, same } : undefined
}

/** Where each value stands in the words, one after the other. Undefined: one has other spaces inside. */
function spots(words: string, values: readonly string[]) {
  let end = 0
  const all = values.map(value => {
    const at = end < 0 ? -1 : words.indexOf(value, end)
    end = at < 0 ? -1 : at + value.length
    return at
  })
  return end < 0 ? undefined : all
}

/** Neighbours in `all` that are still free and together hold one of the wanted words. */
function runOf<T>(all: readonly T[], free: Set<T>, wordsOf: (one: T) => string | undefined, wanted: string[]): T[] | undefined {
  for (let start = 0; start < all.length; start++) {
    let words = ""
    for (let i = start; i < all.length && free.has(all[i]!) && wordsOf(all[i]!) !== undefined; i++) {
      words += wordsOf(all[i]!)
      if (i > start && wanted.includes(words)) return all.slice(start, i + 1)
    }
  }
}

/** A block with two exchanged texts is read as if each stood in its place. That is right when more contents then match. */
function match(list: ContentList, occurrences: Occurrence[], elements: readonly Drawn[]): Pair[] {
  const fits: Fits = new Map()
  const now = new Map<number, Occurrence>()
  const ofPaste = (one: Occurrence) => (one.kind === "text" || one.kind === "title") && one.value && !wrongRow(one) && !now.has(one.order) &&
    list.items.some(({ kind, value }) => kind === "text" && value.includes(one.value))
  let best = align(list, occurrences, elements, fits)
  for (let all = occurrences; ;) {
    const from = best
    let next: { all: Occurrence[]; two: Occurrence[] } | undefined
    const texts = all.filter(ofPaste)
    for (const one of texts) for (const other of from.loose.has(one) ? texts : []) {
      if (one.value === other.value) continue
      const give = (to: Occurrence, by: Occurrence) => ({ ...to, value: by.value, parts: by.parts, paragraphs: by.paragraphs, breaks: by.breaks })
      const tried = all.map(found => found === one ? give(one, other) : found === other ? give(other, one) : found)
        .map((found, _, those) => found.kind === "link" && [one, other].some(({ inLink }) => inLink === String(found.order))
          ? { ...found, value: those.filter(({ inLink, kind }) => inLink === String(found.order) && kind === "text").map(({ value }) => value).join(" ") } : found)
      const result = align(list, tried, elements, fits)
      if (result.score > best.score + 1) [best, next] = [result, { all: tried, two: [one, other] }]
    }
    if (!next) break
    all = next.all
    const [one, other] = next.two.map(({ order }) => occurrences[order - 1]!)
    now.set(one!.order, other!).set(other!.order, one!)
  }
  for (const pair of best.pairs) {
    const moved = pair.drawn.filter(({ order }) => now.has(order))
    if (moved.length > 1) pair.how = "changed"
    else if (moved.length) Object.assign(pair, { now: now.get(moved[0]!.order), words: moved[0]!.value })
  }
  return best.pairs
}

/** One reading of the block: its pairs, the places that do not fit well, and how well the whole fits. */
function align(list: ContentList, occurrences: Occurrence[], elements: readonly Drawn[], known: Fits) {
  // The words of a link in a sentence belong to the text around it.
  const items = list.items.filter(item => item.linkForm !== "in-sentence")
  const [free, spare] = [new Set(items), new Set(occurrences)]
  const pairs: Pair[] = []
  const take = (of: ContentItem[], drawn: Occurrence[], how: Pair["how"]) => {
    of.forEach(item => free.delete(item))
    drawn.forEach(found => spare.delete(found))
    pairs.push({ items: of, drawn, how })
  }
  const how = (item: ContentItem, found: Occurrence) => item.kind === "text" && isText(found) && found.value !== item.value ? "hidden" : "same"

  // Whole contents in the order of both, the most and the best that fit.
  // Between equal ones the same row and the same classes decide. The texts around a place tell its row.
  const [had, has] = [list.elements, elements].map(tags => new Map(tags.map(({ id, classes }) => [id, classes])))
  let depth = 1
  const rowOf = ({ rows }: ContentItem) => rows.slice(0, depth).map(({ group, row }) => `${group} ${row}`).join()
  const mates = new Map<Occurrence, Set<string>>()
  const fitOf = (item: ContentItem, found: Occurrence) => {
    const row = known.get(found) ?? known.set(found, new Map()).get(found)!
    if (!row.has(item)) {
      const classes = had!.get(item.element) ?? []
      row.set(item, { ...fit(item, found), like: shared(classes, has!.get(found.element) ?? []) / Math.max(1, classes.length) / 4 })
    }
    return row.get(item)!
  }
  const near = (item: ContentItem, found: Occurrence) => fitOf(item, found).like +
    ((mates.get(found)?.has(rowOf(item)) ?? item.rows.at(-1)?.row === found.rows.at(-1)?.row) ? 0.25 : 0)
  function walk() {
    const best = Array.from({ length: items.length + 1 }, () => new Float64Array(occurrences.length + 1))
    const step = (i: number, j: number) => {
      const { points } = fitOf(items[i]!, occurrences[j]!)
      return points && points + near(items[i]!, occurrences[j]!) + best[i + 1]![j + 1]!
    }
    for (let i = items.length - 1; i >= 0; i--) for (let j = occurrences.length - 1; j >= 0; j--)
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, step(i, j) ?? 0)
    const steps: [ContentItem, Occurrence][] = []
    for (let i = 0, j = 0; i < items.length && j < occurrences.length;) {
      if (step(i, j) === best[i]![j]) steps.push([items[i++]!, occurrences[j++]!])
      else if (best[i + 1]![j] === best[i]![j]) i++
      else j++
    }
    return steps
  }
  // First the outer row, told by the words that stand only once in the paste. Then the exact row, told by the closest words.
  const tagOf = new Map(elements.map(tag => [tag.id, tag]))
  for (const rows of [1, Infinity]) {
    const steps = walk().filter(([item, found]) => item.kind === "text" && fitOf(item, found).same &&
      (rows > 1 || items.filter(other => other.kind === "text" && visible(other) === visible(item)).length < 2))
    depth = rows
    mates.clear()
    const whole = new Map(steps.map(([item, found]) => [String(found.order), rowOf(item)]))
    for (const found of occurrences) for (let host = tagOf.get(found.element); host && !mates.has(found); host = tagOf.get(host.parent ?? "")) {
      const near = host.holds.flatMap(id => id !== String(found.order) && whole.has(id) ? [whole.get(id)!] : [])
      if (near.length) mates.set(found, new Set(near))
    }
  }
  const places = new Map<ContentItem, Occurrence>()
  // Hidden words wait: the same words in sight may be a part of a text beside them.
  const late = new Map<ContentItem, Occurrence>()
  for (const [item, found] of walk()) if (!fitOf(item, found).same) places.set(item, found)
    else if (item.screenReaderOnly) late.set(item, found)
    else take([item], [found], how(item, found))

  // The same content at another place. Two that stand at the place of each other changed places.
  for (const item of free) {
    const found = [...spare].find(one => !late.has(item) && !wrongRow(one) && fit(item, one)?.same)
    if (found) take([item], [found], "moved")
  }
  // A link without its words is the link of the paste, and the words are named.
  for (const item of free) if (item.kind === "link" || item.kind === "button") {
    const empty = [...spare].find(({ kind, value }) => kind === "link" && !value)
    if (empty) take([item], [empty], "same")
  }
  const moved = pairs.filter(pair => pair.how === "moved")
  const [units, drawn] = [items.filter(item => !item.inLink), occurrences.filter(found => !found.inLink)]
  for (const pair of moved) {
    const [item, found] = [pair.items[0]!, pair.drawn[0]!]
    const other = moved.find(({ items: [a], drawn: [b] }) => places.get(item) === b && places.get(a!) === found) ??
      pairs.find(({ items: [a], drawn: [b], how }) => how === "same" && a!.kind === item.kind && [1, -1].some(way =>
        units[units.indexOf(item) + way] === a && units.includes(item) && drawn.includes(found) && drawn[drawn.indexOf(found) - way] === b))
    if (!other) continue
    other.how = "moved"
    pair.swapped = other.swapped = true
  }

  // Then the words of what is left. A sign in a text may be an icon beside it.
  // The hidden words of a text that has its place may stand in a field of their own beside it.
  for (const item of [...free, ...pairs.flatMap(pair => pair.how === "hidden" ? pair.items : [])]) {
    if (item.kind !== "text") continue
    const old = pairs.find(({ items }) => items[0] === item)
    if (old) spare.add(old.drawn[0]!)
    // A link in the sentence may stand between its fields, as a link of the block around the same words.
    const links = list.items.filter(link => holdsLink(item, link))
    const linkAt = (found: Occurrence) => found.kind === "link" ? links.findIndex(({ value }) => [value, visible({ ...item, value })].some(words => squash(words) === squash(found.value))) : -1
    const run = runOf(occurrences, spare, found => isText(found) ? squash(found.value) : found.kind === "icon" ? "\0" : linkAt(found) < 0 ? undefined : "",
      (old ? [item.value] : [item.value, visible(item), without(item, isSign, "\0")]).map(squash))
    if (old && !run?.includes(old.drawn[0]!)) spare.delete(old.drawn[0]!)
    if (!run || (old && !run.includes(old.drawn[0]!))) continue
    if (old) pairs.splice(pairs.indexOf(old), 1)
    for (const found of run) if (linkAt(found) >= 0) take(links.splice(linkAt(found), 1), [found], "same")
    const values = run.flatMap(found => isText(found) ? [found.value] : [])
    const same = [item.value, visible(item)].some(words => spots(words, values))
    take([item], run.filter(({ kind }) => kind !== "link"), !same ? "changed" : squash(values.join("")) === squash(visible(item)) && visible(item) !== item.value ? "hidden" : "same")
  }
  for (const [item, found] of late) if (spare.has(found)) take([item], [found], "same")
  // A link in a sentence that shows only an icon is told by its icon.
  for (const link of list.items) {
    const text = list.items.find(item => holdsLink(item, link))
    const icon = text && !visible({ ...text, value: link.value }) && pairs.find(({ items: [item] }) => item!.inLink === link.id)?.drawn[0]
    const found = icon && [...spare].find(({ kind, value, order }) => kind === "link" && !value && icon.inLink === String(order))
    if (found) take([link], [found], "same")
  }
  // One that stands before a content that it must follow is at another place.
  const crossed = (many: "drawn" | "items") => pairs.filter(one => one[many].length > 1 && pairs.some(other => other.how !== "moved" && other.items[0]!.linkForm !== "in-sentence" &&
    one.items[0]!.order < other.items[0]!.order !== one.drawn[0]!.order < other.drawn[0]!.order && other !== one)).forEach(pair => pair.how = "moved")
  crossed("drawn")
  for (const found of spare) {
    const read = (words: (item: ContentItem) => string) =>
      isText(found) ? runOf(items, free, item => item.kind === "text" ? squash(words(item)) : undefined, [squash(found.value)]) : undefined
    const run = read(({ value }) => value) ?? read(visible)
    if (!run) continue
    // One title may hold all of one heading, and one field the paragraphs of one text. Any other content needs a field of its own.
    const heading = list.elements.some(({ tag, holds }) => /^h[1-6]$/.test(tag) && run.every(({ id }) => holds.includes(id))) ||
      (found.paragraphs?.length === run.length && run.every((item, i) => (!i || item.follows === run[i - 1]!.id) && [item.value, visible(item)].includes(found.paragraphs![i]!)))
    const own = run.find(({ level }) => !level === (found.kind !== "title")) ?? run[0]!
    take(heading ? run : [own], [found], [({ value }: ContentItem) => value, visible].some(words => spots(found.value, run.map(words))) ? "same" : "changed")
    if (!heading) pairs.at(-1)!.eaten = run.filter(item => item !== own)
  }
  crossed("items")
  for (const [item, found] of places) if (free.has(item) && spare.has(found)) {
    // Changed words in one of several fields for one text.
    const at = occurrences.indexOf(found)
    const fields = item.kind !== "text" || !isText(found) ? [found] : [occurrences[at - 1], found, occurrences[at + 1]].filter(one => one &&
      (one === found || (spare.has(one) && isText(one) && one.value && (wrongRow(one) || shared(one.value.split(" "), item.value.split(" ")) * 2 >= one.value.split(" ").length)))) as Occurrence[]
    take([item], fields, item.kind === "text" && isText(found) ? "changed" : (item.kind === "button" ? "link" : item.kind) === found.kind ? "same" : "wrong-kind")
  }
  const fault = ({ how }: Pair) => how !== "same" && how !== "hidden"
  const score = pairs.reduce((sum, pair) => sum + pair.items.length * (fault(pair) ? pair.how === "moved" ? 6 : 1 : 10) + pair.items.reduce((all, item) =>
    all + 8 * near(item, pair.drawn[0]!) + (!item.level === (pair.drawn[0]!.kind !== "title") ? 3 : 0), 0), 0) - spare.size - free.size
  return { pairs, score, loose: new Set([...spare, ...pairs.filter(fault).flatMap(({ drawn }) => drawn)]) }
}

/** The size that the classes set at every width, as "width height". */
function sizeOf(classes: readonly string[]) {
  const value = (name: string) => classes.find(token => token.startsWith(`${name}-`))?.slice(name.length + 1)
  const [width, height] = [value("size") ?? value("w"), value("size") ?? value("h")]
  return width && height && `${width} ${height}`
}
/** Width and height are lengths, the same at every width of the screen. `fills`: the width may also be a part of the tag around it. */
function sizeIsFixed(classes: readonly string[], fills = false) {
  const sizes = classes.filter(name => /(?:^|:)!?(?:(?:min|max)-)?(?:w|h|size)-|\[(?:(?:min|max)-)?(?:width|height):/.test(name))
  return /size-|w-.* h-|h-.* w-/.test(sizes.join(" ")) && sizes.every(name => /^!?(?:w|h|size)-(?:\d*\.?\d+|\[\d*\.?\d+(?:px|r?em)\])!?$/.test(name) ||
    (fills && /^!?w-(?:full|\d+\/\d+|\[\d*\.?\d+%\])!?$/.test(name)))
}
/** The width classes that a link needs to be as wide as the button that it was. A browser draws a button without a width as wide as
 * its words (HTML standard, button layout), but a link with a display of its own fills the row. In a flex or grid box, and with
 * `absolute`, both follow the box around them, so there the width stays open. */
export function buttonWidth(was: ContentElement, around?: ContentElement): string[] {
  if ([was, around].some(tag => tag?.attrs.some(({ name, value }) => name === "style" && /(?:^|;)\s*(?:width|display|position)\s*:/.test(value)))) return []
  const [own, outer] = [was, around].map(tag => (tag?.classes ?? []).filter(token => ownName(token) !== undefined)
    .map(token => ({ when: classParts(token).conditions.join(":"), name: classParts(token).name })))
  const isPlace = (name: string) => /^(?:static|relative|sticky|absolute|fixed)$/.test(name)
  const width = new Map(own!.filter(({ name }) => /^(?:(?:w|size)-|\[width:)/.test(name)).map(({ when, name }) => [when, name]))
  // Every size of the screen with the smaller ones, then any other single condition that changes one of the two boxes, such as `max-md`.
  const screens = ["", ...widths]
  const others = [...own!, ...outer!].filter(({ when, name }) => !screens.includes(when) && !/:(?![^[]*\])/.test(when) && (isDisplay(name) || isPlace(name)))
  const added = new Set<string>()
  for (const path of [...screens.map((_, i) => screens.slice(0, i + 1).reverse()), ...others.map(({ when }) => [when, ""])]) {
    const last = (names: typeof own, test: (name: string) => boolean) =>
      path.map(when => names!.findLast(one => one.when === when && test(one.name))?.name).find(Boolean) ?? ""
    const from = path.find(when => width.has(when)) ?? ""
    const [now, outside] = [width.get(from) ?? "w-auto", last(outer, isDisplay)]
    if (outside === "hidden" || (now !== "w-auto" && !added.has(from))) continue
    const follows = /^(?:(?:inline-)?(?:flex|grid)|contents)$/.test(outside) || /^(?:absolute|fixed)$/.test(last(own, isPlace))
    if (follows ? now === "w-auto" : now === "w-fit" || !/^(?:block|flex|grid|flow-root|list-item)$/.test(last(own, isDisplay))) continue
    width.set(path[0]!, follows ? "w-auto" : "w-fit")
    added.add(path[0]!)
  }
  return [...added].map(when => when ? `${when}:${width.get(when)}` : width.get(when)!)
}
/** A font weight or a real text colour, also in dark mode or at a width. Its groups: the variants, and the colour. */
const weightOrColor = /^((?:(?:dark|(?:max-)?(?:sm|md|lg|xl|2xl)):)*)(?:font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)|(text-(?:(?:black|white|[a-z]+-\d{2,3})(?:\/\d+)?|\[#[\da-f]{3,8}\])))$/
/** An icon that nothing around it changes: always `absolute`, with a size of its own, and a colour of its own for each of these colours. */
function standsAlone(classes: readonly string[], colors: readonly string[]) {
  return classes.includes("absolute") && !classes.some(name => /(?:^|:)!?(?:static|relative|sticky|fixed|\[position:)/.test(name)) &&
    // The drawing may fill the icon.
    sizeIsFixed(classes.filter(name => name !== "[&>svg]:size-full")) && !classes.some(name => /[\d.](?:em|ex|ch|cap|ic|lh)\b/.test(name)) &&
    colors.every(color => !classes.some(name => /(?:^|:)!?text-(?:inherit|current)!?$/.test(name)) && classes.some(name => weightOrColor.exec(name)?.[2] && weightOrColor.exec(name)![1] === weightOrColor.exec(color)![1]))
}
/** Lucide writes these classes on every icon that it draws. They name the drawing, and no style of Tailwind belongs to them. */
const lucideName = /^lucide(?:-|$)/
/** What KitIcon draws by itself (ICON_HOST_CLASS in components/block-kit/index.tsx). A test compares this with the kit. */
const inLine = { host: "inline-grid size-[1em] shrink-0 place-items-center align-middle", drawing: "size-full" }
export const iconLooks: Readonly<Record<string, typeof inLine>> = { left: inLine, right: inLine,
  tile: { host: "grid size-12 shrink-0 place-items-center rounded-xl bg-brand text-brand-foreground", drawing: "size-6" },
  pasted: { host: "block", drawing: "size-full" } }
/** The look of KitIcon that its classes in the block do not replace. */
function ownLook({ classes, place = "" }: Drawn): string[] {
  const { host, drawing } = iconLooks[place] ?? inLine
  const own = classes.map(name => name.replace(/^!|!$/g, ""))
  const kept = cn(host, own).split(" ").filter(name => host.split(" ").includes(name) && !own.includes(name))
  // Round corners show only on something that is painted or cut off.
  const painted = kept.some(name => name.startsWith("bg-")) || own.some(name => /(?:^|:)(?:bg-(?!transparent$)|(?:inset-)?(?:ring|shadow)|border|outline|overflow-)/.test(name))
  const side = drawing.slice(5)
  const fits = drawing === "size-full" || !sizeOf(own) || own.some(name => /^\[&[>_]svg\]:!?(?:size|w|h)-/.test(name)) ||
    (sizeOf(own) === `${side} ${side}` && !own.some(name => /:(?:size|w|h)-/.test(name)))
  return [...kept.filter(name => /^(?:bg|text)-/.test(name) || (painted && /^rounded-/.test(name)) || (/^size-\d/.test(name) && !sizeOf(own))),
    ...fits ? [] : [`${drawing} on its drawing`]]
}
/** The width and the height of an icon, by the screen or the dark mode where they count. "" is everywhere. */
type Sizes = Map<string, { w?: string; h?: string }>
const onScreen = /^(?:dark|(?:(?:max|min)-)?(?:sm|md|lg|xl|2xl)|(?:max|min)-\[[^\]]+\])$/
/** A condition that says for which tag inside the class is: `*`, `**`, `[&_svg]`, `data-[slot=icon]`. */
const inner = /^(?:\*\*?|\[&[^&]*\]|(data|aria)-\[([^\]]+)\])$/
function sizesOf(all: readonly { when: string; name: string }[]): Sizes {
  const sizes: Sizes = new Map()
  // Tailwind writes `size-` before `w-` and `h-`.
  for (const { when, name } of all.toSorted((a, b) => Number(b.name.startsWith("size-")) - Number(a.name.startsWith("size-")))) {
    const [, kind, value] = /^(size|w|h)-(.+)$/.exec(name) ?? []
    if (value) sizes.set(when, { ...sizes.get(when), ...(kind !== "h" && { w: value }), ...(kind !== "w" && { h: value }) })
  }
  return sizes
}
const sizesIn = (classes: readonly string[]) => sizesOf(classes.map(token => ({ when: classParts(token).conditions.join(":"), name: classParts(token).name })))
/** A size in pixels, where 1 is 4 pixels as Tailwind has it. */
function pixels(size = "") {
  const [, step, , length, unit] = /^(?:([\d.]+)|(px)|\[([\d.]+)(px|rem)\])$/.exec(size) ?? []
  return step ? Number(step) * 4 : length ? Number(length) * (unit === "rem" ? 16 : 1) : size === "px" ? 1 : undefined
}
const isSameSize = (one?: string, other?: string) => one === other || (pixels(one) !== undefined && pixels(one) === pixels(other))
/** The class for one side or for both. Both are one class only where a block may have it: `w-[calc(100%-8px)]` is allowed, `size-[calc(100%-8px)]` is not. */
const sizeClasses = (when: string, { w, h }: { w?: string; h?: string }) => {
  const on = when && `${when}:`
  return w && w === h && aiClassAllowed(`${on}size-${w}`) ? [`${on}size-${w}`] : [...(w ? [`${on}w-${w}`] : []), ...(h ? [`${on}h-${h}`] : [])]
}
/** The sizes of all layers. A layer that sizes a side everywhere ends that side: what stands behind it does not count. */
function mergeSizes(layers: readonly Sizes[]): Sizes {
  const all: Sizes = new Map()
  for (const layer of layers) {
    const base = all.get("") ?? {}
    for (const [when, size] of layer) for (const side of ["w", "h"] as const)
      if (size[side] !== undefined && base[side] === undefined && all.get(when)?.[side] === undefined) all.set(when, { ...all.get(when), [side]: size[side] })
  }
  return all
}
/** The classes of the pasted tag that size it, and that a block can have. With `hosts`, the tags around it from the nearest on: what they set for it, a part of the site also in its own file. */
function sizesFor(tag: ContentElement, hosts?: readonly ContentElement[]) {
  const from = hosts ?? [tag]
  const read = from.map((host, i) => [...(hosts ? innerClassesOf(partOn(host) ?? "") : []), ...host.classes].flatMap(token => {
    const { conditions, name } = classParts(token), when = conditions.filter(one => onScreen.test(one)), rest = conditions.filter(one => !onScreen.test(one))
    if (!/^(?:size|w|h)-(?:\[.+\]|auto|full|px|screen|[\d./]+|\d?x[sl]|sm|md|lg|[dls]?v[hw])$/.test(name) || !rest.every(one => inner.test(one)) || !aiClassAllowed([...when, name.replace(/^size/, "w")].join(":"))) return []
    const parts = selectorParts(rest.reduce((all, one) => {
      const [, kind, asked] = inner.exec(one)!
      return one === "*" ? `${all} > *` : one === "**" ? `${all} *` : all + (kind ? `[${kind}-${asked}]` : one.slice(2, -1).replace(/(?<!\\)_/g, " "))
    }, "*"))
    const is = hosts ? parts.length > 1 && selects(parts, tag, hosts.slice(0, i + 1)) : !rest.length
    return is === false ? [] : [{ when: when.join(":"), name, isSure: is === true }]
  }))
  const [sure, unsure] = [true, false].map(isSure => read.map(all => sizesOf(all.filter(one => one.isSure === isSure))).filter(({ size }) => size))
  return { sure: sure!, unsure: unsure! }
}
/** Whether a selector means this tag, from the last of its hosts on. Undefined: that cannot be told from the paste. */
function selects(parts: readonly SelectorPart[], tag: ContentElement, hosts: readonly ContentElement[]): boolean | undefined {
  const { join, tokens } = parts.at(-1)!, own = isMeant(tokens, tag)
  if (parts.length === 1) return !hosts.length && own
  if (own === false || !hosts.length) return false
  if (/[+~]/.test(join)) return undefined
  const above = (join.trim() === ">" ? hosts.slice(0, 1) : hosts).map((host, i) => selects(parts.slice(0, -1), host, hosts.slice(i + 1)))
  return above.includes(true) ? own : above.includes(undefined) ? undefined : false
}
function isMeant(tokens: SelectorPart["tokens"], { tag, classes, attrs }: ContentElement): boolean | undefined {
  let answer: boolean | undefined = true
  for (let i = 0; i < tokens.length; i++) {
    const { kind, text, name } = tokens[i]!
    let is: boolean | undefined
    if (kind === "tag") is = name === "*" || name.toLowerCase() === tag
    else if (kind === "class") is = classes.includes(name)
    else if (kind === "attr") {
      const [, asked, sign, wanted = ""] = /^\[\s*(class|role|(?:aria|data)-[\w-]+)\s*(?:([*^$~]?=)\s*["']?([^"'\]]*)["']?\s*)?\]$/.exec(text) ?? []
      const value = asked === "class" ? classes.join(" ") : attrs.find(attr => attr.name === asked)?.value
      if (asked) is = value !== undefined && (!sign || (sign === "=" ? value === wanted : sign === "*=" ? value.includes(wanted) : sign === "^=" ? value.startsWith(wanted)
        : sign === "$=" ? value.endsWith(wanted) : value.split(/\s+/).includes(wanted)))
    } else if (/^:(?:not|is|where)$/.test(text)) {
      const end = tokens.findIndex((other, at) => at > i && other.text === ")" && !other.deep), inside = tokens.slice(i + 2, Math.max(end, 0))
      const found = end < 0 || inside.some(({ kind, text }) => kind === "comb" || kind === "other" && text !== ",") ? [undefined]
        : inside.reduce<SelectorPart["tokens"][]>((all, token) => token.text === "," ? [...all, []] : [...all.slice(0, -1), [...all.at(-1)!, token]], [[]]).map(one => isMeant(one, { tag, classes, attrs } as ContentElement))
      const some = found.includes(true) || (found.includes(undefined) ? undefined : false)
      is = text === ":not" && some !== undefined ? !some : some
      if (end > i) i = end
    }
    if (is === false) return false
    if (is === undefined) answer = undefined
  }
  return answer
}
/** The class gives an icon the width and the height of this viewBox, one to the other. */
function isRatio(name: string, [width, height]: NonNullable<ContentElement["viewBox"]>) {
  const [, a, b] = /^aspect-\[([\d.]+)\/([\d.]+)\]$/.exec(name) ?? []
  return Math.abs(Number(a) * height - Number(b) * width) < 1e-6
}
/** Round corners of the tag itself, at every width or at some. */
const corner = /^(?:(?:(?:max-)?(?:sm|md|lg|xl|2xl)|(?:min|max)-\[[^\]]+\]):)*!?rounded(?:-.+|!)?$/
/** The variant of a class for round corners. */
const roundAt = (token: string) => /^(.*:)?rounded(?!-none$)(?:-.+)?$/.exec(token)?.slice(1).map((variant = "") => variant)[0]

/** A link that shows only an icon has its name in a label that only a screen reader says. So the name
 * from an attribute counts as hidden words after its icon, the one thing that the block has more. */
function withNames(list: ContentList): ContentList {
  let { items, elements } = list
  for (const { id: link, name, value, element, place, rows } of list.items) {
    const last = items.filter(({ inLink }) => inLink === link).at(-1)
    if (!name || value || !last) continue
    const own: ContentItem = { id: `name-of-${link}`, kind: "text", value: name, order: last.order + 0.5, place, element: `name-of-${link}`, rows, inLink: link, screenReaderOnly: true }
    items = items.flatMap(item => item === last ? [item, own] : item.id === link ? [{ ...item, value: name }] : [item])
    elements = [...elements.map(tag => tag.holds.includes(link) ? { ...tag, holds: [...tag.holds, own.id] } : tag),
      { id: own.element, tag: "span", classes: ["sr-only"], attrs: [], place, parent: element, holds: [own.id] }]
  }
  return { ...list, items, elements }
}

/** The contents of the paste times the places of the block: the table of all pairs is made in memory. The largest free library file needs 1,256,641. */
export const cellsLimit = 4_000_000
export const tooManyCells = "#cells"

/** Compares a block with the contents of its paste. The sample may be that of the AI, or the settled one. */
export function compareBlock(paste: ContentList, block: BlockToCheck): CompareResult {
  const { occurrences, elements: written, lists, unread } = readBlock(block)
  const list = withNames(paste)
  const { items } = list
  const result: CompareResult = { verdict: "no-fault-found", faults: [], allowed: [], notCompared: [], waiting: { images: 0, icons: 0, links: 0 }, groups: [] }
  if (items.length * occurrences.length > cellsLimit)
    return { ...result, verdict: "not-fully-compared", notCompared: [{ what: tooManyCells, reason: "more contents than the check can compare" }] }
  const pasted = new Map(list.elements.map(element => [element.id, element]))
  const itemOf = new Map(items.map(item => [item.id, item]))
  /** Words that stand in no tag, such as those of a removed form part, get a tag without classes. */
  const tagOf = ({ element, id, place }: ContentItem): ContentElement => pasted.get(element) ?? { id: "", tag: "", classes: [], attrs: [], place, holds: [id] }
  // The rows of a React list share a place, but each tag and each content has a `Place` object of its own.
  const idsAt = (all: { place: Place; id: string }[]) => new Map<Place | undefined, string>(all.map(({ place, id }) => [place, id]))
  const [tagAt, itemAt] = [idsAt(paste.elements), idsAt(paste.items)]
  /** The tag or the content of this place holds that content. */
  function covers(place: Place, one: ContentItem) {
    const [tag, item] = [tagAt.get(place), itemOf.get(itemAt.get(place) ?? "")]
    for (let host = pasted.get(one.element); host; host = pasted.get(host.parent ?? "")) if (host.id === tag) return true
    const rowOf = ({ rows }: ContentItem) => rows.map(({ group, row }) => `${group} ${row}`).join()
    return !!item && rowOf(item) === rowOf(one) &&
      place.start <= one.place.start && one.place.start < place.end
  }
  const said = new Set<string>()
  /** The words of every line, also of one that is not given again. */
  const marks: { words: string[]; place?: Place; fault?: boolean }[] = []

  // The rows of a list have one code, so its fault is one line, with the place of the first row.
  // What only some rows have is named for each of them. In a list with one odd row, each fault tells its rows (`oddRows`).
  const oddRows = new Map<string, { finding: Finding; row: OddListRow }[]>()
  function say(check: Check, expected: string, found: string, { place, path, offset, loss, name, row }: At) {
    marks.push({ words: `${expected} ${found}`.split(" "), place, fault: !loss })
    const key = [check, offset, expected, found, loss, loss === "row-difference" && (tagAt.get(place) ?? itemAt.get(place)), !loss && row?.role].join("|")
    if ((offset !== undefined || (row && !loss)) && said.has(key)) return
    said.add(key)
    const finding = { check, ...(place && { place }), ...(path && { path }), expected, found }
    if (loss) result.allowed.push({ ...finding, loss, silent: allowedLosses[loss].silent, ...(name !== undefined && { name }) })
    else result.faults.push(finding)
    const all = [check, offset, expected, found].join("|")
    if (row && !loss) oddRows.set(all, [...oddRows.get(all) ?? [], { finding, row }])
  }
  function open(what: string, reason: string, place?: Place, path?: string) {
    marks.push({ words: `${what} ${reason}`.split(" "), place })
    result.notCompared.push({ what, reason, ...(place && { place }), ...(path && { path }) })
  }
  const notRead = "a part of the block was not read"
  for (const { what, offset } of unread) open(`${what} at offset ${offset}`, "a form that the check does not know")

  // The first and the last of a type are told on the whole drawn tree, before any tag is left out.
  const given = new Set(list.elements.flatMap(({ classes }) => classes))
  const endsOf = ({ classes }: Drawn) => classes.map(token => endClass(token, given.has(token))).filter(({ when }) => when)
  const writtenTags = new Map(written.map(tag => [tag.id, tag]))
  const hostsOf = (tag: Drawn): Drawn[] => writtenTags.has(tag.parent ?? "") ? [writtenTags.get(tag.parent!)!, ...hostsOf(writtenTags.get(tag.parent!)!)] : []
  const headings = new Map(occurrences.flatMap(({ kind, element, heading }) => kind === "title" ? [[element, `h${resolveFieldContract({ contract: "title", heading }).headingDefaultLevel}`]] : []))
  const printed = ({ id, tag }: Drawn) => headings.get(id) ?? { KitIcon: "span", KitImage: "img", RichText: "div", Text: "span" }[tag] ?? tag
  const isEnd = (tag: Drawn, when: string) =>
    written.filter(other => other.parent === tag.parent && printed(other) === printed(tag)).at(/^(?:group-)?first/.test(when) ? 0 : -1) === tag
  function holdsOn(tag: Drawn, { when = "" }: EndClass) {
    const name = /^group-[^/]*\/(.+)$/.exec(when)?.[1]
    if (!name) return isEnd(tag, when)
    // Tailwind takes any tag around it with this name.
    const hosts = hostsOf(tag).filter(({ classes }) => classes.includes(`group/${name}`))
    if (hosts.length > 1) say("class-added", "a group name of its own for the inner list", `group/${name} on two tags, one in the other`, { offset: hosts[0]!.offset })
    return hosts.some(host => isEnd(host, when))
  }
  const hasEnds = written.some(tag => endsOf(tag).length > 0)
  /** The classes that won over a plain one, by tag, and the empty tags that a condition hides in this row at every width. */
  const [overs, off] = [new Map<string, Set<string>>(), new Set<string>()]
  const read = !hasEnds ? written : written.map(tag => {
    // A group name only marks the tag for the classes inside it.
    const own = settle(tag.classes.filter(name => given.has(name) || !name.startsWith("group/")), given, one => holdsOn(tag, one))
    for (const two of own.unsure) say("class-added", "one class for each property in a row", `${two} on ${tag.tag}`, { offset: tag.offset })
    overs.set(tag.id, own.over)
    const displays = own.classes.map(name => endClass(name, true)).filter(({ name }) => isDisplay(name))
    if (!tag.holds.length && endsOf(tag).some(({ name }) => isDisplay(name)) && displays.some(({ token }) => token === "hidden") && displays.every(({ name }) => name === "hidden")) off.add(tag.id)
    return { ...tag, classes: own.classes }
  })
  /** The size of a space, whose tag is the closest one with that class. */
  const spaceSizeOf = ({ spaceSize = "", element }: Occurrence) => !hasEnds ? spaceSize : settle(spaceSize.split(" "), given, one => {
    const near = [writtenTags.get(element)!, ...hostsOf(writtenTags.get(element)!)].flatMap(host => written.filter(tag => (tag === host || hostsOf(tag).includes(host)) && tag.classes.some(name => name.startsWith(one.raw))))
    return !!near[0] && holdsOn(near[0], one)
  }).classes.sort().join(" ")

  const pairs = match(list, occurrences, read)
  // Hidden words are left out, or stay in a tag that hides them from the eye.
  const unseen = new Set(read.filter(({ classes }) => hidesWords(classes)).flatMap(({ holds }) => holds))
  // A field that holds only such words is no part of the text in sight.
  const aside = new Map<number, ContentItem>()
  for (const pair of pairs) {
    const seen = pair.drawn.filter(({ value }) => !hiddenWords(pair.items[0]!).includes(value))
    if (!seen.length) continue
    for (const found of pair.drawn) if (!seen.includes(found)) aside.set(found.order, pair.items[0]!)
    pair.drawn = [{ ...seen[0]!, spaceBefore: pair.drawn[0]!.spaceBefore }, ...seen.slice(1)]
  }
  const ofItem = new Map(pairs.flatMap(pair => pair.items.map(item => [item.id, pair] as const)))
  const ofDrawn = new Map(pairs.flatMap(pair => pair.drawn.map(found => [String(found.order), pair] as const)))

  // A `contents` tag that the paste does not have is never decided. The rest is compared as if it did not stand there.
  const isContents = (name: string) => /(?:^|:)contents$/.test(name)
  const within = (holds: readonly string[], of: Map<string, Pair>) => new Set(holds.flatMap(id => of.get(id) ?? []))
  const noBox = new Set(read.filter(tag => tag.classes.some(isContents) && !occurrences.some(({ element }) => element === tag.id) && !list.elements.some(one => {
    const [was, is] = [within(one.holds, ofItem), within(tag.holds, ofDrawn)]
    return shared(one.classes, tag.classes) > 0 && was.size === is.size && [...was].every(pair => is.has(pair))
  })).map(({ id }) => id))
  const parentOf = new Map(read.map(({ id, parent }) => [id, parent]))
  const boxAround = (id?: string): string | undefined => id && noBox.has(id) ? boxAround(parentOf.get(id)) : id
  const elements: Drawn[] = read.filter(tag => !noBox.has(tag.id) && ![tag, ...off.size ? hostsOf(tag) : []].some(({ id }) => off.has(id))).map(tag => ({ ...tag, parent: boxAround(tag.parent) }))
  const undecided = new Set([...noBox].map(boxAround))
  const drawnTags = new Map(elements.map(element => [element.id, element]))
  /** The line breaks in the code between a field and the one before it. */
  const breaksBefore = (fields: readonly Occurrence[], i: number) => elements.filter(({ tag, offset }) => i && tag === "br" && offset > fields[i - 1]!.offset && offset < fields[i]!.offset)
  for (const what of new Set(read.filter(({ id }) => noBox.has(id)).map(tag => `${label(tag)} at offset ${tag.offset}`))) open(what, contentsTag)

  const at = ({ items: [item], drawn: [found] }: Pair): At => ({ place: item!.place, path: found!.path, offset: found!.offset })
  /** The link with one label around a content. It carries its label and its icon. */
  const linkOf = (item: ContentItem) => {
    const link = itemOf.get(item.inLink ?? "")
    return link?.linkForm === "card" ? undefined : link
  }

  /** The link shows only an icon or a drawing in the paste. Then its value is its name, or it has none. So has a transparent link without a name. */
  const iconOnly = (link?: ContentItem) => {
    if (link?.cover && !link.value) return true
    const held = items.filter(({ inLink, screenReaderOnly }) => link && inLink === link.id && !screenReaderOnly)
    return held.length > 0 && held.every(({ kind }) => kind === "icon" || kind === "drawing") && (link!.linkForm !== "in-sentence" || !!link!.name)
  }
  const nameLost = (name: string) => `the name "${name}" of the link, in its label`
  const inSight = (found: Occurrence) => isText(found) && !unseen.has(String(found.order))
  const shown = new Map<ContentItem, string[]>()
  for (const { items: own, eaten = [], drawn } of pairs) for (const item of [...own, ...eaten]) {
    const times = (values: string[], words: string) => squash(values.join("")).split(squash(words)).length
    const words = hiddenWords(item).filter(words => times(drawn.filter(inSight).map(({ value }) => value), words) >
      times([...own, ...eaten].flatMap(one => one.screenReaderOnly ? [] : [visible(one)]), words))
    if (words.length) shown.set(item, words)
  }
  const sayShown = (words: string, at: At) => say("added", `no visible words "${words}": they are hidden in the paste, only for screen readers`, `"${words}" as visible words`, at)
  /** Names only the words that a visitor sees, so that no line asks for hidden ones. */
  const named = (item: ContentItem) => nameOf({ ...item, value: !/^(?:link|button)$/.test(item.kind) || item.linkForm === "in-sentence" ? visible(item) || item.value
    : items.filter(({ inLink, kind, screenReaderOnly }) => inLink === item.id && kind === "text" && !screenReaderOnly).map(visible).join(" ") })

  // What a link holds in the paste, it holds in the block. A link that lost a content is no link for it.
  for (const pair of pairs) {
    const { inLink, kind } = pair.items[0]!
    const link = ofItem.get(inLink ?? "")
    const outside = link && !link.eaten && (link.how === "same" || link.how === "changed") && pair.drawn.some(found => found.inLink !== String(link.drawn[0]!.order))
    const inside = !inLink && kind !== "link" && kind !== "button" && pair.drawn.some(found => {
      const link = ofDrawn.get(found.inLink ?? "")?.items[0]
      return link && !holdsLink(pair.items[0]!, link)
    })
    if (!pair.swapped && !pair.now && (outside || inside)) Object.assign(pair, { how: "moved", link: outside ? "in its link" : "outside a link" })
  }

  // Which contents stand in another row of the paste: the closest tag around it holds none of its own row.
  const settled = new Set(pairs.filter(({ how }) => how !== "moved"))
  function strayGroup({ items: [item], drawn: [found] }: Pair, apart?: Map<Pair, unknown>) {
    const own = String(found!.order)
    for (let depth = item!.rows.length; depth > 0; depth--) {
      const mate = (other: ContentItem) => other !== item && other.inLink !== item!.id &&
        item!.rows.slice(0, depth).every(ref => other.rows.some(({ group, row }) => group === ref.group && row === ref.row))
      if (!pairs.some(pair => settled.has(pair) && mate(pair.items[0]!))) continue
      for (let host = drawnTags.get(found!.element); host; host = drawnTags.get(host.parent ?? "")) {
        // A link stands for its words.
        const around = host.holds.filter(id => id !== own && !occurrences[Number(id) - 1]!.inLink).map(id => ofDrawn.get(id))
          .filter(pair => pair && settled.has(pair) && !apart?.has(pair)).map(pair => pair!.items[0]!)
        if (around.length) return around.some(mate) ? "" : item!.rows[depth - 1]!.group
      }
      return
    }
  }
  const strays = new Map<Pair, string>()
  for (const pair of pairs) {
    const group = pair.swapped || pair.now || pair.how === "changed" || linkOf(pair.items[0]!) ? undefined : strayGroup(pair)
    if (group) strays.set(pair, group)
  }
  // A content beside a stray one is no stray.
  for (const pair of [...strays.keys()].filter(pair => strayGroup(pair, strays) === "")) strays.delete(pair)
  for (const pair of strays.keys()) pair.how = "wrong-group"
  for (const pair of pairs) {
    const link = ofItem.get(linkOf(pair.items[0]!)?.id ?? "")
    if (link?.how === "moved" || link?.how === "wrong-group") Object.assign(pair, { how: link.how, quiet: true })
  }

  // An icon between two words: the words before it and after it each have a field.
  const pieces = new Set(items.flatMap(({ id, goesOn }) => goesOn ? [id, goesOn] : []))
  /** What is joined, by the field that holds the words of both sides. A sign may stand apart from them. */
  const joined = new Map<ContentItem, Occurrence>()
  const letters = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "")
  for (const item of items) if (item.goesOn) {
    const before = itemOf.get(item.goesOn)!
    const field = [joined.get(before)!, ...pairs.filter(({ items, eaten = [] }) => [...items, ...eaten].some(one => one === before || one === item)).flatMap(({ drawn }) => drawn)]
      .find(found => found && isText(found) && letters(found.value).includes(letters(visible(before) + visible(item))))
    if (!field) continue
    const between = items.filter(({ order }) => order > before.order && order < item.order), signs = between.filter(({ kind }) => /^(?:icon|drawing|image)$/.test(kind))
    // A part of the site may hold words alone.
    const icons = signs.length ? signs : between
    say("wrong-group", `${named(before)}, then ${icons.map(nameOf).join(", then ")}, then ${named(item)}: the ${icons[0]!.kind} stands between two fields`,
      `both texts in one field, ${nameOf(field)}`, { place: icons[0]!.place, path: field.path })
    for (const one of [before, ...icons, item]) joined.set(one, field)
  }
  /** No other content stands between the two. */
  const beside = (field: Occurrence, found: Occurrence) => !occurrences.some(({ order }) => (order > field.order) !== (order > found.order) && order !== found.order && order !== field.order &&
    ofDrawn.has(String(order)) && !joined.has(ofDrawn.get(String(order))!.items[0]!))
  // The icon beside the field has no other place now. One that stands elsewhere, or on the wrong side of its link, is named.
  for (const pair of pairs) {
    const field = joined.get(pair.items[0]!)
    if (field && !pair.link && beside(field, pair.drawn[0]!)) Object.assign(pair, { how: "wrong-group", quiet: true })
  }
  // A sign of the joined words may be an icon beside them, as beside a text of its own.
  for (const [{ parts = [], inLink, place }, field] of joined) for (const { words } of parts.filter(isSign)) {
    const found = !field.value.includes(words) && occurrences.find(one => one.kind === "icon" && !ofDrawn.has(String(one.order)) && beside(field, one))
    if (!found) continue
    ofDrawn.set(String(found.order), ofDrawn.get(String(field.order))!)
    const link = ofItem.get(inLink ?? "")?.drawn[0]
    if (found.inLink !== (link && String(link.order))) say("moved", `icon for "${words}" ${link ? "in its link" : "outside a link"}`, link ? "outside its link" : "in a link", { place, path: found.path })
  }
  /** The tags of the block that style such words: they do not hold all that the pasted tag holds. */
  const stylesOf = (item: ContentItem, { order }: Occurrence) => !pieces.has(item.id) ? [] : elements.filter(({ holds }) => holds.includes(String(order)) &&
    !tagOf(item).holds.every(id => ofItem.get(id)?.drawn.every(found => holds.includes(String(found.order))) ?? true))

  // One list, or separate places.
  const asList = new Set<string>()
  const apart = new Set<string>()
  const byCode = new Map<string, ContentGroup[]>()
  /** One text in each row, and only the first looks different: a label above lines, or a first line. Where the block has it apart from the list of the others, it is no row. */
  const groups = list.groups.map((group): ContentGroup => {
    const { rows, differences, likeness } = group
    if (likeness !== "small-difference" || rows.length < 3 || !differences.every(one => isOdd(one, 0)) ||
      !rows.every(({ element, items: [item, more] }) => !more && itemOf.get(item!)?.kind === "text" && /^(?:p|div)$/.test(pasted.get(element)?.tag ?? ""))) return group
    const [label, ...lines] = rows.map(({ items: [item] }) => ofItem.get(item!)?.drawn[0]?.rows.map(({ list }) => list))
    const apart = label && lists.some(({ path }) => !label.includes(path) && lines.every(line => line?.includes(path)))
    return apart ? { ...group, rows: rows.slice(1), differences: [], likeness: "same" } : group
  })
  for (const group of groups) {
    const { id, element, rows, accepts } = group
    const place = pasted.get(element)?.place ?? itemOf.get(rows[0]!.items[0]!)?.place
    const members = [...settled].flatMap(pair => strays.has(pair) || pair.quiet ? [] : pair.items[0]!.rows.filter(({ group }) => group === id && rows.some(({ items }) => items.includes(pair.items[0]!.id)))
      .map(({ row }) => ({ row, own: pair.items[0]!.rows.at(-1)!.group === id, found: pair.drawn[0]! })))
    const stray = [...strays].filter(([, group]) => group === id)
    if (stray.length >= Math.max(2, rows.length)) {
      say("wrong-group", `the contents of ${rows.length} rows, each in its own row`, "contents of other rows in a row", { ...at(stray[0]![0]), place })
      stray.forEach(([pair]) => pair.quiet = true)
    }
    if (new Set(members.map(({ row }) => row)).size < Math.min(2, rows.length)) {
      if (unread.length) open(`the ${rows.length} rows of ${id}`, notRead, place)
      continue
    }
    // One list holds all the rows, each once. A list of the rows around the group holds them all in one row.
    const total = new Set(members.map(({ row }) => row)).size
    const parts = lists.flatMap(({ path }) => {
      const seen = members.flatMap(({ row, own, found }) => found.rows.filter(({ list }) => list === path).map(there => ({ row, own, there: there.row })))
      const [had, has] = [new Set(seen.map(({ row }) => row)).size, new Set(seen.map(({ there }) => there)).size]
      const all = rows.length > 1 ? had === total && has >= total
        : seen.length > 0 && seen.length === [...settled].filter(({ drawn: [found] }) => found!.rows.some(({ list }) => list === path)).length
      return all || (seen.some(({ own }) => own) && !(had === total && has === 1)) ? [{ path, all }] : []
    })
    const path = parts.find(({ all }) => all)?.path
    // The rows stand side by side: no tag holds two of them and leaves out a third.
    const orders = members.map(({ row, found }) => ({ row, id: String(found.order) }))
    const around = elements.filter(({ holds }) => orders.every(({ id }) => holds.includes(id))).at(-1)
    const split = elements.some(({ parent, holds }) => parent === around?.id && new Set(orders.filter(({ id }) => holds.includes(id)).map(({ row }) => row)).size > 1)
    result.groups.push({ id, answer: path ? "list" : "separate" })
    if (parts.length) asList.add(id)
    const code = path?.replace(/\[\d+\]/g, "[]")
    if (code) byCode.set(code, [...byCode.get(code) ?? [], group])
    if (split || (!path && parts.length)) apart.add(element)
    if (apart.has(element)) say("wrong-group", `the ${rows.length} rows side by side, in one list or in separate fields`, parts.length > 1 ?
      `in ${parts.length} lists, ${parts.map(({ path }) => path).join(" and ")}` : "in several places", { place, path: parts[0]?.path, offset: members[0]!.found.offset })
    else if (accepts !== "either" && accepts !== (path ? "list" : "separate")) say("wrong-group", accepts === "list" ? "one list" : "separate fields",
      path ? `one list, ${path}` : "separate fields", { place, path, offset: members[0]!.found.offset })
  }
  // Lists of which only the first or only the last row looks different. The code can say this, so there a difference is a fault, but see `noCodeSays`.
  // One code draws the inner lists of all outer rows: it can say it only when they all have the same odd row, and none is missing.
  function isOdd({ kind, rows }: RowDifference, at: number) {
    const there = rows.filter(({ element }) => element || kind === "decoration")
    const odd = there.find(({ row }) => row === at)
    return !!odd && there.length > 1 && there.every(one => one === odd || one.has !== odd.has)
  }
  const missing = new Set(groups.filter(group => ![...byCode.values()].flat().includes(group)).flatMap(({ within }) => within?.group ?? []))
  const oddLists = new Map([...byCode.values()].filter(groups => !groups.some(({ within }) => within && missing.has(within.group)) && [0, -1].some(end => groups.every(({ likeness, differences, rows }) => {
    const looks = differences.filter(({ kind }) => kind === "class" || kind === "decoration")
    return likeness === "small-difference" && looks.length > 0 && looks.every(one => isOdd(one, end ? rows.length - 1 : 0))
  }))).flatMap(groups => groups.map(({ id, rows }) => [id, rows.length] as const)))
  /** The row of such a list that holds all these contents, or this tag. */
  function oddRow(holds: readonly string[]): OddListRow | undefined {
    const ref = itemOf.get(holds[0] ?? "")?.rows.findLast(({ group, row }) => oddLists.has(group) &&
      holds.every(id => itemOf.get(id)?.rows.some(other => other.group === group && other.row === row)))
    const of = oddLists.get(ref?.group ?? "")
    return ref && of ? { role: !ref.row ? "first" : ref.row === of - 1 ? "last" : "middle", of } : undefined
  }
  const oddRowOf = (tag: ContentElement): OddListRow | undefined =>
    tag.holds.length || !pasted.has(tag.parent ?? "") ? oddRow(tag.holds) : oddRowOf(pasted.get(tag.parent!)!)
  /** One list was made of rows that differ, and the paste has exactly this difference. */
  const recorded = (kind: RowDifference["kind"], test: (difference: RowDifference, group: string) => boolean) =>
    groups.some(({ id, likeness, differences }) => asList.has(id) && !oddLists.has(id) && likeness === "small-difference" &&
      differences.some(difference => difference.kind === kind && test(difference, id)))

  // Contents that have a place.
  const fields = new Map<string, Pair[]>()
  for (const pair of pairs) for (const { path, kind } of pair.drawn)
    if (path && kind !== "typed" && !pair.drawn.some(wrongRow)) fields.set(path, [...fields.get(path) ?? [], pair])
  for (const [path, users] of fields) {
    const link = users[0]!.drawn[0]!.inLink
    if (users.length < 2) continue
    const place = (users.find(({ how }) => how === "changed") ?? users[1]!).items[0]!.place
    users.filter(({ how }) => how === "changed").forEach(pair => pair.quiet = true)
    if ((fields.get(occurrences[Number(link) - 1]?.path ?? "")?.length ?? 0) < 2)
      say("shared-field", "a field of its own", `the field of another place, drawn ${users.length} times`, { place, path })
  }
  const sized: { was: string; is: string; around: ContentItem[]; where: At }[] = []
  const hiddenPlaces = new Set<Occurrence>()
  for (const pair of pairs) {
    const { items: [first], drawn: [found], how } = pair
    const [item, there] = [first!, found!]
    const typed = pair.drawn.find(({ kind }) => kind === "typed")
    for (const one of [...pair.items, ...pair.eaten ?? []]) for (const words of shown.get(one) ?? [])
      sayShown(words, { place: one.place, path: (pair.drawn.find(({ value }) => squash(value).includes(squash(words))) ?? there).path })
    if (item.screenReaderOnly && shown.has(item)) continue
    if (item.unsure) open(nameOf(item), `the ${item.unsure} is not certain in the paste`, item.place, there.path)
    else if (pair.drawn.some(wrongRow)) say("wrong-group", "the field of its own row", pair.drawn.find(wrongRow)!.path!, at(pair))
    else if (pair.quiet) continue
    else if (typed) say("typed-in-code", `${named(item)} in a field`, `"${typed.value}" in the code`, { place: item.place })
    else if (pair.link) say("moved", `${named(item)} ${pair.link}`, pair.link === "in its link" ? "outside its link" : "in a link", at(pair))
    else if (how === "moved" || pair.now) say("moved", pair.words && pair.drawn.length > 1 ? nameOf({ ...item, value: pair.words }) : named(item), `after ${nameOf(occurrences[(pair.now ?? there).order - 2] ?? { ...there, kind: "text", value: "the start" })}`, { place: item.place, path: (pair.now ?? there).path })
    else if (how === "wrong-group") say("wrong-group", `${named(item)} in its own row`, "in another row", { ...at(pair), offset: undefined })
    else if (how === "changed") say("changed", named(item), nameOf({ ...there, value: pair.drawn.map(({ order }) => occurrences[order - 1]!.value).join(" ") }), { place: item.place, path: (pair.drawn.find(({ order }) => !item.value.includes(occurrences[order - 1]!.value)) ?? there).path })
    else if (how === "wrong-kind") say("wrong-kind", item.kind === "drawing" ? "the drawing" : "an icon field", there.kind === "icon" ? "an icon field" : "a drawing in the code", at(pair))
    // Hidden words may stand in a hidden field of their own beside the text. Only a link has no place for them beside its label.
    if (how === "hidden") for (const words of hiddenWords(item)) {
      const place = occurrences.find(found => isText(found) && !inSight(found) && !ofDrawn.has(String(found.order)) && (aside.get(found.order) ?? item) === item && !hiddenPlaces.has(found) && squash(found.value) === squash(words))
      // The same hidden words stand beside several titles: each has a place of its own.
      if (place) { hiddenPlaces.add(place); continue }
      const link = linkOf(item) ?? items.find(one => holdsLink(item, one) && one.value.includes(words))
      // The name of a link that shows only an icon has its own line.
      if (!iconOnly(link)) say("lost", words, there.value, { ...at(pair), offset: undefined, loss: link && "hidden-words" })
    }
    if ((how !== "same" && how !== "hidden") || pair.link || item.unsure || pair.drawn.some(wrongRow)) continue
    if (item.kind === "drawing" && item.look !== there.look) say("changed", "the drawing of the paste", "another drawing", at(pair))
    if (item.kind === "image") {
      if (item.value !== there.value) say("changed", nameOf(item), nameOf(there), at(pair))
      // One picture field in a list cannot hold another natural size for each row.
      const same = pairs.filter(({ items: [one], drawn: [other] }) => one!.kind === "image" && other!.offset === there.offset)
      const differ = new Set(same.map(({ items: [one] }) => `${one!.naturalWidth} ${one!.naturalHeight}`)).size > 1
      // One line for the field, with the place of its first picture.
      if (differ && (there.naturalWidth || there.naturalHeight))
        say("changed", "no placeholderNaturalSize on this field: the pictures of the list have different natural sizes", `placeholderNaturalSize="${there.naturalWidth}x${there.naturalHeight}"`, at(same[0]!))
      else if (differ && !sizeIsFixed(drawnTags.get(there.element)?.classes ?? [], true))
        say("changed", "the natural size of each picture", "the pictures of the list have different sizes", { ...at(same[0]!), loss: "row-difference" })
      for (const size of ["width", "height", ...differ ? [] : ["naturalWidth", "naturalHeight"] as const] as const) if (item[size] !== there[size])
        say("changed", `${size} ${item[size] ?? "none"}`, `${size} ${there[size] ?? "none"}`, at(pair))
    }
    const before = items.filter(({ order, kind }) => order < item.order && kind !== "link" && kind !== "button").at(-1)
    // The words of its sentence tell the place and the space of such a link.
    const inText = items.find(text => holdsLink(text, item))
    const seen = ofItem.has(before?.id ?? "") && !inText
    /** Where the block has the space before it: at this place, or at the link that starts with it. */
    const spaced = (one: Occurrence) => [one, ...!item.inLink && occurrences.find(({ inLink, value }) => value && inLink === one.inLink)?.order === one.order
      ? [occurrences[Number(one.inLink) - 1]] : []].find(spot => spot?.spaceBefore)
    const texts = pair.drawn.filter(({ kind }) => kind !== "icon")
    const at0 = spots(item.value, texts.map(({ value }) => value)) ?? []
    // Between the children of a flex row or a grid no space is seen.
    const inRow = /^(?:flex|grid)$/.test(arranges(tagOf(item)) ?? "")
    /** A line break keeps the words apart when it shows on every screen, in the paste or in the code. At any other one the space that the paste has there must stay. */
    const parted = (at: number, i: number) => {
      const breaks = item.breaks?.filter(one => one.at === at) ?? []
      return breaks.some(({ may }) => !may) || (breaks.length > 0 && (item.sizes?.find(one => one.at === at - 1)?.size === undefined ||
        breaksBefore(texts, i).some(({ classes }) => !classes.length)))
    }
    // Before each field: whether a space stands there in the paste, and in the block, and the text size there.
    const sizeAt = (at: number) => item.sizes ? item.sizes.findLast(one => one.at <= at)?.size : ""
    // No link of a block has a space between its label and its icon.
    const inLabel = !!item.inLink && item.inLink === before?.inLink && itemOf.get(item.inLink)!.linkForm === "plain" && [item.kind, before.kind].sort().join() === "icon,text"
    const spaces = [...(seen && !pair.now ? [{ found: there, had: !!item.spaceBefore, has: spaced(there), was: item.spaceSize ?? "", loss: inLabel ? "text-format" as const : undefined }] : []),
      ...texts.flatMap((found, i) => i && at0[i] && !inRow && !parted(at0[i]!, i) ? [{ found, had: item.value[at0[i]! - 1] === " ", has: spaced(found), was: sizeAt(at0[i]! - 1), loss: undefined }] : []),
      ...pair.items.slice(1).filter(({ spaceBefore, value }) => spaceBefore && !there.value.includes(` ${value}`)).map(() => ({ found: there, had: true, has: undefined, was: "", loss: undefined }))]
    for (const { found, had, has, was, loss } of spaces) {
      const where = { place: item.place, path: found.path, offset: found.offset }
      if (unseen.has(String(found.order))) continue
      if (had !== !!has) say(had ? "space-lost" : "changed", had ? "a space before it" : "no space before it", had ? "no space" : "a space", { ...where, loss: had ? loss : undefined })
      else if (has && was !== undefined) sized.push({ was, is: spaceSizeOf(has), around: before ? [item, before] : [item], where })
    }
  }

  // The words of each text against those of its fields, with the marks and the links that stand on them.
  const linksIn = (texts: ContentItem[]) => texts.flatMap(text => items.filter(link => holdsLink(text, link)))
  const wordsOf = new Map<Pair, NonNullable<ReturnType<typeof compareWords>>>()
  const kept = new Set(joined.keys())
  /** The line breaks of the paste and of the code that were compared with the words around them. */
  const counted = new Set<Tag>()
  for (const pair of pairs) if (pair.items[0]!.kind === "text" && !pair.now) {
    const own = pair.drawn.map(({ order }) => String(order))
    const fields = pair.drawn.filter(isText)
    const between = fields.map((_, i) => breaksBefore(fields, i))
    const read = compareWords(pair.items.map(item => ({ ...item, around: list.elements.filter(({ holds }) => holds.includes(item.id)).flatMap(({ tag, classes }) => marksOf(tag, classes)) })), fields,
      fields.map((found, i) => ({ value: found.value, breaks: [...[...new Set(between[i]!.map(({ offset }) => offset))].map(() => ({ at: 0 })), ...found.breaks ?? []], parts: found.kind === "title" ? found.parts?.filter(({ mark }) => mark !== "link") : found.parts, link: pair.items[0]!.inLink ? undefined : found.inLink,
        // A class around all its fields is one of the text, and is compared with the tags.
        around: [...stylesOf(pair.items[0]!, found).flatMap(({ tag, classes }) => marksOf(tag, classes)),
          ...elements.filter(({ holds }) => holds.includes(String(found.order)) && holds.every(id => own.includes(id)))
            .flatMap(({ tag, classes, holds }) => marksOf(tag, holds.length < own.length ? classes : []))] })))
    if (!read) continue
    wordsOf.set(pair, read)
    const title = fields.some(({ kind }) => kind === "title")
    between.flat().forEach(tag => counted.add(tag))
    for (const { element, may, found, edge, where, before } of read.breaks) {
      const tag = pasted.get(element!)!
      // A title has no empty lines: none at its start or end, and two breaks at one place are one.
      const empty = title && (edge || read.breaks.some(one => one.found && one.before === before))
      // Before or after all words, it may stand in the code beside the field.
      if (edge && !found && !title) continue
      counted.add(tag)
      if (!found && !empty && !(title ? hidesWords(tag.classes) : may)) say("lost", `a line break ${where}`, "nothing", { place: tag.place, path: fields[0]?.path, loss: linkOf(pair.items[0]!) && "text-format" })
    }
    for (const where of read.added) say("added", `no line break ${where}`, "a line break", { place: pair.items[0]!.place, path: fields[0]?.path })
    linksIn(pair.items).forEach((link, i) => {
      if (read.kept[i]) kept.add(link)
      else if (read.kept[i] === false && ofItem.has(link.id)) say("moved", named(link), "a link on other words", { place: link.place, path: ofItem.get(link.id)!.drawn[0]!.path })
    })
  }
  /** A heading that holds only this link, and stands in a title: until a heading can be a link, its words stay and the link is named. */
  const headingLinks = new Set(items.filter(link => link.kind === "link" && !ofItem.has(link.id) && list.elements.some(({ tag, holds }) => /^h[1-6]$/.test(tag) && holds.includes(link.id) &&
    holds.every(id => id === link.id || (itemOf.get(id)!.inLink === link.id && (itemOf.get(id)!.screenReaderOnly || ofItem.get(id)?.drawn[0]!.kind === "title"))))))

  // Contents without a place, and places without a content.
  for (const item of items) {
    if (kept.has(item)) continue
    const link = linkOf(item)
    if (ofItem.has(item.id) || (link && !ofItem.has(link.id) && link.linkForm !== "in-sentence" && !item.unsure)) continue
    const card = item.linkForm === "card" && items.every(({ kind, inLink, id, screenReaderOnly }) => inLink !== item.id || kind !== "text" || screenReaderOnly || ofItem.has(id))
    const nameless = item.screenReaderOnly && iconOnly(link)
    const loss = headingLinks.has(item) ? "link-in-sentence" : card ? "whole-card-link" : link && item.screenReaderOnly && !nameless ? "hidden-words" : undefined
    if (item.unsure) open(nameOf(item), `the ${item.unsure} is not certain in the paste, and the block has no place for it`, item.place)
    else if (unread.length && !loss) open(nameOf(item), notRead, item.place)
    else if (!shown.has(item)) {
      const eater = pairs.find(({ eaten }) => eaten?.includes(item))?.drawn[0]
      say("lost", nameless ? nameLost(item.value) : named(item), eater ? "only words in the field of another content" : "nothing", { place: item.place, path: eater?.path, loss })
    }
  }
  // The name of each link comes from its own link of the paste. Without a name there, the label stays
  // empty, and the site owner gives the name.
  const judged = new Set<Occurrence>()
  for (const { items: [link], drawn: [found] } of pairs) if (iconOnly(link)) {
    const [order, name] = [String(found!.order), link!.value]
    const label = occurrences.find(one => one.inLink === order && isText(one))
    const around = read.filter(({ holds }) => label && holds.length === 1 && holds[0] === String(label.order)).flatMap(({ classes }) => classes)
    const spot = { place: link!.place, path: label?.path ?? found!.path, offset: found!.offset }
    const own = items.find(({ inLink, screenReaderOnly }) => inLink === link!.id && screenReaderOnly)
    if (name) {
      if (label?.value !== name && !result.faults.some(({ place, path }) => (own && place === own.place) || (label && path === label.path)))
        say("lost", nameLost(name), label ? `"${label.value}"` : "nothing", spot)
    } else if (around.join(" ") !== "sr-only") say("lost", 'a label field in <span className="sr-only">, for the name of the link', label ? "a label in sight" : "no label field", spot)
    else if (label!.value) {
      judged.add(label!)
      say("added", "an empty label: the paste has no name for this link", `"${label!.value}"`, spot)
    } else if (found!.path) result.unnamed = [...result.unnamed ?? [], found!.path]
  }
  for (const found of occurrences) {
    const link = occurrences[Number(found.inLink) - 1]
    if (judged.has(found) || ofDrawn.has(String(found.order)) || (link && !ofDrawn.has(String(link.order))) || (isText(found) && !found.value)) continue
    const twin = found.kind !== "icon" && pairs.find(({ drawn }) => drawn.some(other => isText(other) === isText(found) &&
      (isText(found) || other.kind === found.kind) && other.value === found.value && other.look === found.look))
    if (isText(found) && (aside.has(found.order) || items.some(item => hiddenWords(item).includes(found.value)))) {
      if (inSight(found)) sayShown(found.value, { place: aside.get(found.order)?.place, path: found.path })
    } else if (found.kind === "typed") say("typed-in-code", "nothing", `"${found.value}" in the code`, { offset: found.offset })
    else if (twin) say("doubled", `${named(twin.items[0]!)} once`, "once more", { ...at(twin), path: found.path, offset: undefined })
    else say("added", "nothing", nameOf(found), { path: found.path })
  }
  for (const { code, detail, place, button } of list.leftOut) {
    if (code === "hidden-part") say("lost", `the hidden ${detail}`, "nothing", { place, loss: button === undefined ? code : "script-button", name: button })
    else if (code !== "no-content") open(detail, "the paste has a part that the list does not hold", place)
  }
  // A button that acts on the page, such as one that opens a panel, needs the script of the paste, also when the block keeps what it hides.
  for (const { id, tag, attrs, clicks, place } of list.elements) if (tag === "button" && (clicks || attrs.some(({ name }) => /^aria-(?:expanded|controls)$/.test(name)))) {
    const name = items.find(({ element }) => element === id)?.value ?? ""
    say("lost", `what the button "${name}" does with a script`, "nothing: a block has no script", { place, loss: "script-button", name })
  }

  // An icon that several places draw from one field has the first of its drawings.
  const icons = new Map(pairs.toReversed().flatMap(({ items: [item], drawn: [found] }) => item!.kind === "icon" && typeof item!.drawn === "object" && found!.kind === "icon" && found!.path ? [[found!.path, item!.drawn] as const] : []))
  if (icons.size) result.icons = [...icons].map(([path, drawn]) => ({ path, drawn }))

  // Every icon, picture and address waits for the site owner.
  const seen = new Set<string>()
  for (const { path, offset, kind, filled, order } of occurrences) {
    if (seen.has(path ?? `${offset}`)) continue
    seen.add(path ?? `${offset}`)
    if (filled) say("filled", kind === "icon" || kind === "image" || kind === "link" ? "an empty field" : "words only", filled, { place: ofDrawn.get(String(order))?.items[0]!.place, path })
    else if (kind === "image" || kind === "icon" || kind === "link") result.waiting[`${kind}s`]++
  }

  // Headings.
  const titles = occurrences.filter(({ kind, value }) => kind === "title" && value)
  const mains = titles.filter(({ heading }) => heading!.role === "blockTitle")
  const placeOf = (found?: Occurrence) => ({ place: ofDrawn.get(String(found?.order))?.items[0]!.place, path: found?.path })
  if (mains.length > 1) say("wrong-html", "one main title", `${mains.length} main titles`, placeOf(mains[1]))
  for (const title of titles) if (title.heading!.parent && !titles.some(({ path, pattern }) => title.heading!.parent === path || title.heading!.parent === pattern))
    say("wrong-html", `a title above it, ${title.heading!.parent}`, "that title is not drawn", { ...placeOf(title), offset: title.offset })
  const texts = items.filter(item => item.kind === "text" && !linkOf(item))
  /** Hidden words beside the words of a heading that a visitor sees: a field of their own, and no second title. */
  const besideTitle = (item: ContentItem) => item.screenReaderOnly && list.elements.some(({ tag, holds }) => /^h[1-6]$/.test(tag) && holds.includes(item.id) &&
    texts.some(other => !other.screenReaderOnly && holds.includes(other.id)))
  for (const pair of settled) {
    const [item, there] = [pair.items[0]!, pair.drawn[0]!]
    if (item.kind !== "text" || besideTitle(item) || pair.quiet || pair.drawn.some(({ kind }) => kind === "typed")) continue
    const role = pair.drawn.find(({ kind }) => kind === "title")?.heading!.role
    const wanted = item.heading && { main: "blockTitle", row: "itemTitle", none: undefined }[item.heading]
    const next = ofItem.get(texts[texts.indexOf(item) + 1]?.id ?? "")?.drawn[0]
    // A stated role comes before the tag of the paste.
    if (item.heading ? role !== wanted : item.level && !role && !linkOf(item) && next?.heading?.role !== "blockTitle")
      say("wrong-html", { main: "the main title", row: "a title of a row", none: "a text" }[item.heading ?? "row"], role ? `a title, ${role}` : "a plain text", at(pair))
    else if (!item.heading && item.level && !role) open(nameOf(item), linkOf(item) ? "a heading in a link" : "a small heading before the main title may be a text", item.place, there.path)
  }
  if (!result.faults.some(({ check }) => check === "wrong-html") && list.mainTitle && (list.mainTitle === "one") !== mains.length > 0)
    say("wrong-html", list.mainTitle === "one" ? "one main title" : "no main title", mains.length ? "a main title" : "no main title", placeOf(mains[0]))
  // The level that the block prints is that of the field, whatever the sample says.
  for (const pair of settled) {
    const [item, title] = [pair.items[0]!, pair.drawn.find(({ kind }) => kind === "title")]
    if (!item.level || !title || pair.quiet) continue
    const { headingDefaultLevel: level } = resolveFieldContract({ contract: "title", heading: title.heading })
    if (level !== item.level) say("wrong-html", `h${item.level}`, `h${level}`, { ...at(pair), path: title.path, offset: title.offset })
  }

  // Tags. Two tags belong together when they enclose the same contents.
  const live = new Map(pairs.filter(({ how }) => how !== "moved" && how !== "wrong-group").map((pair, i) => [pair, i]))
  const keyOf = (holds: readonly string[], of: Map<string, Pair>) =>
    [...new Set(holds.flatMap(id => live.get(of.get(id)!) ?? []))].sort((a, b) => a - b).join()
  const twins = new Map<ContentElement, Drawn>()
  const styled = new Set<ContentElement>()

  /** Differences that no code can say, with the rows that do not have what the paste has. What they are is known when all rows are compared. */
  const waiting = new Map<RowDifference, { element: string; lost: boolean; tell: (loss?: LossId) => void }[]>()
  /** All rows but the first or the last have this class, and nothing takes it back there: no other class of that row, and no reset. */
  function noCodeSays({ detail, rows }: RowDifference) {
    const there = rows.filter(({ element }) => element)
    const [having, odd] = [there.filter(({ has }) => has), pasted.get(there.find(({ has }) => !has)?.element ?? "")]
    // What only the row at the other end has, the code can say.
    if (!odd || there.length !== having.length + 1 || (having.length === 1 && [0, rows.length - 1].includes(having[0]!.row))) return false
    const other = endClass(detail, true)
    const wins = (token: string) => meet(endClass(token, true).name, other.name) && outdoes(endClass(token, true), other) === true
    return ![...odd.classes, ...resets.map(name => other.token.slice(0, other.token.length - other.name.length) + name).filter(token => isReset(token, odd.tag, odd))].some(wins)
  }
  /** True: this class is such a difference, and it is told at the end. */
  function waits(name: string, { id, classes }: ContentElement, lost: boolean, tell: (loss?: LossId) => void) {
    const difference = setsSight(name, classes) ? undefined : groups.flatMap(group => oddLists.has(group.id) ? group.differences : []).find(one =>
      one.kind === "class" && one.detail === name && one.rows.some(row => row.element === id && row.has === lost) && noCodeSays(one))
    if (difference) waiting.set(difference, [...waiting.get(difference) ?? [], { element: id, lost, tell }])
    return !!difference
  }
  /** Why the block may lack this class of the paste, or have it more. */
  function excuse(name: string, tag: ContentElement, has: boolean): LossId | undefined {
    if (!setsSight(name, tag.classes) && recorded("class", ({ detail, rows }) => detail === name && rows.some(row => row.element === tag.id && row.has === has))) return "row-difference"
    if (!has) return
    if (escapes(name, !!tag.first)) return escapes(name, false) ? "page-overlay" : "first-tag-outside"
    return !aiClassAllowed(name) ? "refused-class" : undefined
  }
  function lose(names: readonly string[], tag: ContentElement, found: string, where: At, rest?: LossId) {
    const row = oddRowOf(tag)
    const left = names.filter(name => {
      if (/^(?:sr-only|hidden|invisible)$/.test(name) && tag.holds.some(id => shown.has(itemOf.get(id)!))) return false
      if (waits(name, tag, true, loss => say("class-lost", name, found, { ...where, loss: loss ?? rest, row }))) return false
      const loss = excuse(name, tag, true)
      if (loss) say("class-lost", name, found, { ...where, loss, name })
      return !loss
    })
    if (left.length) say("class-lost", left.join(" "), found, { ...where, loss: rest, row })
  }
  /** The look of words inside a field: a text size or a line of their own must stay, the rest is named. */
  function soften(names: readonly string[], tag: ContentElement, found: string, where: At, kind = "span") {
    const [must, may] = [true, false].map(must => names.filter(name => standsApart(kind, [name]) === must))
    lose(must!, tag, found, where)
    lose(may!, tag, found, where, "text-format")
  }
  /** The pasted icons that this place of the code draws: one, or one for each row of a list. */
  const iconsAt = ({ offset }: Drawn) => pairs.filter(({ drawn: [found] }) => found!.offset === offset).map(({ items: [item] }) => item!)
  const viewBoxesAt = (icon: Drawn) => iconsAt(icon).map(item => ratioOf(tagOf(item))).filter(box => box !== undefined)
  const hostsAround = (tag: ContentElement): ContentElement[] => { const host = pasted.get(tag.parent ?? ""); return host ? [host, ...hostsAround(host)] : [] }
  const knownAround = new Map<ContentElement, ReturnType<typeof sizesFor>>()
  /** What the tags around a pasted svg set for its size. */
  function sizesAround(tag: ContentElement) {
    if (!knownAround.has(tag)) knownAround.set(tag, tag.drawing ? sizesFor(tag, hostsAround(tag)) : { sure: [], unsure: [] })
    return knownAround.get(tag)!
  }
  /** The ratio that gives an svg its second side, because the classes on it or around it size only one. */
  function ratioOf(tag: ContentElement) {
    if (tag.viewBox || !sizesAround(tag).sure.length) return tag.viewBox
    const { w = "auto", h = "auto" } = pastedSizes(tag).get("") ?? {}
    return (w === "auto") !== (h === "auto") && !tag.classes.some(name => name.startsWith("aspect-")) ? tag.drawing!.ratio : undefined
  }
  /** Every size that the paste gives an svg: in its own classes and `style`, from the tags around it, and in its attributes. A selector around it that
   * cannot be judged counts only where nothing else sizes the svg. */
  function pastedSizes(tag: ContentElement) {
    const { width: w, height: h } = tag.drawing!, { sure, unsure } = sizesAround(tag)
    const style = tag.attrs.find(({ name }) => name === "style")?.value ?? ""
    const inline = [...style.matchAll(/(?:^|;)\s*(width|height)\s*:\s*(\d*\.?\d+(?:px|r?em))\s*(?=;|$)/g)].map(([, side, value]) => ({ when: "", name: `${side![0]}-[${value}]` }))
    return mergeSizes([sizesOf(inline), ...sizesFor(tag).sure, ...sure, new Map([["", { w, h }]]), ...unsure])
  }
  /** The drawings of a list that size one side of their box and have different ratios: each row has its own (`ratio` of KitIcon). */
  function ownRatios(icon: Drawn) {
    const boxes = iconsAt(icon).flatMap(item => typeof item.drawn === "object" && (ratioOf(tagOf(item)) || tagOf(item).classes.includes("tag-svg")) ? [item.drawn] : [])
    return new Set(boxes.map(({ width, height }) => (width / height).toFixed(3))).size > 1
  }
  /** The rows of a list whose svgs have boxes of different sizes. `same`: the side that is the same in all rows, when each drawing fills its box or
   * the box of its attributes: then `ratio="own"` gives each row its other side, by `first` where a place is empty. Without it the block has the
   * size of the first row, `tag`, for all. */
  function sizedRows(icon: Drawn) {
    const rows = iconsAt(icon).flatMap(item => {
      const tag = tagOf(item), ratio = tag.drawing?.ratio
      if (typeof item.drawn !== "object" || !ratio || tag.classes.some(name => name === "tag-svg" || name.startsWith("aspect-"))) return []
      const { w = "auto", h = "auto" } = pastedSizes(tag).get("") ?? {}, [width, height] = [pixels(w), pixels(h)], shape = item.drawn.width / item.drawn.height
      const round = (side: number) => `[${Math.round(side * 100) / 100}px]`
      const box = { w: w === "auto" && height ? round(height * ratio[0] / ratio[1]) : w, h: h === "auto" && width ? round(width / (ratio[0] / ratio[1])) : h }
      const boxes = [[pixels(box.w), pixels(box.h)], [pixels(tag.drawing!.width), pixels(tag.drawing!.height)]]
      return [{ tag, box, ratio, isOpen: !!ratioOf(tag), fills: boxes.some(([wide, high]) => wide && high && Math.abs(wide / high / shape - 1) < 0.02) }]
    })
    // `ownRatios` knows the lists where nothing sizes the other side.
    if (new Set(rows.map(({ box: { w, h } }) => `${w} ${h}`)).size < 2 || rows.every(({ isOpen }) => isOpen)) return
    const same = rows.every(({ fills }) => fills) ? (["w", "h"] as const).find(side => rows[0]!.box[side] !== "auto" && new Set(rows.map(({ box }) => box[side])).size === 1) : undefined
    return { same, side: same && rows[0]!.box[same], first: rows[0]!.ratio, tag: rows[0]!.tag }
  }
  /** The size that the paste gives the svg (`pastedSizes`), where the code has none: each side and each screen apart. Without it a drawing is as wide
   * as its row, or has no height. Icons of the block do not get it from a tag around them, as an svg does from `[&_svg]:size-4`: they are drawn in a
   * tag of their own. A tile has a size of its own. With `h-auto` the height follows the width by the ratio, as in the paste. */
  function lacksSize(icon: Drawn): string[] {
    const { same, side, tag = iconsAt(icon).map(tagOf).find(({ drawing }) => drawing) } = sizedRows(icon) ?? {}
    if (!tag?.drawing || icon.place === "tile" || tag.classes.includes("tag-svg")) return []
    const code = sizesIn(icon.classes), sizes = pastedSizes(tag), isShaped = icon.classes.some(name => name.startsWith("aspect-"))
    // `ratio="own"` gives the other side. In the code, one side and a ratio are a size too.
    if (same) sizes.set("", { [same]: side })
    const lacks = [...sizes].flatMap(([when, size]) => {
      const own = code.get(when) ?? {}
      const isGiven = (one: "w" | "h") => !size[one] || (!when && size[one] === "auto") || (own[one] !== undefined && !(same && !when && own[one] === "auto")) || (!when && !same && isShaped && !!(own.w ?? own.h))
      return sizeClasses(when, { ...(!isGiven("w") && { w: size.w }), ...(!isGiven("h") && { h: size.h }) })
    })
    const all = sizesIn([...icon.classes, ...lacks]), base = all.get("") ?? {}, sides = [base.w ?? "auto", base.h ?? "auto", ...[...all.values()].flatMap(({ w, h }) => [w, h])]
    const isOpen = !same && !isShaped && sides.includes("auto") && sides.some(size => size && size !== "auto")
    return [...lacks, ...(isOpen && tag.drawing.ratio && !tag.classes.some(name => name.startsWith("aspect-")) ? [`aspect-[${tag.drawing.ratio.join("/")}]`] : [])]
  }
  const complete = new Map<number, string[]>()
  /** The classes of an icon of the code with the size that the product adds. */
  function withSize(icon: Drawn) {
    if (!complete.has(icon.offset)) complete.set(icon.offset, [...icon.classes, ...lacksSize(icon)])
    return complete.get(icon.offset)!
  }
  /** The icon of the block has the size of this class of the pasted svg, in whatever words. */
  function hasSize(token: string, tag: ContentElement, icon: Drawn) {
    const [[when, size] = []] = [...sizesIn([token])]
    if (icon.tag !== "KitIcon" || icon.place === "tile" || !tag.drawing || !size || tag.classes.includes("tag-svg")) return false
    const now = sizesIn(withSize(icon)).get(when!) ?? {}, { same } = sizedRows(icon) ?? {}
    return (["w", "h"] as const).every(side => size[side] === undefined || (!when && !!same && side !== same) || isSameSize(size[side], now[side] ?? (when ? undefined : "auto")))
  }
  /** What an icon needs that has one side and the ratio of its drawing, so that it is no wider than its cell, as an svg in most places.
   * `min-w-0`: else a row, and a grid cell that is as wide as its content, never make it smaller. A `max-w-` of the paste wins. */
  function fitsCell(icon: Drawn, more: readonly string[]): string[] {
    const classes = [...icon.classes, ...more], has = (start: string) => classes.some(name => name.replace(/^!/, "").startsWith(start))
    if (icon.place === "tile" || classes.includes("tag-svg") || !(has("aspect-") || wide.some(({ offset }) => offset === icon.offset)) || (has("max-w-") && !classes.includes("max-w-full"))) return []
    return [...(has("max-w-") ? [] : ["max-w-full"]), ...(has("min-w-") ? [] : ["min-w-0"])]
  }
  /** The classes that an icon field may have more than the pasted icon. Undefined: the list cannot tell. */
  function iconMay(name: string, tag: ContentElement, icon: Drawn, boxes: ContentElement[]): boolean | undefined {
    const none = (pattern: RegExp) => !tag.classes.some(token => pattern.test(token))
    if (name === "[&>svg]:size-full") return none(/^\[&>svg\]:/)
    if (name === "bg-transparent") return none(/^bg-/)
    if (name === "text-current") return none(/^text-(?!(?:xs|sm|base|lg|\d?xl)$)/)
    if (name === "rounded-none") return none(/^rounded/)
    const { same, first } = sizedRows(icon) ?? {}
    if (name.startsWith("aspect-")) return (!!ratioOf(tag) && viewBoxesAt(icon).some(box => isRatio(name, box))) || (!!same && isRatio(name, first!)) || iconsAt(icon).map(tagOf).some(one => {
      const { w, h } = (one.drawing && pastedSizes(one).get("")) ?? {}, [width, height] = [pixels(w), pixels(h)]
      return !!width && !!height && isRatio(name, [width, height])
    })
    // The size that the paste gives there, each side and each screen apart.
    const [[when, size] = []] = [...sizesIn([name])]
    if (size) {
      const isIt = (test: (one?: string, other?: string) => boolean) => iconsAt(icon).map(tagOf).some(one => {
        const given = one.drawing && !one.classes.includes("tag-svg") ? pastedSizes(one).get(when!) : undefined
        return !!given && (["w", "h"] as const).every(side => size[side] === undefined || test(size[side], given[side]))
      })
      if (isIt((one, other) => one === other)) return true
      if (isIt(isSameSize)) return undefined
    }
    const round = roundAt(name)
    if (round !== undefined) return !tag.classes.some(token => roundAt(token) === round) && icon.classes.filter(token => roundAt(token) === round).length === 1 &&
      boxes.some(({ classes }) => classes.some(token => roundAt(token) === round))
    if (!/^(?:size|w|h)-/.test(name) || !none(/^(?:size|w|h)-/) || !sizeOf(icon.classes)) return false
    return sizeOf(pasted.get(tag.parent ?? "")?.classes ?? []) === sizeOf(icon.classes) || undefined
  }
  // A title writes a heading, which is a block. So it needs `inline` on that tag to stay on the line where the pasted name is inline.
  const runsOn = new Set<Tag | undefined>(pairs.flatMap(({ items, drawn }) => drawn.filter(({ kind, value }) => kind === "title" && items.every(item => {
    const parts = item.parts?.filter(({ words }) => squash(words).includes(squash(value))) ?? []
    const own = pasted.get(item.element)
    // A heading of the paste may hold a part of the site, such as a badge. In the block that part stands beside the title.
    return parts.length ? parts.every(({ classes }) => isInline({ tag: "span", classes })) : !!own && (isInline(own) || (/^h[1-6]$/.test(own.tag) && !isFlexBox(own) &&
      list.elements.some(tag => tag.parent === own.id && !!partOn(tag) && isInline(tag))))
  })).map(({ element }) => drawnTags.get(element))))
  const setsDisplay = (token: string) => /\[display:/.test(token) || isDisplay(ownName(token) ?? "")
  /** A child of a flex or grid box, which makes a block of it. In the row of a list that is gone, so its height, padding and width
   * would not count. The product writes `block` where the paste gives the link or button no display of its own. */
  function leftBox(was: ContentElement, there: Drawn) {
    const [box, row] = [pasted.get(was.parent ?? ""), drawnTags.get(there.parent ?? "")]
    return !!box && isFlexBox(box) && row?.tag === "li" && !isFlexBox(row) && !was.classes.some(setsDisplay)
  }
  /** What a link that was a button in the paste needs: a browser draws a button as a box with a centred label, and a link as words
   * in the line. Only what the paste does not set itself, at every width and in every state. */
  const buttonBox = new Map<string, string[]>()
  // Pasted CSS gives them their box, and a class would win over it.
  const boxed = hasPastedCss(list) ? [] : pairs
  for (const { items: [item], drawn } of boxed) for (const { element } of drawn) {
    const [was, there] = [pasted.get(item!.element), drawnTags.get(element)]
    // A part of the site brings its own box.
    if (was?.tag !== "button" || there?.tag !== "a" || partOn(was)) continue
    const sets = (test: (name: string) => boolean) => was.classes.some(token => !classParts(token).conditions.length && test(classParts(token).name))
    const box = [...sets(name => isDisplay(name) || name.startsWith("[display:")) ? [] : [leftBox(was, there) ? "block" : "inline-block"],
      ...sets(name => meet(name, "text-center") || name.startsWith("[text-align:")) ? [] : ["text-center"], ...buttonWidth(was, pasted.get(was.parent ?? ""))]
    buttonBox.set(there.id, box)
    const [lacks, known] = [box.filter(name => !there.classes.includes(name)), result.buttons?.find(({ offset }) => offset === there.offset)]
    if (lacks.length && !known) (result.buttons ??= []).push({ offset: there.offset, classes: lacks })
  }
  for (const { items: [item], drawn: [found] } of boxed) {
    const [was, there] = [pasted.get(item!.element), drawnTags.get(found!.element)]
    if (was?.tag !== "a" || there?.tag !== "a" || !leftBox(was, there) || there.classes.some(name => name !== "block" && setsDisplay(name))) continue
    buttonBox.set(there.id, ["block"])
    if (!there.classes.includes("block") && !result.buttons?.some(({ offset }) => offset === there.offset)) (result.buttons ??= []).push({ offset: there.offset, classes: ["block"] })
  }
  // The ring of the keyboard follows the corners of the tag that has the focus. So a link that was the row itself in the paste, with its look
  // on the li, has the corners of that row too, unless AI gave it corners.
  for (const { items: [item], drawn: [found] } of boxed) {
    const [was, there] = [pasted.get(item!.element), drawnTags.get(found!.element)]
    const li = drawnTags.get(there?.parent ?? "")
    if (!/^(?:a|button)$/.test(was?.tag ?? "") || there?.tag !== "a" || li?.tag !== "li" || li.holds.length !== there.holds.length) continue
    // One code draws the link of each row.
    const rows = pairs.filter(({ drawn: [other] }) => drawnTags.get(other!.element)?.offset === there.offset).map(({ items: [one] }) => pasted.get(one!.element))
    const corners = li.classes.filter(name => corner.test(name) && rows.every(row => row?.classes.includes(name)))
    buttonBox.set(there.id, [...buttonBox.get(there.id) ?? [], ...corners])
    const known = result.buttons?.find(({ offset }) => offset === there.offset)
    if (!corners.length || [...writtenTags.get(there.id)!.classes, ...known?.classes ?? []].some(name => ownName(name)?.startsWith("rounded"))) continue
    if (known) known.classes.push(...corners)
    else (result.buttons ??= []).push({ offset: there.offset, classes: corners })
  }
  const mayHave = (name: string, { id }: Drawn) => (name === "inline" && runsOn.has(drawnTags.get(id))) || !!buttonBox.get(id)?.includes(name)
  /** The class says what a tag without it has, and nothing in the paste sets that property there. */
  function isReset(token: string, tag: string, was: ContentElement) {
    const { name } = endClass(token, true)
    const around = name.startsWith("m") ? /(?:^|:)(?:\*{1,2}:|\[&|-?space-)/ : name.startsWith("border") ? /(?:^|:)(?:\*{1,2}:|\[&|divide-)/ : /(?:^|:)(?:\*{1,2}:|\[&)/
    return (reset.test(name) || name === ownDisplay[tag]) && !was.attrs.some(attr => attr.name === "style") &&
      !was.classes.map(other => endClass(other, true).name).some(other => other.startsWith("[") || meet(name, other)) && !pasted.get(was.parent ?? "")?.classes.some(other => around.test(other))
  }
  /** An li has another display of its own, so `block` stands there only to show again the first or the last item of a hidden list. */
  const showsEnd = ({ id, tag }: Drawn) => tag === "li" && ["first", "last"].some(end => ["hidden", `${end}-of-type:block`].every(name => writtenTags.get(id)!.classes.includes(name)))
  /** Margins of a first or last row that are zero at every width, in the paste and in the code: `lg:mb-0` there, `mb-0` here. */
  function zeroMargins(tag: ContentElement, there: Drawn) {
    if ([tag, there].some(({ attrs }) => attrs.some(({ name }) => name === "style")) || pasted.get(tag.parent ?? "")?.classes.some(other => /(?:^|:)(?:\*{1,2}:|\[&|-?space-)/.test(other))) return []
    return [...overs.get(there.id) ?? []].filter(token => zeroMargin.test(token) && [...tag.classes, ...there.classes].every(other => {
      const name = endClass(other, true).name.replace(/^!|!$/g, "")
      return !name.startsWith("[") && (zeroMargin.test(name) || !meet(token, name))
    }))
  }
  /** The row carries the margin of the pasted tag, and this class only takes it back in the first or last row. The paste shows the same
   * distance: no tag around these contents has a margin there, and the same tag of another row has one. An inline tag outside a flex
   * box is refused: its margin works in the line, that of a row does not. */
  function takesBack(name: string, tag: Drawn, { from, to }: { from: ContentElement[]; to: Drawn[] }) {
    const [zero, first] = [endClass(name, true).name, from[0]]
    const box = pasted.get(first?.parent ?? "")
    return !!first && !!box && tag === to[0] && zeroMargin.test(zero) && !!overs.get(tag.id)?.has(name) && (isFlexBox(box) || isBlock(first)) &&
      from.every(was => isReset(name, tag.tag, was)) && list.elements.some(({ parent, classes }) => parent === box.id && classes.some(other => meet(zero, endClass(other, true).name)))
  }
  const ofLine = new Map(pairs.flatMap(({ drawn }) => drawn.filter(({ kind, path, inLink }) => kind === "text" && path && !inLink).map(({ element, path }) => [element, path])))
  /** A text in the line has no place of its own: centring, width and the space above and below do nothing there. In a link the
   * label is always a span, and a flex or grid box makes a block of each child. */
  function runsIn(tag: ContentElement, there: Drawn) {
    const parent = drawnTags.get(there.parent ?? "")
    return pasted.get(tag.id) === tag && /^(?:div|p|h[1-6])$/.test(tag.tag) && !isInline(tag) && ofLine.has(there.id) && /^(?:span|Text)$/.test(there.tag) &&
      isInline({ tag: "span", classes: there.classes }) && !there.classes.some(name => /(?:^|:)(?:absolute|fixed|float-)/.test(name)) &&
      !(parent && isFlexBox(parent))
  }
  function compare(tag: ContentElement, there: Drawn, path?: string, boxes: ContentElement[] = [], gone: readonly string[] = []) {
    const where = { place: tag.place, path, offset: there.offset, row: oddRowOf(tag) }
    twins.set(tag, there)
    if (runsIn(tag, there)) say("wrong-html", `as="${/^h/.test(tag.tag) ? "p" : tag.tag}", a block as in the paste`, "a span in the line", { ...where, path: ofLine.get(there.id) })
    const zeros = zeroMargins(tag, there)
    const isOwn = there.tag === "KitIcon" && ownRatios(there) && tag.holds.some(id => typeof itemOf.get(id)?.drawn === "object")
    // The mark with which `keepCss` gives a drawing its ratio says nothing where each row has its own.
    const namesDrawing = (name: string) => tag.tag === "svg" && there.tag === "KitIcon" && (lucideName.test(name) || (isOwn && /^with-ratio-\d+$/.test(name)))
    for (const name of tag.classes) if (!there.classes.includes(name) && !hasSize(name, tag, there) && !zeros.some(zero => cn(endClass(name, true).name, zero) === zero)) {
      if (there.tag === "KitIcon" && tag.tag !== "svg" && !tag.classes.some(name => cssIcon.test(name)) && !pasted.get(tag.id)?.holds.some(id => itemOf.get(id)?.kind === "text"))
        open(`${name} on ${tag.tag}`, "the class may only name the drawing of an icon font", tag.place, path)
      else if (namesDrawing(name)) open(`${name} on ${tag.tag}`, "the class only names the drawing", tag.place, path)
      else lose([name], tag, `not on ${there.tag}`, where)
    }
    // The words are there, but nobody sees them until a script takes the class away, and a block has no script.
    if (tag.holds.length && [tag, there].every(({ classes }) => classes.includes("opacity-0") && !classes.some(name => /:opacity-/.test(name))))
      say("lost", `${label(tag)}, in sight`, "still hidden by opacity-0", { ...where, loss: "script-reveal" })
    for (const name of there.classes) {
      if (tag.classes.includes(name) || gone.includes(name) || zeros.includes(name) || namesDrawing(name) || mayHave(name, there) || (!there.parent && name === "contain-paint") || (overs.get(there.id)?.has(name) && isReset(name, name === "block" && showsEnd(there) ? "div" : there.tag, tag))) continue
      const may = there.tag === "KitIcon" ? iconMay(name, tag, there, boxes) : false
      if (tag.attrs.some(attr => attr.name === "style") && name.includes("[") && !may) {
        styled.add(tag)
        open(`style of ${label(tag)}`, `the block writes a style as the class ${name}`, tag.place, path)
      } else if (may === undefined) open(`${name} on the icon`, "the list has no size for the pasted icon", tag.place, path)
      else if (!may) {
        const tell = (loss?: LossId) => say("class-added", `no ${name}`, `${name} on ${there.tag}`, { ...where, loss })
        if (!waits(name, tag, false, tell)) tell(excuse(name, tag, false))
      }
    }
    const sized = there.tag === "KitIcon" && tag.size && !sizesAround(tag).sure.length ? sizedRows(there) : undefined
    if (sized?.tag.size && !sized.same && tag.size!.join() !== sized.tag.size.join())
      say("class-lost", `w-[${tag.size![0]}px] h-[${tag.size![1]}px]`, `not on ${there.tag}`, { ...where, loss: "row-difference" })
    if (there.tag !== "KitIcon" || !tag.viewBox) return
    // An empty icon field has no drawing that makes it wide. One code draws all the rows of a list, so it has the ratio of one of them.
    const ratioOn = (box: [number, number]) => withSize(there).some(name => isRatio(name, box))
    const [all, [width, height]] = [viewBoxesAt(there), tag.viewBox]
    const other = all.some(ratioOn)
    if (!ratioOn(tag.viewBox) && (other || width !== height) && !(other && isOwn))
      say("class-lost", `aspect-[${(other ? tag.viewBox : all[0] ?? tag.viewBox).join("/")}]`, `not on ${there.tag}`, { ...where, loss: other ? "row-difference" : undefined })
  }

  /** Why several fields may hold the parts of one sentence: a part with a text size or a line of its own, a button, a link with an icon,
   * a tag with a look of its own CSS that also holds an icon,
   * an icon or hidden words between them, or a bold or coloured label at the start. Never a link. */
  function mayPart(item: ContentItem, { letters, starts }: NonNullable<ReturnType<typeof compareWords>>) {
    const links = linksIn([item])
    const linked = (item.parts ?? []).filter(({ mark }) => mark === "link" || mark === "button")
    const separate = (part: Part) => part.mark === "button" || (part.hasIcon && !linked.includes(part)) || standsApart(part.mark === "link" ? "a" : "span", part.classes) ||
      (linked.includes(part) && items.some(({ inLink, kind }) => inLink === links[linked.indexOf(part)]?.id && (kind === "icon" || kind === "drawing")))
    return starts.slice(1).every(start => {
      const [last, next] = [letters[start - 1], letters[start]]
      if (!last || !next) return true
      const [ends, begins] = [last.parts.filter(part => !next.parts.includes(part)), next.parts.filter(part => !last.parts.includes(part))]
      return [...ends, ...begins].some(separate) || item.parts?.some(({ at = 0, words, classes }) => at > last.at && at < next.at && (hidesWords(classes) || !/[\p{L}\p{N}]/u.test(words))) ||
        ends.some(part => !linked.includes(part) && letters[0]!.parts.includes(part) && (part.mark === "bold" || part.classes.some(name => weightOrColor.test(name))) && !begins.some(part => linked.includes(part)))
    })
  }

  // Styled words, and one text in several fields or several texts in one field.
  const alone = new Set<Tag>()
  for (const pair of live.keys()) {
    const { items: [item], drawn: [found] } = pair
    if (item!.kind !== "text") continue
    const own = tagOf(item!)
    const start = marks.length
    // The classes of a link in the sentence are those of its words.
    for (const link of items) if (holdsLink(item!, link) && pair.drawn.some(({ inLink }) => inLink && ofDrawn.get(inLink) === ofItem.get(link.id))) alone.add(tagOf(link))
    // The heading holds only a link: without it, the look of the link is named.
    const lost = itemOf.get(item!.inLink ?? "")
    if (lost && headingLinks.has(lost) && !tagOf(lost).classes.some(name => standsApart("span", [name]))) {
      alone.add(tagOf(lost))
      lose(tagOf(lost).classes, tagOf(lost), `not on "${item!.value}"`, at(pair), "text-format")
    }
    const title = found!.kind === "title"
    const several = pair.items.length > 1 ? list.elements.filter(({ holds }) => pair.items.some(({ id }) => holds.includes(id)) && !pair.items.every(({ id }) => holds.includes(id))) : []
    // The first paragraph stands for the tag of the field. The others differ from it only in their margins.
    const paragraphs = pair.items.some(({ follows }) => follows) && pair.items.slice(1).every(({ follows }) => follows)
    for (const part of paragraphs ? several.filter(({ id }) => id !== own.id) : several) {
      alone.add(part)
      if (!part.classes.length) continue
      if (title) say("class-lost", label(part), "one title", { place: part.place, path: found!.path, loss: "title-format" })
      else if (paragraphs) soften(part.classes.filter(name => !own.classes.includes(name)), part, "one field for several paragraphs", { ...at(pair), place: part.place })
      else lose(part.classes, part, "one field for several texts", at(pair))
    }
    const common = (one: Occurrence, words: string) => shared(one.value.split(" "), words.split(" "))
    const texts = pair.drawn.filter(({ kind }) => kind !== "icon")
    const places = spots(item!.value, texts.map(({ value }) => value)) ?? []
    /** The styled words that a field holds, or is a part of. */
    const partOf = (one: Occurrence) => item!.parts?.find(part => {
      const [from, at] = [item!.value.indexOf(part.words), places[texts.indexOf(one)] ?? -1]
      return one.kind === "icon" ? isSign(part) : squash(part.words) === squash(one.value) || (at >= from && at + one.value.length <= from + part.words.length)
    }) ??
      (pair.how === "changed" ? item!.parts?.find(part => !isHidden(part) && common(one, part.words) > 0 && common(one, part.words) >= common(one, item!.value)) : undefined)
    if (pair.drawn.length > 1 || pieces.has(item!.id) || (pair.how === "changed" && partOf(found!))) for (const one of pair.drawn) {
      const tags = pieces.has(item!.id) ? stylesOf(item!, one) : elements.filter(({ id, holds }) => pair.drawn.length < 2 ? id === one.element && own.holds.length < 2 && drawnTags.get(id)!.parent
        : holds.includes(String(one.order)) && !pair.drawn.every(({ order }) => holds.includes(String(order))))
      tags.forEach(tag => alone.add(tag))
      const part = partOf(one)
      const classes = tags.flatMap(tag => tag.classes)
      const bare = part && squash(part.words) !== squash(one.value) ? part.classes.filter(name => !classes.includes(name)) : []
      lose(bare, own, `not on "${one.value}"`, { ...at(pair), path: one.path })
      overs.set(one.element, new Set(tags.flatMap(({ id }) => [...overs.get(id) ?? []])))
      compare({ ...own, classes: part?.classes.filter(name => !bare.includes(name)) ?? [], attrs: [] }, { ...drawnTags.get(one.element)!, classes }, one.path)
    }
    if (pair.how === "changed") continue
    const read = wordsOf.get(pair)
    for (const one of pair.items) for (const part of one.parts ?? []) {
      const link = linksIn([one])[one.parts!.filter(({ mark }) => mark === "link" || mark === "button").indexOf(part)]
      if (isHidden(part) || (link && ofItem.has(link.id)) || (isSign(part) && pair.drawn.some(({ kind }) => kind === "icon"))) continue
      const names = part.classes.filter(name => link || !marksOf("", [name]).length)
      const holder = pair.drawn.length < 2 ? !pieces.has(one.id) || partOf(found!) !== part : texts.some(field => squash(field.value).length > squash(part.words).length && field === texts.findLast((_, i) => places[i]! <= part.at!) &&
        part.at! + part.words.length <= places[texts.indexOf(field)]! + field.value.length)
      if (title) {
        if (names.length) say("class-lost", `the style of "${part.words}"`, "one title", { ...at(pair), offset: undefined, loss: "title-format" })
      } else if (holder) soften(names, own, `not on "${part.words}"`, at(pair), link && "a")
      // The words of the phrase that stand in a field without its classes.
      else for (const [i, field] of texts.entries()) {
        const words = plain(one.value.slice(Math.max(part.at!, places[i] ?? Infinity), Math.min(part.at! + part.words.length, places[i]! + field.value.length)))
        if (words && partOf(field) !== part) lose(names, own, `not on "${words}"`, { ...at(pair), path: field.path })
      }
    }
    // A fault of a class already names its mark.
    const unnamed = ({ mark }: { mark: string }) => !marks.slice(start).some(({ words, fault }) => fault && words.some(word => marksOf("", [word]).some(one => one === mark)))
    for (const { mark, words, found, text, path } of read?.lost.filter(unnamed) ?? []) say("changed", `${mark} "${words}"`, found, { place: pair.items[text]!.place, path })
    for (const { words, found, text, path } of read?.more.filter(unnamed) ?? []) say("changed", `"${words}" as in the paste`, found, { place: pair.items[text]!.place, path })
    for (const words of pair.drawn.some(({ filled }) => filled) ? [] : read?.links ?? []) say("added", "no link on these words", `link "${words}"`, { place: item!.place, path: found!.path })
    const other = texts.find(({ paragraphs, value }) => !several.length && !pair.eaten?.length && paragraphs && (paragraphs.length !== 1 || paragraphs[0] !== value))
    if (other) say("changed", `${named(item!)} as one paragraph`, other.paragraphs!.map(words => `"${words}"`).join(", "), { place: item!.place, path: other.path })
    if (!read && !pair.now && !pair.eaten && !pair.items.some(one => shown.has(one))) open(named(item!), "its words do not stand beside those of its field", item!.place, found!.path)
    if (read && !marks.slice(start).some(({ fault }) => fault) && texts.length > 1 && !/^(?:flex|grid)$/.test(arranges(own) ?? "") && !mayPart(item!, read))
      say("wrong-group", `the sentence "${visible(item!)}" in one field`, `${texts.length} fields`, { place: item!.place, path: found!.path })
  }

  // The paragraphs of one text in fields of their own: nothing is lost when each has its place, its order and its marks.
  for (const first of items) if (!first.follows) {
    const all = [first]
    for (let next: ContentItem | undefined = first; next; next = items.find(({ follows }) => follows === all.at(-1)!.id)) if (next !== first) all.push(next)
    const fields = new Set(all.map(({ id }) => ofItem.get(id)))
    if (fields.size > 1 && [...fields].every(pair => pair && live.has(pair) && pair.how !== "changed") && !result.faults.some(({ place }) => all.some(one => one.place === place)))
      say("wrong-group", `${all.length} paragraphs in one field`, `${fields.size} fields`, { place: first.place, path: ofItem.get(first.id)!.drawn[0]!.path, loss: "separate-paragraphs" })
  }

  // The native parts that open and close, before any tag without a class is left out: each with the same contents under the same
  // summary, open or closed at the start as in the paste, and in the same group.
  const partOfKey = <T extends Tag>(tags: readonly T[], of: Map<string, Pair>, tag: string) =>
    tags.flatMap(one => one.tag === tag && keyOf(one.holds, of) ? [{ one, key: keyOf(one.holds, of) }] : [])
  const [pastedParts, drawnParts] = [partOfKey(list.elements, ofItem, "details"), partOfKey(elements, ofDrawn, "details")]
  const partPairs: [ContentElement, Drawn][] = []
  const summaryOf = <T extends Tag>(tags: readonly T[], { id }: T) => tags.find(({ tag, parent }) => tag === "summary" && parent === id)
  for (const { one: was, key } of pastedParts) {
    const at = drawnParts.findIndex(part => part.key === key)
    if (at >= 0) partPairs.push([was, drawnParts.splice(at, 1)[0]!.one])
    else if (unread.length) open(label(was), notRead, was.place)
    else say("lost", `the part <details> that opens and closes, with "${was.holds.map(id => itemOf.get(id)!.value).find(Boolean) ?? ""}"`, "no <details> around the same contents", { place: was.place })
  }
  for (const { one } of drawnParts) say("added", "nothing that opens and closes there", "a <details>", { offset: one.offset })
  const [wasIn, isIn] = [0, 1].map(side => partPairs.map(pair => partPairs.flatMap((other, i) => pair[side]!.part!.group && other[side]!.part!.group === pair[side]!.part!.group ? [i] : [])))
  const groupName = (mates: number[]) => mates.length > 1 ? `one group of ${mates.length} parts with one name` : "no group"
  for (const [i, [was, is]] of partPairs.entries()) {
    const where = { place: was.place, offset: is.offset }
    const start = ({ part }: Tag) => part!.open ? "open at the start" : "closed at the start"
    if (start(was) !== start(is)) say("changed", `a <details> ${start(was)}`, start(is), where)
    if (Math.max(wasIn![i]!.length, isIn![i]!.length) > 1 && wasIn![i]!.join() !== isIn![i]!.join())
      say("wrong-group", `a <details> in ${groupName(wasIn![i]!)}`, groupName(isIn![i]!) === groupName(wasIn![i]!) ? "a group of other parts" : groupName(isIn![i]!), where)
    const [had, has] = [summaryOf(list.elements, was), summaryOf(elements, is)]
    if (had && has && keyOf(had.holds, ofItem) !== keyOf(has.holds, ofDrawn)) say("moved", "the same contents in the <summary>", "other contents in it", { ...where, offset: has.offset })
    // The classes of the part and of its summary stand on these two tags: `group-open:` needs that.
    else for (const [tag, there] of [[was, is], ...had && has ? [[had, has]] as const : []] as const) {
      alone.add(tag).add(there)
      compare(tag, there)
    }
  }

  const chains = new Map<string, { from: ContentElement[]; to: Drawn[] }>()
  const chainOf = (key: string) => chains.get(key) ?? chains.set(key, { from: [], to: [] }).get(key)!
  for (const tag of list.elements) if (!alone.has(tag)) chainOf(keyOf(tag.holds, ofItem)).from.push(tag)
  for (const tag of elements) if (!alone.has(tag)) chainOf(keyOf(tag.holds, ofDrawn)).to.push(tag)
  /** The text that carries the classes of a pasted tag, which held only this text and icons that stand on their own. */
  function carrier({ id, tag, classes, attrs, holds }: ContentElement) {
    const [[item, ...more], icons] = [true, false].map(texts => holds.flatMap(id => itemOf.get(id) ?? []).filter(({ kind }) => (kind === "text") === texts))
    const pair = ofItem.get(item?.id ?? "")
    if (!pair || pair.how !== "same" || pair.items.length + pair.drawn.length > 2 || more.length || item!.element !== id || attrs.length) return
    const there = drawnTags.get(pair.drawn[0]!.element)!
    const colors = classes.filter(name => weightOrColor.exec(name)?.[2])
    // These tags have no look of their own. The field must be inline too.
    if (/^(?:d[dt]|div|h[1-6]|p|span)$/.test(tag) && isInline({ tag, classes }) && (there.tag === "span" || there.classes.includes("inline")) &&
      classes.every(name => (name === "inline" || weightOrColor.test(name)) && there.classes.includes(name)) &&
      there.classes.every(name => classes.includes(name) || mayHave(name, there)) && icons!.every(icon => {
        const [was, is] = [pasted.get(icon.element), drawnTags.get(ofItem.get(icon.id)?.drawn[0]!.element ?? "")]
        return /^(?:icon|drawing)$/.test(icon.kind) && was?.parent === id && is && is.parent === there.parent && standsAlone(is.classes, colors)
      })) return pair
  }
  // Such a tag may be gone: then it is compared with the text that has its classes.
  for (const [key, { from, to }] of [...chains]) for (const tag of key.includes(",") && from.length > to.length ? [...from] : []) {
    const pair = carrier(tag)
    if (pair) chainOf(`${live.get(pair)}`).from.push(from.splice(from.indexOf(tag), 1)[0]!)
  }
  chains.delete("")
  for (const tag of list.elements) if (tag.classes.length && !keyOf(tag.holds, ofItem) && tag.holds.some(id => ofItem.has(id)))
    open(label(tag), "its contents stand at another place", tag.place)
  for (const [key, chain] of chains) {
    const pair = key.includes(",") ? undefined : [...live.keys()][Number(key)]!
    const [item, found] = [pair?.items[0], pair?.drawn[0]]
    const [listTag, drawnTag] = [chain.from, chain.to].map(tags => tags.filter(({ tag }) => tag === "ul" || tag === "ol").map(({ tag }) => tag))
    if (drawnTag![0] && !(listTag!.length ? listTag! : ["ul"]).includes(drawnTag![0]))
      say("wrong-html", listTag![0] ?? "ul", drawnTag![0], { place: chain.from.at(-1)?.place, offset: chain.to[0]!.offset })
    // The tag of an icon, a picture or a drawing itself. What encloses it comes first.
    const own = pasted.get(item?.element ?? "")
    const direct = own && own.holds.length === 1 && !isText(found!) && found!.kind !== "link" ? own : undefined
    const isStyled = (tag: Tag) => !!partOn(tag) || tag.classes.some(name => tag.parent || name !== "contain-paint") || tag.attrs.some(({ name }) => name === "style")
    let from = chain.from.filter(tag => tag !== direct)
    let to = chain.to.filter(tag => !(direct && tag.id === found!.element))
    const boxes = direct && found!.kind === "icon" ? from.filter(({ classes, holds }) => classes.length && holds.length === 1) : []
    const gone: string[] = []
    // Tag by tag when both have the same number. If not, tags without a class do not count.
    if (from.length !== to.length) [from, to] = [from.filter(isStyled), to.filter(isStyled)]
    if (from.length !== to.length) {
      for (const tag of [...from]) {
        const twin = to.find(other => sameClasses(tag, other) && partOn(tag) === partOn(other))
        if (twin) compare(from.splice(from.indexOf(tag), 1)[0]!, to.splice(to.indexOf(twin), 1)[0]!)
      }
      if (to.length > from.length) to = to.filter(tag => !tag.classes.length || !tag.classes.every(name => (tag.classes.length === 1 && mayHave(name, tag)) || takesBack(name, tag, chain)))
      while (boxes.length && from.length > to.length) {
        const like = ({ classes }: ContentElement) => Math.max(0, ...to.map(other => shared(classes, other.classes)))
        const lost = from.reduce((a, b) => like(b) < like(a) ? b : a)
        gone.push(...from.splice(from.indexOf(lost), 1)[0]!.classes)
        say("lost", `${label(lost)}, around the icon`, "no such tag", { ...at(pair!), place: lost.place, row: oddRowOf(lost) })
      }
    }
    if (from.length === to.length) from.forEach((tag, i) => compare(tag, to[i]!))
    else if (unread.length) from.forEach(tag => open(label(tag), notRead, tag.place))
    else if (!to.length) from.forEach(tag => lose(tag.classes, tag, `no such ${tag.tag}`, { place: tag.place }))
    else if (!from.length) to.forEach(tag => say("class-added", "no such tag", label(tag), { offset: tag.offset }))
    else {
      const where = { place: from[0]!.place, offset: to[0]!.offset, row: oddRowOf(from[0]!) }
      for (const tag of from) lose(tag.classes.filter(name => !to.some(({ classes }) => classes.includes(name))), tag, "on no tag around the same contents", { ...where, place: tag.place })
      for (const tag of to) for (const name of tag.classes) if (!from.some(({ classes }) => classes.includes(name)) && !mayHave(name, tag) && !takesBack(name, tag, chain) && (tag.parent || name !== "contain-paint"))
        say("class-added", `no ${name}`, name, where)
      open(from.map(label).join(" > "), "the block has another number of tags around the same contents", from[0]!.place)
    }
    if (direct) compare(direct, drawnTags.get(found!.element)!, found!.path, boxes, gone)
  }

  // An icon field draws a look of its own where its classes do not replace it.
  for (const pair of pairs) for (const found of pair.drawn) if (found.kind === "icon") for (const name of ownLook(drawnTags.get(found.element)!))
    if (!tagOf(pair.items[0]!).classes.includes(name)) say("class-added", `no ${name}`, `${name}, from place="${drawnTags.get(found.element)!.place}" of KitIcon`, { ...at(pair), path: found.path, offset: found.offset })

  // Tags without a content, such as a line, belong to the closest tag around them that has one.
  const boxOf = <T extends Tag>(tag: T, all: Map<string, T>, of: Map<string, Pair>) => {
    let host = all.get(tag.parent ?? "")
    while (host && !keyOf(host.holds, of)) host = all.get(host.parent ?? "")
    return host
  }
  const empty = <T extends Tag>(tags: readonly T[], all: Map<string, T>, of: Map<string, Pair>, other?: Map<string, Tag[]>) => {
    const groups = new Map<string, T[]>()
    for (const tag of tags) {
      if (tag.holds.length || (!tag.classes.length && !ownTag(tag) && !partOn(tag))) continue
      const host = boxOf(tag, all, of)
      // A hand-written list may leave out the parent.
      const key = host ? keyOf(host.holds, of) : [...other ?? []].find(([, tags]) => tags.some(one => sameClasses(one, tag)))?.[0] ?? ""
      groups.set(key, [...groups.get(key) ?? [], tag])
    }
    return groups
  }
  /** The closest tag around it that is not an empty one without classes. */
  const outer = (tag: Tag, all: Map<string, Tag>): Tag | undefined => {
    const host = all.get(tag.parent ?? "")
    return host && !host.holds.length && !host.classes.length ? outer(host, all) : host
  }
  /** What lies over the others at every width has no place among them. */
  const lies = (tag: ContentElement | undefined, box?: ContentElement): boolean => !!tag && tag !== box &&
    ((tag.classes.some(name => name === "absolute" || name === "fixed") && !tag.classes.some(name => /:(?:static|relative|sticky)$/.test(name))) || lies(pasted.get(tag.parent ?? ""), box))
  /** After which content of its box an empty tag stands, in the paste and in the code, when other contents stand before or after it there. */
  function movedTo(tag: ContentElement, there: Drawn): [string, string] | undefined {
    const box = boxOf(tag, pasted, ofItem)
    if (tag.after === undefined || there.after === undefined || tag.tag === "br" || lies(tag, box)) return
    const [was, is, sides] = [tag.after, there.after, (before: boolean[]) => `${before.includes(true)} ${before.includes(false)}`]
    const near = [...box ? within(box.holds, ofItem) : pairs].filter(({ items: [item], how, now }) =>
      how !== "moved" && how !== "wrong-group" && !now && !item!.screenReaderOnly && !lies(pasted.get(item!.element), box))
    if (near.every(({ items, drawn }) => sides(items.flatMap(({ id, order }) => id === tag.amid ? [true, false] : [order <= was])) === sides(drawn.map(({ order }) => order <= is)))) return
    const [before] = near.flatMap(pair => pair.items).filter(({ order }) => order <= was).sort((a, b) => b.order - a.order)
    const [last] = near.flatMap(pair => pair.drawn).filter(({ order }) => order <= is).sort((a, b) => b.order - a.order)
    return [`${tag.amid ? "in" : "after"} ${before ? named(before) : "the start"}`, `after ${last ? nameOf(last) : "the start"}`]
  }
  const to = empty(elements, drawnTags, ofDrawn)
  const from = empty(list.elements, pasted, ofItem, to)
  const gone = new Set<Tag>()
  for (const key of new Set([...from.keys(), ...to.keys()])) {
    const [had, has] = [from.get(key) ?? [], to.get(key) ?? []]
    const start = [...live.keys()][Number(key.split(",")[0])]?.items[0]
    const row = start?.rows ?? []
    const oddAt = key ? oddRow(key.split(",").flatMap(i => [...live.keys()][Number(i)]!.items.map(({ id }) => id))) : undefined
    // First those at the same place, so that of two equal lines the right one is lost.
    for (const like of [sameClasses, (a: Tag, b: Tag) => shared(a.classes, b.classes) * 2 >= Math.max(1, a.classes.length)]) for (const anywhere of [false, true]) for (const tag of [...had]) {
      const twin = has.find(other => ownTag(other) === ownTag(tag) && partOn(other) === partOn(tag) && like(tag, other) && (anywhere || !movedTo(tag, other)))
      if (!twin) continue
      compare(had.splice(had.indexOf(tag), 1)[0]!, has.splice(has.indexOf(twin), 1)[0]!)
      const moved = anywhere && movedTo(tag, twin)
      if (moved) say("moved", `${label(tag)}, ${moved[0]}`, moved[1], { place: tag.place, offset: twin.offset, row: oddRowOf(tag) })
    }
    for (const tag of had) {
      gone.add(tag)
      if (counted.has(tag)) {
        // A field keeps no class of a line break: one that shows only on some screens may stay or go, and is named.
        lose(tag.classes, tag, "not on a line break in a field", { place: tag.place }, "text-format")
        continue
      }
      const loss = recorded("decoration", ({ rows }) => rows.some(({ element, has }) => has && element === tag.id)) ? "row-difference" : undefined
      if (gone.has(outer(tag, pasted)!)) continue
      if (!loss && (unread.length || tag.tag === "br")) open(label(tag), unread.length ? notRead : "a line break inside a field is not compared", tag.place)
      else say("lost", label(tag), "no such tag", { place: tag.place, loss, row: oddRowOf(tag) })
    }
    for (const tag of has) {
      gone.add(tag)
      if (counted.has(tag) && !tag.classes.length) continue
      // Empty only because its content is lost, and that has its own line.
      if (list.elements.some(one => one.holds.length && !keyOf(one.holds, ofItem) && sameClasses(one, tag))) continue
      // The rows of a list have one code: another row has the recorded one in its place.
      const like = [...twins].filter(([, there]) => there.offset === tag.offset).map(([was]) => was.id)
      const loss = recorded("decoration", ({ rows }, group) => rows.some(({ element = "" }) => like.includes(element)) &&
        rows.some(({ row: at, has }) => !has && row.some(ref => ref.group === group && ref.row === at))) ? "row-difference" : undefined
      if (!gone.has(outer(tag, drawnTags)!)) say("added", "nothing", label(tag), { place: loss || oddAt ? start?.place : undefined, offset: tag.offset, loss, row: oddAt })
    }
  }

  // Where a tag arranges its children, the same contents stand in the same number of children.
  const absolute = ({ classes }: Tag) => classes.includes("absolute") || classes.includes("fixed")
  const around = ({ order }: Occurrence) => elements.filter(({ holds }) => holds.includes(String(order)))
  const childOf = (tag: Drawn, tags: Tag[]) => tags.slice(tags.indexOf(tag) + 1)[0]?.id
  const units = [...live.keys()].map(({ items: [item], drawn: [found] }) => ({ item: item!, was: list.elements.filter(({ holds }) => holds.includes(item!.id)), is: around(found!) }))
  for (const [tag, there] of twins) {
    const by = arranges(tag)
    if (!by || apart.has(tag.id) || undecided.has(there.id)) continue
    // The child that a content stands in. A content without a tag of its own is a child itself.
    const inside = units.flatMap(({ item, was, is }, i) => {
      const child = was[was.indexOf(tag) + 1]
      return !was.includes(tag) || !is.includes(there) || item.screenReaderOnly || (item.element === tag.id && item.kind !== "text") || (child && absolute(child)) ? []
        : [{ was: child?.id ?? `${i}`, is: childOf(there, is) ?? `${i}` }]
    })
    const count = (side: "was" | "is") => new Set(inside.map(one => one[side])).size
    const both = new Set(inside.map(({ was, is }) => `${was} ${is}`)).size
    if (both > count("was") || both > count("is")) say("wrong-group", `${count("was")} children of the ${by}`,
      `${count("is")} ${count("is") === 1 ? "child" : "children"}${count("is") === count("was") ? " with other contents" : ""}`, { place: tag.place, offset: there.offset })
    for (const { items: [item], drawn } of live.keys()) if (item!.element === tag.id && item!.parts?.some(part => !isHidden(part) && !isSign(part))) {
      const children = new Set(drawn.map(found => childOf(there, around(found)) ?? found.order))
      if (children.size < Math.max(2, drawn.length)) open(nameOf(item!), `how its words share the children of the ${by}`, item!.place, drawn[0]!.path)
    }
  }
  // An empty tag without classes takes a place there too. The paste may have it, or have lost its contents.
  const blank = (tag: Tag): boolean => !tag.classes.length && !tag.holds.length && !ownTag(tag) && elements.every(({ parent }, i) => parent !== tag.id || blank(elements[i]!))
  for (const host of elements) if (arranges(host)) {
    const was = [...twins].find(([, there]) => there === host)?.[0]
    const had = list.elements.filter(tag => !tag.classes.length && !ownTag(tag) && !keyOf(tag.holds, ofItem) && (!was || tag.parent === was.id)).length
    for (const tag of elements.filter(tag => tag.parent === host.id && blank(tag)).slice(had))
      say("added", "nothing", `an empty ${tag.tag}, a child of the ${arranges(host)}`, { place: was?.place, offset: tag.offset })
  }
  // A part of the site stays on its tag, and stands nowhere else. No loss of it is allowed.
  const partAt = new Map([...twins].map(([tag, there]) => [there.id, partOn(tag)]))
  for (const tag of list.elements) {
    const [part, there] = [partOn(tag), twins.get(tag)]
    if (part && part !== (there && partOn(there))) say("lost", `${partMark}="${part}" on the tag with the same contents and classes`, (there && partOn(there)) ?? "nothing", { place: tag.place, offset: there?.offset, row: oddRowOf(tag) })
  }
  for (const tag of written) if (partOn(tag) && !partAt.get(tag.id)) say("added", "no part of the site on this tag", `${partMark}="${partOn(tag)}" on ${label(tag)}`, { offset: tag.offset })
  for (const tag of list.elements) for (const { name, value } of tag.attrs) {
    if (name === partMark) continue
    const there = twins.get(tag)
    // The product writes it on the icon of an icon field.
    if (name === "aria-hidden" && value === "true" && there?.tag === "KitIcon") continue
    if (styled.has(tag) && name === "style" || (name === "aria-label" && items.some(({ id, element }) => element === tag.id && ofItem.has(`name-of-${id}`))) || there?.attrs.some(attr => attr.name === name && attr.value === value)) continue
    say("lost", `${name}="${value}" on ${tag.tag}`, "nothing", { place: tag.place, offset: there?.offset, ...(name === "style" ? { loss: "style-attribute", name: value } : { loss: "identifier" }) })
  }

  // What no code can say is only named when the block has it in all rows, or in none.
  for (const [{ rows }, lines] of waiting) {
    const lost = lines.filter(line => line.lost).map(({ element }) => element)
    const mixed = lost.length > 0 && (lost.length < lines.length || rows.some(({ element, has }) => has && !lost.includes(element!) && twins.has(pasted.get(element ?? "")!)))
    for (const { tell } of lines) tell(mixed ? undefined : "row-difference")
  }

  // The space of a large text is wider than that of a small one. Where a class of a tag around it is lost or added, that line says it.
  for (const { was, is, around, where } of sized) {
    const [had, has] = [was, is].map(size => size.split(" "))
    const differ = [...had!.filter(name => !has!.includes(name)), ...has!.filter(name => !had!.includes(name))].filter(Boolean)
    if (differ.length && !marks.some(({ words, place }) => (!place || around.some(one => covers(place, one))) &&
        words.some(word => differ.some(name => word === name || word.startsWith(`${name}/`)))))
      say("changed", `the space before it in ${was || "no text size"}`, `a space in ${is || "no text size"}`, where)
  }

  // Panels of which only one shows, such as those of tabs: one list draws them only when that is the first or the last, so the line says what can.
  const sight = groups.filter(({ id }) => asList.has(id)).flatMap(({ differences }) => differences).filter(({ kind, detail, rows }) => kind === "class" &&
    rows.some(({ element }) => setsSight(detail, pasted.get(element ?? "")?.classes ?? [])))
  const apartFaults = result.faults.filter(({ check, place, expected, found }) => /^class-(?:lost|added)$/.test(check) && sight.some(({ detail, rows }) =>
    `${expected} ${found}`.split(" ").includes(detail) && rows.some(({ element }) => pasted.get(element ?? "")?.place === place)))

  // The same fault in several rows is one line where one name says them all.
  for (const lines of oddRows.values()) {
    const has = (role: OddListRow["role"]) => lines.some(({ row }) => row.role === role)
    const all = lines.length === Math.max(...lines.map(({ row }) => Math.min(row.of, 3)))
    const name = all ? "" : has("middle") ? has("first") ? ", in every row but the last" : has("last") ? ", in every row but the first" : ", in a middle row" : undefined
    for (const [i, { finding, row }] of lines.entries()) if (name !== undefined && i) result.faults.splice(result.faults.indexOf(finding), 1)
      else finding.found += name ?? `, in the ${row.role} row`
  }
  for (const fault of apartFaults) fault.found += "; not every row is hidden: when only the first shows, write `hidden first-of-type:block` on the li, when only the last shows, `hidden last-of-type:block`; else each of these rows gets fields of its own, without a list"
  const first = [...twins].find(([tag]) => tag.first)?.[1]
  if (first) result.firstTag = first.offset
  // A list draws one tag of the code once for each row.
  const drawnIcons = [...new Map(elements.filter(({ tag }) => tag === "KitIcon").map(icon => [icon.offset, icon])).values()]
  const wide = drawnIcons.flatMap(icon => {
    const { same, first } = sizedRows(icon) ?? {}
    return same ? [{ offset: icon.offset, same, first }] : ownRatios(icon) ? [{ offset: icon.offset }] : []
  })
  if (wide.length) result.ownRatios = wide
  for (const icon of drawnIcons) {
    const size = lacksSize(icon), lacks = [...size, ...fitsCell(icon, size)]
    if (lacks.length) (result.buttons ??= []).push({ offset: icon.offset, classes: lacks })
  }
  result.faults.sort((a, b) => (a.place?.start ?? Infinity) - (b.place?.start ?? Infinity) || 0)
  result.verdict = result.faults.length ? "faults" : result.notCompared.length ? "not-fully-compared" : "no-fault-found"
  return result
}
