import { fireEvent, screen, waitFor } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"
import { ArchiveList } from "./archive-list"

const mocks = vi.hoisted(() => ({
  loadMore: vi.fn(),
  restoreSnapshot: vi.fn(),
  trashSnapshot: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  refresh: vi.fn(),
  authority: "snapshot_active" as "snapshot_active" | "invalid",
  homePageId: undefined as string | undefined,
  usePaginatedQuery: vi.fn(),
  liveMenus: vi.fn(async () => ({ slugs: [] as string[], truncated: false })),
}))

vi.mock("convex/react", () => ({
  // The Trash question also asks for the published pages under the
  // page; an archived page has none, so that read answers empty here.
  useConvex: () => ({
    query: (reference: unknown, args: unknown) =>
      getFunctionName(reference as never) === "cms/publication:listPublishedPageDescendants"
        ? Promise.resolve({ pages: [], more: 0 })
        : (mocks.liveMenus as (...input: unknown[]) => Promise<unknown>)(reference, args),
  }),
  useQuery: (reference: unknown) => getFunctionName(reference as never) === "cms/settings:getSiteConfig"
    ? { homePageId: mocks.homePageId } : mocks.authority,
  useMutation: (reference: unknown) => {
    const name = getFunctionName(reference as never)
    const byName: Record<string, unknown> = {
      "cms/publication:restorePage": mocks.restoreSnapshot,
      "cms/publication:softDeletePage": mocks.trashSnapshot,
    }
    if (!byName[name]) throw new Error(`unexpected mutation ${name}`)
    return byName[name]
  },
  usePaginatedQuery: mocks.usePaginatedQuery,
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}))

vi.mock("sonner", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))

vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
}))

const page = {
  _id: "pages:archived-1",
  _creationTime: 1,
  pageType: "page",
  slug: "archived-post",
  status: "archived",
  content: {},
  effectiveTitles: { en: "Staged archived title" },
} as { _id: string; pageType: "page"; slug: string; status: "archived" }

const AUTHORITY_INCOMPLETE = "Publication authority is incomplete. Run the supported bootstrap or cutover command before managing archived pages."

describe("ArchiveList", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.authority = "snapshot_active"
    mocks.homePageId = undefined
    mocks.restoreSnapshot.mockResolvedValue("ok")
    mocks.trashSnapshot.mockResolvedValue("ok")
    mocks.confirm.mockResolvedValue(true)
  })

  test("shows the first-page loading state", () => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "LoadingFirstPage",
      results: [],
      loadMore: mocks.loadMore,
    })

    render(<ArchiveList />)

    expect(screen.getByText("Loading archive…")).toBeInTheDocument()
  })

  test("shows the empty state", () => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "Exhausted",
      results: [],
      loadMore: mocks.loadMore,
    })

    render(<ArchiveList />)

    expect(screen.getByText("Archive is empty.")).toBeInTheDocument()
  })

  test("renders archive interface copy in French", () => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "Exhausted",
      results: [],
      loadMore: mocks.loadMore,
    })

    render(<ArchiveList />, { locale: "fr" })

    expect(screen.getByText("L’archive est vide.")).toBeInTheDocument()
  })

  test("shows a title from the staged overlay and a load-more control", () => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "CanLoadMore",
      results: [page],
      loadMore: mocks.loadMore,
    })

    render(<ArchiveList />)

    expect(screen.getByText("Staged archived title")).toBeInTheDocument()
    expect(screen.getByText("Page")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Load more" })
    ).toBeInTheDocument()
  })

  test("restores through the snapshot lifecycle command", async () => {
    mocks.authority = "snapshot_active"
    mocks.usePaginatedQuery.mockImplementation((reference: unknown) =>
      getFunctionName(reference as never) === "cms/publication:listAdminPages"
        ? {
            status: "Exhausted",
            results: [{ ...page, lifecycleGeneration: 4 }],
            loadMore: mocks.loadMore,
          }
        : { status: "LoadingFirstPage", results: [], loadMore: mocks.loadMore }
    )

    render(<ArchiveList />)
    await screen.getByRole("button", { name: "Restore" }).click()

    expect(mocks.restoreSnapshot).toHaveBeenCalledWith({
      pageId: page._id,
      expectedLifecycleGeneration: 4,
    })
  })

  test.each([
    ["en", "Restore", "Could not restore document", "/blog/ada is already used by “Ada”. Choose another URL identifier."],
    ["fr", "Restaurer", "Impossible de restaurer le document", "L’adresse /blog/ada est déjà utilisée par « Ada ». Choisissez un autre identifiant d’URL."],
  ] as const)("a taken address is named with its holder when Restore is refused (%s)", async (locale, restore, failed, reason) => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "Exhausted", results: [{ ...page, lifecycleGeneration: 4 }], loadMore: mocks.loadMore,
    })
    // The refusal that restorePage gives (convex/pageAtTypeAddress.types.test.ts).
    mocks.restoreSnapshot.mockRejectedValue(new ConvexError({
      code: "PAGE_ADDRESS_TAKEN", source: "identifier", kind: "taken", locale: "en", path: "/blog/ada",
      holder: { pageId: "pages:ada", pageType: "page", title: "Ada" },
    }))
    render(<ArchiveList />, { locale })
    fireEvent.click(screen.getByRole("button", { name: restore }))
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(failed, expect.objectContaining({ description: reason })))
  })

  test("another refusal of Restore keeps its short message", async () => {
    mocks.usePaginatedQuery.mockReturnValue({
      status: "Exhausted", results: [{ ...page, lifecycleGeneration: 4 }], loadMore: mocks.loadMore,
    })
    mocks.restoreSnapshot.mockRejectedValue(new ConvexError("PAGE_PUBLICATION_LIFECYCLE_STALE"))
    render(<ArchiveList />)
    fireEvent.click(screen.getByRole("button", { name: "Restore" }))
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
    expect(mocks.error.mock.calls[0]![1]?.description).toBeUndefined()
  })

  test("keeps the notice for an unfinished publishing setup", () => {
    mocks.authority = "invalid"
    mocks.usePaginatedQuery.mockReturnValue({
      status: "LoadingFirstPage",
      results: [],
      loadMore: mocks.loadMore,
    })

    render(<ArchiveList />)

    expect(screen.getByRole("alert")).toHaveTextContent(
      AUTHORITY_INCOMPLETE
    )
  })

  test("renders a query failure state", () => {
    mocks.usePaginatedQuery.mockImplementation(() => {
      throw new Error("permission denied")
    })

    render(<ArchiveList />)

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Archive is unavailable right now."
    )
  })
  describe("selection and batch actions", () => {
    const rows = [
      {
        ...page,
        _id: "pages:a",
        slug: "a",
        effectiveTitles: { en: "Alpha" },
        lifecycleGeneration: 1,
      },
      {
        ...page,
        _id: "pages:b",
        slug: "b",
        effectiveTitles: { en: "Beta" },
        lifecycleGeneration: 2,
      },
      {
        ...page,
        _id: "pages:c",
        slug: "c",
        effectiveTitles: { en: "Gamma" },
        lifecycleGeneration: 3,
      },
    ]

    function showSnapshotRows(locale: "en" | "fr" = "en") {
      mocks.authority = "snapshot_active"
      mocks.usePaginatedQuery.mockImplementation((reference: unknown) =>
        getFunctionName(reference as never) === "cms/publication:listAdminPages"
          ? { status: "Exhausted", results: rows, loadMore: mocks.loadMore }
          : {
              status: "LoadingFirstPage",
              results: [],
              loadMore: mocks.loadMore,
            }
      )
      render(<ArchiveList />, { locale })
    }

    test("a legacy archived home keeps Restore but disables row and batch Trash with its reason", () => {
      mocks.homePageId = "pages:a"
      showSnapshotRows()
      const trash = screen.getAllByRole("button", { name: "Move to trash" })[0]!
      expect(trash).toBeDisabled()
      expect(trash).toHaveAccessibleDescription("The home page can't be moved to trash.")
      fireEvent.click(trash)
      fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }))
      fireEvent.click(screen.getByRole("checkbox", { name: "Beta" }))
      const batch = screen.getByRole("button", { name: "Move 2 to trash" })
      expect(batch).toBeDisabled()
      expect(batch).toHaveAccessibleDescription("The home page can't be moved to trash.")
      expect(screen.getByRole("button", { name: "Restore 2" })).toBeEnabled()
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.trashSnapshot).not.toHaveBeenCalled()
    })

    test("French batch Trash uses Mettre in the action, question and result", async () => {
      showSnapshotRows("fr")
      fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }))
      fireEvent.click(screen.getByRole("checkbox", { name: "Beta" }))
      fireEvent.click(screen.getByRole("button", { name: "Mettre 2 à la corbeille" }))
      await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("2 pages mises à la corbeille."))
      expect(mocks.confirm).toHaveBeenCalledWith({ title: "Mettre 2 pages à la corbeille ?", confirmText: "Mettre à la corbeille", destructive: true })
    })

    test("select all ticks every row and enables both batch buttons", () => {
      showSnapshotRows()
      expect(
        screen.getByRole("button", { name: "Restore selected" })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Move selected to trash" })
      ).toBeDisabled()

      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }))

      for (const title of ["Alpha", "Beta", "Gamma"])
        expect(screen.getByRole("checkbox", { name: title })).toBeChecked()
      expect(screen.getByText("3 selected")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Restore 3" })).toBeEnabled()
      expect(
        screen.getByRole("button", { name: "Move 3 to trash" })
      ).toBeEnabled()
    })

    test("Restore selected restores each selected page once and clears the selection", async () => {
      showSnapshotRows()
      fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }))
      fireEvent.click(screen.getByRole("checkbox", { name: "Gamma" }))
      fireEvent.click(screen.getByRole("button", { name: "Restore 2" }))

      await waitFor(() =>
        expect(mocks.success).toHaveBeenCalledWith("2 pages restored as drafts.")
      )
      expect(mocks.restoreSnapshot).toHaveBeenCalledTimes(2)
      expect(mocks.restoreSnapshot).toHaveBeenCalledWith({
        pageId: "pages:a",
        expectedLifecycleGeneration: 1,
      })
      expect(mocks.restoreSnapshot).toHaveBeenCalledWith({
        pageId: "pages:c",
        expectedLifecycleGeneration: 3,
      })
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(
        screen.getByRole("button", { name: "Restore selected" })
      ).toBeDisabled()
    })

    test("Move selected to trash confirms once and trashes each selected page once", async () => {
      showSnapshotRows()
      fireEvent.click(screen.getByRole("checkbox", { name: "Alpha" }))
      fireEvent.click(screen.getByRole("checkbox", { name: "Beta" }))
      fireEvent.click(screen.getByRole("button", { name: "Move 2 to trash" }))

      await waitFor(() =>
        expect(mocks.success).toHaveBeenCalledWith("2 pages moved to trash.")
      )
      expect(mocks.confirm).toHaveBeenCalledTimes(1)
      expect(mocks.confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Move 2 pages to trash?",
          confirmText: "Move to trash",
        })
      )
      expect(mocks.confirm.mock.calls[0]![0]).not.toHaveProperty("description")
      expect(mocks.trashSnapshot).toHaveBeenCalledTimes(2)
      expect(mocks.trashSnapshot).toHaveBeenCalledWith({
        pageId: "pages:a",
        expectedLifecycleGeneration: 1,
      })
      expect(mocks.trashSnapshot).toHaveBeenCalledWith({
        pageId: "pages:b",
        expectedLifecycleGeneration: 2,
      })
      expect(mocks.refresh).toHaveBeenCalled()
    })

    test("a refused page is named in the toast while the others proceed", async () => {
      mocks.trashSnapshot.mockImplementation(
        ({ pageId }: { pageId: string }) =>
          pageId === "pages:b"
            ? Promise.reject(new ConvexError("PAGE_SOFT_DELETE_PUBLISHED_POST_REFERENCE"))
            : Promise.resolve("ok")
      )
      showSnapshotRows()
      fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }))
      fireEvent.click(screen.getByRole("button", { name: "Move 3 to trash" }))

      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
      expect(mocks.trashSnapshot).toHaveBeenCalledTimes(3)
      expect(mocks.error).toHaveBeenCalledWith(
        "2 pages moved to trash. “Beta” was not moved to trash. A published page still uses this one. Remove it from that page and publish the change, then try again."
      )
      expect(mocks.success).not.toHaveBeenCalled()
      // The server data decides what stays; the refused row is still listed.
      expect(screen.getByText("Beta")).toBeInTheDocument()
    })

    test("a row's Move to trash opens the Content list confirm and trashes only that page", async () => {
      showSnapshotRows()
      fireEvent.click(
        screen.getAllByRole("button", { name: "Move to trash" })[1]!
      )

      await waitFor(() =>
        expect(mocks.success).toHaveBeenCalledWith("Moved to trash")
      )
      expect(mocks.confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Move “Beta” to trash?",
          confirmText: "Move to trash",
        })
      )
      expect(mocks.confirm.mock.calls[0]![0]).not.toHaveProperty("description")
      expect(mocks.liveMenus).toHaveBeenCalledWith(expect.anything(), { pageId: "pages:b" })
      expect(mocks.trashSnapshot).toHaveBeenCalledTimes(1)
      expect(mocks.trashSnapshot).toHaveBeenCalledWith({
        pageId: "pages:b",
        expectedLifecycleGeneration: 2,
      })
    })

    test("a row in two live menus names them in the Trash confirm", async () => {
      mocks.liveMenus.mockResolvedValueOnce({ slugs: ["footer", "primary"], truncated: false })
      mocks.confirm.mockResolvedValue(false)
      showSnapshotRows()
      fireEvent.click(screen.getAllByRole("button", { name: "Move to trash" })[1]!)

      await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
      expect(mocks.confirm.mock.calls[0]![0]).toEqual({
        title: "Move “Beta” to trash?",
        description: "It will also be removed from: Main navigation, Footer navigation.",
        confirmText: "Move to trash",
        destructive: true,
      })
      expect(mocks.trashSnapshot).not.toHaveBeenCalled()
    })

    test("cancelling the confirm moves nothing", async () => {
      mocks.confirm.mockResolvedValue(false)
      showSnapshotRows()
      fireEvent.click(
        screen.getAllByRole("button", { name: "Move to trash" })[0]!
      )

      await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
      expect(mocks.trashSnapshot).not.toHaveBeenCalled()
    })
  })
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
