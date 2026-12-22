import { describe, expect, test } from "vitest"
import { matchesTimeZone, timeZoneLabel } from "./time-zone-search"

const december = new Date("2026-12-04T12:00:00Z")
const july = new Date("2026-07-04T12:00:00Z")
describe("time zone labels", () => {
  test.each([
    ["Europe/Paris", december, "Paris (UTC+1)"],
    ["Europe/Paris", july, "Paris (UTC+2)"],
    ["Asia/Kolkata", december, "Kolkata (UTC+5:30)"],
    ["America/Argentina/Buenos_Aires", july, "Buenos Aires (UTC−3)"],
    ["UTC", december, "UTC (UTC+0)"],
  ])("formats %s", (zone, date, label) => expect(timeZoneLabel(zone, date).label).toBe(label))
})
describe("time zone search", () => {
  test.each([
    ["Europe/Paris", "Paris", true], ["America/New_York", "new york", true],
    ["America/New_York", "NEW_YORK", true], ["America/Sao_Paulo", "são paulo", true],
    ["Europe/Paris", "europe/par", true], ["Europe/Paris", "+1", true],
    ["Australia/Sydney", "+1", false], ["America/New_York", "UTC-5", true],
    ["America/St_Johns", "−3:30", true], ["Asia/Kolkata", "+5:30", true],
    ["Europe/Paris", "nonsense", false],
  ])("matches %s against %s", (zone, query, expected) => {
    const { label, offset } = timeZoneLabel(zone, december)
    expect(matchesTimeZone(zone, label, query, offset)).toBe(expected)
  })
})
