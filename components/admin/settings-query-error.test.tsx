import { Component, type ReactNode } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"

// B162: a failed Settings query shows a local error with Try again, in place
// of the form when nothing was read, beside the kept form after a success.
const mocks = vi.hoisted(() => ({
  failing: new Set<string>(),
  stable: new Map<string, { json: string; data: unknown }>(),
}))

// Only `convex/react` is mocked, inline, so this file runs unchanged on the
// base commit.
vi.mock("convex/react", () => {
  const answer = (reference: unknown, args?: unknown): unknown => {
    const name = getFunctionName(reference as never)
    if (args === "skip") return undefined
    if (mocks.failing.has(name)) throw new Error("Query timed out")
    if (name === "cms/settings:getSettings") {
      return { siteName: "My site", siteUrl: "https://example.com", defaultLocale: "en", enabledLocales: ["en"] }
    }
    if (name === "cms/settings:getBrandingUrls") return { logo: null, favicon: null, og: null }
    if (name === "cms/owner:getOwnerSession") return { ownerId: "owner-1", role: "admin" }
    if (name === "cms/revalidate:getRevalidationHealth") {
      return {
        updateState: "ok",
        unconfigured: false,
        recentAttempts: [],
        consecutiveFailureCount: 0,
        consecutiveFailureCountCapped: false,
      }
    }
    throw new Error(`Unexpected query: ${name}`)
  }
  return {
    useQuery: answer,
    useQuery_experimental: ({ query, args }: { query: unknown; args: unknown }) => {
      let data: unknown
      try {
        data = answer(query, args)
      } catch (error) {
        return { status: "error", error }
      }
      if (data === undefined) return { status: "pending" }
      const key = `${getFunctionName(query as never)}:${JSON.stringify(args)}`
      const json = JSON.stringify(data)
      const known = mocks.stable.get(key)
      if (known?.json === json) return { status: "success", data: known.data }
      mocks.stable.set(key, { json, data })
      return { status: "success", data }
    },
    useMutation: () => vi.fn(),
    useAction: () => vi.fn(),
  }
})
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: () => ({ state: "off" }),
}))
vi.mock("@/app/(core)/admin/(authenticated)/settings/actions", () => ({
  issueContactIpProofPairingForSettings: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("./media-picker", () => ({ MediaPicker: () => null }))

import { GeneralSettings } from "./general-settings"

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <p>Boundary caught an error</p> : this.props.children
  }
}

function renderGeneral(locale: "en" | "fr") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "fr" ? fr : en}>
      <Boundary>
        <GeneralSettings />
      </Boundary>
    </NextIntlClientProvider>
  )
}

const copy = en.inventory.adminError

beforeEach(() => {
  mocks.failing.clear()
  mocks.stable.clear()
})

describe("B162 Settings survives a query error", () => {
  test.each(["en", "fr"] as const)(
    "T2 %s: a failed settings read shows only the local error, and nothing throws",
    (locale) => {
      const messages = locale === "fr" ? fr : en
      const localized = messages.inventory.adminError
      mocks.failing.add("cms/settings:getSettings")
      renderGeneral(locale)
      expect(screen.queryByText("Boundary caught an error")).not.toBeInTheDocument()
      expect(screen.getByRole("heading", { level: 1, name: messages.settings.general.title }))
        .toBeInTheDocument()
      expect(screen.getByText(localized.partFailed).closest("[role=alert]")).not.toBeNull()
      expect(screen.queryByText(localized.changesSafe)).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: localized.retry })).toBeInTheDocument()
    }
  )

  test("T2 a failed branding read keeps the form and shows the error in its section", () => {
    mocks.failing.add("cms/settings:getBrandingUrls")
    renderGeneral("en")
    expect(screen.queryByText("Boundary caught an error")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Site name")).toHaveValue("My site")
    expect(screen.getByText(copy.partFailed)).toBeInTheDocument()
    expect(screen.queryByText(copy.changesSafe)).not.toBeInTheDocument()
  })

  // Review 1, P2, and the guard over every Settings > General reader: a
  // success, then an error for the same args, keeps the form and the owner's
  // typing, and shows the local error with Try again beside it.
  test.each([
    "cms/settings:getSettings",
    "cms/settings:getBrandingUrls",
    "cms/revalidate:getRevalidationHealth",
  ])("guard: %s failing after a success keeps the form and offers Try again", (name) => {
    renderGeneral("en")
    fireEvent.change(screen.getByLabelText("Site name"), { target: { value: "Typed name" } })
    expect(screen.queryByRole("button", { name: copy.retry })).not.toBeInTheDocument()

    mocks.failing.add(name)
    fireEvent.change(screen.getByLabelText("Site name"), { target: { value: "Typed name again" } })

    expect(screen.queryByText("Boundary caught an error")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Site name")).toHaveValue("Typed name again")
    const errors = screen.getAllByText(copy.partFailed)
    // The health read feeds two parts: the update row and the update checks.
    expect(errors).toHaveLength(name === "cms/revalidate:getRevalidationHealth" ? 2 : 1)
    for (const error of errors) expect(error.closest("[role=alert]")).not.toBeNull()
    expect(screen.getAllByRole("button", { name: copy.retry })).toHaveLength(errors.length)
  })
})
