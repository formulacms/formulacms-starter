import { blockProfile } from "@/test-utils/block-profile"
import { StrictMode, useImperativeHandle, useState, type Ref } from "react"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { getSchema, type Editor } from "@tiptap/core"
import { Node as PMNode } from "@tiptap/pm/model"
import { renderToStaticMarkup } from "react-dom/server"
import { renderStaticRichTextDocument } from "@/lib/rich-text/static-render"
import { closeHistory, undoDepth } from "@tiptap/pm/history"
import { toast } from "sonner"
import { afterEach, describe, expect, test, vi } from "vitest"
import {
  resolveFieldContract,
  type RichTextContractConfig,
} from "@/convex/lib/richtext/contracts"
import { toFieldShape } from "@/convex/lib/richtext/shape"
import { render } from "@/test-utils/admin-i18n"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"
import type { FieldGenerate } from "./fields/field-editor"
import { RichTextEditor, Toolbar, previewToolbarRules, selectedHeadingLevel } from "./rich-text-editor"
import { Toaster } from "@/components/ui/sonner"
import { PreviewInlineEditor } from "./preview-inline-editor"
import { Editor as TiptapEditor } from "@tiptap/core"
import { UndoRedo } from "@tiptap/extensions/undo-redo"
import { extensionsForContract, TITLE_CONTENT_RESEED_META } from "@/lib/rich-text/extensions"
import { TitleInput } from "@/lib/rich-text/title-input"
import { normalizePreviewInlineDocument } from "./preview-inline-document"
import { HeadingInput } from "./page-editor/components/heading-input"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { sameDraftSnapshot, snapshotForDraft } from "./page-editor/lib/recovery"
import { createSampleBlock } from "@/lib/blocks/sample"
import type { Block } from "@/convex/lib/blocks"
import { placeRichTextCaret, readPreviewClick, registerRichTextCaret } from "./rich-text-caret"

// The real lookup table, observed: registration must not churn on re-renders.
vi.mock(import("./rich-text-caret"), async (importOriginal) => {
  const original = await importOriginal()
  return {
    ...original,
    registerRichTextCaret: vi.fn(original.registerRichTextCaret),
  }
})
import { BASIC_PARAGRAPH_GAP } from "@/lib/rich-text/basic-text-paste"

// jsdom has no layout; ProseMirror needs a rect to place the slash menu.
const rect = { top: 0, bottom: 10, left: 0, right: 10, width: 10, height: 10, x: 0, y: 0 }
const rects = () => Object.assign([rect], { item: () => rect })
Range.prototype.getClientRects = rects as never
Range.prototype.getBoundingClientRect = (() => rect) as never
Element.prototype.getClientRects = rects as never

afterEach(() => vi.restoreAllMocks())

const slashDoc = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "/" }] }],
})

test.each([
  ["a refused Save stays quiet", new PageSaveRefusedError(), 0],
  ["another failure still reports", new Error("route down"), 1],
])("slash AI improve (refine): %s", async (_name, failure, toasts) => {
  const toastError = vi.spyOn(toast, "error").mockReturnValue("")
  const run = vi.fn(async () => {
    throw failure
  })
  const generate: FieldGenerate = {
    run: vi.fn(),
    runRefine: run,
    runBlock: vi.fn(),
  }
  render(
    <ConfirmProvider>
      <RichTextEditor value={slashDoc} onChange={() => {}} generate={generate} />
    </ConfirmProvider>
  )
  const surface = await screen.findByRole("textbox")
  await act(async () => {
    surface.focus()
    const range = document.createRange()
    range.selectNodeContents(surface.querySelector("p")!)
    range.collapse(false)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent(document, new Event("selectionchange"))
  })
  const item = await screen.findByText(/improve writing/i)
  toastError.mockClear()
  await act(async () => {
    fireEvent.click(item)
  })
  await waitFor(() => expect(run).toHaveBeenCalledOnce())
  await act(async () => {})
  expect(toastError).toHaveBeenCalledTimes(toasts)
})

// --- Controlled value sync (echo race) -------------------------------------

type Handle = { deliver: (value: string) => void }

/**
 * A parent that holds the editor's emissions without re-rendering and hands
 * them back later, the way a slow React commit does when more keystrokes land
 * before the passive effect runs.
 */
function Harness({
  initial,
  config,
  emitted,
  handle,
}: {
  initial: string
  config: RichTextContractConfig
  emitted: string[]
  handle: Ref<Handle>
}) {
  const [value, setValue] = useState(initial)
  useImperativeHandle(handle, () => ({ deliver: setValue }))
  const contract = resolveFieldContract(config)
  return (
    <RichTextEditor
      value={value}
      profile={contract.profile ?? "inline"}
      contract={contract.contract === "title" ? "title" : undefined}
      titleDefaultLevel={contract.headingDefaultLevel}
      onChange={(json) => {
        emitted.push(json)
      }}
    />
  )
}

async function mount(initial: string, config: RichTextContractConfig) {
  const emitted: string[] = []
  const handle: { current: Handle | null } = { current: null }
  render(
    <StrictMode>
      <ConfirmProvider>
        <Harness
          initial={initial}
          config={config}
          emitted={emitted}
          handle={handle}
        />
      </ConfirmProvider>
    </StrictMode>
  )
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  // What field-editor hands the editor: the emission shaped by its contract.
  const deliver = (raw: string) =>
    act(() =>
      handle.current!.deliver(
        toFieldShape(resolveFieldContract(config), raw).value
      )
    )
  return { editor, emitted, deliver }
}

/** One undo event: close the previous group, then apply the edit. */
function edit(editor: Editor, step: (editor: Editor) => void) {
  act(() => {
    editor.view.dispatch(closeHistory(editor.state.tr))
    step(editor)
  })
}
const typeText = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.state.tr.insertText(text))
const docJson = (editor: Editor) => JSON.stringify(editor.getJSON())
const textOf = (editor: Editor) => editor.getText()

const fields: Array<[string, RichTextContractConfig]> = [
  ["basic", { contract: "basic" }],
  ["inline", { profile: "inline" }],
  ["title", { contract: "title" }],
]

// Delivery orders a slow React commit can produce before the parent catches up.
const deliveryOrders: Array<[string, number[]]> = [
  ["stale and in order, then synced", [0, 1, 2]],
  ["coalesced (skips an emission), then synced", [0, 2]],
  ["out of order before the sync", [1, 0, 2]],
]

test.each(
  fields.flatMap(([name, config]) =>
    deliveryOrders.map(([order, indexes]) => [name, order, config, indexes] as const)
  )
)(
  "late echoes never revert newer typing (%s field, %s)",
  async (name, _order, config, rawIndexes) => {
    const { editor, emitted, deliver } = await mount("", config)
    const initialDoc = docJson(editor)
    const base = undoDepth(editor.state)

    edit(editor, (e) => typeText(e, "a"))
    edit(editor, (e) => {
      e.commands.toggleBold()
      typeText(e, "b")
    })
    // A title field gets an Enter between "b" and "c": it inserts nothing, so
    // the emission count is the same as for every other field.
    edit(editor, (e) => {
      if (name === "title") fireEvent.keyDown(e.view.dom, { key: "Enter" })
      e.commands.toggleItalic()
      typeText(e, "c")
    })
    const total = 3
    expect(emitted).toHaveLength(total)
    const e1 = emitted[0]
    const e2 = emitted[1]
    const e3 = emitted[total - 1]
    const indexes = rawIndexes.map((index) => (index === 2 ? total - 1 : index))
    const finalDoc = docJson(editor)
    const selection = editor.state.selection.from
    expect(undoDepth(editor.state)).toBe(base + 3)
    expect(textOf(editor)).toBe("abc")

    // The parent renders behind the editor, then catches up.
    for (const index of indexes) {
      await deliver(emitted[index])
      expect(docJson(editor)).toBe(finalDoc)
      expect(editor.state.selection.from).toBe(selection)
      expect(undoDepth(editor.state)).toBe(base + 3)
    }
    expect(emitted).toHaveLength(total)

    // Undo and redo walk the exact documents the owner produced.
    const undo = () => act(() => void editor.commands.undo())
    const redo = () => act(() => void editor.commands.redo())
    await undo()
    expect(docJson(editor)).toBe(JSON.stringify(JSON.parse(e2)))
    await undo()
    expect(docJson(editor)).toBe(JSON.stringify(JSON.parse(e1)))
    await undo()
    expect(docJson(editor)).toBe(initialDoc)
    await redo()
    expect(docJson(editor)).toBe(JSON.stringify(JSON.parse(e1)))
    await redo()
    await redo()
    expect(docJson(editor)).toBe(finalDoc)
    expect(JSON.parse(e3)).toEqual(editor.getJSON())
  }
)

test.each(fields)(
  "restoring an earlier typed state after the parent caught up applies (%s)",
  async (_name, config) => {
    const { editor, emitted, deliver } = await mount("", config)
    edit(editor, (e) => typeText(e, "a"))
    edit(editor, (e) => typeText(e, "b"))
    expect(emitted).toHaveLength(2)
    const [afterA, afterB] = emitted
    await deliver(afterA)
    await deliver(afterB) // in sync: the parent has caught up
    expect(textOf(editor)).toBe("ab")
    const depth = undoDepth(editor.state)

    // A Restore / Discard hands back the doc as it was after "a".
    await deliver(afterA)
    expect(textOf(editor)).toBe("a")
    expect(emitted).toHaveLength(2)
    expect(undoDepth(editor.state)).toBe(depth)
  }
)

test.each(fields)(
  "an external value replaces the doc quietly and is not undoable (%s)",
  async (_name, config) => {
    const { editor, emitted, deliver } = await mount("", config)
    edit(editor, (e) => typeText(e, "pre-external"))
    expect(emitted).toHaveLength(1)
    expect(undoDepth(editor.state)).toBeGreaterThan(0)

    const external = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "translated by AI" }],
        },
      ],
    })
    // The AI answer lands seconds after the last keystroke: its own event.
    act(() => void editor.view.dispatch(closeHistory(editor.state.tr)))
    await deliver(external)
    expect(textOf(editor)).toBe("translated by AI")
    expect(emitted).toHaveLength(1)

    act(() => void editor.commands.undo())
    expect(textOf(editor)).not.toContain("pre-external")

    const before = emitted.length
    edit(editor, (e) => typeText(e, "!"))
    expect(emitted).toHaveLength(before + 1)
    expect(JSON.parse(emitted[before])).toEqual(editor.getJSON())
    expect(textOf(editor)).toContain("!")
    expect(textOf(editor)).not.toContain("pre-external")
  }
)

test.each(fields)(
  "a value equal to the doc on mount adds no history entry (%s)",
  async (_name, config) => {
    const same = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "hello" }] },
      ],
    })
    const { editor, emitted, deliver } = await mount(same, config)
    await deliver(same)
    expect(undoDepth(editor.state)).toBe(0)
    expect(emitted).toHaveLength(0)
    expect(textOf(editor)).toBe("hello")
  }
)

test.each(fields)(
  "mounting an empty field adds no undo entry (%s)",
  async (_name, config) => {
    const { editor, emitted } = await mount("", config)
    expect(undoDepth(editor.state)).toBe(0)
    expect(emitted).toHaveLength(0)
  }
)

// --- Title fields: Enter, paste and toolbar follow the title contract ------
// ADR-0055 amendment (owner 2026-12-25): a title may take several lines.

function clipboardOf(data: Record<string, string>) {
  return {
    getData: (type: string) => data[type] ?? "",
    types: Object.keys(data),
  }
}
const breaksIn = (json: string) => json.split('"hardBreak"').length - 1
const paragraphsIn = (json: string) => json.split('"type":"paragraph"').length - 1
const headingsIn = (json: string) => json.split('"type":"heading"').length - 1

async function mountTitle(contract?: "title", profile: "inline" | "basic" = "inline") {
  const emitted: string[] = []
  render(
    <ConfirmProvider>
      <RichTextEditor
        value=""
        profile={profile}
        contract={contract}
        onChange={(json) => emitted.push(json)}
      />
    </ConfirmProvider>
  )
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  return { surface, editor, emitted }
}

test.each(["en", "fr"] as const)(
  "page Heading has a visible matching label and compact shared editor (%s)",
  async (locale) => {
    const label = { en, fr }[locale].editor.page.pageTitle
    render(
      <ConfirmProvider>
        <HeadingInput
          label={label}
          value=""
          locale={locale}
          invalid
          describedBy="publish-reason"
          onChange={() => {}}
        />
        <p id="publish-reason">{label}</p>
      </ConfirmProvider>,
      { locale }
    )
    const surface = await screen.findByRole("textbox", { name: label })
    const marker = screen.getByText("*")
    expect(marker).toHaveAttribute("aria-hidden", "true")
    expect(marker.parentElement).toBeVisible()
    expect(marker.parentElement).toHaveTextContent(`${label} *`)
    expect(surface).toHaveAccessibleName(label)
    expect(surface).toHaveAttribute("aria-invalid", "true")
    expect(surface).toHaveAttribute("aria-describedby", "publish-reason")
    expect(surface).toHaveClass("min-h-11", "text-xl", "font-semibold", "[&_p]:my-0")
    expect(surface).not.toHaveClass("min-h-[8rem]")
    expect(surface).toHaveAttribute("aria-multiline", "true")
    expect(screen.getByRole("button", { name: /^(Bold|Gras)/ })).toBeVisible()
  }
)

test.each(["title", undefined] as const)(
  "only title-contract editors use a one-line minimum (%s)",
  async (contract) => {
    const { surface } = await mountTitle(contract)
    expect(surface.classList.contains("min-h-[8rem]")).toBe(contract !== "title")
    expect(surface.classList.contains("min-h-11")).toBe(contract === "title")
    expect(surface).not.toHaveClass("text-xl", "font-semibold")
  }
)

test("title field: Enter and Mod+Enter insert nothing, Shift+Enter breaks the line", async () => {
  const { surface, editor, emitted } = await mountTitle("title")
  act(() => {
    editor.commands.insertContent("ab")
    editor.commands.setTextSelection(2)
  })
  const typed = emitted.length
  const before = docJson(editor)
  for (const init of [{}, { ctrlKey: true }, { metaKey: true }])
    fireEvent.keyDown(surface, { key: "Enter", ...init })
  expect(docJson(editor)).toBe(before)
  expect(emitted).toHaveLength(typed)
  fireEvent.keyDown(surface, { key: "Enter", shiftKey: true })
  expect(textOf(editor)).toBe("a\nb")
  expect(headingsIn(docJson(editor))).toBe(1)
})

test.each([1, 2, 3, 4] as const)("title level %s survives clearing and retyping", async (level) => {
  for (const action of ["Backspace", "Delete", "cut", "empty Backspace"] as const) {
    const initial = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Original" }] }] })
    const config = { contract: "title" as const, heading: { role: level === 3 ? "itemTitle" as const : "blockTitle" as const } }
    const { editor, emitted } = await mount(initial, config)
    const surface = editor.view.dom
    act(() => {
      if (action === "cut") editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 })
      else fireEvent.keyDown(surface, { key: "a", ...(/Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }) })
      if (action === "cut") {
        fireEvent.cut(surface, { clipboardData: { clearData() {}, setData() {} } })
      } else {
        editor.commands.keyboardShortcut(action === "Delete" ? "Delete" : "Backspace")
        if (action === "empty Backspace") editor.commands.keyboardShortcut("Backspace")
      }
    })
    expect(editor.getText(), action).toBe("")
    act(() => { editor.view.dispatch(closeHistory(editor.state.tr)); editor.commands.insertContent("Retyped") })
    const retyped = emitted.at(-1)!
    expect(JSON.parse(retyped).content[0].attrs.level, action).toBe(level)
    act(() => { editor.view.dispatch(closeHistory(editor.state.tr)); editor.commands.undo(); editor.commands.undo() })
    expect(editor.getText(), action).toBe("Original")
    expect(editor.getAttributes("heading").level, action).toBe(level)
    cleanup()
    const reopened = await mount(retyped, config)
    expect(reopened.editor.getAttributes("heading").level, action).toBe(level)
    cleanup()
  }
})

test.each([2, 3] as const)("title level %s survives redo after selecting all", async (level) => {
  const config = { contract: "title" as const, heading: { role: level === 3 ? "itemTitle" as const : "blockTitle" as const } }
  const { editor, emitted } = await mount("", config)
  act(() => {
    editor.commands.insertContent("Original")
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.commands.selectAll()
    editor.commands.keyboardShortcut("Backspace")
    editor.commands.undo()
    editor.commands.redo()
    editor.commands.insertContent("Retyped")
  })
  const value = emitted.at(-1)!
  expect(JSON.parse(value).content[0].attrs.level).toBe(level)
  cleanup()
  const reopened = await mount(value, config)
  expect(reopened.editor.getAttributes("heading").level).toBe(level)
})

test.each([2, 3] as const)("title level %s survives undo after selecting all", async (level) => {
  const config = { contract: "title" as const, heading: { role: level === 3 ? "itemTitle" as const : "blockTitle" as const } }
  const { editor, emitted } = await mount("", config)
  act(() => {
    editor.commands.insertContent("Original")
    editor.commands.selectAll()
    editor.commands.keyboardShortcut("Backspace")
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.commands.insertContent("Replacement")
    editor.commands.selectAll()
    editor.commands.undo()
    editor.commands.insertContent("Retyped")
  })
  const value = emitted.at(-1)!
  expect(JSON.parse(value).content[0].attrs.level).toBe(level)
  cleanup()
  const reopened = await mount(value, config)
  expect(reopened.editor.getAttributes("heading").level).toBe(level)
})

describe.each(["form", "preview"] as const)("%s title replacement level", (surface) => {
  let editor: TiptapEditor
  let emitted: ReturnType<typeof normalizePreviewInlineDocument> | undefined
  afterEach(() => editor?.destroy())

  function mountTitle(level: 1 | 2 | 3 | 4) {
    emitted = undefined
    const extensions = extensionsForContract("title").map((extension) =>
      surface === "preview" && extension.name === "heading"
        ? extension.extend({ renderHTML: () => ["span", 0] })
        : extension
    )
    editor = new TiptapEditor({
      extensions: [...extensions, TitleInput, UndoRedo],
      content: { type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Ab" }] }] },
      onUpdate: ({ editor }) => {
        emitted = normalizePreviewInlineDocument(editor.getJSON(), "title", undefined,
          resolveFieldContract({ contract: "title", heading: { role: level === 3 ? "itemTitle" : "blockTitle" } }))
      },
    })
    expect(editor.view.dom.firstElementChild?.tagName).toBe(surface === "preview" ? "SPAN" : `H${level}`)
    return editor
  }

  // A DOM read may rebuild the emptied span as a default-level heading.
  test.each([2, 3, 1, 4] as const)("an empty whole-document rebuild keeps level %i", (level) => {
    const target = mountTitle(level)
    target.view.dispatch(target.state.tr.replaceWith(
      0, target.state.doc.content.size, target.schema.nodes.heading.create()
    ))
    expect(target.state.doc.firstChild?.attrs.level).toBe(level)
    expect(emitted?.content?.[0]).toMatchObject({ type: "heading", attrs: { level } })
  })

  test.each([
    [1, true], [2, true], [1, false], [2, false],
  ] as const)("a marked setContent accepts level %i (emitUpdate %s)", (level, emitUpdate) => {
    const target = mountTitle(level === 1 ? 2 : 1)
    target.chain().setMeta(TITLE_CONTENT_RESEED_META, true).setContent({
      type: "doc", content: [{ type: "heading", attrs: { level } }],
    }, { emitUpdate }).run()
    expect(target.state.doc.firstChild?.attrs.level).toBe(level)
    if (emitUpdate) expect(emitted?.content?.[0]?.attrs?.level).toBe(level)
    else expect(emitted).toBeUndefined()
  })
})

test("preview title extension preserves the level through redo", async () => {
  const emitted: string[] = []
  const extensions = extensionsForContract("title").map((extension) =>
    extension.name === "heading" ? extension.extend({ renderHTML: () => ["span", 0] }) : extension
  )
  const editor = new TiptapEditor({
    extensions: [...extensions, UndoRedo],
    content: { type: "doc", content: [{ type: "heading", attrs: { level: 2 } }] },
    onUpdate: ({ editor }) => emitted.push(JSON.stringify(editor.getJSON())),
  })
  try {
    editor.commands.insertContent("Original")
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.commands.selectAll()
    editor.commands.keyboardShortcut("Backspace")
    editor.commands.undo()
    editor.commands.redo()
    editor.commands.insertContent("Retyped")
    const value = emitted.at(-1)!
    expect(JSON.parse(value).content[0].attrs.level).toBe(2)
    const reopened = await mount(value, { contract: "title" })
    expect(reopened.editor.getAttributes("heading").level).toBe(2)
  } finally {
    editor.destroy()
  }
})

test("title field opens a saved H1 as a heading", async () => {
  const value = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Title" }] }] })
  const { editor } = await mount(value, { contract: "title" })
  expect(editor.getJSON().content?.[0]).toMatchObject({ type: "heading", attrs: { level: 1 } })
})

test("title ignores the heading input rule and shortcut", async () => {
  const { editor, surface } = await mountTitle("title")
  act(() => {
    editor.commands.insertContent("#")
    editor.view.someProp("handleTextInput", (handler) => handler(editor.view, editor.state.selection.from, editor.state.selection.to, " ", () => editor.state.tr.insertText(" ")))
    fireEvent.keyDown(surface, { key: "1", altKey: true, metaKey: true })
  })
  expect(editor.getAttributes("heading").level).toBe(2)
  expect(editor.state.doc.textContent).toContain("#")
})

test.each([
  ["inline", undefined, "inline"],
  ["basic", undefined, "basic"],
] as const)("%s field without the title contract: Enter still splits the paragraph", async (_name, contract, profile) => {
  const { surface, editor } = await mountTitle(contract as undefined, profile)
  act(() => {
    editor.commands.insertContent("ab")
    editor.commands.setTextSelection(2)
  })
  fireEvent.keyDown(surface, { key: "Enter" })
  expect(paragraphsIn(docJson(editor))).toBe(2)
  expect(breaksIn(docJson(editor))).toBe(0)
})

test("title field: pasted paragraphs become lines and links become plain words", async () => {
  const { surface, editor } = await mountTitle("title")
  fireEvent.paste(surface, {
    clipboardData: clipboardOf({
      "text/html":
        '<p>Un <a href="https://example.com">lien</a></p><p><strong>Deux</strong></p><p>Trois</p>',
      "text/plain": "Un lien\n\nDeux\n\nTrois",
    }),
  })
  const json = docJson(editor)
  expect(headingsIn(json)).toBe(1)
  expect(json).not.toContain('"link"')
  expect(json).toContain('"bold"')
  expect(textOf(editor)).toBe("Un lien\nDeux\nTrois")
})

test("title field: pasted plain lines stay lines, and HTML-looking text stays text", async () => {
  const { surface, editor } = await mountTitle("title")
  fireEvent.paste(surface, {
    clipboardData: clipboardOf({ "text/plain": "a\r\n\r\n<b>b</b>\nc" }),
  })
  const json = docJson(editor)
  expect(textOf(editor)).toBe("a\n<b>b</b>\nc")
  expect(json).not.toContain('"bold"')
})

test("title field: the toolbar has no Link button, a basic field keeps it", async () => {
  const title = await mountTitle("title")
  expect(screen.queryByTitle("Link")).toBeNull()
  expect(screen.getByTitle(/bold/i)).toBeTruthy()
  cleanup()
  expect(title.surface).toBeTruthy()
  await mountTitle(undefined, "basic")
  expect(screen.getByTitle("Link")).toBeTruthy()
})

test("title field: a stored title that still carries a link mark loads its words", async () => {
  const stored = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [
          {
            type: "text",
            text: "Words",
            marks: [{ type: "link", attrs: { href: "https://example.com" } }],
          },
        ],
      },
    ],
  })
  render(
    <ConfirmProvider>
      <RichTextEditor value={stored} profile="inline" contract="title" onChange={() => {}} />
    </ConfirmProvider>
  )
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expect(editor.state.doc.textContent).toBe("Words")
})

// Review P2-1 (fix-a2-a5): the parent canonicalises titles on every keystroke, so
// the editor must recognise its own emission after the title field shape.
test("title field: the parent's canonical echo of a multi-paragraph value is not applied as an external change", async () => {
  const twoParagraphs = JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
      { type: "paragraph", content: [{ type: "text", text: "W" }] },
    ],
  })
  const { editor, emitted, deliver } = await mount(twoParagraphs, {
    contract: "title",
  })
  const end = editor.state.doc.content.size - 1
  act(() => editor.commands.setTextSelection(end))
  edit(editor, (e) => typeText(e, "o"))
  edit(editor, (e) => typeText(e, "r"))
  expect(emitted).toHaveLength(2)
  const live = docJson(editor)
  // The lagging parent hands back the canonical form of the first emission.
  await deliver(emitted[0])
  expect(docJson(editor)).toBe(live)
  expect(textOf(editor)).toBe("Hello\nWor")
  expect(emitted).toHaveLength(2)
})

// Review round 1 (P1): a title paste keeps every word, whatever the clipboard shape.
test.each([
  ["Line one<div>Line two</div><div>Line three</div>", "Line one\nLine two\nLine three"],
  ["Loose text<p>A</p><p>B</p>", "Loose text\nA\nB"],
  ["<ul><li>Parent<ul><li>A</li><li>B</li></ul></li></ul>", "Parent\nA\nB"],
  ["<div>Intro words <div>Box one</div><div>Box two</div></div>", "Intro words\nBox one\nBox two"],
])("title field: paste %s keeps every word and every line", async (html, text) => {
  const { surface, editor } = await mountTitle("title")
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/html": html }) })
  const json = docJson(editor)
  expect(headingsIn(json)).toBe(1)
  expect(textOf(editor)).toBe(text)
})

test("title field: a paste in the middle of the title keeps the text around it and its two lines", async () => {
  const { surface, editor } = await mountTitle("title")
  act(() => {
    editor.commands.insertContent("ab")
    editor.commands.setTextSelection(2)
  })
  fireEvent.paste(surface, {
    clipboardData: clipboardOf({ "text/html": "<p>X</p><p>Y</p>" }),
  })
  expect(textOf(editor)).toBe("aX\nYb")
  expect(headingsIn(docJson(editor))).toBe(1)
})

test.each([
  ["isComposing", { isComposing: true }],
  ["keyCode 229", { keyCode: 229 }],
])("title field: an Enter that confirms an IME composition (%s) inserts no break", async (_name, init) => {
  const { surface, editor } = await mountTitle("title")
  act(() => {
    editor.commands.insertContent("ab")
    editor.commands.setTextSelection(2)
  })
  fireEvent.keyDown(surface, { key: "Enter", ...init })
  expect(breaksIn(docJson(editor))).toBe(0)
  // The same Enter without the composition flags inserts nothing either.
  fireEvent.keyDown(surface, { key: "Enter" })
  expect(breaksIn(docJson(editor))).toBe(0)
  expect(headingsIn(docJson(editor))).toBe(1)
})

// A8 (owner 2026-11-04, "dark text on dark background"): the editing surface
// uses the same typography colours as the other rich-text views
// (components/blocks/rich-text-content.tsx, page-live-preview-canvas.tsx), so
// dark mode inverts the prose palette instead of drawing grey-700 text.
test.each(["inline", "basic", "full"] as const)(
  "%s editing surface follows the dark theme",
  async (profile) => {
    render(
      <ConfirmProvider>
        <RichTextEditor value="" onChange={() => {}} profile={profile} />
      </ConfirmProvider>
    )
    const surface = await screen.findByRole("textbox")
    expect(surface.classList).toContain("prose")
    expect(surface.classList).toContain("prose-neutral")
    expect(surface.classList).toContain("dark:prose-invert")
  }
)


test("R6 rich text uses its field name on the multiline editable", async () => {
  render(<ConfirmProvider><RichTextEditor label="Description" value="" onChange={() => {}} /></ConfirmProvider>)
  expect(await screen.findByRole("textbox", { name: "Description" })).toHaveAttribute("aria-multiline", "true")
})

test("R8 toolbar toggles expose pressed state and actions omit it", async () => {
  render(<ConfirmProvider><RichTextEditor value="" profile="full" onChange={() => {}} /></ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  const toolbar = within(surface.parentElement!.previousElementSibling as HTMLElement)
  const mod = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl"
  const expectedPressedNames = [
    `Bold (${mod}+b)`, `Italic (${mod}+i)`,
    `Underline (${mod}+u)`, `Strikethrough (${mod}+Shift+s)`,
    `Highlight (${mod}+Shift+h)`, `Subscript (${mod}+,)`,
    `Superscript (${mod}+.)`, `Inline code (${mod}+e)`,
    `Bullet list (${mod}+Shift+8)`, `Numbered list (${mod}+Shift+7)`,
    `Blockquote (${mod}+Shift+b)`,
  ]
  const assertPressedNames = () => {
    const buttons = toolbar.getAllByRole("button").filter((button) => button.hasAttribute("aria-pressed"))
    expect(buttons.map((button) => button.title).sort()).toEqual([...expectedPressedNames].sort())
    for (const button of buttons) expect(button).toHaveAccessibleName(button.title)
  }
  assertPressedNames()
  const paragraphStyle = toolbar.getByRole("combobox", { name: "Paragraph style" })
  expect(paragraphStyle).toHaveTextContent("Paragraph")
  expect(paragraphStyle).not.toHaveAttribute("aria-pressed")
  const bold = toolbar.getByRole("button", { name: `Bold (${mod}+b)` })
  expect(bold).toHaveAttribute("aria-pressed", "false")
  fireEvent.click(bold)
  expect(bold).toHaveAttribute("aria-pressed", "true")
  await act(async () => { editor.chain().focus().insertTable({ rows: 2, cols: 2 }).run() })
  const insertTable = toolbar.getByRole("button", { name: "Insert table" })
  expect(insertTable).toHaveClass("bg-accent", "text-accent-foreground")
  expect(insertTable).not.toHaveAttribute("aria-pressed")
  assertPressedNames()
  await act(async () => {
    editor.commands.setContent('<p><a href="https://example.com">Linked text</a></p>')
    editor.chain().focus().setTextSelection(2).run()
  })
  const link = toolbar.getByRole("button", { name: "Link" })
  expect(link).toHaveClass("bg-accent", "text-accent-foreground")
  expect(link).not.toHaveAttribute("aria-pressed")
  assertPressedNames()
})

test("R22 slash region persists empty, announces selection and retains it on reopen", async () => {
  const view = render(<ConfirmProvider><RichTextEditor value={slashDoc} profile="full" onChange={() => {}} /></ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  const regions = () => view.container.querySelectorAll('[aria-live="polite"]')
  expect(regions()).toHaveLength(1)
  const live = regions()[0]
  expect(live).toBeEmptyDOMElement()
  expect(live).toHaveAttribute("aria-atomic", "true")
  const assertStable = () => {
    expect(regions()).toHaveLength(1)
    expect(regions()[0]).toBe(live)
    expect(surface).toHaveFocus()
  }
  // The slash menu opens from editor selection events, not a keyDown that inserts no text in jsdom.
  await act(async () => { editor.commands.focus("end") })
  const menu = await screen.findByRole("menu")
  const items = within(menu).getAllByRole("menuitem")
  const first = within(items[0]).getByText("Paragraph").textContent
  const second = within(items[1]).getByText("Heading 1").textContent
  expect(live.textContent).toBe(first)
  assertStable()
  fireEvent.keyDown(surface, { key: "ArrowDown" })
  expect(live.textContent).toBe(second)
  assertStable()
  fireEvent.keyDown(surface, { key: "Escape" })
  expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  expect(live).toBeEmptyDOMElement()
  assertStable()
  await act(async () => { editor.commands.setTextSelection(1) })
  expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  expect(live).toBeEmptyDOMElement()
  assertStable()
  await act(async () => { editor.commands.setTextSelection(2) })
  await screen.findByRole("menu")
  expect(live.textContent).toBe(second)
  assertStable()
})

// ED10: the slash menu adds no draft write of its own.
async function mountBasic(value = "") {
  const onChange = vi.fn()
  render(
    <ConfirmProvider>
      <RichTextEditor
        value={value}
        profile="basic"
        onChange={onChange}
        label="Description"
      />
    </ConfirmProvider>
  )
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  return {
    surface,
    editor,
    onChange,
    json: () => JSON.stringify(editor.getJSON()),
  }
}

const ed10SlashDoc = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "x " }] }],
})

test("ED10 slash menu: opening it writes nothing; the typed '/' is one ordinary draft write", async () => {
  const { surface, editor, onChange } = await mountBasic(ed10SlashDoc)
  await act(async () => {
    surface.focus()
    editor.commands.setTextSelection(3)
  })
  expect(screen.queryByRole("menu")).toBeNull()
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText("/"))
  })
  expect(await screen.findByRole("menu")).toBeTruthy()
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(onChange.mock.calls[0][0]).toContain('"x /"')
  // Re-detecting the open menu (selection/focus events) adds no write.
  act(() => editor.commands.setTextSelection(4))
  expect(onChange).toHaveBeenCalledTimes(1)
})

test.each([
  { "text/plain": "\nOne\ntwo\n\n\nThree\n", "text/html": "" },
  { "text/html": "<p><br>One<br>two<br></p><p>&nbsp;</p><p>Three</p>", "text/plain": "" },
])("basic sidebar uses the shared tidy-paste policy: %j", async (clipboard) => {
  const { surface, editor, onChange } = await mountBasic()
  fireEvent.paste(surface, { clipboardData: clipboardOf(clipboard) })
  await waitFor(() => expect(onChange).toHaveBeenCalled())
  expect(editor.getJSON().content).toEqual([
    { type: "paragraph", content: [
      { type: "text", text: "One" }, { type: "hardBreak" }, { type: "text", text: "two" },
    ] },
    { type: "paragraph", content: [{ type: "text", text: "Three" }] },
  ])
  for (const utility of BASIC_PARAGRAPH_GAP.split(" "))
    expect(surface.classList).toContain(utility)
})

test("basic sidebar loading, setting content and typing never run paste cleanup", async () => {
  const stored = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "hardBreak" }, { type: "text", text: "  Kept  " }, { type: "hardBreak" }] },
    { type: "paragraph" },
  ] })
  const { editor, onChange, json } = await mountBasic(stored)
  expect(json()).toBe(stored)
  expect(onChange).not.toHaveBeenCalled()
  act(() => {
    editor.commands.setContent(JSON.parse(stored), { emitUpdate: false })
  })
  expect(json()).toBe(stored)
  expect(onChange).not.toHaveBeenCalled()
  act(() => editor.view.dispatch(editor.state.tr.insertText("  typed  ", 1)))
  expect(json()).toContain('"  typed  "')
  expect(editor.getJSON().content!.at(-1)).toEqual({ type: "paragraph" })
})

test.each(["inline", "full"] as const)("%s sidebar has no basic paste or gap override", async (profile) => {
  render(<ConfirmProvider><RichTextEditor value="" profile={profile} onChange={vi.fn()} /></ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expect(editor.options.editorProps.clipboardTextParser).toBeUndefined()
  expect(editor.options.editorProps.transformPasted).toBeUndefined()
  expect(editor.extensionManager.extensions.some((extension) => extension.name === "basicTextPaste")).toBe(false)
  for (const utility of BASIC_PARAGRAPH_GAP.split(" "))
    expect(surface.classList).not.toContain(utility)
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
])("R1 approved sidebar %s", async (_name, clipboard, expected) => {
  const { surface, editor } = await mountBasic(ed10SlashDoc)
  act(() => editor.commands.selectAll())
  fireEvent.paste(surface, { clipboardData: clipboardOf(clipboard as Record<string, string>) })
  expect(JSON.stringify(editor.getJSON())).toBe(JSON.stringify({ type: "doc", content: expected }))
  for (const utility of BASIC_PARAGRAPH_GAP.split(" ")) expect(surface.classList).toContain(utility)
})

test("R1 editor copy sidebar closed H2 keeps insertion boundaries", async () => {
  const { surface, editor } = await mountBasic(JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before after" }] },
  ] }))
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/html": '<h2 data-pm-slice="0 0 []">Heading</h2>' }) })
  expect(editor.getJSON()).toEqual({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before " }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Heading" }] },
    { type: "paragraph", content: [{ type: "text", text: "after" }] },
  ] })
})

test("R1 drop sidebar external HTML keeps break and blank paragraph", async () => {
  const { surface, editor } = await mountBasic(JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before after" }] },
  ] }))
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
]))("R2 marks sidebar: $name retains formatting at the cursor", async ({ name, marks, text, expected }) => {
  const { surface, editor } = await mountBasic(JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before after", marks }] },
  ] }))
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/plain": text }) })
  const expectedDoc = { type: "doc", content: [{ type: "paragraph", content: expected }] }
  if (name.startsWith("link")) expect(editor.getJSON()).toMatchObject(expectedDoc)
  else expect(editor.getJSON()).toEqual(expectedDoc)
})

test.each([
  ["visible metadata text", "<p>&nbsp;</p><ul><li><p>Example data-pm-slice=value</p></li></ul>", "before Example data-pm-slice=valueafter"],
  ["invalid attribute value", '<p data-pm-slice="abc">&nbsp;</p><ul><li><p>One</p></li></ul>', "before Oneafter"],
])("R2 provenance sidebar: %s remains external", async (_name, html, expected) => {
  const { surface, editor } = await mountBasic(JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "before after" }] },
  ] }))
  act(() => editor.commands.setTextSelection(8))
  fireEvent.paste(surface, { clipboardData: clipboardOf({ "text/html": html }) })
  expect(editor.getJSON()).toEqual({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: expected }] },
  ] })
})

test("a preview click offset puts the caret on the clicked word in paragraph 2", async () => {
  const value = JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "First one" }] },
      { type: "paragraph", content: [{ type: "text", text: "Second two" }] },
    ],
  })
  render(
    <ConfirmProvider>
      <RichTextEditor value={value} onChange={() => {}} profile="full" />
    </ConfirmProvider>
  )
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  // "First one" is 1 + 9 characters; "Second " adds 1 + 7 more.
  await act(async () => {
    expect(placeRichTextCaret(surface, 18)).toBe(true)
  })
  const { $from } = editor.state.selection
  expect($from.parent.textContent).toBe("Second two")
  expect($from.parentOffset).toBe(7)
  expect(document.activeElement).toBe(surface)
})

test("the caret handler registers once per editor, not on every re-render", async () => {
  const register = vi.mocked(registerRichTextCaret)
  register.mockClear()
  const value = JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
  })
  const view = render(
    <ConfirmProvider>
      <RichTextEditor value={value} onChange={() => {}} profile="full" />
    </ConfirmProvider>
  )
  await screen.findByRole("textbox")
  expect(register).toHaveBeenCalledOnce()
  for (const label of ["First", "Second"])
    view.rerender(
      <ConfirmProvider>
        <RichTextEditor
          value={value}
          onChange={() => {}}
          profile="full"
          label={label}
        />
      </ConfirmProvider>
    )
  expect(register).toHaveBeenCalledOnce()
})

test.each([
  ["fr", "« Un lieu accueillant »"],
  ["en", "“A welcoming place”"],
] as const)("%s form and preview blockquotes share prose without changing owner punctuation", async (locale, text) => {
  const value = JSON.stringify({ type: "doc", content: [{
    type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  }] })
  const form = render(<ConfirmProvider><RichTextEditor
    value={value} profile="full" onChange={vi.fn()}
  /></ConfirmProvider>, { locale })
  const formSurface = await form.findByRole("textbox")
  expect(formSurface).toHaveClass("prose")
  expect(formSurface.querySelector("blockquote")?.textContent).toBe(text)
  const preview = render(<PreviewInlineEditor
    value={value} contract="full" fieldPath="primary.body" label="Body" className="prose"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />, { locale })
  const previewSurface = preview.container.querySelector("[contenteditable]")!
  expect(previewSurface).toHaveClass("prose")
  expect(previewSurface.querySelector("blockquote")?.textContent).toBe(text)
  preview.unmount()
  form.unmount()
})

// P12: a restored document is still an edited document. Compare the actual
// preview flush with the actual form's emissions, including link defaults.
test.each(
  (["title", "inline", "basic", "full"] as const).flatMap((contract) =>
    (["untouched", "type then undo", "mark then undo"] as const).map((sequence) =>
      ({ contract, sequence })
    )
  )
)("$contract preview flush matches the form after $sequence", blockProfile(["contact-form", "hero", "rich-text"]), async ({ contract, sequence }) => {
  const value = JSON.stringify({
    type: "doc",
    content: [{
      type: contract === "title" ? "heading" : "paragraph",
      ...(contract === "title" ? { attrs: { level: 2 } } : {}),
      content: [{
        type: "text", text: "Linked words",
        marks: contract === "title"
          ? [{ type: "italic" }]
          : [{ type: "link", attrs: { href: "https://example.com" } }],
      }],
    }],
  })
  const formChange = vi.fn()
  const previewChange = vi.fn()
  let flush: (() => void) | null = null
  // The title form's consumer shapes its paragraph editor output into a
  // heading; exercise HeadingInput rather than inventing a second adapter.
  const form = render(<ConfirmProvider>{contract === "title" ? (
    <HeadingInput value={value} label="Title" onChange={formChange} />
  ) : (
    <RichTextEditor value={value} profile={contract} contract={contract} onChange={formChange} />
  )}</ConfirmProvider>)
  const formSurface = await form.findByRole("textbox")
  const formEditor = (formSurface as HTMLElement & { editor: Editor }).editor
  const preview = render(<PreviewInlineEditor
    value={value} contract={contract} fieldPath="primary.content" label="Preview content"
    onChange={previewChange} onCancel={vi.fn()} onCommit={vi.fn()}
    onCompositionChange={vi.fn()}
    onFlushHandleChange={(next) => { flush = next }}
  />)
  const previewSurface = preview.container.querySelector<HTMLElement>("[contenteditable]")!
  const previewEditor = (previewSurface as HTMLElement & { editor: Editor }).editor
  // Exercise the page's actual dirty comparison, not a byte-equality proxy.
  // The same occurrences must survive every edit/undo comparison.
  const contact = createSampleBlock("contact-form")
  const hero = createSampleBlock("hero")
  const body = createSampleBlock("rich-text")
  const dirtySnapshot = (fieldValue: string) => {
    const blocks: Block[] = contract === "title"
      ? [{ ...contact, primary: { ...contact.primary, heading: fieldValue } }]
      : contract === "inline"
        ? [{ ...hero, primary: { ...hero.primary, description: fieldValue } }]
        : contract === "basic"
          ? [{ ...hero, primary: { ...hero.primary, description: fieldValue } }]
          : [{ ...body, primary: { body: fieldValue } }]
    return snapshotForDraft({
      title: "Page", slug: "page", pageType: "page", parentId: "",
      metaTitle: "", metaDescription: "", blocks,
      sharedFieldValues: {}, localizedFieldValues: {},
      seoNoIndex: false, seoNoFollow: false, seoOgTitle: "", seoOgDescription: "", seoOgImage: "",
    })
  }
  const baseline = dirtySnapshot(value)
  expect(dirtySnapshot(value)).toBe(baseline)
  const replacedOccurrence = JSON.parse(baseline)
  replacedOccurrence.blocks[0].id += "-replacement"
  expect(sameDraftSnapshot(baseline, JSON.stringify(replacedOccurrence))).toBe(false)
  if (sequence === "untouched") {
    // Selection-only transactions must not count as editing the document.
    act(() => previewEditor.commands.setTextSelection({ from: 1, to: 7 }))
    expect(formChange).not.toHaveBeenCalled()
  } else {
    for (const editor of [formEditor, previewEditor]) {
      act(() => {
        if (sequence === "type then undo")
          editor.commands.insertContentAt(1, "X")
        else
          editor.chain().setTextSelection({ from: 1, to: 7 }).toggleBold().run()
      })
      const changes = editor === formEditor ? formChange : previewChange
      expect(sameDraftSnapshot(baseline, dirtySnapshot(changes.mock.calls.at(-1)![0]))).toBe(false)
      act(() => { expect(editor.commands.undo()).toBe(true) })
      expect(sameDraftSnapshot(baseline, dirtySnapshot(changes.mock.calls.at(-1)![0]))).toBe(true)
      expect(editor.state.doc.textContent).toBe("Linked words")
    }
    expect(formChange).toHaveBeenCalled()
  }
  act(() => flush?.())
  expect(sameDraftSnapshot(baseline, dirtySnapshot(previewChange.mock.calls.at(-1)![0]))).toBe(true)
  expect(previewChange.mock.calls.at(-1)?.[0]).toBe(
    sequence === "untouched" ? value : formChange.mock.calls.at(-1)?.[0]
  )
  preview.unmount()
  form.unmount()
})

// Preview adapts the shared toolbar at our contract/schema seam.
test("preview buttons intersect field rules and mounted schema", () => {
  const editor = new TiptapEditor({ extensions: extensionsForContract("inline") })
  try {
    const resolvedContract = resolveFieldContract("full")
    const rules = previewToolbarRules(editor, { contract: "full", resolvedContract })
    expect(rules.marks.has("bold")).toBe(true)
    expect(rules.marks.has("code")).toBe(false)
    expect(rules.marks.has("link")).toBe(false)
    expect(rules.nodes.has("heading")).toBe(false)
    const narrowed = previewToolbarRules(editor, { contract: "inline",
      resolvedContract: { ...resolvedContract, spec: { ...resolvedContract.spec, marks: new Set(["italic"]) } } })
    expect([...narrowed.marks]).toEqual(["italic"])
    expect(previewToolbarRules(editor, { contract: "title" }).nodes.has("heading")).toBe(false)
  } finally { editor.destroy() }
})

function openParagraphStyles(trigger: HTMLElement) {
  HTMLElement.prototype.scrollIntoView ??= vi.fn()
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
}

async function chooseParagraphStyle(trigger: HTMLElement, name: string) {
  if (trigger.getAttribute("aria-expanded") !== "true") openParagraphStyles(trigger)
  await act(async () => { fireEvent.click(screen.getByRole("option", { name })) })
}

test("preview H1 reaches the mounted form and survives its next emission", async () => {
  const initial = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] }] })
  const emitted: string[] = []
  const active = vi.fn()
  function BothEditors() {
    const [value, setValue] = useState(initial)
    return <ConfirmProvider>
      <RichTextEditor value={value} profile="inline" contract="title" onChange={(next) => { emitted.push(next); setValue(next) }} />
      <PreviewInlineEditor value={value} contract="title" fieldPath="primary.title" label="Preview title" onChange={setValue} onCancel={() => {}} onCommit={() => {}} onCompositionChange={() => {}} onActiveEditorChange={active} />
    </ConfirmProvider>
  }
  const view = render(<BothEditors />)
  const form = view.getAllByRole("textbox")[0]
  const formEditor = (form as HTMLElement & { editor: Editor }).editor
  const previewEditor = active.mock.calls.at(-1)![0] as Editor
  const toolbar = render(<Toolbar editor={previewEditor} preview={active.mock.calls.at(-1)![1]} />)
  await chooseParagraphStyle(within(toolbar.container).getByRole("combobox", { name: "Paragraph style" }), "H1")
  await waitFor(() => expect(formEditor.getAttributes("heading").level).toBe(1))
  act(() => { formEditor.commands.insertContent(" edited") })
  expect(JSON.parse(emitted.at(-1)!).content[0].attrs.level).toBe(1)
})

test("title accepts whole-document replacements with a different level", async () => {
  const doc = (level: number) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Title" }] }] })
  const { editor, deliver, emitted } = await mount(doc(2), { contract: "title" })
  await deliver(doc(1))
  expect(editor.getAttributes("heading").level).toBe(1)
  act(() => { editor.commands.setContent(JSON.parse(doc(2))) })
  expect(editor.getAttributes("heading").level).toBe(2)
  expect(JSON.parse(emitted.at(-1)!).content[0].attrs.level).toBe(2)
})

test("title style-list changes can be undone and redone", async () => {
  const doc = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] }] })
  const { editor } = await mount(doc, { contract: "title" })
  const trigger = screen.getByRole("combobox", { name: "Paragraph style" })
  await chooseParagraphStyle(trigger, "H1")
  expect(editor.getAttributes("heading").level).toBe(1)
  act(() => { editor.commands.undo() })
  expect(editor.getAttributes("heading").level).toBe(2)
  act(() => { editor.commands.redo() })
  expect(editor.getAttributes("heading").level).toBe(1)
})

describe.each(["title", "basic", "full"] as const)("the level menus of a %s field", (contract) => {
  const levels = [1, 2, 3, 4, 5, 6] as const
  const saved = (editor: Editor) =>
    JSON.parse(toFieldShape(resolveFieldContract(contract), JSON.stringify(editor.getJSON())).value).content[0].attrs.level
  const headingDoc = (level: number, text: string) =>
    JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text }] }] })

  test.each(["form", "preview"] as const)("%s toolbar offers H1 to H6 and saves the level it shows", async (mode) => {
    const editor = new TiptapEditor({ extensions: extensionsForContract(contract), content: JSON.parse(headingDoc(2, "Title")) })
    const view = render(<Toolbar editor={editor} profile={contract === "title" ? "inline" : contract} contract={contract} {...(mode === "preview" ? { preview: { contract } } : {})} />)
    try {
      const trigger = view.getByRole("combobox", { name: "Paragraph style" })
      openParagraphStyles(trigger)
      expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
        ...(contract === "title" ? [] : ["Paragraph"]), ...levels.map((level) => `H${level}`),
      ])
      for (const level of levels) {
        await chooseParagraphStyle(trigger, `H${level}`)
        expect(saved(editor)).toBe(level)
        expect(trigger).toHaveTextContent(`H${level}`)
      }
    } finally { view.unmount(); editor.destroy() }
  })

  if (contract !== "title")
    test.each(levels)("slash menu gives H%s to a paragraph and keeps it on a second choice", async (level) => {
      for (const value of [slashDoc, headingDoc(level, "/")]) {
        const view = render(<ConfirmProvider><RichTextEditor value={value} profile={contract} contract={contract} onChange={() => {}} /></ConfirmProvider>)
        const editor = (await screen.findByRole("textbox") as HTMLElement & { editor: Editor }).editor
        await act(async () => { editor.commands.focus("end") })
        const menu = await screen.findByRole("menu")
        await act(async () => { fireEvent.click(within(menu).getByText(`Heading ${level}`)) })
        expect(saved(editor)).toBe(level)
        view.unmount()
      }
    })
})

test.each([["blockTitle", 2], ["itemTitle", 3]] as const)(
  "preview %s keeps chosen and edited H1 through emission and reopening",
  async (role, automaticLevel) => {
    const resolvedContract = resolveFieldContract({ contract: "title", heading: { role } })
    const doc = (level: number) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Title" }] }] })
    const change = vi.fn()
    const active = vi.fn()
    const props = { contract: "title" as const, resolvedContract, fieldPath: "primary.title", label: "Title", onChange: change, onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn(), onActiveEditorChange: active }
    const preview = render(<PreviewInlineEditor {...props} value={doc(automaticLevel)} />)
    const editor = active.mock.calls.at(-1)![0] as Editor
    const toolbar = render(<Toolbar editor={editor} preview={active.mock.calls.at(-1)![1]} />)
    await chooseParagraphStyle(toolbar.getByRole("combobox", { name: "Paragraph style" }), "H1")
    const chosen = change.mock.calls.at(-1)![0] as string
    expect(JSON.parse(chosen).content[0].attrs.level).toBe(1)
    toolbar.unmount()
    preview.unmount()
    const reopened = render(<PreviewInlineEditor {...props} value={chosen} />)
    const reopenedEditor = active.mock.calls.at(-1)![0] as Editor
    expect(reopenedEditor.getAttributes("heading").level).toBe(1)
    act(() => { reopenedEditor.commands.insertContent(" edited") })
    expect(JSON.parse(change.mock.calls.at(-1)![0]).content[0].attrs.level).toBe(1)
    reopened.unmount()
    change.mockClear()
    const automatic = render(<PreviewInlineEditor {...props} value={doc(automaticLevel)} />)
    const autoEditor = active.mock.calls.at(-1)![0] as Editor
    act(() => { autoEditor.commands.insertContent(" edited") })
    expect(JSON.parse(change.mock.calls.at(-1)![0]).content[0].attrs.level).toBe(automaticLevel)
    automatic.unmount()
  }
)

test.each([1, 2] as const)("form title level %s inherits paragraph typography", async (level) => {
  const value = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Title" }] }] })
  render(<ConfirmProvider><RichTextEditor value={value} profile="inline" contract="title" onChange={() => {}} /></ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  const headings = "[&_:is(h1,h2,h3,h4,h5,h6)]"
  for (const property of ["font-size", "font-weight", "line-height"])
    expect(surface.classList).toContain(`${headings}:[${property}:inherit]`)
  expect(surface.classList).toContain(`${headings}:my-0`)
})

test("page name hides the paragraph style list in form and preview", async () => {
  const value = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Page" }] }] })
  const form = render(<ConfirmProvider><HeadingInput value={value} label="Page" onChange={() => {}} /></ConfirmProvider>)
  await form.findByRole("textbox", { name: "Page" })
  expect(form.queryByRole("combobox", { name: "Paragraph style" })).toBeNull()
  expect(form.getByRole("button", { name: /^Bold/ })).toBeVisible()
  form.unmount()
  const active = vi.fn()
  const preview = render(<PreviewInlineEditor value={value} contract="title" fieldPath="page.heading" label="Page" onChange={() => {}} onCancel={() => {}} onCommit={() => {}} onCompositionChange={() => {}} onActiveEditorChange={active} />)
  const toolbar = render(<Toolbar editor={active.mock.calls.at(-1)![0]} preview={active.mock.calls.at(-1)![1]} />)
  expect(toolbar.queryByRole("combobox", { name: "Paragraph style" })).toBeNull()
  expect(toolbar.getByRole("button", { name: /^Bold/ })).toBeVisible()
  toolbar.unmount()
  preview.unmount()
})

test("preview Paragraph style shows the saved level and Escape returns the unchanged selection", async () => {
  const element = document.createElement("div")
  document.body.append(element)
  const editor = new TiptapEditor({ element, extensions: [...extensionsForContract("basic"), UndoRedo], content: "<p>Selected words</p>" })
  try {
    editor.commands.setTextSelection({ from: 1, to: 9 })
    const view = render(<Toolbar editor={editor} preview={{ contract: "basic" }} />)
    const toolbar = view.getByRole("toolbar", { name: "Text formatting" })
    expect(toolbar).toHaveAttribute("lang", "en")
    const trigger = view.getByRole("combobox", { name: "Paragraph style" })
    openParagraphStyles(trigger)
    await chooseParagraphStyle(trigger, "H4")
    expect(selectedHeadingLevel(editor.state)).toBe(4)
    await chooseParagraphStyle(trigger, "Paragraph")
    expect(editor.isActive("paragraph")).toBe(true)
    const focus = vi.spyOn(editor.view, "focus")
    const scrollingFocus = vi.fn()
    const commands = editor.commands
    vi.spyOn(editor, "commands", "get").mockReturnValue({ ...commands, focus: scrollingFocus })
    for (const name of ["Bold", "Strikethrough", "Undo", "Redo"]) {
      focus.mockClear()
      await act(async () => { fireEvent.click(view.getByRole("button", { name: new RegExp(`^${name}`) })) })
      expect(focus).toHaveBeenCalledWith()
    }
    await act(async () => { fireEvent.keyDown(toolbar, { key: "Escape" }) })
    expect(focus).toHaveBeenCalledWith()
    expect(scrollingFocus).not.toHaveBeenCalled()
    expect({ from: editor.state.selection.from, to: editor.state.selection.to }).toEqual({ from: 1, to: 9 })
    expect(view.queryByRole("button", { name: "Link" })).toBeNull()
    view.unmount()
  } finally { editor.destroy(); element.remove() }
})

test("preview toolbar buttons outline focus independently of focus-visible; form buttons stay unchanged", () => {
  const editor = new TiptapEditor({ extensions: extensionsForContract("inline") })
  const focusClasses = [
    "focus:outline-2",
    "focus:outline-offset-1",
    "focus:outline-ring",
    "focus:outline-solid",
  ]
  const view = render(
    <Toolbar editor={editor} profile="inline" contract="title" preview={{ contract: "title" }} />
  )
  try {
    expect(view.getByRole("button", { name: "Undo" })).toHaveClass(...focusClasses)
    view.rerender(<Toolbar editor={editor} profile="inline" contract="title" />)
    for (const className of focusClasses) {
      expect(view.getByRole("button", { name: "Undo" })).not.toHaveClass(className)
    }
  } finally {
    view.unmount()
    editor.destroy()
  }
})

test.each(["title", "inline", "basic", "full"] as const)(
  "preview toolbar follows the %s field rules without link, media or table controls",
  (contract) => {
    const editor = new TiptapEditor({
      extensions: extensionsForContract(contract),
      content: "<p>Sample text</p>",
    })
    editor.commands.setTextSelection(1)
    const view = render(<Toolbar editor={editor} preview={{ contract }} />)
    try {
      expect(view.getByRole("button", { name: /^Bold/ })).toBeInTheDocument()
      expect(view.getByRole("button", { name: /^Strikethrough/ })).toBeInTheDocument()
      const paragraphStyle = view.queryByRole("combobox", { name: "Paragraph style" })
      if (paragraphStyle) openParagraphStyles(paragraphStyle)
      expect(!!view.queryByRole("option", { name: "H2" })).toBe(contract === "title" || contract === "basic" || contract === "full")
      if (paragraphStyle) fireEvent.keyDown(document, { key: "Escape" })
      expect(!!view.queryByRole("button", { name: "Code block" })).toBe(contract === "full")
      expect(!!view.queryByRole("button", { name: /^Blockquote/ })).toBe(contract === "full")
      for (const name of [/^Link/, /^Image/, /^Table/, /^Horizontal rule/])
        expect(view.queryByRole("button", { name })).toBeNull()
      if (contract === "full") {
        const resolvedContract = resolveFieldContract("full")
        view.rerender(<Toolbar editor={editor} preview={{ contract,
          resolvedContract: { ...resolvedContract, spec: { ...resolvedContract.spec,
            nodes: new Set(["doc", "paragraph", "text"]), marks: new Set(["italic"]),
          } },
        }} />)
        expect(view.queryByRole("button", { name: /^Bold/ })).toBeNull()
        expect(view.queryByRole("button", { name: "Code block" })).toBeNull()
        expect(view.getByRole("button", { name: /^Italic/ })).toBeInTheDocument()
        const paragraphOnly = view.getByRole("combobox", { name: "Paragraph style" })
        openParagraphStyles(paragraphOnly)
        expect(view.getAllByRole("option").map((option) => option.textContent)).toEqual(["Paragraph"])
      }
    } finally { view.unmount(); editor.destroy() }
  }
)

// A2 walk 3, a11y: Sonner's 20 px close button is a 24 px target (SC 2.5.8).
test("the notice's close button carries no important modifier", async () => {
  // Sonner follows the system theme here; jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  try {
    render(<Toaster closeButton toastOptions={{ closeButtonAriaLabel: "Close" }} />)
    act(() => { toast.message("Notice") })
    const close = await screen.findByRole("button", { name: "Close" })
    expect([...close.classList].some((name) => /(^|:)!|!$/.test(name))).toBe(false)
    act(() => { toast.dismiss() })
  } finally {
    vi.unstubAllGlobals()
  }
})

// A2 owner order 2026-12-01: standard text editing in the preview, as in the
// form (field-editor.test.tsx has the form twin of this driver). Enter starts
// a paragraph, Shift+Enter breaks the line, Backspace at a paragraph start
// joins it to the one before, Undo and Redo replay each step and a
// two-paragraph paste stays two paragraphs (TipTap's defaults).
function expectStandardEditing(editor: Editor, surface: HTMLElement) {
  const texts = () => editor.getJSON().content!.map((block) =>
    (block.content ?? []).map((node) => node.type === "text" ? (node as { text?: string }).text : "\n").join(""))
  const press = (key: string, init: KeyboardEventInit = {}) => act(() => {
    editor.view.dispatch(closeHistory(editor.state.tr))
    surface.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }))
  })
  expect(texts()).toEqual(["Hello world", "Second"])
  act(() => { editor.commands.setTextSelection(6) })
  press("Enter")
  expect(texts()).toEqual(["Hello", " world", "Second"])
  press("Enter", { shiftKey: true })
  expect(texts()).toEqual(["Hello", "\n world", "Second"])
  act(() => { editor.commands.setTextSelection(8) })
  press("Backspace")
  expect(texts()).toEqual(["Hello\n world", "Second"])
  for (const expected of [["Hello", "\n world", "Second"], ["Hello", " world", "Second"], ["Hello world", "Second"]]) {
    press("z", { ctrlKey: true })
    expect(texts()).toEqual(expected)
  }
  for (const expected of [["Hello", " world", "Second"], ["Hello", "\n world", "Second"], ["Hello\n world", "Second"]]) {
    press("y", { ctrlKey: true })
    expect(texts()).toEqual(expected)
  }
  act(() => { editor.commands.focus("end") })
  act(() => {
    fireEvent.paste(surface, { clipboardData: { getData: (type: string) => type === "text/html" ? "<p>One</p><p>Two</p>" : "", types: ["text/html"] } })
  })
  expect(texts()).toEqual(["Hello\n world", "SecondOne", "Two"])
}

const twoParagraphs = JSON.stringify({ type: "doc", content: ["Hello world", "Second"].map((text) => ({
  type: "paragraph", content: [{ type: "text", text }],
})) })

test.each([
  ["an inline description", "inline"],
  ["a Rich text body", "full"],
] as const)("preview: %s edits text the standard way and saves its paragraphs", (_name, contract) => {
  const onChange = vi.fn()
  const preview = render(<PreviewInlineEditor
    value={twoParagraphs} contract={contract} resolvedContract={resolveFieldContract({ contract })}
    fieldPath="primary.body" label="Body"
    onChange={onChange} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = preview.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expectStandardEditing(editor, surface)
  expect(JSON.parse(onChange.mock.lastCall![0]).content.map((block: { type: string }) => block.type))
    .toEqual(["paragraph", "paragraph", "paragraph"])
  // An inline field's host sits in the block's own phrasing host (a Hero
  // description's <p>): it holds no p or div, so the DOM stays valid.
  if (contract === "inline") {
    expect(surface.tagName).toBe("SPAN")
    expect(surface.querySelector("p, div")).toBeNull()
  }
  preview.unmount()
})

test.each([
  ["a button label", { contract: "inline" as const, plainText: true, value: "Hello world" }],
] as const)("preview: %s stays one line on Enter and Shift+Enter", (_name, props) => {
  const preview = render(<PreviewInlineEditor
    {...props} fieldPath="primary.label" label="Label"
    onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
  />)
  const surface = preview.container.querySelector<HTMLElement>("[contenteditable]")!
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  const before = JSON.stringify(editor.getJSON())
  act(() => { editor.commands.setTextSelection(6) })
  for (const shiftKey of [false, true])
    act(() => { surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true })) })
  expect(JSON.stringify(editor.getJSON())).toBe(before)
  preview.unmount()
})

// A2 owner order 2026-12-01: an edited title or label has ONE editing
// outline around the whole field. A phrasing host is an inline block, so a
// wrapped line never draws a box of its own.
// An inline paragraphs field (a Hero description) boxes each paragraph instead.
test.each([
  ["a title", { contract: "title" as const, value: JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "A title long enough to wrap" }] }] }) }, "SPAN"],
  ["a button label", { contract: "inline" as const, plainText: true, value: "Sign up" }, "SPAN"],
] as const)("preview: %s has one editing outline around the whole field", (_name, props, tag) => {
  const preview = render(<div>
    <PreviewInlineEditor
      {...props} fieldPath="primary.field" label="Field"
      onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
    />
  </div>)
  const outlined = preview.container.querySelectorAll(".outline-ring")
  expect(outlined).toHaveLength(1)
  const host = outlined[0] as HTMLElement
  expect(host).toHaveAttribute("contenteditable", "true")
  expect(host.tagName).toBe(tag)
  if (tag === "SPAN") expect(host).toHaveClass("inline-block")
  expect(host.textContent).toBe(preview.container.textContent)
  preview.unmount()
})

// A2 owner order 2026-12-01 (9h): "for richtext i'd rather no box at all this
// is not block editor!!". A Rich text body draws no editing box: no outline
// class on its host or editor, and outline-hidden hides the browser's focus
// ring; the caret is the focus sign. Paragraph fields keep their boxes.
test("preview: a Rich text body has no editing box, paragraph fields keep theirs", () => {
  const props = { onChange: vi.fn(), onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn() }
  const preview = render(<div>
    <PreviewInlineEditor {...props} value={twoParagraphs} contract="full" fieldPath="primary.body" label="Body" />
    <p data-preview-field="primary.description">
      <PreviewInlineEditor {...props} value={twoParagraphs} contract="inline" fieldPath="primary.description" label="Description" />
    </p>
  </div>)
  const assertNoBox = () => {
    const [body, description] = [...preview.container.querySelectorAll<HTMLElement>("[data-preview-inline-editor]")]
    expect(body.tagName).toBe("DIV")
    for (const element of [body, body.parentElement!]) {
      expect(element.className).not.toMatch(/(^|\s)outline(-1|-ring)?(\s|$)/)
      expect(element.className).not.toContain("[&>span]:outline")
    }
    expect(body).toHaveClass("outline-hidden")
    expect(description).toHaveClass("[&>span]:outline-1", "[&>span]:outline-ring")
  }
  assertNoBox()
  // A label change re-sets the editor's attributes; still no box.
  preview.rerender(<div>
    <PreviewInlineEditor {...props} value={twoParagraphs} contract="full" fieldPath="primary.body" label="Body text" />
    <p data-preview-field="primary.description">
      <PreviewInlineEditor {...props} value={twoParagraphs} contract="inline" fieldPath="primary.description" label="Description" />
    </p>
  </div>)
  assertNoBox()
  preview.unmount()
})

// 9c (blocksim): an inline field host (the kit's default <span>) measures one
// line high around an inline block, so there the editor host stays inline and
// the field keeps its measured box; a block field host keeps one outline box.
test.each([
  ["an inline <span> field host", "span", false],
  ["a block <p> field host", "p", true],
] as const)("preview: %s decides the editor host's box", (_name, Parent, oneBox) => {
  const preview = render(<Parent data-preview-field="primary.body">
    <PreviewInlineEditor
      value={twoParagraphs} contract="inline" fieldPath="primary.body" label="Body"
      onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
    />
  </Parent>)
  const field = preview.container.querySelector<HTMLElement>("[data-preview-field]")!
  expect(getComputedStyle(field).display).toBe(oneBox ? "block" : "inline")
  const editors = field.querySelectorAll("[data-preview-inline-editor]")
  expect(editors).toHaveLength(1)
  expect(editors[0]).toHaveAttribute("contenteditable", "true")
  if (oneBox) expect(editors[0]).toHaveClass("inline-block")
  else expect(editors[0]).not.toHaveClass("inline-block")
  preview.unmount()
})

// A2 owner order 2026-12-01 (9g): "be consistant". In every field host, each
// paragraph of an inline paragraphs field (an empty one too) takes the box a
// title takes, and the editor element itself draws none (not even the
// browser's focus ring); a title keeps its one box on the editor element.
test.each(["span", "p"] as const)("preview: a <%s> host boxes each paragraph like a title", (Parent) => {
  const value = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "One" }] },
    { type: "paragraph" },
    { type: "paragraph", content: [{ type: "text", text: "Three" }] },
  ] })
  const title = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "A title" }] }] })
  const props = { onChange: vi.fn(), onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn() }
  const preview = render(<div>
    <Parent data-preview-field="primary.body">
      <PreviewInlineEditor {...props} value={value} contract="inline" fieldPath="primary.body" label="Body" />
    </Parent>
    <Parent data-preview-field="primary.title">
      <PreviewInlineEditor {...props} value={title} contract="title" fieldPath="primary.title" label="Title" />
    </Parent>
  </div>)
  const [body, heading] = [...preview.container.querySelectorAll<HTMLElement>("[data-preview-inline-editor]")]
  expect([...body.children].map((child) => child.tagName)).toEqual(["SPAN", "SPAN", "SPAN"])
  expect(body).toHaveClass("[&>span]:outline-1", "[&>span]:outline-ring", "outline-hidden")
  expect(body).not.toHaveClass("outline-1")
  expect(body).not.toHaveClass("outline-ring")
  expect(heading).toHaveClass("outline-1", "outline-ring")
  expect(heading.className).not.toContain("[&>span]:outline")
  expect(heading).not.toHaveClass("outline-hidden")
  preview.unmount()
})

// Review delta3 (P2): the preview shows an inline field's paragraphs as spans
// but copies them as paragraphs, so a paste into the form or the preview keeps two.
test("preview: copied paragraphs paste as two paragraphs into the form and the preview", async () => {
  const copied: Record<string, string> = {}
  const editorOf = (surface: HTMLElement) => (surface as HTMLElement & { editor: Editor }).editor
  const callbacks = { onChange: vi.fn(), onCancel: vi.fn(), onCommit: vi.fn(), onCompositionChange: vi.fn() }
  const source = render(<PreviewInlineEditor value={twoParagraphs} contract="inline" fieldPath="primary.body" label="Body" {...callbacks} />)
  const from = source.container.querySelector<HTMLElement>("[contenteditable]")!
  act(() => { editorOf(from).commands.selectAll() })
  const copy = new Event("copy", { bubbles: true, cancelable: true })
  Object.defineProperty(copy, "clipboardData", { value: {
    clearData: () => {},
    setData: (type: string, data: string) => { copied[type] = data },
  } })
  act(() => { from.dispatchEvent(copy) })
  source.unmount()
  const paragraphTexts = (editor: Editor) => (editor.getJSON().content ?? []).map((node) =>
    node.type === "paragraph" ? (node.content ?? []).map((part) => (part as { text?: string }).text ?? "").join("") : node.type)

  const form = await mountTitle(undefined, "inline")
  fireEvent.paste(form.surface, { clipboardData: clipboardOf(copied) })
  expect(paragraphTexts(form.editor)).toEqual(["Hello world", "Second"])
  cleanup()

  const target = render(<PreviewInlineEditor value="" contract="inline" fieldPath="primary.body" label="Body" {...callbacks} />)
  const into = target.container.querySelector<HTMLElement>("[contenteditable]")!
  fireEvent.paste(into, { clipboardData: clipboardOf(copied) })
  expect(paragraphTexts(editorOf(into))).toEqual(["Hello world", "Second"])
  target.unmount()
})

// Review delta3 and delta4 (P2): the public page shows an inline field's
// paragraphs two line breaks apart (lib/rich-text/static-render.tsx), and a
// Shift+Enter break as one. A click opens the preview editor in the paragraph
// it hit, at its spot there. Each hit is the DOM point a browser reports:
// inside a text node, or before the <br> that makes an empty line (Chromium,
// probed on the real markup in A2 round 9e).
type Hit = { text: (needle: string) => Text; br: (n: number) => [Node, number]; host: HTMLElement }
type BoundaryCase = [name: string, hit: (at: Hit) => [Node, number], expected: [number, number]]

/** A paragraph's text; "\n" is a Shift+Enter break. */
const inlineDoc = (paragraphs: string[]) => ({ type: "doc", content: paragraphs.map((text) => ({
  type: "paragraph",
  content: text.split("\n").flatMap((part, index) => [
    ...(index ? [{ type: "hardBreak" }] : []),
    ...(part ? [{ type: "text", text: part }] : []),
  ]),
})) })

function boundaryCases(a: string, b: string): Array<[string, string[], BoundaryCase[]]> {
  const start = (word: string, paragraph: number, offset = 0): BoundaryCase =>
    [`the start of ${word}`, (at) => [at.text(word), 0], [paragraph, offset]]
  const middle = (word: string, paragraph: number, offset = 0): BoundaryCase =>
    [`the middle of ${word}`, (at) => [at.text(word), 1], [paragraph, offset + 1]]
  const end = (word: string, paragraph: number, offset = 0): BoundaryCase =>
    [`the end of ${word}`, (at) => [at.text(word), word.length], [paragraph, offset + word.length]]
  const line = (name: string, n: number, expected: [number, number]): BoundaryCase =>
    [name, (at) => at.br(n), expected]
  const all = (word: string, paragraph: number, offset = 0) =>
    [start(word, paragraph, offset), middle(word, paragraph, offset), end(word, paragraph, offset)]
  return [
    [`${a} | ${b}`, [a, b], [
      ...all(a, 0),
      line("the line between them", 2, [1, 0]),
      ...all(b, 1),
      [`the boundary before ${b}`, (at) => [at.host, [...at.host.childNodes].indexOf(at.text(b))], [1, 0]],
    ]],
    [`${a} | empty | ${b}`, [a, "", b], [
      ...all(a, 0),
      line("the line under the first", 2, [1, 0]),
      line("the empty paragraph", 3, [1, 0]),
      line("the line under the empty paragraph", 4, [2, 0]),
      ...all(b, 2),
    ]],
    [`${a} | empty | empty | ${b}`, [a, "", "", b], [
      end(a, 0),
      line("the first empty paragraph", 3, [1, 0]),
      line("the line between the empty paragraphs", 4, [2, 0]),
      line("the second empty paragraph", 5, [2, 0]),
      line("the line under the second empty paragraph", 6, [3, 0]),
      ...all(b, 3),
    ]],
    [`empty | ${a} | ${b} | empty`, ["", a, b, ""], [
      ["the leading empty paragraph", (at) => [at.host, 0], [0, 0]],
      line("the line under it", 2, [1, 0]),
      ...all(a, 1),
      ...all(b, 2),
      line("the line under the last text", 6, [3, 0]),
      ["the trailing empty paragraph", (at) => [at.host, at.host.childNodes.length], [3, 0]],
    ]],
    [`${a} with a final line break | ${b}`, [`${a}\n`, b], [
      ...all(a, 0),
      line("the line after the break", 2, [0, a.length + 1]),
      line("the line between the paragraphs", 3, [1, 0]),
      ...all(b, 1),
    ]],
    [`${a} | ${b} after a first line break`, [a, `\n${b}`], [
      ...all(a, 0),
      line("the line between the paragraphs", 2, [1, 0]),
      line("the line before the break", 3, [1, 0]),
      ...all(b, 1, 1),
    ]],
  ]
}

describe.each([
  ["EN", "One", "Two"],
  ["FR", "Un été", "Deux"],
] as const)("preview (%s content): a click opens the inline editor where it hit", (_language, a, b) => {
  describe.each(boundaryCases(a, b))("%s", (_name, paragraphs, cases) => {
    test.each(cases)("at %s", (_case, hitAt, expected) => {
      const document_ = inlineDoc(paragraphs)
      const field = document.createElement("p")
      field.innerHTML = renderToStaticMarkup(renderStaticRichTextDocument(document_, "inline"))
      document.body.append(field)
      const editorDoc = PMNode.fromJSON(getSchema(extensionsForContract("inline")), document_)
      // The display has one position per letter and line break, as the editor
      // document has (a paragraph boundary is two positions, shown as two breaks).
      expect(field.textContent!.length + field.querySelectorAll("br").length).toBe(editorDoc.content.size - 2)
      const text = (needle: string) => {
        const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          if ((node as Text).data.includes(needle)) return node as Text
        throw new Error(`no text ${needle}`)
      }
      const br = (n: number): [Node, number] =>
        [field, [...field.childNodes].indexOf(field.querySelectorAll("br")[n - 1]!)]
      const [offsetNode, offset] = hitAt({ text, br, host: field })
      Object.defineProperty(document, "caretPositionFromPoint", {
        configurable: true,
        value: () => ({ offsetNode, offset }),
      })
      const point = readPreviewClick(field, { detail: 1, clientX: 5, clientY: 5 })
      delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint
      field.remove()
      const preview = render(<PreviewInlineEditor
        value={JSON.stringify(document_)} contract="inline" fieldPath="primary.description" label="Description"
        initialPoint={point}
        onChange={vi.fn()} onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()}
      />)
      const surface = preview.container.querySelector<HTMLElement>("[contenteditable]")!
      const { $from, empty } = (surface as HTMLElement & { editor: Editor }).editor.state.selection
      expect([$from.index(0), $from.parentOffset, empty]).toEqual([...expected, true])
      preview.unmount()
    })
  })
})

// Step 14.1b (owner 2026-12-23): only a choice in a menu changes the level of a title.
const h4Title = (text = "Our service", level = 4) =>
  JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text }] }] })

test.each(["form", "preview"] as const)("%s: typing inside the words of a link without an address keeps the link", async (mode) => {
  const sentence = (words: string, attrs: object) => ({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "text", text: "Spring sale. " },
    { type: "text", text: words, marks: [{ type: "link", attrs }] },
  ] }] })
  const value = JSON.stringify(sentence("Shop the sale", { href: "" }))
  const changes: string[] = []
  const onChange = (next: string) => { changes.push(next) }
  render(<ConfirmProvider>{mode === "form"
    ? <RichTextEditor value={value} profile="inline" onChange={onChange} />
    : <PreviewInlineEditor value={value} contract="inline" fieldPath="primary.note" label="Note" onChange={onChange} onCancel={() => {}} onCommit={() => {}} onCompositionChange={() => {}} />
  }</ConfirmProvider>)
  const { editor } = await screen.findByRole("textbox") as HTMLElement & { editor: Editor }
  edit(editor, (e) => { e.commands.setTextSelection("Spring sale. Shop".length + 1); typeText(e, " all") })
  expect(JSON.parse(changes.at(-1)!)).toEqual(sentence("Shop all the sale", expect.objectContaining({ href: "" })))
})

async function mountSavedTitle(mode: "form" | "preview", value: string) {
  const changes: string[] = []
  const onChange = (next: string) => { changes.push(next) }
  render(<ConfirmProvider>{mode === "form"
    ? <RichTextEditor value={value} profile="inline" contract="title" onChange={onChange} />
    : <PreviewInlineEditor value={value} contract="title" resolvedContract={resolveFieldContract({ contract: "title" })} fieldPath="primary.heading" label="Title" onChange={onChange} onCancel={() => {}} onCommit={() => {}} onCompositionChange={() => {}} />
  }</ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  return { surface, changes, editor: (surface as HTMLElement & { editor: Editor }).editor }
}

test.each(["form", "preview"] as const)("%s: a saved H4 title keeps H4 while typing, over a full replacement, a paste and undo", async (mode) => {
  const { surface, changes, editor } = await mountSavedTitle(mode, h4Title())
  const whole = () => editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 })
  edit(editor, (e) => e.commands.insertContentAt(e.state.doc.content.size - 1, " today"))
  expect(changes.at(-1)).toBe(h4Title("Our service today"))
  edit(editor, (e) => { whole(); typeText(e, "New words") })
  expect(changes.at(-1)).toBe(h4Title("New words"))
  for (const [type, data] of [["text/html", "<h2>Pasted</h2>"], ["text/html", "<h1>Pasted</h1>"], ["text/plain", "Pasted"]] as const) {
    edit(editor, () => { whole() })
    fireEvent.paste(surface, { clipboardData: clipboardOf({ [type]: data }) })
    expect(changes.at(-1)).toBe(h4Title("Pasted"))
    act(() => { editor.commands.undo() })
    expect(changes.at(-1)).toBe(h4Title("New words"))
  }
})

test("opening the style list of an H4 title changes nothing", async () => {
  const { surface, changes, editor } = await mountSavedTitle("form", h4Title())
  act(() => surface.focus())
  openParagraphStyles(screen.getByRole("combobox", { name: "Paragraph style" }))
  expect(screen.getByRole("option", { name: "H4" })).toHaveAttribute("aria-selected", "true")
  expect(changes).toEqual([])
  expect(editor.getAttributes("heading").level).toBe(4)
})

// Walk of step 14.1c (2026-12-24): after a choice the list button had the focus,
// so "how" typed at once chose H5 and the word was lost.
for (const field of ["title", "text"] as const)
  test.each([
    ["another level", "H5", 5],
    ["the same level again", "H4", 4],
    ["Escape", null, 4],
  ] as const)(`form, a heading in a ${field}: letters typed after %s stand at the cursor`, async (_name, option, level) => {
    const changes: string[] = []
    render(<ConfirmProvider><RichTextEditor value={h4Title("Get in touch")} onChange={(next) => { changes.push(next) }}
      {...(field === "title" ? { profile: "inline", contract: "title" } as const : { profile: "full" } as const)} /></ConfirmProvider>)
    const surface = await screen.findByRole("textbox")
    act(() => {
      surface.focus()
      ;(surface as HTMLElement & { editor: Editor }).editor.commands.setTextSelection(4)
    })
    // In a browser a frame can come before the closing event of the list.
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => { frame(0); return 0 })
    const trigger = screen.getByRole("combobox", { name: "Paragraph style" })
    openParagraphStyles(trigger)
    if (option) await chooseParagraphStyle(trigger, option)
    else fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(document.activeElement).toBe(surface))
    edit((document.activeElement as HTMLElement & { editor: Editor }).editor, (e) => typeText(e, "how"))
    expect(changes.at(-1)).toBe(h4Title("Gethow in touch", level))
  })

test.each([1, 4] as const)("a new title with start level %i opens at it", async (level) => {
  const { editor } = await mount("", { contract: "title", heading: { role: "blockTitle", level } })
  expect(editor.getAttributes("heading").level).toBe(level)
  expect(screen.getByRole("combobox", { name: "Paragraph style" })).toHaveTextContent(`H${level}`)
})

// The site owner fills a table at the end of a post and goes on writing below it.
// Nothing is added before a letter is typed (TrailingNode would save an empty paragraph).
test.each(["form", "preview"] as const)("%s: writing goes on below a table that is last in the text", async (place) => {
  const cell = (text: string) => ({ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })
  const table = { type: "table", content: [["a", "b"], ["c", "d"]].map((row) => ({ type: "tableRow", content: row.map(cell) })) }
  const value = JSON.stringify({ type: "doc", content: [table] })
  const onChange = vi.fn()
  const { container } = render(<ConfirmProvider>{place === "form"
    ? <RichTextEditor value={value} onChange={onChange} profile="full" label="Text" />
    : <PreviewInlineEditor value={value} contract="full" fieldPath="primary.content" label="Text" onChange={onChange}
        onCancel={vi.fn()} onCommit={vi.fn()} onCompositionChange={vi.fn()} onFlushHandleChange={vi.fn()} />}</ConfirmProvider>)
  const surface = await waitFor(() => container.querySelector<HTMLElement>("[contenteditable]")!)
  const { editor } = surface as HTMLElement & { editor: Editor }
  const write = (text: string) => act(() => editor.view.dispatch(editor.state.tr.insertText(text)))
  const cursorIn = (text: string) => editor.state.doc.descendants((node, pos) => {
    if (node.text === text) editor.commands.setTextSelection(pos)
  })
  const nodes = () => editor.state.doc.content.content.map((node) => `${node.type.name} ${node.textContent}`)
  // "a" is not in the last row: the cursor stays in the table.
  act(() => cursorIn("a"))
  fireEvent.keyDown(surface, { key: "ArrowDown" })
  expect(editor.state.selection.$head.depth).toBeGreaterThan(1)
  act(() => cursorIn("d"))
  fireEvent.keyDown(surface, { key: "ArrowDown" })
  expect(onChange).not.toHaveBeenCalled()
  expect(nodes()).toEqual(["table abcd"])
  write("After")
  expect(nodes()).toEqual(["table abcd", "paragraph After"])
})
