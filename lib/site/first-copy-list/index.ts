import type { AdditiveSpec } from "../additive"
import { isAllowedMotherModule } from "../import-allowlist"
import { ORIGINS, isProjectPath, isSiteFilePath, type RecordOrigin } from "../record"
import { listModuleReferences, resolveToRootModule, stripScriptExtension } from "../rewrite-imports"
import { coreAdditive, coreItems } from "./core"
import { lane1Items } from "./lane1-blocks"
import { lane2Items } from "./lane2-content-types"

/**
 * Mother's list of what a child gets as its first copy (design 5.2). One index
 * joins one fragment file per owner (`core.ts`, `lane1-blocks.ts`,
 * `lane2-content-types.ts`), so lanes that run at the same time never edit
 * the same file.
 *
 * Every import of every script file on the list is classified once, here:
 * - `allowed`: a formulacms module on the import allowlist (design section 6);
 * - `copied`: another file on the list, which the import then points to;
 * - `rewritten`: a path that `rewrites` changes to a copied path.
 * A test and the first-copy step both refuse an import that is not classified.
 */

export type ImportKind = "allowed" | "copied" | "rewritten"

export type FirstCopyFile = {
  /** Where the copy goes: a path under `site/`. */
  to: string
  /** Project path of the source, a template or a mother file. Give this or `content`. */
  from?: string
  /** The bytes of a file that has no source file. */
  content?: string
  /** For a script file: how each import is classified, by the module name as written in the source. */
  imports?: Readonly<Record<string, ImportKind>>
  /** Explicit renames, from an `@/` module to the `@/` module that replaces it. */
  rewrites?: Readonly<Record<string, string>>
}

/** An entry that the item adds to one of the two site manifests. */
export type ManifestEntry = { list: "blocks" | "contentTypes"; entry: Readonly<Record<string, unknown>> }

export type FirstCopyItem = {
  kind: string
  name: string
  template: string
  required: boolean
  origin?: RecordOrigin
  files: readonly FirstCopyFile[]
  assetPaths?: readonly string[]
  manifestEntry?: ManifestEntry
}

export type FirstCopyList = {
  items: readonly FirstCopyItem[]
  additive: readonly AdditiveSpec[]
}

export const firstCopyList: FirstCopyList = {
  items: [...coreItems, ...lane1Items, ...lane2Items],
  additive: [...coreAdditive],
}

/** Every site has the Page content type (decisions A14), so a list without it is not ready. */
export function listHasPage(list: FirstCopyList): boolean {
  return list.items.some((item) => item.kind === "content-type" && item.name === "page")
}

/** Module renames: each copied script file's old module to its new one, plus explicit `rewrites`. */
export function listRenames(list: FirstCopyList): Record<string, string> {
  const renames: Record<string, string> = {}
  for (const item of list.items) {
    for (const file of item.files) {
      if (file.from && /\.(?:tsx?|mts)$/.test(file.from) && /\.(?:tsx?|mts)$/.test(file.to)) {
        renames[`@/${stripScriptExtension(file.from)}`] = `@/${stripScriptExtension(file.to)}`
      }
      for (const [from, to] of Object.entries(file.rewrites ?? {})) renames[from] = to
    }
  }
  return renames
}

const NAME = /^[a-z0-9][a-z0-9._-]*$/

/** Mistakes in the list itself. These are formulacms bugs, not site problems. */
export function listProblems(list: FirstCopyList): string[] {
  const problems: string[] = []
  const names = new Set<string>()
  const targets = new Set<string>()
  const manifests = new Set<string>()
  for (const item of list.items) {
    const label = `${item.kind} "${item.name}"`
    if (!NAME.test(item.kind) || !NAME.test(item.name)) problems.push(`${label} has an invalid kind or name`)
    if (names.has(`${item.kind}:${item.name}`)) problems.push(`${label} is listed twice`)
    names.add(`${item.kind}:${item.name}`)
    if (item.origin !== undefined && !ORIGINS.includes(item.origin)) problems.push(`${label} has an unknown origin`)
    if (item.files.length === 0) problems.push(`${label} has no file`)
    for (const file of item.files) {
      if (!isSiteFilePath(file.to) || file.to.startsWith("site/.formulacms/")) problems.push(`${label}: ${file.to} is not a file path under site/`)
      if (targets.has(file.to)) problems.push(`${file.to} is made by two items`)
      targets.add(file.to)
      if ((file.from === undefined) === (file.content === undefined)) problems.push(`${file.to} needs exactly one of from and content`)
      if (file.from !== undefined && !isProjectPath(file.from)) problems.push(`${file.to}: the source ${file.from} is not a project path`)
    }
    for (const path of item.assetPaths ?? []) if (!isProjectPath(path)) problems.push(`${label}: asset path ${path} is not a project path`)
    if (item.kind === "manifest") manifests.add(item.name === "content-types" ? "contentTypes" : item.name)
  }
  for (const item of list.items) {
    if (item.manifestEntry && !manifests.has(item.manifestEntry.list)) problems.push(`${item.kind} "${item.name}" adds to the ${item.manifestEntry.list} manifest, which is not on the list`)
  }
  return problems
}

/**
 * Imports that no one classified, or whose class does not hold. `readSource`
 * gives the text of a source file by its project path.
 */
export function importClosureProblems(list: FirstCopyList, readSource: (from: string) => string): string[] {
  const renames = listRenames(list)
  const problems: string[] = []
  for (const item of list.items) {
    for (const file of item.files) {
      if (!file.from || !/\.(?:tsx?|mts)$/.test(file.from)) continue
      for (const reference of listModuleReferences(file.from, readSource(file.from))) {
        const resolved = resolveToRootModule(file.from, reference.specifier)
        if (resolved === undefined) continue
        const declared = file.imports?.[reference.specifier]
        const where = `${file.from} imports "${reference.specifier}"`
        if (declared === undefined) problems.push(`${where}, and the first-copy list does not classify it`)
        else if (declared === "allowed" && !isAllowedMotherModule(resolved.slice(2))) problems.push(`${where}, classified allowed, but the module is not on the import allowlist`)
        else if (declared === "copied" && renames[resolved] === undefined && renames[stripScriptExtension(resolved)] === undefined) problems.push(`${where}, classified copied, but no file on the list is that module`)
        else if (declared === "rewritten" && file.rewrites?.[resolved] === undefined) problems.push(`${where}, classified rewritten, but the file has no rewrite for ${resolved}`)
      }
    }
  }
  return problems
}
