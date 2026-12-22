import { missingSiteBlockDirectories, removeEmptySiteBlockDirectory } from "../../site/paths"
import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import {
  closeSync,
  existsSync,
  fsyncSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { hostname } from "node:os"
import { basename, dirname, join, relative } from "node:path"
import { BlockWriteRefusal, readPlace } from "../../place"
import { rootFile } from "./paths"
import { temporaryPathFor } from "../../factories/atomic-write"
import {
  localStateDirectory,
  markLocalStateInUse,
} from "../../local-state/directory"

export const BLOCK_CHANGE_RECORD_PATH = "block-change.pending.json"
export const BLOCK_WRITE_LOCK_PATH = "block-files.lock"
const METADATA_GRACE_MS = 5000

type Owner = {
  pid: number
  host: string
  startedAt: string
  source: string
  token: string
}
type RecordFile = {
  path: string
  prior: "absent" | { base64: string }
  writtenSha256: string | null
  earlierWrittenSha256: (string | null)[]
  mode?: number
}
export type BlockChangeRecord = {
  format: 1
  block: string
  startedAt: string
  source: string
  files: RecordFile[]
  createdDirectories?: string[]
}
type StatePaths = { directory: string; record: string; lock: string }
type Context = {
  root: string
  state: StatePaths
  record: BlockChangeRecord
  open: boolean
}

/** Resolve once before acquiring; the in-use lease keeps legacy state in place. */
function resolveStatePaths(root: string): StatePaths {
  const directory = localStateDirectory(root)
  return {
    directory,
    record: rootFile(
      root,
      join(relative(root, directory), BLOCK_CHANGE_RECORD_PATH)
    ),
    lock: dirname(
      rootFile(
        root,
        join(relative(root, directory), BLOCK_WRITE_LOCK_PATH, "owner.json")
      )
    ),
  }
}

export function blockWriteLocalStateDirectory(root = process.cwd()): string {
  return ownContext(root)?.state.directory ?? localStateDirectory(root)
}

export function blockChangeRecordPath(root = process.cwd()): string {
  return (ownContext(root)?.state ?? resolveStatePaths(root)).record
}
// App-local tsx namespaces and server bundles evaluate this module separately.
// Share only the storage instance; each operation still owns its async context.
const CONTEXT = Symbol.for("formulacms.blockFileWriteContext.v1")
const scope = globalThis as typeof globalThis & {
  [CONTEXT]?: AsyncLocalStorage<Context>
}
const context = (scope[CONTEXT] ??= new AsyncLocalStorage<Context>())
const digest = (bytes: Buffer | null) =>
  bytes === null ? null : createHash("sha256").update(bytes).digest("hex")
const errno = (error: unknown, code: string) =>
  (error as NodeJS.ErrnoException)?.code === code
function bytes(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (error) {
    if (errno(error, "ENOENT")) return null
    throw error
  }
}
function syncDirectory(path: string) {
  const fd = openSync(path, "r")
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
/** Sibling staging and fsync before atomic promotion; no partially written record. */
function durableWrite(
  path: string,
  contents: Buffer,
  mode = 0o600,
  named = false
) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = named
    ? temporaryPathFor(path)
    : join(dirname(path), `.${randomUUID()}.block-write.tmp`)
  try {
    const fd = openSync(temporary, "wx", mode)
    try {
      fchmodSync(fd, mode)
      writeFileSync(fd, contents)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, path)
    syncDirectory(dirname(path))
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}
function removeRecord(root: string, state: StatePaths) {
  const path = rootFile(root, relative(root, state.record))
  unlinkSync(path)
  syncDirectory(dirname(path))
}
function writeRecord(
  root: string,
  state: StatePaths,
  record: BlockChangeRecord
) {
  durableWrite(
    rootFile(root, relative(root, state.record)),
    Buffer.from(`${JSON.stringify(record)}\n`)
  )
}
function ownContext(root: string): Context | undefined {
  const active = context.getStore()
  return active?.open && active.root === realpathSync(root) ? active : undefined
}
type LockSnapshot = {
  owner: Owner | null
  file?: string
  mtimeMs: number
  directory: boolean
}
const ownerFile = (token: string) => `owner-${token}.json`
const isOwnerFile = (file: string) =>
  file === "owner.json" || /^owner-[a-f0-9-]{36}\.json$/.test(file)

/** Each published owner filename is immutable and unique to its token.
 * owner.json is read only for recovery of a checkout killed under the old code. */
function lockSnapshot(directory: string): LockSnapshot | null {
  try {
    const info = lstatSync(directory)
    const snapshot: LockSnapshot = {
      owner: null,
      mtimeMs: info.mtimeMs,
      directory: info.isDirectory() && !info.isSymbolicLink(),
    }
    if (!snapshot.directory) return snapshot
    const files = readdirSync(directory).filter(isOwnerFile).sort()
    snapshot.file = files[0]
    for (const file of files) {
      try {
        const raw = JSON.parse(
          readFileSync(join(directory, file), "utf8")
        ) as Partial<Owner>
        if (
          Number.isSafeInteger(raw.pid) &&
          raw.pid! > 0 &&
          typeof raw.host === "string" &&
          typeof raw.token === "string" &&
          typeof raw.source === "string" &&
          typeof raw.startedAt === "string" &&
          Number.isFinite(Date.parse(raw.startedAt)) &&
          (file === "owner.json" || file === ownerFile(raw.token))
        )
          return { ...snapshot, owner: raw as Owner, file }
      } catch {
        // A dead initializer may have left partial legacy/staged metadata.
      }
    }
    return snapshot
  } catch (error) {
    if (errno(error, "ENOENT")) return null
    throw error
  }
}

/** Never recursively remove a lock path: a delayed cleaner may see a new owner.
 * Its token's file is the only file it may unlink; nonempty replacement wins. */
function removeObserved(directory: string, file?: string): boolean {
  if (file) {
    try {
      unlinkSync(join(directory, file))
    } catch (error) {
      if (!errno(error, "ENOENT")) throw error
    }
  }
  try {
    rmdirSync(directory)
  } catch (error) {
    if (errno(error, "ENOENT")) return true
    if (errno(error, "ENOTEMPTY") || errno(error, "EEXIST")) return false
    throw error
  }
  syncDirectory(dirname(directory))
  return true
}

/** Finite legacy/staging names, with the same initializer grace period.
 * No reaper mutex is created, so recovery cannot recurse into another lock. */
function cleanLockDebris(directory: string): void {
  const parent = dirname(directory)
  const name = basename(directory)
  for (const entry of readdirSync(parent)) {
    if (
      entry !== `${name}.reaping` &&
      !entry.startsWith(`${name}.stale-`) &&
      !entry.startsWith(`${name}.stage-`)
    )
      continue
    const path = join(parent, entry)
    const observed = lockSnapshot(path)
    if (
      !observed?.directory ||
      Date.now() - observed.mtimeMs < METADATA_GRACE_MS ||
      (observed.owner && alive(observed.owner))
    )
      continue
    removeObserved(path, observed.file)
  }
}

function alive(owner: Owner) {
  // A different host is not evidence that an owner is gone.
  if (owner.host !== hostname()) return true
  try {
    process.kill(owner.pid, 0)
    return true
  } catch (error) {
    return !errno(error, "ESRCH")
  }
}
function busy(owner?: Owner | null, directory?: string): never {
  let startedAt = owner?.startedAt
  if (!startedAt && directory) {
    try {
      startedAt = statSync(directory).mtime.toISOString()
    } catch {
      /* an acquiring peer will retry */
    }
  }
  throw new BlockWriteRefusal({
    kind: "busy",
    startedAt: startedAt ?? new Date().toISOString(),
  })
}
type HeldLock = { directory: string; owner: Owner; file: string }
function acquire(root: string, state: StatePaths, source: string): HeldLock {
  const directory = dirname(
    rootFile(root, relative(root, join(state.lock, "owner.json")))
  )
  mkdirSync(dirname(directory), { recursive: true })
  cleanLockDebris(directory)
  const owner: Owner = {
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
    source,
    token: randomUUID(),
  }
  const file = ownerFile(owner.token)
  const staging = `${directory}.stage-${owner.token}`
  mkdirSync(staging)
  let published = false
  const lock = { directory, owner, file }
  try {
    const fd = openSync(join(staging, file), "wx", 0o600)
    try {
      writeFileSync(fd, `${JSON.stringify(owner)}\n`)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    syncDirectory(staging)
    for (let attempt = 0; attempt < 4; attempt++) {
      const observed = lockSnapshot(directory)
      if (observed) {
        if (
          !observed.directory ||
          (observed.owner
            ? alive(observed.owner)
            : Date.now() - observed.mtimeMs < METADATA_GRACE_MS)
        )
          busy(observed.owner, directory)
        if (!removeObserved(directory, observed.file)) continue
      }
      try {
        // POSIX rename cannot replace a populated directory. A concurrent
        // replacement owner therefore wins without losing its token's file.
        renameSync(staging, directory)
      } catch (error) {
        // Some supported hosts also refuse replacement of an empty directory.
        // Observe it on the next attempt and let the grace-period cleanup act.
        if (lockSnapshot(directory)) continue
        throw error
      }
      published = true
      syncDirectory(dirname(directory))
      return lock
    }
    return busy(lockSnapshot(directory)?.owner, directory)
  } catch (error) {
    if (published) release(lock)
    throw error
  } finally {
    removeObserved(staging, file)
  }
}
function release(lock: HeldLock) {
  removeObserved(lock.directory, lock.file)
}

/** Read-only factory check: an open record always fails, even for a live writer. */
export function pendingBlockChange(
  root = process.cwd()
): BlockWriteRefusal | null {
  return pendingAt(root, ownContext(root)?.state ?? resolveStatePaths(root))
}
function pendingAt(root: string, state: StatePaths): BlockWriteRefusal | null {
  const path = rootFile(root, relative(root, state.record))
  if (!existsSync(path)) return null
  let block = "?"
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"))
    if (typeof raw.block === "string") block = raw.block
  } catch {
    /* corrupt is still pending */
  }
  return new BlockWriteRefusal({ kind: "pending", block })
}
export function assertBlockWritesReady(root = process.cwd()): void {
  readPlace(root)
  if (ownContext(root)) return
  const pending = pendingBlockChange(root)
  if (pending) throw pending
}

/** Contract-file helpers also have standalone read/fixture consumers. */
export function recordBlockFileIfActive(
  root: string,
  path: string,
  next: string | Buffer | null
): void {
  if (ownContext(root)) recordBlockFile(root, path, next)
}

/** Journal intended bytes BEFORE the existing writer touches its destination.
 * The first prior bytes survive later writes/rollbacks to the same file. */
export function recordBlockFile(
  root: string,
  path: string,
  next: string | Buffer | null
): void {
  const active = ownContext(root)
  if (!active)
    throw new Error("Block file writes require the shared block lock.")
  const target = rootFile(root, path)
  const missing = missingSiteBlockDirectories(root, path)
  if (missing.length) active.record.createdDirectories = [...new Set([...(active.record.createdDirectories ?? []), ...missing])]
  const nextHash = digest(
    next === null ? null : Buffer.isBuffer(next) ? next : Buffer.from(next)
  )
  const existing = active.record.files.find((file) => file.path === path)
  if (existing) {
    if (existing.writtenSha256 === nextHash) return
    existing.earlierWrittenSha256.push(existing.writtenSha256)
    existing.writtenSha256 = nextHash
  } else {
    const prior = bytes(target)
    active.record.files.push({
      path,
      prior: prior === null ? "absent" : { base64: prior.toString("base64") },
      writtenSha256: nextHash,
      earlierWrittenSha256: [],
      ...(prior === null ? {} : { mode: statSync(target).mode & 0o777 }),
    })
  }
  writeRecord(root, active.state, active.record)
}

/** Journal complete bytes before atomically replacing the destination. */
export function writeBlockFileAtomically(
  root: string,
  path: string,
  contents: string | Buffer,
  options: { exclusive?: boolean; mode?: number } = {}
): void {
  const target = rootFile(root, path)
  if (options.exclusive && existsSync(target)) {
    const error = new Error(
      `EEXIST: file already exists, open '${target}'`
    ) as NodeJS.ErrnoException
    error.code = "EEXIST"
    error.syscall = "open"
    error.path = target
    throw error
  }
  let mode = options.mode ?? 0o666 & ~process.umask()
  try {
    mode = statSync(target).mode & 0o777
  } catch (error) {
    if (!errno(error, "ENOENT")) throw error
  }
  recordBlockFile(root, path, contents)
  durableWrite(
    target,
    Buffer.isBuffer(contents) ? contents : Buffer.from(contents),
    mode,
    true
  )
}

/** Rollback is also used by content-type callers outside a block transaction. */
export function restoreFileAtomically(
  root: string,
  path: string,
  contents: Buffer
): void {
  const target = rootFile(root, path)
  let mode = 0o666 & ~process.umask()
  try {
    mode = statSync(target).mode & 0o777
  } catch (error) {
    if (!errno(error, "ENOENT")) throw error
  }
  const active = ownContext(root)
  if (active) {
    if (active.record.files.some((file) => file.path === path)) {
      recordBlockFile(root, path, contents)
    } else {
      // A rollback snapshot is the earlier state, even if a nested writer
      // failed before recording this particular destination. Recording the
      // current bytes as prior here would undo the rollback in the outer catch.
      active.record.files.push({
        path,
        prior: { base64: contents.toString("base64") },
        writtenSha256: digest(contents),
        earlierWrittenSha256: [],
        mode,
      })
      writeRecord(root, active.state, active.record)
    }
  }
  durableWrite(target, contents, mode, true)
}

export type BlockRecoveryResult = {
  block: string
  startedAt: string
  restored: string[]
  removed: string[]
  kept: string[]
}
function readRecord(root: string, state: StatePaths): BlockChangeRecord {
  const value = JSON.parse(
    readFileSync(rootFile(root, relative(root, state.record)), "utf8")
  ) as BlockChangeRecord
  if (
    value?.format !== 1 ||
    typeof value.block !== "string" ||
    typeof value.startedAt !== "string" ||
    !Number.isFinite(Date.parse(value.startedAt)) ||
    !Array.isArray(value.files)
  )
    throw pendingAt(root, state)!
  const hash = (v: unknown) =>
    v === null || (typeof v === "string" && /^[a-f0-9]{64}$/.test(v))
  for (const file of value.files) {
    if (
      typeof file.path !== "string" ||
      !(
        file.prior === "absent" ||
        (file.prior && typeof file.prior.base64 === "string")
      ) ||
      !hash(file.writtenSha256) ||
      !Array.isArray(file.earlierWrittenSha256) ||
      !file.earlierWrittenSha256.every(hash)
    )
      throw pendingAt(root, state)!
    rootFile(root, file.path)
  }
  if (new Set(value.files.map((file) => file.path)).size !== value.files.length)
    throw pendingAt(root, state)!
  if (value.createdDirectories !== undefined &&
      (!Array.isArray(value.createdDirectories) || value.createdDirectories.some((directory) =>
        typeof directory !== "string" || !/^site\/blocks(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/.test(directory))))
    throw pendingAt(root, state)!
  return value
}
function restore(root: string, record: BlockChangeRecord): BlockRecoveryResult {
  const result: BlockRecoveryResult = {
    block: record.block,
    startedAt: record.startedAt,
    restored: [],
    removed: [],
    kept: [],
  }
  // Validate every physical destination before restoring any of them.
  for (const file of record.files) rootFile(root, file.path)
  for (const file of [...record.files].reverse()) {
    const target = rootFile(root, file.path)
    const escaped = basename(target).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const pattern = new RegExp(
      `^\\.${escaped}\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.tmp$`
    )
    try {
      for (const name of readdirSync(dirname(target))) {
        if (pattern.test(name)) unlinkSync(join(dirname(target), name))
      }
    } catch (error) {
      if (!errno(error, "ENOENT")) throw error
    }
    const current = bytes(target)
    const prior =
      file.prior === "absent" ? null : Buffer.from(file.prior.base64, "base64")
    const currentHash = digest(current)
    if (currentHash === digest(prior)) continue
    if (
      ![file.writtenSha256, ...file.earlierWrittenSha256].includes(currentHash)
    ) {
      result.kept.push(file.path)
      continue
    }
    if (prior === null) {
      unlinkSync(target)
      syncDirectory(dirname(target))
      result.removed.push(file.path)
    } else {
      durableWrite(target, prior, file.mode, true)
      result.restored.push(file.path)
    }
  }
  for (const directory of [...(record.createdDirectories ?? [])].reverse())
    removeEmptySiteBlockDirectory(root, directory)
  return result
}

/** Every outer writer owns the lock through all existing gates and rollback.
 * Nested authoring helpers join only this live async operation, never a peer. */
export async function withBlockWrite<T>(
  root: string,
  label: { block: string; source: string },
  operation: () => Promise<T>
): Promise<T> {
  readPlace(root)
  if (ownContext(root)) return operation()
  const releaseUse = markLocalStateInUse(root)
  try {
    const state = resolveStatePaths(root)
    const lock = acquire(root, state, label.source)
    try {
      const pending = pendingAt(root, state)
      if (pending) throw pending
      const record: BlockChangeRecord = {
        format: 1,
        ...label,
        startedAt: lock.owner.startedAt,
        files: [],
      }
      writeRecord(root, state, record)
      const active: Context = {
        root: realpathSync(root),
        state,
        record,
        open: true,
      }
      return await context.run(active, async () => {
        try {
          const result = await operation()
          removeRecord(root, state)
          return result
        } catch (error) {
          try {
            const recovery = restore(root, record)
            if (recovery.kept.length === 0) removeRecord(root, state)
          } catch (recoveryError) {
            throw new AggregateError(
              [error, recoveryError],
              error instanceof Error ? error.message : String(error)
            )
          }
          throw error
        } finally {
          active.open = false
        }
      })
    } finally {
      release(lock)
    }
  } finally {
    releaseUse()
    process.removeListener("exit", releaseUse)
  }
}

/** Recovery resolves the same selected folder and holds its legacy lease too. */
export async function recoverBlockChange(
  root = process.cwd()
): Promise<BlockRecoveryResult | null> {
  readPlace(root)
  const releaseUse = markLocalStateInUse(root)
  try {
    const state = resolveStatePaths(root)
    const lock = acquire(root, state, "blocks:recover")
    try {
      if (!pendingAt(root, state)) return null
      const result = restore(root, readRecord(root, state))
      removeRecord(root, state)
      return result
    } finally {
      release(lock)
    }
  } finally {
    releaseUse()
    process.removeListener("exit", releaseUse)
  }
}
