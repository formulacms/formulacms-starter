import { LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST } from "../../site/list-source"
import { missingSiteBlockDirectories, removeEmptySiteBlockDirectory, siteBlockDirectory } from "../../site/paths"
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
import { ConvexError } from "convex/values"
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
  /** The record on disk stays as it is: it is the record of the change that is recovered. */
  recovering?: true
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
/** The command that holds the lock now. Null after a stopped write: its record is there, but nobody works on it. */
export function workingBlockWriter(root: string): string | null {
  const owner = lockSnapshot(resolveStatePaths(root).lock)?.owner
  return owner && alive(owner) ? owner.source : null
}
export function blockWriterWorks(root: string): boolean {
  return workingBlockWriter(root) !== null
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
  if (!active.recovering) writeRecord(root, active.state, active.record)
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
        typeof directory !== "string" || !siteBlockDirectory.test(directory))))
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
  // A file comes back before a file that can name it, because the dev server compiles in
  // between: first the missing files, then the changed ones, last the removals.
  const files = [...record.files].reverse()
  const turn = (file: RecordFile) =>
    file.prior === "absent" ? 2 : existsSync(rootFile(root, file.path)) ? 1 : 0
  for (const file of [...files].sort((a, b) => turn(a) - turn(b))) {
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
  result.kept = files.map((file) => file.path).filter((path) => result.kept.includes(path))
  return result
}

/** Every outer writer owns the lock through all existing gates and rollback.
 * Nested authoring helpers join only this live async operation, never a peer. */
export async function withBlockWrite<T>(
  root: string,
  label: { block: string; source: string },
  operation: () => Promise<T>,
  /** Runs after changed files went back, before the lock is free. `kept`: a file
   * that somebody else changed did not go back. */
  afterRestore?: (error: unknown, kept: boolean) => Promise<void>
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
          let reason = error
          try {
            const kept = restore(root, record).kept.length > 0
            if (record.files.length)
              await afterRestore?.(error, kept).catch((other: unknown) => { reason = other })
            // Last: a stop before this line leaves the record, which names the change.
            if (!kept) removeRecord(root, state)
          } catch (recoveryError) {
            throw new AggregateError(
              [reason, recoveryError],
              reason instanceof Error ? reason.message : String(reason)
            )
          }
          throw reason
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

/** The lock for work that changes no block file: no record, so a stop leaves nothing to recover. */
export async function withBlockLock<T>(root: string, source: string, operation: () => Promise<T>): Promise<T> {
  const state = resolveStatePaths(root)
  const lock = acquire(root, state, source)
  try {
    const pending = pendingAt(root, state)
    if (pending) throw pending
    return await operation()
  } finally {
    release(lock)
  }
}

const BACKEND_WAIT_MS = 15_000
const BACKEND_BACK_MS = 10_000
const BACKEND_POLL_MS = 500
const BACKEND_REQUEST_MS = 10_000

const ARCHIVE_NOT_TAKEN = {
  stale: "The block changed after it was read, so nothing was changed.",
  earlier: "Convex did not take the change, so the files are as before.",
  unknown: "The files are as before, but Convex did not confirm them and may still have the change. Restart FormulaCMS, then check the blocks.",
  kept: "The change did not finish. Another program changed a block file meanwhile, so that file was kept as it is now. Check it, then run pnpm blocks:recover.",
}

export class BlockArchiveNotTakenError extends Error {
  constructor(readonly reason: keyof typeof ARCHIVE_NOT_TAKEN) {
    super(ARCHIVE_NOT_TAKEN[reason])
  }
}

type BlockBackend = { address: string | undefined; read: () => Promise<unknown> }

/** The questions to the backend about one block change, and the one push of FormulaCMS. */
export function backendQuestions(root: string, backend: BlockBackend) {
  let signedOut = false
  const backendHas = async (has: (answer: unknown) => boolean, timeLeft: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const answer = await Promise.race([
        backend.read(),
        new Promise((done) => { timer = setTimeout(done, Math.min(timeLeft, BACKEND_REQUEST_MS)) }),
      ])
      return has(answer)
    } catch (error) {
      signedOut ||= error instanceof ConvexError && error.data === "UNAUTHENTICATED"
      return false
    } finally {
      clearTimeout(timer)
    }
  }
  /** One question, asked again until the answer is yes or the time is over. */
  const ask = async (has: (answer: unknown) => boolean, limit = BACKEND_WAIT_MS) => {
    const deadline = Date.now() + limit
    for (let left = limit; left > 0; left = deadline - Date.now()) {
      if (await backendHas(has, left)) return true
      // The login of a request does not come back: more questions change nothing.
      if (signedOut) break
      await new Promise((done) => setTimeout(done, BACKEND_POLL_MS))
    }
    return false
  }
  // Loaded only when it is needed: most block writes never push.
  const push = async () =>
    (await import("./convex-push")).pushToDevelopmentBackend(root, backend.address)
  /** The running Convex dev process brings the change; when it does not, FormulaCMS brings it once itself. */
  const takes = async (has: (answer: unknown) => boolean, first = BACKEND_WAIT_MS) => {
    if (await ask(has, first)) return true
    if (signedOut) return false
    await push()
    return ask(has, BACKEND_WAIT_MS)
  }
  return { ask, push, takes }
}

/** A block write that is done only when the backend has it. `operation` writes the
 * files, then calls `confirm`: `taken` reads the answer of the backend, `current`
 * says whether the files are still as written. The running Convex dev process brings
 * the change; when it does not, FormulaCMS brings it once itself. Not confirmed, or
 * any error after a file changed: the files go back and the backend is asked with
 * `asBefore`, because it can have the change already. The lock stays until then.
 * `backend.address` is where `read` asks: only that backend gets the push.
 * Call it outside `withBlockWrite`, which has only one lock for all its writes. */
export async function withConfirmedBlockWrite<T>(
  root: string,
  label: { block: string; source: string },
  backend: BlockBackend,
  operation: (
    confirm: (
      taken: (answer: unknown) => boolean,
      current: () => Promise<boolean>
    ) => Promise<void>
  ) => Promise<T>,
  asBefore: (answer: unknown) => boolean
): Promise<T> {
  const { ask, push, takes } = backendQuestions(root, backend)
  return withBlockWrite(
    root,
    label,
    () =>
      operation(async (taken, current) => {
        // An editor or a git command does not take the lock.
        if (!(await takes(taken)) || !(await current())) throw new BlockArchiveNotTakenError("earlier")
      }),
    async (error, kept) => {
      if (kept) {
        // The files are not a whole set, so they are not pushed.
        if (error instanceof BlockArchiveNotTakenError) throw new BlockArchiveNotTakenError("kept")
        return
      }
      if (await ask(asBefore, BACKEND_BACK_MS)) return
      await push()
      if (await ask(asBefore, BACKEND_BACK_MS)) return
      // This comes first, also after a code error: the block list can be wrong now.
      if (!(error instanceof BlockArchiveNotTakenError))
        (await import("./convex-push")).sayInTerminal(root, "The block change stopped", error)
      throw new BlockArchiveNotTakenError("unknown")
    }
  )
}

/** Recovery resolves the same selected folder and holds its legacy lease too.
 * `afterKept` completes a site with a kept file; the record goes only after it.
 * A kept block list can miss the block that came back, so nothing is rebuilt from it.
 * The earlier content of each kept file goes to `kept/` in the local state folder first. */
export async function recoverBlockChange(
  root = process.cwd(),
  afterKept?: (block: string) => Promise<unknown>
): Promise<BlockRecoveryResult | null> {
  readPlace(root)
  const releaseUse = markLocalStateInUse(root)
  try {
    const state = resolveStatePaths(root)
    const lock = acquire(root, state, "blocks:recover")
    try {
      if (!pendingAt(root, state)) return null
      const pending = readRecord(root, state)
      const result = restore(root, pending)
      const copies = join(relative(root, state.directory), "kept", new Date(pending.startedAt).toISOString().replace(/[:.]/g, "-"))
      for (const { path, prior } of pending.files) {
        if (prior === "absent" || !result.kept.includes(path)) continue
        const copy = rootFile(root, join(copies, path))
        if (!existsSync(copy)) durableWrite(copy, Buffer.from(prior.base64, "base64"))
      }
      const listKept = result.kept.some((path) => path === LIBRARY_BLOCK_MANIFEST || path === SITE_BLOCK_MANIFEST)
      if (result.kept.length && !listKept && afterKept) {
        const { block, startedAt } = result
        const record: BlockChangeRecord = { format: 1, block, startedAt, source: "blocks:recover", files: [] }
        const active: Context = { root: realpathSync(root), state, record, open: true, recovering: true }
        await context.run(active, () => afterKept(block)).finally(() => { active.open = false })
      }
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
