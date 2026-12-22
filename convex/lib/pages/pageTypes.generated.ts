// Generated from convex/lib/contentTypes/content-types.manifest.json. Do not edit; run pnpm content-types:sync.

import { v } from "convex/values"

export const PAGE_TYPES = [
  "page",
] as const

export const pageTypeValidator = v.union(
  v.literal("page")
)
