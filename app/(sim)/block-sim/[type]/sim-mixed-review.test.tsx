vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: {desktop:true,mobile:true}, version:1 })) }))
import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { blockProfile } from "@/test-utils/block-profile"
import { act, useLayoutEffect } from "react"
import { fireEvent, render as testingRender, screen, within } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  undo: vi.fn(),
  hideDesignSystem: false,
}))
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: mocks.apply,
  undoSpacingBatchAction: mocks.undo,
}))
// Owner applications ship no design-system page; their config sets null.
vi.mock("@/config/block-simulator", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/block-simulator")>()
  return {
    ...actual,
    get DESIGN_SYSTEM_ROUTE() {
      return mocks.hideDesignSystem ? null : actual.DESIGN_SYSTEM_ROUTE
    },
  }
})
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"
import { VisualTweakSaveBar, SavedAppearanceUndo } from "./visual-tweak-save-bar"

const target = {
  loc: "components/blocks/hero.tsx:11:5",
  tag: "section",
  sourceHash: "source-hash",
  sourceClassTokens: ["lg:[&&&]:pt-4"],
  editable: true,
  templateWide: false,
  label: "Hero section",
  path: "primary",
}
const step = {
  role: "body",
  property: "font-size",
  initialValue: "1rem",
  delta: 1,
  rootFontSizePx: 16,
} as const

beforeEach(() => {
  mocks.apply.mockReset()
  mocks.undo.mockReset()
  mocks.hideDesignSystem = false
  window.sessionStorage.clear()
  window.localStorage.clear()
})

function harness(compact: boolean) {
  let value: ReturnType<typeof useVisualTweak>
  function Probe() {
    const state = useVisualTweak()
    useLayoutEffect(() => {
      value = state
    }, [state])
    return <><VisualTweakSaveBar /><SavedAppearanceUndo /></>
  }
  render(
    <VisualTweakProvider type="hero" view="desktop">
      <Probe />
    </VisualTweakProvider>
  )
  return () => value!
}

function confirmDiscard() {
  fireEvent.click(screen.getByRole("button", { name: "Discard" }))
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }))
}
function typographyReview(current: () => ReturnType<typeof useVisualTweak>) {
  expect(current().typography).not.toEqual({})
}

test.each([true])(
  "compact=%s reviews typography alone without a source Save", blockProfile([]),
  async (compact) => {
    const current = harness(compact)
    await act(async () => {
      current().stepTypography(step)
    })
    typographyReview(current)
    expect(
      screen.queryByRole("button", { name: "Save appearance changes" })
    ).toBeDisabled()
    expect(
      screen.queryByRole("button", { name: "Undo saved appearance changes" })
    ).not.toBeInTheDocument()
    expect(current().editCount).toBe(0)
    expect(mocks.apply).not.toHaveBeenCalled()
    expect(mocks.undo).not.toHaveBeenCalled()
    confirmDiscard()
    expect(current().typography).toEqual({})
  }
)

test.each([true])(
  "compact=%s names no design-system page when the app does not ship one", blockProfile([]),
  async (compact) => {
    mocks.hideDesignSystem = true
    const current = harness(compact)
    await act(async () => {
      current().stepTypography(step)
    })
    typographyReview(current)
    expect(screen.queryByRole("link", { name: "Design system" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save appearance changes" })).toBeDisabled()
  }
)

test.each([true])(
  "compact=%s keeps mixed preview history and source save payloads separate", blockProfile([]),
  async (compact) => {
    mocks.apply.mockResolvedValue({
      ok: true,
      applied: 1,
      skipped: 0,
      results: [
        {
          id: JSON.stringify([target.loc, "desktop", "spacing:pt"]),
          status: "applied",
        },
      ],
      files: ["components/blocks/hero.tsx"],
      version: 1,
      checkpointId: "spacing-checkpoint",
      diffs: [],
    })
    mocks.undo.mockResolvedValue({ ok: true, targets: [] })
    const current = harness(compact)
    await act(async () => {
      current().setEdit(target.loc, "pt", { suffix: "8", valueRem: 2, target })
      current().stepTypography(step)
    })
    typographyReview(current)
    expect(current().editCount).toBe(1)
    expect(Object.values(current().edits).flatMap(Object.keys)).toHaveLength(1)
    const undoDraft = () => fireEvent.keyDown(document.body, { key: "z", metaKey: true })
    const redoDraft = () => fireEvent.keyDown(document.body, { key: "z", metaKey: true, shiftKey: true })
    undoDraft()
    expect(current().typography).toEqual({})
    expect(current().editCount).toBe(1)
    redoDraft()
    typographyReview(current)
    confirmDiscard()
    expect(current().typography).toEqual({})
    expect(current().editCount).toBe(0)
    undoDraft()
    typographyReview(current)
    expect(current().editCount).toBe(1)
    redoDraft()
    expect(current().typography).toEqual({})
    expect(current().editCount).toBe(0)
    undoDraft()
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Save appearance changes" })
      )
    })
    expect(mocks.apply).toHaveBeenCalledExactlyOnceWith({
      type: "hero",
      edits: [
        {
          kind: "class.replace",
          target: target.loc,
          tag: target.tag,
          scope: "desktop",
          group: "spacing:pt",
          sourceHash: target.sourceHash,
          expected: "lg:[&&&]:pt-4",
          next: "lg:[&&&]:pt-8",
          postcondition: { kind: "class-token", value: "lg:[&&&]:pt-8" },
        },
      ],
    })
    expect(current().editCount).toBe(0)
    expect(current().edits).toEqual({})
    typographyReview(current)
    expect(JSON.stringify(window.sessionStorage)).not.toContain("font-size")
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Undo saved appearance changes" })
      )
    })
    expect(mocks.undo).toHaveBeenCalledExactlyOnceWith({
      type: "hero",
      checkpointId: "spacing-checkpoint",
    })
    expect(mocks.apply).toHaveBeenCalledTimes(1)
    expect(current().savedCheckpoint).toBeNull()
    typographyReview(current)
    expect(current().canUndo).toBe(false)
    expect(current().canRedo).toBe(false)
    expect(current().status?.message).toBe("Previous version restored. Add block picture refreshed.")
    expect(current().editCount).toBe(0)
    confirmDiscard()
    expect(current().typography).toEqual({})
  }
)

function render(ui: Parameters<typeof testingRender>[0]) {
  return testingRender(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={englishMessages}>
        {children}
      </NextIntlClientProvider>
    ),
  })
}
