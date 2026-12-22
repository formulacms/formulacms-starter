import { createHash } from "node:crypto"
import { isSiteFilePath, type RecordOrigin, ORIGINS } from "./record"

/**
 * An original keeps the first content of one record item, by value: every
 * file of the item, as text when the bytes are valid UTF-8 and as base64
 * otherwise. Reset (a later unit) restores it, so images come back with the
 * exact bytes. Block-creator blocks have an original too, because they have no
 * formulacms template to start from.
 *
 * `sha256` covers the decoded bytes: for each path in sorted order, the path,
 * the byte length and the bytes. A damaged original never restores.
 */

export type OriginalFile = { encoding: "utf8" | "base64"; content: string }
export type Original = {
  $format: 1
  kind: string
  name: string
  origin: RecordOrigin
  motherVersion: string
  files: Record<string, OriginalFile>
  sha256: string
}

export class OriginalFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "OriginalFormatError"
  }
}

export function filesDigest(files: ReadonlyMap<string, Buffer>): string {
  const hash = createHash("sha256")
  for (const path of [...files.keys()].sort()) {
    const bytes = files.get(path)!
    hash.update(path)
    hash.update("\0")
    hash.update(String(bytes.length))
    hash.update("\0")
    hash.update(bytes)
    hash.update("\0")
  }
  return hash.digest("hex")
}

function encode(bytes: Buffer): OriginalFile {
  const text = bytes.toString("utf8")
  return Buffer.from(text, "utf8").equals(bytes)
    ? { encoding: "utf8", content: text }
    : { encoding: "base64", content: bytes.toString("base64") }
}

export function makeOriginal(input: {
  kind: string
  name: string
  origin: RecordOrigin
  motherVersion: string
  files: ReadonlyMap<string, Buffer>
}): Original {
  const files: Record<string, OriginalFile> = {}
  for (const path of [...input.files.keys()].sort()) {
    if (!isSiteFilePath(path)) throw new OriginalFormatError(`An original cannot hold ${path}: it is not a file inside site/.`)
    files[path] = encode(input.files.get(path)!)
  }
  return {
    $format: 1, kind: input.kind, name: input.name, origin: input.origin, motherVersion: input.motherVersion,
    files, sha256: filesDigest(input.files),
  }
}

export function serializeOriginal(original: Original): string {
  return `${JSON.stringify(original, null, 2)}\n`
}

function damaged(what: string): never {
  throw new OriginalFormatError(`An original is damaged: ${what}. It was not used.`)
}

/** Read and check an original. The decoded bytes must match `sha256`. */
export function parseOriginal(text: string): Original {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    damaged("it is not valid JSON")
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) damaged("it is not a JSON object")
  const raw = value as Record<string, unknown>
  if (raw.$format !== 1) damaged(`its format is ${JSON.stringify(raw.$format)}, and this release reads format 1`)
  if (typeof raw.kind !== "string" || typeof raw.name !== "string" || typeof raw.motherVersion !== "string") damaged("kind, name or motherVersion is missing")
  if (!ORIGINS.includes(raw.origin as RecordOrigin)) damaged("its origin is unknown")
  if (typeof raw.files !== "object" || raw.files === null || Array.isArray(raw.files)) damaged("files is not an object")
  const files: Record<string, OriginalFile> = {}
  for (const [path, file] of Object.entries(raw.files as Record<string, unknown>)) {
    const entry = file as Partial<OriginalFile> | null
    if (!isSiteFilePath(path)) damaged(`${path} is not a file inside site/`)
    if (!entry || (entry.encoding !== "utf8" && entry.encoding !== "base64") || typeof entry.content !== "string") damaged(`${path} has no content`)
    files[path] = { encoding: entry.encoding, content: entry.content }
  }
  const original = { ...(raw as unknown as Original), files }
  if (filesDigest(originalBytes(original)) !== raw.sha256) damaged("its checksum does not match its content")
  return original
}

/** The decoded bytes of every file of an original. */
export function originalBytes(original: Original): Map<string, Buffer> {
  const bytes = new Map<string, Buffer>()
  for (const [path, file] of Object.entries(original.files)) {
    bytes.set(path, file.encoding === "utf8" ? Buffer.from(file.content, "utf8") : Buffer.from(file.content, "base64"))
  }
  return bytes
}

/**
 * The files Reset may restore for one record item: an original that names a
 * path outside the item's own paths is refused (design 5.5), so a damaged or
 * swapped original can never write somewhere else.
 */
export function originalBytesForItem(original: Original, itemPaths: readonly string[]): Map<string, Buffer> {
  for (const path of Object.keys(original.files)) {
    if (!itemPaths.includes(path)) throw new OriginalFormatError(`The original holds ${path}, which is not one of the files of this item. It was not used.`)
  }
  return originalBytes(original)
}
