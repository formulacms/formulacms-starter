import { afterEach } from "vitest"
import { ARCHIVED_BLOCK_TYPES } from "@/convex/lib/blocks"

const shipped = [...ARCHIVED_BLOCK_TYPES]

/** The one place where a test replaces the generated archive list. The list of
 * the app comes back after each test. */
export function archiveBlockTypes(...types: string[]) {
  ;(ARCHIVED_BLOCK_TYPES as string[]).splice(0, Infinity, ...types)
}
afterEach(() => archiveBlockTypes(...shipped))
