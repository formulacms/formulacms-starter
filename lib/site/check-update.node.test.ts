import { existsSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { checkUpdate } from "./check-update"
import { compareRelease } from "./compare-release"
import { openUpdate } from "./update-folder"
import { parseUpdateRecord } from "./update-record"
import { NEXT, OLD_LOCK, PACKAGE, commit, everything, folder, git, json, lockOf, lockedReleases, newSite, pnpmFolder, put, removeFolders, repository, text, withPackages } from "./update-sites.testFixtures"

// Every test here starts git and pnpm. The slowest that passed in 53 full checks on a busy server took 19 s (2027-01-02); the limit is three times that.
vi.setConfig({ testTimeout: 60_000 })

const UPDATE = ".formulacms/update.json"
const BRANCH = "formulacms-update-0.2.0"
let bin: string
const tool = (does: { red?: Record<string, string>; stubborn?: string[] }) => put(bin, "tool.json", json(does))
const ran = () => { const lines = existsSync(join(bin, "log")) ? text(bin, "log").trim().split("\n") : []; rmSync(join(bin, "log"), { force: true }); return lines }
beforeEach(() => {
  bin = pnpmFolder()
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`)
})
afterEach(() => { vi.unstubAllEnvs(); removeFolders() })

/** The site of an owner with a package of their own at an older version, and one that the new release adds too. */
function shop(change: (site: string) => void = () => {}) {
  const { old, next } = lockedReleases()
  const site = join(folder({}), "shop")
  renameSync(newSite(old), site)
  put(site, "package.json", json(withPackages({ ...PACKAGE, name: "corner-shop" }, { form: "^1.0.0", nanoid: "^6.0.2", "is-odd": "^3.0.0" })))
  put(site, "pnpm-lock.yaml", lockOf({ ...OLD_LOCK, nanoid: ["^6.0.2", "6.0.2"], "is-odd": ["^3.0.0", "3.0.0"] }))
  put(site, "proxy.ts", "proxy of the owner\n")
  change(site)
  repository(site)
  const update = openUpdate(site, { oldRelease: old.root, newRelease: next.root, comparison: compareRelease(site, old.root, next.root) })
  if (!update.opened) throw new Error(update.reason)
  return { site, work: update.folder }
}
/** The owner takes our proxy.ts, or both changes of it, and keeps the own version of nanoid. */
function solve(work: string, proxy = NEXT["proxy.ts"]!) {
  put(work, "proxy.ts", proxy)
  put(work, UPDATE, json({ ...parseUpdateRecord(text(work, UPDATE)), open: [], look: [] }))
  commit(work, "solved")
}
const locked = (site: string) => Object.fromEntries([...git(site, "show", `${BRANCH}:pnpm-lock.yaml`).matchAll(/'(.+)':\n +specifier: .+\n +version: (.+)/g)].map(([, name, version]) => [name, version]))
const LOCK_ONLY = "install --lockfile-only --no-frozen-lockfile"
const CHECKS = ["check:factories", "check:blocks:coverage", "check:tokens", "lint --quiet", "typecheck", "test:update"]

test("the first run stops on the open points; after weeks the tools make the lock file and the generated files, and the checks go through", () => {
  const { site, work } = shop()
  const before = everything(site)
  expect(checkUpdate(site)).toMatchObject({ ready: false, red: null, update: { next: "open points" } })
  expect(ran()).toEqual([])
  solve(work)
  for (const name of ["CONVEX_DEPLOY_KEY", "NEXT_PUBLIC_CONVEX_URL", "VERCEL_TOKEN", "SHOP_TOKEN"]) vi.stubEnv(name, "x")

  expect(checkUpdate(site)).toMatchObject({ ready: true, red: null, update: { next: "look of the owner", changed: [], commits: [git(site, "rev-parse", `${BRANCH}~1`).trim()] } })
  // Our packages have the version of the release, those of the owner the one of their lock file. No command sees the live site.
  expect(ran()).toEqual([LOCK_ONLY, "update --lockfile-only --no-save form@1.2.0", "install --frozen-lockfile", "list:sync", ...CHECKS].map((command) => `${command} | SHOP_TOKEN`))
  expect(locked(site)).toEqual({ next: "2.0.0", react: "2.0.0", zod: "1.0.0", sharp: "1.0.0", form: "1.2.0", nanoid: "6.0.2", "is-odd": "3.0.0" })
  expect(git(site, "show", `${BRANCH}:app/list.generated.ts`)).toBe("list 2\nblocks of the site\n")
  expect([git(work, "status", "--porcelain"), everything(site)]).toEqual(["", before])

  // Nothing has changed: only the packages are put in place again.
  expect(checkUpdate(site).ready).toBe(true)
  expect(ran()).toEqual(["install --frozen-lockfile | SHOP_TOKEN"])
  // What the tools committed is no work of the owner.
  expect(openUpdate(site)).toMatchObject({ commits: [git(site, "rev-parse", `${BRANCH}~1`).trim()] })
})

test("a site without a lock file gets one: our packages have the version of the release, and a stop without a connection does not hold it up", () => {
  const { site, work } = shop((root) => rmSync(join(root, "pnpm-lock.yaml")))
  solve(work)
  tool({ red: { "install --frozen-lockfile": "ERR_PNPM_META_FETCH_FAIL  ENOTFOUND registry.npmjs.org\n" } })
  expect(checkUpdate(site)).toMatchObject({ ready: false, red: { check: "lock file", line: "ERR_PNPM_META_FETCH_FAIL  ENOTFOUND registry.npmjs.org" } })
  // It starts from the lock file of the release: nothing of ours has to go back from a newer version.
  expect(ran().map((line) => line.split(" |")[0])).toEqual([LOCK_ONLY, "install --frozen-lockfile"])
  tool({})
  expect(checkUpdate(site)).toMatchObject({ ready: true, red: null, update: { changed: [], hidden: [] } })
  expect(locked(site)).toEqual({ next: "2.0.0", react: "2.0.0", zod: "1.0.0", sharp: "1.0.0", form: "1.2.0(react@2.0.0)", nanoid: "6.1.0", "is-odd": "3.0.1" })
})

// The whole answer of a real run of check:factories with a type at /setup; only the name of the type is another one.
const RESERVED_WORD = `$ tsx scripts/check-factories-source.ts
The content-type and block definitions have problems:
Definition check found 1 problem:
- Content type "event": reserved-path-prefix — formulacms uses the URL prefix "setup" itself, so visitors cannot open an entry there; use a different prefix. Taken words: admin, setup, sign-in, api, recover, auth, block-sim, en, fr, es, it, pt, pt-br, nl, sv, pl, ru, tr, hi, zh, ja, ko.
Each line names the type, the field and the rule. To fix it:
  1. Fix the descriptor in convex/lib/contentTypes/ or convex/lib/blocks/, or remove the extra manifest row.
  2. Run pnpm check:factories again.

1 of 8 factory checks failed: Content-type and block definitions.
[ELIFECYCLE] Command failed with exit code 1.
`

test("a red check names itself, the file and the first error, and goes on from there once the owner has repaired it", () => {
  const { site, work } = shop()
  solve(work)
  const reds: [string, string, string, string, null?][] = [
    // Below the headings stands what the owner has to do.
    ["factories", "check:factories", RESERVED_WORD, RESERVED_WORD.split("\n")[3]!.slice(2), null],
    ["lint", "lint --quiet", "[ELIFECYCLE] Command failed.\nFATAL ERROR: heap out of memory\n", "FATAL ERROR: heap out of memory", null],
    ["lint", "lint --quiet", `${work}/lib/a.ts\n  3:1  error  Unexpected any  no-any\n\n✖ 1 problem (1 error, 0 warnings)\n`, "3:1  error  Unexpected any  no-any"],
    ["type check", "typecheck", "lib/a.ts(3,1): error TS2322: Type 'x'.\nlib/b.ts(1,1): error TS1: Other.\n", "lib/a.ts(3,1): error TS2322: Type 'x'."],
    ["tests", "test:update", "FATAL ERROR: heap out of memory\n", "FATAL ERROR: heap out of memory", null],
  ]
  for (const [check, command, output, line, file = "lib/a.ts"] of reds) {
    tool({ red: { [command]: output } })
    expect(checkUpdate(site)).toMatchObject({ ready: false, red: { check, command: `pnpm ${command}`, file, line }, update: { opened: true, next: check, changed: [] } })
  }
  ran()
  tool({})
  expect(checkUpdate(site).ready).toBe(true)
  expect(ran().map((line) => line.split(" |")[0])).toEqual(["install --frozen-lockfile", "test:update"])
  // Another commit: everything counts for exactly these files, so all is done again.
  put(work, "lib/a.ts", "a mine\n")
  commit(work, "a of the owner")
  expect(checkUpdate(site).ready).toBe(true)
  expect(ran()).toHaveLength(9)
  // Six runs of the update check in one test: 3 s alone, 32 s measured beside a full CI run (2026-12-30).
}, 90_000)

// What the checks of a real site print, copied as it is.
const FACTORIES = `[ELIFECYCLE] Command failed with exit code 1.

$ tsx scripts/check-factories.ts
Warning: your site/ folder has one thing to look at. They do not stop the build.
  - These files under site/ are not committed to Git: site/content-types/event/descriptor.ts
The content-type and block definitions have problems:
Definition check found 1 problem:
- Block "hero", field "primary.eyebrowLinkLabel": shown-with — "eyebrowUrl" is not a sibling field in the same group; name another field of that group.
Content type "event", field "pathPrefix": validator-parity — descriptor pathPrefix does not match manifest.
Each line names the type, the field and the rule. To fix it:
  1. Fix the descriptor in site/content-types/ or site/blocks/, or remove the extra manifest row.
  2. Run pnpm check:factories again.

1 of 7 factory checks failed: Content-type and block definitions.
`
const COVERAGE = `[ELIFECYCLE] Command failed with exit code 1.

$ tsx scripts/check-block-coverage.ts
Block field coverage: 3 presentations, 2 passed, 0 legacy, 1 unverified, 0 failed.
  contact-form/default: passed, 2 fields covered.
Block field coverage unverified: site/blocks/hero.tsx (block hero, presentation default) could not render.
  Rich-text fields require a contract or legacy profile
  Fix the error, then run pnpm build again.
  rich-text/default: passed, 2 fields covered.
`
const REFUSED = "Build refused: your site/ folder has a problem that would break the site.\n  - site/blocks/hero.tsx imports lib/a.ts, which can change in an update.\nFix it, then run pnpm check:factories again.\n"
const TOKENS = "✓ admin surface clean\n\n✗ Token-boundary violations on public surface (1):\n  site/blocks/hero.tsx:4  text-red-500  (banned: /text-red/)\n"
test.each([
  ["factories", "check:factories", FACTORIES, 'Block "hero", field "primary.eyebrowLinkLabel": shown-with — "eyebrowUrl" is not a sibling field in the same group; name another field of that group.', null],
  ["factories", "check:factories", REFUSED, "site/blocks/hero.tsx imports lib/a.ts, which can change in an update.", "site/blocks/hero.tsx"],
  ["block coverage", "check:blocks:coverage", COVERAGE, "Block field coverage unverified: site/blocks/hero.tsx (block hero, presentation default) could not render. Rich-text fields require a contract or legacy profile", "site/blocks/hero.tsx"],
  ["tokens", "check:tokens", TOKENS, "site/blocks/hero.tsx:4  text-red-500  (banned: /text-red/)", "site/blocks/hero.tsx"],
])("the check %s names the first problem and not the words above it, and what to do stays in a file (%s)", (check, command, output, line, file) => {
  const { site, work } = shop()
  solve(work)
  tool({ red: { [command]: output } })
  const log = join(realpathSync(site), ".git/formulacms/check.log")
  expect(checkUpdate(site).red).toEqual({ check, command: `pnpm ${command}`, file, line, log })
  expect(readFileSync(log, "utf8")).toContain(output)
})

test("a package that does not get the version of the release is solved by the owner in package.json", () => {
  const { site, work } = shop()
  solve(work)
  tool({ stubborn: ["form"] })
  expect(checkUpdate(site)).toMatchObject({ ready: false, red: { check: "lock file", file: "package.json", line: "form is 1.0.0 here and 1.2.0 in the new release" }, update: { changed: [] } })
  expect(git(work, "status", "--porcelain")).toBe("")
  const own = JSON.parse(readFileSync(join(work, "package.json"), "utf8")) as typeof PACKAGE
  put(work, "package.json", json(withPackages(own, { form: "1.0.0" })))
  commit(work, "form stays")
  expect(checkUpdate(site).ready).toBe(true)
  expect(locked(site).form).toBe("1.0.0")
})

test("a stop while the tools write does not hold up the next run, and a file of the owner does", () => {
  const { site, work } = shop()
  solve(work)
  put(work, "pnpm-lock.yaml", "half")
  put(work, "app/list.generated.ts", "half")
  put(work, "lib/a.ts", "a mine\n")
  expect(checkUpdate(site)).toMatchObject({ ready: false, red: null, update: { changed: ["app/list.generated.ts", "lib/a.ts", "pnpm-lock.yaml"] } })
  expect(ran()).toEqual([])
  put(work, "lib/a.ts", "a 2\n")
  expect(checkUpdate(site).ready).toBe(true)
  expect(locked(site)["is-odd"]).toBe("3.0.0")
})

test("a stop after the lock file is noted, but not yet the generated files, does not hold up the next run", () => {
  const { site, work } = shop()
  solve(work)
  checkUpdate(site)
  const notes = JSON.parse(text(site, ".git/formulacms/update.json")) as { steps: { name: string }[] }
  put(site, ".git/formulacms/update.json", json({ ...notes, steps: notes.steps.slice(0, 1) }))
  expect(openUpdate(site)).toMatchObject({ next: "generated files" })
  expect(checkUpdate(site)).toMatchObject({ ready: true, red: null, update: { next: "look of the owner", changed: [] } })
})

const testsOf = () => ran().map((line) => line.split(" |")[0]!).filter((command) => command.startsWith("test:"))
test.each([
  ["nothing of formulacms, but a block, a file and a package of their own", (work: string) => { put(work, "site/blocks/offer/descriptor.ts", "offer\n"); put(work, "convex/bookings.ts", "bookings\n") }, null],
  ["files of formulacms that hold no code", (work: string) => { for (const path of ["README.md", ".gitignore", "public/hero.png"]) put(work, path, `${text(work, path)}mine\n`) }, null],
  ["a file of formulacms", (work: string) => put(work, "lib/a.ts", "a mine\n"), "lib/a.ts"],
  ["a file of formulacms, which they deleted", (work: string) => rmSync(join(work, "lib/a.ts")), "lib/a.ts"],
  ["the list of the release, so nobody knows", (work: string) => put(work, "site/.formulacms/first-copies.json", "{"), "unknown"],
])("the owner changed %s", (_, change, why) => {
  const { site, work } = shop()
  solve(work)
  change(work)
  commit(work, "of the owner")
  const said: string[] = []
  expect(checkUpdate(site, (line) => said.push(line)).ready).toBe(true)
  expect(testsOf()).toEqual([why ? "test:run" : "test:update"])
  const last = why === "unknown" ? "It is not clear which files of formulacms you changed" : `You changed or deleted files of formulacms: ${why}`
  expect(said.slice(-2)).toEqual(why ? ["Checking the copy: tests…", `${last}. So all tests run. This can take 10 minutes or more.`] : ["Checking the copy: type check…", "Checking the copy: tests…"])
  // A correction in the preview: the same rule again, for the files as they are now.
  put(work, "site/blocks/hero.tsx", "hero corrected\n")
  commit(work, "corrected in the preview")
  expect(checkUpdate(site).ready).toBe(true)
  expect(testsOf()).toEqual([why ? "test:run" : "test:update"])
  if (why) return
  put(work, "lib/a.ts", "a mine\n")
  commit(work, "corrected in the preview")
  expect(checkUpdate(site).ready).toBe(true)
  expect(testsOf()).toEqual(["test:run"])
})

const RED = "stderr | lib/b.ts > logs\nError: expected in this test\n\n FAIL  |node| lib/a.test.ts > adds\n FAIL  |node| lib/a.test.ts > adds more\nAssertionError: 1 is not 2\n"
const ALONE = "test:run lib/a.test.ts --no-file-parallelism"
test("a red test file runs once more, alone: green then, the update goes on and says so", () => {
  const { site, work } = shop()
  solve(work)
  put(work, "lib/a.test.ts", "a test\n")
  commit(work, "a test")
  tool({ red: { "test:update": RED } })
  const said: string[] = []
  expect(checkUpdate(site, (line) => said.push(line))).toMatchObject({ ready: true, red: null })
  expect(testsOf()).toEqual(["test:update", ALONE])
  expect(said.at(-1)).toBe("A test failed in lib/a.test.ts and passed when it ran again alone. The update goes on.")
})

test("a test file that is red twice stops the update with the reason, and the output stays in a file", () => {
  const { site, work } = shop()
  solve(work)
  put(work, "lib/a.test.ts", "a test\n")
  commit(work, "a test")
  tool({ red: { "test:update": RED, [ALONE]: RED.replace("1 is not 2", "3 is not 4") } })
  const log = join(realpathSync(site), ".git/formulacms/tests.log")
  expect(checkUpdate(site)).toMatchObject({ ready: false, red: { check: "tests", command: `pnpm ${ALONE}`, file: "lib/a.test.ts", line: "FAIL  |node| lib/a.test.ts > adds AssertionError: 3 is not 4", log }, update: { next: "tests" } })
  expect(testsOf()).toEqual(["test:update", ALONE])
  expect(readFileSync(log, "utf8")).toMatch(/1 is not 2[\s\S]*3 is not 4/)
})
