import type { GenericValidator } from "convex/values"
import { SUPPORTED_LOCALES } from "../../../lib/i18n/config"
import type { ContentTypeDescriptor, DescriptorField } from "../contentTypes/types"
import {
  LIVE_ROW_FIELD_NAMES,
  LOCALIZED_CONTENT_FIELD_NAMES,
  STAGING_ROW_FIELD_NAMES,
} from "../pages/storageFields"
import {
  describe,
  repeated,
  SYSTEM_FIRST_SEGMENTS,
  type DefinitionProblem,
  type DefinitionRule,
} from "./common"

/**
 * One pass over the complete set of content-type definitions (the block check
 * lives in `blocks.ts`).
 *
 * Pure: no `node:` imports, no file system, no backend. It imports types and
 * leaves only (storage fields, language codes), so the registries can call it
 * while they load without an import cycle. It returns every problem instead of
 * stopping at the first, so an owner or a coding agent fixes the whole set in
 * one edit.
 *
 * Prior art: Payload validates its whole config once at start
 * (`sanitizeConfig`), and Sanity lists every schema problem with its type and
 * field before the studio starts.
 */

/** A manifest row, as the build gate reads it from the manifest file. */
export type ContentTypeManifestEntry = {
  type: string
  module?: string
  exportName?: string
  blockBody: boolean
  pathPrefix?: string
  sharedFieldKeys: readonly string[]
  localizedFieldKeys: readonly string[]
}

function isOptionalValidator(validator: GenericValidator | undefined): boolean {
  return validator?.isOptional === "optional"
}

type RelationUse = { path: string; pageTypes: readonly string[] }

/** Every relation primitive, including those nested in groups and lists. */
function collectRelations(
  field: DescriptorField,
  path: string,
  out: RelationUse[]
): void {
  const config = field.config as Record<string, unknown>
  if (field.kind === "relation") {
    const pageTypes = config.pageTypes
    out.push({
      path,
      pageTypes: Array.isArray(pageTypes) ? (pageTypes as string[]) : [],
    })
  } else if (field.kind === "group") {
    const fields = config.fields as Record<string, DescriptorField> | undefined
    for (const [name, child] of Object.entries(fields ?? {})) {
      collectRelations(child, `${path}.${name}`, out)
    }
  } else if (field.kind === "list") {
    const item = config.item as DescriptorField | undefined
    if (item) collectRelations(item, `${path}[]`, out)
  }
}

/**
 * Shared fields a type still stores but no longer declares. The stored shape
 * keeps them readable while old rows migrate (widen, migrate, narrow), so the
 * parity rule skips them. Add a row here only for a migration in flight, and
 * remove it when the stored shape narrows.
 */
const STORED_ONLY_SHARED_FIELDS: Readonly<Record<string, readonly string[]>> = {}

/**
 * First URL segments where no entry can reach a visitor: `proxy.ts` gives them
 * to the app or reads them as a language.
 */
const RESERVED_PATH_PREFIXES: readonly string[] = [
  ...SYSTEM_FIRST_SEGMENTS,
  "recover",
  "auth",
  "block-sim",
  ...SUPPORTED_LOCALES,
]

/** Why a type cannot take this URL prefix, or null when it can. */
export function reservedPathPrefixProblem(prefix: string): string | null {
  if (!RESERVED_PATH_PREFIXES.includes(prefix.split("/")[0]!)) return null
  return `formulacms uses the URL prefix "${prefix}" itself, so visitors cannot open an entry there; use a different prefix. Taken words: ${RESERVED_PATH_PREFIXES.join(", ")}.`
}

/** Why a type cannot have this first word in this language, or null when it can. */
export function localeWordProblem(prefix: string | undefined, locale: string, word: unknown): string | null {
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale))
    return `"${locale}" is not a language of formulacms; use one of ${SUPPORTED_LOCALES.join(", ")}.`
  if (!prefix) return `give the type a pathPrefix first; "${locale}" can then have another word.`
  if (typeof word !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(word))
    return `the word "${String(word)}" for ${locale} can have only small letters without accents, numbers and hyphens.`
  return reservedPathPrefixProblem(word)
}

export function contentTypeDefinitionProblems(input: {
  definitions: Readonly<Record<string, ContentTypeDescriptor>>
  activeTypes?: readonly string[]
  entries?: readonly ContentTypeManifestEntry[]
}): DefinitionProblem[] {
  const problems: DefinitionProblem[] = []
  const add = (
    type: string,
    field: string | undefined,
    rule: DefinitionRule,
    detail: string
  ) => problems.push(describe("content type", type, field, rule, detail))

  const registered = new Set(Object.keys(input.definitions))

  // Registry keys and duplicate descriptor types.
  const types: string[] = []
  for (const [key, descriptor] of Object.entries(input.definitions)) {
    types.push(descriptor.type)
    if (descriptor.type !== key) {
      add(
        key,
        undefined,
        "key-mismatch",
        `the registry key is "${key}" but the descriptor type is "${descriptor.type}"; make them the same word.`
      )
    }
  }
  for (const type of repeated(types)) {
    add(
      type,
      undefined,
      "duplicate-type",
      `two descriptors use the type "${type}"; give each content type its own type.`
    )
  }

  // Manifest rows: a duplicate object-literal key has already collapsed by
  // load time, so only the manifest array can show these.
  if (input.entries) {
    // Compare the full manifest with the stored shape, including inactive
    // registered types. Registry-load callers omit entries entirely.
    for (const entry of input.entries) {
      const descriptor = input.definitions[entry.type]
      if (!descriptor) {
        add(entry.type, undefined, "key-mismatch",
          "the manifest type has no registered descriptor; register the descriptor or correct the manifest type.")
        continue
      }
      if (descriptor.type !== entry.type) {
        add(entry.type, undefined, "key-mismatch",
          "descriptor type does not match manifest.")
      }
      if (descriptor.capabilities.blockBody !== entry.blockBody) {
        add(entry.type, "blockBody", "validator-parity",
          "descriptor blockBody capability does not match manifest.")
      }
      if (descriptor.routing?.pathPrefix !== entry.pathPrefix) {
        add(entry.type, "pathPrefix", "validator-parity",
          "descriptor pathPrefix does not match manifest.")
      }
      for (const [scope, actual, expected] of [
        ["shared", Object.keys(descriptor.sharedValidator.fields), entry.sharedFieldKeys],
        ["localized", Object.keys(descriptor.localizedValidator.fields), entry.localizedFieldKeys],
      ] as const) {
        if (JSON.stringify(actual) === JSON.stringify(expected)) continue
        const different = [...new Set([...actual, ...expected])].filter(
          (key) => !actual.includes(key) || !expected.includes(key)
        )
        add(entry.type, different[0] ?? `${scope}FieldKeys`, "validator-parity",
          `${scope} validator fields do not match manifest. ${different.length > 0 ? `Check ${different.join(", ")}` : "Keep the same field order"}.`)
      }
    }
    const pairs: Array<[keyof ContentTypeManifestEntry, string]> = [
      ["type", "type"],
      ["module", "module"],
      ["exportName", "export name"],
    ]
    for (const [property, label] of pairs) {
      const values = input.entries
        .map((entry) => entry[property])
        .filter((value): value is string => typeof value === "string")
      for (const value of repeated(values)) {
        const owner =
          input.entries.find((entry) => entry[property] === value)?.type ?? value
        add(
          owner,
          undefined,
          "duplicate-type",
          `the manifest lists the ${label} "${value}" more than once; remove the extra row.`
        )
      }
    }
    const prefixes = input.entries
      .map((entry) => entry.pathPrefix)
      .filter((value): value is string => typeof value === "string" && value !== "")
    for (const prefix of repeated(prefixes)) {
      const owner =
        input.entries.find((entry) => entry.pathPrefix === prefix)?.type ?? prefix
      add(
        owner,
        undefined,
        "duplicate-path-prefix",
        `the manifest gives the URL prefix "${prefix}" to more than one type; use a different prefix.`
      )
    }
  }

  const seenPrefixes = new Map<string, string>()
  for (const [key, descriptor] of Object.entries(input.definitions)) {
    const heading = descriptor.localizedFields.heading
    const storesHeading = "heading" in descriptor.localizedValidator.fields
    const ownsHeading = descriptor.capabilities.pageHeading === true
    if (ownsHeading !== Boolean(heading) || ownsHeading !== storesHeading ||
        "heading" in descriptor.sharedFields || "heading" in descriptor.sharedValidator.fields) {
      add(key, "heading", "validator-parity",
        'pageHeading must be enabled exactly when a localized heading field is declared and stored; heading cannot be shared.')
    }
    if (heading && (heading.kind !== "richText" || heading.config.contract !== "title")) {
      add(key, "heading", "validator-parity", 'heading must use the title rich-text contract.')
    }
    // Duplicate writes system fields only, so its copy has the `page` arm's
    // row shape (cms/publication.ts duplicatePage).
    if (descriptor.capabilities.duplicate === true &&
        (Object.keys(descriptor.sharedFields).length > 0 ||
          Object.keys(descriptor.sharedValidator.fields).length > 0)) {
      add(key, undefined, "duplicate-shared-fields",
        "the duplicate capability needs a type without shared fields; remove duplicate or the shared fields.")
    }
    // A copy needs a numbered address, so duplicate needs routing (the
    // factory spec refuses the same in lib/content-types/authoring/spec.ts).
    if (descriptor.capabilities.duplicate === true && descriptor.routing === undefined) {
      add(key, undefined, "duplicate-needs-routing",
        "the duplicate capability needs routing (a copy needs a numbered address); add routing or remove duplicate.")
    }
    // Reserved names: the arm builders spread the descriptor's fields after
    // (shared) or before (localized) the storage fields and would silently
    // replace a field of the same name.
    for (const name of Object.keys(descriptor.sharedValidator.fields)) {
      const places: string[] = []
      if (LIVE_ROW_FIELD_NAMES.has(name)) places.push("the live page row")
      if (STAGING_ROW_FIELD_NAMES.has(name)) places.push("the staging row")
      if (places.length > 0) {
        add(
          key,
          name,
          "reserved-field",
          `${places.join(" and ")} already stores "${name}"; rename the field.`
        )
      }
    }
    for (const name of Object.keys(descriptor.localizedValidator.fields)) {
      if (LOCALIZED_CONTENT_FIELD_NAMES.has(name)) {
        add(
          key,
          name,
          "reserved-field",
          `the localized content of every type already stores "${name}"; rename the field.`
        )
      }
    }

    // Parity: the stored shared validator and the declared shared fields are
    // two lists of one thing. The pages arms, the draft tables and the public
    // page all read one of them, so a key in only one list is silently
    // stored without being declared, or declared without being stored.
    const declared = new Set(Object.keys(descriptor.sharedFields))
    const stored = new Set(Object.keys(descriptor.sharedValidator.fields))
    for (const name of declared) {
      if (!stored.has(name)) {
        add(
          key,
          name,
          "validator-parity",
          `the shared field "${name}" is declared but the shared validator does not store it; add "${name}" to the sharedValidator.`
        )
      }
    }
    for (const name of stored) {
      if (declared.has(name)) continue
      if (STORED_ONLY_SHARED_FIELDS[key]?.includes(name)) continue
      add(
        key,
        name,
        "validator-parity",
        `the shared validator stores "${name}" but no shared field declares it; declare the field or remove it from the sharedValidator.`
      )
    }

    // Title: the admin list, the reference card and search all read it.
    const title = descriptor.localizedFields.title as DescriptorField | undefined
    if (!title) {
      add(
        key,
        "title",
        "missing-title",
        'the localized fields have no "title"; add a required text field named "title".'
      )
    } else if (title.kind !== "text") {
      add(
        key,
        "title",
        "missing-title",
        `the localized "title" is a ${title.kind} field; make it a text field.`
      )
    } else if (
      isOptionalValidator(title.validator) ||
      isOptionalValidator(descriptor.localizedValidator.fields.title)
    ) {
      add(
        key,
        "title",
        "missing-title",
        'the localized "title" is optional; remove .optional() so every row has a title.'
      )
    } else {
      const stored = descriptor.localizedValidator.fields.title as
        | GenericValidator
        | undefined
      if (!stored) {
        add(
          key,
          "title",
          "missing-title",
          'the stored localized content has no "title"; add a required string "title" to the localized validator.'
        )
      } else if (stored.kind !== "string") {
        add(
          key,
          "title",
          "missing-title",
          `the stored localized "title" is a ${stored.kind} validator; make it a required string.`
        )
      }
    }

    // Relation targets must be registered types.
    const relations: RelationUse[] = []
    for (const [name, field] of Object.entries(descriptor.sharedFields)) {
      collectRelations(field, name, relations)
    }
    for (const [name, field] of Object.entries(descriptor.localizedFields)) {
      collectRelations(field, name, relations)
    }
    for (const relation of relations) {
      for (const target of relation.pageTypes) {
        if (!registered.has(target)) {
          add(
            key,
            relation.path,
            "relation-target",
            `the relation points to "${target}", which is not a registered content type; use a registered type or register "${target}".`
          )
        }
      }
    }

    // Non-empty URL prefixes must be unique in each language; the wildcard
    // router dispatches by prefix. Several types may share the empty prefix.
    const prefix = descriptor.routing?.pathPrefix
    const words = descriptor.routing?.pathPrefixByLocale ?? {}
    for (const [locale, word] of Object.entries(words)) {
      const wrong = localeWordProblem(prefix, locale, word)
      if (wrong) add(key, undefined, "reserved-path-prefix", wrong)
    }
    if (prefix) {
      const reserved = reservedPathPrefixProblem(prefix)
      if (reserved) add(key, undefined, "reserved-path-prefix", reserved)
      const clashes = new Map<string, string[]>()
      for (const locale of SUPPORTED_LOCALES) {
        const word = words[locale] ?? prefix
        const first = seenPrefixes.get(`${locale}/${word}`)
        if (first === undefined) seenPrefixes.set(`${locale}/${word}`, key)
        else {
          const clash = `the URL prefix "${word}" is already used by "${first}"`
          clashes.set(clash, [...(clashes.get(clash) ?? []), locale])
        }
      }
      for (const [clash, locales] of clashes) {
        const where = locales.length === SUPPORTED_LOCALES.length ? "" : ` in ${locales.join(", ")}`
        add(key, undefined, "duplicate-path-prefix", `${clash}${where}; use a different prefix.`)
      }
    }
  }

  if (input.activeTypes) {
    const seen = new Set<string>()
    for (const type of input.activeTypes) {
      if (!registered.has(type)) {
        add(
          type,
          undefined,
          "active-type",
          `the starter selection lists "${type}", which is not registered; remove it or register the type.`
        )
      } else if (seen.has(type)) {
        add(
          type,
          undefined,
          "active-type",
          `the starter selection lists "${type}" twice; list it once.`
        )
      }
      seen.add(type)
    }
  }

  return problems
}
