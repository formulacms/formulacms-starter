import { blockProfile } from "@/test-utils/block-profile"
import { act, cloneElement, type ReactElement } from "react"
import { fireEvent, render, waitFor } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { asFixtureCards, fixtureAsBlock, fixtureCardsType } from "@/test-utils/fixture-blocks"
import { FixtureParts, playPartGroups } from "@/test-utils/fixture-renderers"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal())
})
vi.mock("@/components/blocks/block-sim-registry", () => ({
  BLOCK_SIM_COMPONENTS: {
    "fixture-cards": (block: Block, ctx: BlockRenderContext) => (
      <FixtureParts block={block} ctx={{
        ...ctx,
        previewKitBlock: (rendered) =>
          cloneElement((ctx.previewKitBlock?.(rendered) ?? rendered) as ReactElement<Record<string, unknown>>, {
            "data-tweak-loc": "parts:1:1",
            "data-tweak-source": "hash",
          }),
      }} />
    ),
  },
}))
vi.mock("./sim-size-reporter", () => ({ SimSizeReporter: () => null }))
import { currentSimBridge, type SimEdit } from "./sim-frame-bridge"
import { SimSampleFrame } from "./sim-sample-frame"

const rects = Object.getOwnPropertyDescriptor(Element.prototype, "getClientRects")!
let stop: () => void
beforeEach(() => {
  stop = playPartGroups()
  // jsdom has no layout: a text in a closed part has no box, except its summary.
  Object.defineProperty(Element.prototype, "getClientRects", {
    configurable: true,
    value(this: Element) {
      return this.closest("details:not([open])") && !this.closest("summary") ? [] : [new DOMRect()]
    },
  })
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})
afterEach(() => {
  stop()
  Object.defineProperty(Element.prototype, "getClientRects", rects)
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  vi.restoreAllMocks()
})

function open() {
  const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
  const seed = fixtureAsBlock({ ...sample, items: [0, 1, 2].map(() => structuredClone(sample.items[0]!)) })
  const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
  const target = { loc: "parts:1:1", tag: "section", sourceHash: "hash", sourceClassTokens: [], editable: true, templateWide: false }
  const { container } = render(<SimSampleFrame seed={seed} targets={[target]}
    context={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
    outline={resolvePageOutline({ blocks: [seed], locale: "en", mode: "section" })} />)
  const bridge = currentSimBridge(window)!
  const change = vi.fn((edit: SimEdit) => Boolean(edit))
  bridge.connect("parent", { change, history: vi.fn(), groupEnd: vi.fn(), save: vi.fn() })
  let revision = 0
  return {
    change,
    messages: () => post.mock.calls.map(([message]) => message as { type: string; parts?: { path: string; repeated: boolean }[] }),
    shows: (mode: "edit" | "preview") => act(() => {
      expect(bridge.replace({
        generation: bridge.generation, sessionId: "parent", revision: ++revision,
        values: {}, selection: null, replay: 0, reset: 0, mode,
      })).toBe(true)
    }),
    parts: () => [...container.querySelectorAll("details")].map((part) => part.open),
    names: () => new Set([...container.querySelectorAll("details")].map((part) => part.getAttribute("name"))).size,
    summary: (index: number) => container.querySelectorAll("summary")[index]!,
    field: (path: string) => container.querySelector(`[data-sim-field="${path}"]`)!,
  }
}

test("Edit shows every part of a group open, with its texts in the list; Preview opens and closes them as the site", blockProfile([]), async () => {
  const view = open()
  expect(view.parts()).toEqual([true, true, true])
  view.shows("edit")
  expect(view.parts()).toEqual([true, true, true])
  await waitFor(() => expect(view.messages().findLast(({ type }) => type === "parts-available")?.parts?.filter(({ path }) => path.endsWith("body")))
    .toEqual([expect.objectContaining({ repeated: true })]))
  // A click selects: the part stays open.
  fireEvent.click(view.summary(1))
  expect(view.parts()).toEqual([true, true, true])

  view.shows("preview")
  expect(view.parts()).toEqual([true, false, false])
  expect(view.names()).toBe(1)
  fireEvent.click(view.summary(1))
  expect(view.parts()).toEqual([false, true, false])
  // What the visitor action opened and closed is forgotten in both directions.
  view.shows("edit")
  expect(view.parts()).toEqual([true, true, true])
  expect(view.field("items.2.body")).toBeInTheDocument()
  view.shows("preview")
  expect(view.parts()).toEqual([true, false, false])
})

test("a space typed in the text of a summary stays in the text, and the part stays open", blockProfile([]), async () => {
  const view = open()
  fireEvent.click(view.field("items.1.title"))
  const host = await waitFor(() => {
    const node = view.summary(1).querySelector<HTMLElement & { editor: Editor }>("[contenteditable]")
    expect(node).not.toBeNull()
    return node!
  })
  const before = view.messages().filter(({ type }) => type.startsWith("target-")).length
  act(() => { host.editor.chain().focus("end").insertContent(" ").run() })
  // On the release of the key, the browser clicks the summary around the editor.
  fireEvent.click(view.summary(1), { detail: 0 })
  // A click that places the caret.
  fireEvent.click(host, { detail: 1 })
  expect(view.parts()).toEqual([true, true, true])
  expect(view.summary(1)).toContainElement(host)
  expect(view.messages().filter(({ type }) => type.startsWith("target-"))).toHaveLength(before)
  expect(view.change.mock.lastCall![0]).toMatchObject({ path: "items.1.title", value: expect.stringMatching(/ "\}/) })
})
