import { NextIntlClientProvider } from "next-intl"
import englishMessages from "@/messages/admin/en.json"
import { fireEvent, render as testingRender, screen, within } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
const mock = vi.hoisted(() => ({
  contract: "title",
  block: "heading",
  headingLevel: 2 as number | null,
  marks: [] as string[],
  empty: true,
  command: vi.fn(),
}))
vi.mock("./visual-tweak-store", () => ({
  useVisualTweak: () => ({
    mode: "edit",
    activeText: {
      field: { path: "primary.title", contract: mock.contract },
      block: mock.block,
      headingLevel: mock.headingLevel,
      marks: mock.marks,
      empty: mock.empty,
    },
    formatSample: mock.command,
  }),
}))
import { SimTextFormatting } from "./sim-text-formatting"
import { openInspectorSections } from "./sim-frame-test-support"
import { SimInspectorSection } from "./sim-inspector-section"

function Typography() {
  return (
    <SimInspectorSection
      name="typography"
      label="Typography"
    >
      <SimTextFormatting />
    </SimInspectorSection>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  openInspectorSections()
  mock.contract = "title"
  mock.block = "heading"
  mock.headingLevel = 2
  mock.marks = []
  mock.empty = true
  mock.command.mockClear()
})
test("Link stands after Strong where the field allows a link: off with only the cursor, on with words, pressed in a link", () => {
  mock.contract = "inline"; mock.block = "paragraph"; mock.headingLevel = null
  const { rerender } = render(<Typography />)
  const button = () => screen.getByRole("button", { name: "Link" })
  expect(button().previousElementSibling).toBe(screen.getByRole("button", { name: "Strong" }))
  expect(button()).toBeDisabled()
  mock.empty = false
  rerender(<Typography />)
  expect(button()).toBeEnabled()
  expect(button()).toHaveAttribute("aria-pressed", "false")
  fireEvent.click(button())
  expect(mock.command).toHaveBeenCalledWith("link")
  mock.marks = ["link"]; mock.empty = true
  rerender(<Typography />)
  expect(button()).toBeEnabled()
  expect(button()).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(button())
  expect(mock.command).toHaveBeenCalledTimes(2)
  mock.contract = "title"
  rerender(<Typography />)
  expect(screen.queryByRole("button", { name: "Link" })).toBeNull()
})
test("titles expose semantic marks without the removed heading badge, without body or link controls", () => {
  mock.contract = "title"
  mock.block = "heading"
  mock.headingLevel = 2
  mock.command.mockClear()
  render(
    <>
      <input aria-label="Retained focus" />
      <Typography />
    </>
  )
  expect(screen.queryByLabelText("Current text block H2")).toBeNull()
  const typography = screen.getByRole("region", { name: "Typography" })
  const character = within(typography).getByRole("region", {
    name: "Character style",
  })
  expect(
    within(character).getByRole("button", { name: "Strong" })
  ).toBeVisible()
  expect(screen.queryByRole("region", { name: "Paragraph style" })).toBeNull()
  expect(
    screen.queryByRole("heading", { name: "Text" })
  ).toBeNull()
  expect(screen.queryByRole("radiogroup", { name: "Text block" })).toBeNull()
  const emphasis = screen.getByRole("button", { name: "Emphasis" })
  expect(emphasis.querySelector("em")).toHaveTextContent("em")
  expect(emphasis).toHaveAttribute("title", "Emphasis")
  fireEvent.click(emphasis)
  expect(mock.command).toHaveBeenCalledWith("italic")
  fireEvent.click(screen.getByRole("button", { name: "Strong" }))
  expect(mock.command).toHaveBeenCalledWith("bold")
  const input = screen.getByLabelText("Retained focus")
  input.focus()
  const more = screen.getByRole("button", { name: "More text formatting" })
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true })
  fireEvent(more, down)
  expect(down.defaultPrevented).toBe(true)
  fireEvent.click(more)
  expect(screen.getByRole("dialog", { name: "Text formatting" })).toBeVisible()
  expect(document.activeElement).toBe(input)
  for (const [label, command] of [
    ["Strikethrough", "strike"],
    ["Underline", "underline"],
    ["Highlight", "highlight"],
    ["Subscript", "subscript"],
    ["Superscript", "superscript"],
  ]) {
    const control = screen.getByRole("button", { name: label })
    expect(control).toBeVisible()
    fireEvent.click(control)
    expect(mock.command).toHaveBeenCalledWith(command)
  }
  expect(screen.queryByRole("button", { name: /link/i })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Line break" }))
  expect(mock.command).toHaveBeenCalledWith("lineBreak")
})
test("plain labels have no toolbar; basic bodies offer the real paragraph style select and list buttons", () => {
  mock.contract = "plain"
  const { rerender } = render(<Typography />)
  expect(screen.queryByRole("region", { name: "Character style" })).toBeNull()
  expect(screen.queryByRole("combobox", { name: "Paragraph style" })).toBeNull()
  mock.contract = "basic"; mock.block = "paragraph"; mock.headingLevel = null
  rerender(<Typography />)
  expect(screen.getByRole("combobox", { name: "Paragraph style" })).toHaveTextContent("Paragraph")
  expect(screen.getByRole("radio", { name: "Bullets" })).toBeVisible()
  expect(screen.getByRole("radio", { name: "Numbering" })).toBeVisible()
  mock.contract = "inline"; rerender(<Typography />)
  expect(screen.queryByRole("combobox", { name: "Paragraph style" })).toBeNull()
  expect(screen.getByRole("button", { name: "Emphasis" })).toBeVisible()
})

test("paragraph style shows the heading level and offers H1 to H6", () => {
  mock.contract = "basic"; mock.block = "heading"; mock.headingLevel = 4
  render(<Typography />)
  const trigger = screen.getByRole("combobox", { name: "Paragraph style" })
  expect(trigger).toHaveTextContent("H4")
  HTMLElement.prototype.scrollIntoView ??= vi.fn()
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Paragraph", "H1", "H2", "H3", "H4", "H5", "H6"])
  fireEvent.click(screen.getByRole("option", { name: "H6" }))
  expect(mock.command).toHaveBeenCalledWith("H6")
})

test("formatting disclosures preserve independent choices across field contracts", () => {
  mock.contract = "basic"
  const { rerender } = render(<Typography />)
  fireEvent.click(
    screen.getByRole("button", { name: "Character style" })
  )
  expect(screen.queryByRole("button", { name: "Strong" })).toBeNull()
  expect(screen.getByRole("combobox", { name: "Paragraph style" })).toBeVisible()
  mock.contract = "title"
  rerender(<Typography />)
  expect(screen.queryByRole("region", { name: "Paragraph style" })).toBeNull()
  expect(
    screen.getByRole("button", { name: "Character style" })
  ).toHaveAttribute("aria-expanded", "false")
  mock.contract = "full"
  rerender(<Typography />)
  expect(screen.getByRole("combobox", { name: "Paragraph style" })).toBeVisible()
  fireEvent.click(
    screen.getByRole("button", { name: "Character style" })
  )
  expect(screen.getByRole("button", { name: "Strong" })).toBeVisible()
})

function render(ui: Parameters<typeof testingRender>[0]) {
  return testingRender(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={englishMessages}>
        {children}
      </NextIntlClientProvider>
    ),
  })
}
