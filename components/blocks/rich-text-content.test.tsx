import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { stylesheetText } from "@/test-utils/stylesheets"
import { readFileSync } from "node:fs"
import { StrictMode, cloneElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { BlockList } from "./block-list"
import { createSampleBlock } from "@/lib/blocks/sample"
import { BLOCK_COMPONENTS } from "./block-registry"
import { RichTextContent } from "./rich-text-content"
import { BASIC_PARAGRAPH_GAP } from "@/lib/rich-text/basic-text-paste"
import { parseFieldPath } from "@/components/block-kit/field-path"
import type { BlockRenderContext } from "@/lib/blocks/links"

const Banner = ({ block, ctx }: { block: Block; ctx: BlockRenderContext }) => BLOCK_COMPONENTS[bannerType](block as never, ctx)
const Article = ({ block, ctx }: { block: Block; ctx: BlockRenderContext }) => BLOCK_COMPONENTS[articleType](block as never, ctx)

const ctx: BlockRenderContext = {
  locale: "en",
  defaultLocale: "en",
  pagePaths: {},
  outline: { fields: {}, block: {} },
}

// A block may choose its own marked-word style. Both preview hooks must
// preserve that same block markup; browser checks cover the CSS cascade.
it("keeps a fixture block's marked-word styling through preview hooks", () => {
  const value = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "text", text: "Marked", marks: [{ type: "highlight" }] },
  ] }] })
  const fixture = (context: BlockRenderContext) => renderToStaticMarkup(
    <section className="[&_mark]:font-bold">
      <RichTextContent value={value} profile="full" fieldPath="primary.body" ctx={context} />
    </section>
  )
  const publicMarkup = fixture(ctx)
  const pagePreviewMarkup = fixture({ ...ctx, previewRichText: ({ rendered }) => rendered })
  const blockEditorMarkup = fixture({ ...ctx, previewRichText: ({ rendered }) => rendered })
  expect(publicMarkup).toContain('<mark>Marked</mark>')
  expect(publicMarkup).toContain('[&amp;_mark]:font-bold')
  expect(pagePreviewMarkup).toBe(publicMarkup)
  expect(blockEditorMarkup).toBe(publicMarkup)
})

it.each([
  ["fr", "« Un lieu accueillant »"],
  ["en", "“A welcoming place”"],
] as const)("%s blockquotes keep owner punctuation on the shared prose surface", (locale, text) => {
  const value = JSON.stringify({ type: "doc", content: [{
    type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  }] })
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(<RichTextContent value={value} profile="full" ctx={{ ...ctx, locale }} />)
  expect(container.firstElementChild).toHaveClass("prose")
  expect(container.querySelector("blockquote")?.textContent).toBe(text)
  // jsdom cannot compute pseudo-element content. Assert the shared CSS rule
  // that overrides Typography's before/after marks instead.
  const css = readFileSync("app/globals.css", "utf8")
  const override = css.match(/\/\* rich-text-quotes:start \*\/[\s\S]*?\/\* rich-text-quotes:end \*\//)?.[0]
  expect(override).toBeDefined()
  expect(override).toContain("@layer utilities")
  expect(override).toContain(".prose :where(blockquote p:first-of-type):not(:where(.not-prose, .not-prose *))::before,")
  expect(override).toContain(".prose :where(blockquote p:last-of-type):not(:where(.not-prose, .not-prose *))::after {")
  expect(override).toContain("content: none;")
  expect(stylesheetText("app/site.css")).toContain(override)
})

// A post with a table and code: Typography gives space only to `thead th`, but
// the head row stands in the tbody, so its words stood beside their column.
it("full rich text: head cells take the space of the cells, code has no backticks, the dark code box has a surface", () => {
  const cell = (type: string, text: string) => ({ type, content: [{ type: "paragraph", content: [{ type: "text", text }] }] })
  const value = JSON.stringify({ type: "doc", content: [{ type: "table", content: [
    { type: "tableRow", content: [cell("tableHeader", "Tyre"), cell("tableHeader", "Pressure")] },
    { type: "tableRow", content: [cell("tableCell", "Front"), cell("tableCell", "1.9 bar")] },
  ] }] })
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(<RichTextContent value={value} profile="full" ctx={ctx} />)
  expect([...container.querySelectorAll(".prose tbody th")].map((th) => th.textContent)).toEqual(["Tyre", "Pressure"])
  // jsdom has no Typography. The browser measures the look; here the shared rules.
  const rule = readFileSync("app/globals.css", "utf8").match(/\/\* rich-text-tables-code:start \*\/[\s\S]*?\/\* rich-text-tables-code:end \*\//)?.[0]
  expect(rule).toContain(":where(.prose) :where(tbody th):not(:where(.not-prose, .not-prose *)) {\n    padding: 0.5714286em;")
  expect(rule).toContain(".prose :where(code):not(:where(.not-prose, .not-prose *))::before,")
  expect(rule).toContain("--tw-prose-invert-pre-bg: var(--muted);")
})

// A2 owner order 2026-12-01 (9h, "yes wysiwg"): an empty paragraph (Enter
// twice) keeps one line, as in the editor, where ProseMirror puts a trailing
// <br> in it. The renderer keeps the plain <p></p>; one shared prose rule
// gives it one line of the paragraph's own line height (no hard-coded size).
it.each(["full", "basic"] as const)("%s rich text keeps an empty paragraph one line high", (profile) => {
  const value = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "One" }] },
    { type: "paragraph" },
    { type: "paragraph", content: [{ type: "text", text: "Two" }] },
  ] })
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(<RichTextContent value={value} profile={profile} ctx={ctx} />)
  expect(container.firstElementChild).toHaveClass("prose")
  expect([...container.querySelectorAll("p")].map((p) => p.innerHTML)).toEqual(["One", "", "Two"])
  // jsdom cannot compute the lh unit. Assert the shared CSS rule instead; the
  // live preview and public page measure it.
  const css = readFileSync("app/globals.css", "utf8")
  const rule = css.match(/\/\* rich-text-empty-paragraph:start \*\/[\s\S]*?\/\* rich-text-empty-paragraph:end \*\//)?.[0]
  expect(rule).toBeDefined()
  expect(rule).toContain("@layer utilities")
  expect(rule).toContain(".prose :where(p:empty):not(:where(.not-prose, .not-prose *)) {")
  expect(rule).toContain("min-height: 1lh;")
  expect(rule).not.toMatch(/\d+px/)
  expect(stylesheetText("app/site.css")).toContain(rule)
})

describe("rich-text optional admin interception", () => {
  it("keeps public title/body markup free of editing scaffolding", blockProfile([]), () => {
    const html = renderToStaticMarkup(
      <>
        <Banner block={createSampleBlock(bannerType)} ctx={ctx} />
        <Article block={createSampleBlock(articleType)} ctx={ctx} />
      </>
    )
    expect(html).not.toMatch(/data-preview|contenteditable|ProseMirror/)
    expect(html).toContain("<h1")
    expect(html).toContain("font-public-heading")
  })

  it("passes explicit descriptor paths and preserves public markup", blockProfile([]), () => {
    const intercept = vi.fn(
      (
        field: Parameters<NonNullable<BlockRenderContext["previewRichText"]>>[0]
      ) => field.rendered
    )
    const block = createSampleBlock(bannerType)
    const intercepted = renderToStaticMarkup(
      <Banner block={block} ctx={{ ...ctx, previewRichText: intercept }} />
    )
    const normal = renderToStaticMarkup(<Banner block={block} ctx={ctx} />)
    expect(intercepted).toBe(normal)
    expect(intercept.mock.calls.map(([field]) => field.fieldPath)).toEqual([
      "primary.heading",
      "primary.description",
    ])
    expect(
      intercept.mock.calls.map(([field]) => [
        field.fieldPath,
        field.contract,
        field.profile,
      ])
    ).toEqual([
      ["primary.heading", "title", "inline"],
      ["primary.description", "inline", "inline"],
    ])
  })

  it("never intercepts an uninstrumented rich-text renderer", () => {
    const intercept = vi.fn()
    renderToStaticMarkup(
      <RichTextContent
        value="Text"
        profile="inline"
        ctx={{ ...ctx, previewRichText: intercept }}
      />
    )
    expect(intercept).not.toHaveBeenCalled()
  })
})

for (const profileRow of [
  [bannerType, "primary.description"],
] as const) {
  it.each([profileRow])("%s %s takes the field typography on its inline paragraph host", blockProfile([]),
    (type, path) => {
      const fields: Parameters<
        NonNullable<BlockRenderContext["previewRichText"]>
      >[0][] = []
      const context = {
        ...ctx,
        previewRichText: (
          field: Parameters<NonNullable<BlockRenderContext["previewRichText"]>>[0]
        ) => {
          fields.push(field)
          return isValidElement<Record<string, unknown>>(field.rendered)
            ? cloneElement(field.rendered, {
                "data-body-typography-proof": field.fieldPath,
              })
            : field.rendered
        },
      }
      const html = renderToStaticMarkup(
        <Banner block={createSampleBlock(type)} ctx={context} />
      )
      const field = fields.find(
        (field) => field.fieldPath === parseFieldPath(path).join(".")
      )
      expect(field).toBeDefined()
      expect(field!.contract).toBe("inline")
      const container = document.createElement("div")
      container.innerHTML = html
      const bodyHost = container.querySelector<HTMLElement>(
        `[data-body-typography-proof="${parseFieldPath(path).join(".")}"]`
      )!
      expect(bodyHost).not.toBeNull()
      expect(bodyHost.tagName).toBe("P")
      expect(bodyHost.classList).toContain("text-lead")
      expect(bodyHost.querySelector(".prose, p, div")).toBeNull()
    }
  )
}

it.each(["basic", "inline", "full"] as const)("%s display applies the shared gap only to basic and retains stored paragraphs", (profile) => {
  const value = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "One" }] },
    { type: "paragraph" },
    { type: "paragraph", content: [{ type: "text", text: "Two" }] },
  ] })
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(<RichTextContent value={value} profile={profile} />)
  const host = container.firstElementChild!
  for (const utility of BASIC_PARAGRAPH_GAP.split(" "))
    expect(host.classList.contains(utility)).toBe(profile === "basic")
  if (profile !== "inline") expect(host.querySelectorAll(":scope > p")).toHaveLength(3)
})

// A2 walk 3, fix 10: the preview renders on the client, where React may call a
// mapped heading twice (Strict Mode). It showed a body h2 then a pasted h1 as
// h4, h3 while the public page showed h3, h3. Both use one outline rule.
describe("body heading outline in the client preview", () => {
  const body = JSON.stringify({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "We bake with local flour." }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Opening hours" }] },
    { type: "paragraph", content: [{ type: "text", text: "Every day from 7 a.m." }] },
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Pasted big title" }] },
    { type: "paragraph", content: [{ type: "text", text: "Under it." }] },
  ] })
  it.each([
    ["with a section heading", "About our bakery today", ["H2", "H2", "H1"]],
    ["without a section heading", "", ["H2", "H1"]],
  ] as const)("%s, the preview matches the public page", blockProfile([]), (_case, title, tags) => {
    const sample = createSampleBlock(articleType)
    const block = {
      ...sample,
      id: "rich-text-1",
      primary: {
        ...(sample as { primary: object }).primary,
        heading: JSON.stringify(buildPMDocForContract(title, { contract: "title" })),
        body,
      },
    } as Block
    const outline = resolvePageOutline({ blocks: [block], locale: "en", mode: "section" })
    const tree = <BlockList blocks={[block]} ctx={ctx} outline={outline} />
    const headings = (root: ParentNode) =>
      [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((heading) => heading.tagName)
    const publicPage = document.createElement("div")
    publicPage.innerHTML = renderToStaticMarkup(tree)
    expect(headings(publicPage)).toEqual(tags)
    const preview = render(<StrictMode>{tree}</StrictMode>)
    expect(headings(preview.container)).toEqual(tags)
    preview.rerender(<StrictMode>{tree}</StrictMode>)
    expect(headings(preview.container)).toEqual(tags)
    preview.unmount()
  })
})
