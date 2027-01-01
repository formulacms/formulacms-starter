import { fireEvent, screen, waitFor } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  mutation: vi.fn(),
  query: vi.fn(),
  toastError: vi.fn(),
  fixture: {} as Record<string, unknown>,
}))

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: mocks.query }),
  useMutation: () => mocks.mutation,
  useQuery: () => [],
}))

vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: vi.fn(),
  },
}))

vi.mock("./media-browser", () => ({
  MediaBrowser: ({ onItemClick }: { onItemClick: (media: never) => void }) => (
    <button
      type="button"
      onClick={() =>
        onItemClick({
          _id: "media-1",
          _creationTime: 1,
          filename: "portrait.jpg",
          mimeType: "image/jpeg",
          size: 1024,
          url: "/portrait.jpg",
          width: 400,
          height: 300,
          tags: [],
          ...mocks.fixture,
        } as never)
      }
    >
      Open fixture
    </button>
  ),
}))

vi.mock("./media-image-editor", () => ({
  ImageTransformEditorDialog: () => null,
}))

vi.mock("./tag-field", () => ({
  TagField: () => null,
}))

import { MediaDetailDialog, MediaLibrary } from "./media-library"

describe("MediaLibrary admin i18n", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fixture = {}
  })

  test("renders the inventory and detail controls in French", () => {
    render(<MediaLibrary />, { locale: "fr" })

    expect(
      screen.getByRole("heading", { name: "Médiathèque" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))

    expect(
      screen.getByRole("button", { name: "Modifier l’image" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Corbeille" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Enregistrer" })
    ).toBeInTheDocument()
  })

  test("legacy image draft switches JPEG warning and saves Kind", async () => {
    mocks.mutation.mockResolvedValue(undefined)
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    expect(screen.getByRole("button", { name: "Image" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText(/JPEG ·/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    expect(screen.getByRole("status")).toHaveTextContent(
      "JPEG icons have no transparent background"
    )
    expect(
      screen.queryByRole("button", { name: "Edit image" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Image" }))
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(mocks.mutation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "icon" })
      )
    )
  })

  test("closing a changed kind does not save", () => {
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    fireEvent.keyDown(document, { key: "Escape" })
    expect(mocks.mutation).not.toHaveBeenCalled()
  })

  test("small PNG warning is conditional on kind", () => {
    mocks.fixture = { mimeType: "image/png", width: 48, height: 48 }
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    expect(screen.getByRole("status")).toHaveTextContent(
      "This PNG is 48 x 48 px. Icons look sharp from 96 x 96 px."
    )
  })

  test.each([
    { mimeType: "image/png", light: true, cropped: false },
    { mimeType: "image/svg+xml", light: true, cropped: true },
    { mimeType: "image/jpeg", light: false, cropped: false },
    { mimeType: "image/jpeg", light: false, cropped: true },
  ])(
    "draft Icon preview square keeps Image framing ($mimeType, cropped=$cropped)",
    ({ mimeType, light, cropped }) => {
      mocks.fixture = {
        mimeType,
        crop: cropped ? { x: 0, y: 0, width: 50, height: 50 } : undefined,
      }
      if (mimeType === "image/svg+xml")
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue({ ok: true, text: async () => "<svg />" })
        )
      render(<MediaLibrary />)
      fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
      const image = document.querySelector('img[src="/portrait.jpg"]')!
      const frame = cropped
        ? image.parentElement?.parentElement
        : image.parentElement
      expect(frame).toHaveClass("h-64")
      expect(
        screen.getByRole("button", { name: "Edit image" })
      ).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Icon" }))
      const icon = document.querySelector('img[src="/portrait.jpg"]')!
      expect(icon).toHaveClass("size-24", "object-contain")
      expect(icon.parentElement).toHaveClass("size-24")
      expect(icon.parentElement?.parentElement).toHaveClass(
        "size-44",
        "mx-auto"
      )
      if (light) expect(icon.parentElement).toHaveClass("bg-white")
      else expect(icon.parentElement).not.toHaveClass("bg-white")
      fireEvent.click(screen.getByRole("button", { name: "Image" }))
      expect(
        screen.getByRole("button", { name: "Edit image" })
      ).toBeInTheDocument()
      vi.unstubAllGlobals()
    }
  )

  test("French Kind and JPEG warning", () => {
    render(<MediaLibrary />, { locale: "fr" })
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    expect(screen.getByRole("group", { name: "Type" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Icône" }))
    expect(screen.getByRole("status")).toHaveTextContent(
      "Les icônes JPEG n’ont pas de fond transparent. Utilisez un fichier SVG ou PNG."
    )
  })

  test("SVG code is counted without inserting its text", async () => {
    mocks.fixture = { mimeType: "image/svg+xml", url: "/hostile.svg" }
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => '<svg onload="x()"><script>x()</script></svg>',
      })
    )
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    expect(await screen.findByRole("status")).toHaveTextContent("2 scripts")
    expect(
      document.querySelector('img[src="/hostile.svg"]')
    ).toBeInTheDocument()
    expect(
      document.querySelector("script, object, iframe, embed")
    ).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain("x()")
    vi.unstubAllGlobals()
  })

  test("French SVG warning uses plural counts and a no-break space", async () => {
    mocks.fixture = { mimeType: "image/svg+xml", url: "/hostile.svg" }
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          '<svg onload="x()"><script>x()</script><a href="https://example.com" /></svg>',
      })
    )
    render(<MediaLibrary />, { locale: "fr" })
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    const warning = await screen.findByRole("status")
    expect(warning.textContent).toContain(
      "Ce SVG contient du code\u00a0: 2 scripts et 1 lien"
    )
    vi.unstubAllGlobals()
  })

  test("failed SVG fetch leaves details open without a code warning", async () => {
    mocks.fixture = { mimeType: "image/svg+xml", url: "/missing.svg" }
    const fetchMock = vi.fn().mockResolvedValue({ ok: false })
    vi.stubGlobal("fetch", fetchMock)
    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/missing.svg"))
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  test.each([
    {
      locale: "en" as const,
      trash: "Trash",
      expected:
        "This image is still in use. Remove it from Pages, menus or site settings, then try again.",
    },
    {
      locale: "fr" as const,
      trash: "Corbeille",
      expected:
        "Cette image est encore utilisée. Retirez-la des Pages, des menus ou des paramètres du site, puis réessayez.",
    },
  ])("maps a media refusal to $locale plain copy", async (fixture) => {
    mocks.query.mockResolvedValue({ settings: [], pages: [] })
    mocks.confirm.mockResolvedValue(true)
    mocks.mutation.mockRejectedValue(
      new ConvexError({
        code: "MEDIA_SOFT_DELETE_REFERENCED",
        pageIds: ["page-1"],
        settings: [],
        snapshotReferences: [],
        truncated: false,
      })
    )

    render(<MediaLibrary />, { locale: fixture.locale })
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    fireEvent.click(screen.getByRole("button", { name: fixture.trash }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(fixture.expected)
    )
  })

  test.each([
    {
      locale: "en" as const,
      trash: "Trash",
      description:
        "It will leave the library. You can restore it later from the trash.",
    },
    {
      locale: "fr" as const,
      trash: "Corbeille",
      description:
        "Elle quittera la bibliothèque. Vous pourrez la restaurer plus tard depuis la corbeille.",
    },
  ])("asks about an unused image ($locale)", async (fixture) => {
    mocks.query.mockResolvedValue({ settings: [], pages: [] })
    mocks.confirm.mockResolvedValue(false)

    render(<MediaLibrary />, { locale: fixture.locale })
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    fireEvent.click(screen.getByRole("button", { name: fixture.trash }))

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.confirm.mock.calls[0]![0]).toMatchObject({
      description: fixture.description,
    })
    expect(mocks.mutation).not.toHaveBeenCalled()
  })

  test.each([
    { settings: [{ key: "logo" }], pages: [] },
    { settings: [], pages: [{ _id: "page-1" }] },
  ])("refuses an image in use at once, with no dialog", async (usage) => {
    mocks.query.mockResolvedValue(usage)

    render(<MediaLibrary />)
    fireEvent.click(screen.getByRole("button", { name: "Open fixture" }))
    fireEvent.click(screen.getByRole("button", { name: "Trash" }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "This image is still in use. Remove it from Pages, menus or site settings, then try again."
      )
    )
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.mutation).not.toHaveBeenCalled()
  })
  test("a single uploaded file opens with a draft Icon kind and saves before notifying", async () => {
    mocks.mutation.mockResolvedValue(undefined)
    const onSaved = vi.fn()
    const media = {
      _id: "media-new",
      filename: "new.png",
      mimeType: "image/png",
      url: "/new.png",
      storageId: "storage-new",
      tags: [],
    } as never
    render(
      <MediaDetailDialog
        media={media}
        initialIcon
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    )
    expect(screen.getByRole("button", { name: "Icon" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(mocks.mutation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({ _id: "media-new" }),
        "icon"
      )
    )
    expect(mocks.mutation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "icon" })
    )
  })
})

// Both the migrated wrapper and deferred Sonner consumers share this test double.
vi.mock("@/lib/toast", async () => ({
  toast: (await import("sonner")).toast,
}))
