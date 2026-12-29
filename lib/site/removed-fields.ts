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
  `The field "${fieldName(path)}" of the block "${humanize(block)}" keeps its type. Remove it and add a new field with another name.`

const REFUSED = {
  type: (block = "", path = "") =>
    `${keepsType(block, path)} When you remove it, its words are deleted: in each language, in drafts, in published pages and in older versions.`,
  unreadable: () => `${REMOVED_FIELDS_PATH} cannot be read. No words were deleted. Correct the file, or put it back from Git.`,
}

/** A command shows these two sentences as they are: they hold only our words and the names of a field and a block. */
export class FieldChangeRefusedError extends Error {
  constructor(reason: keyof typeof REFUSED, block?: string, path?: string) {
    super(REFUSED[reason](block, path))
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

/** The fields that an update removes. A field never changes its type. */
export function removedPaths(block: string, before: Definition, after: Definition): string[] {
  const removed: string[] = []
  const compare = (old: Primitive | undefined, now: Primitive | undefined, path: string) => {
    if (!old) return
    if (!now) return void removed.push(path)
    if (old.kind !== now.kind) throw new FieldChangeRefusedError("type", block, path)
    if (old.kind === "list") return compare(old.config.item as Primitive, now.config.item as Primitive, path)
    for (const [name, child] of Object.entries(childrenOf(old))) compare(child, childrenOf(now)[name], `${path}.${name}`)
  }
  compare(before.primary, after.primary, "primary")
  compare(before.items, after.items, "items")
  return removed
}

export const withRemovals = (root: string, block: string, paths: readonly string[]) =>
  `[\n${[...readRemovals(root), ...paths.map((path) => removalOf(block, path))].map((line) => `  ${JSON.stringify(line)}`).join(",\n")}\n]\n`
