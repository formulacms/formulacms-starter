import { render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { ContactForm } from "./contact-form"
import { contactFormDef, type ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import { verifyEmptyLooks } from "@/lib/blocks/authoring/verify-coverage"
import { emptyLookBlock } from "@/lib/blocks/empty-looks"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"

vi.mock("./contact-form-client", () => ({
  ContactFormClient: ({ copy, heading }: { copy: { nameLabel: string }; heading?: React.ReactNode }) => <>{heading}<div data-testid="client">{copy.nameLabel}</div></>,
}))

test.each([["en", "Full name"], ["fr", "Nom complet"]])("block passes fixed %s text and only renders its heading", (locale, name) => {
  const { container } = render(<ContactForm block={createSampleBlock("contact-form")} ctx={{ locale, defaultLocale: locale, pagePaths: {} }} />)
  expect(screen.getByTestId("client")).toHaveTextContent(name)
  expect(container.querySelectorAll("h2")).toHaveLength(1)
  expect(container.querySelectorAll("h3")).toHaveLength(0)
})

// Owner 2026-12-23: the heading may be empty, but a block must print a filled one.
test("both empty looks pass, and a renderer that does not print the filled heading is refused", () => {
  const draw = (block: unknown, ctx: BlockRenderContext) => <ContactForm block={block as ContactFormBlock} ctx={ctx} />
  expect(verifyEmptyLooks("contact-form", contactFormDef, draw)).toEqual([])
  const { container } = render(draw(emptyLookBlock("contact-form", "sparse"),
    { locale: "en", defaultLocale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/contact" }))
  expect(screen.getByTestId("client")).toBeInTheDocument()
  expect(container.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull()
  const withoutHeading = (block: unknown, ctx: BlockRenderContext) => {
    const { primary, ...rest } = block as ContactFormBlock
    return draw({ ...rest, primary: { ...primary, heading: contactFormDef.primary.config.fields.heading.default } }, ctx)
  }
  expect(verifyEmptyLooks("contact-form", contactFormDef, withoutHeading)).toEqual([
    "empty look contact-form/assistant: primary.heading: required field host missing in the editor preview",
  ])
})
