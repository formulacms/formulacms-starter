import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { Block } from "@/convex/lib/blocks"
import { BlockList } from "./block-list"

vi.mock("@/components/blocks/contact-form-client", () => ({
  ContactFormClient: () => null,
}))
// A second opener type. The starter prunes the overlay-only testimonial Hero's
// files but keeps its region-name rule, so this test declares a minimal
// opener under that type name instead of importing the pruned descriptor.
const TESTIMONIAL_HERO: string = "hero-with-testimonial-overlay"
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/convex/lib/blocks")>()
  const { buildPMDocForContract } = await import("@/convex/lib/richtext/build")
  const testimonial = {
    type: "hero-with-testimonial-overlay",
    opensPage: true,
    primary: {},
    preview: {
      pageHeading: {
        en: JSON.stringify(
          buildPMDocForContract("Your morning starts here", { contract: "title" })
        ),
      },
    },
  }
  return {
    ...actual,
    blockDefs: { ...actual.blockDefs, [testimonial.type]: testimonial },
    readBlockDefinition: (type: string) =>
      type === testimonial.type ? testimonial : actual.readBlockDefinition(type),
  }
})
import { readBlockPresentationCatalog } from "@/convex/lib/blocks/presentations"
import { Hero } from "./hero"
import { PageHeading } from "@/components/block-kit"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { BLOCK_COMPONENTS } from "./block-registry"
import { createSampleBlock } from "@/lib/blocks/sample"

function hero(id: string, ...copy: string[]): Block {
  return {
    id,
    type: "hero",
    enabled: true,
    primary: {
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
  })

  it("gives same-title overlay image and testimonial Heroes unique region names", () => {
    const testimonial = {
      id: "testimonial",
      type: TESTIMONIAL_HERO,
      enabled: true,
      primary: {},
      items: [],
    } as unknown as Block
    const blocks = [hero("image", "Same words"), testimonial]
    const before = JSON.stringify(blocks)
    const html = renderToStaticMarkup(
      <BlockList
        blocks={blocks}
        outline={resolvePageOutline({ blocks, locale: "en", mode: "section" })}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
        // Same region and heading wiring as the shipped Hero renderers.
        registry={{
          ...BLOCK_COMPONENTS,
          [TESTIMONIAL_HERO]: (block: Block, ctx: BlockRenderContext) => (
            <section aria-label={ctx.regionLabel}>
              <PageHeading ctx={ctx} id={`${block.id}-heading`} />
            </section>
          ),
        }}
      />
    )
    const doc = new DOMParser().parseFromString(html, "text/html")
    const regions = [...doc.querySelectorAll("section")]

    expect(regions.map((region) => region.getAttribute("aria-label"))).toEqual([
      "Your morning starts here 1",
      "Your morning starts here 2",
    ])
    expect(
      regions.every((region) => !region.hasAttribute("aria-labelledby"))
    ).toBe(true)
    expect(
      [...doc.querySelectorAll("h2")].map((heading) => heading.id)
    ).toEqual(["image-heading", "testimonial-heading"])
    expect(JSON.stringify(blocks)).toBe(before)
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
      <div className="@container" data-block="hero" data-block-space="">
        <Hero
          block={blocks[0] as Extract<Block, { type: "hero" }>}
          ctx={{
            ...ctx,
            outline: outline.fieldsByBlockId[blocks[0].id],
            regionLabel: "Your morning starts here 1",
          }}
        />
      </div>
      <div className="@container" data-block="hero" data-block-space="">
        <Hero
          block={blocks[1] as Extract<Block, { type: "hero" }>}
          ctx={{
            ...ctx,
            outline: outline.fieldsByBlockId[blocks[1].id],
            regionLabel: "Your morning starts here 2",
          }}
        />
      </div>
    </>
  )
  expect(html).toBe(expected)
  expect(JSON.stringify(blocks)).toBe(before)
})

describe("overlay page-owned Heading", () => {
  it.each(["en", "fr"])("keeps one h1 with an opener first in %s", (locale) => {
    const block = createSampleBlock("hero")
    const pageHeading = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [
            {
              type: "text",
              text:
                locale === "fr"
                  ? "Votre matin commence ici"
                  : "Your morning starts here",
              marks: [{ type: "strike" }],
            },
          ],
        },
      ],
    })
    const outline = resolvePageOutline({
      blocks: [block],
      locale,
      mode: "page",
      pageHeading,
    })
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(
        <BlockList
          blocks={[block]}
          outline={outline}
          ctx={{ locale, defaultLocale: "en", pagePaths: {} }}
        />
      ),
      "text/html"
    )
    expect(doc.querySelectorAll("h1")).toHaveLength(1)
    expect(doc.querySelector("h1 s")).not.toBeNull()
  })
})
