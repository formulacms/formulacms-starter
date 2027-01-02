import { humanizeFieldPath } from "@/lib/humanize"
import { isPlaceholderImage, isPrimitiveValueEmpty, isRemovedValue, type Primitive } from "../blocks/primitives"
import { isOptionalField } from "../blocks/requiredFields"
import type { PrePublishChecklistItem } from "./checklist"

export type EntryFieldScope = "shared" | { locale: string }

export function formatDescriptorField(
  fieldKey: string,
  leafPath: string,
  scope: "shared" | { locale: string }
): string {
  const absolute =
    leafPath.length > 0
      ? leafPath.startsWith("[")
        ? `${fieldKey}${leafPath}`
        : leafPath
      : fieldKey
  return scope === "shared" ? absolute : `content.${scope.locale}.${absolute}`
}

/**
 * The one check of a required field of a content type, for Publish and for the
 * unsaved words in the editor. A required image that still holds the grey box
 * warns, never blocks (owner 2026-11-30); a missing image is a missing field.
 */
export function missingFieldItem(
  leaf: { def: Primitive; fieldKey: string; path: string; value: unknown },
  { scope, severity, typeLabel, contentType }: {
    scope: EntryFieldScope
    severity: "blocker" | "warning"
    typeLabel: string
    contentType: string
  }
): PrePublishChecklistItem | undefined {
  if (isOptionalField(leaf.def) || !isPrimitiveValueEmpty(leaf.def, leaf.value) || isRemovedValue(leaf.def, leaf.value)) return
  const fieldName = leaf.path || leaf.fieldKey
  const owner = `${scope === "shared" ? "" : `${scope.locale.toUpperCase()} `}${typeLabel}`
  const label = humanizeFieldPath(fieldName)
  const placeholder = leaf.def.kind === "image" && typeof leaf.value === "object" && leaf.value !== null &&
    isPlaceholderImage(leaf.value)
  return {
    code: placeholder ? "placeholder_image" : "missing_required_field",
    severity: placeholder ? "warning" : severity,
    message: placeholder
      ? `${owner} still shows the grey placeholder image in ${label}.`
      : `${owner} is missing required ${label}.`,
    params: { contentType, fieldName },
    field: formatDescriptorField(leaf.fieldKey, leaf.path, scope),
    locales: scope === "shared" ? undefined : [scope.locale],
  }
}
