/** Convert a field key into its existing readable fallback label. */
export function humanize(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
}

/** The label of a field in a content type; a row by its number ("Hours › 2 › Opens At"). */
export function humanizeFieldPath(path: string): string {
  return path.split(/[.[\]]+/).filter(Boolean)
    .map((part) => /^\d+$/.test(part) ? String(Number(part) + 1) : humanize(part))
    .join(" › ")
}
