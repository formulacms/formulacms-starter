import type { DefaultTreeAdapterTypes as D } from "parse5"
import { EMPTY_SENTENCE } from "@/convex/lib/blocks/primitives"
import { INPUT_LENGTHS, isDay, isInputName, isSentByEnter, isTick, MAX_INPUTS, OPTIONS, type FormInput, type FormInputs } from "@/convex/lib/blocks/formInputs"
import type { Lost } from "./not-copied"
import { hidesWords, setsSight } from "./tree"

type Node = D.ChildNode
type Element = D.Element
const isTag = (node: D.Node | null | undefined): node is Element => !!node && "tagName" in node
const inside = (node: D.Node): Node[] => "childNodes" in node ? node.childNodes : []
const value = ({ attrs }: Element, name: string) => attrs.find(attr => attr.name === name)?.value
const all = (node: D.Node): Element[] => inside(node).flatMap(child => isTag(child) ? [child, ...all(child)] : [])
const plain = (text: string) => text.trim().replace(/\s+/g, " ")
const words = (node: Node): string => "value" in node ? node.value : isTag(node) && /^(?:svg|textarea|select|script|style)$/.test(node.tagName) ? "" : inside(node).map(words).join("")
const typeOf = (tag: Element) => plain(value(tag, "type") ?? "").toLowerCase()

/** One option of a choice: its fixed name for the code, and the words of the paste. `tag`: its button; a list has none. `hasLabel`: the paste shows its words, and `inLabel`: in a <label>. */
export type PastedOption = { name: string; text: string; tag?: Element; hasLabel?: boolean; inLabel?: boolean }
/** One input of a pasted form that a block can have, with the texts of the paste. Of a group of buttons, `tag` is the first one. */
export type PastedInput = {
  name: string; tag: Element; facts: FormInput
  label: string; help?: string; placeholder?: string
  options?: PastedOption[]
  /** Of a consent: its label as it is stored. Its links stay links, and the site owner gives each one its address. */
  sentence?: string
  /** The part of the paste with all the words of that sentence. */
  said?: Element
  /** Of a tick box: its words stand in a <label>. */
  inLabel?: boolean
  /** Where the paste asks the question of a group of buttons or boxes. */
  question?: Element
  /** Of several boxes: words that could be a consent. */
  unsure?: string[]
  /** The paste shows its label, so the drawing has it. */
  hasLabel: boolean
  /** What the paste asks of this input, and a block cannot. */
  notKept: string[]
}
/** The form of a paste that a block can have. `sends`: the buttons that send it. `labels`: each label of the page that belongs to one of its inputs.
 * `apart`: each question whose boxes do not all stay together, with its first box. `rules`: each part of the form whose own rule the block does not have. `controls`: each tag that is drawn as an input, by its name in the code: of a group, every button. */
export type PastedForm = { tag: Element; inputs: PastedInput[]; sends: Set<Element>; labels: Set<Element>; apart: { label: string; tag: Element }[]; rules: { label: string; tag: Element; notKept: string[] }[]; controls: Map<Element, string> }

const kinds: Readonly<Record<string, FormInput["kind"]>> = { "": "text", text: "text", email: "email", url: "text", tel: "phone", number: "number", date: "date", radio: "choice", checkbox: "checkbox" }
const isRadio = (tag: Element) => tag.tagName === "input" && typeOf(tag) === "radio"
/** A radio button or a tick box: the browser draws it, and its words stand beside it. */
export const isButton = (tag: Element) => tag.tagName === "input" && /^(?:radio|checkbox)$/.test(typeOf(tag))
/** The kind of an input that a block can have. Undefined: a list for several choices, a file and every other one. */
export const inputKind = (tag: Element): FormInput["kind"] | undefined => tag.tagName === "textarea" ? "longText"
  : tag.tagName === "select" ? value(tag, "multiple") === undefined ? "choice" : undefined
  // An input of an unknown type is a short text for a browser too.
  : tag.tagName === "input" ? kinds[typeOf(tag)] : undefined
/** An input that sends the form. */
export const isSendInput = (tag: Element) => tag.tagName === "input" && /^(?:submit|image)$/.test(typeOf(tag))
/** The rules for a whole group that a script of its old page reads, such as `data-required-group`. */
const groupRules = ({ attrs }: Element) => attrs.filter(({ name, value }) => /^data-(?:.+-)?required(?:-|$)/.test(name) && value !== "false").map(({ name }) => name)
/** What a visitor reads on it. A browser writes its own word on one without words. */
export const sendWords = (tag: Element) => [typeOf(tag) === "image" ? "alt" : "value", "aria-label", "title"].map(name => plain(value(tag, name) ?? "")).find(Boolean) ?? "Submit"

/** The first words of a label, as the reader of the paste makes one text of them: a tag with words of its own is one text. */
function firstWords(tag: Element): string {
  const nodes = inside(tag)
  if (!nodes.some(node => "value" in node && /\S/.test(node.value))) {
    const first = nodes.find(node => isTag(node) && /\S/.test(words(node)))
    return isTag(first) ? firstWords(first) : ""
  }
  const stop = nodes.findIndex((node, i) => isTag(node) && /^(?:input|textarea|select|div|p|br)$/.test(node.tagName) && nodes.slice(0, i).some(before => /\S/.test(words(before))))
  return plain(nodes.slice(0, stop < 0 ? undefined : stop).map(words).join(""))
}

const nearNames: readonly [RegExp, string][] = [[/first|given/i, "given-name"], [/last|family|surname/i, "family-name"], [/phone|^tel|mobile/i, "tel"],
  [/website|^url$/i, "url"], [/company|organi[sz]ation/i, "organization"], [/^(?:your|full)?-?_?name$/i, "name"]]

// What a browser can fill in, for each kind of input: https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofilling-form-controls:-the-autocomplete-attribute
const MAIL = "email", TEL = "tel(?:-(?:country-code|national|area-code|local(?:-prefix|-suffix)?|extension))?", DAY = "bday", NUMBER = "transaction-amount|cc-exp-(?:month|year)|bday-(?:day|month|year)"
const TEXT = `honorific-(?:prefix|suffix)|name|(?:given|additional|family|cc|cc-(?:given|additional|family)|country)-name|nickname|organization(?:-title)?|username|one-time-code|address-l(?:ine[1-3]|evel[1-4])|country|postal-code|cc-(?:number|exp|csc|type)|transaction-currency|language|sex|url|photo|impp|${MAIL}|${TEL}|${DAY}|${NUMBER}`
const fillsIn: Readonly<Partial<Record<FormInput["kind"], string>>> = { text: TEXT, longText: `${TEXT}|street-address`, choice: `${TEXT}|street-address`, email: MAIL, phone: "tel", number: NUMBER, date: DAY }
/** A browser takes no other word, and the check of a block refuses it: a site writes one to keep the browser away. */
const isAutofill = (kind: FormInput["kind"], auto: string) =>
  kind in fillsIn && new RegExp(`^(?:on|off|(?:section-[a-z0-9-]+ )?(?:(?:shipping|billing) )?(?:(?:home|work|mobile|fax|pager) (?=email|impp|tel))?(?:${fillsIn[kind]}))$`).test(auto)

function factsOf(tag: Element, kind: FormInput["kind"], name: string): Pick<PastedInput, "facts" | "notKept"> {
  const has = (rule: string) => value(tag, rule) !== undefined, notKept = ["pattern", "list", "readonly", "disabled"].filter(has)
  if (kind === "email" && has("multiple")) notKept.push("multiple")
  const given = tag.tagName === "textarea" ? plain(inside(tag).map(node => "value" in node ? node.value : "").join("")) : value(tag, "value")
  if (given && !["choice", "checkbox", "multipleChoice", "consent"].includes(kind)) notKept.push("value")
  const auto = plain(value(tag, "autocomplete") ?? "").toLowerCase()
  const autocomplete = isAutofill(kind, auto) ? auto : kind === "email" ? "email" : kind === "phone" ? "tel" : kind === "text" && !auto ? nearNames.find(([near]) => near.test(name))?.[1] : undefined
  const common = { ...(has("required") && { required: true }), ...(autocomplete && { autocomplete }) }
  if (kind === "phone") return { facts: { kind, ...common }, notKept: [...notKept, ...["minlength", "maxlength"].filter(has)] }
  if (kind === "number") {
    const limit = (rule: string) => { const text = value(tag, rule)?.trim(); return text && Number.isFinite(Number(text)) ? Number(text) : undefined }
    const min = limit("min"), max = limit("max"), isOdd = min !== undefined && max !== undefined && min > max
    // Without a step, a browser takes each whole step from `min`, or else from the value in the input. A block only says whether a fraction is right.
    const step = value(tag, "step")?.trim().toLowerCase(), by = Number(step) > 0 ? Number(step) : 1, isWhole = step !== "any" && Number.isInteger(by) && Number.isInteger(min ?? limit("value") ?? 0)
    if (step !== "any" && (by !== 1 || !isWhole)) notKept.push(`step=${by}`)
    return { facts: { kind, ...common, ...(isWhole && { whole: true }), ...(!isOdd && { ...(min !== undefined && { min }), ...(max !== undefined && { max }) }) },
      notKept: [...notKept, ...["min", "max"].filter(rule => has(rule) && (isOdd || limit(rule) === undefined))] }
  }
  if (kind === "date") {
    const day = (rule: string) => { const text = value(tag, rule)?.trim(); return isDay(text) ? text : undefined }, earliest = day("min"), latest = day("max"), isOdd = !!earliest && !!latest && earliest > latest
    return { facts: { kind, ...common, ...(!isOdd && { ...(earliest && { earliest }), ...(latest && { latest }) }) },
      notKept: [...notKept, ...["min", "max", "step"].filter(rule => has(rule) && (rule === "step" || isOdd || !day(rule)))] }
  }
  if (isTick(kind)) return { facts: { kind, ...common }, notKept: [...notKept, ...["checked"].filter(has)] }
  if (kind === "choice" || kind === "multipleChoice") return { facts: { kind, ...common, options: [] }, notKept }
  notKept.push(...["min", "max", "step"].filter(has))
  if (typeOf(tag) === "url") notKept.push("type=url")
  const { usual, most } = INPUT_LENGTHS[kind]
  const length = (rule: string) => /^\s*[1-9]\d*\s*$/.test(value(tag, rule) ?? "") ? Number(value(tag, rule)) : undefined
  const longest = length("maxlength"), maxLength = longest && Math.min(longest, most), least = length("minlength")
  const minLength = least && least <= (maxLength ?? usual) ? least : undefined
  if (has("minlength") && !minLength && !/^\s*0+\s*$/.test(value(tag, "minlength")!)) notKept.push("minlength")
  if (has("maxlength") && (!longest || longest > most)) notKept.push("maxlength")
  const { required, ...rest } = common
  return { notKept, facts: { kind, ...(required && { required }), ...(minLength && { minLength }), ...(maxLength && maxLength !== usual && { maxLength }), ...rest } }
}

const nameParts = (given: string) => given.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1-$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** A name for the code out of the one in the paste: `contact[first-name]` is `contactFirstName`. The site owner reads it in both editors, so the label goes before a name of a kit: `hs-firstname-hire-us-2`. */
function nameFor(given: string, label: string, used: ReadonlySet<string>) {
  const named = nameParts(given), words = nameParts(label), parts = (named.length > 3 || /\d/.test(given)) && words.length && words.length < 5 ? words : named
  const own = parts.map(part => part[0]!.toUpperCase() + part.slice(1)).join("").replace(/^\d+/, "").slice(0, 32), name = own && own[0]!.toLowerCase() + own.slice(1)
  const base = !name ? "input" : isInputName(name) ? name : `${name}Input`
  for (let i = 1; ; i++) if (!used.has(i > 1 ? `${base}${i}` : base)) return i > 1 ? `${base}${i}` : base
}

/** The fixed name of each option: its value in the paste, else its words. `deep-clean` is `deepClean`, `1-2` is `1_2`, `3+` is `3Plus`. */
function optionNames(given: { value?: string; text: string }[]): string[] {
  const used = new Set<string>()
  return given.map(({ value, text }, at) => {
    const parts = nameParts((value || text).replace(/\+/g, "-plus")).map((part, i) => i ? part[0]!.toUpperCase() + part.slice(1) : part)
    const base = parts.reduce((name, part) => name + (/\d$/.test(name) && /^\d/.test(part) ? "_" : "") + part, "").slice(0, 36) || `option${at + 1}`
    let name = base
    for (let i = 2; used.has(name); i++) name = `${base}_${i}`
    used.add(name)
    return name
  })
}

/** The options of a list. Its first line with an empty value, or one that nobody can choose, asks to choose: it is no answer, and its words are the placeholder. */
function listOf(tag: Element): { options: PastedOption[]; empty?: string; notKept: string[] } {
  const lines = all(tag).filter(({ tagName }) => tagName === "option"), text = (line: Element) => plain(words(line)) || plain(value(line, "label") ?? "")
  const [first, ...others] = lines, off = (line: Element) => value(line, "disabled") !== undefined
  const isEmpty = !!first && ((value(first, "value") ?? words(first)).trim() === "" || off(first))
  const kept = (isEmpty ? others : lines).filter(line => !off(line) && text(line)), names = optionNames(kept.map(line => ({ value: value(line, "value"), text: text(line) })))
  const chosen = kept.find(line => value(line, "selected") !== undefined)
  return { options: kept.map((line, at) => ({ name: names[at]!, text: text(line) })), ...(isEmpty && { empty: text(first) }),
    notKept: [...(chosen && (isEmpty || chosen !== kept[0]) ? [`selected=${text(chosen)}`] : []), ...others.filter(line => off(line) && text(line)).map(line => `disabled=${text(line)}`),
      ...(all(tag).some(({ tagName }) => tagName === "optgroup") ? ["optgroup"] : [])] }
}

/** Words with which a visitor agrees to something, in the languages that most pastes have. */
const agrees = /(?<!\p{L})(?:i agree|agree to|agreed|consent|i accept|terms (?:of|and|&)|(?:our|the|event) terms|terms$|privacy|gdpr|j['’]accepte|accepter|consens|conditions (?:générales|d['’])|confidentialité|rgpd|stimme .*zu|zustimm|einverstanden|einwillig|datenschutz|agb(?!\p{L})|dsgvo|acepto|aceptar|consiento|términos|privacidad|accetto|accettare|acconsento|aceito|concordo|consinto|privacidade|lgpd|akkoord|toestemming|voorwaarden)/iu
/** Words with which the visitor, and no title or option, says yes. */
const agreesTo = /(?<!\p{L})(?:i (?:hereby )?(?:agree|accept|consent)|agree to|consent to|j['’]accepte|stimme .*zu|einverstanden|einwillig|acepto|consiento|accetto|acconsento|aceito|concordo|consinto|akkoord)/iu
/** Names that mean the same: `agree`, `gdpr_consent`, `acceptTerms`. */
const agreesName = /^(?:agree\w*|accept\w*|consent|terms|tos|privacy|gdpr|rgpd|dsgvo|lgpd|agb)$/
const marksOf: Readonly<Record<string, string>> = { a: "link", b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline", s: "strike", del: "strike" }

const classesOf = (tag: Element) => (value(tag, "class") ?? "").split(/\s+/).filter(Boolean)
const looks: readonly [RegExp, string][] = [[/^font-(?:semibold|bold|extrabold|black)$/, "bold"], [/^italic$/, "italic"], [/^underline$/, "underline"], [/^line-through$/, "strike"]]
const markOf = (tag: Element) => tag.tagName === "a" ? ["link"] : [...(marksOf[tag.tagName] ? [marksOf[tag.tagName]!] : []), ...looks.flatMap(([look, mark]) => classesOf(tag).some(name => look.test(name)) ? [mark] : [])]

/** The words of a consent as the editor stores them. A link keeps its words and gets no address, as every pasted link. */
function sentenceOf(nodes: readonly Node[], around: string[] = []): string {
  const parts: { type: string; text?: string; marks?: object[] }[] = []
  const visit = (node: Node, marks: string[]) => {
    if ("value" in node) {
      const text = node.value.replace(/\s+/g, " "), last = parts.at(-1), mine = text.replace(!last || last.type === "hardBreak" || last.text!.endsWith(" ") ? /^ / : /^$/, "")
      const one = { type: "text", text: mine, ...(marks.length && { marks: marks.map(type => type === "link" ? { type, attrs: { href: "" } } : { type }) }) }
      if (mine && last?.text && JSON.stringify(last.marks) === JSON.stringify(one.marks)) last.text += mine
      else if (mine) parts.push(one)
    } else if (isTag(node) && node.tagName === "br") {
      const last = parts.at(-1)
      if (last?.text) last.text = last.text.trimEnd()
      parts.push({ type: "hardBreak" })
    }
    else if (isTag(node) && !isHidden(node) && !/^(?:svg|input|textarea|select|script|style)$/.test(node.tagName)) inside(node).forEach(child => visit(child, [...new Set([...marks, ...markOf(node)])]))
  }
  nodes.forEach(node => visit(node, around))
  const last = parts.at(-1)
  if (last?.text) last.text = last.text.trimEnd()
  return parts.length ? JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: parts.filter(({ type, text }) => type !== "text" || text) }] }) : EMPTY_SENTENCE
}
/** The words of each link in such a sentence. A link of more than one style is one link. */
export function linksOf(sentence = EMPTY_SENTENCE): string[] {
  const parts = (JSON.parse(sentence) as { content: { content?: { text?: string; marks?: { type: string }[] }[] }[] }).content[0]?.content ?? []
  return parts.map(({ text = "", marks }) => marks?.some(({ type }) => type === "link") ? text : "\n").join("").split("\n").filter(text => text.trim())
}
/** Nobody sees it, at any width of the screen. */
const isHidden = (tag: Element) => value(tag, "hidden") !== undefined || hidesWords(classesOf(tag))
const seen = (node: Node): string => "value" in node ? node.value : isTag(node) && (isHidden(node) || /^(?:svg|textarea|select|script|style)$/.test(node.tagName)) ? "" : inside(node).map(seen).join("")
/** The part of a label with all its words: a visitor agrees to every one. So a tag is left out only when it stands round the same words. */
function sentencePart(label: Element): Element {
  if (inside(label).some(node => "value" in node && /\S/.test(node.value)) || label.tagName === "a") return label
  const parts = inside(label).filter((node): node is Element => isTag(node) && /\S/.test(seen(node)))
  return parts.length !== 1 || Object.hasOwn(marksOf, parts[0]!.tagName) ? label : sentencePart(parts[0]!)
}
const inLine = /^(?:a|abbr|b|bdi|bdo|button|cite|code|data|del|dfn|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)$/
/** The paste with each sentence of a consent as one text with line breaks, which is how a block keeps it. A part with a line of its own, or for some widths,
 * loses its tag, and blanks keep every offset and line. So does a part that nobody sees. `lost` names them, and each such part with a look of its own. */
export function withWholeSentences(code: string, inputs: readonly PastedInput[]): { code: string; lost: Lost[] } {
  const edits: { start: number; end: number; by: string; closes?: true }[] = [], lost: Lost[] = []
  for (const { said } of inputs) {
    if (!said) continue
    /** The freed tags since the last words: one of them gets the break. */
    let room: typeof edits = [], isWorded = false, breaks = false
    const walk = (host: Element) => {
      const own = classesOf(host), isRow = own.some(name => /^(?:inline-)?flex$/.test(name)), isColumn = own.includes("grid") || own.includes("flex-col")
      inside(host).forEach((node, i, nodes) => {
        if ("value" in node && /\S/.test(node.value)) {
          const free = isWorded && breaks ? room.find(({ start, end, by }) => end - start - by.length > 3) : undefined
          if (free) free.by = free.closes ? `${free.by}<br>` : `<br>${free.by}`
          ;[room, isWorded, breaks] = [[], true, false]
        } else if (isTag(node) && node.tagName === "br") breaks = false
        if (!isTag(node) || !/\S/.test(words(node))) return
        const isLine = isColumn || !inLine.test(node.tagName) || classesOf(node).some(name => /^(?:block|flex|grid|table|flow-root|list-item)$/.test(name))
        const before = nodes[i - 1], at = node.sourceCodeLocation
        if (at && isHidden(node)) {
          edits.push({ start: at.startOffset, end: at.endOffset, by: "" })
          return void lost.push({ key: "hidden-part", at: at.startOffset })
        }
        const isGlued = isRow && isTag(before) && /\S/.test(words(before))
        // A text of a block shows all its words at every width.
        const isResponsive = classesOf(node).some((name, _, all) => setsSight(name, all))
        if (!at?.startTag || node.tagName === "a" || !(isLine || isGlued || isResponsive)) return walk(node)
        const isBold = !!at.endTag && at.startTag.endOffset - at.startTag.startOffset > 3 && (/^(?:b|strong)$/.test(node.tagName) || markOf(node).includes("bold"))
        const free = ({ startOffset: start, endOffset: end }: { startOffset: number; endOffset: number }, by: string, closes?: true) => { const one = { start, end, by: isBold ? by : "", ...(closes && { closes }) }; edits.push(one); room.push(one) }
        if (isResponsive || classesOf(node).some(name => /^(?:text-|italic|tag-)/.test(name))) lost.push({ key: "text-format", at: at.startOffset })
        breaks ||= isLine
        free(at.startTag, "<b>")
        walk(node)
        breaks ||= isLine
        if (at.endTag) free(at.endTag, "</b>", true)
      })
    }
    walk(said)
  }
  return { lost, code: edits.sort((a, b) => b.start - a.start).reduce((text, { start, end, by }) => {
    const lines = text.slice(start, end).replace(/[^\r\n]/g, "")
    return text.slice(0, start) + by.padEnd(end - start - lines.length) + lines + text.slice(end)
  }, code) }
}
/** Words, a phone or a number that only a program reaches: a trap against spam. A box or a list may be drawn by other tags, so it stays. */
export function isOutOfReach(tag: Element): boolean {
  if (isButton(tag) || tag.tagName === "select") return false
  if (/^\s*-\s*\d/.test(value(tag, "tabindex") ?? "")) return true
  for (let host: D.Node | null = tag; isTag(host) && host.tagName !== "form"; host = host.parentNode) if (value(host, "aria-hidden")?.trim().toLowerCase() === "true") return true
  return false
}

const isHeading = (tag: Element) => [tag, ...all(tag)].some(({ tagName }) => /^h[1-6]$/.test(tagName))

const spoken = (name: string) => name.replace(/([a-z])([A-Z\d])/g, "$1 $2").replace(/^./, first => first.toUpperCase())

/** The form of the paste that a block can have: the one with the most inputs that a block knows. None: every form is left out. */
export function pastedForm(page: D.Node): PastedForm | undefined {
  const inputsOf = (form: Element) => all(form).filter(tag => inputKind(tag) && !isOutOfReach(tag))
  const tag = all(page).filter(({ tagName }) => tagName === "form").reduce<Element | undefined>((best, form) =>
    inputsOf(form).length > (best ? inputsOf(best).length : 0) ? form : best, undefined)
  if (!tag) return
  const tags = all(tag), every = tags.filter(one => /^(?:input|textarea|select)$/.test(one.tagName) && typeOf(one) !== "hidden" && !isSendInput(one))
  const labels = new Set<Element>(), used = new Set<string>()
  const byId = (id = "") => id ? all(page).find(one => value(one, "id") === id) : undefined
  /** The label of an input: with its id, around it, or the last one before it that names no other input. */
  const labelOf = (input: Element): Element | undefined => {
    const id = value(input, "id"), named = id && all(page).find(one => one.tagName === "label" && value(one, "for") === id)
    if (named) return named
    for (let host = input.parentNode; isTag(host) && host !== tag; host = host.parentNode) if (host.tagName === "label") return host
    const at = tags.indexOf(input), from = Math.max(-1, ...every.map(one => tags.indexOf(one)).filter(one => one < at))
    return tags.slice(from + 1, at).findLast(one => one.tagName === "label" && !byId(value(one, "for")) && !all(one).some(inner => every.includes(inner)))
  }
  const textAt = (id?: string) => id ? plain(id.split(/\s+/).map(one => byId(one)).map(one => one ? words(one) : "").join(" ")) : ""
  const helpAt = (id?: string) => { const described = byId(id); return described && !all(described).some(one => /^(?:a|img|input|textarea|select|button)$/.test(one.tagName)) ? firstWords(described) : "" }
  const isIn = (node: D.Node, host: Element): boolean => { const up = (node as Element).parentNode; return !!up && (up === host || isIn(up, host)) }

  /** The words of one button: its label, or what stands just after it. `from`: where they stand. */
  const wordsOf = (button: Element, around?: Element) => {
    const id = value(button, "id"), label = (id && all(page).find(one => one.tagName === "label" && value(one, "for") === id)) || around
    const next = button.parentNode ? inside(button.parentNode) : [], beside = next.slice(next.indexOf(button) + 1).find(node => isTag(node) ? /\S/.test(words(node)) || [node, ...all(node)].some(one => every.includes(one)) : "value" in node && /\S/.test(node.value))
    const isOwn = !label && !!beside && !(isTag(beside) && [beside, ...all(beside)].some(one => every.includes(one) || /^(?:a|button)$/.test(one.tagName)))
    return { label, from: label || (isOwn ? beside : undefined), text: (label && firstWords(label)) || (isOwn ? isTag(beside) ? firstWords(beside) : "value" in beside! ? plain(beside.value) : "" : "") }
  }
  /** The buttons or the boxes of one question, and what the paste says round them. */
  const groupOf = (radios: Element[]): Omit<PastedInput, "name"> & { given: string } => {
    const [first] = radios, hosts: Element[] = []
    for (let host = first!.parentNode; isTag(host); host = host === tag ? null : host.parentNode) if (radios.every(one => isIn(one, host as Element))) hosts.push(host)
    const named = hosts.filter(host => host !== tag && (host.tagName === "fieldset" || /^(?:radio)?group$/.test(value(host, "role") ?? "")))
    const own = radios.map(radio => {
      const { label, text } = wordsOf(radio, hosts.length ? all(hosts[0]!).find(one => one.tagName === "label" && isIn(radio, one)) : undefined)
      if (label) labels.add(label)
      return { radio, text: text || plain(value(radio, "aria-label") ?? "") || plain(value(radio, "value") ?? ""), hasLabel: !!text, inLabel: !!text && !!label }
    })
    const names = optionNames(own.map(({ radio, text }) => ({ value: value(radio, "value"), text })))
    // The question: what the group is named by, its <legend>, or the words before its first button that belong to no other input.
    const at = tags.indexOf(first!), from = Math.max(-1, ...every.map(one => tags.indexOf(one)).filter(one => one < at))
    const says = tags.slice(from + 1, at).filter(one => inside(one).some(node => "value" in node && /\S/.test(node.value)) && !isIn(first!, one) &&
      ![one, ...tags.filter(host => isIn(one, host))].some(host => /^(?:a|button|svg|style|script)$/.test(host.tagName) || labels.has(host) || (host.tagName === "label" && !!byId(value(host, "for")))))
    const near = hosts.filter(host => host !== tag).map(host => says.filter(one => isIn(one, host))).find(found => found.length)
    const question = named.map(host => byId(value(host, "aria-labelledby"))).find(Boolean) ?? named.map(host => all(host).find(one => one.tagName === "legend" && words(one).trim())).find(Boolean) ?? near?.[0] ?? says.at(-1)
    const label = (question && firstWords(question)) || named.map(host => plain(value(host, "aria-label") ?? "")).find(Boolean) || ""
    // A heading stays a title of the block, where its site owner looks for it.
    const isAsked = !!question && !!label && isIn(question, tag) && !isHeading(question)
    const help = named.map(host => helpAt(value(host, "aria-describedby"))).find(Boolean), several = !isRadio(first!)
    const has = (rule: string) => own.filter(({ radio }) => value(radio, rule) !== undefined), chosen = several ? has("checked") : has("checked").slice(0, 1)
    // The words of an option can sound like a consent. As an option, AI may translate them.
    const isUnsure = (words: string) => several && agrees.test(words)
    const unsure = [...(isUnsure(label) || nameParts(value(first!, "name") ?? "").some(part => several && agreesName.test(part)) ? [label || own[0]!.text] : []), ...own.filter(({ text, radio }) => isUnsure(text) || (several && hasLink(radio))).map(({ text }) => text)]
    // A browser asks for one button of several when one of them has `required`. Boxes with it are no part of a group (`apart`).
    const isRequired = !several && has("required").length > 0
    return { tag: first!, given: value(first!, "name") || label, label, hasLabel: isAsked, ...(isAsked && { question }), ...(help && { help }),
      options: own.map(({ radio, ...words }, i) => ({ name: names[i]!, tag: radio, ...words })),
      facts: { kind: several ? "multipleChoice" : "choice", ...(isRequired && { required: true }), options: names },
      ...(unsure.length && { unsure }),
      notKept: [...chosen.map(({ text }) => `checked=${text}`), ...has("disabled").map(({ text }) => `disabled=${text}`)] }
  }
  const hasLink = (box: Element) => { const { from } = wordsOf(box, aroundOf(box)); return isTag(from) && all(from).some(({ tagName }) => tagName === "a") }
  /** One box with its words. It is a consent when a visitor must tick it, or when it speaks of agreeing. */
  const boxOf = (box: Element): PastedInput => {
    const { label: own, from: beside, text } = wordsOf(box, aroundOf(box)), group = value(box, "name"), given = (group && apart.has(box) ? `${group}-${value(box, "value") ?? text}` : group) || value(box, "id") || ""
    if (own) labels.add(own)
    // Without a label, its words go on to the next input, button or line. In a tag with nothing else, they are all of it.
    const host = box.parentNode!, nodes = inside(host), after = own || !beside ? [] : nodes.slice(nodes.indexOf(beside)), stop = after.findIndex((node, i) => i && isTag(node) && (!inLine.test(node.tagName) || [node, ...all(node)].some(one => every.includes(one) || one.tagName === "button")))
    const run = after.slice(0, stop < 0 ? undefined : stop), isAlone = isTag(host) && host !== tag && run.length > 0 && nodes.every(node => run.includes(node) || !/\S/.test(words(node)) && (node === box || !isTag(node) || !all(node).some(one => every.includes(one))))
    const from = isAlone ? host : beside
    const name = nameFor(given || text, text, used)
    used.add(name)
    const { facts, notKept } = factsOf(box, "checkbox", given), help = helpAt(value(box, "aria-describedby")), said = run.length ? run.map(seen).join("") : from ? seen(from) : ""
    const isConsent = facts.required || agrees.test(said) || nameParts(given).some(part => agreesName.test(part)) || (own ? [own] : run).some(node => isTag(node) && [node, ...all(node)].some(({ tagName }) => tagName === "a"))
    const common = { name, tag: box, hasLabel: !!text, ...(text && own && { inLabel: true }), ...(help && { help }), notKept }
    const label = text || textAt(value(box, "aria-labelledby")) || plain(value(box, "aria-label") ?? "") || spoken(name)
    if (!isConsent) return { ...common, label, facts }
    const part = isTag(from) && (own || isAlone || !run.slice(1).some(node => /\S/.test(seen(node)))) ? sentencePart(from) : undefined
    return { ...common, ...(part && { said: part }), label: plain(part ? seen(part) : said) || label, facts: { ...facts, kind: "consent" },
      sentence: text ? part ? sentenceOf(inside(part), marksOf[part.tagName] ? [marksOf[part.tagName]!] : []) : sentenceOf(run) : JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: label }] }] }) }
  }
  /** The label round one button, when it holds no other input. */
  const aroundOf = (button: Element) => tags.findLast(one => one.tagName === "label" && isIn(button, one) && every.every(other => other === button || !isIn(other, one)))
  const radios = new Map<string | Element, Element[]>(), apart = new Set<Element>(), buttonsOf = inputsOf(tag).filter(isButton)
  /** Boxes with one name are one question. So are boxes without a name in a group of their own. */
  const groupKey = (button: Element): string | Element => {
    if (apart.has(button)) return button
    const name = value(button, "name"), isBox = !isRadio(button)
    if (name) return `${typeOf(button)} ${name}`
    const host = tags.findLast(one => (one.tagName === "fieldset" || (isBox ? /^group$/ : /^radiogroup$/).test(value(one, "role") ?? "")) && isIn(button, one))
    return host && (!isBox || every.every(one => !isIn(one, host) || (isButton(one) && !isRadio(one) && !value(one, "name")))) ? host : isBox ? button : tag
  }
  const gather = () => { radios.clear(); for (const button of buttonsOf) radios.set(groupKey(button), [...radios.get(groupKey(button)) ?? [], button]) }
  gather()
  // A browser asks for each box with `required` itself, whatever the other boxes with its name are. So each is a question of its own, as is one that says "I agree".
  const parted: PastedForm["apart"] = []
  for (const group of radios.values()) if (group.length > 1 && !isRadio(group[0]!)) {
    const { label: question } = groupOf(group), label = question || plain(spoken(nameParts(value(group[0]!, "name") ?? "").join(" ")))
    for (const box of group) { const { from } = wordsOf(box, aroundOf(box)); if (value(box, "required") !== undefined || agreesTo.test(from ? seen(from) : value(box, "aria-label") ?? "")) apart.add(box) }
    if (group.some(box => apart.has(box))) parted.push({ label, tag: group[0]! })
  }
  gather()
  const groupAt = (one: Element) => isButton(one) ? radios.get(groupKey(one))! : []
  const isOneBox = (one: Element) => isButton(one) && !isRadio(one) && groupAt(one).length === 1
  const isChoice = (count: number) => count >= OPTIONS.min && count <= OPTIONS.max
  const found = inputsOf(tag).filter(one => isOneBox(one) || (isButton(one) ? groupAt(one)[0] === one && isChoice(groupAt(one).length) : one.tagName !== "select" || isChoice(listOf(one).options.length)))
  const inputs = found.slice(0, MAX_INPUTS).map((input): PastedInput => {
    if (isOneBox(input)) return boxOf(input)
    if (isButton(input)) {
      const { given, label, ...group } = groupOf(groupAt(input)), name = nameFor(given, label, used)
      used.add(name)
      return { ...group, name, label: label || spoken(name) }
    }
    const own = labelOf(input), list = input.tagName === "select" ? listOf(input) : undefined, placeholder = list ? list.empty ?? "" : typeOf(input) === "date" ? "" : plain(value(input, "placeholder") ?? "")
    if (own) labels.add(own)
    const given = value(input, "name") || value(input, "id") || (own && firstWords(own)) || value(input, "aria-label") || placeholder
    const name = nameFor(given ?? "", (own && firstWords(own)) || "", used)
    used.add(name)
    const label = (own && firstWords(own)) || textAt(value(input, "aria-labelledby")) || plain(value(input, "aria-label") ?? "") || plain(value(input, "title") ?? "") || placeholder || spoken(name)
    const help = helpAt(value(input, "aria-describedby")), { facts, notKept } = factsOf(input, inputKind(input)!, given ?? "")
    return { name, tag: input, label, hasLabel: !!own && !!firstWords(own), ...(help && { help }), ...(placeholder && { placeholder }),
      facts: list ? { ...facts, kind: "choice", options: list.options.map(one => one.name), ...(list.empty !== undefined && { empty: true }) } : facts,
      notKept: [...notKept, ...list?.notKept ?? []], ...(list && { options: list.options }) }
  })
  // What a script of the old page asks of a part of the form, or of the input that a label names: an answer to one of its inputs, and of its boxes and buttons when it has some. Each one is named,
  // unless the block asks for the same: each question there stands in this part with all its buttons, and must be answered. One on the whole form is no rule of a part.
  const questionOf = (one: Element) => inputs.find(({ tag: first, options }) => first === one || options?.some(option => option.tag === one))
  const asked = inputsOfForm({ inputs }), rules = tags.flatMap((host): PastedForm["rules"] => {
    const notKept = groupRules(host)
    if (!notKept.length) return []
    const held = every.filter(one => one === host || isIn(one, host) || [labelOf(one)].some(label => label && (label === host || isIn(host, label)))), boxes = held.filter(isButton), meant = boxes.length ? boxes : held
    if (meant.length && meant.every(one => { const question = questionOf(one); return question && asked[question.name]!.required && (question.options ?? []).every(option => !option.tag || held.includes(option.tag)) })) return []
    const [first] = meant, label = (meant.length > 1 && groupOf(meant).label) || (first ? questionOf(first)?.label || inputLabel(tag, first) : firstWords(host) || host.tagName)
    return [{ label, tag: host, notKept }]
  })
  const buttons = tags.filter(one => one.tagName === "button"), sending = buttons.filter(one => /^(?:submit)?$/.test(typeOf(one)))
  // A page whose script sends the form often has one plain button.
  const sends = new Set(sending.length || tags.some(isSendInput) ? sending : buttons.filter(one => typeOf(one) !== "reset").slice(-1))
  return { tag, inputs, sends, labels, apart: parted, rules, controls: new Map(inputs.flatMap(({ name, tag, options }) => isButton(tag) && options ? options.map(option => [option.tag!, name] as const) : [[tag, name] as const])) }
}

/** What a site owner reads of an input that does not stay: its label, or else its own words. */
export function inputLabel(form: Element, input: Element): string {
  const id = value(input, "id"), label = all(form).find(tag => tag.tagName === "label" && ((id && value(tag, "for") === id) || all(tag).includes(input)))
  return (label && firstWords(label)) || ["aria-label", "placeholder", "value", "name"].map(name => plain(value(input, name) ?? "")).find(Boolean) || input.tagName
}

/** `inputs` for the code of the block. The only email is always asked for: an answer and the search by email need it. */
export function inputsOfForm({ inputs }: Pick<PastedForm, "inputs">): FormInputs {
  const emails = inputs.filter(({ facts }) => facts.kind === "email")
  return Object.fromEntries(inputs.map(({ name, facts }) => [name, emails.length === 1 && facts.kind === "email" ? { ...facts, required: true } : facts]))
}

/** In a form that nobody could send, the one link that leads nowhere and stands outside a sentence: on its old page a script sends the form with it.
 * Not where a button outside the form names it with `form` and sends it. */
export function sendLink(form: PastedForm): Element | undefined {
  const tags = all(form.tag)
  if (form.sends.size || tags.some(isSendInput) || isSentByEnter(inputsOfForm(form))) return
  const id = value(form.tag, "id")
  let page: D.Node = form.tag
  while ("parentNode" in page && page.parentNode) page = page.parentNode
  if (id && all(page).some(one => value(one, "form") === id && (isSendInput(one) || (one.tagName === "button" && typeOf(one) !== "reset")))) return
  const links = tags.filter(tag => tag.tagName === "a" && words(tag).trim() && /^\s*(?:#|javascript:.*)?\s*$/i.test(value(tag, "href") ?? "") &&
    !inside(tag.parentNode!).some(node => "value" in node && node.value.trim()))
  return links.length === 1 ? links[0] : undefined
}
