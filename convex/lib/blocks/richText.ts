import { v, type Infer } from "convex/values"
import { group, richText } from "./primitives"
import { buildPMDocForContract } from "../richtext/build"

const primary = group({
  heading: richText({
    contract: "title",
    heading: { role: "blockTitle" },
  }).optional(),
  body: richText({
    profile: "full",
    headingFloor: { parent: "primary.heading" },
  }),
})

const titleDoc = (text: string) =>
  JSON.stringify(buildPMDocForContract(text, { contract: "title" }))
const bodyDoc = (text: string) =>
  JSON.stringify(buildPMDocForContract(text, { contract: "full" }))

const previewPrimary: Infer<typeof primary.validator> = {
  heading: titleDoc("A clear place to start"),
  body: bodyDoc(
    "Good work starts with a clear idea. Give people the context they need, make the important details easy to find and leave room for a fresh perspective."
  ),
}

/**
 * Rich text block — a section heading over a full-profile
 * rich-text body. Used as the default landing block for imported documents
 * (.md, .docx); legacy imports may leave the heading empty and need explicit repair before Publish.
 * Escape-hatch hand-authored: this is a foundational reference block — a plain
 * prose container with no eyebrow or CTA fields.
 */
export const richTextDef = {
  type: "rich-text" as const,
  labels: {
    en: {
      label: "Rich text",
      description: "Write text with headings, lists and links.",
    },
    fr: {
      label: "Texte enrichi",
      description: "Rédigez du texte avec des titres, des listes et des liens.",
    },
  },
  fieldLabels: {
    "primary.heading": { en: "Section title", fr: "Titre de section" },
    "primary.body": { en: "Body", fr: "Texte" },
  },
  markdownImport: { bodyField: "primary.body" },
  primary,
  validator: v.object({
    id: v.string(),
    type: v.literal("rich-text"),
    enabled: v.boolean(),
    primary: primary.validator,
  }),
  preview: { primary: previewPrimary },
  // A block added in the French tab starts with this copy.
  localizedSample: {
    fr: {
      "primary.heading": titleDoc("Un point de départ clair"),
      "primary.body": bodyDoc(
        "Un travail réussi commence par une idée claire. Donnez à chacun le contexte nécessaire, rendez les informations importantes faciles à trouver et gardez une place pour de nouvelles perspectives enrichissantes."
      ),
    },
  },
  aiHint: {
    purpose:
      "A plain full-width rich-text content block with a section title. Use for article bodies, long-form prose, imported documents, or any freeform content section. Supports headings, lists, blockquotes, code blocks, images, and tables.",
    fields: [
      "Return the fields below, each wrapped in matching fenced tags.",
      "[heading]\nShort section title, written as plain words.\n[/heading]",
      "[body]\nThe full rich-text content. Markdown headings (## Heading), bold, italic, bullet lists (- item) and numbered lists (1. item) are supported. Write everything else as plain sentences.\n[/body]",
    ].join("\n\n"),
  },
}

export const richTextBlock = richTextDef.validator
export type RichTextBlock = Infer<typeof richTextBlock>
