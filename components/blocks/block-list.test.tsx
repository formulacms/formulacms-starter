import { bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
// Relative: `./block-list` reads the registry beside it, here and in a site.
vi.mock("./block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import { BlockList } from "./block-list"

vi.mock("@/components/blocks/contact-form-client", () => ({
  ContactFormClient: () => null,
}))
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { BLOCK_COMPONENTS } from "./block-registry"
import { createSampleBlock } from "@/lib/blocks/sample"

const Banner = ({ block, ctx }: { block: Block; ctx: BlockRenderContext }) => BLOCK_COMPONENTS[bannerType](block as never, ctx)

function hero(id: string, ...copy: string[]): Block {
  return {
    id,
    type: bannerType,
    enabled: true,
    primary: {
      heading: JSON.stringify({
        type: "doc",
        content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Same title" }] }],
      }),
      eyebrow: copy[0] ?? "Studio",
      eyebrowLink: { type: "none" },
      description: "Copy",
      image: {
        url: "/showcase/hero-home.jpg",
        width: 1254,
        height: 1254,
        alt: "A calm studio table with paper color swatches and a leafy plant.",
      },
    },
    items: [],
  }
}

describe("BlockList sibling identity", () => {
  it("gives duplicate legacy siblings unique Block-derived heading IDs", () => {
    const html = renderToStaticMarkup(
      <BlockList
        outline={resolvePageOutline({
          blocks: [hero("duplicate", "First"), hero("duplicate", "Second")],
          locale: "en",
          mode: "section",
        })}
        blocks={[hero("duplicate", "First"), hero("duplicate", "Second")]}
        ctx={{
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
          relationCards: {},
        }}
      />
    )
    const headingIds = Array.from(
      html.matchAll(/<h2[^>]+id="([^"]+)"/g),
      (match) => match[1]
    )

    expect(headingIds).toHaveLength(2)
    expect(headingIds[0]).toBe("duplicate-heading")
    expect(new Set(headingIds).size).toBe(headingIds.length)
    expect(
      Array.from(html.matchAll(/<section aria-labelledby="([^"]+)"/g), (match) => match[1])
    ).toEqual(headingIds)
  })
})

it("RF5 projected overlay dispatches repinned actual catalog choices without changing input", async () => {
  const catalog = await readBlockPresentationCatalog()
  const blocks: Block[] = [
    hero("default", "Same words"),
    { ...hero("centered", "Same words"), presentationIdV1: "centered" },
  ]
  const before = JSON.stringify(blocks)
  const ctx = {
    locale: "en",
    defaultLocale: "en",
    pagePaths: {},
    presentationCatalog: catalog,
  }
  const outline = resolvePageOutline({ blocks, locale: "en", mode: "section" })
  const html = renderToStaticMarkup(
    <BlockList blocks={blocks} ctx={ctx} outline={outline} />
  )
  const expected = renderToStaticMarkup(
    <>
      <div className="@container" data-block={bannerType} data-block-space="">
        <Banner
          block={blocks[0]}
          ctx={{
            ...ctx,
            outline: outline.fieldsByBlockId[blocks[0].id],
          }}
        />
      </div>
      <div className="@container" data-block={bannerType} data-block-space="">
        <Banner
          block={blocks[1]}
          ctx={{
            ...ctx,
            outline: outline.fieldsByBlockId[blocks[1].id],
          }}
        />
      </div>
    </>
  )
  expect(html).toBe(expected)
  expect(JSON.stringify(blocks)).toBe(before)
})

it.each([
  ["en", "A test page opens here"],
  ["fr", "Une page de test commence ici"],
])("a block just added in %s prints its own title as the H1", (locale, title) => {
  const block = createSampleBlock(bannerType, { locale })
  const doc = new DOMParser().parseFromString(
    renderToStaticMarkup(
      <BlockList
        blocks={[block]}
        outline={resolvePageOutline({ blocks: [block], locale, mode: "owned" })}
        ctx={{ locale, defaultLocale: "en", pagePaths: {} }}
      />
    ),
    "text/html"
  )
  expect([...doc.querySelectorAll("h1")].map((heading) => heading.textContent)).toEqual([title])
})
