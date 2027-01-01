import { v } from "convex/values"
import { internal } from "../_generated/api"
import type { Doc, Id } from "../_generated/dataModel"
import { internalAction, internalQuery, type MutationCtx } from "../_generated/server"
import { isAbsent, knownRemovals, openRemovals, withoutFields, type Removal } from "../lib/blocks/removedFields"
import { refreshMenuReferences } from "../lib/menu/references"
import {
  digestLocalePublicationCandidate,
  reconstructLocalePublicationCandidate,
  serializeLocalePublicationCandidate,
} from "../lib/publishing/localeCandidate"
import { occurrenceUsageInternalMutation, occurrenceUsageWrites } from "../lib/publishing/staging"

/**
 * The words of a field that the site owner removed go from every page, in each
 * language and in every version, and from the menus. Each line of `site/removed-fields.json` runs
 * once on a backend. `site:prod` and `pnpm dev` make a backup first.
 */
const args = {
  removals: v.array(v.object({ id: v.string(), block: v.string(), path: v.string(), date: v.string() })),
}

/** Drafts first: a page that is published during the job is then met among the published versions. */
const TABLES = ["pageLocaleDrafts", "pageLocalePublicationCandidates", "menus"] as const

/** Whether a line would delete words now. Read before the backup. */
export const pending = internalQuery({
  args,
  returns: v.boolean(),
  handler: async (ctx, { removals }) => {
    const rows = await ctx.db.query("cmsRemovedFields").take(1000)
    return removals.some((line) => isAbsent(line) && !rows.find(({ id }) => id === line.id)?.done)
  },
})

/** Writes down each line. The line of a field that the block has never deletes, also later. */
export const start = occurrenceUsageInternalMutation({
  args,
  returns: v.boolean(),
  handler: async (ctx, { removals }) => {
    const rows = await ctx.db.query("cmsRemovedFields").take(1000)
    for (const line of removals)
      if (!rows.some(({ id }) => id === line.id))
        await ctx.db.insert("cmsRemovedFields", { ...line, done: !isAbsent(line) })
    return openRemovals(await knownRemovals(ctx)).length > 0
  },
})

/** One stored row in one transaction; gives the creation time of that row. */
export const step = occurrenceUsageInternalMutation({
  args: { table: v.number(), after: v.number() },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { table, after }) => {
    const name = TABLES[table]!
    const row = await ctx.db.query(name).withIndex("by_creation_time", (q) => q.gt("_creationTime", after)).first()
    if (row) await clean(ctx, name, row, openRemovals(await knownRemovals(ctx)))
    return row?._creationTime ?? null
  },
})

export const finish = occurrenceUsageInternalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const { _id } of openRemovals(await knownRemovals(ctx))) await ctx.db.patch("cmsRemovedFields", _id, { done: true })
    return null
  },
})

async function clean(ctx: MutationCtx, table: (typeof TABLES)[number], row: Doc<(typeof TABLES)[number]>, removals: Removal[]) {
  if (table === "pageLocaleDrafts") {
    const { _id, content } = row as Doc<"pageLocaleDrafts">
    const next = withoutFields(content, removals)
    if (next === content) return
    await occurrenceUsageWrites(ctx).patch(table, _id, { content: next } as never)
    return dropUses(ctx, "locale_draft", _id, content, removals)
  }
  if (table === "menus") {
    const { _id } = row as Doc<"menus">
    const nav = withoutFields((row as Doc<"menus">).nav, removals)
    if (nav === (row as Doc<"menus">).nav) return
    await ctx.db.patch("menus", _id, { nav })
    await refreshMenuReferences(ctx, { ...(row as Doc<"menus">), nav })
    return
  }
  // A sealed version: its text, its digest and every row that names the digest, together (ADR-0053).
  const candidate = row as Doc<"pageLocalePublicationCandidates">
  const payload = await reconstructLocalePublicationCandidate(candidate)
  const next = payload && withoutFields(payload, removals)
  // A version that cannot be read is never shown or restored: it stays as it is.
  if (!next || next === payload) return
  const sealed = serializeLocalePublicationCandidate(next)
  const digest = await digestLocalePublicationCandidate(sealed.payloadJson)
  const { content } = payload.localized
  await occurrenceUsageWrites(ctx).patch("pageLocalePublicationCandidates", candidate._id, { ...sealed, digest })
  await dropUses(ctx, "candidate", candidate._id, content, removals, digest)
  const snapshots = await ctx.db.query("pagePublishedSnapshots")
    .withIndex("by_candidateId", (q) => q.eq("candidateId", candidate._id)).take(2)
  for (const { _id } of snapshots) {
    await occurrenceUsageWrites(ctx).patch("pagePublishedSnapshots", _id, { candidateDigest: digest })
    await dropUses(ctx, "current_public", _id, content, removals)
  }
}

/** The image and the page that only the removed field used are free again. */
async function dropUses(
  ctx: MutationCtx, sourceKind: "locale_draft" | "candidate" | "current_public",
  sourceId: Id<"pageLocaleDrafts"> | Id<"pageLocalePublicationCandidates"> | Id<"pagePublishedSnapshots">,
  content: object, removals: Removal[], candidateDigest?: string
) {
  const { blocks = [] } = content as { blocks?: { type: string }[] }
  const isGone = (sourcePath: string) => {
    // "content.fr.blocks[2].primary.days[0].note" is "primary.days.note" of block 2.
    const [, at, inBlock] = /\.blocks(?:\[|\.)(\d+)\]?\.(.+)$/.exec(sourcePath) ?? []
    const field = `${inBlock?.replace(/\[\d+\]|\.\d+(?=\.|$)/g, "")}.`
    return removals.some(({ block, path }) => blocks[Number(at)]?.type === block && field.startsWith(`${path}.`))
  }
  for (const table of ["pagePublicationDocumentReferences", "pagePublicationMediaReferences", "pagePublicationBlockReferences"] as const) {
    // A source holds at most 512 of these rows (`writeReferences`).
    const uses = await ctx.db.query(table)
      .withIndex("by_sourceKind_and_sourceId", (q) => q.eq("sourceKind", sourceKind).eq("sourceId", sourceId)).take(512)
    for (const use of uses) {
      if ("sourcePath" in use && isGone(use.sourcePath)) await occurrenceUsageWrites(ctx).delete(table, use._id as never)
      else if (candidateDigest) await occurrenceUsageWrites(ctx).patch(table, use._id as never, { candidateDigest } as never)
    }
  }
}

export const run = internalAction({
  args,
  returns: v.null(),
  handler: async (ctx, { removals }): Promise<null> => {
    if (!(await ctx.runMutation(internal.cms.removedFields.start, { removals }))) return null
    // The new pages are online and do not draw the field: a visitor must not wait for the cache.
    await ctx.scheduler.runAfter(0, internal.cms.revalidate.revalidateSettings, {})
    for (const table of TABLES.keys())
      for (let after: number | null = 0; after !== null;)
        after = await ctx.runMutation(internal.cms.removedFields.step, { table, after })
    await ctx.runMutation(internal.cms.removedFields.finish, {})
    return null
  },
})
