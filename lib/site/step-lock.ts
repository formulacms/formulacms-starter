import { existsSync, readFileSync } from "node:fs"
import { relative } from "node:path"
import { BlockWriteRefusal } from "../place"
import { BLOCK_CHANGE_RECORD_PATH, BLOCK_WRITE_LOCK_PATH, blockChangeRecordPath, recoverBlockChange, withBlockWrite, workingBlockWriter } from "../blocks/authoring/write-lock"
import { localStateDirectory } from "../local-state/directory"

/**
 * The write lock and crash recovery of the two site commands. Both reuse the
 * repository's block write lock (`lib/blocks/authoring/write-lock.ts`): one
 * run at a time, a lock whose owner died is taken over, and the pending record
 * that a killed run leaves is rolled back before the next run starts.
 *
 * Only a record that one of these two commands left is rolled back by itself.
 * A pending record of any other writer (a block change) is not ours to undo:
 * the lock then refuses with the existing message.
 */

export const FIRST_COPIES_SOURCE = "site:first-copies"
export const REMOVE_SOURCE = "site:remove"
const OWN_SOURCES = [FIRST_COPIES_SOURCE, REMOVE_SOURCE]

/**
 * The files that the lock and crash recovery write, as project paths. A run
 * checks them with the rest of its targets before it takes the lock, so that a
 * linked machine-local folder is refused with a plain message and no lock
 * folder is made.
 */
export function lockTargets(root: string): string[] {
  const directory = relative(root, localStateDirectory(root))
  return [`${directory}/${BLOCK_WRITE_LOCK_PATH}/owner.json`, `${directory}/${BLOCK_CHANGE_RECORD_PATH}`]
}

export const SITE_STEP_WORKS = "FormulaCMS is still preparing the folder site/. Try again when pnpm dev is ready."

/** Another run holds the lock. One plain message; nothing was changed. */
export class SiteStepBusyError extends Error {
  constructor(startedAt: string | undefined) {
    const since = startedAt && Number.isFinite(Date.parse(startedAt))
      ? ` (it started at ${new Date(startedAt).toISOString().slice(11, 16)} UTC)`
      : ""
    super(`Another run of a site command is working in this folder${since}. Wait until it finishes, then run the command again. Nothing was changed.`)
    this.name = "SiteStepBusyError"
  }
}

/** For a writer of the content-type list that does not take the lock: the site commands read that list and write what is made from it. */
export function assertNoSiteStep(root: string): void {
  if (OWN_SOURCES.includes(workingBlockWriter(root) ?? "")) throw new Error(SITE_STEP_WORKS)
}

function pendingSource(root: string): string | null {
  const path = blockChangeRecordPath(root)
  if (!existsSync(path)) return null
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as { source?: unknown }
    return typeof value.source === "string" ? value.source : null
  } catch {
    return null
  }
}

export async function withSiteStepLock<T>(root: string, source: string, operation: () => Promise<T>): Promise<T> {
  try {
    const pending = pendingSource(root)
    if (pending !== null && OWN_SOURCES.includes(pending)) await recoverBlockChange(root)
    return await withBlockWrite(root, { block: "site", source }, operation)
  } catch (error) {
    if (error instanceof BlockWriteRefusal && error.problem.kind === "busy") throw new SiteStepBusyError(error.problem.startedAt)
    throw error
  }
}
