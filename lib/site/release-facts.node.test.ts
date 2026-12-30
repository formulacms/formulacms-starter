import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { SOURCE_REPOSITORY_MARKER } from "../../scripts/lib/source-repository"
import { readReleaseFacts } from "./release-facts"

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
function put(root: string, path: string, bytes: string | Buffer) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), bytes)
}

const BINARY = Buffer.from([0x89, 0x50, 0x0a, 0xff, 0x00])
const PACKAGE = { name: "formulacms-starter", version: "1.2.3", private: true, dependencies: { next: "1.0.0" } }
const SHIPPED: Record<string, string | Buffer> = {
  ".gitignore": "node_modules\n/.next/\n.env*\n!.env.local.example\n*.log\n",
  ".agents/skill.md": "skill\n",
  "AGENTS.md": "agents\n",
  "app/[id]/page.tsx": "page\nline two\n",
  "app/layout.tsx": "layout\n",
  "app/list.generated.ts": "generated\n",
  "lib/engine.ts": "engine\n",
  "package.json": json(PACKAGE),
  "pnpm-lock.yaml": "lock\n",
  "public/logo.png": BINARY,
}

/** A site as the installer leaves it: the shipped files with their sealed list, the installer's receipt, and site/. */
function makeSite(): string {
  const root = mkdtempSync(join(tmpdir(), "release-facts-"))
  roots.push(root)
  const engineSha = "a".repeat(40)
  const files: Record<string, string | Buffer> = {
    ...SHIPPED,
    "engine.manifest.json": json({
      engineVersion: "1.2.3", sharedRegistries: [{ id: "list", generated: ["app/list.generated.ts"] }],
      pathRules: [{ id: "package-json", paths: ["package.json"], rule: "Merge." }, { id: "pnpm-lock", paths: ["pnpm-lock.yaml"], rule: "Merge." }],
      defaultRule: "Keep changes.", engineOwnedPaths: [], ownerOwnedPaths: ["site/**"], releaseOnlyPaths: [],
    }),
  }
  files["starter.provenance.json"] = json({ release: { engineSha }, exceptions: [], files: Object.keys(files).sort().map((target) => ({ target, outputSha256: sha(files[target]) })) })
  const tree = createHash("sha256")
  for (const path of Object.keys(files).sort()) tree.update(`${path}\0${sha(files[path])}\0`)
  const generatedTreeDigest = tree.digest("hex")
  files["starter.release-lock.json"] = json({ recipeVersion: "1.2.3", engineSha, generatedTreeDigest })
  for (const [path, bytes] of Object.entries(files)) if (path !== ".agents/skill.md") put(root, path, bytes)
  put(root, ".formulacms/creation-receipt.json", json({
    format: "formulacms.creation-receipt", schemaVersion: 1, creator: { name: "create-formulacms-app", version: "0.0.0" },
    blueprint: { artifact: "community", recipeVersion: "1.2.3", engineSha, generatedTreeDigest, lockSha256: "b".repeat(64), releaseBaselineDigest: "c".repeat(64) },
    transforms: [{ id: "creation-exclusions", version: "1", removedPaths: [".agents/skill.md"] }, { id: "package-name", version: "1", projectName: "my-site" }],
    postCreateBaselineDigest: "d".repeat(64),
  }))
  put(root, ".formulacms/post-create-baseline.json", "{}\n")
  put(root, "package.json", json({ ...PACKAGE, name: "my-site", version: "7.0.0" }))
  put(root, "site/blocks/hero.tsx", "hero\n")
  put(root, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "1.2.3", items: [], deleted: [] }))
  put(root, "node_modules/next/index.js", "installed\n")
  put(root, ".next/build.js", "built\n")
  put(root, ".env.local", "")
  put(root, "app/list.generated.ts", "written again by the site\n")
  return root
}
// Named, but not compared.
const REST = {
  generated: ["app/list.generated.ts"], unsafe: [], ignored: [".env.local"],
  leftOut: [".formulacms/creation-receipt.json", ".formulacms/post-create-baseline.json", ".next", "node_modules", "starter.release-lock.json"],
  notCopied: [".agents/skill.md"], ownerDeleted: [],
}
const UNCHANGED = [".gitignore", "AGENTS.md", "app/[id]/page.tsx", "app/layout.tsx", "engine.manifest.json", "lib/engine.ts", "package.json", "pnpm-lock.yaml", "public/logo.png", "starter.provenance.json"]
const SITE = ["site/.formulacms/first-copies.json", "site/blocks/hero.tsx"]

test("a site that the owner did not touch has no changed, deleted or added engine files", () => {
  expect(readReleaseFacts(makeSite())).toEqual({ sure: true, version: "1.2.3", engineSha: "a".repeat(40), digest: expect.stringMatching(/^[0-9a-f]{64}$/), unchanged: UNCHANGED, changed: [], deleted: [], added: [], site: SITE, ...REST })
})

test("names each file that the owner changed, deleted and added, without Git and with Windows line ends", () => {
  const root = makeSite()
  for (const path of ["app/layout.tsx", "app/[id]/page.tsx", "engine.manifest.json", "starter.provenance.json", "starter.release-lock.json", ".gitignore", "package.json"]) {
    put(root, path, readFileSync(join(root, path), "utf8").replaceAll("\n", "\r\n"))
  }
  put(root, "app/[id]/page.tsx", "page of the owner\r\nline two\r\n")
  rmSync(join(root, "lib/engine.ts"))
  rmSync(join(root, "public/logo.png"))
  symlinkSync("elsewhere.png", join(root, "public/logo.png"))
  put(root, "lib/owner-helper.ts", "mine\n")
  put(root, "debug.log", "ignored\n")
  put(root, "site/blocks/own.tsx", "own\n")
  expect(readReleaseFacts(root)).toMatchObject({
    sure: true, version: "1.2.3", changed: ["app/[id]/page.tsx"], unsafe: [{ path: "public/logo.png", why: "link" }], deleted: ["lib/engine.ts"], added: ["lib/owner-helper.ts"], site: [...SITE, "site/blocks/own.tsx"],
  })
  put(root, "package.json", json({ ...PACKAGE, name: "my-site", dependencies: { ...PACKAGE.dependencies, mine: "1.0.0" } }))
  expect(readReleaseFacts(root)).toMatchObject({ changed: ["app/[id]/page.tsx", "package.json"] })
})

test("says that it is not sure, and never takes the release from package.json", () => {
  const edit = (path: string, change: (text: string) => string) => (root: string) => put(root, path, change(readFileSync(join(root, path), "utf8")))
  const cases: [(root: string) => void, string][] = [
    [(root) => rmSync(join(root, "starter.release-lock.json")), "starter.release-lock.json is missing"],
    [(root) => put(root, "starter.provenance.json", "<<<<<<< HEAD\n"), "starter.provenance.json cannot be read"],
    [edit("starter.provenance.json", (text) => text.replace(sha(SHIPPED["lib/engine.ts"]), "0".repeat(64))), "do not belong together"],
    [edit("starter.release-lock.json", (text) => text.replace("a".repeat(40), "b".repeat(40))), "do not belong together"],
    [edit("starter.release-lock.json", (text) => text.replace("1.2.3", "1.2.4")), "engine.manifest.json says 1.2.3"],
    // The manifest says which files are compared, so it counts only as the release shipped it.
    [(root) => { for (const path of ["starter.release-lock.json", "engine.manifest.json"]) edit(path, (text) => text.replace("1.2.3", "1.2.4"))(root) }, "engine.manifest.json is not the file of the release"],
    [edit("engine.manifest.json", (text) => text.replace('"app/list.generated.ts"', '"app/list.generated.ts", "lib/engine.ts"')), "engine.manifest.json is not the file of the release"],
    [(root) => { put(root, "copy.json", readFileSync(join(root, "starter.release-lock.json"))); rmSync(join(root, "starter.release-lock.json")); symlinkSync("copy.json", join(root, "starter.release-lock.json")) }, "starter.release-lock.json is a link"],
    ...["null", "[]", "1"].map((text): [(root: string) => void, string] => [(root) => put(root, "starter.release-lock.json", text), "starter.release-lock.json cannot be read"]),
    [(root) => rmSync(join(root, "engine.manifest.json")), "engine.manifest.json is missing"],
    [(root) => put(root, "site/.formulacms/first-copies.json", "{"), "site/.formulacms/first-copies.json cannot be read"],
  ]
  for (const [change, reason] of cases) {
    const root = makeSite()
    change(root)
    expect(readReleaseFacts(root)).toEqual({ sure: false, reason: expect.stringContaining(reason) })
  }
})

test("a creation receipt of another release hides no deleted file", () => {
  const root = makeSite()
  const receipt = ".formulacms/creation-receipt.json"
  put(root, receipt, readFileSync(join(root, receipt), "utf8").replace('"recipeVersion": "1.2.3"', '"recipeVersion": "1.2.2"'))
  expect(readReleaseFacts(root)).toMatchObject({ sure: true, deleted: [".agents/skill.md"] })
})

test("a missing file that the record names as the owner's is no deleted engine file", () => {
  for (const record of [
    { items: [{ kind: "block", name: "card", template: "card", origin: "first-copy", required: false, paths: ["site/blocks/card.tsx"], assetPaths: ["public/logo.png"], original: "site/.formulacms/originals/block--card.json" }], deleted: [] },
    { items: [], deleted: [{ kind: "block", name: "card", assetPaths: ["public/logo.png"] }] },
  ]) {
    const root = makeSite()
    put(root, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "1.2.3", ...record }))
    expect(readReleaseFacts(root)).toMatchObject({ sure: true, deleted: [], ownerDeleted: [], site: ["public/logo.png", ...SITE] })
    rmSync(join(root, "public/logo.png"))
    expect(readReleaseFacts(root)).toMatchObject({ sure: true, deleted: [], ownerDeleted: ["public/logo.png"] })
  }
})

test("a file that the installer left out and the owner brought back is an addition, with any content", () => {
  for (const text of ["skill\n", "skill of the owner\n"]) {
    const root = makeSite()
    put(root, ".agents/skill.md", text)
    expect(readReleaseFacts(root)).toMatchObject({ sure: true, added: [".agents/skill.md"], changed: [], notCopied: [] })
  }
})

test("names each link and follows none", () => {
  const root = makeSite()
  const elsewhere = makeSite()
  for (const path of ["app/list.generated.ts", "lib", "site"]) {
    rmSync(join(root, path), { recursive: true })
    symlinkSync(join(elsewhere, path), join(root, path))
  }
  expect(readReleaseFacts(root)).toMatchObject({
    sure: true, changed: [], deleted: [], added: [], site: [], generated: [],
    unsafe: ["app/list.generated.ts", "lib", "lib/engine.ts", "site"].map((path) => ({ path, why: "link" })),
  })
})

test("names a folder at the path of a file, and names that differ only in the case of letters", () => {
  const root = makeSite()
  rmSync(join(root, "app/layout.tsx"))
  put(root, "app/layout.tsx/own.tsx", "own\n")
  put(root, "Site/hero.ts", "own\n")
  put(root, "lib/Engine.ts", "own\n")
  expect(readReleaseFacts(root)).toMatchObject({
    sure: true, changed: [], deleted: [], added: ["app/layout.tsx/own.tsx"],
    unsafe: [
      { path: "Site/hero.ts", why: "case" }, { path: "app/layout.tsx", why: "not a file" }, { path: "lib/Engine.ts", why: "case" },
      { path: "lib/engine.ts", why: "case" }, ...SITE.map((path) => ({ path, why: "case" })),
    ],
  })
})

test("names what .gitignore hides", () => {
  const root = makeSite()
  put(root, ".gitignore", "node_modules\nlib/\n/private/\n")
  put(root, "lib/own.ts", "own\n")
  put(root, "private/notes.md", "own\n")
  expect(readReleaseFacts(root)).toMatchObject({ sure: true, deleted: [], ignored: ["lib/engine.ts", "lib/own.ts", "private/"] })
})

test("Windows line ends are no change in a text, but they are one in a binary file", () => {
  const root = makeSite()
  put(root, "public/logo.png", Buffer.from(BINARY.toString("latin1").replaceAll("\n", "\r\n"), "latin1"))
  put(root, "app/layout.tsx", "layout\r\n")
  expect(readReleaseFacts(root)).toMatchObject({ sure: true, changed: ["public/logo.png"] })
})

test("in sites made by chance each file stands in exactly one list", () => {
  const seen = new Set<string>()
  for (let seed = 1; seed <= 150; seed++) {
    let state = seed
    const dice = (limit: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * limit) }
    const root = makeSite()
    if (dice(2)) put(root, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "1.2.3", items: [], deleted: [{ kind: "block", name: "card", assetPaths: ["public/logo.png", "public/own.png"] }] }))
    const paths = [
      ".agents/skill.md", ".agents/own.md", "AGENTS.md", "app/[id]/page.tsx", "app/layout.tsx", "app/list.generated.ts", "app/own.ts", "convex/_generated/own.ts", "debug.log", "lib/engine.ts",
      "lib/Engine.ts", "lib/own/a.ts", "pnpm-lock.yaml", "private/a/b.md", "public/logo.png", "public/own.png", "site/blocks/own.tsx", "site/debug.log", "Site/own.ts",
    ]
    if (dice(3) === 0) put(root, ".gitignore", `node_modules\n/private/\n*.log\n${["", "lib/\n", "/public/logo.png\n", "site/blocks/\n"][dice(4)]}`)
    for (const path of paths) {
      const step = dice(7)
      if (step > 4 || !existsSync(join(root, path)) && step === 1) continue
      rmSync(join(root, path), { recursive: true, force: true })
      if (step === 0) put(root, path, `${path} of the owner\n`)
      if (step === 2) { mkdirSync(dirname(join(root, path)), { recursive: true }); symlinkSync("elsewhere", join(root, path)) }
      if (step === 3) put(root, `${path}/inner.ts`, "own\n")
      if (step === 4 && path in SHIPPED) put(root, path, SHIPPED[path]!)
    }
    const { sure, version, engineSha, digest, unsafe, ...lists } = readReleaseFacts(root) as Extract<ReturnType<typeof readReleaseFacts>, { sure: true }>
    expect([sure, version, engineSha, digest.length]).toEqual([true, "1.2.3", "a".repeat(40), 64])
    for (const [name, list] of Object.entries(lists)) if (list.length > 0) seen.add(name)
    const named = [...Object.values(lists).flat(), ...unsafe.map((entry) => entry.path)]
    expect([seed, named.filter((path, index) => named.indexOf(path) !== index)]).toEqual([seed, []])

    // A name with a closing slash, and a tool folder, stand for everything in them.
    const closed = [...named.filter((path) => path.endsWith("/")), ".next/", "node_modules/"]
    const onDisk = (folder: string): string[] => readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? onDisk(`${folder}${entry.name}/`) : [`${folder}${entry.name}`]))
    const all = new Set([...onDisk(""), ...Object.keys(SHIPPED)].filter((path) => !closed.some((folder) => path.startsWith(folder))))
    expect([seed, named.filter((path) => !path.endsWith("/") && path !== ".next" && path !== "node_modules").sort()]).toEqual([seed, [...all].sort()])
  }
  expect([...seen].sort()).toEqual(["added", "changed", "deleted", "generated", "ignored", "leftOut", "notCopied", "ownerDeleted", "site", "unchanged"])
})

// The source repository is not a site; its own test reads a new starter instead.
test.skipIf(existsSync(join(process.cwd(), SOURCE_REPOSITORY_MARKER)))("this site names its release", () => {
  expect(readReleaseFacts(process.cwd())).toMatchObject({ sure: true })
})
