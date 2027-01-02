import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import type TypeScript from "typescript"
import { BlockWriteRefusal } from "../../place"
import { localStateDirectory } from "../../local-state/directory"
import { blockScriptPaths } from "../../site/paths"
import { loadCurrentBlockDefinition } from "./despec"
import { isPackageName, packageOf } from "./package-name"
import { rootFile } from "./paths"
import { readManifestSync } from "./registration"
import { backendQuestions, blockWriterWorks, pendingBlockChange, withBlockLock } from "./write-lock"

/** What a screen may say of a block. Not in the answer: not known, so never "ready". */
export type BlockState = "ready" | "waiting" | "failed"
/** `writing`: a block whose files are being changed now. `away`: Convex cannot be reached.
 * `packages`: what the script of a block needs from npm and the project does not have, for each block that misses one. */
export type BlockStates = { states: Record<string, BlockState>; writing: string | null; away: boolean; packages?: Record<string, string[]> }
/** `getBlockAuthoringState`, or null when Convex cannot be reached. */
export type BackendBlocks = { installedTypes: string[]; archivedTypes: string[]; contracts: string } | null

/** On disk, for each new block: only the tries, never "ready". Create, Duplicate and "Try again" make it. */
type Tries = { at: number; number: number; failed: boolean }

const TRIES = 3
/** Longer than one try can take. After it nobody works on the block. */
const QUIET_MS = 180_000
const BUSY_MS = 2_000
/** An open screen asks every few seconds. Without one nobody knows the state. */
const ANSWER_MS = 30_000

/** One for the server, also when Next.js loads this file more than once. */
const shared = ((globalThis as Record<symbol, unknown>)[Symbol.for("formulacms.block-readiness")] ??= {
  running: new Map(), answer: { at: 0, value: null },
}) as {
  running: Map<string, Promise<void>>
  /** The login of a request ends after a minute, so the tries read what the screens asked. */
  answer: { at: number; value: BackendBlocks }
}

const triesPath = (root: string, type: string) =>
  rootFile(root, join(relative(root, localStateDirectory(root)), "block-tries", `${type}.json`))

function readTries(root: string, type: string): Tries | null {
  try {
    return JSON.parse(readFileSync(triesPath(root, type), "utf8")) as Tries
  } catch {
    return null
  }
}

function saveTries(root: string, type: string, number: number, failed = false) {
  const path = triesPath(root, type)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, JSON.stringify({ at: Date.now(), number, failed } satisfies Tries))
}

const endTries = (root: string, type: string) => rmSync(triesPath(root, type), { force: true })

const activeBlocks = (root: string) =>
  readManifestSync(root).filter((entry) => entry.selected !== false && !entry.archived)

/** The fields that the files of the block have now. Null: archived or deleted. */
async function fieldsOf(root: string, type: string) {
  const entry = activeBlocks(root).find((item) => item.type === type)
  return entry ? JSON.stringify(await loadCurrentBlockDefinition(root, entry)) : null
}

/** The packages that the script of a block loads before it starts (`libraries` in `script.js`) and that are not in the project. */
async function missingPackages(root: string, type: string): Promise<string[]> {
  let source: string
  try {
    source = readFileSync(rootFile(root, blockScriptPaths(type, root).script), "utf8")
  } catch {
    return []
  }
  if (!/\bimport\s*\(/.test(source)) return []
  const { default: ts } = await import("typescript")
  const needed = new Set<string>()
  const look = (node: TypeScript.Node, isLoaded: boolean): void => {
    if (isLoaded && ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      for (const from of node.arguments.slice(0, 1)) if (ts.isStringLiteralLike(from)) needed.add(packageOf(from.text))
    const loads = isLoaded || (ts.isPropertyAssignment(node) && node.name.getText() === "libraries")
    ts.forEachChild(node, (child) => look(child, loads))
  }
  look(ts.createSourceFile("script.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), false)
  return [...needed].filter((name) => !isPackageName(name) || !existsSync(join(root, "node_modules", name, "package.json")))
}

const isInstalled = (answer: BackendBlocks, type: string) =>
  !!answer?.installedTypes.includes(type) && !answer.archivedTypes.includes(type)

/** Convex has the block, not archived, with exactly these fields. */
const has = (answer: BackendBlocks, type: string, fields: string) =>
  isInstalled(answer, type) && JSON.stringify(JSON.parse(answer!.contracts)[type]) === fields

/** The one answer to "is this block ready?", in the order of the list of blocks. A block without tries
 * that Convex has is an existing one: an edit that Convex did not take yet does not make it a new block again.
 * One that Convex does not have (made with `blocks:author`) needs "Try again". */
export async function blockStates(root: string, answer: BackendBlocks): Promise<BlockStates> {
  shared.answer = { at: Date.now(), value: answer }
  const writing = pendingBlockChange(root)?.problem.block ?? null
  const states: BlockStates["states"] = {}
  const active = activeBlocks(root).map(({ type }) => type)
  for (const type of active) {
    if (type === writing) {
      // A new block waits from its first file on. A write that stopped is for `blocks:recover`.
      if (answer && ![...answer.installedTypes, ...answer.archivedTypes].includes(type) && blockWriterWorks(root))
        states[type] = "waiting"
      continue
    }
    const tries = readTries(root, type)
    // A file that cannot be read now is not ready.
    const fields = tries && await fieldsOf(root, type).catch(() => null)
    if (tries && !(fields && has(answer, type, fields)))
      states[type] = tries.failed || Date.now() - tries.at > QUIET_MS ? "failed" : "waiting"
    else if (isInstalled(answer, type)) states[type] = "ready"
    else if (answer && !answer.archivedTypes.includes(type)) states[type] = "failed"
    if (tries && states[type] === "ready") endTries(root, type)
  }
  const folder = join(triesPath(root, "x"), "..")
  const kept = (() => { try { return readdirSync(folder) } catch { return [] } })().map((name) => name.replace(/\.json$/, ""))
  // Read again: a block can be made while the states are read.
  const now = activeBlocks(root).map(({ type }) => type)
  for (const type of kept) if (type !== writing && !now.includes(type)) endTries(root, type)
  const packages = Object.fromEntries((await Promise.all(active.map(async (type) => [type, await missingPackages(root, type)] as const))).filter(([, names]) => names.length))
  return { states, writing, away: !answer, ...(Object.keys(packages).length ? { packages } : {}) }
}

const isFresh = () => Date.now() - shared.answer.at <= ANSWER_MS

/** One try. The push has the write lock for itself; it changes no block file. */
async function tryOnce(root: string, type: string, number: number) {
  const questions = backendQuestions(root, {
    address: process.env.NEXT_PUBLIC_CONVEX_URL,
    // No fresh answer: no yes, and the question is asked again.
    read: async () => (isFresh() ? shared.answer.value : null),
  })
  const ask = async (how: (yes: (answer: unknown) => boolean) => Promise<boolean>) => {
    const fields = await fieldsOf(root, type)
    const taken = !!fields && await how((answer) => has(answer as BackendBlocks, type, fields))
    const now = await fieldsOf(root, type)
    if (!now) return "gone"
    if (now !== fields) return "again"
    return taken ? "ready" : isFresh() ? "no" : "unknown"
  }
  // `convex dev` gets its time first. Other blocks can be saved meanwhile.
  const first = number === 1 ? await ask(questions.ask) : "no"
  return first !== "no" ? first
    : withBlockLock(root, "bringBlockToConvex", () => ask((yes) => questions.takes(yes, 500)))
}

async function runTries(root: string, type: string) {
  for (let number = 1; number <= TRIES; ) {
    saveTries(root, type, number)
    const outcome = await tryOnce(root, type, number).catch(async (error: unknown) => {
      // Another block is being saved: that is not a try.
      if (error instanceof BlockWriteRefusal && error.problem.kind === "busy") return "again"
      ;(await import("./convex-push")).sayInTerminal(root, "The block could not be brought to Convex", error)
      return "no"
    })
    if (outcome === "ready" || outcome === "gone") return endTries(root, type)
    if (outcome === "unknown") return
    if (outcome === "no") number++
    await new Promise((done) => setTimeout(done, BUSY_MS))
  }
  saveTries(root, type, TRIES, true)
}

/** Brings a block to Convex: at most three tries. A second start for the same block joins the first.
 * The promise is the end of the tries. The record is there at once. */
export function bringBlockToConvex(root: string, type: string): Promise<void> {
  const key = `${root}\n${type}`
  const running = shared.running.get(key)
  if (running) return running
  if (!activeBlocks(root).some((entry) => entry.type === type)) return Promise.resolve()
  const run = runTries(root, type).catch(() => {}).finally(() => shared.running.delete(key))
  shared.running.set(key, run)
  return run
}
