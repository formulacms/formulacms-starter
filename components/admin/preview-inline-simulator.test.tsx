import { act } from "react"
import type { Editor } from "@tiptap/core"
import { renderToStaticMarkup } from "react-dom/server"
import { renderStaticRichTextDocument } from "@/lib/rich-text/static-render"
import { fireEvent, render, waitFor } from "@testing-library/react"
import { afterAll, beforeAll, expect, test, vi } from "vitest"
import { BASIC_PARAGRAPH_GAP } from "@/lib/rich-text/basic-text-paste"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { validateStrict } from "@/convex/lib/richtext/strict"
import {
  PreviewInlineEditor,
  type PreviewInlineController,
} from "./preview-inline-editor"
const rangeRects = {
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
  for (const [key, descriptor] of Object.entries(rangeRects)) {
    if (descriptor) Object.defineProperty(Range.prototype, key, descriptor)
    else Reflect.deleteProperty(Range.prototype, key)
  }
})
const pm = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
})
test.each([
  ["title", false, "true"],
  ["inline", false, "true"], // Inline permits hardBreak; it is not one line.
  ["basic", false, "true"],
  ["full", false, "true"],
  ["inline", true, "false"], // Explicit plain-line fields still forbid breaks.
] as const)("%s preview (plain line: %s) announces aria-multiline=%s on mount and rerender", (contract, plainText, multiline) => {
  const props = {
    value: plainText ? "Content" : pm, contract, plainText,
    fieldPath: "primary.content", label: "Content",
    onChange: vi.fn(), onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn(),
  }
  const view = render(<PreviewInlineEditor {...props} />)
  expect(view.getByRole("textbox", { name: "Content" })).toHaveAttribute("aria-multiline", multiline)
  view.rerender(<PreviewInlineEditor {...props} label="Updated content" />)
  expect(view.getByRole("textbox", { name: "Updated content" })).toHaveAttribute("aria-multiline", multiline)
  view.unmount()
})

test.each(["inline", "title", "basic", "full"] as const)(
  "%s preview injects the ProseMirror whitespace base rules",
  (contract) => {
    // Another editor's stylesheet must not hide a disabled injection option.
    document.querySelector("style[data-tiptap-style]")?.remove()
    const view = render(<PreviewInlineEditor
      value={pm} contract={contract} fieldPath="primary.content" label="Content"
      onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
    />)
    const editable = view.container.querySelector<HTMLElement>("[contenteditable]")!
    expect(editable).toHaveClass("ProseMirror")
    expect(editable.ownerDocument.querySelector("style[data-tiptap-style]")?.textContent)
      .toMatch(/\.ProseMirror\s*\{[^}]*white-space:\s*pre-wrap/)
  }
)

test.each(["inline", "title", "basic", "full"] as const)(
  "%s preview commits ordinary spaces and intentional NBSP unchanged after an edit",
  (contract) => {
    for (const text of ["Two  ordinary spaces ", "Intentional\u00a0space  here "]) {
      const value = JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      })
      const change = vi.fn()
      const commit = vi.fn()
      let flush: (() => void) | null = null
      const props = {
        value, contract, fieldPath: "primary.content", label: "Content",
        onChange: change, onCancel: vi.fn(), onCommit: commit, onCompositionChange: vi.fn(),
        onFlushHandleChange: (next: (() => void) | null) => { flush = next },
      }
      const view = render(<PreviewInlineEditor {...props} />)
      const editable = view.container.querySelector<HTMLElement>("[contenteditable]")!
      const editor = (editable as HTMLElement & { editor: Editor }).editor
      act(() => editor.view.dispatch(editor.state.tr.insertText("X", 1)))
      act(() => flush?.())
      const saved = change.mock.calls.at(-1)![0] as string
      const expected = `X${text}`
      expect(JSON.parse(saved).content[0].content[0].text).toBe(expected)
      expect(saved.match(/\u00a0/g)?.length ?? 0).toBe(text.match(/\u00a0/g)?.length ?? 0)
      fireEvent.blur(editable, { relatedTarget: document.createElement("button") })
      expect(commit).toHaveBeenCalledOnce()
      view.unmount()

      const reopened = render(<PreviewInlineEditor {...props} value={saved} />)
      expect(reopened.container.querySelector("[contenteditable]")?.textContent).toBe(expected)
      reopened.unmount()
    }
  }
)

// A Rich text body (full) draws no box (A2 owner order 2026-12-01, 9h).
test.each(["title", "basic"] as const)(
  "%s preview keeps the editing outline on mount and label rerender",
  async (contract) => {
    const props = {
      value: pm,
      contract,
      fieldPath: "primary.content",
      label: "Content",
      onChange: vi.fn(),
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      onCompositionChange: vi.fn(),
    }
    const { container, rerender } = render(<PreviewInlineEditor {...props} />)
    await waitFor(() =>
      expect(container.querySelector("[contenteditable]")).not.toBeNull()
    )
    const editable = container.querySelector("[contenteditable]")!
    expect(editable).toHaveClass("outline-ring", "outline-1")
    expect(editable).not.toHaveClass("outline-none")

    rerender(<PreviewInlineEditor {...props} label="Updated content" />)
    expect(container.querySelector("[contenteditable]")).toBe(editable)
    expect(editable).toHaveAttribute("aria-label", "Updated content")
    expect(editable).toHaveClass("outline-ring", "outline-1")
    expect(editable).not.toHaveClass("outline-none")
  }
)
test("plain simulator labels keep JSON, HTML and Markdown literal and refuse formatting", async () => {
  let controller: PreviewInlineController | null = null
  const literals = [
    '{"type":"doc","content":[]}',
    "<b>Literal</b>",
    "**Literal**",
  ]
  const { container } = render(
    <PreviewInlineEditor
      value={literals[0]}
      contract="inline"
      fieldPath="primary.eyebrow"
      label="Label"
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onCommit={vi.fn()}
      onCompositionChange={vi.fn()}
      simulator={{
        plain: true,
        onController: (next) => {
          controller = next
        },
      }}
    />
  )
  await waitFor(() => expect(controller).not.toBeNull())
  for (const literal of literals) {
    act(() => {
      controller!.replay(literal)
    })
    expect(controller!.flush().value).toBe(literal)
    expect(container.querySelector("[contenteditable]")).toHaveTextContent(
      literal
    )
    expect(container.querySelector("b,strong")).toBeNull()
    expect(controller!.format("bold")).toBe(false)
    expect(controller!.format("bulletList")).toBe(false)
  }
})
test("opt-in simulator owns replay/history and body structure without value-echo remount", async () => {
  let controller: PreviewInlineController | null = null
  const change = vi.fn()
  const simulator = {
    block: true,
    onController(next: PreviewInlineController | null) {
      controller = next
    },
  }
  const props = {
    value: pm,
    contract: "basic" as const,
    fieldPath: "items.0.answer",
    label: "Answer",
    onChange: change,
    onCancel: vi.fn(),
    onCommit: vi.fn(),
    onCompositionChange: vi.fn(),
    simulator,
  }
  const { container, rerender } = render(<PreviewInlineEditor {...props} />)
  await waitFor(() => expect(controller).not.toBeNull())
  const host = container.querySelector("[contenteditable]")
  expect(host?.tagName).toBe("DIV")
  act(() => {
    controller!.format("bulletList")
  })
  expect(JSON.parse(controller!.flush().value).content[0].type).toBe(
    "bulletList"
  )
  act(() => {
    controller!.format("orderedList")
  })
  expect(JSON.parse(controller!.flush().value).content[0].type).toBe(
    "orderedList"
  )
  const edited = controller!.flush().value
  rerender(<PreviewInlineEditor {...props} value={edited} />)
  expect(container.querySelector("[contenteditable]")).toBe(host)
  const count = change.mock.calls.length
  act(() => {
    controller!.replay(pm, { from: 1, to: 1 })
  })
  expect(change).toHaveBeenCalledTimes(count)
  expect(controller!.historyOwnedExternally).toBe(true)
})

test("page defaults retain phrasing host, standard Enter and independent document undo", async () => {
  const change = vi.fn()
  const { container } = render(
    <h2>
      <PreviewInlineEditor
        value={pm}
        fieldPath="primary.title"
        label="Page field"
        onChange={change}
        onCancel={vi.fn()}
        onCommit={vi.fn()}
        onCompositionChange={vi.fn()}
      />
    </h2>
  )
  const editor = container.querySelector("[contenteditable]")!
  expect(editor.tagName).toBe("SPAN")
  // A2 owner order 2026-12-01: Enter starts a paragraph (TipTap's default).
  fireEvent.keyDown(editor, { key: "Enter" })
  await waitFor(() => expect(change).toHaveBeenCalled())
  expect(JSON.parse(change.mock.calls.at(-1)![0]).content).toHaveLength(2)
  fireEvent.keyDown(editor, { key: "z", ctrlKey: true })
  expect(JSON.parse(change.mock.calls.at(-1)![0]).content).toHaveLength(1)
})
test.each(["basic", "full"] as const)("a %s body has the same heading tags in the editor, the badge and the public page", async (contract) => {
  const levels = [2, 2, 1, 4, 6, 5, 3] as const
  const doc = {
    type: "doc",
    content: levels.map((level, index) => ({
      type: "heading",
      attrs: { level },
      // An empty heading (the H6) stays in the editor and is not printed.
      ...(level === 6 ? {} : { content: [{ type: "text", text: `T${index}` }] }),
    })),
  }
  let controller: PreviewInlineController | null = null
  const { container } = render(
    <PreviewInlineEditor
      value={JSON.stringify(doc)}
      contract={contract}
      fieldPath="items.0.answer"
      label="Answer"
      simulator={{
        block: true,
        onController: (next) => {
          controller = next
        },
      }}
      onChange={vi.fn()}
      onCancel={vi.fn()}
      onCommit={vi.fn()}
      onCompositionChange={vi.fn()}
    />
  )
  await waitFor(() => expect(controller).not.toBeNull())
  const host = container.querySelector("[contenteditable]")!
  const tags = () => Array.from(host.children).map((node) => node.tagName)
  expect(tags()).toEqual(levels.map((level) => `H${level}`))
  expect(renderToStaticMarkup(renderStaticRichTextDocument(doc, contract))).toBe(
    "<h2>T0</h2><h2>T1</h2><h1>T2</h1><h4>T3</h4><h5>T5</h5><h3>T6</h3>"
  )
  // The same level chosen twice stays; the other headings never move.
  for (const level of [1, 2, 3, 4, 5, 6, 6] as const) {
    act(() => { controller!.format(`H${level}`, { from: 1, to: 1 }) })
    expect(controller!.textState()).toMatchObject({ block: "heading", headingLevel: level })
    expect(JSON.parse(controller!.flush().value).content[0].attrs.level).toBe(level)
    expect(tags()).toEqual([level, ...levels.slice(1)].map((each) => `H${each}`))
  }
  act(() => {
    controller!.format("paragraph", { from: 1, to: 1 })
    controller!.format("lineBreak", { from: 1, to: 1 })
  })
  expect(controller!.textState()).toMatchObject({ block: "paragraph", headingLevel: null })
  expect(controller!.flush().value).toContain('"hardBreak"')
})

test("pasted headings keep their levels in a basic text, from the paste to the public page", async () => {
  const change = vi.fn()
  const props = { contract: "basic" as const, fieldPath: "items.0.body", label: "Body", onChange: change, onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn() }
  const first = render(<PreviewInlineEditor {...props} value="" />)
  fireEvent.paste(first.container.querySelector("[contenteditable]")!, { clipboardData: clipboardOf({
    "text/html": "<h1>One</h1><h4>Four</h4><p>Text</p><h6>Six</h6><h4>Again</h4>", "text/plain": "",
  }) })
  await waitFor(() => expect(change).toHaveBeenCalled())
  const saved = toFieldShape(resolveFieldContract("basic"), lastValue(change)).value
  expect(validateStrict("basic", saved)).toEqual({ ok: true })
  first.unmount()
  const { container } = render(<PreviewInlineEditor {...props} value={saved} />)
  const tags = (root: Element) => [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((node) => `${node.tagName} ${node.textContent}`)
  const expected = ["H1 One", "H4 Four", "H6 Six", "H4 Again"]
  expect(tags(container)).toEqual(expected)
  const page = document.createElement("div")
  page.innerHTML = renderToStaticMarkup(renderStaticRichTextDocument(JSON.parse(saved), "basic"))
  expect(tags(page)).toEqual(expected)
})

test("typing ## in a basic body starts an H2", async () => {
  const change = vi.fn()
  const { container } = render(
    <PreviewInlineEditor
      value={JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] })}
      contract="basic"
      fieldPath="items.0.body"
      label="Body"
      onChange={change}
      onCancel={vi.fn()}
      onCommit={vi.fn()}
      onCompositionChange={vi.fn()}
    />
  )
  const { editor } = container.querySelector<HTMLElement & { editor: Editor }>("[contenteditable]")!
  act(() => {
    editor.commands.insertContent("##")
    editor.view.someProp("handleTextInput", (handler) =>
      handler(
        editor.view,
        editor.state.selection.from,
        editor.state.selection.to,
        " ",
        () => editor.state.tr.insertText(" ")
      )
    )
    editor.commands.insertContent("Native heading")
  })
  expect(JSON.parse(change.mock.calls.at(-1)![0]).content).toEqual([
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Native heading" }] },
  ])
})

// --- Title fields in the preview: the same Enter and paste rule as the form ----
// ADR-0055 amendment (owner 2026-12-25): Shift+Enter is one line break and a
// paste keeps its lines and only what the title contract allows.
const titleDoc = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: "ab" }],
    },
  ],
})
const clipboardOf = (data: Record<string, string>) => ({
  getData: (type: string) => data[type] ?? "",
  types: Object.keys(data),
})
const breaksIn = (json: string) => json.split('"hardBreak"').length - 1

function mountPreview(contract: "title" | "inline", value: string) {
  const change = vi.fn()
  const view = render(
    <h2>
      <PreviewInlineEditor
        value={value}
        contract={contract}
        fieldPath="primary.title"
        label="Title"
        onChange={change}
        onCancel={vi.fn()}
        onCommit={vi.fn()}
        onCompositionChange={vi.fn()}
      />
    </h2>
  )
  const editor = view.container.querySelector("[contenteditable]")!
  const instance = (editor as HTMLElement & { editor: Editor }).editor
  return { change, editor, instance }
}
const lastValue = (change: ReturnType<typeof vi.fn>) =>
  change.mock.calls.at(-1)![0] as string

test.each([
  { "text/plain": "\nOne\ntwo\n\n\nThree\n", "text/html": "" },
  { "text/html": "<p><br>One<br>two<br></p><p>&nbsp;</p><p>Three</p>", "text/plain": "" },
])("basic preview uses the shared tidy-paste policy: %j", async (clipboard) => {
  const change = vi.fn()
  const props = {
    value: "", contract: "basic" as const, fieldPath: "primary.description", label: "Description",
    onChange: change, onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn(),
  }
  const view = render(<PreviewInlineEditor {...props} />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  fireEvent.paste(surface, { clipboardData: clipboardOf(clipboard) })
  await waitFor(() => expect(change).toHaveBeenCalled())
  expect(JSON.parse(lastValue(change)).content).toEqual([
    { type: "paragraph", content: [
      { type: "text", text: "One" }, { type: "hardBreak" }, { type: "text", text: "two" },
    ] },
    { type: "paragraph", content: [{ type: "text", text: "Three" }] },
  ])
  // The layout-effect attribute refresh must retain the gap after a parent update.
  view.rerender(<PreviewInlineEditor {...props} className="text-lg" />)
  for (const utility of BASIC_PARAGRAPH_GAP.split(" "))
    expect(surface.classList).toContain(utility)
  expect(surface.classList).toContain("text-lg")
})

test("basic preview loading, replay and typing never run paste cleanup", () => {
  const stored = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "hardBreak" }, { type: "text", text: "  Kept  " }, { type: "hardBreak" }] },
    { type: "paragraph" },
  ] })
  const change = vi.fn()
  let controller: PreviewInlineController | null = null
  const view = render(<PreviewInlineEditor
    value={stored} contract="basic" fieldPath="primary.description" label="Description"
    onChange={change} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
    simulator={{ onController: (next) => { controller = next } }}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expect(JSON.stringify(editor.getJSON())).toBe(stored)
  expect(change).not.toHaveBeenCalled()
  act(() => controller!.replay(stored))
  expect(JSON.stringify(editor.getJSON())).toBe(stored)
  expect(change).not.toHaveBeenCalled()
  act(() => editor.view.dispatch(editor.state.tr.insertText("  typed  ", 1)))
  expect(controller!.flush().value).toContain('"  typed  "')
  expect(editor.getJSON().content!.at(-1)).toEqual({ type: "paragraph" })
})

test.each(["inline", "title", "full"] as const)("%s preview has no basic paste or gap override", (contract) => {
  const view = render(<PreviewInlineEditor
    value="" contract={contract} fieldPath="primary.title" label="Title"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expect(editor.options.editorProps.clipboardTextParser).toBeUndefined()
  expect(editor.options.editorProps.transformPasted).toBeUndefined()
  expect(editor.extensionManager.extensions.some((extension) => extension.name === "basicTextPaste")).toBe(false)
  for (const utility of BASIC_PARAGRAPH_GAP.split(" "))
    expect(surface.classList).not.toContain(utility)
})

test("title preview: Enter and Mod+Enter insert nothing, Shift+Enter breaks the line", async () => {
  const { change, editor, instance } = mountPreview("title", titleDoc)
  act(() => {
    instance.commands.setTextSelection(2)
  })
  const before = JSON.stringify(instance.getJSON())
  for (const init of [
    {},
    { ctrlKey: true },
    { metaKey: true },
    { isComposing: true },
  ])
    fireEvent.keyDown(editor, { key: "Enter", ...init })
  expect(JSON.stringify(instance.getJSON())).toBe(before)
  expect(change).not.toHaveBeenCalled()
  fireEvent.keyDown(editor, { key: "Enter", shiftKey: true })
  expect(instance.getText()).toBe("a\nb")
})

test("title preview: pasted paragraphs become lines and links become plain words", async () => {
  const { change, editor } = mountPreview("title", titleDoc)
  fireEvent.paste(editor, {
    clipboardData: clipboardOf({
      "text/html":
        '<p>Un <a href="https://example.com">lien</a></p><p><strong>Deux</strong></p><p>Trois</p>',
      "text/plain": "Un lien\n\nDeux\n\nTrois",
    }),
  })
  await waitFor(() => expect(change).toHaveBeenCalled())
  const json = lastValue(change)
  expect(breaksIn(json)).toBe(2)
  expect(json).not.toContain('"link"')
  expect(json).toContain('"bold"')
  expect(json).toContain("lien")
})

test("title preview: pasted plain lines stay lines, and HTML-looking text stays text", async () => {
  const { change, editor } = mountPreview("title", titleDoc)
  fireEvent.paste(editor, {
    clipboardData: clipboardOf({ "text/plain": "a\r\n\r\n<b>b</b>\nc" }),
  })
  await waitFor(() => expect(change).toHaveBeenCalled())
  const json = lastValue(change)
  expect(breaksIn(json)).toBe(2)
  expect(json).toContain("<b>b</b>")
  expect(json).not.toContain('"bold"')
})

// Review round 1 (P1): a title paste keeps every word, whatever the clipboard shape.
test.each([
  ["Line one<div>Line two</div><div>Line three</div>", "Line one", "Line three"],
  ["Loose text<p>A</p><p>B</p>", "Loose text", "B"],
  ["<ul><li>Parent<ul><li>A</li><li>B</li></ul></li></ul>", "Parent", "B"],
  ["<div>Intro words <div>Box one</div><div>Box two</div></div>", "Intro words", "Box two"],
])("title preview: paste %s keeps every word and every line", async (html, first, last) => {
  const { change, editor } = mountPreview("title", titleDoc)
  fireEvent.paste(editor, { clipboardData: clipboardOf({ "text/html": html }) })
  await waitFor(() => expect(change).toHaveBeenCalled())
  const json = lastValue(change)
  expect(breaksIn(json)).toBe(2)
  expect(json).toContain(first)
  expect(json).toContain(last)
})

test("title preview: a paste in the middle of the title keeps the text around it and its two lines", async () => {
  const { change, editor, instance } = mountPreview("title", titleDoc)
  act(() => {
    instance.commands.setTextSelection(2)
  })
  fireEvent.paste(editor, {
    clipboardData: clipboardOf({ "text/html": "<p>X</p><p>Y</p>" }),
  })
  await waitFor(() => expect(change).toHaveBeenCalled())
  expect(instance.getText()).toBe("aX\nYb")
  expect(breaksIn(lastValue(change))).toBe(1)
})

test("inline preview (not a title): Enter and paste work as in the form", async () => {
  const { change, editor } = mountPreview("inline", pm)
  // A2 owner order 2026-12-01: Enter starts a paragraph, Shift+Enter breaks the line.
  fireEvent.keyDown(editor, { key: "Enter" })
  await waitFor(() => expect(change).toHaveBeenCalled())
  expect(JSON.parse(lastValue(change)).content).toHaveLength(2)
  fireEvent.keyDown(editor, { key: "Enter", shiftKey: true })
  expect(breaksIn(lastValue(change))).toBe(1)
  // A plain-text paste takes ProseMirror's default, as the form editor does.
  fireEvent.paste(editor, {
    clipboardData: clipboardOf({ "text/plain": "x\n\ny" }),
  })
  expect(JSON.parse(lastValue(change)).content.map((block: { content?: { text?: string }[] }) =>
    (block.content ?? []).map((node) => node.text ?? "").join(""))).toEqual(["Body", "x", "y"])
})

test("title simulator: the line-break command adds one break", async () => {
  let controller: PreviewInlineController | null = null
  const change = vi.fn()
  render(
    <h2>
      <PreviewInlineEditor
        value={titleDoc}
        contract="title"
        fieldPath="primary.title"
        label="Title"
        onChange={change}
        onCancel={vi.fn()}
        onCommit={vi.fn()}
        onCompositionChange={vi.fn()}
        simulator={{
          onController: (next) => {
            controller = next
          },
        }}
      />
    </h2>
  )
  await waitFor(() => expect(controller).not.toBeNull())
  let result: boolean | undefined
  act(() => {
    result = controller!.format("lineBreak", { from: 2, to: 2 })
  })
  expect(result).toBe(true)
  expect(breaksIn(controller!.flush().value)).toBe(1)
})

// R1 approved controls: unchanged literals run before and after the repair.
test.each([
  ["plain leading blank, select-all replace", { "text/plain": "\nOne\ntwo\n\n\nThree\n" }, [
    { type: "paragraph", content: [{ type: "text", text: "One" }, { type: "hardBreak" }, { type: "text", text: "two" }] },
    { type: "paragraph", content: [{ type: "text", text: "Three" }] },
  ]],
  ["external HTML without PM metadata", { "text/html": "<p>&nbsp;</p><p>One</p><p>Two</p>" }, [
    { type: "paragraph", content: [{ type: "text", text: "One" }] },
    { type: "paragraph", content: [{ type: "text", text: "Two" }] },
  ]],
])("R1 approved preview %s", async (_name, clipboard, expected) => {
  const view = render(<PreviewInlineEditor
    value={JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Replace me" }] }] })}
    contract="basic" fieldPath="primary.description" label="Description"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  act(() => editor.commands.selectAll())
  fireEvent.paste(surface, { clipboardData: clipboardOf(clipboard as Record<string, string>) })
  expect(JSON.stringify(editor.getJSON())).toBe(JSON.stringify({ type: "doc", content: expected }))
  for (const utility of BASIC_PARAGRAPH_GAP.split(" ")) expect(surface.classList).toContain(utility)
})

test("R1 editor copy preview closed H2 keeps insertion boundaries", async () => {
  const view = render(<PreviewInlineEditor
    value={JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "before after" }] }] })}
    contract="basic" fieldPath="primary.description" label="Description"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/html": '<h2 data-pm-slice="0 0 []">Heading</h2>' }) })
  expect(editor.getJSON()).toEqual({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before " }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Heading" }] },
    { type: "paragraph", content: [{ type: "text", text: "after" }] },
  ] })
})

test("R1 drop preview external HTML keeps break and blank paragraph", async () => {
  const view = render(<PreviewInlineEditor
    value={JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "before after" }] }] })}
    contract="basic" fieldPath="primary.description" label="Description"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  const coords = vi.spyOn(editor.view, "posAtCoords").mockReturnValue({ pos: 8, inside: -1 })
  try {
    fireEvent.drop(surface, { dataTransfer: { ...clipboardOf({ "text/html": "<p><br>One</p><p>&nbsp;</p><p>Two</p>" }), files: [] } })
    expect(coords).toHaveBeenCalled()
    expect(editor.getJSON()).toEqual({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "before " }, { type: "hardBreak" }, { type: "text", text: "One" }] },
      { type: "paragraph", content: [{ type: "text", text: "\u00a0" }] },
      { type: "paragraph", content: [{ type: "text", text: "Twoafter" }] },
    ] })
  } finally { coords.mockRestore() }
})

// R2 wiring/sibling sweep. Expected text and breaks are handwritten literals;
// link attributes outside href belong to the library, not this paste policy.
test.each([
  { name: "bold", marks: [{ type: "bold" }] },
  { name: "italic", marks: [{ type: "italic" }] },
  { name: "link", marks: [{ type: "link", attrs: { href: "https://example.com/kept" } }] },
].flatMap(({ name, marks }) => [
  { name: `${name} single line`, marks, text: "One", expected: [
    { type: "text", text: "before Oneafter", marks },
  ] },
  { name: `${name} multiple lines`, marks, text: "One\ntwo", expected: [
    { type: "text", text: "before One", marks },
    { type: "hardBreak" },
    { type: "text", text: "twoafter", marks },
  ] },
]))("R2 marks preview: $name retains formatting at the cursor", ({ name, marks, text, expected }) => {
  const view = render(<PreviewInlineEditor
    value={JSON.stringify({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "before after", marks }] },
    ] })}
    contract="basic" fieldPath="primary.description" label="Description"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/plain": text }) })
  const expectedDoc = { type: "doc", content: [{ type: "paragraph", content: expected }] }
  if (name.startsWith("link")) expect(editor.getJSON()).toMatchObject(expectedDoc)
  else expect(editor.getJSON()).toEqual(expectedDoc)
})

test.each([
  ["visible metadata text", "<p>&nbsp;</p><ul><li><p>Example data-pm-slice=value</p></li></ul>", "before Example data-pm-slice=valueafter"],
  ["invalid attribute value", '<p data-pm-slice="abc">&nbsp;</p><ul><li><p>One</p></li></ul>', "before Oneafter"],
])("R2 provenance preview: %s remains external", (_name, html, expected) => {
  const view = render(<PreviewInlineEditor
    value={JSON.stringify({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "before after" }] },
    ] })}
    contract="basic" fieldPath="primary.description" label="Description"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = view.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/html": html }) })
  expect(editor.getJSON()).toEqual({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: expected }] },
  ] })
})
