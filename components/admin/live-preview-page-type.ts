import {
  contentTypeDefs,
  isActiveContentType,
  type ContentType,
} from "@/convex/lib/contentTypes"
import { isRoutableContentType } from "@/convex/lib/contentTypes/routing"

/**
 * Content types that reach the private live preview frame: every active
 * content type with a block body or a public address, derived from the registry so
 * no second list can drift (owner, 2026-11-20: every content type has a live
 * preview). A type with neither has no page to show. The enforcement test in
 * `live-preview-page-type.test.ts` fails when a registered type is refused.
 *
 * This module imports descriptors only, never the renderers, so the parent
 * editor bundle stays free of the child document's renderers. The client
 * frame, the bridge, the frame route and its server action share it.
 */
export type LivePreviewPageType = ContentType

export function supportsLivePreviewFrame(
  pageType: unknown
): pageType is LivePreviewPageType {
  return (
    typeof pageType === "string" &&
    // Active implies registered: the active set is checked against the registry.
    isActiveContentType(pageType) &&
    (contentTypeDefs[pageType as ContentType].capabilities.blockBody ||
      isRoutableContentType(pageType))
  )
}
