import { spawn, spawnSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, rmSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { afterEach, expect, test } from "vitest"
import { withContentHash } from "../modules/generated-files"
import { compareRelease, type ReleaseComparison } from "./compare-release"
import { readReleaseFacts } from "./release-facts"
import { UPDATE_STEPS, parseUpdateRecord, updatesLead } from "./update-record"
import { NEXT, NEXT_PACKAGE, OLD, PACKAGE, chance, commit, everything, file, files, folder, git, json, newSite, put, release, removeFolders, repository, sha, text, trio, type Files, type Release } from "./update-sites.testFixtures"
import { writeUpdate, type WrittenUpdate } from "./write-update"

afterEach(removeFolders)
type Sides = { site: string; old: Release; next: Release }
type Written = Extract<WrittenUpdate, { written: true }>
const LIST = "app/list.generated.ts"
const UPDATE = ".formulacms/update.json"

const write = ({ site, old, next }: Sides, comparison = compareRelease(site, old.root, next.root)) => writeUpdate(site, old.root, next.root, comparison)
function written(sides: Sides): Written {
  const answer = write(sides)
  if (!answer.written) throw new Error(answer.reason)
  return answer
}

test("the new branch holds the new release with the work of the owner, and the folder of the owner stays as it is", () => {
  const lines = (first: string, last: string) => `${first}\n2\n3\n4\n5\n6\n7\n${last}\n`
  const old = release("0.1.0", { ...OLD, "lib/merged.ts": lines("1", "8"), "lib/logo.bin": "a\0b", ".env.local.example": "KEY=\n" })
  const next = release("0.2.0", { ...NEXT, "lib/merged.ts": lines("1", "8 new"), "lib/logo.bin": "a\0new", "scripts/run.sh": "run\n", ".env.local.example": "KEY=\nMORE=\n" }, { from: old })
  chmodSync(join(next.root, "scripts/run.sh"), 0o755)
  chmodSync(join(next.root, "README.md"), 0o755)
  const site = newSite(old)
  repository(site)
  put(site, "proxy.ts", "proxy of the owner\n")
  put(site, "lib/merged.ts", lines("1 mine", "8"))
  put(site, "lib/logo.bin", "a\0mine")
  rmSync(join(site, "lib/b.ts"))
  put(site, "lib/shop/vat.ts", "mine\n")
  put(site, "site/tables/bookings.ts", "table\n")
  commit(site, "second")
  put(site, "site/blocks/hero.tsx", "not committed\n")
  put(site, "notes.md", "not committed\n")
  put(site, "private/list.txt", "hidden\n")

  // Whatever the owner has set up must not run, and must not change what is written.
  const alarm = join(folder({}), "alarm")
  const shout = `#!/bin/sh\necho "$0" >> ${alarm}\n`
  for (const hook of ["pre-commit", "commit-msg", "post-commit", "post-checkout", "reference-transaction", "post-index-change"]) {
    put(site, `.git/hooks/${hook}`, shout)
    chmodSync(join(site, ".git/hooks", hook), 0o755)
  }
  git(site, "config", "filter.loud.clean", `echo clean >> ${alarm}; cat`)
  put(site, ".git/info/attributes", "* filter=loud\n")
  git(site, "config", "core.fsmonitor", join(site, ".git/hooks/pre-commit"))
  git(site, "config", "core.splitIndex", "true")
  git(site, "config", "commit.gpgSign", "true")
  rmSync(alarm, { force: true })
  const before = everything(site)

  const sides = { site, old, next }
  // Without its last step the call is a preview: the same answer, and no branch.
  const preview = writeUpdate(site, old.root, next.root, compareRelease(site, old.root, next.root), () => {}) as Written
  expect(git(site, "for-each-ref", "--format=%(refname)")).toBe("refs/heads/main\n")
  // A comparison that was stored as JSON is as good as a new one.
  const answer = write(sides, JSON.parse(JSON.stringify(compareRelease(site, old.root, next.root))) as ReleaseComparison) as Written
  expect(everything(site)).toEqual(before)
  expect(existsSync(alarm)).toBe(false)
  expect(answer).toMatchObject({
    branch: "formulacms-update-0.2.0", start: git(site, "rev-parse", "main").trim(), finished: false,
    uncommitted: ["notes.md", "site/blocks/hero.tsx"], ignored: ["private/"], notRead: [], look: ["lib/merged.ts"],
    todo: UPDATE_STEPS,
  })
  expect({ ...preview, commit: "" }).toEqual({ ...answer, commit: "" })
  expect(answer.open).toEqual([
    { path: "lib/b.ts", why: "deleted on one side", old: sha("b\n"), new: sha("b 2\n"), site: null },
    { path: "lib/logo.bin", why: "both changed", old: sha("a\0b"), new: sha("a\0new"), site: sha("a\0mine") },
    { path: "lib/shop/vat.ts", why: "path taken", old: null, new: sha("ours\n"), site: sha("mine\n") },
    { path: "proxy.ts", why: "both changed", old: sha("proxy\n"), new: sha("proxy 2\n"), site: sha("proxy of the owner\n") },
  ])

  const start = files(site, answer.start)
  const branch = files(site, answer.branch)
  const ours = (path: string) => file(text(next.root, path))
  const expected = new Map(start)
  for (const path of [LIST, "app/new.generated.ts", ".env.local.example", "lib/a.ts", "lib/new.ts", "private/seed.ts", "public/hero.png", "engine.manifest.json", "starter.provenance.json", "starter.release-lock.json", "starter.transitions.json"]) expected.set(path, ours(path))
  expected.set("scripts/run.sh", "100755 run\n")
  expected.set("README.md", "100755 readme\n")
  expected.set("lib/merged.ts", file(lines("1 mine", "8 new")))
  expected.set("package.json", file(json({ ...NEXT_PACKAGE, name: "corner-shop", version: "3.1.4" })))
  expected.delete("lib/gone.ts")
  expected.set(UPDATE, branch.get(UPDATE)!)
  expect(Object.fromEntries(branch)).toEqual(Object.fromEntries(expected))

  const record = parseUpdateRecord(branch.get(UPDATE)!.slice(7))
  expect(record).toMatchObject({ finished: false, open: answer.open, look: answer.look, todo: answer.todo, notCopied: [".agents/more.md", ".agents/skill.md"] })
  const lock = (side: Release) => sha(text(side.root, "starter.release-lock.json"))
  expect([updatesLead(record, lock(old), lock(next)), updatesLead(record, lock(next), lock(next))]).toEqual([true, false])
  expect(git(site, "log", "-1", "--format=%an %ae %P%n%B", answer.branch)).toContain(`Shop Owner owner@example.com ${answer.start}\nUpdate formulacms from 0.1.0 to 0.2.0\n`)
  expect(write(sides)).toEqual({ written: false, reason: `The branch formulacms-update-0.2.0 holds an update from 0.1.0 to 0.2.0 that is not finished. It began at ${record.updates[0]!.when} from ${answer.start.slice(0, 9)}; open: 4, to look at: 1, to do: ${UPDATE_STEPS.length}.` })
  git(site, "branch", "-f", answer.branch, "main")
  expect(write(sides)).toEqual({ written: false, reason: "The branch formulacms-update-0.2.0 exists already, and it is no unfinished update." })
})

test("takes over the generated files of the release: new, removed and changed ones, and the Convex files of the owner stay in their list", () => {
  const API = "convex/_generated/api.d.ts"
  const api = (...names: string[]) => `/* made */\n\n${names.map((name) => `import type * as ${name} from "../${name}.js";\n`).join("")}\ndeclare const fullApi: ApiFromModules<{\n${names.map((name) => `  ${name}: typeof ${name};\n`).join("")}}>;\n`
  const old = release("0.1.0", { ...OLD, [API]: api("account", "gone", "users"), "convex/_generated/old.js": "old\n" })
  const next = release("0.2.0", { ...NEXT, [API]: api("account", "menus", "users") }, { from: old })
  const site = newSite(old)
  put(site, API, api("account", "gone", "orders", "users"))
  repository(site)
  // A block that is not committed yet changes these files too. That stops nothing: they are made again.
  put(site, LIST, "list with one more block\n")
  const branch = files(site, written({ site, old, next }).branch)
  expect([LIST, "app/new.generated.ts", "convex/_generated/old.js"].map((path) => branch.get(path))).toEqual([file("list 2\n"), file("new\n"), undefined])
  const lines = branch.get(API)!.split("\n")
  expect(lines.toSorted()).toEqual(file(api("account", "menus", "orders", "users")).split("\n").toSorted())
  expect(lines.indexOf("  orders: typeof orders;")).toBeGreaterThan(lines.indexOf("declare const fullApi: ApiFromModules<{"))
})

test("stops, and names the file, when the module list of the release was changed by hand", () => {
  const CATALOG = "lib/modules/catalog.generated.ts"
  const old = release("0.1.0", { ...OLD, [CATALOG]: withContentHash("// made\nexport const modules = []\n") })
  const next = release("0.2.0", { ...NEXT, [CATALOG]: withContentHash("// made\nexport const modules = [1]\n") }, { from: old })
  const site = newSite(old)
  put(site, CATALOG, text(site, CATALOG).replace("[]", "[7]"))
  repository(site)
  expect(write({ site, old, next })).toEqual({ written: false, reason: expect.stringContaining(`${CATALOG} is not the file of release 0.1.0.`) })
  put(site, CATALOG, text(old.root, CATALOG))
  commit(site, "put back")
  expect(write({ site, old, next }).written).toBe(true)
})

test("refuses, with the reason, and makes no branch", () => {
  const made = trio()
  const refuse = (reason: string, change: (site: string) => void, git_ = true, inside = "") => {
    const site = folder({})
    cpSync(made.site, join(site, inside), { recursive: true })
    if (git_) repository(site)
    change(site)
    const sides = { ...made, site: join(site, inside) }
    expect(write(sides)).toEqual({ written: false, reason: expect.stringContaining(reason) })
    if (existsSync(join(site, ".git"))) expect(git(site, "for-each-ref", "refs/heads/formulacms-update-0.2.0")).toBe("")
  }
  refuse("no Git repository", () => {}, false)
  refuse("no commit yet", (site) => git(site, "init", "-q"), false)
  refuse("the folder shop/ of a larger Git repository", () => {}, true, "shop/")
  refuse("a merge, a rebase or the like (MERGE_HEAD)", (site) => put(site, ".git/MERGE_HEAD", git(site, "rev-parse", "HEAD")))
  refuse("a merge, a rebase or the like (rebase-merge)", (site) => put(site, ".git/rebase-merge/done", ""))
  refuse("needs: lib/a.ts. Commit them first", (site) => put(site, "lib/a.ts", "a 2\n"))
  refuse("needs: package.json, lib/b.ts", (site) => { put(site, "package.json", json({ ...PACKAGE, name: "shop" })); rmSync(join(site, "lib/b.ts")) })
  refuse("needs: site/.formulacms/first-copies.json", (site) => put(site, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "0.1.0", items: [], deleted: [{ kind: "block", name: "old", assetPaths: [] }] })))
  refuse("needs: starter.release-lock.json", (site) => { git(site, "rm", "-q", "--cached", "starter.release-lock.json"); git(site, "commit", "-q", "-m", "out") })
  refuse(`${UPDATE} is behind a link`, (site) => { symlinkSync("../notes.json", join(site, UPDATE)); commit(site, "a link") })
  const site = folder({})
  cpSync(made.site, site, { recursive: true })
  repository(site)
  const comparison = compareRelease(site, made.old.root, made.next.root)
  put(site, "lib/c.ts", "c of the owner\n")
  commit(site, "later")
  expect(write({ ...made, site }, comparison)).toEqual({ written: false, reason: "Your site changed while the update began. Run the command again." })
  expect(write({ ...made, site }, { compared: false, reason: "no" } as ReleaseComparison)).toMatchObject({ written: false })
})

test("leaves what Git holds in another way: LFS, submodules, links, modes and files outside Git", () => {
  const { old, next, site } = trio()
  put(site, "lib/c.ts", "c\n")
  chmodSync(join(site, "lib/b.ts"), 0o755)
  put(site, ".gitignore", "node_modules\n/private/\nlib/a.ts\npnpm-lock.yaml\n")
  symlinkSync("proxy.ts", join(site, "short"))
  put(site, "lib/gone.ts", "gone\r\n")
  repository(site)
  // The commit has a pointer where the folder has the picture, as Git LFS leaves it.
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${sha("hero\n")}\nsize 5\n`
  const store = (path: string, content: string, mode = "100644") => git(site, "update-index", "--add", "--cacheinfo", `${mode},${spawnSync("git", ["-C", site, "hash-object", "-w", "--stdin"], { input: content, encoding: "utf8" }).stdout.trim()},${path}`)
  store("public/hero.png", pointer)
  git(site, "update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},vendor/tool`)
  store(".env.production", "not a secret\n")
  git(site, "commit", "-q", "-m", "LFS and a submodule")
  // A mode that stands only in the commit is a change of the owner too.
  store("lib/gone.ts", "gone\n", "100755")
  git(site, "commit", "-q", "-m", "a mode")
  // Git shows the pictures of another commit in its place when it is told to: not to us.
  git(site, "replace", git(site, "rev-parse", "HEAD:lib/b.ts").trim(), git(site, "rev-parse", "HEAD:proxy.ts").trim())
  const answer = written({ site, old, next })
  git(site, "replace", "-d", git(site, "rev-parse", "HEAD:lib/b.ts").trim())
  const [start, branch] = [files(site, "main"), files(site, answer.branch)]
  for (const path of ["public/hero.png", "vendor/tool", "short", ".env.production"]) expect([path, branch.get(path)]).toEqual([path, start.get(path)])
  expect(branch.get("lib/b.ts")).toBe("100755 b 2\n")
  expect([branch.has("lib/a.ts"), branch.get("lib/gone.ts"), branch.has("pnpm-lock.yaml")]).toEqual([false, "100755 gone\n", false])
  expect(answer.open.map(({ path, why }) => [path, why])).toEqual([["lib/a.ts", "not in Git"], ["lib/gone.ts", "deleted on one side"], ["public/hero.png", "Git LFS"], ["pnpm-lock.yaml", "not in Git"]])
  expect(answer).toMatchObject({ look: ["lib/b.ts"], notRead: [".env.production", "vendor/tool"], uncommitted: [] })
})

test("a name that only the commit has is not overwritten", () => {
  const { old, next, site } = trio()
  put(site, "lib/New.ts", "mine\n")
  put(site, "private", "mine\n")
  put(site, ".gitignore", "node_modules\n")
  repository(site)
  rmSync(join(site, "lib/New.ts"))
  rmSync(join(site, "private"))
  const answer = written({ site, old, next })
  const branch = files(site, answer.branch)
  expect([branch.get("lib/New.ts"), branch.get("private"), branch.has("lib/new.ts"), branch.has("private/seed.ts")]).toEqual([file("mine\n"), file("mine\n"), false, false])
  expect(answer.open.map(({ path, why }) => [path, why])).toEqual([["lib/new.ts", "path taken"], ["private/seed.ts", "path taken"]])
})

test("package.json gets only the points that the release alone changed", () => {
  const { old, next, site } = trio({ ...NEXT, "package.json": json({ ...NEXT_PACKAGE, exports: { ".": "./new.js" }, engines: { node: ">=24" }, devDependencies: { vitest: "1.0.0", zod: "1.0.0" }, dependencies: { next: "2.0.0", react: "2.0.0", sharp: "1.0.0" } }) })
  const own = {
    ...PACKAGE, name: "corner-shop", version: "3.1.4", exports: "./mine.js",
    scripts: { seed: "tsx seed.ts", dev: "next dev -p 4000", test: "vitest" }, dependencies: { next: "1.0.0", nanoid: "5.0.0", react: "1.5.0", zod: "1.0.0" }, peerDependencies: {},
  }
  put(site, "package.json", JSON.stringify(own, null, "\t"))
  repository(site)
  const answer = written({ site, old, next })
  // The order of the owner stays; a new entry stands where the release has it.
  expect(files(site, answer.branch).get("package.json")).toBe(file(JSON.stringify({
    name: "corner-shop", version: "3.1.4", private: true, scripts: own.scripts, dependencies: { next: "2.0.0", nanoid: "5.0.0", react: "1.5.0", sharp: "1.0.0" },
    devDependencies: { vitest: "1.0.0", zod: "1.0.0" }, pnpm: { overrides: { uuid: "2.0.0" } }, exports: "./mine.js", engines: { node: ">=24" }, peerDependencies: {},
  }, null, "\t")))
  expect(answer.open.map(({ path, point, why }) => [path, point, why])).toEqual([["package.json", ["react"], "both changed"], ["package.json", ["exports"], "both changed"], ["package.json", ["scripts", "dev"], "both changed"]])
  expect(answer.open[0]).toEqual({ path: "package.json", point: ["react"], why: "both changed", old: { dependencies: "1.0.0" }, new: { dependencies: "2.0.0" }, site: { dependencies: "1.5.0" } })
})

test("a second update starts from the first one, and still knows what the installer never copied", () => {
  const first = trio({ ...NEXT, "docs/late.md": "late\n" })
  repository(first.site)
  const merge = (site: string, branch: string) => {
    git(site, "merge", "-q", branch)
    put(site, LIST, text(first.next.root, LIST))
    put(site, UPDATE, text(site, UPDATE).replace('"finished": false', '"finished": true'))
    // The word alone finishes nothing.
    commit(site, "says that it is finished")
    expect(write(sides)).toEqual({ written: false, reason: "The update to 0.2.0 is not finished." })
    put(site, UPDATE, json({ ...parseUpdateRecord(text(site, UPDATE)), open: [], look: [], todo: [] }))
    commit(site, "finished")
  }
  const { site } = first
  const answer = written(first)
  git(site, "merge", "-q", answer.branch)
  const third = release("0.3.0", { ...NEXT, ".agents/skill.md": "skill 3\n", ".agents/third.md": "third\n", ".claude/new.md": "new\n", "lib/a.ts": "a 3\n", "docs/late.md": "late 3\n" }, { from: first.next })
  const sides = { site, old: first.next, next: third }
  expect(readReleaseFacts(site)).toMatchObject({ sure: true, version: "0.2.0", changed: ["AGENTS.md", "pnpm-lock.yaml"], deleted: [], added: [], notCopied: [".agents/more.md", ".agents/skill.md"] })
  expect(write(sides)).toEqual({ written: false, reason: "The update to 0.2.0 is not finished." })
  merge(site, answer.branch)

  // A file that was left out and brought back belongs to the owner, also after an update.
  put(site, ".agents/skill.md", "skill 2\n")
  commit(site, "brought back")
  const comparison = compareRelease(site, first.next.root, third.root)
  if (!comparison.compared) throw new Error(comparison.reason)
  expect(comparison.owner.map(({ path, why }) => [path, why])).toEqual([[".agents/more.md", "not copied"], [".agents/skill.md", "not copied"], [".agents/third.md", "not copied"], [".claude/new.md", "not copied"], ["AGENTS.md", "tool"]])
  expect(comparison.files.filter((entry) => ["add", "replace", "remove"].includes(entry.group)).map((entry) => entry.path)).toEqual(["docs/late.md", "engine.manifest.json", "lib/a.ts", "starter.provenance.json", "starter.release-lock.json", "starter.transitions.json"])
  const second = written(sides)
  const branch = files(site, second.branch)
  expect([branch.get(".agents/skill.md"), branch.has(".agents/third.md"), branch.get("lib/a.ts"), branch.get(".formulacms/creation-receipt.json")]).toEqual([file("skill 2\n"), false, file("a 3\n"), files(site, "main").get(".formulacms/creation-receipt.json")])
  const record = parseUpdateRecord(branch.get(UPDATE)!.slice(7))
  expect(record.updates.map((step) => [step.from.version, step.to.version])).toEqual([["0.1.0", "0.2.0"], ["0.2.0", "0.3.0"]])
  expect(record.notCopied).toEqual([".agents/more.md", ".agents/skill.md", ".agents/third.md", ".claude/new.md"])
  expect(() => parseUpdateRecord(JSON.stringify({ ...record, updates: [record.updates[1], record.updates[0]] }))).toThrow("is not a record")
  put(site, UPDATE, "null")
  expect(readReleaseFacts(site)).toEqual({ sure: false, reason: `${UPDATE} cannot be read.` })
})

test("a stop at any command of Git leaves no trace, and the next start works", async () => {
  const sides = trio()
  put(sides.site, "proxy.ts", "proxy of the owner\n")
  repository(sides.site)
  const { site, old, next } = sides
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim()
  const tools = folder({
    // Counts the commands; at the chosen one it kills the update, before or after the command ran.
    git: `#!/bin/sh\nn=$(($(cat "$COUNT" 2>/dev/null || echo 0) + 1)); echo $n > "$COUNT"\n[ "$n" = "$STOP" ] && [ -z "$AFTER" ] && kill -9 $PPID && exit 1\n${real} "$@"; code=$?\n[ "$n" = "$STOP" ] && kill -9 $PPID\nexit $code\n`,
    "run.ts": `import { compareRelease } from ${JSON.stringify(resolve("lib/site/compare-release.ts"))}\nimport { writeUpdate } from ${JSON.stringify(resolve("lib/site/write-update.ts"))}\nconst [a, b, c] = process.argv.slice(2)\nconsole.log(JSON.stringify(writeUpdate(a, b, c, compareRelease(a, b, c))))\n`,
  })
  chmodSync(join(tools, "git"), 0o755)
  const run = (stop: number, after = "", where = site) => new Promise<{ signal: string | null; out: string; count: number }>((done) => {
    const count = join(tools, `count-${stop}${after}`)
    const child = spawn(process.execPath, ["--import", "tsx", join(tools, "run.ts"), where, old.root, next.root], { env: { ...process.env, PATH: `${tools}:${process.env.PATH}`, TMPDIR: tools, COUNT: count, STOP: String(stop), AFTER: after } })
    let out = ""
    child.stdout.on("data", (data) => { out += String(data) })
    child.on("close", (_, signal) => done({ signal, out, count: Number(text(tools, `count-${stop}${after}`)) }))
  })
  const before = everything(site)
  const refs = git(site, "for-each-ref")
  const copy = folder({})
  cpSync(site, copy, { recursive: true })
  const total = (await run(0, "", copy)).count
  expect(total).toBeGreaterThan(10)
  const stops = Array.from({ length: total }, (_, index) => index + 1)
  while (stops.length > 0) for (const stopped of await Promise.all(stops.splice(0, 8).map((stop) => run(stop)))) expect(stopped).toMatchObject({ signal: "SIGKILL", out: "" })
  expect(everything(site)).toEqual(before)
  expect(git(site, "for-each-ref")).toBe(refs)
  // The last command makes the branch: from then on the branch is complete.
  expect(await run(total, "yes")).toMatchObject({ signal: "SIGKILL", count: total })
  expect(everything(site)).toEqual(before)
  expect(files(site, "formulacms-update-0.2.0").get("starter.release-lock.json")).toBe(file(text(next.root, "starter.release-lock.json")))
  git(site, "branch", "-D", "formulacms-update-0.2.0")
  expect(written(sides).open.map((point) => point.path)).toEqual(["proxy.ts"])
  git(site, "fsck", "--strict")
}, 120_000)

test("for sites made by chance: each file of the owner is the same on the new branch", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const dice = chance(seed)
    const names = Array.from({ length: 24 }, (_, index) => `lib/${"abcd"[index % 4]}/file-${index}.ts`)
    const [before, after]: [Files, Files] = [{ ...OLD }, { ...NEXT }]
    for (const name of names) {
      const kind = dice(5)
      if (kind < 4) before[name] = `${name}\nold\n`
      if (kind > 0) after[name] = kind === 1 ? before[name]! : `${name}\nnew\n`
    }
    const old = release("0.1.0", before)
    const sides = { old, next: release("0.2.0", after, { from: old }), site: newSite(old) }
    const { site } = sides
    for (const name of [...names, "proxy.ts", "lib/new.ts", ".agents/more.md", "private/seed.ts", "site/blocks/own.tsx", `lib/own-${seed}.ts`]) {
      const step = dice(6)
      if (step === 0) put(site, name, `${name}\nowner ${seed}\n`)
      if (step === 1) rmSync(join(site, name), { force: true })
      if (step === 2 && name in before && dice(2)) chmodSync(join(site, name), 0o755)
      if (step === 3 && name in after) put(site, name, after[name]!)
    }
    repository(site)
    put(site, "site/blocks/hero.tsx", `not committed ${seed}\n`)
    const folderBefore = everything(site)
    const answer = written(sides)
    expect(everything(site)).toEqual(folderBefore)
    expect(git(site, "status", "--porcelain")).toBe(" M site/blocks/hero.tsx\n")
    const [start, branch] = [files(site, "main"), files(site, answer.branch)]
    const open = answer.open.map((point) => point.path)
    for (const path of new Set([...start.keys(), ...branch.keys(), ...Object.keys(after), ...Object.keys(before)])) {
      if (["package.json", "pnpm-lock.yaml", LIST, "app/new.generated.ts", UPDATE].includes(path) || !(path in before || path in after || !path.startsWith("starter.") && path !== "engine.manifest.json")) continue
      const [mine, was, next] = [start.get(path), before[path], after[path]].map((value, index) => (value === undefined || index === 0 ? value : file(value)))
      const left = path === "AGENTS.md" || path.startsWith(".agents/")
      // A file that .gitignore hides is not in the commit, but it is the owner's all the same.
      const hidden = !start.has(path) && !left && existsSync(join(site, path))
      const keep = left || hidden || mine !== was
      if (answer.look.includes(path)) expect([seed, path, branch.get(path)]).toEqual([seed, path, mine!.replace("\nold\n", "\nnew\n")])
      else expect([seed, path, branch.get(path)]).toEqual([seed, path, keep ? mine : next])
      if (!left && !answer.look.includes(path)) expect([seed, path, open.includes(path)]).toEqual([seed, path, hidden || (mine !== was && next !== was && mine !== next)])
    }
  }
}, 120_000)
