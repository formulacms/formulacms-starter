import { resolveFieldContract } from "../../../convex/lib/richtext/contracts"
import { diffBlockSpecs, type SpecFieldChange } from "./spec-diff"
import type { FieldSpec, BlockSpec } from "./scaffold"

export type BlockUpdateBlockerCode =
  | "removed-field"
  | "kind-change"
  | "optional-addition"
  | "required-to-optional"
  | "required-addition"
  | "optional-to-required"
  | "removed-select-option"
  | "narrowed-rich-text-profile"

export type BlockUpdateBlocker = {
  code: BlockUpdateBlockerCode
  path: string
  summary: string
  operationMessage: string
}

export type BlockUpdateSafety = {
  changes: SpecFieldChange[]
  compatibleChanges: SpecFieldChange[]
  blockers: BlockUpdateBlocker[]
}

type FlatField = {
  kind: string
  optional: boolean
  profile?: "title" | "inline" | "basic" | "full"
  options?: string[]
}

const PROFILE_ORDER = {
  title: -1,
  inline: 0,
  basic: 1,
  full: 2,
} as const

function flattenFieldSpec(
  field: FieldSpec,
  path: string,
  out: Map<string, FlatField>
): void {
  const row: FlatField = {
    kind: field.kind,
    optional: field.optional === true,
  }
  if (field.kind === "richText") {
    row.profile = resolveFieldContract(field.config).contract
  }
  if (field.kind === "select") row.options = field.config.options
  out.set(path, row)

  if (field.kind === "group") {
    for (const [key, child] of Object.entries(field.fields)) {
      flattenFieldSpec(child, `${path}.${key}`, out)
    }
  }
  if (field.kind === "list") {
    flattenFieldSpec(field.item, `${path}[]`, out)
  }
}

function flattenBlockSpec(spec: BlockSpec): Map<string, FlatField> {
  const fields = new Map<string, FlatField>()
  for (const [key, field] of Object.entries(spec.primary.fields)) {
    flattenFieldSpec(field, `primary.${key}`, fields)
  }
  if (spec.items) {
    flattenFieldSpec(spec.items.item, "item", fields)
  }
  return fields
}

function toDiffPath(path: string): string {
  const rooted =
    path === "item" || path.startsWith("item.") ? `items.${path}` : path
  return rooted.replaceAll("[]", ".item")
}

export function getBlockUpdateBlockersForPath(
  blockers: BlockUpdateBlocker[],
  changePath: string
): BlockUpdateBlocker[] {
  return blockers.filter((blocker) => {
    const blockerPath = toDiffPath(blocker.path)
    return (
      blockerPath === changePath ||
      blockerPath.startsWith(`${changePath}.`) ||
      changePath.startsWith(`${blockerPath}.`)
    )
  })
}

/**
 * Compare two Block models against the compatibility rules that apply when at
 * least one saved, staged or retained publication instance exists. This is explanatory on the
 * client; updateBlockType remains the enforcing boundary.
 */
export function analyzeBlockUpdate(
  prev: BlockSpec,
  next: BlockSpec
): BlockUpdateSafety {
  const before = flattenBlockSpec(prev)
  const after = flattenBlockSpec(next)
  const addedPaths = [...after.keys()].filter((path) => !before.has(path))
  const blockers: BlockUpdateBlocker[] = []

  for (const path of before.keys()) {
    if (!after.has(path)) {
      blockers.push({
        code: "removed-field",
        path,
        summary: `Removed field “${path}”.`,
        operationMessage: `cannot remove field "${path}" while the block is in use`,
      })
    }
  }

  for (const [path, prevField] of before) {
    const nextField = after.get(path)
    if (!nextField) continue

    if (prevField.kind !== nextField.kind) {
      blockers.push({
        code: "kind-change",
        path,
        summary: `Changed “${path}” from ${prevField.kind} to ${nextField.kind}.`,
        operationMessage: `cannot change field "${path}" from ${prevField.kind} to ${nextField.kind} while the block is in use`,
      })
      continue
    }

    if (!prevField.optional && nextField.optional) {
      blockers.push({
        code: "required-to-optional",
        path,
        summary: `Made required field “${path}” optional.`,
        operationMessage: `cannot make required field "${path}" optional`,
      })
    }

    if (prevField.optional && !nextField.optional) {
      blockers.push({
        code: "optional-to-required",
        path,
        summary: `Made optional field “${path}” required.`,
        operationMessage: `cannot make optional field "${path}" required`,
      })
    }

    if (prevField.kind === "select") {
      const nextOptions = new Set(nextField.options ?? [])
      for (const option of prevField.options ?? []) {
        if (!nextOptions.has(option)) {
          blockers.push({
            code: "removed-select-option",
            path,
            summary: `Removed choice “${option}” from “${path}”.`,
            operationMessage: `cannot remove select option "${option}" from "${path}"`,
          })
        }
      }
    }

    if (
      prevField.kind === "richText" &&
      prevField.profile &&
      nextField.profile &&
      PROFILE_ORDER[nextField.profile] < PROFILE_ORDER[prevField.profile]
    ) {
      blockers.push({
        code: "narrowed-rich-text-profile",
        path,
        summary: `Narrowed formatted text “${path}” from ${prevField.profile} to ${nextField.profile}.`,
        operationMessage: `cannot narrow richText profile for "${path}" from ${prevField.profile} to ${nextField.profile}`,
      })
    }
  }

  for (const path of addedPaths) {
    blockers.push({
      code: after.get(path)?.optional ? "optional-addition" : "required-addition",
      path,
      summary: `Added field “${path}”.`,
      operationMessage: `cannot add field "${path}" after the block has been used`,
    })
  }

  const changes = diffBlockSpecs(prev, next)
  const compatibleChanges = changes.filter(
    (change) =>
      getBlockUpdateBlockersForPath(blockers, change.path).length === 0
  )

  return { changes, compatibleChanges, blockers }
}
