import { useState } from "react"
import { SystemIconPickerDialog } from "./fields/system-icon-picker-dialog"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { api } from "@/convex/_generated/api"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { render } from "@/test-utils/admin-i18n"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  uploadMany: vi.fn(),
  loadMore: vi.fn(),
  query: vi.fn(),
  results: [] as never[],
  searchResults: undefined as never[] | undefined,
  searchQuery: "",
  status: "CanLoadMore",
  realUpload: false,
  create: vi.fn(),
  update: vi.fn(),
  softDelete: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useQuery: () => [],
  useMutation: (ref: never) => {
    const name = getFunctionName(ref)
    if (name === "cms/media:create") return mocks.create
    if (name === "cms/media:softDelete") return mocks.softDelete
    if (name === "cms/media:update") return mocks.update
    if (name === "cms/media:generateUploadUrl") return async () => "/upload"
    return vi.fn()
  },
  useAction: () => vi.fn(),
  useConvex: () => ({ query: mocks.query }),
  usePaginatedQuery: () => ({
    results: mocks.results,
    status: mocks.status,
    loadMore: mocks.loadMore,
  }),
}))
vi.mock("@/components/providers/confirm-provider", () => ({
  useConfirm: () => mocks.confirm,
  usePrompt: () => vi.fn(),
}))
vi.mock("@/lib/media/use-media-upload", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/media/use-media-upload")>()
  return {
    useMediaUpload: () => {
      const actual = original.useMediaUpload()
      return mocks.realUpload
        ? actual
        : {
            uploadMany: mocks.uploadMany,
            importFromUrl: vi.fn(),
            isUploading: false,
          }
    },
  }
})
vi.mock("@/lib/media/image-client", () => ({
  getImageDimensions: async () => ({ width: 100, height: 100 }),
  MAX_MEDIA_FILE_SIZE: 10_000_000,
}))
vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))
vi.mock("@/lib/toast", async () => ({ toast: (await import("sonner")).toast }))
vi.mock("./media-image-editor", () => ({
  ImageTransformEditorDialog: () => null,
}))
vi.mock("./tag-field", () => ({ TagField: () => null }))
vi.mock("./contributions/list-search", () => ({
  ADMIN_LIST_SEARCH_BROWSER_BINDING: {
    MediaSlot: ({ children }: { children: (search: unknown) => unknown }) =>
      children({
        control: null,
        query: mocks.searchQuery,
        results: mocks.searchResults,
        reset: vi.fn(),
      }),
  },
}))
import { MediaBrowser } from "./media-browser"
import { MediaLibrary } from "./media-library"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.results = []
  mocks.searchResults = undefined
  mocks.searchQuery = ""
  mocks.status = "CanLoadMore"
  mocks.realUpload = false
})
afterEach(() => vi.unstubAllGlobals())

test("icon filter auto loads sparse pages only up to its cap", async () => {
  const { rerender } = render(<MediaBrowser onItemClick={vi.fn()} />)
  fireEvent.click(screen.getByRole("button", { name: "Icons" }))
  for (let i = 0; i < 12; i++) {
    mocks.status = "LoadingMore"
    rerender(<MediaBrowser onItemClick={vi.fn()} />)
    mocks.status = "CanLoadMore"
    rerender(<MediaBrowser onItemClick={vi.fn()} />)
  }
  await waitFor(() => expect(mocks.loadMore).toHaveBeenCalledTimes(10))
  expect(screen.getByText("No icons in the library yet.")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument()
})

test("search filters legacy images and icons and marks icon tiles", () => {
  mocks.searchQuery = "logo"
  mocks.searchResults = [
    { _id: "old", filename: "old-logo.png", url: "/old.png" },
    { _id: "icon", filename: "icon-logo.png", url: "/icon.png", kind: "icon" },
  ] as never[]
  render(<MediaBrowser onItemClick={vi.fn()} />)
  fireEvent.click(screen.getByRole("button", { name: "Images" }))
  expect(screen.getByTitle("old-logo.png")).toBeInTheDocument()
  expect(screen.queryByTitle("icon-logo.png")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Icons" }))
  expect(screen.queryByTitle("old-logo.png")).not.toBeInTheDocument()
  expect(screen.getByTitle("icon-logo.png")).toHaveTextContent("Icon")
})

test.each([
  ["image/svg+xml", "upload"],
  ["image/svg+xml; charset=utf-8", "upload"],
  ["image/svg+xml", "paste"],
  ["image/svg+xml; charset=utf-8", "paste"],
])(
  "%s scripted SVG via %s asks before upload; cancellation uploads nothing",
  async (mimeType, method) => {
    mocks.confirm.mockResolvedValue(false)
    const svg = new File(["<svg><script>x</script></svg>"], "unsafe.svg", {
      type: mimeType,
    })
    Object.defineProperty(svg, "text", {
      value: async () => "<svg><script>x</script></svg>",
    })
    render(<MediaBrowser onItemClick={vi.fn()} />)
    if (method === "paste") {
      fireEvent.paste(screen.getByRole("button", { name: "Paste" }), {
        clipboardData: { files: [svg], items: [], getData: () => "" },
      })
    } else {
      fireEvent.change(screen.getByLabelText("Upload media"), {
        target: { files: [svg] },
      })
    }
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.confirm.mock.calls[0][0].cancelText).toBe(
      "Choose another file"
    )
    expect(mocks.uploadMany).not.toHaveBeenCalled()
  }
)

test("scripted SVG asks and cancellation skips it while other files upload", async () => {
  mocks.confirm.mockResolvedValue(false)
  mocks.uploadMany.mockResolvedValue(["id"])
  const svg = new File(["<svg><script>x</script></svg>"], "unsafe.svg", {
    type: "image/svg+xml",
  })
  Object.defineProperty(svg, "text", {
    value: async () => "<svg><script>x</script></svg>",
  })
  const png = new File(["image"], "image.png", { type: "image/png" })
  render(<MediaBrowser onItemClick={vi.fn()} />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [svg, png] },
  })
  await waitFor(() => expect(mocks.uploadMany).toHaveBeenCalled())
  expect(mocks.confirm).toHaveBeenCalledOnce()
  expect(mocks.uploadMany).toHaveBeenCalledWith([png], undefined)
})

test("accepting scripted SVG preserves the same File and opens details", async () => {
  mocks.confirm.mockResolvedValue(true)
  mocks.uploadMany.mockResolvedValue(["id"])
  const media = { _id: "id" }
  mocks.query.mockResolvedValue(media)
  const onUploaded = vi.fn()
  const svg = new File(
    ["<svg onload='x()'><script>x</script></svg>"],
    "unsafe.svg",
    { type: "image/svg+xml" }
  )
  Object.defineProperty(svg, "text", {
    value: async () => "<svg onload='x()'><script>x</script></svg>",
  })
  render(<MediaBrowser onItemClick={vi.fn()} onUploaded={onUploaded} />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [svg] },
  })
  await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(media))
  expect(mocks.confirm.mock.calls[0][0].description).toContain("2 scripts")
  expect(mocks.uploadMany).toHaveBeenCalledWith([svg], undefined)
})

test("clean SVG uploads without a question", async () => {
  mocks.uploadMany.mockResolvedValue(["id"])
  const svg = new File(["<svg />"], "icon.svg", { type: "image/svg+xml" })
  Object.defineProperty(svg, "text", { value: async () => "<svg />" })
  render(<MediaBrowser onItemClick={vi.fn()} />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [svg] },
  })
  await waitFor(() =>
    expect(mocks.uploadMany).toHaveBeenCalledWith([svg], undefined)
  )
  expect(mocks.confirm).not.toHaveBeenCalled()
})

test("canceling the only scripted SVG writes nothing", async () => {
  mocks.confirm.mockResolvedValue(false)
  const svg = new File(["<svg onload='x()' />"], "unsafe.svg", {
    type: "image/svg+xml",
  })
  Object.defineProperty(svg, "text", {
    value: async () => "<svg onload='x()' />",
  })
  render(<MediaBrowser onItemClick={vi.fn()} />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [svg] },
  })
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
  expect(mocks.uploadMany).not.toHaveBeenCalled()
})

function PickerHarness({
  onPick = vi.fn(),
}: {
  onPick?: (value: unknown) => void
}) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button onClick={() => setOpen(true)}>Reopen picker</button>
      <SystemIconPickerDialog
        open={open}
        onOpenChange={setOpen}
        value={undefined}
        optional
        onPick={onPick}
        returnFocusRef={{ current: null }}
      />
    </>
  )
}
function openMediaWindow() {
  fireEvent.mouseDown(screen.getByRole("tab", { name: "My icons" }), {
    button: 0,
    ctrlKey: false,
  })
  fireEvent.click(
    screen.getByRole("button", { name: "Add an icon from the Media library" })
  )
}

for (const host of ["library", "picker"]) {
  test.each(["usage", "confirmation", "delete", "ordinary"])(
    host + " Trash keeps the current details through %s",
    async (stage) => {
      mocks.results = ["a", "b"].map((id) => ({
        _id: id,
        storageId: "s" + id,
        filename: id + ".png",
        url: "/" + id + ".png",
        mimeType: "image/png",
        kind: "image",
        tags: [],
      })) as never[]
      mocks.status = "Exhausted"
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      mocks.query.mockImplementation(async () => {
        if (stage === "usage") await pending
        return { pages: [], settings: [] }
      })
      mocks.confirm.mockImplementation(async () => {
        if (stage === "confirmation") await pending
        return true
      })
      mocks.softDelete.mockImplementation(async () => {
        if (stage === "delete") await pending
      })
      if (host === "picker") {
        render(<PickerHarness onPick={vi.fn()} />)
        openMediaWindow()
      } else render(<MediaLibrary />)
      fireEvent.click(screen.getByTitle("a.png"))
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Trash" }))
      })
      expect(mocks.query).toHaveBeenCalledWith(api.cms.media.usage, { id: "a" })
      if (stage === "ordinary") {
        expect(mocks.softDelete).toHaveBeenCalledWith({ id: "a" })
        expect(screen.queryByRole("heading", { name: "a.png" })).toBeNull()
        return
      }
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
      if (stage === "delete")
        expect(mocks.softDelete).toHaveBeenCalledWith({ id: "a" })
      fireEvent.keyDown(document, { key: "Escape" })
      fireEvent.click(screen.getByTitle("b.png"))
      fireEvent.click(screen.getByRole("button", { name: "Icon" }))
      await act(async () => finish())
      expect(mocks.confirm).toHaveBeenCalledTimes(stage === "usage" ? 0 : 1)
      expect(mocks.softDelete).toHaveBeenCalledTimes(stage === "delete" ? 1 : 0)
      expect(screen.getByRole("heading", { name: "b.png" })).toBeVisible()
      expect(screen.getByRole("button", { name: "Icon" })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    }
  )
}

const uploadHosts = test.each(["library", "picker"])
uploadHosts("deferred upload keeps newer draft (%s)", async (host) => {
  mocks.realUpload = true
  const existing = {
    _id: "B",
    filename: "existing.png",
    url: "/existing.png",
    mimeType: "image/png",
    size: 10,
    width: 100,
    height: 100,
    tags: [],
  }
  const uploaded = { ...existing, _id: "A", filename: "uploaded.png" }
  mocks.results = [existing] as never[]
  mocks.status = "Exhausted"
  let finish!: (id: string) => void
  mocks.create.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mocks.query.mockResolvedValue(uploaded)
  mocks.update.mockResolvedValue(undefined)
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ storageId: "storage" }),
    })
  )
  render(host === "library" ? <MediaLibrary /> : <PickerHarness />)
  if (host === "picker") openMediaWindow()
  const file = new File(["png"], "uploaded.png", { type: "image/png" })
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [file] },
  })
  await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByTitle("existing.png"))
  fireEvent.click(screen.getByRole("button", { name: "Icon" }))
  await act(async () => {
    finish("A")
  })
  await waitFor(() =>
    expect(mocks.query).toHaveBeenCalledWith(api.cms.media.getById, { id: "A" })
  )
  expect(
    screen.getByRole("heading", { name: "existing.png" })
  ).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Icon" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: "B", kind: "icon" })
    )
  )
  expect(mocks.create).toHaveBeenCalledOnce()
})

test.each(["detail", "window", "picker", "selection"])(
  "late save cannot pick or close after %s changes",
  async (boundary) => {
    const a = {
      _id: "A",
      storageId: "sA",
      filename: "a.png",
      url: "/a.png",
      mimeType: "image/png",
      kind: "image",
      tags: [],
    }
    const b = {
      ...a,
      _id: "B",
      storageId: "sB",
      filename: "b.png",
      url: "/b.png",
      kind: "icon",
    }
    mocks.results = [a, b] as never[]
    mocks.status = "Exhausted"
    let finish!: () => void
    mocks.update.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const onPick = vi.fn()
    render(<PickerHarness onPick={onPick} />)
    openMediaWindow()
    fireEvent.click(screen.getByTitle("a.png"))
    fireEvent.click(screen.getByRole("button", { name: "Icon" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    fireEvent.keyDown(document, { key: "Escape" })
    if (boundary === "window" || boundary === "picker")
      fireEvent.keyDown(document, { key: "Escape" })
    if (boundary === "picker") {
      fireEvent.keyDown(document, { key: "Escape" })
      fireEvent.click(screen.getByRole("button", { name: "Reopen picker" }))
    }
    if (boundary === "selection") {
      fireEvent.click(screen.getByTitle("b.png"))
      fireEvent.click(screen.getByRole("button", { name: "Image" }))
      await act(async () => finish())
      expect(screen.getByRole("heading", { name: "b.png" })).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Image" })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
      expect(onPick).not.toHaveBeenCalled()
    } else {
      if (boundary === "detail") fireEvent.keyDown(document, { key: "Escape" })
      const picker = screen.getByRole("dialog", { name: "Choose an icon" })
      fireEvent.mouseDown(
        within(picker).getByRole("tab", { name: "My icons" }),
        { button: 0, ctrlKey: false }
      )
      fireEvent.click(within(picker).getByRole("button", { name: "b PNG" }))
      await act(async () => finish())
      expect(onPick).toHaveBeenCalledOnce()
      expect(onPick).toHaveBeenLastCalledWith(
        expect.objectContaining({ storageId: "sB" })
      )
    }
  }
)

test("D22: pending Save blocks Trash, picks the uploaded Icon and closes both windows", async () => {
  const a = {
    _id: "A",
    storageId: "sA",
    filename: "a.png",
    url: "/a.png",
    mimeType: "image/png",
    kind: "image",
    tags: [],
  }
  mocks.status = "Exhausted"
  let uploaded!: (ids: string[]) => void, saved!: () => void
  mocks.uploadMany.mockImplementation(
    () =>
      new Promise<string[]>((resolve) => {
        uploaded = resolve
      })
  )
  mocks.update.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        saved = resolve
      })
  )
  mocks.query.mockResolvedValue(a)
  const onPick = vi.fn()
  render(<PickerHarness onPick={onPick} />)
  openMediaWindow()
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [new File(["png"], "a.png", { type: "image/png" })] },
  })
  await act(async () => uploaded(["A"]))
  expect(screen.getByRole("button", { name: "Icon" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  fireEvent.click(screen.getByRole("button", { name: "Save" }))
  expect(onPick).not.toHaveBeenCalled()
  const trash = screen.getByRole("button", { name: "Trash" })
  expect(trash).toBeDisabled()
  fireEvent.click(trash)
  await act(async () => saved())
  expect(onPick).toHaveBeenCalledWith(
    expect.objectContaining({ storageId: "sA" })
  )
  expect(screen.queryByRole("dialog")).toBeNull()
})

test("single upload opens its details when no details are open", async () => {
  mocks.uploadMany.mockResolvedValue(["A"])
  mocks.query.mockResolvedValue({
    _id: "A",
    filename: "uploaded.png",
    url: "/uploaded.png",
    mimeType: "image/png",
    size: 10,
    tags: [],
  })
  render(<MediaLibrary />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [new File(["x"], "uploaded.png", { type: "image/png" })] },
  })
  expect(
    await screen.findByRole("heading", { name: "uploaded.png" })
  ).toBeInTheDocument()
  expect(mocks.toastSuccess).not.toHaveBeenCalled()
})

test.each(["rejected", "missing"])(
  "successful upload with %s details lookup reports success",
  async (outcome) => {
    mocks.realUpload = true
    mocks.create.mockResolvedValue("A")
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ storageId: "storage" }),
      })
    )
    if (outcome === "rejected")
      mocks.query.mockRejectedValue(new Error("lookup failed"))
    else mocks.query.mockResolvedValue(null)
    render(<MediaBrowser onItemClick={vi.fn()} onUploaded={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Upload media"), {
      target: {
        files: [new File(["x"], "uploaded.png", { type: "image/png" })],
      },
    })
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Uploaded 1 file")
    )
    expect(mocks.create).toHaveBeenCalledOnce()
    expect(mocks.toastError).not.toHaveBeenCalled()
  }
)

test("overlapping uploads keep the first opened details and report the second", async () => {
  let finishFirst!: (ids: string[]) => void
  let finishSecond!: (ids: string[]) => void
  mocks.uploadMany
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSecond = resolve
        })
    )
  mocks.query.mockImplementation(async (_ref, { id }) => ({
    _id: id,
    filename: `${id}.png`,
    url: `/${id}.png`,
    mimeType: "image/png",
    size: 10,
    tags: [],
  }))
  render(<MediaLibrary />)
  const input = screen.getByLabelText("Upload media")
  fireEvent.change(input, {
    target: { files: [new File(["a"], "A.png", { type: "image/png" })] },
  })
  fireEvent.change(input, {
    target: { files: [new File(["b"], "B.png", { type: "image/png" })] },
  })
  await act(async () => {
    finishSecond(["B"])
  })
  expect(
    await screen.findByRole("heading", { name: "B.png" })
  ).toBeInTheDocument()
  await act(async () => {
    finishFirst(["A"])
  })
  await waitFor(() =>
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Uploaded 1 file")
  )
  expect(screen.getByRole("heading", { name: "B.png" })).toBeInTheDocument()
  expect(mocks.uploadMany).toHaveBeenCalledTimes(2)
})

test("failed upload reports failure", async () => {
  mocks.uploadMany.mockRejectedValue(new Error("upload failed"))
  render(<MediaBrowser onItemClick={vi.fn()} onUploaded={vi.fn()} />)
  fireEvent.change(screen.getByLabelText("Upload media"), {
    target: { files: [new File(["x"], "failed.png", { type: "image/png" })] },
  })
  await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
  expect(mocks.toastSuccess).not.toHaveBeenCalled()
  expect(mocks.query).not.toHaveBeenCalled()
})

test("multiple uploads do not open a details draft", async () => {
  mocks.uploadMany.mockResolvedValue(["id1", "id2"])
  const onUploaded = vi.fn()
  const files = [
    new File(["a"], "a.png", { type: "image/png" }),
    new File(["b"], "b.png", { type: "image/png" }),
  ]
  render(<MediaBrowser onItemClick={vi.fn()} onUploaded={onUploaded} />)
  fireEvent.change(screen.getByLabelText("Upload media"), { target: { files } })
  await waitFor(() =>
    expect(mocks.uploadMany).toHaveBeenCalledWith(files, undefined)
  )
  expect(onUploaded).not.toHaveBeenCalled()
})
