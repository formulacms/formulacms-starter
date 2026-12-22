import { render } from "@testing-library/react"
import { describe, expect, test } from "vitest"
import { RichTextContent } from "./rich-text-content"
import type { BlockRenderContext } from "@/lib/blocks/links"

import { toFieldShape } from "@/convex/lib/richtext/shape"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { toComparisonForm } from "@/convex/lib/richtext/comparison"

const ctx = { locale: "en" } as BlockRenderContext
function doc(nodes: unknown[]) {
  return JSON.stringify({ type: "doc", content: nodes })
}

describe("RF2a current-shape readers", () => {
  test("renders a future heading-shaped field through the inline profile", () => {
    const heading = doc([
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Future title" }],
      },
    ])
    const { container } = render(
      <RichTextContent value={heading} profile="inline" ctx={ctx} />
    )
    expect(container.textContent).toContain("Future title")
    expect(container.querySelector("h3")).toBeNull()
  })

  test("title upcast removes link marks and edge-empty paragraphs", () => {
    const source = doc([
      { type: "paragraph" },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "A",
            marks: [{ type: "link", attrs: { href: "/gone" } }],
          },
        ],
      },
      { type: "paragraph" },
    ])
    const converted = toFieldShape(
      resolveFieldContract({
        contract: "title",
        heading: { role: "itemTitle" },
      }),
      source
    )
    expect(converted.removedLinks).toEqual([{ href: "/gone" }])
    expect(JSON.parse(converted.value).content[0].type).toBe("heading")
  })

  test("comparison keeps two breaks for empty edge paragraphs", () => {
    const source = doc([
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "A" }] },
      { type: "paragraph" },
    ])
    const result = JSON.parse(toComparisonForm("inline", source))
    expect(
      result.content[0].content.filter(
        (node: { type: string }) => node.type === "hardBreak"
      )
    ).toHaveLength(4)
  })
})
