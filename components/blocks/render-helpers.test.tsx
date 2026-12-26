import { Children, isValidElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { ButtonField } from "@/convex/lib/blocks"
import { BLOCK_ICON_NAMES } from "@/lib/blocks/icon-names"
import { MENU_ICON_NAMES } from "@/convex/lib/menu"
import { SYSTEM_ICON_NAMES } from "@/convex/lib/blocks/iconNames"
import {
  BlockIcon,
  iconMaskStyle,
  RichTextContent,
  BlockButtons,
  BlockImage,
  blockLinkAttrs,
} from "./render-helpers"

function containsRawHtmlSink(node: ReactNode): boolean {
  if (!isValidElement(node)) return false
  const props = node.props as Record<string, unknown>
  if (Object.hasOwn(props, "dangerouslySetInnerHTML")) return true
  return Children.toArray(props.children as ReactNode).some(containsRawHtmlSink)
}

describe("blockLinkAttrs URL boundary", () => {
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: {} }

  it("keeps target and rel flags on an allowed external URL", () => {
    expect(
      blockLinkAttrs(
        {
          type: "external",
          url: "https://example.com",
          openInNewTab: true,
          noFollow: true,
        },
        ctx
      )
    ).toEqual({
      href: "https://example.com",
      target: "_blank",
      rel: "noopener noreferrer nofollow",
    })
  })

  it("omits unsafe links and retains media download behavior", () => {
    expect(
      blockLinkAttrs(
        { type: "external", url: "javascript:alert(1)", openInNewTab: true },
        ctx
      )
    ).toBeNull()
    expect(
      blockLinkAttrs({ type: "media", url: "/files/guide.pdf" }, ctx)
    ).toEqual({ href: "/files/guide.pdf", download: true })
  })
})

describe("RichTextContent XSS boundary", () => {
  it("renders stored rich text without a raw HTML sink", () => {
    const tree = RichTextContent({
      value:
        '<p>Hello<img src="x" onerror="alert(1)"><script>alert(2)</script></p>',
      profile: "full",
    })

    expect(containsRawHtmlSink(tree)).toBe(false)
    const html = renderToStaticMarkup(tree)
    expect(html).toContain("Hello")
    expect(html).not.toContain("onerror")
    expect(html).not.toContain("<script")
  })

  it("escapes attacker text and drops executable structured URLs", () => {
    const value = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: '<img src=x onerror="alert(1)">' },
            {
              type: "text",
              text: "bad link",
              marks: [{ type: "link", attrs: { href: "javascript:alert(2)" } }],
            },
          ],
        },
      ],
    })

    const html = renderToStaticMarkup(
      <RichTextContent value={value} profile="basic" />
    )

    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;")
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("<script")
  })

  it("preserves safe legacy formatting and link attributes", () => {
    const html = renderToStaticMarkup(
      <RichTextContent
        value={
          '<p><strong>Bold</strong> <a href="/about" title="About" target="_blank">link</a></p>'
        }
        profile="basic"
      />
    )

    expect(html).toContain("<p><strong>Bold</strong> ")
    expect(html).toContain(
      '<a href="/about" target="_blank" rel="noopener noreferrer" title="About">link</a>'
    )
  })

  it("keeps inline profile paragraphs in inline flow", () => {
    const value = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "one" }] },
        { type: "paragraph", content: [{ type: "text", text: "two" }] },
      ],
    })

    const html = renderToStaticMarkup(
      <RichTextContent value={value} profile="inline" />
    )

    expect(html).toContain("one<br/><br/>two")
    expect(html).not.toContain("<p")
  })

  it("resolves stored page links through the current render context", () => {
    const value = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "About",
              marks: [
                {
                  type: "link",
                  attrs: { href: "/old", pageId: "page-1" },
                },
              ],
            },
          ],
        },
      ],
    })

    const html = renderToStaticMarkup(
      <RichTextContent
        value={value}
        profile="basic"
        ctx={{
          locale: "fr",
          defaultLocale: "en",
          pagePaths: { "page-1": "/fr/a-propos" },
        }}
      />
    )

    expect(html).toContain('href="/fr/a-propos"')
    expect(html).not.toContain("data-page-id")
    expect(html).not.toContain('href="/old"')
  })

  it("preserves full-profile table structure", () => {
    const value = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  attrs: { colspan: 2 },
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: "Heading" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })

    const html = renderToStaticMarkup(
      <RichTextContent value={value} profile="full" />
    )

    expect(html).toContain('<table><tbody><tr><th colSpan="2">')
    expect(html).toContain("<p>Heading</p>")
  })

  it("fails closed on malformed structured content", () => {
    const malformed = JSON.stringify({
      type: "doc",
      content: [null, { content: "not-an-array" }],
    })

    expect(() =>
      renderToStaticMarkup(
        <RichTextContent value={malformed} profile="basic" />
      )
    ).not.toThrow()
  })
})

// The block-authoring canonicalizer rewrites `aspect-[4/5]` → `aspect-4/5` and
// lets the result through the style gate. That is only correct if the class
// actually renders. BlockImage applies renderer classes and crop CSS to the
// SAME element; crop CSS must win only for a real crop — so if the crop-derived
// `aspectRatio` were always emitted, every generated ratio would be dead CSS
// that passes every gate and silently ignores the design. These tests pin the
// behaviour the canonicalizer depends on.
describe("BlockImage aspect-ratio ownership", () => {
  const uncropped = { url: "/x.jpg", alt: "x", width: 1600, height: 900 }

  it("lets a renderer's aspect class control an uncropped image", () => {
    const html = renderToStaticMarkup(
      <BlockImage image={uncropped} fill className="aspect-4/5 w-full" />
    )

    expect(html).toContain("aspect-4/5")
    // No derived aspect-ratio to override it: the design's ratio is what renders.
    expect(html).not.toContain("aspect-ratio")
  })

  it("lets an editor's crop win over the renderer's aspect class", () => {
    const html = renderToStaticMarkup(
      <BlockImage
        image={{ ...uncropped, crop: { x: 0, y: 0, width: 50, height: 100 } }}
        fill
        className="aspect-4/5"
      />
    )

    // The crop is content the editor chose deliberately, so it outranks the
    // renderer's design default — the derived ratio is emitted and wins.
    expect(html).toContain("aspect-ratio")
  })
})

describe("BlockImage legacy dimensionless layout", () => {
  it("renders an uncropped image at its natural size without a 1×1 fallback", () => {
    const html = renderToStaticMarkup(
      <BlockImage
        image={{ url: "/legacy.jpg", alt: "Legacy image" }}
        className="rounded-md"
      />
    )

    expect(html).toContain("<img")
    expect(html).toContain("max-w-full")
    expect(html).not.toContain('width="1"')
    expect(html).not.toContain('height="1"')
  })

  it("uses an audited non-zero containing block for an explicit fill image", () => {
    const html = renderToStaticMarkup(
      <div
        className="relative overflow-hidden"
        style={{ width: 320, height: 180 }}
      >
        <BlockImage
          image={{ url: "/legacy.jpg", alt: "Legacy image" }}
          fill
          className="object-cover"
        />
      </div>
    )

    expect(html).toContain("width:320px")
    expect(html).toContain("height:180px")
    expect(html).toContain("overflow-hidden")
    expect(html).toContain("absolute inset-0 size-full")
    expect(html).not.toContain("data-nimg")
    expect(html).not.toContain('width="1"')
    expect(html).not.toContain('height="1"')
  })

  it("uses crop output geometry for a dimensionless cropped image", () => {
    const html = renderToStaticMarkup(
      <BlockImage
        image={{
          url: "/legacy.jpg",
          alt: "Legacy image",
          crop: { x: 0, y: 0, width: 50, height: 100 },
          cropSize: { width: 320, height: 180 },
        }}
      />
    )

    expect(html).toContain("width:320px")
    expect(html).toContain("max-width:100%")
    expect(html).toContain("aspect-ratio:320 / 180")
    expect(html).toContain("overflow-hidden")
    expect(html).not.toContain('width="1"')
    expect(html).not.toContain('height="1"')
  })
})

describe("BlockButtons identity", () => {
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: {} }

  function button(id: string | undefined, anchor?: string): ButtonField {
    return {
      id,
      label: "Learn more",
      link: anchor ? { type: "anchor", anchor } : { type: "none" },
      variant: "primary",
      withIcon: false,
      enabled: true,
    }
  }

  it("marks every rendered CTA variant for the public focus outline", () => {
    const variants = ["primary", "secondary", "outline", "ghost", "link"] as const
    for (const onBrand of [false, true]) {
      const html = renderToStaticMarkup(
        <BlockButtons
          items={variants.map((variant) => ({
            ...button(variant, variant),
            variant,
          }))}
          ctx={ctx}
          onBrand={onBrand}
        />
      )
      const container = document.createElement("div")
      container.innerHTML = html
      const links = container.querySelectorAll("a")
      expect(links).toHaveLength(variants.length)
      for (const link of links) {
        expect(link).toHaveClass("public-cta-focus")
      }
      expect(container.firstElementChild).not.toHaveClass("public-cta-focus")
    }
  })

  const linkless = [
    { ...button("a"), label: "Explore", withIcon: true, icon: SYSTEM_ICON_NAMES[0] },
    { ...button("off"), enabled: false },
    { ...button("b"), label: "Join" },
  ]

  it("puts the saved classes of the buttons on every button and not on the group", () => {
    const saved = "lg:[&&&]:text-[24px]"
    const { getAllByRole, container } = render(
      <BlockButtons items={[button("a", "a"), button("b", "b")]} ctx={ctx} className="mt-8" buttonClassName={saved} />
    )
    for (const link of getAllByRole("link")) expect(link).toHaveClass(saved, "public-cta-focus")
    expect(container.firstElementChild).not.toHaveClass(saved)
  })

  it("keeps both unlinked labels editable in inert block editor anchors", () => {
    const { container } = render(
      <BlockButtons items={linkless} fieldPath="primary.buttons" ctx={{
        ...ctx,
        previewLinklessButtons: true,
        previewField: ({ fieldPath, rendered }) => <span data-field={fieldPath}>{rendered}</span>,
      }} />
    )
    const anchors = Array.from(container.querySelectorAll("a"))
    expect(anchors.map(a => a.textContent)).toEqual(["Explore", "Join"])
    expect(anchors.map(a => a.querySelector("[data-field]")?.getAttribute("data-field")))
      .toEqual(["primary.buttons.0.label", "primary.buttons.2.label"])
    expect(anchors[0]?.querySelector('[aria-hidden="true"]')).toBeTruthy()
    for (const anchor of anchors) {
      expect(anchor.classList.contains("public-cta-focus")).toBe(true)
      expect(anchor.matches("[href],[tabindex],[role]")).toBe(false)
    }
  })

  it("omits the entire unlinked group on public pages and in the page editor", () => {
    const previewField = vi.fn()
    for (const context of [ctx, { ...ctx, previewField }]) {
      expect(renderToStaticMarkup(
        <BlockButtons items={linkless} fieldPath="primary.buttons" ctx={context} />
      )).toBe("")
    }
    expect(previewField).not.toHaveBeenCalled()
  })

  it("keeps a linked button's DOM identity through reorder", () => {
    const first = button("button-a", "a")
    const second = button("button-b", "b")
    const { container, rerender } = render(
      <BlockButtons items={[first, second]} ctx={ctx} />
    )
    const original = container.querySelector<HTMLAnchorElement>('a[href="#a"]')

    expect(original).not.toBeNull()
    original?.focus()
    rerender(<BlockButtons items={[second, first]} ctx={ctx} />)

    const moved = container.querySelector<HTMLAnchorElement>('a[href="#a"]')
    expect(moved).toBe(original)
    expect(document.activeElement).toBe(original)
  })

  it("renders linked and unlinked duplicate IDs without a key collision", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    try {
      render(
        <BlockButtons
          items={[button("duplicate", "linked"), button("duplicate")]}
          ctx={ctx}
        />
      )

      expect(
        consoleError.mock.calls.some((args) =>
          args.join(" ").includes("same key")
        )
      ).toBe(false)
    } finally {
      consoleError.mockRestore()
    }
  })

  it("omits an enabled button without a resolved link", () => {
    const { container } = render(
      <BlockButtons items={[button("button-a")]} ctx={ctx} />
    )

    expect(container.querySelector("a")).toBeNull()
    expect(container.textContent).toBe("")
  })

  it("keeps a visible duplicate's DOM identity when its sibling is enabled", () => {
    const visible = button("duplicate", "visible")
    const hidden = { ...button("duplicate", "hidden"), enabled: false }
    const { container, rerender } = render(
      <BlockButtons items={[visible, hidden]} ctx={ctx} />
    )
    const original =
      container.querySelector<HTMLAnchorElement>('a[href="#visible"]')

    expect(original).not.toBeNull()
    rerender(
      <BlockButtons items={[visible, { ...hidden, enabled: true }]} ctx={ctx} />
    )

    expect(
      container.querySelector<HTMLAnchorElement>('a[href="#visible"]')
    ).toBe(original)
  })

  it("renders missing and empty IDs in collision-proof namespaces", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    try {
      render(
        <BlockButtons
          items={[
            button(undefined, "missing"),
            button("", "empty-a"),
            button("", "empty-b"),
            button("Learn more0", "stored-id"),
          ]}
          ctx={ctx}
        />
      )

      expect(
        consoleError.mock.calls.some((args) =>
          args.join(" ").includes("same key")
        )
      ).toBe(false)
    } finally {
      consoleError.mockRestore()
    }
  })
})

describe("BlockImage clean same-document CSS", () => {
  const image = {
    url: "/optimized.jpg",
    width: 1600,
    height: 900,
    alt: "Stored alt",
  }

  function documentFor(element: ReactNode) {
    return new DOMParser().parseFromString(
      renderToStaticMarkup(element),
      "text/html"
    )
  }

  it("keeps a dimensionless cover fallback visible without inventing metadata", () => {
    const doc = documentFor(
      <BlockImage
        image={{
          url: "/dimensionless.jpg",
          alt: "Retained asset",
          crop: { x: 25, y: 0, width: 50, height: 100 },
          cropSize: { width: 320, height: 180 },
        }}
        frame="cover"
      />
    )
    const image = doc.querySelector("img")!
    expect(image.getAttribute("src")).toBe("/dimensionless.jpg")
    expect(image.getAttribute("alt")).toBe("Retained asset")
    expect(image.classList).toContain("size-full")
    expect(image.classList).toContain("object-cover")
    expect(image.hasAttribute("width")).toBe(false)
    expect(image.hasAttribute("height")).toBe(false)
    expect(doc.querySelector("span, style, [style]")).toBeNull()
  })

  it("delivers a separate crop window in an explicitly covered frame without caller sizing classes", () => {
    const doc = documentFor(
      <BlockImage
        image={{
          url: "/coherent-crop.jpg",
          width: 1500,
          height: 1200,
          crop: { x: 25, y: 0, width: 50, height: 100 },
          cropSize: { width: 750, height: 1200 },
        }}
        frame="cover"
        className="object-cover"
      />
    )
    const frame = doc.querySelector("span")!
    const window = frame.querySelector("span")
    expect(window).not.toBeNull()
    expect(window?.querySelector("img")).not.toBeNull()
    expect(doc.querySelector("style")?.textContent).toContain(
      "width:100%;height:100%;container-type:size;"
    )
    expect(doc.querySelector("style")?.textContent).toContain(
      "width:max(100cqw,calc(100cqh * 750 / 1200));height:auto;aspect-ratio:750 / 1200;"
    )
    expect(frame.classList.contains("size-full")).toBe(false)
    expect(doc.querySelector("img")?.classList.contains("object-cover")).toBe(false)
    expect(doc.querySelector("[style]")).toBeNull()
  })

  it("delivers coherent crop aspect ownership despite renderer height utilities", () => {
    const doc = documentFor(
      <BlockImage
        image={{
          url: "/coherent-crop.jpg",
          width: 1500,
          height: 1200,
          crop: { x: 25, y: 0, width: 50, height: 100 },
          cropSize: { width: 750, height: 1200 },
        }}
        className="size-full object-cover"
      />
    )
    const wrapper = doc.querySelector("span")!
    const generated = [...wrapper.classList].find((name) =>
      name.includes("-w-sized-")
    )!
    const css = doc.querySelector("style")!.textContent!

    expect(wrapper.classList.contains("size-full")).toBe(true)
    expect(css).toContain(
      `.${generated}.${generated}{width:750px;max-width:100%;height:auto;aspect-ratio:750 / 1200;}`
    )
    expect(css).toContain("left:-50%;top:0%;width:200%;height:100%;")
    expect(doc.querySelector("img")?.getAttribute("width")).toBe("1500")
    expect(doc.querySelector("img")?.getAttribute("height")).toBe("1200")
    expect(doc.querySelector("[style]")).toBeNull()
  })

  it("retains optimizer, sizes and priority attributes without Next inline styles", () => {
    const doc = documentFor(
      <BlockImage
        image={{ ...image, focal: { x: 25.125, y: 80 } }}
        priority
        sizes="50vw"
      />
    )
    const img = doc.querySelector("img")!
    expect(img.getAttribute("src")).toContain("/_next/image?")
    expect(img.getAttribute("srcset")).toContain("640w")
    expect(img.getAttribute("sizes")).toBe("50vw")
    expect(img.getAttribute("loading")).toBe("eager")
    expect(img.getAttribute("fetchpriority")).toBe("high")
    expect(img.getAttribute("alt")).toBe("Stored alt")
    expect(doc.querySelector("style")?.textContent).toContain(
      "object-position:25.125% 80%;"
    )
    expect(
      doc.querySelectorAll(
        "[style], [data-nimg], [contenteditable], [data-source-target]"
      )
    ).toHaveLength(0)
    expect(doc.querySelector("script")).toBeNull()
  })

  it("delivers the crop stylesheet with fractional geometry and precedence selectors", () => {
    const doc = documentFor(
      <BlockImage
        image={{ ...image, crop: { x: 12.5, y: 0, width: 37.25, height: 100 } }}
        className="aspect-4/5"
      />
    )
    const wrapper = doc.querySelector("span")!
    const generated = [...wrapper.classList].find((name) =>
      name.startsWith("fcm-media-v2-w")
    )!
    const css = doc.querySelector("style")!.textContent!
    expect(css).toContain(
      `.${generated}.${generated}{width:596px;max-width:100%;height:auto;aspect-ratio:596 / 900;}`
    )
    expect(css).toContain(`left:${-(12.5 / 37.25) * 100}%;`)
    expect(wrapper.classList.contains("aspect-4/5")).toBe(true)
    expect(doc.querySelectorAll("[style]")).toHaveLength(0)
  })

  it("keeps native alt fallbacks and natural unknown dimensions style-free", () => {
    const doc = documentFor(
      <BlockImage
        image={{ url: "/legacy.jpg", alt: " " }}
        altFallback="Useful fallback"
      />
    )
    const img = doc.querySelector("img")!
    expect(img.getAttribute("src")).toBe("/legacy.jpg")
    expect(img.getAttribute("alt")).toBe("Useful fallback")
    expect(img.hasAttribute("width")).toBe(false)
    expect(img.hasAttribute("height")).toBe(false)
    expect(doc.querySelector("[style]")).toBeNull()
    expect(
      documentFor(<BlockImage image={image} decorative />)
        .querySelector("img")
        ?.getAttribute("alt")
    ).toBe("")
  })

  it("supplies dimensionless fill classes and optimized attributes without inline geometry", () => {
    const doc = documentFor(
      <BlockImage
        image={{ url: "/legacy.jpg" }}
        fill
        className="object-cover"
      />
    )
    expect([...doc.querySelector("img")!.classList]).toEqual([
      "absolute",
      "inset-0",
      "size-full",
      "object-cover",
    ])
    expect(doc.querySelector("img")?.getAttribute("sizes")).toBe("100vw")
    expect(doc.querySelector("img")?.hasAttribute("srcset")).toBe(true)
    expect(doc.querySelector("[style]")).toBeNull()
  })

  it("delivers cropSize and fill wrapper aspect CSS for a legacy source", () => {
    const doc = documentFor(
      <BlockImage
        image={{
          url: "/legacy.jpg",
          cropSize: { width: 320, height: 180 },
          focal: { x: 20, y: 70 },
        }}
        fill
      />
    )
    expect(doc.querySelector("style")?.textContent).toContain(
      "aspect-ratio:320 / 180;"
    )
    expect(doc.querySelector("style")?.textContent).toContain(
      "object-fit:cover;"
    )
    expect(doc.querySelector("style")?.textContent).toContain(
      "object-position:20% 70%;"
    )
    expect(doc.querySelector("img")?.getAttribute("src")).toBe("/legacy.jpg")
    expect(doc.querySelector("[style]")).toBeNull()
  })

  it("falls back cleanly when a crop divisor or metadata is malformed", () => {
    for (const invalid of [
      { crop: { x: 0, y: 0, width: 0, height: 100 } },
      { crop: { x: Number.NaN, y: 0, width: 50, height: 100 } },
      { cropSize: { width: Number.POSITIVE_INFINITY, height: 100 } },
      { width: Number.POSITIVE_INFINITY },
    ]) {
      const doc = documentFor(<BlockImage image={{ ...image, ...invalid }} />)
      expect(doc.querySelector("img")?.getAttribute("alt")).toBe("Stored alt")
      expect(doc.querySelector("[style], span")).toBeNull()
      expect(doc.documentElement.innerHTML).not.toMatch(/NaN|Infinity/)
    }
  })

  it("gives duplicate recipes identical lossless class/CSS output", () => {
    const framed = { ...image, crop: { x: 25, y: 0, width: 50, height: 100 } }
    const doc = documentFor(
      <>
        <BlockImage image={framed} />
        <BlockImage image={framed} />
      </>
    )
    const styles = [...doc.querySelectorAll("style")]
    expect(styles).toHaveLength(2)
    expect(styles[0].textContent).toBe(styles[1].textContent)
    const images = [...doc.querySelectorAll("img")]
    expect(images[0].className).toBe(images[1].className)
    expect(doc.querySelectorAll("[style]")).toHaveLength(0)
  })

  it("replaces mounted preview CSS instead of accumulating hoisted resources", () => {
    const { container, rerender, unmount } = render(
      <BlockImage image={{ ...image, focal: { x: 23.125, y: 70 } }} />
    )
    expect(container.querySelectorAll("style")).toHaveLength(1)
    expect(container.querySelector("style")?.textContent).toContain("23.125%")
    expect(
      window.getComputedStyle(container.querySelector("img")!).objectPosition
    ).toBe("23.125% 70%")
    rerender(<BlockImage image={{ ...image, focal: { x: 23.126, y: 70 } }} />)
    expect(container.querySelectorAll("style")).toHaveLength(1)
    expect(container.querySelector("style")?.textContent).toContain("23.126%")
    expect(
      window.getComputedStyle(container.querySelector("img")!).objectPosition
    ).toBe("23.126% 70%")
    expect(container.innerHTML).not.toContain("23.125%")
    expect(container.querySelector("img")?.hasAttribute("style")).toBe(false)
    unmount()
    expect(container.querySelector("style")).toBeNull()
  })
})

describe("BlockIcon", () => {
  it("contains a 48x24 uploaded icon without changing its size attributes", () => {
    const { container, unmount } = render(<BlockIcon name={{ storageId: "s1", url: "/wide.png", width: 48, height: 24 }} className="size-6" />)
    expect(container.querySelector("img")).toHaveClass("object-contain", "size-6")
    expect(container.querySelector("img")).toHaveAttribute("width", "24")
    expect(container.querySelector("img")).toHaveAttribute("height", "24")
    unmount()
  })
  const svg = (name: string | undefined, className?: string) =>
    renderToStaticMarkup(<BlockIcon name={name} className={className} />)

  it("case 1: draws a Lucide system icon and a brand logo, hidden from assistive tech, with the class passed through", () => {
    for (const name of ["Mail", "BrandGithub"]) {
      const html = svg(name, "size-5 text-primary")
      expect(html, name).toMatch(/^<svg\b/)
      expect(html).toContain('aria-hidden="true"')
      expect(html).toContain("size-5 text-primary")
      expect(html).toContain('stroke="currentColor"')
    }
  })

  it("draws every one of the 311 system names", () => {
    for (const name of SYSTEM_ICON_NAMES) expect(svg(name), name).toMatch(/^<svg\b/)
  })

  it("case 3: today's 12 block names and 45 menu names still draw the same icon", () => {
    for (const name of [...BLOCK_ICON_NAMES, ...MENU_ICON_NAMES])
      expect(svg(name), name).toMatch(/^<svg\b/)
  })

  it("keeps drawing the six historical menu names that are not system names (old callers)", () => {
    for (const name of ["Music", "HelpCircle", "AlertCircle", "CheckCircle", "Home", "Unlock"]) {
      expect(SYSTEM_ICON_NAMES as readonly string[]).not.toContain(name)
      expect(svg(name), name).toMatch(/^<svg\b/)
    }
  })

  it("a block name draws the same markup as before the system list existed", () => {
    expect(svg("CloudUpload")).toContain("lucide-cloud-upload")
  })

  it("case 4: an empty, hand-edited or unknown name draws nothing and does not throw", () => {
    for (const bad of [undefined, "", " ", "NotAnIcon", "cloud-upload", "mail", "brand-github", "constructor", "__proto__", "toString", "hasOwnProperty"])
      expect(svg(bad), String(bad)).toBe("")
  })
})

describe("D1b button icons", () => {
  const ctx = { locale: "en", defaultLocale: "en", pagePaths: {} }
  const base: ButtonField = { id: "cta", label: "Contact", link: { type: "external", url: "https://example.com" }, enabled: true, withIcon: true }
  it.each([undefined, "left", "right"] as const)("system Mail placement %s keeps label as accessible name", (iconPlacement) => {
    const { getByRole } = render(<BlockButtons items={[{ ...base, icon: "Mail", iconPlacement }]} ctx={ctx} />)
    const link = getByRole("link", { name: "Contact" })
    expect(link.querySelector("svg")).toHaveAttribute("stroke", "currentColor")
    expect(link.querySelector("svg")?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(link.firstElementChild?.textContent).toBe(iconPlacement === "right" ? "Contact" : "")
    expect(link.lastElementChild?.textContent).toBe(iconPlacement === "right" ? "" : "Contact")
  })
  it.each(["en", "fr"])("system button icons follow label size while historical images retain size-4: %s", (locale) => {
    const { getByRole, rerender } = render(<BlockButtons items={[{ ...base, icon: "Mail" }]} ctx={{ ...ctx, locale }} />)
    const link = getByRole("link", { name: "Contact" })
    expect(link.querySelector("svg")).toHaveClass("size-[1em]", "shrink-0")
    expect(link.querySelector("svg")).not.toHaveClass("size-4")
    expect(link.querySelector("svg")?.closest('[aria-hidden="true"]')).not.toBeNull()
    rerender(<BlockButtons items={[{ ...base, icon: { url: "/old.png" } }]} ctx={{ ...ctx, locale }} />)
    expect(link.querySelector("img")).toHaveClass("size-4", "object-contain")
    expect(link.querySelector("img")).not.toHaveClass("size-[1em]")
    expect(link.querySelector("img")).toHaveAttribute("alt", "")
    expect(link.querySelector("img")?.closest('[aria-hidden="true"]')).not.toBeNull()
  })
  it("old Image-kind and new Icon-kind identical bytes keep exactly the BlockImage path", () => {
    const icon = { storageId: "same-file", url: "/old.svg", alt: "Must not name the link", width: 24, height: 24 } as NonNullable<Exclude<ButtonField["icon"], string>>
    const oldImage = { ...base, icon }
    const newIcon = { ...base, icon: structuredClone(icon) }
    const html = (row: ButtonField) => renderToStaticMarkup(<BlockButtons items={[row]} ctx={ctx} />)
    expect(html(oldImage)).toBe(html(newIcon))
    const { getByRole } = render(<BlockButtons items={[{ ...newIcon, iconPlacement: "right" }]} ctx={ctx} />)
    const link = getByRole("link", { name: "Contact" })
    const expected = renderToStaticMarkup(<BlockImage image={icon} className="size-4 shrink-0 object-contain" decorative />)
    expect(html(oldImage)).toContain(expected)
    expect(link.lastElementChild?.querySelector("img")).toHaveAttribute("src", "/old.svg")
    expect(link.lastElementChild).toHaveAttribute("aria-hidden", "true")
  })
  it("URL-only old image uses BlockImage and hidden leftover or invalid name adds no host or gap", () => {
    const icon = { url: "/legacy.png", alt: "Legacy" }
    const { getByRole, rerender } = render(<BlockButtons items={[{ ...base, icon }]} ctx={ctx} />)
    const link = getByRole("link", { name: "Contact" })
    expect(link.querySelector("img")).toHaveAttribute("alt", "")
    for (const row of [{ ...base, icon, withIcon: false }, { ...base, icon: "unknown" }]) {
      rerender(<BlockButtons items={[row]} ctx={ctx} />)
      expect(link.innerHTML).toBe("<span>Contact</span>")
    }
  })
})


describe("iconMaskStyle C2 DIRECT primitive", () => {
  const url = "https://calm-lion.convex.cloud/api/storage/abc-123"
  const yes = { one: true, light: "#e8f1fc" }
  it("emits centered contained alpha masks with WebKit support only in dark", () => {
    expect(iconMaskStyle({ dark: true, url, iconColour: yes })).toEqual({
      backgroundColor: "#e8f1fc", maskImage: `url("${url}")`, WebkitMaskImage: `url("${url}")`,
      maskMode: "alpha", maskPosition: "center", WebkitMaskPosition: "center",
      maskSize: "contain", WebkitMaskSize: "contain", maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat",
    })
    expect(iconMaskStyle({ dark: true, url: "http://127.0.0.1:4890/api/storage/abc-123", iconColour: yes })).toBeDefined()
    expect(iconMaskStyle({ dark: true, url: "https://storage.convex.dev/file?storageId=abc-123", iconColour: yes })).toBeDefined()
  })
  it.each([undefined, null, { one: false }, {}, { one: true }, { one: "true", light: "#ffffff" },
    { one: true, light: "red" }, { one: true, light: "#fff" }, { one: true, light: "#ffffff; color:red" },
    { one: true, light: "url(https://evil.test)" }, { one: true, light: "var(--x)" },
  ])("no override for absent/no/unsafe verdict %j", (iconColour) => {
    expect(iconMaskStyle({ dark: true, url, iconColour })).toBeUndefined()
  })
  it("never changes light mode", () => {
    expect(iconMaskStyle({ dark: false, url, iconColour: yes })).toBeUndefined()
  })
  it.each([undefined, null, {}, "", "javascript:alert(1)", "data:image/svg+xml,x", "blob:abc", "//evil.test/x",
    "/api/storage/abc", "/_next/image?url=x&w=96&q=75", "https://evil.test/api/storage/abc",
    "https://evil.convex.cloud.evil.test/api/storage/abc", "https://a.convex.cloud/api/storage/a#x",
    "https://a.convex.cloud/api/storage/a?x=1", "https://user:pw@a.convex.cloud/api/storage/a",
    "https://a.convex.cloud/api/storage/a%22", "https://a.convex.cloud/api/storage/a%0a",
    "https://a.convex.cloud/api/storage/a\\evil", "https://a.convex.cloud/api/storage/a\n",
    'https://a.convex.cloud/api/storage/a");color:red;/*',
    "https://a.convex.cloud/other", "http://evil.test/api/storage/a",
  ])("rejects unsafe URLs %j", (url) => {
    expect(iconMaskStyle({ dark: true, url, iconColour: yes })).toBeUndefined()
  })
})
