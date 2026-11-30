import { useState } from "react"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { LinkPickerDialog } from "./link-picker-dialog"

const mocks = vi.hoisted(() => ({ useQuery: vi.fn() }))
vi.mock("convex/react", () => ({ useQuery: mocks.useQuery }))
vi.mock("./media-picker", () => ({ MediaPicker: () => null }))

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
