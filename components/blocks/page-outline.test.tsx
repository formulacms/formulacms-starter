import { vi } from "vitest"
import { articleType, bannerType, formType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { blockProfileAny, blockProfile, formulacmsBlockTypes } from "@/test-utils/block-profile"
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
import { BLOCK_COMPONENTS } from "./block-registry"
import { DefaultBlockBodyRenderer } from "./_shared/default-block-body"
import type { BlockBodyRendererProps } from "@/components/content-types/types"

const ourTypes = INSTALLED_BLOCK_TYPES.filter((type) => formulacmsBlockTypes.includes(type))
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
  locale: string
): BlockBodyRendererProps {
  return {
    page: { pageType: "page" } as BlockBodyRendererProps["page"],
    content: {
      title: "Page title",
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
    "prints only the title of the banner for a whitespace-entity description %s",
    blockProfile([]),
    (title) => {
      const hero = createSampleBlock(bannerType)
      hero.primary.description = title
      const container = host(
        renderToStaticMarkup(
          <DefaultBlockBodyRenderer {...props([hero], "en")} />
        )
      )
      expect(container.querySelectorAll("h1")).toHaveLength(1)
      expect(container.querySelector("h1")?.textContent).toBe("A test page opens here")
    }
  )
  for (const profileRow of [
    [articleType, BLOCK_COMPONENTS[articleType]],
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
            Renderer(block as never, { locale: "en", defaultLocale: "en", pagePaths: {} })
          )
        )
        expect(container.querySelectorAll("h2")).toHaveLength(1)
        expect(container.querySelectorAll("h3").length).toBeGreaterThan(0)
      }
    )
  }

  it.skipIf(ourTypes.length === 0).each(ourTypes)(
    "renders the sample of %s with headings in order",
    blockProfileAny(ourTypes),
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
      ordered(container)
      expect(container.innerHTML).not.toMatch(/data-(preview|tweak)-/)
    }
  )
  it(
    "prints a body H1 and H4 as saved",
    blockProfile([]),
    () => {
      const rich = createSampleBlock(articleType)
      // A body-only article.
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
        [...container.querySelectorAll("h1,h2,h3,h4")].map((x) => [
          x.tagName,
          x.textContent,
        ])
      ).toEqual([
        ["H1", "Body first"],
        ["H4", "Body nested"],
      ])
      expect(JSON.stringify(rich)).toBe(before)
    }
  )
  it(
    "omits the empty contact section heading host",
    blockProfile([]),
    () => {
      const features = createSampleBlock(formType)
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
  "skips empty body headings and prints the others as saved",
  blockProfile([]),
  () => {
    const rich = createSampleBlock(articleType)
    // A body-only article.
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
      ["H3", "First"],
      ["H2", "Next"],
      ["H3", "Child"],
    ])
  }
)

it(
  "does not count empty body ranks between equal sibling headings",
  blockProfile([]),
  () => {
    const rich = createSampleBlock(articleType)
    // A body-only article.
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

it(
  "prints the same body headings with and without a section heading",
  blockProfile([]),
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
    const titled = createSampleBlock(articleType)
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
      "H2 A test article",
      "H2 Body heading",
      "H3 Body subheading",
      "H2 Body heading",
      "H3 Body subheading",
    ])
    ordered(container)
  }
)
