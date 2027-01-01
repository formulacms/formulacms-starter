import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { questionsOf } from "@/convex/lib/blocks/formInputs"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { bindBlockFields, KitForm, KitInput, Text } from "@/components/block-kit"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { fixtureInputs, fixtureKinds, fixtureKindsDef, fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import type { FormState } from "./answers"
import { FormField, FormSender } from "./form-sender"

const send = vi.hoisted(() => vi.fn<(state: FormState, data: FormData) => Promise<FormState>>())
vi.mock("@/app/(public)/[locale]/_actions/form", () => ({ sendFormAction: send }))

const words = getPublicMessages("en").form
const Form = ({ label = "Name" }) => <FormSender id="b1" address="/en/contact#b1" formId="form-1" pageId="page1" locale="en" words={words}
  questions={questionsOf(fixtureInputs, { nameLabel: label, emailLabel: "Email", messageLabel: "Message" })}>
  {(["name", "email", "message"] as const).map((name) => <label key={name}>{name}<FormField kind={fixtureInputs[name].kind} id={`b1-${name}`} name={name} /></label>)}
  <button type="submit">Send</button>
</FormSender>
const input = (name: string) => document.querySelector<HTMLInputElement>(`[name=${name}]`)!
const fill = (answers: Record<string, string>) => Object.entries(answers).forEach(([name, value]) => fireEvent.input(input(name), { target: { value } }))
const press = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })) })
/** What came, as the server gives it back. */
const back = (answers: Record<string, string>, marks = "") => ({ values: Object.fromEntries(Object.entries(answers).map(([name, value]) => [name, [value]])), marks })
const GOOD = { name: "Ada", email: "ada@example.test", message: "Hello there" }

beforeEach(() => { send.mockReset(); send.mockResolvedValue({ status: "sent" }) })

test("the running script says what is wrong, and no longer the browser", () => {
  render(<Form />)
  expect(document.querySelector("form")!.noValidate).toBe(true)
})

test("a wrong answer is said at once at its input, nothing is sent, and the message goes when the answer is right", async () => {
  render(<Form />)
  fill({ ...GOOD, email: "ada@example" })
  await press()
  expect(send).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(input("email"))
  expect(screen.getByText(words.email)).toBeTruthy()
  fill({ email: "ada@example.t" }); expect(screen.getByText(words.email)).toBeTruthy()
  fill({ email: "ada@example.test" }); expect(screen.queryByText(words.email)).toBeNull()
  await press()
  expect(send).toHaveBeenCalledOnce()
  expect(document.activeElement?.textContent).toBe(words.sent)
  expect(document.querySelector("form")).toBeNull()
})

test("an input with a wrong answer has the mark of app/globals.css, and no important border of the paste hides it", async () => {
  const classes = "p-3! rounded border-0! dark:border-gray-700! focus:!border-2 [border:0]! border-gray-300"
  render(<FormSender id="b1" address="/en/contact#b1" formId="form-1" pageId="page1" locale="en" words={words} questions={questionsOf(fixtureInputs, { emailLabel: "Email" })}>
    <FormField kind="email" id="b1-email" name="email" className={classes} /><button type="submit">Send</button>
  </FormSender>)
  const marked = () => document.querySelector('[aria-invalid="true"]:has(+ [data-form-says])')
  expect(input("email").className).toBe(classes)
  await press()
  expect(marked()).toBe(input("email"))
  expect(input("email").className).toBe("p-3! rounded border-gray-300")
  fill({ email: GOOD.email })
  expect(marked()).toBeNull()
  expect(input("email").className).toBe(classes)
})

test("a refusal of the server keeps every answer, and the next send has the same key", async () => {
  send.mockResolvedValueOnce({ status: "refused", refusal: { kind: "throttled", retryAfter: 120_000 }, ...back(GOOD) }).mockRejectedValueOnce(new Error("offline"))
  render(<Form />)
  fill(GOOD)
  await press()
  expect(document.activeElement?.textContent).toBe("Too many messages. Try again in 2 minutes.")
  expect([input("name").value, input("email").value, input("message").value]).toEqual(Object.values(GOOD))
  await press()
  await waitFor(() => expect(document.activeElement?.textContent).toBe(words.network))
  expect(input("message").value).toBe(GOOD.message)
  await press()
  const keys = send.mock.calls.map(([, data]) => data.get("_key"))
  expect([keys.length, new Set(keys).size]).toEqual([3, 1])
  expect(String(keys[0]).length).toBeGreaterThan(12)
})

test("while the form is on its way no answer can be changed and a second press sends nothing; after a refusal the visitor goes on", async () => {
  let done: (state: FormState) => void = () => {}
  send.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
  render(<Form />)
  const locked = () => (["name", "email", "message"] as const).map((name) => input(name).readOnly)
  fill(GOOD)
  expect(locked()).toEqual([false, false, false])
  act(() => input("message").focus())
  await press(); await press()
  expect(send).toHaveBeenCalledOnce()
  // A visitor who sees a wrong number now cannot write into an answer that is sent already. The place in the form stays.
  expect(locked()).toEqual([true, true, true])
  expect(document.activeElement).toBe(input("message"))
  // A screen reader says nothing of a part that is busy (NVDA, ia2LiveRegions.cpp).
  expect(screen.getByRole("status").textContent).toBe(words.sending)
  expect(screen.getByRole("status").closest("[aria-busy=true]")).toBeNull()
  await act(async () => done({ status: "refused", refusal: { kind: "throttled", retryAfter: 60_000 }, ...back(GOOD) }))
  expect(locked()).toEqual([false, false, false])
  fill({ message: "Call me at 5 pm" })
  await press()
  expect(send.mock.calls[1]![1].get("message")).toBe("Call me at 5 pm")
})

test("on an old page the new question comes with the answers kept, and the next send names the new question", async () => {
  send.mockResolvedValueOnce({ status: "refused", refusal: { kind: "updated", problems: { name: "changed" } }, ...back(GOOD) })
  const { rerender } = render(<Form />)
  fill(GOOD)
  await press()
  rerender(<Form label="Your full name" />)
  expect(screen.getByText(words.updated)).toBeTruthy()
  expect(screen.getByText(words.changed)).toBeTruthy()
  expect(input("name").value).toBe("Ada")
  await press()
  const marks = send.mock.calls.map(([, data]) => data.get("_marks"))
  expect(marks[0]).not.toBe(marks[1])
})

const KINDS = { phoneLabel: "Phone", guestsLabel: "Guests", dayLabel: "Day", ticketLabel: "Ticket", ticketPlaceholder: "Please choose", ticketOptionStandard: "Standard", ticketOptionVip: "VIP", dietLabel: "Diet", dietOptionNone: "None", dietOptionVegan: "Vegan", sendText: "Send" }
const Kinds = (texts: Partial<Record<keyof typeof KINDS, string>>) => {
  const fields = bindBlockFields(fixtureKindsDef, { id: "b1", primary: { ...KINDS, ...texts } })
  const at = { fields, ctx: { locale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/en/contact", pageId: "page1" } as unknown as BlockRenderContext }
  return <KitForm {...at}>
    {(["phone", "guests", "day", "ticket"] as const).map((name) => <KitInput key={name} {...at} name={name} />)}
    <KitInput {...at} name="diet">{fixtureKinds.diet.options.map((option) => <KitInput key={option} {...at} name="diet" option={option} />)}</KitInput>
    <button type="submit">Send</button>
  </KitForm>
}
const radio = (value: string) => document.querySelector<HTMLInputElement>(`[name=diet][value=${value}]`)!
const answered = () => { fill({ phone: "514 555 0101", guests: "3", day: "2027-03-01", ticket: "vip" }); fireEvent.click(radio("vegan")) }

test("a list and buttons keep their choice after a refusal of the server, and both are sent", async () => {
  send.mockResolvedValueOnce({ status: "refused", refusal: { kind: "answers", problems: { day: "notToday", diet: "choice" } }, ...back({ phone: "514 555 0101", guests: "3", day: "2027-03-01", ticket: "vip", diet: "vegan" }) })
  render(<Kinds />)
  answered()
  await press()
  expect([input("ticket").value, radio("vegan").checked, radio("none").checked, input("day").value]).toEqual(["vip", true, false, "2027-03-01"])
  expect(document.activeElement).toBe(input("day"))
  expect([...document.querySelectorAll("[id$=-problem]")].map(({ id, textContent }) => [id, textContent])).toEqual([["b1-day-problem", words.notToday], ["b1-diet-problem", words.choice]])
  await press()
  expect(["ticket", "diet"].map((name) => send.mock.calls.map(([, data]) => data.getAll(name)))).toEqual([[["vip"], ["vip"]], [["vegan"], ["vegan"]]])
})

test("while the form is on its way a list and buttons keep the answer that is sent", async () => {
  let done: (state: FormState) => void = () => {}
  send.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
  render(<Kinds />)
  answered()
  act(() => input("ticket").focus())
  await press()
  fireEvent.change(input("ticket"), { target: { value: "standard" } })
  fireEvent.click(radio("none"))
  // The place in the form stays, which `disabled` would take away.
  expect([input("ticket").value, radio("vegan").checked, document.activeElement, input("day").readOnly]).toEqual(["vip", true, input("ticket"), true])
  await act(async () => done({ status: "refused", refusal: { kind: "network" }, ...back({}) }))
  fireEvent.change(input("ticket"), { target: { value: "standard" } })
  fireEvent.click(radio("none"))
  await press()
  expect(send.mock.calls.map(([, data]) => [data.get("ticket"), data.get("diet")])).toEqual([["vip", "vegan"], ["standard", "none"]])
})

test("nothing chosen in a required list is said at the list; a choice takes the message away", async () => {
  render(<Kinds />)
  answered(); fill({ ticket: "" })
  await press()
  expect([send.mock.calls.length, document.activeElement, screen.getByText(words.required).id]).toEqual([0, input("ticket"), "b1-ticket-problem"])
  fill({ ticket: "standard" })
  expect(screen.queryByText(words.required)).toBeNull()
})

test("what the browser cannot read as a number is a fault, also when the question may stay empty", async () => {
  render(<Kinds />)
  answered(); fill({ day: "" })
  // A half written day: the browser gives no value for it.
  vi.spyOn(input("day"), "validity", "get").mockReturnValue({ ...input("day").validity, badInput: true })
  await press()
  expect([send.mock.calls.length, screen.getByText(words.date).id]).toEqual([0, "b1-day-problem"])
})

test("an option that is gone from the new page is not chosen any more", async () => {
  send.mockResolvedValueOnce({ status: "refused", refusal: { kind: "updated", problems: { ticket: "changed" } }, ...back({ phone: "", guests: "3", day: "", ticket: "vip", diet: "vegan" }) })
  const { rerender } = render(<Kinds />)
  answered()
  await press()
  rerender(<Kinds ticketOptionVip="" />)
  expect([input("ticket").value, screen.getByText(words.changed).id, radio("vegan").checked]).toEqual(["", "b1-ticket-problem", true])
})

const Ticks = ({ sentence = "I agree.", needsHelp = true }) => {
  const fields = bindBlockFields(fixtureTicksDef, { id: "b1", primary: { newsLabel: "News", adultLabel: "I am 18", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Exports", workshopsOptionA11y: "Access", termsLabel: sentenceOf(sentence), sendText: "Send" } })
  const at = { fields, ctx: { locale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/en/contact", pageId: "page1" } as unknown as BlockRenderContext }
  return <KitForm {...at}>
    {(["news", "adult", "terms"] as const).map((name) => <div key={name}><KitInput {...at} name={name} />{needsHelp && <Text {...at} fieldPath={`primary.${name}Help`} />}</div>)}
    <KitInput {...at} name="workshops">{fixtureTicksDef.inputs.workshops.options.map((option) => <KitInput key={option} {...at} name="workshops" option={option} />)}</KitInput>
    <button type="submit">Send</button>
  </KitForm>
}
const box = (name: string, value = "yes") => document.querySelector<HTMLInputElement>(`[name=${name}][value=${value}]`)!
const tick = (...boxes: [name: string, value?: string][]) => boxes.forEach((one) => fireEvent.click(box(...one)))
const problems = () => [...document.querySelectorAll("[id$=-problem]")].map(({ id, textContent }) => [id, textContent])

test("a box that must be ticked says so below its words, and a tick takes the message away; of several, one is enough and too many are said", async () => {
  render(<Ticks />)
  await press()
  expect([send.mock.calls.length, document.activeElement]).toEqual([0, box("adult")])
  expect(problems()).toEqual([["b1-adult-problem", words.tick], ["b1-terms-problem", words.tick], ["b1-workshops-problem", words.atLeastOne]])
  tick(["adult"], ["terms"], ["workshops", "forms"])
  expect(problems()).toEqual([])
  tick(["workshops", "exports"], ["workshops", "a11y"])
  await press()
  expect(problems()).toEqual([["b1-workshops-problem", "Tick at most 2 options."]])
  tick(["workshops", "exports"])
  expect(problems()).toEqual([])
  await press()
  const [, data] = send.mock.calls[0]!
  expect(["news", "adult", "workshops", "terms"].map((name) => data.getAll(name))).toEqual([[], ["yes"], ["forms", "a11y"], ["yes"]])
})

test("the sentence of a consent changes while the visitor writes: every other tick stays, and this box is empty and says why", async () => {
  const { rerender } = render(<Ticks />)
  tick(["news"], ["adult"], ["terms"], ["workshops", "forms"], ["workshops", "a11y"])
  send.mockImplementationOnce(async (_state, data) => ({ status: "refused", refusal: { kind: "updated", problems: { terms: "changed" } }, values: { news: ["yes"], adult: ["yes"], terms: ["yes"], workshops: ["forms", "a11y"] }, marks: String(data.get("_marks")) }))
  await press()
  rerender(<Ticks sentence="I agree to more." />)
  expect([box("news"), box("adult"), box("terms"), ...["forms", "exports", "a11y"].map((value) => box("workshops", value))].map(({ checked }) => checked)).toEqual([true, true, false, true, false, true])
  expect(problems()).toEqual([["b1-terms-problem", words.consentChanged]])
  await press()
  expect([send.mock.calls.length, problems()]).toEqual([1, [["b1-terms-problem", words.tick]]])
  tick(["terms"])
  await press()
  expect(send.mock.calls[1]![1].getAll("terms")).toEqual(["yes"])
})

test("while the form is on its way no tick can be changed, and each one still goes along", async () => {
  let done: (state: FormState) => void = () => {}
  send.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
  render(<Ticks />)
  tick(["adult"], ["terms"], ["workshops", "forms"])
  await press()
  tick(["terms"], ["workshops", "forms"], ["workshops", "a11y"], ["news"])
  const ticked = () => [...document.querySelectorAll<HTMLInputElement>("[type=checkbox]:checked")].map(({ name, value }) => `${name}=${value}`)
  expect(ticked()).toEqual(["adult=yes", "terms=yes", "workshops=forms"])
  expect(send.mock.calls[0]![1].getAll("workshops")).toEqual(["forms"])
  await act(async () => done({ status: "refused", refusal: { kind: "network" }, values: { adult: ["yes"], terms: ["yes"], workshops: ["forms"] }, marks: String(send.mock.calls[0]![1].get("_marks")) }))
  expect(ticked()).toEqual(["adult=yes", "terms=yes", "workshops=forms"])
  tick(["news"])
  expect(box("news").checked).toBe(true)
})
