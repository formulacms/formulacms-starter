import { utcOffsetLabel } from "./local-date-format"

export function timeZoneLabel(zone: string, now: Date) {
  const city = zone.split("/").at(-1)!.replaceAll("_", " ")
  const offset = utcOffsetLabel(zone, now)
  return { city, offset, label: `${city} (${offset})` }
}

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("_", " ").replaceAll("−", "-")
}

/** Offset queries are exact; other queries match anywhere in the displayed name or ID. */
export function matchesTimeZone(zone: string, label: string, query: string, offset?: string) {
  const needle = fold(query.trim())
  if (!needle) return true
  const requested = needle.replaceAll(" ", "").replaceAll("−", "-").match(/^(?:utc)?([+-])(\d{1,2})(?::(\d{2}))?$/)
  if (requested && offset) {
    const actual = offset.toLowerCase().replaceAll("−", "-").match(/^utc([+-])(\d{1,2})(?::(\d{2}))?$/)
    return !!actual && requested[1] === actual[1] && Number(requested[2]) === Number(actual[2]) && Number(requested[3] ?? 0) === Number(actual[3] ?? 0)
  }
  return fold(`${label} ${zone}`).includes(needle)
}
