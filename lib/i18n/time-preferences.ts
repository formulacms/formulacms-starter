import { isValidTimeZone } from "./time-zone"

export type Clock = "h23" | "h12"
export type DateStyle = "short" | "medium" | "long"
export type TimePreferences = {
  timeZone?: string
  clock: Clock
  dateStyle: DateStyle
}

/** One default policy, including old rows and invalid saved preferences. */
export function resolveTimePreferences(
  saved: { timeZone?: unknown; clock?: unknown; dateStyle?: unknown } | null,
  siteTimeZone: unknown,
): TimePreferences {
  return {
    timeZone: isValidTimeZone(saved?.timeZone)
      ? saved.timeZone
      : isValidTimeZone(siteTimeZone) ? siteTimeZone : undefined,
    clock: saved?.clock === "h12" ? "h12" : "h23",
    dateStyle: saved?.dateStyle === "short" || saved?.dateStyle === "long"
      ? saved.dateStyle : "medium",
  }
}

/**
 * 12-hour time as Intl's numeric hour: "7:10 AM" in English and French (owner, 2026-12-04).
 * Documented limit (coordinator, 2026-12-04): some languages (for example hr, bs, lt) print
 * a two-digit hour even when the numeric hour is requested ("07:10 AM"). That is the
 * language's own convention and it wins; no string surgery removes the zero there.
 */
export const TWELVE_HOUR_TIME = { hour: "numeric", minute: "2-digit", hourCycle: "h12" } as const
/** The same time with a two-digit hour, as some languages print it inside a full date and time. */
const TWELVE_HOUR_PADDED_TIME = { hour: "2-digit", minute: "2-digit", hourCycle: "h12" } as const

/**
 * No zone override: next-intl applies the request's effective zone. `dateTime`
 * keeps each language's own date and time (dateStyle + timeStyle). `paddedTime`
 * lets formatLocalDateTime swap Intl's own two-digit 12-hour time for Intl's own
 * numeric one; for 24-hour it is the `time` format itself, so nothing changes.
 */
export function adminDateTimeFormats({ clock, dateStyle }: Pick<TimePreferences, "clock" | "dateStyle">) {
  const time = clock === "h12" ? TWELVE_HOUR_TIME : { timeStyle: "short", hourCycle: clock } as const
  return {
    dateTime: {
      date: { dateStyle },
      dateTime: { dateStyle, timeStyle: "short", hourCycle: clock },
      time,
      paddedTime: clock === "h12" ? TWELVE_HOUR_PADDED_TIME : time,
      dayAndMonth: { weekday: "short", day: "numeric", month: "short" },
    },
  } satisfies { dateTime: Record<string, Intl.DateTimeFormatOptions> }
}
