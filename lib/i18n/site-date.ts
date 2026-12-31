import { isValidTimeZone } from "./time-zone"

/** A day, then perhaps a time, then perhaps a zone. */
const STORED = /^\d{4}-\d{2}-\d{2}(?:T([\d:.]+)(Z|[+-]\d\d:?\d\d)?)?$/i

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** How far the clock of the site is ahead of UTC at a moment; 0 without a time zone. */
function clockOffset(at: number, timeZone?: string | null): number {
  if (!isValidTimeZone(timeZone)) return 0
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).format(at)
  const [, sign, hours, minutes] = /GMT([+-])(\d\d):(\d\d)/.exec(name) ?? []
  return hours ? Number(`${sign}1`) * (Number(hours) * 60 + Number(minutes)) * MINUTE : 0
}

/**
 * The moment of a stored date. A day alone is its first minute, and a time
 * without a zone is that hour, where the site is (UTC without a time zone).
 * On the day that the clock changes: of an hour that comes twice, the first
 * one; an hour that is skipped counts on from before the change (2:30 is 3:30).
 * Undefined for a value that is empty or cannot be read.
 */
export function siteDateMoment(value: unknown, timeZone?: string | null): number | undefined {
  const stored = typeof value === "string" ? STORED.exec(value.trim()) : null
  if (!stored) return undefined
  const [text, time, zone] = stored
  const written = Date.parse(time && !zone ? `${text}Z` : text)
  if (Number.isNaN(written)) return undefined
  if (zone) return written
  const before = clockOffset(written - DAY, timeZone)
  const after = clockOffset(written + DAY, timeZone)
  const changed = clockOffset(written - before, timeZone) !== before && clockOffset(written - after, timeZone) === after
  return written - (changed ? after : before)
}

/** A stored moment as the clock of the site shows it, for a `datetime-local` field. A value without a zone stays as written. */
export function siteClock(stored: string, timeZone?: string | null): string {
  const at = STORED.exec(stored)?.[2] ? Date.parse(stored) : NaN
  return (Number.isNaN(at) ? stored : new Date(at + clockOffset(at, timeZone)).toISOString()).slice(0, 16)
}

/**
 * The text of a stored date, the same on every server and in every browser.
 * A date with a time is a moment: it shows in the time zone of the site (UTC
 * without one). A day alone, and a time stored without a zone, show as written.
 * `options` replaces the whole form; the zone stays. A value that is empty or
 * cannot be read gives "".
 */
export function formatSiteDate(
  value: unknown,
  site: { locale: string; timeZone?: string | null },
  options?: Omit<Intl.DateTimeFormatOptions, "timeZone">
): string {
  const stored = typeof value === "string" ? STORED.exec(value.trim()) : null
  if (!stored) return ""
  const [text, time, zone] = stored
  const at = new Date(time && !zone ? `${text}Z` : text)
  if (Number.isNaN(at.getTime())) return ""
  return new Intl.DateTimeFormat(site.locale, {
    ...(options ?? { dateStyle: "long", ...(time ? { timeStyle: "short", hourCycle: "h23" } : {}) }),
    timeZone: zone && isValidTimeZone(site.timeZone) ? site.timeZone : "UTC",
  }).format(at)
}
