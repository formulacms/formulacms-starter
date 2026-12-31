import { ConvexError } from "convex/values"
import type { Id } from "../../_generated/dataModel"
import type { QueryCtx } from "../../_generated/server"
import { TAGS_MAX, type Primitive } from "../blocks/primitives"
import { walkFieldMap, walkValue } from "../blocks/walk"
import { contentTypeDefs } from "."
import type { PublicPage } from "./publicProjection"

async function withVisibleTags<V extends object>(ctx: QueryCtx, fields: Record<string, Primitive>, values: V): Promise<V> {
  const visible: Record<string, unknown> = {}
  for (const [name, field] of Object.entries(fields)) {
    // Tags can stand in a group or a list of the type.
    const copy: unknown = structuredClone((values as Record<string, unknown>)[name])
    const found: Id<"cmsTags">[][] = []
    walkValue(field, copy, ({ def, value }) => { if (def.kind === "tags" && Array.isArray(value)) found.push(value) })
    if (found.length > 0) visible[name] = copy
    for (const ids of found) {
      const tags = await Promise.all(ids.map((id) => ctx.db.get("cmsTags", id)))
      ids.splice(0, ids.length, ...tags.flatMap((tag) => (tag && !tag.hidden ? [tag._id] : [])))
    }
  }
  return { ...values, ...visible }
}

/** The public page without the ids of hidden tags: a visitor must not see that one exists. */
export async function withoutHiddenTags(ctx: QueryCtx, page: PublicPage, locale: string): Promise<PublicPage> {
  const { sharedFields, localizedFields } = contentTypeDefs[page.pageType]
  const content = await withVisibleTags(ctx, localizedFields, page.content[locale] ?? {})
  return { ...(await withVisibleTags(ctx, sharedFields, page)), content: { ...page.content, [locale]: content } } as PublicPage
}

/** Refuses an entry with too many tags, at each save and at Publish. */
export function assertTagCount(fields: Record<string, Primitive>, values: object): void {
  walkFieldMap(fields, values as Record<string, unknown>, ({ def, value }) => {
    if (def.kind === "tags" && Array.isArray(value) && value.length > TAGS_MAX) throw new ConvexError("ENTRY_TAGS_TOO_MANY")
  })
}
