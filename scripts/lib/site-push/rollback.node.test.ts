import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { buildPushPages } from "../../site-push-build"
import { failureLine } from "./block-uses"
import { backupOf, livePage } from "./block-uses.fixture"
import { type CommandOptions, type CommandResult, type CommandRunner } from "./process"
import { pushSite } from "./push"
import { restoreSite } from "./restore"
import { chooseVersion, parseRollbackArgs, rollbackSite } from "./rollback"
import { PushStore, RESTORE_PENDING, type PushRecord } from "./store"
import type { BackupTables } from "./zip"

const repo = process.cwd()
const backend = { deploymentName: "test-site", url: "https://test-site.convex.cloud" }
const monday = "a".repeat(40), tuesday = "b".repeat(40), wednesday = "c".repeat(40)
/** The block of the earlier code. It uses "@/" as the blocks of a site do. */
const earlierBlocks = `import { group, select, text } from "@/convex/lib/blocks/primitives"
const defs = { "price-list": { primary: group({ title: text(), caption: text(), width: select({ options: ["narrow", "normal"], default: "normal" }) }) } }
export const readBlockDefinition = (type) => defs[type]
`

let fixture: string, root: string, home: string, store: PushStore
let calls: { command: string; args: string[]; options: CommandOptions }[]
let lines: string[], questions: string[], answer: string
let results: Record<string, Partial<CommandResult>>
let tables: BackupTables

const runner: CommandRunner = async (command, args, options) => {
  calls.push({ command, args, options })
  const step = args.join(" ")
  const failure = Object.entries(results).find(([start]) => step.startsWith(start))?.[1]
  if (failure) return { code: 1, stdout: "PRIVATE provider output", ...failure }
  if (command === "git") {
    if (args[0] === "status") return { code: 0, stdout: " M site/blocks/price-list/renderer.tsx" }
    if (args[0] === "log") return { code: 0, stdout: args[3] === monday ? "Add opening hours" : "Wider price list" }
    if (args[0] === "show") return { code: 0, stdout: JSON.stringify([{ type: "price-list" }]) }
    if (step.startsWith("worktree add")) {
      await mkdir(join(args[3], "convex/lib/blocks"), { recursive: true })
      await writeFile(join(args[3], "convex/lib/blocks/index.ts"), earlierBlocks)
      await writeFile(join(args[3], "tsconfig.json"), JSON.stringify({ compilerOptions: { paths: { "@/*": [`${repo}/*`] } } }))
    }
    if (step.startsWith("worktree remove")) await rm(args[3], { recursive: true, force: true })
    return { code: 0, stdout: "" }
  }
  if (step.startsWith("exec convex function-spec")) return { code: 0, stdout: JSON.stringify({ url: backend.url, functions: [] }) }
  if (step.startsWith("exec convex export")) await writeFile(args[args.indexOf("--path") + 1], "fixture backup", { mode: 0o600 })
  return { code: 0, stdout: command === "vercel" ? "https://earlier.vercel.app\n" : "" }
}
const rollback = (number?: number) => rollbackSite({
  root, home, env: { NODE_ENV: "test" }, runner, number, readZip: async () => tables,
  print: (line) => lines.push(line), confirm: async (question) => { questions.push(question); return answer },
})
const refusal = (number?: number) => rollback(number).then(() => "", (error: unknown) => failureLine("Rollback", error))
/** One deployment of a commit. No file is made for its backup: it expired. */
const seed = (commitSha: string, more: Partial<PushRecord> = {}) => store.append({
  kind: "push", utcTime: "2026-12-04T19:00:00.000Z", commitSha, backend, vercelProjectId: "prj_fixture", backupPath: store.newBackupPath(),
  deploymentUrl: "https://live.vercel.app", steps: { backend: "passed", pages: "passed" }, ...more,
})
const changes = () => calls.filter(({ args }) => ["deploy:backend", "deploy"].includes(args[0]) || args.includes("run") || args.includes("import"))
const prices = (primary: Record<string, unknown>) => {
  const page = livePage("prices", "en", "Prices", ["price-list"])
  page.pageLocaleDrafts = [{ pageId: "prices", locale: "en", content: { blocks: [{ id: "1", type: "price-list", enabled: true, primary }] } }]
  return page
}
/** Nothing went online, no version was used, and the export and the checkout are gone. */
const expectUntouched = async (versions: number) => {
  expect(await store.readRecords()).toHaveLength(versions)
  expect(await readdir(store.backupsPath)).toEqual([])
  expect(await readdir(join(store.directory, "work")).catch(() => [])).toEqual([])
}

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(homedir(), ".formulacms-rollback-test-")))
  root = join(fixture, "app"); home = join(fixture, "home")
  await mkdir(join(root, ".formulacms"), { recursive: true }); await mkdir(join(root, ".vercel")); await mkdir(home)
  await writeFile(join(root, ".formulacms/place.json"), '{"format":1,"place":"child"}')
  await writeFile(join(root, ".vercel/project.json"), '{"projectId":"prj_fixture","orgId":"org_fixture"}')
  store = await PushStore.create({ root, home, backend, vercelProjectId: "prj_fixture" })
  calls = []; lines = []; questions = []; answer = "y"; results = {}; tables = new Map()
})
afterEach(() => rm(fixture, { recursive: true, force: true }))

describe("site:rollback", () => {
  test("puts the earlier code online from its own checkout; the folder with unsaved changes and the content stay", async () => {
    await seed(monday); await seed(tuesday)
    const result = await rollback()
    expect(result).toMatchObject({ number: 3, kind: "push", rollbackOf: 1, commitSha: monday, steps: { backup: "passed", backend: "passed", pages: "passed" } })
    expect(await readFile(result!.backupPath, "utf8")).toBe("fixture backup")
    const [build, pages, ...rest] = changes()
    // No import and no `convex run`: the words of removed fields are not deleted a second time.
    expect(rest).toEqual([])
    expect(build.args).toEqual(["deploy:backend", "-y", "--cmd", 'pnpm exec tsx "$FORMULACMS_ROLLBACK_ROOT/scripts/site-push-build.ts"', "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL"])
    expect(pages.args).toEqual(["deploy", "--prebuilt", "--prod"])
    for (const { options } of [build, pages]) expect(options.cwd).toContain(join(store.directory, "work", "rollback-"))
    expect(build.options.env).toMatchObject({ FORMULACMS_PUSH_BUILD: "strict", FORMULACMS_PUSH_BACKEND_URL: backend.url, FORMULACMS_ROLLBACK_ROOT: root })
    // In the folder of the owner Git only reads, or makes and removes the checkout.
    expect(calls.filter(({ command, options }) => command === "git" && options.cwd === root).map(({ args }) => args.slice(0, 2).join(" ").replace(/ .{40}.*/, "")))
      .toEqual(["log -1", "log -1", "ls-tree --name-only", "show", "worktree add", "worktree remove"])
    expect(await readdir(join(store.directory, "work"))).toEqual([])
    expect(lines.join("\n")).toMatch(/Online now: version of .+ \(number 2\), "Wider price list"\.\nGo back to the code of .+ \(number 1\), "Add opening hours"\? Today's pages, messages and bookings stay\. Your folder and Git branch stay as they are\./)
    expect(lines.slice(-3)).toEqual([
      expect.stringMatching(/^Your earlier code is online: https:\/\/earlier\.vercel\.app\. This is the version of .+ \(number 3\)\.$/),
      "The next pnpm site:prod will put the code in your folder online again. Correct the block in your folder first, or the mistake comes back.",
      "To return to the code from before this rollback, run pnpm site:rollback 2.",
    ])
  })

  test("the pages of the checkout do not get the development values of the owner's folder", async () => {
    const checkout = join(fixture, "checkout")
    await mkdir(join(checkout, ".vercel"), { recursive: true })
    await writeFile(join(root, ".env.local"), "NEXT_PUBLIC_SITE_URL=http://localhost:3000\nONLY_HERE=yes\n")
    await writeFile(join(checkout, ".vercel/.env.production.local"), "NEXT_PUBLIC_SITE_URL=https://site.example\n")
    let built: NodeJS.ProcessEnv = { NODE_ENV: "test" }
    await buildPushPages(checkout, { NODE_ENV: "test", FORMULACMS_ROLLBACK_ROOT: root, NEXT_PUBLIC_SITE_URL: "http://localhost:3000", ONLY_HERE: "yes",
      NEXT_PUBLIC_CONVEX_URL: backend.url, FORMULACMS_PUSH_BACKEND_URL: backend.url },
      async (command, _args, options) => { if (command === "vercel") built = options.env; return { code: 0, stdout: "" } })
    expect(built).not.toHaveProperty("NEXT_PUBLIC_SITE_URL")
    expect(built.ONLY_HERE).toBe("")
  })

  test("a number goes to that version, also when its backup is gone", async () => {
    await seed(monday); await seed(tuesday); await seed(wednesday)
    expect(await rollback(1)).toMatchObject({ commitSha: monday, rollbackOf: 1 })
    expect(() => parseRollbackArgs(["0"])).toThrow("Usage: pnpm site:rollback [<number of a version>]")
  })

  test("the same commit twice, or a version whose pages failed, is not the earlier code", async () => {
    await seed(monday); await seed(tuesday, { steps: { backend: "passed", pages: "failed" } }); await seed(wednesday); await seed(wednesday)
    expect(await rollback()).toMatchObject({ commitSha: monday })
  })

  test("no earlier version with other code, an unknown number and the code that is online stop before the backup", async () => {
    await seed(monday); await seed(monday)
    expect(await refusal()).toBe("There is no earlier version with other code to go back to.")
    expect(await refusal(9)).toBe("There is no version with the number 9 that was online.")
    expect(await refusal(1)).toMatch(/^The code of the version of .+ \(number 1\) is online already\.$/)
    expect(calls.some(({ args }) => args.includes("export"))).toBe(false)
  })

  test("a version whose code is not in Git stops before the backup", async () => {
    await seed(monday); await seed(tuesday)
    results = { [`log -1 --format=%s ${monday}`]: {} }
    expect(await refusal()).toMatch(/^The code of the version of .+ \(number 1\) is not in the Git history of this folder\. The live site was not changed\.$/)
    expect(calls.some(({ args }) => args.includes("export"))).toBe(false)
  })

  test("after a rollback it asks for a number, and names the way further back and the way to the newer code", async () => {
    await seed(monday); await seed(tuesday); await seed(wednesday); await seed(tuesday, { rollbackOf: 2 })
    expect((await refusal()).split("\n")).toEqual([
      expect.stringMatching(/^Earlier code is online already: the version of .+ \(number 4\)\. Give a number\.$/),
      expect.stringMatching(/^To go further back, run pnpm site:rollback 1 \(version of .+\)\.$/),
      expect.stringMatching(/^To return to the newer code, run pnpm site:rollback 3 \(version of .+\)\.$/),
    ])
    expect(await rollback(3)).toMatchObject({ commitSha: wednesday })
  })

  test("after a data restore it does not go forward to the code that the owner left", async () => {
    await seed(monday); await seed(tuesday); await seed(monday, { kind: "restore" })
    expect(await refusal()).toContain("To return to the newer code, run pnpm site:rollback 2 ")
  })

  test("any answer but yes changes nothing", async () => {
    await seed(monday); await seed(tuesday); answer = ""
    expect(await rollback()).toBeUndefined()
    expect(questions).toEqual(["Continue? [y/N] "])
    expect(lines.at(-2)).toBe("Do not change pages until this is finished.")
    expect(lines.at(-1)).toBe("Nothing was changed.")
    expect(changes()).toEqual([])
    await expectUntouched(2)
  })

  test("before the question: the newer words that will not show, and the deleted words that do not come back", async () => {
    await seed(monday); await seed(tuesday); answer = "n"
    tables = backupOf(prices({ title: "Bread", note: "Fresh" }), { cmsRemovedFields: [{ id: "1", block: "price-list", path: "primary.caption", done: true }] })
    await rollback()
    expect(lines).toContain('The earlier code has no field "Note" of the block "Price List". Its words will not show on 1 page: Prices (English). They are not deleted.')
    expect(lines).toContain('The field "Caption" of the block "Price List" comes back empty. Its words were deleted, and earlier code cannot bring them back.')
    expect(lines.join("\n")).not.toContain("removed-fields.json")
  })

  test.each([
    { content: "a block that it does not have", page: () => livePage("home", "en", "Home", ["opening-hours"]), says: 'That code has no block "Opening Hours", but 1 page uses this block: Home (English).' },
    { content: "a field of another type", page: () => prices({ title: 12 }), says: 'In that code, the field "Title" of the block "Price List" has another type, but there are words on 1 page: Prices (English).' },
    { content: "a choice that it does not have", page: () => prices({ width: "wide" }), says: 'In that code, the field "Width" of the block "Price List" has no choice "wide", but it is chosen on 1 page: Prices (English).' },
  ])("pages with $content stop it before the question, and the page is named", async ({ page, says }) => {
    await seed(monday); await seed(tuesday); tables = backupOf(page())
    expect(await refusal()).toBe(`The earlier code was not put online. ${says} The live site was not changed. Go back to another version with its number, or correct the code in your folder and run pnpm site:prod.`)
    expect(questions).toEqual([]); expect(changes()).toEqual([])
    await expectUntouched(2)
  })

  test.each([
    { fault: "own data that does not fit", result: { misfit: "bookings" }, says: `Today's data in the table "bookings" does not fit that code.` },
    { fault: "a block with an error", result: { faults: ['The block "price-list" is not shown, because it has an error.'] }, says: 'Its pages have an error.\nThe block "price-list" is not shown' },
    { fault: "a failed page build", result: {}, says: "Its pages could not be built, or the backend refused it (exit 1)." },
  ])("$fault: no pages go online, and the backup stays", async ({ result, says }) => {
    await seed(monday); await seed(tuesday); results = { "deploy:backend": result }
    const said = await refusal()
    expect(said).toContain(says); expect(said).toContain("The live site was not changed."); expect(said).not.toContain("PRIVATE")
    expect(changes()).toHaveLength(1)
    const last = (await store.readRecords()).at(-1)!
    expect(last.steps).toEqual({ backup: "passed", backend: "failed", pages: "not_run" })
    expect(await readFile(last.backupPath, "utf8")).toBe("fixture backup")
  })

  test("no answer from the page host: the message says so, and the next run asks for a number", async () => {
    await seed(monday); await seed(tuesday); results = { "deploy --prebuilt": {} }
    expect(await refusal()).toBe("The backend of your site has the earlier code. It is not known which version of the pages is online. Page deployment failed (exit 1). Run pnpm site:rollback 1 again.")
    results = {}
    expect(await refusal()).toContain("To try the last command again, run pnpm site:rollback 1.")
    expect(await rollback(1)).toMatchObject({ rollbackOf: 1, commitSha: monday, steps: { pages: "passed" } })
    expect(lines.join("\n")).toMatch(/It is not known which version is online\. The last command did not finish: version of .+ \(number 3\), "Add opening hours"\./)
  })

  test("the connection is lost after the backend update began: no version is called online, and each way out works", async () => {
    await seed(monday); await seed(tuesday); await seed(wednesday); results = { "deploy:backend": { unsure: true } }
    const said = await refusal(1)
    expect(said).toBe("It is not known which version of your site is online. The update of the backend began, but its end was not confirmed. Run pnpm site:rollback 1 again.")
    expect(changes()).toHaveLength(1)
    // The list calls no version online: the same one again, and also the code from before.
    results = {}
    const records = await store.readRecords()
    expect(() => chooseVersion(records)).toThrow("The last confirmed version is number 3. To put that version online again, run pnpm site:rollback 3.")
    expect(chooseVersion(records, 3).chosen.commitSha).toBe(wednesday)
    expect(await rollback(1)).toMatchObject({ rollbackOf: 1, steps: { backend: "passed", pages: "passed" } })
  })

  test.each([{ result: {} }, { result: { misfit: "bookings" } }, { result: { unsure: true as const } }])(
    "a rollback that ends with $result keeps the last backup that site:restore can use, also when only one is kept", async ({ result }) => {
      await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":1}')
      await seed(monday); await seed(tuesday)
      const last = (await store.readRecords()).at(-1)!
      await writeFile(last.backupPath, "last good backup", { mode: 0o600 })
      results = { "deploy:backend": result }
      await refusal()
      expect(await readFile(last.backupPath, "utf8")).toBe("last good backup")
      // A rollback that went well has a backup of its own that can be restored.
      results = {}
      const done = await rollback(1)
      expect(await readdir(store.backupsPath)).toEqual([done!.backupPath.split("/").at(-1)])
    })

  test.each([
    { block: "cannot be read", source: "export const half = {" },
    { block: "throws", source: 'throw new Error("half corrected")' },
  ])("a block in the folder of the owner that $block does not stop it", async ({ source }) => {
    await seed(monday); await seed(tuesday)
    await writeFile(join(fixture, "descriptor.ts"), source)
    vi.resetModules()
    vi.doMock("../../../convex/lib/blocks/index", () => import(join(fixture, "descriptor.ts")))
    try {
      await expect(import("../../../convex/lib/blocks/index")).rejects.toThrow()
      const fresh = await import("./rollback")
      expect(await fresh.rollbackSite({ root, home, env: { NODE_ENV: "test" }, runner, readZip: async () => tables, print: () => {}, confirm: async () => "yes" }))
        .toMatchObject({ commitSha: monday, steps: { pages: "passed" } })
    } finally { vi.doUnmock("../../../convex/lib/blocks/index"); vi.resetModules() }
  })

  /** site:prod with the code of Wednesday. Its backend step ends with this result. */
  const pushWednesday = async (result: Partial<CommandResult>, failing = "deploy:backend") => {
    await mkdir(join(root, "convex/_generated"), { recursive: true }); await mkdir(join(root, "lib/blocks"), { recursive: true })
    for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "")
    await writeFile(join(root, "lib/blocks/blocks.manifest.json"), "[]")
    const step: CommandRunner = async (command, args, options) => args[0] === "status" || args[0] === "rev-parse"
      ? { code: 0, stdout: args[0] === "status" ? "" : wednesday }
      : args[0] === failing ? { code: 1, stdout: "", ...result } : runner(command, args, options)
    await expect(pushSite({ root, home, env: { NODE_ENV: "test" }, runner: step, readZip: async () => tables, print: () => {} })).rejects.toThrow()
  }

  test.each([{ end: "no clear answer", result: { unsure: true } }, { end: "own data that does not fit", result: { misfit: "bookings" } },
    { end: "a refusal of the page host", result: {}, failing: "deploy" }])(
    "good A, wrong B, and a correction C that ends with $end: it never offers the wrong B, but asks for a number", async ({ result, failing }) => {
      await seed(monday); await seed(tuesday); await pushWednesday(result, failing)
      const said = await refusal()
      expect(said.split("\n")).toEqual([
        "It is not known whether the last version is online. The last confirmed version is number 2. To put that version online again, run pnpm site:rollback 2.",
        "To try the last command again, run pnpm site:prod.",
        expect.stringMatching(/^To go further back, run pnpm site:rollback 1 \(version of .+\)\.$/),
      ])
      expect(questions).toEqual([])
      expect(await rollback(1)).toMatchObject({ commitSha: monday, steps: { pages: "passed" } })
    })

  test("good A, wrong B, and a correction C that does not build: nothing was sent, so it offers A", async () => {
    await seed(monday); await seed(tuesday); await pushWednesday({ unsent: true })
    expect(await rollback()).toMatchObject({ rollbackOf: 1, commitSha: monday })
  })

  test("Ctrl-C during the installation starts no second installation, and nothing stays", async () => {
    await seed(monday); await seed(tuesday)
    const signals = new EventEmitter()
    const stopped: CommandRunner = async (command, args, options) => {
      if (!args.includes("--offline")) return runner(command, args, options)
      signals.emit("SIGINT")
      return { code: null, stdout: "" }
    }
    const said = await rollbackSite({ root, home, env: { NODE_ENV: "test" }, runner: stopped, signals, readZip: async () => tables, print: () => {}, confirm: async () => "y" })
      .then(() => "", (error: unknown) => failureLine("Rollback", error))
    expect(said).toBe("The earlier code was not put online. The command was interrupted.")
    expect(calls.some(({ args }) => args[0] === "install")).toBe(false)
    expect(signals.listenerCount("SIGINT")).toBe(0)
    await expectUntouched(2)
  })

  test("a restore that did not finish refuses the command", async () => {
    await seed(monday); await seed(tuesday)
    await writeFile(store.markerPath, "{}", { mode: 0o600 })
    expect(await refusal()).toContain(RESTORE_PENDING)
    expect(calls.some(({ args }) => args.includes("export"))).toBe(false)
  })

  test("the next site:prod puts the code of the folder online, and site:restore still reads the list", async () => {
    await seed(monday); await seed(tuesday); await rollback()
    await mkdir(join(root, "convex/_generated"), { recursive: true }); await mkdir(join(root, "lib/blocks"), { recursive: true })
    for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "")
    await writeFile(join(root, "lib/blocks/blocks.manifest.json"), "[]")
    calls = []
    const clean: CommandRunner = async (command, args, options) => args[0] === "status" || args[0] === "rev-parse"
      ? { code: 0, stdout: args[0] === "status" ? "" : wednesday } : runner(command, args, options)
    const result = await pushSite({ root, home, env: { NODE_ENV: "test" }, runner: clean, readZip: async () => tables, print: () => {} })
    expect(result).toMatchObject({ number: 4, commitSha: wednesday })
    expect(changes().map(({ options }) => options.cwd)).toEqual([root, root])
    let warning = ""
    await restoreSite({ root, home, env: { NODE_ENV: "test" }, runner: clean, number: 3, readZip: async () => tables, choose: async () => "c", print: (line) => { warning += line } })
    expect(warning).toContain("(number 3)")
  })
})
