import { cloneElement, isValidElement } from "react"
import { render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { ContactForm } from "@/components/blocks/contact-form"
import { createSampleBlock } from "@/lib/blocks/sample"
import { contactFormPresentation } from "./contact-presentation"
import { CONTACT_EDITABLE_DEFAULTS } from "./contact"
import type { BlockRenderContext } from "@/lib/blocks/links"

vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: vi.fn() }))
const ctx: BlockRenderContext = { locale: "en", defaultLocale: "en", pagePaths: {} }

test.each([["fr-CA", "fr"], ["pt-br", "pt"], ["es", "es"]] as const)("%s blank editable text falls back to %s", (locale, base) => {
  const block = createSampleBlock("contact-form")
  block.primary.submitLabel = ""
  block.primary.thankYouMessage = ""
  const presentation = contactFormPresentation(block, { ...ctx, locale })
  expect(presentation.copy.submitLabel).toBe(CONTACT_EDITABLE_DEFAULTS[base].submitLabel)
  expect(presentation.thankYouMessage).toBe(CONTACT_EDITABLE_DEFAULTS[base].thankYouMessage)
})

test("preview binds only the heading and submit label among visible fields", () => {
  const preview: BlockRenderContext = { ...ctx, previewKitBlock: (node) => node,
    previewField: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered) ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered,
    previewRichText: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered) ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered }
  const view = render(<ContactForm block={createSampleBlock("contact-form")} ctx={preview} />)
  expect(view.container.querySelector('[data-preview-field="primary.heading"]')).toBeInTheDocument()
  expect(view.container.querySelector('[data-preview-field="primary.submitLabel"]')).toBeInTheDocument()
  expect(view.container.querySelector('[data-preview-field="primary.nameLabel"]')).toBeNull()
})

test("the form takes its accessible name from the block heading", () => {
  render(<ContactForm block={createSampleBlock("contact-form")} ctx={{ ...ctx, publicLinksOnly: true, publicPath: "/contact", moduleAvailability: { form: true } }} />)
  const heading = screen.getByRole("heading")
  expect(screen.getByRole("form")).toHaveAttribute("aria-labelledby", heading.id)
})

test("a public render requires its route and a preview uses an inert path", () => {
  const block = createSampleBlock("contact-form")
  expect(() => contactFormPresentation(block, { ...ctx, publicLinksOnly: true })).toThrow("publicPath")
  expect(contactFormPresentation(block, ctx).publicPath).toBe("#")
})
