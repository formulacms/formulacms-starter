import { describe, expect, it } from "vitest"
import { cloneElement, createElement, isValidElement } from "react"
import { RichTextContent } from "@/components/blocks/rich-text-content"
import { renderToStaticMarkup } from "react-dom/server"
import { group, richText } from "@/convex/lib/blocks/primitives"
import { RichText, bindBlockFields, HeadingSlot } from "./index"
import type { BlockRenderContext } from "@/lib/blocks/links"

const doc = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Title", marks: [{ type: "bold" }] }],
    },
  ],
})
const context: BlockRenderContext = {
  locale: "en",
  defaultLocale: "en",
  pagePaths: {},
}

describe("resolved contract kit dispatch", () => {
  it.each(["inline", "basic", "full"] as const)(
    "renders profile %s byte-identically to its contract alias",
    (profile) => {
      const legacy = bindBlockFields(
        { primary: group({ body: richText({ profile }) }) },
        { primary: { body: doc } }
      )
      const current = bindBlockFields(
        { primary: group({ body: richText({ contract: profile }) }) },
        { primary: { body: doc } }
      )
      expect(
        renderToStaticMarkup(
          <RichText fields={current} fieldPath="primary.body" ctx={context} />
        )
      ).toBe(
        renderToStaticMarkup(
          <RichText fields={legacy} fieldPath="primary.body" ctx={context} />
        )
      )
      // Frozen pre-RF3 profile dispatch and host shape, independent of the kit.
      const previousProfileOutput = createElement(
        profile === "inline" ? "span" : "div",
        {},
        <RichTextContent
          value={doc}
          profile={profile}
          ctx={context}
          fieldPath="primary.body"
        />
      )
      expect(
        renderToStaticMarkup(
          <RichText fields={legacy} fieldPath="primary.body" ctx={context} />
        )
      ).toBe(renderToStaticMarkup(previousProfileOutput))
      for (const value of ["", '{"type":"doc","content":[]}']) {
        const empty = bindBlockFields(
          { primary: group({ body: richText({ contract: profile }) }) },
          { primary: { body: value } }
        )
        expect(empty.isEmpty("primary.body")).toBe(true)
        expect(
          renderToStaticMarkup(
            <RichText fields={empty} fieldPath="primary.body" />
          )
        ).toBe("")
      }
    }
  )
  it.each([
    [doc, 2],
    [JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 6 },
          content: [{ type: "text", text: "Title", marks: [{ type: "bold" }] }],
        },
      ],
    }), 6],
    ['<p><a href="https://example.com"><strong>Title</strong></a></p>', 2],
  ] as const)(
    "renders a contract-only title at its saved level, else its start level, and leaves the source unchanged",
    (value, level) => {
      const block = { primary: { title: value } }
      const before = JSON.stringify(block)
      const fields = bindBlockFields(
        { primary: group({ title: richText({ contract: "title" }) }) },
        block
      )
      const html = renderToStaticMarkup(
        <RichText
          fields={fields}
          fieldPath="primary.title"
          id="title"
          ctx={context}
        />
      )
      const host = document.createElement("div")
      host.innerHTML = html
      expect(host.querySelectorAll("h1,h2,h3,h4,h5,h6,a")).toHaveLength(1)
      expect(host.querySelector(`h${level}`)?.textContent).toBe("Title")
      expect(JSON.stringify(block)).toBe(before)
    }
  )
  it("keeps contract identity and stamps on a single native title host", () => {
    const fields = bindBlockFields(
      { primary: group({ title: richText({ contract: "title" }) }) },
      { primary: { title: doc } }
    )
    const html = renderToStaticMarkup(
      <RichText
        fields={fields}
        fieldPath="primary.title"
        data-tweak-loc="file:1:1"
        ctx={{
          ...context,
          previewRichText: ({ contract, rendered, fieldPath }) =>
            isValidElement<Record<string, unknown>>(rendered)
              ? cloneElement(rendered, {
                  "data-preview-field": fieldPath,
                  "data-preview-inline-contract": contract,
                })
              : rendered,
        }}
      />
    )
    const host = document.createElement("div")
    host.innerHTML = html
    expect(host.querySelectorAll("[data-preview-field]")).toHaveLength(1)
    expect(
      host.querySelector("h2")?.getAttribute("data-preview-inline-contract")
    ).toBe("title")
    expect(host.querySelector("h2")?.getAttribute("data-tweak-loc")).toBe(
      "file:1:1"
    )
    expect(
      renderToStaticMarkup(
        <RichText fields={fields} fieldPath="primary.title" host="inline" />
      )
    ).toMatch(/^<span/)
    expect(
      renderToStaticMarkup(
        <HeadingSlot level={2} data-tweak-loc="x">
          Words
        </HeadingSlot>
      )
    ).toContain('data-tweak-loc="x"')
  })
})

it("prints a title at its saved level, else at the start level of its field, and a text heading at its own", () => {
  const descriptor = {
    primary: group({
      title: richText({ contract: "title" }),
      subtitle: richText({
        contract: "title",
        heading: { role: "itemTitle", parent: "primary.title" },
      }),
      aside: richText({ contract: "title", heading: { role: "itemTitle", level: 4 } }),
      body: richText({ contract: "basic" }),
    }),
  }
  const heading = (level: number, text?: string) =>
    JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, ...(text ? { content: [{ type: "text", text }] } : {}) }] })
  const html = (title: string, subtitle: string, aside: string, body: string) => {
    const fields = bindBlockFields(descriptor, { primary: { title, subtitle, aside, body } })
    const container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(
      <>
        <RichText fields={fields} fieldPath="primary.title" />
        <RichText fields={fields} fieldPath="primary.subtitle" />
        <RichText fields={fields} fieldPath="primary.aside" />
        <RichText fields={fields} fieldPath="primary.body" />
      </>
    )
    return [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((node) => `${node.tagName} ${node.textContent}`)
  }
  expect(html(doc, doc, doc, heading(2, "Body"))).toEqual(["H2 Title", "H3 Title", "H4 Title", "H2 Body"])
  expect(html(heading(4, "Title"), heading(1, "Sub"), heading(5, "Aside"), heading(6, "Body"))).toEqual(["H4 Title", "H1 Sub", "H5 Aside", "H6 Body"])
  expect(html(heading(4), "", heading(1), heading(5))).toEqual([])
})
