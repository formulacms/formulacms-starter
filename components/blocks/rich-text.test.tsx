import { createDefaultBlock, type Block } from "@/convex/lib/blocks"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { cloneElement, isValidElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test, vi } from "vitest"
import { EMPTY_PM_DOC } from "@/convex/lib/blocks/primitives"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { BlockList } from "./block-list"
import { RichTextSection } from "./rich-text"

import type { BlockRenderContext } from "@/lib/blocks/links"

test.each(["en", "fr"])(
  "Rich text preserves full content and public marker absence in %s", blockProfile([]),
  (locale) => {
    const block = {
      ...createSampleBlock("rich-text"),
      primary: {
        body: '<h2>Body</h2><p><strong>Strong</strong> <a href="https://example.com">link</a></p>',
      },
    }
    const before = JSON.stringify(block)
    const html = renderToStaticMarkup(
      <RichTextSection
        block={block}
        ctx={{ locale, defaultLocale: "en", pagePaths: {} }}
      />
    )
    // The outer element carries no padding, margin or width class: the shared
    // block space (app/globals.css) and a saved value own them. The column is
    // centred by the heading header and the body host.
    const doc = new DOMParser().parseFromString(html, "text/html")
    const outer = doc.body.firstElementChild!
    expect(outer.tagName).toBe("SECTION")
    expect(outer.getAttribute("class")).toBe(
      "[&_mark]:bg-mark-background [&_mark]:text-mark-foreground"
    )
    expect(outer.getAttribute("class")).not.toMatch(
      /(^|\s)(-?[pm][trblxy]?-|mx-auto|max-w-|py-section)/
    )
    const body = outer.querySelector(".prose")!.parentElement!
    expect(body.className).toBe("mx-auto max-w-prose-content")
    expect(body.parentElement).toBe(outer)
    expect(html).toContain("<strong>Strong</strong>")
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain("prose max-w-none prose-neutral prose-p:my-[var(--public-paragraph-gap)] dark:prose-invert")
    expect(html).not.toMatch(
      /data-(preview|tweak|renderer|revision|profile|provenance)/
    )
    expect(JSON.stringify(block)).toBe(before)
  }
)

test.each(["en", "fr"])("Rich text reads the same named mark colours in the block editor, page preview and public page in %s", blockProfile([]), (locale) => {
  const block = {
    ...createSampleBlock("rich-text"),
    primary: {
      body: JSON.stringify({
        type: "doc",
        content: [{
          type: "paragraph",
          content: [
            { type: "text", text: "Highlighted", marks: [{ type: "highlight" }] },
            { type: "text", text: " paragraph" },
          ],
        }],
      }),
    },
  }
  const editing: BlockRenderContext = {
    locale,
    defaultLocale: "en",
    pagePaths: {},
    previewRichText: () => (
      <div className="ProseMirror"><p><mark>Highlighted</mark> paragraph</p></div>
    ),
  }
  const preview: BlockRenderContext = {
    ...editing,
    previewRichText: ({ rendered }) => rendered,
  }
  for (const ctx of [undefined, preview, editing]) {
    const root = document.createElement("div")
    root.innerHTML = renderToStaticMarkup(<RichTextSection block={block} ctx={ctx} />)
    const section = root.querySelector("section")
    expect(section?.classList.contains("[&_mark]:bg-mark-background")).toBe(true)
    expect(section?.classList.contains("[&_mark]:text-mark-foreground")).toBe(true)
    expect(section?.classList.contains("[&_mark]:text-inherit")).toBe(false)
    expect(root.querySelector("mark")?.closest("section")).toBe(section)
    if (ctx === editing) expect(section?.querySelector(".ProseMirror mark")).not.toBeNull()
  }
})

test("Rich text marks the heading and the body once each on the kit host", blockProfile([]), () => {
  const paths: string[] = []
  const previewKitBlock = vi.fn((node) => node)
  const ctx: BlockRenderContext = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
    previewKitBlock,
    previewRichText: ({ rendered, fieldPath }) => {
      paths.push(fieldPath)
      return isValidElement(rendered)
        ? cloneElement(rendered, { "data-preview-field": fieldPath } as object)
        : rendered
    },
  }
  const html = renderToStaticMarkup(
    <RichTextSection block={createSampleBlock("rich-text")} ctx={ctx} />
  )
  expect(paths).toEqual(["primary.heading", "primary.body"])
  expect(html.match(/data-preview-field=/g)).toHaveLength(2)
  expect(previewKitBlock).toHaveBeenCalledOnce()
})

test.each(["", "<p></p>", '{"type":"doc","content":[{"type":"paragraph"}]}'])(
  "Rich text keeps empty %s host-free", blockProfile([]),
  (body) => {
    const block = { ...createSampleBlock("rich-text"), primary: { body } }
    expect(renderToStaticMarkup(<RichTextSection block={block} />)).toBe("")
  }
)

test("Rich text keeps rule-only content visible through the shared outline predicate", blockProfile([]), () => {
  const block = {
    ...createSampleBlock("rich-text"),
    primary: { body: '{"type":"doc","content":[{"type":"horizontalRule"}]}' },
  }
  expect(renderToStaticMarkup(<RichTextSection block={block} />)).toContain("<hr")
})

const headingDoc = (level: number, text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text }] }],
  })

function renderOnPage(primary: Record<string, unknown>) {
  const block = { ...createSampleBlock("rich-text"), id: "rich", primary } as ReturnType<
    typeof createSampleBlock<"rich-text">
  >
  const outline = resolvePageOutline({ blocks: [block], locale: "en", mode: "section" })
  const root = document.createElement("div")
  root.innerHTML = renderToStaticMarkup(
    <BlockList
      blocks={[block]}
      outline={outline}
      ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
    />
  )
  return {
    headings: [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map(
      (node) => `${node.tagName} ${node.textContent?.trim()}`
    ),
    section: root.querySelector("section"),
  }
}

test("Rich text prints its title and each body heading at the saved level", blockProfile([]), () => {
  const { headings, section } = renderOnPage({
    heading: headingDoc(2, "A clear place to start"),
    body: headingDoc(2, "Inside the body"),
  })
  expect(headings).toEqual(["H2 A clear place to start", "H2 Inside the body"])
  expect(section?.getAttribute("aria-labelledby")).toBe("rich-heading")
})

test.each([
  ["absent", {}],
  ["empty", { heading: EMPTY_PM_DOC }],
  ["an empty heading node", { heading: '{"type":"doc","content":[{"type":"heading","attrs":{"level":2}}]}' }],
])("Rich text with the heading %s prints the body heading at its saved level and no title", blockProfile([]), (_label, heading) => {
  const { headings, section } = renderOnPage({ ...heading, body: headingDoc(2, "Inside the body") })
  expect(headings).toEqual(["H2 Inside the body"])
  expect(section?.hasAttribute("aria-labelledby")).toBe(false)
})

// Public and draft rendering keep the empty body hidden; the admin slot is
// separately exercised by page-live-preview.test.tsx.
test("a new empty Rich text body is hidden in public and draft output", () => {
  const block = { ...createDefaultBlock("rich-text"), id: "rich-text-1" } as Extract<Block, { type: "rich-text" }>
  const base = { locale: "en", defaultLocale: "en", pagePaths: {} }
  for (const ctx of [base, { ...base, isPreview: true }])
    expect(renderToStaticMarkup(<RichTextSection block={block} ctx={ctx} />)).toBe("")
})
