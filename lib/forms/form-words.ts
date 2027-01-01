import { isTick, type FormQuestion } from "@/convex/lib/blocks/formInputs"
import { formatSiteDate } from "@/lib/i18n/site-date"
import { numberText, type AnswerProblem, type FormRefusal } from "./answers"

type Counted = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }

/** What a visitor reads of a form with its own inputs. The site owner can change each one in `site/text`, group `form`. */
export type FormWords = {
  sent: string
  sending: string
  required: string
  tooShort: Counted
  tooLong: Counted
  email: string
  phone: string
  number: string
  whole: string
  /** With the lowest or the highest number, and the first or the last day, in the language of the page. */
  tooSmall: string
  tooBig: string
  date: string
  tooEarly: string
  /** Before the day of today, on the clock of the site. */
  notToday: string
  tooLate: string
  choice: string
  /** At a box that must be ticked. */
  tick: string
  /** At a question with several boxes: without a tick, with one that the site does not know, and with too many. */
  atLeastOne: string
  options: string
  tooMany: Counted
  /** At a question that changed while the visitor was writing, and above its form. */
  changed: string
  /** At a consent whose sentence changed. Its box is empty again. */
  consentChanged: string
  updated: string
  empty: string
  tooLarge: string
  unavailable: string
  throttled: Counted
  network: string
}

function counted(text: Counted, count: number, locale: string, name: "count" | "minutes"): string {
  let rule: Intl.LDMLPluralRule = "other"
  // The language of a page comes from the settings; an unknown one reads the general form.
  try { rule = new Intl.PluralRules(locale).select(count) } catch {}
  return (text[rule] ?? text.other).replaceAll(`{${name}}`, String(count))
}

export function problemText(problem: AnswerProblem, question: FormQuestion, words: FormWords, locale: string): string {
  if (problem === "tooShort") return counted(words.tooShort, question.minLength ?? 1, locale, "count")
  if (problem === "tooLong") return counted(words.tooLong, question.maxLength, locale, "count")
  if (problem === "tooMany") return counted(words.tooMany, question.most ?? 1, locale, "count")
  const { kind } = question
  if (problem === "required" && isTick(kind)) return words.tick
  if (kind === "multipleChoice" && problem !== "changed") return problem === "choice" ? words.options : words.atLeastOne
  if (kind === "consent" && problem === "changed") return words.consentChanged
  const number = (value = 0) => numberText(value, locale)
  if (problem === "tooSmall") return words.tooSmall.replaceAll("{number}", () => number(question.min))
  if (problem === "tooBig") return words.tooBig.replaceAll("{number}", () => number(question.max))
  if (problem === "tooEarly") return words.tooEarly.replaceAll("{date}", () => formatSiteDate(question.earliest, { locale }))
  if (problem === "tooLate") return words.tooLate.replaceAll("{date}", () => formatSiteDate(question.latest, { locale }))
  return words[problem]
}

/** The sentence above the form. Wrong answers have theirs at the input. */
export function refusalText(refusal: FormRefusal, words: FormWords, locale: string): string | undefined {
  if (refusal.kind === "answers") return undefined
  return refusal.kind === "throttled"
    ? counted(words.throttled, Math.max(1, Math.ceil(refusal.retryAfter / 60_000)), locale, "minutes")
    : words[refusal.kind]
}
