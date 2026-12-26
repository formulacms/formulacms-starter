import { beforeEach, describe, expect, test, vi } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import type { Block } from "@/convex/lib/blocks"
import { fixtureProseType } from "@/test-utils/fixture-blocks"

vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { ALL_FIXTURE_BLOCK_DEFS, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: ALL_FIXTURE_BLOCK_DEFS })
})

// A seam spy: count how many blocks the page check actually re-validates.
const writeBlockFields = vi.hoisted(() => vi.fn())
const real = vi.hoisted(() => ({
  write: null as null | ((...args: unknown[]) => unknown),
}))
vi.mock("@/convex/lib/richtext/write", async (importActual) => {
  const actual =
    await importActual<typeof import("@/convex/lib/richtext/write")>()
  real.write = actual.writeBlockFields as never
  writeBlockFields.mockImplementation((...args: unknown[]) =>
    real.write!(...args)
  )
  return { ...actual, writeBlockFields }
})

import { prepareBlockTitles, prepareBlockTitleDraft } from "./title-write"

function hero(id: string, title?: string): Block {
  const sample = createSampleBlock(fixtureProseType)
  return {
    ...sample,
    id,
    primary: { ...sample.primary, ...(title ? { heading: title } : {}) },

  } as Block
}

const legacy = '<p><strong>Bonjour</strong> <a href="/fr">équipe</a></p>'

describe("the page title check is incremental", () => {
  beforeEach(() => {
    writeBlockFields.mockClear()
  })

  test("unchanged block objects are not re-checked", () => {
    const blocks = [hero("a"), hero("b"), hero("c")]
    const first = prepareBlockTitles(blocks, "en")
    expect(writeBlockFields).toHaveBeenCalledTimes(3)
    writeBlockFields.mockClear()
    const second = prepareBlockTitles(first.value, "en")
    expect(writeBlockFields).toHaveBeenCalledTimes(0)
    expect(second.value).toBe(first.value)
  })

  test("only the block whose identity changed is checked again", () => {
    const first = prepareBlockTitles(
      [hero("a"), hero("b"), hero("c")],
      "en"
    ).value
    writeBlockFields.mockClear()
    const edited = first.map((block, index) =>
      index === 1
        ? ({ ...block, primary: { ...block.primary } } as Block)
        : block
    )
    const next = prepareBlockTitles(edited, "en")
    expect(writeBlockFields).toHaveBeenCalledTimes(1)
    expect(next.value[0]).toBe(first[0])
    expect(next.value[2]).toBe(first[2])
  })

  test("a different locale or a write-time call never reuses the result", () => {
    const blocks = prepareBlockTitles([hero("a")], "en").value
    writeBlockFields.mockClear()
    prepareBlockTitles(blocks, "fr")
    expect(writeBlockFields).toHaveBeenCalledTimes(1)
    prepareBlockTitles(blocks, "fr", [], true)
    prepareBlockTitles(blocks, "fr", [], true)
    expect(writeBlockFields).toHaveBeenCalledTimes(3)
  })

  test("reports from a reused block are identical to a fresh check", () => {
    const blocks = [hero("a"), hero("legacy", legacy), hero("c")]
    const fresh = prepareBlockTitles(blocks, "en")
    const freshReports = JSON.stringify(fresh.reports)
    expect(fresh.reports).toEqual([
      {
        locale: "en",
        blockId: "legacy",
        fieldPath: "primary.heading",
        removedLinks: [{ href: "/fr" }],
      },
    ])
    // The same input objects again: served from the reused results.
    writeBlockFields.mockClear()
    const reused = prepareBlockTitles(blocks, "en")
    expect(writeBlockFields).toHaveBeenCalledTimes(0)
    expect(JSON.stringify(reused.reports)).toBe(freshReports)
    expect(reused.value).toEqual(fresh.value)
    // Previous reports for the same field still merge, not duplicate.
    const withPrevious = prepareBlockTitles(blocks, "en", fresh.reports)
    expect(withPrevious.reports).toHaveLength(1)
  })

  test("prepareBlockTitleDraft keeps its report contract on reused blocks", () => {
    const blocks = [hero("a"), hero("legacy", legacy)]
    const first = prepareBlockTitleDraft({ blocks }, "en", [])
    const again = prepareBlockTitleDraft(
      { blocks },
      "en",
      first.removedTitleLinks
    )
    expect(again.removedTitleLinks).toEqual(first.removedTitleLinks)
    expect(again.blocks).toEqual(first.blocks)
  })
})
