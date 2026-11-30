import { createSampleBlock } from "@/convex/lib/blocks/sample"
import { blockProfile } from "@/test-utils/block-profile"
import { expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { HeroAgency } from "@/components/blocks/hero-agency"


it("NEW renders actual unqueried public source without renderer/revision/location stamps", blockProfile([]), () => {
  const block = createSampleBlock("hero-agency")
  const pageHeading = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Page Heading" }] }] })
  const html = renderToStaticMarkup(
    <HeroAgency
      block={block}
      ctx={{ locale: "en", defaultLocale: "en", pagePaths: {}, outline: { base: 1, pageHeading, fields: {}, block } }}
    />
  )
  expect(html).toContain("<h1")
  expect(html).toContain("Page Heading")
  expect(html).not.toMatch(/data-preview-(renderer|revision)|data-tweak-loc/)
})
