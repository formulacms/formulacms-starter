import { readBlockDefinition } from "./index"
import { fieldAt, isRow, withoutField } from "./keptFields"
import type { Doc } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"

/** One line of `site/removed-fields.json`: the site owner removed this field, and its words go too. */
export type Removal = { id: string; block: string; path: string; date: string }

/** In doubt nothing is deleted: a field that the block has today is not removed. */
export function isAbsent({ block, path }: Removal): boolean {
  const def = readBlockDefinition(block)
  return def !== undefined && !fieldAt(def, path)
}

/** The lines that this backend met. A Save drops what an open tab still sends for them. */
export async function knownRemovals(ctx: QueryCtx | MutationCtx): Promise<Doc<"cmsRemovedFields">[]> {
  return (await ctx.db.query("cmsRemovedFields").take(1000)).filter(isAbsent)
}

/** Only these take stored words out. After its job a line is done: later words of that name are new ones. */
export const openRemovals = (removals: readonly Doc<"cmsRemovedFields">[]) => removals.filter(({ done }) => !done)

/** Stored content without the removed fields of its blocks. The same object when there was nothing to take out. */
export function withoutFields<T>(value: T, removals: readonly Removal[]): T
export function withoutFields(value: unknown, removals: readonly Removal[]): unknown {
  if (Array.isArray(value)) {
    const next = value.map((child) => withoutFields(child, removals))
    return next.some((child, at) => child !== value[at]) ? next : value
  }
  if (!isRow(value)) return value
  if (typeof value.type === "string" && isRow(value.primary))
    return removals.reduce((block, { block: type, path }) => block.type === type ? withoutField(block, path.split(".")) : block, value)
  const next = Object.entries(value).map(([key, child]) => [key, withoutFields(child, removals)] as const)
  return next.some(([key, child]) => child !== value[key]) ? Object.fromEntries(next) : value
}
