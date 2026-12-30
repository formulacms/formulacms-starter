import { constants } from "node:fs"
import {
  chmod, lstat, mkdir, open, readFile, readdir, realpath, unlink,
} from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { backendUrl, type BackendIdentity } from "./target"

export const RESTORE_PENDING = "A restore did not finish. Run `pnpm site:restore` to finish it."
export type StepResult = "passed" | "failed" | "not_run"
export type PushRecord = {
  number: number
  kind: "push" | "backup" | "restore"
  utcTime: string
  commitSha: string
  backend: BackendIdentity
  vercelProjectId: string
  backupPath: string
  deploymentUrl: string | null
  steps: Record<string, StepResult>
  /** Made by `pnpm site:rollback`: the number of the version whose code went online again. */
  rollbackOf?: number
}

/** Local time of this computer: "Fri 14:10", with the day after six days and with the year when it is another one. */
export function localTime(value: string | number): string {
  const format = new Intl.DateTimeFormat("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  })
  const read = (date: Date) => Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]))
  const now = new Date(), date = new Date(value), at = read(date)
  const age = now.getTime() - date.getTime()
  const otherYear = at.year !== read(now).year
  const day = otherYear || age < 0 || age > 6 * 24 * 60 * 60 * 1000 ? ` ${at.month} ${at.day}${otherYear ? `, ${at.year}` : ""},` : ""
  return `${at.weekday}${day} ${at.hour}:${at.minute}`
}

/** A version is named by its date; `pnpm site:restore` takes the number. */
export const versionName = ({ utcTime, number }: Pick<PushRecord, "utcTime" | "number">) =>
  `version of ${localTime(utcTime)} (number ${number})`

function inside(path: string, parent: string): boolean {
  const rel = relative(parent, path)
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function storeComponent(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/gu, "_")
  return safe === value ? value
    : `${safe}-${createHash("sha256").update(value).digest("hex").slice(0, 8)}`
}

async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error
  })
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("The private folder of your versions must be a real folder, not a link.")
  }
  await chmod(path, 0o700)
}

async function privateFile(path: string): Promise<void> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error("The list of your versions and each backup must be a file, not a link.")
  }
  await chmod(path, 0o600)
}

export function parseKeepBackups(value: unknown): number {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).some((key) => key !== "keepBackups")) {
    throw new Error("formulacms.versions.json must be a plain object containing only keepBackups.")
  }
  const configured = (value as { keepBackups?: unknown }).keepBackups
  const keep = configured === undefined ? 10 : configured
  if (typeof keep !== "number" || !Number.isSafeInteger(keep) || keep < 1) {
    throw new Error("keepBackups must be a positive whole number.")
  }
  return keep
}

export async function readKeepBackups(root: string): Promise<number> {
  let source: string
  try { source = await readFile(join(root, "formulacms.versions.json"), "utf8") }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 10
    throw error
  }
  try { return parseKeepBackups(JSON.parse(source)) }
  catch { throw new Error("formulacms.versions.json must contain a plain object with a positive keepBackups setting.") }
}

export function isPushRecord(value: unknown): value is PushRecord {
  if (!value || typeof value !== "object") return false
  const r = value as PushRecord
  return Number.isSafeInteger(r.number) && r.number > 0 &&
    ["push", "backup", "restore"].includes(r.kind) &&
    typeof r.utcTime === "string" && Number.isFinite(Date.parse(r.utcTime)) &&
    new Date(r.utcTime).toISOString() === r.utcTime &&
    typeof r.commitSha === "string" && /^[a-f0-9]{40}$/.test(r.commitSha) &&
    typeof r.backend?.deploymentName === "string" && r.backend.deploymentName.length > 0 &&
    typeof r.backend.url === "string" &&
    typeof r.vercelProjectId === "string" && /^[a-zA-Z0-9_-]+$/.test(r.vercelProjectId) &&
    typeof r.backupPath === "string" && isAbsolute(r.backupPath) &&
    (r.deploymentUrl === null || typeof r.deploymentUrl === "string") &&
    !!r.steps && typeof r.steps === "object" && !Array.isArray(r.steps) &&
    Object.values(r.steps).every((step) => ["passed", "failed", "not_run"].includes(step))
}

/** Local metadata only. Never stores credentials or backup contents. */
export class PushStore {
  readonly recordsPath: string
  readonly backupsPath: string
  readonly markerPath: string
  private constructor(readonly directory: string) {
    this.recordsPath = join(directory, "pushes.jsonl")
    this.backupsPath = join(directory, "backups")
    this.markerPath = join(directory, "restore-in-progress.json")
  }

  static async create(options: {
    root: string; vercelProjectId: string; backend: BackendIdentity; home?: string
  }): Promise<PushStore> {
    if (!/^[a-zA-Z0-9_-]+$/.test(options.vercelProjectId) || !options.backend.deploymentName) {
      throw new Error("The Vercel project id and Convex deployment name are required.")
    }
    backendUrl(options.backend.url)
    const home = await realpath(options.home ?? homedir())
    const root = await realpath(options.root)
    const base = join(home, ".formulacms")
    const directory = join(base, `${storeComponent(options.vercelProjectId)}--${storeComponent(options.backend.deploymentName)}`)
    const temporaryRoots = ["/tmp", "/private/tmp", tmpdir()]
    for (const path of temporaryRoots) {
      let canonical: string
      try { canonical = await realpath(path) } catch { canonical = resolve(path) }
      if (inside(directory, canonical)) throw new Error("Backups must not be kept under /tmp or another temporary folder.")
    }
    if (inside(directory, root)) throw new Error("Backups must be kept outside the repository.")
    await privateDirectory(base)
    await privateDirectory(directory)
    const store = new PushStore(directory)
    await privateDirectory(store.backupsPath)
    return store
  }

  async assertNoRestore(): Promise<void> {
    try { await lstat(this.markerPath) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }
    throw new Error(RESTORE_PENDING)
  }

  async readRecords(): Promise<PushRecord[]> {
    let source: string
    try {
      await privateFile(this.recordsPath)
      source = await readFile(this.recordsPath, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    try {
      const rows: unknown[] = source.trim() ? source.trimEnd().split("\n").map((line) => JSON.parse(line)) : []
      if (!rows.every(isPushRecord) || rows.some((row, i) => row.number !== i + 1)) throw new Error()
      for (const row of rows) backendUrl(row.backend.url)
      return rows
    } catch { throw new Error(`The list of your versions cannot be read: ${this.recordsPath}. Keep this file private. Correct it, then run the command again.`) }
  }

  async append(record: Omit<PushRecord, "number">): Promise<PushRecord> {
    const rows = await this.readRecords()
    const next = { ...record, number: rows.length + 1 }
    if (!isPushRecord(next)) throw new Error("This version cannot be saved: its details are not valid.")
    const file = await open(this.recordsPath, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600)
    try {
      await file.chmod(0o600)
      await file.writeFile(`${JSON.stringify(next)}\n`)
      await file.sync()
    } finally { await file.close() }
    return next
  }

  newBackupPath(): string {
    return join(this.backupsPath, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.zip`)
  }

  async finishBackup(path: string): Promise<number> {
    if (resolve(path) !== path || dirname(path) !== this.backupsPath) throw new Error("Invalid backup path.")
    await privateFile(path)
    const info = await lstat(path)
    if (info.size === 0) throw new Error("The backend export produced an empty backup.")
    return info.size
  }

  async discardIncompleteBackup(path: string): Promise<void> {
    if (resolve(path) !== path || dirname(path) !== this.backupsPath || !path.endsWith(".zip")) {
      throw new Error("Invalid backup path.")
    }
    // unlink removes a link itself; it never follows one to owner data.
    try { await unlink(path) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  /** Deletes the older backups. Beside `protectedPaths` it never deletes one that
   * the owner can still need, nor one that the list of versions does not name. */
  async retainBackups(keep: number, protectedPaths: readonly (string | undefined)[] = []): Promise<void> {
    parseKeepBackups({ keepBackups: keep })
    const files = []
    for (const name of await readdir(this.backupsPath)) {
      if (!name.endsWith(".zip")) continue
      const path = join(this.backupsPath, name)
      await privateFile(path)
      files.push({ path, time: (await lstat(path)).mtimeMs })
    }
    const records = await this.readRecords().catch(() => [])
    const needed = [
      // The last version whose pages went online.
      records.findLast((record) => record.kind !== "backup" && record.steps.pages === "passed"),
      // The version that site:restore takes without a number: its pages can have failed.
      records.findLast((record) => record.kind === "push" && record.steps.backend === "passed"),
      // Each download and each backup from before a restore: only the owner deletes those.
      // One can hold the only copy of a visitor message.
      ...records.filter((record) => record.kind === "backup"),
    ].map((record) => record?.backupPath)
    const named = new Set(records.map((record) => record.backupPath))
    files.sort((a, b) => b.time - a.time || b.path.localeCompare(a.path))
    for (const file of files.slice(keep)) {
      if (named.has(file.path) && ![...protectedPaths, ...needed].includes(file.path)) await unlink(file.path)
    }
  }
}
