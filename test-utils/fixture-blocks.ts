import { toCamel } from "../lib/blocks/authoring/naming"
import { v, type GenericValidator, type Infer } from "convex/values"
import { group, image, list, richText, text } from "@/convex/lib/blocks/primitives"
import { button } from "@/convex/lib/blocks/fields"
import { withBlockOccurrencePresentation } from "@/convex/lib/blocks/occurrencePresentation"
import type * as BlockRegistry from "@/convex/lib/blocks"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import type { BlockOutlineDescriptor } from "@/lib/blocks/page-outline"

/**
 * Test-only block that proves shared block machinery without shipping a block:
 * an optional basic intro under the block title, and list items whose basic
 * body sits under the item title. It is never registered in production code
 * and never listed in a manifest. Item fields keep the key order, configs and
 * placeholders of the retired features example so frozen item outputs hold.
 *
 * Only `primitives`, `fields` and `occurrencePresentation` are imported at
 * runtime: the registry mock below loads this file while it builds the
 * registry, so importing the registry here would re-enter the mock.
 */
export const FIXTURE_CARDS_TYPE = "fixture-cards" as const

const primary = group({
  heading: richText({
    contract: "title",
    heading: { role: "blockTitle" },
    placeholder: "Designed to scale",
  }),
  intro: richText({
    contract: "basic",
    headingFloor: { parent: "primary.heading" },
    placeholder: "Spend less time configuring and more time creating.",
  }).optional(),
})

const items = list(
  group({
    icon: text({ placeholder: "Zap", translatable: false }).optional(),
    title: richText({
      contract: "title",
      heading: { role: "itemTitle", parent: "primary.heading" },
      placeholder: "Blazing Fast Performance",
    }),
    body: richText({
      contract: "basic",
      headingFloor: { parent: "items.title" },
      placeholder:
        "Optimized for speed with minimal loading times and instant interactions.",
    }),
  }),
  { max: 6 }
)

export const fixtureCardsDef = {
  type: FIXTURE_CARDS_TYPE,
  primary,
  items,
  validator: v.object({
    id: v.string(),
    type: v.literal(FIXTURE_CARDS_TYPE),
    enabled: v.boolean(),
    primary: primary.validator,
    items: items.validator,
  }),
  aiHint: {
    purpose: "Test-only cards under a heading.",
    fields: [
      "[heading]\nSection heading.\n[/heading]",
      "[intro]\nOne sentence. Omit the tag entirely if not needed.\n[/intro]",
      "[items]\n- icon: Zap | title: Fast | body: Quick start.\n[/items]",
    ].join("\n\n"),
  },
} satisfies BlockDescriptorStructure

/** A heading over a button list without curated preview content. */
export const FIXTURE_BUTTONS_TYPE = "fixture-buttons" as const
const buttonsPrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" } }),
  note: text(),
  second: text(),
  image: image(),
})
const buttons = list(button, { max: 2 })
export const fixtureButtonsDef = {
  type: FIXTURE_BUTTONS_TYPE,
  primary: buttonsPrimary,
  items: buttons,
  validator: v.object({
    id: v.string(),
    type: v.literal(FIXTURE_BUTTONS_TYPE),
    enabled: v.boolean(),
    primary: buttonsPrimary.validator,
    items: buttons.validator,
  }),
  aiHint: {
    purpose: "Test-only buttons under a heading.",
    fields: "[heading]\nSection heading.\n[/heading]",
  },
} satisfies BlockDescriptorStructure

/** A small opener for simulator tests: inline copy, one image and actions. */
export const FIXTURE_OPENER_TYPE = "fixture-opener" as const
const openerPrimary = group({
  eyebrow: text().optional(),
  eyebrowLinkLabel: text().optional(),
  description: richText({ contract: "inline" }),
  image: image(),
})
const openerItems = list(button, { max: 2 })
const heading = (value: string) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: value }] }] })
export const fixtureOpenerDef = {
  type: FIXTURE_OPENER_TYPE,
  opensPage: true,
  primary: openerPrimary,
  items: openerItems,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_OPENER_TYPE), enabled: v.boolean(), primary: openerPrimary.validator, items: openerItems.validator }),
  preview: { pageHeading: { en: heading("Fixture page"), fr: heading("Page exemple") } },
  localizedSample: { fr: { "primary.description": JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Texte exemple" }] }] }), "items[0].label": "Continuer" } },
  aiHint: { purpose: "A test opener.", fields: "[description]Copy[/description]" },
} satisfies BlockDescriptorStructure

/** Every test-only descriptor, keyed by type like `blockDefs`. */
export const FIXTURE_BLOCK_DEFS: Readonly<Record<string, BlockDescriptorStructure>> = {
  [FIXTURE_CARDS_TYPE]: fixtureCardsDef,
  [FIXTURE_BUTTONS_TYPE]: fixtureButtonsDef,
  [FIXTURE_OPENER_TYPE]: fixtureOpenerDef,
}

export type FixtureCardsBlock = Infer<typeof fixtureCardsDef.validator> & {
  presentationIdV1?: string
}

/**
 * The fixture type for registry-typed helpers (`createSampleBlock`,
 * `assembleBlock`). Their parameter types list only the shipped blocks; at
 * runtime the mocked registry knows the fixture.
 */
export const fixtureCardsType =
  FIXTURE_CARDS_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureButtonsType =
  FIXTURE_BUTTONS_TYPE as unknown as BlockRegistry.InstalledBlockType

/** Narrow a registry result to the fixture shape (fails on any other type). */
export function asFixtureCards(value: unknown): FixtureCardsBlock {
  if ((value as { type?: unknown } | null)?.type !== FIXTURE_CARDS_TYPE)
    throw new Error("Expected a fixture-cards block")
  return value as FixtureCardsBlock
}

/** A fixture block where a registry-typed consumer wants a shipped Block. */
export function fixtureAsBlock(value: FixtureCardsBlock): BlockRegistry.Block {
  return value as unknown as BlockRegistry.Block
}

/** Outline display metadata (the hand-written table lists shipped blocks only). */
export const fixtureCardsOutline: BlockOutlineDescriptor = {
  opensPage: false,
  blockTitle: "primary.heading",
  fields: {
    "primary.heading": {},
    "primary.intro": { parent: "primary.heading", kind: "body", profile: "basic" },
    "items.title": { parent: "primary.heading" },
    "items.body": { parent: "items.title", kind: "body", profile: "basic" },
  },
}

type Registry = typeof BlockRegistry
type UnionWithMembers = { members: readonly GenericValidator[] }

/**
 * Registry module factory for `vi.mock("@/convex/lib/blocks", ...)`. It adds
 * the fixtures to every registry read: definitions, the type lists, both
 * validator unions and the default-block builder. `installed: false`
 * registers them as readable but not authorable.
 *
 * ```ts
 * vi.mock("@/convex/lib/blocks", async (importOriginal) => {
 *   const { withFixtureBlocks } = await import("@/test-utils/fixture-blocks")
 *   return withFixtureBlocks(await importOriginal())
 * })
 * ```
 */
export function withFixtureBlocks<T extends Registry>(
  actual: T,
  options: { installed?: boolean; opener?: boolean; definitions?: Readonly<Record<string, BlockDescriptorStructure>> } = {}
): T {
  const installed = options.installed ?? true
  const definitions = options.definitions ?? FIXTURE_BLOCK_DEFS
  const fixtureTypes = Object.keys(definitions).filter(
    (type) => type !== FIXTURE_OPENER_TYPE || options.opener
  )
  const fixtures = Object.fromEntries(fixtureTypes.map((type) => [type, definitions[type]!]))
  const occurrences = Object.values(fixtures).map((def) =>
    withBlockOccurrencePresentation(
      def.validator as typeof fixtureCardsDef.validator
    )
  )
  const extend = <U>(union: U): U =>
    v.union(
      ...(union as unknown as UnionWithMembers).members,
      ...occurrences
    ) as unknown as U
  // The reads go through the returned objects, so a test that swaps a
  // definition on `blockDefs` still reaches every registry consumer.
  const blockDefs = { ...actual.blockDefs, ...fixtures }
  const installedBlockDefs = installed
    ? { ...actual.installedBlockDefs, ...fixtures }
    : { ...actual.installedBlockDefs }
  const registered: Readonly<Partial<Record<string, BlockDescriptorStructure>>> =
    blockDefs
  const authorable: Readonly<Partial<Record<string, BlockDescriptorStructure>>> =
    installedBlockDefs
  const registeredTypes = [...actual.REGISTERED_BLOCK_TYPES, ...fixtureTypes]
  const installedTypes = installed
    ? [...actual.INSTALLED_BLOCK_TYPES, ...fixtureTypes]
    : actual.INSTALLED_BLOCK_TYPES
  return {
    ...actual,
    blockDefs,
    installedBlockDefs,
    blockValidator: extend(actual.blockValidator),
    installedBlockValidator: installed
      ? extend(actual.installedBlockValidator)
      : actual.installedBlockValidator,
    readBlockDefinition: (type: string) => registered[type],
    readInstalledBlockDefinition: (type: string) => authorable[type],
    // Same steps as the production builder, over the mocked definitions.
    createDefaultBlock: (type: string) => {
      const def = authorable[type]
      if (!def) throw new Error(`Block type is not installed: ${type}`)
      return {
        id: crypto.randomUUID(),
        type,
        enabled: true,
        primary: structuredClone(def.primary.default),
        ...(def.items ? { items: structuredClone(def.items.default) } : {}),
      }
    },
    BLOCK_SOURCE_PATHS: {
      ...actual.BLOCK_SOURCE_PATHS,
      ...Object.fromEntries(fixtureTypes.map((type) => [type, {
        descriptor: `convex/lib/blocks/${toCamel(type)}.ts`,
        renderer: `components/blocks/${type}.tsx`,
      }])),
    },
    REGISTERED_BLOCK_TYPES: registeredTypes,
    INSTALLED_BLOCK_TYPES: installedTypes,
    BLOCK_TYPES: installedTypes,
    activeBlockTypes: (archived: readonly string[]) =>
      installedTypes.filter((type) => !archived.includes(type)),
  }
}
