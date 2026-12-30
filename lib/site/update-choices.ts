import { isUtf8 } from "node:buffer"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { PACKAGE, SECTIONS, isObject, type Json } from "./compare-release"
import { answerPoints, type OpenUpdate } from "./update-folder"
import type { OpenPoint } from "./update-record"
import { gitFor, readTree, setEntry, setPackage, withForm, type Git } from "./write-update"

type Opened = Extract<OpenUpdate, { opened: true }>
const LINES = 20


/** What "Take ours" does to a file of the work folder, place by place: the lines that go and those that come. Without a text that can be read there are none to name. */
function difference(git: Git, path: string, next: Buffer): string[] {
  const answer = git.run(["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-cr-at-eol", "--unified=0", "--", path, "-"], next).stdout
  const lines = isUtf8(answer) ? answer.toString("utf8").split("\n") : []
  const first = lines.findIndex((line) => line.startsWith("@@"))
  return first < 0 ? [] : lines.slice(first).filter((line) => line && !line.startsWith("\\")).map((line) => {
    const [, at, count] = /^@@ -(\d+)(,0)?/.exec(line) ?? []
    return at ? (count ? `Before line ${Number(at) + 1}:` : `Line ${at}:`) : `${line[0]} ${line.slice(1).trimEnd()}`
  })
}

const isPackage = ({ point, old, new: next, site }: OpenPoint) => point?.length === 1 && [old, next, site].some((value) => isObject(value) && SECTIONS.some((section) => Object.hasOwn(value, section)))
function shown(value: unknown): string {
  if (value === undefined || value === null) return "none"
  return isObject(value) ? [...new Set(Object.values(value).map(shown))].join(", ") : typeof value === "string" ? value : JSON.stringify(value)
}

/** The entry as package.json in the work folder has it now: the owner may have changed it there. */
function present(point: OpenPoint, folder: string): unknown {
  const json = JSON.parse(readFileSync(join(folder, PACKAGE), "utf8")) as Json
  const at = (path: string[]) => path.reduce<unknown>((value, key) => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined), json)
  return isPackage(point) ? SECTIONS.map((section) => at([section, ...point.point!])).find((version) => version !== undefined) : at(point.point!)
}

function questionOf(point: OpenPoint, folder: string, git: Git, blob: (side: "old" | "new", path: string) => Buffer | null): string {
  const choice = "Keep yours / Take ours / Decide later [k/t/d] "
  const { path } = point
  if (point.point) return `You have ${point.point.join(".")} ${shown(present(point, folder))}, formulacms has ${shown(point.new)}. ${choice}`
  if (!existsSync(join(folder, path)) && point.site === null) return `You deleted ${path}, and formulacms changed it. ${choice}`
  const next = blob("new", path)
  if (!next) return `You changed ${path}, and formulacms deleted it. If you take ours, the file is deleted. ${choice}`
  const lines = difference(git, path, next)
  const lost = lines.length === 0 ? "If you take ours, your change is lost. "
    : `If you take ours, the lines with - go and the lines with + come:\n${[...lines.slice(0, LINES), ...(lines.length > LINES ? [`… and ${lines.length - LINES} more lines`] : [])].map((line) => `  ${line}`).join("\n")}\n`
  return `You and formulacms both changed ${path}. ${lost}${choice}`
}

/** Puts the side of formulacms into the work folder: a file, or one entry of package.json. */
function takeOurs({ path, point, ...sides }: OpenPoint, folder: string, blob: (side: "old" | "new", path: string) => Buffer | null, executable: boolean) {
  const place = join(folder, path)
  const next = blob("new", path)
  if (point) {
    const text = readFileSync(place, "utf8")
    const [json, like] = [JSON.parse(text) as Json, JSON.parse(blob("new", PACKAGE)!.toString("utf8")) as Json]
    const set = isPackage({ path, point, ...sides }) ? setPackage : setEntry
    set(json, point, sides.new, like)
    writeFileSync(place, withForm(text, json))
    return
  }
  rmSync(place, { recursive: true, force: true })
  if (!next) return
  mkdirSync(dirname(place), { recursive: true })
  writeFileSync(place, next)
  chmodSync(place, executable ? 0o755 : 0o644)
}

/**
 * Asks the owner about each file, and each entry of package.json, that both
 * sides changed. Before the choice it shows what "Take ours" does to their file.
 * The answers are saved as one commit of the update. What nobody decided stays
 * open, and is asked again by the next run. At the end it names the files that
 * Git joined by itself.
 */
export async function choose(site: string, update: Opened, ask: (question: string) => Promise<string>, print: (line: string) => void): Promise<OpenUpdate> {
  if (update.open.length + update.look.length === 0) return update
  const { folder, names } = update
  const git = gitFor(folder, tmpdir())
  const trees = { old: readTree(git, names.old), new: readTree(git, names.new) }
  const blob = (side: "old" | "new", path: string) => (trees[side].has(path) ? git.bytes(["cat-file", "blob", trees[side].get(path)!.oid]) : null)
  const answers = new Map<OpenPoint, "keep" | "take">()
  for (const point of update.open) {
    const question = questionOf(point, folder, git, blob)
    let answer: string
    do answer = (await ask(question)).trim().toLowerCase()
    while (!/^(|k|keep|keep yours|t|take|take ours|d|decide|later|decide later)$/.test(answer))
    // Ctrl-C and Enter decide nothing.
    if (/^[kt]/.test(answer)) answers.set(point, answer.startsWith("k") ? "keep" : "take")
  }
  if (update.look.length > 0) print(`Your changes and ours are joined in these files: ${update.look.join(", ")}. Check them first.`)
  return answerPoints(site, [...answers.keys()], () => {
    for (const [point, answer] of answers) if (answer === "take") takeOurs(point, folder, blob, trees.new.get(point.path)?.mode === "100755")
  })
}
