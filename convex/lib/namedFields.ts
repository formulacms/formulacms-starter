import type { GenericValidator, Infer, VObject, VUnion } from "convex/values"

type RowValidator = VObject<object, Record<string, GenericValidator>>

/**
 * The stored row with only the fields that `validator` names. A row can carry
 * a field of a later version, and Convex refuses a result with a field that
 * `returns` does not name. For a union, the member with the row's own literals
 * (`pageType`) names the fields.
 */
export function namedFields<V extends RowValidator | VUnion<object, RowValidator[]>>(
  validator: V,
  row: Infer<V>
): Infer<V> {
  const stored = Object.entries(row)
  const arms: RowValidator[] = validator.kind === "union" ? validator.members : [validator]
  const arm = arms.length === 1 ? arms[0] : arms.find(({ fields }) =>
    stored.every(([name, value]) => {
      const field = fields[name]
      return field?.kind !== "literal" || field.value === value
    })
  )
  return Object.fromEntries(stored.filter(([name]) => arm && Object.hasOwn(arm.fields, name))) as Infer<V>
}
