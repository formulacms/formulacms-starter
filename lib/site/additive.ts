import { existsSync, readFileSync, statSync } from "node:fs"
import { guardedPath } from "./linked-paths"
import { writeFileDurably } from "./record"

/**
 * The additive step (design 5.6). When mother code reads a token name that the
 * site owner's file lacks, the first-copy step appends the name with mother's
 * template value, prints each one, and never changes a line that exists. The
 * appended text is one block at the end of the file, in template order, so two
 * machines write the same bytes and removing the block gives the original
 * bytes back. The file keeps its own bytes exactly, also bytes that are not
 * UTF-8: the step writes the original bytes, then the appended bytes.
 */

export type AdditiveEntry = { name: string; value: string }
export type AdditiveSpec = {
  /** File under `site/`, for example `site/styles/tokens.css`. */
  file: string
  /** Selector the appended names sit under, for example `[data-public-ui]`. */
  selector: string
  /** Mother's template names and values, in template order. */
  entries: readonly AdditiveEntry[]
}

const TOKEN_NAME = /^--[a-z][a-z0-9-]*$/

function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "")
}

function defines(css: string, name: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_-])${name}\\s*:`).test(css)
}

/** The template entries that the file does not define yet. */
export function missingEntries(existing: string, entries: readonly AdditiveEntry[]): AdditiveEntry[] {
  const css = withoutComments(existing)
  return entries.filter((entry) => {
    if (!TOKEN_NAME.test(entry.name)) throw new Error(`The template name ${JSON.stringify(entry.name)} is not a token name.`)
    if (/[;{}]/.test(entry.value)) throw new Error(`The template value of ${entry.name} has a character that cannot sit in a declaration.`)
    return !defines(css, entry.name)
  })
}

/** Pure: the text that follows the existing text (a separator and one block), and the names added. */
export function appendedText(existing: string, spec: AdditiveSpec): { appended: string; added: AdditiveEntry[] } {
  const added = missingEntries(existing, spec.entries)
  return { appended: renderAppend(existing, spec.selector, added), added }
}

function renderAppend(existing: string, selector: string, added: readonly AdditiveEntry[]): string {
  if (added.length === 0) return ""
  const separator = existing === "" ? "" : existing.endsWith("\n") ? "\n" : "\n\n"
  const block = `${selector} {\n${added.map((entry) => `  ${entry.name}: ${entry.value};\n`).join("")}}\n`
  return `${separator}${block}`
}

/** Pure: the file text with the missing names appended, and the names added. */
export function appendMissing(existing: string, spec: AdditiveSpec): { text: string; added: AdditiveEntry[] } {
  const { appended, added } = appendedText(existing, spec)
  return { text: `${existing}${appended}`, added }
}

/** What one file gets: its own bytes first, then the text of every spec for it, in spec order. */
type Planned = { file: string; original: Buffer; appended: string; added: AdditiveEntry[]; mode: number }

/**
 * Read every file that the specs name and work out what to append. Every
 * target is checked first, so that a link anywhere stops the run before one
 * file is written. A file that does not exist is left to the missing-file
 * message: the additive step never creates it. Writes nothing.
 *
 * A file has one entry in the plan, however many specs name it. A later spec
 * for the same file sees the original definitions, while additions already
 * planned for the same selector are not repeated. The file is written once.
 */
export function planAdditive(root: string, specs: readonly AdditiveSpec[]): Planned[] {
  for (const spec of specs) guardedPath(root, spec.file)
  const planned = new Map<string, Planned>()
  const plannedNames = new Map<string, Map<string, Set<string>>>()
  for (const spec of specs) {
    const path = guardedPath(root, spec.file)
    let plan = planned.get(path)
    if (!plan) {
      if (!existsSync(path)) continue
      plan = { file: spec.file, original: readFileSync(path), appended: "", added: [], mode: statSync(path).mode & 0o777 }
      planned.set(path, plan)
    }
    // Owner definitions are checked only against the original bytes, not another spec's additions.
    const selectors = plannedNames.get(path) ?? new Map<string, Set<string>>()
    plannedNames.set(path, selectors)
    const selector = withoutComments(spec.selector).trim().replace(/\s+/g, " ")
    const names = selectors.get(selector) ?? new Set<string>()
    selectors.set(selector, names)
    const added = missingEntries(plan.original.toString("utf8"), spec.entries).filter((entry) => !names.has(entry.name))
    for (const entry of added) names.add(entry.name)
    const appended = renderAppend(`${plan.original.toString("utf8")}${plan.appended}`, spec.selector, added)
    plan.appended += appended
    plan.added.push(...added)
  }
  return [...planned.values()].filter((plan) => plan.added.length > 0)
}

/**
 * Apply every spec to the files that exist. Prints each added name through
 * `log`, after the file that holds it is written, and lists each changed file
 * once. The plan, and with it every link check, is complete before the first
 * file is written.
 */
export function applyAdditive(root: string, specs: readonly AdditiveSpec[], log: (line: string) => void): string[] {
  const changed: string[] = []
  for (const { file, original, appended, added, mode } of planAdditive(root, specs)) {
    writeFileDurably(root, file, Buffer.concat([original, Buffer.from(appended, "utf8")]), mode)
    for (const entry of added) log(`Added to ${file}: ${entry.name}: ${entry.value}`)
    changed.push(file)
  }
  return changed
}
