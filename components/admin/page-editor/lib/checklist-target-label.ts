import { readBlockDefinition, type Primitive } from "@/convex/lib/blocks"
import {
  adminBlockMetadata,
  adminFieldMetadata,
  type AdminMetadataTranslator,
} from "@/lib/i18n/admin-metadata"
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
  fallbackLocale: string,
  fallbackLabel: string
): ChecklistTarget {
  const locale = item.locales?.[0] ?? fallbackLocale
  const type = item.params?.blockType
  const definition = type ? readBlockDefinition(type) : undefined
  const blockLabel = type ? adminBlockMetadata(type, metadata)?.label : undefined
  const prefix = type ? `content.${locale}.blocks.${type}.` : ""
  const fieldPath = prefix && item.field?.startsWith(prefix)
    ? parseFieldPath(item.field.slice(prefix.length)).join(".")
    : undefined
  let descriptor: Primitive | undefined
  let name = ""
  if (definition && fieldPath) {
    const [root, ...parts] = parseFieldPath(fieldPath)
    descriptor = root === "primary" ? definition.primary : root === "items" ? definition.items : undefined
    name = root ?? ""
    for (const part of parts) {
      if (!/^\d+$/.test(part)) name = part
      descriptor = descriptor?.kind === "group"
        ? (descriptor.config.fields as Record<string, Primitive>)[part]
        : descriptor?.kind === "list" && /^\d+$/.test(part)
          ? descriptor.config.item as Primitive
          : undefined
    }
  }
  const fieldLabel = blockLabel && descriptor
    ? `${blockLabel} › ${adminFieldMetadata(descriptor, name, metadata).label}`
    : undefined
  return {
    locale,
    ...(item.params?.blockId && fieldPath ? { blockId: item.params.blockId, fieldPath } : {}),
    label: fieldLabel ?? blockLabel ?? fallbackLabel.replace(/[.!?]+$/u, ""),
    ...(fieldLabel ? { fieldLabel } : {}),
  }
}

