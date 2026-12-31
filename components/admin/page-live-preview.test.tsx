import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/lib/blocks/builder", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenMetadata(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { prepareBlockTitles } from "@/lib/rich-text/title-write"
import { asFixtureCards, fixtureCardsType, fixtureCardsDef, fixtureAsBlock } from "@/test-utils/fixture-blocks"
import { FixtureParts, playPartGroups } from "@/test-utils/fixture-renderers"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  const { withScreenBlocks } = await import("@/test-utils/screen-blocks")
  return withScreenBlocks(withFixtureBlocks(await importOriginal()))
})
const titleDoc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text }],
      },
    ],
  })
import { blockProfile, blockProfileAny } from "@/test-utils/block-profile"
import { PREVIEW_ENTRY_CASES, PREVIEW_ENTRY_TYPES, createPreviewEntryFixture } from "@/test-utils/preview-entry.testFixtures"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import * as React from "react"
import { withScript } from "@/lib/site/with-script"
import { createPortal } from "react-dom"
import { RichTextEditor, Toolbar, type PreviewToolbarInfo } from "./rich-text-editor"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { renderToStaticMarkup } from "react-dom/server"
import type { BlockBodyRendererProps } from "@/components/content-types/types"
import { DefaultBlockBodyContent } from "@/components/blocks/_shared/default-block-body"
import { act, fireEvent, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { Editor, JSONContent } from "@tiptap/core"
import { closeHistory, undoDepth } from "@tiptap/pm/history"
import { validateStrict } from "@/convex/lib/richtext/strict"
import {
  blockDefs,
  createDefaultBlock,
  readBlockDefinition,
  type Block,
  type Primitive,
} from "@/convex/lib/blocks"
import { group, image, list, richText } from "@/convex/lib/blocks/primitives"
import { setValueAtFieldPath } from "./page-editor/lib/field-path"
import {
  applyPageField,
  capturePageField,
} from "./page-editor/lib/page-inline-draft"
import type { PreviewInlineEditCommit } from "./visual-editing-types"
import type { PreviewActiveEditHandle } from "./visual-editing-types"
import { RichTextContent } from "@/components/blocks/rich-text-content"
import {
  isBlockMostlyInView,
  PageLivePreviewCanvas as PageLivePreview,
} from "./page-live-preview-canvas"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import {
  createLiveFrameController,
  type LiveFrameBridge,
  type LiveFrameCallbacks,
  type LiveFrameInput,
} from "./live-preview-frame-bridge"

const configuredSite = vi.hoisted(() => ({ defaults: {} }))
vi.mock("@/components/blocks/presentations/site-defaults", () => ({
  SITE_PRESENTATION_DEFAULTS: configuredSite.defaults,
}))
beforeEach(() => {
  for (const key of Object.keys(configuredSite.defaults))
    Reflect.deleteProperty(configuredSite.defaults, key)
  previewScrollIntoView.mockClear()
})

const previewScrollIntoView = vi.fn()
const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollIntoView"
)
const rangeRectDescriptors = {
  getClientRects: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getClientRects"
  ),
  getBoundingClientRect: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect"
  ),
}
beforeAll(() => {
  // jsdom has no layout/scroll API; match the sibling preview suite's seam.
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: previewScrollIntoView,
  })
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  })
})
afterAll(() => {
  if (scrollIntoViewDescriptor)
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoViewDescriptor)
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  for (const [key, descriptor] of Object.entries(rangeRectDescriptors)) {
    if (descriptor) Object.defineProperty(Range.prototype, key, descriptor)
    else Reflect.deleteProperty(Range.prototype, key)
  }
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const pm = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  })
function hero(id: string, title: string): Block {
  return { ...createSampleBlock(articleType), id,
    primary: { heading: titleDoc(title), body: pm("Copy") } }
}

function setup(
  blocks = [hero("hero-1", "First")],
  extra: Partial<Parameters<typeof PageLivePreview>[0]> = {},
  adminLocale: "en" | "fr" = "en"
) {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub)
  const onCommit = vi.fn()
  const onChange = vi.fn()
  const onConflict = vi.fn()
  let handle: PreviewActiveEditHandle | null = null
  const baseProps = {
    pageType: "page",
    title: "Preview",
    blocks,
    locale: "en",
    defaultLocale: "en",
    contentEpoch: 0,
    renderContext: undefined as BlockRenderContext | undefined,
    selectedBlockId: null,
    onSelectBlock: vi.fn(),
    onSelectField: vi.fn(),
    onInlineEditCommit: onCommit,
    controlledInlineEnabled: false,
    onActiveEditHandleChange: (next: PreviewActiveEditHandle | null) => {
      handle = next
    },
    onActiveEditChange: onChange,
    onActiveEditConflict: onConflict,
    ...extra,
  }
  // S-10 hides the whole contact block when Form is off. Editing fixtures
  // need Form on; query inline editors separately from its read-only inputs.
  baseProps.renderContext = {
    locale: baseProps.locale,
    defaultLocale: baseProps.defaultLocale,
    pagePaths: {},
    relationCards: {},
    ...baseProps.renderContext,
    moduleAvailability: {
      form: true,
      ...baseProps.renderContext?.moduleAvailability,
    },
  }
  onCommit.mockImplementation((commit: PreviewInlineEditCommit) => {
    const next = applyPageField(
      baseProps.blocks,
      baseProps.locale,
      commit,
      baseProps.contentEpoch ?? 0,
      baseProps.renderContext?.presentationCatalog?.revision ?? ""
    )
    if (!next) return false
    baseProps.blocks = next
    view.rerender(<PageLivePreview {...baseProps} />)
    return true
  })
  const view = render(<PageLivePreview {...baseProps} />, { locale: adminLocale })
  return {
    ...view,
    onCommit,
    onChange,
    onConflict,
    baseProps,
    handle: () => handle,
  }
}
function enableEditing(view: ReturnType<typeof setup>) {
  view.baseProps.controlledInlineEnabled = true
  view.rerender(<PageLivePreview {...view.baseProps} />)
}
async function begin(
  view: ReturnType<typeof setup>,
  fieldPath = "primary.heading"
) {
  enableEditing(view)
  const target = view.container.querySelector(
    `[data-preview-field="${fieldPath}"]`
  )!
  fireEvent.click(target)
  const host = await view.findByRole("textbox")
  return { host, editor: (host as HTMLElement & { editor: Editor }).editor }
}
/** TipTap focuses an opened field again one frame later; a field left before that takes the cursor back. */
async function tiptapLateFocus(editor: Editor) {
  await waitFor(() => expect(editor.isFocused).toBe(true))
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

// Real controller + mounted Canvas/TipTap, with separate asynchronous parent
// render and bridge delivery queues. The transport delays; it never reconciles.
async function asyncFrame() {
  const catalog = await readBlockPresentationCatalog()
  const view = setup(undefined, {
    renderContext: {
      locale: "en",
      defaultLocale: "en",
      pagePaths: {},
      presentationCatalog: catalog,
    },
  })
  let parent: LiveFrameInput = {
    sessionId: "async-session",
    pageId: "async-page",
    buildId: "async-build",
    pageType: "page",
    locale: "en",
    defaultLocale: "en",
    languageVersion: 3,
    title: "Preview",
    blocks: view.baseProps.blocks,
    contentEpoch: 0,
    catalogRevision: catalog.revision,
    selectedBlockId: null,
    inlineEditingEnabled: true,
    mode: "light",
  }
  const snapshots: LiveFrameInput[] = []
  const deliveries: LiveFrameInput[] = []
  const accepted = vi.fn((commit: PreviewInlineEditCommit) => {
    const blocks = applyPageField(
      parent.blocks,
      "en",
      commit,
      0,
      catalog.revision
    )
    if (!blocks) return false
    parent = { ...parent, blocks }
    snapshots.push(parent)
    return true
  })
  const controller = createLiveFrameController(parent, {
    selectBlock: vi.fn(),
    selectField: vi.fn(),
    commit: accepted,
    change: vi.fn(),
    conflict: view.onConflict,
    save: vi.fn(),
    unavailable: vi.fn(),
    context: vi.fn(),
  })
  let childCallbacks!: LiveFrameCallbacks
  const bridge: LiveFrameBridge = {
    ...parent,
    generation: "async-child",
    connect: (_input, callbacks) => {
      childCallbacks = callbacks
      return true
    },
    replaceInput: (input) => {
      deliveries.push(input)
      return true
    },
    disconnect() {},
    capture: () => null,
    acceptCapture() {},
    hasActiveSession: () => view.handle()?.hasActiveSession() ?? false,
    isComposing: () => view.handle()?.isComposing() ?? false,
  }
  expect(controller.connect(bridge)).toBe(true)
  const bind = (commit: PreviewInlineEditCommit) => ({
    ...commit,
    frameBinding: {
      sessionId: parent.sessionId,
      pageId: parent.pageId,
      generation: bridge.generation,
      buildId: parent.buildId,
      languageVersion: parent.languageVersion,
    },
  })
  view.onCommit.mockImplementation((commit) =>
    childCallbacks.commit(bind(commit))
  )
  view.onChange.mockImplementation((commit) =>
    childCallbacks.change(commit ? bind(commit) : null)
  )
  const mounted = await begin(view)
  const turn = (action: () => void) =>
    act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => {
          action()
          resolve()
        }, 0)
      })
    })
  return {
    ...mounted,
    view,
    parent: () => parent,
    setParent: (input: LiveFrameInput) => {
      parent = input
    },
    accepted,
    snapshots,
    controller,
    childCallbacks: () => childCallbacks,
    echo: (input: LiveFrameInput) =>
      turn(() => expect(controller.replaceInput(input)).toBe(true)),
    deliver: (index: number) =>
      turn(() => {
        const input = deliveries.at(index)!
        view.baseProps.blocks = input.blocks
        view.baseProps.locale = input.locale
        view.baseProps.contentEpoch = input.contentEpoch ?? 0
        view.baseProps.renderContext = {
          ...view.baseProps.renderContext!,
          presentationCatalog: {
            ...catalog,
            revision: input.catalogRevision ?? "",
          },
        }
        // Runtime's Canvas props forward the input's reconciliation receipt.
        Object.assign(view.baseProps, { inlineEditEcho: input.inlineEditEcho })
        view.rerender(<PageLivePreview {...view.baseProps} />)
      }),
  }
}

describe("async inline echo source contract", () => {
  it("NEW accepts three character edits across late and reordered actual controller/bridge echoes", blockProfile([]), async () => {
    const frame = await asyncFrame()
    const { editor, host, view } = frame
    act(() => editor.commands.setTextSelection(3))
    for (const char of ["a", "b", "c"]) {
      act(() => editor.commands.insertContent(char))
      await frame.echo(frame.snapshots.at(-1)!)
    }
    const latest = JSON.stringify(editor.getJSON())
    const selection = editor.state.selection.from
    const textDOM = host.firstChild
    // Bridge setInput commits can lag typing, and snapshots arrive out of order.
    for (const index of [1, 0, 2]) await frame.deliver(index)
    expect(view.onConflict).not.toHaveBeenCalled()
    expect(view.getByRole("textbox")).toBe(host)
    expect(host.firstChild).toBe(textDOM)
    expect(editor.state.selection.from).toBe(selection)
    expect(JSON.stringify(editor.getJSON())).toBe(latest)
    act(() => editor.commands.insertContent("d"))
    expect(frame.accepted).toHaveBeenCalledTimes(4)
    expect(frame.parent().blocks[0].primary).toMatchObject({
      heading: JSON.stringify(editor.getJSON()),
    })
    expect(view.onConflict).not.toHaveBeenCalled()
    act(() => editor.commands.undo())
    expect(JSON.stringify(editor.getJSON())).not.toBe(latest)
    expect(view.onConflict).not.toHaveBeenCalled()
    act(() => editor.commands.redo())
    const acceptedText = editor.getText()
    fireEvent.keyDown(host, { key: "Escape" })
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.container.querySelector("h2")?.textContent).toBe(acceptedText)
  })

  it("NEW keeps controller authority on the latest character when parent renders arrive out of order", blockProfile([]), async () => {
    const frame = await asyncFrame()
    for (const char of ["a", "b", "c"])
      act(() => frame.editor.commands.insertContent(char))
    // Parent snapshots themselves arrive late, before bridge deliveries.
    for (const index of [2, 0, 1, 0]) {
      await frame.echo(frame.snapshots[index])
      await frame.deliver(-1)
    }
    act(() => frame.editor.commands.insertContent("d"))
    expect(frame.accepted).toHaveBeenCalledTimes(4)
    expect(frame.parent().blocks[0].primary).toMatchObject({
      heading: JSON.stringify(frame.editor.getJSON()),
    })
    expect(frame.view.onConflict).not.toHaveBeenCalled()
  })

  it("NEW recognizes repeated own values after backspace without rewinding the island", blockProfile([]), async () => {
    const frame = await asyncFrame()
    act(() => frame.editor.commands.insertContent("a"))
    await frame.echo(frame.snapshots[0])
    act(() => frame.editor.commands.insertContent("b"))
    await frame.echo(frame.snapshots[1])
    act(() => {
      const end = frame.editor.state.selection.from
      frame.editor.commands.deleteRange({ from: end - 1, to: end })
    })
    await frame.echo(frame.snapshots[2])
    expect(frame.snapshots[0].blocks).toEqual(frame.snapshots[2].blocks)
    for (const index of [2, 1, 0, 1]) await frame.deliver(index)
    expect(frame.editor.getText()).toBe("Firsta")
    expect(frame.view.onConflict).not.toHaveBeenCalled()
    act(() => frame.editor.commands.insertContent("c"))
    expect(frame.accepted).toHaveBeenCalledTimes(4)
    expect(frame.parent().blocks[0].primary).toMatchObject({
      heading: titleDoc("Firstac"),
    })
  })

  it.each(["new-value", "historical-own-value"] as const)(
    "NEW refuses a genuine external %s even after own echo recognition", blockProfile([]),
    async (kind) => {
      const frame = await asyncFrame()
      for (const char of ["a", "b", "c"])
        act(() => frame.editor.commands.insertContent(char))
      await frame.echo(frame.snapshots[2])
      await frame.deliver(-1)
      const external: LiveFrameInput = {
        ...frame.parent(),
        // Ordinary external edits have no accepted inline output provenance.
        blocks: frame.parent().blocks.map((block) => ({
          ...block,
          primary: {
            ...block.primary,
            heading: kind === "new-value" ? pm("external") : pm("Firsta"),
          },
        })) as Block[],
      }
      // A caller-supplied receipt must not grant controller echo authority.
      external.inlineEditEcho = frame.view.handle()!.capture()!
      frame.setParent(external)
      await frame.echo(external)
      await frame.deliver(-1)
      expect(frame.view.onConflict).toHaveBeenCalled()
      expect(frame.view.getByRole("textbox")).toBe(frame.host)
      const acceptedBefore = frame.accepted.mock.calls.length
      act(() => frame.editor.commands.insertContent(" refused"))
      expect(frame.accepted).toHaveBeenCalledTimes(acceptedBefore)
      // Even a later real own receipt cannot revive a conflicted activation.
      await frame.echo(frame.snapshots[0])
      await frame.deliver(-1)
      expect(JSON.stringify(frame.view.baseProps.blocks)).not.toContain(
        "refused"
      )
      act(() => frame.editor.commands.insertContent(" still refused"))
      expect(frame.accepted).toHaveBeenCalledTimes(acceptedBefore)
    }
  )

  it("NEW preserves unrelated parent fields while delayed own echoes remain compatible", blockProfile([]), async () => {
    const frame = await asyncFrame()
    for (const char of ["a", "b", "c"])
      act(() => frame.editor.commands.insertContent(char))
    const unrelated = {
      ...frame.parent(),
      blocks: frame.parent().blocks.map((block) => {
        if (block.type !== articleType)
          throw new Error("Expected hero fixture")
        return {
          ...block,
          primary: { ...block.primary, body: pm("external retained") },
        }
      }),
    }
    await frame.echo(frame.snapshots[0])
    frame.setParent(unrelated)
    await frame.echo(unrelated)
    await frame.deliver(0)
    await frame.deliver(1)
    expect(frame.view.baseProps.blocks[0].primary).toMatchObject({
      body: pm("external retained"),
      heading: titleDoc("Firstabc"),
    })
    act(() => frame.editor.commands.insertContent("d"))
    expect(frame.accepted).toHaveBeenCalledTimes(4)
    expect(frame.parent().blocks[0].primary).toMatchObject({
      body: pm("external retained"),
      heading: titleDoc("Firstabcd"),
    })
    expect(frame.view.onConflict).not.toHaveBeenCalled()
  })

  it.each(["epoch", "presentation", "disabled", "removed"] as const)(
    "NEW invalidates an accepted echo after %s changes without authorizing more writes", blockProfile([]),
    async (kind) => {
      const frame = await asyncFrame()
      act(() => frame.editor.commands.insertContent("a"))
      const old = frame.snapshots[0]
      const changed: LiveFrameInput = {
        ...old,
        ...(kind === "epoch" ? { contentEpoch: 1 } : {}),
        blocks:
          kind === "removed"
            ? []
            : old.blocks.map((block) => ({
                ...block,
                ...(kind === "presentation"
                  ? { presentationIdV1: "centered" }
                  : {}),
                ...(kind === "disabled" ? { enabled: false } : {}),
              })),
      }
      await frame.echo(changed)
      await frame.deliver(-1)
      expect(frame.view.onConflict).toHaveBeenCalled()
      // The host may unmount when its owning block is removed/disabled.
      if (kind !== "removed" && kind !== "disabled") {
        act(() => frame.editor.commands.insertContent(" refused"))
        expect(frame.accepted).toHaveBeenCalledTimes(1)
      }
    }
  )

  it("keeps typing when only the list of all blocks changes in the editor and the preview", blockProfile([]), async () => {
    const frame = await asyncFrame()
    act(() => frame.editor.commands.insertContent("a"))
    frame.setParent({ ...frame.snapshots[0], catalogRevision: "changed" })
    await frame.echo(frame.parent())
    await frame.deliver(-1)
    act(() => frame.editor.commands.insertContent("b"))
    expect(frame.accepted).toHaveBeenCalledTimes(2)
    expect(frame.parent().blocks[0].primary).toMatchObject({
      heading: titleDoc("Firstab"),
    })
    expect(frame.view.onConflict).not.toHaveBeenCalled()
    expect(frame.view.getByRole("textbox")).toBe(frame.host)
  })

  it("NEW cannot reuse an earlier activation's receipt after discard and re-entry", blockProfile([]), async () => {
    const frame = await asyncFrame()
    act(() => frame.editor.commands.insertContent("a"))
    await frame.echo(frame.snapshots[0])
    await frame.deliver(-1)
    const oldSession = frame.view.handle()!.capture()!.inlineSessionId
    act(() => frame.view.handle()!.discardActiveEdit!())
    const fresh = await begin(frame.view)
    expect(frame.view.handle()!.capture()!.inlineSessionId).not.toBe(oldSession)
    act(() => fresh.editor.commands.insertContent("b"))
    await frame.echo(frame.snapshots[0])
    await frame.deliver(-1)
    expect(frame.view.onConflict).toHaveBeenCalled()
    act(() => fresh.editor.commands.insertContent(" refused"))
    expect(frame.accepted).toHaveBeenCalledTimes(2)
  })
})

describe("B1 parent draft and uncontrolled inline DOM", () => {
  it("NEW accepts DOM typing through the frame controller before the parent echoes its draft", blockProfile([]), async () => {
    const catalog = await readBlockPresentationCatalog()
    const sample = createSampleBlock(articleType)
    const view = setup(
      [
        {
          ...sample,
          id: "verification-hero-a",
          enabled: true,
          presentationIdV1: "centered",
          primary: { ...sample.primary, heading: titleDoc("Repeated headline") },
        },
      ],
      {
        renderContext: {
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
          relationCards: {},
          presentationCatalog: catalog,
        },
      }
    )
    let parent: LiveFrameInput = {
      sessionId: "native-session",
      pageId: "native-page",
      buildId: "native-build",
      pageType: "page",
      locale: "en",
      defaultLocale: "en",
      languageVersion: 3,
      title: "Preview",
      blocks: view.baseProps.blocks,
      contentEpoch: 0,
      catalogRevision: catalog.revision,
      selectedBlockId: null,
      inlineEditingEnabled: true,
      mode: "light",
    }
    const accepted = vi.fn((commit: PreviewInlineEditCommit) => {
      const blocks = applyPageField(
        parent.blocks,
        "en",
        commit,
        0,
        catalog.revision
      )
      if (!blocks) return false
      // A separate parent React root owns this draft; no synchronous child echo.
      parent = { ...parent, blocks }
      return true
    })
    const controller = createLiveFrameController(parent, {
      selectBlock: vi.fn(),
      selectField: vi.fn(),
      commit: accepted,
      change: vi.fn(),
      conflict: view.onConflict,
      save: vi.fn(),
      unavailable: vi.fn(),
      context: vi.fn(),
    })
    let childCallbacks!: LiveFrameCallbacks
    const bridge: LiveFrameBridge = {
      ...parent,
      generation: "native-child",
      connect: (_input, callbacks) => {
        childCallbacks = callbacks
        return true
      },
      replaceInput: () => true,
      disconnect() {},
      capture: () => null,
      acceptCapture() {},
      hasActiveSession: () => view.handle()?.hasActiveSession() ?? false,
      isComposing: () => view.handle()?.isComposing() ?? false,
    }
    expect(controller.connect(bridge)).toBe(true)
    const bind = (commit: PreviewInlineEditCommit) => ({
      ...commit,
      frameBinding: {
        sessionId: parent.sessionId,
        pageId: parent.pageId,
        generation: bridge.generation,
        buildId: parent.buildId,
        languageVersion: parent.languageVersion,
      },
    })
    view.onCommit.mockImplementation((commit) =>
      childCallbacks.commit(bind(commit))
    )
    view.onChange.mockImplementation((commit) =>
      childCallbacks.change(commit ? bind(commit) : null)
    )
    const { host, editor } = await begin(view)
    // Browser typing mutates the editor DOM before ProseMirror observes input.
    // jsdom input is untrusted and does not substitute for native browser proof.
    const text = host.querySelector("span")!.firstChild!
    text.textContent += " [native Escape]"
    fireEvent.input(host, { inputType: "insertText", data: " [native Escape]" })
    await waitFor(() => expect(accepted).toHaveBeenCalledTimes(1))
    const exact = JSON.stringify(editor.getJSON())
    expect(parent.blocks[0].primary).toMatchObject({ heading: exact })
    expect(view.baseProps.blocks[0].primary).toMatchObject({
      heading: titleDoc("Repeated headline"),
    })
    expect(view.onConflict).not.toHaveBeenCalled()
    expect(view.getByRole("textbox")).toBe(host)
    // Callback-only child renders must retain the accepted local baseline.
    const latestChange = vi.fn(view.baseProps.onActiveEditChange)
    view.baseProps.onActiveEditChange = latestChange
    view.rerender(<PageLivePreview {...view.baseProps} />)
    act(() => {
      editor.commands.focus("end")
      editor.commands.insertContent(" again")
    })
    expect(accepted).toHaveBeenCalledTimes(2)
    expect(latestChange).toHaveBeenCalled()
    expect(view.onConflict).not.toHaveBeenCalled()
    // Then the actual parent echo acknowledges the same canonical value.
    view.baseProps.blocks = parent.blocks
    expect(controller.replaceInput(parent)).toBe(true)
    view.rerender(<PageLivePreview {...view.baseProps} />)
    expect(view.getByRole("textbox")).toBe(host)
    expect(view.onConflict).not.toHaveBeenCalled()
    fireEvent.keyDown(host, { key: "Escape" })
    expect(view.queryByRole("textbox")).toBeNull()
    expect(parent.blocks[0].primary).toMatchObject({
      heading: titleDoc("Repeated headline [native Escape] again"),
    })
  })

  it.each(["same-field", "epoch", "presentation"] as const)(
    "NEW still refuses a changed %s parent input after locally accepted typing", blockProfile([]),
    async (kind) => {
      const catalog = await readBlockPresentationCatalog()
      const view = setup(undefined, {
        renderContext: {
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
          presentationCatalog: catalog,
        },
      })
      view.onCommit.mockImplementation(
        (commit) =>
          applyPageField(
            view.baseProps.blocks,
            "en",
            commit,
            0,
            catalog.revision
          ) !== null
      )
      const { host, editor } = await begin(view)
      act(() => editor.commands.insertContent(" accepted"))
      expect(view.onConflict).not.toHaveBeenCalled()
      if (kind === "same-field")
        view.baseProps.blocks = view.baseProps.blocks.map((block) => ({
          ...block,
          primary: { ...block.primary, heading: titleDoc("external") },
        })) as Block[]
      if (kind === "epoch") view.baseProps.contentEpoch = 1
      if (kind === "presentation")
        view.baseProps.blocks = view.baseProps.blocks.map((block) => ({
          ...block,
          presentationIdV1: "centered",
        }))
      const before = JSON.stringify(view.baseProps.blocks)
      view.rerender(<PageLivePreview {...view.baseProps} />)
      expect(view.onConflict).toHaveBeenCalled()
      expect(view.getByRole("textbox")).toBe(host)
      expect(view.handle()?.capture()?.value).toBe(
        JSON.stringify(editor.getJSON())
      )
      act(() => editor.commands.insertContent(" rejected"))
      expect(JSON.stringify(view.baseProps.blocks)).toBe(before)
      expect(view.onCommit).toHaveBeenCalledTimes(1)
    }
  )

  it("NEW explicit conflict Discard clears only the transient island and cannot revive rejected text", blockProfile([]), async () => {
    const view = setup()
    let pending: PreviewInlineEditCommit | null = null
    const currentPending = (): PreviewInlineEditCommit | null => pending
    view.onChange.mockImplementation((commit) => {
      pending = commit
    })
    const { editor } = await begin(view)
    act(() => editor.commands.insertContent(" accepted"))
    view.baseProps.blocks = view.baseProps.blocks.map((block) => {
      if (block.type !== articleType) throw new Error("Expected hero fixture")
      return {
        ...block,
        primary: {
          ...block.primary,
          heading: titleDoc("external"),
          eyebrow: "manual retained",
        },
      }
    })
    view.rerender(<PageLivePreview {...view.baseProps} />)
    expect(view.onConflict).toHaveBeenCalled()
    expect(currentPending()?.value).toContain("accepted")
    const canonical = JSON.stringify(view.baseProps.blocks)
    view.onConflict.mockClear()
    act(() => {
      pending = null
      const handle = view.handle() as PreviewActiveEditHandle & {
        discardActiveEdit?(): void
      }
      handle.discardActiveEdit?.()
    })
    view.rerender(<PageLivePreview {...view.baseProps} />)
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.onConflict).not.toHaveBeenCalled()
    expect(pending).toBeNull()
    expect(JSON.stringify(view.baseProps.blocks)).toBe(canonical)
    const fresh = await begin(view)
    expect(fresh.editor.getText()).toBe("external")
    expect(JSON.stringify(view.baseProps.blocks)).toBe(canonical)
  })

  it("NEW Enter in a title inserts nothing, Shift+Enter breaks the line and composing Escape refuses cancellation", blockProfile([]), async () => {
    const view = setup()
    const { host, editor } = await begin(view)
    fireEvent.keyDown(host, { key: "Enter" })
    expect(JSON.stringify(editor.getJSON())).not.toContain("hardBreak")
    fireEvent.keyDown(host, { key: "Enter", shiftKey: true })
    expect(JSON.stringify(editor.getJSON())).toContain("hardBreak")
    fireEvent.compositionStart(host)
    fireEvent.keyDown(host, { key: "Escape", isComposing: true })
    expect(view.getByRole("textbox")).toBe(host)
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      fireEvent.compositionEnd(host)
      await waitFor(() => expect(editor.view.composing).toBe(false))
      // ProseMirror swallows a near-composition Safari keydown for 500ms
      // (jsdom reports Apple as its vendor); move the clock past that window.
      vi.setSystemTime(Date.now() + 500)
      fireEvent.keyDown(host, { key: "Escape" })
      expect(view.queryByRole("textbox")).toBeNull()
      expect(JSON.stringify(view.baseProps.blocks)).not.toContain("hardBreak")
    } finally {
      vi.useRealTimers()
    }
  })
  // No shipped block has a basic body (the Hero description is inline); the
  // Rich text body carries this activation proof.
  for (const profileRow of [
    {
      name: "Rich text body",
      type: articleType,
      field: "primary.body",
      heading: "H2",
    },
  ] as const) {
    it.each([profileRow])("body activation retains public typography for $name", blockProfile([profileRow.type]),
      async ({ field, heading }) => {
        const paragraph = (text: string) => ({
          type: "paragraph",
          content: [{ type: "text", text }],
        })
        const body = JSON.stringify({
          type: "doc",
          content: [
            paragraph("Introductory paragraph"),
            {
              type: "heading",
              attrs: { level: 2 },
              content: [{ type: "text", text: "Relative heading" }],
            },
            {
              type: "bulletList",
              content: [{ type: "listItem", content: [paragraph("Bullet item")] }],
            },
            {
              type: "orderedList",
              attrs: { start: 1 },
              content: [{ type: "listItem", content: [paragraph("Numbered item")] }],
            },
          ],
        })
        const block = fullBodyBlock(body)
        const catalog = await readBlockPresentationCatalog()
        const view = setup([block], {
          renderContext: {
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            presentationCatalog: catalog,
          },
          renderPage: (blocks, context) => (
            <DefaultBlockBodyContent
              page={{ pageType: "page" }}
              content={{ title: "Preview" } as BlockBodyRendererProps["content"]}
              blocks={blocks}
              ctx={context}
            />
          ),
        })
        enableEditing(view)
        const fieldSelector = `[data-preview-field="${field}"]`
        const semanticHost =
          view.container.querySelector<HTMLElement>(fieldSelector)!
        expect(semanticHost).not.toBeNull()
        const publicProse = semanticHost.querySelector<HTMLElement>(".prose")!
        expect(publicProse).not.toBeNull()
        const publicIdentity = {
          tag: semanticHost.tagName,
          id: semanticHost.id,
          classes: semanticHost.className,
        }
        const depthFromField = (node: HTMLElement) => {
          let depth = 0
          let current: HTMLElement | null = node
          while (current && current !== semanticHost) {
            depth += 1
            current = current.parentElement
          }
          expect(current).toBe(semanticHost)
          return depth
        }
        const publicDepth = depthFromField(publicProse)
        const blockTags = (root: HTMLElement) =>
          [...root.querySelectorAll("p,h1,h2,h3,h4,h5,h6,ul,ol,li")].map(
            (node) => [node.tagName, node.textContent]
          )
        const publicTags = blockTags(publicProse)
        expect(publicProse.querySelector("h1,h2,h3,h4,h5,h6")?.tagName).toBe(
          heading
        )
        expect(publicProse.querySelectorAll("ul,ol")).toHaveLength(2)
        expect(publicDepth).toBe(1)
        const inheritanceHost = semanticHost

        const { host, editor } = await begin(view, field)
        expect(view.getAllByRole("textbox")).toHaveLength(1)
        expect(editor.view.dom).toBe(host)
        expect(view.container.querySelector(fieldSelector)).toBe(semanticHost)
        expect({
          tag: semanticHost.tagName,
          id: semanticHost.id,
          classes: semanticHost.className,
        }).toEqual(publicIdentity)
        expect(host.parentElement).toBe(semanticHost)
        expect(depthFromField(host)).toBe(publicDepth)
        expect(host.parentElement).toBe(inheritanceHost)
        expect(blockTags(host)).toEqual(publicTags)
        expect(host.querySelector("h1,h2,h3,h4,h5,h6")?.tagName).toBe(heading)
        expect(host.querySelectorAll("ul,ol")).toHaveLength(2)
        expect(host.querySelector(".prose")).toBeNull()
        const outerLayoutClasses = [...semanticHost.classList].filter(
          (className) => /^(?:m[trblxy]?|p[trblxy]?|w|min-w|max-w)-/.test(className)
        )
        for (const className of outerLayoutClasses)
          expect(host.classList.contains(className)).toBe(false)
        // This seam guard checks root ownership; jsdom does not prove marker paint.
        expect(host).toHaveClass(
          "prose",
          "max-w-none",
          "prose-neutral",
          "dark:prose-invert"
        )
      }
    )
  }
  it("registered body activates an island and saves Enter paragraphs with marks and links", blockProfile([]), async () => {
    const view = setup([fullBodyBlock(pm("Copy"), "body-1")])
    const { host, editor } = await begin(view, "primary.body")
    act(() => {
      editor.commands.selectAll()
      editor.commands.insertContent({
        type: "text",
        text: "First",
        marks: [
          { type: "bold" },
          { type: "link", attrs: { href: "https://example.com" } },
        ],
      })
    })
    fireEvent.keyDown(host, { key: "Enter" })
    act(() => editor.commands.insertContent("Second"))
    expect(editor.getJSON().content).toHaveLength(2)
    expect(editor.getJSON().content?.[0].content?.[0].marks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "bold" }),
        expect.objectContaining({ type: "link" }),
      ])
    )
    act(() => view.handle()?.flush?.())
    expect(
      (view.baseProps.blocks[0].primary as { body: string }).body
    ).toContain("Second")
    expect(
      JSON.parse(
        (view.baseProps.blocks[0].primary as { body: string }).body
      ).content
    ).toHaveLength(2)
    expect(view.getByRole("textbox")).toBe(host)
  })
  it("a link in a short text keeps its look while the text is open", blockProfile([bannerType]), async () => {
    const sample = createSampleBlock(bannerType)
    const description = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
      { type: "text", text: "Bring a coat", marks: [{ type: "link", attrs: { href: "/coat" } }] },
    ] }] })
    const view = setup([{ ...sample, id: "hero-link", enabled: true, primary: { ...sample.primary, description } } as Block])
    const closed = view.getByRole("link", { name: "Bring a coat" }).parentElement!.className
    expect(closed).toContain("[&_a]:underline")
    const { host } = await begin(view, "primary.description")
    expect(host).toHaveClass(...closed.split(" "))
  })
  it("NEW delivers consecutive exact values into the parent without persistence calls or replacing the island", blockProfile([]), async () => {
    const view = setup()
    const heading = view.container.querySelector("h2")!
    const headingId = heading.id
    const marker = heading
    const occurrence = heading.closest<HTMLElement>(
      "[data-preview-block-occurrence]"
    )!
    const initialMarkers = occurrence.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(initialMarkers).toHaveLength(1)
    expect(initialMarkers[0]).toBe(marker)
    const { host, editor } = await begin(view)
    act(() => editor.commands.insertContent(" one"))
    act(() => editor.commands.insertContent(" two"))
    expect(view.onCommit).toHaveBeenCalledTimes(2)
    expect(
      (view.baseProps.blocks[0].primary as Record<string, unknown>).heading
    ).toBe(titleDoc("First one two"))
    expect(view.getByRole("textbox")).toBe(host)
    const textDOM = host.firstChild
    view.rerender(
      <PageLivePreview {...view.baseProps} title="ordinary unrelated render" />
    )
    expect(view.getByRole("textbox")).toBe(host)
    expect(host.firstChild).toBe(textDOM)
    expect(host.textContent).toBe("First one two")
    expect(host.tagName).toBe("SPAN")
    expect(host.parentElement).toBe(marker)
    expect(heading).toBe(view.container.querySelector("h2"))
    expect(heading.id).toBe(headingId)
    const activeMarkers = occurrence.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(activeMarkers).toHaveLength(1)
    expect(activeMarkers[0]).toBe(marker)
    expect(
      occurrence.querySelectorAll('[data-preview-field="primary.heading"]')
    ).toHaveLength(1)
    expect(
      heading.querySelectorAll("[data-preview-inline-editor]")
    ).toHaveLength(1)
    expect(heading.querySelector("p, div")).toBeNull()
    expect(marker.contains(host)).toBe(true)
  })
  it("NEW Escape keeps typed/saved parent content and cannot revert a successful Save", blockProfile([]), async () => {
    const view = setup()
    const { host, editor } = await begin(view)
    act(() => editor.commands.insertContent(" saved"))
    const saved = JSON.stringify(view.baseProps.blocks)
    fireEvent.keyDown(host, { key: "Escape" })
    expect(view.queryByRole("textbox")).toBeNull()
    expect(JSON.stringify(view.baseProps.blocks)).toBe(saved)
    expect(view.container.querySelector("h2[id]")?.textContent).toBe(
      "First saved"
    )
  })
  it("NEW fresh activation after reload/reset uses the current parent draft and is clean until input", blockProfile([]), async () => {
    const view = setup()
    await begin(view)
    expect(view.onCommit).not.toHaveBeenCalled()
    view.unmount()
    const fresh = setup()
    const { host } = await begin(fresh)
    expect(host).toHaveTextContent("First")
    expect(fresh.onCommit).not.toHaveBeenCalled()
  })
  it.each([
    ["security defaults", "noopener noreferrer", false],
    ["authored link flags", "noopener noreferrer nofollow sponsored ugc", true],
  ] as const)(
    "NEW B-C0 iframe replacement seeds exact parent PM including marks, links, hard breaks and %s", blockProfile([]),
    async (_name, rel, flagged) => {
      const view = setup([fullBodyBlock(pm("Copy"), "body-1")])
      const { editor, host } = await begin(view, "primary.body")
      fireEvent.paste(host, {
        clipboardData: {
          getData: (type: string) =>
            type === "text/html"
              ? `<p><strong>Bold</strong> <a href="https://example.invalid/" target="_blank" rel="${rel}">Link</a><br>line</p><p>tail</p>`
              : "",
        },
      })
      const exact = JSON.stringify(editor.getJSON())
      const parent = view.baseProps.blocks
      expect(exact).toContain('"bold"')
      expect(exact).toContain('"link"')
      expect(exact).toContain('"hardBreak"')
      expect(editor.getJSON().content).toHaveLength(2)
      function assertAuthoredFlags(activeEditor: Editor) {
        const link = activeEditor
          .getJSON()
          .content?.[0].content?.flatMap((node) => node.marks ?? [])
          .find((mark) => mark.type === "link")
        expect(link).toBeDefined()
        for (const flag of ["noFollow", "sponsored", "ugc"])
          expect(link!.attrs?.[flag]).toBe(flagged ? true : null)
      }
      assertAuthoredFlags(editor)
      view.unmount()
      const fresh = setup(parent)
      const next = await begin(fresh, "primary.body")
      expect(JSON.stringify(next.editor.getJSON())).toBe(exact)
      assertAuthoredFlags(next.editor)
      expect(fresh.queryByRole("button", { name: "Restore" })).toBeNull()
    }
  )
  it("NEW B-C1 ignores renderer stamps through A/B/A and never replaces parent text", blockProfile([]), async () => {
    const view = setup()
    const { editor, host } = await begin(view)
    act(() => editor.commands.insertContent(" retained"))
    const exact = (view.baseProps.blocks[0].primary as Record<string, unknown>)
      .heading
    for (const revision of ["b", "", "a"]) {
      view.container
        .querySelector("h2")
        ?.setAttribute("data-preview-revision", revision)
      view.rerender(<PageLivePreview {...view.baseProps} title={revision} />)
      expect(view.getByRole("textbox")).toBe(host)
      expect(
        (view.baseProps.blocks[0].primary as Record<string, unknown>).heading
      ).toBe(exact)
    }
    expect(view.onConflict).not.toHaveBeenCalled()
  })
  it("NEW unrelated same-block sidebar edits remain compatible", blockProfile([]), async () => {
    const view = setup()
    const { editor } = await begin(view)
    view.baseProps.blocks = view.baseProps.blocks.map(
      (block) =>
        ({
          ...block,
          primary: { ...block.primary, body: pm("manual sidebar") },
        }) as Block
    )
    view.rerender(<PageLivePreview {...view.baseProps} />)
    act(() => editor.commands.insertContent(" inline"))
    expect(
      (view.baseProps.blocks[0].primary as Record<string, unknown>).body
    ).toBe(pm("manual sidebar"))
    expect(view.onConflict).not.toHaveBeenCalled()
  })
  it("NEW same-field external edits during composition keep the DOM and exact conflict text after refusal", blockProfile([]), async () => {
    const view = setup()
    const { editor, host } = await begin(view)
    fireEvent.compositionStart(host)
    expect(view.handle()?.isComposing()).toBe(true)
    act(() => editor.commands.insertContent(" composing"))
    view.baseProps.blocks = view.baseProps.blocks.map(
      (block) =>
        ({
          ...block,
          primary: { ...block.primary, heading: titleDoc("external apply") },
        }) as Block
    )
    view.rerender(<PageLivePreview {...view.baseProps} />)
    expect(view.getByRole("textbox")).toBe(host)
    expect(host).toHaveTextContent("First composing")
    act(() => editor.commands.insertContent(" exact tail"))
    fireEvent.compositionEnd(host)
    expect(view.handle()?.isComposing()).toBe(false)
    expect(view.onConflict).toHaveBeenCalled()
    expect(view.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        value: JSON.stringify(editor.getJSON()),
        composing: false,
      })
    )
    expect(
      (view.baseProps.blocks[0].primary as Record<string, unknown>).heading
    ).toBe(titleDoc("external apply"))
  })
  it.each(["locale", "epoch", "removed"])(
    "NEW drops a stale %s write without retargeting", blockProfile([]),
    async (kind) => {
      const view = setup()
      const { editor } = await begin(view)
      if (kind === "locale") view.baseProps.locale = "fr"
      if (kind === "epoch") view.baseProps.contentEpoch = 1
      if (kind === "removed") view.baseProps.blocks = []
      if (kind === "presentation")
        view.baseProps.blocks = view.baseProps.blocks.map((block) => ({
          ...block,
          presentationIdV1: "centered",
        }))
      if (kind === "catalog")
        view.baseProps.renderContext = {
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
          presentationCatalog: { revision: "different", entries: [] } as never,
        }
      const before = JSON.stringify(view.baseProps.blocks)
      view.rerender(<PageLivePreview {...view.baseProps} />)
      if (kind !== "removed") act(() => editor.commands.insertContent(" stale"))
      expect(JSON.stringify(view.baseProps.blocks)).toBe(before)
      expect(view.onConflict).toHaveBeenCalled()
    }
  )
  it.each([
    ["en", "The block “Article” cannot be shown, because it has an error. Its content is safe."],
    ["fr", "Le bloc « Article » ne peut pas s’afficher, car il a une erreur. Son contenu est conservé."],
  ] as const)("a block that fails shows a sentence in its place, and a change of the block draws it again (%s)", blockProfile([]), (locale, sentence) => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    const Own = ({ block }: { block: Block }) => {
      const text = JSON.stringify(block)
      if (text.includes("Broken")) throw new Error("The own part is broken")
      return <p>{text.includes("Lake") ? "Lake" : "Other"}</p>
    }
    const view = setup([hero("a", "Other"), hero("b", "Broken")], {
      renderPage: (blocks, context) => blocks.map((block) => (
        <div key={block.id}>{context.previewBlock?.(block, () => <Own block={block} />)}</div>
      )),
    }, locale)
    expect(view.getByText("Other")).toBeInTheDocument()
    const place = view.getByText(sentence)
    expect(view.container.textContent).not.toContain("own part is broken")
    fireEvent.click(place)
    expect(view.baseProps.onSelectBlock).toHaveBeenCalledWith("b")
    view.baseProps.blocks = [view.baseProps.blocks[0]!, hero("b", "Lake")]
    view.rerender(<PageLivePreview {...view.baseProps} />)
    expect(view.queryByText(sentence)).toBeNull()
    expect(view.getByText("Lake")).toBeInTheDocument()
    quiet.mockRestore()
  })

  it("a pasted script does not start where the owner writes in the page", blockProfile([]), () => {
    const Script = vi.fn(({ children }: { children: React.ReactNode }) => children)
    const view = setup(undefined, {
      renderPage: (blocks, context) => context.previewBlock?.(blocks[0]!, (ctx) => withScript(<p>12000</p>, ctx, Script, {})),
    })
    expect(view.getByText("12000")).toBeInTheDocument()
    expect(Script).not.toHaveBeenCalled()
  })

  it("NEW blocks a public link and routes unsupported fields to the sidebar", blockProfile([]), () => {
    const view = setup(undefined, {
      renderPage: (blocks, context) =>
        context.previewBlock?.(blocks[0], () => (
          <a href="#public" data-testid="public">
            Unbound public link
          </a>
        )),
    })
    const link = view.getByTestId("public")
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    act(() => link.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    expect(view.queryByRole("textbox")).toBeNull()
  })
})

describe("Unit A NEW heading target regressions", () => {
  it("NEW starts inline editing from the whole h2 using its unique stamped inline span", blockProfile([]), async () => {
    const view = setup()
    enableEditing(view)
    fireEvent.click(view.container.querySelector("h2[id]")!)
    expect(await view.findByRole("textbox")).toHaveTextContent("First")
    expect(view.handle()?.hasActiveSession()).toBe(true)
  })

  it("NEW refuses ambiguous duplicate stamped descendants in a heading", blockProfile([]), () => {
    const view = setup(undefined, {
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, (ctx) => (
            <h2 key={block.id} data-testid="ambiguous-heading">
              {[0, 1].map((index) => (
                <RichTextContent
                  key={index}
                  value={pm("First")}
                  profile="inline"
                  fieldPath="primary.heading"
                  ctx={ctx}
                />
              ))}
            </h2>
          ))
        ),
    })
    enableEditing(view)
    fireEvent.click(view.getByTestId("ambiguous-heading"))
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.handle()?.hasActiveSession()).toBe(false)
    expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
  })
})

describe("descriptor-bound migration click targeting", () => {
  it("keeps root items rich text activatable and writable", blockProfile([]), async () => {
    const block = asFixtureCards(createSampleBlock(fixtureCardsType))
    if (block.type !== "fixture-cards")
      throw new Error("Expected the repeated-feature fixture")
    const view = setup([fixtureAsBlock(block)], {
      controlledInlineEnabled: true,
      renderPage: (blocks, context) =>
        blocks.map((current) => {
          if ((current.type as string) !== "fixture-cards")
            throw new Error("Expected the repeated-feature renderer")
          return context.previewBlock?.(current, (ctx) => (
            <FixtureCardsView
              block={current}
              ctx={ctx}
            />
          ))
        }),
    })
    const { editor } = await begin(view, "items.0.title")
    expect(view.baseProps.onSelectField).toHaveBeenCalledWith(
      { blockId: block.id, fieldPath: "items.0.title", inlineEditing: true },
      { status: "activated" }
    )
    act(() => editor.commands.insertContent(" updated"))
    const updated = view.baseProps.blocks[0]
    if ((updated.type as string) !== "fixture-cards")
      throw new Error("Expected the repeated-feature edit to remain in place")
    expect(JSON.parse(asFixtureCards(updated).items[0].title).content[0]).toEqual({
      type: "heading",
      attrs: { level: 3 },
      content: editor.getJSON().content?.[0]?.content,
    })
  })

  it("refuses activation for a rendered block missing from current parent state", blockProfile([]), () => {
    const ghost = hero("unresolved-preview-block", "Ghost")
    const view = setup([hero("canonical-block", "Canonical")], {
      controlledInlineEnabled: true,
      renderBlocksTransform: () => [ghost],
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, (ctx) => (
            <RichTextContent
              value={pm("Ghost")}
              profile="inline"
              fieldPath="primary.heading"
              ctx={ctx}
            />
          ))
        ),
    })
    const field = view.container.querySelector<HTMLElement>(
      '[data-preview-field="primary.heading"]'
    )
    if (!field) throw new Error("Expected the transformed preview target")
    fireEvent.click(field)
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.baseProps.onSelectField).toHaveBeenCalledExactlyOnceWith(
      { blockId: ghost.id, fieldPath: "primary.heading" },
      { status: "refused", reason: "capture" }
    )
    expect(view.onCommit).not.toHaveBeenCalled()
  })

  it("refuses primary-list rich text and selects its exact form field", blockProfile([]), () => {
    const originalDef = blockDefs[formType]
    const syntheticPrimary = group({
      title: richText({ profile: "inline" }),
      features: list(group({ title: richText({ profile: "inline" }) })),
    })
    const block = createSampleBlock(formType)
    Reflect.set(block.primary, "features", [{ title: titleDoc("List title") }])
    // No item rows: their titles name `primary.heading` as heading parent,
    // which this synthetic primary does not have (the outline refuses that).
    Reflect.set(blockDefs, formType, {
      ...originalDef,
      primary: syntheticPrimary,
      items: undefined,
    })
    const before = JSON.stringify([block])
    let view: ReturnType<typeof setup> | undefined
    try {
      view = setup([block], {
        selectedBlockId: block.id,
        controlledInlineEnabled: true,
        renderPage: (blocks, context) =>
          blocks.map((current) =>
            context.previewBlock?.(current, (ctx) => (
              <h2>
                <RichTextContent
                  value={pm("List title")}
                  profile="inline"
                  fieldPath="primary.features.0.title"
                  ctx={ctx}
                />
              </h2>
            ))
          ),
      })
      const field = view.container.querySelector<HTMLElement>(
        '[data-preview-field="primary.features.0.title"]'
      )
      if (!field) throw new Error("Expected the mounted primary-list field")
      fireEvent.click(field)
      expect(view.queryByRole("textbox")).toBeNull()
      expect(view.baseProps.onSelectField).toHaveBeenCalledExactlyOnceWith(
        { blockId: block.id, fieldPath: "primary.features.0.title" },
        { status: "refused", reason: "unsupported" }
      )
      expect(view.onCommit).not.toHaveBeenCalled()
      expect(JSON.stringify([block])).toBe(before)
    } finally {
      view?.unmount()
      Reflect.set(blockDefs, formType, originalDef)
    }
  })

  it("scrolls a selected preview block without forcing smooth motion", blockProfile([]), async () => {
    const migrated = createSampleBlock(formType) as ScreenFormBlock
    const scrollIntoView = vi.fn()
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView"
    )
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    })
    try {
      setup([migrated], {
        selectedBlockId: migrated.id,
        renderPage: (blocks, context) =>
          blocks.map((block) =>
            context.previewBlock?.(block, (ctx) => (
              <ScreenForm block={block as ScreenFormBlock} ctx={ctx} />
            ))
          ),
      })
      await act(async () => {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
      })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" })
      expect(
        scrollIntoView.mock.calls.every(
          ([options]) =>
            !Object.prototype.hasOwnProperty.call(options, "behavior")
        )
      ).toBe(true)
    } finally {
      if (original)
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original)
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
    }
  })

  it("keeps an off-toggle rich-text double-click on its exact field without activating editing", blockProfile([]), async () => {
    const migrated = createSampleBlock(formType) as ScreenFormBlock
    const selectBlockFallback = vi.fn()
    const view = setup([migrated], {
      onSelectBlockFallback: selectBlockFallback,
    })
    const heading = view.container.querySelector(
      'h2[data-preview-field="primary.heading"]'
    )!
    fireEvent.click(heading)
    fireEvent.doubleClick(heading)

    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith({
      blockId: migrated.id,
      fieldPath: "primary.heading",
    })
    expect(view.queryByRole("textbox", { name: "Edit Heading" })).toBeNull()
    expect(selectBlockFallback).not.toHaveBeenCalled()
  })

  it.each([
    ["primary.eyebrow", []],
    ["primary.image", [{ status: "refused", reason: "unsupported" }]],
  ] as const)(
    "keeps off-toggle double-click focus exact for %s instead of selecting the block fallback", blockProfile([]),
    (fieldPath, notice) => {
      const migrated = createSampleBlock(bannerType)
      const selectBlockFallback = vi.fn()
      const view = setup([migrated], {
        onSelectBlockFallback: selectBlockFallback,
      })
      const field = view.container.querySelector(
        `[data-preview-field="${fieldPath}"]`
      )!
      fireEvent.doubleClick(field)

      // Off-toggle text has no "form only" notice; an image keeps it.
      expect(view.baseProps.onSelectField).toHaveBeenCalledWith(
        { blockId: migrated.id, fieldPath },
        ...notice
      )
      expect(selectBlockFallback).not.toHaveBeenCalled()
    }
  )

  it("does not text-guess from an unmarked gap inside the migrated Hero occurrence", blockProfile([]), () => {
    const migrated = createSampleBlock(formType) as ScreenFormBlock
    const selectBlockFallback = vi.fn()
    const view = setup([migrated], {
      onSelectBlockFallback: selectBlockFallback,
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, (ctx) => (
            <>
              <ScreenForm block={block as ScreenFormBlock} ctx={ctx} />
              <div data-testid="migrated-gap">{migrated.primary.heading}</div>
            </>
          ))
        ),
    })

    fireEvent.click(view.getByTestId("migrated-gap"))

    expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
    expect(view.baseProps.onSelectBlock).not.toHaveBeenCalled()
    expect(selectBlockFallback).toHaveBeenCalledExactlyOnceWith(migrated.id)
  })

  it("uses a unique legacy image match but refuses ambiguous image matches", blockProfile([]), () => {
    const block = createSampleBlock(bannerType)
    const unique = setup([block], {
      renderPage: (blocks, context) =>
        blocks.map((item) =>
          context.previewBlock?.(item, () => (
            <section>
              {/* eslint-disable-next-line @next/next/no-img-element -- Native fixture tests legacy image matching. */}
              <img
                data-testid="legacy-image"
                src={block.primary.image.url}
                alt={block.primary.image.alt ?? ""}
              />
            </section>
          ))
        ),
    })
    fireEvent.click(unique.getByTestId("legacy-image"))
    expect(unique.baseProps.onSelectField).toHaveBeenCalledWith(
      {
        blockId: block.id,
        fieldPath: "primary.image",
      },
      { status: "refused", reason: "unsupported" }
    )

    const ambiguousBlock = structuredClone(block)
    // Button icons are icon() now. Two image descriptors must collide to
    // exercise legacy image ambiguity rather than image/icon cross-kind data.
    Reflect.set(ambiguousBlock.primary, "secondImage", { ...ambiguousBlock.primary.image })
    const originalDef = blockDefs[block.type]
    Reflect.set(blockDefs, block.type, {
      ...originalDef,
      primary: group({
        ...(originalDef.primary.config.fields as Record<string, Primitive>),
        secondImage: image(),
      }),
    })
    let duplicate: ReturnType<typeof setup> | undefined
    try {
      duplicate = setup([ambiguousBlock], {
        renderPage: (blocks, context) =>
          blocks.map((item) =>
            context.previewBlock?.(item, () => (
              <section>
                {/* eslint-disable-next-line @next/next/no-img-element -- Native fixture tests legacy image matching. */}
                <img
                  data-testid="ambiguous-image-a"
                  src={ambiguousBlock.primary.image.url}
                  alt={ambiguousBlock.primary.image.alt ?? ""}
                />
                {/* eslint-disable-next-line @next/next/no-img-element -- Native fixture tests legacy image matching. */}
                <img
                  data-testid="ambiguous-image-b"
                  src={ambiguousBlock.primary.image.url}
                  alt={ambiguousBlock.primary.image.alt ?? ""}
                />
              </section>
            ))
          ),
      })
      fireEvent.click(duplicate.getByTestId("ambiguous-image-a"))
      expect(duplicate.baseProps.onSelectField).not.toHaveBeenCalled()
      expect(duplicate.baseProps.onSelectBlock).toHaveBeenCalledWith(
        ambiguousBlock.id
      )
    } finally {
      duplicate?.unmount()
      Reflect.set(blockDefs, block.type, originalDef)
    }
  })

  it("keeps exactly one marker on the active section h2 while the editor replaces its children", blockProfile([]), async () => {
    const migrated = createSampleBlock(formType) as ScreenFormBlock
    const view = setup([migrated], {
      renderPage: (blocks, context) => (
        <DefaultBlockBodyContent
          page={{ pageType: "page" }}
          content={{ title: "Preview" } as never}
          blocks={blocks}
          ctx={context}
        />
      ),
    })
    enableEditing(view)
    const originalHost = view.container.querySelector("h2[id]")!
    fireEvent.click(originalHost)
    const editor = await view.findByRole("textbox", { name: "Edit Heading" })
    const host = view.container.querySelector("h2[id]")!
    expect(host).toBe(originalHost)
    expect(host.id).toBe(`${migrated.id}-heading`)
    expect(host.className).toContain("text-title")
    expect(
      host.querySelectorAll('[data-preview-field="primary.heading"]')
    ).toHaveLength(0)
    expect(
      view.container.querySelectorAll('h2[data-preview-field="primary.heading"]')
    ).toHaveLength(1)
    expect(editor.closest("h2")).toBe(host)
    expect(editor.className).not.toMatch(
      /(?:^|\s)(?:mt-6|w-full|max-w-sm)(?:\s|$)/
    )
  })

  it("keeps a unique legacy Hero text guess but refuses ambiguous copy", blockProfile([]), () => {
    const unique = setup(undefined, {
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, () => (
            <section>
              <div data-testid="legacy-title">First</div>
            </section>
          ))
        ),
    })
    fireEvent.click(unique.getByTestId("legacy-title"))
    expect(unique.baseProps.onSelectField).toHaveBeenCalledWith({
      blockId: "hero-1",
      fieldPath: "primary.heading",
    })

    const duplicate = hero("hero-ambiguous", "First")
    if (duplicate.type !== articleType)
      throw new Error("Ambiguous legacy Hero fixture must use the contact form")
    duplicate.primary.body = pm("First")
    const ambiguous = setup([duplicate], {
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, () => (
            <section>
              <div data-testid="ambiguous-copy">First</div>
            </section>
          ))
        ),
    })
    fireEvent.click(ambiguous.getByTestId("ambiguous-copy"))
    expect(ambiguous.baseProps.onSelectField).not.toHaveBeenCalled()
    expect(ambiguous.baseProps.onSelectBlock).toHaveBeenCalledWith(
      "hero-ambiguous"
    )
  })
})

describe("Caret placement NEW coordinate consumer contract", () => {
  function expectSoleTitleHeadingMarker(heading: HTMLElement) {
    const occurrence = heading.closest<HTMLElement>(
      "[data-preview-block-occurrence]"
    )!
    const markers = occurrence.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(markers).toHaveLength(1)
    expect(markers[0]).toBe(heading)
    expect(
      heading.querySelectorAll('[data-preview-field="primary.heading"]')
    ).toHaveLength(0)
  }

  async function centeredTitles() {
    const catalog = await readBlockPresentationCatalog()
    const blocks = ["caret-first", "caret-second"].map((id) => {
      const sample = createSampleBlock(formType)
      return {
        ...sample,
        id,
        enabled: true,
        presentationIdV1: "centered",
        primary: { ...sample.primary, heading: titleDoc("Repeated headline") },
      }
    })
    const view = setup(blocks, {
      renderContext: {
        locale: "en",
        defaultLocale: "en",
        pagePaths: {},
        relationCards: {},
        presentationCatalog: catalog,
      },
    })
    enableEditing(view)
    return view
  }

  function browserPoint(view: ReturnType<typeof setup>, offset: number | null) {
    const methods = ["caretPositionFromPoint", "elementFromPoint"] as const
    const descriptors = methods.map((key) =>
      Object.getOwnPropertyDescriptor(document, key)
    )
    const caret = vi.fn(() => {
      const node = view.container.querySelector(
        "[data-preview-inline-editor] span"
      )?.firstChild
      return offset === null || !node ? null : { offsetNode: node, offset }
    })
    const element = vi.fn(() =>
      offset === null
        ? null
        : view.container.querySelector("[data-preview-inline-editor]")
    )
    Object.defineProperty(document, methods[0], {
      configurable: true,
      value: caret,
    })
    Object.defineProperty(document, methods[1], {
      configurable: true,
      value: element,
    })
    return {
      caret,
      element,
      restore() {
        methods.forEach((key, index) => {
          const descriptor = descriptors[index]
          if (descriptor) Object.defineProperty(document, key, descriptor)
          else Reflect.deleteProperty(document, key)
        })
      },
    }
  }

  it.each([
    { point: "letter", clientX: 460, clientY: 180, offset: 4 },
    { point: "word gap", clientX: 653, clientY: 185, offset: 9 },
  ])(
    "NEW maps a $point click in frame viewport coordinates to the mounted text offset", blockProfile([]),
    async ({ point, clientX, clientY, offset }) => {
      const view = await centeredTitles()
      const mapping = browserPoint(view, offset)
      const heading = view.container.querySelector<HTMLElement>(
        '#caret-first-heading[data-preview-field="primary.heading"]'
      )!
      const headingId = heading.id
      expectSoleTitleHeadingMarker(heading)
      try {
        // jsdom provides no hit testing. Only the browser boundary is shimmed:
        // the installed posAtCoords and TipTap selection commands remain real.
        const target =
          point === "word gap"
            ? heading.querySelector<HTMLElement>(":scope > span")!
            : heading
        if (point === "word gap")
          expect(target.hasAttribute("data-preview-field")).toBe(false)
        fireEvent.click(target, { detail: 1, clientX, clientY })
        const host = await view.findByRole("textbox", { name: "Edit Heading" })
        const editor = (host as HTMLElement & { editor: Editor }).editor
        expect(view.container.querySelector("#caret-first-heading")).toBe(
          heading
        )
        expect(heading.id).toBe(headingId)
        expectSoleTitleHeadingMarker(heading)
        expect(editor.view.dom.closest("h2")).toBe(heading)
        expect(heading.querySelectorAll("p, div")).toHaveLength(0)
        expect(editor.state.selection.from).toBe(offset + 1)
        expect(editor.state.selection.to).toBe(offset + 1)
        expect(mapping.caret).toHaveBeenCalledWith(clientX, clientY)
        expect(mapping.element).toHaveBeenCalledExactlyOnceWith(
          clientX,
          clientY
        )
        expect(view.baseProps.onSelectField).toHaveBeenCalledExactlyOnceWith(
          {
            blockId: "caret-first",
            fieldPath: "primary.heading",
            inlineEditing: true,
          },
          { status: "activated" }
        )
        expect(view.handle()?.capture()).toMatchObject({
          blockId: "caret-first",
          fieldPath: "primary.heading",
          value: titleDoc("Repeated headline"),
        })
        expect(view.onCommit).not.toHaveBeenCalled()
        act(() => editor.commands.insertContent("X"))
        const expected =
          `Repeated headline`.slice(0, offset) +
          "X" +
          `Repeated headline`.slice(offset)
        expect(editor.getText()).toBe(expected)
        expect(view.onCommit).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            blockId: "caret-first",
            value: titleDoc(expected),
          })
        )
        expect(view.baseProps.blocks[1].primary).toMatchObject({
          heading: titleDoc("Repeated headline"),
        })
        view.baseProps.title = "Fresh parent title"
        view.rerender(<PageLivePreview {...view.baseProps} />)
        expect(view.getByRole("textbox", { name: "Edit Heading" })).toBe(host)
        expect(editor.state.selection.from).toBe(offset + 2)
        expect(view.onConflict).not.toHaveBeenCalled()
        fireEvent.keyDown(host, { key: "Escape" })
        expect(view.queryByRole("textbox", { name: "Edit Heading" })).toBeNull()
        expect(view.baseProps.blocks[0].primary).toMatchObject({
          heading: titleDoc(expected),
        })
      } finally {
        mapping.restore()
      }
    }
  )

  it("places the caret from the click-time text offset even if the frame scrolls before mount", blockProfile([]), async () => {
    const view = await centeredTitles()
    const heading = view.container.querySelector<HTMLElement>(
      '#caret-first-heading[data-preview-field="primary.heading"]'
    )!
    const clicked = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
      .nextNode()!
    const caret = vi.fn((): { offsetNode: Node; offset: number } | null => {
      // After the click the block has scrolled: the same point is now over
      // another letter of the mounted editor.
      if (caret.mock.calls.length > 1) {
        const node = view.container.querySelector(
          "[data-preview-inline-editor] span"
        )?.firstChild
        return node ? { offsetNode: node, offset: 11 } : null
      }
      return { offsetNode: clicked, offset: 4 }
    })
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: caret,
    })
    try {
      fireEvent.click(heading, { detail: 1, clientX: 460, clientY: 180 })
      const host = await view.findByRole("textbox", { name: "Edit Heading" })
      const editor = (host as HTMLElement & { editor: Editor }).editor
      expect(caret).toHaveBeenCalledOnce()
      expect(editor.state.selection.from).toBe(5)
      expect(editor.state.selection.to).toBe(5)
      act(() => editor.commands.insertContent("X"))
      expect(editor.getText()).toBe("RepeXated headline")
    } finally {
      Reflect.deleteProperty(document, "caretPositionFromPoint")
    }
  })

  it("NEW falls back to the end when a pointing click cannot map into the mounted editor", blockProfile([]), async () => {
    const view = await centeredTitles()
    const mapping = browserPoint(view, null)
    const heading = view.container.querySelector<HTMLElement>(
      '#caret-first-heading[data-preview-field="primary.heading"]'
    )!
    const headingId = heading.id
    expectSoleTitleHeadingMarker(heading)
    try {
      fireEvent.click(heading, { detail: 1, clientX: 460, clientY: 180 })
      const host = await view.findByRole("textbox", { name: "Edit Heading" })
      const editor = (host as HTMLElement & { editor: Editor }).editor
      expect(view.container.querySelector("#caret-first-heading")).toBe(heading)
      expect(heading.id).toBe(headingId)
      expectSoleTitleHeadingMarker(heading)
      expect(editor.view.dom.closest("h2")).toBe(heading)
      expect(heading.querySelectorAll("p, div")).toHaveLength(0)
      expect(mapping.caret).toHaveBeenCalledTimes(2)
      expect(mapping.caret).toHaveBeenCalledWith(460, 180)
      expect(editor.state.selection.from).toBe(18)
      expect(editor.state.selection.to).toBe(18)
      expect(view.onCommit).not.toHaveBeenCalled()
      expect(view.onConflict).not.toHaveBeenCalled()
    } finally {
      mapping.restore()
    }
  })

  it("NEW keeps zero-detail keyboard-style activation at the end without coordinate mapping", blockProfile([]), async () => {
    const view = await centeredTitles()
    const mapping = browserPoint(view, 4)
    const heading = view.container.querySelector<HTMLElement>(
      '#caret-first-heading[data-preview-field="primary.heading"]'
    )!
    const headingId = heading.id
    expectSoleTitleHeadingMarker(heading)
    try {
      fireEvent.click(heading, { detail: 0, clientX: 460, clientY: 180 })
      const host = await view.findByRole("textbox", { name: "Edit Heading" })
      const editor = (host as HTMLElement & { editor: Editor }).editor
      expect(view.container.querySelector("#caret-first-heading")).toBe(heading)
      expect(heading.id).toBe(headingId)
      expectSoleTitleHeadingMarker(heading)
      expect(editor.view.dom.closest("h2")).toBe(heading)
      expect(heading.querySelectorAll("p, div")).toHaveLength(0)
      expect(editor.state.selection.from).toBe(18)
      expect(editor.state.selection.to).toBe(18)
      expect(mapping.caret).not.toHaveBeenCalled()
      expect(mapping.element).not.toHaveBeenCalled()
      expect(view.onCommit).not.toHaveBeenCalled()
      expect(view.onConflict).not.toHaveBeenCalled()
    } finally {
      mapping.restore()
    }
  })
})

describe("Inline activation NEW centered Hero consumer contract", () => {
  async function centeredSiblings() {
    const catalog = await readBlockPresentationCatalog()
    const blocks = ["first-centered", "second-centered"].map((id) => {
      const sample = createSampleBlock(formType)
      return {
        ...sample,
        id,
        enabled: true,
        presentationIdV1: "centered",
        primary: {
          ...sample.primary,
          heading: titleDoc("Repeated headline"),
          thankYouMessage: "Different supporting copy",
        },
      }
    })
    const view = setup(blocks, {
      renderContext: {
        locale: "en",
        defaultLocale: "en",
        pagePaths: {},
        relationCards: {},
        presentationCatalog: catalog,
      },
    })
    return { view, catalog }
  }

  async function activateSecond(targetKind: "outer H2" | "word-space span") {
    const { view, catalog } = await centeredSiblings()
    enableEditing(view)
    const heading = view.container.querySelector<HTMLElement>(
      "#second-centered-heading"
    )!
    const headingId = heading.id
    const occurrence = heading.closest<HTMLElement>(
      "[data-preview-block-occurrence]"
    )!
    const field = heading
    expect(field.dataset.previewInlineContract).toBe("title")
    expect(heading.matches('[data-preview-field="primary.heading"]')).toBe(true)
    expect(
      heading.querySelectorAll('[data-preview-field="primary.heading"]')
    ).toHaveLength(0)
    const initialMarkers = occurrence.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(initialMarkers).toHaveLength(1)
    expect(initialMarkers[0]).toBe(heading)
    const wordSpace = heading.querySelector<HTMLElement>(":scope > span")!
    expect(wordSpace.hasAttribute("data-preview-field")).toBe(false)
    const target = targetKind === "outer H2" ? heading : wordSpace
    // The coordinates come from the installed word-space click. jsdom does
    // not hit-test them: this qualifies dispatch to the stated target only.
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 652,
      clientY: 270,
    })
    fireEvent(target, click)
    expect(click.target).toBe(target)
    expect([click.clientX, click.clientY]).toEqual([652, 270])
    expect(click.defaultPrevented).toBe(true)
    expect(view.baseProps.onSelectField).toHaveBeenCalledExactlyOnceWith(
      {
        blockId: "second-centered",
        fieldPath: "primary.heading",
        inlineEditing: true,
      },
      { status: "activated" }
    )
    expect(view.baseProps.onSelectBlock).not.toHaveBeenCalled()
    const host = await view.findByRole("textbox", { name: "Edit Heading" })
    expect(host.parentElement).toBe(heading)
    expect(view.container.querySelector("#second-centered-heading")).toBe(
      heading
    )
    expect(heading.id).toBe(headingId)
    expect(heading.matches('[data-preview-field="primary.heading"]')).toBe(true)
    expect(
      heading.querySelectorAll('[data-preview-field="primary.heading"]')
    ).toHaveLength(0)
    const activeMarkers = occurrence.querySelectorAll(
      '[data-preview-field="primary.heading"]'
    )
    expect(activeMarkers).toHaveLength(1)
    expect(activeMarkers[0]).toBe(heading)
    expect(
      heading.querySelectorAll("[data-preview-inline-editor]")
    ).toHaveLength(1)
    expect(heading.querySelector("p, div")).toBeNull()
    expect(view.handle()?.hasActiveSession()).toBe(true)
    expect(view.handle()?.capture()).toMatchObject({
      locale: "en",
      blockId: "second-centered",
      fieldPath: "primary.heading",
      value: titleDoc("Repeated headline"),
      fieldBinding: {
        contentEpoch: 0,
        presentation: "centered",
        catalogRevision: catalog.revision,
      },
    })
    expect(view.onCommit).not.toHaveBeenCalled()
    const editor = (host as HTMLElement & { editor: Editor }).editor
    act(() => editor.commands.insertContent(" selected"))
    const exact = JSON.stringify(editor.getJSON())
    expect(view.onCommit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        locale: "en",
        blockId: "second-centered",
        fieldPath: "primary.heading",
        value: exact,
      })
    )
    expect(view.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ blockId: "second-centered", value: exact })
    )
    expect(view.baseProps.blocks[0].primary).toMatchObject({
      heading: titleDoc("Repeated headline"),
    })
    expect(view.baseProps.blocks[1].primary).toMatchObject({ heading: exact })
    expect(view.onConflict).not.toHaveBeenCalled()
  }

  it("NEW dispatches an outer centered H2 through field admission and the exact sibling's parent draft", blockProfile([]), async () => {
    await activateSecond("outer H2")
  })

  it("NEW dispatches the coordinate-bearing word-space span through field admission and its parent draft", blockProfile([]), async () => {
    await activateSecond("word-space span")
  })

  it("NEW keeps a disabled centered outer H2 form-only without an inline session or draft write", blockProfile([]), async () => {
    const { view } = await centeredSiblings()
    fireEvent.click(view.container.querySelector("#second-centered-heading")!, {
      clientX: 652,
      clientY: 270,
    })
    expect(view.baseProps.onSelectField).toHaveBeenCalledExactlyOnceWith({
      blockId: "second-centered",
      fieldPath: "primary.heading",
    })
    expect(view.handle()?.hasActiveSession()).toBe(false)
    expect(view.queryByRole("textbox", { name: "Edit Heading" })).toBeNull()
    expect(view.onCommit).not.toHaveBeenCalled()
    expect(view.onChange).not.toHaveBeenCalled()
  })

  it.each(["development", "production"] as const)(
    "NEW reports activation only in development while %s keeps the same consumer outcome", blockProfile([]),
    async (environment) => {
      const info = vi.spyOn(console, "info").mockImplementation(() => {})
      vi.stubEnv("NODE_ENV", environment)
      try {
        await activateSecond("outer H2")
        const refusal = vi.fn()
        expect(
          capturePageField([], "en", "missing", "primary.heading", 0, "", refusal)
        ).toBeNull()
        if (environment === "production") {
          expect(info).not.toHaveBeenCalled()
          expect(refusal).not.toHaveBeenCalled()
        } else {
          expect(refusal).toHaveBeenCalledExactlyOnceWith(
            "block identity does not resolve to exactly one block"
          )
          expect(info).toHaveBeenCalledWith(
            expect.stringContaining(
              "[Page inline activation] Click field match"
            )
          )
          expect(info).toHaveBeenCalledWith(
            expect.stringContaining('Session report {"active":true')
          )
        }
      } finally {
        vi.unstubAllEnvs()
        info.mockRestore()
      }
    }
  )
})

describe("Inline refusal handoff", () => {
  it("routes a composed-field begin refusal back to its exact form target", blockProfile([]), async () => {
    const view = setup()
    enableEditing(view)
    fireEvent.click(
      view.container.querySelector('[data-preview-field="primary.heading"]')!
    )
    const activeEditor = await view.findByRole("textbox")
    fireEvent.compositionStart(activeEditor)

    fireEvent.click(
      view.container.querySelector(
        '[data-preview-field="primary.body"]'
      )!
    )

    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      { blockId: "hero-1", fieldPath: "primary.body" },
      { status: "refused", reason: "begin" }
    )
    expect(view.handle()?.capture()?.fieldPath).toBe("primary.heading")
  })

  it("reports a refused capture for a field whose rendered occurrence is ambiguous", blockProfile([]), () => {
    const duplicate = hero("duplicate", "Repeated")
    const view = setup([duplicate, { ...duplicate }])
    enableEditing(view)
    const occurrences = view.container.querySelectorAll(
      "[data-preview-block-occurrence]"
    )
    const field = occurrences[1].querySelector<HTMLElement>(
      '[data-preview-field="primary.heading"]'
    )!

    fireEvent.click(field)

    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      {
        blockId: "__formulacms-legacy-block-2",
        fieldPath: "primary.heading",
      },
      { status: "refused", reason: "capture" }
    )
    expect(view.handle()?.hasActiveSession()).toBe(false)
  })

  it("lets an untouched session yield to a same-field change outside the preview", blockProfile([]), async () => {
    const view = setup()
    enableEditing(view)
    fireEvent.click(
      view.container.querySelector('[data-preview-field="primary.heading"]')!
    )
    await view.findByRole("textbox")
    view.baseProps.blocks = [hero("hero-1", "Changed elsewhere")]
    view.rerender(<PageLivePreview {...view.baseProps} />)

    expect(view.onConflict).not.toHaveBeenCalled()
    expect(view.handle()?.hasActiveSession()).toBe(false)
    expect(
      view.container.querySelector('[data-preview-field="primary.heading"]')
        ?.textContent
    ).toBe("Changed elsewhere")
  })

  it("reports a stale refusal after a typed field changes outside the preview", blockProfile([]), async () => {
    const view = setup()
    enableEditing(view)
    fireEvent.click(
      view.container.querySelector('[data-preview-field="primary.heading"]')!
    )
    const host = await view.findByRole("textbox")
    act(() =>
      (host as HTMLElement & { editor: Editor }).editor.commands.insertContent(
        "x"
      )
    )
    view.baseProps.blocks = [hero("hero-1", "Changed elsewhere")]
    view.rerender(<PageLivePreview {...view.baseProps} />)

    fireEvent.click(
      view.container.querySelector(
        '[data-preview-field="primary.body"]'
      )!
    )

    expect(view.onConflict).toHaveBeenCalled()
    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      { blockId: "hero-1", fieldPath: "primary.body" },
      { status: "refused", reason: "stale" }
    )
    expect(view.handle()?.capture()?.fieldPath).toBe("primary.heading")
  })

  it("returns a localized fallback result when an enabled field has no inline marker", blockProfile([]), () => {
    const view = setup()
    enableEditing(view)
    const field = view.container.querySelector<HTMLElement>(
      '[data-preview-field="primary.heading"]'
    )!
    field.dataset.previewInlineContract = "basic"

    fireEvent.click(field)

    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      { blockId: "hero-1", fieldPath: "primary.heading" },
      { status: "refused", reason: "unsupported" }
    )
    expect(view.handle()?.hasActiveSession()).toBe(false)
  })
})

describe("Unit A amendment3 NEW heading guards", () => {
  function guardedView(
    kind: "link" | "button" | "distinct" | "div" | "h3",
    blocks?: Block[],
    distinctPath = "primary.body"
  ) {
    return setup(blocks, {
      renderPage: (blocks, context) =>
        blocks.map((block) =>
          context.previewBlock?.(block, (ctx) => {
            const title = (
              <RichTextContent
                value={pm("First")}
                profile="inline"
                fieldPath="primary.heading"
                ctx={ctx}
              />
            )
            if (kind === "div")
              return <div data-testid="fallback-container">{title}</div>
            if (kind === "h3")
              return <h3 data-testid="fallback-container">{title}</h3>
            return (
              <h2 data-testid="guarded-heading">
                {title}
                {kind === "link" && <a href="#synthetic-target">More</a>}
                {kind === "button" && (
                  <button aria-label="More">
                    <svg />
                  </button>
                )}
                {kind === "distinct" && (
                  <RichTextContent
                    value={pm("Copy")}
                    profile="inline"
                    fieldPath={distinctPath}
                    ctx={ctx}
                  />
                )}
              </h2>
            )
          })
        ),
    })
  }

  it.each(["link", "button"] as const)(
    "NEW A-R1 refuses an unbound nested %s without retargeting title", blockProfile([]),
    (kind) => {
      const view = guardedView(kind)
      enableEditing(view)
      fireEvent.click(
        kind === "link"
          ? view.getByRole("link", { name: "More" })
          : view.getByRole("button", { name: "More" })
      )
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.queryByRole("textbox")).toBeNull()
      expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
      expect(view.onCommit).not.toHaveBeenCalled()
    }
  )

  async function withGenuineInlineFields(run: () => void | Promise<void>) {
    const original = blockDefs[articleType]
    const primary = group({
      ...(original.primary.config.fields as Record<string, Primitive>),
      heading: richText({ profile: "inline" }),
      body: richText({ profile: "inline" }),
    })
    // Item titles name the heading as their parent; an inline heading is no
    // title, so the derived outline would refuse them. These cases use no items.
    Reflect.set(blockDefs, articleType, { ...original, primary, items: undefined })
    try {
      await run()
    } finally {
      Reflect.set(blockDefs, articleType, original)
    }
  }

  it("NEW A-R1 refuses a whole H2 with distinct stamped fields without choosing either field", blockProfile([]), async () =>
    withGenuineInlineFields(() => {
      const view = guardedView("distinct")
      enableEditing(view)
      fireEvent.click(view.getByTestId("guarded-heading"))
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.queryByRole("textbox")).toBeNull()
      expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
      expect(view.onCommit).not.toHaveBeenCalled()
      view.unmount()
    }))

  it.each(["div"] as const)(
    "NEW A-R1 keeps %s ancestor matching form-only", blockProfile([]),
    (kind) => {
      const view = guardedView(kind)
      enableEditing(view)
      fireEvent.click(view.getByTestId("fallback-container"))
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.queryByRole("textbox")).toBeNull()
      expect(view.baseProps.onSelectField).toHaveBeenCalledWith(
        {
          blockId: "hero-1",
          fieldPath: "primary.heading",
        },
        { status: "refused", reason: "unsupported" }
      )
      expect(view.onCommit).not.toHaveBeenCalled()
    }
  )

  it("NEW A-R1 keeps a precise stamped span editable inside a multi-field heading", blockProfile([]), async () =>
    withGenuineInlineFields(async () => {
      const view = guardedView("distinct")
      enableEditing(view)
      fireEvent.click(
        view.container.querySelector(
          '[data-preview-field="primary.body"]'
        )!
      )
      expect(await view.findByRole("textbox")).toHaveTextContent("Copy")
      expect(view.handle()?.capture()?.fieldPath).toBe("primary.body")
      expect(view.baseProps.onSelectField).toHaveBeenCalledWith(
        {
          blockId: "hero-1",
          fieldPath: "primary.body",
          inlineEditing: true,
        },
        { status: "activated" }
      )
      expect(view.onCommit).not.toHaveBeenCalled()
      view.unmount()
    }))

  it("refuses a body forged as an inline stamp inside a heading", blockProfile([]), () => {
    const view = guardedView("distinct", [fullBodyBlock(pm("Copy"), "body-1")], "primary.body")
    enableEditing(view)
    fireEvent.click(
      view.container.querySelector(
        '[data-preview-field="primary.body"]'
      )!
    )
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.handle()?.hasActiveSession()).toBe(false)
    expect(view.baseProps.onSelectField).toHaveBeenCalledWith(
      { blockId: "body-1", fieldPath: "primary.body" },
      { status: "refused", reason: "unsupported" }
    )
    expect(view.onCommit).not.toHaveBeenCalled()
  })
})

// RF3 promotes only the opening occurrence, while form-only containers stay guarded.
describe("RF3 heading activation", () => {
  it.each([1, 2, 3, 4, 5, 6])(
    "activates a unique stamped inline span from H%s", blockProfile([]),
    async (level) => {
      const view = setup(undefined, {
        renderPage: (blocks, context) =>
          context.previewBlock?.(blocks[0], (ctx) =>
            React.createElement(
              `h${level}`,
              { "data-testid": "outline-host" },
              <RichTextContent
                value={pm("First")}
                profile="inline"
                fieldPath="primary.heading"
                ctx={ctx}
              />
            )
          ),
      })
      enableEditing(view)
      fireEvent.click(view.getByTestId("outline-host"))
      expect(await view.findByRole("textbox")).toHaveTextContent("First")
      expect(view.handle()?.hasActiveSession()).toBe(true)
    }
  )
})

describe("RF4b preview ownership", () => {
  it.each(["en", "fr"])(
    "%s matches public ownership after an earlier section", blockProfile([]),
    async (locale) => {
      const catalog = await readBlockPresentationCatalog()
      for (const presentationId of ["default", "centered"]) {
        const section = createSampleBlock(formType)
        const sample = createSampleBlock(formType)
        const makeHero = (id: string, title: string, level = 2) => ({
          ...sample,
          id,
          presentationIdV1: presentationId,
          primary: { ...sample.primary, heading: titleDoc(title).replace('"level":2', `"level":${level}`) },
        })
        const title = locale === "fr" ? "Titre localisé" : "Localized title"
        const blocks = [
          section,
          { ...makeHero("disabled", "Disabled"), enabled: false },
          makeHero("empty", ""),
          makeHero("lead", title, 1),
          makeHero("later", "Later"),
        ]
        const renderContext = {
          locale,
          defaultLocale: "en",
          pagePaths: {},
          moduleAvailability: { form: true },
          presentationCatalog: catalog,
        }
        const view = setup(blocks, { locale, renderContext })
        const publicContainer = document.createElement("div")
        publicContainer.innerHTML = renderToStaticMarkup(
          <DefaultBlockBodyContent
            page={{ pageType: "page" }}
            content={
              { title: "Preview", blocks } as BlockBodyRendererProps["content"]
            }
            blocks={blocks}
            ctx={renderContext}
          />
        )
        const headings = (root: ParentNode) =>
          [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((heading) => [
            heading.tagName,
            heading.textContent,
          ])
        expect(headings(view.container)).toEqual(headings(publicContainer))
        expect(view.container.querySelectorAll("h1")).toHaveLength(1)
        expect(view.container.querySelector("h1")?.textContent).toBe(title)
        expect(view.container.querySelector("h1.sr-only")).toBeNull()
        expect(view.container.querySelector("#later-heading")?.tagName).toBe(
          "H2"
        )
        view.unmount()
      }
    }
  )
})

function ed10Description(blocks: Block[]) {
  const primary = blocks[0].primary
  return "body" in primary ? primary.body : undefined
}

const ed10OwnerDescription = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "hardBreak" },
        { type: "text", text: "Vous pouvez partager un article." },
        { type: "hardBreak" },
        { type: "text", text: "La reproduction est interdite." },
        { type: "hardBreak" },
        { type: "hardBreak" },
      ],
    },
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "https://www.lemonde.fr/article.html",
          marks: [
            {
              type: "link",
              attrs: { href: "https://www.lemonde.fr/article.html" },
            },
          ],
        },
      ],
    },
    { type: "paragraph", content: [{ type: "text", text: " " }] },
  ],
})

// ED10: exercise the application handoff with a portal and a real sidebar
// editor. Frame lifecycle/ordering has its own existing suites.
describe("ED10 preview behaviour", () => {
  it.each([true, false])(
    "ED10 multi-click fallback guard (enabled=%s)",
    blockProfile([]),
    async (enabled) => {
      const fallback = vi.fn()
      const view = setup(undefined, {
        controlledInlineEnabled: enabled,
        onSelectBlockFallback: fallback,
      })
      const field = view.container.querySelector<HTMLElement>(
        '[data-preview-field="primary.body"]'
      )!
      const gap = field.parentElement!
      expect(gap.closest("[data-preview-field]")).toBeNull()
      // A first unmatched click retains the established fallback behaviour.
      fireEvent.click(gap, { detail: 1 })
      expect(fallback).toHaveBeenCalledOnce()
      fallback.mockClear()
      if (enabled) {
        fireEvent.click(field)
        await view.findByRole("textbox")
      }
      fireEvent.click(gap, { detail: 2 })
      fireEvent.doubleClick(gap, { detail: 2 })
      fireEvent.click(gap, { detail: 3 })
      expect(fallback).not.toHaveBeenCalled()
      if (enabled) expect(view.handle()?.hasActiveSession()).toBe(true)
    }
  )

  it(
    "ED10 mounted editor double-click keeps native selection events",
    blockProfile([]),
    async () => {
      const view = setup()
      const { host } = await begin(view, "primary.body")
      const event = new MouseEvent("dblclick", {
        detail: 2,
        bubbles: true,
        cancelable: true,
      })
      fireEvent(host, event)
      expect(event.defaultPrevented).toBe(false)
      expect(view.onCommit).not.toHaveBeenCalled()
      expect(view.handle()?.hasActiveSession()).toBe(true)
    }
  )

  it.each([pm("Copy"), ed10OwnerDescription])(
    "ED10 toggle-off flushes the touched island and ends its session (%#)",
    blockProfile([]),
    async (description) => {
      const base = hero("hero-1", "First")
      const block = {
        ...base,
        primary: { ...base.primary, body: description },
      } as Block
      const view = setup([block])
      const { editor } = await begin(view, "primary.body")
      act(() => editor.commands.insertContent("island "))
      // Simulate a final document mutation not yet delivered by onUpdate.
      act(() =>
        editor.view.dispatch(
          editor.state.tr.insertText("last ").setMeta("preventUpdate", true)
        )
      )
      const finalValue = JSON.stringify(editor.getJSON())
      expect(JSON.stringify(view.baseProps.blocks)).not.toContain("last ")
      view.baseProps.controlledInlineEnabled = false
      await act(async () =>
        view.rerender(<PageLivePreview {...view.baseProps} />)
      )
      expect(view.handle()?.hasActiveSession()).toBe(false)
      expect(view.queryByRole("textbox")).toBeNull()
      expect(ed10Description(view.baseProps.blocks)).toBe(finalValue)
      expect(view.onConflict).not.toHaveBeenCalled()
      expect(view.onChange).toHaveBeenLastCalledWith(null)
    }
  )

  it(
    "ED10 toggle-off waits for composition then flushes and leaves",
    blockProfile([]),
    async () => {
      const view = setup()
      const { host, editor } = await begin(view, "primary.body")
      fireEvent.compositionStart(host)
      act(() => editor.commands.insertContent("composed "))
      view.baseProps.controlledInlineEnabled = false
      await act(async () =>
        view.rerender(<PageLivePreview {...view.baseProps} />)
      )
      expect(view.handle()?.hasActiveSession()).toBe(true)
      const value = JSON.stringify(editor.getJSON())
      fireEvent.compositionEnd(host)
      await waitFor(() => expect(view.handle()?.hasActiveSession()).toBe(false))
      expect(ed10Description(view.baseProps.blocks)).toBe(value)
      expect(view.onConflict).not.toHaveBeenCalled()
    }
  )

  it.each([pm("Copy"), ed10OwnerDescription])(
    "ED10 untouched toggle-off keeps the original bytes (%#)",
    blockProfile([]),
    async (description) => {
      const base = hero("hero-1", "First")
      const view = setup([
        { ...base, primary: { ...base.primary, body: description } } as Block,
      ])
      await begin(view, "primary.body")
      view.baseProps.controlledInlineEnabled = false
      await act(async () =>
        view.rerender(<PageLivePreview {...view.baseProps} />)
      )
      expect(ed10Description(view.baseProps.blocks)).toBe(description)
      expect(view.onCommit).not.toHaveBeenCalled()
      expect(view.handle()?.hasActiveSession()).toBe(false)
    }
  )

  it(
    "ED10 a locale switch refuses a deferred old-locale flush",
    blockProfile([]),
    async () => {
      const view = setup()
      const { host, editor } = await begin(view, "primary.body")
      fireEvent.compositionStart(host)
      act(() => editor.commands.insertContent("English island "))
      const pending = JSON.stringify(editor.getJSON())
      view.baseProps.controlledInlineEnabled = false
      await act(async () =>
        view.rerender(<PageLivePreview {...view.baseProps} />)
      )
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      try {
        fireEvent.compositionEnd(host)
        view.onCommit.mockClear()
        const next = hero("hero-1", "French")
        view.baseProps.locale = "fr"
        view.baseProps.blocks = [
          {
            ...next,
            primary: { ...next.primary, body: pm("French draft") },
          } as Block,
        ]
        view.rerender(<PageLivePreview {...view.baseProps} />)
        await act(async () => {
          vi.runOnlyPendingTimers()
        })
        expect(ed10Description(view.baseProps.blocks)).toBe(pm("French draft"))
        expect(view.onCommit).not.toHaveBeenCalled()
        expect(view.onConflict).toHaveBeenCalled()
        expect(view.handle()?.capture()?.value).toBe(pending)
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it(
    "ED10 frame teardown cancels a deferred session end",
    blockProfile([]),
    async () => {
      const view = setup()
      const { host } = await begin(view, "primary.body")
      fireEvent.compositionStart(host)
      view.baseProps.controlledInlineEnabled = false
      await act(async () =>
        view.rerender(<PageLivePreview {...view.baseProps} />)
      )
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      const schedule = vi.spyOn(globalThis, "setTimeout")
      try {
        fireEvent.compositionEnd(host)
        // Positive control: the composition end scheduled the deferred
        // session end (a next-task timer) before the frame is torn down.
        expect(schedule).toHaveBeenCalledWith(expect.any(Function), 0)
        view.unmount()
        view.onChange.mockClear()
        await act(async () => {
          vi.runOnlyPendingTimers()
        })
        // Every pending timer, the deferred end included, has run.
        expect(vi.getTimerCount()).toBe(0)
        expect(view.onChange).not.toHaveBeenCalled()
        expect(view.onCommit).not.toHaveBeenCalled()
      } finally {
        schedule.mockRestore()
        vi.useRealTimers()
      }
    }
  )

  it(
    "ED10 untouched sidebar edit still yields without a conflict",
    blockProfile([]),
    async () => {
      const view = setup()
      const { host } = await begin(view, "primary.body")
      fireEvent.blur(host, { relatedTarget: null })
      view.baseProps.blocks = view.baseProps.blocks.map(
        (block) =>
          ({
            ...block,
            primary: { ...block.primary, body: pm("Copy /") },
          }) as Block
      )
      view.rerender(<PageLivePreview {...view.baseProps} />)
      expect(view.onConflict).not.toHaveBeenCalled()
      expect(view.handle()?.hasActiveSession()).toBe(false)
    }
  )

  it(
    "ED10 touched sidebar focus adopts the flushed island before immediate typing",
    blockProfile([]),
    async () => {
      const frameBody = document.createElement("div")
      document.body.append(frameBody)
      let active: PreviewActiveEditHandle | null = null
      let draft: Block[] = [hero("hero-1", "First")]
      const conflict = vi.fn()
      const changes = vi.fn()
      function Parent() {
        const [blocks, setBlocks] = React.useState(draft)
        function replace(next: Block[]) {
          draft = next
          setBlocks(next)
        }
        return (
          <ConfirmProvider>
            <section data-preview-sidebar>
              <RichTextEditor
                label="Sidebar Description"
                profile="basic"
                value={String(ed10Description(blocks))}
                onChange={(value) => {
                  replace(
                    blocks.map((block) => ({
                      ...block,
                      primary: { ...block.primary, body: value },
                    })) as Block[]
                  )
                }}
              />
            </section>
            {createPortal(
              <PageLivePreview
                pageType="page"
                title="Preview"
                blocks={blocks}
                locale="en"
                defaultLocale="en"
                selectedBlockId={null}
                onSelectBlock={() => {}}
                onSelectField={() => {}}
                controlledInlineEnabled
                contentEpoch={0}
                onActiveEditHandleChange={(handle) => {
                  active = handle
                }}
                onActiveEditChange={changes}
                onActiveEditConflict={conflict}
                onInlineEditCommit={(commit) => {
                  const next = applyPageField(draft, "en", commit, 0, "")
                  if (!next) return false
                  replace(next)
                  return true
                }}
              />,
              frameBody
            )}
          </ConfirmProvider>
        )
      }
      vi.stubGlobal("ResizeObserver", ResizeObserverStub)
      const view = render(<Parent />)
      const sidebar = await view.findByRole("textbox", {
        name: "Sidebar Description",
      })
      fireEvent.click(
        frameBody.querySelector('[data-preview-field="primary.body"]')!
      )
      await waitFor(() =>
        expect(frameBody.querySelector('[role="textbox"]')).not.toBeNull()
      )
      const island = frameBody.querySelector<HTMLElement>(
        '[role="textbox"]'
      )! as HTMLElement & { editor: Editor }
      const editor = island.editor
      act(() => island.focus())
      act(() => {
        editor.commands.setTextSelection(editor.state.doc.content.size - 1)
        editor.commands.insertContent(" island")
      })
      const sidebarEditor = (sidebar as HTMLElement & { editor: Editor }).editor
      // Keep a final island change pending so focus must flush, not discard.
      act(() =>
        editor.view.dispatch(
          editor.state.tr.insertText(" last").setMeta("preventUpdate", true)
        )
      )
      act(() => island.blur())
      // Put the keystroke in the same call stack as focusin: no test wait may
      // accidentally make passive sidebar adoption look synchronous.
      act(() => {
        sidebar.focus()
        expect(active?.hasActiveSession()).toBe(false)
        expect(sidebarEditor.getText()).toBe("Copy island last")
        sidebarEditor.commands.setTextSelection(
          sidebarEditor.state.doc.content.size - 1
        )
        sidebarEditor.commands.insertContent(" sidebar /")
      })
      expect(conflict).not.toHaveBeenCalled()
      expect(ed10Description(draft)).toBe(pm("Copy island last sidebar /"))
      expect(changes).toHaveBeenLastCalledWith(null)
      view.unmount()
      frameBody.remove()
    }
  )
})

describe("full rich-text click opens at the clicked spot", () => {
  const body = JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "First one" }] },
      { type: "paragraph", content: [{ type: "text", text: "Second two" }] },
    ],
  })
  function bodyView() {
    const block = createSampleBlock(articleType) as Block & {
      primary: { body: string }
    }
    block.primary.body = body
    const view = setup([block])
    enableEditing(view)
    const field = view.container.querySelector<HTMLElement>(
      '[data-preview-field="primary.body"]'
    )!
    const second = [...field.querySelectorAll("p")].at(-1)!.firstChild!
    const range = document.createRange()
    range.setStart(second, 7)
    Object.defineProperty(document, "caretRangeFromPoint", {
      configurable: true,
      value: () => range,
    })
    return { view, block, field }
  }
  afterEach(() => {
    Reflect.deleteProperty(document, "caretRangeFromPoint")
  })

  it("places the preview caret at a pointer click in paragraph 2", blockProfile([]), async () => {
    const { view, block, field } = bodyView()
    fireEvent.click(field.querySelectorAll("p")[1]!, {
      detail: 1,
      clientX: 5,
      clientY: 5,
    })
    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      { blockId: block.id, fieldPath: "primary.body", inlineEditing: true },
      { status: "activated" }
    )
    const host = await view.findByRole("textbox")
    const editor = (host as HTMLElement & { editor: Editor }).editor
    expect(editor.state.selection.$from.parent.textContent).toBe("Second two")
    expect(editor.state.selection.$from.parentOffset).toBe(7)
  })

  it("opens the shared preview editor for a keyboard click", blockProfile([]), async () => {
    const { view, block, field } = bodyView()
    fireEvent.click(field, { detail: 0 })
    expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
      { blockId: block.id, fieldPath: "primary.body", inlineEditing: true },
      { status: "activated" }
    )
    expect(await view.findByRole("textbox")).toHaveTextContent("Second two")
  })
})

describe("plain-text field click: in place when allowed, else the clicked letter", () => {
  function eyebrowView(enabled: boolean) {
    const view = setup([{...createSampleBlock(bannerType), id:"hero-1", primary:{...createSampleBlock(bannerType).primary, eyebrow:"Agency"}} as Block])
    if (enabled) enableEditing(view)
    const field = view.container.querySelector<HTMLElement>(
      '[data-preview-field="primary.eyebrow"]'
    )!
    const range = document.createRange()
    range.setStart(field.firstChild!, 3)
    Object.defineProperty(document, "caretRangeFromPoint", {
      configurable: true,
      value: () => range,
    })
    return { view, field }
  }
  afterEach(() => {
    Reflect.deleteProperty(document, "caretRangeFromPoint")
  })

  it.each([true, false])(
    "sends the offset with editing in the preview allowed: %s",
    blockProfile([]),
    (enabled) => {
      const { view, field } = eyebrowView(enabled)
      expect(field.textContent).toBe("Agency")
      fireEvent.click(field, { detail: 1, clientX: 5, clientY: 5 })
      // One implicit block, then "Age". While editing in the preview is
      // blocked, every field is edited in the form: no refusal result.
      // Allowed: the one-line plain text field opens in place (PR A3), and
      // its editor takes the clicked letter.
      if (enabled)
        expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith(
          { blockId: "hero-1", fieldPath: "primary.eyebrow", inlineEditing: true },
          { status: "activated" }
        )
      else
        expect(view.baseProps.onSelectField).toHaveBeenLastCalledWith({
          blockId: "hero-1",
          fieldPath: "primary.eyebrow",
          textOffset: 4,
        })
    }
  )
})

describe("selected block scroll condition", () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
  })
  it("keeps a block that is fully or mostly on screen", () => {
    expect(isBlockMostlyInView(rect(85, 400), 900)).toBe(true)
    expect(isBlockMostlyInView(rect(-150, 400), 900)).toBe(true)
    expect(isBlockMostlyInView(rect(600, 400), 900)).toBe(true)
  })
  it("scrolls a block that is out of view or mostly hidden", () => {
    expect(isBlockMostlyInView(rect(1200, 400), 900)).toBe(false)
    expect(isBlockMostlyInView(rect(-500, 400), 900)).toBe(false)
    expect(isBlockMostlyInView(rect(750, 400), 900)).toBe(false)
  })
  it("measures a block taller than the viewport against the viewport", () => {
    expect(isBlockMostlyInView(rect(-1000, 2000), 900)).toBe(true)
    expect(isBlockMostlyInView(rect(600, 2000), 900)).toBe(false)
  })
  it("treats a block without layout as out of view", () => {
    expect(isBlockMostlyInView(rect(0, 0), 900)).toBe(false)
  })
})

// Exercise the real form, canvas and guarded write seam, not a second editor.
const fullBodyDocument = JSON.stringify({
  type: "doc",
  content: [
    ...[1, 2, 4, 6].map((level) => ({
      type: "heading", attrs: { level },
      content: [{ type: "text", text: `Heading ${level}` }],
    })),
    { type: "paragraph", content: [
      ...["bold", "italic", "strike", "underline", "highlight", "subscript", "superscript", "code"].map((type) => ({
        type: "text", text: `${type} `, marks: [{ type }],
      })),
      { type: "text", text: "Internal", marks: [{ type: "link", attrs: {
        href: "/cached-page", pageId: "cms-page", target: "_blank",
        noFollow: true, sponsored: true, ugc: true,
      } }] },
      { type: "text", text: "External", marks: [{ type: "link", attrs: { href: "https://example.com", target: null } }] },
    ] },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Bullet" }] }] }] },
    { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Ordered" }] }] }] },
    { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Quote" }] }] },
    { type: "codeBlock", attrs: { language: "javascript" }, content: [{ type: "text", text: "const n = 1" }] },
    { type: "image", attrs: { src: "https://example.com/image.png", alt: "Valid", title: "Image" } },
    { type: "image", attrs: { src: "", alt: "Stored but unrenderable", title: null } },
    { type: "horizontalRule" },
    { type: "table", content: [
      { type: "tableRow", content: [
        { type: "tableHeader", attrs: { colspan: 1, rowspan: 1, colwidth: [180] }, content: [{ type: "paragraph", content: [{ type: "text", text: "Head A" }] }] },
        { type: "tableHeader", attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [{ type: "paragraph", content: [{ type: "text", text: "Head B" }] }] },
      ] },
      { type: "tableRow", content: [
        { type: "tableCell", attrs: { colspan: 2, rowspan: 1, colwidth: [180, 120] }, content: [{ type: "paragraph", content: [{ type: "text", text: "Merged" }] }] },
      ] },
    ] },
  ],
})
function fullBodyBlock(value: string, id = "full-body"): Block {
  return { id, type: articleType, enabled: true, primary: { body: value } }
}
async function fullForm(value: string) {
  const change = vi.fn()
  const view = render(<ConfirmProvider><RichTextEditor value={value} profile="full" label="Form body" onChange={change} /></ConfirmProvider>)
  const host = await view.findByRole("textbox", { name: "Form body" })
  return { view, host, change, editor: (host as HTMLElement & { editor: Editor }).editor }
}
function bodyOf(block: Block) {
  if (block.type !== articleType) throw new Error("Expected rich text body")
  return block.primary.body
}
function commitFullBody(view: ReturnType<typeof setup>) {
  act(() => view.handle()!.flush!())
  const commit = view.handle()!.capture()!
  expect(commit).not.toBeNull()
  expect(validateStrict("full", commit.value)).toEqual({ ok: true })
  act(() => expect(view.baseProps.onInlineEditCommit(commit)).toBe(true))
  return commit
}

describe("the shared toolbar while writing in the preview", () => {
  it.each([
    ["Bold", "bold"],
    ["Strikethrough", "strike"],
  ] as const)("%s keeps the full body session and updates the same value as the form", blockProfile([]), async (name, mark) => {
    const form = await fullForm(pm("Body"))
    act(() => {
      form.editor.commands.setTextSelection(5)
      form.editor.commands.insertContent(" preview")
      form.editor.commands.setTextSelection({ from: 1, to: 5 })
    })
    fireEvent.mouseDown(form.view.getByRole("button", { name: new RegExp(`^${name}`) }))
    fireEvent.click(form.view.getByRole("button", { name: new RegExp(`^${name}`) }))
    const expected = form.change.mock.lastCall![0]
    form.view.unmount()

    const activeEditor = vi.fn<(editor: Editor | null, info: PreviewToolbarInfo) => void>()
    const view = setup([fullBodyBlock(pm("Body"))], { onActiveEditorChange: activeEditor })
    const { host, editor } = await begin(view, "primary.body")
    const [reportedEditor, info] = activeEditor.mock.lastCall!
    expect(reportedEditor).toBe(editor)
    expect(info.contract).toBe("full")
    const bar = render(<Toolbar editor={editor} preview={info} />)
    try {
      act(() => {
        host.focus()
        editor.commands.setTextSelection(5)
        editor.commands.insertContent(" preview")
        editor.commands.setTextSelection({ from: 1, to: 5 })
      })
      const button = bar.getByRole("button", { name: new RegExp(`^${name}`) })
      fireEvent.mouseDown(button)
      fireEvent.click(button)
      expect(view.getByRole("textbox")).toBe(host)
      expect(view.handle()!.hasActiveSession()).toBe(true)
      expect(editor.isActive(mark)).toBe(true)
      expect({ from: editor.state.selection.from, to: editor.state.selection.to }).toEqual({ from: 1, to: 5 })
      expect(bodyOf(view.baseProps.blocks[0])).toBe(expected)
      expect(commitFullBody(view).value).toBe(expected)
      expect(view.onConflict).not.toHaveBeenCalled()
      // Undo belongs to this preview session, including its typing step.
      for (let press = 0; press < 3; press++) fireEvent.keyDown(host, { key: "z", ctrlKey: true })
      expect(bodyOf(view.baseProps.blocks[0])).toBe(pm("Body"))
      expect(view.handle()!.hasActiveSession()).toBe(true)
    } finally { bar.unmount(); view.unmount() }
  })

  it("Alt+F10 focuses the shared toolbar and Escape returns to the text selection without ending the session", blockProfile([]), async () => {
    let toolbar: HTMLElement | null = null
    const activeEditor = vi.fn<(editor: Editor | null, info: PreviewToolbarInfo) => void>()
    const view = setup([fullBodyBlock(pm("Body"))], {
      onActiveEditorChange: activeEditor,
      onFocusToolbar: () => toolbar?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }),
    })
    const { host, editor } = await begin(view, "primary.body")
    const bar = render(<Toolbar editor={editor} preview={activeEditor.mock.lastCall![1]} />)
    toolbar = bar.getByRole("toolbar", { name: "Text formatting" })
    try {
      act(() => {
        host.focus()
        editor.commands.setTextSelection({ from: 1, to: 5 })
      })
      fireEvent.keyDown(host, { key: "F10", code: "F10", altKey: true })
      expect(toolbar.contains(document.activeElement)).toBe(true)
      expect(view.handle()!.hasActiveSession()).toBe(true)
      const focus = vi.spyOn(editor.view, "focus")
      fireEvent.keyDown(document.activeElement!, { key: "Escape" })
      expect(focus).toHaveBeenCalledWith()
      expect({ from: editor.state.selection.from, to: editor.state.selection.to }).toEqual({ from: 1, to: 5 })
      expect(view.getByRole("textbox")).toBe(host)
      expect(view.handle()!.hasActiveSession()).toBe(true)
    } finally { bar.unmount(); view.unmount() }
  })
})

describe("a full body in the page preview", () => {
  it("opens and commits every full node unchanged like the form; one character changes only its text", blockProfile([]), async () => {
    const form = await fullForm(fullBodyDocument)
    const canonical = form.editor.getJSON()
    const canonicalValue = JSON.stringify(canonical)
    expect(form.change).not.toHaveBeenCalled()
    act(() => {
      form.editor.commands.setTextSelection(2)
      form.editor.commands.insertContent("X")
    })
    const formTypedValue = form.change.mock.lastCall![0]
    form.view.unmount()
    // Same raw input as the form, including missing optional default attributes.
    const rawView = setup([fullBodyBlock(fullBodyDocument)])
    const raw = await begin(rawView, "primary.body")
    expect(raw.editor.getJSON()).toEqual(canonical)
    expect(commitFullBody(rawView).value).toBe(fullBodyDocument)
    rawView.unmount()
    const view = setup([fullBodyBlock(canonicalValue)])
    const { host, editor } = await begin(view, "primary.body")
    expect(editor.getJSON()).toEqual(canonical)
    expect(host).toHaveClass("prose", "max-w-none", "prose-neutral")
    expect(editor.extensionManager.extensions.some((extension) => extension.name === "basicTextPaste")).toBe(false)
    expect(editor.getJSON().content!.filter((node) => node.type === "image")).toHaveLength(2)
    expect(commitFullBody(view).value).toBe(canonicalValue)
    expect(bodyOf(view.baseProps.blocks[0])).toBe(canonicalValue)
    const expected: JSONContent = structuredClone(canonical)
    expected.content![0].content![0].text = "HXeading 1"
    act(() => {
      editor.commands.setTextSelection(2)
      editor.commands.insertContent("X")
    })
    const committed = commitFullBody(view)
    expect(JSON.parse(committed.value)).toEqual(expected)
    expect(committed.value).toBe(formTypedValue)
    expect(bodyOf(view.baseProps.blocks[0])).toBe(committed.value)
    view.unmount()
    const updatedForm = await fullForm(committed.value)
    expect(updatedForm.editor.getJSON()).toEqual(expected)
    expect(updatedForm.host).toHaveTextContent("HXeading 1")
  })

  it("shows each full body heading at its stored level", blockProfile([]), async () => {
    const view = setup([fullBodyBlock(fullBodyDocument)])
    const { host, editor } = await begin(view, "primary.body")
    expect([...host.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((node) => Number(node.tagName.slice(1)))).toEqual([1, 2, 4, 6])
    expect(host.querySelector("h1")).toHaveTextContent("Heading 1")
    expect(editor.getJSON().content!.filter((node) => node.type === "heading").map((node) => node.attrs!.level)).toEqual([1, 2, 4, 6])
  })

  // One native mark shortcut proves the preview session keeps TipTap's
  // keymap; the other shortcuts are TipTap's own (bold and strike buttons:
  // the shared toolbar above; Undo: the next test).
  it("uses native Mod-i and Mod-z in a full preview body", blockProfile([]), async () => {
    const view = setup([fullBodyBlock(pm("Body"))])
    const { host, editor } = await begin(view, "primary.body")
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr))
      editor.commands.setTextSelection({ from: 1, to: 5 })
    })
    fireEvent.keyDown(host, { key: "i", keyCode: "I".charCodeAt(0), ctrlKey: true })
    expect(editor.isActive("italic")).toBe(true)
    fireEvent.keyDown(host, { key: "z", ctrlKey: true })
    expect(editor.isActive("italic")).toBe(false)
    expect(editor.getText()).toBe("Body")
    expect(JSON.parse(commitFullBody(view).value)).toEqual(JSON.parse(pm("Body")))
  })

  it("keeps earlier same-field and other-field form edits after the preview session's history empties", blockProfile([]), async () => {
    const form = await fullForm(pm("Body"))
    act(() => {
      form.editor.commands.setTextSelection(5)
      form.editor.commands.insertContent(" form")
    })
    const priorBody = JSON.stringify(form.editor.getJSON())
    form.view.unmount()
    const otherForm = await fullForm(pm("Other"))
    act(() => {
      otherForm.editor.commands.setTextSelection(6)
      otherForm.editor.commands.insertContent(" form")
    })
    const priorOther = JSON.stringify(otherForm.editor.getJSON())
    otherForm.view.unmount()
    const view = setup([fullBodyBlock(priorBody), fullBodyBlock(priorOther, "other-body")])
    const { host, editor } = await begin(view, "primary.body")
    expect(undoDepth(editor.state)).toBe(0)
    act(() => {
      editor.commands.setTextSelection(10)
      editor.commands.insertContent(" preview")
    })
    expect(bodyOf(view.baseProps.blocks[0])).toContain(" preview")
    expect(undoDepth(editor.state)).toBeGreaterThan(0)
    // Extra Undo presses after native history is empty cannot reach the form.
    for (let press = 0; press < 3; press++) fireEvent.keyDown(host, { key: "z", ctrlKey: true })
    expect(undoDepth(editor.state)).toBe(0)
    expect(bodyOf(view.baseProps.blocks[0])).toBe(priorBody)
    expect(bodyOf(view.baseProps.blocks[1])).toBe(priorOther)
    expect(commitFullBody(view).value).toBe(priorBody)
  })

  it.each([false, true])("native full paste matches the form (plain text only: %s)", blockProfile([]), async (plain) => {
    const clipboardData = {
      types: ["text/plain", "text/html"], files: [],
      getData: (type: string) => type === "text/html"
        ? '<blockquote><p><strong>Allowed</strong></p></blockquote><iframe src="https://example.com/embed"></iframe><script>bad()</script>'
        : type === "text/plain" ? "Allowed" : "",
    }
    const paste = (host: HTMLElement, editor: Editor) => {
      act(() => editor.commands.selectAll())
      if (plain) fireEvent.keyDown(host, { key: "V", ctrlKey: true, shiftKey: true })
      fireEvent.paste(host, { clipboardData })
      fireEvent.keyUp(host, { key: "Shift" })
      return editor.getJSON()
    }
    const form = await fullForm(pm("Replace me"))
    const expected = paste(form.host, form.editor)
    const expectedText = form.editor.getText()
    form.view.unmount()
    const view = setup([fullBodyBlock(pm("Replace me"))])
    const { host, editor } = await begin(view, "primary.body")
    expect(paste(host, editor)).toEqual(expected)
    const committed = commitFullBody(view)
    expect(JSON.parse(committed.value)).toEqual(expected)
    expect(committed.value).not.toMatch(/iframe|script|bad\(\)/)
    expect(committed.value.includes('"blockquote"')).toBe(!plain)
    expect(committed.value.includes('"bold"')).toBe(!plain)
    expect(editor.getText()).toBe(expectedText)
    expect(expectedText.trim()).toBe("Allowed")
  })
})


describe("the preview keyboard entry", () => {
  const NESTED_INTERACTIVE = "a button, button button, [role=button] button, summary button"
  const entries = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>("[data-preview-keyboard-entry]")]
  const openEditor = (view: ReturnType<typeof setup>) => waitFor(() => {
    const editors = view.container.querySelectorAll<HTMLElement>(
      '[data-preview-inline-editor][contenteditable="true"]')
    expect(editors).toHaveLength(1)
    expect(editors[0]).toHaveAttribute("role", "textbox")
    return editors[0]
  })

  it.skipIf(PREVIEW_ENTRY_CASES.length === 0).each(PREVIEW_ENTRY_CASES
    .flatMap(({ type }) => (["en", "fr"] as const).map((adminLocale) => ({ type, adminLocale }))))(
    "$type $adminLocale entries stay outside interactive hosts and open their fields",
    // Retained registered blocks render in the canvas even when absent from
    // the installed authoring profile (Contact Form and CTA Band).
    blockProfileAny(PREVIEW_ENTRY_TYPES),
    async ({ type, adminLocale }) => {
      const { block, kind } = createPreviewEntryFixture(type)
      const view = setup([block], {
        controlledInlineEnabled: true, selectedBlockId: block.id,
      }, adminLocale)
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(view.container.querySelectorAll(NESTED_INTERACTIVE)).toHaveLength(0)
      const paths = kind === "sectionActions" ? [] : kind === "questions" ? ["items.0.question", "items.1.question"]
        : kind === "contactForm" ? ["primary.heading", "primary.submitLabel"]
        : kind === "announcementActions" ? ["primary.eyebrow", "primary.eyebrowLinkLabel", "items.0.label", "items.1.label"]
        : ["items.0.label", "items.1.label"]
      const occurrence = view.container.querySelector("[data-preview-block-occurrence]")!
      const control = occurrence.querySelector("[data-preview-block-control]")!
      for (const entry of entries(view.container)) {
        expect(entry.closest("[data-preview-field], a, h1, h2, h3, h4, h5, h6, [role=button]")).toBeNull()
        expect(entry.parentElement?.previousElementSibling).toBe(control)
      }
      const before = entries(view.container).map((entry) => entry.getAttribute("aria-label"))
      expect(entries(view.container).filter((entry) => paths.includes(entry.dataset.previewKeyboardEntry!))
        .map((entry) => entry.dataset.previewKeyboardEntry)).toEqual(paths)
      if (kind === "pageActions" || kind === "announcementActions") for (const index of [1, 2]) {
        expect(view.getByRole("button", { name: adminLocale === "fr" ? `Modifier Libellé ${index}` : `Edit Label ${index}` }))
          .toHaveAttribute("data-preview-keyboard-entry", `items.${index - 1}.label`)
      }
      const panels = () => [...view.container.querySelectorAll('[data-slot="accordion-content"]')]
        .map((panel) => panel.getAttribute("data-state"))
      if (kind === "questions") expect(panels().slice(0, 2)).toEqual(["open", "closed"])
      for (const path of paths) {
        const entry = entries(view.container).find((node) => node.dataset.previewKeyboardEntry === path)!
        entry.focus()
        fireEvent.keyDown(entry, { key: "Enter" })
        const editor = await openEditor(view)
        expect(editor.closest("[data-preview-field]")).toHaveAttribute("data-preview-field", path)
        expect(view.container.querySelectorAll(NESTED_INTERACTIVE)).toHaveLength(0)
        fireEvent.keyDown(editor, { key: "Escape" })
        expect(document.activeElement).toHaveAttribute("data-preview-keyboard-entry", path)
      }
      expect(entries(view.container).map((entry) => entry.getAttribute("aria-label"))).toEqual(before)
      if (paths.length > 0) {
        const field = view.container.querySelector<HTMLElement>(`[data-preview-field="${paths[0]}"]`)!
        fireEvent.click(field)
        const editor = await openEditor(view)
        expect(editor.closest("[data-preview-field]")).toHaveAttribute("data-preview-field", paths[0])
        fireEvent.keyDown(editor, { key: "Escape" })
      }
      if (kind === "questions") expect(panels().slice(0, 2)).toEqual(["open", "closed"])
      view.unmount()
    }
  )

  it.each(["link", "button"] as const)(
    "an owner block with fields inside a %s needs no block change",
    blockProfile([]),
    async (hostKind) => {
      const view = setup([contactFixture("first", "First")], {
        controlledInlineEnabled: true,
        selectedBlockId: "first",
        renderPage: (blocks, context) =>
          blocks.map((block) => context.previewBlock?.(block, (ctx) => {
            const fields = <>
              {ctx.previewField?.({ fieldPath: "primary.submitLabel", kind: "text", rendered: <span>Agency</span> })}
              <RichTextContent value={pm("First")} profile="inline" fieldPath="primary.heading" ctx={ctx} />
            </>
            return <section>
              {hostKind === "link"
                ? <a href="https://example.com/owner" data-testid="owner-host">{fields}</a>
                : <button type="button" data-testid="owner-host">{fields}</button>}
            </section>
          })),
      })
      const host = view.getByTestId("owner-host")
      const control = view.container.querySelector("[data-preview-block-control]")!
      expect(view.container.querySelectorAll(NESTED_INTERACTIVE)).toHaveLength(0)
      expect(entries(view.container).map((entry) => entry.dataset.previewKeyboardEntry))
        .toEqual(["primary.submitLabel", "primary.heading"])
      for (const entry of entries(view.container)) {
        expect(host.contains(entry)).toBe(false)
        expect(entry.parentElement?.previousElementSibling).toBe(control)
      }
      expect(host.tabIndex).toBe(-1)
      // The plain field and the rich heading both open in place in the host.
      for (const [path, key] of [["primary.submitLabel", "F2"], ["primary.heading", "Enter"]] as const) {
        const entry = entries(view.container).find((node) => node.dataset.previewKeyboardEntry === path)!
        entry.focus()
        fireEvent.keyDown(entry, { key })
        const editor = await openEditor(view)
        expect(editor.closest("[data-preview-field]")).toHaveAttribute("data-preview-field", path)
        expect(host.contains(editor)).toBe(true)
        const { state } = (editor as HTMLElement & { editor: Editor }).editor
        expect(state.selection.empty).toBe(true)
        expect(state.selection.from).toBe(state.doc.content.size - 1)
        expect(view.container.querySelectorAll(NESTED_INTERACTIVE)).toHaveLength(0)
        fireEvent.keyDown(editor, { key: "Escape" })
        expect(view.queryByRole("textbox")).toBeNull()
        // The entry renders again after Escape: a new node with the same path.
        expect(document.activeElement).toHaveAttribute("data-preview-keyboard-entry", path)
      }
      view.unmount()
    }
  )

  it("a field the block does not show takes no entry until it shows",
    blockProfile([]), async () => {
      // jsdom has no Element.checkVisibility and no Tailwind CSS: stand in for
      // the browser, where `invisible` (a force-mounted closed accordion
      // answer) gives `visibility: hidden`.
      const original = Object.getOwnPropertyDescriptor(Element.prototype, "checkVisibility")
      const options: unknown[] = []
      Object.defineProperty(Element.prototype, "checkVisibility", {
        configurable: true,
        writable: true,
        value(this: Element, received?: unknown) {
          options.push(received)
          return !this.closest(".invisible")
        },
      })
      try {
        // An owner block with one field under `invisible` and one under `hidden`.
        const view = setup([fixtureAsBlock({...asFixtureCards(createSampleBlock(fixtureCardsType)), id: "first", primary: {heading: titleDoc("First"), intro: pm("Copy")}})], {
          controlledInlineEnabled: true,
          selectedBlockId: "first",
          renderPage: (blocks, context) =>
            blocks.map((block) => context.previewBlock?.(block, (ctx) => <section>
              {ctx.previewField?.({ fieldPath: "items.0.icon", kind: "text", rendered: <span>Agency</span> })}
              <div className="invisible" data-testid="invisible-panel">
                <RichTextContent value={pm("First")} profile="inline" fieldPath="primary.heading" ctx={ctx} />
              </div>
              <div hidden data-testid="hidden-panel">
                <RichTextContent value={pm("Copy")} profile="basic" fieldPath="primary.intro" ctx={ctx} />
              </div>
            </section>)),
        })
        const paths = () => entries(view.container).map((entry) => entry.dataset.previewKeyboardEntry)
        expect(view.container.querySelector('[data-preview-field="primary.heading"]')).not.toBeNull()
        expect(view.container.querySelector('[data-preview-field="primary.intro"]')).not.toBeNull()
        expect(paths()).toEqual(["items.0.icon"])
        expect(options).toContainEqual({ visibilityProperty: true, contentVisibilityAuto: true })
        await act(async () => {
          view.getByTestId("hidden-panel").removeAttribute("hidden")
          await Promise.resolve()
        })
        await waitFor(() => expect(paths()).toEqual(["items.0.icon", "primary.intro"]))
        await act(async () => {
          view.getByTestId("invisible-panel").classList.remove("invisible")
          await Promise.resolve()
        })
        await waitFor(() => expect(paths()).toEqual(["items.0.icon", "primary.heading", "primary.intro"]))
        view.unmount()
      } finally {
        if (original) Object.defineProperty(Element.prototype, "checkVisibility", original)
        else delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility
      }
    })

  it.each(["en", "fr"] as const)("%s entry buttons preserve rich-body semantics",
    blockProfile([]), (adminLocale) => {
      const block = createSampleBlock(articleType)
      block.primary.body = JSON.stringify({ type: "doc", content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Body heading" }] },
        { type: "paragraph", content: [{ type: "text", text: "Body paragraph" }] },
        { type: "bulletList", content: [{ type: "listItem", content: [
          { type: "paragraph", content: [{ type: "text", text: "Body item" }] },
        ] }] },
        { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Body quote" }] }] },
      ] })
      const view = setup([block], {
        controlledInlineEnabled: true, selectedBlockId: block.id,
      }, adminLocale)
      const body = view.container.querySelector<HTMLElement>('[data-preview-field="primary.body"]')!
      const bodyEntry = view.container.querySelector<HTMLElement>('[data-preview-keyboard-entry="primary.body"]')!
      expect(bodyEntry).toHaveAttribute("type", "button")
      expect(bodyEntry).toHaveClass("sr-only")
      expect(body.contains(bodyEntry)).toBe(false)
      expect(bodyEntry.parentElement?.previousElementSibling).toHaveAttribute("data-preview-block-control")
      expect(body).not.toHaveAttribute("role")
      expect(body).not.toHaveAttribute("aria-label")
      expect(within(body).getByRole("heading", { name: "Body heading" })).toBeInTheDocument()
      expect(within(body).getByRole("list")).toHaveTextContent("Body item")
      expect(body.querySelector("p")).toHaveTextContent("Body paragraph")
      expect(body.querySelector("blockquote")).toHaveTextContent("Body quote")
      view.unmount()
    })

  it.each(["en", "fr"] as const)("%s list labels name each position distinctly",
    blockProfile([]), (adminLocale) => {
      const block = createSampleBlock(bannerType)
      block.items = [
        { enabled: true, withIcon: false, label: "First link", link: { type: "external", url: "https://example.com/one" } },
        { enabled: true, withIcon: false, label: "Second link", link: { type: "external", url: "https://example.com/two" } },
      ]
      const view = setup([block], { controlledInlineEnabled: true, selectedBlockId: block.id }, adminLocale)
      for (const index of [1, 2]) {
        const name = adminLocale === "fr" ? `Modifier Libellé ${index}` : `Edit Label ${index}`
        const entry = view.getByRole("button", { name })
        expect(entry).toHaveAttribute("data-preview-keyboard-entry", `items.${index - 1}.label`)
        expect(entry.closest("a")).toBeNull()
      }
      view.unmount()
    })

  it.each(["en", "fr"] as const)(
    "%s tab order is block button, selected fields, next block button",
    blockProfile([]),
    (adminLocale) => {
      const copy = adminLocale === "fr" ? fr : en
      const first = hero("first", "First") as import("@/convex/lib/blocks").RichTextBlock
      first.primary.body = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{
        type: "text", text: "Read more", marks: [{ type: "link", attrs: { href: "/about" } }],
      }] }] })
      const view = setup([first, hero("second", "Second")], {
        controlledInlineEnabled: true, selectedBlockId: "first",
      }, adminLocale)
      const stops = [...view.container.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")]
        .filter((node) => node.tabIndex >= 0)
      const blockName = readBlockDefinition(articleType)!.labels![adminLocale].label
      const fieldLabels = readBlockDefinition(articleType)!.fieldLabels!
      const blockLabel = (index: number) => copy.editor.livePreview.editBlock
        .replace("{label}", blockName).replace("{index}", String(index))
      const fieldLabel = (label: string) => copy.editor.livePreview.editField.replace("{label}", label)
      expect(stops.map((node) => node.getAttribute("aria-label"))).toEqual([
        blockLabel(1),
        fieldLabel(fieldLabels["primary.heading"]![adminLocale]),
        fieldLabel(fieldLabels["primary.body"]![adminLocale]),
        blockLabel(2),
      ])
      const second = view.container.querySelectorAll("[data-preview-block-occurrence]")[1]
      expect(second.querySelectorAll("[data-preview-keyboard-field]")).toHaveLength(0)
      expect(view.container.querySelector<HTMLAnchorElement>("a[href='/about']")?.tabIndex).toBe(-1)
      expect(view.queryByRole("textbox")).toBeNull()
      view.unmount()
    }
  )

  it(
    "marks each block occurrence for the shared block space, never the editor controls",
    blockProfile([]),
    () => {
      const sample = createSampleBlock(articleType) as Block
      const body = { ...sample, id: "rich-1" } as Block
      const view = setup([body], {
        selectedBlockId: body.id, controlledInlineEnabled: true,
      })
      const marked = [...view.container.querySelectorAll("[data-block-space]")]
      // One marked div per block, and it is the occurrence div itself.
      expect(marked).toHaveLength(1)
      expect(marked[0]).toBe(view.container.querySelector("[data-preview-block-occurrence]"))
      // Its children: editor controls (excluded) and the block's outer section.
      const children = [...marked[0].children]
      const chrome = children.filter((node) => node.hasAttribute("data-preview-chrome"))
      expect(chrome.length).toBeGreaterThanOrEqual(2)
      expect(chrome.some((node) => node.hasAttribute("data-preview-block-control"))).toBe(true)
      expect(chrome.some((node) => node.getAttribute("aria-hidden") === "true")).toBe(true)
      const outer = children.filter((node) => !node.hasAttribute("data-preview-chrome"))
      expect(outer.map((node) => node.tagName)).toEqual(["SECTION"])
      expect(view.container.querySelector("[data-preview-keyboard-field]")?.closest("[data-preview-chrome]")).not.toBeNull()
      view.unmount()
    }
  )

  // Enter and F2 share one branch in the keyboard entry: F2 keeps one path.
  it.each([
    ...(["primary.heading", "primary.body", "primary.eyebrow", "inline", "full"] as const)
      .map((fieldPath) => ({ key: "Enter" as const, fieldPath })),
    { key: "F2" as const, fieldPath: "primary.heading" as const },
  ])("$key opens $fieldPath at the end; Escape twice returns to the block button",
    blockProfile([]),
    async ({ key, fieldPath }) => {
      const full = createSampleBlock(articleType)
      const block = fieldPath === "full" ? full : fieldPath === "inline"
        ? createSampleBlock(bannerType) : fieldPath === "primary.eyebrow" ? createSampleBlock(bannerType) : hero("first", "First")
      const path = fieldPath === "full" ? "primary.body" : fieldPath === "inline" ? "primary.description" : fieldPath
      const view = setup([block], {
        controlledInlineEnabled: true, selectedBlockId: block.id,
      })
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
      expect(previewScrollIntoView).toHaveBeenCalledWith({ block: "start" })
      expect(previewScrollIntoView.mock.contexts).toContain(
        view.container.querySelector("[data-preview-block-occurrence]")
      )
      const fieldHost = () => view.container.querySelector<HTMLElement>(`[data-preview-field="${path}"]`)!
      const entry = view.container.querySelector<HTMLElement>(`[data-preview-keyboard-entry="${path}"]`)!
      expect(fieldHost().contains(entry)).toBe(false)
      previewScrollIntoView.mockClear()
      entry.focus()
      expect(entry).toHaveClass("sr-only")
      expect(fieldHost()).toHaveAttribute("data-preview-keyboard-focus")
      expect(previewScrollIntoView).toHaveBeenCalledWith({ block: "nearest" })
      expect(previewScrollIntoView.mock.contexts).toContain(fieldHost())
      expect(entry.parentElement?.parentElement?.className).toContain("[&_[data-preview-keyboard-focus]]:outline-(--editor-ring)")
      fireEvent.keyDown(entry, { key: "x" })
      expect(entry).toBeEmptyDOMElement()
      expect(view.queryByRole("textbox")).toBeNull()
      expect(view.onCommit).not.toHaveBeenCalled()
      const entryName = entry.getAttribute("aria-label")!
      fireEvent.keyDown(entry, { key })
      const host = await view.findByRole("textbox")
      // One control carries the field's name while it is open: the textbox.
      expect(view.container.querySelector(`[data-preview-keyboard-entry="${path}"]`)).toBeNull()
      const named = view.queryAllByLabelText(entryName)
      expect(named).toHaveLength(1)
      expect(named[0]).toBe(host)
      const editor = (host as HTMLElement & { editor: Editor }).editor
      expect(editor.state.selection.empty).toBe(true)
      expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1)
      fireEvent.keyDown(host, { key: "Escape" })
      expect(view.queryByRole("textbox")).toBeNull()
      const restored = view.container.querySelector<HTMLElement>(`[data-preview-keyboard-entry="${path}"]`)!
      expect(document.activeElement).toBe(restored)
      expect(fieldHost()).toHaveAttribute("data-preview-keyboard-focus")
      fireEvent.keyDown(restored, { key: "Escape" })
      expect(document.activeElement).toBe(view.container.querySelector("[data-preview-block-control]"))
      expect(fieldHost()).not.toHaveAttribute("data-preview-keyboard-focus")
      view.unmount()
    }
  )
})

describe("button activation while writing in the preview", () => {
  // The keyboard-click guard has no locale branch: French keeps one path.
  it.each([
    { locale: "en", path: "primary.submitLabel" },
    { locale: "en", path: "primary.heading" },
    { locale: "fr", path: "primary.heading" },
  ] as const)("$locale keeps $path in the shared editor on a button's keyboard click", blockProfile([]), async ({ locale, path }) => {
    const view = setup([contactFixture("first", "First")], {
      locale, controlledInlineEnabled: true,
      renderPage: (blocks, context) => blocks.map((block) =>
        context.previewBlock?.(block, (ctx) => <button type="button" data-testid="label-button">
          {ctx.previewField?.({ fieldPath: "primary.submitLabel", kind: "text", rendered: <span>Agency</span> })}
          <RichTextContent value={pm("First")} profile="inline" fieldPath="primary.heading" ctx={ctx} />
        </button>)
      ),
    }, locale)
    const button = view.getByTestId("label-button")
    fireEvent.click(button.querySelector(`[data-preview-field="${path}"]`)!)
    const host = await waitFor(() => {
      const node = button.querySelector<HTMLElement>('[data-preview-inline-editor][contenteditable="true"]')
      expect(node).not.toBeNull()
      return node!
    })
    const editor = (host as HTMLElement & { editor: Editor }).editor
    act(() => { editor.commands.focus("end") })
    await waitFor(() => { expect(host).toHaveFocus() })
    vi.mocked(view.baseProps.onSelectBlock).mockClear()
    vi.mocked(view.baseProps.onSelectField).mockClear()
    for (const key of [" ", "Enter"]) {
      fireEvent.keyDown(host, { key })
      if (key === " ") act(() => { editor.commands.insertContent(" ") })
      fireEvent.keyUp(host, { key })
      // jsdom does not implement native button activation. Chromium targets
      // this zero-detail click at the ancestor button after Space keyup.
      fireEvent.click(button, { detail: 0 })
      expect(view.baseProps.onSelectBlock).not.toHaveBeenCalled()
      expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(host)
      expect(button.querySelector("[data-preview-inline-editor]")).toBe(host)
    }
    act(() => { editor.commands.insertContent("Silver") })
    expect(host).toHaveTextContent("Silver")
    expect(view.onCommit).toHaveBeenLastCalledWith(expect.objectContaining({ fieldPath: path }))
    view.unmount()
  })
})

describe("contact-form after c3 preview writing", () => {
  // The remaining editable plain label keeps its keyboard-click branch in EN and FR.
  it.each((["en", "fr"] as const).map((locale) => ({ locale, field: "submitLabel" })))("$locale writes $field in the preview without submitting", blockProfile([]), async ({ locale, field }) => {
    const block = createSampleBlock(formType, { locale })
    const view = setup([block], {
      locale, defaultLocale: "en", controlledInlineEnabled: true,
      renderContext: { locale, defaultLocale: "en", pagePaths: {}, relationCards: {}, moduleAvailability: { form: true } },
    }, locale)
    const form = view.container.querySelector("form")!
    const submit = vi.fn()
    form.addEventListener("submit", submit)
    const send = form.querySelector<HTMLButtonElement>("button")!
    expect(send).toHaveAttribute("type", "button")
    const path = `primary.${field}`
    fireEvent.click(view.container.querySelector(`[data-preview-field="${path}"]`)!)
    const host = await waitFor(() => {
      const editorHost = view.container.querySelector<HTMLElement>('[data-preview-inline-editor][contenteditable="true"]')
      expect(editorHost).not.toBeNull()
      return editorHost!
    })
    const editor = (host as HTMLElement & { editor: Editor }).editor
    act(() => {
      editor.commands.selectAll()
      editor.commands.insertContent(`Updated ${locale} ${field}`)
    })
    expect(view.onCommit).toHaveBeenLastCalledWith(expect.objectContaining({
      blockId: block.id, fieldPath: path, value: `Updated ${locale} ${field}`,
    }))
    if (field === "submitLabel") {
      act(() => { editor.commands.focus("end") })
      await waitFor(() => { expect(host).toHaveFocus() })
      vi.mocked(view.baseProps.onSelectBlock).mockClear()
      vi.mocked(view.baseProps.onSelectField).mockClear()
      fireEvent.keyUp(host, { key: " " })
      fireEvent.click(send, { detail: 0 })
      expect(view.baseProps.onSelectBlock).not.toHaveBeenCalled()
      expect(view.baseProps.onSelectField).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(host)
      expect(send.querySelector("[data-preview-inline-editor]")).toBe(host)
      fireEvent.keyDown(host, { key: "Enter" })
      fireEvent.click(send, { detail: 0 })
      expect(document.activeElement).toBe(host)
    }
    fireEvent.keyDown(host, { key: "Escape" })
    expect(view.container.querySelector(`[data-preview-field="${path}"]`)).toHaveTextContent(`Updated ${locale} ${field}`)
    expect(form.querySelector("button")).toHaveAttribute("type", "button")
    expect(submit).not.toHaveBeenCalled()
    // A synthetic submit also exercises the preview engine's explicit refusal.
    expect(fireEvent.submit(form)).toBe(false)
    form.removeEventListener("submit", submit)
    view.unmount()
  })
})

describe("emptying a field in the preview (A2 walk 4d X1)", () => {
  // A renderer hides an empty field (the kit's RichText, or the block's own
  // check), so the canvas must keep the edited field's host while its editor
  // is open: the same editor stays mounted and focused, with its history.
  for (const [type, fieldPath] of [
    [articleType, "primary.body"],
    [bannerType, "primary.description"],
  ] as const)
    it(`${type} ${fieldPath} keeps the same focused editor, takes new text and undoes`, blockProfile([type]), async () => {
      const sample = createSampleBlock(type) as Block
      const block = { ...sample, id: `${type}-1`, primary: { ...(sample.primary as object), [fieldPath.slice(8)]: pm("Old text") } } as Block
      const view = setup([block])
      const { host, editor } = await begin(view, fieldPath)
      const stored = () => (view.baseProps.blocks[0].primary as Record<string, string>)[fieldPath.slice(8)]
      act(() => { editor.commands.focus() })
      // jsdom focuses a contenteditable div but not a span host: the browser
      // focus is the editor-keys e2e's check; here focus must not move.
      const focused = host.ownerDocument.activeElement
      act(() => { editor.chain().selectAll().deleteSelection().run() })
      expect(editor.isDestroyed).toBe(false)
      expect(view.container.querySelector("[data-preview-inline-editor]")).toBe(host)
      expect(host.isConnected).toBe(true)
      expect(editor.getText()).toBe("")
      expect(host.ownerDocument.activeElement).toBe(focused)
      act(() => { editor.commands.insertContent("New") })
      expect(editor.getText()).toBe("New")
      expect(stored()).toContain('"New"')
      act(() => { editor.view.dispatch(closeHistory(editor.state.tr)) })
      act(() => { editor.commands.undo() })
      act(() => { editor.commands.undo() })
      expect(editor.getText()).toBe("Old text")
      expect(stored()).toContain('"Old text"')
    })
})

it("clearing and retyping a preview title keeps its level", blockProfile([]), async () => {
  const view = setup([hero("hero-1", "Old title")])
  const { editor } = await begin(view)
  act(() => { editor.chain().selectAll().deleteSelection().run() })
  act(() => { editor.commands.insertContent("New title") })
  expect(editor.getAttributes("heading").level).toBe(2)
  expect(JSON.parse((view.baseProps.blocks[0].primary as Record<string, string>).heading).content[0].attrs.level).toBe(2)
})

describe("a title shows each level chosen for it in the menu, the preview and the published page", () => {
  async function chooseLevels(
    block: Block,
    fieldPath: string,
    published: (block: Block, ctx: BlockRenderContext) => React.ReactNode
  ) {
    const path = fieldPath.split(".")
    const start = setValueAtFieldPath(block, path, titleDoc("Old title")) as Block
    const activeEditor = vi.fn<(editor: Editor | null, info: PreviewToolbarInfo) => void>()
    const view = setup([start], {
      onActiveEditorChange: activeEditor,
      renderPage: (blocks, context) => blocks.map((each) => context.previewBlock?.(each, (ctx) => published(each, ctx))),
    })
    const printed = (shown: Block) => {
      const page = document.createElement("div")
      page.innerHTML = renderToStaticMarkup(published(shown, view.baseProps.renderContext!))
      return [...page.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((node) => `${node.tagName} ${node.textContent}`)
    }
    const written = () => view.container.querySelector("[data-preview-inline-editor]") as HTMLElement & { editor: Editor }
    enableEditing(view)
    fireEvent.click(view.container.querySelector(`[data-preview-field="${fieldPath}"]`)!)
    await waitFor(() => expect(written()).not.toBeNull())
    const { editor } = written()
    // Text, caret and Undo survive each new tag of the title.
    act(() => { editor.chain().setTextSelection(4).insertContent("er").run() })
    const bar = render(<Toolbar editor={editor} preview={activeEditor.mock.lastCall![1]} />)
    for (const level of [1, 6, 3, 2, 4, 5] as const) {
      act(() => { editor.commands.setHeading({ level }) })
      const host = written()
      expect(host.closest("h1,h2,h3,h4,h5,h6")!.tagName).toBe(`H${level}`)
      expect(host).toHaveTextContent("Older title")
      expect(host.editor).toBe(editor)
      expect(activeEditor.mock.lastCall![0]).toBe(editor)
      expect(editor.state.selection.from).toBe(6)
      expect(bar.getByRole("combobox")).toHaveTextContent(`H${level}`)
      expect(printed(view.baseProps.blocks[0])).toContain(`H${level} Older title`)
    }
    act(() => { editor.commands.insertContent("!") })
    expect(view.baseProps.blocks[0]).toEqual(
      setValueAtFieldPath(block, path, titleDoc("Older! title").replace('"level":2', '"level":5'))
    )
    for (let step = 0; step < 12 && undoDepth(editor.state); step++) act(() => { editor.commands.undo() })
    expect(written().closest("h1,h2,h3,h4,h5,h6")!.tagName).toBe("H2")
    expect(view.baseProps.blocks[0]).toEqual(start)
    view.unmount()
    await act(async () => {})
    expect(editor.isDestroyed).toBe(true)
    expect(activeEditor.mock.lastCall![0]).toBeNull()
    const empty = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 4 } }] })
    expect(printed(setValueAtFieldPath(block, path, empty) as Block).filter((heading) => heading.startsWith("H4"))).toEqual([])
  }

  // Which opening values are real: see "the page editor opens a title only as one filled heading".
  it.each([
    ["a paragraph", pm("Old title")],
    ["plain text", "Old title"],
    ["one heading", titleDoc("Old title")],
  ])("a title stored as %s shows the level chosen before its first new letter", blockProfile([]), async (_form, opening) => {
    const sample = createSampleBlock(formType)
    const view = setup([{ ...sample, id: "contact-1", primary: { ...sample.primary, heading: opening } } as Block])
    enableEditing(view)
    fireEvent.click(view.container.querySelector('[data-preview-field="primary.heading"]')!)
    const written = () => view.container.querySelector("[data-preview-inline-editor]") as HTMLElement & { editor: Editor }
    await waitFor(() => expect(written()).not.toBeNull())
    const { editor } = written()
    // Nobody chose a level yet: the start level, and the same words.
    expect(written().closest("h1,h2,h3,h4,h5,h6")!.tagName).toBe("H2")
    expect(written()).toHaveTextContent("Old title")
    act(() => { editor.chain().selectAll().deleteSelection().run() })
    act(() => { editor.commands.setHeading({ level: 5 }) })
    expect(written().closest("h1,h2,h3,h4,h5,h6")!.tagName).toBe("H5")
    act(() => { editor.commands.insertContent("New") })
    expect(written().closest("h1,h2,h3,h4,h5,h6")!.tagName).toBe("H5")
    expect(written().editor).toBe(editor)
    fireEvent.keyDown(written(), { key: "Escape" })
    await waitFor(() => expect(written()).toBeNull())
    expect(view.container.querySelector("h5")).toHaveTextContent("New")
    view.unmount()
  })

  // Walk of step 14.1c (2026-12-24): the list button kept the focus, so words
  // typed after a choice were lost, and an emptied title was 0 px wide.
  const headingDoc = (text: string, level: number) => titleDoc(text).replace('"level":2', `"level":${level}`)
  async function openWithToolbar(block: Block, fieldPath: string) {
    const activeEditor = vi.fn<(editor: Editor | null, info: PreviewToolbarInfo) => void>()
    const view = setup([block], { onActiveEditorChange: activeEditor })
    const written = () => view.container.querySelector("[data-preview-inline-editor]") as HTMLElement & { editor: Editor }
    enableEditing(view)
    fireEvent.click(view.container.querySelector(`[data-preview-field="${fieldPath}"]`)!)
    await waitFor(() => expect(written()).not.toBeNull())
    const { editor } = written()
    const bar = render(<Toolbar editor={editor} preview={activeEditor.mock.lastCall![1]} />)
    HTMLElement.prototype.scrollIntoView ??= vi.fn()
    return {
      editor,
      written,
      stored: () => (view.baseProps.blocks[0].primary as Record<string, string>)[fieldPath.slice(8)],
      /** Opens the list and chooses, or leaves it with Escape. */
      choose: async (option: string | null) => {
        act(() => written().focus())
        fireEvent.keyDown(bar.getByRole("combobox"), { key: "ArrowDown" })
        const list = await bar.findByRole("listbox")
        await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
        if (option) fireEvent.click(within(list).getByRole("option", { name: option }))
        else fireEvent.keyDown(document.activeElement!, { key: "Escape" })
        await waitFor(() => expect(document.activeElement).toBe(written()))
      },
      type: (text: string) => act(() => {
        const focused = (document.activeElement as HTMLElement & { editor: Editor }).editor
        focused.view.dispatch(focused.state.tr.insertText(text))
      }),
      close: () => { bar.unmount(); view.unmount() },
    }
  }
  for (const [type, fieldPath] of [[bannerType, "primary.heading"], [formType, "primary.heading"], [articleType, "primary.body"]] as const)
    it.each([
      ["another level", "H4", 4],
      ["the same level again", "H2", 2],
      ["Escape", null, 2],
    ] as const)(`${type} ${fieldPath}: letters typed after %s stand at the cursor`, blockProfile([type]), async (_name, option, level) => {
      const start = setValueAtFieldPath({ ...createSampleBlock(type), id: `${type}-1` }, fieldPath.split("."), titleDoc("Get in touch")) as Block
      const field = await openWithToolbar(start, fieldPath)
      act(() => { field.editor.commands.setTextSelection(4) })
      await field.choose(option)
      field.type("how")
      expect(JSON.parse(field.stored())).toEqual(JSON.parse(headingDoc("Gethow in touch", level)))
      field.close()
    })

  it("an emptied title takes the whole line, a level and new words", blockProfile([]), async () => {
    const start = setValueAtFieldPath({ ...createSampleBlock(formType), id: "contact-1" }, ["primary", "heading"], titleDoc("Get in touch")) as Block
    const field = await openWithToolbar(start, "primary.heading")
    const wholeLine = () => {
      const rule = [...field.written().classList].find((name) => name.endsWith(":min-w-full"))!
      return field.written().matches(`:has(${rule.slice("has-[".length, rule.indexOf("]"))})`)
    }
    expect(wholeLine()).toBe(false)
    act(() => { field.editor.chain().selectAll().deleteSelection().run() })
    expect(wholeLine()).toBe(true)
    await field.choose("H4")
    expect(wholeLine()).toBe(true)
    field.type("By the form")
    expect(wholeLine()).toBe(false)
    expect(field.stored()).toBe(headingDoc("By the form", 4))
    field.close()
  })

  it("an emptied required text stays open while its list is open, and takes a level and new words", blockProfile([]), async () => {
    const field = await openWithToolbar(fullBodyBlock(pm("Old words")), "primary.body")
    // The list is outside the preview frame, so the blur names no related target.
    field.written().addEventListener("blur", (event) => {
      event.stopImmediatePropagation()
      fireEvent.blur(event.target as HTMLElement, { relatedTarget: null })
    }, { capture: true, once: true })
    act(() => { field.editor.chain().selectAll().deleteSelection().run() })
    await field.choose("H4")
    field.type("By the form")
    expect(JSON.parse(field.stored())).toEqual(JSON.parse(headingDoc("By the form", 4)))
    field.close()
  })

  it("the page editor opens a title only as one filled heading", blockProfile([]), () => {
    const opened = (heading: string | undefined) => {
      const sample = createSampleBlock(formType)
      const block = { ...sample, id: "contact-1", primary: { ...sample.primary, heading } } as Block
      // The page editor passes every draft through this before the preview gets it.
      const view = setup(prepareBlockTitles([block], "en").value)
      const value = (view.baseProps.blocks[0].primary as { heading?: string }).heading
      const opens = view.container.querySelector('[data-preview-field="primary.heading"]') !== null
      view.unmount()
      return opens && value
    }
    // A title that was cleared, or never filled, has no place to click.
    const cleared = '{"type":"doc","content":[{"type":"heading","attrs":{"level":4}}]}'
    for (const empty of [undefined, "", '{"type":"doc","content":[{"type":"paragraph"}]}', cleared])
      expect(opened(empty)).toBe(false)
    // Other words arrive as one heading at the start level; a sample title is one already.
    for (const filled of ["Old title", pm("Old title"), titleDoc("Old title")])
      expect(opened(filled)).toBe(titleDoc("Old title"))
    const sample = createSampleBlock(formType).primary.heading
    expect(opened(sample)).toBe(sample)
  })

  it("Contact form title", blockProfile([]), () =>
    chooseLevels(createSampleBlock(formType), "primary.heading", (block, ctx) => (
      <ScreenForm block={block as ScreenFormBlock} ctx={ctx} />
    )))

  it("card title", blockProfile([]), () =>
    chooseLevels(fixtureAsBlock(asFixtureCards(createSampleBlock(fixtureCardsType))), "items.0.title", (block, ctx) => (
      <FixtureCardsView block={block} ctx={ctx} />
    )))
})

describe("no selection ring or block label while a Rich text body is written (A2 owner order 2026-12-02)", () => {
  const tokens = (node: Element) => node.className.split(/\s+/)
  function marks(view: ReturnType<typeof setup>) {
    const block = view.container.querySelector("[data-preview-block-occurrence]")!
    const overlay = block.querySelector(":scope > div[aria-hidden='true']")!
    const chip = block.querySelector("[data-preview-block-control]")!
    return {
      // The colours of the admin: --primary is the brand colour of the site here.
      ring: ["ring-2", "ring-(--editor-primary)/70"].every((token) => tokens(block).includes(token)),
      overlayRing: ["ring-2", "ring-(--editor-primary)/55"].every((token) => tokens(overlay).includes(token)),
      chip: tokens(chip).some((token) => token === "opacity-100" || token === "group-hover:opacity-100"),
    }
  }
  const shown = { ring: true, overlayRing: true, chip: true }

  it("a full body session hides the ring and the label; Escape brings them back", blockProfile([]), async () => {
    const sample = createSampleBlock(articleType) as Block
    const block = { ...sample, id: "rich-1", primary: { ...(sample.primary as object), body: pm("Old text") } } as Block
    const view = setup([block], { selectedBlockId: block.id })
    expect(marks(view)).toEqual(shown)
    const { host, editor } = await begin(view, "primary.body")
    expect(marks(view)).toEqual({ ring: false, overlayRing: false, chip: false })
    act(() => { editor.chain().selectAll().deleteSelection().run() })
    expect(marks(view)).toEqual({ ring: false, overlayRing: false, chip: false })
    fireEvent.keyDown(host, { key: "Escape" })
    await waitFor(() => expect(view.queryByRole("textbox")).toBeNull())
    expect(marks(view)).toEqual(shown)
    view.unmount()
  })

  for (const [type, fieldPath] of [
    [articleType, "primary.heading"],
    [bannerType, "primary.description"],
  ] as const)
    it(`a ${type} ${fieldPath} session keeps the ring and the label`, blockProfile([type]), async () => {
      const sample = createSampleBlock(type) as Block
      const value = fieldPath === "primary.heading" ? titleDoc("Old title") : pm("Old text")
      const block = { ...sample, id: `${type}-1`, primary: { ...(sample.primary as object), [fieldPath.slice(8)]: value } } as Block
      const view = setup([block], { selectedBlockId: block.id })
      await begin(view, fieldPath)
      expect(marks(view)).toEqual(shown)
      view.unmount()
    })
})

describe("an empty required field keeps a marked slot in the preview (Required fields Q3)", () => {
  const emptyDoc = '{"type":"doc","content":[{"type":"paragraph"}]}'
  function emptied(type: typeof bannerType | typeof articleType | typeof formType, key: string) {
    const sample = createSampleBlock(type) as Block
    return {
      ...sample,
      id: `${type}-1`,
      primary: { ...(sample.primary as object), [key]: emptyDoc },
    } as Block
  }

  for (const [locale, marker, description] of [
    ["en", "Required: Description", "Description is required and still empty."],
    ["fr", "Obligatoire : Description", "Description est obligatoire et encore vide."],
  ] as const)
    it(`shows the ${locale} marker as visual text plus a screen-reader description`, blockProfile([]), () => {
      const view = setup([emptied(bannerType, "description")], {}, locale)
      const slot = view.container.querySelector(
        '[data-preview-field="primary.description"]'
      )!
      expect(slot).not.toBeNull()
      expect(slot.hasAttribute("data-preview-required")).toBe(true)
      expect(slot.tagName).not.toMatch(/^H[1-6]$/)
      expect(slot.className).toContain("outline-(--editor-ring)")
      const [visual, spoken] = Array.from(slot.children) as HTMLElement[]
      expect(visual.textContent).toBe(marker)
      expect(visual.getAttribute("aria-hidden")).toBe("true")
      expect(spoken.textContent).toBe(description)
      expect(spoken.className).toContain("sr-only")
    })

  it("opens the in-place editor on a click and takes new text", blockProfile([]), async () => {
    const view = setup([emptied(bannerType, "description")])
    const { editor } = await begin(view, "primary.description")
    expect(
      view.container.querySelector("[data-preview-required]")
    ).toBeNull()
    act(() => { editor.commands.insertContent("Fresh copy") })
    expect(
      (view.baseProps.blocks[0].primary as Record<string, string>).description
    ).toContain('"Fresh copy"')
  })

  // Watched run 2026-12-02 (F1): typed text, then Undo or a clear emptied the
  // field; after the focus left, the preview kept an empty 0 px editor.
  for (const how of ["undo", "clear"] as const)
    it(`brings the Required box back when a field emptied by ${how} loses the focus`, blockProfile([]), async () => {
      const view = setup([emptied(bannerType, "description")])
      const { host, editor } = await begin(view, "primary.description")
      await tiptapLateFocus(editor)
      act(() => { editor.commands.insertContent("Fresh copy") })
      act(() => { editor.view.dispatch(closeHistory(editor.state.tr)) })
      if (how === "undo") act(() => { editor.commands.undo() })
      else act(() => { editor.chain().selectAll().deleteSelection().run() })
      expect(editor.getText()).toBe("")
      // Still focused and empty: the same editor stays, with no box.
      expect(view.container.querySelector("[data-preview-inline-editor]")).toBe(host)
      expect(view.container.querySelector("[data-preview-required]")).toBeNull()
      // The focus leaves for the page (no related target, as across the frame).
      const elsewhere = document.createElement("button")
      document.body.append(elsewhere)
      const blurTargets: (EventTarget | null)[] = []
      host.addEventListener("blur", (event) => blurTargets.push(event.relatedTarget))
      act(() => { host.blur(); elsewhere.focus() })
      const slot = await waitFor(() => {
        const found = view.container.querySelector(
          '[data-preview-field="primary.description"][data-preview-required]'
        )
        expect(found).not.toBeNull()
        return found!
      })
      expect(slot.textContent).toContain("Required: Description")
      expect(view.container.querySelector("[data-preview-inline-editor]")).toBeNull()
      expect(blurTargets).toEqual([null])
      elsewhere.remove()
      view.unmount()
    })

  it("brings the Required box back after clearing an initially filled field", blockProfile([]), async () => {
    const sample = createSampleBlock(bannerType) as Block
    const block = { ...sample, id: "hero-1", primary: { ...(sample.primary as object), description: pm("Existing copy") } } as Block
    const view = setup([block])
    const { host, editor } = await begin(view, "primary.description")
    await tiptapLateFocus(editor)
    act(() => { editor.chain().selectAll().deleteSelection().run() })
    expect(editor.getText()).toBe("")
    const elsewhere = document.createElement("button")
    document.body.append(elsewhere)
    const blurTargets: (EventTarget | null)[] = []
    host.addEventListener("blur", (event) => blurTargets.push(event.relatedTarget))
    act(() => { host.blur(); elsewhere.focus() })
    await waitFor(() => expect(view.container.querySelector(
      '[data-preview-field="primary.description"][data-preview-required]'
    )).not.toBeNull())
    expect(view.container.querySelector("[data-preview-inline-editor]")).toBeNull()
    expect(blurTargets).toEqual([null])
    elsewhere.remove()
    view.unmount()
  })

  it("keeps the emptied field's editor while the focus moves to its toolbar", blockProfile([]), async () => {
    const view = setup([emptied(bannerType, "description")])
    const { host, editor } = await begin(view, "primary.description")
    act(() => { editor.commands.insertContent("Fresh copy") })
    act(() => { editor.chain().selectAll().deleteSelection().run() })
    const toolbar = document.createElement("div")
    toolbar.setAttribute("data-preview-inline-toolbar", "")
    const button = document.createElement("button")
    toolbar.append(button)
    document.body.append(toolbar)
    fireEvent.blur(host, { relatedTarget: null })
    button.focus()
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(view.container.querySelector("[data-preview-inline-editor]")).toBe(host)
    expect(view.container.querySelector("[data-preview-required]")).toBeNull()
    toolbar.remove()
    view.unmount()
  })

  it("shows an image-only Rich text Body without a Required box", blockProfile([]), () => {
    const sample = createSampleBlock(articleType) as Block
    const body = JSON.stringify({ type: "doc", content: [
      { type: "image", attrs: { src: "https://example.com/image.png", alt: "Body image" } },
    ] })
    const block = { ...sample, id: "rich-text-1", primary: { ...(sample.primary as object), body } } as Block
    const view = setup([block])
    const slot = view.container.querySelector('[data-preview-field="primary.body"]')
    expect(slot).not.toBeNull()
    expect(slot!.querySelector('img[alt="Body image"]')).not.toBeNull()
    expect(slot?.hasAttribute("data-preview-required")).toBe(false)
    view.unmount()
  })

  it("keeps a Rich text Body slot, with no outline, while the heading is filled", blockProfile([]), () => {
    const view = setup([emptied(articleType, "body")])
    const slot = view.container.querySelector(
      '[data-preview-field="primary.body"]'
    )!
    expect(slot.hasAttribute("data-preview-required")).toBe(true)
    expect(slot.className).not.toContain("outline-(--editor-ring)")
    expect(slot.textContent).toContain("Required: Body")
  })

  it("keeps the Body slot of a new, empty Rich text block", blockProfile([]), () => {
    const block = { ...createDefaultBlock(articleType), id: "rich-text-1" } as Block
    const view = setup([block])
    const slot = view.container.querySelector(
      '[data-preview-field="primary.body"]'
    )!
    expect(slot).not.toBeNull()
    expect(slot.hasAttribute("data-preview-required")).toBe(true)
    expect(slot.textContent).toContain("Required: Body")
    expect(
      view.container.querySelector('[data-preview-field="primary.heading"]')
    ).toBeNull()
  })

  it.each([articleType, formType] as const)("keeps no slot for an empty title (the %s Heading)", blockProfile([]), (type) => {
    const view = setup([emptied(type, "heading")])
    expect(view.container.querySelector("section")).not.toBeNull()
    expect(view.container.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull()
    expect(
      view.container.querySelector('[data-preview-field="primary.heading"]')
    ).toBeNull()
    expect(view.container.querySelector("[data-preview-required]")).toBeNull()
  })
})

import * as fixtureKit from "@/components/block-kit"
import { BLOCK_COMPONENTS as fixtureRenderers } from "@/components/blocks/block-registry"
type ScreenFormBlock = Extract<Block, { type: typeof formType }>
function ScreenForm({ block, ctx }: { block: ScreenFormBlock; ctx: BlockRenderContext }) {
  return fixtureRenderers[formType](block, ctx)
}
function FixtureCardsView({ block, ctx }: { block: Block; ctx: BlockRenderContext }) {
  const cards = asFixtureCards(block)
  const fields = fixtureKit.bindBlockFields(fixtureCardsDef, cards)
  return <section>
    <fixtureKit.RichText fields={fields} fieldPath="primary.heading" ctx={ctx} />
    <fixtureKit.RichText fields={fields} fieldPath="primary.intro" ctx={ctx} />
    {cards.items.map((_, index) => <div key={index}>
      <fixtureKit.RichText fields={fields} fieldPath={`items[${index}].title`} ctx={ctx} />
      <fixtureKit.RichText fields={fields} fieldPath={`items[${index}].body`} ctx={ctx} />
    </div>)}
  </section>
}
Reflect.set(fixtureRenderers, "fixture-cards", (block: Block, ctx: BlockRenderContext) => <FixtureCardsView block={block} ctx={ctx} />)

function contactFixture(id = "hero-1", text = "First"): Block {
 const block = createSampleBlock(formType)
 return {...block, id, primary: {...block.primary, heading: titleDoc(text), submitLabel:"Agency"}}
}

describe("parts that open and close (native details)", () => {
  let stop: () => void
  beforeEach(() => { stop = playPartGroups() })
  afterEach(() => stop())
  function parts(id: string) {
    const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
    return fixtureAsBlock({ ...sample, id, items: ["One", "Two", "Three"].map((title) => ({ ...structuredClone(sample.items[0]!), title: titleDoc(title) })) })
  }
  const page = (native = true) => ({
    controlledInlineEnabled: true,
    renderPage: (blocks: Block[], context: BlockRenderContext) => blocks.map((block) => <div key={block.id} data-testid={block.id}>
      {context.previewBlock?.(block, (ctx) => <FixtureParts block={block} ctx={ctx} native={native} />)}
    </div>),
  })
  const drawn = (view: ReturnType<typeof setup>, id: string) =>
    [...view.getByTestId(id).querySelectorAll("details")].map((part) => part.open)

  it("only the selected block shows them open, and its closed texts take a keyboard entry", blockProfile([]), async () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "checkVisibility")
    Object.defineProperty(Element.prototype, "checkVisibility", {
      configurable: true, writable: true,
      value(this: Element) { return !this.closest("details:not([open])") || Boolean(this.closest("summary")) },
    })
    try {
      const view = setup([parts("a"), parts("b")], { ...page(), selectedBlockId: "a" })
      expect([drawn(view, "a"), drawn(view, "b")]).toEqual([[true, true, true], [true, false, false]])
      const entries = [...view.getByTestId("a").querySelectorAll<HTMLElement>("[data-preview-keyboard-entry]")]
        .map((entry) => entry.dataset.previewKeyboardEntry)
      expect(entries).toEqual([0, 1, 2].flatMap((index) => [`items.${index}.title`, `items.${index}.body`]))
      // A summary is presentation here: the tab order holds the editor's own controls.
      for (const summary of view.container.querySelectorAll("summary")) expect(summary.tabIndex).toBe(-1)
      view.baseProps.selectedBlockId = "b" as never
      view.rerender(<PageLivePreview {...view.baseProps} />)
      expect([drawn(view, "a"), drawn(view, "b")]).toEqual([[true, false, false], [true, true, true]])
      view.unmount()
    } finally {
      if (original) Object.defineProperty(Element.prototype, "checkVisibility", original)
      else Reflect.deleteProperty(Element.prototype, "checkVisibility")
    }
  })

  it("a text in a summary takes a space without closing the part, and the page saves and undoes what it does without parts", blockProfile([]), async () => {
    async function write(native: boolean) {
      const view = setup([parts("a")], { ...page(native), selectedBlockId: "a" })
      const { host, editor } = await begin(view, "items.1.title")
      const onSelectField = vi.mocked(view.baseProps.onSelectField).mockClear()
      act(() => { editor.chain().focus("end").insertContent(" ").run() })
      const summary = host.closest("summary")
      expect(Boolean(summary)).toBe(native)
      if (summary) {
        // On the release of the key, the browser clicks the summary around the editor.
        fireEvent.click(summary, { detail: 0 })
        // A click that places the caret.
        fireEvent.click(host, { detail: 1 })
        expect(drawn(view, "a")).toEqual([true, true, true])
      }
      expect(onSelectField).not.toHaveBeenCalled()
      expect(view.getByRole("textbox")).toBe(host)
      act(() => { editor.commands.insertContent("more") })
      const written = structuredClone(view.baseProps.blocks)
      act(() => { editor.commands.undo() })
      const undone = structuredClone(view.baseProps.blocks)
      const commits = view.onCommit.mock.calls.map(([commit]) => [commit.fieldPath, commit.value])
      view.unmount()
      return { written, undone, commits }
    }
    const sample = await write(false)
    const result = await write(true)
    const values = (blocks: Block[]) => blocks.map((block) => asFixtureCards(block).items.map(({ title }) => title))
    expect(values(result.written)[0]![1]).toContain("Two more")
    expect(result.commits).toEqual(sample.commits)
    expect([values(result.written), values(result.undone)]).toEqual([values(sample.written), values(sample.undone)])
    expect(Object.keys(result.written[0]!).sort()).toEqual(Object.keys(parts("a")).sort())
  })
})
