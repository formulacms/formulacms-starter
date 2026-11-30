/** Parse a main http(s) site address without discarding page or login details. */
export function parseSiteAddress(raw: string): string | null {
  const value = raw.trim()
  // Reject raw paths before URL normalization can erase dot segments or backslashes.
  if (!/^https?:\/\/[^/?#\\]+\/?$/i.test(value)) return null
  try {
    const url = new URL(value)
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.href.includes("?") ||
      url.href.includes("#")
    ) {
      return null
    }
    return url.origin
  } catch {
    return null
  }
}

/** Only the exact empty string clears; whitespace-only is invalid, matching the server. */
export function siteAddressError(raw: string): "invalid" | null {
  return raw !== "" && parseSiteAddress(raw) === null ? "invalid" : null
}
