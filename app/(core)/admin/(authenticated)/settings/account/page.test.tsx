import { fireEvent, screen, within } from "@testing-library/react"
import { beforeAll, beforeEach, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import AccountSettingsPage from "./page"

const mocks = vi.hoisted(() => ({ locale: "en" as "en" | "fr", save: vi.fn(), refresh: vi.fn() }))
vi.mock("next-intl/server", () => ({
  getLocale: async () => mocks.locale,
  getTranslations: async () => (key: keyof typeof en.settings.account) => (mocks.locale === "en" ? en : fr).settings.account[key],
}))
vi.mock("@/lib/i18n/admin-locale", () => ({
  resolveAdminPreferences: async () => ({ locale: mocks.locale, timeZone: "America/Toronto", clock: "h23", dateStyle: "medium", savedTimeZone: null, siteTimeZone: "America/Toronto" }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock("convex/react", () => ({ useMutation: () => mocks.save }))
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }))
beforeAll(() => { HTMLElement.prototype.scrollIntoView ??= vi.fn() })
beforeEach(() => { vi.clearAllMocks(); mocks.save.mockResolvedValue(null) })

test.each(["en", "fr"] as const)("%s Account defaults to Preferences, with the password form only in its tab", async (locale) => {
  mocks.locale = locale
  const messages = locale === "en" ? en : fr
  const t = messages.settings.account
  render(await AccountSettingsPage(), { locale })
  expect(screen.getByRole("heading", { name: t.title })).toBeInTheDocument()
  expect(screen.getAllByRole("tab")).toHaveLength(2)
  expect(screen.getByRole("tab", { name: t.tabPreferences })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByRole("tab", { name: t.tabPassword })).toHaveAttribute("aria-selected", "false")
  const panel = within(screen.getByRole("tabpanel", { name: t.tabPreferences }))
  for (const name of [t.adminLanguage, t.clock, t.dateFormat]) expect(panel.getByRole("combobox", { name })).toBeInTheDocument()
  expect(panel.getByRole("button", { name: t.timeZone })).toBeInTheDocument()
  expect(panel.getByRole("button", { name: messages.settings.common.save })).toBeDisabled()
  expect(screen.queryByLabelText(t.currentPassword, { exact: true })).not.toBeInTheDocument()
  fireEvent.keyDown(panel.getByRole("combobox", { name: t.adminLanguage }), { key: "ArrowDown" })
  expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["English", "Français"])
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" })
  fireEvent.mouseDown(screen.getByRole("tab", { name: t.tabPassword }), { button: 0, ctrlKey: false })
  const password = within(screen.getByRole("tabpanel", { name: t.tabPassword }))
  for (const label of [t.currentPassword, t.newPassword, t.confirmPassword]) expect(password.getByLabelText(label, { exact: true })).toBeInTheDocument()
  expect(password.getByRole("button", { name: t.changePassword })).toBeDisabled()
  expect(screen.queryByRole("button", { name: messages.settings.common.save })).not.toBeInTheDocument()
  expect(mocks.save).not.toHaveBeenCalled()
})
