import { describe, expect, test } from "vitest"
import { createFormatter } from "next-intl"
import { adminDateTimeFormats, resolveTimePreferences } from "./time-preferences"
import { isValidTimeZone } from "./time-zone"
import { formatLocalDateTime, formatLocalDayAndTime, formatLocalTime, formatRetirementDate, isSameLocalDay, timePreferenceSamples, utcOffsetLabel } from "./local-date-format"

test.each([
  ["America/Toronto", "2026-12-04T12:00:00Z", "UTC−5"],
  ["America/Toronto", "2026-07-04T12:00:00Z", "UTC−4"],
  ["Asia/Kolkata", "2026-12-04T12:00:00Z", "UTC+5:30"],
  ["America/St_Johns", "2026-12-04T12:00:00Z", "UTC−3:30"],
  ["UTC", "2026-12-04T12:00:00Z", "UTC+0"],
])("zone offset for %s at %s is %s", (zone, at, expected) => {
  expect(utcOffsetLabel(zone, new Date(at))).toBe(expected)
})

describe("effective admin time preferences", () => {
  test("unset and old rows follow the stored site zone, 24-hour and Medium", () => {
    expect(resolveTimePreferences(null, "America/Toronto")).toEqual({ timeZone: "America/Toronto", clock: "h23", dateStyle: "medium" })
    expect(resolveTimePreferences({}, "Europe/Paris").timeZone).toBe("Europe/Paris")
  })
  test("saved preferences win, and invalid old values use the same defaults", () => {
    expect(resolveTimePreferences({ timeZone: "Asia/Tokyo", clock: "h12", dateStyle: "long" }, "America/Toronto")).toEqual({ timeZone: "Asia/Tokyo", clock: "h12", dateStyle: "long" })
    expect(resolveTimePreferences({ timeZone: "not/a-zone", clock: "bad", dateStyle: "bad" }, "Europe/Paris")).toEqual({ timeZone: "Europe/Paris", clock: "h23", dateStyle: "medium" })
    expect(resolveTimePreferences(null, null).timeZone).toBeUndefined()
  })
  test("one validity check accepts stored aliases and refuses invalid strings", () => {
    expect(isValidTimeZone("America/Montreal")).toBe(true)
    expect(isValidTimeZone("UTC")).toBe(true)
    expect(isValidTimeZone("not/a-zone")).toBe(false)
    expect(isValidTimeZone(null)).toBe(false)
  })
  test("today is the request's calendar day, including across UTC midnight", () => {
    const format = createFormatter({ locale: "en", timeZone: "America/Toronto", formats: adminDateTimeFormats({ clock: "h12", dateStyle: "long" }) })
    expect(isSameLocalDay(format, Date.parse("2026-12-04T04:55Z"), Date.parse("2026-12-03T23:30Z"))).toBe(true)
    expect(isSameLocalDay(format, Date.parse("2026-12-04T05:05Z"), Date.parse("2026-12-03T23:30Z"))).toBe(false)
    expect(formatRetirementDate(format, Date.UTC(2026, 11, 16))).toBe("December 16, 2026")
    expect(formatLocalDayAndTime(format, Date.parse("2026-12-04T04:55Z"))).toEqual({ date: "Thu, Dec 3", time: "11:55 PM" })
  })
  // Seat, 2026-12-04 (owner: "the  yes keep am/pm"): 12-hour has no leading zero in
  // every admin language; 24-hour keeps two digits; the date part keeps its dateStyle.
  test.each([
    ["en", "short", "12/4/26, 7:10 AM", "12/4/26, 07:10"],
    ["en", "medium", "Dec 4, 2026, 7:10 AM", "Dec 4, 2026, 07:10"],
    ["en", "long", "December 4, 2026 at 7:10 AM", "December 4, 2026 at 07:10"],
    ["fr", "short", "04/12/2026 7:10 AM", "04/12/2026 07:10"],
    ["fr", "medium", "4 déc. 2026, 7:10 AM", "4 déc. 2026, 07:10"],
    ["fr", "long", "4 décembre 2026 à 7:10 AM", "4 décembre 2026 à 07:10"],
  ] as const)("%s %s: 12-hour reads %s, 24-hour %s", (locale, dateStyle, twelve, twentyFour) => {
    const at = Date.parse("2026-12-04T12:10:00Z")
    const format = (clock: "h12" | "h23") => createFormatter({ locale, timeZone: "America/Toronto", formats: adminDateTimeFormats({ clock, dateStyle }) })
    expect(formatLocalDateTime(format("h12"), at)).toBe(twelve)
    expect(formatLocalTime(format("h12"), at)).toBe("7:10 AM")
    expect(formatLocalDateTime(format("h23"), at)).toBe(twentyFour)
    expect(formatLocalTime(format("h23"), at)).toBe("07:10")
    expect(timePreferenceSamples(locale, new Date(at), "America/Toronto")).toMatchObject({ h12: "7:10 AM", h23: "07:10" })
  })
  // Review 2026-12-04 (P2): other languages keep their own date and time; only
  // Intl's own two-digit 12-hour time becomes Intl's own numeric time.
  // Values come from the runtime's Intl data (ICU versions differ), so the
  // checks compare with Intl's own output instead of fixed strings.
  test.each([
    ["ru", "long"], ["de", "medium"], ["zh", "long"], ["ar", "short"], ["ja", "long"],
  ] as const)("%s %s keeps the language's own date and time", (locale, dateStyle) => {
    const at = Date.parse("2026-12-04T12:10:00Z")
    const intl = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "America/Toronto" }).format(at)
    const own = intl({ dateStyle, timeStyle: "short", hourCycle: "h12" })
    const padded = intl({ hour: "2-digit", minute: "2-digit", hourCycle: "h12" })
    const numeric = intl({ hour: "numeric", minute: "2-digit", hourCycle: "h12" })
    const format = (clock: "h12" | "h23") => createFormatter({ locale, timeZone: "America/Toronto", formats: adminDateTimeFormats({ clock, dateStyle }) })
    const twelve = formatLocalDateTime(format("h12"), at)
    expect(twelve).toContain(numeric)
    // Only the time changes: the rest is the language's own output.
    expect(twelve.replace(numeric, "")).toBe(own.includes(padded) && padded !== numeric ? own.replace(padded, "") : own.replace(numeric, ""))
    expect(formatLocalDateTime(format("h23"), at)).toBe(intl({ dateStyle, timeStyle: "short", hourCycle: "h23" }))
  })
  // Documented limit (coordinator, 2026-12-04): where Intl itself prints a
  // two-digit 12-hour hour for the numeric request (hr), the language's own
  // output is kept, leading zero included. By design, not a defect.
  test("hr keeps Intl's own 12-hour output", () => {
    const at = Date.parse("2026-12-04T12:10:00Z")
    const intl = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("hr", { ...options, timeZone: "America/Toronto" }).format(at)
    const format = createFormatter({ locale: "hr", timeZone: "America/Toronto", formats: adminDateTimeFormats({ clock: "h12", dateStyle: "long" }) })
    const numeric = intl({ hour: "numeric", minute: "2-digit", hourCycle: "h12" })
    expect(formatLocalDateTime(format, at)).toBe(intl({ dateStyle: "long", timeStyle: "short", hourCycle: "h12" }))
    expect(formatLocalTime(format, at)).toBe(numeric)
    expect(timePreferenceSamples("hr", new Date(at), "America/Toronto").h12).toBe(numeric)
  })
  test("without the two-digit time in the full output, the language's own output is kept", () => {
    const at = Date.parse("2026-12-04T12:10:00Z")
    const formats = adminDateTimeFormats({ clock: "h12", dateStyle: "medium" })
    const format = createFormatter({ locale: "fr", timeZone: "America/Toronto", formats: { dateTime: { ...formats.dateTime, paddedTime: { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h12" } } } })
    expect(formatLocalDateTime(format, at)).toBe(new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short", hourCycle: "h12", timeZone: "America/Toronto" }).format(at))
  })
})
