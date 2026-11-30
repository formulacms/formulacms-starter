import { ConvexError } from "convex/values"
import type { Doc } from "../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../_generated/server"
import { addressPageLifecycle, type AddressReadCache } from "./publishing/snapshots"

/**
 * Lifecycle eligibility for removal disclosures, independent of routing (a
 * published non-routable page still counts). Use the address reader's unique
 * lifecycle authority; a completed purge or an orphan has no live page.
 */
export async function isLivePageSelection(
  ctx: MutationCtx | QueryCtx,
  selection: Doc<"pageLocalePublicationStates">,
  cache: AddressReadCache = new Map()
): Promise<boolean> {
  if (!selection.hasCurrentSnapshot || !selection.currentSnapshotId) return false
  const pageKey = `page:${selection.pageId}`
  if (!cache.has(pageKey)) cache.set(pageKey, ctx.db.get("pages", selection.pageId))
  if (!(await cache.get(pageKey))) return false
  try {
    const lifecycle = await addressPageLifecycle(ctx, selection.pageId, cache)
    return lifecycle.lifecycleState === "active"
  } catch (error) {
    // Missing/ambiguous lifecycle authority cannot establish a live page.
    if (error instanceof ConvexError && error.data === "PAGE_ADDRESS_STATE_INVALID") {
      return false
    }
    throw error
  }
}
