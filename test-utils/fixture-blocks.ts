import { toCamel } from "../lib/blocks/authoring/naming"
import { storedBlocks } from "@/convex/lib/blocks/keptFields"
import { v, type GenericValidator, type Infer } from "convex/values"
import { group, image, link, list, richText, text } from "@/convex/lib/blocks/primitives"
import { LayoutGrid } from "lucide-react"
import { button } from "@/convex/lib/blocks/fields"
import { inputTexts } from "@/convex/lib/blocks/formInputs"
import { withBlockOccurrencePresentation } from "@/convex/lib/blocks/occurrencePresentation"
import type * as BlockRegistry from "@/convex/lib/blocks"
import type * as BlockBuilder from "@/lib/blocks/builder"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import type { BlockRenderContext } from "@/lib/blocks/links"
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

/** A small hero for simulator tests: a title that starts at H1, inline copy, one image and actions. */
export const FIXTURE_HERO_TYPE = "fixture-hero" as const
const heroPrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle", level: 1 } }),
  eyebrow: text().optional(),
  eyebrowLinkLabel: text().optional(),
  description: richText({ contract: "inline" }),
  image: image(),
})
const heroItems = list(button, { max: 2 })
const heading = (value: string) => JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: value }] }] })
export const fixtureHeroDef = {
  type: FIXTURE_HERO_TYPE,
  primary: heroPrimary,
  items: heroItems,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_HERO_TYPE), enabled: v.boolean(), primary: heroPrimary.validator, items: heroItems.validator }),
  localizedSample: { fr: { "primary.heading": heading("Page exemple"), "primary.description": JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Texte exemple" }] }] }), "items[0].label": "Continuer" } },
  aiHint: { purpose: "A test hero.", fields: "[heading]Heading[/heading]\n\n[description]Copy[/description]" },
} satisfies BlockDescriptorStructure

/** A section of an optional module: with Forms off, no page may offer, take or print it. Its button label
 * belongs to the site owner. Not in the list below: a test registers it by name. */
export const FIXTURE_FORM_TYPE = "fixture-form" as const
const formPrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" }, placeholder: "Write to us" }),
  actionLabel: text({ ownerOnly: true, placeholder: "Go" }).optional(),
  note: text({ placeholder: "We read every message." }).optional(),
})
export const fixtureFormDef = {
  type: FIXTURE_FORM_TYPE,
  requiresModule: "form",
  primary: formPrimary,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_FORM_TYPE), enabled: v.boolean(), primary: formPrimary.validator }),
  aiHint: { purpose: "Test-only section of the Forms module.", fields: "[heading]\nHeading.\n[/heading]\n\n[note]\nOne sentence.\n[/note]" },
} satisfies BlockDescriptorStructure

/** A section with everything that Publish asks the site owner to complete: a text, a label with its own link, an
 * image and buttons. Not in the list below: a test registers it by name. */
export const FIXTURE_OFFER_TYPE = "fixture-offer" as const
const offerPrimary = group({
  text: richText({ contract: "inline" }),
  linkLabel: text({ ownerOnly: true, shownWith: ["link"] }).optional(),
  link: link({ pairsWith: "linkLabel" }),
  image: image(),
})
const offerItems = list(button, { max: 2 })
export const fixtureOfferDef = {
  type: FIXTURE_OFFER_TYPE,
  primary: offerPrimary,
  items: offerItems,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_OFFER_TYPE), enabled: v.boolean(), primary: offerPrimary.validator, items: offerItems.validator }),
  labels: {
    en: { label: "Offer", description: "A text with an image and buttons." },
    fr: { label: "Offre", description: "Un texte avec une image et des boutons." },
  },
  fieldLabels: { "primary.linkLabel": { en: "Link name", fr: "Nom du lien" }, "items[].link": { en: "Link", fr: "Lien" } },
  aiHint: { purpose: "Test-only text with an image and buttons.", fields: "[text]\nOne sentence.\n[/text]" },
} satisfies BlockDescriptorStructure

/** A section that shows the form of the Forms module, as a site owner can create one: its texts have the names that the
 * module reads. Not in any list: a test registers it by name and draws it with `fixtureContactRenderer`. */
export const FIXTURE_CONTACT_TYPE = "fixture-contact" as const
const contactPrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" }, placeholder: "Write to us" }),
  submitLabel: text({ ownerOnly: true, placeholder: "Post it" }).optional(),
  thankYouMessage: text({ placeholder: "We write back soon." }).optional(),
})
export const fixtureContactDef = {
  type: FIXTURE_CONTACT_TYPE,
  requiresModule: "form",
  primary: contactPrimary,
  coverage: [{ path: "primary.thankYouMessage", status: "unsupported" as const, reason: "Shown only after a message is sent." }],
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_CONTACT_TYPE), enabled: v.boolean(), primary: contactPrimary.validator }),
  aiHint: { purpose: "Test-only form section.", fields: "[heading]\nHeading.\n[/heading]" },
} satisfies BlockDescriptorStructure

/** A pasted section with a form of its own, as the code of a site owner has it. Not in any list: a test registers it by name. */
export const FIXTURE_INPUTS_TYPE = "fixture-inputs" as const
export const fixtureInputs = {
  name: { kind: "text", required: true },
  email: { kind: "email", required: true },
  message: { kind: "longText", minLength: 5, maxLength: 40 },
} as const
const inputsPrimary = group({ ...inputTexts(fixtureInputs), sendText: text() })
export const fixtureInputsDef = {
  type: FIXTURE_INPUTS_TYPE,
  requiresModule: "form",
  formId: "form-a1b2c3d4e5f6",
  inputs: fixtureInputs,
  primary: inputsPrimary,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_INPUTS_TYPE), enabled: v.boolean(), primary: inputsPrimary.validator }),
  aiHint: { purpose: "Test-only form with its own inputs.", fields: "[sendText]\nButton text.\n[/sendText]" },
} satisfies BlockDescriptorStructure

/** The same with an input of each other kind. */
export const FIXTURE_KINDS_TYPE = "fixture-kinds" as const
export const fixtureKinds = {
  phone: { kind: "phone" },
  guests: { kind: "number", required: true, whole: true, min: 1, max: 20 },
  day: { kind: "date", earliest: "today" },
  ticket: { kind: "choice", required: true, empty: true, options: ["standard", "vip"] },
  diet: { kind: "choice", options: ["none", "vegan"] },
} as const
const kindsPrimary = group({ ...inputTexts(fixtureKinds), sendText: text() })
export const fixtureKindsDef = {
  type: FIXTURE_KINDS_TYPE,
  requiresModule: "form",
  formId: "form-f6e5d4c3b2a1",
  inputs: fixtureKinds,
  primary: kindsPrimary,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_KINDS_TYPE), enabled: v.boolean(), primary: kindsPrimary.validator }),
  aiHint: { purpose: "Test-only form with a phone, a number, a date and choices.", fields: "[sendText]\nButton text.\n[/sendText]" },
} satisfies BlockDescriptorStructure

/** The same with boxes to tick. */
export const FIXTURE_TICKS_TYPE = "fixture-ticks" as const
export const fixtureTicks = {
  news: { kind: "checkbox" },
  adult: { kind: "checkbox", required: true },
  workshops: { kind: "multipleChoice", required: true, options: ["forms", "exports", "a11y"], most: 2 },
  terms: { kind: "consent", required: true },
} as const
const ticksPrimary = group({ ...inputTexts(fixtureTicks), sendText: text() })
export const fixtureTicksDef = {
  type: FIXTURE_TICKS_TYPE,
  requiresModule: "form",
  formId: "form-1a2b3c4d5e6f",
  inputs: fixtureTicks,
  primary: ticksPrimary,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_TICKS_TYPE), enabled: v.boolean(), primary: ticksPrimary.validator }),
  aiHint: { purpose: "Test-only form with tick boxes, a multiple choice and a consent.", fields: "[sendText]\nButton text.\n[/sendText]" },
} satisfies BlockDescriptorStructure
/** A sentence with a link, as it is stored. */
export const sentenceOf = (text: string, link = "", href = "https://example.test/terms") => JSON.stringify({ type: "doc", content: [{ type: "paragraph",
  content: [{ type: "text", text }, ...(link ? [{ type: "text", text: link, marks: [{ type: "link", attrs: { href, target: null, rel: null, class: null, title: null } }] }] : [])] }] })

/** A section of long text with its own headings, lists and links. Not in the list below: a test registers it by name. */
export const FIXTURE_PROSE_TYPE = "fixture-prose" as const
const prosePrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" } }).optional(),
  body: richText({ profile: "full" }),
})
export const fixtureProseDef = {
  type: FIXTURE_PROSE_TYPE,
  primary: prosePrimary,
  validator: v.object({ id: v.string(), type: v.literal(FIXTURE_PROSE_TYPE), enabled: v.boolean(), primary: prosePrimary.validator }),
  aiHint: { purpose: "Test-only long text.", fields: "[heading]\nHeading.\n[/heading]\n\n[body]\nText.\n[/body]" },
} satisfies BlockDescriptorStructure

/** A section that is only a heading. Not in the list below: a test registers it by name. */
const headingPrimary = group({ heading: richText({ contract: "title", heading: { role: "blockTitle" } }) })
export const fixtureHeadingDef = {
  type: "fixture-heading" as const,
  primary: headingPrimary,
  validator: v.object({ id: v.string(), type: v.literal("fixture-heading"), enabled: v.boolean(), primary: headingPrimary.validator }),
  aiHint: { purpose: "Test-only heading.", fields: "[heading]\nSection heading.\n[/heading]" },
} satisfies BlockDescriptorStructure

/** Every test-only descriptor, keyed by type like `blockDefs`. */
export const FIXTURE_BLOCK_DEFS: Readonly<Record<string, BlockDescriptorStructure>> = {
  [FIXTURE_CARDS_TYPE]: fixtureCardsDef,
  [FIXTURE_BUTTONS_TYPE]: fixtureButtonsDef,
  [FIXTURE_HERO_TYPE]: fixtureHeroDef,
}

/** The list above plus the sections that a test registers by name. */
export const ALL_FIXTURE_BLOCK_DEFS: Readonly<Record<string, BlockDescriptorStructure>> = {
  ...FIXTURE_BLOCK_DEFS,
  [FIXTURE_FORM_TYPE]: fixtureFormDef,
  [FIXTURE_OFFER_TYPE]: fixtureOfferDef,
  [FIXTURE_PROSE_TYPE]: fixtureProseDef,
  [fixtureHeadingDef.type]: fixtureHeadingDef,
}

type Stored<T> = T & { presentationIdV1?: string }
export type FixtureCardsBlock = Stored<Infer<typeof fixtureCardsDef.validator>>
export type FixtureHeroBlock = Stored<Infer<typeof fixtureHeroDef.validator>>
export type FixtureFormBlock = Stored<Infer<typeof fixtureFormDef.validator>>
export type FixtureOfferBlock = Stored<Infer<typeof fixtureOfferDef.validator>>
export type FixtureProseBlock = Stored<Infer<typeof fixtureProseDef.validator>>

/**
 * The fixture type for registry-typed helpers (`createSampleBlock`,
 * `assembleBlock`). Their parameter types list only the shipped blocks; at
 * runtime the mocked registry knows the fixture.
 */
export const fixtureCardsType =
  FIXTURE_CARDS_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureButtonsType =
  FIXTURE_BUTTONS_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureHeroType =
  FIXTURE_HERO_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureFormType =
  FIXTURE_FORM_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureOfferType =
  FIXTURE_OFFER_TYPE as unknown as BlockRegistry.InstalledBlockType
export const fixtureProseType =
  FIXTURE_PROSE_TYPE as unknown as BlockRegistry.InstalledBlockType

/** The renderer of `fixture-contact`. It imports on call: the registry mock loads this file while it builds the registry. */
export async function fixtureContactRenderer() {
  const { createElement } = await import("react")
  const { bindBlockFields, RichText } = await import("@/components/block-kit")
  const { contactFormPresentation } = await import("@/lib/forms/contact-presentation")
  const { ContactFormClient } = await import("@/lib/forms/contact-form-client")
  return (block: Infer<typeof fixtureContactDef.validator>, ctx: BlockRenderContext) => {
    const { copy, slots, thankYouMessage, preview, labelledBy, publicPath, blockKey } = contactFormPresentation(block, ctx)
    const heading = RichText({ fields: bindBlockFields(fixtureContactDef, block), fieldPath: "primary.heading", id: `${block.id}-heading`, ctx })
    return createElement("section", null, createElement(ContactFormClient,
      { locale: ctx.locale, copy, slots, thankYouMessage, preview, labelledBy, publicPath, blockKey, heading }))
  }
}

/** Narrow a registry result to the fixture shape (fails on any other type). */
export function asFixtureCards(value: unknown): FixtureCardsBlock {
  if ((value as { type?: unknown } | null)?.type !== FIXTURE_CARDS_TYPE)
    throw new Error("Expected a fixture-cards block")
  return value as FixtureCardsBlock
}

function asFixture<T>(value: unknown, type: string): T {
  if ((value as { type?: unknown } | null)?.type !== type) throw new Error(`Expected a ${type} block`)
  return value as T
}
export const asFixtureHero = (value: unknown) => asFixture<FixtureHeroBlock>(value, FIXTURE_HERO_TYPE)
export const asFixtureForm = (value: unknown) => asFixture<FixtureFormBlock>(value, FIXTURE_FORM_TYPE)
export const asFixtureOffer = (value: unknown) => asFixture<FixtureOfferBlock>(value, FIXTURE_OFFER_TYPE)
export const asFixtureProse = (value: unknown) => asFixture<FixtureProseBlock>(value, FIXTURE_PROSE_TYPE)

/** A fixture block where a registry-typed consumer wants a shipped Block. */
export function fixtureAsBlock(
  value: { id: string; type: string; enabled: boolean; primary: object; items?: readonly unknown[]; presentationIdV1?: string }
): BlockRegistry.Block {
  return value as unknown as BlockRegistry.Block
}

/** Outline display metadata (the hand-written table lists shipped blocks only). */
export const fixtureCardsOutline: BlockOutlineDescriptor = {
  blockTitle: "primary.heading",
  fields: {
    "primary.heading": { level: 2 },
    "primary.intro": { kind: "body", profile: "basic" },
    "items.title": { level: 3, parent: "primary.heading" },
    "items.body": { kind: "body", profile: "basic" },
  },
}

/** The names that the admin shows for `fixture-offer`, as `lib/blocks/builder` holds them for an installed block:
 * `vi.mock("@/lib/blocks/builder", async (importOriginal) => (await import("@/test-utils/fixture-blocks")).withFixtureNames(await importOriginal()))` */
export function withFixtureNames<T extends typeof BlockBuilder>(actual: T): T {
  const icon = LayoutGrid
  return {
    ...actual,
    readBlockMetadata: (type: string) => type === FIXTURE_OFFER_TYPE
      ? { ...fixtureOfferDef.labels.en, icon, group: "misc", origin: "system" as const }
      : actual.readBlockMetadata(type),
  }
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
  options: { installed?: boolean; hero?: boolean; definitions?: Readonly<Record<string, BlockDescriptorStructure>> } = {}
): T {
  const installed = options.installed ?? true
  const definitions = options.definitions ?? FIXTURE_BLOCK_DEFS
  const fixtureTypes = Object.keys(definitions).filter(
    (type) => type !== FIXTURE_HERO_TYPE || options.hero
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
    storedBlockValidator: storedBlocks(Object.keys(blockDefs)) as typeof actual.storedBlockValidator,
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
