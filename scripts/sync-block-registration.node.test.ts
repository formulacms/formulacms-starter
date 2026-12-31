import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { copyLibraryPaths } from "@/test-utils/fixture-place"
import { syncBlockRegistration } from "./sync-block-registration"

const roots: string[] = []
async function fixture(place: string) {
  const root = await mkdtemp(join(tmpdir(), "bb1-sync-cli-"))
  roots.push(root)
  await mkdir(join(root, ".formulacms"))
  await writeFile(
    join(root, ".formulacms/place.json"),
    JSON.stringify({ format: 1, place })
  )
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true })
})
test.each([false, true])(
  "sync check=%s refuses missing/bad place or pending before manifest reads",
  async (check) => {
    for (const state of ["missing", "bad-json", "pending"]) {
      const root = await fixture("child")
      if (state === "missing") await rm(join(root, ".formulacms/place.json"))
      if (state === "bad-json")
        await writeFile(join(root, ".formulacms/place.json"), "{")
      if (state === "pending") {
        await mkdir(join(root, ".formulacms/local"))
        await writeFile(
          join(root, ".formulacms/local/block-change.pending.json"),
          JSON.stringify({ block: "quote-card" })
        )
      }
      await expect(syncBlockRegistration(root, check)).rejects.toMatchObject({
        code: "BLOCK_WRITE_REFUSED",
      })
    }
  }
)
test.each(["mother", "child"])(
  "%s registration write and check retain current projection",
  async (place) => {
    const root = await fixture(place)
    const files = [
      "lib/blocks/blocks.manifest.json",
      "convex/lib/blocks/index.ts",
      "lib/blocks/builder.ts",
      "components/blocks/block-registry.tsx",
      "lib/site/parts.generated.tsx",
      "app/site-styles.generated.css",
      "lib/site/chrome.generated.tsx",
      "lib/site/fonts.generated.ts",
      "lib/site/scripts.generated.ts",
      "lib/site/text.generated.ts",
      "convex/lib/siteTables.generated.ts",
    ]
    await copyLibraryPaths(root, files)
    const shipped = new Map(await Promise.all(files.map(async (file) => [file, await readFile(join(root, file))] as const)))
    await syncBlockRegistration(root, false)
    await syncBlockRegistration(root, true)
    // A lost file: the site would build without its own parts or styles, and the check would say "up to date".
    for (const file of files.slice(-7)) {
      await rm(join(root, file))
      for (const check of [true, false])
        await expect(syncBlockRegistration(root, check)).rejects.toThrow(`The generated file ${file} is missing.`)
      await writeFile(join(root, file), shipped.get(file)!)
    }
    for (const file of files)
      expect(await readFile(join(root, file))).toEqual(shipped.get(file))
    // The generated archive list is old: the check fails.
    await writeFile(join(root, "engine.manifest.json"), await readFile("engine.manifest.json"))
    const manifest = join(root, files[0]!)
    const entries = JSON.parse(await readFile(manifest, "utf8"))
    await writeFile(manifest, JSON.stringify([{ ...entries[0], archived: true }, ...entries.slice(1)]))
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => { throw new Error(`exit ${code}`) })
    const message = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      await expect(syncBlockRegistration(root, true)).rejects.toThrow("exit 1")
      expect(message).toHaveBeenCalledWith(expect.stringContaining("convex/lib/blocks/index.ts"))
    } finally {
      exit.mockRestore()
      message.mockRestore()
    }
  }
)
