import { bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/lib/preview-build-id", () => ({ PREVIEW_BUILD_ID: "test-build" }))
const themes = vi.hoisted(() => ({ site: "both", admin: "light" }))
vi.mock("@/config/site-modes", () => ({ get SITE_MODES() { return themes.site } }))
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: themes.admin }) }))
import { blockProfile } from "@/test-utils/block-profile"
import { isActiveContentType } from "@/convex/lib/contentTypes"
import { capturePageField } from "./page-editor/lib/page-inline-draft"
import { useEffect, useLayoutEffect } from "react"
import { Editor } from "@tiptap/core"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { act, fireEvent } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import type { PreviewActiveEditHandle } from "./visual-editing-types"
import { createSampleBlock } from "@/lib/blocks/sample"
import {
  LivePreviewFrame,
  PREVIEW_BAR_HEIGHT,
  type PageLivePreviewProps,
} from "./live-preview-frame"
import { PageLivePreview } from "./page-live-preview"

// Loading the parent host must never evaluate the child renderer graph.
vi.mock("./page-live-preview-canvas", () => {
  throw new Error("Parent loaded Canvas")
})
vi.mock("@/components/blocks/block-list", () => {
  throw new Error("Parent loaded block renderers")
})

import {
  LIVE_FRAME_SOURCE,
  type LiveFrameBridge,
  type LiveFrameCallbacks,
  type LiveFrameWindow,
} from "./live-preview-frame-bridge"

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}
function mockMobileQuery(initialMatches: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    matches: initialMatches,
    addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
  }
  const matchMedia = vi.fn(() => query)
  vi.stubGlobal("matchMedia", matchMedia)
  return {
    matchMedia,
    change(matches: boolean) {
      query.matches = matches
      for (const listener of listeners) listener()
    },
  }
}
function setup(
  extra: Partial<PageLivePreviewProps> = {},
  locale: "en" | "fr" = "en"
) {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub)
  let handle: PreviewActiveEditHandle | null = null
  const props: PageLivePreviewProps = {
    pageId: "page-id",
    pageType: "page",
    languageVersion: 2,
    title: "Draft Page",
    blocks: [],
    locale: "fr",
    defaultLocale: "en",
    selectedBlockId: null,
    onSelectBlock: vi.fn(),
    onSelectField: vi.fn(),
    onInlineEditCommit: vi.fn(),
    onSave: vi.fn(),
    onActiveEditConflict: vi.fn(),
    onActiveEditChange: vi.fn(),
    onActiveEditHandleChange: (value) => {
      handle = value
    },
    ...extra,
  }
  const view = render(<LivePreviewFrame {...props} />, { locale })
  return { ...view, props, handle: () => handle }
}
function handshake(
  view: ReturnType<typeof setup>,
  contextReady = true,
  generation = "frame-1",
  // false: the child refuses the editor's data, as its real connect does
  // (it resets context, then its input check fails).
  acceptsInput = true
) {
  const frame = view.getByTitle("Draft Page") as HTMLIFrameElement
  const child = frame.contentWindow as LiveFrameWindow
  const sessionId = new URL(frame.src).searchParams.get("session")!
  let callbacks: LiveFrameCallbacks | null = null
  const bridge: LiveFrameBridge = {
    sessionId,
    pageId: "page-id",
    locale: "fr",
    generation,
    buildId: "test-build",
    connect: vi.fn((_input, cb) => {
      callbacks = cb
      if (!acceptsInput) {
        cb.context(false)
        return false
      }
      if (!contextReady) cb.context(false)
      return true
    }),
    replaceInput: vi.fn(() => true),
    disconnect: vi.fn(),
    capture: vi.fn(() => null),
    acceptCapture: vi.fn(),
    isComposing: () => false,
    hasActiveSession: () => false,
  }
  child.__formulacmsLiveFrame = bridge
  const event = () =>
    new MessageEvent("message", {
      origin: window.location.origin,
      source: child,
      data: {
        source: LIVE_FRAME_SOURCE,
        type: "ready",
        sessionId,
        pageId: "page-id",
        locale: "fr",
        generation,
        buildId: "test-build",
      },
    })
  act(() => {
    window.dispatchEvent(event())
    if (contextReady) callbacks?.context(true)
  })
  return { frame, child, bridge, callbacks: () => callbacks! }
}
const pendingValue = JSON.stringify({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Pending" }] },
  ],
})
function recoveryCommit(block: ReturnType<typeof createSampleBlock>) {
  const frame = document.querySelector("iframe")!
  return {
    ...capturePageField([block], "fr", block.id, "primary.description", 0)!,
    value: pendingValue,
    frameBinding: {
      sessionId: new URL(frame.src).searchParams.get("session")!,
      pageId: "page-id",
      generation: "frame-1",
      buildId: "test-build",
      languageVersion: 2,
    },
  }
}
it.each(["light", "dark", "both"])("the preview shows only the modes of a site that shows %s, whatever the admin shows", (modes) => {
  themes.site = modes
  try {
    for (const admin of ["light", "dark"]) {
      themes.admin = admin
      const view = setup()
      const { bridge } = handshake(view)
      expect(vi.mocked(bridge.connect).mock.calls[0][0].mode).toBe(modes === "both" ? admin : modes)
      view.unmount()
    }
  } finally {
    themes.site = "both"
    themes.admin = "light"
  }
})

describe("Page iframe consumer", () => {
  it("NEW R1 parent stamps the rendered snapshot revision, independently of a newer synchronous authority read", () => {
    const view = setup({ draftRevision: 4, getDraftRevision: () => 9 })
    const { bridge } = handshake(view)
    const first = vi.mocked(bridge.connect).mock.calls[0][0]
    expect(first.ordering).toMatchObject({
      draftRevision: 4,
      generation: "frame-1",
    })
    expect(first.ordering!.inputRevision).toBeGreaterThan(0)
    view.rerender(
      <LivePreviewFrame
        {...view.props}
        title="Next authoritative render"
        draftRevision={10}
      />
    )
    const next = vi.mocked(bridge.replaceInput).mock.calls.at(-1)![0]
    expect(next.title).toBe("Next authoritative render")
    expect(next.ordering!.draftRevision).toBe(10)
    expect(next.ordering!.inputRevision).toBeGreaterThan(
      first.ordering!.inputRevision
    )
  })
  it("NEW pushes preview input only when the input changed (fix 2, rank 3a)", blockProfile([]), () => {
    const blocks = [createSampleBlock(bannerType)]
    const view = setup({ draftRevision: 4, getDraftRevision: () => 4, blocks })
    const { bridge } = handshake(view)
    const pushes = () => vi.mocked(bridge.replaceInput).mock.calls.length
    const before = pushes()
    // Same props with fresh callback identities, as a parent render produces.
    for (let i = 0; i < 3; i++)
      view.rerender(
        <LivePreviewFrame
          {...view.props}
          blocks={blocks}
          onSelectBlock={vi.fn()}
          onSave={vi.fn()}
          onInlineEditCommit={vi.fn()}
        />
      )
    // A viewport/zoom change is not preview input either.
    fireEvent.click(view.getByRole("button", { name: "Mobile" }))
    expect(pushes()).toBe(before)

    const revisionOf = (index: number) =>
      vi.mocked(bridge.replaceInput).mock.calls[index][0].ordering!
        .inputRevision
    const lastRevision = before
      ? revisionOf(before - 1)
      : vi.mocked(bridge.connect).mock.calls[0][0].ordering!.inputRevision
    const changed = [{ ...blocks[0] }]
    view.rerender(
      <LivePreviewFrame {...view.props} blocks={changed} title="Changed" />
    )
    expect(pushes()).toBe(before + 1)
    expect(revisionOf(before)).toBeGreaterThan(lastRevision)
    // Selection is part of the input.
    view.rerender(
      <LivePreviewFrame
        {...view.props}
        blocks={changed}
        title="Changed"
        selectedBlockId={changed[0].id}
      />
    )
    expect(pushes()).toBe(before + 2)
    expect(revisionOf(before + 1)).toBeGreaterThan(revisionOf(before))
    // Unchanged again: no further push.
    view.rerender(
      <LivePreviewFrame
        {...view.props}
        blocks={changed}
        title="Changed"
        selectedBlockId={changed[0].id}
      />
    )
    expect(pushes()).toBe(before + 2)
  })
  it.each(["unregistered-type"])(
    "keeps a %s without a renderer form-accessible without a fake page viewport",
    (pageType) => {
      const view = setup({ pageType })
      expect(view.container.querySelector("iframe")).toBeNull()
      expect(view.getByRole("status")).toHaveTextContent(
        "live preview is not available"
      )
      expect(view.queryByRole("button", { name: "Saved" })).toBeNull()
    }
  )
  // A2 owner order 2026-12-01: the toolbar has no "Saved" control; the
  // header's Preview button opens the saved version.
  it.each([["en", "Saved", "Preview zoom"], ["fr", "Enregistré", "Zoom de l’aperçu"]] as const)(
    "the %s toolbar has no Saved control and its zoom still works",
    (locale, saved, zoom) => {
      const view = setup({}, locale)
      expect(view.queryByRole("button", { name: saved })).toBeNull()
      expect(view.container.textContent).not.toContain(saved)
      const select = view.getByRole("combobox", { name: zoom }) as HTMLSelectElement
      fireEvent.change(select, { target: { value: "75" } })
      expect(select.value).toBe("75")
    }
  )
  it("sends the unsaved descriptor field values to the frame", () => {
    const sharedFieldValues = { name: "Ada", socials: [] }
    const localizedFieldValues = { roleTitle: "Editor" }
    const view = setup({
      pageType: "page",
      sharedFieldValues,
      localizedFieldValues,
    })
    const { bridge } = handshake(view)
    expect(bridge.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        pageType: "page",
        sharedFields: sharedFieldValues,
        localizedFields: localizedFieldValues,
      }),
      expect.anything()
    )
  })
  it.each(["page"].filter(isActiveContentType))("gives a %s a live frame bound to its own type", (pageType) => {
    const view = setup({ pageType })
    expect(view.container.querySelector("iframe")).not.toBeNull()
    expect(view.queryByText(/live preview is not available/)).toBeNull()
    const { bridge } = handshake(view)
    expect(bridge.connect).toHaveBeenCalledWith(
      expect.objectContaining({ pageType, pageId: "page-id" }),
      expect.anything()
    )
  })
  it("gives a Page a live frame on a single-language site", () => {
    const view = setup(
      { pageType: "page", locale: "en", defaultLocale: "en", languageVersion: 1 },
      "en"
    )
    expect(view.container.querySelector("iframe")).not.toBeNull()
  })
  it.each([
    ["en", true, 1280, "Mobile", "390"],
    ["en", false, 390, "Desktop", "1280"],
    ["fr", true, 1280, "Mobile", "390"],
    ["fr", false, 390, "Ordinateur", "1280"],
  ] as const)("%s browser mobile query %s with pane width %i defaults to %s", (locale, matches, paneWidth, name, frameWidth) => {
    const media = mockMobileQuery(matches)
    const measure = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(paneWidth)
    try {
      const view = setup({}, locale)
      expect(media.matchMedia).toHaveBeenCalledWith("(max-width: 767px)")
      expect(view.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true")
      expect(view.getByTitle("Draft Page")).toHaveAttribute("width", frameWidth)
    } finally {
      measure.mockRestore()
      vi.unstubAllGlobals()
    }
  })
  it.each(["en", "fr"] as const)("%s unpicked default follows browser media changes", (locale) => {
    const media = mockMobileQuery(false)
    try {
      const view = setup({}, locale)
      const desktop = locale === "en" ? "Desktop" : "Ordinateur"
      expect(view.getByRole("button", { name: desktop })).toHaveAttribute("aria-pressed", "true")
      act(() => media.change(true))
      expect(view.getByRole("button", { name: "Mobile" })).toHaveAttribute("aria-pressed", "true")
      expect(view.getByTitle("Draft Page")).toHaveAttribute("width", "390")
      act(() => media.change(false))
      expect(view.getByRole("button", { name: desktop })).toHaveAttribute("aria-pressed", "true")
      expect(view.getByTitle("Draft Page")).toHaveAttribute("width", "1280")
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it.each([
    ["en", "Desktop", "1280"],
    ["en", "Tablet", "768"],
    ["en", "Mobile", "390"],
    ["fr", "Ordinateur", "1280"],
    ["fr", "Tablette", "768"],
    ["fr", "Mobile", "390"],
  ] as const)("%s keeps the owner's %s pick across browser media changes", (locale, name, frameWidth) => {
    const media = mockMobileQuery(true)
    try {
      const view = setup({}, locale)
      const frame = view.getByTitle("Draft Page") as HTMLIFrameElement
      const source = frame.src
      fireEvent.click(view.getByRole("button", { name }))
      for (const matches of [false, true]) {
        act(() => media.change(matches))
        expect(view.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true")
        expect(frame.width).toBe(frameWidth)
        expect(view.getByTitle("Draft Page")).toBe(frame)
        expect(frame.src).toBe(source)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("uses a fixed real viewport and preserves its document through resize/zoom/input", () => {
    const view = setup()
    const { frame, bridge } = handshake(view)
    const originalSource = frame.src
    expect(frame.width).toBe("1280")
    expect(frame.height).toBe("900")
    fireEvent.click(view.getByRole("button", { name: "Mobile" }))
    expect(frame.width).toBe("390")
    expect(frame.height).toBe("844")
    fireEvent.change(view.getByRole("combobox", { name: "Preview zoom" }), { target: { value: "75" } })
    expect(frame.style.transform).toBe("scale(0.75)")
    view.rerender(
      <LivePreviewFrame
        {...view.props}
        title="New title"
        onActiveEditHandleChange={vi.fn()}
      />
    )
    expect(view.getByTitle("New title")).toBe(frame)
    expect(frame.src).toBe(originalSource)
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(bridge.replaceInput).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "New title", locale: "fr" })
    )
  })
  it("blocks direct entry until existing recovery is resolved without replacing the frame", () => {
    const view = setup({ inlineEditingBlocked: true })
    const { frame, bridge } = handshake(view)
    expect(bridge.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ inlineEditingEnabled: false }),
      expect.any(Object)
    )
    view.rerender(
      <LivePreviewFrame {...view.props} inlineEditingBlocked={false} />
    )
    expect(view.getByTitle("Draft Page")).toBe(frame)
    expect(bridge.replaceInput).toHaveBeenLastCalledWith(
      expect.objectContaining({ inlineEditingEnabled: true })
    )
    expect(bridge.disconnect).not.toHaveBeenCalled()
  })

  it("reports slow bootstrap after a bounded wait while preserving form access", () => {
    vi.useFakeTimers()
    try {
      const view = setup()
      act(() => {
        vi.advanceTimersByTime(15_000)
      })
      expect(view.getByRole("status")).toHaveTextContent(
        "Still loading the preview"
      )
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.getByRole("combobox", { name: "Preview zoom" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("routes one child Save command to the Page handler and refuses reload callbacks", () => {
    const view = setup()
    const { frame, bridge, callbacks } = handshake(view)
    const listener = vi.fn()
    window.addEventListener("keydown", listener)
    try {
      callbacks().save()
      expect(view.props.onSave).toHaveBeenCalledOnce()
      expect(listener).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener("keydown", listener)
    }
    fireEvent.load(frame)
    expect(bridge.disconnect).toHaveBeenCalledOnce()
    callbacks().selectBlock("stale")
    expect(view.props.onSelectBlock).not.toHaveBeenCalled()
    expect(view.handle()?.hasActiveSession()).toBe(false)
  })
})

describe("Unit A NEW frame regressions", () => {
  it("NEW retires a throwing old bridge and still exposes Retry after a reloading frame stalls", () => {
    vi.useFakeTimers()
    try {
      const view = setup()
      const { frame, bridge } = handshake(view)
      vi.mocked(bridge.disconnect).mockImplementation(() => {
        throw new DOMException("Blocked frame access", "SecurityError")
      })

      expect(() => fireEvent.load(frame)).not.toThrow()
      expect(view.getByRole("status")).toHaveTextContent(
        "Preparing the page preview"
      )
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("status")).toHaveTextContent(
        "Still loading the preview"
      )
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("NEW skips a replaced current bridge during retirement and reconnects after reload", () => {
    const view = setup()
    const { frame, child, bridge } = handshake(view)
    child.__formulacmsLiveFrame = {
      ...bridge,
      generation: "frame-2",
    } satisfies LiveFrameBridge
    vi.mocked(bridge.disconnect).mockImplementation(() => {
      throw new DOMException("Old frame is restricted", "SecurityError")
    })

    expect(() => fireEvent.load(frame)).not.toThrow()
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(view.getByRole("status")).toHaveTextContent(
      "Preparing the page preview"
    )

    const next = handshake(view, true, "frame-2")
    expect(next.bridge.connect).toHaveBeenCalledOnce()
    expect(view.queryByRole("status")).toBeNull()
  })

  it("NEW treats an inaccessible current bridge as already retired and keeps the loading timer", () => {
    vi.useFakeTimers()
    try {
      const view = setup()
      const { frame, child, bridge } = handshake(view)
      Object.defineProperty(child, "__formulacmsLiveFrame", {
        configurable: true,
        get() {
          throw new DOMException("Blocked frame access", "SecurityError")
        },
      })

      expect(() => fireEvent.load(frame)).not.toThrow()
      expect(bridge.disconnect).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(["en", "fr"] as const)(
    "edits in the preview from the start, with no on/off button (%s)",
    (locale) => {
      const view = setup({}, locale)
      const { bridge } = handshake(view)
      expect(bridge.connect).toHaveBeenLastCalledWith(
        expect.objectContaining({ inlineEditingEnabled: true }),
        expect.any(Object)
      )
      // Owner, 2026-11-21: the "Edit text in preview" button is gone.
      expect(
        view.queryByRole("button", {
          name: /Edit text in preview|Modifier le texte dans l’aperçu/,
        })
      ).toBeNull()
    }
  )

  it("NEW keeps a slow connected child and its pending buffer alive, then accepts late readiness", blockProfile([]), () => {
    vi.useFakeTimers()
    try {
      const block = createSampleBlock(bannerType)
      const view = setup({ blocks: [block] })
      const { frame, bridge, callbacks } = handshake(view)
      const pending = recoveryCommit(block)
      bridge.hasActiveSession = () => true
      vi.mocked(bridge.capture).mockReturnValue(pending)
      act(() => {
        callbacks().change(pending)
        callbacks().context(false)
      })
      const beforeVisibility = frame.style.visibility
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("status")).toHaveTextContent(
        "Still loading the preview"
      )
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.handle()?.capture()).toEqual(pending)
      expect(frame.style.visibility).toBe(beforeVisibility)
      expect(view.props.onActiveEditConflict).not.toHaveBeenCalled()
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      act(() => callbacks().context(true))
      expect(frame.style.visibility).toBe("visible")
      expect(view.queryByRole("button", { name: "Retry preview" })).toBeNull()
      expect(view.handle()?.capture()).toEqual(pending)
    } finally {
      vi.useRealTimers()
    }
  })

  it("NEW B-C0 retries the frame and reconnects to the current parent draft without inline Restore", () => {
    vi.useFakeTimers()
    try {
      const view = setup()
      const first = handshake(view, false)
      act(() => vi.advanceTimersByTime(15_000))
      fireEvent.click(view.getByRole("button", { name: "Retry preview" }))
      fireEvent.load(first.frame)
      expect(first.bridge.disconnect).not.toHaveBeenCalled()
      const fresh = handshake(view)
      expect(fresh.bridge.connect).toHaveBeenCalledWith(
        expect.objectContaining({ blocks: view.props.blocks }),
        expect.any(Object)
      )
      expect(view.queryByRole("button", { name: "Restore" })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("NEW shows the French slow-loading notice and Retry action", () => {
    vi.useFakeTimers()
    try {
      const view = setup({}, "fr")
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("status")).toHaveTextContent(
        "L’aperçu est encore en cours de chargement"
      )
      expect(
        view.getByRole("button", { name: "Réessayer l’aperçu" })
      ).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("NEW calls the explicit Save handler once without synthesizing a keyboard event", () => {
    const view = setup()
    const { frame, callbacks } = handshake(view)
    const listener = vi.fn()
    window.addEventListener("keydown", listener)
    try {
      act(() => callbacks().save())
      expect(view.props.onSave).toHaveBeenCalledOnce()
      expect(listener).not.toHaveBeenCalled()
      fireEvent.load(frame)
      act(() => callbacks().save())
      expect(view.props.onSave).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener("keydown", listener)
    }
  })
})

describe("OF-1 refused editor data", () => {
  it("shows the unavailable notice with Retry at once when the frame refuses the editor's data, and Retry sends the current data again", blockProfile([]), () => {
    const view = setup()
    const refused = handshake(view, true, "frame-1", false)
    expect(refused.bridge.connect).toHaveBeenCalledOnce()
    // Not "loading" for good: the editor says so at once and offers Retry.
    expect(view.getByRole("status")).toHaveTextContent(
      "The page preview is unavailable"
    )
    const blocks = [createSampleBlock(bannerType)]
    view.rerender(<LivePreviewFrame {...view.props} blocks={blocks} />)
    fireEvent.click(view.getByRole("button", { name: "Retry preview" }))
    fireEvent.load(refused.frame)
    const fresh = handshake(view, true, "frame-2")
    expect(fresh.bridge.connect).toHaveBeenCalledWith(
      expect.objectContaining({ blocks }),
      expect.any(Object)
    )
    expect(view.queryByRole("status")).toBeNull()
    expect(view.queryByRole("button", { name: "Retry preview" })).toBeNull()
  })
})

describe("Unit A NEW parent import boundary", () => {
  it("NEW renders the shipping Page host without importing Canvas or block renderers", () => {
    const view = setup()
    const props = view.props
    view.unmount()
    const host = render(<PageLivePreview {...props} />)
    expect(host.getByTitle("Draft Page").tagName).toBe("IFRAME")
  })
})

describe("Unit A amendment3 NEW late loading guards", () => {
  it("NEW A-R2 retains slow notice through a late current-child handshake and subsequent pending edits", blockProfile([]), () => {
    vi.useFakeTimers()
    try {
      const block = createSampleBlock(bannerType)
      const view = setup({ blocks: [block] })
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      const { frame, bridge, callbacks } = handshake(view, false)
      const pending = recoveryCommit(block)
      bridge.hasActiveSession = () => true
      vi.mocked(bridge.capture).mockReturnValue(pending)
      act(() => callbacks().change(pending))
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.handle()?.capture()).toEqual(pending)
      expect(view.props.onActiveEditChange).toHaveBeenLastCalledWith(pending)
      expect(view.getByRole("status")).toHaveTextContent(
        "Still loading the preview"
      )
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      act(() => vi.advanceTimersByTime(15_000))
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.handle()?.capture()).toEqual(pending)
      act(() => callbacks().context(true))
      expect(frame.style.visibility).toBe("visible")
      expect(view.queryByRole("button", { name: "Retry preview" })).toBeNull()
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.handle()?.capture()).toEqual(pending)
      expect(view.props.onActiveEditChange).toHaveBeenLastCalledWith(pending)
    } finally {
      vi.useRealTimers()
    }
  })

  it("NEW A-R2 preserves qualified pending text and Retry on repeated loading context after timeout", blockProfile([]), () => {
    vi.useFakeTimers()
    try {
      const block = createSampleBlock(bannerType)
      const view = setup({ blocks: [block] })
      const { frame, bridge, callbacks } = handshake(view, false)
      const pending = recoveryCommit(block)
      bridge.hasActiveSession = () => true
      vi.mocked(bridge.capture).mockReturnValue(pending)
      act(() => callbacks().change(pending))
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.handle()?.capture()).toEqual(pending)
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      act(() => callbacks().context(false))
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.handle()?.capture()).toEqual(pending)
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      act(() => callbacks().context(true))
      expect(frame.style.visibility).toBe("visible")
      expect(view.queryByRole("button", { name: "Retry preview" })).toBeNull()
      expect(view.handle()?.capture()).toEqual(pending)
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.props.onActiveEditChange).toHaveBeenLastCalledWith(pending)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("Unit A amendment3 NEW reload loading guard", () => {
  it("NEW A-R2 re-arms the bounded notice when a new child loads after bootstrap timeout", () => {
    vi.useFakeTimers()
    try {
      const view = setup()
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      const frame = view.getByTitle("Draft Page") as HTMLIFrameElement
      fireEvent.load(frame)
      expect(view.queryByRole("button", { name: "Retry preview" })).toBeNull()
      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.props.onActiveEditConflict).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  it("NEW accepts a current unloading packet with null source and preserves the parent draft", blockProfile([]), () => {
    vi.useFakeTimers()
    try {
      const draftBlock = createSampleBlock(bannerType)
      const view = setup({ blocks: [draftBlock] })
      const { frame, bridge } = handshake(view)
      const sessionId = new URL(frame.src).searchParams.get("session")!

      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: window.location.origin,
            source: null,
            data: {
              source: LIVE_FRAME_SOURCE,
              type: "unloading",
              sessionId,
              pageId: "page-id",
              locale: "fr",
              generation: bridge.generation,
              buildId: bridge.buildId,
            },
          })
        )
      )

      expect(view.getByRole("status")).toHaveTextContent(
        "Preparing the page preview"
      )
      expect(frame.style.visibility).toBe("hidden")
      expect(view.props.blocks).toEqual([draftBlock])
      expect(bridge.disconnect).not.toHaveBeenCalled()
      expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
      expect(view.props.onActiveEditConflict).not.toHaveBeenCalled()

      act(() => vi.advanceTimersByTime(15_000))
      expect(view.getByRole("button", { name: "Retry preview" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })
  it("NEW ignores unloading from a nonmatching non-null source", () => {
    const view = setup()
    const { frame, bridge } = handshake(view)
    const sessionId = new URL(frame.src).searchParams.get("session")!

    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: window,
          data: {
            source: LIVE_FRAME_SOURCE,
            type: "unloading",
            sessionId,
            pageId: "page-id",
            locale: "fr",
            generation: bridge.generation,
            buildId: bridge.buildId,
          },
        })
      )
    )

    expect(view.queryByRole("status")).toBeNull()
    expect(frame.style.visibility).toBe("visible")
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
  })
  it("NEW ignores non-null-source unloading from a retired generation", () => {
    const view = setup()
    const { frame, child, bridge } = handshake(view)
    const sessionId = new URL(frame.src).searchParams.get("session")!

    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: child,
          data: {
            source: LIVE_FRAME_SOURCE,
            type: "unloading",
            sessionId,
            pageId: "page-id",
            locale: "fr",
            generation: "retired-generation",
            buildId: bridge.buildId,
          },
        })
      )
    )

    expect(frame.style.visibility).toBe("visible")
    expect(view.queryByRole("status")).toBeNull()
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
    expect(view.props.onActiveEditConflict).not.toHaveBeenCalled()
  })
  it("NEW refuses null-source unloading with mismatched origin, identity, generation, or build", () => {
    const view = setup()
    const { frame, bridge } = handshake(view)
    const sessionId = new URL(frame.src).searchParams.get("session")!
    const base = {
      source: LIVE_FRAME_SOURCE,
      type: "unloading",
      sessionId,
      pageId: "page-id",
      locale: "fr",
      generation: bridge.generation,
      buildId: bridge.buildId,
    }
    const invalid = [
      { origin: "https://wrong.example", data: base },
      { origin: window.location.origin, data: { ...base, sessionId: "other" } },
      { origin: window.location.origin, data: { ...base, pageId: "other" } },
      { origin: window.location.origin, data: { ...base, locale: "en" } },
      {
        origin: window.location.origin,
        data: { ...base, generation: "retired-generation" },
      },
      {
        origin: window.location.origin,
        data: { ...base, buildId: "retired-build" },
      },
    ]

    for (const event of invalid)
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            ...event,
            source: null,
          })
        )
      )

    expect(view.queryByRole("status")).toBeNull()
    expect(frame.style.visibility).toBe("visible")
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
    expect(view.props.onActiveEditConflict).not.toHaveBeenCalled()
  })
})

it.each(["retired-build", "test-build"])(
  "NEW B1-R1 ignores delayed %s ready from a retired generation after current child connects", blockProfile([]),
  (buildId) => {
    const block = createSampleBlock(bannerType)
    const view = setup({ blocks: [block] })
    const { frame, child, bridge } = handshake(view)
    expect(frame.style.visibility).toBe("visible")
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: child,
          data: {
            source: LIVE_FRAME_SOURCE,
            type: "ready",
            sessionId: new URL(frame.src).searchParams.get("session"),
            pageId: "page-id",
            locale: "fr",
            generation: "retired-generation",
            buildId,
          },
        })
      )
    )
    expect(child.__formulacmsLiveFrame).toBe(bridge)
    expect(bridge.disconnect).not.toHaveBeenCalled()
    expect(frame.style.visibility).toBe("visible")
    expect(
      view.queryByText("The site was updated. Reload the editor to continue.")
    ).toBeNull()
    expect(view.props.blocks).toEqual([block])
    expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
  }
)
it("NEW B1-R1 ignores retired notices from earlier generations while accepting current retirement", () => {
  const view = setup()
  const { frame, child, bridge } = handshake(view)
  const retired = (generation: string, buildId: string) =>
    new MessageEvent("message", {
      origin: window.location.origin,
      source: child,
      data: {
        source: LIVE_FRAME_SOURCE,
        type: "retired",
        sessionId: new URL(frame.src).searchParams.get("session"),
        pageId: "page-id",
        locale: "fr",
        generation,
        buildId,
      },
    })
  for (const buildId of ["retired-build", "test-build"])
    act(() => window.dispatchEvent(retired("retired-generation", buildId)))
  expect(bridge.disconnect).not.toHaveBeenCalled()
  expect(frame.style.visibility).toBe("visible")
  act(() => window.dispatchEvent(retired(bridge.generation, bridge.buildId)))
  expect(bridge.disconnect).toHaveBeenCalledOnce()
  expect(frame.style.visibility).toBe("hidden")
})
it("NEW B1-R1 ignores a current-generation ready with an unqualified claimed build", () => {
  const view = setup()
  const { frame, child, bridge } = handshake(view)
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: child,
        data: {
          source: LIVE_FRAME_SOURCE,
          type: "ready",
          sessionId: new URL(frame.src).searchParams.get("session"),
          pageId: "page-id",
          locale: "fr",
          generation: bridge.generation,
          buildId: "claimed-other-build",
        },
      })
    )
  )
  expect(bridge.disconnect).not.toHaveBeenCalled()
  expect(frame.style.visibility).toBe("visible")
  expect(
    view.queryByText("The site was updated. Reload the editor to continue.")
  ).toBeNull()
})
it("NEW keeps ready and retired messages bound to the current WindowProxy", () => {
  const view = setup()
  const { frame, child, bridge } = handshake(view)
  const sessionId = new URL(frame.src).searchParams.get("session")!

  for (const type of ["ready", "retired"] as const)
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: null,
          data: {
            source: LIVE_FRAME_SOURCE,
            type,
            sessionId,
            pageId: "page-id",
            locale: "fr",
            generation: bridge.generation,
            buildId: bridge.buildId,
          },
        })
      )
    )

  expect(child.__formulacmsLiveFrame).toBe(bridge)
  expect(bridge.disconnect).not.toHaveBeenCalled()
  expect(frame.style.visibility).toBe("visible")
  expect(view.queryByRole("status")).toBeNull()
})

it("NEW shows the site-update notice and rejects a mismatched child build while retaining parent data", blockProfile([]), () => {
  const block = createSampleBlock(bannerType)
  const view = setup({ blocks: [block] })
  const { frame, child, bridge } = handshake(view)
  // A genuine mismatch comes from the actual live replacement bridge.
  const updatedBridge: LiveFrameBridge = {
    ...bridge,
    generation: "updated-child",
    buildId: "new-build",
    connect: vi.fn(() => true),
    disconnect: vi.fn(),
  }
  child.__formulacmsLiveFrame = updatedBridge
  act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: child,
        data: {
          source: LIVE_FRAME_SOURCE,
          type: "ready",
          sessionId: new URL(frame.src).searchParams.get("session"),
          pageId: "page-id",
          locale: "fr",
          generation: "updated-child",
          buildId: "new-build",
        },
      })
    )
  )
  expect(view.getByRole("status")).toHaveTextContent(
    "The site was updated. Reload the editor to continue."
  )
  expect(view.props.blocks).toEqual([block])
  expect(bridge.disconnect).not.toHaveBeenCalled()
  expect(updatedBridge.connect).not.toHaveBeenCalled()
  expect(view.props.onInlineEditCommit).not.toHaveBeenCalled()
})

describe("Conflict recovery", () => {
  it("shows the preview again after the conflicted buffer is discarded", () => {
    const view = setup()
    const { frame, callbacks } = handshake(view)
    expect(frame.style.visibility).toBe("visible")
    // The fake bridge sends context(true) once, as the compiled frame does.
    act(() => callbacks().conflict())
    expect(frame.style.visibility).toBe("hidden")
    act(() => view.handle()?.discardActiveEdit?.())
    view.rerender(
      <LivePreviewFrame
        {...view.props}
        inlineEditingBlocked={false}
        title="Draft Page"
      />
    )
    expect(frame.style.visibility).toBe("visible")
  })

  it("returns to loading, not ready, when the last context was not ready", () => {
    const view = setup()
    const { frame, callbacks } = handshake(view, false)
    act(() => callbacks().conflict())
    act(() => view.handle()?.discardActiveEdit?.())
    expect(frame.style.visibility).toBe("hidden")
  })
})


it("initial fit is measured before passive effects and pane resize changes only Fit", () => {
  mockMobileQuery(false)
  let phase = "render"
  let width = 640
  let resize: (() => void) | undefined
  const measurements: string[] = []
  const measure = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => { measurements.push(phase); return width })
  function Sentinel() {
    useLayoutEffect(() => { phase = "layout" }, [])
    useEffect(() => { phase = "passive" }, [])
    return null
  }
  const fixture = setup()
  const props = fixture.props
  fixture.unmount()
  // setup's independent fixture has already measured; isolate the traced mount.
  measurements.length = 0
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback } observe() {} disconnect() {} })
  const view = render(<><Sentinel /><LivePreviewFrame {...props} /></>)
  expect(measurements[0]).toBe("layout")
  expect(view.getByRole("button", { name: "Desktop" })).toHaveAttribute("aria-pressed", "true")
  expect(view.container.querySelector("iframe")?.style.transform).toBe(`scale(${640 / 1280})`)
  width = 320
  act(() => resize?.())
  expect(view.container.querySelector("iframe")?.style.transform).toBe(`scale(${320 / 1280})`)
  width = 1280
  act(() => resize?.())
  expect(view.getByRole("button", { name: "Desktop" })).toHaveAttribute("aria-pressed", "true")
  expect(view.container.querySelector("iframe")?.style.transform).toBe("scale(1)")
  measure.mockRestore()
  vi.unstubAllGlobals()
})

// B178: a keyboard-focused field never sits under the sticky preview bar.
it("publishes the sticky bar's height as the preview scroller's top scroll padding", () => {
  const observers: { node: Element; callback: () => void }[] = []
  let barHeight = 106
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("sticky") ? barHeight : 0
    })
  const fixture = setup()
  const props = fixture.props
  fixture.unmount()
  // setup() installs its own no-op observer; record observed nodes after it.
  vi.stubGlobal("ResizeObserver", class {
    callback: () => void
    constructor(callback: () => void) { this.callback = callback }
    observe(node: Element) { observers.push({ node, callback: this.callback }) }
    disconnect() {}
  })
  try {
    const view = render(<div data-preview-scroller=""><LivePreviewFrame {...props} /></div>)
    const scroller = view.container.querySelector<HTMLElement>("[data-preview-scroller]")!
    const bar = view.container.querySelector("[data-preview-toolbar-row]")!.parentElement!
    const resizeBar = () => act(() => observers.find((entry) => entry.node === bar)!.callback())
    // Desktop: controls row plus the 40 px toolbar row.
    expect(scroller.style.getPropertyValue(PREVIEW_BAR_HEIGHT)).toBe("106px")
    // Phone: the controls wrap and the toolbar row is 66 px.
    barHeight = 172
    resizeBar()
    expect(scroller.style.getPropertyValue(PREVIEW_BAR_HEIGHT)).toBe("172px")
    // A hidden preview has no bar to clear.
    barHeight = 0
    resizeBar()
    expect(scroller.style.getPropertyValue(PREVIEW_BAR_HEIGHT)).toBe("0px")
    view.unmount()
    expect(scroller.style.getPropertyValue(PREVIEW_BAR_HEIGHT)).toBe("")
  } finally {
    height.mockRestore()
    vi.unstubAllGlobals()
  }
})

// P2 has no placement preference: one fixed row hosts the active field's toolbar.
it("reserves the toolbar row before, during and after editing without replacing the frame", () => {
  const view = setup()
  const { frame, callbacks } = handshake(view)
  const row = view.container.querySelector("[data-preview-toolbar-row]")!
  const source = frame.src
  const titleEditor = new Editor({ extensions: extensionsForContract("title") })
  const fullEditor = new Editor({ extensions: extensionsForContract("full") })
  try {
    expect(row).toHaveClass("h-10", "items-center", "overflow-x-auto", "overflow-y-hidden",
      "max-md:h-[66px]", "max-md:items-start", "max-md:overflow-visible")
    const reservedClasses = row.className
    const expectReservedRow = () => {
      expect(row.className).toBe(reservedClasses)
      expect(view.container.querySelector("[data-preview-toolbar-row]")).toBe(row)
    }
    expect(row.parentElement).toHaveClass("sticky", "top-0", "bg-background")
    expect(row).toBeEmptyDOMElement()
    expectReservedRow()
    expect(view.getAllByRole("combobox")).toHaveLength(1)
    act(() => callbacks().activeEditor?.(titleEditor, { contract: "title" }))
    expect(view.getAllByRole("toolbar")).toHaveLength(1)
    expectReservedRow()
    expect(view.getByRole("toolbar")).toHaveClass("w-max", "shrink-0",
      "max-md:w-full", "max-md:max-w-full", "max-md:min-w-0", "max-md:flex-wrap")
    // Titles show the style list for the heading level.
    expect(view.getByRole("combobox", { name: "Paragraph style" })).toBeInTheDocument()
    act(() => callbacks().activeEditor?.(fullEditor, { contract: "full" }))
    expect(view.getAllByRole("toolbar")).toHaveLength(1)
    expectReservedRow()
    expect(view.getByRole("toolbar")).toHaveClass("w-max", "shrink-0",
      "max-md:w-full", "max-md:max-w-full", "max-md:min-w-0", "max-md:flex-wrap")
    expect(view.getByRole("combobox", { name: "Paragraph style" })).toBeInTheDocument()
    expect(view.getByRole("button", { name: "Code block" })).toBeInTheDocument()
    act(() => callbacks().activeEditor?.(titleEditor, { contract: "title" }))
    // Titles show the style list for the heading level.
    expect(view.getByRole("combobox", { name: "Paragraph style" })).toBeInTheDocument()
    act(() => callbacks().activeEditor?.(fullEditor, { contract: "full" }))
    expect(view.getByRole("combobox", { name: "Paragraph style" })).toBeInTheDocument()
    expect(view.container.querySelector("[data-preview-toolbar-row]")).toBe(row)
    expect(row).toHaveClass("h-10")
    const button = row.querySelector<HTMLButtonElement>("button")!
    const focus = vi.spyOn(button, "focus")
    act(() => callbacks().focusToolbar?.())
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(row.contains(document.activeElement)).toBe(true)
    act(() => callbacks().activeEditor?.(null, { contract: "full" }))
    expect(row).toBeEmptyDOMElement()
    expectReservedRow()
    expect(row).toHaveClass("h-10")
    expect(view.container.querySelector("iframe")).toBe(frame)
    expect(frame.src).toBe(source)
  } finally { view.unmount(); titleEditor.destroy(); fullEditor.destroy() }
})


it.each(["blur to parent", "Escape", "frame reload", "language switch"] as const)(
  "empties the reserved toolbar row on %s",
  (ending) => {
    const view = setup()
    const { frame, callbacks } = handshake(view)
    const editor = new Editor({ extensions: extensionsForContract("full") })
    try {
      act(() => callbacks().activeEditor?.(editor, { contract: "full" }))
      expect(view.getByRole("toolbar")).toBeInTheDocument()
      if (ending === "frame reload") fireEvent.load(frame)
      else if (ending === "language switch")
        view.rerender(<LivePreviewFrame {...view.props} locale="en" />)
      else act(() => callbacks().change(null))
      const row = view.container.querySelector("[data-preview-toolbar-row]")!
      expect(row).toBeEmptyDOMElement()
      expect(row).toHaveClass("h-10")
      expect(view.queryByRole("toolbar")).toBeNull()
      // The bridge owns clearing chrome, even before TipTap is destroyed.
      expect(editor.isDestroyed).toBe(false)
    } finally { view.unmount(); editor.destroy() }
  }
)
