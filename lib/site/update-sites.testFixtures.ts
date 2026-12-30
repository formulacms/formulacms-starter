import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { RELEASE_PIPELINE_TRANSFORMS, RELEASE_PROVENANCE_EXCEPTIONS } from "../../scripts/check-release-provenance"

/** Releases and sites for the tests of the update: small, but sealed as the generator seals them. */
const roots: string[] = []
export const removeFolders = () => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) }
export const sha = (bytes: string) => createHash("sha256").update(bytes).digest("hex")
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
export type Files = Record<string, string>
export function folder(files: Files): string {
  const root = mkdtempSync(join(tmpdir(), "compare-release-"))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) put(root, path, text)
  return root
}
export function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
export const text = (root: string, path: string) => readFileSync(join(root, path), "utf8")

export const PACKAGE = {
  name: "formulacms-starter", version: "0.1.0", private: true,
  scripts: { dev: "next dev", test: "vitest" },
  dependencies: { next: "1.0.0", react: "1.0.0", zod: "1.0.0" }, devDependencies: { vitest: "1.0.0" },
  pnpm: { overrides: { uuid: "1.0.0" } },
}
export const NEXT_PACKAGE = {
  ...PACKAGE, version: "0.2.0",
  scripts: { dev: "next dev --turbo", test: "vitest" },
  dependencies: { next: "2.0.0", react: "2.0.0", zod: "1.0.0", sharp: "1.0.0" },
  pnpm: { overrides: { uuid: "2.0.0" } },
}
export const OLD: Files = {
  ".agents/skill.md": "skill\n", ".gitignore": "node_modules\n/private/\n", "AGENTS.md": "agents\n", "README.md": "readme\n",
  "app/list.generated.ts": "list\n", "lib/a.ts": "a\n", "lib/b.ts": "b\n", "lib/c.ts": "c\n", "lib/gone.ts": "gone\n", "public/hero.png": "hero\n",
  "proxy.ts": "proxy\n", "package.json": json(PACKAGE), "pnpm-lock.yaml": "lock 1\n",
}
export const NEXT: Files = {
  ...Object.fromEntries(Object.entries(OLD).filter(([path]) => path !== "lib/gone.ts")), ".agents/skill.md": "skill 2\n", ".agents/more.md": "more\n", "AGENTS.md": "agents 2\n", "app/list.generated.ts": "list 2\n", "app/new.generated.ts": "new\n",
  "lib/a.ts": "a 2\n", "lib/b.ts": "b 2\n", "lib/new.ts": "new\n", "lib/shop/vat.ts": "ours\n", "private/seed.ts": "ours\n", "public/hero.png": "hero 2\n", "proxy.ts": "proxy 2\n",
  "package.json": json(NEXT_PACKAGE), "pnpm-lock.yaml": "lock 2\n",
}

type Sealed = { version: string; engineSha: string; digest: string }

/** A release as the generator makes it: the files, their sealed list, and the steps that lead to it. */
export function release(version: string, files: Files, options: { from?: Sealed; earlier?: Sealed; class?: string; outside?: string } = {}) {
  const engineSha = sha(version).slice(0, 40)
  const all: Files = {
    ...files,
    "engine.manifest.json": json({
      engineVersion: version, migrations: [], sharedRegistries: [{ id: "list", regenerate: "pnpm list:sync", generated: ["app/list.generated.ts", ...(version === "0.1.0" ? [] : ["app/new.generated.ts"])] }],
      pathRules: [{ id: "package-json", paths: ["package.json"], rule: "Merge." }, { id: "pnpm-lock", paths: ["pnpm-lock.yaml"], rule: "Merge." }],
      defaultRule: "Keep changes.", engineOwnedPaths: [], ownerOwnedPaths: ["site/**"], releaseOnlyPaths: [],
    }),
    "starter.transitions.json": json({
      schemaVersion: 1, artifact: "community", manualActions: [],
      transitions: [[options.earlier, options.from?.version], [options.from, version]].flatMap(([from, target]) => (typeof from === "object" && typeof target === "string" ? [{
        id: `v${from.version}-to-v${target}`, source: { tag: `v${from.version}`, tagObjectOid: "0".repeat(40), starterCommitOid: "0".repeat(40), engineCommitOid: from.engineSha, generatedTreeDigest: from.digest },
        targetTag: `v${target}`, class: options.class ?? "update", composable: false, rollback: { codeArtifact: options.class ? "unsupported" : "supported", boundary: "Before the first push." },
        migrationIds: [], configurationChanges: [], manualActionIds: [], requirements: { membershipReconciliation: false }, checks: ["typecheck", "tests"],
      }] : [])),
    }),
  }
  const names = [...Object.keys(all), ...(options.outside ? [options.outside] : [])]
  all["starter.provenance.json"] = json({
    schemaVersion: 2, artifact: "community", exceptions: RELEASE_PROVENANCE_EXCEPTIONS,
    release: {
      engineSha, releaseManifestSha256: sha("r"), distributionManifestSha256: sha("d"), generatorDigests: [{ path: "generator.ts", sha256: sha("g") }],
      declaredTransforms: Object.entries(RELEASE_PIPELINE_TRANSFORMS).map(([id, transform]) => ({ id, version: transform })),
    },
    files: names.sort().map((target) => ({ target, source: target, origin: "engine", disposition: "ship", kind: "governed", sourceSha256: sha(all[target] ?? ""), outputSha256: sha(all[target] ?? "") })),
  })
  const tree = createHash("sha256")
  for (const path of [...names, "starter.provenance.json"].sort()) tree.update(`${path}\0${sha(all[path] ?? "")}\0`)
  const digest = tree.digest("hex")
  all["starter.release-lock.json"] = json({
    artifact: "community", recipeVersion: version, engineSha, releaseManifestDigest: sha("r"), distributionManifestDigest: sha("d"),
    generatedTreeDigest: digest, generatedTreeDigestExcludes: ["starter.release-lock.json"],
  })
  return { root: folder(all), version, engineSha, digest }
}
export type Release = ReturnType<typeof release>

/** The site as the installer leaves it: without .agents/, with its receipt, its own name and a first block in site/. */
export function newSite(old: Release): string {
  const site = folder({})
  cpSync(old.root, site, { recursive: true })
  rmSync(join(site, ".agents"), { recursive: true })
  put(site, "package.json", json({ ...PACKAGE, name: "corner-shop", version: "3.1.4" }))
  put(site, ".formulacms/creation-receipt.json", json({
    format: "formulacms.creation-receipt", schemaVersion: 1, creator: { name: "create-formulacms-app", version: "0.0.0" },
    blueprint: { artifact: "community", recipeVersion: "0.1.0", engineSha: old.engineSha, generatedTreeDigest: old.digest, lockSha256: sha(text(old.root, "starter.release-lock.json")), releaseBaselineDigest: sha("b") },
    transforms: [{ id: "creation-exclusions", version: "1", removedPaths: [".agents/skill.md"] }, { id: "package-name", version: "1", projectName: "corner-shop" }],
    postCreateBaselineDigest: sha("p"),
  }))
  put(site, "site/blocks/hero.tsx", "hero\n")
  put(site, "site/.formulacms/first-copies.json", json({ $format: 1, motherVersion: "0.1.0", items: [], deleted: [] }))
  put(site, "app/list.generated.ts", "list with the blocks of the site\n")
  return site
}
export function trio(next: Files = NEXT) {
  const old = release("0.1.0", OLD)
  return { old, next: release("0.2.0", next, { from: old }), site: newSite(old) }
}
/** The same numbers for the same seed, so that a failure can be repeated. */
export function chance(seed: number) {
  let state = seed
  return (limit: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * limit) }
}
export function filesOf(root: string, base = ""): string[] {
  return readdirSync(join(root, base), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesOf(root, `${base}${entry.name}/`) : [`${base}${entry.name}`]))
}

export function git(root: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", root, "-c", "core.hooksPath=/nowhere", ...args], { encoding: "utf8" })
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}
export function commit(root: string, message: string) {
  git(root, "add", "-A")
  git(root, "commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", message)
}
export function repository(root: string) {
  git(root, "init", "-q", "-b", "main")
  git(root, "config", "user.name", "Shop Owner")
  git(root, "config", "user.email", "owner@example.com")
  commit(root, "first")
}
/** Path, mode and content of every file of a commit. */
export function files(root: string, commitish: string): Map<string, string> {
  return new Map(git(root, "ls-tree", "-r", "-z", commitish).split("\0").filter(Boolean).map((line) => {
    const [, mode, kind, oid, path] = /^(\d+) (\w+) (\w+)\t([\s\S]+)$/.exec(line)!
    return [path!, `${mode} ${kind === "blob" ? git(root, "cat-file", "blob", oid!) : oid}`]
  }))
}
export const file = (content: string) => `100644 ${content}`
/** Everything in the folder, `.git` included, without what an update may add there. */
export const everything = (root: string) => filesOf(root).filter((path) => !/^\.git\/(objects\/|worktrees\/|formulacms\/|(logs\/)?refs\/(formulacms|heads\/formulacms-update-))/.test(path)).map((path) => {
  const stats = statSync(join(root, path))
  return `${path} ${stats.mode} ${stats.mtimeMs} ${sha(readFileSync(join(root, path), "latin1"))}`
})

const IGNORED = "node_modules\n/private/\n*.tsbuildinfo\n"
export type Locked = Record<string, [specifier: string, version: string]>
export const lockOf = (locked: Locked) => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n${Object.entries(locked).map(([name, [specifier, version]]) => `      '${name}':\n        specifier: ${specifier}\n        version: ${version}\n`).join("")}\npackages:\n\n  'deep@1.0.0': {}\n`
export const withPackages = (json: object, more: object) => ({ ...json, dependencies: { ...(json as typeof PACKAGE).dependencies, ...more } })
export const OLD_LOCK: Locked = { next: ["1.0.0", "1.0.0"], react: ["1.0.0", "1.0.0"], zod: ["1.0.0", "1.0.0"], form: ["^1.0.0", "1.0.0(react@1.0.0)"] }
const NEXT_LOCK: Locked = { next: ["2.0.0", "2.0.0"], react: ["2.0.0", "2.0.0"], zod: ["1.0.0", "1.0.0"], sharp: ["1.0.0", "1.0.0"], form: ["^1.0.0", "1.2.0(react@2.0.0)"], nanoid: ["^5.0.0", "5.0.9"] }

/** A pnpm that knows the newest version of each package, and otherwise does what `tool.json` says. */
const PNPM = `#!${process.execPath}
const { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs")
const args = process.argv.slice(2), command = args.join(" ")
const { red = {}, stubborn = [], away } = JSON.parse(readFileSync(__dirname + "/tool.json", "utf8"))
appendFileSync(__dirname + "/log", command + " | " + Object.keys(process.env).filter((name) => /CONVEX|VERCEL|SHOP_TOKEN/.test(name)).join() + "\\n")
const newest = { form: "1.9.0", "is-odd": "3.0.1", nanoid: "6.1.0" }
const read = () => Object.fromEntries([...(existsSync("pnpm-lock.yaml") ? readFileSync("pnpm-lock.yaml", "utf8") : "").matchAll(/'(.+)':\\n +specifier: (.+)\\n +version: (.+)/g)].map(([, name, specifier, version]) => [name, [specifier, version]]))
const write = (locked) => writeFileSync("pnpm-lock.yaml", "lockfileVersion: '9.0'\\n\\nimporters:\\n\\n  .:\\n    dependencies:\\n" + Object.entries(locked).map(([name, [specifier, version]]) => "      '" + name + "':\\n        specifier: " + specifier + "\\n        version: " + version + "\\n").join("") + "\\npackages:\\n\\n  'deep@1.0.0': {}\\n")
if (args.includes("--lockfile-only")) {
  const locked = read(), chosen = Object.fromEntries(args.slice(1).filter((arg) => arg.slice(0, 2) !== "--").map((arg) => [arg.slice(0, arg.lastIndexOf("@")), arg.slice(arg.lastIndexOf("@") + 1)]))
  const { dependencies } = JSON.parse(readFileSync("package.json", "utf8"))
  write(Object.fromEntries(Object.entries(dependencies).map(([name, specifier]) => [name, [specifier, (!stubborn.includes(name) && chosen[name]) || (locked[name]?.[0] === specifier ? locked[name][1] : /^\\d/.test(specifier) ? specifier : newest[name])]])))
}
if (command === "install --frozen-lockfile" && process.cwd() === away) process.exit(1)
if (command === "install --frozen-lockfile" && existsSync("pnpm-lock.yaml") === false) { console.log("ERR_PNPM_NO_LOCKFILE  pnpm-lock.yaml is absent"); process.exit(1) }
if (command === "install --frozen-lockfile") mkdirSync("node_modules/x", { recursive: true })
if (command === "install --frozen-lockfile" && existsSync(__dirname + "/modules")) cpSync(__dirname + "/modules", "node_modules", { recursive: true })
if (command === "typecheck") writeFileSync("tsconfig.build.tsbuildinfo", "{}")
if (command === "list:sync") mkdirSync(".formulacms/local", { recursive: true })
if (command === "list:sync") writeFileSync("app/list.generated.ts", readFileSync("app/list.generated.ts", "utf8").split("\\n")[0] + "\\nblocks of the site\\n")
if (red[command]) { process.stdout.write("$ " + command + "\\n" + red[command]); process.exit(1) }
`
/** A folder for PATH with this pnpm in it. */
export function pnpmFolder(): string {
  const bin = folder({ pnpm: PNPM, "tool.json": "{}" })
  chmodSync(join(bin, "pnpm"), 0o755)
  return bin
}
/** A Convex that keeps a backend as files, and notes each call and what it can reach. It does otherwise what `convex.json` beside it says. */
const CONVEX = `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs")
const args = process.argv.slice(2), bin = BIN, { red, generated } = JSON.parse(readFileSync(bin + "/convex.json", "utf8"))
const note = (line) => appendFileSync(bin + "/convex.log", process.cwd().split("/").pop() + ": " + line + "\\n")
note([args.map((arg) => arg.split("/").pop()).join(" "), process.env.CONVEX_DEPLOYMENT, ...Object.keys(process.env).filter((name) => /^(NEXT_PUBLIC_|VERCEL)/.test(name))].filter(Boolean).join(" | "))
// As the real one: it writes over no file, and a stop in the middle leaves a part.
if (args[0] === "export" && existsSync(args.at(-1))) { console.error("Error: Path already exists."); process.exit(1) }
if (args[0] === "export") writeFileSync(args.at(-1), "words of")
if (red && args.join(" ").includes(red)) { console.error("Error: " + red + " is red"); process.exit(1) }
if (args[0] === "export") writeFileSync(args.at(-1), "words of the owner")
if (args[0] === "import" && args.includes("--replace-all")) writeFileSync(".convex/content", readFileSync(args.at(-1), "utf8"))
if (args[0] === "dev") {
  if (!existsSync(".convex/local/default/config.json")) throw new Error("the backend of another project")
  writeFileSync(".convex/local/default/config.json", JSON.stringify({ deploymentName: "anonymous-copy" }))
  if (generated) writeFileSync("convex/_generated/api.d.ts", generated)
  process.on("SIGINT", () => { note("stopped"); process.exit() })
  setInterval(() => {}, 1000)
  console.log("Convex functions ready!")
}
`
/** The start of the site for a look: it shows the content of the backend that stands in its own folder. */
export const START = `import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
const { port } = new URL(readFileSync(".env.local", "utf8").split("NEXT_PUBLIC_SITE_URL=")[1]!.trim())
createServer((_, answer) => answer.end(existsSync(".convex/content") ? readFileSync(".convex/content") : "empty")).listen(Number(port), "127.0.0.1", () => console.log("Frontend: " + readFileSync(".env.local", "utf8").split("NEXT_PUBLIC_SITE_URL=")[1]!.trim()))
`
/** The packages that a look runs, for this pnpm to install. */
export function convexIn(bin: string, does: { red?: string; generated?: string } = {}): string {
  put(bin, "convex.json", json(does))
  put(bin, "modules/convex/package.json", json({ bin: { convex: "main.js" } }))
  put(bin, "modules/convex/main.js", CONVEX.replace("BIN", JSON.stringify(bin)))
  if (!existsSync(join(bin, "modules/tsx"))) symlinkSync(join(process.cwd(), "node_modules/tsx"), join(bin, "modules/tsx"))
  return join(bin, "modules")
}
/** Two releases with lock files that the fake pnpm can read. */
export function lockedReleases(before: Files = {}, after: Files = {}) {
  const old = release("0.1.0", { ...OLD, ...before, ".gitignore": IGNORED, "package.json": json(withPackages(PACKAGE, { form: "^1.0.0" })), "pnpm-lock.yaml": lockOf(OLD_LOCK) })
  const next = release("0.2.0", { ...NEXT, ...after, ".gitignore": IGNORED, "package.json": json(withPackages(NEXT_PACKAGE, { form: "^1.0.0", nanoid: "^5.0.0" })), "pnpm-lock.yaml": lockOf(NEXT_LOCK) }, { from: old })
  return { old, next }
}
