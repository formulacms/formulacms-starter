import { blockDefs, type Block } from "@/convex/lib/blocks"
import type {
  BlockCoverageException,
  BlockDescriptorStructure,
} from "@/convex/lib/blocks/identity"
import type { FormInputs } from "@/convex/lib/blocks/formInputs"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import { walkDef } from "@/convex/lib/blocks/walk"

export type CoverageDescriptor = {
  emptyLookApproved?: readonly string[]
  primary: Primitive
  items?: Primitive
  /** The optional module the block needs (definition fact). */
  requiresModule?: string
  /** The inputs of its form, by name. */
  inputs?: FormInputs
  /** The definition's own coverage exceptions; read before `exclusions`. */
  coverage?: readonly BlockCoverageException[]
  preview?: {
    primary?: unknown
    items?: unknown
  }
}
export type FieldCoverage = {
  type: string
  presentation: string
  sourceTarget: string
  path: string
  kind: string
  status: "bound" | "structural" | "unsupported" | "legacy"
  reason: string
}

/** A blocking migration obligation, never an exclusion or a successful gate.
 * Keep this inventory typed even when all declared migrations are satisfied. */
type CoverageMigrationPending = {
  type: Block["type"]
  presentation: string
  sourceTarget: string
  paths: readonly string[]
  status: "migration-pending"
  reason: string
}
export const COVERAGE_MIGRATION_PENDING: readonly CoverageMigrationPending[] =
  []

export type CoverageExclusion = {
  type: string
  path: string
  status: FieldCoverage["status"]
  reason: string
}

/** Each block definition's `coverage` rows (its exact exceptions), never an
 * exemption for all text, custom components, client islands or links. Every
 * registered presentation uses the same descriptor inventory. */
export const COVERAGE_EXCLUSIONS: readonly CoverageExclusion[] = Object.values(
  blockDefs as Readonly<Record<string, BlockDescriptorStructure>>
).flatMap((def) => (def.coverage ?? []).map((row) => ({ type: def.type, ...row })))

/** Refused as a field of a new block; the instruction to AI names them (contracts.ts). */
export const UNSUPPORTED_KIT_KINDS = [
  "date",
  "datetime",
  "geopoint",
  "embed",
  "table",
  "relation",
  "boolean",
  "select",
  "number",
] as const

export function coveragePattern(path: string): string {
  return path.replace(/\[(?:\d+)\]|\.\d+(?=\.|$)/g, "[]")
}

export function isButtonDefinition(def: Primitive): boolean {
  if (def.kind !== "list") return false
  const item = def.config.item as Primitive
  if (item?.kind !== "group") return false
  const fields = item.config.fields as Record<string, Primitive>
  return (
    fields.label?.kind === "text" &&
    fields.link?.kind === "link" &&
    fields.enabled?.kind === "boolean" &&
    fields.variant?.kind === "select" &&
    fields.withIcon?.kind === "boolean" &&
    (fields.id === undefined || fields.id.kind === "text") &&
    fields.icon?.kind === "icon" &&
    fields.iconPlacement?.kind === "select" &&
    JSON.stringify(fields.iconPlacement.config.options) === '["left","right"]' &&
    Object.keys(fields).every((name) =>
      [
        "id",
        "label",
        "link",
        "variant",
        "withIcon",
        "icon",
        "iconPlacement",
        "enabled",
      ].includes(name)
    )
  )
}

/** Default is enforcement. New fields and new types cannot inherit a bundled
 * exception by kind, filename, or the presence of a client component. */
export function fieldCoverageInventory(
  type: string,
  descriptor: CoverageDescriptor,
  context: { presentation: string; sourceTarget: string } = {
    presentation: "*",
    sourceTarget: "*",
  },
  exclusions: readonly CoverageExclusion[] = COVERAGE_EXCLUSIONS
): FieldCoverage[] {
  const output: FieldCoverage[] = []
  const rows: readonly CoverageExclusion[] = [
    ...(descriptor.coverage ?? []).map((row) => ({ type, ...row })),
    ...exclusions,
  ]
  const inspect = (def: Primitive, path: string) =>
    walkDef(
      def,
      ({ def: field, path: at }) => {
        const exception = rows.find(
          (entry) =>
            entry.type === type && (entry.path === "*" || entry.path === at)
        )
        if (field.kind === "list" && isButtonDefinition(field)) {
          const item = field.config.item as Primitive
          walkDef(
            item,
            ({ def: child, path: childPath }) => {
              if (child.kind === "group" || child.kind === "list") return
              output.push({
                type,
                ...context,
                path: childPath,
                kind: child.kind,
                status:
                  exception?.status ??
                  (childPath.endsWith(".label") ? "bound" : "structural"),
                reason:
                  exception?.reason ??
                  (childPath.endsWith(".label")
                    ? "Buttons binds the visible label using its sourceIndex."
                    : "Button identity, destination, variant, enabled state and decorative icon are controls of the bound Buttons row."),
              })
            },
            { path: `${at}[]` }
          )
          return "skip"
        }
        if (field.kind === "group" || field.kind === "list") return
        output.push({
          type,
          ...context,
          path: at,
          kind: field.kind,
          status:
            exception?.status ??
            (["text", "richText", "image", "icon"].includes(field.kind)
              ? "bound"
              : "unsupported"),
          reason:
            exception?.reason ??
            (["text", "richText", "image", "icon"].includes(field.kind)
              ? "Descriptor-bound kit host required."
              : "No kit host for this kind; retain legacy block/form fallback. New visible generated fields are refused."),
        })
      },
      { path }
    )
  inspect(descriptor.primary, "primary")
  if (descriptor.items) inspect(descriptor.items, "items")
  return output
}
