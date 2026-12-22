import { existsSync, readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { SUPPORTED_LOCALES } from "@/lib/i18n/config"
import { contactFormSchema, contactFormIdSchema, contactPayloadSchema, contactStorageValidator, contactRefusalText, contactFieldErrorText, contactErrorCountText, CONTACT_FIELDS, CONTACT_LIMITS, type ContactFormInput } from "./contact"

describe("contactFormSchema", () => {
  test("normalizes a valid contact submission", () => {
    expect(
      contactFormSchema.parse({
        name: "  Ada Lovelace  ",
        email: "  ADA@EXAMPLE.COM  ",
        message: "  Please tell me more about formulacms.  ",
        x_f7k2: "",
      })
    ).toEqual({
      name: "Ada Lovelace",
      email: "ADA@EXAMPLE.COM",
      message: "Please tell me more about formulacms.",
      x_f7k2: "",
    })
  })

  const validInput: ContactFormInput = {
    name: "Ada Lovelace",
    email: "ADA@EXAMPLE.COM",
    message: "Please tell me more about formulacms.",
    x_f7k2: "",
  }

  test.each(["name", "email", "message"] as const)(
    "requires %s even when a caller bypasses the client form",
    (field) => {
      const input: Partial<ContactFormInput> = { ...validInput }
      delete input[field]
      expect(contactFormSchema.safeParse(input).success).toBe(false)
    }
  )

  test.each([
    ["whitespace-only name", { name: "   " }],
    ["overlong name", { name: "n".repeat(CONTACT_LIMITS.nameMax + 1) }],
    ["invalid email", { email: "ada@exam_ple.com" }],
    ["overlong email", { email: "a".repeat(CONTACT_LIMITS.emailMax + 1) }],
    ["short message after trimming", { message: "  short  " }],
    ["overlong message", { message: "m".repeat(CONTACT_LIMITS.messageMax + 1) }],
    ["overlong honeypot", { x_f7k2: "h".repeat(CONTACT_LIMITS.honeypotMax + 1) }],
  ] as const)("rejects %s", (_label, overrides) => {
    expect(
      contactFormSchema.safeParse({ ...validInput, ...overrides }).success
    ).toBe(false)
  })

  test("accepts the authored length boundaries without changing email case", () => {
    const email =
      `${"A".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`
    expect(email).toHaveLength(CONTACT_LIMITS.emailMax)
    expect(
      contactFormSchema.parse({
        name: "n".repeat(CONTACT_LIMITS.nameMax),
        email,
        message: "m".repeat(CONTACT_LIMITS.messageMax),
        x_f7k2: "h".repeat(CONTACT_LIMITS.honeypotMax),
      }).email
    ).toBe(email)
    expect(() =>
      contactFormSchema.parse({
        ...validInput,
        name: "n".repeat(CONTACT_LIMITS.nameMin),
        message: "m".repeat(CONTACT_LIMITS.messageMin),
      })
    ).not.toThrow()
  })
})

test("freezes the one stored contact payload and the extensible form-id union", () => {
  expect(Object.keys(contactPayloadSchema.shape).sort()).toEqual(["email", "message", "name"])
  expect(CONTACT_FIELDS.map((field) => field.name)).toEqual(["name", "email", "message"])
  expect(contactFormIdSchema.options.map((arm) => arm.value)).toEqual(["contact"])
  expect(contactFormIdSchema.safeParse("unknown").success).toBe(false)
})

test.each(SUPPORTED_LOCALES)("uses locale plural rules for retry minutes (%s)", (locale) => {
  const copy = { ...getPublicMessages(locale).contactForm, submitLabel: "" }
  for (const [retryAfter, minutes] of [[1, 1], [60_001, 2], [240_001, 5]] as const) {
    const text = contactRefusalText({ kind: "throttled", retryAfter }, locale, copy)
    expect(text).toContain(String(minutes))
    expect(text).not.toContain("{")
    const forms: Record<string, string[]> = { pl: ["minutę", "minuty", "minut"], ru: ["минуту", "минуты", "минут"] }
    if (forms[locale]) expect(text).toContain(`${minutes} ${forms[locale][[1, 2, 5].indexOf(minutes)]}`)
    if (locale === "en" || locale === "fr") expect(text).toContain(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`)
  }
})

test.each([" en ", "FR-ca", "not_a_locale", "ar", ""])("retry plural selection follows the catalogue fallback for %s", (locale) => {
  const copy = { ...getPublicMessages(locale).contactForm, submitLabel: "" }
  const text = contactRefusalText({ kind: "throttled", retryAfter: 1 }, locale, copy)
  expect(text).toContain("1 minute")
  expect(text).not.toContain("{")
})

test("fixed throttle copy fallback retains the actual wait without a placeholder", () => {
  const copy = { ...getPublicMessages("en").contactForm, submitLabel: "", throttledError: { other: "Please wait." } }
  expect(contactRefusalText({ kind: "throttled", retryAfter: 60_001 }, "en", copy)).toBe("Please wait. (2 min)")
})

test("storage and submit list the same keys without sharing submit constraints", () => {
  expect(Object.keys(contactStorageValidator.fields).sort()).toEqual(Object.keys(contactPayloadSchema.shape).sort())
  expect(Object.values(contactStorageValidator.fields).map((field) => [field.kind, field.isOptional])).toEqual([
    ["string", "required"], ["string", "required"], ["string", "required"],
  ])
})

test.each(["en", "fr"] as const)("stored field keys are explicit and independent of labels (%s)", (locale) => {
  expect(CONTACT_FIELDS.map(({ name }) => name)).toEqual(["name", "email", "message"])
  for (const { name: key } of CONTACT_FIELDS) {
    expect({ ...getPublicMessages(locale).contactForm, submitLabel: "" }[`${key}Label`]).not.toBe(key)
    expect(contactStorageValidator.fields).toHaveProperty(key)
  }
})

test.each(["en", "fr"] as const)("pure refusal and field text mapping (%s)", (locale) => {
  const copy = { ...getPublicMessages(locale).contactForm, submitLabel: "" }
  for (const [kind, key] of [["validation", "formError"], ["unavailable", "unavailableError"], ["network", "networkError"]] as const) {
    expect(contactRefusalText({ kind }, locale, copy)).toBe(copy[key])
  }
  for (const { name: key } of CONTACT_FIELDS) expect(contactFieldErrorText(key, copy)).toBe(copy[`${key}Error`])
  expect(contactErrorCountText(1, locale, copy)).toBe(locale === "fr" ? "1 erreur." : "1 error.")
})

test("public form files keep direct native actions and no React Hook Form dependency", () => {
  for (const path of ["lib/forms/contact-form-client.tsx", "components/blocks/contact-form-client.tsx", "components/blocks/contact-form.tsx", "app/(public)/[locale]/_actions/contact.ts", "lib/forms/contact.ts"].filter((path) => existsSync(path))) {
    const source = readFileSync(path, "utf8")
    expect(source).not.toMatch(/from ["'](?:react-hook-form|@hookform\/resolvers)/)
  }
  expect(readFileSync("lib/forms/contact.ts", "utf8")).not.toMatch(/from ["']react["']/)
})

test("all supported languages provide every fixed contact text", () => {
  const reference = getPublicMessages("en").contactForm
  for (const locale of SUPPORTED_LOCALES) {
    const copy = getPublicMessages(locale).contactForm
    expect(Object.keys(copy).sort()).toEqual(Object.keys(reference).sort())
    for (const [key, value] of Object.entries(copy)) {
      if (key === "errorCount" || key === "throttledError") {
        expect(Object.keys(value).sort()).toEqual(["few", "many", "one", "other"])
        for (const text of Object.values(value)) expect(text).toContain(key === "errorCount" ? "{count}" : "{minutes}")
      }
      else expect(typeof value === "string" && value.length > 0).toBe(true)
    }
  }
})

test.each([["ru", 1, "ошибка"], ["ru", 2, "ошибки"], ["ru", 5, "ошибок"], ["pl", 1, "błąd"], ["pl", 2, "błędy"], ["pl", 5, "błędów"]] as const)("pluralizes %s count %i", (locale, count, word) => {
  expect(contactErrorCountText(count, locale, { ...getPublicMessages(locale).contactForm, submitLabel: "" })).toContain(word)
})
