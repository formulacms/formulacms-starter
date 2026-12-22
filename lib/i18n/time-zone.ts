/** The runtime's IANA database is the authority for accepted time zones. */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || !timeZone) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone })
    return true
  } catch {
    return false
  }
}

/** Shared by setup and Account; a saved alias is added by the caller. */
export function getTimeZones(): string[] {
  try {
    const supported = Intl.supportedValuesOf("timeZone")
    if (supported.length > 0) return ["UTC", ...supported]
  } catch {
    // Older runtimes still offer the same small, usable setup list.
  }
  return [
    "UTC", "America/New_York", "America/Toronto", "Europe/London",
    "Europe/Paris", "Asia/Dubai", "Asia/Tokyo",
  ]
}
