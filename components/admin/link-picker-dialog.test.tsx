import { useState } from "react"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { LinkPickerDialog } from "./link-picker-dialog"
import { RichTextEditor } from "./rich-text-editor"

const mocks = vi.hoisted(() => ({ useQuery: vi.fn() }))
vi.mock("convex/react", () => ({ useQuery: mocks.useQuery }))
vi.mock("./media-browser", () => ({
  MediaBrowser: ({ onItemClick }: { onItemClick: (media: object) => void }) => (
    <>
      <input aria-label="Search media" />
      <button onClick={() => onItemClick({ url: "/menu.pdf" })}>menu.pdf</button>
    </>
  ),
}))

const page = {
  _id: "page-1",
  slug: "shared-slug",
  localizedTitles: { en: "About us", fr: "À propos" },
}

function renderPicker(locale?: string, adminLocale: "en" | "fr" = "fr") {
  const onApply = vi.fn()
  render(
    <LinkPickerDialog
      locale={locale}
      open
      onOpenChange={vi.fn()}
      initial={{ mode: "page", pageId: null, url: "", openInNewTab: false, noFollow: false, sponsored: false, ugc: false }}
      hasExisting={false}
      onApply={onApply}
      onRemove={vi.fn()}
    />,
    { locale: adminLocale }
  )
  return onApply
}

describe("LinkPickerDialog content language", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.useQuery.mockImplementation((reference, args) => {
      if (args === "skip") return undefined
      if (getFunctionName(reference) === "cms/settings:getSiteConfig") {
        return { defaultLocale: "en" }
      }
      const title = page.localizedTitles[args.locale as "en" | "fr"]
      if (args.search && !title.toLowerCase().includes(args.search.toLowerCase())) return []
      return [{ ...page, path: args.locale === "fr" ? "/fr/a-propos" : "/about-us" }]
    })
  })

  test.each([
    ["en", "fr", "About us", "/about-us", "À propos"],
    ["fr", "en", "À propos", "/fr/a-propos", "About us"],
  ] as const)("%s content in %s admin uses its title and address", (locale, adminLocale, title, path, otherTitle) => {
    const onApply = renderPicker(locale, adminLocale)
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByText(path)).toBeInTheDocument()
    expect(screen.queryByText(otherTitle)).not.toBeInTheDocument()
    const call = mocks.useQuery.mock.calls.find(([reference, args]) =>
      getFunctionName(reference) === "cms/pages:listLinkablePages" && args !== "skip"
    )
    expect(call?.[1]).toEqual({ locale, search: "", limit: 50 })
    fireEvent.click(screen.getByRole("button", { name: `${title} ${path}` }))
    const messages = adminLocale === "fr" ? fr : en
    fireEvent.click(screen.getByRole("button", { name: messages.editor.linkDialog.add }))
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ pageId: "page-1", href: path }))
  })

  test("uses the site default when no content language was supplied", () => {
    renderPicker()
    expect(screen.getByText("About us")).toBeInTheDocument()
    expect(screen.getByText("/about-us")).toBeInTheDocument()
  })

  test("passes search to the locale-aware query", () => {
    renderPicker("en")
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "About" } })
    expect(mocks.useQuery.mock.calls.some(([reference, args]) =>
      getFunctionName(reference) === "cms/pages:listLinkablePages" &&
      args.locale === "en" && args.search === "About"
    )).toBe(true)
    expect(screen.getByText("About us")).toBeInTheDocument()
  })

  test("Escape returns focus to the link picker's plain opening button", async () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button onClick={() => setOpen(true)}>Choose link</button>
          <LinkPickerDialog
            locale="en"
            open={open}
            onOpenChange={setOpen}
            initial={null}
            hasExisting={false}
            onApply={vi.fn()}
            onRemove={vi.fn()}
          />
        </>
      )
    }
    render(<Harness />)
    const opener = screen.getByRole("button", { name: "Choose link" })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole("dialog")
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))

    fireEvent.keyDown(dialog, { key: "Escape" })

    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

// user-event is not in this repository: its press and typing, with the same rules.
// A press moves the focus only when no handler stops it; keys go to the focused field.
function press(element: HTMLElement) {
  fireEvent.pointerDown(element)
  if (fireEvent.mouseDown(element)) act(() => element.focus())
  fireEvent.pointerUp(element)
  fireEvent.mouseUp(element)
  fireEvent.click(element)
}
function type(text: string) {
  const field = document.activeElement
  if (field instanceof HTMLInputElement) fireEvent.change(field, { target: { value: text } })
}

describe("the link window opened from the text bar takes the mouse", () => {
  const t = en.editor.linkDialog
  const button = (name: string | RegExp) => screen.getByRole("button", { name })

  async function selectWords() {
    mocks.useQuery.mockImplementation((_reference, args) =>
      args === "skip" ? undefined : [{ ...page, path: "/about-us" }].filter(() => !args.search || args.search === "About")
    )
    const changes: string[] = []
    render(
      <ConfirmProvider>
        <RichTextEditor locale="en" profile="inline" value="Visit our bakery" onChange={(next) => { changes.push(next) }} />
      </ConfirmProvider>
    )
    const surface = await screen.findByRole("textbox")
    const editor = (surface as HTMLElement & { editor: Editor }).editor
    act(() => {
      surface.focus()
      editor.commands.setTextSelection({ from: 7, to: 17 })
    })
    return { surface, editor, changes }
  }

  test("External link: a click in the address field, then typing, puts the link in the text", async () => {
    const { changes } = await selectWords()
    press(button("Link"))
    const address = await screen.findByRole("textbox", { name: t.urlLabel })
    expect(button(t.add)).toBeDisabled()
    press(address)
    expect(address).toHaveFocus()
    type("https://example.com")
    expect(button(t.add)).toBeEnabled()
    press(button(t.add))
    expect(changes.at(-1)).toContain('"href":"https://example.com"')
  })

  test("Internal link: a click in the search field, then typing, finds the page", async () => {
    const { changes } = await selectWords()
    press(button("Link"))
    press(await screen.findByRole("button", { name: t.pageTab }))
    const search = screen.getByRole("searchbox", { name: t.searchLabel })
    press(search)
    expect(search).toHaveFocus()
    type("About")
    expect(mocks.useQuery.mock.calls.at(-1)?.[1]).toMatchObject({ search: "About" })
    press(button("About us /about-us"))
    press(button(t.add))
    expect(changes.at(-1)).toContain('"pageId":"page-1"')
  })

  test("Media: a click in the search field of the media window takes the focus, a file becomes the link", async () => {
    const { changes } = await selectWords()
    press(button("Link"))
    press(await screen.findByRole("button", { name: t.mediaTab }))
    press(button(t.chooseMedia))
    const search = await screen.findByRole("textbox", { name: "Search media" })
    act(() => button("menu.pdf").focus()) // the window opens with the focus in the field
    press(search)
    expect(search).toHaveFocus()
    press(button("menu.pdf"))
    press(button(t.add))
    expect(changes.at(-1)).toContain('"href":"/menu.pdf"')
  })

  test("B in the bar still leaves the focus and the selection in the text", async () => {
    const { surface, editor, changes } = await selectWords()
    press(button(/^Bold/))
    expect(surface).toHaveFocus()
    expect(editor.state.selection).toMatchObject({ from: 7, to: 17 })
    expect(changes.at(-1)).toContain('"bold"')
  })
})
