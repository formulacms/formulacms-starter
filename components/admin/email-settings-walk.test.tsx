import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import {
  EMAIL_PROVIDER_ENVIRONMENT,
  REGISTERED_EMAIL_PROVIDER_METADATA,
} from "@/convex/lib/email/providerMetadata"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { EmailSettings } from "./email-settings"

const mocks = vi.hoisted(() => ({ query: vi.fn(), check: vi.fn(), mutation: vi.fn(), send: vi.fn() }))
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: () => mocks.mutation,
  useAction: (ref: unknown) => getFunctionName(ref as never) === "email:checkEmailProviderConfiguration"
    ? mocks.check : mocks.send,
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const catalogue = REGISTERED_EMAIL_PROVIDER_METADATA.map((entry) => ({
  ...entry,
  moduleEnabled: true,
  environment: EMAIL_PROVIDER_ENVIRONMENT[entry.id],
}))
const sender = { address: "sender@example.com", name: "My Site" }
let state: Record<string, unknown>
function tree(locale: "en" | "fr") {
  return <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}>
    <ConfirmProvider><EmailSettings /></ConfirmProvider>
  </NextIntlClientProvider>
}
beforeEach(() => {
  vi.clearAllMocks()
  state = { catalogue, preselectedProviderId: "smtp", enabledProviderId: "smtp", activeProviderId: null, sender }
  mocks.query.mockImplementation((ref: unknown) => {
    const name = getFunctionName(ref as never)
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner", authId: "auth", role: "admin" }
    if (name === "cms/owner:getNotificationEmail") return "owner@example.com"
    if (name === "email:getEmailProviderSettings") return state
    throw new Error(`Unexpected query: ${name}`)
  })
})

describe.each(["en", "fr"] as const)("Email walk regressions (%s)", (locale) => {
  const email = (locale === "en" ? en : fr).settings.email
  test.each(catalogue)("W04 gives deployment, command and result for $id", async (entry) => {
    state = { ...state, preselectedProviderId: entry.id, enabledProviderId: entry.id }
    mocks.check.mockResolvedValue({ providerId: entry.id, readiness: "needs_setup",
      environment: entry.environment.map((variable) => ({ ...variable, present: false })) })
    render(tree(locale))
    fireEvent.click(screen.getByRole("button", { name: email.readiness.check }))
    await waitFor(() => expect(screen.getAllByText(email.readiness.notDetected).length).toBeGreaterThan(1))
    const setup = screen.getByTestId(`email-setup-${entry.id}`)
    const required = entry.environment.filter((variable) => variable.required)
    expect([...setup.querySelectorAll("code")].map((command) => command.textContent))
      .toEqual(required.map((variable) => `npx convex env set ${variable.name}`))
    expect(setup).toHaveTextContent(required.length > 1
      ? email.readiness.descriptionMany : email.readiness.descriptionOne)
    expect(setup).toHaveTextContent(required.length > 1
      ? email.readiness.targetMany : email.readiness.targetOne)
    expect(setup).toHaveTextContent(required.length > 1
      ? email.readiness.resultMany : email.readiness.resultOne)
    expect(screen.queryByText("npx convex env set EMAIL_SMTP_PORT", { exact: false })).not.toBeInTheDocument()
  })

  test("W04 uses an added required declaration without a provider-specific branch", () => {
    state = { ...state, catalogue: catalogue.map((entry) => entry.id === "smtp"
      ? { ...entry, environment: [...entry.environment, { name: "EXAMPLE_REQUIRED_KEY", required: true }] }
      : entry) }
    render(tree(locale))
    expect(screen.getByText("npx convex env set EXAMPLE_REQUIRED_KEY", { selector: "code" })).toBeVisible()
  })

  test("uses singular wording for one required variable plus an optional variable", () => {
    state = { ...state, catalogue: catalogue.map((entry) => entry.id === "smtp"
      ? { ...entry, environment: [
        { name: "EXAMPLE_REQUIRED_KEY", required: true },
        { name: "EXAMPLE_OPTIONAL_KEY", required: false },
      ] } : entry) }
    render(tree(locale))
    const setup = screen.getByTestId("email-setup-smtp")
    expect(setup).toHaveTextContent(email.readiness.descriptionOne)
    expect(setup).toHaveTextContent(email.readiness.targetOne)
    expect(setup).toHaveTextContent(email.readiness.resultOne)
    expect(setup).not.toHaveTextContent(email.readiness.descriptionMany)
    expect(setup.querySelectorAll("code")).toHaveLength(1)
  })

  test.each(catalogue.flatMap((entry) =>
    (["unknown", "missing", "sender", "save", "ready"] as const).map((condition) => ({ entry, condition }))
  ))("W07 gives the real next step for $entry.id/$condition", async ({ entry, condition }) => {
    state = { ...state, preselectedProviderId: entry.id, enabledProviderId: entry.id,
      ...(condition === "sender" ? { sender: undefined } : {}) }
    const missingStep = locale === "en"
      ? "Set the missing server variables, then press Check configuration again."
      : "Définissez les variables serveur manquantes, puis appuyez à nouveau sur Vérifier la configuration."
    mocks.check.mockResolvedValue({ providerId: entry.id,
      readiness: condition === "missing" ? "needs_setup" : "ready",
      environment: entry.environment.map((variable) => ({ ...variable, present: condition !== "missing" && variable.required })) })
    render(tree(locale))
    const send = screen.getByRole("button", { name: email.test.send })
    if (condition !== "unknown") {
      fireEvent.click(screen.getByRole("button", { name: email.readiness.check }))
      await waitFor(() => expect(mocks.check).toHaveBeenCalledOnce())
      await waitFor(() => condition === "missing"
        ? expect(send).toHaveAccessibleDescription(missingStep)
        : expect(screen.queryByText(email.test.prerequisite.check)).not.toBeInTheDocument())
    }
    if (condition === "save") fireEvent.change(screen.getByLabelText(email.sender.name), { target: { value: "Edited" } })
    const nextStep = condition === "unknown" ? email.test.prerequisite.check
      : condition === "missing" ? missingStep
      : condition === "sender" ? email.test.prerequisite.sender
      : condition === "save" ? email.test.prerequisite.save
      : locale === "en" ? "Send a test below to start sending email." : "Envoyez un test ci-dessous pour commencer à envoyer des e-mails."
    const banner = screen.getByRole("heading", { name: email.status.inactive }).closest("section")!
    expect(banner).toHaveTextContent(locale === "en" ? `${entry.label} is selected.` : `${entry.label} est sélectionné.`)
    expect(banner).toHaveTextContent(nextStep)
    expect(screen.getByTestId("provider-state-line")).toHaveTextContent(nextStep)
    if (condition === "ready") expect(send).toBeEnabled()
    else {
      expect(send).toBeDisabled()
      expect(send).toHaveAccessibleDescription(nextStep)
    }
  })

  test("W07 keeps the site's next step while browsing another provider", async () => {
    mocks.check.mockResolvedValue({ providerId: "smtp", readiness: "ready", environment: [] })
    render(tree(locale))
    fireEvent.click(screen.getByRole("button", { name: email.readiness.check }))
    await waitFor(() => expect(screen.getByRole("button", { name: email.test.send })).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: "Resend" }))
    const banner = screen.getByRole("heading", { name: email.status.inactive }).closest("section")!
    expect(banner).toHaveTextContent(locale === "en" ? "SMTP is selected." : "SMTP est sélectionné.")
    expect(banner).not.toHaveTextContent(email.test.prerequisite.check)
    expect(screen.getByRole("button", { name: email.test.send })).toBeDisabled()
  })

  test.each([false, true])("W07 uses registry names when provider modules are on: %s", (moduleEnabled) => {
    state = { ...state, enabledProviderId: null, catalogue: catalogue.map((entry, index) => ({
      ...entry, label: index === 0 ? "Mail Relay" : "Mail API", moduleEnabled,
    })) }
    render(tree(locale))
    const banner = screen.getByRole("heading", { name: email.status.inactive }).closest("section")!
    expect(banner).toHaveTextContent("Mail Relay, Mail API")
    expect(banner).not.toHaveTextContent("SMTP")
    expect(banner).not.toHaveTextContent("Resend")
  })

  test("W07 preserves the active-provider banner, with no explainer paragraph", () => {
    state = { ...state, activeProviderId: "smtp" }
    render(tree(locale))
    const banner = screen.getByRole("heading", { name: email.status.active.replace("{provider}", "SMTP") }).closest("section")!
    expect(banner).toBeVisible()
    expect(within(banner).getByText(email.status.testPassed)).toBeVisible()
    expect(banner.querySelector("p")).toBeNull()
  })
})
