import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterAll, afterEach, expect, it, vi } from "vitest"
import { heldBlock, holdWithoutPaste } from "@/app/(sim)/block-sim/from-code/held"
import PreviewPage from "@/app/(sim)/block-sim/from-code/[nonce]/page"
import type { AiAnswer } from "@/lib/blocks/authoring/code/answer-block"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { anchor, bound, none, pair, renderer, words } from "@/test-utils/link-blocks"
import { FromCodePreviewFrame } from "./from-code-preview-frame"
import { FromCodeSplit } from "./from-code-split"

// The held answers of these tests stay out of the project of the developer.
const root = mkdtempSync(join(tmpdir(), "frame-"))
vi.mock("@/lib/blocks/authoring/paths", async importOriginal => {
  const paths = await importOriginal<typeof import("@/lib/blocks/authoring/paths")>()
  return { ...paths, rootFile: (base: string, name: string) =>
    /^\.(formulacms\/local|nextcms)\/from-code\//.test(name) ? paths.rootFile(root, basename(name)) : paths.rootFile(base, name) }
})
// The signed-in installation owner (Preview requires Create's owner check).
vi.mock("@/lib/owner-server", () => ({ requireInstallationOwner: async () => ({}) }))
afterAll(() => rmSync(root, { recursive: true }))
afterEach(() => vi.restoreAllMocks())

/** Holds an answer of AI, as Preview does, and gives the id of its frame. */
async function hold(body: string, fields: AiAnswer["fields"], sample: AiAnswer["sample"]) {
  const held = await holdWithoutPaste("Section sample", { label: "Section sample", description: "A sample.", icon: "Layers", group: "misc", body, fields, sample })
  if (!held.ok) throw new Error([held.reason, ...held.details ?? []].join("\n"))
  return held.nonce
}
/** A section with one picture for each line: its classes, and its sizes as an answer writes them. */
const pictures = (...lines: [classes: string, sizes?: string][]) => {
  const names = lines.map((_, i) => `image${i + 1}`)
  return hold(`<section className="p-6">${lines.map(([classes, sizes = ""], i) => `<KitImage ${bound(`primary.${names[i]}`, classes)} ${sizes} />`.replace(' className=""', "")).join("")}</section>`,
    Object.fromEntries(names.map(name => [name, { kind: "image" as const }])), Object.fromEntries(names.map(name => [name, { alt: "Repair" }])))
}
const team = () => pictures(...Array.from({ length: 3 }, (): [string, string] => ["w-20 h-20", 'placeholderNaturalSize="90x90"']))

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
  const { frame } = setup(await team())
  expect(frame.width).toBe("1280")
  expect(frame.style.transform).toBe("scale(0.59375)")
  expect(frame.parentElement?.style.height).toBe("356.25px")
})

it("centers the phone view of Team without enlarging it", async () => {
  const { frame } = setup(await team(), "fr")
  expect(screen.getByRole("button", { name: "Ordinateur · 1280 px" })).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: "Mobile · 375 px" }))
  expect(frame.width).toBe("375")
  expect(frame.style.transform).toBe("scale(1)")
  expect(frame.parentElement).toHaveClass("mx-auto")
  expect(frame.parentElement?.style.width).toBe("375px")
})

it.each(["Desktop", "Mobile"])("keeps the %s view and nonce through a theme change", async name => {
  const nonce = await team()
  const { frame, dark } = setup(nonce)
  const button = screen.getByRole("button", { name: new RegExp(name) })
  fireEvent.click(button)
  expect(frame).toHaveAttribute("src", `/block-sim/from-code/${nonce}?bare=1&theme=light`)
  dark()
  expect(frame).toHaveAttribute("src", `/block-sim/from-code/${nonce}?bare=1&theme=dark`)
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

it("draws a link with an icon and no address with a placeholder href", async () => {
  const nonce = await hold(`<section className="p-6">${anchor("primary", 1, "primary.", "flex gap-2 text-teal-700 hover:underline", `${words("primary.link1Label")}<KitIcon ${bound("primary.icon1", "size-5")} place="right" />`)}</section>`,
    { icon1: { kind: "icon" }, ...pair(1) }, { icon1: "ArrowRight", link1Label: "Read our repair guide", link1: none })
  const doc = await openFrame(setup(nonce).frame)
  expect(Array.from(doc.querySelectorAll("a"), a => a.getAttribute("href"))).toEqual(["#"])
})

it("FPS-1 keeps large and card placeholder ratios in both themes and the cards' responsive heights", async () => {
  const cards = ["640x360", "641x361", "642x362"]
  const { frame, dark } = setup(await pictures(["rounded-xl", 'placeholderNaturalSize="800x500"'],
    ...cards.map((size): [string, string] => ["w-full md:h-40 lg:h-56", `placeholderNaturalSize="${size}"`])))
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") dark()
    const doc = await openFrame(frame)
    const images = Array.from(doc.querySelectorAll("img[data-placeholder-image]"))
    expect(images).toHaveLength(4)
    expectNaturalSize(images[0], "800x500")
    cards.forEach((size, i) => {
      expectNaturalSize(images[i + 1], size)
      expect(Array.from(images[i + 1].classList)).toEqual(expect.arrayContaining(["w-full", "md:h-40", "lg:h-56"]))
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
  const doc = await openFrame(setup(await pictures(["", 'placeholderSize="360x240"'], ["", 'placeholderSize="360x240" placeholderNaturalSize="720x600"'])).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expectNaturalSize(images[0], "360x240", "360", "240")
  expectNaturalSize(images[1], "720x600", "360", "240")
})

it("FPS-1 keeps a lone width or height without pinning the other axis to the address size", async () => {
  const doc = await openFrame(setup(await pictures(["", 'width="1200" placeholderNaturalSize="600x400"'], ["", 'height="800" placeholderNaturalSize="600x400"'])).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expectNaturalSize(images[0], "600x400", "1200")
  expectNaturalSize(images[1], "600x400", null, "800")
})

it("FPS-1 keeps three natural ratios when h-full has no definite parent height", async () => {
  const sizes = ["480x320", "640x360", "300x450"]
  const doc = await openFrame(setup(await pictures(...sizes.map((size): [string, string] => ["h-full w-full", `placeholderNaturalSize="${size}"`]))).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expect(images).toHaveLength(3)
  sizes.forEach((size, i) => {
    expectNaturalSize(images[i], size)
    expect(images[i].classList).toContain("h-full")
    expect(images[i].classList).toContain("w-full")
  })
})

it("FPS-1 leaves width automatic for h-48 (600x400 scales to 288x192)", async () => {
  const doc = await openFrame(setup(await pictures(["h-48", 'placeholderNaturalSize="600x400"'])).frame)
  const image = doc.querySelector("img[data-placeholder-image]")!
  expect(image.className).toBe("h-48")
  expectNaturalSize(image, "600x400")
})

it("FPS-1 keeps the default natural size without a size and for single-dimension attributes", async () => {
  const doc = await openFrame(setup(await pictures([""], ["", 'width="360"'], ["", 'height="240"'])).frame)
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
  const held = (await heldBlock(await pictures(["rounded", 'placeholderSize="360x240" placeholderNaturalSize="720x600"'], ["rounded", 'width="1200" placeholderNaturalSize="600x400"'])))!
  const photo = { url: "/media/photo.jpg", width: 480, height: 640, alt: "Photo" }
  const doc = new DOMParser().parseFromString(renderer(held.spec, held.body).render({ image1: photo, image2: photo }), "text/html")
  const images = doc.querySelectorAll("img")
  expect(images).toHaveLength(2)
  for (const image of images) {
    expect(image.hasAttribute("data-placeholder-image")).toBe(false)
    expect(image.className).toBe("rounded")
    expect([image.width, image.height]).toEqual([480, 640])
  }
})

it("keeps the image classes of Team without inline size or aspect overrides", async () => {
  const doc = await openFrame(setup(await team()).frame)
  const images = doc.querySelectorAll("img[data-placeholder-image]")
  expect(images).toHaveLength(3)
  for (const image of images) {
    expect(Array.from(image.classList)).toEqual(expect.arrayContaining(["w-20", "h-20"]))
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
