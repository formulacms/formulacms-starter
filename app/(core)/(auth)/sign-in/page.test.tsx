import {
  act,
  fireEvent,
  render as renderWithTestingLibrary,
  screen,
  waitFor,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { NextIntlClientProvider } from "next-intl"
import { beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import SignInPage from "./page"

const mocks = vi.hoisted(() => ({
  owner: undefined as { established: boolean } | undefined,
  search: "",
  replace: vi.fn(),
  refresh: vi.fn(),
  signIn: vi.fn(),
  useQuery: vi.fn(),
  isAuthenticated: false,
  convex: { query: vi.fn() },
  // The router of Next.js is the same object in every render.
  router: {} as { replace: unknown; refresh: unknown },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(mocks.search),
}))

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

vi.mock("convex/react", () => ({
  useQuery: mocks.useQuery,
  useConvexAuth: () => ({
    isLoading: false,
    isAuthenticated: mocks.isAuthenticated,
  }),
  useConvex: () => mocks.convex,
}))

vi.mock("@/lib/auth/client", () => ({
  useUsernamePasswordSignIn: () => ({ signIn: mocks.signIn, pending: false }),
}))

function failed(userError: Record<string, unknown>) {
  return { status: "error", userError }
}

function renderPage(locale: "en" | "fr" = "en") {
  return renderWithTestingLibrary(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "fr" ? fr : en}
    >
      <SignInPage />
    </NextIntlClientProvider>
  )
}

describe("sign-in experience", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.owner = { established: true }
    mocks.router.replace = mocks.replace
    mocks.router.refresh = mocks.refresh
    mocks.search = ""
    mocks.isAuthenticated = false
    mocks.convex.query.mockResolvedValue({ role: "admin" })
    sessionStorage.clear()
    mocks.signIn.mockResolvedValue({ status: "complete" })
    mocks.useQuery.mockImplementation((reference) => {
      const name = getFunctionName(reference)
      if (name === "cms/owner:getOwnerEstablished") return mocks.owner
      return undefined
    })
  })

  test("does not show credentials while account status is loading", () => {
    mocks.owner = undefined

    renderPage()

    expect(
      screen.getByRole("heading", { name: "Checking this site" })
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument()
  })

  test("uses the sanitized owner-presence reader", () => {
    renderPage()

    expect(
      mocks.useQuery.mock.calls.map(([reference]) => getFunctionName(reference))
    ).toContain("cms/owner:getOwnerEstablished")
  })

  test("recovers after the sign-in service cannot be reached", async () => {
    mocks.signIn.mockResolvedValue(
      failed({ error: "OTHER_ERROR", cause: new Error("network unavailable") })
    )

    renderPage()

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t reach the sign-in service. Check your connection and try again."
    )
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
  })

  test("explains a genuinely fresh site without making sign-in a dead end", () => {
    mocks.owner = { established: false }

    renderPage()

    expect(
      screen.getByRole("heading", { name: "This site isn't set up yet" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Set up this site" })
    ).toHaveAttribute("href", "/setup")
    fireEvent.click(
      screen.getByRole("button", {
        name: "I already have an account — let me sign in",
      })
    )
    expect(screen.getByLabelText("Username")).toBeInTheDocument()
  })

  test.each(["USER_NOT_FOUND", "INVALID_CREDENTIALS", "PASSWORD_TOO_SHORT"])(
    "answers %s with one message that never says whether the username exists",
    async (error) => {
      mocks.signIn.mockResolvedValue(failed({ error, minimumLength: 10 }))

      renderPage()

      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "owner" },
      })
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "incorrect-password" },
      })
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Check your username and password."
      )
      expect(mocks.signIn).toHaveBeenCalledWith({
        username: "owner",
        password: "incorrect-password",
      })
      expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
    }
  )

  test("says how long to wait after too many attempts", async () => {
    mocks.signIn.mockResolvedValue(
      failed({ error: "RATE_LIMITED", retryAfterMs: 59_001 })
    )

    renderPage()

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "incorrect-password" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many attempts. Try again in 60 seconds."
    )
  })

  test.each([
    [
      "INVALID_CREDENTIALS",
      undefined,
      "Vérifiez votre nom d’utilisateur et votre mot de passe.",
    ],
    [
      "OTHER_ERROR",
      new ConvexError("English deployment diagnostic with internal details"),
      "Échec de la connexion. Réessayez.",
    ],
  ])(
    "French sign-in maps %s without leaking deployment prose and permits retry",
    async (error, cause, expected) => {
      mocks.signIn.mockResolvedValueOnce(failed({ error, cause }))
      renderPage("fr")
      fireEvent.change(screen.getByLabelText("Nom d’utilisateur"), {
        target: { value: "owner" },
      })
      fireEvent.change(screen.getByLabelText("Mot de passe"), {
        target: { value: "incorrect-password" },
      })
      fireEvent.click(screen.getByRole("button", { name: "Se connecter" }))
      expect(await screen.findByRole("alert")).toHaveTextContent(expected)
      expect(
        screen.queryByText(/English deployment diagnostic/)
      ).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Se connecter" })).toBeEnabled()
      fireEvent.click(screen.getByRole("button", { name: "Se connecter" }))
      await waitFor(() => {
        expect(mocks.signIn).toHaveBeenCalledTimes(2)
        expect(mocks.replace).toHaveBeenCalledWith("/admin")
        expect(mocks.refresh).toHaveBeenCalledOnce()
      })
    }
  )

  test("offers no Google sign-in, no password reset by email and no invitation line (ADR-0056)", () => {
    renderPage()

    expect(screen.queryByText(/Need access\?/)).not.toBeInTheDocument()

    expect(
      screen.queryByRole("button", { name: /Google/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Forgot password/ })
    ).not.toBeInTheDocument()
  })

  test("uses a safe next path and refreshes the authenticated app", async () => {
    mocks.search = "next=%2Fadmin%2Fpages"

    renderPage()

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith("/admin/pages")
      expect(mocks.refresh).toHaveBeenCalledOnce()
    })
  })

  // Real case: the page took longer to open than the login token lives.
  // The session is good, so the owner goes on to the page.
  describe("a person who arrives signed in", () => {
    const settle = () => act(async () => {})
    const form = () => screen.getByLabelText("Password")

    beforeEach(() => {
      mocks.isAuthenticated = true
      mocks.search = `next=${encodeURIComponent("/admin/pages/p1?locale=fr")}`
    })

    test("the owner goes on to the page they asked for", async () => {
      renderPage()
      await settle()

      expect(getFunctionName(mocks.convex.query.mock.calls[0]![0])).toBe(
        "cms/owner:getOwnerSession"
      )
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
        "/admin/pages/p1?locale=fr"
      )
    })

    test("the owner goes on once: sent back a second time, they get the form", async () => {
      renderPage().unmount()
      const first = renderPage()
      await settle()
      expect(mocks.replace).toHaveBeenCalledOnce()
      first.unmount()

      renderPage()
      await settle()
      expect(mocks.replace).toHaveBeenCalledOnce()
      expect(form()).toBeEnabled()
    })

    // Real case: Next.js sends a streamed redirect twice, in the browser at once
    // and as a reload of this page after a second. Going on before the reload
    // ended on the form in 1 of 12 openings.
    const reload = () => {
      const meta = document.createElement("meta")
      meta.httpEquiv = "refresh"
      meta.content = "1;url=/sign-in"
      document.head.append(meta)
      return () => meta.remove()
    }

    test("the owner goes on only after the reload that Next.js still has to make", async () => {
      const reloaded = reload()
      const first = renderPage()
      await settle()
      expect(mocks.convex.query).toHaveBeenCalledOnce()
      expect(mocks.replace).not.toHaveBeenCalled()
      first.unmount()
      reloaded()

      renderPage()
      await settle()
      expect(mocks.replace).toHaveBeenCalledOnce()
    })

    test.each([true, false])(
      "while the document still loads, it waits to see whether a reload comes (%s)",
      async (comes) => {
        const state = vi
          .spyOn(document, "readyState", "get")
          .mockReturnValue("loading")
        renderPage()
        await settle()
        expect(mocks.replace).not.toHaveBeenCalled()

        const reloaded = comes ? reload() : () => {}
        state.mockRestore()
        await act(async () => {
          document.dispatchEvent(new Event("DOMContentLoaded"))
        })
        reloaded()
        expect(mocks.replace).toHaveBeenCalledTimes(comes ? 0 : 1)
      }
    )

    // Real case: the first page was slow twice and left the form; the owner then
    // opens another slow page in the same tab.
    test("another page goes on by itself again; both pages in turn make no loop", async () => {
      const arrive = async (path: string) => {
        mocks.replace.mockClear()
        mocks.search = `next=${encodeURIComponent(path)}`
        const view = renderPage()
        await settle()
        const went = mocks.replace.mock.calls.map(([to]) => to)
        view.unmount()
        return went
      }
      expect(await arrive("/admin/pages/p1")).toEqual(["/admin/pages/p1"])
      expect(await arrive("/admin/pages/p1")).toEqual([])
      expect(await arrive("/admin/media")).toEqual(["/admin/media"])
      expect(await arrive("/admin/pages/p1")).toEqual([])
      expect(await arrive("/admin/media")).toEqual([])
    })

    test("a server that refuses with a new address each time makes no loop", async () => {
      for (let i = 0; i < 20; i++) {
        mocks.search = `next=${encodeURIComponent(`/admin?n=${i}`)}`
        const view = renderPage()
        await settle()
        view.unmount()
      }
      expect(mocks.replace.mock.calls.length).toBeLessThanOrEqual(5)
    })

    // Real case: the form is there for about a second before the answer comes.
    const input = (field: string, value: string, inputType?: string) => {
      const element = screen.getByLabelText(field) as HTMLInputElement
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(element, value)
      fireEvent(
        element,
        inputType
          ? new InputEvent("input", { bubbles: true, inputType })
          : new Event("input", { bubbles: true })
      )
    }
    const answerLater = () => {
      let answer: (owner: unknown) => void = () => {}
      mocks.convex.query.mockReturnValue(
        new Promise((resolve) => (answer = resolve))
      )
      return () => act(async () => answer({ role: "admin" }))
    }

    test.each(["insertText", "insertFromPaste", "deleteContentBackward"])(
      "a person who began to type (%s) keeps the form and the text",
      async (inputType) => {
        const answer = answerLater()
        renderPage()
        input("Username", "own", inputType)
        await answer()

        expect(mocks.replace).not.toHaveBeenCalled()
        expect(screen.getByLabelText("Username")).toHaveValue("own")
      }
    )

    test.each([undefined, "insertReplacementText"])(
      "a browser that fills in the saved login by itself (%s) is no typing",
      async (inputType) => {
        const answer = answerLater()
        renderPage()
        input("Username", "owner", inputType)
        input("Password", "saved", inputType)
        await answer()

        expect(mocks.replace).toHaveBeenCalledOnce()
      }
    )

    test("somebody who is not the owner gets the form", async () => {
      mocks.convex.query.mockResolvedValue(null)
      renderPage()
      await settle()

      expect(mocks.convex.query).toHaveBeenCalledOnce()
      expect(mocks.replace).not.toHaveBeenCalled()
      expect(form()).toBeEnabled()
    })

    test("the form stays when the owner check throws", async () => {
      mocks.convex.query.mockRejectedValue(
        new ConvexError("CMS_OWNER_UNAVAILABLE")
      )
      renderPage()
      await settle()

      expect(mocks.convex.query).toHaveBeenCalledOnce()
      expect(mocks.replace).not.toHaveBeenCalled()
      expect(form()).toBeEnabled()
    })

    test("the form stays when the browser cannot keep that it went on", async () => {
      const set = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new DOMException("denied", "SecurityError")
        })
      renderPage()
      await settle()
      set.mockRestore()

      expect(mocks.convex.query).toHaveBeenCalledOnce()
      expect(mocks.replace).not.toHaveBeenCalled()
      expect(form()).toBeEnabled()
    })

    test("right after signing out, a late answer about the owner changes nothing", async () => {
      let answer: (owner: unknown) => void = () => {}
      mocks.convex.query.mockReturnValue(
        new Promise((resolve) => (answer = resolve))
      )
      const view = renderPage()
      mocks.isAuthenticated = false
      view.rerender(
        <NextIntlClientProvider locale="en" messages={en}>
          <SignInPage />
        </NextIntlClientProvider>
      )
      await act(async () => answer({ role: "admin" }))

      expect(mocks.convex.query).toHaveBeenCalledOnce()
      expect(mocks.replace).not.toHaveBeenCalled()
      expect(form()).toBeEnabled()
    })

    test.each([
      "https://evil.test/admin",
      "//evil.test",
      "/\\evil.test",
      "/%09/evil.test".replace("%09", "\t"),
      "javascript:alert(1)",
      "admin/pages",
      "",
    ])("a next address that is not a page of this site (%j) opens the admin", async (next) => {
      mocks.search = `next=${encodeURIComponent(next)}`
      renderPage()
      await settle()

      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/admin")
    })
  })

  test.each([true, false])(
    "signed out, also at the first setup of a site (owner exists: %s): nobody goes on",
    async (established) => {
      mocks.owner = { established }
      mocks.search = "next=%2Fadmin%2Fpages"
      renderPage()
      await act(async () => {})

      expect(mocks.convex.query).not.toHaveBeenCalled()
      expect(mocks.replace).not.toHaveBeenCalled()
    }
  )

  test("renders the credential form in French", () => {
    renderPage("fr")

    expect(
      screen.getByRole("heading", { name: "Connexion" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Nom d’utilisateur")).toBeInTheDocument()
    expect(screen.getByLabelText("Mot de passe")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Se connecter" })
    ).toBeInTheDocument()
  })
})
