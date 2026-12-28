vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: { desktop: true, mobile: true }, version: 1 })) }))
import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({ applySpacingBatchAction: vi.fn() }))
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: mocks.applySpacingBatchAction,
  undoSpacingBatchAction: vi.fn(),
}))

import { BlockTweakInspector, VisualTweakSaveBar } from "./block-tweak-inspector"
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"
import { emptyScopedEdits, initialTweakState, reducer, scopedEditCount, type AxisEdit } from "./visual-tweak-reducer"
import type { TargetInfo } from "./block-preview"
import type { BlockPreviewView } from "./block-preview-frame"
import { emitScopedSpacingUtility } from "@/lib/blocks/visual-tweak/spacing-operation"
import { openInspectorSections } from "./sim-frame-test-support"
import type { PendingTweakTarget } from "./visual-tweak-reducer"

// The canvas frame for the reload tests: the sim bridge answers for one loc.
const frameBridge = vi.hoisted(() => ({ on: false }))
vi.mock("./sim-frame-bridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sim-frame-bridge")>()
  return {
    ...actual,
    currentSimBridge: (win: Window | null) =>
      frameBridge.on && win ? ({ current: () => true, targets: [{ loc: "section-loc" }] } as never) : actual.currentSimBridge(win),
  }
})

// A typed number over an "auto" margin always counts as a change, also when it
// equals the pixels that "auto" gives now (B598 follow-up of the spacing unit).

function press(button: HTMLElement) {
  const enabledAtMouseDown = !(button as HTMLButtonElement).disabled
  fireEvent.mouseDown(button)
  act(() => (document.activeElement as HTMLElement | null)?.blur())
  fireEvent.mouseUp(button)
  if (enabledAtMouseDown) fireEvent.click(button)
}

/** The shipped elements that carry an auto side margin. */
const ELEMENTS = {
  "Hero card": ["relative", "mx-auto", "max-w-content", "overflow-hidden", "rounded-2xl"],
  "Contact form content": ["mx-auto", "max-w-content"],
  "Rich text heading": ["mx-auto", "mb-stack", "max-w-prose-content"],
  "Rich text body": ["mx-auto", "max-w-prose-content"],
} as const

function make(tokens: readonly string[], autoPx: number, autoMargins: string[] | null = ["left", "right"]): TargetInfo {
  return {
    loc: "section-loc",
    tag: "div",
    sourceHash: "a".repeat(64),
    sourceClassTokens: [...tokens, "pt-4"],
    editable: true,
    templateWide: false,
    label: "Element",
    path: "section-loc",
    classAnchor: "anchored" as const,
    metrics: {
      size: { width: 100, height: 100 },
      padding: { top: "16px", right: "16px", bottom: "16px", left: "16px" },
      margin: { top: "0px", right: `${autoPx}px`, bottom: "0px", left: `${autoPx}px` },
      ...(autoMargins ? { autoMargins } : {}),
      gap: "16px",
      lineHeight: "24px",
      fontSize: "16px",
    },
  } as unknown as TargetInfo
}

function Count() {
  return <output aria-label="Pending count">{useVisualTweak().editCount}</output>
}

function tree(current: TargetInfo, view: BlockPreviewView) {
  return (
    <NextIntlClientProvider locale="en" messages={englishMessages}>
      <VisualTweakProvider type="auto-margin-fixture" view={view}>
        <div role="toolbar">
          <VisualTweakSaveBar />
        </div>
        <BlockTweakInspector target={current} onPreview={vi.fn()} onClose={vi.fn()} />
        <Count />
      </VisualTweakProvider>
    </NextIntlClientProvider>
  )
}

function type(label: string, text: string) {
  const input = screen.getByRole("textbox", { name: label })
  act(() => input.focus())
  fireEvent.change(input, { target: { value: text } })
  return input
}

const save = () => screen.getByRole("button", { name: "Save appearance changes" })
const undo = () => screen.getByRole("button", { name: "Undo" })
const field = (label: string) => screen.getByRole("textbox", { name: label }) as HTMLInputElement
const count = () => screen.getByLabelText("Pending count")

beforeEach(() => {
  window.sessionStorage.clear()
  openInspectorSections()
  mocks.applySpacingBatchAction.mockReset()
  mocks.applySpacingBatchAction.mockResolvedValue({
    ok: true, applied: 1, skipped: 0, results: [], files: [], version: 1, checkpointId: "checkpoint-1", diffs: [],
  })
})

test("B880: a typed 'abc' over an auto margin puts auto back and saves nothing", () => {
  render(tree(make(ELEMENTS["Hero card"], 40), "desktop"))
  expect(field("margin left").value).toBe("auto")
  const input = type("margin left", "abc")
  act(() => input.blur())
  expect(field("margin left").value).toBe("auto")
  expect(count()).toHaveTextContent("0")
  expect(save()).toBeDisabled()
  press(save())
  expect(mocks.applySpacingBatchAction).not.toHaveBeenCalled()
})

describe("a number typed over an auto margin is saved", () => {
  const cases = Object.entries(ELEMENTS).flatMap(([name, tokens]) =>
    (["desktop", "tablet", "mobile"] as const).map((view) => ({ name, tokens, view }))
  )
  test.each(cases)("$name, $view: auto that gives 0, typed 0, one click on Save writes one margin edit", async ({ tokens, view }) => {
    render(tree(make(tokens, 0), view))
    expect(field("margin left").value).toBe("auto")
    type("margin left", "0")
    expect(save()).toBeEnabled()
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
    const call = mocks.applySpacingBatchAction.mock.calls[0]![0] as { edits: { next?: string }[] }
    expect(call.edits).toHaveLength(1)
    expect(call.edits[0]!.next).toContain("ml-0")
  })

  test("Desktop: a typed 40 over an auto that gives 40 px is saved", async () => {
    render(tree(make(ELEMENTS["Hero card"], 40), "desktop"))
    type("margin left", "40")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
    const call = mocks.applySpacingBatchAction.mock.calls[0]![0] as { edits: { next?: string }[] }
    expect(call.edits).toHaveLength(1)
    expect(call.edits[0]!.next).toContain("ml-10")
  })

  test("the editor learns auto from the class when the browser gives no keyword list", async () => {
    const target = make(ELEMENTS["Hero card"], 0, null)
    expect(target.metrics).not.toHaveProperty("autoMargins")
    render(tree(target, "desktop"))
    expect(field("margin left").value).toBe("auto")
    type("margin left", "0")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
  })

  test("linked sides follow the same rule per side", async () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "desktop"))
    fireEvent.click(screen.getByRole("radio", { name: /Left and right linked.*margin/ }))
    type("margin left", "0")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
    const call = mocks.applySpacingBatchAction.mock.calls[0]![0] as { edits: { next?: string }[] }
    expect(call.edits).toHaveLength(2)
  })
})

describe("D33: a field nobody typed into writes nothing, also for an auto margin", () => {
  test("focus then blur", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    const input = field("margin left")
    act(() => input.focus())
    act(() => input.blur())
    expect(count()).toHaveTextContent("0")
    expect(save()).toBeDisabled()
    expect(input.value).toBe("auto")
  })
  test("focus then Enter", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    const input = field("margin left")
    act(() => input.focus())
    fireEvent.keyDown(input, { key: "Enter" })
    expect(count()).toHaveTextContent("0")
    expect(save()).toBeDisabled()
    expect(input.value).toBe("auto")
  })
})

describe("giving auto back", () => {
  test("Undo after the typed value shows auto again and leaves no edit; typing again still counts", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    const input = type("margin left", "0")
    act(() => input.blur())
    expect(count()).toHaveTextContent("1")
    expect(field("margin left").value).toBe("0")
    fireEvent.click(undo())
    expect(count()).toHaveTextContent("0")
    expect(field("margin left").value).toBe("auto")
    expect(save()).toBeDisabled()
    const again = type("margin left", "0")
    act(() => again.blur())
    expect(count()).toHaveTextContent("1")
  })

  test("a typed value over auto, then the same number again, stays one edit", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    act(() => type("margin left", "0").blur())
    act(() => type("margin left", "0").blur())
    expect(count()).toHaveTextContent("1")
  })

  test("Escape after typing leaves auto and no edit", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    const input = type("margin left", "0")
    fireEvent.keyDown(input, { key: "Escape" })
    expect(count()).toHaveTextContent("0")
    expect(field("margin left").value).toBe("auto")
  })

  test("Discard (clearEdits) returns to the saved auto and leaves no edit", () => {
    const target = make(ELEMENTS["Hero card"], 0)
    const edit: AxisEdit = {
      suffix: "0",
      valueRem: 0,
      baselineValueRem: 0,
      baselineValues: { ml: 0 },
      autoMargins: ["ml"],
      target: {
        loc: "section-loc", tag: "div", sourceHash: target.sourceHash, sourceClassTokens: target.sourceClassTokens,
        editable: true, templateWide: false, label: "Element", path: "section-loc",
      },
    } as AxisEdit
    let state = reducer(initialTweakState, { kind: "set", scope: "tablet", path: "section-loc", axis: "ml", edit })
    expect(scopedEditCount(state.edits)).toBe(1)
    state = reducer(state, { kind: "clearEdits" })
    expect(scopedEditCount(state.edits)).toBe(0)
    state = reducer(state, { kind: "undo" })
    state = reducer(state, { kind: "redo" })
    expect(scopedEditCount(state.edits)).toBeLessThanOrEqual(1)
  })
})

describe("not auto: the same number again is still no change", () => {
  test("padding equal to the current value keeps Save off", () => {
    render(tree(make(ELEMENTS["Hero card"], 0), "tablet"))
    const input = type("padding top", "16")
    act(() => input.blur())
    expect(count()).toHaveTextContent("0")
    expect(save()).toBeDisabled()
  })
  test("a margin that is a plain 16 px keeps Save off when 16 is typed", () => {
    const plain = { ...make(["mt-4", "pt-4"], 0, []) } as TargetInfo
    ;(plain as unknown as { metrics: { margin: Record<string, string> } }).metrics.margin.top = "16px"
    render(tree(plain, "tablet"))
    const input = type("margin top", "16")
    act(() => input.blur())
    expect(count()).toHaveTextContent("0")
    expect(save()).toBeDisabled()
  })
})

// Reload after a save: the target carries originalSourceClassTokens, and the
// editor measures the original in the canvas frame (commit 35031a014).
describe("an original auto margin that was saved as a number", () => {
  function reloaded(scope: BlockPreviewView, savedPx: number, originalTokens: readonly string[], originalPx: number) {
    const savedToken = emitScopedSpacingUtility("ml", String(savedPx / 4), scope)
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const doc = iframe.contentDocument!
    const escaped = savedToken.replace(/[^a-zA-Z0-9_-]/g, "\\$&")
    doc.head.innerHTML = `<style>[data-tweak-loc]{margin-left:${originalPx}px}.${escaped}{margin-left:${savedPx}px}</style>`
    const element = doc.createElement("div")
    element.setAttribute("data-tweak-loc", "section-loc")
    element.classList.add(savedToken)
    doc.body.append(element)
    frameBridge.on = true
    const tokens = [...originalTokens, savedToken]
    const target = {
      ...make(tokens, savedPx, []),
      sourceClassTokens: tokens,
      originalSourceClassTokens: [...originalTokens],
    } as TargetInfo
    return { iframe, target, savedToken }
  }
  const cleanup = () => { frameBridge.on = false; document.querySelectorAll("iframe").forEach((f) => f.remove()) }

  test.each([
    { view: "tablet", originalPx: 0, typed: "0", expected: "ml-0" },
    { view: "desktop", originalPx: 40, typed: "40", expected: "ml-10" },
  ] as const)("$view: original auto that gives $originalPx, saved 48, reload, typed $typed is saved", async ({ view, originalPx, typed, expected }) => {
    const { target } = reloaded(view, 48, ["relative", "mx-auto"], originalPx)
    try {
      render(tree(target, view))
      expect(field("margin left").value).toBe("48")
      type("margin left", typed)
      press(save())
      await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
      const call = mocks.applySpacingBatchAction.mock.calls[0]![0] as { edits: { next?: string }[] }
      expect(call.edits).toHaveLength(1)
      expect(call.edits[0]!.next).toContain(expected)
      expect(call.edits[0]!.next).not.toContain("ml-12")
    } finally { cleanup() }
  })

  test("reload, typed 0, Undo before Save gives 48 back with no edit left", () => {
    const { target } = reloaded("tablet", 48, ["relative", "mx-auto"], 0)
    try {
      render(tree(target, "tablet"))
      act(() => type("margin left", "0").blur())
      expect(count()).toHaveTextContent("1")
      fireEvent.click(undo())
      expect(count()).toHaveTextContent("0")
      expect(field("margin left").value).toBe("48")
    } finally { cleanup() }
  })

  test("an original that is a number keeps today's behavior: typing it removes the saved class", () => {
    const { target } = reloaded("tablet", 48, ["relative", "ml-4"], 16)
    try {
      render(tree(target, "tablet"))
      act(() => type("margin left", "16").blur())
      expect(count()).toHaveTextContent("1")
      expect(save()).toBeEnabled()
    } finally { cleanup() }
  })
})

describe("the auto mark survives the reducer's own paths", () => {
  const T = (tokens: string[], extra: Partial<PendingTweakTarget> = {}): PendingTweakTarget => ({
    loc: "section-loc", tag: "div", sourceHash: "h1", sourceClassTokens: tokens, editable: true,
    templateWide: false, label: "Element", path: "section-loc", sourcePath: "jsx.0", ...extra,
  })
  const set = (target: PendingTweakTarget, suffix: string, valueRem: number, extra: Partial<AxisEdit> = {}) => ({
    kind: "set" as const, scope: "tablet" as const, path: "section-loc", axis: "ml" as const,
    edit: { suffix, valueRem, baselineValueRem: 0, target, ...extra } as AxisEdit,
  })
  const tok = (px: number) => emitScopedSpacingUtility("ml", String(px / 4), "tablet")

  test("same session: auto, type 48, Save, Undo, Save the removal, then typing 0 still counts", () => {
    const auto = T(["mx-auto"])
    let state = reducer(initialTweakState, set(auto, "12", 3, { autoMargins: ["ml"] }))
    const saved = T(["mx-auto", tok(48)], { sourceHash: "h2" })
    state = reducer(state, { kind: "reconcileSave", sourceHash: "h2", targets: [saved],
      rows: [{ scope: "tablet", path: "section-loc", axis: "ml", suffix: "12", sourceHash: "h1", stablePath: "jsx.0", status: "applied" }],
      diffs: [{ target: "section-loc", tag: "div", scope: "tablet", group: "spacing:ml", before: "mx-auto", after: `mx-auto ${tok(48)}` }] })
    state = reducer(state, { kind: "undo" })
    expect(state.initialAppearance.tablet["jsx.0"]?.ml?.notNumber).toBe(true)
    expect(state.appearance.tablet["jsx.0"]?.ml?.suffix).toBeNull()
    const removed = { ...saved }
    state = reducer(state, { kind: "reconcileSave", sourceHash: "h3", targets: [T(["mx-auto"], { sourceHash: "h3" })],
      rows: [{ scope: "tablet", path: "section-loc", axis: "ml", suffix: "", sourceHash: "h2", stablePath: "jsx.0", status: "applied" }],
      diffs: [{ target: "section-loc", tag: "div", scope: "tablet", group: "spacing:ml", before: `mx-auto ${tok(48)}`, after: "mx-auto" }] })
    void removed
    expect(state.savedAppearance.tablet["jsx.0"]?.ml).toMatchObject({ suffix: null, notNumber: true })
    state = reducer(state, set(T(["mx-auto"], { sourceHash: "h3" }), "0", 0, { autoMargins: ["ml"] }))
    expect(scopedEditCount(state.edits)).toBe(1)
  })

  test("a draft restored by load keeps the rule for an original auto only when the edit says so", () => {
    const target = T(["mx-auto"])
    const state = reducer(initialTweakState, set(target, "0", 0, { autoMargins: ["ml"], baselineValues: { ml: 0 } }))
    expect(state.initialAppearance.tablet["jsx.0"]?.ml).toMatchObject({ suffix: null, notNumber: true })
    expect(scopedEditCount(state.edits)).toBe(1)
  })
})

// A restored draft (load) gives establish() no measured numbers. A baseline
// without a class and without a measured number is not a number: typing the
// guessed 0 back must not count as "back to the original".
describe("a restored draft over a margin or padding with no class of its own", () => {
  const T = (extra: Partial<PendingTweakTarget> = {}): PendingTweakTarget => ({
    loc: "section-loc", tag: "div", sourceHash: "h1", sourceClassTokens: ["mx-auto"], editable: true,
    templateWide: false, label: "Element", path: "section-loc", ...extra,
  })
  function restored(axis: "ml" | "pt") {
    const edits = emptyScopedEdits()
    edits.tablet["section-loc"] = { [axis]: { suffix: "12", valueRem: 3, target: T() } }
    let state = reducer(initialTweakState, { kind: "load", edits })
    state = reducer(state, { kind: "targets", targets: [T({ sourcePath: "jsx.0" })] })
    return state
  }
  const type0 = (state: ReturnType<typeof restored>, axis: "ml" | "pt", suffix: string, rem: number, baseline: number) =>
    reducer(state, { kind: "set", scope: "tablet", path: "section-loc", axis,
      edit: { suffix, valueRem: rem, baselineValueRem: baseline, target: T({ sourcePath: "jsx.0" }) } as AxisEdit })

  test.each([
    { axis: "ml" as const, name: "an auto margin" },
    { axis: "pt" as const, name: "a padding that comes from a rule without a class (24 shown)" },
  ])("$name: draft 48, reload, typed 0 is saved as 0", ({ axis }) => {
    let state = restored(axis)
    expect(scopedEditCount(state.edits)).toBe(1)
    state = type0(state, axis, "0", 0, axis === "pt" ? 1.5 : 0)
    expect(scopedEditCount(state.edits)).toBe(1)
    expect(state.edits.tablet["section-loc"]?.[axis]).toMatchObject({ suffix: "0" })
    expect(state.edits.tablet["section-loc"]?.[axis]?.remove).toBeUndefined()
  })

  test("Undo of the typed value gives the draft back; Discard leaves no edit", () => {
    let state = type0(restored("pt"), "pt", "0", 0, 1.5)
    state = reducer(state, { kind: "undo" })
    expect(state.edits.tablet["section-loc"]?.pt).toMatchObject({ suffix: "12" })
    state = reducer(state, { kind: "clearEdits" })
    expect(scopedEditCount(state.edits)).toBe(0)
  })

  test("a measured number typed back still counts as no change", () => {
    const base = reducer(initialTweakState, { kind: "targets", targets: [T({ sourcePath: "jsx.0" })] })
    let state = type0(base, "pt", "6", 1.5, 1.5)
    expect(scopedEditCount(state.edits)).toBe(0)
    state = type0(type0(base, "pt", "12", 3, 1.5), "pt", "6", 1.5, 1.5)
    expect(scopedEditCount(state.edits)).toBe(0)
  })
})
