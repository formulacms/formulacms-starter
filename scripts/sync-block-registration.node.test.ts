import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { syncBlockRegistration } from "./sync-block-registration"

const roots: string[] = []
const sourceRoot = process.cwd()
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
    ]
    for (const file of files) {
      await mkdir(dirname(join(root, file)), { recursive: true })
      await writeFile(join(root, file), await readFile(join(sourceRoot, file)))
    }
    await syncBlockRegistration(root, false)
    await syncBlockRegistration(root, true)
    for (const file of files)
      expect(await readFile(join(root, file))).toEqual(
        await readFile(join(sourceRoot, file))
      )
  }
)
