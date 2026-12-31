import { describe, expect, it, vi } from "vitest"
import { cleanup, screen } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import {
  boolean,
  date,
  datetime,
  geopoint,
  group,
  image,
  link,
  list,
  number,
  richText,
  select,
  text,
} from "@/convex/lib/blocks/primitives"
import type { DescriptorFieldMap } from "@/convex/lib/contentTypes"
import en from "@/messages/admin/en.json"
import type { AdminContentType } from "@/lib/admin/content-types"
import { ContentTypeFieldsPanel } from "./content-type-fields-panel"

// The time zone of the site, for a date with a time.
const site = vi.hoisted(() => ({ timezone: null }))
vi.mock("convex/react", () => ({ useQuery: () => undefined, useQuery_experimental: () => ({ status: "success", data: site }) }))
vi.mock("./media-picker", () => ({ MediaPicker: () => null }))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
  usePrompt: () => vi.fn(),
}))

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

  // Owner, 2026-12-30: "hide All locales and EN when only one language", then
  // one date for all languages ("yes one date"), with a line under the field.
  describe("the words about languages", () => {
    const published = date().optional()
    const shortText = text({ multiline: true })
    const SAME = "Same in every language."
    const SAME_DATE = "Same date in every language."
    const show = (
      multipleLanguages: boolean,
      sharedFields: DescriptorFieldMap,
      localizedFields: DescriptorFieldMap = {},
      sharedValues: Record<string, unknown> = {},
      locale: "en" | "fr" = "en"
    ) =>
      render(
        <ContentTypeFieldsPanel
          contentType={pageSummary}
          sharedValues={sharedValues}
          localizedValues={{}}
          onSharedChange={() => {}}
          onLocalizedChange={() => {}}
          currentLocale="en"
          multipleLanguages={multipleLanguages}
          descriptorOverride={{ sharedFields, localizedFields }}
        />,
        { locale }
      ).container
    const words = /All locales|^EN$|language/
    const paths = (panel: HTMLElement) =>
      [...panel.querySelectorAll("[data-block-field-path]")].map((field) =>
        field.getAttribute("data-block-field-path")
      )

    it.each<[string, DescriptorFieldMap, DescriptorFieldMap, string[], string[]]>([
      ["shared fields and fields per language", { published }, { shortText }, ["shared.published", "localized.en.shortText"], [SAME_DATE]],
      ["only shared fields", { published }, {}, ["shared.published"], [SAME_DATE]],
      ["only fields per language", {}, { shortText }, ["localized.en.shortText"], []],
      ["short shared fields in the row above", { published, category: text().optional(), featured: boolean({ default: false }) }, { shortText }, ["shared.category", "shared.published", "localized.en.shortText"], [SAME, SAME, SAME_DATE]],
    ])("%s: no headings, and a line under each shared field only with two languages", (_name, shared, localized, order, lines) => {
      const one = show(false, shared, localized)
      expect(screen.queryByText(words)).toBeNull()
      expect(paths(one)).toEqual(order)
      expect(one.querySelector("h3, section, [title], [aria-describedby]")).toBeNull()
      cleanup()
      const two = show(true, shared, localized)
      expect(screen.queryAllByText(words).map((word) => word.textContent)).toEqual(lines)
      expect(paths(two)).toEqual(order)
      expect(two.querySelector("h3, section, [title]")).toBeNull()
    })

    it("the French admin says it in French", () => {
      show(true, { published, category: text().optional() }, {}, {}, "fr")
      expect(screen.getByText("Même date dans toutes les langues.")).toBeInTheDocument()
      expect(screen.getByText("Identique dans toutes les langues.")).toBeInTheDocument()
    })

    it("a screen reader hears the line with each kind of field, once, after a help text that is there", async () => {
      show(
        true,
        {
          published,
          at: datetime().optional(),
          category: text().optional(),
          featured: boolean({ default: false }),
          summary: text({ multiline: true }),
          level: select({ options: ["low", "high"], default: "low" }),
          places: number({ default: 1 }),
          more: link(),
          where: geopoint().optional(),
          cover: image().optional(),
          body: richText({ profile: "full" }).optional(),
          facts: list(group({ fact: text() })),
        },
        {},
        { more: { type: "external", url: "/contact" }, facts: [{ fact: "Fast" }] }
      )
      const described = (role: string, name: string | RegExp) =>
        expect(screen.getByRole(role, { name }))
      expect(screen.getByLabelText("Published", { selector: "input" })).toHaveAccessibleDescription(SAME_DATE)
      expect(screen.getByLabelText("At", { selector: "input" })).toHaveAccessibleDescription(SAME_DATE)
      described("textbox", "Category").toHaveAccessibleDescription(SAME)
      described("switch", /Featured/).toHaveAccessibleDescription(SAME)
      described("textbox", "Summary").toHaveAccessibleDescription(SAME)
      described("combobox", "Level").toHaveAccessibleDescription(SAME)
      described("spinbutton", "Places").toHaveAccessibleDescription(SAME)
      described("combobox", /^More/).toHaveAccessibleDescription(SAME)
      expect(screen.getByDisplayValue("/contact")).toHaveAccessibleDescription(
        `${en.editor.fields.link.siteAddressHint} ${SAME}`
      )
      described("group", "Where").toHaveAccessibleDescription(SAME)
      described("group", "Cover").toHaveAccessibleDescription(SAME)
      described("group", "Facts").toHaveAccessibleDescription(SAME)
      expect(await screen.findByRole("textbox", { name: "Body" })).toHaveAccessibleDescription(SAME)
      // A field inside a list entry does not repeat the line of its list.
      expect(screen.getByDisplayValue("Fast")).not.toHaveAccessibleDescription()
    })
  })
})
