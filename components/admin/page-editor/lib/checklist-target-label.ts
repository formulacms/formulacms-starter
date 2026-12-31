import { readBlockDefinition, type Primitive } from "@/convex/lib/blocks"
import { button } from "@/convex/lib/blocks/fields"
import {
  adminBlockMetadata,
  adminFieldMetadata,
  type AdminMetadataTranslator,
} from "@/lib/i18n/admin-metadata"
import { humanizeFieldPath } from "@/lib/humanize"
import { isEntryFieldItem } from "./checklist"
import { parseFieldPath } from "./field-path"
import type { PrePublishChecklistItem } from "./types"

export type ChecklistTarget = {
  locale: string
  blockId?: string
  fieldPath?: string
  label: string
  /** "Block › Field", set only when the descriptor resolved the field; never a fallback. */
  fieldLabel?: string
}

/** Resolve the server's type-based address against the same descriptor as the form. */
export function resolveChecklistTarget(
  item: PrePublishChecklistItem,
  metadata: AdminMetadataTranslator,
  /** The admin language (next-intl `useLocale()`), not the content locale. */
  adminLocale: string,
  fallbackLocale: string,
  fallbackLabel: string
): ChecklistTarget {
  const locale = item.locales?.[0] ?? fallbackLocale
  if (item.field && isEntryFieldItem(item)) {
    // The form of the content type names its fields this way.
    const path = parseFieldPath(item.field).join(".")
    return {
      locale,
      fieldPath: item.locales ? path.replace(/^content\./, "localized.") : `shared.${path}`,
      label: humanizeFieldPath(item.params!.fieldName!),
    }
  }
  const type = item.params?.blockType
  const definition = type ? readBlockDefinition(type) : undefined
  const blockLabel = type ? adminBlockMetadata(type, adminLocale)?.label : undefined
  const prefix = type ? `content.${locale}.blocks.${type}.` : ""
  const fieldPath = prefix && item.field?.startsWith(prefix)
    ? parseFieldPath(item.field.slice(prefix.length)).join(".")
    : undefined
  let descriptor: Primitive | undefined
  let name = ""
  // The row number of a field inside a repeated item: two buttons' links get
  // two names ("Button 1 › Link", "Button 2 › Link"), other rows "Label 2".
  let row: number | undefined
  let buttonRow = false
  // A place on the cards of posts has no row: its label names the field, and the way to it stops at the list.
  let listPath: string | undefined
  if (definition && fieldPath) {
    const [root, ...parts] = parseFieldPath(fieldPath)
    descriptor = root === "primary" ? definition.primary : root === "items" ? definition.items : undefined
    name = root ?? ""
    for (const [at, part] of parts.entries()) {
      const index = /^\d+$/.test(part)
      if (!index) name = part
      else if (descriptor?.kind === "list") {
        row = Number(part) + 1
        buttonRow = descriptor.config.item === button
      }
      if (descriptor?.kind === "list" && !index) {
        listPath ??= [root, ...parts.slice(0, at)].join(".")
        descriptor = descriptor.config.item as Primitive
      }
      descriptor = descriptor?.kind === "group"
        ? (descriptor.config.fields as Record<string, Primitive>)[part]
        : descriptor?.kind === "list" && index
          ? descriptor.config.item as Primitive
          : undefined
    }
  }
  const field = blockLabel && descriptor
    ? adminFieldMetadata(descriptor, name, metadata, adminLocale,
      type && fieldPath ? { blockType: type, path: fieldPath } : undefined).label
    : undefined
  const fieldLabel = field === undefined
    ? undefined
    : row === undefined
      ? `${blockLabel} › ${field}`
      : buttonRow
        ? `${blockLabel} › ${metadata("buttonRow", { index: row })} › ${field}`
        : `${blockLabel} › ${metadata("rowField", { field, index: row })}`
  return {
    locale,
    ...(item.params?.blockId && fieldPath ? { blockId: item.params.blockId, fieldPath: listPath ?? fieldPath } : {}),
    label: fieldLabel ?? blockLabel ?? fallbackLabel.replace(/[.!?]+$/u, ""),
    ...(fieldLabel ? { fieldLabel } : {}),
  }
}

