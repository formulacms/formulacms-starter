import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { resolvePageOutline } from "@/lib/blocks/page-outline"
import { BlockList } from "./block-list"
const title = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text }],
      },
    ],
  })
describe("page-owned Hero region names", () => {
  it.each(["en", "fr"])(
    "labels only the actual opening Heading in %s",
    (locale) => {
      const first = { ...createSampleBlock("hero"), id: "first" }
      const later = { ...createSampleBlock("hero"), id: "later" }
      const blocks = [first, later]
      const outline = resolvePageOutline({
        blocks,
        locale,
        mode: "page",
        pageHeading: title(locale === "fr" ? "Notre équipe" : "Our team"),
      })
      const doc = new DOMParser().parseFromString(
        renderToStaticMarkup(
          <BlockList
            blocks={blocks}
            outline={outline}
            ctx={{ locale, defaultLocale: "en", pagePaths: {} }}
          />
        ),
        "text/html"
      )
      expect(
        doc.querySelector("section")?.getAttribute("aria-labelledby")
      ).toBe("first-heading")
      expect(doc.querySelector("#later-heading")).toBeNull()
      expect(doc.querySelectorAll("h1")).toHaveLength(1)
      expect(first.primary).not.toHaveProperty("title")
    }
  )
  it("keeps sampled section Hero names distinct without changing the visible Heading", () => {
    const blocks = ["first", "second"].map((id) => ({
      ...createSampleBlock("hero"),
      id,
    }))
    const outline = resolvePageOutline({
      blocks,
      locale: "en",
      mode: "section",
    })
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(
        <BlockList
          blocks={blocks}
          outline={outline}
          ctx={{ locale: "en", defaultLocale: "en", pagePaths: {} }}
        />
      ),
      "text/html"
    )
    expect(
      [...doc.querySelectorAll("section")].map((node) =>
        node.getAttribute("aria-label")
      )
    ).toEqual(["Your morning starts here 1", "Your morning starts here 2"])
    expect(
      [...doc.querySelectorAll("h2")].map((node) => node.textContent)
    ).toEqual(["Your morning starts here", "Your morning starts here"])
  })
})
