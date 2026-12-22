vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: { desktop: true, mobile: true }, version: 1 })) }))
import { act, render } from "@testing-library/react"
import { useLayoutEffect } from "react"
import { beforeEach, expect, test, vi } from "vitest"
import { applyClassOperationBatch, hashTweakSource, type ClassTweakOperation } from "@/lib/blocks/visual-tweak/class-operations"
import { enumerateTweakLocations } from "@/lib/blocks/visual-tweak/tweak-loc-core.cjs"
import { spacingBatchEditId } from "./spacing-batch"

const mocks = vi.hoisted(() => ({ applySpacingBatchAction: vi.fn(), undoSpacingBatchAction: vi.fn() }))
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: mocks.applySpacingBatchAction,
  undoSpacingBatchAction: mocks.undoSpacingBatchAction,
}))
import { useVisualTweak, VisualTweakProvider } from "./visual-tweak-store"

// The real store path: Save, then the saved Undo twice in the open editor.
const file = "components/blocks/hero.tsx"
const wrap = (classes: string) => `export function Hero() { return <div className="${classes}">Hero</div> }`

function targetOf(source: string) {
  const entry = enumerateTweakLocations(source, file)[0]
  const shape = entry.className
  if (shape.kind !== "literal") throw new Error("Expected a literal class list")
  return {
    loc: entry.loc, tag: "div", sourceHash: hashTweakSource(source),
    sourceClassTokens: shape.literal.value.split(/\s+/), editable: true, templateWide: false,
    label: "Container", path: entry.loc,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState(null, "", `/admin/blocks/undo-auto-${crypto.randomUUID()}`)
})

test("auto, type 48, Save, type 0, Save, then the saved Undo twice: 48 is back, then auto, with no edit left", async () => {
  const sources = [wrap("mx-auto max-w-content")]
  mocks.applySpacingBatchAction.mockImplementation(async ({ edits }: { edits: ClassTweakOperation[] }) => {
    const result = applyClassOperationBatch({ source: sources.at(-1)!, file, operations: edits })
    if (!result.ok) return result
    sources.push(result.source)
    return {
      ok: true, files: [file], sourceHash: hashTweakSource(result.source), checkpointId: `save-${sources.length - 1}`,
      skipped: 0, results: edits.map((edit) => ({ id: spacingBatchEditId(edit), status: "applied" })),
      diffs: result.diffs, targets: [targetOf(result.source)],
    }
  })
  mocks.undoSpacingBatchAction.mockImplementation(async () => {
    const from = sources.pop()!
    const to = sources.at(-1)!
    return { ok: true, files: [], version: 9, sourceHash: hashTweakSource(to), previousSourceHash: hashTweakSource(from), targets: [targetOf(to)], picturesRestored: true }
  })
  let current!: ReturnType<typeof useVisualTweak>
  function Capture() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }); return null }
  render(<VisualTweakProvider type="auto-margin-undo-fixture" view="tablet"><Capture /></VisualTweakProvider>)
  const edit = (suffix: string, valueRem: number, baselineValueRem: number, source: string, auto: boolean) => {
    const target = targetOf(source)
    act(() => current.setEdit(target.loc, "ml", { suffix, valueRem, baselineValueRem, ...(auto ? { autoMargins: ["ml" as const] } : {}), target }))
  }
  edit("12", 3, 0, sources[0], true)
  await act(async () => { await current.save() })
  expect(current.editCount).toBe(0)
  edit("0", 0, 3, sources[1], false)
  expect(current.editCount).toBe(1)
  await act(async () => { await current.save() })
  expect(current.editCount).toBe(0)
  expect(sources).toHaveLength(3)

  await act(async () => { await current.undoSaved() })
  expect(current.editCount).toBe(0)
  edit("12", 3, 3, sources[1], false) // 48 is back: typing it again is no change
  expect(current.editCount).toBe(0)

  await act(async () => { await current.undoSaved() })
  expect(current.editCount).toBe(0)
  edit("0", 0, 0, sources[0], true) // auto is back: a typed 0 counts
  expect(current.editCount).toBe(1)
})
