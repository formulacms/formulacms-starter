import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { timeZoneLabel } from "@/lib/i18n/time-zone-search"
import { AccountPreferences } from "./account-preferences"

const mocks = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn(), toast: vi.fn() }))
vi.mock("convex/react", () => ({ useMutation: () => mocks.save }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toast } }))
beforeAll(() => { HTMLElement.prototype.scrollIntoView ??= vi.fn() })
const now = new Date("2026-12-04T12:00:00Z")
beforeEach(() => { vi.setSystemTime(now); vi.clearAllMocks(); mocks.save.mockResolvedValue(null) })
afterEach(() => { vi.useRealTimers() })
const current = { adminLocale: "en", timeZone: null, clock: "h23", dateStyle: "medium" } as const
const props = { current, siteTimeZone: "America/Toronto", timeZones: ["America/Toronto", "Europe/Paris"],
  localeOptions: [{ code: "en", label: "English" }, { code: "fr", label: "Français" }] }
async function choose(label: string, option: RegExp | string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name: option }))
}

async function chooseZone(label: string, option: RegExp) {
  fireEvent.keyDown(screen.getByRole("button", { name: label }), { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name: option }))
}

test.each(["en", "fr"] as const)("%s one Save writes language and all display values then refreshes", async (locale) => {
  const messages = locale === "en" ? en : fr
  const t = messages.settings.account
  render(<AccountPreferences {...props} current={{ ...current, adminLocale: locale }} />, { locale })
  const save = screen.getByRole("button", { name: messages.settings.common.save })
  expect(screen.getAllByRole("button", { name: messages.settings.common.save })).toHaveLength(1)
  expect(save).toBeDisabled()
  for (const name of [t.adminLanguage, t.clock, t.dateFormat]) {
    expect(screen.getByRole("combobox", { name })).toBeEnabled()
  }
  // No "Default" row (owner, 2026-12-04): with no saved choice the site zone's row is shown.
  expect(screen.getByRole("button", { name: t.timeZone })).toHaveTextContent(`${timeZoneLabel(props.siteTimeZone, now).label} · ${props.siteTimeZone}`)
  await choose(t.adminLanguage, locale === "en" ? "Français" : "English")
  await chooseZone(t.timeZone, /Europe\/Paris/)
  await choose(t.clock, /12/)
  await choose(t.dateFormat, new RegExp(`^${t.dateLong.split(" (")[0]}`))
  expect(save).toBeEnabled()
  await act(async () => fireEvent.click(save))
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ adminLocale: locale === "en" ? "fr" : "en", timeZone: "Europe/Paris", clock: "h12", dateStyle: "long" })
  expect(mocks.refresh).toHaveBeenCalledOnce()
})

test.each(["en", "fr"] as const)("%s unchanged language is omitted and reverting edits disables Save", async (locale) => {
  const messages = locale === "en" ? en : fr
  const t = messages.settings.account
  render(<AccountPreferences {...props} current={{ ...current, adminLocale: locale }} />, { locale })
  const save = screen.getByRole("button", { name: messages.settings.common.save })
  await chooseZone(t.timeZone, /Europe\/Paris/)
  expect(save).toBeEnabled()
  // Picking the site zone's row means "no personal choice" again.
  await chooseZone(t.timeZone, /America\/Toronto/)
  expect(save).toBeDisabled()
  await choose(t.adminLanguage, locale === "en" ? "Français" : "English")
  expect(save).toBeEnabled()
  await choose(t.adminLanguage, locale === "en" ? "English" : "Français")
  expect(save).toBeDisabled()
  await chooseZone(t.timeZone, /Europe\/Paris/)
  await act(async () => fireEvent.click(save))
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ timeZone: "Europe/Paris", clock: "h23", dateStyle: "medium" })
})

test.each(["en", "fr"] as const)("%s refusal preserves choices and enables retry with a translated toast", async (locale) => {
  const messages = locale === "en" ? en : fr
  mocks.save.mockRejectedValue(new Error("offline"))
  render(<AccountPreferences {...props} current={{ ...current, adminLocale: locale }} />, { locale })
  await chooseZone(messages.settings.account.timeZone, /Europe\/Paris/)
  fireEvent.click(screen.getByRole("button", { name: messages.settings.common.save }))
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(messages.settings.common.failedSave))
  expect(mocks.refresh).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: messages.settings.common.save })).toBeEnabled()
  expect(screen.getByRole("button", { name: messages.settings.account.timeZone })).toHaveTextContent("Europe/Paris")
})

test("the selected language has neutral styling and a named popup", async () => {
  render(<AccountPreferences {...props} />)
  const trigger = screen.getByRole("combobox", { name: "Admin language" })
  expect(trigger).not.toHaveClass("bg-emerald-600")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  expect(await screen.findByRole("listbox", { name: "Admin language" })).toBeInTheDocument()
  expect(screen.getByRole("option", { name: "English", selected: true })).not.toHaveClass("bg-emerald-600")
})

test.each(["en", "fr"] as const)("%s time zone supports keyboard search, selection and Escape", async (locale) => {
  const t = (locale === "en" ? en : fr).settings.account
  render(<AccountPreferences {...props} current={{ ...current, adminLocale: locale }} />, { locale })
  const trigger = screen.getByRole("button", { name: t.timeZone })
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  const input = await screen.findByRole("combobox", { name: t.searchTimeZones })
  fireEvent.change(input, { target: { value: "Paris" } })
  expect(screen.getByRole("option", { name: /Paris.*Europe\/Paris/ })).toBeInTheDocument()
  fireEvent.keyDown(input, { key: "End" })
  fireEvent.keyDown(input, { key: "Home" })
  fireEvent.keyDown(input, { key: "Enter" })
  expect(trigger).toHaveTextContent("Europe/Paris")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  const reopened = await screen.findByRole("combobox", { name: t.searchTimeZones })
  fireEvent.change(reopened, { target: { value: "nothing matches" } })
  expect(screen.getByText(t.noTimeZoneMatches)).toBeInTheDocument()
  expect(reopened).not.toHaveAttribute("aria-activedescendant")
  fireEvent.keyDown(reopened, { key: "Escape" })
  expect(trigger).toHaveFocus()
})

test.each(["en", "fr"] as const)("%s has no Default row, and picking the site zone clears a saved zone", async (locale) => {
  const messages = locale === "en" ? en : fr
  const t = messages.settings.account
  render(<AccountPreferences {...props} current={{ ...current, adminLocale: locale, timeZone: "Europe/Paris" }} />, { locale })
  const trigger = screen.getByRole("button", { name: t.timeZone })
  expect(trigger).toHaveTextContent("Paris (UTC+1) · Europe/Paris")
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  await screen.findByRole("combobox", { name: t.searchTimeZones })
  const options = screen.getAllByRole("option")
  expect(options).toHaveLength(2)
  expect(options[0]).toHaveTextContent(/Paris \(UTC\+1\).*Europe\/Paris/)
  expect(options[1]).toHaveTextContent(/Toronto \(UTC−5\).*America\/Toronto/)
  expect(screen.queryByRole("option", { name: /Default|Par défaut/ })).toBeNull()
  fireEvent.click(screen.getByRole("option", { name: /America\/Toronto/ }))
  expect(trigger).toHaveTextContent("Toronto (UTC−5) · America/Toronto")
  await act(async () => fireEvent.click(screen.getByRole("button", { name: messages.settings.common.save })))
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({ timeZone: null, clock: "h23", dateStyle: "medium" })
})
