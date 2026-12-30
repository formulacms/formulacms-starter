import { isUtf8 } from "node:buffer"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { RELEASE_LOCK_FILE, RELEASE_PROVENANCE_FILE } from "../../scripts/check-release-provenance"
import { GIT_OID, RECIPE_VERSION, parseCreationReceipt } from "../setup/creation-receipt"
import { RECORD_PATH, readRecord } from "./record"
import { shippedKind } from "./shipped-hash"
import { UPDATE_RECORD_FILE, parseUpdateRecord } from "./update-record"
import { classifyUpgradePath, type ChildProvenance, type UpgradeOwnershipManifest } from "./upgrade-ownership"

const MANIFEST_FILE = "engine.manifest.json"
const RECEIPT_FILE = ".formulacms/creation-receipt.json"
const PACKAGE_FILE = "package.json"
const STARTER_PACKAGE_NAME = "formulacms-starter"
/** Folders of tools. They hold no file of the release or of the site owner. */
const TOOL_FOLDERS = new Set([".git", ".next", ".convex", "node_modules"])

export type ReleaseFacts =
  | { sure: false; reason: string }
  /** Each file of the site and each shipped path stands in exactly one list. */
  | {
      sure: true
      version: string
      engineSha: string
      /** The seal of the release. This answer does not prove it: compare it with a copy of the release before you write anything. */
      digest: string
      /** Engine files, package.json and the lockfile, compared with what the release shipped. */
      unchanged: string[]
      changed: string[]
      deleted: string[]
      added: string[]
      /** Files of the site owner: `site/` and the block assets that its record names. */
      site: string[]
      /** Shipped files that the record names as the owner's, and that are gone. */
      ownerDeleted: string[]
      /** Tools make these files again, so they are not compared. */
      generated: string[]
      /** Named, never followed or compared: a link, a path of ours that is no file, and names that differ only in the case of letters. */
      unsafe: { path: string; why: "link" | "not a file" | "case" }[]
      /** What .gitignore hides; a folder without files of ours is one name with a closing `/`. */
      ignored: string[]
      /** Not compared: tool folders, the records of the installer and of the updates, and the lock that holds the seal. */
      leftOut: string[]
      /** Files that the installer did not copy. One that the owner brought back is in `added`. */
      notCopied: string[]
    }

type Lock = { recipeVersion: string; engineSha: string; generatedTreeDigest: string }
type Provenance = ChildProvenance & { release: { engineSha: string } }

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex")
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export class NotSure extends Error {}

function read<T>(path: string, reader: () => T): T {
  try {
    return reader()
  } catch (error) {
    throw new NotSure((error as NodeJS.ErrnoException).code === "ENOENT" ? `${path} is missing.` : `${path} cannot be read.`)
  }
}

/** The bytes of a file. A link is never followed. */
export function readBytes(root: string, path: string): Buffer {
  const kind = shippedKind(root, path)
  if (kind !== "file") throw new NotSure(kind === "absent" ? `${path} is missing.` : `${path} is a link or no file.`)
  return read(path, () => readFileSync(join(root, path)))
}

export function readJson<T>(root: string, path: string): T {
  const text = readBytes(root, path).toString("utf8")
  return read(path, () => {
    const value: unknown = JSON.parse(text)
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object")
    return value as T
  })
}

/** The shipped fingerprint when only the line ends of a text differ (Git on Windows writes CRLF), else the fingerprint of the bytes. */
export function fingerprint(bytes: Buffer, shipped?: string): string {
  const raw = sha256(bytes)
  if (raw === shipped || !bytes.includes("\r\n") || bytes.includes(0) || !isUtf8(bytes)) return raw
  const unix = sha256(bytes.toString("utf8").replaceAll("\r\n", "\n"))
  return shipped === undefined || unix === shipped ? unix : raw
}

/** The name and the version in package.json belong to the site, so they are no change of an engine file. */
function starterPackage(bytes: Buffer, version: string): Buffer {
  try {
    return Buffer.from(`${JSON.stringify({ ...JSON.parse(bytes.toString("utf8")), name: STARTER_PACKAGE_NAME, version }, null, 2)}\n`)
  } catch {
    return bytes
  }
}

/** The plain lines of .gitignore: names, paths, `*`, `**`, a closing `/`, and `!` to keep. The last line that matches decides. */
function ignoredBy(text: string): (path: string, directory: boolean) => boolean {
  const rules = text.split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line && !line.startsWith("#")).map((line) => {
    const keep = line.startsWith("!")
    const body = line.slice(keep ? 1 : 0)
    const name = body.replace(/^\/|\/$/g, "")
    const source = name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (glob) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[glob]!)
    return { keep, directory: body.endsWith("/"), pattern: new RegExp(`${body.replace(/\/$/, "").includes("/") ? "^" : "(?:^|/)"}${source}$`) }
  })
  return (path, directory) => rules.findLast((rule) => (directory || !rule.directory) && rule.pattern.test(path))?.keep === false
}

/** A path and each folder above it: `a`, `a/b`, `a/b/c`. */
export const steps = (path: string) => path.split("/").filter(Boolean).map((_, index, parts) => parts.slice(0, index + 1).join("/"))

/** Everything in the site. It enters no link, no tool folder, no folder with its own repository and no ignored folder without files of ours. */
function siteFiles(root: string, ours: Set<string>) {
  const ignored = ignoredBy(shippedKind(root, ".gitignore") === "file" ? readFileSync(join(root, ".gitignore"), "utf8") : "")
  const found = { files: [] as string[], ignored: [] as string[], links: [] as string[], tools: [] as string[] }
  const visit = (folder: string, hidden: boolean) => {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      const directory = entry.isDirectory()
      const hide = hidden || ignored(path, directory)
      if (TOOL_FOLDERS.has(entry.name)) found.tools.push(path)
      else if (entry.isSymbolicLink()) found.links.push(path)
      else if (directory && !existsSync(join(root, path, ".git")) && (!hide || ours.has(path))) visit(path, hide)
      else (hide ? found.ignored : found.files).push(directory ? `${path}/` : path)
    }
  }
  visit("", false)
  return found
}

/** Tells of a path whether another path has the same name in other letters (macOS and Windows see one file). */
export function twins(paths: Iterable<string>): (path: string) => boolean {
  const fold = (path: string) => path.normalize("NFC").toLowerCase()
  const names = new Map<string, Set<string>>()
  for (const path of paths) for (const step of steps(path)) names.set(fold(step), (names.get(fold(step)) ?? new Set()).add(step))
  return (path) => steps(path).some((step) => names.get(fold(step))!.size > 1)
}

/**
 * Which release this site came from, and which engine files the owner changed,
 * deleted or added. It reads only the folder: no network, no Git. The seal in
 * the lock covers the list of fingerprints, which names the source commit and
 * the fingerprint of the engine manifest, which names the version. The release
 * is sure when all of these fit; package.json never decides. The site itself
 * cannot prove its seal (only the lock and the creation receipt hold it), so
 * compare `digest` with a copy of the release.
 */
export function readReleaseFacts(root: string): ReleaseFacts {
  try {
    const bytes = (path: string) => readBytes(root, path)
    const json = <T>(path: string) => readJson<T>(root, path)
    const lock = json<Lock>(RELEASE_LOCK_FILE)
    const provenance = json<Provenance>(RELEASE_PROVENANCE_FILE)
    const manifest = json<UpgradeOwnershipManifest & { engineVersion: string }>(MANIFEST_FILE)
    if (!RECIPE_VERSION.test(lock.recipeVersion) || !GIT_OID.test(lock.engineSha)) throw new NotSure(`${RELEASE_LOCK_FILE} names no release.`)
    const shipped = read(RELEASE_PROVENANCE_FILE, () => new Map(provenance.files.map((file) => [file.target, file.outputSha256])))
    const seal = createHash("sha256")
    const sealed = new Map(shipped).set(RELEASE_PROVENANCE_FILE, fingerprint(bytes(RELEASE_PROVENANCE_FILE)))
    for (const path of [...sealed.keys()].sort()) seal.update(`${path}\0${sealed.get(path)}\0`)
    if (seal.digest("hex") !== lock.generatedTreeDigest || provenance.release?.engineSha !== lock.engineSha) {
      throw new NotSure(`${RELEASE_LOCK_FILE} and ${RELEASE_PROVENANCE_FILE} do not belong together.`)
    }
    const manifestHash = shipped.get(MANIFEST_FILE)
    if (!manifestHash || fingerprint(bytes(MANIFEST_FILE), manifestHash) !== manifestHash) throw new NotSure(`${MANIFEST_FILE} is not the file of the release.`)
    if (manifest.engineVersion !== lock.recipeVersion) {
      throw new NotSure(`${RELEASE_LOCK_FILE} says ${lock.recipeVersion}, but ${MANIFEST_FILE} says ${manifest.engineVersion}.`)
    }
    const record = shippedKind(root, RECORD_PATH) === "file" ? read(RECORD_PATH, () => readRecord(root)) : null
    const assets = [...(record?.items ?? []), ...(record?.deleted ?? [])].flatMap((item) => item.assetPaths ?? [])
    const receipt = shippedKind(root, RECEIPT_FILE) === "file" ? read(RECEIPT_FILE, () => parseCreationReceipt(readFileSync(join(root, RECEIPT_FILE), "utf8"))) : null
    const sameRelease = (["recipeVersion", "engineSha", "generatedTreeDigest"] as const).every((key) => receipt?.blueprint[key] === lock[key])
    // After an update the receipt names an older release; then the record of the updates says what this site never got.
    const update = shippedKind(root, UPDATE_RECORD_FILE) === "file" ? read(UPDATE_RECORD_FILE, () => parseUpdateRecord(readFileSync(join(root, UPDATE_RECORD_FILE), "utf8"))) : null
    const updated = update?.updates.at(-1)!.to
    const sameUpdate = updated?.version === lock.recipeVersion && updated.engineSha === lock.engineSha && updated.digest === lock.generatedTreeDigest
    const notCopied = new Set(sameUpdate ? update!.notCopied : sameRelease ? receipt!.transforms.flatMap((step) => (step.id === "creation-exclusions" ? step.removedPaths : [])) : [])

    const found = siteFiles(root, new Set(["site", ...[...shipped.keys()].flatMap(steps)]))
    const unsafe = new Map<string, "link" | "not a file" | "case">()
    const inSite = [...found.files, ...found.ignored]
    const twin = twins(["site", ...sealed.keys(), ...inSite, ...found.links])
    for (const path of [...sealed.keys(), ...inSite]) if (twin(path)) unsafe.set(path, "case")
    for (const path of found.links) unsafe.set(path, "link")
    const lists = ["unchanged", "changed", "deleted", "added", "site", "ownerDeleted", "generated", "ignored", "leftOut", "notCopied"] as const
    const facts = Object.fromEntries(lists.map((name) => [name, [] as string[]])) as Record<(typeof lists)[number], string[]>
    facts.leftOut.push(...found.tools)
    const hidden = new Set(found.ignored)
    /** The one list of a path. A path that the installer did not copy counts as never shipped. */
    const listOf = (path: string, there: boolean): (typeof lists)[number] => {
      const { class: owner } = classifyUpgradePath(manifest, path, assets, provenance, {})
      if (owner === "owner") return there ? "site" : "ownerDeleted"
      if (owner === "generated") return "generated"
      if (!there) return notCopied.has(path) ? "notCopied" : "deleted"
      if (path === RELEASE_LOCK_FILE || (owner === "tool-rewritten" && !shipped.has(path))) return "leftOut"
      const hash = notCopied.has(path) ? undefined : sealed.get(path)
      if (hash === undefined) return "added"
      if (fingerprint(bytes(path), hash) === hash) return "unchanged"
      return path === PACKAGE_FILE && fingerprint(starterPackage(bytes(path), lock.recipeVersion), hash) === hash ? "unchanged" : "changed"
    }
    for (const path of new Set([...sealed.keys(), ...inSite])) {
      if (unsafe.has(path)) continue
      const kind = sealed.has(path) ? shippedKind(root, path) : "file"
      if (kind === "unsupported") unsafe.set(path, steps(path).some((step) => unsafe.get(step) === "link") ? "link" : "not a file")
      else facts[hidden.has(path) ? "ignored" : listOf(path, kind === "file")].push(path)
    }
    for (const list of Object.values(facts)) list.sort(byName)
    return { sure: true, version: lock.recipeVersion, engineSha: lock.engineSha, digest: lock.generatedTreeDigest, ...facts, unsafe: [...unsafe].map(([path, why]) => ({ path, why })).sort((a, b) => byName(a.path, b.path)) }
  } catch (error) {
    if (error instanceof NotSure) return { sure: false, reason: error.message }
    throw error
  }
}
