// @vitest-environment node
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  fetchAuthQuery: vi.fn(),
  redirect: vi.fn(),
  safeIsAuthenticated: vi.fn(),
  headers: new Headers(),
}))

vi.mock("next/headers", () => ({ headers: async () => mocks.headers }))
// The real proxy runs before the shell; only the login library and the site
// settings behind it are stand-ins.
vi.mock("@/lib/auth/convexAuth", () => ({
  convexAuthNextjsProxy:
    (handler: (request: unknown, ctx: unknown) => unknown) =>
    (request: unknown) =>
      handler(request, { getToken: async () => null }),
}))
vi.mock("next-intl/middleware", () => ({ default: vi.fn() }))
vi.mock("@/lib/i18n/site-config", () => ({
  getSiteConfigState: async () => ({
    status: "ready",
    value: {
      onboardingCompletedAt: 1,
      enabledLocales: ["en"],
      defaultLocale: "en",
      languageVersion: 1,
    },
  }),
}))

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}))

vi.mock("@/lib/auth/server", () => ({
  fetchAuthQuery: mocks.fetchAuthQuery,
  safeIsAuthenticated: mocks.safeIsAuthenticated,
}))

// The live site: the Help route reads nothing (no local file, no request).
vi.mock("@/lib/assert-local-dev", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/assert-local-dev")>()),
  isLocalDevelopment: () => false,
}))

vi.mock("@/components/admin/admin-shell", () => ({
  AdminShell: ({ children }: { children: React.ReactNode }) => children,
}))

import { AuthenticatedAdminShell } from "@/components/admin/authenticated-admin-shell"
import { proxy } from "@/proxy"

/** The request headers that the server renders with, after the real proxy. */
async function open(path: string, sent: Record<string, string> = {}) {
  const response = await proxy(
    new NextRequest(`https://site.test${path}`, { headers: sent })
  )
  const prefix = "x-middleware-request-"
  mocks.headers = new Headers(
    [...response.headers]
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]): [string, string] => [
        name.slice(prefix.length),
        value,
      ])
  )
}

const owner = {
  ownerId: "owner-1",
  authId: "owner-auth-1",
  email: "owner@example.com",
  role: "admin" as const,
}

describe("AuthenticatedAdminShell", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.headers = new Headers()
    mocks.safeIsAuthenticated.mockResolvedValue(true)
    mocks.fetchAuthQuery.mockResolvedValue(owner)
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`)
    })
  })

  test("renders the owner shell after the durable owner check", async () => {
    const children = <p>Owner content</p>

    await expect(AuthenticatedAdminShell({ children })).resolves.toMatchObject({
      props: {
        children,
        aiHelpRouteData: { kind: "production" },
        moduleStateFailed: false,
      },
    })

    // The owner check, then the one module-state read the installed Help
    // participant needs; its route data is which engine answers Help.
    expect(mocks.fetchAuthQuery).toHaveBeenCalledTimes(2)
  })

  test("routes an unrelated signed-in identity away before rendering", async () => {
    mocks.fetchAuthQuery.mockResolvedValue(null)

    await expect(
      AuthenticatedAdminShell({ children: <p>Should stay hidden</p> })
    ).rejects.toThrow("redirect:/sign-in")
  })

  test("routes an unauthenticated request away without resolving owner state", async () => {
    mocks.safeIsAuthenticated.mockResolvedValue(false)

    await expect(
      AuthenticatedAdminShell({ children: <p>Should stay hidden</p> })
    ).rejects.toThrow("redirect:/sign-in")

    expect(mocks.fetchAuthQuery).not.toHaveBeenCalled()
  })

  // Real case: the first opening of the page editor took 109 seconds,
  // longer than the login token of the request lives.
  test("an ended token sends the page that was asked for along to the sign-in page", async () => {
    mocks.safeIsAuthenticated.mockResolvedValue(false)
    await open("/admin/pages/p1?locale=fr&tab=seo")

    await expect(AuthenticatedAdminShell({ children: null })).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent("/admin/pages/p1?locale=fr&tab=seo")}`
    )
  })

  test("a token that ends between the two checks keeps the page too", async () => {
    mocks.fetchAuthQuery.mockResolvedValue(null)
    await open("/admin/pages/p1")

    await expect(AuthenticatedAdminShell({ children: null })).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent("/admin/pages/p1")}`
    )
  })

  test("a header that the browser sends itself is overwritten", async () => {
    mocks.safeIsAuthenticated.mockResolvedValue(false)
    await open("/admin/pages", {
      "x-formulacms-admin-path": "https://evil.test/",
    })

    await expect(AuthenticatedAdminShell({ children: null })).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent("/admin/pages")}`
    )
  })
})
