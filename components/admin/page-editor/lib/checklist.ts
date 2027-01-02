import { readBlockDefinition, type Block, type Primitive } from "@/convex/lib/blocks"
import { readBlock, type BlockStructure } from "@/convex/lib/blocks/identity"
import {
  blockFieldGaps,
  fieldPath,
  isWarningGap,
  type BlockFieldGap,
} from "@/convex/lib/blocks/requiredFields"
import { contentTypeDefs, type ContentType } from "@/convex/lib/contentTypes"
import { pageNameKind } from "@/convex/lib/contentTypes/pageHeading"
import { countPageHeadings } from "@/lib/blocks/count-page-h1"
import { missingFieldItem, type EntryFieldScope } from "@/convex/lib/publishing/entryFields"
import { sampleLinkHost } from "@/convex/lib/publishing/sampleLinks"
import { walkFieldMap } from "@/convex/lib/blocks/walk"
import { humanize, humanizeFieldPath } from "@/lib/humanize"
import { ConvexError } from "convex/values"
import { parseFieldPath } from "./field-path"
import type { PrePublishChecklist } from "./types"
import type { PrePublishChecklistItem } from "./types"

export const CHECKLIST_FIELD_MESSAGE_KEYS = {
  name: "name",
  socials: "socials",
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
  missing_default_locale_title: "missingTitle",
  missing_default_locale_content: "missingDefaultContent",
  missing_heading: "missingHeading",
  h1_missing: "h1Missing",
  h1_multiple: "h1Multiple",
  missing_seo_description: "missingSeoDescription",
  missing_enabled_locale_translation: "missingTranslation",
  missing_required_block_field: "missingBlockField",
  missing_required_field: "missingRequiredField",
  missing_image_alt_text: "missingImageAlt",
  broken_internal_link: "missingTarget",
  archived_relation_target: "unpublishedTarget",
  sample_link: "sampleLink",
  missing_link_address: "missingLinkAddress",
  missing_address: "missingAddress",
  placeholder_image: "placeholderImage",
  placeholder_icon: "placeholderIcon",
  optional_empty: "optionalEmpty",
  list_without_posts: "listWithoutPosts",
  list_not_fillable: "listNotFillable",
  list_without_title: "listWithoutTitle",
  list_place_empty: "listPlaceEmpty",
} as const satisfies Record<KnownChecklistCode, ChecklistMessageKey>

/** The missing text is a page name; other types miss a title. */
export function isMissingPageName(item: PrePublishChecklistItem): boolean {
  const type = item.params?.contentType
  return (
    item.code === "missing_default_locale_title" &&
    type !== undefined &&
    Object.hasOwn(contentTypeDefs, type) &&
    pageNameKind(contentTypeDefs[type as ContentType]) === "name"
  )
}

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
    (data.code !== "PAGE_PUBLISH_BLOCKED" && data.code !== "MENU_BLOCK_INCOMPLETE") ||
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
  if (item.code === "script_packages")
    return t("scriptPackages", { block: labels.blockType?.(item.params!.blockType!) ?? item.params!.blockType!, sentence: item.message })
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
  if (item.code === "sample_link") {
    const resolved = labels.block && params?.blockType ? labels.block(item) : undefined
    return resolved ? t("sampleLinkResolved", { label: resolved }) : t("sampleLink", { scope, blockType })
  }
  if (item.code === "placeholder_image" || item.code === "placeholder_icon" || item.code === "missing_link_address") {
    const resolved = labels.block && params?.blockType ? labels.block(item) : undefined
    return t(key, {
      label: resolved ?? (isEntryFieldItem(item)
        ? humanizeFieldPath(item.params!.fieldName!)
        : labels.field?.(params?.fieldName ?? item.field ?? "") ?? params?.fieldName ?? item.field ?? t("field")),
    })
  }
  if (item.code === "optional_empty" || item.code.startsWith("list_")) {
    // The resolved label is "Block › Field"; the sentence names the two apart.
    const field = labels.block?.(item)?.slice(`${blockType} › `.length)
    return t(key, { block: blockType, field: field ?? params?.fieldName ?? t("field") })
  }
  if (item.code === "missing_required_block_field") {
    const resolved = labels.block && params?.blockType ? labels.block(item) : undefined
    // One scope rule: a resolved "Block › Field" label carries no locale scope.
    if (params?.variant === "link_pair")
      return t("missingBlockLinkPair", resolved ? { scope: "", blockType: resolved } : { scope, blockType })
    // One wording for an image: the resolved label, else the named field below.
    if (resolved)
      return t(params?.variant === "image" ? "missingResolvedBlockImage" : "missingResolvedBlockField", { label: resolved })
  }
  const rawField = params?.fieldName ?? item.field
  const imageField = params?.variant === "image" && params.fieldName
  const translatedField = rawField ? (labels.field?.(rawField) ?? rawField) : t("field")
  const field = imageField && params?.blockType && translatedField === rawField
    ? humanize(imageField.split(".").at(-1) ?? imageField)
    : params?.contentType && rawField && translatedField === rawField
      ? humanizeFieldPath(rawField)
      : translatedField
  const context = params?.contentType
    ? contentType
    : params?.blockType
      ? blockType
      : t("content")

  switch (code) {
    case "missing_default_locale_title":
      // The server calls every published language "default"; only the editor
      // knows which one is (`withCurrentHeading`).
      if (params?.localeSpecific === false)
        key = isMissingPageName(item) ? "missingDefaultName" : "missingDefaultTitle"
      else if (isMissingPageName(item)) key = "missingName"
      break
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
    count: String(params?.count ?? ""),
    scope,
    contentType,
    blockType,
    field,
    context,
    title: params?.targetTitle ?? t("untitled"),
  })
}

/** Recompute only this language's H1 warnings from the current draft. */
export function withCurrentH1Warnings(
  checklist: PrePublishChecklist,
  { blocks, locale, pageHeading, pageType, availability }: {
    blocks: Block[]
    locale: string
    pageHeading?: string
    pageType: string
    availability?: Readonly<Record<string, boolean>>
  }
): PrePublishChecklist {
  const warnings = checklist.warnings.filter((item) =>
    (item.code !== "h1_missing" && item.code !== "h1_multiple") || !item.locales?.includes(locale)
  )
  if (blocks.some((block) => readBlock(block).enabled !== false)) {
    const count = countPageHeadings({ blocks, pageHeading, pageType, availability })
    if (count && count.headings > 0 && count.h1 !== 1) {
      warnings.push({
        code: count.h1 === 0 ? "h1_missing" : "h1_multiple",
        severity: "warning",
        message: "",
        ...(count.h1 > 1 ? { params: { count: count.h1 } } : {}),
        field: "content.blocks",
        locales: [locale],
      })
    }
  }
  return { ...checklist, warnings }
}

/** The field name relative to its root (`image`, `[0].image`), as the server
 * checklist names it (convex/lib/publishing/checklist.ts `blockFieldName`). */
function blockGapFieldName(locale: string, block: Pick<BlockStructure, "type">, path: string): string {
  const root = path.startsWith("items") ? "items" : "primary"
  const field = fieldPath(locale, block, path)
  return field.slice(fieldPath(locale, block, root).length).replace(/^\./, "") || root
}

/**
 * The one client mapping from a block gap (`blockFieldGaps`) to a readiness
 * item. It emits what the server checklist emits for the same gap (code,
 * severity, params, field and locales), so item keys, wording and warning
 * acknowledgement match: a grey placeholder image is the warning
 * `placeholder_image` (owner 2026-11-30) and an empty icon that shows a
 * placeholder the warning `placeholder_icon`, an empty optional field the
 * warning `optional_empty`, what the cards of posts miss a `list_` warning;
 * every other gap is the blocker
 * `missing_required_block_field`. Its codes are known, so the shown text
 * always comes from the dictionary (translateChecklistItem); the server's
 * English fallback `message` is left empty.
 */
export function blockGapChecklistItem(
  gap: BlockFieldGap,
  block: Pick<BlockStructure, "id" | "type">,
  locale: string
): PrePublishChecklistItem {
  const { id: blockId, type: blockType } = block
  const fieldName = blockGapFieldName(locale, block, gap.path)
  const field = fieldPath(locale, block, gap.path)
  if (isWarningGap(gap.code)) {
    return {
      code: gap.code,
      severity: "warning",
      message: "",
      params: { ...(gap.code === "placeholder_image" ? { variant: "image" as const } : {}), blockType, blockId, fieldName },
      field,
      locales: [locale],
    }
  }
  const variant = gap.kind === "image" ? "image"
    : gap.code === "link_pair" ? "link_pair"
      : gap.kind === "relation" ? "relation" : undefined
  return {
    code: "missing_required_block_field",
    severity: "blocker",
    message: "",
    params: { ...(variant ? { variant } : {}), blockType, blockId, fieldName },
    field,
    locales: [locale],
  }
}

/** Every gap of one block as readiness items (unknown block types have none). */
export function blockChecklistItems(
  block: Pick<BlockStructure, "id" | "type" | "primary" | "items">,
  locale: string
): PrePublishChecklistItem[] {
  const definition = readBlockDefinition(block.type)
  if (!definition) return []
  return blockFieldGaps(definition, block as BlockStructure, { warnOptional: true }).map((gap) =>
    blockGapChecklistItem(gap, block, locale)
  )
}

/**
 * What Publish of a page warns about in one block, for a menu before its Save: a
 * menu has no draft, so its blocks are public at once. Blockers are not here.
 */
export function blockWarningItems(
  block: Pick<BlockStructure, "id" | "type" | "primary" | "items">,
  locale: string
): PrePublishChecklistItem[] {
  const items = blockChecklistItems(block, locale).filter(({ severity }) => severity === "warning")
  const definition = readBlockDefinition(block.type)
  if (!definition) return items
  walkFieldMap({ primary: definition.primary, ...(definition.items && { items: definition.items }) }, { primary: block.primary, items: block.items }, ({ def, value, path }) => {
    if (sampleLinkHost(def, value)) items.push({
      code: "sample_link",
      severity: "warning",
      message: "",
      params: { blockType: block.type, blockId: block.id, fieldName: blockGapFieldName(locale, block, path) },
      field: fieldPath(locale, block, path),
      locales: [locale],
    })
  })
  return items
}

/**
 * Where these blocks have the gap of `item` now, else nothing: also for a
 * block that is off, and for an id that two blocks share. The gap of a button
 * or a link with a label is at its link; the path is that of the empty part.
 */
export function blockGapPath(
  item: PrePublishChecklistItem,
  blocks: readonly Block[],
  locale: string
): string | undefined {
  const owners = blocks.map((block) => readBlock(block)).filter((block) => block.id === item.params?.blockId)
  const owner = owners.length === 1 && owners[0].enabled ? owners[0] : undefined
  const definition = owner && readBlockDefinition(owner.type)
  if (!definition) return
  const found = blockFieldGaps(definition, owner, { warnOptional: true }).find((gap) =>
    checklistItemKey(blockGapChecklistItem(gap, owner, locale)) === checklistItemKey(item)
  )
  return found?.emptyPaths?.[0] ?? found?.path
}

/** The definition kind of the block field a checklist item points at. */
function checklistBlockFieldKind(item: PrePublishChecklistItem, locale: string): string | undefined {
  const type = item.params?.blockType
  const definition = type ? readBlockDefinition(type) : undefined
  const prefix = `content.${locale}.blocks.${type}.`
  if (!definition || !item.field?.startsWith(prefix)) return
  const [root, ...parts] = parseFieldPath(item.field.slice(prefix.length))
  let def: Primitive | undefined = root === "primary" ? definition.primary : root === "items" ? definition.items : undefined
  for (const part of parts) {
    if (def?.kind === "group") def = (def.config.fields as Record<string, Primitive>)[part]
    else if (def?.kind === "list" && /^\d+$/.test(part)) def = def.config.item as Primitive
    else return
  }
  return def?.kind
}

/** Whether `blockChecklistItems` owns (and so can recompute) a server item of `locale`. */
function isBlockGapItem(item: PrePublishChecklistItem, locale: string): boolean {
  if (!item.locales?.includes(locale) || !item.field?.startsWith(`content.${locale}.blocks.`)) return false
  if (item.code === "missing_required_block_field" || (item.code !== "placeholder_image" && isWarningGap(item.code))) return true
  // A grey box inside rich text shares the code but is not a block gap: the
  // server keeps reporting it until Save.
  return item.code === "placeholder_image" && checklistBlockFieldKind(item, locale) === "image"
}

/**
 * Readiness follows the unsaved blocks: the server's block-gap items
 * for `locale` are replaced by `blockFieldGaps` on the blocks being edited.
 * Like the server, disabled blocks are skipped and a broken link on the same
 * field replaces the required-field blocker. Publish still re-reads the
 * server checklist.
 */
export function withCurrentBlockGaps(
  checklist: PrePublishChecklist,
  blocks: readonly Block[],
  locale: string
): PrePublishChecklist {
  const enabled = blocks.map((block) => readBlock(block)).filter((block) => block.enabled)
  const order = new Map(enabled.map((block, index) => [block.id, index]))
  const brokenLinkFields = new Set(
    checklist.blockers
      .filter((item) => item.code === "broken_internal_link")
      .map((item) => item.field)
  )
  /** The position of the block an item of this language belongs to. */
  const blockIndex = (item: PrePublishChecklistItem) =>
    item.locales?.includes(locale) && item.field?.startsWith(`content.${locale}.blocks.`) && item.params?.blockId
      ? order.get(item.params.blockId)
      : undefined
  // As the server orders them: page-level items, then each block's gap items
  // before that block's other items, in block order.
  const replace = (items: PrePublishChecklistItem[], severity: PrePublishChecklistItem["severity"]) => {
    const result = items.filter((item) => !isBlockGapItem(item, locale))
    const kept = new Set(result)
    enabled.forEach((block, index) => {
      const added = blockChecklistItems(block, locale).filter((item) =>
        item.severity === severity && !(severity === "blocker" && brokenLinkFields.has(item.field)))
      if (added.length === 0) return
      let at = result.findIndex((item) => kept.has(item) && (blockIndex(item) ?? -1) >= index)
      if (at < 0) {
        const before = result.findLastIndex((item) => blockIndex(item) !== undefined)
        at = before < 0 ? result.length : before + 1
      }
      result.splice(at, 0, ...added)
    })
    return result
  }
  const blockers = replace(checklist.blockers, "blocker")
  const warnings = replace(checklist.warnings, "warning")
  return { ...checklist, canPublish: blockers.length === 0, blockers, warnings }
}

/** One warning for each block of this language that is on and whose script waits for a package. It never stops Publish.
 * Only the computer of the site owner knows this, so the server never sends it. `words`: the sentence, in the admin language. */
export function withMissingPackages(
  checklist: PrePublishChecklist,
  { blocks, locale, packages, words }: {
    blocks: readonly Block[]
    locale: string
    packages: Readonly<Record<string, readonly string[]>>
    words: (names: readonly string[]) => string
  }
): PrePublishChecklist {
  const waiting = new Set(blocks.map((block) => readBlock(block)).filter(({ enabled, type }) => enabled && packages[type]).map(({ type }) => type))
  return waiting.size === 0 ? checklist : {
    ...checklist,
    warnings: [...checklist.warnings, ...[...waiting].map((type): PrePublishChecklistItem => ({
      code: "script_packages", severity: "warning", message: words(packages[type]!),
      params: { blockType: type, blockId: type }, locales: [locale],
    }))],
  }
}

/** An item about a field of the content type itself, not of a block. */
export function isEntryFieldItem(item: PrePublishChecklistItem): boolean {
  return (item.code === "missing_required_field" || item.code === "placeholder_image") &&
    !!item.params?.contentType && !!item.params.fieldName && !item.params.blockType && !item.params.variant
}

/**
 * Readiness follows the unsaved fields of the content type: the server's items
 * for `fields` are replaced by the server's own check on the words in the editor.
 */
export function withCurrentEntryFields(
  checklist: PrePublishChecklist,
  { contentType, scope, fields, values }: {
    contentType: string
    scope: EntryFieldScope
    fields: Record<string, Primitive>
    values: Record<string, unknown>
  }
): PrePublishChecklist {
  const isOwn = (item: PrePublishChecklistItem) =>
    isEntryFieldItem(item) &&
    Object.hasOwn(fields, item.params!.fieldName!.split(/[.[]/)[0]) &&
    (scope === "shared" ? !item.locales : item.locales?.includes(scope.locale) === true)
  const current: PrePublishChecklistItem[] = []
  walkFieldMap(fields, values, (leaf) => {
    const item = missingFieldItem(leaf, { scope, contentType, severity: "blocker", typeLabel: contentType })
    if (item) current.push(item)
  })
  // As the server orders them: before the blocks and the links to other pages.
  const replace = (items: PrePublishChecklistItem[], severity: PrePublishChecklistItem["severity"]) => {
    const others = items.filter((item) => !isOwn(item))
    const next = others.findIndex((item) =>
      item.params?.blockType || item.code === "broken_internal_link" || item.code === "archived_relation_target")
    return others.toSpliced(next < 0 ? others.length : next, 0, ...current.filter((item) => item.severity === severity))
  }
  const blockers = replace(checklist.blockers, "blocker")
  return { ...checklist, canPublish: blockers.length === 0, blockers, warnings: replace(checklist.warnings, "warning") }
}

/**
 * Readiness follows the unsaved name of the content (its Heading, page name or
 * title): the blocker of `locale` is removed once `name` is filled and, when
 * `addMissing`, added while it is empty, before any Save. `addMissing` is false
 * where the editor must not add one: a language with no saved version yet (its
 * tab shows the missing language instead). The item has the server's shape and
 * place: these blockers come first, the default language first.
 */
export function withCurrentHeading(
  checklist: PrePublishChecklist,
  { locale, defaultLocale, pageType, name, addMissing }: {
    locale: string
    defaultLocale: string
    pageType: ContentType
    name: string
    addMissing: boolean
  }
): PrePublishChecklist {
  const isHeading = pageNameKind(contentTypeDefs[pageType]) === "heading"
  const code = isHeading ? "missing_heading" : "missing_default_locale_title"
  const isOwn = (item: PrePublishChecklistItem) =>
    item.code === code && item.locales?.includes(locale) === true
  const others = checklist.blockers.filter((item) => !isOwn(item))
  const present = others.length < checklist.blockers.length
  const empty = name.trim().length === 0
  if (!present && !(empty && addMissing)) return checklist
  const at = locale === defaultLocale
    ? 0
    : others.findLastIndex((entry) => entry.code === code) + 1
  const blockers = !empty
    ? others
    : [
        ...others.slice(0, at),
        {
          code,
          severity: "blocker" as const,
          message: "",
          field: isHeading ? "content.heading" : "content.title",
          locales: [locale],
          ...(isHeading
            ? {}
            : { params: { contentType: pageType, localeSpecific: locale !== defaultLocale } }),
        },
        ...others.slice(at),
      ]
  return { ...checklist, canPublish: blockers.length === 0, blockers }
}
