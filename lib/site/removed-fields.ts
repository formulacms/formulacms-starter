import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { childrenOf, type Definition } from "../../convex/lib/blocks/keptFields"
import type { Primitive } from "../../convex/lib/blocks/primitives"
import type { Removal } from "../../convex/lib/blocks/removedFields"
import { humanize } from "../humanize"

/**
 * One line for each field that the site owner removed. Each backend runs a line
 * once, after a backup: `pnpm site:prod` on the live site, the next `pnpm dev`
 * on this computer. Only `update-model` writes here. An update of formulacms or
 * a merge never does, so what they lose is not deleted.
 */
export const REMOVED_FIELDS_PATH = "site/removed-fields.json"

export const fieldName = (path: string) => path.split(".").filter((name) => name !== "primary").map(humanize).join(" > ")
export const keepsType = (block: string, path: string) =>
  `The field "${fieldName(path)}" of the block "${humanize(block)}" keeps its type. Add a new field with another name first, then remove this one.`

const nameOf = (key: string) => key.split(".").at(-1)!

const REFUSED = {
  type: (block = "", path = "") =>
    `${keepsType(block, path)} When you remove it, its words are deleted: in each language, in drafts, in published pages and in older versions.`,
  replaced: (key = "", now = "", shown = key, next = now) =>
    `Nothing was changed. This update removes "${shown}" (${nameOf(key)}) and adds "${next}" (${now}). To change only the name that you see, keep the field ${nameOf(key)} and change its label "${key}" in fieldLabels, in English and French. To delete the words of "${shown}", add "${next}" first, then remove "${shown}" in a second update.`,
  label: (key = "", path = "") =>
    `Nothing was changed. fieldLabels has the key "${key}", but the block has no field with this path. ${path ? `Use "${path}".` : 'Take this label out, or use a path such as "primary.heading" or "items[].label".'}`,
  sample: (key = "", place = "", max = "") =>
    `Nothing was changed. The ${new Intl.DisplayNames("en", { type: "language" }).of(place === "preview" ? "en" : place)} sample text "${key}" is longer than the ${max} characters that its field now takes. ${place === "preview"
      ? "Shorten it in preview: in this spec when it has one, or else in descriptor.ts of the block." : `Give a shorter text for it in localizedSample.${place} in the same update.`}`,
  renamed: () =>
    "renamedFrom is reserved: a field keeps its name in the code. To change only the name that you see, change its label in fieldLabels, in English and French.",
  unreadable: () => `${REMOVED_FIELDS_PATH} cannot be read. No words were deleted. Correct the file, or put it back from Git.`,
}

/** A command shows these sentences as they are: they hold only our words and the names of a field and a block. */
export class FieldChangeRefusedError extends Error {
  constructor(reason: keyof typeof REFUSED, ...names: string[]) {
    super(REFUSED[reason](...names as [string?, string?, string?, string?]))
  }
}

export const removalOf = (block: string, path: string): Removal => {
  const date = new Date().toISOString().slice(0, 10)
  return { id: `${date}-${randomUUID().slice(0, 8)}`, block, path, date }
}

/** Empty when the site never removed a field. */
export function readRemovals(root: string): Removal[] {
  const file = join(root, REMOVED_FIELDS_PATH)
  if (!existsSync(file)) return []
  try {
    const list: unknown = JSON.parse(readFileSync(file, "utf8"))
    if (Array.isArray(list) && list.every((line) => ["id", "block", "path", "date"].every((key) => line[key] && typeof line[key] === "string")))
      return (list as Removal[]).map(({ id, block, path, date }) => ({ id, block, path, date }))
  } catch { /* The same sentence as for a wrong line. */ }
  throw new FieldChangeRefusedError("unreadable")
}

/** The fields that an update removes. A field never changes its type, and no
 * new field of its type takes its place in the same update: that is how a tool
 * gives a field another name, and it would delete the words. */
export function removedPaths(block: string, before: Definition, after: Definition, labels: Record<string, { en: string }> = {}): string[] {
  const removed: string[] = []
  const shown = (key: string) => labels[key]?.en || humanize(nameOf(key))
  const compare = (old: Primitive | undefined, now: Primitive | undefined, path: string, key = path) => {
    if (!old) return
    if (!now) return void removed.push(path)
    if (old.kind !== now.kind) throw new FieldChangeRefusedError("type", block, path)
    if (old.kind === "list") return compare(old.config.item as Primitive, now.config.item as Primitive, path, `${key}[]`)
    const [fields, next] = [childrenOf(old), childrenOf(now)]
    for (const [name, child] of Object.entries(fields)) {
      const other = name in next ? undefined : Object.keys(next).find((added) => !(added in fields) && next[added]!.kind === child.kind)
      if (other) throw new FieldChangeRefusedError("replaced", `${key}.${name}`, other, shown(`${key}.${name}`), shown(`${key}.${other}`))
      compare(child, next[name], `${path}.${name}`, `${key}.${name}`)
    }
  }
  compare(before.primary, after.primary, "primary")
  compare(before.items, after.items, "items")
  return removed
}

/** What `update-model` says after it removed fields: a tool that left one out by mistake can still put it back. */
export const removedNotice = (block: string, paths: readonly string[]) => {
  const [field, words, them] = paths.length > 1 ? ["fields", "Their", "fields were"] : ["field", "Its", "field was"]
  return `This update removed the ${field} ${paths.map((path) => `"${fieldName(path)}" (${path})`).join(", ")} from the block "${humanize(block)}". ${words} words will be deleted, after a backup: on this computer at the next start of pnpm dev, on the live site at the end of pnpm site:prod. To keep them, for example when the ${them} left out of the spec by mistake, put the ${field} back in the spec under the same name and run update-model again before that.`
}

export const withRemovals = (root: string, block: string, paths: readonly string[]) =>
  `[\n${[...readRemovals(root), ...paths.map((path) => removalOf(block, path))].map((line) => `  ${JSON.stringify(line)}`).join(",\n")}\n]\n`
