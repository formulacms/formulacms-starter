import { fireEvent, screen, waitFor } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { blockProfile } from "@/test-utils/block-profile"
import { expect, test, vi } from "vitest"
import { readBlockDefinition, type Block, type ButtonField, type Primitive } from "@/convex/lib/blocks"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import heroSpecimen from "@/convex/lib/blocks/__fixtures__/page-creator-hero.json"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolveChecklistTarget } from "../page-editor/lib/checklist-target-label"
import { BlockBuilder } from "../block-builder"
import { ButtonsEditor } from "./buttons-editor"

vi.mock("convex/react", () => ({
  useQuery: vi.fn(() => []),
  useQuery_experimental: vi.fn(() => ({ status: "success", data: [] })),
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
  }, (key) => key, "en", "Field")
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
  { type: "rich-text-body", emptied: "body", count: 1 },
])("$type: every server-named field has a focus target", blockProfile([hero, "rich-text-body"]), ({ type, emptied, count }) => {
  const definition = readBlockDefinition(type)!
  const fields = definition.primary.config.fields as Record<string, Primitive>
  const sample = type === hero ? structuredClone(heroSpecimen) as Block : createSampleBlock("rich-text-body")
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
