import { render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { ContactForm } from "./contact-form"
import { createSampleBlock } from "@/lib/blocks/sample"

vi.mock("./contact-form-client", () => ({
  ContactFormClient: ({ copy, statusOnly, heading }: { copy: { nameLabel: string }; statusOnly?: boolean; heading?: React.ReactNode }) => <>{heading}<div data-testid="client" data-status-only={statusOnly}>{copy.nameLabel}</div></>,
}))

test.each([["en", "Full name"], ["fr", "Nom complet"]])("block passes fixed %s text and only renders its heading", (locale, name) => {
  const { container } = render(<ContactForm block={createSampleBlock("contact-form")} ctx={{ locale, defaultLocale: locale, pagePaths: {} }} />)
  expect(screen.getByTestId("client")).toHaveTextContent(name)
  expect(container.querySelectorAll("h2")).toHaveLength(1)
  expect(container.querySelectorAll("h3")).toHaveLength(0)
})

test("Form off keeps only the status-only receiver", () => {
  const { container } = render(<ContactForm block={createSampleBlock("contact-form")} ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, publicLinksOnly: true, publicPath: "/contact", moduleAvailability: { form: false } }} />)
  expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  expect(container.querySelector("section")).toBeNull()
  expect(screen.getByTestId("client")).toHaveAttribute("data-status-only", "true")
})
