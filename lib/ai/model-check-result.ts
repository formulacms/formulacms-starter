export type ModelCheckResult =
  | "checking"
  | "found"
  | "upToDate"
  | "failed"
  | "refused"
  | "tooRecent"
  | "idle"

export interface ModelCheckInput {
  readonly beforeIds: readonly string[]
  readonly afterIds: readonly string[]
  /** Null before this view's first click. All times are epoch milliseconds. */
  readonly clickedAt: number | null
  readonly lastFailureAt?: number
  readonly keyRefused: boolean
  readonly rateLimited: boolean
  /** True until the displayed provider's read completes, including scheduling. */
  readonly running: boolean
}

/** Derive this click's outcome; a retained list cannot prove a failed read worked. */
export function deriveCheckResult(input: ModelCheckInput): ModelCheckResult {
  if (input.clickedAt === null) return "idle"
  if (input.lastFailureAt !== undefined && input.lastFailureAt >= input.clickedAt)
    return input.keyRefused ? "refused" : "failed"
  if (input.rateLimited) return "tooRecent"
  if (input.running) return "checking"
  const before = new Set(input.beforeIds)
  return input.afterIds.some((id) => !before.has(id)) ? "found" : "upToDate"
}
