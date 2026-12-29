import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { basename, join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { PushStore, RESTORE_PENDING, parseKeepBackups, readKeepBackups, type PushRecord } from "./store"

let fixture: string
let root: string
let home: string
const backend = { deploymentName: "test-site", url: "https://test-site.convex.cloud" }
const record = (backupPath: string): Omit<PushRecord, "number"> => ({
  kind: "push", utcTime: "2026-12-04T19:00:00.000Z", commitSha: "a".repeat(40), backend,
  vercelProjectId: "prj_fixture", backupPath, deploymentUrl: "https://fixture.vercel.app",
  steps: { checks: "passed", backup: "passed", backend: "passed", pages: "passed" },
})
const createStore = () => PushStore.create({ root, home, backend, vercelProjectId: "prj_fixture" })

beforeEach(async () => {
  // Production policy also applies to tests: backup bytes never go under /tmp.
  fixture = await realpath(await mkdtemp(join(homedir(), ".formulacms-push-test-")))
  root = join(fixture, "app")
  home = join(fixture, "home")
  await mkdir(root)
  await mkdir(home)
})
afterEach(async () => { await rm(fixture, { recursive: true, force: true }) })

describe("private push records and backup retention", () => {
  test("keeps store folder names build-safe without changing safe identities", async () => {
    const directories = []
    for (const [deploymentName, component] of [
      ["127.0.0.1:3910", "127.0.0.1_3910-2b92fce1"],
      ["happy-otter-123", "happy-otter-123"],
      ["a:b", "a_b-6783a31e"],
      ["a_b", "a_b"],
      ["a/b", "a_b-c14cddc0"],
      ["a%b", "a_b-c6332f10"],
      ["a b", "a_b-c8687a08"],
    ]) {
      const store = await PushStore.create({
        root, home, vercelProjectId: "prj_fixture",
        backend: { deploymentName, url: "http://127.0.0.1:3910" },
      })
      expect(store.directory).toBe(join(home, ".formulacms", `prj_fixture--${component}`))
      expect(basename(store.directory)).toMatch(/^[A-Za-z0-9._-]+$/)
      expect(basename(store.directory)).not.toMatch(/[%:/]/)
      directories.push(store.directory)
    }
    expect(new Set(directories).size).toBe(directories.length)
    await expect(PushStore.create({ root, home, backend, vercelProjectId: "prj:fixture" })).rejects.toThrow("required")
  })

  test("keeps monotonic JSONL records and private folders/files outside the app", async () => {
    const store = await createStore()
    expect(store.directory).toBe(join(home, ".formulacms/prj_fixture--test-site"))
    expect(await store.readRecords()).toEqual([])
    const backup = store.newBackupPath()
    await writeFile(backup, "fixture backup", { mode: 0o600 })
    expect(await store.finishBackup(backup)).toBe(14)
    expect((await store.append(record(backup))).number).toBe(1)
    expect((await store.append({ ...record(backup), kind: "backup" })).number).toBe(2)
    expect((await store.readRecords()).map((r) => r.number)).toEqual([1, 2])
    expect((await readFile(store.recordsPath, "utf8")).trimEnd().split("\n")).toHaveLength(2)
    for (const folder of [join(home, ".formulacms"), store.directory, store.backupsPath]) {
      expect((await lstat(folder)).mode & 0o777).toBe(0o700)
    }
    expect((await lstat(store.recordsPath)).mode & 0o777).toBe(0o600)
    expect((await lstat(backup)).mode & 0o777).toBe(0o600)
    await chmod(store.recordsPath, 0o644)
    await store.readRecords()
    expect((await lstat(store.recordsPath)).mode & 0o777).toBe(0o600)
  })

  test("retains the newest backups, leaves unrelated files alone and can protect a restore backup", async () => {
    const store = await createStore()
    const backups = []
    for (let i = 1; i <= 12; i++) {
      const path = join(store.backupsPath, `fixture-${i}.zip`)
      await writeFile(path, "fixture")
      await utimes(path, i, i)
      backups.push(path)
    }
    for (const path of backups) await store.append(record(path))
    await writeFile(join(store.backupsPath, "notes.txt"), "fixture")
    await store.retainBackups(10)
    expect((await readdir(store.backupsPath)).filter((p) => p.endsWith(".zip"))).toHaveLength(10)
    await store.retainBackups(1, [backups[2]])
    expect(await readdir(store.backupsPath)).toEqual(expect.arrayContaining(["fixture-12.zip", "fixture-3.zip", "notes.txt"]))
    expect(await readdir(store.backupsPath)).toHaveLength(3)
  })

  test("deletes no backup while the list of versions cannot be read", async () => {
    const store = await createStore()
    await writeFile(store.recordsPath, "{")
    for (let i = 0; i < 3; i++) await writeFile(store.newBackupPath(), "fixture")
    await store.retainBackups(1)
    expect(await readdir(store.backupsPath)).toHaveLength(3)
  })

  test("refuses while any restore marker exists", async () => {
    const store = await createStore()
    await store.assertNoRestore()
    await writeFile(store.markerPath, "{}", { mode: 0o600 })
    await expect(store.assertNoRestore()).rejects.toThrow(RESTORE_PENDING)
  })

  test.each(["{", "null\n", '{"number":1}\n'])("refuses malformed records rather than overwriting them", async (source) => {
    const store = await createStore()
    await writeFile(store.recordsPath, source)
    await expect(store.readRecords()).rejects.toThrow("The list of your versions cannot be read")
    await expect(store.append(record(store.newBackupPath()))).rejects.toThrow()
    expect(await readFile(store.recordsPath, "utf8")).toBe(source)
  })

  test("refuses a broken record sequence", async () => {
    const store = await createStore()
    await writeFile(store.recordsPath, JSON.stringify({ ...record(store.newBackupPath()), number: 2 }) + "\n")
    await expect(store.readRecords()).rejects.toThrow("cannot be read")
  })

  test("refuses symlinked folders, records and backups", async () => {
    const elsewhere = join(fixture, "elsewhere")
    await mkdir(elsewhere)
    await symlink(elsewhere, join(home, ".formulacms"))
    await expect(createStore()).rejects.toThrow("not a link")
    await rm(join(home, ".formulacms"))
    const store = await createStore()
    const file = join(elsewhere, "fixture.txt")
    await writeFile(file, "private fixture")
    await symlink(file, store.recordsPath)
    await expect(store.append(record(store.newBackupPath()))).rejects.toThrow("not a link")
    const backup = store.newBackupPath()
    await symlink(file, backup)
    await expect(store.finishBackup(backup)).rejects.toThrow("not a link")
    await expect(store.retainBackups(10)).rejects.toThrow("not a link")
    expect(await readFile(file, "utf8")).toBe("private fixture")
  })

  test("refuses a backup inside the repository or under temporary storage", async () => {
    await expect(PushStore.create({ root: home, home, backend, vercelProjectId: "prj_fixture" })).rejects.toThrow("outside the repository")
    const temporaryHome = await mkdtemp(join(tmpdir(), "site-push-refusal-"))
    try {
      await expect(PushStore.create({ root, home: temporaryHome, backend, vercelProjectId: "prj_fixture" })).rejects.toThrow("temporary folder")
    } finally { await rm(temporaryHome, { recursive: true, force: true }) }
    expect(await readdir(home)).toEqual([])
  })

  test("requires both project and deployment names and a nonempty export", async () => {
    await expect(PushStore.create({ root, home, backend, vercelProjectId: "" })).rejects.toThrow("required")
    await expect(PushStore.create({ root, home, backend: { ...backend, deploymentName: "" }, vercelProjectId: "prj_fixture" })).rejects.toThrow("required")
    const store = await createStore()
    const path = store.newBackupPath()
    await writeFile(path, "")
    await expect(store.finishBackup(path)).rejects.toThrow("empty backup")
    await expect(store.finishBackup(join(root, "outside.zip"))).rejects.toThrow("Invalid backup path")
  })
})

test("reads only the named retention setting with a default of ten", async () => {
  expect(await readKeepBackups(root)).toBe(10)
  expect(parseKeepBackups({})).toBe(10)
  await writeFile(join(root, "formulacms.versions.json"), '{"keepBackups":3}')
  expect(await readKeepBackups(root)).toBe(3)
})

test.each([null, [], "10", { keepBackups: null }, { keepBackups: 0 }, { keepBackups: -1 }, { keepBackups: 1.5 }, { keepBackups: "3" }, { other: 1 }, Object.create({ keepBackups: 3 })])(
  "refuses non-plain settings or invalid retention values", (value) => {
    expect(() => parseKeepBackups(value)).toThrow()
  }
)
