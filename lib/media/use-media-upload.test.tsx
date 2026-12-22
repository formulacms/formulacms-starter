import { act, renderHook } from "@testing-library/react"
import { expect, test, vi } from "vitest"
const mocks = vi.hoisted(() => ({ mutation: vi.fn(), action: vi.fn() }))
vi.mock("convex/react", () => ({
  useMutation: () => mocks.mutation,
  useAction: () => mocks.action,
}))
vi.mock("./image-client", () => ({
  getImageDimensions: async () => ({}),
  MAX_MEDIA_FILE_SIZE: 10 * 1024 * 1024,
}))
import { useMediaUpload } from "./use-media-upload"

test("upload posts the original SVG File unchanged", async () => {
  const file = new File(["<svg><script>x</script></svg>"], "icon.svg", {
    type: "image/svg+xml",
  })
  mocks.mutation
    .mockResolvedValueOnce("/upload")
    .mockResolvedValueOnce("media-id")
  const fetchMock = vi
    .fn()
    .mockResolvedValue({
      ok: true,
      json: async () => ({ storageId: "storage-id" }),
    })
  vi.stubGlobal("fetch", fetchMock)
  const { result } = renderHook(() => useMediaUpload())
  await act(async () => {
    await result.current.uploadMany([file])
  })
  expect(fetchMock).toHaveBeenCalledWith("/upload", {
    method: "POST",
    body: file,
  })
  vi.unstubAllGlobals()
})
