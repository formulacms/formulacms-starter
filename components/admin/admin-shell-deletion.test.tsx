import { act, fireEvent, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import { useBlockDeletion } from "@/components/providers/deletion-overlay-provider"
import { AdminShell } from "./admin-shell"

const mocks = vi.hoisted(() => ({ deleteBlockAction: vi.fn() }))

vi.mock("convex/react", () => ({
  useConvex: () => ({ connectionState: () => ({ isWebSocketConnected: false }) }),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (reference: unknown) =>
    getFunctionName(reference as never) === "cms/owner:getOwnerSession" ? { role: "admin" } : undefined,
  useQueries: () => ({ effective: { version: 0, modules: [] } }),
}))
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/blocks/quote",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("./sidebar", () => ({ AdminSidebar: () => null }))
vi.mock("@/app/(core)/admin/(authenticated)/blocks/actions", () => ({ deleteBlockAction: mocks.deleteBlockAction }))
vi.mock("@/lib/auth/renew-login", () => ({ renewLogin: async () => {} }))
// Help is on: the shell then puts it around the palette, as in a site with an AI connection.
vi.mock("./contributions/ai-help", () => ({
  ADMIN_AI_HELP_BROWSER_BINDING: ({ children }: { children: (help: null) => React.ReactNode }) => children(null),
}))

function Page() {
  const { startDeletion } = useBlockDeletion()
  return <button onClick={() => startDeletion({ type: "quote", label: "Quote" })}>Start</button>
}

// Walk of cc93cadf, step 4d: Convex stopped during the delete, and the dialog went away
// within a second, before the owner could read it.
test("the reason of a refused delete stays when the module state cannot be read any more", async () => {
  mocks.deleteBlockAction.mockResolvedValue({ status: "blocked", reason: "unknown" })
  const help = { kind: "selected-needs-setup" } as never
  const view = render(<AdminShell aiHelpRouteData={help}><Page /></AdminShell>)
  fireEvent.click(screen.getByRole("button", { name: "Start" }))
  expect(await screen.findByText(/We could not confirm the deletion/)).toBeInTheDocument()
  await act(async () => view.rerender(<AdminShell moduleStateFailed><Page /></AdminShell>))
  expect(screen.getByTestId("global-module-error")).toBeInTheDocument()
  expect(screen.getByText(/We could not confirm the deletion/)).toBeInTheDocument()
})
