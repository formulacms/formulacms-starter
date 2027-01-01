import { describe, expect, test, vi } from "vitest"
import {
  translatePlainText,
  translatePageContent,
  translatePrimitiveValue,
  translateRichText,
  translateBlock,
  enumerateSegments,
  assembleTranslation,
} from "./translationWorkflow"
import { group, image, list, table, text } from "../blocks/primitives"
import { EMPTY_SENTENCE } from "../blocks/primitives"
import type { Block } from "../blocks"
import type { Id } from "../../_generated/dataModel"
import { createSampleBlock } from "../blocks/sample"
import { buildFieldDoc } from "../richtext/build"
import { validateStrict } from "../richtext/strict"
import { writeBlockFields } from "../richtext/write"
import {
  asFixtureCards, asFixtureForm, asFixtureHero, fixtureAsBlock, fixtureCardsType, fixtureFormType, fixtureHeroType,
  type FixtureFormBlock, type FixtureHeroBlock, fixtureTicksDef, sentenceOf,
} from "@/test-utils/fixture-blocks"

// The test-only fixture block carries basic bodies in list items and an
// optional basic intro; no shipped block has that shape.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const fixtures = await import("@/test-utils/fixture-blocks")
  Object.assign(fixtures.fixtureCardsDef, {
    labels: { en: { label: "Cards" }, fr: { label: "Cartes" } },
    fieldLabels: {
      "primary.heading": { en: "Heading", fr: "Titre" },
      "items.title": { en: "Title", fr: "Titre" },
      "items.body": { en: "Body", fr: "Texte" },
    },
  })
  return fixtures.withFixtureBlocks(await importOriginal(), { definitions: fixtures.ALL_FIXTURE_BLOCK_DEFS, hero: true })
})

const ALT = "Person standing in a creative studio"
/** The sample of the test block, with a described picture. */
const heroSample = () => {
  const sample = asFixtureHero(createSampleBlock(fixtureHeroType))
  return { ...sample, primary: { ...sample.primary, image: { ...sample.primary.image, alt: ALT } } }
}
/** Translate one test block and keep its type. */
const translateFixture = async <T extends FixtureHeroBlock | FixtureFormBlock>(source: T, options: Parameters<typeof translateBlock>[1]) =>
  (await translateBlock(fixtureAsBlock(source), options)) as unknown as T

/** An image value without its alt text, keys in stored order. */
const omitAlt = (image: object) =>
  Object.fromEntries(Object.entries(image).filter(([key]) => key !== "alt"))

describe("translation workflow", () => {
  test("D1a translation copies button icon, placement and visibility byte for byte", async () => {
    const sample = heroSample()
    for (const icon of ["Mail", { url: "https://example.com/icon.svg", alt: "Arrow", crop: { x: 0, y: 0, width: 24, height: 24 }, focal: { x: 0.2, y: 0.8 } }, {}]) {
      const source = { ...sample, items: [
        { ...sample.items[0]!, label: "Start", icon, iconPlacement: "right" as const, withIcon: true },
        { ...sample.items[1]!, label: "More", icon, iconPlacement: "left" as const, withIcon: false },
      ] }
      const bytes = JSON.stringify(source)
      const result = await translateFixture(source, { translateText: async (text) => `${text} FR` })
      for (let i = 0; i < source.items.length; i++) {
        const { label, ...controls } = source.items[i]!
        expect(result.items[i]).toEqual({ ...controls, label: `${label} FR` })
        expect(JSON.stringify(result.items[i]!.icon)).toBe(JSON.stringify(icon))
      }
      expect(JSON.stringify(source)).toBe(bytes)
      expect(await translateFixture(source, { enabled: false, translateText: async () => "changed" })).toEqual(source)
      const page = { title: "Page", blocks: [fixtureAsBlock(source)] }
      const segments = await enumerateSegments(page)
      const assembled = await assembleTranslation(page, segments.map((segment) => ({
        address: segment.address, text: `${segment.text} FR`,
      })))
      expect(assembled.blocks[0]).toEqual(result)
    }
  })
  test.each([1, 4])("translation preserves a chosen H%i title and translates its text", async (level) => {
    const sample = asFixtureForm(createSampleBlock(fixtureFormType))
    const source = {
      ...sample,
      primary: {
        ...sample.primary,
        heading: JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level }, content: [{ type: "text", text: "Hello" }] }] }),
      },
    }
    const result = await translateFixture(source, { translateText: async (text) => text === "Hello" ? "Bonjour" : text })
    expect(JSON.parse(result.primary.heading).content[0]).toMatchObject({
      type: "heading", attrs: { level }, content: [{ type: "text", text: "Bonjour" }],
    })
  })

  test.each(["", " \n "])(
    "RF4c removes empty translated nodes through the registered block consumer: %j",
    async (empty) => {
      const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
      const source = {
        ...sample,
        primary: {
          ...sample.primary,
          heading: JSON.stringify(buildFieldDoc("Keep", "title")),
          intro: JSON.stringify(buildFieldDoc("Drop", "basic")),
        },
      }
      const before = JSON.stringify(source)
      const result = (await translateBlock(fixtureAsBlock(source), {
        translateText: async (value) =>
          value === "Drop"
            ? empty
            : value === "Keep"
              ? "Ligne une\nLigne deux"
              : value,
      })) as unknown as typeof source
      // Translation output is not stored as is: a translated newline makes the
      // raw title invalid, and the write path makes it a line break (ADR-0055
      // amendment, 2026-12-25).
      expect(validateStrict("title", result.primary.heading).ok).toBe(false)
      expect(
        validateStrict(
          "title",
          (writeBlockFields(fixtureAsBlock(result), "fr").value as unknown as typeof source).primary.heading
        )
      ).toEqual({ ok: true })
      expect(validateStrict("basic", result.primary.intro!)).toEqual({
        ok: true,
      })
      expect(JSON.parse(result.primary.heading).content).toEqual([
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Ligne une\nLigne deux" }],
        },
      ])
      expect(
        JSON.parse(
          (writeBlockFields(fixtureAsBlock(result), "fr").value as unknown as typeof source).primary.heading
        ).content[0].content
      ).toEqual([{ type: "text", text: "Ligne une" }, { type: "hardBreak" }, { type: "text", text: "Ligne deux" }])
      expect(JSON.parse(result.primary.intro!).content).toEqual([
        { type: "paragraph", content: [] },
      ])
      expect(JSON.stringify(source)).toBe(before)
      expect(
        await translateBlock(fixtureAsBlock(source), {
          enabled: false,
          translateText: async () => empty,
        })
      ).toEqual(source)
      expect(
        await translatePlainText("Keep plain text", {
          translateText: async () => empty,
        })
      ).toBe("Keep plain text")
    }
  )

  test("plain text preserves significant edge whitespace", async () => {
    const translateText = vi.fn(async (text: string) => text.toUpperCase())

    await expect(
      translatePlainText("  Welcome to \n", { translateText })
    ).resolves.toBe("  WELCOME TO \n")
    expect(translateText).toHaveBeenCalledWith("Welcome to")
  })

  test("plain text passes through locale no-ops and empty model output", async () => {
    const disabledTranslator = vi.fn(async () => "should not run")
    await expect(
      translatePlainText("  Same locale  ", {
        enabled: false,
        translateText: disabledTranslator,
      })
    ).resolves.toBe("  Same locale  ")
    expect(disabledTranslator).not.toHaveBeenCalled()

    await expect(
      translatePlainText("  Keep me  ", {
        translateText: async () => " \n ",
      })
    ).resolves.toBe("  Keep me  ")
  })

  test("caller validation observes stored input only when translation runs", async () => {
    const validateText = vi.fn()
    const validateRichText = vi.fn(() => {
      throw new Error("rich limit")
    })
    const translateText = vi.fn(async (value: string) => value)

    await translatePlainText("  Validate me  ", {
      translateText,
      validateText,
    })
    expect(validateText).toHaveBeenCalledWith("  Validate me  ")
    expect(translateText).toHaveBeenCalledWith("Validate me")

    validateText.mockClear()
    await translatePlainText("   ", { translateText, validateText })
    await translatePlainText("disabled", {
      enabled: false,
      translateText,
      validateText,
    })
    expect(validateText).not.toHaveBeenCalled()

    await expect(
      translateRichText("not-pm-json", { translateText, validateRichText })
    ).rejects.toThrow("rich limit")
    expect(validateRichText).toHaveBeenCalledWith("not-pm-json")
  })

  test("rich text translates text nodes without changing structure or marks", async () => {
    const source = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "left" },
          content: [
            { type: "text", text: "Hello " },
            { type: "text", marks: [{ type: "bold" }], text: "world" },
            { type: "hardBreak" },
          ],
        },
      ],
    })
    const translated: string[] = []

    const result = await translateRichText(source, {
      translateText: async (text) => {
        translated.push(text)
        return { Hello: "Bonjour", world: "monde" }[text] ?? text
      },
    })

    expect(translated).toEqual(["Hello", "world"])
    expect(JSON.parse(result)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "left" },
          content: [
            { type: "text", text: "Bonjour " },
            { type: "text", marks: [{ type: "bold" }], text: "monde" },
            { type: "hardBreak" },
          ],
        },
      ],
    })
  })

  test("primitive traversal translates nested lists, groups, and table cells", async () => {
    const definition = group({
      heading: text(),
      matrix: table(),
      cards: list(
        group({
          label: text(),
        })
      ),
    })
    const value = {
      heading: "Overview",
      matrix: {
        headerRow: ["Feature", "Detail"],
        rows: [["Fast", "Ships today"]],
      },
      cards: [{ label: "First" }, { label: "Second" }],
    }

    await expect(
      translatePrimitiveValue(definition, value, {
        translateText: async (text) => `tx:${text}`,
      })
    ).resolves.toEqual({
      heading: "tx:Overview",
      matrix: {
        headerRow: ["tx:Feature", "tx:Detail"],
        rows: [["tx:Fast", "tx:Ships today"]],
      },
      cards: [{ label: "tx:First" }, { label: "tx:Second" }],
    })
  })

  test("block traversal translates editorial copy without changing button identity", async () => {
    const description = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Studio introduction" }],
        },
      ],
    })
    const block: FixtureHeroBlock = {
      id: "hero-1",
      type: "fixture-hero",
      enabled: true,
      primary: {
        heading: "",
        eyebrow: "Montreal",
        description,
        image: { url: "/block-placeholders/placeholder.png", width: 1200, height: 800, alt: "" },
      },
      items: [
        {
          id: "cta-1",
          label: "Start a project",
          link: { type: "external", url: "https://example.com/contact" },
          variant: "primary",
          withIcon: false,
          enabled: true,
        },
      ],
    }

    const translateText = vi.fn(async (value: string) => `tx:${value}`)
    const translated = await translateBlock(fixtureAsBlock(block), { translateText })

    // The empty alt text is never sent to the translator.
    expect(translateText.mock.calls.map(([value]) => value)).not.toContain("")
    expect(translated).toEqual({
      ...block,
      primary: {
        heading: "",
        eyebrow: "tx:Montreal",
        image: { url: "/block-placeholders/placeholder.png", width: 1200, height: 800, alt: "" },
        description: JSON.stringify({
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "tx:Studio introduction" }],
            },
          ],
        }),
      },
      items: [
        {
          id: "cta-1",
          label: "tx:Start a project",
          link: { type: "external", url: "https://example.com/contact" },
          variant: "primary",
          withIcon: false,
          enabled: true,
        },
      ],
    })
    expect(block.primary.description).toBe(description)
  })

  test("a picture's alt text is translated and every other image key stays byte for byte", async () => {
    const block = heroSample()
    const image = {
      storageId: "kg2b350storage" as Id<"_storage">,
      url: "https://cdn.example.test/hero.webp",
      width: 1500,
      height: 1201,
      alt: "Person standing in a creative studio",
      focal: { x: 0.25, y: 0.75 },
      crop: { x: 10, y: 20, width: 300, height: 200 },
      cropSize: { width: 1200, height: 800 },
    }
    const source = { ...block, primary: { ...block.primary, image } }
    const before = structuredClone(source)
    const translateText = vi.fn(async (value: string) => `tx:${value}`)

    const translated = await translateFixture(source, {
      translateText,
    })

    expect(translateText).toHaveBeenCalledWith(
      "Person standing in a creative studio"
    )
    expect(translated.primary.image.alt).toBe(
      "tx:Person standing in a creative studio"
    )
    expect(JSON.stringify(omitAlt(translated.primary.image))).toBe(
      JSON.stringify(omitAlt(image))
    )
    expect(source).toEqual(before)
  })

  test("an empty, blank, absent or damaged alt text is kept with no translator call; an empty answer keeps the source alt", async () => {
    const block = heroSample()
    const picture = omitAlt(block.primary.image)
    const withImage = (image: Record<string, unknown>) =>
      ({ ...block, primary: { ...block.primary, image } }) as unknown as Block
    for (const image of [
      { ...picture, alt: "" },
      { ...picture, alt: "   " },
      picture,
      { ...picture, alt: 42 },
    ]) {
      const source = withImage(image)
      const translateText = vi.fn(async (value: string) => `tx:${value}`)
      const translated = (await translateBlock(source, {
        translateText,
      })) as unknown as { primary: { image: Record<string, unknown> } }
      expect(JSON.stringify(translated.primary.image)).toBe(
        JSON.stringify(image)
      )
      expect(translateText.mock.calls.map(([value]) => value.trim())).not.toContain("")
      const segments = await enumerateSegments({
        title: "Title",
        blocks: [source],
      })
      expect(
        segments.some((segment) => segment.address.endsWith(".image.alt"))
      ).toBe(false)
    }
    const kept = (await translateBlock(withImage({ ...picture, alt: "Studio" }), {
      translateText: async (value) => (value === "Studio" ? " \n " : `tx:${value}`),
    })) as unknown as { primary: { image: { alt: string } } }
    expect(kept.primary.image.alt).toBe("Studio")
  })

  test("images in list rows and nested lists translate their alt at distinct indexed addresses", async () => {
    const definition = group({
      gallery: list(
        group({ photo: image(), rows: list(group({ photo: image() })) })
      ),
      assets: list(image()),
    })
    const value = {
      gallery: [
        {
          photo: { url: "/a.webp", alt: "First" },
          rows: [
            { photo: { url: "/c.webp", alt: "Nested one" } },
            { photo: { url: "/d.webp", alt: "Nested two" } },
          ],
        },
        { photo: { url: "/b.webp", alt: "Second" }, rows: [] },
      ],
      assets: [{ url: "/e.webp", alt: "Asset" }],
    }
    const seen: string[] = []
    const translated = await translatePrimitiveValue(
      definition,
      value,
      {
        translateText: async (text) => `tx:${text}`,
        atSegment: async (segment) => {
          seen.push(`${segment.address} ${segment.kind} ${segment.text}`)
          return `tx:${segment.text}`
        },
        path: "blocks[0]",
      },
      { blockType: "gallery", fieldPath: "primary" }
    )
    expect(seen.sort()).toEqual([
      "blocks[0].primary.assets[0].alt text Asset",
      "blocks[0].primary.gallery[0].photo.alt text First",
      "blocks[0].primary.gallery[0].rows[0].photo.alt text Nested one",
      "blocks[0].primary.gallery[0].rows[1].photo.alt text Nested two",
      "blocks[0].primary.gallery[1].photo.alt text Second",
    ])
    expect(translated).toEqual({
      gallery: [
        {
          photo: { url: "/a.webp", alt: "tx:First" },
          rows: [
            { photo: { url: "/c.webp", alt: "tx:Nested one" } },
            { photo: { url: "/d.webp", alt: "tx:Nested two" } },
          ],
        },
        { photo: { url: "/b.webp", alt: "tx:Second" }, rows: [] },
      ],
      assets: [{ url: "/e.webp", alt: "tx:Asset" }],
    })
  })

  test("page traversal translates metadata with the title, blocks, and descriptor leaves", async () => {
    const richText = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Long-form copy" }],
        },
      ],
    })
    const page = {
      title: "About us",
      metaTitle: "About our studio",
      metaDescription: "Meet the team behind our work",
      blocks: [
        {
          id: "body-1",
          type: "fixture-prose",
          enabled: true,
          primary: { body: richText },
        } as unknown as Block,
      ],
      translatables: [
        { path: "excerpt", kind: "text" as const, value: "Our story" },
        { path: "body", kind: "richText" as const, value: richText },
      ],
    }

    await expect(
      translatePageContent(page, {
        translateText: async (value) => `tx:${value}`,
      })
    ).resolves.toEqual({
      title: "tx:About us",
      metaTitle: "tx:About our studio",
      metaDescription: "tx:Meet the team behind our work",
      blocks: [
        {
          id: "body-1",
          type: "fixture-prose",
          enabled: true,
          primary: {
            body: JSON.stringify({
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "tx:Long-form copy" }],
                },
              ],
            }),
          },
        },
      ],
      translatables: [
        { path: "excerpt", kind: "text", value: "tx:Our story" },
        {
          path: "body",
          kind: "richText",
          value: JSON.stringify({
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "tx:Long-form copy" }],
              },
            ],
          }),
        },
      ],
    })
  })

  test("page Heading translates its text leaves once, preserving bold and strikethrough in immediate and queued traversal", async () => {
    const base = buildFieldDoc("Our story", "title")
    const heading = JSON.stringify({
      ...base,
      content: [{
        ...base.content[0],
        content: [
          { type: "text", text: "Our", marks: [{ type: "bold" }] },
          { type: "text", text: " story", marks: [{ type: "strike" }] },
        ],
      }],
    })
    const page = { title: "Our story", heading, blocks: [] }
    const translateText = vi.fn(async (text: string) => text === "Our" ? "Notre" : "histoire")
    const immediate = await translatePageContent(page, { translateText })
    expect(immediate.title).toBe("Notre histoire")
    expect(JSON.parse(immediate.heading!).content[0].content).toEqual([
      { type: "text", text: "Notre", marks: [{ type: "bold" }] },
      { type: "text", text: " histoire", marks: [{ type: "strike" }] },
    ])
    expect(translateText.mock.calls).toEqual([["Our"], ["story"]])
    const segments = await enumerateSegments(page)
    expect(segments.map((segment) => [segment.kind, segment.text])).toEqual([
      ["richText", "Our"], ["richText", "story"],
    ])
    expect(await assembleTranslation(page, segments.map((segment, index) => ({
      address: segment.address,
      text: ["Notre", "histoire"][index]!,
    })))).toEqual(immediate)
    translateText.mockClear()
    expect(await translatePageContent(page, { enabled: false, translateText })).toMatchObject(page)
    expect(translateText).not.toHaveBeenCalled()
  })

  test("page traversal preserves absent and explicitly empty metadata", async () => {
    const translateText = vi.fn(async (value: string) => `tx:${value}`)

    const absent = await translatePageContent(
      { title: "About", blocks: [] },
      { translateText }
    )
    expect(Object.hasOwn(absent, "metaTitle")).toBe(false)
    expect(Object.hasOwn(absent, "metaDescription")).toBe(false)

    const empty = await translatePageContent(
      { title: "About", metaTitle: "", metaDescription: "", blocks: [] },
      { translateText }
    )
    expect(Object.hasOwn(empty, "metaTitle")).toBe(true)
    expect(Object.hasOwn(empty, "metaDescription")).toBe(true)
    expect(empty.metaTitle).toBe("")
    expect(empty.metaDescription).toBe("")
    expect(translateText).toHaveBeenCalledTimes(2)
  })

  test("disabled page traversal preserves a dense source graph without model calls", async () => {
    const richText = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Keep this structure" }],
        },
      ],
    })
    const page = {
      title: "Pricing",
      metaTitle: "Plans",
      metaDescription: "Compare every plan",
      blocks: [
        {
          id: "hero-dense",
          type: "fixture-hero",
          enabled: false,
          primary: {
            heading: "",
            eyebrow: "New",
            eyebrowLink: {
              type: "external",
              url: "https://example.com/news",
              openInNewTab: true,
              sponsored: true,
            },
            description: richText,
            image: {
              url: "https://example.com/hero.jpg",
              width: 1600,
              height: 900,
              alt: "Structural image alt",
              focal: { x: 0.25, y: 0.75 },
            },
          },
          items: [
            {
              id: "cta-1",
              label: "Start",
              link: { type: "anchor", anchor: "plans" },
              variant: "outline",
              withIcon: true,
              icon: { url: "https://example.com/icon.svg", alt: "Arrow" },
              enabled: false,
            },
          ],
        },
        {
          id: "features-dense",
          type: "fixture-form",
          enabled: true,
          primary: {
            eyebrow: "Capabilities",
            heading: "What we do",
            body: richText,
          },
          items: [
            {
              value: "Sparkles",
              label: "Product strategy",
              description: "Long-form copy",
            },
          ],
        },
      ] as unknown as Block[],
      translatables: [
        {
          path: "profile.cards[0].label",
          kind: "text" as const,
          value: "Lead",
        },
        {
          path: "profile.cards[0].bio",
          kind: "richText" as const,
          value: richText,
        },
      ],
    }
    const sourceSnapshot = structuredClone(page)
    const translateText = vi.fn(async (value: string) => `tx:${value}`)

    await expect(
      translatePageContent(page, { enabled: false, translateText })
    ).resolves.toEqual(sourceSnapshot)
    expect(page).toEqual(sourceSnapshot)
    expect(translateText).not.toHaveBeenCalled()
  })

  test("disabled traversal preserves a bold FAQ question without projecting it", async () => {
    const question = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [
            { type: "text", text: "Important", marks: [{ type: "bold" }] },
          ],
        },
      ],
    })
    const page = {
      title: "Page",
      blocks: [
        {
          id: "faq",
          type: "fixture-cards",
          enabled: true,
          primary: { heading: "" },
          items: [{ itemId: "stable", title: question, body: "" }],
        },
      ] as unknown as Block[],
    }
    const source = structuredClone(page)
    const translateText = vi.fn(async (value: string) => `tx:${value}`)

    await expect(
      translatePageContent(page, { enabled: false, translateText })
    ).resolves.toEqual({ ...source, translatables: [] })
    expect(page).toEqual(source)
    expect(translateText).not.toHaveBeenCalled()
  })

  test("disabled traversal preserves a marked primary FAQ rich-text heading byte-for-byte", async () => {
    const heading = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [
            { type: "text", text: "Keep bold", marks: [{ type: "bold" }] },
          ],
        },
      ],
    })
    const page = {
      title: "Body",
      blocks: [
        {
          id: "faq-disabled-primary-heading",
          type: "fixture-form",
          enabled: true,
          primary: { heading },
        },
      ] as unknown as Block[],
    }
    const source = structuredClone(page)
    const translateText = vi.fn(async (value: string) => `tx:${value}`)

    await expect(
      translatePageContent(page, { enabled: false, translateText })
    ).resolves.toEqual({ ...source, translatables: [] })
    expect(page).toEqual(source)
    expect(translateText).not.toHaveBeenCalled()
  })

  test("a later descriptor-leaf rejection returns no partial page and preserves the source", async () => {
    const richText = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Block copy" }],
        },
      ],
    })
    const page = {
      title: "About",
      metaTitle: "About the team",
      metaDescription: "Who we are",
      blocks: [
        {
          id: "body-failure",
          type: "fixture-prose",
          enabled: true,
          primary: { body: richText },
        } as unknown as Block,
      ],
      translatables: [
        { path: "profile.name", kind: "text" as const, value: "First leaf" },
        {
          path: "profile.cards[2].bio",
          kind: "text" as const,
          value: "Reject later leaf",
        },
      ],
    }
    const sourceSnapshot = structuredClone(page)

    await expect(
      translatePageContent(page, {
        translateText: async (value) => {
          if (value === "Reject later leaf") throw new Error("leaf rejected")
          return `tx:${value}`
        },
      })
    ).rejects.toThrow("leaf rejected")
    expect(page).toEqual(sourceSnapshot)
  })

  test("FAQ transition sends the plain projection to translation and preserves row metadata", async () => {
    const question = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: "Question" }],
        },
      ],
    })
    const seen: string[] = []
    const faq = {
      id: "faq",
      type: "fixture-cards",
      enabled: true,
      primary: { heading: "FAQ" },
      items: [{ itemId: "stable-row", title: question, body: "" }],
    } as unknown as Block
    const translated = await translateBlock(faq, {
      translateText: async (value) => {
        seen.push(value)
        return `translated:${value}`
      },
    })
    expect(seen).toContain("Question")
    expect(seen).not.toContain(question)
    expect(
      (translated as unknown as { items: Array<{ itemId: string }> }).items[0]
        ?.itemId
    ).toBe("stable-row")
  })

  test("group reconstruction retains itemId and opaque row metadata", async () => {
    const definition = group({ rows: list(group({ label: text() })) })
    const value = {
      rows: [{ itemId: "row-1", serverMetadata: "keep", label: "Hello" }],
    }
    const translated = await translatePrimitiveValue(definition, value, {
      translateText: async (text) => `tx:${text}`,
    })
    expect(translated).toEqual({
      rows: [{ itemId: "row-1", serverMetadata: "keep", label: "tx:Hello" }],
    })
  })
})

test("registered basic body translation preserves block structure, marks and links", async () => {
  const sample = asFixtureCards(createSampleBlock(fixtureCardsType))
  const document = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "First",
            marks: [
              { type: "bold" },
              { type: "link", attrs: { href: "https://example.com" } },
            ],
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Heading" }],
      },
      {
        type: "orderedList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Item" }] },
            ],
          },
        ],
      },
      { type: "paragraph", content: [{ type: "text", text: "Last" }] },
    ],
  }
  sample.primary.intro = JSON.stringify(document)
  sample.items[0]!.body = JSON.stringify(document)
  const before = JSON.stringify(sample)
  const translated = asFixtureCards(
    await translateBlock(fixtureAsBlock(sample), {
      translateText: async (text) => `FR ${text}`,
    })
  )
  const expected = JSON.parse(
    JSON.stringify(document).replace(/"text":"([^"]*)"/g, '"text":"FR $1"')
  )
  expect(JSON.parse(translated.primary.intro!)).toEqual(expected)
  expect(JSON.parse(translated.items[0]!.body)).toEqual(expected)
  expect(validateStrict("basic", translated.items[0]!.body)).toEqual({
    ok: true,
  })
  expect(JSON.stringify(sample)).toBe(before)
})

describe("durable translation enumeration and assembly", () => {
  const textNode = (text: string) => ({ type: "text", text })
  const paragraph = (text: string) => ({
    type: "paragraph",
    content: text ? [textNode(text)] : [],
  })
  const shapes = [
    {
      name: "loose paragraphs with first and last edges",
      content: [
        paragraph("First loose word"),
        paragraph(""),
        paragraph("Last loose word"),
      ],
    },
    {
      name: "Word-style marks and links",
      content: [
        {
          type: "paragraph",
          content: [
            {
              ...textNode("Linked bold word"),
              marks: [
                { type: "bold" },
                {
                  type: "link",
                  attrs: { href: "https://example.test/old", target: "_blank" },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: "nested lists",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                paragraph("Outer"),
                {
                  type: "orderedList",
                  content: [
                    { type: "listItem", content: [paragraph("Inner")] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: "blockquote and loose text",
      content: [
        paragraph("Before"),
        { type: "blockquote", content: [paragraph("Quoted")] },
        paragraph("After"),
      ],
    },
    {
      name: "table header and body",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [paragraph("Header")] },
                { type: "tableCell", content: [paragraph("Cell")] },
              ],
            },
          ],
        },
      ],
    },
    {
      name: "Google Docs hard breaks",
      content: [
        {
          type: "paragraph",
          content: [
            textNode("First"),
            { type: "hardBreak" },
            textNode("Second"),
          ],
        },
      ],
    },
    {
      name: "non-text image and link attributes",
      content: [
        paragraph("Before image"),
        {
          type: "image",
          attrs: { src: "https://example.test/image.png", alt: "Image alt" },
        },
        paragraph("After image"),
      ],
    },
    {
      name: "code-looking plain text and nonbreaking spaces",
      content: [
        {
          type: "codeBlock",
          content: [
            textNode('{"key":"value"} <p>plain</p> **text**\u00a0kept'),
          ],
        },
      ],
    },
  ]
  test.each(shapes)(
    "$name: same fake translator equals instant output and identity round trip drops no words",
    async ({ content }) => {
      const { enumerateSegments, assembleTranslation } =
        await import("./translationWorkflow")
      const page = {
        title: "  Page title  ",
        metaTitle: "",
        metaDescription: "Last metadata",
        blocks: [],
        translatables: [
          {
            path: "body",
            kind: "richText" as const,
            value: JSON.stringify({ type: "doc", content }),
          },
          {
            path: "plain",
            kind: "text" as const,
            value: '{"plain":"JSON"} <b>HTML</b> **Markdown**',
          },
        ],
      }
      const before = structuredClone(page)
      const segments = await enumerateSegments(page)
      expect(new Set(segments.map((segment) => segment.address)).size).toBe(
        segments.length
      )
      const translated = (text: string) => `FR ${text}`
      const outputs = segments.map((segment) => ({
        address: segment.address,
        text: translated(segment.text),
      }))
      expect(await assembleTranslation(page, outputs)).toEqual(
        await translatePageContent(page, {
          translateText: async (text) => translated(text),
        })
      )
      const identity = await assembleTranslation(
        page,
        segments.map((segment) => ({
          address: segment.address,
          text: segment.text,
        }))
      )
      expect(identity).toEqual(
        await translatePageContent(page, {
          translateText: async (text) => text,
        })
      )
      const words = (value: string) =>
        JSON.stringify(JSON.parse(value)).match(/[^\s]+/g)
      expect(words(identity.translatables[0]!.value)).toEqual(
        words(page.translatables[0]!.value)
      )
      expect(identity.translatables[1]!.value).toBe(
        page.translatables[1]!.value
      )
      expect(page).toEqual(before)
      const disabled = vi.fn(async () => "should not run")
      expect(
        await translatePageContent(page, {
          enabled: false,
          translateText: disabled,
        })
      ).toEqual(page)
      expect(disabled).not.toHaveBeenCalled()
    }
  )
  test("addresses cover metadata and registered block fields; missing, extra and duplicate outputs refuse", async () => {
    const { enumerateSegments, assembleTranslation } =
      await import("./translationWorkflow")
    const block = heroSample()
    const page = {
      title: "Title",
      metaTitle: "Meta",
      metaDescription: "Description",
      blocks: [fixtureAsBlock(block)],
      translatables: [],
    }
    const segments = await enumerateSegments(page)
    expect(segments.map((segment) => segment.address)).toEqual(
      expect.arrayContaining(["title", "metaTitle", "metaDescription"])
    )
    expect(
      segments.some((segment) =>
        segment.address.startsWith("blocks[0].primary.")
      )
    ).toBe(true)
    // The picture's alt text is one plain-text segment.
    expect(
      segments
        .filter((segment) => segment.address === "blocks[0].primary.image.alt")
        .map(({ kind, text }) => ({ kind, text }))
    ).toEqual([{ kind: "text", text: "Person standing in a creative studio" }])
    const outputs = segments.map((segment) => ({
      address: segment.address,
      text: `FR ${segment.text}`,
    }))
    const assembled = await assembleTranslation(page, outputs)
    expect(assembled).toEqual(
      await translatePageContent(page, {
        translateText: async (text) => `FR ${text}`,
      })
    )
    expect(
      asFixtureHero(assembled.blocks[0]).primary.image.alt
    ).toBe("FR Person standing in a creative studio")
    await expect(assembleTranslation(page, outputs.slice(1))).rejects.toThrow(
      "Missing"
    )
    await expect(
      assembleTranslation(page, [
        ...outputs,
        { address: "extra", text: "extra" },
      ])
    ).rejects.toThrow("Unexpected")
    await expect(
      assembleTranslation(page, [...outputs, outputs[0]!])
    ).rejects.toThrow("Duplicate")
  })
  test("a job started before alt translation keeps the source alt; a missing ordinary output ending in .alt, extra and duplicate outputs still refuse", async () => {
    const { enumerateSegments, assembleTranslation } =
      await import("./translationWorkflow")
    const block = heroSample()
    const altAddress = "blocks[0].primary.image.alt"
    const page = {
      title: "Title",
      blocks: [fixtureAsBlock(block)],
      translatables: [
        { path: "image.alt", kind: "text" as const, value: "Plain field" },
      ],
    }
    const segments = await enumerateSegments(page)
    expect(segments.map((segment) => segment.address)).toEqual(
      expect.arrayContaining([altAddress, "translatables[0].image.alt"])
    )
    const outputs = segments.map((segment) => ({
      address: segment.address,
      text: `FR ${segment.text}`,
    }))
    // A job started before this change has no unit for the picture's alt.
    const preChange = outputs.filter((output) => output.address !== altAddress)
    const assembled = await assembleTranslation(page, preChange)
    const hero = asFixtureHero(assembled.blocks[0])
    expect(hero.primary.image).toEqual(block.primary.image)
    expect(hero.primary.eyebrow).toBe(`FR ${block.primary.eyebrow}`)
    expect(assembled.translatables[0]!.value).toBe("FR Plain field")
    await expect(
      assembleTranslation(
        page,
        preChange.filter(
          (output) => output.address !== "translatables[0].image.alt"
        )
      )
    ).rejects.toThrow("Missing")
    await expect(
      assembleTranslation(page, [
        ...preChange,
        { address: "extra", text: "extra" },
      ])
    ).rejects.toThrow("Unexpected")
    await expect(
      assembleTranslation(page, [
        ...outputs,
        outputs.find((output) => output.address === altAddress)!,
      ])
    ).rejects.toThrow("Duplicate")
  })
  test("supported segment/text/rich-text limits refuse before jobs or provider calls", async () => {
    const { enumerateSegments } = await import("./translationWorkflow")
    const page = { title: "Title", blocks: [], translatables: [] }
    await expect(
      enumerateSegments({ ...page, title: "a".repeat(5001) })
    ).rejects.toThrow("too long")
    await expect(
      enumerateSegments({
        ...page,
        translatables: [
          { path: "body", kind: "richText", value: " ".repeat(200001) },
        ],
      })
    ).rejects.toThrow("too large")
    await expect(
      enumerateSegments({
        ...page,
        translatables: Array.from({ length: 60 }, (_, index) => ({
          path: `p${index}`,
          kind: "text",
          value: "Text",
        })),
      })
    ).rejects.toThrow("Too many")
  })
})

test("a translation leaves the sentence of a consent empty and translates the words around it", async () => {
  const sent: string[] = []
  const value = { newsLabel: "Send me the news", termsLabel: sentenceOf("I agree to the ", "terms"), sendText: "Send" }
  const translated = await translatePrimitiveValue(fixtureTicksDef.primary, value, { translateText: async (words) => { sent.push(words); return `fr:${words}` } })
  expect(translated).toMatchObject({ newsLabel: "fr:Send me the news", termsLabel: EMPTY_SENTENCE, sendText: "fr:Send" })
  expect(sent.join(" ")).not.toContain("agree")
})
