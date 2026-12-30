import { EventEmitter } from "node:events"
import { unlinkSync } from "node:fs"
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { restoreSite, parseRestoreArgs, reportRestoreFailure, RESTORE_INTERRUPTED, type RestoreOptions } from "./restore"
import * as markerModule from "./marker"
import { readMarker, writeMarker } from "./marker"
import { PushStore, RESTORE_PENDING } from "./store"
import { type CommandOptions, type CommandRunner } from "./process"
import { pushSite } from "./push"
import { backupOf, livePage } from "./block-uses.fixture"
import { type BackupTables } from "./zip"
import { checkPages, PageCheckError } from "./checks"
import { PAUSE_TEXT } from "./pause"

vi.mock("node:timers/promises", async (importOriginal) => ({ ...await importOriginal<object>(), setTimeout: vi.fn(async () => {}) }))
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return { ...actual, unlinkSync: vi.fn(actual.unlinkSync) }
})

let fixture: string, root: string, home: string, store: PushStore
let calls: { command: string; args: string[]; options: CommandOptions; schema?: string; key: string; closed?: boolean }[]
let lines: string[], answer: string, fail: string[], dirty: boolean, schema: string
let target: string, interruptAt: string | undefined
let signals: EventEmitter
let pageChecks: ReturnType<typeof vi.fn<NonNullable<RestoreOptions["pageChecks"]>>>
let pauseCheck: ReturnType<typeof vi.fn<NonNullable<RestoreOptions["pauseCheck"]>>>
let server: string
// The two builders as Convex writes them.
const generatedServer = `import { actionGeneric, mutationGeneric } from "convex/server";
export const mutation = mutationGeneric;
export const internalMutation = internalMutationGeneric;
export const action = actionGeneric;
`
/** The commands that change the site, by name, in their order. */
const siteSteps = () => calls.map((c) => c.args.includes("import") ? "import" : c.args.includes("export") ? "export"
  : c.args[0] === "deploy:backend" ? c.key : c.command === "vercel" && c.args[0] !== "pull" ? `pages ${c.args[0]}` : "").filter(Boolean)
const backend = { deploymentName: "fixture", url: "https://fixture.convex.cloud" }
const chosenSha = "a".repeat(40), liveSha = "b".repeat(40)
const originalSchema = "export default defineSchema({}, { strictTableNameTypes: false })\n"
const empty: BackupTables = new Map([["pages", new Map()]])
const readZip = vi.fn(async (): Promise<BackupTables> => empty)
let snapshots: string[]
// The blocks of each commit. Only the commit of the chosen push is ever read.
let blockLists: Record<string, string[]>
/** The files in site/tables/ of each commit. */
let tableFiles: Record<string, string[]>

const runner: CommandRunner = async (command, args, options) => {
  let current: string | undefined, closed: boolean | undefined
  if (args[0] === "deploy:backend") {
    current = await readFile(join(options.cwd, "convex/schema.ts"), "utf8")
    closed = (await readFile(join(options.cwd, "convex/_generated/server.js"), "utf8")).includes("SITE_PAUSED")
  }
  const step = args.join(" ")
  const key = args[0] === "deploy:backend" ? (current?.includes("schemaValidation: false") ? "off" : closed ? "on" : "open") : step
  calls.push({ command, args: [...args], options, schema: current, key, closed })
  if (interruptAt === key) { interruptAt = undefined; signals.emit("SIGINT"); return { code: null, stdout: "" } }
  if (fail[0] === key || (fail[0] && step.startsWith(fail[0]))) { fail.shift(); return { code: 1, stdout: "PRIVATE provider output" } }
  if (command === "git") {
    if (args[0] === "status") return { code: 0, stdout: dirty ? " M fixture" : "" }
    if (args[0] === "ls-tree" && args[3] === "site/tables/") return { code: 0, stdout: (tableFiles[args[2]] ?? []).map((file) => `site/tables/${file}`).join("\n") }
    if (args[0] === "rev-parse") return { code: 0, stdout: liveSha }
    if (args[0] === "show") return { code: 0, stdout: JSON.stringify(blockLists[args[1].split(":")[0]].map((type) => ({ type }))) }
    if (args[0] === "worktree" && args[1] === "add") {
      const path = args[3]
      await mkdir(join(path, "convex/_generated"), { recursive: true })
      await writeFile(join(path, "convex/schema.ts"), schema)
      await writeFile(join(path, "convex/_generated/server.js"), server)
    }
    if (args[0] === "worktree" && args[1] === "remove") await rm(args[3], { recursive: true, force: true })
  }
  if (step.startsWith("exec convex function-spec")) return { code: 0, stdout: JSON.stringify({ url: target, functions: [] }) }
  if (step.startsWith("exec convex export")) {
    const path = args[args.indexOf("--path") + 1]
    await writeFile(path, "synthetic backup", { mode: 0o600 })
    snapshots.push(path)
  }
  return { code: 0, stdout: command === "vercel" ? "https://restored.vercel.app\n" : "" }
}
const restore = (extra: Partial<RestoreOptions> = {}) => restoreSite({ root, home, env: { NODE_ENV: "test" }, runner,
  number: 1, print: (line) => lines.push(line), choose: async () => answer, signals: signals as unknown as NodeJS.Process,
  readZip, pageChecks, pauseCheck, ...extra })

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(join(homedir(), ".formulacms-restore-test-")))
  root = join(fixture, "app"); home = join(fixture, "home")
  await mkdir(join(root, ".formulacms"), { recursive: true }); await mkdir(join(root, ".vercel")); await mkdir(home)
  await writeFile(join(root, ".formulacms/place.json"), '{"format":1,"place":"child"}')
  await writeFile(join(root, ".vercel/project.json"), '{"projectId":"prj_fixture","orgId":"org_fixture"}')
  store = await PushStore.create({ root, home, backend, vercelProjectId: "prj_fixture" })
  for (const sha of [chosenSha, liveSha]) {
    const backupPath = store.newBackupPath()
    await writeFile(backupPath, "synthetic fixture", { mode: 0o600 })
    await store.append({ kind: "push", utcTime: new Date().toISOString(), commitSha: sha, backend, vercelProjectId: "prj_fixture",
      backupPath, deploymentUrl: "https://live.vercel.app", steps: { backend: "passed", pages: "passed" } })
  }
  calls = []; lines = []; fail = []; dirty = false; target = backend.url; answer = "r"; schema = originalSchema; server = generatedServer
  signals = new EventEmitter(); interruptAt = undefined; snapshots = []
  blockLists = { [chosenSha]: ["hero"], [liveSha]: ["rich-text"] }
  tableFiles = {}
  readZip.mockClear(); readZip.mockImplementation(async () => empty)
  pageChecks = vi.fn(async () => {}); pauseCheck = vi.fn(async () => {})
})
afterEach(async () => { vi.restoreAllMocks(); await rm(fixture, { recursive: true, force: true }) })

describe("restore command and its sequence", () => {
  test.each(["restoring", "undo-pages", "interrupted", "interrupted-resume", "pending", "non-error"])("last action line survives the CLI failure handler: %s", async (stop) => {
    if (stop.startsWith("interrupted") || stop === "pending") {
      interruptAt = "exec convex import --prod --replace-all -y " + (await store.readRecords())[0].backupPath
    } else if (stop === "undo-pages") {
      pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "restored site needs setup", "non-public"))
        .mockRejectedValueOnce(new Error("undo pages failed"))
    } else if (stop === "non-error") pageChecks.mockRejectedValueOnce("not an Error")
    else pageChecks.mockRejectedValueOnce(new Error("restored pages failed"))
    if (stop === "pending" || stop === "interrupted-resume") {
      await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
      lines = []
      if (stop === "interrupted-resume") vi.spyOn(PushStore.prototype, "finishBackup").mockImplementationOnce(async () => {
        signals.emit("SIGINT")
        throw new Error("backup validation interrupted")
      })
    }
    let failure: unknown
    try { await restore(stop === "interrupted-resume" ? { number: undefined } : {}) } catch (error) {
      failure = error
      // Exercise the same outer handler used by scripts/site-restore.ts.
      reportRestoreFailure(error, (line) => lines.push(line))
    }
    expect(failure).toBeInstanceOf(Error)
    if (stop === "pending") {
      expect(lines).toEqual([`Restore failed: ${RESTORE_PENDING}`])
      return
    }
    const action = stop.startsWith("interrupted") ? RESTORE_INTERRUPTED
      : stop === "undo-pages" ? "Run `pnpm site:restore` to try the pages again."
      : "Run `pnpm site:restore` to finish it."
    expect(lines.at(-1)).toBe(action)
    const summary = `Restore failed: ${(failure as Error).message}`
    if ((failure as Error).message === RESTORE_INTERRUPTED) {
      expect(lines.filter((line) => line.startsWith("Restore failed:"))).toEqual([])
      expect(lines.filter((line) => line === RESTORE_INTERRUPTED)).toHaveLength(1)
      return
    }
    expect(lines.filter((line) => line.startsWith("Restore failed:"))).toEqual([summary])
    expect(lines.indexOf(summary)).toBeLessThan(lines.lastIndexOf(action))
    if (!stop.startsWith("interrupted")) {
      expect(lines.indexOf(summary)).toBeLessThan(lines.findIndex((line) => line.startsWith("Restore stopped at ")))
    }
  })

  test.each(["SIGINT", "SIGTERM"])("%s warns while a page check stays pending, once across repeated signals", async (signal) => {
    let entered!: () => void, release!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    const pending = new Promise<void>((resolve) => { release = resolve })
    pageChecks.mockImplementationOnce(async () => {
      entered()
      await pending
      throw new Error("page check interrupted")
    })
    let failure: unknown, settled = false
    const result = restore().catch((error: unknown) => {
      failure = error
      reportRestoreFailure(error, (line) => lines.push(line))
    }).finally(() => { settled = true })
    await started
    try {
      signals.emit(signal)
      expect(lines.at(-1)).toBe(RESTORE_INTERRUPTED)
      signals.emit(signal === "SIGINT" ? "SIGTERM" : "SIGINT")
      expect(lines.filter((line) => line === RESTORE_INTERRUPTED)).toHaveLength(1)
      expect(settled).toBe(false)
    } finally { release(); await result }
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe(RESTORE_INTERRUPTED)
    expect(lines.filter((line) => line.startsWith("Restore failed:"))).toEqual([])
    expect(lines.filter((line) => line === RESTORE_INTERRUPTED)).toHaveLength(1)
    expect(lines.at(-1)).toBe(RESTORE_INTERRUPTED)
  })

  test("an interrupt repeats the warning after a distinct failure cause, with the CLI silent", async () => {
    interruptAt = "exec convex import --prod --replace-all -y " + (await store.readRecords())[0].backupPath
    await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
    lines = []
    let entered!: () => void, release!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    const pending = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(PushStore.prototype, "finishBackup").mockImplementationOnce(async () => {
      entered()
      await pending
      throw new Error("backup validation interrupted")
    })
    const result = restore({ number: undefined }).catch((error: unknown) => {
      reportRestoreFailure(error, (line) => lines.push(line))
    })
    await started
    try {
      signals.emit("SIGINT")
      signals.emit("SIGINT")
      expect(lines).toEqual([PAUSE_TEXT.unfinished, RESTORE_INTERRUPTED])
    } finally { release(); await result }
    expect(lines).toEqual([PAUSE_TEXT.unfinished, RESTORE_INTERRUPTED, "Restore failed: backup validation interrupted", RESTORE_INTERRUPTED])
  })

  test.each([new Error("early refusal"), "not an Error"])("a failure without an action line is still reported once: %s", (error) => {
    reportRestoreFailure(error, (line) => lines.push(line))
    expect(lines).toEqual([`Restore failed: ${error instanceof Error ? error.message : "The command did not finish."}`])
  })

  test.each([{ args: [] }, { args: ["12"] }])("parses approved positional input $args", ({ args }) => {
    expect(parseRestoreArgs(args)).toBe(args.length ? 12 : undefined)
  })
  test.each([["0"], ["-1"], ["--resume"], ["1", "2"], ["1.2"], ["1e3"], ["9007199254740992"]])("refuses unapproved input %j", (...args) => {
    expect(() => parseRestoreArgs(args as string[])).toThrow("Usage:")
  })

  test("warns, closes, backs up, imports, puts back the code and the pages, opens last, records and cleans", async () => {
    const result = await restore()
    expect(result.outcome).toBe("restored")
    const operations = calls.filter((c) => c.args[0] === "deploy:backend" || c.args.includes("import") || c.command === "vercel")
    const deploy = ["pnpm", "deploy:backend", "-y", "--codegen", "disable"]
    expect(operations.map((c) => [c.command, ...c.args])).toEqual([
      ["vercel", "pull", "--yes", "--environment=production"], deploy,
      ["pnpm", "exec", "convex", "import", "--prod", "--replace-all", "-y", (await store.readRecords())[0].backupPath], deploy,
      ["vercel", "build", "--prod", "--yes"], ["vercel", "deploy", "--prebuilt", "--prod"], deploy,
    ])
    expect(siteSteps()).toEqual(["export", "off", "export", "import", "on", "pages build", "pages deploy", "open"])
    // Both checkouts are proven to point at this backend before the site closes, never on the busy backend after an import.
    const identity = calls.flatMap((c, i) => c.args.includes("function-spec") && c.options.cwd !== root ? [i] : [])
    expect(identity).toHaveLength(2)
    expect(identity.at(-1)).toBeLessThan(calls.findIndex((c) => c.key === "off"))
    // The code that is live closes the site; the chosen code replaces it after the import.
    const codeAt = (key: string) => {
      const cwd = calls.find((c) => c.key === key)!.options.cwd
      return calls.find((c) => c.args[1] === "add" && c.args[3] === cwd)!.args[4]
    }
    expect(["off", "on", "open"].map(codeAt)).toEqual([liveSha, chosenSha, chosenSha])
    expect(calls.filter((c) => c.args[0] === "deploy:backend").map((c) => c.closed)).toEqual([true, true, false])
    expect(operations[1].schema).toContain("schemaValidation: false")
    expect(operations[3].schema).toContain("schemaValidation: true")
    expect(operations[6].schema).toBe(originalSchema)
    expect(operations.every((c) => c.options.cwd.startsWith(join(store.directory, "work")) && c.options.cwd !== root)).toBe(true)
    expect(calls.some((c) => c.args.join(" ") === "install --frozen-lockfile --offline")).toBe(true)
    expect(operations.every((c) => c.options.env.FORMULACMS_PUSH_BUILD === "")).toBe(true)
    expect(pageChecks).toHaveBeenCalledWith({ backendUrl: backend.url, env: { NODE_ENV: "test", FORMULACMS_PUSH_BUILD: "", NEXT_PUBLIC_CONVEX_URL: backend.url }, deploymentUrl: "https://restored.vercel.app" })
    expect(result.record).toMatchObject({ kind: "restore", commitSha: chosenSha, steps: { backend: "passed", pages: "passed", pageChecks: "passed" } })
    expect((await store.readRecords())[2]).toMatchObject({ kind: "backup", commitSha: liveSha })
    expect(await readMarker(store)).toBeNull()
    expect(signals.listenerCount("SIGINT")).toBe(0)
    expect(lines.join("\n")).not.toContain("synthetic fixture")
    expect(lines.join("\n")).not.toContain("PRIVATE")
  })

  test("a block that already failed in the older version is named, and the restore goes on", async () => {
    const fault = 'The block "hero" on the page /en is not shown, because it has an error.'
    const result = await restore({ runner: async (command, args, options) => ({ ...await runner(command, args, options), ...(args[0] === "build" ? { faults: [fault] } : {}) }) })
    expect(result.outcome).toBe("restored")
    expect(lines).toContain(fault)
  })

  test("a backup that fits the code of its own push is restored, although today's code lacks the block", async () => {
    readZip.mockImplementationOnce(async () => backupOf(livePage("home", "en", "Home", ["hero"])))
    expect((await restore()).outcome).toBe("restored")
    expect(calls.filter((c) => c.args[0] === "show").map((c) => c.args[1])).toEqual([`${chosenSha}:lib/blocks/blocks.manifest.json`])
  })

  test("a backup that does not fit its own code stops before a new backup", async () => {
    readZip.mockImplementationOnce(async () => backupOf(livePage("home", "en", "Home", ["big-banner"])))
    await restore().catch((error: unknown) => reportRestoreFailure(error, (line) => lines.push(line)))
    expect(lines).toEqual(["Restore stopped. 1 page in this backup uses a block that its code does not have: Big Banner. Choose another version."])
    expect(calls.some((c) => c.args.includes("export") || c.args[0] === "deploy:backend")).toBe(false)
    expect(await store.readRecords()).toHaveLength(2)
  })

  test("the undo is not checked: the present site comes back, also with a block that its code lacks", async () => {
    readZip.mockImplementation(async () => backupOf(livePage("home", "en", "Home", ["hero"])))
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "restored site needs setup", "non-public"))
    expect((await restore()).outcome).toBe("undone")
    expect(calls.filter((c) => c.args[0] === "show")).toHaveLength(1)
  })

  test("without a number or pending marker, selects the latest successful push", async () => {
    const result = await restore({ number: undefined })
    expect(result.record?.commitSha).toBe(liveSha)
    expect(calls.find((call) => call.args[0] === "worktree" && call.args[1] === "add")?.args[4]).toBe(liveSha)
    expect(lines.join("\n")).toContain("Restore the code and data of the version of ")
  })

  test.each(["", "c", "unrecognised"])("cancel/default %j leaves no backup record", async (choice) => {
    answer = choice
    expect((await restore()).outcome).toBe("cancelled")
    expect((await store.readRecords()).map((r) => r.kind)).toEqual(["push", "push"])
    expect(snapshots).toHaveLength(1)
    expect(await readMarker(store)).toBeNull()
    expect(calls.some((c) => c.args[0] === "worktree" || c.args[0] === "deploy:backend")).toBe(false)
  })

  test("download promotes the comparison to a backup and stops without a second export", async () => {
    answer = "d"
    readZip.mockImplementation(async (path?: string) => path === snapshots[0] ? new Map([["pages", new Map([["new", { _id: "new", _creationTime: 1, content: { en: { title: "New page" } } }]])]]) : empty)
    expect((await restore()).outcome).toBe("downloaded")
    expect(snapshots).toHaveLength(1)
    const backup = (await store.readRecords()).find((row) => row.kind === "backup")!
    expect(lines.join("\n")).toContain(`Backup saved: ${backup.backupPath}`)
    expect(backup.backupPath).not.toBe(snapshots[0])
    expect(lines.join("\n")).toContain("Keep it private.")
    expect(calls.some((c) => c.args[0] === "deploy:backend")).toBe(false)
  })

  test("unconfigured restore immediately undoes without saving a retry failure", async () => {
    const persist = markerModule.writeMarker
    const failedChecks: unknown[] = []
    vi.spyOn(markerModule, "writeMarker").mockImplementation(async (...args) => {
      if (args[1].failedPageCheck !== undefined) failedChecks.push(args[1].failedPageCheck)
      return persist(...args)
    })
    const setupPage = (options: Parameters<NonNullable<RestoreOptions["pageChecks"]>>[0]) => checkPages({ ...options,
      loadConfig: async () => { throw Error("not set up") },
      fetchPage: vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "/setup" } }))
        .mockResolvedValueOnce(new Response(null, { status: 200 })),
    })
    pageChecks.mockImplementationOnce(setupPage).mockImplementationOnce(setupPage)
    const result = await restore()
    expect(result).toMatchObject({ outcome: "undone", record: { commitSha: liveSha, backupPath: snapshots[1] } })
    expect(lines.some((line) => line.includes("the site sent visitors to /setup"))).toBe(true)
    expect(lines).toContain("Restore did not pass. Undoing it with the pre-restore backup…")
    expect(lines.some((line) => line.includes("try the pages again"))).toBe(false)
    expect(failedChecks).toEqual([])
    expect(lines).toContain("The site before this restore was not set up yet. Open https://restored.vercel.app/setup to finish setting it up.")
    expect(calls.filter((c) => c.args.includes("import")).map((c) => c.args.at(-1)))
      .toEqual([(await store.readRecords())[0].backupPath, snapshots[1]])
    expect(await readMarker(store)).toBeNull()
  })

  test.each([
    { choice: "c", failure: "", backups: 0 }, { choice: "d", failure: "", backups: 1 },
    { choice: "r", failure: "", backups: 1 }, { choice: "r", failure: "pull --yes", backups: 0 },
    { choice: "r", failure: "comparison", backups: 0 }, { choice: "r", failure: "prompt", backups: 0 },
    { choice: "r", failure: "interrupt", backups: 0 }, { choice: "c", failure: "exit", backups: 0 },
  ])("comparison lifetime: $choice / $failure", async ({ choice, failure, backups }) => {
    const comparison = join(store.directory, "restore-comparison.tmp")
    await writeFile(comparison, "left by killed command", { mode: 0o600 })
    const originalPaths = (await store.readRecords()).map((row) => row.backupPath)
    readZip.mockImplementation(async (path?: string) => {
      if (path === comparison) {
        if (failure === "comparison") throw Error("comparison refused")
        return new Map([["pages", new Map([["new", { _id: "new", _creationTime: 1 }]])]])
      }
      return empty
    })
    fail = failure.startsWith("pull") ? [failure] : []
    const result = restore({
      runner: async (command, args, options) => {
        if (args.includes("export") && snapshots.length === 0) await expect(lstat(comparison)).rejects.toThrow()
        return runner(command, args, options)
      },
      choose: async () => {
        expect((await lstat(store.directory)).mode & 0o777).toBe(0o700)
        expect((await lstat(comparison)).mode & 0o777).toBe(0o600)
        expect((await store.readRecords()).filter((row) => row.kind === "backup")).toHaveLength(0)
        expect(lines.filter((line) => line.startsWith("Backup saved:"))).toHaveLength(0)
        await store.retainBackups(2)
        for (const path of [...originalPaths, comparison]) expect((await lstat(path)).isFile()).toBe(true)
        if (failure === "prompt") throw Error("prompt refused")
        if (failure === "interrupt" || failure === "exit") {
          signals.emit(failure === "interrupt" ? "SIGINT" : "exit")
          await expect(lstat(comparison)).rejects.toThrow()
        }
        return choice
      },
    })
    if (failure && failure !== "exit") await expect(result).rejects.toThrow()
    else await expect(result).resolves.toMatchObject({ outcome: choice === "c" ? "cancelled" : choice === "d" ? "downloaded" : "restored" })
    const backupRecords = (await store.readRecords()).filter((row) => row.kind === "backup")
    expect(backupRecords).toHaveLength(backups)
    if (choice === "r" && backups) expect(backupRecords[0].backupPath).toBe(snapshots[1])
    expect(lines.filter((line) => line.startsWith("Backup saved:"))).toHaveLength(backups)
    expect(await readdir(store.directory)).not.toContain("restore-comparison.tmp")
    expect((await readdir(store.backupsPath)).length).toBe(2 + backups)
    expect(signals.listenerCount("SIGINT")).toBe(0)
    expect(signals.listenerCount("exit")).toBe(0)
  })

  test("falls back to online installation after offline cache miss", async () => {
    fail = ["install --frozen-lockfile --offline"]
    await restore({ number: 2 })
    expect(calls.filter((c) => c.args[0] === "install").every((c) => c.options.env.CI === "true")).toBe(true)
    expect(calls.filter((c) => c.args[0] === "install").map((c) => c.args)).toEqual([
      ["install", "--frozen-lockfile", "--offline"], ["install", "--frozen-lockfile"],
    ])
  })

  test("the backup that the undo needs is made after the site closed, and its later changes are named", async () => {
    await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":1}')
    const chosenPath = (await store.readRecords())[0].backupPath
    const row = (id: string, fields = {}) => [id, { _id: id, _creationTime: 1, ...fields }] as const
    readZip.mockImplementation(async (path?: string) => path !== snapshots[1] ? empty : new Map([
      ["pages", new Map([row("late")])], ["formSubmissions", new Map([row("m1"), row("m2")])],
    ]))
    const result = await restore({
      choose: async () => { expect(snapshots).toHaveLength(1); return "r" },
      runner: async (command, args, options) => {
        if (args.includes("export") && snapshots.length === 1) expect(pauseCheck).toHaveBeenCalledWith(backend.url)
        if (args.includes("import")) expect(await readMarker(store)).toMatchObject({ freshBackupPath: snapshots[1], importStarted: true })
        return runner(command, args, options)
      },
    })
    expect(result.outcome).toBe("restored")
    expect(lines.at(-1)).toBe(`1 page and 2 messages were saved after you reviewed the changes. Their only copy is in ${snapshots[1]}.`)
    const backupRecords = (await store.readRecords()).filter((row) => row.kind === "backup")
    expect(backupRecords.map((row) => row.backupPath)).toEqual([snapshots[1]])
    await expect(lstat(snapshots[0])).rejects.toThrow()
    for (const path of [chosenPath, snapshots[1]]) expect((await lstat(path)).isFile()).toBe(true)
  })

  test("the own tables of the site are named before the choice, and at the end when they changed after it; also a table that one of the two versions does not have", async () => {
    tableFiles = { [chosenSha]: ["old.ts"], [liveSha]: ["README.md", "bookings.test.ts", "bookings.ts"] }
    const rows = (...ids: string[]) => new Map(ids.map((id) => [id, { _id: id, _creationTime: 1, name: "PRIVATE" }]))
    readZip.mockImplementation(async (path?: string) => path === snapshots[1]
      ? new Map([["bookings", rows("a", "b", "c")], ["authSessions", rows("s", "t")]])
      : path === snapshots[0] ? new Map([["bookings", rows("a", "b")], ["authSessions", rows("s")]])
      : new Map([["old", rows("o")]]))
    let warning = ""
    await restore({ choose: async () => { warning = lines.join("\n"); return "r" } })
    expect(warning).toContain("  Your table bookings: 2 added, 0 changed, 0 removed\n  Your table old: 0 added, 0 changed, 1 removed\n")
    expect(lines.slice(-2)).toEqual([
      `Your own tables changed after you reviewed the changes. The only copy of these changes is in ${snapshots[1]}.`,
      "  Your table bookings: 1 added, 0 changed, 0 removed",
    ])
    expect(lines.join("\n")).not.toMatch(/PRIVATE|authSessions/)
  })

  test.each(["closing refused", "off", "export"])("before the import (%s) the undo puts back code only: no import, no lost message", async (failure) => {
    if (failure === "closing refused") pauseCheck.mockRejectedValueOnce(new Error("Saving and messages could not be turned off."))
    const result = await restore({ choose: async () => { if (failure !== "closing refused") fail = [failure === "off" ? "off" : "exec convex export"]; return "r" } })
    expect(result).toEqual({ outcome: "undone", record: undefined })
    expect(siteSteps()).toEqual(failure === "export" ? ["export", "off", "export", "open"] : ["export", "off", "open"])
    const opened = calls.findLast((c) => c.key === "open")!
    expect(calls.find((c) => c.args[1] === "add" && c.args[3] === opened.options.cwd)?.args[4]).toBe(liveSha)
    expect(await readMarker(store)).toBeNull()
    expect((await store.readRecords()).some((row) => row.kind === "restore")).toBe(false)
    expect(lines.at(-1)).toBe(`The restore was undone. Your content was not replaced. ${PAUSE_TEXT.undone}`)
  })

  test("a computer that goes off while the site opens: going on only opens, never imports or undoes", async () => {
    interruptAt = "open"
    await expect(restore()).rejects.toThrow()
    expect(lines).not.toContain(PAUSE_TEXT.unfinished)
    expect(await readMarker(store)).toMatchObject({ phase: "opening", opens: "chosen" })
    calls = []; fail = ["open"]
    await expect(restore({ number: undefined })).rejects.toThrow("failed")
    expect(siteSteps()).toEqual(["open"])
    calls = []
    expect((await restore({ number: undefined })).outcome).toBe("restored")
    expect(siteSteps()).toEqual(["open"])
  })

  test("a record that cannot be written after the opening: the output does not say that saving is paused", async () => {
    const append = PushStore.prototype.append
    vi.spyOn(PushStore.prototype, "append").mockImplementation(async function (this: PushStore, row) {
      if (row.kind === "restore") throw new Error("disk full")
      return append.call(this, row)
    })
    await expect(restore()).rejects.toThrow("disk full")
    expect(siteSteps().at(-1)).toBe("open")
    expect(lines).not.toContain(PAUSE_TEXT.unfinished)
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to finish it.")
  })

  test("generated server code without the two expected lines stops before the site is touched", async () => {
    server = generatedServer.replace("export const action = actionGeneric;", "export const action = custom;")
    await expect(restore()).rejects.toThrow('exactly once in convex/_generated/server.js')
    expect(siteSteps()).toEqual(["export"])
    expect(await readMarker(store)).toBeNull()
  })

  test("a first-run pull failure leaves no backend changes and removes the marker", async () => {
    fail = ["pull --yes"]
    await expect(restore()).rejects.toThrow("Vercel settings failed")
    expect(calls.some((c) => c.args[0] === "deploy:backend" || c.args.includes("import"))).toBe(false)
    expect(await readMarker(store)).toBeNull()
    expect(lines.join("\n")).toContain("Restore stopped before changing the site")
  })

  test.each(["cleanup", "retention", "interrupt"])("%s after recording cannot turn success into an unfinished restore", async (failure) => {
    if (failure === "cleanup") fail = ["worktree remove"]
    if (failure === "retention") {
      const original = PushStore.prototype.retainBackups
      vi.spyOn(PushStore.prototype, "retainBackups").mockImplementation(async function (this: PushStore, keep, paths) {
        if ((await this.readRecords()).some((row) => row.kind === "restore")) throw Error("retention refused")
        return original.call(this, keep, paths)
      })
    }
    const result = await restore({ runner: async (command, args, options) => {
      if (command === "git" && args[1] === "remove") {
        expect(await readMarker(store)).toBeNull()
        if (failure === "interrupt") signals.emit("SIGINT")
      }
      return runner(command, args, options)
    } })
    expect(result.outcome).toBe("restored")
    expect(await readMarker(store)).toBeNull()
    expect(lines.at(-1)).toMatch(new RegExp(`^Restore finished\\. .+ \\(number ${result.record?.number}\\)\\.$`))
    expect(lines.join("\n")).not.toMatch(/not complete|Run `pnpm site:restore`|backend may still be working/)
    if (failure === "cleanup") {
      const path = calls.find((c) => c.args[1] === "add")!.args[3]
      expect(lines).toContain(`Warning: temporary checkout left at ${path}.`)
    }
  })

  test("the restored page build uses the verified production backend even with a dev URL in the caller environment", async () => {
    await writeFile(join(root, ".env.local"), "NEXT_PUBLIC_SITE_URL=http://localhost:3000\n")
    await restore({ env: { NODE_ENV: "test", NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NEXT_PUBLIC_CONVEX_URL: "https://dev.convex.cloud", FORMULACMS_PUSH_BUILD: "strict" } })
    expect(calls.find((call) => call.command === "vercel" && call.args[0] === "build")?.options.env.NEXT_PUBLIC_SITE_URL).toBe("")
    expect(calls.filter((call) => call.command === "vercel").every((call) =>
      call.options.env.NEXT_PUBLIC_CONVEX_URL === backend.url && call.options.env.FORMULACMS_PUSH_BUILD === "")).toBe(true)
  })

  test("refuses dirty trees, unavailable records and source repositories before writes", async () => {
    dirty = true
    await expect(restore()).rejects.toThrow("not saved in Git yet")
    dirty = false
    await expect(restore({ number: 99 })).rejects.toThrow("There is no version with the number 99")
    await writeFile(join(root, ".formulacms/place.json"), '{"format":1,"place":"mother"}')
    await expect(restore()).rejects.toThrow("never the source")
    expect(snapshots).toHaveLength(0)
  })

  test("refuses target mismatch before backup or schema changes", async () => {
    const records = await store.readRecords()
    records[0].backend.url = "https://different.convex.cloud"
    await writeFile(store.recordsPath, records.map((r) => JSON.stringify(r)).join("\n") + "\n")
    await expect(restore()).rejects.toThrow("does not match")
    expect(snapshots).toHaveLength(0)
  })

  test("refuses non-plain schema options before backend writes", async () => {
    schema = "export default defineSchema({}, options)"
    await expect(restore()).rejects.toThrow("plain object")
    expect(calls.some((c) => c.args[0] === "deploy:backend")).toBe(false)
    expect(await readMarker(store)).toBeNull()
  })

  test("a failed checkout registration cleans its empty directory and leaves pushes unblocked", async () => {
    fail = ["worktree add", "worktree remove"]
    await expect(restore()).rejects.toThrow("Temporary checkout failed")
    expect(await readMarker(store)).toBeNull()
    expect(calls.some((call) => call.args[0] === "deploy:backend")).toBe(false)
  })

  test.each([
    { CONVEX_DEPLOY_KEY: "prod:fixture|never-print" },
    { CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3910", CONVEX_SELF_HOSTED_ADMIN_KEY: "never-print" },
  ])("uses the environment selector consistently for every backend call", async (env) => {
    await restore({ env: { NODE_ENV: "test", ...env } })
    const backendCalls = calls.filter((c) => c.args.includes("convex") || c.args[0] === "deploy:backend")
    expect(backendCalls.every((c) => !c.args.includes("--prod") && !c.args.some((arg) => arg.includes("never-print")))).toBe(true)
  })
})

describe("N1-N3 recovery", () => {
  test.each(["restoring", "undoing"])("%s pages resume only opens the site: no import and no second backup", async (phase) => {
    if (phase === "undoing") pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "restored site needs setup", "non-public"))
    let builds = 0
    await expect(restore({ runner: async (command, args, options) => {
      if (args[0] === "build" && ++builds === (phase === "undoing" ? 2 : 1)) fail = ["build --prod"]
      return runner(command, args, options)
    } })).rejects.toThrow("Page build failed")
    expect(await readMarker(store)).toMatchObject({ phase, backendComplete: true })
    expect(lines).toContain(PAUSE_TEXT.unfinished)
    calls = []
    const result = await restore({ number: undefined, choose: async () => { throw Error("no prompt") } })
    expect(result.outcome).toBe(phase === "restoring" ? "restored" : "undone")
    expect(siteSteps()).toEqual(["pages build", "pages deploy", "open"])
  })

  test.each(["build --prod", "deploy --prebuilt"])("pages that fail twice at %s: the content comes back, and the live pages when a deployment was tried", async (failure) => {
    fail = [failure]
    await expect(restore()).rejects.toThrow("failed")
    calls = []; fail = [failure]
    expect((await restore({ number: undefined })).outcome).toBe("undone")
    expect(calls.find((c) => c.args.includes("import"))?.args.at(-1)).toBe(snapshots[1])
    const tried = failure === "build --prod" ? [] : ["pages build", "pages deploy"]
    expect(siteSteps()).toEqual([...(tried.length ? tried : ["pages build"]), "off", "import", "on", ...tried, "open"])
    if (tried.length) {
      const { cwd } = calls.findLast((c) => c.command === "vercel" && c.args[0] === "deploy")!.options
      expect(calls.find((c) => c.args[1] === "add" && c.args[3] === cwd)?.args[4]).toBe(liveSha)
    }
    expect(snapshots).toHaveLength(2)
    expect(await readMarker(store)).toBeNull()
  })

  test("a computer that goes off while the pages go online: a later undo also puts back the pages", async () => {
    interruptAt = "deploy --prebuilt --prod"
    await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
    fail = ["build --prod"]
    await expect(restore({ number: undefined })).rejects.toThrow("Page build failed")
    calls = []; fail = ["build --prod"]
    expect((await restore({ number: undefined })).outcome).toBe("undone")
    expect(siteSteps()).toEqual(["pages build", "off", "import", "on", "pages build", "pages deploy", "open"])
  })

  test("a backend that is still busy with an interrupted import is asked again, and the resume goes on", async () => {
    interruptAt = "exec convex import --prod --replace-all -y " + (await store.readRecords())[0].backupPath
    await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
    fail = ["exec convex function-spec", "exec convex function-spec"]
    expect((await restore({ number: undefined })).outcome).toBe("restored")
    fail = Array.from({ length: 5 }, () => "exec convex function-spec")
    await expect(restore()).rejects.toThrow("Backend identity check failed")
  })

  test("a failed preparation of a resumed restore stops and keeps everything, without an undo", async () => {
    interruptAt = "exec convex import --prod --replace-all -y " + (await store.readRecords())[0].backupPath
    await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
    calls = []; fail = ["pull --yes"]
    await expect(restore({ number: undefined })).rejects.toThrow("Vercel settings failed")
    expect(siteSteps()).toEqual([])
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", freshBackupPath: snapshots[1] })
  })

  test.each(["on", "exec convex import"])("automatically undoes a failed %s once", async (failure) => {
    fail = [failure]
    const result = await restore()
    expect(result.outcome).toBe("undone")
    const pushes = calls.filter((c) => c.args[0] === "deploy:backend")
    expect(pushes.map((c) => c.schema?.includes("schemaValidation: false"))).toEqual(failure === "on" ? [true, false, true, false, false] : [true, true, false, false])
    const checkouts = calls.filter((c) => c.args[0] === "worktree" && c.args[1] === "add")
    expect(checkouts.map((c) => c.args[4])).toEqual([liveSha, chosenSha])
    const imports = calls.filter((c) => c.args.includes("import"))
    expect(imports.at(-1)?.args.at(-1)).toBe(snapshots[1])
    // The pages were never replaced, so nothing is built for the undo.
    expect(pageChecks).not.toHaveBeenCalled()
    expect(result.record?.commitSha).toBe(liveSha)
    expect(await readMarker(store)).toBeNull()
  })

  test.each(["off", "exec convex import", "on"])("N3 stops after one refused undo at %s, retaining recovery state and one retry command", async (failure) => {
    fail = ["on", failure]
    await expect(restore()).rejects.toThrow("failed")
    const marker = await readMarker(store)
    expect(marker).toMatchObject({ phase: "undoing", freshBackupPath: snapshots[1], liveCommitSha: liveSha })
    expect((await lstat(store.markerPath)).mode & 0o777).toBe(0o600)
    expect(calls.filter((c) => c.args[0] === "deploy:backend")).toHaveLength(failure === "on" ? 4 : 3)
    expect(lines.join("\n")).toContain(`schema validation ${failure === "exec convex import" ? "off" : "unknown"}`)
    expect(lines.join("\n")).toContain(`Last confirmed code: ${failure !== "exec convex import" ? "unknown (an update of the backend did not finish)" : liveSha}`)
    const expectedData = failure === "off" ? (await store.readRecords())[0].backupPath : failure === "on" ? snapshots[1] : "unknown (an interrupted import may still be running)"
    expect(lines.join("\n")).toContain(`data = ${expectedData}`)
    expect(lines.join("\n")).toContain(`Pre-restore backup: ${snapshots[1]}`)
    expect(lines.filter((line) => line.includes("Run `pnpm site:restore`"))).toHaveLength(1)
    expect(pageChecks).not.toHaveBeenCalled()
    expect(calls.some((c) => c.command === "vercel" && c.args[0] !== "pull")).toBe(false)
  })

  test("unnumbered restore resumes undo without warning or new backup", async () => {
    fail = ["on", "on"]
    await expect(restore()).rejects.toThrow()
    const before = snapshots.length
    calls = []; lines = []
    expect((await restore({ number: undefined, choose: async () => { throw Error("must not ask") } })).outcome).toBe("undone")
    expect(snapshots).toHaveLength(before)
    expect(calls.filter((c) => c.args[0] === "worktree" && c.args[1] === "add").map((c) => c.args[4])).toEqual([liveSha])
    expect(siteSteps()).toEqual(["off", "import", "on", "open"])
    expect(lines.join("\n")).not.toContain("Restore the code and data")
    expect(await readMarker(store)).toBeNull()
  })

  test("Ctrl-C retains restoring marker, stops before undo, refuses numbered restore, and resumes from checkout", async () => {
    interruptAt = "exec convex import --prod --replace-all -y " + (await store.readRecords())[0].backupPath
    await expect(restore()).rejects.toThrow(RESTORE_INTERRUPTED)
    expect(lines.join("\n")).toContain(RESTORE_INTERRUPTED)
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", lastStep: "import" })
    expect(calls.filter((c) => c.args[0] === "deploy:backend")).toHaveLength(1)
    await expect(restore()).rejects.toThrow(RESTORE_PENDING)
    calls = []; lines = []
    expect((await restore({ number: undefined, choose: async () => { throw Error("must not ask") } })).outcome).toBe("restored")
    expect(snapshots).toHaveLength(2)
    expect(calls.some((c) => c.args[0] === "deploy:backend")).toBe(true)
    expect(await readMarker(store)).toBeNull()
  })

  test.each(["exit", "SIGINT", "SIGTERM"])("%s cleanup ignores unlink failures and preserves the restore message", async (signal) => {
    const result = restore({
      runner: async (command, args, options) => {
        if (args.includes("import")) {
          const before = [...lines]
          vi.mocked(unlinkSync).mockImplementationOnce(() => { throw Object.assign(new Error("cleanup refused"), { code: "EACCES" }) })
          expect(() => signals.emit(signal)).not.toThrow()
          expect(unlinkSync).toHaveBeenLastCalledWith(join(store.directory, "restore-comparison.tmp"))
          expect(lines).toEqual(signal === "exit" ? before : [...before, RESTORE_INTERRUPTED])
        }
        return runner(command, args, options)
      },
    })
    if (signal === "exit") {
      await expect(result).resolves.toMatchObject({ outcome: "restored" })
      expect(lines.at(-1)).toMatch(/^Restore finished\. The version of .+ \(number 1\) is online again, and saving and messaging are available\. Sign in again if prompted\. This restore is saved as the version of .+ \(number 4\)\.$/)
    } else await expect(result).rejects.toThrow(RESTORE_INTERRUPTED)
    expect(lines.join("\n")).not.toContain("cleanup refused")
    if (signal === "exit") expect(await readMarker(store)).toBeNull()
    else expect(await readMarker(store)).toMatchObject({ phase: "restoring", lastStep: "import" })
    expect(signals.listenerCount(signal)).toBe(0)
  })

  test.each([1, 3])("keepBackups %s: refused tries of site:prod after a restore keep the backup from before the restore, and the one that site:restore takes", async (keep) => {
    await writeFile(join(root, "formulacms.versions.json"), JSON.stringify({ keepBackups: keep }))
    await mkdir(join(root, "convex/_generated"), { recursive: true })
    for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "fixture")
    await mkdir(join(root, "lib/blocks"), { recursive: true })
    await writeFile(join(root, "lib/blocks/blocks.manifest.json"), JSON.stringify([{ type: "rich-text", label: "Rich text",
      description: "Fixture", icon: "Box", group: "Fixture", origin: "system", admission: { exempt: [] } }]))
    await restore({ number: 1 })
    const records = await store.readRecords()
    const beforeRestore = records.find((row) => row.kind === "backup")!.backupPath
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(pushSite({ root, home, env: { NODE_ENV: "test" }, runner, print: () => {},
        readZip: async () => backupOf(livePage("home", "en", "Home", ["hero"])) })).rejects.toThrow("Your site was not put online")
      expect((await readdir(store.backupsPath)).length).toBeLessThanOrEqual(keep + 3)
    }
    expect((await lstat(beforeRestore)).isFile()).toBe(true)
    calls = []
    expect((await restore({ number: undefined })).outcome).toBe("restored")
    expect(calls.find((call) => call.args.includes("import"))?.args).toContain(records[1].backupPath)
  })

  describe("downloads and backups from before a restore, after later runs", () => {
    const keep = 2
    const zips = () => readdir(store.backupsPath)
    const exists = async (path: string) => (await zips()).includes(basename(path))
    const download = async () => { answer = "d"; expect((await restore()).outcome).toBe("downloaded"); answer = "r" }
    /** What a run of site:prod that is refused after its backup leaves. */
    const refusedRun = async () => {
      const backupPath = store.newBackupPath()
      await writeFile(backupPath, "synthetic backup", { mode: 0o600 })
      await store.retainBackups(keep, [backupPath])
      await store.append({ kind: "push", utcTime: new Date().toISOString(), commitSha: liveSha, backend, vercelProjectId: "prj_fixture",
        backupPath, deploymentUrl: null, steps: { backup: "passed", backend: "not_run", pages: "not_run" } })
    }
    beforeEach(async () => {
      await writeFile(join(root, "formulacms.versions.json"), JSON.stringify({ keepBackups: keep }))
      const original = (await store.readRecords()).map((row) => row.backupPath)
      // The live site has a page that the chosen version does not have, so "d" is offered.
      readZip.mockImplementation(async (path?: string) => original.includes(path!) ? empty
        : new Map([["pages", new Map([["new", { _id: "new", _creationTime: 1 }]])]]))
    })

    const saved = async () => (await store.readRecords()).filter((row) => row.kind === "backup").map((row) => row.backupPath)
    const runs = async () => { for (let i = 0; i <= keep + 2; i++) await refusedRun() }
    const allStay = async (count: number) => {
      expect(await saved()).toHaveLength(count)
      for (const path of await saved()) expect(await exists(path)).toBe(true)
    }

    // The owner downloads, deletes an inbox message and restores: only the download still has the message.
    test.each(["restored", "undone"])("a download stays after a restore that was %s", async (outcome) => {
      await download()
      if (outcome === "undone") pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "not set up", "non-public"))
      expect((await restore()).outcome).toBe(outcome)
      await runs()
      await allStay(2)
    })

    test("a download stays after a restore that failed and was finished later", async () => {
      await download()
      pageChecks.mockRejectedValueOnce(new Error("page 500"))
      await expect(restore()).rejects.toThrow("page 500")
      await allStay(2)
      expect((await restore({ number: undefined })).outcome).toBe("restored")
      await runs()
      await allStay(2)
    })

    test("a download stays after a restore that failed before it changed the site", async () => {
      await download()
      fail = ["pull --yes"]
      await expect(restore()).rejects.toThrow("Vercel settings failed")
      await runs()
      await allStay(1)
    })

    test("all stay after two restores and several downloads, and the older backups of runs go", async () => {
      await restore()
      for (let i = 0; i < 3; i++) await download()
      await restore()
      await runs()
      await allStay(5)
      // Beside these five and the newest runs: the version online and the one for site:restore.
      expect((await zips()).length).toBeLessThanOrEqual(5 + keep + 2)
    })

    test("a list of versions that 0.5.11 wrote keeps them too", async () => {
      const [first, second, downloaded, before] = Array.from({ length: 4 }, () => store.newBackupPath())
      for (const path of [first, second, downloaded, before]) await writeFile(path, "synthetic backup", { mode: 0o600 })
      const row = (number: number, kind: string, commitSha: string, backupPath: string, steps: object) => JSON.stringify({
        kind, utcTime: `2026-12-2${number}T10:00:00.000Z`, commitSha, backend, vercelProjectId: "prj_fixture", backupPath,
        deploymentUrl: "https://live.vercel.app", steps, number })
      const pushed = { checks: "passed", backup: "passed", backend: "passed", pages: "passed" }
      await writeFile(store.recordsPath, [row(1, "push", chosenSha, first, pushed), row(2, "push", liveSha, second, pushed),
        row(3, "backup", liveSha, downloaded, { backup: "passed" }), row(4, "backup", liveSha, before, { backup: "passed" }),
        row(5, "restore", chosenSha, first, { "restoring.import": "passed", backend: "passed", pages: "passed" })].join("\n") + "\n", { mode: 0o600 })
      await runs()
      expect([await exists(downloaded), await exists(before)]).toEqual([true, true])
    })
  })

  test("site:prod refuses the same pending marker", async () => {
    await mkdir(join(root, "convex/_generated"), { recursive: true })
    for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "fixture")
    await writeMarker(store, { chosenRecordNumber: 1, freshBackupPath: (await store.readRecords())[1].backupPath,
      liveCommitSha: liveSha, phase: "restoring", lastStep: "import", worktrees: [] }, true)
    await expect(pushSite({ root, home, env: { NODE_ENV: "test" }, runner, print: () => {} })).rejects.toThrow(RESTORE_PENDING)
    expect(snapshots).toHaveLength(0)
  })

  test("failed page checks keep the marker and never record success", async () => {
    pageChecks.mockRejectedValueOnce(new Error("page 500"))
    await expect(restore()).rejects.toThrow("page 500")
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", lastStep: "page-checks" })
    expect((await store.readRecords()).some((r) => r.kind === "restore")).toBe(false)
  })

  test.each([false, true].flatMap((resume) => [false, true].map((notSetUp) => ({ resume, notSetUp }))))(
    "non-public page immediately undoes (pages-only resume: $resume, backend not set up: $notSetUp)", async ({ resume, notSetUp }) => {
    if (resume) {
      fail = ["build --prod"]
      await expect(restore()).rejects.toThrow("Page build failed")
      calls = []; lines = []
    }
    const path = notSetUp ? "/docs/setup/" : resume ? "/sign-in" : "/setup"
    const fetchPage = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: path } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    pageChecks.mockImplementationOnce((options) => checkPages({ ...options,
      loadConfig: async () => ({ defaultLocale: "en", enabledLocales: ["en"], siteUrl: "https://site.example",
        onboardingCompletedAt: notSetUp ? null : undefined }), fetchPage }))
    const result = await restore({ number: resume ? undefined : 1 })
    expect(result).toMatchObject({ outcome: "undone", record: { commitSha: liveSha, backupPath: snapshots[1] } })
    const failureLine = lines.findIndex((line) => line.includes(`the site sent visitors to ${notSetUp ? "/setup" : path}`))
    expect(failureLine).toBeGreaterThanOrEqual(0)
    expect(lines[failureLine]).toContain("The restore is not complete.")
    expect(lines[failureLine + 1]).toBe("Restore did not pass. Undoing it with the pre-restore backup…")
    expect(calls.filter((c) => c.args.includes("import")).map((c) => c.args.at(-1)))
      .toEqual(resume ? [snapshots[1]] : [(await store.readRecords())[0].backupPath, snapshots[1]])
    expect(await readMarker(store)).toBeNull()
  })

  test.each([
    { check: "home:en", message: "page 500" }, { check: "home:fr", message: "network failure" },
    { check: "home:en", message: "timeout" }, { check: "public-languages", message: "config unavailable" },
    { check: "page-checks", message: "unexpected check error" },
  ])("$message stops once, then the same $check undoes on resume", async ({ check, message }) => {
    const failure = check === "page-checks" ? new Error(message) : new PageCheckError(check, message)
    pageChecks.mockRejectedValueOnce(failure)
    await expect(restore()).rejects.toThrow(message)
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", failedPageCheck: check })
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to finish it.")
    expect(lines).not.toContain("Restore did not pass. Undoing it with the pre-restore backup…")
    calls = []; lines = []
    pageChecks.mockRejectedValueOnce(check === "page-checks" ? new Error("different details") : new PageCheckError(check, "different details"))
    expect((await restore({ number: undefined })).outcome).toBe("undone")
    expect(calls.filter((c) => c.args.includes("import")).map((c) => c.args.at(-1))).toEqual([snapshots[1]])
    expect(lines.filter((line) => line === "Restore did not pass. Undoing it with the pre-restore backup…")).toHaveLength(1)
    expect(await readMarker(store)).toBeNull()
  })

  test.each(["home:fr", "public-languages"])("a different check/language %s is a new first failure", async (check) => {
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "first failure"))
    await expect(restore()).rejects.toThrow("first failure")
    calls = []; lines = []
    pageChecks.mockRejectedValueOnce(new PageCheckError(check, "second failure"))
    await expect(restore({ number: undefined })).rejects.toThrow("second failure")
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", failedPageCheck: check })
    expect(calls.some((c) => c.args[0] === "deploy:backend" || c.args.includes("import"))).toBe(false)
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to finish it.")
    pageChecks.mockRejectedValueOnce(new PageCheckError(check, "same check again"))
    expect((await restore({ number: undefined })).outcome).toBe("undone")
  })

  test("a passing check clears failure history before interruption, so the same later failure gets a first retry", async () => {
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:fr", "first failure"))
    await expect(restore()).rejects.toThrow("first failure")
    expect(await readMarker(store)).toMatchObject({ failedPageCheck: "home:fr" })
    const persist = markerModule.writeMarker
    let interruptAfterPass = true
    vi.spyOn(markerModule, "writeMarker").mockImplementation(async (...args) => {
      await persist(...args)
      if (interruptAfterPass && args[1].lastStep === "page-checks" && args[1].failedPageCheck === undefined) {
        interruptAfterPass = false
        signals.emit("SIGINT")
      }
    })
    await expect(restore({ number: undefined })).rejects.toThrow(RESTORE_INTERRUPTED)
    expect(interruptAfterPass).toBe(false)
    expect(await readMarker(store)).not.toHaveProperty("failedPageCheck")
    expect((await store.readRecords()).some((row) => row.kind === "restore")).toBe(false)
    calls = []; lines = []
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:fr", "later failure"))
    await expect(restore({ number: undefined })).rejects.toThrow("later failure")
    expect(await readMarker(store)).toMatchObject({ phase: "restoring", failedPageCheck: "home:fr" })
    expect(calls.some((call) => call.args[0] === "deploy:backend" || call.args.includes("import"))).toBe(false)
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to finish it.")
    expect(lines).not.toContain("Restore did not pass. Undoing it with the pre-restore backup…")
  })

  test("a transient failure followed by a passing resume finishes without undo", async () => {
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:fr", "transient"))
    await expect(restore()).rejects.toThrow("transient")
    calls = []; lines = []
    expect((await restore({ number: undefined })).outcome).toBe("restored")
    expect(siteSteps()).toEqual(["pages build", "pages deploy", "open"])
    expect(await readMarker(store)).toBeNull()
    expect(lines).not.toContain("Restore did not pass. Undoing it with the pre-restore backup…")
  })

  test.each([false, true].flatMap((resume) => [
    { path: "/setup", onboardingCompletedAt: undefined }, { path: "/setup/", onboardingCompletedAt: undefined },
    { path: "/docs/setup/", onboardingCompletedAt: null },
  ].map((entry) => ({ resume, ...entry }))))(
    "undo ending at $path finishes (pages-only resume: $resume)", async ({ resume, path, onboardingCompletedAt }) => {
    const setupPage = (options: Parameters<NonNullable<RestoreOptions["pageChecks"]>>[0]) => checkPages({ ...options,
      loadConfig: async () => ({ defaultLocale: "en", enabledLocales: ["en"], siteUrl: "https://site.example", onboardingCompletedAt }),
      fetchPage: vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: path } }))
        .mockResolvedValueOnce(new Response(null, { status: 200 })),
    })
    pageChecks.mockImplementationOnce(setupPage)
    if (resume) {
      pageChecks.mockRejectedValueOnce(new Error("undo page unavailable"))
      await expect(restore()).rejects.toThrow("undo page unavailable")
      expect(await readMarker(store)).toMatchObject({ phase: "undoing", lastStep: "page-checks", backendComplete: true })
      expect(lines.at(-1)).toBe("Run `pnpm site:restore` to try the pages again.")
      calls = []; lines = []
    }
    pageChecks.mockImplementationOnce(setupPage)
    const result = await restore({ number: resume ? undefined : 1 })
    expect(result).toMatchObject({ outcome: "undone", record: { commitSha: liveSha, backupPath: snapshots[1],
      deploymentUrl: "https://restored.vercel.app", steps: { "undoing.page-checks": "passed", pageChecks: "passed" } } })
    expect((await store.readRecords()).filter((row) => row.kind === "restore")).toEqual([result.record])
    expect(await readMarker(store)).toBeNull()
    expect(await readdir(join(store.directory, "work"))).toEqual([])
    expect(lines).toContain("The site before this restore was not set up yet. Open https://site.example/setup to finish setting it up.")
    expect(lines.at(-1)).toBe(`The restore was undone. The pre-restore code and data are back. ${PAUSE_TEXT.undone} ${PAUSE_TEXT.signIn}`)
    expect(calls.filter((c) => c.args.includes("import"))).toHaveLength(resume ? 0 : 2)
  })

  test.each(["/sign-in", "other"] as const)("an undo page failure (%s) stays undoing and retries pages only", async (failure) => {
    const undoPage = (options: Parameters<NonNullable<RestoreOptions["pageChecks"]>>[0]) => {
      if (failure === "other") throw new PageCheckError("home:en", "undo pages failed")
      return checkPages({ ...options,
        loadConfig: async () => ({ defaultLocale: "en", enabledLocales: ["en"], siteUrl: "https://site.example" }),
        fetchPage: vi.fn<typeof fetch>()
          .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: failure } }))
          .mockResolvedValueOnce(new Response(null, { status: 200 })),
      })
    }
    const message = failure === "other" ? "undo pages failed" : "the site sent visitors to /sign-in"
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:en", "restored site is setup", "non-public"))
      .mockImplementationOnce(undoPage)
    await expect(restore()).rejects.toThrow(message)
    expect(await readMarker(store)).toMatchObject({ phase: "undoing", lastStep: "page-checks", backendComplete: true })
    expect(await readMarker(store)).not.toHaveProperty("failedPageCheck")
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to try the pages again.")
    expect(calls.filter((c) => c.args.includes("import"))).toHaveLength(2)
    expect(lines.filter((line) => line === "Restore did not pass. Undoing it with the pre-restore backup…")).toHaveLength(1)
    calls = []; lines = []
    pageChecks.mockImplementationOnce(undoPage)
    await expect(restore({ number: undefined })).rejects.toThrow(message)
    expect(await readMarker(store)).toMatchObject({ phase: "undoing", lastStep: "page-checks", backendComplete: true })
    expect(lines.at(-1)).toBe("Run `pnpm site:restore` to try the pages again.")
    expect(calls.some((c) => c.args[0] === "deploy:backend" || c.args.includes("import"))).toBe(false)
    expect((await restore({ number: undefined })).outcome).toBe("undone")
    expect(await readMarker(store)).toBeNull()
  })

  test("refuses malformed saved check identities without discarding recovery state", async () => {
    pageChecks.mockRejectedValueOnce(new PageCheckError("home:fr", "page failed"))
    await expect(restore()).rejects.toThrow("page failed")
    const marker = (await readMarker(store))!
    await writeFile(store.markerPath, JSON.stringify({ ...marker, failedPageCheck: { locale: "fr" } }))
    await expect(restore({ number: undefined })).rejects.toThrow("marker is invalid")
    expect(await readFile(store.markerPath, "utf8")).toContain('"failedPageCheck":{"locale":"fr"}')
  })

  test("malformed markers and outside cleanup paths refuse without erasing recovery state", async () => {
    await writeFile(store.markerPath, JSON.stringify({ chosenRecordNumber: 1, freshBackupPath: "/outside.zip", liveCommitSha: liveSha, phase: "restoring", lastStep: "import", worktrees: [root] }))
    await expect(restore({ number: undefined })).rejects.toThrow("marker is invalid")
    expect(snapshots).toHaveLength(0)
    expect(await readFile(store.markerPath, "utf8")).toContain("/outside.zip")
  })
})
