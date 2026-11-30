import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, describe, expect, it } from "vitest"
import { getContentTypeRenderer } from "."
import type { BlockBodyRendererProps } from "./types"
import { PageLivePreviewCanvas } from "@/components/admin/page-live-preview-canvas"
import { AdminI18nProvider } from "@/test-utils/admin-i18n"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { readPageHeading } from "@/convex/lib/contentTypes/pageHeading"
import {
  readBlockPresentationCatalog,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentations"
import { INSTALLED_BLOCK_TYPES, readBlockDefinition, type Block } from "@/convex/lib/blocks"
import { CONTENT_TYPES } from "@/convex/lib/contentTypes"

let catalog: BlockPresentationCatalog
beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
})
// A reduced starter may omit every opener while retaining page-owned headings.
const openerType = INSTALLED_BLOCK_TYPES.find((type) => readBlockDefinition(type)?.opensPage)
const cases = [
  "empty body",
  "opener first",
  "non-opener first",
  "all blocks disabled",
  "uninstalled opener",
] as const
const locales = ["en", "fr"] as const
type HeadingPageType = Extract<
  BlockBodyRendererProps["page"]["pageType"],
  "page" | "landing-page" | "post" | "author"
>
const types = CONTENT_TYPES.filter(
  (type): type is HeadingPageType =>
    ["page", "landing-page", "post", "author"].includes(type)
)
function heading(locale: string) {
  return JSON.stringify({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: locale === "fr" ? "Votre matin " : "Your morning ",
            marks: [
              { type: "bold" },
              { type: "italic" },
              { type: "underline" },
            ],
          },
          {
            type: "text",
            text: locale === "fr" ? "commence ici" : "starts here",
            marks: [{ type: "strike" }, { type: "highlight" }],
          },
        ],
      },
    ],
  })
}
function input(
  type: (typeof types)[number],
  locale: string,
  scenario: (typeof cases)[number]
): BlockBodyRendererProps {
  const hero = openerType ? { ...createSampleBlock(openerType), id: "opener" } : undefined
  const section = { ...createSampleBlock("rich-text-body"), id: "body" }
  const blocks: Block[] =
    !hero
      ? scenario === "empty body" ? [] : [{ ...section, enabled: scenario !== "all blocks disabled" }]
      : scenario === "empty body"
      ? []
      : scenario === "non-opener first"
        ? [section, hero]
        : scenario === "all blocks disabled"
          ? [
              { ...hero, enabled: false },
              { ...section, enabled: false },
            ]
          : [hero, section]
  const content = {
    title: "This title must never become the page h1",
    heading: heading(locale),
    blocks,
  }
  const common = {
    _id: "page-fixture" as BlockBodyRendererProps["page"]["_id"],
    updatedAt: 0,
    content: { [locale]: content },
  }
  const page: BlockBodyRendererProps["page"] = type === "author"
    ? { ...common, pageType: type, name: locale === "fr" ? "Camille Martin" : "Alex Smith", socials: [] }
    : type === "post"
      ? { ...common, pageType: type, featured: false, promoteToFront: false }
      : type === "page"
        ? { ...common, pageType: "page" }
        : { ...common, pageType: type }
  return {
    page,
    content,
    blocks,
    locale,
    renderLocale: locale,
    defaultLocale: "en",
    bylines: [],
    ctx: {
      locale,
      defaultLocale: "en",
      pagePaths: {},
      presentationCatalog:
        scenario === "uninstalled opener"
          ? {
              ...catalog,
              installedTypes: catalog.installedTypes.filter(
                (type) => type !== openerType
              ),
            }
          : undefined,
    },
  }
}
function dom(html: string) {
  return new DOMParser().parseFromString(html, "text/html")
}
function check(
  html: string,
  type: (typeof types)[number],
  props: BlockBodyRendererProps
) {
  const doc = dom(html)
  const headings = doc.querySelectorAll("h1")
  expect(headings).toHaveLength(1)
  const expected =
    type === "author"
      ? props.locale === "fr"
        ? "Camille Martin"
        : "Alex Smith"
      : readPageHeading({
          heading:
            "heading" in props.content ? props.content.heading : undefined,
        })
  expect(headings[0].textContent).toBe(expected)
  expect(headings[0].classList.contains("sr-only")).toBe(false)
  if (type !== "author")
    expect(headings[0].querySelector("s")?.textContent).toBe(
      props.locale === "fr" ? "commence ici" : "starts here"
    )
  expect(headings[0].querySelector("a")).toBeNull()
}
describe.each(types)("one page-owned h1: %s", (type) => {
  describe.each(locales)("locale %s", (locale) => {
    it.each(cases.filter((scenario) => openerType ||
      !["opener first", "uninstalled opener"].includes(scenario)
    ))(
      "public renderer and PageLivePreviewCanvas: %s",
      (scenario) => {
        const props = input(type, locale, scenario)
        const renderer = getContentTypeRenderer(type)
        if (renderer.kind !== "blockBody")
          throw new Error("Expected a block body")
        const Renderer = renderer.Component
        check(renderToStaticMarkup(<Renderer {...props} />), type, props)
        check(
          renderToStaticMarkup(
            <AdminI18nProvider locale={locale}>
              <PageLivePreviewCanvas
                title={props.content.title}
                heading={heading(locale)}
                blocks={props.blocks}
                locale={locale}
                defaultLocale="en"
                selectedBlockId={null}
                renderContext={props.ctx}
                onSelectBlock={() => {}}
                onSelectField={() => {}}
                onInlineEditCommit={() => {}}
                renderPage={(blocks, ctx) => (
                  <Renderer {...props} blocks={blocks} ctx={ctx} />
                )}
              />
            </AdminI18nProvider>
          ),
          type,
          props
        )
      }
    )
  })
})
describe.each(locales)("PageLivePreviewCanvas default host: %s", (locale) => {
  it.each(cases.filter((scenario) => openerType ||
      !["opener first", "uninstalled opener"].includes(scenario)
    ))("one Heading for %s", (scenario) => {
    const props = input("page", locale, scenario)
    check(
      renderToStaticMarkup(
        <AdminI18nProvider locale={locale}>
          <PageLivePreviewCanvas
            title={props.content.title}
            heading={heading(locale)}
            blocks={props.blocks}
            locale={locale}
            defaultLocale="en"
            selectedBlockId={null}
            renderContext={props.ctx}
            onSelectBlock={() => {}}
            onSelectField={() => {}}
            onInlineEditCommit={() => {}}
          />
        </AdminI18nProvider>
      ),
      "page",
      props
    )
  })
  it.each([undefined, ""])(
    "never falls back to title when Heading is %s",
    (value) => {
      for (const scenario of cases) {
        const props = input("page", locale, scenario)
        const Renderer = getContentTypeRenderer("page")
        if (Renderer.kind !== "blockBody")
          throw new Error("Expected a block body")
        const content = { ...props.content, heading: value }
        expect(
          dom(
            renderToStaticMarkup(
              <Renderer.Component {...props} content={content} />
            )
          ).querySelectorAll("h1")
        ).toHaveLength(0)
      }
    }
  )
})

it("keeps all title emphasis and strips links through the existing title contract", () => {
  const props = input("page", "en", "opener first")
  const marks = [
    "bold",
    "italic",
    "strike",
    "underline",
    "highlight",
    "subscript",
    "superscript",
  ]
  const value = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: marks.map((type, index) => ({
          type: "text",
          text: type + (index === marks.length - 1 ? "" : " "),
          marks: [
            { type },
            { type: "link", attrs: { href: "https://example.com" } },
          ],
        })),
      },
    ],
  })
  const Renderer = getContentTypeRenderer("page")
  if (Renderer.kind !== "blockBody") throw new Error("Expected a block body")
  const doc = dom(
    renderToStaticMarkup(
      <Renderer.Component
        {...props}
        content={{ ...props.content, heading: value }}
      />
    )
  )
  const h1 = doc.querySelector("h1")!
  for (const tag of ["strong", "em", "s", "u", "mark", "sub", "sup"])
    expect(h1.querySelector(tag)).not.toBeNull()
  expect(h1.querySelector("a")).toBeNull()
  expect(h1.textContent).toBe(readPageHeading({ heading: value }))
})
