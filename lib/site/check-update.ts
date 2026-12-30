import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { LOCKFILE, PACKAGE } from "./compare-release"
import { readRecord } from "./record"
import { readJson } from "./release-facts"
import { finishStep, openUpdate, settleFiles, type OpenUpdate } from "./update-folder"
import { CHECKS, LOOK_STEP, UPDATE_RECORD_FILE, WRITING_STEPS, parseUpdateRecord } from "./update-record"
import { classifyUpgradePath, type UpgradeOwnershipManifest } from "./upgrade-ownership"
import { gitFor } from "./write-update"

export const listed = (names: string[]) => `${names.slice(0, 10).join(", ")}${names.length > 10 ? ` and ${names.length - 10} more` : ""}`

/** A check that is not green: its name, the command that shows it again, the file, the first problem, and the file with the whole output. */
export type RedCheck = { check: string; command: string; file: string | null; line: string; log?: string }
/** `ready`: nothing is open, and every check that needs no backend is green for exactly these files. */
export type CheckedUpdate = { ready: boolean; red: RedCheck | null; update: OpenUpdate }

/** Runs a command of the site in the work folder, in the shell of the owner, but without the way to the live site. */
export function runIn(folder: string, args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NEXT_PUBLIC_)?(CONVEX|VERCEL)/.test(name)))
  const result = spawnSync("pnpm", args, { cwd: folder, env: env as NodeJS.ProcessEnv, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, shell: process.platform === "win32" })
  return { green: result.status === 0, output: result.error ? result.error.message : `${result.stdout}\n${result.stderr}` }
}

/** The files that tools make again in every update: the lock file and the generated files. */
export const madeFiles = (folder: string) => [LOCKFILE, ...readJson<UpgradeOwnershipManifest>(folder, "engine.manifest.json").sharedRegistries.flatMap((registry) => registry.generated)]

/** The line for the owner is the first problem: not a warning, not what went well, and not the words that our checks print above it. */
function redCheck(folder: string, check: string, args: string[], output: string, error?: RegExp): RedCheck {
  const log = join(gitFor(folder, tmpdir()).text(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(), "formulacms/check.log")
  writeFileSync(log, output)
  const lines = output.replace(/\x1b\[[0-9;]*m/g, "").replace(/^Warning: .*(\n +- .*)*/gm, "").replace(/(coverage \w+: .*|could not run\.)\n\s+(- )?/g, "$1 ").replaceAll(`${folder}/`, "").split("\n").map((line) => line.trim().replace(/^- /, "")).filter((line) => line && !/^(\$ |✓|\[ELIFECYCLE\]|Build refused: )|^(?!FAIL\b).*:$/.test(line))
  const at = Math.max(0, [error, /ERR_PNPM|^Error\b|^FATAL ERROR/].map((form) => lines.findIndex((line) => form?.test(line))).find((index) => index >= 0) ?? 0)
  const near = [lines[at] ?? "", ...lines.slice(0, at).reverse(), ...lines.slice(at + 1)]
  const file = near.flatMap((line) => line.match(/[\w@.()[\]/-]*\w\.\w+/g) ?? []).map((name) => name.replace(/\(.*$/, "")).find((name) => existsSync(join(folder, name)) && statSync(join(folder, name)).isFile())
  return { check, command: `pnpm ${args.join(" ")}`, file: file ?? null, line: lines[at] ?? "The command gave no answer.", log }
}

const NO_CODE = /^\.github\/|(^|\/)(LICENSE|\.git[a-z]+)$|\.(md|svg|png|webp|ico)$/
/** The files with code of the new release that the owner changed or deleted. What tools write, texts, pictures, the licence, the files for Git and GitHub, package.json and what the installer left out do not count. Null: nobody knows. */
function changedOurs(folder: string, release: string): string[] | null {
  try {
    const manifest = readJson<UpgradeOwnershipManifest>(folder, "engine.manifest.json"), record = readRecord(folder)
    const assets = [...(record?.items ?? []), ...(record?.deleted ?? [])].flatMap((item) => item.assetPaths ?? [])
    const { notCopied } = parseUpdateRecord(readFileSync(join(folder, UPDATE_RECORD_FILE), "utf8"))
    return gitFor(folder, tmpdir()).text(["diff", "--name-only", "--no-renames", "--diff-filter=a", "-z", release, "HEAD"]).split("\0")
      .filter((path) => path && !NO_CODE.test(path) && !notCopied.includes(path) && classifyUpgradePath(manifest, path, assets, { files: [], exceptions: [] }, {}).class === "engine")
  } catch {
    return null
  }
}

/** Runs the tests. A red test file runs once more, alone: a slow computer makes a test red too. `log` keeps the output of a red run. */
function runTests(folder: string, log: string, release: string, command: string[], error: RegExp, print: (line: string) => void): RedCheck | null {
  const ours = changedOurs(folder, release), all = ours?.length !== 0
  const which = ours ? `You changed or deleted files of formulacms: ${listed(ours)}` : "It is not clear which files of formulacms you changed"
  if (all) print(`${which}. So all tests run. This can take 10 minutes or more.`)
  const run = (args: string[]) => {
    const { green, output } = runIn(folder, args)
    const lines = output.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((line) => line.trim()).filter(Boolean)
    const files = [...new Set(lines.filter((line) => error.test(line)).flatMap((line) => line.match(/\S+\.test\.tsx?/) ?? []))]
    const red = redCheck(folder, "tests", args, output, error)
    const reason = files.length > 0 ? lines.slice(lines.findIndex((line) => error.test(line))).find((line) => !error.test(line)) : null
    return { output, files, red: green ? null : { ...red, line: reason ? `${red.line} ${reason}` : red.line, log } }
  }
  const { output, files, red } = run(all ? ["test:run"] : command)
  if (red) writeFileSync(log, output)
  // A mistake that many files show is no slow computer.
  if (!red || files.length === 0 || files.length > 10) return red
  const again = run(["test:run", ...files, "--no-file-parallelism"])
  writeFileSync(log, `${output}\n${again.output}`)
  if (!again.red) print(`A test failed in ${files.join(", ")} and passed when it ran again alone. The update goes on.`)
  return again.red
}

/** The direct packages of a lock file, each with what package.json asks for and the version that it got. */
const directPackages = (lock: string) => new Map([...(/^ {2}\.:\n([\s\S]*?)^ {0,2}\S/m.exec(lock.replaceAll("\r\n", "\n"))?.[1] ?? "").matchAll(/^ {6}'?([^\s']+)'?:\n {8}specifier: (.+)\n {8}version: ([^(\n]+)/gm)]
  .map(([, name, asked, version]) => [name!, { asked: asked!, version: version! }]))

/**
 * Makes the lock file from the one of the owner. A package that package.json asks
 * for as the new release does gets the version of the release, and every other one
 * keeps the version that the owner has. What the owner wrote in the update itself
 * is their choice.
 */
function makeLock(folder: string, release: string): RedCheck | null {
  // The owner deleted it: without one pnpm takes the newest version of every package, also of those that nobody tested.
  if (!existsSync(join(folder, LOCKFILE))) writeFileSync(join(folder, LOCKFILE), `${release}\n`)
  const [ours, own] = [directPackages(release), directPackages(readFileSync(join(folder, LOCKFILE), "utf8"))]
  const wrong = () => [...directPackages(readFileSync(join(folder, LOCKFILE), "utf8"))].flatMap(([name, { asked, version }]) => {
    const [side, must] = ours.get(name)?.asked === asked ? ["in the new release", ours.get(name)!.version] : ["in your lock file", own.get(name)?.asked === asked ? own.get(name)!.version : version]
    return must === version ? [] : [{ name, must, line: `${name} is ${version} here and ${must} ${side}` }]
  })
  // In CI pnpm would refuse to write the file.
  const first = ["install", "--lockfile-only", "--no-frozen-lockfile"]
  let answer = runIn(folder, first)
  if (!answer.green) return redCheck(folder, "lock file", first, answer.output)
  const pins = wrong().filter(({ must }) => /^\d/.test(must)).map(({ name, must }) => `${name}@${must}`)
  if (pins.length > 0) {
    const second = ["update", "--lockfile-only", "--no-save", ...pins]
    answer = runIn(folder, second)
    if (!answer.green) return redCheck(folder, "lock file", second, answer.output)
  }
  const left = wrong()
  if (ours.size === 0) left.push({ name: "", must: "", line: "The packages of the lock file cannot be read" })
  return left.length === 0 ? null : { check: "lock file", command: `pnpm ${first.join(" ")}`, file: PACKAGE, line: left.map(({ line }) => line).join("; ") }
}

/**
 * Goes on with the update of a site in its work folder: makes the lock file and
 * the generated files, commits them, and runs the checks that need no backend.
 * It stops at the first open point or red check, and nothing can be forced.
 * The next call goes on from there. `print` gets the lines for the owner.
 */
export function checkUpdate(site: string, print: (line: string) => void = () => {}): CheckedUpdate {
  const begins = (step: string) => print(`Checking the copy: ${step}…`)
  let update = openUpdate(site)
  const stop = (red: RedCheck | null = null): CheckedUpdate => ({ ready: update.opened && update.next === LOOK_STEP, red, update })
  if (!update.opened || update.open.length + update.look.length > 0) return stop()
  const { folder, names, changed, next } = update
  const install = ["install", "--frozen-lockfile"]
  if (WRITING_STEPS.includes(next ?? "")) {
    const registries = readJson<UpgradeOwnershipManifest>(folder, "engine.manifest.json").sharedRegistries
    const made = madeFiles(folder)
    if (changed.some((path) => !made.includes(path))) return stop()
    // What a run that was stopped has left.
    update = settleFiles(site, made, false)
    if (!update.opened) return stop()
    begins(WRITING_STEPS[0]!)
    let red = makeLock(folder, gitFor(folder, tmpdir()).text(["cat-file", "blob", `${names.new}:${LOCKFILE}`]))
    for (const [step, command] of [["lock file", install] as const, ...registries.map(({ regenerate }) => ["generated files", regenerate.split(" ").slice(1)] as const)]) {
      if (red) break
      const answer = runIn(folder, [...command])
      if (!answer.green) red = redCheck(folder, step, [...command], answer.output)
    }
    update = settleFiles(site, made, red === null)
    if (red) return stop(red)
    for (const step of WRITING_STEPS) if (update.opened && update.next === step) update = finishStep(site, step, update.content)
  } else {
    if (changed.length > 0) return stop()
    const answer = runIn(folder, install)
    if (!answer.green) return stop(redCheck(folder, "lock file", install, answer.output))
  }
  for (const { name, command, error } of CHECKS) {
    if (!update.opened) return stop()
    if (update.next !== name) continue
    const { content } = update
    begins(name)
    const answer = name === "tests" ? null : runIn(folder, command)
    const red = answer ? answer.green ? null : redCheck(folder, name, command, answer.output, error) : runTests(folder, join(dirname(update.private), "tests.log"), names.new, command, error!, print)
    if (red) return stop(red)
    update = finishStep(site, name, content)
  }
  return stop()
}
