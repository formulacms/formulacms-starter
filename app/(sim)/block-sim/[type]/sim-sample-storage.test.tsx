import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn(async () => ({ ok: true, before: {desktop:true,mobile:true}, version:1 })) }))
import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { blockProfile } from "@/test-utils/block-profile"
import { act, useLayoutEffect } from "react"
import { fireEvent, render as testingRender, screen, waitFor } from "@testing-library/react"
import { beforeEach, afterEach, expect, test, vi } from "vitest"

import { sampleFields, sampleStorageKey } from "./sim-sample-state"
import { buildSamplePresets } from "./sim-sample-presets"
import * as samplePresets from "./sim-sample-presets"
import { openInspectorSections, installSimTestBridge } from "./sim-frame-test-support"
import {
  SIM_FRAME_CONNECTED,
  type SimFrameCallbacks,
  type SimFrameWindow,
} from "./sim-frame-bridge"
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(async () => ({ ok: true, sourceHash: "sample-hash" })),
  applySpacingBatchAction: vi.fn(),
  undoSpacingBatchAction: vi.fn(),
}))
import {
  applySpacingBatchAction,
  undoSpacingBatchAction,
  readSampleSourceAction,
} from "./read-renderer-source"
import { VisualTweakProvider, useVisualTweak } from "./visual-tweak-store"
import { SimModeShortcuts } from "./sim-sample-controls"
import { VisualTweakSaveBar, SavedAppearanceUndo } from "./visual-tweak-save-bar"
function Values() {
  const state = useVisualTweak()
  return (
    <>
      <output aria-label="Active sample">
        {state.samples["primary.eyebrow"]}
      </output>
      <output aria-label="History available">{String(state.canUndo)}</output>
      <button onClick={state.undo}>Undo sample</button>
      <input aria-label="Ordinary letters" />
      <output aria-label="Simulator mode">{state.mode}</output>
      <SimModeShortcuts />
    </>
  )
}
beforeEach(() => {
  openInspectorSections()
  window.history.replaceState(null, "", `/admin/blocks/test-${crypto.randomUUID()}`)
})
afterEach(() => {
  delete (window as SimFrameWindow).__formulacmsSimFrame
  vi.restoreAllMocks()
})
test("bridge accepts subsets of the block fields and refuses unknown or duplicate paths", blockProfile([]), () => {
  const field = sampleFields(createSampleBlock(bannerType))[0]!
  const bridge = installSimTestBridge(window)
  bridge.connect = vi.fn()
  testingRender(<VisualTweakProvider type={bannerType} view="desktop"><span /></VisualTweakProvider>)
  const signal = () => act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  bridge.fields = [{ ...field, path: "primary.unknown" }]
  signal()
  expect(bridge.connect).not.toHaveBeenCalled()
  bridge.fields = [field, field]
  signal()
  expect(bridge.connect).not.toHaveBeenCalled()
  bridge.fields = [field]
  signal()
  expect(bridge.connect).toHaveBeenCalledTimes(1)
})
test("history-neutral context changes hydrate separate presentation/locale keys; same-context reconnect preserves live edits and undo", blockProfile([]), async () => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  const fields = sampleFields(createSampleBlock(bannerType))
  const key = (presentation: string, locale: string) =>
    sampleStorageKey(bannerType, presentation, locale, "default")
  for (const [presentation, locale, value] of [
    ["default", "en", "English"],
    ["centered", "en", "Centered"],
    ["centered", "fr", "Français"],
  ])
    window.localStorage.setItem(
      key(presentation, locale),
      JSON.stringify({ "primary.eyebrow": value })
    )
  const untouched = sampleStorageKey(
    articleType,
    "default",
    "en",
    "default"
  )
  window.localStorage.setItem(untouched, '{"untouched":"another block"}')
  let callbacks: SimFrameCallbacks | null = null
  const configure = () => {
    const bridge = installSimTestBridge(window)
    bridge.fields = [...fields]
    bridge.editorSessionId = () => "editor"
    bridge.connect = (id, next) => {
      bridge.sessionId = id
      callbacks = next
    }
    return bridge
  }
  let bridge = configure()
  const tree = (presentation: string, locale: string) => (
    <VisualTweakProvider
      type={bannerType}
      view="desktop"
      presentation={presentation}
      locale={locale}
    >
      <Values />
    </VisualTweakProvider>
  )
  const mounted = render(tree("default", "en"))
  act(() =>
    window.dispatchEvent(
      new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
    )
  )
  await waitFor(() =>
    expect(screen.getByLabelText("Active sample")).toHaveTextContent("English")
  )
  mounted.rerender(tree("centered", "en"))
  await waitFor(() =>
    expect(screen.getByLabelText("Active sample")).toHaveTextContent("Centered")
  )
  mounted.rerender(tree("centered", "fr"))
  await waitFor(() =>
    expect(screen.getByLabelText("Active sample")).toHaveTextContent("Français")
  )
  expect(
    JSON.parse(window.localStorage.getItem(key("default", "en"))!)[
      "primary.eyebrow"
    ]
  ).toBe("English")
  expect(
    JSON.parse(window.localStorage.getItem(key("centered", "en"))!)[
      "primary.eyebrow"
    ]
  ).toBe("Centered")
  expect(window.localStorage.getItem(untouched)).toBe(
    '{"untouched":"another block"}'
  )
  act(() =>
    expect(
      callbacks!.change({
        generation: bridge.generation,
        sessionId: bridge.sessionId,
        editorSessionId: "editor",
        revision: 1,
        path: "primary.eyebrow",
        value: "Modification récente",
        selection: null,
      })
    ).toBe(true)
  )
  window.localStorage.setItem(
    key("centered", "fr"),
    JSON.stringify({ "primary.eyebrow": "Stale stored value" })
  )
  delete (window as SimFrameWindow).__formulacmsSimFrame
  bridge = configure()
  bridge.generation = "reconnected"
  act(() =>
    window.dispatchEvent(
      new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
    )
  )
  await waitFor(() =>
    expect(screen.getByLabelText("Active sample")).toHaveTextContent(
      "Modification récente"
    )
  )
  if (screen.queryByRole("alertdialog")) fireEvent.click(screen.getByRole("button", { name: "Keep" }))
  fireEvent.click(screen.getByRole("button", { name: "Undo sample" }))
  expect(screen.getByLabelText("Active sample")).toHaveTextContent("Français")
  expect(
    JSON.parse(window.localStorage.getItem(key("centered", "fr"))!)[
      "primary.eyebrow"
    ]
  ).toBe("Français")
  mounted.unmount()
})
test.each(["blocked-getter", "blocked-write", "corrupt"])(
  "%s storage falls back to a complete real preset without source writes", blockProfile([]),
  async (failure) => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    vi.clearAllMocks()
    const original = Object.getOwnPropertyDescriptor(window, "localStorage")!
    const fields = sampleFields(createSampleBlock(bannerType))
    const defaults = buildSamplePresets(bannerType, fields)
    const bridge = installSimTestBridge(window)
    bridge.fields = fields
    const storage = window.localStorage
    const write = Storage.prototype.setItem
    if (failure === "corrupt")
      storage.setItem(
        sampleStorageKey(bannerType, "default", "en", "default"),
        JSON.stringify({
          "primary.eyebrow": "Should not partially survive",
          unknown: "corrupt",
        })
      )
    if (failure === "blocked-getter")
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw Error("blocked")
        },
      })
    if (failure === "blocked-write")
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
        this: Storage,
        key,
        value
      ) {
        if (key.startsWith("formulacms:sim-samples")) throw Error("blocked")
        write.call(this, key, value)
      })
    const mounted = render(
      <VisualTweakProvider type={bannerType} view="desktop">
        <Values />
      </VisualTweakProvider>
    )
    try {
      act(() =>
        window.dispatchEvent(
          new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
        )
      )
      await waitFor(() =>
        expect(screen.getByLabelText("Active sample")).toHaveTextContent(
          defaults.default["primary.eyebrow"]
        )
      )
      expect(applySpacingBatchAction).not.toHaveBeenCalled()
      expect(undoSpacingBatchAction).not.toHaveBeenCalled()
    } finally {
      mounted.unmount()
      Object.defineProperty(window, "localStorage", original)
    }
  }
)
test("real provider keeps sample edits across mode, view and reload", blockProfile([]), async () => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.clearAllMocks()
  const key = sampleStorageKey(bannerType, "default", "en", "default")
  window.localStorage.setItem(key, JSON.stringify({ "primary.eyebrow": "Remembered sample" }))
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType))
  bridge.editorSessionId = () => "editor"
  let callbacks: SimFrameCallbacks | null = null
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  const tree = (view: "desktop" | "mobile") => <VisualTweakProvider type={bannerType} view={view}><Values /></VisualTweakProvider>
  let mounted = render(tree("desktop"))
  const connect = () => act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  connect()
  await waitFor(() => expect(screen.getByLabelText("Active sample")).toHaveTextContent("Remembered sample"))
  act(() => expect(callbacks!.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "editor", revision: 1, path: "primary.eyebrow", value: "Edited sample", selection: null })).toBe(true))
  fireEvent.click(screen.getByRole("button", { name: "Keep" }))
  expect(screen.getByLabelText("Active sample")).toHaveTextContent("Edited sample")
  fireEvent.keyDown(document.body, { key: "i" })
  mounted.rerender(tree("mobile"))
  expect(screen.getByLabelText("Active sample")).toHaveTextContent("Edited sample")
  mounted.unmount()
  mounted = render(tree("mobile")); connect()
  await waitFor(() => expect(screen.getByLabelText("Active sample")).toHaveTextContent("Edited sample"))
  expect(JSON.parse(window.localStorage.getItem(key)!)["primary.eyebrow"]).toBe("Edited sample")
  expect(applySpacingBatchAction).not.toHaveBeenCalled()
  expect(undoSpacingBatchAction).not.toHaveBeenCalled()
  mounted.unmount()
})
test("mode shortcuts honor flush refusal and leave ordinary editable letters alone", blockProfile([]), () => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  const bridge = installSimTestBridge(window)
  bridge.flush = () => false
  render(
    <VisualTweakProvider type={bannerType} view="desktop">
      <Values />
    </VisualTweakProvider>
  )
  act(() =>
    window.dispatchEvent(
      new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
    )
  )
  fireEvent.keyDown(document.body, { key: "i" })
  expect(screen.getByLabelText("Simulator mode")).toHaveTextContent("edit")
  bridge.flush = () => true
  fireEvent.keyDown(screen.getByLabelText("Ordinary letters"), { key: "i" })
  expect(screen.getByLabelText("Simulator mode")).toHaveTextContent("edit")
  fireEvent.keyDown(document.body, { key: "i" })
  expect(screen.getByLabelText("Simulator mode")).toHaveTextContent("preview")
})

test.each(["save-refused", "undo-refused", "undo-succeeds"] as const)(
  "dirty sample continuity through source Save/Undo: %s", blockProfile([]),
  async (outcome) => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.resetAllMocks()
    const target = {
      loc: "components/blocks/hero.tsx:11:5",
      tag: "section",
      sourceHash: "before-source",
      sourceClassTokens: ["lg:[&&&]:pt-4"],
      editable: true,
      templateWide: false,
      label: "Hero section",
      path: "primary",
    }
    const afterTarget = {
      ...target,
      sourceHash: "after-source",
      sourceClassTokens: ["lg:[&&&]:pt-8"],
    }
    vi.mocked(applySpacingBatchAction).mockResolvedValue(
      outcome === "save-refused"
        ? { ok: false, error: "Source changed before Save." }
        : {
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
            checkpointId: "saved-checkpoint",
            sourceHash: afterTarget.sourceHash,
            targets: [afterTarget],
            diffs: [
              {
                target: target.loc,
                tag: target.tag,
                scope: "desktop",
                group: "spacing:pt",
                before: "lg:[&&&]:pt-4",
                after: "lg:[&&&]:pt-8",
              },
            ],
          }
    )
    vi.mocked(undoSpacingBatchAction).mockResolvedValue(
      outcome === "undo-refused"
        ? { ok: false, error: "Source changed after Save." }
        : {
            ok: true,
            files: ["components/blocks/hero.tsx"],
            version: 2,
            sourceHash: target.sourceHash,
            previousSourceHash: afterTarget.sourceHash,
            targets: [target],
          }
    )
    const bridge = installSimTestBridge(window)
    bridge.fields = sampleFields(createSampleBlock(bannerType))
    bridge.editorSessionId = () => "editor"
    let callbacks: SimFrameCallbacks | null = null
    bridge.connect = (id, next) => {
      bridge.sessionId = id
      callbacks = next
    }
    let current!: ReturnType<typeof useVisualTweak>
    function Capture() {
      const value = useVisualTweak()
      useLayoutEffect(() => {
        current = value
      }, [value])
      return (
        <>
          <Values />
          <VisualTweakSaveBar /><SavedAppearanceUndo />
        </>
      )
    }
    render(
      <VisualTweakProvider type={bannerType} view="desktop">
        <Capture />
      </VisualTweakProvider>
    )
    act(() =>
      window.dispatchEvent(
        new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
      )
    )
    await act(async () => {})
    const dirty = "Unsaved Montréal sample"
    expect(current.samples["primary.eyebrow"]).not.toBe(dirty)
    act(() => {
      expect(
        callbacks!.change({
          generation: bridge.generation,
          sessionId: bridge.sessionId,
          editorSessionId: "editor",
          revision: 1,
          path: "primary.eyebrow",
          value: dirty,
          selection: null,
        })
      ).toBe(true)
      current.setEdit(target.loc, "pt", {
        suffix: "8",
        valueRem: 2,
        target,
      })
    })
    const storageKey = sampleStorageKey(
      bannerType,
      "default",
      "en",
      "default"
    )
    const expectDirty = async () => {
      expect(current.samples["primary.eyebrow"]).toBe(dirty)
      expect(screen.getByLabelText("Active sample")).toHaveTextContent(dirty)
      await waitFor(() =>
        expect(
          JSON.parse(window.localStorage.getItem(storageKey) ?? "{}")[
            "primary.eyebrow"
          ]
        ).toBe(dirty)
      )
    }
    await expectDirty()
    expect(applySpacingBatchAction).not.toHaveBeenCalled()
    expect(undoSpacingBatchAction).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole("button", { name: "Save appearance changes" })
    )
    await waitFor(() => expect(applySpacingBatchAction).toHaveBeenCalledOnce())
    await waitFor(() => expect(current.saving).toBe(false))
    expect(current.samples["primary.eyebrow"]).toBe(dirty)
    expect(vi.mocked(applySpacingBatchAction).mock.calls[0][0].edits).toEqual([
      expect.objectContaining({
        target: target.loc,
        sourceHash: target.sourceHash,
        next: "lg:[&&&]:pt-8",
      }),
    ])
    expect(vi.mocked(applySpacingBatchAction).mock.calls[0][0].samples).toEqual({ sourceHash: "sample-hash", edits: [expect.objectContaining({locale:"en", path:"primary.eyebrow",value:dirty})] })
    if (outcome === "save-refused") {
      await expectDirty()
      expect(current.editCount).toBe(2)
      expect(current.savedCheckpoint).toBeNull()
      expect(undoSpacingBatchAction).not.toHaveBeenCalled()
      return
    }
    expect(current.editCount).toBe(0)
    expect(window.localStorage.getItem(storageKey)).toBeNull()
    expect(current.savedCheckpoint?.id).toBe("saved-checkpoint")
    fireEvent.click(
      screen.getByRole("button", { name: "Undo saved appearance changes" })
    )
    await waitFor(() =>
      expect(undoSpacingBatchAction).toHaveBeenCalledExactlyOnceWith({
        type: bannerType,
        checkpointId: "saved-checkpoint",
      })
    )
    await waitFor(() => expect(current.saving).toBe(false))
    expect(current.samples["primary.eyebrow"]).toBe(outcome === "undo-refused" ? dirty : "What's new")
    expect(window.localStorage.getItem(storageKey)).toBeNull()
    expect(current.savedCheckpoint?.id ?? null).toBe(
      outcome === "undo-refused" ? "saved-checkpoint" : null
    )
    expect(applySpacingBatchAction).toHaveBeenCalledTimes(1)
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


test.each(["en", "fr"] as const)("%s text-only Review Save clears its draft, captures picture and Undo restores the sample", blockProfile([]), async (locale) => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.clearAllMocks()
  const { captureBlockThumbnail } = await import("./actions")
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ok:true,applied:1,skipped:0,results:[],files:["convex/lib/blocks/hero.ts"],version:1,checkpointId:"text-only",sourceHash:"renderer",sampleSourceHash:"saved-sample",targets:[],diffs:[]})
  vi.mocked(undoSpacingBatchAction).mockResolvedValue({ok:true,files:["convex/lib/blocks/hero.ts"],version:2,sourceHash:"renderer",previousSourceHash:"renderer",sampleSourceHash:"sample-hash",targets:[]})
  const bridge=installSimTestBridge(window)
  bridge.fields=sampleFields(createSampleBlock(bannerType,{locale}))
  bridge.editorSessionId=()=>"text-only"
  let callbacks!:SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>
  bridge.connect=(id,next)=>{bridge.sessionId=id;callbacks=next}
  function Probe(){const value=useVisualTweak();useLayoutEffect(()=>{current=value},[value]);return <><VisualTweakSaveBar /><SavedAppearanceUndo /></>}
  const mounted=render(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
  act(()=>window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED,{detail:bridge})))
  await act(async()=>{})
  const before=current.samples["primary.eyebrow"]
  expect(screen.getByRole("button",{name:"Save appearance changes"})).toBeDisabled()
  act(()=>expect(callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"text-only",revision:1,path:"primary.eyebrow",value:"Sample changed",selection:null})).toBe(true))
  expect(current.editCount).toBe(1)
  const review=screen.getByRole("button",{name:"Save appearance changes"})
  expect(review).toBeEnabled()
  const save=screen.getByRole("button",{name:"Save appearance changes"})
  expect(save).toBeEnabled()
  await act(async()=>{await current.save()})
  expect(applySpacingBatchAction).toHaveBeenCalledExactlyOnceWith({type:bannerType,edits:[],samples:{sourceHash:"sample-hash",edits:[expect.objectContaining({locale,path:"primary.eyebrow",value:"Sample changed"})]}})
  expect(captureBlockThumbnail).toHaveBeenCalledExactlyOnceWith(bannerType, "text-only")
  expect(current.editCount).toBe(0)
  expect(window.localStorage.getItem(sampleStorageKey(bannerType,"default",locale,"default"))).toBeNull()
  // Words that are not saved keep the file: this Undo would take them away.
  const type=(revision:number,value:string)=>act(()=>expect(callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"text-only",revision,path:"primary.eyebrow",value,selection:null})).toBe(true))
  const whole=()=>screen.getByRole("button",{name:"Undo saved appearance changes"})
  type(2,"Newer words")
  expect(whole()).toBeDisabled()
  type(3,"Sample changed")
  expect(whole()).toBeEnabled()
  // Words typed while the file goes back stay, as unsaved words.
  let answer!:()=>void
  const undone=await undoSpacingBatchAction({type:bannerType,checkpointId:"text-only"})
  vi.mocked(undoSpacingBatchAction).mockImplementationOnce(()=>new Promise((resolve)=>{answer=()=>resolve(undone)}))
  let undoing!:Promise<unknown>
  act(()=>{undoing=Promise.resolve(current.undoSaved())})
  type(4,"Typed meanwhile")
  await act(async()=>{answer();await undoing})
  expect(current.samples["primary.eyebrow"]).toBe("Typed meanwhile")
  expect(current.editCount).toBe(1)
  type(5,before)
  expect(current.samples["primary.eyebrow"]).toBe(before)
  expect(current.editCount).toBe(0)
  document.documentElement.lang=locale
  act(()=>expect(callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"text-only",revision:6,path:"primary.eyebrow",value:"Refused sample",selection:null})).toBe(true))
  vi.mocked(applySpacingBatchAction).mockResolvedValueOnce({ok:false,error:"Internal sample diagnostic"})
  await act(async()=>{await current.save()})
  expect(current.status?.message).toBe(locale==="fr"?"Impossible d’enregistrer les modifications. Rechargez la page avant de réessayer.":"Your changes could not be saved. Reload the page before trying again.")
  expect(current.editCount).toBe(1)
  document.documentElement.lang="en"
  mounted.unmount()
})

test.each(["en", "fr"] as const)("%s reload retains both saved Undo receipts, including a mixed sample Save", blockProfile([]), async (locale) => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.clearAllMocks()
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType, { locale }))
  bridge.editorSessionId = () => "saved-chain"
  const target = { loc: "components/blocks/hero.tsx:11:5", tag: "section", sourceHash: "source-0", sourceClassTokens: ["lg:[&&&]:pt-4"], editable: true, templateWide: false, label: "Hero", path: "primary" }
  bridge.targets = [target]
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return <><VisualTweakSaveBar /><SavedAppearanceUndo /></> }
  const tree = <VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>
  let mounted = render(tree)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  await act(async () => {})
  const sampleBefore = current.samples["primary.eyebrow"]
  for (const step of [1, 2]) {
    const before = { ...target, sourceHash: `source-${step - 1}`, sourceClassTokens: [step === 1 ? "lg:[&&&]:pt-4" : "lg:[&&&]:pt-8"] }
    const after = { ...target, sourceHash: `source-${step}`, sourceClassTokens: [step === 1 ? "lg:[&&&]:pt-8" : "lg:[&&&]:pt-12"] }
    vi.mocked(applySpacingBatchAction).mockResolvedValueOnce({ ok: true, applied: 1, skipped: 0, results: [{ id: JSON.stringify([target.loc, "desktop", "spacing:pt"]), status: "applied" }], files: ["components/blocks/hero.tsx"], version: step, checkpointId: `save-${step}`, sourceHash: after.sourceHash, targets: [after], diffs: [] })
    act(() => current.setEdit(target.loc, "pt", { suffix: step === 1 ? "8" : "12", valueRem: step === 1 ? 2 : 3, target: before }))
    if (locale === "fr" && step === 2) act(() => { expect(callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "saved-chain", revision: 1, path: "primary.eyebrow", value: "Sample changed", selection: null })).toBe(true) })
    await act(async () => { await current.save() })
    expect(current.savedCheckpoint?.id).toBe(`save-${step}`)
    expect(current.editCount).toBe(0)
  }
  if (locale === "fr") expect(vi.mocked(applySpacingBatchAction).mock.lastCall?.[0].samples?.edits).toEqual([expect.objectContaining({ locale, path: "primary.eyebrow", value: "Sample changed" })])
  mounted.unmount()
  window.history.replaceState(null, "", `/admin/blocks/reload-${crypto.randomUUID()}`)
  mounted = render(tree)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  await act(async () => {})
  expect(current.savedCheckpoint?.id).toBe("save-2")
  // Refusal must keep the complete chain for a later valid retry.
  vi.mocked(undoSpacingBatchAction).mockResolvedValueOnce({ ok: false, error: "Foreign source change" })
  await act(async () => { await current.undoSaved() })
  expect(current.savedCheckpoint?.id).toBe("save-2")
  for (const step of [2, 1]) {
    vi.mocked(undoSpacingBatchAction).mockResolvedValueOnce({ ok: true, files: [], version: 3 + step, sourceHash: `source-${step - 1}`, previousSourceHash: `source-${step}`, targets: [], picturesRestored: true })
    await act(async () => { await current.undoSaved() })
    expect(undoSpacingBatchAction).toHaveBeenLastCalledWith({ type: bannerType, checkpointId: `save-${step}` })
    expect(current.savedCheckpoint?.id ?? null).toBe(step === 2 ? "save-1" : null)
    if (locale === "fr") expect(current.samples["primary.eyebrow"]).toBe(sampleBefore)
  }
  expect(window.sessionStorage.getItem("block-save-checkpoint:screen-banner")).toBeNull()
  mounted.unmount()
})

test.each(["success", "failure", "rejection"] as const)("combined Save stays busy until picture capture settles: %s", blockProfile([]), async (outcome) => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.clearAllMocks()
  const { captureBlockThumbnail } = await import("./actions")
  const { readSampleSourceAction } = await import("./read-renderer-source")
  vi.mocked(readSampleSourceAction).mockResolvedValue({ok:true,sourceHash:"sample-hash"})
  let settle!: () => void
  vi.mocked(captureBlockThumbnail).mockImplementationOnce(() => new Promise((resolve,reject) => {
    settle=()=>outcome==="rejection"?reject(Error("Capture unavailable")):resolve(outcome==="success"?{ok:true,before:{desktop:true,mobile:true},version:1}:{ok:false,error:"Capture unavailable"})
  }))
  const target={loc:"components/blocks/hero.tsx:11:5",tag:"section",sourceHash:"before-source",sourceClassTokens:["lg:[&&&]:pt-4"],editable:true,templateWide:false,label:"Hero section",path:"primary"}
  const afterTarget={...target,sourceHash:"after-source",sourceClassTokens:["lg:[&&&]:pt-8"]}
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ok:true,applied:1,skipped:0,results:[{id:JSON.stringify([target.loc,"desktop","spacing:pt"]),status:"applied"}],files:["components/blocks/hero.tsx","convex/lib/blocks/hero.ts"],version:1,checkpointId:"capture-pending",sourceHash:"after-source",sampleSourceHash:"after-sample",targets:[afterTarget],diffs:[{target:target.loc,tag:target.tag,scope: "desktop",group:"spacing:pt",before:"lg:[&&&]:pt-4",after:"lg:[&&&]:pt-8"}]})
  const bridge=installSimTestBridge(window)
  bridge.fields=sampleFields(createSampleBlock(bannerType))
  bridge.editorSessionId=()=>"capture-pending"
  let callbacks!:SimFrameCallbacks,current!:ReturnType<typeof useVisualTweak>
  bridge.connect=(id,next)=>{bridge.sessionId=id;callbacks=next}
  function Probe(){const value=useVisualTweak();useLayoutEffect(()=>{current=value},[value]);return <><VisualTweakSaveBar /><SavedAppearanceUndo /></>}
  const mounted=render(<VisualTweakProvider type={bannerType} view="desktop"><Probe /></VisualTweakProvider>)
  act(()=>window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED,{detail:bridge})))
  await act(async()=>{})
  act(()=>{
    callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"capture-pending",revision:1,path:"primary.eyebrow",value:"Saved sample",selection:null})
    current.setEdit(target.loc,"pt",{suffix:"8",valueRem:2,target})
  })
  let completion:unknown
  act(()=>{completion=current.save()})
  await waitFor(()=>expect(captureBlockThumbnail).toHaveBeenCalledOnce())
  try {
    expect(current.savedCheckpoint?.id).toBe("capture-pending")
    expect(current.saving).toBe(true)
    expect(screen.getByRole("button",{name:"Undo saved appearance changes"})).toBeDisabled()
    await act(async()=>{await current.undoSaved();await current.save()})
    expect(undoSpacingBatchAction).not.toHaveBeenCalled()
    expect(applySpacingBatchAction).toHaveBeenCalledOnce()
    act(()=>{callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"capture-pending",revision:2,path:"primary.eyebrow",value:"Newer sample",selection:null})})
  } finally {
    await act(async()=>{settle();await completion})
  }
  expect(current.saving).toBe(false)
  expect(current.savedCheckpoint?.id).toBe("capture-pending")
  expect(current.edits).toEqual({})
  expect(current.samples["primary.eyebrow"]).toBe("Newer sample")
  expect(current.editCount).toBe(1)
  expect(screen.getByRole("button",{name:"Undo saved appearance changes"})).toBeDisabled()
  mounted.unmount()
})


test("clean opening is checked before edits: field reconnect never prompts, fresh opening prompts once", blockProfile([]), async () => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/admin/blocks/hero-recovery-regression")
  let callbacks: SimFrameCallbacks | undefined
  const configure = () => {
    const bridge = installSimTestBridge(window)
    bridge.fields = sampleFields(createSampleBlock(bannerType))
    bridge.editorSessionId = () => "editor"
    bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
    return bridge
  }
  let bridge = configure()
  const mounted = render(<VisualTweakProvider type={bannerType} view="desktop"><Values /></VisualTweakProvider>)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  await waitFor(() => expect(callbacks).toBeDefined())
  act(() => expect(callbacks!.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "editor", revision: 1, path: "primary.eyebrow", value: "Kept temporary edit", selection: null })).toBe(true))
  const key = sampleStorageKey(bannerType, "default", "en", "default")
  await waitFor(() => expect(window.localStorage.getItem(key)).toContain("Kept temporary edit"))
  delete (window as SimFrameWindow).__formulacmsSimFrame
  bridge = configure()
  bridge.generation = "reconnected"
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  window.history.pushState(null, "", "/admin/blocks")
  mounted.unmount()
  window.history.pushState(null, "", "/admin/blocks/hero-recovery-regression")
  render(<VisualTweakProvider type={bannerType} view="desktop"><Values /></VisualTweakProvider>)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("Unsaved changes")
  fireEvent.click(screen.getByRole("button", { name: "Keep" }))
  delete (window as SimFrameWindow).__formulacmsSimFrame
  bridge = configure()
  bridge.generation = "reconnected-again"
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
})

test("H5 Save agrees with its checkpoint: empty sample plus spacing saves spacing only", blockProfile([]), async () => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.clearAllMocks()
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType))
  bridge.editorSessionId = () => "empty-save"
  const target = {loc:"components/blocks/hero.tsx:11:5",tag:"section",sourceHash:"source-0",sourceClassTokens:["lg:[&&&]:pt-4"],editable:true,templateWide:false,label:"Hero",path:"primary"}
  bridge.targets = [target]
  let callbacks!:SimFrameCallbacks, current!:ReturnType<typeof useVisualTweak>
  bridge.connect = (id,next) => { bridge.sessionId=id; callbacks=next }
  function Probe() { const value=useVisualTweak(); useLayoutEffect(()=>{current=value},[value]); return null }
  const mounted = render(<VisualTweakProvider type={bannerType} view="desktop"><Probe /></VisualTweakProvider>)
  act(()=>window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED,{detail:bridge})))
  await act(async()=>{})
  const before=current.samples["primary.eyebrow"]
  act(()=>{callbacks.change({generation:bridge.generation,sessionId:bridge.sessionId,editorSessionId:"empty-save",revision:1,path:"primary.eyebrow",value:"",selection:null});current.setEdit(target.loc,"pt",{suffix:"8",valueRem:2,target})})
  vi.mocked(applySpacingBatchAction).mockResolvedValueOnce({ok:true,applied:1,skipped:0,results:[{id:JSON.stringify([target.loc,"desktop","spacing:pt"]),status:"applied"}],files:["components/blocks/hero.tsx"],version:1,checkpointId:"empty-save",sourceHash:"source-1",targets:[{...target,sourceHash:"source-1",sourceClassTokens:["lg:[&&&]:pt-8"]}],diffs:[]})
  await act(async()=>{await current.save()})
  const payload=vi.mocked(applySpacingBatchAction).mock.lastCall![0]
  expect(payload.edits).toHaveLength(1)
  expect(payload.samples).toBeUndefined()
  expect(current.editCount).toBe(0)
  expect(before).toBeTruthy()
  mounted.unmount()
})

test("H5 a stored draft containing only empty text does not trigger recovery", blockProfile([]), async () => {
  window.localStorage.clear(); window.sessionStorage.clear()
  window.localStorage.setItem(sampleStorageKey(bannerType,"default","en","default"),JSON.stringify({"primary.eyebrow":"  "}))
  const bridge=installSimTestBridge(window)
  bridge.fields=sampleFields(createSampleBlock(bannerType))
  render(<VisualTweakProvider type={bannerType} view="desktop"><Values /></VisualTweakProvider>)
  act(()=>window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED,{detail:bridge})))
  await act(async()=>{})
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  expect(screen.getByLabelText("Active sample")).not.toHaveTextContent(/^\s*$/)
})


test.each(["en", "fr"])("review: recovered %s sample retains field provenance through reload", blockProfile([]), async (locale) => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "old-source" })
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ ok: false, error: "Source changed" })
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>
  const connect = () => {
    const bridge = installSimTestBridge(window)
    bridge.fields = sampleFields(createSampleBlock(bannerType))
    bridge.editorSessionId = () => "editor"
    bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
    return bridge
  }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
  let bridge = connect()
  const mounted = render(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  await act(async () => {})
  act(() => callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "editor", revision: 1, path: "primary.eyebrow", value: "Draft text", selection: null }))
  const key = sampleStorageKey(bannerType, "default", locale, "default")
  await waitFor(() => expect(window.localStorage.getItem(key)).toContain("Draft text"))
  window.history.pushState(null, "", "/admin/blocks")
  mounted.unmount()
  delete (window as SimFrameWindow).__formulacmsSimFrame
  window.history.pushState(null, "", "/admin/blocks/hero-review-recovery")
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "new-source" })
  bridge = connect()
  const reopened = render(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  fireEvent.click(await screen.findByRole("button", { name: "Keep" }))
  reopened.rerender(<VisualTweakProvider type={bannerType} view="desktop" locale={locale === "en" ? "fr" : "en"}><Probe /></VisualTweakProvider>)
  await act(async () => {})
  reopened.rerender(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
  await act(async () => {})
  act(() => callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "editor", revision: 1, path: "primary.eyebrow", value: "Changed draft", selection: null }))
  act(() => current.undo())
  act(() => current.redo())
  await act(async () => { await current.save() })
  expect(vi.mocked(applySpacingBatchAction).mock.lastCall?.[0].samples?.sourceHash).toBe("new-source")
  expect(vi.mocked(applySpacingBatchAction).mock.lastCall?.[0].samples?.edits[0].expected).toBe(buildSamplePresets(bannerType, bridge.fields, locale).default["primary.eyebrow"])
  expect(window.localStorage.getItem(key)).toContain("Changed draft")
})

test.each(["en", "fr"])("review: legacy %s sample draft without a revision is refused", blockProfile([]), async (locale) => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "current-source" })
  const key = sampleStorageKey(bannerType, "default", locale, "default")
  window.localStorage.setItem(key, JSON.stringify({ "primary.eyebrow": "Recovered draft" }))
  let current!: ReturnType<typeof useVisualTweak>
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType))
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return <VisualTweakSaveBar /> }
  render(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  fireEvent.click(await screen.findByRole("button", { name: "Keep" }))
  await waitFor(() => expect(current.editCount).toBeGreaterThan(0))
  await act(async () => { await current.save() })
  expect(applySpacingBatchAction).not.toHaveBeenCalled()
  expect(window.localStorage.getItem(key)).toContain("Recovered draft")
})

test.each(["en", "fr"])("repair2 %s: alternating languages, Undo and a cleared draft do not pin old revisions", blockProfile([]), async (first) => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  let hash = "revision-0", saves = 0
  vi.mocked(readSampleSourceAction).mockImplementation(async () => ({ ok: true, sourceHash: hash }))
  vi.mocked(applySpacingBatchAction).mockImplementation(async (input) => {
    if (input.samples?.sourceHash !== hash) return { ok: false, error: "The sample source changed. Reload before saving." }
    hash = `revision-${++saves}`
    return { ok: true, applied: 0, skipped: 0, results: [], files: ["convex/lib/blocks/hero.ts"], version: saves, checkpointId: `checkpoint-${saves}`, sourceHash: "renderer", sampleSourceHash: hash, targets: [], diffs: [] }
  })
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType))
  bridge.editorSessionId = () => "repair2"
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>, revision = 0
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
  const tree = (locale: string) => <VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>
  const mounted = render(tree(first))
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  const change = (value: string) => act(() => { expect(callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "repair2", revision: ++revision, path: "primary.eyebrow", value, selection: null })).toBe(true) })
  for (const [index, locale] of [first, first === "en" ? "fr" : "en", first].entries()) {
    mounted.rerender(tree(locale)); await act(async () => {})
    change(`Draft ${index}`)
    await act(async () => { await current.save() })
    expect(saves).toBe(index + 1)
  }
  vi.mocked(undoSpacingBatchAction).mockResolvedValue({ ok: true, files: [], version: 4, sourceHash: "renderer", previousSourceHash: "renderer", sampleSourceHash: "revision-2", targets: [], picturesRestored: true })
  hash = "revision-2"
  await act(async () => { await current.undoSaved() })
  change("After undo")
  await act(async () => { await current.save() })
  expect(saves).toBe(4)
  const clean = current.samples["primary.eyebrow"]!
  change("Temporary"); change(clean)
  mounted.rerender(tree(first === "en" ? "fr" : "en")); await act(async () => {})
  change("Other language again"); await act(async () => { await current.save() })
  mounted.rerender(tree(first)); await act(async () => {})
  change("After clearing"); await act(async () => { await current.save() })
  expect(saves).toBe(6)
  mounted.unmount()
})

test.each(["en", "fr"])("repair2 %s: quick typing before the opening and language reads settle saves", blockProfile([]), async (first) => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  let settle!: (value: { ok: true; sourceHash: string }) => void
  vi.mocked(readSampleSourceAction).mockImplementation(() => new Promise(resolve => { settle = resolve }))
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ ok: false, error: "Test leaves the draft intact" })
  const bridge = installSimTestBridge(window)
  bridge.fields = sampleFields(createSampleBlock(bannerType)); bridge.editorSessionId = () => "quick"
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>, revision = 0
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
  const tree = (locale: string) => <VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>
  const mounted = render(tree(first)); act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  for (const locale of [first, first === "en" ? "fr" : "en"]) {
    mounted.rerender(tree(locale))
    act(() => { callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "quick", revision: ++revision, path: "primary.eyebrow", value: `Quick ${locale}`, selection: null }) })
    if (settle) await act(async () => { settle({ ok: true, sourceHash: "fresh" }) })
    let completion: unknown
    await act(async () => { completion = current.save(); await Promise.resolve() })
    await act(async () => { settle({ ok: true, sourceHash: "fresh" }); await completion })
    expect(vi.mocked(applySpacingBatchAction).mock.lastCall?.[0].samples?.sourceHash).toBe("fresh")
  }
  mounted.unmount()
})

test.each(["en", "fr"])("repair2 %s: recovery class guard for plain, rich text and item values", blockProfile([]), async locale => {
  const { patchSampleValues } = await import("@/lib/blocks/authoring/sample-values")
  const { writeSampleStorage } = await import("./sim-sample-state")
  for (const path of ["primary.eyebrow", "primary.description", "items.0.label"]) {
    window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
    window.history.replaceState(null, "", `/admin/blocks/recovery-class-${crypto.randomUUID()}`)
    const block = createSampleBlock(bannerType, { locale })
    const fields = sampleFields(block)
    const defaults = buildSamplePresets(bannerType, fields, locale).default
    const field = fields.find(field => field.path === path)!
    const draft = field.contract === "plain" ? "Recovered draft" : JSON.stringify(buildPMDocForContract("Recovered draft", { contract: field.contract }))
    // Match the type + primary identity of a real block definition.
    const source = `const definition = ${JSON.stringify({ type: bannerType, primary: {}, preview: block, localizedSample: { fr: Object.fromEntries(Object.entries(defaults).map(([path, value]) => [path.replace(/\.(\d+)(?=\.|$)/g, "[$1]"), value])) } })}`
    let file = patchSampleValues(source, [{ locale, path, value: "Changed elsewhere" }])
    const before = file
    const key = sampleStorageKey(bannerType, "default", locale, "default")
    writeSampleStorage(window.localStorage, key, { [path]: draft }, fields, undefined, { [path]: defaults[path] })
    const stored = window.localStorage.getItem(key)
    vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "fresh-current-revision" })
    vi.mocked(applySpacingBatchAction).mockImplementation(async input => {
      try { file = patchSampleValues(file, input.samples!.edits); throw Error("stale draft was written") }
      catch (error) { return { ok: false, error: (error as Error).message } }
    })
    const bridge = installSimTestBridge(window); bridge.fields = fields
    let current!: ReturnType<typeof useVisualTweak>
    function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
    const mounted = render(<VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>)
    act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
    fireEvent.click(await screen.findByRole("button", { name: "Keep" }))
    await act(async () => { await current.save() })
    expect(applySpacingBatchAction).toHaveBeenCalledOnce()
    expect(current.status?.message).toBe("Your changes could not be saved. Reload the page before trying again.")
    expect(file).toBe(before)
    expect(window.localStorage.getItem(key)).toBe(stored)
    act(() => { current.discard() })
    expect(window.localStorage.getItem(key)).toBeNull()
    mounted.unmount()
  }
})

test.each(["en", "fr"])("repair2 %s: draft both languages before saving each", blockProfile([]), async first => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "fresh" })
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ ok: true, applied: 0, skipped: 0, results: [], files: [], version: 1, checkpointId: "both", sourceHash: "renderer", sampleSourceHash: "new", targets: [], diffs: [] })
  const bridge = installSimTestBridge(window); bridge.fields = sampleFields(createSampleBlock(bannerType)); bridge.editorSessionId = () => "both"
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>, revision = 0
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
  const tree = (locale: string) => <VisualTweakProvider type={bannerType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>
  const mounted = render(tree(first)); act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  const locales = [first, first === "en" ? "fr" : "en"]
  for (const locale of locales) {
    mounted.rerender(tree(locale)); await act(async () => {})
    act(() => { callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "both", revision: ++revision, path: "primary.eyebrow", value: `Both ${locale}`, selection: null }) })
  }
  for (const locale of locales) {
    mounted.rerender(tree(locale)); await act(async () => {})
    expect(current.samples["primary.eyebrow"]).toBe(`Both ${locale}`)
    await act(async () => { await current.save() })
    expect(vi.mocked(applySpacingBatchAction).mock.lastCall?.[0].samples?.edits[0]).toMatchObject({ locale, value: `Both ${locale}`, expected: buildSamplePresets(bannerType, bridge.fields, locale).default["primary.eyebrow"] })
    expect(current.editCount).toBe(0)
  }
  mounted.unmount()
})

test.each(["en", "fr"])("repair2 %s: Undo from the other language rebases the persisted draft without certifying legacy values", blockProfile([]), async locale => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "fresh" })
  vi.mocked(applySpacingBatchAction).mockResolvedValue({ ok: true, applied: 0, skipped: 0, results: [], files: [], version: 1, checkpointId: "cross-undo", sourceHash: "renderer", sampleSourceHash: "saved", targets: [], diffs: [] })
  vi.mocked(undoSpacingBatchAction).mockResolvedValue({ ok: true, files: [], version: 2, sourceHash: "renderer", previousSourceHash: "renderer", sampleSourceHash: "original", targets: [], picturesRestored: true })
  const bridge = installSimTestBridge(window); bridge.fields = sampleFields(createSampleBlock(bannerType)); bridge.editorSessionId = () => "cross-undo"
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>, revision = 0
  bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return null }
  const tree = (language: string) => <VisualTweakProvider type={bannerType} view="desktop" locale={language}><Probe /></VisualTweakProvider>
  const mounted = render(tree(locale)); act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  const original = current.samples["primary.eyebrow"]
  const change = (value: string) => act(() => { callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "cross-undo", revision: ++revision, path: "primary.eyebrow", value, selection: null }) })
  change("Saved value"); await act(async () => { await current.save() })
  change("Pending value")
  const key = sampleStorageKey(bannerType, "default", locale, "default")
  expect(JSON.parse(window.localStorage.getItem(key)!).__expected["primary.eyebrow"]).toBe("Saved value")
  mounted.rerender(tree(locale === "en" ? "fr" : "en")); await act(async () => {})
  await act(async () => { await current.undoSaved() })
  expect(JSON.parse(window.localStorage.getItem(key)!).__expected["primary.eyebrow"]).toBe(original)
  expect(JSON.parse(window.localStorage.getItem(key)!)["primary.eyebrow"]).toBe("Pending value")
  mounted.unmount()
  window.history.replaceState(null, "", `/admin/blocks/legacy-undo-${crypto.randomUUID()}`)
  window.localStorage.setItem(key, JSON.stringify({ "primary.eyebrow": "Unknown draft", __sourceHash: "legacy" }))
  window.sessionStorage.setItem("block-save-checkpoint:screen-banner", JSON.stringify([{ id: "legacy-undo", diffs: [], sampleScope: JSON.stringify([bannerType, "default", locale]), sampleDefaults: { default: { "primary.eyebrow": original } } }]))
  const legacy = render(tree(locale))
  act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  fireEvent.click(await screen.findByRole("button", { name: "Keep" }))
  legacy.rerender(tree(locale === "en" ? "fr" : "en")); await act(async () => {})
  await act(async () => { await current.undoSaved() })
  expect(JSON.parse(window.localStorage.getItem(key)!).__expected?.["primary.eyebrow"]).toBeUndefined()
  legacy.rerender(tree(locale)); await act(async () => {})
  const writes = vi.mocked(applySpacingBatchAction).mock.calls.length
  await act(async () => { await current.save() })
  expect(applySpacingBatchAction).toHaveBeenCalledTimes(writes)
  act(() => { current.discard() })
  expect(window.localStorage.getItem(key)).toBeNull()
  legacy.unmount()
})


// Exercise the provider boundary with a definition revision arriving on a new
// frame, as HMR does. The writer double checks literal per-field expectations.
test.each(["en", "fr"].flatMap((locale) =>
  ["clean", "same-field", "other-field", "history", "own-save", "save-race", "undo-saved"].map((scenario) => ({ locale, scenario }))
))("outside edit: $locale / $scenario", { ...blockProfile([]), timeout: 4900 }, async ({ locale, scenario }) => {
  window.localStorage.clear(); window.sessionStorage.clear(); vi.resetAllMocks()
  const { captureBlockThumbnail } = await import("./actions")
  vi.mocked(captureBlockThumbnail).mockResolvedValue({ ok: true, before: { desktop: true, mobile: true }, version: 1 })
  vi.mocked(readSampleSourceAction).mockResolvedValue({ ok: true, sourceHash: "fresh-file" })
  const originalFields = sampleFields(createSampleBlock(articleType, { locale }))
  const original = buildSamplePresets(articleType, originalFields, locale).default
  const file = { ...original }
  const doc = (text: string, contract: "title" | "full") => JSON.stringify(buildPMDocForContract(text, { contract }))
  const outside = doc(`Developer body ${locale}`, "full")
  const typedBody = doc(`Typed body ${locale}`, "full")
  const typedHeading = doc(`Typed heading ${locale}`, "title")
  vi.spyOn(samplePresets, "buildSamplePresets").mockImplementation(() => ({ default: { ...file } }))
  const target = { loc: "components/blocks/rich-text.tsx:8:5", tag: "section", sourceHash: "renderer-before", sourceClassTokens: ["lg:[&&&]:pt-4"], editable: true, templateWide: false, label: "Rich text", path: "primary" }
  const afterTarget = { ...target, sourceHash: "renderer-after", sourceClassTokens: ["lg:[&&&]:pt-8"] }
  vi.mocked(applySpacingBatchAction).mockImplementation(async (input) => {
    if (input.samples?.edits.some((edit) => file[edit.path] !== edit.expected)) return { ok: false, error: "Source changed" }
    for (const edit of input.samples?.edits ?? []) file[edit.path] = edit.value
    return { ok: true, applied: input.edits.length + (input.samples?.edits.length ?? 0), skipped: 0,
      results: input.edits.map((edit) => ({ id: JSON.stringify([edit.target, edit.scope, edit.group]), status: "applied" as const })),
      files: ["components/blocks/rich-text.tsx"], version: 1, checkpointId: "outside-checkpoint", sourceHash: afterTarget.sourceHash,
      targets: [afterTarget], diffs: input.edits.length ? [{ target: target.loc, tag: target.tag, scope: "desktop", group: "spacing:pt", before: "lg:[&&&]:pt-4", after: "lg:[&&&]:pt-8" }] : [],
    }
  })
  vi.mocked(undoSpacingBatchAction).mockResolvedValue({ ok: true, files: ["components/blocks/rich-text.tsx"], version: 2, sourceHash: target.sourceHash, previousSourceHash: afterTarget.sourceHash, targets: [target] })
  let callbacks!: SimFrameCallbacks, current!: ReturnType<typeof useVisualTweak>, revision = 0
  let lastInput: Parameters<import("./sim-frame-bridge").SimFrameBridge["replace"]>[0] | undefined
  let generation = 0
  const configure = () => {
    delete (window as SimFrameWindow).__formulacmsSimFrame
    const bridge = installSimTestBridge(window)
    bridge.generation = `outside-${++generation}`
    bridge.fields = originalFields.map((field) => ({ ...field, value: file[field.path] }))
    bridge.targets = [target]
    bridge.editorSessionId = () => "outside-editor"
    bridge.connect = (id, next) => { bridge.sessionId = id; callbacks = next }
    bridge.replace = (input) => { lastInput = input; return true }
    return bridge
  }
  let bridge = configure()
  const signal = () => act(() => window.dispatchEvent(new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })))
  const reconnect = () => { bridge = configure(); signal() }
  const change = (path: string, value: string) => act(() => {
    expect(callbacks.change({ generation: bridge.generation, sessionId: bridge.sessionId, editorSessionId: "outside-editor", revision: ++revision, path, value, selection: null })).toBe(true)
  })
  const padding = () => act(() => current.setEdit(target.loc, "pt", { suffix: "8", valueRem: 2, target }))
  const save = async () => { await act(async () => { await current.save() }) }
  function Probe() { const value = useVisualTweak(); useLayoutEffect(() => { current = value }, [value]); return <VisualTweakSaveBar /> }
  const tree = <VisualTweakProvider type={articleType} view="desktop" locale={locale}><Probe /></VisualTweakProvider>
  let mounted = render(tree)
  signal()
  if (scenario === "save-race") {
    let finishCapture!: () => void
    vi.mocked(captureBlockThumbnail).mockImplementationOnce(() => new Promise((resolve) => {
      finishCapture = () => resolve({ ok: true, before: { desktop: true, mobile: true }, version: 1 })
    }))
    change("primary.heading", typedHeading)
    let completion: unknown
    act(() => { completion = current.save() })
    await waitFor(() => expect(captureBlockThumbnail).toHaveBeenCalledOnce())
    file["primary.body"] = outside
    reconnect()
    await act(async () => { finishCapture(); await completion })
    expect(current.editCount).toBe(0)
    expect(current.samples["primary.body"]).toBe(outside)
  } else if (scenario === "own-save") {
    change("primary.heading", typedHeading)
    await save()
    expect(current.editCount).toBe(0)
    reconnect() // Acknowledge the editor's own definition before the next change.
    expect(current.editCount).toBe(0)
  } else if (scenario === "undo-saved") {
    padding(); await save()
    expect(current.editCount).toBe(0)
  } else if (scenario === "same-field") change("primary.body", typedBody)
  else if (scenario === "other-field" || scenario === "history") change("primary.heading", typedHeading)
  file["primary.body"] = outside
  reconnect()
  const key = sampleStorageKey(articleType, "default", locale, "default")
  if (scenario === "same-field") {
    expect(current.samples["primary.body"]).toBe(typedBody)
    await save()
    expect(current.status?.message).toBe("Your changes could not be saved. Reload the page before trying again.")
    expect(file["primary.body"]).toBe(outside)
    expect(current.samples["primary.body"]).toBe(typedBody)
    expect(JSON.parse(window.localStorage.getItem(key)!).__expected["primary.body"]).toBe(original["primary.body"])
  } else {
    expect(current.samples["primary.body"]).toBe(outside)
    expect(lastInput?.values["primary.body"]).toBe(outside)
    if (scenario === "clean") {
      expect(current.editCount).toBe(0)
      expect(screen.getByRole("button", { name: "Save appearance changes" })).toBeDisabled()
      expect(window.localStorage.getItem(key)).toBeNull()
      padding(); await save()
      expect(vi.mocked(applySpacingBatchAction).mock.lastCall![0].samples).toBeUndefined()
      window.history.pushState(null, "", "/admin/blocks")
      mounted.unmount()
      window.history.pushState(null, "", `/admin/blocks/outside-reload-${crypto.randomUUID()}`)
      bridge = configure(); mounted = render(tree); signal()
      expect(current.editCount).toBe(0)
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    } else {
      if (scenario === "history") {
        act(() => current.undo())
        expect(current.editCount).toBe(0)
        expect(current.samples["primary.body"]).toBe(outside)
        act(() => current.redo())
        expect(current.editCount).toBe(1)
        act(() => current.discard())
        expect(current.editCount).toBe(0)
        reconnect()
        act(() => current.undo())
        expect(current.samples["primary.body"]).toBe(outside)
        expect(current.editCount).toBe(1)
      }
      if (scenario === "undo-saved") {
        await act(async () => { await current.undoSaved() })
        reconnect()
        expect(current.editCount).toBe(0)
      }
      if (scenario === "own-save" || scenario === "save-race" || scenario === "undo-saved") change("primary.heading", doc(`Next heading ${locale}`, "title"))
      await save()
      const edits = vi.mocked(applySpacingBatchAction).mock.lastCall![0].samples!.edits
      expect(edits).toHaveLength(1)
      expect(edits[0]).toMatchObject({ locale, path: "primary.heading", expected: scenario === "own-save" || scenario === "save-race" ? typedHeading : original["primary.heading"] })
      expect(file["primary.body"]).toBe(outside)
      expect(current.editCount).toBe(0)
      expect(window.localStorage.getItem(key)).toBeNull()
    }
  }
  mounted.unmount()
})
