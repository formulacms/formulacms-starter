import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import type { HeroBlock } from "@/convex/lib/blocks/hero"
import { cloneElement, isValidElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import type { BlockRenderContext } from "@/lib/blocks/links"

import type { Block } from "@/convex/lib/blocks"
import { validateBlocksRichText } from "@/convex/lib/blocks/validate"
import { writeBlockFields } from "@/convex/lib/richtext/write"

import { Hero } from "./hero"
import { heroDef } from "@/convex/lib/blocks/hero"
import { verifyEmptyLooks } from "@/lib/blocks/authoring/verify-coverage"

describe("Hero", () => {
  it(
    "puts no padding, margin or width class on its outer element",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(
          <Hero
            block={block}
            ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
          />
        ),
        "text/html"
      )
      const outer = doc.body.firstElementChild!
      expect(outer.tagName).toBe("SECTION")
      // The shared block space (app/globals.css) owns the outer space.
      expect(outer.getAttribute("class")).toBe("@container bg-background")
    }
  )
  it(
    "gives the card its own maximum width and centers it",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(
          <Hero
            block={block}
            ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
          />
        ),
        "text/html"
      )
      const outer = doc.body.firstElementChild!
      const card = outer.firstElementChild!
      expect(card.tagName).toBe("DIV")
      for (const token of ["mx-auto", "max-w-content"]) {
        expect(card.classList).toContain(token)
      }
      // No !important on the card; the outer element keeps no space class.
      expect(card.getAttribute("class")).not.toContain("!")
      expect(outer.getAttribute("class")).not.toMatch(
        /(^|\s)(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|max-w)-/
      )
    }
  )
  it(
    "lets the announcement pill and its text wrap within the column",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(
          <Hero
            block={block}
            ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
          />
        ),
        "text/html"
      )
      const pill = doc.querySelector('a[href="https://example.com/careers"]')!
      expect(pill).not.toBeNull()
      for (const token of ["flex-wrap", "max-w-full", "rounded-2xl"]) {
        expect(pill.classList).toContain(token)
      }
      expect(pill.classList).not.toContain("w-max")
      expect(pill.firstElementChild?.classList).toContain(
        "[overflow-wrap:anywhere]"
      )
    }
  )

  it(
    "keeps the shipped fixed frame and opts into uniform selected-crop cover",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      block.primary.image = {
        url: "/coherent-crop.jpg",
        width: 1500,
        height: 1200,
        crop: { x: 25, y: 0, width: 50, height: 100 },
        cropSize: { width: 750, height: 1200 },
      }
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(
          <Hero
            block={block}
            ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
          />
        ),
        "text/html"
      )
      const frame = doc.querySelector('[class*="fcm-media-v2-w-cover"]')!
      expect(frame).not.toBeNull()
      expect(frame.parentElement?.classList).toContain("h-70")
      expect(frame.parentElement?.classList).toContain("@min-[44.0625rem]:h-96")
      expect(frame.parentElement?.classList).toContain("@min-[60.0625rem]:h-full")
      expect(frame.parentElement?.classList).toContain("@min-[60.0625rem]:w-1/2")
      expect(frame.querySelector("span img")).not.toBeNull()
    }
  )

  it(
    "B1134: a long title keeps its words, its line break and its emphasis",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const longTitle =
        "SupercalifragilisticexpialidociousSupercalifragilisticexpialidocious"
      block.primary.heading = JSON.stringify({
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [
              { type: "text", text: longTitle, marks: [{ type: "bold" }] },
              { type: "hardBreak" },
              {
                type: "text",
                text: "A continued title",
                marks: [{ type: "italic" }],
              },
            ],
          },
        ],
      })
      const container = document.createElement("div")
      container.innerHTML = renderToStaticMarkup(
        <Hero
          block={block}
          ctx={{
            outline: { fields: {}, block },
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            relationCards: {},
          }}
        />
      )

      const heading = container.querySelector("h2")!
      // jsdom does not lay out CSS; viewport containment needs browser verification.
      expect(heading.classList).toContain("w-full")
      expect(heading.classList).toContain("min-w-0")
      expect(heading.classList).toContain("max-w-sm")
      expect(heading.classList).not.toContain("[overflow-wrap:anywhere]")
      expect(heading).toHaveAttribute("data-title-lines")
      expect(heading.querySelector("strong")?.textContent).toBe(longTitle)
      expect(heading.querySelector("em")?.textContent).toBe("A continued title")
      expect(heading.querySelectorAll("br")).toHaveLength(1)
      expect(heading.id).toBe(`${block.id}-heading`)
      expect(container.querySelector("section")).toHaveAttribute(
        "aria-labelledby",
        heading.id
      )
    }
  )

  it(
    "renders the reference-backed announcement, portrait, and actions",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const html = renderToStaticMarkup(
        <Hero
          block={block}
          ctx={{
            outline: resolvePageOutline({
              blocks: [block],
              locale: "en",
              mode: "section",
            }).fieldsByBlockId[block.id],
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            relationCards: {},
          }}
        />
      )

      const careersLink = html.match(
        /<a [^>]*href="https:\/\/example\.com\/careers"[^>]*>.*?<\/a>/
      )?.[0]
      expect(careersLink).toContain("We&#x27;re hiring!")
      expect(careersLink).toContain("Join our remote team")
      expect(html).toContain('alt="Person standing in a creative studio"')
      expect(html).toContain("url=%2Fblock-samples%2Fhero.webp")
      expect(html.indexOf("Demo")).toBeLessThan(html.indexOf("Sign up"))
    }
  )
})
describe("Hero kit preview identity", () => {
  it(
    "stamps each migrated field on its semantic DOM host once and keeps public markup clear",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const previewField = vi.fn<
        NonNullable<BlockRenderContext["previewField"]>
      >(({ fieldPath, rendered }) =>
        isValidElement<Record<string, unknown>>(rendered)
          ? cloneElement(rendered, { "data-preview-field": fieldPath })
          : rendered
      )
      const previewRichText = vi.fn<
        NonNullable<BlockRenderContext["previewRichText"]>
      >(({ fieldPath, profile, rendered }) =>
        isValidElement<Record<string, unknown>>(rendered)
          ? cloneElement(rendered, {
              "data-preview-field": fieldPath,
              "data-preview-inline-contract": profile,
            })
          : rendered
      )
      const previewKitBlock = vi.fn<
        NonNullable<BlockRenderContext["previewKitBlock"]>
      >((rendered) =>
        isValidElement<Record<string, unknown>>(rendered)
          ? cloneElement(rendered, { "data-preview-field-kit": "true" })
          : rendered
      )
      const ctx: BlockRenderContext = {
        outline: resolvePageOutline({
          blocks: [block],
          locale: "en",
          mode: "section",
        }).fieldsByBlockId[block.id],
        locale: "en",
        defaultLocale: "en",
        pagePaths: {},
        relationCards: {},
        previewField,
        previewRichText,
        previewKitBlock,
      }
      const preview = document.createElement("div")
      preview.innerHTML = renderToStaticMarkup(
        <Hero block={block} ctx={ctx} />
      )

      expect(
        preview.querySelector("section[data-preview-field-kit='true']")
      ).not.toBeNull()
      for (const path of [
        "primary.eyebrow",
        "primary.eyebrowLinkLabel",
        "primary.heading",
        "primary.description",
        "primary.image",
        "items.0.label",
        "items.1.label",
      ]) {
        expect(
          preview.querySelectorAll(`[data-preview-field='${path}']`)
        ).toHaveLength(1)
      }
      expect(
        preview.querySelector("h1[data-preview-field='primary.heading']")
      ).toHaveAttribute("id", `${block.id}-heading`)
      expect(
        preview.querySelector("img[data-preview-field='primary.image']")
      ).not.toBeNull()
      const image = preview.querySelector(
        "img[data-preview-field='primary.image']"
      )!
      expect(image.getAttribute("sizes")).toBe(
        "(min-width: 1024px) 50vw, 100vw"
      )
      expect(image.getAttribute("loading")).toBe("eager")
      expect(image.getAttribute("fetchpriority")).toBe("high")
      expect(preview.querySelector("a[data-preview-field]")).toBeNull()

      const publicMarkup = renderToStaticMarkup(
        <Hero
          block={block}
          ctx={{
            outline: resolvePageOutline({
              blocks: [block],
              locale: "en",
              mode: "section",
            }).fieldsByBlockId[block.id],
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            relationCards: {},
          }}
        />
      )
      expect(publicMarkup).not.toMatch(
        /data-preview-(?:field|field-kit|inline-profile)/
      )
    }
  )

  it(
    "renders the description as one inline paragraph in public markup",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      const container = document.createElement("div")
      container.innerHTML = renderToStaticMarkup(
        <Hero
          block={block}
          ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
        />
      )
      const description = container.querySelectorAll(".text-lead")
      expect(description).toHaveLength(1)
      expect(description[0]!.tagName).toBe("P")
      expect(description[0]!.querySelector("p, div, h2, h3, ul, ol")).toBeNull()
      expect(description[0]!.textContent).toContain("Powerful, self-serve product")
      expect(container.innerHTML).not.toContain("prose")
    }
  )

  // A2 owner order 2026-12-01: the description holds several paragraphs.
  it(
    "saves a two-paragraph description as two paragraphs and renders both",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      block.primary.description = JSON.stringify({
        type: "doc",
        content: ["First paragraph.", "Second paragraph."].map((text) => ({
          type: "paragraph",
          content: [{ type: "text", text }],
        })),
      })
      expect(() => validateBlocksRichText([block as Block])).not.toThrow()
      const saved = writeBlockFields(block as Block, "en").value as HeroBlock
      expect(JSON.parse(saved.primary.description).content).toHaveLength(2)
      const container = document.createElement("div")
      container.innerHTML = renderToStaticMarkup(
        <Hero block={saved} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }} />
      )
      const description = container.querySelector(".text-lead")!
      expect(description.textContent).toContain("First paragraph.")
      expect(description.textContent).toContain("Second paragraph.")
    }
  )

  it(
    "omits empty description and eyebrow wrappers without changing the default image column",
    blockProfile([]),
    () => {
      const block = createSampleBlock("hero") as HeroBlock
      block.primary.description = JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph" }],
      })
      block.primary.eyebrow = "   "
      const container = document.createElement("div")
      container.innerHTML = renderToStaticMarkup(
        <Hero
          block={block}
          ctx={{
            outline: resolvePageOutline({
              blocks: [block],
              locale: "en",
              mode: "section",
            }).fieldsByBlockId[block.id],
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            relationCards: {},
          }}
        />
      )
      expect(container.querySelector(".text-lead")).toBeNull()
      expect(
        container.querySelector("section")?.getAttribute("aria-labelledby")
      ).toBe(`${block.id}-heading`)
      expect(container.querySelector("h1")?.id).toBe(`${block.id}-heading`)
      expect(container.querySelector("h1")?.textContent).toContain(
        "Your morning starts here"
      )
      expect(
        container.querySelector("[data-preview-field='primary.description']")
      ).toBeNull()
      expect(
        container.querySelector("section > div > div > header")
      ).not.toBeNull()
      expect(container.querySelector("img")).not.toBeNull()
    }
  )
})

it.each(["", "An authored scene"])(
  "ED3 hero keeps authored alt or empty alt (%s) and uses logical positioning",
  blockProfile([]),
  (alt) => {
    const block = createSampleBlock("hero") as HeroBlock
    block.primary.image = { url: "https://example.com/hero.png", alt }
    const container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(
      <Hero
        block={block}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      />
    )
    expect(container.querySelector("img")).toHaveAttribute("alt", alt)
    expect(container.querySelector('[class*="@min-[60.0625rem]:end-0"]')).not.toBeNull()
    expect(container.querySelector('[class*="@min-[60.0625rem]:right-0"]')).toBeNull()
  }
)

// Group A A4 (walk6): the placeholder image was a blank area in the editor
// preview because the kit treats it as empty. Previews show the placeholder
// image itself. The Hero image is required, so the public page shows the grey
// box too until the owner replaces it (Q1, 2026-12-02).
describe("placeholder image", () => {
  const render = (ctx: BlockRenderContext) => {
    const block = createSampleBlock("hero") as HeroBlock
    block.primary.image = {
      url: "/block-placeholders/placeholder.png",
      width: 1200,
      height: 800,
      alt: "",
    }
    const container = document.createElement("div")
    container.innerHTML = renderToStaticMarkup(
      <Hero block={block} ctx={ctx} />
    )
    return container
  }
  const base = { locale: "en", defaultLocale: "en", pagePaths: {} }

  it.each([
    ["a draft preview", { ...base, isPreview: true }],
    ["the editor canvas", { ...base, previewKitBlock: (rendered: ReactNode) => rendered }],
  ] as const)("%s shows the placeholder image", blockProfile([]), (_name, ctx) => {
    const image = render(ctx).querySelector("img[data-placeholder-image=true]")
    expect(image).not.toBeNull()
    expect(image!.getAttribute("src")).toContain("placeholder.png")
  })

  it("a public render shows the grey box for the required image", blockProfile([]), () => {
    const image = render({ ...base, publicLinksOnly: true }).querySelector(
      "img[data-placeholder-image=true]"
    )
    expect(image).not.toBeNull()
    expect(image!.getAttribute("src")).toContain("placeholder.png")
  })
})

it("NEW renders actual unqueried public source without renderer/revision/location stamps", blockProfile([]), () => {
  const block = createSampleBlock("hero")
  block.primary.heading = JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Hero title" }] }] })
  const html = renderToStaticMarkup(
    <Hero
      block={block}
      ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, outline: { fields: {}, block } }}
    />
  )
  expect(html).toContain("<h1")
  expect(html).toContain("Hero title")
  expect(html).not.toMatch(/data-preview-(renderer|revision)|data-tweak-loc/)
})

it("keeps every required host in both empty looks", blockProfile([]), () => {
  expect(verifyEmptyLooks("hero", heroDef, (block, ctx) => (
    <Hero block={block as HeroBlock} ctx={ctx} />
  ))).toEqual([])
})

it("prints the description as an inline paragraph with the lead text size", blockProfile([]), () => {
  const container = document.createElement("div")
  container.innerHTML = renderToStaticMarkup(
    <Hero block={createSampleBlock("hero") as HeroBlock} ctx={{
      locale: "en", defaultLocale: "en", pagePaths: {},
      previewRichText: ({ rendered, fieldPath }) => isValidElement<Record<string, unknown>>(rendered)
        ? cloneElement(rendered, { "data-field-proof": fieldPath }) : rendered,
    }} />
  )
  const host = container.querySelector('[data-field-proof="primary.description"]')!
  expect(host.tagName).toBe("P")
  expect(host.classList).toContain("text-lead")
  expect(host.querySelector(".prose, p, div")).toBeNull()
})
