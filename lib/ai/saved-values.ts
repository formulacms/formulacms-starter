/** Only undefined means never set. Empty strings/lists and zero belong to the owner. */
export function hasAiValue<T>(value: T | undefined): value is T {
  return value !== undefined
}

/** Missing saved settings read as empty, never as a mother offer. */
export function readAiValue<T>(value: T | undefined, empty: T): T {
  return hasAiValue(value) ? value : empty
}
