import { existsSync, rmdirSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import {
  blockModulePaths, pastedCssBeside, readListFile, readListSource,
  LIBRARY_BLOCK_MANIFEST, SITE_BLOCK_MANIFEST,
  contentTypeDescriptorModule, SITE_CONTENT_TYPE_MANIFEST,
} from "./list-source"
import { rootFile } from "../blocks/authoring/paths"
import { BlockWriteRefusal } from "../place"

/** Tooling only: readers and writers resolve the same selected block files. */
export function blockPaths(type: string, root = process.cwd()) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type))
    throw new Error(`Invalid block type: ${type}`)
  const modules = blockModulePaths(type, readListSource(root))
  return {
    ...modules,
    descriptorTest: modules.descriptor.replace(/\.ts$/, ".test.ts"),
    rendererTest: modules.renderer.replace(/\.tsx$/, ".test.tsx"),
  }
}

/** The two files of a pasted script, beside the renderer. Most blocks have none. */
export function blockScriptPaths(type: string, root = process.cwd()): { script: string; wiring: string } {
  const { renderer } = blockPaths(type, root)
  return renderer.startsWith("site/")
    ? { script: `site/blocks/${type}/script.js`, wiring: `site/blocks/${type}/wiring.json` }
    : { script: `components/blocks/${type}-script.js`, wiring: `components/blocks/${type}-wiring.json` }
}

/** The own CSS of a pasted section, beside the style file of its block. Most blocks have none. */
export const pastedCssPath = (type: string, root = process.cwd()) => pastedCssBeside(blockPaths(type, root).style)

/** Resolve exactly the descriptor imported by registration, and its renderer. */
export function contentTypePaths(type: string, module: string, root = process.cwd()) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(type) || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(module))
    throw new Error(`Invalid content type: ${type}`)
  const source = readListSource(root)
  return {
    descriptor: join("convex/lib/contentTypes", `${contentTypeDescriptorModule(type, module, source)}.ts`),
    renderer: source.contentTypes === SITE_CONTENT_TYPE_MANIFEST
      ? `site/content-types/${type}/renderer.tsx`
      : `components/content-types/${type}.tsx`,
  }
}

export function isSiteBlockSource(root = process.cwd()): boolean {
  return readListSource(root).blocks === SITE_BLOCK_MANIFEST
}

/** Whether this place may change a block's files, or create them. */
export function isSiteBlockWritable(type: string, root = process.cwd(), creating = false): boolean {
  if (!isSiteBlockSource(root)) return true
  const entries = readListFile(root, SITE_BLOCK_MANIFEST, "blocks") as { type: string }[]
  const listed = entries.some((entry) => entry.type === type)
  const library = creating && !listed
    ? (readListFile(root, LIBRARY_BLOCK_MANIFEST, "blocks") as { type: string }[]).some((entry) => entry.type === type)
    : false
  return listed || (creating && !library)
}

/** Refuse before opening a write transaction. New, non-library types may be created. */
export function assertSiteBlockWritable(type: string, root = process.cwd(), creating = false): void {
  if (!isSiteBlockWritable(type, root, creating))
    throw new Error(`Block "${type}" cannot be changed: its files belong to formulacms.`)
}

/** An archived block does not change until it is restored. Call this inside the write lock:
 * the screen of the caller can be older than the archive. */
export function assertBlockNotArchived(type: string, root = process.cwd()): void {
  const entries = readListFile(root, readListSource(root).blocks, "blocks") as { type: string; archived?: boolean }[]
  if (entries.some((entry) => entry.type === type && entry.archived))
    throw new BlockWriteRefusal({ kind: "archived" })
}

/** The folder of the blocks, of one block, or of the files beside its CSS. */
export const siteBlockDirectory = /^site\/blocks(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\/(?!\.\.?(?:\/|$))[^/\\]+)*)?$/

/** Journal missing site parents before the first file write, so crash recovery
 * removes only directories created by that transaction. */
export function missingSiteBlockDirectories(root: string, path: string): string[] {
  if (!siteBlockDirectory.test(dirname(path))) return []
  return missingSiteDirectories(root, path, "site/blocks")
}

export function missingSiteContentTypeDirectories(root: string, path: string): string[] {
  if (!/^site\/content-types\/[^/]+\/(?:descriptor\.ts|renderer\.tsx)$/.test(path)) return []
  return missingSiteDirectories(root, path, "site/content-types")
}

function missingSiteDirectories(root: string, path: string, parent: string): string[] {
  const result: string[] = []
  let directory = dirname(rootFile(root, path))
  while (relative(root, directory).startsWith(parent) && !existsSync(directory)) {
    result.push(relative(root, directory))
    directory = dirname(directory)
  }
  return result.reverse()
}

export function removeEmptySiteBlockDirectory(root: string, directory: string): void {
  if (!siteBlockDirectory.test(directory)) throw new Error("Invalid block directory.")
  removeEmptySiteDirectory(root, directory)
}

export function removeEmptySiteContentTypeDirectory(root: string, directory: string): void {
  if (!/^site\/content-types(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/.test(directory))
    throw new Error("Invalid content-type directory.")
  removeEmptySiteDirectory(root, directory)
}

function removeEmptySiteDirectory(root: string, directory: string): void {
  const target = dirname(rootFile(root, join(directory, ".directory-check")))
  try { rmdirSync(target) }
  catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
  }
}
