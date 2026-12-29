import { screen } from "@testing-library/react"
import { LONG_SENDER_NAME, render as renderWithLocale } from "@/test-utils/admin-i18n"
import { getFunctionName, type FunctionReference } from "convex/server"
import { createTranslator } from "next-intl"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { MODULE_PARTICIPATION_FAILED } from "@/lib/modules/containment"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import InboxLayout from "./layout"
import SubmissionsPage, { generateMetadata } from "./page"
import SubmissionDetailPage from "./[id]/page"

const state = vi.hoisted(() => ({ locale: "en" as "en" | "fr", defaultLocale: "en", inboxEnabled: true, setupReads: 0, secretMissing: false, submission: null as unknown }))
const render = (ui: Parameters<typeof renderWithLocale>[0]) => renderWithLocale(ui, { locale: state.locale })
const messagesFor = () => (state.locale === "fr" ? fr : en)

vi.mock("next/server", () => ({ connection: async () => {} }))
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: state.locale, messages: messagesFor(), namespace: namespace as "submissionsRoute" }),
  getLocale: async () => state.locale,
}))
vi.mock("@/components/admin/submissions/submissions-list-client", () => ({ SubmissionsListClient: () => null }))
vi.mock("@/components/admin/submissions/notification-actions", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/admin/submissions/notification-actions")>(),
  NotificationActions: () => null,
}))
vi.mock("@/components/admin/admin-module-state-provider", () => ({ useModuleGate: () => ({ state: "error" }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("convex/react", () => ({ useQuery: () => null, useMutation: () => vi.fn() }))
vi.mock("@/components/admin/submissions/mark-read-button", () => ({ MarkReadButton: () => null }))
vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: async (ref: FunctionReference<"query">, args: { id?: string }) => {
    const name = getFunctionName(ref)
    if (name === "cms/settings:getSiteConfig") return { defaultLocale: state.defaultLocale }
    if (name === "cms/formSubmissions:getContactSetupForAdmin") {
      state.setupReads++
      return { secretMissing: state.secretMissing }
    }
    return args.id ? state.submission : { modules: [{ id: "inbox", outcome: state.inboxEnabled ? "on" : "off" }] }
  },
}))

beforeEach(() => {
  vi.stubEnv("CONTACT_IP_PROOF_SECRET", "test-next-secret")
  state.inboxEnabled = true
  state.setupReads = 0
  state.secretMissing = false
  state.locale = "en"
  state.defaultLocale = "en"
  state.submission = {
    _id: "s1", createdAt: Date.UTC(2026, 10, 26, 15, 0), notifyStatus: "failed", notifyError: "email_not_configured",
    notifyAttempts: 0, payload: { name: "Ada", email: "ada@example.test", message: "Hello there, a quote please." },
  }
})

test.each(["en", "fr"] as const)("Inbox page title and heading use the sidebar name in %s", async (locale) => {
  state.locale = locale
  const title = messagesFor().submissionsRoute.title
  await expect(generateMetadata()).resolves.toEqual({ title })
  const view = render(await SubmissionsPage())
  expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument()
  expect(view.container.textContent).toBe(title)
})

test.each(["en", "fr"] as const)("a message whose email was not sent shows one plain fix in %s", async (locale) => {
  state.locale = locale
  const m = messagesFor().submissionsRoute
  const view = render((await SubmissionDetailPage({ params: Promise.resolve({ id: "s1" }) }))!)
  expect(screen.getByRole("heading", { level: 1, name: m.detail.title.replace("{name}", "Ada") })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: `← ${m.title}` })).toHaveAttribute("href", "/admin/submissions")
  expect(screen.getByText(m.status.failed)).toBeInTheDocument()
  expect(screen.getByText(m.reason.emailNotConfigured)).toBeInTheDocument()
  const replyLabel = locale === "fr" ? "Répondre depuis votre messagerie" : "Reply in your email app"
  expect(m.reply).toBe(replyLabel)
  expect(screen.getByRole("link", { name: replyLabel })).toHaveAttribute("href", "mailto:ada@example.test")
  for (const key of ["from", "received", "status", "attempts", "sourcePage", "sourceLocale", "message"] as const) {
    expect(screen.getAllByText(m.detail[key]).length).toBeGreaterThan(0)
  }
  expect(view.container.textContent).not.toMatch(/email_not_configured|\bfailed\b|Submissions/)
  expect(view.container.querySelector('[data-variant="destructive"]')).toBeNull()
})

test.each(["en", "fr"] as const)("the %s Inbox detail shows module-off recovery for both stop reasons", async (locale) => {
  state.locale = locale
  for (const [code, key] of [["provider_off", "providerOff"], ["email_off", "emailOff"]] as const) {
    state.submission = { ...(state.submission as Record<string, unknown>), notifyError: code }
    const view = render((await SubmissionDetailPage({ params: Promise.resolve({ id: "s1" }) }))!)
    expect(screen.getByText(messagesFor().submissionsRoute.reason[key])).toBeInTheDocument()
    expect(screen.queryByText(messagesFor().submissionsRoute.reason.other)).not.toBeInTheDocument()
    view.unmount()
  }
})

test.each([
  ["/en/contact", "en", "en", "/contact"],
  ["/fr/contact", "fr", "en", "/fr/contact"],
  ["/fr/contact", "fr", "fr", "/contact"],
  ["/contact", "en", "en", "/contact"],
  ["/contact", "en", "fr", "/contact"],
])("Inbox displays %s (%s, default %s) as %s", async (sourcePath, sourceLocale, defaultLocale, expected) => {
  state.defaultLocale = defaultLocale
  state.submission = { ...(state.submission as Record<string, unknown>), sourcePath, sourceLocale }
  render((await SubmissionDetailPage({ params: Promise.resolve({ id: "s1" }) }))!)
  expect(screen.getByText(expected, { selector: "dd" })).toBeInTheDocument()
  if (sourcePath !== expected) expect(screen.queryByText(sourcePath, { exact: true })).not.toBeInTheDocument()
})

afterEach(() => vi.unstubAllEnvs())

test.each(["en", "fr"] as const)("Inbox setup lines name the action and disappear when corrected (%s)", async (locale) => {
  state.locale = locale
  const m = messagesFor().submissionsRoute.setup
  vi.stubEnv("NODE_ENV", "production")
  vi.stubEnv("VERCEL", undefined)
  vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", undefined)
  state.secretMissing = true
  const view = render(await SubmissionsPage())
  expect(screen.getByText(m.secretMissingHosted)).toBeInTheDocument()
  expect(screen.getByText(m.sharedLimit)).toBeInTheDocument()
  expect(screen.getByText(m.sharedLimit).closest('[role="alert"]')).toBeNull()
  state.secretMissing = false
  vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", "1")
  view.rerender(await SubmissionsPage())
  expect(screen.queryByText(m.secretMissingHosted)).not.toBeInTheDocument()
  expect(screen.queryByText(m.sharedLimit)).not.toBeInTheDocument()
})

test.each([["development", undefined], ["production", "1"]] as const)("no shared-budget notice in %s with Vercel=%s", async (mode, vercel) => {
  vi.stubEnv("NODE_ENV", mode)
  vi.stubEnv("VERCEL", vercel)
  vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", undefined)
  render(await SubmissionsPage())
  expect(screen.queryByText(en.submissionsRoute.setup.sharedLimit)).not.toBeInTheDocument()
})

test("Inbox-off leaves its layout notice in charge without reading guarded setup status", async () => {
  state.inboxEnabled = false
  expect(await SubmissionsPage()).toBeNull()
  expect(state.setupReads).toBe(0)
})

test.each([
  ["en", "production"], ["fr", "production"],
  ["en", "development"], ["fr", "development"],
  ["en", "test"], ["fr", "test"],
] as const)("Inbox secret notice checks both runtimes in %s / %s", async (locale, mode) => {
  vi.stubEnv("NODE_ENV", mode)
  state.locale = locale
  const m = messagesFor().submissionsRoute.setup
  expect(m.secretMissingHosted).toContain("docs/starter/operations.md")
  expect(m.secretMissingHosted).toContain("Repair a missing contact-form secret")
  expect(m.secretMissingHosted).not.toContain("Required Environment")
  expect(m.secretMissing).toContain("pnpm dev")
  const expected = mode === "production" ? m.secretMissingHosted : m.secretMissing
  const other = mode === "production" ? m.secretMissing : m.secretMissingHosted
  const view = render(await SubmissionsPage())
  for (const [convexMissing, nextMissing] of [[false, false], [true, false], [false, true], [true, true]]) {
    state.secretMissing = convexMissing
    vi.stubEnv("CONTACT_IP_PROOF_SECRET", nextMissing ? undefined : "test-next-secret")
    view.rerender(await SubmissionsPage())
    expect(screen.queryByText(expected) !== null).toBe(convexMissing || nextMissing)
    expect(screen.queryByRole("alert") !== null).toBe(convexMissing || nextMissing)
    if (convexMissing || nextMissing) {
      const alert = screen.getByRole("alert")
      expect(alert).toHaveTextContent(expected)
      expect(alert.tagName).toBe("DIV")
      expect(alert.className).toBe("rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm")
    }
    expect(screen.queryByText(other)).not.toBeInTheDocument()
    expect(view.container.textContent).not.toContain("test-next-secret")
  }
})

test.each([
  [undefined, undefined, true], [undefined, "0", true], [undefined, "abc", true],
  [undefined, "1", false], [undefined, "2", false],
  [undefined, "9007199254740992", true], ["1", undefined, false], ["true", undefined, true],
] as const)("production shared-budget notice matches trust: Vercel=%s hops=%s", async (vercel, hops, shared) => {
  vi.stubEnv("NODE_ENV", "production")
  vi.stubEnv("VERCEL", vercel)
  vi.stubEnv("FORMULACMS_TRUSTED_PROXY_HOPS", hops)
  render(await SubmissionsPage())
  expect(screen.queryByText(en.submissionsRoute.setup.sharedLimit) !== null).toBe(shared)
})

test.each([["en", "Delivery unknown"], ["fr", "Livraison incertaine"]] as const)("%s detail distinguishes unknown delivery from not sent", async (locale, label) => {
  state.locale = locale
  state.submission = { ...(state.submission as Record<string, unknown>), notifyError: "delivery_unknown" }
  render((await SubmissionDetailPage({ params: Promise.resolve({ id: "s1" }) }))!)
  expect(screen.getByText(label)).toBeInTheDocument()
})

test("the FR message header wraps a long sender name inside a phone screen", async () => {
  state.locale = "fr"
  state.submission = { ...(state.submission as Record<string, unknown>), payload: { name: LONG_SENDER_NAME, email: "mc@example.test", message: "Bonjour." } }
  render((await SubmissionDetailPage({ params: Promise.resolve({ id: "s1" }) }))!)
  const heading = screen.getByRole("heading", { level: 1, name: fr.submissionsRoute.detail.title.replace("{name}", LONG_SENDER_NAME) })
  expect(heading).toHaveClass("[overflow-wrap:anywhere]")
  expect(heading.parentElement).toHaveClass("min-w-0")
  expect(heading.parentElement?.parentElement).toHaveClass("flex", "flex-wrap", "items-start", "justify-between")
})

test.each([
  ["en", "The Inbox couldn’t load"],
  ["fr", "Impossible de charger la boîte de réception"],
] as const)("an Inbox that cannot load says so in %s, not that Redirects failed", async (locale, sentence) => {
  state.locale = locale
  const signal = vi.spyOn(console, "error").mockImplementation(() => {})
  render(await InboxLayout({ children: null }))
  const card = screen.getByRole("alert")
  expect(card).toHaveTextContent(sentence)
  expect(card).not.toHaveTextContent(/redirec/i)
  expect(signal.mock.calls.flat().join(" ")).toContain(MODULE_PARTICIPATION_FAILED)
  signal.mockRestore()
})
