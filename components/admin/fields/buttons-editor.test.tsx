import { convexTest } from "@/convexTestWithExplicitAdmin"
import schema from "@/convex/schema"
import { api } from "@/convex/_generated/api"
import { Blob as NodeBlob } from "node:buffer"
import { getFunctionName } from "convex/server"
import { useState } from "react"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { blockDefs, readBlockDefinition, type Block, type ButtonField, type Primitive } from "@/convex/lib/blocks"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "@/convex/lib/pilotEnvelope"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import heroSpecimen from "@/convex/lib/blocks/__fixtures__/page-creator-hero.json"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolveChecklistTarget } from "../page-editor/lib/checklist-target-label"
import { BlockBuilder } from "../block-builder"
import { ButtonsEditor } from "./buttons-editor"
import { FieldsEditor, ListItemsEditor } from "./field-editor"
import { group, image, list, text } from "@/convex/lib/blocks/primitives"
import { isStructuralListOperation } from "@/lib/editor-structure"
import { validate } from "convex-helpers/validators"
import { button as buttonDefinition } from "@/convex/lib/blocks/fields"
import { useQuery } from "convex/react"

const SUCCESS_EMPTY = vi.hoisted(() => ({ status: "success" as const, data: [] }))
vi.mock("convex/react", () => ({
  useAction: () => vi.fn(),
  useQuery: vi.fn(() => []),
  usePaginatedQuery: () => ({ results: [{ _id: "icon-file", storageId: "icon-storage", filename: "leaf.png", url: "/leaf.png", kind: "icon", mimeType: "image/png" }], status: "Exhausted", loadMore: vi.fn() }),
  useQuery_experimental: vi.fn(() => SUCCESS_EMPTY),
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
  usePrompt: () => vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

function button(id: string, label: string): ButtonField {
  return {
    id,
    label,
    link: { type: "none" },
    variant: "primary",
    withIcon: false,
    enabled: true,
  }
}

test("internal page choices show the edited language's live URL", () => {
  const pages = [
    { _id: "p1", slug: "about", localizedTitles: { fr: "À propos" }, livePaths: { fr: "/a-propos" } },
    { _id: "p2", slug: "draft", localizedTitles: { fr: "Brouillon" }, livePaths: {} },
  ]
  vi.mocked(useQuery).mockReturnValue(pages as never)
  try {
    render(<ButtonsEditor value={[{ ...button("one", "Link"), link: { type: "internal" } }]} onChange={vi.fn()} locale="fr" />)
    expect(screen.getByRole("option", { name: "À propos /fr/a-propos" })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Brouillon (not published)" })).toBeInTheDocument()
    expect(useQuery).toHaveBeenCalledWith(expect.anything(), { limit: BOUNDED_PILOT_MAX_PAGE_COUNT, locale: "fr" })
  } finally {
    vi.mocked(useQuery).mockReset().mockReturnValue([] as never)
  }
})

test("renders duplicate stored ids safely and repairs them on edit", () => {
  const onChange = vi.fn<(next: ButtonField[]) => void>()
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

  try {
    render(
      <ButtonsEditor
        value={[button("Id", "First"), button("Id", "Second")]}
        onChange={onChange}
      />
    )

    expect(screen.getByDisplayValue("First")).toBeInTheDocument()
    expect(screen.getByDisplayValue("Second")).toBeInTheDocument()
    expect(
      consoleError.mock.calls.some((args) =>
        args.join(" ").includes("same key")
      )
    ).toBe(false)

    fireEvent.change(screen.getByDisplayValue("First"), {
      target: { value: "Updated" },
    })
    expect(onChange).toHaveBeenCalledTimes(1)

    const repaired = onChange.mock.calls[0][0]
    const ids = repaired.map((item) => item.id)
    expect(repaired.map((item) => item.label)).toEqual(["Updated", "Second"])
    expect(ids).toEqual(ids.map(() => expect.any(String)))
    expect(new Set(ids).size).toBe(ids.length)
  } finally {
    consoleError.mockRestore()
  }
})

test("names every button selector for assistive technologies", () => {
  render(
    <ButtonsEditor
      value={[
        {
          ...button("button-1", "Learn more"),
          link: { type: "internal" },
        },
      ]}
      onChange={vi.fn()}
    />
  )

  expect(
    screen.getByRole("combobox", { name: "Button 1 variant" })
  ).toHaveValue("primary")
  expect(
    screen.getByRole("combobox", { name: "Button 1 link type" })
  ).toHaveValue("internal")
  expect(
    screen.getByRole("combobox", { name: "Button 1 internal page" })
  ).toBeInTheDocument()
})

// A2 walk 3, a11y (SC 2.4.6): two external links were both "External URL".
test.each([
  ["en", ["Button 1 external URL", "Button 2 external URL"]],
  ["fr", ["URL externe du bouton 1", "URL externe du bouton 2"]],
] as const)("in %s, each button's URL input is named by its button", (locale, names) => {
  render(
    <ButtonsEditor
      value={[
        { ...button("b-1", "Demo"), link: { type: "external", url: "https://example.com/demo" } },
        { ...button("b-2", "Sign up"), link: { type: "external", url: "https://example.com/sign-up" } },
      ]}
      onChange={vi.fn()}
    />,
    { locale }
  )
  expect(names.map((name) => (screen.getByRole("textbox", { name }) as HTMLInputElement).value))
    .toEqual(["https://example.com/demo", "https://example.com/sign-up"])
})

// Same class: each anchor input and link-type select names its button.
test.each([
  ["en", ["Button 1 anchor target", "Button 2 anchor target"], ["Button 1 link type", "Button 2 link type"]],
  ["fr", ["Section de destination du bouton 1", "Section de destination du bouton 2"], ["Type de lien du bouton 1", "Type de lien du bouton 2"]],
] as const)("in %s, each button's anchor input and link type are named by its button", (locale, anchors, types) => {
  render(
    <ButtonsEditor
      value={[
        { ...button("b-1", "Menu"), link: { type: "anchor", anchor: "#menu" } },
        { ...button("b-2", "Hours"), link: { type: "anchor", anchor: "#hours" } },
      ]}
      onChange={vi.fn()}
    />,
    { locale }
  )
  expect(anchors.map((name) => (screen.getByRole("textbox", { name }) as HTMLInputElement).value)).toEqual(["#menu", "#hours"])
  expect(types.map((name) => (screen.getByRole("combobox", { name }) as HTMLSelectElement).value)).toEqual(["anchor", "anchor"])
})

// A block's declared field labels name its button controls. The copy shares
// Hero's `button` field object but declares its own labels.
test.each([
  ["en", { label: "Label", link: "Link", icon: "Icon" }, { label: "Action text", link: "Action target", icon: "Action picture" }],
  ["fr", { label: "Libellé", link: "Lien", icon: "Icône" }, { label: "Texte de l’action", link: "Cible de l’action", icon: "Image de l’action" }],
] as const)("in %s, Hero and a Hero copy name their button controls with their own labels", blockProfile([heroSpecimen.type]), (locale, heroNames, copyNames) => {
  const source = readBlockDefinition(heroSpecimen.type)!
  Reflect.set(blockDefs, "hero-copy", {
    ...source,
    type: "hero-copy",
    fieldLabels: {
      ...source.fieldLabels,
      "items[].label": { en: "Action text", fr: "Texte de l’action" },
      "items[].link": { en: "Action target", fr: "Cible de l’action" },
      "items[].icon": { en: "Action picture", fr: "Image de l’action" },
    },
  })
  try {
    for (const [type, names] of [[heroSpecimen.type, heroNames], ["hero-copy", copyNames]] as const) {
      const { unmount } = render(
        <ButtonsEditor
          blockType={type}
          value={[{ ...button("b-1", "Go"), withIcon: true }]}
          onChange={vi.fn()}
        />,
        { locale }
      )
      expect(screen.getByRole("textbox", { name: names.label })).toHaveValue("Go")
      expect(screen.getByRole("group", { name: names.link })).toContainElement(
        screen.getByRole("combobox", { name: locale === "fr" ? "Type de lien du bouton 1" : "Button 1 link type" })
      )
      expect(screen.getByText(names.icon)).toBeInTheDocument()
      unmount()
    }
  } finally {
    Reflect.deleteProperty(blockDefs, "hero-copy")
  }
})

// The Hero type comes from its stored specimen (no Type literal), so a starter
// without the Hero keeps this file and skips these cases with their prerequisite.
const hero = heroSpecimen.type

// walk3 FAIL i: the server names a half-filled button at its link (bracket
// address); Go to field must land on that button's link control.
test("Go to field on a button's link focuses that button's link type", blockProfile([hero]), async () => {
  // The owner's specimen: two buttons with a label and no destination.
  const block = { ...structuredClone(heroSpecimen), id: "hero-1" } as Block
  const target = resolveChecklistTarget({
    code: "missing_required_block_field", severity: "blocker", message: "", locales: ["en"],
    field: `content.en.blocks.${hero}.items[1].link`,
    params: { blockType: hero, blockId: "hero-1", fieldName: "[1].link", variant: "link_pair" },
  }, (key) => key, "en", "en", "Field")
  expect(target).toMatchObject({ blockId: "hero-1", fieldPath: "items.1.link" })
  // jsdom has no layout: the builder scrolls the selected row into view.
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  try {
    render(
      <BlockBuilder
        blocks={[block]}
        onChange={vi.fn()}
        currentLocale="en"
        pickerOpen={false}
        onPickerOpenChange={vi.fn()}
        selectedBlockId={block.id}
        focusedFieldTarget={{ blockId: target.blockId!, fieldPath: target.fieldPath!, nonce: 1 }}
      />
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Button 2 link type" })).toHaveFocus()
    )
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  }
})

// Class guard (P12): every field address the server can name in a Hero or Rich
// text block has a Go to field target with a focusable control in the editor.
test.each([
  { type: hero, emptied: "description", count: 5 },
  { type: "rich-text", emptied: "body", count: 1 },
])("$type: every server-named field has a focus target", blockProfile([hero, "rich-text"]), ({ type, emptied, count }) => {
  const definition = readBlockDefinition(type)!
  const fields = definition.primary.config.fields as Record<string, Primitive>
  const sample = type === hero ? structuredClone(heroSpecimen) as Block : createSampleBlock("rich-text")
  const block = {
    ...sample,
    id: `${type}-1`,
    primary: { ...sample.primary, [emptied]: fields[emptied].default },
  } as Block
  const gaps = blockFieldGaps(definition, block)
  expect(gaps).toHaveLength(count)
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  try {
    const { container } = render(
      <BlockBuilder
        blocks={[block]}
        onChange={vi.fn()}
        currentLocale="en"
        pickerOpen={false}
        onPickerOpenChange={vi.fn()}
        selectedBlockId={block.id}
      />
    )
    for (const { path } of gaps) {
      const target = [...container.querySelectorAll<HTMLElement>("[data-block-field-path]")]
        .find((node) => node.dataset.blockFieldPath === path)
      expect(target, path).toBeDefined()
      expect(target!.matches("input, textarea, select, button") || target!.querySelector("input, textarea, select, button, [contenteditable], [data-block-field-loading]"), path).toBeTruthy()
    }
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  }
})

function IconButtonsHarness({ initial, onChange }: { initial: ButtonField; onChange: (rows: ButtonField[]) => void }) {
  const [rows, setRows] = useState([initial])
  return <ButtonsEditor value={rows} onChange={(next) => { setRows(next); onChange(next) }} />
}

test.each([
  ["en", "Choose icon", "Mail", "Position", "Left", "Right", "Remove"],
  ["fr", "Choisir une icône", "Courriel", "Position", "Gauche", "Droite", "Retirer"],
] as const)("D1b system pick, position and Remove in %s preserve the button", async (locale, choose, mail, position, left, right, remove) => {
  const initial = button("one", "Contact")
  const onChange = vi.fn()
  render(<IconButtonsHarness initial={initial} onChange={onChange} />, { locale })
  fireEvent.click(screen.getByRole("button", { name: choose }))
  const dialog = screen.getByRole("dialog")
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Mail" } })
  fireEvent.click(within(dialog).getByRole("button", { name: mail }))
  expect(onChange).toHaveBeenLastCalledWith([{ ...initial, withIcon: true, icon: "Mail", iconPlacement: "left" }])
  expect(screen.getByRole("group", { name: position })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: left })).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: right }))
  expect(onChange).toHaveBeenLastCalledWith([{ ...initial, withIcon: true, icon: "Mail", iconPlacement: "right" }])
  fireEvent.click(screen.getByRole("button", { name: remove }))
  expect(onChange).toHaveBeenLastCalledWith([initial])
  expect(screen.queryByRole("group", { name: position })).toBeNull()
})

test("D1b My icons pick keeps uploaded colours and can be placed right", () => {
  const initial = button("one", "Contact")
  const onChange = vi.fn()
  render(<IconButtonsHarness initial={initial} onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: "Choose icon" }))
  const dialog = screen.getByRole("dialog")
  fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "My icons" }), { button: 0, ctrlKey: false })
  fireEvent.click(within(dialog).getByRole("button", { name: /^leaf PNG/i }))
  fireEvent.click(screen.getByRole("button", { name: "Right" }))
  expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ ...initial, withIcon: true, icon: { storageId: "icon-storage", url: "/leaf.png" }, iconPlacement: "right" })
  expect(screen.getByText("This icon keeps its own colours. Check it in light and dark mode.")).toBeInTheDocument()
})

test.each([true, false])("D1b legacy URL-only image withIcon=%s stays byte-identical on label edit", (withIcon) => {
  const icon = { url: "/old.png", alt: "Old icon", width: 32, height: 32 }
  const initial = { ...button("one", "Contact"), withIcon, icon, iconPlacement: "right" as const }
  const onChange = vi.fn()
  render(<IconButtonsHarness initial={initial} onChange={onChange} />)
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: withIcon ? "Change" : "Choose icon" })).toBeInTheDocument()
  if (withIcon) expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringContaining("old.png"))
  else expect(screen.queryByRole("group", { name: "Position" })).toBeNull()
  fireEvent.change(screen.getByDisplayValue("Contact"), { target: { value: "Updated" } })
  expect(onChange).toHaveBeenLastCalledWith([{ ...initial, label: "Updated" }])
  if (withIcon) {
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(onChange).toHaveBeenLastCalledWith([{ ...button("one", "Updated"), withIcon: false }])
  }
})

test.each(["nested", "direct"])("D1b %s shared button list reuses the icon field and respects max", (route) => {
  const onChange = vi.fn()
  const definition = list(buttonDefinition, { max: 2 })
  const rows = [{ ...button("one", "Contact"), withIcon: true, icon: "Mail" }, button("two", "Other")]
  if (route === "nested") render(<FieldsEditor fields={{ nested: group({ actions: definition }) }} value={{ nested: { actions: rows } }} onChange={onChange} basePath="primary" locale="en" />)
  else render(<ListItemsEditor label="Actions" def={definition} value={rows} onChange={onChange} basePath="actions" locale="en" />)
  expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Add button" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "Right" }))
  const expected = [{ ...rows[0], iconPlacement: "right" }, rows[1]]
  expect(onChange).toHaveBeenLastCalledWith(route === "nested" ? { nested: { actions: expected } } : expected)
})


test.each(["label edit", "drag"])("ID-less legacy buttons survive ButtonsEditor %s through saveEditorDraft", blockProfile([hero]), async (edit) => {
  const identity = { subject: "old-buttons-owner", tokenIdentifier: "old-buttons-owner" }
  const t = convexTest({ schema, modules: import.meta.glob("../../../convex/**/*.ts"), ownerIdentity: identity, publicationAuthority: "missing" })
  const owner = t.withIdentity(identity)
  await owner.mutation(api.cms.publication.initializeEmptySnapshotAuthority, {})
  await t.run(ctx => ctx.db.insert("siteSettings", { siteName: "Old buttons", siteUrl: "", defaultLocale: "en", enabledLocales: ["en"], updatedAt: 1 }))
  const pageId = await owner.mutation(api.cms.pages.create, { pageType: "page", status: "draft", slug: "old-buttons", content: { en: { title: "Old buttons", blocks: [] } } })
  const block = createSampleBlock(hero as Block["type"]) as Block & { items: ButtonField[] }
  const icons = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new NodeBlob(["old image"], { type: "image/png" }) as Blob)
    const url = (await ctx.storage.getUrl(storageId))!
    await ctx.db.insert("media", { storageId, url, kind: "image", filename: "old.png", mimeType: "image/png", size: 9, uploadedAt: 1 })
    return [{ storageId, url }, { url: "https://example.com/old.svg" }]
  })
  block.items = icons.map((icon, i) => ({ label: `Old ${i}`, link: { type: "none" }, withIcon: true, icon, enabled: true }))
  const draft = await t.run(async (ctx) => {
    const row = (await ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())!
    await ctx.db.patch("pageLocaleDrafts", row._id, { content: { ...row.content, blocks: [block] } })
    return row
  })
  const onChange = vi.fn<(next: ButtonField[]) => void>()
  render(<ButtonsEditor value={block.items} onChange={onChange} />)
  if (edit === "label edit") fireEvent.change(screen.getByDisplayValue("Old 0"), { target: { value: "Updated" } })
  else {
    const first = screen.getByDisplayValue("Old 0").closest('[draggable="true"]')!
    const second = screen.getByDisplayValue("Old 1").closest('[draggable="true"]')!
    fireEvent.dragStart(first)
    fireEvent.drop(second)
  }
  const changed = onChange.mock.lastCall![0]
  expect(changed.every(row => Boolean(row.id))).toBe(true)
  await expect(owner.mutation(api.cms.publication.saveEditorDraft, {
    pageId, expectedLifecycleGeneration: 1,
    localized: { locale: "en", slug: draft.slug, expectedGeneration: 1,
      draft: { pageType: "page", localized: { title: "Old buttons" }, blocks: [{ ...block, items: changed } as Block] } },
  })).resolves.toBeDefined()
  const saved = await t.run(ctx => ctx.db.query("pageLocaleDrafts").withIndex("by_pageId_and_locale", q => q.eq("pageId", pageId).eq("locale", "en")).unique())
  if (saved?.pageType !== "page") throw new Error("Expected page")
  const rows = (saved.content.blocks![0] as typeof block).items
  expect(rows.map(row => JSON.stringify(row.icon))).toEqual((edit === "drag" ? [...icons].reverse() : icons).map(icon => JSON.stringify(icon)))
})

test.each([
  ["live Image", { _id: "live-image", filename: "old.png", mimeType: "image/png", kind: "image", width: 96, height: 96 }],
  ["legacy Image", { _id: "legacy-image", filename: "old.png", mimeType: "image/png" }],
  ["missing alias", null],
  ["Icon", { _id: "live-icon", filename: "old.png", mimeType: "image/png", kind: "icon", width: 96, height: 96 }],
])("storage-only button thumbnail survives live Image, legacy Image and Icon metadata resolution: %s", (_name, metadata) => {
  const initial = { ...button("old", "Old"), withIcon: true, icon: { storageId: "legacy-storage" as never } }
  const onChange = vi.fn()
  let resolved = false
  vi.mocked(useQuery).mockImplementation((...args) => {
    const [reference, queryArgs] = args
    if (queryArgs === "skip") return undefined as never
    if (getFunctionName(reference) === "cms/media:iconFileByStorageId") return (resolved ? metadata : undefined) as never
    if (getFunctionName(reference) === "cms/media:getStorageUrls") return { "legacy-storage": "https://example.com/resolved-old.png" }
    return [] as never
  })
  try {
    const { rerender } = render(<ButtonsEditor value={[initial]} onChange={onChange} />)
    expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringContaining("resolved-old.png"))
    resolved = true
    rerender(<ButtonsEditor value={[initial]} onChange={onChange} />)
    expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringContaining("resolved-old.png"))
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument()
    expect(screen.getByRole("group", { name: "Position" })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getByDisplayValue("Old"), { target: { value: "Updated" } })
    expect(onChange).toHaveBeenLastCalledWith([{ ...initial, label: "Updated" }])
    expect(initial.icon).toEqual({ storageId: "legacy-storage" })
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(onChange).toHaveBeenLastCalledWith([button("old", "Old")])
  } finally {
    vi.mocked(useQuery).mockReset().mockReturnValue([] as never)
  }
})

test.each([true, false])("Change on URL-only legacy image leaves No icon unselected until explicitly cleared: withIcon=%s", (withIcon) => {
  const initial = { ...button("old", "Old"), withIcon, icon: { url: "/old.png" }, iconPlacement: "right" as const }
  const onChange = vi.fn()
  render(<IconButtonsHarness initial={initial} onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: withIcon ? "Change" : "Choose icon" }))
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "No icon" })).toHaveAttribute("aria-pressed", String(!withIcon))
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.keyDown(document, { key: "Escape" })
  fireEvent.change(screen.getByDisplayValue("Old"), { target: { value: "Updated" } })
  expect(onChange).toHaveBeenLastCalledWith([{ ...initial, label: "Updated" }])
  fireEvent.click(screen.getByRole("button", { name: withIcon ? "Change" : "Choose icon" }))
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "No icon" }))
  expect(onChange).toHaveBeenLastCalledWith([button("old", "Updated")])
  fireEvent.click(screen.getByRole("button", { name: "Choose icon" }))
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "No icon" })).toHaveAttribute("aria-pressed", "true")
})

test.each(["shared", "icon without placement", "image-only", "image-only without placement"])("nested editor output validates against its declared row schema for shared and image-only button groups: %s", (kind) => {
  const { iconPlacement, ...withoutPlacement } = buttonDefinition.config.fields
  const row = kind === "shared" ? buttonDefinition : group({
    ...(kind === "image-only" ? buttonDefinition.config.fields : withoutPlacement),
    icon: kind === "icon without placement" ? buttonDefinition.config.fields.icon : image().optional(),
  })
  const definition = list(row)
  const initial = { ...button("old", "Old"), withIcon: true, icon: { url: "/old.png", alt: "Old image" } }
  const onChange = vi.fn()
  function Harness() {
    const [rows, setRows] = useState([initial])
    return <FieldsEditor fields={{ nested: group({ actions: definition }) }} value={{ nested: { actions: rows } }}
      onChange={(next) => { const edited = (next.nested as { actions: typeof rows }).actions; setRows(edited); onChange(edited) }} basePath="primary" locale="en" />
  }
  render(<Harness />)
  expect(validate(definition.validator, [initial])).toBe(true)
  expect(Boolean(screen.queryByRole("button", { name: "Add button" }))).toBe(kind === "shared")
  fireEvent.change(screen.getByDisplayValue("Old"), { target: { value: "Updated" } })
  expect(validate(definition.validator, onChange.mock.lastCall?.[0])).toBe(true)
  if (kind === "shared" || kind === "icon without placement") {
    expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringContaining("old.png"))
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument()
    expect(onChange.mock.lastCall?.[0][0].icon).toEqual(initial.icon)
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByRole("button", { name: "No icon" })).toHaveAttribute("aria-pressed", "false")
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Mail" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Mail" }))
    expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ icon: "Mail" })
    if (kind === "shared") expect(onChange.mock.lastCall?.[0][0]).toHaveProperty("iconPlacement", "left")
    else expect(onChange.mock.lastCall?.[0][0]).not.toHaveProperty("iconPlacement")
  } else {
    fireEvent.change(screen.getByRole("textbox", { name: "Alt text" }), { target: { value: "Updated image" } })
    expect(onChange.mock.lastCall?.[0][0].icon).toEqual({ url: "/old.png", alt: "Updated image" })
    expect(onChange.mock.lastCall?.[0][0]).not.toHaveProperty("iconPlacement")
  }
  expect(validate(definition.validator, onChange.mock.lastCall?.[0])).toBe(true)
})


test("fix5 case 3: Sign up row mouse handlers move it above Demo", () => {
  const initial = [button("demo", "Demo"), { ...button("signup", "Sign up"), withIcon: true, icon: "ArrowRight" }]
  const onChange = vi.fn()
  render(<ButtonsEditor value={initial} onChange={onChange} />)
  const source = screen.getByDisplayValue("Sign up").closest('[draggable="true"]')!
  const target = screen.getByDisplayValue("Demo").closest('[draggable="true"]')!
  fireEvent.dragStart(source)
  fireEvent.dragEnter(target)
  fireEvent.dragOver(target)
  fireEvent.drop(target)
  fireEvent.dragEnd(source)
  expect(onChange).toHaveBeenLastCalledWith([initial[1], initial[0]])
})

describe("reorder with the up and down arrows", () => {
  // jsdom has no layout, so it has no scrollIntoView.
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  })

  const arrow = (name: string) => screen.getByRole("button", { name })
  // The browser turns Enter and Space on a focused button into a click.
  const press = () => fireEvent.click(document.activeElement!)
  const labels = () => screen.getAllByRole("textbox", { name: "Button label" }).map((box) => (box as HTMLInputElement).value)

  function renderButtons(initial: ButtonField[]) {
    const changes: ButtonField[][] = []
    function Harness() {
      const [rows, setRows] = useState(initial)
      return <ButtonsEditor value={rows} onChange={(next) => { changes.push(next); setRows(next) }} />
    }
    render(<Harness />)
    return changes
  }

  test.each([
    ["with their own ids", ["a", "b", "c"]],
    ["without an id", [undefined, undefined, undefined]],
    ["with the same id twice", ["a", "a", "c"]],
  ])("buttons %s move down twice and up again, and the pressed arrow keeps the focus", (_case, ids) => {
    const initial = ["One", "Two", "Three"].map((label, index) => ({ ...button("", label), id: ids[index] }) as ButtonField)
    const changes = renderButtons(initial)
    arrow("Move button 1 down").focus()
    press()
    expect(labels()).toEqual(["Two", "One", "Three"])
    expect(arrow("Move button 2 down")).toHaveFocus()
    press()
    expect(labels()).toEqual(["Two", "Three", "One"])
    expect(arrow("Move button 3 down")).toHaveFocus()
    arrow("Move button 3 up").focus()
    press()
    expect(labels()).toEqual(["Two", "One", "Three"])
    expect(arrow("Move button 2 up")).toHaveFocus()
    expect(changes).toHaveLength(3)
    expect(changes.every(isStructuralListOperation)).toBe(true)
    // Ids that were already unique stay with their button; the others are repaired.
    const saved = changes.at(-1)!
    expect(new Set(saved.map((row) => row.id)).size).toBe(3)
    if (new Set(ids).size === 3) expect(saved).toEqual([initial[1], initial[0], initial[2]])
  })

  test("the first and last button stay and keep the focus; a single button has both arrows disabled", () => {
    const changes = renderButtons([button("a", "One"), button("b", "Two")])
    for (const name of ["Move button 1 up", "Move button 2 down"]) {
      arrow(name).focus()
      press()
      expect(arrow(name)).toHaveFocus()
      expect(arrow(name)).toHaveAttribute("aria-disabled", "true")
    }
    expect(changes).toEqual([])
    cleanup()
    renderButtons([button("a", "One")])
    expect(arrow("Move button 1 up")).toBeDisabled()
    expect(arrow("Move button 1 down")).toBeDisabled()
  })

  // List rows are here too: field-editor.test.tsx replaces the drag hook.
  test.each([
    ["button", buttonDefinition, [button("a", "One"), button("b", "Two")], "Move button 1 down"],
    ["list row", group({ label: text() }), [{ itemId: "a", label: "One" }, { itemId: "b", label: "Two" }], "Move People 1 down"],
  ])("a mouse drag still moves a %s and leaves the focus where it is", (_case, item, initial, name) => {
    const onChange = vi.fn()
    function Harness() {
      const [rows, setRows] = useState<unknown[]>(initial)
      return <ListItemsEditor label="People" def={list(item)} value={rows} basePath="items" locale="en"
        onChange={(next) => { onChange(next); setRows(next) }} />
    }
    render(<Harness />)
    const focused = arrow(name)
    focused.focus()
    const target = focused.closest('[draggable="true"]')!
    const source = screen.getByDisplayValue("Two").closest('[draggable="true"]')!
    fireEvent.dragStart(source)
    fireEvent.dragEnter(target)
    fireEvent.dragOver(target)
    fireEvent.drop(target)
    fireEvent.dragEnd(source)
    expect(onChange).toHaveBeenCalledExactlyOnceWith([initial[1], initial[0]])
    expect(focused).toHaveFocus()
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled()
  })
})

test.each(["direct", "nested"])("fix5 case 2: %s generic storage image is selected and resolved URL stays display-only", (route) => {
  const initial = { storageId: "legacy-storage" }
  const definition = buttonDefinition.config.fields.icon
  const onChange = vi.fn()
  vi.mocked(useQuery).mockImplementation((...queryArgs) => {
    const [reference, args] = queryArgs
    if (args === "skip") return undefined as never
    if (getFunctionName(reference) === "cms/media:getStorageUrls") return { "legacy-storage": "https://example.com/resolved-old.png" } as never
    return null as never
  })
  try {
    render(<FieldsEditor fields={route === "direct" ? { icon: definition } : { nested: group({ icon: definition }) }}
      value={route === "direct" ? { icon: initial } : { nested: { icon: initial } }}
      onChange={onChange} basePath="primary" locale="en" />)
    expect(screen.getByAltText("")).toHaveAttribute("src", expect.stringContaining("resolved-old.png"))
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Change" }))
    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByRole("button", { name: "No icon" })).toHaveAttribute("aria-pressed", "false")
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onChange).not.toHaveBeenCalled()
    expect(initial).toEqual({ storageId: "legacy-storage" })
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    expect(onChange).toHaveBeenLastCalledWith(route === "direct" ? { icon: undefined } : { nested: { icon: undefined } })
  } finally {
    vi.mocked(useQuery).mockReset().mockReturnValue([] as never)
  }
})
