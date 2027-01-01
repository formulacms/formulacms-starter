import { compareValues, v, type GenericValidator, type Validator, type Value } from "convex/values"
import { validate } from "convex-helpers/validators"
import type { BlockStructure } from "./identity"
import { withFormTexts } from "./formTexts"
import type { FormInputs } from "./formInputs"
import { isMadeRow, listSettingsValidator, type ListSetting } from "./listSettings"
import type { Primitive } from "./primitives"

/**
 * The definition of a block says what is read and shown. The database takes any
 * field name, so a push is never refused because a field is new or removed.
 *
 * - `storedBlocks` is the stored shape (`StoredBlock`): known block types, open
 *   field names, and only the value kinds that a field can hold.
 * - `currentBlock` is the one reading: exactly the shape of the definition. A
 *   public page also gets the fields that are gone (`publicBlocks`).
 */

export type StoredValue = string | number | boolean | StoredValue[] | StoredFields
export type StoredFields = { [field: string]: StoredValue | undefined }
export type StoredBlock<T extends string = string> = {
  id: string
  type: T
  enabled: boolean
  presentationIdV1?: string
  lists?: ListSetting[]
  primary: StoredFields
  items?: StoredValue[]
}

type Row = Record<string, unknown>
type Fields = Record<string, Primitive>
export type Definition = { primary: Primitive; items?: Primitive; inputs?: FormInputs; localizedSample?: Readonly<Record<string, Readonly<Record<string, string>>>> }
export type ReadDefinition = (type: string) => Definition | undefined

export const isRow = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value)
const itemOf = (def: Primitive) => def.config.item as Primitive
const isOptional = (def: Primitive) => def.validator.isOptional === "optional"
const fieldsOfBlock = ({ primary, items }: Definition): Fields => ({ primary, ...(items && { items }) })
/** The fields inside a field; the rows of a list have no name of their own. */
export const childrenOf = (def: Primitive): Fields =>
  def.kind === "group" ? def.config.fields as Fields : def.kind === "list" ? childrenOf(itemOf(def)) : {}

// Lists in lists, an image in the last one, its crop: six levels are enough.
function openFields(levels: number): Validator<StoredFields, "required", string> {
  const deeper = levels > 0 ? [openFields(levels - 1)] : []
  return v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), ...deeper, ...listsOf(deeper)))
}
// One list for each kind of entry. A union inside the list is too deep: Convex
// allows 64 levels, and `site:prod` reads these shapes with `convex function-spec`.
const listsOf = (fields: Validator<StoredFields, "required", string>[]) =>
  [v.array(v.string()), v.array(v.number()), v.array(v.boolean()), v.array(v.array(v.string())), ...fields.map((row) => v.array(row))]

/** What the database checks for a block. */
export const storedBlocks = <T extends string>(types: readonly T[]) =>
  storedBlockOf(v.union(...types.map((type) => v.literal(type))) as Validator<T, "required", never>)

function storedBlockOf<T extends string>(
  type: Validator<T, "required", never>
): Validator<StoredBlock<T>, "required", string> {
  const fields = openFields(5)
  return v.object({
    id: v.string(),
    type,
    enabled: v.boolean(),
    presentationIdV1: v.optional(v.string()),
    lists: v.optional(listSettingsValidator),
    primary: fields,
    items: v.optional(v.union(...listsOf([fields]))),
  })
}

/** A block in a menu. Any type name: the code of a block can go while a menu still holds it, and that must never stop a push. */
export const menuBlockValidator = storedBlockOf(v.string())

const isPlainText = (value: unknown) => typeof value === "string" && !value.startsWith('{"type":"doc"')

/** Text and date are both strings for the database, not for a reader. */
function fits(def: Primitive, value: unknown): boolean {
  if (def.kind === "group") return isRow(value)
  if (def.kind === "list") return Array.isArray(value)
  if (!validate(def.validator as GenericValidator, value)) return false
  if (typeof value !== "string" || value === "") return true
  if (def.kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
  if (def.kind === "datetime") return !Number.isNaN(Date.parse(value))
  return def.kind !== "text" || isPlainText(value)
}

/** The id of a row belongs to the list, not to the fields of the row. */
const idOf = (row: unknown) => isRow(row) && typeof row.itemId === "string" ? { itemId: row.itemId } : undefined
function withoutId(row: unknown): unknown {
  if (!idOf(row)) return row
  const { itemId: _, ...fields } = row as Row
  return fields
}

/** A number and a place have no empty value: a price that nobody filled in is absent, never 0. */
const hasEmptyValue = (def: Primitive) => def.kind !== "number" && def.kind !== "geopoint"

/** One value as the definition reads it: its own, or the empty value of the field. */
export function currentValue(def: Primitive, value: unknown, withGone = false): unknown {
  const usable = value !== undefined && fits(def, value)
  if (!usable && (isOptional(def) || !hasEmptyValue(def))) return undefined
  if (def.kind === "group") {
    const row = usable ? value as Row : {}
    const fields = childrenOf(def)
    const gone = withGone ? Object.entries(row).filter(([key]) => !(key in fields)) : []
    return Object.fromEntries([...gone, ...Object.entries(fields).flatMap(([key, child]) => {
      const read = currentValue(child, row[key], withGone)
      return read === undefined ? [] : [[key, read]]
    })])
  }
  if (def.kind !== "list") return usable ? value : def.default
  // A list entry cannot be absent: a number that is not there leaves the list.
  return (usable ? value as unknown[] : []).flatMap((row) => {
    const read = currentValue(itemOf(def), withoutId(row), withGone)
    return read === undefined ? [] : [isRow(read) ? { ...read, ...idOf(row) } : read]
  })
}

/** A block of an unknown type has no definition: it is given back as it is. `locale`: the language of its page. `withGone`: as a public page gets it. */
export function currentBlock(block: StoredBlock | BlockStructure, read: ReadDefinition, locale: string, withGone = false): BlockStructure {
  const def = read(block.type)
  if (!def) return block as BlockStructure
  const { items, ...rest } = block
  const primary = currentValue(def.primary, block.primary, withGone) as Row
  return { ...rest, primary: def.inputs ? withFormTexts(def, primary, block.primary as Row, locale, withGone) : primary,
    ...(def.items ? { items: currentValue(def.items, items, withGone) as unknown[] } : withGone && items && { items }) }
}

type Refuse = (path: string, unknownName?: boolean) => void
export const same = (left: unknown, right: unknown) => compareValues(left as Value, right as Value) === 0

/**
 * What a Save stores: the fields of the definition as they were sent. A stored
 * name that the definition does not have stays, because only the job of
 * `cms/removedFields` deletes words: an update or a wrong merge can lose a field.
 */
function acceptFields(fields: Fields, next: Row, stored: Row, path: string, refuse: Refuse): Row {
  const out = Object.fromEntries(Object.entries(stored).filter(([key]) => !(key in fields)))
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue
    if (key in fields) out[key] = acceptValue(fields[key]!, value, stored[key], path + key, refuse)
    else refuse(path + key, true)
  }
  return out
}

function acceptValue(def: Primitive, next: unknown, stored: unknown, path: string, refuse: Refuse): unknown {
  if (!fits(def, next)) refuse(path)
  // The type was changed by hand in the code: the old value stays until the person fills the field.
  if (stored !== undefined && !fits(def, stored)) return same(next, currentValue(def, stored)) ? stored : next
  if (def.kind === "group") return acceptFields(childrenOf(def), next as Row, (stored ?? {}) as Row, `${path}.`, refuse)
  if (def.kind !== "list") return next
  return (next as unknown[]).map((entry) => {
    // A row that was made from a post is only for showing.
    if (isMadeRow(entry)) refuse(path)
    const id = idOf(entry)
    const row = id && ((stored ?? []) as unknown[]).find((other) => idOf(other)?.itemId === id.itemId)
    const accepted = acceptValue(itemOf(def), withoutId(entry), withoutId(row), path, refuse)
    return isRow(accepted) ? { ...accepted, ...id } : accepted
  })
}

/** The blocks that a Save stores, checked against the definitions of today. */
export function acceptBlocks(
  next: readonly (StoredBlock | BlockStructure)[],
  stored: readonly (StoredBlock | BlockStructure)[],
  read: ReadDefinition,
  refuse: (type: string, field: string, unknownName: boolean) => void
): StoredBlock[] {
  return next.map((block) => {
    const def = read(block.type)
    if (!def) return block as StoredBlock
    const { primary, items, ...rest } = block
    const old = stored.find(({ id, type }) => id === block.id && type === block.type)
    return { ...rest, ...acceptFields(fieldsOfBlock(def), { primary, items }, { ...(old && { primary: old.primary, ...(old.items && { items: old.items }) }) }, "",
      (path, unknownName = false) => refuse(block.type, path.replace(/^primary\./, ""), unknownName)) } as StoredBlock
  })
}

/** A field of a block by its path: "primary.subtitle", "primary.days.note", "items.room". */
export function fieldAt(def: Definition, path: string): Primitive | undefined {
  const [first, ...rest] = path.split(".")
  return rest.reduce<Primitive | undefined>((field, name) => field && childrenOf(field)[name], fieldsOfBlock(def)[first!])
}

/** The same value without one field, in every row. The same object when it held none. */
export function withoutField<T>(value: T, path: readonly string[]): T
export function withoutField(value: unknown, path: readonly string[]): unknown {
  if (Array.isArray(value)) {
    const rows = value.map((row) => withoutField(row, path))
    return rows.some((row, at) => row !== value[at]) ? rows : value
  }
  const [name, ...rest] = path
  if (!isRow(value) || value[name!] === undefined) return value
  const { [name!]: child, ...others } = value
  if (rest.length === 0) return others
  const next = withoutField(child, rest)
  return next === child ? value : { ...value, [name!]: next }
}

export type StrangeField = { path: string; value: unknown; fault: "gone" | "other type" | "no choice" }

/** The stored values that the definition has no place for: the field is gone, it has another type, or a choice does not have these words. */
export function strangeFields(block: StoredBlock, def: Definition): StrangeField[] {
  const read = (field: Primitive | undefined, value: unknown, path: string): StrangeField[] => {
    if (!field) return [{ path, value, fault: "gone" }]
    if (!fits(field, value)) return [{ path, value, fault: field.kind === "select" && isPlainText(value) ? "no choice" : "other type" }]
    if (field.kind === "list") return (value as unknown[]).flatMap((row) => read(itemOf(field), withoutId(row), path))
    return field.kind !== "group" ? [] : Object.entries(value as Row).flatMap(([key, child]) =>
      child === undefined ? [] : read(childrenOf(field)[key], child, `${path}.${key}`))
  }
  return [...read(def.primary, block.primary, "primary"), ...(block.items ? read(def.items, block.items, "items") : [])]
}

/**
 * The places of the stored values that the definition cannot show and that the
 * last public version does not hold. A row of a list is found by its id; in
 * doubt its value counts as not public. A place has the number of the row.
 */
export function unseenPaths(block: StoredBlock, last: StoredBlock | undefined, def: Definition): string[][] {
  const read = (field: Primitive | undefined, value: unknown, was: unknown, path: string[]): string[][] => {
    if (value === undefined) return []
    if (!field || !fits(field, value)) return was !== undefined && same(value, was) ? [] : [path]
    if (field.kind === "group") return Object.entries(value as Row).flatMap(([key, child]) =>
      read(childrenOf(field)[key], child, isRow(was) ? was[key] : undefined, [...path, key]))
    return field.kind !== "list" ? [] : (value as unknown[]).flatMap((row, at) => {
      const rows = idOf(row) && Array.isArray(was) ? was.filter((other) => idOf(other)?.itemId === idOf(row)!.itemId) : []
      return read(itemOf(field), withoutId(row), rows.length === 1 ? withoutId(rows[0]) : undefined, [...path, String(at)])
    })
  }
  return [...read(def.primary, block.primary, last?.primary, ["primary"]), ...read(def.items, block.items, last?.items, ["items"])]
}

/** The same value without these places. All go at once, because a place has the number of the row. */
export function withoutPaths(value: unknown, paths: readonly string[][]): unknown {
  if (paths.length === 0) return value
  const entries = Object.entries(value as Row).flatMap(([key, child]) => {
    const inside = paths.filter(([first]) => first === key).map(([, ...rest]) => rest)
    return inside.some((rest) => rest.length === 0) ? [] : [[key, withoutPaths(child, inside)] as const]
  })
  return Array.isArray(value) ? entries.map(([, child]) => child) : Object.fromEntries(entries)
}
