import { spawnSync } from "node:child_process"
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { RELEASE_LOCK_FILE } from "../../scripts/check-release-provenance"
import { RELEASE_GENERATED_FILES } from "../modules/generated-files"
import { readPlace } from "../place"
import { RECIPE_VERSION } from "../setup/creation-receipt"
import { checkUpdate, listed as list, madeFiles, runIn, type RedCheck } from "./check-update"
import { LOCKFILE, compareRelease } from "./compare-release"
import { NotSure, fingerprint, readBytes, readJson } from "./release-facts"
import { shippedKind } from "./shipped-hash"
import { choose } from "./update-choices"
import { LIST_CHANGED, NO_UPDATE, dropUpdate, finishStep, finishedCommit, isSame, isThere, noteAccepted, openUpdate, saveCorrections, savedIn, settleFiles, stagedFiles, twoVersions, type OpenUpdate } from "./update-folder"
import { endLook, isYes, type Look, lookAtUpdate } from "./update-look"
import { LOOK_STEP } from "./update-record"
import { PRIVATE, SEALED, besideCommit, gitFor, readTree, unfinishedInGit, type Tree } from "./write-update"

export type UpdateOptions = {
  site: string
  /** The public repository with one tag for each release. */
  releases?: string
  print: (line: string) => void
  /** Ctrl-C answers with an empty text: that is a no. */
  ask: (question: string) => Promise<string>
  look?: Look
}
type Opened = Extract<OpenUpdate, { opened: true }>

const RELEASES = "https://github.com/formulacms/formulacms-starter.git"
const AGAIN = "then run the command again."
const COPY_CHANGED = "Files of the copy changed. It is checked again."
const later = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })
const NOT_IN = (paths: string[]) => `These files of yours are not in the update: ${list(paths)}.`

/** Git as the owner runs it: with their name, their settings and their hooks. */
function ownGit(site: string, args: string[], input = ""): string {
  const env = Object.fromEntries([...Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_") || /^GIT_(AUTHOR|COMMITTER|CONFIG)_/.test(name)), ["GIT_TERMINAL_PROMPT", "0"], ["LC_ALL", "C"]])
  const result = spawnSync("git", ["--no-optional-locks", "--literal-pathspecs", "-C", site, ...args], { env: env as NodeJS.ProcessEnv, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  if (result.status !== 0) throw new NotSure(`git ${args[0]} did not succeed. ${(result.stderr || result.error?.message || "").trim().replace(/\s+/g, " ")} Correct that, ${AGAIN}`)
  return result.stdout
}

const namesOf = (output: string) => output.split("\0").filter(Boolean)
/** For Git commands that take the names of files as input. */
const NAMED = ["--pathspec-from-file=-", "--pathspec-file-nul"]
/** Every file of the site that its last commit does not hold in this form, one by one, but not what .gitignore hides. `added`: the commit does not have it at all. */
const unsavedFiles = (site: string) =>
  namesOf(ownGit(site, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all"])).map((line) => ({ added: /^(\?\?|A.| A)/.test(line), path: line.slice(3) }))

/** Saves these files of the site and no other, whatever else the next commit of the owner was to hold. */
function save(site: string, paths: string[], message: string) {
  ownGit(site, ["add", "--all", ...NAMED], paths.join("\0"))
  const changed = stagedFiles(site).filter((name) => paths.some((path) => path.replace(/\/$/, "") === name))
  if (changed.length > 0) ownGit(site, ["commit", "--quiet", "--message", message, ...NAMED], changed.join("\0"))
}

/** The version that the site names. The comparison proves it later. */
function versionOf(site: string): string {
  try {
    const version = readJson<{ recipeVersion?: unknown }>(site, RELEASE_LOCK_FILE).recipeVersion
    if (typeof version === "string" && RECIPE_VERSION.test(version)) return version
  } catch { /* The file is not there, or it is no JSON. */ }
  throw new NotSure(`${RELEASE_LOCK_FILE} does not name the version of formulacms that this site has. Get this file back from an earlier commit in Git, ${AGAIN}`)
}

/** The latest release that anybody may use: a version without a word behind it. */
function latestRelease(releases: string, temporary: string): string {
  const tags = gitFor(temporary, temporary).run(["ls-remote", "--tags", "--refs", releases, "v*"])
  const latest = tags.stdout.toString("utf8").split("\n").flatMap((line) => /\trefs\/tags\/v(\d+\.\d+\.\d+)$/.exec(line)?.[1] ?? []).sort(later).at(-1)
  if (tags.status !== 0 || !latest) throw new NotSure(`Could not get the versions of formulacms. Check your internet connection, ${AGAIN}`)
  return latest
}

/** One release as a plain folder, byte for byte. `compareRelease` proves its seal. */
function getRelease(releases: string, version: string, temporary: string): string {
  const folder = join(temporary, version)
  const git = gitFor(temporary, temporary, { GIT_INDEX_FILE: join(folder, ".git/index") })
  if (git.run(["clone", "--quiet", "--depth", "1", "--branch", `v${version}`, "--template=", "-c", "core.autocrlf=false", "-c", "core.eol=lf", releases, folder]).status !== 0) {
    throw new NotSure(`Could not get formulacms ${version}. Check your internet connection, ${AGAIN}`)
  }
  rmSync(join(folder, ".git"), { recursive: true, force: true })
  return folder
}

/** Starts an update, or tells why there is nothing to start. It changes the site only by commits that the owner agreed to. */
async function start({ site, releases = RELEASES, print, ask }: UpdateOptions, temporary: string): Promise<Opened | null> {
  const agreed = async (question: string) => {
    const yes = isYes(await ask(`${question} [y/N] `))
    if (!yes) print("The update did not start. To start it later, run pnpm site:update again.")
    return yes
  }
  if (unfinishedInGit(gitFor(site, temporary), site)) throw new NotSure(`A merge is not finished in your site folder. Finish it in the program where you began it, ${AGAIN}`)
  const from = versionOf(site)
  const latest = latestRelease(releases, temporary)
  if (later(from, latest) >= 0) {
    print(`Your site has formulacms ${from} already.`)
    return null
  }

  const isSecret = ({ added, path }: { added: boolean; path: string }) => added && PRIVATE.test(path)
  // One that .gitignore names, but that was put on the list for the next commit before: it goes off that list, and stays in the folder.
  for (const { path } of unsavedFiles(site).filter(isSecret)) {
    if (existsSync(join(site, path)) && gitFor(site, temporary).run(["check-ignore", "--quiet", "--no-index", "--", path]).status === 0) try {
      ownGit(site, ["rm", "--cached", "--quiet", "--", path])
    } catch (error) {
      // Git keeps a version that is neither in a commit nor on the disk.
      throw stagedFiles(site, []).includes(path) ? new NotSure(twoVersions(path, site)) : error
    }
  }
  const unsaved = unsavedFiles(site)
  const secret = unsaved.find(({ path }) => PRIVATE.test(path))
  if (secret) throw new NotSure(secret.added ? `${secret.path} can hold passwords. Add it to .gitignore, ${AGAIN}`
    : `${secret.path} can hold passwords, and its change is not saved in Git. Take the passwords out of it, or take it out of Git and add it to .gitignore. Save that in the program that you use for Git, ${AGAIN}`)
  if (unsaved.length > 0) {
    let paths = unsaved.map(({ path }) => path)
    const message = "Save the site before the update of formulacms"
    if (!await agreed(`These changes are not saved in Git yet: ${paths.join(", ")}. Save them in Git and start?`)) return null
    // What Git has ready is saved first, as it is: the file can have a newer version, or be gone.
    const ready = stagedFiles(site)
    if (ready.length > 0) {
      const other = ready.find((path) => !paths.includes(path))
      if (other) throw new NotSure(`${other} was not in the question, and Git has it ready for the next commit. Look at it, ${AGAIN}`)
      ownGit(site, ["commit", "--quiet", "--message", message])
      paths = unsavedFiles(site).map(({ path }) => path).filter((path) => paths.includes(path))
    }
    // Without a name, `git add` takes every file.
    if (paths.length > 0) save(site, paths, message)
  }
  // Only Git brings the lock file from the copy into the site.
  const git = gitFor(site, temporary)
  const ignore = /^(.*?):\d+:(?!!)/.exec(git.run(["check-ignore", "--verbose", "--no-index", "--", LOCKFILE]).stdout.toString("utf8"))?.[1]
  if (ignore && !readTree(git, "HEAD").has(LOCKFILE)) throw new NotSure(`${ignore} keeps ${LOCKFILE} out of Git, and the update needs it there. Take it out of ${ignore}, save your changes in Git, ${AGAIN}`)
  const oldRelease = getRelease(releases, from, temporary)
  for (const path of [...SEALED, ...RELEASE_GENERATED_FILES].filter((name) => shippedKind(oldRelease, name) === "file")) {
    const shipped = fingerprint(readBytes(oldRelease, path))
    if (shippedKind(site, path) === "file" && fingerprint(readBytes(site, path), shipped) === shipped) continue
    if (!await agreed(`${path} must be as it came with ${from}. Put it back and start?`)) return null
    cpSync(join(oldRelease, path), join(site, path))
    save(site, [path], `Put ${path} back as it came with formulacms ${from}`)
  }

  let newRelease = getRelease(releases, latest, temporary)
  let comparison = compareRelease(site, oldRelease, newRelease)
  // The latest release can need the one before it first.
  if (!comparison.compared && comparison.next) {
    newRelease = getRelease(releases, comparison.next, temporary)
    comparison = compareRelease(site, oldRelease, newRelease)
  }
  if (!comparison.compared) throw new NotSure(`The update cannot start: ${comparison.reason} "Update your site" in docs/starter/operations.md says what to do.`)
  const update = openUpdate(site, { oldRelease, newRelease, comparison })
  if (!update.opened) throw new NotSure(update.reason)
  print(`Updating from ${update.from} to ${update.to} in a copy of your site: ${update.folder}. Your site does not change until you accept.`)
  return update
}

/** The unfinished update, without what a look has left that was cut off. */
function openAgain(site: string, dropping = false): OpenUpdate {
  const update = openUpdate(site, undefined, dropping)
  return update.opened && endLook(update.folder, update.private) ? openUpdate(site, undefined, dropping) : update
}

const siteChanged = (site: string, { start: began }: Opened) => ownGit(site, ["rev-parse", "HEAD"]).trim() !== began || unsavedFiles(site).length > 0

/** The branch of the site that the update began on is the one that gets it. */
function sameBranch({ siteBranch: { began, now } }: Opened) {
  if (began === now) return
  const [there, here] = [began, now].map((name) => (name ? `"${name}"` : "no branch"))
  throw new NotSure(`The update began on the branch ${there}, and your site is on ${here} now. Nothing changed. Go back to ${there}, ${AGAIN} To give the update up, run pnpm site:update drop.`)
}

/** Files of the owner that would go away with a folder, or under a file of the update: they stay beside the site. */
function keepBeside(from: string, copy: string, paths: string[], message: string, print: UpdateOptions["print"]) {
  let kept = `${copy}-corrections`
  for (let number = 2; existsSync(kept); number++) kept = `${copy}-corrections-${number}`
  mkdirSync(kept)
  for (const path of paths) if (existsSync(join(from, path))) cpSync(join(from, path), join(kept, path), { recursive: true, verbatimSymlinks: true })
  print(`${message} They are saved in ${kept}.`)
  return kept
}

/** The files of the update that a stop has left half in the site, while Git wrote them. */
function halfMerged(site: string, { accepted, start: began }: Opened): string[] {
  if (!accepted || ownGit(site, ["rev-parse", "HEAD"]).trim() !== began) return []
  const paths = namesOf(ownGit(site, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", began, accepted.commit]))
  const unsaved = new Set(unsavedFiles(site).map(({ path }) => path))
  return paths.some((path) => unsaved.has(path)) ? paths : []
}

/**
 * Ends what Git began there. A file that is neither as before nor as in the update is the work of
 * the owner since then, or was half written. One that is as before, but written since then, was put back by the owner.
 */
function finishMerge({ site, print }: UpdateOptions, { accepted, start: began, folder }: Opened, paths: string[]) {
  const git = gitFor(site, tmpdir())
  const { commit, when } = accepted!
  const [before, after] = [readTree(git, began), readTree(git, commit)]
  const isAsIn = (tree: Tree, path: string) => ["same", "Git LFS"].includes(besideCommit(site, tree, git, path))
  const there = (path: string) => lstatSync(join(site, path), { throwIfNoEntry: false })
  const theirsNow = () => paths.filter((path) => there(path) && !isAsIn(after, path) && (!isAsIn(before, path) || there(path)!.mtimeMs > when)), theirs = theirsNow()
  const gone = paths.filter((path) => !there(path) && before.has(path) && after.has(path))
  const kept = theirs.length > 0 ? keepBeside(site, folder, theirs, NOT_IN(theirs), print) : ""
  if (theirsNow().join("\0") !== theirs.join("\0") || theirs.some((path) => !isSame(join(site, path), join(kept, path)))) throw new NotSure(savedIn(site))
  if (gone.length > 0) print(`These files were missing in your site, and the update brings them back: ${list(gone)}. Delete them again if you do not want them.`)
  // The stopped Git has left its lock.
  rmSync(resolve(site, ownGit(site, ["rev-parse", "--git-path", "index.lock"]).trim()), { force: true })
  ownGit(site, ["reset", "--quiet", ...NAMED], paths.join("\0"))
  ownGit(site, ["restore", `--source=${commit}`, "--staged", "--worktree", ...NAMED], paths.join("\0"))
  ownGit(site, ["update-ref", "-m", "formulacms: update", "HEAD", commit, began])
}

/** The copy goes without a question: `known` are the files of the owner there, and `beside` has those that no commit holds. Each commit of the owner stays in Git. */
function dropCopy({ site, print }: UpdateOptions, known: string[], beside: string | null) {
  const dropped = dropUpdate(site, known, { beside })
  if (dropped.dropped && dropped.kept) print(`Your earlier corrections are kept in Git, on the branch ${dropped.kept}.`)
  return dropped
}

/** The site has the files of the update. Only when it has its packages too, the copy and the notes of the update go. */
function finish(options: UpdateOptions, to: string) {
  const { site, print } = options
  if (!runIn(site, ["install", "--frozen-lockfile"]).green) throw new NotSure(`Your site has formulacms ${to}, but not its packages yet. Check your internet connection. Run pnpm install in the folder of your site, ${AGAIN}`)
  const update = openUpdate(site)
  const rest = update.opened ? [...update.changed, ...update.hidden] : []
  const stays = update.opened ? rest.filter((path) => isThere(join(update.folder, path))) : []
  const beside = update.opened && stays.length > 0 ? keepBeside(update.folder, update.folder, stays, NOT_IN(stays), print) : null
  if (rest.length > stays.length) print(`You deleted ${rest.filter((path) => !stays.includes(path)).join(", ")} in the copy after the checks, so your site still has it. Delete it there if you do not want it.`)
  const dropped = dropCopy(options, update.opened ? update.corrected : [], beside)
  if (!dropped.dropped) print(dropped.reason)
  const unsaved = unsavedFiles(site).map(({ path }) => path)
  print(`Your site has formulacms ${to}. To work on it, start pnpm dev again. To put it online, ${unsaved.length > 0 ? `save these changes in Git first: ${list(unsaved)}. Then ` : ""}run pnpm site:prod. Before the first time from this folder, follow docs/starter/hosting.md.`)
}

/** The site gets the update. Only here does its folder change. */
async function accept(options: UpdateOptions, update: Opened): Promise<void> {
  const { site, print, ask } = options
  sameBranch(update)
  // Not earlier: each look reads the content of the site, and a backend on this computer ends with pnpm dev.
  if (!isYes(await ask("The update is ready to install.\n\n1. Go to the terminal where pnpm dev is running and press Ctrl+C.\n2. Come back here and type y to install the update, or n to install it later.\n\nInstall now? [y/N] "))) return print("The update is not installed. To go on later, run pnpm dev if you stopped it, then run pnpm site:update again.")
  const now = openUpdate(site)
  if (!now.opened) throw new NotSure(now.reason)
  sameBranch(now)
  // The site or the copy changed while the question was open.
  if (now.next !== null) print(COPY_CHANGED)
  if (now.next !== null || siteChanged(site, now)) return updateSite(options)
  const commit = finishedCommit(site)
  print("Your site gets the update now. If this stops before its end, run pnpm site:update again. If that does not start, run pnpm install first.")
  noteAccepted(site, commit)
  try {
    ownGit(site, ["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", commit])
  } catch (error) {
    // Git refused before it wrote anything.
    if (unsavedFiles(site).length === 0) noteAccepted(site)
    throw error
  }
  finish(options, update.to)
}

function redLine({ check, file, line, log }: RedCheck, folder: string): string {
  const whole = log ? ` The whole output is in ${log}.` : ""
  if (/out of memory/i.test(line)) return `The check "${check}" ran out of memory.${whole} Close other programs, ${AGAIN}`
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/.test(line)) return `Could not get the packages.${whole} Check your internet connection, ${AGAIN}`
  if (check === "tests") return `A test failed${file ? ` in ${file}` : ""}: ${line}${whole} If it names a file that you made or changed, correct that file in ${folder}, ${AGAIN} If not, the fault can be in formulacms and not in your site: run the command again, or give the update up with pnpm site:update drop.`
  return `The check "${check}" found a mistake${file ? ` in ${file}` : ""}: ${line}${whole} Correct it in ${folder}, ${AGAIN} To give the update up, run pnpm site:update drop.`
}

/**
 * `pnpm site:update`: starts an update of the site in a copy beside it, or goes
 * on with the one that is not finished. It asks, writes down the answer and
 * saves by itself. The site stays as it is until the owner accepts.
 */
export async function updateSite(options: UpdateOptions): Promise<void> {
  const { site, print, ask, look = lookAtUpdate } = options
  if (readPlace(site) !== "child") throw new NotSure("site:update only runs in your own site, never in the source repository of formulacms.")
  let update = openAgain(site)
  let kept: string | null = null, saved: string[] = []
  if (update.opened) {
    sameBranch(update)
    const half = halfMerged(site, update)
    if (half.length > 0 || update.merged) {
      print(`The update to ${update.to} stopped before its end. It goes on now.`)
      if (half.length > 0) finishMerge(options, update, half)
      return finish(options, update.to)
    }
  }
  if (update.opened && siteChanged(site, update)) {
    print("Your site changed since the update began. The update starts again from your site as it is now, and asks for your choices again.")
    const { folder, corrected } = update
    saved = corrected.filter((path) => isThere(join(folder, path)))
    const gone = corrected.filter((path) => !saved.includes(path))
    if (gone.length > 0) print(`You deleted ${gone.join(", ")} in the copy. If the new copy has it again, delete it there again.`)
    if (saved.length > 0) kept = keepBeside(folder, folder, saved, `Your corrections of ${list(saved)} are not in the new copy.`, print)
    const dropped = dropCopy(options, corrected, kept)
    update = { opened: false, reason: dropped.dropped ? NO_UPDATE : dropped.reason }
  }
  if (!update.opened) {
    if (update.reason !== NO_UPDATE) throw new NotSure(update.reason)
    const temporary = mkdtempSync(join(tmpdir(), "formulacms-releases-"))
    try {
      const started = await start(options, temporary)
      if (!started) return
      update = started
    } finally {
      rmSync(temporary, { recursive: true, force: true })
    }
  }
  if (saved.length > 0) return print(`Your corrections of ${list(saved)} are saved in ${kept}. Put them into ${update.folder} again. Then run the command again.`)
  for (;;) {
    update = saveCorrections(site, madeFiles(update.folder))
    if (!update.opened) throw new NotSure(update.reason)
    update = await choose(site, update, ask, print)
    if (!update.opened) throw new NotSure(update.reason)
    if (update.open.length > 0) {
      print(`The update waits. To use parts of both, you or your coding agent can change ${list([...new Set(update.open.map(({ path }) => path))])} in ${update.folder}. Then run the command again and choose "Keep yours".`)
      return
    }
    // The one place that every way to a look passes. Only the question in accept asks to stop it.
    if (update.next !== null) print("Leave pnpm dev running in the folder of your site. If it is stopped, start it again now: the preview opens after the checks. To stop the checks, press Ctrl+C: nothing of the update is in your site yet, and pnpm site:update goes on from there.")
    const checked = checkUpdate(site, print)
    if (!checked.update.opened) throw new NotSure(checked.update.reason)
    const { folder, content, private: own } = checked.update
    if (checked.red) throw new NotSure(redLine(checked.red, folder))
    // An accepted copy was looked at already: a stop came before the site had it.
    if (!checked.ready) return accept(options, checked.update)

    if (await look({ site, folder, private: own, print, ask }) === "no") {
      print(`The update is not installed. If something is wrong, correct it in ${folder}. To go on, run pnpm site:update again. To give the update up, run pnpm site:update drop.`)
      return
    }
    // The owner can correct files while they look, and the tools of the copy write theirs.
    update = saveCorrections(site, madeFiles(folder))
    if (update.opened) update = settleFiles(site, madeFiles(folder), false)
    if (update.opened && update.content === content) update = finishStep(site, LOOK_STEP, content)
    if (!update.opened) throw new NotSure(update.reason)
    if (update.next === null) return siteChanged(site, update) ? updateSite(options) : accept(options, update)
    print(COPY_CHANGED)
  }
}

/** `pnpm site:update drop`: gives the update up. The site stays as it is. */
export async function dropSiteUpdate(options: UpdateOptions): Promise<void> {
  const { site, print, ask } = options
  const update = openAgain(site, true)
  if (!update.opened) {
    if (update.reason !== NO_UPDATE) throw new NotSure(update.reason)
    print(NO_UPDATE)
    return
  }
  if (update.merged || halfMerged(site, update).length > 0) throw new NotSure("The update is in your site already, but it is not finished. Run pnpm site:update.")
  const theirs = update.corrected.length > 0 ? `, with these corrections of yours: ${update.corrected.join(", ")}` : ""
  if (!isYes(await ask(`Drop the update to ${update.to}? The folder ${update.folder} is deleted${theirs}. Your site stays as it is. [y/N] `))) return print("The update stays.")
  const dropped = dropUpdate(site, update.corrected, "lose")
  if (!dropped.dropped && dropped.reason === LIST_CHANGED) {
    print(LIST_CHANGED)
    return dropSiteUpdate(options)
  }
  if (!dropped.dropped) throw new NotSure(dropped.reason)
  print("The update is dropped.")
}
