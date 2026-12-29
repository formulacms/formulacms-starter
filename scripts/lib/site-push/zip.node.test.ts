import { execFile } from "node:child_process"
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { diffBackups, readBackup, restoreWarning, type BackupRow, type BackupTables } from "./zip"
import { localTime } from "./store"
import { checkedCommand, runCommand } from "./process"

let root: string
beforeEach(async () => { root = await realpath(await mkdtemp(join(homedir(), ".formulacms-zip-test-"))) })
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }) })
const row = (id: string, fields: Record<string, unknown> = {}): BackupRow => ({ _id: id, _creationTime: 1000, ...fields })
const tables = (data: Record<string, BackupRow[]>): BackupTables => new Map(Object.entries(data).map(([name, rows]) => [name, new Map(rows.map((r) => [r._id, r]))]))
async function zip(entries: Record<string, string>) {
  const directory = join(root, "entries")
  await mkdir(directory, { recursive: true })
  for (const [name, text] of Object.entries(entries)) {
    await mkdir(dirname(join(directory, name)), { recursive: true })
    await writeFile(join(directory, name), text, { mode: 0o600 })
  }
  const path = join(root, "fixture.zip")
  // Standard-library fixture writer; production only requires unzip, not zip.
  await promisify(execFile)("python3", ["-c", "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED); [z.write(p, p) for p in sys.argv[2:]]; z.close()", path, ...Object.keys(entries)], { cwd: directory })
  return path
}

describe("export ZIP warning counts", () => {
  test("streams root and nested component tables, skipping metadata and schema files", async () => {
    const backup = await readBackup(await zip({
      "README.md": "Convex export metadata",
      "pages/documents.jsonl": JSON.stringify(row("p1")) + "\n" + JSON.stringify(row("p2")) + "\n",
      "pages/generated_schema.jsonl": '"uniform"',
      "_tables/documents.jsonl": '{"name":"pages"}\n',
      "_components/auth/_tables/documents.jsonl": '{}\n',
      "_components/auth/accounts/documents.jsonl": JSON.stringify(row("account")),
      "_components/auth/_components/rateLimiter/accounts/documents.jsonl": JSON.stringify(row("nested")),
      "_storage/documents.jsonl": JSON.stringify(row("image")),
      "_storage/image.jpg": "fixture bytes",
    }))
    expect([...backup.keys()]).toEqual(["pages", "_components/auth/accounts", "_components/auth/_components/rateLimiter/accounts", "_storage"])
    expect(backup.get("pages")?.size).toBe(2)
  })

  test.each(["other.txt", "snapshot/pages/documents.jsonl", "pages/other.json", "_components/auth/no-table.json", "pages/data[1].jsonl"])(
    "refuses unexpected layout: %s", async (name) => {
      await expect(readBackup(await zip({ [name]: "{}" }))).rejects.toThrow("Unexpected backup ZIP layout")
    }
  )
  test.each(["invalid-json", '{}', JSON.stringify(row("a")) + "\n" + JSON.stringify(row("a"))])(
    "refuses invalid or duplicate documents without printing their contents", async (text) => {
      await expect(readBackup(await zip({ "pages/documents.jsonl": text }))).rejects.toThrow(/Invalid.*backup document/)
    }
  )

  test("compares whole rows by ID, including removals and nested component tables", () => {
    const before = tables({ pages: [row("one"), row("removed")], "_components/a/events": [row("a")], "_components/a/_components/b/events": [row("b")] })
    const after = tables({ pages: [row("one", { value: 2 }), row("added")], "_components/a/events": [row("a")], "_components/a/_components/b/events": [row("b", { value: 1 })] })
    expect(diffBackups(before, after).tables).toEqual({
      pages: { added: 1, changed: 1, removed: 1 },
      "_components/a/events": { added: 0, changed: 0, removed: 0 },
      "_components/a/_components/b/events": { added: 0, changed: 1, removed: 0 },
    })
  })

  test("groups changed drafts and publication states by page, uses admin titles with content fallback", () => {
    const before = tables({ pages: [row("one"), row("two")], pageLocaleDrafts: [row("draft", { pageId: "one", value: 1 })], pageLocalePublicationStates: [row("state", { pageId: "two", adminTitle: "Old" })] })
    const after = tables({
      pages: [row("one"), row("two"), row("new", { content: { en: { title: "Team" } } })],
      pageLocaleDrafts: [row("draft", { pageId: "one", value: 2 }), row("fr", { pageId: "one" })],
      pageLocalePublicationStates: [row("state", { pageId: "two", adminTitle: "About" }), row("s1", { pageId: "one", adminTitle: "Home" })],
      formSubmissions: [row("message", { body: "PRIVATE MESSAGE", sender: "PRIVATE SENDER", _creationTime: 2000 })],
      _storage: [row("image")],
      media: [row("media", { storageId: "image", filename: "hero.jpg" })],
    })
    const diff = diffBackups(before, after)
    expect(diff.pagesAdded).toEqual(["Team"])
    expect(diff.pagesChanged.sort()).toEqual(["About", "Home"])
    expect(diff.messages).toBe(1)
    expect(diff.newestMessage).toBe(2000)
    const warning = restoreWarning({ number: 12, utcTime: "2026-12-04T10:20:00.000Z", commitSha: "a".repeat(40) }, diff)
    expect(warning).toContain("Pages added: 1 (Team)")
    expect(warning).toContain("Pages changed since then (their changes will be lost): 2")
    expect(warning).toContain("Contact messages: 1 (newest")
    expect(warning).toContain("Images: 1 (hero.jpg)")
    expect(warning).toContain("Sign-in: the password from that version comes back. If you changed it since then, sign in with the old one.")
    expect(warning).not.toMatch(/PRIVATE/)
  })

  test("names each own table that changed, with its counts and no value of a row; other tables and unchanged ones give no line", () => {
    const before = tables({ bookings: [row("a"), row("b"), row("gone")], days: [row("d")], authSessions: [row("s")] })
    const after = tables({ bookings: [row("a", { name: "PRIVATE NAME" }), row("b"), row("c"), row("e")], days: [row("d")], authSessions: [row("s", { n: 2 }), row("t")] })
    const record = { number: 1, utcTime: "2026-12-04T10:20:00.000Z", commitSha: "a".repeat(40) }
    const warning = restoreWarning(record, diffBackups(before, after), ["bookings", "days", "empty"])
    // The last line of the list: menus and settings have no line of their own.
    const rest = "  Everything else that you changed in the admin since then also goes back, such as menus and settings."
    expect(warning).toContain(`  Images: 0\n  Your table bookings: 2 added, 1 changed, 1 removed\n${rest}\n\n`)
    expect(warning).not.toMatch(/PRIVATE|days|empty|authSessions/)
    const engineOnly = diffBackups(tables({ bookings: [row("a")], authSessions: [] }), tables({ bookings: [row("a")], authSessions: [row("s")] }))
    expect(restoreWarning(record, engineOnly, ["bookings"])).not.toContain("Your table")
  })

  test("caps title output at two, removes terminal control codes and preserves blank/no-change warning", () => {
    const diff = diffBackups(tables({}), tables({ pages: [row("1"), row("2"), row("3")] }))
    diff.pagesAdded = ["Home\u001b[31m", "Team", "SECRET THIRD TITLE"]
    const record = { number: 1, utcTime: "2026-12-04T10:20:00.000Z", commitSha: "a".repeat(40) }
    const warning = restoreWarning(record, diff)
    expect(warning).toContain("Pages added: 3")
    expect(warning).not.toContain("SECRET THIRD TITLE")
    expect(warning).not.toContain("\u001b")
    const empty = restoreWarning(record, diffBackups(tables({}), tables({})))
    expect(empty).toContain("Nothing was added or changed since that version.")
    expect(empty).not.toContain("Download them first")
    expect(empty).not.toContain("Everything else")
    expect(empty).toContain("r  Restore anyway")
  })

  test("formats the real weekday and local time with the approved punctuation and ordinary spaces", () => {
    const DateTimeFormat = Intl.DateTimeFormat
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
      return new DateTimeFormat(locale, { ...options, timeZone: "America/Toronto" })
    })
    vi.useFakeTimers({ now: new Date("2026-12-12T15:20:00Z"), toFake: ["Date"] })
    const warning = restoreWarning({ number: 1, utcTime: "2026-12-04T15:20:00Z", commitSha: "a".repeat(40) }, diffBackups(tables({}), tables({})))
    expect(warning.split("\n")[0]).toBe("Restore the code and data of the version of Fri Dec 4, 10:20 (number 1), commit aaaaaaa?")
    vi.setSystemTime(new Date("2026-12-10T15:20:00Z"))
    expect(localTime("2026-12-04T15:20:00Z")).toBe("Fri 10:20")
    vi.setSystemTime(new Date("2027-01-02T15:20:00Z"))
    expect(localTime("2026-12-31T15:20:00Z")).toBe("Thu Dec 31, 2026, 10:20")
    vi.useRealTimers()
  })
})

// Rehearsal only: set this to a throwaway backend's loopback URL and supply
// CONVEX_SELF_HOSTED_ADMIN_KEY in the environment. Never use a hosted backend.
const realZipBackend = process.env.FORMULACMS_REAL_ZIP_BACKEND
test.skipIf(!realZipBackend)(
  realZipBackend
    ? "reads a real export ZIP from the throwaway LOCAL backend"
    : "NOT_RUN: real export ZIP needs FORMULACMS_REAL_ZIP_BACKEND (throwaway LOCAL backend)",
  async () => {
    let backend: URL
    try { backend = new URL(realZipBackend!) }
    catch { throw new Error("FORMULACMS_REAL_ZIP_BACKEND must be a loopback backend URL.") }
    if (backend.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(backend.hostname) ||
      backend.username || backend.password || backend.pathname !== "/" || backend.search || backend.hash) {
      throw new Error("The real ZIP test only exports from a throwaway LOCAL loopback backend.")
    }
    const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY
    if (!adminKey) throw new Error("The real ZIP test needs CONVEX_SELF_HOSTED_ADMIN_KEY.")
    await chmod(root, 0o700)
    const path = join(root, "real-export.zip")
    const envFile = join(root, "backend.env")
    try {
      // An explicit env file isolates CLI target selection from the source
      // checkout's .env files and any inherited cloud deployment selectors.
      await writeFile(envFile, `CONVEX_SELF_HOSTED_URL=${backend.origin}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${JSON.stringify(adminKey)}\n`, { mode: 0o600 })
      await checkedCommand(runCommand, "Real LOCAL export", "pnpm", [
        "exec", "convex", "export", "--env-file", envFile,
        "--include-file-storage", "--path", path,
      ], { cwd: process.cwd(), env: process.env, privateFiles: true })
      await chmod(path, 0o600)
      console.log(`Real export ZIP: ${path} (${(await stat(path)).size} bytes)`)
      const backup = await readBackup(path)
      expect(backup.has("pages")).toBe(true)
      expect([...backup.keys()].some((name) => name.startsWith("_components/"))).toBe(true)
      expect(diffBackups(backup, backup).hasChanges).toBe(false)
    } finally {
      await rm(path, { force: true })
      await rm(envFile, { force: true })
    }
  },
  120_000,
)
