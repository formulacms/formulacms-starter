import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { rootFile } from "./paths"
import { toCamel } from "./naming"
import type { BlockManifestEntry } from "./registration"
import { readBlockDefinition } from "@/convex/lib/blocks"

import { type Primitive, type BlockType } from "@/convex/lib/blocks"
import { readManifestSync } from "./registration"
import { blockModulePaths, readListSource } from "../../site/list-source"
import {
  primitiveToSpec,
  type FieldSpec,
  type GroupSpec,
  type BlockSpec,
} from "./scaffold"

/** Read a block's picker metadata from the registration manifest (ADR-0021),
 *  the single source of truth for label/description/icon/group. The icon is
 *  already a lucide export *name*, so no reverse-lookup from the component is
 *  needed. */
function metaFor(type: BlockType): {
  label: string
  description: string
  icon: string
  group: string
} {
  const entry = readManifestSync().find((m) => m.type === type)
  if (!entry) {
    throw new Error(`Block "${type}" has no manifest entry.`)
  }
  return entry
}

function policyPreservingSpec(field: Primitive, forAdmission: boolean): FieldSpec {
  let spec = primitiveToSpec(field)
  if (forAdmission && field.kind === "group" && spec.kind === "ref") {
    spec = { kind: "group", fields: {}, ...(spec.optional ? { optional: true } : {}) }
  }
  const raw = field as unknown as Record<string, unknown>
  const rawConfig = field.config as Record<string, unknown>
  if (forAdmission && Object.hasOwn(raw, "as")) Reflect.set(spec, "as", raw.as)
  if (forAdmission && Object.hasOwn(rawConfig, "as")) {
    const config = (spec as unknown as { config?: Record<string, unknown> }).config ?? {}
    config.as = rawConfig.as
    Reflect.set(spec, "config", config)
  }
  if (spec.kind === "group" && field.kind === "group") {
    const children = rawConfig.fields as Record<string, Primitive>
    for (const [name, child] of Object.entries(children)) spec.fields[name] = policyPreservingSpec(child, forAdmission)
  } else if (spec.kind === "list" && field.kind === "list") {
    spec.item = policyPreservingSpec(rawConfig.item as Primitive, forAdmission)
  }
  return spec
}

/** Preserve policy-relevant fields when checking an existing descriptor. */
export function primitiveToAdmissionSpec(field: Primitive): FieldSpec {
  return policyPreservingSpec(field, true)
}

function groupSpecFor(type: string, field: Primitive, forAdmission: boolean): GroupSpec {
  const spec = policyPreservingSpec(field, forAdmission)
  if (spec.kind !== "group") {
    throw new Error(`Block "${type}" primary field is not a group.`)
  }
  return spec
}

export function blockTypeToSpec(type: BlockType, forAdmission = false): BlockSpec {
  return blockDefinitionToSpec(type, readBlockDefinition(type), metaFor(type), forAdmission)
}

export function blockDefinitionToSpec(
  type: string,
  def: NonNullable<ReturnType<typeof readBlockDefinition>>,
  meta: { label: string; description: string; icon: string; group: string },
  forAdmission = false
): BlockSpec {
  let items: BlockSpec["items"]

  if (def.items !== undefined) {
    const item = def.items.config.item as Primitive
    const min = def.items.config.min
    const max = def.items.config.max
    items = {
      item: policyPreservingSpec(item, forAdmission),
      ...(typeof min === "number" ? { min } : {}),
      ...(typeof max === "number" ? { max } : {}),
      ...(def.items.validator.isOptional === "optional" && { optional: true }),
    }
    if (forAdmission) {
      const raw = def.items as unknown as Record<string, unknown>
      const config = def.items.config as Record<string, unknown>
      if (Object.hasOwn(raw, "as")) Reflect.set(items, "as", raw.as)
      if (Object.hasOwn(config, "as")) Reflect.set(items, "config", { as: config.as })
    }
  }

  return {
    type,
    label: meta.label,
    description: meta.description,
    icon: meta.icon,
    group: meta.group,
    primary: groupSpecFor(type, def.primary, forAdmission),
    ...(items ? { items } : {}),
    aiHint: {
      purpose: def.aiHint.purpose,
      // Descriptors store hint lines as one string. Round-tripping splits on the
      // writer's separator, so a hand-authored blank line becomes a new entry.
      fields: def.aiHint.fields.split("\n\n"),
    },
    // Round-trip legacy metadata without granting permission to omit content.
    ...(Array.isArray(Reflect.get(def, "emptyLookApproved")) ? { emptyLookApproved: structuredClone(Reflect.get(def, "emptyLookApproved")) as string[] } : {}),
    // Definition facts travel verbatim (a copy of the JSON-safe values).
    ...(def.labels ? { labels: structuredClone(def.labels) } : {}),
    ...(def.fieldLabels ? { fieldLabels: structuredClone(def.fieldLabels) } : {}),
    ...(def.markdownImport
      ? { markdownImport: structuredClone(def.markdownImport) }
      : {}),
    ...(def.formId ? { formId: def.formId } : {}),
    ...(def.inputs ? { inputs: structuredClone(def.inputs) } : {}),
    ...(def.coverage ? { coverage: structuredClone([...def.coverage]) } : {}),
    ...(def.localizedSample
      ? { localizedSample: structuredClone(def.localizedSample) as BlockSpec["localizedSample"] }
      : {}),
  }
}

/** Load a descriptor from the selected root with a fresh module namespace. */
export async function loadCurrentBlockDefinition(
  root: string,
  entry: BlockManifestEntry
): Promise<NonNullable<ReturnType<typeof readBlockDefinition>>> {
  const camel = toCamel(entry.type)
  const descriptor = rootFile(root, blockModulePaths(entry.type, readListSource(root)).descriptor)
  const { register } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ "tsx/esm/api")
  const loader = register({ namespace: randomUUID(), tsconfig: rootFile(root, "tsconfig.json") })
  try {
    const loaded = await loader.import(
      pathToFileURL(descriptor).href,
      pathToFileURL(join(root, "scripts/author-blocks.ts")).href
    ) as Record<string, unknown>
    const definition = loaded[`${camel}Def`] as NonNullable<ReturnType<typeof readBlockDefinition>> | undefined
    if (!definition || definition.type !== entry.type) {
      throw new Error(`Block "${entry.type}" has no matching descriptor.`)
    }
    return definition
  } finally {
    await loader.unregister()
  }
}

export async function blockTypeToCurrentAdmissionSpec(root: string, entry: BlockManifestEntry): Promise<BlockSpec> {
  const definition = await loadCurrentBlockDefinition(root, entry)
  return blockDefinitionToSpec(entry.type, definition, entry, true)
}

export async function blockTypeToCurrentSpecs(
  root: string,
  entry: BlockManifestEntry
): Promise<{ spec: BlockSpec; admissionSpec: BlockSpec; preview: BlockSpec["preview"] }> {
  const definition = await loadCurrentBlockDefinition(root, entry)
  return {
    spec: blockDefinitionToSpec(entry.type, definition, entry),
    admissionSpec: blockDefinitionToSpec(entry.type, definition, entry, true),
    preview: definition.preview,
  }
}
