import type { ReactFormState } from "react-dom/client"
import { renderToReadableStream } from "react-dom/server"
import { expect, test, vi } from "vitest"
import { bindBlockFields, KitForm, KitInput, RichText, Text } from "@/components/block-kit"
import { group, richText } from "@/convex/lib/blocks/primitives"
import { BlockList } from "@/components/blocks/block-list"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { VisitorPageContext } from "@/components/public/presentation-locale"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { FIXTURE_INPUTS_TYPE, fixtureInputsDef, fixtureKindsDef, fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import { TRAP, type FormState } from "./answers"

// What a visitor without JavaScript gets: the page as the server draws it, also after a send.
const serverReference = vi.hoisted(() => {
  vi.stubGlobal("window", undefined)
  const reference = (): unknown => {
    const action = Object.assign(async () => ({ status: "idle" }), {
      $$FORM_ACTION: () => ({ name: "$ACTION_ID_form", method: "POST", encType: "multipart/form-data", data: new FormData() }),
      $$IS_SIGNATURE_EQUAL: () => true,
    })
    action.bind = reference as typeof action.bind
    return action
  }
  return reference()
})
vi.mock("@/app/(public)/[locale]/_actions/form", () => ({ sendFormAction: serverReference }))

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_INPUTS_TYPE, fixtureInputsDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_INPUTS_TYPE]: fixtureInputsDef } })
})

const words = getPublicMessages("en").form
const ctx = { locale: "en", defaultLocale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/en/contact", pageId: "page1" } as BlockRenderContext
const block = { id: "b1", type: FIXTURE_INPUTS_TYPE, enabled: true, primary: { nameLabel: "Name", emailLabel: "Email", emailHelp: "We answer there.", messageLabel: "Message", sendText: "Send" } } as never
const fields = bindBlockFields(fixtureInputsDef, block)
const form = (context = ctx) => <KitForm fields={fields} ctx={context} className="grid gap-4">
  <KitInput fields={fields} ctx={context} name="name" /><KitInput fields={fields} ctx={context} name="email" className="border" /><KitInput fields={fields} ctx={context} name="message" rows="4" />
  <button type="submit">Send</button></KitForm>
const page = async (drawn = form(), state?: FormState) => new DOMParser().parseFromString(await new Response(await renderToReadableStream(drawn, {
  formState: state && [state, "p/en/contact#b1", "$ACTION_ID_form", 0] as unknown as ReactFormState,
})).text(), "text/html")
const values = { name: ["Ada"], email: ["ada@"], message: ["Hello"] }

test("the form of a public page has an address, its identifiers and the marks of its questions", async () => {
  const drawn = (await page()).querySelector("form")!
  expect([drawn.getAttribute("action"), drawn.method, drawn.className, drawn.id]).toEqual(["/en/contact#b1", "post", "grid gap-4", "b1"])
  expect([..."form page block locale marks".split(" ")].map((name) => drawn.querySelector<HTMLInputElement>(`[name=_${name}]`)!.value))
    .toEqual([fixtureInputsDef.formId, "page1", "b1", "en", expect.stringMatching(/^name:\w+ email:\w+ message:\w+$/)])
  expect(drawn.querySelector("[name=_key]")).toBeNull()
})

test("a visible title of the block names its form, in the preview too; an own name of the form comes first", async () => {
  const { blockTitle, ...words } = { blockTitle: sentenceOf("Ask for a quote"), nameLabel: "Name" }
  const def = { ...fixtureInputsDef, primary: group({ ...fixtureInputsDef.primary.config.fields, title: richText({ contract: "title", heading: { role: "blockTitle" } }).optional() }) }
  const drawn = (title?: string, at = ctx, own = {}, id?: string) => {
    const fields = bindBlockFields(def, { id: "b1", primary: { ...words, ...(title && { title }) } } as never)
    return page(<><RichText fields={fields} fieldPath={"primary.title" as never} ctx={at} id={id} /><KitForm {...own} fields={fields} ctx={at}><KitInput fields={fields} ctx={at} name="name" /></KitForm></>)
  }
  const named = (page: Document) => { const form = page.querySelector("form")!; return [form.getAttribute("aria-label"), form.hasAttribute("aria-labelledby") ? page.getElementById(form.getAttribute("aria-labelledby")!)?.textContent : null] }
  const preview = { ...ctx, publicLinksOnly: false } as BlockRenderContext
  for (const at of [ctx, preview]) expect([named(await drawn(blockTitle, at)), named(await drawn(undefined, at))]).toEqual([[null, "Ask for a quote"], [null, null]])
  // The site owner links to the title: its own id stays, and the form still has its name.
  for (const at of [ctx, preview]) {
    const linked = await drawn(blockTitle, at, {}, "quote")
    expect([linked.getElementById("quote")?.localName, linked.getElementById("quote")?.textContent, named(linked)]).toEqual(["h2", "Ask for a quote", [null, "Ask for a quote"]])
  }
  expect(named(await drawn(blockTitle, ctx, { "aria-label": "Quote" }))).toEqual(["Quote", null])
  const plain = <KitForm fields={bindBlockFields(def, { id: "b1", primary: { ...words, title: blockTitle } } as never)} ctx={ctx}>{null}</KitForm>
  expect((await page(plain, { status: "sent" })).querySelector("[aria-labelledby]")).toBeNull()
})

test("the form of a menu names its item and no page, and its address is the page of the visitor", async () => {
  const inMenu = { ...ctx, publicPath: "/en", pageId: undefined, menuItem: "quote" } as BlockRenderContext
  const drawn = (await page(<VisitorPageContext value="/en/products">{form(inMenu)}</VisitorPageContext>)).querySelector("form")!
  expect(drawn.getAttribute("action")).toBe("/en/products#b1")
  expect([drawn.querySelector<HTMLInputElement>("[name=_menu]")?.value, drawn.querySelector("[name=_page]")]).toEqual(["quote", null])
})

// https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission
test("Enter sends a form with one input and no button: the hidden field does not count as a second one, and it still tells a program", async () => {
  const drawn = (await page(<KitForm fields={fields} ctx={ctx}><KitInput fields={fields} ctx={ctx} name="email" /></KitForm>)).querySelector("form")!
  const ofOneLine = [...drawn.querySelectorAll("input")].filter(({ type }) => /^(?:text|search|tel|url|email|password|date|month|week|time|datetime-local|number)$/.test(type))
  expect(ofOneLine.map(({ name }) => name)).toEqual(["email"])
  const trap = drawn.querySelector<HTMLTextAreaElement>(`[name=${TRAP}]`)!
  expect([trap.tabIndex, trap.getAttribute("aria-hidden"), trap.className, trap.autocomplete]).toEqual([-1, "true", "sr-only", "off"])
  trap.value = "http://spam.test"
  expect(new FormData(drawn).get(TRAP)).toBe("http://spam.test")
})

// Without a script the browser gives nothing for a number or a date that it cannot read, so only its own check can say it.
test("the browser checks the inputs itself until the script of the page runs", async () => {
  const drawn = (await page()).querySelector("form")!
  expect([drawn.noValidate, drawn.querySelector<HTMLButtonElement>("button")!.formNoValidate]).toEqual([false, false])
})

test("a refused send comes back with every answer, and each wrong one says what is wrong", async () => {
  const drawn = await page(form(), { status: "refused", refusal: { kind: "answers", problems: { email: "email" } }, values, marks: "" })
  const email = drawn.querySelector<HTMLInputElement>("[name=email]")!
  expect([email.defaultValue, email.getAttribute("aria-invalid"), email.getAttribute("aria-describedby")]).toEqual(["ada@", "true", "b1-email-help b1-email-problem"])
  expect(drawn.getElementById("b1-email-problem")!.textContent).toBe(words.email)
  expect([drawn.querySelector<HTMLInputElement>("[name=name]")!.defaultValue, drawn.querySelector<HTMLTextAreaElement>("[name=message]")!.defaultValue]).toEqual(["Ada", "Hello"])
  expect(drawn.querySelectorAll("[aria-invalid]")).toHaveLength(1)
})

test("a list and buttons come back with the choice of the visitor", async () => {
  const fields = bindBlockFields(fixtureKindsDef, { id: "b1", primary: { guestsLabel: "Guests", ticketLabel: "Ticket", ticketOptionStandard: "Standard", ticketOptionVip: "VIP", dietLabel: "Diet", dietOptionNone: "None", dietOptionVegan: "Vegan", sendText: "Send" } })
  const at = { fields, ctx }, drawn = await page(<KitForm {...at}><KitInput {...at} name="guests" /><KitInput {...at} name="ticket" />
    <KitInput {...at} name="diet"><KitInput {...at} name="diet" option="none" /><KitInput {...at} name="diet" option="vegan" /></KitInput></KitForm>,
    { status: "refused", refusal: { kind: "answers", problems: { guests: "tooBig", diet: "required" } }, values: { guests: ["21"], ticket: ["vip"], diet: ["vegan"] }, marks: "" })
  expect([...drawn.querySelectorAll("option")].map((option) => [option.value, option.textContent, option.defaultSelected])).toEqual([["", "", false], ["standard", "Standard", false], ["vip", "VIP", true]])
  expect([...drawn.querySelectorAll<HTMLInputElement>("[type=radio]")].map((one) => [one.id, one.value, one.defaultChecked])).toEqual([["b1-diet-option-none", "none", false], ["b1-diet-option-vegan", "vegan", true]])
  const group = drawn.querySelector("[role=radiogroup]")!
  expect([group.getAttribute("aria-label"), group.getAttribute("aria-invalid"), group.getAttribute("aria-describedby"), group.nextElementSibling!.textContent]).toEqual(["Diet", "true", "b1-diet-problem", words.required])
  expect([drawn.querySelector<HTMLInputElement>("[name=guests]")!.defaultValue, drawn.getElementById("b1-guests-problem")!.textContent]).toEqual(["21", "Enter 20 or less."])
})

test("without JavaScript every tick comes back, but no consent to a sentence that changed", async () => {
  const drawn = async (sentence: string, state?: FormState) => {
    const fields = bindBlockFields(fixtureTicksDef, { id: "b1", primary: { newsLabel: "News", adultLabel: "I am 18", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Exports", workshopsOptionA11y: "Access", termsLabel: sentence, sendText: "Send" } }), at = { fields, ctx }
    return page(<KitForm {...at}><KitInput {...at} name="news" /><KitInput {...at} name="adult" /><Text {...at} fieldPath="primary.adultHelp" />
      <KitInput {...at} name="workshops"><KitInput {...at} name="workshops" option="forms" /><KitInput {...at} name="workshops" option="exports" /></KitInput><KitInput {...at} name="terms" /></KitForm>, state)
  }
  const boxes = (page: Document) => Object.fromEntries([...page.querySelectorAll<HTMLInputElement>("[type=checkbox]")].map((one) => [one.id.slice(3), [one.value, one.required, one.defaultChecked]]))
  const first = await drawn(sentenceOf("I agree."))
  // A browser cannot ask for one box out of several, so the server does it.
  expect(boxes(first)).toEqual({ news: ["yes", false, false], adult: ["yes", true, false], "workshops-option-forms": ["forms", false, false], "workshops-option-exports": ["exports", false, false], terms: ["yes", true, false] })
  const marks = first.querySelector<HTMLInputElement>("[name=_marks]")!.value, values = { news: ["yes"], workshops: ["exports", "a11y"], terms: ["yes"] }
  const state = { status: "refused", refusal: { kind: "answers", problems: { adult: "required", workshops: "required" } }, values, marks } as const
  const again = await drawn(sentenceOf("I agree."), state)
  expect(Object.values(boxes(again)).map(([, , ticked]) => ticked)).toEqual([true, false, false, true, true])
  expect([...again.querySelectorAll("[id$=-problem]")].map(({ id, textContent }) => [id, textContent])).toEqual([["b1-adult-problem", words.tick], ["b1-workshops-problem", words.atLeastOne]])
  const group = again.querySelector("[role=group]")!
  expect([group.getAttribute("aria-label"), group.hasAttribute("data-form-wrong"), group.hasAttribute("aria-invalid"), group.getAttribute("aria-describedby")]).toEqual(["Workshops", true, false, "b1-workshops-problem"])
  expect(boxes(await drawn(sentenceOf("I agree to more."), state)).terms).toEqual(["yes", true, false])
})

test("an old page says that the form was updated, and a sent form says thank you in its place", async () => {
  const updated = await page(form(), { status: "refused", refusal: { kind: "updated", problems: { name: "changed" } }, values, marks: "" })
  expect([updated.querySelector("[data-form-note]")!.textContent, updated.getElementById("b1-name-problem")!.textContent]).toEqual([words.updated, words.changed])
  const sent = await page(form(), { status: "sent" })
  expect([sent.querySelector("form"), sent.getElementById("b1")!.className, sent.body.textContent]).toEqual([null, "grid gap-4", words.sent])
})

test("with the Form module off, only the visitor of an older page reads a result", async () => {
  const off = <BlockList blocks={[block]} outline={resolvePageOutline({ blocks: [block], locale: "en", mode: "section" })} ctx={{ ...ctx, moduleAvailability: { form: false } }} />
  expect((await page(off)).body.textContent).toBe("")
  expect((await page(off, { status: "refused", refusal: { kind: "answers", problems: {} }, values, marks: "" })).body.textContent).toBe(words.unavailable)
})

test.each([["the page editor", { publicLinksOnly: false }], ["a preview of a draft", { isPreview: true }], ["the Block editor", { previewKitBlock: (drawn: unknown) => drawn }]])("%s never sends", async (_place, more) => {
  const drawn = (await page(form({ ...ctx, ...more } as BlockRenderContext))).querySelector("form")!
  expect([drawn.method, drawn.hasAttribute("action"), drawn.querySelector("[name^=_]")]).toEqual(["dialog", false, null])
})
