"use client"

import {
  currentSimBridge,
  postToSimFrame,
  simMessageMatches,
  SIM_FRAME_CONNECTED,
  SIM_FRAME_SOURCE,
  type SimFrameBridge,
} from "./sim-frame-bridge"

import { SIM_ACCENT } from "./sim-accent"

import { type ComponentPropsWithRef, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { useLocale } from "next-intl"
import { partName, readName, readParts } from "./part-name"
import { Monitor, Smartphone, Tablet } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  isSpacingEditablePath,
  parseListItemIndex,
} from "@/lib/blocks/visual-tweak/capabilities"
import type { ClassAnchorVerdict } from "@/lib/blocks/visual-tweak/class-anchor"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { EmptyLook } from "@/lib/blocks/empty-looks"
import {
  INITIAL_BLOCK_PREVIEW_HEIGHT,
  BLOCK_PREVIEW_WIDTHS,
  type BlockPreviewFrame,
  type BlockPreviewView,
} from "./block-preview-frame"
import type { ToolbarMetrics } from "./block-tweak-toolbar-types"
export const BLOCK_APPLIED_EVENT = "formulacms:block-applied"
/** Fired on the parent window by the workbench inspector to reflect a spacing
 *  nudge instantly in the preview: `detail` is `{ axis, valueRem }`. This
 *  component forwards it into the iframe, where the target layer sets it as a
 *  dev-only inline style on the selected element (never persisted). */
export const BLOCK_PREVIEW_STYLE_EVENT = "formulacms:block-preview-style"
/** Fired on the parent window when a preview element is clicked to target it.
 *  `detail` is {@link TargetInfo}; the brief panel listens to insert a chip. */
export const BLOCK_TARGET_EVENT = "formulacms:block-target-selected"
/** Fired on the parent window by the brief panel's part index to drive the
 *  preview *from* the pills (reverse direction). `detail` is
 *  {@link HighlightRequest}; this component forwards it into the iframe so the
 *  target layer can resolve the field path back to a DOM element. */
export const BLOCK_HIGHLIGHT_EVENT = "formulacms:block-highlight-path"
/** Fired on the parent window when the current target is cleared (preview Esc /
 *  click-away, or the brief panel's chip ×). The panel drops its chip and the
 *  preview drops its highlight box, keeping the two in sync. */
export const BLOCK_TARGET_CLEAR_REQUEST_EVENT =
  "formulacms:block-target-clear-request"
export const BLOCK_TARGET_CLEAR_EVENT = "formulacms:block-target-clear"
/** Fired on the parent window when the in-iframe target layer has (re)mounted
 *  and targeting is live again — first load, Fast Refresh, or post-Save HMR
 *  reload. The store listens to re-apply the unsaved batch (Items 2+3) and the
 *  workbench listens to re-measure the current selection (finding 6b). */
export const BLOCK_LAYER_READY_EVENT = "formulacms:block-layer-ready"
/** Fired on the parent window by the store to ask the preview to re-post the
 *  whole unsaved batch into the iframe (so a reload restores the optimistic
 *  inline styles, not just the unsaved count). `detail` is
 *  `{ edits: { path, axis, valueRem }[] }`. */
export const BLOCK_REAPPLY_EVENT = "formulacms:block-reapply"
/** Fired on the parent window with the outcome of a batch reconcile: `detail` is
 *  `{ missing: number }` — how many pending edits couldn't be re-applied to the
 *  reloaded document. The store turns a non-zero count into a visible warning. */
export const BLOCK_REAPPLY_RESULT_EVENT = "formulacms:block-reapply-result"

export const BLOCK_TARGET_REFRESH_EVENT = "formulacms:block-target-refreshed"
export const BLOCK_SAMPLES_APPLIED_EVENT = "formulacms:block-samples-applied"

type HighlightRequest = {
  path: string | null
  mode?: "highlight" | "select" | "restore"
}

type TargetRect = { left: number; top: number; width: number; height: number }
/** The measured box the target layer reports — the same shape the inspector
 *  consumes, so there is one definition of "measured box" across the sim. */
export type TargetBoxMetrics = ToolbarMetrics
export type TargetInfo = {
  loc: string
  tag: string
  /** Actual resolved native heading, presentation only; tag remains source JSX identity. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  sourceHash: string
  sourceClassTokens: string[]
  originalSourceClassTokens?: string[]
  editable: boolean
  templateWide: boolean
  gapAxes?: ("gap-x" | "gap-y")[]
  parentLoc?: string | null
  path: string
  label: string
  text: string
  rect: TargetRect
  metrics?: TargetBoxMetrics
  /** Runtime DOM classes observed on the selected element. Provenance can
   *  prove an anchor exists, but never infer stylesheet ownership when absent. */
  className?: string
  /** Whether the concrete DOM class list has a source-rewritable Tailwind
   *  anchor for safe spacing edits. Classified once inside the iframe. */
  classAnchor: ClassAnchorVerdict
  /** Design-system typography role the selected element carries (`display`,
   *  `title`, …), or null — drives whether the toolbar's token-edit controls
   *  are available. */
  role?: string | null
  /** The element carries words of its own, so a font size on it shows. */
  ownText?: boolean
  /** The browser draws this part itself: only its margin and its size change how it looks. */
  native?: boolean
  /** The row of this part in the list. */
  key?: string
  /** The first words in a container, after its name. */
  words?: string
  /** The outer part of the block. */
  section?: boolean
  /** A part of the site has no controls; `inside`: something in it has. */
  component?: "link" | "part"
  inside?: boolean
  /** The other places of a repeated part: a change changes them all. */
  twins?: TargetRect[]
  /** A formatted text: the words stand inside the tag. */
  rich?: boolean
  /** The tag with the words of a link or a button: the text size stands there. */
  textPart?: Partial<TargetInfo>
}

const readRects = (value: unknown) => (Array.isArray(value) ? value : []).filter((rect: TargetRect | null) =>
  rect && [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) as TargetRect[]

function readHeadingLevel(value: unknown): TargetInfo["headingLevel"] {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 6
    ? (value as TargetInfo["headingLevel"])
    : undefined
}

// True-viewport widths. The iframe's `width` attribute becomes the inner
// document's viewport width, so Tailwind's sm:/md:/lg: breakpoints actually
// evaluate at these widths - unlike a plain narrow <div>, which never triggers
// them. This is what makes the Mobile toggle show real reflow, not just shrink.
// A fresh document captures the current choice before navigation. Later
// toggles reach this same document by postMessage without changing its src.
function PreviewDocument({
  documentUrl,
  previewTheme,
  title,
  ...props
}: Omit<ComponentPropsWithRef<"iframe">, "src"> & {
  documentUrl: string
  previewTheme?: "light" | "dark"
  title: string
}) {
  const [initialTheme] = useState(previewTheme)
  const src = initialTheme ? `${documentUrl}&theme=${initialTheme}` : documentUrl
  return <iframe {...props} title={title} src={src} />
}

// Height is driven by the block's intrinsic content via postMessage from the
// bare route (see sim-size-reporter.tsx); the initial value is just a
// placeholder until the first message arrives.
export function BlockPreview({
  type,
  selectedPath = null,
  view: controlledView,
  frameWidth,
  onViewChange,
  onFrameChange,
  onFrameBridge,
  showTabs = true,
  fit = false,
  look,
  locale = "en",
  previewTheme,
  editingEnabled = true,
  editorCanvas = false,
}: {
  type: string
  /** Render the block in one of its empty looks instead of its sample. */
  locale?: string
  previewTheme?: "light" | "dark"
  editingEnabled?: boolean
  /** Gray editing surround; other simulator/thumbnail consumers retain page styling. */
  editorCanvas?: boolean
  look?: EmptyLook
  selectedPath?: string | null
  view?: BlockPreviewView
  frameWidth?: number
  onViewChange?: (view: BlockPreviewView) => void
  onFrameChange?: (frame: BlockPreviewFrame) => void
  onFrameBridge?: (bridge: SimFrameBridge | null) => void
  showTabs?: boolean
  /** Scale the whole frame down to fit the available width (contain), instead
   *  of the workbench's true 1:1 render + horizontal scroll. The `.relative`
   *  wrapper — iframe *and* its overlays — scales as one unit, so highlight
   *  boxes and click-to-target stay aligned. Never upscales past 1:1. Used by
   *  the admin block card, where the 1280px desktop render would otherwise be
   *  clipped by the narrow card. */
  fit?: boolean
}) {
  const adminLocale = useLocale()
  const [internalView, setInternalView] = useState<BlockPreviewView>("desktop")
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [contentHeight, setContentHeight] = useState(
    INITIAL_BLOCK_PREVIEW_HEIGHT
  )
  const [hovered, setHovered] = useState<TargetInfo | null>(null)
  const [measuredSelection, setMeasuredSelection] = useState<TargetInfo | null>(
    null
  )
  const fitRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(1)
  const [reloadRevision, setReloadRevision] = useState(0)
  const documentUrl = `/block-sim/${type}?bare=1&locale=${encodeURIComponent(locale)}${look ? `&look=${look}` : ""}${editorCanvas ? "&canvas=1" : ""}`

  // A fresh frame already boots in the requested theme. Only a click during
  // navigation needs to keep the canvas empty until the new document catches up.
  const navigation = useRef<{
    frame: HTMLIFrameElement
    theme: "light" | "dark"
    loaded: boolean
    ready: boolean
    revealTimer?: number
    expired?: boolean
    check?: () => void
  } | null>(null)
  useLayoutEffect(() => {
    const frame = iframeRef.current
    if (!frame || !previewTheme) return
    const current = navigation.current
    if (current?.frame !== frame) {
      navigation.current = { frame, theme: previewTheme, loaded: false, ready: false }
      return
    }
    if (current.expired || current.theme === previewTheme) return
    current.theme = previewTheme
    if (current.loaded && current.ready && !frame.style.visibility) return

    // The ready message only confirms the bridge. Check the same-origin
    // theme class itself, including changes made after the queued replay.
    const sync = () => {
      const root = frame.contentDocument?.documentElement
      if (root?.classList.contains(previewTheme)) {
        window.clearTimeout(current.revealTimer)
        current.revealTimer = undefined
        frame.style.visibility = ""
        return
      }

      frame.style.visibility = "hidden"
      // Later clicks replace the observer but keep the first hide's deadline.
      if (current.revealTimer === undefined) {
        current.revealTimer = window.setTimeout(() => {
          current.expired = true
          current.check?.()
          frame.style.visibility = ""
        }, 2000)
      }
    }
    const observer = new MutationObserver(sync)
    current.check = () => {
      observer.disconnect()
      if (current.expired) return
      const root = frame.contentDocument?.documentElement
      if (root) observer.observe(root, { attributes: true, attributeFilter: ["class"] })
      sync()
    }
    current.check()
    return () => {
      observer.disconnect()
      current.check = undefined
    }
  }, [documentUrl, reloadRevision, previewTheme])

  // Match the iframe key so only replacement or unmount cancels a pending wait.
  const frameKey = `${documentUrl}:${!!previewTheme}:${reloadRevision}`
  useLayoutEffect(() => {
    const current = navigation.current
    return () => window.clearTimeout(current?.revealTimer)
  }, [frameKey])

  const view = controlledView ?? internalView
  const width = frameWidth ?? BLOCK_PREVIEW_WIDTHS[view]
  const reportBridge = useEffectEvent((bridge: SimFrameBridge | null) => {
    onFrameBridge?.(bridge)
  })
  const reportFrameChange = useEffectEvent((height: number) => {
    onFrameChange?.({ width, height })
  })

  const selected =
    measuredSelection?.path === selectedPath ? measuredSelection : null
  const canEdit = useEffectEvent(() => editingEnabled)
  const [previousEditingEnabled, setPreviousEditingEnabled] = useState(editingEnabled)
  if (editingEnabled !== previousEditingEnabled) {
    setPreviousEditingEnabled(editingEnabled)
    if (!editingEnabled) {
      setHovered(null)
      setMeasuredSelection(null)
    }
  }
  const reloadingDocument = useRef<Document | null>(null)
  const receiveSelection = useEffectEvent(
    (data: Record<string, unknown>, bridge: SimFrameBridge) => {
      const currentPath = bridge.readTargetPath
        ? bridge.readTargetPath()
        : selectedPath
      if (data.type === "parts-available") {
        window.dispatchEvent(
          new CustomEvent("formulacms:sim-parts", {
            detail: readParts(data.parts, type, adminLocale),
          })
        )
        return
      }
      if (data.type === "target-missing") {
        if (
          data.path === currentPath &&
          Number.isSafeInteger(data.appliedRevision) &&
          (data.appliedRevision as number) >= bridge.lastReplaceRevision
        ) {
          window.dispatchEvent(new Event(BLOCK_TARGET_CLEAR_REQUEST_EVENT))
        }
        return
      }
      if (data.type === "target-hidden") {
        if (data.path === currentPath) {
          setMeasuredSelection(null)
          window.dispatchEvent(new Event(BLOCK_TARGET_CLEAR_REQUEST_EVENT))
        }
        return
      }
      if (data.type === "samples-applied") {
        window.dispatchEvent(new Event(BLOCK_SAMPLES_APPLIED_EVENT))
        return
      }
      if (data.type === "target-refresh" && data.path !== currentPath) return
      const info = {
        ...data,
        words: undefined,
        ...partName(readName(data), type, adminLocale),
        twins: readRects(data.twins),
        headingLevel: readHeadingLevel(data.headingLevel),
      } as unknown as TargetInfo
      setMeasuredSelection(info)
      window.dispatchEvent(
        new CustomEvent(
          data.type === "target-select"
            ? BLOCK_TARGET_EVENT
            : BLOCK_TARGET_REFRESH_EVENT,
          { detail: info }
        )
      )
    }
  )
  const receiveSize = useEffectEvent(
    (data: { width?: number; height?: number }) => {
      if (
        data.width !== width ||
        !Number.isFinite(data.height)
      )
        return
      const next = Math.max(120, Math.ceil(data.height!))
      setContentHeight((previous) => (previous === next ? previous : next))
      reportFrameChange(next)
    }
  )

  const sendTheme = useEffectEvent(() => {
    if (previewTheme)
      postToSimFrame(iframeRef.current?.contentWindow ?? null, {
        type: "preview-theme",
        theme: previewTheme,
      })
  })
  useEffect(() => {
    sendTheme()
  }, [previewTheme])

  useEffect(() => {
    let currentGeneration = ""
    let lastRevision = 0
    function hello() {
      iframeRef.current?.contentWindow?.postMessage(
        { source: SIM_FRAME_SOURCE, type: "hello" },
        window.location.origin
      )
    }
    function onMessage(event: MessageEvent) {
      // The iframe embeds the sim route same-origin by design — refuse
      // anything else before even looking at `data`.
      const frameWindow = iframeRef.current?.contentWindow ?? null
      const bridge = currentSimBridge(frameWindow)
      if (
        !simMessageMatches(event, window.location.origin, frameWindow, bridge)
      )
        return
      if (currentGeneration !== bridge!.generation) {
        currentGeneration = bridge!.generation
        lastRevision = 0
      }
      if (event.data.revision <= lastRevision) return
      lastRevision = event.data.revision
      const data = event.data
      if (
        !data ||
        typeof data !== "object" ||
        data.source !== "formulacms-sim"
      ) {
        return
      }
      if (data.type === "size" && typeof data.height === "number") {
        receiveSize(data)
        return
      }
      if (typeof data.type === "string" && data.type.startsWith("target-") &&
          (!canEdit() || reloadingDocument.current === frameWindow?.document)) return
      if (data.type === "target-hover") {
        setHovered({
          path: data.path,
          ...partName(readName(data), type, adminLocale),
          text: data.text,
          rect: data.rect,
          metrics: data.metrics,
          className: data.className,
          classAnchor: data.classAnchor,
          role: data.role,
          loc: data.loc,
          tag: data.tag,
          headingLevel: readHeadingLevel(data.headingLevel),
          sourceHash: data.sourceHash,
          sourceClassTokens: data.sourceClassTokens,
          editable: data.editable,
          templateWide: data.templateWide,
          gapAxes: Array.isArray(data.gapAxes) ? data.gapAxes.filter((axis: string) => axis === "gap-x" || axis === "gap-y") : [],
          parentLoc: data.parentLoc,
        })
        return
      }
      if (data.type === "target-out") {
        setHovered(null)
        return
      }
      if (data.type === "target-clear") {
        setHovered(null)
        setMeasuredSelection(null)
        window.dispatchEvent(new Event(BLOCK_TARGET_CLEAR_REQUEST_EVENT))
        return
      }
      if (
        [
          "target-select",
          "target-refresh",
          "target-missing",
          "target-hidden",
          "samples-applied",
          "parts-available",
        ].includes(data.type)
      ) {
        receiveSelection(data, bridge!)
        return
      }
      // Targeting came (back) online in the iframe — let the store re-apply the
      // batch and the workbench re-measure the selection. Ack back into the
      // iframe so it stops re-announcing (the retry exists to survive a parent
      // that attached its listener after the iframe's first announcement).
      if (data.type === "layer-ready") {
        if (navigation.current) {
          navigation.current.ready = true
          navigation.current.check?.()
        }
        reportBridge(bridge)
        window.dispatchEvent(
          new CustomEvent(SIM_FRAME_CONNECTED, { detail: bridge })
        )
        // Connecting assigns the session ID. Replay the latest choice on every
        // ready so a click before installation or under the old ID survives.
        sendTheme()
        postToSimFrame(frameWindow, { type: "layer-ack" })
        receiveSize(data)
        window.dispatchEvent(new Event(BLOCK_LAYER_READY_EVENT))
        return
      }
      // Result of a batch reconcile — forward the unresolved count so the store
      // can warn rather than let the count/render diverge silently.
      if (data.type === "reapply-result") {
        window.dispatchEvent(
          new CustomEvent(BLOCK_REAPPLY_RESULT_EVENT, {
            detail: { missing: Number(data.missing) || 0 },
          })
        )
        return
      }
    }
    window.addEventListener("message", onMessage)
    window.addEventListener(`${SIM_FRAME_CONNECTED}:hello`, hello)
    hello()
    return () => {
      reportBridge(null)
      window.removeEventListener("message", onMessage)
      window.removeEventListener(`${SIM_FRAME_CONNECTED}:hello`, hello)
    }
  }, [])

  // Forward a batch-reconcile request into the iframe. The store fires this on
  // `layer-ready` with the pending edits; the target layer resolves each field
  // path to an element and re-sets the optimistic inline style.
  useEffect(() => {
    function onReapply(event: Event) {
      const detail = (event as CustomEvent).detail as
        { edits: unknown } | undefined
      const win = iframeRef.current?.contentWindow
      if (!win || !detail) return
      postToSimFrame(win, {
        source: "formulacms-sim",
        type: "reapply-styles",
        edits: detail.edits,
      })
    }
    window.addEventListener(BLOCK_REAPPLY_EVENT, onReapply)
    return () => window.removeEventListener(BLOCK_REAPPLY_EVENT, onReapply)
  }, [])

  useEffect(() => {
    function onApplied() {
      const win = iframeRef.current?.contentWindow
      if (!win || currentSimBridge(win)?.flush() === false) return
      // The outgoing document can report its fields as missing. Only the
      // reloaded document may change the selection.
      reloadingDocument.current = win.document
      setReloadRevision((revision) => revision + 1)
    }
    window.addEventListener(BLOCK_APPLIED_EVENT, onApplied)
    return () => window.removeEventListener(BLOCK_APPLIED_EVENT, onApplied)
  }, [])

  // Forward an optimistic spacing preview into the iframe so the target layer can
  // reflect it as an inline style on the selected element (no write, no reload).
  useEffect(() => {
    function onPreviewStyle(event: Event) {
      const detail = (event as CustomEvent).detail as
        | {
            axis: string
            valueRem: number
            loc: string
            scope: string
            sourceHash: string
          }
        | undefined
      const win = iframeRef.current?.contentWindow
      if (!win || !detail) return
      postToSimFrame(win, {
        source: "formulacms-sim",
        type: "preview-style",
        axis: detail.axis,
        valueRem: detail.valueRem,
        loc: detail.loc,
        scope: detail.scope,
        sourceHash: detail.sourceHash,
      })
    }
    window.addEventListener(BLOCK_PREVIEW_STYLE_EVENT, onPreviewStyle)
    return () =>
      window.removeEventListener(BLOCK_PREVIEW_STYLE_EVENT, onPreviewStyle)
  }, [])

  // Reverse channel: the brief panel's part index posts a field path; forward it
  // into the iframe so the target layer can light up the matching element. The
  // layer replies on the same `target-hover` / `target-select` channel above.
  useEffect(() => {
    function onHighlight(event: Event) {
      const detail = (event as CustomEvent).detail as
        HighlightRequest | undefined
      const win = iframeRef.current?.contentWindow
      if (!win) return
      reportBridge(currentSimBridge(win))
      postToSimFrame(win, {
        source: "formulacms-sim",
        type:
          detail?.mode === "select"
            ? "select-path"
            : detail?.mode === "restore"
              ? "restore-path"
              : "highlight-path",
        path: detail?.path ?? null,
      })
    }
    window.addEventListener(BLOCK_HIGHLIGHT_EVENT, onHighlight)
    return () => window.removeEventListener(BLOCK_HIGHLIGHT_EVENT, onHighlight)
  }, [])

  // Panel-initiated clear (chip ×): drop the highlight box to stay in sync.
  useEffect(() => {
    function onClear() {
      setHovered(null)
      setMeasuredSelection(null)
    }
    window.addEventListener(BLOCK_TARGET_CLEAR_EVENT, onClear)
    return () => window.removeEventListener(BLOCK_TARGET_CLEAR_EVENT, onClear)
  }, [])


  // Fit-to-width: measure the available container and scale the frame so the
  // full render is visible instead of clipped. Never upscales past 1:1. Kept as
  // its own gated effect rather than `useElementWidth`: the workbench (`fit`
  // off) is the common case and must not pay for an observer it never reads.
  useEffect(() => {
    if (!fit) return
    const el = fitRef.current
    if (!el) return
    const update = () => {
      const avail = el.clientWidth
      setFitScale(avail > 0 ? Math.min(1, avail / width) : 1)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fit, width])

  function selectView(nextView: BlockPreviewView) {
    onViewChange?.(nextView)
    if (!controlledView) setInternalView(nextView)
    setHovered(null)
  }

  // Default (workbench) — owner: "rendered block must be 100% size, 1:1". No
  // `transform: scale`: the iframe renders at its true viewport width (1280
  // desktop / 390 mobile) and the pane scrolls horizontally when the render
  // exceeds it, rather than shrinking. The `fit` prop opts out of this (admin
  // card) by scaling the whole frame to fit — see the fit effect above.
  //
  const previewFrame = (
    <div
      ref={fitRef}
      className={cn("min-w-0", fit ? "overflow-hidden" : "overflow-x-auto")}
      // In fit mode the inner frame is transform-scaled (which doesn't shrink
      // its layout box), so reserve the *scaled* height here — otherwise the
      // unscaled 1280-tall box leaves a large empty gap below the render.
      style={fit ? { height: contentHeight * fitScale } : undefined}
    >
      <div
        className="relative"
        style={{
          width,
          height: contentHeight,
          ...(fit
            ? { transform: `scale(${fitScale})`, transformOrigin: "top left" }
            : null),
        }}
      >
        <PreviewDocument
          key={frameKey}
          documentUrl={documentUrl}
          previewTheme={previewTheme}
          onLoad={() => {
            if (navigation.current) {
              navigation.current.loaded = true
              navigation.current.check?.()
            }
            iframeRef.current?.contentWindow?.postMessage(
              { source: SIM_FRAME_SOURCE, type: "hello" },
              window.location.origin
            )
          }}
          ref={iframeRef}
          title={`${type} preview`}
          width={width}
          height={contentHeight}
          scrolling="no"
          // `allow-scripts` alone gives the frame an opaque origin, and
          // Next.js 16's dev-mode RSC/hydration runtime fails to commit a
          // render there, blanking the preview. The previewed block is
          // trusted first-party dev-only code, so granting `allow-same-origin`
          // is safe and restores the styled render. (block-sim is never served
          // in production - see page.tsx `notFound()`.)
          sandbox="allow-scripts allow-same-origin"
          className={cn("block border-0", editorCanvas ? "bg-gray-600" : "bg-background")}
          style={{ width, height: contentHeight }}
        />
        {editingEnabled && selected && selected.rect.width > 0 && selected.rect.height > 0 && (
          <>
            {selected.twins?.map((rect, index) => (
              <TargetBox key={index} target={{ ...selected, rect }} scale={1} variant="hover" />
            ))}
            <TargetBox target={selected} scale={1} variant="selected" />
          </>
        )}
        {editingEnabled && hovered && hovered.path !== selected?.path && (
          <>
            <TargetBox target={hovered} scale={1} variant="hover" />
            <HoverBadge target={hovered} scale={1} />
          </>
        )}
      </div>
    </div>
  )

  // The inspector is mounted in BlockWorkbench's viewport-pinned rail. This
  // component owns only the render, click targeting, and highlight overlays.
  const framedPreview = (
    <div className="min-w-0">
      {previewFrame}
    </div>
  )

  if (!showTabs) {
    return framedPreview
  }

  return (
    <Tabs
      value={view}
      onValueChange={(v) => selectView(v as BlockPreviewView)}
      className="min-w-0 gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="desktop">
            <Monitor className="size-4" />
            Desktop
          </TabsTrigger>
          <TabsTrigger value="tablet">
            <Tablet className="size-4" />
            Tablet
          </TabsTrigger>
          <TabsTrigger value="mobile">
            <Smartphone className="size-4" />
            Mobile
          </TabsTrigger>
        </TabsList>
      </div>

      {framedPreview}
    </Tabs>
  )
}

/**
 * Highlight box + content tooltip drawn over the scaled preview. The reported
 * rect is in the iframe's own coordinate space, so it scales by the same factor
 * the iframe does and positions against the (relative) frame wrapper.
 */
function TargetBox({
  target,
  scale,
  variant,
}: {
  target: TargetInfo
  scale: number
  variant: "hover" | "selected"
}) {
  const fr = useLocale() === "fr"
  const { rect } = target
  // The frame clips anything outside it, so a box on its edge (the block's
  // outer element) draws its ring and its name inside.
  const onEdge = rect.left < 1 || rect.top < 1
  const tagInside = rect.top * scale < 22
  // The selected heading tag uses existing target metadata and coordinates;
  // no iframe adapter or targeting protocol is needed.
  return (
    <div
      className={cn(
        "pointer-events-none absolute z-10 ring-1",
        onEdge && "ring-inset",
        variant === "selected" ? SIM_ACCENT.selectionRing : SIM_ACCENT.hoverRing
      )}
      style={{
        left: rect.left * scale,
        top: rect.top * scale,
        width: rect.width * scale,
        height: rect.height * scale,
      }}
    >
      {variant === "selected" && target.label && (
        <span
          aria-label={`${fr ? "Sélectionné :" : "Selected"} ${target.label}${target.headingLevel ? ` · H${target.headingLevel}` : ""}${target.words ? ` ${target.words}` : ""}`}
          className={cn(
            "absolute top-0 left-0 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
            tagInside ? "rounded-br" : "-translate-y-full rounded-t",
            SIM_ACCENT.tag
          )}
        >
          {target.label}
          {target.headingLevel ? ` · H${target.headingLevel}` : ""}
          {target.words && <> <span className="font-normal opacity-90">{target.words}</span></>}
        </span>
      )}
    </div>
  )
}

/**
 * Figma-style semantic tag pinned to the top-left of the
 * hovered element, so *before* the click the designer sees (a) what they're about
 * to select and (b) whether it takes a direct spacing edit or routes to the AI
 * escape hatch. It is honest to the CURRENT targeting model: `isSpacingEditablePath`
 * is the same predicate the toolbar uses to enable the spacing controls, and
 * `items[i]` paths carry the card number the model already knows. Card-N-of-M and
 * CMS→content-editor routing are deliberately absent — those arrive with the
 * Phase 1 loc-stamping rebuild, not on this model.
 */
function HoverBadge({ target, scale }: { target: TargetInfo; scale: number }) {
  const fr = useLocale() === "fr"
  const { rect, label, path } = target
  const editable = isSpacingEditablePath(path)
  const card = parseListItemIndex(path)
  const scopeNote = card === null ? null : `${fr ? "carte" : "card"} ${card + 1}`
  return (
    <div
      className={cn(
        "pointer-events-none absolute z-20 flex max-w-full items-center gap-1.5",
        "rounded-tl-md rounded-br-md px-1.5 py-0.5 text-[11px] leading-none font-medium shadow-sm",
        editable
          ? "bg-primary text-primary-foreground"
          : "bg-amber-500 text-white"
      )}
      style={{
        left: rect.left * scale,
        top: rect.top * scale,
        maxWidth: rect.width * scale,
      }}
    >
      <span className="truncate">{label}</span>
      {scopeNote ? <span className="opacity-80">· {scopeNote}</span> : null}
      <span className="opacity-90">· {editable ? (fr ? "marges et écarts" : "spacing") : (fr ? "Retouche IA" : "AI tweak")}</span>
    </div>
  )
}
