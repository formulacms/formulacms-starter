import { beforeEach, describe, expect, test, vi } from "vitest"
import { createFormatter } from "next-intl"
import { formatLocalDateTime, formatLocalTime } from "@/lib/i18n/local-date-format"
import en from "../messages/admin/en.json"
import fr from "../messages/admin/fr.json"

const mocks = vi.hoisted(() => ({ resolveAdminPreferences: vi.fn(), siteLabels: undefined as Record<string, { en: { singular: string; plural: string }; fr?: { singular: string; plural: string } }> | undefined }))

// The site owner names the content types of a site; this file gives such names where a case needs them.
vi.mock("@/convex/lib/contentTypes/registry.generated", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/convex/lib/contentTypes/registry.generated")>()), siteContentTypeLabels: undefined,
}))
vi.mock("@/lib/admin/content-types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin/content-types")>()
  return { ...actual, applySiteContentTypeLabels: (messages: Record<string, unknown>, locale: string) => actual.applySiteContentTypeLabels(messages, locale, mocks.siteLabels) }
})

vi.mock("next-intl/server", () => ({
  getRequestConfig: <T>(create: T) => create,
}))
vi.mock("@/lib/i18n/admin-locale", () => ({
  resolveAdminPreferences: mocks.resolveAdminPreferences,
}))

async function requestConfig() {
  const { default: create } = await import("./request")
  return (create as unknown as () => Promise<{ locale: string; messages: unknown; timeZone?: string; formats: ReturnType<typeof import("@/lib/i18n/time-preferences").adminDateTimeFormats> }>)()
}

beforeEach(() => {
  mocks.resolveAdminPreferences.mockReset()
  mocks.siteLabels = undefined
})

describe("admin request config", () => {
  test("loads the French admin dictionary", async () => {
    mocks.resolveAdminPreferences.mockResolvedValue({ locale: "fr", clock: "h23", dateStyle: "medium", timeZone: "America/Toronto" })
    await expect(requestConfig()).resolves.toMatchObject({ locale: "fr", messages: fr })
  })

  test("a language without an admin dictionary loads English locale and messages", async () => {
    mocks.resolveAdminPreferences.mockResolvedValue({ locale: "de", clock: "h23", dateStyle: "medium", timeZone: "America/Toronto" })
    await expect(requestConfig()).resolves.toMatchObject({ locale: "en", messages: en })
  })

  test("a failed locale lookup falls back to English", async () => {
    mocks.resolveAdminPreferences.mockRejectedValue(new Error("offline"))
    await expect(requestConfig()).resolves.toMatchObject({ locale: "en", messages: en })
  })
})

test.each(["en", "fr"] as const)("%s request formats apply every clock and date style without seconds", async (locale) => {
  for (const clock of ["h23", "h12"] as const) for (const dateStyle of ["short", "medium", "long"] as const) {
    mocks.resolveAdminPreferences.mockResolvedValue({ locale, clock, dateStyle, timeZone: "America/Toronto" })
    const config = await requestConfig()
    expect(config.timeZone).toBe("America/Toronto")
    expect(config.formats.dateTime.date).toEqual({ dateStyle })
    const format = createFormatter({ locale: config.locale, timeZone: config.timeZone, formats: config.formats })
    const at = new Date("2026-12-04T12:10:57Z")
    const expected = {
      en: { short: ["12/4/26, 7:10 AM", "12/4/26, 07:10"], medium: ["Dec 4, 2026, 7:10 AM", "Dec 4, 2026, 07:10"], long: ["December 4, 2026 at 7:10 AM", "December 4, 2026 at 07:10"] },
      fr: { short: ["04/12/2026 7:10 AM", "04/12/2026 07:10"], medium: ["4 déc. 2026, 7:10 AM", "4 déc. 2026, 07:10"], long: ["4 décembre 2026 à 7:10 AM", "4 décembre 2026 à 07:10"] },
    } as const
    expect(formatLocalDateTime(format, at)).toBe(expected[locale][dateStyle][clock === "h12" ? 0 : 1])
    expect(formatLocalTime(format, at)).toBe(clock === "h12" ? "7:10 AM" : "07:10")
  }
})
test("before setup, request configuration omits the zone rather than inventing UTC", async () => {
  mocks.resolveAdminPreferences.mockResolvedValue({ locale: "en", clock: "h23", dateStyle: "medium" })
  expect(await requestConfig()).not.toHaveProperty("timeZone")
})

test("mother request preserves the original dictionary object", async () => {
  mocks.resolveAdminPreferences.mockResolvedValue({ locale: "fr" })
  expect((await requestConfig()).messages).toBe(fr)
})

test.each(["en", "fr"] as const)("child request uses generated names in %s and English fallback", async (locale) => {
  mocks.siteLabels = {
    event: { en: { singular: "Event", plural: "Events" }, fr: { singular: "Événement", plural: "Événements" } },
    custom: { en: { singular: "Custom", plural: "Customs" } },
  }
  mocks.resolveAdminPreferences.mockResolvedValue({ locale })
  const config = await requestConfig()
  const messages = config.messages as typeof en
  expect(Reflect.get(messages.sidebar.contentType, "event")).toEqual(mocks.siteLabels.event[locale])
  expect(Reflect.get(messages.sidebar.contentType, "custom")).toEqual(mocks.siteLabels.custom.en)
  expect(messages.editor).toBe((locale === "fr" ? fr : en).editor)
})
