import { constants } from "node:fs"
import { lstat, open, rename, unlink } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { randomUUID } from "node:crypto"
import { PushStore, RESTORE_PENDING } from "./store"

export type RestoreMarker = {
  chosenRecordNumber: number
  freshBackupPath: string
  settingsPrepared?: { checkoutPath: string; ready: boolean }
  liveCommitSha: string
  phase: "restoring" | "undoing"
  lastStep: string
  worktrees: string[]
  backendState?: { commitSha: string; validation: "off" | "on" | "unknown" }
  dataBackupPath?: string
  backendComplete?: { phase: "restoring" | "undoing"; checkoutPath: string }
  failedPageCheck?: string
}

export async function readMarker(store: PushStore): Promise<RestoreMarker | null> {
  let file
  try { file = await open(store.markerPath, constants.O_RDONLY | constants.O_NOFOLLOW) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new Error("The restore marker is unreadable. Keep it for recovery.")
  }
  try {
    if (!(await file.stat()).isFile()) throw new Error()
    const value = JSON.parse(await file.readFile("utf8")) as RestoreMarker
    if (!value || !Number.isSafeInteger(value.chosenRecordNumber) || value.chosenRecordNumber < 1 ||
      typeof value.freshBackupPath !== "string" || resolve(value.freshBackupPath) !== value.freshBackupPath ||
      dirname(value.freshBackupPath) !== store.backupsPath || !/^[a-f0-9]{40}$/.test(value.liveCommitSha) ||
      !["restoring", "undoing"].includes(value.phase) || typeof value.lastStep !== "string" ||
      (value.failedPageCheck !== undefined && (typeof value.failedPageCheck !== "string" ||
        !/^(?:home:[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*|public-languages|public-site|page-checks)$/.test(value.failedPageCheck))) ||
      !Array.isArray(value.worktrees) || value.worktrees.some((path) => typeof path !== "string" ||
        resolve(path) !== path || dirname(path) !== join(store.directory, "work")) ||
      (value.backendState !== undefined && (!/^[a-f0-9]{40}$/.test(value.backendState.commitSha) ||
        !["off", "on", "unknown"].includes(value.backendState.validation))) ||
      (value.dataBackupPath !== undefined && (typeof value.dataBackupPath !== "string" ||
        resolve(value.dataBackupPath) !== value.dataBackupPath || dirname(value.dataBackupPath) !== store.backupsPath)) ||
      (value.settingsPrepared !== undefined && (typeof value.settingsPrepared.ready !== "boolean" ||
        !value.worktrees.includes(value.settingsPrepared.checkoutPath))) ||
      (value.backendComplete !== undefined && (value.backendComplete.phase !== value.phase ||
        !value.worktrees.includes(value.backendComplete.checkoutPath)))) throw new Error()
    return value
  } catch { throw new Error("The restore marker is invalid. Keep it for recovery.") }
  finally { await file.close() }
}

export async function writeMarker(store: PushStore, marker: RestoreMarker, create = false): Promise<void> {
  const path = create ? store.markerPath : `${store.markerPath}.${randomUUID()}`
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") throw new Error(RESTORE_PENDING)
      throw error
    })
  try { await file.writeFile(JSON.stringify(marker) + "\n"); await file.sync() }
  finally { await file.close() }
  if (!create) await rename(path, store.markerPath)
}

export async function removeMarker(store: PushStore): Promise<void> {
  if (!(await lstat(store.markerPath)).isFile()) throw new Error("Invalid restore marker.")
  await unlink(store.markerPath)
}
