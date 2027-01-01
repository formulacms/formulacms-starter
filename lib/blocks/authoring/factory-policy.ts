import { isOptionalInputText, type FormInputs } from "@/convex/lib/blocks/formInputs"
import type { Primitive } from "@/convex/lib/blocks/primitives"
import type { AdmissionCause } from "./admission-feedback"
import { BLOCK_ADMISSION_RULES, type BlockAdmissionRule } from "./registration"
import type { FieldContract } from "@/convex/lib/richtext/contracts"
import {
  normalizeFieldPath,
  resolveFieldContract,
} from "@/convex/lib/richtext/contracts"
import type { FieldSpec, BlockSpec } from "./scaffold"
import type { BlockStructure } from "@/convex/lib/blocks/identity"
import { blockFieldGaps } from "@/convex/lib/blocks/requiredFields"
import { isRichTextEmpty } from "@/convex/lib/richtext/emptiness"
import { resolveBlockSpecPreview, specToPrimitive } from "./scaffold"
import { deriveOutlineDescriptor, validateOutlineIssues } from "@/lib/blocks/outline-descriptor"

export class BlockAdmissionError extends Error {
  constructor(readonly rule: BlockAdmissionRule, message: string, readonly causeCode?: AdmissionCause) {
    super(message)
    this.name = "BlockAdmissionError"
  }
}

type FieldLocation = { path: string; field: FieldSpec }

function normalizedParent(path: string): string {
  return normalizeFieldPath(path.replace(/\[(?:[^\]]*)\]/g, "")).replace(
    /\[\]/g,
    ""
  )
}

function collectFields(
  field: FieldSpec,
  path: string,
  output: FieldLocation[]
): void {
  output.push({ path, field })
  if (field.kind === "group") {
    for (const [name, child] of Object.entries(field.fields)) {
      collectFields(child, `${path}.${name}`, output)
    }
  } else if (field.kind === "list") {
    collectFields(field.item, `${path}[]`, output)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function assertFieldHasNoAs(
  field: unknown,
  path: string,
  format: "admission" | "parser" = "admission"
): void {
  if (!isRecord(field)) return
  const raw = field
  const end = format === "parser" ? "" : "."
  const prefix = format === "parser" ? "Invalid BlockSpec: " : ""
  if (Object.hasOwn(raw, "as")) {
    throw new BlockAdmissionError("heading-as",
      `${prefix}${path}.as is not supported; use a rich-text heading contract${end}`, "heading-tag"
    )
  }
  if (isRecord(raw.config) && Object.hasOwn(raw.config, "as")) {
    throw new BlockAdmissionError("heading-as",
      `${prefix}${path}.config.as is not supported; use a rich-text heading contract${end}`, "heading-tag"
    )
  }
}

function fieldContract(field: FieldSpec): FieldContract | undefined {
  if (field.kind !== "richText") return undefined
  return resolveFieldContract(field.config).contract
}

/** One admission policy for authored and registered block definitions. */
export function admitBlockSpec(
  spec: BlockSpec,
  exemptions: readonly BlockAdmissionRule[] = []
): void {
  const exempt = new Set(exemptions)
  if (spec.items && !exempt.has("top-level-items")) {
    throw new BlockAdmissionError("top-level-items",
      'New Block Types cannot use top-level "items". Add a named repeating list under "primary" (for example primary.ctas) instead.', "unnamed-list"
    )
  }

  const locations: FieldLocation[] = []
  collectFields(spec.primary, "primary", locations)

  if (spec.items) {
    collectFields(spec.items.item, "items[]", locations)
  }
  if (!exempt.has("heading-as")) {
    if (spec.items) assertFieldHasNoAs(spec.items, "items")
    for (const { field, path } of locations) assertFieldHasNoAs(field, path)
  }

  const titlePaths = new Set(
    locations
      .filter(({ field }) => fieldContract(field) === "title")
      .map(({ path }) => normalizedParent(path))
  )

  for (const { path, field } of locations) {
    if (field.kind !== "richText") continue
    const contract = fieldContract(field)
    const config = field.config as Record<string, unknown>
    const heading = isRecord(config.heading) ? config.heading : undefined
    const role = heading?.role
    if (!exempt.has("title-contract") && contract === "title") {
      if (role !== "blockTitle" && role !== "itemTitle") {
        throw new BlockAdmissionError("title-contract",
          `${path} uses the title contract and must declare heading.role as "blockTitle" or "itemTitle".`, "title-role"
        )
      }
    }

    const parent = heading?.parent
    if (!exempt.has("heading-floor-parent") && typeof parent === "string") {
      if (!titlePaths.has(normalizedParent(parent))) {
        throw new BlockAdmissionError("heading-floor-parent",
          `${path} heading parent "${parent}" must resolve to a title field in this Block Type.`, "parent-invalid"
        )
      }
    }
  }

  const primary = specToPrimitive(spec.primary)
  if (!exempt.has("heading-outline")) {
    const items = spec.items ? specToPrimitive({ kind: "list", item: spec.items.item, config: { min: spec.items.min, max: spec.items.max } }) : undefined
    const descriptor = deriveOutlineDescriptor({ type: spec.type, primary, items })!
    const issues = validateOutlineIssues(descriptor)
    if (issues.length) throw new BlockAdmissionError("heading-outline", issues.map((issue) => issue.message).join("; "), issues[0].cause)
  }
}

/** Exemptions preserve existing violations; they do not authorize new ones. */
export function existingAdmissionExemptions(
  previous: BlockSpec,
  recorded: readonly BlockAdmissionRule[]
): BlockAdmissionRule[] {
  const active: BlockAdmissionRule[] = []
  for (const rule of recorded) {
    try {
      admitBlockSpec(previous, BLOCK_ADMISSION_RULES.filter((other) => other !== rule))
    } catch (error) {
      if (!(error instanceof BlockAdmissionError) || error.rule !== rule) throw error
      active.push(rule)
    }
  }
  return active
}

/** Storage optionality is retained only for existing paths. Never grant
 * admission from an old empty-look annotation or from a disabled sample row. */
export function assertEditorialContent(spec: BlockSpec, previous?: BlockSpec): void {
  function fail(reason: string): never {
    throw new Error(`Invalid BlockSpec: ${reason}`)
  }
  for (const [locale, copy] of Object.entries(spec.localizedSample ?? {})) {
    for (const [path, value] of Object.entries(copy))
      if (isRichTextEmpty(value)) fail(`localizedSample.${locale}.${path} needs content`)
  }
  if (spec.emptyLookApproved?.length &&
      JSON.stringify(spec.emptyLookApproved) !== JSON.stringify(previous?.emptyLookApproved))
    fail("emptyLookApproved cannot authorize empty fields")
  function check(field: FieldSpec, path: string, old?: FieldSpec) {
    // After the first version the owner decides: a field that is not marked as
    // required never blocks Publish.
    if (field.optional && !previous && !(path.startsWith("primary.") && isOptionalInputText(spec.inputs, path.slice("primary.".length))))
      fail(`${path} must be required`)
    if (field.kind === "group") {
      for (const [key, child] of Object.entries(field.fields))
        check(child, `${path}.${key}`, old?.kind === "group" ? old.fields[key] : undefined)
    }
    if (field.kind === "list") {
      const prior = old?.kind === "list" ? old : undefined
      if ((field.config?.min ?? 1) < 1 && field.config?.min !== prior?.config?.min)
        fail(`${path} needs at least one row`)
      check(field.item, `${path}[]`, prior?.item)
    }
  }
  check(spec.primary, "primary", previous?.primary)
  const list = (items: NonNullable<BlockSpec["items"]>): FieldSpec => ({
    kind: "list", item: items.item, config: { min: items.min, max: items.max },
  })
  if (spec.items) check(list(spec.items), "items", previous?.items && list(previous.items))
}

export function readAt(value: unknown, path: string): unknown {
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object") return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

/** Marks the links that had no name in the paste, as compareBlock found them (`unnamed`). For our
 * server code only: a parse removes such a mark, and an update keeps the marks of the stored block. */
export function withUnnamedLinks(spec: BlockSpec, paths: readonly string[]): BlockSpec {
  return { ...spec, coverage: spec.coverage?.map(row => {
    const unnamed = paths.filter(path => path.replace(/\[\d+\]/g, "[]") === row.path)
    return unnamed.length ? { ...row, unnamed } : row
  }) }
}

/** Block samples leave destinations and page joins to the page editor.
 * Keep titles and paired labels required and only exempt the blank primitive defaults,
 * and the empty label of a link that had no name in the paste. */
export function sampleFieldGaps(def: Parameters<typeof blockFieldGaps>[0] & {
  coverage?: readonly { path: string; status: string; unnamed?: readonly string[] }[]
  inputs?: FormInputs
}, sample: BlockStructure) {
  return blockFieldGaps(def, sample, { titles: true, optional: true }).filter((gap) => {
    if (gap.code === "placeholder_image" || gap.code === "placeholder_icon") return false
    if (gap.path.startsWith("primary.") && isOptionalInputText(def.inputs, gap.path.slice("primary.".length))) return false
    if (gap.kind !== "link" && gap.kind !== "relation") return true
    const unnamed = gap.emptyPaths?.length === 2 && readAt(sample, gap.emptyPaths[1]!) === "" &&
      def.coverage?.some(row => row.unnamed?.includes(gap.path.replace(/\.(\d+)/g, "[$1]")))
    if (!unnamed && gap.emptyPaths?.some(path => path !== gap.path)) return true
    // A block link, or a row link named as From code names it (linkN; a button
    // row's "link" keeps the plain rule): each concrete row against its own
    // sibling label and normalized coverage, in a list at any level. In an inner
    // list the coverage is what asks the binding rule for its proof.
    const pair = /^primary\.((?:\w+\.\d+\.)+(?=link[1-9]\d*$))?(\w+)$/.exec(gap.path)
    if (gap.code === "link_pair" && gap.kind === "link" && pair) {
      const pattern = gap.path.replace(/\.\d+(?=\.|$)/g, "[]")
      if ((!unnamed && gap.emptyPaths?.length !== 1) ||
          ((def.coverage || /\[\].*\[\]/.test(pattern)) &&
            !def.coverage?.some(row => row.path === pattern && row.status === "structural"))) return true
      let fields = def.primary.config.fields as Record<string, Primitive>
      for (const [, name] of (pair[1] ?? "").matchAll(/(\w+)\.\d+\./g)) {
        const list = fields[name!]
        const item = list?.kind === "list" ? list.config.item as Primitive : undefined
        fields = item?.kind === "group" ? item.config.fields as Record<string, Primitive> : {}
      }
      const label = fields[pair[2]!]?.config.pairsWith
      if (typeof label !== "string" || fields[label]?.kind !== "text") return true
    }
    const value = readAt(sample, gap.path)
    if (!value || typeof value !== "object" || Array.isArray(value)) return true
    if (gap.kind === "relation") return Object.keys(value).length !== 0
    return !("type" in value && value.type === "none" && Object.keys(value).length === 1)
  })
}

/** `original`: the block that is copied. What it leaves empty can stay empty in the copy. */
export function assertCompleteSample(spec: BlockSpec, original?: BlockSpec): void {
  const known = new Set(original && emptySampleFields(original))
  const missing = emptySampleFields(spec).find((reason) => !known.has(reason))
  if (missing) throw new Error(missing)
}

/** The reason for each field of the sample that has no content. */
export const emptySampleFields = (spec: BlockSpec) =>
  emptySamplePaths(spec).map((path) => `Invalid BlockSpec: preview.${path} needs content`)

export function emptySamplePaths(spec: BlockSpec): string[] {
  const sample = resolveBlockSpecPreview(spec)
  return sampleFieldGaps({
    primary: specToPrimitive(spec.primary),
    coverage: spec.coverage,
    inputs: spec.inputs,
    items: spec.items && specToPrimitive({
      kind: "list", item: spec.items.item, config: { min: spec.items.min, max: spec.items.max },
    }),
  }, {
    id: "preview", type: spec.type, enabled: true,
    primary: sample.primary as Record<string, unknown>, items: sample.items as unknown[],
  }).map(({ path }) => path)
}

/** Refuse incomplete proposals before spending a renderer call. Registered
 * reads use admitBlockSpec alone so old definitions remain repairable. */
export function assertNewBlockPolicy(spec: BlockSpec, exemptions: readonly BlockAdmissionRule[] = []) {
  admitBlockSpec(spec, exemptions)
  assertEditorialContent(spec)
  assertCompleteSample(spec)
}
