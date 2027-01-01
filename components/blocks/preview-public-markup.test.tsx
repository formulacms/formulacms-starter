import { createHash } from "node:crypto"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { blockProfileAny } from "@/test-utils/block-profile"
import { PREVIEW_ENTRY_CASES, PREVIEW_ENTRY_TYPES, PREVIEW_QUESTION_TYPES, createPreviewEntryFixture, previewEntryCases } from "@/test-utils/preview-entry.testFixtures"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import type { BlockBodyRendererProps } from "@/components/content-types/types"

describe("public markup parity", () => {
  it("compares only the example blocks; an owner's own block of the same kind is left out", () => {
    // An owner copy of the Hero example has the same fields but no baseline.
    const withOwnerBlock = [...REGISTERED_BLOCK_TYPES, "hero-copy-01"]
    expect(() => previewEntryCases(withOwnerBlock)).not.toThrow()
    expect(previewEntryCases(withOwnerBlock)).toEqual(PREVIEW_ENTRY_CASES)
    expect(previewEntryCases(["hero-copy-01", "my-own-block"])).toEqual([])
    for (const { type, publicDigest } of PREVIEW_ENTRY_CASES)
      expect(publicDigest, type).toMatch(/^[0-9a-f]{64}$/)
  })
  it.skipIf(PREVIEW_ENTRY_TYPES.length === 0).each(PREVIEW_ENTRY_TYPES)(
    "%s keeps its public HTML", blockProfileAny(PREVIEW_ENTRY_TYPES), async (type) => {
      const { DefaultBlockBodyContent } = await import("./_shared/default-block-body")
      const { block, kind, publicDigest } = createPreviewEntryFixture(type)
      readBlock(block).id = "public-parity"
      const html = renderToStaticMarkup(<DefaultBlockBodyContent
        page={{ pageType: "page" }}
        content={{ title: "Page", blocks: [block] } as BlockBodyRendererProps["content"]}
        blocks={[block]}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, publicPath: "/contact", pageId: "page" }}
      />).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "fixture-id")
      const doc = new DOMParser().parseFromString(html, "text/html")
      expect(doc.querySelectorAll("a button, button button, [role=button] button, summary button")).toHaveLength(0)
      if (kind === "questions") {
        const triggers = [...doc.querySelectorAll('[data-slot="accordion-trigger"]')]
        expect(triggers.length).toBeGreaterThan(0)
        expect(triggers.every((trigger) => trigger.tagName === "BUTTON")).toBe(true)
        expect(triggers[0].getAttribute("aria-expanded")).toBe("true")
      } else if (kind === "contactForm") {
        expect(doc.querySelectorAll("form label")).toHaveLength(3)
        expect([...doc.querySelectorAll("h1,h2,h3,h4,h5,h6")].map(({ textContent }) => textContent)).toEqual(["Get in touch"])
        expect(doc.querySelector("form button")?.textContent).toBe("Send")
      } else expect(doc.querySelectorAll("a[href]").length).toBeGreaterThan(0)
      expect(createHash("sha256").update(html).digest("hex"),
        `${type}: public HTML differs from the example baseline in test-utils/preview-entry.testFixtures.ts`).toBe(publicDigest)
    }
  )
  it.skipIf(PREVIEW_QUESTION_TYPES.length === 0).each(PREVIEW_QUESTION_TYPES)(
    "outline probes retain native FAQ triggers", blockProfileAny(PREVIEW_QUESTION_TYPES), async (type) => {
      const { DefaultBlockBodyContent } = await import("./_shared/default-block-body")
      const { block } = createPreviewEntryFixture(type)
      const html = renderToStaticMarkup(<DefaultBlockBodyContent
        page={{ pageType: "page" }}
        content={{ title: "Page", blocks: [block] } as BlockBodyRendererProps["content"]}
        blocks={[block]}
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {},
          previewRichText: ({ rendered }) => rendered,
          previewField: ({ rendered }) => rendered,
        }}
      />)
      const doc = new DOMParser().parseFromString(html, "text/html")
      const triggers = [...doc.querySelectorAll('[data-slot="accordion-trigger"]')]
      expect(triggers.length).toBeGreaterThan(0)
      for (const trigger of triggers) {
        expect(trigger.tagName).toBe("BUTTON")
        expect(trigger.closest("h1,h2,h3,h4,h5,h6")).not.toBeNull()
      }
    }
  )
})
