"use client"

import { RICH_TEXT_LINK_CLASSES, RICH_TEXT_PROSE_CLASSES } from "@/lib/rich-text/basic-text-paste"
import {
  cloneElement,
  isValidElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { simulatorTypographyStyles } from "./sim-typography-styles"
import type { TypographyPreviewEdits } from "@/lib/blocks/visual-tweak/typography"
import { BlockList } from "@/components/blocks/block-list"
import { BLOCK_SIM_COMPONENTS } from "@/components/blocks/block-sim-registry"
import { PublicSurface } from "@/lib/site/parts.generated"
import { guardParts } from "../guard-parts"
import { SiteFonts } from "../site-fonts"
import {
  PreviewInlineEditor,
  type PreviewInlineController,
} from "@/components/admin/preview-inline-editor"
import {
  readPreviewClick,
  type PreviewClickPoint,
} from "@/components/admin/rich-text-caret"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import {
  resolvePageOutline,
} from "@/lib/blocks/page-outline"
import { flattenBlockContent } from "@/lib/blocks/flatten-content"
import { drawParts } from "@/lib/blocks/open-parts"
import type { TweakTargetMetadata } from "./tweak-target"
import type { SpacingScreenSizes } from "@/lib/blocks/visual-tweak/responsive-spacing"
import { LinkCovers } from "@/components/admin/link-covers"
import { BlockTargetLayer } from "./block-target-layer"
import { SimSizeReporter } from "./sim-size-reporter"
import {
  canonicalSamplePath,
  canonicalSampleValue,
  retainSampleText,
  projectSamples,
  sampleFields,
  validSampleValue,
  type SampleField,
  type SampleValues,
} from "./sim-sample-state"
import {
  historyIntent,
  postSimMessage,
  SIM_FRAME_SOURCE,
  type SimFrameBridge,
  type SimFrameCallbacks,
  type SimFrameInput,
  type SimFrameWindow,
} from "./sim-frame-bridge"

type Active = {
  field: SampleField
  id: string
  point?: PreviewClickPoint
  value: string
}
/** Same-document editor island; only the parent reducer owns accepted samples. */
export function SimSampleFrame({
  seed,
  context,
  outline,
  targets,
  screenSizes,
}: {
  seed: Block
  context: BlockRenderContext
  outline: ReturnType<typeof resolvePageOutline>
  targets: TweakTargetMetadata[]
  screenSizes?: SpacingScreenSizes
}) {
  const fields = sampleFields(seed)
  const fieldsKey = JSON.stringify(fields)
  const sampleIdentity = JSON.stringify([seed.type, context.locale])
  const [typography, setTypography] = useState<TypographyPreviewEdits>({})
  const [values, setValues] = useState<SampleValues>({})
  const valuesRef = useRef(values)
  const projectedValues = useRef(values)
  const [projectionRevision, setProjectionRevision] = useState(0)
  function publishValues(next: SampleValues) {
    projectedValues.current = next
    setValues(next)
  }
  const [active, setActive] = useState<Active | null>(null)
  const activeRef = useRef(active)
  const [mode, setMode] = useState<"edit" | "preview">("edit")
  const modeRef = useRef(mode)
  const controller = useRef<PreviewInlineController | null>(null)
  const bridgeRef = useRef<SimFrameBridge | null>(null)
  const callbacks = useRef<SimFrameCallbacks | null>(null)
  const editRevision = useRef(0)
  const replayRevision = useRef(-1)
  const resetRevision = useRef(-1)
  function change(value: string, restore?: string) {
    const current = activeRef.current,
      bridge = bridgeRef.current
    if (!current || !bridge || !validSampleValue(current.field, value)) return
    const selection = {
      path: current.field.path,
      from: selected.current.from,
      to: selected.current.to,
    }
    const accepted = callbacks.current?.change({
      generation: bridge.generation,
      sessionId: bridge.sessionId,
      editorSessionId: current.id,
      revision: ++editRevision.current,
      path: current.field.path,
      value,
      restore,
      selection,
    })
    if (!accepted) return
    valuesRef.current = { ...valuesRef.current, [current.field.path]: value }
    publishValues(valuesRef.current)
  }
  const selected = useRef({ from: 1, to: 1 })
  function restoreEmpty() {
    const current = activeRef.current
    if (!current) return
    const value = valuesRef.current[current.field.path] ?? current.value
    const retained = retainSampleText(current.field, value, current.value)
    // Even after native Undo has returned to nonempty text, its redo stack can
    // still contain the refused empty value. End that transient history too.
    change(retained, current.value)
    if (retained !== value) controller.current?.replay(retained)
  }
  function commit(write = true, alreadyFlushed = false) {
    if (write && !alreadyFlushed) controller.current?.flush()
    if (write) restoreEmpty()
    // Changed Reset finishes without publishing the old native document. Old
    // callbacks are invalid before selection/group completion can re-enter us.
    activeRef.current = null
    controller.current = null
    if (!alreadyFlushed) callbacks.current?.groupEnd()
    callbacks.current?.selection?.(null)
    setActive(null)
    if (write) publishValues(valuesRef.current)
  }
  const finishSession = useEffectEvent(
    (write?: boolean, alreadyFlushed?: boolean) => commit(write, alreadyFlushed)
  )
  useEffect(() => {
    const fields: SampleField[] = JSON.parse(fieldsKey)
    function valuesKey(next: SampleValues) {
      return JSON.stringify(
        fields.map((field) => {
          const value = next[field.path] ?? field.value
          return canonicalSampleValue(field, value) ?? value
        })
      )
    }
    const generation = crypto.randomUUID()
    let live = true
    const bridge: SimFrameBridge = {
      generation,
      sessionId: "",
      sampleIdentity,
      acceptedParentRevision: 0,
      lastReplaceRevision: 0,
      appliedRevision: 0,
      current: () =>
        live && (window as SimFrameWindow).__formulacmsSimFrame === bridge,
      incomingRevision: 0,
      outgoingRevision: 0,
      fields,
      targets: targets.map((target) => ({
        ...target,
        label: "Container",
        path: target.loc,
      })),
      editorSessionId: () => activeRef.current?.id ?? null,
      controller: () => controller.current,
      connect(sessionId, next) {
        bridge.sessionId = sessionId
        callbacks.current = next
      },
      replace(input: SimFrameInput) {
        if (
          !bridge.current() ||
          input.generation !== generation ||
          input.sessionId !== bridge.sessionId ||
          !Number.isSafeInteger(input.revision) ||
          !Number.isSafeInteger(input.reset) ||
          input.revision <= bridge.acceptedParentRevision
        )
          return false
        if (
          Object.keys(input.values).length > fields.length ||
          Object.entries(input.values).some(
            ([path, value]) =>
              !fields.some(
                (field) => field.path === path && validSampleValue(field, value)
              )
          )
        )
          return false
        bridge.acceptedParentRevision = input.revision
        bridge.lastReplaceRevision = input.revision
        const changedReset =
          input.reset !== resetRevision.current &&
          !!activeRef.current &&
          (valuesKey(input.values) !== valuesKey(valuesRef.current) ||
            valuesKey(input.values) !== valuesKey(projectedValues.current))
        resetRevision.current = input.reset
        let nextValues = input.values
        if (changedReset) {
          finishSession(false)
        } else if (input.mode === "preview" && activeRef.current) {
          const path = activeRef.current.field.path
          const beforeFlush = valuesRef.current
          finishSession()
          // A flush is accepted synchronously, after this incoming snapshot was
          // made. Keep that newer field while retaining the other parent values.
          if (valuesRef.current !== beforeFlush)
            nextValues = { ...input.values, [path]: valuesRef.current[path] }
        }
        valuesRef.current = nextValues
        publishValues(nextValues)
        setProjectionRevision(input.revision)
        modeRef.current = input.mode
        setMode(input.mode)
        setTypography(input.typography ?? {})
        document.documentElement.dataset.simMode = input.mode
        if (input.replay !== replayRevision.current) {
          replayRevision.current = input.replay
          const session = activeRef.current
          const value =
            session && (input.values[session.field.path] ?? session.field.value)
          if (session && typeof value === "string") {
            controller.current?.replay(
              value,
              input.selection?.path === session.field.path
                ? input.selection
                : undefined
            )
          }
        }
        return true
      },
      flush() {
        if (!bridge.current()) return false
        const value = controller.current?.flush()
        if (value?.composing) return false
        restoreEmpty()
        callbacks.current?.groupEnd()
        return true
      },
      format(command) {
        return controller.current?.format(command, selected.current) ?? false
      },
    }
    bridgeRef.current = bridge
    const frameWindow = window as SimFrameWindow
    frameWindow.__formulacmsSimFrame = bridge
    const retire = (event?: PageTransitionEvent) => {
      if (event?.persisted) return
      live = false
      if (frameWindow.__formulacmsSimFrame === bridge)
        delete frameWindow.__formulacmsSimFrame
    }
    const announce = () =>
      postSimMessage({
        type: "layer-ready",
        width: window.innerWidth,
        height: Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        ),
      })
    const hello = (event: MessageEvent) => {
      if (
        event.origin === window.location.origin &&
        event.source === window.parent &&
        event.data?.source === SIM_FRAME_SOURCE &&
        event.data.type === "hello"
      )
        announce()
    }
    const history = (event: KeyboardEvent | InputEvent) => {
      const intent = historyIntent(event)
      if (!intent || modeRef.current !== "edit") return
      if (controller.current?.flush()?.composing) return
      callbacks.current?.groupEnd()
      event.preventDefault()
      event.stopImmediatePropagation()
      callbacks.current?.history(intent)
    }
    const save = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault()
        if (!event.repeat) callbacks.current?.save()
      }
    }
    window.addEventListener("pagehide", retire)
    window.addEventListener("message", hello)
    document.addEventListener("keydown", history, true)
    document.addEventListener("beforeinput", history, true)
    document.addEventListener("keydown", save, true)
    announce()
    return () => {
      window.removeEventListener("pagehide", retire)
      retire()
      window.removeEventListener("message", hello)
      document.removeEventListener("keydown", history, true)
      document.removeEventListener("beforeinput", history, true)
      document.removeEventListener("keydown", save, true)
      if (frameWindow.__formulacmsSimFrame === bridge)
        delete frameWindow.__formulacmsSimFrame
      bridgeRef.current = null
      callbacks.current = null
    }
  }, [fieldsKey, sampleIdentity, targets])

  // Acknowledge replacement only after React has committed its projected DOM.
  useLayoutEffect(() => {
    const bridge = bridgeRef.current
    if (!bridge || projectionRevision !== bridge.lastReplaceRevision) return
    bridge.appliedRevision = projectionRevision
    postSimMessage({
      type: "samples-applied",
      appliedRevision: projectionRevision,
    })
  }, [projectionRevision])

  const projected = projectSamples(seed, values)
  const entries = flattenBlockContent(projected)
  if (targets.some((target) => target.tag === "Buttons")) entries.push({ path: "items", fieldLabel: "Buttons", kind: "text", text: "" })
  // The active native field keeps its existing render seed until it finishes.
  const editedBlock = projectSamples(
    projected,
    active ? { [active.field.path]: active.value } : {}
  )
  function intercept(path: string, rendered: ReactNode, kind?: string) {
    // Images and inputs are selectable parts, but never editable sample text. An input can hold nothing: its words are its placeholder.
    if (isValidElement<Record<string, unknown>>(rendered) && (kind === "image" || ["input", "textarea", "select"].includes(String(rendered.type))))
      return cloneElement(rendered, { "data-sim-field": canonicalSamplePath(path) })
    const field = fields.find(
      (field) => field.path === canonicalSamplePath(path)
    )
    if (!field || !isValidElement<Record<string, unknown>>(rendered))
      return rendered
    if (active?.field.path === field.path) {
      const block =
        field.contract !== "plain" &&
        field.contract !== "inline" &&
        field.contract !== "title"
      return cloneElement(
        rendered,
        // A click in the editor never opens or closes the part around the text.
        { "data-sim-field": field.path, onClick: (event: React.MouseEvent) => event.stopPropagation() },
        <PreviewInlineEditor
          key={active.id}
          value={active.value}
          contract={field.contract === "plain" ? "inline" : field.contract}
          fieldPath={field.path}
          label={field.path}
          initialPoint={active.point}
          isEmptyRequired={(value) => retainSampleText(field, value, active.value) !== value}
          className={
            block
              ? `${RICH_TEXT_PROSE_CLASSES} ${RICH_TEXT_LINK_CLASSES}`
              : field.contract === "inline"
                ? RICH_TEXT_LINK_CLASSES
                : undefined
          }
          simulator={{
            block,
            plain: field.contract === "plain",
            onController(next) {
              const current = activeRef.current
              if (current?.id !== active.id) return
              controller.current = next
              // A part that closes takes the editor away. What was typed is in the values: the session ends, or the part would open with the old words.
              if (!next) queueMicrotask(() => { if (activeRef.current?.id === active.id && !controller.current) commit() })
              if (next)
                callbacks.current?.selection?.({
                  path: current.field.path,
                  editorSessionId: current.id,
                  ...selected.current,
                  text: next.textState(),
                })
            },
            onSelection(next, text) {
              const current = activeRef.current
              if (current?.id !== active.id) return
              selected.current = next
              if (current)
                callbacks.current?.selection?.({
                  path: current.field.path,
                  editorSessionId: current.id,
                  ...next,
                  text,
                })
            },
            onGroupEnd() {
              if (activeRef.current?.id === active.id)
                callbacks.current?.groupEnd()
            },
          }}
          onChange={(value) => {
            if (activeRef.current?.id === active.id) change(value)
          }}
          onCancel={() => {
            if (activeRef.current?.id === active.id) commit()
          }}
          onCommit={() => {
            if (activeRef.current?.id === active.id) commit()
          }}
          onCompositionChange={(composing) => {
            if (!composing && activeRef.current?.id === active.id)
              callbacks.current?.groupEnd()
          }}
        />
      )
    }
    const publicClick = rendered.props.onClick
    return cloneElement(rendered, {
      "data-sim-field": field.path,
      onClick(event: React.MouseEvent) {
        if (
          mode !== "edit" ||
          (event.target instanceof Element &&
            event.target.closest("[data-preview-inline-editor]"))
        ) {
          if (typeof publicClick === "function") publicClick(event)
          return
        }
        if (!bridgeRef.current?.flush()) return
        if (activeRef.current) commit(true, true)
        event.preventDefault()
        event.stopPropagation()
        const value = valuesRef.current[field.path] ?? field.value
        const session = {
          field,
          value,
          id: crypto.randomUUID(),
          // The page preview's click rule: the clicked letter, word (double
          // click) or whole field (triple click), read before the editor
          // mounts. It mounts before paint, so later clicks reach it natively.
          point: readPreviewClick(event.currentTarget as HTMLElement, event),
        }
        selected.current = { from: 1, to: 1 }
        controller.current = null
        activeRef.current = session
        editRevision.current = 0
        setActive(session)
      },
    })
  }
  const ctx: BlockRenderContext = {
    ...context,
    withoutScripts: mode === "edit",
    scriptKey: JSON.stringify(editedBlock),
    previewLinklessButtons: true,
    previewRichText: ({ fieldPath, rendered }) =>
      intercept(fieldPath, rendered),
    previewField: ({ fieldPath, kind, rendered }) => intercept(fieldPath, rendered, kind),
    // Edit: every part stands open. The key of its own draws the parts anew
    // when the mode changes, so what a visitor action opened is forgotten.
    previewKitBlock: (rendered) =>
      guardParts(mode === "edit"
        ? drawParts(rendered, (key) => ({ key: `${key}:edit`, open: true, name: undefined }))
        : rendered),
  }
  return (
    <>
      <style>{`
        html[data-sim-mode="preview"] [data-public-simulator],
        html[data-sim-mode="preview"] [data-public-simulator] * { cursor: default; }
        html[data-sim-mode="preview"] [data-public-simulator] a,
        html[data-sim-mode="preview"] [data-public-simulator] a *,
        html[data-sim-mode="preview"] [data-public-simulator] button,
        html[data-sim-mode="preview"] [data-public-simulator] button * { cursor: pointer; }
      `}</style>
      <style data-sim-typography="">{simulatorTypographyStyles(typography)}</style>
      {mode === "edit" && <LinkCovers />}
      <SiteFonts>
        <PublicSurface data-public-simulator="" data-block-preview-root="">
          <BlockList
            blocks={[editedBlock]}
            ctx={ctx}
            outline={outline}
            registry={BLOCK_SIM_COMPONENTS}
          />
        </PublicSurface>
      </SiteFonts>
      <BlockTargetLayer entries={entries} targets={targets} screenSizes={screenSizes} typographyRevision={JSON.stringify(typography)} />
      <SimSizeReporter />
    </>
  )
}
