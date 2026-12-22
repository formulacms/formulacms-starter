import type { Primitive } from "@/convex/lib/blocks/primitives"
import type { AdmissionCause } from "./admission-feedback"
import type { PageOpenerSpec } from "./contracts"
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

export function assertOpenerTitleContract(
  opensPage: boolean | undefined,
  primary: FieldSpec,
  item?: FieldSpec,
  rendererSource?: string
): void {
  if (!opensPage) return
  const locations: FieldLocation[] = []
  collectFields(primary, "primary", locations)
  if (item) collectFields(item, "items[]", locations)
  if (locations.some(({ path, field }) =>
    path === "primary.title" ||
    fieldContract(field) === "title"
  )) {
    throw new BlockAdmissionError(
      "title-contract",
      rendererSource
        ? `${rendererSource}: an opener cannot own a title field`
        : "An opener cannot own a title field; render the page Heading with <PageHeading>.",
      "opener-title"
    )
  }
}

function fieldContract(field: FieldSpec): FieldContract | undefined {
  if (field.kind !== "richText") return undefined
  return resolveFieldContract(field.config).contract
}

/** One admission policy for authored and registered block definitions. */
export function admitBlockSpec(
  spec: BlockSpec & PageOpenerSpec,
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
  if (!exempt.has("title-contract"))
    assertOpenerTitleContract(spec.opensPage, spec.primary, spec.items?.item)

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

    if (!exempt.has("heading-floor-parent") && (contract === "basic" || contract === "full")) {
      const floor = isRecord(config.headingFloor)
        ? config.headingFloor.parent
        : undefined
      if (typeof floor !== "string" || floor.trim() === "") {
        throw new BlockAdmissionError("heading-floor-parent",
          `${path} uses the ${contract} body contract and must declare headingFloor.parent.`, "parent-missing"
        )
      }
    }

    if (!exempt.has("heading-floor-parent")) for (const parent of [
      typeof heading?.parent === "string" ? heading.parent : undefined,
      isRecord(config.headingFloor) &&
      typeof config.headingFloor.parent === "string"
        ? config.headingFloor.parent
        : undefined,
    ]) {
      if (parent === undefined) continue
      if (parent === "page.heading") {
        if (!spec.opensPage || contract === "title")
          throw new BlockAdmissionError("heading-floor-parent",
            `${path}: page.heading is a body heading floor reserved for openers.`, "parent-page"
          )
        continue
      }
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
    const descriptor = deriveOutlineDescriptor({ type: spec.type, opensPage: spec.opensPage, primary, items })!
    const issues = validateOutlineIssues(descriptor)
    if (issues.length) throw new BlockAdmissionError("heading-outline", issues.map((issue) => issue.message).join("; "), issues[0].cause)
  }
}

/** Exemptions preserve existing violations; they do not authorize new ones. */
export function existingAdmissionExemptions(
  previous: BlockSpec & PageOpenerSpec,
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
    if (field.optional && !(old?.optional && old.kind === field.kind))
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

function readAt(value: unknown, path: string): unknown {
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object") return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

/** Block samples leave destinations and page joins to the page editor.
 * Keep paired labels required and only exempt the blank primitive defaults. */
export function sampleFieldGaps(def: Parameters<typeof blockFieldGaps>[0] & {
  coverage?: readonly { path: string; status: string }[]
}, sample: BlockStructure) {
  return blockFieldGaps(def, sample).filter((gap) => {
    if (gap.code === "placeholder_image") return false
    if (gap.kind !== "link" && gap.kind !== "relation") return true
    if (gap.emptyPaths?.some(path => path !== gap.path)) return true
    // A block link, or a row link named as From code names it (linkN; a button
    // row's "link" keeps the plain rule): each concrete row against its own
    // sibling label and normalized coverage.
    const pair = /^primary\.(?:(\w+)\.\d+\.(?=link[1-9]\d*$))?(\w+)$/.exec(gap.path)
    const top = def.primary.config.fields as Record<string, Primitive>
    const list = pair?.[1] === undefined ? undefined : top[pair[1]]
    if (gap.code === "link_pair" && gap.kind === "link" && pair) {
      const pattern = gap.path.replace(/\.\d+(?=\.|$)/g, "[]")
      if (gap.emptyPaths?.length !== 1 ||
          (def.coverage && !def.coverage.some(row => row.path === pattern && row.status === "structural"))) return true
      const item = list?.kind === "list" ? list.config.item as Primitive : undefined
      const fields = !list ? top : item?.kind === "group" ? item.config.fields as Record<string, Primitive> : {}
      const label = fields[pair[2]!]?.config.pairsWith
      if (typeof label !== "string" || fields[label]?.kind !== "text") return true
    }
    const value = readAt(sample, gap.path)
    if (!value || typeof value !== "object" || Array.isArray(value)) return true
    if (gap.kind === "relation") return Object.keys(value).length !== 0
    return !("type" in value && value.type === "none" && Object.keys(value).length === 1)
  })
}

export function assertCompleteSample(spec: BlockSpec): void {
  const sample = resolveBlockSpecPreview(spec)
  const [missing] = sampleFieldGaps({
    primary: specToPrimitive(spec.primary),
    coverage: spec.coverage,
    items: spec.items && specToPrimitive({
      kind: "list", item: spec.items.item, config: { min: spec.items.min, max: spec.items.max },
    }),
  }, {
    id: "preview", type: spec.type, enabled: true,
    primary: sample.primary as Record<string, unknown>, items: sample.items as unknown[],
  })
  if (missing) throw new Error(`Invalid BlockSpec: preview.${missing.path} needs content`)
}

/** Refuse incomplete proposals before spending a renderer call. Registered
 * reads use admitBlockSpec alone so old definitions remain repairable. */
export function assertNewBlockPolicy(spec: BlockSpec, exemptions: readonly BlockAdmissionRule[] = []) {
  admitBlockSpec(spec, exemptions)
  assertEditorialContent(spec)
  assertCompleteSample(spec)
}
