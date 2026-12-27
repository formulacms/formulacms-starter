import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sharp from "sharp"
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest"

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

// Real case: a pasted section whose picture shows from 1024 px on. On phones it never loads, and Save in the Block editor waited for it.
const { chromium } = await vi.importActual<typeof import("playwright")>("playwright")
describe.skipIf(!existsSync(chromium.executablePath()))("the pictures of a page in a real browser", () => {
  const red = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#f00"/></svg>'
  const waits = vi.fn()
  /** Serves the page of the block, and opens it in Chromium. */
  async function serve(page: string) {
    const server = createServer((request, response) => {
      const picture = request.url === "/red.svg"
      response.setHeader("content-type", picture ? "image/svg+xml" : "text/html")
      response.end(picture ? red : `<!doctype html><body style="margin:0">${page}`)
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    onTestFinished(() => void server.close())
    mocks.baseUrl.mockReturnValue(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    const browser = await chromium.launch()
    onTestFinished(() => browser.close())
    waits.mockClear()
    mocks.launch.mockResolvedValue({
      close: async () => {},
      newContext: async (options: object) => {
        const context = await browser.newContext(options)
        const open = context.newPage.bind(context)
        context.newPage = async () => {
          const page = await open()
          const wait = page.waitForFunction.bind(page)
          page.waitForFunction = ((...given: Parameters<typeof wait>) => (waits(...given.slice(1)), wait(...given))) as typeof wait
          return page
        }
        return context
      },
    })
  }
  const corner = async (file: string) => [...(await sharp(join(root, "public/block-sim", file)).extract({ left: 20, top: 20, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
  const files = ["quote-card.png", "quote-card.full.png", "quote-card.mobile.png", "quote-card.mobile.full.png"]

  test("a lazy picture that phones do not show does not hold up the capture", { timeout: 60_000 }, async () => {
    await serve('<style>@media (max-width: 1023px) { div { display: none } }</style><div><img loading="lazy" src="/red.svg"></div><p>Boats</p>')
    const start = performance.now()
    await captureMany(["quote-card"], { viewports: ["desktop", "mobile"] })
    expect(performance.now() - start).toBeLessThan(20_000)
    expect(await Promise.all(files.map(corner))).toEqual([[255, 0, 0], [255, 0, 0], [255, 255, 255], [255, 255, 255]])
    // The limit for a picture that is on the page stands where Playwright reads it.
    expect(waits.mock.calls).toEqual(Array(4).fill([undefined, { timeout: 30_000 }]))
  })

  test("a picture on the page that comes late is in the saved pictures", { timeout: 60_000 }, async () => {
    await serve(`<img loading="lazy" width="40" height="40"><script>
      setTimeout(() => { document.images[0].src = "/red.svg" }, location.search === "?bare=1" ? 6000 : 0)</script>`)
    await captureMany(["quote-card"], { viewports: ["desktop", "mobile"] })
    expect(await Promise.all(files.map(corner))).toEqual(Array(4).fill([255, 0, 0]))
  })
})
