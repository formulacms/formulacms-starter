import { screen } from "@testing-library/react"
import { beforeAll, beforeEach, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import en from "@/messages/admin/en.json"
import { AccountPreferences } from "@/components/admin/settings/account-preferences"
import { timeZoneLabel } from "./time-zone-search"
import { resolveAdminPreferences } from "./admin-locale"

const mocks = vi.hoisted(() => ({ fetchAuthQuery: vi.fn(), getCachedSiteConfig: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ fetchAuthQuery: mocks.fetchAuthQuery }))
vi.mock("./site-config", () => ({ getCachedSiteConfig: mocks.getCachedSiteConfig }))
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }))
beforeAll(() => { HTMLElement.prototype.scrollIntoView ??= vi.fn() })
beforeEach(() => { mocks.fetchAuthQuery.mockReset(); mocks.getCachedSiteConfig.mockReset() })

// Review 2026-12-04: a stored site zone this runtime does not know (old row or
// direct data write) must never reach Account's formatting; it reads as none.
test.each([
  ["signed in", "not/a-zone", null],
  ["signed in", "not/a-zone", "Europe/Paris"],
  ["signed in", null, null],
  ["signed in", null, "Europe/Paris"],
  ["site fallback", "not/a-zone", null],
  ["site fallback", null, null],
] as const)("%s: stored site zone %s with personal zone %s renders Account", async (path, site, personal) => {
  if (path === "signed in") {
    mocks.fetchAuthQuery.mockResolvedValue({ adminLocale: "en", timeZone: personal, clock: "h12", dateStyle: "long", siteTimeZone: site, siteLocale: "en" })
  } else {
    mocks.fetchAuthQuery.mockRejectedValue(new Error("unauthenticated"))
    mocks.getCachedSiteConfig.mockResolvedValue({ defaultLocale: "en", timezone: site })
  }
  const preferences = await resolveAdminPreferences()
  expect(preferences.siteTimeZone).toBeNull()
  expect(preferences.savedTimeZone).toBe(path === "signed in" ? personal : null)
  render(
    <AccountPreferences
      current={{ adminLocale: "en", timeZone: preferences.savedTimeZone, clock: preferences.clock, dateStyle: preferences.dateStyle }}
      localeOptions={[{ code: "en", label: "English" }]}
      siteTimeZone={preferences.siteTimeZone}
      timeZones={["America/Toronto", "Europe/Paris"]}
    />,
    { locale: "en" },
  )
  const zone = screen.getByRole("button", { name: en.settings.account.timeZone })
  if (preferences.savedTimeZone) {
    expect(zone).toHaveTextContent(`${timeZoneLabel(preferences.savedTimeZone, new Date()).label} · ${preferences.savedTimeZone}`)
  }
})

test("a valid stored site zone is kept", async () => {
  mocks.fetchAuthQuery.mockResolvedValue({ adminLocale: "en", timeZone: null, clock: null, dateStyle: null, siteTimeZone: "America/Toronto", siteLocale: "en" })
  expect((await resolveAdminPreferences()).siteTimeZone).toBe("America/Toronto")
  mocks.fetchAuthQuery.mockRejectedValue(new Error("unauthenticated"))
  mocks.getCachedSiteConfig.mockResolvedValue({ defaultLocale: "en", timezone: "America/Toronto" })
  expect((await resolveAdminPreferences()).siteTimeZone).toBe("America/Toronto")
})
