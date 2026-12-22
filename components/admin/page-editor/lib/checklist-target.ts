"use client"

import { useLocale, useTranslations } from "next-intl"
import { convexToJson, jsonToConvex } from "convex/values"
import type { Block } from "@/convex/lib/blocks"
import { readBlock } from "@/convex/lib/blocks/identity"
import { parseFieldPath } from "./field-path"
import { valueAtPageField } from "./page-inline-draft"
import {
  repeatedItemIdentity,
  repeatedTargetMatches,
  type RepeatedItemTarget,
} from "./repeated-item-identity"
import { adminContentTypeSingularMessageKey } from "@/lib/admin/content-types"
import { CHECKLIST_FIELD_MESSAGE_KEYS, translateChecklistItem } from "./checklist"
import { resolveChecklistTarget } from "./checklist-target-label"
import type { PrePublishChecklistItem } from "./types"

export { resolveChecklistTarget, type ChecklistTarget } from "./checklist-target-label"

export function useChecklistTarget() {
  const metadata = useTranslations("metadata")
  const adminLocale = useLocale()
  const t = useTranslations("editor.prePublish.items")
  const tContentType = useTranslations("sidebar.contentType")
  const tField = useTranslations("inventory.contentTypes.fieldLabels")
  return (item: PrePublishChecklistItem, fallbackLocale = "en", fallbackLabel = t("field")) => {
    const target = resolveChecklistTarget(item, metadata, adminLocale, fallbackLocale, fallbackLabel)
    const reason = translateChecklistItem(item, t, {
      block: () => target.fieldLabel,
      blockType: (type) => resolveChecklistTarget(
        { code: "", severity: "blocker", message: "", params: { blockType: type } },
        metadata, adminLocale, fallbackLocale, t("blockType")
      ).label,
      contentType: (type) => {
        const key = adminContentTypeSingularMessageKey(type)
        return key ? tContentType(key) : type
      },
      field: (field) => {
        const root = field.match(/^[^.\[]+/)?.[0]
        return root && Object.hasOwn(CHECKLIST_FIELD_MESSAGE_KEYS, root)
          ? tField(CHECKLIST_FIELD_MESSAGE_KEYS[root as keyof typeof CHECKLIST_FIELD_MESSAGE_KEYS]) + field.slice(root.length)
          : field
      },
    })
    return { ...target, reason }
  }
}

type SavedChecklistField = {
  blockId: string
  blockType: string
  fieldPath: string
  repeated: RepeatedItemTarget | undefined
  durable: boolean
}

function uniqueChecklistBlock(blocks: readonly Block[], id: string) {
  const matches = blocks.filter((block) => readBlock(block).id === id)
  return matches.length === 1 ? matches[0] : undefined
}

export function checklistBlocksKey(blocks: Block[]) {
  return JSON.stringify(convexToJson(blocks))
}

function checklistBlock(blocks: readonly Block[], id: string) {
  const block = uniqueChecklistBlock(blocks, id)
  // Match the persisted property order before applying full-row fingerprints.
  return block ? jsonToConvex(convexToJson(block)) as Block : undefined
}

function repeatedRows(target: RepeatedItemTarget) {
  return [...(target.ancestors ?? []), {
    listPath: target.listPath ?? "items",
    itemIndex: target.itemIndex,
    itemFingerprint: target.itemFingerprint,
  }]
}

function rowId(value: unknown) {
  const id = valueAtPageField(value, ["itemId"])
  return typeof id === "string" && id.length > 0 ? id : undefined
}

function uniqueRepeatedRows(block: Block, binding: RepeatedItemTarget) {
  return repeatedRows(binding).every(({ listPath, itemIndex, itemFingerprint }) => {
    const list = valueAtPageField(block, parseFieldPath(listPath))
    if (!Array.isArray(list) || !list[itemIndex]) return false
    const id = rowId(list[itemIndex])
    return list.filter((row: unknown) => id
      ? rowId(row) === id
      : JSON.stringify(row) === itemFingerprint
    ).length === 1
  })
}

/** Capture only the saved occurrence. Epoch zero represents the saved locale. */
export function captureSavedChecklistField(
  blocks: readonly Block[],
  target: { blockId: string; fieldPath: string },
  blockType: string | undefined,
): SavedChecklistField | null {
  const block = checklistBlock(blocks, target.blockId)
  if (!block || !blockType || readBlock(block).type !== blockType) return null
  const repeated = repeatedItemIdentity(block, target.fieldPath, 0)
  if (repeated === null || (repeated && !uniqueRepeatedRows(block, repeated))) return null
  if (valueAtPageField(block, parseFieldPath(target.fieldPath)) === undefined) return null
  const durable = !!repeated && repeatedRows(repeated).every(({ listPath, itemIndex }) =>
    rowId(valueAtPageField(block, [...parseFieldPath(listPath), String(itemIndex)]))
  )
  return { ...target, blockType, repeated, durable }
}

export function savedChecklistFieldMatches(
  binding: SavedChecklistField,
  blocks: readonly Block[],
  savedStructureInvalidated: boolean,
) {
  const block = checklistBlock(blocks, binding.blockId)
  if (!block || readBlock(block).type !== binding.blockType) return false
  if (!binding.repeated) {
    return repeatedItemIdentity(block, binding.fieldPath, 0) === undefined &&
      valueAtPageField(block, parseFieldPath(binding.fieldPath)) !== undefined
  }
  const liveEpoch = !binding.durable && savedStructureInvalidated ? 1 : 0
  return repeatedTargetMatches(block, binding.repeated, liveEpoch, { fieldPath: binding.fieldPath }) &&
    uniqueRepeatedRows(block, binding.repeated)
}
