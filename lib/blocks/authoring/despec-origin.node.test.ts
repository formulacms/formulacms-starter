import { afterEach, expect, test, vi } from "vitest"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { readListSource } from "@/lib/site/list-source"
import { blockProfile } from "@/test-utils/block-profile"
import { manifestOriginMessage } from "./registration"

const metadataType = REGISTERED_BLOCK_TYPES[0] ?? "own-block"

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
    manifestOriginMessage(metadataType, readListSource().blocks)
  )
})

test("blockTypeToSpec retains its synchronous successful return", blockProfile([metadataType]), async () => {
  const { blockTypeToSpec } = await import("./despec")
  const result = blockTypeToSpec(metadataType)
  expect(result).not.toBeInstanceOf(Promise)
  expect(result.type).toBe(metadataType)
})
