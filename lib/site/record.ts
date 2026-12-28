import { randomUUID } from "node:crypto"
import {
  closeSync, existsSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs"
import { dirname, join, posix } from "node:path"
import { findGitCopy, isShallowRepository } from "./git-history"
import { guardedPath } from "./linked-paths"
import { RECORD_PATH } from "./list-source"

/**
 * The first-copy record of a child (ownership boundary design, section 5.3).
 * It lists every item the first-copy step made: its files, its asset paths and
 * the original that holds its first content. A reader never needs a time or a
 * template version, so the record has none. `$format` lets a field come back
 * with its first reader.
 */

export const SITE_DIRECTORY = "site"
export { RECORD_PATH }
export const ORIGINALS_DIRECTORY = "site/.formulacms/originals"

/** Files of the record that may be absent: a missing one means "nothing recorded yet", never a refusal. */
export const OPTIONAL_RECORD_FILES: readonly string[] = ["site/block-reference-contracts.json"]

/** An open set. A reader ignores a kind it does not know, with a warning. */
export const KNOWN_KINDS = ["block", "content-type", "part", "chrome", "styles", "text", "settings", "manifest"] as const

/** Every reader asks this before it acts on an item: an unknown kind is left alone (design 5.3). A writer keeps the item as it is. */
export function isKnownKind(kind: string): boolean {
  return (KNOWN_KINDS as readonly string[]).includes(kind)
}
export const ORIGINS = ["first-copy", "block-creator", "owner"] as const
export type RecordOrigin = (typeof ORIGINS)[number]

export type RecordItem = {
  kind: string
  name: string
  template: string
  origin: RecordOrigin
  required: boolean
  paths: string[]
  assetPaths?: string[]
  original: string
  /** Set by `site:remove` while it works on the item; a rerun finishes it. */
  state?: "removing"
}
export type DeletedItem = { kind: string; name: string; assetPaths: string[] }
export type FirstCopyRecord = {
  $format: 1
  motherVersion: string
  items: RecordItem[]
  deleted: DeletedItem[]
}

export class RecordFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RecordFormatError"
  }
}

const NAME = /^[a-z0-9][a-z0-9._-]*$/

export function originalPath(kind: string, name: string): string {
  return `${ORIGINALS_DIRECTORY}/${kind}--${name}.json`
}

/** A path inside `site/`, written the one way: POSIX, no `.`/`..`, no empty part. */
export function isSiteFilePath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("site/") && !path.includes("\\") && !path.includes("\0")
    && posix.normalize(path) === path && !path.endsWith("/") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

/** A path anywhere in the project, relative, written the one way. */
export function isProjectPath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0")
    && posix.normalize(path) === path && !path.endsWith("/") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

function bad(what: string): never {
  throw new RecordFormatError(`site/.formulacms/first-copies.json is not a record this release understands: ${what}. Restore it with Git, or ask for help. Nothing was changed.`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function validateRecord(value: unknown): FirstCopyRecord {
  if (!isObject(value)) bad("it is not a JSON object")
  if (value.$format !== 1) bad(`its format is ${JSON.stringify(value.$format)}, and this release reads format 1`)
  if (typeof value.motherVersion !== "string" || value.motherVersion === "") bad("motherVersion is missing")
  if (!Array.isArray(value.items)) bad("items is not a list")
  if (!Array.isArray(value.deleted)) bad("deleted is not a list")
  const seen = new Set<string>()
  const items: RecordItem[] = value.items.map((raw: unknown, index) => {
    if (!isObject(raw)) bad(`item ${index} is not an object`)
    const { kind, name, template, origin, required, paths, assetPaths, original, state } = raw
    if (typeof kind !== "string" || kind === "") bad(`item ${index} has no kind`)
    if (typeof name !== "string" || !NAME.test(name)) bad(`item ${index} has no valid name`)
    if (typeof template !== "string" || template === "") bad(`${kind} "${name}" has no template`)
    if (!ORIGINS.includes(origin as RecordOrigin)) bad(`${kind} "${name}" has an unknown origin`)
    if (typeof required !== "boolean") bad(`${kind} "${name}" does not say whether it is required`)
    if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => isSiteFilePath(path) && !path.startsWith("site/.formulacms/"))) {
      bad(`${kind} "${name}" has a path outside site/`)
    }
    if (assetPaths !== undefined && (!Array.isArray(assetPaths) || !assetPaths.every(isProjectPath))) bad(`${kind} "${name}" has an invalid asset path`)
    if (original !== originalPath(kind, name)) bad(`${kind} "${name}" names the wrong original`)
    if (state !== undefined && state !== "removing") bad(`${kind} "${name}" has an unknown state`)
    if (seen.has(`${kind}:${name}`)) bad(`${kind} "${name}" is listed twice`)
    seen.add(`${kind}:${name}`)
    return {
      kind, name, template, origin: origin as RecordOrigin, required, paths: [...paths] as string[],
      ...(assetPaths ? { assetPaths: [...assetPaths] as string[] } : {}),
      original,
      ...(state ? { state } : {}),
    }
  })
  const deleted: DeletedItem[] = value.deleted.map((raw: unknown, index) => {
    if (!isObject(raw)) bad(`deleted entry ${index} is not an object`)
    const { kind, name, assetPaths } = raw
    if (typeof kind !== "string" || kind === "" || typeof name !== "string" || !NAME.test(name)) bad(`deleted entry ${index} has no valid kind and name`)
    if (!Array.isArray(assetPaths) || !assetPaths.every(isProjectPath)) bad(`deleted ${kind} "${name}" has an invalid asset path`)
    return { kind, name, assetPaths: [...assetPaths] as string[] }
  })
  return { $format: 1, motherVersion: value.motherVersion, items, deleted }
}

/** One fixed key order, so two machines write the same bytes. */
export function serializeRecord(record: FirstCopyRecord): string {
  const items = record.items.map((item) => ({
    kind: item.kind, name: item.name, template: item.template, origin: item.origin, required: item.required,
    paths: item.paths,
    ...(item.assetPaths ? { assetPaths: item.assetPaths } : {}),
    original: item.original,
    ...(item.state ? { state: item.state } : {}),
  }))
  const deleted = record.deleted.map((entry) => ({ kind: entry.kind, name: entry.name, assetPaths: entry.assetPaths }))
  return `${JSON.stringify({ $format: 1, motherVersion: record.motherVersion, items, deleted }, null, 2)}\n`
}

export function parseRecord(text: string): FirstCopyRecord {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    bad("it is not valid JSON")
  }
  return validateRecord(value)
}

/** The record, or `null` when there is none. A damaged record throws `RecordFormatError`. */
export function readRecord(root: string): FirstCopyRecord | null {
  let text: string
  try {
    text = readFileSync(join(root, RECORD_PATH), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null
    throw error
  }
  return parseRecord(text)
}

/**
 * Replace one file in one step: a reader sees the old file or the new one.
 * `path` is relative to `root`. It is checked here, at the moment of writing,
 * so that no write follows a link, whatever the caller did before.
 */
export function writeFileDurably(root: string, path: string, bytes: Buffer | string, mode?: number): void {
  const target = guardedPath(root, path)
  mkdirSync(dirname(target), { recursive: true })
  const temporary = join(dirname(target), `.${randomUUID()}.site-write.tmp`)
  try {
    const fd = openSync(temporary, "wx", mode ?? 0o644)
    try {
      // openSync applies the umask; a caller that keeps an existing file's mode gets it exactly.
      if (mode !== undefined) fchmodSync(fd, mode)
      writeFileSync(fd, bytes)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
    const directory = openSync(dirname(target), "r")
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}

export function writeRecord(root: string, record: FirstCopyRecord): void {
  writeFileDurably(root, RECORD_PATH, serializeRecord(validateRecord(record)))
}

/** The record after the delete of one item. It keeps the name and the asset paths, so no later run brings the item back. Every delete uses this. */
export function withDeletedItem(record: FirstCopyRecord, { kind, name, assetPaths = [] }: Pick<RecordItem, "kind" | "name" | "assetPaths">): FirstCopyRecord {
  return {
    ...record,
    items: record.items.filter((entry) => !(entry.kind === kind && entry.name === name)),
    deleted: [...record.deleted, { kind, name, assetPaths }],
  }
}

/** Kinds this release does not know. A reader warns and goes on. */
export function unknownKindWarnings(record: FirstCopyRecord): string[] {
  return record.items
    .filter((item) => !isKnownKind(item.kind))
    .map((item) => `The record lists "${item.name}" with the kind "${item.kind}", which this release does not know. It is ignored.`)
}

export type MissingFile = { item: RecordItem; path: string; message: string }

function exists(root: string, path: string): boolean {
  try {
    lstatSync(join(root, path))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return false
    throw error
  }
}

/**
 * The one message for a required file that is gone (seat ruling S1b). The
 * first-copy step and the site check of C5b both call it, so the two never
 * disagree.
 * - Git has the file: the exact `git restore` command, which is Git's command
 *   and not `pnpm site:restore` (that restores a database backup).
 * - Git has no copy: the missing file and the original that holds its first
 *   content, and a plain warning that the original lacks later changes. There
 *   is no put-back command, and nothing is written.
 */
export function missingRequiredFileMessage(root: string, item: RecordItem, path: string): string {
  const copy = findGitCopy(root, path)
  const head = `${path} is missing, and your site needs it (${item.kind} "${item.name}").`
  const notSiteRestore = "This is Git's restore command, not `pnpm site:restore`, which restores a database backup."
  if (copy.kind === "found") return `${head} Git has it. Run \`${copy.command}\` to bring it back. ${notSiteRestore}`
  if (copy.kind === "unknown") return `${head} Git could not tell whether it has a copy. Run \`${copy.command}\` to check, and restore the file from there. ${notSiteRestore}`
  const original = exists(root, item.original)
    ? `The original that formulacms made of this ${item.kind} is saved in ${item.original}. It does not have changes you made later.`
    : `The original that formulacms made of this ${item.kind} should be in ${item.original}, but that file is missing too.`
  const shallow = isShallowRepository(root)
    ? " This copy has no full Git history, so an older commit may still have the file. Run `git fetch --unshallow`, then `git log -- " + path + "`."
    : ""
  return `${head} Git has no copy of it. ${original}${shallow}`
}

/** Every required file that the record lists and the folder lacks, with its message. An item of an unknown kind is ignored. */
export function missingRequiredFiles(root: string, record: FirstCopyRecord): MissingFile[] {
  const missing: MissingFile[] = []
  for (const item of record.items) {
    if (!item.required || item.state === "removing" || !isKnownKind(item.kind)) continue
    for (const path of item.paths) {
      if (OPTIONAL_RECORD_FILES.includes(path) || exists(root, path)) continue
      missing.push({ item, path, message: missingRequiredFileMessage(root, item, path) })
    }
  }
  return missing
}
