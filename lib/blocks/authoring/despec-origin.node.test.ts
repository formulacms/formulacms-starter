import { afterEach, expect, test, vi } from "vitest"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { manifestOriginMessage } from "./registration"

const metadataType = REGISTERED_BLOCK_TYPES[0]

afterEach(() => {
  vi.doUnmock("@/lib/site/list-source")
  vi.resetModules()
})

test("synchronous blockTypeToSpec refuses originless metadata through metaFor", async () => {
  vi.doMock("@/lib/site/list-source", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/site/list-source")>(),
    readListFile: () => [
      {
        type: metadataType,
        label: "Test",
        description: "Test",
        icon: "Layout",
        group: "layout",
      },
    ],
  }))
  vi.resetModules()
  await expect(
    (async () => {
      const { blockTypeToSpec } = await import("./despec")
      return blockTypeToSpec(metadataType)
    })()
  ).rejects.toThrow(
    manifestOriginMessage(metadataType, "lib/blocks/blocks.manifest.json")
  )
})

test("blockTypeToSpec retains its synchronous successful return", async () => {
  const { blockTypeToSpec } = await import("./despec")
  const result = blockTypeToSpec(metadataType)
  expect(result).not.toBeInstanceOf(Promise)
  expect(result.type).toBe(metadataType)
})
