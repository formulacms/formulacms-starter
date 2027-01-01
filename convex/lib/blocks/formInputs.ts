import { richText, text } from "./primitives"
import { richTextToPlainText } from "../richtext/pmText"

/**
 * The inputs of a form, as the code of its block names them (`inputs` in descriptor.ts). This is the only list:
 * the drawing of each input, its texts on the page and the check of what a visitor sends all read it.
 */
export type FormInput = {
  readonly required?: boolean
  /** What the browser of a visitor may fill in: https://developer.mozilla.org/docs/Web/HTML/Attributes/autocomplete */
  readonly autocomplete?: string
} & (
  | { readonly kind: "text" | "longText" } & Lengths
  /** `sender`: with more than one email, the address that an answer goes to. The only email needs no mark. */
  | { readonly kind: "email"; readonly sender?: "email" } & Lengths
  /** At least 5 digits. Spaces, brackets and an extension are right. */
  | { readonly kind: "phone" }
  /** `whole`: no fraction. */
  | { readonly kind: "number"; readonly whole?: boolean; readonly min?: number; readonly max?: number }
  /** Days as "2027-03-01". "today" is the day in the time zone of the site when the answer arrives. */
  | { readonly kind: "date"; readonly earliest?: string; readonly latest?: string }
  /** One answer out of `options`: a list to open, or buttons to choose from. These values are the same in every language, and the page has
   * the words of each. `empty`: the list starts with a line that is no answer, with the placeholder as its words. */
  | { readonly kind: "choice"; readonly options: readonly string[]; readonly empty?: boolean }
  /** One box. `required`: a visitor must tick it. */
  | { readonly kind: "checkbox" }
  /** Any number of `options`, each with a box. `most`: no more than these. `required`: at least one. */
  | { readonly kind: "multipleChoice"; readonly options: readonly string[]; readonly most?: number }
  /** One box at a sentence that a visitor agrees to. AI never writes or translates the sentence, and the box is always empty at first. */
  | { readonly kind: "consent" }
)
type Lengths = { readonly minLength?: number; readonly maxLength?: number }
export type FormInputs = Readonly<Record<string, FormInput>>

/** `usual`: the longest text when the block sets none. `most`: what a block may set; the other kinds have rules of their own. */
export const INPUT_LENGTHS = {
  text: { usual: 200, most: 1_000 },
  longText: { usual: 5_000, most: 20_000 },
  email: { usual: 254, most: 254 },
  phone: { usual: 40 },
  number: { usual: 40 },
  date: { usual: 10 },
  choice: { usual: 40 },
  checkbox: { usual: 3 },
  multipleChoice: { usual: 40 },
  consent: { usual: 3 },
} as const satisfies Record<FormInput["kind"], { usual: number; most?: number }>
const RULES: Record<FormInput["kind"], readonly string[]> = {
  text: ["minLength", "maxLength"], longText: ["minLength", "maxLength"], email: ["minLength", "maxLength", "sender"],
  phone: [], number: ["whole", "min", "max"], date: ["earliest", "latest"], choice: ["options", "empty"],
  checkbox: [], multipleChoice: ["options", "most"], consent: [],
}
export const MAX_INPUTS = 50
/** The fewest and the most options of a choice. */
export const OPTIONS = { min: 2, max: 100 }
/** What a ticked box sends. */
export const TICKED = "yes"
export const isTick = (kind: FormInput["kind"]): kind is "checkbox" | "consent" => kind === "checkbox" || kind === "consent"
/** The options of a choice or of a multiple choice. */
export const optionsOf = (input: FormInput | undefined): readonly string[] => input && "options" in input ? input.options : []

export const maxLengthOf = (input: FormInput) => ("maxLength" in input ? input.maxLength : undefined) ?? INPUT_LENGTHS[input.kind].usual

/** The address that an answer goes to: the only email of the form, or the one that is marked. With two and no mark nothing is guessed. */
export function senderOf(inputs: FormInputs): string | undefined {
  const emails = Object.entries(inputs).filter(([, { kind }]) => kind === "email")
  return (emails.length === 1 ? emails[0] : emails.find(([, input]) => input.kind === "email" && input.sender))?.[0]
}

/** Whether Enter sends this form when it has no button. A browser does that for a form with exactly one input of one line:
 * https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission */
export const isSentByEnter = (inputs: FormInputs) => Object.values(inputs).filter(({ kind }) => !["longText", "choice", "checkbox", "multipleChoice", "consent"].includes(kind)).length === 1

/** One question as a visitor sees it on a page. `mark` changes with its words and its rules, and it is the same for every visitor. */
export type FormQuestion = {
  name: string
  kind: FormInput["kind"]
  required: boolean
  minLength?: number
  maxLength: number
  /** Of a number. */
  whole?: boolean
  min?: number
  max?: number
  /** Of a date. */
  earliest?: string
  latest?: string
  /** Of a choice or a multiple choice: what a visitor can choose on this page, with the words that stand there. */
  choices?: { value: string; text: string }[]
  /** Of a multiple choice: how many at most. */
  most?: number
  /** Of a consent: its sentence, without the links in it. */
  label: string
  mark: string
}

/** The questions of a form on one page. An input without a label in this language is not drawn, so it is not asked. */
export function questionsOf(inputs: FormInputs, texts: Readonly<Record<string, unknown>>): FormQuestion[] {
  const textOf = (name: string) => { const text = texts[name]; return typeof text === "string" && text.trim() ? text : "" }
  return Object.entries(inputs).flatMap(([name, input]) => {
    const [given, help, placeholder] = INPUT_TEXTS.map((end) => textOf(name + end)) as [string, string, string]
    // The mark of a consent is made from the stored sentence, so another address of a link in it counts as a change too.
    const label = input.kind === "consent" ? richTextToPlainText(given) : given
    const { kind, required = false, minLength } = input as FormInput & Lengths, maxLength = maxLengthOf(input)
    const own = input.kind === "number" ? { whole: input.whole, min: input.min, max: input.max }
      : input.kind === "date" ? { earliest: input.earliest, latest: input.latest }
      : input.kind === "choice" || input.kind === "multipleChoice" ? {
        choices: input.options.flatMap((value) => { const text = textOf(optionText(name, value)); return text ? [{ value, text }] : [] }),
        ...(input.kind === "multipleChoice" && { most: input.most }) }
      : undefined
    return label ? [{ name, kind, required, minLength, maxLength, ...own, label,
      mark: markOf(JSON.stringify([given, help, placeholder, kind, required, minLength ?? 0, maxLength, ...(own ? [own] : [])])) }] : []
  })
}

/** A short mark of a text (cyrb53). It only tells an old page from a new one and protects nothing. */
export function markOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761)
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/** Names that a form or an object of the browser has itself. */
const RESERVED = ["action", "constructor", "elements", "method", "reset", "submit", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString"]
export const isInputName = (name: string) => /^[a-z][A-Za-z0-9]{0,39}$/.test(name) && !RESERVED.includes(name)
export const isFormId = (id: unknown): id is string => typeof id === "string" && /^[a-z][a-z0-9-]{2,39}$/.test(id)
/** An identifier for a new form. It never changes again, because the answers of the visitors stand under it. */
export const newFormId = () => `form-${Array.from({ length: 12 }, () => Math.floor(Math.random() * 36).toString(36)).join("")}`

/** The texts that each input has on a page, by the end of their name. */
export const INPUT_TEXTS = ["Label", "Help", "Placeholder"] as const
type InputText = (typeof INPUT_TEXTS)[number]
const label = () => text()
const more = () => text().optional()
const sentence = () => richText({ contract: "inline", smallEditor: true, consent: true })
const NO_PLACEHOLDER = ["date", "checkbox", "multipleChoice", "consent"] as const
/** A browser shows no placeholder in a date or at a box, and a choice has one only as the first line of its list. */
type Shows<Input, End extends InputText> = End extends "Placeholder"
  ? Input extends { kind: (typeof NO_PLACEHOLDER)[number] } ? never : Input extends { kind: "choice" } ? Input extends { empty: true } ? End : never : End
  : End
type InputTexts<I extends FormInputs> = {
  [Name in keyof I & string as `${Name}Label`]: I[Name] extends { kind: "consent" } ? ReturnType<typeof sentence> : ReturnType<typeof label>
} & {
  [Name in keyof I & string as `${Name}${Shows<I[Name], "Help" | "Placeholder">}`]: ReturnType<typeof more>
} & {
  [Key in { [Name in keyof I & string]: I[Name] extends { options: readonly (infer O extends string)[] } ? `${Name}Option${Capitalize<O>}` : never }[keyof I & string]]: ReturnType<typeof label>
}

/** The name of the text that holds the words of one option: `ticketOptionVip`. */
export const optionText = (input: string, option: string) => `${input}Option${option[0]!.toUpperCase()}${option.slice(1)}`
/** The names of the texts of one input. */
export const textsOfInput = (name: string, input: FormInput) => [
  ...INPUT_TEXTS.filter((end) => end !== "Placeholder" || (input.kind === "choice" ? input.empty === true : !(NO_PLACEHOLDER as readonly string[]).includes(input.kind))).map((end) => name + end),
  ...optionsOf(input).map((option) => optionText(name, option)),
]
/** Whether a text is the sentence of a consent. */
export const isConsentLabel = (input: FormInput, name: string, text: string) => input.kind === "consent" && text === `${name}Label`
const isMore = (input: string, name: string) => name === `${input}Help` || name === `${input}Placeholder`

/** The label, the help and the placeholder of each input, and the words of each option, as ordinary texts of the page: `emailLabel`,
 * `emailHelp`, `emailPlaceholder`, `ticketOptionVip`. The label of a consent is its sentence, which can hold links. */
export function inputTexts<const I extends FormInputs>(inputs: I): InputTexts<I> {
  return Object.fromEntries(Object.entries(inputs).flatMap(([name, input]) =>
    textsOfInput(name, input).map((key) => [key, isMore(name, key) ? more() : input.kind === "consent" ? sentence() : label()]))) as unknown as InputTexts<I>
}

/** Whether a text of `primary` is the help or the placeholder of an input. Both may stay empty: an input without them is no fault. */
export const isOptionalInputText = (inputs: FormInputs | undefined, name: string) => Object.keys(inputs ?? {}).some(input => isMore(input, name))

/** Whether a text is a day that exists, as a browser sends it: "2027-03-01". */
export function isDay(text: unknown): text is string {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\d$/.test(text)) return false
  const day = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text)
}
/** An option stands in the name of a text and in what is stored: letters, numbers and "_". */
export const isOption = (option: unknown): option is string => typeof option === "string" && /^[a-z0-9][A-Za-z0-9_]{0,39}$/.test(option)

/** What is wrong with `inputs`, one plain line each. */
export function inputProblems(inputs: unknown): string[] {
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) return ["inputs must name each input of the form, such as { email: { kind: \"email\", required: true } }."]
  const entries = Object.entries(inputs as Record<string, unknown>), problems: string[] = []
  if (!entries.length || entries.length > MAX_INPUTS) problems.push(`a form has 1 to ${MAX_INPUTS} inputs, and this one has ${entries.length}.`)
  const senders: string[] = []
  for (const [name, given] of entries) {
    const say = (what: string) => problems.push(`"${name}" ${what}`)
    if (!isInputName(name)) say("cannot be the name of an input; use letters and numbers, starting with a small letter, such as \"firstName\".")
    const input = (given ?? {}) as Record<string, unknown>, kind = input.kind as FormInput["kind"]
    if (!Object.hasOwn(INPUT_LENGTHS, String(kind))) { say(`has an unknown kind; use ${Object.keys(INPUT_LENGTHS).map(one => `"${one}"`).join(", ")}.`); continue }
    const other = Object.keys(input).filter(key => !["kind", "required", "autocomplete", ...RULES[kind]].includes(key))
    if (other.length) say(`has an unknown rule: ${other.join(", ")}.`)
    if (input.required !== undefined && typeof input.required !== "boolean") say("needs true or false for required.")
    if (input.autocomplete !== undefined && !(typeof input.autocomplete === "string" && /^[a-z][a-z0-9 -]*$/.test(input.autocomplete))) say("needs a word of HTML for autocomplete, such as \"email\".")
    if (kind === "number") {
      if (input.whole !== undefined && typeof input.whole !== "boolean") say("needs true or false for whole.")
      if (![input.min, input.max].every(one => one === undefined || Number.isFinite(one))) say("needs numbers for min and max.")
      else if (Number(input.min ?? -Infinity) > Number(input.max ?? Infinity)) say("has a min above its max.")
    }
    if (kind === "date") {
      if (!(input.earliest === undefined || input.earliest === "today" || isDay(input.earliest)) || !(input.latest === undefined || isDay(input.latest)))
        say("needs days such as \"2027-03-01\" for earliest and latest; earliest may also be \"today\".")
      else if (input.earliest !== "today" && input.earliest && input.latest && input.earliest > input.latest) say("has an earliest day after its latest.")
    }
    if (kind === "choice" || kind === "multipleChoice") {
      const options = Array.isArray(input.options) ? input.options as unknown[] : []
      if (options.length < OPTIONS.min || options.length > OPTIONS.max) say(`needs ${OPTIONS.min} to ${OPTIONS.max} options, such as options: ["small", "large"].`)
      else if (!options.every(isOption)) say("has an option with other signs than letters, numbers and \"_\", or one that starts with a capital.")
      else if (new Set(options.map(one => optionText(name, one as string))).size < options.length) say("has the same option twice.")
      if (input.empty !== undefined && typeof input.empty !== "boolean") say("needs true or false for empty.")
      if (input.most !== undefined && !(Number.isInteger(input.most) && Number(input.most) > 0 && Number(input.most) <= options.length)) say(`needs a whole number from 1 to ${options.length} for most.`)
    }
    if (!RULES[kind].includes("maxLength")) continue
    const { most } = INPUT_LENGTHS[kind as "text"], isLength = (value: unknown) => value === undefined || (Number.isInteger(value) && Number(value) > 0 && Number(value) <= most)
    if (![input.minLength, input.maxLength].every(isLength)) say(`needs whole numbers from 1 to ${most} for minLength and maxLength.`)
    else if (Number(input.minLength ?? 1) > maxLengthOf(input as FormInput)) say("has a minLength above its maxLength.")
    if (input.sender === undefined) continue
    senders.push(name)
    if (input.sender !== "email") say("needs sender: \"email\".")
  }
  const names = problems.length ? [] : Object.entries(inputs as FormInputs).flatMap(([name, input]) => textsOfInput(name, input))
  const twice = names.find((name, at) => names.indexOf(name) < at)
  if (twice) problems.push(`two inputs would share the text "${twice}"; give one of them another name.`)
  if (senders.length > 1) problems.push(`only one input can be the sender: ${senders.join(", ")}.`)
  return problems
}
