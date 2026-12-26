import { render } from "@/test-utils/admin-i18n"
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { JWT_STORAGE_KEY } from "@convex-dev/auth/browser"
import type { DeleteBlockResult } from "@/app/(core)/admin/(authenticated)/blocks/actions"
import type { Id } from "@/convex/_generated/dataModel"
import {
  DeletionOverlayProvider,
  useBlockDeletion,
} from "./deletion-overlay-provider"
import { BlockLifecyclePanel, type BlockLifecycleSummary } from "@/components/admin/blocks/block-lifecycle-panel"
import { TooltipProvider } from "@/components/ui/tooltip"

const mocks = vi.hoisted(() => ({
  deleteBlockAction: vi.fn(),
  refresh: vi.fn(),
  connected: true,
}))

vi.mock("@/app/(core)/admin/(authenticated)/blocks/actions", () => ({
  deleteBlockAction: mocks.deleteBlockAction,
  renameBlockAction: vi.fn(),
  setBlockArchivedAction: vi.fn(),
  setStarterShippedAction: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock("convex/react", () => ({
  useConvex: () => ({ connectionState: () => ({ isWebSocketConnected: mocks.connected }) }),
  useQuery: () => ({ role: "admin" }),
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => async () => true,
  usePrompt: () => vi.fn(),
}))

function Start() {
  const { startDeletion } = useBlockDeletion()
  return (
    <button
      type="button"
      onClick={() => startDeletion({ type: "quote", label: "Quote" })}
    >
      Start
    </button>
  )
}

function renderOverlay(locale?: "en" | "fr") {
  render(
    <DeletionOverlayProvider>
      <Start />
    </DeletionOverlayProvider>,
    locale ? { locale } : undefined
  )
  fireEvent.click(screen.getByRole("button", { name: "Start" }))
}

const usage = {
  archived: true,
  complete: true,
  hasHistory: false,
  pageCount: 1,
  deletedPageCount: 0,
  usageCount: 2,
  pages: [
    {
      pageId: "p1" as Id<"pages">,
      title: "About us",
      slug: "about",
      locales: ["en", "fr"],
      count: 2,
      deleted: false,
      uses: [],
    },
  ],
}

describe("DeletionOverlayProvider", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each<[string, DeleteBlockResult, string]>([
    [
      "a system block",
      { status: "blocked", reason: "system", message: "raw system" },
      "Built-in blocks can never be deleted. You can archive this one instead.",
    ],
    [
      "a use found by the Delete check",
      { status: "blocked", reason: "referenced", message: "raw referenced" },
      "It is still used in a draft, a published version, a page in Trash or an AI suggestion. Remove each use shown on the block page, then try again.",
    ],
    [
      "an unfinished Delete check",
      { status: "blocked", reason: "incomplete", message: "raw incomplete" },
      "The check of where this Block Type is used could not finish. Nothing was deleted.",
    ],
    [
      "an unfinished final usage read",
      {
        ...usage,
        complete: false,
        status: "blocked",
        reason: "in_use",
        message: "raw in use",
      },
      "The check of where this Block Type is used could not finish. Nothing was deleted.",
    ],
  ])("shows a plain message for %s", async (_case, result, message) => {
    mocks.deleteBlockAction.mockResolvedValue(result)
    renderOverlay()

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText(/^raw /)).toBeNull()
    expect(screen.queryByText("About us")).toBeNull()
  })

  // Walk of pull request 396 (B1107, B1101, B1121): English titles, buttons and reasons in the French admin.
  const pages = ["About us", "Offers", "Team", "Prices", "Contact", "Jobs"].map((title, index) => ({
    ...usage.pages[0],
    pageId: `p${index}` as Id<"pages">,
    title,
    deleted: index === 1,
  }))
  const inUse = { ...usage, status: "blocked", reason: "in_use", message: "raw" } as const
  const listed = (trash: string, uses: string) =>
    ["About us", `Offers · ${trash}`, "Team", "Prices", "Contact"].map((title) => `${title}2 ${uses} · EN, FR`).join("")
  const usedEn =
    "It is still used in a draft, a published version, a page in Trash or an AI suggestion. Remove each use shown on the block page, then try again."
  const usedFr =
    "Il est encore utilisé dans un brouillon, une version publiée, une page de la corbeille ou une suggestion IA. Retirez chaque utilisation indiquée sur la page du bloc, puis réessayez."
  it.each<[string, () => Promise<DeleteBlockResult>, string[], string[]]>([
    ["running", () => new Promise(() => {}),
      ["Deleting Quote", "This may take a minute. Please don't close this tab.", "Checking lifecycle and cleaning up local files…"],
      ["Suppression de Quote", "Cela peut prendre une minute. Ne fermez pas cet onglet.", "Vérification du bloc et suppression de ses fichiers…"]],
    ["done", async () => ({ status: "deleted", type: "quote", files: [] }),
      ["Deleted Quote", "Redirecting to block catalog..."],
      ["Quote est supprimé", "Retour à la liste des blocs…"]],
    ["in use on seven pages, one in Trash", async () => ({ ...inUse, pageCount: 7, pages }),
      ["Can't delete Quote", usedEn, listed("In Trash", "uses"), "+ 2 more Pages not shown", "Close"],
      ["Impossible de supprimer Quote", usedFr, listed("Dans la corbeille", "utilisations"), "+ 2 autres Pages non affichées", "Fermer"]],
    ["not archived", async () => ({ ...usage, status: "blocked", reason: "active", message: "raw" }),
      ["Can't delete Quote", "Archive it from the Block catalog, then retry.", "Close"],
      ["Impossible de supprimer Quote", "Archivez-le dans la liste des blocs, puis réessayez.", "Fermer"]],
    ["earlier", async () => ({ status: "blocked", reason: "earlier" }),
      ["Can't delete Quote", "This block was not deleted. Restart FormulaCMS, then try again.", "Close"],
      ["Impossible de supprimer Quote", "Ce bloc n’a pas été supprimé. Redémarrez FormulaCMS, puis réessayez.", "Fermer"]],
    ["unknown", async () => ({ status: "blocked", reason: "unknown" }),
      ["Can't delete Quote", "We could not confirm the deletion. Restart FormulaCMS, then check the block list.", "Close"],
      ["Impossible de supprimer Quote", "La suppression n’a pas pu être confirmée. Redémarrez FormulaCMS, puis vérifiez la liste des blocs.", "Fermer"]],
    ["kept", async () => ({ status: "blocked", reason: "kept" }),
      ["Can't delete Quote", "A change to the block Quote stopped before the end. To undo it, run pnpm blocks:recover.", "Close"],
      ["Impossible de supprimer Quote", "La modification du bloc Quote s'est arrêtée avant la fin. Pour l'annuler, lancez pnpm blocks:recover.", "Fermer"]],
    ["an error", async () => { throw new Error("raw") },
      ["Can't delete Quote", "Delete failed", "Close"],
      ["Impossible de supprimer Quote", "Échec de la suppression", "Fermer"]],
  ])("the whole dialog is in the language of the admin: %s", async (_case, answer, english, french) => {
    for (const [locale, words] of [["en", english], ["fr", french]] as const) {
      mocks.deleteBlockAction.mockImplementation(answer)
      renderOverlay(locale)
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toBe(words.join("")))
      cleanup()
    }
  })

  it.each<["en" | "fr", string[], string]>([
    ["en", ["components/site/promo.tsx"], "This block was not deleted. This file still uses it: components/site/promo.tsx. Remove it from that file, then try again."],
    ["en", ["a.tsx", "b.tsx", "c.tsx"], "This block was not deleted. This file still uses it: a.tsx. 2 other files use it too. Remove it from these files, then try again."],
    ["fr", ["a.tsx", "b.tsx"], "Ce bloc n’a pas été supprimé. Ce fichier l’utilise encore : a.tsx. 1 autre fichier l’utilise aussi. Retirez-le de ces fichiers, puis réessayez."],
    ["en", [], "This block was not deleted. The site's code has another error. Fix that error, then try again."],
  ])("names the file that still uses the block (%s, %j)", async (locale, files, message) => {
    mocks.deleteBlockAction.mockResolvedValue({ status: "blocked", reason: "code", files })
    renderOverlay(locale)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText(/^raw /)).toBeNull()
  })

  it.each<["en" | "fr", "signed_out" | "failed", string]>([
    ["en", "signed_out", "Your sign-in has ended."],
    ["fr", "signed_out", "Votre connexion a expiré."],
    ["en", "failed", "Delete failed"],
    ["fr", "failed", "Échec de la suppression"],
  ])("says in %s why a delete ended: %s", async (locale, reason, message) => {
    mocks.deleteBlockAction.mockResolvedValue({ status: "blocked", reason, message: "raw" } as DeleteBlockResult)
    renderOverlay(locale)
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByText("raw")).toBeNull()
  })

  // Walk of pull request 396, step 11 (e): this text stood on the screen.
  it("never shows the text of a server error", async () => {
    mocks.deleteBlockAction.mockRejectedValue(new Error("Server Error Uncaught ConvexError: UNAUTHENTICATED"))
    renderOverlay()
    expect(await screen.findByText("Delete failed")).toBeInTheDocument()
    expect(screen.queryByText(/Server Error/)).toBeNull()
  })

  it("shows the French system refusal", async () => {
    mocks.deleteBlockAction.mockResolvedValue({
      status: "blocked",
      reason: "system",
      message: "raw",
    })
    renderOverlay("fr")

    expect(
      await screen.findByText(
        "Les blocs intégrés ne peuvent jamais être supprimés. Vous pouvez archiver celui-ci à la place."
      )
    ).toBeInTheDocument()
  })
})

// Walk of cc93cadf, step 4a: the text said "still used", the page behind it showed no use
// and Delete stayed on until a reload; after Close nothing had the focus.
describe("the block page after a refusal", () => {
  const unused = { ...usage, pageCount: 0, usageCount: 0, pages: [] }
  const page = (summary: BlockLifecycleSummary) => (
    <TooltipProvider>
      <DeletionOverlayProvider>
        <BlockLifecyclePanel type="quote" label="Quote" origin="user" summary={summary} starterState={null} canMutate canShip={false} />
      </DeletionOverlayProvider>
    </TooltipProvider>
  )
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.connected = true
  })
  afterEach(() => mocks.refresh.mockReset())

  async function refuse(answer: () => Promise<DeleteBlockResult>, now: BlockLifecycleSummary) {
    mocks.deleteBlockAction.mockImplementation(answer)
    const view = render(page(unused))
    mocks.refresh.mockImplementation(() => view.rerender(page(now)))
    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    fireEvent.click(await screen.findByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  }

  it("shows the uses that refused the delete, and Close goes to the card because Delete is off", async () => {
    await refuse(async () => ({ status: "blocked", reason: "referenced", message: "raw" }), usage)
    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(screen.getByRole("link", { name: /About us/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Delete" })).toHaveAttribute("aria-disabled", "true")
    await waitFor(() => expect(document.activeElement).toHaveAttribute("id", "block-lifecycle"))
  })

  it.each<[string, () => Promise<DeleteBlockResult>]>([
    ["a file still uses the block", async () => ({ status: "blocked", reason: "code", files: ["a.tsx"] })],
    ["an error", async () => { throw new Error("raw") }],
  ])("reads the page again after %s, and Close goes back to Delete", async (_case, answer) => {
    await refuse(answer, unused)
    expect(mocks.refresh).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus())
  })

  // The admin sends a page that it reads without Convex or without a sign-in to the sign-in page.
  it.each<["earlier" | "signed_out", boolean]>([["earlier", false], ["signed_out", true]])(
    "leaves the page alone for %s, so the reason stays on the screen",
    async (reason, connected) => {
      mocks.connected = connected
      await refuse(async () => ({ status: "blocked", reason }) as DeleteBlockResult, unused)
      expect(mocks.refresh).not.toHaveBeenCalled()
    }
  )
})

// The 60-second login ran out during the type check, so a delete that was in order was refused.
describe("the login before a delete", () => {
  const stored = `${JWT_STORAGE_KEY}_httpblockstest`
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    localStorage.setItem(stored, "old")
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://blocks.test")
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  // "no answer" stays last: it keeps the login lock of this file.
  it.each<[string, () => Promise<Response>, string]>([
    ["a new login", async () => Response.json({ tokens: { accessToken: "new" } }), "new"],
    ["a server error", async () => new Response("down", { status: 500 }), "old"],
    ["no answer", () => new Promise(() => {}), "old"],
  ])("is renewed first; with %s the delete starts and no tab is signed out", async (_case, answer, login) => {
    const steps: unknown[] = []
    vi.stubGlobal("fetch", (route: string) => {
      steps.push(route)
      return answer()
    })
    mocks.deleteBlockAction.mockImplementation(async () => {
      steps.push(localStorage.getItem(stored))
      return { status: "blocked", reason: "system", message: "raw" }
    })
    renderOverlay()
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(steps).toEqual(["/auth/refresh", login])
  })
})
