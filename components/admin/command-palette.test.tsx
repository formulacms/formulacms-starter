const moduleTestGate = vi.hoisted(() => ({ state: "on" }))
vi.mock("./admin-module-state-provider", () => ({
  useModuleGate: () => ({ state: moduleTestGate.state }),
}))
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import type { AdminPageLocale } from "@/convex/cms/publication"
import { AdminCommandPaletteProvider } from "./command-palette"

const mocks = vi.hoisted(() => ({
  archive: undefined as string[] | undefined,
  archiveThrows: false,
  owner: {
    ownerId: "owner-1",
    authId: "owner-1",
    email: "owner@example.com",
    role: "admin" as const,
  } as {
    ownerId: string
    authId: string
    email: string
    role: "admin"
  } | null,
  push: vi.fn(),
  pages: [] as Array<{
    _id: string
    localizedTitles: Record<string, string>
    localizedSlugs?: Record<string, string>
    locales: AdminPageLocale[]
    slug: string
    path?: string
    status: "draft" | "published" | "archived"
    pageType: "page"
    updatedAt: number
  }>,
  useQuery: vi.fn(),
}))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
}))

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}))

function paletteTree(locale: "en" | "fr" = "en") {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <AdminCommandPaletteProvider>
        <div>Child</div>
      </AdminCommandPaletteProvider>
    </NextIntlClientProvider>
  )
}

function renderPalette(locale: "en" | "fr" = "en") {
  return render(paletteTree(locale))
}

function pageLocale(
  locale: string,
  state: AdminPageLocale["state"],
  title?: string,
  path?: string | null
): AdminPageLocale {
  return {
    locale,
    state,
    title,
    path,
    draftGeneration: 1,
    publicGeneration: 1,
    releaseGeneration: 1,
  }
}

describe("AdminCommandPaletteProvider Content Type creation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    moduleTestGate.state = "on"
    mocks.archive = []
    mocks.archiveThrows = false
    mocks.pages = []
    mocks.owner = {
      ownerId: "owner-1",
      authId: "owner-1",
      email: "owner@example.com",
      role: "admin",
    }
    mocks.useQuery.mockImplementation((reference) => {
      const name = getFunctionName(reference)
      if (name === "cms/owner:getOwnerSession") {
        return mocks.owner
      }
      if (name.endsWith("getArchivedContentTypes")) {
        if (mocks.archiveThrows) throw new Error("archive unavailable")
        return mocks.archive
      }
      if (name === "cms/publication:listAdminPages") {
        return { page: mocks.pages, isDone: true, continueCursor: "" }
      }
      if (name === "cms/settings:getSiteConfig") {
        return { defaultLocale: "en", enabledLocales: ["en", "fr"] }
      }
      return undefined
    })
  })

  test("filters archived New commands after archive state is ready", async () => {
    // Page is the only type a starter ships, so archive it after the
    // palette has shown its New command with the archive state ready.
    const view = renderPalette()

    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /New page/i })
      ).toBeInTheDocument()
    })

    mocks.archive = ["page"]
    view.rerender(paletteTree())
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /New page/i })
      ).not.toBeInTheDocument()
    })
  })

  test("shows the server-built home address as a single slash", async () => {
    mocks.pages = [
      {
        _id: "home",
        slug: "home",
        path: "/",
        localizedTitles: { en: "Home" },
        locales: [pageLocale("en", "published", "Home", "/")],
        status: "published",
        pageType: "page",
        updatedAt: 1,
      },
    ]
    renderPalette()
    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    expect(await screen.findByText("/ · published")).toBeInTheDocument()
    expect(screen.queryByText("/home · published")).not.toBeInTheDocument()
  })

  test.each(["About us", "À propos", "about-us", "a-propos"])(
    "finds a page by its localized title or address: %s",
    async (query) => {
      mocks.pages = [
        {
          _id: "about",
          slug: "shared",
          path: "/about-us",
          localizedTitles: { en: "About us", fr: "À propos" },
          localizedSlugs: { en: "about-us", fr: "a-propos" },
          locales: [
            pageLocale("en", "published", "About us", "/about-us"),
            pageLocale("fr", "draft", "À propos", "/a-propos"),
          ],
          status: "published",
          pageType: "page",
          updatedAt: 1,
        },
      ]
      renderPalette("fr")
      fireEvent.click(
        screen.getByRole("button", { name: fr.commandPalette.open })
      )
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: query },
      })
      expect(
        await screen.findByRole("button", { name: /À propos/ })
      ).toBeInTheDocument()
    }
  )

  test("falls back to the site default title rather than object order", async () => {
    mocks.pages = [
      {
        _id: "about",
        slug: "shared",
        localizedTitles: { es: "Otro", en: "About us" },
        locales: [
          pageLocale("es", "draft", "Otro", "/otro"),
          pageLocale("en", "published", "About us", "/about-us"),
        ],
        status: "published",
        pageType: "page",
        updatedAt: 1,
      },
    ]
    renderPalette("fr")
    fireEvent.click(
      screen.getByRole("button", { name: fr.commandPalette.open })
    )
    expect(
      await screen.findByRole("button", { name: /About us/ })
    ).toBeInTheDocument()
    expect(screen.queryByText("Otro")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /About us/ }))
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/admin/pages/about?locale=en")
    )
  })

  test.each([
    ["published", fr.commandPalette.status.published],
    ["draft", fr.commandPalette.status.draft],
  ] as const)(
    "keeps the French row and destination consistent when French is %s",
    async (state, statusLabel) => {
      mocks.pages = [
        {
          _id: "brunch",
          slug: "weekend-brunch",
          path: "/weekend-brunch",
          localizedTitles: { en: "Weekend brunch", fr: "Brunch du week-end" },
          localizedSlugs: { fr: "brunch-du-week-end" },
          locales: [
            pageLocale("en", "published", "Weekend brunch", "/weekend-brunch"),
            pageLocale(
              "fr",
              state,
              "Brunch du week-end",
              "/brunch-du-week-end"
            ),
          ],
          status: "published",
          pageType: "page",
          updatedAt: 1,
        },
      ]
      renderPalette("fr")
      fireEvent.keyDown(window, { key: "k", ctrlKey: true })
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Weekend brunch" },
      })
      const row = await screen.findByRole("button", {
        name: /Brunch du week-end/,
      })
      expect(row).toHaveTextContent(`/fr/brunch-du-week-end · ${statusLabel}`)
      expect(row).not.toHaveTextContent("/weekend-brunch")
      if (state === "draft")
        expect(row).not.toHaveTextContent(fr.commandPalette.status.published)
      fireEvent.click(row)
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith("/admin/pages/brunch?locale=fr")
      )
    }
  )

  test("opens an English-only result in English from the French admin", async () => {
    mocks.pages = [
      {
        _id: "imported",
        slug: "imported-spring-menu",
        path: "/imported-spring-menu",
        localizedTitles: { en: "Imported spring menu" },
        locales: [
          pageLocale(
            "en",
            "published",
            "Imported spring menu",
            "/imported-spring-menu"
          ),
          pageLocale("fr", "not_translated"),
        ],
        status: "published",
        pageType: "page",
        updatedAt: 1,
      },
    ]
    renderPalette("fr")
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Imported spring menu" },
    })
    const row = await screen.findByRole("button", {
      name: /Imported spring menu/,
    })
    expect(row).toHaveTextContent(
      `/imported-spring-menu · ${fr.commandPalette.status.published}`
    )
    fireEvent.click(row)
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/admin/pages/imported?locale=en")
    )
  })

  test.each([undefined, null])(
    "does not borrow an English address when the French path is %s",
    async (path) => {
      mocks.pages = [
        {
          _id: "brunch",
          slug: "weekend-brunch",
          path: "/weekend-brunch",
          localizedTitles: { en: "Weekend brunch", fr: "Brunch du week-end" },
          locales: [
            pageLocale("en", "published", "Weekend brunch", "/weekend-brunch"),
            pageLocale("fr", "draft", "Brunch du week-end", path),
          ],
          status: "published",
          pageType: "page",
          updatedAt: 1,
        },
      ]
      renderPalette("fr")
      fireEvent.keyDown(window, { key: "k", ctrlKey: true })
      const row = await screen.findByRole("button", {
        name: /Brunch du week-end/,
      })
      expect(row).toHaveTextContent(fr.commandPalette.status.draft)
      expect(row).not.toHaveTextContent("/weekend-brunch")
    }
  )

  test("does not offer New commands while archive state is loading", async () => {
    mocks.archive = undefined
    renderPalette()

    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Dashboard/ })
      ).toBeInTheDocument()
    })
    expect(
      screen.queryByRole("button", { name: /New page/i })
    ).not.toBeInTheDocument()
  })

  test("keeps an actionable disabled entry when the archive query fails", async () => {
    mocks.archiveThrows = true
    renderPalette()

    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /New content unavailable/i })
      ).toBeDisabled()
    })
  })

  test("does not run the active command during IME composition", async () => {
    renderPalette()

    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    const input = await screen.findByRole("textbox", {
      name: "Search commands",
    })
    fireEvent.change(input, { target: { value: "new page" } })
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /New page/i })
      ).toBeVisible()
    })

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      isComposing: true,
    })
    input.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(mocks.push).not.toHaveBeenCalled()
  })

  test("runs the active command on ordinary Enter", async () => {
    renderPalette()

    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" })
    )
    const input = await screen.findByRole("textbox", {
      name: "Search commands",
    })
    fireEvent.change(input, { target: { value: "new page" } })
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /New page/i })
      ).toBeVisible()
    })

    fireEvent.keyDown(input, { key: "Enter", isComposing: false })

    await waitFor(() => {
      expect(mocks.push).toHaveBeenCalledWith(
        "/admin/pages/new?type=page"
      )
    })
  })

  test("renders navigation, search, creation, and page status in French", async () => {
    mocks.pages = [
      {
        _id: "page-1",
        localizedTitles: { fr: "Bonjour" },
        locales: [pageLocale("fr", "published", "Bonjour", "/bonjour")],
        slug: "bonjour",
        status: "published",
        pageType: "page",
        updatedAt: 1,
      },
    ]
    renderPalette("fr")

    fireEvent.click(
      screen.getByRole("button", { name: "Ouvrir la palette de commandes" })
    )

    const search = await screen.findByRole("textbox", {
      name: "Rechercher des commandes",
    })
    expect(search).toHaveAttribute(
      "placeholder",
      "Rechercher des pages, des actions ou des paramètres…"
    )
    expect(
      screen.getByRole("button", { name: /Tableau de bord/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: /Nouveau contenu : page/i,
      })
    ).toBeInTheDocument()
    expect(screen.getByText("/fr/bonjour · publié")).toBeInTheDocument()

    fireEvent.change(search, { target: { value: "aucune correspondance" } })
    expect(
      await screen.findByText("Aucune commande trouvée")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Essayez le titre d’une page, une section de l’administration ou le nom d’une action."
      )
    ).toBeInTheDocument()
  })
})

test.each(["loading", "off", "on", "needs_setup", "error"])(
  "Redirects palette gate %s",
  (gate) => {
    moduleTestGate.state = gate
    renderPalette()
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    expect(screen.queryByText("Redirects") !== null).toBe(
      gate === "on" || gate === "needs_setup"
    )
  }
)

test.each(["off", "error"])("reactive palette teardown on %s", (gate) => {
  moduleTestGate.state = "on"
  const view = renderPalette()
  fireEvent.keyDown(window, { key: "k", ctrlKey: true })
  expect(screen.getByText("Redirects")).toBeInTheDocument()
  moduleTestGate.state = gate
  view.rerender(
    <NextIntlClientProvider locale="en" messages={en}>
      <AdminCommandPaletteProvider>
        <div>Child</div>
      </AdminCommandPaletteProvider>
    </NextIntlClientProvider>
  )
  expect(screen.queryByText("Redirects")).not.toBeInTheDocument()
  expect(screen.getByText("Child")).toBeInTheDocument()
})
