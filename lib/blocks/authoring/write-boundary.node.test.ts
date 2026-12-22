import { toCamel } from "./naming"
import { blockProfileAny, installedBlockType } from "@/test-utils/block-profile"
import { BLOCK_TYPES } from "@/convex/lib/blocks"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { createBlockRecoverably } from "./create"
import {
  parseBlockSpecJson,
  renameBlockMetadata,
  updateBlockType,
} from "./persist"
import { blockTypeToSpec } from "./despec"

const sourceRoot = process.cwd()
const existingType = BLOCK_TYPES[0] ?? "quote-card"
const camel = toCamel(existingType)
const roots: string[] = []
const files = [
  "lib/blocks/blocks.manifest.json",
  "convex/lib/blocks/index.ts",
  "lib/blocks/builder.ts",
  "components/blocks/block-registry.tsx",
  `convex/lib/blocks/${camel}.ts`,
  `components/blocks/${existingType}.tsx`,
]
const placeMessage =
  "Blocks can't be changed: the file .formulacms/place.json is missing or damaged. To restore it, run git checkout -- .formulacms/place.json."
async function fixture(place?: string) {
  const root = await mkdtemp(join(tmpdir(), "bb1-boundary-"))
  roots.push(root)
  for (const file of files) {
    await mkdir(dirname(join(root, file)), { recursive: true })
    await writeFile(join(root, file), await readFile(join(sourceRoot, file)))
  }
  if (place !== undefined) {
    await mkdir(join(root, ".formulacms"), { recursive: true })
    await writeFile(join(root, ".formulacms/place.json"), place)
  }
  return root
}
const spec = () =>
  parseBlockSpecJson(
    JSON.stringify({
      type: "quote-card",
      label: "Test quote",
      description: "A quotation",
      icon: "Layers",
      group: "misc",
      primary: {
        kind: "group",
        fields: { quote: { kind: "richText", config: { profile: "inline" } } },
      },
    })
  )
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true })
})
describe("block writer identity boundary", blockProfileAny(BLOCK_TYPES), () => {
  for (const marker of [undefined, "{"]) {
    test.each(["create", "update", "rename"])(
      `%s refuses ${marker === undefined ? "missing" : "invalid JSON"} place before any write`,
      async (kind) => {
        const root = await fixture(marker)
        const before = await Promise.all(
          files.map((file) => readFile(join(root, file)))
        )
        const operation =
          kind === "create"
            ? createBlockRecoverably(spec(), { root })
            : kind === "update"
              ? updateBlockType(
                  blockTypeToSpec(installedBlockType(existingType)),
                  { usageCount: 0 },
                  root
                )
              : renameBlockMetadata(existingType, "A different label", root)
        await expect(operation).rejects.toThrow(placeMessage)
        const after = await Promise.all(
          files.map((file) => readFile(join(root, file)))
        )
        expect(after).toEqual(before)
      }
    )
  }
  test("a corrupt ship list cannot change mother's explicit origin", async () => {
    const root = await fixture(JSON.stringify({ format: 1, place: "mother" }))
    await mkdir(join(root, "scripts/starter"), { recursive: true })
    await writeFile(join(root, "scripts/starter/ship-list.json"), "{")
    await createBlockRecoverably(spec(), { root })
    const entries = JSON.parse(
      await readFile(join(root, "lib/blocks/blocks.manifest.json"), "utf8")
    )
    expect(
      entries.find((entry: { type: string }) => entry.type === "quote-card")
        .origin
    ).toBe("system")
  })
  test("child create stamps an explicit user origin", async () => {
    const root = await fixture(JSON.stringify({ format: 1, place: "child" }))
    await createBlockRecoverably(spec(), { root })
    const entries = JSON.parse(
      await readFile(join(root, "lib/blocks/blocks.manifest.json"), "utf8")
    )
    expect(
      entries.find((entry: { type: string }) => entry.type === "quote-card")
        .origin
    ).toBe("user")
  })
})
