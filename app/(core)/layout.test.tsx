import { readFileSync } from "node:fs"
import { act, cleanup, render, screen } from "@testing-library/react"
import { createTranslator } from "next-intl"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import CoreLayout from "./layout"

const getLocaleDirection = vi.hoisted(() => vi.fn(() => "ltr"))
const request = vi.hoisted(() => ({ locale: "en" as "en" | "fr" }))
const dictionaries = { en, fr }
beforeEach(() => {
  request.locale = "en"
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  toast.dismiss()
  vi.unstubAllGlobals()
})

vi.mock("next-intl/server", () => ({
  getLocale: async () => request.locale,
  getMessages: async () => dictionaries[request.locale],
  getTranslations: async (namespace: "accessibility") =>
    createTranslator({
      locale: request.locale,
      messages: dictionaries[request.locale],
      namespace,
    }),
}))
vi.mock("@/lib/i18n/config", () => ({ getLocaleDirection }))
vi.mock("@/lib/auth/convexAuth", () => ({
  ConvexAuthNextjsServerProvider: ({
    children,
  }: {
    children: React.ReactNode
  }) => children,
}))
vi.mock("@/components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/components/development-instance-badge", () => ({
  DevelopmentInstanceBadge: () => null,
}))
vi.mock("@/components/hydration-extension-attribute-cleanup", () => ({
  HydrationExtensionAttributeCleanup: () => null,
}))
vi.mock("@/lib/fonts", () => ({ fontClassName: "test-font" }))

describe("core document locale", () => {
  test("uses English language and direction for an effective English admin locale", async () => {
    const document = await CoreLayout({ children: <main>Account</main> })
    expect(document.type).toBe("html")
    expect(document.props.lang).toBe("en")
    expect(document.props.dir).toBe("ltr")
    expect(getLocaleDirection).toHaveBeenCalledWith("en")
  })
  test("French admin layout exposes localized notification and toast close names", async () => {
    request.locale = "fr"
    // ThemeProvider is mocked, so the themed Toaster falls back to "system"
    // and Sonner reads the colour-scheme media query, absent in jsdom.
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    const document = await CoreLayout({ children: <main>Owner content</main> })
    expect(document.props.lang).toBe("fr")
    // Render the actual layout children without nesting html/body inside the
    // jsdom test container. Sonner itself remains the installed real component.
    render(document.props.children.props.children)
    expect(
      screen.getByRole("region", { name: /^Notifications/ })
    ).toBeInTheDocument()
    act(() => {
      toast("Owner notification", { duration: Infinity })
    })
    expect(
      await screen.findByRole("button", { name: "Fermer la notification" })
    ).toBeInTheDocument()
    expect(screen.getByText("Owner notification")).toBeInTheDocument()
  })
})

describe("grey disabled controls are admin-only", () => {
  test("the core shell (admin, setup, sign-in) marks its body; the public layout never does", async () => {
    const document = await CoreLayout({ children: <main>Account</main> })
    const body = document.props.children
    expect(body.type).toBe("body")
    expect(body.props["data-admin-ui"]).toBeDefined()
    // Portals (menus, dialogs) mount under the body, so they inherit the scope.
    expect(
      readFileSync("app/(public)/[locale]/layout.tsx", "utf8")
    ).not.toContain("data-admin-ui")
  })

  test("every grey-disabled rule is scoped to [data-admin-ui] and uses design tokens", () => {
    const css = readFileSync("app/globals.css", "utf8")
    const start = css.indexOf("/* admin-disabled:start */")
    const end = css.indexOf("/* admin-disabled:end */")
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const block = css.slice(start, end)
    const selectors = block
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("}")
      .filter((rule) => rule.includes("{"))
      .map((rule) => rule.slice(0, rule.indexOf("{")).trim())
    expect(selectors.length).toBeGreaterThan(2)
    for (const selector of selectors) {
      for (const part of selector.split(/,\s*/)) {
        expect(part).toMatch(/^\[data-admin-ui\]/)
      }
    }
    expect(block).toContain("var(--muted)")
    expect(block).toContain("var(--muted-foreground)")
    expect(block).toContain("cursor: not-allowed")
    expect(block).toContain("opacity: 1")
  })
})

function toastDuration(id: string | number) {
  const entry = toast.getHistory().find((item) => item.id === id)
  expect(entry).toBeDefined()
  return entry && "duration" in entry ? entry.duration : undefined
}

describe("shared toast lifetime policy", () => {
  test.each(["error", "warning"] as const)("%s persists by default and caller duration wins", (kind) => {
    const persistent = toast[kind]("Needs attention")
    expect(toastDuration(persistent)).toBe(Infinity)
    const explicit = toast[kind]("Timed by caller", { duration: 12000 })
    expect(toastDuration(explicit)).toBe(12000)
    const unspecified = toast[kind]("Unspecified duration", { duration: undefined })
    expect(toastDuration(unspecified)).toBe(Infinity)
  })

  test("ordinary messages retain the Toaster duration rather than a wrapper override", () => {
    const ids = [toast("Default"), toast.success("Success"), toast.info("Info"), toast.message("Message")]
    for (const id of ids) expect(toastDuration(id)).toBeUndefined()
  })
})

describe("shared toast forwarding seam", () => {
  test.each([
    "success", "info", "message", "loading", "dismiss", "custom", "promise",
    "getHistory", "getToasts",
  ] as const)("%s observes Sonner replacements after import and method capture", async (method) => {
    const sonnerToast = (await vi.importActual<typeof import("sonner")>("sonner")).toast
    const forward = toast[method] as (...args: unknown[]) => unknown
    const args = method === "getHistory" || method === "getToasts" ? []
      : method === "custom" ? [() => <span>Custom notification</span>]
      : method === "promise" ? [Promise.resolve("Done"), { success: "Done" }]
      : method === "dismiss" ? [123]
      : ["Notification", { id: 123 }]
    const result = method === "getHistory" || method === "getToasts" ? []
      : method === "promise" ? { unwrap: () => Promise.resolve("Done") }
      : 123
    const spy = vi.spyOn(sonnerToast, method).mockReturnValue(result as never)
    try {
      expect(forward(...args)).toBe(result)
      expect(spy).toHaveBeenCalledExactlyOnceWith(...args)
    } finally {
      spy.mockRestore()
    }
  })
})
