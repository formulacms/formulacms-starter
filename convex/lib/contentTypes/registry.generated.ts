// Generated from convex/lib/contentTypes/content-types.manifest.json. Do not edit; run pnpm content-types:sync.

import { v } from "convex/values"

import type { ContentTypeDescriptor } from "./types"

import { pageContentType } from "./page"

export const contentTypeDefs = {
  page: pageContentType,
} as const satisfies Record<string, ContentTypeDescriptor>

export const contentTypeValidator = v.union(
  v.literal("page")
)

type _RegisteredContentType = "page"
type _RegistryMatchesValidator = keyof typeof contentTypeDefs extends
  _RegisteredContentType
  ? _RegisteredContentType extends keyof typeof contentTypeDefs
    ? true
    : never
  : never
const _registryValidatorGuard: _RegistryMatchesValidator = true
void _registryValidatorGuard
