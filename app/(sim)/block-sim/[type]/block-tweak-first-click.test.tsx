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

import { openInspectorSections, installSimTestBridge } from "./sim-frame-test-support"
import { SIM_FRAME_CONNECTED } from "./sim-frame-bridge"
import { BlockTweakInspector, VisualTweakSaveBar } from "./block-tweak-inspector"
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"
import { BLOCK_REAPPLY_EVENT, type TargetInfo } from "./block-preview"

/** The lost first click is a browser fault, so the press helper acts like one. A press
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
  const { editCount, status } = useVisualTweak()
  return <><output aria-label="Pending count">{editCount}</output><output aria-label="Save result">{status?.message}</output></>
}

function simulatorMessages(locale: string): SimMessages {
  const { accessibility, blocks, caughtErrors } = locale === "fr" ? frenchMessages : englishMessages
  return { accessibility, blocks: { design: blocks.design, corners: blocks.corners, colours: blocks.colours, typography: blocks.typography, parts: blocks.parts }, caughtErrors }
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
  openInspectorSections()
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

describe("the first click on Save saves a typed value", () => {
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

  test.each([
    { label: "padding top", px: 24 },
    { label: "padding top", px: 0 },
    { label: "margin top", px: 24 },
    { label: "margin top", px: 0 },
  ])("$label showing $px: a typed 'abc' puts $px back and saves nothing", ({ label, px }) => {
    render(tree({
      ...target,
      metrics: {
        ...target.metrics!,
        padding: { ...target.metrics!.padding, top: `${px}px` },
        margin: { ...target.metrics!.margin, top: `${px}px` },
      },
    }))
    const input = screen.getByRole("textbox", { name: label })
    expect(input).toHaveValue(String(px))
    type(label, "abc")
    expect(input).toHaveValue("abc")
    act(() => input.blur())
    expect(input).toHaveValue(String(px))
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
    expect(save()).toBeDisabled()
    press(save())
    expect(mocks.applySpacingBatchAction).not.toHaveBeenCalled()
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

describe("font size and line height of one text", () => {
  const heading = { ...target, tag: "h2", ownText: true, sourceClassTokens: ["text-center", "leading-6", "text-primary"] } as TargetInfo
  const measured = (fontSize: string, lineHeight: string, tokens = heading.sourceClassTokens) =>
    ({ ...heading, sourceClassTokens: tokens, metrics: { ...heading.metrics!, fontSize, lineHeight } }) as TargetInfo
  const cell = (name: string) => screen.getByRole("textbox", { name })
  const leave = (name: string, text: string) => {
    const input = type(name, text)
    act(() => input.blur())
  }
  const saved = (call = 0) => (mocks.applySpacingBatchAction.mock.calls[call]![0] as { edits: { next?: string; expected: string | null; kind: string }[] }).edits

  // The two words are the same in French (unit 13, point 1).
  test.each([["en", "Text"], ["fr", "Texte"]])("%s: the section %s of a text has both cells; a box has none", (locale, title) => {
    const view = render(tree(heading, "desktop", locale))
    const section = within(screen.getByRole("region", { name: title }))
    expect(section.getByRole("textbox", { name: "Font size" })).toHaveValue("16")
    expect(section.getByRole("textbox", { name: "Line height" })).toHaveValue("1.5")
    view.rerender(tree({ ...heading, ownText: false }, "desktop", locale))
    expect(screen.queryByRole("region", { name: title })).toBeNull()
  })

  test("a part that the browser draws itself offers only its margin", () => {
    const view = render(tree({ ...heading, ownText: false, native: true }, "desktop"))
    const names = () => screen.getAllByRole("region").map((region) => region.getAttribute("aria-label") ?? "")
    expect(screen.getByRole("textbox", { name: "margin top" })).toBeTruthy()
    expect([names().length, screen.queryByRole("textbox", { name: "padding top" })]).toEqual([1, null])
    view.rerender(tree(heading, "desktop"))
    expect([names().length, !!screen.queryByRole("textbox", { name: "padding top" })]).toEqual([3, true])
  })

  test("a typed size is saved by the first click on Save; leaving the cell is one Undo step", async () => {
    render(tree(heading, "tablet"))
    leave("Line height", "1,43")
    expect(cell("Line height")).toHaveValue("1.43")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
    fireEvent.click(undo())
    expect(cell("Line height")).toHaveValue("1.5")
    expect(undo()).toBeDisabled()
    type("Font size", "24")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledOnce())
    expect(saved().map((edit) => edit.next)).toEqual(["md:max-lg:[&&&]:text-[24px]"])
  })

  test("two presses on the arrow key are two steps, and Escape restores the number", () => {
    render(tree(heading))
    fireEvent.keyDown(cell("Font size"), { key: "ArrowUp" })
    fireEvent.keyDown(cell("Font size"), { key: "ArrowUp" })
    expect(cell("Font size")).toHaveValue("20")
    fireEvent.keyDown(type("Font size", "99"), { key: "Escape" })
    expect(cell("Font size")).toHaveValue("20")
    fireEvent.keyDown(cell("Line height"), { key: "ArrowDown" })
    fireEvent.keyDown(cell("Line height"), { key: "ArrowDown" })
    expect(cell("Line height")).toHaveValue("1.375")
  })

  test.each([
    { by: "key", name: "Font size", typed: "24", direction: "up", next: "30", before: "16", utility: "text-[30px]" },
    { by: "button", name: "Font size", typed: "24", direction: "up", next: "30", before: "16", utility: "text-[30px]" },
    { by: "key", name: "Line height", typed: "1.43", direction: "down", next: "1.375", before: "1.5", utility: "leading-[1.375]" },
    { by: "button", name: "Line height", typed: "1.43", direction: "down", next: "1.375", before: "1.5", utility: "leading-[1.375]" },
  ])("$name: the arrow $by ($direction) steps from the typed $typed to $next, as one Undo step", async ({ by, name, typed, direction, next, before, utility }) => {
    render(tree(heading))
    const arrow = () => {
      const input = type(name, typed)
      if (by === "key") fireEvent.keyDown(input, { key: direction === "up" ? "ArrowUp" : "ArrowDown" })
      else fireEvent.click(screen.getByRole("button", { name: `${direction === "up" ? "Increase" : "Decrease"} ${name}` }))
    }
    arrow()
    expect(cell(name)).toHaveValue(next)
    fireEvent.click(undo())
    expect(cell(name)).toHaveValue(before)
    expect(undo()).toBeDisabled()
    arrow()
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledOnce())
    expect(saved().map((edit) => edit.next)).toEqual([`lg:[&&&]:${utility}`])
  })

  test("an arrow after a typed number shows the step that is saved already, and keeps a number past the last step", () => {
    render(tree(measured("30px", "24px", ["lg:[&&&]:text-[30px]"])))
    fireEvent.keyDown(type("Font size", "24"), { key: "ArrowUp" })
    expect(cell("Font size")).toHaveValue("30")
    expect(save()).toBeDisabled()
    const input = type("Font size", "80")
    fireEvent.keyDown(input, { key: "ArrowUp" })
    act(() => input.blur())
    expect(cell("Font size")).toHaveValue("80")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
  })

  test.each([
    { name: "Line height", text: "143%", before: "1.5" },
    { name: "Line height", text: "24px", before: "1.5" },
    { name: "Font size", text: "1.5rem", before: "16" },
  ])("$name: a pasted $text writes nothing and the old number comes back", ({ name, text, before }) => {
    render(tree(heading))
    type(name, text)
    expect(save()).toBeDisabled()
    press(save())
    expect(cell(name)).toHaveValue(before)
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
    expect(mocks.applySpacingBatchAction).not.toHaveBeenCalled()
  })

  test("a pasted 24px is the font size 24", () => {
    render(tree(heading))
    leave("Font size", " 24 px ")
    expect(cell("Font size")).toHaveValue("24")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
  })

  test("line height 1.5 typed over a fixed 24px is saved, though 1.5 was the first number shown", async () => {
    const view = render(tree(heading))
    leave("Line height", "1.43")
    leave("Font size", "20")
    view.rerender(tree(measured("20px", "28.6px")))
    leave("Line height", "1.5")
    press(save())
    await waitFor(() => expect(mocks.applySpacingBatchAction).toHaveBeenCalledOnce())
    expect(saved().map((edit) => edit.next).sort()).toEqual(["lg:[&&&]:leading-[1.5]", "lg:[&&&]:text-[20px]"])
  })

  test("a new size over a fixed line height shows the new real ratio and writes only the size", () => {
    const view = render(tree(heading))
    leave("Font size", "20")
    view.rerender(tree(measured("20px", "24px")))
    expect(cell("Line height")).toHaveValue("1.2")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
  })

  test("Undo goes back to the saved size after a Save and after a visit to another screen size", async () => {
    const tokens = ["text-center", "leading-6", "lg:[&&&]:text-[24px]"]
    mocks.applySpacingBatchAction.mockResolvedValue({
      ok: true, applied: 1, skipped: 0, files: [], version: 1, checkpointId: "checkpoint-1", diffs: [],
      results: [{ id: JSON.stringify([heading.loc, "desktop", "typography:text"]), status: "applied" }],
    })
    const view = render(tree(heading))
    leave("Font size", "24")
    press(save())
    await waitFor(() => expect(screen.getByLabelText("Pending count")).toHaveTextContent("0"))
    view.rerender(tree(measured("24px", "24px", tokens)))
    expect(cell("Font size")).toHaveValue("24")
    leave("Font size", "30")
    view.rerender(tree(measured("16px", "24px", tokens), "mobile"))
    expect(cell("Font size")).toHaveValue("16")
    view.rerender(tree(measured("30px", "24px", tokens)))
    expect(cell("Font size")).toHaveValue("30")
    fireEvent.click(undo())
    expect(cell("Font size")).toHaveValue("24")
    expect(screen.getByLabelText("Pending count")).toHaveTextContent("0")
  })

  test("an unsaved size and line height survive a reload", () => {
    const view = render(tree(heading))
    leave("Font size", "24")
    leave("Line height", "1.43")
    view.unmount()
    // A reload is a new opening of the page: the canvas connects and the editor asks.
    const frame = document.body.appendChild(document.createElement("iframe"))
    const path = window.location.pathname
    window.history.replaceState(null, "", "/admin/blocks/text-size-reload")
    const replayed: unknown[] = []
    const collect = (event: Event) => replayed.push(...(event as CustomEvent).detail.edits)
    window.addEventListener(BLOCK_REAPPLY_EVENT, collect)
    try {
      const bridge = installSimTestBridge(frame.contentWindow!)
      bridge.targets = [heading]
      render(tree(heading))
      act(() => { window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })) })
      fireEvent.click(screen.getByRole("button", { name: "Keep" }))
      expect(cell("Font size")).toHaveValue("24")
      expect(cell("Line height")).toHaveValue("1.43")
      expect(replayed).toEqual(expect.arrayContaining([
        expect.objectContaining({ axis: "text", valueRem: 24, scope: "desktop" }),
        expect.objectContaining({ axis: "leading", valueRem: 1.43, scope: "desktop" }),
      ]))
    } finally {
      window.removeEventListener(BLOCK_REAPPLY_EVENT, collect)
      window.history.replaceState(null, "", path)
      frame.remove()
    }
  })

  test("a refused size gets words that do not speak of spacing", async () => {
    mocks.applySpacingBatchAction.mockResolvedValue({ ok: false, code: "unsafe-spacing", error: "refused" })
    render(tree(heading))
    type("Font size", "24")
    press(save())
    const result = screen.getByLabelText("Save result")
    await waitFor(() => expect(result).toHaveTextContent("This change cannot be combined with the block’s existing appearance."))
    expect(result).not.toHaveTextContent(/spacing/i)
  })
})
