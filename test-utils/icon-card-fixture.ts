import { v } from "convex/values"
import { boolean, group, icon, image, link, list, richText, select, text } from "@/convex/lib/blocks/primitives"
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

/** Steps of a pasted section, without the placeholder: as a block made before it. */
export const OLD_STEPS_TYPE = "old-steps-fixture"
/** The same steps in a block made today: an empty icon shows a placeholder. */
export const NEW_STEPS_TYPE = "new-steps-fixture"

function stepsDef(type: string, stepIcon: ReturnType<typeof icon>) {
  const primary = group({
    steps: list(group({
      icon: stepIcon,
      title: richText({ contract: "title", heading: { role: "itemTitle" } }),
      text: text({ multiline: true }),
    }), { min: 1 }),
    photo: image(),
  })
  return {
    type,
    primary,
    validator: v.object({
      id: v.string(),
      type: v.literal(type),
      enabled: v.boolean(),
      primary: primary.validator,
    }),
    aiHint: { purpose: "Test-only steps", fields: "steps and photo" },
  } satisfies BlockDescriptorStructure
}

export const OLD_STEPS_DEF = stepsDef(OLD_STEPS_TYPE, icon())
export const NEW_STEPS_DEF = stepsDef(NEW_STEPS_TYPE, icon({ showsPlaceholder: true }))

const title = (value: string) => JSON.stringify({
  type: "doc",
  content: [{ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: value }] }],
})

/** A steps block with one row for each icon value. */
export function stepsBlock(type: string, icons: unknown[], id = "steps-1"): BlockStructure {
  return {
    id,
    type,
    enabled: true,
    primary: {
      steps: icons.map((value, index) => ({
        icon: value,
        title: title(`STEP ${index + 1}`),
        text: "Vice migas literally kitsch +1 pok pok.",
      })),
      photo: { url: "https://files.test/step.png", alt: "step" },
    },
  }
}

/** A new block that holds its own copy of the button fields, beside an icon of its own. */
export const NEW_BUTTONS_TYPE = "new-buttons-fixture"
const buttonsPrimary = group({
  badge: icon({ showsPlaceholder: true }),
  actions: list(group({
    label: text(),
    link: link({ pairsWith: "label" }),
    variant: select({ options: ["primary", "outline"], default: "primary" }),
    withIcon: boolean({ default: false }),
    icon: icon(),
    iconPlacement: select({ options: ["left", "right"], default: "left" }),
    enabled: boolean({ default: true }),
  })),
})
export const NEW_BUTTONS_DEF = {
  type: NEW_BUTTONS_TYPE,
  primary: buttonsPrimary,
  validator: v.object({
    id: v.string(),
    type: v.literal(NEW_BUTTONS_TYPE),
    enabled: v.boolean(),
    primary: buttonsPrimary.validator,
  }),
  aiHint: { purpose: "Test-only buttons", fields: "badge and actions" },
} satisfies BlockDescriptorStructure

export function buttonsBlock(badge: string, buttonIcon: string): BlockStructure {
  return {
    id: "buttons-1",
    type: NEW_BUTTONS_TYPE,
    enabled: true,
    primary: {
      badge,
      actions: [{
        label: "Call us", link: { type: "external", url: "https://example.org" }, variant: "primary",
        withIcon: true, icon: buttonIcon, iconPlacement: "left", enabled: true,
      }],
    },
  }
}

/** People with links that show only an icon; the pasted section had no name for them (0.5.5, step 4.1). */
export const PROFILES_TYPE = "profiles-fixture"
const profilesPrimary = group({
  people: list(group({ icon1: icon({ showsPlaceholder: true }), link1Label: text(), link1: link({ pairsWith: "link1Label" }) })),
})
export const PROFILES_DEF = {
  type: PROFILES_TYPE,
  primary: profilesPrimary,
  validator: v.object({ id: v.string(), type: v.literal(PROFILES_TYPE), enabled: v.boolean(), primary: profilesPrimary.validator }),
  aiHint: { purpose: "Test-only profiles", fields: "people" },
  coverage: [{ path: "primary.people[].link1", status: "structural", reason: "The label opens it.", unnamed: ["primary.people[0].link1", "primary.people[1].link1"] }],
} satisfies BlockDescriptorStructure

/** One row for each link: its label, and its address. */
export function profilesBlock(...links: [label: string, url?: string][]): BlockStructure {
  return { id: "profiles-1", type: PROFILES_TYPE, enabled: true, primary: {
    people: links.map(([link1Label, url]) => ({ icon1: "Link", link1Label, link1: url ? { type: "external", url } : { type: "none" } })),
  } }
}
