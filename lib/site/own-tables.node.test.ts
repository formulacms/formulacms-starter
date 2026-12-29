import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { manifestToRegistrations, readManifest, syncRegistration } from "@/lib/blocks/authoring/registration"
import schema from "@/convex/schema"
import { copyLibraryPaths, writeFixturePlace } from "@/test-utils/fixture-place"
import { takenTableNames } from "./own-tables"

const LIST = "convex/lib/siteTables.generated.ts"
const bookings = 'import { defineTable } from "convex/server"\nimport { v } from "convex/values"\n\nexport default defineTable({ name: v.string(), pageId: v.id("pages") }).index("by_name", ["name"])\n'
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

async function site(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "own-tables-"))
  roots.push(root)
  writeFixturePlace(root, "child")
  await copyLibraryPaths(root, ["lib/blocks/blocks.manifest.json", LIST])
  const write = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  for (const path of ["convex/schema.ts", "convex/convex.config.ts"]) write(path, readFileSync(path, "utf8"))
  for (const [path, text] of Object.entries(files)) write(path, text)
  const regs = manifestToRegistrations(await readManifest(root))
  return { root, write, sync: () => syncRegistration(regs, { root, only: ["siteTables"] }), list: () => readFileSync(join(root, LIST), "utf8") }
}

test("a table file of the site goes into the list that the schema takes over, and convex/schema.ts stays the same", async () => {
  const { root, sync, list } = await site({ "site/tables/README.md": "", "site/tables/bookings.test.ts": "", "site/tables/bookings.ts": bookings, "site/tables/bookingDays.ts": bookings })
  expect((await sync()).files).toEqual([LIST])
  expect(list().split("\n").slice(1)).toEqual([
    'import table0 from "../../site/tables/bookingDays"',
    'import table1 from "../../site/tables/bookings"',
    "", "export const siteTables = {", "  bookingDays: table0,", "  bookings: table1,", "}", "",
  ])
  expect(readFileSync("convex/schema.ts", "utf8")).toContain("defineSchema({\n  ...siteTables,\n")
  expect(readFileSync(join(root, "convex/schema.ts"), "utf8")).toBe(readFileSync("convex/schema.ts", "utf8"))
})

test("without own tables the list is empty: no folder, or an empty one", async () => {
  const { root, sync, list } = await site()
  expect((await sync()).files).toEqual([])
  mkdirSync(join(root, "site/tables"), { recursive: true })
  expect((await sync()).files).toEqual([])
  expect(list()).toContain("export const siteTables = {}\n")
})

test("a name that formulacms has or keeps, or that is no table name, is refused with its file, and the list stays", async () => {
  const { sync, list } = await site(Object.fromEntries(["pages", "Pages", "pageLocaleDraftS", "rateLimiter", "aiPageJobs", "cmsBookings", "book-ings", "ok", "shop/orders"].map((name) => [`site/tables/${name}.ts`, bookings])))
  const before = list()
  const message = await sync().then(() => "", (error: Error) => error.message)
  const lines = message.split("\n")
  expect(lines[0]).toBe("Your own tables have a problem. Nothing was sent to Convex.")
  const line = (file: string) => lines.find((text) => text.startsWith(`  - site/tables/${file}: `))
  expect(line("pages.ts") ?? line("Pages.ts")).toBeTruthy()
  expect(line("pageLocaleDraftS.ts")).toBe('  - site/tables/pageLocaleDraftS.ts: the name "pageLocaleDraftS" is already used in convex/schema.ts. Give the file another name, and use that name in your functions.')
  for (const name of ["rateLimiter", "aiPageJobs"]) expect(line(`${name}.ts`)).toContain("is already used in convex/convex.config.ts")
  expect(line("cmsBookings.ts")).toContain('formulacms keeps every name that begins with "cms" for its own tables')
  for (const file of ["book-ings.ts", "shop"]) expect(line(file)).toContain("a table is one file directly in site/tables/, for example bookings.ts.")
  expect(line("ok.ts")).toBeUndefined()
  expect(list()).toBe(before)
})

test("the names in use are the tables of the schema and the components", () => {
  const taken = takenTableNames(process.cwd())
  const components = [...(/export declare const components: \{([\s\S]*?)\n\}/.exec(readFileSync("convex/_generated/api.d.ts", "utf8"))![1]!).matchAll(/^ {2}(\w+):/gm)].map(([, name]) => name!)
  expect(components).toContain("aiPageJobs")
  const own = [...readFileSync(LIST, "utf8").matchAll(/^ {2}(\w+): table/gm)].map(([, name]) => name!)
  const names = [...Object.keys(schema.tables).filter((name) => !own.includes(name)), ...components].map((name) => name.toLowerCase())
  expect([...taken.keys()].sort()).toEqual([...new Set(names)].sort())
})

test("a table file that goes away: the terminal names the table and the functions that still use it, and nothing is deleted", async () => {
  const functions = 'export const add = mutation({ handler: (ctx, args) => ctx.db.insert("bookings", args) })\nexport const label = "bookings"\nasync function rows(ctx: QueryCtx) {\n  return ctx.db\n    .query("bookings").take(9)\n}\nexport const seats = query({ handler: rows })\n'
  const { root, sync, list } = await site({ "site/tables/bookings.ts": bookings, "site/tables/notes.ts": bookings, "site/tables/days.ts": 'export default defineTable({ booking: v.id("bookings") })', "convex/bookings.ts": functions })
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    await sync()
    expect(warn).not.toHaveBeenCalled()
    for (const name of ["bookings", "notes"]) rmSync(join(root, `site/tables/${name}.ts`))
    await sync()
    expect(warn.mock.calls.map(([text]) => text)).toEqual([
      'The table "bookings" is not in site/tables/ any more. Nothing was deleted: its rows stay stored, but nothing checks them now. It is still used in convex/bookings.ts (add, rows), site/tables/days.ts. Take it out there, or put site/tables/bookings.ts back.',
      'The table "notes" is not in site/tables/ any more. Nothing was deleted: its rows stay stored, but nothing checks them now. No function that uses it was found.',
    ])
    expect(list()).not.toContain("bookings")
    expect(readFileSync(join(root, "convex/bookings.ts"), "utf8")).toBe(functions)
  } finally { warn.mockRestore() }
})
