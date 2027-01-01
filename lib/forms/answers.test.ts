import { describe, expect, test } from "vitest"
import { questionsOf, senderOf, type FormInputs } from "@/convex/lib/blocks/formInputs"
import { fixtureTicks, sentenceOf } from "@/test-utils/fixture-blocks"
import { answersIn, answerText, checkAnswers, holdsAnswers, isAnswered, readMarks, writeMarks } from "./answers"

const inputs = {
  name: { kind: "text", required: true, maxLength: 10 },
  email: { kind: "email" },
  message: { kind: "longText", minLength: 5, maxLength: 12 },
} as const satisfies FormInputs
const texts = { nameLabel: "Your name", emailLabel: "Email", messageLabel: "Message", messageHelp: "A few words" }
/** Of a multiple choice, each value comes on its own. */
const sent = (answers: Record<string, string | string[]>) => new Map(Object.entries(answers).map(([name, value]) => [name, [value].flat()]))
const check = (answers: Record<string, string | string[]>, of: FormInputs = inputs, words: Record<string, string> = texts) =>
  checkAnswers(questionsOf(of, words), sent(answers))
const SAID = { yes: "Yes", no: "No", given: "Agreed", notGiven: "Not agreed" }
const optional = { name: { kind: "text" }, message: { kind: "longText", maxLength: 20_000 } } as const satisfies FormInputs

describe("what a visitor sends", () => {
  test("is kept with the words of the page, also a question that was left empty", () => {
    expect(check({ name: "  Ada ", message: "Hello" })).toEqual({ lines: [
      { name: "name", label: "Your name", kind: "text", value: "Ada" },
      { name: "email", label: "Email", kind: "email", value: "" },
      { name: "message", label: "Message", kind: "longText", value: "Hello" },
    ] })
  })

  test.each([
    ["nothing in a required question", { name: " " }, { name: "required" }],
    ["a text over its limit", { name: "Ada Lovelace" }, { name: "tooLong" }],
    ["an answer under its limit", { name: "Ada", message: "Hi" }, { message: "tooShort" }],
    ["an address without an ending, that a browser accepts", { name: "Ada", email: "ada@example" }, { email: "email" }],
  ])("is refused at the question: %s", (_case, answers, problems) => {
    expect(check(answers).refusal).toEqual({ kind: "answers", problems })
  })

  test("a new line counts as one sign, as the browser counted it while the visitor wrote", () => {
    expect(check({ name: "Ada", message: "12345\r\n789012" })).toMatchObject({ lines: [{}, {}, { value: "12345\n789012" }] })
    expect(check({ name: "Ada", message: "12345\r\n789012" }).refusal).toBeUndefined()
  })

  test("a form in which everything is empty is not a message", () => {
    expect(check({ name: " ", message: "\r\n" }, optional).refusal).toEqual({ kind: "empty" })
  })

  test("a form that is larger than one record of the database can hold is refused in words, not with a fault", () => {
    const many = Object.fromEntries(Array.from({ length: 26 }, (_, at) => [`text${at}`, optional.message])) as FormInputs
    const words = Object.fromEntries(Object.keys(many).map((name) => [`${name}Label`, name]))
    expect(check(Object.fromEntries(Object.keys(many).map((name) => [name, "x".repeat(20_000)])), many, words).refusal).toEqual({ kind: "tooLarge" })
  })
})

describe("a phone, a number, a date and a choice", () => {
  const of = {
    phone: { kind: "phone" }, guests: { kind: "number", whole: true, min: 1, max: 20 }, size: { kind: "number", min: -2.5 },
    day: { kind: "date", earliest: "today", latest: "2027-12-31" }, from: { kind: "date", earliest: "2027-03-01" },
    ticket: { kind: "choice", required: true, empty: true, options: ["standard", "vip"] },
  } as const satisfies FormInputs
  const words = { phoneLabel: "Phone", guestsLabel: "Guests", sizeLabel: "Size", dayLabel: "Day", fromLabel: "From", ticketLabel: "Ticket", ticketOptionStandard: "Vanlig", ticketOptionVip: "VIP" }
  const send = (answers: Record<string, string>, texts: Record<string, string> = words, today: string | undefined = "2027-02-10") =>
    checkAnswers(questionsOf(of, texts), sent({ ticket: "vip", ...answers }), today)

  test.each([
    ["phone", ["+1 (514) 555-0101 ext. 7", "٠١٢٣٤"], [["1234 x", "phone"], ["call me", "phone"], ["1".repeat(41), "phone"]]],
    ["guests", ["1", "20", "+3"], [["2.5", "whole"], ["0", "tooSmall"], ["21", "tooBig"], ["two", "number"], ["1e1", "number"]]],
    ["size", ["-2.5", "3.14159265358979"], [["-2.6", "tooSmall"], ["1234567890.123456", "number"], ["1,5", "number"]]],
    ["day", ["2027-02-10", "2027-12-31"], [["2027-02-09", "notToday"], ["2028-01-01", "tooLate"], ["2027-02-29", "date"], ["tomorrow", "date"]]],
    ["from", ["2027-03-01"], [["2027-02-28", "tooEarly"]]],
    ["ticket", ["standard", "vip"], [["VIP", "choice"], ["free", "choice"], ["", "required"]]],
  ] as const)("%s: what is right is taken, and each fault has its own name", (name, right, wrong) => {
    for (const value of right) expect([value, send({ [name]: value }).refusal]).toEqual([value, undefined])
    for (const [value, problem] of wrong) expect([value, send({ [name]: value }).refusal]).toEqual([value, { kind: "answers", problems: { [name]: problem } }])
  })

  test("without the clock of the site, \"today\" is left to the server", () => {
    expect(checkAnswers(questionsOf(of, words), sent({ ticket: "vip", day: "2020-01-01" })).refusal).toBeUndefined()
  })

  test("a number is stored in one form, and a choice with its fixed value and the words of the page", () => {
    const { lines } = send({ size: " 007.50 ", guests: "+3", ticket: "standard" })
    expect(lines.filter(isAnswered)).toEqual([
      { name: "guests", label: "Guests", kind: "number", value: "3" }, { name: "size", label: "Size", kind: "number", value: "7.5" },
      { name: "ticket", label: "Ticket", kind: "choice", value: "standard", text: "Vanlig" },
    ])
    expect(send({ size: "-0.0" }).lines[2]).toMatchObject({ value: "0" })
    expect(holdsAnswers(lines, sent({ size: "7.5", guests: "3", ticket: "standard" }))).toBe(true)
  })

  test("the owner reads a date and a number in the own language, and the fixed value where the words say something else", () => {
    const { lines } = send({ size: "1234.5", day: "2027-03-01", ticket: "standard" })
    const read = (locale: string) => lines.map((line) => answerText(line, locale, SAID)).filter(Boolean)
    expect(read("en")).toEqual(["1,234.5", "March 1, 2027", "Vanlig (standard)"])
    expect(read("sv")).toEqual(["1\u00a0234,5", "1 mars 2027", "Vanlig (standard)"])
    expect(answerText(send({}).lines.at(-1)!, "en", SAID)).toBe("VIP")
  })

  test("an option without words in this language is not offered and not taken", () => {
    const texts = { ...words, ticketOptionVip: " " }
    expect(questionsOf(of, texts).at(-1)!.choices).toEqual([{ value: "standard", text: "Vanlig" }])
    expect(send({ ticket: "vip" }, texts).refusal).toEqual({ kind: "answers", problems: { ticket: "choice" } })
  })

  test("another option, other words or another rule make a changed question", () => {
    const marks = (inputs: FormInputs, texts: Record<string, string> = words) => readMarks(writeMarks(questionsOf(inputs, texts)))
    const now = marks(of), changed = (next: Map<string, string>) => [...next].filter(([name, mark]) => now.get(name) !== mark).map(([name]) => name)
    expect(changed(marks({ ...of, ticket: { ...of.ticket, options: ["standard", "gold"] } }))).toEqual(["ticket"])
    expect(changed(marks(of, { ...words, ticketOptionVip: "Gold" }))).toEqual(["ticket"])
    expect(changed(marks({ ...of, guests: { ...of.guests, max: 10 }, day: { kind: "date" } }))).toEqual(["guests", "day"])
  })
})

describe("a tick box, a multiple choice and a consent", () => {
  const words = { newsLabel: "News by email", adultLabel: "I am 18 or older", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Data exports", workshopsOptionA11y: "Accessibility", termsLabel: sentenceOf("I agree to the ", "terms") }
  const GOOD = { adult: "yes", workshops: ["a11y", "exports"], terms: "yes" }
  const send = (answers: Record<string, string | string[]>, texts: Record<string, string> = words) => check({ ...GOOD, ...answers }, fixtureTicks, texts)

  test.each([
    ["adult", [["", "required"], ["on", "choice"]]],
    ["workshops", [[[], "required"], [["forms", "forms"], "choice"], [["forms", "free"], "choice"], ["", "choice"], [["forms", "exports", "a11y"], "tooMany"]]],
    ["terms", [["", "required"], ["true", "choice"]]],
  ] as const)("%s: each fault has its own name", (name, wrong) => {
    for (const [value, problem] of wrong) expect([value, send({ [name]: value as string }).refusal]).toEqual([value, { kind: "answers", problems: { [name]: problem } }])
  })

  test("each one is stored with its words: a box ticked or not, every choice in the order of the code, a consent with its whole sentence", () => {
    const { lines, refusal } = send({})
    expect([refusal, lines]).toEqual([undefined, [
      { name: "news", label: "News by email", kind: "checkbox", checked: false },
      { name: "adult", label: "I am 18 or older", kind: "checkbox", checked: true },
      { name: "workshops", label: "Workshops", kind: "multipleChoice", values: [{ value: "exports", text: "Data exports" }, { value: "a11y", text: "Accessibility" }] },
      { name: "terms", label: "I agree to the terms", kind: "consent", checked: true },
    ]])
    expect(lines.map((line) => answerText(line, "en", SAID))).toEqual(["No", "Yes", "Data exports (exports)\nAccessibility (a11y)", "Agreed"])
    expect([GOOD, { ...GOOD, news: "yes" }, { ...GOOD, workshops: ["a11y"] }].map((answers) => holdsAnswers(lines, sent(answers)))).toEqual([true, false, false])
  })

  test("a form of boxes where nothing is required and nobody ticked one is not a message", () => {
    const free = { news: { kind: "checkbox" }, workshops: { kind: "multipleChoice", options: ["forms", "exports"] } } as const satisfies FormInputs
    expect(check({}, free, words).refusal).toEqual({ kind: "empty" })
    expect(check({ news: "yes" }, free, words).refusal).toBeUndefined()
  })

  test("other words of a consent, or another address of its link, make a changed question; a language without the sentence does not ask it", () => {
    const mark = (termsLabel: string) => questionsOf(fixtureTicks, { ...words, termsLabel }).find(({ name }) => name === "terms")?.mark
    const now = mark(words.termsLabel)
    expect([sentenceOf("I agree to the ", "terms"), sentenceOf("I agree to all ", "terms"), sentenceOf("I agree to the ", "terms", "https://example.test/other")].map((one) => mark(one) === now)).toEqual([true, false, false])
    expect(mark(JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }))).toBeUndefined()
  })
})

describe("the questions of a page", () => {
  test("a question without a label in this language is not asked, also when it is required", () => {
    expect(check({ message: "Hello" }, inputs, { messageLabel: "Message" })).toEqual({ lines: [{ name: "message", label: "Message", kind: "longText", value: "Hello" }] })
  })

  test("the mark of a question changes with its words and its rules, and stays the same for each visitor", () => {
    const marks = (of: FormInputs, words: object) => readMarks(writeMarks(questionsOf(of, { ...texts, ...words })))
    const now = marks(inputs, {})
    const changed = (of: FormInputs, words: object) => [...marks(of, words)].filter(([name, mark]) => now.get(name) !== mark).map(([name]) => name)
    expect(changed(inputs, {})).toEqual([])
    expect(changed(inputs, { nameLabel: "Your full name", messageHelp: "", emailPlaceholder: "you@example.com" })).toEqual(["name", "email", "message"])
    expect(changed({ ...inputs, email: { kind: "email", required: true } }, {})).toEqual(["email"])
  })

  test("the sender is the only email, or the marked one; with two and no mark nobody is guessed", () => {
    expect(senderOf(inputs)).toBe("email")
    expect(senderOf({ ...inputs, other: { kind: "email" } })).toBeUndefined()
    expect(senderOf({ ...inputs, other: { kind: "email", sender: "email" } })).toBe("other")
  })
})

test("the answers in a sent form are only its own inputs", () => {
  const data = new FormData()
  for (const [name, value] of [["_form", "form-1"], ["$ACTION_REF_1", ""], ["x_f7k2", ""], ["name", "Ada"]]) data.append(name!, value!)
  expect([...answersIn(data)]).toEqual([["name", ["Ada"]]])
})

test("the same answers are known again, and another or an additional one is not", () => {
  const { lines } = check({ name: "Ada", message: "Hello" })
  const holds = (answers: Record<string, string>) => holdsAnswers(lines, sent(answers))
  expect([holds({ name: "Ada ", message: "Hello" }), holds({ name: "Ada", message: "Hello!" }), holds({ name: "Ada", message: "Hello", phone: "1" })]).toEqual([true, false, false])
})
