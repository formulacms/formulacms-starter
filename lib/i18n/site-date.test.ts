import { afterEach, expect, test, vi } from "vitest"
import { formatSiteDate, siteClock, siteDateMoment } from "./site-date"

afterEach(() => vi.unstubAllEnvs())
const montreal = { locale: "en", timeZone: "America/Montreal" }

test.each(["UTC", "America/Montreal", "Asia/Tokyo"])("on a server in %s the site zone and the written day decide", (server) => {
  vi.stubEnv("TZ", server)
  expect(formatSiteDate("2027-02-08T00:30:00Z", montreal)).toBe("February 7, 2027 at 19:30")
  expect(formatSiteDate("2027-02-08T00:30:00Z", { ...montreal, locale: "fr" })).toBe("7 février 2027 à 19:30")
  expect(formatSiteDate("2027-07-08T00:30:00.000Z", montreal)).toBe("July 7, 2027 at 20:30")
  expect(formatSiteDate("2027-02-07", montreal)).toBe("February 7, 2027")
  // A time stored without a zone shows as written, as the field of the admin does.
  expect(formatSiteDate("2027-02-07T19:30", montreal)).toBe("February 7, 2027 at 19:30")
})

test.each([undefined, null, "", "not/a-zone"])("a site with the zone %s shows UTC", (timeZone) => {
  expect(formatSiteDate("2027-02-08T00:30:00Z", { locale: "en", timeZone })).toBe("February 8, 2027 at 00:30")
})

test.each([undefined, null, "", " ", "soon", "soon 5", "1", "2027-13-45", "2027-02-07T99:99Z", {}])("%j shows nothing", (value) => {
  expect(formatSiteDate(value, montreal)).toBe("")
})

test("a form of its own keeps the zone of the site", () => {
  expect(formatSiteDate("2027-02-08T00:30:00Z", montreal, { weekday: "long", hour: "numeric", hourCycle: "h23" })).toBe("Sunday, 19")
})

test.each(["UTC", "America/Montreal", "Asia/Tokyo"])("on a server in %s a day alone starts at midnight where the site is", (server) => {
  vi.stubEnv("TZ", server)
  const moment = (value: unknown, timeZone?: string) => {
    const at = siteDateMoment(value, timeZone)
    return at === undefined ? undefined : new Date(at).toISOString()
  }
  expect(moment("2025-03-01", "America/Montreal")).toBe("2025-03-01T05:00:00.000Z")
  expect(moment("2025-03-01", "Asia/Tokyo")).toBe("2025-02-28T15:00:00.000Z")
  // The days on which the clock changes, before and after the change.
  expect(moment("2026-03-08", "America/Montreal")).toBe("2026-03-08T05:00:00.000Z")
  expect(moment("2026-03-08T04:00", "America/Montreal")).toBe("2026-03-08T08:00:00.000Z")
  expect(moment("2026-11-01", "America/Montreal")).toBe("2026-11-01T04:00:00.000Z")
  expect(moment("2025-03-01T15:00:00.000Z", "Asia/Tokyo")).toBe("2025-03-01T15:00:00.000Z")
  expect(moment("2025-03-01")).toBe("2025-03-01T00:00:00.000Z")
  expect(moment("soon", "America/Montreal")).toBeUndefined()
})

test.each([
  // Skipped: the later moment. Twice: the earlier one.
  ["America/Montreal", "2026-03-08T01:59", "2026-03-08T06:59:00.000Z", "2026-03-08T01:59"],
  ["America/Montreal", "2026-03-08T02:30", "2026-03-08T07:30:00.000Z", "2026-03-08T03:30"],
  ["America/Montreal", "2026-03-08T03:00", "2026-03-08T07:00:00.000Z", "2026-03-08T03:00"],
  ["America/Montreal", "2026-11-01T00:59", "2026-11-01T04:59:00.000Z", "2026-11-01T00:59"],
  ["America/Montreal", "2026-11-01T01:30", "2026-11-01T05:30:00.000Z", "2026-11-01T01:30"],
  ["America/Montreal", "2026-11-01T02:00", "2026-11-01T07:00:00.000Z", "2026-11-01T02:00"],
  ["Europe/Paris", "2026-03-29T02:30", "2026-03-29T01:30:00.000Z", "2026-03-29T03:30"],
  ["Europe/Paris", "2026-10-25T02:30", "2026-10-25T00:30:00.000Z", "2026-10-25T02:30"],
  ["Europe/Paris", "2026-10-25T03:00", "2026-10-25T02:00:00.000Z", "2026-10-25T03:00"],
  ["Australia/Lord_Howe", "2026-10-04T02:15", "2026-10-03T15:45:00.000Z", "2026-10-04T02:45"],
  ["Pacific/Auckland", "2026-04-05T02:30", "2026-04-04T13:30:00.000Z", "2026-04-05T02:30"],
  [undefined, "2026-03-08T02:30", "2026-03-08T02:30:00.000Z", "2026-03-08T02:30"],
  ["not/a-zone", "2026-03-08T02:30", "2026-03-08T02:30:00.000Z", "2026-03-08T02:30"],
])("in %s the typed time %s is the moment %s, and shows as %s", (timeZone, typed, moment, shown) => {
  vi.stubEnv("TZ", "Europe/Paris")
  const at = new Date(siteDateMoment(typed, timeZone)!).toISOString()
  expect(at).toBe(moment)
  expect(siteClock(at, timeZone)).toBe(shown)
})
