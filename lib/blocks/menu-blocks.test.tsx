import { prerender } from "react-dom/static"
import { beforeEach, expect, test, vi } from "vitest"
import { ARCHIVED_BLOCK_TYPES, activeBlockTypes, readBlockDefinition } from "@/convex/lib/blocks"
import type { Block } from "@/convex/lib/blocks"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { createSampleBlock } from "@/lib/blocks/sample"
import { needsForms } from "@/lib/forms/contact-block"
import { drawPublicMenuBlocks } from "./menu-blocks.server"

vi.mock("next/navigation", async (actual) => ({ ...(await actual<object>()), usePathname: () => "/en" }))
vi.mock("next/cache", () => ({ unstable_cache: (read: unknown) => read }))
vi.mock("@/app/(public)/[locale]/_actions/contact", () => ({ submitContactAction: async () => ({ status: "idle" }) }))
// The modules of blocks are on; no page, picture or post is found.
vi.mock("convex/nextjs", () => ({ fetchQuery: async () => ({ form: true }) }))
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}))

async function menuHtml(type: string, isPreview: boolean) {
  // Its pictures are not chosen yet: a page preview shows an empty place for them, a visitor sees none.
  const block = JSON.parse(JSON.stringify({ ...createSampleBlock(type as Block["type"]), id: "b" }, (_, value) =>
    value && typeof value === "object" && "url" in value && "alt" in value ? { url: "", alt: "" } : value)) as StoredBlock
  const nav = [{ id: "news", label: "News", panel: { columns: 1 as const, sections: [], blocks: [block] } }]
  const drawn = await drawPublicMenuBlocks(nav, "en", { defaultLocale: "en", languageVersion: 1 }, isPreview)
  const { prelude } = await prerender(drawn.news, { onError: () => {} })
  return await new Response(prelude).text()
}

const types = activeBlockTypes(ARCHIVED_BLOCK_TYPES)
const forms = types.filter((type) => needsForms(readBlockDefinition(type)))

test.each(forms)("in Draft Mode the form of %s in the menu takes no words and sends nothing, as in the page", async (type) => {
  const [visitor, preview] = [await menuHtml(type, false), await menuHtml(type, true)]
  expect(visitor).toMatch(/<button type="submit"/)
  expect(visitor).not.toMatch(/readonly/i)
  expect(preview).not.toMatch(/<button type="submit"/)
  expect(preview.match(/<(?:input|textarea)[^>]* readonly/gi)).toHaveLength(3)
})

test.each(types.filter((type) => !forms.includes(type)))("in Draft Mode %s in the menu is what visitors get", async (type) => {
  const visitor = await menuHtml(type, false)
  expect(visitor).toContain("data-menu-blocks")
  expect(await menuHtml(type, true)).toBe(visitor)
})
