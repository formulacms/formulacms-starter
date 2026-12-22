// Generated from convex/lib/contentTypes/content-types.manifest.json. Do not edit; run pnpm content-types:sync.

import { v } from "convex/values"

import { systemPageFields, stagingBookkeepingFields, stagingSystemFields } from "../pages/storageFields"

import { armLocalizedContentValidator, armLocalizedContentValidatorNoBlocks, optionalizeSharedFieldsForStaging, stagedOverlayExtras } from "./schemaShapes"

import { pageContentType } from "./page"

export const pageArmFields = {
  ...systemPageFields,
  ...pageContentType.sharedValidator.fields,
  pageType: v.literal("page"),
  content: v.optional(
    v.record(v.string(), armLocalizedContentValidator(pageContentType))
  ),
} as const

export const pagesTableValidator = v.union(
  v.object(pageArmFields)
)

export const pageStagingArmFields = {
  ...stagingBookkeepingFields,
  ...stagingSystemFields,
  ...optionalizeSharedFieldsForStaging(pageContentType.sharedValidator.fields),
  pageType: v.literal("page"),
  content: v.optional(
    v.record(v.string(), armLocalizedContentValidator(pageContentType))
  ),
} as const

export const pageStagingTableValidator = v.union(
  v.object(pageStagingArmFields)
)

export const pageStagingDocValidator = v.union(
  v.object({
    _id: v.id("pageStaging"),
    _creationTime: v.number(),
    ...pageStagingArmFields,
  })
)

export const pageDocValidator = v.union(
  v.object({
    _id: v.id("pages"),
    _creationTime: v.number(),
    ...pageArmFields,
  })
)

export const pageWithStagedOverlayValidator = v.union(
  v.object({
    _id: v.id("pages"),
    _creationTime: v.number(),
    ...pageArmFields,
    ...stagedOverlayExtras,
  })
)
