import { readBlockDefinition } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import { countPageHeadings } from "@/lib/blocks/count-page-h1"
import { ConvexError, v, type Infer } from "convex/values"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import { contentTypeDefs, type ContentType } from "../contentTypes"
import { isRoutableContentType } from "../contentTypes/routing"
import { collectPublicationPageLinks } from "../documentReferences"
import { pageNameKind, readPageHeading, storedPageHeading } from "../contentTypes/pageHeading"
import { currentPage, hasBlockBody } from "../pages/blockBodyContent"
import { type Block } from "../blocks"
import { walkFieldMap, walkValue } from "../blocks/walk"
import { formatDescriptorField, missingFieldItem } from "./entryFields"
import { withoutHandRows, type ListSetting } from "../blocks/listSettings"
import { visitPageLeaves } from "../mediaReferences"
import { isTypeHiddenByTranslationSwitch } from "./translationSwitch"
import { visitProseMirrorNodes } from "@/lib/blocks/links"
import { richTextImageSources } from "../media/richTextImages"
import { readBlockModuleAvailability } from "../modules/state"
import {
  isPlaceholderImage,
  type Primitive,
} from "../blocks/primitives"
import { blockFieldGaps, fieldPath, isWarningGap, type WarningGapCode } from "../blocks/requiredFields"
import {
  createPublicSnapshotProjectionReader,
  isPageHiddenInLocaleOrAncestry,
  readAdminLocaleSource,
  readLegacySharedFieldsLocale,
  readPublicationAuthority,
} from "./snapshots"
import {
  planDraftBackfill,
  stripMovedSharedValues,
} from "../contentTypes/perLanguageFields"

/**
 * Publishing pipeline: pre-publish checklist.
 *
 * Enforces the "publish blocker" gate — required block fields, image alt text,
 * SEO metadata, and target-page validity — and produces the warning/blocker
 * lists surfaced by the editor and archived into revision metadata.
 */

export const prePublishChecklistCodeValidator = v.union(
  v.literal("missing_default_locale_title"),
  v.literal("missing_default_locale_content"),
  v.literal("missing_heading"),
  v.literal("h1_missing"),
  v.literal("h1_multiple"),
  v.literal("missing_seo_description"),
  v.literal("missing_enabled_locale_translation"),
  v.literal("missing_required_block_field"),
  // Publish blocker/warning for a required descriptor
  // shared/localized field with a semantically empty value. Historical
  // block-side code stays for revision-archive back-compat (ADR-0029).
  v.literal("missing_required_field"),
  // Required Page address (URL identifier) empty in a routable, non-Home Page.
  v.literal("missing_address"),
  v.literal("missing_image_alt_text"),
  v.literal("broken_internal_link"),
  v.literal("archived_relation_target"),
  // A link to a reserved example domain (RFC 2606): a warning only.
  v.literal("sample_link"),
  // A link in a text has no address yet: a warning only.
  v.literal("missing_link_address"),
  // The grey placeholder image is still in place: a warning only.
  v.literal("placeholder_image"),
  // An icon that shows a placeholder is not chosen yet: a warning only.
  v.literal("placeholder_icon"),
  // A list that posts fill, all warnings: no post to show yet, a list that posts
  // cannot fill, cards without a place for the title, a place that stays empty.
  v.literal("list_without_posts"),
  v.literal("list_not_fillable"),
  v.literal("list_without_title"),
  v.literal("list_place_empty"),
  // A field that the site owner marked as optional is empty: a warning only.
  v.literal("optional_empty")
)

export const prePublishChecklistParamsValidator = v.object({
  count: v.optional(v.number()),
  variant: v.optional(
    v.union(
      v.literal("body"),
      v.literal("image"),
      v.literal("relation"),
      v.literal("link_pair"),
      v.literal("missing_link_target"),
      v.literal("disallowed_type")
    )
  ),
  contentType: v.optional(v.string()),
  blockType: v.optional(v.string()),
  blockId: v.optional(v.string()),
  fieldName: v.optional(v.string()),
  targetTitle: v.optional(v.string()),
  localeSpecific: v.optional(v.boolean()),
})

export const prePublishChecklistItemValidator = v.object({
  code: prePublishChecklistCodeValidator,
  severity: v.union(v.literal("blocker"), v.literal("warning")),
  message: v.string(),
  // Live translation inputs only. Revision snapshots retain the original
  // message and compact fields below (ADR-0029), without a migration.
  params: v.optional(prePublishChecklistParamsValidator),
  field: v.optional(v.string()),
  locales: v.optional(v.array(v.string())),
})

export const prePublishChecklistValidator = v.object({
  pageId: v.id("pages"),
  defaultLocale: v.string(),
  enabledLocales: v.array(v.string()),
  canPublish: v.boolean(),
  blockers: v.array(prePublishChecklistItemValidator),
  warnings: v.array(prePublishChecklistItemValidator),
})

export type PrePublishChecklistParams = Infer<
  typeof prePublishChecklistParamsValidator
>

export type PrePublishChecklistItem = {
  code:
    | "missing_default_locale_title"
    | "missing_default_locale_content"
    | "missing_heading"
    | "h1_missing"
    | "h1_multiple"
    | "missing_seo_description"
    | "missing_enabled_locale_translation"
    | "missing_required_block_field"
    | "missing_required_field"
    | "missing_address"
    | "missing_image_alt_text"
    | "broken_internal_link"
    | "archived_relation_target"
    | "sample_link"
    | "missing_link_address"
    | "placeholder_image"
    | "placeholder_icon"
    | "optional_empty"
    | "list_without_posts"
    | "list_not_fillable"
    | "list_without_title"
    | "list_place_empty"
  severity: "blocker" | "warning"
  message: string
  params?: PrePublishChecklistParams
  field?: string
  locales?: string[]
}

export type PrePublishChecklist = {
  pageId: Id<"pages">
  defaultLocale: string
  enabledLocales: string[]
  canPublish: boolean
  blockers: PrePublishChecklistItem[]
  warnings: PrePublishChecklistItem[]
}

/**
 * The archived form of a pre-publish checklist embedded in
 * `pageRevisions.metadata.checklist`. `code` is the same closed union as the
 * live checklist — keeps the revisions archive strictly typed rather than
 * widening to bare `string` (which was the shape before extraction).
 */
export type PageRevisionChecklistSnapshot = {
  blockerCount: number
  warningCount: number
  blockers: Array<{
    code: PrePublishChecklistItem["code"]
    message: string
    field?: string
    locales?: string[]
  }>
  warnings: Array<{
    code: PrePublishChecklistItem["code"]
    message: string
    field?: string
    locales?: string[]
  }>
}

/** Minimal locale-config shape consumed by the checklist. */
export type ChecklistLocaleConfig = {
  defaultLocale: string
  enabledLocales: string[]
  /**
   * The Home page. When the key is present (an id, or null for no Home), the
   * checklist also checks the Page address. Callers that omit it skip that check.
   */
  homePageId?: Id<"pages"> | null
}

/**
 * Localized descriptor fields already covered by the core checklist
 * (`missing_default_locale_title`, `missing_heading`, `missing_seo_description`).
 * The descriptor walk skips them so an empty required title doesn't
 * emit two blockers for one field — and so non-default-locale title/meta
 * missing stays a `missing_enabled_locale_translation` warning instead
 * of a stricter `missing_required_field` blocker
 * (the policy for sites with several languages).
 *
 * Kept as a checklist-local set rather than importing the client-side
 * `SYSTEM_OWNED_LOCALIZED_FIELDS` — the server can't import from
 * `components/`, and the ownership axis here is subtly different
 * ("core-checked by dedicated logic"), not just "rendered by a system
 * panel".
 */
const CORE_CHECKED_LOCALIZED_FIELDS: ReadonlySet<string> = new Set([
  "title",
  "heading",
  "metaTitle",
  "metaDescription",
])

interface DescriptorRelationSpec {
  targetId: Id<"pages">
  allowedTypes: readonly string[]
  field: string
  locales?: string[]
  requiresPublicTarget: boolean
}

/**
 * Walk a descriptor's shared or localized field map and emit checklist
 * items for semantically-empty required primitives. Descriptor relation
 * targets go into a separate spec list so their allowed content types,
 * field metadata, and locale-specific public availability stay intact.
 *
 * `severity` is chosen by the caller (default-locale/shared → blocker,
 * secondary-locale → warning) so this walker stays policy-agnostic.
 */
function walkDescriptorFieldMapForChecklist(
  fields: Record<string, Primitive>,
  values: Record<string, unknown> | undefined,
  opts: {
    scope: "shared" | { locale: string }
    severity: "blocker" | "warning"
    requiresPublicTarget: boolean
    typeLabel: string
    contentType: string
    skipLocalizedCoreChecked?: boolean
  },
  out: PrePublishChecklistItem[],
  warnings: PrePublishChecklistItem[],
  descriptorRelations: DescriptorRelationSpec[]
): void {
  const scopeLabel =
    opts.scope === "shared" ? "" : opts.scope.locale.toUpperCase() + " "
  walkFieldMap(fields, values, (leaf) => {
    if (
      opts.skipLocalizedCoreChecked &&
      opts.scope !== "shared" &&
      CORE_CHECKED_LOCALIZED_FIELDS.has(leaf.fieldKey)
    ) {
      return
    }
    const field = formatDescriptorField(leaf.fieldKey, leaf.path, opts.scope)
    const missing = missingFieldItem(leaf, opts)
    if (missing) {
      ;(missing.severity === "warning" ? warnings : out).push(missing)
      return
    }

    if (
      leaf.def.kind === "image" &&
      leaf.value &&
      typeof leaf.value === "object"
    ) {
      const image = leaf.value as {
        storageId?: string
        url?: string
        alt?: string
      }
      if (!isPlaceholderImage(image) && !image.alt?.trim()) {
        warnings.push({
          code: "missing_image_alt_text",
          severity: "warning",
          message: `${scopeLabel}${opts.typeLabel} image is missing alt text.`,
          params: { contentType: opts.contentType },
          field,
          locales: opts.scope === "shared" ? undefined : [opts.scope.locale],
        })
      }
    }

    if (
      leaf.def.kind === "relation" &&
      leaf.value &&
      typeof leaf.value === "object"
    ) {
      const relation = leaf.value as { pageId?: Id<"pages"> }
      if (relation.pageId) {
        // Descriptor relations stay separate from block references so field
        // metadata and the allowed content-type contract survive the walk.
        // (Advisor-flagged post-C9a bug: a draft-author byline once surfaced
        // as a block reference.)
        const allowedTypes =
          (leaf.def.config as { pageTypes?: readonly string[] }).pageTypes ?? []
        descriptorRelations.push({
          targetId: relation.pageId,
          allowedTypes,
          field,
          locales: opts.scope === "shared" ? undefined : [opts.scope.locale],
          requiresPublicTarget: opts.requiresPublicTarget,
        })
      }
    }
  })
}

const EXAMPLE_DOMAINS = ["example.com", "example.net", "example.org"]
/** The link types whose stored `url` is the rendered destination. */
const URL_LINK_TYPES = new Set(["external", "media"])

/** The host of an http(s) url on a reserved example domain (RFC 2606 §3),
 * itself or a subdomain; never a substring match (`notexample.com`). */
function exampleLinkHost(url: unknown): string | undefined {
  if (typeof url !== "string") return
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "")
  return EXAMPLE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
    ? host
    : undefined
}

/** The destination of each link mark of a rich-text document. */
function richTextLinks(value: unknown): Array<{ href?: unknown; pageId?: unknown }> {
  let document = value
  if (typeof value === "string") {
    try {
      document = JSON.parse(value)
    } catch {
      return []
    }
  }
  const links: Array<{ href?: unknown; pageId?: unknown }> = []
  visitProseMirrorNodes(document, (node) => {
    if (!Array.isArray(node.marks)) return
    for (const mark of node.marks as Array<{ type?: unknown; attrs?: { href?: unknown; pageId?: unknown } }>) {
      if (mark?.type === "link") links.push(mark.attrs ?? {})
    }
  })
  return links
}

const isFilled = (value: unknown) => typeof value === "string" && value.trim() !== ""

function formatBlockField(locale: string, block: Block, path: string): string {
  return fieldPath(locale, readBlock(block), path)
}

/** The field name relative to its root (`image`, `[0].image`), read from the
 * emitted bracket address so every block blocker names a field the same way. */
function blockFieldName(locale: string, block: Block, path: string): string {
  const root = path.startsWith("items") ? "items" : "primary"
  const field = formatBlockField(locale, block, path)
  return field.slice(formatBlockField(locale, block, root).length).replace(/^\./, "") || root
}

const WARNING_TEXTS = {
  placeholder_image: "still shows the grey placeholder image",
  placeholder_icon: "has a missing icon",
  optional_empty: "has an empty optional field",
  list_without_posts: "has no post to show yet",
  list_not_fillable: "has a list that posts cannot fill",
  list_without_title: "has no place for the title of a post",
  list_place_empty: "has a place that stays empty on the cards of posts",
} as const satisfies Record<WarningGapCode | "list_without_posts", string>

/** A required image or icon still showing its placeholder, or an empty optional
 * field: a warning, never a blocker. */
function warningBlockField(
  block: Block, locale: string, path: string, code: keyof typeof WARNING_TEXTS = "placeholder_image"
): PrePublishChecklistItem {
  const { type: blockType, id: blockId } = readBlock(block)
  const fieldName = blockFieldName(locale, block, path)
  const image = code === "placeholder_image"
  return {
    code,
    severity: "warning",
    message: `${locale.toUpperCase()} ${blockType} ${WARNING_TEXTS[code]} in ${fieldName}.`,
    params: { ...(image ? { variant: "image" as const } : {}), blockType, blockId, fieldName },
    field: formatBlockField(locale, block, path),
    locales: [locale],
  }
}

/** The page as visitors get it: nobody sees the rows by hand of a list that posts fill, so no check may read them. */
function publicView(stored: Doc<"pages">) {
  const page = currentPage(stored)
  return hasBlockBody(page) && page.content ? { ...page, content: Object.fromEntries(Object.entries(page.content).map(([locale, content]) =>
    [locale, content.blocks ? { ...content, blocks: content.blocks.map(withoutHandRows) } : content])) } : page
}

async function hasPosts(ctx: QueryCtx | MutationCtx, setting: ListSetting, locale: string): Promise<boolean> {
  // As on the page: a type in one language keeps its rows in the others, and no visitor sees them.
  if (isTypeHiddenByTranslationSwitch(await ctx.db.query("siteSettings").first(), setting.pageType, locale)) return false
  if (setting.source === "picked") return setting.pageIds.length > 0
  const { pageType, tagId = null, show } = setting
  const row = await (show === "featuredOnly"
    ? ctx.db.query("cmsListRows").withIndex("by_locale_pageType_tagId_featured_position_date_firstPublished", (q) =>
        q.eq("locale", locale).eq("pageType", pageType as ContentType).eq("tagId", tagId).eq("featured", true))
    : ctx.db.query("cmsListRows").withIndex("by_locale_and_pageType_and_tagId_and_date_and_firstPublished", (q) =>
        q.eq("locale", locale).eq("pageType", pageType as ContentType).eq("tagId", tagId))
  ).first()
  return row !== null
}

function inspectBlockForChecklist(
  block: Block,
  locale: string,
  blockers: PrePublishChecklistItem[],
  warnings: PrePublishChecklistItem[],
  referencedPageLocales: Map<Id<"pages">, Set<string>>
): void {
  const addReference = (pageId: Id<"pages">) => {
    const locales = referencedPageLocales.get(pageId) ?? new Set<string>()
    locales.add(locale)
    referencedPageLocales.set(pageId, locales)
  }
  const def = readBlockDefinition(readBlock(block).type)
  if (!def) return
  const firstBlocker = blockers.length
  // Completeness (blockFieldGaps) and emitted addresses (fieldPath) each have
  // one shared owner. Compact relative field names keep the checklist params.
  for (const gap of blockFieldGaps(def, readBlock(block), { warnOptional: true })) {
    if (isWarningGap(gap.code)) {
      warnings.push(warningBlockField(block, locale, gap.path, gap.code))
      continue
    }
    if (gap.kind === "image") {
      // An image field with no value at all (not even the grey box) stays a blocker.
      const { type: blockType, id: blockId } = readBlock(block)
      const fieldName = blockFieldName(locale, block, gap.path)
      blockers.push({
        code: "missing_required_block_field",
        severity: "blocker",
        message: `${locale.toUpperCase()} ${blockType} is missing a required image in ${fieldName}.`,
        params: { variant: "image", blockType, blockId, fieldName },
        field: formatBlockField(locale, block, gap.path),
        locales: [locale],
      })
      continue
    }
    const fieldName = blockFieldName(locale, block, gap.path)
    const variant = gap.code === "link_pair" ? "link_pair"
      : gap.kind === "relation" ? "relation" : undefined
    const type = readBlock(block).type
    blockers.push({
      code: "missing_required_block_field",
      severity: "blocker",
      message: variant === "relation"
        ? `${locale.toUpperCase()} ${type} is missing a required related page.`
        : variant === "link_pair"
          ? `${locale.toUpperCase()} ${type} button or link needs both a label and a destination.`
          : `${locale.toUpperCase()} ${type} is missing required ${fieldName}.`,
      params: {
        ...(variant ? { variant } : {}),
        blockType: type,
        blockId: readBlock(block).id,
        fieldName,
      },
      field: formatBlockField(locale, block, gap.path),
      locales: [locale],
    })
  }
  let missesLinkAddress = false
  const inspectValue = (
    root: Primitive | undefined,
    value: unknown,
    rootPath: "primary" | "items"
  ) => {
    if (!root) return
    walkValue(root, value, ({ def, value, path }) => {
      const at = path.startsWith("[") ? `${rootPath}${path}` : path ? `${rootPath}.${path}` : rootPath
      const field = formatBlockField(locale, block, at)
      if (def.kind === "image" && value && typeof value === "object") {
        const image = value as {
          storageId?: string
          url?: string
          alt?: string
        }
        if (!isPlaceholderImage(image) && !image.alt?.trim()) {
          warnings.push({
            code: "missing_image_alt_text",
            severity: "warning",
            message: `${locale.toUpperCase()} ${readBlock(block).type} image is missing alt text.`,
            params: { blockType: readBlock(block).type },
            field,
            locales: [locale],
          })
        }
      }

      if (def.kind === "link" && value && typeof value === "object") {
        const link = value as { type?: string; pageId?: Id<"pages"> }
        if (link.type === "internal" && !link.pageId) {
          blockers.push({
            code: "broken_internal_link",
            severity: "blocker",
            message: `${locale.toUpperCase()} ${readBlock(block).type} has an internal link without a target page.`,
            params: {
              variant: "missing_link_target",
              blockType: readBlock(block).type,
            },
            field,
            locales: [locale],
          })
        }
      }

      if (def.kind === "relation" && value && typeof value === "object") {
        const relation = value as { pageId?: Id<"pages"> }
        if (relation.pageId) addReference(relation.pageId)
      }

      const textLinks = def.kind === "richText" ? richTextLinks(value) : []
      // One warning per block and language, on the first text that has such a link.
      if (!missesLinkAddress && textLinks.some((link) => !isFilled(link.href) && !isFilled(link.pageId))) {
        missesLinkAddress = true
        const { type: blockType, id: blockId } = readBlock(block)
        const fieldName = blockFieldName(locale, block, at)
        warnings.push({
          code: "missing_link_address",
          severity: "warning",
          message: `${locale.toUpperCase()} ${blockType} has a link without an address in ${fieldName}.`,
          params: { blockType, blockId, fieldName },
          field,
          locales: [locale],
        })
      }

      // One warning per field: the item key is code, locale, block and field.
      // External and Media links both render their `url` (lib/blocks/links.ts);
      // a Media link keeps the External address when the owner switches type.
      const sampleHost =
        def.kind === "link" && value && typeof value === "object"
          ? URL_LINK_TYPES.has((value as { type?: string }).type ?? "")
            ? exampleLinkHost((value as { url?: unknown }).url)
            : undefined
          : textLinks.map((link) => exampleLinkHost(link.href)).find(Boolean)
      if (sampleHost) {
        const { type: blockType, id: blockId } = readBlock(block)
        const fieldName = blockFieldName(locale, block, at)
        warnings.push({
          code: "sample_link",
          severity: "warning",
          message: `${locale.toUpperCase()} ${blockType} still links to a sample address (${sampleHost}). Replace it with your own link.`,
          params: { blockType, blockId, fieldName },
          field,
          locales: [locale],
        })
      }
    })
  }

  inspectValue(def.primary, readBlock(block).primary, "primary")
  if (def.items !== undefined && "items" in block) {
    inspectValue(def.items, (block as Record<string, unknown>).items, "items")
  }
  // Prefer the existing target-specific problem over a generic completeness
  // message for this occurrence. Required-field decisions stay in the shared rule.
  const brokenLinkFields = new Set(
    blockers.slice(firstBlocker)
      .filter((item) => item.code === "broken_internal_link")
      .map((item) => item.field)
  )
  for (let index = blockers.length - 1; index >= firstBlocker; index--) {
    if (blockers[index].code === "missing_required_block_field" &&
        brokenLinkFields.has(blockers[index].field)) blockers.splice(index, 1)
  }
}

/**
 * A linked page's name in a refusal, read the way the Content list reads it
 * (readAdminLocaleSource): the refused language first, then the site's
 * default language, then a title kept on the page row. With no title the
 * params leave the untitled copy to the client dictionary and the English
 * message says "Untitled".
 */
async function readTargetTitle(
  ctx: QueryCtx | MutationCtx,
  target: Doc<"pages">,
  locales: readonly string[]
): Promise<{
  quoted: string
  params: Pick<PrePublishChecklistParams, "targetTitle">
}> {
  const settings = await ctx.db.query("siteSettings").take(2)
  const defaultLocale = settings.length === 1 ? settings[0]!.defaultLocale : undefined
  let title: string | undefined
  for (const locale of new Set([locales[0], defaultLocale])) {
    if (!locale) continue
    const state = await ctx.db
      .query("pageLocalePublicationStates")
      .withIndex("by_pageId_and_locale", (q) =>
        q.eq("pageId", target._id).eq("locale", locale)
      )
      .first()
    const read = state ? await readAdminLocaleSource(ctx, target._id, state) : null
    if ((read?.kind === "draft" || read?.kind === "snapshot") && read.title) {
      title = read.title
      break
    }
  }
  title ||= Object.values(target.content ?? {})[0]?.title || undefined
  return { quoted: title ?? "Untitled", params: title ? { targetTitle: title } : {} }
}

/**
 * The page shape the snapshot readiness checklist reads for one language
 * (ADR-0037 amendment, 2026-11-17): the language's own search and meta values,
 * never the old shared text. A Working Draft the one-time backfill has not
 * reached yet reads the old shared values the way the backfill will write them
 * (text only in the legacy shared language), as the editor does.
 */
export async function languageChecklistShape(
  ctx: QueryCtx,
  args: {
    page: Doc<"pages">
    shared: Pick<Doc<"pageSharedDrafts">, "system" | "descriptor">
    locale: string
    slug: string
    content: Record<string, unknown>
    /** True when the content is a Working Draft (not a frozen base). */
    workingDraft: boolean
  }
): Promise<Doc<"pages">> {
  const shared = {
    system: args.shared.system as unknown as Record<string, unknown>,
    descriptor: args.shared.descriptor as unknown as Record<string, unknown>,
  }
  let content = args.content
  if (args.workingDraft) {
    const pageStates = await ctx.db
      .query("pagePublicationPageStates")
      .withIndex("by_pageId", (q) => q.eq("pageId", args.page._id))
      .take(2)
    if (!pageStates[0]?.perLanguageFieldsBackfill) {
      content =
        planDraftBackfill({
          locale: args.locale,
          legacyLocale: await readLegacySharedFieldsLocale(ctx),
          content,
          sharedSeo: shared.system.seo as Record<string, unknown> | undefined,
          sharedCardExcerpt: shared.system.cardExcerpt,
          sharedCategory: shared.descriptor.category,
          hasCategoryField:
            "category" in
            (contentTypeDefs[args.page.pageType as ContentType]
              ?.localizedFields ?? {}),
        }) ?? content
    }
  }
  const owned = stripMovedSharedValues(shared)
  return {
    ...args.page,
    ...owned.descriptor,
    ...owned.system,
    slug: args.slug,
    content: { [args.locale]: content },
  } as Doc<"pages">
}

export function buildPrePublishChecklist(
  stored: Doc<"pages">,
  cfg: ChecklistLocaleConfig,
  availability?: Readonly<Record<string, boolean>>
): PrePublishChecklist {
  const page = publicView(stored)
  const blockers: PrePublishChecklistItem[] = []
  const warnings: PrePublishChecklistItem[] = []
  const defaultContent = page.content?.[cfg.defaultLocale]

  const pageHeading =
    contentTypeDefs[page.pageType]?.capabilities.pageHeading === true
  if (pageHeading) {
    for (const locale of new Set([cfg.defaultLocale, ...cfg.enabledLocales])) {
      const localized = page.content?.[locale]
      // Missing secondary translations stay optional until that language is published.
      if (!localized && locale !== cfg.defaultLocale) continue
      if (!readPageHeading(localized ?? {}).trim())
        blockers.push({
          code: "missing_heading",
          severity: "blocker",
          message: `Add a heading for ${locale.toUpperCase()} before publishing.`,
          field: "content.heading",
          locales: [locale],
        })
    }
  } else if (!defaultContent?.title.trim()) {
    blockers.push({
      code: "missing_default_locale_title",
      severity: "blocker",
      message:
        pageNameKind(contentTypeDefs[page.pageType]) === "name"
          ? "Give it a name before publishing."
          : "Give it a title before publishing.",
      params: { contentType: page.pageType },
      field: "content.title",
      locales: [cfg.defaultLocale],
    })
  }

  // The Page address (URL identifier) is required for a routable page that is
  // not Home. The address is one value per checklist page, read for the
  // language the checklist describes. Save keeps its own rule.
  if (
    "homePageId" in cfg &&
    page._id !== cfg.homePageId &&
    isRoutableContentType(page.pageType) &&
    !(page.slug ?? "").trim()
  ) {
    blockers.push({
      code: "missing_address",
      severity: "blocker",
      message: `Add a URL identifier for ${cfg.defaultLocale.toUpperCase()} before publishing.`,
      field: "content.slug",
      locales: [cfg.defaultLocale],
    })
  }

  // Block-body-specific checks — an empty block canvas / missing SEO
  // description block only makes sense for a block-bodied, routable arm.
  // Pure-form types (testimonial) have no block canvas and no public URL —
  // per ADR-0038 §7 those checks are n/a for `blockBody: false` arms.
  if (hasBlockBody(page)) {
    for (const locale of new Set([cfg.defaultLocale, ...cfg.enabledLocales])) {
      const localized = page.content?.[locale]
      const visible = (localized?.blocks ?? []).filter(
        (block) => readBlock(block).enabled !== false
      )
      if (visible.length > 0) {
        const count = countPageHeadings({
          blocks: localized?.blocks ?? [],
          pageHeading: storedPageHeading(localized ?? {}),
          pageType: page.pageType,
          availability,
        })
        if (count && count.headings > 0 && count.h1 !== 1)
          warnings.push({
            code: count.h1 === 0 ? "h1_missing" : "h1_multiple",
            severity: "warning",
            message: count.h1 === 0
              ? `${locale.toUpperCase()} has no H1. Choose H1 for one heading in the text toolbar.`
              : `${locale.toUpperCase()} has ${count.h1} H1 headings. Keep H1 on one heading.`,
            ...(count.h1 > 1 ? { params: { count: count.h1 } } : {}),
            field: "content.blocks",
            locales: [locale],
          })
      }
    }
    const blockBodyContent = page.content?.[cfg.defaultLocale]
    // "Meaningful" = at least one enabled block. A canvas full of disabled
    // blocks renders nothing and is functionally identical to an empty
    // canvas, so it counts the same for publish-gating.
    const enabledBlockCount = (blockBodyContent?.blocks ?? []).filter(
      (block) => readBlock(block).enabled
    ).length
    const descriptor = contentTypeDefs[page.pageType as ContentType]
    const requiresBody = descriptor?.capabilities.requiresBodyContent === true

    if (enabledBlockCount === 0) {
      // `requiresBodyContent: true` promotes the
      // empty-canvas signal from a warning to a blocker. Types like
      // `post` set this because a post whose body is empty is a broken
      // publish, not a "you probably want to add copy" nudge. Types like
      // `page` / `author` keep the softer warning (an
      // author profile page rendering only from block cards is a
      // legitimate publish state).
      if (requiresBody) {
        blockers.push({
          code: "missing_required_field",
          severity: "blocker",
          message: `Add at least one enabled content block for ${cfg.defaultLocale.toUpperCase()} — this content type requires body content before publishing.`,
          params: { variant: "body" },
          field: "body",
          locales: [cfg.defaultLocale],
        })
      } else {
        warnings.push({
          code: "missing_default_locale_content",
          severity: "warning",
          message: `Add at least one content block for ${cfg.defaultLocale.toUpperCase()} before publishing.`,
          field: "content.blocks",
          locales: [cfg.defaultLocale],
        })
      }
    }

    if (
      !blockBodyContent?.metaDescription?.trim() &&
      !page.seo?.metaDescription?.trim()
    ) {
      warnings.push({
        code: "missing_seo_description",
        severity: "warning",
        message: `Add an SEO description for ${cfg.defaultLocale.toUpperCase()} before publishing.`,
        field: "content.metaDescription",
        locales: [cfg.defaultLocale],
      })
    }
  }

  return {
    pageId: page._id,
    defaultLocale: cfg.defaultLocale,
    enabledLocales: cfg.enabledLocales,
    canPublish: blockers.length === 0,
    blockers,
    warnings,
  }
}

/**
 * Publish intent — the checklist runs in three moments:
 *
 * - `"edit"` (default) — intrinsic content checks only. This supports a
 *   save-only surface without requiring referenced pages to be public.
 * - `"readiness"` — the editor's pre-publish truth surface. Reference
 *   targets must already have a public version in every relevant locale so
 *   the UI blocks a publication that the server is guaranteed to refuse.
 * - `"publish"` — the gate before `pages.update` flips a page to
 *   `published`, before `pages.update` schedules a publish, or the
 *   scheduled-publish worker fires. At those moments the SOURCE is
 *   going public and descriptor relations must resolve to published
 *   targets.
 *
 * Reading intent from `page.status` was the C9a v1 shape (advisor-flagged
 * bug): a scheduled-publish still has `status="draft"` at scheduling time
 * AND at worker-fire time, so `page.status === "published"` was always
 * false on those paths and descriptor targets went unchecked.
 */
export type PrePublishIntent = "edit" | "readiness" | "publish" | "prepare"

/** Damaged module state never stops publishing (M01b P7): every block's
 * headings then count. Any other error still goes up. */
async function readAvailabilityForHeadings(ctx: QueryCtx | MutationCtx) {
  try {
    return await readBlockModuleAvailability(ctx)
  } catch (error) {
    if (error instanceof ConvexError && error.data === "CMS_MODULE_STATE_INVALID") return undefined
    throw error
  }
}

export async function buildPrePublishChecklistWithReferences(
  ctx: QueryCtx | MutationCtx,
  stored: Doc<"pages">,
  cfg: ChecklistLocaleConfig,
  intent: PrePublishIntent = "edit"
): Promise<PrePublishChecklist> {
  const page = publicView(stored)
  const checklist = buildPrePublishChecklist(
    stored,
    cfg,
    await readAvailabilityForHeadings(ctx)
  )
  const referencedPageLocales = new Map<Id<"pages">, Set<string>>()
  const descriptorRelations: DescriptorRelationSpec[] = []
  const descriptor = contentTypeDefs[page.pageType as ContentType]
  const typeLabel = descriptor?.label.singular ?? page.pageType
  // Prepare validates target visibility and availability using the hidden
  // projection and deferral rules in the publication reference writer.
  const checksLinkTargets = intent !== "prepare"
  const requiresPublicTargets = intent === "readiness" || intent === "publish"
  const publicationAuthority = requiresPublicTargets
    ? await readPublicationAuthority(ctx)
    : null
  const publicSnapshotReader =
    publicationAuthority === "snapshot_active"
      ? await createPublicSnapshotProjectionReader(ctx)
      : null
  // Descriptor shared fields — one pass, locale-agnostic. Empty required
  // shared fields are blockers (they gate the whole row's publish).
  if (descriptor) {
    walkDescriptorFieldMapForChecklist(
      descriptor.sharedFields as Record<string, Primitive>,
      page as unknown as Record<string, unknown>,
      {
        scope: "shared",
        severity: "blocker",
        requiresPublicTarget: requiresPublicTargets,
        typeLabel,
        contentType: page.pageType,
      },
      checklist.blockers,
      checklist.warnings,
      descriptorRelations
    )
  }

  for (const locale of cfg.enabledLocales) {
    const localized = page.content?.[locale]
    if (!localized) {
      checklist.warnings.push({
        code: "missing_enabled_locale_translation",
        severity: "warning",
        message: `Add ${locale.toUpperCase()} content before publishing to every enabled locale.`,
        field: `content.${locale}`,
        locales: [locale],
      })
      continue
    }

    // Descriptor localized fields — walked per applicable locale, with the
    // core-checked fields skipped (title/meta already covered).
    // N-locale policy: default locale is a blocker; secondary enabled
    // locales are warnings (matches the existing `missing_enabled_locale_
    // translation` policy — a locale is present but incomplete rather
    // than an outright blocker for the whole document).
    if (descriptor) {
      const localizedBag = localized as unknown as Record<string, unknown>
      walkDescriptorFieldMapForChecklist(
        descriptor.localizedFields as Record<string, Primitive>,
        localizedBag,
        {
          scope: { locale },
          severity: locale === cfg.defaultLocale ? "blocker" : "warning",
          requiresPublicTarget: requiresPublicTargets,
          typeLabel,
          contentType: page.pageType,
          skipLocalizedCoreChecked: true,
        },
        locale === cfg.defaultLocale ? checklist.blockers : checklist.warnings,
        checklist.warnings,
        descriptorRelations
      )
    }

    // Pure-form arms (`blockBody: false`) don't carry a block canvas — the
    // walk below only applies to block-bodied arms.
    if (hasBlockBody(page)) {
      const blockBodyLocalized = page.content?.[locale]
      for (const block of blockBodyLocalized?.blocks ?? []) {
        if (!readBlock(block).enabled) continue
        inspectBlockForChecklist(
          block,
          locale,
          checklist.blockers,
          checklist.warnings,
          referencedPageLocales
        )
        for (const setting of readBlock(block).lists ?? [])
          if (!(await hasPosts(ctx, setting, locale)))
            checklist.warnings.push(warningBlockField(block, locale, setting.list, "list_without_posts"))
      }
    }
  }

  visitPageLeaves(page, (entry) => {
    const { leaf, locale } = entry
    if (leaf.def.kind !== "richText" || (locale && !cfg.enabledLocales.includes(locale))) return
    if (!richTextImageSources(leaf.value).some((url) => isPlaceholderImage({ url }))) return
    if (entry.area === "block") {
      checklist.warnings.push(warningBlockField(entry.block, entry.locale, entry.fieldPath))
      return
    }
    const fieldName = leaf.path
    const scope = locale ? `${locale.toUpperCase()} ` : ""
    checklist.warnings.push({
      code: "placeholder_image",
      severity: "warning",
      message: `${scope}${typeLabel} still shows the grey placeholder image in ${fieldName}.`,
      params: { variant: "image", contentType: page.pageType, fieldName },
      field: entry.path,
      ...(locale ? { locales: [locale] } : {}),
    })
  }, { enabledBlocksOnly: true })

  if (checksLinkTargets) {
    for (const ref of collectPublicationPageLinks(page)) {
      const locales = referencedPageLocales.get(ref.targetId) ?? new Set<string>()
      for (const locale of cfg.enabledLocales) {
        if (!ref.sourceLocale || ref.sourceLocale === locale) locales.add(locale)
      }
      if (locales.size) referencedPageLocales.set(ref.targetId, locales)
    }
  }

  // Fetch every referenced target once — both the block-reference map and
  // the descriptor relations may point at overlapping ids. Dedupe
  // via a single Map that both loops read.
  const allTargetIds = new Set<Id<"pages">>(checksLinkTargets ? referencedPageLocales.keys() : [])
  for (const rel of descriptorRelations) allTargetIds.add(rel.targetId)
  const targetsList = await Promise.all(
    [...allTargetIds].map(
      async (id) => {
        const pageId = ctx.db.normalizeId("pages", id)
        return [id, pageId ? await ctx.db.get("pages", pageId) : null] as const
      }
    )
  )
  const targetsById = new Map(targetsList)

  async function unavailableLocales(
    target: Doc<"pages">,
    locales: Iterable<string>
  ): Promise<string[]> {
    if (!requiresPublicTargets) return []
    const requested = [...new Set(locales)]
    if (publicationAuthority !== "snapshot_active") {
      return target.status === "published" ? [] : requested
    }
    if (!publicSnapshotReader) return requested
    const results = await Promise.all(
      requested.map(async (locale) => ({
        locale,
        projection: await publicSnapshotReader(target._id, locale),
      }))
    )
    const missing = results
      .filter((result) => result.projection === null)
      .map((result) => result.locale)
    // ADR-0037 amendment (2026-11-17), clause 3: a target whose type is
    // switched to another language is left out there, not a blocker.
    const blocked: string[] = []
    for (const locale of missing) {
      if (!(await isPageHiddenInLocaleOrAncestry(ctx, target._id, locale)))
        blocked.push(locale)
    }
    return blocked
  }

  function localeLabel(locales: readonly string[]): string {
    return locales.map((locale) => locale.toUpperCase()).join(", ")
  }

  const blockRelationBlockers = await Promise.all(
    (checksLinkTargets ? [...referencedPageLocales] : []).map(
      async ([id, locales]): Promise<PrePublishChecklistItem | null> => {
        if (id === page._id) return null
        const target = targetsById.get(id)
        if (!target || target.deletedAt !== undefined) {
          return {
            code: "broken_internal_link",
            severity: "blocker",
            message:
              "This content refers to a page that no longer exists. Replace the reference before publishing.",
          }
        }
        const missingLocales = await unavailableLocales(target, locales)
        if (missingLocales.length === 0) return null
        const title = await readTargetTitle(ctx, target, missingLocales)
        return {
          code: "archived_relation_target",
          severity: "blocker",
          message:
            publicationAuthority === "snapshot_active"
              ? `"${title.quoted}" isn't published in ${localeLabel(missingLocales)}. Publish it first or replace the reference before publishing.`
              : `"${title.quoted}" isn't published. Publish it first or replace the reference before publishing.`,
          params: {
            ...title.params,
            localeSpecific: publicationAuthority === "snapshot_active",
          },
          locales: missingLocales,
        }
      }
    )
  )
  checklist.blockers.push(
    ...blockRelationBlockers.filter(
      (item): item is PrePublishChecklistItem => item !== null
    )
  )

  // Descriptor-relation loop uses descriptor-aware wording and threads
  // the field/locales metadata. The `pageTypes` allowlist check is
  // genuinely new (block relations don't declare an allowlist). Publish-
  // state check runs for readiness and publish intent, while ordinary save
  // remains independent from the checklist query.
  const descriptorRelationBlockers = await Promise.all(
    descriptorRelations.map(
      async (rel): Promise<PrePublishChecklistItem | null> => {
        const target = targetsById.get(rel.targetId)
        if (!target || target.deletedAt !== undefined) {
          if (!checksLinkTargets) return null
          return {
            code: "broken_internal_link",
            severity: "blocker",
            message: `This ${typeLabel} refers to a page that no longer exists. Replace the reference before publishing.`,
            params: { contentType: page.pageType },
            field: rel.field,
            locales: rel.locales,
          }
        }
        if (
          rel.allowedTypes.length > 0 &&
          !rel.allowedTypes.includes(target.pageType)
        ) {
          const title = await readTargetTitle(ctx, target, rel.locales ?? cfg.enabledLocales)
          return {
            code: "broken_internal_link",
            severity: "blocker",
            message: `This ${typeLabel} refers to "${title.quoted}", which is not an allowed content type here. Choose a different page.`,
            params: {
              variant: "disallowed_type",
              contentType: page.pageType,
              ...title.params,
            },
            field: rel.field,
            locales: rel.locales,
          }
        }
        const missingLocales = rel.requiresPublicTarget
          ? await unavailableLocales(target, rel.locales ?? cfg.enabledLocales)
          : []
        if (missingLocales.length === 0) return null
        const title = await readTargetTitle(ctx, target, missingLocales)
        return {
          code: "archived_relation_target",
          severity: "blocker",
          message:
            publicationAuthority === "snapshot_active"
              ? `"${title.quoted}" isn't published in ${localeLabel(missingLocales)}. Publish it first or choose another page before publishing this ${typeLabel}.`
              : `"${title.quoted}" isn't published. Publish it first or choose another page before publishing this ${typeLabel}.`,
          params: {
            contentType: page.pageType,
            ...title.params,
            localeSpecific: publicationAuthority === "snapshot_active",
          },
          field: rel.field,
          locales: missingLocales,
        }
      }
    )
  )
  checklist.blockers.push(
    ...descriptorRelationBlockers.filter(
      (item): item is PrePublishChecklistItem => item !== null
    )
  )

  return {
    ...checklist,
    canPublish: checklist.blockers.length === 0,
  }
}

export async function assertPrePublishAllowed(
  ctx: QueryCtx | MutationCtx,
  page: Doc<"pages">,
  cfg: ChecklistLocaleConfig
): Promise<PrePublishChecklist> {
  const checklist = await buildPrePublishChecklistWithReferences(
    ctx,
    page,
    cfg,
    "publish"
  )
  if (checklist.canPublish) return checklist
  throw new ConvexError(
    `Resolve pre-publish blockers before publishing: ${checklist.blockers
      .map((item) => item.message)
      .join(" ")}`
  )
}

function compactChecklistItems(items: PrePublishChecklistItem[]) {
  return items.map(({ code, message, field, locales }) => ({
    code,
    message,
    ...(field !== undefined ? { field } : {}),
    ...(locales !== undefined ? { locales } : {}),
  }))
}

export function snapshotPrePublishChecklist(
  checklist: PrePublishChecklist
): PageRevisionChecklistSnapshot {
  return {
    blockerCount: checklist.blockers.length,
    warningCount: checklist.warnings.length,
    blockers: compactChecklistItems(checklist.blockers),
    warnings: compactChecklistItems(checklist.warnings),
  }
}
