import { blockDefs, type Block } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import { contentTypeDefs, type ContentType } from "@/convex/lib/contentTypes"
import { humanize } from "@/lib/humanize"
import en from "@/messages/admin/en.json"
import { ConvexError } from "convex/values"
import type { PrePublishChecklist } from "./types"
import type { PrePublishChecklistItem } from "./types"

export const CHECKLIST_FIELD_MESSAGE_KEYS = {
  name: "name",
  socials: "socials",
  authorIds: "authorIds",
  tags: "tags",
  category: "category",
  featured: "featured",
  promoteToFront: "promoteToFront",
  title: "title",
  heading: "heading",
  metaTitle: "metaTitle",
  metaDescription: "metaDescription",
  roleTitle: "roleTitle",
} as const

export function checklistItemKey(item: PrePublishChecklistItem): string {
  return `${item.code}:${item.locales?.join(",") ?? ""}${item.field || item.params?.blockId ? `:${item.params?.blockId ?? ""}:${item.field ?? ""}` : ""}`
}

export function checklistItemsKey(items: PrePublishChecklistItem[]): string {
  return items.map(checklistItemKey).sort().join("|")
}

export function publishChecklistCountLabel(
  blockerCount: number,
  warningCount: number
): string {
  if (blockerCount > 0) {
    return `${blockerCount} blocker${blockerCount === 1 ? "" : "s"}`
  }
  if (warningCount > 0) {
    return `${warningCount} warning${warningCount === 1 ? "" : "s"}`
  }
  return "Ready"
}
type ChecklistMessageKey =
  keyof (typeof import("@/messages/admin/en.json"))["editor"]["prePublish"]["items"]
type KnownChecklistCode =
  import("@/convex/lib/publishing/checklist").PrePublishChecklistItem["code"]

// The closed server union makes every newly introduced code require a client
// translation. Unknown future codes alone use the compatibility message.
const CHECKLIST_MESSAGE_KEYS = {
  missing_default_locale_title: "missingDefaultTitle",
  missing_default_locale_content: "missingDefaultContent",
  missing_heading: "missingHeading",
  opener_not_first: "openerNotFirst",
  missing_seo_description: "missingSeoDescription",
  missing_enabled_locale_translation: "missingTranslation",
  missing_required_block_field: "missingBlockField",
  missing_required_field: "missingRequiredField",
  missing_image_alt_text: "missingImageAlt",
  broken_internal_link: "missingTarget",
  archived_relation_target: "unpublishedTarget",
} as const satisfies Record<KnownChecklistCode, ChecklistMessageKey>

/** Use the same localized reason as readiness when the saved draft changes
 * between the readiness query and the Publish mutation. */
export function publishBlockerMessage(
  error: unknown,
  itemMessage: (item: PrePublishChecklistItem) => string
): string | undefined {
  if (!(error instanceof ConvexError)) return
  const data = error.data
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !("code" in data) ||
    data.code !== "PAGE_PUBLISH_BLOCKED" ||
    typeof data.locale !== "string" ||
    !Array.isArray(data.blockers)
  ) return

  const first: unknown = data.blockers[0]
  if (
    !first ||
    typeof first !== "object" ||
    !("code" in first) ||
    typeof first.code !== "string" ||
    !Object.hasOwn(CHECKLIST_MESSAGE_KEYS, first.code)
  ) return

  const params = ("params" in first ? first.params : undefined) as
    PrePublishChecklistItem["params"]
  if (params?.fieldName !== undefined && typeof params.fieldName !== "string") return
  const field = typeof params?.fieldName === "string"
    ? params.fieldName.match(/^[^.\[]+/)?.[0]
    : undefined
  const type = params?.contentType
  const isSharedField =
    first.code === "missing_required_field" &&
    field &&
    type &&
    Object.hasOwn(contentTypeDefs, type) &&
    Object.hasOwn(contentTypeDefs[type as ContentType].sharedFields, field)
  return itemMessage({
    code: first.code,
    severity: "blocker",
    message: "",
    params,
    ...("field" in first && typeof first.field === "string" ? { field: first.field } : {}),
    ...(isSharedField ? {} : { locales: [data.locale] }),
  })
}

export function translateChecklistItem(
  item: PrePublishChecklistItem,
  t: (key: ChecklistMessageKey, values?: Record<string, string>) => string,
  labels: {
    /** The resolved "Block › Field" label only; undefined keeps the scoped block-level wording. */
    block?: (item: PrePublishChecklistItem) => string | undefined
    blockType?: (type: string) => string
    contentType?: (type: string) => string
    field?: (field: string) => string
  } = {}
): string {
  // The editor already worded its own untranslated-tab item.
  if (item.absentLanguage) return item.absentLanguage.text
  if (!Object.hasOwn(CHECKLIST_MESSAGE_KEYS, item.code)) return item.message
  const code = item.code as KnownChecklistCode
  let key: ChecklistMessageKey = CHECKLIST_MESSAGE_KEYS[code]
  const params = item.params
  const locale =
    item.locales?.map((value) => value.toUpperCase()).join(", ") || t("locale")
  const scope = item.locales?.length ? `${locale} ` : ""
  const contentType = params?.contentType
    ? (labels.contentType?.(params.contentType) ?? params.contentType)
    : t("contentType")
  const blockType = params?.blockType
    ? (labels.blockType?.(params.blockType) ?? params.blockType)
    : t("blockType")
  if (item.code === "missing_required_block_field") {
    const resolved = labels.block && params?.blockType ? labels.block(item) : undefined
    // One scope rule: a resolved "Block › Field" label carries no locale scope.
    if (params?.variant === "link_pair")
      return t("missingBlockLinkPair", resolved ? { scope: "", blockType: resolved } : { scope, blockType })
    // One image wording (#245): the resolved label, else the named field below.
    if (resolved)
      return t(params?.variant === "image" ? "missingResolvedBlockImage" : "missingResolvedBlockField", { label: resolved })
  }
  const rawField = params?.fieldName ?? item.field
  const imageField = params?.variant === "image" && params.fieldName
  const translatedField = rawField ? (labels.field?.(rawField) ?? rawField) : t("field")
  const field = imageField && params?.blockType && translatedField === rawField
    ? humanize(imageField.split(".").at(-1) ?? imageField)
    : translatedField
  const context = params?.contentType
    ? contentType
    : params?.blockType
      ? blockType
      : t("content")

  switch (code) {
    case "missing_required_field":
      if (params?.variant === "body" || item.field === "body") {
        key = "missingBody"
      }
      break
    case "missing_required_block_field":
      if (params?.variant === "image") key = "missingBlockImage"
      if (params?.variant === "relation") key = "missingBlockRelation"
      break
    case "broken_internal_link":
      if (params?.variant === "missing_link_target") key = "missingLinkTarget"
      if (params?.variant === "disallowed_type") key = "disallowedTarget"
      break
    case "archived_relation_target":
      if (params?.contentType) {
        key = params.localeSpecific
          ? "unpublishedDescriptorTargetLocales"
          : "unpublishedDescriptorTarget"
      } else if (params?.localeSpecific) key = "unpublishedTargetLocales"
      break
  }

  if (imageField && (code === "missing_required_block_field" || code === "missing_required_field")) {
    key = "missingImageInField"
  }

  return t(key, {
    locale,
    scope,
    contentType,
    blockType,
    field,
    context,
    title: params?.targetTitle ?? t("untitled"),
  })
}

/** Mirror opener placement against the current unsaved locale, preserving other locales. */
export function withCurrentOpenerPlacement(
  checklist: PrePublishChecklist,
  blocks: Block[],
  locale: string
): PrePublishChecklist {
  const warnings = checklist.warnings.filter(
    (item) =>
      item.code !== "opener_not_first" || !item.locales?.includes(locale)
  )
  const visible = blocks.filter((block) => readBlock(block).enabled !== false)
  if (
    visible.some((block, index) => {
      const def = blockDefs[readBlock(block).type as keyof typeof blockDefs]
      return index !== 0 && def && "opensPage" in def && def.opensPage
    })
  )
    warnings.push({
      code: "opener_not_first",
      severity: "warning",
      field: "content.blocks",
      locales: [locale],
      message: en.editor.prePublish.items.openerNotFirst,
    })
  return { ...checklist, warnings }
}
