import { collectRichTextPageIds } from "@/lib/blocks/links"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import type { MutationCtx } from "../_generated/server"
import type { Doc, Id } from "../_generated/dataModel"
import { type Primitive, type Block } from "./blocks"
import { withoutHandRows } from "./blocks/listSettings"
import { walkDef, walkFieldMap, walkValue } from "./blocks/walk"
import { contentTypeDefs } from "./contentTypes"
import { type DescriptorFieldMaps, visitPageLeaves } from "./mediaReferences"
import { currentPage, hasBlockBody } from "./pages/blockBodyContent"

/**
 * Document-reference scanner (ADR-0037 §4).
 *
 * Every `relation()` primitive value stored on a `pages` document produces one
 * row in `documentReferences`. The scanner walks three surfaces per save:
 *   1. The content-type descriptor's `sharedFields` (row-level, locale-agnostic).
 *   2. The content-type descriptor's `localizedFields` (one visit per locale).
 *   3. Block content on locale bodies (`content[locale].blocks[]`) — the same
 *      walker path `mediaReferences` uses for image fields.
 *
 * `parentId` is deliberately NOT tracked here: it is a first-class hierarchy
 * column with its own indexes + cycle semantics, not a descriptor-declared
 * `relation()` field. Routing hierarchy stays a distinct concern.
 *
 * Any descriptor that declares a `relation()` field (directly, in a group or
 * in a list) gets its references fanned out here. The write-path calls it
 * every save, so a new descriptor that opts into `relation()` gets fan-out
 * maintained automatically.
 */

export type DocumentReferenceSource =
  "shared-field" | "localized-field" | "block-body"

export interface CollectedDocumentReference {
  targetId: Id<"pages">
  sourceLocale?: string
  path: string
  source: DocumentReferenceSource
}

/** The page without the rows by hand of lists that posts fill: nobody sees their links and relations. */
const shownPage = (page: Doc<"pages">): Doc<"pages"> => ({
  ...page,
  content: Object.fromEntries(
    Object.entries(page.content ?? {}).map(([locale, content]) => [
      locale,
      "blocks" in content && content.blocks ? { ...content, blocks: content.blocks.map(withoutHandRows) } : content,
    ])
  ),
} as Doc<"pages">)

/** Publication-only link refs use the same source paths and scope as relations. */
export function collectPublicationPageLinks(page: Doc<"pages">): CollectedDocumentReference[] {
  const refs: CollectedDocumentReference[] = []
  visitPageLeaves(shownPage(page), ({ leaf, path, locale, area }) => {
    const ids = new Set<string>()
    if (leaf.def.kind === "richText") {
      collectRichTextPageIds(leaf.value, ids)
    } else if (leaf.def.kind === "link" && leaf.value && typeof leaf.value === "object") {
      const link = leaf.value as { type?: string; pageId?: string }
      if (link.type === "internal" && link.pageId) ids.add(link.pageId)
    }
    for (const targetId of ids) {
      refs.push({
        // Mark attributes are strings. The reference readers normalize IDs
        // before looking them up so stale or invalid attributes are refused.
        targetId: targetId as Id<"pages">,
        ...(locale === undefined ? {} : { sourceLocale: locale }),
        path,
        source: area === "block" ? "block-body" : locale ? "localized-field" : "shared-field",
      })
    }
  }, { enabledBlocksOnly: true })
  return refs
}

function relationTargetId(value: unknown): Id<"pages"> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined
  const maybe = value as { pageId?: Id<"pages"> }
  return maybe.pageId ?? undefined
}

function collectFromFieldMap(
  fields: Record<string, Primitive>,
  values: Record<string, unknown> | undefined,
  opts: {
    sourceLocale?: string
    pathPrefix: string
    source: DocumentReferenceSource
  },
  collected: CollectedDocumentReference[]
): void {
  walkFieldMap(fields, values, (leaf) => {
    if (leaf.def.kind !== "relation") return
    const targetId = relationTargetId(leaf.value)
    if (!targetId) return
    const absolutePath = opts.pathPrefix
      ? `${opts.pathPrefix}.${leaf.path || leaf.fieldKey}`
      : leaf.path || leaf.fieldKey
    collected.push({
      targetId,
      sourceLocale: opts.sourceLocale,
      path: absolutePath,
      source: opts.source,
    })
  })
}

/**
 * The content types whose descriptor declares a `relation()` field (shared or
 * localized, at any list/group depth) that may point at `targetType`. Used by
 * the delete guard: a page of `targetType` is protected while a published page
 * of one of these types still references it. A new relation field protects its
 * target type with no edit elsewhere.
 */
export function referrerContentTypes(
  targetType: string,
  defs: DescriptorFieldMaps = contentTypeDefs
): Set<string> {
  const referrers = new Set<string>()
  for (const [type, descriptor] of Object.entries(defs)) {
    const maps = [descriptor.sharedFields, descriptor.localizedFields] as Record<
      string,
      Primitive
    >[]
    for (const fields of maps) {
      for (const field of Object.values(fields)) {
        walkDef(field, ({ def }) => {
          if (def.kind !== "relation") return
          const pageTypes = def.config.pageTypes as readonly string[]
          if (pageTypes.includes(targetType)) referrers.add(type)
        })
      }
    }
  }
  return referrers
}

export function collectDocumentReferences(
  page: Doc<"pages">,
  defs: DescriptorFieldMaps = contentTypeDefs
): CollectedDocumentReference[] {
  const refs: CollectedDocumentReference[] = []
  const descriptor = defs[page.pageType]
  if (!descriptor) return refs

  // 1. Shared (row-level) fields.
  collectFromFieldMap(
    descriptor.sharedFields as Record<string, Primitive>,
    page as unknown as Record<string, unknown>,
    { pathPrefix: "", source: "shared-field" },
    refs
  )

  // 2. Localized fields — one pass per locale.
  const content = (page.content ?? {}) as Record<
    string,
    Record<string, unknown> | undefined
  >
  const localizedFields = descriptor.localizedFields as Record<
    string,
    Primitive
  >
  for (const [locale, bag] of Object.entries(content)) {
    collectFromFieldMap(
      localizedFields,
      bag,
      {
        sourceLocale: locale,
        pathPrefix: `content.${locale}`,
        source: "localized-field",
      },
      refs
    )
  }

  // 3. Block content — mirrors mediaReferences.ts. Walks both `primary` and
  //    `items` primitive trees for `relation` leaves. Pure-form arms
  //    (`blockBody: false`) have no block canvas — skip the walk.
  const current = currentPage(shownPage(page))
  if (!hasBlockBody(current)) return refs

  for (const [locale, localeContent] of Object.entries(current.content ?? {})) {
    const blocks = localeContent.blocks ?? []
    blocks.forEach((block: Block, blockIndex: number) => {
      const def = readBlockDefinition(readBlock(block).type)
      if (!def) return
      const blockPath = `content.${locale}.blocks[${blockIndex}]`
      const emitBlockLeaf = (root: "primary" | "items", leafPath: string) => {
        // walkValue emits `path === ""` when descriptor is a bare leaf primitive
        // (no group/list wrapping), and paths for list rows start with `[…]`.
        // Compose: `<blockPath>.<root>` when leafPath is empty or begins with
        // `[`; otherwise separate with `.` — either the descriptor is a group
        // ("primary.title") or a list-of-groups ("items[0].title").
        const needsDot = leafPath.length > 0 && !leafPath.startsWith("[")
        return `${blockPath}.${root}${needsDot ? "." : ""}${leafPath}`
      }
      walkValue(def.primary, readBlock(block).primary, (leaf) => {
        if (leaf.def.kind !== "relation") return
        const targetId = relationTargetId(leaf.value)
        if (!targetId) return
        refs.push({
          targetId,
          sourceLocale: locale,
          path: emitBlockLeaf("primary", leaf.path),
          source: "block-body",
        })
      })

      if (!def.items || !("items" in block)) return
      walkValue(def.items as Primitive, readBlock(block).items, (leaf) => {
        if (leaf.def.kind !== "relation") return
        const targetId = relationTargetId(leaf.value)
        if (!targetId) return
        refs.push({
          targetId,
          sourceLocale: locale,
          path: emitBlockLeaf("items", leaf.path),
          source: "block-body",
        })
      })
    })
  }

  return refs
}

function referenceKey(ref: CollectedDocumentReference): string {
  return [ref.targetId, ref.sourceLocale ?? "", ref.path, ref.source].join("\0")
}

export async function clearDocumentReferencesForPage(
  ctx: MutationCtx,
  pageId: Id<"pages">
): Promise<void> {
  const existing = await ctx.db
    .query("documentReferences")
    .withIndex("by_source", (q) => q.eq("sourceId", pageId))
    .take(1000)
  await Promise.all(existing.map((row) => ctx.db.delete("documentReferences", row._id)))
}

export async function refreshDocumentReferencesForPage(
  ctx: MutationCtx,
  page: Doc<"pages">
): Promise<void> {
  await clearDocumentReferencesForPage(ctx, page._id)

  const collected = collectDocumentReferences(page)
  if (collected.length === 0) return

  // Dedup target IDs before fetching — a "featured picks" block can reference
  // the same author across 20 items in 5 locales, and we want one db.get per
  // unique target, not 100.
  const uniqueTargetIds = Array.from(new Set(collected.map((r) => r.targetId)))
  const fetched = await Promise.all(uniqueTargetIds.map((id) => ctx.db.get("pages", id)))
  const targetsById = new Map(
    uniqueTargetIds.map((id, i) => [id, fetched[i]] as const)
  )

  const now = Date.now()
  const seen = new Set<string>()
  const toInsert: Array<{
    sourceId: Id<"pages">
    sourceLocale: string | undefined
    targetId: Id<"pages">
    targetType: Doc<"pages">["pageType"]
    path: string
    source: CollectedDocumentReference["source"]
    updatedAt: number
  }> = []
  for (const ref of collected) {
    const target = targetsById.get(ref.targetId)
    if (!target) continue
    const key = referenceKey(ref)
    if (seen.has(key)) continue
    seen.add(key)
    toInsert.push({
      sourceId: page._id,
      sourceLocale: ref.sourceLocale,
      targetId: ref.targetId,
      targetType: target.pageType,
      path: ref.path,
      source: ref.source,
      updatedAt: now,
    })
  }
  await Promise.all(
    toInsert.map((row) => ctx.db.insert("documentReferences", row))
  )
}
