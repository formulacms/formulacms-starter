import { readBlockDefinition } from "@/convex/lib/blocks"
import type { StoredBlock } from "./keptFields"
import { readBlock } from "@/convex/lib/blocks/identity"
import { toDescriptorComparisonForm } from "../richtext/comparison"
// convex/lib/blocks/permissions.ts
// Block mutation integrity guards for page write paths.
//
// Blocks live inside `pages.content[locale].blocks[]`, so block mutations are
// carried by page-level `create` / `update` / `duplicate` / `restoreRevisionAsDraft`
// mutations rather than dedicated block endpoints. The permission registry
// exposes a `blocks.<type>:add|edit|delete` triple per block type. Community
// authorizes the containing operation through F01's owner seam; this module
// retains the content-diff and archived-type integrity guards that remain
// necessary after role/permission authority is removed.

import { ConvexError } from "convex/values"
import type { QueryCtx, MutationCtx } from "../../_generated/server"
import { requireOperationAccess } from "../access/policy"
import type { OwnerPrincipal } from "../access/owner"
import { ARCHIVED_BLOCK_TYPES, type Primitive, type Block } from "."
import { assertBlockProfileContent } from "./profile"
import { readEffectiveBlockPresentationCatalog } from "./presentations"
import {
  assertBlockPresentationMutation,
  hasExplicitBlockPresentations,
  type BlockPresentationMutationOptions,
} from "./presentationMutations"

// Deliberately permissive — `diffBlockMutations` only cares about `blocks`,
// but the concrete `Doc<"pages">["content"]` union contains arms without a
// `blocks` field (such as testimonial). `[key: string]: unknown`
// dodges TS's weak-type rule so a pure-form arm passes through as "no block
// changes", which is the correct semantic — it has none.
type LocaleContent =
  | { readonly blocks?: readonly (Block | StoredBlock)[]; readonly [key: string]: unknown }
  | undefined
type ContentMap = Record<string, LocaleContent> | undefined

export type BlockMutationActions = {
  add: Set<string>
  edit: Set<string>
  delete: Set<string>
}

/** Set of block types present anywhere in a content map (any locale). */
function typesPresent(content: ContentMap): Set<string> {
  const set = new Set<string>()
  for (const locale of Object.keys(content ?? {})) {
    for (const s of content?.[locale]?.blocks ?? []) set.add(readBlock(s).type)
  }
  return set
}

/**
 * Diff two content maps and report the set of block types added / edited /
 * deleted going from `before` to `after`.
 *
 * Type presence is compared across the Page. Each new occurrence also records
 * an add in its locale, even if that Type already exists elsewhere on the Page:
 * archiving preserves existing occurrences but forbids new assignments.
 *
 * `edit` is decided per-locale, matched by block `id`. Same-id-different-type
 * still records both add-on-new and delete-on-old at the page level (matching
 * how a block type swap is authored).
 */
export function diffBlockMutations(
  before: ContentMap,
  after: ContentMap
): BlockMutationActions {
  const actions: BlockMutationActions = {
    add: new Set(),
    edit: new Set(),
    delete: new Set(),
  }
  const beforeTypes = typesPresent(before)
  const afterTypes = typesPresent(after)
  for (const type of afterTypes) {
    if (!beforeTypes.has(type)) actions.add.add(type)
  }
  for (const type of beforeTypes) {
    if (!afterTypes.has(type)) actions.delete.add(type)
  }
  const locales = new Set<string>([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ])
  for (const locale of locales) {
    const oldBlocks = before?.[locale]?.blocks ?? []
    const newBlocks = after?.[locale]?.blocks ?? []
    const oldById = new Map<string, Block | StoredBlock>()
    for (const s of oldBlocks) oldById.set(readBlock(s).id, s)
    for (const s of newBlocks) {
      const prev = oldById.get(readBlock(s).id)
      if (!prev) {
        actions.add.add(readBlock(s).type)
        continue
      }
      if (readBlock(prev).type !== readBlock(s).type) {
        // A same-id type swap acts as add-on-new + delete-on-old regardless of
        // whether the pre-swap type still lives elsewhere on the page.
        actions.add.add(readBlock(s).type)
        actions.delete.add(readBlock(prev).type)
        continue
      }
      if (!sameBlockIgnoringInitializedItemIds(prev, s)) {
        actions.edit.add(readBlock(s).type)
      }
    }
  }
  return actions
}

function sameBlockIgnoringInitializedItemIds(
  before: Block | StoredBlock,
  after: Block | StoredBlock
): boolean {
  const def = readBlockDefinition(readBlock(after).type)
  if (!def) return JSON.stringify(before) === JSON.stringify(after)
  const normalized = Object.assign({}, after, {
    primary: normalizeInitialItemIds(
      def.primary,
      readBlock(before).primary,
      readBlock(after).primary
    ),
  }) as Record<string, unknown>
  if (def.items !== undefined && "items" in before && "items" in after) {
    normalized.items = normalizeInitialItemIds(
      def.items,
      readBlock(before).items,
      readBlock(after).items
    )
  }
  const comparison = (block: { type?: unknown; primary?: unknown; items?: unknown }) =>
    Object.assign(
      {},
      block,
      {
        primary: toDescriptorComparisonForm(
          def.primary,
          block.primary,
          {
            blockType: def.type,
            fieldPath: "primary",
          }
        ),
      },
      def.items !== undefined && "items" in block
        ? {
            items: toDescriptorComparisonForm(
              def.items,
              block.items,
              {
                blockType: def.type,
                fieldPath: "items",
              }
            ),
          }
        : {}
    )
  return (
    JSON.stringify(comparison(before)) ===
    JSON.stringify(comparison(normalized))
  )
}

function normalizeInitialItemIds(
  def: Primitive,
  before: unknown,
  after: unknown
): unknown {
  if (def.kind === "group") {
    if (!isRecord(before) || !isRecord(after)) return after
    const fields = def.config.fields as Record<string, Primitive>
    const next: Record<string, unknown> = { ...after }
    for (const [key, child] of Object.entries(fields)) {
      next[key] = normalizeInitialItemIds(child, before[key], after[key])
    }
    return next
  }
  if (def.kind === "list") {
    if (
      !Array.isArray(before) ||
      !Array.isArray(after) ||
      before.length !== after.length
    )
      return after
    const item = def.config.item as Primitive
    return after.map((row, index) => {
      const previous = before[index]
      const normalized = normalizeInitialItemIds(item, previous, row)
      if (
        item.validator.kind !== "object" ||
        !isRecord(previous) ||
        !isRecord(normalized) ||
        !isRecord(row)
      )
        return normalized
      if (
        Object.prototype.hasOwnProperty.call(previous, "itemId") ||
        typeof row.itemId !== "string" ||
        !row.itemId
      )
        return normalized
      const withoutId = { ...normalized }
      delete withoutId.itemId
      return JSON.stringify(previous) === JSON.stringify(withoutId)
        ? withoutId
        : normalized
    })
  }
  return after
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Verifies ordinary Community operation access and rejects archived block
 * types from an add diff. The latter is record integrity, not authorization:
 * archived type data remains readable for history but cannot re-enter active
 * page content through create, update, duplicate, draft restore, or save.
 */
export async function requireBlockMutationsPermitted(
  ctx: QueryCtx | MutationCtx,
  actions: BlockMutationActions,
  options: BlockPresentationMutationOptions = {}
): Promise<void> {
  await requireOperationAccess(ctx)
  await assertBlockMutationIntegrity(ctx, actions, options)
}

/** How many blocks of each archived Type a content map (per locale) holds. */
export function archivedBlockCounts(content: unknown): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const localized of Object.values((content ?? {}) as NonNullable<ContentMap>))
    for (const block of localized?.blocks ?? []) {
      const { type } = readBlock(block)
      if (ARCHIVED_BLOCK_TYPES.includes(type)) counts[type] = (counts[type] ?? 0) + 1
    }
  return counts
}

/**
 * The record-integrity half of `requireBlockMutationsPermitted`, without the
 * access check. Only direct domain functions whose registered caller already
 * authenticated (or whose internal worker acts under a recorded owner
 * attribution, such as an F09 language transition) may call it directly.
 */
export async function assertBlockMutationIntegrity(
  ctx: QueryCtx | MutationCtx,
  actions: BlockMutationActions,
  options: BlockPresentationMutationOptions = {}
): Promise<void> {
  assertBlockProfileContent(options.operation ?? "edit", [
    options.existingContent,
    options.content,
  ])

  const held = archivedBlockCounts(options.content)
  for (const type of actions.add) {
    if (
      ARCHIVED_BLOCK_TYPES.includes(type) &&
      (held[type] ?? Infinity) > (options.allowedArchivedBlocks?.[type] ?? 0)
    ) {
      throw new ConvexError(
        `Archived Block Type "${type}" cannot be added to a Page.`
      )
    }
  }
  if (
    hasExplicitBlockPresentations([options.existingContent, options.content])
  ) {
    // Owned source plus transaction-owned archive state, never a client catalog.
    assertBlockPresentationMutation(
      await readEffectiveBlockPresentationCatalog(ctx),
      options
    )
  }
}

/**
 * Block Type retirement is a site-wide destructive maintenance operation.
 * It remains owner-gated even though Community has no configurable grants.
 */
export async function requireBlockTypeRetirementPermission(
  ctx: QueryCtx | MutationCtx,
  type: string
): Promise<OwnerPrincipal> {
  void type
  return requireOperationAccess(ctx)
}
