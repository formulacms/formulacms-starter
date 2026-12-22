import { blockProfileAny, blockProfile } from "@/test-utils/block-profile"
import { beforeAll, describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { INSTALLED_BLOCK_TYPES, type Block } from "@/convex/lib/blocks"
import {
  readBlockPresentationCatalog,
  type BlockPresentationCatalog,
} from "@/convex/lib/blocks/presentations"
import { createSampleBlock } from "@/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { BlockList } from "./block-list"
import { RichTextSection } from "./rich-text"
import { DefaultBlockBodyRenderer } from "./_shared/default-block-body"
import { PageRenderer } from "@/components/content-types/page"
import type { BlockBodyRendererProps } from "@/components/content-types/types"

let catalog: BlockPresentationCatalog
beforeAll(async () => {
  catalog = await readBlockPresentationCatalog()
})
const doc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: text ? [{ type: "text", text }] : [] },
    ],
  })
function host(html: string) {
  const container = document.createElement("div")
  container.innerHTML = html
  return container
}
function props(
  blocks: Block[],
  locale: string,
  type = "page"
): BlockBodyRendererProps {
  return {
    page: {
      pageType: type,
    } as BlockBodyRendererProps["page"],
    content: {
      title: "Page title",
      heading: doc("Page title"),
      blocks,
    } as BlockBodyRendererProps["content"],
    blocks,
    ctx: {
      locale,
      defaultLocale: "en",
      pagePaths: {},
      presentationCatalog: catalog,
    },
    locale,
    renderLocale: locale,
    defaultLocale: "en",
  }
}
function ordered(container: HTMLElement) {
  const headings = [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")]
  const ranks = headings.map((h) => Number(h.tagName.slice(1)))
  for (let i = 1; i < ranks.length; i++)
    expect(ranks[i]).toBeLessThanOrEqual(ranks[i - 1] + 1)
  for (const heading of headings)
    expect(heading.textContent?.trim()).not.toBe("")
  expect(
    container.querySelector(
      "button h1,button h2,button h3,a h1,a h2,a h3,h1 h2,h2 h3"
    )
  ).toBeNull()
}

describe("outlines through real consumers", () => {
  it.each(["<p>&#32;</p>", "<p>&ensp;</p>"])(
    "keeps exactly one page h1 for whitespace-entity Hero description %s",
    blockProfile(["hero"]),
    (title) => {
      const hero = createSampleBlock("hero")
      hero.primary.description = title
      const container = host(
        renderToStaticMarkup(
          <DefaultBlockBodyRenderer {...props([hero], "en")} />
        )
      )
      expect(container.querySelectorAll("h1")).toHaveLength(1)
      expect(container.querySelector("h1")?.textContent).toBe("Page title")
    }
  )
  for (const profileRow of [
    ["rich-text", RichTextSection],
  ] as const) {
    it.each([profileRow])(
      "preserves h2 section and h3 children without outline for %s",
      blockProfile([]),
      (type, Renderer) => {
        const block = createSampleBlock(type)
        block.primary.body = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Child" }] }] })
        const container = host(
          renderToStaticMarkup(
            // Each renderer's public context remains additive for existing callers.
            <Renderer
              block={block as never}
              ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
            />
          )
        )
        expect(container.querySelectorAll("h2")).toHaveLength(1)
        expect(container.querySelectorAll("h3").length).toBeGreaterThan(0)
      }
    )
  }

  it.each(["en", "fr"])(
    "keeps one h1 in the default block-body renderer in %s",
    blockProfile(["rich-text", "hero"]),
    (locale) => {
      const hero = createSampleBlock("hero")
      const later = { ...hero, id: "later", presentationIdV1: "centered" }
      const first = createSampleBlock("rich-text")
      for (const [blocks, expectedTitle] of [
        [[], "Page title"],
        [[hero, later], "Page title"],
        [[first, hero], "Page title"],
        [[{ ...hero, primary: { ...hero.primary, description: doc("") } }, later], "Page title"],
        [[{ ...hero, enabled: false }, later], "Page title"],
      ] as Array<[Block[], string]>) {
        const input = props(blocks, locale)
        const container = host(
          renderToStaticMarkup(<DefaultBlockBodyRenderer {...input} />)
        )
        expect(container.querySelectorAll("h1")).toHaveLength(1)
        expect(container.querySelector("h1")?.textContent).toBe(expectedTitle)
        ordered(container)
        expect(container.innerHTML).not.toMatch(/data-(preview|tweak)-/)
      }
    }
  )
  it.skipIf(INSTALLED_BLOCK_TYPES.length === 0).each(INSTALLED_BLOCK_TYPES)(
    "renders %s with explicit section mode and no page h1",
    blockProfileAny(INSTALLED_BLOCK_TYPES),
    (type) => {
      const block = createSampleBlock(type)
      const input = props([block], "en")
      const container = host(
        renderToStaticMarkup(
          <BlockList
            blocks={[block]}
            ctx={input.ctx}
            outline={resolvePageOutline({
              blocks: [block],
              locale: "en",
              mode: "section",
            })}
          />
        )
      )
      expect(container.querySelector("h1")).toBeNull()
      ordered(container)
      expect(container.innerHTML).not.toMatch(/data-(preview|tweak)-/)
    }
  )
  it(
    "preserves a body H1 and starts following headings at H2",
    blockProfile(["rich-text"]),
    () => {
      const rich = createSampleBlock("rich-text")
      // A body-only Rich text: its body headings start at h2.
      delete rich.primary.heading
      rich.primary.body = JSON.stringify({
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: "Body first" }],
          },
          {
            type: "heading",
            attrs: { level: 4 },
            content: [{ type: "text", text: "Body nested" }],
          },
        ],
      })
      const before = JSON.stringify(rich)
      const container = host(
        renderToStaticMarkup(
          <DefaultBlockBodyRenderer {...props([rich], "fr")} />
        )
      )
      expect(
        [...container.querySelectorAll("h1,h2,h3")].map((x) => [
          x.tagName,
          x.textContent,
        ])
      ).toEqual([
        ["H1", "Page title"],
        ["H1", "Body first"],
        ["H2", "Body nested"],
      ])
      expect(JSON.stringify(rich)).toBe(before)
      ordered(container)
    }
  )
  it(
    "omits the empty contact section heading host",
    blockProfile(["contact-form"]),
    () => {
      const features = createSampleBlock("contact-form")
      features.primary.heading = doc("")
      // S-10 hides the section off; exercise empty-heading ownership with Form on.
      const input = props([features], "en")
      input.ctx = { ...input.ctx, moduleAvailability: { form: true } }
      const container = host(
        renderToStaticMarkup(<DefaultBlockBodyRenderer {...input} />)
      )
      ordered(container)
      expect(container.querySelector("h3")).toBeNull()
      expect(
        container.querySelector("section")?.hasAttribute("aria-labelledby")
      ).toBe(false)
    }
  )
})

it(
  "closes a leading body gap and skips empty body headings",
  blockProfile(["rich-text"]),
  () => {
    const rich = createSampleBlock("rich-text")
    // A body-only Rich text: its body headings start at h2.
    delete rich.primary.heading
    rich.primary.body = JSON.stringify({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 3 }, content: [] },
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "First" }],
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Next" }],
        },
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Child" }],
        },
      ],
    })
    const container = host(
      renderToStaticMarkup(
        <DefaultBlockBodyRenderer {...props([rich], "en")} />
      )
    )
    expect(
      [...container.querySelectorAll("h1,h2,h3")].map((x) => [
        x.tagName,
        x.textContent,
      ])
    ).toEqual([
      ["H1", "Page title"],
      ["H2", "First"],
      ["H2", "Next"],
      ["H3", "Child"],
    ])
    ordered(container)
  }
)

it(
  "does not count empty body ranks between equal sibling headings",
  blockProfile(["rich-text"]),
  () => {
    const rich = createSampleBlock("rich-text")
    // A body-only Rich text: its body headings start at h2.
    delete rich.primary.heading
    rich.primary.body = JSON.stringify({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [] },
        ...["First", "Second"].map((text) => ({
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text }],
        })),
      ],
    })
    const container = host(
      renderToStaticMarkup(
        <DefaultBlockBodyRenderer {...props([rich], "en")} />
      )
    )
    expect(
      [...container.querySelectorAll("h2")].map((x) => x.textContent)
    ).toEqual(["First", "Second"])
    ordered(container)
  }
)

describe("page-owned Heading through Page", () => {
  it.each(["en", "fr"])(
    "keeps the stored Heading for every body order in %s",
    (locale) => {
      const first = createSampleBlock("hero")
      const later = { ...first, id: "later" }
      const section = createSampleBlock("rich-text")
      for (const [type, Renderer] of [
        ["page", PageRenderer],
      ] as const) {
        for (const blocks of [
          [],
          [first],
          [section, first],
          [first, later],
          [{ ...first, enabled: false }],
        ]) {
          const input = props(blocks, locale, type)
          const container = host(renderToStaticMarkup(<Renderer {...input} />))
          expect(container.querySelectorAll("h1")).toHaveLength(1)
          expect(container.querySelector("h1")?.textContent).toBe("Page title")
          expect(
            container.querySelector("h1")?.classList.contains("sr-only")
          ).toBe(false)
          expect(container.querySelector("#later-heading")).toBeNull()
          ordered(container)
        }
      }
    }
  )
})

it(
  "resolves real rich-text body headings relative to its visible section heading",
  blockProfile(["rich-text"]),
  () => {
    const body = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Body heading" }],
        },
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Body subheading" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Body paragraph" }],
        },
      ],
    })
    const titled = createSampleBlock("rich-text")
    titled.primary.body = body
    // The same block with an empty section heading.
    const untitled = { ...titled, id: "untitled", primary: { body } }
    const container = host(
      renderToStaticMarkup(
        <DefaultBlockBodyRenderer {...props([titled, untitled], "en")} />
      )
    )
    expect(
      [...container.querySelectorAll("h1,h2,h3,h4,h5")].map(
        (node) => `${node.tagName} ${node.textContent}`
      )
    ).toEqual([
      "H1 Page title",
      "H2 A clear place to start",
      "H3 Body heading",
      "H4 Body subheading",
      "H2 Body heading",
      "H3 Body subheading",
    ])
    ordered(container)
  }
)
