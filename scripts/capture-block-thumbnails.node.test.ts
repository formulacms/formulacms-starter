import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({ launch: vi.fn(), baseUrl: vi.fn() }))
vi.mock("playwright", () => ({ chromium: { launch: mocks.launch } }))
vi.mock("./lib/block-sim-base", () => ({ loadBlockSimBaseUrl: mocks.baseUrl }))
import { captureMany } from "./capture-block-thumbnails"

let root: string
beforeEach(async () => {
  vi.clearAllMocks()
  root = await mkdtemp(join(tmpdir(), "bb1-thumbnails-"))
  await mkdir(join(root, ".formulacms"))
  await writeFile(
    join(root, ".formulacms/place.json"),
    JSON.stringify({ format: 1, place: "mother" })
  )
  vi.spyOn(process, "cwd").mockReturnValue(root)
  mocks.baseUrl.mockReturnValue("http://127.0.0.1:3000")
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

test.each(["mother", "child"])(
  "%s capture journals image bytes and holds the boundary through browser cleanup",
  async (place) => {
    await writeFile(
      join(root, ".formulacms/place.json"),
      JSON.stringify({ format: 1, place })
    )
    const png = Buffer.from("offline image")
    const close = vi.fn(async () => {
      const record = JSON.parse(
        await readFile(
          join(root, ".formulacms/local/block-change.pending.json"),
          "utf8"
        )
      )
      expect(record.files.map((file: { path: string }) => file.path)).toEqual([
        "public/block-sim/quote-card.png",
        "public/block-sim/quote-card.full.png",
      ])
    })
    mocks.launch.mockResolvedValue({
      newContext: async () => ({
        newPage: async () => ({
          goto: vi.fn(),
          waitForFunction: async () => {},
          addStyleTag: vi.fn(),
          screenshot: async () => png,
          close: vi.fn(),
        }),
        close: vi.fn(),
      }),
      close,
    })
    await captureMany(["quote-card"])
    expect(await readFile(join(root, "public/block-sim/quote-card.png"))).toEqual(png)
    expect(
      await readFile(join(root, "public/block-sim/quote-card.full.png"))
    ).toEqual(png)
    expect(close).toHaveBeenCalledOnce()
  }
)

test.each(["missing", "bad-json", "pending"])(
  "%s refuses before URL setup, output mkdir or browser launch",
  async (state) => {
    if (state === "missing") await rm(join(root, ".formulacms/place.json"))
    if (state === "bad-json")
      await writeFile(join(root, ".formulacms/place.json"), "{")
    if (state === "pending") {
      await mkdir(join(root, ".formulacms/local"))
      await writeFile(
        join(root, ".formulacms/local/block-change.pending.json"),
        JSON.stringify({ block: "quote-card" })
      )
    }
    await expect(captureMany(["quote-card"])).rejects.toMatchObject({
      code: "BLOCK_WRITE_REFUSED",
    })
    expect(mocks.baseUrl).not.toHaveBeenCalled()
    expect(mocks.launch).not.toHaveBeenCalled()
    await expect(
      readFile(join(root, "public/block-sim/quote-card.png"))
    ).rejects.toThrow()
  }
)
