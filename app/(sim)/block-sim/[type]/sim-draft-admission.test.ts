import { expect, test } from "vitest"
import { emitScopedSpacingUtility } from "@/lib/blocks/visual-tweak/spacing-operation"
import {
  initialTweakState,
  reducer,
  scopedEditCount,
  type AxisEdit,
  type Viewport,
  type ScopedEdits,
} from "./visual-tweak-reducer"
const original = {
  loc: "file:1:1",
  tag: "section",
  sourceHash: "same",
  sourceClassTokens: ["pt-4", "sm:pt-4", "max-sm:pt-4"],
  editable: true,
  templateWide: false,
  label: "Saved section",
  path: "",
}
const current = { ...original, sourcePath: "jsx.0" }
const edit: AxisEdit = { suffix: "8", valueRem: 2, target: original }
function batch(scope: Viewport): ScopedEdits {
  return {
    desktop: {},
    "mobile": {},
    "tablet": {},
    [scope]: { [original.loc]: { pt: edit } },
  }
}
test.each(["desktop", "mobile", "tablet"] as const)(
  "%s exact draft admission works in both event orders",
  (scope) => {
    for (const first of ["load", "targets"]) {
      let state =
        first === "load"
          ? reducer(initialTweakState, { kind: "load", edits: batch(scope) })
          : reducer(initialTweakState, { kind: "targets", targets: [current] })
      state =
        first === "load"
          ? reducer(state, { kind: "targets", targets: [current] })
          : reducer(state, { kind: "load", edits: batch(scope) })
      expect(scopedEditCount(state.edits)).toBe(1)
      expect(state.edits[scope][original.loc].pt).toMatchObject({
        suffix: "8",
        valueRem: 2,
        target: {
          sourcePath: "jsx.0",
          sourceHash: "same",
          sourceClassTokens: original.sourceClassTokens,
        },
      })
      expect(
        state.edits[scope][original.loc].pt?.disabledReason
      ).toBeUndefined()
      expect(Object.keys(state.appearance[scope])).toEqual(["jsx.0"])
      expect([state.past.length, state.future.length]).toEqual([0, 0])
    }
  }
)
test.each(["desktop", "mobile", "tablet"] as const)(
  "%s unresolved drafts persist through notifications and serialized reload",
  (scope) => {
    for (const snapshot of [
      [],
      [{ ...current, sourceHash: "wrong" }],
      [{ ...current, loc: "file:2:1" }],
      [{ ...current, sourceHash: "" }],
      [{ ...current, editable: false }],
      [current, { ...current, sourcePath: "jsx.1" }],
      [current, { ...current, loc: "other:1:1" }],
    ]) {
      let state = reducer(initialTweakState, {
        kind: "load",
        edits: batch(scope),
      })
      for (let n = 0; n < 2; n++)
        state = reducer(state, { kind: "targets", targets: snapshot })
      expect(scopedEditCount(state.edits)).toBe(1)
      let pending = Object.values(state.edits[scope])[0].pt!
      expect(pending.disabledReason).toBeTruthy()
      expect(pending.target.sourceHash).toBe("same")
      expect(pending.valueRem).toBe(2)
      state = reducer(initialTweakState, {
        kind: "load",
        edits: JSON.parse(JSON.stringify(state.edits)),
      })
      expect(scopedEditCount(state.edits)).toBe(1)
      pending = Object.values(state.edits[scope])[0].pt!
      expect(pending.disabledReason).toBeTruthy()
      state = reducer(state, { kind: "clearEdits" })
      expect(scopedEditCount(state.edits)).toBe(0)
      state = reducer(state, { kind: "undo" })
      expect(scopedEditCount(state.edits)).toBe(1)
      expect(
        Object.values(state.edits[scope])[0].pt?.disabledReason
      ).toBeTruthy()
      state = reducer(state, { kind: "targets", targets: [current] })
      expect(
        state.edits[scope][original.loc].pt?.disabledReason
      ).toBeUndefined()
    }
  }
)
test("admission renames past and future without erasing samples or selection", () => {
  let state = reducer(initialTweakState, {
    kind: "sample",
    path: "primary.label",
    value: "Sample",
    selection: { path: "primary.label", from: 2, to: 2 },
  })
  state = reducer(state, {
    kind: "set",
    scope: "desktop",
    path: original.loc,
    axis: "pt",
    edit,
  })
  state = reducer(state, {
    kind: "set",
    scope: "desktop",
    path: original.loc,
    axis: "pt",
    edit: { ...edit, suffix: "12", valueRem: 3 },
  })
  state = reducer(state, { kind: "undo" })
  const counts = [state.past.length, state.future.length]
  state = reducer(state, { kind: "targets", targets: [current] })
  expect([state.past.length, state.future.length]).toEqual(counts)
  expect(state.samples.default["primary.label"]).toBe("Sample")
  expect(state.selection?.from).toBe(2)
  expect(
    JSON.stringify([
      state.appearance,
      state.initialAppearance,
      state.savedAppearance,
      ...state.past.map((s) => s.appearance),
      ...state.future.map((s) => s.appearance),
    ])
  ).not.toContain(original.loc)
  state = reducer(state, { kind: "redo" })
  expect(state.edits.desktop[original.loc].pt?.suffix).toBe("12")
  state = reducer(state, { kind: "undo" })
  expect(state.edits.desktop[original.loc].pt?.suffix).toBe("8")
})
test("a destination conflict keeps both distinct intents and blocks the unresolved one", () => {
  let state = reducer(initialTweakState, {
    kind: "set",
    scope: "desktop",
    path: current.loc,
    axis: "pt",
    edit: { ...edit, target: current, suffix: "12", valueRem: 3 },
  })
  state = reducer(state, {
    kind: "set",
    scope: "desktop",
    path: original.loc,
    axis: "pt",
    edit,
  })
  state = reducer(state, { kind: "targets", targets: [current] })
  expect(scopedEditCount(state.edits)).toBe(2)
  const rows = Object.values(state.edits.desktop).map((axes) => axes.pt!)
  expect(rows.map((row) => row.suffix).sort()).toEqual(["12", "8"])
  expect(rows.filter((row) => row.disabledReason)).toHaveLength(1)
})

test.each(["load", "targets"] as const)("a removal that nothing proves goes, and the rest of the draft can be saved (%s first)", (first) => {
  const [stood, added] = [emitScopedSpacingUtility("pt", "4", "desktop"), emitScopedSpacingUtility("mb", "4", "desktop")]
  const target = { ...current, sourceClassTokens: [stood, added] }
  const remove = (expected: string): AxisEdit => ({ suffix: "", valueRem: 0, remove: true, expected, target })
  const edits: ScopedEdits = { mobile: {}, tablet: {}, desktop: {
    [target.loc]: { pt: remove(stood), mb: remove(added), pl: { suffix: "8", valueRem: 2, target } },
  } }
  // The receipts on disk show that a Save added one class; the other stood there before.
  const targets = [{ ...target, originalSourceClassTokens: [stood] }]
  const load = { kind: "load" as const, edits }
  const source = { kind: "targets" as const, targets }
  const state = (first === "load" ? [load, source] : [source, load]).reduce(reducer, initialTweakState)
  const rows = state.edits.desktop[target.loc]
  expect(Object.keys(rows).sort()).toEqual(["mb", "pl"])
  expect(rows.mb).toMatchObject({ remove: true, expected: added })
  expect([rows.mb?.disabledReason, rows.pl?.disabledReason]).toEqual([undefined, undefined])
})

test.each(["load", "targets"] as const)("a removal waits while another tab has changed the block, and works when the source is back (%s first)", (first) => {
  const added = emitScopedSpacingUtility("mb", "4", "desktop")
  const target = { ...current, sourceClassTokens: [added] }
  const edits: ScopedEdits = { mobile: {}, tablet: {}, desktop: {
    [target.loc]: { mb: { suffix: "", valueRem: 0, remove: true, expected: added, target } },
  } }
  const load = (edits: ScopedEdits) => ({ kind: "load" as const, edits })
  const other = { kind: "targets" as const, targets: [{ ...target, sourceHash: "other tab", originalSourceClassTokens: [] }] }
  const back = { kind: "targets" as const, targets: [{ ...target, originalSourceClassTokens: [] }] }
  const only = (state: typeof initialTweakState) => {
    const rows = Object.values(state.edits.desktop)
    expect(rows).toHaveLength(1)
    return rows[0].mb
  }

  const waiting = (first === "load" ? [load(edits), other] : [other, load(edits)]).reduce(reducer, initialTweakState)
  expect(only(waiting)).toMatchObject({ remove: true, disabledReason: expect.stringContaining("cannot be matched") })
  // The draft as the browser keeps it, read once more while the block still differs.
  const again = [other, load(waiting.edits)].reduce(reducer, initialTweakState)
  for (const state of [waiting, again]) {
    const row = only(reducer(state, back))
    expect(row).toMatchObject({ remove: true, expected: added })
    expect(row?.disabledReason).toBeUndefined()
  }
})
