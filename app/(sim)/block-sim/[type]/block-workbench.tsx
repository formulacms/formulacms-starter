"use client"

import type { DuplicateCapability } from "./duplicate-block-dialog"

/* eslint-disable @next/next/no-img-element -- snapshot URLs are local comparison artifacts, not site content */

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react"
import { useLocale } from "next-intl"
import {
  Image as ImageIcon,
  GitCompare,
  Monitor,
  Moon,
  Sun,
  MousePointer2,
  SquareSquare,
  Smartphone,
  Tablet,
} from "lucide-react"
import {
  BLOCK_HIGHLIGHT_EVENT,
  BLOCK_LAYER_READY_EVENT,
  BLOCK_PREVIEW_STYLE_EVENT,
  BLOCK_TARGET_CLEAR_EVENT,
  BLOCK_TARGET_CLEAR_REQUEST_EVENT,
  BLOCK_TARGET_EVENT,
  BLOCK_TARGET_REFRESH_EVENT,
  BLOCK_SAMPLES_APPLIED_EVENT,
  type TargetInfo,
} from "./block-preview"
import { BlockCanvas } from "./block-canvas"
import { BuilderSidebar } from "./builder-sidebar"
import type { CanvasScale } from "./canvas-scale"
import { VisualTweakSaveBar, VisualTweakStatus } from "./block-tweak-inspector"
import type { SimFrameBridge } from "./sim-frame-bridge"
import {
  openingSampleLocale,
  useSimEmptyLook,
  useVisualTweak,
  VisualTweakProvider,
} from "./visual-tweak-store"
import { SimModeControl } from "./sim-sample-controls"
import type { PreviewAxis } from "./block-tweak-toolbar-types"
import type { TweakScope } from "@/lib/blocks/visual-tweak/class-operations"
import {
  INITIAL_BLOCK_PREVIEW_HEIGHT,
  BLOCK_PREVIEW_WIDTHS,
  type BlockPreviewFrame,
  type BlockPreviewView,
} from "./block-preview-frame"
import {
  SNAPSHOT_STALE_EVENT,
  SNAPSHOT_UPDATED_EVENT,
  type SnapshotUpdatedDetail,
} from "@/components/admin/blocks/block-sim-events"
import type { ThumbnailVariant } from "@/lib/blocks/thumbnails"
import { cn } from "@/lib/utils"
import { fixedSiteMode } from "@/lib/site-mode"
import { Button } from "@/components/ui/button"
import type { SiteColour } from "@/lib/blocks/authoring/style-values"
import type { TypographyTokenValues } from "@/lib/blocks/visual-tweak/typography"
import type { SimPart } from "./part-name"
import { SIM_ACCENT } from "./sim-accent"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { TargetEntry } from "@/lib/blocks/flatten-content"
import {
  markSnapshotsFresh,
  markSnapshotsStale,
  type SnapshotPair,
  type SnapshotState,
} from "./snapshot-state"

const PHONE_VIEWPORT_QUERY = "(max-width: 760px)"
function phoneViewportSnapshot() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(PHONE_VIEWPORT_QUERY).matches
  )
}
function subscribePhoneViewport(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {}
  const query = window.matchMedia(PHONE_VIEWPORT_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
function serverPhoneViewportSnapshot() {
  return false
}

function subscribeSampleLocale() {
  // One opening keeps the language that it started with.
  return () => {}
}

type CompareMode = "source-current" | "before-after"
type SourceUrlPair = SnapshotPair

// Instant optimistic preview: post the nudged value into the iframe as a
// dev-only inline style on the selected element (no write, no reload). Pure and
// state-free, so it lives at module scope — a stable reference that never
// re-renders the memoized inspector it's passed to.
function postPreview(
  axis: PreviewAxis,
  valueRem: number,
  loc: string,
  scope: TweakScope,
  sourceHash: string
) {
  window.dispatchEvent(
    new CustomEvent(BLOCK_PREVIEW_STYLE_EVENT, {
      detail: { axis, valueRem, loc, scope, sourceHash },
    })
  )
}

/** The canvas knows which part is the whole section, and answers with it. */
function selectSection() {
  window.dispatchEvent(new CustomEvent(BLOCK_HIGHLIGHT_EVENT, { detail: { path: null, mode: "select" } }))
}

/** The Help button stands beside the panel, on a phone above it: it covers no field. */
function keepHelpClear(panel: HTMLElement) {
  const { style } = document.documentElement
  const reset = () => ["--help-right", "--help-bottom"].forEach((name) => style.removeProperty(name))
  const observer = new ResizeObserver(() => {
    reset()
    if (!panel.offsetHeight) return
    if (getComputedStyle(panel).position === "fixed") style.setProperty("--help-bottom", `${panel.offsetHeight + 12}px`)
    else style.setProperty("--help-right", `${document.documentElement.clientWidth - panel.getBoundingClientRect().left + 12}px`)
  })
  observer.observe(panel)
  return () => {
    observer.disconnect()
    reset()
  }
}

export function BlockWorkbench({
  duplicate,
  type,
  label,
  initialSourceUrls,
  typographyTokens,
  siteColours,
  previewWidths = BLOCK_PREVIEW_WIDTHS,
  initialSnapshot,
  outline,
  defaultLocale = "en",
}: {
  duplicate?: DuplicateCapability
  type: string
  label: string
  typographyTokens?: TypographyTokenValues
  siteColours?: readonly SiteColour[]
  previewWidths?: Record<BlockPreviewView, number>
  initialSourceUrls: SourceUrlPair
  initialSnapshot: SnapshotState
  /** Main language of the site. It decides which example text is shown. */
  defaultLocale?: string
  outline: TargetEntry[]
}) {
  const fr = useLocale() === "fr"
  const contentLocale = useSyncExternalStore<string | null>(
    subscribeSampleLocale,
    () => openingSampleLocale(type, defaultLocale),
    () => null
  )
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark">(fixedSiteMode() ?? "light")
  const [view, setViewState] = useState<BlockPreviewView>("desktop")
  const [compareMode, setCompareModeState] =
    useState<CompareMode>("source-current")
  // The workbench owns selected field identity across frame revisions and devices.
  const [selected, setSelected] = useState<TargetInfo | null>(null)
  const [parts, setParts] = useState<SimPart[]>([])
  const selectedRef = useRef<TargetInfo | null>(null)
  const pendingLayerPath = useRef<string | null>(null)
  const selectedSourceHash = selected?.sourceHash
  function previewSelection(
    axis: PreviewAxis,
    valueRem: number,
    loc: string,
    scope: TweakScope
  ) {
    if (selectedSourceHash)
      postPreview(axis, valueRem, loc, scope, selectedSourceHash)
  }

  // Selection is semantic state across all views/devices. Only an explicit
  // clear or a missing-target acknowledgement removes it: the canvas then
  // selects the whole section.
  function dropSelection() {
    if (!selectedRef.current && !pendingLayerPath.current) return
    selectedRef.current = null
    pendingLayerPath.current = null
    setSelected(null)
    window.dispatchEvent(new Event(BLOCK_TARGET_CLEAR_EVENT))
    selectSection()
  }
  const clearRequested = useEffectEvent(() => dropSelection())

  useEffect(() => {
    function onParts(event: Event) {
      setParts((event as CustomEvent<SimPart[]>).detail)
    }
    window.addEventListener("formulacms:sim-parts", onParts)
    return () => window.removeEventListener("formulacms:sim-parts", onParts)
  }, [])

  useEffect(() => {
    function onSelect(event: Event) {
      const target = (event as CustomEvent).detail as TargetInfo
      selectedRef.current = target
      pendingLayerPath.current = null
      setSelected(target)
    }
    function onRefresh(event: Event) {
      const target = (event as CustomEvent).detail as TargetInfo
      if (
        target.path !== (pendingLayerPath.current ?? selectedRef.current?.path)
      )
        return
      selectedRef.current = target
      pendingLayerPath.current = null
      setSelected(target)
    }
    function onPathIntent(event: Event) {
      const detail = (event as CustomEvent).detail
      if (detail?.mode === "select" && typeof detail.path === "string")
        pendingLayerPath.current = detail.path
    }
    function onClear() {
      selectedRef.current = null
      pendingLayerPath.current = null
      setSelected(null)
    }
    function onClearRequest() {
      clearRequested()
    }
    window.addEventListener(BLOCK_TARGET_CLEAR_REQUEST_EVENT, onClearRequest)
    window.addEventListener(BLOCK_HIGHLIGHT_EVENT, onPathIntent)
    window.addEventListener(BLOCK_TARGET_EVENT, onSelect)
    window.addEventListener(BLOCK_TARGET_REFRESH_EVENT, onRefresh)
    window.addEventListener(BLOCK_TARGET_CLEAR_EVENT, onClear)
    return () => {
      window.removeEventListener(
        BLOCK_TARGET_CLEAR_REQUEST_EVENT,
        onClearRequest
      )
      window.removeEventListener(BLOCK_HIGHLIGHT_EVENT, onPathIntent)
      window.removeEventListener(BLOCK_TARGET_EVENT, onSelect)
      window.removeEventListener(BLOCK_TARGET_REFRESH_EVENT, onRefresh)
      window.removeEventListener(BLOCK_TARGET_CLEAR_EVENT, onClear)
    }
  }, [])

  const frameBridge = useRef<SimFrameBridge | null>(null)
  function setView(next: BlockPreviewView) {
    if (frameBridge.current?.flush() === false) return
    setViewState(next)
  }
  const [showSource, setShowSource] = useState(false)
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false)
  const phoneViewport = useSyncExternalStore(
    subscribePhoneViewport,
    phoneViewportSnapshot,
    serverPhoneViewportSnapshot
  )
  const inspectorRef = useRef<HTMLDivElement>(null)
  const inspectorTriggerRef = useRef<HTMLButtonElement>(null)
  const [canvasScale, setCanvasScale] = useState<CanvasScale>({
    scale: 1,
    effective: "1:1",
    clipped: false,
  })
  const [sourceUrls, setSourceUrls] = useState<SourceUrlPair>(initialSourceUrls)
  const [snapshots, setSnapshots] = useState<SnapshotState>(initialSnapshot)
  const [heights, setHeights] = useState<Record<BlockPreviewView, number>>({
    desktop: INITIAL_BLOCK_PREVIEW_HEIGHT,
    tablet: INITIAL_BLOCK_PREVIEW_HEIGHT,
    mobile: INITIAL_BLOCK_PREVIEW_HEIGHT,
  })
  const frame = { width: previewWidths[view], height: heights[view] }
  const deviceLabels = {
    desktop: `${fr ? "Ordinateur" : "Desktop"} · ${previewWidths.desktop} px`,
    tablet: `${fr ? "Tablette" : "Tablet"} · ${previewWidths.tablet} px`,
    mobile: `Mobile · ${previewWidths.mobile} px`,
  }

  function handleFrameChange({ height }: BlockPreviewFrame) {
    setHeights((current) => ({ ...current, [view]: height }))
  }
  function handleSourceChange(variant: ThumbnailVariant, url: string) {
    setSourceUrls((current) => ({ ...current, [variant]: url }))
  }

  useEffect(() => {
    function onUpdated(event: Event) {
      const detail = (event as CustomEvent<SnapshotUpdatedDetail | undefined>)
        .detail
      if (detail?.type !== type) return
      const version = detail.version ?? Date.now()
      setSnapshots((previous) =>
        markSnapshotsFresh({
          before: {
            desktop: detail?.before?.desktop
              ? snapshotUrl(type, "desktop", "before", version)
              : previous.before.desktop,
            mobile: detail?.before?.mobile
              ? snapshotUrl(type, "mobile", "before", version)
              : previous.before.mobile,
          },
          current: makeSnapshotPair(type, "current", version),
          stale: previous.stale,
        })
      )
    }
    function onStale() {
      setSnapshots(markSnapshotsStale)
    }
    window.addEventListener(SNAPSHOT_UPDATED_EVENT, onUpdated)
    window.addEventListener(SNAPSHOT_STALE_EVENT, onStale)
    return () => {
      window.removeEventListener(SNAPSHOT_UPDATED_EVENT, onUpdated)
      window.removeEventListener(SNAPSHOT_STALE_EVENT, onStale)
    }
  }, [type])

  const captureView = view === "tablet" ? null : view
  const sourceUrl = captureView ? sourceUrls[captureView] : null
  const beforeUrl = captureView ? snapshots.before[captureView] : null
  const currentUrl = captureView ? snapshots.current[captureView] : null
  const hasBeforeAfter = Boolean(beforeUrl && currentUrl)
  const activeCompareMode =
    compareMode === "before-after" && hasBeforeAfter
      ? "before-after"
      : "source-current"

  const snapshotView = activeCompareMode === "before-after"
  const phoneInspectorOpen =
    phoneViewport && mobileInspectorOpen && !snapshotView
  const effectiveShowSource = showSource && captureView !== null
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (event.key === "Escape" && !phoneInspectorOpen && !target?.closest("input,textarea,[contenteditable]")) return dropSelection()
    if (
      event.key === "Escape" &&
      phoneInspectorOpen &&
      target &&
      (target === inspectorTriggerRef.current ||
        inspectorRef.current?.contains(target))
    ) {
      event.preventDefault()
      setMobileInspectorOpen(false)
      inspectorTriggerRef.current?.focus()
      return
    }
    if (
      target?.closest(
        'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="menu"]'
      )
    )
      return
    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const next = ({ "1": "desktop", "2": "tablet", "3": "mobile" } as const)[
        event.key as "1" | "2" | "3"
      ]
      if (next) {
        event.preventDefault()
        setView(next)
      }
    }
  })
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      handleShortcut(event)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const restoreSelection = useEffectEvent(() => {
    if (snapshotView) return
    const path = pendingLayerPath.current ?? selectedRef.current?.path
    if (path === undefined) return selectSection()
    window.dispatchEvent(
      new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
        detail: { path, mode: "restore" },
      })
    )
  })
  useEffect(() => {
    function onLayerReady() {
      restoreSelection()
    }
    window.addEventListener(BLOCK_LAYER_READY_EVENT, onLayerReady)
    window.addEventListener(BLOCK_SAMPLES_APPLIED_EVENT, onLayerReady)
    return () => {
      window.removeEventListener(BLOCK_LAYER_READY_EVENT, onLayerReady)
      window.removeEventListener(BLOCK_SAMPLES_APPLIED_EVENT, onLayerReady)
    }
  }, [])
  function selectLayer(path: string) {
    pendingLayerPath.current = path
    if (snapshotView) {
      setShowSource(false)
      setCompareModeState("source-current")
      return
    }
    window.dispatchEvent(
      new CustomEvent(BLOCK_HIGHLIGHT_EVENT, {
        detail: { path, mode: "select" },
      })
    )
  }

  // Centered over the canvas, beside the 280px inspector. No transform, and an
  // odd bar height for its 1px border, keep every button on whole pixels.
  // The snapshot dot sits outside the row, so it never shifts the buttons.
  const canvasTools = (
            <div
              aria-label={fr ? "Outils" : "Tools"}
              role="toolbar"
              hidden={phoneInspectorOpen}
              className={phoneViewport ? "fixed bottom-3 left-1/2 z-5 flex -translate-x-1/2 items-center gap-1 rounded-lg border bg-background p-1 shadow-md [&[hidden]]:hidden [&_button]:size-[34px] [&_button]:min-w-[34px]" : "relative ml-3 flex shrink-0 items-center gap-1 min-[1280px]:absolute min-[1280px]:right-[280px] min-[1280px]:left-0 min-[1280px]:mx-auto min-[1280px]:w-fit"}
            >
              <ToggleGroup
                type="single"
                size="sm"
                spacing={1}
                aria-label={fr ? "Vue du canevas" : "Canvas view"}
                value={
                  activeCompareMode === "before-after"
                    ? "before-after"
                    : effectiveShowSource
                      ? "reference"
                      : "edit"
                }
                onValueChange={(value) => {
                  if (!value || frameBridge.current?.flush() === false) return
                  setCompareModeState(
                    value === "before-after" ? "before-after" : "source-current"
                  )
                  setShowSource(value === "reference")
                }}
              >
                <ToggleGroupItem
                  value="edit"
                  className={SIM_ACCENT.pressedTool}
                  aria-label={fr ? "Sélectionner" : "Select"}
                  title={fr ? "Sélectionner" : "Select"}
                >
                  <MousePointer2 />
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="reference"
                  className={SIM_ACCENT.pressedTool}
                  aria-label={fr ? "Comparer avec le modèle de référence" : "Compare with design reference"}
                  title={
                    captureView
                      ? (fr ? "Comparer avec le modèle de référence" : "Compare with design reference")
                      : (fr ? "Ordinateur et mobile uniquement" : "Desktop and Mobile only")
                  }
                  disabled={!captureView}
                >
                  <ImageIcon />
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="before-after"
                  className={SIM_ACCENT.pressedTool}
                  aria-label={fr ? "Avant / Après" : "Before / After"}
                  title={
                    captureView ? (fr ? "Avant / Après" : "Before / After") : (fr ? "Ordinateur et mobile uniquement" : "Desktop and Mobile only")
                  }
                  disabled={!hasBeforeAfter}
                >
                  <GitCompare />
                </ToggleGroupItem>
              </ToggleGroup>
              {captureView && snapshots.stale[captureView] && (
                <span role="img"
                  aria-label={fr ? "La capture après modification n’est plus à jour" : "The After snapshot is out of date"}
                  className={cn("size-1.5 rounded-full bg-amber-500", !phoneViewport && "absolute left-full ml-1")} />
              )}
            </div>
  )

  // Start the canvas and its draft provider together, after the browser chose
  // the language. The server cannot read the drafts in the browser.
  if (contentLocale === null) return <WorkbenchSurface>{null}</WorkbenchSurface>

  return (
    <VisualTweakProvider
      type={type}
      view={view}
      locale={contentLocale}
      typographyTokens={typographyTokens}
      siteColours={siteColours}
    >
      <WorkbenchSurface>
        <div className="min-w-0 [@media(width>760px)]:col-span-2">
        <header
          role="toolbar"
          aria-label={fr ? "Barre d’outils de l’éditeur" : "Simulator toolbar"}
          className="relative flex min-h-[49px] min-w-0 flex-wrap content-center items-center gap-1.5 border-b bg-background px-1.5 py-1.5 [@media(width>760px)]:col-span-2 min-[761px]:gap-1 min-[1280px]:gap-4 min-[1280px]:px-3"
        >
          <SimModeControl />
          <EditControls>{!phoneViewport && canvasTools}</EditControls>
          <div className="hidden min-w-0 flex-1 [@media(width>760px)]:block" />
          <ToggleGroup
            type="single"
            value={view}
            spacing={1}
            aria-label={fr ? "Taille de l’aperçu" : "Preview size"}
            className="[@media(max-width:760px)]:gap-1 [@media(max-width:760px)]:[&_button]:size-7 [@media(max-width:760px)]:[&_button]:min-w-7 [@media(max-width:760px)]:[&_button]:px-0"
            size="sm"
            onValueChange={(value) => {
              if (value) setView(value as BlockPreviewView)
            }}
          >
            <ToggleGroupItem
              value="desktop"
              className={SIM_ACCENT.pressedTool}
              aria-label={deviceLabels.desktop}
              title={`${deviceLabels.desktop} (1)`}
            >
              <Monitor />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="tablet"
              className={SIM_ACCENT.pressedTool}
              aria-label={deviceLabels.tablet}
              title={`${deviceLabels.tablet} (2)`}
            >
              <Tablet />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="mobile"
              className={SIM_ACCENT.pressedTool}
              aria-label={deviceLabels.mobile}
              title={`${deviceLabels.mobile} (3)`}
            >
              <Smartphone />
            </ToggleGroupItem>
          </ToggleGroup>
          {!fixedSiteMode() && (
            <div className="flex gap-0.5 [@media(max-width:760px)]:[&_button]:size-7 [@media(max-width:760px)]:[&_button]:min-w-7 [@media(max-width:760px)]:[&_button]:px-0">
              {([
                ["light", fr ? "Clair" : "Light", Sun],
                ["dark", fr ? "Sombre" : "Dark", Moon],
              ] as const).map(([theme, label, Icon]) => (
                <Toggle
                  key={theme}
                  size="sm"
                  className={SIM_ACCENT.pressedTool}
                  aria-label={label}
                  title={label}
                  pressed={previewTheme === theme}
                  onPressedChange={() => setPreviewTheme(theme)}
                >
                  <Icon />
                </Toggle>
              ))}
            </div>
          )}
          <EditControls>
          <VisualTweakSaveBar duplicate={duplicate} />
          </EditControls>
        </header>
        <EditControls><VisualTweakStatus selected={selected} /></EditControls>
        </div>
        <WorkbenchBody snapshotView={snapshotView}>
          <div
            aria-label={fr ? "Canevas de l’éditeur" : "Simulator canvas"}
            className="relative h-full min-h-0 min-w-0 overflow-hidden bg-gray-600"
          >
            <PreviewNotice />
            <div
              className="flex h-full flex-col overflow-auto px-6 py-14 [&>*]:shrink-0 [@media(max-width:760px)]:px-4 [@media(max-width:760px)]:py-24"
              style={{ justifyContent: "safe center" }}
            >
              {snapshotView ? (
                <div className="grid min-h-0 gap-4 xl:grid-cols-2">
                  <WorkbenchPane label={fr ? "Avant" : "Before"}>
                    <SnapshotPane
                      label={fr ? "Avant" : "Before"}
                      blockLabel={label}
                      view={view}
                      url={beforeUrl}
                      frameWidth={frame.width}
                      emptyMessage={fr ? "Prenez une capture, modifiez l’apparence, puis prenez une autre capture pour comparer avant et après." : "Capture once, make a renderer tweak, then capture again to compare before and after."}
                    />
                  </WorkbenchPane>
                  <WorkbenchPane label={fr ? "Après" : "After"}>
                    <SnapshotPane
                      label={fr ? "Après" : "After"}
                      blockLabel={label}
                      view={view}
                      url={currentUrl}
                      frameWidth={frame.width}
                      emptyMessage={fr ? "Capturez le rendu actuel pour créer l’image après modification." : "Capture the current render to create the after snapshot."}
                    />
                  </WorkbenchPane>
                </div>
              ) : (
                <SampleCanvas
                  key={type}
                  type={type}
                  selectedPath={selected?.path ?? null}
                  view={view}
                  frame={frame}
                  sourceUrl={sourceUrl}
                  onSourceChange={handleSourceChange}
                  onViewChange={setView}
                  onFrameChange={handleFrameChange}
                  onFrameBridge={(bridge) => {
                    frameBridge.current = bridge
                    if (bridge)
                      bridge.readTargetPath = () =>
                        frameBridge.current === bridge && bridge.current()
                          ? (pendingLayerPath.current ??
                            selectedRef.current?.path ??
                            null)
                          : null
                  }}
                  showSource={effectiveShowSource}
                  onScaleChange={setCanvasScale}
                  locale={contentLocale}
                  previewTheme={previewTheme}
                  caption={
                    <FrameCaption
                      label={label}
                      view={view}
                      width={frame.width * canvasScale.scale}
                      previewWidth={frame.width}
                      clipped={canvasScale.clipped}
                    />
                  }
                />
              )}
            </div>
            <EditControls>
            {phoneViewport && canvasTools}
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-[14px] right-2 z-[24] bg-background [@media(width>760px)]:hidden"
              ref={inspectorTriggerRef}
              aria-label={fr ? "Afficher les marges et les écarts" : "Show spacing inspector"}
              aria-controls="sim-inspector"
              aria-expanded={phoneInspectorOpen}
              aria-disabled={snapshotView}
              onClick={() => {
                if (!snapshotView) setMobileInspectorOpen(!mobileInspectorOpen)
              }}
            >
              <SquareSquare />
            </Button>
            </EditControls>
          </div>
          <EditControls>
          <div
            id="sim-inspector"
            ref={(panel) => {
              inspectorRef.current = panel
              return panel ? keepHelpClear(panel) : undefined
            }}
            hidden={snapshotView || (phoneViewport && !mobileInspectorOpen)}
            className={
              snapshotView
                ? "hidden"
                : cn(
                    "[@media(width>760px)]:block",
                    mobileInspectorOpen
                      ? "[@media(max-width:760px)]:fixed [@media(max-width:760px)]:inset-x-0 [@media(max-width:760px)]:bottom-0 [@media(max-width:760px)]:z-20 [@media(max-width:760px)]:max-h-[66vh] [@media(max-width:760px)]:overflow-y-auto"
                      : "hidden"
                  )
            }
          >
            <BuilderSidebar
              type={type}
              outline={outline}
              parts={parts}
              onSelectPath={selectLayer}
              target={selected}
              sourceUrl={sourceUrl}
              referenceAvailable={captureView !== null}
              onPreview={previewSelection}
              onClose={dropSelection}
              canvasScale={canvasScale}
              showSource={effectiveShowSource}
              onShowSourceChange={setShowSource}
            />
          </div>
          </EditControls>
        </WorkbenchBody>
      </WorkbenchSurface>
    </VisualTweakProvider>
  )
}

function WorkbenchSurface({ children }: { children: ReactNode }) {
  return (
    <section aria-label={useLocale() === "fr" ? "Éditeur de blocs" : "Block workbench"} className="grid h-dvh min-h-0 min-w-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)]">
      {children}
    </section>
  )
}

function WorkbenchBody({ children, snapshotView }: { children: ReactNode; snapshotView: boolean }) {
  const { mode } = useVisualTweak()
  return <div className={cn("relative grid min-h-0 min-w-0", mode === "preview" || snapshotView ? "[@media(width>760px)]:grid-cols-1" : "[@media(width>760px)]:grid-cols-[minmax(0,1fr)_280px]")}>{children}</div>
}

function EditControls({ children }: { children: ReactNode }) {
  return useVisualTweak().mode === "edit" ? children : null
}

function PreviewNotice() {
  const { mode } = useVisualTweak()
  const fr = useLocale() === "fr"
  return mode === "preview" ? <p className="absolute top-3 left-1/2 z-10 max-w-[calc(100%-32px)] -translate-x-1/2 text-center text-sm text-background">{fr ? "Aperçu : les liens et les boutons fonctionnent. La modification est désactivée." : "Preview: links and buttons work. Editing is off."}</p> : null
}

function WorkbenchPane({
  label,
  children,
  flush = false,
}: {
  label: string
  children: ReactNode
  /** `true` = strip inner padding + fixed min-height so the child (the live
   *  render iframe) sits flush inside its border and the pane collapses to the
   *  child's intrinsic height. Off by default so panes with placeholder-only
   *  states (Source, snapshot compare) still reserve a reasonable minimum. */
  flush?: boolean
}) {
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </figcaption>
      <div
        className={cn(
          "overflow-hidden rounded-lg border bg-background",
          flush ? "" : "min-h-[420px] p-2"
        )}
      >
        {children}
      </div>
    </figure>
  )
}

/** The canvas in the empty look the sample switch shows, if any. */
function SampleCanvas(props: ComponentProps<typeof BlockCanvas>) {
  const { mode } = useVisualTweak()
  return <BlockCanvas {...props} look={useSimEmptyLook()} editingEnabled={mode === "edit"} />
}

function FrameCaption({
  label,
  view,
  width,
  previewWidth,
  clipped = false,
}: {
  label: string
  view: BlockPreviewView
  width: number | string
  previewWidth: number
  clipped?: boolean
}) {
  const fr = useLocale() === "fr"
  const DeviceIcon =
    view === "desktop" ? Monitor : view === "tablet" ? Tablet : Smartphone
  return (
    <div
      aria-label={fr ? "Dimensions du canevas" : "Canvas frame caption"}
      className="mb-2 flex items-center gap-2 text-[11px] text-background"
      style={{
        width,
        maxWidth: "100%",
        marginInline: clipped ? undefined : "auto",
      }}
    >
      <span className="text-xs font-semibold">{label}</span>
      <span aria-hidden>·</span>
      <DeviceIcon className="size-3" />
      <span className="[@media(max-width:760px)]:text-[10px]">
        {previewWidth}
      </span>
    </div>
  )
}

function SnapshotPane({
  label,
  url,
  frameWidth,
  blockLabel,
  view,
  emptyMessage,
}: {
  label: string
  url: string | null
  frameWidth: number
  blockLabel: string
  view: BlockPreviewView
  emptyMessage: string
}) {
  const fr = useLocale() === "fr"
  if (!url) {
    return (
      <div className="flex min-h-[404px] items-center justify-center rounded-md bg-muted/20 px-6 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    )
  }

  return (
    <div className="min-h-[404px] overflow-auto rounded-md bg-background">
      <FrameCaption
        label={blockLabel}
        view={view}
        width="100%"
        previewWidth={frameWidth}
        clipped={false}
      />
      {/* react-doctor-disable-next-line react-doctor/nextjs-no-img-element */}
      <img
        src={url}
        alt={fr ? `Capture ${label}` : `${label} snapshot`}
        className="block w-full"
        style={{ maxWidth: frameWidth }}
      />
    </div>
  )
}

function makeSnapshotPair(
  type: string,
  slot: "current" | "before",
  version: number
): SnapshotPair {
  return {
    desktop: snapshotUrl(type, "desktop", slot, version),
    mobile: snapshotUrl(type, "mobile", slot, version),
  }
}

function snapshotUrl(
  type: string,
  viewport: ThumbnailVariant,
  slot: "current" | "before",
  version: number
) {
  const suffix =
    slot === "before"
      ? viewport === "mobile"
        ? ".mobile.full.before"
        : ".full.before"
      : viewport === "mobile"
        ? ".mobile.full"
        : ".full"
  return `/block-sim/${type}${suffix}.png?v=${version}`
}
