import { parse, parseFragment, type DefaultTreeAdapterTypes as D } from "parse5"
import { settle as settleClasses } from "./class-order"
import { hasDarkColours } from "./dark-colours"
import { inputLabel, inputsOfForm, isOutOfReach, isSendInput, linksOf, pastedForm, withWholeSentences } from "./form-inputs"
import { isReactPaste } from "./is-react-paste"
import type { Lost } from "./not-copied"
import { joinOpacity } from "./old-opacity"
import { classParts } from "./paint-containment"
import { looseControl } from "./parts"
import { reactStylesAsClasses, stylesAsClasses } from "./tag-styles"
import { hidesWords } from "./tree"

type Node = D.ChildNode
const isTag = (node: D.Node | null | undefined): node is D.Element => !!node && "tagName" in node
const inside = (node: D.Node): Node[] => "content" in node ? node.content.childNodes : "childNodes" in node ? node.childNodes : []
const value = ({ attrs }: D.Element, name: string) => attrs.find(attr => attr.name === name)?.value
const all = (node: D.Node): D.Element[] => inside(node).flatMap(child => isTag(child) ? [child, ...all(child)] : [])
const isField = (node: D.Node): node is D.Element => isTag(node) && looseControl(node.tagName, name => value(node, name))
/** A text of signs only, or the fixed start or end of an address or a number that a visitor types. */
const isFixed = (text: string) => !/[\p{L}\p{N}]/u.test(text) || /^\s*(?:https?:\/\/|www\.|\.[a-z]{2,}|\+\d{1,3})\s*$/i.test(text)

const blanks = (text: string) => text.replace(/[^\r\n]/g, " ")

/** The names that an open or closed part of Alpine depends on, as they are before any click. */
type State = ReadonlyMap<string, boolean>
const onlySwitches = /^\s*\{\s*(?:[\w$]+\s*:\s*(?:true|false)\s*(?:,\s*|(?=\})))*\}\s*$/
/** The state inside a tag. The code of a paste is read as text and never run, so only plain names with `true` or `false` count.
 * Whatever else can set a name there (https://alpinejs.dev/directives/init) makes all of them unknown. */
function stateIn(tag: D.Element, outer: State): State {
  const data = value(tag, "x-data")
  if (["x-init", "x-effect"].some(name => value(tag, name) !== undefined) || (data && !onlySwitches.test(data))) return new Map()
  return new Map([...outer, ...[...(data ?? "").matchAll(/([\w$]+)\s*:\s*(true|false)/g)].map(([, name, is]) => [name!, is === "true"] as const)])
}
const eitherOr = /^[^=]*=\s*"\s*(\[?)\s*([\w$]+)\s*\?\s*'([^'"\\\r\n]*)'\s*:\s*'([^'"\\\r\n]*)'\s*(\]?)\s*"$/
/** The classes that `:class="name ? 'a' : 'b'"` gives before any click, or undefined when that is not certain. */
function firstClasses(attribute: string, state: State) {
  const [, open, name = "", yes = "", no = "", close] = eitherOr.exec(attribute) ?? []
  return state.has(name) && !open === !close ? (state.get(name) ? yes : no).split(/\s+/).filter(Boolean) : undefined
}

/** What `name` or `!name` is before any click, or undefined when that is not certain. */
function firstValue(text: string | undefined, state: State) {
  const [, not, name = ""] = /^\s*(!?)\s*([\w$]+)\s*$/.exec(text ?? "") ?? []
  return state.has(name) ? state.get(name) !== !!not : undefined
}
/** Whether `x-show` hides a part before any click. What is not certain is not hidden. */
const startsHidden = (tag: D.Element, state: State) => firstValue(value(tag, "x-show"), state) === false

type Stated = { tag: D.Element; state: State }
/** What `aria-selected` or `aria-pressed` of a tag says before any click. Undefined: the tag has none. Empty: a script sets it, and nothing proves how. */
function startSays(paste: string, { tag, state }: Stated, name: string) {
  const at = tag.sourceCodeLocation?.attrs, by = [`:${name}`, `x-bind:${name}`].find(key => at?.[key])
  if (!by) return value(tag, name)
  return firstClasses(paste.slice(at![by]!.startOffset, at![by]!.endOffset), state)?.[0] ?? firstValue(value(tag, by), state)?.toString() ?? ""
}
const chosen = /^(group-)?aria-(?:(selected|pressed)|\[(selected|pressed)=([\w-]+)\])(?:\/(.+))?$/
/** Whether a condition such as `aria-selected`, or `group-aria-selected` for a tag inside `around`, is true before any click. Undefined: another condition, or not certain. */
function startsTrue(paste: string, condition: string, own: Stated, around: Stated[]) {
  const [, group, plain, name = plain, is = "true", mark] = chosen.exec(condition) ?? []
  if (!name) return
  const marked = group ? around.filter(({ tag }) => (value(tag, "class") ?? "").split(/\s+/).includes(mark ? `group/${mark}` : "group")) : [own]
  const says = marked.flatMap(one => startSays(paste, one, `aria-${name}`) ?? [])
  return says.includes(is) || (says.length && !says.includes("") ? false : undefined)
}
/** The class list as the tag looks before any click: a class with such a condition stands without it, or goes, and so does each class that it wins over. Under the pointer the winner stands in its place.
 * A block has no script and no such attribute, so there the condition would never be true. The list keeps its length and its line breaks. */
function startList(list: string, isTrue: (condition: string) => boolean | undefined) {
  const isWhen = (condition: string) => isTrue(condition) !== undefined, names = list.split(/\s+/).filter(Boolean)
  if (!names.some(name => classParts(name).conditions.some(isWhen))) return list
  const { left, under } = settleClasses(names, new Set(), ({ when }) => !!isTrue(when!), isWhen), own = left.map(({ raw, token }) => [raw, token] as const)
  const write = (by: ReadonlyMap<string, string>) => list.replace(/([^\S\r\n]*)(\S+)/g, (_, gap: string, name: string) => by.has(name) ? gap + by.get(name) : "").padEnd(list.length)
  const all = write(new Map([...own, ...[...under].filter(([, token], i, all) => all.findIndex(([, other]) => other === token) === i)]))
  return all.length > list.length ? write(new Map(own)) : all
}

type Pair = { button: D.Element; panel: D.Element; open: boolean; heading?: D.Element; name?: Node }
const wordsIn = (node: Node): string => "value" in node ? node.value : isTag(node) && (node.tagName === "svg" || hidesWords((value(node, "class") ?? "").split(/\s+/))) ? "" : inside(node).map(wordsIn).join("")
/**
 * The panel that a click on this button opens under it, as `<details>` does without a script
 * (https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/). The paste must prove it: the button names the panel in `aria-controls`, or both
 * use one switch of `x-data`. A menu, a tab, a filter, a dialog or a panel over the page is no such pair, and neither is what is not certain.
 */
function pairOf(button: D.Element, state: State, page: D.Element[]): Pair | undefined {
  if (button.tagName !== "button" || !wordsIn(button).trim() || ["role", "aria-haspopup", "popovertarget"].some(name => value(button, name) !== undefined)) return
  const filled = (node: D.Node) => inside(node).filter(child => child.nodeName !== "#comment" && !("value" in child && !child.value.trim()))
  const around = button.parentNode
  const heading = isTag(around) && /^h[1-6]$/.test(around.tagName) && filled(around).length === 1 ? around : undefined
  // The heading goes around the question inside the button, so its look must not depend on a class.
  const names = filled(button).filter(node => wordsIn(node).trim())
  if (heading && (value(heading, "class")?.trim() || names.length > 1 || (isTag(names[0]!) && !/^(?:span|div|p)$/.test(names[0].tagName)))) return
  const head = heading ?? button, beside = head.parentNode ? filled(head.parentNode) : [], panel = beside[beside.indexOf(head) + 1]
  if (!isTag(panel) || !/^(?:div|section|p|ul|ol)$/.test(panel.tagName) || !/^(?:region)?$/.test(value(panel, "role") ?? "") || value(panel, "popover") !== undefined) return
  for (let host = button.parentNode; isTag(host); host = host.parentNode) if (host.tagName === "nav" || /^(?:tablist|menu|menubar|navigation)$/.test(value(host, "role") ?? "")) return
  const own = (value(panel, "class") ?? "").split(/\s+/), held = all(panel)
  // A panel with links and buttons only is a menu.
  const says = (node: Node): boolean => "value" in node ? !!node.value.trim() : !(isTag(node) && /^(?:a|button)$/.test(node.tagName)) && inside(node).some(says)
  if (own.some(name => /(?:^|:)!?(?:absolute|fixed)!?$/.test(name)) || held.some(tag => /^(?:nav|form)$/.test(tag.tagName) || isField(tag)) || !says(panel)) return
  const id = value(panel, "id"), controls = (tag: D.Element) => value(tag, "aria-controls") === id
  const click = button.attrs.find(({ name }) => /^(?:@|x-on:)click(?:\.|$)/.test(name))?.value ?? ""
  const [, name = ""] = /^\s*([\w$]+)\s*=\s*!\s*\1\s*;?\s*$/.exec(click) ?? []
  const byName = state.has(name) && value(panel, "x-show")?.trim() === name
  if (!byName && !(id && controls(button) && page.filter(controls).length === 1)) return
  const open = byName ? state.get(name)! : value(panel, "hidden") === undefined && !own.includes("hidden")
  if ((!open && own.includes("hidden") && !hidesWords(own)) || (!byName && (value(button, "aria-expanded") ?? "false") !== `${open}`)) return
  return { button, panel, open, ...(heading && { heading, name: names[0]! }) }
}

/** The place of a proven pair in the text, with the native part in it, or undefined when the paste has no room for it. */
function nativePart(code: string, { button, panel, open, heading, name }: Pair) {
  const [b, p, h, n] = [button, panel, heading ?? button, name].map(node => node?.sourceCodeLocation as D.Element["sourceCodeLocation"])
  if (!b?.startTag || !b.endTag || !p?.startTag || !p.endTag || !h) return
  const breaks = (text: string) => text.replace(/[^\r\n]/g, "")
  /** The opening tag with its classes only, without the one that closed the panel. Every line keeps its number. */
  const opening = (at: { startOffset: number; endOffset: number }, tag: string) => {
    const old = code.slice(at.startOffset, at.endOffset), [, quote, list = ""] = /\sclass\s*=\s*(["'])([^]*?)\1/.exec(old) ?? []
    const classes = list.split(/\s+/).filter(name => name && (tag === "summary" || name !== "hidden")).join(" ")
    return `<${tag}${classes && ` class=${quote}${classes}${quote}`}${breaks(old)}>`
  }
  let question = code.slice(b.startTag.endOffset, b.endTag.startOffset)
  if (heading && n) {
    const [from, to] = [n.startOffset - b.startTag.endOffset, n.endOffset - b.startTag.endOffset], words = question.slice(from, to), { tagName } = heading
    question = question.slice(0, from) + (isTag(name) ? words.replace(/^<\w+/, `<${tagName}`).replace(/<\/\w+\s*>$/, `</${tagName}>`) : `<${tagName}>${words}</${tagName}>`) + question.slice(to)
  }
  const part = `<details${open ? " open" : ""}>${breaks(code.slice(h.startOffset, b.startOffset))}${opening(b.startTag, "summary")}${question}</summary>` +
    `${breaks(code.slice(b.endOffset, h.endOffset))}${code.slice(h.endOffset, p.startOffset)}${opening(p.startTag, panel.tagName)}${code.slice(p.startTag.endOffset, p.endOffset)}</details>`
  const room = p.endOffset - h.startOffset
  const moved = { start: p.startTag.endOffset, end: p.endOffset, by: part.length - "</details>".length - room }
  return part.length <= room ? { at: h.startOffset, part: part.padEnd(room), moved } : undefined
}

/** The inside of `body` when the paste is a whole document. Blanks before it keep every offset and line. */
export function insideBody(code: string) {
  const at = /<body[\s>]/i.test(code) && all(parse(code, { sourceCodeLocationInfo: true })).find(({ tagName }) => tagName === "body")?.sourceCodeLocation
  return at && at.startTag ? blanks(code.slice(0, at.startTag.endOffset)) +
    code.slice(at.startTag.endOffset, at.endTag?.startOffset) : code
}

/** What a page inside the paste shows, told by its address. */
export function pageKey(address = ""): Lost["key"] {
  const [place = ""] = address.split("?")
  return /\bmaps?\b|openstreetmap|mapbox/i.test(place) ? "map" : /youtu\.?be|vimeo|dailymotion|wistia|loom\.com|video/i.test(place) ? "video" : "embedded-page"
}

/** The classes of a map or a video before any click. */
function startClasses(paste: string, tag: D.Element, state: State) {
  const attrs = tag.sourceCodeLocation?.attrs, bound = attrs?.[":class"] ?? attrs?.["x-bind:class"]
  return joinOpacity([value(tag, "class") ?? "", ...(bound && firstClasses(paste.slice(bound.startOffset, bound.endOffset), state)) || []].join(" ")).list
}

/** The picture that stands for a map or a video: with its size, its classes and its title, never with its address. */
function pictureOf(tag: D.Element, classes: string, closed: boolean) {
  const names = classes.split(/\s+/).filter(Boolean), size: string[] = []
  for (const side of ["width", "height"]) {
    const [, number, percent] = /^\s*([1-9]\d*)(?:(%)|px)?\s*$/.exec(value(tag, side) ?? "") ?? []
    if (!number || names.some(name => name.startsWith("size-") || name.startsWith(`${side[0]}-`))) continue
    if (percent) names.push(`${side[0]}-${number === "100" ? "full" : `[${number}%]`}`)
    // The base styles take a height attribute from a picture without a width, but not from a page inside the page.
    else if (side === "height" && tag.tagName === "iframe" && !size.length) names.push(`h-[${number}px]`)
    else size.push(`${side}="${number}"`)
  }
  const written = (name: string, text: string) => `${name}="${text.replace(/\s+/g, " ").replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`
  return `<img ${[...(names.length ? [written("class", names.join(" "))] : []), ...size, written("alt", value(tag, "title") ?? ""), ...(closed ? ["hidden"] : [])].join(" ")}>`
}

/**
 * The paste without what a block cannot hold: blanks stand in its place, so every line and place stays. AI, the comparison and
 * every later check read this one text. A tag that is empty after such a cut goes too.
 * A map or a video becomes a picture in its place. A block has no script, so everything looks as the page does before any
 * click: a tag whose classes a script sets gets those of that moment, a part that a script shows later gets `hidden`, and a
 * tag that is selected or pressed at the start gets the classes for that look.
 * Of a form (`pastedForm`) the inputs stay that a block can have, and the button that sends. Its address, its method and its scripts go.
 * A button and the panel that it opens under it become one `<details>`, which opens on a click without a script.
 * `lost` names each part that is gone, and each colour whose opacity of Tailwind 3 cannot be written for Tailwind 4.
 * `cutOnly` is the paste with the blanks, before any class is written. `moved`: what stands in such a panel, and by how much it moved.
 */
export function takeOut(given: string): { code: string; lost: Lost[]; cutOnly: string; moved: { start: number; end: number; by: number }[] } {
  const read = (code: string) => parseFragment(code, { sourceCodeLocationInfo: true })
  const { code: paste, lost: gaps } = /<form\b/i.test(given) ? withWholeSentences(given, pastedForm(read(given))?.inputs ?? []) : { code: given, lost: [] }
  const page = read(paste)
  const gone = new Set<Node>()
  /** The picture in the place of each map and video. */
  const pictures = new Map<Node, string>()
  const closed = new Set<Node>()
  const isIn = (node: D.Node, host: D.Element): boolean => { const up = (node as D.Element).parentNode; return !!up && (up === host || isIn(up, host)) }
  const lost: Lost[] = [...gaps]
  const fields: D.Element[] = []
  const form = pastedForm(page), kept = new Set(form?.controls.keys())
  const cut = (node: D.Node, outer: State) => {
    for (const child of inside(node)) {
      if (!isTag(child)) continue
      const state = stateIn(child, outer)
      const { tagName: tag, sourceCodeLocation: at } = child
      if (child === form?.tag) { cut(child, state); continue }
      if (form && kept.has(child)) continue
      const inForm = !!form && isIn(child, form.tag)
      // `withClasses` has made a button of it, but not in a paste as it was written.
      if (inForm && isSendInput(child)) continue
      // What no visitor sees, and what only belongs to an input.
      if (inForm && ((tag === "input" && /^\s*hidden\s*$/i.test(value(child, "type") ?? "")) || tag === "datalist")) { gone.add(child); continue }
      if (inForm && tag === "button" && /^\s*reset\s*$/i.test(value(child, "type") ?? "")) {
        gone.add(child)
        lost.push({ key: "script-button", value: wordsIn(child), at: at?.startOffset ?? 0 })
        continue
      }
      const field = isField(child)
      if (!field && !/^(?:form|table|iframe|video|audio)$/.test(tag)) {
        cut(child, state)
        if (startsHidden(child, state)) closed.add(child)
        continue
      }
      const key = field ? "form" : tag === "iframe" ? pageKey(value(child, "src")) : tag as "table"
      if (at && (key === "map" || key === "video")) {
        const picture = pictureOf(child, startClasses(paste, child, state), value(child, "hidden") !== undefined || startsHidden(child, state))
        const breaks = paste.slice(at.startOffset, at.endOffset).replace(/[^\r\n]/g, "")
        if (picture.length + breaks.length <= at.endOffset - at.startOffset) {
          pictures.set(child, picture.padEnd(at.endOffset - at.startOffset - breaks.length) + breaks)
          continue
        }
      }
      gone.add(child)
      if (field) fields.push(child)
      lost.push(field && inForm ? { key: isOutOfReach(child) ? "input-unreachable" : "input", value: inputLabel(form.tag, child), at: at?.startOffset ?? 0 } : { key, at: at?.startOffset ?? 0 })
    }
  }
  cut(page, new Map())
  if (form) {
    for (const { tag, label, notKept } of [...form.rules, ...form.inputs]) lost.push(...notKept.map(rule => ({ key: "input-rule" as const, value: `${label}: ${rule}`, at: tag.sourceCodeLocation?.startOffset ?? 0 })))
    for (const { label, tag } of form.apart) lost.push({ key: "input-apart", value: label, at: tag.sourceCodeLocation?.startOffset ?? 0 })
    // What follows from the one or the other is the site owner's to know: only a consent keeps its sentence from AI.
    for (const { tag, label, facts: { kind } } of form.inputs) if (kind === "consent" || kind === "checkbox") lost.push({ key: kind === "consent" ? "input-consent" : "input-tick", value: label, at: tag.sourceCodeLocation?.startOffset ?? 0 })
    for (const { tag, sentence } of form.inputs) for (const words of linksOf(sentence)) lost.push({ key: "input-link", value: words, at: tag.sourceCodeLocation?.startOffset ?? 0 })
    for (const { tag, unsure = [] } of form.inputs) lost.push(...unsure.map(value => ({ key: "input-tick" as const, value, at: tag.sourceCodeLocation?.startOffset ?? 0 })))
    const at = form.tag.sourceCodeLocation?.startOffset ?? 0, emails = form.inputs.filter(({ facts }) => facts.kind === "email"), facts = inputsOfForm(form)
    if (!emails.length) lost.push({ key: "input-no-email", at })
    else if (emails.length > 1) lost.push({ key: "input-emails", value: emails.map(({ label }) => label).join(", "), at })
    else if (!emails[0]!.facts.required && facts[emails[0]!.name]!.required) lost.push({ key: "input-required", value: emails[0]!.label, at })
  }

  // The label of a field: with its id, around it, or the last one before it with no words between them but a link.
  const ids = new Set(fields.map(field => value(field, "id")).filter(Boolean))
  // A card or a heading in a label is a content of its own.
  const isLabel = (node: D.Element) => node.tagName === "label" && !all(node).some(({ tagName }) => /^(?:h[1-6]|img|a)$/.test(tagName))
  let before: D.Element | undefined
  const label = (node: D.Node, inLink = false) => {
    for (const child of inside(node)) {
      if (gone.has(child)) {
        if (before && isField(child)) gone.add(before)
        before = undefined
      } else if (isTag(child) && (kept.has(child) || form?.labels.has(child))) before = undefined
      else if ("value" in child) before = inLink || isFixed(child.value) ? before : undefined
      else if (isTag(child) && isLabel(child)) {
        const own = ids.has(value(child, "for")) || all(child).some(one => gone.has(one))
        if (own) gone.add(child)
        before = own ? undefined : child
      } else label(child, inLink || (isTag(child) && /^(?:a|button)$/.test(child.tagName)))
    }
  }
  if (fields.length) label(page)

  /** Nothing in it says or shows anything of its own: icons, buttons without words, words for a screen reader only. */
  const serves = (node: Node): boolean => gone.has(node) || (!(isTag(node) && (kept.has(node) || form?.sends.has(node) || (!!form && isSendInput(node)))) && ("value" in node ? isFixed(node.value) : !isTag(node) ||
    (!/^(?:a|img|picture|iframe|video)$/.test(node.tagName) && (hidesWords((value(node, "class") ?? "").split(/\s+/)) || inside(node).every(serves)))))
  for (const field of fields) {
    let last: D.Element = field
    for (let box = field.parentNode; isTag(box) && (gone.has(box) || box.childNodes.every(serves)); box = box.parentNode) gone.add(last = box)
    // In a box with more in it, only the fixed text just before the field is certain.
    const beside = last.parentNode ? inside(last.parentNode) : []
    const near = beside.slice(0, beside.indexOf(last)).findLast(node => !gone.has(node) && !("value" in node && !node.value.trim()))
    const words = (node: Node): string => "value" in node ? node.value : inside(node).map(words).join("")
    if (near && serves(near) && words(near).trim()) gone.add(near)
  }

  const settle = (node: Node) => {
    if (gone.has(node)) return
    const own = inside(node)
    own.forEach(settle)
    if (own.some(child => gone.has(child)) && own.every(child => gone.has(child) || child.nodeName === "#comment" || ("value" in child && !child.value.trim()))) gone.add(node)
  }
  page.childNodes.forEach(settle)

  let code = paste
  const put = (start: number, by: string) => { code = code.slice(0, start) + by + code.slice(start + by.length) }
  for (const { sourceCodeLocation: at } of [...gone, ...pictures.keys()]) if (at) put(at.startOffset, blanks(paste.slice(at.startOffset, at.endOffset)))
  // The address, the method and the scripts of the form, and what only its old page reads of an input. The steps of a number may start at its value.
  const keptNames = /^(?:class|id|style|role|title|lang|dir|aria-[\w-]+)$/, inputNames = /^(?:type|name|placeholder|required|min|max|step|minlength|maxlength|autocomplete|rows|for)$/
  for (const tag of form ? [form.tag, ...kept] : []) for (const [name, at] of Object.entries(tag.sourceCodeLocation?.attrs ?? {}))
    if (!keptNames.test(name) && (tag === form!.tag || !(inputNames.test(name) || (name === "value" && /^(?:radio|checkbox|number)$/i.test(value(tag, "type")?.trim() ?? ""))))) put(at.startOffset, blanks(paste.slice(at.startOffset, at.endOffset)))
  const cutOnly = code
  const tags = all(page), couples: Pair[] = []
  const write = (node: Node, outer: State, around: Stated[]) => {
    if (gone.has(node)) return
    const picture = pictures.get(node)
    if (picture) return put(node.sourceCodeLocation!.startOffset, picture)
    const state = isTag(node) ? stateIn(node, outer) : outer
    const couple = isTag(node) && pairOf(node, state, tags)
    if (couple && !gone.has(couple.panel)) couples.push(couple)
    const attrs = isTag(node) ? node.sourceCodeLocation?.attrs : undefined
    const show = closed.has(node) && attrs?.["x-show"]
    if (show) put(show.startOffset, (attrs.hidden ? "" : "hidden").padEnd(show.endOffset - show.startOffset))
    const at = attrs?.class
    const bound = attrs?.[":class"] ?? attrs?.["x-bind:class"]
    const [, head = "", had = "", end = ""] = /^([^=]*=?\s*["']?)([^]*?)(["']?)$/.exec(at ? code.slice(at.startOffset, at.endOffset) : 'class=""')!
    // Without quotes, no class can be added.
    const first = bound && end ? firstClasses(code.slice(bound.startOffset, bound.endOffset), state) : undefined
    const place = at ?? (first && bound)
    if (place) {
      const names = had.split(/\s+/)
      const { list, unsure } = joinOpacity([...(had ? [had] : []), ...(first ?? []).filter(name => !names.includes(name))].join(" "))
      // Without quotes, blanks would take the next attribute as the class.
      const written = head + (end && isTag(node) ? startList(list, condition => startsTrue(paste, condition, { tag: node, state }, around)) : list) + end
      lost.push(...unsure.map(value => ({ key: "colour" as const, value, at: place.startOffset + head.length })))
      if (!bound || !first) put(place.startOffset, written)
      else {
        // The new classes take their place from the blanks where the script stood, so the tag keeps its start and its end.
        let more = written.length - (at ? at.endOffset - at.startOffset : 0)
        const rest = blanks(code.slice(bound.startOffset, bound.endOffset)).replace(/ /g, () => more-- > 0 ? "" : " ")
        if (at && bound.startOffset < at.startOffset) put(bound.startOffset, rest + code.slice(bound.endOffset, at.startOffset) + written)
        else put(place.startOffset, written + (at ? code.slice(at.endOffset, bound.startOffset) : "") + rest)
      }
    }
    const hosts = isTag(node) ? [...around, { tag: node, state }] : around
    inside(node).forEach(child => write(child, state, hosts))
  }
  page.childNodes.forEach(node => write(node, new Map(), []))
  // A pair inside a panel comes first: its place in the text is still the one of the paste.
  const moved = couples.reverse().flatMap(couple => {
    const native = nativePart(code, couple)
    if (native) put(native.at, native.part)
    return native?.moved ?? []
  })
  return { code, lost, cutOnly, moved }
}

/** The text of a paste that AI, the comparison and every later check read: with its styles as classes, and without what a block cannot hold. */
export const preparedPaste = (paste: string) => takeOut(insideBody(stylesAsClasses(paste))).code

/** Whether the block of this paste has colours for dark already. The screen asks this with the text of the field, the server with its HTML. */
export const bringsDark = (paste: string) => hasDarkColours(paste) && hasDarkColours(preparedPaste(isReactPaste(paste) ? reactStylesAsClasses(paste) : paste))
