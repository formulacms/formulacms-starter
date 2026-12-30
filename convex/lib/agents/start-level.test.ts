import { blockProfile } from "@/test-utils/block-profile"
import { afterEach, expect, test, vi } from "vitest"
import type { RichTextContractConfig } from "../richtext/contracts"

afterEach(() => {
  vi.doUnmock("../blocks/primitives")
  vi.resetModules()
})

/** The shipped definitions as they are, with 4 as the start level of their titles. */
async function blocksThatStartAtH4() {
  vi.resetModules()
  vi.doMock("../blocks/primitives", async (importOriginal) => {
    const original = await importOriginal<typeof import("../blocks/primitives")>()
    return {
      ...original,
      richText(config: RichTextContractConfig) {
        if (config.contract === "title") Object.assign(config.heading!, { level: 4 })
        return original.richText(config)
      },
    }
  })
  // A site keeps these blocks in site/, and vitest.setup.site.ts puts ours in their place. A reset keeps what that mock made first: make it again.
  const ours = async (path: string) => (await import("@/test-utils/library-blocks")).libraryBlock(path)
  vi.doMock("@/site/blocks/contact-form/descriptor", () => ours("convex/lib/blocks/contactForm.ts"))
  vi.doMock("@/site/blocks/rich-text/descriptor", () => ours("convex/lib/blocks/richText.ts"))
  return { ...await import("../blocks/sample"), ...await import("./contentWriterContract") }
}

// Step 14.1b: "Add" copies the prepared sample over the made one.
test.each([
  ["contact-form", "en", "Get in touch"],
  ["contact-form", "fr", "Contactez-nous"],
  ["rich-text", "en", "A clear place to start"],
  ["rich-text", "fr", "Un point de départ clair"],
] as const)("%s added in %s starts at the start level of its definition", blockProfile(["contact-form", "rich-text"]), async (type, locale, text) => {
  const { createSampleBlock } = await blocksThatStartAtH4()
  expect(JSON.parse(createSampleBlock(type, { locale }).primary.heading!)).toEqual({
    type: "doc", content: [{ type: "heading", attrs: { level: 4 }, content: [{ type: "text", text }] }],
  })
})

test("a title written by the Page creator starts at the start level of its definition", blockProfile(["contact-form"]), async () => {
  const { assemblePageCreatorBlock } = await blocksThatStartAtH4()
  const { block } = assemblePageCreatorBlock("contact-form", "[primary.heading]\nAsk about this service\n[/primary.heading]")
  expect(JSON.parse((block.primary as { heading: string }).heading).content).toEqual([
    { type: "heading", attrs: { level: 4 }, content: [{ type: "text", text: "Ask about this service" }] },
  ])
})
