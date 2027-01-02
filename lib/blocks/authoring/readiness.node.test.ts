// Release 0.5.6: a new block is "ready" only when Convex has it. FormulaCMS brings it itself, and every
// screen reads the same state from the server.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { join } from "node:path"
import { setImmediate } from "node:timers/promises"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import { loadCurrentBlockDefinition } from "./despec"
import { saveBlock } from "@/test-utils/link-blocks"
import { blockPaths, blockScriptPaths } from "../../site/paths"
import { keepScript } from "./code/keep-script"
import { duplicateBlock, duplicateRevision } from "./duplicate"
import { blockStates, bringBlockToConvex, type BackendBlocks } from "./readiness"
import { readManifest } from "./registration"
import type { BlockSpec } from "./scaffold"
import { BLOCK_CHANGE_RECORD_PATH, BLOCK_WRITE_LOCK_PATH, withBlockWrite } from "./write-lock"

const { push } = vi.hoisted(() => ({ push: vi.fn<(root: string, asked?: string) => Promise<string>>() }))
vi.mock("./convex-push", () => ({ pushToDevelopmentBackend: push, sayInTerminal: vi.fn() }))

const TYPE = "photo-card"
const block: BlockSpec = {
  type: TYPE, label: "Photo card", description: "Photo card", icon: "Layers", group: "misc",
  primary: { kind: "group", fields: { caption: { kind: "text" } } },
  preview: { primary: { caption: "Our crew" } },
}
const body = '<section className="p-8"><Text fields={fields} fieldPath="primary.caption" ctx={ctx} /></section>'
let root: string
/** What Convex has; null: it cannot be reached. */
let convex: BackendBlocks
let whole: NonNullable<BackendBlocks>
const none = { installedTypes: [], archivedTypes: [], contracts: "{}" }

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3210")
  root = await saveBlock(block, body)
  const entry = (await readManifest(root)).find(({ type }) => type === TYPE)!
  whole = { installedTypes: [TYPE], archivedTypes: [], contracts: JSON.stringify({ [TYPE]: await loadCurrentBlockDefinition(root, entry) }) }
  convex = none
  push.mockReset().mockResolvedValue("failed")
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const record = () => {
  const path = join(root, ".formulacms/local/block-tries", `${TYPE}.json`)
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as { number: number; failed: boolean } : null
}
const edit = () => {
  const path = join(root, blockPaths(TYPE, root).descriptor)
  writeFileSync(path, readFileSync(path, "utf8").replace("Our crew", "Our team"))
}
const screen = async () => (await blockStates(root, convex)).states[TYPE]
/** Time passes. An open screen asks every three seconds, as the browser does; `seen` is what it showed. */
async function time(seconds: number, seen: unknown[] = [], open = true) {
  for (let i = 0; i < seconds * 10; i++) {
    if (open && i % 30 === 0) { const now = await screen(); if (seen.at(-1) !== now) seen.push(now) }
    await vi.advanceTimersByTimeAsync(100)
    await setImmediate()
  }
  return seen
}

test("Convex dev brings the block: waiting becomes ready by itself, and nothing is pushed or kept", async () => {
  void bringBlockToConvex(root, TYPE)
  expect(record()).toMatchObject({ number: 1, failed: false })
  expect(await time(4)).toEqual(["waiting"])
  convex = whole
  expect(await time(4)).toEqual(["ready"])
  expect(push).not.toHaveBeenCalled()
  expect(record()).toBeNull()
})

test("three tries fail in every tab; Try again starts at one, joins, and makes the block ready", async () => {
  const files = readFileSync(join(root, blockPaths(TYPE, root).descriptor), "utf8")
  void bringBlockToConvex(root, TYPE)
  expect(await time(110)).toEqual(["waiting", "failed"])
  expect(push).toHaveBeenCalledTimes(3)
  // Another tab, or a reload, reads the same.
  expect(await screen()).toBe("failed")
  // Convex takes the block with the first push of Try again. A second press starts nothing.
  push.mockImplementation(async () => { convex = whole; return "pushed" })
  const again = bringBlockToConvex(root, TYPE)
  expect(bringBlockToConvex(root, TYPE)).toBe(again)
  expect(await time(25)).toEqual(["waiting", "ready"])
  expect(push).toHaveBeenCalledTimes(4)
  expect(record()).toBeNull()
  expect(readFileSync(join(root, blockPaths(TYPE, root).descriptor), "utf8")).toBe(files)
})

test("Convex cannot be reached: the tries say so, and the block is never called ready", async () => {
  convex = null
  expect(await blockStates(root, convex)).toEqual({ states: {}, writing: null, away: true })
  void bringBlockToConvex(root, TYPE)
  // Meant so (owner, 2026-12-26): a stopped Convex uses the three tries, then the sentence offers "Try again".
  expect(await time(110)).toEqual(["waiting", "failed"])
})

test("an existing block that is edited while Convex does not take it is never called waiting or failed", async () => {
  convex = whole
  expect(await screen()).toBe("ready")
  edit()
  expect(await time(200)).toEqual(["ready"])
  expect(record()).toBeNull()
})

test("a block that Convex does not have and nobody brings there (blocks:author) has failed; Try again makes it ready", async () => {
  expect(await screen()).toBe("failed")
  expect(record()).toBeNull()
  // Archived, or Convex cannot be reached: nothing is said.
  convex = { ...none, archivedTypes: [TYPE] }
  expect(await screen()).toBeUndefined()
  convex = null
  expect(await screen()).toBeUndefined()
  convex = none
  push.mockImplementation(async () => { convex = whole; return "pushed" })
  void bringBlockToConvex(root, TYPE)
  expect(await time(25)).toEqual(["waiting", "ready"])
})

test("a block that is made while the states are read keeps its record", async () => {
  void bringBlockToConvex(root, TYPE)
  const reading = blockStates(root, convex)
  const manifest = join(root, "lib/blocks/blocks.manifest.json")
  const entries = JSON.parse(readFileSync(manifest, "utf8")) as { type: string }[]
  writeFileSync(manifest, JSON.stringify([...entries, { ...entries.find(({ type }) => type === TYPE)!, type: "new-card" }]))
  const made = join(root, ".formulacms/local/block-tries/new-card.json")
  writeFileSync(made, JSON.stringify({ at: Date.now(), number: 1, failed: false }))
  await reading
  expect(existsSync(made)).toBe(true)
})

test("Convex takes the block after the tries failed: ready without a press, and an edit is then an edit", async () => {
  void bringBlockToConvex(root, TYPE)
  expect(await time(110)).toEqual(["waiting", "failed"])
  convex = whole
  expect(await screen()).toBe("ready")
  edit()
  expect(await screen()).toBe("ready")
})

test("the owner edits the new block during the tries: still waiting, and the next try takes the new files", async () => {
  void bringBlockToConvex(root, TYPE)
  await time(5)
  edit()
  // Convex has the fields of before.
  convex = whole
  const edited = { ...whole, contracts: whole.contracts.replace("Our crew", "Our team") }
  push.mockImplementation(async () => { convex = edited; return "pushed" })
  expect(await time(60)).toEqual(["waiting", "ready"])
  expect(push).toHaveBeenCalledOnce()
  expect(record()).toBeNull()
})

test.each([["archived", 5, 0], ["deleted", 5, 0], ["deleted", 110, 3]])("the block is %s after %i seconds: the tries end, and nothing is kept", async (change, seconds, pushes) => {
  void bringBlockToConvex(root, TYPE)
  await time(seconds)
  const manifest = join(root, "lib/blocks/blocks.manifest.json")
  writeFileSync(manifest, JSON.stringify((JSON.parse(readFileSync(manifest, "utf8")) as { type: string }[])
    .flatMap((entry) => entry.type !== TYPE ? [entry] : change === "archived" ? [{ ...entry, archived: true }] : [])))
  await time(60)
  expect(await screen()).toBeUndefined()
  expect(record()).toBeNull()
  expect(push).toHaveBeenCalledTimes(pushes)
})

test("another block is saved meanwhile: a busy lock is not a try", async () => {
  let free = () => {}
  const other = withBlockWrite(root, { block: "other", source: "test" }, () => new Promise<void>((done) => { free = done }))
  void bringBlockToConvex(root, TYPE)
  await time(100)
  expect(record()).toMatchObject({ number: 1, failed: false })
  expect(push).not.toHaveBeenCalled()
  free()
  await other
  convex = whole
  expect(await time(6)).toEqual(["ready"])
})

test("signed out, or a restart during the tries: not a failed try; after a time limit Try again is offered", async () => {
  void bringBlockToConvex(root, TYPE)
  await time(6)
  await time(60, [], false)
  expect(record()).toMatchObject({ failed: false })
  expect(await screen()).toBe("waiting")
  await vi.advanceTimersByTimeAsync(180_000)
  expect(await screen()).toBe("failed")
})

test("an old answer stays old: a new try waits for a fresh one", async () => {
  await screen()
  await time(40, [], false)
  void bringBlockToConvex(root, TYPE)
  // Convex has the block, but no screen asked yet.
  convex = whole
  await time(5, [], false)
  expect(record()).toMatchObject({ number: 1 })
  expect(await time(4)).toEqual(["ready"])
  await time(31, [], false)
  void bringBlockToConvex(root, TYPE)
  await time(16, [], false)
  // The answer was 31 seconds old, so nobody can say that Convex has the block.
  expect(record()).toMatchObject({ number: 1, failed: false })
  expect(push).not.toHaveBeenCalled()
})

test("other fields or an archived block in Convex are not ready, and a block that is being written is not listed", async () => {
  void bringBlockToConvex(root, TYPE)
  convex = { ...whole, contracts: whole.contracts.replace("Our crew", "Our team") }
  expect(await screen()).toBe("waiting")
  convex = { ...whole, archivedTypes: [TYPE] }
  expect(await screen()).toBe("waiting")
  convex = whole
  await withBlockWrite(root, { block: TYPE, source: "test" }, async () => {
    const now = await blockStates(root, convex)
    expect(now).toMatchObject({ writing: TYPE, away: false })
    expect(now.states).not.toHaveProperty(TYPE)
  })
  expect(await blockStates(root, convex)).toMatchObject({ states: { [TYPE]: "ready" }, writing: null, away: false })
})

test("a new block that is being written waits, and a write that stopped says nothing: recovery ends it", async () => {
  const local = join(root, ".formulacms/local")
  let stopped = ""
  await withBlockWrite(root, { block: TYPE, source: "test" }, async () => {
    expect(await screen()).toBe("waiting")
    // Also after three tries that failed: this write can bring the block.
    mkdirSync(join(local, "block-tries"), { recursive: true })
    writeFileSync(join(local, "block-tries", `${TYPE}.json`), JSON.stringify({ at: 0, number: 3, failed: true }))
    expect(await screen()).toBe("waiting")
    for (const other of [whole, { ...none, archivedTypes: [TYPE] }, null]) {
      convex = other
      expect(await screen()).toBeUndefined()
    }
    convex = none
    stopped = readFileSync(join(local, BLOCK_CHANGE_RECORD_PATH), "utf8")
  })
  // The server stopped during the write: the record is there, and the process of the lock is gone.
  writeFileSync(join(local, BLOCK_CHANGE_RECORD_PATH), stopped)
  expect(await blockStates(root, convex)).toMatchObject({ states: {}, writing: TYPE })
  const token = "00000000-0000-4000-8000-000000000000", lock = join(local, BLOCK_WRITE_LOCK_PATH)
  mkdirSync(lock, { recursive: true })
  const owner = { pid: 2 ** 30, host: hostname(), token, source: "test", startedAt: new Date().toISOString() }
  writeFileSync(join(lock, `owner-${token}.json`), JSON.stringify(owner))
  expect(await blockStates(root, convex)).toMatchObject({ states: {}, writing: TYPE })
  // The next block change is refused and names the stopped one, as before.
  await expect(withBlockWrite(root, { block: "other", source: "test" }, async () => {}))
    .rejects.toMatchObject({ problem: { kind: "pending", block: TYPE } })
})

test("Duplicate says that Convex does not have the block to copy yet, and writes nothing", async () => {
  vi.useRealTimers()
  const result = await duplicateBlock(TYPE, (await duplicateRevision(TYPE, root))!, "Site crew",
    { root, catalog: () => readBlockPresentationCatalog(), unused: async () => true })
  expect(result).toEqual({ reason: "unconfirmed" })
  expect((await readManifest(root)).at(-1)).toMatchObject({ type: TYPE })
})

test("the packages that the script of a block needs and the project does not have are named", async () => {
  const needs = async (...names: string[]) => {
    const { script } = keepScript(`<section><p>Text</p></section><script type="module">${names.map((name) => `import "${name}"`).join("\n")}</script>`)
    writeFileSync(join(root, blockScriptPaths(TYPE, root).script), script!.source)
    return (await blockStates(root, whole)).packages
  }
  expect(await blockStates(root, whole)).not.toHaveProperty("packages")
  expect(await needs("sample-slider", "react", "@scope/kit/part", "@scope/kit")).toEqual({ [TYPE]: ["sample-slider", "@scope/kit"] })
  expect(await needs("react", "react-dom/client")).toBeUndefined()
  // Only what the script loads: no comment and no text names a package.
  const file = join(root, blockScriptPaths(TYPE, root).script)
  writeFileSync(file, `import { pastedScript } from "@/lib/site/pasted-script"
export const BlockScript = pastedScript(start, {
  libraries: [
    // { package: "commented", load: () => import(/* turbopackOptional: true */ "commented") },
    { package: "sample-slider", load: () => import("sample-slider") },
  ],
})
function start() {
  const text = 'import(/* turbopackOptional: true */ "in-a-text")'
}
`)
  expect((await blockStates(root, whole)).packages).toEqual({ [TYPE]: ["sample-slider"] })
})
