import { vi } from "vitest"

// The tests prove formulacms, not the look or the words of one site. So each of them gets the header, the footer,
// the parts, the fonts, the scripts and the words of formulacms, also where the site owner has files of their own in site/.
// The same for Hero, Rich text and Contact form: a test that writes a page with them uses the ones of formulacms, whose
// files stay in every site. The blocks of the site owner are checked in lib/blocks/authoring/coverage-build.node.test.ts.
vi.mock("@/lib/site/text.generated", () => ({ siteText: {} }))
vi.mock("@/lib/site/parts.generated", () => import("@/test-utils/library-parts"))
vi.mock("@/lib/site/fonts.generated", () => import("@/lib/fonts"))
vi.mock("@/lib/site/chrome.generated", async () => ({
  SiteHeader: (await import("@/lib/site/templates/header")).SiteHeader,
  SiteFooter: (await import("@/lib/site/templates/footer")).SiteFooter,
}))
vi.mock("@/lib/site/scripts.generated", async () => ({ siteScripts: await import("@/lib/site/templates/scripts") }))
const block = async (path: string) => (await import("@/test-utils/library-blocks")).libraryBlock(path)
vi.mock("@/site/blocks/hero/descriptor", () => block("convex/lib/blocks/hero.ts"))
vi.mock("@/site/blocks/hero/renderer", () => block("components/blocks/hero.tsx"))
vi.mock("@/site/blocks/hero/renderer?tweak-loc", () => block("components/blocks/hero.tsx"))
vi.mock("@/site/blocks/rich-text/descriptor", () => block("convex/lib/blocks/richText.ts"))
vi.mock("@/site/blocks/rich-text/renderer", () => block("components/blocks/rich-text.tsx"))
vi.mock("@/site/blocks/rich-text/renderer?tweak-loc", () => block("components/blocks/rich-text.tsx"))
vi.mock("@/site/blocks/contact-form/descriptor", () => block("convex/lib/blocks/contactForm.ts"))
vi.mock("@/site/blocks/contact-form/renderer", () => block("components/blocks/contact-form.tsx"))
vi.mock("@/site/blocks/contact-form/renderer?tweak-loc", () => block("components/blocks/contact-form.tsx"))
