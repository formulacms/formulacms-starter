/** Public renderer registry for the curated starter content-type catalog. */

import type { ContentType } from "@/convex/lib/contentTypes"
import type { ContentTypeRenderer } from "./types"
import { contentTypeRenderers } from "./renderers.generated"


export function getContentTypeRenderer(type: ContentType): ContentTypeRenderer {
  const renderer = contentTypeRenderers[type]
  if (!renderer) {
    throw new Error(`No public renderer is shipped for content type: ${type}`)
  }
  return renderer
}

export type {
  ContentTypeRenderer,
  BlockBodyRendererProps,
  PureFormRendererProps,
} from "./types"
