import { blockProfile } from "@/test-utils/block-profile"
import type { HeroAgencyBlock } from "@/convex/lib/blocks/heroAgency"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { HeroAgency } from "./hero-agency"

const title = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Bold", marks: [{ type: "bold" }] },
        { type: "text", text: " italic", marks: [{ type: "italic" }] },
        { type: "text", text: " retired", marks: [{ type: "strike" }] },
        {
          type: "text",
          text: " highlighted",
          marks: [{ type: "highlight" }],
        },
      ],
    },
  ],
})

describe("HeroAgency title", () => {
  it(
    "renders inline rich-text emphasis inside its semantic heading",
    blockProfile([]),
    () => {
      const block: HeroAgencyBlock = {
        id: "hero",
        type: "hero-agency",
        enabled: true,
        primary: {
          eyebrow: "Services",
          description: '{"type":"doc","content":[]}',
        },
        items: [],
      }

      const html = renderToStaticMarkup(
        <HeroAgency
          block={block}
          ctx={{
            outline: { base: 2, pageHeading: title, fields: {}, block },
            locale: "en",
            defaultLocale: "en",
            pagePaths: {},
            relationCards: {},
          }}
        />
      )

      const host = document.createElement("div")
      host.innerHTML = html
      expect(host.querySelector("#hero-heading")?.tagName).toBe("H2")
      expect(html).toContain("<strong>Bold</strong>")
      expect(html).toContain("<em> italic</em>")
      expect(html).toContain("<s> retired</s>")
      expect(html).toContain("<mark> highlighted</mark>")
    }
  )

  it("renders no title outside its opening slot", blockProfile([]), () => {
    const block: HeroAgencyBlock = {
      id: "legacy-hero",
      type: "hero-agency",
      enabled: true,
      primary: {
        eyebrow: "Services",
        description: '{"type":"doc","content":[]}',
      },
      items: [],
    }

    const html = renderToStaticMarkup(
      <HeroAgency
        block={block}
        ctx={{
          locale: "en",
          defaultLocale: "en",
          pagePaths: {},
          relationCards: {},
        }}
      />
    )

    expect(html).not.toContain("<h")
  })
})
