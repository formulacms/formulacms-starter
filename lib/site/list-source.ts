import { toCamel } from "../blocks/authoring/naming"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { readPlace } from "../place"

export const LIBRARY_BLOCK_MANIFEST = "lib/blocks/blocks.manifest.json"
export const LIBRARY_CONTENT_TYPE_MANIFEST = "convex/lib/contentTypes/content-types.manifest.json"
export const SITE_BLOCK_MANIFEST = "site/blocks.manifest.json"
export const SITE_CONTENT_TYPE_MANIFEST = "site/content-types.manifest.json"
/** The first-copy record: a project that has it is a site with files of its own in site/. */
export const RECORD_PATH = "site/.formulacms/first-copies.json"

export type ListSource = Readonly<{
  blocks: string
  contentTypes: string
}>

export function readListSource(root = process.cwd()): ListSource {
  const place = readPlace(root)
  if (place === "mother") {
    if (existsSync(join(root, "site")))
      console.warn("Ignoring site/ in mother; the library manifests remain authoritative.")
    return { blocks: LIBRARY_BLOCK_MANIFEST, contentTypes: LIBRARY_CONTENT_TYPE_MANIFEST }
  }
  const blocks = existsSync(join(root, SITE_BLOCK_MANIFEST))
  const contentTypes = existsSync(join(root, SITE_CONTENT_TYPE_MANIFEST))
  if (blocks && contentTypes)
    return { blocks: SITE_BLOCK_MANIFEST, contentTypes: SITE_CONTENT_TYPE_MANIFEST }
  if (blocks || contentTypes)
    throw new Error(`Missing ${blocks ? SITE_CONTENT_TYPE_MANIFEST : SITE_BLOCK_MANIFEST}; both site manifests are required.`)
  // Without its lists a site would write into the files of formulacms.
  if (existsSync(join(root, RECORD_PATH)))
    throw new Error(`Missing ${SITE_BLOCK_MANIFEST} and ${SITE_CONTENT_TYPE_MANIFEST}; both site manifests are required. Put them back, for example from Git.`)
  // Neither a list nor a record: the first-copy step has not run here yet.
  return { blocks: LIBRARY_BLOCK_MANIFEST, contentTypes: LIBRARY_CONTENT_TYPE_MANIFEST }
}

/** Site lists use a versioned envelope; accept today's array shape as well. */
export function listEntries(value: unknown, kind: "blocks" | "contentTypes"): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const envelope = value as Record<string, unknown>
    if (envelope.$format !== 1) throw new Error(`Unsupported ${kind} manifest $format.`)
    return envelope[kind]
  }
  return value
}

export function readListFile(root: string, path: string, kind: "blocks" | "contentTypes"): unknown {
  const value: unknown = JSON.parse(readFileSync(join(root, path), "utf8"))
  return path === SITE_BLOCK_MANIFEST || path === SITE_CONTENT_TYPE_MANIFEST
    ? listEntries(value, kind)
    : value
}

/** Tooling paths only. Generated registries carry their own plain path map. */
export function blockModulePaths(type: string, source?: ListSource) {
  const site = source?.blocks === SITE_BLOCK_MANIFEST
  const camel = toCamel(type)
  return site
    ? {
        descriptor: `site/blocks/${type}/descriptor.ts`,
        renderer: `site/blocks/${type}/renderer.tsx`,
        style: `site/blocks/${type}/custom.css`,
      }
    : {
        descriptor: `convex/lib/blocks/${camel}.ts`,
        renderer: `components/blocks/${type}.tsx`,
        style: `components/blocks/${type}.custom.css`,
      }
}

/** `custom.css` holds what the site owner writes, and it wins. `pasted.css` holds the look of a pasted section. */
export const pastedCssBeside = (stylePath: string) => stylePath.replace(/custom\.css$/, "pasted.css")

export function contentTypeDescriptorModule(type: string, module: string, source?: ListSource): string {
  return source?.contentTypes === SITE_CONTENT_TYPE_MANIFEST
    ? `../../../site/content-types/${type}/descriptor`
    : `./${module}`
}
