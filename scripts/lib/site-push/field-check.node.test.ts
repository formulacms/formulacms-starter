import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { backupOf, livePage } from "./block-uses.fixture"
import { deleteRemovedWords } from "./own-computer"
import type { CommandRunner } from "./process"
import { pushSite } from "./push"
import type { BackupTables } from "./zip"

// The block "Event" of a site owner: its day is a choice today.
vi.mock("../../../convex/lib/blocks/index", async (importOriginal) => {
  const { withFixtureBlocks } = await import("../../../test-utils/fixture-blocks")
  const { group, list, select } = await import("../../../convex/lib/blocks/primitives")
  const { v } = await import("convex/values")
  const day = () => select({ options: ["Monday", "Friday"], default: "Monday" }).optional()
  const primary = group({ day: day(), stops: list(group({ day: day() })) })
  return withFixtureBlocks(await importOriginal(), { definitions: { event: {
    type: "event", primary, aiHint: { purpose: "An event.", fields: "day" },
    validator: v.object({ id: v.string(), type: v.literal("event"), enabled: v.boolean(), primary: primary.validator }),
  } as never } })
})

/** The block Rich text of the real code has no field Subtitle; the pages still hold one. */
const removal = { id: "2026-12-28-a1", block: "rich-text", path: "primary.subtitle", date: "2026-12-28" }
const block = (words: Record<string, unknown>) => ({ id: "h", type: "rich-text", enabled: true, primary: { heading: "Boats", ...words } })
const draft = (pageId: string, locale: string, words: Record<string, unknown>) =>
  ({ pageLocaleDrafts: [{ _id: `draft-${pageId}-${locale}`, pageId, locale, content: { title: pageId, blocks: [block(words)] } }] })
const published = (pageId: string, locale: string, title: string, words: Record<string, unknown>) => {
  const page = livePage(pageId, locale, title, ["rich-text"])
  page.pageLocalePublicationCandidates![0]!.payloadJson = JSON.stringify({ localized: { slug: pageId, content: { title, blocks: [block(words)] } } })
  return page
}

let folder: string, root: string, home: string
let calls: string[][], lines: string[], fail: string | undefined, pending: boolean
let tables: BackupTables
const print = (...line: unknown[]) => { lines.push(line.join(" ")) } // `console.log` also shows a second argument.
const readZip = async () => tables
const runner: CommandRunner = async (command, args) => {
  calls.push([command, ...args])
  if (fail && args.includes(fail)) return { code: 1, stdout: "" }
  if (command === "git") return { code: 0, stdout: args[0] === "status" ? "" : "b".repeat(40) }
  if (args.includes("function-spec")) return { code: 0, stdout: JSON.stringify({ url: "https://test-site.convex.cloud" }) }
  if (args.includes("export")) await writeFile(args[args.indexOf("--path") + 1]!, "backup", { mode: 0o600 })
  if (args.includes("cms/removedFields:pending")) return { code: 0, stdout: JSON.stringify(pending) }
  return { code: 0, stdout: command === "vercel" ? "https://fixture.vercel.app\n" : "" }
}
const push = () => pushSite({ root, home, env: { NODE_ENV: "test" }, runner, readZip, print })
const dev = (env: Record<string, string> = { CONVEX_DEPLOYMENT: "local:trips" }) =>
  deleteRemovedWords({ root, home, env: { NODE_ENV: "test", ...env }, runner, print })
const deletions = () => calls.filter((call) => call.includes("cms/removedFields:run"))
const files = async () => {
  const store = join(home, ".formulacms")
  return (existsSync(store) ? await readdir(store, { recursive: true }) : []).filter((name) => name.includes("backups/"))
}

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(homedir(), ".formulacms-field-check-test-")))
  root = join(folder, "app"); home = join(folder, "home")
  for (const path of [home, ...[".formulacms", ".vercel", "convex/_generated", "lib/blocks", "site"].map((name) => join(root, name))]) await mkdir(path, { recursive: true })
  await writeFile(join(root, "lib/blocks/blocks.manifest.json"), JSON.stringify(["rich-text", "event"].map((type) => (
    { type, label: type, description: "Fixture", icon: "Box", group: "Fixture", origin: "system", admission: { exempt: [] } }))))
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify({ format: 1, place: "child" }))
  await writeFile(join(root, ".vercel/project.json"), JSON.stringify({ projectId: "prj_fixture" }))
  for (const name of ["api.js", "api.d.ts", "server.js", "dataModel.d.ts"]) await writeFile(join(root, "convex/_generated", name), "//")
  calls = []; lines = []; fail = undefined; pending = true
  tables = backupOf(
    published("home", "en", "Home", { subtitle: "Three hours on the water" }), draft("home", "en", { subtitle: "Four hours" }),
    published("about", "fr", "About", { subtitle: "Trois heures" }), draft("old", "en", { subtitle: "Two hours" }),
    { pagePublicationPageStates: [{ pageId: "old", lifecycleState: "trashed" }], siteSettings: [{ enabledLocales: ["en", "fr"] }] })
})
afterEach(() => rm(folder, { recursive: true, force: true }))
const remove = (...removals: unknown[]) => writeFile(join(root, "site/removed-fields.json"), JSON.stringify(removals))

test("a push names the pages and deletes the words last, after the backup", async () => {
  await remove(removal)
  expect(await push()).toMatchObject({ steps: { pages: "passed", words: "passed" } })
  expect(calls.at(-1)).toEqual(["pnpm", "exec", "convex", "run", "--prod", "cms/removedFields:run", JSON.stringify({ removals: [removal] })])
  expect(lines).toContain(`The field "Subtitle" of the block "Rich Text" was removed. Its words will be deleted on 3 pages: Home (English), Untitled page (English, in Trash), About (French).`)
  expect(await files()).toHaveLength(1)
})

test("an update or a wrong merge that loses a field deletes nothing: the push names the pages and the line to add", async () => {
  expect((await push()).steps).not.toHaveProperty("words")
  expect(deletions()).toEqual([])
  const [line] = lines.filter((text) => text.includes("Subtitle"))
  expect(line).toContain(`The block "Rich Text" has no field "Subtitle" now, but there are words of it on 3 pages: Home (English), `)
  expect(line).toContain("They are not deleted. To show them, put the field back. If you only wanted another name, put the field back and change its label in fieldLabels. To delete them,")
  expect(line).toContain("when this file does not exist, create it with the line between [ and ]")
  expect(line).toMatch(/^The block .*\}$/)
  // The line that it prints works as it is.
  await writeFile(join(root, "site/removed-fields.json"), `[${line!.slice(line!.indexOf("{"))}]`)
  expect((await push()).steps).toMatchObject({ words: "passed" })
})

test("words and choices in a menu count as those of a page", async () => {
  const menu = (en: unknown[], fr: unknown[] = []) => ({ menus: [{ slug: "primary", nav: [{ id: "news", label: { en: "News" }, panel: { blocks: { en, fr } } }] }] })
  const event = { id: "e", type: "event", enabled: true, primary: { day: "Tuesday" } }
  await remove(removal)
  tables = backupOf(menu([block({ subtitle: "Three hours" })], [block({ subtitle: "Trois heures" })]))
  await push()
  expect(lines).toContain(`The field "Subtitle" of the block "Rich Text" was removed. Its words will be deleted on 2 menus: Main navigation, News (English), Main navigation, News (French).`)
  tables = backupOf(menu([event]))
  await expect(push()).rejects.toThrow('has no choice "Tuesday" now, but 1 menu uses it: Main navigation, News (English). Put the choice back, or pick another one on this menu first.')
  tables = backupOf(menu([event]), ...events(["Home", { day: "Tuesday" }]))
  await expect(push()).rejects.toThrow('but 2 places use it: Home (English), Main navigation, News (English). Put the choice back, or pick another one on these places first.')
})

test("a line that this backend did already deletes nothing again", async () => {
  await remove(removal)
  tables = backupOf({ pageLocaleDrafts: draft("home", "en", { subtitle: "Back again" }).pageLocaleDrafts, cmsRemovedFields: [{ ...removal, done: true }] })
  await push()
  expect(lines.join("\n")).toContain("They are not deleted.")
})

test("a type that is changed by hand stops the push before the first change; a field that nobody filled does not", async () => {
  tables = backupOf(draft("home", "en", { body: "" }))
  await push()
  calls = []
  tables = backupOf(draft("home", "en", { body: ["The boat"] }), published("about", "fr", "About", { body: 5 }))
  await expect(push()).rejects.toThrow('Your site was not put online. The field "Body" of the block "Rich Text" keeps its type. Add a new field with another name first, then remove this one. It has words on 2 pages: Untitled page (English), About (French). The live site was not changed.')
  expect(calls.some((call) => call.includes("deploy:backend"))).toBe(false)
})

/** Drafts of the block "Event" with these fields, one for each page. */
const events = (...pages: [pageId: string, primary: Record<string, unknown>][]) => pages.map(([pageId, primary]) => ({
  pages: [{ _id: pageId, slug: pageId }],
  pageLocalePublicationStates: [{ pageId, locale: "en", adminTitle: pageId }],
  pageLocaleDrafts: [{ pageId, locale: "en", content: { blocks: [{ id: "e", type: "event", enabled: true, primary }] } }],
}))
const changedLive = () => calls.some((call) => call.includes("deploy:backend"))

test("a choice that is gone while pages use it stops before the first change; only the words of today count", async () => {
  const about = livePage("about", "en", "About", ["event"], ["event"])
  const words = (day: string) => JSON.stringify({ localized: { slug: "about", content: { blocks: [{ id: "e", type: "event", enabled: true, primary: { day } }] } } })
  about.pageLocalePublicationCandidates![0]!.payloadJson = words("Sunday")
  about.pageLocalePublicationCandidates![1]!.payloadJson = words("Tuesday")
  tables = backupOf(...events(["Home", { day: "Tuesday" }], ["Tours", { stops: [{ itemId: "a", day: "Friday" }, { itemId: "b", day: "Saturday" }] }]), about)
  await expect(push()).rejects.toThrow('Your site was not put online. The field "Day" of the block "Event" has no choice "Tuesday" now, but 2 pages use it: Home (English), About (English). Put the choice back, or pick another one on these pages first. The field "Stops > Day" of the block "Event" has no choice "Saturday" now, but 1 page uses it: Tours (English). Put the choice back, or pick another one on this page first. The live site was not changed.')
  expect(changedLive()).toBe(false)
})

test("a text field that became a choice stops when its words are not one of the choices, and only then", async () => {
  tables = backupOf(...events(["Home", { day: "Every Sunday at 10" }]))
  await expect(push()).rejects.toThrow('has no choice "Every Sunday at 10" now, but 1 page uses it: Home (English).')
  expect(changedLive()).toBe(false)
  tables = backupOf(...events(["Home", { day: "Monday", stops: [{ itemId: "a", day: "Friday" }] }], ["Tours", { day: "" }], ["About", {}]))
  await push()
  expect(changedLive()).toBe(true)
})

test.each(["export", "deploy:backend", "deploy"])("a push that fails at %s deletes nothing", async (step) => {
  await remove(removal)
  fail = step
  await expect(push()).rejects.toThrow()
  expect(deletions()).toEqual([])
})

test("a broken file stops the push before the backend changes", async () => {
  await writeFile(join(root, "site/removed-fields.json"), "[<<<<<<< HEAD")
  await expect(push()).rejects.toThrow("site/removed-fields.json cannot be read. No words were deleted.")
  expect(calls.some((call) => call.includes("deploy:backend"))).toBe(false)
})

test("on the own computer the backup comes first; without it nothing is deleted", async () => {
  await remove(removal)
  fail = "export"
  await dev()
  expect(deletions()).toEqual([])
  expect(lines.at(-1)).toContain("The words of removed fields are not deleted")
  fail = undefined
  await dev()
  expect(calls.findIndex((call) => call.includes("export"))).toBeLessThan(calls.findIndex((call) => call.includes("cms/removedFields:run")))
  expect(lines.at(-1)).toContain("The words of the removed fields are deleted on this computer. The backup from before: ")
  // Once done there is no new backup at each start.
  pending = false; calls = []
  await dev()
  expect(calls.some((call) => call.includes("export"))).toBe(false)
})

test("a start of the dev server on a live backend, or on a site that never removed a field, does nothing", async () => {
  await dev()
  await remove(removal)
  for (const env of [{}, { CONVEX_DEPLOYMENT: "prod:trips" }, { CONVEX_DEPLOYMENT: "dev:trips", CONVEX_DEPLOY_KEY: "x" }] as Record<string, string>[]) await dev(env)
  expect(calls).toEqual([])
})
