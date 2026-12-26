import { createHash } from "node:crypto"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { blockProfileAny } from "@/test-utils/block-profile"
import { PREVIEW_ENTRY_CASES, PREVIEW_ENTRY_TYPES, PREVIEW_QUESTION_TYPES, createPreviewEntryFixture, previewEntryCases } from "@/test-utils/preview-entry.testFixtures"
import { REGISTERED_BLOCK_TYPES } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import type { BlockBodyRendererProps } from "@/components/content-types/types"

// No omitted client module is resolved by a generated profile without values.
// doMock applies before the subsequent dynamic public-renderer import.
if (PREVIEW_ENTRY_CASES.some(({ kind }) => kind === "contactForm")) {
  vi.doMock("./contact-form-client", () => ({ ContactFormClient: ({ slots }: { slots: { submitLabel: React.ReactNode } }) => <div data-public-contact-form="">{slots.submitLabel}</div> }))
}

describe("B178 public markup parity", () => {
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
        ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
      />).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "fixture-id")
      const doc = new DOMParser().parseFromString(html, "text/html")
      expect(doc.querySelectorAll("a button, button button, [role=button] button, summary button")).toHaveLength(0)
      if (kind === "questions") {
        const triggers = [...doc.querySelectorAll('[data-slot="accordion-trigger"]')]
        expect(triggers.length).toBeGreaterThan(0)
        expect(triggers.every((trigger) => trigger.tagName === "BUTTON")).toBe(true)
        expect(triggers[0].getAttribute("aria-expanded")).toBe("true")
      } else if (kind === "contactForm") {
        expect(Object.keys(block.primary).sort()).toEqual(["heading", "submitLabel", "thankYouMessage"])
        expect(block).not.toHaveProperty("items")
        expect(doc.querySelectorAll("a, p, article, aside")).toHaveLength(0)
        expect(doc.querySelectorAll("h1,h2,h3,h4,h5,h6")).toHaveLength(0)
        expect(doc.querySelector("[data-public-contact-form]")?.textContent).toBe("Send")
        expect(doc.body.textContent).toBe("Send")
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
