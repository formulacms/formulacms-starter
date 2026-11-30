import { readFileSync } from "node:fs"
import { join } from "node:path"
import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { DefaultBlockBodyContent } from "./default-block-body"
import { PAGE_HEADING_HOST_CLASS, PageHeadingHost } from "./page-heading-host"

function hostClasses(container: HTMLElement) {
  const h1 = container.querySelector("h1")
  expect(h1).not.toBeNull()
  return [...(h1!.closest(`div.${"max-w-content"}`)?.classList ?? [])].sort()
}

describe("page Heading host", () => {
  for (const [locale, text] of [["en", "Hello"], ["fr", "Bonjour"]] as const) {
    it(`preview and public hosts share one wrapper class list (${locale})`, () => {
      const ctx: BlockRenderContext = { locale, defaultLocale: "en", pagePaths: {} }
      const pub = render(
        <DefaultBlockBodyContent content={{ heading: text } as never} blocks={[]} ctx={ctx} />
      )
      const publicClasses = hostClasses(pub.container)
      pub.unmount()
      const preview = render(<PageHeadingHost ctx={ctx} pageHeading={text as never} />)
      expect(hostClasses(preview.container)).toEqual(publicClasses)
      expect(publicClasses).toEqual(PAGE_HEADING_HOST_CLASS.split(" ").sort())
    })
  }

  it("the admin preview renders the shared host, not a copied class list", () => {
    const src = readFileSync(
      join(process.cwd(), "components/admin/page-live-preview-canvas.tsx"),
      "utf8"
    )
    expect(src).toContain("<PageHeadingHost")
    expect(src).not.toMatch(/max-w-6xl px-6 pt-6/)
  })
})
