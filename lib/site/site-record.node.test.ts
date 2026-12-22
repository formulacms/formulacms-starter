import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { appendMissing, applyAdditive } from "./additive"
import { type FirstCopyList, listProblems } from "./first-copy-list"
import { findGitCopy } from "./git-history"
import { makeOriginal, parseOriginal } from "./originals"
import { RecordFormatError, parseRecord, serializeRecord, unknownKindWarnings, writeFileDurably, writeRecord, type FirstCopyRecord } from "./record"
import { listModuleReferences, rewriteImports } from "./rewrite-imports"
import { shippedHash } from "./shipped-hash"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function tmp() {
  const root = mkdtempSync(join(tmpdir(), "site-record-"))
  roots.push(root)
  return root
}
function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
function git(root: string, ...args: string[]) {
  const result = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout
}

const record: FirstCopyRecord = {
  $format: 1,
  motherVersion: "1.2.3",
  items: [{
    kind: "part", name: "promo-strip", template: "promo-strip", origin: "first-copy", required: false,
    paths: ["site/parts/promo-strip.tsx"], assetPaths: ["public/parts/promo-strip.png"],
    original: "site/.formulacms/originals/part--promo-strip.json",
  }],
  deleted: [{ kind: "part", name: "old-strip", assetPaths: ["public/parts/old-strip.png"] }],
}

test("the record round trips to the same bytes, and the format has no timestamps or rule-set version", () => {
  const text = serializeRecord(record)
  expect(parseRecord(text)).toEqual(record)
  expect(serializeRecord(parseRecord(text))).toBe(text)
  expect(text).not.toMatch(/ruleSetVersion|madeAt|ownerPaths/)
})

type Loose = { $format: unknown; items: Record<string, unknown>[] }

test.each([
  ["a path outside site/", (value: Loose) => { value.items[0].paths = ["lib/x.ts"] }],
  ["a climbing path", (value: Loose) => { value.items[0].paths = ["site/../x.ts"] }],
  ["an inside-the-record path", (value: Loose) => { value.items[0].paths = ["site/.formulacms/first-copies.json"] }],
  ["an asset path that leaves the project", (value: Loose) => { value.items[0].assetPaths = ["../x.png"] }],
  ["the wrong original", (value: Loose) => { value.items[0].original = "site/.formulacms/originals/other.json" }],
  ["an unknown format", (value: Loose) => { value.$format = 2 }],
  ["a repeated item", (value: Loose) => { value.items.push(value.items[0]) }],
])("a record with %s is refused", (_name, change) => {
  const value = JSON.parse(serializeRecord(record)) as Loose
  change(value)
  expect(() => parseRecord(JSON.stringify(value))).toThrow(RecordFormatError)
})

test("an unknown kind is read, and warned about", () => {
  const value = JSON.parse(serializeRecord(record)) as Loose
  value.items[0].kind = "gadget"
  value.items[0].original = "site/.formulacms/originals/gadget--promo-strip.json"
  expect(unknownKindWarnings(parseRecord(JSON.stringify(value)))).toHaveLength(1)
})

test("an original keeps text as text and other bytes as base64, and checks its checksum", () => {
  const files = new Map([["site/a.ts", Buffer.from("héllo\n")], ["site/b.bin", Buffer.from([0xff, 0xfe, 0x00])]])
  const original = makeOriginal({ kind: "part", name: "x", origin: "block-creator", motherVersion: "1", files })
  expect(original.files["site/a.ts"].encoding).toBe("utf8")
  expect(original.files["site/b.bin"].encoding).toBe("base64")
  expect(parseOriginal(JSON.stringify(original)).sha256).toBe(original.sha256)
  expect(() => makeOriginal({ kind: "part", name: "x", origin: "owner", motherVersion: "1", files: new Map([["lib/a.ts", Buffer.alloc(1)]]) })).toThrow("not a file inside site/")
})

test("the additive step appends one block at the end, never edits a line, and does not count a comment as a name", () => {
  const spec = { file: "site/styles/tokens.css", selector: "[data-public-ui]", entries: [{ name: "--a", value: "1" }, { name: "--b", value: "2" }] }
  for (const existing of ["", "[data-public-ui] {\n  --a: 5;\n}\n", "x { --a:5 }"]) {
    const { text, added } = appendMissing(existing, spec)
    expect(text.startsWith(existing)).toBe(true)
    expect(added.map((entry) => entry.name)).toEqual(existing === "" ? ["--a", "--b"] : ["--b"])
  }
  expect(appendMissing("/* --b: 2; */\n", spec).added.map((entry) => entry.name)).toEqual(["--a", "--b"])
  expect(appendMissing("x { --a: 1; --b: 2 }\n", spec)).toEqual({ text: "x { --a: 1; --b: 2 }\n", added: [] })
  expect(() => appendMissing("", { ...spec, entries: [{ name: "bad", value: "1" }] })).toThrow("not a token name")
})

test("imports are rewritten from the file's own folder, whatever the quotes, and side-effect and dynamic imports too", () => {
  const source = [
    'import a from "./sibling"',
    "import type { B } from '../up/b'",
    'import "./styles.css"',
    'export { c } from "./c"',
    'const d = await import("./d")',
    'import react from "react"',
    'import e from "@/lib/utils"',
  ].join("\n")
  const out = rewriteImports(source, "convex/lib/blocks/hero.ts", { "@/convex/lib/blocks/sibling": "@/site/blocks/hero/sibling" })
  expect(out.split("\n")).toEqual([
    'import a from "@/site/blocks/hero/sibling"',
    "import type { B } from '@/convex/lib/up/b'",
    'import "@/convex/lib/blocks/styles.css"',
    'export { c } from "@/convex/lib/blocks/c"',
    'const d = await import("@/convex/lib/blocks/d")',
    'import react from "react"',
    'import e from "@/lib/utils"',
  ])
  expect(listModuleReferences("x.ts", source).map((reference) => reference.specifier)).toHaveLength(7)
  expect(() => rewriteImports('import x from "../../../../outside"', "a/b.ts")).toThrow("leaves the project")
})

test("a list with a bad path, a repeated target or a manifest entry without its manifest is a list mistake", () => {
  const item = { kind: "part", name: "p", template: "p", required: false, files: [{ to: "site/p.ts", content: "" }] }
  expect(listProblems({ items: [item], additive: [] })).toEqual([])
  const bad: FirstCopyList = {
    items: [
      { ...item, files: [{ to: "lib/p.ts", content: "" }] },
      { ...item, name: "q", files: [{ to: "site/p.ts", content: "" }, { to: "site/p.ts", from: "x.ts", content: "" }] },
      { ...item, name: "r", files: [{ to: "site/r.ts", content: "" }], manifestEntry: { list: "blocks", entry: {} } },
    ],
    additive: [],
  }
  const problems = listProblems(bad).join("\n")
  expect(problems).toContain("not a file path under site/")
  expect(problems).toContain("is made by two items")
  expect(problems).toContain("exactly one of from and content")
  expect(problems).toContain("not on the list")
})

test("B576: a child in a subfolder of a larger repository hashes its own committed file, not the top-level one", () => {
  const outer = tmp()
  git(outer, "init", "-q", "-b", "main")
  put(outer, "package.json", "{\"name\":\"the larger repository\"}\n")
  put(outer, "apps/child/package.json", "{\"name\":\"the child\"}\n")
  put(outer, "apps/child/lib/file.ts", "export const own = 1\n")
  git(outer, "add", "-A")
  git(outer, "commit", "-q", "-m", "all")
  const child = join(outer, "apps/child")
  const sha = (text: string) => createHash("sha256").update(text).digest("hex")
  // A clean, tracked file is hashed from its committed bytes, in the child's own folder.
  expect(shippedHash(child, "package.json")).toBe(sha("{\"name\":\"the child\"}\n"))
  expect(shippedHash(child, "lib/file.ts")).toBe(sha("export const own = 1\n"))
  // An edited file is hashed from the working bytes.
  put(outer, "apps/child/lib/file.ts", "export const own = 2\n")
  expect(shippedHash(child, "lib/file.ts")).toBe(sha("export const own = 2\n"))
})

test("Git answers are read in the child's folder: the larger repository's own site/ is not the child's", () => {
  const outer = tmp()
  git(outer, "init", "-q", "-b", "main")
  put(outer, "site/theirs.txt", "x\n")
  put(outer, "apps/child/readme.txt", "x\n")
  git(outer, "add", "-A")
  git(outer, "commit", "-q", "-m", "all")
  expect(findGitCopy(join(outer, "apps/child"), "site/")).toEqual({ kind: "none" })
  expect(findGitCopy(outer, "site/")).toEqual({ kind: "found", command: "git restore site/" })
})

// ---- writes never follow a link (unit level; the commands have their own tests) ----

const TOKENS = { file: "site/styles/tokens.css", selector: "[data-public-ui]", entries: [{ name: "--a", value: "1" }, { name: "--b", value: "2" }] }
const OTHER = { file: "site/styles/other.css", selector: "[data-public-ui]", entries: [{ name: "--c", value: "3" }] }

test("record creation respects umask and explicit file modes remain exact", () => {
  const root = tmp()
  const previous = process.umask(0o077)
  try {
    writeRecord(root, record)
    expect(statSync(join(root, "site/.formulacms/first-copies.json")).mode & 0o777).toBe(0o600)
    writeFileDurably(root, TOKENS.file, "explicit", 0o664)
    expect(statSync(join(root, TOKENS.file)).mode & 0o777).toBe(0o664)
  } finally {
    process.umask(previous)
  }
})

test.each([0o664, 0o600, 0o644])("durable replacement preserves mode %s under umask 022", (mode) => {
  const root = tmp()
  put(root, TOKENS.file, "old")
  chmodSync(join(root, TOKENS.file), mode)
  const previous = process.umask(0o022)
  try {
    writeFileDurably(root, TOKENS.file, "new", mode)
    expect(statSync(join(root, TOKENS.file)).mode & 0o777).toBe(mode)
  } finally {
    process.umask(previous)
  }
})

test("the additive step checks every target before it writes one: a linked second file stops the first", () => {
  const root = tmp()
  const outside = tmp()
  put(root, TOKENS.file, "[data-public-ui] {\n  --a: 5;\n}\n")
  put(outside, "other.css", "x {}\n")
  symlinkSync(join(outside, "other.css"), join(root, OTHER.file))
  const lines: string[] = []
  expect(() => applyAdditive(root, [TOKENS, OTHER], (line) => lines.push(line))).toThrow("site/styles/other.css is a link to another place")
  expect(readFileSync(join(root, TOKENS.file), "utf8")).toBe("[data-public-ui] {\n  --a: 5;\n}\n")
  expect(readFileSync(join(outside, "other.css"), "utf8")).toBe("x {}\n")
  expect(lines).toEqual([])
})

test("the additive step keeps every existing byte, also bytes that are not UTF-8", () => {
  const root = tmp()
  const original = Buffer.concat([Buffer.from("/* caf"), Buffer.from([0xe9, 0x80, 0xff]), Buffer.from(" */\n")])
  mkdirSync(join(root, "site/styles"), { recursive: true })
  writeFileSync(join(root, TOKENS.file), original)
  expect(applyAdditive(root, [TOKENS], () => {})).toEqual([TOKENS.file])
  const after = readFileSync(join(root, TOKENS.file))
  expect(after.subarray(0, original.length).equals(original)).toBe(true)
  expect(after.subarray(original.length).toString("utf8")).toBe("\n[data-public-ui] {\n  --a: 1;\n  --b: 2;\n}\n")
})

// ---- two additions for one file: the second starts from the planned bytes of the first ----

const LIGHT = { file: "site/styles/tokens.css", selector: "[data-public-ui]", entries: [{ name: "--a", value: "1" }] }
const DARK = { file: "site/styles/tokens.css", selector: ".dark [data-public-ui]", entries: [{ name: "--b", value: "2" }] }
const BLOCK_A = "[data-public-ui] {\n  --a: 1;\n}\n"
const BLOCK_B = ".dark [data-public-ui] {\n  --b: 2;\n}\n"
const LINE_A = "Added to site/styles/tokens.css: --a: 1"
const LINE_B = "Added to site/styles/tokens.css: --b: 2"

test("two specs for one file: both blocks are written once, the original bytes stay first, the mode is kept, and a second run changes nothing", () => {
  const root = tmp()
  const original = "[data-public-ui] {\n  --own: 7;\n}\n"
  put(root, LIGHT.file, original)
  chmodSync(join(root, LIGHT.file), 0o600)
  const lines: string[] = []
  const changed = applyAdditive(root, [LIGHT, DARK], (line) => lines.push(line))
  expect(readFileSync(join(root, LIGHT.file), "utf8")).toBe(`${original}\n${BLOCK_A}\n${BLOCK_B}`)
  expect(lines).toEqual([LINE_A, LINE_B])
  expect(changed).toEqual([LIGHT.file])
  expect(statSync(join(root, LIGHT.file)).mode & 0o777).toBe(0o600)
  const written = readFileSync(join(root, LIGHT.file))
  const again: string[] = []
  expect(applyAdditive(root, [LIGHT, DARK], (line) => again.push(line))).toEqual([])
  expect(readFileSync(join(root, LIGHT.file)).equals(written)).toBe(true)
  expect(again).toEqual([])
})

test("two specs for one file that does not end with a newline: a blank line before the first block and one between the blocks", () => {
  const root = tmp()
  const original = "[data-public-ui] {\n  --own: 7;\n}"
  put(root, LIGHT.file, original)
  const lines: string[] = []
  const changed = applyAdditive(root, [LIGHT, DARK], (line) => lines.push(line))
  expect(readFileSync(join(root, LIGHT.file), "utf8")).toBe(`${original}\n\n${BLOCK_A}\n${BLOCK_B}`)
  expect(lines).toEqual([LINE_A, LINE_B])
  expect(changed).toEqual([LIGHT.file])
  const written = readFileSync(join(root, LIGHT.file))
  expect(applyAdditive(root, [LIGHT, DARK], () => {})).toEqual([])
  expect(readFileSync(join(root, LIGHT.file)).equals(written)).toBe(true)
})

test("two specs for one file that holds a byte that is not UTF-8: every original byte stays first, then both blocks", () => {
  const root = tmp()
  const original = Buffer.concat([Buffer.from("/* caf"), Buffer.from([0xe9, 0x80, 0xff]), Buffer.from(" */\n")])
  mkdirSync(join(root, "site/styles"), { recursive: true })
  writeFileSync(join(root, LIGHT.file), original)
  const lines: string[] = []
  const changed = applyAdditive(root, [LIGHT, DARK], (line) => lines.push(line))
  const after = readFileSync(join(root, LIGHT.file))
  expect(after.subarray(0, original.length).equals(original)).toBe(true)
  expect(after.subarray(original.length).toString("utf8")).toBe(`\n${BLOCK_A}\n${BLOCK_B}`)
  expect(lines).toEqual([LINE_A, LINE_B])
  expect(changed).toEqual([LIGHT.file])
  expect(applyAdditive(root, [LIGHT, DARK], () => {})).toEqual([])
  expect(readFileSync(join(root, LIGHT.file)).equals(after)).toBe(true)
})

test("specs for two files, where one file has two specs that are not next to each other: both files are right", () => {
  const root = tmp()
  const other = { file: "site/styles/other.css", selector: "[data-public-ui]", entries: [{ name: "--c", value: "3" }] }
  put(root, LIGHT.file, "/* own tokens */\n")
  put(root, other.file, "/* own other */\n")
  const lines: string[] = []
  const changed = applyAdditive(root, [LIGHT, other, DARK], (line) => lines.push(line))
  expect(readFileSync(join(root, LIGHT.file), "utf8")).toBe(`/* own tokens */\n\n${BLOCK_A}\n${BLOCK_B}`)
  expect(readFileSync(join(root, other.file), "utf8")).toBe("/* own other */\n\n[data-public-ui] {\n  --c: 3;\n}\n")
  expect([...lines].sort()).toEqual([LINE_A, LINE_B, "Added to site/styles/other.css: --c: 3"].sort())
  expect([...changed].sort()).toEqual([other.file, LIGHT.file].sort())
  expect(applyAdditive(root, [LIGHT, other, DARK], (line) => lines.push(line))).toEqual([])
  expect(lines).toHaveLength(3)
})

test("a record is never written through a linked record folder, and the message names the link", () => {
  const root = tmp()
  const outside = tmp()
  put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
  renameSync(join(root, "site/.formulacms"), join(outside, "moved"))
  symlinkSync(join(outside, "moved"), join(root, "site/.formulacms"))
  const before = readFileSync(join(outside, "moved/first-copies.json"), "utf8")
  expect(() => writeRecord(root, { ...record, motherVersion: "9.9.9" })).toThrow("site/.formulacms is a link to another place. formulacms writes only to real files and folders inside site/. Replace the link with a real folder, then run this again. Nothing was changed.")
  expect(readFileSync(join(outside, "moved/first-copies.json"), "utf8")).toBe(before)
})

test("a record is never written over a hard link, and a folder where the file belongs is said plainly", () => {
  const root = tmp()
  const outside = tmp()
  put(root, "site/.formulacms/first-copies.json", serializeRecord(record))
  linkSync(join(root, "site/.formulacms/first-copies.json"), join(outside, "same-file.json"))
  expect(() => writeRecord(root, { ...record, motherVersion: "9.9.9" })).toThrow("site/.formulacms/first-copies.json has more than one name")
  expect(readFileSync(join(outside, "same-file.json"), "utf8")).toBe(serializeRecord(record))
  const folder = tmp()
  mkdirSync(join(folder, "site/.formulacms/first-copies.json"), { recursive: true })
  expect(() => writeRecord(folder, record)).toThrow("site/.formulacms/first-copies.json is not a plain file")
})
