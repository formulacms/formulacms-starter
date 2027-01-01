import type { GenericValidator } from "convex/values"
import { MODULE_CATALOG } from "../../../lib/modules/catalog"
import type { BlockDescriptorStructure } from "../blocks/identity"
import { inputProblems, isFormId, newFormId, textsOfInput } from "../blocks/formInputs"
import { isConsentSentence, type Primitive } from "../blocks/primitives"
import {
  resolveFieldContract,
  type RichTextContractConfig,
} from "../richtext/contracts"
import { validateStrict } from "../richtext/strict"
import {
  describe,
  repeated,
  type DefinitionProblem,
  type DefinitionRule,
} from "./common"

/**
 * Block definition check. It must not import the storage-field leaf: the block
 * registry loads it, and block code stays independent of the page row.
 */

export type BlockManifestEntry = { type: string }

type BlockDefinitionInput = {
  readonly type: string
  readonly requiresModule?: string
  readonly validator: {
    readonly fields: Readonly<Record<string, GenericValidator>>
  }
  readonly primary?: Primitive
  readonly items?: Primitive
} & Pick<
  BlockDescriptorStructure,
  "labels" | "fieldLabels" | "markdownImport" | "coverage" | "localizedSample" | "formId" | "inputs"
>

type AddProblem = (field: string | undefined, rule: DefinitionRule, detail: string) => void

const filled = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0

/**
 * Every field path of a block, in the `walkDef` editor and coverage syntax
 * (`primary.eyebrow`, `items[].label`). The descent is inlined so the
 * registry's load-time check adds no module to the block model's dependency
 * closure (scripts/lib/block-authoring-cli.node.test.ts pins that closure).
 */
function fieldPaths(def: BlockDefinitionInput): Map<string, Primitive> {
  const paths = new Map<string, Primitive>()
  const collect = (node: Primitive | undefined, path: string) => {
    if (!node) return
    paths.set(path, node)
    if (node.kind === "group")
      for (const [name, child] of Object.entries(node.config.fields as Record<string, Primitive>))
        collect(child, `${path}.${name}`)
    if (node.kind === "list") collect(node.config.item as Primitive, `${path}[]`)
  }
  collect(def.primary, "primary")
  collect(def.items, "items")
  return paths
}

/** Strings nested in a non-text field that sample copy may set. */
const NESTED_TEXT: Readonly<Record<string, readonly string[]>> = { image: ["alt"] }

/**
 * Why one `localizedSample` entry is refused, or undefined. The key is a field
 * path with row numbers (`items[0].label`) or a flat `primary` field name, and
 * the value must pass that field's contract.
 */
function localizedSampleProblem(
  paths: Map<string, Primitive>,
  key: string,
  value: unknown
): string | undefined {
  const path = /[.[]/.test(key) ? key : `primary.${key}`
  const schema = path.replace(/\[\d+\]/g, "[]")
  const dot = schema.lastIndexOf(".")
  const owner = paths.get(schema.slice(0, dot))
  const nested = !paths.has(schema) &&
    owner !== undefined &&
    (NESTED_TEXT[owner.kind] ?? []).includes(schema.slice(dot + 1))
  const field = nested ? owner : paths.get(schema)
  const rows = [...path.matchAll(/\[(\d+)\]/g)].every((row) => {
    const list = paths.get(path.slice(0, row.index).replace(/\[\d+\]/g, "[]"))
    const max = list?.config.max as number | undefined
    return list?.kind === "list" && (max === undefined || Number(row[1]) < max)
  })
  if (!field || key.includes("[]") || !rows ||
    (!nested && field.kind !== "text" && field.kind !== "richText"))
    return `"${key}" is not a text field of this block; use a path such as "primary.eyebrow", "items[0].label" or "primary.image.alt", with a row number the list allows.`
  if (!filled(value))
    return `the sample text for "${key}" must be non-empty text; fill it in.`
  const maxLength = field.config.maxLength as number | undefined
  if (!nested && field.kind === "text" && maxLength !== undefined && (value as string).length > maxLength)
    return `the sample text for "${key}" is longer than the field allows (${maxLength}); shorten it.`
  if (!nested && field.kind === "richText") {
    const contract = resolveFieldContract(field.config as RichTextContractConfig)
    const result = validateStrict(contract, value as string)
    if (!result.ok)
      return `the sample for "${key}" is not a valid ${contract.contract} rich-text document (${result.error}); build it with the field's document builder.`
  }
  return undefined
}

/** The definition facts that readers use instead of a type-name check. */
function blockFactProblems(def: BlockDefinitionInput, add: AddProblem) {
  const paths = fieldPaths(def)
  // A field path: not the primary group itself and not a list row.
  const isField = (path: string) =>
    path !== "primary" && !path.endsWith("[]") && paths.has(path)

  if (def.labels) {
    for (const language of ["en", "fr"] as const) {
      const entry = def.labels[language] as Partial<typeof def.labels.en> | undefined
      if (!filled(entry?.label) || !filled(entry?.description))
        add("labels", "block-labels",
          `the "${language}" label and description must both be non-empty text; fill them in.`)
    }
  }
  for (const [path, label] of Object.entries(def.fieldLabels ?? {})) {
    if (!isField(path))
      add(path, "field-labels",
        `"${path}" is not a field of this block; use a path such as "primary.heading" or "items[].label".`)
    if (!filled(label?.en) || !filled(label?.fr))
      add(path, "field-labels",
        `the English and French labels of "${path}" must both be non-empty text; fill them in.`)
  }
  if (def.markdownImport) {
    const path = def.markdownImport.bodyField
    const field = paths.get(path)
    const contract = field?.kind === "richText" ? field.config.contract : undefined
    // The importer writes one key of `primary` (components/admin/new-page-form.tsx),
    // with full-profile content: headings, code, images and tables.
    if (contract !== "full")
      add("markdownImport", "markdown-import",
        `"${path}" must be a primary rich-text field with the full profile; point bodyField at one.`)
    else if (!/^primary\.[^.[\]]+$/.test(path))
      add("markdownImport", "markdown-import",
        `"${path}" is inside a group or list, where the import cannot write; move the body field to the top of primary and point bodyField at it.`)
  }
  if (def.inputs !== undefined) {
    const say = (field: string, detail: string) => add(field, "form-inputs", detail)
    const wrong = inputProblems(def.inputs)
    wrong.forEach((detail) => say("inputs", detail))
    if (!isFormId(def.formId))
      say("formId", `the form needs an identifier of its own; add this line under type, and never change it: formId: "${newFormId()}",`)
    else if (def.formId === "contact" && def.type !== "contact-form")
      say("formId", `"contact" belongs to the Contact Form, so the answers of both would mix; give this form an identifier of its own: formId: "${newFormId()}",`)
    if (def.requiresModule !== "form")
      say("requiresModule", 'a block with a form needs the Form module; add the line requiresModule: "form",')
    const missing = wrong.length ? [] : Object.entries(def.inputs).flatMap(([name, input]) => textsOfInput(name, input)
      .filter((text) => { const own = paths.get(`primary.${text}`); return !own || !(input.kind === "consent" && text === `${name}Label` ? isConsentSentence(own) : own.kind === "text") })
      .map((text) => `primary.${text}`))
    if (missing.length)
      say("inputs", `the page has no text for ${missing.join(", ")}; write ...inputTexts(inputs) in the primary group.`)
  } else if (def.formId !== undefined)
    add("formId", "form-inputs", "only a block with inputs has a formId; add its inputs, or remove the line.")
  for (const entry of def.coverage ?? []) {
    if (!isField(entry.path))
      add(entry.path, "coverage-path",
        `"${entry.path}" is not a field of this block; use a coverage path such as "primary.eyebrowLink" or "items[].link".`)
    if (!filled(entry.reason))
      add(entry.path, "coverage-path", "the coverage reason must be non-empty text; say why the field is excluded.")
  }
  for (const [language, copy] of Object.entries(def.localizedSample ?? {})) {
    for (const [key, value] of Object.entries(copy)) {
      const problem = localizedSampleProblem(paths, key, value)
      if (problem) add(`localizedSample.${language}.${key}`, "localized-sample", problem)
    }
  }
  for (const [path, node] of paths) {
    if (node.kind !== "group") continue
    const fields = node.config.fields as Record<string, Primitive>
    for (const [name, child] of Object.entries(fields)) {
      const shownWith = child.config.shownWith as readonly string[] | undefined
      for (const sibling of shownWith ?? []) {
        if (sibling === name || !Object.hasOwn(fields, sibling))
          add(`${path}.${name}`, "shown-with",
            `"${sibling}" is not a sibling field in the same group; name another field of that group.`)
      }
    }
  }
}

export function blockDefinitionProblems(input: {
  definitions: Readonly<Record<string, BlockDefinitionInput>>
  entries?: readonly BlockManifestEntry[]
}): DefinitionProblem[] {
  const problems: DefinitionProblem[] = []
  const add = (
    type: string,
    field: string | undefined,
    rule: DefinitionRule,
    detail: string
  ) => problems.push(describe("block", type, field, rule, detail))

  const types: string[] = []
  for (const [key, def] of Object.entries(input.definitions)) {
    types.push(def.type)
    if (def.requiresModule !== undefined && !MODULE_CATALOG.some(
      (module) => module.id === def.requiresModule && !module.required
    )) {
      add(key, "requiresModule", "module-requirement",
        `"${def.requiresModule}" is not an optional module in the current catalog; use an installed optional module id.`)
    }
    blockFactProblems(def, (field, rule, detail) => add(key, field, rule, detail))
    if (def.type !== key) {
      add(
        key,
        undefined,
        "key-mismatch",
        `the registry key is "${key}" but the descriptor type is "${def.type}"; make them the same word.`
      )
    }
    const literal = def.validator.fields.type as
      | (GenericValidator & { value?: unknown })
      | undefined
    if (literal?.kind !== "literal" || literal.value !== key) {
      add(
        key,
        "type",
        "key-mismatch",
        `the validator's "type" field must be v.literal("${key}"); fix the literal.`
      )
    }
    if (Object.hasOwn(def.validator.fields, "presentationIdV1")) {
      add(
        key,
        "presentationIdV1",
        "reserved-field",
        'the block occurrence already stores "presentationIdV1" for the chosen presentation; rename the field.'
      )
    }
  }
  for (const type of repeated(types)) {
    add(
      type,
      undefined,
      "duplicate-type",
      `two descriptors use the type "${type}"; give each block its own type.`
    )
  }
  const forms = Object.values(input.definitions)
  for (const formId of repeated(forms.flatMap((def) => def.formId ?? []))) {
    const types = forms.filter((def) => def.formId === formId).map(({ type }) => type)
    add(types[1]!, "formId", "form-inputs",
      `the blocks ${types.map((type) => `"${type}"`).join(" and ")} have the same formId, so their answers would mix; give the newer one a line of its own: formId: "${newFormId()}",`)
  }
  if (input.entries) {
    for (const type of repeated(input.entries.map((entry) => entry.type))) {
      add(
        type,
        undefined,
        "duplicate-type",
        `the manifest lists "${type}" more than once; remove the extra row.`
      )
    }
  }
  return problems
}

