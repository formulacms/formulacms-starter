import * as z from "zod"
import { getConvexSize, v, type Infer } from "convex/values"
import { isDay, isTick, TICKED, type FormQuestion } from "@/convex/lib/blocks/formInputs"
import { formatSiteDate } from "@/lib/i18n/site-date"

/**
 * The one check of what a visitor sends. The browser uses it to help at once; the Convex mutation uses it again before it
 * stores, and that result decides. No React and no words here.
 */

/** Convex stores at most 1 MiB in one record. */
const MAX_ANSWERS_SIZE = 500_000
/** A field that no visitor sees. A program that fills it in gets "sent", and nothing is stored. */
export const TRAP = "x_f7k2"
/** What the form itself sends beside the answers. No input can have a name with a "_". */
export const OWN_FIELDS = { form: "_form", page: "_page", menu: "_menu", block: "_block", locale: "_locale", marks: "_marks", key: "_key" } as const

export const answerProblemValidator = v.union(
  v.literal("required"), v.literal("tooShort"), v.literal("tooLong"), v.literal("email"), v.literal("phone"),
  v.literal("number"), v.literal("whole"), v.literal("tooSmall"), v.literal("tooBig"),
  v.literal("date"), v.literal("tooEarly"), v.literal("notToday"), v.literal("tooLate"), v.literal("choice"), v.literal("tooMany"),
  /** The question is not the one that the visitor saw. */
  v.literal("changed")
)
export type AnswerProblem = Infer<typeof answerProblemValidator>
export type AnswerProblems = Record<string, AnswerProblem>

/** Why a form was not stored. `problems`: what is wrong with one answer, by the name of its question. */
export const formRefusalValidator = v.union(
  v.object({ kind: v.literal("answers"), problems: v.record(v.string(), answerProblemValidator) }),
  v.object({ kind: v.literal("updated"), problems: v.record(v.string(), answerProblemValidator) }),
  v.object({ kind: v.literal("throttled"), retryAfter: v.number() }),
  v.object({ kind: v.union(v.literal("empty"), v.literal("tooLarge"), v.literal("unavailable")) })
)
type StoreRefusal = Infer<typeof formRefusalValidator>
/** "network": the call itself failed, so only the site or the browser can say it. */
export type FormRefusal = StoreRefusal | { kind: "network" }
export type FormState =
  | { status: "idle" }
  | { status: "sent" }
  /** `marks`: which questions the visitor saw. */
  | { status: "refused"; refusal: FormRefusal; values: Record<string, readonly string[]>; marks: string }

export const problemsOf = (refusal: FormRefusal | null | undefined): AnswerProblems =>
  refusal && "problems" in refusal ? refusal.problems : {}

/**
 * One answer as it is stored: with the words that the visitor saw, so it stays readable when the question is gone.
 * A number is "1234.5" and a date is "2027-03-01", whatever the language. Of a choice, `value` is the option of the code and `text` its words.
 * The label of a consent is its sentence, as it stood on the published page.
 */
export const formLineValidator = v.union(
  v.object({
    name: v.string(),
    label: v.string(),
    kind: v.union(v.literal("text"), v.literal("longText"), v.literal("email"), v.literal("phone"), v.literal("number"), v.literal("date")),
    value: v.string(),
  }),
  v.object({ name: v.string(), label: v.string(), kind: v.literal("choice"), value: v.string(), text: v.string() }),
  v.object({ name: v.string(), label: v.string(), kind: v.literal("multipleChoice"), values: v.array(v.object({ value: v.string(), text: v.string() })) }),
  v.object({ name: v.string(), label: v.string(), kind: v.union(v.literal("checkbox"), v.literal("consent")), checked: v.boolean() })
)
export type FormLine = Infer<typeof formLineValidator>
/** What came for each question. Only a multiple choice has more than one value. */
export type FormAnswers = ReadonlyMap<string, readonly string[]>

/** What is stored of an answer. A browser sends each new line of a long text as two signs, and counts it as one. */
export function cleanAnswer(kind: FormQuestion["kind"], value: string): string {
  const text = value.replace(/\r\n?/g, "\n").trim()
  if (kind === "longText") return text
  // "007.50" is "7.5". What is no number stays as it is, and is refused.
  if (kind === "number" && NUMBER.test(text)) return text.replace(/^([+-]?)0+(?=\d)/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "").replace(/^\+|^-(?=0$)/, "")
  return text.replace(/\s*\n\s*/g, " ")
}
const NUMBER = /^[+-]?\d+(?:\.\d+)?$/

const email = z.email()
function problemOf(question: FormQuestion, given: readonly string[], today?: string): AnswerProblem | undefined {
  const { kind, required, minLength, maxLength } = question, value = cleanAnswer(kind, given[0] ?? "")
  if (kind === "multipleChoice") {
    if (!given.length) return required ? "required" : undefined
    if (new Set(given).size < given.length || !given.every((one) => question.choices?.some((choice) => choice.value === one))) return "choice"
    return given.length > (question.most ?? Infinity) ? "tooMany" : undefined
  }
  if (!value) return required ? "required" : undefined
  if (kind === "email" && (value.length > maxLength || !email.safeParse(value).success)) return "email"
  if (kind === "phone") return value.length > maxLength || (value.match(/\p{Nd}/gu) ?? []).length < 5 ? "phone" : undefined
  if (isTick(kind)) return value === TICKED ? undefined : "choice"
  if (kind === "choice") return question.choices?.some((choice) => choice.value === value) ? undefined : "choice"
  if (kind === "number") {
    // A computer keeps 15 digits of a number exactly.
    if (!NUMBER.test(value) || value.replace(/\D/g, "").length > 15) return "number"
    if (question.whole && value.includes(".")) return "whole"
    return Number(value) < (question.min ?? -Infinity) ? "tooSmall" : Number(value) > (question.max ?? Infinity) ? "tooBig" : undefined
  }
  if (kind === "date") {
    if (!isDay(value)) return "date"
    const earliest = question.earliest === "today" ? today : question.earliest
    if (earliest && value < earliest) return question.earliest === "today" ? "notToday" : "tooEarly"
    return question.latest && value > question.latest ? "tooLate" : undefined
  }
  return minLength && value.length < minLength ? "tooShort" : value.length > maxLength ? "tooLong" : undefined
}

/** Checks the answers of one form. Without a `refusal`, `lines` is what is stored: each question that was asked, also one left empty.
 * `today`: the day on the clock of the site. Only the server knows it for sure, so the browser leaves it out and checks no "today". */
export function checkAnswers(
  questions: readonly FormQuestion[],
  answers: FormAnswers,
  today?: string
): { lines: FormLine[]; refusal?: StoreRefusal } {
  const lines = questions.map(({ name, label, kind, choices = [] }): FormLine => {
    const given = answers.get(name) ?? [], value = cleanAnswer(kind, given[0] ?? "")
    if (isTick(kind)) return { name, label, kind, checked: value === TICKED }
    if (kind === "multipleChoice") return { name, label, kind, values: choices.filter((choice) => given.includes(choice.value)) }
    return kind === "choice" ? { name, label, kind, value, text: choices.find((choice) => choice.value === value)?.text ?? "" } : { name, label, kind, value }
  })
  const problems = Object.fromEntries(questions.flatMap((question) => {
    const problem = problemOf(question, answers.get(question.name) ?? [], today)
    return problem ? [[question.name, problem]] : []
  }))
  if (Object.keys(problems).length) return { lines, refusal: { kind: "answers", problems } }
  if (!lines.some(isAnswered)) return { lines, refusal: { kind: "empty" } }
  return getConvexSize(lines) > MAX_ANSWERS_SIZE ? { lines, refusal: { kind: "tooLarge" } } : { lines }
}

export const isAnswered = (line: FormLine) => "checked" in line ? line.checked : "values" in line ? line.values.length > 0 : line.value !== ""

export const numberText = (value: number, locale: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 15 }).format(value)
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
const optionWords = ({ value, text }: { value: string; text: string }) => plain(text) === plain(value) ? text : `${text} (${value})`

/** One answer in the language of the one who reads it. A choice also shows its fixed value, when its words say something else.
 * Of a multiple choice, each one has a line. Without an answer it is empty; a box always has one. */
export function answerText(line: FormLine, locale: string, words: { yes: string; no: string; given: string; notGiven: string }): string {
  if ("checked" in line) return line.kind === "consent" ? (line.checked ? words.given : words.notGiven) : line.checked ? words.yes : words.no
  if ("values" in line) return line.values.map(optionWords).join("\n")
  const { kind, value } = line
  if (kind === "date") return formatSiteDate(value, { locale }) || value
  if (kind === "number" && value) return numberText(Number(value), locale)
  return kind === "choice" && value ? optionWords(line) : value
}

/** Whether a stored entry holds these answers. Its own lines say what was asked then. */
export const holdsAnswers = (lines: readonly FormLine[], answers: FormAnswers) =>
  lines.every((line) => {
    const given = answers.get(line.name) ?? []
    if ("checked" in line) return line.checked === (given[0] === TICKED)
    return "values" in line ? given.length === line.values.length && line.values.every(({ value }) => given.includes(value)) : cleanAnswer(line.kind, given[0] ?? "") === line.value
  }) && [...answers].every(([name, given]) => !given.some((value) => value.trim()) || lines.some((line) => line.name === name))

/** The marks of all questions in one hidden input, and back. */
export const writeMarks = (questions: readonly FormQuestion[]) => questions.map(({ name, mark }) => `${name}:${mark}`).join(" ")
export const readMarks = (marks: string) => new Map(marks.split(" ").flatMap((one) => {
  const [name, mark] = one.split(":")
  return name && mark ? [[name, mark] as const] : []
}))

/** The answers in the data of a form. The own fields of FormulaCMS, React and Next.js have a "_" or a "$" in their name, and no input can. */
export const isAnswerName = (name: string) => !/[_$]/.test(name)
export function answersIn(data: FormData): Map<string, string[]> {
  const answers = new Map<string, string[]>()
  for (const [name, value] of data) if (isAnswerName(name) && typeof value === "string") answers.set(name, [...answers.get(name) ?? [], value])
  return answers
}
