import { blockProfile } from "@/test-utils/block-profile"
import { useRef, useState } from "react"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { beforeAll, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import type { FieldGenerate } from "../fields/field-editor"
import { BlockBuilder } from "../block-builder"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { HeadingInput } from "./components/heading-input"
import { focusPageHeading } from "./lib/page-heading-focus"
import { markdownToPmJson } from "@/lib/import/markdown-to-pmjson"
import { readPageHeading } from "@/convex/lib/contentTypes/pageHeading"
import { contentTypeDefs } from "@/convex/lib/contentTypes"
import { createSampleBlock } from "@/lib/blocks/sample"
import { PageLivePreviewCanvas } from "../page-live-preview-canvas"
import { SettingsPanel } from "./components/settings-panel"
import type { Page } from "./lib/types"
import { DefaultBlockBodyContent } from "@/components/blocks/_shared/default-block-body"
import { validateStrict } from "@/convex/lib/richtext/strict"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"
import { getFunctionName } from "convex/server"
import {
  applyPageHeadingCommit,
  capturePageHeading,
} from "../preview-inline-session"
import {
  createLiveFrameController,
  type LiveFrameBridge,
  type LiveFrameCallbacks,
  type LiveFrameInput,
} from "../live-preview-frame-bridge"
import type { PreviewFieldSelection, PreviewInlineActivationResult, PreviewInlineEditCommit } from "../visual-editing-types"

const catalogData = { installedTypes: INSTALLED_BLOCK_TYPES }
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQuery_experimental: ({ query }: { query: Parameters<typeof getFunctionName>[0] }) => ({ status: "success", data: getFunctionName(query) === "cms/blocks:getPresentationCatalog" ? catalogData : [] }),
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => async () => true,
  usePrompt: () => async () => null,
}))

const doc = (text: string, strike = false) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: text
          ? [
              {
                type: "text",
                text,
                ...(strike ? { marks: [{ type: "strike" }] } : {}),
              },
            ]
          : [],
      },
    ],
  })
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [],
  })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  })
})
function editorFor(host: HTMLElement): Editor {
  return (host as HTMLElement & { editor: Editor }).editor
}

describe("page Heading title contract", () => {
  it.each(["en", "fr"] as const)("%s Heading reuses the title toolbar, typing and rich paste", async (locale) => {
    const label = locale === "en" ? "Heading" : "Titre principal"
    const changed = vi.fn()
    function Harness() {
      const [value, setValue] = useState(doc("Heading"))
      return (
        <HeadingInput
          value={value}
          label={label}
          locale={locale}
          onChange={(next) => {
            changed(next)
            setValue(next)
          }}
        />
      )
    }
    render(<Harness />, { locale })
    const host = await screen.findByRole("textbox", { name: label })
    expect(screen.queryByRole("button", { name: locale === "en" ? /^Link\b/ : /^Lien\b/ })).not.toBeInTheDocument()
    const editor = editorFor(host)
    act(() =>
      editor.commands.setTextSelection({
        from: 1,
        to: editor.state.doc.content.size - 1,
      })
    )
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? /^Strikethrough\b/ : /^Barré(?:\s|$)/ }))
    expect(editor.isActive("strike")).toBe(true)
    act(() =>
      editor.commands.setTextSelection(4)
    )
    act(() => editor.view.dispatch(editor.state.tr.insertText("X")))
    expect(host.querySelector("s")?.textContent).toBe("HeaXding")
    expect(changed.mock.lastCall?.[0]).toContain('"strike"')
    act(() => editor.commands.selectAll())
    fireEvent.paste(host, {
      clipboardData: {
        getData: (kind: string) =>
          kind === "text/html"
            ? '<p>Fresh <s>bread</s> daily <a href="https://example.com">words</a></p><p><em>next</em></p>'
            : "Fresh bread daily words\nnext",
      },
    })
    await waitFor(() => expect(editor.getText()).toBe("Fresh bread daily words next"))
    const value = changed.mock.lastCall?.[0] as string
    expect(host.querySelector("s")?.textContent).toBe("bread")
    expect(value).toContain('"strike"')
    expect(value).toContain('"italic"')
    expect(value).not.toMatch(/"link"|"hardBreak"/)
    fireEvent.keyDown(host, { key: "Enter" })
    fireEvent.keyDown(host, { key: "Enter", shiftKey: true })
    expect(editor.getJSON().content).toHaveLength(1)
    expect(host).toHaveAttribute("aria-multiline", "false")
    act(() => editor.commands.selectAll())
    fireEvent.paste(host, { clipboardData: {
      getData: (kind: string) => kind === "text/plain" ? "Plain\ntext" : "",
    } })
    await waitFor(() => expect(editor.getText()).toBe("Plain text"))
    expect(host.querySelector("s, strong, a")).toBeNull()
  })
  it("extracts the first parsed top-level H1 with emphasis, ignoring fenced and nested headings", () => {
    const imported = markdownToPmJson(
      "```md\n# Code\n```\n\n> # Quoted\n\n# **Real** ~~Heading~~\n\nBody\n\n# Later",
      "filename"
    )
    expect(imported.title).toBe("Real Heading")
    expect(imported.heading).toContain('"bold"')
    expect(imported.heading).toContain('"strike"')
    const body = JSON.parse(imported.body)
    expect(body.content[0].type).toBe("codeBlock")
    expect(body.content[0].content[0].text).toContain("# Code")
    expect(body.content[1].type).toBe("blockquote")
    expect(imported.body).toContain("Later")
    expect(markdownToPmJson("Body", "Filename").title).toBe("Filename")
  })
  it.each([
    ["en", 1440], ["fr", 1440],
    ["en", 390], ["fr", 390],
  ] as const)(
    "%s %ipx preview Heading click edits the heading in place and leaves the form unfocused",
    blockProfile(["hero"]),
    async (locale, width) => {
      // Owner rule (11-21): a click in the preview edits right there.
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width })
      const block = createSampleBlock("hero")
      const heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [
        { type: "text", text: "Page " },
        { type: "text", text: "Heading", marks: [{ type: "bold" }] },
      ] }] })
      const selected = vi.fn((target: PreviewFieldSelection, result?: PreviewInlineActivationResult) => {
        if (result?.status !== "activated") focusPageHeading(target)
      })
      const selectedBlock = vi.fn()
      function Harness() {
        const [value, setValue] = useState(heading)
        return <>
          <HeadingInput value={value} label="Form Heading" locale={locale} onChange={setValue} />
          <PageLivePreviewCanvas
            title="Page Heading" heading={value} blocks={[block]}
            locale={locale} defaultLocale="en" selectedBlockId={null} controlledInlineEnabled
            onSelectBlock={selectedBlock} onSelectField={selected}
            onInlineEditCommit={() => {}}
          />
        </>
      }
      render(<Harness />, { locale })
      const form = await screen.findByRole("textbox", { name: "Form Heading" })
      const headline = screen.getByRole("heading", { level: 1, name: "Page Heading" })
      expect(headline).toHaveAttribute("data-preview-field", "page.heading")
      // jsdom has no layout; ProseMirror's hit test needs this seam.
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
      try {
      fireEvent.click(headline.querySelector("strong")!, { detail: 1, clientX: 12, clientY: 12 })
      expect(selected).toHaveBeenCalledWith(
        expect.objectContaining({ blockId: "page", fieldPath: "page.heading" }),
        { status: "activated" }
      )
      const preview = (locale === "fr" ? fr : en).editor.livePreview
      const name = preview.inlineEdit.replace("{label}", preview.pageHeading)
      const inPlace = await screen.findByRole("textbox", { name })
      expect(inPlace).not.toBe(form)
      expect(inPlace.closest("[data-preview-field='page.heading']")).not.toBeNull()
      expect(form).not.toHaveFocus()
      expect(selectedBlock).not.toHaveBeenCalled()
      } finally {
        Reflect.deleteProperty(document, "elementFromPoint")
      }
    }
  )
  it.each(["en", "fr"] as const)(
    "%s preview Heading session ended by Escape without typing changes nothing and arms no leave prompt",
    blockProfile(["hero"]),
    async (locale) => {
      // F2 (owner run, 2026-11-26): click a word, press Escape, leave.
      const block = createSampleBlock("hero")
      const heading = doc("Page Heading")
      const commit = vi.fn(() => true)
      const formChange = vi.fn()
      render(<>
        <HeadingInput value={heading} label="Form Heading" locale={locale} onChange={formChange} />
        <PageLivePreviewCanvas
          title="Page Heading" heading={heading} blocks={[block]}
          locale={locale} defaultLocale="en" selectedBlockId={null} controlledInlineEnabled
          onSelectBlock={() => {}} onSelectField={() => {}}
          onInlineEditCommit={commit}
        />
      </>, { locale })
      const headline = screen.getByRole("heading", { level: 1, name: "Page Heading" })
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
      try {
        fireEvent.click(headline.querySelector("[data-preview-field='page.heading']") ?? headline, { detail: 1, clientX: 12, clientY: 12 })
        const preview = (locale === "fr" ? fr : en).editor.livePreview
        const name = preview.inlineEdit.replace("{label}", preview.pageHeading)
        const inPlace = await screen.findByRole("textbox", { name })
        fireEvent.keyDown(inPlace, { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("textbox", { name })).toBeNull())
      } finally {
        Reflect.deleteProperty(document, "elementFromPoint")
      }
      expect(commit).not.toHaveBeenCalled()
      expect(formChange).not.toHaveBeenCalled()
      const leaving = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(leaving)
      expect(leaving.defaultPrevented).toBe(false)
    }
  )
  it.each(["en", "fr"] as const)(
    "%s fallback: a refused preview Heading focuses the form at the clicked word",
    async (locale) => {
      const value = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [
        { type: "text", text: "Page " },
        { type: "text", text: "Heading", marks: [{ type: "bold" }] },
      ] }] })
      render(<HeadingInput value={value} label="Form Heading" locale={locale} onChange={() => {}} />, { locale })
      const host = await screen.findByRole("textbox", { name: "Form Heading" })
      act(() => focusPageHeading({ blockId: "page", fieldPath: "page.heading", textOffset: 8 }))
      expect(host).toHaveFocus()
      expect(editorFor(host).state.selection.from).toBe(8)
    }
  )
  it("uses TipTap editable state for a dynamic Heading lock and preserves invalid description", async () => {
    const changed = vi.fn()
    const { rerender } = render(<HeadingInput value={doc("Heading")} label="Heading" disabled invalid describedBy="heading-error" onChange={changed} />)
    const host = await screen.findByRole("textbox", { name: "Heading", hidden: true })
    expect(editorFor(host).isEditable).toBe(false)
    expect(host).toHaveAttribute("contenteditable", "false")
    expect(host).toHaveAttribute("aria-invalid", "true")
    expect(host).toHaveAttribute("aria-describedby", "heading-error")
    rerender(<HeadingInput value={doc("Heading")} label="Heading" onChange={changed} />)
    await waitFor(() => expect(editorFor(host).isEditable).toBe(true))
    expect(host).not.toHaveAttribute("aria-describedby")
    expect(changed).not.toHaveBeenCalled()
    rerender(<HeadingInput value={doc("Heading")} label="Heading" disabled onChange={changed} />)
    await waitFor(() => expect(editorFor(host).isEditable).toBe(false))
  })
  it("authenticates the page sentinel in the frame bridge and refuses a stale baseline", () => {
    const input: LiveFrameInput = {
      sessionId: "session",
      pageId: "id",
      locale: "en",
      pageType: "page",
      defaultLocale: "en",
      languageVersion: 1,
      buildId: "build",
      title: "Before",
      heading: doc("Before"),
      blocks: [],
      selectedBlockId: null,
      inlineEditingEnabled: true,
      mode: "light",
    }
    let frame!: LiveFrameCallbacks
    let pageHeading = input.heading
    const commit = vi.fn((value: PreviewInlineEditCommit) => {
      const next = applyPageHeadingCommit(pageHeading, "en", value, 0)
      if (next === null) return false
      pageHeading = next
      return true
    })
    const controller = createLiveFrameController(input, {
      selectBlock() {},
      selectField() {},
      commit,
      change() {},
      conflict() {},
      save() {},
      unavailable() {},
      context() {},
    })
    const bridge: LiveFrameBridge = {
      ...input,
      generation: "generation",
      connect(_input, callbacks) {
        frame = callbacks
        return true
      },
      replaceInput() {
        return true
      },
      disconnect() {},
      capture() {
        return null
      },
      acceptCapture() {},
      isComposing() {
        return false
      },
      hasActiveSession() {
        return false
      },
    }
    expect(controller.connect(bridge)).toBe(true)
    const target = {
      ...capturePageHeading(input.heading, "en", 0)!,
      frameBinding: {
        sessionId: input.sessionId,
        pageId: input.pageId,
        generation: bridge.generation,
        buildId: input.buildId,
        languageVersion: 1,
      },
    }
    frame.change(target)
    expect(frame.commit({ ...target, value: doc("After", true) })).toBe(true)
    expect(readPageHeading({ heading: pageHeading })).toBe("After")
    expect(frame.commit({ ...target, value: doc("Stale") })).toBe(false)
    expect(commit).toHaveBeenCalledTimes(1)
  })
})

describe("fast input into the preview Heading (F3)", () => {
  it.each(["en", "fr"] as const)(
    "%s a typing burst and a paste survive late parent echoes without a conflict",
    blockProfile(["hero"]),
    async (locale) => {
      // Parent renders and frame deliveries lag the island: an echo of an older
      // accepted Heading must not count as an outside change (unit 93 smoke).
      let parent: LiveFrameInput = {
        sessionId: "fast", pageId: "page", buildId: "build", pageType: "page",
        locale, defaultLocale: "en", languageVersion: 1, title: "Page Heading",
        heading: doc("Page Heading"), blocks: [createSampleBlock("hero")],
        contentEpoch: 0, selectedBlockId: null, inlineEditingEnabled: true, mode: "light",
      }
      const conflict = vi.fn()
      const controller = createLiveFrameController(parent, {
        selectBlock() {}, selectField() {}, change() {}, conflict, save() {}, unavailable() {}, context() {},
        commit(commit) {
          const next = applyPageHeadingCommit(parent.heading, locale, commit, 0)
          if (next === null) return false
          parent = { ...parent, heading: next }
          return true
        },
      })
      let child!: LiveFrameCallbacks
      const deliveries: LiveFrameInput[] = []
      const bridge: LiveFrameBridge = {
        ...parent, generation: "frame",
        connect(_input, callbacks) { child = callbacks; return true },
        replaceInput(input) { deliveries.push(input); return true },
        disconnect() {}, capture: () => null, acceptCapture() {},
        isComposing: () => false, hasActiveSession: () => false,
      }
      expect(controller.connect(bridge)).toBe(true)
      const bind = (commit: PreviewInlineEditCommit) => ({ ...commit, frameBinding: {
        sessionId: "fast", pageId: "page", generation: "frame", buildId: "build", languageVersion: 1,
      } })
      const canvas = (input: LiveFrameInput) => (
        <PageLivePreviewCanvas
          title={input.title} heading={input.heading} blocks={input.blocks}
          inlineEditEcho={input.inlineEditEcho} locale={locale} defaultLocale="en"
          selectedBlockId={null} controlledInlineEnabled
          onSelectBlock={() => {}} onSelectField={() => {}}
          onInlineEditCommit={(commit) => child.commit(bind(commit))}
          onActiveEditChange={(commit) => child.change(commit ? bind(commit) : null)}
          onActiveEditConflict={conflict}
        />
      )
      const view = render(canvas(parent), { locale })
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
      try {
        fireEvent.click(screen.getByRole("heading", { level: 1, name: "Page Heading" }), { detail: 1, clientX: 12, clientY: 12 })
        const preview = (locale === "fr" ? fr : en).editor.livePreview
        const host = await screen.findByRole("textbox", { name: preview.inlineEdit.replace("{label}", preview.pageHeading) })
        const editor = editorFor(host)
        act(() => editor.commands.setTextSelection(editor.state.doc.content.size - 1))
        // No awaits: every parent render pushes, no frame delivery renders yet.
        for (const char of " in Alg") {
          act(() => editor.commands.insertContent(char))
          expect(controller.replaceInput(parent)).toBe(true)
        }
        fireEvent.paste(host, { clipboardData: {
          getData: (kind: string) => (kind === "text/plain" ? "eria" : ""),
        } })
        expect(controller.replaceInput(parent)).toBe(true)
        for (const input of deliveries) act(() => view.rerender(canvas(input)))
        act(() => editor.commands.insertContent("!"))
        expect(conflict).not.toHaveBeenCalled()
        expect(editor.getText()).toBe("Page Heading in Algeria!")
        expect(readPageHeading({ heading: parent.heading })).toBe("Page Heading in Algeria!")
        // A real outside change carries no receipt and still conflicts.
        const outside = { ...parent, heading: doc("Page Heading") }
        expect(controller.replaceInput(outside)).toBe(true)
        act(() => view.rerender(canvas(deliveries.at(-1)!)))
        expect(conflict).toHaveBeenCalled()
      } finally {
        Reflect.deleteProperty(document, "elementFromPoint")
      }
    }
  )
})

describe("opener controls", () => {
  it.each(["en", "fr"] as const)(
    "shows the refused action beside its control in %s",
    blockProfile(["hero", "rich-text"]),
    (locale) => {
      const messages = (locale === "en" ? en : fr).editor.blockBuilder
      const opener = createSampleBlock("hero")
      const body = createSampleBlock("rich-text")
      const onChange = vi.fn()
      const view = render(
        <BlockBuilder
          pageType="page"
          blocks={[opener, body]}
          currentLocale={locale}
          pickerOpen
          onPickerOpenChange={() => {}}
          onChange={onChange}
        />,
        { locale }
      )
      const button = screen.getByRole("button", {
        name:
          locale === "en"
            ? "Add example — Hero"
            : "Ajouter l’exemple — Bannière",
      })
      // Refused in advance: aria-disabled, with the reason under it.
      expect(button).toHaveAttribute("aria-disabled", "true")
      const reason = document.getElementById(button.getAttribute("aria-describedby")!)!
      expect(reason).toHaveTextContent(messages.openerDuplicate)
      expect(button.parentElement).toContainElement(reason)
      fireEvent.click(button)
      expect(onChange).not.toHaveBeenCalled()
      view.rerender(
        <BlockBuilder
          pageType="page"
          blocks={[opener, body]}
          currentLocale={locale}
          pickerOpen={false}
          onPickerOpenChange={() => {}}
          onChange={onChange}
        />
      )
      const move = screen.getByRole("button", {
        name:
          locale === "en"
            ? "Move Hero 1 down"
            : "Descendre Bannière 1",
      })
      fireEvent.click(move)
      expect(onChange).not.toHaveBeenCalled()
      expect(screen.getByRole("status")).toHaveTextContent(
        messages.openerPinned.replace(
          "{action}",
          move.getAttribute("aria-label")!
        )
      )
      expect(move.parentElement).toContainElement(screen.getByRole("status"))
    }
  )
  it(
    "prepends an opener and does not offer it on a type without a page Heading",
    blockProfile(["hero", "rich-text"]),
    () => {
      const body = createSampleBlock("rich-text")
      const onChange = vi.fn()
      const view = render(
        <BlockBuilder
          pageType="page"
          blocks={[body]}
          currentLocale="en"
          pickerOpen
          onPickerOpenChange={() => {}}
          onChange={onChange}
        />
      )
      fireEvent.click(
        screen.getByRole("button", { name: "Add example — Hero" })
      )
      expect(onChange.mock.lastCall?.[0]).toMatchObject([
        { type: "hero" },
        { id: body.id },
      ])
      // Page stands in for a type whose blocks own the Heading.
      const capabilities = contentTypeDefs.page.capabilities as { pageHeading: boolean }
      capabilities.pageHeading = false
      try {
        view.rerender(
          <BlockBuilder
            pageType="page"
            blocks={[body]}
            currentLocale="en"
            pickerOpen
            onPickerOpenChange={() => {}}
            onChange={onChange}
            key="no-heading"
          />
        )
        expect(
          screen.queryByRole("button", { name: "Add example — Hero" })
        ).not.toBeInTheDocument()
      } finally {
        capabilities.pageHeading = true
      }
    }
  )
})


it(
  "refuses a late AI opener if another opener was added while it was pending",
  blockProfile(["hero", "rich-text"]),
  async () => {
    let finish!: (block: ReturnType<typeof createSampleBlock>) => void
    const generate: FieldGenerate = {
      run: vi.fn(),
      runRefine: vi.fn(),
      runBlock: vi.fn(
        () =>
          new Promise<ReturnType<typeof createSampleBlock>>((resolve) => {
            finish = resolve
          })
      ),
    }
    const body = createSampleBlock("rich-text")
    const onChange = vi.fn()
    const props = {
      currentLocale: "en",
      pickerOpen: true,
      onPickerOpenChange() {},
      onChange,
      generate,
    }
    const view = render(<BlockBuilder {...props} blocks={[body]} />)
    fireEvent.click(
      screen.getByRole("button", { name: "Starter — Hero" })
    )
    view.rerender(
      <BlockBuilder
        {...props}
        blocks={[createSampleBlock("hero"), body]}
      />
    )
    await act(async () => finish(createSampleBlock("hero")))
    // The insert-time check still refuses; the reason now shows under the
    // control (linked by aria-describedby) instead of a status message.
    expect(onChange).not.toHaveBeenCalled()
    const starter = screen.getByRole("button", { name: "Starter — Hero" })
    expect(starter).toHaveAttribute("aria-disabled", "true")
    expect(document.getElementById(starter.getAttribute("aria-describedby")!)).toHaveTextContent(
      "This page already has an opening section."
    )
  }
)

// A Heading with every mark the title contract keeps (owner run, 2026-11-26).
const MARKS = ["bold", "italic", "strike", "subscript", "superscript"] as const
const markedHeading = () =>
  JSON.stringify({
    type: "doc",
    content: [{
      type: "heading",
      attrs: { level: 2 },
      content: [
        ...MARKS.map((mark) => ({ type: "text", text: `${mark} `, marks: [{ type: mark }] })),
        { type: "text", text: "end" },
      ],
    }],
  })
const markTypes = (heading: string) =>
  new Set(
    (JSON.parse(heading).content[0].content as Array<{ marks?: Array<{ type: string }> }>)
      .flatMap((node) => node.marks ?? [])
      .map((mark) => mark.type)
  )
const isStoredHeading = (heading: string) =>
  validateStrict(resolveFieldContract("title"), heading).ok
function typeAtEnd(editor: Editor, text: string) {
  act(() => editor.commands.setTextSelection(editor.state.doc.content.size - 1))
  act(() => editor.view.dispatch(editor.state.tr.insertText(text)))
}

describe("every Heading control keeps its marks (R1)", () => {
  const settingsPage = {
    _id: "page-1", _creationTime: 1, slug: "about", localizedSlugs: {},
    pageType: "page", status: "draft", createdAt: 100, updatedAt: 100,
    content: {}, createdBy: "owner-1",
  } as unknown as Page
  function Controls({ control, locale, onHeading }: {
    control: "header" | "settings"
    locale: "en" | "fr"
    onHeading(value: string): void
  }) {
    const [heading, setHeading] = useState(markedHeading)
    const change = (value: string) => {
      onHeading(value)
      setHeading(value)
    }
    return control === "header" ? (
      <HeadingInput value={heading} label="Header Heading" locale={locale} onChange={change} />
    ) : (
      <SettingsPanel
        page={settingsPage} currentLocale={locale} defaultLocale="en"
        title={readPageHeading({ heading })} heading={heading} onHeadingChange={change}
        slug="about" slugLinked
        pageType="page" parentId="" parentOptions={[]}
        fieldSourceTitle="" fieldTranslate={undefined} fieldGenerate={undefined}
        onTitleChange={() => { throw new Error("plain title writer") }}
        onSlugChange={() => {}} onParentIdChange={() => {}}
      />
    )
  }
  it.each([
    ["header", "en"], ["header", "fr"], ["settings", "en"], ["settings", "fr"],
  ] as const)("%s Heading field in %s keeps every mark after one typed character", async (control, locale) => {
    const written = vi.fn()
    render(<Controls control={control} locale={locale} onHeading={written} />, { locale })
    const name = control === "header"
      ? "Header Heading"
      : `${(locale === "fr" ? fr : en).editor.settings.title} (${locale.toUpperCase()})`
    const host = await screen.findByRole("textbox", { name })
    if (control === "settings") expect(host).toHaveAttribute("id", "settings-title")
    typeAtEnd(editorFor(host), "X")
    const value = written.mock.lastCall?.[0] as string
    expect(readPageHeading({ heading: value })).toBe(`${MARKS.map((mark) => `${mark} `).join("")}endX`)
    expect([...markTypes(value)].sort()).toEqual([...MARKS].sort())
    expect(isStoredHeading(value)).toBe(true)
  })
})

describe("the Settings Heading translates through the rich path (R1)", () => {
  it.each(["en", "fr"] as const)("%s Translate keeps the source Heading's marks", async (locale) => {
    const translated = markedHeading().replace('"end"', '"fin"')
    const run = vi.fn(async (_text: string, kind: string) => (kind === "richText" ? translated : "plain"))
    const written = vi.fn()
    render(
      <SettingsPanel
        page={{ _id: "p", pageType: "page", status: "draft", createdAt: 1, updatedAt: 1, content: {} } as unknown as Page}
        currentLocale={locale === "en" ? "fr" : "en"} defaultLocale="en"
        title="" heading={doc("")} onHeadingChange={written} fieldSourceHeading={markedHeading()}
        slug="" slugLinked
        pageType="page" parentId="" parentOptions={[]}
        fieldSourceTitle={plainMarked}
        fieldTranslate={{ sourceLocale: "en", supportsPlainText: true, supportsRichText: true, run }}
        fieldGenerate={undefined}
        onTitleChange={() => { throw new Error("plain title writer") }}
        onSlugChange={() => {}} onParentIdChange={() => {}}
      />,
      { locale }
    )
    fireEvent.click(screen.getByRole("button", { name: (locale === "fr" ? fr : en).editor.fields.translate }))
    await waitFor(() => expect(written).toHaveBeenCalledWith(translated))
    expect(run).toHaveBeenCalledWith(markedHeading(), "richText", undefined)
  })
})

/** The editor's form and preview over one parent Heading, as the page editor holds it. */
function FormAndPreview({ locale, blocks, delegated = false }: {
  locale: "en" | "fr"
  blocks: Block[]
  delegated?: boolean
}) {
  const [heading, setHeading] = useState(markedHeading)
  const latest = useRef(heading)
  const write = (value: string) => {
    latest.current = value
    setHeading(value)
  }
  return (
    <>
      <HeadingInput value={heading} label="Form Heading" locale={locale} onChange={write} />
      <output data-testid="stored">{heading}</output>
      <PageLivePreviewCanvas
        title={readPageHeading({ heading })} heading={heading} blocks={blocks}
        locale={locale} defaultLocale="en" selectedBlockId={null} controlledInlineEnabled
        onSelectBlock={() => {}} onSelectField={() => {}}
        onInlineEditCommit={(commit) => {
          const next = applyPageHeadingCommit(latest.current, locale, commit, 0)
          if (next === null) return false
          write(next)
          return true
        }}
        {...(delegated
          ? {
              renderPage: (pageBlocks: Block[], ctx: Parameters<typeof DefaultBlockBodyContent>[0]["ctx"]) => (
                <DefaultBlockBodyContent content={{ heading, blocks: pageBlocks } as never} blocks={pageBlocks} ctx={ctx} />
              ),
            }
          : {})}
      />
    </>
  )
}
async function openPreviewHeading(locale: "en" | "fr", text: string) {
  const h1 = screen.getAllByRole("heading", { level: 1 }).find((node) => node.textContent === text)
  if (!h1) throw new Error(`no h1 reads "${text}"`)
  fireEvent.click(h1, { detail: 1, clientX: 12, clientY: 12 })
  const preview = (locale === "fr" ? fr : en).editor.livePreview
  return editorFor(await screen.findByRole("textbox", {
    name: preview.inlineEdit.replace("{label}", preview.pageHeading),
  }))
}
const stored = () => screen.getByTestId("stored").textContent ?? ""
const plainMarked = `${MARKS.map((mark) => `${mark} `).join("")}end`

describe("a form edit then a preview edit share one Heading (R2)", () => {
  it.each(["en", "fr"] as const)(
    "%s form edit, preview click, typing and undo, without Save",
    blockProfile(["hero"]),
    async (locale) => {
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
      try {
        render(<FormAndPreview locale={locale} blocks={[createSampleBlock("hero")]} />, { locale })
        typeAtEnd(editorFor(await screen.findByRole("textbox", { name: "Form Heading" })), "X")
        expect(isStoredHeading(stored())).toBe(true)
        const preview = await openPreviewHeading(locale, `${plainMarked}X`)
        typeAtEnd(preview, "!")
        await waitFor(() => expect(readPageHeading({ heading: stored() })).toBe(`${plainMarked}X!`))
        act(() => { preview.commands.undo() })
        await waitFor(() => expect(readPageHeading({ heading: stored() })).toBe(`${plainMarked}X`))
        expect([...markTypes(stored())].sort()).toEqual([...MARKS].sort())
      } finally {
        Reflect.deleteProperty(document, "elementFromPoint")
      }
    }
  )
})

describe("a Heading without an opener edits in place (R3)", () => {
  it.each([
    ["en", "rich text only", false], ["fr", "rich text only", false],
    ["en", "no blocks", false], ["fr", "no blocks", false],
    ["en", "rich text only", true], ["fr", "no blocks", true],
  ] as const)(
    "%s page with %s (public renderer: %s) starts an in-place session",
    blockProfile(["rich-text"]),
    async (locale, body, delegated) => {
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => null })
      try {
        const blocks = body === "no blocks" ? [] : [createSampleBlock("rich-text")]
        render(<FormAndPreview locale={locale} blocks={blocks} delegated={delegated} />, { locale })
        expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
        const preview = await openPreviewHeading(locale, plainMarked)
        typeAtEnd(preview, "!")
        await waitFor(() => expect(readPageHeading({ heading: stored() })).toBe(`${plainMarked}!`))
      } finally {
        Reflect.deleteProperty(document, "elementFromPoint")
      }
    }
  )
})
