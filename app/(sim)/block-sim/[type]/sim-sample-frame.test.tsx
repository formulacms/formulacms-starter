import { blockProfile } from "@/test-utils/block-profile"
import { act, cloneElement, type ReactElement } from "react"
import { renderToString } from "react-dom/server"
import { hydrateRoot } from "react-dom/client"
import { fireEvent, render, waitFor } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest"
import { createSampleBlock as createRegisteredSampleBlock } from "@/lib/blocks/sample"
import type { Block } from "@/convex/lib/blocks"
const createSampleBlock = (type: string, options?: { locale?: string }) => createRegisteredSampleBlock(type as Parameters<typeof createRegisteredSampleBlock>[0], options) as Block
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { FixtureOpener, FixtureCards } from "@/test-utils/fixture-renderers"
import { fixtureOpenerDef } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { opener: true })
})
import { buildSamplePresets } from "./sim-sample-presets"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { currentSimBridge, type SimEdit } from "./sim-frame-bridge"
vi.mock("@/components/blocks/block-sim-registry", () => ({
  BLOCK_SIM_COMPONENTS: {
    "fixture-cards": (block: Parameters<typeof FixtureCards>[0]["block"], ctx: BlockRenderContext) => <FixtureCards block={block} ctx={ctx} />,
    "fixture-opener": (
      block: Parameters<typeof FixtureOpener>[0]["block"],
      ctx: BlockRenderContext
    ) => (
      <FixtureOpener
        block={block}
        ctx={{
          ...ctx,
          previewKitBlock: (rendered) =>
            cloneElement(rendered as ReactElement<Record<string, unknown>>, {
              "data-tweak-loc": "real:source:loc",
              "data-tweak-source": "source-hash",
            }),
        }}
      />
    ),
  },
}))
vi.mock("./sim-size-reporter", () => ({ SimSizeReporter: () => null }))
import { SimSampleFrame } from "./sim-sample-frame"
const geometry = Object.fromEntries(
  ["getClientRects", "getBoundingClientRect"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(Range.prototype, key),
  ])
)
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  })
})
afterAll(() => {
  for (const [key, descriptor] of Object.entries(geometry)) {
    if (descriptor) Object.defineProperty(Range.prototype, key, descriptor)
    else Reflect.deleteProperty(Range.prototype, key)
  }
})
afterEach(() => vi.restoreAllMocks())
// The fixture's native editor path is inline description; the sibling is a
// second editable field of the same block, inside its button list.
const FIELDS: Record<"fixture-opener", { path: string; sibling: string }> = {
  "fixture-opener": { path: "primary.description", sibling: "items.0.label" },
}
type FrameType = keyof typeof FIELDS
const FRAME_TYPES = ["fixture-opener"] as const
function frame() {
  const seed = createSampleBlock("fixture-opener")
  const context = { locale: "en", defaultLocale: "en", pagePaths: {} }
  const outline = resolvePageOutline({
    blocks: [seed],
    locale: "en",
    mode: "section",
  })
  return (
    <SimSampleFrame
      seed={seed}
      context={context}
      outline={outline}
      targets={[]}
    />
  )
}
test("actual button labels expose editorial hooks while the native bridge refuses internal IDs", blockProfile([]), () => {
  const seed = createSampleBlock("fixture-opener")
  const context = { locale: "en", defaultLocale: "en", pagePaths: {} }
  const outline = resolvePageOutline({
    blocks: [seed],
    locale: "en",
    mode: "section",
  })
  const { container } = render(
    <SimSampleFrame
      seed={seed}
      context={context}
      outline={outline}
      targets={[]}
    />
  )
  const bridge = currentSimBridge(window)!
  bridge.connect("parent", {
    change: () => true,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  const input = {
    generation: bridge.generation,
    sessionId: "parent",
    revision: 1,
    values: { "items.0.id": "injected" },
    selection: null,
    replay: 1,
    reset: 0,
    mode: "edit" as const,
  }
  expect(bridge.replace(input)).toBe(false)
  expect(bridge.fields.some((field) => /\.id$/.test(field.path))).toBe(false)
  expect(container.querySelector('[data-sim-field="items.0.id"]')).toBeNull()
  expect(
    container.querySelector('[data-sim-field="items.0.label"]')
  ).not.toBeNull()
  act(() => {
    expect(
      bridge.replace({
        ...input,
        revision: 2,
        values: { "items.0.label": "A real label" },
      })
    ).toBe(true)
  })
  expect(
    container.querySelector('[data-sim-field="items.0.label"]')
  ).toHaveTextContent("A real label")
})
test("rich text keeps public paragraph spacing when editing starts", blockProfile([]), async () => {
  const seed = createSampleBlock("fixture-cards")
  const context = { locale: "en", defaultLocale: "en", pagePaths: {} }
  const outline = resolvePageOutline({ blocks: [seed], locale: "en", mode: "section" })
  const { container } = render(<SimSampleFrame seed={seed} context={context} outline={outline} targets={[]} />)
  const bridge = currentSimBridge(window)!
  bridge.connect("parent", { change: () => true, history: vi.fn(), groupEnd: vi.fn(), save: vi.fn() })
  const field = container.querySelector('[data-sim-field="primary.intro"]')!
  const gapClass = "prose-p:my-[var(--public-paragraph-gap)]"
  expect(field.matches(".prose") ? field : field.querySelector(".prose")).toHaveClass(gapClass)
  fireEvent.click(field)
  await waitFor(() => expect(bridge.controller()).not.toBeNull())
  expect(container.querySelector("[contenteditable]")).toHaveClass(gapClass)
})
test("native iframe editor projects the fixture description and retains its owner through accepted echoes", blockProfile([]), async () => {
  const post = vi
    .spyOn(window.parent, "postMessage")
    .mockImplementation(() => {})
  const { container } = render(frame())
  const bridge = currentSimBridge(window)!
  const change = vi.fn((edit: SimEdit) => Boolean(edit)),
    history = vi.fn()
  bridge.connect("parent", {
    change,
    history,
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  const answer = container.querySelector(
    `[data-sim-field="${FIELDS["fixture-opener"].path}"]`
  )!
  fireEvent.click(answer)
  await waitFor(() => expect(bridge.controller()).not.toBeNull())
  const editor = container.querySelector("[contenteditable]")
  const readyCount = post.mock.calls.filter(
    ([message]) => message.type === "layer-ready"
  ).length
  // The inline description takes marks, never a heading.
  act(() => {
    bridge.format("heading")
    bridge.controller()!.format("bold", { from: 1, to: 9 })
    bridge.flush()
  })
  expect(change).toHaveBeenCalled()
  const edit = change.mock.calls.at(-1)![0]
  expect(JSON.parse(edit.value).content.map((node: { type: string }) => node.type)).toEqual(["paragraph"])
  expect(edit.value).toContain('"bold"')
  act(() => {
    bridge.replace({
      generation: bridge.generation,
      sessionId: "parent",
      revision: 1,
      values: { [edit.path]: edit.value },
      selection: edit.selection,
      replay: 0,
      reset: 0,
      mode: "edit",
    })
  })
  expect(container.querySelector("[contenteditable]")).toBe(editor)
  expect(
    post.mock.calls.filter(([message]) => message.type === "layer-ready")
  ).toHaveLength(readyCount)
  fireEvent.keyDown(editor!, { key: "z", ctrlKey: true })
  expect(history).toHaveBeenLastCalledWith("undo")
  fireEvent(
    editor!,
    new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "historyRedo",
    })
  )
  expect(history).toHaveBeenLastCalledWith("redo")
  fireEvent.keyDown(editor!, { key: "Escape" })
  expect(container.querySelector("[contenteditable]")).toBeNull()
  expect(answer.querySelector("h2,h3,h4,h5,h6")).toBeNull()
  expect(answer.querySelector("strong")).not.toBeNull()
})
test("Preview commits the native editing session and lets public field clicks proceed; Edit can reopen it", blockProfile([]), async () => {
  const { container } = render(frame())
  const bridge = currentSimBridge(window)!
  bridge.connect("parent", {
    change: () => true,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  fireEvent.click(
    container.querySelector(
      `[data-sim-field="${FIELDS["fixture-opener"].path}"]`
    )!
  )
  await waitFor(() => expect(bridge.controller()).not.toBeNull())
  act(() => {
    expect(bridge.flush()).toBe(true)
  })
  const input = {
    generation: bridge.generation,
    sessionId: "parent",
    revision: 1,
    values: {},
    selection: null,
    replay: 1,
    reset: 0,
    mode: "preview" as const,
  }
  act(() => {
    expect(bridge.replace(input)).toBe(true)
  })
  expect(container.querySelector('[contenteditable="true"]')).toBeNull()
  const question = container.querySelector(
    `[data-sim-field="${FIELDS["fixture-opener"].sibling}"]`
  )!
  expect(fireEvent.click(question)).toBe(true)
  expect(bridge.controller()).toBeNull()
  act(() => {
    expect(bridge.replace({ ...input, revision: 2, mode: "edit" })).toBe(true)
  })
  fireEvent.click(question)
  await waitFor(() => expect(bridge.controller()).not.toBeNull())
})
test("the native client boundary preserves source stamps and hashes byte-for-byte on hydration", blockProfile([]), async () => {
  const element = frame()
  const host = document.createElement("div")
  host.innerHTML = renderToString(element)
  document.body.append(host)
  const before = [...host.querySelectorAll("[data-tweak-loc]")].map((node) => [
    node.getAttribute("data-tweak-loc"),
    node.getAttribute("data-tweak-source"),
  ])
  let root: ReturnType<typeof hydrateRoot>
  const errors: unknown[] = []
  await act(async () => {
    root = hydrateRoot(host, element, {
      onRecoverableError: (error) => errors.push(error),
    })
  })
  expect(
    [...host.querySelectorAll("[data-tweak-loc]")].map((node) => [
      node.getAttribute("data-tweak-loc"),
      node.getAttribute("data-tweak-source"),
    ])
  ).toEqual(before)
  expect(before).toEqual([["real:source:loc", "source-hash"]])
  expect(errors).toEqual([])
  act(() => root.unmount())
  host.remove()
})

function bufferingFrame(type: FrameType | "contact-form") {
  const seed = createSampleBlock(type)
  const targets = [
    {
      loc: "real:source:loc",
      tag: "section",
      sourceHash: "source-hash",
      sourceClassTokens: [],
      editable: true,
      templateWide: false,
    },
  ]
  return (
    <SimSampleFrame
      seed={seed}
      context={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      outline={resolvePageOutline({
        blocks: [seed],
        locale: "en",
        mode: "section",
      })}
      targets={targets}
    />
  )
}
test("contact-form bridge accepts all sample paths and rejects unknown paths", blockProfile(["contact-form"]), () => {
  render(bufferingFrame("contact-form"))
  const bridge = currentSimBridge(window)!
  bridge.connect("parent", { change: () => true, history: vi.fn(), groupEnd: vi.fn(), save: vi.fn() })
  expect(bridge.fields.map(field => field.path)).toEqual(["primary.heading", "primary.submitLabel", "primary.thankYouMessage"])
  const values = Object.fromEntries(bridge.fields.map((field) => [field.path, field.value]))
  const input = { generation: bridge.generation, sessionId: "parent", revision: 1, values, selection: null, replay: 0, reset: 0, mode: "edit" as const }
  expect(bridge.replace(input)).toBe(true)
  const unknown = { ...values }
  delete unknown[bridge.fields[0].path]
  unknown["primary.unknown"] = "bad"
  expect(bridge.replace({ ...input, revision: 2, values: unknown })).toBe(false)
})
test("invalid Reset marker refuses the whole input before any accepted mutation", blockProfile([]), () => {
  render(bufferingFrame("fixture-opener"))
  const bridge = currentSimBridge(window)!
  bridge.connect("parent", {
    change: () => true,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  expect(
    bridge.replace({
      generation: bridge.generation,
      sessionId: "parent",
      revision: 1,
      values: {},
      selection: null,
      replay: 0,
      reset: NaN,
      mode: "edit",
    })
  ).toBe(false)
  expect(bridge.acceptedParentRevision).toBe(0)
})
for (const type of FRAME_TYPES) {
  test(`${type} projects presets/history without clearing; changed Reset wins and late old flush cannot publish`, blockProfile([]), async () => {
    const selectOwners: Array<string | null> = []
    const post = vi
      .spyOn(window.parent, "postMessage")
      .mockImplementation((message) => {
        if (message.type === "target-select")
          selectOwners.push(currentSimBridge(window)?.editorSessionId() ?? null)
      })
    const { container } = render(bufferingFrame(type))
    const bridge = currentSimBridge(window)!
    const presets = { ...buildSamplePresets(type, bridge.fields), french: buildSamplePresets(type, bridge.fields, "fr").default }
    const { path, sibling } = FIELDS[type]
    const change = vi.fn(() => true),
      history = vi.fn()
    let late: ReturnType<typeof bridge.controller> = null
    bridge.connect("parent", {
      change,
      history,
      groupEnd: vi.fn(),
      save: vi.fn(),
      selection: (input) => {
        if (input === null && late) late.flush()
      },
    })
    let revision = 0
    const replace = (
      values: Record<string, string>,
      replay: number,
      reset = 0
    ) =>
      bridge.replace({
        generation: bridge.generation,
        sessionId: "parent",
        revision: ++revision,
        values,
        selection: null,
        replay,
        reset,
        mode: "edit",
      })
    act(() => {
      expect(replace(presets.default, 0)).toBe(true)
    })
    fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
    await waitFor(() => expect(bridge.controller()).not.toBeNull())
    expect(selectOwners[0]).toBeNull()
    const owner = bridge.controller(),
      editor = container.querySelector("[contenteditable]")
    const original = richTextToPlainText(presets.default[sibling])
    expect(original).not.toBe("")
    post.mockClear()
    for (const [index, values] of [
      presets.french,
      presets.default,
      presets.french,
      presets.french,
    ].entries()) {
      act(() => {
        expect(replace(values, index + 1)).toBe(true)
      })
      expect(bridge.controller()).toBe(owner)
      expect(container.querySelector("[contenteditable]")).toBe(editor)
      expect(
        container.querySelector(`[data-sim-field="${sibling}"]`)
      ).toHaveTextContent(richTextToPlainText(values[sibling]))
      expect(
        post.mock.calls.filter(([message]) => message.type === "target-clear")
      ).toHaveLength(0)
    }
    change.mockClear()
    history.mockClear()
    late = owner
    act(() => {
      expect(replace(presets.default, 5, 1)).toBe(true)
    })
    expect(bridge.controller()).toBeNull()
    expect(bridge.editorSessionId()).toBeNull()
    expect(container.querySelector("[contenteditable]")).toBeNull()
    expect(change).not.toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    for (const field of bridge.fields) {
      const host = container.querySelector(`[data-sim-field="${field.path}"]`)
      if (host)
        expect(host).toHaveTextContent(
          field.contract === "plain"
            ? presets.default[field.path]
            : richTextToPlainText(presets.default[field.path])
        )
    }
    expect(
      post.mock.calls.filter(([message]) => message.type === "target-clear")
        .length
    ).toBe(0)
    late = null
    fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
    await waitFor(() => expect(bridge.controller()).not.toBeNull())
    expect(bridge.controller()).not.toBe(owner)
  })
  test(`${type} no-op Reset preserves native session and source selection`, blockProfile([]), async () => {
    const post = vi
      .spyOn(window.parent, "postMessage")
      .mockImplementation(() => {})
    const { container } = render(bufferingFrame(type))
    const bridge = currentSimBridge(window)!,
      values = buildSamplePresets(type, bridge.fields).default
    bridge.connect("parent", {
      change: () => true,
      history: vi.fn(),
      groupEnd: vi.fn(),
      save: vi.fn(),
    })
    const input = {
      generation: bridge.generation,
      sessionId: "parent",
      revision: 1,
      values,
      selection: null,
      replay: 0,
      reset: 0,
      mode: "edit" as const,
    }
    act(() => {
      bridge.replace(input)
    })
    const { path } = FIELDS[type]
    fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
    await waitFor(() => expect(bridge.controller()).not.toBeNull())
    const owner = bridge.controller(),
      editor = container.querySelector("[contenteditable]")
    post.mockClear()
    act(() => {
      expect(
        bridge.replace({ ...input, revision: 2, replay: 1, reset: 1 })
      ).toBe(true)
    })
    expect(bridge.controller()).toBe(owner)
    expect(container.querySelector("[contenteditable]")).toBe(editor)
    expect(
      post.mock.calls.filter(([message]) => message.type === "target-clear")
    ).toHaveLength(0)
  })
  test(`${type} changed accepted native text ends on Reset without clearing selected path`, blockProfile([]), async () => {
    const post = vi
      .spyOn(window.parent, "postMessage")
      .mockImplementation(() => {})
    const { container } = render(bufferingFrame(type))
    const bridge = currentSimBridge(window)!,
      values = buildSamplePresets(type, bridge.fields).default
    const change = vi.fn(() => true)
    bridge.connect("parent", {
      change,
      history: vi.fn(),
      groupEnd: vi.fn(),
      save: vi.fn(),
    })
    const input = {
      generation: bridge.generation,
      sessionId: "parent",
      revision: 1,
      values,
      selection: null,
      replay: 0,
      reset: 0,
      mode: "edit" as const,
    }
    act(() => {
      bridge.replace(input)
    })
    const { path } = FIELDS[type]
    fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
    await waitFor(() => expect(bridge.controller()).not.toBeNull())
    // Ensure an actual accepted text/mark difference, without relying on frozen JSX.
    act(() => {
      bridge.controller()!.format("bold", { from: 1, to: 2 })
    })
    expect(change).toHaveBeenCalled()
    change.mockClear()
    post.mockClear()
    act(() => {
      expect(
        bridge.replace({ ...input, revision: 2, replay: 1, reset: 1 })
      ).toBe(true)
    })
    expect(bridge.controller()).toBeNull()
    expect(change).not.toHaveBeenCalled()
    expect(
      post.mock.calls.filter(([message]) => message.type === "target-clear")
        .length
    ).toBe(0)
  })
}

test("live projection refuses stale/spoofed/invalid Reset and survives actual frame generation replacement", blockProfile([]), async () => {
  const { path, sibling: siblingPath } = FIELDS["fixture-opener"]
  const { container, unmount } = render(bufferingFrame("fixture-opener"))
  const bridge = currentSimBridge(window)!,
    presets = { ...buildSamplePresets("fixture-opener", bridge.fields), french: buildSamplePresets("fixture-opener", bridge.fields, "fr").default }
  bridge.connect("parent", {
    change: () => true,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  const input = {
    generation: bridge.generation,
    sessionId: "parent",
    revision: 1,
    values: presets.default,
    selection: null,
    replay: 0,
    reset: 0,
    mode: "edit" as const,
  }
  act(() => {
    bridge.replace(input)
  })
  fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
  await waitFor(() => expect(bridge.controller()).not.toBeNull())
  const owner = bridge.controller()
  act(() => {
    expect(
      bridge.replace({
        ...input,
        revision: 2,
        values: presets.french,
        replay: 1,
      })
    ).toBe(true)
  })
  const sibling = container.querySelector(`[data-sim-field="${siblingPath}"]`)!
  expect(sibling).toHaveTextContent(
    richTextToPlainText(presets.french[siblingPath])
  )
  for (const extra of [
    { generation: "wrong" },
    { sessionId: "wrong" },
    { revision: 2 },
    { reset: NaN },
    { reset: Infinity },
    { reset: 1.5 },
    { reset: undefined as unknown as number },
    { values: { "items.0.id": "bad" } },
  ]) {
    act(() => {
      expect(
        bridge.replace({
          ...input,
          revision: 3,
          values: presets.french,
          replay: 2,
          reset: 1,
          ...extra,
        })
      ).toBe(false)
    })
    expect(bridge.acceptedParentRevision).toBe(2)
    expect(bridge.controller()).toBe(owner)
    expect(sibling).toHaveTextContent(
      richTextToPlainText(presets.french[siblingPath])
    )
  }
  fireEvent.keyDown(document, { key: "Escape" })
  expect(
    container.querySelector(`[data-sim-field="${siblingPath}"]`)
  ).toHaveTextContent(richTextToPlainText(presets.french[siblingPath]))
  unmount()
  const second = render(bufferingFrame("fixture-opener")),
    next = currentSimBridge(window)!
  next.connect("parent", {
    change: () => true,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  act(() => {
    expect(
      next.replace({
        ...input,
        generation: next.generation,
        revision: 1,
        values: presets.french,
        reset: 9,
      })
    ).toBe(true)
  })
  expect(next.generation).not.toBe(bridge.generation)
  expect(next.controller()).toBeNull()
  expect(
    second.container.querySelector(`[data-sim-field="${siblingPath}"]`)
  ).toHaveTextContent(richTextToPlainText(presets.french[siblingPath]))
})

// R1 P2 class guards use the stamped public renderer and real native controller.
// Replay seeds an ordinary document through the existing controller seam; flush
// exercises the same accepted-change callback as native editing.
function boundaryFrame(type: FrameType) {
  const post = vi
    .spyOn(window.parent, "postMessage")
    .mockImplementation(() => {})
  const { container } = render(bufferingFrame(type))
  const bridge = currentSimBridge(window)!
  const presets = { ...buildSamplePresets(type, bridge.fields), french: buildSamplePresets(type, bridge.fields, "fr").default }
  const { path, sibling } = FIELDS[type]
  const change = vi.fn((edit: SimEdit) => Boolean(edit)),
    selection = vi.fn()
  bridge.connect("parent", {
    change,
    selection,
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  let revision = 0
  const replace = (
    values = presets.default,
    mode: "edit" | "preview" = "edit",
    reset = 0
  ) =>
    bridge.replace({
      generation: bridge.generation,
      sessionId: "parent",
      revision: ++revision,
      values,
      selection: null,
      replay: 0,
      reset,
      mode,
    })
  act(() => {
    expect(replace()).toBe(true)
  })
  const host = (field = path) =>
    container.querySelector(`[data-sim-field="${field}"]`)!
  const appearance = () =>
    [...container.querySelectorAll("[data-tweak-loc]")].map((node) => [
      node.getAttribute("class"),
      node.getAttribute("style"),
    ])
  const originalAppearance = appearance()
  const editedText = "Accepted boundary text"
  const editedValue = JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: editedText }] },
    ],
  })
  const open = async () => {
    fireEvent.click(host())
    await waitFor(() => expect(bridge.controller()).not.toBeNull())
    expect(
      post.mock.calls.some(([message]) => message.type === "target-select")
    ).toBe(true)
    return bridge.controller()!
  }
  const edit = (flush = true) => {
    const owner = bridge.controller()!
    act(() => {
      owner.replay(editedValue)
      if (flush) owner.flush()
    })
    if (flush)
      expect(change.mock.calls.at(-1)?.[0]).toMatchObject({
        path,
        value: editedValue,
      })
  }
  const settled = () => {
    expect(appearance()).toEqual(originalAppearance)
    expect(
      post.mock.calls.some(([message]) => message.type === "target-clear")
    ).toBe(false)
  }
  return {
    container,
    bridge,
    presets,
    path,
    sibling,
    change,
    selection,
    post,
    replace,
    host,
    editedText,
    editedValue,
    open,
    edit,
    settled,
  }
}
for (const type of FRAME_TYPES) {
  test(`R1 P2 newguard ${type} edited A to B publishes A and retains B native owner`, blockProfile([]), async () => {
    const h = boundaryFrame(type)
    const old = await h.open()
    h.edit()
    h.post.mockClear()
    fireEvent.click(h.host(h.sibling))
    await waitFor(() => expect(h.bridge.controller()).not.toBe(old))
    expect(h.host()).toHaveTextContent(h.editedText)
    expect(h.host().querySelector("[contenteditable]")).toBeNull()
    expect(h.host(h.sibling).querySelector("[contenteditable]")).not.toBeNull()
    expect(h.selection.mock.calls.at(-1)?.[0]).toMatchObject({
      path: h.sibling,
      editorSessionId: h.bridge.editorSessionId(),
    })
    h.settled()
  })
  test(`R1 P2 newguard ${type} Preview publishes newly flushed A over an older incoming echo`, blockProfile([]), async () => {
    const h = boundaryFrame(type)
    await h.open()
    h.edit(false)
    h.post.mockClear()
    act(() => {
      expect(h.replace(h.presets.default, "preview")).toBe(true)
    })
    expect(h.change.mock.calls.at(-1)?.[0]).toMatchObject({
      path: h.path,
      value: h.editedValue,
    })
    expect(h.host()).toHaveTextContent(h.editedText)
    expect(h.bridge.controller()).toBeNull()
    expect(h.bridge.editorSessionId()).toBeNull()
    expect(h.container.querySelector("[contenteditable]")).toBeNull()
    expect(fireEvent.click(h.host(h.sibling))).toBe(true)
    expect(h.bridge.controller()).toBeNull()
    h.settled()
  })
  for (const end of ["blur", "Escape"] as const) {
    test(`R1 P2 newguard ${type} ${end} completion publishes accepted A`, blockProfile([]), async () => {
      const h = boundaryFrame(type)
      await h.open()
      h.edit()
      const editor = h.container.querySelector("[contenteditable]")!
      h.post.mockClear()
      if (end === "blur")
        fireEvent.blur(editor, { relatedTarget: h.host(h.sibling) })
      else fireEvent.keyDown(editor, { key: "Escape" })
      expect(h.host()).toHaveTextContent(h.editedText)
      expect(h.bridge.controller()).toBeNull()
      expect(h.bridge.editorSessionId()).toBeNull()
      expect(h.container.querySelector("[contenteditable]")).toBeNull()
      h.settled()
    })
  }
  test(`R1 P2 newguard ${type} late A flush cannot replace B ownership or accepted canvas`, blockProfile([]), async () => {
    const h = boundaryFrame(type)
    const old = await h.open()
    h.edit()
    fireEvent.click(h.host(h.sibling))
    await waitFor(() => expect(h.bridge.controller()).not.toBe(old))
    const owner = h.bridge.controller(),
      session = h.bridge.editorSessionId()
    h.change.mockClear()
    h.selection.mockClear()
    act(() => {
      old.flush()
    })
    expect(h.change).not.toHaveBeenCalled()
    expect(h.selection).not.toHaveBeenCalled()
    expect(h.bridge.controller()).toBe(owner)
    expect(h.bridge.editorSessionId()).toBe(session)
    expect(h.host(h.sibling).querySelector("[contenteditable]")).not.toBeNull()
    expect(h.host()).toHaveTextContent(h.editedText)
    h.settled()
  })
  test(`R1 P2 newguard ${type} changed Reset discards old native document and publishes incoming values`, blockProfile([]), async () => {
    const h = boundaryFrame(type)
    const old = await h.open()
    h.edit(false)
    h.change.mockClear()
    h.post.mockClear()
    act(() => {
      expect(h.replace(h.presets.french, "edit", 1)).toBe(true)
    })
    expect(h.change).not.toHaveBeenCalled()
    expect(h.bridge.controller()).toBeNull()
    expect(h.bridge.editorSessionId()).toBeNull()
    expect(h.host()).toHaveTextContent(
      richTextToPlainText(h.presets.french[h.path])
    )
    expect(h.host()).not.toHaveTextContent(h.editedText)
    act(() => {
      old.flush()
    })
    expect(h.change).not.toHaveBeenCalled()
    expect(h.host()).toHaveTextContent(
      richTextToPlainText(h.presets.french[h.path])
    )
    h.settled()
  })
  test(`R1 P2 newguard ${type} no-op Reset keeps native owner and source selection`, blockProfile([]), async () => {
    const h = boundaryFrame(type)
    const owner = await h.open(),
      session = h.bridge.editorSessionId()
    const editor = h.container.querySelector("[contenteditable]")
    h.post.mockClear()
    act(() => {
      expect(h.replace(h.presets.default, "edit", 1)).toBe(true)
    })
    expect(h.bridge.controller()).toBe(owner)
    expect(h.bridge.editorSessionId()).toBe(session)
    expect(h.container.querySelector("[contenteditable]")).toBe(editor)
    expect(
      h.post.mock.calls.filter(([message]) => message.type === "target-clear")
    ).toHaveLength(0)
  })
  test(`R1 P2 newguard ${type} Preview preserves live projection with no active native editor`, blockProfile([]), () => {
    const h = boundaryFrame(type)
    // Every source root is selectable, including an unnamed fixture container.
    fireEvent.click(h.container.querySelector("[data-tweak-loc]")!)
    expect(
      h.post.mock.calls.some(([message]) => message.type === "target-select")
    ).toBe(true)
    expect(h.bridge.controller()).toBeNull()
    act(() => {
      expect(h.replace(h.presets.french)).toBe(true)
    })
    expect(h.host()).toHaveTextContent(
      richTextToPlainText(h.presets.french[h.path])
    )
    h.post.mockClear()
    act(() => {
      expect(h.replace(h.presets.french, "preview")).toBe(true)
    })
    expect(h.host()).toHaveTextContent(
      richTextToPlainText(h.presets.french[h.path])
    )
    expect(h.bridge.controller()).toBeNull()
    expect(h.bridge.editorSessionId()).toBeNull()
    h.settled()
  })
}

test("transport acceptance does not acknowledge replacement before projected DOM commit", blockProfile([]), () => {
  const post = vi
    .spyOn(window.parent, "postMessage")
    .mockImplementation(() => {})
  try {
    const mounted = render(frame())
    const bridge = currentSimBridge(window)!
    bridge.connect("parent", {
      change: () => true,
      history: vi.fn(),
      groupEnd: vi.fn(),
      save: vi.fn(),
    })
    const field = bridge.fields.find(
      (field) => field.path === "primary.description"
    )!
    const text = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Committed heading" }],
        },
      ],
    })
    post.mockClear()
    act(() => {
      expect(
        bridge.replace({
          generation: bridge.generation,
          sessionId: "parent",
          revision: 7,
          values: { [field.path]: text },
          selection: null,
          replay: 0,
          reset: 0,
          mode: "edit",
        })
      ).toBe(true)
      expect(bridge.acceptedParentRevision).toBe(7)
      expect(bridge.lastReplaceRevision).toBe(7)
      expect(bridge.appliedRevision).toBe(0)
      expect(mounted.container).not.toHaveTextContent("Committed heading")
      expect(
        post.mock.calls.filter(
          ([message]) => message.type === "samples-applied"
        )
      ).toHaveLength(0)
    })
    expect(mounted.container).toHaveTextContent("Committed heading")
    expect(bridge.appliedRevision).toBe(7)
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: "samples-applied", appliedRevision: 7 }),
      window.location.origin
    )
  } finally {
    post.mockRestore()
  }
})

test("a simulator double click opens the field with the clicked word selected, through the shared click rule", blockProfile([]), async () => {
  vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
  const { container } = render(frame())
  currentSimBridge(window)!.connect("parent", {
    change: vi.fn(() => true),
    history: vi.fn(),
    groupEnd: vi.fn(),
    save: vi.fn(),
  })
  const question = container.querySelector<HTMLElement>(
    '[data-sim-field="primary.eyebrowLinkLabel"]'
  )!
  const walker = document.createTreeWalker(question, NodeFilter.SHOW_TEXT)
  const node = walker.nextNode() as Text
  const words = node.data.split(" ")
  expect(words.length).toBeGreaterThan(1)
  // jsdom has no hit testing: only the browser's caret lookup is shimmed.
  Object.defineProperty(document, "caretPositionFromPoint", {
    configurable: true,
    value: () => ({ offsetNode: node, offset: words[0].length + 2 }),
  })
  try {
    fireEvent.click(question, { detail: 2, clientX: 1, clientY: 1 })
    const editor = await waitFor(() => {
      const host = container.querySelector("[data-preview-inline-editor]")
      expect(host).not.toBeNull()
      return (host as HTMLElement & { editor: import("@tiptap/core").Editor })
        .editor
    })
    const { from, to } = editor.state.selection
    expect(editor.state.doc.textBetween(from, to)).toBe(words[1])
  } finally {
    Reflect.deleteProperty(document, "caretPositionFromPoint")
  }
})


test("sample images expose their definition path without opening a text editor", blockProfile([]), () => {
  const { container } = render(frame())
  const image = container.querySelector('[data-sim-field="primary.image"]')
  expect(image).not.toBeNull()
  fireEvent.click(image!)
  expect(container.querySelector('[data-preview-inline-editor]')).toBeNull()
})


test.each(["en", "fr"] as const)("%s page heading is read-only in the block preview", blockProfile([]), (locale) => {
  const seed = createSampleBlock("fixture-opener", { locale })
  const context = { locale, defaultLocale: "en", pagePaths: {} }
  const outline = resolvePageOutline({ blocks: [seed], locale, mode: "section", pageHeading: fixtureOpenerDef.preview.pageHeading[locale] })
  const { container } = render(<SimSampleFrame seed={seed} context={context} outline={outline} targets={[]} />)
  const bridge = currentSimBridge(window)!
  expect(bridge.fields.some((field) => field.path === "page.heading")).toBe(false)

  const heading = container.querySelector<HTMLElement>('[data-sim-field="page.heading"]')!
  const before = heading.textContent
  expect(heading).toHaveAttribute("data-preview-field", "page.heading")
  expect(heading).toHaveAccessibleDescription(locale === "fr" ? "En lecture seule" : "Read only")
  fireEvent.click(heading)
  fireEvent.keyDown(heading, { key: "x" })
  fireEvent.paste(heading, { clipboardData: { getData: () => "Replacement heading" } })
  expect(heading).toHaveTextContent(before!)
  expect(heading.closest('[contenteditable="true"]')).toBeNull()
  expect(container.querySelector("[data-preview-inline-editor]")).toBeNull()
})

for (const locale of ["en", "fr"] as const) {
  for (const [type, path] of [["fixture-opener", "primary.eyebrow"], ["fixture-cards", "primary.intro"]] as const) {
    test.each(["blur", "flush", "preview", "escape"] as const)(`H5 ${locale} ${path} restores the session-start draft on %s`, blockProfile([]), async (exit) => {
      const seed = createSampleBlock(type, { locale })
      const context = { locale, defaultLocale: "en", pagePaths: {} }
      const outline = resolvePageOutline({ blocks: [seed], locale, mode: "section", pageHeading: fixtureOpenerDef.preview.pageHeading[locale] })
      const { container } = render(<SimSampleFrame seed={seed} context={context} outline={outline} targets={[]} />)
      const bridge = currentSimBridge(window)!
      const change = vi.fn((_edit: SimEdit) => true)
      bridge.connect("parent", {change, history:vi.fn(), groupEnd:vi.fn(), save:vi.fn()})
      const field = bridge.fields.find(field => field.path === path)!
      const draft = field.contract === "plain" ? "Brouillon" : JSON.stringify({type:"doc",content:[{type:field.contract === "title" ? "heading" : "paragraph",...(field.contract === "title" ? {attrs:{level:2}} : {}),content:[{type:"text",text:"Brouillon"}]}]})
      const input = { generation:bridge.generation, sessionId:"parent", revision:1, values:{[path]:draft}, selection:null, replay:0, reset:0, mode:"edit" as const }
      act(() => { expect(bridge.replace(input)).toBe(true) })
      fireEvent.click(container.querySelector(`[data-sim-field="${path}"]`)!)
      const editor = await waitFor(() => {
        const host = container.querySelector<HTMLElement & {editor:import("@tiptap/core").Editor}>("[data-preview-inline-editor]")!
        expect(host?.editor).toBeTruthy()
        return host.editor
      })
      act(() => { editor.commands.clearContent() })
      // A transient empty value remains editable until the session ends.
      expect(editor.getText()).toBe("")
      act(() => {
        if (exit === "flush") bridge.flush()
        if (exit === "preview") bridge.replace({...input,revision:2,values:{[path]:change.mock.calls.at(-1)![0].value},mode:"preview"})
        if (exit === "escape") fireEvent.keyDown(editor.view.dom,{key:"Escape"})
        if (exit === "blur") fireEvent.blur(editor.view.dom,{relatedTarget:document.body})
      })
      expect(change.mock.calls.at(-1)![0]).toMatchObject({value:draft,restore:draft})
      expect(container.querySelector(`[data-sim-field="${path}"]`)).toHaveTextContent("Brouillon")
    })
  }
}

test.each([false, true])("H5 settled cross-document blur restores unless formatting toolbar owns focus (%s)", blockProfile([]), async (toolbar) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const { container } = render(frame())
  const bridge = currentSimBridge(window)!
  const change = vi.fn((_edit: SimEdit) => true)
  bridge.connect("parent",{change,history:vi.fn(),groupEnd:vi.fn(),save:vi.fn()})
  fireEvent.click(container.querySelector('[data-sim-field="primary.description"]')!)
  const editor = await waitFor(() => {
    const host = container.querySelector<HTMLElement & {editor:import("@tiptap/core").Editor}>("[data-preview-inline-editor]")!
    expect(host?.editor).toBeTruthy(); return host.editor
  })
  const button = document.createElement("button")
  if (toolbar) button.setAttribute("data-preview-inline-toolbar", "")
  document.body.append(button)
  try {
    // Let the editor's initial scheduled focus settle before simulating the
    // cross-document blur (which has no relatedTarget in the real browser).
    await waitFor(() => expect(editor.isFocused).toBe(true))
    vi.spyOn(document, "activeElement", "get").mockReturnValue(button)
    act(() => { editor.commands.clearContent(); fireEvent.blur(editor.view.dom,{relatedTarget:null}) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve,10)) })
    expect(change.mock.calls.some(([edit]) => edit.restore)).toBe(!toolbar)
    expect(bridge.controller() !== null).toBe(toolbar)
  } finally { button.remove() }
})

// Run12f B3: ending a nonempty edit must advance the next edit's fallback.
test.each(["en", "fr"] as const)("B3 %s cross-document blur ends the nonempty editing session", blockProfile([]), async (locale) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const seed = createSampleBlock("fixture-cards", { locale })
  const outline = resolvePageOutline({blocks:[seed],locale,mode:"section"})
  const {container} = render(<SimSampleFrame seed={seed} context={{locale,defaultLocale:"en",pagePaths:{}}} outline={outline} targets={[]} />)
  const bridge = currentSimBridge(window)!
  bridge.connect("parent",{change:()=>true,history:vi.fn(),groupEnd:vi.fn(),save:vi.fn()})
  const field = () => container.querySelector<HTMLElement>('[data-sim-field="primary.intro"]')!
  fireEvent.click(field())
  const editor = await waitFor(() => {
    const host = container.querySelector<HTMLElement & {editor:import("@tiptap/core").Editor}>("[data-preview-inline-editor]")!
    expect(host?.editor).toBeTruthy();return host.editor
  })
  await waitFor(() => expect(editor.isFocused).toBe(true))
  act(() => {editor.commands.setContent({type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"New word before this edit"}]}]})})
  const outside=document.createElement("button");document.body.append(outside)
  try {
    vi.spyOn(document,"activeElement","get").mockReturnValue(outside)
    act(() => {fireEvent.blur(editor.view.dom,{relatedTarget:null})})
    await waitFor(() => expect(bridge.controller()).toBeNull())
    fireEvent.click(field())
    const next = await waitFor(() => {
      const host=container.querySelector<HTMLElement & {editor:import("@tiptap/core").Editor}>("[data-preview-inline-editor]")!
      expect(host?.editor).toBeTruthy();expect(host.editor).not.toBe(editor);return host.editor
    })
    act(() => {next.commands.clearContent();bridge.flush()})
    expect(field()).toHaveTextContent("New word before this edit")
  } finally {outside.remove()}
})
