import { cloneElement, isValidElement } from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { ContactForm } from "@/components/blocks/contact-form"
import { BlockList } from "@/components/blocks/block-list"
import { DefaultBlockBodyContent } from "@/components/blocks/_shared/default-block-body"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import type { ContactFormBlock } from "@/convex/lib/blocks/contactForm"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { getContactFormCopy } from "./contact"
import { readFileSync } from "node:fs"
import { contactFormDef } from "@/convex/lib/blocks/contactForm"
import { group, text } from "@/convex/lib/blocks/primitives"
import { validateRendererBindings } from "@/lib/blocks/authoring/renderer-binding-rule"
import { createCoverageFixtures } from "@/lib/blocks/authoring/coverage-fixtures"
import { verifyCoverageFixture } from "@/lib/blocks/authoring/verify-coverage"
import { contactFormPresentation } from "./contact-presentation"
import { ContactFormClient } from "./contact-form-client"
import { submitContactAction } from "@/app/(public)/[locale]/_actions/contact"

vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: vi.fn() }))
const block = (privacyNote?: string): ContactFormBlock => ({ id: "contact-one", type: "contact-form", enabled: true, primary: { heading: "Contact", privacyNote }, items: [] })
const ctx: BlockRenderContext = { locale: "en", defaultLocale: "en", pagePaths: {} }

test("Form-off keeps the block and its contact cards but renders no form", () => {
  const card = { label: "Email", description: "Write any time", value: "bonjour@walker.example" }
  const blocks = [{ ...block(), items: [card] }]
  const outline = resolvePageOutline({ blocks, locale: "en", mode: "section" })
  const publicBlock = (moduleAvailability: Record<string, boolean>) => (
    <BlockList blocks={blocks} outline={outline} ctx={{ ...ctx, publicLinksOnly: true, publicPath: "/contact", moduleAvailability }} />
  )
  const view = render(publicBlock({ form: false }))
  for (const availability of [{ form: false }, {}] as Record<string, boolean>[]) {
    view.rerender(publicBlock(availability))
    expect(screen.getByRole("heading", { name: "Contact" })).toBeInTheDocument()
    expect(screen.getByText("bonjour@walker.example")).toBeInTheDocument()
    expect(view.container.querySelector("form")).toBeNull()
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
    expect(screen.getByRole("status")).not.toHaveAttribute("class")
    expect(view.container.querySelector("input, textarea, button")).toBeNull()
  }
  view.rerender(publicBlock({ form: true }))
  expect(screen.getByText("bonjour@walker.example")).toBeInTheDocument()
  expect(screen.getByRole("form", { name: getContactFormCopy("en").formTitle })).toBeInTheDocument()
})

test.each([
  ["en", undefined], ["fr", undefined],
  ["en", "Write to our team"], ["fr", "Écrivez à notre équipe"],
  ["en", ""], ["fr", ""],
] as const)("the page owns h1 and the form keeps its name (%s, %s)", (locale, formTitle) => {
  const contact = { ...block(), primary: { ...block().primary, formTitle } }
  const pageHeading = locale === "fr" ? "Nous contacter" : "Contact our studio"
  const publicPath = locale === "fr" ? "/fr/contact" : "/contact"
  const name = formTitle || getContactFormCopy(locale).formTitle
  const view = render(<DefaultBlockBodyContent
    content={{ heading: pageHeading, title: "Legacy title", blocks: [contact] }}
    blocks={[contact]}
    ctx={{ ...ctx, locale, publicLinksOnly: true, publicPath, moduleAvailability: { form: true } }}
  />)
  expect(screen.getByRole("heading", { level: 1, name: pageHeading })).toBeInTheDocument()
  expect(view.container.querySelectorAll("h1")).toHaveLength(1)
  expect(screen.getByRole("heading", { level: 2, name: "Contact" })).toHaveAttribute("id", "contact-one-heading")
  const title = screen.getByRole("heading", { level: 3, name })
  expect(screen.getByRole("form", { name })).toHaveAttribute("aria-labelledby", title.id)
  expect(view.container.querySelector<HTMLInputElement>('input[name="sourcePath"]')).toHaveValue(publicPath)
})

test("the form posts to the route's public address; previews without one get an inert one", () => {
  const view = render(<ContactForm block={block()} ctx={{ ...ctx, publicLinksOnly: true, moduleAvailability: { form: true }, publicPath: "/fr/a-propos" }} />)
  expect(view.container.querySelector<HTMLInputElement>('input[name="sourcePath"]')?.value).toBe("/fr/a-propos")
  expect(contactFormPresentation(block(), { ...ctx, isPreview: true }).publicPath).toBe("#")
})

test.each([undefined, ""])("a directly built public context refuses a missing publicPath (%s)", (publicPath) => {
  expect(() => contactFormPresentation(block(), { ...ctx, publicLinksOnly: true, publicPath })).toThrow("publicPath")
})

test.each([
  {},
  { publicLinksOnly: true, isPreview: true },
  { publicLinksOnly: true, previewKitBlock: (rendered) => rendered },
] satisfies Partial<BlockRenderContext>[])("preview contexts without a public address keep # (%j)", (preview) => {
  const presentation = contactFormPresentation(block(), { ...ctx, ...preview })
  expect(presentation.preview).toBe(true)
  expect(presentation.publicPath).toBe("#")
})

test("finite verification proves exact engine provenance and refuses replacement inputs", () => {
  const source = readFileSync("components/blocks/contact-form.tsx", "utf8")
  const verify = (value: string, def = contactFormDef) => validateRendererBindings(value, "contact-form", def, false, "components/blocks/contact-form.tsx")
  expect(verify(source)).toEqual([])
  for (const forged of [
    source.replace('"@/lib/forms/contact-presentation"', '"./look-alike"'),
    source.replace("contactFormPresentation(block, ctx)", "contactFormPresentation(otherBlock, ctx)"),
    source.replace("contactFormPresentation(block, ctx)", "contactFormPresentation(block, otherContext)"),
    source.replace("slots={slots}", "slots={{}}"),
    source.replace(" statusOnly />", " statusOnly={false} />"),
    source.replace(" statusOnly />", " statusOnly={unknownMode} />"),
    source.replace("publicPath={publicPath}", 'publicPath="/wrong"'),
    source.replace("blockKey={blockKey}", 'blockKey="wrong-block"'),
    source.replace("  const headingId", "  const contactFormPresentation = unknownFactory\n  const headingId"),
  ]) expect(verify(forged).length).toBeGreaterThan(0)
  const expanded = { ...contactFormDef, primary: group({ ...contactFormDef.primary.config.fields, newVisibleField: text() }) }
  expect(validateRendererBindings(source, "contact-form", expanded)).toContain("field coverage contact-form: primary.newVisibleField: missing kit binding (text)")
})

test.each(["dropped", "duplicated"])("runtime proof refuses %s engine slots", (kind) => {
  const fixture = createCoverageFixtures("contact-form", contactFormDef).find((entry) => entry.id === "filled")!
  const failures = verifyCoverageFixture(fixture, contactFormDef, (value, context) => {
    const presentation = contactFormPresentation(value as ContactFormBlock, context)
    const { nameLabel, ...others } = presentation.slots
    const slots = kind === "dropped" ? others : { ...others, nameLabel: <>{nameLabel}{nameLabel}</> }
    return <ContactFormClient locale="en" {...presentation} slots={slots} />
  }).join("\n")
  expect(failures).toMatch(kind === "dropped" ? /primary.nameLabel: missing emitted kit host/ : /primary.nameLabel: repeated binding/)
})

describe.each(["en", "fr"])("preview field bindings (%s)", (locale) => {
  test("all visible copy and privacy reach the shared kit interceptors", () => {
    const preview: BlockRenderContext = {
      ...ctx, locale, previewKitBlock: (node) => node,
      previewField: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered)
        ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered,
      previewRichText: ({ fieldPath, rendered }) => isValidElement<Record<string, unknown>>(rendered)
        ? cloneElement(rendered, { "data-preview-field": fieldPath }) : rendered,
    }
    const view = render(<ContactForm block={block('<a href="/privacy">Privacy</a>')} ctx={preview} />)
    for (const key of ["formTitle", "formDescription", "nameLabel", "namePlaceholder", "emailLabel", "emailPlaceholder", "messageLabel", "messagePlaceholder", "submitLabel"]) {
      expect(view.container.querySelector(`[data-preview-field="primary.${key}"]`)).toHaveTextContent(getContactFormCopy(locale)[key as keyof ReturnType<typeof getContactFormCopy>])
    }
    expect(view.container.querySelector('[data-preview-field="primary.heading"]')).toBeInTheDocument()
    expect(view.container.querySelector('[data-preview-field="primary.privacyNote"]')).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy")
  })

  test("empty privacy note renders no privacy field", () => {
    const view = render(<ContactForm block={block()} ctx={{ ...ctx, locale }} />)
    expect(view.container.querySelector('[data-preview-field="primary.privacyNote"]')).toBeNull()
  })
})

// Hydrated submissions use the same Server Action; permalink does not control
// useActionState after hydration. Keep both outcomes and both page languages.
describe.each(["en", "fr"])("interactive stable contact address (%s)", (locale) => {
  test.each(["en", "fr"].flatMap((defaultLocale) => ["success", "error"].map((status) => ({ defaultLocale, status }))))("$defaultLocale default / $status", async ({ defaultLocale, status }) => {
    const action = vi.mocked(submitContactAction)
    action.mockReset()
    const copy = getContactFormCopy(locale)
    action.mockImplementation(async (_state, data) => status === "success" ? { status: "success" } : {
      status: "error", kind: "validation", fields: ["email"], message: copy.formError,
      values: { name: String(data.get("name")), email: String(data.get("email")), message: String(data.get("message")) },
    })
    const presentation = contactFormPresentation(block(), { ...ctx, locale, defaultLocale, publicLinksOnly: true, publicPath: `/${locale}/contact` })
    const view = render(<ContactFormClient blockKey={presentation.blockKey} locale={locale} copy={copy} publicPath={presentation.publicPath} />)
    for (const [name, value] of [["name", "Ada"], ["email", "ada@example.test"], ["message", "Please call me back."]])
      fireEvent.change(view.container.querySelector(`[name="${name}"]`)!, { target: { value } })
    fireEvent.submit(view.container.querySelector("form")!)
    await waitFor(() => expect(action).toHaveBeenCalledOnce())
    expect(action.mock.calls[0][1].get("sourcePath")).toBe(`/${locale}/contact`)
    expect(action.mock.calls[0][1].get("sourceLocale")).toBe(locale)
    if (status === "success") await screen.findByText(copy.successTitle)
    else await screen.findByText(copy.emailError)
  })
})
