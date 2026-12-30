import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, lstatSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { compareRelease } from "./compare-release"
import { LIST_CHANGED, answerPoints, dropUpdate, finishStep, finishedCommit, openUpdate, saveCorrections, settleFiles } from "./update-folder"
import { UPDATE_STEPS as TODO, parseUpdateRecord } from "./update-record"
import { NEXT, OLD, commit, everything, file, files, filesOf, folder, git, json, newSite, put, release, removeFolders, repository, sha, text, trio, type Release } from "./update-sites.testFixtures"

afterEach(removeFolders)
const UPDATE = ".formulacms/update.json"
const STATE = ".git/formulacms/update.json"
const BRANCH = "formulacms-update-0.2.0"
type Sides = { site: string; old: Release; next: Release }
const start = ({ site, old, next }: Sides) => openUpdate(site, { oldRelease: old.root, newRelease: next.root, comparison: compareRelease(site, old.root, next.root) })
function opened(answer: ReturnType<typeof openUpdate>) {
  if (!answer.opened) throw new Error(answer.reason)
  return answer
}
/** A site in a folder of its own, so that the work folder beside it goes away with it. */
function shop(change: (site: string) => void = () => {}, next = NEXT): Sides {
  const sides = trio(next)
  const site = join(folder({}), "shop")
  renameSync(sides.site, site)
  put(site, "proxy.ts", "proxy of the owner\n")
  change(site)
  repository(site)
  return { ...sides, site }
}
/** Path, mode and content of every file in a folder, in the form of `files`. */
const inFolder = (root: string) => new Map(filesOf(root).filter((path) => path !== ".git").map((path) => {
  const stats = lstatSync(join(root, path))
  return [path, stats.isSymbolicLink() ? `120000 ${readlinkSync(join(root, path))}` : `${stats.mode & 0o100 ? "100755" : "100644"} ${readFileSync(join(root, path), "utf8")}`]
}))
const sorted = (map: Map<string, string>) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)))
const refs = (site: string) => git(site, "for-each-ref", "--format=%(refname)").split("\n").filter(Boolean)
/** The owner solves the open points: their own file, and the record without the points. */
function solve(work: string) {
  put(work, "proxy.ts", "proxy of both\n")
  put(work, UPDATE, json({ ...parseUpdateRecord(text(work, UPDATE)), open: [], look: [] }))
}

test("the first start makes a work folder beside the site, and nothing of the owner takes part in it", () => {
  const old = release("0.1.0", OLD)
  const next = release("0.2.0", { ...NEXT, "scripts/run.sh": "run\n" }, { from: old })
  chmodSync(join(next.root, "scripts/run.sh"), 0o755)
  const made = newSite(old)
  const site = join(folder({}), "shop")
  renameSync(made, site)
  put(site, "proxy.ts", "proxy of the owner\n")
  put(site, ".gitattributes", "*.md text eol=crlf\n")
  put(site, "app/[id]/two words é.md", "one\ntwo\n")
  symlinkSync("proxy.ts", join(site, "short"))
  put(site, ".env.production", "not a secret\n")
  repository(site)
  git(site, "update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},vendor/tool`)
  git(site, "commit", "-q", "-m", "a submodule")
  put(site, ".env.local", "not a secret either\n")
  const alarm = join(folder({}), "alarm")
  for (const hook of ["post-checkout", "reference-transaction", "post-index-change", "pre-commit"]) {
    put(site, `.git/hooks/${hook}`, `#!/bin/sh\necho "$0" >> ${alarm}\n`)
    chmodSync(join(site, ".git/hooks", hook), 0o755)
  }
  git(site, "config", "core.fsmonitor", join(site, ".git/hooks/pre-commit"))
  git(site, "config", "core.splitIndex", "true")
  rmSync(alarm, { force: true })
  const before = everything(site)

  const answer = opened(start({ site, old, next }))
  expect(existsSync(alarm)).toBe(false)
  expect(everything(site)).toEqual(before)
  expect(answer).toMatchObject({
    from: "0.1.0", to: "0.2.0", branch: BRANCH, folder: `${site}-update-0.2.0`, notWritten: [".env.production", "vendor/tool"],
    changed: [], commits: [], start: git(site, "rev-parse", "main").trim(), next: "open points", written: { uncommitted: [".env.local"] },
  })
  expect(answer.steps).toEqual(["open points", "files to look at", ...TODO].map((name) => ({ name, done: false })))
  const branch = files(site, BRANCH)
  expect(branch.get(".env.production")).toBe(file("not a secret\n"))
  const expected = new Map(branch)
  for (const path of [".env.production", "vendor/tool"]) expected.delete(path)
  // The line ends are those that the owner's repository asks for.
  for (const [path, content] of expected) if (path.endsWith(".md")) expected.set(path, content.replaceAll("\n", "\r\n"))
  expect(sorted(inFolder(answer.folder))).toEqual(sorted(expected))
  expect(branch.get("scripts/run.sh")).toBe("100755 run\n")

  // The owner's own Git works in the folder: nothing is changed, both releases have a name, and a commit keeps the private file.
  git(site, "config", "--unset", "core.fsmonitor")
  expect(git(answer.folder, "status", "--porcelain")).toBe("")
  expect(git(answer.folder, "diff", answer.names.old, answer.names.new, "--", "proxy.ts")).toContain("-proxy\n+proxy 2\n")
  expect(sorted(files(site, answer.names.new))).toEqual(sorted(new Map(filesOf(next.root).map((path) => [path, `${path === "scripts/run.sh" ? "100755" : "100644"} ${text(next.root, path)}`]))))
  put(answer.folder, "proxy.ts", "proxy of both\n")
  commit(answer.folder, "solved")
  for (const path of [".env.production", "vendor/tool"]) expect(files(site, BRANCH).get(path)).toBe(branch.get(path))
  // A private file that the owner puts there is named, by its name only.
  put(answer.folder, ".env.production", "of the owner\n")
  expect(opened(openUpdate(site))).toMatchObject({ changed: [], hidden: [".env.production"] })
  // A push sends the branch and neither of the two names.
  const remote = folder({})
  git(remote, "init", "-q", "--bare")
  git(site, "push", "-q", "--all", remote)
  expect(refs(remote)).toEqual([`refs/heads/${BRANCH}`, "refs/heads/main"])
})

test("after weeks the update goes on from the first step that is not done, and a step counts only for the files that it was done on", () => {
  const sides = shop()
  const { site } = sides
  const { folder: work } = opened(start(sides))
  const before = everything(site)
  solve(work)
  // By mistake two checks go out of the list with them: they are still to be done.
  put(work, UPDATE, json({ ...parseUpdateRecord(text(work, UPDATE)), todo: TODO.slice(0, -2) }))
  put(work, "notes.md", "a note\n")
  expect(opened(openUpdate(site))).toMatchObject({ next: "open points", changed: [UPDATE, "notes.md", "proxy.ts"], commits: [], written: null })
  commit(work, "solved")
  expect(everything(site)).toEqual(before)
  let answer = opened(openUpdate(site))
  expect(answer).toMatchObject({ next: "lock file", changed: [], commits: [git(site, "rev-parse", BRANCH).trim()] })

  const refuse = (reason: string, ...step: [string, string]) => expect(finishStep(site, ...step)).toEqual({ opened: false, reason: expect.stringContaining(reason) })
  refuse('The next step is "lock file", not "tests". Run the command again.', "tests", answer.content)
  // Somebody saved a file right after the yes: the copy is not checked as it is now.
  expect(() => finishedCommit(site)).toThrow(`Somebody saved a file in ${work} while the command was running. Nothing is lost. Run the command again.`)
  refuse("The copy changed while", "lock file", sha("other"))
  put(work, "lib/a.ts", "a mine\n")
  refuse("are not saved in Git there: lib/a.ts. Save them", "lock file", answer.content)
  put(work, "lib/a.ts", "a 2\n")
  for (const name of TODO) {
    expect(answer.next).toBe(name)
    put(work, "node_modules/x/index.js", "x\n")
    answer = opened(finishStep(site, name, answer.content))
  }
  expect([answer.next, answer.changed]).toEqual([null, []])

  // Another file on the branch, or only in the folder: every step is open again. The same files again: they count.
  put(work, "lib/a.ts", "a mine\n")
  expect(opened(openUpdate(site)).next).toBe("lock file")
  commit(work, "a of the owner")
  expect(opened(openUpdate(site))).toMatchObject({ next: "lock file", changed: [] })
  git(work, "revert", "--no-edit", "HEAD")
  expect(opened(openUpdate(site)).next).toBe(null)

  // The owner has worked on the site, and the work folder is gone.
  put(site, "site/blocks/later.tsx", "later\n")
  commit(site, "a later block")
  rmSync(work, { recursive: true })
  answer = opened(openUpdate(site))
  expect(answer).toMatchObject({ folder: work, changed: [], start: git(site, "rev-parse", "main~1").trim() })
  expect(sorted(inFolder(work))).toEqual(sorted(files(site, BRANCH)))
})

test("refuses another update before this one is finished, and a folder or a branch that is in use", () => {
  const sides = shop()
  const { site, old } = sides
  const refuse = (reason: string, answer: ReturnType<typeof openUpdate>) => expect(answer).toEqual({ opened: false, reason: expect.stringContaining(reason) })
  refuse("no unfinished update", openUpdate(site))
  const place = `${site}-update-0.2.0`
  put(place, "mine.txt", "mine\n")
  refuse(`The folder ${place} exists already`, start(sides))
  expect(refs(site)).toEqual(["refs/heads/main"])
  rmSync(place, { recursive: true })

  const first = opened(start(sides))
  // The word in the record does not finish the update.
  put(first.folder, UPDATE, text(first.folder, UPDATE).replace('"finished": false', '"finished": true'))
  commit(first.folder, "says that it is finished")
  refuse(`The update to 0.2.0 on the branch ${BRANCH} is not finished.`, start({ site, old, next: release("0.2.1", NEXT, { from: old }) }))
  expect(opened(start(sides))).toMatchObject({ next: "open points", written: null })
  // Without the file beside the branch every commit counts as the owner's, and no step is done.
  rmSync(join(site, STATE))
  expect(opened(openUpdate(site)).commits).toHaveLength(2)
  refuse("the folder of your site, and run the command there", openUpdate(first.folder))
})

test("a dropped update leaves the repository as it was, and never takes work of the owner with it", () => {
  const sides = shop()
  const { site } = sides
  git(site, "branch", `${BRANCH}-notes`)
  git(site, "worktree", "add", "-q", "--detach", `${site}-other`)
  const everythingOf = () => filesOf(site).filter((path) => !path.startsWith(".git/objects/")).map((path) => `${path} ${sha(readFileSync(join(site, path), "latin1"))}`)
  const before = everythingOf()
  const { folder: work, commit: end } = opened(start(sides))
  const during = `Somebody saved a file in ${work} while the command was running. Nothing is lost. Run the command again.`
  const refuse = (list: string[]) => {
    expect(opened(openUpdate(site)).corrected).toEqual(list)
    // A caller that does not name every file cannot delete one, and what it kept beside must be there.
    expect(dropUpdate(site, list.slice(1), "lose")).toEqual({ dropped: false, reason: LIST_CHANGED })
    expect(dropUpdate(site, list.slice(1), { beside: null })).toEqual({ dropped: false, reason: during })
    if (opened(openUpdate(site)).changed.length > 0) expect(dropUpdate(site, list, { beside: folder({}) })).toEqual({ dropped: false, reason: during })
    expect([existsSync(work), git(site, "rev-parse", "--verify", BRANCH).trim().length]).toEqual([true, 40])
  }
  put(work, "proxy.ts", "mine\n")
  put(work, "private/new.txt", "ignored\n")
  put(work, "lib/new-one/a.ts", "new\n")
  put(work, "lib/new-one/.env.local", "a secret\n")
  rmSync(join(work, "lib/a.ts"))
  refuse(["lib/a.ts", "lib/new-one/.env.local", "lib/new-one/a.ts", "private/new.txt", "proxy.ts"])
  const saved = saveCorrections(site, [])
  expect(saved).toMatchObject({ changed: [], hidden: ["lib/new-one/.env.local", "private/new.txt"] })
  expect([...files(site, BRANCH).values()].join()).not.toContain("a secret")
  rmSync(join(work, "lib/new-one"), { recursive: true })
  git(work, "reset", "-q", "--soft", end)
  commit(work, "work of the owner")
  refuse(["lib/a.ts", "private/new.txt", "proxy.ts"])
  rmSync(join(work, "private/new.txt"))
  refuse(["lib/a.ts", "proxy.ts"])
  git(work, "reset", "-q", "--hard", end)
  // What tools have made there is no work of the owner.
  put(work, "node_modules/x/index.js", "x\n")
  expect(dropUpdate(site, [], "lose")).toEqual({ dropped: true, branch: BRANCH, commit: end, folder: work })
  expect(existsSync(work)).toBe(false)
  expect(everythingOf()).toEqual(before)
  expect(dropUpdate(site, [], "lose")).toEqual({ dropped: false, reason: "There is no unfinished update." })
  // What was dropped can begin again.
  expect(opened(start(sides)).next).toBe("open points")
})

test("a start that is killed in the middle goes on with the next start", () => {
  const sides = shop()
  const { site, old, next } = sides
  const before = everything(site)
  // Git is stopped with half of the files written: the last thing that this process does.
  const run = folder({ "run.mjs": `import child from "node:child_process"\nimport { syncBuiltinESMExports } from "node:module"\nconst real = child.spawnSync\nchild.spawnSync = (command, args, options) => {\n  if (!args.includes("checkout-index")) return real(command, args, options)\n  real(command, [...args.slice(0, args.indexOf("--all")), "proxy.ts", "lib/a.ts"], options)\n  process.kill(process.pid, "SIGKILL")\n}\nsyncBuiltinESMExports()\nconst { compareRelease } = await import(${JSON.stringify(resolve("lib/site/compare-release.ts"))})\nconst { openUpdate } = await import(${JSON.stringify(resolve("lib/site/update-folder.ts"))})\nconst [site, oldRelease, newRelease] = process.argv.slice(2)\nopenUpdate(site, { oldRelease, newRelease, comparison: compareRelease(site, oldRelease, newRelease) })\n` })
  expect(spawnSync(process.execPath, ["--import", "tsx", join(run, "run.mjs"), site, old.root, next.root], { env: { ...process.env, TMPDIR: run } }).signal).toBe("SIGKILL")
  expect(everything(site)).toEqual(before)
  expect(filesOf(`${site}-update-0.2.0`).sort()).toEqual([".git", "lib/a.ts", "proxy.ts"])
  // The stop left one file half written. The owner changed another one since then: Git would write over it.
  put(`${site}-update-0.2.0`, "lib/a.ts", "a")
  put(`${site}-update-0.2.0`, "proxy.ts", "mine\n")
  expect(start(sides)).toEqual({ opened: false, reason: `The copy in ${site}-update-0.2.0 is not complete, and somebody changed proxy.ts there. Move that out of the folder, then run the command again.` })
  expect(text(`${site}-update-0.2.0`, "proxy.ts")).toBe("mine\n")
  rmSync(join(`${site}-update-0.2.0`, "proxy.ts"))
  const answer = opened(start(sides))
  expect(answer).toMatchObject({ changed: [], commits: [], next: "open points" })
  expect(sorted(inFolder(answer.folder))).toEqual(sorted(files(site, BRANCH)))
  expect([git(answer.folder, "status", "--porcelain"), everything(site)]).toEqual(["", before])
})

test.each([
  ["the files of the tools are saved", (site: string) => settleFiles(site, ["app/list.generated.ts"], true), "update-ref -m formulacms: update"],
  ["the files of the tools are put back", (site: string) => settleFiles(site, ["app/list.generated.ts"], false), "second ls-tree"],
  ["a choice is saved", (site: string) => { put(`${site}-update-0.2.0`, "app/list.generated.ts", text(`${site}-update-0.2.0`, "app/list.generated.ts").replace("half\n", "")); return answerPoints(site, [], () => {}) }, "update-ref -m formulacms: update"],
])("their coding helper saves a file while %s: it stays, and the command names it", (_, run, at) => {
  const { site, old, next } = shop()
  const { folder: work } = opened(start({ site, old, next }))
  solve(work)
  commit(work, "solved")
  put(work, "app/list.generated.ts", `${text(work, "app/list.generated.ts")}half\n`)
  const place = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()
  // The helper is quicker than Git.
  const word = at === "second ls-tree" ? "ls-tree" : at
  const bin = folder({ git: `#!/bin/sh\ncase "$*" in *"${word}"*) echo x >> "$0.seen"; [ "$(wc -l < "$0.seen")" -ne ${at === "second ls-tree" ? 2 : 1} ] || printf "of the helper\\n" > "${join(work, "lib/b.ts")}";; esac\nexec ${place} "$@"\n` })
  chmodSync(join(bin, "git"), 0o755)
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
  try {
    expect(run(site)).toEqual({ opened: false, reason: `Somebody saved lib/b.ts in ${work} while the command was running. Nothing is lost. Run the command again.` })
    expect(text(work, "lib/b.ts")).toBe("of the helper\n")
  } finally {
    vi.unstubAllEnvs()
  }
})

test("a file that is saved while the folders of the tools go is not deleted with the copy", () => {
  const { site, old, next } = shop()
  const { folder: work } = opened(start({ site, old, next }))
  put(work, "node_modules/x/index.js", "x\n")
  put(work, ".next/cache.js", "x\n")
  const place = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()
  // Those two take seconds. The helper saves a block in that time.
  const bin = folder({ git: `#!/bin/sh\n[ -e "${work}/node_modules" ] || [ -e "$0.once" ] || { touch "$0.once"; printf "of the helper\\n" > "${join(work, "site/blocks/prices.tsx")}"; }\nexec ${place} "$@"\n` })
  chmodSync(join(bin, "git"), 0o755)
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
  try {
    expect(dropUpdate(site, [], "lose")).toEqual({ dropped: false, reason: "Your corrections in the copy changed while the question was open. None of your files is deleted." })
    expect(existsSync(join(work, "node_modules"))).toBe(false)
    expect(text(work, "site/blocks/prices.tsx")).toBe("of the helper\n")
    expect(dropUpdate(site, ["site/blocks/prices.tsx"], "lose")).toMatchObject({ dropped: true })
  } finally {
    vi.unstubAllEnvs()
  }
})

test.each([
  ["another file", "lib/b.ts"],
  ["the same file once more", "lib/a.ts"],
])("their coding helper saves %s while the corrections are saved: it stays, and the command names it", (_, path) => {
  const { site, old, next } = shop()
  const { folder: work } = opened(start({ site, old, next }))
  solve(work)
  commit(work, "solved")
  put(work, "lib/a.ts", "a corrected\n")
  // What a run that was stopped has left, and a new file: neither is written over, and neither stops the command.
  put(work, "app/list.generated.ts", "half\n")
  const place = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim()
  const bin = folder({ git: `#!/bin/sh\ncase "$*" in *"update-ref -m formulacms: update"*) [ -e "$0.once" ] || { touch "$0.once"; printf "of the helper\\n" > "${join(work, path)}"; printf "new\\n" > "${join(work, "lib/new.ts")}"; };; esac\nexec ${place} "$@"\n` })
  chmodSync(join(bin, "git"), 0o755)
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
  try {
    const made = ["app/list.generated.ts"]
    expect(saveCorrections(site, made)).toEqual({ opened: false, reason: `Somebody saved ${path} in ${work} while the command was running. Nothing is lost. Run the command again.` })
    expect([text(work, path), text(work, "lib/new.ts"), git(site, "show", `${BRANCH}:lib/a.ts`)]).toEqual(["of the helper\n", "new\n", "a corrected\n"])
    // The next run saves it as every correction.
    expect(saveCorrections(site, made)).toMatchObject({ opened: true, changed: [] })
    expect([git(site, "show", `${BRANCH}:${path}`), git(site, "show", `${BRANCH}:lib/new.ts`), text(work, path)]).toEqual(["of the helper\n", "new\n", "of the helper\n"])
  } finally {
    vi.unstubAllEnvs()
  }
})
