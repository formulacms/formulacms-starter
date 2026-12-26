const moduleTestGate = vi.hoisted(() => ({ state: "on" }))
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: () => ({ state: moduleTestGate.state }),
}))
import {
  act,
  fireEvent,
  render as renderWithTestingLibrary,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime"
import { LeaveGuardProvider, useRegisterLeaveGuard } from "./leave-guard"
import { AdminSidebar } from "./sidebar"

const mocks = vi.hoisted(() => ({
  archived: undefined as string[] | undefined,
  pathname: "/admin",
  owner: null as {
    ownerId: string
    authId: string
    email: null
    displayName: string
    username: string | null
  } | null,
  push: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(),
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
}))

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  useSearchParams: () => ({ get: () => null }),
}))

vi.mock("@/lib/auth/client", () => ({
  useSignOut: () => mocks.signOut,
}))

describe("AdminSidebar submission authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    moduleTestGate.state = "on"
    mocks.archived = undefined
    mocks.pathname = "/admin"
    mocks.owner = {
      ownerId: "owner-1",
      authId: "owner-1",
      email: null,
      displayName: "Ada Owner",
      username: "ada",
    }
    mocks.useQuery.mockImplementation((reference, args) => {
      const name = getFunctionName(reference)
      if (args === "skip") return undefined
      if (name === "cms/owner:getOwnerSession") {
        return mocks.owner
      }
      if (name === "cms/formSubmissions:getCounts") {
        return { total: 3, unread: 2, failed: 0 }
      }
      if (name.endsWith("getArchivedContentTypes")) {
        return mocks.archived
      }
      return undefined
    })
  })

  test.each(["loading", "off", "error"])("Inbox %s hides its entry and never queries counts", (gate) => {
    moduleTestGate.state = gate
    renderSidebar()

    expect(screen.queryByRole("link", { name: "Inbox" })).not.toBeInTheDocument()
    expect(
      mocks.useQuery.mock.calls.some(
        ([reference, args]) =>
          getFunctionName(reference) === "cms/formSubmissions:getCounts" && args !== "skip"
      )
    ).toBe(false)
    expect(screen.queryByLabelText("2 unread messages")).not.toBeInTheDocument()
  })

  test.each([
    ["en", "Inbox", "2 unread messages"],
    ["fr", "Boîte de réception", "2 messages non lus"],
  ] as const)("Inbox on shows its entry and owner unread count (%s)", (locale, label, unread) => {
    renderSidebar(locale)

    expect(screen.getByRole("link", { name: new RegExp(label) })).toBeInTheDocument()
    expect(screen.getByLabelText(unread)).toBeInTheDocument()
    expect(mocks.useQuery.mock.calls.some(
      ([reference, args]) =>
        getFunctionName(reference) === "cms/formSubmissions:getCounts" && args !== "skip"
    )).toBe(true)
  })

  test("the owner sees the core navigation", () => {
    renderSidebar()

    expect(screen.getByText("Content")).toBeInTheDocument()
    expect(screen.getByText("Archive")).toBeInTheDocument()
  })

  test("shows one Content entry instead of individual content types", () => {
    renderSidebar()

    expect(screen.getByText("Content")).toBeInTheDocument()
    expect(screen.queryByText("Posts")).not.toBeInTheDocument()
    expect(screen.queryByText("Reference")).not.toBeInTheDocument()
  })

  test("shows the fixed Admin identity with the owner's username", () => {
    renderSidebar()

    expect(screen.getByText("Admin")).toBeInTheDocument()
    expect(screen.getByText("ada")).toBeInTheDocument()
    expect(screen.queryByText("Ada Owner")).not.toBeInTheDocument()
    expect(screen.queryByText("owner-1")).not.toBeInTheDocument()
  })

  test("does not render an identity for an unrelated signed-in account", () => {
    mocks.owner = null

    renderSidebar()

    expect(screen.queryByText("Admin")).not.toBeInTheDocument()
  })

  test.each([
    ["en", "/admin/menus", "Menus", "page", "formulacms", "Admin navigation"],
    ["fr", "/admin", "Tableau de bord", "page", "formulacms", "Navigation de l’administration"],
    ["en", "/admin/pages/123", "Content", "true", "formulacms", "Admin navigation"],
  ] as const)(
    "B400: the current link is marked for screen readers and the two landmarks have distinct names (%s %s)",
    (locale, pathname, current, token, asideName, navName) => {
      mocks.pathname = pathname
      renderSidebar(locale)

      expect(screen.getByRole("complementary", { name: asideName })).toBeInTheDocument()
      const nav = screen.getByRole("navigation", { name: navName })
      expect(asideName).not.toBe(navName)
      // The site's own menu is called "Main navigation" on the Menus screen.
      expect(navName).not.toMatch(/^(Main navigation|Navigation principale)$/)
      const links = within(nav).getAllByRole("link")
      expect(links.length).toBeGreaterThan(1)
      for (const link of links) {
        if (link.textContent === current)
          expect(link).toHaveAttribute("aria-current", token)
        else expect(link).not.toHaveAttribute("aria-current")
      }
      expect(within(nav).getByRole("link", { name: current })).toHaveAttribute("aria-current", token)
    }
  )

  test("renders the fixed identity and navigation in French", () => {
    renderSidebar("fr")

    expect(screen.getByText("Tableau de bord")).toBeInTheDocument()
    expect(screen.getByText("Administrateur")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Se déconnecter" })
    ).toBeInTheDocument()
  })
})

function renderSidebar(locale: "en" | "fr" = "en") {
  return renderWithTestingLibrary(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <AdminSidebar />
    </NextIntlClientProvider>
  )
}

test.each(["loading", "off", "on", "needs_setup", "error"])(
  "Redirects sidebar gate %s",
  (gate) => {
    moduleTestGate.state = gate
    renderSidebar()
    expect(screen.queryByRole("link", { name: "Redirects" }) !== null).toBe(
      gate === "on" || gate === "needs_setup"
    )
    expect(screen.getByRole("link", { name: "Content" })).toBeInTheDocument()
  }
)

test.each(["off", "error"])("reactive sidebar teardown on %s", (gate) => {
  moduleTestGate.state = "on"
  const view = renderSidebar()
  expect(screen.getByRole("link", { name: "Redirects" })).toBeInTheDocument()
  moduleTestGate.state = gate
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <AdminSidebar />
    </NextIntlClientProvider>
  )
  expect(
    screen.queryByRole("link", { name: "Redirects" })
  ).not.toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Content" })).toBeInTheDocument()
})

test("the fixed sidebar hides below md; the Sheet variant is content-fit and reports a link choice", () => {
  moduleTestGate.state = "on"
  const onNavigate = vi.fn()
  const view = renderSidebar()
  expect(screen.getAllByRole("complementary")[0]).toHaveClass(
    "fixed",
    "hidden",
    "md:flex",
    "w-60"
  )
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <AdminSidebar
        variant="sheet"
        onNavigate={onNavigate}
        headerAction={<button type="button">Hide sidebar</button>}
      />
    </NextIntlClientProvider>
  )
  const aside = screen.getAllByRole("complementary")[0]
  expect(aside).toHaveClass("w-fit", "h-full")
  for (const name of ["fixed", "hidden", "w-60"]) {
    expect(aside).not.toHaveClass(name)
  }
  expect(
    screen.getByRole("button", { name: "Hide sidebar" })
  ).toBeInTheDocument()
  const content = screen.getByRole("link", { name: "Content" })
  content.addEventListener("click", (event) => event.preventDefault())
  fireEvent.click(content)
  expect(onNavigate).toHaveBeenCalledTimes(1)
})

describe("B902: leaving an editor with unsaved changes", () => {
  const confirm = vi.fn()
  // What the Next `Link` itself calls when nothing stops it.
  const linkPush = vi.fn()

  function Editor({ unsaved }: { unsaved: boolean }) {
    useRegisterLeaveGuard(unsaved, confirm)
    return null
  }

  function renderBesideEditor(unsaved: boolean) {
    const router = { push: linkPush, prefetch: vi.fn() }
    renderWithTestingLibrary(
      <RouterContext.Provider value={router as never}>
        <NextIntlClientProvider locale="en" messages={en}>
          <LeaveGuardProvider>
            <AdminSidebar />
            <Editor unsaved={unsaved} />
          </LeaveGuardProvider>
        </NextIntlClientProvider>
      </RouterContext.Provider>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    linkPush.mockResolvedValue(true)
    mocks.signOut.mockResolvedValue(undefined)
  })

  test("a side-menu link asks first: Cancel stays, Confirm navigates", async () => {
    renderBesideEditor(true)
    const media = screen.getByRole("link", { name: "Media" })

    confirm.mockResolvedValueOnce(false)
    fireEvent.click(media)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    // Let the click handler finish before looking for what it must not do.
    await act(async () => {})
    expect(linkPush).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()

    confirm.mockResolvedValueOnce(true)
    fireEvent.click(media)
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/admin/media"))
    expect(linkPush).not.toHaveBeenCalled()
  })

  test("Sign out asks first: Cancel neither signs out nor navigates, Confirm does both", async () => {
    renderBesideEditor(true)
    const signOut = screen.getByRole("button", { name: "Sign out" })

    confirm.mockResolvedValueOnce(false)
    fireEvent.click(signOut)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    // Let the click handler finish before looking for what it must not do.
    await act(async () => {})
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(mocks.push).not.toHaveBeenCalled()

    confirm.mockResolvedValueOnce(true)
    fireEvent.click(signOut)
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/sign-in"))
    expect(mocks.signOut).toHaveBeenCalledTimes(1)
  })

  test("with nothing unsaved a link and Sign out ask no question", async () => {
    renderBesideEditor(false)
    fireEvent.click(screen.getByRole("link", { name: "Media" }))
    expect(linkPush).toHaveBeenCalledWith("/admin/media", expect.anything())
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1))
    expect(confirm).not.toHaveBeenCalled()
  })
})
