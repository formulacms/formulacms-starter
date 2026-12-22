import { readBlockMetadata } from "@/lib/blocks/builder"
import { readBlockDefinition, type Primitive } from "@/convex/lib/blocks"
import type { BlockMetadata } from "@/lib/blocks/builder"
import { humanize } from "@/lib/humanize"

import type { MessageKeys, NestedKeyOf } from "next-intl"

type MetadataMessages =
  (typeof import("../../messages/admin/en.json"))["metadata"]
export type AdminMetadataMessageKey = MessageKeys<
  MetadataMessages,
  NestedKeyOf<MetadataMessages>
>
export type AdminMetadataTranslator = (
  key: AdminMetadataMessageKey,
  values?: Record<string, string | number>
) => string

/** The admin language for a next-intl locale (`useLocale()` / `getLocale()`). */
function adminLanguage(adminLocale: string): "en" | "fr" {
  return adminLocale === "fr" ? "fr" : "en"
}

/**
 * The definition's `labels` translate a block's name and description while the
 * manifest still holds the definition's English copy, whatever the origin (an
 * owner's copy of a shipped block included); owner-written copy stays intact.
 */
export function adminBlockMetadata(
  type: string,
  adminLocale: string,
  metadata: BlockMetadata | undefined = readBlockMetadata(type)
): BlockMetadata | undefined {
  const labels = readBlockDefinition(type)?.labels
  if (!metadata || !labels) return metadata
  const sameLabel = metadata.label === labels.en.label
  const sameDescription = metadata.description === labels.en.description
  if (!sameLabel && !sameDescription) return metadata
  const shown = labels[adminLanguage(adminLocale)]
  return {
    ...metadata,
    label: sameLabel ? shown.label : metadata.label,
    description: sameDescription ? shown.description : metadata.description,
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
/** A block field's place: its block type and its path, in the definition
 * syntax (`items[].label`) or as an editor address (`items.0.label`). */
export type BlockFieldAddress = { blockType: string; path: string }

/** The definition `fieldLabels` entry of a block field. Labels belong to the
 * block and the path, never to the field object: blocks share field objects
 * such as `button`, each with its own labels. */
function blockFieldLabel(field: BlockFieldAddress | undefined) {
  if (!field) return undefined
  const path = field.path.replace(/\.(\d+)(?=\.|$)/g, "[]").replace(/\[\d+\]/g, "[]")
  return readBlockDefinition(field.blockType)?.fieldLabels?.[path]
}
/** A block field's declared label in the admin language, or undefined when
 * its block declares none (the caller keeps its own default copy). */
export function adminBlockFieldLabel(
  field: BlockFieldAddress,
  adminLocale: string
): string | undefined {
  return blockFieldLabel(field)?.[adminLanguage(adminLocale)]
}
const hints: Partial<Record<string, AdminMetadataMessageKey>> = {
  "We're hiring!": "hints.hiringEyebrow",
  "Join our remote team": "hints.hiringLink",
}
/** A block field takes its label from its block's definition (`field`);
 * any other field shows its humanized name. */
export function adminFieldMetadata(
  def: Primitive,
  name: string,
  t: AdminMetadataTranslator,
  adminLocale: string,
  field?: BlockFieldAddress,
  contentLocale?: string
): { label: string; def: Primitive } {
  const blockLabel = blockFieldLabel(field)
  if (!blockLabel) return { label: humanize(name), def }
  const label = blockLabel[adminLanguage(adminLocale)]
  const placeholder = def.config.placeholder
  const hint = typeof placeholder === "string" ? hints[placeholder] : undefined
  return {
    label,
    def: hint
      ? { ...def, config: { ...def.config, placeholder: contentLocale
        ? ({ "hints.hiringEyebrow": { en: "We're hiring!", fr: "Nous recrutons !" }, "hints.hiringLink": { en: "Join our remote team", fr: "Rejoignez notre équipe à distance" } }[hint as "hints.hiringEyebrow" | "hints.hiringLink"]?.[contentLocale === "fr" ? "fr" : "en"] ?? placeholder)
        : t(hint) } }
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
