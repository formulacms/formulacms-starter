// Generated from convex/lib/contentTypes/content-types.manifest.json. Do not edit; run pnpm content-types:sync.

import type { ContentType } from "@/convex/lib/contentTypes"

import type { ContentTypeRenderer } from "./types"

import { PageRenderer } from "./page"

export const contentTypeRenderers: Partial<
  Record<ContentType, ContentTypeRenderer>
> = {
  page: { kind: "blockBody", Component: PageRenderer },
}
