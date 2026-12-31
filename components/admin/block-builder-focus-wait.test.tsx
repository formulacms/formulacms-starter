import { bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { act, fireEvent, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"
import { getFunctionName } from "convex/server"
import type { FieldGenerate } from "./fields/field-editor"

// The rich-text editor is loaded lazily (`next/dynamic`), so its editable
// surface appears only once its code arrives. These tests hold that load
// behind a gate the test releases, which makes "slower than any fixed retry"
// deterministic instead of depending on machine load.
const gate = { release: () => {}, opened: Promise.resolve() }

const SUCCESS_EMPTY = vi.hoisted(() => ({ status: "success" as const, data: [] }))
const catalogData = { installedTypes: INSTALLED_BLOCK_TYPES }
vi.mock("convex/react", () => ({
  useAction: () => vi.fn(),
  useQuery: vi.fn(() => []),
  useQuery_experimental: vi.fn(({ query }) => getFunctionName(query) === "cms/blocks:getPresentationCatalog" ? { status: "success", data: catalogData } : SUCCESS_EMPTY),
}))

vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
  usePrompt: () => vi.fn(),
}))

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

const FIELD_PATH = "primary.features.0.title"
const scrollIntoView = vi.fn()
const stubbed = [
  [HTMLElement.prototype, "getClientRects", () => [new DOMRect()]],
  [HTMLElement.prototype, "getBoundingClientRect", () => new DOMRect()],
  [HTMLElement.prototype, "scrollIntoView", scrollIntoView],
  [Range.prototype, "getClientRects", () => [new DOMRect()]],
  [Range.prototype, "getBoundingClientRect", () => new DOMRect()],
] as const
const originals = stubbed.map(([target, key]) =>
  Object.getOwnPropertyDescriptor(target, key)
)

// Warm the editor's module transform once, so the gated load in each test
// re-runs already-compiled code instead of racing the focus wait limit.
beforeAll(async () => {
  await import("@/components/admin/rich-text-editor")
})

beforeEach(() => {
  // A fresh module graph and a fresh mock per test: `vi.mock` factories are
  // cached until unmocked, so only `vi.doMock` gates the editor every time.
  vi.resetModules()
  scrollIntoView.mockClear()
  gate.opened = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  vi.doMock("@/components/admin/rich-text-editor", async (importOriginal) => {
    await gate.opened
    return importOriginal()
  })
  for (const [target, key, value] of stubbed)
    Object.defineProperty(target, key, { configurable: true, value })
})

afterEach(() => {
  vi.useRealTimers()
  gate.release()
  vi.doUnmock("@/components/admin/rich-text-editor")
  stubbed.forEach(([target, key], i) => {
    const original = originals[i]
    if (original) Object.defineProperty(target, key, original)
    else Reflect.deleteProperty(target, key)
  })
})

async function renderFocusedRichTextField(generate?: FieldGenerate, isStillCurrent?: () => boolean) {
  // Import after the module reset so the builder, the block definitions it
  // reads and the gated editor all come from the same fresh graph.
  const { blockDefs } = await import("@/convex/lib/blocks")
  const { group, list, richText } =
    await import("@/convex/lib/blocks/primitives")
  const { createSampleBlock } = await import("@/lib/blocks/sample")
  const { BlockBuilder } = await import("@/components/admin/block-builder")
  const def = blockDefs[bannerType]
  Reflect.set(blockDefs, bannerType, {
    ...def,
    primary: group({
      ...def.primary.config.fields,
      features: list(group({ title: richText({ profile: "inline" }) })),
    }),
  })
  const block: Block = { ...createSampleBlock(bannerType), id: "wait" }
  Reflect.set(block.primary, "features", [{ title: "{}" }])
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const view = render(
    <BlockBuilder
      blocks={[block]}
      onChange={vi.fn()}
      currentLocale="en"
      pickerOpen={false}
      onPickerOpenChange={vi.fn()}
      selectedBlockId={block.id}
      focusedFieldTarget={{
        blockId: block.id,
        fieldPath: FIELD_PATH,
        nonce: 1,
        ...(isStillCurrent ? { isStillCurrent } : {}),
      }}
      generate={generate}
    />
  )
  const field = view.container.querySelector<HTMLElement>(
    `[data-block-field-path="${FIELD_PATH}"]`
  )
  if (!field) throw new Error("Expected the primary-list rich-text field")
  return { view, field }
}

// Longer than the former fixed 300 ms retry, so a timed retry cannot pass. The
// clock stands still from the first render, so a busy computer never reaches
// the limit at which the builder gives up waiting.
async function waitPastFixedRetry() {
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await act(() => vi.advanceTimersByTimeAsync(400))
  vi.useRealTimers()
}

describe("BlockBuilder focus for a lazily loaded editor", () => {
  it("focuses the rich-text field once its editor finishes loading", blockProfile([]), async () => {
    const { field } = await renderFocusedRichTextField()
    await waitPastFixedRetry()
    // While its editor is still loading the field is not scrolled to: the
    // form and the preview share one scroller, and a scroll would move the
    // preview under a double click. It comes into view after the clicks.
    expect(scrollIntoView).not.toHaveBeenCalledWith({ block: "center" })
    expect(field.querySelector("[contenteditable='true']")).toBeNull()
    expect(document.activeElement).toBe(document.body)

    await act(async () => gate.release())
    await waitFor(
      () => {
        expect(field.contains(document.activeElement)).toBe(true)
        expect(document.activeElement).toHaveAttribute(
          "contenteditable",
          "true"
        )
      },
      { timeout: 15_000 }
    )
  })

  it("waits for the editor instead of focusing a button beside the field", blockProfile([]), async () => {
    const { field } = await renderFocusedRichTextField({
      run: vi.fn(),
      runRefine: vi.fn(),
      runBlock: vi.fn(),
    })
    expect(field.querySelector("button")).not.toBeNull()
    await waitPastFixedRetry()
    expect(document.activeElement).toBe(document.body)

    await act(async () => gate.release())
    await waitFor(
      () =>
        expect(document.activeElement).toHaveAttribute(
          "contenteditable",
          "true"
        ),
      { timeout: 15_000 }
    )
    expect(field.contains(document.activeElement)).toBe(true)
  })

  it.each(["before the frame", "while the editor loads"] as const)(
    "discards an expired checklist focus %s",
    blockProfile([]),
    async (phase) => {
      let current = phase === "while the editor loads"
      const isStillCurrent = vi.fn(() => current)
      const { field } = await renderFocusedRichTextField(undefined, isStillCurrent)
      await waitPastFixedRetry()
      current = false
      await act(async () => gate.release())
      await waitFor(() => expect(field.querySelector("[contenteditable='true']")).not.toBeNull())
      expect(isStillCurrent).toHaveReturnedWith(false)
      expect(document.activeElement).toBe(document.body)
    },
  )

  it("does not take focus after the user has interacted elsewhere", blockProfile([]), async () => {
    const { field } = await renderFocusedRichTextField()
    await waitPastFixedRetry()
    expect(field.querySelector("[contenteditable='true']")).toBeNull()
    fireEvent.pointerDown(document.body)

    await act(async () => gate.release())
    await waitFor(
      () =>
        expect(field.querySelector("[contenteditable='true']")).not.toBeNull(),
      { timeout: 15_000 }
    )
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    })
    expect(document.activeElement).toBe(document.body)
  })
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
