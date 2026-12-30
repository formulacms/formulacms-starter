import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { RELEASE_LOCK_FILE, RELEASE_PROVENANCE_FILE } from "../../scripts/check-release-provenance"
import type { ReleaseComparison } from "./compare-release"
import { NotSure, readJson, steps as foldersOf } from "./release-facts"
import type { ChildProvenance } from "./upgrade-ownership"
import { UPDATE_RECORD_FILE, UPDATE_STEPS, isFinished, parseUpdateRecord, type OpenPoint, type UpdateRecord } from "./update-record"
import { PRIVATE, assertTopFolder, besideCommit, gitFor, readTree, sha256, writeUpdate, type Git, type Tree, type WrittenUpdate } from "./write-update"

/**
 * What must not change the checked commit, so it stands in the private Git folder
 * of the repository: the commits that the update made, and the steps, each with
 * the content that it was done on. When it is lost, no step counts, and every
 * commit of the branch counts as the owner's.
 */
type Beside = { format: "formulacms.update-state"; schemaVersion: 1; id: string; ours: string[]; steps: { name: string; content: string }[]
  /** The branch of the site that the update began on. Without a name: none. */
  siteBranch: string | null
  /** The commit that the site gets, and the moment when it began to get it. */
  accepted?: { commit: string; when: number } }
type Written = Extract<WrittenUpdate, { written: true }>
type Opened = {
  opened: true; from: string; to: string; branch: string; commit: string; folder: string
  /** For `git diff <old> <new> -- proxy.ts`. */
  names: { old: string; new: string }
  /** In the commit, but not in the work folder: private files and other repositories. */
  notWritten: string[]
  /** Files of the work folder that no commit holds in this form. */
  changed: string[]
  /** Files there that no commit takes: private ones, and what .gitignore hides. */
  hidden: string[]
  /** Commits of the owner on the branch, the last one first. */
  commits: string[]
  /** The files that these commits, or the owner in the folder, wrote. */
  corrected: string[]
  /** The commit of the site that the update began from. */
  start: string
  /** One fingerprint of all files of the branch but the record of the update. */
  content: string
  steps: { name: string; done: boolean }[]
  /** The branch of the site when the update began, and now. */
  siteBranch: { began: string | null; now: string | null }
  accepted: NonNullable<Beside["accepted"]> | null
  /** The site has the commit of the update, but the rest may not be done. */
  merged: boolean
  /** The place of the command for what is only there while the owner looks. Git takes nothing from it. */
  private: string
  /** The first step that is not done. */
  next: string | null
  /** Only from the call that wrote the branch. */
  written: Written | null
} & Pick<UpdateRecord, "open" | "look">
export type OpenUpdate = { opened: false; reason: string } | Opened
export type DroppedUpdate = { dropped: true; branch: string; commit: string; folder: string; kept?: string } | { dropped: false; reason: string }
type Start = { oldRelease: string; newRelease: string; comparison: ReleaseComparison }

/** Tools fill these folders and files. Nothing in them is work of the owner. */
const BY_TOOLS = /^(node_modules|\.next|next-env\.d\.ts|.*\.tsbuildinfo)$/
export const NO_UPDATE = "There is no unfinished update."
export const LIST_CHANGED = "Your corrections in the copy changed while the question was open. None of your files is deleted."
export const savedIn = (folder: string, what = "a file") => `Somebody saved ${what} in ${folder} while the command was running. Nothing is lost. Run the command again.`
const nameOf = (version: string) => `refs/formulacms/${version}`
const some = (list: string[]) => `${list.slice(0, 5).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`
const notSaved = (paths: string[], folder: string) => `These files changed in ${folder} and are not saved in Git there: ${some(paths)}. Save them in Git there, then run the command again.`
const apartIn = (tree: Tree) => [...tree].filter(([path, { mode }]) => mode === "160000" || PRIVATE.test(path)).map(([path]) => path)

export const isThere = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined
/** Two files or folders, byte for byte, or both are not there. */
export const isSame = (one: string, two: string) => (isThere(one) && isThere(two) ? gitFor(tmpdir(), tmpdir()).run(["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--quiet", "--", one, two]).status === 0 : isThere(one) === isThere(two))

/** Runs `work` with a Git that nothing of the owner takes part in. */
function withGit<T, R>(site: string, work: (git: Git, temporary: string) => T, refused: (reason: string) => R): T | R {
  const temporary = mkdtempSync(join(tmpdir(), "formulacms-update-"))
  try {
    const git = gitFor(site, temporary)
    assertTopFolder(git)
    return work(git, temporary)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return refused(reason === NO_UPDATE || /run the command/i.test(reason) ? reason : `${reason} Correct that, then run the command again.`)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

const branchOf = (git: Git) => git.run(["symbolic-ref", "--short", "--quiet", "HEAD"]).stdout.toString("utf8").trim() || null
const newState = (git: Git, last: UpdateRecord["updates"][number], ours: string[]): Beside => ({ format: "formulacms.update-state", schemaVersion: 1, id: sha256(Buffer.from(JSON.stringify(last))), ours, steps: [], siteBranch: branchOf(git) })
function saveState(path: string, state: Beside) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.part`, `${JSON.stringify(state, null, 2)}\n`)
  renameSync(`${path}.part`, path)
}
function readState(path: string, id: string): Beside | null {
  try {
    const state = JSON.parse(readFileSync(path, "utf8")) as Beside
    return state.format === "formulacms.update-state" && state.schemaVersion === 1 && state.id === id ? state : null
  } catch {
    return null
  }
}

function findUpdate(git: Git) {
  for (const line of git.text(["for-each-ref", "--format=%(objectname) %(refname:lstrip=2)", "refs/heads/formulacms-update-*"]).split("\n").filter(Boolean)) {
    const [end, branch] = line.split(" ") as [string, string]
    const kept = git.run(["cat-file", "blob", `${end}:${UPDATE_RECORD_FILE}`])
    const record = kept.status === 0 ? parseUpdateRecord(kept.stdout.toString("utf8")) : null
    const last = record?.updates.at(-1)
    if (record && last && branch === `formulacms-update-${last.to.version}` && !isFinished(record)) return { branch, end, record, last }
  }
  return null
}

/** A release as one commit without a parent. The same release always gives the same commit. */
function releaseCommit(site: string, temporary: string, root: string, version: string): string {
  const git = gitFor(site, temporary, Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "formulacms"], [`GIT_${who}_EMAIL`, "formulacms@localhost"], [`GIT_${who}_DATE`, "@0 +0000"]])))
  const paths = [...readJson<ChildProvenance>(root, RELEASE_PROVENANCE_FILE).files.map((file) => file.target), RELEASE_PROVENANCE_FILE, RELEASE_LOCK_FILE]
  const oids = git.text(["hash-object", "-w", "--no-filters", "--stdin-paths"], paths.map((path) => `${resolve(root, path)}\n`).join("")).split("\n")
  git.bytes(["read-tree", "--empty"])
  git.bytes(["update-index", "-z", "--index-info"], paths.map((path, index) => `${statSync(join(root, path)).mode & 0o111 ? "100755" : "100644"} ${oids[index]}\t${path}\0`).join(""))
  return git.text(["commit-tree", git.text(["write-tree"])], `formulacms ${version}\n`)
}

/** The work folder of the branch as Git knows it, or the place for a new one beside the site. */
function findFolder(git: Git, site: string, branch: string, version: string) {
  const known = git.text(["worktree", "list", "--porcelain"]).split("\n\n").map((entry) => entry.split("\n"))
  const holder = known.find((lines) => lines.includes(`branch refs/heads/${branch}`))
  const path = resolve(holder?.[0]!.slice("worktree ".length) ?? `${realpathSync(site)}-update-${version}`)
  if (holder === known[0]) throw new NotSure(`Your site is on ${branch}, the branch of the update. Go back to your own branch in Git, then run the command again.`)
  if (path === realpathSync(site)) throw new NotSure(`This folder is the copy of the update. Go to ${known[0]![0]!.slice("worktree ".length)}, the folder of your site, and run the command there.`)
  const there = holder !== undefined && existsSync(join(path, ".git"))
  if (!there && existsSync(path) && readdirSync(path).length > 0) throw new NotSure(`The folder ${path} exists already. Rename it, then run the command again.`)
  return { path, there }
}

/** Git writes the files itself, without a hook. The index gets its place at the end: until then a start that was stopped writes them all again. */
function fillFolder(git: Git, temporary: string, index: string, commit: string, tree: Tree) {
  git.bytes(["read-tree", commit])
  // Git leaves these out, and does not take them for files that the owner deleted.
  git.bytes(["update-index", "-z", "--skip-worktree", "--stdin"], apartIn(tree).map((path) => `${path}\0`).join(""))
  git.bytes(["checkout-index", "--all", "--force", "--index", "--quiet"])
  copyFileSync(join(temporary, "index"), `${index}.part`)
  renameSync(`${index}.part`, index)
}

/** What the work folder holds in another form than the branch: changed, deleted and new files, and apart from them those that no commit takes. */
function changedFiles(git: Git, folder: string, tree: Tree) {
  const apart = new Set(apartIn(tree))
  const changed = [...tree.keys()].filter((path) => (apart.has(path) ? lstatSync(join(folder, path), { throwIfNoEntry: false }) : besideCommit(folder, tree, git, path) === "differs"))
  const folders = new Set([...tree.keys()].flatMap((path) => foldersOf(path).slice(0, -1)))
  const visit = (base: string) => {
    for (const entry of readdirSync(join(folder, base), { withFileTypes: true })) {
      const path = `${base}${entry.name}`
      // The Block editor keeps its notes for "undo" in .formulacms/local. They only fit to the copy.
      if (path === ".git" || path === ".formulacms/local" || BY_TOOLS.test(entry.name) || tree.has(path)) continue
      if (folders.has(path) && entry.isDirectory()) visit(`${path}/`)
      // Our tools leave an empty folder for their notes.
      else if (entry.isDirectory() && readdirSync(join(folder, path)).length === 0) continue
      else changed.push(entry.isDirectory() ? `${path}/` : path)
    }
  }
  visit("")
  const ignored = new Set(git.run(["check-ignore", "-z", "--no-index", "--stdin"], changed.filter((path) => !tree.has(path)).map((path) => `${path}\0`).join("")).stdout.toString("utf8").split("\0"))
  // A new folder counts file by file: a private one can be among them.
  const others = (path: string, ...which: string[]) => git.bytes(["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", ...which, "--", path]).toString("utf8").split("\0").filter((name) => name && !name.split("/").some((part) => BY_TOOLS.test(part)))
  const paths = changed.flatMap((path) => {
    if (!path.endsWith("/") || ignored.has(path)) return [path]
    for (const name of others(path, "--ignored", "--directory")) ignored.add(name)
    return [...new Set([...others(path), ...others(path, "--ignored", "--directory")])]
  })
  // What still ends with `/` here is hidden as a whole, or another repository.
  const isHidden = (path: string) => PRIVATE.test(path) || ignored.has(path) || path.endsWith("/")
  return { changed: paths.filter((path) => !isHidden(path)).sort(), hidden: paths.filter(isHidden).sort() }
}

function filesIn(folder: string, args: string[]): string[] {
  const place = gitFor(folder, tmpdir()).text(["rev-parse", "--absolute-git-dir"])
  return gitFor(folder, tmpdir(), { GIT_INDEX_FILE: join(place, "index") }).bytes(["--literal-pathspecs", ...args]).toString("utf8").split("\0").filter(Boolean)
}
/** The files that Git has ready for the next commit of this folder in another form than its last commit, or than what `against` names. */
export const stagedFiles = (folder: string, against = ["--cached"]) => filesIn(folder, ["diff", "--name-only", "--no-renames", "-z", ...against])
export const twoVersions = (path: string, folder: string) => `${path} has two versions in ${folder}: one that Git has ready for the next commit, and a newer one. ${PRIVATE.test(path) ? "It can hold passwords, so do not save it in Git: keep the version that you need, take the file out of the next commit" : "Save it in Git there"}, then run the command again.`

/**
 * What only the index of the work folder holds would go with it: a version, or that the owner took a file out of Git
 * and kept it. After a stop that index can still be the one of the commit before, but no file of ours is in .gitignore.
 */
function onlyInIndex(folder: string) {
  const [before, disk, deleted] = [["--cached", "HEAD^"], [], ["--cached", "--diff-filter=D"]].map((against) => new Set(stagedFiles(folder, against))) as [Set<string>, Set<string>, Set<string>]
  const there = (...which: string[]) => (deleted.size === 0 ? [] : filesIn(folder, ["ls-files", "--others", "-z", ...which, "--", ...deleted]))
  const out = new Set([...there().filter((path) => before.has(path)), ...there("--ignored", "--exclude-standard")])
  return stagedFiles(folder).filter((path) => out.has(path) || (before.has(path) && disk.has(path)))
    .map((path) => ({ path, stop: out.has(path) ? `Git has the deletion of ${path} ready for the next commit in ${folder}, but the file is still there. Save the deletion in Git there, then run the command again.` : twoVersions(path, folder) }))
}

/** `dropping`: the owner is asked before the copy goes, so what only its index holds is named there and does not stop it. */
function open(git: Git, temporary: string, site: string, start?: Start, dropping = false) {
  const file = join(resolve(site, git.text(["rev-parse", "--git-common-dir"])), "formulacms", "update.json")
  let found = findUpdate(git)
  let written: Written | null = null
  if (found && start && !(start.comparison.compared && start.comparison.to.digest === found.last.to.digest)) throw new NotSure(`The update to ${found.last.to.version} on the branch ${found.branch} is not finished. Finish it or drop it first.`)
  if (!found) {
    if (!start) throw new NotSure(NO_UPDATE)
    const answer = writeUpdate(site, start.oldRelease, start.newRelease, start.comparison, (writer, branch, commit) => {
      const last = parseUpdateRecord(writer.text(["cat-file", "blob", `${commit}:${UPDATE_RECORD_FILE}`])).updates.at(-1)!
      findFolder(writer, site, branch, last.to.version)
      const [from, to] = [releaseCommit(site, temporary, start.oldRelease, last.from.version), releaseCommit(site, temporary, start.newRelease, last.to.version)]
      saveState(file, newState(writer, last, [commit]))
      writer.bytes(["update-ref", "-m", "formulacms: a new update", "--stdin"], `create refs/heads/${branch} ${commit}\nupdate ${nameOf(last.from.version)} ${from}\nupdate ${nameOf(last.to.version)} ${to}\n`)
    })
    if (!answer.written) throw new NotSure(answer.reason)
    written = answer
    found = findUpdate(git)!
  }

  const { branch, end, last, record } = found
  const { path: folder, there } = findFolder(git, site, branch, last.to.version)
  if (!there) git.bytes(["worktree", "add", "--no-checkout", "--force", folder, branch])
  const inside = gitFor(folder, temporary)
  const index = join(inside.text(["rev-parse", "--absolute-git-dir"]), "index")
  const tree = readTree(git, end)
  const staged = existsSync(index) ? onlyInIndex(folder) : []
  if (staged[0] && !dropping) throw new NotSure(staged[0].stop)
  if (!existsSync(index)) {
    // A stop leaves half a file of ours. Another one is from the owner, and Git would write over it.
    const theirs = changedFiles(inside, folder, tree).changed.filter((path) => tree.has(path) && isThere(join(folder, path)) && !git.bytes(["cat-file", "blob", tree.get(path)!.oid]).toString("latin1").startsWith(readFileSync(join(folder, path), "latin1")))
    if (theirs.length > 0) throw new NotSure(`The copy in ${folder} is not complete, and somebody changed ${some(theirs)} there. Move that out of the folder, then run the command again.`)
    fillFolder(inside, temporary, index, end, tree)
  }
  const { changed, hidden } = changedFiles(inside, folder, tree)

  const fresh = newState(git, last, [])
  const state = readState(file, fresh.id) ?? fresh
  const content = sha256(Buffer.from([...tree].filter(([path]) => path !== UPDATE_RECORD_FILE).map(([path, { mode, oid }]) => `${mode} ${oid} ${path}\0`).join("")))
  let done = true
  const steps = [
    ["open points", record.open.length === 0] as const, ["files to look at", record.look.length === 0] as const,
    // Not from the record: an entry that somebody takes out of it is still to be done.
    ...UPDATE_STEPS.map((name) => [name, changed.length === 0 && state.steps.some((step) => step.name === name && step.content === content)] as const),
  ].map(([name, now]) => ({ name, done: (done &&= now) }))
  const commits = git.text(["rev-list", `${last.start}..${end}`]).split("\n").filter((commit) => commit && !state.ours.includes(commit))
  const committed = commits.flatMap((commit) => git.bytes(["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "-z", commit]).toString("utf8").split("\0")).filter((path) => path && path !== UPDATE_RECORD_FILE)
  const mine = git.run(["cat-file", "blob", `HEAD:${UPDATE_RECORD_FILE}`])
  const has = mine.status === 0 ? parseUpdateRecord(mine.stdout.toString("utf8")) : null
  const answer: Opened = {
    opened: true, from: last.from.version, to: last.to.version, branch, commit: end, folder, names: { old: nameOf(last.from.version), new: nameOf(last.to.version) },
    notWritten: apartIn(tree),
    changed, hidden, commits, corrected: [...new Set([...staged.map(({ path }) => path), ...committed, ...changed, ...hidden])].sort(),
    start: last.start,
    siteBranch: { began: state.siteBranch, now: branchOf(git) }, accepted: state.accepted ?? null,
    merged: has !== null && isFinished(has) && JSON.stringify(has.updates.at(-1)) === JSON.stringify(last),
    private: join(dirname(file), "look"),
    content, steps, next: steps.find((step) => !step.done)?.name ?? null, open: record.open, look: record.look, written,
  }
  return { answer, state, file, index }
}

/**
 * The update of a site in its own work folder beside the site. The first call
 * needs both releases and their comparison: it writes the branch and the folder.
 * Every later call finds the update again, makes the folder again when it is
 * gone, and names the first step that is not done. The folder of the site stays
 * as it is. An open point is solved when a commit takes it out of the record.
 */
export const openUpdate = (site: string, start?: Start, dropping = false): OpenUpdate =>
  withGit(site, (git, temporary) => open(git, temporary, site, start, dropping).answer, (reason) => ({ opened: false, reason }))

/** Notes that the next step was done on `content`. */
export const finishStep = (site: string, name: string, content: string): OpenUpdate =>
  withGit(site, (git, temporary) => {
    const { answer, state, file } = open(git, temporary, site)
    if (answer.changed.length > 0) throw new NotSure(notSaved(answer.changed, answer.folder))
    if (answer.content !== content) throw new NotSure(`The copy changed while the step "${name}" was running. Nothing is lost. Run the command again.`)
    if (answer.next !== name) throw new NotSure(`The next step is "${answer.next}", not "${name}". Run the command again.`)
    saveState(file, { ...state, steps: [...state.steps.filter((step) => step.name !== name && step.content === content), { name, content }] })
    return open(git, temporary, site).answer
  }, (reason) => ({ opened: false, reason }))

/**
 * For the files that the tools of an update write: `keep` commits them as a commit
 * of the update, and without it they are again as the branch has them.
 */
export const settleFiles = (site: string, paths: string[], keep: boolean): OpenUpdate =>
  withGit(site, (git, temporary) => {
    const opened = open(git, temporary, site)
    const { changed, to } = opened.answer
    const others = changed.filter((path) => !paths.includes(path))
    if (others.length > 0) throw new NotSure(notSaved(others, opened.answer.folder))
    if (changed.length === 0) return opened.answer
    commitFiles(git, temporary, opened, keep ? changed : [], `Update formulacms to ${to}: lock file and generated files`, true)
    return open(git, temporary, site).answer
  }, (reason) => ({ opened: false, reason }))

/** Saves what the owner corrected in the work folder. `made` are files of the tools: a run that was stopped has left them half written. */
export const saveCorrections = (site: string, made: string[]): OpenUpdate =>
  withGit(site, (git, temporary) => {
    const opened = open(git, temporary, site)
    const mine = opened.answer.changed.filter((path) => !made.includes(path))
    if (mine.length === 0) return opened.answer
    commitFiles(git, temporary, opened, mine, `Corrections in the update of formulacms to ${opened.answer.to}`, false)
    return open(git, temporary, site).answer
  }, (reason) => ({ opened: false, reason }))

/** Saves the answers of the owner: `write` puts them into the work folder, and the points and the files to look at go out of the record. */
export const answerPoints = (site: string, points: OpenPoint[], write: () => void): OpenUpdate =>
  withGit(site, (git, temporary) => {
    const opened = open(git, temporary, site)
    const { folder, changed, to } = opened.answer
    if (changed.length > 0) throw new NotSure(notSaved(changed, folder))
    const place = join(folder, UPDATE_RECORD_FILE)
    const record = parseUpdateRecord(readFileSync(place, "utf8"))
    const answered = new Set(points.map((point) => JSON.stringify(point)))
    write()
    writeFileSync(place, `${JSON.stringify({ ...record, open: record.open.filter((point) => !answered.has(JSON.stringify(point))), look: [] }, null, 2)}\n`)
    commitFiles(git, temporary, opened, [UPDATE_RECORD_FILE, ...new Set(points.map((point) => point.path))], `Choices in the update of formulacms to ${to}`, true)
    return open(git, temporary, site).answer
  }, (reason) => ({ opened: false, reason }))

/** One commit with `paths` as they stand in the work folder. Every other file there is again as the branch has it. */
function commitFiles(git: Git, temporary: string, { answer, state, file, index }: ReturnType<typeof open>, paths: string[], message: string, ours: boolean) {
  const { commit, folder, branch } = answer
  const inside = gitFor(folder, temporary)
  let end = commit
  if (paths.length > 0) {
    inside.bytes(["read-tree", commit])
    inside.bytes(["update-index", "--add", "--remove", "-z", "--stdin"], paths.map((path) => `${path}\0`).join(""))
    end = inside.text(["commit-tree", inside.text(["write-tree"]), "-p", commit], `${message}\n`)
    if (ours) saveState(file, { ...state, ours: [...state.ours, end] })
    git.bytes(["update-ref", "-m", "formulacms: update", `refs/heads/${branch}`, end, commit])
  }
  const tree = readTree(git, end)
  // Git writes over every file of the branch: what somebody saved since the command read the folder would be gone.
  const since = changedFiles(inside, folder, tree).changed.filter((path) => tree.has(path) && (paths.includes(path) || !answer.changed.includes(path)))
  if (since.length > 0) throw new NotSure(savedIn(folder, since.join(", ")))
  fillFolder(inside, temporary, index, end, tree)
}

/** Notes which commit the site begins to get, or that it did not get it. */
export const noteAccepted = (site: string, commit?: string): void =>
  withGit(site, (git, temporary) => {
    const { state, file } = open(git, temporary, site)
    saveState(file, { ...state, accepted: commit ? { commit, when: Date.now() } : undefined })
  }, (reason) => { throw new NotSure(reason) })

/** The last commit of an update that is done: its record says so. It is on no branch yet, so a stop before the site has it loses nothing. */
export const finishedCommit = (site: string): string =>
  withGit(site, (git, temporary) => {
    const { from, to, commit, next, folder } = open(git, temporary, site).answer
    if (next !== null) throw new NotSure(savedIn(folder))
    const record = parseUpdateRecord(git.text(["cat-file", "blob", `${commit}:${UPDATE_RECORD_FILE}`]))
    const blob = git.text(["hash-object", "-w", "--stdin"], `${JSON.stringify({ ...record, finished: true, todo: [] }, null, 2)}\n`)
    git.bytes(["read-tree", commit])
    git.bytes(["update-index", "--cacheinfo", `100644,${blob},${UPDATE_RECORD_FILE}`])
    return git.text(["commit-tree", git.text(["write-tree"]), "-p", commit], `Update formulacms from ${from} to ${to}\n`)
  }, (reason) => { throw new NotSure(reason) })

/** Takes away the branch, the work folder and the two private names. `known`: the files of the owner in them, as the caller has named them. When they are others now, nothing goes.
 * "lose": the owner said yes to losing them. Else they stand in `beside` as they are now, and commits that the site does not have stay in Git on another branch. */
export const dropUpdate = (site: string, known: string[], how: "lose" | { beside: string | null }): DroppedUpdate =>
  withGit<DroppedUpdate, DroppedUpdate>(site, (git, temporary) => {
    const read = () => open(git, temporary, site, undefined, how === "lose")
    const isOther = ({ folder, changed, hidden, corrected }: Opened) => known.join("\0") !== corrected.join("\0") || (how !== "lose" && [...changed, ...hidden].some((path) => (how.beside === null ? isThere(join(folder, path)) : !isSame(join(folder, path), join(how.beside, path)))))
    const before = read().answer
    // The two large folders of the tools take seconds. They go first, so that the last look stands right before the files of the owner.
    if (!isOther(before)) for (const name of ["node_modules", ".next"]) rmSync(join(before.folder, name), { recursive: true, force: true })
    const { answer, file, index } = read()
    const { branch, commit, folder, commits, names } = answer
    if (isOther(before) || isOther(answer)) return { dropped: false, reason: how === "lose" ? LIST_CHANGED : savedIn(folder) }
    let kept: string | undefined
    if (how !== "lose" && commits.length > 0 && git.run(["merge-base", "--is-ancestor", commit, "HEAD"]).status !== 0) {
      for (let number = 1; !kept || git.text(["for-each-ref", `refs/heads/${kept}`]); number++) kept = `${branch}-corrections${number > 1 ? `-${number}` : ""}`
    }
    // Without its index a folder counts as not yet written, so after a stop in here it can be made again.
    rmSync(index)
    for (const name of [...known, ...readdirSync(folder)]) if (name !== ".git") rmSync(join(folder, name), { recursive: true, force: true })
    git.bytes(["worktree", "remove", "--force", folder])
    git.bytes(["update-ref", "--stdin"], `${kept ? `create refs/heads/${kept} ${commit}\n` : ""}delete refs/heads/${branch} ${commit}\ndelete ${names.old}\ndelete ${names.new}\n`)
    rmSync(dirname(file), { recursive: true, force: true })
    return { dropped: true, branch, commit, folder, ...(kept && { kept }) }
  }, (reason) => ({ dropped: false, reason }))
