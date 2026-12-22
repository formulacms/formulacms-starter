import type { useFormatter } from "next-intl"
import { TWELVE_HOUR_TIME } from "./time-preferences"

type Formatter = ReturnType<typeof useFormatter>

/** All admin display strings use the request's named formats and zone. */
export function formatLocalDate(format: Formatter, value: Date | number): string {
  return format.dateTime(value, "date")
}

/**
 * The language's own date and time. For 12-hour, some languages print a
 * two-digit hour there ("4 déc. 2026, 07:10 AM", "上午07:10"); the time then
 * reads as the numeric hour ("7:10 AM"), as everywhere else. Both strings come
 * from Intl itself, so no digit or day-period pattern is matched. When the
 * full output does not contain the two-digit time, or both times are the same
 * (24-hour, or a language that is already numeric), it stays unchanged.
 */
export function formatLocalDateTime(format: Formatter, value: Date | number): string {
  const full = format.dateTime(value, "dateTime")
  const padded = format.dateTime(value, "paddedTime")
  const time = format.dateTime(value, "time")
  return padded !== time && full.includes(padded) ? full.replace(padded, () => time) : full
}

export function formatLocalTime(format: Formatter, value: Date | number): string {
  return format.dateTime(value, "time")
}

/** Two message parts, so each admin language controls their order. */
export function formatLocalDayAndTime(format: Formatter, value: Date | number) {
  return {
    date: format.dateTime(value, "dayAndMonth"),
    time: formatLocalTime(format, value),
  }
}

/** Retirement is a calendar day stored as UTC midnight, never a local instant. */
export function formatRetirementDate(format: Formatter, value: Date | number): string {
  return format.dateTime(value, "date", { timeZone: "UTC" })
}

export function isSameLocalDay(format: Formatter, a: Date | number, b: Date | number): boolean {
  return formatLocalDate(format, a) === formatLocalDate(format, b)
}

/** Account option previews use the same instant, locale and prospective zone. */
export function timePreferenceSamples(locale: string, now: Date, timeZone?: string) {
  const sample = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, ...(timeZone ? { timeZone } : {}) }).format(now)
  return {
    h23: sample({ timeStyle: "short", hourCycle: "h23" }),
    h12: sample(TWELVE_HOUR_TIME),
    short: sample({ dateStyle: "short" }),
    medium: sample({ dateStyle: "medium" }),
    long: sample({ dateStyle: "long" }),
  }
}

/**
 * The zone's offset from UTC at this instant: "UTC−5" (Toronto in winter),
 * "UTC−4" (summer), "UTC+5:30", "UTC+0". Owner 2026-12-04 (option b): the
 * Default time-zone label shows it. Intl only; "en-US" just yields the
 * parseable "GMT±h[:mm]" token, never visible text.
 */
export function utcOffsetLabel(timeZone: string, at: Date): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" })
    .formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "GMT"
  const offset = name.replace(/^GMT/, "")
  return `UTC${offset ? offset.replace("-", "−") : "+0"}`
}
