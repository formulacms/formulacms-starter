/**
 * The Server Actions body limit. next.config.ts reads this setting, and From
 * code measures a paste against it, so there is one number and no second
 * ceiling that can drift. Why it is 14 MiB: see the comment in next.config.ts.
 */
export const SERVER_ACTION_BODY_LIMIT = "14mb"

/** The setting in bytes, as Next reads it (1 mb = 1,048,576 bytes). */
export const SERVER_ACTION_BODY_LIMIT_BYTES =
  Number.parseInt(SERVER_ACTION_BODY_LIMIT, 10) * 1024 * 1024

/**
 * True when a Server Action called with these arguments would send more than
 * the body limit: its body is the JSON of the arguments, in UTF-8.
 */
export function exceedsServerActionBody(args: readonly unknown[]): boolean {
  return new TextEncoder().encode(JSON.stringify(args)).byteLength > SERVER_ACTION_BODY_LIMIT_BYTES
}
