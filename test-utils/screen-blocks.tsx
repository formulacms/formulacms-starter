import type { ReactNode } from "react"
import { v } from "convex/values"
import { Layers, Mail, FileText } from "lucide-react"
import { button } from "@/convex/lib/blocks/fields"
import { group, image, link, list, richText, text } from "@/convex/lib/blocks/primitives"
import type * as BlockRegistry from "@/convex/lib/blocks"
import type { Block } from "@/convex/lib/blocks"
import type { BlockDescriptorStructure } from "@/convex/lib/blocks/identity"
import type * as BlockBuilder from "@/lib/blocks/builder"
import type { BlockMetadata } from "@/lib/blocks/builder"
import type { BlockRenderContext } from "@/lib/blocks/links"
import { withFixtureBlocks } from "./fixture-blocks"

/**
 * The blocks of the screen tests (editor, preview, simulator). They are test
 * blocks of their own, so these tests keep running after a site owner deletes
 * any block of the site. Three kinds of content are enough: a title with
 * words, a picture and buttons; a title over a long text; a form.
 *
 * Each constant holds its own type name. Its TypeScript type is that of the
 * block with the same field names, so the type check of this repository also
 * covers the test's reads and writes.
 */
type TypeWithField<Field extends string, B = Block> = B extends { type: infer Type; primary: infer Fields }
  ? Field extends keyof Fields ? Type : never
  : never
export const bannerType = "screen-banner" as unknown as TypeWithField<"eyebrow">
export const articleType = "screen-article" as unknown as TypeWithField<"body">
export const formType = "screen-form" as unknown as TypeWithField<"submitLabel">

const doc = (type: "heading" | "paragraph", words: string, level?: number) =>
  JSON.stringify({
    type: "doc",
    content: [{ type, ...(level ? { attrs: { level } } : {}), content: [{ type: "text", text: words }] }],
  })
const title = (words: string, level = 2) => doc("heading", words, level)
const prose = (words: string) => doc("paragraph", words)

const bannerPrimary = group({
  eyebrow: text({ placeholder: "New this week" }).optional(),
  eyebrowLinkLabel: text({ ownerOnly: true, shownWith: ["eyebrow", "eyebrowLink"] }).optional(),
  eyebrowLink: link({ pairsWith: "eyebrowLinkLabel" }),
  heading: richText({ contract: "title", heading: { role: "blockTitle", level: 1 } }),
  description: richText({ contract: "inline" }),
  image: image(),
})
const bannerItems = list(button, { max: 2 })
const action = (id: string, label: string, variant: "primary" | "outline") => ({
  id,
  label,
  link: { type: "external" as const, url: `https://example.com/${id}` },
  variant,
  withIcon: false,
  enabled: true,
})
export const screenBannerDef = {
  type: "screen-banner",
  labels: {
    en: { label: "Banner", description: "Test-only banner." },
    fr: { label: "Bandeau", description: "Bandeau de test." },
  },
  fieldLabels: {
    "primary.eyebrow": { en: "Eyebrow", fr: "Surtitre" },
    "primary.eyebrowLinkLabel": { en: "Eyebrow Link Label", fr: "Libellé du lien de surtitre" },
    "primary.eyebrowLink": { en: "Eyebrow Link", fr: "Lien du surtitre" },
    "primary.heading": { en: "Heading", fr: "Titre de section" },
    "primary.description": { en: "Description", fr: "Description" },
    "primary.image": { en: "Image", fr: "Image" },
    items: { en: "Items", fr: "Éléments" },
    "items[].label": { en: "Label", fr: "Libellé" },
    "items[].link": { en: "Link", fr: "Lien" },
    "items[].icon": { en: "Icon", fr: "Icône" },
  },
  primary: bannerPrimary,
  items: bannerItems,
  validator: v.object({
    id: v.string(),
    type: v.literal("screen-banner"),
    enabled: v.boolean(),
    primary: bannerPrimary.validator,
    items: bannerItems.validator,
  }),
  preview: {
    primary: {
      eyebrow: "What's new",
      eyebrowLinkLabel: "Read the story",
      eyebrowLink: { type: "external", url: "https://example.com/story" },
      heading: title("A test page opens here", 1),
      description: prose("One line of test words under the title."),
      image: { url: "https://files.test/banner.webp", width: 1200, height: 800, alt: "A test picture" },
    },
    items: [action("tour", "Tour", "outline"), action("join", "Join", "primary")],
  },
  localizedSample: {
    fr: {
      "primary.eyebrow": "Nouveautés",
      "primary.eyebrowLinkLabel": "Lire l’article",
      "primary.heading": title("Une page de test commence ici", 1),
      "primary.description": prose("Une ligne de test sous le titre."),
      "items[0].label": "Visite",
      "items[1].label": "Rejoindre",
    },
  },
  aiHint: { purpose: "Test-only banner.", fields: "[heading]\nTitle.\n[/heading]\n\n[description]\nOne line.\n[/description]" },
} satisfies BlockDescriptorStructure

const articlePrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" } }).optional(),
  body: richText({ profile: "full" }),
})
export const screenArticleDef = {
  type: "screen-article",
  labels: {
    en: { label: "Article", description: "Test-only article." },
    fr: { label: "Article", description: "Article de test." },
  },
  fieldLabels: {
    "primary.heading": { en: "Section title", fr: "Titre de section" },
    "primary.body": { en: "Body", fr: "Texte" },
  },
  primary: articlePrimary,
  validator: v.object({
    id: v.string(),
    type: v.literal("screen-article"),
    enabled: v.boolean(),
    primary: articlePrimary.validator,
  }),
  preview: { primary: { heading: title("A test article"), body: prose("A long text of a test starts with this line.") } },
  localizedSample: {
    fr: {
      "primary.heading": title("Un article de test"),
      "primary.body": prose("Un long texte de test commence par cette ligne."),
    },
  },
  aiHint: { purpose: "Test-only article.", fields: "[heading]\nTitle.\n[/heading]\n\n[body]\nText.\n[/body]" },
} satisfies BlockDescriptorStructure

const formPrimary = group({
  heading: richText({ contract: "title", heading: { role: "blockTitle" } }),
  submitLabel: text({ ownerOnly: true, placeholder: "Send it" }).optional(),
  thankYouMessage: text({ placeholder: "It arrived." }).optional(),
})
export const screenFormDef = {
  type: "screen-form",
  requiresModule: "form",
  labels: {
    en: { label: "Form", description: "Test-only form." },
    fr: { label: "Formulaire", description: "Formulaire de test." },
  },
  fieldLabels: {
    "primary.heading": { en: "Heading", fr: "Titre de section" },
    "primary.submitLabel": { en: "Send button label", fr: "Libellé du bouton d'envoi" },
    "primary.thankYouMessage": { en: "Thank-you message", fr: "Message de remerciement" },
  },
  primary: formPrimary,
  validator: v.object({
    id: v.string(),
    type: v.literal("screen-form"),
    enabled: v.boolean(),
    primary: formPrimary.validator,
  }),
  coverage: [{ path: "primary.thankYouMessage", status: "unsupported", reason: "Shown only after a message was sent" }],
  localizedSample: { en: { heading: title("Write to the test") }, fr: { heading: title("Écrivez au test"), submitLabel: "Envoyer", thankYouMessage: "Bien reçu." } },
  aiHint: { purpose: "Test-only form.", fields: "[heading]\nTitle.\n[/heading]" },
} satisfies BlockDescriptorStructure

const definitions: Readonly<Record<string, BlockDescriptorStructure>> = {
  "screen-banner": screenBannerDef,
  "screen-article": screenArticleDef,
  "screen-form": screenFormDef,
}

/** For `vi.mock("@/convex/lib/blocks", …)`: the site's blocks and the three above. */
export function withScreenBlocks<T extends typeof BlockRegistry>(actual: T): T {
  return withFixtureBlocks(actual, { definitions })
}

/** For `vi.mock("@/lib/blocks/builder", …)`: their names and icons in the editor. */
export function withScreenMetadata<T extends typeof BlockBuilder>(actual: T): T {
  const entry = (def: BlockDescriptorStructure, icon: BlockMetadata["icon"], group: BlockMetadata["group"]) => ({
    ...def.labels!.en, icon, group, origin: "user" as const,
  })
  Object.assign(actual.BLOCK_METADATA, {
    "screen-banner": entry(screenBannerDef, Layers, "heroes"),
    "screen-article": entry(screenArticleDef, FileText, "body-copy"),
    "screen-form": entry(screenFormDef, Mail, "forms"),
  })
  return actual
}

/** For `vi.mock("@/components/blocks/block-registry", …)`: plain renderers with the real kit and the real form. */
export async function withScreenRenderers<T extends { BLOCK_COMPONENTS: object }>(actual: T): Promise<T> {
  const { bindBlockFields, Buttons, KitImage, RichText, Text } = await import("@/components/block-kit")
  const { contactFormPresentation } = await import("@/lib/forms/contact-presentation")
  const { ContactFormClient } = await import("@/lib/forms/contact-form-client")
  const { isOutlineFieldVisible } = await import("@/lib/blocks/page-outline")
  type Renderer = (block: Block, ctx: BlockRenderContext) => ReactNode
  const wrap = (ctx: BlockRenderContext, content: ReactNode) => ctx.previewKitBlock ? ctx.previewKitBlock(content) : content
  /** The title names the region, as in every block that prints one. */
  const region = (block: Block) =>
    isOutlineFieldVisible((block.primary as { heading?: string }).heading) ? `${block.id}-heading` : undefined
  const banner: Renderer = (block, ctx) => {
    const fields = bindBlockFields(screenBannerDef, block as never)
    return wrap(ctx, <section aria-labelledby={region(block)}>
      <Text fields={fields} fieldPath="primary.eyebrow" ctx={ctx} />
      <Text fields={fields} fieldPath="primary.eyebrowLinkLabel" ctx={ctx} />
      <RichText fields={fields} fieldPath="primary.heading" id={`${block.id}-heading`} className="font-public-heading text-title" ctx={ctx} />
      <RichText fields={fields} fieldPath="primary.description" as="p" className="text-lead" ctx={ctx} />
      <Buttons fields={fields} fieldPath="items" ctx={ctx} />
      <KitImage fields={fields} fieldPath="primary.image" ctx={ctx} altFallback="" />
    </section>)
  }
  const article: Renderer = (block, ctx) => {
    const fields = bindBlockFields(screenArticleDef, block as never)
    return wrap(ctx, <section aria-labelledby={region(block)}>
      <RichText fields={fields} fieldPath="primary.heading" id={`${block.id}-heading`} className="text-title" ctx={ctx} />
      <RichText fields={fields} fieldPath="primary.body" ctx={ctx} />
    </section>)
  }
  const form: Renderer = (block, ctx) => {
    const fields = bindBlockFields(screenFormDef, block as never)
    const { copy, slots, thankYouMessage, preview, labelledBy, publicPath, blockKey } =
      contactFormPresentation(block as Parameters<typeof contactFormPresentation>[0], ctx)
    return wrap(ctx, <section>
      <ContactFormClient locale={ctx.locale} copy={copy} slots={slots} thankYouMessage={thankYouMessage}
        preview={preview} labelledBy={labelledBy} publicPath={publicPath} blockKey={blockKey}
        heading={region(block) && <RichText fields={fields} fieldPath="primary.heading" id={`${block.id}-heading`} className="text-title" ctx={ctx} />} />
    </section>)
  }
  Object.assign(actual.BLOCK_COMPONENTS, { "screen-banner": banner, "screen-article": article, "screen-form": form })
  return actual
}
