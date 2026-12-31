import { Migrations } from "@convex-dev/migrations"
import { v } from "convex/values"
import { components, internal } from "../../_generated/api"
import type { DataModel } from "../../_generated/dataModel"
import { internalMutation } from "../../_generated/server"
import schema from "../../schema"
import { readPublicationAuthority } from "./snapshots"
import { syncListRows } from "./listRows"

/**
 * The rows of lists (`cmsListRows`) for entries that were published before the
 * site had them. Each publication writes its own rows, so this job runs once,
 * from start to end; after an error it goes on where it stopped. A plain day
 * counts from midnight in the time zone of the site, so a new time zone starts
 * it again. So does a site owner who changes the `referenceCard` of a type:
 *   npx convex run lib/publishing/listRowsBackfill:restartListRows
 */
const listMigrations = new Migrations<DataModel, typeof schema>(components.migrations, { internalMutation, schema })

export const fillListRows = listMigrations.define({
  table: "pageLocalePublicationStates",
  batchSize: 5,
  migrateOne: async (ctx, { currentSnapshotId, pageId, locale }) => {
    if (currentSnapshotId) await syncListRows(ctx, pageId, locale)
  },
})

/** The last step, on the one row of settings: pages that visitors opened meanwhile are made again. */
export const refreshPages = listMigrations.define({
  table: "siteSettings",
  migrateOne: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.cms.revalidate.revalidateSettings, {})
  },
})

const steps = () => [internal.lib.publishing.listRowsBackfill.fillListRows, internal.lib.publishing.listRowsBackfill.refreshPages]

export const rebuildListRows = listMigrations.runner(steps())

/** From the first entry again, also while the job runs. */
export const restartListRows = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return null
    for (const { name, state } of await listMigrations.getStatus(ctx, { migrations: steps() }))
      if (state === "inProgress") await listMigrations.cancel(ctx, name)
    await ctx.runMutation(internal.lib.publishing.listRowsBackfill.rebuildListRows, { reset: true })
    return null
  },
})

/**
 * Hourly (convex/crons.ts); one small status read once done. A site from
 * before Published Snapshots waits: its entries get their published versions
 * first, and an early run would end on an empty table.
 */
export const startListRowsIfNeeded = internalMutation({
  args: {},
  returns: v.union(v.literal("waiting"), v.literal("started"), v.literal("done")),
  handler: async (ctx) => {
    if ((await readPublicationAuthority(ctx)) !== "snapshot_active") return "waiting"
    const statuses = await listMigrations.getStatus(ctx, { migrations: steps() })
    if (statuses.every(({ state, isDone }) => state === "success" && isDone)) return "done"
    await listMigrations.runSerially(ctx, steps())
    return "started"
  },
})
