import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { NextIntlClientProvider } from "next-intl"
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { ConfirmProvider } from "@/components/providers/confirm-provider"
import en from "@/messages/admin/en.json"
import { AdminShell } from "./admin-shell"
import { MenuEditor } from "./menu/menu-editor"

const mocks = vi.hoisted(() => ({ push: vi.fn(), signOut: vi.fn() }))

// One object per query, as Convex keeps an unchanged result.
const results: Record<string, unknown> = {
  "cms/owner:getOwnerSession": { ownerId: "owner-1", username: "ada" },
  "cms/settings:getSiteConfig": {
    enabledLocales: ["en"],
    defaultLocale: "en",
  },
  "cms/menus:getConfiguredSiteUrl": "",
  "cms/menus:getCanonical": {
    slug: "primary",
    nav: [{ id: "first", label: { en: "First" } }],
    updatedAt: 1,
  },
}

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : results[getFunctionName(reference)],
  useQueries: () => ({}),
  useMutation: () => vi.fn(),
}))
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/menus/primary",
  useRouter: () => ({ push: mocks.push, refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock("@/lib/auth/client", () => ({ useSignOut: () => mocks.signOut }))
vi.mock("./command-palette", () => ({
  AdminCommandPaletteProvider: ({ children }: { children: React.ReactNode }) =>
    children,
  useRegisterAdminCommands: () => {},
}))
vi.mock("@/components/admin/contributions/authoring-tools", () => ({
  ADMIN_AUTHORING_TOOLS_BROWSER_BINDING: null,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

/** On a phone: change a label, open the sidebar sheet, choose `name`. */
async function askToLeave(role: "link" | "button", name: string) {
  render(
    <RouterContext.Provider
      value={{ push: mocks.push, prefetch: vi.fn() } as never}
    >
      <NextIntlClientProvider locale="en" messages={en}>
        <ConfirmProvider>
          <AdminShell>
            <MenuEditor slug="primary" />
          </AdminShell>
        </ConfirmProvider>
      </NextIntlClientProvider>
    </RouterContext.Provider>
  )
  fireEvent.change(screen.getByDisplayValue("First"), {
    target: { value: "Draft" },
  })
  const toggle = screen.getByRole("button", { name: "Show sidebar" })
  toggle.focus()
  fireEvent.click(toggle)
  const sheet = await screen.findByRole("dialog", { name: en.sidebar.brand })
  const pressed = within(sheet).getByRole(role, { name })
  pressed.focus()
  fireEvent.click(pressed)
  const question = await screen.findByRole("dialog", {
    name: en.menus.editor.leaveConfirm,
  })
  const cancel = within(question).getByRole("button", {
    name: en.common.cancel,
  })
  return { toggle, sheet, pressed, question, cancel }
}

async function cancelLeaving(role: "link" | "button", name: string) {
  const { question, cancel, ...rest } = await askToLeave(role, name)
  fireEvent.click(cancel)
  await waitFor(() => expect(question).not.toBeInTheDocument())
  expect(mocks.push).not.toHaveBeenCalled()
  expect(mocks.signOut).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue("Draft")).toBeInTheDocument()
  return rest
}

test("B902: on a phone, Cancel after a side-menu link puts the focus on the sidebar toggle", async () => {
  const { toggle, sheet } = await cancelLeaving("link", "Media")
  expect(sheet).not.toBeInTheDocument()
  await waitFor(() => expect(toggle).toHaveFocus())
})

test("B902: on a phone, Cancel after Sign out puts the focus back on it in the open sheet", async () => {
  const { sheet, pressed } = await cancelLeaving("button", "Sign out")
  expect(sheet).toBeInTheDocument()
  await waitFor(() => expect(pressed).toHaveFocus())
})

test("B902: on a phone, the question after Sign out takes the focus from the open sheet and keeps it", async () => {
  const { question, cancel } = await askToLeave("button", "Sign out")
  const confirm = within(question).getByRole("button", {
    name: en.common.confirm,
  })
  await waitFor(() => expect(cancel).toHaveFocus())
  // jsdom does not move the focus on Tab: this is the browser's own step.
  confirm.focus()
  expect(confirm).toHaveFocus()
  // From the last control the question itself sends Tab back to the first.
  fireEvent.keyDown(confirm, { key: "Tab" })
  expect(cancel).toHaveFocus()
})
