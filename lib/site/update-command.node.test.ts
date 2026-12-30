import { spawn } from "node:child_process"
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync } from "node:fs"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { dropSiteUpdate, updateSite } from "./update-command"
import type { Look } from "./update-look"
import { NEXT, OLD, START, commit, convexIn, everything, folder, git, json, lockedReleases, newSite, pnpmFolder, put, release, removeFolders, repository, text, type Files, type Release } from "./update-sites.testFixtures"

// Each test runs the whole command, with real Git: on a busy computer that takes more than 20 seconds.
vi.setConfig({ testTimeout: 60_000 })

const BRANCH = "formulacms-update-0.2.0"
let bin: string
/** Without one the command starts the copy itself. */
let look: Look | undefined
/** The owner starts and stops pnpm dev when a line of the command says so, and it also ends after each line that matches `ends`. */
let dev: (runs: boolean) => void = () => {}
let ends: RegExp | undefined
/** What their coding helper does right after a line of the command. */
let meanwhile: (line: string) => void = () => {}
beforeEach(() => {
  dev = () => {}
  ends = undefined
  meanwhile = () => {}
  look = async () => "no"
  bin = pnpmFolder()
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
  // The site address of the real owner can stand in their terminal; the site of the test has its own.
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined)
})
afterEach(() => { vi.unstubAllEnvs(); removeFolders() })

/** The public repository: one commit with a tag for each release. */
function published(...releases: Release[]): string {
  const root = folder({})
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.name", "formulacms")
  git(root, "config", "user.email", "formulacms@example.com")
  for (const { root: from, version } of releases) {
    git(root, "--work-tree", from, "add", "--all", "--force")
    git(root, "commit", "-q", "--no-gpg-sign", "-m", version)
    git(root, "tag", `v${version}`)
  }
  git(root, "tag", "v9.0.0-rc.1")
  return root
}
/** A site in a folder of its own, with all of its files saved. */
function siteOf(old: Release, change: (site: string) => void = () => {}): string {
  const site = join(folder({}), "shop")
  renameSync(newSite(old), site)
  put(site, ".formulacms/place.json", json({ format: 1, place: "child" }))
  change(site)
  repository(site)
  return site
}
function shop(change?: (site: string) => void, before?: Files, after?: Files) {
  const { old, next } = lockedReleases(before, after)
  return { site: siteOf(old, change), releases: published(old, next) }
}
/** The owner in the terminal: what the command says, and the answers to its questions. An answer can first do something. */
async function terminal(command: typeof updateSite, site: string, releases: string, ...answers: (string | (() => string | Promise<string>))[]) {
  const said: string[] = []
  const does = (line: string) => {
    if (/stop pnpm dev|press Ctrl\+C/i.test(line)) dev(false)
    if (/run pnpm dev if|start it (again|in another terminal)/i.test(line)) dev(true)
    if (ends?.test(line)) dev(false)
  }
  const ask = async (question: string) => {
    said.push(question)
    const answer = answers.shift()
    if (answer === undefined) throw new Error(`No answer for: ${question}`)
    const words = typeof answer === "string" ? answer : await answer()
    if (words === "y") does(question)
    return words
  }
  const print = (line: string) => {
    said.push(line)
    does(line)
    meanwhile(line)
  }
  await command({ site, releases, print, ask, look }).catch((error: Error) => said.push(error.message))
  expect(answers, `a question that was not asked, after: ${said.at(-1)}`).toEqual([])
  return said
}
const DEV = "Leave pnpm dev running in the folder of your site. If it is stopped, start it again now: the preview opens after the checks. To stop the checks, press Ctrl+C: nothing of the update is in your site yet, and pnpm site:update goes on from there."
const CHECKS = [DEV, ...["lock file", "factories", "block coverage", "tokens", "lint", "type check", "tests"].map((name) => `Checking the copy: ${name}…`)]
const allTests = (...ours: string[]) => `You changed or deleted files of formulacms: ${ours.join(", ")}. So all tests run. This can take 10 minutes or more.`
const refused = (site: string) => `The update is not installed. If something is wrong, correct it in ${site}-update-0.2.0. To go on, run pnpm site:update again. To give the update up, run pnpm site:update drop.`
const TAKE = "If you take ours, the lines with - go and the lines with + come:"
const FIRST = "run pnpm site:prod. Before the first time from this folder, follow docs/starter/hosting.md."
const LOG = (site: string) => join(realpathSync(site), ".git/formulacms/check.log")
const DONE = `Your site has formulacms 0.2.0. To work on it, start pnpm dev again. To put it online, ${FIRST}`
const GETS = "Your site gets the update now. If this stops before its end, run pnpm site:update again. If that does not start, run pnpm install first."
const SAVE_FIRST = (paths: string) => `Your site has formulacms 0.2.0. To work on it, start pnpm dev again. To put it online, save these changes in Git first: ${paths}. Then ${FIRST}`
const STOP = "The update is ready to install.\n\n1. Go to the terminal where pnpm dev is running and press Ctrl+C.\n2. Come back here and type y to install the update, or n to install it later.\n\nInstall now? [y/N] "
const COPY_CHANGED = "Files of the copy changed. It is checked again."
const GOES_ON = "The update to 0.2.0 stopped before its end. It goes on now."
const earlier = (number = "") => `Your earlier corrections are kept in Git, on the branch ${BRANCH}-corrections${number}.`
const started = (site: string) => `Updating from 0.1.0 to 0.2.0 in a copy of your site: ${site}-update-0.2.0. Your site does not change until you accept.`

test("an owner updates a site with everything saved: a copy is made and checked, without a question, and the site stays as it is", async () => {
  const { site, releases } = shop()
  const before = everything(site)
  expect(await terminal(updateSite, site, releases)).toEqual([started(site), ...CHECKS, refused(site)])
  expect(text(`${site}-update-0.2.0`, "lib/a.ts")).toBe("a 2\n")
  expect(text(`${site}-update-0.2.0`, "site/blocks/hero.tsx")).toBe("hero\n")
  expect(everything(site)).toEqual(before)
  // The same command goes on, also without a connection.
  expect(await terminal(updateSite, site, "/nowhere")).toEqual([DEV, refused(site)])
})

test("changes that are not saved are named, and only a yes saves them; a file with secrets never gets into Git", async () => {
  const { site, releases } = shop()
  put(site, "site/blocks/trips.tsx", "trips\n")
  put(site, "lib/c.ts", "c mine\n")
  const question = "These changes are not saved in Git yet: lib/c.ts, site/blocks/trips.tsx. Save them in Git and start? [y/N] "
  const before = everything(site)
  expect(await terminal(updateSite, site, releases, "")).toEqual([question, "The update did not start. To start it later, run pnpm site:update again."])
  expect(everything(site).filter((line) => !line.startsWith(".git/index "))).toEqual(before.filter((line) => !line.startsWith(".git/index ")))
  const secret = (path: string) => [`${path} can hold passwords. Add it to .gitignore, then run the command again.`]
  for (const path of [".env.local", "certs/site.key", "certs/site.pem", "certs/site.p12", "certs/site.pfx", "id_rsa", "deploy/id_ed25519"]) {
    put(site, path, "a secret\n")
    expect(await terminal(updateSite, site, releases)).toEqual(secret(path))
    rmSync(join(site, path))
  }
  // In a new folder Git names the folder only.
  put(site, "drafts/shop/private-state.json", "a secret\n")
  expect(await terminal(updateSite, site, releases)).toEqual(secret("drafts/shop/private-state.json"))
  // A program of the owner has put it on the list for the next commit.
  git(site, "add", "drafts")
  expect(await terminal(updateSite, site, releases)).toEqual(secret("drafts/shop/private-state.json"))
  put(site, ".gitignore", `${text(site, ".gitignore")}drafts/\n`)
  const all = "These changes are not saved in Git yet: .gitignore, lib/c.ts, site/blocks/trips.tsx. Save them in Git and start? [y/N] "
  // What comes while they read the question is not in it, so it is not saved.
  const yes = () => { put(site, "late/private-state.json", "a secret\n"); return "y" }
  expect(await terminal(updateSite, site, releases, yes)).toEqual([all, started(site), ...CHECKS, allTests("lib/c.ts"), refused(site)])
  expect([git(site, "status", "--porcelain"), text(`${site}-update-0.2.0`, "site/blocks/trips.tsx")]).toEqual(["?? late/\n", "trips\n"])
  expect([git(site, "log", "--all", "--format=", "--name-only").match(/.*private-state.*/g), text(site, "drafts/shop/private-state.json")]).toEqual([null, "a secret\n"])
})

test("a file that was staged and then changed again keeps both versions, one commit after the other", async () => {
  const { site, releases } = shop((root) => { put(root, "site/blocks/header.tsx", "old\n"); put(root, "public/logo.svg", "logo\n") })
  put(site, "site/blocks/header.tsx", "A\n")
  git(site, "add", "site/blocks/header.tsx")
  put(site, "site/blocks/header.tsx", "B\n")
  git(site, "rm", "-q", "public/logo.svg")
  const question = "These changes are not saved in Git yet: public/logo.svg, site/blocks/header.tsx. Save them in Git and start? [y/N] "
  expect(await terminal(updateSite, site, releases, "y")).toEqual([question, started(site), ...CHECKS, refused(site)])
  expect(["HEAD~2", "HEAD~1", "HEAD"].map((at) => git(site, "show", `${at}:site/blocks/header.tsx`))).toEqual(["old\n", "A\n", "B\n"])
  expect([git(site, "status", "--porcelain"), git(site, "ls-files", "public/logo.svg"), existsSync(join(site, "public/logo.svg"))]).toEqual(["", "", false])
})

test("a private file that was staged and then changed again stops the command, also when .gitignore names it", async () => {
  const { site, releases } = shop()
  const path = "drafts/private-state.json"
  put(site, path, "A\n")
  git(site, "add", path)
  put(site, ".gitignore", `${text(site, ".gitignore")}drafts/\n`)
  put(site, path, "B\n")
  expect(await terminal(updateSite, site, releases)).toEqual([`${path} has two versions in ${site}: one that Git has ready for the next commit, and a newer one. It can hold passwords, so do not save it in Git: keep the version that you need, take the file out of the next commit, then run the command again.`])
  expect([git(site, "show", `:${path}`), text(site, path)]).toEqual(["A\n", "B\n"])
  git(site, "reset", "-q", path)
  expect(await terminal(updateSite, site, releases, "")).toEqual(["These changes are not saved in Git yet: .gitignore. Save them in Git and start? [y/N] ", "The update did not start. To start it later, run pnpm site:update again."])
})

test("a deletion that was staged is saved together with a change that was not", async () => {
  const { site, releases } = shop((root) => put(root, "public/logo.svg", "logo\n"))
  git(site, "rm", "-q", "public/logo.svg")
  put(site, "lib/c.ts", "c mine\n")
  const question = "These changes are not saved in Git yet: lib/c.ts, public/logo.svg. Save them in Git and start? [y/N] "
  expect(await terminal(updateSite, site, releases, "y")).toEqual([question, started(site), ...CHECKS, allTests("lib/c.ts"), refused(site)])
  expect([git(site, "status", "--porcelain"), git(site, "ls-files", "public/logo.svg"), existsSync(join(site, "public/logo.svg")), git(site, "show", "HEAD:lib/c.ts")]).toEqual(["", "", false, "c mine\n"])
})

test("a file that is staged while they read the question is not saved with the others", async () => {
  const { site, releases } = shop()
  put(site, "lib/c.ts", "A\n")
  git(site, "add", "lib/c.ts")
  put(site, "lib/c.ts", "B\n")
  const yes = () => { put(site, "late.txt", "late\n"); git(site, "add", "late.txt"); return "y" }
  const said = await terminal(updateSite, site, releases, yes)
  expect(said[1]).toBe("late.txt was not in the question, and Git has it ready for the next commit. Look at it, then run the command again.")
  expect([git(site, "log", "--format=%s"), git(site, "status", "--porcelain")]).toEqual(["first\n", "A  late.txt\nMM lib/c.ts\n"])
})

test("a file with secrets that Git has already is not saved either when it changed", async () => {
  const { site, releases } = shop((root) => put(root, "config/.env.shop", "old secret\n"))
  put(site, "config/.env.shop", "new secret\n")
  put(site, "lib/c.ts", "c mine\n")
  expect(await terminal(updateSite, site, releases)).toEqual(["config/.env.shop can hold passwords, and its change is not saved in Git. Take the passwords out of it, or take it out of Git and add it to .gitignore. Save that in the program that you use for Git, then run the command again."])
  expect([git(site, "log", "--format=%s"), git(site, "status", "--porcelain")]).toEqual(["first\n", " M config/.env.shop\n M lib/c.ts\n"])
})

test("a file of the release record that an editor formatted is put back after a yes", async () => {
  const { site, releases } = shop((root) => put(root, "engine.manifest.json", JSON.stringify(JSON.parse(text(root, "engine.manifest.json")))))
  const question = "engine.manifest.json must be as it came with 0.1.0. Put it back and start? [y/N] "
  expect(await terminal(updateSite, site, releases, "n")).toEqual([question, "The update did not start. To start it later, run pnpm site:update again."])
  expect(await terminal(updateSite, site, releases, "yes")).toEqual([question, started(site), ...CHECKS, refused(site)])
  expect(git(site, "log", "-1", "--format=%s").trim()).toBe("Put engine.manifest.json back as it came with formulacms 0.1.0")
})

test("the command says in one sentence why an update cannot start, and leaves the site alone", async () => {
  const { site, releases } = shop()
  const old = release("0.1.0", OLD)
  const before = everything(site)
  expect(await terminal(updateSite, site, "/nowhere")).toEqual(["Could not get the versions of formulacms. Check your internet connection, then run the command again."])
  put(`${site}-update-0.2.0`, "mine.txt", "mine\n")
  expect(await terminal(updateSite, site, releases)).toEqual([`The folder ${site}-update-0.2.0 exists already. Rename it, then run the command again.`])
  expect(everything(site)).toEqual(before)
  put(site, ".git/MERGE_HEAD", `${git(site, "rev-parse", "HEAD")}`)
  expect(await terminal(updateSite, site, releases)).toEqual(["A merge is not finished in your site folder. Finish it in the program where you began it, then run the command again."])

  const mine = siteOf(old)
  expect(await terminal(updateSite, mine, published(old))).toEqual(["Your site has formulacms 0.1.0 already."])
  expect(await terminal(updateSite, mine, published(old, release("0.3.0", NEXT)))).toEqual(['The update cannot start: There is no direct update from 0.1.0 to 0.3.0. "Update your site" in docs/starter/operations.md says what to do.'])
  put(mine, ".formulacms/place.json", json({ format: 1, place: "mother" }))
  expect(await terminal(updateSite, mine, published(old))).toEqual(["site:update only runs in your own site, never in the source repository of formulacms."])
})

test("when the latest release needs the one before it, the update goes there first", async () => {
  const { old, next } = lockedReleases()
  const site = siteOf(old)
  const last = release("0.3.0", { ...NEXT, "lib/a.ts": "a 3\n" }, { earlier: old, from: next })
  expect((await terminal(updateSite, site, published(old, next, last)))[0]).toBe(started(site))
})

test("a check that is red names the file and the mistake; the owner corrects it in the copy and runs the command again", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  put(bin, "tool.json", json({ red: { typecheck: "lib/a.ts(3,1): error TS2322: Type 'x'.\n" } }))
  expect((await terminal(updateSite, site, releases)).at(-1)).toBe(`The check "type check" found a mistake in lib/a.ts: lib/a.ts(3,1): error TS2322: Type 'x'. The whole output is in ${LOG(site)}. Correct it in ${copy}, then run the command again. To give the update up, run pnpm site:update drop.`)
  put(copy, "lib/a.ts", "a corrected\n")
  put(copy, "lib/more/b.ts", "b\n")
  // A stop of the tools left this half written.
  put(copy, "pnpm-lock.yaml", "half")
  put(bin, "tool.json", json({ red: { "lint --quiet": "FATAL ERROR: JavaScript heap out of memory\n" } }))
  expect((await terminal(updateSite, site, releases)).at(-1)).toBe(`The check "lint" ran out of memory. The whole output is in ${LOG(site)}. Close other programs, then run the command again.`)
  put(bin, "tool.json", json({ red: { "install --frozen-lockfile": "ERR_PNPM_META_FETCH_FAIL  GET https://registry.npmjs.org/form: getaddrinfo ENOTFOUND registry.npmjs.org\n" } }))
  expect((await terminal(updateSite, site, releases)).at(-1)).toBe(`Could not get the packages. The whole output is in ${LOG(site)}. Check your internet connection, then run the command again.`)
  expect(readFileSync(LOG(site), "utf8")).toContain("ENOTFOUND")
  put(bin, "tool.json", "{}")
  expect(await terminal(updateSite, site, releases)).toEqual([DEV, ...CHECKS.slice(5), allTests("lib/a.ts"), refused(site)])
  expect([git(copy, "status", "--porcelain"), git(site, "show", `${BRANCH}:lib/a.ts`), git(site, "show", `${BRANCH}:lib/more/b.ts`)]).toEqual(["", "a corrected\n", "b\n"])
})

test("a test that stays red names its file, the reason and the whole output, and says that the fault can be ours", async () => {
  const { site, releases } = shop((root) => put(root, "convex/strictBlockProfile.test.ts", "test\n"))
  const red = " FAIL  |edge| convex/strictBlockProfile.test.ts > constructors\nError: the price is no text\n"
  put(bin, "tool.json", json({ red: { "test:update": red, "test:run convex/strictBlockProfile.test.ts --no-file-parallelism": red } }))
  const said = (await terminal(updateSite, site, releases)).at(-1)!
  expect(said).toMatch(/^A test failed in convex\/strictBlockProfile\.test\.ts: FAIL .*> constructors Error: the price is no text The whole output is in \S+\/shop\/\.git\/formulacms\/tests\.log\. /)
  expect(said).toContain(`If it names a file that you made or changed, correct that file in ${site}-update-0.2.0, then run the command again. If not, the fault can be in formulacms and not in your site: run the command again, or give the update up with pnpm site:update drop.`)
})

test("an owner who changed the same things as formulacms chooses for each, and sees first which of their lines would go", async () => {
  const many = Array.from({ length: 12 }, (_, line) => `line ${line}`)
  const wide = (first: string, last: string) => `${[first, ...many, last].join("\n")}\n`
  const { site, releases } = shop((root) => {
    put(root, "proxy.ts", "import { shop } from './shop'\nproxy\nshop(proxy)\n")
    put(root, "lib/b.ts", "b of the owner\n")
    put(root, "lib/wide.ts", wide("first of the owner", "last"))
    rmSync(join(root, "lib/a.ts"))
    put(root, "package.json", text(root, "package.json").replace('"zod": "1.0.0"', '"zod": "1.5.0"').replace("next dev", "next dev -p 4000"))
  }, { "lib/wide.ts": wide("first", "last") }, { "lib/wide.ts": wide("first", "last of formulacms") })
  const before = everything(site)
  const end = "Keep yours / Take ours / Decide later [k/t/d] "
  const questions = [
    `You deleted lib/a.ts, and formulacms changed it. ${end}`,
    `You and formulacms both changed lib/b.ts. ${TAKE}\n  Line 1:\n  - b of the owner\n  + b 2\n${end}`,
    `You and formulacms both changed proxy.ts. ${TAKE}\n  Line 1:\n  - import { shop } from './shop'\n  - proxy\n  - shop(proxy)\n  + proxy 2\n${end}`,
    `You have scripts.dev next dev -p 4000, formulacms has next dev --turbo. ${end}`,
  ]
  // The third answer cannot be read, so the question comes again. Ctrl-C at the last one decides nothing.
  expect(await terminal(updateSite, site, releases, "k", "t", "what", "Take ours", "")).toEqual([started(site), questions[0], questions[1], questions[2], questions[2], questions[3],
    "Your changes and ours are joined in these files: lib/wide.ts. Check them first.",
    `The update waits. To use parts of both, you or your coding agent can change package.json in ${site}-update-0.2.0. Then run the command again and choose "Keep yours".`])
  expect(await terminal(updateSite, site, releases, "k")).toEqual([questions[3], ...CHECKS, allTests("lib/a.ts", "lib/wide.ts"), refused(site)])
  const branch = (path: string) => git(site, "show", `${BRANCH}:${path}`)
  expect(git(site, "ls-tree", BRANCH, "lib/a.ts")).toBe("")
  expect([branch("lib/b.ts"), branch("proxy.ts"), JSON.parse(branch("package.json")).scripts.dev]).toEqual(["b 2\n", "proxy 2\n", "next dev -p 4000"])
  // Git put both changes of this file together: nothing to ask.
  expect(branch("lib/wide.ts")).toBe(wide("first of the owner", "last of formulacms"))
  expect(everything(site)).toEqual(before)
  // A choice is no correction: drop does not name one.
  expect(await terminal(dropSiteUpdate, site, releases, "n")).toHaveLength(2)
})

test("before \"Take ours\" the owner sees what happens to each place of their file, also to lines that they moved or wrote twice", async () => {
  const numbered = (count: number, word: string) => Array.from({ length: count }, (_, line) => `${word} ${line}\n`).join("")
  const { site, releases } = shop((root) => {
    // They moved the first line to the end, wrote "c" twice, and changed many lines of another file.
    put(root, "lib/b.ts", "b\nc\nc\na\n")
    put(root, "lib/c.ts", numbered(30, "owner"))
    put(root, "public/hero.png", "\0mine")
  }, { "lib/b.ts": "a\nb\nc\n", "lib/c.ts": "c\n", "public/hero.png": "\0" }, { "lib/b.ts": "a\nb\nc\nd\n", "lib/c.ts": "c 2\n", "public/hero.png": "\0ours" })
  const [, moved, long, picture] = await terminal(updateSite, site, releases, "", "", "")
  expect(moved).toContain(`${TAKE}\n  Before line 1:\n  + a\n  Line 3:\n  - c\n  - a\n  + d\nKeep yours`)
  expect(long).toContain(`${TAKE}\n  Line 1:\n${numbered(19, "  - owner")}  … and 12 more lines\nKeep yours`)
  expect(picture).toContain("public/hero.png. If you take ours, your change is lost. Keep yours")
})

test("an owner who wants parts of both puts them together in the copy and keeps that; a package goes to the version of formulacms", async () => {
  const { site, releases } = shop((root) => {
    put(root, "proxy.ts", "proxy\nshop(proxy)\n")
    put(root, "package.json", text(root, "package.json").replace('"next": "1.0.0"', '"next": "1.0.5"'))
  })
  const copy = `${site}-update-0.2.0`
  const pack = (mine: string) => `You have next ${mine}, formulacms has 2.0.0. Keep yours / Take ours / Decide later [k/t/d] `
  expect(await terminal(updateSite, site, releases, "d", "later")).toEqual([started(site), expect.stringContaining("shop(proxy)"), pack("1.0.5"), expect.stringContaining("can change proxy.ts, package.json in")])
  put(copy, "proxy.ts", "proxy 2\nshop(proxy)\n")
  put(copy, "package.json", text(copy, "package.json").replace("1.0.5", "1.0.6"))
  expect(await terminal(updateSite, site, releases, "keep yours", "take")).toEqual([expect.stringContaining("shop(proxy)"), pack("1.0.6"), ...CHECKS, allTests("proxy.ts"), refused(site)])
  expect([text(copy, "proxy.ts"), JSON.parse(text(copy, "package.json")).dependencies.next]).toEqual(["proxy 2\nshop(proxy)\n", "2.0.0"])
})

test("drop asks first, names the corrections that go with it, and leaves the site as it was", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  const before = everything(site)
  expect(await terminal(dropSiteUpdate, site, releases)).toEqual(["There is no unfinished update."])
  await terminal(updateSite, site, releases)
  const question = `Drop the update to 0.2.0? The folder ${copy} is deleted. Your site stays as it is. [y/N] `
  expect(await terminal(dropSiteUpdate, site, releases, "n")).toEqual([question, "The update stays."])
  put(copy, "lib/a.ts", "a corrected\n")
  await terminal(updateSite, site, releases)
  put(copy, "lib/b.ts", "b corrected\n")
  // Each one is named, however many there are, and also what Git does not take.
  const more = Array.from({ length: 10 }, (_, number) => `lib/more/${number}.ts`)
  for (const path of [...more, "private/notes.txt"]) put(copy, path, "mine\n")
  const named = `Drop the update to 0.2.0? The folder ${copy} is deleted, with these corrections of yours: ${["lib/a.ts", "lib/b.ts", ...more, "private/notes.txt"].join(", ")}. Your site stays as it is. [y/N] `
  expect(await terminal(dropSiteUpdate, site, releases, "")).toEqual([named, "The update stays."])
  expect(readFileSync(join(copy, "lib/b.ts"), "utf8")).toBe("b corrected\n")
  expect(await terminal(dropSiteUpdate, site, releases, "y")).toEqual([named, "The update is dropped."])
  expect([existsSync(copy), git(site, "branch", "--list").trim(), everything(site)]).toEqual([false, "* main", before])
  commit(site, "later work")
  expect((await terminal(updateSite, site, releases))[0]).toBe(started(site))
})

test("a correction that is saved while the question to drop is open is named before anything is deleted", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  await terminal(updateSite, site, releases)
  put(copy, "site/blocks/hero.tsx", "hero corrected\n")
  const question = (names: string) => `Drop the update to 0.2.0? The folder ${copy} is deleted, with these corrections of yours: ${names}. Your site stays as it is. [y/N] `
  const helper = () => { put(copy, "site/blocks/price-list.tsx", "prices corrected\n"); return "y" }
  const changed = "Your corrections in the copy changed while the question was open. None of your files is deleted."
  const both = question("site/blocks/hero.tsx, site/blocks/price-list.tsx")
  expect(await terminal(dropSiteUpdate, site, releases, helper, "n")).toEqual([question("site/blocks/hero.tsx"), changed, both, "The update stays."])
  expect(text(copy, "site/blocks/price-list.tsx")).toBe("prices corrected\n")
  expect(await terminal(dropSiteUpdate, site, releases, "y")).toEqual([both, "The update is dropped."])
  expect(existsSync(copy)).toBe(false)
})

test("a correction in the Block editor of the copy ends with the update, and its undo notes are not called a file of the owner", async () => {
  const { site, releases } = shop((root) => put(root, ".gitignore", `${text(root, ".gitignore")}/.formulacms/local/\n`))
  const copy = `${site}-update-0.2.0`
  look = async () => { put(copy, "site/blocks/hero.tsx", "hero corrected\n"); put(copy, ".formulacms/local/visual-tweak-checkpoints/hero/1.json", "{}"); return "yes" }
  const lines = await terminal(updateSite, site, releases, "y")
  expect([lines.slice(-3), text(site, "site/blocks/hero.tsx"), existsSync(`${copy}-corrections`)]).toEqual([[STOP, GETS, DONE], "hero corrected\n", false])
})

test("after a yes the site has the update with its packages, its own work and a finished record, and the copy is gone", async () => {
  const { site, releases } = shop((root) => put(root, "site/words.json", "words of the owner\n"))
  const start = git(site, "rev-parse", "HEAD")
  look = async () => "yes"
  expect(await terminal(updateSite, site, releases, "y")).toEqual([started(site), ...CHECKS, STOP, GETS, DONE])
  expect([text(site, "lib/a.ts"), text(site, "site/words.json"), existsSync(join(site, "node_modules/x"))]).toEqual(["a 2\n", "words of the owner\n", true])
  expect(JSON.parse(text(site, ".formulacms/update.json"))).toMatchObject({ finished: true, open: [], look: [], todo: [] })
  expect([git(site, "status", "--porcelain"), git(site, "branch", "--list").trim(), git(site, "for-each-ref", "refs/formulacms"), existsSync(`${site}-update-0.2.0`), git(site, "merge-base", "main", start.trim())]).toEqual(["", "* main", "", false, start])
  expect(await terminal(updateSite, site, releases)).toEqual(["Your site has formulacms 0.2.0 already."])
})

test("an owner who deleted the lock file saves that with the first question, and the update makes it again", async () => {
  const { site, releases } = shop()
  rmSync(join(site, "pnpm-lock.yaml"))
  look = async () => "yes"
  expect(await terminal(updateSite, site, releases, "y", "y")).toEqual(["These changes are not saved in Git yet: pnpm-lock.yaml. Save them in Git and start? [y/N] ", started(site), ...CHECKS, STOP, GETS, DONE])
  expect([text(site, "pnpm-lock.yaml"), git(site, "status", "--porcelain")]).toEqual([expect.stringContaining("version: 5.0.9"), ""])
})

test.each([["there", false], ["deleted", true]])("a lock file that .gitignore names (%s) stops the command before a copy is made, and what it says helps", async (_, deleted) => {
  const { site, releases } = shop((root) => put(root, ".gitignore", `${text(root, ".gitignore")}pnpm-lock.yaml\n`))
  if (deleted) rmSync(join(site, "pnpm-lock.yaml"))
  const before = everything(site)
  expect(await terminal(updateSite, site, releases)).toEqual([".gitignore keeps pnpm-lock.yaml out of Git, and the update needs it there. Take it out of .gitignore, save your changes in Git, then run the command again."])
  expect([everything(site), existsSync(`${site}-update-0.2.0`)]).toEqual([before, false])
  put(site, ".gitignore", text(site, ".gitignore").replace("pnpm-lock.yaml\n", ""))
  commit(site, "the lock file is in Git")
  look = async () => "yes"
  expect(await terminal(updateSite, site, releases, "y")).toEqual([started(site), ...CHECKS, STOP, GETS, DONE])
  expect(git(site, "show", "HEAD:pnpm-lock.yaml")).toContain("version: 5.0.9")
})

test("the last line is the same for a folder that is linked to Vercel: such a site can be online or not, and a new folder of an online site is not linked", async () => {
  const { site, releases } = shop((root) => put(root, ".gitignore", `${text(root, ".gitignore")}.vercel\n`))
  put(site, ".vercel/project.json", json({ projectId: "prj_1", orgId: "team_1" }))
  look = async () => "yes"
  expect((await terminal(updateSite, site, releases, "y")).at(-1)).toBe(DONE)
})

test("the command says what to do in the copy, on the branch of the update and without a repository", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  await terminal(updateSite, site, releases)
  expect(await terminal(updateSite, copy, releases)).toEqual([`This folder is the copy of the update. Go to ${realpathSync(site)}, the folder of your site, and run the command there.`])
  await terminal(dropSiteUpdate, site, releases, "y")
  await terminal(updateSite, site, releases)
  git(copy, "switch", "-q", "--detach")
  git(site, "switch", "-q", BRANCH)
  expect(await terminal(updateSite, site, releases)).toEqual([`Your site is on ${BRANCH}, the branch of the update. Go back to your own branch in Git, then run the command again.`])
  rmSync(join(site, ".git"), { recursive: true })
  expect((await terminal(updateSite, site, releases)).at(-1)).toMatch(/^The site has no Git repository.* run git init in the folder of your site and save your files in Git\. Correct that, then run the command again\.$/)
})

test("a no or a stop at the last question leaves the site as it is, and the next run asks only that again", async () => {
  const { site, releases } = shop()
  const before = everything(site)
  look = async () => "yes"
  expect((await terminal(updateSite, site, releases, "")).slice(1 + CHECKS.length)).toEqual([STOP, "The update is not installed. To go on later, run pnpm dev if you stopped it, then run pnpm site:update again."])
  look = async () => { throw new Error("The owner said yes already.") }
  // Here the command ends without an answer.
  expect(await new Promise((asked) => void updateSite({ site, releases, print: () => {}, ask: (question) => { asked(question); return new Promise(() => {}) }, look }))).toBe(STOP)
  expect(everything(site)).toEqual(before)
  expect(await terminal(updateSite, site, releases, "y")).toEqual([STOP, GETS, DONE])
  expect(text(site, "lib/a.ts")).toBe("a 2\n")
})

test("what changes while the last question is open is not lost: the copy is checked again, and a changed site starts again", async () => {
  const { site, releases } = shop()
  look = async () => "yes"
  const change = (root: string, words: string) => () => { put(root, "site/blocks/hero.tsx", words); return "y" }
  const lines = await terminal(updateSite, site, releases, change(`${site}-update-0.2.0`, "hero corrected\n"), change(site, "hero of today\n"), "")
  expect(lines.slice(1 + CHECKS.length)).toEqual([STOP, COPY_CHANGED, ...CHECKS, STOP, expect.stringContaining("Your site changed since the update began."), expect.stringContaining("Your corrections of site/blocks/hero.tsx"), earlier(),
    "These changes are not saved in Git yet: site/blocks/hero.tsx. Save them in Git and start? [y/N] ", "The update did not start. To start it later, run pnpm site:update again."])
  expect([text(site, "site/blocks/hero.tsx"), text(`${site}-update-0.2.0-corrections`, "site/blocks/hero.tsx")]).toEqual(["hero of today\n", "hero corrected\n"])
})

test("a stop or a missing connection after the yes loses nothing: the command or pnpm install goes on", async () => {
  const { site, releases } = shop((root) => put(root, ".gitignore", `${text(root, ".gitignore")}lib/new.ts\n`), {}, { "lib/new.ts": "of formulacms\n" })
  // While they look they make a file with the name of a new one, and Git does not know it: it is not lost.
  look = async () => { put(site, "lib/new.ts", "of the owner\n"); return "yes" }
  expect((await terminal(updateSite, site, releases, "y")).at(-1)).toContain("lib/new.ts")
  expect([text(site, "lib/new.ts"), text(site, "lib/a.ts")]).toEqual(["of the owner\n", "a\n"])
  rmSync(join(site, "lib/new.ts"))
  look = async () => { throw new Error("The owner said yes already.") }
  put(bin, "tool.json", json({ red: {}, away: site }))
  const offline = "Your site has formulacms 0.2.0, but not its packages yet. Check your internet connection. Run pnpm install in the folder of your site, then run the command again."
  expect(await terminal(updateSite, site, releases, "y")).toEqual([STOP, GETS, offline])
  expect([text(site, "lib/new.ts"), git(site, "status", "--porcelain"), existsSync(join(site, "node_modules"))]).toEqual(["of formulacms\n", "", false])
  expect(await terminal(dropSiteUpdate, site, releases)).toEqual(["The update is in your site already, but it is not finished. Run pnpm site:update."])
  expect(await terminal(updateSite, site, releases)).toEqual([GOES_ON, offline])
  // They work on, and the connection is back.
  put(site, "site/blocks/hero.tsx", "hero of today\n")
  put(bin, "tool.json", "{}")
  expect(await terminal(updateSite, site, releases)).toEqual([GOES_ON, SAVE_FIRST("site/blocks/hero.tsx")])
  expect([existsSync(join(site, "node_modules/x")), text(site, "site/blocks/hero.tsx"), git(site, "branch", "--list").trim(), existsSync(`${site}-update-0.2.0`)]).toEqual([true, "hero of today\n", "* main", false])
})

test.each(["before", "after"])("when the computer stops while the site gets the update, %s Git wrote its list of files, the next run finishes it and keeps what the owner wrote since", async (moment) => {
  const { site, releases } = shop()
  const start = git(site, "rev-parse", "HEAD")
  const hook = join(site, ".git/hooks/reference-transaction")
  // Git has written the files, and the stop comes before the site has the new commit.
  look = async () => { put(site, ".git/hooks/reference-transaction", "#!/bin/sh\n! grep -q refs/heads/main\n"); chmodSync(hook, 0o755); return "yes" }
  await terminal(updateSite, site, releases, "y")
  rmSync(hook)
  if (moment === "before") git(site, "read-tree", "HEAD")
  expect([git(site, "rev-parse", "HEAD"), text(site, "lib/a.ts")]).toEqual([start, "a 2\n"])
  // Git did not come to this one.
  put(site, "lib/b.ts", "b\n")
  utimesSync(join(site, "lib/b.ts"), 1, 1)
  // The owner deletes one, puts one back as it was, and changes two.
  rmSync(join(site, "proxy.ts"))
  put(site, "public/hero.png", "hero\n")
  put(site, "lib/a.ts", "a since then\n")
  put(site, "site/blocks/hero.tsx", "hero of today\n")
  put(site, ".git/index.lock", "")
  expect(await terminal(dropSiteUpdate, site, releases)).toEqual(["The update is in your site already, but it is not finished. Run pnpm site:update."])
  expect(await terminal(updateSite, site, releases)).toEqual([GOES_ON, `These files of yours are not in the update: lib/a.ts, public/hero.png. They are saved in ${site}-update-0.2.0-corrections.`,
    "These files were missing in your site, and the update brings them back: proxy.ts. Delete them again if you do not want them.", SAVE_FIRST("site/blocks/hero.tsx")])
  expect(["lib/a.ts", "lib/b.ts", "proxy.ts", "site/blocks/hero.tsx"].map((path) => text(site, path))).toEqual(["a 2\n", "b 2\n", "proxy 2\n", "hero of today\n"])
  expect([existsSync(join(site, "lib/gone.ts")), git(site, "status", "--porcelain"), ["public/hero.png", "lib/a.ts"].map((path) => text(`${site}-update-0.2.0-corrections`, path)), git(site, "rev-parse", "HEAD~1") === start]).toEqual([false, " M site/blocks/hero.tsx\n", ["hero\n", "a since then\n"], false])
  expect(await terminal(updateSite, site, releases)).toEqual(["Your site has formulacms 0.2.0 already."])
})

test("a file that their coding helper saves while the command finishes a stopped merge is not written over", async () => {
  const { site, releases } = shop()
  const hook = join(site, ".git/hooks/reference-transaction")
  look = async () => { put(site, ".git/hooks/reference-transaction", "#!/bin/sh\n! grep -q refs/heads/main\n"); chmodSync(hook, 0o755); return "yes" }
  await terminal(updateSite, site, releases, "y")
  rmSync(hook)
  put(site, "lib/a.ts", "a since then\n")
  for (const path of ["lib/b.ts", "lib/a.ts"]) {
    meanwhile = (line) => { if (line.includes("are not in the update")) put(site, path, "of the helper\n") }
    expect((await terminal(updateSite, site, releases)).at(-1)).toBe(DURING(site))
    expect(text(site, path)).toBe("of the helper\n")
  }
  meanwhile = () => {}
  expect((await terminal(updateSite, site, releases)).at(-1)).toBe(DONE)
  expect(["lib/a.ts", "lib/b.ts"].map((path) => [text(`${site}-update-0.2.0-corrections-3`, path), text(site, path)])).toEqual([["of the helper\n", "a 2\n"], ["of the helper\n", "b 2\n"]])
})

test("a file that their coding helper saves while a choice is asked is not written over by \"Take ours\"", async () => {
  const { site, releases } = shop((root) => put(root, "lib/b.ts", "b of the owner\n"))
  const copy = `${site}-update-0.2.0`
  const ours = () => { put(copy, "lib/b.ts", "of the helper\n"); return "t" }
  expect((await terminal(updateSite, site, releases, ours)).at(-1)).toBe(`These files changed in ${copy} and are not saved in Git there: lib/b.ts. Save them in Git there, then run the command again.`)
  expect(text(copy, "lib/b.ts")).toBe("of the helper\n")
})

test("a file in the copy that is not part of the update is kept beside the site when they accept", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  look = async () => { put(copy, "private/notes.txt", "notes of the owner\n"); put(copy, "lib/more/private-state.json", "a secret\n"); return "yes" }
  expect(await terminal(updateSite, site, releases, "y")).toEqual([started(site), ...CHECKS, STOP, GETS, `These files of yours are not in the update: lib/more/private-state.json, private/notes.txt. They are saved in ${copy}-corrections.`, DONE])
  expect([text(`${copy}-corrections`, "private/notes.txt"), text(`${copy}-corrections`, "lib/more/private-state.json"), existsSync(copy)]).toEqual(["notes of the owner\n", "a secret\n", false])
  expect(git(site, "log", "--all", "--format=", "--name-only")).not.toContain("private-state")
})

test("an owner who went to another branch meanwhile is told so, and neither branch changes", async () => {
  const { site, releases } = shop()
  look = async () => { git(site, "switch", "-q", "-c", "spring"); return "yes" }
  const stop = 'The update began on the branch "main", and your site is on "spring" now. Nothing changed. Go back to "main", then run the command again. To give the update up, run pnpm site:update drop.'
  expect((await terminal(updateSite, site, releases)).slice(1 + CHECKS.length)).toEqual([stop])
  commit(site, "work in spring")
  expect(await terminal(updateSite, site, releases)).toEqual([stop])
  expect([git(site, "log", "--format=%s", "main", "spring"), text(site, "lib/a.ts")]).toEqual(["work in spring\nfirst\n", "a\n"])
  git(site, "switch", "-q", "main")
  look = async () => "yes"
  expect(await terminal(updateSite, site, releases, "y")).toEqual([STOP, GETS, DONE])
  expect(git(site, "log", "-1", "--format=%s", "spring")).toBe("work in spring\n")
})

test("an owner who worked on the site meanwhile gets a new copy from it, and their corrections are kept beside it", async () => {
  const { site, releases } = shop((root) => put(root, "lib/b.ts", "b of the owner\n"))
  const copy = `${site}-update-0.2.0`
  const again = "Your site changed since the update began. The update starts again from your site as it is now, and asks for your choices again."
  await terminal(updateSite, site, releases, "k")
  put(copy, "lib/a.ts", "a corrected\n")
  // They change a page while they look, and say yes.
  look = async () => { put(site, "site/blocks/hero.tsx", "hero of today\n"); return "yes" }
  const lines = await terminal(updateSite, site, releases, "y")
  expect(lines.slice(CHECKS.length)).toEqual([allTests("lib/a.ts", "lib/b.ts"), again, `Your corrections of lib/a.ts are not in the new copy. They are saved in ${copy}-corrections.`, earlier(),
    "These changes are not saved in Git yet: site/blocks/hero.tsx. Save them in Git and start? [y/N] ", started(site), `Your corrections of lib/a.ts are saved in ${copy}-corrections. Put them into ${copy} again. Then run the command again.`])
  expect([text(`${copy}-corrections`, "lib/a.ts"), text(copy, "lib/a.ts"), text(copy, "site/blocks/hero.tsx"), text(site, "lib/a.ts")]).toEqual(["a corrected\n", "a 2\n", "hero of today\n", "a\n"])
  put(copy, "lib/a.ts", "a corrected\n")
  look = async () => "yes"
  expect(await terminal(updateSite, site, releases, "k", "y")).toEqual([expect.stringContaining("b of the owner"), ...CHECKS, allTests("lib/a.ts", "lib/b.ts"), STOP, GETS, DONE])
  expect([text(site, "lib/a.ts"), text(site, "lib/b.ts"), text(site, "site/blocks/hero.tsx")]).toEqual(["a corrected\n", "b of the owner\n", "hero of today\n"])
})

const DELETED = "You deleted site/styles/holiday.css in the copy. If the new copy has it again, delete it there again."
test.each<[string, string[], string | null]>([
  ["alone, and a yes", [], "y"],
  ["alone, and a no", [], "n"],
  ["alone, and Ctrl+C", [], null],
  ["with a corrected file, and a yes", ["lib/a.ts"], "y"],
  ["with a corrected file, and a no", ["lib/a.ts"], "n"],
  ["with a corrected file, and Ctrl+C", ["lib/a.ts"], null],
])("a file that the owner deleted in the copy, %s to saving the site: they read before the question to delete it again", async (_, corrected, answer) => {
  const { site, releases } = shop((root) => put(root, "site/styles/holiday.css", "red\n"))
  const copy = `${site}-update-0.2.0`
  await terminal(updateSite, site, releases)
  rmSync(join(copy, "site/styles/holiday.css"))
  for (const path of corrected) put(copy, path, "a corrected\n")
  await terminal(updateSite, site, releases)
  put(site, "README.md", "our shop\n")
  const said: string[] = []
  if (answer) said.push(...await terminal(updateSite, site, releases, answer))
  // Here the command ends without an answer.
  let end = async () => {}
  if (!answer) await new Promise((asked) => {
    const run = updateSite({ site, releases, print: (line) => said.push(line), ask: (question) => { said.push(question); asked(null); return new Promise((late) => { end = () => { late("n"); return run } }) }, look })
  })
  const question = said.findIndex((line) => line.startsWith("These changes are not saved in Git yet: README.md."))
  expect(said.indexOf(DELETED)).toBeGreaterThan(0)
  expect(question).toBeGreaterThan(said.indexOf(DELETED))
  if (answer !== "y") await terminal(updateSite, site, releases, "y")
  // Only for its temporary folder: it has nothing more to do.
  await end()
  // The new copy has it, and nothing says that it stands in the folder of the corrections.
  expect([existsSync(join(copy, "site/styles/holiday.css")), existsSync(`${copy}-corrections/site`), existsSync(`${copy}-corrections`)]).toEqual([true, false, corrected.length > 0])
  expect(said.filter((line) => line.includes("saved in") && line.includes("holiday"))).toEqual([])
  if (answer === "y" && corrected.length > 0) expect(said.at(-1)).toBe(`Your corrections of lib/a.ts are saved in ${copy}-corrections. Put them into ${copy} again. Then run the command again.`)
  // They do what the line says.
  rmSync(join(copy, "site/styles/holiday.css"))
  look = async () => "yes"
  expect((await terminal(updateSite, site, releases, "y")).at(-1)).toBe(DONE)
  expect(existsSync(join(site, "site/styles/holiday.css"))).toBe(false)
})

test("a file that they deleted in the copy after the checks is named: the site still has it", async () => {
  const { site, releases } = shop()
  const copy = `${site}-update-0.2.0`
  look = async () => "yes"
  meanwhile = (line) => { if (line === GETS) rmSync(join(copy, "site/blocks/hero.tsx")) }
  expect((await terminal(updateSite, site, releases, "y")).slice(-2)).toEqual(["You deleted site/blocks/hero.tsx in the copy after the checks, so your site still has it. Delete it there if you do not want it.", DONE])
  expect([existsSync(join(site, "site/blocks/hero.tsx")), existsSync(copy), existsSync(`${copy}-corrections`)]).toEqual([true, false, false])
})

test("Ctrl+C in the checks: the site is as it was, and the command goes on from there as its line says", async () => {
  const { site, releases } = shop()
  const before = everything(site)
  const run = folder({ "run.mjs": `const { updateSite } = await import(${JSON.stringify(resolve("lib/site/update-command.ts"))})
await updateSite({ site: ${JSON.stringify(site)}, releases: ${JSON.stringify(releases)}, print: console.log, ask: () => new Promise(() => setInterval(() => {}, 1000)) })
` })
  const child = spawn(process.execPath, ["--import", "tsx", join(run, "run.mjs")], { detached: true })
  let said = ""
  await new Promise((done) => child.stdout.on("data", (part) => { said += String(part); if (said.includes("Checking the copy: lint…")) done(null) }))
  const ended = new Promise((done) => child.once("exit", done))
  process.kill(-child.pid!, "SIGINT")
  await ended
  expect(said).toContain("To stop the checks, press Ctrl+C: nothing of the update is in your site yet, and pnpm site:update goes on from there.")
  expect(everything(site)).toEqual(before)
  look = async () => "yes"
  const lines = await terminal(updateSite, site, releases, "y")
  expect([lines[0], lines.at(-1)]).toEqual([DEV, DONE])
  expect(lines).not.toContain("Checking the copy: lock file…")
})

const DURING = (copy: string) => `Somebody saved a file in ${copy} while the command was running. Nothing is lost. Run the command again.`
describe.each([
  ["another block", "site/blocks/prices.tsx"],
  ["the same block once more", "site/blocks/hero.tsx"],
  ["a file that .gitignore names", "private/notes.txt"],
])("their coding helper saves %s in the copy right before it goes", (_, path) => {
  test("the start from a changed site stops, and the next run keeps every version", async () => {
    const { site, releases } = shop()
    const copy = `${site}-update-0.2.0`
    await terminal(updateSite, site, releases)
    put(copy, "site/blocks/hero.tsx", "hero corrected\n")
    put(site, "lib/c.ts", "c mine\n")
    meanwhile = (line) => { if (line.includes("are not in the new copy")) put(copy, path, "of the helper\n") }
    expect((await terminal(updateSite, site, releases)).at(-1)).toBe(DURING(copy))
    expect([text(copy, path), text(`${copy}-corrections`, "site/blocks/hero.tsx")]).toEqual(["of the helper\n", "hero corrected\n"])
    meanwhile = () => {}
    expect((await terminal(updateSite, site, releases, "y")).at(-1)).toContain(`saved in ${copy}-corrections-2.`)
    expect([text(`${copy}-corrections-2`, path), text(copy, "lib/c.ts")]).toEqual(["of the helper\n", "c mine\n"])
  })

  test("the site has the update already: the copy stays, and the next run keeps the file beside the site", async () => {
    const { site, releases } = shop()
    const copy = `${site}-update-0.2.0`
    look = async () => { put(copy, "private/notes.txt", "notes\n"); return "yes" }
    meanwhile = (line) => { if (line.includes("are not in the update")) put(copy, path, "of the helper\n") }
    expect((await terminal(updateSite, site, releases, "y")).slice(-2)).toEqual([DURING(copy), DONE])
    expect([text(copy, path), text(site, "lib/a.ts")]).toEqual(["of the helper\n", "a 2\n"])
    meanwhile = () => {}
    expect((await terminal(updateSite, site, releases)).at(-1)).toBe(DONE)
    expect([text(`${copy}-corrections-2`, path), existsSync(copy)]).toEqual(["of the helper\n", false])
  })
})

describe("each version of a correction in the copy stays", () => {
  const FILE = "lib/b.ts"
  const save = (copy: string, message: string, ...more: string[]) => git(copy, "commit", "-q", "--no-gpg-sign", ...more, "-m", message)
  /** An update that waits: the owner decides later about one file. */
  async function waiting() {
    const { site, releases } = shop((root) => put(root, FILE, "b of the owner\n"))
    await terminal(updateSite, site, releases, "")
    return { site, releases, copy: `${site}-update-0.2.0` }
  }
  /** In Git the first correction waits for a commit, and the file has a newer one. */
  async function twoVersions() {
    const all = await waiting()
    put(all.copy, FILE, "A\n")
    git(all.copy, "add", FILE)
    put(all.copy, FILE, "B\n")
    return { ...all, stop: `${FILE} has two versions in ${all.copy}: one that Git has ready for the next commit, and a newer one. Save it in Git there, then run the command again.` }
  }

  test("a file that is staged there and changed again stops the command, until the owner saves it there", async () => {
    const { site, releases, copy, stop } = await twoVersions()
    expect(await terminal(updateSite, site, releases)).toEqual([stop])
    expect([git(copy, "show", `:${FILE}`), text(copy, FILE)]).toEqual(["A\n", "B\n"])
    save(copy, "A")
    expect((await terminal(updateSite, site, releases, "")).at(-1)).toContain("The update waits.")
    expect([git(site, "show", `${BRANCH}~2:${FILE}`), git(site, "show", `${BRANCH}:${FILE}`)]).toEqual(["A\n", "B\n"])
  })

  test("the same when the site changed: nothing starts again before that, and then both versions are kept", async () => {
    const { site, releases, copy, stop } = await twoVersions()
    commit(site, "work on the site")
    expect(await terminal(updateSite, site, releases)).toEqual([stop])
    expect([git(copy, "show", `:${FILE}`), text(copy, FILE), existsSync(`${copy}-corrections`)]).toEqual(["A\n", "B\n", false])
    save(copy, "A")
    expect(await terminal(updateSite, site, releases)).toContain(earlier())
    expect([git(site, "show", `${BRANCH}-corrections:${FILE}`), text(`${copy}-corrections`, FILE)]).toEqual(["A\n", "B\n"])
  })

  test("a correction that the command saved is kept each time that the update starts again", async () => {
    const { site, releases, copy } = await waiting()
    for (const number of ["", "-2", "-3"]) {
      put(copy, FILE, `A${number}\n`)
      await terminal(updateSite, site, releases, "")
      put(copy, FILE, `B${number}\n`)
      commit(site, "work on the site")
      expect(await terminal(updateSite, site, releases)).toContain(earlier(number))
    }
    for (const number of ["", "-2", "-3"]) {
      expect([git(site, "show", `${BRANCH}-corrections${number}:${FILE}`), text(`${copy}-corrections${number}`, FILE)]).toEqual([`A${number}\n`, `B${number}\n`])
    }
  })

  test.each(["site/blocks/hero.tsx", "site/notes.txt"])("%s, which the owner takes out of Git there, stops the command, and after their commit it stays out", async (path) => {
    const { site, releases } = shop()
    const copy = `${site}-update-0.2.0`
    await terminal(updateSite, site, releases)
    // The notes are new in the last commit there, which the command made itself.
    if (path === "site/notes.txt") { put(copy, path, "notes\n"); await terminal(updateSite, site, releases) }
    git(copy, "rm", "-q", "--cached", path)
    put(copy, ".gitignore", `${text(copy, ".gitignore")}${path}\n`)
    put(copy, path, "B\n")
    expect(await terminal(updateSite, site, releases)).toEqual([`Git has the deletion of ${path} ready for the next commit in ${copy}, but the file is still there. Save the deletion in Git there, then run the command again.`])
    expect([git(copy, "ls-files", path), text(copy, path)]).toEqual(["", "B\n"])
    save(copy, "out of Git")
    expect(await terminal(updateSite, site, releases)).toEqual([...CHECKS, refused(site)])
    expect([git(site, "ls-tree", BRANCH, path), text(copy, path)]).toEqual(["", "B\n"])
  })

  test("the lock file counts like every other file", async () => {
    const { site, releases, copy } = await waiting()
    put(copy, "pnpm-lock.yaml", "A\n")
    git(copy, "add", "pnpm-lock.yaml")
    put(copy, "pnpm-lock.yaml", "B\n")
    expect(await terminal(updateSite, site, releases)).toEqual([expect.stringContaining("pnpm-lock.yaml has two versions in ")])
    expect([git(copy, "show", ":pnpm-lock.yaml"), text(copy, "pnpm-lock.yaml")]).toEqual(["A\n", "B\n"])
    save(copy, "A")
    save(copy, "B", "-a")
    expect((await terminal(updateSite, site, releases, "")).at(-1)).toContain("The update waits.")
    put(copy, "pnpm-lock.yaml", "C\n")
    expect((await terminal(updateSite, site, releases, "k")).at(-1)).toBe(`These files changed in ${copy} and are not saved in Git there: pnpm-lock.yaml. Save them in Git there, then run the command again.`)
    put(copy, "pnpm-lock.yaml", "B\n")
    expect([git(site, "show", `${BRANCH}~2:pnpm-lock.yaml`), git(site, "show", `${BRANCH}:pnpm-lock.yaml`)]).toEqual(["A\n", "B\n"])
  })

  test.each(["a newer one", "the one of the last commit"])("drop names a file that is staged, with %s on the disk, and only a yes deletes both", async (disk) => {
    const { site, releases, copy } = await twoVersions()
    if (disk !== "a newer one") put(copy, FILE, git(copy, "show", `HEAD:${FILE}`))
    const now = text(copy, FILE)
    const question = `Drop the update to 0.2.0? The folder ${copy} is deleted, with these corrections of yours: ${FILE}. Your site stays as it is. [y/N] `
    expect(await terminal(dropSiteUpdate, site, releases, "")).toEqual([question, "The update stays."])
    expect([git(copy, "show", `:${FILE}`), text(copy, FILE)]).toEqual(["A\n", now])
    expect(await terminal(dropSiteUpdate, site, releases, "y")).toEqual([question, "The update is dropped."])
    expect([existsSync(copy), git(site, "branch", "--list").trim()]).toEqual([false, "* main"])
  })

  test("a commit that the owner makes there after the site has the update is kept too", async () => {
    const { site, releases } = shop()
    const copy = `${site}-update-0.2.0`
    look = async () => { put(bin, "tool.json", json({ red: {}, away: site })); return "yes" }
    await terminal(updateSite, site, releases, "y")
    put(copy, FILE, "A\n")
    save(copy, "A", "-a")
    put(bin, "tool.json", "{}")
    expect(await terminal(updateSite, site, releases)).toEqual([GOES_ON, earlier(), DONE])
    expect(git(site, "show", `${BRANCH}-corrections:${FILE}`)).toBe("A\n")
  })
})

describe("the owner looks at the copy", () => {
  const ORIGIN = /http:\/\/127\.0\.0\.1:\d+/
  const RIGHT = "Is everything right? [y/N] "
  /** A site with a development backend, and a computer that knows the way to the live one. */
  function withBackend(does: Parameters<typeof convexIn>[1] = {}, start = START) {
    look = undefined
    vi.stubEnv("VERCEL_TOKEN", "live")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://live.example.com")
    vi.stubEnv("CI", "1")
    const files = { "convex/_generated/api.d.ts": "api\n", "scripts/start-next-dev.ts": start }
    // The file that a site gets. Only the source repository has the line for site/.
    const { site, releases } = shop((root) => put(root, ".gitignore", readFileSync(".gitignore", "utf8").replace("\n/site/\n", "\n")), files, files)
    cpSync(join(convexIn(bin, does), "convex"), join(site, "node_modules/convex"), { recursive: true })
    put(site, ".env.local", "CONVEX_DEPLOYMENT=dev:shop-1 # team: me\n")
    // A backend on this computer ends with pnpm dev: from then on nobody can read it.
    dev = (runs) => put(bin, "convex.json", json(runs ? does : { ...does, red: "export" }))
    return { site, releases, copy: `${site}-update-0.2.0`, log: () => readFileSync(join(bin, "convex.log"), "utf8").split("\n").filter(Boolean) }
  }
  const left = (copy: string) => [".convex", ".env.local"].filter((name) => existsSync(join(copy, name)))

  test("they see their own words there; nothing goes out, their backend is only read, and nothing is left behind", async () => {
    const { site, releases, copy, log } = withBackend()
    const before = everything(site)
    const said: string[] = []
    let inGit = ""
    const seen = async () => { inGit = git(copy, "status", "--porcelain"); said.push(await (await fetch(ORIGIN.exec(text(copy, ".env.local"))![0])).text()); return "" }
    const lines = await terminal(updateSite, site, releases, seen)
    expect(lines.slice(CHECKS.length + 1)).toEqual(["Loading your pages into the preview…", "Starting the preview…", expect.stringMatching(/^Open http:\/\/127\.0\.0\.1:\d+ and look at your pages\. If the sign-in page appears, sign in again\. This is a preview: a block that you correct in its Block editor comes into your site with the update\. Pages, messages and settings that you change here do not, and no email is sent\.$/), RIGHT,
      refused(site)])
    expect([said, inGit]).toEqual([["words of the owner"], ""])
    expect(log()).toEqual([
      "shop: export --include-file-storage --path content.zip | dev:shop-1 | VERCEL_TOKEN | NEXT_PUBLIC_CONVEX_URL",
      "shop-update-0.2.0: dev --typecheck disable",
      "shop-update-0.2.0: import --replace-all -y content.zip | anonymous:anonymous-copy",
      "shop-update-0.2.0: import --table webhookEndpoints --replace -y none.jsonl | anonymous:anonymous-copy",
      "shop-update-0.2.0: stopped",
    ])
    expect([left(copy), everything(site)]).toEqual([[], before])
    await expect(fetch(ORIGIN.exec(lines.join())![0])).rejects.toThrow()
  })

  test("a site on 127.0.0.1 keeps its login: the copy opens on localhost", async () => {
    const { site, releases, copy } = withBackend()
    put(site, ".env.local", "CONVEX_DEPLOYMENT=dev:shop-1 # team: me\nNEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000\n")
    const lines = await terminal(updateSite, site, releases, () => { expect(text(copy, ".env.local")).toMatch(/^NEXT_PUBLIC_SITE_URL=http:\/\/localhost:\d+$/m); return "" })
    expect(lines).toContainEqual(expect.stringMatching(/^Open http:\/\/localhost:\d+ and look/))
  })

  test("a power cut while they look leaves nothing private behind, and nothing of it counts as theirs", async () => {
    const { site, releases, copy } = withBackend()
    const run = folder({ "run.mjs": `const { updateSite } = await import(${JSON.stringify(resolve("lib/site/update-command.ts"))})
await updateSite({ site: ${JSON.stringify(site)}, releases: ${JSON.stringify(releases)}, print: () => {}, ask: (question) => { console.log(question); return new Promise(() => setInterval(() => {}, 1000)) } })
` })
    vi.stubEnv("TMPDIR", folder({}))
    const child = spawn(process.execPath, ["--import", "tsx", join(run, "run.mjs")], { detached: true })
    await new Promise((done) => child.stdout.on("data", (said) => String(said).includes(RIGHT) && done(null)))
    const ended = new Promise((done) => child.once("exit", done))
    process.kill(-child.pid!, "SIGKILL")
    await ended
    const archives = () => [process.env.TMPDIR!, site, copy].flatMap((root) => (existsSync(root) ? readdirSync(root, { recursive: true, encoding: "utf8" }) : [])).filter((name) => name.endsWith("content.zip"))
    expect([left(copy), archives()]).toEqual([[".convex", ".env.local"], [expect.any(String)]])
    put(site, "site/blocks/hero.tsx", "hero of today\n")
    const lines = await terminal(updateSite, site, releases, "")
    expect([lines.length, archives(), left(copy), existsSync(`${copy}-corrections`)]).toEqual([3, [], [], false])
  })

  test("a correction that they make while they look is checked and shown again, and only then they stop pnpm dev", async () => {
    const { site, releases, copy } = withBackend()
    const lines = await terminal(updateSite, site, releases, () => { put(copy, "site/blocks/hero.tsx", "hero corrected\n"); return "y" }, "y", "y")
    expect(lines.filter((line) => !/^(Open|Loading|Starting)/.test(line))).toEqual([started(site), ...CHECKS, RIGHT, COPY_CHANGED, ...CHECKS, RIGHT, STOP, GETS, DONE])
    expect([text(site, "site/blocks/hero.tsx"), existsSync(copy)]).toEqual(["hero corrected\n", false])
  })

  type Step = string | ((copy: string, site: string) => string)
  const hero = (root: string, words: string) => put(root, "site/blocks/hero.tsx", words)
  const correct = (answer: string): Step => (copy) => { hero(copy, "hero corrected\n"); return answer }
  const twice: Step = (copy) => { hero(copy, "A\n"); git(copy, "add", "-A"); hero(copy, "hero corrected\n"); return "y" }
  // Each run of the command with its answers.
  test.each<[string, Step[][], string?]>([
    ["yes", [["y", "y"]], "hero\n"],
    ["yes after a corrected block", [[correct("y"), "y", "y"]]],
    ["no at the look", [["n"], ["y", "y"]], "hero\n"],
    ["no at the look and a corrected block", [[correct("n")], ["y", "y"]]],
    ["no at the last question", [["y", "n"], ["y"]], "hero\n"],
    ["no at the last question and a corrected block", [["y", correct("n")], ["y", "y"]]],
    ["the copy changes while the last question is open", [["y", correct("y"), "y", "y"]]],
    ["a file gets two versions in the copy while the last question is open", [["y", twice], ["y", "y"]]],
    ["the site changes while the last question is open", [["y", (_, site) => { hero(site, "hero corrected\n"); return "y" }, "y", "y", "y"]]],
  ])("an owner who does what the lines say never meets a stopped pnpm dev: %s", async (_, runs, words = "hero corrected\n") => {
    const { site, releases, copy } = withBackend()
    const said: string[] = []
    for (const [index, run] of runs.entries()) {
      if (runs[index - 1]?.includes(twice)) git(copy, "commit", "-q", "--no-gpg-sign", "-m", "A")
      said.push(...await terminal(updateSite, site, releases, ...run.map((step) => (typeof step === "string" ? step : () => step(copy, site)))))
    }
    expect(said.filter((line) => line.includes("could not load your pages"))).toEqual([])
    expect([said.at(-1), text(site, "site/blocks/hero.tsx"), existsSync(copy)]).toEqual([DONE, words, false])
  })

  const TRY = "The preview could not load your pages. Your site must be running for this, and your internet connection must work if your Convex backend is in the cloud.\n\n1. If pnpm dev is not running, start it in another terminal, in the folder of your site, and leave it running.\n2. Come back here and type y to try again, or n to stop.\n\nTry again? [y/N] "
  const ENDED = "The preview could not load your pages. Your site must be running for this, and your internet connection must work if your Convex backend is in the cloud. If pnpm dev is not running, start it in the folder of your site and leave it running. Then run the command again."
  // After which line pnpm dev does not run, the answers, how often they are asked to start it, and how often the copy is checked.
  test.each<[string, RegExp, Step[], number, number, string?]>([
    ["before the command", /^Leave pnpm dev running/, ["y", "y", "y"], 1, 1],
    ["during the checks", /: tests…$/, ["y", "y", "y"], 1, 1],
    ["while the content is copied", /^Loading/, ["y", "y", "y", "y"], 2, 1],
    ["before the second look", /: tests…$/, ["y", correct("y"), "y", "y", "y"], 2, 2, "hero corrected\n"],
    ["after the last question, with a changed copy", /^Leave pnpm dev running/, ["y", "y", correct("y"), "y", "y", "y"], 2, 2, "hero corrected\n"],
  ])("pnpm dev stops %s: the command waits for it, and the owner gets the update in the same run", async (when, line, answers, asked, checked, words = "hero\n") => {
    const { site, releases, copy } = withBackend()
    ends = line
    if (when.startsWith("while")) answers[1] = () => { ends = undefined; dev(true); return "y" }
    const said = await terminal(updateSite, site, releases, ...answers.map((step) => (typeof step === "string" ? step : () => step(copy, site))))
    expect([said.filter((one) => one === TRY).length, said.filter((one) => one.endsWith(": tests…")).length]).toEqual([asked, checked])
    expect([said.at(-1), text(site, "site/blocks/hero.tsx"), existsSync(copy)]).toEqual([DONE, words, false])
  })

  test.each([["a no", "n"], ["an input that ends", ""]])("pnpm dev never runs, then %s: the command ends, nothing private stays, and the checks stay done", async (_, answer) => {
    const { site, releases, copy } = withBackend()
    ends = /./
    expect((await terminal(updateSite, site, releases, "y", "y", answer)).slice(-7)).toEqual([...Array(3).fill(["Loading your pages into the preview…", TRY]).flat(), ENDED])
    expect([left(copy), git(site, "status", "--porcelain"), readdirSync(join(site, ".git"), { recursive: true }).filter((name) => /content\.zip$/.test(String(name)))]).toEqual([[], "", []])
    ends = undefined
    dev(true)
    expect((await terminal(updateSite, site, releases, "y", "y")).filter((line) => line.startsWith("Checking"))).toEqual([])
  })

  test("their backend is in the cloud, and the connection drops while pnpm dev runs: a yes after it is back goes on", async () => {
    const { site, releases } = withBackend({ red: "export" })
    // Nothing that they start or stop here changes the connection.
    dev = () => {}
    const said = await terminal(updateSite, site, releases, () => { convexIn(bin); return "y" }, "y", "y")
    expect([said.filter((line) => line === TRY).length, said.at(-1)]).toEqual([1, DONE])
  })

  test("another program takes the port while the copy starts: the copy opens on the next one, and never shows the other program", async () => {
    const other = folder({ "other.mjs": 'import { createServer } from "node:http"\nconst server = createServer((_, answer) => answer.end("another program"))\nserver.listen(Number(process.argv[2]), "127.0.0.1", () => process.send("on"))\nprocess.on("message", () => process.exit())\nsetTimeout(() => process.exit(), 20_000)\n' })
    // The first start loses the port to it, a moment after the command has found the port free.
    const [files, http, ...body] = START.trim().split("\n")
    const start = `${files}\n${http}\nimport { fork } from "node:child_process"\nimport { writeFileSync } from "node:fs"
const run = () => {\n${body.join("\n")}\n}
const once = ${JSON.stringify(join(other, "once"))}
if (existsSync(once)) run()
else {
  const taken = new URL(readFileSync(".env.local", "utf8").split("NEXT_PUBLIC_SITE_URL=")[1]!.trim()).port
  writeFileSync(once, taken)
  const child = fork(${JSON.stringify(join(other, "other.mjs"))}, [taken], { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: [] })
  child.once("message", () => { child.disconnect(); child.unref(); run() })
}
`
    const { site, releases, copy } = withBackend({}, start)
    let seen = ""
    const lines = await terminal(updateSite, site, releases, async () => { seen = await (await fetch(ORIGIN.exec(text(copy, ".env.local"))![0])).text(); return "" })
    const [opened] = lines.filter((line) => line.startsWith("Open")).map((line) => Number(/:(\d+) and look/.exec(line)![1]))
    expect([seen, opened]).toEqual(["words of the owner", expect.any(Number)])
    expect(opened).toBeGreaterThan(Number(text(other, "once")))
    expect(lines.at(-1)).toBe(refused(site))
  })

  test("a site whose .env.local names a live backend is told so, and is not asked to start pnpm dev", async () => {
    const { site, releases } = withBackend()
    put(site, ".env.local", "CONVEX_DEPLOYMENT=prod:shop-1\n")
    expect((await terminal(updateSite, site, releases)).at(-1)).toMatch(/^CONVEX_DEPLOYMENT in \.env\.local of your site names no development backend, /)
  })

  test("what Convex makes again for the functions of the site belongs to the update", async () => {
    const { site, releases } = withBackend({ generated: "api with the functions of the site\n" })
    expect((await terminal(updateSite, site, releases, "y", "y")).filter((line) => line === RIGHT)).toHaveLength(1)
    expect(text(site, "convex/_generated/api.d.ts")).toBe("api with the functions of the site\n")
  })

  test("when the copy cannot start, one sentence says why, and nothing keeps running", async () => {
    const { site, releases, copy, log } = withBackend({ red: "export" })
    dev = () => {}
    const last = async (...answers: string[]) => (await terminal(updateSite, site, releases, ...answers)).at(-1)
    expect(await last("n")).toBe(ENDED)
    convexIn(bin, { red: "dev" })
    expect(await last()).toBe(`The preview did not start: Error: dev is red If this names a file that you made or changed, correct that file in ${copy}. Then run the command again. To give the update up, run pnpm site:update drop.`)
    convexIn(bin, { red: "replace-all" })
    expect(await last()).toBe(`Your pages do not fit into the update, so it is not installed. If a field of yours is named here, correct its block or content type in ${copy}, then run the command again. If not, run pnpm site:update drop to give the update up. Convex says: Error: replace-all is red`)
    convexIn(bin, { red: "webhookEndpoints" })
    expect(await last()).toBe("The preview did not start, because the webhooks of your site could not be taken out of it. Run the command again. Convex says: Error: webhookEndpoints is red")
    expect([log().at(-1), left(copy)]).toEqual(["shop-update-0.2.0: stopped", []])
    // The owner tried the copy with a backend of their own: it is theirs.
    put(copy, ".env.local", "CONVEX_DEPLOYMENT=dev:try\n")
    expect(await last()).toBe(`${copy} has a backend that you made there. Take .env.local and .convex out of it, then run the command again.`)
    expect(text(copy, ".env.local")).toBe("CONVEX_DEPLOYMENT=dev:try\n")
  })
})
