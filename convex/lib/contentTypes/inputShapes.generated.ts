// Generated from convex/lib/contentTypes/content-types.manifest.json. Do not edit; run pnpm content-types:sync.

import { v } from "convex/values"

import { storedBlockValidator } from "../blocks"

import type { ContentType } from "./index"

import { perLanguageDraftValidatorFields as perLanguageInput } from "./perLanguageFields"

import { pageContentType } from "./page"

const pageDraftInput = v.object({
  pageType: v.literal("page"),
  localized: pageContentType.localizedValidator,
  blocks: v.array(storedBlockValidator),
  ...perLanguageInput,
})

export const contentDraftInputValidator = v.union(
  pageDraftInput
)

type _EnumeratedDraftArms = "page"

type _DraftArmsMatchRegistry = _EnumeratedDraftArms extends ContentType
  ? ContentType extends _EnumeratedDraftArms
    ? true
    : never
  : never

const _draftArmsGuard: _DraftArmsMatchRegistry = true
void _draftArmsGuard
