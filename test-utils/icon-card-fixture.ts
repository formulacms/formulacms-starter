import { v } from "convex/values"
import { group, icon, list, text } from "@/convex/lib/blocks/primitives"
import type { BlockDescriptorStructure, BlockStructure } from "@/convex/lib/blocks/identity"

/**
 * A test-only block with the two icon shapes a descriptor can declare: one
 * required `icon()` and one `icon().optional()`. No shipped block has an icon
 * field yet, so tests register this type through a mocked registry.
 */
export const ICON_CARD_TYPE = "icon-card-fixture"

const primary = group({
  title: text(),
  badge: icon(),
  decoration: icon().optional(),
})

const items = list(group({ label: text(), glyph: icon().optional() }))

export const ICON_CARD_DEF = {
  type: ICON_CARD_TYPE,
  primary,
  items,
  validator: v.object({
    id: v.string(),
    type: v.literal(ICON_CARD_TYPE),
    enabled: v.boolean(),
    primary: primary.validator,
    items: v.optional(items.validator),
  }),
  aiHint: { purpose: "Test-only icon card", fields: "badge and decoration" },
} satisfies BlockDescriptorStructure

export function iconCardBlock(
  primary: Record<string, unknown>,
  id = "card-1",
  items?: unknown[]
): BlockStructure {
  return {
    id,
    type: ICON_CARD_TYPE,
    enabled: true,
    primary,
    ...(items === undefined ? {} : { items }),
  }
}
