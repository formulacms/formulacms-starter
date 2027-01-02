vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: {desktop:true,mobile:true}, version:1 })) }))
import { blockProfile } from "@/test-utils/block-profile"
import { fireEvent, render as testingRender, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { beforeEach, expect, test, vi } from "vitest"
import { act, useState } from "react"

function render(ui: Parameters<typeof testingRender>[0], locale = "en") {
  return testingRender(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale={locale} messages={englishMessages}>
        {children}
      </NextIntlClientProvider>
    ),
  })
}
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: vi.fn(),
  undoSpacingBatchAction: vi.fn(),
}))
import { useVisualTweak, VisualTweakProvider } from "./visual-tweak-store"
import { useBlockTweak, previewSpacingRem } from "./use-block-tweak"
import { installSimTestBridge } from "./sim-frame-test-support"
import { BlockTweakToolbar } from "./block-tweak-toolbar"
import {
  UNLINKED,
  type LinkedTones,
  type ToolbarSpacingAxis,
} from "./block-tweak-toolbar-types"
const spacingSet = vi.fn()
const target = {
  loc: "section-loc",
  tag: "section",
  sourceHash: "a".repeat(64),
  sourceClassTokens: ["pt-4"],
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
}
function Harness({ isList = false, spacingTarget = target }: { isList?: boolean; spacingTarget?: typeof target }) {
  const [linked, setLinked] = useState<LinkedTones>(UNLINKED)
  const store = useVisualTweak()
  const tweak = useBlockTweak({
    target: { ...spacingTarget, gapAxes: isList ? ["gap-x" as const, "gap-y" as const] : [] },
    linked,
    onPreview: vi.fn(),
  })
  return (
    <>
      <BlockTweakToolbar
        label="Section"
        metrics={spacingTarget.metrics}
        capabilities={tweak.capabilities}
        busy={false}
        linked={linked}
        onLinkedChange={setLinked}
        values={tweak.values}
        onSpacingStep={tweak.onSpacingStep}
        onSpacingSet={(axis, remValue) => {
          spacingSet(axis, remValue)
          tweak.onSpacingSet(axis, remValue)
        }}
        onTypographyStep={tweak.onTypographyStep}
        onClose={vi.fn()}
      />
      <output aria-label="Pending count">{store.editCount}</output>
      <output aria-label="Pending state">
        {JSON.stringify({
          edits: store.edits,
          canUndo: store.canUndo,
          canRedo: store.canRedo,
        })}
      </output>
      <output aria-label="Scope">{store.scope}</output>
      <output aria-label="Pending axes">
        {Object.values(store.edits)
          .flatMap((axes) => Object.keys(axes).map((axis) => `spacing:${axis}`))
          .sort()
          .join(",")}
      </output>
      <button onClick={store.undo}>Undo</button>
      <button onClick={store.redo}>Redo</button>
    </>
  )
}
beforeEach(() => {
  window.sessionStorage.clear()
  spacingSet.mockClear()
})
const modes = [
  { mode: "All sides linked", side: "top", suffixes: ["t", "r", "b", "l"] },
  { mode: "Left and right linked", side: "right", suffixes: ["r", "l"] },
  { mode: "Top and bottom linked", side: "top", suffixes: ["t", "b"] },
  { mode: "Unlinked", side: "top", suffixes: ["t"] },
]
test.each(
  (["padding", "margin"] as const).flatMap((tone) =>
    modes.map((mode) => ({ tone, ...mode }))
  )
)(
  "$tone $mode changes only the linked sides", blockProfile([]),
  ({ tone, mode, side, suffixes }) => {
    render(
      <VisualTweakProvider type="hero" view="desktop">
        <Harness />
      </VisualTweakProvider>
    )
    fireEvent.click(screen.getByRole("radio", { name: `${mode} — ${tone}` }))
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: `${tone} ${side}` }),
      { key: "ArrowUp" }
    )
    const prefix = tone === "padding" ? "p" : "m"
    expect(screen.getByLabelText("Pending count")).toHaveTextContent(
      String(suffixes.length)
    )
    expect(screen.getByLabelText("Pending axes").textContent).toBe(
      suffixes
        .map((suffix) => `spacing:${prefix}${suffix}`)
        .sort()
        .join(",")
    )
    expect(
      screen.getAllByRole("textbox", { name: new RegExp(`^${tone} `) })
    ).toHaveLength(4)
  }
)
test("Gap is absent for non-lists and has independent axes for lists", blockProfile([]), () => {
  const mounted = render(
    <VisualTweakProvider type="hero" view="desktop">
      <Harness />
    </VisualTweakProvider>
  )
  expect(screen.queryByRole("textbox", { name: /^Gap/ })).toBeNull()
  mounted.rerender(
    <VisualTweakProvider type="hero" view="desktop">
      <Harness isList />
    </VisualTweakProvider>
  )
  const gap = screen.getByRole("textbox", { name: "Gap horizontal" })
  expect(gap).toBeEnabled()
  fireEvent.click(screen.getByRole("button", { name: "Increase Gap horizontal" }))
  expect(screen.getByLabelText("Pending axes")).toHaveTextContent("spacing:gap-x")
})
test("spacing fields show the visible frame measurements and its pending value", blockProfile([]), () => {
  const mounted = render(<VisualTweakProvider type="hero" view="mobile"><Harness /></VisualTweakProvider>)
  expect(screen.getByRole("textbox", { name: "padding top" })).toHaveValue("16")
  fireEvent.keyDown(screen.getByRole("textbox", { name: "padding top" }), { key: "ArrowUp" })
  expect(screen.getByRole("textbox", { name: "padding top" })).not.toHaveValue("16")
  mounted.rerender(<VisualTweakProvider type="hero" view="desktop"><Harness /></VisualTweakProvider>)
  expect(screen.getByRole("textbox", { name: "padding top" })).toHaveValue("16")
  expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
})

function pendingState() {
  return JSON.parse(
    screen.getByLabelText("Pending state").textContent ?? "{}"
  ) as Pick<ReturnType<typeof useVisualTweak>, "edits" | "canUndo" | "canRedo">
}

const cancellationCells = [
  ...(["padding", "margin"] as const).flatMap((tone) =>
    modes.map(({ mode, side, suffixes }) => ({
      tone,
      mode,
      label: `${tone} ${side}`,
      axes: suffixes.map(
        (suffix) =>
          `${tone === "padding" ? "p" : "m"}${suffix}` as ToolbarSpacingAxis
      ),
    }))
  ),
  { tone: "gap", mode: "list", label: "Gap horizontal", axes: ["gap-x" as const] },
  { tone: "gap", mode: "list", label: "Gap vertical", axes: ["gap-y" as const] },
]

test.each(
  cancellationCells.flatMap((cell) =>
    (["empty", "pending and redo"] as const).map((history) => ({
      ...cell,
      history,
      view: history === "empty" ? ("desktop" as const) : ("mobile" as const),
    }))
  )
)(
  "$label $mode Escape preserves $history history at $view and the next edit commits", blockProfile([]),
  ({ tone, mode, label, axes, history, view }) => {
    render(
      <VisualTweakProvider type="hero" view={view}>
        <Harness isList={tone === "gap"} />
      </VisualTweakProvider>
    )
    expect(screen.getByLabelText("Scope")).toHaveTextContent(
      view
    )
    if (tone !== "gap")
      fireEvent.click(screen.getByRole("radio", { name: `${mode} — ${tone}` }))

    const initial = pendingState()
    const unrelatedLabel =
      tone === "margin" ? "padding bottom" : "margin bottom"
    let secondStep: ReturnType<typeof pendingState> | undefined
    if (history === "pending and redo") {
      const unrelated = screen.getByRole("textbox", { name: unrelatedLabel })
      fireEvent.keyDown(unrelated, { key: "ArrowUp" })
      fireEvent.keyDown(unrelated, { key: "ArrowUp" })
      secondStep = pendingState()
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      expect(pendingState().canUndo).toBe(true)
      expect(pendingState().canRedo).toBe(true)
      expect(screen.getByLabelText("Pending count")).toHaveTextContent("1")
    }
    const before = pendingState()
    const input = screen.getByRole("textbox", { name: label })
    input.focus()
    fireEvent.change(input, { target: { value: "48" } })
    expect(input).toHaveValue("48")
    expect(pendingState()).toEqual(before)
    fireEvent.keyDown(input, { key: "Escape" })
    expect(spacingSet).not.toHaveBeenCalled()
    expect(pendingState()).toEqual(before)
    expect(input).toHaveValue("16")

    if (secondStep) {
      fireEvent.click(screen.getByRole("button", { name: "Redo" }))
      expect(pendingState()).toEqual(secondStep)
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      expect(pendingState()).toEqual(before)
      fireEvent.click(screen.getByRole("button", { name: "Undo" }))
      expect(pendingState().edits).toEqual(initial.edits)
      expect(pendingState().canUndo).toBe(false)
      fireEvent.click(screen.getByRole("button", { name: "Redo" }))
      expect(pendingState()).toEqual(before)
    }

    input.focus()
    fireEvent.change(input, { target: { value: "49" } })
    act(() => input.blur())
    expect(spacingSet).toHaveBeenCalledTimes(1)
    expect(input).toHaveValue("49")
    const accepted = pendingState()
    expect(accepted.canUndo).toBe(true)
    expect(accepted.canRedo).toBe(false)
    for (const axis of axes)
      expect(accepted.edits[target.loc][axis]).toMatchObject({
        suffix: "12.25",
        valueRem: 49 / 16,
      })
    const unrelatedAxis = tone === "margin" ? "pb" : "mb"
    expect(accepted.edits[target.loc][unrelatedAxis]).toEqual(
      before.edits[target.loc]?.[unrelatedAxis]
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(pendingState().edits).toEqual(before.edits)
    expect(pendingState().canUndo).toBe(before.canUndo)
    fireEvent.click(screen.getByRole("button", { name: "Redo" }))
    expect(pendingState()).toEqual(accepted)
  }
)

test.each(["Enter", "blur"] as const)(
  "%s still accepts a custom pixel value as one effective undo step", blockProfile([]),
  (finish) => {
    render(
      <VisualTweakProvider type="hero" view="desktop">
        <Harness />
      </VisualTweakProvider>
    )
    const input = screen.getByRole("textbox", { name: "padding top" })
    const before = pendingState()
    input.focus()
    fireEvent.change(input, { target: { value: "49" } })
    if (finish === "Enter") fireEvent.keyDown(input, { key: "Enter" })
    else act(() => input.blur())
    expect(spacingSet).toHaveBeenCalledWith("pt", 49 / 16)
    expect(pendingState().edits[target.loc].pt).toMatchObject({
      suffix: "12.25",
      valueRem: 49 / 16,
    })
    const accepted = pendingState()
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(pendingState().edits).toEqual(before.edits)
    expect(pendingState().canUndo).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Redo" }))
    expect(pendingState()).toEqual(accepted)
  }
)

test.each([
  ["padding top", "1,5", 2, "pt"],
  ["padding top", "2rem", 32, "pt"],
  ["padding top", "1,25 rem", 20, "pt"],
  ["padding top", "24px", 24, "pt"],
  ["margin top", "-4", -4, "mt"],
] as const)("%s: an owner types %s and the block gets %i px", blockProfile([]), (label, typed, px, axis) => {
  render(<VisualTweakProvider type="hero" view="desktop"><Harness /></VisualTweakProvider>)
  const input = screen.getByRole("textbox", { name: label })
  input.focus()
  fireEvent.change(input, { target: { value: typed } })
  act(() => input.blur())
  expect(spacingSet).toHaveBeenCalledWith(axis, px / 16)
  expect(input).toHaveValue(String(px))
})

test.each(["50%", "2em", "1,5,5", "12 24"])("%s is no size of a space: the field keeps the old value", blockProfile([]), (typed) => {
  render(<VisualTweakProvider type="hero" view="desktop"><Harness /></VisualTweakProvider>)
  const input = screen.getByRole("textbox", { name: "padding top" })
  input.focus()
  fireEvent.change(input, { target: { value: typed } })
  act(() => input.blur())
  expect(spacingSet).not.toHaveBeenCalled()
  expect(input).toHaveValue("16")
})


test.each([["stack", 16], ["section", 96]] as const)("named %s resolves in the active canvas, not the first iframe", (name, px) => {
  const unrelated = document.createElement("iframe")
  const canvas = document.createElement("iframe")
  document.body.prepend(unrelated, canvas)
  const bridge = installSimTestBridge(canvas.contentWindow!)
  bridge.targets = [{ ...target, loc: "selected-loc" }]
  const style = vi.spyOn(canvas.contentWindow!, "getComputedStyle").mockImplementation((element) => ({
    paddingTop: `${px}px`,
    getPropertyValue: () => element === canvas.contentDocument!.documentElement ? "configured token" : "",
  }) as unknown as CSSStyleDeclaration)
  try {
    expect(previewSpacingRem(name, "selected-loc")).toBe(px / 16)
    expect(style).toHaveBeenCalled()
  } finally { style.mockRestore(); unrelated.remove(); canvas.remove() }
})

test.each([["stack", 1], ["section", 4.5]] as const)("unavailable %s variable never becomes an invalid-var zero", (name, rem) => {
  const canvas = document.createElement("iframe")
  document.body.prepend(canvas)
  const bridge = installSimTestBridge(canvas.contentWindow!)
  bridge.targets = [{ ...target, loc: "selected-loc" }]
  const style = vi.spyOn(canvas.contentWindow!, "getComputedStyle").mockReturnValue({ paddingTop: "0px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration)
  try { expect(previewSpacingRem(name, "selected-loc")).toBe(rem) }
  finally { style.mockRestore(); canvas.remove() }
})

// H1 supersedes named-neighbour controls: the measured value is the editing anchor.
test.each(["en", "fr"])("%s token fields display resolved px and step numerically", blockProfile([]), (locale) => {
  for (const [name, px] of [["section", 96], ["stack", 16], ["section", 51.5]] as const) {
    const spacingTarget = { ...target, sourceClassTokens: [`pt-${name}`], metrics: { ...target.metrics, padding: { ...target.metrics.padding, top: `${px}px` } } }
    const view = render(<VisualTweakProvider type="hero" view="desktop"><Harness spacingTarget={spacingTarget} /></VisualTweakProvider>, locale)
    const field = screen.getByRole("textbox", { name: locale === "fr" ? "Marge intérieure en haut" : "padding top" }) as HTMLInputElement
    expect(field.value).toBe(String(px))
    expect(field.parentElement).toHaveTextContent("px")
    expect(field.parentElement).not.toHaveTextContent(/section|stack/)
    fireEvent.keyDown(field, { key: "ArrowDown" })
    const edit = pendingState().edits[target.loc].pt
    expect(edit?.suffix).not.toMatch(/section|stack/)
    expect(edit?.valueRem).toBe((px === 96 ? 80 : px === 16 ? 14 : 48) / 16)
    view.unmount()
  }
})

test.each([
  ["en", "desktop"], ["en", "tablet"], ["en", "mobile"],
  ["fr", "desktop"], ["fr", "tablet"], ["fr", "mobile"],
] as const)("%s %s auto margin displays auto and typing writes pixels", blockProfile([]), (locale, screenSize) => {
  const spacingTarget = { ...target, sourceClassTokens: ["mx-auto"], metrics: { ...target.metrics, margin: { ...target.metrics.margin, left: "304px", right: "304px" } } }
  render(<VisualTweakProvider type="hero" view={screenSize}><Harness spacingTarget={spacingTarget} /></VisualTweakProvider>, locale)
  const field = screen.getByRole("textbox", { name: locale === "fr" ? "Marge extérieure à gauche" : "margin left" }) as HTMLInputElement
  expect(field.value).toBe("auto")
  expect(field.parentElement).not.toHaveTextContent("px")
  fireEvent.change(field, { target: { value: "31" } })
  fireEvent.keyDown(field, { key: "Enter" })
  expect(spacingSet).toHaveBeenCalledWith("ml", 31 / 16)
  expect(pendingState().edits[target.loc].ml).toMatchObject({ suffix: "7.75", valueRem: 31 / 16 })
  expect(field.value).toBe("31")
  expect(field.parentElement).toHaveTextContent("px")
})

test.each([
  ["51.5px", "51.5"],
  ["51.25px", "51.3"],
])("a typed decimal becomes whole pixels and an untouched %s stays unedited", blockProfile([]), (top, shown) => {
  spacingSet.mockClear()
  const spacingTarget = { ...target, metrics: { ...target.metrics, padding: { ...target.metrics.padding, top } } }
  render(<VisualTweakProvider type="hero" view="desktop"><Harness spacingTarget={spacingTarget} /></VisualTweakProvider>)
  const field = screen.getByRole("textbox", { name: "padding top" })
  act(() => field.focus())
  act(() => field.blur())
  act(() => field.focus())
  fireEvent.keyDown(field, { key: "Enter" })
  expect(spacingSet).not.toHaveBeenCalled()
  expect(pendingState().edits[target.loc]?.pt).toBeUndefined()
  expect(field).toHaveValue(shown)
  fireEvent.change(field, { target: { value: "11.4" } })
  act(() => field.focus())
  act(() => field.blur())
  expect(pendingState().edits[target.loc].pt).toMatchObject({ suffix: "2.75", valueRem: 11 / 16 })
  expect(field).toHaveValue("11")
})

test.each([
  { screenSize: "desktop", autoMargins: undefined, want: "32" },
  { screenSize: "tablet", autoMargins: undefined, want: "auto" },
  { screenSize: "tablet", autoMargins: [], want: "32" },
] as const)("auto margin fallback respects overrides on $screenSize ($autoMargins)", blockProfile([]), ({ screenSize, autoMargins, want }) => {
  const spacingTarget = {
    ...target,
    sourceClassTokens: ["mx-auto", "lg:[&&&]:ml-8"],
    metrics: { ...target.metrics, autoMargins, margin: { ...target.metrics.margin, left: "32px" } },
  }
  render(<VisualTweakProvider type="hero" view={screenSize}><Harness spacingTarget={spacingTarget} /></VisualTweakProvider>)
  expect(screen.getByRole("textbox", { name: "margin left" })).toHaveValue(want)
})

test.each(["All sides linked", "Unlinked"])("token arrow writes numeric custom spacing (%s)", blockProfile([]), (mode) => {
  const spacingTarget = { ...target, sourceClassTokens: ["py-section"], metrics: { ...target.metrics, padding: { ...target.metrics.padding, top: "96px", bottom: "96px" } } }
  render(<VisualTweakProvider type="hero" view="desktop"><Harness spacingTarget={spacingTarget} /></VisualTweakProvider>)
  fireEvent.click(screen.getByRole("radio", { name: `${mode} — padding` }))
  fireEvent.keyDown(screen.getByRole("textbox", { name: "padding top" }), { key: "ArrowUp" })
  expect(pendingState().edits[target.loc].pt).toMatchObject({ suffix: "28", valueRem: 7 })
  fireEvent.keyDown(screen.getByRole("textbox", { name: "padding top" }), { key: "ArrowDown" })
  // Item 15 removes the edit when the numeric value returns to its source.
  expect(pendingState().edits[target.loc]?.pt).toBeUndefined()
})
