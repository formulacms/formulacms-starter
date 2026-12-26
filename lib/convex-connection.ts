/** Only what Node's `fetch` throws when the connection fails before or during
 * the answer. An answer of Convex, also a refusal, is never one of these. */
export function convexConnectionFailed(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    (error.message === "fetch failed" || error.message === "terminated")
  )
}
