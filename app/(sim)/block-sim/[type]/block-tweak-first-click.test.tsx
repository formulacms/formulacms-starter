vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: { desktop: true, mobile: true }, version: 1 })) }))
import { SimIntlProvider, type SimMessages } from "../../intl-provider"
import frenchMessages from "@/messages/admin/fr.json"
import englishMessages from "@/messages/admin/en.json"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({ applySpacingBatchAction: vi.fn() }))
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: mocks.applySpacingBatchAction,
  undoSpacingBatchAction: vi.fn(),
}))
vi.mock("@/lib/blocks/sample", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/blocks/sample")>()
  type SampleArgs = Parameters<typeof actual.createSampleBlock>
  return {
    ...actual,
    createSampleBlock: (type: SampleArgs[0] | "first-click-fixture", options?: SampleArgs[1]) =>
      type === "first-click-fixture"
        ? { id: "first-click", type, enabled: true, primary: {} }
        : actual.createSampleBlock(type, options),
  }
})

import { installSimTestBridge } from "./sim-frame-test-support"
import { SIM_FRAME_CONNECTED } from "./sim-frame-bridge"
import { BlockTweakInspector, VisualTweakSaveBar } from "./block-tweak-inspector"
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"
import type { TargetInfo } from "./block-preview"

/** B580 is a browser fault, so the press helper acts like one. A press
 *  that starts on a disabled button sends no click, even when the mouse-down
 *  itself enables the button (the blur commits the typed value). */
function press(button: HTMLElement) {
  const enabledAtMouseDown = !(button as HTMLButtonElement).disabled
  fireEvent.mouseDown(button)
  // The mouse-down takes focus away from the field: its blur handler runs.
  act(() => (document.activeElement as HTMLElement | null)?.blur())
  fireEvent.mouseUp(button)
  if (enabledAtMouseDown) fireEvent.click(button)
}

const target = {
  loc: "section-loc",
  tag: "section",
  sourceHash: "a".repeat(64),
  sourceClassTokens: ["pt-4", "mt-4"],
  editable: true,
  templateWide: false,
  label: "Section",
  path: "section-loc",
  classAnchor: "anchored" as const,
  metrics: {
    size: { width: 100, height: 100 },
    padding: { top: "16px", right: "16px", bottom: "16px", left: "16px" },
    margin: { top: "16px", right: "16px", bottom: "16px", left: "16px" },
    gap: "16px",
    lineHeight: "24px",
    fontSize: "16px",
  },
} as unknown as TargetInfo

function Count() {
  return <output aria-label="Pending count">{useVisualTweak().editCount}</output>
}

function simulatorMessages(locale: string): SimMessages {
  const { accessibility, blocks, caughtErrors } = locale === "fr" ? frenchMessages : englishMessages
  return { accessibility, blocks: { design: blocks.design, corners: blocks.corners }, caughtErrors }
}

function tree(current: TargetInfo, view: "desktop" | "tablet" | "mobile" = "desktop", locale = "en") {
  return (
    <SimIntlProvider locale={locale} messages={simulatorMessages(locale)}>
      <VisualTweakProvider type="first-click-fixture" view={view}>
        <div role="toolbar">
          <VisualTweakSaveBar />
        </div>
        <BlockTweakInspector target={current} onPreview={vi.fn()} onClose={vi.fn()} />
        <Count />
      </VisualTweakProvider>
    </SimIntlProvider>
  )
}

function mount() {
  return render(tree(target))
}

function type(label: string, text: string) {
  const input = screen.getByRole("textbox", { name: label })
  act(() => input.focus())
  fireEvent.change(input, { target: { value: text } })
  return input
}

const save = () => screen.getByRole("button", { name: "Save appearance changes" })
const undo = () => screen.getByRole("button", { name: "Undo" })

beforeEach(() => {
  window.sessionStorage.clear()
  mocks.applySpacingBatchAction.mockReset()
  mocks.applySpacingBatchAction.mockResolvedValue({
    ok: true,
    applied: 1,
    skipped: 0,
    results: [],
    files: [],
    version: 1,
    checkpointId: "checkpoint-1",
    diffs: [],
  })
})

describe("B580: the first click on Save saves a typed value", () => {
  test.each([
    { label: "padding top", utility: "pt-5" },
    { label: "margin top", utility: "mt-5" },
  ])("$label: one mouse click saves the typed value", async ({ label, utility }) => {
    mount()
    type(label, "20")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledTimes(1))
    const call = mocks.applySpacingBatchAction.mock.calls[0]![0] as { edits: { next?: string }[] }
    expect(call.edits).toHaveLength(1)
    expect(call.edits[0]!.next).toContain(utility)
  })

  test.each([
    { label: "padding top", text: "" },
    { label: "padding top", text: "abc" },
    { label: "padding top", text: "-4" },
    { label: "margin top", text: "" },
    { label: "margin top", text: "abc" },
  ])("$label with invalid value '$text': Save stays off and nothing is saved", ({ label, text }) => {
    mount()
    type(label, text)
    expect(save()).toBeDisabled()
    press(save())
    expect(mocks.applySpacingBatchAction).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
  })

  test("a typed value equal to the current one keeps Save off", () => {
    mount()
    type("padding top", "16")
    expect(save()).toBeDisabled()
  })

  test("Escape after typing turns Save off again and saves nothing", () => {
    mount()
    const input = type("padding top", "20")
    expect(save()).toBeEnabled()
    fireEvent.keyDown(input, { key: "Escape" })
    expect(save()).toBeDisabled()
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
    expect(mocks.applySpacingBatchAction).not.toHaveBeenCalled()
  })

  test("key presses write no edit or undo step; leaving the field is one undo step", () => {
    mount()
    type("padding top", "2")
    type("padding top", "20")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
    expect(undo()).toBeDisabled()
    act(() => (document.activeElement as HTMLElement).blur())
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
    expect(undo()).toBeEnabled()
    fireEvent.click(undo())
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
    expect(undo()).toBeDisabled()
  })

  test("after the value is committed, Save is enabled by the edit and not by a leftover signal", () => {
    mount()
    const input = type("padding top", "20")
    act(() => input.blur())
    expect(save()).toBeEnabled()
    fireEvent.click(undo())
    expect(save()).toBeDisabled()
  })

  test("a typed value no longer enables Save after the selected element or the screen size changes", () => {
    const { rerender } = mount()
    type("padding top", "20")
    expect(save()).toBeEnabled()
    rerender(tree({ ...target, loc: "other-loc", path: "other-loc" } as TargetInfo))
    expect(save()).toBeDisabled()
    type("padding top", "20")
    expect(save()).toBeEnabled()
    rerender(tree({ ...target, loc: "other-loc", path: "other-loc" } as TargetInfo, "mobile"))
    expect(save()).toBeDisabled()
  })
})

describe("side and corner controls", () => {
  test("only the edited padding edge lights up until all sides are linked", () => {
    mount()
    const marks = ["top", "right", "bottom", "left"].map((side) =>
      screen.getByLabelText("padding " + side).parentElement!.querySelector("svg")!)
    type("padding top", "20")
    expect(marks[0].querySelector("g rect")).toHaveAttribute("width", "14")
    expect(marks[0].querySelector("g rect")).toHaveAttribute("height", "3.5")
    expect(marks[0].querySelector("circle")).toBeNull()
    expect(marks.filter((mark) => mark.classList.contains("text-[#0069a8]"))).toEqual([marks[0]])
    fireEvent.click(screen.getByRole("radio", { name: /All sides linked.*padding/ }))
    type("padding top", "24")
    for (const mark of marks) expect(mark).toHaveClass("text-[#0069a8]")
  })

  test("one linked desktop edit saves four corner lengths and reopens at that size", async () => {
    const view = mount()
    fireEvent.click(screen.getByRole("radio", { name: "All corners linked" }))
    type("Top left corner", "12")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledOnce())
    const tokens = ["tl", "tr", "bl", "br"].map((corner) => `lg:[&&&]:rounded-${corner}-[12px]`)
    expect(mocks.applySpacingBatchAction.mock.calls[0][0].edits.map((edit: { next: string }) => edit.next)).toEqual(tokens)
    view.unmount()
    window.sessionStorage.clear()
    render(tree({ ...target, sourceClassTokens: tokens }))
    expect(screen.getByLabelText("Bottom right corner")).toHaveValue("12")
  })

  test("a tablet edit leaves desktop and mobile alone and follows Undo, Redo and Discard", () => {
    const current = { ...target, sourceClassTokens: ["lg:[&&&]:rounded-tr-[12px]"] }
    const view = render(tree(current, "tablet"))
    const field = () => screen.getByLabelText("Top right corner")
    const input = type("Top right corner", "7")
    act(() => input.blur())
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
    fireEvent.click(undo())
    expect(field()).toHaveValue("0")
    fireEvent.click(screen.getByRole("button", { name: "Redo" }))
    expect(field()).toHaveValue("7")
    view.rerender(tree(current, "desktop"))
    expect(field()).toHaveValue("12")
    view.rerender(tree(current, "mobile"))
    expect(field()).toHaveValue("0")
    view.rerender(tree(current, "tablet"))
    expect(field()).toHaveValue("7")
    fireEvent.click(screen.getByRole("button", { name: "Discard" }))
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }))
    expect(field()).toHaveValue("0")
  })

  test("Undo restores the measured corner on the connected canvas and in its input", () => {
    const frame = document.body.appendChild(document.createElement("iframe"))
    try {
      const doc = frame.contentDocument!
      const element = doc.body.appendChild(doc.createElement("section"))
      element.dataset.tweakLoc = target.loc
      element.style.borderTopLeftRadius = "6px"
      const bridge = installSimTestBridge(frame.contentWindow!)
      bridge.targets = [target]
      render(<SimIntlProvider locale="en" messages={simulatorMessages("en")}>
        <VisualTweakProvider type="first-click-fixture" view="desktop">
          <VisualTweakSaveBar />
          <BlockTweakInspector target={target} onPreview={vi.fn()} onClose={vi.fn()} />
        </VisualTweakProvider>
      </SimIntlProvider>)
      act(() => { window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })) })
      const input = type("Top left corner", "13")
      act(() => input.blur())
      expect(element.style.borderTopLeftRadius).toBe("13px")
      fireEvent.click(undo())
      expect(element.style.borderTopLeftRadius).toBe("6px")
      expect(input).toHaveValue("6")
    } finally {
      frame.remove()
    }
  })

  test.each([
    { locale: "fr", labels: frenchMessages.blocks.corners },
    { locale: "en", labels: englishMessages.blocks.corners },
  ])("$locale corners have a separate title, two link modes, named inputs and decorative dots", ({ locale, labels }) => {
    render(tree(target, "desktop", locale))
    const section = within(screen.getByRole("region", { name: labels.title }))
    expect(section.getAllByRole("radio")).toHaveLength(2)
    for (const name of [labels.all, labels.none]) {
      expect(section.getByRole("radio", { name })).toBeInTheDocument()
    }
    for (const key of ["rounded-tl", "rounded-tr", "rounded-bl", "rounded-br"] as const) {
      expect(section.getByRole("textbox", { name: labels[key] })).toBeInTheDocument()
    }
    const mark = section.getByLabelText(labels["rounded-bl"]).parentElement!.querySelector("svg")!
    expect(mark).toHaveAttribute("aria-hidden", "true")
    expect(mark.querySelector("circle")).toHaveAttribute("cx", "2")
    expect(mark.querySelector("circle")).toHaveAttribute("cy", "14")
  })
})
