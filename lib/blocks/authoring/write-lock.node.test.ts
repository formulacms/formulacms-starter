import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { afterEach, expect, test } from "vitest"
import { renameBlockMetadata } from "./persist"

const sourceRoot = process.cwd()
const tsxImport = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx")
).href
const roots: string[] = []
const children: ChildProcess[] = []
const recordPath = ".formulacms/local/block-change.pending.json"
async function fixture(place = "mother") {
  const root = await mkdtemp(join(tmpdir(), "bb1-lock-"))
  roots.push(root)
  for (const file of [
    "lib/blocks/blocks.manifest.json",
    "convex/lib/blocks/index.ts",
    "lib/blocks/builder.ts",
    "components/blocks/block-registry.tsx",
  ]) {
    await mkdir(dirname(join(root, file)), { recursive: true })
    await writeFile(join(root, file), await readFile(join(sourceRoot, file)))
  }
  await mkdir(join(root, ".formulacms"), { recursive: true })
  await writeFile(
    join(root, ".formulacms/place.json"),
    JSON.stringify({ format: 1, place })
  )
  return root
}
async function heldCreate(root: string) {
  const code = `import {persistBlockSpec} from ${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/persist.ts"))};
await persistBlockSpec({type:"quote-card",label:"Test quote",description:"A quote",icon:"Layers",group:"misc",primary:{kind:"group",fields:{quote:{kind:"richText",config:{profile:"inline"}}}}},{root:${JSON.stringify(root)},afterStage: async stage=>{if(stage==="descriptor"){console.log("READY");await new Promise(resolve=>process.stdin.once("data",resolve));}}});`
  const child = spawn(
    process.execPath,
    ["--import", tsxImport, "--input-type=module", "-e", code],
    { cwd: sourceRoot, stdio: ["pipe", "pipe", "pipe"] }
  )
  children.push(child)
  let diagnostic = ""
  child.stderr!.on("data", (chunk) => (diagnostic += chunk))
  const ready = new Promise<void>((resolve, reject) => {
    const lines = createInterface({ input: child.stdout! })
    lines.on("line", (line) => {
      if (line === "READY") {
        lines.close()
        resolve()
      }
    })
    child.once("exit", () =>
      reject(new Error(`Worker ended before boundary: ${diagnostic}`))
    )
  })
  await ready
  return child
}
afterEach(async () => {
  for (const child of children.splice(0))
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL")
      await once(child, "exit")
    }
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true })
})
test.each(["mother", "child"])(
  "%s serializes two real processes and the losing writer writes nothing",
  async (place) => {
    const root = await fixture(place)
    const child = await heldCreate(root)
    const before = await readFile(join(root, "lib/blocks/blocks.manifest.json"))
    await expect(
      renameBlockMetadata("quote-card", "Concurrent label", root)
    ).rejects.toThrow(
      /Another block change started (at|on) .+ and is still running\. Try again when it ends\./
    )
    expect(
      await readFile(join(root, "lib/blocks/blocks.manifest.json"))
    ).toEqual(before)
    child.stdin!.end("continue")
    expect((await once(child, "exit"))[0]).toBe(0)
  }
)
test("kill after first write leaves a durable record and refuses the next writer", async () => {
  const root = await fixture()
  const child = await heldCreate(root)
  const record = JSON.parse(await readFile(join(root, recordPath), "utf8"))
  expect(record.block).toBe("quote-card")
  expect(
    record.files.some(
      (file: { path: string; prior: unknown; writtenSha256: string }) =>
        file.path === "convex/lib/blocks/quoteCard.ts" &&
        file.prior === "absent" &&
        /^[a-f0-9]{64}$/.test(file.writtenSha256)
    )
  ).toBe(true)
  child.kill("SIGKILL")
  await once(child, "exit")
  await expect(
    renameBlockMetadata("quote-card", "Later label", root)
  ).rejects.toThrow(
    "A change to the block quote-card stopped before the end. To undo it, run pnpm blocks:recover."
  )
})
