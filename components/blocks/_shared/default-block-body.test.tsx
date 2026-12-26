import { vi } from "vitest"
import { articleType, bannerType } from "@/test-utils/screen-blocks"
vi.mock("@/convex/lib/blocks", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenBlocks(await importOriginal()))
vi.mock("@/components/blocks/block-registry", async (importOriginal) =>
  (await import("@/test-utils/screen-blocks")).withScreenRenderers(await importOriginal()))
import { blockProfile } from "@/test-utils/block-profile"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import type { Block } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"
import { DefaultBlockBodyRenderer } from "./default-block-body"

const ctx: BlockRenderContext = {
  locale: "en",
  defaultLocale: "en",
  pagePaths: {},
}

const title = (text: string, level: number) => JSON.stringify({
  type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text }] }],
})

const bannerBlock = {
  id: "s1" as string,
  type: bannerType,
  enabled: true,
  primary: { heading: title("Banner title", 1), eyebrow: "", description: "Banner description" },
  items: [],
} as unknown as Block

function makePage(pageType: "page") {
  return {
    _id: `${pageType}:test` as Id<"pages">,
    _creationTime: 0,
    pageType,
    slug: "sample-page",
    status: "published",
    createdAt: 0,
    updatedAt: 0,
    content: {
      en: {
        title: "Sample page title",
        blocks: [],
      },
    },
  } as unknown as Doc<"pages">
}

describe("DefaultBlockBodyRenderer", () => {
  it.each([
    ["en", "Add blocks to your home page."],
    ["fr", "Ajoutez des blocs à votre page d’accueil."],
  ])("shows the empty home message in %s only until blocks exist", blockProfile([]), (locale, message) => {
    const page = makePage("page")
    const props = {
      page: page as never,
      content: { title: "Atelier Lune", blocks: [] } as never,
      blocks: [] as Block[],
      ctx: { ...ctx, locale },
      locale,
      renderLocale: locale,
      defaultLocale: "en",
      isHomePage: true,
    }
    const view = render(<DefaultBlockBodyRenderer {...props} />)
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByRole("heading")).toBeNull()
    expect(screen.queryByText("Atelier Lune")).toBeNull()
    view.rerender(<DefaultBlockBodyRenderer {...props} blocks={[bannerBlock]} />)
    expect(screen.queryByText(message)).toBeNull()
  })

  it("keeps the ordinary empty message off Home", () => {
    const page = makePage("page")
    render(<DefaultBlockBodyRenderer page={page as never} content={page.content!.en! as never}
      blocks={[]} ctx={ctx} locale="en" renderLocale="en" defaultLocale="en" isHomePage={false} />)
    expect(screen.getByText("No content yet.")).toBeInTheDocument()
    expect(screen.queryByText("Add blocks to your home page.")).toBeNull()
  })

  for (const profileRow of [
    ["empty", []],
    ["populated", [bannerBlock]],
  ] as const) {
    it.each([profileRow])("renders a stable block-body surface for %s content", blockProfile([]),
      (_state, blocks) => {
        const page = makePage("page")
        const content = page.content!.en!
        const { container } = render(
          <DefaultBlockBodyRenderer
            page={page as never}
            content={content as never}
            blocks={[...blocks]}
            ctx={ctx}
            locale="en"
            renderLocale="en"
            defaultLocale="en"
          />
        )

        expect(container.children).toHaveLength(1)
        // The page name is never printed.
        expect(screen.queryByText("Sample page title")).toBeNull()
        if (blocks.length === 0) {
          expect(screen.queryByRole("heading")).toBeNull()
          expect(screen.getByText("No content yet.")).toBeInTheDocument()
        } else {
          expect(screen.getAllByRole("heading").map((host) => [host.tagName, host.textContent])).toEqual([["H1", "Banner title"]])
          expect(screen.getByText("Banner description")).toBeInTheDocument()
        }
      }
    )
  }

  it("prints two banners, first and third, with the tags the site owner chose and names their regions", blockProfile([]), () => {
    const second = { ...bannerBlock, id: "s3", primary: { ...bannerBlock.primary, heading: title("Second title", 2) } } as Block
    const text = createSampleBlock(articleType)
    text.primary.heading = ""
    const page = makePage("page")
    const { container } = render(
      <DefaultBlockBodyRenderer page={page as never} content={page.content!.en! as never} blocks={[bannerBlock, text, second]}
        ctx={ctx} locale="en" renderLocale="en" defaultLocale="en" />
    )
    const banners = [...container.querySelectorAll('[data-block="screen-banner"]')]
    expect(banners.map((banner) => banner.querySelector("h1,h2,h3,h4,h5,h6")!.outerHTML.slice(0, 3))).toEqual(["<h1", "<h2"])
    expect(screen.getByRole("region", { name: "Banner title" })).toBe(banners[0].querySelector("section"))
    expect(screen.getByRole("region", { name: "Second title" })).toBe(banners[1].querySelector("section"))
    expect(container.querySelectorAll("h1")).toHaveLength(1)
  })
})
