import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error"
import { ContactFormClient } from "./contact-form-client"
import { getPublicMessages } from "@/lib/i18n/public-messages"
import { CONTACT_EDITABLE_DEFAULTS } from "@/lib/forms/contact"

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }))
vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: submit }))
beforeEach(() => { submit.mockReset(); submit.mockResolvedValue({ status: "success" }) })

test.each(["en", "fr"] as const)("%s form is one column with fixed labels and linked summary", async (locale) => {
  const copy = { ...getPublicMessages(locale).contactForm, ...CONTACT_EDITABLE_DEFAULTS[locale] }
  const { container } = render(<ContactFormClient locale={locale} copy={copy} thankYouMessage={copy.thankYouMessage} publicPath="/contact" blockKey="one" />)
  const form = screen.getByRole("form", { name: copy.formTitle })
  expect(form).toHaveAttribute("novalidate")
  expect(container.querySelector(".grid-cols-1")).toBeInTheDocument()
  expect(container.querySelector('[class*="grid-cols-2"]')).toBeNull()
  expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  expect(screen.getByLabelText(`${copy.nameLabel} (${copy.required})`)).toHaveAttribute("autocomplete", "name")
  expect(screen.getByLabelText(`${copy.emailLabel} (${copy.required})`)).toHaveAttribute("autocomplete", "email")
  expect(screen.getByLabelText(`${copy.messageLabel} (${copy.required})`)).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: copy.submitLabel }))
  const first = screen.getByLabelText(`${copy.nameLabel} (${copy.required})`)
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus())
  expect(first).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByText(copy.nameError)).toHaveAttribute("id", first.getAttribute("aria-describedby"))
  const links = within(screen.getByRole("status")).getAllByRole("link")
  expect(links).toHaveLength(3)
  for (const link of links) {
    const href = link.getAttribute("href")
    expect(href?.startsWith("#")).toBe(true)
    expect(document.getElementById(href!.slice(1))).toBeInTheDocument()
  }
  expect(submit).not.toHaveBeenCalled()
})

test("success keeps the heading above the focused authored thank-you message", async () => {
  const copy = { ...getPublicMessages("en").contactForm, submitLabel: "Send" }
  render(<ContactFormClient locale="en" copy={copy} thankYouMessage="Thanks, visitor" heading={<h2>Contact</h2>} publicPath="/contact" blockKey="one" />)
  for (const [label, value] of [[copy.nameLabel, "Ada"], [copy.emailLabel, "ada@example.test"], [copy.messageLabel, "Please contact me soon."]]) {
    fireEvent.change(screen.getByLabelText(`${label} (${copy.required})`), { target: { value } })
  }
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  const message = await screen.findByText("Thanks, visitor")
  await waitFor(() => expect(message).toHaveFocus())
  expect(screen.getByRole("status")).toHaveTextContent("Thanks, visitor")
  expect(screen.queryByRole("form")).not.toBeInTheDocument()
  const heading = screen.getByRole("heading", { name: "Contact" })
  expect(heading).toBeInTheDocument()
  expect(heading.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})


test("network refusal preserves the entered values and permits a retry", async () => {
  const copy = { ...getPublicMessages("en").contactForm, submitLabel: "Send" }
  submit.mockResolvedValueOnce({ status: "error", kind: "network", message: "hidden", values: { name: "Ada", email: "ada@example.test", message: "Please contact me soon." } })
  render(<ContactFormClient locale="en" copy={copy} thankYouMessage="Thank you" publicPath="/contact" blockKey="one" />)
  for (const [label, value] of [[copy.nameLabel, "Ada"], [copy.emailLabel, "ada@example.test"], [copy.messageLabel, "Please contact me soon."]])
    fireEvent.change(screen.getByLabelText(`${label} (${copy.required})`), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  expect(await screen.findByText(copy.networkError)).toBeInTheDocument()
  expect(screen.queryByText("hidden")).not.toBeInTheDocument()
  expect(screen.getByLabelText(`${copy.nameLabel} (${copy.required})`)).toHaveValue("Ada")
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  expect(await screen.findByText("Thank you")).toBeInTheDocument()
  expect(submit).toHaveBeenCalledTimes(2)
})


test.each([
  { fault: "the page is older than the site online", error: new UnrecognizedActionError("Server Action was not found"), locale: "en", sentence: "Your message could not be sent. Check your connection and try again. If that does not help, copy your message and reload the page." },
  { fault: "there is no connection", error: new TypeError("Failed to fetch"), locale: "fr", sentence: "Votre message n’a pas pu être envoyé. Vérifiez votre connexion et réessayez. Si cela ne suffit pas, copiez votre message et rechargez la page." },
])("the form and the text stay when $fault ($locale)", async ({ error, locale, sentence }) => {
  const copy = { ...getPublicMessages(locale).contactForm, submitLabel: "Send" }
  submit.mockRejectedValueOnce(error)
  render(<ContactFormClient locale={locale} copy={copy} thankYouMessage="Thank you" publicPath="/contact" blockKey="one" />)
  const values = [[copy.nameLabel, "Ada"], [copy.emailLabel, "ada@example.test"], [copy.messageLabel, "Please contact me soon."]]
  for (const [label, value] of values) fireEvent.change(screen.getByLabelText(`${label} (${copy.required})`), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  expect(await screen.findByText(sentence)).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus())
  for (const [label, value] of values) expect(screen.getByLabelText(`${label} (${copy.required})`)).toHaveValue(value)
})

test("server validation focuses the linked error summary", async () => {
  const copy = { ...getPublicMessages("en").contactForm, submitLabel: "Send" }
  const values = { name: "Ada", email: "ada@example.test", message: "Please contact me soon." }
  submit.mockResolvedValueOnce({ status: "error", kind: "validation", fields: ["email"], message: "hidden", values })
  render(<ContactFormClient locale="en" copy={copy} thankYouMessage="Thank you" publicPath="/contact" blockKey="one" />)
  for (const [label, value] of [[copy.nameLabel, values.name], [copy.emailLabel, values.email], [copy.messageLabel, values.message]])
    fireEvent.change(screen.getByLabelText(`${label} (${copy.required})`), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus())
  const email = screen.getByLabelText(`${copy.emailLabel} (${copy.required})`)
  expect(email).toHaveAttribute("aria-invalid", "true")
  expect(within(screen.getByRole("status")).getByRole("link", { name: copy.emailLabel })).toHaveAttribute("href", `#${email.id}`)
})
