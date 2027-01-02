/**
 * Pure state layer for the contextual visual tweak editor (ADR-0030 +
 * 2026-07-06 perf addendum). Kept out of the provider's `.tsx` so the reducer,
 * its types, and helpers can be exported and unit-tested without dragging in a
 * component export (which would break the provider file's Fast Refresh).
 */

import type {
  ToolbarSpacingAxis as SideAxis,
  ToolbarStatus,
} from "./block-tweak-toolbar-types"
import { SITE_CORNER, type BorderAxis, type ColourAxis, type CornerAxis, type LineAxis, type PictureAxis, type RichTextAxis, type TextAxis, type ThemeAxis } from "@/lib/blocks/visual-tweak/map-target"
export type ToolbarSpacingAxis = ThemeAxis | SideAxis | CornerAxis | typeof SITE_CORNER | BorderAxis | TextAxis | RichTextAxis | ColourAxis | LineAxis | PictureAxis
import {
  emitScopedSpacingUtility,
  operationGroup,
  findExpectedSpacingUtility,
  isLook,
  isCorner,
  isText,
  scopedSpacingSuffix,
} from "@/lib/blocks/visual-tweak/spacing-operation"
import { SPACING_SCOPES } from "@/lib/blocks/visual-tweak/responsive-spacing"
import { signedSpacingSuffixToRem } from "@/lib/blocks/visual-tweak/scale"
import {
  canonicalSampleValue,
  retainSampleText,
  type SampleField,
  type SampleSelection,
  type SampleValues,
} from "./sim-sample-state"
import type {
  ClassTweakDiff,
  TweakScope,
} from "@/lib/blocks/visual-tweak/class-operations"

export type PendingTweakTarget = {
  loc: string
  sourcePath?: string
  tag: string
  sourceHash: string
  sourceClassTokens: string[]
  originalSourceClassTokens?: string[]
  stringClassCounts?: number[]
  conditionalClassTokens?: string[]
  component?: "link" | "part"
  background?: "can" | "holder" | "picture"
  editable: boolean
  templateWide: boolean
  label: string
  path: string
}

/** One accumulated axis edit: the on-token suffix to persist + its rem for the
 *  optimistic inline preview / display. For the two text axes `valueRem` is the
 *  number itself: px for a font size, a ratio without a unit for a line height.
 *  For a colour the suffix is its name, and `valueRem` is 0. */
export interface AxisEdit {
  suffix: string
  valueRem: number
  baselineValueRem?: number
  baselineValues?: Partial<Record<ToolbarSpacingAxis, number>>
  sourceValues?: Partial<Record<ToolbarSpacingAxis, number>>
  /** Margin axes that were "auto" when this edit was made. Their baseline is
   *  not a number, so a typed number is never "the same as" it. */
  autoMargins?: readonly ToolbarSpacingAxis[]
  /** The same for the original source (before any saved change): a saved
   *  number can sit over an original "auto". */
  sourceAutoMargins?: readonly ToolbarSpacingAxis[]
  target: PendingTweakTarget
  remove?: boolean
  expected?: string
  /** `expected` is proven: the exact class that a pick read in the source, or that a Save wrote there. */
  paired?: true
  disabledReason?: string
  admissionKey?: string
}

/** Exact responsive scope chosen by the operator. */
export type Viewport = TweakScope

/** Unsaved edits for a single viewport, keyed by element path then axis. */
export type PendingEdits = Record<
  string,
  Partial<Record<ToolbarSpacingAxis, AxisEdit>>
>

/** The whole batch, nested by exact responsive scope before loc and axis. */
export type ScopedEdits = Record<Viewport, PendingEdits>

export function spacingEdits(edits: ScopedEdits): {
  scope: Viewport; path: string; axis: ToolbarSpacingAxis; edit: AxisEdit
}[] {
  return scopes.flatMap(scope =>
    Object.entries(edits[scope]).flatMap(([path, axes]) =>
      Object.entries(axes).flatMap(([axis, edit]) => edit
        ? [{ scope, path, axis: axis as ToolbarSpacingAxis, edit }]
        : [])
    )
  )
}

export interface PendingEditFailure {
  scope: Viewport
  path: string
  axis: ToolbarSpacingAxis
  suffix: string
  reason: string
}

export function pendingEditId(
  scope: Viewport,
  path: string,
  axis: ToolbarSpacingAxis
): string {
  return JSON.stringify([scope, path, axis])
}

/** An empty batch — a `PendingEdits` per viewport. */
export function emptyScopedEdits(): ScopedEdits {
  return { desktop: {}, mobile: {}, tablet: {} }
}

import {
  shiftTypographyValue,
  type TypographyPreviewEdits,
  type TypographyStep,
} from "@/lib/blocks/visual-tweak/typography"

/** `notNumber`: a baseline without a class whose value is not a known number:
 *  an "auto" margin, or a value nobody measured (a restored draft). A typed
 *  number is never "the same as" it.
 *  `removes`: the exact class of the source that a pick takes away. */
type AppearanceValue = { suffix: string | null; valueRem: number; notNumber?: true; removes?: string }
export type AppearanceValues = Record<
  Viewport,
  Record<string, Partial<Record<ToolbarSpacingAxis, AppearanceValue>>>
>
export type HistoryEntry = {
  typography: TypographyPreviewEdits
  appearance: AppearanceValues
  samples: Record<string, SampleValues>
  sampleExpected: Record<string, SampleValues>
  preset: string
  selection: SampleSelection
}
export interface State extends HistoryEntry {
  sampleDefaults: Record<string, SampleValues>
  sampleStorageScope: string | null
  edits: ScopedEdits
  initialAppearance: AppearanceValues
  savedAppearance: AppearanceValues
  /** Tokens owned by this session's successful Save diffs, never history. */
  removalEvidence: AppearanceValues
  targets: Record<string, PendingTweakTarget>
  past: HistoryEntry[]
  future: HistoryEntry[]
  group: string | null
  reapplyNonce: number
  resetNonce: number
  saving: boolean
  status: ToolbarStatus | null
  failures: Record<string, PendingEditFailure>
  /** One successful writer transition; traversal identity is valid only here. */
  refreshHash: {
    beforeHash: string
    afterHash: string
    restoredTargets?: PendingTweakTarget[]
  } | null
  targetSnapshot: PendingTweakTarget[]
  admissionReasons: Record<string, string>
}
export type EditRow = { path: string; axis: ToolbarSpacingAxis; edit: AxisEdit }
export type Action =
  | ({ kind: "typography" } & TypographyStep)
  | {
      kind: "set"
      scope: Viewport
      path: string
      axis: ToolbarSpacingAxis
      edit: AxisEdit
    }
  | {
      kind: "setMany"
      scope: Viewport
      path: string
      axes: readonly ToolbarSpacingAxis[]
      edit: AxisEdit
    }
  /** Several tags in one step. */
  | { kind: "setMany"; scope: Viewport; rows: readonly EditRow[] }
  | { kind: "load"; edits: ScopedEdits }
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "saving"; value: boolean }
  /** `after`: only while this is still the message. */
  | { kind: "status"; status: ToolbarStatus | null; after?: ToolbarStatus }
  | { kind: "clearReapplyWarning" }
  | {
      kind: "reconcileSave"
      sourceHash?: string
      targets?: PendingTweakTarget[]
      diffs?: ClassTweakDiff[]
      rows: Array<{
        scope: Viewport
        path: string
        axis: ToolbarSpacingAxis
        suffix: string
        sourceHash: string
        stablePath?: string
        status: "applied" | "skipped"
        reason?: string
      }>
    }
  | { kind: "clearEdits" }
  | {
      kind: "sample"
      path: string
      value: string
      selection: SampleSelection
      group?: string
      field?: SampleField
    }
  | { kind: "sampleRestore"; field: SampleField; value: string }
  | {
      kind: "samplesSaved"
      values: Record<string, SampleValues>
      scope?: string
      preserveNewer?: boolean
      /** An Undo: the words typed since it began stay. */
      keepDraft?: boolean
      written?: Record<string, string[]>
    }
  | {
      kind: "samplePresets"
      scope: string
      defaults: Record<string, SampleValues>
      stored: Record<string, SampleValues>
      expected?: Record<string, SampleValues>
      fields?: SampleField[]
    }
  | { kind: "sampleSelection"; selection: SampleSelection }
  | { kind: "closeGroup" }
  | { kind: "preset"; key: string }
  | { kind: "targets"; targets: PendingTweakTarget[] }
  | { kind: "sourceRestored"; targets: PendingTweakTarget[]; beforeHash?: string; afterHash?: string }

export const initialTweakState: State = {
  typography: {},
  edits: emptyScopedEdits(),
  appearance: emptyScopedEdits(),
  initialAppearance: emptyScopedEdits(),
  savedAppearance: emptyScopedEdits(),
  removalEvidence: emptyScopedEdits(),
  targets: {},
  samples: { default: {} },
  sampleDefaults: {},
  sampleExpected: {},
  sampleStorageScope: null,
  preset: "default",
  selection: null,
  past: [],
  future: [],
  group: null,
  reapplyNonce: 0,
  resetNonce: 0,
  saving: false,
  status: null,
  failures: {},
  refreshHash: null,
  targetSnapshot: [],
  admissionReasons: {},
}
const scopes = SPACING_SCOPES
function snapshot(state: State): HistoryEntry {
  return {
    typography: state.typography,
    appearance: state.appearance,
    samples: state.samples,
    sampleExpected: state.sampleExpected,
    preset: state.preset,
    selection: state.selection,
  }
}
/** The step in which the owner made a change of the draft. Undefined when the history does not know it, as after a reload. */
export function stepOf(state: State, scope: Viewport, key: string, axis: ToolbarSpacingAxis): number | undefined {
  const values = [...state.past, state].map(({ appearance }) => appearance[scope][key]?.[axis])
  return values.indexOf(values.at(-1)) || undefined
}
function remember(state: State): Pick<State, "past" | "future" | "group"> {
  return {
    past: [...state.past, snapshot(state)].slice(-100),
    future: [],
    group: null,
  }
}
function put(
  values: AppearanceValues,
  scope: Viewport,
  loc: string,
  axis: ToolbarSpacingAxis,
  value: AppearanceValue
): AppearanceValues {
  return {
    ...values,
    [scope]: {
      ...values[scope],
      [loc]: { ...values[scope][loc], [axis]: value },
    },
  }
}
function overlay(
  base: AppearanceValues,
  values: AppearanceValues
): AppearanceValues {
  const next = { ...base }
  for (const scope of scopes) {
    next[scope] = { ...base[scope] }
    for (const [loc, axes] of Object.entries(values[scope]))
      next[scope][loc] = { ...base[scope][loc], ...axes }
  }
  return next
}
/** The class that a Save added: it is in the source now, and the server's receipts on disk show
 *  that it was not there before the first Save. A reload keeps this proof; the state does not. */
function addedBySave(target: PendingTweakTarget, axis: ToolbarSpacingAxis, scope: Viewport): string | null {
  const before = target.originalSourceClassTokens
  return before && findExpectedSpacingUtility(before, axis, scope) === null
    ? findExpectedSpacingUtility(target.sourceClassTokens, axis, scope) : null
}
/** A draft that was just read can hold a removal that nothing proves. It goes, and the rest can still be saved.
 *  A row that waits for its source (`admissionKey`) stays until that source is back or the owner discards it. */
function dropUnproven(state: State): State {
  // After an edit it is no longer just read; with a source on its way it only waits.
  if (state.past.length || state.future.length || state.refreshHash) return state
  let appearance = state.appearance
  for (const { scope, axis, edit } of spacingEdits(state.edits)) {
    const key = edit.admissionKey ?? edit.target.sourcePath ?? edit.target.loc
    const saved = state.savedAppearance[scope][key]?.[axis]
    if (edit.remove && edit.disabledReason && !edit.admissionKey && saved) appearance = put(appearance, scope, key, axis, saved)
  }
  return appearance === state.appearance ? state : finish({ ...state, appearance })
}
function pending(state: State): ScopedEdits {
  const edits = emptyScopedEdits()
  for (const scope of scopes)
    for (const [loc, axes] of Object.entries(state.appearance[scope])) {
      const target = state.targets[loc]
      if (!target || (!target.sourceHash && !state.admissionReasons[loc]))
        continue
      for (const [axis, value] of Object.entries(axes) as [
        ToolbarSpacingAxis,
        AppearanceValue,
      ][]) {
        const saved = state.savedAppearance[scope][loc]?.[axis]
        const actual = findExpectedSpacingUtility(
          target.sourceClassTokens,
          axis,
          scope
        )
        if (
          value.suffix === null &&
          actual === null &&
          !state.admissionReasons[loc]
        )
          continue
        if (value.suffix === saved?.suffix) continue
        const savedToken =
          saved?.suffix === null || saved?.suffix === undefined
            ? null
            : emitScopedSpacingUtility(axis, saved.suffix, scope)
        const evidence = state.removalEvidence[scope][loc]?.[axis]
        // The class that the last Save wrote comes before the class that an older pick read.
        const known = evidence?.suffix ?? value.removes
        const proof = known ?? (evidence ? null : addedBySave(target, axis, scope))
        const expected = value.suffix === null ? (proof ?? null) : savedToken
        const disabledReason =
          state.admissionReasons[loc] ??
          (state.refreshHash &&
          target.sourceHash !== state.refreshHash.afterHash
            ? "Waiting for the saved source revision before replaying history."
            : value.suffix === null && (!proof || proof !== savedToken)
              ? "The successful Save did not return matching diff evidence for removing this token."
              : actual !== expected
                ? "The saved spacing token changed outside this editing session. This history change cannot be saved."
                : undefined)
        const rowKey = state.admissionReasons[loc] ? loc : target.loc
        edits[scope][rowKey] ??= {}
        edits[scope][rowKey][axis] = {
          suffix: value.suffix ?? "",
          valueRem: value.valueRem,
          target,
          ...(value.suffix === null
            ? { remove: true, ...(expected ? { expected } : {}), ...(known ? { paired: true as const } : {}) }
            : {}),
          ...(disabledReason ? { disabledReason } : {}),
          ...(state.admissionReasons[loc] ? { admissionKey: loc } : {}),
        }
      }
    }
  return edits
}
function finish(state: State): State {
  return { ...state, edits: pending(state) }
}
function establish(
  state: State,
  scope: Viewport,
  loc: string,
  axis: ToolbarSpacingAxis,
  edit: AxisEdit
): State {
  let next = { ...state, targets: { ...state.targets, [loc]: edit.target } }
  if (state.initialAppearance[scope][loc]?.[axis] === undefined) {
    // An edit can arrive from the retiring canvas. Use the verified restored
    // bytes for its baseline, and keep the old target pending acknowledgement.
    const transition = state.refreshHash
    const restored = transition?.beforeHash === edit.target.sourceHash && edit.target.sourcePath
      ? transition?.restoredTargets?.filter((target) =>
          target.sourceHash === transition.afterHash &&
          target.sourcePath === edit.target.sourcePath &&
          target.tag === edit.target.tag && target.editable)
      : undefined
    const baseline = restored?.length === 1 ? restored[0] : edit.target
    const token = findExpectedSpacingUtility(baseline.sourceClassTokens, axis, scope)
    const frameToken = findExpectedSpacingUtility(edit.target.sourceClassTokens, axis, scope)
    const measured = token === frameToken ? edit.baselineValues?.[axis] ?? edit.baselineValueRem : undefined
    const suffix = token === null ? null : scopedSpacingSuffix(token, axis, scope)
    const value: AppearanceValue = {
      suffix,
      valueRem: measured ?? (suffix === null ? 0 : isText(axis) ? Number(suffix) : (signedSpacingSuffixToRem(suffix) ?? 0)),
      ...(suffix === null && (measured === undefined || edit.autoMargins?.includes(axis)) ? { notNumber: true as const } : {}),
    }
    const originalToken = baseline.originalSourceClassTokens
      ? findExpectedSpacingUtility(baseline.originalSourceClassTokens, axis, scope) : token
    const originalSuffix = originalToken === null ? null : scopedSpacingSuffix(originalToken, axis, scope)
    const original: AppearanceValue = baseline.originalSourceClassTokens && edit.sourceValues?.[axis] !== undefined
      ? {
          suffix: originalSuffix,
          valueRem: edit.sourceValues[axis]!,
          ...(originalSuffix === null && edit.sourceAutoMargins?.includes(axis) ? { notNumber: true as const } : {}),
        }
      : value
    next = {
      ...next,
      ...(original !== value && token && token !== originalToken
        ? { removalEvidence: put(state.removalEvidence, scope, loc, axis, { suffix: token, valueRem: 0 }) } : {}),
      initialAppearance: put(state.initialAppearance, scope, loc, axis, original),
      savedAppearance: put(state.savedAppearance, scope, loc, axis, value),
      appearance: put(state.appearance, scope, loc, axis, value),
    }
  }
  return next
}
const ADMISSION_REASON =
  "This saved draft cannot be matched to the current source. Discard it or restore its source revision."
function appearanceMaps(state: State): AppearanceValues[] {
  return [
    state.appearance,
    state.initialAppearance,
    state.savedAppearance,
    ...state.past.map((entry) => entry.appearance),
    ...state.future.map((entry) => entry.appearance),
  ]
}
function canRename(state: State, from: string, to: string): boolean {
  if (from === to) return true
  return appearanceMaps(state).every((values) =>
    scopes.every((scope) =>
      Object.entries(values[scope][from] ?? {}).every(([axis, value]) => {
        const destination = values[scope][to]?.[axis as ToolbarSpacingAxis]
        return (
          !destination ||
          (destination.suffix === value?.suffix &&
            destination.valueRem === value?.valueRem)
        )
      })
    )
  )
}
function renameValues(
  values: AppearanceValues,
  from: string,
  to: string
): AppearanceValues {
  if (from === to) return values
  const next = { ...values }
  for (const scope of scopes) {
    if (!values[scope][from]) continue
    next[scope] = {
      ...values[scope],
      [to]: { ...values[scope][to], ...values[scope][from] },
    }
    delete next[scope][from]
  }
  return next
}
function renameIntent(state: State, from: string, to: string): State {
  if (from === to) return state
  return {
    ...state,
    appearance: renameValues(state.appearance, from, to),
    initialAppearance: renameValues(state.initialAppearance, from, to),
    savedAppearance: renameValues(state.savedAppearance, from, to),
    removalEvidence: renameValues(state.removalEvidence, from, to),
    past: state.past.map((entry) => ({
      ...entry,
      appearance: renameValues(entry.appearance, from, to),
    })),
    future: state.future.map((entry) => ({
      ...entry,
      appearance: renameValues(entry.appearance, from, to),
    })),
  }
}
/** Exact revision evidence, or a single writer-proven class-only transition. */
function admitTargets(
  state: State,
  snapshot: PendingTweakTarget[],
  loading = false
): State {
  let next = state
  const revision =
    snapshot.length &&
    snapshot.every((target) => target.sourceHash === snapshot[0].sourceHash)
      ? snapshot[0].sourceHash
      : null
  const transition =
    !loading && revision === state.refreshHash?.afterHash
      ? state.refreshHash
      : null
  const reasons = { ...state.admissionReasons }
  const fresh = new Map<string, PendingTweakTarget[]>()
  for (const target of snapshot) {
    const key = target.sourcePath ?? target.loc
    fresh.set(key, [...(fresh.get(key) ?? []), target])
  }
  const targets: Record<string, PendingTweakTarget> = {}
  for (const [key, candidates] of fresh)
    if (candidates.length === 1) targets[key] = candidates[0]
  const keys = new Set(
    appearanceMaps(state).flatMap((values) =>
      scopes.flatMap((scope) => Object.keys(values[scope]))
    )
  )
  for (const key of keys) {
    const original = state.targets[key]
    if (!original) continue
    const eligible = snapshot.filter(
      (target) =>
        original.editable &&
        target.editable &&
        target.tag === original.tag &&
        !!target.sourceHash
    )
    const exact = eligible.filter(
      (target) =>
        !!original.sourceHash &&
        target.loc === original.loc &&
        target.sourceHash === original.sourceHash
    )
    const candidates = exact.length
      ? exact
      : eligible.filter(
          (target) =>
            transition &&
            original.sourceHash === transition.beforeHash &&
            target.sourceHash === transition.afterHash &&
            !!original.sourcePath &&
            target.sourcePath === original.sourcePath
        )
    const match = candidates.length === 1 ? candidates[0] : undefined
    const destination = match && (match.sourcePath ?? match.loc)
    if (
      match &&
      destination &&
      fresh.get(destination)?.length === 1 &&
      canRename(next, key, destination)
    ) {
      next = renameIntent(next, key, destination)
      targets[destination] = {
        ...match,
        label: original.label,
        path: original.path,
      }
      delete reasons[key]
    } else {
      const unresolved = key.startsWith("unresolved:")
        ? key
        : `unresolved:${key}`
      next = renameIntent(next, key, unresolved)
      targets[unresolved] = original
      delete reasons[key]
      reasons[unresolved] = ADMISSION_REASON
    }
  }
  return {
    ...next,
    targets,
    targetSnapshot: snapshot,
    admissionReasons: reasons,
    // A snapshot of the before revision can precede HMR. The first after
    // snapshot consumes the authority; any unrelated revision invalidates it.
    refreshHash:
      !loading && revision === state.refreshHash?.beforeHash
        ? state.refreshHash
        : null,
  }
}

export function reducer(state: State, action: Action): State {
  switch (action.kind) {
    case "samplePresets": {
      const sameScope = state.sampleStorageScope === action.scope
      const isEdit = (path: string, value: string, before: string | undefined) => {
        if (before === undefined) return true
        const field = action.fields?.find((field) => field.path === path)
        return field
          ? canonicalSampleValue(field, retainSampleText(field, value)) !== canonicalSampleValue(field, before)
          : value !== before
      }
      // Snapshots contain rendered defaults too. Only intent survives a source
      // refresh; all untouched values follow the new definition, even in Undo.
      const rebase = (samples: Record<string, SampleValues>) => Object.fromEntries(
        Object.entries(action.defaults).map(([key, defaults]) => [key, {
          ...defaults,
          ...Object.fromEntries(Object.entries(samples[key] ?? {}).filter(
            ([path, value]) => isEdit(path, value, state.sampleDefaults[key]?.[path])
          )),
        }])
      )
      const samples = sameScope ? rebase(state.samples) : Object.fromEntries(
        Object.entries(action.defaults).map(([key, defaults]) => [key, {
          ...defaults,
          ...action.stored[key],
        }])
      )
      return {
        ...state,
        sampleDefaults: action.defaults,
        sampleStorageScope: action.scope,
        samples,
        sampleExpected: sameScope ? state.sampleExpected : action.expected ?? {},
        // History keeps look edits, but text intent belongs only to its language.
        past: state.past.map((entry) => sameScope
          ? { ...entry, samples: rebase(entry.samples) }
          : { ...entry, samples, sampleExpected: action.expected ?? {}, selection: null }),
        future: state.future.map((entry) => sameScope
          ? { ...entry, samples: rebase(entry.samples) }
          : { ...entry, samples, sampleExpected: action.expected ?? {}, selection: null }),
        ...(!sameScope ? { selection: null, group: null } : {}),
        reapplyNonce: state.reapplyNonce + 1,
      }
    }
    case "samplesSaved": {
      if (action.scope && action.scope !== state.sampleStorageScope)
        return state
      // A receipt may arrive after HMR updated other fields. A successful
      // write acknowledges only its submitted fields, never that older snapshot.
      const defaults = Object.fromEntries(Object.entries(action.values).map(([preset, values]) => [preset,
        action.written ? {
          ...state.sampleDefaults[preset],
          ...Object.fromEntries((action.written[preset] ?? []).map((path) => [path, values[path]])),
        } : values,
      ]))
      const drafts = !action.keepDraft ? {} : Object.fromEntries(Object.keys(defaults).map((preset) => [preset,
        Object.fromEntries(Object.entries(state.samples[preset] ?? {}).filter(([path, value]) => value !== state.sampleDefaults[preset]?.[path])),
      ]))
      const samples = action.preserveNewer
        ? Object.fromEntries(Object.entries(defaults).map(([preset, values]) => [preset, {
            ...values,
            ...Object.fromEntries(Object.entries(state.samples[preset] ?? {}).filter(([path, value]) =>
              value !== values[path] && (!action.written || action.written[preset]?.includes(path) || value !== state.sampleDefaults[preset]?.[path])
            )),
          }]))
        : { ...defaults, ...Object.fromEntries(Object.entries(drafts).map(([preset, words]) => [preset, { ...defaults[preset], ...words }])) }
      return {
        ...state,
        samples,
        sampleDefaults: defaults,
        sampleExpected: action.preserveNewer ? Object.fromEntries(
          Object.entries(state.sampleExpected).map(([preset, expected]) => [preset,
            Object.fromEntries(Object.entries(expected).map(([path, before]) => [path,
              !action.written || action.written[preset]?.includes(path) ? defaults[preset]?.[path] ?? before : before,
            ])),
          ])
        ) : Object.fromEntries(Object.entries(drafts).map(([preset, words]) => [preset, Object.fromEntries(Object.keys(words).map((path) => [path, defaults[preset]?.[path] ?? ""]))])),
        past: [],
        future: [],
        group: null,
        selection: null,
        reapplyNonce: state.reapplyNonce + 1,
      }
    }
    case "sampleSelection":
      return { ...state, selection: action.selection }
    case "closeGroup":
      return { ...state, group: null }
    case "typography": {
      const previous = state.typography[action.role]?.[action.property]
      const current = previous?.after ?? action.initialValue
      const shifted = shiftTypographyValue({
        property: action.property,
        value: current,
        delta: action.delta,
        rootFontSizePx: action.rootFontSizePx,
        computedLetterSpacing: action.computedLetterSpacing,
        fontSizePx: action.fontSizePx,
      })
      if (!shifted.ok || shifted.value === current) return state
      const before = previous?.before ?? action.initialValue
      const roleEdits = { ...state.typography[action.role] }
      if (shifted.value === before) delete roleEdits[action.property]
      else roleEdits[action.property] = { before, after: shifted.value }
      const typography = { ...state.typography }
      if (Object.keys(roleEdits).length) typography[action.role] = roleEdits
      else delete typography[action.role]
      return {
        ...state,
        ...remember(state),
        typography,
        reapplyNonce: state.reapplyNonce + 1,
      }
    }
    case "sampleRestore": {
      const { field, value } = action
      // An edit may cross several typing groups. Repair their empty snapshots,
      // then remove semantic duplicates so the refused edit costs no Undo click.
      const restore = (entry: HistoryEntry): HistoryEntry => {
        const values = entry.samples[state.preset] ?? {}
        const current = values[field.path]
        if (current === undefined) return entry
        const retained = retainSampleText(field, current, value)
        if (retained === current) return entry
        return {
          ...entry,
          samples: {
            ...entry.samples,
            [state.preset]: { ...values, [field.path]: retained },
          },
        }
      }
      const key = (entry: HistoryEntry) => JSON.stringify({
        typography: entry.typography,
        appearance: entry.appearance,
        preset: entry.preset,
        samples: Object.keys({ ...state.sampleDefaults, ...entry.samples })
          .sort()
          .map((preset) => [preset,
            Object.entries({ ...state.sampleDefaults[preset], ...entry.samples[preset] })
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([path, text]) => {
                const baseline = state.sampleDefaults[preset]?.[path]
                const shown = path === field.path ? canonicalSampleValue(field, text) : text
                const saved = path === field.path && baseline !== undefined ? canonicalSampleValue(field, baseline) : baseline
                // Equal text with a different edit base is different intent.
                return [path, shown, shown !== saved ? entry.sampleExpected[preset]?.[path] : null]
              }),
          ]),
      })
      const current = restore(snapshot(state))
      const clean = (entries: HistoryEntry[]) => {
        const result: HistoryEntry[] = []
        for (const entry of entries.map(restore))
          if (!result.length || key(result.at(-1)!) !== key(entry)) result.push(entry)
        if (result.length && key(result.at(-1)!) === key(current)) result.pop()
        return result
      }
      return {
        ...state,
        samples: current.samples,
        past: clean(state.past),
        future: clean(state.future),
        group: null,
      }
    }
    case "sample": {
      const previous = state.samples[state.preset]?.[action.path]
      const canonical =
        action.field && canonicalSampleValue(action.field, action.value)
      if (
        previous === action.value ||
        (canonical !== null &&
          canonical !== undefined &&
          canonical ===
            canonicalSampleValue(
              action.field!,
              previous ??
                state.sampleDefaults[state.preset]?.[action.path] ??
                action.field!.value
            ))
      )
        return { ...state, selection: action.selection }
      const baseline = state.sampleDefaults[state.preset]?.[action.path]
      const expected = { ...state.sampleExpected[state.preset] }
      // Establish provenance only on a real edit from the current baseline.
      // A recovered draft without a base remains unsaveable until Discard.
      const field = action.field
      const wasClean = baseline !== undefined && (field
        ? canonicalSampleValue(field, previous ?? baseline) === canonicalSampleValue(field, baseline)
        : (previous ?? baseline) === baseline)
      if (wasClean) expected[action.path] = baseline
      const group = action.group
        ? `${state.preset}:${action.path}:${action.group}`
        : null
      return {
        ...state,
        ...(group && group === state.group ? {} : remember(state)),
        group,
        sampleExpected: { ...state.sampleExpected, [state.preset]: expected },
        samples: {
          ...state.samples,
          [state.preset]: {
            ...state.samples[state.preset],
            [action.path]: action.value,
          },
        },
        selection: action.selection,
      }
    }
    case "preset":
      return {
        ...state,
        preset: action.key,
        reapplyNonce: state.reapplyNonce + 1,
        samples: {
          ...state.samples,
          [action.key]: state.samples[action.key] ?? {},
        },
        selection: null,
        group: null,
      }
    case "sourceRestored":
      return {
        ...initialTweakState,
        saving: state.saving,
        targetSnapshot: action.targets,
        refreshHash: action.beforeHash && action.afterHash && action.beforeHash !== action.afterHash
          ? { beforeHash: action.beforeHash, afterHash: action.afterHash, restoredTargets: action.targets }
          : null,
        samples: state.samples,
        sampleExpected: state.sampleExpected,
        typography: state.typography,
        sampleDefaults: state.sampleDefaults,
        sampleStorageScope: state.sampleStorageScope,
        resetNonce: state.resetNonce,
        preset: state.preset,
        targets: Object.fromEntries(
          action.targets.map((target) => [
            target.sourcePath ?? target.loc,
            target,
          ])
        ),
        reapplyNonce: state.reapplyNonce + 1,
      }
    case "targets": {
      // HMR can beat its Save receipt. Preserve the original intent until the
      // receipt proves a transition (or saving:false refuses it).
      if (state.saving) return { ...state, targetSnapshot: action.targets }
      const admitted = admitTargets(state, action.targets)
      const targets = admitted.targets
      let saved = admitted.savedAppearance
      for (const scope of scopes)
        for (const [key, axes] of Object.entries(admitted.appearance[scope]))
          for (const [axis, value] of Object.entries(axes) as [
            ToolbarSpacingAxis,
            AppearanceValue,
          ][]) {
            if (
              value.suffix === null &&
              !admitted.admissionReasons[key] &&
              targets[key] &&
              findExpectedSpacingUtility(
                targets[key].sourceClassTokens,
                axis,
                scope
              ) === null
            )
              saved = put(saved, scope, key, axis, value)
          }
      return dropUnproven(finish({
        ...admitted,
        targets,
        savedAppearance: saved,
        reapplyNonce: state.reapplyNonce + 1,
      }))
    }
    case "load": {
      let next = {
        ...initialTweakState,
        samples: state.samples,
        sampleExpected: state.sampleExpected,
        sampleDefaults: state.sampleDefaults,
        sampleStorageScope: state.sampleStorageScope,
        resetNonce: state.resetNonce,
        preset: state.preset,
      }
      for (const { scope, path: loc, axis, edit } of spacingEdits(action.edits)) {
        const key = edit.admissionKey ?? edit.target.sourcePath ?? loc
        next = establish(next, scope, key, axis, edit)
        next.appearance = put(next.appearance, scope, key, axis, {
          suffix: edit.remove ? null : edit.suffix,
          valueRem: edit.valueRem,
          ...(edit.remove && edit.paired && edit.expected ? { removes: edit.expected } : {}),
        })
      }
      const loaded = finish({
        ...admitTargets(next, state.targetSnapshot, true),
        reapplyNonce: state.reapplyNonce + 1,
      })
      // Without a canvas yet, the present source is not known: "targets" decides.
      return state.targetSnapshot.length ? dropUnproven(loaded) : loaded
    }
    case "set":
    case "setMany": {
      let next = state
      const rows = ("rows" in action ? action.rows : (action.kind === "set" ? [action.axis] : action.axes)
        .map((axis) => ({ path: action.path, axis, edit: action.edit }))
      ).map((row) => ({ ...row, key: row.edit.target.sourcePath ?? row.path }))
      for (const { key, axis, edit } of rows)
        next = establish(next, action.scope, key, axis, edit)
      const intended = rows.map(({ key, axis, edit }) => {
        const suffix = edit.remove ? null : edit.suffix
        const saved = next.savedAppearance[action.scope][key]?.[axis]
        const original = next.initialAppearance[action.scope][key]?.[axis]
        // A text number is "no change" only as the same class: `leading-6` at
        // 16px measures 1.5, and is no longer 1.5 once the size changes. The
        // site's corner is a name too: a number of its size is another corner.
        const named = (values: AppearanceValues) => axis === SITE_CORNER || (isCorner(axis) &&
          (rows.some((row) => row.axis === SITE_CORNER) || !!values[action.scope][key]?.[SITE_CORNER]?.suffix))
        const matches = (values: AppearanceValues, value?: AppearanceValue) => value &&
          (value.suffix === suffix ||
            (!edit.remove && !isText(axis) && !isLook(axis) && !named(values) && value.suffix !== "auto" && !value.notNumber && Math.abs(value.valueRem - edit.valueRem) < 0.0001))
        const value = matches(next.savedAppearance, saved) ? saved! : matches(next.initialAppearance, original) ? original! : {
          suffix,
          valueRem: edit.valueRem,
          ...(edit.remove && saved?.suffix ? { removes: emitScopedSpacingUtility(axis, saved.suffix, action.scope) } : {}),
        }
        return { key, axis, value }
      })
      if (intended.every(({ key, axis, value }) => next.appearance[action.scope][key]?.[axis]?.suffix === value.suffix)) {
        return rows.every(({ key, edit: { target: current } }) => {
          const previous = state.targets[key]
          return previous?.sourceHash === current.sourceHash && JSON.stringify(previous.sourceClassTokens) === JSON.stringify(current.sourceClassTokens)
        }) ? state : finish(next)
      }
      const remembered = remember(next)
      let restorePreview = false
      for (const { key, axis, value } of intended) {
        // The canvas measures the widths again. A transparent border measures 0, so a border colour counts too.
        restorePreview ||= (isLook(axis) && axis.includes("border")) || value === next.savedAppearance[action.scope][key]?.[axis] ||
          value === next.initialAppearance[action.scope][key]?.[axis]
        next = { ...next, appearance: put(next.appearance, action.scope, key, axis, value) }
      }
      return finish({
        ...next, ...remembered, status: null, failures: {},
        reapplyNonce: next.reapplyNonce + (restorePreview ? 1 : 0),
      })
    }
    case "undo":
    case "redo": {
      // Save and Undo of the file set the draft anew at their end: a step back taken meanwhile would be lost.
      if (state.saving) return state
      const from = action.kind === "undo" ? state.past : state.future
      if (!from.length) return state
      const entry = from.at(-1)!
      return finish({
        ...state,
        ...entry,
        appearance: overlay(state.initialAppearance, entry.appearance),
        past:
          action.kind === "undo"
            ? from.slice(0, -1)
            : [...state.past, snapshot(state)],
        future:
          action.kind === "redo"
            ? from.slice(0, -1)
            : [...state.future, snapshot(state)],
        group: null,
        reapplyNonce: state.reapplyNonce + 1,
        status: null,
        failures: {},
      })
    }
    case "saving": {
      const next = {
        ...state,
        saving: action.value,
      }

      return state.saving && !action.value && state.targetSnapshot.length
        ? reducer(
            { ...next, refreshHash: null },
            { kind: "targets", targets: state.targetSnapshot }
          )
        : next
    }
    case "status":
      return action.after && state.status !== action.after ? state : { ...state, status: action.status }
    case "clearReapplyWarning":
      return state.status?.source === "reapply"
        ? { ...state, status: null }
        : state
    case "clearEdits": {
      if (
        !scopedEditCount(state.edits) &&
        !Object.keys(state.typography).length &&
        JSON.stringify(state.samples) === JSON.stringify(state.sampleDefaults)
      )
        return { ...state, group: null }
      return finish({
        ...state,
        ...remember(state),
        appearance: state.savedAppearance,
        typography: {},
        samples: Object.fromEntries(
          Object.keys(state.samples).map((key) => [
            key,
            state.sampleDefaults[key] ?? {},
          ])
        ),
        failures: {},
        reapplyNonce: state.reapplyNonce + 1,
        resetNonce: state.resetNonce + 1,
        selection: null,
      })
    }
    case "reconcileSave": {
      let next = { ...state, failures: { ...state.failures }, group: null }
      const freshSnapshot = action.targets?.length
        ? action.targets
        : state.targetSnapshot
      for (const row of action.rows) {
        const key = row.stablePath ?? row.path
        const target = state.targets[key]
        const current = target && state.edits[row.scope][target.loc]?.[row.axis]
        if (
          !current ||
          current.suffix !== row.suffix ||
          (current.target.sourceHash !== row.sourceHash &&
            current.target.sourceHash !== action.sourceHash)
        )
          continue
        const id = pendingEditId(row.scope, row.path, row.axis)
        if (row.status === "skipped")
          next.failures[id] = {
            ...row,
            reason: row.reason ?? "This change could not be saved.",
          }
        else {
          // The returned diff must name the submitted loc/scope/group. Its
          // actual after-token must also agree with the fresh stable target.
          const diffs =
            action.diffs?.filter(
              (diff) =>
                diff.target === row.path &&
                diff.tag === current.target.tag &&
                diff.scope === row.scope &&
                diff.group === operationGroup(row.axis)
            ) ?? []
          const diffToken =
            diffs.length === 1
              ? findExpectedSpacingUtility(
                  diffs[0].after.split(/\s+/).filter(Boolean),
                  row.axis,
                  row.scope
                )
              : null
          const fresh = freshSnapshot.filter(
            (candidate) =>
              (candidate.sourcePath ?? candidate.loc) === key &&
              candidate.tag === current.target.tag &&
              candidate.editable &&
              candidate.sourceHash === action.sourceHash
          )
          const freshToken =
            fresh.length === 1
              ? findExpectedSpacingUtility(
                  fresh[0].sourceClassTokens,
                  row.axis,
                  row.scope
                )
              : null
          const requestedToken = current.remove
            ? null
            : emitScopedSpacingUtility(row.axis, current.suffix, row.scope)
          next.removalEvidence = put(
            next.removalEvidence,
            row.scope,
            key,
            row.axis,
            {
              suffix:
                !current.remove &&
                diffToken === requestedToken &&
                freshToken === diffToken
                  ? diffToken
                  : null,
              valueRem: 0,
            }
          )
          next.savedAppearance = put(
            next.savedAppearance,
            row.scope,
            key,
            row.axis,
            {
              suffix: current.remove ? null : current.suffix,
              valueRem: current.valueRem,
            }
          )
          delete next.failures[id]
        }
      }
      // The picture is a tag of the block now. An older step would ask for a second one, so the steps start anew.
      if (action.rows.some((row) => row.axis === "picture" && row.status === "applied")) {
        const written = (values: AppearanceValues): AppearanceValues => ({ ...values, desktop: Object.fromEntries(Object.entries(values.desktop)
          .map(([loc, axes]) => [loc, Object.fromEntries(Object.entries(axes).filter(([axis]) => axis !== "picture"))])) })
        next = { ...next, appearance: written(next.appearance), savedAppearance: written(next.savedAppearance),
          initialAppearance: written(next.initialAppearance), past: [], future: [] }
      }
      if (
        action.sourceHash &&
        action.rows.some((row) => row.status === "applied") &&
        action.rows.every(
          (row) =>
            !!row.sourceHash && row.sourceHash === action.rows[0].sourceHash
        )
      ) {
        next.refreshHash = {
          beforeHash: action.rows[0].sourceHash,
          afterHash: action.sourceHash,
        }
        next.saving = false
        if (freshSnapshot.length)
          return reducer(next, { kind: "targets", targets: freshSnapshot })
      }
      return finish(next)
    }
  }
}

/** Number of axis edits in one viewport's `PendingEdits`. */
export function pendingEditCount(edits: PendingEdits): number {
  let n = 0
  for (const axes of Object.values(edits)) n += Object.keys(axes).length
  return n
}

/** Total axis edits across every viewport in the batch. */
export function scopedEditCount(edits: ScopedEdits): number {
  return scopes.reduce((count, scope) => count + pendingEditCount(edits[scope]), 0)
}
