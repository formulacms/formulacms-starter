// @vitest-environment happy-dom

import {
  installedBlockDefinition,
  blockProfileAny,
  blockProfile,
} from "@/test-utils/block-profile"
import { describe, expect, test, vi } from "vitest"
import { validate } from "convex-helpers/validators"
import { createSampleBlock, hasCuratedPreview } from "./sample"
import { BLOCK_TYPES, type BlockType } from "./builder"
import { blockDefs, blockValidator, type ButtonField } from "@/convex/lib/blocks"
import { validateBlocksRichText } from "@/convex/lib/blocks/validate"
import { richTextToPlainText } from "@/convex/lib/richtext/pmText"
import { hasRenderer } from "@/components/blocks/block-registry"
import { resolveFieldContract } from "@/convex/lib/richtext/contracts"
import { walkValue } from "@/convex/lib/blocks/walk"
import { CONTACT_EDITABLE_DEFAULTS } from "@/lib/forms/contact"
import { fixtureButtonsType } from "@/test-utils/fixture-blocks"

// A test-only button block without curated preview, readable but not
// installed, so the installed-type loops below still cover shipped blocks only.
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { installed: false })
})

type RichTextSample = { path: string; value: string; placeholder?: string; full: boolean; optional: boolean }

function richTextSamples(type: BlockType): RichTextSample[] {
  const def = installedBlockDefinition(type)
  const block = createSampleBlock(type)
  const found: RichTextSample[] = []
  const visit = (leaf: Parameters<Parameters<typeof walkValue>[2]>[0]) => {
    if (leaf.def.kind !== "richText" || typeof leaf.value !== "string") return
    found.push({
      path: leaf.path,
      value: leaf.value,
      placeholder: (leaf.def.config as { placeholder?: string }).placeholder,
      full: resolveFieldContract(leaf.def.config).profile === "full",
      optional: leaf.def.validator.isOptional === "optional",
    })
  }
  walkValue(def.primary, block.primary, visit, "primary")
  if (def.items) walkValue(def.items, (block as { items?: unknown }).items, visit, "items")
  return found
}

function markTypes(json: string): string[] {
  const marks = new Set<string>()
  const collect = (node: unknown): void => {
    if (!node || typeof node !== "object") return
    const { marks: nodeMarks, content } = node as {
      marks?: Array<{ type: string }>
      content?: unknown[]
    }
    for (const mark of nodeMarks ?? []) marks.add(mark.type)
    for (const child of content ?? []) collect(child)
  }
  collect(JSON.parse(json))
  return [...marks]
}

describe("createSampleBlock", () => {
  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)(
    "%s never stores a writing prompt as sample rich text", blockProfileAny(BLOCK_TYPES),
    (type) => {
      // A placeholder is sample copy (lib/blocks/authoring/contracts.ts); the
      // Rich text once carried the editor prompt "Start writing…", which
      // "Add the example" stored and published.
      for (const sample of richTextSamples(type)) {
        const plain = richTextToPlainText(sample.value)
        if (type === "contact-form" && sample.path === "primary.privacyNote") {
          expect(sample.optional).toBe(true)
          expect(sample.placeholder).toBe("")
          expect(plain).toBe("")
        } else {
          expect(plain.trim().length, sample.path).toBeGreaterThan(0)
        }
        expect(plain, sample.path).not.toMatch(/^\s*start writing/i)
      }
    }
  )

  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)(
    "%s fills a document body without sample copy with real prose", blockProfileAny(BLOCK_TYPES),
    (type) => {
      // A curated preview is written sample copy; only the generic sampler is checked here.
      if (hasCuratedPreview(type)) return
      for (const sample of richTextSamples(type)) {
        if (!sample.full || sample.placeholder !== undefined) continue
        const doc = JSON.parse(sample.value) as { content?: unknown[] }
        expect(doc.content?.length ?? 0, sample.path).toBeGreaterThan(1)
        expect(markTypes(sample.value), sample.path).toEqual(
          expect.arrayContaining(["bold", "italic"])
        )
      }
    }
  )

  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)("%s sample is schema-valid", blockProfileAny(BLOCK_TYPES), (type) => {
    const block = createSampleBlock(type)
    expect(block.type).toBe(type)
    expect(typeof block.id).toBe("string")
    expect(block.enabled).toBe(true)
    // Throws (failing the test) if the sample violates the block union.
    expect(validate(blockValidator, block, { throw: true })).toBe(true)
  })

  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)("%s sample rich-text passes its profiles", blockProfileAny(BLOCK_TYPES), (type) => {
    // The write-path gate throws on any richText value that violates its field
    // profile — proves synthesized PM-JSON is valid for the field it fills.
    expect(() =>
      validateBlocksRichText([createSampleBlock(type)])
    ).not.toThrow()
  })

  test.skipIf(BLOCK_TYPES.length === 0).each(BLOCK_TYPES)(
    "%s has a real renderer — never the fallback", blockProfileAny(BLOCK_TYPES),
    (type) => {
      // The agent verify-loop (ADR-0016) depends on this: a generated block
      // registered without a renderer must not render as FallbackBlock.
      expect(hasRenderer(type)).toBe(true)
    }
  )

  test.each([
    ["en", "en", "Get in touch"],
    ["fr", "fr", "Contactez-nous"],
    ["es", "es", "Ponte en contacto"],
    ["it", "it", "Contattaci"],
    ["pt", "pt", "Entre em contato"],
    ["pt-br", "pt", "Entre em contato"],
    ["nl", "nl", "Neem contact op"],
    ["sv", "sv", "Kontakta oss"],
    ["pl", "pl", "Skontaktuj się z nami"],
    ["ru", "ru", "Свяжитесь с нами"],
    ["tr", "tr", "Bizimle iletişime geçin"],
    ["hi", "hi", "हमसे संपर्क करें"],
    ["zh", "zh", "联系我们"],
    ["ja", "ja", "お問い合わせ"],
    ["ko", "ko", "문의하기"],
    ["fr-CA", "fr", "Contactez-nous"],
    ["de", "en", "Get in touch"],
    [undefined, "en", "Get in touch"],
  ] as const)("contact-form sample copy follows the %s tab", blockProfile(["contact-form"]), (locale, language, heading) => {
    const block = createSampleBlock("contact-form", { locale })
    const primary = block.primary as Record<string, unknown>
    expect(Object.keys(primary).sort()).toEqual(["heading", "submitLabel", "thankYouMessage"])
    expect(richTextToPlainText(primary.heading as string)).toBe(heading)
    expect(primary.submitLabel).toBe(CONTACT_EDITABLE_DEFAULTS[language].submitLabel)
    expect(primary.thankYouMessage).toBe(CONTACT_EDITABLE_DEFAULTS[language].thankYouMessage)
    expect(validate(blockValidator, block, { throw: true })).toBe(true)
    expect(() => validateBlocksRichText([block])).not.toThrow()
  })

  test("O10/Q1/Q2: contact-form accepts only the three approved editable fields", blockProfile(["contact-form"]), () => {
    const block = createSampleBlock("contact-form")
    const validator = blockDefs["contact-form"].validator
    const primary = block.primary as Record<string, unknown>
    expect(validate(validator, { ...block, primary: { heading: primary.heading } })).toBe(true)
    for (const key of ["eyebrow", "body", "privacyNote", "formTitle", "formDescription", "nameLabel", "namePlaceholder", "nameError", "emailLabel", "emailPlaceholder", "emailError", "messageLabel", "messagePlaceholder", "messageError", "submittingLabel", "successTitle", "successMessage", "throttleMessage", "networkMessage"]) {
      expect(validate(validator, { ...block, primary: { ...primary, [key]: "Removed copy" } }), key).toBe(false)
    }
    expect(validate(validator, { ...block, items: [] })).toBe(false)
  })

  test("a block without localized sample copy ignores the tab language", () => {
    const strip = (block: unknown) => JSON.stringify(block).replace(/"id":"[^"]+"/g, "")
    const type = fixtureButtonsType as BlockType
    expect(strip(createSampleBlock(type, { locale: "fr" }))).toBe(strip(createSampleBlock(type)))
  })

  test.each([
    ["hero", [
      ["primary.eyebrow", "Nous recrutons !"],
      ["primary.eyebrowLinkLabel", "Rejoignez notre équipe à distance"],
      ["primary.description", "Des analyses produit et de croissance puissantes, en libre-service, pour mieux convertir, engager et fidéliser."],
      ["items.0.label", "Démo"],
      ["items.1.label", "S’inscrire"],
      ["primary.image.alt", "Personne debout dans un atelier de création"],
    ]],
    ["rich-text", [
      ["primary.heading", "Un point de départ clair"],
      ["primary.body", "Un travail réussi commence par une idée claire."],
    ]],
  ] as const)("%s added in the French tab has French text in every listed field", blockProfile(["hero", "rich-text"]), (type, expected) => {
    const read = (block: unknown, path: string) => {
      const value = path.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown>)?.[key], block)
      return typeof value === "string" && value.startsWith("{") ? richTextToPlainText(value) : value
    }
    const french = createSampleBlock(type, { locale: "fr-CA" })
    const english = createSampleBlock(type, { locale: "en" })
    for (const [path, text] of expected) {
      expect(read(french, path), path).toContain(text)
      expect(read(english, path), path).not.toBe(read(french, path))
    }
    expect(validate(blockValidator, french)).toBe(true)
    expect(() => validateBlocksRichText([french])).not.toThrow()
  })

  test("fills text and rich-text content for previews", blockProfile([]), () => {
    const hero = createSampleBlock("hero")
    const primary = hero.primary as Record<string, unknown>
    expect(primary.eyebrow).toBeTruthy()
    expect(primary).not.toHaveProperty("title")
    expect(primary.description).toContain("Powerful, self-serve")
    expect((hero as { items: unknown[] }).items.length).toBeGreaterThan(0)
  })

  test("uses positional button variants for buttons without curated preview", () => {
    const block = createSampleBlock(fixtureButtonsType) as { items: ButtonField[] }
    expect(hasCuratedPreview(fixtureButtonsType)).toBe(false)
    expect(block.items.map((button) => button.variant)).toEqual([
      "primary",
      "link",
    ])
  })

  for (const profileRow of [fixtureButtonsType, "hero"] as const) {
    test.each([profileRow])("%s assigns a unique id to every generated button", blockProfile([]),
      (type) => {
        const block = createSampleBlock(type) as {
          items: ButtonField[]
        }
        const ids = block.items.map((button) => button.id)

        expect(ids).toEqual(ids.map(() => expect.any(String)))
        expect(new Set(ids).size).toBe(ids.length)
      }
    )
  }

  test("hero preview matches its committed design reference content", blockProfile([]), () => {
    const hero = createSampleBlock("hero")

    expect(hero.primary.eyebrow).toBe("We're hiring!")
    expect(hero.primary.eyebrowLinkLabel).toBe("Join our remote team")
    expect(richTextToPlainText(blockDefs["hero"].preview.pageHeading.en)).toBe(
      "Your morning starts here"
    )
    expect(richTextToPlainText(hero.primary.description)).toBe(
      "Powerful, self-serve product and growth analytics to help you convert, engage, and retain more."
    )
    expect(hero.primary.image).toMatchObject({
      url: "/block-samples/hero.webp",
      width: 1500,
      height: 1201,
    })
    expect(hero.items.map((button) => [button.label, button.variant])).toEqual([
      ["Demo", "outline"],
      ["Sign up", "primary"],
    ])
  })

  test("keeps stored hero blocks valid without the new CTA label", blockProfile([]), () => {
    const hero = createSampleBlock("hero")
    delete hero.primary.eyebrowLinkLabel

    expect(validate(blockValidator, hero, { throw: true })).toBe(true)
  })

  test("a placeholder-filled design is not treated as settled content", blockProfile(["contact-form"]), () => {
    // Guards the negative side of the check the verifier's rule 3 depends on.
    expect(hasCuratedPreview("contact-form")).toBe(false)
  })
})
