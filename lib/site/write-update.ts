import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { RELEASE_LOCK_FILE, RELEASE_PROVENANCE_FILE } from "../../scripts/check-release-provenance"
import { generatedFileProblem, RELEASE_GENERATED_FILES } from "../modules/generated-files"
import { LOCKFILE, PACKAGE, SECTIONS, compareRelease, isObject, type ComparedFile, type Json, type ReleaseComparison } from "./compare-release"
import { RECORD_PATH } from "./record"
import { NotSure, fingerprint, readBytes, readReleaseFacts, steps, twins } from "./release-facts"
import { shippedKind } from "./shipped-hash"
import { UPDATE_RECORD_FILE, UPDATE_STEPS, isFinished, parseUpdateRecord, type OpenPoint, type UpdateRecord } from "./update-record"

export type WrittenUpdate =
  | { written: false; reason: string }
  | ({
      written: true
      branch: string
      commit: string
      start: string
      /** Files of the folder that the starting commit does not hold in this form. They stay where they are, and the branch does not have them. */
      uncommitted: string[]
      /** What .gitignore hides. It is not on the branch. */
      ignored: string[]
      /** In the commit, but not compared with the folder: private files and other repositories. */
      notRead: string[]
    } & Pick<UpdateRecord, "finished" | "open" | "look" | "todo">)

const RECEIPT_FILE = ".formulacms/creation-receipt.json"
export const SEALED = [RELEASE_LOCK_FILE, RELEASE_PROVENANCE_FILE, "engine.manifest.json"]
const IN_PROGRESS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply", "sequencer"]
export const PRIVATE = /(^|\/)(\.env(?![^/]*\.example$)[^/]*|private-state\.json|[^/]*\.(key|pem|p12|pfx)|id_rsa|id_ed25519)(\/|$)/
const API = "convex/_generated/api.d.ts"
const LFS = "version https://git-lfs"
export const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

/**
 * Git for a site, without anything of the owner in the way: the index stands in
 * `temporary`, and no hook, monitor or variable of the shell takes part.
 */
export function gitFor(site: string, temporary: string, more: Record<string, string> = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_") || /^GIT_(AUTHOR|COMMITTER|CONFIG)_/.test(name)))
  Object.assign(env, { GIT_INDEX_FILE: join(temporary, "index"), GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...more })
  const settings = [`core.hooksPath=${join(temporary, "hooks")}`, "hook.reference-transaction.enabled=false", "hook.post-index-change.enabled=false", "core.fsmonitor=false", "core.splitIndex=false", "core.untrackedCache=false"]
  const run = (args: string[], input: string | Buffer = "") => {
    const result = spawnSync("git", ["--no-optional-locks", "-C", site, ...settings.flatMap((setting) => ["-c", setting]), ...args], { env: env as NodeJS.ProcessEnv, input, maxBuffer: 512 * 1024 * 1024 })
    if (result.error || result.status === null) throw new NotSure(`Git did not run: ${result.error?.message ?? result.signal}.`)
    return result
  }
  const bytes = (args: string[], input?: string | Buffer) => {
    const result = run(args, input)
    if (result.status !== 0) throw new NotSure(`git ${args[0]}: ${result.stderr.toString("utf8").trim()}`)
    return result.stdout
  }
  return { run, bytes, text: (args: string[], input?: string | Buffer) => bytes(args, input).toString("utf8").trim() }
}

export type Git = ReturnType<typeof gitFor>

/** The mark of a merge, a rebase or the like that Git has not finished in the folder of the site. */
export function unfinishedInGit(git: Git, site: string): string | undefined {
  const paths = git.text(["rev-parse", ...IN_PROGRESS.flatMap((name) => ["--git-path", name])]).split("\n")
  return IN_PROGRESS.find((_, index) => existsSync(resolve(site, paths[index]!)))
}

export function assertTopFolder(git: Git) {
  const place = git.run(["rev-parse", "--is-inside-work-tree", "--show-prefix"])
  const [inside, prefix] = place.stdout.toString("utf8").split("\n")
  if (place.status !== 0 || inside !== "true") throw new NotSure(`The site has no Git repository that can be read. ${place.stderr.toString("utf8").trim()} If it has none yet, run git init in the folder of your site and save your files in Git.`)
  if (prefix) throw new NotSure(`The site is the folder ${prefix} of a larger Git repository. The update can only write to a repository of which the site is the top folder. Give your site a repository of its own.`)
}

export type Tree = Map<string, { mode: string; oid: string }>
export const readTree = (git: Git, commit: string): Tree => new Map(git.bytes(["ls-tree", "-r", "-z", "--full-tree", commit]).toString("utf8").split("\0").filter(Boolean).map((line) => {
  const [info, path] = [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)]
  const [mode, , oid] = info.split(" ") as [string, string, string]
  return [path, { mode, oid }] as const
}))
/** The name that Git gives to a file, in a repository with names as long as `like`. */
const idOf = (bytes: Buffer, like: string) => createHash(like.length === 40 ? "sha1" : "sha256").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")

/** One path of a folder beside a commit. Only line ends may differ, and Git LFS keeps a pointer in the commit. */
export function besideCommit(folder: string, tree: Tree, git: Git, path: string): "same" | "differs" | "not in Git" | "Git LFS" | "not read" {
  const entry = tree.get(path)
  if (entry && (entry.mode === "160000" || PRIVATE.test(path))) return "not read"
  const stats = lstatSync(join(folder, path), { throwIfNoEntry: false })
  if (!entry) return stats ? "not in Git" : "same"
  if (entry.mode === "120000") return stats?.isSymbolicLink() && idOf(Buffer.from(readlinkSync(join(folder, path))), entry.oid) === entry.oid ? "same" : "differs"
  if (shippedKind(folder, path) !== "file") return "differs"
  const bytes = readBytes(folder, path)
  if ([bytes, Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1")].some((text) => idOf(text, entry.oid) === entry.oid)) return "same"
  const committed = git.bytes(["cat-file", "blob", entry.oid])
  if (committed.toString("latin1", 0, LFS.length) === LFS) return committed.includes(`oid sha256:${sha256(bytes)}`) ? "Git LFS" : "differs"
  return fingerprint(committed) === fingerprint(bytes) ? "same" : "differs"
}

/** Sets one entry. A new entry gets the place that it has in `like`, and an empty object that `like` does not have goes away. */
export function setEntry(target: Json, [key, ...rest]: string[], value: unknown, like: Json) {
  let next = value
  if (rest.length > 0) {
    const inner = isObject(target[key!]) ? target[key!] as Json : {}
    setEntry(inner, rest, value, isObject(like[key!]) ? like[key!] as Json : {})
    next = Object.keys(inner).length > 0 || Object.hasOwn(like, key!) ? inner : undefined
  }
  if (next === undefined) delete target[key!]
  else if (Object.hasOwn(target, key!)) target[key!] = next
  else {
    const names = Object.keys(like)
    const before = names.slice(0, names.indexOf(key!)).findLast((name) => Object.hasOwn(target, name))
    const entries = Object.entries(target)
    entries.splice(entries.findIndex(([name]) => name === before) + 1, 0, [key!, next])
    for (const name of Object.keys(target)) delete target[name]
    Object.assign(target, Object.fromEntries(entries))
  }
}

/** Sets one package: its version in each section that a release has it in, and none in the others. */
export function setPackage(json: Json, path: string[], value: unknown, like: Json) {
  for (const section of SECTIONS) if (Object.hasOwn((json[section] ?? {}) as Json, path[0]!) || (value as Json | undefined)?.[section] !== undefined) setEntry(json, [section, ...path], (value as Json | undefined)?.[section], like)
}

/** A changed package.json with the indent, the line ends and the last line of the owner. */
export function withForm(text: string, json: Json): string {
  const written = JSON.stringify(json, null, /^[ \t]+(?=")/m.exec(text)?.[0] ?? 2) + (/\r?\n$/.exec(text)?.[0] ?? "")
  return text.includes("\r\n") ? written.replace(/\r?\n/g, "\r\n") : written
}

/** The list of the Convex files: the one of the new release with the lines of the owner, each after the line that it follows now. Convex makes it again. */
function withOwnLines(next: string, old: string, site: string): string {
  const [lines, before] = [next.split("\n"), new Set(old.split("\n"))]
  let place = 0
  for (const line of site.replaceAll("\r\n", "\n").split("\n")) {
    const at = lines.indexOf(line)
    if (at >= 0) place = at + 1
    else if (!before.has(line)) lines.splice(place++, 0, line)
  }
  return lines.join("\n")
}

const makeBranch = (git: Git, branch: string, commit: string) => { git.bytes(["update-ref", "-m", "formulacms: a new update", `refs/heads/${branch}`, commit, "0".repeat(commit.length)]) }

/**
 * Writes the update of `comparison` as one commit on a new branch of the site's
 * repository. The folder, the index, the present branch and the settings of the
 * owner stay as they are: everything is made in Git's object store, and the last
 * step makes the branch. A stop before that step leaves nothing that counts.
 * The update is never finished after this: see `open`, `look` and `todo`.
 * With another `last` the answer is the same; one that does nothing makes it a preview.
 */
export function writeUpdate(site: string, oldRelease: string, newRelease: string, comparison: ReleaseComparison, last = makeBranch): WrittenUpdate {
  const temporary = mkdtempSync(join(tmpdir(), "formulacms-update-"))
  try {
    const git = gitFor(site, temporary)
    assertTopFolder(git)
    const head = git.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
    if (head.status !== 0) throw new NotSure("The site has no commit yet.")
    const start = head.stdout.toString("utf8").trim()
    const busy = unfinishedInGit(git, site)
    if (busy) throw new NotSure(`Git is in the middle of a merge, a rebase or the like (${busy}).`)

    const present = compareRelease(site, oldRelease, newRelease)
    if (!present.compared) throw new NotSure(present.reason)
    if (JSON.stringify(present) !== JSON.stringify(comparison)) throw new NotSure("Your site changed while the update began. Run the command again.")
    const facts = readReleaseFacts(site)
    if (!facts.sure) throw new NotSure(facts.reason)
    const previous = shippedKind(site, UPDATE_RECORD_FILE) === "file" ? parseUpdateRecord(readBytes(site, UPDATE_RECORD_FILE).toString("utf8")) : null
    if (previous && !isFinished(previous)) throw new NotSure(`The update to ${previous.updates.at(-1)!.to.version} is not finished.`)
    const branch = `formulacms-update-${present.to.version}`
    if (git.text(["for-each-ref", `refs/heads/${branch}`])) {
      const kept = git.run(["cat-file", "blob", `refs/heads/${branch}:${UPDATE_RECORD_FILE}`])
      const begun = kept.status === 0 ? parseUpdateRecord(kept.stdout.toString("utf8")) : null
      const last = begun?.updates.at(-1)
      throw new NotSure(!last || isFinished(begun!) ? `The branch ${branch} exists already, and it is no unfinished update.`
        : `The branch ${branch} holds an update from ${last.from.version} to ${last.to.version} that is not finished. It began at ${last.when} from ${last.start.slice(0, 9)}; open: ${begun!.open.length}, to look at: ${begun!.look.length}, to do: ${begun!.todo.length}.`)
    }

    const tree = readTree(git, start)
    const blob = (path: string) => git.bytes(["cat-file", "blob", tree.get(path)!.oid])
    const beside = (path: string) => besideCommit(site, tree, git, path)
    const wrong = RELEASE_GENERATED_FILES.find((path) => existsSync(join(oldRelease, path)) && generatedFileProblem(tree.has(path) ? blob(path).toString("utf8") : null))
    if (wrong) throw new NotSure(`${wrong} is not the file of release ${present.from.version}. Formulacms owns this file: put it back from the release before the update.`)

    const changes = new Map<string, { mode: string; bytes: Buffer } | null>()
    const open: OpenPoint[] = []
    const look: string[] = []
    const folders = new Set([...tree.keys()].flatMap((path) => steps(path).filter((step) => step !== path)))
    const twin = twins([...tree.keys(), ...present.files.filter((file) => file.group === "add" || file.group === "rebuilt").map((file) => file.path)])
    const leave = ({ path, old, new: next, site: now }: ComparedFile, why: string) => open.push({ path, why, old, new: next, site: now })
    /** The mode of the new release, but a mode that the owner changed stays. */
    const modeOf = ({ path, executable = [] }: ComparedFile) => {
      const now = tree.get(path)?.mode === "100755"
      return (tree.has(path) && now !== executable.includes("old") ? now : executable.includes("new")) ? "100755" : "100644"
    }
    const merge = (path: string): Buffer | null => {
      const names = ["site", "old", "new"].map((side) => join(temporary, side))
      const sides = [blob(path), readBytes(oldRelease, path), readBytes(newRelease, path)]
      if (sides[0]!.toString("latin1", 0, LFS.length) === LFS) return null
      sides.forEach((bytes, index) => writeFileSync(names[index]!, bytes))
      const result = git.run(["merge-file", "-p", ...names])
      return result.status === 0 ? result.stdout : null
    }

    const decided = [PACKAGE, RECORD_PATH, RECEIPT_FILE, UPDATE_RECORD_FILE].filter((path) => beside(path) !== "same")
    for (const file of present.files) {
      const { path, group } = file
      const moved = file.old !== file.new || file.executable?.includes("old") !== file.executable?.includes("new")
      if (!moved) continue
      if (group === "pathTaken" || group === "unsafe") {
        leave(file, group === "unsafe" ? file.why! : "path taken")
        continue
      }
      const state = beside(path)
      const rebuilt = group === "rebuilt"
      if (!rebuilt && (state === "differs" || state === "not read" || (state !== "same" && SEALED.includes(path)))) decided.push(path)
      else if (state !== "same" && !(rebuilt && state === "differs")) leave(file, state)
      else if ((group === "add" || (rebuilt && !tree.has(path))) && (twin(path) || folders.has(path) || steps(path).some((step) => step !== path && tree.has(step)))) leave(file, "path taken")
      else if (group === "remove" && (tree.get(path)?.mode === "100755") !== Boolean(file.executable?.includes("old"))) leave(file, "deleted on one side")
      else if (group === "remove" || (rebuilt && file.new === null)) changes.set(path, null)
      // The tools of the new release put the site in again.
      else if (rebuilt) changes.set(path, { mode: modeOf(file), bytes: path === API && tree.has(path) ? Buffer.from(withOwnLines(...([newRelease, oldRelease].map((root) => readBytes(root, path).toString("utf8")) as [string, string]), blob(path).toString("utf8"))) : readBytes(newRelease, path) })
      else if (group === "replace" || group === "add") changes.set(path, { mode: modeOf(file), bytes: readBytes(newRelease, path) })
      else if (group === "bothChanged") {
        const merged = file.site !== null && file.new !== null ? merge(path) : null
        if (merged) {
          changes.set(path, { mode: modeOf(file), bytes: merged })
          look.push(path)
        } else leave(file, file.site === null || file.new === null ? "deleted on one side" : "both changed")
      }
    }
    if (decided.length > 0) throw new NotSure(`The folder differs from the last commit in files that the update needs: ${decided.slice(0, 5).join(", ")}${decided.length > 5 ? ` and ${decided.length - 5} more` : ""}. Commit them first.`)
    const { lockfile } = present
    if (lockfile.group === "unsafe") leave(lockfile, lockfile.why!)
    else if (beside(LOCKFILE) === "not in Git") leave(lockfile, "not in Git")

    // package.json: the points that only the release changed. The rest of the text stays as the owner wrote it.
    if (!open.some((point) => point.path === PACKAGE)) {
      const text = blob(PACKAGE).toString("utf8")
      const json = JSON.parse(text) as Json
      const like = JSON.parse(readBytes(newRelease, PACKAGE).toString("utf8")) as Json
      const { ours, owner, fields } = present.packages
      const plain = (group: string) => group === "replace" || group === "add" || group === "remove"
      for (const { path, group, new: value } of fields) if (plain(group)) setEntry(json, path, value, like)
      for (const { path, group, new: value } of [...ours, ...owner]) if (plain(group)) setPackage(json, path, value, like)
      for (const { path, group, ...sides } of [...ours, ...owner, ...fields]) if (group === "bothChanged") open.push({ path: PACKAGE, point: path, why: "both changed", ...sides })
      if ([...ours, ...owner, ...fields].some((point) => plain(point.group))) {
        changes.set(PACKAGE, { mode: tree.get(PACKAGE)!.mode, bytes: Buffer.from(withForm(text, json)) })
      }
    }

    // Our own files are proven once more: the folder of the release may have changed since it was compared.
    for (const file of present.files) {
      const bytes = changes.get(file.path)?.bytes
      if (bytes && !look.includes(file.path) && file.path !== API && fingerprint(bytes, file.new!) !== file.new) throw new NotSure(`The new release: ${file.path} has changed.`)
    }
    const missing = SEALED.find((path) => !changes.get(path) || look.includes(path))
    if (missing) throw new NotSure(`${missing} cannot be written.`)

    const release = (root: string, side: { version: string; engineSha: string; digest: string }) => ({ ...side, lockSha256: sha256(readBytes(root, RELEASE_LOCK_FILE)) })
    const rest = { finished: false, open, look, todo: [...UPDATE_STEPS] }
    const record: UpdateRecord = {
      format: "formulacms.update-record", schemaVersion: 1,
      updates: [...(previous?.updates ?? []), { from: release(oldRelease, present.from), to: release(newRelease, present.to), when: new Date().toISOString(), start }],
      notCopied: present.owner.filter((file) => file.why === "not copied" && file.new !== null).map((file) => file.path), ...rest,
    }
    changes.set(UPDATE_RECORD_FILE, { mode: "100644", bytes: Buffer.from(`${JSON.stringify(record, null, 2)}\n`) })
    parseUpdateRecord(changes.get(UPDATE_RECORD_FILE)!.bytes.toString("utf8"))

    const written = [...changes].filter((change): change is [string, { mode: string; bytes: Buffer }] => change[1] !== null)
    mkdirSync(join(temporary, "blobs"))
    const sources = written.map(([, { bytes }], index) => {
      const source = join(temporary, "blobs", String(index))
      writeFileSync(source, bytes)
      return source
    })
    const ids = git.text(["hash-object", "-w", "--no-filters", "--stdin-paths"], `${sources.join("\n")}\n`).split("\n")
    if (written.some(([, { bytes }], index) => ids[index] !== idOf(bytes, start))) throw new NotSure("Git stored a file in another form.")
    git.bytes(["read-tree", start])
    const removed = [...changes].filter(([, change]) => change === null).map(([path]) => `0 ${"0".repeat(start.length)}\t${path}\0`)
    git.bytes(["update-index", "-z", "--index-info"], [...removed, ...written.map(([path, { mode }], index) => `${mode} ${ids[index]}\t${path}\0`)].join(""))
    const message = `Update formulacms from ${present.from.version} to ${present.to.version}\n\nThis update is not finished. ${UPDATE_RECORD_FILE} names what is open.\n`
    const commit = git.text(["commit-tree", git.text(["write-tree"]), "-p", start], message)

    const others = [...facts.unchanged, ...facts.changed, ...facts.added, ...facts.site, ...facts.generated, ...facts.leftOut, ...facts.unsafe.map((entry) => entry.path)]
      .filter((path) => !tree.has(path) && lstatSync(join(site, path), { throwIfNoEntry: false })?.isDirectory() === false)
    const states = [...tree.keys()].map((path) => [path, beside(path)] as const)
    const uncommitted = [...others, ...states.filter(([, state]) => state === "differs").map(([path]) => path)].sort()
    const notRead = states.filter(([, state]) => state === "not read").map(([path]) => path)
    last(git, branch, commit)
    return { written: true, branch, commit, start, uncommitted, ignored: facts.ignored, notRead, ...rest }
  } catch (error) {
    return { written: false, reason: error instanceof Error ? error.message : String(error) }
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}
