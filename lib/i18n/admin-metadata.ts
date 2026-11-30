import { readBlockMetadata } from "@/lib/blocks/builder"
import { readBlockDefinition } from "@/convex/lib/blocks"
import { blockDefs, type Primitive } from "@/convex/lib/blocks"
import { authorContentType } from "@/convex/lib/contentTypes/author"
import { postContentType } from "@/convex/lib/contentTypes/post"
import { BLOCK_METADATA, type BlockMetadata } from "@/lib/blocks/builder"
import { humanize } from "@/lib/humanize"

import type { MessageKeys, NestedKeyOf } from "next-intl"

type MetadataMessages =
  (typeof import("../../messages/admin/en.json"))["metadata"]
export type AdminMetadataMessageKey = MessageKeys<
  MetadataMessages,
  NestedKeyOf<MetadataMessages>
>
export type AdminMetadataTranslator = (key: AdminMetadataMessageKey) => string
const bundledCopy: Partial<
  Record<
    string,
    {
      label: string
      description: string
      labelKey: AdminMetadataMessageKey
      descriptionKey: AdminMetadataMessageKey
    }
  >
> = {
  "contact-form": {
    labelKey: "blocks.contact-form.label",
    descriptionKey: "blocks.contact-form.description",
    label: "Contact Form",
    description: "Contact details and a form for visitor messages.",
  },
  "cta-band": {
    labelKey: "blocks.cta-band.label",
    descriptionKey: "blocks.cta-band.description",
    label: "CTA Band",
    description:
      "A full-width branded call-to-action band with a heading, optional body copy, and up to two CTA buttons.",
  },
  "faq-simple": {
    labelKey: "blocks.faq-simple.label",
    descriptionKey: "blocks.faq-simple.description",
    label: "FAQ Simple",
    description: "Section heading with an expandable accordion of FAQ items.",
  },
  "features-icon-grid": {
    labelKey: "blocks.features-icon-grid.label",
    descriptionKey: "blocks.features-icon-grid.description",
    label: "Features Icon Grid",
    description:
      "Responsive grid of feature cards with optional icon, title, and description under a section heading.",
  },
  "hero-agency": {
    labelKey: "blocks.hero-agency.label",
    descriptionKey: "blocks.hero-agency.description",
    label: "Hero Agency",
    description:
      "High-impact agency hero with eyebrow text and split footer layout.",
  },
  "hero-with-image": {
    labelKey: "blocks.hero-with-image.label",
    descriptionKey: "blocks.hero-with-image.description",
    label: "Hero with Image",
    description:
      "Split hero with eyebrow announcement, headline, description, CTAs, and a side image.",
  },
  "rich-text-body": {
    labelKey: "blocks.rich-text-body.label",
    descriptionKey: "blocks.rich-text-body.description",
    label: "Rich Text Body",
    description:
      "A plain full-width rich-text content block for article bodies, long-form prose, or imported documents.",
  },
}

/**
 * Translate shipped English copy that is still unchanged, whatever the origin
 * (the starter marks bundled blocks "user"); owner-written copy stays intact.
 */
export function adminBlockMetadata(
  type: string,
  t: AdminMetadataTranslator,
  metadata: BlockMetadata | undefined = readBlockMetadata(
    type as keyof typeof BLOCK_METADATA
  )
): BlockMetadata | undefined {
  const expected = bundledCopy[type]
  if (!metadata || !expected) return metadata
  const sameLabel = metadata.label === expected.label
  const sameDescription = metadata.description === expected.description
  if (!sameLabel && !sameDescription) return metadata
  return {
    ...metadata,
    label: sameLabel ? t(expected.labelKey) : metadata.label,
    description: sameDescription
      ? t(expected.descriptionKey)
      : metadata.description,
  }
}
const groupKeys: Partial<Record<string, AdminMetadataMessageKey>> = {
  heroes: "groups.heroes",
  features: "groups.features",
  "body-copy": "groups.body-copy",
  cta: "groups.cta",
  faq: "groups.faq",
  forms: "groups.forms",
  misc: "groups.misc",
}
export function adminBlockGroupLabel(
  id: string,
  fallback: string,
  t: AdminMetadataTranslator
): string {
  const key = groupKeys[id]
  return key ? t(key) : fallback
}
const ownedFields = new WeakSet<object>()
function register(def: Primitive) {
  ownedFields.add(def)
  if (def.kind === "group")
    Object.values(def.config.fields as Record<string, Primitive>).forEach(
      register
    )
  if (def.kind === "list") register(def.config.item as Primitive)
}
for (const type of Object.keys(bundledCopy)) {
  const def = readBlockDefinition(type as keyof typeof blockDefs)
  if (def) {
    register(def.primary)
    if (def.items !== undefined) register(def.items)
  }
}
for (const descriptor of [authorContentType, postContentType]) {
  Object.values(descriptor.sharedFields).forEach(register)
  Object.values(descriptor.localizedFields).forEach(register)
}
const fieldKeys: Partial<Record<string, AdminMetadataMessageKey>> = {
  heading: "fields.heading",
  title: "fields.title",
  body: "fields.body",
  eyebrow: "fields.eyebrow",
  description: "fields.description",
  eyebrowLinkLabel: "fields.eyebrowLinkLabel",
  eyebrowLink: "fields.eyebrowLink",
  image: "fields.image",
  question: "fields.question",
  answer: "fields.answer",
  icon: "fields.icon",
  label: "fields.label",
  link: "fields.link",
  name: "fields.name",
  socials: "fields.socials",
  platform: "fields.platform",
  url: "fields.url",
  roleTitle: "fields.roleTitle",
  category: "fields.category",
  featured: "fields.featured",
  promoteToFront: "fields.promoteToFront",
  items: "fields.items",
  privacyNote: "fields.privacyNote",
  value: "fields.value",
  successTitle: "fields.successTitle",
  successDescription: "fields.successDescription",
  formTitle: "fields.formTitle",
  formDescription: "fields.formDescription",
  nameLabel: "fields.nameLabel",
  namePlaceholder: "fields.namePlaceholder",
  nameError: "fields.nameError",
  emailLabel: "fields.emailLabel",
  emailPlaceholder: "fields.emailPlaceholder",
  emailError: "fields.emailError",
  messageLabel: "fields.messageLabel",
  messagePlaceholder: "fields.messagePlaceholder",
  messageError: "fields.messageError",
  formError: "fields.formError",
  unavailableError: "fields.unavailableError",
  throttledError: "fields.throttledError",
  networkError: "fields.networkError",
  submitLabel: "fields.submitLabel",
  submittingLabel: "fields.submittingLabel",
}
const hints: Partial<Record<string, AdminMetadataMessageKey>> = {
  "Full name": "hints.fullName",
  "How does your pricing work?": "hints.faqQuestion",
  Features: "hints.featuresEyebrow",
  "MONTRÉAL, QC — DIGITAL AGENCY": "hints.agencyEyebrow",
  "We're hiring!": "hints.hiringEyebrow",
  "Join our remote team": "hints.hiringLink",
}
/** Object identity distinguishes bundled primitives from owner-created fields. */
export function adminFieldMetadata(
  def: Primitive,
  name: string,
  t: AdminMetadataTranslator
): { label: string; def: Primitive } {
  if (!ownedFields.has(def)) return { label: humanize(name), def }
  const labelKey = fieldKeys[name]
  const label = labelKey ? t(labelKey) : humanize(name)
  const placeholder = def.config.placeholder
  const hint = typeof placeholder === "string" ? hints[placeholder] : undefined
  return {
    label,
    def: hint
      ? { ...def, config: { ...def.config, placeholder: t(hint) } }
      : def,
  }
}
/** Known bundled provider copy is separate from owner registrations and brands. */
export function adminEmailProvider<
  T extends { id: string; label: string; description: string },
>(entry: T, t: AdminMetadataTranslator): T {
  if (
    entry.id === "smtp" &&
    entry.description === "Send email through your own mail server with SMTP."
  )
    return { ...entry, description: t("email.smtpDescription") }
  if (
    entry.id === "resend" &&
    entry.description === "Transactional email delivery through Resend."
  )
    return { ...entry, description: t("email.resendDescription") }
  // The shipped unregistered entry is shown as "More providers".
  if (
    entry.id === "custom" &&
    entry.label === "Custom provider" &&
    entry.description ===
      "Register a reviewed provider implementation in this application build."
  )
    return {
      ...entry,
      label: t("email.moreLabel"),
      description: t("email.moreDescription"),
    }
  return entry
}
