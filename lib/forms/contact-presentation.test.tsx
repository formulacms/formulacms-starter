import { cloneElement, isValidElement, type ReactNode } from "react"
import { render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { BLOCK_COMPONENTS } from "@/components/blocks/block-registry"
import type { Block, BlockType } from "@/convex/lib/blocks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { FIXTURE_CONTACT_TYPE, fixtureContactRenderer } from "@/test-utils/fixture-blocks"
import type { ContactBlock } from "./contact-block"
import { contactFormPresentation } from "./contact-presentation"
import { CONTACT_EDITABLE_DEFAULTS } from "./contact"

vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: vi.fn() }))
vi.mock("@/convex/lib/blocks", async (importOriginal) => {
  const { FIXTURE_CONTACT_TYPE, fixtureContactDef, withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
  return withFixtureBlocks(await importOriginal(), { definitions: { [FIXTURE_CONTACT_TYPE]: fixtureContactDef } })
})

// Every block that shows the form: one of the test's own, and the shipped one while the site has it.
const FORM_TYPES = [FIXTURE_CONTACT_TYPE, "contact-form"]
type FormBlock = Block & ContactBlock
const drawForm = (type: string) => Reflect.get(BLOCK_COMPONENTS, type) as (block: FormBlock, ctx: BlockRenderContext) => ReactNode
const formSample = (type: string, options?: { locale?: string }) =>
  createSampleBlock(type as BlockType, options) as unknown as FormBlock
Reflect.set(BLOCK_COMPONENTS, FIXTURE_CONTACT_TYPE, await fixtureContactRenderer())
const ctx: BlockRenderContext = { locale: "en", defaultLocale: "en", pagePaths: {} }

for (const type of FORM_TYPES) {
  test.each([["fr-CA", "fr"], ["pt-br", "pt"], ["es", "es"]] as const)(`%s blank editable text falls back to %s (${type})`, blockProfile([type]), (locale, base) => {
    const block = formSample(type)
    block.primary.submitLabel = ""
    block.primary.thankYouMessage = ""
    const presentation = contactFormPresentation(block, { ...ctx, locale })
    expect(presentation.copy.submitLabel).toBe(CONTACT_EDITABLE_DEFAULTS[base].submitLabel)
    expect(presentation.thankYouMessage).toBe(CONTACT_EDITABLE_DEFAULTS[base].thankYouMessage)
  })

  test(`preview binds only the heading and submit label among visible fields (${type})`, blockProfile([type]), () => {
    const preview: BlockRenderContext = { ...ctx, previewKitBlock: (node) => node,
      previewField: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered) ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered,
      previewRichText: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered) ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered }
    const view = render(<>{drawForm(type)(formSample(type), preview)}</>)
    expect(view.container.querySelector('[data-preview-field="primary.heading"]')).toBeInTheDocument()
    expect(view.container.querySelector('[data-preview-field="primary.submitLabel"]')).toBeInTheDocument()
    expect(view.container.querySelector('[data-preview-field="primary.nameLabel"]')).toBeNull()
  })

  test(`the form takes its accessible name from the block heading (${type})`, blockProfile([type]), () => {
    render(<>{drawForm(type)(formSample(type), { ...ctx, publicLinksOnly: true, publicPath: "/contact", moduleAvailability: { form: true } })}</>)
    const heading = screen.getByRole("heading")
    expect(screen.getByRole("form")).toHaveAttribute("aria-labelledby", heading.id)
  })

  test(`a public render requires its route and a preview uses an inert path (${type})`, blockProfile([type]), () => {
    const block = formSample(type)
    expect(() => contactFormPresentation(block, { ...ctx, publicLinksOnly: true })).toThrow("publicPath")
    expect(contactFormPresentation(block, ctx).publicPath).toBe("#")
  })
}
