import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { lostParts } from "../blocks/authoring/code/site-parts"
import { isIgnoredByGit, uncommittedSiteFiles } from "./git-history"
import { checkSiteImports, type SiteSourceFile } from "./import-allowlist"
import { checkSiteLookFields } from "./look-field-check"
import {
  OPTIONAL_RECORD_FILES, RECORD_PATH, RecordFormatError, isKnownKind, missingRequiredFiles, readRecord, unknownKindWarnings,
  type FirstCopyRecord, type RecordItem,
} from "./record"

/**
 * The site check (ownership boundary design, section 5.4), one part of the
 * child's pre-build check (`pnpm check:factories`). It refuses what would break
 * the site, warns about the rest, and writes nothing. It never runs the
 * first-copy step: a build never copies anything. This file
 * imports nothing from `scripts/starter/**`, and nothing that Convex bundles
 * may import it.
 *
 * Refusals (the build stops): no record, a record or manifest this release does not understand, a missing required file, an import outside the list, a look
 * field, a link that hides code from the check (see `opaqueLink`). Every script
 * under `site/` is read, also one in `site/.formulacms/`. Warnings (the build
 * goes on): uncommitted files, owner CSS outside `[data-public-ui]`, token
 * names, and an optional item whose files are gone. All problems of one run
 * are reported together.
 */

export const TOKENS_PATH = "site/styles/tokens.css"
const STYLES_DIRECTORY = "site/styles"
const SITE_MANIFESTS = ["site/blocks.manifest.json", "site/content-types.manifest.json"] as const
const SCRIPT_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const LIST_LIMIT = 10

/**
 * Token names, from the token catalog that arrives with C4 (`lib/site/token-names.ts`).
 * `read` is every name that formulacms code reads; `catalog` is every name that
 * formulacms owns. Pass `undefined` while there is no catalog: both token
 * warnings are then skipped.
 */
export type TokenNames = {
  readonly catalog: readonly string[]
  readonly read: readonly string[]
}

export type SiteCheckOptions = {
  root?: string
  tokens?: TokenNames
}

export type SiteCheckResult = { refusals: string[]; warnings: string[] }

export const NO_RECORD_MESSAGE =
  "site/.formulacms/first-copies.json is missing, so formulacms cannot tell what your site is made of. "
  + "formulacms makes site/ the first time you run `pnpm dev`. Run `pnpm dev` once on your computer (or `pnpm site:first-copies`), commit all changes, then build again. "
  + "If this build runs from a clone, the clone does not have site/ yet: commit all changes on your computer and push them."

function lstat(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null
    throw error
  }
}

type SiteState = "absent" | "has-files" | "not-a-folder"

/** An empty `site/` folder holds no work, so it counts as absent (as in the first-copy step). */
function siteState(root: string): SiteState {
  const info = lstat(join(root, "site"))
  if (!info) return "absent"
  if (info.isSymbolicLink() || !info.isDirectory()) return "not-a-folder"
  return readdirSync(join(root, "site")).length === 0 ? "absent" : "has-files"
}

/** Every file under `site/` as a POSIX path, sorted. Symbolic links are listed, never followed. */
function listSiteFiles(root: string): string[] {
  const files: string[] = []
  const visit = (directory: string) => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) visit(path)
      else files.push(path)
    }
  }
  visit("site")
  return files.sort()
}

/**
 * What a link under `site/` hides from the check, or `undefined` when the path
 * is not such a link. A link to a folder hides every script in it. A link to a
 * script hides that script, so the check cannot judge what the site imports:
 * this holds when the link's own name is a script name and also when its
 * final target is a script, because webpack tries the exact name of an import
 * first and then follows the link to the real file. A link to any other file
 * (an image) holds no code and stays allowed. Only the type and the final
 * path of the link are read, never the code behind it, and nothing here
 * throws: a link to nothing, or a loop of links, has no kind.
 */
function opaqueLink(root: string, path: string): "file" | "folder" | undefined {
  const absolute = join(root, path)
  try {
    if (!lstatSync(absolute).isSymbolicLink()) return undefined
  } catch {
    return undefined
  }
  let folder = false
  try {
    folder = statSync(absolute).isDirectory()
  } catch {
    /* a link to nothing, or a loop of links */
  }
  if (folder) return "folder"
  if (SCRIPT_FILE.test(path)) return "file"
  try {
    return SCRIPT_FILE.test(realpathSync(absolute)) ? "file" : undefined
  } catch {
    return undefined
  }
}

function linkRefusal(path: string, kind: "file" | "folder"): string {
  return `${path} is a link to another place. formulacms cannot check the code behind a link, so it cannot tell what your site imports. Replace the link with a real ${kind} that holds the code, then build again.`
}

function shown(items: readonly string[]): string {
  const head = items.slice(0, LIST_LIMIT).join(", ")
  return items.length > LIST_LIMIT ? `${head}, and ${items.length - LIST_LIMIT} more` : head
}

function readText(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, path), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null
    throw error
  }
}

// ---- owner CSS -------------------------------------------------------------

type OutsideRule = { selector: string; line: number }

/** At-rules whose body holds ordinary rules. Every other at-rule is not a selector. */
const GROUPING_AT_RULES = new Set(["media", "layer", "supports", "container"])

function blankComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (comment) => comment.replace(/[^\n]/g, " "))
}

/** Index of the `}` that closes the `{` at `open`, or `end` when it never closes. */
function matchingBrace(text: string, open: number, end: number): number {
  let depth = 0
  let quote = ""
  for (let index = open; index < end; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === "\\") index += 1
      else if (char === quote) quote = ""
    } else if (char === '"' || char === "'") quote = char
    else if (char === "{") depth += 1
    else if (char === "}") {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return end
}

/** The selectors of a rule prelude, split at top-level commas. */
function splitSelectors(prelude: string): string[] {
  const selectors: string[] = []
  let depth = 0
  let quote = ""
  let from = 0
  for (let index = 0; index < prelude.length; index += 1) {
    const char = prelude[index]
    if (quote) {
      if (char === "\\") index += 1
      else if (char === quote) quote = ""
    } else if (char === '"' || char === "'") quote = char
    else if (char === "(" || char === "[") depth += 1
    else if (char === ")" || char === "]") depth = Math.max(0, depth - 1)
    else if (char === "," && depth === 0) {
      selectors.push(prelude.slice(from, index))
      from = index + 1
    }
  }
  selectors.push(prelude.slice(from))
  return selectors.map((selector) => selector.trim()).filter(Boolean)
}

/** The selector without its `:not(...)` groups: a rule that only says what it is not still reaches the admin. */
function withoutNot(selector: string): string {
  let text = selector
  for (let guard = 0; guard < 50; guard += 1) {
    const start = text.indexOf(":not(")
    if (start === -1) return text
    let depth = 0
    let end = text.length
    for (let index = start + 4; index < text.length; index += 1) {
      if (text[index] === "(") depth += 1
      else if (text[index] === ")") {
        depth -= 1
        if (depth === 0) {
          end = index + 1
          break
        }
      }
    }
    text = `${text.slice(0, start)}${text.slice(end)}`
  }
  return text
}

function isInsidePublicUi(selector: string): boolean {
  return /\[\s*data-public-ui\s*(?:[~|^$*]?=[^\]]*)?\]/.test(withoutNot(selector))
}

/**
 * Selectors of top-level rules (also inside `@media`, `@layer`, `@supports`
 * and `@container`) that are not inside `[data-public-ui]`. A small scanner,
 * because the starter has no CSS parser among its direct dependencies.
 * Declarations of `@theme`, `@font-face`, `@keyframes` and the like are not
 * selectors and are skipped.
 */
export function selectorsOutsidePublicUi(css: string): OutsideRule[] {
  const text = blankComments(css)
  const lineStarts = [0]
  for (let index = 0; index < text.length; index += 1) if (text[index] === "\n") lineStarts.push(index + 1)
  const lineAt = (offset: number) => {
    let low = 0
    let high = lineStarts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (lineStarts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }
  const found: OutsideRule[] = []
  const walk = (from: number, to: number) => {
    let index = from
    while (index < to) {
      while (index < to && /[\s;]/.test(text[index])) index += 1
      if (index >= to) break
      const start = index
      let depth = 0
      let quote = ""
      while (index < to) {
        const char = text[index]
        if (quote) {
          if (char === "\\") index += 1
          else if (char === quote) quote = ""
        } else if (char === '"' || char === "'") quote = char
        else if (char === "(" || char === "[") depth += 1
        else if (char === ")" || char === "]") depth = Math.max(0, depth - 1)
        else if (depth === 0 && (char === "{" || char === ";")) break
        index += 1
      }
      if (index >= to || text[index] === ";") {
        index += 1
        continue
      }
      const prelude = text.slice(start, index).trim()
      const close = matchingBrace(text, index, to)
      if (prelude.startsWith("@")) {
        const name = /^@([A-Za-z-]+)/.exec(prelude)?.[1]?.toLowerCase()
        if (name && GROUPING_AT_RULES.has(name)) walk(index + 1, close)
      } else {
        for (const selector of splitSelectors(prelude)) {
          if (!isInsidePublicUi(selector)) found.push({ selector, line: lineAt(start) })
        }
      }
      index = close + 1
    }
  }
  walk(0, text.length)
  return found
}

/** Custom property names that a CSS file declares (`--name: value`). */
export function declaredTokenNames(css: string): string[] {
  const names = new Set<string>()
  for (const match of blankComments(css).matchAll(/(?:^|[;{}\s])(--[A-Za-z0-9_-]+)\s*:/g)) names.add(match[1])
  return [...names]
}

function cssWarnings(root: string, tokens: TokenNames | undefined): string[] {
  const warnings: string[] = []
  const directory = join(root, STYLES_DIRECTORY)
  if (!lstat(directory)?.isDirectory()) return warnings
  const files = readdirSync(directory).filter((name) => name.endsWith(".css")).sort()
  for (const name of files) {
    const path = `${STYLES_DIRECTORY}/${name}`
    const css = readText(root, path)
    if (css === null) continue
    const seen = new Set<string>()
    for (const rule of selectorsOutsidePublicUi(css)) {
      const key = `${rule.line}:${rule.selector}`
      if (seen.has(key)) continue
      seen.add(key)
      warnings.push(
        `${path} (line ${rule.line}) has a rule for "${rule.selector}", which is outside [data-public-ui]. It could restyle the block editor or the admin. Start the selector with [data-public-ui], or move the rule inside it.`
      )
    }
  }
  const tokenCss = tokens ? readText(root, TOKENS_PATH) : null
  if (tokens && tokenCss !== null) {
    const declared = new Set(declaredTokenNames(tokenCss))
    const missing = [...new Set(tokens.read)].filter((name) => !declared.has(name)).sort()
    if (missing.length > 0) {
      warnings.push(
        `${TOKENS_PATH} has no value for ${missing.length === 1 ? "this name" : "these names"} that formulacms reads: ${shown(missing)}. Run \`pnpm dev\` once: it adds them, and you see them in \`git diff\`. A hosted build cannot add them, so the look may differ until you do.`
      )
    }
    const known = new Set(tokens.catalog)
    const unknown = [...declared].filter((name) => !known.has(name) && !name.startsWith("--custom-")).sort()
    if (unknown.length > 0) {
      warnings.push(
        `${TOKENS_PATH} uses ${unknown.length === 1 ? "this name" : "these names"}, which formulacms does not know and which do not start with --custom-: ${shown(unknown)}. A later formulacms release may take the same name. Rename ${unknown.length === 1 ? "it" : "them"} to start with --custom-.`
      )
    }
  }
  return warnings
}

// ---- record and manifests --------------------------------------------------

function manifestProblem(root: string, path: string): string | undefined {
  const text = readText(root, path)
  if (text === null) return undefined
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return `${path} is not valid JSON. Restore it with Git, or resolve the conflict in it, then build again.`
  }
  if (Array.isArray(value)) return undefined
  if (typeof value !== "object" || value === null) return `${path} is not a list this release understands. Restore it with Git, or ask for help.`
  const format = (value as { $format?: unknown }).$format
  if (format !== 1) return `${path} has the format ${JSON.stringify(format)}, and this release reads format 1. Restore it with Git, or ask for help.`
  return undefined
}

/** What the site does without an optional file that is no block, content type or part. No command takes such an item out of the record. */
function withoutOptionalFile({ kind, name }: RecordItem): string {
  if (kind === "text") return "After `pnpm blocks:sync` your site uses the words of formulacms for this language. There is nothing else to do."
  if (kind === "styles" && name === "fonts") return "After `pnpm blocks:sync` your site uses the fonts of formulacms. There is nothing else to do."
  if (kind === "styles" && name === "shadcn")
    return "After `pnpm blocks:sync` your site builds without it, but a part that you added with the shadcn command loses the colours and animations that it had there. To keep or add such a part, put the file back, for example from Git."
  return "After `pnpm blocks:sync` your site builds without it."
}

/** An item of a kind this release does not know is ignored: it has its own warning, and no other. */
function optionalItemWarnings(root: string, record: FirstCopyRecord): string[] {
  const warnings: string[] = []
  for (const item of record.items as RecordItem[]) {
    if (item.required || item.state === "removing" || !isKnownKind(item.kind)) continue
    const gone = item.paths.filter((path) => !OPTIONAL_RECORD_FILES.includes(path) && lstat(join(root, path)) === null)
    if (gone.length === 0) continue
    const start = `The ${item.kind} "${item.name}" is optional, but ${shown(gone)} ${gone.length === 1 ? "is" : "are"} gone.`
    if (!["block", "content-type", "part"].includes(item.kind)) {
      warnings.push(`${start} ${withoutOptionalFile(item)}`)
      continue
    }
    if (item.kind === "content-type") {
      // The admin has no delete for a content type.
      warnings.push(`${start} It stays removed. If you removed it on purpose, delete its entries in the admin, take it out of site/content-types.manifest.json and run \`pnpm content-types:sync\`. There is nothing else to do.`)
      continue
    }
    const how = item.kind === "block"
      ? "use the admin delete for this block"
      : `run \`pnpm site:remove ${item.name}\``
    warnings.push(
      `${start} It stays removed. If you removed it on purpose, ${how}, so that the record says so.`
    )
  }
  return warnings
}

// ---- the check -------------------------------------------------------------

/** One run of the site check. Reads only; never throws on a damaged `site/`. Every problem is collected. */
export function checkSite(options: SiteCheckOptions = {}): SiteCheckResult {
  const root = options.root ?? process.cwd()
  const refusals: string[] = []
  const warnings: string[] = []
  const state = siteState(root)

  if (state === "not-a-folder") {
    refusals.push("site exists, but it is not a plain folder (it is a file or a link). Make it a folder that holds your site's files, or restore it with Git.")
    return { refusals, warnings }
  }
  if (state === "absent") {
    refusals.push(NO_RECORD_MESSAGE)
    return { refusals, warnings }
  }

  let record: FirstCopyRecord | null = null
  try {
    record = readRecord(root)
  } catch (error) {
    refusals.push(error instanceof RecordFormatError ? error.message : `${RECORD_PATH} could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (record) {
    warnings.push(...unknownKindWarnings(record))
    for (const missing of missingRequiredFiles(root, record)) refusals.push(missing.message)
    warnings.push(...optionalItemWarnings(root, record))
  } else if (refusals.length === 0) {
    refusals.push(NO_RECORD_MESSAGE)
  }

  for (const path of SITE_MANIFESTS) {
    const problem = manifestProblem(root, path)
    if (problem) refusals.push(problem)
  }

  const sources: SiteSourceFile[] = []
  for (const path of listSiteFiles(root)) {
    const link = opaqueLink(root, path)
    if (link) {
      refusals.push(linkRefusal(path, link))
      continue
    }
    if (!SCRIPT_FILE.test(path)) continue
    const info = lstat(join(root, path))
    if (!info?.isFile()) continue
    const source = readText(root, path)
    if (source !== null) sources.push({ path, source })
  }
  for (const problem of checkSiteImports(sources)) refusals.push(problem.message)
  for (const problem of checkSiteLookFields(sources)) refusals.push(problem.message)
  for (const { path, source } of sources)
    for (const lost of lostParts(source, root))
      refusals.push(`${path} uses ${shown(lost.names)} from ${lost.path}, and this file is gone. Put the file back, for example from Git, or delete this block in the admin, on the Blocks page.`)

  const uncommitted = uncommittedSiteFiles(root)
  if (uncommitted && uncommitted.length > 0) {
    warnings.push(
      `${uncommitted.length === 1 ? "This file under site/ is" : "These files under site/ are"} not committed to Git: ${shown(uncommitted)}. Commit ${uncommitted.length === 1 ? "it" : "them"}, so that Git can bring ${uncommitted.length === 1 ? "it" : "them"} back.`
    )
  }
  warnings.push(...cssWarnings(root, options.tokens))
  return { refusals, warnings }
}

/** The text of a failed check, or `undefined` when nothing is refused. */
export function siteRefusalText(result: SiteCheckResult): string | undefined {
  if (result.refusals.length === 0) return undefined
  return [
    `Build refused: your site/ folder has ${result.refusals.length === 1 ? "a problem" : `${result.refusals.length} problems`} that would break the site.`,
    ...result.refusals.map((message) => `  - ${message}`),
    `Fix ${result.refusals.length === 1 ? "it" : "them"}, then run pnpm check:factories again.`,
  ].join("\n")
}

/** The text of the warnings, or `undefined` when there are none. They never stop the build. */
export function siteWarningsText(result: SiteCheckResult): string | undefined {
  if (result.warnings.length === 0) return undefined
  return [
    `Warning: your site/ folder has ${result.warnings.length === 1 ? "one thing" : `${result.warnings.length} things`} to look at.${result.refusals.length === 0 ? " They do not stop the build." : ""}`,
    ...result.warnings.map((message) => `  - ${message}`),
  ].join("\n")
}

/**
 * In the formulacms source, `site/` must be absent or ignored by Git: it
 * belongs to a site made from a starter and never ships from here. Returns the
 * refusal text, or `undefined`. When Git cannot tell, nothing is refused.
 */
export function motherSiteProblem(root = process.cwd()): string | undefined {
  if (siteState(root) === "absent") return undefined
  if (isIgnoredByGit(root, "site/") !== false) return undefined
  return "The formulacms source has a site/ folder that Git does not ignore. site/ belongs to a site made from a starter, and it never ships from formulacms. Add /site/ to .gitignore, or remove the folder."
}
