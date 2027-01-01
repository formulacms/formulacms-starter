import { makeFunctionReference } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"

/** Ancestor availability is read per page, outside shared list projections. */
export const pageAncestorAvailability = makeFunctionReference<
  "query", { pageId: Id<"pages"> }, { locale: string; ancestorNotPublic: boolean }[]
>("cms/publication:getPageAncestorAvailability")

// Explicit reference until the release unit regenerates the protected API bindings.
export const pageMenuMembership = makeFunctionReference<
  "query", { pageId: Id<"pages"> }, boolean
>("cms/menuMembership:isPageInLiveMenu")

/** The live menus a page is linked from, by slug, sorted by slug. */
export const pageLiveMenus = makeFunctionReference<
  "query", { pageId: Id<"pages">; locale?: string }, { slugs: string[]; truncated: boolean }
>("cms/menuMembership:listPageLiveMenus")

/** Up to three published pages that use this page through a relation. */
export const pagePublishedReferrers = makeFunctionReference<
  "query",
  { pageId: Id<"pages">; locale?: string },
  { pages: { pageId: Id<"pages">; title: string }[]; more: number }
>("cms/publication:listPublishedPageReferrers")

/** Up to three published pages under this page that go offline with it. */
export const pagePublishedDescendants = makeFunctionReference<
  "query",
  { pageId: Id<"pages">; locale?: string },
  { pages: { pageId: Id<"pages">; title: string }[]; more: number; truncated: boolean }
>("cms/publication:listPublishedPageDescendants")
