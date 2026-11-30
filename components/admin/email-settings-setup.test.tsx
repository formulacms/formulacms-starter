import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { EmailSettings } from "./email-settings"
import { Steps } from "./setup-steps"

const mocks = vi.hoisted(() => ({ query: vi.fn(), action: vi.fn() }))
vi.mock("convex/react", () => ({
  useQuery: mocks.query,
  useMutation: () => mocks.action,
  useAction: () => mocks.action,
}))

const variables = {
  resend: ["RESEND_API_KEY"],
  smtp: ["EMAIL_SMTP_HOST", "EMAIL_SMTP_USER", "EMAIL_SMTP_PASSWORD"],
}
const copy = {
  en: {
    one: "From your site folder, run this command. It asks for the value.",
    many: "From your site folder, run these commands. Each one asks for its value.",
    targetOne: "This sets it for your development site. For your live site, add --prod.",
    targetMany: "This sets them for your development site. For your live site, add --prod.",
    resultOne: "Then press Check configuration. Server setup shows Detected when the required variable is present; values are never shown here.",
    resultMany: "Then press Check configuration. Server setup shows Detected when the required variables are present; values are never shown here.",
  },
  fr: {
    one: "Depuis le dossier de votre site, exécutez cette commande. Elle demande la valeur.",
    many: "Depuis le dossier de votre site, exécutez ces commandes. Chacune demande sa valeur.",
    targetOne: "Cela définit la variable pour votre site de développement. Pour votre site en ligne, ajoutez --prod.",
    targetMany: "Cela définit les variables pour votre site de développement. Pour votre site en ligne, ajoutez --prod.",
    resultOne: "Puis appuyez sur Vérifier la configuration. La configuration du serveur affiche Détecté quand la variable obligatoire est présente ; les valeurs ne sont jamais affichées ici.",
    resultMany: "Puis appuyez sur Vérifier la configuration. La configuration du serveur affiche Détecté quand les variables obligatoires sont présentes ; les valeurs ne sont jamais affichées ici.",
  },
}

function setup(locale: "en" | "fr", provider: "smtp" | "resend", enabled = true) {
  mocks.query.mockImplementation((reference) => {
    const name = getFunctionName(reference)
    if (name === "cms/owner:getOwnerSession") {
      return { ownerId: "owner", authId: "auth", role: "admin" }
    }
    if (name === "cms/owner:getNotificationEmail") return null
    if (name === "email:getEmailProviderSettings") return {
      catalogue: [{
        id: provider,
        label: provider === "smtp" ? "SMTP" : "Resend",
        registered: true,
        bundled: true,
        moduleEnabled: enabled,
        documentationUrl: "https://example.invalid/setup",
        environment: [
          ...variables[provider].map((name) => ({ name, required: true, present: false })),
          ...(provider === "smtp" ? [{ name: "EMAIL_SMTP_PORT", required: false, present: false }] : []),
        ],
      }],
      preselectedProviderId: provider,
      enabledProviderId: enabled ? provider : null,
      activeProviderId: null,
      readiness: "fallback",
      configurationVersion: 0,
      testRequired: false,
    }
    throw new Error(`Unexpected query: ${name}`)
  })
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}>
      <ConfirmProvider><EmailSettings /></ConfirmProvider>
    </NextIntlClientProvider>
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe.each(["en", "fr"] as const)("Email server setup (%s)", (locale) => {
  test.each(["resend", "smtp"] as const)("orders the instructions and copies each %s command separately", async (provider) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    setup(locale, provider)
    const many = provider === "smtp"
    const text = copy[locale]
    const group = screen.getByRole("group", { name: many ? text.many : text.one })
    const commands = variables[provider].map((name) => `npx convex env set ${name}`)
    const blocks = [...group.querySelectorAll("code")]
    expect(blocks.map((block) => block.textContent)).toEqual(commands)
    const buttons = within(group).getAllByRole("button")
    expect(buttons).toHaveLength(commands.length)
    for (const [index, block] of blocks.entries()) {
      expect(block).toHaveClass("whitespace-pre-wrap", "[overflow-wrap:anywhere]")
      expect(block).not.toHaveClass("whitespace-pre")
      expect(block).not.toHaveClass("overflow-x-auto")
      expect(block).not.toHaveClass("break-all")
      expect(block.closest("p")).toBeNull()
      expect(block.parentElement).toContainElement(buttons[index])
      expect(block.textContent).toMatch(/^npx convex env set [A-Z_]+$/)
      await act(async () => fireEvent.click(buttons[index]))
      expect(writeText).toHaveBeenNthCalledWith(index + 1, commands[index])
    }
    expect([...group.children].map((node) => node.tagName)).toEqual([
      "P", ...commands.map(() => "DIV"), "P", "P",
    ])
    const paragraphs = within(group).getAllByText((_, element) => element?.tagName === "P")
    expect(paragraphs.map((node) => node.textContent)).toEqual([
      many ? text.many : text.one,
      many ? text.targetMany : text.targetOne,
      many ? text.resultMany : text.resultOne,
    ])
  })

  test("keeps the setup column shrinkable and the readiness badge beside Check configuration", () => {
    setup(locale, "smtp")
    const group = screen.getByRole("group", { name: copy[locale].many })
    const column = group.parentElement!
    expect(column).toHaveClass("min-w-0")
    expect(column.querySelector('[data-slot="badge"]')).toBeNull()
    const check = screen.getByRole("button", { name: (locale === "en" ? en : fr).settings.email.readiness.check })
    const actions = check.parentElement!
    expect(actions).toHaveClass("flex", "flex-wrap", "items-center")
    const badge = actions.querySelector('[data-slot="badge"]')
    expect(badge).not.toBeNull()
    expect([...actions.children]).toEqual([check, badge])
  })

  test("keeps every command copy action disabled with its setup card", () => {
    setup(locale, "smtp", false)
    const group = screen.getByRole("group", { name: copy[locale].many })
    expect(group).toHaveClass("text-muted-foreground")
    expect(within(group).getAllByRole("button")).toHaveLength(3)
    for (const button of within(group).getAllByRole("button")) expect(button).toBeDisabled()
    for (const block of group.querySelectorAll("code")) {
      expect(block).toHaveClass("whitespace-pre-wrap", "[overflow-wrap:anywhere]")
      expect(block).not.toHaveClass("whitespace-pre")
      expect(block).not.toHaveClass("overflow-x-auto")
    }
  })
})

test("preserves the AI Steps code classes exactly when wrapping is not requested", () => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <Steps testId="steps-key" intro="Set the key" code="npx convex env set OPENAI_API_KEY" />
    </NextIntlClientProvider>
  )
  expect(screen.getByTestId("steps-key-code").className).toBe(
    "block min-w-0 basis-full @md/step:flex-1 overflow-x-auto whitespace-pre rounded-md border bg-background px-2 py-1.5 font-mono text-xs"
  )
  expect(screen.getByTestId("steps-key-code").parentElement?.className).toBe(
    "@container/step flex flex-wrap items-center gap-2"
  )
  expect(screen.getByTestId("steps-key-copy")).toBeEnabled()
})
