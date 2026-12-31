import { useResilientQuery } from "@/components/admin/use-resilient-query"
import { api } from "@/convex/_generated/api"
import type { Primitive } from "@/convex/lib/blocks/primitives"

/** The fields of a block for the page editor. A photo field that the Block editor just added waits until Convex has it:
 * Convex leaves an unknown field out of a page, so a photo chosen before that would be lost. Only the present answer
 * that Convex has the block without the field hides one; without an answer, and on a live site, all fields stay. */
export function useSavedFields(type: string, primary: Primitive): Primitive {
  const { status, data } = useResilientQuery(
    api.cms.blocks.getBlockAuthoringState, process.env.NODE_ENV === "development" ? {} : "skip")
  const theirs = status === "success" && data?.contracts
    ? (JSON.parse(data.contracts) as Record<string, { primary?: { config?: { fields?: object } } } | undefined>)[type]?.primary?.config?.fields
    : undefined
  if (!theirs) return primary
  const fields = Object.entries(primary.config.fields as Record<string, Primitive>)
    .filter(([name, field]) => field.kind !== "image" || Object.hasOwn(theirs, name))
  return { ...primary, config: { ...primary.config, fields: Object.fromEntries(fields) } }
}
