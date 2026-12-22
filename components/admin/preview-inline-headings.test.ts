// @vitest-environment jsdom
import { Editor } from "@tiptap/core"
import { expect, test, vi } from "vitest"
import { extensionsForContract } from "@/lib/rich-text/extensions"
import { paragraphStyleOptions } from "./preview-inline-headings"

test("paragraph choices deduplicate projected ranks and respect field limits without a write", () => {
  const editor = new Editor({
    extensions: extensionsForContract("full"),
    content: "<p>One line</p>",
  })
  try {
    const before = editor.getJSON()
    const dispatch = vi.fn()
    editor.on("transaction", dispatch)
    const update = vi.fn()
    editor.on("update", update)
    expect(paragraphStyleOptions(editor, 3, new Set([2, 3]))).toEqual([
      { value: "H3", rank: 2 },
    ])
    expect(editor.getJSON()).toEqual(before)
    expect(dispatch).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    // A real dispatch remains observable; detached prediction flags do not scroll.
    editor.view.dispatch(editor.state.tr.scrollIntoView())
    expect(dispatch.mock.calls.filter(([event]) => event.transaction.scrolledIntoView)).toHaveLength(1)
    editor.commands.setContent("<h2>First</h2><p>Second</p>")
    editor.commands.setTextSelection(9)
    expect(paragraphStyleOptions(editor, 3, new Set([2, 3]))).toEqual([
      { value: "H3", rank: 2 },
      { value: "H4", rank: 3 },
    ])
    expect(paragraphStyleOptions(editor, 3, new Set([2]))).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
    editor.destroy()
  }
})
