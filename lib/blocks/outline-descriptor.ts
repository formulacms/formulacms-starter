import type { Primitive } from "@/convex/lib/blocks"
import { transitionForField } from "@/convex/lib/richtext/transitions"
import {
  resolveFieldContract,
  type RichTextContractConfig,
} from "@/convex/lib/richtext/contracts"
import type { RichTextProfile } from "@/convex/lib/richtext/profiles"

export type OutlineField = {
  parent?: string
  /** The start level of a title field. */
  level?: number
  kind?: "text" | "body"
  profile?: RichTextProfile
}
export type BlockOutlineDescriptor = {
  blockTitle?: string
  repeatedPaths?: string[]
  fields: Record<string, OutlineField>
}

/** The parts of a block definition the outline reads. */
export type OutlineDefinition = {
  type?: string
  primary?: Primitive
  items?: Primitive
}

/**
 * Outline entries come from the field primitives, so an owner's copy outlines
 * like the shipped block: title fields with their start level and heading
 * parent, and bodies that can hold headings (with their profile).
 * The first unrepeated `blockTitle` title names the block region.
 */
export function deriveOutlineDescriptor(
  definition: OutlineDefinition | undefined
): BlockOutlineDescriptor | undefined {
  if (!definition) return undefined
  const blockType = definition.type
  const fields: Record<string, OutlineField> = {}
  const repeatedPaths: string[] = []
  let blockTitle: string | undefined
  function walk(field: Primitive | undefined, path: string, repeated: boolean) {
    const config = field?.config as Record<string, unknown> | undefined
    if (!field || !config) return
    if (field.kind === "group") {
      for (const [name, child] of Object.entries(
        config.fields as Record<string, Primitive>
      ))
        walk(child, `${path}.${name}`, repeated)
    } else if (field.kind === "list") {
      if (path !== "items") repeatedPaths.push(path)
      walk(config.item as Primitive, path, true)
    } else if (field.kind === "richText") {
      const contract = resolveFieldContract(config as RichTextContractConfig)
      if (contract.contract === "title") {
        const literal =
          blockType && transitionForField({ blockType, fieldPath: path })
        fields[path] = {
          level: contract.headingDefaultLevel,
          ...(contract.parent ? { parent: contract.parent } : {}),
          ...(literal ? { kind: "text" as const } : {}),
        }
        if (
          !repeated &&
          !contract.parent &&
          !blockTitle &&
          contract.headingRole === "blockTitle"
        )
          blockTitle = path
      } else if (contract.profile !== "inline")
        fields[path] = { kind: "body", profile: contract.profile }
    }
  }
  walk(definition.primary, "primary", false)
  walk(definition.items, "items", true)
  return {
    ...(blockTitle ? { blockTitle } : {}),
    ...(repeatedPaths.length ? { repeatedPaths } : {}),
    fields,
  }
}

function parts(path: string) {
  return path.replace(/\[(\d+)\]/g, ".$1").split(".")
}

export function validateOutlineDescriptor(descriptor: BlockOutlineDescriptor): string[] {
  return validateOutlineIssues(descriptor).map((issue) => issue.message)
}

export function validateOutlineIssues(descriptor: BlockOutlineDescriptor): {
  cause: "outline-parent" | "outline-item" | "outline-cycle"
  message: string
}[] {
  const errors: ReturnType<typeof validateOutlineIssues> = []
  for (const [path, field] of Object.entries(descriptor.fields)) {
    const seen = new Set([path])
    let cursor = path
    let parent = field.parent
    while (parent) {
      if (
        !descriptor.fields[parent] ||
        descriptor.fields[parent].kind === "body"
      ) {
        errors.push({ cause: "outline-parent", message: `${path}: invalid heading parent ${parent}` })
        break
      }
      const parentParts = parts(parent)
      const repeatedAt = parentParts.lastIndexOf("items")
      const scope = parentParts.slice(0, repeatedAt + 1).join(".")
      const repeatedScopes = [
        ...(repeatedAt >= 0 ? [scope] : []),
        ...(descriptor.repeatedPaths ?? []).filter((list) => parent === list || parent!.startsWith(`${list}.`)),
      ]
      if (repeatedScopes.some((list) => !cursor.startsWith(`${list}.`))) {
        errors.push({ cause: "outline-item", message: `${path}: parent outside repeated item` })
        break
      }
      if (seen.has(parent)) {
        errors.push({ cause: "outline-cycle", message: `${path}: heading parent cycle` })
        break
      }
      seen.add(parent)
      cursor = parent
      parent = descriptor.fields[parent].parent
    }
  }
  return errors
}
