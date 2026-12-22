import { describe, expect, it } from "vitest"
import { screen } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import { group, list, text } from "@/convex/lib/blocks/primitives"
import type { AdminContentType } from "@/lib/admin/content-types"
import { ContentTypeFieldsPanel } from "./content-type-fields-panel"

// The shipped Page descriptor has no authorable fields of its own, so these
// cases inject one through `descriptorOverride`. Real-descriptor coverage
// rides on the test types in `content-type-fields-panel.types.test.tsx`.

const pageSummary: AdminContentType = {
  type: "page",
  singular: "Page",
  plural: "Pages",
  routable: true,
  dictionaryKey: "page",
}

describe("ContentTypeFieldsPanel", () => {
  it("excludes system-owned localized keys (title/metaTitle/metaDescription) via ownership map", () => {
    // Hermetic mock descriptor — no ConvexProvider needed. The ownership map
    // filters the three keys before FieldsEditor sees them.
    render(
      <ContentTypeFieldsPanel
        contentType={pageSummary}
        sharedValues={{}}
        localizedValues={{
          title: "not rendered here",
          metaTitle: "not rendered here either",
          metaDescription: "still not",
        }}
        onSharedChange={() => {}}
        onLocalizedChange={() => {}}
        currentLocale="en"
        descriptorOverride={{
          sharedFields: {},
          localizedFields: {
            title: text(),
            metaTitle: text().optional(),
            metaDescription: text({ multiline: true }).optional(),
          },
        }}
      />,
    )
    // Every localized key is system-owned → panel returns null entirely
    // when sharedFields is empty. Value strings must not appear anywhere.
    expect(screen.queryByDisplayValue("not rendered here")).toBeNull()
    expect(screen.queryByDisplayValue("not rendered here either")).toBeNull()
  })

  it("renders shared fields named tags or authorIds like any other field", () => {
    // These names were reserved for the post editor until 2026-12-02.
    render(
      <ContentTypeFieldsPanel
        contentType={pageSummary}
        sharedValues={{
          tags: "rendered",
          authorIds: "also rendered",
          category: "kept",
        }}
        localizedValues={{}}
        onSharedChange={() => {}}
        onLocalizedChange={() => {}}
        currentLocale="en"
        descriptorOverride={{
          sharedFields: {
            tags: text().optional(),
            authorIds: text().optional(),
            category: text().optional(),
          },
          localizedFields: {},
        }}
      />,
    )
    expect(screen.getByDisplayValue("kept")).toBeInTheDocument()
    expect(screen.getByDisplayValue("rendered")).toBeInTheDocument()
    expect(screen.getByDisplayValue("also rendered")).toBeInTheDocument()
  })

  it("returns null when descriptor has zero authorable fields after ownership filter", () => {
    // `page` descriptor: empty sharedFields; localized = {title, metaTitle,
    // metaDescription} which are all system-owned. Nothing to render.
    const { container } = render(
      <ContentTypeFieldsPanel
        contentType={pageSummary}
        sharedValues={{}}
        localizedValues={{}}
        onSharedChange={() => {}}
        onLocalizedChange={() => {}}
        currentLocale="en"
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it("mock blockBody:false descriptor renders a pure form (no block affordance in DOM)", () => {
    // No shipped descriptor has `blockBody:false` today, so the pure-form
    // path is exercised via a descriptorOverride. This asserts the plan's
    // C8 guarantee: `ContentTypeFieldsPanel` is block-agnostic — the block
    // zone is composed by the host, so nothing here mentions "block" and
    // no picker / toolbar / add-section affordance renders inside the
    // panel's tree.
    render(
      <ContentTypeFieldsPanel
        contentType={pageSummary}
        sharedValues={{ personName: "", quote: "" }}
        localizedValues={{}}
        onSharedChange={() => {}}
        onLocalizedChange={() => {}}
        currentLocale="en"
        descriptorOverride={{
          sharedFields: {
            personName: text({ placeholder: "Person name" }),
            quote: text({ multiline: true, placeholder: "Their words" }),
            highlights: list(
              group({ label: text() }),
            ).optional(),
          },
          localizedFields: {},
        }}
      />,
    )
    // Fields render.
    expect(screen.getByPlaceholderText("Person name")).toBeInTheDocument()
    expect(screen.getByPlaceholderText("Their words")).toBeInTheDocument()
    // No block-composition affordance leaks in from FieldsEditor.
    const dom = document.body.textContent ?? ""
    expect(dom.toLowerCase()).not.toContain("block")
    expect(screen.queryByRole("button", { name: /add section/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /pick block/i })).toBeNull()
  })
})
