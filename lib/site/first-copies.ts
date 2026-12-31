import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { PLACE_PATH, readPlace, type Place } from "../place"
import { rootFile } from "../blocks/authoring/paths"
import { hasCreationRecord, interruptedCreationMessage } from "../content-types/authoring/recovery"
import { adoptionRefusal, generatedPaths } from "./adoption"
import { applyAdditive } from "./additive"
import {
  firstCopyList, importClosureProblems, listProblems, listRenames,
  type FirstCopyItem, type FirstCopyList,
} from "./first-copy-list"
import { findGitCopy, isShallowRepository, SHALLOW_NOTE, siteHasCommit } from "./git-history"
import { LinkedPathError, assertWritable, guardedFolder } from "./linked-paths"
import { makeOriginal, serializeOriginal } from "./originals"
import {
  RECORD_PATH, RecordFormatError, isKnownKind, missingRequiredFiles, originalPath, readRecord, serializeRecord, unknownKindWarnings,
  type FirstCopyRecord, type RecordItem,
} from "./record"
import { checkSiteFileImports } from "./import-allowlist"
import { rewriteImports } from "./rewrite-imports"
import { FIRST_COPIES_SOURCE, lockTargets, withSiteStepLock } from "./step-lock"

/**
 * `scripts/site-first-copies.ts` makes a child's `site/` folder once, in one
 * step, with a record and an original of every item. It never writes over the
 * site owner's work, and a killed run never leaves a half-made `site/`.
 * Design 5.2, steps 1 to 7:
 *  1. record exists: append missing names, sync, stop (repairs a killed run);
 *  2. no record but `site/` has files: stop and list them;
 *  3. Git has a `site/` that is gone: refuse, name the exact Git command;
 *  4. adoption refusal (an older site): refuse;
 *  5. build everything in `.site-staging/`, record last;
 *  6. validate the staged copy (import allowlist, typecheck), one rename;
 *  7. run the block and content-type syncs.
 * It never commits. It never writes through a link: every
 * target of the run is checked in `decide`, before the lock and before the
 * first change, and each writer checks again (`linked-paths.ts`).
 */

export const STAGING_DIRECTORY = ".site-staging"
export const COMMIT_LINE =
  "Commit site/ now, with the generated files outside it that changed too. Then Git can bring them back, and a hosted build finds them."
const NOTHING_CHANGED = "Nothing was changed."

/** A refusal. The message is for the site owner; nothing was written. */
export class FirstCopyRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = "FirstCopyRefusal"
  }
}

export type StepName = "staged" | "validated" | "renamed" | "blocks-synced" | "content-types-synced"

export type Runners = {
  /** Typecheck the staged copy with the given temporary configuration file. Throws when it fails. */
  typecheck(input: { root: string; configPath: string }): Promise<void> | void
  syncBlocks(root: string): Promise<void>
  syncContentTypes(root: string): Promise<void>
}

export type RunOptions = {
  root?: string
  list?: FirstCopyList
  runners: Runners
  log?: (line: string) => void
  /** Called at each stage; a test uses it to stop or kill the run at that point. */
  step?: (name: StepName) => void | Promise<void>
}

type Plan = { kind: "rerun"; record: FirstCopyRecord } | { kind: "first"; shallow: boolean }

function refuse(message: string): never {
  throw new FirstCopyRefusal(message)
}

/** A target that sits behind a link, or is not a plain file, is a refusal. Nothing has been changed yet. */
function assertTargets(root: string, targets: readonly string[]): void {
  try {
    assertWritable(root, targets)
  } catch (error) {
    if (error instanceof LinkedPathError) refuse(error.message)
    throw error
  }
}

/** What either run writes besides the site's own files and the lock: the generated files of the two syncs. */
function sharedTargets(root: string): string[] {
  return [...generatedPaths(root)]
}

type SiteState = "absent" | "has-files" | "not-a-folder"

function siteState(root: string): SiteState {
  let info
  try {
    info = lstatSync(join(root, "site"))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent"
    throw error
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return "not-a-folder"
  // An empty folder holds no work; the one rename can take its place.
  return readdirSync(join(root, "site")).length === 0 ? "absent" : "has-files"
}

function listSiteFiles(root: string, limit: number): { files: string[]; more: number } {
  const files: string[] = []
  let total = 0
  const visit = (directory: string) => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) visit(path)
      else {
        total += 1
        if (files.length < limit) files.push(path)
      }
    }
  }
  visit("site")
  return { files, more: total - files.length }
}

function readMotherVersion(root: string): string {
  try {
    const value = JSON.parse(readFileSync(join(root, "engine.manifest.json"), "utf8")) as { engineVersion?: unknown }
    if (typeof value.engineVersion === "string" && value.engineVersion !== "") return value.engineVersion
  } catch {
    /* fall through to the one message */
  }
  throw new Error("engine.manifest.json is missing or has no engineVersion, so the record cannot say which formulacms release made the copies.")
}

/** Read-only. Throws `FirstCopyRefusal` with the one message that fits, or returns what to do. */
function decide(root: string, list: FirstCopyList): Plan {
  // The place file is the first thing read, and it sits in .formulacms/. A link there is named, not "cannot tell".
  // The lock folder is checked here too: every path of the run takes the lock, also one that has nothing to write.
  assertTargets(root, [PLACE_PATH, ...lockTargets(root)])
  let place: Place
  try {
    place = readPlace(root)
  } catch {
    refuse(`formulacms cannot tell what this folder is, because .formulacms/place.json is missing or damaged. ${NOTHING_CHANGED}`)
  }
  if (place === "mother") refuse(`This folder is the formulacms source, not a site. The first-copy step only runs in a site that was made from a starter. ${NOTHING_CHANGED}`)
  // Every path of the step ends with the content-type sync, which would register a half-created type.
  if (hasCreationRecord(root)) refuse(`${interruptedCreationMessage("Run pnpm dev again.")}\n${NOTHING_CHANGED}`)
  const problems = listProblems(list)
  if (problems.length > 0) throw new Error(`The first-copy list of this formulacms release has mistakes:\n${problems.join("\n")}`)

  const state = siteState(root)
  if (state === "not-a-folder") refuse(`site exists, but it is not a plain folder (a file or a link). The first-copy step never writes there. ${NOTHING_CHANGED}`)
  if (state === "has-files") {
    // A record behind a link is never read, trusted or written.
    assertTargets(root, [RECORD_PATH])
    let record: FirstCopyRecord | null
    try {
      record = readRecord(root)
    } catch (error) {
      if (error instanceof RecordFormatError) refuse(error.message)
      throw error
    }
    if (record) {
      const missing = missingRequiredFiles(root, record)
      if (missing.length > 0) refuse(`${missing.map((entry) => entry.message).join("\n")}\n${NOTHING_CHANGED}`)
      // Every file this run may write: the token files of the additive step, and what the lock and the syncs write.
      assertTargets(root, [...list.additive.map((spec) => spec.file), ...sharedTargets(root)])
      return { kind: "rerun", record }
    }
    const { files, more } = listSiteFiles(root, 12)
    const copy = findGitCopy(root, RECORD_PATH)
    const restore = copy.kind === "found" ? ` Git has the record. Run \`${copy.command}\` to bring it back. This is Git's restore command, not \`pnpm site:restore\`, which restores a database backup.` : ""
    refuse(
      `site/ has files but no first-copy record (${RECORD_PATH}), so the first-copy step stops. It never writes into a folder that has files.\n`
      + `Files found: ${files.join(", ")}${more > 0 ? ` and ${more} more` : ""}.${restore}\n`
      + `If the record was deleted by mistake, bring it back. Otherwise move site/ aside and run the step again. ${NOTHING_CHANGED}`
    )
  }

  const copy = findGitCopy(root, "site/")
  const never = "The first-copy step never replaces your work with defaults."
  const notSiteRestore = "This is Git's restore command, not `pnpm site:restore`, which restores a database backup."
  if (copy.kind === "found") refuse(`site/ was deleted. Git has a copy of it. Run \`${copy.command}\` to bring it back. ${notSiteRestore} ${never} ${NOTHING_CHANGED}`)
  if (copy.kind === "unknown") refuse(`Git could not tell whether site/ was committed before. Run \`${copy.command}\` to check. If it lists commits, bring site/ back with \`git restore --source=<that commit> site/\`. ${notSiteRestore} ${never} ${NOTHING_CHANGED}`)

  // A type that we make from a template is not the type of that name that the old list has.
  const copied = list.items.filter(({ kind, files }) => kind === "content-type" && files.some(({ from }) => from?.startsWith("convex/lib/contentTypes/")))
  const adoption = adoptionRefusal(root, copied.map(({ name }) => name))
  if (adoption) refuse(`${adoption}\n${NOTHING_CHANGED}`)
  assertTargets(root, [`${STAGING_DIRECTORY}/.folder-check`, ...sharedTargets(root)])
  return { kind: "first", shallow: isShallowRepository(root) }
}

type Staged = { written: Map<string, Buffer>; record: FirstCopyRecord }

function itemOf(item: FirstCopyItem): RecordItem {
  return {
    kind: item.kind,
    name: item.name,
    template: item.template,
    origin: item.origin ?? "first-copy",
    required: item.required,
    paths: item.files.map((file) => file.to),
    ...(item.assetPaths && item.assetPaths.length > 0 ? { assetPaths: [...item.assetPaths] } : {}),
    original: originalPath(item.kind, item.name),
  }
}

function manifestWithEntries(text: string, key: "blocks" | "contentTypes", entries: readonly Record<string, unknown>[]): string {
  const value = JSON.parse(text) as Record<string, unknown>
  const existing = value[key]
  if (value.$format !== 1 || !Array.isArray(existing)) throw new Error(`The ${key} manifest template is not a format 1 list.`)
  return `${JSON.stringify({ ...value, [key]: [...existing, ...entries] }, null, 2)}\n`
}

/** Build the bytes of every file, each original and the record. Nothing is written yet. */
function buildStaged(root: string, list: FirstCopyList, motherVersion: string): Staged {
  const renames = listRenames(list)
  const contents = new Map<string, Buffer>()
  for (const item of list.items) {
    for (const file of item.files) {
      if (file.content !== undefined) {
        contents.set(file.to, Buffer.from(file.content, "utf8"))
        continue
      }
      const bytes = readFileSync(rootFile(root, file.from!))
      contents.set(file.to, /\.(?:tsx?|mts)$/.test(file.to) ? Buffer.from(rewriteImports(bytes.toString("utf8"), file.from!, renames), "utf8") : bytes)
    }
  }
  for (const key of ["blocks", "contentTypes"] as const) {
    const entries = list.items.flatMap((item) => (item.manifestEntry?.list === key ? [item.manifestEntry.entry] : []))
    const manifest = list.items.find((item) => item.kind === "manifest" && (item.name === key || (key === "contentTypes" && item.name === "content-types")))
    if (!manifest) continue
    const path = manifest.files[0].to
    contents.set(path, Buffer.from(manifestWithEntries(contents.get(path)!.toString("utf8"), key, entries), "utf8"))
  }
  const written = new Map<string, Buffer>()
  for (const [path, bytes] of contents) written.set(path.slice("site/".length), bytes)
  const items: RecordItem[] = []
  for (const item of list.items) {
    const record = itemOf(item)
    items.push(record)
    const original = makeOriginal({
      kind: item.kind, name: item.name, origin: record.origin, motherVersion,
      files: new Map(item.files.map((file) => [file.to, contents.get(file.to)!])),
    })
    written.set(record.original.slice("site/".length), Buffer.from(serializeOriginal(original), "utf8"))
  }
  const record: FirstCopyRecord = { $format: 1, motherVersion, items, deleted: [] }
  written.set(RECORD_PATH.slice("site/".length), Buffer.from(serializeRecord(record), "utf8"))
  return { written, record }
}

function writeNewFile(path: string, bytes: Buffer): void {
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, "wx", 0o644)
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function walkFiles(directory: string, base = directory, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) walkFiles(path, base, found)
    else found.push(path.slice(base.length + 1))
  }
  return found
}

/**
 * The temporary typecheck configuration. It extends `tsconfig.build.json`, so
 * tests stay out as C3d made it, and it reads `@/site/*` from the staging
 * folder because `site/` does not exist yet. The inherited `include` is
 * replaced: a root `**` glob does not enter a dot folder, and nothing imports
 * the staged files yet.
 */
export function stagedTsconfig(root: string): string {
  let inherited: string[] = []
  try {
    const parsed = JSON.parse(readFileSync(join(root, "tsconfig.build.json"), "utf8")) as { exclude?: string[] }
    inherited = (parsed.exclude ?? []).map((entry) => `../${entry}`)
  } catch {
    inherited = ["../node_modules"]
  }
  return `${JSON.stringify({
    extends: "../tsconfig.build.json",
    compilerOptions: {
      incremental: false,
      noEmit: true,
      paths: { "@/site/*": ["./*"], "@/*": ["../*"] },
    },
    include: ["./**/*.ts", "./**/*.tsx", "./**/*.mts", "../next-env.d.ts", "../**/*.d.ts"],
    exclude: [...inherited, "../.next", "./**/*.test.ts", "./**/*.test.tsx"],
  }, null, 2)}\n`
}

function formatAllowlist(problems: string[]): string {
  return `The copied files do not pass the import list, so nothing was written to site/:\n${problems.join("\n")}`
}

async function makeFirstCopies(root: string, list: FirstCopyList, runners: Runners, step: (name: StepName) => Promise<void>): Promise<RecordItem[]> {
  const motherVersion = readMotherVersion(root)
  const closure = importClosureProblems(list, (from) => readFileSync(rootFile(root, from), "utf8"))
  if (closure.length > 0) throw new Error(`The first-copy list of this formulacms release leaves imports unclassified:\n${closure.join("\n")}`)
  const staging = guardedFolder(root, STAGING_DIRECTORY)
  rmSync(staging, { recursive: true, force: true }) // a stale folder from a run that died; only inside the lock, and never a link
  try {
    const { written, record } = buildStaged(root, list, motherVersion)
    for (const [path, bytes] of written) writeNewFile(join(staging, path), bytes)
    await step("staged")

    const refusals = [...written].flatMap(([path, bytes]) => checkSiteFileImports(`site/${path}`, bytes.toString("utf8")))
    if (refusals.length > 0) throw new Error(formatAllowlist(refusals.map((refusal) => refusal.message)))
    const configPath = join(staging, "tsconfig.typecheck.json")
    writeFileSync(configPath, stagedTsconfig(root))
    try {
      await runners.typecheck({ root, configPath })
    } finally {
      rmSync(configPath, { force: true })
    }
    // Nothing but what this step wrote may become site/.
    const present = new Set(walkFiles(staging))
    for (const path of present) {
      if (!written.has(path)) {
        if (path.endsWith(".tsbuildinfo")) rmSync(join(staging, path))
        else throw new Error(`The typecheck left an unexpected file in the staging folder: ${path}. Nothing was written to site/.`)
      }
    }
    for (const path of written.keys()) if (!existsSync(join(staging, path))) throw new Error(`The staging folder lost ${path}. Nothing was written to site/.`)
    await step("validated")

    if (siteState(root) !== "absent") throw new Error("site/ appeared while the copies were made. The step stopped and wrote nothing into it.")
    renameSync(staging, join(root, "site"))
    const directory = openSync(root, "r")
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
    await step("renamed")
    return record.items
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
}

export async function runFirstCopies(options: RunOptions): Promise<string[]> {
  const root = options.root ?? process.cwd()
  const list = options.list ?? firstCopyList
  const lines: string[] = []
  const log = (line: string) => {
    lines.push(line)
    options.log?.(line)
  }
  const step = async (name: StepName) => {
    await options.step?.(name)
  }
  // Read-only: a refusal writes nothing, not even the lock folder.
  decide(root, list)
  return withSiteStepLock(root, FIRST_COPIES_SOURCE, async () => {
    const plan = decide(root, list)
    if (plan.kind === "first") {
      const items = await makeFirstCopies(root, list, options.runners, step)
      log(`First copies made in site/: ${items.map((item) => item.name).join(", ")}.`)
      log(`The record is ${RECORD_PATH}. The original of each item is in site/.formulacms/originals/.`)
    } else {
      for (const warning of unknownKindWarnings(plan.record)) log(warning)
      for (const item of plan.record.items.filter((entry) => entry.state === "removing" && isKnownKind(entry.kind))) {
        log(`${item.name} is being removed. Run \`pnpm site:remove ${item.name}\` to finish.`)
      }
      applyAdditive(root, list.additive, log)
    }
    await options.runners.syncBlocks(root)
    await step("blocks-synced")
    await options.runners.syncContentTypes(root)
    await step("content-types-synced")
    if (plan.kind === "rerun") {
      const known = new Set([...plan.record.items.map((item) => `${item.kind}:${item.name}`), ...plan.record.deleted.map((item) => `${item.kind}:${item.name}`)])
      // The record does not know what the owner copied by hand: the line would lead to a second copy, over their work.
      const isThere = (item: FirstCopyList["items"][number]) => item.files.every((file) => existsSync(join(root, file.to)))
      const available = list.items.filter((item) => !known.has(`${item.kind}:${item.name}`) && !isThere(item)).map((item) => item.name)
      if (available.length > 0) log(`Available, not copied: ${available.join(", ")}.`)
      log("The block and content-type lists are up to date.")
    } else if (plan.shallow) log(SHALLOW_NOTE)
    // The last line, and only while Git has no commit of site/.
    if (!siteHasCommit(root)) log(COMMIT_LINE)
    return lines
  })
}
