import { statSync } from "node:fs"
import { join } from "node:path"
import { RELEASE_LOCK_FILE, RELEASE_PROVENANCE_FILE, verifyReleaseProvenance } from "../../scripts/check-release-provenance"
import { verifyReleaseTransition, type ReleaseTransitionVerification } from "../../scripts/check-release-transition"
import { isCreationExcluded } from "../setup/creation-receipt"
import { RECORD_PATH, readRecord } from "./record"
import { NotSure, fingerprint, readBytes, readJson, readReleaseFacts, steps, twins, type ReleaseFacts } from "./release-facts"
import { shippedKind } from "./shipped-hash"
import { UPDATE_RECORD_FILE } from "./update-record"
import { classifyUpgradePath, type ChildProvenance, type UpgradeOwnershipManifest } from "./upgrade-ownership"

/**
 * What an update does with one file or one entry of package.json:
 * - replace, add, remove: only the release changed it;
 * - same: nothing to do; kept: only the owner changed or deleted it;
 * - bothChanged: both sides changed it, or one deleted what the other changed;
 * - pathTaken: the release adds a file where the owner has one of their own;
 * - rebuilt: tools make the file again. `why` says when it differs from the
 *   shipped copy or is gone: then the owner may have changed it by hand;
 * - unsafe: a link, a name in other letters, or no file. It is never written.
 */
export type ReleaseGroup = "replace" | "add" | "remove" | "same" | "kept" | "bothChanged" | "pathTaken" | "rebuilt" | "unsafe"

/** One path on three sides: a fingerprint, or null where the file is not there. `executable` names the sides whose file may be run. */
export type FileSides = { path: string; old: string | null; new: string | null; site: string | null | "not read"; executable?: ("old" | "new" | "site")[] }
export type ComparedFile = FileSides & { group: ReleaseGroup; why?: string }
/** Why a path of a release belongs to the owner: it stands in site/, is an asset of a block, was not copied by the installer, or is written by a tool. */
export type OwnerFile = FileSides & { why: "site" | "asset" | "not copied" | "tool" }
/** One entry of package.json on three sides; a side without the entry has no value. A package has its version for each section. */
export type PackagePoint = { path: string[]; old?: unknown; new?: unknown; site?: unknown; group: ReleaseGroup }

type SureFacts = Extract<ReleaseFacts, { sure: true }>
type Release = Pick<SureFacts, "version" | "engineSha" | "digest">
export type ReleaseComparison =
  /** `next`: the release that this site can take first, when the new release declares no step from the present one. */
  | { compared: false; reason: string; next?: string }
  | {
      compared: true
      from: Release
      to: Release
      /** The declared step: its class, its checks and the border for going back. */
      step: ReleaseTransitionVerification
      /** Each engine file once, by path. */
      files: ComparedFile[]
      /** Paths of a release that belong to the owner. An update does not touch them. */
      owner: OwnerFile[]
      /** The name and the version of the site stay as they are once the owner has changed them. `ours`: packages of a release as the site got them. `owner`: packages that the owner added, removed or gave another version. `fields`: everything else. */
      packages: { ours: PackagePoint[]; owner: PackagePoint[]; fields: PackagePoint[] }
      /** pnpm-lock.yaml is made again after the packages are decided. */
      lockfile: ComparedFile
      /** Files of the owner that no release names. */
      ownFiles: { site: number; added: number }
    }

export const PACKAGE = "package.json"
export const LOCKFILE = "pnpm-lock.yaml"
export const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
const byPath = <T extends { path: string }>(list: T[]) => list.sort((a, b) => (a.path < b.path ? -1 : 1))

/** Three sides by content, as Git compares them in a merge. */
function decide(old: string | null, next: string | null, site: string | null): ReleaseGroup {
  if (site === next) return "same"
  if (site === old) return old === null ? "add" : next === null ? "remove" : "replace"
  if (next === old) return "kept"
  return old === null ? "pathTaken" : "bothChanged"
}

export type Json = Record<string, unknown>
export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)

/** Every package with its version for each section, so that a move between sections is one point. */
function packagesOf(json: Json): Map<string, [string[], unknown]> {
  const found = new Map<string, [string[], Json]>()
  for (const section of SECTIONS) for (const [name, version] of Object.entries(json[section] ?? {})) {
    found.set(name, [[name], { ...found.get(name)?.[1], [section]: version }])
  }
  return found
}

/** Every other value of package.json, down to the last level: `["scripts", "dev"]`, `["pnpm", "overrides", "zod"]`. A place that has a value on one side and entries on another is one point. */
function fieldsOf(sides: Json[]): Map<string, [string[], unknown]>[] {
  const found = sides.map(() => new Map<string, [string[], unknown]>())
  const visit = (values: unknown[], path: string[]) => {
    const present = values.filter((value) => value !== undefined)
    if (path.length > 0 && present.some((value) => !isObject(value) || Object.keys(value).length === 0)) {
      values.forEach((value, index) => { if (value !== undefined) found[index]!.set(JSON.stringify(path), [path, value]) })
      return
    }
    const keys = new Set(present.flatMap((value) => Object.keys(value as Json)))
    for (const key of keys) if (path.length > 0 || !SECTIONS.includes(key)) visit(values.map((value) => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined)), [...path, key])
  }
  visit(sides, [])
  return found
}

function comparePoints(sides: Map<string, [string[], unknown]>[], ownPaths: string[] = []): PackagePoint[] {
  return [...new Set(sides.flatMap((side) => [...side.keys()]))].sort().map((key) => {
    const path = sides.find((side) => side.has(key))!.get(key)![0]
    const [old, next, site] = sides.map((side) => side.get(key)?.[1])
    const [a, b, c] = [old, next, site].map((value) => (value === undefined ? null : JSON.stringify(value)))
    const group = decide(a!, b!, c!)
    const own = path.length === 1 && ownPaths.includes(path[0]!)
    return { path, old, new: next, site, group: group === "bothChanged" || group === "pathTaken" ? (own ? "kept" : "bothChanged") : group }
  })
}

const isExecutable = (root: string, path: string) => (statSync(join(root, path)).mode & 0o111) !== 0

function readRelease(root: string, side: string) {
  const facts = readReleaseFacts(root)
  if (!facts.sure) throw new NotSure(`${side}: ${facts.reason}`)
  if (side !== "The site") verifyReleaseProvenance({ root })
  const provenance = readJson<ChildProvenance>(root, RELEASE_PROVENANCE_FILE)
  const hashes = new Map(provenance.files.map((file) => [file.target, file.outputSha256]))
  for (const path of [RELEASE_PROVENANCE_FILE, RELEASE_LOCK_FILE]) hashes.set(path, fingerprint(readBytes(root, path)))
  return { root, facts, hashes, provenance, manifest: readJson<UpgradeOwnershipManifest>(root, "engine.manifest.json") }
}

/**
 * What an update from `oldRelease` to `newRelease` would do with this site.
 * It reads three folders and changes nothing. It refuses, with the reason,
 * when it is not sure which release the site has, when `oldRelease` is another
 * one, or when `newRelease` declares no step from it.
 */
export function compareRelease(site: string, oldRelease: string, newRelease: string): ReleaseComparison {
  let first: string | undefined
  try {
    const mine = readRelease(site, "The site").facts
    const from = readRelease(oldRelease, "The old release")
    const to = readRelease(newRelease, "The new release")
    const same = (a: SureFacts, b: { engineSha: string; digest: string }) => a.engineSha === b.engineSha && a.digest === b.digest
    if (!same(mine, from.facts) || mine.version !== from.facts.version) throw new NotSure(`The site has release ${mine.version} (${mine.engineSha}), but the old folder has ${from.facts.version} (${from.facts.engineSha}).`)
    if (mine.version.localeCompare(to.facts.version, "en", { numeric: true }) >= 0) throw new NotSure(`Release ${to.facts.version} is not later than ${mine.version}.`)
    const declared = readJson<{ transitions?: { class: string; targetTag: string; source: { tag: string } }[] }>(newRelease, "starter.transitions.json").transitions ?? []
    const targets = declared.filter((step) => step.source.tag === `v${mine.version}` && step.class !== "unsupported").map((step) => step.targetTag.slice(1))
    if (!targets.includes(to.facts.version)) first = targets.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1)
    if (targets.length === 0 || first) throw new NotSure(`There is no direct update from ${mine.version} to ${to.facts.version}.`)
    const step = verifyReleaseTransition({ repoRoot: newRelease, sourceTag: `v${mine.version}`, targetTag: `v${to.facts.version}` })
    const source = step.transition.source
    if (!same(mine, { engineSha: source.engineCommitOid, digest: source.generatedTreeDigest })) throw new NotSure(`The step ${step.transition.id} starts from another ${source.tag} than the one of this site.`)
    const links = new Set(mine.unsafe.filter((entry) => entry.why === "link").map((entry) => entry.path))
    const behind = [RECORD_PATH, UPDATE_RECORD_FILE].find((path) => steps(path).some((step) => links.has(step)))
    if (behind) throw new NotSure(`${behind} is behind a link, so the files of the owner are not known.`)

    const record = readRecord(site)
    const assets = [...(record?.items ?? []), ...(record?.deleted ?? [])].flatMap((item) => item.assetPaths ?? [])
    // Also when the owner brought one back.
    const notCopied = new Set([...mine.notCopied, ...mine.added.filter((path) => from.hashes.has(path))])
    // A disk without modes shows every file as one that may be run, also package.json.
    const modes = !isExecutable(site, PACKAGE)
    const paths = [...new Set([...from.hashes.keys(), ...to.hashes.keys()])]
    const twin = twins([...paths, ...mine.site, ...mine.added, ...mine.generated, ...mine.ignored, ...mine.leftOut, ...mine.unsafe.map((entry) => entry.path)])

    const files: ComparedFile[] = []
    const owner: OwnerFile[] = []
    for (const path of paths) {
      const old = from.hashes.get(path) ?? null
      const next = to.hashes.get(path) ?? null
      const classes = [from, to].map((release) => classifyUpgradePath(release.manifest, path, [], release.provenance, {}).class)
      const kind = shippedKind(site, path)
      const bytes = kind === "file" ? readBytes(site, path) : null
      const near = [old, next].find((hash) => hash !== null && bytes && fingerprint(bytes, hash) === hash)
      const now = bytes ? (near ?? fingerprint(bytes)) : null
      const executable = !modes ? [] : ([["old", oldRelease, old], ["new", newRelease, next], ["site", site, now]] as const).filter(([, root, hash]) => hash !== null && isExecutable(root, path)).map(([side]) => side)
      const sides = { path, old, new: next, site: kind === "unsupported" ? ("not read" as const) : now, ...(executable.length > 0 ? { executable } : {}) }
      const why = classes.includes("owner") ? "site"
        : assets.includes(path) ? "asset"
        // A new site does not get these either. A file that the installer leaves out only from now on stays in this site.
        : notCopied.has(path) || (old === null && isCreationExcluded(path)) ? "not copied"
        : classes.includes("tool-rewritten") ? "tool" : null
      if (why && path !== PACKAGE && path !== LOCKFILE) {
        owner.push({ ...sides, why })
        continue
      }
      const danger = steps(path).some((folder) => links.has(folder)) ? "link" : kind === "unsupported" ? "not a file" : twin(path) ? "case" : null
      if (danger) {
        files.push({ ...sides, group: "unsafe", why: danger })
        continue
      }
      // A generated file of the old release came from our tools. One that is new here can meet a file of the owner.
      const made = (old !== null && classes[0] === "generated") || (next !== null && classes[1] === "generated" && now === old)
      const maybe = old !== null && now !== old && now !== next ? { why: "maybe edited by hand" } : {}
      const [a, b, c] = ([["old", old], ["new", next], ["site", now]] as const).map(([side, hash]) => hash && (executable.includes(side) ? `${hash} executable` : hash))
      files.push(made ? { ...sides, group: "rebuilt", ...maybe } : { ...sides, group: decide(a!, b!, c!) })
    }

    const json = [oldRelease, newRelease, site].map((root) => readJson<Json>(root, PACKAGE))
    if (json.some((side) => SECTIONS.some((section) => side[section] !== undefined && !isObject(side[section])))) throw new NotSure(`${PACKAGE}: a list of packages cannot be read.`)
    const packages = comparePoints(json.map(packagesOf))
    const touched = (point: PackagePoint) => JSON.stringify(point.old) !== JSON.stringify(point.site)
    const release = ({ version, engineSha, digest }: SureFacts): Release => ({ version, engineSha, digest })
    return {
      compared: true, from: release(from.facts), to: release(to.facts), step,
      files: byPath(files.filter((file) => file.path !== LOCKFILE && (file.path !== PACKAGE || file.group === "unsafe"))), owner: byPath(owner),
      packages: { ours: packages.filter((point) => !touched(point)), owner: packages.filter(touched), fields: comparePoints(fieldsOf(json), ["name", "version"]) },
      lockfile: files.find((file) => file.path === LOCKFILE) ?? { path: LOCKFILE, old: null, new: null, site: null, group: "same" },
      ownFiles: { site: mine.site.length, added: mine.added.filter((path) => !paths.includes(path)).length },
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return first ? { compared: false, reason: `${reason} Update to ${first} first.`, next: first } : { compared: false, reason }
  }
}
