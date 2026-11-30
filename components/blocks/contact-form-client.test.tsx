import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { ContactFormClient, type ContactFormCopy } from "./contact-form-client"
import type { ContactFormState } from "@/app/(public)/[locale]/_actions/contact"
import { getContactFormCopy, contactRefusalText, type ContactRefusal } from "@/lib/forms/contact"

const { submitContactAction } = vi.hoisted(() => ({
  submitContactAction: vi.fn(),
}))

vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({
  submitContactAction,
}))

const copy: ContactFormCopy = {
  unavailableError: "The form is not available right now.",
  throttledError: "Too many messages. Try again in {minutes} minutes.",
  networkError: "Your message could not be sent. Check your connection and try again.",
  successTitle: "Thanks",
  successDescription: "We received it.",
  formTitle: "Send us a message",
  formDescription: "We will reply shortly.",
  nameLabel: "Name",
  namePlaceholder: "Your name",
  nameError: "Enter your name.",
  emailLabel: "Email",
  emailPlaceholder: "you@example.com",
  emailError: "Enter a valid email address.",
  messageLabel: "Message",
  messagePlaceholder: "How can we help?",
  messageError: "Enter a message of at least 10 characters.",
  formError: "Please check the form and try again.",
  submitLabel: "Send message",
  submittingLabel: "Sending...",
}

describe("ContactFormClient", () => {
  beforeEach(() => {
    submitContactAction.mockReset()
    submitContactAction.mockResolvedValue({ status: "success" })
  })

  test("blocks invalid input before the Server Action and identifies each field", async () => {
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale="en" copy={copy} />)

    fireEvent.change(screen.getByLabelText("Email (required)"), {
      target: { value: "ada@exam_ple.com" },
    })
    fireEvent.change(screen.getByLabelText("Message (required)"), {
      target: { value: "short" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))

    expect(await screen.findByText("Enter your name.")).toBeInTheDocument()
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument()
    expect(
      screen.getByText("Enter a message of at least 10 characters.")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Name (required)")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(submitContactAction).not.toHaveBeenCalled()
    expect(screen.getByRole("status")).toHaveTextContent("3 errors.")
    expect(screen.getByLabelText("Name (required)")).toHaveFocus()
  })

  test("submits schema-valid data through the Server Action", async () => {
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale="en" copy={copy} />)

    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "Ada Lovelace" },
    })
    fireEvent.change(screen.getByLabelText("Email (required)"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Message (required)"), {
      target: { value: "Please tell me more about formulacms." },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))

    await waitFor(() => expect(submitContactAction).toHaveBeenCalledOnce())
    const formData = submitContactAction.mock.calls[0]?.[1] as FormData
    expect(Object.fromEntries(formData.entries())).toMatchObject({
      name: "Ada Lovelace",
      email: "ada@example.com",
      message: "Please tell me more about formulacms.",
      sourcePath: "/contact",
      sourceLocale: "en",
    })
  })

  test("shows pending state, sends native values for server normalization, and renders returned success", async () => {
    const response = Promise.withResolvers<ContactFormState>()
    submitContactAction.mockReturnValueOnce(response.promise)
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale="en" copy={copy} />)

    try {
      fireEvent.change(screen.getByLabelText("Name (required)"), {
        target: { value: "  Ada Lovelace  " },
      })
      fireEvent.change(screen.getByLabelText("Email (required)"), {
        target: { value: "  ADA@EXAMPLE.COM  " },
      })
      fireEvent.change(screen.getByLabelText("Message (required)"), {
        target: { value: "  Please tell me more about formulacms.  " },
      })
      fireEvent.click(screen.getByRole("button", { name: copy.submitLabel }))

      const pendingButton = await screen.findByRole("button", {
        name: copy.submittingLabel,
      })
      expect(pendingButton).toBeDisabled()
      expect(pendingButton).toHaveAttribute("aria-busy", "true")
      expect(screen.getByRole("status")).toBeEmptyDOMElement()
      expect(submitContactAction).toHaveBeenCalledOnce()
      expect(submitContactAction.mock.calls[0]?.[0]).toEqual({ status: "idle" })
      const formData = submitContactAction.mock.calls[0]?.[1] as FormData
      expect(Object.fromEntries(formData.entries())).toEqual({
        form: "contact",
        name: "  Ada Lovelace  ",
        email: "ADA@EXAMPLE.COM",
        message: "  Please tell me more about formulacms.  ",
        x_f7k2: "",
        sourcePath: "/contact",
        sourceLocale: "en",
      })
    } finally {
      // Settle the action even if a pending-state assertion fails.
      await act(async () => {
        response.resolve({ status: "success" })
        await response.promise
      })
    }

    const status = await screen.findByRole("status")
    expect(status).toHaveTextContent(copy.successTitle)
    expect(status).toHaveTextContent(copy.successDescription)
    expect(screen.queryByLabelText(`${copy.nameLabel} (required)`)).not.toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  test("retains input after a returned error and allows a retry ending in success", async () => {
    const returnedError: ContactFormState = {
      status: "error",
      kind: "network",
      values: { name: "Ada Lovelace", email: "ADA@EXAMPLE.COM", message: "Please tell me more about formulacms." },
      message: "Synthetic backend detail that must not reach the visitor.",
    }
    submitContactAction.mockResolvedValueOnce(returnedError)
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale="en" copy={copy} />)

    fireEvent.change(screen.getByLabelText("Name (required)"), {
      target: { value: "Ada Lovelace" },
    })
    fireEvent.change(screen.getByLabelText("Email (required)"), {
      target: { value: "ADA@EXAMPLE.COM" },
    })
    fireEvent.change(screen.getByLabelText("Message (required)"), {
      target: { value: "Please tell me more about formulacms." },
    })
    fireEvent.click(screen.getByRole("button", { name: copy.submitLabel }))

    expect(await screen.findByText(copy.networkError)).toHaveTextContent(copy.networkError)
    expect(screen.queryByText(returnedError.message)).not.toBeInTheDocument()
    expect(screen.getByLabelText("Name (required)")).toHaveValue("Ada Lovelace")
    expect(screen.getByLabelText("Email (required)")).toHaveValue("ADA@EXAMPLE.COM")
    expect(screen.getByLabelText("Message (required)")).toHaveValue(
      "Please tell me more about formulacms."
    )
    const retryButton = screen.getByRole("button", { name: copy.submitLabel })
    expect(retryButton).toBeEnabled()
    expect(retryButton).toHaveAttribute("aria-busy", "false")
    expect(submitContactAction).toHaveBeenCalledOnce()

    fireEvent.click(retryButton)

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(copy.successTitle))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(submitContactAction).toHaveBeenCalledTimes(2)
    expect(submitContactAction.mock.calls[1]?.[0]).toEqual(returnedError)
    const firstData = submitContactAction.mock.calls[0]?.[1] as FormData
    const retryData = submitContactAction.mock.calls[1]?.[1] as FormData
    expect(Object.fromEntries(retryData.entries())).toEqual(
      Object.fromEntries(firstData.entries())
    )
  })
})

describe.each(["en", "fr"])("contact accessibility and preview (%s)", (locale) => {
  const localized = getContactFormCopy(locale)
  test("names the form, states requirements before input, mounts status, and focuses success", async () => {
    submitContactAction.mockResolvedValue({ status: "success" })
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={localized} />)
    const status = screen.getByRole("status")
    expect(status).toBeEmptyDOMElement()
    const form = screen.getByRole("form", { name: localized.formTitle })
    expect(form).toHaveAttribute("aria-labelledby")
    expect(form).toHaveAttribute("novalidate")
    expect(screen.getByLabelText(`${localized.nameLabel} (${locale === "fr" ? "obligatoire" : "required"})`)).toHaveAttribute("autocomplete", "name")
    expect(screen.getByLabelText(`${localized.emailLabel} (${locale === "fr" ? "obligatoire" : "required"})`)).toHaveAttribute("autocomplete", "email")
    for (const [label, value] of [[localized.nameLabel, "Ada"], [localized.emailLabel, "ada@example.test"], [localized.messageLabel, "Please send more details."]]) {
      const input = screen.getByLabelText(`${label} (${locale === "fr" ? "obligatoire" : "required"})`)
      expect(input).toHaveAttribute("required")
      fireEvent.change(input, { target: { value } })
    }
    fireEvent.submit(form)
    const heading = await screen.findByRole("heading", { name: localized.successTitle })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByRole("status")).toBe(status)
  })

  test.each<ContactRefusal>([{ kind: "validation" }, { kind: "unavailable" }, { kind: "network" }, { kind: "throttled", retryAfter: 120_001 }])("announces and focuses $kind refusal, preserving text", async (refusal) => {
    submitContactAction.mockResolvedValueOnce({ status: "error", ...refusal, values: { name: "Ada", email: "ada@example.test", message: "Please send more details." }, message: "untrusted detail" })
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={localized} />)
    fireEvent.change(screen.getByLabelText(`${localized.nameLabel} (${locale === "fr" ? "obligatoire" : "required"})`), { target: { value: "Ada" } })
    fireEvent.change(screen.getByLabelText(`${localized.emailLabel} (${locale === "fr" ? "obligatoire" : "required"})`), { target: { value: "ada@example.test" } })
    fireEvent.change(screen.getByLabelText(`${localized.messageLabel} (${locale === "fr" ? "obligatoire" : "required"})`), { target: { value: "Please send more details." } })
    fireEvent.click(screen.getByRole("button", { name: localized.submitLabel }))
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(contactRefusalText(refusal, localized)))
    await waitFor(() => expect(screen.getByRole("status")).toHaveFocus())
    expect(screen.getByLabelText(`${localized.messageLabel} (${locale === "fr" ? "obligatoire" : "required"})`)).toHaveValue("Please send more details.")
    expect(screen.queryByText("untrusted detail")).not.toBeInTheDocument()
  })

  test("says required once, in the label, and describes only the message length", () => {
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={localized} />)
    const required = locale === "fr" ? "obligatoire" : "required"
    for (const label of [localized.nameLabel, localized.emailLabel, localized.messageLabel]) {
      expect(screen.getByLabelText(`${label} (${required})`)).not.toHaveAccessibleDescription(new RegExp(required))
    }
    expect(screen.getAllByText(new RegExp(required))).toHaveLength(3)
    expect(screen.getByLabelText(`${localized.messageLabel} (${required})`))
      .toHaveAccessibleDescription(locale === "fr" ? "au moins 10 caractères" : "at least 10 characters")
  })

  test("names the form by its own title, falling back to the block heading", () => {
    const view = render(<><h2 id="block-heading">Write to Walker Studio</h2>
      <ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={localized} labelledBy="block-heading" /></>)
    expect(screen.getByRole("form", { name: localized.formTitle })).toBeInTheDocument()
    view.unmount()
    render(<><h2 id="block-heading">Write to Walker Studio</h2>
      <ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={{ ...localized, formTitle: " " }} labelledBy="block-heading" /></>)
    expect(screen.getByRole("form", { name: "Write to Walker Studio" })).toBeInTheDocument()
  })

  test("preview prevents click and implicit Enter submission from every field", () => {
    submitContactAction.mockClear()
    render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={localized} preview />)
    fireEvent.click(screen.getByRole("button", { name: localized.submitLabel }))
    for (const input of screen.getAllByRole("textbox")) {
      fireEvent.keyDown(input, { key: "Enter", code: "Enter" })
      const submit = new Event("submit", { bubbles: true, cancelable: true })
      fireEvent(screen.getByRole("form"), submit)
      expect(submit.defaultPrevented).toBe(true)
    }
    expect(submitContactAction).not.toHaveBeenCalled()
  })
})

// Native constraint checks use the localized engine map, never browser bubbles.
test.each(["en", "fr"] as const)("native validation counts, describes and focuses errors (%s)", (locale) => {
  submitContactAction.mockClear()
  const copy = getContactFormCopy(locale)
  render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={copy} />)
  const fields = screen.getAllByRole("textbox")
  const focusedValidity: Array<string | null> = []
  fields[0]!.addEventListener("focus", () => focusedValidity.push(fields[0]!.getAttribute("aria-invalid")))
  fireEvent.click(screen.getByRole("button", { name: copy.submitLabel }))
  expect(screen.getByRole("status")).toHaveTextContent(locale === "fr" ? "3 erreurs." : "3 errors.")
  expect(fields[0]).toHaveFocus()
  expect(focusedValidity).toEqual(["true"])
  for (const field of fields) {
    expect(field).toHaveAttribute("aria-invalid", "true")
    const described = field.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" ")
    expect(described).toContain(copy[`${field.getAttribute("name") as "name" | "email" | "message"}Error`])
  }
  expect(submitContactAction).not.toHaveBeenCalled()
})

// No-JavaScript POST or input the browser accepts but Zod refuses: the server names the field.
test.each(["en", "fr"] as const)("marks, describes and focuses the fields the server refused (%s)", async (locale) => {
  const copy = getContactFormCopy(locale)
  const required = locale === "fr" ? "obligatoire" : "required"
  const values = { name: "Ada", email: "a@b", message: "Please send more details." }
  submitContactAction.mockReset()
  submitContactAction.mockResolvedValueOnce({ status: "error", kind: "validation", fields: ["email"], values, message: "untrusted detail" })
  render(<ContactFormClient blockKey="contact-one" publicPath="/contact" locale={locale} copy={copy} />)
  for (const key of ["name", "email", "message"] as const) {
    fireEvent.change(screen.getByLabelText(`${copy[`${key}Label`]} (${required})`), { target: { value: values[key] } })
  }
  fireEvent.click(screen.getByRole("button", { name: copy.submitLabel }))
  const email = screen.getByLabelText(`${copy.emailLabel} (${required})`)
  await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"))
  expect(email).toHaveAccessibleDescription(copy.emailError)
  await waitFor(() => expect(email).toHaveFocus())
  expect(screen.getByLabelText(`${copy.nameLabel} (${required})`)).toHaveAttribute("aria-invalid", "false")
  expect(screen.getByRole("status")).toHaveTextContent(copy.formError)
  expect(screen.queryByText("untrusted detail")).not.toBeInTheDocument()
  expect(submitContactAction).toHaveBeenCalledOnce()
})

test.each(["en", "fr"])("status-only mode retains and focuses the refusal without controls (%s)", async (locale) => {
  const localized = getContactFormCopy(locale)
  submitContactAction.mockResolvedValueOnce({ status: "error", kind: "unavailable", values: { name: "Ada", email: "ada@example.test", message: "Please send more details." } })
  const view = render(<ContactFormClient blockKey="contact-one" publicPath={`/${locale}/contact`} locale={locale} copy={localized} />)
  const required = locale === "fr" ? "obligatoire" : "required"
  for (const [label, value] of [[localized.nameLabel, "Ada"], [localized.emailLabel, "ada@example.test"], [localized.messageLabel, "Please send more details."]]) {
    fireEvent.change(screen.getByLabelText(`${label} (${required})`), { target: { value } })
  }
  fireEvent.click(screen.getByRole("button", { name: localized.submitLabel }))
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(localized.unavailableError))
  view.rerender(<ContactFormClient blockKey="contact-one" publicPath={`/${locale}/contact`} locale={locale} copy={localized} statusOnly />)
  expect(screen.getByRole("status")).toHaveTextContent(localized.unavailableError)
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus())
  expect(view.container.querySelector("form, input, textarea, button")).toBeNull()
  expect(view.container.children).toHaveLength(1)
})
