import type { Id } from "@/convex/_generated/dataModel"
import { contentTypeDefs, type ContentType } from "@/convex/lib/contentTypes"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { walkFieldMap } from "@/convex/lib/blocks/walk"

/** The tags in the own fields of an entry; `bags` hold its fields, saved or still on screen. */
export function collectTagIds(type: string, bags: (object | undefined)[]): Id<"cmsTags">[] {
  const def = contentTypeDefs[type as ContentType]
  if (!def) return []
  const fields: Record<string, Primitive> = { ...def.sharedFields, ...def.localizedFields }
  const ids = new Set<Id<"cmsTags">>()
  for (const bag of bags) walkFieldMap(fields, bag as Record<string, unknown> | undefined, ({ def, value }) => {
    if (def.kind === "tags" && Array.isArray(value)) for (const id of value as Id<"cmsTags">[]) ids.add(id)
  })
  return [...ids]
}
