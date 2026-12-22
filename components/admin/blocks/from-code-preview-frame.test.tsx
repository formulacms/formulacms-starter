import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterAll, afterEach, expect, it, vi } from "vitest"
import { previewCodeAction } from "@/app/(sim)/block-sim/from-code/actions"
import * as scratchPreview from "@/app/(sim)/block-sim/from-code/scratch"
import PreviewPage from "@/app/(sim)/block-sim/from-code/[nonce]/page"
import { teamHtml } from "@/lib/blocks/authoring/code/fixtures/tailblocks"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { FromCodePreviewFrame } from "./from-code-preview-frame"
import { FromCodeSplit } from "./from-code-split"

// Keep the route's single scratch file isolated from the developer's paste.
const root = mkdtempSync(join(tmpdir(), "frame-"))
const scratch = posix.join("app/(sim)/block-sim/from-code", "preview.jsx")
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return {
    ...paths,
    rootFile(base: string, name: string) {
      return name === scratch
        ? paths.rootFile(root, "preview.jsx")
        : paths.rootFile(base, name)
    },
  }
})
// The signed-in installation owner (Preview requires Create's owner check).
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: async () => ({}) }))
afterAll(() => rmSync(root, { recursive: true }))
afterEach(() => vi.restoreAllMocks())

// From code reads HTML only: every paste below is HTML.
async function paste(source = teamHtml) {
  const result = await previewCodeAction(source, "Section sample", "as-pasted")
  if ("status" in result || !result.nonce) throw new Error("Expected an admitted paste")
  return result.nonce
}

function setup(nonce: string, locale: "en" | "fr" = "en") {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(760)
  const view = (theme: "light" | "dark") => (
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : fr} timeZone="UTC">
      <FromCodeSplit form={<form />} preview={<FromCodePreviewFrame nonce={nonce} theme={theme} />} />
    </NextIntlClientProvider>
  )
  const { rerender } = render(view("light"))
  return {
    frame: screen.getByTitle<HTMLIFrameElement>(locale === "en" ? "Preview" : "Aperçu"),
    dark: () => rerender(view("dark")),
  }
}

it("fits Team to the desktop column and reserves its painted height", async () => {
  const { frame } = setup(await paste())
  expect(frame.width).toBe("1280")
  expect(frame.style.transform).toBe("scale(0.59375)")
  expect(frame.parentElement?.style.height).toBe("356.25px")
})

it("centers the phone view of Team without enlarging it", async () => {
  const { frame } = setup(await paste(), "fr")
  expect(screen.getByRole("button", { name: "Ordinateur · 1280 px" })).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: "Mobile · 375 px" }))
  expect(frame.width).toBe("375")
  expect(frame.style.transform).toBe("scale(1)")
  expect(frame.parentElement).toHaveClass("mx-auto")
  expect(frame.parentElement?.style.width).toBe("375px")
})

it.each(["Desktop", "Mobile"])("keeps the %s view and nonce through a theme change", async name => {
  const nonce = await paste()
  const { frame, dark } = setup(nonce)
  const button = screen.getByRole("button", { name: new RegExp(name) })
  fireEvent.click(button)
  expect(frame).toHaveAttribute("src", `/block-sim/from-code/${nonce}?theme=light`)
  dark()
  expect(frame).toHaveAttribute("src", `/block-sim/from-code/${nonce}?theme=dark`)
  expect(button).toHaveAttribute("aria-pressed", "true")
})

async function openFrame(frame: HTMLIFrameElement) {
  const url = new URL(frame.src)
  const page = await PreviewPage({
    params: Promise.resolve({ nonce: url.pathname.split("/").at(-1)! }),
    searchParams: Promise.resolve({ theme: url.searchParams.get("theme")! }),
  })
  return new DOMParser().parseFromString(renderToStaticMarkup(page), "text/html")
}

it("keeps the icon grid's pasted anchor in the preview with a placeholder href", async () => {
  // Anchor excerpt from the owner's feature description icon grid.
  const source = `<section><a class="inline-flex items-center gap-x-1 text-sm text-blue-600 dark:text-blue-500 decoration-2 hover:underline focus:outline-hidden focus:underline font-medium" href="#">
          Contact sales to learn more
          <svg class="shrink-0 size-4 transition ease-in-out group-hover:translate-x-1 group-focus:translate-x-1" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
        </a></section>`
  const doc = await openFrame(setup(await paste(source)).frame)
  expect(Array.from(doc.querySelectorAll("a"), a => a.getAttribute("href"))).toEqual(["#"])
})

it("FPS-1 keeps Hero and Blog placeholder ratios in both themes and Blog’s responsive heights", async () => {
  const blog = ["720x400", "721x401", "722x402"]
  const source = `<section>
    <img class="object-cover object-center rounded" alt="hero" src="https://dummyimage.com/720x600" />
    ${blog.map(size => `<img class="lg:h-48 md:h-36 w-full object-cover object-center" src="https://dummyimage.com/${size}" alt="blog" />`).join("")}
  </section>`
  const { frame, dark } = setup(await paste(source))
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") dark()
    const doc = await openFrame(frame)
    const images = Array.from(doc.querySelectorAll("img[data-placeholder-image]"))
    expect(images).toHaveLength(4)
    expectNaturalSize(images[0], "720x600")
    blog.forEach((size, i) => {
      expectNaturalSize(images[i + 1], size)
      expect(Array.from(images[i + 1].classList)).toEqual(expect.arrayContaining(["w-full", "md:h-36", "lg:h-48"]))
    })
  }
})

function expectNaturalSize(image: Element, size: string, widthAttr: string | null = null, heightAttr: string | null = null) {
  const [width, height] = size.split("x")
  expect(image.getAttribute("width")).toBe(widthAttr)
  expect(image.getAttribute("height")).toBe(heightAttr)
  const src = decodeURIComponent(image.getAttribute("src")!)
  expect(src).toMatch(/^data:image\/svg\+xml,<svg /)
  expect(src.split(">")[0]).toContain(`width="${width}" height="${height}"`)
}

it("FPS-1 keeps pasted image attributes separate from the resource's natural size", async () => {
  const source = `<section>
    <img width="360" height="240" />
    <img width="360" height="240" src="https://dummyimage.com/720x600" />
  </section>`
  const doc = await openFrame(setup(await paste(source)).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expectNaturalSize(images[0], "360x240", "360", "240")
  expectNaturalSize(images[1], "720x600", "360", "240")
})

it("FPS-1 keeps a lone width or height without pinning the other axis to the address size", async () => {
  const source = `<section>
    <img width="1200" src="https://dummyimage.com/600x400" />
    <img height="800" src="https://dummyimage.com/600x400" />
  </section>`
  const doc = await openFrame(setup(await paste(source)).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expectNaturalSize(images[0], "600x400", "1200")
  expectNaturalSize(images[1], "600x400", null, "800")
})

it("FPS-1 keeps Gallery's six natural ratios when h-full has no definite parent height", async () => {
  const sizes = ["500x300", "501x301", "600x360", "601x361", "502x302", "503x303"]
  const source = sizes.map(size =>
    `<div class="w-1/2"><img class="w-full object-cover h-full object-center block" src="https://dummyimage.com/${size}" /></div>`
  ).join("")
  const doc = await openFrame(setup(await paste(`<section>${source}</section>`)).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expect(images).toHaveLength(6)
  sizes.forEach((size, i) => {
    expectNaturalSize(images[i], size)
    expect(images[i].classList).toContain("h-full")
    expect(images[i].classList).toContain("w-full")
  })
})

it("FPS-1 leaves width automatic for h-48 (600x400 scales to 288x192)", async () => {
  const source = '<section><img class="h-48" src="https://dummyimage.com/600x400" /></section>'
  const doc = await openFrame(setup(await paste(source)).frame)
  const image = doc.querySelector("img[data-placeholder-image]")!
  expect(image.className).toBe("h-48")
  expectNaturalSize(image, "600x400")
})

it("FPS-1 keeps the default natural size for p3 and single-dimension attributes", async () => {
  const source = `<section>
    <img src="https://images.unsplash.com/photo-1606868306217-dbf5046868d2?w=920" />
    <img width="360" />
    <img height="240" />
  </section>`
  const doc = await openFrame(setup(await paste(source)).frame)
  const images = doc.querySelectorAll<HTMLImageElement>("img[data-placeholder-image]")
  expect(images).toHaveLength(3)
  expect([images[0].width, images[0].height]).toEqual([1200, 800])
  expect(images[1].getAttribute("width")).toBe("360")
  expect(images[1].hasAttribute("height")).toBe(false)
  expect(images[2].getAttribute("height")).toBe("240")
  expect(images[2].hasAttribute("width")).toBe(false)
  for (const image of images) expect(image.className).toBe("")
  expect(images[1].src).toBe(images[0].src)
  expect(images[2].src).toBe(images[0].src)
})

it("FPS-2 drops placeholder sizing when the owner chooses an image", async () => {
  const nonce = await paste(`<section>
    <img width="360" height="240" src="https://dummyimage.com/720x600" class="rounded" />
    <img width="1200" src="https://dummyimage.com/600x400" class="rounded" />
  </section>`)
  const preview = await scratchPreview.loadPreview(nonce)
  if (!preview) throw new Error("Expected the saved preview")
  const photo = { url: "/media/photo.jpg", width: 480, height: 640, alt: "Photo" }
  preview.spec.preview = { primary: { image1: photo, image2: photo } }
  vi.spyOn(scratchPreview, "loadPreview").mockResolvedValueOnce(preview)
  const doc = await openFrame(setup(nonce).frame)
  const images = doc.querySelectorAll("img")
  expect(images).toHaveLength(2)
  for (const image of images) {
    expect(image.hasAttribute("data-placeholder-image")).toBe(false)
    expect(image.className).toBe("rounded")
    expect([image.width, image.height]).toEqual([480, 640])
  }
})

it("keeps Team's pasted image classes without inline size or aspect overrides", async () => {
  const doc = await openFrame(setup(await paste()).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expect(images).toHaveLength(9)
  for (const image of images) {
    expect(Array.from(image.classList)).toEqual(expect.arrayContaining(["w-16", "h-16"]))
    expect(image.getAttribute("style") ?? "").not.toMatch(/width|height|aspect-ratio/)
    expect(image.className).not.toMatch(/aspect-/)
  }
})

it("returns not found for a frame whose nonce never existed", async () => {
  await expect(openFrame(setup(crypto.randomUUID()).frame)).rejects.toThrow(/404/)
})

it("stacks form first and splits the large grid into one and two columns", () => {
  const { container } = render(<FromCodeSplit form={<form />} preview={<section />} />)
  const grid = container.firstElementChild!
  expect(grid).toHaveClass("grid", "grid-cols-1", "lg:grid-cols-3")
  expect(grid.children[0]).toHaveClass("lg:col-span-1")
  expect(grid.children[0].firstElementChild?.tagName).toBe("FORM")
  expect(grid.children[1]).toHaveClass("lg:col-span-2")
  expect(grid.children[1].firstElementChild?.tagName).toBe("SECTION")
})
