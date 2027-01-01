import { fixtureCardsDef } from "@/test-utils/fixture-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  Object.assign((await import("@/test-utils/fixture-blocks")).fixtureCardsDef, { fieldLabels: { "items.title": {en:"Title",fr:"Titre"}, "items.body": {en:"Body",fr:"Texte"} } })
  return withFixtureBlocks(await importOriginal())
})
import { useState } from "react"
import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { screen, fireEvent, act, cleanup, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { getFunctionName } from "convex/server"
import type { Primitive } from "@/convex/lib/blocks"
import {
  group,
  boolean as booleanField,
  date,
  datetime,
  image,
  number,
  select,
  link,
  list,
  relation,
  text,
  richText,
  EMPTY_PM_DOC,
} from "@/convex/lib/blocks/primitives"
import { buildFieldDoc } from "@/convex/lib/richtext/build"
import { formatSiteDate } from "@/lib/i18n/site-date"
import { isStructuralListOperation } from "@/lib/editor-structure"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import { PageSaveRefusedError } from "@/components/admin/page-editor/lib/page-save-refused-error"
import { toast } from "@/lib/toast"
import { FieldsEditor, ListItemsEditor } from "./field-editor"
import type { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { blockDefs, installedBlockDefs } from "@/convex/lib/blocks"

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  readSite: vi.fn((): unknown => ({ status: "pending" })),
  reorder: null as ((from: number, to: number) => void) | null,
}))

vi.mock("convex/react", () => ({ useQuery: mocks.useQuery, useQuery_experimental: mocks.readSite }))
vi.mock("@/lib/use-drag-reorder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-drag-reorder")>()),
  useDragReorder: (reorder: (from: number, to: number) => void) => {
    mocks.reorder = reorder
    return { dragHandlers: () => ({}) }
  },
}))

// FieldsEditor is the descriptor-generic seam: the same
// primitive walker that renders a block's `primary` group now renders a
// content-type descriptor's shared/localized bags. These tests pin the
// interface guarantees the ContentTypeFieldsPanel and future non-block
// descriptors (C10 testimonial / faq-item) rely on.

// A synthetic descriptor field map — deliberately mixed leaf + nested group
// + list so the tests exercise recursion at depth without dragging a whole
// descriptor into scope.
function makeMockFields(): Record<string, Primitive> {
  return {
    headline: text({ placeholder: "Headline" }),
    subtitle: text({ placeholder: "Subtitle" }).optional(),
    author: group({
      name: text({ placeholder: "Name" }),
      handle: text({ placeholder: "Handle" }).optional(),
    }),
    quotes: list(
      group({
        quote: text({ placeholder: "Quote text" }),
      })
    ).optional(),
  }
}

describe("FieldsEditor", () => {
  it("renders link primitives with the shared localized page picker", () => {
    const page = {
      _id: "page_services",
      slug: "services",
      localizedSlugs: { fr: "services-fr" },
      localizedTitles: { en: "Services", fr: "Services français" },
      status: "published",
      pageType: "page",
    }
    mocks.useQuery.mockImplementation((reference) => {
      const name = getFunctionName(reference)
      if (name === "cms/pages:listLinkablePages") return [page]
      if (name === "cms/pages:getLinkablePageSelection") {
        return { status: "available", page }
      }
      return undefined
    })

    render(
      <FieldsEditor
        fields={{ destination: link() }}
        value={{ destination: { type: "internal", pageId: "page_services" } }}
        onChange={() => {}}
        basePath="test"
        locale="fr"
      />
    )

    expect(
      screen.getByRole("button", { name: /services français/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: "/services" })).toBeNull()
  })

  it("shows relation candidates with their resolved title, address and state, and searches by title", () => {
    const candidates = [
      {
        _id: "page_guide",
        slug: "guide",
        localizedSlugs: { fr: "guide-fr" },
        localizedTitles: { fr: "Le guide complet" },
        localePublicationStates: { fr: "draft" },
        status: "draft",
        pageType: "page",
      },
      {
        _id: "page_cible",
        slug: "cible",
        localizedTitles: { fr: "Cible publiée" },
        localePublicationStates: { fr: "published" },
        status: "published",
        pageType: "page",
      },
    ]
    mocks.useQuery.mockImplementation((reference) =>
      getFunctionName(reference) === "cms/pages:listRelationCandidates"
        ? candidates
        : undefined
    )

    render(
      <FieldsEditor
        fields={{ target: relation({ pageTypes: ["page"] }) }}
        value={{}}
        onChange={() => {}}
        basePath="test"
        locale="fr"
      />
    )

    const guide = screen.getByRole("button", { name: /Le guide complet/ })
    expect(guide).toHaveTextContent("/guide-fr")
    expect(guide).toHaveTextContent("draft")
    expect(screen.getByRole("button", { name: /Cible publiée/ })).toHaveTextContent(
      "published"
    )

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "complet" },
    })
    expect(screen.getByRole("button", { name: /Le guide complet/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Cible publiée/ })).toBeNull()
  })

  it("renders one input per declared leaf field", () => {
    render(
      <FieldsEditor
        fields={{ headline: text(), subtitle: text().optional() }}
        value={{ headline: "hello", subtitle: "world" }}
        onChange={() => {}}
        basePath="test"
        locale="en"
      />
    )
    expect(screen.getByDisplayValue("hello")).toBeInTheDocument()
    expect(screen.getByDisplayValue("world")).toBeInTheDocument()
  })

  it("propagates edits through onChange with the full bag", () => {
    const onChange = vi.fn<(value: Record<string, unknown>) => void>()
    render(
      <FieldsEditor
        fields={{ headline: text(), subtitle: text().optional() }}
        value={{ headline: "before", subtitle: "kept" }}
        onChange={onChange}
        basePath="test"
        locale="en"
      />
    )
    fireEvent.change(screen.getByDisplayValue("before"), {
      target: { value: "after" },
    })
    expect(onChange).toHaveBeenCalledWith({
      headline: "after",
      subtitle: "kept",
    })
  })

  it("emits undefined for an optional field cleared to empty (clearing works)", () => {
    const onChange = vi.fn<(value: Record<string, unknown>) => void>()
    render(
      <FieldsEditor
        fields={{
          headline: text(),
          subtitle: text().optional(),
        }}
        value={{ headline: "kept", subtitle: "wipe me" }}
        onChange={onChange}
        basePath="test"
        locale="en"
      />
    )
    fireEvent.change(screen.getByDisplayValue("wipe me"), {
      target: { value: "" },
    })
    expect(onChange).toHaveBeenCalledWith({
      headline: "kept",
      subtitle: undefined,
    })
  })

  it.each([
    // The grey box, the image field's definition default (Q5).
    ["required", false, image().default],
    ["optional", true, undefined],
  ] as const)(
    "a removed %s image leaves a value the draft can save",
    (_kind, optional, expected) => {
      const onChange = vi.fn<(value: Record<string, unknown>) => void>()
      render(
        <FieldsEditor
          fields={{ cover: optional ? image().optional() : image() }}
          value={{ cover: { url: "/cover.jpg", alt: "Cover" } }}
          onChange={onChange}
          basePath="test"
          locale="en"
        />
      )
      fireEvent.click(screen.getByRole("button", { name: "Remove image" }))
      expect(onChange).toHaveBeenCalledWith({ cover: expected })
    }
  )

  it("recurses into nested group / list primitives", () => {
    render(
      <FieldsEditor
        fields={makeMockFields()}
        value={{
          headline: "H",
          author: { name: "Ada", handle: "@ada" },
          quotes: [{ quote: "Q1" }, { quote: "Q2" }],
        }}
        onChange={() => {}}
        basePath="test"
        locale="en"
      />
    )
    // Leaf at root.
    expect(screen.getByDisplayValue("H")).toBeInTheDocument()
    // Leaves nested inside a group.
    expect(screen.getByDisplayValue("Ada")).toBeInTheDocument()
    expect(screen.getByDisplayValue("@ada")).toBeInTheDocument()
    // Leaves nested inside a list of groups.
    expect(screen.getByDisplayValue("Q1")).toBeInTheDocument()
    expect(screen.getByDisplayValue("Q2")).toBeInTheDocument()
  })

  it("threads dir prop onto the wrapper (idiomatic HTML — inputs inherit direction)", () => {
    const { container } = render(
      <FieldsEditor
        fields={{ headline: text() }}
        value={{ headline: "بحث" }}
        onChange={() => {}}
        basePath="test"
        locale="ar"
        dir="rtl"
      />
    )
    const wrapper = container.firstElementChild
    expect(wrapper).not.toBeNull()
    expect(wrapper).toHaveAttribute("dir", "rtl")
  })

  it("defaults dir to ltr when unspecified", () => {
    const { container } = render(
      <FieldsEditor
        fields={{ headline: text() }}
        value={{ headline: "hi" }}
        onChange={() => {}}
        basePath="test"
        locale="en"
      />
    )
    expect(container.firstElementChild).toHaveAttribute("dir", "ltr")
  })

  it.each([
    ["a refused Save stays quiet", new PageSaveRefusedError(), 0],
    ["another failure still reports", new Error("route down"), 1],
  ])("translate: %s", blockProfile([]), async (_name, failure, toasts) => {
    const toastError = vi.spyOn(toast, "error").mockReturnValue("")
    toastError.mockClear()
    const run = vi.fn(async () => {
      throw failure
    })
    render(
      <ConfirmProvider>
        <FieldsEditor
          fields={{ label: text() }}
          value={{ label: "" }}
          sourceValues={{ label: "Source" }}
          onChange={vi.fn()}
          basePath="items.0"
          locale="fr"
          blockType="fixture-cards"
          translate={{
            sourceLocale: "en",
            supportsPlainText: true,
            supportsRichText: false,
            run,
          }}
        />
      </ConfirmProvider>
    )
    vi.spyOn(console, "error").mockImplementation(() => {})
    fireEvent.click(screen.getByRole("button", { name: /translate/i }))
    await waitFor(() => expect(run).toHaveBeenCalledOnce())
    await act(async () => {})
    expect(toastError).toHaveBeenCalledTimes(toasts)
    toastError.mockRestore()
  })

  it("offers no AI action and no copy of the other language at the sentence of a consent, and does so at other rich text", blockProfile([]), () => {
    const ai = { sourceLocale: "en", supportsPlainText: true, supportsRichText: true, run: vi.fn() }, source = JSON.stringify(buildFieldDoc("I agree", "inline"))
    const actions = (def: Primitive) => {
      const { container, unmount } = render(<ConfirmProvider><FieldsEditor fields={{ sentence: def }} value={{ sentence: EMPTY_PM_DOC }} sourceValues={{ sentence: source }} onChange={vi.fn()} basePath="primary" locale="fr" blockType="fixture-cards" translate={ai} /></ConfirmProvider>)
      const found = within(container).queryAllByRole("button", { name: /translate/i }).length
      unmount()
      return found
    }
    expect(actions(richText({ contract: "inline" }))).toBeGreaterThan(0)
    expect(actions(richText({ contract: "inline", consent: true }))).toBe(0)
  })

  it("tolerates an undefined value bag by treating it as empty (no throw)", () => {
    expect(() =>
      render(
        <FieldsEditor
          fields={{ headline: text().optional() }}
          value={undefined}
          onChange={() => {}}
          basePath="test"
          locale="en"
        />
      )
    ).not.toThrow()
  })
})

it("NEW carries an explicit structural signal through the real nested widget for identical primitive reorder", () => {
  const onChange = vi.fn()
  const original = { quotes: ["equal", "equal"] }
  render(
    <FieldsEditor
      fields={{ quotes: list(text()) }}
      value={original}
      onChange={onChange}
      basePath="primary"
      locale="en"
    />
  )
  act(() => mocks.reorder!(0, 1))
  const next = onChange.mock.calls[0][0]
  expect(JSON.stringify(next)).toBe(JSON.stringify(original))
  expect(isStructuralListOperation(next.quotes)).toBe(true)
  expect(next.quotes).not.toBe(original.quotes)
})

// The arrows of list rows, used from the keyboard. The browser turns Enter and
// Space on a focused button into a click; jsdom does not, so `press` clicks.
describe("list rows move with the up and down arrows", () => {
  // jsdom has no layout, so it has no scrollIntoView.
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  })

  const arrow = (name: string) => screen.getByRole("button", { name })
  const press = () => fireEvent.click(document.activeElement!)

  /** Keeps the list as the page editor does; returns every change. */
  function renderList(field: Primitive, initial: unknown[]) {
    const changes: unknown[][] = []
    function Harness() {
      const [value, setValue] = useState<Record<string, unknown>>({ people: initial })
      return <FieldsEditor fields={{ people: field }} value={value} basePath="primary" locale="en"
        onChange={(next) => { changes.push(next.people as unknown[]); setValue(next) }} />
    }
    render(<Harness />)
    return changes
  }

  it("moves a row down twice and up again with its data and id, and keeps the focus on the pressed arrow", () => {
    const [ana, ben, cleo] = [
      { itemId: "a", name: "Ana", job: "Baker" },
      { itemId: "b", name: "Ben", job: "Cook" },
      { itemId: "c", name: "Cleo", job: "Host" },
    ]
    const changes = renderList(list(group({ name: text(), job: text() })), [ana, ben, cleo])
    arrow("Move People 1 down").focus()
    press()
    expect(changes.at(-1)).toEqual([ben, ana, cleo])
    expect(arrow("Move People 2 down")).toHaveFocus()
    press()
    expect(changes.at(-1)).toEqual([ben, cleo, ana])
    expect(arrow("Move People 3 down")).toHaveFocus()
    arrow("Move People 3 up").focus()
    press()
    expect(changes.at(-1)).toEqual([ben, ana, cleo])
    expect(arrow("Move People 2 up")).toHaveFocus()
    expect(screen.getAllByRole("textbox", { name: "Name" }).map((box) => (box as HTMLInputElement).value))
      .toEqual(["Ben", "Ana", "Cleo"])
  })

  it("follows the moved place when plain text rows are equal", () => {
    const changes = renderList(list(text()), ["Same", "Same", "Last"])
    arrow("Move People 1 down").focus()
    press()
    expect(changes.at(-1)).toEqual(["Same", "Same", "Last"])
    expect(isStructuralListOperation(changes.at(-1)!)).toBe(true)
    expect(arrow("Move People 2 down")).toHaveFocus()
    press()
    expect(changes.at(-1)).toEqual(["Same", "Last", "Same"])
    expect(arrow("Move People 3 down")).toHaveFocus()
  })

  it("does nothing at the first and last row and keeps the focus; a single row has both arrows disabled", () => {
    const changes = renderList(list(text()), ["One", "Two"])
    for (const name of ["Move People 1 up", "Move People 2 down"]) {
      arrow(name).focus()
      press()
      expect(arrow(name)).toHaveFocus()
      expect(arrow(name)).toHaveAttribute("aria-disabled", "true")
    }
    expect(changes).toEqual([])
    cleanup()
    renderList(list(text()), ["One"])
    expect(arrow("Move People 1 up")).toBeDisabled()
    expect(arrow("Move People 1 down")).toBeDisabled()
  })

  it("moves only its own level when a list is inside a list row", () => {
    const [bread, cake] = [
      { itemId: "bread", tags: ["rye", "spelt"] },
      { itemId: "cake", tags: ["lemon", "plum"] },
    ]
    const changes = renderList(list(group({ tags: list(text()) })), [bread, cake])
    screen.getAllByRole("button", { name: "Move Tags 1 down" })[1].focus()
    press()
    expect(changes.at(-1)).toEqual([bread, { ...cake, tags: ["plum", "lemon"] }])
    expect(screen.getAllByRole("button", { name: "Move Tags 2 down" })[1]).toHaveFocus()
    arrow("Move People 1 down").focus()
    press()
    expect(changes.at(-1)).toEqual([{ ...cake, tags: ["plum", "lemon"] }, bread])
    expect(arrow("Move People 2 down")).toHaveFocus()
  })
})

// Owner 2026-11-03/04: a title field is edited with the title contract. The
// field editor hands that contract to the rich-text editor, so Enter, paste and
// the toolbar follow it, while description fields keep today's behaviour.
describe("title and description rich-text fields", () => {
  const titleField = richText({ contract: "title", heading: { role: "blockTitle" } })
  const basicField = richText({ contract: "basic" })

  it("a title field's toolbar has no Link button and only Shift+Enter breaks the line", async () => {
    const onChange = vi.fn<(value: Record<string, unknown>) => void>()
    render(
      <ConfirmProvider>
        <FieldsEditor
          fields={{ title: titleField }}
          value={{ title: "" }}
          onChange={onChange}
          basePath="primary"
          locale="en"
        />
      </ConfirmProvider>
    )
    const surface = await screen.findByRole("textbox")
    expect(screen.queryByTitle("Link")).toBeNull()
    expect(screen.getByTitle(/bold/i)).toBeInTheDocument()
    const editor = (surface as HTMLElement & { editor: import("@tiptap/core").Editor }).editor
    act(() => {
      editor.commands.insertContent("ab")
      editor.commands.setTextSelection(2)
    })
    fireEvent.keyDown(surface, { key: "Enter" })
    fireEvent.keyDown(surface, { key: "Enter", shiftKey: true })
    const json = JSON.stringify(editor.getJSON())
    // Shift+Enter alone adds the break; Enter adds nothing.
    expect(json.split('"hardBreak"').length - 1).toBe(1)
    // A title is one heading node (H1 choice, 2026-12-09).
    expect(json.split('"type":"heading"').length - 1).toBe(1)
    expect(json.split('"type":"paragraph"').length - 1).toBe(0)
    expect(editor.state.doc.textContent).toBe("ab")
  })

  it("a description field keeps the Link button and paragraph Enter", async () => {
    render(
      <ConfirmProvider>
        <FieldsEditor
          fields={{ description: basicField }}
          value={{ description: "" }}
          onChange={vi.fn()}
          basePath="primary"
          locale="en"
        />
      </ConfirmProvider>
    )
    const surface = await screen.findByRole("textbox")
    expect(screen.getByTitle("Link")).toBeInTheDocument()
    const editor = (surface as HTMLElement & { editor: import("@tiptap/core").Editor }).editor
    act(() => {
      editor.commands.insertContent("ab")
      editor.commands.setTextSelection(2)
    })
    fireEvent.keyDown(surface, { key: "Enter" })
    expect(JSON.stringify(editor.getJSON()).split('"type":"paragraph"').length - 1).toBe(2)
  })

  // Release 0.5.9 unit 2: only a field that FormulaCMS marked has the small editor.
  it.each<[string, { profile: "inline"; smallEditor?: true }, string[], string]>([
    ["with the mark", { profile: "inline", smallEditor: true }, ["Bold", "Italic", "Link"], "min-h-11"],
    ["without the mark", { profile: "inline" }, ["Undo", "Redo", "Bold", "Italic", "Underline", "Strikethrough", "Highlight", "Subscript", "Superscript", "Link"], "min-h-[8rem]"],
  ])("a short text %s has its own editor, and keeps the marks that it does not show", async (_name, config, buttons, height) => {
    const onChange = vi.fn()
    const words = (...marks: string[]) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Open daily", marks: marks.map(type => ({ type })) }] }] })
    const { container } = render(
      <ConfirmProvider>
        <FieldsEditor fields={{ note: richText(config) }} value={{ note: JSON.stringify(words("underline")) }} onChange={onChange} basePath="primary" locale="en" />
      </ConfirmProvider>
    )
    const surface = await screen.findByRole("textbox")
    expect(surface).toHaveClass(height)
    expect([...container.querySelectorAll("button[title]")].map(button => button.getAttribute("title")!.replace(/ \(.*/, ""))).toEqual(buttons)
    expect(screen.queryByRole("combobox")).toEqual(config.smallEditor ? null : expect.anything())
    const { editor } = surface as HTMLElement & { editor: import("@tiptap/core").Editor }
    act(() => { editor.commands.selectAll() })
    fireEvent.click(screen.getByTitle(/^Bold/))
    expect(JSON.parse(onChange.mock.lastCall![0].note)).toEqual(words("bold", "underline"))
  })
})


describe("ED3 editable draft identity and numbers", () => {
  it("R2 keeps missing and duplicate row DOM identity through first edit and reorder", () => {
    const original = [{ name: "Missing" }, { itemId: "dup", name: "First" }, { itemId: "dup", name: "Second" }]
    let saved: Record<string, unknown> = {}
    function Harness() {
      const [value, setValue] = useState({ rows: original })
      return <FieldsEditor fields={{ rows: list(group({ name: text({ placeholder: "Row name" }) })) }} value={value} onChange={(next) => { saved = next; setValue(next as typeof value) }} basePath="primary" locale="en" />
    }
    render(<Harness />)
    const rows = screen.getAllByPlaceholderText("Row name")
    rows[0].focus()
    fireEvent.change(rows[0], { target: { value: "Edited" } })
    expect(screen.getByDisplayValue("Edited")).toBe(rows[0])
    expect(document.activeElement).toBe(rows[0])
    expect((saved.rows as Array<{ itemId: string }>)[0].itemId).toBeTruthy()
    act(() => mocks.reorder!(1, 2))
    expect(screen.getByDisplayValue("First")).toBe(rows[1])
    expect(screen.getByDisplayValue("Second")).toBe(rows[2])
    fireEvent.change(rows[2], { target: { value: "Second edited" } })
    expect(screen.getByDisplayValue("Second edited")).toBe(rows[2])
    expect(original).toEqual([{ name: "Missing" }, { itemId: "dup", name: "First" }, { itemId: "dup", name: "Second" }])
  })

  it.each([false, true])("number buffers empty input until blur (optional=%s) and never emits NaN", (optional) => {
    const writes: unknown[] = []
    function Harness() {
      const [value, setValue] = useState<Record<string, unknown>>({ amount: 12 })
      const def = number({ default: 7, step: 0.1 })
      return <FieldsEditor fields={{ amount: optional ? def.optional() : def }} value={value} onChange={(next) => { writes.push(next.amount); setValue(next) }} basePath="primary" locale="en" />
    }
    render(<Harness />)
    const input = screen.getByRole("spinbutton")
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: "" } })
    expect(input).toHaveValue(null)
    expect(writes).toEqual([])
    fireEvent.change(input, { target: { value: "-1.5" } })
    expect(writes).toEqual([-1.5])
    fireEvent.change(input, { target: { value: "" } })
    expect(writes).toEqual([-1.5])
    fireEvent.blur(input)
    expect(writes).toEqual([-1.5, undefined])
    expect(writes.some((value) => typeof value === "number" && Number.isNaN(value))).toBe(false)
  })
})


it("R2 accepts absent optional lists and re-renders without a repair loop", () => {
  const fields = { rows: list(group({ name: text() })).optional() }
  expect(() => {
    const view = render(<FieldsEditor fields={fields} value={undefined} onChange={() => {}} basePath="primary" locale="en" />)
    view.rerender(<FieldsEditor fields={fields} value={{}} onChange={() => {}} basePath="primary" locale="en" />)
  }).not.toThrow()
})


it.each(["-", "1.", "NaN", "Infinity"])("number treats native-sanitized incomplete %s as local input until blur", (raw) => {
  const writes = vi.fn()
  render(<FieldsEditor fields={{ amount: number({ default: 7 }) }} value={{ amount: 12 }} onChange={writes} basePath="primary" locale="en" />)
  const input = screen.getByRole("spinbutton")
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: raw } })
  expect(writes).not.toHaveBeenCalled()
  expect(input).toHaveValue(null)
  fireEvent.blur(input)
  // An empty number stays empty: nobody typed 7.
  expect(writes).toHaveBeenCalledWith({ amount: undefined })
})


it("R6/R7 fields link stable native labels, selects and the rich-text editable name", async () => {
  const fields = { headline: text().optional(), summary: text({ multiline: true }), amount: number({ default: 0 }), date: date(), timestamp: datetime(), choice: select({ options: ["one", "two"], default: "one" }), destination: link().optional(), body: richText({ profile: "basic" }).optional() }
  const value = { headline: "Text", summary: "Summary", amount: 1, date: "2026-11-08", timestamp: "2026-11-08T12:00:00Z", choice: "one", destination: { type: "none" }, body: "" }
  const view = render(<ConfirmProvider><FieldsEditor fields={fields} value={value} onChange={() => {}} basePath="primary" locale="en" /></ConfirmProvider>)
  const input = view.getByRole("textbox", { name: "Headline" })
  const label = Array.from(view.container.querySelectorAll("label")).find((node) => node.textContent === "Headline")!
  expect(label.htmlFor).toBeTruthy()
  expect(label.htmlFor).toBe(input.id)
  expect(view.getByRole("combobox", { name: "Choice" })).toBeInTheDocument()
  expect(view.getByRole("combobox", { name: "Destination" })).toBeInTheDocument()
  const rich = await view.findByRole("textbox", { name: "Body" })
  expect(rich).toHaveAttribute("aria-multiline", "true")
  expect(rich).toHaveAccessibleName("Body")
  const nativeControls = view.container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")
  expect(nativeControls).toHaveLength(7)
  for (const control of nativeControls) {
    expect(control.labels).toHaveLength(1)
    expect(control.closest("label")).toBeNull()
  }
  const id = input.id
  view.rerender(<ConfirmProvider><FieldsEditor fields={fields} value={value} onChange={() => {}} basePath="primary" locale="en" /></ConfirmProvider>)
  expect(view.getByRole("textbox", { name: "Headline" }).id).toBe(id)
})


it("R7 both native select surfaces reuse their visible field names", () => {
  const view = render(<FieldsEditor fields={{ choice: select({ options: ["one", "two"], default: "one" }), destination: link().optional() }} value={{ choice: "one", destination: { type: "none" } }} onChange={() => {}} basePath="primary" locale="en" />)
  expect(view.getByRole("combobox", { name: "Choice" })).toBeInTheDocument()
  expect(view.getByRole("combobox", { name: "Destination" })).toBeInTheDocument()
})


it.each([
  ["default", {}],
  ["custom with description", { label: "Promote to front", description: "Shown first" }],
])("R6 boolean %s label names its checkbox exactly once", (_case, config) => {
  const fields = { featured: booleanField({ default: false, ...config }) }
  const view = render(<FieldsEditor fields={fields} value={{ featured: false }} onChange={() => {}} basePath="primary" locale="en" />)
  const checkbox = view.getByRole("checkbox") as HTMLInputElement
  if (_case === "default") {
    expect(checkbox).toHaveAccessibleName("Featured")
  } else {
    // dom-accessibility-api 0.6.3 accessible-name-and-description.js:258–261: the separator depends on computed display; jsdom has no Tailwind CSS.
    expect(checkbox).toHaveAccessibleName(/^Promote to front\s?Shown first$/)
  }
  expect(checkbox.labels).toHaveLength(1)
  expect(view.getByRole("group", { name: "Featured" })).toContainElement(checkbox)
})

// A2 owner order 2026-12-01: standard text editing in every multi-paragraph
// field. Enter starts a paragraph, Shift+Enter breaks the line, Backspace at
// a paragraph start joins it to the one before, Undo and Redo replay each
// step and a two-paragraph paste stays two paragraphs (TipTap's defaults).
const twoParagraphs = JSON.stringify({ type: "doc", content: ["Hello world", "Second"].map((text) => ({
  type: "paragraph", content: [{ type: "text", text }],
})) })
/** Every shipped block's inline rich-text field (the Hero description, when installed). */
const shippedInlineFields = Object.entries(installedBlockDefs).flatMap(([type, def]) =>
  Object.entries(((def as { primary?: Primitive }).primary?.config.fields ?? {}) as Record<string, Primitive>)
    .filter(([, field]) => field.kind === "richText" && (field.config as { contract?: string }).contract === "inline")
    .map(([name, field]) => [`the ${type} ${name} field`, field] as const))
it.each([
  ...shippedInlineFields,
  ["a Rich text body", richText({ contract: "full" })],
] as const)("form: %s edits text the standard way", blockProfile([]), async (_name, def) => {
  const values: string[] = []
  function Host() {
    const [value, setValue] = useState<Record<string, unknown>>({ body: twoParagraphs })
    return <FieldsEditor fields={{ body: def }} value={value} basePath="primary" locale="en"
      onChange={(next) => { values.push(String(next.body)); setValue(next) }} />
  }
  render(<ConfirmProvider><Host /></ConfirmProvider>)
  const surface = await screen.findByRole("textbox")
  const editor = (surface as HTMLElement & { editor: Editor }).editor
  expectStandardEditing(editor, surface)
  expect(JSON.parse(values.at(-1)!).content).toHaveLength(3)
})

/** Drives one editor through the standard editing steps; rich-text-editor.test.tsx has its preview twin. */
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

describe("Required mark on block fields", () => {
  const marks = (container: HTMLElement) =>
    Object.fromEntries(
      [...container.querySelectorAll("label")].flatMap((label) => {
        const name = label.firstChild?.textContent?.trim()
        if (!name) return []
        const star = label.querySelector("[aria-hidden]")
        const spoken = label.querySelector(".sr-only")?.textContent
        return [[name, star?.textContent === "*" ? spoken : null]]
      })
    )

  it.each([
    ["en", "required", { eyebrow: "Eyebrow", description: "Description", image: "Image" }],
    ["fr", "obligatoire", { eyebrow: "Surtitre", description: "Description", image: "Image" }],
  ] as const)(
    "%s marks the Hero fields that Publish asks for, not the optional Eyebrow and its link label",
    blockProfile(["hero"]),
    (locale, spoken, names) => {
      const def = installedBlockDefs.hero
      const sample = def.preview.primary
      const { container } = render(
        <ConfirmProvider>
          <FieldsEditor
            fields={def.primary.config.fields as Record<string, Primitive>}
            value={sample}
            onChange={vi.fn()}
            basePath="primary"
            locale="en"
            blockType="hero"
          />
        </ConfirmProvider>,
        { locale }
      )
      const shown = marks(container)
      expect(shown[names.eyebrow]).toBeNull()
      expect(shown[names.description]).toBe(spoken)
      expect(shown[names.image]).toBe(spoken)
      expect(
        Object.entries(shown).filter(([, mark]) => mark).map(([name]) => name)
      ).toEqual([
        locale === "en" ? "Eyebrow Link" : "Lien du surtitre",
        names.description, names.image])
    }
  )

  it("2026-12-23: a list and every editorial row field but its title are marked required", blockProfile(["contact-form"]), () => {
    const def = fixtureCardsDef
    const { container } = render(
      <ConfirmProvider>
        <ListItemsEditor
          label="Items"
          def={def.items}
          value={[{ title: "", body: "", icon: "" }]}
          onChange={vi.fn()}
          basePath="items"
          locale="en"
          blockType="fixture-cards"
        />
      </ConfirmProvider>
    )
    const shown = marks(container)
    expect(shown.Items).toBe("required")
    // Owner 2026-12-28: a field that is not marked as required has no mark.
    expect(
      Object.entries(shown).filter(([, mark]) => mark).map(([name]) => name)
    ).toEqual(["Items", "Body"])
  })

  it("a control says that it is required only when Publish asks for its field", blockProfile(["hero"]), async () => {
    const def = installedBlockDefs.hero
    render(
      <ConfirmProvider>
        <FieldsEditor
          fields={def.primary.config.fields as Record<string, Primitive>}
          value={def.preview.primary}
          onChange={vi.fn()}
          basePath="primary"
          locale="en"
          blockType="hero"
        />
      </ConfirmProvider>
    )
    // Description is rich text: the TipTap editable carries the attribute.
    expect(await screen.findByRole("textbox", { name: "Description" })).toHaveAttribute("aria-required", "true")
    expect(screen.getByRole("textbox", { name: "Eyebrow" })).not.toHaveAttribute("aria-required", "true")
  })

  // Only the fields that Publish asks for have the star.
  it("an optional field of a Hero has no star, shipped or added by the owner", blockProfile(["hero"]), () => {
    const shipped = blockDefs.hero
    const fields = { ...shipped.primary.config.fields as Record<string, Primitive>, subtitle: text().optional() }
    onTestFinished(() => { Object.assign(blockDefs, { hero: shipped }) })
    Object.assign(blockDefs, { hero: { ...shipped, primary: group(fields) } })
    const { container } = render(
      <ConfirmProvider>
        <FieldsEditor
          fields={fields}
          value={shipped.preview.primary}
          onChange={vi.fn()}
          basePath="primary"
          locale="en"
          blockType="hero"
        />
      </ConfirmProvider>
    )
    expect(marks(container)).toMatchObject({ Description: "required", Eyebrow: null, "Eyebrow Link Label": null, Subtitle: null })
  })

  it("en: a list row's required text inputs say they are required", blockProfile(["contact-form"]), () => {
    const def = fixtureCardsDef
    render(
      <ConfirmProvider>
        <ListItemsEditor
          label="Items"
          def={def.items}
          value={[{ title: "", body: "", icon: "" }]}
          onChange={vi.fn()}
          basePath="items"
          locale="en"
          blockType="fixture-cards"
        />
      </ConfirmProvider>
    )
    const required = screen
      .getAllByRole("textbox")
      .filter((box) => box.getAttribute("aria-required") === "true")
      .map((box) => box.getAttribute("aria-label"))
    expect(required).toEqual(["Body"])
  })

  it("a field of a content type is marked by its own definition", () => {
    const { container } = render(
      <FieldsEditor
        fields={{ headline: text(), note: text().optional(), featured: booleanField({ default: false }) }}
        value={{ headline: "", note: "", featured: false }}
        onChange={vi.fn()}
        basePath="test"
        locale="en"
      />
    )
    expect(marks(container)).toMatchObject({ Headline: "required", Note: null })
    expect(container.querySelectorAll("label [aria-hidden]")).toHaveLength(1)
  })
})

// The clock is that of the site: visitors read the date there, wherever the owner sits.
describe("a date with a time stays what the person typed", () => {
  const siteIn = (timezone: string | null) => mocks.readSite.mockReturnValue({ status: "success", data: { timezone } })
  beforeEach(() => { vi.stubEnv("TZ", "Europe/Paris") })
  afterEach(() => { vi.unstubAllEnvs(); mocks.readSite.mockReset().mockReturnValue({ status: "pending" }) })
  function Host({ stored, writes, field = datetime() }: {
    stored: string; writes: (value: unknown) => void; field?: Primitive
  }) {
    const [value, setValue] = useState<Record<string, unknown>>({ when: stored })
    return <FieldsEditor fields={{ when: field }} value={value} basePath="primary" locale="en"
      onChange={(next) => { writes(next.when); setValue(next) }} />
  }
  const when = () => screen.getByLabelText("When", { selector: "input" })
  const typeIn = (value: string) => fireEvent.change(when(), { target: { value } })

  it.each(["Europe/Paris", "America/Montreal", "Asia/Tokyo"])("a site in Montreal, its owner in %s: 2:00 on March 1 stays 2:00 on March 1, for visitors too", (browser) => {
    vi.stubEnv("TZ", browser)
    siteIn("America/Montreal")
    const writes = vi.fn()
    render(<Host stored="" writes={writes} />)
    typeIn("2025-03-01T02:00")
    const written = writes.mock.lastCall![0] as string
    expect(written).toBe("2025-03-01T07:00:00.000Z")
    expect(when()).toHaveValue("2025-03-01T02:00")
    expect(formatSiteDate(written, { locale: "en", timeZone: "America/Montreal" }, { dateStyle: "long" })).toBe("March 1, 2025")
  })
  it.each([
    ["America/Montreal", "2027-02-07T19:00:00.000Z", "2027-02-07T14:00", "2027-02-09T14:00", "2027-02-09T19:00:00.000Z"],
    ["America/Montreal", "2027-02-08T00:30:00.000Z", "2027-02-07T19:30", "2027-02-08T19:30", "2027-02-09T00:30:00.000Z"],
    ["America/Montreal", "2027-03-13T19:00:00.000Z", "2027-03-13T14:00", "2027-03-14T14:00", "2027-03-14T18:00:00.000Z"],
    ["Europe/Paris", "2027-01-16T18:30:00.000Z", "2027-01-16T19:30", "2027-07-17T19:30", "2027-07-17T17:30:00.000Z"],
    [null, "2027-07-16T19:30:00.000Z", "2027-07-16T19:30", "2027-07-17T19:30", "2027-07-17T19:30:00.000Z"],
    ["not/a-zone", "2027-07-16T19:30:00.000Z", "2027-07-16T19:30", "2027-07-17T19:30", "2027-07-17T19:30:00.000Z"],
  ])("a site in %s: %s shows as %s, and a change of the day keeps the time", (timezone, stored, shown, typed, written) => {
    siteIn(timezone)
    const writes = vi.fn()
    render(<Host stored={stored} writes={writes} />)
    expect(when()).toHaveValue(shown)
    typeIn(typed)
    expect(writes).toHaveBeenLastCalledWith(written)
    expect(when()).toHaveValue(typed)
  })
  it("the year is typed digit by digit and the time stays", () => {
    siteIn("America/Montreal")
    const writes = vi.fn()
    render(<Host stored="2027-02-07T19:00:00.000Z" writes={writes} />)
    // Chrome sends each step. Five digits are too many: the last good value stays.
    for (const [year, shown] of [["0002", "0002"], ["0020", "0020"], ["0202", "0202"], ["2028", "2028"], ["20281", "2028"]]) {
      typeIn(`${year}-02-07T14:00`)
      expect(when()).toHaveValue(`${shown}-02-07T14:00`)
    }
    expect(writes).toHaveBeenLastCalledWith("2028-02-07T19:00:00.000Z")
  })
  it.each(["", "soon", "soonZ"])("a stored value %j shows an empty field that can be filled in", (stored) => {
    siteIn("America/Montreal")
    const writes = vi.fn()
    render(<Host stored={stored} writes={writes} />)
    expect(when()).toHaveValue("")
    typeIn("2027-02-07T14:00")
    expect(writes).toHaveBeenLastCalledWith("2027-02-07T19:00:00.000Z")
    typeIn("")
    expect(writes).toHaveBeenLastCalledWith("")
  })
  it("a time that a program stored without a zone is shown as written", () => {
    siteIn("America/Montreal")
    render(<Host stored="2026-11-27T12:00" writes={vi.fn()} />)
    expect(when()).toHaveValue("2026-11-27T12:00")
  })
  it("until the time zone of the site is known, the field is closed", () => {
    mocks.readSite.mockReturnValue({ status: "pending" })
    render(<Host stored="2027-02-07T19:00:00.000Z" writes={vi.fn()} />)
    expect(when()).toBeDisabled()
  })
  it.each(["America/Montreal", "Pacific/Auckland"])("a date without a time does not move by a day in %s", (timeZone) => {
    vi.stubEnv("TZ", timeZone)
    const writes = vi.fn()
    render(<Host stored="2027-02-07" writes={writes} field={date()} />)
    const input = screen.getByLabelText("When", { selector: "input" })
    expect(input).toHaveValue("2027-02-07")
    fireEvent.change(input, { target: { value: "2027-02-08" } })
    expect(writes).toHaveBeenLastCalledWith("2027-02-08")
  })
})
