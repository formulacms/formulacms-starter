import { existsSync, readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { contactFormSchema, contactFormIdSchema, contactPayloadSchema, contactStorageValidator, contactRefusalText, contactFieldErrorText, contactErrorCountText, CONTACT_COPY, CONTACT_FIELDS, CONTACT_LIMITS, type ContactFormInput } from "./contact"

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

test.each(["en", "fr"] as const)("uses the limiter wait rounded up to at least one minute (%s)", (locale) => {
  const copy = CONTACT_COPY[locale]
  for (const [retryAfter, minutes] of [[0, 1], [60_001, 2], [180_001, 4]]) {
    expect(contactRefusalText({ kind: "throttled", retryAfter: retryAfter! }, copy)).toContain(`${minutes} minutes`)
  }
})

// An authored sentence must not erase the engine-owned retry wait.
test("keeps the real wait when authored throttle copy omits its placeholder", () => {
  expect(contactRefusalText({ kind: "throttled", retryAfter: 60_001 }, { ...CONTACT_COPY.en, throttledError: "Please wait." })).toBe("Please wait. (2 min)")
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
    expect(CONTACT_COPY[locale][`${key}Label`]).not.toBe(key)
    expect(contactStorageValidator.fields).toHaveProperty(key)
  }
})

test.each(["en", "fr"] as const)("pure refusal and field text mapping (%s)", (locale) => {
  const copy = CONTACT_COPY[locale]
  for (const [kind, key] of [["validation", "formError"], ["unavailable", "unavailableError"], ["network", "networkError"]] as const) {
    expect(contactRefusalText({ kind }, copy)).toBe(copy[key])
  }
  for (const { name: key } of CONTACT_FIELDS) expect(contactFieldErrorText(key, copy)).toBe(copy[`${key}Error`])
  expect(contactErrorCountText(1, locale)).toBe(locale === "fr" ? "1 erreur." : "1 error.")
})

test("public form files keep direct native actions and no React Hook Form dependency", () => {
  for (const path of ["lib/forms/contact-form-client.tsx", "components/blocks/contact-form-client.tsx", "components/blocks/contact-form.tsx", "app/(public)/[locale]/_actions/contact.ts", "lib/forms/contact.ts"].filter((path) => existsSync(path))) {
    const source = readFileSync(path, "utf8")
    expect(source).not.toMatch(/from ["'](?:react-hook-form|@hookform\/resolvers)/)
  }
  expect(readFileSync("lib/forms/contact.ts", "utf8")).not.toMatch(/from ["']react["']/)
})
