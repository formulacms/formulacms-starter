import { currentBlocks } from "@/convex/lib/blocks/current"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import { withoutHandRows } from "@/convex/lib/blocks/listSettings"
import type { Doc } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"
import { contentTypeDefs, type ContentType } from "../contentTypes"
import { publicDisplayTitle as publicReferenceTitle } from "../contentTypes/publicProjection"
import {
  isDescriptorFieldPublic,
  publicFieldsOf,
} from "../contentTypes/exposure"
import { type Block, type BlockType } from "../blocks"
import type { Primitive } from "../blocks/primitives"
import { walkFieldMap, walkValue } from "../blocks/walk"
import { collectTextSegments, parsePMDoc } from "../richtext/pmText"
import { readFieldText, convertTransitionTitle } from "../richtext/transitions"
import { resolveFieldContract } from "../richtext/contracts"
import { toFieldShape } from "../richtext/shape"
import { getStagingByPageId, overlayStagingOnPage } from "./staging"

/**
 * Page search denormalization.
 *
 * Convex search indexes read one top-level string field, but everything an
 * editor or visitor would search for lives inside `pages.content.<locale>`
 * (titles, rich-text block bodies). So each page fans out into one
 * `pageSearch` row per translated locale holding a flattened `text` blob,
 * and every content-affecting page write resyncs those rows — same
 * discipline as `refreshMediaReferencesForPage`, called at the same sites.
 *
 * Invariant: `pageSearch` rows exist iff the page exists and is not
 * soft-deleted; one row per locale present in `page.content`.
 *
 * Descriptor localized + shared text/richText fan into the
 * same `text` blob so a future faq answer or testimonial quote is searchable.
 * Admin-only fields (default per ADR-0038, opt-in with `.public()`) are
 * excluded via the canonical `publicFieldsOf` gate at top-level field
 * iteration. Convex full-text search tokenizes on whitespace + basic
 * separators — Arabic and CJK content is stored as-is but won't tokenize
 * into recall-friendly units; a proper multilingual analyzer is out of
 * scope until Convex's search primitives ship one.
 */

/** Walk a descriptor field map and collect leaf text values (text +
 *  richText). Called once for shared, once per locale for localized —
 *  matches the checklist / doc-refs walker discipline.
 *  Applies the exposure gate at top-level field iteration (ADR-0038 §3). */
function extractDescriptorFieldMapText(
  fields: Record<string, Primitive>,
  values: Record<string, unknown> | undefined,
  parts: string[]
): void {
  walkFieldMap(publicFieldsOf(fields), values, (leaf) => {
    if (leaf.def.kind === "text" && typeof leaf.value === "string") {
      if (leaf.value.trim()) parts.push(leaf.value)
    } else if (leaf.def.kind === "richText" && typeof leaf.value === "string") {
      const config = leaf.def.config as {
        profile?: "inline" | "basic" | "full"
        contract?: "title" | "inline" | "basic" | "full"
      }
      const doc = parsePMDoc(
        toFieldShape(resolveFieldContract(config), leaf.value).value
      )
      if (doc) {
        const segments = collectTextSegments(doc).filter((s) => s.trim())
        parts.push(...segments)
      }
    }
  })
}

/** Cap the denormalized blob well under Convex's 1MB document limit. */
export const MAX_SEARCH_TEXT_LENGTH = 50_000

/** Flatten the human-readable text of a locale's blocks, in document order. */
export function extractBlockText(blocks: Block[]): string {
  const parts: string[] = []
  for (const stored of blocks) {
    const block = withoutHandRows(stored)
    if (!readBlock(block).enabled) continue
    const def = readBlockDefinition(readBlock(block).type as BlockType)
    if (!def) continue
    const visit = (leaf: { def: Primitive; value: unknown; path: string }) => {
      if (leaf.def.kind === "text" && typeof leaf.value === "string") {
        const projected = readFieldText(
          { blockType: readBlock(block).type, fieldPath: leaf.path },
          leaf.value
        )
        if (projected.trim()) parts.push(projected)
      } else if (
        leaf.def.kind === "richText" &&
        typeof leaf.value === "string"
      ) {
        const config = leaf.def.config as {
          profile?: "inline" | "basic" | "full"
          contract?: "title" | "inline" | "basic" | "full"
        }
        const doc = parsePMDoc(
          convertTransitionTitle(
            { blockType: readBlock(block).type, fieldPath: leaf.path },
            leaf.value
          )?.value ??
            toFieldShape(resolveFieldContract(config), leaf.value).value
        )
        if (doc) {
          const segments = collectTextSegments(doc).filter((s) => s.trim())
          parts.push(...segments)
        }
      }
    }
    walkValue(def.primary, readBlock(block).primary, visit, "primary")
    if (def.items && "items" in block) {
      walkValue(def.items, readBlock(block).items, visit, "items")
    }
  }
  return parts.join(" ")
}

/** Build one locale's search blob: title + meta + slug + block text +
 *  descriptor text/richText (shared + localized), capped. */
export function buildPageSearchText(input: {
  /** Undefined when the descriptor classifies localized title admin-only. */
  title: string | undefined
  metaTitle?: string
  metaDescription?: string
  slug: string
  cardExcerpt?: string
  blocks: Block[]
  /** Descriptor shared bag (row-level, one pass across all
   *  locales). Undefined = no descriptor or type not registered. */
  descriptorShared?: {
    values: Record<string, unknown>
    fields: Record<string, Primitive>
  }
  /** Descriptor localized bag for THIS locale. Undefined
   *  when the type has no localized descriptor fields. */
  descriptorLocalized?: {
    values: Record<string, unknown>
    fields: Record<string, Primitive>
  }
}): string {
  const descriptorParts: string[] = []
  if (input.descriptorShared) {
    extractDescriptorFieldMapText(
      input.descriptorShared.fields,
      input.descriptorShared.values,
      descriptorParts
    )
  }
  if (input.descriptorLocalized) {
    extractDescriptorFieldMapText(
      input.descriptorLocalized.fields,
      input.descriptorLocalized.values,
      descriptorParts
    )
  }
  const text = [
    input.title,
    input.metaTitle,
    input.metaDescription,
    input.slug,
    input.cardExcerpt,
    extractBlockText(input.blocks),
    descriptorParts.join(" "),
  ]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > MAX_SEARCH_TEXT_LENGTH
    ? text.slice(0, MAX_SEARCH_TEXT_LENGTH)
    : text
}

/** Excerpt window around the first hit, for public search results. */
export const SEARCH_EXCERPT_LENGTH = 160

/**
 * Build a short excerpt from a search blob centered on the first occurrence
 * of any queried word (case-insensitive). Falls back to the blob's start
 * when nothing matches (the hit may be in the title, which the result
 * already shows).
 */
export function buildSearchExcerpt(text: string, term: string): string {
  const words = term
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1)
  const lower = text.toLowerCase()
  let hit = -1
  for (const word of words) {
    const at = lower.indexOf(word)
    if (at !== -1 && (hit === -1 || at < hit)) hit = at
  }
  const start = Math.max(0, hit === -1 ? 0 : hit - 40)
  const raw = text.slice(start, start + SEARCH_EXCERPT_LENGTH).trim()
  const prefix = start > 0 ? "…" : ""
  const suffix = start + SEARCH_EXCERPT_LENGTH < text.length ? "…" : ""
  return `${prefix}${raw}${suffix}`
}

/** Delete every `pageSearch` row for a page (hard delete / trash). */
export async function deletePageSearch(
  ctx: MutationCtx,
  pageId: Doc<"pages">["_id"]
): Promise<void> {
  const rows = await ctx.db
    .query("pageSearch")
    .withIndex("by_pageId", (q) => q.eq("pageId", pageId))
    .collect()
  await Promise.all(rows.map((row) => ctx.db.delete("pageSearch", row._id)))
}

/**
 * Resync a page's `pageSearch` rows from its current content. Pass the
 * post-patch shape (`{ ...page, ...patch }`) exactly like
 * `refreshMediaReferencesForPage`. Soft-deleted pages get their rows removed.
 * Bounded: one row per locale (a handful), so `.collect()` is safe.
 *
 * ADR-0041 Deploy 2 PR B: for non-published pages, the working copy lives
 * on `pageStaging`, not `pages.content`. The row's `pages.content` is `{}`
 * for a fresh draft (or a hoisted never-published draft), so a naive
 * iteration over `Object.keys(page.content)` produces zero rows and the
 * draft becomes unsearchable in admin. Overlay staging content onto the
 * page for drafts / archived rows before deriving the search rows —
 * published rows stay untouched (staged unpublished changes must NOT
 * leak into the public search surface, which filters on `status`).
 */
export async function syncPageSearch(
  ctx: MutationCtx,
  page: Doc<"pages">
): Promise<void> {
  const existing = await ctx.db
    .query("pageSearch")
    .withIndex("by_pageId", (q) => q.eq("pageId", page._id))
    .collect()

  if (page.deletedAt !== undefined) {
    await Promise.all(existing.map((row) => ctx.db.delete("pageSearch", row._id)))
    return
  }

  const workingCopy =
    page.status === "published"
      ? page
      : overlayStagingOnPage(page, await getStagingByPageId(ctx, page._id))

  const byLocale = new Map(existing.map((row) => [row.locale, row]))
  const now = Date.now()
  const locales = Object.keys(workingCopy.content ?? {})
  const settingsRows = await ctx.db.query("siteSettings").take(2)
  const legacyLocale =
    settingsRows.length === 1
      ? (settingsRows[0]!.legacySharedFieldsLocale ??
        settingsRows[0]!.defaultLocale)
      : ""

  // Descriptor bags fed into each locale's search blob.
  // Shared is row-level (one bag for all locales); localized reads
  // `content[locale]` per iteration. Missing descriptor (unknown type)
  // silently skips — matches the doc-refs scanner's fallthrough.
  //
  // Shared bag reads from `workingCopy` so staged sharedField edits (post
  // `category`, author `socials`, testimonial `personRole`, …) feed the
  // draft's search blob before they publish.
  const descriptor = contentTypeDefs[page.pageType as ContentType]
  const descriptorShared = descriptor
    ? {
        values: workingCopy as unknown as Record<string, unknown>,
        fields: descriptor.sharedFields as Record<string, Primitive>,
      }
    : undefined

  await Promise.all(
    locales.map(async (locale) => {
      const content = workingCopy.content?.[locale]
      if (!content) return
      const slug = workingCopy.localizedSlugs?.[locale] ?? workingCopy.slug
      const descriptorLocalized = descriptor
        ? {
            values: content as unknown as Record<string, unknown>,
            fields: descriptor.localizedFields as Record<string, Primitive>,
          }
        : undefined
      // Bag-adapter — search is slurp-everything (ADR-0038 §Q9.b): any
      // textual value on any arm feeds the blob. The strict per-arm union
      // drops `metaTitle` / `metaDescription` / `blocks` when a pure-form
      // arm (testimonial) enters the mix; those keys really are absent
      // there, so the coalesce reads them as `undefined` and search still
      // gets testimonial's descriptor-derived text via `descriptorShared`
      // + `descriptorLocalized` above.
      const contentBag = content as {
        title: string
        metaTitle?: string
        metaDescription?: string
        blocks?: StoredBlock[]
      }
      // ADR-0038 §Q9.b — descriptor-classified admin-only fields never cross
      // the public search seam. When the descriptor marks localized `title`
      // as admin-only (such as testimonial), fall back to a
      // public-safe display label and omit the admin-only title from the
      // tokenized `text` blob. Block-body arms (page/post/author)
      // mark `title.public()`, so the public path is behavior-preserving there.
      //
      // The fallback is the descriptor's own `referenceCard`, called with
      // public fields only (`publicDisplayTitle`), so an admin-only title
      // cannot leak through a fallback inside one descriptor.
      const titleIsPublic = descriptor?.localizedFields.title
        ? isDescriptorFieldPublic(descriptor.localizedFields.title as Primitive)
        : true
      const publicDisplayTitle = titleIsPublic
        ? contentBag.title
        : publicReferenceTitle(workingCopy as Doc<"pages">, locale)
      const fields = {
        pageId: page._id,
        locale,
        status: page.status,
        title: publicDisplayTitle,
        slug,
        text: buildPageSearchText({
          title: titleIsPublic ? contentBag.title : undefined,
          // The language's own text; the old shared text only for the
          // language it belongs to (ADR-0037 amendment, 2026-11-17).
          metaTitle:
            contentBag.metaTitle ??
            (locale === legacyLocale ? workingCopy.seo?.metaTitle : undefined),
          metaDescription:
            contentBag.metaDescription ??
            (locale === legacyLocale
              ? workingCopy.seo?.metaDescription
              : undefined),
          slug,
          cardExcerpt:
            (content as { cardExcerpt?: string }).cardExcerpt ??
            (locale === legacyLocale ? workingCopy.cardExcerpt : undefined),
          blocks: currentBlocks(contentBag.blocks ?? [], locale),
          descriptorShared,
          descriptorLocalized,
        }),
        updatedAt: now,
      }
      const row = byLocale.get(locale)
      if (row) {
        byLocale.delete(locale)
        if (
          row.text !== fields.text ||
          row.status !== fields.status ||
          row.title !== fields.title ||
          row.slug !== fields.slug
        ) {
          await ctx.db.patch("pageSearch", row._id, fields)
        }
      } else {
        await ctx.db.insert("pageSearch", fields)
      }
    })
  )

  // Locales removed from the page no longer have content to match against.
  await Promise.all(
    Array.from(byLocale.values()).map((stale) => ctx.db.delete("pageSearch", stale._id))
  )
}
