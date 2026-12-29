import { useState } from "react"
import type { Target } from "@/convex/lib/menu"
import { fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, it, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { Id } from "@/convex/_generated/dataModel"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "@/convex/lib/pilotEnvelope"
import { MenuAddressField, MenuTargetField } from "./menu-target-field"

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({ useQuery: mocks.useQuery }))

const archivedId = "page_archived" as Id<"pages">

function renderField(
  props: Partial<React.ComponentProps<typeof MenuTargetField>> = {},
  messages: typeof en = en,
  adminLocale: "en" | "fr" = "en"
) {
  return render(
    <NextIntlClientProvider locale={adminLocale} messages={messages}>
      <MenuTargetField
        value={{ type: "internal", pageId: archivedId }}
        onChange={() => {}}
        locale="fr"
        {...props}
      />
    </NextIntlClientProvider>
  )
}

beforeEach(() => {
  const pages = [
    {
      _id: archivedId,
      slug: "old-services",
      localizedTitles: { en: "Old services", fr: "Anciens services" },
      status: "archived",
      pageType: "page",
    },
    {
      _id: "page_live",
      slug: "services",
      localizedSlugs: { fr: "services-fr" },
      localizedTitles: { en: "Services", fr: "Services français" },
      status: "published",
      pageType: "page",
    },
  ]
  mocks.useQuery.mockReset().mockImplementation((reference) => {
    const name = getFunctionName(reference)
    if (name === "cms/pages:listLinkablePages") return pages
    if (name === "cms/pages:getLinkablePageSelection") {
      return { status: "available", page: pages[0] }
    }
    return undefined
  })
})

describe("MenuTargetField shared page picker", () => {
  it("does not add tab-panel stops before the controls", () => {
    renderField()
    for (const panel of screen.getAllByRole("tabpanel", { hidden: true })) {
      expect(panel).toHaveAttribute("tabindex", "-1")
    }
    fireEvent.mouseDown(screen.getByRole("tab", { name: "External link" }))
    for (const panel of screen.getAllByRole("tabpanel", { hidden: true })) {
      expect(panel).toHaveAttribute("tabindex", "-1")
    }
  })
  it("keeps the localized page title without menu state badges or warnings", () => {
    renderField()

    const picker = screen.getByRole("button", { name: /select page \(fr\)/i })
    expect(picker).toHaveTextContent("Anciens services")
    expect(picker).not.toHaveTextContent("archived")
    expect(
      screen.queryByText(/link will not appear on the site/i)
    ).not.toBeInTheDocument()
  })

  it("writes the canonical internal target selected by the shared picker", () => {
    const onChange = vi.fn()
    renderField({
      value: { type: "external", url: "https://example.com" },
      onChange,
    })

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Internal link" }))
    fireEvent.click(screen.getByRole("button", { name: /select page \(fr\)/i }))
    fireEvent.click(screen.getByRole("option", { name: /services français/i }))

    expect(onChange).toHaveBeenLastCalledWith({
      type: "internal",
      pageId: "page_live",
    })
  })

  it("renders the empty-target state in French", () => {
    renderField({ value: undefined }, fr, "fr")

    expect(
      screen.getByText("Aucune destination n’est définie pour ce lien.")
    ).toBeInTheDocument()
  })
})

it("lists only pages published in the menu language, with no unpublished badge or hint", () => {
  const page = {
    _id: archivedId,
    slug: "services",
    localizedTitles: { fr: "Services" },
    status: "published",
    pageType: "page",
    localePublicationStates: { fr: "published", en: "not_translated" },
  }
  mocks.useQuery.mockImplementation((reference) =>
    getFunctionName(reference) === "cms/pages:listLinkablePages"
      ? [page]
      : { status: "available", page }
  )
  renderField({}, fr, "fr")
  expect(mocks.useQuery).toHaveBeenCalledWith(expect.anything(), {
    locale: "fr",
    includeDrafts: false,
    limit: BOUNDED_PILOT_MAX_PAGE_COUNT,
  })
  fireEvent.click(screen.getByRole("button", { name: "Choisir une page (FR)" }))
  expect(screen.getByText("/services")).toBeTruthy()
  expect(screen.queryByText(/non publiée/)).toBeNull()
  expect(screen.queryByText(/sans lien/)).toBeNull()
})

it.each([
  [en, "en" as const, "No published pages in FR yet. Publish a page first."],
  [
    fr,
    "fr" as const,
    "Aucune page publiée en FR pour le moment. Publiez d'abord une page.",
  ],
])("explains an empty picker when no page is published (%#)", (messages, adminLocale, text) => {
  mocks.useQuery.mockImplementation((reference) =>
    getFunctionName(reference) === "cms/pages:listLinkablePages" ? [] : undefined
  )
  renderField({ value: undefined }, messages, adminLocale)
  fireEvent.mouseDown(screen.getByRole("tab", { name: messages.menus.link.page }))
  fireEvent.click(screen.getByRole("button", { name: /\(FR\)/ }))
  expect(screen.getByText(text)).toBeTruthy()
})

it("Address errors update on every change and use visible accessible labels", () => {
  function Harness() {
    const [value, setValue] = useState<Target | undefined>({
      type: "external",
      url: "",
    })
    return (
      <NextIntlClientProvider locale="en" messages={en}>
        <MenuTargetField value={value} onChange={setValue} locale="en" />
      </NextIntlClientProvider>
    )
  }
  render(<Harness />)
  const input = screen.getByRole("textbox", { name: "Address" })
  expect(screen.getByRole("alert")).toHaveTextContent(en.menus.link.urlError)
  fireEvent.change(input, { target: { value: "/" } })
  expect(input).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByRole("alert")).toHaveTextContent(en.menus.link.urlError)
  fireEvent.change(input, { target: { value: "https://example.com" } })
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByRole("checkbox", { name: "Open in a new tab" })).toBeTruthy()
})

it("pasting spaces into a French Address override inherits without a field error", () => {
  function Harness() {
    const [value, setValue] = useState<Extract<Target, { type: "external" }>>({
      type: "external",
      url: "https://partner.example.com/help",
      localizedUrls: { fr: "https://partner.example.com/aide" },
    })
    return (
      <NextIntlClientProvider locale="en" messages={en}>
        <MenuAddressField value={value} onChange={setValue} locale="fr" />
      </NextIntlClientProvider>
    )
  }
  render(<Harness />)
  const input = screen.getByRole("textbox", { name: "Address" })
  fireEvent.paste(input, { clipboardData: { getData: () => " " } })
  fireEvent.change(input, { target: { value: " " } })
  expect(input).toHaveValue(" ")
  expect(input).toHaveAttribute("aria-invalid", "false")
  expect(screen.queryByRole("alert")).toBeNull()
})

it.each([true, false])("offers no anchor chooser with allowEmpty=%s; leaves stored anchor unchanged", (allowEmpty) => {
  const onChange = vi.fn()
  const value: Target = { type: "anchor", anchor: "#retained" }
  renderField({ value, onChange, allowEmpty })
  expect(screen.queryByRole("tab", { name: /jump/i })).toBeNull()
  expect(screen.getAllByRole("tab").map((tab) => tab.getAttribute("data-state"))).toHaveLength(allowEmpty ? 3 : 2)
  expect(onChange).not.toHaveBeenCalled()
  expect(value).toEqual({ type: "anchor", anchor: "#retained" })
  fireEvent.mouseDown(screen.getByRole("tab", { name: "External link" }))
  expect(onChange).toHaveBeenCalledWith({ type: "external", url: "", openInNewTab: true })
})

it("a translated internal target is one localized line with no target controls", () => {
  renderField({ canEditTarget: false }, fr, "fr")
  expect(screen.getByText("Anciens services · Page")).toBeInTheDocument()
  expect(screen.queryByRole("tab")).not.toBeInTheDocument()
  expect(screen.queryByRole("button")).not.toBeInTheDocument()
  expect(screen.queryByText(/archivée|apparaîtra|non publiée/)).not.toBeInTheDocument()
})
