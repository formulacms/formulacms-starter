import { vi } from "vitest"

// The tests prove formulacms, not the look or the words of one site. So each of them gets the header, the footer,
// the parts, the fonts and the words of formulacms, also where the site owner has files of their own in site/.
vi.mock("@/lib/site/text.generated", () => ({ siteText: {} }))
vi.mock("@/lib/site/parts.generated", () => import("@/test-utils/library-parts"))
vi.mock("@/lib/site/fonts.generated", () => import("@/lib/fonts"))
vi.mock("@/lib/site/chrome.generated", async () => ({
  SiteHeader: (await import("@/lib/site/templates/header")).SiteHeader,
  SiteFooter: (await import("@/lib/site/templates/footer")).SiteFooter,
}))
