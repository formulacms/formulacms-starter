import { useRef, useState } from "react"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"

const mocks = vi.hoisted(() => ({
  markdownToPmJson: vi.fn(),
  readFileAsText: vi.fn(),
}))

vi.mock("@/lib/import/markdown-to-pmjson", () => mocks)

import { ImportMarkdownDialog } from "./import-markdown-dialog"

function Harness({
  onOpenChange,
  onImport,
  nameKind = "heading",
  initialName = "",
}: {
  onOpenChange: (open: boolean) => void
  onImport: (data: { title: string; body: string }) => void | Promise<void>
  nameKind?: "name" | "heading"
  initialName?: string
}) {
  const [open, setOpen] = useState(false)
  const returnFocusRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={returnFocusRef} onClick={() => setOpen(true)}>Import .md</button>
      <button>Background control</button>
      <ImportMarkdownDialog
        returnFocusRef={returnFocusRef}
        nameKind={nameKind}
        initialName={initialName}
        defaultName="Page importée"
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          onOpenChange(nextOpen)
        }}
        onImport={onImport}
      />
    </>
  )
}

function openDialog(props: { nameKind?: "name" | "heading"; initialName?: string } = {}) {
  const onOpenChange = vi.fn()
  const onImport = vi.fn()
  render(<Harness onOpenChange={onOpenChange} onImport={onImport} {...props} />)
  const trigger = screen.getByRole("button", { name: "Import .md" })
  trigger.focus()
  fireEvent.click(trigger)
  return { onOpenChange, onImport }
}

describe("ImportMarkdownDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.markdownToPmJson.mockReturnValue({
      title: "Pasted page",
      heading: '{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Pasted page"}]}]}',
      body: '{"type":"doc","content":[]}',
      titleExtracted: true,
    })
  })

  test("opening moves focus into the dialog and Escape returns focus to Import", async () => {
    const { onOpenChange } = openDialog()
    const dialog = screen.getByRole("dialog", { name: "Import Markdown" })
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    )

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import .md" })).toHaveFocus()
    )
  })

  test("Tab from the last enabled control loops inside the dialog", async () => {
    openDialog()
    const dialog = screen.getByRole("dialog")
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Or paste Markdown" }),
      {
        target: { value: "# Pasted page\n\nPasted body." },
      }
    )
    const lastControl = within(dialog).getByRole("button", {
      name: "Import as draft",
    })
    lastControl.focus()
    fireEvent.keyDown(lastControl, { key: "Tab", code: "Tab" })

    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true)
      expect(lastControl).not.toHaveFocus()
    })
  })

  test("Cancel closes without importing and returns focus to Import", async () => {
    const { onOpenChange, onImport } = openDialog()
    fireEvent.change(
      screen.getByRole("textbox", { name: "Or paste Markdown" }),
      {
        target: { value: "# Pasted page\n\nPasted body." },
      }
    )
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onImport).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import .md" })).toHaveFocus()
    )
  })

  test("Import as draft passes pasted Markdown to the converter and imports it", async () => {
    const { onImport } = openDialog()
    const markdown = "# Pasted page\n\nPasted body."
    const textarea = screen.getByRole("textbox", { name: "Or paste Markdown" })
    const clipboardData = {
      getData: (type: string) => (type === "text/plain" ? markdown : ""),
    }

    textarea.focus()
    fireEvent.paste(textarea, { clipboardData })
    // fireEvent does not insert clipboard text; the textarea reads onChange.
    fireEvent.change(textarea, {
      target: { value: clipboardData.getData("text/plain") },
    })
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))

    expect(mocks.markdownToPmJson).toHaveBeenCalledWith(markdown, "Page importée", false)
    expect(onImport).toHaveBeenCalledWith({
      title: "Pasted page",
      heading: '{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Pasted page"}]}]}',
      body: '{"type":"doc","content":[]}',
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  test("Import as draft passes the entered Markdown to the converter and closes", async () => {
    const { onOpenChange, onImport } = openDialog()
    const markdown = "# Pasted page\n\nPasted body."
    const textarea = screen.getByRole("textbox", { name: "Or paste Markdown" })
    fireEvent.change(textarea, { target: { value: markdown } })
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))

    expect(mocks.markdownToPmJson).toHaveBeenCalledWith(
      markdown,
      "Page importée",
      false
    )
    expect(onImport).toHaveBeenCalledWith({
      title: "Pasted page",
      heading: '{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Pasted page"}]}]}',
      body: '{"type":"doc","content":[]}',
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  test("awaits persistence, prevents a double click and dismissal, then closes on success", async () => {
    const { onImport, onOpenChange } = openDialog()
    let resolveImport!: () => void
    onImport.mockReturnValue(new Promise<void>((resolve) => { resolveImport = resolve }))
    fireEvent.change(screen.getByLabelText("Or paste Markdown"), { target: { value: "Body to save" } })
    const confirm = screen.getByRole("button", { name: "Import as draft" })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(onImport).toHaveBeenCalledOnce()
    expect(confirm).toBeDisabled()
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    await act(async () => resolveImport())
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  test("a rejected write keeps the pasted text and title, shows a fix, and allows retry", async () => {
    const { onImport, onOpenChange } = openDialog()
    onImport.mockRejectedValueOnce(new Error("write refused"))
    const markdown = "# Kept title\n\nKept body."
    fireEvent.change(screen.getByLabelText("Or paste Markdown"), { target: { value: markdown } })
    fireEvent.change(screen.getByLabelText(/Heading/), { target: { value: "Custom title" } })
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))
    await waitFor(() => expect(screen.getByText(en.editor.markdownImport.importFailed)).toBeInTheDocument())
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(screen.getByLabelText("Or paste Markdown")).toHaveValue(markdown)
    expect(screen.getByLabelText(/Heading/)).toHaveValue("Custom title")
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Import as draft" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onImport).toHaveBeenCalledTimes(2)
    expect(onImport).toHaveBeenLastCalledWith({ title: "Custom title", heading: expect.any(String), body: '{"type":"doc","content":[]}' })
  })

  test("a conversion failure keeps the text without calling persistence", async () => {
    const { onImport, onOpenChange } = openDialog()
    mocks.markdownToPmJson.mockImplementation(() => { throw new Error("invalid Markdown") })
    fireEvent.change(screen.getByLabelText("Or paste Markdown"), { target: { value: "Keep this text" } })
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))
    await waitFor(() => expect(screen.getByText(en.editor.markdownImport.parseFailed)).toBeInTheDocument())
    expect(screen.getByLabelText("Or paste Markdown")).toHaveValue("Keep this text")
    expect(onImport).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

test("a Markdown file shows its extracted Heading instead of its filename", async () => {
  mocks.markdownToPmJson.mockReturnValue({ title: "Actual heading", heading: '{"type":"doc","content":[]}', body: '{"type":"doc","content":[]}', titleExtracted: true })
  mocks.readFileAsText.mockResolvedValue("# Actual heading\n\nBody")
  openDialog()
  fireEvent.change(screen.getByLabelText("Import Markdown file"), { target: { files: [new File(["# Actual heading"], "different-file-name.md")] } })
  await waitFor(() => expect(screen.getByLabelText(/Heading/)).toHaveValue("Actual heading"))
})

describe("the first # line with the real converter", () => {
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("@/lib/import/markdown-to-pmjson")>("@/lib/import/markdown-to-pmjson")
    mocks.markdownToPmJson.mockReset().mockImplementation(actual.markdownToPmJson)
  })
  const paste = (value: string) =>
    fireEvent.change(screen.getByLabelText("Or paste Markdown"), { target: { value } })
  const blocksOf = (body: string) =>
    (JSON.parse(body).content as { type: string; attrs?: { level?: number }; content?: { text: string }[] }[])
      .map((node) => [node.type, node.attrs?.level, node.content?.[0]?.text])
  const imported = async (onImport: ReturnType<typeof vi.fn>) => {
    fireEvent.click(screen.getByRole("button", { name: "Import as draft" }))
    await waitFor(() => expect(onImport).toHaveBeenCalled())
    return onImport.mock.lastCall![0] as { title: string; body: string }
  }
  const line = ["heading", 1, "Our service"]
  const text = ["paragraph", undefined, "We bake."]

  test.each([
    ["a page keeps the line as H1 and takes its words as the name", "name", "", "# Our service\n\nWe bake.", "Our service", [line, text]],
    ["a name typed before the dialog stays", "name", "Services", "# Our service\n\nWe bake.", "Services", [line, text]],
    ["a page without the line gets the default name of its language", "name", "", "We bake.", "Page importée", [text]],
    ["a type with a Heading loses the line", "heading", "", "# Our service\n\nWe bake.", "Our service", [text]],
  ] as const)("%s", async (_what, nameKind, initialName, markdown, title, body) => {
    const { onImport } = openDialog({ nameKind, initialName })
    paste(markdown)
    const result = await imported(onImport)
    expect(result.title).toBe(title)
    expect(blocksOf(result.body)).toEqual(body)
  })

  test("a name typed in the dialog stays when the Markdown changes", async () => {
    const { onImport } = openDialog({ nameKind: "name" })
    paste("# Our service")
    fireEvent.change(screen.getByLabelText(/Page name/), { target: { value: "Services" } })
    paste("# Another line")
    expect(screen.getByLabelText(/Page name/)).toHaveValue("Services")
    expect((await imported(onImport)).title).toBe("Services")
  })
})
