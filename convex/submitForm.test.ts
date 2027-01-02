/// <reference types="vite/client" />
import type * as Blocks from "./lib/blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_INPUTS_TYPE, FIXTURE_KINDS_TYPE, FIXTURE_TICKS_TYPE, fixtureInputsDef, fixtureKindsDef, fixtureTicksDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal<typeof Blocks>(), { definitions: { [FIXTURE_INPUTS_TYPE]: fixtureInputsDef, [FIXTURE_KINDS_TYPE]: fixtureKindsDef, [FIXTURE_TICKS_TYPE]: fixtureTicksDef } })
})

import actionRetrierTest from "@convex-dev/action-retrier/test"
import rateLimiterTest from "@convex-dev/rate-limiter/test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { writeMarks } from "@/lib/forms/answers"
import { FIXTURE_INPUTS_TYPE, FIXTURE_KINDS_TYPE, FIXTURE_TICKS_TYPE, fixtureInputs, fixtureInputsDef, fixtureKinds, fixtureKindsDef, fixtureTicks, fixtureTicksDef, sentenceOf } from "@/test-utils/fixture-blocks"
import { blockProfile } from "@/test-utils/block-profile"
import { convexTest } from "../convexTestWithExplicitAdmin"
import { openEveryLanguage } from "@/test-utils/public-languages"
import { api } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import type { Block } from "./lib/blocks"
import type { NavItem } from "./lib/menu"
import { questionsOf } from "./lib/blocks/formInputs"
import { readBlockDefinition } from "./lib/blocks"
import { currentBlock } from "./lib/blocks/keptFields"
import { CONTACT_UNVERIFIED_ADDRESS, signContactIpHash } from "./lib/contactIpProof"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const OWNER = { subject: "form-owner", tokenIdentifier: "form-owner" }
const TEXTS = {
  en: { nameLabel: "Your name", emailLabel: "Email", messageLabel: "Message", sendText: "Send" },
  fr: { nameLabel: "Votre nom", emailLabel: "E-mail", messageLabel: "Message", sendText: "Envoyer" },
}
const KINDS = {
  en: { phoneLabel: "Phone", guestsLabel: "Guests", dayLabel: "Day", ticketLabel: "Ticket", ticketOptionStandard: "Standard", ticketOptionVip: "VIP", dietLabel: "Diet", dietOptionNone: "No preference", dietOptionVegan: "Vegan", sendText: "Send" },
  fr: { phoneLabel: "Téléphone", guestsLabel: "Personnes", dayLabel: "Jour", ticketLabel: "Billet", ticketOptionStandard: "Normal", ticketOptionVip: "VIP", dietLabel: "Régime", dietOptionNone: "Aucun", dietOptionVegan: "Végane", sendText: "Envoyer" },
}
const TICKS = {
  en: { newsLabel: "News by email", adultLabel: "I am 18 or older", workshopsLabel: "Workshops", workshopsOptionForms: "Forms", workshopsOptionExports: "Data exports", workshopsOptionA11y: "Accessibility", termsLabel: sentenceOf("I agree to the ", "terms"), sendText: "Send" },
  fr: { newsLabel: "Nouvelles", adultLabel: "J’ai 18 ans", workshopsLabel: "Ateliers", workshopsOptionForms: "Formulaires", workshopsOptionExports: "Exports", workshopsOptionA11y: "Accessibilité", termsLabel: sentenceOf("J’accepte les ", "conditions"), sendText: "Envoyer" },
}
const ON = ["email", "inbox", "form"].map((moduleId) => ({ moduleId, configVersion: 1 }))
const ANSWERS = { name: "Ada", email: "ADA@example.test", message: "Hello there" }

/** A site with one published page for each language; its form is block "form-1" in all of them. `places`: where the form stands on the page. */
async function site(languages: ("en" | "fr")[] = ["en"], { type = FIXTURE_INPUTS_TYPE as string, of = TEXTS as Record<"en" | "fr", object>, timezone = "UTC", places = ["form-1"] } = {}) {
  const t = convexTest({ schema, modules, ownerIdentity: OWNER, publicationAuthority: "missing" })
  rateLimiterTest.register(t)
  actionRetrierTest.register(t)
  const owner = t.withIdentity(OWNER)
  await owner.mutation(api.cms.settings.bootstrapInstallation, { siteName: "Forms", timezone, defaultLocale: "en" })
  await t.run(async (ctx) => {
    await ctx.db.insert("cmsModuleState", { key: "owner", configurationVersion: 1, enabledModules: [...ON, ...(languages.length > 1 ? [{ moduleId: "multilingual", configVersion: 1 }] : [])] })
    if (languages.length === 1) return
    await ctx.db.patch("siteSettings", (await ctx.db.query("siteSettings").first())!._id, { enabledLocales: languages })
    const authority = (await ctx.db.query("siteLanguageAuthority").first())!
    await ctx.db.patch("siteLanguageAuthority", authority._id, { mode: "multilingual", enabledLocales: languages })
    await openEveryLanguage(ctx)
  })
  const pageId = await owner.mutation(api.cms.pages.create, {
    pageType: "page", status: "draft", slug: "contact", title: "Contact",
    content: Object.fromEntries(languages.map((language) => [language, { title: "Contact", blocks:
      places.map((id) => ({ id, type, enabled: true, primary: of[language] }) as unknown as Block),
    }])),
  })
  for (const locale of languages) await owner.mutation(api.cms.publication.publishLocale, {
    pageId, locale, expectedDraftGeneration: 1, expectedSharedDraftGeneration: 1,
    expectedPublicGeneration: 0, expectedLifecycleGeneration: 1, expectedReleaseGeneration: 0,
  })
  const send = async (answers: Record<string, string | string[]> = ANSWERS, {
    locale = "en", texts = TEXTS[locale as "en"], address = CONTACT_UNVERIFIED_ADDRESS, ...more
  }: { locale?: string; texts?: object; address?: string; key?: string; trap?: string; formId?: string; blockId?: string; pageId?: string; menu?: string; ipHashSignature?: string; marks?: string } = {}) => {
    const proof = (await signContactIpHash(address))!
    return t.mutation(api.cms.formSubmissions.submitForm, {
      formId: fixtureInputsDef.formId, pageId, blockId: "form-1", locale, trap: "",
      answers: Object.entries(answers).flatMap(([name, given]) => [given].flat().map((value) => ({ name, value }))),
      marks: writeMarks(questionsOf(fixtureInputs, { ...TEXTS[locale as "en"], ...texts })),
      ipHash: proof.ipHash, ipHashExpiresAt: proof.expiresAt, ipHashSignature: proof.signature, userAgent: "A browser", ...more,
    })
  }
  const stored = () => t.run((ctx) => ctx.db.query("formSubmissions").collect())
  return { t, owner, pageId, send, stored }
}

/** The owner has turned email on and given an address. */
const turnEmailOn = (t: Awaited<ReturnType<typeof site>>["t"]) => t.run(async (ctx) => {
  await ctx.db.patch("cmsOwner", (await ctx.db.query("cmsOwner").first())!._id, { notificationEmail: "owner@example.test" })
  const modules = (await ctx.db.query("cmsModuleState").first())!
  await ctx.db.patch("cmsModuleState", modules._id, { enabledModules: [...modules.enabledModules.map((one) => ({ ...one, enabledAt: 1 })), { moduleId: "resend", configVersion: 1, enabledAt: 1 }] })
  await ctx.db.insert("emailProviderState", { key: "owner", provider: { kind: "active", providerId: "resend", configuration: {} }, sender: { address: "site@example.test", name: "Site" }, configurationVersion: 1, lastTest: { providerId: "resend", configurationVersion: 1, state: "provider_accepted", startedAt: 2, updatedAt: 2 }, updatedAt: 1 })
})
const emails = (t: Awaited<ReturnType<typeof site>>["t"]) => t.run((ctx) => ctx.db.query("emailDeliveryEvents").collect())

beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("CONTACT_IP_PROOF_SECRET", "form-proof-test-fixture"); vi.stubEnv("RESEND_API_KEY", "form-provider-test-fixture") })
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs() })

describe("a visitor sends the form of a pasted section", () => {
  test("the answer is stored with the words that the visitor saw, in two languages", async () => {
    const { send, stored, pageId } = await site(["en", "fr"])
    expect(await send()).toBeNull()
    expect(await send({ name: "Zoé", email: "zoe@example.test", message: "" }, { locale: "fr" })).toBeNull()
    const [english, french] = await stored()
    expect(english).toEqual({
      _id: expect.any(String), _creationTime: expect.any(Number), createdAt: expect.any(Number), schemaVersion: expect.any(Number),
      form: "form-a1b2c3d4e5f6", formName: "Fixture Inputs", pageId, sourceLocale: "en", senderEmail: "ada@example.test",
      userAgent: "A browser", notifyStatus: "failed", notifyAttempts: 0, notifyError: "email_not_configured",
      lines: [
        { name: "name", label: "Your name", kind: "text", value: "Ada" },
        { name: "email", label: "Email", kind: "email", value: "ADA@example.test" },
        { name: "message", label: "Message", kind: "longText", value: "Hello there" },
      ],
    })
    expect(french).toMatchObject({ pageId, sourceLocale: "fr", lines: [{ label: "Votre nom", value: "Zoé" }, { label: "E-mail" }, { label: "Message", value: "" }] })
  })

  test("sent twice with one key it is stored once, also at the same moment; other answers are a message of their own", async () => {
    const { send, stored } = await site()
    expect(await Promise.all([send(ANSWERS, { key: "k1" }), send(ANSWERS, { key: "k1" })])).toEqual([null, null])
    // The question changed in between: the message is stored already, so the visitor reads "sent".
    expect(await send(ANSWERS, { key: "k1", texts: { nameLabel: "Name" } })).toBeNull()
    expect(await stored()).toHaveLength(1)
    await send({ ...ANSWERS, message: "One thing more" }, { key: "k1" })
    await send(ANSWERS, { key: "k2" })
    expect(await stored()).toHaveLength(3)
  })

  test("without JavaScript, the same answers are all kept: two parents with one address may both register", async () => {
    const { send, stored } = await site()
    expect([await send(), await send()]).toEqual([null, null])
    expect(await stored()).toHaveLength(2)
  })

  test.each([["with JavaScript", { key: "k1" }], ["without JavaScript", {}]])("a form that stands twice on a page keeps the same answers of both places, %s", async (_mode, more) => {
    const { send, stored } = await site(["en"], { places: ["form-1", "form-2"] })
    for (const blockId of ["form-1", "form-2"]) expect(await send(ANSWERS, { blockId, ...more })).toBeNull()
    expect(await stored()).toHaveLength(2)
  })

  test.each<[string, Record<string, string>, object, object]>([
    ["a wrong address and a missing name", { ...ANSWERS, name: "", email: "ada" }, {}, { kind: "answers", problems: { name: "required", email: "email" } }],
    ["a question with other words than the visitor saw", ANSWERS, { texts: { messageLabel: "Your message" } }, { kind: "updated", problems: { message: "changed" } }],
    ["a question that the visitor did not see", ANSWERS, { texts: { messageLabel: "" } }, { kind: "updated", problems: {} }],
    ["an answer to a question that the form does not have", { ...ANSWERS, price: "0" }, {}, { kind: "unavailable" }],
    ["a form that is not on the page", ANSWERS, { formId: "form-000000000000" }, { kind: "unavailable" }],
    ["a block that is not on the page any more", ANSWERS, { blockId: "form-2" }, { kind: "unavailable" }],
    ["an identifier that is no page", ANSWERS, { pageId: "contact" }, { kind: "unavailable" }],
    ["a language that the page is not published in", ANSWERS, { locale: "fr" }, { kind: "unavailable" }],
    ["a call that does not come from the site", ANSWERS, { ipHashSignature: "a".repeat(64) }, { kind: "unavailable" }],
  ])("nothing is stored: %s", async (_case, answers, more, refusal) => {
    const { send, stored } = await site()
    expect(await send(answers, more)).toEqual(refusal)
    expect(await stored()).toEqual([])
  })

  test("nothing is stored while the Form module is off, or after the page was archived", async () => {
    const { t, owner, send, stored, pageId } = await site()
    const modules = (enabledModules: { moduleId: string; configVersion: number }[]) => t.run(async (ctx) => {
      await ctx.db.patch("cmsModuleState", (await ctx.db.query("cmsModuleState").first())!._id, { enabledModules })
    })
    await modules([])
    expect(await send()).toEqual({ kind: "unavailable" })
    await modules(ON)
    await owner.mutation(api.cms.publication.archivePage, { pageId, expectedLifecycleGeneration: 1 })
    expect(await send()).toEqual({ kind: "unavailable" })
    expect(await stored()).toEqual([])
  })

  test("a program that fills the hidden field in reads \"sent\", and nothing is stored", async () => {
    const { send, stored } = await site()
    expect(await send(ANSWERS, { trap: "http://spam.test" })).toBeNull()
    expect(await stored()).toEqual([])
  })

  test("the send limit of an address counts; a refused and a repeated send do not", async () => {
    const { send, stored } = await site()
    const address = "a".repeat(64)
    for (let at = 0; at < 5; at++) {
      expect(await send({ ...ANSWERS, email: "" }, { address })).toMatchObject({ kind: "answers" })
      expect(await send({ ...ANSWERS, name: `Ada ${at}` }, { address, key: "k" })).toBeNull()
    }
    expect(await send(ANSWERS, { address, key: "k" })).toEqual({ kind: "throttled", retryAfter: expect.any(Number) })
    expect(await send({ ...ANSWERS, name: "Ada 4" }, { address, key: "k" })).toBeNull()
    expect((await stored()).map(({ ipHash }) => ipHash)).toEqual(Array(5).fill(address))
  })
})

describe("a form with a phone, a number, a date and choices", () => {
  const ANSWERED = { phone: "+1 514 555 0101", guests: "04", day: "2027-01-09", ticket: "standard", diet: "none" }
  /** A site in Toronto. `seen`: the options that stood on the page of the visitor. */
  async function kinds(languages: ("en" | "fr")[] = ["en"]) {
    const made = await site(languages, { type: FIXTURE_KINDS_TYPE, of: KINDS, timezone: "America/Toronto" })
    const send = (answers: Record<string, string> = ANSWERED, locale: "en" | "fr" = "en", texts: object = {}) => made.send(answers, {
      locale, formId: fixtureKindsDef.formId, marks: writeMarks(questionsOf(fixtureKinds, { ...KINDS[locale], ...texts })),
    })
    return { ...made, send }
  }

  test("each answer is stored in one form in both languages, and the email shows it in the language of the site", async () => {
    vi.setSystemTime(new Date("2027-01-08T15:00:00Z"))
    const { t, send, stored } = await kinds(["en", "fr"])
    await turnEmailOn(t)
    expect([await send(), await send({ ...ANSWERED, phone: "", diet: "" }, "fr")]).toEqual([null, null])
    const [english, french] = await stored()
    expect(english).toMatchObject({ lines: [
      { name: "phone", label: "Phone", kind: "phone", value: "+1 514 555 0101" }, { name: "guests", label: "Guests", kind: "number", value: "4" },
      { name: "day", label: "Day", kind: "date", value: "2027-01-09" }, { name: "ticket", label: "Ticket", kind: "choice", value: "standard", text: "Standard" },
      { name: "diet", label: "Diet", kind: "choice", value: "none", text: "No preference" },
    ] })
    expect(french).toMatchObject({ lines: [{ value: "" }, {}, {}, { label: "Billet", value: "standard", text: "Normal" }, { label: "Régime", value: "", text: "" }] })
    const [first, second] = (await emails(t)).map(({ message }) => message!.text)
    expect(first).toMatch("Day\nJanuary 9, 2027\n\nTicket\nStandard\n\nDiet\nNo preference (none)\n")
    expect(second).toMatch("Billet\nNormal (standard)\n\nRégime\n(no answer)\n")
  })

  test("an option that the code does not have is refused, also when it is sent straight to the server", async () => {
    const { send, stored } = await kinds()
    expect(await send({ ...ANSWERED, ticket: "free", diet: "No preference" })).toEqual({ kind: "answers", problems: { ticket: "choice", diet: "choice" } })
    expect(await stored()).toEqual([])
  })

  test("an option that the owner took away while the visitor was writing is a changed question", async () => {
    const { send, stored } = await kinds()
    expect(await send({ ...ANSWERED, diet: "halal" }, "en", { dietOptionVegan: "Vegan or halal" })).toEqual({ kind: "updated", problems: { diet: "changed" } })
    expect(await stored()).toEqual([])
  })

  test("\"today\" is the day on the clock of the site at the moment that the form arrives", async () => {
    const { send } = await kinds()
    // It is already 9 January in UTC, and still the 8th in Toronto.
    vi.setSystemTime(new Date("2027-01-09T04:59:00Z"))
    expect(await send({ ...ANSWERED, day: "2027-01-07" })).toEqual({ kind: "answers", problems: { day: "notToday" } })
    expect(await send({ ...ANSWERED, day: "2027-01-08" })).toBeNull()
    vi.setSystemTime(new Date("2027-01-09T05:01:00Z"))
    expect(await send({ ...ANSWERED, guests: "5", day: "2027-01-08" })).toEqual({ kind: "answers", problems: { day: "notToday" } })
  })
})

describe("a form with tick boxes, a multiple choice and a consent", () => {
  const TICKED = { news: "yes", adult: "yes", workshops: ["a11y", "exports"], terms: "yes" }
  const ticks = async (languages: ("en" | "fr")[] = ["en"]) => {
    const made = await site(languages, { type: FIXTURE_TICKS_TYPE, of: TICKS })
    const send = (answers: Record<string, string | string[]> = TICKED, locale: "en" | "fr" = "en", texts: object = {}, more: object = {}) =>
      made.send(answers, { locale, formId: fixtureTicksDef.formId, marks: writeMarks(questionsOf(fixtureTicks, { ...TICKS[locale], ...texts })), ...more })
    return { ...made, send }
  }

  test("every answer is stored in both languages, a consent with the whole sentence of the page, and the owner reads them by email", async () => {
    const { t, send, stored } = await ticks(["en", "fr"])
    await turnEmailOn(t)
    expect(await send()).toBeNull()
    expect(await send({ ...TICKED, news: [], workshops: "forms" }, "fr")).toBeNull()
    const [english, french] = await stored()
    expect(english).toHaveProperty("lines", [
      { name: "news", label: "News by email", kind: "checkbox", checked: true }, { name: "adult", label: "I am 18 or older", kind: "checkbox", checked: true },
      { name: "workshops", label: "Workshops", kind: "multipleChoice", values: [{ value: "exports", text: "Data exports" }, { value: "a11y", text: "Accessibility" }] },
      { name: "terms", label: "I agree to the terms", kind: "consent", checked: true },
    ])
    expect(french).toMatchObject({ lines: [{ checked: false }, {}, { values: [{ value: "forms", text: "Formulaires" }] }, { label: "J’accepte les conditions", checked: true }] })
    const [first, second] = (await emails(t)).map(({ message }) => message!.text)
    for (const part of ["News by email\nYes", "Workshops\nData exports (exports)\nAccessibility (a11y)", "I agree to the terms\nAgreed"]) expect(first).toContain(part)
    for (const part of ["Nouvelles\nNo", "Formulaires (forms)", "J’accepte les conditions\nAgreed"]) expect(second).toContain(part)
  })

  test.each([
    ["an option twice", { ...TICKED, workshops: ["forms", "forms"] }, { kind: "answers", problems: { workshops: "choice" } }],
    ["a stranger's option beside a right one", { ...TICKED, workshops: ["forms", "free"] }, { kind: "answers", problems: { workshops: "choice" } }],
    ["more than the code allows", { ...TICKED, workshops: ["forms", "exports", "a11y"] }, { kind: "answers", problems: { workshops: "tooMany" } }],
    ["no consent, and no tick at a box that must have one", { workshops: "forms" }, { kind: "answers", problems: { adult: "required", terms: "required" } }],
    ["two answers to a question that has one", { ...TICKED, terms: ["yes", "yes"] }, { kind: "unavailable" }],
  ])("nothing is stored, also when it is sent straight to the server: %s", async (_case, answers, refusal) => {
    const { send, stored } = await ticks()
    expect(await send(answers)).toEqual(refusal)
    expect(await stored()).toEqual([])
  })

  test("the sentence of a consent changed while the visitor was writing: nothing is stored, and the sentence of the visitor's page is not believed", async () => {
    const { send, stored } = await ticks()
    expect(await send(TICKED, "en", { termsLabel: sentenceOf("I agree to nothing") })).toEqual({ kind: "updated", problems: { terms: "changed" } })
    expect(await stored()).toEqual([])
  })
})

describe("the Contact Form that ships with every site", () => {
  const heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Write to us" }] }] })
  const MESSAGE = { name: "Ada", email: "ADA@example.test", message: "A quote for two tables, please." }
  const contactForm = () => readBlockDefinition("contact-form")!
  const marksOf = (locale: string) => writeMarks(questionsOf(contactForm().inputs!, currentBlock({ id: "form-1", type: "contact-form", enabled: true, primary: { heading } }, contactForm, locale).primary as Record<string, string>))

  test("a page from before release 0.7 asks in its own language; its new messages stand in one list with the old ones, and each is readable and answerable", blockProfile(["contact-form"]), async () => {
    const { t, owner, pageId, send, stored } = await site(["en", "fr"], { type: "contact-form", of: { en: { heading }, fr: { heading } } })
    await turnEmailOn(t)
    await t.run((ctx) => ctx.db.insert("formSubmissions", {
      form: "contact", payload: { name: "Bo", email: "BO@example.test", message: "An older message" }, senderEmail: "bo@example.test",
      sourcePath: "/fr/contact", sourceLocale: "fr", notifyStatus: "failed", notifyAttempts: 0, schemaVersion: 7, createdAt: Date.now(),
    }))
    for (const locale of ["en", "fr"]) {
      vi.advanceTimersByTime(1_000)
      expect(await send(MESSAGE, { formId: "contact", locale, marks: marksOf(locale) })).toBeNull()
    }
    expect((await stored()).slice(1)).toMatchObject([
      { form: "contact", pageId, sourceLocale: "en", senderEmail: "ada@example.test", lines: [{ name: "name", label: "Full name (required)", value: "Ada" }, { name: "email", label: "Email (required)" }, { name: "message", label: "Message (required)" }] },
      { form: "contact", sourceLocale: "fr", lines: [{ label: "Nom complet (obligatoire)" }, { label: "E-mail (obligatoire)" }, { label: "Message (obligatoire)" }] },
    ])
    expect(await emails(t)).toHaveLength(2)
    const { page } = await owner.query(api.cms.formSubmissions.listForAdminPaginated, { form: "contact", paginationOpts: { numItems: 10, cursor: null } })
    expect(page.map(({ sourceLocale, formName, start }) => [sourceLocale, formName, start])).toEqual([
      ["fr", null, `Ada · ${MESSAGE.message}`], ["en", null, `Ada · ${MESSAGE.message}`], ["fr", null, "Bo · An older message"],
    ])
    expect(await owner.query(api.cms.formSubmissions.listFormsForAdmin, {})).toEqual([{ form: "contact", name: null, deleted: false }])
    expect(await owner.query(api.cms.formSubmissions.getForAdmin, { id: page[2]!._id })).toMatchObject({
      formName: null, senderEmail: "bo@example.test", page: "/fr/contact",
      lines: [{ name: "name", label: "Nom", kind: "text", value: "Bo" }, { name: "email", label: "E-mail", kind: "email", value: "BO@example.test" }, { name: "message", label: "Message", kind: "longText", value: "An older message" }],
    })
  })

  test("a message of fewer than ten characters is refused, as before", blockProfile(["contact-form"]), async () => {
    const { send, stored } = await site(["en"], { type: "contact-form", of: { en: { heading }, fr: {} } })
    expect(await send({ ...MESSAGE, message: "Hello" }, { formId: "contact", marks: marksOf("en") })).toEqual({ kind: "answers", problems: { message: "tooShort" } })
    expect(await stored()).toEqual([])
  })
})

describe("the owner gets the answers by email", () => {
  test("one email for one stored form, also when the visitor pressed twice: each question with its answer, and a reply goes to the visitor", async () => {
    vi.setSystemTime(new Date("2027-01-08T09:30:00Z"))
    const { t, send, stored } = await site(["en", "fr"])
    await turnEmailOn(t)
    const answers = { name: "Zoé", email: "ZOE@example.test", message: "" }
    await Promise.all([send(answers, { locale: "fr", key: "k1" }), send(answers, { locale: "fr", key: "k1" })])
    const [entry] = await stored(), sent = await emails(t)
    expect(entry).toMatchObject({ notifyStatus: "pending", notifyAttempts: 0, notifyRunId: sent[0]!.runId })
    expect(sent.map(({ message }) => message)).toEqual([{
      to: "owner@example.test", replyTo: "zoe@example.test", subject: "New message: Fixture Inputs",
      text: `Votre nom\nZoé\n\nE-mail\nZOE@example.test\n\nMessage\n(no answer)\n\nForm: Fixture Inputs\nPage: /fr/contact\nLocale: fr\nAt: January 8, 2027 at 09:30\n\n— Submission ID: ${entry!._id}`,
    }])
  })

  test.each(["email_off", "email_not_configured", "owner_email_unavailable"])("the answers are stored and no email goes out: %s", async (reason) => {
    const { t, send, stored } = await site()
    if (reason !== "email_not_configured") await turnEmailOn(t)
    await t.run(async (ctx) => {
      if (reason === "owner_email_unavailable") await ctx.db.patch("cmsOwner", (await ctx.db.query("cmsOwner").first())!._id, { notificationEmail: undefined })
      if (reason !== "email_off") return
      const state = (await ctx.db.query("cmsModuleState").first())!
      await ctx.db.patch("cmsModuleState", state._id, { enabledModules: state.enabledModules.filter(({ moduleId }) => moduleId !== "email") })
    })
    const refusal = await send()
    // Form needs Email: with Email off the site has no form, as with the contact form.
    if (reason === "email_off") expect(refusal).toEqual({ kind: "unavailable" })
    expect(await stored()).toMatchObject(reason === "email_off" ? [] : [{ notifyStatus: "failed", notifyError: reason, lines: [{ value: "Ada" }, {}, {}] }])
    expect(await emails(t)).toEqual([])
  })
})

describe("a form in a panel of the main menu", () => {
  const formBlock = (locale: "en" | "fr", id = "menu-form", more: object = {}) => ({ id, type: FIXTURE_INPUTS_TYPE, enabled: true, primary: TEXTS[locale], ...more })
  const item = (id: string, blocks: Record<string, ReturnType<typeof formBlock>[]>, more: object = {}) =>
    ({ id, label: { en: id, fr: id }, panel: { columns: 1, sections: [], blocks }, ...more }) as NavItem
  const QUOTE = item("quote", { en: [formBlock("en")], fr: [formBlock("fr")] })
  async function menuSite(languages?: ("en" | "fr")[], nav = [QUOTE]) {
    const made = await site(languages)
    const save = async (next: NavItem[]) => made.t.run(async (ctx) => {
      const menu = await ctx.db.query("menus").first()
      if (menu) await ctx.db.patch("menus", menu._id, { nav: next })
      else await ctx.db.insert("menus", { slug: "primary", nav: next, updatedAt: 1 })
    })
    await save(nav)
    const sendMenu = (answers?: Record<string, string>, more: Parameters<typeof made.send>[1] = {}) =>
      made.send(answers, { pageId: undefined, menu: "quote", blockId: "menu-form", ...more })
    return { ...made, save, sendMenu }
  }

  test("a language that waits for its home page takes no message, of a page or of the menu", async () => {
    const { t, send, sendMenu, stored } = await menuSite(["en", "fr"])
    await t.run(async (ctx) => {
      const pageId = (await ctx.db.query("siteSettings").first())!.homePageId!
      const home = await ctx.db.query("pageLocalePublicationStates").withIndex("by_pageId_and_locale", (q) => q.eq("pageId", pageId).eq("locale", "fr")).unique()
      await ctx.db.patch("pageLocalePublicationStates", home!._id, { hasCurrentSnapshot: false, currentSnapshotId: undefined })
    })
    expect([await send(ANSWERS, { locale: "fr" }), await sendMenu(ANSWERS, { locale: "fr" })]).toEqual([unavailable, unavailable])
    expect(await stored()).toEqual([])
    expect([await send(), await sendMenu()]).toEqual([null, null])
  })

  test("is stored in both languages under its form, and the Inbox and the email say that it came from the menu", async () => {
    const { t, owner, sendMenu, stored } = await menuSite(["en", "fr"])
    await turnEmailOn(t)
    expect([await sendMenu(), await sendMenu(ANSWERS, { locale: "fr" })]).toEqual([null, null])
    const rows = await stored()
    expect(rows).toMatchObject([
      { form: fixtureInputsDef.formId, sourceLocale: "en", senderEmail: "ada@example.test", lines: [{ label: "Your name", value: "Ada" }, {}, {}] },
      { form: fixtureInputsDef.formId, sourceLocale: "fr", lines: [{ label: "Votre nom" }, {}, {}] },
    ])
    for (const row of rows) expect(row).not.toHaveProperty("pageId")
    const opened = await owner.query(api.cms.formSubmissions.getForAdmin, { id: rows[0]!._id })
    expect(opened).toMatchObject({ fromMenu: true })
    expect(opened).not.toHaveProperty("page")
    expect((await emails(t))[0]!.message!.text).toContain("\nPage: Main navigation\n")
  })

  test("with one language, and with the same form on a page: each place keeps its own", async () => {
    const { send, sendMenu, stored, pageId } = await menuSite()
    expect([await send(ANSWERS, { key: "k" }), await sendMenu(ANSWERS, { key: "k" }), await sendMenu(ANSWERS, { key: "k" })]).toEqual([null, null, null])
    expect((await stored()).map((row) => "pageId" in row && row.pageId)).toEqual([pageId, false])
  })

  test("a copied block has the same identifier in two panels, and the same key is not the same send", async () => {
    const { sendMenu, stored } = await menuSite(["en"], [QUOTE, item("help", { en: [formBlock("en")] })])
    expect([await sendMenu(ANSWERS, { key: "k" }), await sendMenu(ANSWERS, { key: "k", menu: "help" })]).toEqual([null, null])
    expect(await stored()).toHaveLength(2)
  })

  const unavailable = { kind: "unavailable" }
  test.each<[string, NavItem[], object, object]>([
    ["an item that is not in the menu", [], {}, unavailable],
    ["an item that is switched off", [{ ...QUOTE, isDisabled: true }], {}, unavailable],
    ["an item without words in this language", [{ ...QUOTE, label: { fr: "Devis" } }], {}, unavailable],
    ["a block that was removed from the panel", [item("quote", { en: [formBlock("en", "other")], fr: [formBlock("fr")] })], {}, unavailable],
    ["a block that is hidden", [item("quote", { en: [formBlock("en", "menu-form", { enabled: false })] })], {}, unavailable],
    ["a block of another panel", [QUOTE, item("help", { en: [formBlock("en", "help-form")] })], { blockId: "help-form" }, unavailable],
    ["a form of a page, sent as one of the menu", [QUOTE], { blockId: "form-1" }, unavailable],
    ["another form than the one in the panel", [QUOTE], { formId: "form-000000000000" }, unavailable],
    ["a language that the site does not have now", [QUOTE], { locale: "fr" }, unavailable],
    ["a question that the owner changed in the menu", [item("quote", { en: [formBlock("en", "menu-form", { primary: { ...TEXTS.en, nameLabel: "Full name" } })] })], {}, { kind: "updated", problems: { name: "changed" } }],
  ])("nothing is stored: %s", async (_case, nav, more, refusal) => {
    const { sendMenu, stored } = await menuSite(["en"], nav)
    expect(await sendMenu(ANSWERS, more)).toEqual(refusal)
    expect(await stored()).toEqual([])
  })

  test("nothing is stored while the Form module is off, and a call without a place is refused", async () => {
    const { t, sendMenu, stored } = await menuSite()
    expect(await sendMenu(ANSWERS, { menu: undefined })).toEqual(unavailable)
    await t.run(async (ctx) => { await ctx.db.patch("cmsModuleState", (await ctx.db.query("cmsModuleState").first())!._id, { enabledModules: [] }) })
    expect(await sendMenu()).toEqual(unavailable)
    expect(await stored()).toEqual([])
  })
})

describe("the Inbox holds the entries of every form", () => {
  type Row = Doc<"formSubmissions">
  const own = (pageId: Id<"pages">, more: Partial<Extract<Row, { lines: unknown }>> = {}) => ({
    form: fixtureInputsDef.formId, formName: "Quote", pageId, sourceLocale: "en", sendKey: "k", schemaVersion: 7, createdAt: Date.now(), senderEmail: "ada@example.test",
    lines: [{ name: "name", label: "Your name", kind: "text" as const, value: "Ada" }, { name: "email", label: "Email", kind: "email" as const, value: "ADA@example.test" }, { name: "message", label: "Message", kind: "longText" as const, value: "Two\nlines" }], ...more,
  })
  const old = (more: Partial<Extract<Row, { payload: unknown }>> = {}) => ({
    form: "contact" as const, payload: { name: "Bo", email: "BO@example.test", message: "An older message" }, senderEmail: "bo@example.test",
    notifyStatus: "failed" as const, notifyAttempts: 0, schemaVersion: 7, createdAt: Date.now(), ...more,
  })
  /** One entry after the other, as visitors send them. */
  async function inbox() {
    const made = await site(["en", "fr"])
    const add = async (...rows: (ReturnType<typeof own> | ReturnType<typeof old>)[]) => {
      const ids: Id<"formSubmissions">[] = []
      for (const row of rows) { vi.advanceTimersByTime(1_000); ids.push(await made.t.run((ctx) => ctx.db.insert("formSubmissions", { ...row, createdAt: Date.now() }))) }
      return ids
    }
    type Filter = { status?: "all" | "unread" | "failed"; form?: string; email?: string }
    const page = (filter: Filter = {}, cursor: string | null = null, numItems = 10) =>
      made.owner.query(api.cms.formSubmissions.listForAdminPaginated, { ...filter, paginationOpts: { numItems, cursor } })
    return { ...made, add, page, found: async (filter: Filter) => (await page(filter)).page.map(({ _id }) => _id) }
  }

  // Its list reads `payload.name`, `payload.email` and `payload.message`, its detail page also `sourcePath`.
  test("an Inbox of 0.6.8 that is still open shows each message, also those of the new forms", async () => {
    const { owner, add, page, pageId } = await inbox()
    const consent = { name: "terms", label: "Terms", kind: "consent" as const, checked: true }
    const line = (name: string, value: string) => ({ name, label: name, kind: "text" as const, value })
    await add(
      old({ sourcePath: "/en/contact" }),
      own(pageId, { form: "contact" }),
      own(pageId, { senderEmail: undefined, lines: [line("company", "Acme"), line("size", "x".repeat(900)), consent] }))
    const wanted = [
      { payload: { name: "Quote", email: "", message: expect.stringMatching(/^company: Acme\nsize: x+/) } },
      { payload: { name: "Ada", email: "ada@example.test", message: "Two\nlines" } },
      { payload: { name: "Bo", email: "BO@example.test", message: "An older message" }, sourcePath: "/en/contact" },
    ]
    const listed = (await page()).page
    expect(listed).toMatchObject(wanted)
    expect(await owner.query(api.cms.formSubmissions.listForAdmin, {})).toMatchObject(wanted)
    // The list stays small, and the opened entry has all of it.
    expect(listed[0]!.payload.message.length).toBeLessThanOrEqual(200)
    const opened = await Promise.all(listed.map(({ _id }) => owner.query(api.cms.formSubmissions.getForAdmin, { id: _id })))
    expect(opened).toMatchObject(wanted)
    expect(opened[0]!.payload.message).toMatch(/x{900}\nTerms: Agreed$/)
  })

  test("both kinds stand in one list, newest first, over more than one page", async () => {
    const { add, page, pageId } = await inbox()
    const [a, b, c, d, e] = await add(old(), own(pageId), old(), own(pageId, { senderEmail: undefined }), own(pageId))
    const first = await page({}, null, 2), second = await page({}, first.continueCursor, 2), third = await page({}, second.continueCursor, 2)
    expect([first, second, third].map((one) => one.page.map(({ _id }) => _id))).toEqual([[e, d], [c, b], [a]])
    // The list gets the start of the answers only, without the address that it shows beside it.
    expect(first.page[0]).toMatchObject({ formName: "Quote", senderEmail: "ada@example.test", start: "Ada · Two\nlines" })
    expect(first.page[0]).not.toHaveProperty("lines")
    expect(first.page[1]).not.toHaveProperty("senderEmail")
    expect(second.page[0]).toMatchObject({ formName: null, senderEmail: "bo@example.test", start: "Bo · An older message" })
  })

  test("a form, a status and both together find the few entries among many, on the first page", async () => {
    const { add, found, pageId } = await inbox()
    const [unread, failed] = await add(
      own(pageId, { form: "form-quote", notifyStatus: "sent" }),
      own(pageId, { form: "form-quote", notifyStatus: "failed", readAt: 1 }))
    const contact = await add(old({ notifyStatus: "sent", readAt: 1 }))
    await add(...Array.from({ length: 30 }, () => own(pageId, { notifyStatus: "sent", readAt: 1 })))
    expect(await found({ form: "form-quote" })).toEqual([failed, unread])
    expect(await found({ form: "contact" })).toEqual(contact)
    expect(await found({ status: "unread" })).toEqual([unread])
    expect(await found({ status: "failed" })).toEqual([failed])
    expect(await found({ form: "form-quote", status: "unread" })).toEqual([unread])
    expect(await found({ form: "form-quote", status: "failed" })).toEqual([failed])
    expect(await found({ form: "contact", status: "failed" })).toEqual([])
  })

  test("an address finds old and new entries, in capital letters too, and goes together with the filters", async () => {
    const { add, found, pageId } = await inbox()
    const [first, , last] = await add(own(pageId, { senderEmail: "bo@example.test" }), own(pageId), old())
    expect(await found({ email: " Bo@Example.test " })).toEqual([last, first])
    expect(await found({ email: "bo@example.test", form: "contact" })).toEqual([last])
    expect(await found({ email: "bo@example.test", status: "failed" })).toEqual([last])
    expect(await found({ email: "bo" })).toEqual([])
  })

  test("the filter names each form that has entries: two with one name stay two, and a form without its block is deleted", async () => {
    const { owner, add, pageId } = await inbox()
    await add(old(), own(pageId, { formName: "Old name" }), own(pageId), own(pageId, { form: "form-gone", formName: "Quote" }))
    expect(await owner.query(api.cms.formSubmissions.listFormsForAdmin, {})).toEqual([
      { form: "form-gone", name: "Quote", deleted: true },
      { form: fixtureInputsDef.formId, name: "Quote", deleted: false },
      { form: "contact", name: null, deleted: false },
    ])
  })

  test("an entry stays readable when its page, its language or its form is gone", async () => {
    const { t, owner, add, pageId } = await inbox()
    const [id, french, gone] = await add(own(pageId), own(pageId, { sourceLocale: "fr" }), own(pageId, { sourceLocale: "de", form: "form-gone" }))
    const open = (one = id!) => owner.query(api.cms.formSubmissions.getForAdmin, { id: one })
    expect(await open()).toMatchObject({ page: "/contact", sourceLocale: "en", lines: [{ label: "Your name", value: "Ada" }, {}, { value: "Two\nlines" }] })
    expect(await open()).not.toHaveProperty("sendKey")
    expect(await open(french)).toMatchObject({ page: "/fr/contact" })
    // No page in this language any more: its name stands there, not an address that leads nowhere.
    expect(await open(gone)).toMatchObject({ page: "contact", sourceLocale: "de", lines: [{}, {}, {}] })
    await owner.mutation(api.cms.publication.archivePage, { pageId, expectedLifecycleGeneration: 1 })
    expect(await open()).toMatchObject({ page: "contact" })
    await t.run((ctx) => ctx.db.patch("pages", pageId, { deletedAt: 1 }))
    expect(await open()).toMatchObject({ page: null, lines: [{}, {}, {}] })
  })

  test("counts, read and delete take both kinds; delete also erases the emails of the entry", async () => {
    const { t, owner, add, send, stored } = await inbox()
    await add(old())
    await turnEmailOn(t)
    await send()
    const counts = () => owner.query(api.cms.formSubmissions.getCounts, {}), id = (await stored()).at(-1)!._id
    expect(await counts()).toEqual({ total: 2, unread: 2, failed: 1 })
    await owner.mutation(api.cms.formSubmissions.markRead, { id, read: true })
    expect(await counts()).toEqual({ total: 2, unread: 1, failed: 1 })
    expect(await emails(t)).toHaveLength(1)
    await owner.mutation(api.cms.formSubmissions.remove, { id })
    expect(await counts()).toEqual({ total: 1, unread: 1, failed: 1 })
    expect(await emails(t)).toEqual([])
  })

  test("twenty forms of the largest size do not stop the count that every admin page shows", async () => {
    const { owner, add, pageId } = await inbox()
    const lines = [{ name: "message", label: "Message", kind: "longText" as const, value: "x".repeat(490_000) }]
    await add(...Array.from({ length: 20 }, () => own(pageId, { lines })))
    // A Convex query reads at most 16 MiB, and the three counts share it.
    expect(await owner.query(api.cms.formSubmissions.getCounts, {})).toEqual({ total: 9, unread: 9, failed: 0 })
  })

  test("an entry from before the emails of these forms is sent by \"send again\", in the language of the site", async () => {
    const { t, owner, add, pageId } = await inbox()
    await turnEmailOn(t)
    const [id, silent] = await add(own(pageId, { formName: "Quote\r\nBcc: other@example.test" }), own(pageId, { senderEmail: undefined }))
    const again = (one = id!) => owner.mutation(api.cms.formSubmissions.sendAgain, { id: one, expectedResendCount: 0 })
    expect(await again()).toEqual({ status: "queued" })
    expect(await again()).toEqual({ status: "blocked", reason: "stale" })
    await t.run(async (ctx) => {
      await ctx.db.patch("siteSettings", (await ctx.db.query("siteSettings").first())!._id, { defaultLocale: "fr" })
      await ctx.db.patch("siteLanguageAuthority", (await ctx.db.query("siteLanguageAuthority").first())!._id, { currentLocale: "fr" })
      await ctx.db.patch("pages", pageId, { deletedAt: 1 })
    })
    expect(await again(silent)).toEqual({ status: "queued" })
    const [first, second] = (await emails(t)).map(({ message }) => message!)
    expect(first).toMatchObject({ subject: "New message: Quote Bcc: other@example.test", replyTo: "ada@example.test" })
    expect(second).toMatchObject({ subject: "Nouveau message : Quote", text: expect.stringMatching(/Formulaire : Quote\nPage : \(page supprimée\)\nLangue : en\nReçu le : /) })
    // No address to answer to: the email has no reply address either.
    expect(second).not.toHaveProperty("replyTo")
  })

  test("answers that are longer than an email may be are cut, and the email says where the rest is", async () => {
    const { t, owner, add, pageId } = await inbox()
    await turnEmailOn(t)
    const [id] = await add(own(pageId, { lines: [{ name: "message", label: "Story", kind: "longText", value: "\u{1F600}".repeat(120_000) }] }))
    expect(await owner.mutation(api.cms.formSubmissions.sendAgain, { id: id!, expectedResendCount: 0 })).toEqual({ status: "queued" })
    const { text } = (await emails(t))[0]!.message!
    expect(text.length).toBeLessThanOrEqual(200_000)
    // No half of an emoji: `isWellFormed` is not in the library that convex/tsconfig.json names.
    expect(text).not.toMatch(/\p{Surrogate}/u)
    expect(text).toContain("The answers are too long for one email. Read the rest in the Inbox.\n\nForm: Quote")
  })
})
