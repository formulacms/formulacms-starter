import { chmodSync, existsSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { compareRelease, type ReleaseComparison } from "./compare-release"
import { NEXT, NEXT_PACKAGE, OLD, PACKAGE, chance, filesOf, folder, json, newSite, put, release, removeFolders, sha, text, trio, type Files, type Release } from "./update-sites.testFixtures"

afterEach(removeFolders)

type Compared = Extract<ReleaseComparison, { compared: true }>
function compared(sides: { site: string; old: Release; next: Release }): Compared {
  const answer = compareRelease(sides.site, sides.old.root, sides.next.root)
  if (!answer.compared) throw new Error(answer.reason)
  return answer
}
const groups = (answer: Compared) => Object.fromEntries(answer.files.map((file) => [file.path, file.why ? `${file.group}: ${file.why}` : file.group]))
const OWN_FILES = { ".agents/more.md": "not copied", ".agents/skill.md": "not copied", "AGENTS.md": "tool" }
const owned = (answer: Compared) => Object.fromEntries(answer.owner.map((file) => [file.path, file.why]))

test("names for each file of a site what an update does with it", () => {
  const sides = trio()
  const { site } = sides
  put(site, "proxy.ts", "proxy of the owner\n")
  rmSync(join(site, "README.md"))
  rmSync(join(site, "lib/b.ts"))
  put(site, "lib/c.ts", "c of the owner\n")
  put(site, "lib/a.ts", "a 2\n")
  put(site, "lib/shop/vat.ts", "mine\n")
  put(site, "private/seed.ts", "mine\n")
  put(site, "app/new.generated.ts", "mine\n")
  put(site, "lib/own.ts", "mine\n")
  put(site, "lib/gone.ts", "gone\r\n")
  const answer = compared(sides)
  expect(groups(answer)).toEqual({
    ".gitignore": "same", "README.md": "kept", "app/list.generated.ts": "rebuilt: maybe edited by hand", "app/new.generated.ts": "pathTaken", "engine.manifest.json": "replace",
    "lib/a.ts": "same", "lib/b.ts": "bothChanged", "lib/c.ts": "kept", "lib/gone.ts": "remove", "lib/new.ts": "add", "lib/shop/vat.ts": "pathTaken", "private/seed.ts": "pathTaken",
    "proxy.ts": "bothChanged", "public/hero.png": "replace", "starter.provenance.json": "replace", "starter.release-lock.json": "replace", "starter.transitions.json": "replace",
  })
  expect(owned(answer)).toEqual(OWN_FILES)
  expect(answer.files.find((file) => file.path === "lib/b.ts")).toEqual({ path: "lib/b.ts", group: "bothChanged", old: sha("b\n"), new: sha("b 2\n"), site: null })
  expect(answer).toMatchObject({
    from: { version: "0.1.0", engineSha: sides.old.engineSha, digest: sides.old.digest }, to: { version: "0.2.0", engineSha: sides.next.engineSha, digest: sides.next.digest },
    step: { transition: { class: "update", rollback: { boundary: "Before the first push." } }, declaredChecks: [{ id: "typecheck" }, { id: "tests" }] },
    lockfile: { group: "replace" }, ownFiles: { site: 2, added: 1 },
  })
})

test("a recorded file of a block belongs to the owner, also when it is equal to our old file or its block is deleted", () => {
  const sides = trio({ ...NEXT, "README.md": "readme 2\n" })
  put(sides.site, "site/.formulacms/first-copies.json", json({
    $format: 1, motherVersion: "0.1.0",
    items: [{ kind: "block", name: "card", template: "card", origin: "first-copy", required: false, paths: ["site/blocks/card.tsx"], assetPaths: ["public/hero.png"], original: "site/.formulacms/originals/block--card.json" }],
    deleted: [{ kind: "block", name: "old", assetPaths: ["README.md"] }],
  }))
  rmSync(join(sides.site, "README.md"))
  const answer = compared(sides)
  expect(owned(answer)).toEqual({ ...OWN_FILES, "README.md": "asset", "public/hero.png": "asset" })
  expect(groups(answer)).not.toHaveProperty(["public/hero.png"])
})

test("a file that the installer left out and the owner brought back belongs to the owner", () => {
  const sides = trio()
  put(sides.site, ".agents/skill.md", "skill\n")
  expect(owned(compared(sides))).toEqual(OWN_FILES)
  put(sides.site, ".agents/skill.md", "skill of the owner\n")
  expect(owned(compared(sides))).toEqual(OWN_FILES)
})

test("says which generated files the owner may have changed by hand", () => {
  const sides = trio()
  put(sides.site, "app/list.generated.ts", "list\n")
  const mark = () => groups(compared(sides))["app/list.generated.ts"]
  expect(mark()).toBe("rebuilt")
  put(sides.site, "app/list.generated.ts", "list of the owner\n")
  expect(mark()).toBe("rebuilt: maybe edited by hand")
  rmSync(join(sides.site, "app/list.generated.ts"))
  expect(mark()).toBe("rebuilt: maybe edited by hand")
})

test("a file that may be run is another file than one that may not", () => {
  const sides = trio()
  const run = (root: string, path: string) => chmodSync(join(root, path), 0o755)
  run(sides.site, "lib/a.ts")
  run(sides.site, "lib/c.ts")
  run(sides.site, "lib/gone.ts")
  run(sides.next.root, "README.md")
  const answer = compared(sides)
  expect(groups(answer)).toMatchObject({ "README.md": "replace", "lib/a.ts": "bothChanged", "lib/b.ts": "replace", "lib/c.ts": "kept", "lib/gone.ts": "bothChanged" })
  expect(answer.files.find((file) => file.path === "README.md")).toMatchObject({ executable: ["new"] })
  // A disk without modes: every file may be run, so the mode says nothing.
  for (const path of filesOf(sides.site)) run(sides.site, path)
  expect(groups(compared(sides))).toMatchObject({ "README.md": "same", "lib/a.ts": "replace", "lib/c.ts": "same", "lib/gone.ts": "remove" })
})

test("names a link, a folder at the path of a file and a name in other letters, and never replaces them", () => {
  const sides = trio({ ...NEXT, "docs/new.md": "new\n" })
  const { site } = sides
  const elsewhere = folder({ "a.ts": "a\n", "new.md": "mine\n" })
  rmSync(join(site, "lib/a.ts"))
  symlinkSync(join(elsewhere, "a.ts"), join(site, "lib/a.ts"))
  symlinkSync(elsewhere, join(site, "docs"))
  put(site, "lib/new.ts/mine.ts", "mine\n")
  put(site, "Proxy.ts", "mine\n")
  put(site, "Package.json", "{}\n")
  expect(groups(compared(sides))).toMatchObject({ "package.json": "unsafe: case", "docs/new.md": "unsafe: link", "lib/a.ts": "unsafe: link", "lib/new.ts": "unsafe: not a file", "proxy.ts": "unsafe: case" })
  rmSync(join(site, "site"), { recursive: true })
  symlinkSync(elsewhere, join(site, "site"))
  expect(compareRelease(site, sides.old.root, sides.next.root)).toEqual({ compared: false, reason: expect.stringContaining("behind a link") })
})

test("compares package.json by package and by field, and names each point of the owner", () => {
  const sides = trio()
  put(sides.site, "package.json", json({
    ...PACKAGE, name: "corner-shop", version: "3.1.4", description: "A shop",
    scripts: { dev: "next dev -p 4000", test: "vitest", seed: "tsx seed.ts" },
    dependencies: { next: "1.0.0", react: "1.5.0", stripe: "9.0.0" }, devDependencies: { vitest: "1.0.0", sharp: "3.0.0" },
    pnpm: { overrides: { uuid: "1.0.0", mine: "1.0.0" } },
  }))
  const { ours, owner, fields } = compared(sides).packages
  expect(ours).toEqual([
    { path: ["next"], old: { dependencies: "1.0.0" }, new: { dependencies: "2.0.0" }, site: { dependencies: "1.0.0" }, group: "replace" },
    { path: ["vitest"], old: { devDependencies: "1.0.0" }, new: { devDependencies: "1.0.0" }, site: { devDependencies: "1.0.0" }, group: "same" },
  ])
  expect(owner).toEqual([
    { path: ["react"], old: { dependencies: "1.0.0" }, new: { dependencies: "2.0.0" }, site: { dependencies: "1.5.0" }, group: "bothChanged" },
    { path: ["sharp"], new: { dependencies: "1.0.0" }, site: { devDependencies: "3.0.0" }, group: "bothChanged" },
    { path: ["stripe"], site: { dependencies: "9.0.0" }, group: "kept" },
    { path: ["zod"], old: { dependencies: "1.0.0" }, new: { dependencies: "1.0.0" }, group: "kept" },
  ])
  expect(Object.fromEntries(fields.map((point) => [point.path.join(" "), point.group]))).toEqual({
    description: "kept", name: "kept", "pnpm overrides mine": "kept", "pnpm overrides uuid": "replace", private: "same", "scripts dev": "bothChanged", "scripts seed": "kept", "scripts test": "same", version: "kept",
  })
})

test("a place in package.json with a value on one side and entries on another is one point", () => {
  const sides = trio({ ...NEXT, "package.json": json({ ...NEXT_PACKAGE, exports: { ".": "./new.js" }, scripts: "none", engines: { node: ">=24" }, os: { a: "1" }, dependencies: { ...NEXT_PACKAGE.dependencies, name: "2.0.0", version: "2.0.0" } }) })
  put(sides.site, "package.json", json({ ...PACKAGE, exports: "./mine.js", pnpm: "mine", engines: {}, os: { b: "1" }, dependencies: { ...PACKAGE.dependencies, name: "1.0.0", version: "1.0.0" } }))
  const { owner, fields } = compared(sides).packages
  expect(fields.filter((point) => point.group !== "same").map((point) => [point.path.join(" "), point.group])).toEqual([
    ["engines", "bothChanged"], ["exports", "bothChanged"], ["os a", "add"], ["os b", "kept"], ["pnpm", "bothChanged"], ["scripts", "replace"], ["version", "replace"],
  ])
  expect(owner.map((point) => [point.path.join(" "), point.group])).toEqual([["name", "bothChanged"], ["version", "bothChanged"]])
  put(sides.site, "package.json", json({ ...PACKAGE, dependencies: "none" }))
  expect(compareRelease(sides.site, sides.old.root, sides.next.root)).toEqual({ compared: false, reason: "package.json: a list of packages cannot be read." })
})

test("refuses, with the reason, when the releases do not fit the site", () => {
  const { old, next, site } = trio()
  const other = release("0.1.0", { ...OLD, "lib/a.ts": "another\n" })
  const refuse = (reason: string, a = site, b = old.root, c = next.root) => expect(compareRelease(a, b, c)).toEqual({ compared: false, reason: expect.stringContaining(reason) })
  refuse("The site has release 0.1.0", site, other.root)
  refuse("is not later than 0.1.0", site, old.root, old.root)
  refuse("There is no direct update from 0.1.0 to 0.2.0.", site, old.root, release("0.2.0", NEXT).root)
  refuse("There is no direct update from 0.1.0 to 0.2.0.", site, old.root, release("0.2.0", NEXT, { from: old, class: "unsupported" }).root)
  refuse("starts from another v0.1.0", site, old.root, release("0.2.0", NEXT, { from: other }).root)
  refuse("relative path: ../outside.ts", site, old.root, release("0.2.0", NEXT, { from: old, outside: "../outside.ts" }).root)
  // The step list of a later release names the release that this site can take first.
  expect(compareRelease(site, old.root, release("0.3.0", NEXT, { from: next, earlier: old }).root)).toEqual({ compared: false, reason: "There is no direct update from 0.1.0 to 0.3.0. Update to 0.2.0 first.", next: "0.2.0" })
  put(next.root, "lib/a.ts", "not the shipped file\n")
  refuse("Output hash mismatch at lib/a.ts")
  rmSync(join(site, "starter.release-lock.json"))
  refuse("The site: starter.release-lock.json is missing")
})

test("for sites made by chance: each file has one group, and the update loses nothing of the owner", () => {
  const seen = new Set<string>()
  for (let seed = 1; seed <= 60; seed++) {
    const dice = chance(seed)
    const names = Array.from({ length: 24 }, (_, index) => `lib/${"abcd"[index % 4]}/file-${index}.ts`)
    const old: Files = { ...OLD }
    const next: Files = { ...NEXT }
    for (const name of names) {
      const kind = dice(5)
      if (kind < 4) old[name] = `${name}\nold\n`
      if (kind > 0) next[name] = kind === 1 ? old[name]! : `${name}\nnew\n`
    }
    const oldRelease = release("0.1.0", old)
    const sides = { old: oldRelease, next: release("0.2.0", next, { from: oldRelease }), site: newSite(oldRelease) }
    const mine = new Map<string, string | null>()
    const own = (path: string, value: string | null) => {
      if (value === null && !existsSync(join(sides.site, path))) return
      if (value === null) rmSync(join(sides.site, path))
      else put(sides.site, path, value)
      mine.set(path, value)
    }
    for (const name of [...names, "proxy.ts", "app/new.generated.ts", "lib/new.ts", ".agents/more.md", "private/seed.ts"]) {
      const step = dice(7)
      if (step === 0) own(name, `${name}\nowner ${seed}\n`)
      if (step === 1) own(name, null)
      if (step === 2 && name in old) put(sides.site, name, old[name]!.replaceAll("\n", "\r\n"))
      if (step === 3 && name in next) own(name, next[name]!)
    }
    if (dice(2)) {
      put(sides.site, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "0.1.0", items: [], deleted: [{ kind: "block", name: "old", assetPaths: ["public/hero.png"] }] }))
      own("public/hero.png", dice(2) ? "hero\n" : null)
    }
    const twin = `lib/a/FILE-${4 * dice(6)}.ts`
    if (dice(2)) for (const path of [twin, twin.toLowerCase()]) own(path, "mine\n")
    own(`lib/own-${seed}.ts`, "mine\n")
    own("site/blocks/hero.tsx", "hero of the owner\n")
    const packageJson = JSON.parse(json({ ...PACKAGE, name: "corner-shop", version: "3.1.4" })) as Record<string, Files>
    const edits: [string, string, string | undefined][] = []
    for (const [section, name] of [["dependencies", "next"], ["dependencies", "zod"], ["dependencies", "stripe"], ["devDependencies", "sharp"], ["scripts", "dev"], ["scripts", "seed"]] as const) {
      const step = dice(3)
      if (step === 0 || (step === 1 && !packageJson[section]![name])) continue
      edits.push([section, name, step === 1 ? undefined : `9.${seed}.0`])
      if (step === 1) delete packageJson[section]![name]
      else packageJson[section]![name] = `9.${seed}.0`
    }
    put(sides.site, "package.json", json(packageJson))
    const before = new Map(filesOf(sides.site).map((path) => [path, text(sides.site, path)]))

    const answer = compared(sides)
    expect(filesOf(sides.site).map((path) => [path, text(sides.site, path)])).toEqual([...before])
    const named = [...answer.files, ...answer.owner].map((file) => file.path)
    const all = new Set([...filesOf(sides.old.root), ...filesOf(sides.next.root)])
    for (const path of ["package.json", "pnpm-lock.yaml"]) all.delete(path)
    expect(named.sort()).toEqual([...all].sort())

    // Do what a later step does with the plain groups, and see that the owner lost nothing.
    for (const { path, group } of answer.files) {
      seen.add(group)
      if (group === "remove") rmSync(join(sides.site, path))
      if (group === "replace" || group === "add") put(sides.site, path, text(sides.next.root, path))
      if (group === "rebuilt") put(sides.site, path, "made again\n")
    }
    for (const [path, value] of mine) expect([seed, path, existsSync(join(sides.site, path)) ? text(sides.site, path) : null]).toEqual([seed, path, value])
    for (const path of before.keys()) if (!all.has(path)) expect(text(sides.site, path)).toBe(before.get(path))

    const plain = (group: string) => group === "replace" || group === "add" || group === "remove"
    for (const { path, group, new: value } of [...answer.packages.ours, ...answer.packages.owner]) {
      if (!plain(group)) continue
      for (const section of ["dependencies", "devDependencies"]) delete packageJson[section]![path[0]!]
      for (const [section, version] of Object.entries((value ?? {}) as Files)) packageJson[section]![path[0]!] = version
    }
    const ownPackages = answer.packages.owner.map((point) => point.path[0])
    expect([seed, ownPackages]).toEqual([seed, [...new Set(edits.filter(([section]) => section !== "scripts").map(([, name]) => name))].sort()])
    for (const { path, group, new: value } of answer.packages.fields) if (plain(group) && path[0] === "scripts") packageJson.scripts![path[1]!] = value as string
    for (const [section, name, value] of edits) expect([seed, name, packageJson[section]![name]]).toEqual([seed, name, value])
  }
  expect([...seen].sort()).toEqual(["add", "bothChanged", "kept", "pathTaken", "rebuilt", "remove", "replace", "same", "unsafe"])
})
