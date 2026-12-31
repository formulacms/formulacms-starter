import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { afterEach, expect, test } from "vitest"
import {
  pendingBlockChange,
  recordBlockFile,
  restoreFileAtomically,
  writeBlockFileAtomically,
  recoverBlockChange,
  withBlockWrite,
  blockChangeRecordPath,
} from "./write-lock"
import { englishBlockWrite, readPlace } from "../../place"
import {
  blockRecoveryMessage,
  blockWriteMessage,
  blockWriteProblem,
} from "./write-messages"
import { createTranslator } from "next-intl"
import fr from "../../../messages/admin/fr.json"

const sourceRoot = process.cwd()
const tsxImport = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx")
).href
const roots: string[] = []
async function fixture(place = "mother") {
  const root = await mkdtemp(join(tmpdir(), "bb1-recover-"))
  roots.push(root)
  await mkdir(join(root, ".formulacms"))
  await writeFile(
    join(root, ".formulacms/place.json"),
    JSON.stringify({ format: 1, place })
  )
  return root
}
async function write(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true })
})

test("exclusive atomic creation refuses an existing file with the existing error and bytes", async () => {
  const root = await fixture()
  const target = join(root, "old.ts")
  await writeFile(target, "owner work")
  await expect(
    withBlockWrite(
      root,
      { block: "quote-card", source: "exclusive" },
      async () => {
        writeBlockFileAtomically(root, "old.ts", "replacement", {
          exclusive: true,
        })
      }
    )
  ).rejects.toMatchObject({
    code: "EEXIST",
    syscall: "open",
    path: target,
    message: `EEXIST: file already exists, open '${target}'`,
  })
  expect(await readFile(target, "utf8")).toBe("owner work")
})

test("an unjournaled rollback snapshot remains the earlier state after the outer catch", async () => {
  const root = await fixture()
  await writeFile(join(root, "old.ts"), "before")
  await expect(
    withBlockWrite(
      root,
      { block: "quote-card", source: "rollback" },
      async () => {
        await writeFile(join(root, "old.ts"), "transient")
        restoreFileAtomically(root, "old.ts", Buffer.from("before"))
        throw new Error("gate failed")
      }
    )
  ).rejects.toThrow("gate failed")
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("before")
  expect(pendingBlockChange(root)).toBeNull()
})

test("SIGKILL after staging leaves prior bytes and recovery removes the staging file", async () => {
  const root = await fixture()
  const target = join(root, "old.ts")
  await writeFile(target, "before")
  const preload = join(root, "pause.cjs")
  await writeFile(
    preload,
    `const fs=require('node:fs');const {syncBuiltinESMExports}=require('node:module');const rename=fs.renameSync;fs.renameSync=function(from,to){if(to===${JSON.stringify(target)}){process.stdout.write('STAGED\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0)}return rename(from,to)};syncBuiltinESMExports();`
  )
  const code = `import {withBlockWrite,writeBlockFileAtomically} from ${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/write-lock.ts"))};await withBlockWrite(${JSON.stringify(root)},{block:'quote-card',source:'staged-kill'},async()=>{writeBlockFileAtomically(${JSON.stringify(root)},'old.ts','after')})`
  const child = spawn(
    process.execPath,
    [
      "--require",
      preload,
      "--import",
      tsxImport,
      "--input-type=module",
      "-e",
      code,
    ],
    { cwd: sourceRoot, stdio: ["ignore", "pipe", "pipe"] }
  )
  let diagnostic = ""
  child.stderr!.on("data", (data) => (diagnostic += data))
  try {
    await new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout! })
      lines.on("line", (line) => {
        if (line === "STAGED") {
          lines.close()
          resolve()
        }
      })
      child.once("exit", () =>
        reject(new Error(diagnostic || "writer exited before staging"))
      )
    })
    expect(await readFile(target, "utf8")).toBe("before")
    expect(
      (await readdir(root)).filter((name) => /^\.old\.ts\..*\.tmp$/.test(name))
    ).toHaveLength(1)
    child.kill("SIGKILL")
    await once(child, "exit")
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL")
      await once(child, "exit")
    }
  }
  const recovery = spawn(
    process.execPath,
    [
      "--import",
      tsxImport,
      join(sourceRoot, "scripts/recover-block-change.ts"),
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] }
  )
  let output = ""
  let errors = ""
  recovery.stdout!.on("data", (data) => (output += data))
  recovery.stderr!.on("data", (data) => (errors += data))
  expect((await once(recovery, "exit"))[0], errors).toBe(0)
  expect(output).toContain("Put back: 0")
  expect(output).toContain("Removed: 0")
  expect(output).not.toContain("kept")
  expect(pendingBlockChange(root)).toBeNull()
  expect(await readFile(target, "utf8")).toBe("before")
  expect(
    (await readdir(root)).filter((name) => /^\.old\.ts\..*\.tmp$/.test(name))
  ).toEqual([])
})

test.each(["mother", "child"])(
  "%s recovery restores our bytes, removes creations and keeps later edits; terminal names separate counts",
  async (place) => {
    const root = await fixture(place)
    // A recovery that keeps a file also syncs the lists of the site.
    for (const path of ["lib/blocks/blocks.manifest.json", "lib/blocks/builder.ts", "convex/lib/blocks/index.ts", "components/blocks/block-registry.tsx", "lib/site/parts.generated.tsx", "app/site-styles.generated.css", "lib/site/chrome.generated.tsx", "lib/site/fonts.generated.ts", "lib/site/scripts.generated.ts", "lib/site/text.generated.ts", "convex/lib/siteTables.generated.ts"])
      await write(root, path, await readFile(join(sourceRoot, path), "utf8"))
    await write(root, "old.ts", "before")
    await write(root, "kept.ts", "before")
    const code = `import {withBlockWrite,recordBlockFile} from ${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/write-lock.ts"))}; import {writeFileSync} from 'node:fs';import {join} from 'node:path'; const root=${JSON.stringify(root)};await withBlockWrite(root,{block:'quote-card',source:'recovery-proof'},async()=>{for(const file of ['old.ts','created.ts','kept.ts']){recordBlockFile(root,file,'ours');writeFileSync(join(root,file),'ours')}console.log('READY');await new Promise(resolve=>process.stdin.once('data',resolve))});`
    const child = spawn(
      process.execPath,
      ["--import", tsxImport, "--input-type=module", "-e", code],
      { cwd: sourceRoot, stdio: ["pipe", "pipe", "pipe"] }
    )
    let diagnostic = ""
    child.stderr!.on("data", (data) => (diagnostic += data))
    try {
      await new Promise<void>((resolve, reject) => {
        const lines = createInterface({ input: child.stdout! })
        lines.on("line", (line) => {
          if (line === "READY") {
            lines.close()
            resolve()
          }
        })
        child.once("exit", () =>
          reject(new Error(diagnostic || "writer exited before record"))
        )
      })
      child.kill("SIGKILL")
      await once(child, "exit")
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL")
        await once(child, "exit")
      }
    }
    const pending = JSON.parse(
      await readFile(blockChangeRecordPath(root), "utf8")
    )
    await writeFile(join(root, "kept.ts"), "later owner work")
    expect(pendingBlockChange(root)?.message).toContain(
      "quote-card stopped before the end"
    )
    await expect(
      withBlockWrite(
        root,
        { block: "quote-card", source: "next" },
        async () => {}
      )
    ).rejects.toThrow("pnpm blocks:recover")
    const recovery = spawn(
      process.execPath,
      [
        "--import",
        tsxImport,
        join(sourceRoot, "scripts/recover-block-change.ts"),
      ],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] }
    )
    let output = ""
    let stderr = ""
    recovery.stdout!.on("data", (data) => (output += data))
    recovery.stderr!.on("data", (data) => (stderr += data))
    expect((await once(recovery, "exit"))[0], stderr).toBe(0)
    expect(output).toContain(
      blockRecoveryMessage(
        {
          block: "quote-card",
          startedAt: pending.startedAt,
          kept: ["kept.ts"],
        },
        englishBlockWrite
      )
    )
    expect(output).toContain("Put back: 1\nRemoved: 1")
    expect(await readFile(join(root, "old.ts"), "utf8")).toBe("before")
    expect(existsSync(join(root, "created.ts"))).toBe(false)
    expect(await readFile(join(root, "kept.ts"), "utf8")).toBe(
      "later owner work"
    )
    expect(pendingBlockChange(root)).toBeNull()
    await expect(
      withBlockWrite(
        root,
        { block: "quote-card", source: "rerun" },
        async () => {}
      )
    ).resolves.toBeUndefined()
  }
)

test("throwing operation rolls back and clears only its own journal", async () => {
  const root = await fixture()
  await write(root, "old.ts", "before")
  await expect(
    withBlockWrite(root, { block: "quote-card", source: "throw" }, async () => {
      recordBlockFile(root, "old.ts", "ours")
      await writeFile(join(root, "old.ts"), "ours")
      throw new Error("gate failed")
    })
  ).rejects.toThrow("gate failed")
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("before")
  expect(pendingBlockChange(root)).toBeNull()
})
test("caught failure preserves intervening edits and keeps pending until explicit recovery", async () => {
  const root = await fixture()
  await write(root, "old.ts", "before")
  await expect(
    withBlockWrite(root, { block: "quote-card", source: "throw" }, async () => {
      recordBlockFile(root, "old.ts", "ours")
      await writeFile(join(root, "old.ts"), "later owner edit")
      throw new Error("gate failed")
    })
  ).rejects.toThrow("gate failed")
  expect(pendingBlockChange(root)).not.toBeNull()
  // A recovery that cannot finish its lists stays open and never takes its own output for ours.
  await expect(recoverBlockChange(root, async () => {
    writeBlockFileAtomically(root, "old.ts", "later owner edit, with the list")
    throw new Error("the lists were refused")
  })).rejects.toThrow("the lists were refused")
  expect(pendingBlockChange(root)).not.toBeNull()
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("later owner edit, with the list")
  await writeFile(join(root, "old.ts"), "later owner edit")
  expect((await recoverBlockChange(root))?.kept).toEqual(["old.ts"])
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("later owner edit")
})
test("journal update before a second write still recovers the first written bytes", async () => {
  const root = await fixture()
  await write(root, "old.ts", "before")
  await expect(
    withBlockWrite(root, { block: "quote-card", source: "twice" }, async () => {
      recordBlockFile(root, "old.ts", "one")
      await writeFile(join(root, "old.ts"), "one")
      recordBlockFile(root, "old.ts", "two")
      throw new Error("before second write")
    })
  ).rejects.toThrow("before second write")
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("before")
})
test.each([
  null,
  {},
  { format: 2, place: "mother" },
  { format: 1, place: "unknown" },
  { format: 1, place: 1 },
])("unknown place fails closed (%j)", async (marker) => {
  const root = await fixture()
  await writeFile(join(root, ".formulacms/place.json"), JSON.stringify(marker))
  expect(() => readPlace(root)).toThrow("place.json is missing or damaged")
})
test("busy messages choose today/earlier day and both dictionaries have ICU singular and plural kept-file lists", () => {
  const french = createTranslator({
    locale: "fr",
    messages: fr,
    namespace: "blocks",
  })
  const now = new Date("2026-12-03T14:10:00Z")
  for (const [locale, t] of [
    ["en", englishBlockWrite],
    ["fr", french],
  ] as const) {
    const today = blockWriteMessage(
      { kind: "busy", startedAt: "2026-12-03T14:05:00Z" },
      t,
      locale,
      now
    )
    const earlier = blockWriteMessage(
      { kind: "busy", startedAt: "2026-12-02T14:05:00Z" },
      t,
      locale,
      now
    )
    expect(today).toContain(locale === "fr" ? "a commencé à" : "started at")
    expect(earlier).toContain(locale === "fr" ? "a commencé le" : "started on")
    for (const count of [1, 2]) {
      const kept = Array.from(
        { length: count + 2 },
        (_, index) => `${index}.ts`
      )
      const message = blockRecoveryMessage(
        { block: "quote-card", startedAt: now.toISOString(), kept },
        t,
        locale
      )
      expect(message).toContain(
        locale === "fr"
          ? `${count} autre${count === 1 ? "" : "s"}`
          : `${count} more`
      )
    }
  }
  expect(blockWriteProblem(new Error("private diagnostic"))).toBeNull()
})

test("an unrelated same-root async chain cannot join a live writer", async () => {
  const root = await fixture()
  let signal!: () => void
  const started = new Promise<void>((resolve) => {
    signal = resolve
  })
  const peer = started.then(() =>
    withBlockWrite(root, { block: "peer", source: "peer" }, async () => {
      throw new Error("peer must not write")
    })
  )
  await withBlockWrite(root, { block: "owner", source: "owner" }, async () => {
    signal()
    await expect(peer).rejects.toThrow("Another block change started")
  })
})
test("a different root owns a different record and a descendant cannot reuse a closed record", async () => {
  const root = await fixture()
  const other = await fixture("child")
  let resume!: () => void
  let child!: Promise<void>
  await withBlockWrite(root, { block: "owner", source: "owner" }, async () => {
    await withBlockWrite(
      other,
      { block: "other", source: "other" },
      async () => {
        expect(
          JSON.parse(await readFile(blockChangeRecordPath(other), "utf8"))
            .source
        ).toBe("other")
      }
    )
    const barrier = new Promise<void>((resolve) => {
      resume = resolve
    })
    child = barrier.then(() =>
      withBlockWrite(
        root,
        { block: "descendant", source: "descendant" },
        async () => {
          expect(
            JSON.parse(await readFile(blockChangeRecordPath(root), "utf8"))
              .source
          ).toBe("descendant")
        }
      )
    )
  })
  resume()
  await child
  expect(pendingBlockChange(root)).toBeNull()
})
test("tsx namespaces join only inherited operations and finite refusals survive constructor duplication", async () => {
  const root = await fixture()
  const code = `import {register} from 'tsx/esm/api';import {readFileSync,writeFileSync} from 'node:fs';import {join} from 'node:path';
import {withBlockWrite,blockChangeRecordPath} from ${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/write-lock.ts"))};
import {BlockWriteRefusal,asBlockWriteRefusal} from ${JSON.stringify(join(sourceRoot, "lib/place.ts"))};
const api=register({namespace:'bb1-context-guard',tsconfig:${JSON.stringify(join(sourceRoot, "tsconfig.json"))}});
try {const foreign=await api.import(${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/write-lock.ts"))},import.meta.url); const place=await api.import(${JSON.stringify(join(sourceRoot, "lib/place.ts"))},import.meta.url);
const error=new place.BlockWriteRefusal({kind:'pending',block:'quote-card'}); if(error instanceof BlockWriteRefusal || !asBlockWriteRefusal(error)?.message.includes('quote-card stopped'))throw new Error('error identity adapter failed');
await withBlockWrite(${JSON.stringify(root)},{block:'quote-card',source:'outer-cli'},async()=>{await foreign.withBlockWrite(${JSON.stringify(root)},{block:'quote-card',source:'inner-service'},async()=>{foreign.recordBlockFile(${JSON.stringify(root)},'nested.ts','written');writeFileSync(join(${JSON.stringify(root)},'nested.ts'),'written');const record=JSON.parse(readFileSync(blockChangeRecordPath(${JSON.stringify(root)}),'utf8'));if(record.source!=='outer-cli'||record.files[0]?.path!=='nested.ts')throw new Error('nested journal split')})});console.log('PASS')}finally{await api.unregister()}`
  const child = spawn(
    process.execPath,
    ["--import", tsxImport, "--input-type=module", "-e", code],
    { cwd: sourceRoot, stdio: ["ignore", "pipe", "pipe"] }
  )
  let output = ""
  let diagnostic = ""
  child.stdout!.on("data", (data) => (output += data))
  child.stderr!.on("data", (data) => (diagnostic += data))
  expect((await once(child, "exit"))[0], diagnostic).toBe(0)
  expect(output.trim()).toBe("PASS")
  expect(pendingBlockChange(root)).toBeNull()
})

test("legacy write and killed-write recovery stay in .nextcms and never create canonical local state", async () => {
  const root = await fixture()
  const legacy = join(root, ".nextcms")
  const pending = join(legacy, "block-change.pending.json")
  const current = join(root, ".formulacms/local")
  await mkdir(legacy)
  await write(root, "old.ts", "before")
  const code = `import {withBlockWrite,recordBlockFile} from ${JSON.stringify(join(sourceRoot, "lib/blocks/authoring/write-lock.ts"))}; import {writeFileSync} from 'node:fs'; import {join} from 'node:path'; const root=${JSON.stringify(root)}; await withBlockWrite(root,{block:'quote-card',source:'legacy-crash'},async()=>{recordBlockFile(root,'old.ts','ours');writeFileSync(join(root,'old.ts'),'ours');recordBlockFile(root,'new.ts','new');writeFileSync(join(root,'new.ts'),'new');console.log('READY');await new Promise(resolve=>process.stdin.once('data',resolve))});`
  const child = spawn(
    process.execPath,
    ["--import", tsxImport, "--input-type=module", "-e", code],
    { cwd: sourceRoot, stdio: ["pipe", "pipe", "pipe"] }
  )
  let diagnostic = ""
  child.stderr!.on("data", (data) => (diagnostic += data))
  try {
    await new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout! })
      lines.on("line", (line) => {
        if (line === "READY") {
          lines.close()
          resolve()
        }
      })
      child.once("exit", () =>
        reject(new Error(diagnostic || "writer exited before record"))
      )
    })
    expect(existsSync(current)).toBe(false)
    expect(JSON.parse(await readFile(pending, "utf8")).source).toBe(
      "legacy-crash"
    )
    // The live in-use marker keeps the existing startup mover from relocating state.
    const { moveLegacyLocalState } = await import("../../local-state/directory")
    moveLegacyLocalState(root)
    expect(existsSync(legacy)).toBe(true)
    expect(existsSync(current)).toBe(false)
    child.kill("SIGKILL")
    await once(child, "exit")
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL")
      await once(child, "exit")
    }
  }
  expect(pendingBlockChange(root)?.message).toContain(
    "quote-card stopped before the end"
  )
  const result = await recoverBlockChange(root)
  expect(result?.restored).toEqual(["old.ts"])
  expect(result?.removed).toEqual(["new.ts"])
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("before")
  expect(existsSync(current)).toBe(false)
  expect(existsSync(pending)).toBe(false)
  await withBlockWrite(
    root,
    { block: "quote-card", source: "legacy-rerun" },
    async () => {
      recordBlockFile(root, "old.ts", "successful")
      await writeFile(join(root, "old.ts"), "successful")
    }
  )
  expect(await readFile(join(root, "old.ts"), "utf8")).toBe("successful")
  expect(existsSync(current)).toBe(false)
})
