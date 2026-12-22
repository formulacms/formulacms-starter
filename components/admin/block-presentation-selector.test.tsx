import { blockProfile } from "@/test-utils/block-profile"
import { fireEvent, screen } from "@testing-library/react"
import { beforeAll, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import { createSampleBlock } from "@/lib/blocks/sample"
import {
  readBlockPresentationCatalog,
  blockPresentationCatalogRevision,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentations"
import { BlockPresentationSelector } from "./block-presentation-selector"

let catalog: BlockPresentationCatalog
beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
async function choices(
  type: "hero" | "rich-text",
  archived = false
) {
  const entry = catalog.entries.find(
    (entry) => entry.type === type && entry.id === "default"
  )!
  const next = {
    ...catalog,
    entries: [
      ...catalog.entries,
      {
        ...entry,
        id: "test-style",
        label: "Test style",
        state: archived ? ("archived" as const) : ("active" as const),
      },
    ],
  }
  return { ...next, revision: await blockPresentationCatalogRevision(next) }
}

test.each([undefined, "default", "centered"])(
  "one-presentation Hero hides the selector even with retained choice %s",
  blockProfile(["hero"]),
  (presentationIdV1) => {
    const onChange = vi.fn()
    const block = {
      ...createSampleBlock("hero"),
      ...(presentationIdV1 === undefined ? {} : { presentationIdV1 }),
    }
    const { container } = render(
      <BlockPresentationSelector
        block={block}
        catalog={catalog}
        onChange={onChange}
      />
    )
    expect(container).toBeEmptyDOMElement()
    expect(onChange).not.toHaveBeenCalled()
  }
)

test(
  "no catalog means no choice controls",
  blockProfile(["hero"]),
  () => {
    const { container } = render(
      <BlockPresentationSelector
        block={createSampleBlock("hero")}
        onChange={vi.fn()}
      />
    )
    expect(container).toBeEmptyDOMElement()
  }
)

for (const type of ["hero", "rich-text"] as const) {
  test.each(["en", "fr"] as const)(
    `${type}: multiple catalog choices use the same selector in %s without a Hero confirmation`,
    blockProfile([type]),
    async (locale) => {
      const block = createSampleBlock(type)
      const before = JSON.stringify(block)
      const onChange = vi.fn()
      render(
        <BlockPresentationSelector
          block={block}
          catalog={await choices(type)}
          onChange={onChange}
        />,
        { locale }
      )
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" })
      fireEvent.click(await screen.findByRole("option", { name: "Test style" }))
      expect(onChange).toHaveBeenCalledOnce()
      expect(onChange.mock.calls[0][0]).toEqual({
        ...block,
        presentationIdV1: "test-style",
      })
      expect(onChange.mock.calls[0][0].primary).toBe(block.primary)
      if ("items" in block)
        expect(onChange.mock.calls[0][0].items).toBe(block.items)
      expect(JSON.stringify(block)).toBe(before)
      expect(
        screen.queryByRole("button", { name: /Confirm|Confirmer/ })
      ).not.toBeInTheDocument()
    }
  )
}

test(
  "a missing retained choice keeps its warning when other choices exist",
  blockProfile(["hero"]),
  async () => {
    const block = {
      ...createSampleBlock("hero"),
      presentationIdV1: "centered",
    }
    const onChange = vi.fn()
    render(
      <BlockPresentationSelector
        block={block}
        catalog={await choices("hero")}
        onChange={onChange}
      />
    )
    expect(screen.getByRole("status")).toHaveTextContent(
      "default design is shown"
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(block.presentationIdV1).toBe("centered")
  }
)

test(
  "archived presentations cannot be assigned",
  blockProfile(["hero"]),
  async () => {
    const block = createSampleBlock("hero")
    const onChange = vi.fn()
    render(
      <BlockPresentationSelector
        block={block}
        catalog={await choices("hero", true)}
        onChange={onChange}
      />
    )
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" })
    const option = await screen.findByRole("option", { name: "Test style" })
    expect(option).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(option)
    expect(onChange).not.toHaveBeenCalled()
  }
)
