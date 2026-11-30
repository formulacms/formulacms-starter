import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { EmailSettings } from "./email-settings"

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  save: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  check: vi.fn(),
  sendTest: vi.fn(),
  setNotificationEmail: vi.fn(),
  toast: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "email:saveEmailProviderConfiguration") return mocks.save
    if (name === "email:selectEmailProvider") return mocks.enable
    if (name === "email:deselectEmailProvider") return mocks.disable
    if (name === "cms/owner:setNotificationEmail") {
      return mocks.setNotificationEmail
    }
    throw new Error(`Unexpected email settings mutation: ${name}`)
  },
  useAction: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    if (name === "email:checkEmailProviderConfiguration") return mocks.check
    if (name === "email:sendTestEmail") return mocks.sendTest
    throw new Error(`Unexpected email settings action: ${name}`)
  },
}))

vi.mock("sonner", () => ({
  toast: Object.assign(mocks.toast, {
    success: mocks.success,
    error: mocks.error,
  }),
}))

const owner = {
  ownerId: "owner-row",
  authId: "owner-auth",
  email: null,
  role: "admin" as const,
}

// The server's catalogue (convex/lib/email/providerMetadata.ts): SMTP, Resend
// and the unregistered documentation entry.
const catalogue = [
  {
    id: "smtp",
    label: "SMTP",
    description: "Send email through your own mail server with SMTP.",
    registered: true,
    moduleEnabled: true,
    bundled: true,
    documentationUrl: "https://nodemailer.com/smtp",
    environment: [
      { name: "EMAIL_SMTP_HOST", required: true, present: true },
      { name: "EMAIL_SMTP_PORT", required: false, present: true },
      { name: "EMAIL_SMTP_USER", required: true, present: true },
      { name: "EMAIL_SMTP_PASSWORD", required: true, present: true },
    ],
    readiness: "ready",
  },
  {
    id: "resend",
    label: "Resend",
    description: "Transactional email delivery through Resend.",
    registered: true,
    moduleEnabled: true,
    bundled: true,
    documentationUrl: "https://resend.com/docs",
    environment: [{ name: "RESEND_API_KEY", required: true, present: true }],
    readiness: "ready",
  },
  {
    id: "custom",
    label: "Custom provider",
    description:
      "Register a reviewed provider implementation in this application build.",
    registered: false,
    moduleEnabled: false,
    bundled: false,
    documentationUrl:
      "https://github.com/formulacms/formulacms-starter/blob/main/docs/starter/operations.md#register-another-email-provider",
  },
]

function emailSettings(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    catalogue,
    preselectedProviderId: "smtp",
    enabledProviderId: null,
    activeProviderId: null,
    readiness: "fallback",
    configurationVersion: 0,
    testRequired: false,
    ...overrides,
  }
}

const sender = { address: "sender@example.com", name: "My Site" }
const smtpEnabled = {
  enabledProviderId: "smtp",
  readiness: "ready",
  sender,
  configurationVersion: 2,
}
const smtpActive = { ...smtpEnabled, activeProviderId: "smtp" }

const SMTP_NAMES = [
  "EMAIL_SMTP_HOST",
  "EMAIL_SMTP_USER",
  "EMAIL_SMTP_PASSWORD",
  "EMAIL_SMTP_PORT",
]

function checked(
  readiness: "ready" | "needs_setup",
  present: Record<string, boolean>
) {
  return {
    providerId: "smtp",
    readiness,
    environment: SMTP_NAMES.map((name) => ({
      name,
      required: name !== "EMAIL_SMTP_PORT",
      present: present[name] ?? false,
    })),
  }
}

const allSmtpSet = {
  EMAIL_SMTP_HOST: true,
  EMAIL_SMTP_USER: true,
  EMAIL_SMTP_PASSWORD: true,
}

let ownerState: typeof owner | null | undefined
let settingsState: Record<string, unknown> | undefined
let notificationEmailState: string | null | undefined

function emailSettingsTree(locale: "en" | "fr" = "en") {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <ConfirmProvider>
        <EmailSettings />
      </ConfirmProvider>
    </NextIntlClientProvider>
  )
}

function renderEmailSettings(locale: "en" | "fr" = "en") {
  return render(emailSettingsTree(locale))
}

const list = () => screen.getByRole("region", { name: "Email providers" })
const panel = (name = "SMTP") => screen.getByRole("region", { name })
const listRow = (id: string) =>
  document.querySelector(`[data-provider="${id}"]`) as HTMLElement
const checkButton = () =>
  screen.getByRole("button", { name: "Check configuration" })
const testButton = () => screen.getByRole("button", { name: "Send test email" })

async function check(result: ReturnType<typeof checked>) {
  mocks.check.mockResolvedValueOnce(result)
  fireEvent.click(checkButton())
  await waitFor(() => expect(mocks.check).toHaveBeenCalled())
}

beforeEach(() => {
  vi.clearAllMocks()
  ownerState = owner
  settingsState = emailSettings()
  notificationEmailState = "owner@example.com"
  mocks.useQuery.mockImplementation((reference, args) => {
    const name = getFunctionName(reference)
    if (name === "cms/owner:getOwnerSession") return ownerState
    if (name === "cms/owner:getNotificationEmail") {
      return args === "skip" ? undefined : notificationEmailState
    }
    if (name === "email:getEmailProviderSettings") {
      return args === "skip" ? undefined : settingsState
    }
    throw new Error(`Unexpected email settings query: ${name}`)
  })
  const stateResult = {
    enabledProviderId: "smtp",
    configurationVersion: 1,
    status: "inactive",
  }
  mocks.save.mockResolvedValue(stateResult)
  mocks.enable.mockResolvedValue(stateResult)
  mocks.disable.mockResolvedValue({
    enabledProviderId: null,
    configurationVersion: 3,
    status: "disabled",
  })
  mocks.check.mockResolvedValue(checked("ready", allSmtpSet))
  mocks.setNotificationEmail.mockResolvedValue({ status: "saved" })
  mocks.sendTest.mockResolvedValue({
    status: "queued",
    configurationVersion: 2,
  })
})

describe("EmailSettings first visit (step 1)", () => {
  test("opens SMTP with both providers disabled and inactive", () => {
    renderEmailSettings()

    expect(
      screen.getByRole("heading", { name: "No delivery provider active" })
    ).toBeInTheDocument()
    expect(list().querySelectorAll("[data-provider]")).toHaveLength(3)
    for (const id of ["smtp", "resend"]) {
      const row = within(listRow(id))
      expect(row.getByRole("radio", { name: `Send with ${id === "smtp" ? "SMTP" : "Resend"}` })).not.toBeChecked()
      expect(row.getByText(`Send with ${id === "smtp" ? "SMTP" : "Resend"}`)).toBeInTheDocument()
    }
    const more = within(listRow("custom"))
    expect(more.getByText("More providers")).toBeInTheDocument()
    expect(
      more.getByText("Add another provider with a small code change.")
    ).toBeInTheDocument()
    expect(more.queryByRole("radio")).not.toBeInTheDocument()
    expect(more.queryByText("Inactive")).not.toBeInTheDocument()
    expect(screen.queryByText("Default")).not.toBeInTheDocument()
    expect(screen.queryByText("Included")).not.toBeInTheDocument()

    const detail = within(panel())
    expect(detail.queryByRole("radio")).not.toBeInTheDocument()
    expect(
      within(listRow("smtp")).getByText(
        "Send through any mail server: a Gmail account, your own host or a mail service."
      )
    ).toBeInTheDocument()
    expect(detail.getByTestId("provider-state-line")).toHaveTextContent(
      "SMTP is not selected. Select it above to send your site’s email."
    )
    expect(detail.getByText("Not verified")).toBeInTheDocument()
    expect(
      Array.from(
        detail.getByTestId("setting-names").querySelectorAll("code")
      ).map((node) => node.textContent)
    ).toEqual(SMTP_NAMES)
    expect(detail.getByText("optional, 465 by default")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Activate|Turn off/ })
    ).not.toBeInTheDocument()
  })

  test("greys out the whole Server setup card while the provider is disabled (step 13)", () => {
    renderEmailSettings()
    const detail = within(panel())

    expect(checkButton()).toBeDisabled()
    const howTo = detail.getByTestId("how-to-set")
    expect(howTo.tagName).toBe("SPAN")
    expect(howTo).toHaveTextContent("How to set them")
    expect(howTo).toHaveClass("text-muted-foreground")
    expect(detail.queryByRole("link", { name: "How to set them" })).toBeNull()
    for (const node of detail
      .getByTestId("setting-names")
      .querySelectorAll("code")) {
      expect(node).toHaveClass("text-muted-foreground")
    }
    expect(detail.getByText("Not verified")).toHaveClass(
      "text-muted-foreground"
    )
    expect(testButton()).toBeDisabled()
  })
})

describe("EmailSettings sender (steps 2 and 9)", () => {
  test("saves only the sender, with no confirmation and no enable", async () => {
    renderEmailSettings()

    fireEvent.change(screen.getByLabelText("From address"), {
      target: { value: "hello@example.com" },
    })
    fireEvent.change(screen.getByLabelText("From name"), {
      target: { value: "My Site" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save configuration" }))

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        senderAddress: "hello@example.com",
        senderName: "My Site",
      })
    )
    expect(mocks.success).toHaveBeenCalledWith("Email configuration saved")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(mocks.enable).not.toHaveBeenCalled()
    expect(testButton()).toBeDisabled()
  })

  test("reports a sender the server refused", async () => {
    mocks.save.mockRejectedValueOnce(
      new Error("CMS_EMAIL_PROVIDER_CONFIGURATION_INVALID")
    )
    renderEmailSettings()

    fireEvent.change(screen.getByLabelText("From address"), {
      target: { value: "not-an-address" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save configuration" }))

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "Email configuration was not saved. Check the sender details and try again."
      )
    )
  })
})

describe("EmailSettings enable control (steps 3, 10, 12, 13)", () => {
  test("enables a provider at once when nothing is enabled", async () => {
    renderEmailSettings()

    fireEvent.click(within(listRow("resend")).getByRole("radio"))

    await waitFor(() =>
      expect(mocks.enable).toHaveBeenCalledWith({ providerId: "resend" })
    )
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    // A click on the list control also opens that provider.
    expect(panel("Resend")).toBeInTheDocument()
  })

  test("shows an enabled provider as orange Inactive with a working Server setup card", () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()

    const row = within(listRow("smtp"))
    expect(row.getByRole("radio")).toBeChecked()
    expect(row.getByText("Send with SMTP")).toBeInTheDocument()
    expect(row.queryByText("Test passed")).not.toBeInTheDocument()
    const detail = within(panel())
    expect(detail.getByRole("button", {name: "Stop using this service"})).toBeEnabled()
    expect(detail.getByTestId("provider-state-line")).toHaveTextContent(
      "SMTP is selected. Press Check configuration first."
    )
    expect(detail.getByTestId("provider-state-line")).toHaveClass(
      "text-warning"
    )
    expect(
      screen.getByRole("heading", { name: "No delivery provider active" })
    ).toBeInTheDocument()
    expect(checkButton()).toBeEnabled()
    const howTo = detail.getByRole("link", { name: "How to set them" })
    expect(howTo).toHaveAttribute("href", "https://nodemailer.com/smtp")
    expect(howTo).toHaveAttribute("target", "_blank")
    // Not verified yet: the test stays unavailable.
    expect(testButton()).toBeDisabled()
  })

  test("asks before switching to another provider; Cancel changes nothing", async () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings()

    fireEvent.click(within(listRow("resend")).getByRole("radio"))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByRole("heading", { name: "Switch to Resend?" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "SMTP is disabled now. Your site sends no email until Resend passes a test."
      )
    ).toBeInTheDocument()
    const confirmButton = within(dialog).getByRole("button", {
      name: "Switch to Resend",
    })
    expect(confirmButton).toHaveClass("bg-destructive", "dark:bg-destructive")

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(mocks.enable).not.toHaveBeenCalled()
    // Resend opened with the click; SMTP stays enabled and active.
    expect(within(listRow("resend")).getByRole("radio")).not.toBeChecked()
    expect(within(listRow("smtp")).getByRole("radio")).toBeChecked()

    fireEvent.click(within(listRow("resend")).getByRole("radio"))
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Switch to Resend",
      })
    )
    await waitFor(() =>
      expect(mocks.enable).toHaveBeenCalledWith({ providerId: "resend" })
    )
    expect(mocks.disable).not.toHaveBeenCalled()
  })

  test("asks before disabling the active provider, then says it is off", async () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings()

    fireEvent.click(within(panel()).getByRole("button", {name: "Stop using this service"}))
    let dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByRole("heading", { name: "Stop using SMTP?" })
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(mocks.disable).not.toHaveBeenCalled()

    fireEvent.click(within(panel()).getByRole("button", {name: "Stop using this service"}))
    dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop using" }))
    await waitFor(() =>
      expect(mocks.disable).toHaveBeenCalledWith({ providerId: "smtp" })
    )
    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("SMTP is off")
    )
  })

  test("reports a failed disable of the active provider", async () => {
    settingsState = emailSettings(smtpActive)
    mocks.disable.mockRejectedValueOnce(new Error("failed"))
    renderEmailSettings()

    fireEvent.click(within(panel()).getByRole("button", {name: "Stop using this service"}))
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Stop using",
      })
    )
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "SMTP was not turned off. Try again."
      )
    )
    expect(mocks.success).not.toHaveBeenCalled()
  })

  test("disables an enabled provider that is not active without asking", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()

    fireEvent.click(within(panel()).getByRole("button", {name: "Stop using this service"}))
    await waitFor(() =>
      expect(mocks.disable).toHaveBeenCalledWith({ providerId: "smtp" })
    )
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(mocks.success).not.toHaveBeenCalled()
  })

  test("keeps the controls unavailable while a change runs", async () => {
    let finish: ((value: unknown) => void) | undefined
    mocks.enable.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    renderEmailSettings()

    const control = within(listRow("smtp")).getByRole("radio")
    fireEvent.click(control)
    await waitFor(() => expect(control).toBeDisabled())
    expect(within(listRow("resend")).getByRole("radio")).toBeDisabled()
    finish?.({ enabledProviderId: "smtp", configurationVersion: 1, status: "inactive" })
    await waitFor(() => expect(control).toBeEnabled())
  })
})

describe("EmailSettings server setup check (steps 4, 5, 6)", () => {
  test("shows what is missing as an error", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()

    await check(checked("needs_setup", {}))

    expect(mocks.check).toHaveBeenCalledWith({ providerId: "smtp" })
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "SMTP server setup was not detected"
      )
    )
    expect(mocks.success).not.toHaveBeenCalled()
    const detail = within(panel())
    const badges = detail.getAllByText("Not detected")
    // The card badge beside Check configuration and the three required rows.
    expect(badges).toHaveLength(4)
    const cardBadge = checkButton().nextElementSibling
    expect(badges).toContain(cardBadge)
    expect(cardBadge).toHaveAttribute("data-variant", "destructive")
    expect(detail.getByText("Not set, 465 is used")).toBeInTheDocument()
    expect(testButton()).toBeDisabled()
  })

  test("detected setup is a success and allows the test", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()

    await check(checked("ready", allSmtpSet))

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("SMTP server setup detected")
    )
    const detail = within(panel())
    expect(detail.getAllByText("Detected")).toHaveLength(4)
    expect(detail.getByText("Not set, 465 is used")).toBeInTheDocument()
    expect(testButton()).toBeEnabled()
  })

  test("keeps each provider's last check while the screen is open", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()
    await check(checked("ready", allSmtpSet))
    await waitFor(() => expect(testButton()).toBeEnabled())

    fireEvent.click(within(listRow("resend")).getByRole("button"))
    expect(within(panel("Resend")).getByText("Not verified")).toBeInTheDocument()
    fireEvent.click(within(listRow("smtp")).getByRole("button"))
    expect(within(panel()).getAllByText("Detected")).toHaveLength(4)
    expect(testButton()).toBeEnabled()
  })

  test("keeps the last check in grey and blocks the card and the test after a disable (step 13)", async () => {
    settingsState = emailSettings(smtpEnabled)
    const view = renderEmailSettings()
    await check(checked("ready", allSmtpSet))
    await waitFor(() => expect(testButton()).toBeEnabled())

    settingsState = emailSettings({ sender })
    view.rerender(emailSettingsTree())

    const detail = within(panel())
    const detected = detail.getAllByText("Detected")
    // The card badge and the three required rows are still there, in grey.
    expect(detected).toHaveLength(4)
    for (const node of detected) {
      const marked = node.closest("span") as HTMLElement
      expect(marked).toHaveClass("text-muted-foreground")
      expect(marked.className).not.toMatch(/emerald/)
    }
    expect(detail.getByTestId("how-to-set").tagName).toBe("SPAN")
    expect(checkButton()).toBeDisabled()
    expect(testButton()).toBeDisabled()
  })

  test("names Resend's single setting", () => {
    settingsState = emailSettings({ enabledProviderId: "resend" })
    renderEmailSettings()
    fireEvent.click(within(listRow("resend")).getByRole("button"))

    const detail = within(panel("Resend"))
    expect(detail.getByText("RESEND_API_KEY")).toBeInTheDocument()
    expect(
      detail.getByText("npx convex env set RESEND_API_KEY")
    ).toBeInTheDocument()
    expect(detail.getByRole("link", { name: "How to set it" })).toHaveAttribute(
      "href",
      "https://resend.com/docs"
    )
  })
})

describe("EmailSettings delivery test (steps 6, 7, 8)", () => {
  test.each([
    ["not enabled", { sender }],
    ["no sender", { enabledProviderId: "smtp" }],
  ])("keeps the test unavailable when %s", async (_, overrides) => {
    settingsState = emailSettings(overrides)
    renderEmailSettings()
    if (!checkButton().hasAttribute("disabled")) {
      await check(checked("ready", allSmtpSet))
      await waitFor(() => expect(mocks.success).toHaveBeenCalled())
    }
    expect(testButton()).toBeDisabled()
  })

  test("keeps the test unavailable while the sender has unsaved changes", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()
    await check(checked("ready", allSmtpSet))
    await waitFor(() => expect(testButton()).toBeEnabled())

    fireEvent.change(screen.getByLabelText("From name"), {
      target: { value: "Other" },
    })
    expect(testButton()).toBeDisabled()
  })

  test("queues the test and says so with a neutral notification", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings()
    await check(checked("ready", allSmtpSet))
    await waitFor(() => expect(testButton()).toBeEnabled())
    mocks.success.mockClear()

    fireEvent.click(testButton())
    expect(mocks.sendTest).toHaveBeenCalledWith({})
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        "Test queued. Provider acceptance is still pending."
      )
    )
    expect(mocks.success).not.toHaveBeenCalled()
  })

  test("reports a blocked test", async () => {
    settingsState = emailSettings(smtpEnabled)
    mocks.sendTest.mockResolvedValueOnce({
      status: "blocked",
      reason: "owner_email_missing",
    })
    renderEmailSettings()
    await check(checked("ready", allSmtpSet))
    await waitFor(() => expect(testButton()).toBeEnabled())

    fireEvent.click(testButton())
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "Add a notification email above to send a test."
      )
    )
  })

  test.each([
    [
      "sign_in_refused",
      "Sign-in refused. Check EMAIL_SMTP_USER and EMAIL_SMTP_PASSWORD.",
    ],
    [
      "could_not_connect",
      "Could not connect. Check EMAIL_SMTP_HOST and EMAIL_SMTP_PORT.",
    ],
    [
      "secure_connection_failed",
      "Could not make a secure connection. The mail server needs a trusted certificate.",
    ],
    [
      "sender_refused",
      "The mail server refused the From address. Use an address this server allows.",
    ],
    ["message_refused", "The mail server refused the message."],
  ])("shows the %s reason under a refused test", (category, sentence) => {
    settingsState = emailSettings({
      ...smtpEnabled,
      lastTest: {
        providerId: "smtp",
        state: "failed",
        reason: "provider_rejected",
        category,
        updatedAt: 1,
      },
    })
    renderEmailSettings()

    const state = within(panel()).getByTestId("test-state")
    expect(state).toHaveClass("text-destructive")
    expect(state).toHaveTextContent("The provider did not accept the test.")
    expect(state).toHaveTextContent(sentence)
    expect(within(listRow("smtp")).queryByText("Test passed")).toBeNull()
  })

  test("shows only the refusal line when the server gives no reason", () => {
    settingsState = emailSettings({
      ...smtpEnabled,
      lastTest: {
        providerId: "smtp",
        state: "failed",
        reason: "provider_rejected",
        updatedAt: 1,
      },
    })
    renderEmailSettings()

    expect(within(panel()).getByTestId("test-state").textContent).toBe(
      "The provider did not accept the test."
    )
  })

  test("shows an uncertain result in orange", () => {
    settingsState = emailSettings({
      ...smtpEnabled,
      lastTest: {
        providerId: "smtp",
        state: "unknown",
        reason: "delivery_unknown",
        updatedAt: 1,
      },
    })
    renderEmailSettings()

    const state = within(panel()).getByTestId("test-state")
    expect(state).toHaveTextContent(
      "Delivery is uncertain. Send a new test before activation."
    )
    expect(state).toHaveClass("text-warning")
  })

  test("shows a provider's result only on its own panel", () => {
    settingsState = emailSettings({
      ...smtpEnabled,
      lastTest: { providerId: "smtp", state: "queued", updatedAt: 1 },
    })
    renderEmailSettings()
    expect(within(panel()).getByTestId("test-state")).toHaveTextContent(
      "Test queued. Waiting for the provider result."
    )

    fireEvent.click(within(listRow("resend")).getByRole("button"))
    expect(within(panel("Resend")).queryByTestId("test-state")).toBeNull()
  })

  test("an accepted test shows the provider active in three places and says so once", async () => {
    settingsState = emailSettings({
      ...smtpEnabled,
      lastTest: { providerId: "smtp", state: "queued", updatedAt: 1 },
    })
    const view = renderEmailSettings()
    expect(mocks.success).not.toHaveBeenCalled()

    settingsState = emailSettings({ ...smtpActive, configurationVersion: 2 })
    view.rerender(emailSettingsTree())

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("SMTP activated")
    )
    expect(
      screen.getByRole("heading", { name: "SMTP is active" })
    ).toBeInTheDocument()
    const badges = screen.getAllByText("Test passed")
    // The top card, the list row and the panel title.
    expect(badges).toHaveLength(3)
    for (const badge of badges) expect(badge).toHaveClass("text-success")
    expect(within(panel()).getByTestId("test-state")).toHaveTextContent(
      "The mail server accepted the test. SMTP is active."
    )
    expect(within(panel()).getByTestId("test-state")).toHaveClass(
      "text-success"
    )
    expect(within(panel()).queryByTestId("provider-state-line")).toBeNull()

    view.rerender(emailSettingsTree())
    expect(mocks.success).toHaveBeenCalledTimes(1)
  })

  test("does not announce a provider that was already active when the screen opened", () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings()

    expect(mocks.success).not.toHaveBeenCalled()
  })

  test("a refused re-test of the active provider keeps it active", () => {
    settingsState = emailSettings({
      ...smtpActive,
      lastTest: {
        providerId: "smtp",
        state: "failed",
        reason: "provider_rejected",
        category: "sign_in_refused",
        updatedAt: 1,
      },
    })
    renderEmailSettings()

    expect(screen.getAllByText("Test passed")).toHaveLength(3)
    expect(within(panel()).getByTestId("test-state")).toHaveTextContent(
      "The provider did not accept the test."
    )
  })
})

describe("EmailSettings More providers (step 14)", () => {
  test("lists the services and opens the developer guide", () => {
    renderEmailSettings()
    fireEvent.click(within(listRow("custom")).getByRole("button"))

    const detail = within(panel("More providers"))
    expect(
      detail.getByText(
        "The email library in formulacms supports these services. A developer adds one in a few steps."
      )
    ).toBeInTheDocument()
    expect(detail.getByText("Postmark")).toBeInTheDocument()
    expect(detail.getByText("Microsoft Graph")).toBeInTheDocument()
    const guide = detail.getByRole("link", { name: "Open the developer guide" })
    expect(guide).toHaveAttribute(
      "href",
      "https://github.com/formulacms/formulacms-starter/blob/main/docs/starter/operations.md#register-another-email-provider"
    )
    expect(guide).toHaveAttribute("target", "_blank")
    expect(
      detail.getByText("Most of these services also work today through SMTP.")
    ).toBeInTheDocument()
    expect(detail.queryByRole("radio")).toBeNull()
    expect(detail.queryByText("Inactive")).toBeNull()
  })
})

describe("EmailSettings narrow screen (step 16)", () => {
  test("opens SMTP, hides the list and goes back to it", async () => {
    renderEmailSettings()
    expect(list()).toHaveClass("hidden")

    fireEvent.click(within(listRow("smtp")).getByRole("radio", {hidden: true}))
    await waitFor(() =>
      expect(mocks.enable).toHaveBeenCalledWith({ providerId: "smtp" })
    )

    const back = screen.getByRole("button", { name: "Back to providers" })
    expect(back).toHaveClass("lg:hidden")
    fireEvent.click(back)
    expect(list()).toHaveClass("block")
  })
})

describe("EmailSettings in French (step 15)", () => {
  test("first visit, enabled and active words", () => {
    settingsState = emailSettings()
    const view = renderEmailSettings("fr")
    const detail = within(screen.getByRole("region", { name: "SMTP" }))
    expect(within(listRow("smtp")).getByText("Envoyer avec SMTP")).toBeInTheDocument()
    expect(within(listRow("smtp")).getByText("Envoyer avec SMTP")).toBeInTheDocument()
    expect(detail.getByTestId("provider-state-line")).toHaveTextContent(
      "SMTP n’est pas sélectionné. Sélectionnez-le ci-dessus pour envoyer les e-mails du site."
    )
    expect(
      screen.getByRole("button", { name: "Vérifier la configuration" })
    ).toBeDisabled()
    expect(within(listRow("custom")).getByText("Autres fournisseurs")).toBeInTheDocument()

    settingsState = emailSettings(smtpEnabled)
    view.rerender(emailSettingsTree("fr"))
    expect(within(listRow("smtp")).getByText("Envoyer avec SMTP")).toBeInTheDocument()
    expect(detail.getByTestId("provider-state-line")).toHaveTextContent(
      "SMTP est sélectionné. Appuyez d’abord sur Vérifier la configuration."
    )

    settingsState = emailSettings(smtpActive)
    view.rerender(emailSettingsTree("fr"))
    expect(detail.getByTestId("test-state")).toHaveTextContent(
      "Le serveur de messagerie a accepté le test. SMTP est actif."
    )
    expect(screen.getAllByText("Test réussi")).toHaveLength(3)
    expect(mocks.success).toHaveBeenCalledWith("SMTP activé")
  })

  test("switch confirmation and notifications", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings("fr")

    mocks.check.mockResolvedValueOnce(checked("needs_setup", {}))
    fireEvent.click(
      screen.getByRole("button", { name: "Vérifier la configuration" })
    )
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "Configuration serveur SMTP non détectée"
      )
    )
    expect(screen.getByText("Non défini, 465 est utilisé")).toBeInTheDocument()

    fireEvent.click(within(listRow("resend")).getByRole("radio"))
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByRole("heading", { name: "Passer à Resend ?" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "SMTP est désactivé dès maintenant. Votre site n’envoie aucun e-mail tant que Resend n’a pas réussi un test."
      )
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Annuler" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(mocks.enable).not.toHaveBeenCalled()
    fireEvent.click(within(listRow("resend")).getByRole("radio"))
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Passer à Resend",
      })
    )
    await waitFor(() =>
      expect(mocks.enable).toHaveBeenCalledWith({ providerId: "resend" })
    )
  })
})

describe("EmailSettings access", () => {
  test("does not run the protected settings query for a non-owner", () => {
    ownerState = null
    renderEmailSettings()

    expect(
      screen.getByText(
        "Only the site owner can change email delivery settings."
      )
    ).toBeInTheDocument()
    const settingsCall = mocks.useQuery.mock.calls.find(
      ([reference]) =>
        getFunctionName(reference) === "email:getEmailProviderSettings"
    )
    expect(settingsCall?.[1]).toBe("skip")
  })
})

describe("EmailSettings notifications card (ADR-0056 rule 5)", () => {
  const saveButton = () => screen.getByRole("button", { name: "Save" })
  const field = () => screen.getByLabelText("Notification email (optional)")

  test("Save turns on only when the field differs from the saved value", () => {
    renderEmailSettings()

    expect(field()).toHaveValue("owner@example.com")
    expect(saveButton()).toBeDisabled()
    fireEvent.change(field(), { target: { value: "other@example.com" } })
    expect(saveButton()).toBeEnabled()
    fireEvent.change(field(), { target: { value: "owner@example.com" } })
    expect(saveButton()).toBeDisabled()
  })

  test("saves the trimmed email and says Saved", async () => {
    notificationEmailState = null
    renderEmailSettings()

    fireEvent.change(field(), { target: { value: "  owner@example.com " } })
    fireEvent.click(saveButton())

    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Saved"))
    expect(mocks.setNotificationEmail).toHaveBeenCalledWith({
      email: "owner@example.com",
    })
  })

  test("an emptied field clears the saved email", async () => {
    renderEmailSettings()

    fireEvent.change(field(), { target: { value: "" } })
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(mocks.setNotificationEmail).toHaveBeenCalledWith({ email: null })
    )
  })

  test("an invalid email is refused with the shared message", async () => {
    notificationEmailState = null
    mocks.setNotificationEmail.mockResolvedValue({ status: "invalid_email" })
    renderEmailSettings()

    fireEvent.change(field(), { target: { value: "not-an-email" } })
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Enter a valid email address.")
    )
    expect(mocks.success).not.toHaveBeenCalled()
    expect(saveButton()).toBeEnabled()
  })

  test("the sender and test lines name the notification email", () => {
    renderEmailSettings()

    expect(
      screen.getByText(
        "This identity appears in the From field. Contact notifications go to the notification email."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Send a fixed test only to owner@example.com. The provider becomes active when the test is accepted."
      )
    ).toBeInTheDocument()
  })

  test("without a notification email the test line names the owner account", () => {
    notificationEmailState = null
    renderEmailSettings()

    expect(
      screen.getByText(
        "Send a fixed test only to the site owner's account. The provider becomes active when the test is accepted."
      )
    ).toBeInTheDocument()
  })

  test("skips the notification email query for a non-owner", () => {
    ownerState = null
    renderEmailSettings()

    const call = mocks.useQuery.mock.calls.find(
      ([reference]) =>
        getFunctionName(reference) === "cms/owner:getNotificationEmail"
    )
    expect(call?.[1]).toBe("skip")
  })
})

// Approved v3.1: stable toggle labels and one actionable test prerequisite.
describe.each(["en", "fr"] as const)("Email v3.1 in %s", (locale) => {
  const messages = locale === "en" ? en : fr
  const email = messages.settings.email

  test("says Not verified directly beside Check configuration", () => {
    renderEmailSettings(locale)
    const check = screen.getByRole("button", { name: email.readiness.check })
    const badge = within(panel()).getByText(locale === "en" ? "Not verified" : "Non vérifié")
    expect(email.readiness.notChecked).toBe(messages.settings.aiScreen.words.notChecked)
    expect(badge.parentElement).toBe(check.parentElement)
    expect(check.nextElementSibling).toBe(badge)
  })

  test("shows no explainer paragraphs and names what the notification email receives", () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings(locale)
    const removed = locale === "en"
      ? ["This is the selected delivery provider.", "Choose an included provider", "After you change the sender or the server settings", "automatic notifications"]
      : ["C’est le fournisseur d’envoi sélectionné.", "Choisissez un fournisseur inclus", "Après un changement de l’expéditeur", "notifications automatiques"]
    for (const text of removed) expect(document.body).not.toHaveTextContent(text)
    expect(screen.getByText(locale === "en"
      ? "Contact form messages are sent here."
      : "Les messages du formulaire de contact sont envoyés ici.")).toBeVisible()
  })

  test("names the stop dialog after the Stop using button", async () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings(locale)
    const verb = locale === "en" ? "Stop using" : "Ne plus utiliser"
    fireEvent.click(within(panel()).getByRole("button", { name: email.selection.deselect }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("heading", { name: locale === "en" ? `${verb} SMTP?` : `${verb} SMTP ?` })).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: verb })).toBeInTheDocument()
    expect(email.selection.deselect.startsWith(verb)).toBe(true)
    expect(within(dialog).queryByRole("button", { name: locale === "en" ? "Turn off" : "Désactiver" })).toBeNull()
  })

  // Owner, 2026-11-28: the ghost "Stop using this service" read as plain text.
  test("shows Stop using this service as an outline button that still asks first", async () => {
    settingsState = emailSettings(smtpActive)
    renderEmailSettings(locale)
    const stop = within(panel()).getByRole("button", { name: email.selection.deselect })
    expect(stop).toHaveAttribute("data-variant", "outline")
    expect(stop).toHaveClass("border-border", "bg-background", "shadow-xs")
    fireEvent.click(stop)
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("heading", { name: email.activation.turnOffTitle.replace("{provider}", "SMTP") })).toBeInTheDocument()
  })

  test("uses one selected-provider radio group and a test-passed badge", () => {
    const view = renderEmailSettings(locale)
    expect(within(listRow("smtp")).getByRole("radio")).not.toBeChecked()
    expect(within(listRow("smtp")).getByText(messages.settings.email.selection.sendWith.replace("{provider}", "SMTP"))).toBeInTheDocument()
    settingsState = emailSettings(smtpActive)
    view.rerender(emailSettingsTree(locale))
    expect(within(listRow("smtp")).getByRole("radio")).toBeChecked()
    expect(within(listRow("smtp")).getByText(messages.settings.email.status.testPassed)).toBeInTheDocument()
  })

  test.each(["check", "sender", "save", "ready", "off"] as const)(
    "shows only the applicable Send test reason: %s",
    async (condition) => {
      settingsState = emailSettings(
        condition === "sender"
          ? { enabledProviderId: "smtp" }
          : condition === "off"
            ? { sender }
            : smtpEnabled
      )
      renderEmailSettings(locale)
      const send = screen.getByRole("button", { name: email.test.send })
      const checkControl = screen.getByRole("button", { name: email.readiness.check })
      if (condition !== "check" && condition !== "off") {
        fireEvent.click(checkControl)
        await waitFor(() => expect(mocks.check).toHaveBeenCalledOnce())
        await waitFor(() => expect(screen.queryByText(email.test.prerequisite.check)).toBeNull())
      }
      if (condition === "save") {
        fireEvent.change(screen.getByLabelText(email.sender.name), {
          target: { value: "Changed sender" },
        })
      }
      const reason = condition === "check" || condition === "sender" || condition === "save"
        ? email.test.prerequisite[condition]
        : condition === "off" ? email.test.blocked.not_configured : null
      for (const text of Object.values(email.test.prerequisite)) {
        if (text === reason) {
          expect(screen.getAllByText(text)).toHaveLength(1)
          expect(screen.getByText(text)).toBeVisible()
        } else {
          expect(screen.queryByText(text)).not.toBeInTheDocument()
        }
      }
      if (reason) {
        expect(send).toHaveAccessibleDescription(reason)
        expect(
          document.getElementById(send.getAttribute("aria-describedby") ?? "")
        ).toHaveTextContent(reason)
      } else {
        expect(send).not.toHaveAttribute("aria-describedby")
      }
      if (condition === "ready") expect(send).toBeEnabled()
      else expect(send).toBeDisabled()
      if (condition === "off") {
        expect(checkControl).toBeDisabled()
        expect(screen.getByTestId("how-to-set").tagName).toBe("SPAN")
      }
    }
  )

  test("replaces the Check reason after an incomplete check, then clears it when ready", async () => {
    settingsState = emailSettings(smtpEnabled)
    renderEmailSettings(locale)
    mocks.check.mockResolvedValueOnce(checked("needs_setup", {}))
    const control = screen.getByRole("button", { name: email.readiness.check })
    fireEvent.click(control)
    await waitFor(() => expect(mocks.error).toHaveBeenCalled())
    expect(screen.queryByText(email.test.prerequisite.check)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: email.test.send })).toHaveAccessibleDescription(email.test.blocked.needs_setup)
    fireEvent.click(control)
    await waitFor(() => expect(screen.getByRole("button", { name: email.test.send })).toBeEnabled())
    expect(screen.queryByText(email.test.prerequisite.check)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: email.test.send })).not.toHaveAttribute("aria-describedby")
  })

  test.each(["typing", "paste"] as const)("Save buttons require an edit by %s", (method) => {
    notificationEmailState = null
    renderEmailSettings(locale)
    const notificationSave = screen.getByRole("button", { name: email.notifications.save })
    const senderSave = screen.getByRole("button", { name: email.sender.save })
    expect(notificationSave).toBeDisabled()
    expect(senderSave).toBeDisabled()
    const notification = screen.getByLabelText(email.notifications.label)
    const address = screen.getByLabelText(email.sender.address)
    for (const [field, button] of [[notification, notificationSave], [address, senderSave]] as const) {
      fireEvent.focus(field)
      if (method === "paste") {
        fireEvent.paste(field, {
          clipboardData: {
            getData: (format: string) =>
              format === "text/plain" ? "owner@example.com" : "",
          },
        })
      }
      // fireEvent dispatches paste without performing the browser's insertion.
      // Both typing and paste notify these controlled inputs through onChange.
      fireEvent.change(field, { target: { value: "owner@example.com" } })
      expect(button).toBeEnabled()
      fireEvent.change(field, { target: { value: "" } })
      expect(button).toBeDisabled()
    }
    expect(screen.queryByText("No changes to save.")).not.toBeInTheDocument()
  })
})

describe.each(["en", "fr"] as const)("EM-1 provider modules (%s)", (locale) => {
  const messages = locale === "en" ? en : fr
  test("off services stay visible, muted and unselectable, with the Modules instruction", () => {
    settingsState = emailSettings({catalogue: catalogue.map((entry) => ({...entry, moduleEnabled: false}))})
    renderEmailSettings(locale)
    const row = within(listRow("smtp"))
    expect(row.getByRole("radio")).toBeDisabled()
    expect(row.getByText(messages.settings.email.selection.turnOn.replace("{provider}", "SMTP"))).toBeInTheDocument()
    expect(screen.getByText(messages.settings.email.status.turnOnProvider.replace("{providers}", "SMTP, Resend"))).toBeInTheDocument()
  })
  test("Email alone explains the next step; an available provider asks for selection", () => {
    renderEmailSettings(locale)
    expect(screen.getByText(messages.settings.email.status.selectProvider.replace("{providers}", "SMTP, Resend"))).toBeInTheDocument()
    expect(screen.getByText(messages.settings.email.status.inactive)).toBeInTheDocument()
    expect(screen.queryByText(messages.settings.email.status.testPassed)).toBeNull()
  })
  test.each(["check-first", "sender-first"] as const)(
    "a retained selection shows prerequisites before Test again (%s)",
    async (order) => {
      settingsState = emailSettings({
        ...smtpEnabled,
        ...(order === "sender-first" ? { sender: undefined } : {}),
        testRequired: true,
      })
      const view = renderEmailSettings(locale)
      const email = messages.settings.email
      const again = email.test.again.replace("{provider}", "SMTP")
      const send = screen.getByRole("button", { name: email.test.send })
      const check = screen.getByRole("button", { name: email.readiness.check })
      expect(send).toBeDisabled()
      expect(send).toHaveAccessibleDescription(email.test.prerequisite.check)
      expect(screen.queryByText(again)).not.toBeInTheDocument()

      if (order === "check-first") {
        fireEvent.change(screen.getByLabelText(email.sender.name), {
          target: { value: "Changed sender" },
        })
      }
      fireEvent.click(check)
      await waitFor(() => expect(send).toHaveAccessibleDescription(
        email.test.prerequisite[order === "check-first" ? "save" : "sender"]
      ))
      expect(send).toBeDisabled()
      expect(screen.queryByText(again)).not.toBeInTheDocument()
      expect(within(listRow("smtp")).queryByText(email.status.testPassed)).not.toBeInTheDocument()

      if (order === "sender-first") {
        settingsState = emailSettings({ ...smtpEnabled, testRequired: true })
        view.rerender(emailSettingsTree(locale))
      } else {
        fireEvent.change(screen.getByLabelText(email.sender.name), {
          target: { value: sender.name },
        })
      }
      await waitFor(() => expect(send).toBeEnabled())
      expect(send).toHaveAccessibleDescription(again)
      expect(screen.getByText(again)).toBeVisible()
    }
  )
})
// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
