import { isValidTimeZone } from "./time-zone"

/** A day, then perhaps a time, then perhaps a zone. */
const STORED = /^\d{4}-\d{2}-\d{2}(?:T([\d:.]+)(Z|[+-]\d\d:?\d\d)?)?$/i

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
