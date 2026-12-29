import { afterEach, expect, test, vi } from "vitest"
import { formatSiteDate } from "./site-date"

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
