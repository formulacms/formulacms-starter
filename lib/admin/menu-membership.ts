import { makeFunctionReference } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"

// Explicit reference until the release unit regenerates the protected API bindings.
export const pageMenuMembership = makeFunctionReference<
  "query", { pageId: Id<"pages"> }, boolean
>("cms/menuMembership:isPageInLiveMenu")
