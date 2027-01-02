import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { icon } from "@/convex/lib/blocks/primitives"
import { NEW_STEPS_DEF, NEW_STEPS_TYPE, stepsBlock } from "@/test-utils/icon-card-fixture"
import { FieldsEditor, IconWidget } from "./field-editor"
import { IconPicker } from "../menu/icon-picker"
import { BlockIcon } from "@/components/blocks/render-helpers"

const mediaMocks = vi.hoisted(() => ({
  files: [] as Array<Record<string, unknown>>,
  file: null as Record<string, unknown> | null,
  status: "Exhausted",
  loadMore: vi.fn(),
}))
vi.mock("convex/react", async (importOriginal) => ({
  ...await importOriginal<typeof import("convex/react")>(),
  useQuery: (_query: unknown, args: unknown) => args === "skip" ? undefined : mediaMocks.file,
  usePaginatedQuery: () => ({ results: mediaMocks.files, status: mediaMocks.status, loadMore: mediaMocks.loadMore }),
}))
vi.mock("../media-browser", () => ({ MediaBrowser: ({ onItemClick, onUploaded }: { onItemClick: (file: unknown) => void; onUploaded: (file: unknown) => void }) => <div><button onClick={() => onItemClick(mediaMocks.files[0])}>Open media</button><button onClick={() => onUploaded(mediaMocks.files[0])}>Upload media</button></div> }))
vi.mock("../media-library", async () => {
  const { Dialog, DialogContent, DialogTitle } = await import("@/components/ui/dialog")
  return { MediaDetailDialog: ({ media, initialIcon, onClose, onSaved }: { media: unknown; initialIcon: boolean; onClose: () => void; onSaved: (file: unknown, kind: string) => void }) => <Dialog open={!!media} onOpenChange={(open) => { if (!open) onClose() }}><DialogContent><DialogTitle>Details</DialogTitle><span>{initialIcon ? "Icon draft" : "Image draft"}</span><button onClick={() => onSaved(media, "icon")}>Save as icon</button></DialogContent></Dialog> }
})


beforeEach(() => { mediaMocks.status = "Exhausted"; mediaMocks.loadMore.mockClear() })

it.each(["sparse", "exhausted", "matching"])("My icons bounds automatic pages for %s searches and retains manual loading", (scenario) => {
  mediaMocks.files = Array.from({ length: scenario === "matching" ? 48 : 1 }, (_, i) => ({ _id: `m${i}`, storageId: `s${i}`, filename: `match-${i}.png`, url: "/match.png", kind: "icon", mimeType: "image/png" }))
  mediaMocks.status = scenario === "exhausted" ? "Exhausted" : "CanLoadMore"
  const { rerender } = render(<Harness />)
  const dialog = openPicker()
  fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
  search(dialog, scenario === "matching" ? "match" : "absent")
  mediaMocks.loadMore.mockClear()
  for (let i = 0; i < 12; i++) rerender(<Harness />)
  if (scenario === "sparse") {
    expect(mediaMocks.loadMore).toHaveBeenCalledTimes(9)
    fireEvent.click(within(dialog).getByRole("button", { name: "Load more" }))
    expect(mediaMocks.loadMore).toHaveBeenCalledTimes(10)
    search(dialog, "different")
    expect(mediaMocks.loadMore).toHaveBeenCalledTimes(11)
  } else expect(mediaMocks.loadMore).not.toHaveBeenCalled()
  mediaMocks.files = []
})

// The icon field widget and the shared picker dialog.
// Real cases: a site owner opens the picker from an icon field in the page
// editor side panel, searches in English or French, picks an icon or "No icon".

function Harness({
  required = false,
  showsPlaceholder,
  initial,
  onChange,
}: {
  required?: boolean
  showsPlaceholder?: boolean
  initial?: unknown
  onChange?: (value: Record<string, unknown>) => void
}) {
  const [value, setValue] = useState<Record<string, unknown>>(
    initial === undefined ? {} : { glyph: initial }
  )
  return (
    <FieldsEditor
      fields={{ glyph: required ? icon({ showsPlaceholder }) : icon().optional() }}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
      basePath="test"
      locale="en"
    />
  )
}

function openPicker(name: RegExp = /choose icon|change/i) {
  fireEvent.click(screen.getByRole("button", { name }))
  return screen.getByRole("dialog")
}

function search(dialog: HTMLElement, text: string) {
  fireEvent.change(within(dialog).getByRole("textbox"), {
    target: { value: text },
  })
}

describe("icon field", () => {
  it("case 1: the owner searches mail and picks Mail, the field shows Mail", async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const dialog = openPicker()
    expect(within(dialog).getByText("Choose an icon")).toBeInTheDocument()
    search(dialog, "mail")
    fireEvent.click(within(dialog).getByRole("button", { name: "Mail" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: "Mail" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByText("Mail")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Change" })).toHaveFocus()
    )
  })

  it("case 2: in French the owner finds an icon by its French name and keyword", () => {
    render(<Harness />, { locale: "fr" })
    const dialog = openPicker(/choisir une icône/i)
    // "Étoile" is the French name of Star; "favori" is one of its French keywords.
    search(dialog, "etoile")
    const tiles = within(dialog).getAllByRole("button", { name: /étoile/i })
    expect(tiles[0]).toHaveAttribute("aria-label", "Étoile")
    search(dialog, "favori")
    expect(
      within(dialog).getByRole("button", { name: "Étoile" })
    ).toBeInTheDocument()
    search(dialog, "zzzz")
    expect(
      within(dialog).getByText("Aucune icône ne correspond à « zzzz ».")
    ).toBeInTheDocument()
  })

  it("case 2: the English search 'star' lists Star first", () => {
    render(<Harness />)
    const dialog = openPicker()
    search(dialog, "star")
    const first = within(dialog)
      .getAllByRole("button")
      .find((button) => button.getAttribute("title"))
    expect(first).toHaveAttribute("title", "Star")
  })

  it("case 3: an optional field offers No icon and Remove, both empty the value", () => {
    const onChange = vi.fn()
    render(<Harness initial="Star" onChange={onChange} />)
    expect(screen.getByText("Star")).toBeInTheDocument()
    // Remove on the field.
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: undefined })
    expect(screen.getByRole("button", { name: "Choose icon" })).toHaveFocus()
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull()
    // "No icon" in the dialog, from a set value.
    fireEvent.click(screen.getByRole("button", { name: "Choose icon" }))
    fireEvent.click(screen.getByRole("button", { name: "Mail" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: "Mail" })
    const dialog = openPicker(/change/i)
    fireEvent.click(within(dialog).getByRole("button", { name: "No icon" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: undefined })
    expect(screen.getByRole("button", { name: "Choose icon" })).toBeInTheDocument()
  })

  it("a required icon that shows a placeholder offers Remove, which stores that the owner removed it", () => {
    const onChange = vi.fn()
    render(<Harness required showsPlaceholder initial="Mail" onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: "none" })
    expect(screen.getByText("Removed: visitors see nothing here.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull()
  })

  it("a row added to pasted steps starts with an explicit empty icon", () => {
    const onChange = vi.fn()
    const { steps, photo } = stepsBlock(NEW_STEPS_TYPE, ["Mail"]).primary as Record<string, unknown>
    const { steps: stepsField } = NEW_STEPS_DEF.primary.config.fields
    render(<FieldsEditor fields={{ steps: stepsField }} value={{ steps, photo }} onChange={onChange} basePath="primary" locale="en" />)
    fireEvent.click(screen.getByRole("button", { name: /^add/i }))
    const next = onChange.mock.lastCall![0] as { steps: { icon: unknown }[] }
    expect(next.steps.map((row) => row.icon)).toEqual(["Mail", ""])
  })

  it("case 3: a required field offers neither No icon nor Remove", () => {
    render(<Harness required initial="Star" />)
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull()
    const dialog = openPicker(/change/i)
    expect(within(dialog).queryByRole("button", { name: "No icon" })).toBeNull()
    // The current icon is marked for screen readers.
    expect(
      within(dialog).getByRole("button", { name: "Star, selected" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("case 4: a stored name that is not in the list shows as empty and the picker still opens", () => {
    const onChange = vi.fn()
    render(<Harness initial="NotAnIcon" onChange={onChange} />)
    expect(screen.getByRole("button", { name: "Choose icon" })).toBeInTheDocument()
    expect(screen.queryByText("NotAnIcon")).toBeNull()
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull()
    const dialog = openPicker()
    fireEvent.click(within(dialog).getByRole("button", { name: "Mail" }))
    expect(onChange).toHaveBeenLastCalledWith({ glyph: "Mail" })
  })

  it("lists the 311 system icons in groups with two tabs", () => {
    render(<Harness />)
    const dialog = openPicker()
    expect(within(dialog).getByText("311 icons")).toBeInTheDocument()
    expect(within(dialog).getByRole("region", { name: "System icons" })).toBeInTheDocument()
    expect(within(dialog).getByRole("heading", { name: /Social logos/ })).toBeInTheDocument()
    expect(within(dialog).getByRole("tab", { name: "My icons" })).toBeInTheDocument()
  })
  it("a pasted icon with the colour of the text keeps it when it is picked again, and gets no colour note", () => {
    const file = { _id: "m2", storageId: "s2", filename: "Pasted icon 3f9a12c4.svg", mimeType: "image/svg+xml", url: "https://cms.example.com/api/storage/s2", kind: "icon", textColour: true }
    mediaMocks.files = [file]
    mediaMocks.file = file
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const dialog = openPicker()
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    fireEvent.click(within(dialog).getByRole("button", { name: "Pasted icon 3f9a12c4 SVG" }))
    expect(onChange.mock.lastCall?.[0].glyph).toMatchObject({ storageId: "s2", textColour: true })
    expect(screen.getByText("Pasted icon 3f9a12c4.svg")).toBeInTheDocument()
    expect(screen.queryByText(/keeps its own colours/)).toBeNull()
    mediaMocks.files = []
    mediaMocks.file = null
  })

  it("picks an uploaded icon and shows its colour note", () => {
    const file = { _id: "m1", storageId: "s1", filename: "flower.svg", mimeType: "image/svg+xml", url: "/flower.svg", kind: "icon" }
    mediaMocks.files = [file]
    mediaMocks.file = file
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const dialog = openPicker()
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    const tile = within(dialog).getByRole("button", { name: "flower SVG" })
    expect(tile).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(tile)
    expect(onChange.mock.lastCall?.[0].glyph).toMatchObject({ storageId: "s1", url: "/flower.svg" })
    expect(screen.getByText("This icon keeps its own colours. Check it in light and dark mode.")).toBeInTheDocument()
    expect(screen.getByText("flower.svg")).toBeInTheDocument()
    const reopened = openPicker(/change/i)
    fireEvent.mouseDown(within(reopened).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    expect(within(reopened).getByRole("button", { name: "flower SVG, selected" })).toHaveAttribute("aria-pressed", "true")
    mediaMocks.files = []
    mediaMocks.file = null
  })

  it("renders uploaded files as images and system icons as currentColor SVGs", () => {
    const { container, rerender } = render(<BlockIcon name={{ storageId: "s1", url: "/flower.svg" }} className="size-6" />)
    expect(container.querySelector("img")).toHaveAttribute("src", "/flower.svg")
    rerender(<BlockIcon name="Star" />)
    expect(container.querySelector("svg")).toHaveAttribute("stroke", "currentColor")
    rerender(<BlockIcon name={{ storageId: "s1" }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("upload in the media window starts an Icon draft and closes both windows after saving", () => {
    const file = { _id: "m1", storageId: "s1", filename: "flower.png", mimeType: "image/png", url: "/flower.png", kind: "image" }
    mediaMocks.files = [file]
    mediaMocks.file = file
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const dialog = openPicker()
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    fireEvent.click(within(dialog).getByRole("button", { name: "Add an icon from the Media library" }))
    fireEvent.click(screen.getByRole("button", { name: "Upload media" }))
    expect(screen.getByText("Icon draft")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Save as icon" }))
    expect(onChange.mock.lastCall?.[0].glyph).toMatchObject({ storageId: "s1" })
    expect(screen.queryByRole("dialog")).toBeNull()
    mediaMocks.files = []
    mediaMocks.file = null
  })

  it("saving an existing icon in the window does not pick it", () => {
    const file = { _id: "m1", storageId: "s1", filename: "flower.png", mimeType: "image/png", url: "/flower.png", kind: "icon" }
    mediaMocks.files = [file]
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const dialog = openPicker()
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    fireEvent.click(within(dialog).getByRole("button", { name: "Add an icon from the Media library" }))
    fireEvent.click(screen.getByRole("button", { name: "Open media" }))
    fireEvent.click(screen.getByRole("button", { name: "Save as icon" }))
    expect(onChange).not.toHaveBeenCalled()
    mediaMocks.files = []
  })

  it.each(["menu", "block"])("%s icon field keeps Escape inside Media and restores both openers", async (host) => {
    const onChange = vi.fn()
    const bubbled = vi.fn()
    render(
      <div role="presentation" onKeyDown={bubbled}>
        {host === "menu" ? <IconPicker item={{ id: "contact" }} onChange={onChange} /> : <Harness onChange={onChange} />}
      </div>
    )
    const opener = screen.getByRole("button", { name: "Choose icon" })
    const picker = openPicker()
    fireEvent.mouseDown(within(picker).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    const add = within(picker).getByRole("button", { name: "Add an icon from the Media library" })
    fireEvent.click(add)
    const media = screen.getByRole("dialog", { name: "Media library" })
    const control = within(media).getByRole("button", { name: "Open media" })
    control.focus()
    fireEvent.keyDown(control, { key: "Escape" })
    await waitFor(() => expect(add).toHaveFocus())
    expect(media).not.toBeInTheDocument()
    expect(screen.getByRole("dialog")).toBe(picker)
    expect(bubbled).not.toHaveBeenCalled()
    fireEvent.keyDown(add, { key: "Escape" })
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("Escape on first focus in Media leaves the picker open", async () => {
    render(
      <div onFocus={({ target }) => {
        if (target.textContent === "Open media") fireEvent.keyDown(target, { key: "Escape" })
      }}>
        <Harness />
      </div>
    )
    const picker = openPicker()
    fireEvent.mouseDown(within(picker).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    const add = within(picker).getByRole("button", { name: "Add an icon from the Media library" })
    fireEvent.click(add)
    await waitFor(() => expect(add).toHaveFocus())
    expect(screen.getByRole("dialog")).toBe(picker)
  })

  it("Escape closes the top dialog and restores focus through the stack", async () => {
    mediaMocks.files = [{ _id: "m1", storageId: "s1", filename: "flower.png", mimeType: "image/png", url: "/flower.png", kind: "image" }]
    render(<Harness />)
    const opener = screen.getByRole("button", { name: "Choose icon" })
    opener.focus()
    const picker = openPicker()
    fireEvent.mouseDown(within(picker).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
    const mediaOpener = within(picker).getByRole("button", { name: "Add an icon from the Media library" })
    mediaOpener.focus()
    fireEvent.click(mediaOpener)
    const detailOpener = screen.getByRole("button", { name: "Open media" })
    detailOpener.focus()
    fireEvent.click(detailOpener)
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(detailOpener).toHaveFocus())
    expect(screen.getByRole("dialog", { name: "Media library" })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(mediaOpener).toHaveFocus())
    expect(screen.getByRole("dialog", { name: "Choose an icon" })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(opener).toHaveFocus())
    mediaMocks.files = []
  })

})

it("URL-only legacy IconWidget selection is carried into the shared picker without writing display state", () => {
  const legacyImage = { url: "/old.png" }
  const onChange = vi.fn()
  render(<IconWidget label="Icon" fieldPath="test.icon" optional value={legacyImage} legacyImage={legacyImage} onChange={onChange} />)
  const dialog = openPicker()
  expect(within(dialog).getByRole("button", { name: "No icon" })).toHaveAttribute("aria-pressed", "false")
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole("button", { name: "No icon" }))
  expect(onChange).toHaveBeenLastCalledWith(undefined)
})


it("fix5 case 1: the full selected name can wrap in a 340px panel", () => {
  render(<div style={{ width: 340 }}><Harness initial="ArrowRight" /></div>)
  const name = screen.getByText("Arrow right")
  expect(name).toBeVisible()
  expect(name).not.toHaveClass("truncate")
  expect(name.parentElement).toHaveClass("flex-wrap")
})
