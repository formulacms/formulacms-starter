import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { ContactForm } from "./contact-form"
import {
  contactFormDef,
  type ContactFormBlock,
} from "@/convex/lib/blocks/contactForm"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { createSampleBlock } from "@/lib/blocks/sample"

// The client subcomponent owns form behavior and is covered by
// `contact-form-client.test.tsx`. Here we only care which copy reaches it.
vi.mock("./contact-form-client", () => ({
  ContactFormClient: ({ copy, statusOnly = false }: { copy: Record<string, string>; statusOnly?: boolean }) => (
    <div data-testid="copy" data-status-only={statusOnly}>{JSON.stringify(copy)}</div>
  ),
}))

function renderCopy(
  primary: Partial<ContactFormBlock["primary"]>,
  locale = "en"
): Record<string, string> {
  // Some tests render twice to compare defaults against authored copy.
  cleanup()
  const block = {
    id: "s1",
    type: "contact-form",
    enabled: true,
    primary: { heading: "Contact us", ...primary },
    items: [],
  } as unknown as ContactFormBlock

  render(<ContactForm block={block} ctx={{ locale } as BlockRenderContext} />)
  return JSON.parse(screen.getByTestId("copy").textContent!)
}

describe("ContactForm copy merge", () => {
  test("authored copy overrides the locale default, per key", () => {
    const copy = renderCopy({
      nameError: "We need your name.",
      submitLabel: "Get in touch",
    })

    expect(copy.nameError).toBe("We need your name.")
    expect(copy.submitLabel).toBe("Get in touch")
    // Untouched keys still fall back.
    expect(copy.emailError).toBe("Enter a valid email address.")
  })

  test("blank authored copy falls back instead of rendering an empty string", () => {
    const copy = renderCopy({ formTitle: "", nameLabel: "" })

    expect(copy.formTitle).toBe("Send us a message")
    expect(copy.nameLabel).toBe("Name")
  })

  test("every string the visitor can read is an editable descriptor field", () => {
    // ADR-0040 gap fix: validation-error and in-flight strings used to exist
    // only in the renderer constant, so a site on a locale other than en/fr
    // showed English that no editor could reach. Every copy key must be an
    // editable field on the block descriptor — checked against the descriptor
    // itself, not just against what the merge happens to read.
    const descriptorFields = Object.keys(
      contactFormDef.primary.validator.fields
    )

    expect(descriptorFields).toEqual(
      expect.arrayContaining(Object.keys(renderCopy({})))
    )
  })

  test("authored values reach the client for every copy key", () => {
    const authored = Object.fromEntries(
      Object.keys(renderCopy({})).map((key) => [key, `authored-${key}`])
    )

    expect(renderCopy(authored)).toEqual(authored)
  })

  test("falls back to French defaults on a French page", () => {
    expect(renderCopy({}, "fr").nameError).toBe("Saisissez votre nom.")
  })
})

test("preserves h2 section and h3 children without outline for contact-form", () => {
  render(
    <ContactForm
      block={createSampleBlock("contact-form")}
      ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
    />
  )
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1)
  expect(screen.getAllByRole("heading", { level: 3 }).length).toBeGreaterThan(0)
})

// The public receiver belongs to the page even when its optional form is off;
// previews do not receive public posts.
test.each([false, true])("Form-off mounts only the public receiver (preview %s)", (preview) => {
  render(<ContactForm block={createSampleBlock("contact-form")} ctx={{ locale: "en", defaultLocale: "en",
    pagePaths: {}, publicPath: "/en/contact", publicLinksOnly: !preview, isPreview: preview,
    moduleAvailability: { form: false } }} />)
  if (preview) expect(screen.queryByTestId("copy")).not.toBeInTheDocument()
  else expect(screen.getByTestId("copy")).toHaveAttribute("data-status-only", "true")
})
