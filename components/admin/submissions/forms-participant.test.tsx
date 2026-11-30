import { render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"

/**
 * FR2b row F / rev2 row N.1: with a Forms participant bound, the sidebar lists
 * Submissions and the participant owns the unread count. Without a Forms
 * catalog module, composing its navigation item fails closed.
 */

const mocks = vi.hoisted(() => ({
  owner: null as { ownerId: string; authId: string; email: string } | null,
  useQuery: vi.fn(),
}))

vi.mock("@/components/admin/contributions/forms", async () => {
  const { FORMS_BROWSER_PARTICIPANT } = await import("./forms-participant")
  return { ADMIN_FORMS_BROWSER_BINDING: FORMS_BROWSER_PARTICIPANT }
})


vi.mock("../admin-module-state-provider", () => ({ useModuleGate: () => ({ state: "on" }) }))

vi.mock("convex/react", () => ({ useQuery: mocks.useQuery }))

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => ({ get: () => null }),
}))

import { NextIntlClientProvider } from "next-intl"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

vi.mock("@/lib/auth/client", () => ({
  useSignOut: () => vi.fn(),
}))

import { composeAdminNavigation } from "../navigation"
import { AdminSidebar } from "../sidebar"
import { FORMS_BROWSER_PARTICIPANT } from "./forms-participant"

function renderSidebar(locale: "en" | "fr" = "en") {
  return render(<NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr}><AdminSidebar /></NextIntlClientProvider>)
}

function countsArgs() {
  return mocks.useQuery.mock.calls.find(
    ([reference]) =>
      getFunctionName(reference) === "cms/formSubmissions:getCounts"
  )?.[1]
}

describe("Forms admin participant (FR2b row F)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.owner = {
      ownerId: "owner-1",
      authId: "owner-1",
      email: "owner@example.com",
    }
    mocks.useQuery.mockImplementation((reference, args) => {
      const name = getFunctionName(reference)
      if (args === "skip") return undefined
      if (name === "cms/owner:getOwnerSession") return mocks.owner
      if (name === "cms/formSubmissions:getCounts") {
        return { total: 3, unread: 2, failed: 0 }
      }
      return undefined
    })
  })

  test("the owner sees the Submissions link and its unread badge", () => {
    renderSidebar()

    expect(screen.getByText("Inbox")).toBeInTheDocument()
    expect(countsArgs()).toEqual({})
    expect(screen.getByLabelText("2 unread messages")).toBeInTheDocument()
  })

  test("the Inbox link and unread count are localized in French", () => {
    renderSidebar("fr")
    expect(screen.getByText("Boîte de réception")).toBeInTheDocument()
    expect(screen.getByLabelText("2 messages non lus")).toBeInTheDocument()
  })

  test("the unread count stays off the wire for a non-owner", () => {
    mocks.owner = null
    renderSidebar()

    expect(countsArgs()).toBe("skip")
    expect(screen.queryByLabelText("2 unread messages")).not.toBeInTheDocument()
  })

  test("composing the item without a Forms catalog module fails closed", async () => {
    const { MODULE_CATALOG } = await vi.importActual<
      typeof import("@/lib/modules/catalog")
    >("@/lib/modules/catalog")
    expect(() =>
      composeAdminNavigation(
        [FORMS_BROWSER_PARTICIPANT.navigationItem],
        MODULE_CATALOG.filter((module) => module.id !== "inbox")
      )
    ).toThrow('Module "inbox" cannot contribute "admin.navigation".')
  })
})
