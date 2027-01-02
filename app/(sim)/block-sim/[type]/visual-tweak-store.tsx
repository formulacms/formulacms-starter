"use client"

/**
 * Editor-scoped state for the contextual visual tweak editor (ADR-0030 +
 * 2026-07-06 perf addendum). `createContext` + `useReducer` — the repo's own
 * state pattern (see command-palette / confirm-provider), no external store dep.
 *
 * Why a provider and not local component state: a spacing nudge must NOT touch
 * the renderer source (that write is what triggers the dev recompile + iframe
 * Fast-Refresh — the per-press stall). So nudges only accumulate here, in a
 * **client-side batch**, and the durable write happens once, on explicit Save.
 * The provider wraps the editor region and **stays mounted across deselection**,
 * so the batch survives switching between elements (edit A, edit B, Save both =
 * one compile). Only the inspector + the save bar consume this context, so a
 * nudge re-renders just those small components — the workbench, source panes and
 * AI form (stable children) never re-render. The live preview is driven
 * imperatively (postMessage → inline style on one iframe node), not from here, so
 * it costs zero React render.
 */

import {
  createContext,
  useLayoutEffect,
  useContext,
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useConvex } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel } from "@/components/ui/alert-dialog"
import {
  readSampleSourceAction,
  applySpacingBatchAction,
  undoSpacingBatchAction,
} from "./read-renderer-source"
import { captureBlockThumbnail } from "./actions"
import type { SampleValueEdit } from "@/lib/blocks/authoring/sample-values"
import { appearanceError, saveErrorCode, spacingBatchEditId, type SpacingBatchEdit } from "./spacing-batch"
import {
  emptyScopedEdits,
  initialTweakState,
  spacingEdits,
  reducer,
  stepOf,
  scopedEditCount,
  type Action,
  type AxisEdit,
  type EditRow,
  type PendingEdits,
  type PendingTweakTarget,
  type PendingEditFailure,
  type ScopedEdits,
  type State,
  type Viewport,
} from "./visual-tweak-reducer"
import type { BackgroundBatch } from "@/lib/blocks/visual-tweak/background-picture"
import { paintPicture } from "./picture-rows"
import type { BlockPreviewView } from "./block-preview-frame"
import {
  BLOCK_APPLIED_EVENT,
  BLOCK_TARGET_CLEAR_REQUEST_EVENT,
  BLOCK_HIGHLIGHT_EVENT,
  BLOCK_LAYER_READY_EVENT,
  BLOCK_SAMPLES_APPLIED_EVENT,
  BLOCK_REAPPLY_EVENT,
  BLOCK_REAPPLY_RESULT_EVENT,
} from "./block-preview"
import type {
  ToolbarStatus,
} from "./block-tweak-toolbar-types"
import type { ToolbarSpacingAxis } from "./visual-tweak-reducer"
import { SITE_CORNER } from "@/lib/blocks/visual-tweak/map-target"
import type { SiteColour } from "@/lib/blocks/authoring/style-values"
import { paintColours, type PushedOut } from "./colour-rows"
import type {
  TypographyPreviewEdits,
  TypographyStep,
  TypographyTokenValues,
} from "@/lib/blocks/visual-tweak/typography"
import { SNAPSHOT_STALE_EVENT, SNAPSHOT_UPDATED_EVENT, type SnapshotUpdatedDetail } from "@/components/admin/blocks/block-sim-events"
import type {
  ClassTweakDiff,
  TweakScope,
} from "@/lib/blocks/visual-tweak/class-operations"
import {
  emitScopedSpacingUtility,
  operationGroup,
  cornerProperties,
  isLook,
  isCorner,
  findExpectedSpacingUtility,
} from "@/lib/blocks/visual-tweak/spacing-operation"

import {
  currentSimBridge,
  SIM_FRAME_CONNECTED,
  historyIntent,
  type SimFrameBridge,
  type SimFrameInput,
} from "./sim-frame-bridge"
import { elementsOf } from "./part-element"
import { judge, shownWith, togetherWith, type SavedChange } from "./visible-change"
import {
  validSampleValue,
  canonicalSampleValue,
  sampleFields,
  readSampleStorage,
  readSampleStorageExpected,
  retainSampleText,
  writeSampleStorage,
  sampleStorageKey,
  sampleStorageKeys,
  type SampleField,
  type SampleValues,
} from "./sim-sample-state"
import { createSampleBlock } from "@/lib/blocks/sample"
import { buildSamplePresets, SAMPLE_PRESETS } from "./sim-sample-presets"
import { isEmptyLook, type EmptyLook } from "@/lib/blocks/empty-looks"
import type {
  PreviewInlineFormat,
  PreviewInlineTextState,
} from "@/components/admin/preview-inline-editor"

// During Undo the inspector renders before the previous preview is cleared.
export const cornerBaselines = new WeakMap<HTMLElement, Map<string, string>>()

type SavedCheckpoint = {
  id: string
  diffs: ClassTweakDiff[]
  sampleDefaults?: Record<string, SampleValues>
  sampleScope?: string
}
function isSavedCheckpoint(value: unknown): value is SavedCheckpoint {
  if (!value || typeof value !== "object") return false
  const receipt = value as Partial<SavedCheckpoint>
  return typeof receipt.id === "string" && Array.isArray(receipt.diffs) &&
    (receipt.sampleScope === undefined || typeof receipt.sampleScope === "string") &&
    (receipt.sampleDefaults === undefined ||
      (receipt.sampleDefaults !== null && typeof receipt.sampleDefaults === "object" && !Array.isArray(receipt.sampleDefaults) &&
        Object.values(receipt.sampleDefaults).every((sample) => sample !== null && typeof sample === "object" && !Array.isArray(sample) && Object.values(sample).every((value) => typeof value === "string"))))
}

type RecoveryOpening = { path: string; entry?: string; checked: Set<string>; prompted: boolean; sample?: { type: string; locale: string } }
type RecoveryWindow = Window & {
  __formulacmsBlockOpening?: RecoveryOpening
  navigation?: { currentEntry?: { key: string } }
}
/** The browser opening owns this check, not a provider or frame mount. */
function recoveryOpening(): RecoveryOpening {
  const browser = window as RecoveryWindow
  const path = browser.location.pathname
  const entry = browser.navigation?.currentEntry?.key
  const current = browser.__formulacmsBlockOpening
  if (current?.path === path && current.entry === entry) return current
  return browser.__formulacmsBlockOpening = { path, entry, checked: new Set(), prompted: false }
}

/** sessionStorage key for a block's unsaved batch — scoped per block type so
 *  two sim tabs on different blocks don't clobber each other. */
function batchStorageKey(type: string): string {
  return `nextcms:vt-batch:${type}`
}

/** The stored example text of one language, for each preset, also a retired one. */
function sampleDraftKeys(storage: Storage, type: string, locale: string): string[] {
  return sampleStorageKeys(storage, type).filter((key) => key.split(":")[5] === encodeURIComponent(locale))
}

function hasStoredSampleDraft(storage: Storage, type: string, fields: SampleField[], locale: string): boolean {
  return sampleDraftKeys(storage, type, locale).some((key) => {
    const parts = key.split(":")
    if (parts.length !== 7) return false
    try {
      const defaults: Record<string, SampleValues> = buildSamplePresets(type, fields, locale)
      const preset = decodeURIComponent(parts[6]!)
      if (!Object.hasOwn(defaults, preset)) return false
      const baseline = defaults[preset]!
      return Object.entries(readSampleStorage(storage, key, fields)).some(([path, value]) => {
        const field = fields.find((field) => field.path === path)
        return field && baseline[path] !== undefined && canonicalSampleValue(field, value) !== canonicalSampleValue(field, baseline[path])
      })
    } catch {
      return false
    }
  })
}

/** The one example text of this opening: French on a French site, else English,
 *  the two that the canvas draws and Save writes. Unsaved words that stand only
 *  in the other language are shown first, so that Keep and Discard have a subject. */
export function openingSampleLocale(type: string, defaultLocale: string): string {
  const opening = recoveryOpening()
  // A link to another block renders before the address changes, so name the block too.
  if (opening.sample?.type === type) return opening.sample.locale
  const [main, other] = /^fr\b/i.test(defaultLocale) ? ["fr", "en"] : ["en", "fr"]
  let locale = main
  try {
    const drafted = (language: string) => hasStoredSampleDraft(window.localStorage, type,
      sampleFields(createSampleBlock(type as Parameters<typeof createSampleBlock>[0], { locale: language })), language)
    if (!drafted(main) && drafted(other)) locale = other
  } catch { /* Without browser storage there is no draft to show. */ }
  opening.sample = { type, locale }
  return locale
}

/** Flatten the keyed batch to the wire shape the reconcile channel forwards into
 *  the iframe (one entry per element+axis edit). */
function flattenEdits(edits: ScopedEdits): {
  loc: string
  axis: string
  valueRem: number
  scope: TweakScope
  sourceHash: string
  remove?: boolean
  expected?: string
}[] {
  const out: {
    loc: string
    axis: string
    valueRem: number
    scope: TweakScope
    sourceHash: string
    remove?: boolean
    expected?: string
  }[] = []
  for (const { scope, axis, edit } of spacingEdits(edits)) {
    if (!edit.disabledReason && !isLook(axis) && (!(isCorner(axis) || axis === SITE_CORNER) || edit.remove)) out.push({
      loc: edit.target.loc,
      axis,
      valueRem: edit.valueRem,
      scope,
      sourceHash: edit.target.sourceHash,
      ...(edit.remove ? { remove: true, expected: edit.expected } : {}),
    })
  }
  return out
}

/** Read a persisted batch back from sessionStorage, tolerating absent/garbage
 *  values and layouts written before the three ranges were separated. */
function readStoredBatch(type: string): ScopedEdits {
  if (typeof window === "undefined") return emptyScopedEdits()
  try {
    const raw = window.sessionStorage.getItem(batchStorageKey(type))
    if (!raw) return emptyScopedEdits()
    const parsed = JSON.parse(raw)
    const scopes = Object.keys(emptyScopedEdits())
    if (
      parsed && typeof parsed === "object" &&
      Object.keys(parsed).length === scopes.length &&
      scopes.every((scope) => parsed[scope] && typeof parsed[scope] === "object" && !Array.isArray(parsed[scope]))
    ) return parsed as ScopedEdits
    window.sessionStorage.removeItem(batchStorageKey(type))
    return emptyScopedEdits()
  } catch {
    return emptyScopedEdits()
  }
}

export interface VisualTweakContextValue {
  activeText: ({ field: SampleField } & PreviewInlineTextState) | null
  samples: SampleValues
  preset: string
  mode: "edit" | "preview"
  setMode(mode: "edit" | "preview"): void
  formatSample(command: PreviewInlineFormat): boolean
  edits: PendingEdits
  /** Session previews only: never written by Save or stored with spacing. */
  typography: TypographyPreviewEdits
  typographyTokens: TypographyTokenValues
  stepTypography: (step: TypographyStep) => void
  /** Every tag of the block as it stands in the source. */
  targets: readonly PendingTweakTarget[]
  siteColours: readonly SiteColour[]
  /** The colours of the draft: they have no screen size. */
  colourEdits: PendingEdits
  /** Record several changes, on any number of tags, as one undo step. */
  setRows: (scope: TweakScope, rows: readonly EditRow[]) => void
  saving: boolean
  blockedReason?: string
  status: ToolbarStatus | null
  failures: PendingEditFailure[]
  scope: TweakScope
  savedCheckpoint: { id: string; diffs: ClassTweakDiff[] } | null
  undoSaved: () => void
  /** A change of the last Save that nobody sees in the fresh picture, and the Undo of that change alone. */
  unseen: SavedChange | null
  undoUnseen: () => void
  /** Number of unsaved axis edits across all elements. */
  editCount: number
  /** True while a spacing field holds a typed, valid value that would change
   *  something but has not been committed yet (it commits on blur or Enter).
   *  It only enables Save early, so the mouse-down that blurs the field lands
   *  on an enabled button and the click is delivered. It writes no edit
   *  and no undo step. */
  typedPending: boolean
  /** A spacing field reports whether it holds such a typed value. `key` names
   *  the field, so each one raises and clears only its own signal. */
  setTypedPending: (key: string, pending: boolean) => void
  /** Whether there's a prior batch state to step back to. */
  canUndo: boolean
  /** Whether an undone batch state can be re-applied. */
  canRedo: boolean
  /** Step the batch back one nudge and re-post it to the preview. */
  undo: () => void
  /** Re-apply the last undone nudge and re-post the batch to the preview. */
  redo: () => void
  /** Record (or replace) one axis edit on one element in the batch. */
  setEdit: (path: string, axis: ToolbarSpacingAxis, edit: AxisEdit) => void
  /** Record the same edit on N axes of one element in ONE dispatch, so the
   *  "linked all sides" nudge lands as a single reducer step (one re-render,
   *  one undo unit). */
  setEdits: (
    path: string,
    axes: readonly ToolbarSpacingAxis[],
    edit: AxisEdit
  ) => void
  /** Persist the whole batch in one server write (one recompile). */
  save: () => void
  /** Drop the batch and reload the preview to wipe the inline styles. */
  discard: () => void
  clearStatus: () => void
}

const VisualTweakContext = createContext<VisualTweakContextValue | null>(null)

/** The empty look the sample switch shows, outside the store: none. */
export function useSimEmptyLook(): EmptyLook | undefined {
  const preset = useContext(VisualTweakContext)?.preset
  return isEmptyLook(preset) ? preset : undefined
}

export function useVisualTweak(): VisualTweakContextValue {
  const ctx = useContext(VisualTweakContext)
  if (!ctx) {
    throw new Error("useVisualTweak must be used inside <VisualTweakProvider>")
  }
  return ctx
}

const NO_COLOURS: readonly SiteColour[] = []

/** Where visitors see the block, after "Changes saved.". */
function whereShown({ pages: count, inMenu }: NonNullable<FunctionReturnType<typeof api.cms.blockLibrary.getBlockPublicUse>>, fr: boolean): string {
  if (count === 0) return inMenu
    ? (fr ? " Ce bloc est dans le menu." : " This block is in the menu.")
    : (fr ? " Ce bloc n’est encore sur aucune page publiée." : " This block is not on a published page yet.")
  const pages = fr
    ? `${count > 100 ? "plus de 100" : count} ${count === 1 ? "page publiée" : "pages publiées"}`
    : `${count > 100 ? "more than 100" : count} published ${count === 1 ? "page" : "pages"}`
  return fr
    ? ` Ce bloc est sur ${pages}${inMenu ? " et dans le menu" : ""}.`
    : ` This block is on ${pages}${inMenu ? " and in the menu" : ""}.`
}

export function VisualTweakProvider({
  type,
  view,
  presentation = "default",
  locale = "en",
  typographyTokens = {},
  siteColours = NO_COLOURS,
  children,
}: {
  type: string
  /** The active preview view is the scope of every spacing edit. */
  view: BlockPreviewView
  presentation?: string
  locale?: string
  typographyTokens?: TypographyTokenValues
  siteColours?: readonly SiteColour[]
  children: ReactNode
}) {
  const [state, dispatch] = useReducer(reducer, initialTweakState)
  const stateRef = useRef(state)
  const saveRef = useRef<() => void | Promise<void>>(() => {})

  const bridgeRef = useRef<SimFrameBridge | null>(null)
  const [fields, setFields] = useState<SampleField[]>([])
  const sampleIdentity = JSON.stringify([type, locale])
  const sampleScope = JSON.stringify([type, presentation, locale])
  const sampleScopeRef = useRef(sampleScope)
  const adminLocale = typeof document === "undefined" ? "en" : document.documentElement.lang
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const savedSampleDefaults = useRef(new Map<string, { before: SampleValues; values: SampleValues }>())
  const [recovered, setRecovered] = useState<string[]>([])
  const [batchHydratedType, setBatchHydratedType] = useState<string | null>(null)
  function recoveredDraft(key: string, dirty: boolean) {
    const opening = recoveryOpening()
    const check = key.startsWith("batch:") ? key : `samples:${type}`
    if (opening.checked.has(check)) return
    // Remember a clean check too: later frame reconnects read our live draft.
    opening.checked.add(check)
    if (dirty && !opening.prompted) {
      opening.prompted = true
      setRecovered((keys) => [...keys, key])
    }
  }
  useEffect(() => {
    const opening = recoveryOpening()
    return () => {
      const browser = window as RecoveryWindow
      if (browser.__formulacmsBlockOpening === opening && browser.location.pathname !== opening.path)
        delete browser.__formulacmsBlockOpening
    }
  }, [])
  function acknowledgeRecovery() {
    setRecovered((keys) => keys.filter((key) => key !== `batch:${type}` && key !== sampleScope))
  }
  const [mode, setModeState] = useState<"edit" | "preview">("edit")
  const [activeText, setActiveText] =
    useState<VisualTweakContextValue["activeText"]>(null)
  const modeRef = useRef(mode)
  const [sessionId] = useState(() => crypto.randomUUID())
  const lastEdit = useRef({ generation: "", editorSessionId: "", revision: 0 })
  function flushSample() {
    const bridge = bridgeRef.current
    if (!bridge || !bridge.current()) return true
    return bridge.flush()
  }
  const replaceFrame = useEffectEvent(
    (
      bridge: SimFrameBridge,
      current: Pick<
        State,
        | "samples"
        | "sampleDefaults"
        | "sampleStorageScope"
        | "preset"
        | "selection"
        | "reapplyNonce"
        | "resetNonce"
        | "typography"
      >
    ) => {
      if (bridge.sampleIdentity !== undefined && bridge.sampleIdentity !== sampleIdentity) return false
      const scopedSamplesReady = current.sampleStorageScope === sampleScope
      if (!scopedSamplesReady && bridge.fields.length) return false
      const input: SimFrameInput = {
        generation: bridge.generation,
        sessionId,
        revision: ++bridge.incomingRevision,
        values: scopedSamplesReady ? {
          ...current.sampleDefaults[current.preset],
          ...current.samples[current.preset],
        } : {},
        selection: scopedSamplesReady ? current.selection : null,
        replay: current.reapplyNonce,
        reset: current.resetNonce,
        mode: modeRef.current,
        typography: current.typography,
      }
      bridge.lastReplaceRevision = input.revision
      return bridge.replace(input)
    }
  )
  useLayoutEffect(() => {
    stateRef.current = state
    sampleScopeRef.current = sampleScope
    modeRef.current = mode
  })
  const allowedFrameFields = useEffectEvent((bridge: SimFrameBridge) => {
    if (bridge.sampleIdentity !== undefined && bridge.sampleIdentity !== sampleIdentity) return null
    return sampleFields(createSampleBlock(type as Parameters<typeof createSampleBlock>[0], { locale }))
  })
  useEffect(() => {
    function connect(event: Event) {
      const bridge = (event as CustomEvent<SimFrameBridge>).detail
      if (!bridge?.generation) return
      let allowed: SampleField[] | null
      try {
        allowed = allowedFrameFields(bridge)
      } catch {
        return
      }
      if (!allowed) return
      const paths = new Set(bridge.fields.map((field) => field.path))
      if (paths.size !== bridge.fields.length || bridge.fields.length > allowed.length ||
          bridge.fields.some((field) => !allowed.some((item) => item.path === field.path && item.contract === field.contract && validSampleValue(item, field.value)))) return
      if (
        bridgeRef.current === bridge &&
        bridgeRef.current.generation === bridge.generation
      )
        return
      bridgeRef.current = bridge
      setActiveText(null)
      setFields(bridge.fields)
      lastEdit.current = {
        generation: bridge.generation,
        editorSessionId: "",
        revision: 0,
      }
      bridge.connect(sessionId, {
        selection(input) {
          if (bridgeRef.current !== bridge || !bridge.current()) return
          if (!input) {
            setActiveText(null)
            return
          }
          const field = bridge.fields.find((field) => field.path === input.path)
          if (!field || input.editorSessionId !== bridge.editorSessionId())
            return
          setActiveText({ field, ...input.text })
          dispatch({
            kind: "sampleSelection",
            selection: { path: input.path, from: input.from, to: input.to },
          })
        },
        change(edit) {
          if (
            stateRef.current.sampleStorageScope !== sampleScopeRef.current ||
            bridgeRef.current !== bridge ||
            !bridge.current() ||
            edit.generation !== bridge.generation ||
            edit.sessionId !== sessionId ||
            edit.editorSessionId !== bridge.editorSessionId()
          )
            return false
          const field = bridge.fields.find((field) => field.path === edit.path)
          if (
            !field ||
            !validSampleValue(field, edit.value) ||
            !Number.isSafeInteger(edit.revision)
          )
            return false
          if (
            lastEdit.current.editorSessionId === edit.editorSessionId &&
            edit.revision <= lastEdit.current.revision
          )
            return false
          lastEdit.current = edit
          if (edit.restore !== undefined) {
            const action = { kind: "sampleRestore" as const, field, value: edit.restore }
            stateRef.current = reducer(stateRef.current, action)
            dispatch(action)
          } else {
            const action = {
              kind: "sample" as const,
              path: edit.path,
              value: edit.value,
              field,
              selection: edit.selection,
              group: edit.editorSessionId,
            }
            stateRef.current = reducer(stateRef.current, action)
            dispatch(action)
          }
          return true
        },
        groupEnd() {
          dispatch({ kind: "closeGroup" })
        },
        history(intent) {
          dispatch({ kind: intent })
        },
        save() {
          void saveRef.current()
        },
      })
      dispatch({ kind: "targets", targets: bridge.targets })
      replaceFrame(bridge, stateRef.current)
    }
    window.addEventListener(SIM_FRAME_CONNECTED, connect)
    window.dispatchEvent(new Event(`${SIM_FRAME_CONNECTED}:hello`))
    return () => {
      window.removeEventListener(SIM_FRAME_CONNECTED, connect)
      bridgeRef.current = null
    }
  }, [sessionId])
  useEffect(() => {
    if (bridgeRef.current)
      replaceFrame(bridgeRef.current, {
        samples: state.samples,
        sampleDefaults: state.sampleDefaults,
        sampleStorageScope: state.sampleStorageScope,
        preset: state.preset,
        selection: state.selection,
        reapplyNonce: state.reapplyNonce,
        resetNonce: state.resetNonce,
        typography: state.typography,
      })
  }, [
    state.samples,
    state.sampleDefaults,
    state.sampleStorageScope,
    state.preset,
    state.selection,
    state.reapplyNonce,
    state.resetNonce,
    state.typography,
    mode,
  ])
  useEffect(() => {
    if (!fields.length) return
    const defaults = buildSamplePresets(type, fields, locale)
    const ownDefaults = savedSampleDefaults.current.get(sampleStorageKey(type, presentation, locale, "default"))
    if (ownDefaults) {
      // Bridge defaults may lag our own write. Stop masking each field as soon
      // as the definition changes, whether to our saved value or an outside edit.
      const waiting = Object.fromEntries(Object.entries(ownDefaults.values).filter(
        ([path, value]) => value !== ownDefaults.before[path] && defaults.default[path] === ownDefaults.before[path]
      ))
      defaults.default = { ...defaults.default, ...waiting }
      if (!Object.keys(waiting).length) savedSampleDefaults.current.delete(sampleStorageKey(type, presentation, locale, "default"))
      else savedSampleDefaults.current.set(sampleStorageKey(type, presentation, locale, "default"), { before: ownDefaults.before, values: waiting })
    }
    let stored: Record<string, SampleValues> = {}
    const expected: Record<string, SampleValues> = {}
    let storedDraft = false
    try {
      const storage = window.localStorage
      // Only words that this opening shows: Keep and Discard act on nothing else.
      storedDraft = hasStoredSampleDraft(storage, type, fields, locale)
      stored = Object.fromEntries(
        SAMPLE_PRESETS.map((preset) => {
          const key = sampleStorageKey(type, presentation, locale, preset.key)
          const values = readSampleStorage(storage, key, fields)
          expected[preset.key] = readSampleStorageExpected(storage, key)
          return [preset.key, values]
        })
      )
    } catch {
      /* A blocked storage getter falls back to curated memory. */
    }
    // Browser storage is only available after hydration. Prompt before replay.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    recoveredDraft(sampleScope, storedDraft)
    dispatch({ kind: "samplePresets", scope: sampleScope, defaults, stored, expected, fields })
  }, [fields, type, presentation, locale, sampleScope])
  useEffect(() => {
    if (state.sampleStorageScope !== sampleScope || !fields.length) return
    try {
      const storage = window.localStorage
      for (const preset of SAMPLE_PRESETS) {
        const draft = Object.fromEntries(Object.entries(state.samples[preset.key] ?? {}).filter(([path, value]) => {
          const field = fields.find((field) => field.path === path)
          const baseline = state.sampleDefaults[preset.key]?.[path]
          return field && baseline !== undefined && canonicalSampleValue(field, retainSampleText(field, value)) !== canonicalSampleValue(field, baseline)
        }))
        const key = sampleStorageKey(type, presentation, locale, preset.key)
        if (Object.keys(draft).length) {
          writeSampleStorage(storage, key, draft, fields, undefined, state.sampleExpected[preset.key])
        }
        else storage.removeItem(key)
      }
    } catch {
      /* Browser memory is optional; the in-memory editor stays usable. */
    }
  }, [
    state.samples,
    state.sampleDefaults,
    state.sampleExpected,
    fields,
    type,
    presentation,
    locale,
    sampleScope,
    state.sampleStorageScope,
  ])
  const scope = view
  const [checkpointHistory, setCheckpointHistory] = useState<{ type: string; receipts: SavedCheckpoint[] }>({ type, receipts: [] })
  const savedCheckpoints = checkpointHistory.type === type ? checkpointHistory.receipts : []
  const savedCheckpoint = savedCheckpoints.at(-1) ?? null

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(`block-save-checkpoint:${type}`)
      const parsed: unknown = raw ? JSON.parse(raw) : null
      // Older tabs stored one receipt. Keep it as the first entry of the history.
      const receipts = Array.isArray(parsed) ? parsed : parsed === null ? [] : [parsed]
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Read the tab's external checkpoint store upon hydration.
      setCheckpointHistory({ type, receipts: receipts.every(isSavedCheckpoint) ? receipts : [] })
    } catch { setCheckpointHistory({ type, receipts: [] }) }
  }, [type])

  function rememberCheckpoints(receipts: SavedCheckpoint[]) {
    setCheckpointHistory({ type, receipts })
    try {
      const key = `block-save-checkpoint:${type}`
      if (receipts.length) sessionStorage.setItem(key, JSON.stringify(receipts))
      else sessionStorage.removeItem(key)
    } catch { /* The filesystem checkpoint remains authoritative. */ }
  }

  // Keys of the spacing fields that hold a typed value not yet committed.
  const [typedKeys, setTypedKeys] = useState<readonly string[]>([])
  function setTypedPending(key: string, pending: boolean) {
    setTypedKeys((keys) => {
      if (keys.includes(key) === pending) return keys
      return pending ? [...keys, key] : keys.filter((other) => other !== key)
    })
  }

  const scopedEdits = state.edits[scope]
  // As long as the history: an Undo after a Save gives a part its own class back.
  const pushedOut = useRef<PushedOut>(new Map())

  // The frame previews padding, margin, gap and text itself, not corners or colours.
  // Mirror admitted corner and colour edits on the connected canvas. Token removals
  // still go through the frame so its normal CSS fallback owns the result.
  useLayoutEffect(() => {
    let restore: (() => void)[] = []
    function clear() {
      for (const undo of restore) undo()
      restore = []
    }
    function previewLooks() {
      clear()
      const bridge = bridgeRef.current
      if (!bridge?.current()) return
      const frame = Array.from(document.querySelectorAll("iframe"))
        .find((candidate) => currentSimBridge(candidate.contentWindow) === bridge)
      const doc = frame?.contentDocument
      if (!doc) return
      const admitted = spacingEdits(state.edits).filter(({ edit }) => !edit.disabledReason &&
        bridge.targets.some((item) => item.loc === edit.target.loc && item.sourceHash === edit.target.sourceHash))
      restore.push(paintColours(doc, admitted, siteColours, pushedOut.current), paintPicture(doc, admitted))
      for (const { axis, edit, scope: screen } of admitted) {
        if (screen !== scope || edit.remove) continue
        const properties = axis === SITE_CORNER ? Object.values(cornerProperties) : isCorner(axis) ? [cornerProperties[axis]] : []
        const elements = elementsOf(doc, edit.target)
        for (const property of properties) for (const element of elements) {
          const previous = element.style.getPropertyValue(property)
          const baseline = cornerBaselines.get(element) ?? new Map<string, string>()
          baseline.set(property, doc.defaultView!.getComputedStyle(element).getPropertyValue(property))
          cornerBaselines.set(element, baseline)
          element.style.setProperty(property, axis === SITE_CORNER ? "var(--radius)" : `${edit.valueRem * 16}px`)
          restore.push(() => {
            baseline.delete(property)
            element.style.setProperty(property, previous)
          })
        }
      }
    }
    previewLooks()
    window.addEventListener(BLOCK_LAYER_READY_EVENT, previewLooks)
    window.addEventListener(BLOCK_SAMPLES_APPLIED_EVENT, previewLooks)
    return () => {
      clear()
      window.removeEventListener(BLOCK_LAYER_READY_EVENT, previewLooks)
      window.removeEventListener(BLOCK_SAMPLES_APPLIED_EVENT, previewLooks)
    }
  }, [scope, state.edits, fields, siteColours])
  function pendingSamples(current: State): SampleValueEdit[] {
    if (current.sampleStorageScope !== sampleScope) return []
    return Object.entries(current.samples.default ?? {}).flatMap(([path, value]) => {
      const field = fields.find((field) => field.path === path)
      const baseline = current.sampleDefaults.default?.[path]
      return field && baseline !== undefined && canonicalSampleValue(field, retainSampleText(field, value)) !== canonicalSampleValue(field, baseline)
        ? [{ locale, path, value: retainSampleText(field!, value), expected: current.sampleExpected.default?.[path] }] : []
    })
  }
  const editCount = scopedEditCount(state.edits) + pendingSamples(state).length
  const staleDraft = Object.values(state.edits)
    .flatMap((pending) => Object.values(pending))
    .flatMap((axes) => Object.values(axes))
    .find((edit) => edit?.disabledReason)?.disabledReason
  const blockedReason = staleDraft ? appearanceError("save", "hash-mismatch", adminLocale) : undefined
  const canUndo = state.past.length > 0
  const canRedo = state.future.length > 0
  // Reconcile can run after a view change or frame reload. Its receiver
  // applies only the current frame's range to the latest admitted batch.
  const editsRef = useRef(state.edits)
  useEffect(() => {
    editsRef.current = state.edits
  }, [state.edits])

  /** What the last Save wrote, until the canvas with that source has shown it. `total`: how many changes stand in its receipt. */
  const [written, setWritten] = useState<{ hash: string; changes: SavedChange[]; checkpointId: string; total: number; edits: SpacingBatchEdit[]; background?: BackgroundBatch } | null>(null)
  const [unseen, setUnseen] = useState<SavedChange[] | null>(null)
  const seen = useRef(new WeakSet<SavedChange>())
  useEffect(() => {
    if (!written || unseen) return
    const since = new Map<SavedChange, number>()
    const opened = Date.now()
    let drawn = 0
    let timer = 0
    function look() {
      const now = Date.now()
      const bridge = bridgeRef.current
      const doc = bridge?.current() ? Array.from(document.querySelectorAll("iframe")).find((frame) => currentSimBridge(frame.contentWindow) === bridge)?.contentDocument : undefined
      if (doc && bridge!.targets.some(({ sourceHash }) => sourceHash === written!.hash)) {
        drawn ||= now
        // A draft draws over the saved look.
        if (!scopedEditCount(editsRef.current)) {
          const lost: SavedChange[] = []
          let open = 0
          const verdicts = written!.changes.filter((change) => !seen.current.has(change) && (isLook(change.axis) || change.scope === scope))
            .map((change) => [change, judge(doc, change, bridge!.targets, siteColours, written!.changes)] as const)
          for (const [change, verdict] of verdicts) if (verdict === "seen") shownWith(change, written!.changes).forEach((one) => seen.current.add(one))
          for (const [change, verdict] of verdicts) {
            if (!seen.current.has(change) && verdict !== "later") {
              open += 1
              if (verdict === "wait" && now - drawn < 20_000) { since.delete(change); continue }
              // A part with a transition needs a moment for its new look.
              if (!since.has(change)) since.set(change, now)
              if (now - since.get(change)! >= 600) lost.push(change)
            }
          }
          if (open > 0 && lost.length === open) return setUnseen(togetherWith(lost[0], written!.changes))
          if (!open && now - drawn > 1_500) return
        }
      }
      if (now - opened < 120_000) timer = window.setTimeout(look, 300)
    }
    timer = window.setTimeout(look, 300)
    return () => window.clearTimeout(timer)
  }, [written, unseen, scope, siteColours])

  // Rehydrate the batch on mount so a Fast Refresh / page reload that remounts
  // this provider doesn't silently destroy unsaved work (finding 2). Only the
  // admitted reducer state may publish preview edits.
  useEffect(() => {
    const stored = readStoredBatch(type)
    const dirty = scopedEditCount(stored) > 0
    if (dirty) {
      dispatch({ kind: "load", edits: stored })
    }
    // Restore the external draft and gate writes through the same React commit.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    recoveredDraft(`batch:${type}`, dirty)
    setBatchHydratedType(type)
  }, [type])

  // Persist every batch change so the work survives a reload; clear the key when
  // the batch empties (Save / Discard) so a stale batch never resurrects.
  // The picture of a saved block takes seconds. A reload in that time must not
  // find the written changes in the tab, so the receipt already counts here.
  const [writtenReceipt, setWrittenReceipt] = useState<Action | null>(null)
  const unsavedEdits = writtenReceipt ? reducer(state, writtenReceipt).edits : state.edits
  useEffect(() => {
    if (typeof window === "undefined" || batchHydratedType !== type) return
    const key = batchStorageKey(type)
    if (scopedEditCount(unsavedEdits) === 0) {
      window.sessionStorage.removeItem(key)
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(unsavedEdits))
    }
  }, [unsavedEdits, type, batchHydratedType])

  // When targeting comes (back) online in the iframe — first load, Fast Refresh,
  // or post-Save HMR reload — re-apply the whole batch so the render reflects the
  // pending edits, not just the unsaved count (finding 2 divergence fix).
  useEffect(() => {
    function onLayerReady() {
      const edits = editsRef.current
      if (scopedEditCount(edits) === 0) return
      window.dispatchEvent(
        new CustomEvent(BLOCK_REAPPLY_EVENT, {
          detail: { edits: flattenEdits(edits) },
        })
      )
    }
    window.addEventListener(BLOCK_LAYER_READY_EVENT, onLayerReady)
    return () =>
      window.removeEventListener(BLOCK_LAYER_READY_EVENT, onLayerReady)
  }, [])

  // Admission, source reconciliation and undo/redo re-post the admitted batch
  // through the reload reconcile channel. The nonce does not bump on nudges,
  // so this never fires
  // for a live nudge (the inspector already previews those imperatively). An
  // empty batch posts `edits: []`, which tells the idempotent reconcile handler
  // to clear every optimistic style — i.e. undo back to zero reverts the render.
  // Re-post on nonce/view transitions, not initial mount or live edits. Record
  // the committed pair in the effect so StrictMode replay cannot dispatch twice.
  // Read the batch from `editsRef` — updated by the effect
  // declared above, which commits before this one — so `state.edits` isn't a
  // dependency and only admitted reconciliation changes trigger this effect.
  const lastReapply = useRef({ nonce: state.reapplyNonce, view })
  useEffect(() => {
    if (
      lastReapply.current.nonce === state.reapplyNonce &&
      lastReapply.current.view === view
    )
      return
    lastReapply.current = { nonce: state.reapplyNonce, view }
    window.dispatchEvent(
      new CustomEvent(BLOCK_REAPPLY_EVENT, {
        detail: { edits: flattenEdits(editsRef.current) },
      })
    )
  }, [state.reapplyNonce, view])

  // A synchronous sample replacement can overtake an already queued reapply
  // message. Reconcile after its DOM commit using the latest admitted batch.
  useEffect(() => {
    function onSamplesApplied() {
      window.dispatchEvent(
        new CustomEvent(BLOCK_REAPPLY_EVENT, {
          detail: { edits: flattenEdits(editsRef.current) },
        })
      )
    }
    window.addEventListener(BLOCK_SAMPLES_APPLIED_EVENT, onSamplesApplied)
    return () => window.removeEventListener(BLOCK_SAMPLES_APPLIED_EVENT, onSamplesApplied)
  }, [])

  // Latest state + save handler, read by the always-mounted keyboard listener
  // without re-subscribing every render. Updated in an effect per React 19 rules.
  // Keyboard shortcuts for the batch (Item 5): Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z
  // (or Cmd/Ctrl+Y) redo, Cmd/Ctrl+S Save. Skipped while an input/textarea/
  // contenteditable belongs to the same simulator history owner.
  useEffect(() => {
    function inDialog(event: Event) {
      return event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')
    }
    // Native Undo can target the last edited field behind an open dialog.
    // Leave dialog edits native, but cancel background history before it
    // can change either the field or the workbench batch.
    function cancelBackgroundHistory(event: Event) {
      if (!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return false
      event.preventDefault()
      return true
    }
    function onKey(event: KeyboardEvent) {
      if (inDialog(event)) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      if (event.isComposing) return
      const key = event.key.toLowerCase()
      if ((key === "z" || key === "y") && cancelBackgroundHistory(event)) return
      if (key === "z" && !event.shiftKey) {
        if (!flushSample()) return
        event.preventDefault()
        dispatch({ kind: "undo" })
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        if (!flushSample()) return
        event.preventDefault()
        dispatch({ kind: "redo" })
      } else if (key === "s") {
        event.preventDefault()
        void saveRef.current()
      }
    }
    function beforeInput(event: InputEvent) {
      const intent = historyIntent(event)
      if (!intent || inDialog(event) || cancelBackgroundHistory(event) || !flushSample()) return
      event.preventDefault()
      dispatch({ kind: intent })
    }
    document.addEventListener("keydown", onKey, true)
    document.addEventListener("beforeinput", beforeInput, true)
    return () => {
      document.removeEventListener("keydown", onKey, true)
      document.removeEventListener("beforeinput", beforeInput, true)
    }
  }, [])

  const reapplyDeferred = useRef(false)
  // Surface a warning if a reload couldn't re-apply part of the batch, rather
  // than letting the count and the render diverge silently (plan item 2).
  useEffect(() => {
    function onResult(event: Event) {
      const missing = (event as CustomEvent).detail?.missing ?? 0
      if (missing > 0 && stateRef.current.saving) {
        reapplyDeferred.current = true
        return
      }
      if (missing > 0) {
        dispatch({
          kind: "status",
          status: {
            source: "reapply",
            kind: "error",
            message:
              adminLocale === "fr"
                ? `Impossible de réappliquer ${missing} modification${missing === 1 ? "" : "s"} en attente à l’aperçu rechargé. Enregistrez ou abandonnez ces modifications.`
                : `${missing} pending change${missing === 1 ? "" : "s"} couldn't be re-applied to the reloaded preview — Save to persist them, or Discard.`,
          },
        })
      } else {
        // Reducer ownership makes this atomic even for consecutive results;
        // a successful reconcile must never erase a Save/Undo error or success.
        dispatch({ kind: "clearReapplyWarning" })
      }
    }
    window.addEventListener(BLOCK_REAPPLY_RESULT_EVENT, onResult)
    return () =>
      window.removeEventListener(BLOCK_REAPPLY_RESULT_EVENT, onResult)
  }, [adminLocale])

  useEffect(() => {
    if (state.saving || !reapplyDeferred.current) return
    reapplyDeferred.current = false
    window.dispatchEvent(new CustomEvent(BLOCK_REAPPLY_EVENT, {
      detail: { edits: flattenEdits(editsRef.current) },
    }))
  }, [state.saving])

  function beginSourceWrite() {
    if (stateRef.current.status?.source === "reapply") {
      reapplyDeferred.current = true
      dispatch({ kind: "clearReapplyWarning" })
    }
    dispatch({ kind: "saving", value: true })
  }

  function stepTypography(step: TypographyStep) {
    if (state.saving || !flushSample()) return
    dispatch({ ...step, kind: "typography" })
  }

  function setEdit(path: string, axis: ToolbarSpacingAxis, edit: AxisEdit) {
    const target = bridgeRef.current?.targets.find(
      (target) => target.loc === edit.target.loc
    )
    dispatch({
      kind: "set",
      scope,
      path,
      axis,
      edit: target
        ? { ...edit, target: { ...edit.target, sourcePath: target.sourcePath } }
        : edit,
    })
  }

  function setEdits(
    path: string,
    axes: readonly ToolbarSpacingAxis[],
    edit: AxisEdit
  ) {
    const target = bridgeRef.current?.targets.find(
      (target) => target.loc === edit.target.loc
    )
    dispatch({
      kind: "setMany",
      scope,
      path,
      axes,
      edit: target
        ? { ...edit, target: { ...edit.target, sourcePath: target.sourcePath } }
        : edit,
    })
  }

  function setRows(scope: TweakScope, rows: readonly EditRow[]) {
    const paths = new Map(bridgeRef.current?.targets.map(({ loc, sourcePath }) => [loc, sourcePath]))
    dispatch({ kind: "setMany", scope, rows: rows.map(({ edit, ...row }) =>
      ({ ...row, edit: { ...edit, target: { ...edit.target, sourcePath: paths.get(edit.target.loc) ?? edit.target.sourcePath } } })) })
  }

  const save = () => write()
  /** Writes the draft, or the last Save again without the changes of `undone`. */
  async function write(undone?: SavedChange[]) {
    if (!flushSample() || state.saving || blockedReason) return
    // Materialize the pending reducer state into the one typed operation protocol
    // used by the atomic writer. The reducer already owns last-write-wins; the
    // persistence engine receives at most one value per loc/scope/group.
    const back = undone ? written : null
    const batch: SpacingBatchEdit[] = back ? back.edits.filter((edit) => !undone!.some(({ id }) => id === spacingBatchEditId(edit))) : []
    const changes = new Map<string, SavedChange>()
    let background: (BackgroundBatch & { path?: string; stablePath?: string }) | undefined = back?.background
    const submitted = new Map<
      string,
      {
        scope: Viewport
        path: string
        axis: ToolbarSpacingAxis
        suffix: string
        sourceHash: string
        stablePath?: string
      }
    >()
    for (const { scope: rawScope, path, axis, edit } of back ? [] : spacingEdits(state.edits)) {
      const spacingAxis = axis as ToolbarSpacingAxis
      const next = emitScopedSpacingUtility(
        spacingAxis,
        edit.suffix,
        rawScope
      )
      if (edit.disabledReason || (edit.remove && !edit.expected)) {
        dispatch({
          kind: "status",
          status: {
            kind: "error",
            message: appearanceError("save", "hash-mismatch", adminLocale),
          },
        })
        return
      }
      if (spacingAxis === "picture") {
        background = { target: edit.target.loc, sourceHash: edit.target.sourceHash, strength: edit.suffix, path, stablePath: edit.target.sourcePath }
        continue
      }
      const common = {
        target: edit.target.loc,
        tag: edit.target.tag,
        scope: rawScope,
        group: operationGroup(spacingAxis),
        sourceHash: edit.target.sourceHash,
      }
      const row: SpacingBatchEdit = edit.remove
        ? {
            ...common,
            kind: "class.remove",
            expected: edit.expected!,
            postcondition: { kind: "class-absent" },
          }
        : {
            ...common,
            kind: "class.replace",
            expected: findExpectedSpacingUtility(
              edit.target.sourceClassTokens,
              spacingAxis,
              rawScope
            ),
            next,
            postcondition: { kind: "class-token", value: next },
          }
      batch.push(row)
      submitted.set(spacingBatchEditId(row), {
        scope: rawScope,
        path,
        axis: spacingAxis,
        suffix: edit.suffix,
        sourceHash: edit.target.sourceHash,
        stablePath: edit.target.sourcePath,
      })
      const stablePath = edit.target.sourcePath ?? edit.target.loc
      const id = spacingBatchEditId(row)
      changes.set(id, { id, step: stepOf(state, rawScope, stablePath, spacingAxis), stablePath, tag: edit.target.tag, axis: spacingAxis, scope: rawScope, suffix: edit.suffix, removed: edit.remove, was: row.expected })
    }
    const sampleEdits = back ? [] : pendingSamples(stateRef.current)
    if (!back && batch.length === 0 && sampleEdits.length === 0 && !background) return
    const sampleKey = sampleStorageKey(type, presentation, locale, "default")
    if (sampleEdits.some(edit => edit.expected === undefined)) {
      dispatch({ kind: "status", status: { kind: "error", message: appearanceError("save", "hash-mismatch", adminLocale) } })
      return
    }
    beginSourceWrite()
    dispatch({ kind: "status", status: null })
    try {
      const sampleDefaultsBefore = stateRef.current.sampleDefaults
      const sampleValues = Object.fromEntries(Object.entries({ ...stateRef.current.sampleDefaults.default, ...stateRef.current.samples.default }).map(([path, value]) => {
        const field = fields.find((field) => field.path === path)
        return [path, field ? retainSampleText(field, value) : value]
      }))
      // Read a fresh whole-file revision for the atomic write race; field
      // expectations, retained with the draft, detect intervening content edits.
      const receipt = sampleEdits.length ? await readSampleSourceAction(type) : null
      if (receipt && !receipt.ok) {
        dispatch({ kind: "status", status: { kind: "error", message: appearanceError("save", receipt.code, adminLocale) } })
        return
      }
      const draftHash = receipt?.ok ? receipt.sourceHash : ""
      const res = await applySpacingBatchAction({ type, edits: batch, ...(sampleEdits.length ? { samples: { sourceHash: draftHash, edits: sampleEdits } } : {}),
        ...(background ? { background: { target: background.target, sourceHash: background.sourceHash, strength: background.strength } } : {}), ...(back ? { instead: back.checkpointId } : {}) })
      if (res.ok) {
        if (res.files.length > 0) {
          window.dispatchEvent(new Event(SNAPSHOT_STALE_EVENT))
        }
        // An Undo of one change leaves one receipt of that Save: its file before is still the one from before the Save.
        rememberCheckpoints(back ? [...savedCheckpoints.slice(0, -1), { ...savedCheckpoint!, id: res.checkpointId, diffs: res.diffs }] : [...savedCheckpoints, { id: res.checkpointId, diffs: res.diffs, ...(sampleEdits.length ? { sampleDefaults: sampleDefaultsBefore, sampleScope } : {}) }])
        const fresh = res.targets?.map((target) => ({ ...target, label: "Container", path: target.sourcePath ?? target.loc }))
        const reconcile: Action = back ? { kind: "sourceRestored", beforeHash: back.hash, afterHash: res.sourceHash, targets: fresh ?? [] } : {
          kind: "reconcileSave",
          sourceHash: res.sourceHash,
          diffs: res.diffs,
          targets: fresh,
          rows: [...(background?.path ? [{ ...background, path: background.path, scope: "desktop" as const, axis: "picture" as const, suffix: background.strength, status: "applied" as const }] : []), ...res.results.flatMap((result) => {
            const row = submitted.get(result.id)
            return row
              ? [
                  {
                    ...row,
                    status: result.status,
                    ...(result.status === "skipped" ? { reason: appearanceError("save", undefined, adminLocale) } : {}),
                  },
                ]
              : []
          })],
        }
        setWrittenReceipt(reconcile)
        // Asked now, so the answer is mostly there when the picture is. Nothing waits for it: Convex can be slow or away.
        const where = Promise.resolve(convex?.query(api.cms.blockLibrary.getBlockPublicUse, { type })).catch(() => null)
        // Keep Undo and another Save disabled until the shipped capture settles.
        // Source writes already succeeded, so capture failure must still reconcile them.
        const captureOk = await refreshSavedPicture(res.checkpointId)
        dispatch(reconcile)
        setWrittenReceipt(null)
        if (sampleEdits.length) {
          dispatch({ kind: "samplesSaved", values: { default: sampleValues }, scope: sampleScope, preserveNewer: true, written: { default: sampleEdits.map((edit) => edit.path) } })
          savedSampleDefaults.current.set(sampleKey, { before: sampleDefaultsBefore.default ?? {}, values: Object.fromEntries(sampleEdits.map((edit) => [edit.path, edit.value])) })
        }
        if (res.files.length > 0) setSourceReloadRevision((revision) => revision + 1)
        setUnseen(null)
        setWritten(res.sourceHash ? { hash: res.sourceHash, checkpointId: res.checkpointId, edits: batch, background,
          total: back ? back.total - undone!.length : batch.length + sampleEdits.length + (background ? 1 : 0),
          // What one Undo leaves is still to be looked at.
          changes: back ? back.changes.filter((change) => !undone!.includes(change)) : res.results.flatMap(({ id, status }) => (status === "applied" && changes.get(id)) || []) } : null)
        const said = (shown = ""): ToolbarStatus => {
          const saved = `${adminLocale === "fr" ? "Modifications enregistrées." : "Changes saved."}${shown}`
          return {
            kind: !captureOk || res.skipped ? "error" : "applied",
            shown: true,
            message: res.skipped
              ? appearanceError("save", undefined, adminLocale)
              : captureOk
                ? saved
                : `${saved} ${adminLocale === "fr" ? "L’image du bloc n’a pas été actualisée. Si le problème persiste, contactez votre développeur." : "The block picture could not be refreshed. If this keeps happening, ask your developer for help."}`,
          }
        }
        const first = said()
        dispatch({ kind: "status", status: first })
        void where.then((use) => { if (use) dispatch({ kind: "status", status: said(whereShown(use, adminLocale === "fr")), after: first }) })
      } else {
        const message = appearanceError(back ? "undo" : "save", saveErrorCode(res.code, batch), adminLocale)
        if (res.results) {
          dispatch({
            kind: "reconcileSave",
            rows: res.results.flatMap((result) => {
              const row = submitted.get(result.id)
              return row
                ? [
                    {
                      ...row,
                      status: "skipped" as const,
                      reason: message,
                    },
                  ]
                : []
            }),
          })
        }
        dispatch({
          kind: "status",
          status: { kind: "error", message },
        })
      }
    } catch {
      dispatch({
        kind: "status",
        status: {
          kind: "error",
          message: appearanceError("save", undefined, adminLocale),
        },
      })
    } finally {
      dispatch({ kind: "saving", value: false })
    }
  }

  useLayoutEffect(() => {
    saveRef.current = save
  })

  function undoUnseen() {
    if (!unseen || !written) return
    // The receipt of a Save with this change alone gives the file back as it was, letter for letter.
    if (savedCheckpoint?.id === written.checkpointId && written.total === unseen.length) return undoSaved()
    return write(unseen)
  }

  const [sourceReloadRevision, setSourceReloadRevision] = useState(0)
  useEffect(() => {
    if (!sourceReloadRevision) return
    // Save, Undo and Discard must commit before the canvas
    // reload flushes its editor. HMR alone can leave the old source mounted.
    window.dispatchEvent(new Event(BLOCK_APPLIED_EVENT))
  }, [sourceReloadRevision])

  function discard() {
    if (!flushSample() || state.saving) return false
    try {
      const storage = window.localStorage
      for (const key of sampleDraftKeys(storage, type, locale)) storage.removeItem(key)
    } catch { /* Optional browser storage can be unavailable. */ }
    // Discard is undoable; retain field provenance for any restored history.
    dispatch({ kind: "clearEdits" })
    dispatch({ kind: "status", status: null })
    // Reload the preview so the dev-only inline styles are wiped and the render
    // reverts to the committed source.
    setSourceReloadRevision((revision) => revision + 1)
    return true
  }

  function clearStatus() {
    dispatch({ kind: "status", status: null })
  }

  function undo() {
    if (!flushSample()) return
    dispatch({ kind: "undo" })
  }

  function redo() {
    if (!flushSample()) return
    dispatch({ kind: "redo" })
  }

  async function refreshSavedPicture(checkpointId?: string) {
    try {
      const result = await captureBlockThumbnail(type, checkpointId)
      if (!result.ok) return false
      try { sessionStorage.setItem(`block-snapshot-version:${type}`, String(result.version)) } catch { /* Storage is optional. */ }
      window.dispatchEvent(new CustomEvent<SnapshotUpdatedDetail>(SNAPSHOT_UPDATED_EVENT, {
        detail: { type, before: result.before, version: result.version },
      }))
      return true
    } catch {
      return false
    }
  }

  async function undoSaved() {
    if (!savedCheckpoint || state.saving || !flushSample()) return
    beginSourceWrite()
    try {
      const result = await undoSpacingBatchAction({ type, checkpointId: savedCheckpoint.id })
      if (!result.ok) {
        dispatch({ kind: "status", status: { kind: "error", message: appearanceError("undo", result.code, adminLocale) } })
        return
      }
      // The server restored this receipt; optional picture refresh cannot undo that.
      rememberCheckpoints(savedCheckpoints.slice(0, -1))
      setWritten(null)
      setUnseen(null)
      const captureOk = result.picturesRestored || await refreshSavedPicture()
      if (result.picturesRestored) {
        try { sessionStorage.setItem(`block-snapshot-version:${type}`, String(result.version)) } catch { /* Optional cache hint. */ }
        window.dispatchEvent(new CustomEvent<SnapshotUpdatedDetail>(SNAPSHOT_UPDATED_EVENT, { detail: { type, before: result.picturesBefore ?? { desktop: false, mobile: false }, version: result.version } }))
      }
      if (savedCheckpoint.sampleDefaults && savedCheckpoint.sampleScope === sampleScope)
        dispatch({ kind: "samplesSaved", values: savedCheckpoint.sampleDefaults, scope: sampleScope, keepDraft: true })
      if (savedCheckpoint.sampleDefaults && savedCheckpoint.sampleScope) {
        const [savedType, savedPresentation, savedLocale] = JSON.parse(savedCheckpoint.sampleScope) as string[]
        const key = sampleStorageKey(savedType, savedPresentation, savedLocale, "default")
        const values = savedCheckpoint.sampleDefaults.default
        let expected: SampleValues = {}
        try { expected = readSampleStorageExpected(window.localStorage, key) } catch { /* Optional storage. */ }
        const before = savedCheckpoint.sampleScope === sampleScope
          ? stateRef.current.sampleDefaults.default ?? {}
          : { ...savedSampleDefaults.current.get(key)?.values, ...expected }
        savedSampleDefaults.current.set(key, { before, values })
        // Rebase known provenance only. Undo must not certify a legacy draft.
        const rebased = Object.fromEntries(Object.entries(expected ?? {}).map(([path, before]) => [path, values[path] ?? before]))
        try {
          const storage = window.localStorage
          const draft = readSampleStorage(storage, key, fields)
          // The restored locale may not be visible. Persist now so reloading
          // before visiting it cannot recover the pre-Undo expectations.
          if (Object.keys(draft).length) writeSampleStorage(storage, key, draft, fields, undefined, rebased)
        } catch { /* Browser memory is optional. */ }
      }
      dispatch({
        kind: "sourceRestored",
        beforeHash: result.previousSourceHash,
        afterHash: result.sourceHash,
        targets: result.targets?.map((target) => ({
          ...target, label: "Container", path: target.sourcePath ?? target.loc,
        })) ?? [],
      })
      setSourceReloadRevision((revision) => revision + 1)
      dispatch({ kind: "status", status: {
        kind: captureOk ? "applied" : "error",
        message: captureOk
          ? (adminLocale === "fr" ? "Version précédente restaurée. Image du bloc actualisée." : "Previous version restored. Add block picture refreshed.")
          : (adminLocale === "fr" ? "Version précédente restaurée. L’image du bloc n’a pas été actualisée. Si le problème persiste, contactez votre développeur." : "Previous version restored. The block picture could not be refreshed. If this keeps happening, ask your developer for help."),
      } })
    } catch {
      dispatch({ kind: "status", status: { kind: "error", message: appearanceError("undo", undefined, adminLocale) } })
    } finally {
      dispatch({ kind: "saving", value: false })
    }
  }

  // The keyboard listener reads the latest Save closure. Undo/Redo consume the
  // reducer queue after flush has admitted any pending native sample.

  const value: VisualTweakContextValue = {
    activeText,
    samples: state.samples[state.preset] ?? {},
    preset: state.preset,
    mode,
    setMode(next) {
      if (!flushSample()) return
      if (next === "preview") {
        window.dispatchEvent(new Event(BLOCK_TARGET_CLEAR_REQUEST_EVENT))
        window.dispatchEvent(
          new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
            detail: { path: null, mode: "select" },
          })
        )
      }
      setModeState(next)
    },
    formatSample(command) {
      return bridgeRef.current?.format(command) ?? false
    },
    // Expose only the current viewport's block — consumers key by path→axis and
    // stay scope-agnostic (Item 8). `editCount` below still totals every scope.
    edits: scopedEdits,
    typography: state.typography,
    typographyTokens,
    stepTypography,
    targets: state.targetSnapshot,
    siteColours,
    colourEdits: state.edits.desktop,
    setRows,
    saving: state.saving,
    blockedReason,
    status: blockedReason
      ? { kind: "error", message: blockedReason }
      : state.status,
    failures: Object.values(state.failures),
    scope,
    savedCheckpoint,
    undoSaved,
    unseen: unseen?.[0] ?? null,
    undoUnseen,
    editCount,
    typedPending: typedKeys.length > 0,
    setTypedPending,
    canUndo,
    canRedo,
    undo,
    redo,
    setEdit,
    setEdits,
    save,
    discard,
    clearStatus,
  }

  return (
    <VisualTweakContext.Provider value={value}>
      {children}
      <AlertDialog open={recovered.includes(`batch:${type}`) || recovered.includes(sampleScope)} onOpenChange={(open) => { if (!open) acknowledgeRecovery() }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{adminLocale === "fr" ? "Modifications non enregistrées" : "Unsaved changes"}</AlertDialogTitle>
            <AlertDialogDescription>{adminLocale === "fr" ? "Vous avez des modifications non enregistrées pour ce bloc. Voulez-vous les conserver ou les abandonner ?" : "You have unsaved changes for this block. Keep or discard them?"}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={state.saving} onClick={(event) => { event.preventDefault(); if (discard()) acknowledgeRecovery() }}>{adminLocale === "fr" ? "Abandonner" : "Discard"}</AlertDialogCancel>
            <AlertDialogAction disabled={state.saving} onClick={acknowledgeRecovery}>{adminLocale === "fr" ? "Conserver" : "Keep"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </VisualTweakContext.Provider>
  )
}
